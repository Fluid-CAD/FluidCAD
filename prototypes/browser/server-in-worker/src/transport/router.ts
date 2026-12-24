// A transport-neutral stand-in for Express's Router: the part of Express that
// server/src uses, with no Node in it. Paths are matched by path-to-regexp,
// the same package and version Express 5 matches them with.
import { match, type MatchFunction, type ParamData } from 'path-to-regexp';

export type RouteRequest = {
  method: string;
  /** Path and query, relative to the mount point; `baseUrl` + `url` is `originalUrl`. */
  url: string;
  path: string;
  baseUrl: string;
  originalUrl: string;
  protocol: string;
  headers: Record<string, string>;
  params: Record<string, any>;
  query: Record<string, any>;
  body: any;
  get(name: string): string | undefined;
  is(type: string): string | false;
};
export type Reply = { status: number; headers: Record<string, string>; body: string | Uint8Array | null };
export type NextFunction = (error?: any) => void;
export type RequestHandler = (req: any, res: any, next: NextFunction) => any;
export type ErrorRequestHandler = (error: any, req: any, res: any, next: NextFunction) => any;
type Handler = RequestHandler | ErrorRequestHandler;

/** The response a handler writes to. It answers once, as one reply. */
export class RouteResponse {
  statusCode = 200;
  headersSent = false;
  writableEnded = false;
  writableFinished = false;
  /** The caller stopped waiting (its fetch was aborted) before an answer. */
  destroyed = false;
  readonly locals: Record<string, any> = {};
  private readonly headers = new Map<string, string>();
  private readonly listeners = new Map<string, (() => void)[]>();

  constructor(readonly req: RouteRequest, private readonly answer: (reply: Reply) => void) {}

  status(code: number): this { this.statusCode = code; return this; }
  setHeader(name: string, value: string | number): this { this.headers.set(name.toLowerCase(), String(value)); return this; }
  set(name: string, value: string): this { return this.setHeader(name, value); }
  getHeader(name: string): string | undefined { return this.headers.get(name.toLowerCase()); }
  type(name: string): this {
    const types: Record<string, string> = { html: 'text/html; charset=utf-8', json: 'application/json; charset=utf-8', text: 'text/plain; charset=utf-8' };
    return this.setHeader('content-type', types[name] ?? name);
  }
  json(value: unknown): this {
    if (!this.headers.has('content-type')) { this.type('json'); }
    return this.end(JSON.stringify(value));
  }
  send(body?: any): this {
    if (body !== null && typeof body === 'object' && !(body instanceof Uint8Array)) {
      return this.json(body);
    }
    if (!this.headers.has('content-type')) {
      this.setHeader('content-type', body instanceof Uint8Array ? 'application/octet-stream' : 'text/html; charset=utf-8');
    }
    return this.end(body);
  }
  redirect(status: number, location: string): this { return this.status(status).setHeader('location', location).end(); }
  sendStatus(code: number): this { return this.status(code).type('text').end(String(code)); }
  end(body?: string | Uint8Array): this {
    if (this.writableEnded) {
      throw new Error('The response was already sent.');
    }
    this.headersSent = this.writableEnded = this.writableFinished = true;
    if (!this.destroyed) {
      this.answer({ status: this.statusCode, headers: Object.fromEntries(this.headers), body: body ?? null });
    }
    queueMicrotask(() => { this.emit('finish'); this.emit('close'); });
    return this;
  }
  on(event: string, listener: () => void): this {
    (this.listeners.get(event) ?? this.listeners.set(event, []).get(event)!).push(listener);
    return this;
  }
  once(event: string, listener: () => void): this { return this.on(event, listener); }
  /** The caller went away: `close` fires while `writableFinished` is still false, as on a dropped socket. */
  abort(): void {
    if (!this.writableEnded && !this.destroyed) {
      this.destroyed = true;
      this.emit('close');
    }
  }
  private emit(event: string): void {
    const listeners = this.listeners.get(event) ?? [];
    this.listeners.delete(event);
    listeners.forEach((listener) => listener());
  }
}

type Layer = { method: string | null; prefix: boolean; paths: string[]; matchers: MatchFunction<ParamData>[]; handlers: Handler[] };

const flatten = (handlers: any[]): Handler[] => handlers.flat(Infinity);

