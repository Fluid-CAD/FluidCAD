type FakeFile = { kind: 'file'; bytes: Uint8Array; mtimeMs: number; readOnly?: boolean };
type FakeFolder = { kind: 'directory'; children: Map<string, FakeEntry> };
/** What a browser leaves out of a listing: a link, or a name it does not allow. */
type FakeEntry = FakeFile | FakeFolder | { kind: 'link' };

type Operation = 'open' | 'list' | 'get-file' | 'read' | 'create' | 'open-stream' | 'write' | 'close' | 'remove';

/** A record of `FileSystemObserver`, as far as the store looks at one. */
interface ChangeRecord {
  type: 'appeared' | 'disappeared' | 'modified' | 'moved' | 'errored' | 'unknown';
  changedHandle: { kind: 'file' | 'directory' } | null;
  relativePathComponents: string[];
  relativePathMovedFrom: string[] | null;
}

const encoder = new TextEncoder();
const refusal = (name: string, message: string = name) => new DOMException(message, name);

/**
 * A disk, and the `FileSystemDirectoryHandle` a browser gives of a folder on
 * it, with what was seen of Chromium's and Firefox's:
 *
 * - A write goes to a `.crswap` file beside the target, which takes its place
 *   as the stream closes. A new file is there from the start, empty. What
 *   ends the page leaves both as they are; an abort removes the swap file only.
 * - Links and some names (`~a`, `a.lnk`, `a:b`) are not listed and cannot be
 *   opened, but a recursive removal takes them along.
 * - A `File` can no longer be read once its file was changed.
 * - A file with the time 0 is from whenever that is asked.
 * - Two writes to one file at a time fail.
 * - A lost permission, a full disk and a refusal arrive at any step, the
 *   last ones at `close`.
 *
 * {@link outside} is every other program: it acts at once and sees everything.
 */
export class FakeDisk {
  readonly outside = new OutsideProgram(this);
  readonly top: FakeFolder = { kind: 'directory', children: new Map() };
  /** Asked before each operation of a page: an error to fail it with. */
  fails: (operation: Operation, path: string) => Error | null = () => null;
  /** Called after each operation, for what another program does just then. */
  after: (operation: Operation, path: string) => void = () => {};
  permission: PermissionState = 'granted';
  /** What the user says when a page asks for the folder again. */
  answer: PermissionState = 'granted';
  /** Bytes all files together may take. */
  quota = Infinity;
  isThere = true;
  /** Operations the page has begun, by which {@link killAt} counts. */
  operations = 0;
  /** The operation the page ends at, and no later one happens. */
  killAt = Infinity;
  /** Files with a stream open, by path. */
  readonly streams = new Map<string, FakeStream>();
  readonly watchers = new Set<(record: ChangeRecord) => void>();
  private page = 0;
  private clock = 0;

  /** @param ignoresCase As the file systems of Windows and macOS do. */
  constructor(readonly options: { ignoresCase?: boolean } = {}) {}

  /** The handle a page has of the folder. A page that was killed has another, of which nothing is heard again. */
  handle(): FileSystemDirectoryHandle {
    return new FakeDirectoryHandle(this, [], this.page) as unknown as FileSystemDirectoryHandle;
  }

  /** The tab ends: nothing it was doing goes on, and no answer reaches it. */
  kill(): void {
    this.page++;
    this.operations = 0;
    this.killAt = Infinity;
    this.streams.clear();
  }

  /** Where the page is let through to the disk, or not. */
  async enter(operation: Operation, path: string[], page: number): Promise<void> {
    await null;
    this.operations++;
    if (page !== this.page || this.operations > this.killAt) {
      await new Promise(() => {});
    }
    const failure = this.fails(operation, path.join('/'));
    if (failure !== null) {
      throw failure;
    }
    if (this.permission !== 'granted') {
      throw refusal('NotAllowedError');
    }
    if (!this.isThere) {
      throw refusal('NotFoundError');
    }
  }

  find(path: string[]): FakeEntry | null {
    let at: FakeEntry | undefined = this.top;
    for (const name of path) {
      at = at?.kind === 'directory' ? at.children.get(this.spelled(at, name)) : undefined;
    }
    return at ?? null;
  }

