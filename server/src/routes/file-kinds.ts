import { Router } from '../http/router.ts';
import { FileKinds } from '../file-kinds.ts';
import type { RefusedFileKind } from '../packages/package-file-kinds.ts';

export type FileKindsRouterOptions = {
  /**
   * Bring the packages' kinds up to date before answering
   * (`PackageFileKinds.sync`): a pin written by another process, or a
   * package installed in the library, is seen at the page's next read.
   */
  sync?(): void;
  /** The packages' kinds that are not used, each with why (`PackageFileKinds.refused`). */
  refused?(): readonly RefusedFileKind[];
};

/**
 * `GET /api/file-kinds`: the kinds of project file the server knows by
 * suffix (`file-kinds.ts`), as plain data — the page's editor reads which
 * tab is a model, which a document and which workspace it opens, and which kinds
 * quick-open offers to create, from this one table rather than a copy.
 * Read on each request, so a kind registered while the server runs is listed.
 * `refused` lists the kinds of document a package declares that are not
 * used here, each with the sentence that says why (another package opens
 * the suffix, or the package can't be used here).
 */
export function createFileKindsRouter(options: FileKindsRouterOptions = {}): Router {
  const router = new Router();

  router.get('/file-kinds', (_req, res) => {
    options.sync?.();
    const refused = options.refused?.() ?? [];
    res.json({ kinds: FileKinds.info(), ...(refused.length > 0 ? { refused } : {}) });
  });

  return router;
}
