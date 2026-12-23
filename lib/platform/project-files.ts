/** What a path holds. `link` is only ever answered for a link that was not followed. */
export type FileKind = "file" | "directory" | "link" | "other";

export interface FileStat {
  kind: FileKind;
  /** Bytes of a file; a directory's is whatever its store says. */
  size: number;
  mtimeMs: number;
}

export interface FileEntry {
  name: string;
  /** What the entry itself is: a link is a `link`, whatever it points at. */
  kind: FileKind;
}

/** How a file is written; the two never go together, since a file made only when it is new has nothing to protect. */
export type WriteOptions =
  /** Fails with `EEXIST` when anything is at the path already, so no file is ever replaced. */
  | { exclusive?: boolean; atomic?: never }
  /** The file holds the old content or the new, never part of either, and keeps its permissions. */
  | { atomic?: boolean; exclusive?: never };

/**
 * The files of a project, its packages and its caches, wherever they are
 * kept: a disk, or a browser's copy of the project in memory.
 *
 * Paths are absolute. It answers at once, because a model evaluates and a
 * module resolves synchronously; the three `…Later` reads are for walks over
 * a whole project, which must not hold up the engine on a slow disk. A
 * failure is an `Error` with the `code` Node gives it (`ENOENT`, `EEXIST`,
 * `ENOTDIR`, `EISDIR`, `ENOTEMPTY`): callers answer differently for a file
 * that is missing and one that is in the way.
 */
export interface ProjectFiles {
  /** Whether something is at `path`, links followed. Never throws. */
  exists(path: string): boolean;

  /**
   * What is at `path`, links followed unless `followLinks` is false; null
   * when nothing is (a dangling link included). Throws when it cannot be told.
   */
  stat(path: string, options?: { followLinks?: boolean }): FileStat | null;

  /** The file as UTF-8 text, a byte order mark kept. */
  readText(path: string): string;

  /** The file's bytes, the caller's own to change. */
  readBytes(path: string): Uint8Array;

  /** What is directly in `directory`, in no promised order. */
  list(directory: string): FileEntry[];

  /** `path` with every link in it resolved, in the system's own separators: one spelling per file. Throws when nothing is there. */
  canonical(path: string): string;

  /** Whether two paths name one file, as `Plate.js` and `plate.js` do where case is ignored. */
  sameFile(a: string, b: string): boolean;

  /** Writes the file, replacing one that is there. Its directory must exist. */
  write(path: string, content: string | Uint8Array, options?: WriteOptions): void;

  /** Makes the directory and its parents; one that is there already is fine. */
  makeDirectory(path: string): void;

  /**
   * Renames a file or a directory, in one step. A file at `to` is replaced,
   * and so is an empty directory by a directory; one that holds something is
   * `ENOTEMPTY`. `to`'s own directory must exist.
   */
  move(from: string, to: string): void;

  /** Copies a directory and everything in it to `to`, making the directories that needs. */
  copyTree(from: string, to: string): void;

  /** Keeps a file from being changed by mistake, where files carry permissions. */
  makeReadOnly(path: string): void;

  /** Removes one file (a link, not what it points at). */
  removeFile(path: string): void;

  /** Removes a directory that holds nothing, `ENOTEMPTY` otherwise. */
  removeEmptyDirectory(path: string): void;

  /** Removes whatever is at `path` and in it, read-only files included; nothing there is fine. */
  removeTree(path: string): void;

  readTextLater(path: string): Promise<string>;

  /** With `followLinks` false, a link put at the path since it was checked is refused rather than read. */
  readBytesLater(path: string, options?: { followLinks?: boolean }): Promise<Uint8Array>;

  listLater(directory: string): Promise<FileEntry[]>;
}
