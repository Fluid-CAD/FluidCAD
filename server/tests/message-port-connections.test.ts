import { afterEach, describe, expect, it, vi } from 'vitest';
import { Bytes } from '../src/bytes.ts';
import { dispatch } from '../src/http/dispatch.ts';
import { Router } from '../src/http/router.ts';
import { MessagePortConnections } from '../src/message-port-connections.ts';
import type { PageMessage } from '../src/port-protocol.ts';
import { createServerCore } from '../src/server-core.ts';

// The engine's end of a page's port, spoken to in the port's own words: what
// `page-transport.test.ts` cannot send, since it goes through the page's end.

/** Locks as a browser keeps them: one holder a name, the next let in when it lets go. */
class Locks {
  private readonly held = new Map<string, Promise<unknown>>();

  request(name: string, callback: () => unknown): Promise<unknown> {
    const mine = (this.held.get(name) ?? Promise.resolve()).then(callback);
    this.held.set(name, mine);
    return mine;
  }
}

/** Handlers left waiting, by the path they were asked for. */
let waiting: Map<string, { answer: () => void; closed: boolean }>;
/** Bytes a route keeps, as a file's are kept in memory, and bytes it made for one answer. */
const kept = new Uint8Array(1000).fill(7);
let made: Uint8Array;

function routes(): Router {
  const router = new Router();
  router.get('/quick', (_req, res) => {
    res.json({ quick: true });
  });
  router.post('/echo', (req, res) => {
    res.setHeader('X-Probe', req.get('X-Probe') ?? 'none').json({ body: req.body });
  });
  router.get('/wait/:name', (req, res) => {
    const entry = { answer: () => void res.json({ waited: req.params.name }), closed: false };
    waiting.set(req.params.name, entry);
    res.on('close', () => {
      entry.closed = !res.writableFinished;
    });
  });
  router.get('/kept', (_req, res) => {
    res.send(kept.subarray(10, 20));
  });
  router.get('/made', (_req, res) => {
    res.send(Bytes.giveAway(made));
  });
  router.get('/shared', (_req, res) => {
    res.send(Bytes.giveAway(new Uint8Array(new SharedArrayBuffer(4)).fill(3)));
  });
  return router;
}

const pages: MessagePort[] = [];

function start(options: { locks?: Locks | null; answer?: ConstructorParameters<typeof MessagePortConnections>[0]['answer'] } = {}) {
  waiting = new Map();
  made = new Uint8Array(1000).fill(9);
  const router = routes();
  const connections = new MessagePortConnections({ answer: options.answer ?? ((call) => dispatch(router, call)), locks: (options.locks ?? null) as never });
  const core = createServerCore(connections);
  const connect = () => {
    const { port1, port2 } = new MessageChannel();
    pages.push(port1);
    const received: any[] = [];
    port1.onmessage = (event) => received.push(event.data);
    connections.accept(port2 as unknown as MessagePort);
    return {
      port: port1,
      received,
      raw: (data: unknown) => port1.postMessage(data),
      send: (message: PageMessage) => port1.postMessage(message),
      get: (id: number, url: string) => port1.postMessage({ type: 'request', id, method: 'GET', url, headers: {}, body: null }),
      replyTo: (id: number) => vi.waitFor(() => {
        const reply = received.find((message) => message.type === 'reply' && message.id === id);
        expect(reply).toBeDefined();
        return reply;
      }),
    };
  };
  return { core, connect };
}

afterEach(() => {
  vi.restoreAllMocks();
  pages.splice(0).forEach((port) => port.close());
});

