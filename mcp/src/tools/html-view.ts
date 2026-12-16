// `show_html` and `close_html`: an HTML page of the agent's in front of the
// user, in the Page panel beside the model (docs/workspace-panels-plan.md,
// 2.9).
//
// Unlike `show_user` these go through the engine, not through a chat: the
// tool posts the page to `/api/html-view`, the engine holds it and tells
// every FluidCAD page open on the workspace, and the page shows it in a
// sandboxed frame. So every host offers them, the standalone server as well
// as the in-app chat. They write no file and change no model: class
// `edit-session`, the view state of the session.
//
// The engine isolates the page (an opaque origin, no connections, no network
// unless the project allows it); this file only checks what it can before
// asking, and turns the engine's answer into what the agent reads.

import { z } from 'zod';
import type { FluidCadClient } from '../client.ts';
import { err, ok, type ToolResult } from '../types.ts';
import { resolveClient, type WorkspaceArg } from './inspection.ts';

export const SHOW_HTML_TOOL = 'show_html';
export const CLOSE_HTML_TOOL = 'close_html';

/**
 * The most inline HTML one view holds, in UTF-8 bytes (1 MiB): the engine's
 * own limit (`HtmlViews.MAX_HTML_BYTES`, server/src/html-view/html-views.ts),
 * mirrored so a page over it is refused before it is sent. A test holds the
 * two in step.
 */
export const MAX_HTML_BYTES = 1024 * 1024;

/**
 * How long the engine waits for a page to say it loaded the view, and the
 * errors it threw (`HTML_VIEW_REPORT_WAIT_MS`, server/src/routes/html-view.ts),
 * as the description tells it.
 */
export const HTML_REPORT_WAIT_SECONDS = 1.5;

export const SHOW_HTML_TITLE = 'Show an HTML page to the user beside the model';
export const CLOSE_HTML_TITLE = 'Close HTML pages shown beside the model';

/**
 * `show_html`'s description. The skill (`skills/fluidcad/SKILL.md`, "A page
 * beside the model: `show_html`") and the in-app preamble
 * (`agent/src/instructions.ts`) say the same: what it is for, the isolation,
 * the limit, `id`, and when not to call it.
 */
export const SHOW_HTML_DESCRIPTION = [
  'Shows an HTML page you write to the user, in the Page panel beside the model in their FluidCAD window: a table (a bill of ' +
    'materials, measurements), a chart (a parameter sweep), a report, a comparison of variants. The page is `html` (the document ' +
    'itself) or `path` (a workspace .html or .htm file, read from disk; the panel reloads it when the file changes): exactly one. ' +
    'It writes no file and changes no model.',
  'Do NOT call it by default: most answers belong in the chat. Call it when the content is clearer as a page than as text: a ' +
    'table too wide or long for the chat, a chart, a report the user keeps beside the model. Do not call it for what fits in a ' +
    'few lines of chat, after every edit, to show the model itself (the user sees the viewport), or to ask something: the page ' +
    'cannot answer you.',
  'The page is isolated: a sandboxed frame with no access to FluidCAD, the workspace, cookies or storage, and no network (a CDN ' +
    'script, a remote image or font, fetch and WebSocket all fail). Write self-contained HTML: inline <style> and <script>, ' +
    'pictures as `data:` URLs or inline SVG. It starts bare: none of the app\'s styles reach it, so carry your own CSS (font, ' +
    'colours, table borders). A `path` page also loads files from its own folder and below: .css, classic <script src> and ' +
    'pictures (not type="module" scripts, not font files, and no fetch of JSON). Links to other pages do not work (following ' +
    'one takes the page down): print a URL as text the user can copy.',
  `\`html\` is at most ${MAX_HTML_BYTES} bytes (1 MiB); for more, write the page to a workspace .html file with write_file and ` +
    'show it by `path`. Pass the `id` an earlier call returned to update that page in place, rather than piling up pages; an id ' +
    'the engine no longer holds gets a new one. `title` names it in the panel (default: the document\'s <title>). The engine ' +
    'keeps at most 20 pages (the oldest goes first) and forgets them all when it restarts.',
  `Result: \`{ id, title, shown, errors }\`. \`shown\` is true when a FluidCAD window open on the workspace loaded the page ` +
    `within ${HTML_REPORT_WAIT_SECONDS} s: it is on screen. False means none did: no FluidCAD window is open on this workspace ` +
    '(or it was slower than that). The page is still kept, under "Page" in the window\'s Quick Find once one is open: tell the ' +
    'user so rather than calling again. `errors` are what the page reported while loading and just after: script errors, ' +
    'unhandled rejections, and loads its isolation blocked. Fix them and show it again under the same `id`. You cannot see ' +
    'the page (no screenshot reaches it); `errors` is the only feedback.',
].join('\n\n');

