import type { FileChange, MemoryFiles } from '../../../lib/dist/platform/memory-files.js';
import { classifyFile } from '../files/file-tree.ts';
import { createProjectIgnore, type ProjectIgnore } from '../files/project-ignore.ts';
import { toProjectRelative } from '../files/project-paths.ts';
import type { ProjectFileEvent, ProjectFileEventType } from '../files/project-watcher.ts';
import { DirectoryFiles, type FileStamp, type StoredFile, type TreeLimits } from './directory-files.ts';
import { StorePath } from './store-path.ts';
import { StoreFailure, type StoreState, type UnsavedFile } from './store-state.ts';

/** Who changed a file: the engine's own routes and tools, or another program. */
export type ChangeOrigin = 'engine' | 'outside';

export interface ProjectStoreOptions {
  /** Where the project is kept: a directory of the browser's own storage, or a folder the user picked. */
  directory: FileSystemDirectoryHandle;
  /** Where the engine reads and writes it: the files of the installed platform. */
  files: MemoryFiles;
  /** The project's path in {@link files} ({@link ProjectStore.rootOf}). */
  root: string;
  /** Called whenever {@link ProjectStore.state} changed. */
  onState?: (state: StoreState) => void;
  /**
   * A file of the project changed, in the shape and with the files left out
   * that the desktop's watcher has: for `EngineApp.noteProjectFileEvent`,
   * which wants the engine's own changes too. Those are told once the call
   * that made them is over, with the time the engine's files give.
   */
  onFileEvent?: (event: ProjectFileEvent, origin: ChangeOrigin) => void;
  /**
   * What is at `path` in {@link files}, a file, a folder or nothing, is now
   * what another program made of it on disk. Told of every path, also of those
   * {@link onFileEvent} leaves out, and before the event of the same change:
   * for whoever has a copy of these files.
   */
  onAdopted?: (path: string) => void;
  /** A folder that was removed or renamed is still there: it holds files the browser does not show, which nothing may delete unseen. */
  onFolderKept?: (path: string) => void;
  limits?: Partial<TreeLimits>;
  /** How long the first, second, … retry of what failed waits; the last goes for all that follow. */
  retryDelaysMs?: readonly number[];
}

/** One step towards a disk that holds what the project does. */
interface Step {
  kind: 'write' | 'remove-file' | 'make-directory' | 'remove-directory';
  path: string;
  /** What a `write` stores. */
  bytes?: Uint8Array;
  /**
   * Paths that must hold what the project does before this step changes
   * what is at its own: the new name of a file, before the old one goes.
   */
  after: string[];
}

interface Unsaved {
  step: Step;
  failure: StoreFailure;
  /** Waits for another step that failed, and was not itself tried. */
  held: boolean;
}

/** By what follows the root of the tree in their paths, that root being `''`. */
interface Tree {
  files: Map<string, Uint8Array>;
  directories: string[];
}

/** Of no file. */
const UNKNOWN_STAMP: FileStamp = { size: -1, mtimeMs: -1 };
const RETRY_DELAYS_MS = [500, 2_000, 10_000, 30_000];
/** Chromium's download check can hold one write for seconds. Few enough that a tab that ends leaves little half done. */
const STEPS_AT_ONCE = 8;

/**
 * Keeps a project's files in a `FileSystemDirectoryHandle` while the engine
 * works on them in memory. It is opened by reading all of them, and from
 * then on stores each change as it is made, in order, behind the engine's
 * back: nothing the engine does waits for it.
 *
 * What a tab that ends may leave, by what was being stored:
 *
 * - An edit: the old content or the new, never part of either. A browser
 *   writes to a file beside it and swaps them.
 * - A new file: nothing, an empty file, or all of it.
 * - A rename, of a file or a folder: every file under its old name, its new
 *   one or both. Each is stored under the new name before the old one goes.
 *
 * A file that cannot be stored is kept in {@link state}, with the reason,
 * until it is: by a retry, by the file's next change, or by the user. It
 * holds up no other, except the removals that would lose the last copy of it.
 *
 * Before a file is replaced or removed it must still be as this store last
 * saw it; if not, that is a `conflict`, and the file stays as it is. That
 * also stops a tab which lost the project to another and has not noticed.
 * It cannot see an edit that keeps both size and time, nor one made while the
 * browser is putting the new file in place.
 */