describe('the engine\'s end of a page\'s port', () => {
  it('answers what is malformed where it can, drops it where it cannot, and goes on', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { core, connect } = start();
    const page = connect();
    const nothing = [
      null, undefined, 7, 'request', [], {}, { type: 'reply' }, { type: 'toString' }, { type: 'request' }, { type: 'request', id: '1' },
      { type: 'request', id: 1.5 }, { type: 'abort' }, { type: 'message', text: { toString: 1 } }, { type: 'alive', lock: 'the-project' }, new Map([['type', 'open']]),
    ];
    nothing.forEach(page.raw);
    const asked = { type: 'request', method: 'GET', url: '/quick', headers: {}, body: null };
    const refused = [
      { ...asked, method: 'CONNECT' }, { ...asked, method: undefined }, { ...asked, url: 'quick' }, { ...asked, url: 7 }, { ...asked, headers: null },
      { ...asked, headers: { a: 1 } }, { ...asked, headers: ['a'] }, { ...asked, body: { a: 1 } }, { ...asked, body: 1 }, { ...asked, body: new Date() },
    ];
    refused.forEach((message, id) => page.raw({ ...message, id }));
    page.get(100, '/quick');
    expect((await page.replyTo(100)).status).toBe(200);
    expect(page.received).toHaveLength(refused.length + 1);
    expect(page.received.slice(0, -1).map(({ id, status }) => [id, status])).toEqual(refused.map((_, id) => [id, 400]));
    expect(warned).toHaveBeenCalledTimes(nothing.length);
    expect(core.uiClients.size).toBe(0);
  });

  it('answers a body that is no JSON, and a path that cannot be decoded, as HTTP does', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const page = start().connect();
    page.raw({ type: 'request', id: 1, method: 'POST', url: '/echo', headers: { 'content-type': 'application/json' }, body: '{ not json' });
    page.get(2, '/wait/%E0%A4%A');
    page.get(3, '/nowhere');
    expect((await page.replyTo(1)).status).toBe(400);
    expect((await page.replyTo(2)).status).toBe(400);
    expect(await page.replyTo(3)).toMatchObject({ status: 404, body: JSON.stringify({ error: 'Cannot GET /nowhere' }) });
  });

  it('takes a body as text or bytes', async () => {
    const page = start().connect();
    const bytes = Bytes.ofText('{"a":1}');
    [bytes, bytes.slice().buffer, '{"a":1}'].forEach((body, id) => (
      page.raw({ type: 'request', id, method: 'POST', url: '/echo', headers: { 'content-type': 'application/json', 'X-Probe': 'yes' }, body })
    ));
    for (const id of [0, 1, 2]) {
      expect(await page.replyTo(id)).toMatchObject({ status: 200, headers: { 'x-probe': 'yes' }, body: '{"body":{"a":1}}' });
    }
  });

  it('answers 500 when answering fails, and lets the page ask on', async () => {
    const page = start({ answer: (call) => (call.url === '/fails' ? Promise.reject(new Error('no answer')) : Promise.resolve({ status: 204, headers: {}, body: null })) }).connect();
    page.get(1, '/fails');
    page.get(2, '/fine');
    expect(await page.replyTo(1)).toMatchObject({ status: 500, body: '{"error":"no answer"}' });
    expect(await page.replyTo(2)).toMatchObject({ status: 204, body: null });
  });

  it('runs a request once, whatever is sent under its id meanwhile', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const page = start().connect();
    page.get(1, '/wait/first');
    page.get(1, '/wait/second');
    await vi.waitFor(() => expect(warned).toHaveBeenCalled());
    expect([...waiting.keys()]).toEqual(['first']);
    waiting.get('first')!.answer();
    expect((await page.replyTo(1)).body).toBe('{"waited":"first"}');
  });

  it('moves the bytes a route gave away, and copies those it keeps', async () => {
    const page = start().connect();
    page.get(1, '/made');
    page.get(2, '/kept');
    page.get(3, '/shared');
    expect(new Uint8Array((await page.replyTo(1)).body)).toEqual(new Uint8Array(1000).fill(9));
    expect(made.byteLength).toBe(0);
    // Only the part that was sent, not the buffer it is a part of.
    expect(new Uint8Array((await page.replyTo(2)).body)).toEqual(new Uint8Array(10).fill(7));
    expect(kept).toEqual(new Uint8Array(1000).fill(7));
    expect((await page.replyTo(3)).body).toEqual(new Uint8Array(4).fill(3).buffer);
  });

  it('opens a stream when asked, closes the one before it, and sends nothing on a closed one', async () => {
    const { core, connect } = start();
    const page = connect();
    core.setMessageHandler((_sessionId, msg, connection) => {
      connection.send(JSON.stringify({ type: 'heard', what: msg.type }));
      connection.close();
      connection.send('too late');
    });
    page.send({ type: 'message', text: '{"type":"early"}' });
    page.send({ type: 'open' });
    page.send({ type: 'open' });
    page.send({ type: 'message', text: '{ not json' });
    page.send({ type: 'message', text: '{"type":"hello"}' });
    page.get(1, '/quick');
    await page.replyTo(1);
    expect(page.received).toEqual([
      { type: 'opened' }, { type: 'opened' }, { type: 'message', text: '{"type":"heard","what":"hello"}' }, { type: 'closed' }, expect.objectContaining({ id: 1 }),
    ]);
    expect(core.uiClients.size).toBe(0);
  });

  it('lets go of everything a page holds when it leaves, and hears no more of it', async () => {
    const { core, connect } = start();
    const page = connect();
    const staying = connect();
    [page, staying].forEach(({ send }) => send({ type: 'open' }));
    page.get(1, '/wait/leaving');
    staying.get(1, '/wait/staying');
    await vi.waitFor(() => expect(waiting.size).toBe(2));
    page.send({ type: 'leave' });
    page.get(2, '/wait/after');
    await vi.waitFor(() => expect(core.uiClients.size).toBe(1));
    expect(waiting.get('leaving')!.closed).toBe(true);
    expect(waiting.get('staying')!.closed).toBe(false);
    waiting.get('leaving')!.answer();
    waiting.get('staying')!.answer();
    expect((await staying.replyTo(1)).status).toBe(200);
    expect(page.received).toEqual([{ type: 'opened' }]);
    expect(waiting.has('after')).toBe(false);
  });

  it('notices by its lock that a page is gone without a word', async () => {
    const locks = new Locks();
    const { core, connect } = start({ locks });
    const page = connect();
    let crash!: () => void;
    void locks.request('fluidcad-page-1', () => new Promise<void>((resolve) => {
      crash = resolve;
    }));
    page.send({ type: 'open' });
    page.send({ type: 'alive', lock: 'fluidcad-page-1' });
    page.get(1, '/wait/crashing');
    await vi.waitFor(() => expect(waiting.size).toBe(1));
    expect(core.uiClients.size).toBe(1);
    crash();
    await vi.waitFor(() => expect(core.uiClients.size).toBe(0));
    expect(waiting.get('crashing')!.closed).toBe(true);
  });

  it('notices a port that says it closed', async () => {
    const { core, connect } = start();
    const page = connect();
    page.send({ type: 'open' });
    await vi.waitFor(() => expect(core.uiClients.size).toBe(1));
    page.port.close();
    await vi.waitFor(() => expect(core.uiClients.size).toBe(0));
  });
});
