import { PickedFolders, type PickedFolderRecord } from '../../server/src/project-store/picked-folders.ts';
import type { ProjectStore, ProjectStoreOptions } from '../../server/src/project-store/project-store.ts';
import { StoredProjects, type StoredProjectRecord } from '../../server/src/project-store/stored-projects.ts';
import type { KeepingState } from '../../ui/src/project/kept-project';

type StoreOptions = Omit<ProjectStoreOptions, 'directory' | 'root'>;

/** A project this browser knows, wherever its files are, before it is opened. */
export interface KnownProject {
  readonly id: string;
  /** What the user calls it. */
  readonly name: string;
  readonly place: KeepingState['place'];
  /** Whether its files may be read and written without asking the user. */
  isAllowed(): Promise<boolean>;
  /** Has the browser ask the user, on a click, where it must. */
  askPermission(): Promise<boolean>;
  /** The caller has the project's `WriterLock` until the store is closed. */
  openStore(options: StoreOptions): Promise<ProjectStore>;
  /** What the user has of it as a file; null for one whose files are theirs anyway. */
  copy(): Promise<KeepingState['copy']>;
  noteDownloaded(at: number): Promise<void>;
}

/** Finds the project an address names. */
export class KnownProjects {
  /**
   * @param stored Null where the browser keeps no files.
   * @param folders Null where it has no folder picker.
   */
  constructor(private readonly stored: StoredProjects | null, private readonly folders: PickedFolders | null) {}

  async find(id: string): Promise<KnownProject | null> {
    const stored = (await this.stored?.list() ?? []).find((record) => record.id === id);
    if (stored) {
      return new StoredProject(stored, this.stored);
    }
    const picked = (await this.folders?.list() ?? []).find((record) => record.id === id);
    return picked ? new PickedProject(picked, this.folders) : null;
  }
}

class StoredProject implements KnownProject {
  readonly place = { kind: 'browser' } as const;
  readonly id: string;
  readonly name: string;

  constructor({ id, name }: StoredProjectRecord, private readonly projects: StoredProjects) {
    this.id = id;
    this.name = name;
  }

  async isAllowed(): Promise<boolean> {
    return true;
  }

  async askPermission(): Promise<boolean> {
    return true;
  }

  openStore(options: StoreOptions): Promise<ProjectStore> {
    return this.projects.openStore(this.id, options);
  }

  async copy(): Promise<KeepingState['copy']> {
    const record = (await this.projects.list()).find(({ id }) => id === this.id);
    return record === undefined ? null : {
      downloadedAt: record.downloadedAt === null ? null : new Date(record.downloadedAt).toISOString(),
      hasUndownloadedWork: StoredProjects.hasUndownloadedWork(record),
    };
  }

  async noteDownloaded(at: number): Promise<void> {
    await this.projects.noteDownloaded(this.id, at);
  }
}

class PickedProject implements KnownProject {
  readonly id: string;
  readonly name: string;
  readonly place: KeepingState['place'];
  private readonly handle: FileSystemDirectoryHandle;

  constructor({ id, name, handle }: PickedFolderRecord, private readonly folders: PickedFolders) {
    this.id = id;
    this.name = name;
    this.place = { kind: 'folder', name };
    this.handle = handle;
  }

  async isAllowed(): Promise<boolean> {
    return await PickedFolders.permissionOf(this.handle) === 'granted';
  }

  async askPermission(): Promise<boolean> {
    return await PickedFolders.askPermission(this.handle) === 'granted';
  }

  openStore(options: StoreOptions): Promise<ProjectStore> {
    return this.folders.openStore(this.id, options);
  }

  async copy(): Promise<null> {
    return null;
  }

  async noteDownloaded(): Promise<void> {}
}
