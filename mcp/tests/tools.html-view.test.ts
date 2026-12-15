// `show_html` and `close_html` end to end, short of a browser: the MCP tools
// call the real `/api/html-view` routes over a real HtmlViews, and the test
// plays the FluidCAD page that shows the view — it hears the `html-view`
// broadcast and reports what its frame said, as the Page panel does.

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createHtmlViewRouter } from '../../server/src/routes/html-view.ts';
import { HtmlViews } from '../../server/src/html-view/html-views.ts';
import type { UIHtmlViewClosedMessage, UIHtmlViewMessage } from '../../server/src/ws-protocol.ts';
import { buildServer, TOOL_CLASSES } from '../src/server.ts';
import { CLOSE_HTML_DESCRIPTION, MAX_HTML_BYTES, SHOW_HTML_DESCRIPTION } from '../src/tools/html-view.ts';
import type { RegistryEntry } from '../src/types.ts';

/** How the page the test plays answers a view: when it reports `loaded`, and the errors before and after. */
type PageScript = { loadAfterMs: number; errorsBefore?: string[]; errorsAfter?: { afterMs: number; message: string }[] } | null;

let httpServer: http.Server;
let workspace: string;
let views: HtmlViews;
let pinned: RegistryEntry;
let sent: (UIHtmlViewMessage | UIHtmlViewClosedMessage)[];
/** Pages connected to the engine; null script: none answers (a page that never loads). */
let pages: number;
let page: PageScript;
let requests: { method: string; url: string }[];

/** The page: a shown view loads after a moment, with what errors the script says. */
function playPage(msg: UIHtmlViewMessage | UIHtmlViewClosedMessage): void {
  if (msg.type !== 'html-view' || !msg.reveal || pages === 0 || page === null) {
    return;
  }
  const { id, version } = msg;
  const script = page;
  setTimeout(() => {
    for (const message of script.errorsBefore ?? []) {
      views.report(id, { version, type: 'error', message });
    }
    views.report(id, { version, type: 'loaded' });
    for (const late of script.errorsAfter ?? []) {
      setTimeout(() => views.report(id, { version, type: 'error', message: late.message }), late.afterMs);
    }
  }, script.loadAfterMs);
}

async function connectClient(server: ReturnType<typeof buildServer>): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  await client.connect(clientTransport);
  return client;
}

/** Call a tool on a server pinned to the engine: the payload, and whether it is an error. */
async function call(name: string, args: Record<string, unknown>): Promise<{ isError: boolean; payload: any }> {
  const server = buildServer({ pinnedWorkspace: pinned });
  const client = await connectClient(server);
  try {
    const result = await client.callTool({ name, arguments: args });
    return { isError: result.isError === true, payload: JSON.parse((result.content as { text: string }[])[0].text) };
  } finally {
    await client.close();
    await server.close();
  }
}

beforeAll(async () => {
  workspace = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-mcp-html-view-')));
  views = new HtmlViews();
  const app = express();
  app.use((req, _res, next) => {
    requests.push({ method: req.method, url: req.url });
    next();
  });
  app.use(express.json({ limit: '50mb' }));
  app.use('/api', createHtmlViewRouter({
    workspacePath: workspace,
    views,
    broadcast: (msg) => {
      sent.push(msg);
      playPage(msg);
    },
    pages: () => pages,
    // The server's own: 1.5 s, and 300 ms of grace after the load.
    reportWaitMs: 400,
    reportGraceMs: 100,
  }));
  httpServer = http.createServer(app);
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
  const port = (httpServer.address() as { port: number }).port;
  pinned = { workspacePath: workspace, port, pid: process.pid, version: '0.0.46', startedAt: 'x' };
});

afterAll(async () => {
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  fs.rmSync(workspace, { recursive: true, force: true });
});

