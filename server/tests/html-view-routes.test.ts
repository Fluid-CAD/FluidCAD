import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import express from 'express';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createHostGuard } from '../src/host-guard.ts';
import { createHtmlViewRouter } from '../src/routes/html-view.ts';
import { HtmlDocuments } from '../src/html-view/html-document.ts';
import { HtmlViews } from '../src/html-view/html-views.ts';
import type { UIHtmlViewClosedMessage, UIHtmlViewMessage } from '../src/ws-protocol.ts';

// HTML views (docs/workspace-panels-plan.md, 2.9, WP H.1): a page shown in
// the Page panel, served under /api/html-view/<id>/ so it can show anything
// and reach nothing. A header test is not proof of isolation — the probe page
// (fixtures/html-view-probe/probe.html) is, in a real browser — but every
// answer must carry the headers that make it so, the bridge must come first,
// and the routes must hold the workspace's confinement and the limits.

const PROBE = path.join(import.meta.dirname, 'fixtures', 'html-view-probe');

let server: http.Server;
let port: number;
let workspace: string;
let views: HtmlViews;
let sent: (UIHtmlViewMessage | UIHtmlViewClosedMessage)[];
let pages: number;

type Answer = { status: number; headers: http.IncomingHttpHeaders; text: string; body: any };

/** A request sent as written: the path is not normalized (`..` stays), and the Host can be anything. */
function request(method: string, pathname: string, options: { body?: unknown; host?: string } = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const payload = options.body === undefined ? undefined : JSON.stringify(options.body);
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path: pathname,
      headers: {
        host: options.host ?? `127.0.0.1:${port}`,
        ...(payload !== undefined ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}),
      },
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let body: any = null;
        try {
          body = JSON.parse(text);
        } catch {
          body = null;
        }
        resolve({ status: res.statusCode ?? 0, headers: res.headers, text, body });
      });
    });
    req.on('error', reject);
    if (payload !== undefined) {
      req.write(payload);
    }
    req.end();
  });
}

const show = (body: unknown, query = '') => request('POST', `/api/html-view${query}`, { body });

/** The CSP of an answer, as directive → sources. */
function policyOf(answer: Answer): Map<string, string[]> {
  const value = String(answer.headers['content-security-policy'] ?? '');
  return new Map(value.split(';').map(part => part.trim()).filter(Boolean).map((part) => {
    const [directive, ...sources] = part.split(/\s+/);
    return [directive, sources] as [string, string[]];
  }));
}

/** What every answer about a view carries, whatever its status. */
function expectIsolated(answer: Answer, label: string): void {
  const policy = policyOf(answer);
  expect(policy.get('sandbox'), label).toEqual(['allow-scripts', 'allow-forms']);
  expect(String(answer.headers['content-security-policy']), label).not.toContain('allow-same-origin');
  expect(policy.get('default-src'), label).toEqual(["'none'"]);
  expect(policy.get('connect-src'), label).toEqual(["'none'"]);
  expect(policy.get('frame-src'), label).toEqual(["'none'"]);
  expect(policy.get('form-action'), label).toEqual(["'none'"]);
  expect(policy.get('base-uri'), label).toEqual(["'none'"]);
  expect(answer.headers['x-content-type-options'], label).toBe('nosniff');
  expect(answer.headers['cache-control'], label).toBe('no-store');
}

