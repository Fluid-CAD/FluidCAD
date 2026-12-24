// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { engineTransport, setEngineTransport, type EngineTransport } from '../src/engine-transport/engine-transport';
import { SandboxedFrame } from '../src/workspace/sandboxed-frame';
import { PrintHost } from '../src/workspace/print-host';

// A frame where the engine is in a worker of the page and answers none: it
// starts as a document of the site's, and is handed its page once, to it
// alone. jsdom loads neither, so its loads and messages are the tests'. That
// a real one shows it, `web/browser-tests/pages.test.ts` shows.

const NETWORK = "default-src 'none'; img-src data: blob: https:";
const before: EngineTransport = engineTransport();
/** What the engine answers, by address: status, headers and body. */
let answers: Record<string, [number, Record<string, string>, string]>;
let asked: string[];
let left: number;
let handed: number;
let frame: SandboxedFrame | null;

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const elements = () => [...document.querySelectorAll('iframe')];
const show = (url: string) => {
  frame = new SandboxedFrame(document.body, { url, title: 'Page', handlers: {} as never, onHanded: () => { handed += 1; }, onLeft: () => { left += 1; } });
  return settle();
};
/** What the frame is sent when `source` says `data`. */
function say(data: unknown = { channel: 'fluidcad-shell', version: 1, type: 'ready' }, source: Window | null = elements()[0].contentWindow) {
  const sent = vi.spyOn(elements()[0].contentWindow!, 'postMessage').mockImplementation(() => {});
  window.dispatchEvent(new MessageEvent('message', { data, source }));
  return sent.mock.calls.map(([message]) => message as unknown as Record<string, any>);
}

beforeEach(() => {
  asked = [];
  left = 0;
  handed = 0;
  answers = {
    '/api/html-view/7': [302, { location: '/api/html-view/7/files/report.html' }, ''],
    '/api/html-view/7/files/report.html': [200, {}, '<p>Report'],
    '/api/html-view/8': [200, { 'content-security-policy': NETWORK }, '<p>Network'],
    '/api/package-ui/@acme/kit/1.0.0/a/main.html': [200, {}, '<p>Kit'],
    '/api/package-ui/@acme/kit/1.0.0': [200, {}, JSON.stringify({ files: ['a/main.html', 'a b.js'], left: ['big.png'] })],
    '/api/package-ui/@acme/kit/1.0.0/a%20b.js': [200, { 'content-type': 'text/javascript' }, 'void 0'],
  };
  setEngineTransport({
    servesUrls: false,
    fetch: async (url: string) => {
      const { pathname } = new URL(url, 'http://engine/');
      asked.push(pathname);
      const [status, headers, body] = answers[pathname] ?? [404, {}, '{"error":"There is <no> such view."}'];
      return new Response(status === 302 ? null : body, { status, headers });
    },
    openStream: () => { throw new Error('not asked for'); },
  });
});

afterEach(() => {
  frame?.dispose();
  setEngineTransport(before);
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('a frame that is handed its page', () => {
  it('has a document of the site in the same sandbox, and gets the page once that is ready, one time', async () => {
    await show('api/html-view/7');
    const [element] = elements();
    expect(element.getAttribute('src')).toBe('frames/page.html');
    expect(element.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
    expect(handed).toBe(0);
    expect(say()).toEqual([{ channel: 'fluidcad-shell', version: 1, type: 'page', html: '<p>Report', name: '', files: {}, left: [], isAlone: true }]);
    expect(handed).toBe(1);
    vi.restoreAllMocks();
    expect(say()).toEqual([]);
  });

  it('gives it to nobody else who says so', async () => {
    await show('api/html-view/7');
    const other = document.body.appendChild(document.createElement('iframe'));
    for (const source of [window, other.contentWindow, null]) {
      expect(say(undefined, source)).toEqual([]);
    }
    expect(say({ channel: 'fluidcad-frame', version: 1, type: 'ready' })).toEqual([]);
    expect(handed).toBe(0);
  });

  it("has a package's files with it, and an HTML view none of the project's", async () => {
    await show('api/package-ui/@acme/kit/1.0.0/a/main.html');
    const [page] = say();
    expect(page).toMatchObject({ html: '<p>Kit', name: 'a/main.html', left: ['big.png'], isAlone: false });
    expect(Object.entries(page.files).map(([name, { type, bytes }]: any) => [name, type, new TextDecoder().decode(bytes)]))
      .toEqual([['a/main.html', 'text/plain;charset=UTF-8', '<p>Kit'], ['a b.js', 'text/javascript', 'void 0']]);
    frame!.dispose();
    asked = [];
    await show('api/html-view/7');
    expect(asked).toEqual(['/api/html-view/7', '/api/html-view/7/files/report.html']);
  });

  it('may load from the network only when the engine says so of the page', async () => {
    await show('api/html-view/8');
    expect(elements()[0].getAttribute('src')).toBe('frames/network.html');
  });

  it("says the engine's refusal", async () => {
    await show('api/html-view/none');
    expect(say()[0].html).toContain('There is &lt;no> such view.');
  });

  it('loads twice, and is taken down when it loads again', async () => {
    await show('api/html-view/7');
    const [element] = elements();
    say();
    element.dispatchEvent(new Event('load'));
    element.dispatchEvent(new Event('load'));
    expect([left, elements().length]).toEqual([0, 1]);
    element.dispatchEvent(new Event('load'));
    expect([left, elements().length]).toEqual([1, 0]);
  });

  it('never comes when it was given up before its page was read', async () => {
    const shown = show('api/html-view/7');
    frame!.dispose();
    await shown;
    expect(elements()).toEqual([]);
  });
});

describe('a print where no server answers a frame', () => {
  it('is handed to the document of the site for that, and is over at its afterprint', async () => {
    answers['/api/print-view/5'] = [200, {}, '<p>Cut list'];
    const host = new PrintHost({ fetch: (async () => Response.json({ id: '5' })) as typeof fetch, nativePrint: () => null });
    const printed = host.print({ html: '<p>Cut list', title: null, pdf: false }, new AbortController().signal);
    await settle();
    expect(elements()[0].getAttribute('src')).toBe('frames/print.html');
    expect(elements()[0].getAttribute('sandbox')).toBe('allow-modals allow-scripts');
    expect(say()).toMatchObject([{ type: 'page', html: '<p>Cut list', files: {} }]);
    say({ channel: 'fluidcad-print', version: 1, type: 'afterprint' });
    await expect(printed).resolves.toBe('closed');
    expect(elements()).toEqual([]);
  });
});
