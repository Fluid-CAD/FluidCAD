import { describe, expect, it, vi } from 'vitest';
import { WorkspacePicks, type WorkspacePicksStorage, type PartPick } from '../src/workspace/workspace-picks';

// The picks the host keeps for workspaces past the frame and the page
// (docs/workspace-panels-plan.md, WP 5.12; D30 of docs/offscreen-models-plan.md):
// by workspace and document, in the page's localStorage under a key per
// project root, read once the root is known, following the files the page
// sees renamed and deleted. The storage here is a fake that keeps its items
// in a map and counts the writes.

const ROOT = '/ws';
const KEY = 'fluidcad.workspace-picks:/ws';
const SHEETS = '@acme/nest:sheets';
const OTHER = '@acme/nest:other';
const JOB = '/ws/cuts/plate.job.json';

/** A part of the project, as the picker grants it. */
const part = (name: string, extra: Partial<PartPick> = {}): PartPick => ({
  absPath: `/ws/parts/${name}.part.js`, path: `parts/${name}.part.js`, exportName: name, kind: 'part', name: name.toUpperCase(), ...extra,
});
/** A package's part, the version picked. */
const SPACER: PartPick = {
  absPath: '/lib/@acme/kit/0.1.0/spacer.part.js', path: '@acme/kit/spacer.part.js', exportName: 'spacer', kind: 'part', name: 'Spacer',
  package: { name: '@acme/kit', version: '0.1.0' },
};

/** A storage that keeps its items in a map; `fails` makes every call throw. */
function storage(items: Record<string, string> = {}): WorkspacePicksStorage & { items: Map<string, string>; writes: number; fails: boolean } {
  const fake = {
    items: new Map(Object.entries(items)),
    writes: 0,
    fails: false,
    getItem(key: string) {
      if (fake.fails) {
        throw new Error('SecurityError');
      }
      return fake.items.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      if (fake.fails) {
        throw new Error('QuotaExceededError');
      }
      fake.writes += 1;
      fake.items.set(key, value);
    },
    removeItem(key: string) {
      if (fake.fails) {
        throw new Error('SecurityError');
      }
      fake.writes += 1;
      fake.items.delete(key);
    },
  };
  return fake;
}

/** A store on `kept`, its root known. */
function loaded(kept: WorkspacePicksStorage, root: string | null = ROOT): WorkspacePicks {
  const store = new WorkspacePicks(kept);
  store.load(root);
  return store;
}

const stored = (kept: ReturnType<typeof storage>, key = KEY) => JSON.parse(kept.items.get(key) ?? 'null');

