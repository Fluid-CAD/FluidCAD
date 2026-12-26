import http from 'http';
import express from 'express';
import { dispatch } from '../../src/http/dispatch.ts';
import { toExpress } from '../../src/http/express.ts';
import { Router, type RouteHandler } from '../../src/http/router.ts';

/** What the tests ask of an app: the calls of Express's they make, on either transport. */
export interface RouteApp extends http.RequestListener {
  use(...args: any[]): unknown;
  get(path: string, handler: RouteHandler): unknown;
  post(path: string, handler: RouteHandler): unknown;
  listen(...args: any[]): http.Server;
}

/**
 * Express, as the route tests mount the server's routers on it: import this
 * in its place, and `app.use('/api', createSceneRouter(…))` takes a neutral
 * {@link Router}.
 *
 * The tests that import it run twice (the `routes-dispatched` project of
 * `vitest.config.ts`). The first time the app is an Express one, which
 * serves the routers as the HTTP server does. The second time Express has no
 * part in it: a bare Node server hands every request to {@link dispatch},
 * so the same requests must get the same answers from both.
 */
export default function app(): RouteApp {
  return process.env.ROUTE_TRANSPORT === 'dispatch' ? dispatchedApp() : expressApp();
}

// `dispatchedApp` reads JSON bodies itself, as `dispatch` always does.
app.json = (options?: Parameters<typeof express.json>[0]) => (
  process.env.ROUTE_TRANSPORT === 'dispatch' ? ((_req, _res, next) => next()) satisfies RouteHandler : express.json(options)
);

function expressApp(): RouteApp {
  const served = express();
  const use = served.use.bind(served) as (...args: unknown[]) => unknown;
  return Object.assign(served, {
    use: (...args: unknown[]) => use(...args.map((arg) => (arg instanceof Router ? toExpress(arg) : arg))),
  });
}

function dispatchedApp(): RouteApp {
  const routes = new Router();
  const listener = (req: http.IncomingMessage, res: http.ServerResponse) => {
    void answer(routes, req, res);
  };
  return Object.assign(listener, {
    use: routes.use.bind(routes),
    get: routes.get.bind(routes),
    post: routes.post.bind(routes),
    listen: (...args: any[]) => http.createServer(listener).listen(...args),
  });
}

async function answer(routes: Router, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const left = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) {
      left.abort();
    }
  });
  const chunks: Buffer[] = [];
  try {
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const reply = await dispatch(routes, {
      method: req.method!,
      url: req.url!,
      headers: Object.fromEntries(Object.entries(req.headers).map(([name, value]) => [name, String(value)])),
      body: chunks.length > 0 ? Buffer.concat(chunks) : null,
      signal: left.signal,
    });
    res.writeHead(reply.status, reply.headers).end(reply.body ?? undefined);
  } catch (err) {
    if (!left.signal.aborted) {
      throw err;
    }
  }
}