export class ProjectStore {
  /** Enough for a project; past them the page's memory would not do. */
  static readonly LIMITS: Readonly<TreeLimits> = { maxFiles: 50_000, maxBytes: 1024 * 1024 * 1024 };

  readonly root: string;
  /** The engine's files, the project at {@link root} among them. */
  readonly files: MemoryFiles;
  readonly directory: FileSystemDirectoryHandle;
  /** What was in the folder and could not be read, by path, with the reason. The engine does not have these files. */
  readonly unreadable: ReadonlyMap<string, string>;

  private readonly disk: DirectoryFiles;
  private readonly options: ProjectStoreOptions;
  private readonly ignore: ProjectIgnore;
  private readonly detach: () => void;

  /** The disk's files as this store last read or wrote them. Its own writes are told from another program's by it. */
  private readonly seen: Map<string, FileStamp>;
  /** The files and directories the disk has once every step is done. */
  private readonly wanted: Set<string>;
  private readonly wantedDirectories: Set<string>;
  /** The files the editor has heard of or was given. Once a file is gone, nothing says any more whether it was left out. */
  private readonly listed: Set<string>;

  /** In the order the changes were made; a step leaves it when it is over, done or failed. */
  private readonly queue: Step[] = [];
  private readonly running = new Set<Step>();
  private readonly unsaved = new Map<string, Unsaved>();
  private blocked: StoreFailure | null = null;
  private stored = 0;
  private stopped = false;

  private retries = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly idle: (() => void)[] = [];
  private readonly ownEvents = new Map<string, ProjectFileEventType>();

  /** Where a project goes in the engine's files. A handle has no path, and a name may change or be there twice. */
  static rootOf(id: string): string {
    return `/projects/${id}`;
  }

  /** Reads the project into `files`, in place of whatever is at `root`. */
  static async open(options: ProjectStoreOptions): Promise<ProjectStore> {
    const disk = new DirectoryFiles(options.directory);
    const tree = await disk.readTree({ ...ProjectStore.LIMITS, ...options.limits });
    const { files, root } = options;
    files.unload(root);
    files.loadDirectory(root);
    tree.directories.forEach((path) => files.loadDirectory(`${root}/${path}`));
    tree.files.forEach(({ bytes, stamp }, path) => files.load(`${root}/${path}`, bytes, stamp.mtimeMs));
    return new ProjectStore(options, disk, tree.unreadable, tree.directories, new Map([...tree.files].map(([path, { stamp }]) => [path, stamp])));
  }

  private constructor(options: ProjectStoreOptions, disk: DirectoryFiles, unreadable: Map<string, string>, directories: Set<string>, seen: Map<string, FileStamp>) {
    this.options = options;
    this.root = options.root;
    this.directory = options.directory;
    this.files = options.files;
    this.disk = disk;
    this.unreadable = unreadable;
    this.seen = seen;
    this.wanted = new Set(seen.keys());
    this.wantedDirectories = directories;
    this.ignore = createProjectIgnore(options.root);
    this.listed = new Set([...this.wanted].filter((path) => !this.ignore.isIgnored(path, false)));
    this.files.takeChanges();
    this.detach = this.files.onChange(() => this.files.takeChanges().forEach((change) => this.note(change)));
  }

  get state(): StoreState {
    const unsaved = [...this.unsaved.values()].map(({ step, failure }) => ProjectStore.describe(step, failure)).sort((a, b) => (a.path < b.path ? -1 : 1));
    const blocked = this.blocked?.blocks ?? null;
    return {
      status: unsaved.length > 0 || blocked !== null ? 'failed' : this.queue.length > 0 ? 'saving' : 'saved',
      waiting: this.queue.length,
      stored: this.stored,
      unsaved,
      blocked,
    };
  }

  /** Resolves once every change made so far is stored or has failed, what failed before tried once more. */
  async flush(): Promise<StoreState> {
    this.tryAgain(({ failure }) => failure.passes);
    while (this.queue.length > 0) {
      await new Promise<void>((done) => this.idle.push(done));
    }
    return this.state;
  }

