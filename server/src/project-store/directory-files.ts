import { StorePath } from './store-path.ts';

/** What tells one state of a file from the next, without reading it. */
export interface FileStamp {
  size: number;
  /** Whole milliseconds: a browser says no more. */
  mtimeMs: number;
}

export interface StoredFile {
  bytes: Uint8Array;
  stamp: FileStamp;
}

export interface DirectoryListing<T> {
  files: Map<string, T>;
  directories: Set<string>;
  /** What could not be read, and why. */
  unreadable: Map<string, string>;
  /** Files an interrupted write or rename left. */
  leftovers: Map<string, FileStamp>;
  /** Directories an interrupted rename left. */
  leftoverDirectories: Set<string>;
}

/** Refuses a write or a removal: the file is not the one the store last saw. */
export class FileConflictError extends Error {
  /** @param theirs What is there now, null when nothing is. */
  constructor(readonly path: string, readonly theirs: StoredFile | null) {
    super(theirs === null ? `${path} was deleted by another program.` : `${path} was changed by another program.`);
    this.name = 'FileConflictError';
  }
}

/** Refuses a folder that would not fit in memory, before any file is read. */
export class ProjectTooLargeError extends Error {
  constructor(readonly files: number, readonly bytes: number) {
    super(`This folder holds ${files} files of ${Math.round(bytes / (1024 * 1024))} MB, too much for a project opened in a browser.`);
    this.name = 'ProjectTooLargeError';
  }
}

export interface TreeLimits {
  maxFiles: number;
  maxBytes: number;
}

/** More at once is no faster: every browser hands these to one process. */
const READS_AT_ONCE = 16;
/** A file replaced between opening and reading it fails, and the next try reads the new one. */
const READ_ATTEMPTS = 3;
/** A younger swap file may be another browser's, still writing. */
const SWAP_AGE_MS = 60_000;

/** How often a project is looked at for a moment at which no other tab changes it, and how long apart. */
const STEADY_ATTEMPTS = 25;
const STEADY_WAIT_MS = 200;

/** Never the stamp of a file, so the next look at the disk finds a difference. */
const UNKNOWN_TIME = -1;

/**
 * The files below a `FileSystemDirectoryHandle`, a folder the user picked or
 * a directory of the browser's own storage, by their paths in it. Each call
 * looks its path up from the top, so nothing it holds goes stale.
 *
 * Whoever calls it keeps the calls on one path apart: a browser refuses, or
 * mixes up, two writes to one file.
 */
export class DirectoryFiles {
  constructor(readonly root: FileSystemDirectoryHandle) {}

  static sameStamp(a: FileStamp | null, b: FileStamp | null): boolean {
    return a === b || (a !== null && b !== null && a.size === b.size && a.mtimeMs === b.mtimeMs);
  }

  static sameBytes(a: Uint8Array, b: Uint8Array): boolean {
    return a.length === b.length && a.every((byte, i) => byte === b[i]);
  }

  /**
   * Every file with its bytes, once what an earlier tab left unfinished is
   * cleared up. Throws {@link ProjectTooLargeError} before it reads one when
   * they exceed `limits`.
   */
  async readTree(limits: TreeLimits): Promise<DirectoryListing<StoredFile>> {
    let listing = await this.list();
    if (await this.recover(listing)) {
      const { unreadable } = listing;
      listing = await this.list();
      unreadable.forEach((reason, path) => listing.unreadable.set(path, reason));
    }
    return this.readListed(listing, limits);
  }

  /**
   * As {@link readTree}, while another tab may be writing: the files as they
   * all were at one moment. Nothing is cleared up, since what looks
   * unfinished is that tab's. Throws when it is never done.
   */
  async readSteadyTree(limits: TreeLimits): Promise<DirectoryListing<StoredFile>> {
    for (let attempt = 1; attempt <= STEADY_ATTEMPTS; attempt++) {
      const tree = await this.readListed(await this.list(), limits);
      const now = await this.list();
      const isSame = now.files.size === tree.files.size && [...now.files].every(([path, stamp]) => DirectoryFiles.sameStamp(stamp, tree.files.get(path)?.stamp ?? null));
      if (isSame && ![...now.leftovers.keys()].some((path) => StorePath.isAside(path))) {
        return tree;
      }
      await new Promise((resolve) => setTimeout(resolve, STEADY_WAIT_MS));
    }
    throw new Error('Its files are being changed all the time.');
  }

