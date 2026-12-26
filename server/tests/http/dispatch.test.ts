import http from 'http';
import express from 'express';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { dispatch, type RouteCall, type RouteReply } from '../../src/http/dispatch.ts';
import { toExpress } from '../../src/http/express.ts';
import { Router, type RouteRequest, type RouteResponse } from '../../src/http/router.ts';

// One router, asked through both transports: over HTTP, where Express answers
// it, and through `dispatch`, where nothing listens. A route must not be able
// to tell which one it is on, so every case is sent to both and compared.

/** What a handler was given, as it reads it. */
function seen(req: RouteRequest<any>): Record<string, unknown> {
  return {
    method: req.method, url: req.url, path: req.path, baseUrl: req.baseUrl, originalUrl: req.originalUrl,
    params: { ...req.params }, query: { ...req.query }, body: req.body ?? null, bodyIsMissing: req.body === undefined,
    json: req.is('application/json'), header: req.get('X-Probe') ?? null, protocol: req.protocol,
  };
}

const answerSeen = (req: RouteRequest<any>, res: RouteResponse) => {
  res.json(seen(req));
};

const teapot = () => Object.assign(new Error('short and stout'), { status: 418 });

function buildRouter(): Router {
  const files = new Router();
  files.get('/:id', answerSeen);
  files.use('/:id/below', answerSeen);

  const api = new Router();
  api.get('/plain', answerSeen);
  api.post('/plain', answerSeen);
  api.put('/plain', answerSeen);
  api.patch('/plain', answerSeen);
  api.delete('/plain', answerSeen);
  api.get('/slash/', answerSeen);
  api.get(['/one', '/other/:name'], answerSeen);
  api.get('/pair/:scope/:name', answerSeen);
  api.get('/version/:name{/:version}', answerSeen);
  api.get('/tree/:id/files/*path', answerSeen);
  api.use('/files', files);
  api.use('/tail', answerSeen);

  api.get('/chain', (_req, res, next) => {
    res.setHeader('X-First', 'ran');
    next();
  }, (_req, res) => {
    res.json({ second: true });
  });
  api.get('/skip', (_req, _res, next) => next('route'), (_req, res) => {
    res.json({ from: 'the skipped handler' });
  });
  api.get('/skip', (_req, res) => {
    res.json({ from: 'the next route' });
  });
  const leaving = new Router();
  leaving.get('/leave', (_req, _res, next) => next('router'));
  leaving.get('/leave', (_req, res) => {
    res.json({ from: 'the router left' });
  });
  api.use(leaving);
  api.get('/leave', (_req, res) => {
    res.json({ from: 'the router after' });
  });

  api.get('/throws', () => {
    throw teapot();
  });
  api.get('/rejects', async () => {
    throw teapot();
  });
  api.get('/rejects-with-nothing', () => Promise.reject());
  api.get('/next-error', (_req, res, next) => {
    res.setHeader('Content-Type', 'image/png');
    next(teapot());
  });
  api.get('/refused', (_req, _res, next) => next({ refused: 'this one is handled' }));
  // Passed by while there is an error, whatever they match.
  api.use((_req, _res, next) => next());
  api.get('/refused', (_req, res) => {
    res.json({ from: 'a route after the error' });
  });
  api.use((err, _req, res, next) => {
    if (err.refused) {
      res.status(403).json({ reason: err.refused });
      return;
    }
    next(err);
  });

  api.get('/send/text', (_req, res) => {
    res.send('<p>é</p>');
  });
  api.get('/send/svg', (_req, res) => {
    res.setHeader('Content-Type', 'image/svg+xml').send('<svg/>');
  });
  api.get('/send/charset', (_req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=latin1').send('é');
  });
  api.get('/send/bytes', (_req, res) => {
    res.send(Buffer.from([0, 1, 254, 255]));
  });
  api.get('/send/png', (_req, res) => {
    res.setHeader('Content-Type', 'image/png').setHeader('X-Size', 4).send(new Uint8Array([137, 80, 78, 71]));
  });
  api.get('/send/object', (_req, res) => {
    res.send({ an: 'object' });
  });
  api.get('/send/nothing', (_req, res) => {
    res.send();
  });
  api.get('/send/null', (_req, res) => {
    res.json(null);
  });
  api.get('/send/no-content', (_req, res) => {
    res.status(204).send('not sent');
  });
  api.get('/send/elsewhere', (_req, res) => {
    res.redirect(302, '/api/plain');
  });
  api.get('/send/twice', (_req, res) => {
    res.json({ first: true });
    try {
      res.json({ second: true });
    } catch {
      twice.refused++;
    }
  });
  return api;
}

