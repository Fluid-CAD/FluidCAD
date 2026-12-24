import type { ProjectStore } from './project-store.ts';
import { StorePath } from './store-path.ts';

/** `FileSystemObserver`, which TypeScript's DOM library lacks: Chromium has it from version 133. */
interface ChangeRecord {
  type: 'appeared' | 'disappeared' | 'errored' | 'modified' | 'moved' | 'unknown';
  changedHandle: FileSystemHandle | null;
  relativePathComponents: string[];
  relativePathMovedFrom: string[] | null;
}
interface FolderObserver {
  observe(handle: FileSystemHandle, options?: { recursive?: boolean }): Promise<void>;
  disconnect(): void;
}
type FolderObserverConstructor = new (callback: (records: ChangeRecord[]) => void) => FolderObserver;

export interface FolderWatcherOptions {
  /** Quiet time after a record before the folder is looked at: a program that saves makes several. */
  settleMs?: number;
}

const SETTLE_MS = 50;
/** The longest a look is put off while records keep coming, and the longest wait before one that found a file busy is repeated. */
const MAX_WAIT_MS = 1_000;

/**
 * Looks for what other programs change in a folder the user picked, and has
 * the project's store take it over and tell it.
 *
 * What the browser records says only where to look. The change itself is
 * always the difference between the disk and what the store last saw, so
 * records that are doubled, merged or late do no harm, and the store's own
 * writes are no difference. Records can also be missing with no sign of it, as
 * when Linux has run out of watches, and some browsers have none at all. So
 * the page calls {@link reconcile} whenever it gets the focus, always.
 */
export class FolderWatcher {
  private readonly settleMs: number;
  private observer: FolderObserver | null = null;
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** When the look that is put off has to happen. */
  private due = 0;
  private waitMs: number;
  private touched = new Set<string>();
  private looksEverywhere = false;
  private running: Promise<void> = Promise.resolve();

  /** Resolves once the project is as the folder is, whatever changed since the store read it. */
  static async start(store: ProjectStore, options: FolderWatcherOptions = {}): Promise<FolderWatcher> {
    const watcher = new FolderWatcher(store, options);
    await watcher.reconcile();
    return watcher;
  }

  private constructor(private readonly store: ProjectStore, options: FolderWatcherOptions) {
    this.settleMs = options.settleMs ?? SETTLE_MS;
    this.waitMs = this.settleMs;
  }

  /** Whether the browser tells of changes as they are made. Else they are found by {@link reconcile} alone. */
  get isObserving(): boolean {
    return this.observer !== null;
  }

  /**
   * Compares the whole folder with what the store last saw. For every time
   * the page gets the focus, and after `ProjectStore.retry` found the folder
   * again. Never rejects: what stands in the way of all files is in the
   * store's state, and anything else is looked at again.
   */
  async reconcile(): Promise<void> {
    if (this.stopped) {
      return;
    }
    // First, as what changes until it is on has no record.
    await this.observe();
    this.looksEverywhere = true;
    await this.look();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    this.observer?.disconnect();
    this.observer = null;
  }

  private async observe(): Promise<void> {
    const Observer = (globalThis as { FileSystemObserver?: FolderObserverConstructor }).FileSystemObserver;
    if (Observer === undefined || this.observer !== null) {
      return;
    }
    const observer = new Observer((records) => {
      if (this.observer === observer) {
        this.receive(records);
      }
    });
    this.observer = observer;
    try {
      await observer.observe(this.store.directory, { recursive: true });
    } catch {
      this.observer = this.observer === observer ? null : this.observer;
    }
    if (this.stopped) {
      observer.disconnect();
    }
  }

  private receive(records: ChangeRecord[]): void {
    for (const { type, changedHandle, relativePathComponents, relativePathMovedFrom } of records) {
      if (type === 'errored') {
        // It is over, for example since the folder was moved, and does not go on when the folder is back.
        this.observer.disconnect();
        this.observer = null;
        void this.reconcile();
        return;
      }
      if (type === 'unknown') {
        this.looksEverywhere = true;
        continue;
      }
      this.touch(relativePathComponents, changedHandle?.kind);
      if (relativePathMovedFrom) {
        this.touch(relativePathMovedFrom, changedHandle?.kind);
      }
    }
    if (this.looksEverywhere || this.touched.size > 0) {
      this.lookIn(this.settleMs);
    }
  }

  private touch(segments: string[], kind: FileSystemHandleKind | undefined): void {
    const path = segments.join('/');
    if (StorePath.isSkipped(path) || StorePath.isLeftover(path)) {
      return;
    }
    // A directory may bring or take files that have no record of their own.
    if (path === '' || kind === 'directory' || this.store.knowsDirectory(path)) {
      this.looksEverywhere = true;
    } else {
      this.touched.add(path);
    }
  }

  private lookIn(ms: number): void {
    if (this.stopped) {
      return;
    }
    if (this.timer === null) {
      this.due = Date.now() + MAX_WAIT_MS;
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.look(), Math.max(0, Math.min(ms, this.due - Date.now())));
  }

  /** Looks where it was found to be needed, after the look that is under way. */
  private look(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = null;
    this.running = this.running.then(async () => {
      const [everywhere, touched] = [this.looksEverywhere, this.touched];
      this.looksEverywhere = false;
      this.touched = new Set();
      if (this.stopped || (!everywhere && touched.size === 0)) {
        return;
      }
      let again: string[] = [];
      try {
        again = await this.store.adoptOutsideChanges(everywhere ? null : touched);
      } catch {
        this.looksEverywhere = true;
      }
      again.forEach((path) => this.touched.add(path));
      if (!this.looksEverywhere && again.length === 0) {
        this.waitMs = this.settleMs;
        return;
      }
      this.lookIn(this.waitMs);
      this.waitMs = Math.min(this.waitMs * 2, MAX_WAIT_MS);
    });
    return this.running;
  }
}
