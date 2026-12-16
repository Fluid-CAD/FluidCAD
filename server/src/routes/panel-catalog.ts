import { Router } from 'express';
import { PANEL_API_VERSION } from '../../../lib/dist/sdk/version.js';
import { ImageAssets } from '../files/image-assets.ts';
import { PanelCatalog } from '../packages/panel-catalog.ts';

/**
 * The panel catalog's backend: the panels and commands the project's
 * packages declare (`PanelCatalog`: the pinned packages' manifests and the
 * workspace's own `package` block; no package code runs), and the icons
 * those declarations name.
 */
export function createPanelCatalogRouter(workspacePath: string): Router {
  const router = Router();
  const project = workspacePath || null;

  // `api`: the panel API this engine speaks (`PANEL_API_VERSION`), the
  // number the page keeps as `FRAME_API_VERSION`.
  router.get('/panels/catalog', (_req, res) => {
    try {
      res.json({ api: PANEL_API_VERSION, ...PanelCatalog.of(project) });
    } catch (err: any) {
      res.status(500).json({ error: err?.message ?? String(err) });
    }
  });

  // `?panel=%40acme%2Fnest%3Asheets&path=ui/icons/sheets.svg`: the key of a
  // panel or command of the catalog (encoded), and a package path under
  // `ui/` that its package ships. Served for <img>, where an SVG's scripts
  // never run; `ImageAssets`' policy keeps them inert when the URL is opened
  // on its own too, and answers 415 for anything that is no image.
  router.get('/panels/asset', async (req, res) => {
    const { panel, path } = req.query;
    if (typeof panel !== 'string' || panel.length === 0 || typeof path !== 'string' || path.length === 0) {
      res.status(400).json({ error: 'panel and path must be non-empty strings' });
      return;
    }
    try {
      const found = PanelCatalog.asset(project, panel, path);
      if ('error' in found) {
        res.status(found.status).json({ error: found.error });
        return;
      }
      await ImageAssets.send(res, found.file, `panel '${panel}': '${path}' is not an image`);
    } catch (err: any) {
      res.status(500).json({ error: err?.message ?? String(err) });
    }
  });

  return router;
}
