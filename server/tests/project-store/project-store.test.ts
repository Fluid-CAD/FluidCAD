import { describe, expect, it } from 'vitest';
import { ProjectTooLargeError } from '../../src/project-store/directory-files.ts';
import { FakeDisk } from '../fixtures/fake-directory.ts';
import { atRest, endingAnywhere, openStored } from '../fixtures/stored-project.ts';

const text = (bytes: Uint8Array | null | undefined) => bytes && new TextDecoder().decode(bytes);
const refusal = (name: string) => new DOMException(name, name);

/** A disk with `files` on it. */
function diskOf(files: Record<string, string>, options?: { ignoresCase?: boolean }): FakeDisk {
  const disk = new FakeDisk(options);
  Object.entries(files).forEach(([path, content]) => disk.outside.write(path, content));
  return disk;
}

describe('opening a stored project', () => {
  it('reads every file and folder, with the time each has, and leaves out what is never edited', async () => {
    const disk = diskOf({ 'plate.part.js': 'plate', 'parts/lid.js': '\uFEFFlid\r\n', 'node_modules/a/index.js': 'a', 'parts/node_modules/b.js': 'b', '.git/config': 'c', '.gitignore': 'out\n', 'packages/.tmp/1-x/tree/a.js': 'scratch' });
    disk.outside.makeDirectory('empty/inner');
    disk.outside.link('linked.js');
    const { files, store, at, states } = await openStored(disk);

    expect(files.list(store.root).map(({ name }) => name).sort()).toEqual(['.gitignore', 'empty', 'packages', 'parts', 'plate.part.js']);
    expect(files.list(at('parts'))).toEqual([{ name: 'lid.js', kind: 'file' }]);
    expect(files.list(at('empty/inner'))).toEqual([]);
    expect(files.readText(at('parts/lid.js'))).toBe('\uFEFFlid\r\n');
    expect(files.stat(at('plate.part.js')).mtimeMs).toBe(disk.outside.mtimeOf('plate.part.js'));
    expect(store.state).toEqual({ status: 'saved', waiting: 0, stored: 0, unsaved: [], blocked: null });
    expect(states).toEqual([]);
  });

  it('refuses a folder too large to hold, before it reads a file of it', async () => {
    const disk = diskOf({ 'a.bin': 'x'.repeat(600), 'b.bin': 'x'.repeat(600) });
    disk.fails = (operation) => (operation === 'read' ? refusal('NotReadableError') : null);

    await expect(openStored(disk, { limits: { maxBytes: 1000 } })).rejects.toThrow(ProjectTooLargeError);
    await expect(openStored(disk, { limits: { maxFiles: 1 } })).rejects.toThrow(ProjectTooLargeError);
  });

  it('says which files it could not read, and never writes over one', async () => {
    const disk = diskOf({ 'a.js': 'a', 'locked.js': 'theirs' });
    disk.fails = (operation, path) => (operation === 'read' && path === 'locked.js' ? refusal('NotReadableError') : null);
    const { store, files, at } = await openStored(disk);
    disk.fails = () => null;

    expect([...store.unreadable.keys()]).toEqual(['locked.js']);
    expect(files.exists(at('locked.js'))).toBe(false);
    files.write(at('locked.js'), 'ours');
    expect((await store.flush()).unsaved).toMatchObject([{ path: 'locked.js', reason: 'conflict' }]);
    expect(disk.outside.tree()['locked.js']).toBe('theirs');
  });

  it('reads a file again that was replaced as it was being read', async () => {
    const disk = diskOf({ 'a.js': 'old' });
    let reads = 0;
    disk.after = (operation) => {
      if (operation === 'get-file' && ++reads === 2) {
        disk.outside.write('a.js', 'new');
      }
    };
    const { files, at } = await openStored(disk);
    expect(files.readText(at('a.js'))).toBe('new');
  });

  it('sweeps the swap files a browser that ended left, and no younger or other one', async () => {
    const disk = diskOf({ 'a.js': 'a', 'a.js.crswap': 'half', 'a.js.1.crswap': 'half', 'mine.crswap': 'mine', 'b.js': 'b' });
    const longAgo = Date.now() - 3_600_000;
    ['a.js.crswap', 'a.js.1.crswap', 'mine.crswap'].forEach((path) => disk.outside.write(path, 'half', longAgo));
    disk.outside.write('b.js.crswap', 'half');
    const { files, store } = await openStored(disk);

    expect(Object.keys(disk.outside.tree())).toEqual(['a.js', 'b.js', 'b.js.crswap', 'mine.crswap']);
    expect(files.list(store.root).map(({ name }) => name).sort()).toEqual(['a.js', 'b.js']);
  });

  it('opens a folder that may be read and not written', async () => {
    const disk = diskOf({ 'a.js': 'a', 'b.js.fluidcad-renaming': 'b' });
    disk.outside.write('a.js.crswap', 'half', 1000);
    disk.fails = (operation) => (['create', 'open-stream', 'remove'].includes(operation) ? refusal('NotAllowedError') : null);
    const { files, at, store } = await openStored(disk);
    expect(files.readText(at('a.js'))).toBe('a');
    expect([...store.unreadable.keys()]).toEqual(['b.js.fluidcad-renaming']);
  });
});

