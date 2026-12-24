// Unsaved text where no server is behind the page: kept as it is typed, back
// when the project opens again, and never set against a file that changed
// meanwhile without the user's word.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorDrafts, type Clash } from '../src/editor/drafts';
import type { ModelEntry, ProjectModels } from '../src/editor/models';
import type { Draft, DraftKeeper } from '../src/project/kept-project';

/** What of `ProjectModels` the drafts use, over plain texts. */
class FakeModels {
  readonly entries = new Map<string, ModelEntry & { text: string; saved: string }>();
  beforeSave: ((entry: ModelEntry) => Promise<boolean>) | null = null;
  private content: ((entry: ModelEntry) => void)[] = [];
  private dirty: (() => void)[] = [];

  constructor(files: Record<string, string>) {
    Object.entries(files).forEach(([path, text]) => this.add(path, text));
  }

  add(relPath: string, text: string) {
    const entry: any = { absPath: `/p/${relPath}`, relPath, mtimeMs: 0, savedText: text, text, saved: text };
    entry.model = { getValue: () => entry.text };
    this.entries.set(entry.absPath, entry);
    return entry;
  }

  list = () => [...this.entries.values()];
  get = (absPath: string) => this.entries.get(absPath);
  isDirty = (absPath: string) => this.entries.has(absPath) && this.entries.get(absPath)!.text !== this.entries.get(absPath)!.saved;
  dirtyPaths = () => [...this.entries.keys()].filter(this.isDirty);
  onContentChange = (listener: (entry: ModelEntry) => void) => { this.content.push(listener); };
  onDirtyChange = (listener: () => void) => { this.dirty.push(listener); };
  createUnsaved = (relPath: string, text: string) => Object.assign(this.add(relPath, text), { saved: '\0' });
  forget = (absPath: string) => { this.entries.delete(absPath); };
  setContentAsEdit = (absPath: string, text: string) => this.type(absPath.slice(3), text);
  markSaved = (absPath: string) => {
    const entry = this.entries.get(absPath)!;
    entry.saved = entry.savedText = entry.text;
    this.dirty.forEach((listener) => listener());
  };

  type(relPath: string, text: string): void {
    const entry = this.entries.get(`/p/${relPath}`)!;
    entry.text = text;
    this.content.forEach((listener) => listener(entry));
    this.dirty.forEach((listener) => listener());
  }

  async save(relPath: string): Promise<boolean> {
    const entry = this.entries.get(`/p/${relPath}`)!;
    if (!await this.beforeSave!(entry)) {
      return false;
    }
    this.markSaved(entry.absPath);
    return true;
  }
}

