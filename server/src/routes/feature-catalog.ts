import { Router } from '../http/router.ts';
import type { FeatureCatalog } from '../feature-catalog/catalog.ts';
import { ImageAssets } from '../files/image-assets.ts';

/**
 * The feature catalog's backend: the features the project offers (its
 * `*.feature.js` modules' builders and the engine's own, as metadata
 * snapshots — the UI never runs feature code), and each feature's declared
 * images: its icon and its options' images.
 */
export function createFeatureCatalogRouter(catalog: FeatureCatalog, projectPath: string): Router {
  const router = new Router();

  router.get('/features/catalog', async (_req, res) => {
    try {
      const features = await catalog.list();
      if (features === null) {
        res.status(503).json({ error: 'Engine not initialized yet' });
        return;
      }
      // Whether a feature reaches raw OpenCascade stays in the engine: it
      // only names the likeliest cause when the kernel traps.
      res.json({ projectPath, features: features.map(({ usesOcct: _, ...entry }) => entry) });
    } catch (err: any) {
      res.status(500).json({ error: err?.message ?? String(err) });
    }
  });

  // `?id=standoff&path=./standoff.svg` (or `?id=%40acme%2Fkit%3Astandoff`, a package's key, encoded) — the path exactly as the
  // feature's metadata declares it: its icon, or an option's image
  // (`./fastener/m3.svg`). Served for <img>, where an SVG's
  // scripts never run; the policy below keeps them inert when the URL is
  // opened on its own too.
  router.get('/features/asset', async (req, res) => {
    const { id, path } = req.query;
    if (typeof id !== 'string' || id.length === 0 || typeof path !== 'string' || path.length === 0) {
      res.status(400).json({ error: 'id and path must be non-empty strings' });
      return;
    }
    try {
      const found = await catalog.asset(id, path);
      if ('error' in found) {
        res.status(found.status).json({ error: found.error });
        return;
      }
      await ImageAssets.send(res, found.file, `feature '${id}': '${path}' is not an image`);
    } catch (err: any) {
      res.status(500).json({ error: err?.message ?? String(err) });
    }
  });

  return router;
}
