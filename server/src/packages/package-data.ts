import path from 'path';
import { platform, type FileEntry, type FileStat } from '../../../lib/dist/platform/index.js';
import { FluidcadHome } from '../fluidcad-home.ts';
import { normalizePath } from '../normalize-path.ts';
import { readProjectConfig } from '../project-config.ts';
import { realpathOfDeepestExisting } from '../files/project-paths.ts';
import { statOf } from '../files/stat-of.ts';
import { HtmlDocuments } from '../html-view/html-document.ts';
import { PackageContributions } from './package-contributions.ts';
import { PackageLayout } from './package-manifest.ts';
import { PackageName } from './package-name.ts';
import { PackageOffers } from './package-offers.ts';
import type { PackageResolver } from './resolver.ts';
import { WorkspaceCatalog } from './workspace-catalog.ts';

/** Which of a package's two folders: the project's, or the person's. */
export type PackageDataScope = 'project' | 'user';

export const PACKAGE_DATA_SCOPES: readonly PackageDataScope[] = ['project', 'user'];

/** One entry of a folder's listing. */
export type PackageDataEntry = {
  /** From the package's folder, forward slashes: what a read, a write or a removal takes. */
  path: string;
  /** Bytes; 0 for a folder. */
  size: number;
  mtimeMs: number;
  /** A folder, which a listing of its own opens. */
  dir: boolean;
};

/** A file of a package's folder, as a read or a write answers it. */
export type PackageDataFile = {
  /** From the package's folder, forward slashes. */
  path: string;
  size: number;
  mtimeMs: number;
  /** What the file is, by its extension (`application/json`, `image/png`): the type of a `data:` URL of it. */
  type: string;
};

/**
 * Why a request about a package's folder is refused:
 *
 * - `bad-request` (400): no package name, no scope, or a body that is not what the route takes;
 * - `bad-path` (400): a path the rules refuse ({@link PackageData.checkPath});
 * - `no-project` (409): the project scope, on a server with no project;
 * - `no-user-folder` (409): the user scope, on a host that keeps nothing for the user;
 * - `not-used` (403): a package the project does not use, or one that can't be used here;
 * - `outside` (403): a path, or the package's folder itself, that links lead outside;
 * - `not-found` (404), `not-a-file` (400), `not-a-folder` (400);
 * - `too-large` (413): a file over 8 MB; `full` (413): a folder over 64 MB or 2,000 files;
 * - `conflict` (409): a write onto a folder, or under a file.
 */
export type PackageDataErrorCode =
  | 'bad-request'
  | 'bad-path'
  | 'no-project'
  | 'no-user-folder'
  | 'not-used'
  | 'no-permission'
  | 'outside'
  | 'not-found'
  | 'not-a-file'
  | 'not-a-folder'
  | 'too-large'
  | 'full'
  | 'conflict';

/** A refusal of the package data store: a code, the status a route answers it with, and a sentence for the person. */
export class PackageDataError extends Error {
  readonly code: PackageDataErrorCode;
  readonly status: number;

  constructor(message: string, code: PackageDataErrorCode, status: number) {
    super(message);
    this.name = 'PackageDataError';
    this.code = code;
    this.status = status;
  }
}

