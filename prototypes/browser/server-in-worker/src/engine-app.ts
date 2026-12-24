// The product's engine app as a browser's worker makes it: the project in
// memory, the browser's scene host, the page on a MessagePort.
import { browserFiles } from '../../../../lib/dist/platform/browser.js';
import type { Connection, ConnectionSource } from '../../../../server/src/connections.ts';
import { createEngineApp } from '../../../../server/src/engine-app.ts';
import { BrowserSceneHost } from '../../../../server/src/host/browser-scene-host.ts';
import { Router } from '../../../../server/src/http/router.ts';
import { FILES, PROJECT } from './project.ts';

/** The port the page handed over. It also carries the replies, so its messages from here are text and those are not. */
class PortConnection implements Connection {
  // A port does not say when its other end is gone; here it ends with the worker.
  readonly isOpen = true;
  constructor(private readonly port: MessagePort) {
    port.start();
  }
  send(text: string): void { this.port.postMessage(text); }
  close(): void { this.port.close(); }
  onMessage(listener: (text: string) => void): void { this.port.addEventListener('message', ({ data }) => listener(data)); }
  onClose(): void {}
}

class PortConnections implements ConnectionSource {
  private listener: (connection: Connection) => void = () => {};
  onConnection(listener: (connection: Connection) => void): void { this.listener = listener; }
  connect(port: MessagePort): void { this.listener(new PortConnection(port)); }
}

/** Opens the project and connects `port`, once the kernel is ready. */
export async function openEngine(port: MessagePort): Promise<Router> {
  Object.entries(FILES).forEach(([path, text]) => browserFiles.load(path, text));
  const connections = new PortConnections();
  const engine = createEngineApp({
    projectPath: PROJECT, host: new BrowserSceneHost(), connections, startedAt: new Date().toISOString(),
  });
  await engine.start();
  connections.connect(port);
  return new Router().use('/api', engine.api);
}
