import http from 'http';
import type { Router } from '../../src/http/router.ts';
import express from './express.ts';

/**
 * One `POST` of a JSON body to `path` of a router mounted at `/api`, over
 * HTTP: the status and the parsed answer. The server lives for the one
 * request, so a test that builds a router per case has nothing to close.
 */
export async function postToRouter(router: Router, path: string, body: unknown): Promise<{ status: number; body: any }> {
  const app = express();
  app.use(express.json());
  app.use('/api', router);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  try {
    const addr = server.address();
    const res = await fetch(`http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}/api${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
