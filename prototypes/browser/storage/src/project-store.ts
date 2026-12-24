import { PathQueue } from './path-queue.ts';
import { isSkippedName, pathSegments, pathsOverlap } from './paths.ts';

/** What the file system says about a file without reading it. */
export interface FileStamp {
  size: number;
  /** Milliseconds since the epoch, whole: `File.lastModified` has no finer part. */
  mtime: number;
}

export interface SnapshotFile extends FileStamp {
  bytes: Uint8Array;
}

export interface ProjectListing {
  files: Map<string, FileStamp>;
  directories: Set<string>;
  /** Entries that vanished or could not be read while the tree was walked. */
  unreadable: Map<string, string>;
}

export interface ProjectSnapshot extends ProjectListing {
  files: Map<string, SnapshotFile>;
}

export interface ProjectStoreOptions {
  /**
   * True for a folder other programs can write to. Turns on the check that a
   * file is still what the caller last saw before it is replaced or removed.
   */
  externalWriters: boolean;
}

export interface WriteOptions {
  /** The stamp the caller last saw, or null when it believes there is no file. Leave out to overwrite whatever is there. */
  expected?: FileStamp | null;
}

export class ProjectConflictError extends Error {
  readonly path: string;
  readonly expected: FileStamp | null;
  readonly actual: FileStamp | null;
  constructor(path: string, expected: FileStamp | null, actual: FileStamp | null) {
    super(`"${path}" changed on disk`);
    this.name = 'ProjectConflictError';
    this.path = path;
    this.expected = expected;
    this.actual = actual;
  }
}

export function sameStamp(a: FileStamp | null, b: FileStamp | null): boolean {
  return a === b || (a !== null && b !== null && a.size === b.size && a.mtime === b.mtime);
}

/** How many directory entries are opened at once. More does not help: every engine funnels these through one process. */
const READ_CONCURRENCY = 16;
/** A file can be replaced between opening and reading it; the second read then sees the new one. */
const READ_ATTEMPTS = 3;

/**
 * A project's files behind a `FileSystemDirectoryHandle`. The handle is either a
 * folder the user picked or a directory in the origin private file system; the
 * only difference this class knows is `externalWriters`.
 */
export class ProjectStore {
  readonly root: FileSystemDirectoryHandle;
  /**
   * The stamp each file had when this store last read or wrote it. The watcher
   * compares against it, which is how it tells its own writes from someone else's.
   */
  readonly seen = new Map<string, FileStamp>();
  private readonly externalWriters: boolean;
  private readonly queue = new PathQueue();

  constructor(root: FileSystemDirectoryHandle, options: ProjectStoreOptions) {
    this.root = root;
    this.externalWriters = options.externalWriters;
  }

  /** Every file with its bytes. */
  async snapshot(): Promise<ProjectSnapshot> {
    const files = new Map<string, SnapshotFile>();
    const rest = await this.walk(async (path, handle) => {
      const file = await readFile(handle);
      files.set(path, file);
      this.seen.set(path, stampOf(file));
    });
    return { files, ...rest };
  }

  /** Every file with its stamp only: what a reconcile compares. */
  async list(): Promise<ProjectListing> {
    const files = new Map<string, FileStamp>();
    const rest = await this.walk(async (path, handle) => {
      files.set(path, stampOfFile(await handle.getFile()));
    });
    return { files, ...rest };
  }

  /** The file's stamp, or null when there is no such file. Waits for writes to the path that are under way. */
  stat(path: string): Promise<FileStamp | null> {
    return this.queue.run([path], () => this.statNow(path));
  }

  read(path: string): Promise<SnapshotFile> {
    return this.queue.run([path], async () => {
      const handle = await this.findFile(path);
      if (!handle) {
        throw new DOMException(`No file "${path}"`, 'NotFoundError');
      }
      const file = await readFile(handle);
      this.seen.set(path, stampOf(file));
      return file;
    });
  }