const twice = { refused: 0 };
/** The headers a handler sets, or that its way of answering implies. The rest are HTTP's own. */
const COMPARED = ['content-type', 'x-first', 'x-size', 'location'];

type Answer = { status: number; headers: Record<string, string>; body: string };

let root: Router;
let server: http.Server;

beforeAll(async () => {
  root = new Router();
  root.use('/api', buildRouter());
  const app = express();
  app.use(express.json());
  app.use(toExpress(root));
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Sent as written: `fetch` would normalize the path. */
function overHttp(call: RouteCall): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const body = call.body ?? null;
    const headers = { ...call.headers, ...(body !== null || call.method !== 'GET' ? { 'Content-Length': Buffer.byteLength(body ?? '') } : {}) };
    const req = http.request({ host: '127.0.0.1', port: (server.address() as { port: number }).port, method: call.method, path: call.url, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode!, headers: compared(res.headers), body: Buffer.concat(chunks).toString('latin1') }));
    });
    req.on('error', reject);
    req.end(body ?? undefined);
  });
}

async function dispatched(call: RouteCall): Promise<Answer> {
  const reply = await dispatch(root, call);
  return { status: reply.status, headers: compared(reply.headers), body: Buffer.from(reply.body ?? '').toString('latin1') };
}

function compared(headers: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(COMPARED.filter((name) => headers[name] !== undefined).map((name) => [name, String(headers[name])]));
}

/** The one answer both transports gave. */
async function both(url: string, call: Partial<RouteCall> = {}): Promise<Answer & { json: any }> {
  const sent = { method: 'GET', ...call, url: `/api${url}` };
  const [express, neutral] = [await overHttp(sent), await dispatched(sent)];
  expect(neutral).toEqual(express);
  let json: any;
  try {
    json = JSON.parse(Buffer.from(neutral.body, 'latin1').toString('utf8'));
  } catch {
    json = undefined;
  }
  return { ...neutral, json };
}