  private async readListed(listing: DirectoryListing<FileStamp>, limits: TreeLimits): Promise<DirectoryListing<StoredFile>> {
    const bytes = [...listing.files.values()].reduce((sum, { size }) => sum + size, 0);
    if (listing.files.size > limits.maxFiles || bytes > limits.maxBytes) {
      throw new ProjectTooLargeError(listing.files.size, bytes);
    }
    const files = new Map<string, StoredFile>();
    await DirectoryFiles.eachAtOnce(listing.files.keys(), async (path) => {
      try {
        const file = await this.read(path);
        if (file !== null) {
          files.set(path, file);
        }
      } catch (error) {
        DirectoryFiles.noteUnreadable(listing.unreadable, path, error);
      }
    });
    return { ...listing, files };
  }

  /** Whether the directory can still be listed. Throws when the browser no longer allows it. */
  async isThere(): Promise<boolean> {
    try {
      await this.root.keys().next();
      return true;
    } catch (error) {
      DirectoryFiles.nullIfMissing(error);
      return false;
    }
  }

  /** Every file with its stamp. */
  async list(): Promise<DirectoryListing<FileStamp>> {
    const found: [string, FileSystemFileHandle][] = [];
    const listing: DirectoryListing<FileStamp> = { files: new Map(), directories: new Set(), unreadable: new Map(), leftovers: new Map(), leftoverDirectories: new Set() };
    const collect = async (directory: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
      const below: Promise<void>[] = [];
      try {
        for await (const [name, handle] of directory.entries()) {
          const path = prefix + name;
          if (StorePath.isSkipped(path)) {
            continue;
          }
          if (handle.kind === 'file') {
            found.push([path, handle as FileSystemFileHandle]);
            continue;
          }
          (StorePath.isLeftover(path) ? listing.leftoverDirectories : listing.directories).add(path);
          below.push(collect(handle as FileSystemDirectoryHandle, `${path}/`));
        }
      } catch (error) {
        // The project's own folder has to answer; one in it may have just gone.
        if (prefix === '') {
          throw error;
        }
        DirectoryFiles.noteUnreadable(listing.unreadable, prefix.slice(0, -1), error);
      } finally {
        await Promise.all(below);
      }
    };
    await collect(this.root, '');
    await DirectoryFiles.eachAtOnce(found, async ([path, handle]) => {
      try {
        const stamp = await DirectoryFiles.stampOf(await handle.getFile());
        (StorePath.isLeftover(path) ? listing.leftovers : listing.files).set(path, stamp);
      } catch (error) {
        DirectoryFiles.noteUnreadable(listing.unreadable, path, error);
      }
    });
    return listing;
  }

  /** The stamp of the file, or null when there is none. */
  async stat(path: string): Promise<FileStamp | null> {
    const handle = await this.find(path);
    try {
      return handle && await DirectoryFiles.stampOf(await handle.getFile());
    } catch (error) {
      return DirectoryFiles.nullIfMissing(error) ?? this.missing();
    }
  }

  /** The file, or null when there is none. */
  async read(path: string): Promise<StoredFile | null> {
    for (let attempt = 1; ; attempt++) {
      try {
        const handle = await this.find(path);
        if (handle === null) {
          return null;
        }
        const file = await handle.getFile();
        return { stamp: await DirectoryFiles.stampOf(file), bytes: new Uint8Array(await file.arrayBuffer()) };
      } catch (error) {
        if (attempt === READ_ATTEMPTS) {
          throw error;
        }
      }
    }
  }

  async hasDirectory(path: string): Promise<boolean> {
    return (await this.directory(StorePath.segments(path), { create: false }) ?? await this.missing()) !== null;
  }