  /** Tries again to store what is unsaved, whatever the reason: after the user allowed the folder again, or made room. */
  async retry(): Promise<StoreState> {
    if (this.stopped) {
      return this.state;
    }
    this.blocked = null;
    try {
      if (!await this.disk.isThere()) {
        this.block(new StoreFailure('folder-gone', 'The folder is not there.'));
      }
    } catch (error) {
      this.block(StoreFailure.of(error));
    }
    this.tryAgain(() => true);
    this.report();
    return this.flush();
  }

  /**
   * Settles a `conflict` as the user chose: `ours` replaces the file on
   * disk, provided it is still the one the conflict showed, and `theirs`
   * replaces the project's.
   */
  async resolveConflict(path: string, keep: 'ours' | 'theirs'): Promise<StoreState> {
    const entry = this.unsaved.get(path);
    if (entry?.failure.reason !== 'conflict') {
      return this.state;
    }
    if (keep === 'theirs') {
      await this.takeTheirs(path);
      return this.flush();
    }
    const now = await this.disk.read(path);
    const { theirs } = entry.failure;
    if (now === null && theirs === null) {
      this.seen.delete(path);
    } else if (now !== null && theirs !== null && DirectoryFiles.sameBytes(now.bytes, theirs)) {
      this.seen.set(path, now.stamp);
    }
    this.tryAgain(({ step }) => step.path === path);
    return this.flush();
  }

  /**
   * Compares the disk with what this store last saw of it, at `paths` or
   * everywhere, brings the engine's files up to date and tells what another
   * program changed. A file with a change of ours on its way is left to that
   * change, which finds the conflict. Answers the paths to look at again.
   */
  async adoptOutsideChanges(paths: Iterable<string> | null = null): Promise<string[]> {
    const again: string[] = [];
    const events: ProjectFileEvent[] = [];
    if (this.stopped) {
      return again;
    }
    try {
      const listing = paths === null ? await this.disk.list() : null;
      const candidates = listing === null ? [...paths] : this.differences(listing.files);
      for (const path of candidates) {
        const change = await this.adopt(path).catch(async (error) => {
          const failure = await this.failureOf(error);
          if (failure.blocks !== null) {
            throw error;
          }
          // Held by the program that is saving it, most likely. It says nothing about the others.
          return 'again' as const;
        });
        if (change === 'again') {
          again.push(path);
        } else if (change !== null) {
          events.push(...this.eventOf(path, change));
        }
      }
      if (listing !== null) {
        await this.adoptDirectories(listing.directories);
      }
    } catch (error) {
      const failure = await this.failureOf(error);
      if (failure.blocks === null) {
        throw error;
      }
      this.block(failure);
    } finally {
      events.forEach((event) => this.options.onFileEvent?.(event, 'outside'));
    }
    return again;
  }

  /**
   * The engine's next change to the file at `path` was made without knowing
   * what {@link ProjectStoreOptions.onAdopted} last told of it. It becomes a
   * `conflict`, where it would replace what another program wrote.
   */
  distrust(path: string): void {
    if (this.seen.has(path)) {
      this.seen.set(path, UNKNOWN_STAMP);
    }
  }

  /** Whether there is, or just was, a directory of the project at `path`. */
  knowsDirectory(path: string): boolean {
    return this.wantedDirectories.has(path);
  }

  /** Nothing can be read or stored, for a reason that holds for every file, until {@link retry}. */
  block(failure: StoreFailure): void {
    this.blocked ??= failure;
    this.report();
  }

  /** Stores what is left and lets go of the engine's files: changes made from here on are not stored. */
  async close(): Promise<StoreState> {
    this.detach();
    const state = await this.flush();
    this.end();
    return state;
  }

  /** Begins nothing more, from this moment: another tab has the project. What was still to be stored is unsaved. */
  stop(): void {
    this.detach();
    this.end();
    this.blocked = new StoreFailure('stopped', 'The project was opened in another tab.');
    this.pump();
  }

  private end(): void {
    this.stopped = true;
    clearTimeout(this.retryTimer);
  }

  // From the engine's changes to steps.