/**
 * The files a package keeps of its own (workspace-improvements-plan 3.1, WP
 * D1): two folders per package, and a workspace reaches nothing else.
 *
 * | scope | folder | for |
 * |---|---|---|
 * | `project` | `<project>/data/@scope/name/` | what belongs to this project (saved quotes, nesting jobs): visible, committed with the project |
 * | `user` | `~/.fluidcad/data/@scope/name/` (`FluidcadHome`) | what belongs to the person (a price list, shop rates): shared by every project on the machine, or in a browser by every project of its profile |
 *
 * Only a package the project uses, whose workspaces declare the permission
 * `files`, has its folders lent ({@link assertUsed}). The open project's
 * own package uses the folders of its package block's name, the ones an
 * installed copy uses, so authoring and use share data.
 * `data/` is no folder of the package layout, so `fluidcad pack` never ships
 * it, and the project's `.gitignore` is left alone: the project folder is
 * committed with the project.
 *
 * A path is relative to the package's folder ({@link checkPath}): forward
 * slashes, no empty part and no part that starts with a dot (`..`, `.git`,
 * the temp file of a write), no character a file name can't hold on every
 * system the project travels to, at most 200 characters, and a file of a
 * type a data folder takes ({@link isDataFile}). A path that links lead out
 * of the package's folder is refused (`outside`), and so is a package's
 * folder that links lead out of the project (or out of the FluidCAD
 * folder): a link a cloned project carries never lends a workspace other
 * files.
 *
 * Limits: 8 MB a file, and 64 MB and 2,000 files a package's folder. A
 * write replaces its file atomically (a temp file renamed over it) and makes
 * the folders it needs; everything here is synchronous, so two writes never
 * interleave. A removal also removes the folders it leaves empty: folders
 * come and go with their files.
 */
export class PackageData {
  /** The folder the packages' folders are in, in the project and in the FluidCAD folder. */
  static readonly DIR = 'data';

  /** The largest file: 8 MB, as a workspace's document. */
  static readonly FILE_BYTES = 8 * 1024 * 1024;

  /** All of one package's folder in one scope: 64 MB. */
  static readonly SCOPE_BYTES = 64 * 1024 * 1024;

  /** The most files one package's folder in one scope holds. */
  static readonly SCOPE_FILES = 2000;

  /** The longest path, from the package's folder. */
  static readonly PATH_LENGTH = 200;

  /** The extensions a data file takes, for a sentence: what `ui/` ships less pages and scripts, then the plain data types. */
  static readonly FILE_TYPES = '.json, .csv, .txt, .md, .css, .svg, .png, .jpg, .jpeg, .gif, .webp, .avif, .woff, .woff2, .ttf, .otf';

  /** What `ui/` ships that is a page or runs ({@link PackageLayout.UI_FILE}): a data folder holds data. */
  private static readonly ACTIVE = /\.(?:html?|m?js)$/i;

  /** The types a data folder takes beyond what `ui/` ships. */
  private static readonly PLAIN = /\.(?:json|csv|txt|md)$/i;

  /** What a plain type is, where `HtmlDocuments` has no word for it. */
  private static readonly PLAIN_TYPES: Readonly<Record<string, string>> = Object.freeze({
    '.csv': 'text/csv',
    '.txt': 'text/plain',
    '.md': 'text/markdown',
  });

