import path from 'path';
import { FileTooLargeError, platform, type FileStat } from '../../../lib/dist/platform/index.js';
import { statOf } from '../files/stat-of.ts';
import { HtmlDocuments } from '../html-view/html-document.ts';
import { PageFiles, type PageFileList } from './page-files.ts';
import { WorkspaceKit } from '../html-view/workspace-kit.ts';
import { PackageContributions } from './package-contributions.ts';
import { PackageLayout } from './package-manifest.ts';
import { PackageName } from './package-name.ts';
import { WorkspaceCatalog, type WorkspacePages } from './workspace-catalog.ts';
import type { PackageResolver } from './resolver.ts';
import { Semver } from './semver.ts';

/** A file of a package's `ui/` that may be served. */
export type PackageUiFile = {
  /** The file on disk, links resolved, inside the package's `ui/`; or the bytes of one FluidCAD lends the page (`WorkspaceKit`). */
  file: string | Uint8Array;
  /** The package path, `ui/sheets.html`: what a refusal names. */
  packagePath: string;
  /** What it is served as. */
  type: string;
  /** Whether it is a page (`.html`, `.htm`): served with the bridge first in it. */
  document: boolean;
};

/** Why a file of a package's `ui/` is not served: the answer's status, a code, and a sentence. */
export type PackageUiRefusal = { status: number; code: string; error: string };

/** What a page is served as. */
const DOCUMENT_TYPE = 'text/html; charset=utf-8';

/**
 * Which file of a package's `ui/` folder a request names, for the route that
 * serves a workspace's page and the files beside it (`routes/package-ui.ts`).
 * These files go to a browser, so everything about a request is checked
 * here, and what is in doubt is refused:
 *
 * - only a package the workspace catalog lists with a workspace (`WorkspaceCatalog`):
 *   one the project pins, at exactly the pinned version and with the
 *   pinned files; the newest version in the user library of one it does
 *   not pin; or the open project's own package;
 * - only a path of plain segments, so nothing climbs out with `..`;
 * - for an installed package, only a path its manifest lists under `ui/`;
 *   for the project, whose author has not packed, what its `ui/` folder
 *   holds, dot-entries and `node_modules` left out as pack leaves them out;
 * - only the types a `ui/` folder may hold and a page may load;
 * - only a file whose real path, links resolved, is inside the package's
 *   real `ui/` folder, itself inside the package (for the project's own:
 *   inside the project), and that is within the size pack allows;
 * - but under `_fluidcad/`, a name that is FluidCAD's in every package,
 *   only the workspace kit's files (`WorkspaceKit`), never the package's own: the
 *   page of any package the rules above serve finds them beside its own.
 */
export class PackageUi {
  /**
   * The file `ui/<segments>` of the installed package `name` at `version`,
   * or why it is not served.
   */
  static resolve(project: string | null, name: string, version: string, segments: readonly string[], resolver?: PackageResolver): PackageUiFile | PackageUiRefusal {
    if (!PackageName.isValid(name) || !Semver.isValid(version)) {
      return { status: 400, code: 'bad-request', error: 'A package\'s page is at /api/package-ui/@scope/name/<version>/<path under ui/>.' };
    }
    const bad = PackageUi.badPath(segments);
    if (bad) {
      return bad;
    }
    const pages = WorkspaceCatalog.pages(project, name, version, resolver);
    if (!pages) {
      return { status: 404, code: 'not-offered', error: `${name} ${version} adds no workspace to this project.` };
    }
    return PackageUi.locate(pages, segments);
  }

  /** The file `ui/<segments>` of the open project's own package, or why it is not served. */
  static resolveProject(project: string | null, segments: readonly string[]): PackageUiFile | PackageUiRefusal {
    const bad = PackageUi.badPath(segments);
    if (bad) {
      return bad;
    }
    const pages = WorkspaceCatalog.pages(project, null, null);
    if (!pages) {
      return { status: 404, code: 'not-offered', error: 'This project is not a package that declares a workspace.' };
    }
    return PackageUi.locate(pages, segments);
  }

  /**
   * The files under `ui/` that {@link resolve} serves a page of the package,
   * the kit's among them; of the open project's own package with `name` and
   * `version` null.
   */
  static list(project: string | null, name: string | null, version: string | null, resolver?: PackageResolver): PageFileList | PackageUiRefusal {
    const pages = WorkspaceCatalog.pages(project, name, version, resolver);
    if (!pages) {
      return { status: 404, code: 'not-offered', error: 'No such package adds a workspace to this project.' };
    }
    if (pages.problem !== undefined) {
      return { status: 404, code: 'unusable', error: pages.problem };
    }
    const folder = path.join(pages.directory, PackageLayout.UI);
    const prefix = `${PackageLayout.UI}/`;
    const shipped = pages.files?.filter((file) => PackageLayout.isUiFile(file) && HtmlDocuments.fileType(file) !== null).map((file) => file.slice(prefix.length));
    const { files, left } = shipped ? PageFiles.within(folder, shipped) : PageFiles.under(folder);
    const own = (file: string) => !PackageContributions.isReservedUiPath(prefix + file);
    return { files: [...WorkspaceKit.FILES.map((file) => `${WorkspaceKit.DIR}/${file}`), ...files.filter(own)], left };
  }