describe('storing what the engine does', () => {
  it('stores every kind of change, bytes as they are', async () => {
    const disk = diskOf({ 'plate.part.js': 'plate', 'old/a.js': 'a', 'old/deep/b.js': 'b', 'gone/c.js': 'c' });
    const { files, store, at } = await openStored(disk);

    files.write(at('plate.part.js'), '\uFEFFplate\r\n');
    files.write(at('new.bin'), new Uint8Array([0, 255, 128]));
    files.makeDirectory(at('empty/inner'));
    files.move(at('old'), at('fresh'));
    files.removeTree(at('gone'));
    files.append(at('log.txt'), 'one');
    files.append(at('log.txt'), 'two');
    expect(store.state.status).toBe('saving');
    expect(await store.flush()).toEqual({ status: 'saved', waiting: 0, stored: 0, unsaved: [], blocked: null });

    expect(disk.outside.tree()).toEqual({
      'empty/inner': null, 'fresh/a.js': 'a', 'fresh/deep/b.js': 'b', 'log.txt': 'onetwo', 'new.bin': '\0\uFFFD\uFFFD', 'plate.part.js': '\uFEFFplate\r\n',
    });
    expect([...disk.outside.read('new.bin')]).toEqual([0, 255, 128]);
  });

  it('touches no file that did not change', async () => {
    const disk = diskOf({ 'a.js': 'a\r\n', 'b.js': 'b' });
    const before = disk.outside.mtimeOf('a.js');
    const { files, store, at } = await openStored(disk);
    files.write(at('b.js'), 'c');
    await store.flush();
    await store.close();
    expect(disk.outside.mtimeOf('a.js')).toBe(before);
  });

  it('counts how far along it is', async () => {
    const disk = new FakeDisk();
    const { files, store, at, states } = await openStored(disk);
    for (let i = 0; i < 20; i++) {
      files.write(at(`${i}.js`), String(i));
    }
    await store.flush();
    expect(states.at(-1).status).toBe('saved');
    expect(Math.max(...states.map(({ waiting }) => waiting))).toBe(20);
    expect(states.at(-1).stored).toBe(20);
    expect(states.every(({ status, waiting }) => (status === 'saving') === waiting > 0)).toBe(true);
  });

  it('stores a file that changes faster than it can be written as it is in the end, one write at a time', async () => {
    const disk = diskOf({ 'a.js': '0' });
    let closes = 0;
    disk.after = (operation) => { closes += Number(operation === 'close'); };
    const { files, store, at } = await openStored(disk);
    for (let i = 1; i <= 50; i++) {
      files.write(at('a.js'), String(i));
      if (i % 10 === 0) {
        await null;
      }
    }
    expect((await store.flush()).status).toBe('saved');
    expect(disk.outside.tree()).toEqual({ 'a.js': '50' });
    expect(closes).toBeLessThan(10);
  });

  it('keeps the scratch of an install in memory, and stores the package it makes', async () => {
    const disk = diskOf({ 'packages/@acme/kit/1.0.0/manifest.json': '{}' });
    const { files, store, at, events } = await openStored(disk);
    files.makeDirectory(at('packages/.tmp/0-x/tree'));
    files.write(at('packages/.tmp/0-x/tree/manifest.json'), '{"v":2}');
    files.write(at('packages/.tmp/0-x/tree/index.js'), 'index');
    files.makeDirectory(at('packages/@acme/kit'));
    files.move(at('packages/@acme/kit/1.0.0'), at('packages/.tmp/0-x/removed'));
    files.move(at('packages/.tmp/0-x/tree'), at('packages/@acme/kit/2.0.0'));
    files.removeTree(at('packages/.tmp/0-x'));
    files.removeEmptyDirectory(at('packages/.tmp'));
    await store.flush();

    expect(disk.outside.tree()).toEqual({ 'packages/@acme/kit/2.0.0/index.js': 'index', 'packages/@acme/kit/2.0.0/manifest.json': '{"v":2}' });
    expect(events.engine).toEqual([]);
  });

  it('takes no notice of files outside the project, but of ones moved in and out', async () => {
    const disk = diskOf({ 'a.js': 'a' });
    const { files, store, at } = await openStored(disk);
    files.makeDirectory('/elsewhere');
    files.write('/elsewhere/b.js', 'b');
    files.move('/elsewhere/b.js', at('b.js'));
    files.move(at('a.js'), '/elsewhere/a.js');
    await store.flush();
    expect(disk.outside.tree()).toEqual({ 'b.js': 'b' });
  });

  it('renames where only the case differs, on a disk that ignores case and one that does not', async () => {
    for (const ignoresCase of [true, false]) {
      const disk = diskOf({ 'Part.js': 'part', 'Lib/a.js': 'a', 'Lib/deep/b.js': 'b' }, { ignoresCase });
      const { files, store, at } = await openStored(disk);
      files.move(at('Part.js'), at('part.js'));
      files.move(at('Lib'), at('lib'));
      expect((await store.flush()).status).toBe('saved');
      expect(disk.outside.tree()).toEqual({ 'lib/a.js': 'a', 'lib/deep/b.js': 'b', 'part.js': 'part' });
    }
  });

  it('keeps a folder that holds files the browser does not show, and says so', async () => {
    const disk = diskOf({ 'kit/a.js': 'a', 'kit/~hidden.js': 'hidden', 'other/b.js': 'b' });
    disk.outside.link('kit/link.js');
    disk.outside.link('other/link.js');
    const { files, store, at, kept } = await openStored(disk);
    files.move(at('kit'), at('tools'));
    files.removeTree(at('other'));

    expect((await store.flush()).status).toBe('saved');
    expect(disk.outside.tree()).toEqual({ 'kit/link.js': 'link', 'kit/~hidden.js': 'hidden', 'other/link.js': 'link', 'tools/a.js': 'a' });
    expect(kept.sort()).toEqual(['kit', 'other']);
    expect(files.list(at('kit'))).toEqual([]);
  });

  it('tells the engine of its own changes once each, with the time its files give, and none of an ignored file', async () => {
    const disk = diskOf({ 'a.js': 'a', 'b.js': 'b', '.gitignore': 'out\n' });
    const { files, store, at, events, told } = await openStored(disk);
    files.write(at('a.js'), 'a2');
    files.write(at('a.js'), 'a3');
    files.write(at('temporary.js'), 't');
    files.removeFile(at('temporary.js'));
    files.move(at('b.js'), at('c.part.js'));
    files.makeDirectory(at('out'));
    files.write(at('out/x.step'), 'x');
    files.makeDirectory(at('.fluidcad'));
    files.write(at('.fluidcad/editor.json'), '{}');
    expect(told).toEqual([]);
    await null;

    expect(events.engine).toEqual(['file-changed a.js', 'file-added c.part.js', 'file-removed b.js']);
    expect(told[0]).toEqual({ type: 'file-changed', path: 'a.js', absPath: at('a.js'), kind: 'source', mtimeMs: files.stat(at('a.js')).mtimeMs });
    expect(told[1].kind).toBe('model');
    files.write(at('.gitignore'), '');
    files.write(at('out/x.step'), 'y');
    await null;
    expect(events.engine.slice(3)).toEqual(['file-changed .gitignore', 'file-changed out/x.step']);

    await store.flush();
    expect(await store.adoptOutsideChanges()).toEqual([]);
    expect(events.outside).toEqual([]);
  });

  it('stores what is left as it closes, and nothing after', async () => {
    const disk = diskOf({ 'a.js': 'a' });
    const { files, store, at } = await openStored(disk);
    files.write(at('a.js'), 'b');
    const closing = store.close();
    files.write(at('a.js'), 'c');
    expect((await closing).status).toBe('saved');
    expect(disk.outside.tree()).toEqual({ 'a.js': 'b' });
  });
});

