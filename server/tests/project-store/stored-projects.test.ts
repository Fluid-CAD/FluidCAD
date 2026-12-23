import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installPlatform } from '../../../lib/dist/platform/index.js';
import { MemoryFiles } from '../../../lib/dist/platform/memory-files.js';
import { nodePlatform } from '../../../lib/dist/platform/node.js';
import { ProjectArchive } from '../../src/project-store/project-archive.ts';
import type { ProjectStore } from '../../src/project-store/project-store.ts';
import { StorageUnavailableError, StoredProjects, UnknownProjectError, type StoredProjectRecord } from '../../src/project-store/stored-projects.ts';
import { ProjectInUseError, WriterLock } from '../../src/project-store/writer-lock.ts';
import { FakeDisk } from '../fixtures/fake-directory.ts';
import { MemoryTable } from '../fixtures/memory-table.ts';

const bytes = (content: string) => new TextEncoder().encode(content);
const text = (content: Uint8Array) => new TextDecoder().decode(content);

// Node has the locks from version 24.5.
describe.skipIf(!globalThis.navigator?.locks)('the projects in the browser\'s storage', () => {
  let disk: FakeDisk;
  let projects: StoredProjects;
  const opened: ProjectStore[] = [];

  beforeEach(() => {
    disk = new FakeDisk();
    projects = new StoredProjects(disk.handle(), new MemoryTable<StoredProjectRecord>());
  });

  afterEach(() => {
    opened.splice(0).forEach((store) => store.stop());
    installPlatform(nodePlatform);
  });

  async function open(id: string): Promise<{ store: ProjectStore; files: MemoryFiles }> {
    const files = new MemoryFiles();
    installPlatform({ ...nodePlatform, files });
    const store = await projects.openStore(id, { files });
    opened.push(store);
    return { store, files };
  }

  it('are made, listed by when they were opened, renamed, measured and deleted', async () => {
    const lamp = await projects.create('  Lamp ');
    const other = await projects.create('Lamp');
    expect(lamp).toMatchObject({ name: 'Lamp', changedAt: null, downloadedAt: null });
    expect(other.id).not.toBe(lamp.id);

    const { store, files } = await open(lamp.id);
    expect(store.root).toBe(`/projects/${lamp.id}`);
    files.write(`${store.root}/a.js`, 'four');
    await store.close();
    expect(disk.outside.tree()).toEqual({ [`projects/${lamp.id}/a.js`]: 'four' });
    expect(await projects.sizeOf(lamp.id)).toBe(4);
    expect(await projects.sizeOf(other.id)).toBe(0);

    await new Promise((resolve) => setTimeout(resolve, 2));
    await open(other.id);
    expect((await projects.list()).map(({ id }) => id)).toEqual([other.id, lamp.id]);
    expect(await projects.rename(lamp.id, 'Desk lamp')).toMatchObject({ id: lamp.id, name: 'Desk lamp' });

    await projects.delete(lamp.id);
    expect((await projects.list()).map(({ id }) => id)).toEqual([other.id]);
    expect(disk.outside.exists(`projects/${lamp.id}`)).toBe(false);
  });

  it('refuse a name that is none, and a project that is not there', async () => {
    await expect(projects.create('  ')).rejects.toThrow(TypeError);
    await expect(projects.create('x'.repeat(201))).rejects.toThrow(TypeError);
    for (const ask of [() => projects.rename('gone', 'x'), () => projects.sizeOf('gone'), () => open('gone'), () => projects.noteDownloaded('gone', 1)]) {
      await expect(ask()).rejects.toThrow(UnknownProjectError);
    }
    expect(disk.outside.tree()).toEqual({});
  });

  it('are made with files at once, or not at all', async () => {
    const contents = { files: new Map([['fluidcad.json', bytes('{}')], ['parts/a.js', bytes('a')]]), directories: new Set(['parts', 'empty']) };
    const { id } = await projects.create('Lamp', contents);
    expect(disk.outside.tree()).toEqual({ [`projects/${id}/fluidcad.json`]: '{}', [`projects/${id}/parts/a.js`]: 'a', [`projects/${id}/empty`]: null });
    expect(StoredProjects.hasUndownloadedWork((await projects.list())[0])).toBe(false);
    await projects.delete(id);

    disk.quota = 2;
    await expect(projects.create('Lamp', contents)).rejects.toMatchObject({ name: 'QuotaExceededError' });
    expect(await projects.list()).toEqual([]);
    expect(disk.outside.tree()).toEqual({ projects: null });
  });

  it('give one file without being opened, and take one while no tab has them', async () => {
    const { id } = await projects.create('Lamp', { files: new Map([['fluidcad.json', bytes('{}')]]), directories: new Set() });
    expect(text(await projects.readFile(id, 'fluidcad.json'))).toBe('{}');
    expect(await projects.readFile(id, 'package.json')).toBeNull();
    expect(await projects.listTop(id)).toEqual(['fluidcad.json']);

    const lock = await WriterLock.request(id);
    expect([...await WriterLock.taken()]).toEqual([id]);
    await expect(projects.writeFile(id, 'fluidcad.json', bytes('{ }'))).rejects.toThrow(ProjectInUseError);
    expect(text(await projects.readFile(id, 'fluidcad.json'))).toBe('{}');
    lock.release();
    await expect.poll(() => WriterLock.taken()).toEqual(new Set());
    await projects.writeFile(id, 'fluidcad.json', bytes('{ }'));
    expect(text(await projects.readFile(id, 'fluidcad.json'))).toBe('{ }');
    expect(StoredProjects.hasUndownloadedWork((await projects.list())[0])).toBe(true);
  });

  it('are packed as they are stored, also while a tab has them', async () => {
    const { id } = await projects.create('Lamp', { files: new Map([['a.js', bytes('a')]]), directories: new Set(['empty']) });
    const packed = async () => {
      const { files, directories } = await ProjectArchive.read((await projects.pack(id)).archive);
      return { files: Object.fromEntries([...files].map(([path, content]) => [path, text(content)])), directories: [...directories] };
    };
    expect(await packed()).toEqual({ files: { 'a.js': 'a' }, directories: ['empty'] });

    const lock = await WriterLock.request(id);
    // What that tab is in the middle of is its own, and neither packed nor cleared up.
    disk.outside.write(`projects/${id}/a.js.crswap`, 'half');
    expect(await packed()).toEqual({ files: { 'a.js': 'a' }, directories: ['empty'] });
    expect(disk.outside.exists(`projects/${id}/a.js.crswap`)).toBe(true);

    let isChanged = false;
    disk.after = (operation) => {
      if (operation === 'get-file' && !isChanged) {
        isChanged = true;
        disk.outside.write(`projects/${id}/a.js`, 'a2');
        disk.outside.write(`projects/${id}/b.js`, 'b2');
      }
    };
    expect(await packed()).toEqual({ files: { 'a.js': 'a2', 'b.js': 'b2' }, directories: ['empty'] });
    lock.release();
  });

  it('are not packed without a file that cannot be read', async () => {
    const { id } = await projects.create('Lamp', { files: new Map([['a.js', bytes('a')], ['b.js', bytes('b')]]), directories: new Set() });
    disk.fails = (operation, path) => (operation === 'read' && path.endsWith('b.js') ? new DOMException('bad', 'NotReadableError') : null);
    await expect(projects.pack(id)).rejects.toThrow('b.js');
  });

  it('are not deleted from under the tab that has them', async () => {
    const { id } = await projects.create('Lamp');
    const { store, files } = await open(id);
    files.write(`${store.root}/a.js`, 'a');
    await store.close();
    const lock = await WriterLock.request(id);
    await expect(projects.delete(id)).rejects.toThrow(ProjectInUseError);
    expect(disk.outside.tree()).toEqual({ [`projects/${id}/a.js`]: 'a' });
    lock.release();
    await expect.poll(() => projects.delete(id).then(() => 'deleted', () => 'in use')).toBe('deleted');
  });

  it('can be deleted again when that did not go through', async () => {
    const { id } = await projects.create('Lamp');
    disk.outside.write(`projects/${id}/a.js`, 'a');
    disk.fails = (operation) => (operation === 'remove' ? new DOMException('busy', 'NoModificationAllowedError') : null);
    await expect(projects.delete(id)).rejects.toThrow('busy');
    expect(await projects.list()).toHaveLength(1);
    disk.fails = () => null;
    await projects.delete(id);
    await expect(projects.delete(id)).resolves.toBeUndefined();
    expect(await projects.list()).toEqual([]);
  });

  it('say whether some work is in no downloaded copy', async () => {
    const { id } = await projects.create('Lamp');
    const record = async () => (await projects.list())[0];
    expect(StoredProjects.hasUndownloadedWork(await record())).toBe(false);

    const { store, files } = await open(id);
    files.write(`${store.root}/a.js`, 'a');
    await store.flush();
    await expect.poll(async () => StoredProjects.hasUndownloadedWork(await record())).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 2));
    const packedAt = Date.now();
    expect(StoredProjects.hasUndownloadedWork(await projects.noteDownloaded(id, packedAt))).toBe(false);
    // An edit made while the copy was packed is not in it, whenever the download ends.
    await new Promise((resolve) => setTimeout(resolve, 2));
    files.write(`${store.root}/a.js`, 'b');
    await store.flush();
    await expect.poll(async () => StoredProjects.hasUndownloadedWork(await record())).toBe(true);
    expect(StoredProjects.hasUndownloadedWork(await projects.noteDownloaded(id, packedAt))).toBe(true);
  });

  describe('made from a project file', () => {
    const contents = { 'fluidcad.json': '{}', 'a.js': 'a', 'parts/b.js': 'b' };
    const projectFile = async () => {
      const files = new MemoryFiles();
      Object.entries(contents).forEach(([path, text]) => files.load(`/p/${path}`, text));
      return ProjectArchive.pack(files, '/p');
    };
    const stored = (id: string) => Object.fromEntries(Object.entries(disk.outside.tree()).flatMap(([path, text]) => (path.startsWith(`projects/${id}/`) ? [[path.slice(`projects/${id}/`.length), text]] : [])));
    const isUnpacking = async () => (await projects.list())[0].isUnpacking ?? false;

    it('have all their files at once, stored after, and nothing left of the file', async () => {
      const { id } = await projects.import('Lamp', await projectFile());
      const { store, files } = await open(id);
      expect(files.readText(`${store.root}/parts/b.js`)).toBe('b');
      expect(store.state.status).toBe('saving');
      await store.flush();
      await expect.poll(isUnpacking).toBe(false);
      expect(disk.outside.tree()).toEqual({ [`projects/${id}/a.js`]: 'a', [`projects/${id}/fluidcad.json`]: '{}', [`projects/${id}/parts/b.js`]: 'b', unpacking: null });
      const [record] = await projects.list();
      expect(record).toMatchObject({ id, name: 'Lamp', changedAt: null });
      expect(StoredProjects.hasUndownloadedWork(record)).toBe(false);

      await new Promise((resolve) => setTimeout(resolve, 2));
      files.write(`${store.root}/a.js`, 'a2');
      await store.flush();
      await expect.poll(async () => StoredProjects.hasUndownloadedWork((await projects.list())[0])).toBe(true);
    });

    it('are whole whenever the tab ended, with what was edited meanwhile', async () => {
      const archive = await projectFile();
      for (let operation = 1, isWhole = false; !isWhole; operation += 2) {
        disk = new FakeDisk();
        const table = new MemoryTable<StoredProjectRecord>();
        projects = new StoredProjects(disk.handle(), table);
        const { id } = await projects.import('Lamp', archive);
        const { store, files } = await open(id);
        disk.killAt = disk.operations + operation;
        files.write(`${store.root}/a.js`, 'edited');
        isWhole = await Promise.race([store.flush().then(() => true), new Promise<boolean>((resolve) => setTimeout(resolve, 20, false))]);
        disk.kill();

        projects = new StoredProjects(disk.handle(), table);
        const again = await open(id);
        expect((await again.store.flush()).status).toBe('saved');
        await expect.poll(isUnpacking).toBe(false);
        const { 'a.js': a, ...others } = Object.fromEntries(Object.entries(stored(id)).filter(([path]) => !path.endsWith('.crswap')));
        expect(others).toEqual({ 'fluidcad.json': '{}', 'parts/b.js': 'b' });
        expect(isWhole ? ['edited'] : ['a', 'edited']).toContain(a);
      }
    });

    it('are read and packed whole before they are first opened', async () => {
      const { id } = await projects.import('Lamp', await projectFile());
      expect(text(await projects.readFile(id, 'fluidcad.json'))).toBe('{}');
      expect((await projects.listTop(id)).sort()).toEqual(['a.js', 'fluidcad.json']);
      disk.outside.write(`projects/${id}/a.js`, '');
      disk.outside.write(`projects/${id}/parts/b.js`, 'edited');
      const { files } = await ProjectArchive.read((await projects.pack(id)).archive);
      expect(Object.fromEntries([...files].map(([path, content]) => [path, text(content)]))).toEqual({ ...contents, 'parts/b.js': 'edited' });
    });

    it('are none when the file is refused or could not be kept, and what was left of it goes with the next', async () => {
      await expect(projects.import('Lamp', new Uint8Array([1, 2, 3]))).rejects.toMatchObject({ code: 'not-a-zip' });
      disk.quota = 10;
      await expect(projects.import('Lamp', await projectFile())).rejects.toMatchObject({ name: 'QuotaExceededError' });
      disk.quota = Infinity;
      expect(await projects.list()).toEqual([]);

      disk.outside.write('unpacking/gone.fluidproj', 'x');
      const first = await projects.import('Lamp', await projectFile());
      const second = await projects.import('Lamp', await projectFile());
      expect(Object.keys(disk.outside.tree()).sort()).toEqual([first.id, second.id].map((id) => `unpacking/${id}.fluidproj`).sort());
      await projects.delete(first.id);
      expect(Object.keys(disk.outside.tree())).toContain(`unpacking/${second.id}.fluidproj`);
      expect(disk.outside.exists(`unpacking/${first.id}.fluidproj`)).toBe(false);
    });
  });

  it('are refused where a browser has no storage for a page', async () => {
    await expect(StoredProjects.open()).rejects.toThrow(StorageUnavailableError);
    await expect(StoredProjects.open()).rejects.toMatchObject({ reason: 'unsupported' });
  });
});