export function Router(): any {
  const layers: Layer[] = [];

  const add = (method: string | null, prefix: boolean, paths: string | string[], handlers: Handler[]) => {
    const list = Array.isArray(paths) ? paths : [paths];
    // `use('/')` matches everything; a prefix match stops at a segment boundary.
    const matchers = list.map((path) => match(prefix ? path.replace(/\/$/, '') || '/' : path, { end: !prefix, trailing: true, decode: decodeURIComponent }));
    layers.push({ method, prefix, paths: list, matchers: prefix && list[0] === '/' ? [] : matchers, handlers });
  };

  /** Runs the layers from `index`; `next()` moves on, `next(error)` skips to the error handlers. */
  const router = (req: RouteRequest, res: RouteResponse, out: NextFunction) => {
    const base = { baseUrl: req.baseUrl, url: req.url, path: req.path, params: req.params };
    const step = (layerIndex: number, handlerIndex: number, error: any): void => {
      Object.assign(req, base);
      const layer = layers[layerIndex];
      if (!layer) {
        out(error);
        return;
      }
      const skip = () => step(layerIndex + 1, 0, error);
      if (layer.method !== null && layer.method !== req.method && !(layer.method === 'GET' && req.method === 'HEAD')) {
        return skip();
      }
      let found: { path: string; params: any } | false = layer.matchers.length === 0 ? { path: '', params: {} } : false;
      for (const matcher of layer.matchers) {
        found = found || matcher(base.path);
      }
      if (!found) {
        return skip();
      }
      const handler = layer.handlers[handlerIndex];
      if (!handler) {
        return skip();
      }
      req.params = { ...base.params, ...found.params };
      if (layer.prefix && found.path) {
        const matched = found.path.replace(/\/$/, '');
        const rest = base.url.slice(matched.length);
        req.baseUrl = base.baseUrl + matched;
        req.url = rest.startsWith('/') ? rest : `/${rest}`;
        req.path = req.url.split('?')[0];
      }
      let called = false;
      const next = (value?: any) => {
        if (called) { return; }
        called = true;
        if (value === 'route') { step(layerIndex + 1, 0, error); return; }
        step(layerIndex, handlerIndex + 1, value ?? error);
      };
      if ((handler.length === 4) !== (error !== undefined)) {
        next(error);
        return;
      }
      try {
        const done = error !== undefined
          ? (handler as ErrorRequestHandler)(error, req, res, (value?: any) => { called = true; step(layerIndex, handlerIndex + 1, value); })
          : (handler as RequestHandler)(req, res, next);
        // Express 5: a rejected handler is `next(error)`.
        if (done && typeof done.then === 'function') {
          done.then(undefined, (reason: any) => { called = false; next(reason ?? new Error('Rejected promise')); });
        }
      } catch (reason) {
        called = false;
        next(reason);
      }
    };
    step(0, 0, undefined);
  };

  for (const method of ['get', 'post', 'put', 'patch', 'delete'] as const) {
    (router as any)[method] = (paths: string | string[], ...handlers: any[]) => { add(method.toUpperCase(), false, paths, flatten(handlers)); return router; };
  }
  (router as any).use = (...args: any[]) => {
    const path = typeof args[0] === 'string' ? args.shift() : '/';
    add(null, true, path, flatten(args));
    return router;
  };
  /** What was declared, in order: enough to declare it again on another router (express-replay.ts). */
  (router as any).layers = layers;
  return router;
}

/** `a=1&a=2` → `{ a: ['1', '2'] }`, as Express 5's default (`simple`) parser reads a query. */
function parseQuery(search: string): Record<string, any> {
  const query: Record<string, any> = Object.create(null);
  for (const [name, value] of new URLSearchParams(search)) {
    query[name] = name in query ? [].concat(query[name], value as never) : value;
  }
  return query;
}

export type Call = { method: string; url: string; headers?: Record<string, string>; body?: string | Uint8Array | null; protocol?: string };

export function buildRequest({ method, url, headers = {}, body = null, protocol = 'http' }: Call): RouteRequest {
  const at = url.indexOf('?');
  const type = headers['content-type'] ?? '';
  return {
    method, url, originalUrl: url, baseUrl: '', path: at === -1 ? url : url.slice(0, at), protocol, headers, params: {},
    query: parseQuery(at === -1 ? '' : url.slice(at + 1)),
    // Only JSON is ever parsed: `express.json()` is the one body parser the server mounts.
    body: undefined,
    get: (name) => headers[name.toLowerCase()],
    is: (wanted) => (body !== null && type.split(';')[0].trim().toLowerCase() === wanted ? wanted : false),
  };
}

/** Sends one call through a router. `abort` tells the handler its caller went away. */
export function dispatch(router: any, call: Call): { reply: Promise<Reply>; abort(): void } {
  const req = buildRequest(call);
  let abort = () => {};
  const reply = new Promise<Reply>((resolve) => {
    const res = new RouteResponse(req, resolve);
    abort = () => res.abort();
    const fail = (status: number, message: string) => {
      if (!res.writableEnded) { res.status(status).json({ error: message }); }
    };
    if (call.body && req.is('application/json')) {
      try {
        req.body = JSON.parse(typeof call.body === 'string' ? call.body : new TextDecoder().decode(call.body));
      } catch (error: any) {
        fail(400, error.message);
        return;
      }
    }
    router(req, res, (error?: any) => {
      fail(error ? error.status ?? 500 : 404, error ? String(error?.message ?? error) : `Cannot ${req.method} ${req.originalUrl}`);
    });
  });
  return { reply, abort };
}
