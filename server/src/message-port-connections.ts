import { Bytes } from './bytes.ts';
import type { Connection, ConnectionSource } from './connections.ts';
import type { RouteCall, RouteReply } from './http/dispatch.ts';
import { PageMessages, type EngineMessage } from './port-protocol.ts';

export interface MessagePortConnectionsOptions {
  /** Answers one request of a page: `(call) => dispatch(router, call)`. */
  answer(call: RouteCall): Promise<RouteReply>;
  /** Where the locks that say a page is there are asked for; the browser's own unless given, none where it has none. */
  locks?: Pick<LockManager, 'request'> | null;
}

/**
 * The pages that reach the engine over a `MessagePort` each, where no server
 * stands between them: an engine that runs in a worker of the page. The port
 * carries what HTTP and the WebSocket carry elsewhere, the page's requests
 * and the message stream ({@link PageMessages}).
 *
 * Nothing guards a port: whoever holds the other end has the whole engine.
 * So a port is only ever accepted out of the message by which the page that
 * made the worker started it, which no other page and no frame can send,
 * and the page hands its own end to nobody.
 *
 * A port does not say when its other end is gone: no browser promises the
 * `close` event that Node and some browsers send. A page that ends says so
 * where it can (`leave`), and one that is closed or crashes is noticed by its
 * web lock (`alive`), which the browser lets the engine have then. The page's
 * requests are then aborted and its connection closed.
 */
export class MessagePortConnections implements ConnectionSource {
  private readonly options: MessagePortConnectionsOptions;
  private readonly listeners: ((connection: Connection) => void)[] = [];

  constructor(options: MessagePortConnectionsOptions) {
    this.options = { locks: globalThis.navigator?.locks ?? null, ...options };
  }

  /** Serves the page at the other end of `port` from now on. */
  accept(port: MessagePort): void {
    new Page(port, this.options, (connection) => this.listeners.forEach((listener) => listener(connection)));
  }

  onConnection(listener: (connection: Connection) => void): void {
    this.listeners.push(listener);
  }
}

/** The engine's end of one page's port. */
class Page {
  private readonly port: MessagePort;
  private readonly options: MessagePortConnectionsOptions;
  private readonly connected: (connection: Connection) => void;
  /** The requests not answered yet, by the id the page gave them. */
  private readonly running = new Map<number, AbortController>();
  private connection: PortConnection | null = null;
  private gone = false;

  constructor(port: MessagePort, options: MessagePortConnectionsOptions, connected: (connection: Connection) => void) {
    this.port = port;
    this.options = options;
    this.connected = connected;
    port.addEventListener('message', (event) => {
      try {
        this.receive(event.data);
      } catch (err) {
        console.error('Handling a page\'s message failed:', err);
      }
    });
    port.addEventListener('messageerror', () => console.warn('A page sent a message that cannot be read.'));
    port.addEventListener('close', () => this.leave());
    port.start();
  }

  private receive(data: unknown): void {
    if (this.gone) {
      return;
    }
    const message = PageMessages.read(data);
    switch (message?.type) {
      case 'request':
        void this.run(message.id, message.call);
        break;
      case 'refused':
        this.reply(message.id, Page.error(400, message.error));
        break;
      case 'abort':
        this.running.get(message.id)?.abort();
        break;
      case 'open':
        this.open();
        break;
      case 'message':
        this.connection?.receive(message.text);
        break;
      case 'alive':
        this.watch(message.lock);
        break;
      case 'leave':
        this.leave();
        break;
      default:
        console.warn('A page sent a message that is none of the engine\'s.');
    }
  }

  private async run(id: number, call: RouteCall): Promise<void> {
    if (this.running.has(id)) {
      console.warn(`A page sent request ${id} again before it was answered.`);
      return;
    }
    const abort = new AbortController();
    this.running.set(id, abort);
    let reply: RouteReply | null;
    try {
      reply = await this.options.answer({ ...call, signal: abort.signal });
    } catch (err) {
      reply = abort.signal.aborted ? null : Page.error(500, err instanceof Error ? err.message : String(err));
    }
    this.running.delete(id);
    if (reply && !abort.signal.aborted) {
      this.reply(id, reply);
    }
  }

  private reply(id: number, { status, headers, body }: RouteReply): void {
    const content = body instanceof Uint8Array ? Bytes.movable(body) : body;
    this.send({ type: 'reply', id, status, headers, body: content }, content instanceof ArrayBuffer ? [content] : []);
  }

  private static error(status: number, error: string): RouteReply {
    return { status, headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify({ error }) };
  }

  /** A page has one message stream: the one it had is over when it opens another. */
  private open(): void {
    this.connection?.end();
    const connection = new PortConnection((message) => this.send(message));
    this.connection = connection;
    this.send({ type: 'opened' });
    this.connected(connection);
  }

  /** The lock is had only once the page let go of it, which it does when it is gone. */
  private watch(lock: string): void {
    this.options.locks?.request(lock, () => this.leave()).catch((err) => console.warn('A page\'s lock cannot be watched:', err));
  }

  private leave(): void {
    if (this.gone) {
      return;
    }
    this.gone = true;
    for (const abort of this.running.values()) {
      abort.abort();
    }
    this.connection?.end();
    this.port.close();
  }

  private send(message: EngineMessage, transfer: Transferable[] = []): void {
    if (!this.gone) {
      this.port.postMessage(message, transfer);
    }
  }
}

/** The message stream of one page. */
class PortConnection implements Connection {
  isOpen = true;
  private readonly post: (message: EngineMessage) => void;
  private readonly messageListeners: ((text: string) => void)[] = [];
  private readonly closeListeners: (() => void)[] = [];

  constructor(post: (message: EngineMessage) => void) {
    this.post = post;
  }

  send(text: string): void {
    if (this.isOpen) {
      this.post({ type: 'message', text });
    }
  }

  close(): void {
    if (this.isOpen) {
      this.post({ type: 'closed' });
      this.end();
    }
  }

  onMessage(listener: (text: string) => void): void {
    this.messageListeners.push(listener);
  }

  onClose(listener: () => void): void {
    this.closeListeners.push(listener);
  }

  receive(text: string): void {
    if (this.isOpen) {
      this.messageListeners.forEach((listener) => listener(text));
    }
  }

  /** The page's side is gone, or was told. */
  end(): void {
    if (this.isOpen) {
      this.isOpen = false;
      this.closeListeners.forEach((listener) => listener());
    }
  }
}
