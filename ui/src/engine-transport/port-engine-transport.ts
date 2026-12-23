import type { EngineRequest, EngineStream, EngineTransport } from './engine-transport';

// Mirrored from server/src/port-protocol.ts — the UI does not import the
// server's code.

/** What the page sends the engine over their port. */
type PageMessage =
  | { type: 'request'; id: number; method: string; url: string; headers: Record<string, string>; body: string | Uint8Array | null }
  | { type: 'abort'; id: number }
  | { type: 'open' }
  | { type: 'message'; text: string }
  | { type: 'alive'; lock: string }
  | { type: 'leave' };

/** What the engine sends. */
type EngineMessage =
  | { type: 'reply'; id: number; status: number; headers: Record<string, string>; body: string | ArrayBuffer | null }
  | { type: 'opened' }
  | { type: 'message'; text: string }
  | { type: 'closed' };

const PAGE_LOCK_PREFIX = 'fluidcad-page-';

/** The statuses whose `Response` may have no body, not even an empty one. */
const BODILESS = new Set([204, 205, 304]);

type Pending = { settle(answer: () => Response | never): void };

/**
 * The engine in a worker of this page, over the page's end of the one
 * `MessagePort` between them. Requests are answered as `fetch` answers them,
 * with a real `Response`, an `AbortError` for a request given up and a
 * `TypeError` when the engine is gone; the stream does what the page expects
 * of a WebSocket. Replies and messages come in the order the engine sent them,
 * which holds only because they share a port.
 *
 * Whoever holds the port has the whole engine, the project's files included.
 * Keep it here: it goes to no frame, no other page and no global.
 *
 * While the page lives it holds a web lock of its own, by which the engine
 * learns that the page is gone: a port does not say so.
 *
 * {@link close} it when the worker is ended or dies, which a port does not
 * say either: what was asked then fails, and the stream closes. The page
 * asks for a new one a second later, of the transport that took its place
 * (`setEngineTransport`).
 */
export class PortEngineTransport implements EngineTransport {
  readonly servesUrls = false;
  /** The requests not answered yet, by id. */
  private readonly pending = new Map<number, Pending>();
  private lastId = 0;
  private stream: PortStream | null = null;
  private closed = false;
  private releaseLock: () => void = () => {};

  constructor(private readonly port: MessagePort, locks: Pick<LockManager, 'request'> | undefined = globalThis.navigator?.locks) {
    port.addEventListener('message', (event) => this.receive(event.data));
    port.addEventListener('close', () => this.close());
    port.start();
    const lock = `${PAGE_LOCK_PREFIX}${crypto.randomUUID()}`;
    locks?.request(lock, () => new Promise<void>((release) => {
      this.releaseLock = release;
      this.send({ type: 'alive', lock });
    })).catch((err) => console.warn('The engine will not notice this page closing:', err));
  }

  fetch(...[url, init = {}]: EngineRequest): Promise<Response> {
    return new Promise((resolve, reject) => {
      const { signal } = init;
      if (signal?.aborted) {
        throw signal.reason;
      }
      if (this.closed) {
        throw PortEngineTransport.gone();
      }
      const id = ++this.lastId;
      const abort = () => {
        this.pending.delete(id);
        this.send({ type: 'abort', id });
        reject(signal!.reason);
      };
      this.send({
        type: 'request',
        id,
        method: (init.method ?? 'GET').toUpperCase(),
        url: PortEngineTransport.pathOf(url),
        headers: Object.fromEntries(new Headers(init.headers)),
        body: PortEngineTransport.bodyOf(init.body),
      });
      signal?.addEventListener('abort', abort, { once: true });
      this.pending.set(id, {
        settle: (answer) => {
          this.pending.delete(id);
          signal?.removeEventListener('abort', abort);
          try {
            resolve(answer());
          } catch (err) {
            reject(err);
          }
        },
      });
    });
  }

  openStream(): EngineStream {
    this.stream?.end();
    const stream = new PortStream((text) => this.send({ type: 'message', text }));
    if (this.closed) {
      // As a WebSocket to a server that is down: it closes once the caller listens.
      setTimeout(() => stream.end(), 0);
      return stream;
    }
    this.stream = stream;
    this.send({ type: 'open' });
    return stream;
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.send({ type: 'leave' });
    this.closed = true;
    this.port.close();
    this.releaseLock();
    for (const { settle } of [...this.pending.values()]) {
      settle(() => {
        throw PortEngineTransport.gone();
      });
    }
    this.stream?.end();
  }

  private receive(message: EngineMessage): void {
    switch (message?.type) {
      case 'reply':
        // None is waited for when the page gave the request up as its reply came.
        this.pending.get(message.id)?.settle(() => PortEngineTransport.responseOf(message));
        break;
      case 'opened':
        this.stream?.open();
        break;
      case 'message':
        this.stream?.receive(message.text);
        break;
      case 'closed':
        this.stream?.end();
        break;
    }
  }

  private send(message: PageMessage): void {
    if (this.closed) {
      return;
    }
    // The caller of `fetch` keeps the bytes it sends, so these are the copy.
    const transfer = message.type === 'request' && message.body instanceof Uint8Array ? [message.body.buffer] : [];
    this.port.postMessage(message, transfer);
  }

  private static responseOf({ status, headers, body }: EngineMessage & { type: 'reply' }): Response {
    return new Response(BODILESS.has(status) ? null : body, { status, headers });
  }

  /** The path and query of `url`, as the engine's router reads one. The page's own address has no part in it. */
  private static pathOf(url: string): string {
    const { origin, pathname, search } = new URL(url, 'http://engine/');
    if (origin !== 'http://engine') {
      throw new TypeError(`Not a route of the engine: ${url}`);
    }
    return pathname + search;
  }

  private static bodyOf(body: BodyInit | null | undefined): string | Uint8Array<ArrayBuffer> | null {
    if (typeof body === 'string') {
      return body;
    }
    if (body === null || body === undefined) {
      return null;
    }
    if (body instanceof ArrayBuffer) {
      return new Uint8Array(body.slice(0));
    }
    if (ArrayBuffer.isView(body)) {
      return new Uint8Array(new Uint8Array(body.buffer, body.byteOffset, body.byteLength));
    }
    throw new TypeError('The engine takes a body as text or bytes.');
  }

  /** What `fetch` rejects with when nothing answers. */
  private static gone(): TypeError {
    return new TypeError('The engine is gone');
  }
}

/** The message stream over the port, with the part of a WebSocket's face the page uses. */
class PortStream extends EventTarget implements EngineStream {
  readyState: number = WebSocket.CONNECTING;

  constructor(private readonly post: (text: string) => void) {
    super();
  }

  send(text: string): void {
    if (this.readyState === WebSocket.OPEN) {
      this.post(text);
    }
  }

  open(): void {
    if (this.readyState === WebSocket.CONNECTING) {
      this.readyState = WebSocket.OPEN;
      this.dispatchEvent(new Event('open'));
    }
  }

  receive(data: string): void {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }

  /** The stream is over: said once. */
  end(): void {
    if (this.readyState !== WebSocket.CLOSED) {
      this.readyState = WebSocket.CLOSED;
      this.dispatchEvent(new Event('close'));
    }
  }
}