  /**
   * Replaces the file in one step and returns its new stamp. The new content
   * appears whole or not at all, except that a file that did not exist yet is
   * visible as an empty one until the write ends.
   */
  write(path: string, data: Uint8Array | string, options: WriteOptions = {}): Promise<FileStamp> {
    return this.queue.run([path], () => this.replaceFile(path, data, options.expected));
  }

  mkdir(path: string): Promise<void> {
    const segments = pathSegments(path);
    return this.queue.run([path], async () => {
      await this.directory(segments, true);
    });
  }

  /** Removes a file, or a directory with everything in it. */
  remove(path: string, options: WriteOptions = {}): Promise<void> {
    return this.queue.run([path], async () => {
      await this.assertUnchanged(path, options.expected);
      await this.removeEntry(path);
    });
  }

  /**
   * Moves a file or a directory by writing the target and then removing the
   * source, so a failure leaves both rather than neither.
   */
  rename(from: string, to: string): Promise<void> {
    pathSegments(from);
    pathSegments(to);
    if (from === to) {
      return Promise.resolve();
    }
    if (pathsOverlap(from, to)) {
      return Promise.reject(new TypeError(`Cannot move "${from}" to "${to}"`));
    }
    return this.queue.run([from, to], async () => {
      // On a file system that ignores case, `Part.js` and `part.js` are one
      // file, and "write the new name, delete the old one" would delete it.
      if (from.toLowerCase() === to.toLowerCase()) {
        const aside = `${to}.renaming`;
        await this.move(from, aside);
        await this.move(aside, to);
      } else {
        await this.move(from, to);
      }
    });
  }

  private async move(from: string, to: string): Promise<void> {
    if ((await this.findFile(to)) || (await this.findDirectory(to))) {
      throw new DOMException(`"${to}" already exists`, 'InvalidModificationError');
    }
    const file = await this.findFile(from);
    if (file) {
      const source = await readFile(file);
      await this.replaceFile(to, source.bytes, null);
      await this.assertUnchanged(from, source);
      await this.removeEntry(from);
      return;
    }
    const directory = await this.findDirectory(from);
    if (!directory) {
      throw new DOMException(`No entry "${from}"`, 'NotFoundError');
    }
    await this.moveDirectory(directory, from, to);
  }

  /**
   * Moves what a handle can see and removes each directory only once it is
   * empty. Chromium leaves symbolic links and names it does not allow (`~a`,
   * `a.lnk`, a name with a colon) out of every listing, and a recursive removal
   * would delete them unseen. The last removal then fails and says so.
   */
  private async moveDirectory(source: FileSystemDirectoryHandle, from: string, to: string): Promise<void> {
    await this.directory(pathSegments(to), true);
    const children: Array<[string, FileSystemHandle]> = [];
    for await (const child of source.entries()) {
      children.push(child);
    }
    for (const [name, handle] of children) {
      if (handle.kind === 'directory') {
        await this.moveDirectory(handle as FileSystemDirectoryHandle, `${from}/${name}`, `${to}/${name}`);
      } else {
        const file = await readFile(handle as FileSystemFileHandle);
        await this.replaceFile(`${to}/${name}`, file.bytes, null);
        await this.assertUnchanged(`${from}/${name}`, file);
        await this.removeEntry(`${from}/${name}`);
      }
    }
    await this.removeEntry(from, { recursive: false });
  }

  private async replaceFile(path: string, data: Uint8Array | string, expected: FileStamp | null | undefined): Promise<FileStamp> {
    const segments = pathSegments(path);
    await this.assertUnchanged(path, expected);
    const parent = await this.directory(segments.slice(0, -1), true);
    const name = segments[segments.length - 1];
    const existing = await this.findFile(path);
    const handle = existing ?? (await parent.getFileHandle(name, { create: true }));
    try {
      await writeWhole(handle, data);
    } catch (error) {
      if (!existing) {
        await parent.removeEntry(name).catch(() => {});
      }
      throw error;
    }
    const stamp = stampOfFile(await handle.getFile());
    this.seen.set(path, stamp);
    return stamp;
  }

