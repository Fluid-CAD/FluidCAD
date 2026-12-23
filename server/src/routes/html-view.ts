import path from 'path';
import { platform, type FileStat } from '../../../lib/dist/platform/index.js';
import { Router, type RouteRequest, type RouteResponse } from '../http/router.ts';
import { HtmlDocuments } from '../html-view/html-document.ts';
import { HtmlViewError, HtmlViews, type HtmlViewReport, type HtmlViewSource } from '../html-view/html-views.ts';
import { resolveProjectFile, ProjectPathError, type ProjectFile } from '../files/project-paths.ts';
import { statOf } from '../files/stat-of.ts';
import { readHtmlViewNetwork } from '../project-config.ts';
import { PublicBases } from '../public-base.ts';
import type { UIHtmlViewClosedMessage, UIHtmlViewMessage } from '../ws-protocol.ts';

/**
 * How long `POST /api/html-view?await=1` waits for the page to say the view
 * loaded: what `show_html` answers with, the errors the page threw by then.
 */
export const HTML_VIEW_REPORT_WAIT_MS = 1500;

/**
 * How long `?await=1` goes on collecting errors after the page says the view
 * loaded, within {@link HTML_VIEW_REPORT_WAIT_MS}: a page that throws from a
 * timer or an asynchronous render just after its load reports it then, and
 * the agent that showed the page needs those errors back.
 */
export const HTML_VIEW_ERROR_GRACE_MS = 300;

/** A file view's document read from disk: at most this many bytes. */
const MAX_FILE_DOCUMENT_BYTES = 8 * 1024 * 1024;
/** A file view's sibling file (a picture, a script): at most this many bytes. */
const MAX_FILE_BYTES = 32 * 1024 * 1024;

export type HtmlViewRouterDeps = {
  projectPath: string;
  views: HtmlViews;
  /** Tell every page: a view shown, or one gone. */
  broadcast(msg: UIHtmlViewMessage | UIHtmlViewClosedMessage): void;
  /** How many pages are connected now: a view shown with none goes nowhere. */
  pages(): number;
  /** Whether the project allows network loads; default `fluidcad.json`'s `htmlView.network`, read on each request. */
  network?(): boolean;
  /** How long `?await=1` waits; default {@link HTML_VIEW_REPORT_WAIT_MS}. */
  reportWaitMs?: number;
  /** How long `?await=1` keeps collecting errors after the load; default {@link HTML_VIEW_ERROR_GRACE_MS}. */
  reportGraceMs?: number;
};

/**
 * HTML views (plan 2.9): a document shown in the page's Page workspace, beside
 * the model, isolated so the page can show anything and reach nothing.
 *
 * | Route | |
 * |---|---|
 * | `POST /api/html-view` | `{ html \| path, title?, id?, reveal?, tab? }` → `{ id, title, url, pages, replaced, version }` and the rest of the view as listed (`source`, `updatedAt`, a file view's `path` and `absPath`, a tab's `tab`), and with `?await=1` also `{ loaded, errors }`: the errors thrown up to a short grace after the load; broadcasts `html-view`. `tab`: a page's `.html` file tab showing its file, one view per file, replaced in place |
 * | `GET /api/html-view` | the views, the newest first |
 * | `DELETE /api/html-view` | forget every view but the file tabs' → `{ closed: [ids] }` |
 * | `GET /api/html-view/:id/` | the document, the bridge first in it; a file view redirects to its file under `files/`, so the page's relative URLs land among its siblings |
 * | `GET /api/html-view/:id/files/*` | a file view's own folder: its document, and styles, scripts, pictures, fonts and data beside it |
 * | `DELETE /api/html-view/:id` | forget a view; broadcasts `html-view-closed` |
 * | `POST /api/html-view/:id/report` | `{ version?, type: 'loaded' \| 'error', message? }`: what the page's frame said |
 *
 * Every answer under `/api/html-view/:id/` — documents, files and refusals
 * alike — carries the headers of {@link HtmlDocuments.headers}: a sandbox
 * with an opaque origin and no connections, the view's own files the only
 * thing the server lends it. The network setting is read on every request.
 * A file view's file is read from disk on every request, through the
 * project confinement every file route uses.
 */
