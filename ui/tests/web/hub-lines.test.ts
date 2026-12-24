import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HubLines, type HubLine } from '../../src/web/hub-lines';
import type { HubLineToWorker, WorkerToHubLine } from '../../src/web/hub-messages';

const HUB = 'https://hub.example.com';
const API = `${HUB}/api/v1`;

describe('the hub as the page lets the engine\'s worker reach it', () => {
  const lines = new HubLines(HUB);
  let line: HubLine;
  let heard: HubLineToWorker[];
  let fetched: { url: string; init: RequestInit }[];
  let answer: (signal: AbortSignal) => Promise<Response>;

  beforeEach(() => {
    heard = [];
    fetched = [];
    answer = async () => new Response('hello', { status: 200, headers: { 'x-fluidcad-integrity': 'sha256-a' } });
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      fetched.push({ url, init });
      return answer(init.signal!);
    });
    vi.stubGlobal('navigator', { onLine: true });
    line = lines.open();
    line.port.onmessage = ({ data }) => heard.push(data);
  });

  afterEach(() => {
    line.close();
    line.port.close();
    vi.unstubAllGlobals();
  });

  const say = (message: WorkerToHubLine) => line.port.postMessage(message);
  const last = async (type: HubLineToWorker['type']) => {
    await vi.waitFor(() => expect(heard.at(-1)?.type).toBe(type));
    return heard.at(-1)!;
  };

  it('reads what anyone may read, as nobody', async () => {
    say({ type: 'get', id: 7, url: `${API}/search?q=kit`, accept: 'application/json' });
    await last('end');
    const [{ url, init: { signal: _, ...init } }] = fetched;
    expect({ url, init }).toEqual({
      url: `${API}/search?q=kit`,
      init: { headers: { accept: 'application/json' }, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' },
    });
    expect(heard[0]).toMatchObject({ type: 'head', id: 7, status: 200, headers: expect.arrayContaining([['x-fluidcad-integrity', 'sha256-a']]) });
    expect(heard.flatMap((message) => (message.type === 'chunk' ? [...message.bytes] : []))).toEqual([...new TextEncoder().encode('hello')]);
  });

  it('lets through the routes the engine reads', () => {
    const kit = `${API}/packages/@acme/kit`;
    for (const url of [API, `${API}/search?q=a&page=2`, kit, `${kit}?engine=0.3.0&sdk=1`, `${kit}/versions/1.0.0-beta.1`, `${kit}/versions/1.0.0/archive`,
      `${kit}/versions/1.0.0/files/features/a%20b.svg`, `${kit}/media/6f0d1a52-3c55`]) {
      expect(lines.allows(url), url).toBe(true);
    }
  });

  it('asks for nothing else, whatever the worker says', async () => {
    const kit = `${API}/packages/@acme/kit`;
    for (const url of ['https://elsewhere.example.com/api/v1/search', `${HUB}.example.org/api/v1`, 'https://user:word@hub.example.com/api/v1', HUB, `${API}/me`, `${kit}/me`, `${kit}/like`,
      `${kit}/versions/1.0.0/files/../../../../../me`, `${kit}/versions/%2e%2e/%2e%2e/%2e%2e/me`, `${API}/search?q=${'a'.repeat(5000)}`, 'data:,x', '', undefined]) {
      expect(lines.allows(url), url).toBe(false);
    }
    say({ type: 'get', id: 1, url: `${API}/me`, accept: '*/*' });
    expect(await last('failed')).toEqual({ type: 'failed', id: 1, reason: 'this is not something FluidCAD reads there' });
    expect(fetched).toEqual([]);
  });

  it('says what a page can tell of no answer', async () => {
    answer = async () => { throw new TypeError('Failed to fetch'); };
    say({ type: 'get', id: 1, url: API, accept: '*/*' });
    expect(await last('failed')).toMatchObject({ reason: 'it doesn\'t answer, or doesn\'t let this page read its packages' });
    heard = [];
    vi.stubGlobal('navigator', { onLine: false });
    say({ type: 'get', id: 2, url: API, accept: '*/*' });
    expect(await last('failed')).toMatchObject({ id: 2, reason: 'this computer is offline' });
  });

  it('gives up a read nobody waits for, and all of them with the line', async () => {
    const ended: string[] = [];
    answer = (signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => { ended.push('one'); reject(signal.reason); }));
    [1, 2, 3].forEach((id) => say({ type: 'get', id, url: API, accept: '*/*' }));
    say({ type: 'abort', id: 1 });
    await vi.waitFor(() => expect(ended).toHaveLength(1));
    line.close();
    expect(ended).toHaveLength(3);
  });
});