  private async removeEntry(path: string, { recursive = true } = {}): Promise<void> {
    const segments = pathSegments(path);
    const parent = await this.directory(segments.slice(0, -1), false);
    await parent.removeEntry(segments[segments.length - 1], { recursive });
    for (const seen of this.seen.keys()) {
      if (seen === path || seen.startsWith(`${path}/`)) {
        this.seen.delete(seen);
      }
    }
  }

  private async statNow(path: string): Promise<FileStamp | null> {
    const handle = await this.findFile(path);
    if (!handle) {
      return null;
    }
    try {
      return stampOfFile(await handle.getFile());
    } catch (error) {
      if (isMissing(error)) {
        return null;
      }
      throw error;
    }
  }

  private async assertUnchanged(path: string, expected: FileStamp | null | undefined): Promise<void> {
    if (!this.externalWriters || expected === undefined) {
      return;
    }
    const actual = await this.statNow(path);
    if (!sameStamp(expected, actual)) {
      throw new ProjectConflictError(path, expected, actual);
    }
  }

  private async directory(segments: string[], create: boolean): Promise<FileSystemDirectoryHandle> {
    let directory = this.root;
    for (const segment of segments) {
      directory = await directory.getDirectoryHandle(segment, { create });
    }
    return directory;
  }

  private async findDirectory(path: string): Promise<FileSystemDirectoryHandle | null> {
    try {
      return await this.directory(pathSegments(path), false);
    } catch (error) {
      if (isMissing(error)) {
        return null;
      }
      throw error;
    }
  }

  private async findFile(path: string): Promise<FileSystemFileHandle | null> {
    const segments = pathSegments(path);
    try {
      const parent = await this.directory(segments.slice(0, -1), false);
      return await parent.getFileHandle(segments[segments.length - 1]);
    } catch (error) {
      if (isMissing(error)) {
        return null;
      }
      throw error;
    }
  }

  private async walk(visit: (path: string, handle: FileSystemFileHandle) => Promise<void>): Promise<Omit<ProjectListing, 'files'>> {
    const directories = new Set<string>();
    const unreadable = new Map<string, string>();
    const found: Array<[string, FileSystemFileHandle]> = [];

    const collect = async (directory: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
      const children: Array<Promise<void>> = [];
      try {
        for await (const [name, handle] of directory.entries()) {
          if (isSkippedName(name)) {
            continue;
          }
          const path = prefix + name;
          if (handle.kind === 'directory') {
            directories.add(path);
            children.push(collect(handle as FileSystemDirectoryHandle, `${path}/`));
          } else {
            found.push([path, handle as FileSystemFileHandle]);
          }
        }
      } catch (error) {
        unreadable.set(prefix || '.', describe(error));
      }
      await Promise.all(children);
    };
    await collect(this.root, '');

    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < found.length) {
        const [path, handle] = found[next++];
        try {
          await visit(path, handle);
        } catch (error) {
          if (!isMissing(error)) {
            unreadable.set(path, describe(error));
          }
        }
      }
    };
    await Promise.all(Array.from({ length: READ_CONCURRENCY }, worker));
    return { directories, unreadable };
  }
}

function stampOf({ size, mtime }: FileStamp): FileStamp {
  return { size, mtime };
}

function stampOfFile(file: File): FileStamp {
  return { size: file.size, mtime: file.lastModified };
}

async function writeWhole(handle: FileSystemFileHandle, data: Uint8Array | string): Promise<void> {
  const stream = await handle.createWritable();
  try {
    await stream.write(data as FileSystemWriteChunkType);
    await stream.close();
  } catch (error) {
    await stream.abort().catch(() => {});
    throw error;
  }
}

async function readFile(handle: FileSystemFileHandle): Promise<SnapshotFile> {
  for (let attempt = 1; ; attempt++) {
    const file = await handle.getFile();
    try {
      return { ...stampOfFile(file), bytes: new Uint8Array(await file.arrayBuffer()) };
    } catch (error) {
      if (attempt === READ_ATTEMPTS) {
        throw error;
      }
    }
  }
}

function isMissing(error: unknown): boolean {
  const name = (error as DOMException | null)?.name;
  return name === 'NotFoundError' || name === 'TypeMismatchError';
}

function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