describe('a request reads the same on Express and through dispatch', () => {
  it.each(['/plain', '/plain/', '/PLAIN', '/slash', '/slash/', '/one', '/other/a%20b', '/pair/@acme/nest',
    '/version/nest', '/version/nest/1.2.3', '/tree/7/files/a/b%2Fc/d.css', '/tree/7/files/%C3%A9'])('path %s', async (url) => {
    expect((await both(url)).status).toBe(200);
  });

  it('gives a wildcard as its decoded segments', async () => {
    expect((await both('/tree/7/files/a/b%2Fc/d.css')).json.params).toEqual({ id: '7', path: ['a', 'b/c', 'd.css'] });
  });

  it.each(['?a=1', '?a=1&a=2&a=3', '?a[b]=1&a[]=2', '?a', '?a=', '?=x', '?a=b=c', '?a=1&&b=2', '??a=1', '?a=1+2%2B3', '?a=%zz&b=%C3%A9', '?a=%ff',
    '?toString=1&__proto__=2', `?${Array.from({ length: 1100 }, (_, i) => `n${i}=${i}`).join('&')}`])('query %.40s', async (query) => {
    expect((await both(`/plain${query}`)).status).toBe(200);
  });

  it('reads a repeated name as an array and leaves brackets in the name', async () => {
    expect((await both('/plain?a=1&a=2&b[c]=3')).json.query).toEqual({ a: ['1', '2'], 'b[c]': '3' });
  });

  it('knows where a nested router is mounted', async () => {
    expect((await both('/files/7?x=1')).json).toMatchObject({ baseUrl: '/api/files', url: '/7?x=1', path: '/7', originalUrl: '/api/files/7?x=1', params: { id: '7' } });
    expect((await both('/files/7/below?x=1')).json).toMatchObject({ baseUrl: '/api/files/7/below', url: '/?x=1', params: { id: '7' } });
    expect((await both('/tail/a/b')).json).toMatchObject({ baseUrl: '/api/tail', url: '/a/b' });
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('body of a %s', async (method) => {
    const json = { 'Content-Type': 'application/json; charset=utf-8', 'X-Probe': 'yes' };
    expect((await both('/plain', { method, headers: json, body: '{"a":[1,"é"]}' })).json).toMatchObject({ body: { a: [1, 'é'] }, json: 'application/json', header: 'yes' });
    expect((await both('/plain', { method, headers: json, body: '[]' })).json.body).toEqual([]);
    expect((await both('/plain', { method, headers: json, body: '' })).json.body).toEqual({});
    expect((await both('/plain', { method, headers: { 'Content-Type': 'text/plain' }, body: '{}' })).json).toMatchObject({ bodyIsMissing: true, json: false });
  });

  it('body given as bytes, or not at all', async () => {
    const headers = { 'content-type': 'application/json' };
    expect((await dispatch(root, { method: 'POST', url: '/api/plain', headers, body: new TextEncoder().encode('{"a":"é"}') })).body).toContain('"body":{"a":"é"}');
    expect((await both('/plain', { method: 'POST', headers })).json.body).toEqual({});
    expect((await both('/plain')).json).toMatchObject({ bodyIsMissing: true, json: null });
  });
});

describe('handlers run in the same order on Express and through dispatch', () => {
  it('next() goes on, next("route") leaves the route, next("router") the router', async () => {
    expect(await both('/chain')).toMatchObject({ json: { second: true }, headers: { 'x-first': 'ran' } });
    expect((await both('/skip')).json).toEqual({ from: 'the next route' });
    expect((await both('/leave')).json).toEqual({ from: 'the router after' });
  });

  it('an error goes to the next handler that takes errors, past every one that does not', async () => {
    expect(await both('/refused')).toMatchObject({ status: 403, json: { reason: 'this one is handled' } });
  });

  // Express writes these as a page of its own, so the bodies are not compared.
  it.each([
    ['/throws', 418], ['/rejects', 418], ['/next-error', 418], ['/rejects-with-nothing', 500], ['/other/%zz', 400], ['/nowhere', 404],
  ])('%s, which nobody answers, is a %i', async (url, status) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const call = { method: 'GET', url: `/api${url}` };
    expect((await overHttp(call)).status).toBe(status);
    const reply = await dispatch(root, call);
    expect(reply).toMatchObject({ status, headers: { 'content-type': 'application/json; charset=utf-8' } });
    expect(JSON.parse(reply.body as string)).toEqual({ error: expect.any(String) });
  });

  it.each(['{"a":', '"text"', '7', 'null'])('a body of %s is a 400, before any route', async (body) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const call = { method: 'POST', url: '/api/plain', headers: { 'Content-Type': 'application/json' }, body };
    expect((await overHttp(call)).status).toBe(400);
    expect((await dispatch(root, call)).status).toBe(400);
  });

  it('a method the path does not answer is a 404', async () => {
    const call = { method: 'POST', url: '/api/one' };
    expect((await overHttp(call)).status).toBe(404);
    expect((await dispatch(root, call)).status).toBe(404);
  });
});

