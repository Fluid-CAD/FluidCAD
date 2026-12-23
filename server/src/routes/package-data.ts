import { Router, type RouteResponse } from '../http/router.ts';
import { PackageData, PackageDataError } from '../packages/package-data.ts';
import { PackageName } from '../packages/package-name.ts';

export interface PackageDataRouterDeps {
  projectPath: string;
  /**
   * A write went through. The watcher of the packages' folders begins its
   * watch again when it could not see them before (`PackageDataWatcher.noteWrite`).
   */
  onWrite?(): void;
}

/**
 * The package data store (`PackageData`, workspace-improvements-plan 3.1,
 * WP D1): a package's two folders, `<project>/data/@scope/name/` and
 * `~/.fluidcad/data/@scope/name/`, read and written for its workspaces.
 * The page calls these with the workspace's own package; a frame never
 * names one.
 *
 * | Route | Takes | Answers |
 * |---|---|---|
 * | `GET /api/package-data/list` | `package`, `scope`, `dir?` | `{ entries: [{ path, size, mtimeMs, dir }] }`: what is directly in `dir` (the folder itself by default), sorted; a missing folder lists empty |
 * | `GET /api/package-data/read` | `package`, `scope`, `path`, `as?`: `text` (the default) or `base64` | `{ path, size, mtimeMs, type, text }` or `{ path, size, mtimeMs, type, base64 }` |
 * | `POST /api/package-data/write` | `{ package, scope, path, text }` or `{ package, scope, path, base64 }` | `{ path, size, mtimeMs, type }` |
 * | `POST /api/package-data/delete` | `{ package, scope, path }` | `{ path }` |
 *
 * `package` is `@scope/name`, `scope` is `project` or `user`, and every
 * path is from the package's folder. The package must be one the project
 * uses whose workspaces declare the permission `files`
 * (`PackageData.assertUsed`); anything else is 403. A refusal is
 * `{ error, code }` with its status (`PackageDataErrorCode`); the
 * sentence is written to be shown to the person as it is.
 */
export function createPackageDataRouter(deps: PackageDataRouterDeps): Router {
  const router = new Router();
  const project = deps.projectPath || null;

  router.get('/package-data/list', (req, res) => {
    PackageDataRoutes.answer(res, () => {
      const root = PackageDataRoutes.folder(project, req.query.package, req.query.scope);
      const dir = req.query.dir === undefined ? '' : req.query.dir;
      if (typeof dir !== 'string') {
        throw PackageDataRoutes.badRequest('dir must be a folder path.');
      }
      return { entries: PackageData.list(root, dir) };
    });
  });

  router.get('/package-data/read', (req, res) => {
    PackageDataRoutes.answer(res, () => {
      const root = PackageDataRoutes.folder(project, req.query.package, req.query.scope);
      const as = req.query.as ?? 'text';
      if (as !== 'text' && as !== 'base64') {
        throw PackageDataRoutes.badRequest("as must be 'text' or 'base64'.");
      }
      const { file, bytes } = PackageData.read(root, PackageDataRoutes.path(req.query.path));
      return as === 'text' ? { ...file, text: Buffer.from(bytes).toString('utf8') } : { ...file, base64: Buffer.from(bytes).toString('base64') };
    });
  });

  router.post('/package-data/write', (req, res) => {
    PackageDataRoutes.answer(res, () => {
      const body = req.body ?? {};
      const root = PackageDataRoutes.folder(project, body.package, body.scope);
      const bytes = PackageDataRoutes.content(body);
      const file = PackageData.write(root, PackageDataRoutes.path(body.path), bytes);
      deps.onWrite?.();
      return file;
    });
  });

  router.post('/package-data/delete', (req, res) => {
    PackageDataRoutes.answer(res, () => {
      const body = req.body ?? {};
      const root = PackageDataRoutes.folder(project, body.package, body.scope);
      const relPath = PackageDataRoutes.path(body.path);
      PackageData.remove(root, relPath);
      return { path: relPath };
    });
  });

  return router;
}

/** How the package data routes read a request and answer it. */
export class PackageDataRoutes {
  /**
   * Base64's alphabet, padded at the end; the length, a multiple of four,
   * is checked beside it. One character class, so a body of megabytes is
   * one linear scan.
   */
  private static readonly BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

  /** Answer with what `run` returns, or with its refusal. */
  static answer(res: RouteResponse, run: () => unknown): void {
    try {
      res.json(run());
    } catch (err) {
      if (err instanceof PackageDataError) {
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      res.status(500).json({ error: (err as Error)?.message ?? String(err), code: 'internal' });
    }
  }

  /**
   * The folder a request names: its package (a package name the project
   * uses) and its scope, checked in that order.
   */
  static folder(project: string | null, packageName: unknown, scope: unknown): string {
    if (!PackageName.isValid(packageName)) {
      throw PackageDataRoutes.badRequest(`package must be a package name: ${PackageName.RULE}.`);
    }
    if (!PackageData.isScope(scope)) {
      throw PackageDataRoutes.badRequest("scope must be 'project' or 'user'.");
    }
    PackageData.assertUsed(project, packageName);
    return PackageData.root(scope, project, packageName);
  }

  /** A path as a request gives it: a string, which the store checks. */
  static path(value: unknown): string {
    if (typeof value !== 'string' || value === '') {
      throw new PackageDataError('A path is required.', 'bad-path', 400);
    }
    return value;
  }

  /** The bytes a write carries: `text` as UTF-8, or `base64`; exactly one of them. */
  static content(body: Record<string, unknown>): Buffer {
    const hasText = body.text !== undefined;
    const hasBase64 = body.base64 !== undefined;
    if (hasText === hasBase64) {
      throw PackageDataRoutes.badRequest('A write carries text or base64, and only one of them.');
    }
    if (hasText) {
      if (typeof body.text !== 'string') {
        throw PackageDataRoutes.badRequest('text must be a string.');
      }
      return Buffer.from(body.text, 'utf8');
    }
    if (typeof body.base64 !== 'string' || body.base64.length % 4 !== 0 || !PackageDataRoutes.BASE64.test(body.base64)) {
      throw PackageDataRoutes.badRequest('base64 must be a base64 string.');
    }
    return Buffer.from(body.base64, 'base64');
  }

  static badRequest(message: string): PackageDataError {
    return new PackageDataError(message, 'bad-request', 400);
  }
}