beforeEach(() => {
  views.clear();
  sent = [];
  requests = [];
  pages = 1;
  page = { loadAfterMs: 10 };
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('the html view tools', () => {
  it('are offered by every host, the standalone server too, as session edits with the workspace argument', async () => {
    const server = buildServer();
    const client = await connectClient(server);
    try {
      const { tools } = await client.listTools();
      const show = tools.find((t) => t.name === 'show_html')!;
      const close = tools.find((t) => t.name === 'close_html')!;
      expect(Object.keys(show.inputSchema.properties ?? {}).sort()).toEqual(['html', 'id', 'path', 'title', 'workspace']);
      expect(show.inputSchema.required ?? []).toEqual([]);
      expect(Object.keys(close.inputSchema.properties ?? {}).sort()).toEqual(['id', 'workspace']);
      for (const tool of [show, close]) {
        expect(tool.annotations, tool.name).toEqual({ readOnlyHint: false, destructiveHint: false });
        expect(TOOL_CLASSES[tool.name], tool.name).toBe('edit-session');
      }
      expect(show.description).toBe(SHOW_HTML_DESCRIPTION);
      expect(close.description).toBe(CLOSE_HTML_DESCRIPTION);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('says what a page is for, that it is isolated, the limit, the id, when not to call it and what comes back', () => {
    // What for.
    expect(SHOW_HTML_DESCRIPTION).toContain('a table (a bill of materials, measurements), a chart (a parameter sweep), a report, a comparison of variants');
    // Isolated and self-contained.
    expect(SHOW_HTML_DESCRIPTION).toContain('The page is isolated');
    expect(SHOW_HTML_DESCRIPTION).toContain('no network');
    expect(SHOW_HTML_DESCRIPTION).toContain('Write self-contained HTML: inline <style> and <script>, pictures as `data:` URLs or inline SVG');
    expect(SHOW_HTML_DESCRIPTION).toContain('It starts bare');
    expect(SHOW_HTML_DESCRIPTION).toContain('print a URL as text the user can copy');
    // The limit, and id.
    expect(SHOW_HTML_DESCRIPTION).toContain('`html` is at most 1048576 bytes (1 MiB)');
    expect(SHOW_HTML_DESCRIPTION).toContain('to update that page in place');
    // When not.
    expect(SHOW_HTML_DESCRIPTION).toContain('Do NOT call it by default');
    expect(SHOW_HTML_DESCRIPTION).toContain('for what fits in a few lines of chat, after every edit, to show the model itself');
    expect(SHOW_HTML_DESCRIPTION).toContain('the page cannot answer you');
    // The answer.
    expect(SHOW_HTML_DESCRIPTION).toContain('`{ id, title, shown, errors }`');
    expect(SHOW_HTML_DESCRIPTION).toContain('no FluidCAD window is open on this workspace');
    expect(SHOW_HTML_DESCRIPTION).toContain('You cannot see the page');
  });

  it('holds its size limit in step with the engine\'s', () => {
    expect(MAX_HTML_BYTES).toBe(HtmlViews.MAX_HTML_BYTES);
  });

  describe('show_html', () => {
    it('refuses both and neither of html and path before asking the engine', async () => {
      for (const args of [{}, { title: 'x' }, { html: '<p>x</p>', path: 'a.html' }]) {
        const { isError, payload } = await call('show_html', args);
        expect(isError, JSON.stringify(args)).toBe(true);
        expect(payload.code).toBe('invalid-input');
        expect(payload.message).toContain('exactly one of `html`');
      }
      expect(requests).toEqual([]);
      expect(views.size).toBe(0);
    });

    it('refuses html over the limit, naming it, before asking the engine: counted in UTF-8 bytes', async () => {
      const over = await call('show_html', { html: 'x'.repeat(MAX_HTML_BYTES + 1) });
      expect(over.isError).toBe(true);
      expect(over.payload.code).toBe('invalid-input');
      expect(over.payload.message).toContain('at most 1048576 bytes (1 MiB)');
      expect(over.payload.message).toContain('show it by `path`');
      // Fewer characters than the limit, more bytes.
      const wide = await call('show_html', { html: 'é'.repeat(MAX_HTML_BYTES / 2 + 1) });
      expect(wide.isError).toBe(true);
      expect(wide.payload.message).toContain(`\`html\` is ${MAX_HTML_BYTES + 2} bytes`);
      expect(requests).toEqual([]);
      // At the limit: shown.
      expect((await call('show_html', { html: 'x'.repeat(MAX_HTML_BYTES) })).isError).toBe(false);
    });

    it('answers { id, title, shown, errors } for a page a window loaded', async () => {
      const { isError, payload } = await call('show_html', { html: '<title>Bill of materials</title><table><tr><td>M3 screw</td><td>4</td></tr></table>' });
      expect(isError).toBe(false);
      expect(payload).toEqual({ id: expect.stringMatching(UUID), title: 'Bill of materials', shown: true, errors: [] });
      // Revealed, and asked with ?await=1: one round trip.
      expect(sent).toEqual([expect.objectContaining({ type: 'html-view', id: payload.id, reveal: true })]);
      expect(requests).toEqual([{ method: 'POST', url: '/api/html-view?await=1' }]);
    });

    it('passes the errors the page threw on: before its load, and just after it', async () => {
      page = {
        loadAfterMs: 10,
        errorsBefore: ['ReferenceError: Chart is not defined (line 12)'],
        errorsAfter: [{ afterMs: 20, message: 'TypeError: Cannot read properties of undefined (reading \'length\') (line 30)' }],
      };
      const { isError, payload } = await call('show_html', { html: '<script>setTimeout(() => rows.length, 0)</script>', title: 'Sweep' });
      expect(isError).toBe(false);
      expect(payload).toEqual({
        id: expect.stringMatching(UUID),
        title: 'Sweep',
        shown: true,
        errors: [
          'ReferenceError: Chart is not defined (line 12)',
          'TypeError: Cannot read properties of undefined (reading \'length\') (line 30)',
        ],
      });
    });

    it('answers shown: false with no page connected, at once, and keeps the page', async () => {
      pages = 0;
      const started = Date.now();
      const { isError, payload } = await call('show_html', { html: '<p>x</p>', title: 'Report' });
      expect(isError).toBe(false);
      expect(payload).toEqual({ id: expect.stringMatching(UUID), title: 'Report', shown: false, errors: [] });
      expect(Date.now() - started).toBeLessThan(300);
      expect(views.get(payload.id)).not.toBeNull();
    });

    it('answers shown: false when a page is connected but never says it loaded, after the wait', async () => {
      page = null;
      const { payload } = await call('show_html', { html: '<p>x</p>' });
      expect(payload).toMatchObject({ title: 'Page', shown: false, errors: [] });
    });

    it('updates a page in place by id; an id the engine does not hold gets a new one', async () => {
      const first = (await call('show_html', { html: '<p>one</p>', title: 'Sweep' })).payload;
      const again = (await call('show_html', { html: '<p>two</p>', title: 'Sweep', id: first.id })).payload;
      expect(again).toEqual({ id: first.id, title: 'Sweep', shown: true, errors: [] });
      expect(views.size).toBe(1);
      expect(views.get(first.id)?.version).toBe(2);
      const fresh = (await call('show_html', { html: '<p>three</p>', id: 'not-an-id' })).payload;
      expect(fresh.id).not.toBe('not-an-id');
      expect(fresh.id).toMatch(UUID);
      expect(views.size).toBe(2);
    });

    it('shows a workspace file by path, and passes the engine\'s refusals on in its words', async () => {
      fs.mkdirSync(path.join(workspace, 'reports'), { recursive: true });
      fs.writeFileSync(path.join(workspace, 'reports', 'bom.html'), '<!doctype html><title>BOM</title><p>parts</p>');
      fs.writeFileSync(path.join(workspace, 'notes.txt'), 'x');
      const shown = await call('show_html', { path: path.join(workspace, 'reports', 'bom.html') });
      expect(shown.payload).toEqual({ id: expect.stringMatching(UUID), title: 'BOM', shown: true, errors: [] });
      expect((await call('show_html', { path: 'reports/bom.html' })).payload.title).toBe('BOM');

      const outside = await call('show_html', { path: path.join(os.tmpdir(), 'elsewhere.html') });
      expect(outside).toMatchObject({ isError: true, payload: { code: 'invalid-input', details: { statusCode: 403, code: 'outside-workspace' } } });
      const text = await call('show_html', { path: 'notes.txt' });
      expect(text).toMatchObject({ isError: true, payload: { code: 'invalid-input', message: 'notes.txt is not an .html or .htm file.' } });
      const missing = await call('show_html', { path: 'missing.html' });
      expect(missing).toMatchObject({ isError: true, payload: { code: 'not-found', message: 'missing.html does not exist.' } });
    });
  });

  describe('close_html', () => {
    it('closes the page an id names, and says so', async () => {
      const a = (await call('show_html', { html: '<p>a</p>' })).payload.id;
      const b = (await call('show_html', { html: '<p>b</p>' })).payload.id;
      sent = [];
      expect(await call('close_html', { id: a })).toEqual({ isError: false, payload: { closed: [a] } });
      expect(views.get(a)).toBeNull();
      expect(views.get(b)).not.toBeNull();
      expect(sent).toEqual([{ type: 'html-view-closed', id: a }]);
    });

    it('refuses an id the engine does not hold as not-found', async () => {
      const { isError, payload } = await call('close_html', { id: '9b2f3c1e-0000-4000-8000-000000000000' });
      expect(isError).toBe(true);
      expect(payload.code).toBe('not-found');
      expect(payload.message).toContain('No HTML view has this id');
    });

    it('closes every page without an id', async () => {
      const a = (await call('show_html', { html: '<p>a</p>' })).payload.id;
      const b = (await call('show_html', { html: '<p>b</p>' })).payload.id;
      expect(await call('close_html', {})).toEqual({ isError: false, payload: { closed: [a, b] } });
      expect(views.size).toBe(0);
      expect(await call('close_html', {})).toEqual({ isError: false, payload: { closed: [] } });
    });
  });

  it('says an engine without HTML views predates them', async () => {
    const old = http.createServer((_req, res) => {
      res.writeHead(404, { 'content-type': 'text/html' });
      res.end('<pre>Cannot POST /api/html-view</pre>');
    });
    await new Promise<void>((resolve) => old.listen(0, '127.0.0.1', () => resolve()));
    const saved = pinned;
    pinned = { ...pinned, port: (old.address() as { port: number }).port };
    try {
      const { isError, payload } = await call('show_html', { html: '<p>x</p>' });
      expect(isError).toBe(true);
      expect(payload).toMatchObject({ code: 'not-found', message: expect.stringContaining('predates them') });
    } finally {
      pinned = saved;
      await new Promise<void>((resolve) => old.close(() => resolve()));
    }
  });
});
