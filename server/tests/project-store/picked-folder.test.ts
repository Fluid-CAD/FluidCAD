import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FolderWatcher } from '../../src/project-store/folder-watcher.ts';
import { PickedFolders, type PickedFolderRecord } from '../../src/project-store/picked-folders.ts';
import { UnknownProjectError } from '../../src/project-store/stored-projects.ts';
import { MemoryFiles } from '../../../lib/dist/platform/memory-files.js';
import { FakeDisk, FakeObserver } from '../fixtures/fake-directory.ts';
import { MemoryTable } from '../fixtures/memory-table.ts';
import { openStored, type StoredProject } from '../fixtures/stored-project.ts';

describe('watching a picked folder', () => {
  const watchers: FolderWatcher[] = [];
  let disk: FakeDisk;

  beforeEach(() => {
    vi.stubGlobal('FileSystemObserver', FakeObserver);
    disk = new FakeDisk();
    disk.outside.write('a.js', 'a');
    disk.outside.write('kit/b.js', 'b');
  });

  afterEach(() => {
    watchers.splice(0).forEach((watcher) => watcher.stop());
    FakeObserver.isDeaf = false;
    vi.unstubAllGlobals();
  });

  async function watch(): Promise<StoredProject & { watcher: FolderWatcher }> {
    const project = await openStored(disk);
    const watcher = await FolderWatcher.start(project.store, { settleMs: 5 });
    watchers.push(watcher);
    return Object.assign(project, { watcher });
  }

  it('tells what another program does, as it does it', async () => {
    const { events, files, at, watcher } = await watch();
    expect(watcher.isObserving).toBe(true);
    disk.outside.write('a.js', 'a2');
    await expect.poll(() => events.outside).toEqual(['file-changed a.js']);
    disk.outside.rename('kit', 'tools');
    await expect.poll(() => events.outside.slice(1).sort()).toEqual(['file-added tools/b.js', 'file-removed kit/b.js']);
    disk.outside.remove('tools');
    await expect.poll(() => events.outside.slice(3)).toEqual(['file-removed tools/b.js']);
    disk.outside.write('a.js.tmp', 'a3');
    disk.outside.remove('a.js');
    disk.outside.rename('a.js.tmp', 'a.js');
    await expect.poll(() => files.exists(at('a.js')) && files.readText(at('a.js'))).toBe('a3');
  });

  it('takes nothing the engine stores for another program\'s, and looks for nothing in what is left out', async () => {
    const { events, files, store, at } = await watch();
    for (let i = 0; i < 20; i++) {
      files.write(at('a.js'), `${i}`);
      files.write(at(`made${i}/x.js`.replace('/', '-')), 'x');
      files.makeDirectory(at(`folder${i}`));
      await new Promise((resolve) => setTimeout(resolve, 3));
    }
    await store.flush();
    disk.outside.write('node_modules/x/index.js', 'x');
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(events.outside).toEqual([]);
    expect(store.state.status).toBe('saved');
  });

  it('finds what changed between the reading of the folder and the first record', async () => {
    const project = await openStored(disk);
    disk.outside.write('a.js', 'meanwhile');
    watchers.push(await FolderWatcher.start(project.store));
    expect(project.events.outside).toEqual(['file-changed a.js']);
  });

  it('finds on the next focus what the browser told nothing of, or has no way to', async () => {
    for (const lack of [() => { FakeObserver.isDeaf = true; }, () => vi.stubGlobal('FileSystemObserver', undefined)]) {
      lack();
      const { events, watcher } = await watch();
      disk.outside.write('a.js', `later ${disk.now()}`);
      disk.outside.write('kit/new.js', `new ${disk.now()}`);
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(events.outside).toEqual([]);
      await watcher.reconcile();
      expect(events.outside).toHaveLength(2);
    }
  });

  it('looks again at a file that was busy, and is held up by it for no other', async () => {
    const { events } = await watch();
    let isBusy = true;
    disk.fails = (operation, path) => (isBusy && operation === 'get-file' && path === 'a.js' ? new DOMException('busy', 'NotReadableError') : null);
    disk.outside.write('a.js', 'a2');
    disk.outside.write('kit/b.js', 'b2');
    await expect.poll(() => events.outside).toEqual(['file-changed kit/b.js']);
    isBusy = false;
    await expect.poll(() => events.outside.slice(1)).toEqual(['file-changed a.js']);
  });

  it('is on again after the folder was away, with what changed in it since', async () => {
    const { events, store, watcher } = await watch();
    disk.isThere = false;
    disk.tell('errored', [], 'directory');
    await expect.poll(() => store.state.blocked).toBe('folder-gone');
    expect(events.outside).toEqual([]);

    disk.outside.write('a.js', 'a2');
    disk.isThere = true;
    expect((await store.retry()).status).toBe('saved');
    await watcher.reconcile();
    expect(events.outside).toEqual(['file-changed a.js']);
    disk.outside.write('a.js', 'a3');
    await expect.poll(() => events.outside).toHaveLength(2);
  });

  it('tells nothing more once stopped', async () => {
    const { events, watcher } = await watch();
    disk.outside.write('a.js', 'a2');
    watcher.stop();
    await watcher.reconcile();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(events.outside).toEqual([]);
    expect(disk.watchers.size).toBe(0);
  });
});

describe.skipIf(!globalThis.navigator?.locks)('the folders the user picked', () => {
  it('are remembered once each, the last opened first, with the permission each has', async () => {
    const [disk, other] = [new FakeDisk(), new FakeDisk()];
    disk.outside.write('a.js', 'a');
    const folders = new PickedFolders(new MemoryTable<PickedFolderRecord>());
    const [first, twin] = await Promise.all([folders.remember(disk.handle()), folders.remember(disk.handle())]);
    expect(twin.id).toBe(first.id);
    const second = await folders.remember(other.handle());
    expect(second.id).not.toBe(first.id);
    expect(await PickedFolders.permissionOf(first.handle)).toBe('granted');

    await new Promise((resolve) => setTimeout(resolve, 2));
    const files = new MemoryFiles();
    const store = await folders.openStore(first.id, { files });
    expect(files.readText(`${store.root}/a.js`)).toBe('a');
    store.stop();
    expect((await folders.list()).map(({ id }) => id)).toEqual([first.id, second.id]);

    disk.permission = 'prompt';
    expect(await PickedFolders.permissionOf(first.handle)).toBe('prompt');
    await expect(folders.openStore(first.id, { files })).rejects.toMatchObject({ name: 'NotAllowedError' });

    await folders.forget(first.id);
    expect((await folders.list()).map(({ id }) => id)).toEqual([second.id]);
    await expect(folders.openStore(first.id, { files })).rejects.toThrow(UnknownProjectError);
    expect(disk.outside.tree()).toEqual({ 'a.js': 'a' });
  });
});
