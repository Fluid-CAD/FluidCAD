import { FileTooLargeError, type FileEntry, type FileStat, type ProjectFiles, type WriteOptions } from "./project-files.js";

/**
 * One change made to a {@link MemoryFiles}, for the store behind it to make
 * too. A tree is copied as the directories and files it holds.
 */
export type FileChange =
  | { kind: "write"; path: string; bytes: Uint8Array; mtimeMs: number }
  | { kind: "make-directory"; path: string }
  | { kind: "move"; from: string; to: string }
  /** `recursive` only when a tree was: the store may hold files in a directory that is empty here. */
  | { kind: "remove"; path: string; recursive: boolean };

type StoredFile = { kind: "file"; bytes: Uint8Array; mtimeMs: number };
type StoredDirectory = { kind: "directory"; children: Map<string, Stored>; mtimeMs: number };
type Stored = StoredFile | StoredDirectory;

const encoder = new TextEncoder();
// Node keeps a byte order mark, and a decoder drops it unless told.
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

const REASONS = {
  ENOENT: "no such file or directory",
  EEXIST: "file already exists",
  ENOTDIR: "not a directory",
  EISDIR: "illegal operation on a directory",
  ENOTEMPTY: "directory not empty",
  EINVAL: "invalid argument",
};

/** An error as Node words it, whose `code` is what callers read. */
class FileError extends Error {
  constructor(readonly code: keyof typeof REASONS, readonly syscall: string, readonly path: string) {
    super(`${code}: ${REASONS[code]}, ${syscall} '${path}'`);
  }
}

/**
 * A project held in memory, for a browser, where the store it came from (a
 * folder's handle, the browser's own storage) only answers later. It is
 * filled with {@link load}, and every change made to it afterwards is kept
 * in order until {@link takeChanges} hands the lot to that store.
 *
 * Paths are POSIX, and nothing is at a relative one: there is no working
 * directory. There are no links, so a path is canonical once its `.`
 * and `..` are gone, and no permissions.
 */
export class MemoryFiles implements ProjectFiles {
  private readonly root: StoredDirectory = { kind: "directory", children: new Map(), mtimeMs: 0 };
  private changes: FileChange[] = [];
  private changed: (() => void) | null = null;
  private clock = 0;

  /**
   * Puts a file in as its store holds it, its directories made and its time
   * the store's own. No change is recorded: the store has it already.
   */
  load(path: string, content: string | Uint8Array, mtimeMs: number = Date.now()): void {
    const { directory, name } = this.parentOf(path, "open", { makeMissing: true });
    directory.children.set(name, { kind: "file", bytes: MemoryFiles.copied(content), mtimeMs });
    this.clock = Math.max(this.clock, mtimeMs);
  }

  /** Puts a directory in, as {@link load} does a file: only an empty one needs it. */
  loadDirectory(path: string): void {
    this.parentOf(`${path}/.keep`, "mkdir", { makeMissing: true });
  }

  /** Takes out whatever is at `path`, which its store no longer holds; nothing there is fine. As with {@link load}, no change is recorded. */
  unload(path: string): void {
    if (this.find(path) !== null) {
      this.detach(path, "rm");
    }
  }

  /**
   * Calls `listener` each time a change was recorded, before the call that
   * made it returns: one that takes the changes there and then finds the
   * files as that one change left them. There is one at a time, the store
   * behind these files. Returns what stops it.
   */
  onChange(listener: () => void): () => void {
    this.changed = listener;
    return () => {
      if (this.changed === listener) {
        this.changed = null;
      }
    };
  }

  /** The changes since the last call, in the order they were made. Their bytes are the files' own: not to be changed. */
  takeChanges(): FileChange[] {
    const taken = this.changes;
    this.changes = [];
    return taken;
  }

  /**
   * Makes a change that was made to another of these, the file's time
   * included, so the two stay alike. It is recorded as any change is. What
   * is there already is no error, and what is gone already neither, but the
   * file or directory a `move` starts from has to be there.
   */
  replay(change: FileChange): void {
    switch (change.kind) {
      case "write": {
        const { path, bytes, mtimeMs } = change;
        this.makeDirectory(path.slice(0, path.lastIndexOf("/")));
        const { directory, name } = this.parentOf(path, "open");
        this.put(directory, name, path, MemoryFiles.copied(bytes), mtimeMs);
        break;
      }
      case "make-directory":
        this.makeDirectory(change.path);
        break;
      case "move":
        this.makeDirectory(change.to.slice(0, change.to.lastIndexOf("/")));
        this.move(change.from, change.to);
        break;
      case "remove":
        this.replayRemoval(change.path, change.recursive);
        break;
    }
  }

  /** A directory that was empty there but is not here stays: it holds what the other never had. */
  private replayRemoval(path: string, recursive: boolean): void {
    if (recursive) {
      this.removeTree(path);
    } else if (this.stat(path)?.kind === "file") {
      this.removeFile(path);
    } else if (this.exists(path) && this.list(path).length === 0) {
      this.removeEmptyDirectory(path);
    }
  }