  folder(path: string[]): FakeFolder {
    const found = this.find(path);
    if (found === null) {
      throw refusal('NotFoundError', `${path.join('/')} is not there`);
    }
    if (found.kind !== 'directory') {
      throw refusal('TypeMismatchError', `${path.join('/')} is no directory`);
    }
    return found;
  }

  /** The name `name` goes by in `folder`: the one that is there when case is ignored. */
  spelled(folder: FakeFolder, name: string): string {
    if (!this.options.ignoresCase || folder.children.has(name)) {
      return name;
    }
    return [...folder.children.keys()].find((other) => other.toLowerCase() === name.toLowerCase()) ?? name;
  }

  put(path: string[], bytes: Uint8Array, mtimeMs: number = this.now()): void {
    const folder = this.folder(path.slice(0, -1));
    const name = this.spelled(folder, path.at(-1));
    const before = folder.children.get(name);
    folder.children.set(name, { kind: 'file', bytes, mtimeMs });
    this.tell(before === undefined ? 'appeared' : 'modified', path, 'file');
  }

  used(folder: FakeFolder = this.top): number {
    return [...folder.children.values()].reduce((sum, child) => sum + (child.kind === 'file' ? child.bytes.length : child.kind === 'directory' ? this.used(child) : 0), 0);
  }

  tell(type: ChangeRecord['type'], path: string[], kind: 'file' | 'directory', movedFrom: string[] | null = null): void {
    this.watchers.forEach((watcher) => watcher({ type, changedHandle: { kind }, relativePathComponents: path, relativePathMovedFrom: movedFrom }));
  }

  /** Whole milliseconds, as a page sees them, and never the same twice. */
  now(): number {
    this.clock = Math.max(Date.now(), this.clock + 1);
    return this.clock;
  }

  static isAllowed(name: string): boolean {
    return name !== '' && name !== '.' && name !== '..' && !/[\\/:]|^~|\.(lnk|url|scf)$|[. ]$/i.test(name) && name !== 'desktop.ini';
  }
}

/** An editor, git, a file manager: anything but the page. */
class OutsideProgram {
  constructor(private readonly disk: FakeDisk) {}

  write(path: string, content: string | Uint8Array, mtimeMs?: number): void {
    const segments = path.split('/');
    this.makeDirectory(segments.slice(0, -1).join('/'));
    this.disk.put(segments, typeof content === 'string' ? encoder.encode(content) : content, mtimeMs);
  }

  makeDirectory(path: string): void {
    let folder = this.disk.top;
    path.split('/').filter((name) => name !== '').forEach((name, i, segments) => {
      const child = folder.children.get(name);
      if (child?.kind === 'directory') {
        folder = child;
        return;
      }
      const made: FakeFolder = { kind: 'directory', children: new Map() };
      folder.children.set(name, made);
      folder = made;
      this.disk.tell('appeared', segments.slice(0, i + 1), 'directory');
    });
  }

  link(path: string): void {
    const segments = path.split('/');
    this.makeDirectory(segments.slice(0, -1).join('/'));
    this.disk.folder(segments.slice(0, -1)).children.set(segments.at(-1), { kind: 'link' });
  }

  makeReadOnly(path: string, readOnly = true): void {
    (this.disk.find(path.split('/')) as FakeFile).readOnly = readOnly;
  }

  rename(from: string, to: string): void {
    const [source, target] = [from.split('/'), to.split('/')];
    const entry = this.disk.find(source);
    this.disk.folder(source.slice(0, -1)).children.delete(source.at(-1));
    this.disk.folder(target.slice(0, -1)).children.set(target.at(-1), entry);
    this.disk.tell('moved', target, entry.kind as 'file' | 'directory', source);
  }

  remove(path: string): void {
    const segments = path.split('/');
    const { kind } = this.disk.find(segments);
    this.disk.folder(segments.slice(0, -1)).children.delete(segments.at(-1));
    this.disk.tell('disappeared', segments, kind as 'file' | 'directory');
  }

  exists(path: string): boolean {
    return this.disk.find(path.split('/')) !== null;
  }