  /**
   * The bytes of a file {@link resolve} answered, or a refusal when it is
   * gone, is no file, or is larger than a `ui/` file may be. The size is
   * read from the open file, so what is measured is what is sent.
   */
  static async read(found: PackageUiFile): Promise<Uint8Array | PackageUiRefusal> {
    if (typeof found.file !== 'string') {
      return found.file;
    }
    try {
      // The path is a real one already; a link put in its place since is not followed.
      return await platform.files.readBytesLater(found.file, { followLinks: false, maxBytes: PackageLayout.UI_FILE_BYTES });
    } catch (err) {
      if (err instanceof FileTooLargeError) {
        return { status: 413, code: 'too-large', error: PackageLayout.describeUiFileTooLarge(found.packagePath, err.size) };
      }
      return PackageUi.missing(found.packagePath);
    }
  }

  /** The checks that need the package: the path is one it ships, of a type a page loads, and really inside its `ui/`. */
  private static locate(pages: WorkspacePages, segments: readonly string[]): PackageUiFile | PackageUiRefusal {
    if (pages.problem !== undefined) {
      return { status: 404, code: 'unusable', error: pages.problem };
    }
    const packagePath = [PackageLayout.UI, ...segments].join('/');
    if (PackageContributions.isReservedUiPath(packagePath)) {
      return PackageUi.kit(segments, packagePath);
    }
    const shipped = pages.files !== null
      ? pages.files.includes(packagePath)
      // What pack would ship of a project's `ui/`: no dot-entry, nothing under node_modules.
      : !segments.some((part) => part.startsWith('.') || part === 'node_modules');
    if (!shipped) {
      return PackageUi.missing(packagePath);
    }
    const document = HtmlDocuments.isDocument(packagePath);
    const type = document ? DOCUMENT_TYPE : HtmlDocuments.fileType(packagePath);
    if (!PackageLayout.isUiFile(packagePath) || type === null) {
      return { status: 415, code: 'not-served', error: `${packagePath} is not a file a workspace's page loads (pages, styles, scripts, pictures, fonts, JSON).` };
    }
    let home: string;
    let root: string;
    let real: string;
    try {
      home = platform.files.canonical(pages.directory);
      root = platform.files.canonical(path.join(pages.directory, PackageLayout.UI));
      real = platform.files.canonical(path.join(pages.directory, PackageLayout.UI, ...segments));
    } catch {
      return PackageUi.missing(packagePath);
    }
    // A `ui/` that is itself a link out of the package (or the project) lends nothing.
    if (!root.startsWith(home + path.sep) || !real.startsWith(root + path.sep)) {
      return { status: 403, code: 'outside-ui', error: `${packagePath} leads outside the package's ${PackageLayout.UI}/ folder.` };
    }
    let stat: FileStat;
    try {
      stat = statOf(real);
    } catch {
      return PackageUi.missing(packagePath);
    }
    if (stat.kind !== 'file') {
      return PackageUi.missing(packagePath);
    }
    if (stat.size > PackageLayout.UI_FILE_BYTES) {
      return { status: 413, code: 'too-large', error: PackageLayout.describeUiFileTooLarge(packagePath, stat.size) };
    }
    return { file: real, packagePath, type, document };
  }

  /**
   * A file of the workspace kit, which FluidCAD lends every package's page under
   * `_fluidcad/`: the reserved name wins over anything the package holds by
   * it. A name the kit does not have is not found, and so is the kit in a
   * build that lacks it.
   */
  private static kit(segments: readonly string[], packagePath: string): PackageUiFile | PackageUiRefusal {
    const name = segments.length === 2 && segments[0] === WorkspaceKit.DIR ? WorkspaceKit.named(segments[1]) : null;
    if (name === null) {
      return { status: 404, code: 'not-found', error: `FluidCAD lends a workspace's page ${WorkspaceKit.FILES.map((file) => `${WorkspaceKit.DIR}/${file}`).join(', ')} and nothing else under ${WorkspaceKit.DIR}/.` };
    }
    const text = WorkspaceKit.read(name);
    const type = HtmlDocuments.fileType(name);
    if (text === null || type === null) {
      return { status: 404, code: 'not-found', error: `This FluidCAD's build is missing ${WorkspaceKit.DIR}/${name}.` };
    }
    return { file: new TextEncoder().encode(text), packagePath, type, document: false };
  }

  /** A refusal for a path that is not one of plain segments, else null. */
  private static badPath(segments: readonly string[]): PackageUiRefusal | null {
    const bad = segments.length === 0 || segments.some((part) => typeof part !== 'string' || part === '' || part === '.' || part === '..'
      || part.includes('/') || part.includes('\\') || part.includes('\0'));
    return bad
      ? { status: 400, code: 'bad-path', error: 'A page\'s file is a plain path under ui/: no "..", no "." and no empty part.' }
      : null;
  }

  private static missing(packagePath: string): PackageUiRefusal {
    return { status: 404, code: 'not-found', error: `The package ships no ${packagePath}.` };
  }
}