  exists(path: string): boolean {
    return this.find(path) !== null;
  }

  stat(path: string): FileStat | null {
    const found = this.find(path);
    return found && { kind: found.kind, size: found.kind === "file" ? found.bytes.length : 0, mtimeMs: found.mtimeMs };
  }

  permits(path: string): boolean {
    return this.exists(path);
  }

  readText(path: string): string {
    return decoder.decode(this.fileAt(path).bytes);
  }

  readBytes(path: string): Uint8Array {
    return this.fileAt(path).bytes.slice();
  }

  list(directory: string): FileEntry[] {
    const found = this.at(directory, "scandir");
    if (found.kind !== "directory") {
      throw new FileError("ENOTDIR", "scandir", directory);
    }
    return [...found.children].map(([name, child]) => ({ name, kind: child.kind }));
  }

  canonical(path: string): string {
    this.at(path, "realpath");
    return MemoryFiles.joined(MemoryFiles.segments(path));
  }

  sameFile(a: string, b: string): boolean {
    const found = this.find(a);
    return found !== null && found === this.find(b);
  }

  write(path: string, content: string | Uint8Array, options?: WriteOptions): void {
    const { directory, name } = this.parentOf(path, "open");
    const existing = directory.children.get(name);
    if (existing && options?.exclusive) {
      throw new FileError("EEXIST", "open", path);
    }
    if (existing?.kind === "directory") {
      throw new FileError("EISDIR", "open", path);
    }
    this.put(directory, name, path, MemoryFiles.copied(content));
  }

  append(path: string, content: string | Uint8Array): void {
    const before = this.exists(path) ? this.fileAt(path).bytes : new Uint8Array();
    const added = typeof content === "string" ? encoder.encode(content) : content;
    const bytes = new Uint8Array(before.length + added.length);
    bytes.set(before);
    bytes.set(added, before.length);
    // A file that arrives in pieces is one change: each record holds it whole.
    const last = this.changes.at(-1);
    if (last?.kind === "write" && last.path === this.spelled(path)) {
      this.changes.pop();
    }
    this.write(path, bytes);
  }

  makeDirectory(path: string): void {
    if (!path.startsWith("/")) {
      throw new FileError("ENOENT", "mkdir", path);
    }
    const segments = MemoryFiles.segments(path);
    let directory = this.root;
    segments.forEach((name, i) => {
      const child = directory.children.get(name);
      if (child?.kind === "file") {
        throw new FileError(i === segments.length - 1 ? "EEXIST" : "ENOTDIR", "mkdir", path);
      }
      directory = child ?? this.addDirectory(directory, name, MemoryFiles.joined(segments.slice(0, i + 1)));
    });
  }

  move(from: string, to: string): void {
    const source = this.at(from, "rename");
    const target = this.parentOf(to, "rename");
    const existing = target.directory.children.get(target.name);
    if (existing === source) {
      return;
    }
    this.refuseInside(from, to, "rename");
    if (existing) {
      if (source.kind === "file" && existing.kind === "directory") {
        throw new FileError("EISDIR", "rename", from);
      }
      if (source.kind === "directory" && existing.kind === "file") {
        throw new FileError("ENOTDIR", "rename", from);
      }
      if (existing.kind === "directory" && existing.children.size > 0) {
        throw new FileError("ENOTEMPTY", "rename", from);
      }
    }
    this.detach(from, "rename");
    target.directory.children.set(target.name, source);
    target.directory.mtimeMs = this.tick();
    this.record({ kind: "move", from: this.spelled(from), to: this.spelled(to) });
  }

  copyTree(from: string, to: string): void {
    const source = this.at(from, "cp");
    if (source.kind !== "directory") {
      throw new FileError("ENOTDIR", "cp", from);
    }
    this.refuseInside(from, to, "cp");
    this.copyInto(source, this.spelled(to));
  }

  makeReadOnly(path: string): void {
    this.at(path, "chmod");
  }

  removeFile(path: string): void {
    if (this.at(path, "unlink").kind === "directory") {
      throw new FileError("EISDIR", "unlink", path);
    }
    this.detach(path, "unlink");
    this.record({ kind: "remove", path: this.spelled(path), recursive: false });
  }

  removeEmptyDirectory(path: string): void {
    const found = this.at(path, "rmdir");
    if (found.kind !== "directory") {
      throw new FileError("ENOTDIR", "rmdir", path);
    }
    if (found.children.size > 0) {
      throw new FileError("ENOTEMPTY", "rmdir", path);
    }
    this.detach(path, "rmdir");
    this.record({ kind: "remove", path: this.spelled(path), recursive: false });
  }

  removeTree(path: string): void {
    if (this.find(path) === null) {
      return;
    }
    this.detach(path, "rm");
    this.record({ kind: "remove", path: this.spelled(path), recursive: true });
  }

  async readTextLater(path: string): Promise<string> {
    return this.readText(path);
  }