  /**
   * Characters a file name can't hold on every system a committed project
   * travels to: a backslash, `< > : " | ? *`, and the control characters.
   */
  private static readonly UNSAFE = /[\u0000-\u001f<>:"|?*\\]/;

  static isScope(value: unknown): value is PackageDataScope {
    return (PACKAGE_DATA_SCOPES as readonly unknown[]).includes(value);
  }

  /**
   * Whether `relPath` names a file of a type a data folder takes: one
   * `ui/` ships (`PackageLayout.UI_FILE`, the `ui-file` list), less pages
   * and scripts, plus `.json`, `.csv`, `.txt` and `.md`.
   */
  static isDataFile(relPath: string): boolean {
    return (PackageLayout.UI_FILE.test(relPath) && !PackageData.ACTIVE.test(relPath)) || PackageData.PLAIN.test(relPath);
  }

  /** Whether `relPath` is a file path {@link checkPath} takes. */
  static isDataPath(relPath: string): boolean {
    try {
      PackageData.checkPath(relPath);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * `relPath` as the path of a file in a package's folder, or a `bad-path`
   * refusal saying which rule it breaks. With `folder`, the path of a
   * folder instead: no type to check, and empty for the package's folder
   * itself.
   */
  static checkPath(relPath: unknown, options: { folder?: boolean } = {}): string {
    if (typeof relPath !== 'string' || (relPath === '' && !options.folder)) {
      throw PackageData.badPath('A path is required.');
    }
    if (relPath === '') {
      return relPath;
    }
    const shown = JSON.stringify(relPath.length > PackageData.PATH_LENGTH ? `${relPath.slice(0, 40)}…` : relPath);
    if (relPath.length > PackageData.PATH_LENGTH) {
      throw PackageData.badPath(`${shown} is longer than ${PackageData.PATH_LENGTH} characters.`);
    }
    if (PackageData.UNSAFE.test(relPath)) {
      throw PackageData.badPath(`${shown} holds a character a file name can't hold everywhere: a backslash, < > : " | ? * or a control character. Separate folders with forward slashes.`);
    }
    if (relPath.startsWith('/')) {
      throw PackageData.badPath(`${shown} is not relative to the package's folder.`);
    }
    const parts = relPath.split('/');
    if (parts.some((part) => part === '')) {
      throw PackageData.badPath(`${shown} has an empty part.`);
    }
    if (parts.some((part) => part.startsWith('.'))) {
      throw PackageData.badPath(`${shown} has a part that starts with a dot (such as ".." or ".git"), which a package's folder never holds.`);
    }
    if (!options.folder && !PackageData.isDataFile(relPath)) {
      throw PackageData.badPath(`${shown} is not a data file: a package's folder holds ${PackageData.FILE_TYPES} files only.`);
    }
    return relPath;
  }

  /**
   * The `data/` folder of `scope`: `<project>/data`, or `data` in the
   * FluidCAD folder; null for the project scope with no project, and for the
   * user scope where nothing is kept for the user.
   */
  static dataDir(scope: PackageDataScope, projectPath: string | null): string | null {
    if (scope === 'user') {
      const home = FluidcadHome.forPackageData();
      return home === null ? null : normalizePath(path.join(home, PackageData.DIR));
    }
    return projectPath ? normalizePath(path.join(path.resolve(projectPath), PackageData.DIR)) : null;
  }

  /**
   * The folder of package `packageName` in `scope`, absolute:
   * `<project>/data/@acme/nest`, or `~/.fluidcad/data/@acme/nest`. It need
   * not exist. Refused with no project for the project scope
   * (`no-project`), with no FluidCAD folder for the user's (`no-user-folder`),
   * and when links lead the folder outside the project, or
   * outside the FluidCAD folder (`outside`).
   */
  static root(scope: PackageDataScope, projectPath: string | null, packageName: string): string {
    if (!PackageName.isValid(packageName)) {
      throw new PackageDataError(`${JSON.stringify(packageName)} is not a package name: ${PackageName.RULE}.`, 'bad-request', 400);
    }
    if (scope === 'project' && !projectPath) {
      throw new PackageDataError('This server has no project open, so a package has no project folder.', 'no-project', 409);
    }
    const home = FluidcadHome.forPackageData();
    if (scope === 'user' && home === null) {
      throw new PackageDataError("There is no folder of yours here, so a package keeps its files in the project's.", 'no-user-folder', 409);
    }
    const base = scope === 'user' ? home! : path.resolve(projectPath!);
    const root = path.join(base, PackageData.DIR, ...packageName.split('/'));
    if (!PackageData.isStrictlyInside(realpathOfDeepestExisting(root), realpathOfDeepestExisting(base))) {
      const where = scope === 'user' ? 'your FluidCAD folder' : 'the project';
      throw new PackageDataError(`${packageName}'s folder ${PackageData.DIR}/${packageName}/ leads outside ${where}.`, 'outside', 403);
    }
    return normalizePath(root);
  }

  /**
   * Where `relPath` really is in the package's folder `root`: links
   * resolved, and for a file not there yet, through its deepest folder that
   * is. The path is checked first ({@link checkPath}); `folder` checks a
   * folder's. Refused (`outside`) when links lead it out of the folder.
   */
  static resolve(root: string, relPath: string, options: { folder?: boolean } = {}): string {
    const rel = PackageData.checkPath(relPath, options);
    const realRoot = realpathOfDeepestExisting(root);
    if (rel === '') {
      return realRoot;
    }
    const real = realpathOfDeepestExisting(path.join(root, ...rel.split('/')));
    if (!PackageData.isStrictlyInside(real, realRoot)) {
      throw new PackageDataError(`\`${rel}\` leads outside the package's folder.`, 'outside', 403);
    }
    return real;
  }

  /**
   * The files and folders directly in `dir` (the package's folder itself
   * by default), sorted by path. Only what the rules take is listed: no
   * dot-entry, no file of another type, nothing links lead outside. A
   * folder that does not exist lists empty.
   */
  static list(root: string, dir = ''): PackageDataEntry[] {
    const folder = PackageData.resolve(root, dir, { folder: true });
    let stat: FileStat;
    try {
      stat = statOf(folder);
    } catch {
      return [];
    }
    if (stat.kind !== 'directory') {
      throw new PackageDataError(`\`${dir}\` is a file, not a folder.`, 'not-a-folder', 400);
    }
    const out: PackageDataEntry[] = [];
    for (const entry of platform.files.list(folder)) {
      if (entry.name.startsWith('.')) {
        continue;
      }
      const found = PackageData.entryOf(root, dir === '' ? entry.name : `${dir}/${entry.name}`);
      if (found) {
        out.push(found);
      }
    }
    return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  /** The bytes of the file `relPath`, and what it is. */
  static read(root: string, relPath: string): { file: PackageDataFile; bytes: Uint8Array } {
    const real = PackageData.resolve(root, relPath);
    let stat: FileStat;
    try {
      stat = statOf(real);
    } catch {
      throw PackageData.notFound(relPath);
    }
    if (stat.kind !== 'file') {
      throw new PackageDataError(`\`${relPath}\` is a folder, not a file.`, 'not-a-file', 400);
    }
    if (stat.size > PackageData.FILE_BYTES) {
      throw PackageData.tooLarge(relPath, stat.size);
    }
    const bytes = platform.files.readBytes(real);
    return { file: PackageData.fileOf(relPath, bytes.length, stat.mtimeMs), bytes };
  }

  /**
   * Put `bytes` at `relPath`, replacing the file there atomically and
   * making the folders it needs. Refused over a limit: the file's own
   * (`too-large`), or the folder's once the write is counted (`full`).
   */
  static write(root: string, relPath: string, bytes: Uint8Array): PackageDataFile {
    const real = PackageData.resolve(root, relPath);
    if (bytes.length > PackageData.FILE_BYTES) {
      throw PackageData.tooLarge(relPath, bytes.length);
    }
    let previous: FileStat | null;
    try {
      previous = platform.files.stat(real);
    } catch {
      previous = null;
    }
    if (previous !== null && previous.kind !== 'file') {
      throw new PackageDataError(`\`${relPath}\` is a folder.`, 'conflict', 409);
    }
    const usage = PackageData.usage(realpathOfDeepestExisting(root));
    const files = usage.files + (previous === null ? 1 : 0);
    if (files > PackageData.SCOPE_FILES) {
      throw new PackageDataError(
        `The package's folder would hold ${files.toLocaleString('en-US')} files; it can hold at most ${PackageData.SCOPE_FILES.toLocaleString('en-US')}. Delete the files it no longer needs.`,
        'full', 413);
    }
    const total = usage.bytes - (previous?.size ?? 0) + bytes.length;
    if (total > PackageData.SCOPE_BYTES) {
      throw new PackageDataError(
        `The package's folder would hold ${PackageLayout.size(total)}; it can hold at most ${PackageLayout.size(PackageData.SCOPE_BYTES)}. Delete the files it no longer needs.`,
        'full', 413);
    }
    try {
      platform.files.makeDirectory(path.dirname(real));
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EEXIST' || code === 'ENOTDIR') {
        throw new PackageDataError(`\`${relPath}\` can't be written: a folder of its path is a file.`, 'conflict', 409);
      }
      throw err;
    }
    platform.files.write(real, bytes, { atomic: true });
    const stat = statOf(real);
    return PackageData.fileOf(relPath, stat.size, stat.mtimeMs);
  }

  /** Remove the file `relPath`, and the folders that leaves empty inside the package's folder. */
  static remove(root: string, relPath: string): void {
    const real = PackageData.resolve(root, relPath);
    let stat: FileStat;
    try {
      stat = statOf(real, { followLinks: false });
    } catch {
      throw PackageData.notFound(relPath);
    }
    if (stat.kind !== 'file') {
      throw new PackageDataError(`\`${relPath}\` is a folder, not a file.`, 'not-a-file', 400);
    }
    platform.files.removeFile(real);
    PackageData.prune(path.dirname(real), realpathOfDeepestExisting(root));
  }

  /**
   * The files under `dir` and their bytes, links not followed and
   * dot-entries left out (a write's temp file): what the limits count.
   * The count stops once past either limit.
   */
  static usage(dir: string): { files: number; bytes: number } {
    const out = { files: 0, bytes: 0 };
    const walk = (folder: string): void => {
      let entries: FileEntry[];
      try {
        entries = platform.files.list(folder);
      } catch {
        return;
      }
      for (const entry of entries) {
        if (out.files > PackageData.SCOPE_FILES || out.bytes > PackageData.SCOPE_BYTES) {
          return;
        }
        if (entry.name.startsWith('.')) {
          continue;
        }
        const child = path.join(folder, entry.name);
        if (entry.kind === 'directory') {
          walk(child);
        } else if (entry.kind === 'file') {
          out.files++;
          try {
            out.bytes += statOf(child, { followLinks: false }).size;
          } catch {
            // Gone since the listing: nothing to count.
          }
        }
      }
    };
    walk(dir);
    return out;
  }

  /**
   * Refuse a package whose folders `project` does not lend: one it does not
   * use (`not-used`), or one that does not declare the permission `files`
   * (`no-permission`). The packages it uses are the ones its workspace
   * catalog and its providers read (`PackageOffers`): each package it pins,
   * the newest copy in the user library of each one it does not pin, and
   * the open project's own package. One of those that can't be used here
   * (its files differ from the pin, this engine is too old) is refused with
   * the reason. With no project, none is used. The page asks only for a
   * workspace granted `files`; this holds the server to the same, whoever
   * asks.
   */
  static assertUsed(project: string | null, packageName: string, resolver?: PackageResolver): void {
    if (!project) {
      throw new PackageDataError('This server has no project open, so no package is in use.', 'not-used', 403);
    }
    const own = readProjectConfig(project).package;
    if (own?.name === packageName) {
      PackageData.assertPermitted(packageName, own.contributions?.permissions);
      return;
    }
    const offers = resolver ? PackageOffers.of(project, resolver) : PackageOffers.of(project);
    const offer = offers.find((candidate) => candidate.name === packageName);
    if (!offer) {
      throw new PackageDataError(
        `${packageName} is not a package this project uses: a package it pins, the newest copy in your library of one it does not pin, or the project's own package keeps files here.`,
        'not-used', 403);
    }
    if (offer.problem !== undefined) {
      throw new PackageDataError(offer.problem, 'not-used', 403);
    }
    PackageData.assertPermitted(packageName, PackageContributions.read(offer.manifest).permissions);
  }

  /**
   * The packages whose folders the page is told about
   * (`PackageDataWatcher`): each package of `project`'s workspace catalog
   * whose workspaces declare the permission `files`, since only such a
   * workspace's page reads its folders. Sorted; none without a project.
   */
  static packagesInUse(project: string | null, resolver?: PackageResolver): string[] {
    const names = new Set<string>();
    for (const workspace of WorkspaceCatalog.of(project, resolver).workspaces) {
      const { packageName } = PackageContributions.parseKey(workspace.id);
      if (packageName !== null && workspace.permissions.includes('files')) {
        names.add(packageName);
      }
    }
    return [...names].sort();
  }

  /** Refuse (`no-permission`) a package whose `permissions` do not hold `files`: its workspaces keep no files. */
  private static assertPermitted(packageName: string, permissions: readonly string[] | undefined): void {
    if (!permissions?.includes('files')) {
      throw new PackageDataError(
        `${packageName} does not declare the permission "files", so its workspaces keep no files: add it to the package's permissions.`,
        'no-permission', 403);
    }
  }

  /**
   * A path under a `data/` folder (`@acme/nest/quotes/a.json`) read as the
   * package it belongs to and the data file it names in that package's
   * folder; null when it names no data file of a package.
   */
  static locate(dataRel: string): { package: string; path: string } | null {
    const parts = dataRel.split('/');
    if (parts.length < 3) {
      return null;
    }
    const name = `${parts[0]}/${parts[1]}`;
    const rel = parts.slice(2).join('/');
    return PackageName.isValid(name) && PackageData.isDataPath(rel) ? { package: name, path: rel } : null;
  }

  /** What a data file is, by its extension, without parameters: `application/json`, `image/png`. */
  static typeOf(relPath: string): string {
    const extension = path.extname(relPath).toLowerCase();
    return PackageData.PLAIN_TYPES[extension] ?? HtmlDocuments.fileType(relPath)?.split(';')[0] ?? 'application/octet-stream';
  }

  /** A listing's entry for `rel`, or null when it is not one: a name the rules refuse, a link out, or gone since. */
  private static entryOf(root: string, rel: string): PackageDataEntry | null {
    try {
      const stat = statOf(PackageData.resolve(root, rel, { folder: true }));
      if (stat.kind === 'directory') {
        return { path: rel, size: 0, mtimeMs: stat.mtimeMs, dir: true };
      }
      if (stat.kind === 'file' && PackageData.isDataPath(rel)) {
        return { path: rel, size: stat.size, mtimeMs: stat.mtimeMs, dir: false };
      }
    } catch {
      // Not listed.
    }
    return null;
  }

  private static fileOf(relPath: string, size: number, mtimeMs: number): PackageDataFile {
    return { path: relPath, size, mtimeMs, type: PackageData.typeOf(relPath) };
  }

  /** Remove `folder` and each parent of it while they are empty, stopping at `root`, which stays. */
  private static prune(folder: string, root: string): void {
    let current = folder;
    while (PackageData.isStrictlyInside(current, root)) {
      try {
        platform.files.removeEmptyDirectory(current);
      } catch {
        // Not empty, or gone: the folders above hold something too.
        return;
      }
      current = path.dirname(current);
    }
  }

  /** Whether `child` is inside `parent` and not `parent` itself. Both are resolved paths. */
  private static isStrictlyInside(child: string, parent: string): boolean {
    const rel = path.relative(parent, child);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  }

  private static badPath(message: string): PackageDataError {
    return new PackageDataError(message, 'bad-path', 400);
  }

  private static notFound(relPath: string): PackageDataError {
    return new PackageDataError(`The package's folder holds no \`${relPath}\`.`, 'not-found', 404);
  }

  private static tooLarge(relPath: string, bytes: number): PackageDataError {
    return new PackageDataError(
      `\`${relPath}\` is ${PackageLayout.size(bytes)}; a file of a package's folder can be at most ${PackageLayout.size(PackageData.FILE_BYTES)}.`,
      'too-large', 413);
  }
}
