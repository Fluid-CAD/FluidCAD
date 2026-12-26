import { FileConflictError } from './directory-files.ts';

export type FailureReason =
  /** Another program changed or deleted the file since it was read: `ProjectStore.resolveConflict` settles it. */
  | 'conflict'
  /** The storage is full. */
  | 'quota'
  /** The browser no longer lets the page write here, until the user allows it again. */
  | 'permission'
  /** The folder itself is not where it was. */
  | 'folder-gone'
  /** The file is read-only, or another program holds it. */
  | 'locked'
  /** The browser refused the content, as Chromium does when its download check says so. */
  | 'refused'
  /** The browser takes no file of this name. */
  | 'name'
  /** A directory is where the file goes, or a file where the directory goes. */
  | 'in-the-way'
  /** The store was stopped with this unsaved: another tab writes the project now. */
  | 'stopped'
  | 'other';

/** One file of which the store does not hold what the project does. */
export interface UnsavedFile {
  /** Relative to the project. */
  path: string;
  reason: FailureReason;
  /** The browser's own words, for a log or a detail line. */
  message: string;
  /** For a `conflict`, what the project has and what is on disk; null for a side that deleted the file. */
  conflict?: { ours: Uint8Array | null; theirs: Uint8Array | null };
}

export interface StoreState {
  /** `failed` whenever something is unsaved for a reason, also while the rest goes on being written or a retry is under way. */
  status: 'saved' | 'saving' | 'failed';
  /** Files, folders and removals still to be stored. */
  waiting: number;
  /** How many have been stored since everything last was: with {@link waiting}, how far along it is. */
  stored: number;
  unsaved: UnsavedFile[];
  /** Why nothing at all can be stored now, until {@link ProjectStore.retry}; null when files are tried one by one. */
  blocked: 'permission' | 'folder-gone' | 'stopped' | null;
}

/** Why the browser would not store something, in the store's terms. */
export class StoreFailure {
  private static readonly REASONS: Record<string, FailureReason> = {
    QuotaExceededError: 'quota',
    NotAllowedError: 'permission',
    SecurityError: 'permission',
    // Directories are made as they are needed, so only the project's own can be missing.
    NotFoundError: 'folder-gone',
    NoModificationAllowedError: 'locked',
    InvalidStateError: 'locked',
    NotReadableError: 'locked',
    AbortError: 'refused',
    TypeError: 'name',
    TypeMismatchError: 'in-the-way',
  };

  /** What passes by itself, so that trying again makes sense. */
  private static readonly PASSING = new Set<FailureReason>(['quota', 'locked', 'other']);

  constructor(readonly reason: FailureReason, readonly message: string, readonly theirs: Uint8Array | null = null) {}

  static of(error: unknown): StoreFailure {
    if (error instanceof FileConflictError) {
      return new StoreFailure('conflict', error.message, error.theirs?.bytes ?? null);
    }
    const { name, message } = error as Error;
    return new StoreFailure(StoreFailure.REASONS[name] ?? 'other', message);
  }

  /** Whether another try, with nothing done about it, may go better. */
  get passes(): boolean {
    return StoreFailure.PASSING.has(this.reason);
  }

  /** The reason when it holds for every file alike, else null. */
  get blocks(): StoreState['blocked'] {
    return this.reason === 'permission' || this.reason === 'folder-gone' || this.reason === 'stopped' ? this.reason : null;
  }
}