  /**
   * Replaces the file in one step, or makes it and the directories it needs,
   * and answers its new stamp. A tab that ends meanwhile leaves the old
   * content; of a new file it may leave an empty one.
   *
   * @param seen The file as it was last seen, null for one that is to be new. When something else is there, with other content, this throws
   *   {@link FileConflictError} and leaves it.
   */
  async write(path: string, bytes: Uint8Array, seen: FileStamp | null): Promise<FileStamp> {
    const segments = StorePath.segments(path);
    const name = segments.pop();
    const parent = await this.directory(segments, { create: seen === null });
    const existing = parent && await DirectoryFiles.fileIn(parent, name);
    if ((existing === null) !== (seen === null)) {
      return this.agreeOrRefuse(path, bytes);
    }
    const handle = existing ?? await parent.getFileHandle(name, { create: true });
    try {
      const stream = await handle.createWritable();
      try {
        await stream.write(bytes as Uint8Array<ArrayBuffer>);
        // Asked as late as can be: what is edited from here until the stream has closed is replaced unseen.
        const now = await this.stat(path);
        if (existing === null ? now !== null && now.size > 0 : !DirectoryFiles.sameStamp(now, seen)) {
          await stream.abort().catch(() => {});
          return await this.agreeOrRefuse(path, bytes);
        }
        await stream.close();
      } catch (error) {
        await stream.abort().catch(() => {});
        throw error;
      }
    } catch (error) {
      if (existing === null) {
        await this.removeIfEmpty(parent, name);
      }
      throw error;
    }
    const written = await this.stat(path).catch((): null => null);
    // Another program was at the file since: its stamp is not this write's.
    return written?.size === bytes.length ? written : { size: bytes.length, mtimeMs: UNKNOWN_TIME };
  }

  /** Removes the file; one that is gone is fine. Throws {@link FileConflictError} for one that is not as it was `seen`. */
  async remove(path: string, seen: FileStamp): Promise<void> {
    const now = await this.stat(path);
    if (now === null) {
      return;
    }
    if (!DirectoryFiles.sameStamp(now, seen)) {
      throw new FileConflictError(path, await this.read(path));
    }
    const segments = StorePath.segments(path);
    const name = segments.pop();
    try {
      await (await this.directory(segments, { create: false }))?.removeEntry(name);
    } catch (error) {
      DirectoryFiles.nullIfMissing(error);
    }
  }

  async makeDirectory(path: string): Promise<void> {
    await this.directory(StorePath.segments(path), { create: true });
  }

  /**
   * Removes a directory that holds nothing, and answers whether it is gone.
   * It is never told to take what is inside along: a browser leaves some
   * files out of its listings (links, `~name`, `*.lnk`) and would delete
   * them with it, unseen.
   */
  async removeDirectory(path: string): Promise<boolean> {
    const segments = StorePath.segments(path);
    const name = segments.pop();
    try {
      await (await this.directory(segments, { create: false }))?.removeEntry(name);
      return true;
    } catch (error) {
      if ((error as DOMException).name === 'InvalidModificationError') {
        return false;
      }
      DirectoryFiles.nullIfMissing(error);
      return true;
    }
  }

  /**
   * Clears up after a tab or a browser that ended in the middle of a write
   * or a rename: swap files go, and a file that was set aside to change the
   * case of its name gets that name. Answers whether the project's files
   * changed. What cannot be settled stays, for a later start or, in
   * `unreadable`, for the user.
   */
  private async recover(listing: DirectoryListing<unknown>): Promise<boolean> {
    let changed = false;
    for (const [path, stamp] of listing.leftovers) {
      const swapped = StorePath.swappedFor(StorePath.nameOf(path));
      if (swapped !== null) {
        await this.sweepSwap(path, stamp, swapped).catch(() => {});
        continue;
      }
      const target = path.split('/').map((name) => (name.endsWith(StorePath.ASIDE) ? name.slice(0, -StorePath.ASIDE.length) : name)).join('/');
      try {
        if (await this.restore(path, stamp, target, listing.files.keys())) {
          changed = true;
        } else {
          listing.unreadable.set(path, `A rename to ${target} was interrupted, and ${target} has other content now.`);
        }
      } catch (error) {
        listing.unreadable.set(path, (error as Error).message);
      }
    }
    for (const path of StorePath.outermostFirst(listing.leftoverDirectories).reverse()) {
      await this.removeDirectory(path).catch(() => {});
    }
    return changed;
  }

  private async sweepSwap(path: string, stamp: FileStamp, swapped: string): Promise<void> {
    const parent = StorePath.parentOf(path);
    const target = parent === '' ? swapped : `${parent}/${swapped}`;
    // Only this store sets files aside. Another swap file may be in use, and beside no file of its name it is no browser's.
    if (StorePath.isLeftover(target) || (Date.now() - stamp.mtimeMs > SWAP_AGE_MS && await this.stat(target) !== null)) {
      await this.remove(path, stamp);
    }
  }

