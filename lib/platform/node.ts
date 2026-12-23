// The platform over Node. A viewer bundles this file with stand-ins for its
// imports that hold only part of each module, so they are default imports: a
// function a stand-in lacks fails when it is called, not when it is bundled.
import crypto from "crypto";
import fs from "fs";
import getSystemFonts from "get-system-fonts";
import { basename, dirname, join } from "path";
import { openSync } from "fontkit";
import type { Platform } from "./platform.js";
import type { FileEntry, FileKind, FileStat, ProjectFiles, WriteOptions } from "./project-files.js";

// get-system-fonts ships a CJS default export; nodenext types the default import
// as the module namespace, so cast it to its callable signature (the runtime
// default import is the function).
const listSystemFonts = getSystemFonts as unknown as () => Promise<string[]>;

export class NodeFiles implements ProjectFiles {
  exists(path: string): boolean {
    return fs.existsSync(path);
  }

  stat(path: string, options?: { followLinks?: boolean }): FileStat | null {
    const stats = options?.followLinks === false
      ? fs.lstatSync(path, { throwIfNoEntry: false })
      : fs.statSync(path, { throwIfNoEntry: false });
    return stats ? { kind: NodeFiles.kindOf(stats), size: stats.size, mtimeMs: stats.mtimeMs } : null;
  }

  readText(path: string): string {
    return fs.readFileSync(path, "utf8");
  }

  readBytes(path: string): Uint8Array {
    return fs.readFileSync(path);
  }

  list(directory: string): FileEntry[] {
    return fs.readdirSync(directory, { withFileTypes: true }).map(NodeFiles.entryOf);
  }

  canonical(path: string): string {
    return fs.realpathSync(path);
  }

  sameFile(a: string, b: string): boolean {
    const first = fs.statSync(a, { throwIfNoEntry: false });
    const second = fs.statSync(b, { throwIfNoEntry: false });
    // A file system without inodes answers 0 for every file.
    return !!first && !!second && first.dev === second.dev && first.ino === second.ino && first.ino !== 0;
  }

  write(path: string, content: string | Uint8Array, options?: WriteOptions): void {
    if (options?.atomic) {
      NodeFiles.replace(path, content);
      return;
    }
    fs.writeFileSync(path, content, { flag: options?.exclusive ? "wx" : "w" });
  }

  makeDirectory(path: string): void {
    fs.mkdirSync(path, { recursive: true });
  }

  move(from: string, to: string): void {
    fs.renameSync(from, to);
  }

  copyTree(from: string, to: string): void {
    fs.cpSync(from, to, { recursive: true });
  }

  makeReadOnly(path: string): void {
    fs.chmodSync(path, 0o444);
  }

  removeFile(path: string): void {
    fs.unlinkSync(path);
  }

  removeEmptyDirectory(path: string): void {
    fs.rmdirSync(path);
  }

  removeTree(path: string): void {
    NodeFiles.makeWritable(path);
    fs.rmSync(path, { recursive: true, force: true });
  }

  readTextLater(path: string): Promise<string> {
    return fs.promises.readFile(path, "utf8");
  }

  readBytesLater(path: string, options?: { followLinks?: boolean }): Promise<Uint8Array> {
    // Windows has no O_NOFOLLOW.
    const flag = options?.followLinks === false ? fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) : "r";
    return fs.promises.readFile(path, { flag });
  }

  async listLater(directory: string): Promise<FileEntry[]> {
    return (await fs.promises.readdir(directory, { withFileTypes: true })).map(NodeFiles.entryOf);
  }

  private static kindOf(entry: fs.Stats | fs.Dirent): FileKind {
    if (entry.isFile()) {
      return "file";
    }
    if (entry.isDirectory()) {
      return "directory";
    }
    return entry.isSymbolicLink() ? "link" : "other";
  }

  private static entryOf(entry: fs.Dirent): FileEntry {
    return { name: entry.name, kind: NodeFiles.kindOf(entry) };
  }

  /**
   * The bytes go to a sibling temp file first, and a rename swaps it into
   * place: a crash or a full disk mid-write leaves the original untouched
   * and, at worst, a stray temp file next to it.
   *
   * The temp file is a dotfile so the project watchers see an `other`-kind
   * blip at most, and it carries the pid so two servers on one project can't
   * collide.
   */
  private static replace(path: string, content: string | Uint8Array): void {
    const temp = join(dirname(path), `.${basename(path)}.${process.pid}.${Date.now().toString(36)}.tmp`);
    let mode: number | undefined;
    try {
      mode = fs.statSync(path).mode;
    } catch {
      // New file: the default mode is fine.
    }
    fs.writeFileSync(temp, content, { flag: "wx" });
    try {
      if (mode !== undefined) {
        fs.chmodSync(temp, mode);
      }
      fs.renameSync(temp, path);
    } catch (err) {
      try {
        fs.unlinkSync(temp);
      } catch {
        // The temp file is all that could be left behind; the original is intact.
      }
      throw err;
    }
  }

  /** Windows deletes no read-only file, and no system empties a read-only directory. */
  private static makeWritable(path: string): void {
    const stats = fs.lstatSync(path, { throwIfNoEntry: false });
    if (!stats || stats.isSymbolicLink()) {
      return;
    }
    if (stats.isDirectory()) {
      fs.chmodSync(path, 0o755);
      for (const name of fs.readdirSync(path)) {
        NodeFiles.makeWritable(join(path, name));
      }
    } else if ((stats.mode & 0o200) === 0) {
      fs.chmodSync(path, 0o644);
    }
  }
}

export const nodePlatform: Platform = {
  files: new NodeFiles(),
  fonts: {
    list: () => listSystemFonts(),
    // Never fontkit's 2nd argument, a postscript name: for a single
    // (non-collection) font it is taken as a *variation instance* name and
    // throws on non-variable fonts.
    open: (path) => openSync(path),
  },
  sha1: (content) => crypto.createHash("sha1").update(content).digest("hex"),
  sha256: (content) => crypto.createHash("sha256").update(content).digest(),
  // A bundle may stand in for Node's modules and still have no `process`.
  env: (name) => (typeof process === "undefined" ? undefined : process.env[name]),
};