describe('a change that cannot be stored', () => {
  it('is reported with the reason, holds up no other file, and leaves the old content', async () => {
    const disk = diskOf({ 'a.js': 'a', 'b.js': 'b', 'c.js': 'c', 'd.js': 'd' });
    disk.outside.makeReadOnly('b.js');
    disk.fails = (operation, path) => (operation === 'close' && path === 'c.js' ? new DOMException('Blocked by Safe Browsing.', 'AbortError') : null);
    const { files, store, at } = await openStored(disk);
    for (const name of ['a.js', 'b.js', 'c.js', 'd.js', 'e~.js']) {
      files.write(at(name), 'new');
    }
    files.write(at('~f.js'), 'new');
    const state = await store.flush();

    expect(state.status).toBe('failed');
    expect(state.unsaved.map(({ path, reason }) => [path, reason])).toEqual([['b.js', 'locked'], ['c.js', 'refused'], ['~f.js', 'name']]);
    expect(state.unsaved[1].message).toBe('Blocked by Safe Browsing.');
    expect(disk.outside.tree()).toEqual({ 'a.js': 'new', 'b.js': 'b', 'c.js': 'c', 'd.js': 'new', 'e~.js': 'new' });
  });

  it('is tried again by itself when the reason may pass, and stored', async () => {
    const disk = diskOf({ 'a.js': 'a' });
    let left = 3;
    disk.fails = (operation) => (operation === 'close' && left-- > 0 ? refusal('NoModificationAllowedError') : null);
    const { files, store, at, states } = await openStored(disk, { retryDelaysMs: [1, 5] });
    files.write(at('a.js'), 'b');
    await expect.poll(() => store.state.status).toBe('saved');
    expect(disk.outside.tree()).toEqual({ 'a.js': 'b' });
    expect(states.filter(({ status }) => status === 'failed').length).toBeGreaterThan(0);
  });

  it('on a full disk stays unsaved until there is room, and leaves no empty file', async () => {
    const disk = diskOf({ 'big.step': 'x'.repeat(90) });
    disk.quota = 100;
    const { files, store, at } = await openStored(disk);
    files.write(at('new.js'), 'y'.repeat(50));
    expect((await store.flush()).unsaved).toMatchObject([{ path: 'new.js', reason: 'quota' }]);
    expect(Object.keys(disk.outside.tree())).toEqual(['big.step']);

    files.removeFile(at('big.step'));
    expect((await store.flush()).status).toBe('saved');
    expect(Object.keys(disk.outside.tree())).toEqual(['new.js']);
  });

  it('on a full disk keeps no file from it that fits', async () => {
    const disk = new FakeDisk();
    disk.quota = 100;
    const { files, store, at } = await openStored(disk);
    files.write(at('large.step'), 'x'.repeat(300));
    files.write(at('small.js'), 'y'.repeat(90));
    files.write(at('tiny.js'), 'z');
    await store.flush();
    expect((await store.flush()).unsaved).toMatchObject([{ path: 'large.step', reason: 'quota' }]);
    expect(Object.keys(disk.outside.tree())).toEqual(['small.js', 'tiny.js']);
  });

  it('gives way to the next change of the file', async () => {
    const disk = diskOf({ 'a.js': 'a' });
    disk.outside.makeReadOnly('a.js');
    const { files, store, at } = await openStored(disk);
    files.write(at('a.js'), 'b');
    await store.flush();
    disk.outside.makeReadOnly('a.js', false);
    files.write(at('a.js'), 'c');
    expect((await store.flush()).status).toBe('saved');
    files.write(at('~x.js'), 'x');
    expect((await store.flush()).status).toBe('failed');
    files.move(at('~x.js'), at('x.js'));
    expect((await store.flush()).status).toBe('saved');
    expect(disk.outside.tree()).toEqual({ 'a.js': 'c', 'x.js': 'x' });
  });

  it('keeps the old file of a rename whose new one cannot be stored, through whatever follows', async () => {
    const disk = diskOf({ 'a.js': 'a', 'b.js': 'b' });
    let isFull = true;
    disk.fails = (operation, path) => (isFull && operation === 'close' && path === 'c.js' ? refusal('QuotaExceededError') : null);
    const { files, store, at } = await openStored(disk);
    files.move(at('a.js'), at('c.js'));
    files.write(at('a.js'), 'another');
    const state = await store.flush();
    expect(state.unsaved.map(({ path, reason }) => [path, reason])).toEqual([['a.js', 'quota'], ['c.js', 'quota']]);
    expect(disk.outside.tree()).toEqual({ 'a.js': 'a', 'b.js': 'b' });

    isFull = false;
    expect((await store.flush()).status).toBe('saved');
    expect(disk.outside.tree()).toEqual({ 'a.js': 'another', 'b.js': 'b', 'c.js': 'a' });
  });

  it('untangles files that changed places while nothing could be stored', async () => {
    const disk = diskOf({ 'a.js': 'a', 'b.js': 'b', 't.js': 'old t' });
    let isFull = true;
    disk.fails = (operation) => (isFull && operation === 'close' ? refusal('QuotaExceededError') : null);
    const { files, store, at } = await openStored(disk);
    files.move(at('a.js'), at('t.js'));
    files.move(at('b.js'), at('a.js'));
    files.move(at('t.js'), at('b.js'));
    expect((await store.flush()).status).toBe('failed');
    expect(disk.outside.tree()).toEqual({ 'a.js': 'a', 'b.js': 'b', 't.js': 'old t' });
    isFull = false;
    await expect.poll(async () => (await store.retry()).status).toBe('saved');
    expect(disk.outside.tree()).toEqual({ 'a.js': 'b', 'b.js': 'a' });
  });

  it('waits when the permission is gone, asks nothing of the disk meanwhile, and is stored when it is back', async () => {
    const disk = diskOf({ 'a.js': 'a', 'b.js': 'b' });
    const { files, store, at } = await openStored(disk);
    disk.permission = 'prompt';
    files.write(at('a.js'), 'a2');
    expect(await store.flush()).toMatchObject({ status: 'failed', blocked: 'permission', unsaved: [{ path: 'a.js', reason: 'permission' }] });
    const { operations } = disk;
    files.write(at('b.js'), 'b2');
    files.write(at('a.js'), 'a3');
    expect((await store.flush()).unsaved).toHaveLength(2);
    expect(disk.operations).toBe(operations);
    expect(await store.retry()).toMatchObject({ status: 'failed', blocked: 'permission' });

    disk.permission = 'granted';
    expect(await store.retry()).toMatchObject({ status: 'saved', blocked: null });
    expect(disk.outside.tree()).toEqual({ 'a.js': 'a3', 'b.js': 'b2' });
  });

  it('says when the folder itself is gone, and only then', async () => {
    const disk = diskOf({ 'a.js': 'a', 'parts/b.js': 'b' });
    const { files, store, at } = await openStored(disk);
    disk.outside.remove('parts');
    files.write(at('parts/b.js'), 'b2');
    expect(await store.flush()).toMatchObject({ blocked: null, unsaved: [{ path: 'parts/b.js', reason: 'conflict', conflict: { theirs: null } }] });
    disk.isThere = false;
    files.write(at('a.js'), 'a2');
    expect(await store.flush()).toMatchObject({ blocked: 'folder-gone' });
    disk.isThere = true;
    expect((await store.retry()).unsaved.map(({ path }) => path)).toEqual(['parts/b.js']);
    expect(disk.outside.tree()).toEqual({ 'a.js': 'a2' });
  });

  it('is kept when another tab takes the project, which nothing is written to any more', async () => {
    const disk = diskOf({ 'a.js': 'a', 'b.js': 'b' });
    const { files, store, at } = await openStored(disk);
    store.stop();
    files.write(at('a.js'), 'a2');
    expect(await store.flush()).toMatchObject({ status: 'failed', blocked: 'stopped' });
    expect(await store.retry()).toMatchObject({ blocked: 'stopped' });
    expect(disk.outside.tree()).toEqual({ 'a.js': 'a', 'b.js': 'b' });
  });

  it('of a tab that lost the project unnoticed does not replace what the new one stored', async () => {
    const disk = diskOf({ 'a.js': 'a' });
    const [first, second] = [await openStored(disk), await openStored(disk)];
    second.files.write(second.at('a.js'), 'second');
    await second.store.flush();
    first.files.write(first.at('a.js'), 'first');
    const { unsaved: [{ reason, conflict }] } = await first.store.flush();
    expect([reason, text(conflict.ours), text(conflict.theirs)]).toEqual(['conflict', 'first', 'second']);
    expect(disk.outside.tree()).toEqual({ 'a.js': 'second' });
  });
});