  /** The engine just changed its files, which are as that change left them. */
  private note(change: FileChange): void {
    if (change.kind === 'move') {
      this.noteMove(change.from, change.to);
      return;
    }
    const path = toProjectRelative(this.root, change.path);
    if (path === null) {
      return;
    }
    if (change.kind === 'write') {
      this.store(path, change.bytes);
    } else if (change.kind === 'make-directory') {
      this.storeDirectory(path);
    } else {
      this.removeAll(path, () => []);
    }
    this.pump();
  }

  private noteMove(absFrom: string, absTo: string): void {
    const from = toProjectRelative(this.root, absFrom);
    const to = toProjectRelative(this.root, absTo);
    const moved = to === null ? null : this.treeAt(absTo);
    if (from !== null && to !== null && StorePath.mayBeOne(from, to)) {
      this.changeCase(from, to, moved);
    } else {
      if (to !== null) {
        this.storeTree(to, moved);
      }
      if (from !== null) {
        this.removeAll(from, (inside) => (to === null ? [] : [to + inside]));
      }
    }
    this.pump();
  }

  /**
   * Where case is ignored, storing `part.js` replaces `Part.js`, and removing
   * that one then deletes both. So every file is set aside under another name
   * first; what an interrupted one leaves is put right when the project is
   * next opened.
   */
  private changeCase(from: string, to: string, moved: Tree): void {
    const aside = `${to}${StorePath.ASIDE}`;
    moved.files.forEach((bytes, inside) => this.push({ kind: 'write', path: aside + inside, bytes, after: [] }));
    this.removeAll(from, (inside) => [aside + inside]);
    this.storeTree(to, moved, (inside) => [from, from + inside]);
    for (const inside of moved.files.keys()) {
      this.push({ kind: 'remove-file', path: aside + inside, after: [to + inside] });
    }
    for (const inside of StorePath.outermostFirst(moved.directories).reverse()) {
      this.push({ kind: 'remove-directory', path: aside + inside, after: [] });
    }
  }

  /** What is at `absPath` now. */
  private treeAt(absPath: string): Tree {
    const tree: Tree = { files: new Map(), directories: [] };
    const walk = (inside: string): void => {
      if (this.files.stat(absPath + inside).kind === 'file') {
        tree.files.set(inside, this.files.readBytes(absPath + inside));
        return;
      }
      tree.directories.push(inside);
      this.files.list(absPath + inside).forEach(({ name }) => walk(`${inside}/${name}`));
    };
    walk('');
    return tree;
  }

  private storeTree(to: string, { files, directories }: Tree, after: (inside: string) => string[] = () => []): void {
    directories.forEach((inside) => this.storeDirectory(to + inside, after(inside)));
    for (const inside of StorePath.inWriteOrder(files.keys())) {
      // Several are stored at once, and one may fail: what says that a package is installed waits for the rest of it.
      const rest = StorePath.isPackageMark(inside) ? [...files.keys()].filter((file) => file !== inside && StorePath.isIn(StorePath.parentOf(inside), file)) : [];
      this.store(to + inside, files.get(inside), [...after(inside), ...rest.map((file) => to + file)]);
    }
  }

  private store(path: string, bytes: Uint8Array, after: string[] = []): void {
    this.noteOwnEvent(path, this.wanted.has(path) ? 'file-changed' : 'file-added');
    this.wanted.add(path);
    const last = this.queue.at(-1);
    // A file changed over and over, as a dragged value does, is stored as it is by then.
    if (last?.kind === 'write' && last.path === path && !this.running.has(last)) {
      last.bytes = bytes;
      last.after.push(...after);
    } else {
      this.push({ kind: 'write', path, bytes, after });
    }
  }

  private storeDirectory(path: string, after: string[] = []): void {
    this.wantedDirectories.add(path);
    this.push({ kind: 'make-directory', path, after });
  }

