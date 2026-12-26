import express from 'express';
import { Router } from './router.ts';

/**
 * The routes of `router` on a real `express.Router`, so that Express parses,
 * matches and answers their requests: its ETags, `HEAD`, body limits and
 * error pages are those of the HTTP server. Declares what `router` holds
 * now; a route added to it later is not served.
 */
export function toExpress(router: Router): express.Router {
  const replay = express.Router();
  for (const declaration of router.declarations) {
    if (declaration.kind === 'route') {
      replay[declaration.method](declaration.path, ...declaration.handlers);
    } else if (declaration.handler instanceof Router) {
      replay.use(declaration.path, toExpress(declaration.handler));
    } else {
      replay.use(declaration.path, declaration.handler as express.RequestHandler);
    }
  }
  return replay;
}

/** A router factory whose routers are mounted on an Express app as they are. */
export function expressFactory<Args extends unknown[]>(create: (...args: Args) => Router): (...args: Args) => express.Router {
  return (...args) => toExpress(create(...args));
}