describe('a tab that ends in the middle', () => {
  it('of an edit leaves the old content or the new', async () => {
    const operations = await endingAnywhere(() => diskOf({ 'a.js': 'old' }), ({ files, at }) => files.write(at('a.js'), 'the new one'), (_disk, left, { files, at }) => {
      expect(['old', 'the new one']).toContain(left['a.js']);
      expect(files.readText(at('a.js'))).toBe(left['a.js']);
    });
    expect(operations).toBeGreaterThan(3);
  });

  it('of making a file leaves none, an empty one or all of it', async () => {
    await endingAnywhere(() => new FakeDisk(), ({ files, at }) => files.write(at('a.js'), 'whole'), (_disk, left) => {
      expect([undefined, '', 'whole']).toContain(left['a.js']);
    });
  });

  it('of renaming a file or a folder leaves every file under one of its names, whole', async () => {
    const files = { 'kit/a.js': 'a', 'kit/deep/b.js': 'b', 'kit/deep/c.js': 'c', 'd.js': 'd' };
    const operations = await endingAnywhere(() => diskOf(files), (project) => {
      project.files.move(project.at('kit'), project.at('tools'));
      project.files.move(project.at('d.js'), project.at('e.js'));
    }, (_disk, left) => {
      const holds = (content: string, ...paths: string[]) => expect(paths.map((path) => left[path])).toContain(content);
      holds('a', 'kit/a.js', 'tools/a.js');
      holds('b', 'kit/deep/b.js', 'tools/deep/b.js');
      holds('c', 'kit/deep/c.js', 'tools/deep/c.js');
      holds('d', 'd.js', 'e.js');
    });
    expect(operations).toBeGreaterThan(40);
  });

  it('of changing the case of a name leaves the file under one of the two once the project is open again', async () => {
    for (const ignoresCase of [true, false]) {
      await endingAnywhere(() => diskOf({ 'Lib/a.js': 'a', 'Part.js': 'part' }, { ignoresCase }), ({ files, at }) => {
        files.move(at('Part.js'), at('part.js'));
        files.move(at('Lib'), at('lib'));
      }, async (disk, _left, { files, at }) => {
        const holds = (content: string, ...paths: string[]) => expect(paths.map((path) => files.exists(at(path)) && files.readText(at(path)))).toContain(content);
        holds('part', 'Part.js', 'part.js');
        holds('a', 'Lib/a.js', 'lib/a.js');
        expect(Object.keys(disk.outside.tree()).filter((path) => path.includes('renaming'))).toEqual([]);
      });
    }
  });

  it('of a rename and the edits that follow it never loses the text of either', async () => {
    await endingAnywhere(() => diskOf({ 'size.js': 'size', 'plate.js': 'import size' }), ({ files, at }) => {
      files.move(at('size.js'), at('sizes.js'));
      files.write(at('plate.js'), 'import sizes');
    }, (_disk, left) => {
      expect([left['size.js'], left['sizes.js']]).toContain('size');
      expect(['import size', 'import sizes']).toContain(left['plate.js']);
    });
  });

  it('of putting a package in place marks it as installed last, and of removing one first', async () => {
    const kit = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`packages/@acme/kit/1.0.0/${i}.js`, String(i)]));
    const disk = diskOf({ ...kit, 'packages/@acme/kit/1.0.0/manifest.json': '{}' });
    const changed: string[] = [];
    disk.after = (operation, path) => {
      if (operation === 'close' || operation === 'remove') {
        changed.push(`${operation} ${path.split('/').at(-1)}`);
      }
    };
    const { files, store, at } = await openStored(disk);
    files.makeDirectory(at('packages/@acme/kit'));
    files.move(at('packages/@acme/kit/1.0.0'), at('packages/@acme/kit/1.0.1'));
    await store.flush();
    const [closes, removals] = [changed.filter((what) => what.startsWith('close')), changed.filter((what) => what.startsWith('remove'))];
    expect(closes.at(-1)).toBe('close manifest.json');
    expect(removals[0]).toBe('remove manifest.json');
  });

  it('of putting a package in place marks it as installed only once every file of it is stored, one that fails or is large too', async () => {
    const disk = new FakeDisk();
    disk.fails = (operation, path) => (operation === 'close' && path.endsWith('large.js') ? refusal('QuotaExceededError') : null);
    const { files, store, at } = await openStored(disk);
    files.makeDirectory(at('packages/.tmp/0-x/tree'));
    for (const file of ['large.js', 'manifest.json', 'small.js']) {
      files.write(at(`packages/.tmp/0-x/tree/${file}`), file);
    }
    files.makeDirectory(at('packages/@acme/kit'));
    files.move(at('packages/.tmp/0-x/tree'), at('packages/@acme/kit/1.0.0'));
    await store.flush();
    expect(disk.outside.tree()).toEqual({ 'packages/@acme/kit/1.0.0/small.js': 'small.js' });
    disk.fails = () => null;
    await store.retry();
    expect(Object.keys(disk.outside.tree()).sort()).toEqual(['large.js', 'manifest.json', 'small.js'].map((file) => `packages/@acme/kit/1.0.0/${file}`));
    expect(store.state.status).toBe('saved');
  });
});

