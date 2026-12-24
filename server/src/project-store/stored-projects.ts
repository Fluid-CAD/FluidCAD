import { MemoryFiles } from '../../../lib/dist/platform/memory-files.js';
import { DirectoryFiles } from './directory-files.ts';
import { ProjectArchive, type ProjectContents } from './project-archive.ts';
import { ProjectStore, type ProjectStoreOptions } from './project-store.ts';
import { ProjectUnpacking } from './project-unpacking.ts';
import { IndexedDbTable, type RecordTable } from './record-table.ts';
import { StorePath } from './store-path.ts';
import type { StoreState } from './store-state.ts';
import { ProjectInUseError, WriterLock } from './writer-lock.ts';

/** A project kept in the browser's own storage. */
export interface StoredProjectRecord {
  /** Names its directory, its lock and its place in the engine's files. It never changes. */
  id: string;
  /** What the user calls it; two may have one name. */
  name: string;
  /** Times are in milliseconds since the epoch. */
  createdAt: number;
  openedAt: number;
  /** When something of it was last stored, null when nothing was since it was made. */
  changedAt: number | null;
  /** The time whose content the last downloaded copy holds, null without one. Work since is only in this browser. */
  downloadedAt: number | null;
  /** It came from a project file, which the browser keeps until all of it is stored one by one. */
  isUnpacking?: true;
}

/** Why this browser keeps no projects. */
export type StorageRefusal =
  /** It lacks the functions, as Safari does before 26. */
  | 'unsupported'
  /** It has them and refuses, as Firefox does in a private window. */
  | 'refused';

export class StorageUnavailableError extends Error {
  constructor(readonly reason: StorageRefusal, options?: ErrorOptions) {
    super(reason === 'unsupported' ? 'This browser cannot keep projects.' : 'This browser window does not let a page keep projects.', options);
    this.name = 'StorageUnavailableError';
  }
}

export class UnknownProjectError extends Error {
  constructor(readonly id: string) {
    super('That project is not in this browser.');
    this.name = 'UnknownProjectError';
  }
}

/** The longest name a project may have. */
const MAX_NAME = 200;

/**
 * The projects in the browser's own storage. Each is a directory of its own,
 * named by its id; its name and its times are in a table beside, where every
 * tab sees them.
 *
 * What a tab that ends may leave: of making a project, a directory without a
 * record, which is no project; of deleting one, its record with some of the
 * files, to be deleted again; of importing one, either no project, or one
 * that is completed when it is next opened.
 */
export class StoredProjects {
  private static readonly DIRECTORY = 'projects';
  /** Project files whose content is not all stored yet, by the id of the project. */
  private static readonly UNPACKING = 'unpacking';

  /**
   * Opens this browser's storage. Throws {@link StorageUnavailableError} when
   * there is none for a page: that shows only when it is asked for.
   */
  static async open(): Promise<StoredProjects> {
    if (typeof navigator.storage?.getDirectory !== 'function' || typeof globalThis.FileSystemFileHandle?.prototype.createWritable !== 'function') {
      throw new StorageUnavailableError('unsupported');
    }
    let root: FileSystemDirectoryHandle;
    try {
      root = await navigator.storage.getDirectory();
    } catch (error) {
      throw new StorageUnavailableError('refused', { cause: error });
    }
    return new StoredProjects(root, new IndexedDbTable('projects'));
  }

  private readonly top: DirectoryFiles;

  /** @param root The top of the browser's storage for this origin. */
  constructor(private readonly root: FileSystemDirectoryHandle, private readonly table: RecordTable<StoredProjectRecord>) {
    this.top = new DirectoryFiles(root);
  }

  /** Every project, the one last opened first. */
  async list(): Promise<StoredProjectRecord[]> {
    return (await this.table.all()).sort((a, b) => b.openedAt - a.openedAt);
  }

  /** Makes a project that holds `contents`, which are not the user's work yet. */
  async create(name: string, contents: ProjectContents = { files: new Map(), directories: new Set() }): Promise<StoredProjectRecord> {
    const now = Date.now();
    const record: StoredProjectRecord = { id: crypto.randomUUID(), name: StoredProjects.checkedName(name), createdAt: now, openedAt: now, changedAt: null, downloadedAt: null };
    const at = (path: string) => `${StoredProjects.DIRECTORY}/${record.id}/${path}`;
    try {
      for (const path of StorePath.outermostFirst(contents.directories)) {
        await this.top.makeDirectory(at(path));
      }
      for (const path of StorePath.inWriteOrder(contents.files.keys())) {
        await this.top.write(at(path), contents.files.get(path), null);
      }
      return await this.table.update(record.id, () => record);
    } catch (error) {
      await this.removeFiles(record.id).catch(() => {});
      throw error;
    }
  }