  /** Removes what is at `path` file by file, each only after what `after` answers for its path inside it. */
  private removeAll(path: string, after: (inside: string) => string[]): void {
    const within = (known: Set<string>) => [...known].filter((one) => StorePath.isIn(path, one));
    const files = StorePath.inWriteOrder(within(this.wanted)).reverse();
    // What says that a package is installed goes before the rest of it.
    const marks = files.filter((file) => StorePath.isPackageMark(file));
    for (const file of files) {
      this.noteOwnEvent(file, 'file-removed');
      this.wanted.delete(file);
      const marked = marks.filter((mark) => mark !== file && StorePath.isIn(StorePath.parentOf(mark), file));
      this.push({ kind: 'remove-file', path: file, after: [...after(file.slice(path.length)), ...marked] });
    }
    for (const directory of StorePath.outermostFirst(within(this.wantedDirectories)).reverse()) {
      this.wantedDirectories.delete(directory);
      this.push({ kind: 'remove-directory', path: directory, after: [] });
    }
  }

  private push(step: Step): void {
    if (!StorePath.isScratch(step.path)) {
      this.queue.push({ ...step, after: step.after.filter((path) => !StorePath.isScratch(path)) });
    }
  }

  // From steps to the disk.

  /** Starts every step that need not wait for an earlier one. */
  private pump(): void {
    // Each write takes the room of the old file and the new one, so on a full disk one that fits must not start beside one that does not.
    const isFull = [...this.unsaved.values()].some(({ failure }) => failure.reason === 'quota');
    for (const step of this.queue) {
      if (this.running.size >= (isFull ? 1 : STEPS_AT_ONCE)) {
        break;
      }
      if (!this.running.has(step) && this.isFree(step)) {
        this.running.add(step);
        void this.attempt(step).then(() => this.finish(step));
      }
    }
    this.report();
  }

  private isFree(step: Step): boolean {
    for (const earlier of this.queue) {
      if (earlier === step) {
        return true;
      }
      if (StorePath.overlap(earlier.path, step.path) || step.after.includes(earlier.path)) {
        return false;
      }
    }
    return true;
  }

  private finish(step: Step): void {
    this.running.delete(step);
    this.queue.splice(this.queue.indexOf(step), 1);
    if (!this.unsaved.has(step.path)) {
      // What waited for this one can go now.
      this.tryAgain((entry) => entry.held && this.holding(entry.step) === null);
    }
    this.pump();
    if (this.queue.length > 0) {
      return;
    }
    if (this.unsaved.size === 0) {
      this.stored = 0;
      this.retries = 0;
    } else {
      this.scheduleRetry();
    }
    this.idle.splice(0).forEach((done) => done());
  }

  /** Does the step, or keeps it among the {@link unsaved}. Never rejects. */
  private async attempt(step: Step): Promise<void> {
    const before = this.unsaved.get(step.path);
    if (before && before.step !== step) {
      // This one takes its place, and what that one was not to destroy yet is there still.
      step.after = [...new Set([...before.step.after, ...step.after])];
    }
    const holding = this.blocked ?? this.holding(step);
    if (holding !== null) {
      this.unsaved.set(step.path, { step, failure: holding, held: this.blocked === null });
      return;
    }
    try {
      await this.perform(step);
      this.unsaved.delete(step.path);
      this.stored++;
    } catch (error) {
      const failure = await this.failureOf(error);
      this.unsaved.set(step.path, { step, failure, held: false });
      if (failure.blocks !== null) {
        this.blocked ??= failure;
      }
    }
  }

  /** The failure of a step that `step` has to wait for, or null. */
  private holding(step: Step): StoreFailure | null {
    // A file that never got to the disk leaves nothing there to lose.
    if (step.kind === 'remove-file' && !this.seen.has(step.path)) {
      return null;
    }
    for (const [path, { failure }] of this.unsaved) {
      if (path !== step.path && (step.after.includes(path) || (step.kind === 'remove-directory' && StorePath.isIn(step.path, path)))) {
        return failure;
      }
    }
    return null;
  }

  private async perform({ kind, path, bytes }: Step): Promise<void> {
    const seen = this.seen.get(path) ?? null;
    if (kind === 'write') {
      this.seen.set(path, await this.disk.write(path, bytes, seen));
    } else if (kind === 'remove-file') {
      // One the store never saw is another program's.
      if (seen !== null) {
        await this.disk.remove(path, seen);
        this.seen.delete(path);
      }
    } else if (kind === 'make-directory') {
      await this.disk.makeDirectory(path);
    } else if (!await this.disk.removeDirectory(path)) {
      this.keepDirectory(path);
    }
  }

