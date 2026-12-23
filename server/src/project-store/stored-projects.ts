import { DirectoryFiles } from './directory-files.ts';
import { ProjectStore, type ProjectStoreOptions } from './project-store.ts';
import { IndexedDbTable, type RecordTable } from './record-table.ts';
import { WriterLock } from './writer-lock.ts';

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
 * What a tab that ends may leave: of making a project, its record without a
 * directory, which is an empty project; of deleting one, its record with
 * some of the files, to be deleted again.
 */
export class StoredProjects {
  private static readonly DIRECTORY = 'projects';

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

  /** @param root The top of the browser's storage for this origin. */
  constructor(private readonly root: FileSystemDirectoryHandle, private readonly table: RecordTable<StoredProjectRecord>) {}

  /** Every project, the one last opened first. */
  async list(): Promise<StoredProjectRecord[]> {
    return (await this.table.all()).sort((a, b) => b.openedAt - a.openedAt);
  }

  /** Makes an empty project. */
  async create(name: string): Promise<StoredProjectRecord> {
    const now = Date.now();
    const record: StoredProjectRecord = { id: crypto.randomUUID(), name: StoredProjects.checkedName(name), createdAt: now, openedAt: now, changedAt: null, downloadedAt: null };
    await this.table.update(record.id, () => record);
    return record;
  }

  async rename(id: string, name: string): Promise<StoredProjectRecord> {
    const checked = StoredProjects.checkedName(name);
    return this.change(id, (record) => ({ ...record, name: checked }));
  }

  /** Deletes the project and its files for good. Throws `ProjectInUseError` while a tab has it, this one included. */
  async delete(id: string): Promise<void> {
    await WriterLock.whileFree(id, async () => {
      const projects = await this.directory(StoredProjects.DIRECTORY);
      try {
        // Nothing but this app's own files is in there, so all of it may go at once.
        await projects.removeEntry(id, { recursive: true });
      } catch (error) {
        if ((error as DOMException).name !== 'NotFoundError') {
          throw error;
        }
      }
      await this.table.update(id, () => null);
    });
  }

  /** The bytes the project's files take. Asks the disk about every one of them, so not for a whole list at once. */
  async sizeOf(id: string): Promise<number> {
    const { files } = await new DirectoryFiles(await this.directoryOf(id)).list();
    return [...files.values()].reduce((sum, { size }) => sum + size, 0);
  }

  /**
   * Opens the project's files, `root` and `directory` filled in, and keeps
   * its times. The caller holds its {@link WriterLock} until the store is
   * closed: what two tabs write is only told apart file by file.
   */
  async openStore(id: string, options: Omit<ProjectStoreOptions, 'directory' | 'root'>): Promise<ProjectStore> {
    await this.change(id, (record) => ({ ...record, openedAt: Date.now() }));
    let wasSaved = true;
    return ProjectStore.open({
      ...options,
      directory: await this.directoryOf(id),
      root: ProjectStore.rootOf(id),
      onState: (state) => {
        // Kept as storing begins: a tab that ends before it is over may have changed something.
        if (wasSaved && state.status !== 'saved') {
          void this.noteChanged(id);
        }
        wasSaved = state.status === 'saved';
        options.onState?.(state);
      },
    });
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

  private static checkedName(name: string): string {
    const trimmed = name.trim();
    if (trimmed === '' || trimmed.length > MAX_NAME) {
      throw new TypeError(`A project's name has 1 to ${MAX_NAME} characters.`);
    }
    return trimmed;
  }
}
