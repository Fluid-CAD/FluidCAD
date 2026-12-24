// The whole server in a worker: server/src/index.ts as it is, with the shims
// under it and the fake SceneHost in place of the Vite one. Not a design —
// it shows whether anything besides the shimmed modules stands in the way.
import { dispatch } from './transport/router.ts';
import { snapshot } from './snapshot.ts';
import { FILES, PROJECT } from './project.ts';
import { process } from './shims/globals.ts';
import { served } from './shims/http.ts';
import { sockets } from './shims/ws.ts';

let port: MessagePort;
self.onmessage = async ({ data }: MessageEvent) => {
  try {
    if (data.type === 'start') {
      const startedAt = performance.now();
      for (const [path, text] of Object.entries(FILES)) { snapshot.write(path, text); }
      process.env.FLUIDCAD_PROJECT_PATH = PROJECT;
      await import('../../../../server/src/index.ts');
      port = data.port;
      sockets[0].connect(port);
      self.postMessage({ type: 'started', ms: Math.round(performance.now() - startedAt) });
    } else if (data.type === 'call') {
      // index.ts mounts the host guard, which answers 403 to a call without the
      // Host header a local HTTP request carries. There is no network here to guard.
      const call = { ...data.call, headers: { host: 'localhost', ...data.call.headers } };
      const answer = await dispatch(served.app, call).reply;
      const body = answer.body instanceof Uint8Array ? answer.body.slice().buffer : answer.body;
      port.postMessage({ type: 'reply', id: data.id, ...answer, body });
    } else if (data.type === 'fs-calls') {
      self.postMessage({ type: 'fs-calls', calls: Object.fromEntries(snapshot.calls), files: [...snapshot.files.keys()] });
      snapshot.calls.clear();
    } else if (data.type === 'trace') {
      // Answers what was traced since the last ask, and goes on tracing.
      self.postMessage({ type: 'fs-calls', trace: snapshot.trace ?? [] });
      snapshot.trace = [];
    }
  } catch (error: any) {
    self.postMessage({ type: 'failed', message: String(error?.message ?? error), stack: error?.stack });
  }
};