  private keepDirectory(path: string): void {
    if (StorePath.isLeftover(path) || this.wantedDirectories.has(path)) {
      return;
    }
    if (!this.files.exists(`${this.root}/${path}`)) {
      this.files.loadDirectory(`${this.root}/${path}`);
      this.wantedDirectories.add(path);
      this.options.onAdopted?.(path);
    }
    this.options.onFolderKept?.(path);
  }

  private async failureOf(error: unknown): Promise<StoreFailure> {
    const failure = StoreFailure.of(error);
    if (failure.reason !== 'folder-gone') {
      return failure;
    }
    // A folder within the project may have gone as a file was being put in it.
    const isThere = await this.disk.isThere().catch(() => false);
    return isThere ? new StoreFailure('other', failure.message) : failure;
  }

  /** Puts the unsaved steps that `which` picks back in the queue. */
  private tryAgain(which: (entry: Unsaved) => boolean): void {
    if (this.stopped || this.blocked !== null) {
      return;
    }
    const entries = [...this.unsaved.values()];
    // Files that changed places wait for each other when all of them failed. Their contents are safe in memory.
    if (entries.length > 0 && this.queue.length === 0 && entries.every(({ step }) => this.holding(step) !== null)) {
      (entries.find(({ step }) => step.kind === 'write') ?? entries[0]).step.after = [];
    }
    for (const entry of entries) {
      if (which(entry) && !this.queue.some(({ path }) => path === entry.step.path)) {
        this.queue.push(entry.step);
      }
    }
    if (this.queue.length > 0) {
      this.pump();
    }
  }