export function createHtmlViewRouter(deps: HtmlViewRouterDeps): Router {
  const router = new Router();
  const { projectPath, views } = deps;
  const waitMs = deps.reportWaitMs ?? HTML_VIEW_REPORT_WAIT_MS;
  const graceMs = deps.reportGraceMs ?? HTML_VIEW_ERROR_GRACE_MS;
  const network = () => (deps.network ? deps.network() : readHtmlViewNetwork(projectPath));

  /** The isolation headers of an answer about view `id` (null: no view, so no files to lend). */
  const isolate = (req: RouteRequest, res: RouteResponse, id: string | null) => {
    const [base = null, ...sources] = id === null ? [] : HtmlViewRoutes.filesSources(req, id);
    for (const [name, value] of Object.entries(HtmlDocuments.headers(base, { network: network(), sources }))) {
      res.setHeader(name, value);
    }
  };

  router.post('/html-view', async (req, res) => {
    try {
      const request = HtmlViewRoutes.parseShow(req.body);
      const source = request.html !== undefined
        ? { kind: 'inline' as const, html: request.html }
        : HtmlViewRoutes.resolveDocument(projectPath, request.path!);
      const title = request.title
        ?? (source.kind === 'inline' ? HtmlDocuments.titleOf(source.html) : HtmlViewRoutes.titleOfFile(source))
        ?? 'Page';
      const { view, replaced, evicted } = views.show({ source, title, id: request.id, tab: request.tab });
      for (const gone of evicted) {
        deps.broadcast({ type: 'html-view-closed', id: gone });
      }
      deps.broadcast({ type: 'html-view', ...HtmlViews.listing(view), reveal: request.reveal });
      const pages = deps.pages();
      // The view as it is listed and announced, so the page that showed it
      // (a project file opened from its tab) lists it at once, whichever of
      // this answer and the broadcast reaches it first.
      const answer: Record<string, unknown> = {
        ...HtmlViews.listing(view),
        url: HtmlViewRoutes.documentUrl(req, view.id),
        pages,
        replaced,
      };
      if (HtmlViewRoutes.flag(req.query.await)) {
        // Nothing loads with no page to load it, or a view added without being shown.
        const outcome = pages > 0 && request.reveal ? await views.awaitLoaded(view.id, waitMs, graceMs) : { loaded: false, errors: [] };
        answer.loaded = outcome.loaded;
        answer.errors = outcome.errors;
      }
      res.json(answer);
    } catch (err) {
      HtmlViewRoutes.refuse(res, err);
    }
  });

  router.get('/html-view', (_req, res) => {
    res.json(views.list());
  });

  router.delete('/html-view', (_req, res) => {
    // Every page an agent showed; a page's open `.html` tab keeps its own.
    const closed = views.clear({ keepTabs: true });
    for (const id of closed) {
      deps.broadcast({ type: 'html-view-closed', id });
    }
    res.json({ closed });
  });

  router.get('/html-view/:id/files/*path', async (req, res) => {
    const view = views.get(req.params.id);
    isolate(req, res, view?.id ?? null);
    try {
      if (!view) {
        throw HtmlViewRoutes.unknown();
      }
      if (view.source.kind !== 'file') {
        throw new HtmlViewError(404, 'This view is HTML the server holds; it has no files beside it.', 'no-files');
      }
      const segments: string[] = Array.isArray(req.params.path) ? req.params.path : [String(req.params.path ?? '')];
      const document = HtmlViewRoutes.resolveDocument(projectPath, view.source.absPath);
      const file = HtmlViewRoutes.resolveSibling(projectPath, document, segments);
      if (file.absPath === document.absPath) {
        await HtmlViewRoutes.sendDocument(res, document);
        return;
      }
      const type = HtmlDocuments.fileType(file.absPath);
      if (!type) {
        throw new HtmlViewError(415, `${path.basename(file.absPath)} is not a file an HTML view loads (styles, scripts, pictures, fonts, JSON).`, 'not-served');
      }
      const stat = HtmlViewRoutes.statFile(file);
      if (stat.size > MAX_FILE_BYTES) {
        throw new HtmlViewError(413, `${file.relPath} is ${stat.size} bytes; a view's file is at most ${MAX_FILE_BYTES}.`, 'too-large');
      }
      res.setHeader('Content-Type', type);
      res.send(await platform.files.readBytesLater(file.absPath));
    } catch (err) {
      HtmlViewRoutes.refuse(res, err);
    }
  });

  router.get('/html-view/:id/', async (req, res) => {
    const view = views.get(req.params.id);
    isolate(req, res, view?.id ?? null);
    try {
      if (!view) {
        throw HtmlViewRoutes.unknown();
      }
      if (view.source.kind === 'inline') {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(HtmlDocuments.withBridge(view.source.html, HtmlDocuments.bridgeScript()));
        return;
      }
      // The file is served from among its siblings, so the page's relative
      // URLs (`style.css`, `img/plot.png`) land on them. The policy's
      // `base-uri 'none'` rules out a <base> element doing it instead.
      const name = encodeURIComponent(path.basename(view.source.absPath));
      res.redirect(302, `${req.baseUrl}/html-view/${view.id}/files/${name}`);
    } catch (err) {
      HtmlViewRoutes.refuse(res, err);
    }
  });

  router.delete('/html-view/:id', (req, res) => {
    if (!views.remove(req.params.id)) {
      HtmlViewRoutes.refuse(res, HtmlViewRoutes.unknown());
      return;
    }
    deps.broadcast({ type: 'html-view-closed', id: req.params.id });
    res.json({ id: req.params.id, closed: true });
  });

  router.post('/html-view/:id/report', (req, res) => {
    try {
      if (!views.get(req.params.id)) {
        throw HtmlViewRoutes.unknown();
      }
      const report = HtmlViewRoutes.parseReport(req.body);
      res.json({ recorded: views.report(req.params.id, report) });
    } catch (err) {
      HtmlViewRoutes.refuse(res, err);
    }
  });

  // Anything else under /api/html-view: refused here, with the isolation
  // headers, rather than falling through to the app's index.html — a frame
  // that navigates itself must not land on the app.
  router.use('/html-view', (req, res) => {
    isolate(req, res, null);
    res.status(404).json({ error: `No HTML view route for ${req.method} ${req.originalUrl}.`, code: 'not-found' });
  });

  return router;
}

