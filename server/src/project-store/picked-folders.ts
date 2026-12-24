import { ProjectStore, type ProjectStoreOptions } from './project-store.ts';
import { IndexedDbTable, type RecordTable } from './record-table.ts';
import { UnknownProjectError } from './stored-projects.ts';

/** A folder the user picked as a project, remembered for the next visit. */
export interface PickedFolderRecord {
  /** Names its lock and its place in the engine's files. It never changes, and one folder has one. */
  id: string;
  /** The folder's own name. A browser does not say where it is. */
  name: string;
  /** In milliseconds since the epoch. */
  openedAt: number;
  /** Can be sent to a page or a worker. */
  handle: FileSystemDirectoryHandle;
}

/** The permission calls, which TypeScript's DOM library lacks: only Chromium has them. */
interface PermissionHandle {
  queryPermission?(descriptor: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission?(descriptor: { mode: 'readwrite' }): Promise<PermissionState>;
}

/**
 * The folders the user opened. The browser keeps a handle for as long as
 * the app's data; the permission that goes with it may last no longer than
 * the visit. Then {@link askPermission} asks the user, which a page can do on
 * a click and a worker cannot.
 */
export class PickedFolders {
  /** @param table What is remembered; a parameter for the tests. */
  constructor(private readonly table: RecordTable<PickedFolderRecord> = new IndexedDbTable('folders')) {}

  /** Every folder, the one last opened first. */
  async list(): Promise<PickedFolderRecord[]> {
    return (await this.table.all()).sort((a, b) => b.openedAt - a.openedAt);
  }

  /** Remembers a folder the user just picked, and answers its record: the one it had, if it was picked before. */
  async remember(handle: FileSystemDirectoryHandle): Promise<PickedFolderRecord> {
    // One at a time over all tabs: with two ids, two tabs could write the folder at once.
    return navigator.locks.request('fluidcad-folders', async () => {
      const known = await this.recordOf(handle);
      const record = { id: known?.id ?? crypto.randomUUID(), name: handle.name, openedAt: Date.now(), handle };
      return this.table.update(record.id, () => record);
    });
  }

  /** Forgets the folder. Nothing in it changes. */
  async forget(id: string): Promise<void> {
    await this.table.update(id, () => null);
  }

  /** Whether the folder can be read and written without asking the user. */
  static async permissionOf(handle: FileSystemDirectoryHandle): Promise<PermissionState> {
    return await (handle as PermissionHandle).queryPermission?.({ mode: 'readwrite' }) ?? 'granted';
  }

  /** Has the browser ask the user for the folder, where it must. Answers what the user said. */
  static async askPermission(handle: FileSystemDirectoryHandle): Promise<PermissionState> {
    const current = await PickedFolders.permissionOf(handle);
    return current === 'granted' ? current : await (handle as PermissionHandle).requestPermission({ mode: 'readwrite' });
  }

  /**
   * Opens the folder's files, `root` and `directory` filled in. The caller
   * holds the `WriterLock` of `id` until the store is closed. Rejects with the
   * browser's own error while {@link permissionOf} is not `granted`.
   */
  async openStore(id: string, options: Omit<ProjectStoreOptions, 'directory' | 'root'>): Promise<ProjectStore> {
    const record = await this.table.update(id, (known) => known && { ...known, openedAt: Date.now() });
    if (record === null) {
      throw new UnknownProjectError(id);
    }
    return ProjectStore.open({ ...options, directory: record.handle, root: ProjectStore.rootOf(id) });
  }

  /** What is remembered of the folder, null when it never was picked. */
  async recordOf(handle: FileSystemDirectoryHandle): Promise<PickedFolderRecord | null> {
    for (const record of await this.table.all()) {
      if (await record.handle.isSameEntry(handle)) {
        return record;
      }
    }
    return null;
  }
}