function writeFile(rel: string, content: string | Buffer): string {
  const abs = path.join(workspace, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return abs;
}

describe('HTML view routes', () => {
  beforeAll(async () => {
    workspace = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-html-view-')));
    const app = express();
    // As index.ts mounts every route: behind the host guard.
    app.use(createHostGuard('127.0.0.1'));
    app.use(express.json({ limit: '50mb' }));
    views = new HtmlViews();
    app.use('/api', createHtmlViewRouter({
      workspacePath: workspace,
      views,
      broadcast: msg => sent.push(msg),
      pages: () => pages,
      reportWaitMs: 300,
      reportGraceMs: 100,
    }));
    server = http.createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    port = typeof address === 'object' && address ? address.port : 0;
  });

  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  beforeEach(() => {
    views.clear();
    sent = [];
    pages = 1;
    for (const entry of fs.readdirSync(workspace)) {
      fs.rmSync(path.join(workspace, entry), { recursive: true, force: true });
    }
  });

  describe('the headers', () => {
    it('every answer about a view carries the sandbox, no connections and no same origin: documents, files and refusals', async () => {
      fs.cpSync(PROBE, path.join(workspace, 'probe'), { recursive: true });
      const inline = await show({ html: '<p>hi</p>' });
      const file = await show({ path: 'probe/probe.html' });
      const answers: [string, Answer][] = [
        ['inline document', await request('GET', `/api/html-view/${inline.body.id}/`)],
        ['file document redirect', await request('GET', `/api/html-view/${file.body.id}/`)],
        ['file document', await request('GET', `/api/html-view/${file.body.id}/files/probe.html`)],
        ['sibling css', await request('GET', `/api/html-view/${file.body.id}/files/probe.css`)],
        ['sibling png', await request('GET', `/api/html-view/${file.body.id}/files/probe.png`)],
        ['unknown id', await request('GET', '/api/html-view/00000000-0000-4000-8000-000000000000/')],
        ['unknown file', await request('GET', `/api/html-view/${file.body.id}/files/missing.css`)],
        ['escape', await request('GET', `/api/html-view/${file.body.id}/files/../probe.css`)],
        ['no such route', await request('GET', `/api/html-view/${file.body.id}/elsewhere`)],
      ];
      expect(answers.map(([label, answer]) => [label, answer.status])).toEqual([
        ['inline document', 200],
        ['file document redirect', 302],
        ['file document', 200],
        ['sibling css', 200],
        ['sibling png', 200],
        ['unknown id', 404],
        ['unknown file', 404],
        ['escape', 400],
        ['no such route', 404],
      ]);
      for (const [label, answer] of answers) {
        expectIsolated(answer, label);
      }
    });

    it('builds the policy of 2.9 from one table, the view\'s own files a path-limited source, and the network setting read on each request', async () => {
      const { body } = await show({ html: '<p>hi</p>' });
      const base = `http://127.0.0.1:${port}/api/html-view/${body.id}/files/`;
      const before = await request('GET', `/api/html-view/${body.id}/`);
      expect(before.headers['content-security-policy']).toBe([
        'sandbox allow-scripts allow-forms',
        "default-src 'none'",
        `script-src 'unsafe-inline' ${base}`,
        `style-src 'unsafe-inline' ${base}`,
        `img-src data: blob: ${base}`,
        `font-src data: ${base}`,
        `media-src data: blob: ${base}`,
        "connect-src 'none'",
        "frame-src 'none'",
        "worker-src 'none'",
        "form-action 'none'",
        "base-uri 'none'",
      ].join('; '));
      expect(before.headers['referrer-policy']).toBe('no-referrer');
      expect(before.headers['content-type']).toBe('text/html; charset=utf-8');

      // The project allows the network: https: joins scripts, styles, pictures and fonts — not connections, not media.
      fs.writeFileSync(path.join(workspace, 'fluidcad.json'), JSON.stringify({ htmlView: { network: true } }));
      const after = policyOf(await request('GET', `/api/html-view/${body.id}/`));
      expect(after.get('script-src')).toEqual(["'unsafe-inline'", base, 'https:']);
      expect(after.get('style-src')).toEqual(["'unsafe-inline'", base, 'https:']);
      expect(after.get('img-src')).toEqual(['data:', 'blob:', base, 'https:']);
      expect(after.get('font-src')).toEqual(['data:', base, 'https:']);
      expect(after.get('media-src')).toEqual(['data:', 'blob:', base]);
      expect(after.get('connect-src')).toEqual(["'none'"]);

      // Anything but exactly true is off.
      fs.writeFileSync(path.join(workspace, 'fluidcad.json'), JSON.stringify({ htmlView: { network: 'yes' } }));
      expect(policyOf(await request('GET', `/api/html-view/${body.id}/`)).get('script-src')).toEqual(["'unsafe-inline'", base]);
    });

    it('lends no files to a Host a source cannot hold, rather than writing it into the policy', () => {
      expect(HtmlDocuments.policy(null)).toContain("script-src 'unsafe-inline'; ");
      expect(HtmlDocuments.policy(null)).not.toContain('http');
    });
  });

  describe('the bridge', () => {
    const bridge = HtmlDocuments.bridgeScript();

    it('is read from bridge.js, on one line, and parses', () => {
      expect(bridge).toContain("'fluidcad-frame'");
      expect(bridge).toContain("'loaded'");
      expect(bridge).toContain("'unhandledrejection'");
      expect(bridge).toContain("postMessage(data, '*')");
      expect(bridge).not.toContain('\n');
      expect(() => new Function(bridge)).not.toThrow();
    });

    it('comes first: right after a doctype, else at the very start, and the page is left as it was', async () => {
      const tag = `<script>${bridge}</script>`;
      expect(HtmlDocuments.withBridge('<p>hi</p>', bridge)).toBe(`${tag}<p>hi</p>`);
      expect(HtmlDocuments.withBridge('<!DOCTYPE html>\n<html><body>x</body></html>', bridge))
        .toBe(`<!DOCTYPE html>${tag}\n<html><body>x</body></html>`);
      expect(HtmlDocuments.withBridge('﻿  <!-- made by an agent -->\n<!doctype html><p>x</p>', bridge))
        .toBe(`  <!-- made by an agent -->\n<!doctype html>${tag}<p>x</p>`);
      // A doctype after content is no doctype of the document's.
      expect(HtmlDocuments.withBridge('<p>a</p><!doctype html>', bridge)).toBe(`${tag}<p>a</p><!doctype html>`);
      // Many comments and no doctype: answered at once, not after a search without end.
      const comments = '<!--a-->'.repeat(5000) + '<p>x</p>';
      expect(HtmlDocuments.withBridge(comments, bridge)).toBe(tag + comments);

      const { body } = await show({ html: '<!doctype html><title>T</title><p>page</p>' });
      const document = await request('GET', `/api/html-view/${body.id}/`);
      expect(document.text).toBe(`<!doctype html>${tag}<title>T</title><p>page</p>`);
    });
  });

  describe('showing a view', () => {
    it('holds inline HTML under a random id, broadcasts it, and answers its URL and the pages it went to', async () => {
      pages = 2;
      const answer = await show({ html: '<title>Bill &amp; parts</title><table></table>', reveal: false });
      expect(answer.status).toBe(200);
      expect(answer.body.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(answer.body).toMatchObject({
        // The document's own title, when none was given.
        title: 'Bill & parts',
        url: `http://127.0.0.1:${port}/api/html-view/${answer.body.id}/`,
        pages: 2,
        replaced: false,
        version: 1,
      });
      expect(answer.body.loaded).toBeUndefined();
      expect(sent).toEqual([{
        type: 'html-view', id: answer.body.id, title: 'Bill & parts', reveal: false,
        source: 'inline', version: 1, updatedAt: expect.any(Number),
      }]);
      expect((await request('GET', '/api/html-view')).body).toEqual([{
        id: answer.body.id, title: 'Bill & parts', source: 'inline', version: 1, updatedAt: expect.any(Number),
      }]);
      // Revealed by default; "Page" when there is no title at all.
      const second = await show({ html: '<p>x</p>' });
      expect(sent.at(-1)).toMatchObject({ type: 'html-view', id: second.body.id, title: 'Page', reveal: true });
    });

    it('replaces a known id in place, a new version, and gives an unknown one a fresh id', async () => {
      const first = await show({ html: '<p>one</p>', title: 'Sweep' });
      const again = await show({ html: '<p>two</p>', id: first.body.id });
      expect(again.body).toMatchObject({ id: first.body.id, title: 'Page', replaced: true, version: 2 });
      expect((await request('GET', '/api/html-view')).body).toHaveLength(1);
      expect((await request('GET', `/api/html-view/${first.body.id}/`)).text).toContain('<p>two</p>');
      expect(sent.at(-1)).toMatchObject({ type: 'html-view', id: first.body.id, version: 2 });

      const made = await show({ html: '<p>three</p>', id: 'my-own-id' });
      expect(made.body.id).not.toBe('my-own-id');
      expect(made.body.replaced).toBe(false);
      expect((await request('GET', '/api/html-view')).body.map((view: any) => view.id)).toEqual([made.body.id, first.body.id]);
    });

    it('refuses a body with both or neither of html and path, and fields of the wrong type', async () => {
      expect((await show({})).status).toBe(400);
      expect((await show({ html: '<p/>', path: 'a.html' })).status).toBe(400);
      expect((await show({ html: 42 })).status).toBe(400);
      expect((await show({ html: '<p/>', reveal: 'yes' })).status).toBe(400);
      expect((await show({ html: '<p/>', title: 3 })).status).toBe(400);
      expect(sent).toEqual([]);
    });

    it('refuses HTML over 1 MiB, naming the limit', async () => {
      const answer = await show({ html: 'x'.repeat(HtmlViews.MAX_HTML_BYTES + 1) });
      expect(answer.status).toBe(413);
      expect(answer.body.error).toContain('1048576 bytes (1 MiB)');
      expect(views.size).toBe(0);
    });
  });

  describe('the limits', () => {
    it('lets the oldest view go past 20 views, and says so to the pages', async () => {
      const ids: string[] = [];
      for (let n = 0; n < HtmlViews.MAX_VIEWS; n++) {
        ids.push((await show({ html: `<p>${n}</p>`, reveal: false })).body.id);
      }
      // Shown again: no longer the oldest.
      await show({ html: '<p>0 again</p>', id: ids[0] });
      sent = [];
      const newest = (await show({ html: '<p>21</p>' })).body.id;
      expect(views.size).toBe(HtmlViews.MAX_VIEWS);
      expect(views.get(ids[1])).toBeNull();
      expect(views.get(ids[0])).not.toBeNull();
      expect(sent.map(msg => [msg.type, msg.id])).toEqual([['html-view-closed', ids[1]], ['html-view', newest]]);
      expect((await request('GET', `/api/html-view/${ids[1]}/`)).status).toBe(404);
    });

    it('lets the oldest go past 8 MiB in all', async () => {
      const big = 'x'.repeat(HtmlViews.MAX_HTML_BYTES - 64);
      const ids: string[] = [];
      for (let n = 0; n < 8; n++) {
        ids.push((await show({ html: big })).body.id);
      }
      expect(views.size).toBe(8);
      sent = [];
      await show({ html: big });
      expect(views.size).toBe(8);
      expect(views.get(ids[0])).toBeNull();
      expect(views.totalBytes).toBeLessThanOrEqual(HtmlViews.MAX_TOTAL_BYTES);
      expect(sent[0]).toEqual({ type: 'html-view-closed', id: ids[0] });
    });
  });

  describe('file views', () => {
    it('shows a workspace .html file: its document read from disk on every request, its siblings beside it', async () => {
      fs.cpSync(PROBE, path.join(workspace, 'reports'), { recursive: true });
      const answer = await show({ path: 'reports/probe.html' });
      // The view as it is listed, too: what a page that opened the file lists it by.
      expect(answer.body).toMatchObject({
        title: 'HTML view probe', replaced: false, version: 1,
        source: 'file', path: 'reports/probe.html', absPath: path.join(workspace, 'reports/probe.html'), updatedAt: expect.any(Number),
      });
      expect(sent.at(-1)).toMatchObject({
        type: 'html-view', source: 'file', path: 'reports/probe.html', absPath: path.join(workspace, 'reports/probe.html'),
      });
      const id = answer.body.id;
      // The document is served from among its siblings, so `probe.css` lands on probe.css.
      const redirect = await request('GET', `/api/html-view/${id}/`);
      expect(redirect.headers.location).toBe(`/api/html-view/${id}/files/probe.html`);
      const document = await request('GET', `/api/html-view/${id}/files/probe.html`);
      expect(document.text.startsWith(`<!doctype html><script>${HtmlDocuments.bridgeScript()}</script>`)).toBe(true);
      expect(document.text).toContain('href="probe.css"');

      const css = await request('GET', `/api/html-view/${id}/files/probe.css`);
      expect(css.headers['content-type']).toBe('text/css; charset=utf-8');
      expect(css.text).toContain('#css-check');
      const png = await request('GET', `/api/html-view/${id}/files/probe.png`);
      expect(png.headers['content-type']).toBe('image/png');

      fs.writeFileSync(path.join(workspace, 'reports/probe.html'), '<p>edited</p>');
      expect((await request('GET', `/api/html-view/${id}/files/probe.html`)).text).toContain('<p>edited</p>');
      writeFile('reports/img/plot.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>');
      expect((await request('GET', `/api/html-view/${id}/files/img/plot.svg`)).status).toBe(200);
    });

    it('refuses a path outside the workspace, a file that is not HTML and one that does not exist', async () => {
      const outside = await show({ path: path.join(os.tmpdir(), 'elsewhere.html') });
      expect(outside.status).toBe(403);
      writeFile('notes.txt', 'x');
      expect((await show({ path: 'notes.txt' })).status).toBe(400);
      writeFile('model.part.js', 'x');
      expect((await show({ path: 'model.part.js' })).status).toBe(400);
      expect((await show({ path: 'missing.html' })).status).toBe(404);
      expect((await show({ path: '../escape.html' })).status).toBe(403);
      expect(sent).toEqual([]);
      writeFile('page.htm', '<p>x</p>');
      expect((await show({ path: 'page.htm' })).status).toBe(200);
    });

    it('serves only files under the document\'s own folder, of the listed types', async () => {
      writeFile('site/page.html', '<p>x</p>');
      writeFile('site/data.json', '{"a":1}');
      writeFile('site/font.woff2', 'font');
      writeFile('site/script.sh', 'rm -rf /');
      writeFile('site/other.html', '<p>other</p>');
      writeFile('secret.css', 'body{}');
      writeFile('other/style.css', 'body{}');
      const { body } = await show({ path: 'site/page.html' });
      const id = body.id;
      const status = async (rest: string) => (await request('GET', `/api/html-view/${id}/files/${rest}`)).status;
      expect(await status('data.json')).toBe(200);
      expect(await status('font.woff2')).toBe(200);
      expect(await status('script.sh')).toBe(415);
      // Another page of the folder is no file a view loads: following a link to it is leaving.
      expect(await status('other.html')).toBe(415);
      expect(await status('../secret.css')).toBe(400);
      expect(await status('%2e%2e/secret.css')).toBe(400);
      expect(await status('..%2Fsecret.css')).toBe(400);
      expect(await status('./data.json')).toBe(400);
      expect(await status('sub//data.json')).toBe(400);
      expect(await status('../other/style.css')).toBe(400);
      // A link inside the folder to a file outside it is still outside.
      fs.symlinkSync(path.join(workspace, 'secret.css'), path.join(workspace, 'site', 'linked.css'));
      expect(await status('linked.css')).toBe(403);
      // And one to outside the workspace.
      const foreign = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-html-view-foreign-'));
      fs.writeFileSync(path.join(foreign, 'x.css'), 'body{}');
      fs.symlinkSync(path.join(foreign, 'x.css'), path.join(workspace, 'site', 'foreign.css'));
      expect(await status('foreign.css')).toBe(403);
      fs.rmSync(foreign, { recursive: true, force: true });
    });

    it('a file tab\'s view is one per file, replaced in place however often it is shown, listed and announced as a tab\'s; an agent\'s view of the same file is its own', async () => {
      writeFile('reports/sweep.html', '<title>Sweep</title><p>x</p>');
      writeFile('reports/other.html', '<p>y</p>');
      const first = await show({ path: 'reports/sweep.html', tab: true, reveal: false });
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({ title: 'Sweep', source: 'file', tab: true, version: 1, replaced: false });
      expect(sent.at(-1)).toMatchObject({ type: 'html-view', id: first.body.id, tab: true, reveal: false });
      // Shown again for its tab, by its relative or absolute path, with no id: the same view, a new version.
      const again = await show({ path: path.join(workspace, 'reports/sweep.html'), tab: true, reveal: false });
      expect(again.body).toMatchObject({ id: first.body.id, version: 2, replaced: true, tab: true });
      expect(views.tabViewOf(path.join(workspace, 'reports/sweep.html'))?.id).toBe(first.body.id);
      // Another file's tab is another view; an agent's show of the same file is an agent's view.
      const other = await show({ path: 'reports/other.html', tab: true, reveal: false });
      expect(other.body.id).not.toBe(first.body.id);
      const agent = await show({ path: 'reports/sweep.html' });
      expect(agent.body.id).not.toBe(first.body.id);
      expect(agent.body.tab).toBeUndefined();
      expect(sent.at(-1)).not.toHaveProperty('tab');
      const listed = (await request('GET', '/api/html-view')).body as { id: string; tab?: boolean }[];
      expect(listed.map(view => [view.id, view.tab ?? false])).toEqual([
        [agent.body.id, false], [other.body.id, true], [first.body.id, true],
      ]);
      // A tab's view is a file's: no inline HTML, and the flag a boolean.
      expect((await show({ html: '<p/>', tab: true })).status).toBe(400);
      expect((await show({ path: 'reports/sweep.html', tab: 'yes' })).status).toBe(400);
    });

    it('an inline view has no files', async () => {
      writeFile('style.css', 'body{}');
      const { body } = await show({ html: '<link rel="stylesheet" href="files/style.css">' });
      expect((await request('GET', `/api/html-view/${body.id}/files/style.css`)).status).toBe(404);
    });
  });

  describe('unknown ids, closing', () => {
    it('refuses an unknown id on every route', async () => {
      const unknown = '9b2f3c1e-0000-4000-8000-000000000000';
      expect((await request('GET', `/api/html-view/${unknown}/`)).status).toBe(404);
      expect((await request('GET', `/api/html-view/${unknown}/files/a.css`)).status).toBe(404);
      expect((await request('DELETE', `/api/html-view/${unknown}`)).status).toBe(404);
      expect((await request('POST', `/api/html-view/${unknown}/report`, { body: { type: 'loaded' } })).status).toBe(404);
    });

    it('forgets a view, and every view, broadcasting each one closed', async () => {
      const a = (await show({ html: '<p>a</p>' })).body.id;
      const b = (await show({ html: '<p>b</p>' })).body.id;
      const c = (await show({ html: '<p>c</p>' })).body.id;
      sent = [];
      expect((await request('DELETE', `/api/html-view/${a}`)).body).toEqual({ id: a, closed: true });
      expect(sent).toEqual([{ type: 'html-view-closed', id: a }]);
      expect((await request('GET', `/api/html-view/${a}/`)).status).toBe(404);
      expect((await request('DELETE', '/api/html-view')).body).toEqual({ closed: [b, c] });
      expect(sent.slice(1)).toEqual([{ type: 'html-view-closed', id: b }, { type: 'html-view-closed', id: c }]);
      expect((await request('GET', '/api/html-view')).body).toEqual([]);
    });

    it('closing every view closes every page an agent showed and leaves the open .html tabs\' views', async () => {
      writeFile('page.html', '<p>x</p>');
      const tab = (await show({ path: 'page.html', tab: true, reveal: false })).body.id;
      const agent = (await show({ html: '<p>a</p>' })).body.id;
      sent = [];
      expect((await request('DELETE', '/api/html-view')).body).toEqual({ closed: [agent] });
      expect(sent).toEqual([{ type: 'html-view-closed', id: agent }]);
      expect((await request('GET', '/api/html-view')).body.map((view: { id: string }) => view.id)).toEqual([tab]);
      // One by its id goes like any other.
      expect((await request('DELETE', `/api/html-view/${tab}`)).body).toEqual({ id: tab, closed: true });
    });
  });

  describe('reports, and waiting for the page', () => {
    it('?await=1 answers what the page reported: loaded, and the errors it threw, once each', async () => {
      const pending = show({ html: '<p>x</p>' }, '?await=1');
      await new Promise(resolve => setTimeout(resolve, 30));
      const { id, version } = sent.at(-1) as UIHtmlViewMessage;
      const report = (body: unknown) => request('POST', `/api/html-view/${id}/report`, { body });
      expect((await report({ version, type: 'error', message: 'ReferenceError: chart is not defined (line 3)' })).body).toEqual({ recorded: true });
      // A second page saying the same: said once.
      await report({ version, type: 'error', message: 'ReferenceError: chart is not defined (line 3)' });
      // A frame of an older version does not speak for this one.
      expect((await report({ version: version + 5, type: 'error', message: 'stale' })).body).toEqual({ recorded: false });
      expect((await report({ version, type: 'nonsense' })).status).toBe(400);
      await report({ version, type: 'loaded' });
      const answer = await pending;
      expect(answer.body).toMatchObject({ id, loaded: true, errors: ['ReferenceError: chart is not defined (line 3)'] });
    });

    it('does not wait with no page connected, nor for a view added without being shown, and stops waiting after the limit', async () => {
      pages = 0;
      const started = Date.now();
      expect((await show({ html: '<p>x</p>' }, '?await=1')).body).toMatchObject({ pages: 0, loaded: false, errors: [] });
      pages = 1;
      expect((await show({ html: '<p>x</p>', reveal: false }, '?await=1')).body).toMatchObject({ loaded: false, errors: [] });
      expect(Date.now() - started).toBeLessThan(250);
      // A page that never reports: the wait ends (300 ms here, 1.5 s in the server).
      expect((await show({ html: '<p>x</p>' }, '?await=1')).body).toMatchObject({ loaded: false, errors: [] });
    });

    it('a view replaced while a caller waits ends that wait', async () => {
      const { body } = await show({ html: '<p>x</p>' });
      const waiting = views.awaitLoaded(body.id, 5000);
      await show({ html: '<p>y</p>', id: body.id });
      await expect(waiting).resolves.toEqual({ loaded: false, errors: [] });
    });

    it('?await=1 keeps the errors a page throws just after it loads (a timer, a chart drawn later), and not those after the grace', async () => {
      // A script that throws from a timer: loaded first, the error a moment after.
      const pending = show({ html: '<p>x</p>' }, '?await=1');
      await new Promise(resolve => setTimeout(resolve, 30));
      const shown = sent.at(-1) as UIHtmlViewMessage;
      const report = (body: unknown) => request('POST', `/api/html-view/${shown.id}/report`, { body: { version: shown.version, ...(body as object) } });
      await report({ type: 'loaded' });
      await report({ type: 'error', message: 'TypeError: rows is undefined' });
      expect((await pending).body).toMatchObject({ id: shown.id, loaded: true, errors: ['TypeError: rows is undefined'] });

      // An error past the grace (100 ms here, 300 ms in the server): the answer had gone already.
      const later = show({ html: '<p>y</p>' }, '?await=1');
      await new Promise(resolve => setTimeout(resolve, 30));
      const second = sent.at(-1) as UIHtmlViewMessage;
      const started = Date.now();
      await request('POST', `/api/html-view/${second.id}/report`, { body: { version: second.version, type: 'loaded' } });
      await new Promise(resolve => setTimeout(resolve, 200));
      expect((await request('POST', `/api/html-view/${second.id}/report`, { body: { version: second.version, type: 'error', message: 'too late' } })).body).toEqual({ recorded: true });
      expect((await later).body).toMatchObject({ id: second.id, loaded: true, errors: [] });
      expect(Date.now() - started).toBeGreaterThanOrEqual(200);
    });

    describe('the grace, in time', () => {
      beforeEach(() => {
        vi.useFakeTimers();
      });
      afterEach(() => {
        vi.useRealTimers();
      });

      /** The wait's answer once it has come; undefined until then. */
      function watch(waiting: Promise<unknown>): { answer?: unknown } {
        const box: { answer?: unknown } = {};
        void waiting.then((answer) => {
          box.answer = answer;
        });
        return box;
      }

      it('ends the grace after the load, keeping the errors reported within it', async () => {
        const { view } = views.show({ source: { kind: 'inline', html: '<p>x</p>' }, title: 'T' });
        const box = watch(views.awaitLoaded(view.id, 1500, 300));
        await vi.advanceTimersByTimeAsync(400);
        views.report(view.id, { type: 'error', message: 'before the load' });
        views.report(view.id, { type: 'loaded' });
        await vi.advanceTimersByTimeAsync(250);
        views.report(view.id, { type: 'error', message: 'within the grace' });
        expect(box.answer).toBeUndefined();
        await vi.advanceTimersByTimeAsync(50);
        expect(box.answer).toEqual({ loaded: true, errors: ['before the load', 'within the grace'] });
        // After the grace: recorded on the view, but the answer had gone.
        views.report(view.id, { type: 'error', message: 'after the grace' });
        expect(box.answer).toEqual({ loaded: true, errors: ['before the load', 'within the grace'] });
      });

      it('never goes past the overall limit: a late load gets what is left of it, not the whole grace', async () => {
        const { view } = views.show({ source: { kind: 'inline', html: '<p>x</p>' }, title: 'T' });
        const box = watch(views.awaitLoaded(view.id, 1500, 300));
        await vi.advanceTimersByTimeAsync(1400);
        views.report(view.id, { type: 'loaded' });
        await vi.advanceTimersByTimeAsync(50);
        views.report(view.id, { type: 'error', message: 'within the limit' });
        await vi.advanceTimersByTimeAsync(49);
        expect(box.answer).toBeUndefined();
        await vi.advanceTimersByTimeAsync(1);
        expect(box.answer).toEqual({ loaded: true, errors: ['within the limit'] });
      });

      it('a view replaced or forgotten during the grace ends the wait at once', async () => {
        const first = views.show({ source: { kind: 'inline', html: '<p>x</p>' }, title: 'T' }).view;
        const replaced = watch(views.awaitLoaded(first.id, 1500, 300));
        views.report(first.id, { type: 'loaded' });
        await vi.advanceTimersByTimeAsync(10);
        views.show({ source: { kind: 'inline', html: '<p>y</p>' }, title: 'T', id: first.id });
        await vi.advanceTimersByTimeAsync(0);
        expect(replaced.answer).toEqual({ loaded: true, errors: [] });

        const second = views.show({ source: { kind: 'inline', html: '<p>z</p>' }, title: 'T' }).view;
        const forgotten = watch(views.awaitLoaded(second.id, 1500, 300));
        views.report(second.id, { type: 'loaded' });
        views.remove(second.id);
        await vi.advanceTimersByTimeAsync(0);
        expect(forgotten.answer).toEqual({ loaded: true, errors: [] });
      });

      it('answers at once for a view loaded longer than the grace ago, and with no grace ends at the load', async () => {
        const { view } = views.show({ source: { kind: 'inline', html: '<p>x</p>' }, title: 'T' });
        views.report(view.id, { type: 'loaded' });
        await vi.advanceTimersByTimeAsync(301);
        const late = watch(views.awaitLoaded(view.id, 1500, 300));
        await vi.advanceTimersByTimeAsync(0);
        expect(late.answer).toEqual({ loaded: true, errors: [] });

        const other = views.show({ source: { kind: 'inline', html: '<p>y</p>' }, title: 'T' }).view;
        const plain = watch(views.awaitLoaded(other.id, 1500));
        await vi.advanceTimersByTimeAsync(100);
        views.report(other.id, { type: 'loaded' });
        await vi.advanceTimersByTimeAsync(0);
        expect(plain.answer).toEqual({ loaded: true, errors: [] });
      });
    });
  });

  it('the host guard applies: a request naming another host is refused', async () => {
    const { body } = await show({ html: '<p>x</p>' });
    const answer = await request('GET', `/api/html-view/${body.id}/`, { host: 'evil.example' });
    expect(answer.status).toBe(403);
    expect(answer.text).not.toContain('<p>x</p>');
    expect((await request('POST', '/api/html-view', { body: { html: '<p/>' }, host: 'evil.example:3100' })).status).toBe(403);
  });
});