  private scheduleRetry(): void {
    if (this.stopped || this.blocked !== null || ![...this.unsaved.values()].some(({ failure }) => failure.passes)) {
      return;
    }
    const delays = this.options.retryDelaysMs ?? RETRY_DELAYS_MS;
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.tryAgain(({ failure }) => failure.passes), delays[Math.min(this.retries++, delays.length - 1)]);
  }

  private report(): void {
    this.options.onState?.(this.state);
  }

  // From the disk to the engine.

  /** What is gone comes first: a file may have taken the place of a directory. */
  private differences(files: Map<string, FileStamp>): string[] {
    const gone = [...this.seen.keys()].filter((path) => !files.has(path) && !StorePath.isSkipped(path) && !StorePath.isLeftover(path));
    const changed = [...files].filter(([path, stamp]) => !DirectoryFiles.sameStamp(stamp, this.seen.get(path) ?? null)).map(([path]) => path);
    return [...gone, ...changed];
  }

  /** Takes over what another program made of the file; null when it made nothing of it, `again` when the engine was at it meanwhile. */
  private async adopt(path: string): Promise<ProjectFileEventType | 'again' | null> {
    if (this.unsaved.has(path)) {
      return null;
    }
    const seen = this.seen.get(path);
    const isOurs = () => this.isUnderWay(path) || this.unsaved.has(path) || this.seen.get(path) !== seen;
    if (isOurs()) {
      return 'again';
    }
    const stamp = await this.disk.stat(path);
    if (isOurs()) {
      return 'again';
    }
    if (DirectoryFiles.sameStamp(stamp, seen ?? null)) {
      return null;
    }
    const theirs = stamp && await this.disk.read(path);
    return isOurs() ? 'again' : this.load(path, theirs);
  }

  private isUnderWay(path: string): boolean {
    return this.queue.some((step) => step.path === path);
  }

  /** Puts `theirs` in the engine's files, or takes the file out. Answers what that is to the engine, null when it is no change. */
  private load(path: string, theirs: StoredFile | null): ProjectFileEventType | null {
    const absPath = `${this.root}/${path}`;
    const isFile = this.files.stat(absPath)?.kind === 'file';
    if (theirs === null) {
      this.seen.delete(path);
      this.wanted.delete(path);
      if (isFile) {
        this.files.unload(absPath);
        this.options.onAdopted?.(path);
      }
      return isFile ? 'file-removed' : null;
    }
    if (isFile && DirectoryFiles.sameBytes(this.files.readBytes(absPath), theirs.bytes)) {
      this.seen.set(path, theirs.stamp);
      return null;
    }
    const parents = StorePath.parentsOf(path);
    if (parents.some((parent) => this.files.stat(`${this.root}/${parent}`)?.kind === 'file')) {
      return null; // A directory took that file's place, which the look at its path is yet to find.
    }
    parents.forEach((parent) => this.wantedDirectories.add(parent));
    this.files.load(absPath, theirs.bytes, theirs.stamp.mtimeMs);
    this.options.onAdopted?.(path);
    this.seen.set(path, theirs.stamp);
    this.wanted.add(path);
    return isFile ? 'file-changed' : 'file-added';
  }

  private async adoptDirectories(found: Set<string>): Promise<void> {
    const changed = [
      ...StorePath.outermostFirst(found).filter((path) => !this.wantedDirectories.has(path)),
      ...StorePath.outermostFirst(this.wantedDirectories).reverse().filter((path) => !found.has(path) && !StorePath.isSkipped(path)),
    ];
    for (const path of changed) {
      const isThere = await this.disk.hasDirectory(path);
      // Asked again after the wait: the engine may have made or removed it since the disk was listed.
      if (isThere === this.wantedDirectories.has(path) || this.queue.some((step) => StorePath.overlap(step.path, path))) {
        continue;
      }
      const absPath = `${this.root}/${path}`;
      if (isThere && !this.files.exists(absPath)) {
        this.files.loadDirectory(absPath);
        this.wantedDirectories.add(path);
        this.options.onAdopted?.(path);
      } else if (!isThere && this.files.exists(absPath) && this.files.list(absPath).length === 0) {
        this.files.unload(absPath);
        this.wantedDirectories.delete(path);
        this.options.onAdopted?.(path);
      }
    }
  }

  private async takeTheirs(path: string): Promise<void> {
    const entry = this.unsaved.get(path);
    const theirs = await this.disk.read(path);
    if (this.unsaved.get(path) !== entry || this.isUnderWay(path)) {
      return; // Edited meanwhile, and that edit is in conflict again.
    }
    this.unsaved.delete(path);
    const change = this.load(path, theirs);
    if (change !== null) {
      this.eventOf(path, change).forEach((event) => this.options.onFileEvent?.(event, 'outside'));
    }
    // A file renamed to this name loses that copy of it, so the one under the old name stays.
    for (const [other, { step }] of [...this.unsaved]) {
      if (step.after.includes(path)) {
        await this.takeTheirs(other);
      }
    }
    this.report();
  }

  // What the engine is told.

  /** Remembers a change of the engine's own until the call that makes it is over: a file written twice in it changed once. */
  private noteOwnEvent(path: string, type: ProjectFileEventType): void {
    if (this.ownEvents.size === 0) {
      queueMicrotask(() => {
        const events = [...this.ownEvents].flatMap(([changed, what]) => this.eventOf(changed, what));
        this.ownEvents.clear();
        events.forEach((event) => this.options.onFileEvent?.(event, 'engine'));
      });
    }
    const before = this.ownEvents.get(path);
    if (before === 'file-added' && type === 'file-removed') {
      this.ownEvents.delete(path);
    } else if (before === 'file-removed' && type === 'file-added') {
      this.ownEvents.set(path, 'file-changed');
    } else if (before !== 'file-added') {
      this.ownEvents.set(path, type);
    }
  }

  /** The event to tell of a file, or none for one the editor never sees. */
  private eventOf(path: string, type: ProjectFileEventType): ProjectFileEvent[] {
    if (StorePath.nameOf(path) === '.gitignore') {
      this.ignore.reset();
    }
    const isListed = type === 'file-removed' ? this.listed.delete(path) : !this.ignore.isIgnored(path, false);
    if (!isListed) {
      return [];
    }
    const event = { type, path, absPath: `${this.root}/${path}`, kind: classifyFile(path) };
    if (type === 'file-removed') {
      return [event];
    }
    this.listed.add(path);
    return [{ ...event, mtimeMs: this.files.stat(event.absPath)?.mtimeMs }];
  }

  private static describe({ kind, path, bytes }: Step, { reason, message, theirs }: StoreFailure): UnsavedFile {
    if (reason !== 'conflict') {
      return { path, reason, message };
    }
    return { path, reason, message, conflict: { ours: kind === 'write' ? bytes : null, theirs } };
  }
}
