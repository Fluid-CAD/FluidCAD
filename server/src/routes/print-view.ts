import { Router, type RouteResponse } from '../http/router.ts';
import { HtmlDocuments } from '../html-view/html-document.ts';
import { HtmlViewError } from '../html-view/html-views.ts';
import { PrintDocuments, PrintViews } from '../html-view/print-views.ts';
import { HtmlViewRoutes } from './html-view.ts';

export type PrintViewRouterDeps = {
  views: PrintViews;
};

/**
 * Print views (workspace plan 3.3.1): a document a workspace hands over to
 * be printed, served as a page of its own so it prints alone, with its own
 * `@page` rules, and runs none of its own scripts.
 *
 * | Route | |
 * |---|---|
 * | `POST /api/print-view` | `{ html, title? }` → `{ id }`; 413 past 4 MiB. `title` goes in as `<title>` when the document has none |
 * | `GET /api/print-view/:id` | the document, the print script first in it, with a nonce of this answer's own |
 * | `DELETE /api/print-view/:id` | the print is over: forget the document → `{ id, closed: true }` |
 *
 * Every answer under `/api/print-view/` carries the headers of
 * {@link HtmlDocuments.printHeaders}: the HTML view's sandbox and closed
 * connections, modals allowed for `print()`, and scripts only by the nonce
 * the server put on its own script. A refusal runs no script at all.
 */
export function createPrintViewRouter(deps: PrintViewRouterDeps): Router {
  const router = new Router();
  const { views } = deps;

  /** The isolation headers of an answer: the policy with `nonce`, or none for an answer that is no document. */
  const isolate = (res: RouteResponse, nonce: string | null) => {
    for (const [name, value] of Object.entries(HtmlDocuments.printHeaders(nonce))) {
      res.setHeader(name, value);
    }
  };

  router.post('/print-view', (req, res) => {
    try {
      const request = PrintViewRoutes.parse(req.body);
      const view = views.add(request);
      res.json({ id: view.id });
    } catch (err) {
      HtmlViewRoutes.refuse(res, err);
    }
  });

  router.get('/print-view/:id', (req, res) => {
    const view = views.get(req.params.id);
    if (!view) {
      isolate(res, null);
      HtmlViewRoutes.refuse(res, PrintViewRoutes.unknown());
      return;
    }
    const nonce = PrintDocuments.nonce();
    isolate(res, nonce);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(PrintDocuments.compose(view, nonce));
  });

  router.delete('/print-view/:id', (req, res) => {
    if (!views.remove(req.params.id)) {
      HtmlViewRoutes.refuse(res, PrintViewRoutes.unknown());
      return;
    }
    res.json({ id: req.params.id, closed: true });
  });

  // Anything else under /api/print-view: refused here, with the isolation
  // headers, rather than falling through to the app's index.html. A print
  // frame that navigates itself must not land on the app.
  router.use('/print-view', (req, res) => {
    isolate(res, null);
    res.status(404).json({ error: `No print view route for ${req.method} ${req.originalUrl}.`, code: 'not-found' });
  });

  return router;
}

/** The checks of the print view routes. */
export class PrintViewRoutes {
  /** The body of `POST /api/print-view`: `html` a string, `title` a string when given. */
  static parse(body: unknown): { html: string; title: string | null } {
    const record = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {};
    const { html, title } = record;
    if (typeof html !== 'string') {
      throw new HtmlViewError(400, '"html" must be the document to print, as a string.', 'bad-request');
    }
    if (title !== undefined && title !== null && typeof title !== 'string') {
      throw new HtmlViewError(400, '"title" must be a string.', 'bad-request');
    }
    return { html, title: typeof title === 'string' ? title : null };
  }

  static unknown(): HtmlViewError {
    return new HtmlViewError(404, 'No print view has this id: it was printed, it expired, or the engine restarted.', 'unknown-print-view');
  }
}