describe('an answer is the same from Express and from dispatch', () => {
  it.each(['text', 'svg', 'charset', 'bytes', 'png', 'object', 'nothing', 'null', 'no-content'])('send %s', async (kind) => {
    await both(`/send/${kind}`);
  });

  it('bytes stay bytes', async () => {
    const reply = await dispatch(root, { method: 'GET', url: '/api/send/png' });
    expect(reply).toEqual({ status: 200, headers: { 'content-type': 'image/png', 'x-size': '4' }, body: new Uint8Array([137, 80, 78, 71]) });
  });

  it('HEAD is the GET without its body', async () => {
    const call = { method: 'HEAD', url: '/api/send/png' };
    const [express, neutral] = [await overHttp(call), await dispatched(call)];
    expect(neutral).toEqual(express);
    expect(neutral).toMatchObject({ status: 200, headers: { 'x-size': '4' }, body: '' });
  });

  it('a redirect names where to', async () => {
    const call = { method: 'GET', url: '/api/send/elsewhere' };
    const { status, headers } = await overHttp(call);
    const reply = await dispatched(call);
    expect([reply.status, reply.headers.location]).toEqual([status, headers.location]);
  });

  it('a second answer is refused, and the first one stands', async () => {
    twice.refused = 0;
    expect((await both('/send/twice')).json).toEqual({ first: true });
    expect(twice.refused).toBe(2);
  });
});

describe('a handler hears how its answer ended', () => {
  /** The events of a response held until `release`, each with what it said of itself. */
  function held() {
    const events: { event: string; ended: boolean; finished: boolean; destroyed: boolean }[] = [];
    let release = () => {};
    let started = () => {};
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    let answered: Promise<void>;
    const router = new Router();
    router.get('/held', (_req, res) => {
      for (const event of ['finish', 'close'] as const) {
        res.on(event, () => events.push({ event, ended: res.writableEnded, finished: res.writableFinished, destroyed: res.destroyed }));
      }
      answered = new Promise<void>((resolve) => {
        release = resolve;
      }).then(() => {
        res.status(200).json({ late: true });
      });
      started();
      return answered;
    });
    return { router, events, running, release: async () => {
      release();
      await answered;
    } };
  }

  const FINISHED = [
    { event: 'finish', ended: true, finished: true, destroyed: false },
    { event: 'close', ended: true, finished: true, destroyed: true },
  ];
  const LEFT = [{ event: 'close', ended: false, finished: false, destroyed: true }];

  async function expressEvents(leave: boolean) {
    const { router, events, running, release } = held();
    const app = express();
    app.use(toExpress(router));
    const listener = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => listener.once('listening', () => resolve()));
    const caller = new AbortController();
    const reply = fetch(`http://127.0.0.1:${(listener.address() as { port: number }).port}/held`, { signal: caller.signal }).then((res) => res.text(), () => null);
    await running;
    if (leave) {
      caller.abort();
      await vi.waitFor(() => expect(events).toHaveLength(1));
    }
    await release();
    await reply;
    await new Promise<void>((resolve) => listener.close(() => resolve()));
    return events;
  }

  it('finish then close, once it went out, after the caller has the reply', async () => {
    const { router, events, running, release } = held();
    const reply: Promise<RouteReply> = dispatch(router, { method: 'GET', url: '/held' });
    await running;
    await release();
    expect((await reply).body).toBe('{"late":true}');
    expect(events).toEqual([]);
    await vi.waitFor(() => expect(events).toHaveLength(2));
    expect(events).toEqual(FINISHED);
    expect(await expressEvents(false)).toEqual(FINISHED);
  });

  it('close alone when the caller left first, and the late answer goes nowhere', async () => {
    const { router, events, running, release } = held();
    const caller = new AbortController();
    const reply = dispatch(router, { method: 'GET', url: '/held', signal: caller.signal });
    const refused = expect(reply).rejects.toThrow('the page moved on');
    await running;
    caller.abort(new Error('the page moved on'));
    await refused;
    await release();
    expect(events).toEqual(LEFT);
    expect(await expressEvents(true)).toEqual(LEFT);
  });

  it('nothing runs for a caller that had already left', async () => {
    const { router, events } = held();
    await expect(dispatch(router, { method: 'GET', url: '/held', signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' });
    expect(events).toEqual([]);
  });

  it('a caller that leaves after the reply changes nothing', async () => {
    const { router, events, running, release } = held();
    const caller = new AbortController();
    const reply = dispatch(router, { method: 'GET', url: '/held', signal: caller.signal });
    await running;
    await release();
    await reply;
    caller.abort();
    await vi.waitFor(() => expect(events).toHaveLength(2));
    expect(events).toEqual(FINISHED);
  });
});