/** `close_html`'s description. */
export const CLOSE_HTML_DESCRIPTION = [
  'Closes pages shown with show_html: the one `id` names, or, without `id`, every page shown with show_html that the ' +
    'workspace\'s engine holds (other agents\' too; an .html file the user has open in a tab of its own stays). The Page panel ' +
    'closes when no page is left. It writes no file.',
  'Call it when a page you showed is wrong or no longer true and the user should not read it, or when the user asks. It is no ' +
    'chore after showing one: the engine keeps at most 20 pages, the oldest going first, and forgets them when it restarts. To ' +
    'change a page, show it again under its `id` instead.',
  'Result: `{ closed: [ids] }`. An `id` the engine does not hold (closed already, let go for newer pages, or the engine ' +
    'restarted) is a `not-found` error.',
].join('\n\n');

export const showHtmlInputSchema = {
  html: z
    .string()
    .optional()
    .describe('The page: an HTML document (or a fragment), self-contained, at most 1 MiB. Give this or `path`, not both.'),
  path: z
    .string()
    .min(1)
    .optional()
    .describe('A workspace .html or .htm file to show instead of `html`: absolute, or relative to the workspace root.'),
  title: z
    .string()
    .optional()
    .describe('The name the panel shows for the page. Default: the document\'s <title>, else the file name, else "Page".'),
  id: z
    .string()
    .min(1)
    .optional()
    .describe('The `id` an earlier show_html returned: that page is replaced in place. Omit for a new page.'),
};

export const closeHtmlInputSchema = {
  id: z
    .string()
    .min(1)
    .optional()
    .describe('The `id` show_html returned. Omit to close every page.'),
};

export type ShowHtmlInput = WorkspaceArg & { html?: string; path?: string; title?: string; id?: string };

/**
 * What `show_html` answers. `shown`: a page open on the workspace said it
 * loaded the view in time. `errors`: what the frame threw, as it reported it.
 */
export type ShowHtmlOutput = { id: string; title: string; shown: boolean; errors: string[] };

export type CloseHtmlInput = WorkspaceArg & { id?: string };

export type CloseHtmlOutput = { closed: string[] };

/** What the engine's HTML view routes answer, read whatever the status. */
type EngineAnswer = { statusCode: number; text: string; body: Record<string, unknown> | null };

/** The two tools' handlers, and the checks and answers they share. */
export class HtmlViewTools {
  /**
   * Show a page: checked here (exactly one of `html` and `path`, the size),
   * then posted with `?await=1`, so the engine answers once a page loaded it
   * or the wait ran out, in one round trip.
   */
  static async show(input: ShowHtmlInput): Promise<ToolResult<ShowHtmlOutput>> {
    const refused = HtmlViewTools.checkShow(input);
    if (refused) {
      return refused;
    }
    const body = {
      ...(input.html !== undefined ? { html: input.html } : { path: input.path }),
      ...(input.title !== undefined && input.title.trim() !== '' ? { title: input.title } : {}),
      ...(input.id !== undefined ? { id: input.id } : {}),
    };
    const answer = await HtmlViewTools.ask(input, (client) => client.postRaw('/api/html-view?await=1', body));
    if (answer.ok === false) {
      return answer;
    }
    const { statusCode, body: shown } = answer.data;
    if (statusCode >= 400) {
      return HtmlViewTools.refusal(answer.data);
    }
    if (!shown || typeof shown.id !== 'string') {
      return err('internal', 'The engine answered the page without its id.');
    }
    return ok({
      id: shown.id,
      title: typeof shown.title === 'string' ? shown.title : '',
      shown: shown.loaded === true,
      errors: Array.isArray(shown.errors) ? shown.errors.filter((e): e is string => typeof e === 'string') : [],
    });
  }

