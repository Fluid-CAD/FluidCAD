// The product's engine app in a worker, reached through the product's own
// `MessagePortConnections`, with three routes the check looks through.
import { browserFiles } from '../../../../lib/dist/platform/browser.js';
import { Bytes } from '../../../../server/src/bytes.ts';
import { createEngineApp } from '../../../../server/src/engine-app.ts';
import { BrowserSceneHost } from '../../../../server/src/host/browser-scene-host.ts';
import { dispatch } from '../../../../server/src/http/dispatch.ts';
import { Router } from '../../../../server/src/http/router.ts';
import { MessagePortConnections } from '../../../../server/src/message-port-connections.ts';
import { FILES, PROJECT } from '../../server-in-worker/src/project.ts';

const root = new Router();
const connections = new MessagePortConnections({ answer: (call) => dispatch(root, call) });
/** The streams open now, and the requests given up. */
const seen = { pages: 0, abandoned: 0 };
const pages = new Set<{ send(text: string): void }>();
connections.onConnection((connection) => {
  pages.add(connection);
  seen.pages += 1;
  connection.onClose(() => {
    pages.delete(connection);
    seen.pages -= 1;
  });
});

root.get('/probe/seen', (_req, res) => void res.json(seen));
root.get('/probe/wait', (_req, res) => {
  res.on('close', () => {
    seen.abandoned += 1;
  });
});
root.get('/probe/push/:n', (req, res) => {
  pages.forEach((page) => page.send(JSON.stringify({ type: 'probe', n: Number(req.params.n) })));
  res.json({ n: Number(req.params.n) });
});
root.get('/probe/bytes/:length', (req, res) => {
  const bytes = new Uint8Array(Number(req.params.length));
  bytes.forEach((_, i) => {
    bytes[i] = i % 251;
  });
  res.send(Bytes.giveAway(bytes));
});

let engine: Promise<unknown> | null = null;
self.onmessage = async ({ data }: MessageEvent) => {
  try {
    engine ??= (async () => {
      Object.entries({ ...FILES, ...data.files }).forEach(([path, text]) => browserFiles.load(path, text as string));
      const app = createEngineApp({ projectPath: PROJECT, host: new BrowserSceneHost(), connections, startedAt: new Date().toISOString() });
      root.use('/api', app.api);
      await app.start();
    })();
    await engine;
    connections.accept(data.port);
    self.postMessage({ type: 'accepted' });
  } catch (error: any) {
    self.postMessage({ type: 'failed', message: String(error?.stack ?? error) });
  }
};
