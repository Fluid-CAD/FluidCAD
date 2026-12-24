import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import express from './fixtures/express.ts';
import http from 'http';
import { createHostGuard } from '../src/host-guard.ts';
import { createPrintViewRouter } from '../src/routes/print-view.ts';
import { PrintDocuments, PrintViews } from '../src/html-view/print-views.ts';

// Print views (docs/workspace-improvements-plan.md, 3.3.1): a document a
// workspace hands over to print, served alone with a policy that runs one
// script, the server's, by a nonce of each answer's own. A header test is
// not proof that a browser holds to it (the spike of 3.3.1 is), but every
// answer must carry the headers, the nonce must be fresh and the server's
// alone, and the limits must hold.

let server: http.Server;
let port: number;
let views: PrintViews;
let now: number;

type Answer = { status: number; headers: http.IncomingHttpHeaders; text: string; body: any };

function request(method: string, pathname: string, body?: unknown): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path: pathname,
      headers: {
        host: `127.0.0.1:${port}`,
        ...(payload !== undefined ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}),
      },
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let parsed: any = null;
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = null;
        }
        resolve({ status: res.statusCode ?? 0, headers: res.headers, text, body: parsed });
      });
    });
    req.on('error', reject);
    if (payload !== undefined) {
      req.write(payload);
    }
    req.end();
  });
}

const hand = (body: unknown) => request('POST', '/api/print-view', body);
const fetchView = (id: string) => request('GET', `/api/print-view/${id}`);

/** The CSP of an answer, as directive → sources. */
function policyOf(answer: Answer): Map<string, string[]> {
  const value = String(answer.headers['content-security-policy'] ?? '');
  return new Map(value.split(';').map(part => part.trim()).filter(Boolean).map((part) => {
    const [directive, ...sources] = part.split(/\s+/);
    return [directive, sources] as [string, string[]];
  }));
}

/** The nonce an answer's policy allows scripts by. */
function nonceOf(answer: Answer): string {
  const [source] = policyOf(answer).get('script-src') ?? [];
  const match = /^'nonce-(.+)'$/.exec(source ?? '');
  expect(match, `script-src of ${answer.headers['content-security-policy']}`).not.toBeNull();
  return match![1];
}

/** What every answer under /api/print-view/ carries, whatever its status. */
function expectIsolated(answer: Answer, label: string): void {
  const policy = policyOf(answer);
  expect(policy.get('sandbox'), label).toEqual(['allow-modals', 'allow-scripts']);
  expect(String(answer.headers['content-security-policy']), label).not.toContain('allow-same-origin');
  expect(policy.get('default-src'), label).toEqual(["'none'"]);
  expect(policy.get('connect-src'), label).toEqual(["'none'"]);
  expect(policy.get('frame-src'), label).toEqual(["'none'"]);
  expect(policy.get('form-action'), label).toEqual(["'none'"]);
  expect(policy.get('base-uri'), label).toEqual(["'none'"]);
  expect(answer.headers['x-content-type-options'], label).toBe('nosniff');
  expect(answer.headers['cache-control'], label).toBe('no-store');
  expect(answer.headers['referrer-policy'], label).toBe('no-referrer');
}