  /** Close the page `id` names, or every page the engine holds. */
  static async close(input: CloseHtmlInput): Promise<ToolResult<CloseHtmlOutput>> {
    const id = input.id;
    if (id !== undefined && (typeof id !== 'string' || id.trim() === '')) {
      return err('invalid-input', '`id` must be the id show_html returned; omit it to close every page.');
    }
    const route = id === undefined ? '/api/html-view' : `/api/html-view/${encodeURIComponent(id)}`;
    const answer = await HtmlViewTools.ask(input, (client) => client.deleteRaw(route));
    if (answer.ok === false) {
      return answer;
    }
    const { statusCode, body } = answer.data;
    if (statusCode >= 400) {
      return HtmlViewTools.refusal(answer.data);
    }
    if (id !== undefined) {
      return ok({ closed: [id] });
    }
    const closed = Array.isArray(body?.closed) ? body.closed.filter((c): c is string => typeof c === 'string') : [];
    return ok({ closed });
  }

  /**
   * What is wrong with a show before anything is sent: both or neither of
   * `html` and `path`, or `html` over {@link MAX_HTML_BYTES}. Null when
   * nothing is.
   */
  static checkShow(input: ShowHtmlInput): ToolResult<never> | null {
    const hasHtml = input.html !== undefined && input.html !== null;
    const hasPath = input.path !== undefined && input.path !== null;
    if (hasHtml === hasPath) {
      return err('invalid-input', 'Give exactly one of `html` (the page itself) and `path` (a workspace .html or .htm file).');
    }
    if (hasHtml && typeof input.html !== 'string') {
      return err('invalid-input', '`html` must be a string: the page\'s HTML.');
    }
    if (hasPath && (typeof input.path !== 'string' || input.path.trim() === '')) {
      return err('invalid-input', '`path` must be a workspace .html or .htm file.');
    }
    if (hasHtml) {
      const size = Buffer.byteLength(input.html!, 'utf8');
      if (size > MAX_HTML_BYTES) {
        return err(
          'invalid-input',
          `\`html\` is ${size} bytes; show_html takes at most ${MAX_HTML_BYTES} bytes (1 MiB). ` +
            'Write the page to a workspace .html file with write_file and show it by `path`.',
          { bytes: size, limit: MAX_HTML_BYTES },
        );
      }
    }
    return null;
  }

  /**
   * A refusal of the engine's as a tool error in its own words: a request it
   * cannot take (a body it refuses, a path outside the workspace or not
   * HTML, a page too large) is `invalid-input`, a file or page it does not
   * have `not-found`. An engine with no HTML view routes says so.
   */
  static refusal(answer: EngineAnswer): ToolResult<never> {
    const { statusCode, text, body } = answer;
    const message = typeof body?.error === 'string' && body.error !== '' ? body.error : null;
    const details = { statusCode, ...(typeof body?.code === 'string' ? { code: body.code } : {}) };
    if (message === null) {
      if (statusCode === 404) {
        return err('not-found', 'This FluidCAD engine has no HTML views: it predates them. Update FluidCAD to show pages.', details);
      }
      return err('http-error', `HTTP ${statusCode}: ${text.slice(0, 200)}`, details);
    }
    if (statusCode === 400 || statusCode === 403 || statusCode === 413) {
      return err('invalid-input', message, details);
    }
    if (statusCode === 404) {
      return err('not-found', message, details);
    }
    return err('http-error', `HTTP ${statusCode}: ${message}`, details);
  }

  /** One request to the workspace's engine, its answer read as JSON when it is. */
  private static async ask(
    input: WorkspaceArg,
    send: (client: FluidCadClient) => Promise<{ statusCode: number; data: Buffer }>,
  ): Promise<ToolResult<EngineAnswer>> {
    const resolved = resolveClient(input);
    if (resolved.ok === false) {
      return resolved;
    }
    const { client } = resolved.data;
    try {
      const raw = await send(client);
      const text = raw.data.toString('utf8');
      let body: Record<string, unknown> | null = null;
      try {
        const parsed = JSON.parse(text);
        body = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
      } catch {
        // Not JSON: the status says the rest.
      }
      return ok({ statusCode: raw.statusCode, text, body });
    } catch (e) {
      return err('internal', e instanceof Error ? e.message : String(e));
    } finally {
      await client.close().catch(() => {});
    }
  }
}