  /**
   * Makes a project of a project file. Throws `ProjectArchiveError` for one
   * that is not to be trusted. Storing its files one by one can take a
   * while: it begins when the project is opened, whose {@link ProjectStore.state}
   * tells how far it is.
   *
   * @param check Told what is in it before any of it is kept; throws to refuse it.
   */
  async import(name: string, archive: Blob | Uint8Array, check: (contents: ProjectContents) => void = () => {}): Promise<StoredProjectRecord> {
    const bytes = archive instanceof Uint8Array ? archive : new Uint8Array(await archive.arrayBuffer());
    const checkedName = StoredProjects.checkedName(name);
    check(await ProjectArchive.read(bytes));
    // One tab at a time: a project file without a record is not another tab's, about to get one.
    return navigator.locks.request('fluidcad-import', async () => {
      await this.sweepUnpacking();
      const now = Date.now();
      const id = crypto.randomUUID();
      await this.top.write(StoredProjects.archiveOf(id), bytes, null);
      // The user has the file, so nothing of it is in this browser alone.
      return this.table.update(id, () => ({ id, name: checkedName, createdAt: now, openedAt: now, changedAt: null, downloadedAt: now, isUnpacking: true }));
    });
  }

  async rename(id: string, name: string): Promise<StoredProjectRecord> {
    const checked = StoredProjects.checkedName(name);
    return this.change(id, (record) => ({ ...record, name: checked }));
  }

  /** Deletes the project and its files for good. Throws `ProjectInUseError` while a tab has it, this one included. */
  async delete(id: string): Promise<void> {
    await WriterLock.whileFree(id, async () => {
      await this.removeFiles(id);
      await this.removeArchive(id);
      await this.table.update(id, () => null);
    });
  }

  /** The bytes the project's files take. Asks the disk about every one of them, so not for a whole list at once. */
  async sizeOf(id: string): Promise<number> {
    const { files } = await new DirectoryFiles(await this.directoryOf(id)).list();
    return [...files.values()].reduce((sum, { size }) => sum + size, 0);
  }

  /** One file of the project as it is stored, null when it has none at `path`. Whoever has the project open is not disturbed. */
  async readFile(id: string, path: string): Promise<Uint8Array | null> {
    const file = await new DirectoryFiles(await this.directoryOf(id)).read(path);
    if (file !== null && file.bytes.length > 0) {
      return file.bytes;
    }
    return (await this.unpackingOf(id))?.files.get(path) ?? file?.bytes ?? null;
  }

  /** The names of the files at the project's top. */
  async listTop(id: string): Promise<string[]> {
    const names = new Set<string>();
    for await (const [name, { kind }] of (await this.directoryOf(id)).entries()) {
      if (kind === 'file' && !StorePath.isLeftover(name)) {
        names.add(name);
      }
    }
    [...(await this.unpackingOf(id))?.files.keys() ?? []].filter((path) => !path.includes('/')).forEach((name) => names.add(name));
    return [...names];
  }

  /** Replaces one file of the project, or makes it. Throws `ProjectInUseError` while a tab has the project: that one writes its files. */
  async writeFile(id: string, path: string, bytes: Uint8Array): Promise<void> {
    await WriterLock.whileFree(id, async () => {
      const files = new DirectoryFiles(await this.directoryOf(id));
      await this.noteChanged(id);
      await files.write(path, bytes, await files.stat(path));
    });
  }

  /**
   * The project as a project file, and the time to hand to
   * {@link noteDownloaded} once the user has it. A tab may have the project
   * open: what it has not stored yet is not in the file.
   */
  async pack(id: string): Promise<{ archive: Blob; at: number }> {
    const at = Date.now();
    const disk = new DirectoryFiles(await this.directoryOf(id));
    // Asked first: once all of it is stored, the files below are the whole project.
    const unpacking = await this.unpackingOf(id);
    const { files, directories, unreadable } = await WriterLock.whileFree(id, () => disk.readTree(ProjectStore.LIMITS)).catch((error) => {
      if (error instanceof ProjectInUseError) {
        return disk.readSteadyTree(ProjectStore.LIMITS);
      }
      throw error;
    });
    if (unreadable.size > 0) {
      throw new Error(`These files could not be read: ${[...unreadable.keys()].join(', ')}.`);
    }
    const packed = new MemoryFiles();
    const root = ProjectStore.rootOf(id);
    [...directories, ...unpacking?.directories ?? []].forEach((path) => packed.loadDirectory(`${root}/${path}`));
    unpacking?.files.forEach((bytes, path) => packed.load(`${root}/${path}`, bytes));
    files.forEach(({ bytes, stamp }, path) => {
      // Empty beside one that is not: an unpacking that was cut off there.
      if (bytes.length > 0 || !unpacking?.files.get(path)?.length) {
        packed.load(`${root}/${path}`, bytes, stamp.mtimeMs);
      }
    });
    return { archive: await ProjectArchive.pack(packed, root), at };
  }