  /** @param known The project's files, among them the one set aside when it is still there under its old name. */
  private async restore(path: string, stamp: FileStamp, target: string, known: Iterable<string>): Promise<boolean> {
    const aside = await this.read(path);
    const there: StoredFile[] = [];
    for (const name of new Set([target, ...[...known].filter((other) => StorePath.mayBeOne(other, target))])) {
      there.push(...[await this.read(name)].filter((file) => file !== null));
    }
    // An empty one is what a tab leaves that ended as it was made.
    const isSpare = there.some(({ bytes }) => DirectoryFiles.sameBytes(bytes, aside.bytes)) || (there.length > 0 && aside.bytes.length === 0);
    if (!isSpare) {
      if (there.some(({ bytes }) => bytes.length > 0)) {
        return false;
      }
      await this.write(target, aside.bytes, await this.stat(target));
    }
    await this.remove(path, stamp);
    return true;
  }

  /** Another program made `bytes` of the file too, or it is a conflict. */
  private async agreeOrRefuse(path: string, bytes: Uint8Array): Promise<FileStamp> {
    const theirs = await this.read(path);
    if (theirs !== null && DirectoryFiles.sameBytes(theirs.bytes, bytes)) {
      return theirs.stamp;
    }
    throw new FileConflictError(path, theirs);
  }

  /** Takes back a file that was made for a write that then failed. */
  private async removeIfEmpty(parent: FileSystemDirectoryHandle, name: string): Promise<void> {
    try {
      const handle = await DirectoryFiles.fileIn(parent, name);
      if (handle !== null && (await handle.getFile()).size === 0) {
        await parent.removeEntry(name);
      }
    } catch {
      // An empty file is all that is left behind.
    }
  }

  private async directory(segments: string[], options: { create: boolean }): Promise<FileSystemDirectoryHandle | null> {
    let directory = this.root;
    try {
      for (const segment of segments) {
        directory = await directory.getDirectoryHandle(segment, options);
      }
      return directory;
    } catch (error) {
      // With `create` nothing is missing but the project's own folder.
      if (options.create) {
        throw error;
      }
      return DirectoryFiles.nullIfMissing(error);
    }
  }

  private async find(path: string): Promise<FileSystemFileHandle | null> {
    const segments = StorePath.segments(path);
    const name = segments.pop();
    const parent = await this.directory(segments, { create: false });
    return (parent && await DirectoryFiles.fileIn(parent, name)) ?? this.missing();
  }

  /** Null for what is not there, unless nothing is because the project's own folder has gone. That throws, or every file would pass for deleted. */
  private async missing(): Promise<null> {
    if (!await this.isThere()) {
      throw new DOMException('The folder is not there.', 'NotFoundError');
    }
    return null;
  }

  private static async fileIn(parent: FileSystemDirectoryHandle, name: string): Promise<FileSystemFileHandle | null> {
    try {
      return await parent.getFileHandle(name);
    } catch (error) {
      return DirectoryFiles.nullIfMissing(error);
    }
  }

  private static nullIfMissing(error: unknown): null {
    if (['NotFoundError', 'TypeMismatchError'].includes((error as DOMException).name)) {
      return null;
    }
    throw error;
  }

  /** What is gone since it was listed is not unreadable, and a lost permission concerns everything. */
  private static noteUnreadable(unreadable: Map<string, string>, path: string, error: unknown): void {
    if ((error as DOMException).name === 'NotAllowedError') {
      throw error;
    }
    try {
      DirectoryFiles.nullIfMissing(error);
    } catch {
      unreadable.set(path, (error as Error).message);
    }
  }

  private static async stampOf(file: File): Promise<FileStamp> {
    const { size } = file;
    const now = Date.now();
    const mtimeMs = file.lastModified;
    if (mtimeMs >= now) {
      // Of a file from 1 January 1970, as some build tools and archives make them, Chromium says that it is from this very moment, whenever it is asked.
      await new Promise((resolve) => setTimeout(resolve, 2));
      return { size, mtimeMs: file.lastModified === mtimeMs ? mtimeMs : 0 };
    }
    return { size, mtimeMs };
  }

  private static async eachAtOnce<T>(items: Iterable<T>, task: (item: T) => Promise<void>): Promise<void> {
    const waiting = items[Symbol.iterator]();
    const worker = async (): Promise<void> => {
      for (let next = waiting.next(); !next.done; next = waiting.next()) {
        await task(next.value);
      }
    };
    await Promise.all(Array.from({ length: READS_AT_ONCE }, worker));
  }
}
