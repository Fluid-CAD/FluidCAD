import { PackageLayout } from '../packages/package-manifest.ts';
import { PackageRoots } from '../packages/package-roots.ts';
import { PackageScratch } from '../packages/package-scratch.ts';
import { PROJECT_CONFIG_FILENAME } from '../project-config.ts';

/**
 * How a project's store names a file: relative to the project, `/` between
 * the segments, already normalised (`packages/@acme/kit/1.0.0/index.js`).
 */
export class StorePath {
  /** What a file is called between the two halves of a rename that only changes its case. */
  static readonly ASIDE = '.fluidcad-renaming';

  /** Huge, and never edited in FluidCAD: neither read, nor watched, nor packed. */
  private static readonly SKIPPED_NAMES = new Set(['node_modules', '.git']);

  /** Where archives are extracted and removed packages step aside: of no use to a later start, which sweeps it. */
  private static readonly SCRATCH = `${PackageRoots.PROJECT_DIR}/${PackageScratch.DIR_NAME}`;

  /** `Part.js.crswap`, or `Part.js.1.crswap` when the first was taken: what Chromium writes a file to before it replaces it. */
  private static readonly SWAP = /^(.+?)(?:\.\d+)?\.crswap$/;

  /** The segments of `path`. Throws for one that is not a path within a project: it is never made into another that is. */
  static segments(path: string): string[] {
    const segments = path.split('/');
    if (/[\\\0]/.test(path) || segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
      throw new TypeError(`${JSON.stringify(path)} is not a path within a project.`);
    }
    return segments;
  }

  static parentOf(path: string): string {
    return path.slice(0, Math.max(0, path.lastIndexOf('/')));
  }

  /** Every directory `path` is in, the innermost first. */
  static parentsOf(path: string): string[] {
    const parents: string[] = [];
    for (let parent = StorePath.parentOf(path); parent !== ''; parent = StorePath.parentOf(parent)) {
      parents.push(parent);
    }
    return parents;
  }

  static nameOf(path: string): string {
    return path.slice(path.lastIndexOf('/') + 1);
  }

  /** Whether `path` is `directory` or something in it. */
  static isIn(directory: string, path: string): boolean {
    return path === directory || path.startsWith(`${directory}/`);
  }

  /** Whether the two are one entry, or one holds the other. */
  static overlap(a: string, b: string): boolean {
    return StorePath.isIn(a, b) || StorePath.isIn(b, a);
  }

  /** Whether a store takes no notice of what is at `path`. */
  static isSkipped(path: string): boolean {
    return StorePath.isScratch(path) || path.split('/').some((name) => StorePath.SKIPPED_NAMES.has(name));
  }

  /** Whether `path` is only ever kept in memory. */
  static isScratch(path: string): boolean {
    return StorePath.isIn(StorePath.SCRATCH, path);
  }

  /** Whether `path` is what an interrupted write or rename left, and no file of the project. */
  static isLeftover(path: string): boolean {
    return StorePath.isAside(path) || path.split('/').some((name) => StorePath.SWAP.test(name));
  }

  /** Whether `path` is between the two halves of a rename. */
  static isAside(path: string): boolean {
    return path.split('/').some((name) => name.endsWith(StorePath.ASIDE));
  }

  /** The name of the file the swap file `name` was to replace, or null when it is none. */
  static swappedFor(name: string): string | null {
    return StorePath.SWAP.exec(name)?.[1] ?? null;
  }

  /** Whether some file systems take the two for one file: Windows' and macOS' ignore case, and macOS' how an accent is spelled. */
  static mayBeOne(a: string, b: string): boolean {
    return StorePath.folded(a) === StorePath.folded(b);
  }

  static folded(path: string): string {
    return path.normalize('NFC').toLowerCase();
  }

  /**
   * In the order that leaves no half of a package looking like a whole one:
   * what marks it as installed comes last, and the project's own
   * `fluidcad.json` after everything.
   */
  static inWriteOrder(paths: Iterable<string>): string[] {
    const rank = (path: string) => (path === PROJECT_CONFIG_FILENAME ? 2 : StorePath.isPackageMark(path) ? 1 : 0);
    return [...paths].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
  }

  /** Whether a directory with this file in it may be an installed package (`PackageRoots`). */
  static isPackageMark(path: string): boolean {
    return StorePath.nameOf(path) === PackageLayout.MANIFEST;
  }

  /** Directories, each after the ones it is in. */
  static outermostFirst(paths: Iterable<string>): string[] {
    return [...paths].sort((a, b) => a.length - b.length);
  }
}
