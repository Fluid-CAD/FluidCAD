import { Router } from 'express';
import { FileKinds } from '../file-kinds.ts';

/**
 * `GET /api/file-kinds`: the kinds of workspace file the server knows by
 * suffix (`file-kinds.ts`), as plain data — the page's editor reads which
 * tab is a model, which a document and which panel it opens, and which kinds
 * quick-open offers to create, from this one table rather than a copy.
 * Read on each request, so a kind registered while the server runs is listed.
 */
export function createFileKindsRouter(): Router {
  const router = Router();

  router.get('/file-kinds', (_req, res) => {
    res.json({ kinds: FileKinds.info() });
  });

  return router;
}