  /**
   * Opens the project's files, `root` and `directory` filled in, and keeps
   * its times. The caller holds its {@link WriterLock} until the store is
   * closed: what two tabs write is only told apart file by file. An imported
   * project is all there at once, and stored from here on.
   */
  async openStore(id: string, options: Omit<ProjectStoreOptions, 'directory' | 'root'>): Promise<ProjectStore> {
    const { isUnpacking } = await this.change(id, (record) => ({ ...record, openedAt: Date.now() }));
    let phase: 'filling' | 'unpacking' | 'open' = isUnpacking ? 'filling' : 'open';
    let wasSaved = true;
    let hasOwnWork = false;
    const follow = ({ status }: StoreState): void => {
      if (phase === 'unpacking' && status === 'saved') {
        phase = 'open';
        void this.finishUnpacking(id, hasOwnWork);
      } else if (phase === 'open' && wasSaved !== (status === 'saved')) {
        // As storing begins, since a tab that ends before it is over may have changed something; and as it ends, for what a copy made meanwhile lacks.
        void this.noteChanged(id);
      }
      wasSaved = status === 'saved';
    };
    const store = await ProjectStore.open({
      ...options,
      directory: await this.directoryOf(id),
      root: ProjectStore.rootOf(id),
      onState: (state) => {
        follow(state);
        options.onState?.(state);
      },
      onFileEvent: (event, origin) => {
        hasOwnWork ||= phase === 'unpacking' && origin === 'engine';
        options.onFileEvent?.(event, origin);
      },
    });
    if (isUnpacking) {
      const archive = await this.top.read(StoredProjects.archiveOf(id));
      // Without it everything was stored, and only the record does not say so yet.
      if (archive !== null) {
        ProjectUnpacking.addMissing(store, await ProjectArchive.read(archive.bytes));
      }
      // The engine is told of these first: they are not the user's work.
      await null;
      phase = 'unpacking';
      follow(store.state);
    }
    return store;
  }

  /** The project's files are all stored, and it is one like any other. */
  private async finishUnpacking(id: string, hasOwnWork: boolean): Promise<void> {
    try {
      await this.removeArchive(id);
      await this.change(id, ({ isUnpacking, ...record }) => ({ ...record, changedAt: hasOwnWork ? Date.now() : record.changedAt }));
    } catch {
      // Done when the project is next opened.
    }
  }

  /** Removes the project files of imports that ended before they had a record. */
  private async sweepUnpacking(): Promise<void> {
    const { files } = await new DirectoryFiles(await this.directory(StoredProjects.UNPACKING)).list();
    for (const name of files.keys()) {
      const id = name.slice(0, -ProjectArchive.EXTENSION.length);
      if (!(await this.table.get(id))?.isUnpacking) {
        await this.removeArchive(id);
      }
    }
  }

  /** What the project was made from, while not all of it is stored one by one; null for any other project. */
  private async unpackingOf(id: string): Promise<ProjectContents | null> {
    const archive = (await this.table.get(id))?.isUnpacking ? await this.top.read(StoredProjects.archiveOf(id)) : null;
    return archive && ProjectArchive.read(archive.bytes);
  }

  private async removeFiles(id: string): Promise<void> {
    const projects = await this.directory(StoredProjects.DIRECTORY);
    try {
      // Nothing but this app's own files is in there, so all of it may go at once.
      await projects.removeEntry(id, { recursive: true });
    } catch (error) {
      if ((error as DOMException).name !== 'NotFoundError') {
        throw error;
      }
    }
  }

  private async removeArchive(id: string): Promise<void> {
    const path = StoredProjects.archiveOf(id);
    const stamp = await this.top.stat(path);
    if (stamp !== null) {
      await this.top.remove(path, stamp);
    }
  }

  /** A copy of the project was handed to the user, with what it held at `at`: the time before it was packed. */
  async noteDownloaded(id: string, at: number): Promise<StoredProjectRecord> {
    return this.change(id, (record) => ({ ...record, downloadedAt: Math.max(at, record.downloadedAt ?? 0) }));
  }

  /** Whether something of the project is in this browser alone. */
  static hasUndownloadedWork({ changedAt, downloadedAt }: StoredProjectRecord): boolean {
    return changedAt !== null && changedAt >= (downloadedAt ?? 0);
  }

  private async noteChanged(id: string): Promise<void> {
    try {
      await this.change(id, (record) => ({ ...record, changedAt: Date.now() }));
    } catch {
      // The time is for a reminder; the files are stored without it.
    }
  }

  private async change(id: string, change: (record: StoredProjectRecord) => StoredProjectRecord): Promise<StoredProjectRecord> {
    const changed = await this.table.update(id, (record) => record && change(record));
    if (changed === null) {
      throw new UnknownProjectError(id);
    }
    return changed;
  }

  private async directoryOf(id: string): Promise<FileSystemDirectoryHandle> {
    if (await this.table.get(id) === null) {
      throw new UnknownProjectError(id);
    }
    return (await this.directory(StoredProjects.DIRECTORY)).getDirectoryHandle(id, { create: true });
  }

  private directory(name: string): Promise<FileSystemDirectoryHandle> {
    return this.root.getDirectoryHandle(name, { create: true });
  }

  private static archiveOf(id: string): string {
    return `${StoredProjects.UNPACKING}/${id}${ProjectArchive.EXTENSION}`;
  }

  private static checkedName(name: string): string {
    const trimmed = name.trim();
    if (trimmed === '' || trimmed.length > MAX_NAME) {
      throw new TypeError(`A project's name has 1 to ${MAX_NAME} characters.`);
    }
    return trimmed;
  }
}
