import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installPlatform } from '../../../lib/dist/platform/index.js';
import { MemoryFiles } from '../../../lib/dist/platform/memory-files.js';
import { nodePlatform } from '../../../lib/dist/platform/node.js';
import type { ProjectStore } from '../../src/project-store/project-store.ts';
import { StorageUnavailableError, StoredProjects, UnknownProjectError, type StoredProjectRecord } from '../../src/project-store/stored-projects.ts';
import { ProjectInUseError, WriterLock } from '../../src/project-store/writer-lock.ts';
import { FakeDisk } from '../fixtures/fake-directory.ts';
import { MemoryTable } from '../fixtures/memory-table.ts';

describe('the projects in the browser\'s storage', () => {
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

  it('are refused where a browser has no storage for a page', async () => {
    await expect(StoredProjects.open()).rejects.toThrow(StorageUnavailableError);
    await expect(StoredProjects.open()).rejects.toMatchObject({ reason: 'unsupported' });
  });
});
