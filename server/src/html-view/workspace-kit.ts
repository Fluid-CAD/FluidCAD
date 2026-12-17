import fs from 'fs';
import path from 'path';
import { PackageContributions } from '../packages/package-contributions.ts';

/**
 * The workspace kit (plan 2.11): what FluidCAD lends every package workspace's page
 * beside the page's own files, under the name `_fluidcad/` of its package's
 * `ui/` (`/api/package-ui/<package>/_fluidcad/…`), which no package may
 * use. Being under the page's own prefix, it is reached by the same
 * relative URL wherever the page is served (directly, behind `npx
 * fluidcad`'s proxy, the project's own package or an installed one), and
 * the page's policy needs no source more.
 *
 * For now one file: `workspace-kit.css`, the stylesheet that gives a page the
 * app's look in the theme's colours the workspace client sets.
 */
export class WorkspaceKit {
  /** The folder name, under a package's `ui/`, that is FluidCAD's. */
  static readonly DIR = PackageContributions.UI_RESERVED;

  /** The kit's files, by the name a page asks for each under {@link DIR}. A name not listed here is never read from disk. */
  static readonly FILES: readonly string[] = ['workspace-kit.css'];

  /**
   * Where the kit's file `name` is: beside this module,
   * `server/dist/html-view/` in a build, where `build:server` copies it, or
   * `server/src/html-view/` when the server runs from source. A build that
   * lacks the copy reads the source beside it. Null for a name the kit does
   * not have, or a build that has neither.
   */
  static file(name: string): string | null {
    if (!WorkspaceKit.FILES.includes(name)) {
      return null;
    }
    const here = import.meta.dirname;
    for (const candidate of [path.join(here, name), path.resolve(here, '../../src/html-view', name)]) {
      try {
        if (fs.statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {
        // The next place.
      }
    }
    return null;
  }
}