  async readBytesLater(path: string, options?: { maxBytes?: number }): Promise<Uint8Array> {
    const { length } = this.fileAt(path).bytes;
    if (length > (options?.maxBytes ?? Infinity)) {
      throw new FileTooLargeError(path, length);
    }
    return this.readBytes(path);
  }

  async listLater(directory: string): Promise<FileEntry[]> {
    return this.list(directory);
  }

  private find(path: string): Stored | null {
    if (!path.startsWith("/")) {
      return null;
    }
    let at: Stored | undefined = this.root;
    for (const name of MemoryFiles.segments(path)) {
      at = at?.kind === "directory" ? at.children.get(name) : undefined;
    }
    return at ?? null;
  }

  private at(path: string, syscall: string): Stored {
    if (!path.startsWith("/")) {
      throw new FileError("ENOENT", syscall, path);
    }
    let at: Stored = this.root;
    for (const name of MemoryFiles.segments(path)) {
      if (at.kind !== "directory") {
        throw new FileError("ENOTDIR", syscall, path);
      }
      const child = at.children.get(name);
      if (!child) {
        throw new FileError("ENOENT", syscall, path);
      }
      at = child;
    }
    return at;
  }

  private fileAt(path: string): StoredFile {
    const found = this.at(path, "open");
    if (found.kind !== "file") {
      throw new FileError("EISDIR", "read", path);
    }
    return found;
  }

  /** The directory `path` goes in and its name there. A missing directory is `ENOENT`, unless it is to be made, unrecorded. */
  private parentOf(path: string, syscall: string, options?: { makeMissing: boolean }): { directory: StoredDirectory; name: string } {
    if (!path.startsWith("/")) {
      throw new FileError("ENOENT", syscall, path);
    }
    const segments = MemoryFiles.segments(path);
    const name = segments.pop();
    if (name === undefined) {
      throw new FileError("EISDIR", syscall, path);
    }
    let directory = this.root;
    for (const segment of segments) {
      let child = directory.children.get(segment);
      if (!child) {
        if (!options?.makeMissing) {
          throw new FileError("ENOENT", syscall, path);
        }
        child = { kind: "directory", children: new Map(), mtimeMs: this.clock };
        directory.children.set(segment, child);
      }
      if (child.kind !== "directory") {
        throw new FileError("ENOTDIR", syscall, path);
      }
      directory = child;
    }
    return { directory, name };
  }

  private put(directory: StoredDirectory, name: string, path: string, bytes: Uint8Array, mtimeMs: number = this.tick()): void {
    this.clock = Math.max(this.clock, mtimeMs);
    if (!directory.children.has(name)) {
      directory.mtimeMs = mtimeMs;
    }
    directory.children.set(name, { kind: "file", bytes, mtimeMs });
    this.record({ kind: "write", path: this.spelled(path), bytes, mtimeMs });
  }

  private addDirectory(parent: StoredDirectory, name: string, path: string): StoredDirectory {
    const mtimeMs = this.tick();
    const made: StoredDirectory = { kind: "directory", children: new Map(), mtimeMs };
    parent.children.set(name, made);
    parent.mtimeMs = mtimeMs;
    this.record({ kind: "make-directory", path });
    return made;
  }

  private copyInto(source: StoredDirectory, to: string): void {
    this.makeDirectory(to);
    const directory = this.at(to, "cp") as StoredDirectory;
    for (const [name, child] of source.children) {
      const path = `${to}/${name}`;
      if (child.kind === "directory") {
        this.copyInto(child, path);
      } else if (directory.children.get(name)?.kind === "directory") {
        throw new FileError("EISDIR", "cp", path);
      } else {
        this.put(directory, name, path, child.bytes);
      }
    }
  }

  private detach(path: string, syscall: string): void {
    const { directory, name } = this.parentOf(path, syscall);
    directory.children.delete(name);
    directory.mtimeMs = this.tick();
  }

  private refuseInside(from: string, to: string, syscall: string): void {
    if (`${this.spelled(to)}/`.startsWith(`${this.spelled(from)}/`)) {
      throw new FileError("EINVAL", syscall, from);
    }
  }

  private record(change: FileChange): void {
    this.changes.push(change);
    this.changed?.();
  }

  /** Now, but always later than the last: a file is known to have changed by its time alone. */
  private tick(): number {
    this.clock = Math.max(Date.now(), this.clock + 1);
    return this.clock;
  }

  private spelled(path: string): string {
    return MemoryFiles.joined(MemoryFiles.segments(path));
  }

  private static segments(path: string): string[] {
    const out: string[] = [];
    for (const segment of path.split("/")) {
      if (segment === "..") {
        out.pop();
      } else if (segment !== "" && segment !== ".") {
        out.push(segment);
      }
    }
    return out;
  }

  private static joined(segments: string[]): string {
    return `/${segments.join("/")}`;
  }

  /** The caller's bytes stay the caller's, to change or to hand to another worker. */
  private static copied(content: string | Uint8Array): Uint8Array {
    return typeof content === "string" ? encoder.encode(content) : new Uint8Array(content);
  }
}
