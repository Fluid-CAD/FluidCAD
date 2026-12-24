import { Bytes } from '../bytes.ts';
import { Router, type RouteRequest, type RouteResponse } from '../http/router.ts';
import { HtmlDocuments } from '../html-view/html-document.ts';
import type { PageFileList } from '../packages/page-files.ts';
import { PackageUi, type PackageUiFile, type PackageUiRefusal } from '../packages/package-ui.ts';
import { PackageName } from '../packages/package-name.ts';
import { Semver } from '../packages/semver.ts';
import { PublicBases } from '../public-base.ts';

/** The path segment that names the open project's own package. A package's scope starts with `@`, so no package has it. */
const PROJECT = 'project';

/**
 * The pages of package workspaces (plan 2.11): a workspace's HTML file under its
 * package's `ui/` folder, and the styles, scripts, pictures and fonts beside
 * it, served to a sandboxed frame.
 *
 * | Route | |
 * |---|---|
 * | `GET /api/package-ui/@scope/name/<version>/<path>` | the file `ui/<path>` of an installed package the workspace catalog lists: one the project pins, at that version, or the library's newest of one it does not pin |
 * | `GET /api/package-ui/project/<path>` | the file `ui/<path>` of the open project when it is a package that declares a workspace, read from disk on every request: the author's page before it is packed |
 * | `GET /api/package-ui/<package>/_fluidcad/workspace-kit.css` | for either of the above (`@scope/name/<version>` or `project`): the workspace kit's stylesheet, which FluidCAD lends every page beside its own files (`WorkspaceKit`), served as they are; `_fluidcad/` is never the package's own |
 *
 * Which file a request names, and whether it is served at all, is
 * `PackageUi`'s to say. A page goes out with the bridge first in it, then
 * the workspace client (`workspace-client.js`), which gives the page's own scripts
 * `window.fluidcad.workspace`. An HTML view's page gets the bridge alone.
 *
 * Every answer under `/api/package-ui/`, a refusal included, carries the
 * isolation headers of an HTML view (`HtmlDocuments.headers`): a sandbox
 * with an opaque origin and no connections, and the package version's own
 * prefix as the only source the page loads files from, so one package's
 * page cannot load another's files. Nothing loads from the network. An
 * unknown path under the route is answered here and never falls through to
 * the app's page.
 *
 * A file that is not a page is also answered with
 * `Access-Control-Allow-Origin: *`, for `GET` only. A sandboxed page has an
 * opaque origin, so its module scripts and fonts are cross-origin loads the
 * browser makes in CORS mode, and without the header neither loads. The
 * header also lets any other web page read those files from this server:
 * the scripts, styles, pictures and fonts of installed packages' `ui/`
 * folders and of the project's own. `*` never goes with credentials, and
 * no other CORS header is sent, so a request that needs a preflight is not
 * allowed. Pages and refusals go out without it.
 */
export function createPackageUiRouter(projectPath: string, options: { listsFiles?: boolean } = {}): Router {
  const router = new Router();
  const project = projectPath || null;

  router.get(`/package-ui/${PROJECT}/*path`, async (req, res) => {
    PackageUiRoutes.isolate(req, res, `${PROJECT}/`);
    await PackageUiRoutes.send(req, res, PackageUi.resolveProject(project, PackageUiRoutes.segments(req)));
  });

  router.get('/package-ui/:scope/:name/:version/*path', async (req, res) => {
    const name = `${req.params.scope}/${req.params.name}`;
    const version = req.params.version;
    // The prefix goes into the policy, so it is built only from a name and a version of the strict grammars.
    PackageUiRoutes.isolate(req, res, PackageName.isValid(name) && Semver.isValid(version) ? `${name}/${version}/` : null);
    await PackageUiRoutes.send(req, res, PackageUi.resolve(project, name, version, PackageUiRoutes.segments(req)));
  });

  // Where no server answers a frame, its host asks what to hand over (`PageFiles`): the prefix alone, without its slash.
  if (options.listsFiles) {
    router.get(`/package-ui/${PROJECT}`, (req, res) => PackageUiRoutes.sendList(req, res, PackageUi.list(project, null, null)));
    router.get('/package-ui/:scope/:name/:version', (req, res) => {
      PackageUiRoutes.sendList(req, res, PackageUi.list(project, `${req.params.scope}/${req.params.name}`, req.params.version));
    });
  }

  // Anything else under /api/package-ui: refused here, with the isolation
  // headers, rather than falling through to the app's index.html — a frame
  // that navigates itself must not land on the app.
  router.use('/package-ui', (req, res) => {
    PackageUiRoutes.isolate(req, res, null);
    res.status(404).json({ error: `No package page route for ${req.method} ${req.originalUrl}.`, code: 'not-found' });
  });

  return router;
}

/** The answers of the package page routes. */
export class PackageUiRoutes {
  /**
   * Set the isolation headers of an answer about the pages under `prefix`
   * (`@acme/nest/0.3.0/`, `project/`); null lends the page no files.
   */
  static isolate(req: RouteRequest, res: RouteResponse, prefix: string | null): void {
    const [base = null, ...sources] = prefix === null ? [] : PackageUiRoutes.sources(req, prefix);
    for (const [name, value] of Object.entries(HtmlDocuments.headers(base, { sources }))) {
      res.setHeader(name, value);
    }
  }

  /**
   * The absolute URL prefixes of a package version's pages, as the policy's
   * path-limited sources: `http://<host>/api/package-ui/@acme/nest/0.3.0/`,
   * one per address the page goes by ({@link PublicBases}). None for a Host
   * a source expression cannot hold.
   */
  static sources(req: RouteRequest, prefix: string): string[] {
    return PublicBases.of(req).map(base => `${base}${req.baseUrl}/package-ui/${prefix}`);
  }

  /** The path under `ui/` a request names, one decoded segment each. */
  static segments(req: RouteRequest): string[] {
    const value: unknown = req.params.path;
    return Array.isArray(value) ? value.map(String) : [String(value ?? '')];
  }

  /** Answer with the file, or with the refusal. */
  static async send(req: RouteRequest, res: RouteResponse, found: PackageUiFile | PackageUiRefusal): Promise<void> {
    try {
      if ('status' in found) {
        PackageUiRoutes.refuse(res, found);
        return;
      }
      const content = await PackageUi.read(found);
      if (!(content instanceof Uint8Array)) {
        PackageUiRoutes.refuse(res, content);
        return;
      }
      res.setHeader('Content-Type', found.type);
      if (found.document) {
        res.send(HtmlDocuments.withBridge(Bytes.toText(content), HtmlDocuments.bridgeScript(), HtmlDocuments.workspaceClientScript()));
        return;
      }
      if (req.method === 'GET') {
        res.setHeader('Access-Control-Allow-Origin', '*');
      }
      res.send(content);
    } catch (err) {
      res.status(500).json({ error: (err as Error)?.message ?? String(err), code: 'internal' });
    }
  }

  /** Answer with the names of a package's files, or with the refusal. */
  static sendList(req: RouteRequest, res: RouteResponse, found: PageFileList | PackageUiRefusal): void {
    PackageUiRoutes.isolate(req, res, null);
    if ('status' in found) {
      PackageUiRoutes.refuse(res, found);
      return;
    }
    res.json(found);
  }

  static refuse(res: RouteResponse, refusal: PackageUiRefusal): void {
    res.status(refusal.status).json({ error: refusal.error, code: refusal.code });
  }
}
