import { match, type MatchFunction, type ParamData } from 'path-to-regexp';
import {
  Router,
  type NextFunction,
  type RouteDeclaration,
  type RouteErrorHandler,
  type RouteHandler,
  type RouteHeaders,
  type RouteRequest,
  type RouteResponse,
} from './router.ts';

/** One request to a router that no server received. */
export interface RouteCall {
  method: string;
  /** Path and query, from the root the router is dispatched at: `/api/scene?part=2`. */
  url: string;
  headers?: Record<string, string>;
  /** The JSON of the request, as text or UTF-8 bytes. Read when `content-type` is `application/json`. */
  body?: string | Uint8Array | null;
  protocol?: string;
  /** Aborted when the caller stops waiting. */
  signal?: AbortSignal;
}

/** What a call was answered, whole: a handler here cannot stream. */
export interface RouteReply {
  status: number;
  /** By lower-case name. */
  headers: Record<string, string>;
  /** Null when there is none: a `HEAD`, a 204 or a 304. */
  body: string | Uint8Array | null;
}

/**
 * Runs one call through a router and resolves with the reply, as Express
 * would route it: the same matcher (`path-to-regexp`), the same order, the
 * same `next`. What belongs to HTTP is left to HTTP: no ETag, no
 * `Content-Length`, no size limit on the body.
 *
 * Rejects only when `signal` aborts before the answer, with its reason; the
 * response then closes with `writableFinished` false, which is how a handler
 * learns that nobody waits for it any more. An error no handler took, and a
 * route no router has, are replies: `{ error }` with a 4xx or 5xx status.
 */
export function dispatch(router: Router, call: RouteCall): Promise<RouteReply> {
  return new Promise((resolve, reject) => {
    const { signal } = call;
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const req = new CallRequest(call);
    const abort = () => {
      reject(signal!.reason);
      res.abandon();
    };
    const res = new CallResponse(req.method, (reply) => {
      signal?.removeEventListener('abort', abort);
      resolve(reply);
    });
    signal?.addEventListener('abort', abort, { once: true });

    let unreadable: unknown;
    try {
      req.readBody();
    } catch (err) {
      unreadable = err;
    }
    runRouter(router, req, res, unreadable, (error) => {
      if (error) {
        console.error(error);
      }
      if (res.headersSent) {
        return;
      }
      // Headers a handler set were for the answer it did not give.
      res.clearHeaders();
      if (error) {
        res.status(errorStatus(error)).json({ error: (error as Error).message ?? String(error) });
      } else {
        res.status(404).json({ error: `Cannot ${req.method} ${req.originalUrl.split('?')[0]}` });
      }
    });
  });
}

/** The status an error asks for (`status` or `statusCode`), when it is one of an error; else 500. */
function errorStatus(error: any): number {
  return [error.status, error.statusCode].find((code) => Number.isInteger(code) && code >= 400 && code < 600) ?? 500;
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

/** The matchers of a declaration's paths, made the first time it is asked. */
const matchers = new WeakMap<RouteDeclaration, MatchFunction<ParamData>[]>();

function matchersOf(declaration: RouteDeclaration): MatchFunction<ParamData>[] {
  let made = matchers.get(declaration);
  if (!made) {
    // The options Express matches with: a trailing slash is optional, case is ignored.
    made = [declaration.path].flat().map((path) => match(path.replace(/\/+$/, '') || '/', {
      end: declaration.kind === 'route', trailing: true, decode: decodeParam,
    }));
    matchers.set(declaration, made);
  }
  return made;
}

function decodeParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw Object.assign(new URIError(`Failed to decode param '${value}'`), { status: 400 });
  }
}

/** Where `path` meets the declaration, or null. A mount at `/` takes every path and no part of it. */
function matchPath(declaration: RouteDeclaration, path: string): { path: string; params: ParamData } | null {
  if (declaration.kind === 'mount' && declaration.path === '/') {
    return { path: '', params: {} };
  }
  for (const matcher of matchersOf(declaration)) {
    const found = matcher(path);
    if (found) {
      return found;
    }
  }
  return null;
}

/** Whether a declaration has a part in this request at all: a route answers its method, and never an error. */
function takes(declaration: RouteDeclaration, method: string, error: unknown): boolean {
  if (declaration.kind === 'mount') {
    return true;
  }
  return !error && declaration.method === (method === 'HEAD' ? 'get' : method.toLowerCase());
}