describe('unsaved text', () => {
  let kept: Map<string, Draft>;
  let stored: Set<string>;
  let tellStored: () => void;
  let leaving: Parameters<DraftKeeper['beforeLeaving']>[0];
  let clashes: string[];
  let asked: string[];
  let answer: (clash: Clash) => void;

  beforeEach(() => {
    vi.useFakeTimers();
    kept = new Map();
    stored = new Set();
    clashes = [];
    asked = [];
    answer = () => {};
  });

  afterEach(() => { vi.useRealTimers(); });

  const open = async (files: Record<string, string>) => {
    const models = new FakeModels(files);
    const restored: string[] = [];
    const drafts: EditorDrafts = new EditorDrafts({
      models: models as unknown as ProjectModels,
      keeper: {
        all: async () => [...kept.values()],
        keep: async (draft) => { kept.set(draft.path, draft); },
        drop: async (path) => { kept.delete(path); },
        isStored: (path) => stored.has(path),
        onStored: (listener) => { tellStored = listener; },
        beforeLeaving: (keeper) => { leaving = keeper; },
      },
      onRestored: ({ relPath }) => restored.push(relPath),
      onClashes: () => { clashes = drafts.clashes.map(({ path, mine, theirs }) => `${path}: ${mine} / ${theirs}`); },
      ask: async (clash) => { asked.push(clash.path); answer(clash); },
    });
    await drafts.restore();
    return { models, drafts, restored };
  };
  const pass = () => vi.advanceTimersByTimeAsync(300);

  it('is kept a moment after it is typed, and until its file is stored, not only written', async () => {
    const { models } = await open({ 'a.js': 'a' });
    models.type('a.js', 'a1');
    expect(leaving.isBehind()).toBe(true);
    models.type('a.js', 'a12');
    await pass();
    expect([...kept.values()]).toEqual([{ path: 'a.js', text: 'a12', base: 'a' }]);
    expect(leaving.isBehind()).toBe(false);
    await models.save('a.js');
    await pass();
    expect(kept.size).toBe(1);
    stored.add('a.js');
    tellStored();
    await pass();
    expect(kept.size).toBe(0);
  });

  it('is dropped when it is taken back', async () => {
    stored.add('a.js');
    const { models } = await open({ 'a.js': 'a' });
    models.type('a.js', 'a1');
    await pass();
    models.type('a.js', 'a');
    await pass();
    expect(kept.size).toBe(0);
  });

  it('is written at once when the page goes away', async () => {
    const { models } = await open({ 'a.js': 'a' });
    models.type('a.js', 'a1');
    await leaving.flush();
    expect(kept.get('a.js')?.text).toBe('a1');
  });

  it('is back in the editor, unsaved, and drops what its file came to hold anyway', async () => {
    kept.set('a.js', { path: 'a.js', text: 'typed', base: 'a' });
    kept.set('b.js', { path: 'b.js', text: 'b', base: 'old b' });
    const { models, restored } = await open({ 'a.js': 'a', 'b.js': 'b' });
    expect(restored).toEqual(['a.js']);
    expect(models.dirtyPaths()).toEqual(['/p/a.js']);
    expect(clashes).toEqual([]);
    await pass();
    expect([...kept.keys()]).toEqual(['a.js']);
    expect(await models.save('a.js')).toBe(true);
  });

  it('whose file changed since is saved only once the user chose it', async () => {
    kept.set('a.js', { path: 'a.js', text: 'typed', base: 'a' });
    const { models, drafts } = await open({ 'a.js': 'theirs' });
    expect(clashes).toEqual(['a.js: typed / theirs']);
    // Dismissed: nothing happens to either.
    expect(await models.save('a.js')).toBe(false);
    expect(asked).toEqual(['a.js']);
    await pass();
    expect(kept.get('a.js')).toEqual({ path: 'a.js', text: 'typed', base: 'a' });
    answer = (clash) => drafts.settle(clash, 'mine');
    expect(await models.save('a.js')).toBe(true);
    expect(clashes).toEqual([]);
    expect(models.get('/p/a.js')!.text).toBe('typed');
  });

  it('gives way to the file when the user says so', async () => {
    kept.set('a.js', { path: 'a.js', text: 'typed', base: 'a' });
    stored.add('a.js');
    const { models, drafts } = await open({ 'a.js': 'theirs' });
    drafts.settle(drafts.clashes[0], 'theirs');
    await pass();
    expect(models.get('/p/a.js')!.text).toBe('theirs');
    expect(models.dirtyPaths()).toEqual([]);
    expect(kept.size).toBe(0);
  });

  it('outlives its file, which is there again once it is saved, or stays deleted', async () => {
    kept.set('gone.js', { path: 'gone.js', text: 'typed', base: 'was' });
    const first = await open({});
    expect(clashes).toEqual(['gone.js: typed / null']);
    expect(first.models.get('/p/gone.js')!.text).toBe('typed');
    first.drafts.settle(first.drafts.clashes[0], 'mine');
    expect(await first.models.save('gone.js')).toBe(true);
    stored.add('gone.js');
    await pass();
    expect(kept.size).toBe(0);

    kept.set('gone.js', { path: 'gone.js', text: 'typed', base: 'was' });
    const second = await open({});
    second.drafts.settle(second.drafts.clashes[0], 'theirs');
    await pass();
    expect(second.models.list()).toEqual([]);
    expect(kept.size).toBe(0);
  });

  it('is asked about when its file changes while the page is open, and no longer once it changed back', async () => {
    const { models, drafts } = await open({ 'a.js': 'a' });
    models.type('a.js', 'typed');
    drafts.clash(models.get('/p/a.js')!, 'theirs');
    expect(clashes).toEqual(['a.js: typed / theirs']);
    models.type('a.js', 'typed on');
    expect(drafts.clashes[0].mine).toBe('typed on');
    drafts.clash(models.get('/p/a.js')!, 'a');
    expect(clashes).toEqual([]);
  });

  it('stays with the page where the browser keeps nothing', async () => {
    const { models } = await open({ 'a.js': 'a' });
    kept.set = () => { throw new Error('no room'); };
    models.type('a.js', 'typed');
    await pass();
    expect(leaving.isBehind()).toBe(false);
    expect(models.dirtyPaths()).toEqual(['/p/a.js']);
  });
});