  read(path: string): Uint8Array {
    return (this.disk.find(path.split('/')) as FakeFile).bytes;
  }

  mtimeOf(path: string): number {
    return (this.disk.find(path.split('/')) as FakeFile).mtimeMs;
  }

  /** Every file's text by its path, `null` for an empty directory and `link` for a link. */
  tree(folder: FakeFolder = this.disk.top, prefix = ''): Record<string, string | null> {
    return Object.fromEntries([...folder.children].sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([name, child]): [string, string | null][] => {
      const path = prefix + name;
      if (child.kind === 'directory') {
        return child.children.size === 0 ? [[path, null]] : Object.entries(this.tree(child, `${path}/`));
      }
      return [[path, child.kind === 'link' ? 'link' : new TextDecoder('utf-8', { ignoreBOM: true }).decode(child.bytes)]];
    }));
  }
}

abstract class FakeHandle {
  constructor(protected readonly disk: FakeDisk, readonly path: string[], protected readonly page: number) {}

  get name(): string {
    return this.path.at(-1) ?? 'project';
  }

  async queryPermission(): Promise<PermissionState> {
    return this.disk.permission;
  }

  async requestPermission(): Promise<PermissionState> {
    if (this.disk.permission !== 'granted') {
      this.disk.permission = this.disk.answer;
    }
    return this.disk.permission;
  }

  async isSameEntry(other: FakeHandle): Promise<boolean> {
    return other.disk === this.disk && other.path.join('/') === this.path.join('/');
  }
}

class FakeDirectoryHandle extends FakeHandle {
  readonly kind = 'directory';

  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FakeDirectoryHandle> {
    const path = this.below(name);
    await this.disk.enter('open', path, this.page);
    const folder = this.disk.folder(this.path);
    if (options?.create && !folder.children.has(this.disk.spelled(folder, name))) {
      folder.children.set(name, { kind: 'directory', children: new Map() });
      this.disk.tell('appeared', path, 'directory');
    }
    this.disk.folder(path);
    return new FakeDirectoryHandle(this.disk, path, this.page);
  }

  async getFileHandle(name: string, options?: { create?: boolean }): Promise<FakeFileHandle> {
    const path = this.below(name);
    await this.disk.enter(options?.create ? 'create' : 'open', path, this.page);
    const folder = this.disk.folder(this.path);
    const found = folder.children.get(this.disk.spelled(folder, name));
    if (found === undefined && options?.create) {
      this.disk.put(path, new Uint8Array());
    } else if (found === undefined || found.kind === 'link') {
      throw refusal('NotFoundError', `${path.join('/')} is not there`);
    } else if (found.kind === 'directory') {
      throw refusal('TypeMismatchError', `${path.join('/')} is a directory`);
    }
    this.disk.after(options?.create ? 'create' : 'open', path.join('/'));
    return new FakeFileHandle(this.disk, path, this.page);
  }

  async removeEntry(name: string, options?: { recursive?: boolean }): Promise<void> {
    const path = this.below(name);
    await this.disk.enter('remove', path, this.page);
    const folder = this.disk.folder(this.path);
    const entry = this.disk.find(path);
    if (entry === null) {
      throw refusal('NotFoundError');
    }
    if (entry.kind === 'directory' && entry.children.size > 0 && !options?.recursive) {
      throw refusal('InvalidModificationError');
    }
    folder.children.delete(this.disk.spelled(folder, name));
    this.disk.tell('disappeared', path, entry.kind as 'file' | 'directory');
    this.disk.after('remove', path.join('/'));
  }

  async *entries(): AsyncGenerator<[string, FakeHandle]> {
    await this.disk.enter('list', this.path, this.page);
    for (const [name, child] of [...this.disk.folder(this.path).children]) {
      if (child.kind !== 'link' && FakeDisk.isAllowed(name)) {
        const Handle = child.kind === 'directory' ? FakeDirectoryHandle : FakeFileHandle;
        yield [name, new Handle(this.disk, [...this.path, name], this.page)];
      }
    }
  }

  async *keys(): AsyncGenerator<string> {
    for await (const [name] of this.entries()) {
      yield name;
    }
  }