/**
 * Runs the declarations of `router` in order from `error` on, and calls
 * `leave` when they are all behind: the request as it was found, and the
 * error none of them took.
 */
function runRouter(router: Router, req: CallRequest, res: CallResponse, error: unknown, leave: NextFunction): void {
  const { url, baseUrl, params } = req;
  const { declarations } = router;

  const advance = (index: number, pending: unknown): void => {
    Object.assign(req, { url, baseUrl, params });
    const { path } = req;
    for (let at = index; at < declarations.length; at++) {
      const declaration = declarations[at];
      if (!takes(declaration, req.method, pending)) {
        continue;
      }
      let found: { path: string; params: ParamData } | null;
      try {
        found = matchPath(declaration, path);
      } catch (err) {
        pending ||= err;
        continue;
      }
      if (!found) {
        continue;
      }
      const next: NextFunction = (reason) => {
        if (reason === 'router') {
          advance(declarations.length, undefined);
        } else {
          advance(at + 1, reason === 'route' ? undefined : reason);
        }
      };
      req.params = found.params;
      if (declaration.kind === 'route') {
        runHandlers(declaration.handlers, req, res, next);
        return;
      }
      const mounted = found.path.replace(/\/$/, '');
      const below = url.slice(mounted.length);
      req.baseUrl = baseUrl + mounted;
      req.url = below.startsWith('/') ? below : `/${below}`;
      if (declaration.handler instanceof Router) {
        // Like any middleware, a router is passed by when there is an error.
        if (pending) {
          next(pending);
        } else {
          runRouter(declaration.handler, req, res, undefined, next);
        }
        return;
      }
      runHandler(declaration.handler, pending, req, res, next);
      return;
    }
    leave(pending);
  };
  advance(0, error);
}

/** The handlers of one route, each run by the `next()` of the one before it. */
function runHandlers(handlers: RouteHandler[], req: CallRequest, res: CallResponse, leave: NextFunction): void {
  const advance = (index: number): void => {
    if (index === handlers.length) {
      leave();
      return;
    }
    // A route's handlers take no errors, so one leaves the route at once.
    runHandler(handlers[index], undefined, req, res, (error) => (error ? leave(error) : advance(index + 1)));
  };
  advance(0);
}

