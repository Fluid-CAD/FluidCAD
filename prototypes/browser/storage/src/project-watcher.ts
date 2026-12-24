import { isSkippedName } from './paths.ts';
import { sameStamp, type FileStamp, type ProjectStore } from './project-store.ts';

/** `FileSystemObserver`, Chromium 133 and later; not in TypeScript's DOM library. */
export interface FileSystemChangeRecord {
  type: 'appeared' | 'disappeared' | 'errored' | 'modified' | 'moved' | 'unknown';
  changedHandle: FileSystemHandle | null;
  relativePathComponents: string[];
  relativePathMovedFrom: string[] | null;
}
interface FileSystemObserverLike {
  observe(handle: FileSystemHandle, options?: { recursive?: boolean }): Promise<void>;
  disconnect(): void;
}
type FileSystemObserverConstructor = new (callback: (records: FileSystemChangeRecord[]) => void) => FileSystemObserverLike;

export interface ProjectChange {
  path: string;
  kind: 'added' | 'changed' | 'removed';
  stamp: FileStamp | null;
}

export interface ProjectWatcherOptions {
  onChange(changes: ProjectChange[]): void;
  /** The browser stopped observing the folder. Check that it is still there, then `start` again. */
  onLost?(): void;
  /** Quiet time after the last record before the project is looked at. */
  settleMs?: number;
}

/**
 * Reports what other programs changed. Records are used only as a hint of where
 * to look: the change itself is always the difference between the disk and
 * `store.seen`, so a duplicate, merged or lost record cannot produce a wrong
 * answer, and the store's own writes compare equal and vanish.
 */
export class ProjectWatcher {
  /** Why the last full pass ran; for diagnostics. */
  lastReconcile: string | null = null;
  reconciles = 0;
  private readonly store: ProjectStore;
  private readonly options: Required<ProjectWatcherOptions>;
  private observer: FileSystemObserverLike | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private touched = new Set<string>();
  private fullPass: string | null = null;
  private running: Promise<void> = Promise.resolve();

  constructor(store: ProjectStore, options: ProjectWatcherOptions) {
    this.store = store;
    this.options = { settleMs: 50, onLost: () => {}, ...options };
  }

  /**
   * False when this browser has no observer, or it refused the folder: the
   * caller then has to poll `reconcile`. True is no promise of completeness:
   * on Linux an observer that ran out of kernel watches still starts, and stays
   * silent about the directories it could not cover. Call `reconcile` whenever
   * the page regains focus, observer or not.
   */
  async start(): Promise<boolean> {
    const Observer = (globalThis as { FileSystemObserver?: FileSystemObserverConstructor }).FileSystemObserver;
    let observing = false;
    if (Observer) {
      this.observer = new Observer((records) => this.receive(records));
      try {
        await this.observer.observe(this.store.root, { recursive: true });
        observing = true;
      } catch {
        this.observer = null;
      }
    }
    // Starting takes seconds at worst, and changes in the meantime have no records.
    await this.reconcile('started');
    return observing;
  }

  stop(): void {
    clearTimeout(this.timer);
    this.observer?.disconnect();
    this.observer = null;
  }

  /** Compares the whole project with what the store last saw. */
  reconcile(reason: string): Promise<void> {
    this.fullPass = reason;
    return this.flush();
  }

  private receive(records: FileSystemChangeRecord[]): void {
    for (const record of records) {
      const path = record.relativePathComponents;
      if (record.type === 'errored') {
        // The observation is over, for example because the folder itself was
        // moved, and it does not come back when the folder does.
        this.stop();
        this.options.onLost();
        return;
      }
      if (record.type === 'unknown') {
        this.fullPass = record.type;
      } else if (record.type === 'moved' && record.changedHandle?.kind === 'directory') {
        this.fullPass = 'directory moved';
      } else if (!path.some(isSkippedName)) {
        this.touch(path.join('/'), record.changedHandle?.kind);
      }
      if (record.relativePathMovedFrom && !record.relativePathMovedFrom.some(isSkippedName)) {
        this.touch(record.relativePathMovedFrom.join('/'), undefined);
      }
    }
    if (this.fullPass === null && this.touched.size === 0) {
      return;
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.options.settleMs);
  }

  private touch(path: string, kind: FileSystemHandleKind | undefined): void {
    // A directory record stands for files nothing else mentions: ones created
    // before the browser had started watching the new directory, or removed with it.
    if (kind === 'directory' || (!this.store.seen.has(path) && [...this.store.seen.keys()].some((seen) => seen.startsWith(`${path}/`)))) {
      this.fullPass = 'directory changed';
    } else {
      this.touched.add(path);
    }
  }

  private flush(): Promise<void> {
    this.running = this.running.catch(() => {}).then(async () => {
      const reason = this.fullPass;
      const touched = this.touched;
      this.fullPass = null;
      this.touched = new Set();
      const candidates = reason === null ? touched : await this.differences(reason);
      const changes: ProjectChange[] = [];
      for (const path of candidates) {
        const change = await this.compare(path);
        if (change) {
          changes.push(change);
        }
      }
      if (changes.length > 0) {
        this.options.onChange(changes);
      }
    });
    return this.running;
  }

  private async differences(reason: string): Promise<Set<string>> {
    this.lastReconcile = reason;
    this.reconciles++;
    const { files } = await this.store.list();
    const paths = new Set<string>();
    for (const [path, stamp] of files) {
      if (!sameStamp(stamp, this.store.seen.get(path) ?? null)) {
        paths.add(path);
      }
    }
    for (const path of this.store.seen.keys()) {
      if (!files.has(path)) {
        paths.add(path);
      }
    }
    return paths;
  }

  /** `stat` queues behind the store's own writes, so a write under way is over, and recorded, before it is judged. */
  private async compare(path: string): Promise<ProjectChange | null> {
    let stamp: FileStamp | null;
    try {
      stamp = await this.store.stat(path);
    } catch {
      return null; // Unreadable right now: no verdict, and the next pass asks again.
    }
    const seen = this.store.seen.get(path) ?? null;
    if (sameStamp(stamp, seen)) {
      return null;
    }
    if (stamp === null) {
      this.store.seen.delete(path);
      return { path, kind: 'removed', stamp };
    }
    this.store.seen.set(path, stamp);
    return { path, kind: seen === null ? 'added' : 'changed', stamp };
  }
}