  private below(name: string): string[] {
    if (!FakeDisk.isAllowed(name)) {
      throw new TypeError('Name is not allowed.');
    }
    return [...this.path, name];
  }
}

class FakeFileHandle extends FakeHandle {
  readonly kind = 'file';

  async getFile(): Promise<File> {
    await this.disk.enter('get-file', this.path, this.page);
    const file = this.file();
    const bytes = file.bytes.slice();
    const read = async () => {
      await this.disk.enter('read', this.path, this.page);
      if (this.disk.find(this.path) !== file) {
        throw refusal('NotReadableError');
      }
      return bytes.buffer;
    };
    const answered = Object.assign(new File([bytes], this.name, { lastModified: file.mtimeMs }), { arrayBuffer: read });
    if (file.mtimeMs === 0) {
      Object.defineProperty(answered, 'lastModified', { get: () => Date.now() });
    }
    this.disk.after('get-file', this.path.join('/'));
    return answered;
  }

  async createWritable(): Promise<FakeStream> {
    await this.disk.enter('open-stream', this.path, this.page);
    if (this.file().readOnly) {
      throw refusal('NoModificationAllowedError');
    }
    const path = this.path.join('/');
    if (this.disk.streams.has(path)) {
      throw refusal('InvalidStateError', `${path} is being written already`);
    }
    const stream = new FakeStream(this.disk, this.path, this.page);
    this.disk.streams.set(path, stream);
    return stream;
  }

  private file(): FakeFile {
    const found = this.disk.find(this.path);
    if (found?.kind !== 'file') {
      throw refusal('NotFoundError', `${this.path.join('/')} is not there`);
    }
    return found;
  }
}

class FakeStream {
  private readonly swap: string[];
  private isOpen = true;

  constructor(private readonly disk: FakeDisk, private readonly path: string[], private readonly page: number) {
    this.swap = [...path.slice(0, -1), `${path.at(-1)}.crswap`];
    disk.put(this.swap, new Uint8Array());
  }

  async write(bytes: Uint8Array): Promise<void> {
    await this.enter('write');
    // Half of it, for a tab that ends right here.
    this.disk.put(this.swap, bytes.slice(0, bytes.length / 2));
    await null;
    if (this.disk.used() - Math.floor(bytes.length / 2) + bytes.length > this.disk.quota) {
      throw refusal('QuotaExceededError');
    }
    this.disk.put(this.swap, bytes.slice());
    this.disk.after('write', this.path.join('/'));
  }

  async close(): Promise<void> {
    try {
      await this.enter('close');
    } catch (error) {
      // A stream that failed to close is over: its swap file goes, and an abort finds nothing left to do.
      this.end();
      throw error;
    }
    const { bytes } = this.disk.find(this.swap) as FakeFile;
    this.end();
    this.disk.put(this.path, bytes);
    this.disk.after('close', this.path.join('/'));
  }

  async abort(): Promise<void> {
    await this.enter('write');
    this.end();
  }

  private async enter(operation: 'write' | 'close'): Promise<void> {
    if (!this.isOpen) {
      throw new TypeError('The stream is closed.');
    }
    await this.disk.enter(operation, this.path, this.page);
  }

  private end(): void {
    this.isOpen = false;
    this.disk.streams.delete(this.path.join('/'));
    this.disk.folder(this.swap.slice(0, -1)).children.delete(this.swap.at(-1));
  }
}

/** `FileSystemObserver` over a {@link FakeDisk}: what the page itself changes is told like anything else. */
export class FakeObserver {
  /** For a system that ran out of watches: observing succeeds, and nothing is ever told. */
  static isDeaf = false;
  private stop: () => void = () => {};

  constructor(private readonly callback: (records: ChangeRecord[]) => void) {}

  async observe(handle: { disk: FakeDisk }): Promise<void> {
    const { disk } = handle;
    const watcher = (record: ChangeRecord) => {
      if (!FakeObserver.isDeaf) {
        queueMicrotask(() => this.callback([record]));
      }
    };
    disk.watchers.add(watcher);
    this.stop = () => disk.watchers.delete(watcher);
  }

  disconnect(): void {
    this.stop();
  }
}