describe('WorkspacePicks: kept past the page', () => {
  it('keeps what it holds for the project: a new store of the same root reads it back, the absolute path and the package included', () => {
    const kept = storage();
    const store = loaded(kept);
    store.grant(SHEETS, null, [part('bracket', { quantity: 3 }), SPACER]);
    expect(stored(kept)).toEqual({ version: 1, workspaces: [{ workspace: SHEETS, document: null, picks: [part('bracket', { quantity: 3 }), SPACER] }] });
    // The page loaded again.
    const again = loaded(kept);
    expect(again.list(SHEETS, null)).toEqual([part('bracket', { quantity: 3 }), SPACER]);
    expect(again.find(SHEETS, null, '@acme/kit/spacer.part.js', 'spacer')).toEqual(SPACER);
    // Read once: a second load reads nothing again.
    kept.items.delete(KEY);
    again.load(ROOT);
    expect(again.list(SHEETS, null)).toHaveLength(2);
  });

  it('keeps a store per project root: another project reads none of it; a root not known keeps nothing', () => {
    const kept = storage();
    loaded(kept).grant(SHEETS, null, [part('bracket')]);
    expect(loaded(kept, '/other').list(SHEETS, null)).toEqual([]);
    const unknown = loaded(kept, null);
    unknown.grant(SHEETS, null, [part('plate')]);
    expect(unknown.list(SHEETS, null)).toEqual([part('plate')]);
    expect([...kept.items.keys()]).toEqual([KEY]);
    expect(WorkspacePicks.storageKey('/other')).toBe('fluidcad.workspace-picks:/other');
  });

  it('keeps picks per workspace and per document, the document by its path from the root', () => {
    const kept = storage();
    const store = loaded(kept);
    store.grant(SHEETS, null, [part('a')]);
    store.grant(SHEETS, JOB, [part('b')]);
    store.grant(OTHER, null, [part('c')]);
    expect(store.list(SHEETS, null)).toEqual([part('a')]);
    expect(store.list(SHEETS, JOB)).toEqual([part('b')]);
    expect(store.list(OTHER, null)).toEqual([part('c')]);
    expect(store.list(OTHER, JOB)).toEqual([]);
    expect(stored(kept).workspaces.map((entry: any) => [entry.workspace, entry.document])).toEqual([[SHEETS, null], [SHEETS, 'cuts/plate.job.json'], [OTHER, null]]);
    expect(loaded(kept).list(SHEETS, JOB)).toEqual([part('b')]);
    // Copies: what is handed out changes nothing held.
    store.list(SHEETS, null)[0].path = 'changed';
    expect(store.list(SHEETS, null)).toEqual([part('a')]);
  });

  it('reads leniently: a value it cannot parse, or of another shape or version, is not read; a broken entry or pick is dropped, the rest kept', () => {
    for (const raw of ['not json', 'null', '[]', '{"version":2,"workspaces":[]}', '{"version":1,"workspaces":{}}', '{"version":1}']) {
      expect(loaded(storage({ [KEY]: raw })).list(SHEETS, null), raw).toEqual([]);
    }
    const good = part('good');
    const workspaces = [
      // Broken entries.
      null, 7, { workspace: '', document: null, picks: [good] }, { workspace: 3, document: null, picks: [good] }, { workspace: SHEETS, document: null, picks: 'all' },
      { workspace: SHEETS, document: '../out.job.json', picks: [good] }, { workspace: SHEETS, document: '/abs/a.job.json', picks: [good] },
      { workspace: SHEETS, document: 5, picks: [good] },
      // Broken picks among good ones; a field no pick has is not kept.
      {
        workspace: SHEETS,
        document: null,
        picks: [
          good, null, 'pick', { ...good, exportName: '' }, { ...good, exportName: 'b', kind: 'sketch' }, { ...good, exportName: 'c', absPath: 'ws/parts/good.part.js' },
          { ...good, exportName: 'd', path: '../parts/good.part.js' }, { ...good, exportName: 'e', path: '/ws/parts/good.part.js' },
          { ...good, exportName: 'f', quantity: 0 }, { ...good, exportName: 'g', quantity: 1.5 }, { ...good, exportName: 'h', package: { name: '@acme/kit' } },
          // A project pick whose two paths name two files.
          { ...good, exportName: 'i', path: 'parts/other.part.js' },
          // The same file and export twice: the first.
          { ...good, name: 'Twice' },
          { ...SPACER, secret: 'NEVER', package: { ...SPACER.package, extra: 'NEVER' } },
          { ...good, exportName: 'unnamed', name: '' },
        ],
      },
      // A second entry of the same workspace and document: the first is read.
      { workspace: SHEETS, document: null, picks: [part('late')] },
      { workspace: OTHER, document: 'cuts/plate.job.json', picks: [part('job')] },
      { workspace: OTHER, document: null, picks: [null] },
    ];
    const store = loaded(storage({ [KEY]: JSON.stringify({ version: 1, workspaces }) }));
    expect(store.list(SHEETS, null)).toEqual([good, SPACER, { ...good, exportName: 'unnamed', name: 'unnamed' }]);
    expect(store.list(OTHER, JOB)).toEqual([part('job')]);
    expect(store.list(OTHER, null)).toEqual([]);
    expect(JSON.stringify(store.list(SHEETS, null)).includes('NEVER')).toBe(false);
  });

  it(`holds at most ${WorkspacePicks.MAX} picks for a workspace and a document: a grant past it is refused whole; a pick held takes no more place`, () => {
    const kept = storage();
    const store = loaded(kept);
    const many = Array.from({ length: WorkspacePicks.MAX - 1 }, (_, at) => part(`p${at}`));
    expect(store.grant(SHEETS, null, many)).toBe(true);
    const writes = kept.writes;
    expect(store.grant(SHEETS, null, [part('a'), part('b')])).toBe(false);
    expect(store.list(SHEETS, null)).toHaveLength(WorkspacePicks.MAX - 1);
    expect(kept.writes).toBe(writes);
    expect(store.grant(SHEETS, null, [part('p0', { quantity: 2 }), part('a')])).toBe(true);
    expect(store.list(SHEETS, null)).toHaveLength(WorkspacePicks.MAX);
    expect(store.list(SHEETS, null)[0]).toEqual(part('p0', { quantity: 2 }));
    expect(store.grant(SHEETS, null, [part('b')])).toBe(false);
    // Another document, another workspace: a place of their own.
    expect(store.grant(SHEETS, JOB, [part('b')])).toBe(true);
    expect(store.grant(OTHER, null, [part('b')])).toBe(true);
    // Stored past it: the first are read.
    const workspaces = [{ workspace: SHEETS, document: null, picks: Array.from({ length: WorkspacePicks.MAX + 10 }, (_, at) => part(`q${at}`)) }];
    const read = loaded(storage({ [KEY]: JSON.stringify({ version: 1, workspaces }) }));
    expect(read.list(SHEETS, null)).toHaveLength(WorkspacePicks.MAX);
    expect(read.list(SHEETS, null).at(-1)!.exportName).toBe(`q${WorkspacePicks.MAX - 1}`);
  });

  it('keeps what was granted before the root was known, its document from the root, over what it read', () => {
    const kept = storage({ [KEY]: JSON.stringify({ version: 1, workspaces: [{ workspace: SHEETS, document: 'cuts/plate.job.json', picks: [part('a')] }] }) });
    const store = new WorkspacePicks(kept);
    store.grant(SHEETS, JOB, [part('b')]);
    store.grant(OTHER, null, [part('c')]);
    expect(kept.writes).toBe(0);
    const told = vi.fn();
    store.subscribe(told);
    store.load(ROOT);
    expect(store.list(SHEETS, JOB)).toEqual([part('a'), part('b')]);
    expect(store.list(OTHER, null)).toEqual([part('c')]);
    expect(told).toHaveBeenCalledTimes(1);
    expect(stored(kept).workspaces.map((entry: any) => [entry.workspace, entry.document, entry.picks.length]))
      .toEqual([[SHEETS, 'cuts/plate.job.json', 2], [OTHER, null, 1]]);
  });

  it('a storage that throws: the picks last the page\'s life', () => {
    const kept = storage();
    kept.fails = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = loaded(kept);
    expect(store.grant(SHEETS, null, [part('a')])).toBe(true);
    expect(store.list(SHEETS, null)).toEqual([part('a')]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    // No storage at all: the same.
    const none = new WorkspacePicks();
    none.load(ROOT);
    none.grant(SHEETS, null, [part('a')]);
    expect(none.list(SHEETS, null)).toEqual([part('a')]);
  });

  it('tells its listeners of every change with what made it, and of none that changed nothing', () => {
    const store = loaded(storage());
    const told = vi.fn();
    const stop = store.subscribe(told);
    const origin = {};
    store.grant(SHEETS, null, [part('a'), part('b')], origin);
    store.grant(SHEETS, null, []);
    store.forget(SHEETS, null, [{ path: 'parts/none.part.js', exportName: 'none' }]);
    store.forget(OTHER, null, null);
    expect(store.forget(SHEETS, null, [{ path: 'parts/a.part.js', exportName: 'a' }], 'menu')).toBe(1);
    store.fileRenamed('/ws/parts/none.part.js', '/ws/parts/other.part.js');
    store.fileRemoved('/ws/parts/none.part.js');
    store.clear(SHEETS, null);
    expect(told.mock.calls).toEqual([[origin], ['menu'], [undefined]]);
    stop();
    store.grant(SHEETS, null, [part('a')]);
    expect(told).toHaveBeenCalledTimes(3);
  });
});

describe('WorkspacePicks: the files the page sees change', () => {
  it('a picked file renamed: its picks are of the new path, in every workspace and document, and written; a package\'s pick is never touched', () => {
    const kept = storage();
    const store = loaded(kept);
    store.grant(SHEETS, null, [part('bracket', { quantity: 2 }), part('plate'), SPACER]);
    store.grant(OTHER, JOB, [part('bracket')]);
    store.fileRenamed('/ws/parts/bracket.part.js', '/ws/parts/sub/arm.part.js');
    const arm = { absPath: '/ws/parts/sub/arm.part.js', path: 'parts/sub/arm.part.js', exportName: 'bracket', kind: 'part', name: 'BRACKET' };
    expect(store.list(SHEETS, null)).toEqual([{ ...arm, quantity: 2 }, part('plate'), SPACER]);
    expect(store.list(OTHER, JOB)).toEqual([arm]);
    expect(loaded(kept).list(SHEETS, null)[0].path).toBe('parts/sub/arm.part.js');
    // Its old name is no pick now.
    expect(store.find(SHEETS, null, 'parts/bracket.part.js', 'bracket')).toBeNull();
    // The page never renames or deletes a package's file: a path of the library touches no pick.
    store.fileRenamed(SPACER.absPath, '/lib/@acme/kit/0.1.0/moved.part.js');
    store.fileRemoved(SPACER.absPath);
    expect(store.list(SHEETS, null).at(-1)).toEqual(SPACER);
  });

  it('a picked file deleted: its picks are gone; back on disk, back where they were; a rename after the deletion brings them back under the new name', () => {
    const kept = storage();
    const store = loaded(kept);
    store.grant(SHEETS, null, [part('a'), part('bracket'), part('c')]);
    store.fileRemoved('/ws/parts/bracket.part.js');
    expect(store.list(SHEETS, null)).toEqual([part('a'), part('c')]);
    expect(loaded(kept).list(SHEETS, null)).toEqual([part('a'), part('c')]);
    // A checkout writes it again.
    store.fileAdded('/ws/parts/bracket.part.js');
    expect(store.list(SHEETS, null)).toEqual([part('a'), part('bracket'), part('c')]);
    // The watcher told the old name gone before the rename answered.
    store.fileRemoved('/ws/parts/bracket.part.js');
    store.fileAdded('/ws/parts/arm.part.js');
    store.fileRenamed('/ws/parts/bracket.part.js', '/ws/parts/arm.part.js');
    expect(store.list(SHEETS, null)).toEqual([part('a'), { ...part('bracket'), absPath: '/ws/parts/arm.part.js', path: 'parts/arm.part.js' }, part('c')]);
    // Once given back, the deletion is not in mind any more.
    store.fileAdded('/ws/parts/bracket.part.js');
    expect(store.list(SHEETS, null)).toHaveLength(3);
  });

  it('a workspace\'s document renamed carries its picks to the new name; deleted takes them; back on disk, they are back', () => {
    const kept = storage();
    const store = loaded(kept);
    store.grant(SHEETS, JOB, [part('a')]);
    store.grant(OTHER, JOB, [part('b')]);
    store.fileRenamed(JOB, '/ws/cuts/sheet.job.json');
    expect(store.list(SHEETS, JOB)).toEqual([]);
    expect(store.list(SHEETS, '/ws/cuts/sheet.job.json')).toEqual([part('a')]);
    expect(store.list(OTHER, '/ws/cuts/sheet.job.json')).toEqual([part('b')]);
    expect(stored(kept).workspaces.map((entry: any) => entry.document)).toEqual(['cuts/sheet.job.json', 'cuts/sheet.job.json']);
    store.fileRemoved('/ws/cuts/sheet.job.json');
    expect(store.list(SHEETS, '/ws/cuts/sheet.job.json')).toEqual([]);
    expect(kept.items.has(KEY)).toBe(false);
    store.fileAdded('/ws/cuts/sheet.job.json');
    expect(store.list(SHEETS, '/ws/cuts/sheet.job.json')).toEqual([part('a')]);
    // Deleted, then renamed: back under the new name.
    store.fileRemoved('/ws/cuts/sheet.job.json');
    store.fileRenamed('/ws/cuts/sheet.job.json', '/ws/cuts/final.job.json');
    expect(store.list(OTHER, '/ws/cuts/final.job.json')).toEqual([part('b')]);
  });

  it('what the user removed stays removed: forgetting forgets what a deletion took, so the file back gives nothing back', () => {
    const store = loaded(storage());
    store.grant(SHEETS, null, [part('a'), part('b')]);
    store.grant(SHEETS, JOB, [part('c')]);
    store.fileRemoved('/ws/parts/a.part.js');
    store.fileRemoved(JOB);
    store.clear(SHEETS, null);
    store.forget(SHEETS, JOB, [{ path: 'parts/c.part.js', exportName: 'c' }]);
    store.fileAdded('/ws/parts/a.part.js');
    store.fileAdded(JOB);
    expect(store.list(SHEETS, null)).toEqual([]);
    expect(store.list(SHEETS, JOB)).toEqual([]);
  });
});
