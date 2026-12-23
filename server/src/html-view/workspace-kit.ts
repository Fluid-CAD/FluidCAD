import { PackageContributions } from '../packages/package-contributions.ts';
import { serverPlatform, type PageAsset } from '../platform/index.ts';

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

  /** The kit's files, by the name a page asks for each under {@link DIR}. A name not listed here is never asked for. */
  static readonly FILES: readonly PageAsset[] = ['workspace-kit.css'];

  /** The kit's file of that name, or null for one the kit does not have. */
  static named(name: string): PageAsset | null {
    return WorkspaceKit.FILES.find((file) => file === name) ?? null;
  }

  /** The text of a file of the kit (`ServerPlatform.pageAsset`), or null in a build that lacks it. */
  static read(file: PageAsset): string | null {
    return serverPlatform.pageAsset(file);
  }
}