describe('print view routes', () => {
  beforeAll(async () => {
    const app = express();
    // As index.ts mounts every route: behind the host guard.
    app.use(createHostGuard('127.0.0.1'));
    app.use(express.json({ limit: '50mb' }));
    views = new PrintViews(() => now);
    app.use('/api', createPrintViewRouter({ views }));
    server = http.createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    port = typeof address === 'object' && address ? address.port : 0;
  });

  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
  });

  beforeEach(() => {
    // Time moves on: everything handed over by the test before is gone.
    now = (now ?? 1_000_000) + 2 * PrintViews.LIFETIME_MS;
    expect(views.size).toBe(0);
  });

  describe('the headers', () => {
    it('serves the document with the policy of 3.3.1: the HTML view\'s, with modals allowed and scripts by nonce only', async () => {
      const { status, body } = await hand({ html: '<!doctype html><p>Quote</p>' });
      expect(status).toBe(200);
      expect(Object.keys(body)).toEqual(['id']);
      const answer = await fetchView(body.id);
      expect(answer.status).toBe(200);
      expect(answer.headers['content-type']).toBe('text/html; charset=utf-8');
      const nonce = nonceOf(answer);
      expect(answer.headers['content-security-policy']).toBe([
        'sandbox allow-modals allow-scripts',
        "default-src 'none'",
        `script-src 'nonce-${nonce}'`,
        "style-src 'unsafe-inline'",
        'img-src data: blob:',
        'font-src data:',
        'media-src data: blob:',
        "connect-src 'none'",
        "frame-src 'none'",
        "worker-src 'none'",
        "form-action 'none'",
        "base-uri 'none'",
      ].join('; '));
      expectIsolated(answer, 'document');
    });

    it('refusals carry the headers too, and run no script at all', async () => {
      const { body } = await hand({ html: '<p>x</p>' });
      const answers: [string, Answer][] = [
        ['unknown id', await fetchView('00000000-0000-4000-8000-000000000000')],
        ['no id', await request('GET', '/api/print-view')],
        ['below an id', await request('GET', `/api/print-view/${body.id}/elsewhere`)],
      ];
      expect(answers.map(([label, answer]) => [label, answer.status])).toEqual([
        ['unknown id', 404],
        ['no id', 404],
        ['below an id', 404],
      ]);
      for (const [label, answer] of answers) {
        expectIsolated(answer, label);
        expect(policyOf(answer).get('script-src'), label).toEqual(["'none'"]);
      }
      expect(answers[0][1].body.code).toBe('unknown-print-view');
    });
  });

  describe('the nonce', () => {
    it('differs on every answer, even of the same document, and is the one on the server\'s script', async () => {
      const { body } = await hand({ html: '<!doctype html><p>Quote</p>' });
      const first = await fetchView(body.id);
      const second = await fetchView(body.id);
      const nonces = [nonceOf(first), nonceOf(second)];
      expect(nonces[0]).not.toBe(nonces[1]);
      for (const [index, answer] of [first, second].entries()) {
        // 128 bits, base64.
        expect(Buffer.from(nonces[index], 'base64')).toHaveLength(16);
        expect(answer.text.startsWith(`<!doctype html><script nonce="${nonces[index]}">${PrintDocuments.script()}</script>`)).toBe(true);
      }
    });

    it('is given to no script of the document: its scripts, a guessed nonce and handlers stay as they were, after the server\'s', async () => {
      const html = [
        '<!doctype html><html><head><title>Quote</title></head><body>',
        '<script>document.title = "ran";</script>',
        '<script nonce="guessed">document.title = "ran";</script>',
        '<script src="data:text/javascript,1"></script>',
        '<img src="data:," onerror="document.title=\'ran\'">',
        '</body></html>',
      ].join('');
      const { body } = await hand({ html });
      const answer = await fetchView(body.id);
      const nonce = nonceOf(answer);
      // The nonce once, on the first script; the document after it unchanged.
      expect(answer.text.split(nonce)).toHaveLength(2);
      const script = `<script nonce="${nonce}">${PrintDocuments.script()}</script>`;
      expect(answer.text).toBe(`<!doctype html>${script}${html.slice('<!doctype html>'.length)}`);
    });

    it('comes before the document, so a document that ends inside a tag or a script cannot swallow it', async () => {
      for (const html of [
        '<p>Quote</p><script src="data:text/javascript,1" x=',
        '<p>Quote</p><script>let unclosed = 1;',
        '<!-- <!doctype html> --><p>Quote</p>',
      ]) {
        const { body } = await hand({ html });
        const answer = await fetchView(body.id);
        const nonce = nonceOf(answer);
        const script = `<script nonce="${nonce}">${PrintDocuments.script()}</script>`;
        expect(answer.text, html).toBe(script + html);
      }
    });

    it('the server\'s script prints only in a frame, and tells only its parent', () => {
      const script = PrintDocuments.script();
      expect(script).toContain('if (host === window) { return; }');
      expect(script).toContain("addEventListener('load', function () { print(); });");
      expect(script).toContain("host.postMessage({ channel: 'fluidcad-print', version: 1, type: type }, '*')");
      // On one line: it is put in the document as it is.
      expect(script).not.toContain('\n');
    });
  });

  describe('the title', () => {
    it('goes in as <title>, escaped, when the document has none', async () => {
      const { body } = await hand({ html: '<!doctype html><p>Quote</p>', title: '  Quote <42> &\n"Bench"  ' });
      const answer = await fetchView(body.id);
      const nonce = nonceOf(answer);
      expect(answer.text).toBe(`<!doctype html><script nonce="${nonce}">${PrintDocuments.script()}</script><title>Quote &lt;42&gt; &amp; &quot;Bench&quot;</title><p>Quote</p>`);
    });

    it('stays out when the document has a title of its own, or when none was given', async () => {
      const own = await hand({ html: '<html><head><title>Its own</title></head><body>x</body></html>', title: 'Given' });
      const none = await hand({ html: '<p>x</p>' });
      const blank = await hand({ html: '<p>x</p>', title: '   ' });
      for (const id of [own.body.id, none.body.id, blank.body.id]) {
        const answer = await fetchView(id);
        expect(answer.text.match(/<title>/g)?.length ?? 0).toBe(id === own.body.id ? 1 : 0);
        expect(answer.text).not.toContain('Given');
      }
    });

    it('is cut to 200 characters', () => {
      expect(PrintViews.cleanTitle('x'.repeat(300))).toBe('x'.repeat(PrintViews.MAX_TITLE_CHARS));
      expect(PrintViews.cleanTitle(undefined)).toBeNull();
    });
  });

  describe('the limits', () => {
    it('takes a document of 4 MiB and refuses one byte more, counted in UTF-8', async () => {
      const max = PrintViews.MAX_HTML_BYTES;
      expect(max).toBe(4 * 1024 * 1024);
      expect((await hand({ html: 'x'.repeat(max) })).status).toBe(200);
      const over = await hand({ html: 'x'.repeat(max + 1) });
      expect(over.status).toBe(413);
      expect(over.body.code).toBe('too-large');
      // Two bytes a character: half as many characters fill it.
      expect((await hand({ html: 'é'.repeat(max / 2) })).status).toBe(200);
      expect((await hand({ html: 'é'.repeat(max / 2) + 'x' })).status).toBe(413);
    });

    it('refuses a body that is not a document', async () => {
      for (const body of [{}, { html: 42 }, { html: ['<p>'] }, { html: '<p>', title: 7 }, []]) {
        const answer = await hand(body);
        expect(answer.status, JSON.stringify(body)).toBe(400);
        expect(answer.body.code).toBe('bad-request');
      }
    });

    it('lets a document go five minutes after it was handed over', async () => {
      const { body } = await hand({ html: '<p>x</p>' });
      now += PrintViews.LIFETIME_MS - 1;
      expect((await fetchView(body.id)).status).toBe(200);
      now += 1;
      const gone = await fetchView(body.id);
      expect(gone.status).toBe(404);
      expect(gone.body.code).toBe('unknown-print-view');
      expect(views.size).toBe(0);
    });

    it('holds at most 8, letting the oldest go', async () => {
      const ids: string[] = [];
      for (let i = 0; i <= PrintViews.MAX_VIEWS; i++) {
        ids.push((await hand({ html: `<p>${i}</p>` })).body.id);
        now += 1;
      }
      expect(views.size).toBe(PrintViews.MAX_VIEWS);
      expect((await fetchView(ids[0])).status).toBe(404);
      for (const id of ids.slice(1)) {
        expect((await fetchView(id)).status).toBe(200);
      }
    });

    it('forgets a document once its print is over', async () => {
      const { body } = await hand({ html: '<p>x</p>' });
      expect((await fetchView(body.id)).status).toBe(200);
      const closed = await request('DELETE', `/api/print-view/${body.id}`);
      expect(closed.status).toBe(200);
      expect(closed.body).toEqual({ id: body.id, closed: true });
      expect((await fetchView(body.id)).status).toBe(404);
      expect((await request('DELETE', `/api/print-view/${body.id}`)).status).toBe(404);
    });

    it('gives every document an id of its own that cannot be guessed', async () => {
      const a = await hand({ html: '<p>x</p>' });
      const b = await hand({ html: '<p>x</p>' });
      expect(a.body.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(a.body.id).not.toBe(b.body.id);
    });
  });
});
