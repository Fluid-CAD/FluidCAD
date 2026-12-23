import { Router } from '../http/router.ts';
import { WORKSPACE_API_VERSION } from '../../../lib/dist/sdk/version.js';
import { ImageAssets } from '../files/image-assets.ts';
import { WorkspaceCatalog } from '../packages/workspace-catalog.ts';

/**
 * The workspace catalog's backend: the workspaces and commands the project's
 * packages declare (`WorkspaceCatalog`: the pinned packages' manifests and the
 * project's own `package` block; no package code runs), and the icons
 * those declarations name. A workspace is a page the engine serves: with
 * `pages` false none is listed, nor a command that opens one.
 */
export function createWorkspaceCatalogRouter(projectPath: string, options: { pages?: boolean } = {}): Router {
  const router = new Router();
  const project = projectPath || null;

  // `api`: the workspace API this engine speaks (`WORKSPACE_API_VERSION`), the
  // number the page keeps as `FRAME_API_VERSION`.
  router.get('/workspaces/catalog', (_req, res) => {
    try {
      const catalog = WorkspaceCatalog.of(project);
      res.json({
        api: WORKSPACE_API_VERSION,
        ...(options.pages === false ? { workspaces: [], commands: catalog.commands.filter(({ run }) => 'output' in run) } : catalog),
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message ?? String(err) });
    }
  });

  // `?workspace=%40acme%2Fnest%3Asheets&path=ui/icons/sheets.svg`: the key of a
  // workspace or command of the catalog (encoded), and a package path under
  // `ui/` that its package ships. Served for <img>, where an SVG's scripts
  // never run; `ImageAssets`' policy keeps them inert when the URL is opened
  // on its own too, and answers 415 for anything that is no image.
  router.get('/workspaces/asset', async (req, res) => {
    const { workspace, path } = req.query;
    if (typeof workspace !== 'string' || workspace.length === 0 || typeof path !== 'string' || path.length === 0) {
      res.status(400).json({ error: 'workspace and path must be non-empty strings' });
      return;
    }
    try {
      const found = WorkspaceCatalog.asset(project, workspace, path);
      if ('error' in found) {
        res.status(found.status).json({ error: found.error });
        return;
      }
      await ImageAssets.send(res, found.file, `workspace '${workspace}': '${path}' is not an image`);
    } catch (err: any) {
      res.status(500).json({ error: err?.message ?? String(err) });
    }
  });

  return router;
}
