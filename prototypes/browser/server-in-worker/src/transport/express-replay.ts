// `express` for the repository's own HTTP tests, the way the desktop could keep
// it: routers are declared on the neutral Router, and each is declared again on
// a real express.Router where the app mounts it. Express parses, matches and
// answers every request; the neutral dispatcher is not used.
import { createRequire } from 'node:module';
import { Router } from './router.ts';

const real = createRequire(import.meta.url)('../../../../../node_modules/express');

export { Router };

/** An express.Router with the declarations of a neutral one; anything else is returned as it is. */
export function toExpress(handler: any): any {
  if (!handler?.layers) {
    return handler;
  }
  const router = real.Router();
  for (const { method, paths, handlers } of handler.layers) {
    router[method === null ? 'use' : method.toLowerCase()](paths, ...handlers.map(toExpress));
  }
  return router;
}

export default function express(): any {
  const app = real();
  const use = app.use.bind(app);
  app.use = (...args: any[]) => { use(...args.map(toExpress)); return app; };
  if (process.env.PROVE_ALIAS) { throw new Error('the replay adapter is in use'); }
  return app;
}
express.json = real.json;
express.Router = Router;
express.static = real.static;
