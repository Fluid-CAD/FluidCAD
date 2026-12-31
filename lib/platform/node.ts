// The platform over Node. A viewer bundles this file with stand-ins for its
// imports that hold only part of each module, so they are default imports: a
// function a stand-in lacks fails when it is called, not when it is bundled.
import crypto from "crypto";
import fs from "fs";
import getSystemFonts from "get-system-fonts";
import { basename, dirname, join } from "path";
import { openSync } from "fontkit";
import type { Platform } from "./platform.js";
import { FileTooLargeError, type FileEntry, type FileKind, type FileStat, type ProjectFiles, type WriteOptions } from "./project-files.js";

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

  permits(path: string, access: "read" | "write"): boolean {
    try {
      fs.accessSync(path, access === "read" ? fs.constants.R_OK : fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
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
    // Named, though the default: Node writes text in one call only when told it is UTF-8.
    fs.writeFileSync(path, content, { encoding: "utf8", flag: options?.exclusive ? "wx" : "w" });
  }

  append(path: string, content: string | Uint8Array): void {
    fs.appendFileSync(path, content);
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

  async readBytesLater(path: string, options?: { followLinks?: boolean; maxBytes?: number }): Promise<Uint8Array> {
    // Windows has no O_NOFOLLOW.
    const flag = options?.followLinks === false ? fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) : "r";
    if (options?.maxBytes === undefined) {
      return fs.promises.readFile(path, { flag });
    }
    const handle = await fs.promises.open(path, flag);
    try {
      const stats = await handle.stat();
      if (stats.isFile() && stats.size > options.maxBytes) {
        throw new FileTooLargeError(path, stats.size);
      }
      if (!stats.isFile() && !stats.isDirectory()) {
        throw Object.assign(new Error(`EINVAL: not a file, read '${path}'`), { code: "EINVAL" });
      }
      // A directory fails here, with the code any read of one does.
      return await handle.readFile();
    } finally {
      await handle.close();
    }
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
    fs.writeFileSync(temp, content, { encoding: "utf8", flag: "wx" });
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

/**
 * The fonts FluidCAD ships: the Liberation families the browser build has
 * (`web/fonts/liberation`, with the licence that lets them be shipped), so
 * a text set in one — a drawing's, which is measured in Liberation Sans —
 * has the same letters and the same widths on every machine, in the
 * desktop app, the CLI and the browser, whatever is installed there.
 */
export class ShippedFonts {
  /** Where the fonts are, from the package's root. */
  static readonly FOLDER = "web/fonts/liberation";

  private static found: string | null | undefined;

  /**
   * The folder on this machine, or null where there is none (a bundle with
   * no disk under it). Looked for from this file upwards: it is two folders
   * below the package's root as source and three once built.
   */
  static directory(): string | null {
    if (ShippedFonts.found === undefined) {
      ShippedFonts.found = ShippedFonts.look();
    }
    return ShippedFonts.found;
  }

  /** The path of every shipped font file, in name order; none where the folder is not there. */
  static list(): string[] {
    const directory = ShippedFonts.directory();
    if (directory === null) {
      return [];
    }
    try {
      return fs.readdirSync(directory).filter((name) => name.toLowerCase().endsWith(".ttf")).sort().map((name) => join(directory, name));
    } catch {
      return [];
    }
  }

  private static look(): string | null {
    try {
      const url = new URL(import.meta.url);
      if (url.protocol !== "file:") {
        return null;
      }
      // A Windows path comes as `/C:/…`.
      let at = dirname(decodeURIComponent(url.pathname).replace(/^\/([A-Za-z]:)/, "$1"));
      for (let up = 0; up < 4; up++) {
        const candidate = join(at, ...ShippedFonts.FOLDER.split("/"));
        if (fs.existsSync(candidate)) {
          return candidate;
        }
        at = dirname(at);
      }
    } catch {
      // No disk, or no such module URL: nothing is shipped here.
    }
    return null;
  }
}

/**
 * The shipped fonts, then the machine's. The shipped ones come first so
 * that, of two files of one family, FluidCAD's is the one a text is set
 * in: the machine's may be another version of it, with other widths.
 */
async function listFonts(): Promise<string[]> {
  const shipped = ShippedFonts.list();
  try {
    return [...shipped, ...await listSystemFonts()];
  } catch (error) {
    if (shipped.length === 0) {
      throw error;
    }
    return shipped;
  }
}

export const nodePlatform: Platform = {
  files: new NodeFiles(),
  fonts: {
    origin: "system",
    list: listFonts,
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