describe('what another program does', () => {
  it('is taken over and told: files edited, added and removed, folders made and removed', async () => {
    const disk = diskOf({ 'a.js': 'a', 'b.js': 'b', 'kit/c.js': 'c', '.gitignore': 'out\n' });
    const { files, store, at, events, told } = await openStored(disk);
    disk.outside.write('a.js', 'a2');
    disk.outside.remove('b.js');
    disk.outside.write('new/deep/d.part.js', 'd');
    disk.outside.rename('kit', 'tools');
    disk.outside.makeDirectory('empty');
    disk.outside.write('out/x.step', 'x');
    disk.outside.write('node_modules/x/index.js', 'x');

    expect(await store.adoptOutsideChanges()).toEqual([]);
    expect(events.outside.sort()).toEqual(['file-added new/deep/d.part.js', 'file-added tools/c.js', 'file-changed a.js', 'file-removed b.js', 'file-removed kit/c.js']);
    expect(told.find(({ path }) => path === 'a.js')).toEqual({ type: 'file-changed', path: 'a.js', absPath: at('a.js'), kind: 'source', mtimeMs: disk.outside.mtimeOf('a.js') });
    expect(files.readText(at('a.js'))).toBe('a2');
    expect(files.stat(at('a.js')).mtimeMs).toBe(disk.outside.mtimeOf('a.js'));
    expect(files.readText(at('out/x.step'))).toBe('x');
    expect(files.list(store.root).map(({ name }) => name).sort()).toEqual(['.gitignore', 'a.js', 'empty', 'new', 'out', 'tools']);
    expect(store.state.status).toBe('saved');

    disk.outside.remove('empty');
    disk.outside.remove('a.js');
    disk.outside.write('a.js/index.js', 'a folder now');
    await store.adoptOutsideChanges();
    expect(files.readText(at('a.js/index.js'))).toBe('a folder now');
    expect(files.exists(at('empty'))).toBe(false);

    files.write(at('tools/c.js'), 'ours');
    expect((await store.flush()).status).toBe('saved');
  });

  it('is told once, and a file saved with the content it had is none of it', async () => {
    const disk = diskOf({ 'a.js': 'a' });
    const { store, events } = await openStored(disk);
    disk.outside.write('a.js', 'a');
    await store.adoptOutsideChanges();
    expect(events.outside).toEqual([]);
    disk.outside.write('a.js', 'b');
    await store.adoptOutsideChanges();
    await store.adoptOutsideChanges(['a.js']);
    expect(events.outside).toEqual(['file-changed a.js']);
  });

  it('to a file the engine changes too is a conflict with both texts, which the user settles', async () => {
    const disk = diskOf({ 'a.js': 'a', 'b.js': 'b', 'c.js': 'c' });
    const { files, store, at, events } = await openStored(disk);
    disk.outside.write('a.js', 'their a');
    disk.outside.remove('b.js');
    disk.outside.write('c.js', 'their c');
    files.write(at('a.js'), 'our a');
    files.write(at('b.js'), 'our b');
    files.removeFile(at('c.js'));
    const texts = ({ unsaved }: Awaited<ReturnType<typeof store.flush>>) => unsaved.map(({ path, reason, conflict }) => [path, reason, text(conflict.ours), text(conflict.theirs)]);
    expect(texts(await store.flush())).toEqual([['a.js', 'conflict', 'our a', 'their a'], ['b.js', 'conflict', 'our b', null], ['c.js', 'conflict', null, 'their c']]);
    expect(disk.outside.tree()).toEqual({ 'a.js': 'their a', 'c.js': 'their c' });

    // Neither a look at the disk, nor another edit, nor a retry settles it.
    await store.adoptOutsideChanges();
    files.write(at('a.js'), 'our second a');
    expect(texts(await store.retry())[0]).toEqual(['a.js', 'conflict', 'our second a', 'their a']);
    expect(files.readText(at('a.js'))).toBe('our second a');

    await store.resolveConflict('a.js', 'ours');
    await store.resolveConflict('b.js', 'ours');
    expect((await store.resolveConflict('c.js', 'theirs')).status).toBe('saved');
    expect(disk.outside.tree()).toEqual({ 'a.js': 'our second a', 'b.js': 'our b', 'c.js': 'their c' });
    expect(files.readText(at('c.js'))).toBe('their c');
    expect(events.outside).toEqual(['file-added c.js']);
  });

  it('after the user chose to keep ours is a new conflict', async () => {
    const disk = diskOf({ 'a.js': 'a' });
    const { files, store, at } = await openStored(disk);
    disk.outside.write('a.js', 'first');
    files.write(at('a.js'), 'ours');
    await store.flush();
    disk.outside.write('a.js', 'second');
    const { unsaved: [{ conflict }] } = await store.resolveConflict('a.js', 'ours');
    expect(text(conflict.theirs)).toBe('second');
    expect(disk.outside.tree()).toEqual({ 'a.js': 'second' });
  });

  it('is not seen in a file that has no time, as some tools leave them', async () => {
    const disk = new FakeDisk();
    disk.outside.write('a.js', 'a', 0);
    const { files, store, at, events } = await openStored(disk);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await store.adoptOutsideChanges();
    expect(events.outside).toEqual([]);
    files.write(at('a.js'), 'b');
    expect((await store.flush()).status).toBe('saved');
    expect(disk.outside.tree()).toEqual({ 'a.js': 'b' });
  });

  it('at the new name of a rename leaves both files, whichever the user keeps', async () => {
    const disk = diskOf({ 'a.js': 'a' });
    const { files, store, at } = await openStored(disk);
    disk.outside.write('b.js', 'their b');
    files.move(at('a.js'), at('b.js'));
    expect((await store.flush()).unsaved.map(({ path }) => path)).toEqual(['a.js', 'b.js']);
    expect(disk.outside.tree()).toEqual({ 'a.js': 'a', 'b.js': 'their b' });
    expect((await store.resolveConflict('b.js', 'theirs')).status).toBe('saved');
    expect(disk.outside.tree()).toEqual({ 'a.js': 'a', 'b.js': 'their b' });
    expect([files.readText(at('a.js')), files.readText(at('b.js'))]).toEqual(['a', 'their b']);
  });

  it('that came to the same text as ours is no conflict', async () => {
    const disk = diskOf({ 'a.js': 'a' });
    const { files, store, at } = await openStored(disk);
    disk.outside.write('a.js', 'same');
    files.write(at('a.js'), 'same');
    expect((await store.flush()).status).toBe('saved');
  });

  it('while our write is under way is a conflict up to the moment the file is put in place', async () => {
    for (const moment of ['open', 'write'] as const) {
      const disk = diskOf({ 'a.js': 'a' });
      const { files, store, at } = await openStored(disk);
      let isDone = false;
      disk.after = (operation) => {
        if (operation === moment && !isDone) {
          isDone = true;
          disk.outside.write('a.js', 'theirs');
        }
      };
      files.write(at('a.js'), 'ours');
      expect((await store.flush()).unsaved).toMatchObject([{ path: 'a.js', reason: 'conflict' }]);
      expect(disk.outside.tree()).toEqual({ 'a.js': 'theirs' });
    }
  });

  it('right after our write is found by the next look', async () => {
    const disk = diskOf({ 'a.js': 'a' });
    const { files, store, at, events } = await openStored(disk);
    disk.after = (operation) => {
      if (operation === 'close') {
        disk.outside.write('a.js', 'their longer text');
      }
    };
    files.write(at('a.js'), 'ours');
    expect((await store.flush()).status).toBe('saved');
    await store.adoptOutsideChanges();
    expect(files.readText(at('a.js'))).toBe('their longer text');
    expect(events.outside).toEqual(['file-changed a.js']);
  });

  it('is never taken for the engine\'s own change, nor that for another program\'s, while both go on', async () => {
    const disk = diskOf({ 'ours.js': '0', 'theirs.js': '0' });
    const { files, store, at, events } = await openStored(disk);
    for (let i = 1; i <= 30; i++) {
      files.write(at('ours.js'), String(i));
      files.write(at(`${i % 3}.js`), String(i));
      files.makeDirectory(at(`dir${i}`));
      disk.outside.write('theirs.js', String(i));
      await store.adoptOutsideChanges();
    }
    await store.flush();
    await store.adoptOutsideChanges();
    expect(new Set(events.outside)).toEqual(new Set(['file-changed theirs.js']));
    expect(files.readText(at('theirs.js'))).toBe('30');
    expect(disk.outside.tree()['ours.js']).toBe('30');
    expect(files.exists(at('dir30'))).toBe(true);
    expect(store.state.status).toBe('saved');
  });

  it('cannot be looked for without the permission, which is told', async () => {
    const disk = diskOf({ 'a.js': 'a' });
    const { files, store, at } = await openStored(disk);
    disk.permission = 'prompt';
    await store.adoptOutsideChanges();
    expect(store.state).toMatchObject({ status: 'failed', blocked: 'permission', unsaved: [] });
    expect(files.readText(at('a.js'))).toBe('a');
    disk.permission = 'granted';
    expect((await store.retry()).status).toBe('saved');
    await atRest(disk);
  });

  it('is told of path by path, to whoever has a copy of the files', async () => {
    const disk = diskOf({ 'a.js': 'a', 'b.js': 'b', 'parts/c.js': 'c' });
    const adopted: string[] = [];
    const project = await openStored(disk, { onAdopted: (path) => adopted.push(`${path} ${project.events.outside.length}`) });
    const { files, store, at } = project;
    disk.outside.write('a.js', 'their a');
    disk.outside.remove('b.js');
    disk.outside.write('.gitignore', 'more');
    disk.outside.makeDirectory('empty');
    files.write(at('own.js'), 'own');
    await store.flush();
    await store.adoptOutsideChanges();
    expect(adopted.map((told) => told.split(' ')[0]).sort()).toEqual(['.gitignore', 'a.js', 'b.js', 'empty']);
  });

  it('that a change of the engine\'s crossed is not replaced by it', async () => {
    const disk = diskOf({ 'a.js': 'a' });
    const { files, store, at } = await openStored(disk);
    disk.outside.write('a.js', 'theirs');
    await store.adoptOutsideChanges();
    // The engine's copy of the file had not heard of it yet.
    store.distrust('a.js');
    files.write(at('a.js'), 'ours, of the old one');
    const { unsaved } = await store.flush();
    expect(unsaved.map(({ path, reason, conflict }) => [path, reason, text(conflict?.theirs)])).toEqual([['a.js', 'conflict', 'theirs']]);
    expect(disk.outside.tree()['a.js']).toBe('theirs');
    await store.resolveConflict('a.js', 'ours');
    expect(disk.outside.tree()['a.js']).toBe('ours, of the old one');
    expect(store.state.status).toBe('saved');
  });
});
