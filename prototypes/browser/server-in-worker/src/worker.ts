// The engine worker: calls come in on the worker's own channel; replies and
// everything the server sends its pages go out on one MessagePort, so a push
// made before a reply also arrives before it.
import { dispatch } from './transport/router.ts';
import { snapshot } from './snapshot.ts';
import { FILES, PROJECT } from './project.ts';
import { FakeSceneHost } from './fake-scene-host.ts';
import { createEngineApp } from './engine-app.ts';

const calls = new Map<number, () => void>();
let port: MessagePort;
let app: Awaited<ReturnType<typeof createEngineApp>> | null = null;

self.onmessage = async ({ data }: MessageEvent) => {
  try {
    if (data.type === 'start') {
      const startedAt = performance.now();
      for (const [path, text] of Object.entries(FILES)) { snapshot.write(path, text); }
      app = await createEngineApp(PROJECT);
      port = data.port;
      (app.core.wss as any).connect(port);
      self.postMessage({ type: 'started', ms: Math.round(performance.now() - startedAt), threads: globalThis.crossOriginIsolated });
    } else if (data.type === 'call') {
      FakeSceneHost.yields = !data.eager;
      const { reply, abort } = dispatch(app!.app, data.call);
      calls.set(data.id, abort);
      const answer = await reply;
      calls.delete(data.id);
      // A binary body is transferred, not copied; it must own its buffer.
      const body = answer.body instanceof Uint8Array ? answer.body.slice().buffer : answer.body;
      port.postMessage({ type: 'reply', id: data.id, ...answer, body }, body instanceof ArrayBuffer ? [body] : []);
    } else if (data.type === 'abort') {
      calls.get(data.id)?.();
      calls.delete(data.id);
    } else if (data.type === 'fs-calls') {
      self.postMessage({ type: 'fs-calls', calls: Object.fromEntries(snapshot.calls), files: [...snapshot.files.keys()] });
      snapshot.calls.clear();
    }
  } catch (error: any) {
    self.postMessage({ type: 'failed', message: String(error?.message ?? error), stack: error?.stack });
  }
};
