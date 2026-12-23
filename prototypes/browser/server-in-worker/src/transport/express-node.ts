// `express` for the repository's own HTTP tests: the neutral router behind a
// Node `http.createServer`, so the tests that start a real server exercise the
// dispatcher and not Express (run-route-tests.mjs aliases `express` to this).
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { Router, dispatch } from './router.ts';

export { Router };
export default function express(): any {
  if (process.env.PROVE_ALIAS) { throw new Error('the neutral router is in use'); }
  const router = Router();
  const app = (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v)]));
      const { reply, abort } = dispatch(router, { method: req.method!, url: req.url!, headers, body: chunks.length > 0 ? Buffer.concat(chunks) : null });
      res.on('close', () => { if (!res.writableFinished) { abort(); } });
      void reply.then(({ status, headers: out, body }) => {
        res.writeHead(status, out);
        res.end(body ?? undefined);
      });
    });
  };
  return Object.assign(app, { use: (router as any).use, get: router.get, post: router.post, put: router.put, patch: router.patch, delete: router.delete, listen: (...args: any[]) => createServer(app).listen(...args) });
}
express.json = () => (_req: any, _res: any, next: () => void) => next();
express.Router = Router;
express.static = () => (_req: any, _res: any, next: () => void) => next();
