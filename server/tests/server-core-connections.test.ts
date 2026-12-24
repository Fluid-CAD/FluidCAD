import { afterEach, describe, expect, it, vi } from 'vitest';
import http from 'http';
import { WebSocket } from 'ws';
import { createServerCore as createPublishedCore } from '../src/api.ts';
import type { Connection, ConnectionSource } from '../src/connections.ts';
import { createServerCore } from '../src/server-core.ts';

// The core reaches its pages through a `ConnectionSource`. The other core
// tests run it over WebSockets; here a pair of message ports carries it, with
// no server and no socket anywhere.

/** The core's end of a page's channel. A port does not say when its other end is gone, so the page says goodbye. */
class PortConnection implements Connection {
  isOpen = true;
  private readonly port: MessagePort;
  private readonly closed: (() => void)[] = [];

  constructor(port: MessagePort) {
    this.port = port;
    port.addEventListener('message', (event) => {
      if (event.data === null) {
        this.close();
      }
    });
    port.start();
  }

  send(text: string): void {
    if (this.isOpen) {
      this.port.postMessage(text);
    }
  }

  close(): void {
    if (this.isOpen) {
      this.isOpen = false;
      this.port.close();
      this.closed.forEach((listener) => listener());
    }
  }

  onMessage(listener: (text: string) => void): void {
    this.port.addEventListener('message', (event) => {
      if (event.data !== null) {
        listener(event.data);
      }
    });
  }

  onClose(listener: () => void): void {
    this.closed.push(listener);
  }
}

class Ports implements ConnectionSource {
  private listener: (connection: Connection) => void = () => {};
  private readonly pages: MessagePort[] = [];

  onConnection(listener: (connection: Connection) => void): void {
    this.listener = listener;
  }

  connect() {
    const { port1, port2 } = new MessageChannel();
    this.pages.push(port1);
    const received: any[] = [];
    port1.onmessage = (event) => received.push(JSON.parse(event.data));
    this.listener(new PortConnection(port2));
    return {
      received,
      types: () => received.map((msg) => msg.type),
      send: (msg: unknown) => port1.postMessage(JSON.stringify(msg)),
      sendText: (text: string) => port1.postMessage(text),
      leave: () => port1.postMessage(null),
    };
  }

  close(): void {
    this.pages.forEach((port) => port.close());
  }
}

const SCENE = { type: 'scene-rendered', result: [], absPath: '/ws/a.part.js', sceneKind: 'part', rollbackStop: -1 } as any;

describe('the server core over connections that are no WebSockets', () => {
  let ports: Ports;

  afterEach(() => {
    ports.close();
  });

  function start() {
    ports = new Ports();
    return createServerCore(ports);
  }

  it('replays what a page missed, then broadcasts to every page', async () => {
    const core = start();
    core.broadcastToUI({ type: 'init-complete', success: true });
    core.broadcastToUI(SCENE);
    const [first, second] = [ports.connect(), ports.connect()];
    core.broadcastToUI({ type: 'processing-file' });
    await vi.waitFor(() => expect(second.received).toHaveLength(3));
    expect(first.types()).toEqual(['init-complete', 'scene-rendered', 'processing-file']);
    expect(second.received).toEqual(first.received);
  });

  it('hands the entry its messages with the connection to answer on, and drops what is no JSON', async () => {
    const core = start();
    core.setMessageHandler((_sessionId, msg, connection) => {
      connection.send(JSON.stringify({ type: 'heard', what: msg.type }));
    });
    const [asking, other] = [ports.connect(), ports.connect()];
    asking.sendText('{ not json');
    asking.send({ type: 'editor-hello' });
    await vi.waitFor(() => expect(asking.received).toEqual([{ type: 'heard', what: 'editor-hello' }]));
    expect(other.received).toEqual([]);
  });

  it('takes a capture from the page that shows the scene', async () => {
    const core = start();
    core.broadcastToUI(SCENE);
    const page = ports.connect();
    page.send({ type: 'ui-hello', sceneAcks: true });
    page.send({ type: 'scene-applied', version: 1 });
    await vi.waitFor(() => expect(core.isLatestSceneApplied()).toBe(true));
    const shot = core.requestScreenshot({});
    await vi.waitFor(() => expect(page.types()).toContain('take-screenshot'));
    const { requestId } = page.received.find((msg) => msg.type === 'take-screenshot');
    page.send({ type: 'screenshot-result', requestId, success: true, data: Buffer.from('png').toString('base64') });
    expect(Buffer.from(await shot).toString()).toBe('png');
  });

  it('forgets a page that left, and sends it nothing more', async () => {
    const core = start();
    const left: string[] = [];
    core.setDisconnectHandler((sessionId) => left.push(sessionId));
    const [leaving, staying] = [ports.connect(), ports.connect()];
    const [{ sessionId }] = core.uiClients;
    leaving.leave();
    await vi.waitFor(() => expect(left).toEqual([sessionId]));
    expect(core.uiClients.size).toBe(1);
    core.broadcastToUI({ type: 'processing-file' });
    await vi.waitFor(() => expect(staying.types()).toEqual(['processing-file']));
    expect(leaving.received).toEqual([]);
  });
});

describe('createServerCore of fluidcad/server/api', () => {
  it('takes the HTTP server of a host, and gives it the WebSocket server back', async () => {
    const server = http.createServer();
    const core = createPublishedCore(server, { verifyClient: ({ req }) => req.headers.origin !== 'http://stranger.example' });
    core.broadcastToUI({ type: 'init-complete', success: true });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const url = `ws://127.0.0.1:${(server.address() as { port: number }).port}`;
    try {
      const page = new WebSocket(url);
      const first = await new Promise<string>((resolve, reject) => {
        page.once('message', (raw) => resolve(String(raw)));
        page.once('error', reject);
      });
      expect(JSON.parse(first)).toEqual({ type: 'init-complete', success: true });
      expect(core.wss.clients.size).toBe(1);
      page.on('message', (raw) => {
        const { type, requestId } = JSON.parse(String(raw));
        if (type === 'take-screenshot') {
          page.send(JSON.stringify({ type: 'screenshot-result', requestId, success: true, data: Buffer.from('png').toString('base64') }));
        }
      });
      // A `Buffer`, as hosts have always been given.
      expect((await core.requestScreenshot({})).toString('utf8')).toBe('png');
      const refused = new WebSocket(url, { origin: 'http://stranger.example' });
      expect((await new Promise<Error>((resolve) => refused.once('error', resolve))).message).toMatch(/401/);
      page.close();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
