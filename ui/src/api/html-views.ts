// HTML views: the pages agents show in the Page workspace and the pages of
// `.html` files' tabs.

import type { HtmlViewAgainRequest, HtmlViewEntry, HtmlViewFileRequest, HtmlViewReport } from '../workspace/html-view-workspace';
import { engineFetch } from '../engine-transport/engine-transport';
import { JSON_HEADERS } from './internal/http';

/** The HTML views the server holds, the newest first (`GET /api/html-view`). Throws when it cannot be read. */
export async function listHtmlViews(): Promise<HtmlViewEntry[]> {
  const res = await engineFetch('api/html-view');
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const body = await res.json();
  return Array.isArray(body) ? body : [];
}

/**
 * Show a project `.html` / `.htm` file as its tab's view (`POST
 * /api/html-view` with its path and `tab`): the page of the file whose tab
 * is active. The server keeps one such view per file, replaced in place,
 * and answers it as it lists it. Throws, with the server's sentence when it
 * gave one, when the file cannot be shown (gone, too large, outside the
 * project).
 */
export function showHtmlFile(request: HtmlViewFileRequest): Promise<HtmlViewEntry> {
  return postHtmlView(request);
}

/**
 * Show an agent's page again (`POST /api/html-view` with the page as its
 * `show_html` call gave it): what the eye on the call's chat card asks for
 * once the server let the page go. The server holds it as a new view, under
 * a new id, and answers it as it lists it. Throws, with the server's
 * sentence when it gave one, when the page cannot be shown (its file gone,
 * too large, outside the project).
 */
export function showHtmlViewAgain(request: HtmlViewAgainRequest): Promise<HtmlViewEntry> {
  return postHtmlView(request);
}

async function postHtmlView(request: HtmlViewFileRequest | HtmlViewAgainRequest): Promise<HtmlViewEntry> {
  const res = await engineFetch('api/html-view', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(request),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(typeof body?.error === 'string' && body.error !== '' ? body.error : `HTTP ${res.status}`);
  }
  return body;
}

/**
 * What a view's frame said — it loaded, a script error — passed to the
 * server (`POST /api/html-view/:id/report`), which answers an agent's
 * `show_html` with it. A refusal (the view gone) is no error here.
 */
export async function reportHtmlView(id: string, report: HtmlViewReport): Promise<void> {
  await engineFetch(`api/html-view/${encodeURIComponent(id)}/report`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(report),
  });
}