/** What `POST /api/html-view` asks, checked. `tab`: a page's `.html` file tab showing its file. */
type ShowRequest = { html?: string; path?: string; title?: string; id?: string; reveal: boolean; tab: boolean };

/** The checks and answers of the HTML view routes. */
export class HtmlViewRoutes {
  /** The body of a show: exactly one of `html` and `path`, the rest optional and of their types. */
  static parseShow(body: unknown): ShowRequest {
    const record = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {};
    const { html, path: file, title, id, reveal, tab } = record;
    const hasHtml = html !== undefined && html !== null;
    const hasPath = file !== undefined && file !== null;
    if (hasHtml === hasPath) {
      throw new HtmlViewError(400, 'Give exactly one of "html" (the page itself) and "path" (a project .html or .htm file).', 'bad-request');
    }
    if (hasHtml && typeof html !== 'string') {
      throw new HtmlViewError(400, '"html" must be a string.', 'bad-request');
    }
    if (hasPath && (typeof file !== 'string' || file.trim() === '')) {
      throw new HtmlViewError(400, '"path" must be a project path.', 'bad-request');
    }
    if (title !== undefined && typeof title !== 'string') {
      throw new HtmlViewError(400, '"title" must be a string.', 'bad-request');
    }
    if (id !== undefined && typeof id !== 'string') {
      throw new HtmlViewError(400, '"id" must be a string.', 'bad-request');
    }
    if (reveal !== undefined && typeof reveal !== 'boolean') {
      throw new HtmlViewError(400, '"reveal" must be true or false.', 'bad-request');
    }
    if (tab !== undefined && typeof tab !== 'boolean') {
      throw new HtmlViewError(400, '"tab" must be true or false.', 'bad-request');
    }
    if (tab === true && !hasPath) {
      throw new HtmlViewError(400, 'A tab\'s view is of a project file: give "path".', 'bad-request');
    }
    return {
      ...(hasHtml ? { html: html as string } : { path: file as string }),
      ...(typeof title === 'string' && title.trim() !== '' ? { title } : {}),
      ...(typeof id === 'string' ? { id } : {}),
      reveal: reveal !== false,
      tab: tab === true,
    };
  }

  /** The body of a report: `loaded`, or `error` with its message. */
  static parseReport(body: unknown): HtmlViewReport {
    const record = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {};
    const version = typeof record.version === 'number' && Number.isInteger(record.version) ? record.version : undefined;
    if (record.type === 'loaded') {
      return { version, type: 'loaded' };
    }
    if (record.type === 'error' && typeof record.message === 'string') {
      return { version, type: 'error', message: record.message };
    }
    throw new HtmlViewError(400, 'A report is { type: "loaded" } or { type: "error", message }.', 'bad-request');
  }

  /**
   * A project `.html` / `.htm` file that exists, through the project's
   * confinement (symlinks resolved): what a file view is of.
   */
  static resolveDocument(projectPath: string, requested: string): Extract<HtmlViewSource, { kind: 'file' }> {
    let file: ProjectFile;
    try {
      file = resolveProjectFile(projectPath, requested);
    } catch (err) {
      throw HtmlViewRoutes.confined(err);
    }
    if (!HtmlDocuments.isDocument(file.absPath)) {
      throw new HtmlViewError(400, `${file.relPath} is not an .html or .htm file.`, 'not-html');
    }
    let stat: FileStat;
    try {
      stat = statOf(file.absPath);
    } catch {
      throw new HtmlViewError(404, `${file.relPath} does not exist.`, 'not-found');
    }
    if (stat.kind !== 'file') {
      throw new HtmlViewError(400, `${file.relPath} is not a file.`, 'not-html');
    }
    return { kind: 'file', absPath: file.absPath, relPath: file.relPath };
  }