function runHandler(handler: RouteHandler | RouteErrorHandler, error: unknown, req: CallRequest, res: CallResponse, next: NextFunction): void {
  const takesErrors = handler.length === 4;
  if (takesErrors !== Boolean(error)) {
    next(error);
    return;
  }
  try {
    const running = takesErrors ? (handler as RouteErrorHandler)(error, req, res, next) : (handler as RouteHandler)(req, res, next);
    if (running instanceof Promise) {
      running.catch((reason) => next(reason || new Error('Rejected promise')));
    }
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// Request and response
// ---------------------------------------------------------------------------

/** The methods a request sends a `Content-Length` with even when it has no body, which makes the body an empty one. */
const METHODS_WITH_BODY = new Set(['POST', 'PUT', 'PATCH']);

/** Express reads no further names than this from a query. */
const MAX_QUERY_NAMES = 1000;

class CallRequest implements RouteRequest {
  readonly method: string;
  readonly originalUrl: string;
  readonly protocol: string;
  readonly headers: RouteHeaders;
  readonly query: Record<string, any>;
  url: string;
  baseUrl = '';
  params: any = {};
  body: any = undefined;
  private readonly content: string | Uint8Array | null;

  constructor(call: RouteCall) {
    this.method = call.method.toUpperCase();
    this.originalUrl = this.url = call.url;
    this.protocol = call.protocol ?? 'http';
    this.headers = Object.fromEntries(Object.entries(call.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]));
    this.content = call.body ?? (METHODS_WITH_BODY.has(this.method) ? '' : null);
    const at = call.url.indexOf('?');
    this.query = parseQuery(at === -1 ? '' : call.url.slice(at));
  }

  get path(): string {
    return this.url.split('?')[0];
  }

  get(name: string): string | undefined {
    return this.headers[name.toLowerCase()] as string | undefined;
  }

  is(type: string): string | false | null {
    if (this.content === null) {
      return null;
    }
    return this.get('content-type')?.split(';')[0].trim().toLowerCase() === type ? type : false;
  }

  /** `body` as `express.json()` would leave it: an empty one is `{}`, and only an object or an array is accepted. */
  readBody(): void {
    if (!this.is('application/json')) {
      return;
    }
    const text = typeof this.content === 'string' ? this.content : new TextDecoder().decode(this.content);
    if (text === '') {
      this.body = {};
      return;
    }
    try {
      const value: unknown = JSON.parse(text);
      if (typeof value !== 'object' || value === null) {
        throw new SyntaxError('The JSON body must be an object or an array.');
      }
      this.body = value;
    } catch (err) {
      throw Object.assign(err, { status: 400 });
    }
  }
}

/** A query (with its `?`) as Express 5 reads one by default: no nesting, a repeated name an array. */
function parseQuery(search: string): Record<string, any> {
  const query: Record<string, any> = Object.create(null);
  let names = 0;
  for (const [name, value] of new URLSearchParams(search)) {
    if (++names > MAX_QUERY_NAMES) {
      break;
    }
    query[name] = name in query ? [query[name], value].flat() : value;
  }
  return query;
}

class CallResponse implements RouteResponse {
  statusCode = 200;
  headersSent = false;
  writableEnded = false;
  writableFinished = false;
  destroyed = false;
  private readonly headers = new Map<string, string>();
  private readonly listeners: { event: 'finish' | 'close'; listener: () => void }[] = [];
  private readonly method: string;
  private readonly answer: (reply: RouteReply) => void;

  constructor(method: string, answer: (reply: RouteReply) => void) {
    this.method = method;
    this.answer = answer;
  }

  status(code: number): this {
    this.statusCode = code;
    return this;
  }

  setHeader(name: string, value: string | number): this {
    this.refuseWhenSent();
    this.headers.set(name.toLowerCase(), String(value));
    return this;
  }

  clearHeaders(): void {
    this.headers.clear();
  }

  json(value: unknown): this {
    if (!this.headers.has('content-type')) {
      this.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    return this.send(JSON.stringify(value));
  }

  send(body?: unknown): this {
    if (body === undefined || body === null) {
      return this.end(null);
    }
    if (body instanceof Uint8Array) {
      if (!this.headers.has('content-type')) {
        this.setHeader('Content-Type', 'application/octet-stream');
      }
      return this.end(body);
    }
    if (typeof body !== 'string') {
      return this.json(body);
    }
    // Text is always UTF-8, whatever charset a handler named.
    const type = this.headers.get('content-type') ?? 'text/html';
    this.setHeader('Content-Type', `${type.replace(/;\s*charset=[^;]*/i, '')}; charset=utf-8`);
    return this.end(body);
  }

  redirect(status: number, location: string): void {
    this.status(status).setHeader('Location', location).end(null);
  }

  on(event: 'finish' | 'close', listener: () => void): this {
    this.listeners.push({ event, listener });
    return this;
  }

  /** The caller left before the answer: closed, and whatever the handler still answers goes nowhere. */
  abandon(): void {
    this.destroyed = true;
    this.emit('close');
  }

  private end(body: string | Uint8Array | null): this {
    this.refuseWhenSent();
    this.headersSent = true;
    this.writableEnded = true;
    if (this.destroyed) {
      return this;
    }
    const contentless = this.statusCode === 204 || this.statusCode === 304;
    if (contentless) {
      this.headers.delete('content-type');
    }
    this.answer({
      status: this.statusCode,
      headers: Object.fromEntries(this.headers),
      body: contentless || this.method === 'HEAD' ? null : body,
    });
    // A turn later, so the caller holds the reply before a listener acts on its having gone out.
    setTimeout(() => {
      this.writableFinished = true;
      this.emit('finish');
      this.destroyed = true;
      this.emit('close');
    }, 0);
    return this;
  }

  private refuseWhenSent(): void {
    if (this.headersSent) {
      throw new Error('The request was already answered.');
    }
  }

  private emit(event: 'finish' | 'close'): void {
    for (const entry of this.listeners.filter((candidate) => candidate.event === event)) {
      entry.listener();
    }
  }
}
