import type { IncomingMessage, Server } from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import type { Connection, ConnectionSource } from './connections.ts';

export interface WebSocketConnectionsOptions {
  /** Gate on WebSocket upgrades — the host guard, so a rebound page cannot open the scene stream either. */
  verifyClient?: (info: { req: IncomingMessage }) => boolean;
}

/** The pages connected to `httpServer` by WebSocket. */
export class WebSocketConnections implements ConnectionSource {
  readonly wss: WebSocketServer;

  constructor(httpServer: Server, options: WebSocketConnectionsOptions = {}) {
    this.wss = new WebSocketServer({ server: httpServer, verifyClient: options.verifyClient });
  }

  onConnection(listener: (connection: Connection) => void): void {
    this.wss.on('connection', (ws) => listener(new WebSocketConnection(ws)));
  }
}

class WebSocketConnection implements Connection {
  private readonly ws: WebSocket;

  constructor(ws: WebSocket) {
    this.ws = ws;
  }

  get isOpen(): boolean {
    return this.ws.readyState === WebSocket.OPEN;
  }

  send(text: string): void {
    this.ws.send(text);
  }

  close(): void {
    this.ws.close();
  }

  onMessage(listener: (text: string) => void): void {
    this.ws.on('message', (raw) => listener(String(raw)));
  }

  onClose(listener: () => void): void {
    this.ws.on('close', () => listener());
  }
}