  /**
   * The file `segments` names under the folder of a file view's document:
   * no empty, `.` or `..` segment, through the project's confinement, and
   * — symlinks resolved — still inside that folder.
   */
  static resolveSibling(projectPath: string, document: { absPath: string }, segments: readonly string[]): ProjectFile {
    const bad = segments.length === 0 || segments.some(part => part === '' || part === '.' || part === '..'
      || part.includes('/') || part.includes('\\') || part.includes('\0'));
    if (bad) {
      throw new HtmlViewError(400, 'A view\'s file is a plain path under its folder: no "..", no "." and no empty part.', 'bad-path');
    }
    const folder = path.dirname(document.absPath);
    let file: ProjectFile;
    try {
      file = resolveProjectFile(projectPath, path.join(folder, ...segments));
    } catch (err) {
      throw HtmlViewRoutes.confined(err);
    }
    const rel = path.relative(folder, file.absPath);
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new HtmlViewError(403, 'A view loads only files under its own folder.', 'outside-folder');
    }
    return file;
  }

  /** A file view's document, read now, the bridge first in it. */
  static async sendDocument(res: RouteResponse, document: { absPath: string; relPath: string }): Promise<void> {
    const stat = HtmlViewRoutes.statFile(document);
    if (stat.size > MAX_FILE_DOCUMENT_BYTES) {
      throw new HtmlViewError(413, `${document.relPath} is ${stat.size} bytes; a view's document is at most ${MAX_FILE_DOCUMENT_BYTES}.`, 'too-large');
    }
    const html = await platform.files.readTextLater(document.absPath);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(HtmlDocuments.withBridge(html, HtmlDocuments.bridgeScript()));
  }

  /** A file view's name when it was given none: its document's title, else its file name. */
  static titleOfFile(source: { absPath: string }): string {
    try {
      const head = platform.files.readText(source.absPath).slice(0, 64 * 1024);
      return HtmlDocuments.titleOf(head) ?? path.basename(source.absPath);
    } catch {
      return path.basename(source.absPath);
    }
  }

  /**
   * The absolute URL prefixes of view `id`'s files, as the policy's
   * path-limited sources: `http://<host>/api/html-view/<id>/files/`, one per
   * address the page goes by ({@link PublicBases}). None for a Host a source
   * expression cannot hold (an IPv6 literal, anything with more than a name
   * and a port): the page is then lent no files rather than a policy the
   * Host could rewrite.
   */
  static filesSources(req: RouteRequest, id: string): string[] {
    return PublicBases.of(req).map(base => `${base}${req.baseUrl}/html-view/${id}/files/`);
  }

  /**
   * The URL of view `id`'s document. Behind a proxy, the path under the
   * proxy's prefix, which the page resolves against whichever origin it was
   * loaded from; served directly, absolute when the Host allows, else the path.
   */
  static documentUrl(req: RouteRequest, id: string): string {
    const pathname = `${req.baseUrl}/html-view/${id}/`;
    if (PublicBases.announced(req.headers).length > 0) {
      return `${PublicBases.pathPrefix(req.headers)}${pathname}`;
    }
    const [base] = PublicBases.of(req);
    return base === undefined ? pathname : `${base}${pathname}`;
  }

  /** A query flag: `?await=1`, `?await=true`, `?await` alone. */
  static flag(value: unknown): boolean {
    return value === '' || value === '1' || value === 'true';
  }

  /** Answer a refusal: its status and sentence, a confinement as 403, anything else 500. */
  static refuse(res: RouteResponse, err: unknown): void {
    if (err instanceof HtmlViewError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    if (err instanceof ProjectPathError) {
      res.status(403).json({ error: err.message, code: 'outside-project' });
      return;
    }
    res.status(500).json({ error: (err as Error)?.message ?? String(err), code: 'internal' });
  }

  static unknown(): HtmlViewError {
    return new HtmlViewError(404, 'No HTML view has this id: it was closed, let go for a newer one, or the engine restarted.', 'unknown-view');
  }


  private static confined(err: unknown): unknown {
    return err instanceof ProjectPathError ? new HtmlViewError(403, err.message, 'outside-project') : err;
  }

  /** The file's stat, refusing with 404 when it is missing or no file. */
  static statFile(file: { absPath: string; relPath: string }): FileStat {
    let stat: FileStat;
    try {
      stat = statOf(file.absPath);
    } catch {
      throw new HtmlViewError(404, `${file.relPath} does not exist.`, 'not-found');
    }
    if (stat.kind !== 'file') {
      throw new HtmlViewError(404, `${file.relPath} is not a file.`, 'not-found');
    }
    return stat;
  }
}

