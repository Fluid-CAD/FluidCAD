// The engine worker: calls come in on the worker's own channel; replies and
// everything the server sends its pages go out on one MessagePort, so a push
// made before a reply also arrives before it.
import { dispatch } from '../../../../server/src/http/dispatch.ts';
import type { Router } from '../../../../server/src/http/router.ts';
import { openEngine } from './engine-app.ts';

const calls = new Map<number, AbortController>();
let port: MessagePort;
let routes: Router;

self.onmessage = async ({ data }: MessageEvent) => {
  try {
    if (data.type === 'start') {
      const startedAt = performance.now();
      port = data.port;
      routes = await openEngine(port);
      self.postMessage({ type: 'started', ms: Math.round(performance.now() - startedAt), threads: globalThis.crossOriginIsolated });
    } else if (data.type === 'call') {
      const abort = new AbortController();
      calls.set(data.id, abort);
      const answer = await dispatch(routes, { ...data.call, signal: abort.signal }).finally(() => calls.delete(data.id));
      // A binary body is transferred, not copied; it must own its buffer.
      const body = answer.body instanceof Uint8Array ? answer.body.slice().buffer : answer.body;
      port.postMessage({ type: 'reply', id: data.id, ...answer, body }, body instanceof ArrayBuffer ? [body] : []);
    } else if (data.type === 'abort') {
      calls.get(data.id)?.abort();
    }
  } catch (error: any) {
    if (error?.name !== 'AbortError') {
      self.postMessage({ type: 'failed', message: String(error?.message ?? error), stack: error?.stack });
    }
  }
};
