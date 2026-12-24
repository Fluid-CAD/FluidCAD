import type { HubLineToWorker, WorkerToHubLine } from './hub-messages.ts';

type Asked = {
  answer(response: Response): void;
  fail(error: Error): void;
  body: ReadableStreamDefaultController<Uint8Array> | null;
  /** The request is over: its signal is not listened to any more. */
  done(): void;
};

/** `fetch` for the hub alone, by way of the page: this worker can reach nothing but its own site. */
export class PageFetch {
  /** Answers that have no body by their status. */
  private static readonly BODILESS: ReadonlySet<number> = new Set([204, 205, 304]);

  private readonly asked = new Map<number, Asked>();
  private id = 0;

  constructor(private readonly port: MessagePort) {
    port.onmessage = ({ data }: MessageEvent<HubLineToWorker>) => this.hear(data);
  }

  /** Reads `url`. The page takes nothing but an `accept` along, and sends nothing. */
  fetch(url: string, init: RequestInit = {}): Promise<Response> {
    const { signal } = init;
    if ((init.method ?? 'GET') !== 'GET' || init.body) {
      return Promise.reject(new Error('a browser only reads from it'));
    }
    if (signal?.aborted) {
      return Promise.reject(signal.reason);
    }
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const stop = () => {
        this.say({ type: 'abort', id });
        this.fail(id, signal!.reason);
      };
      signal?.addEventListener('abort', stop, { once: true });
      this.asked.set(id, { answer: resolve, fail: reject, body: null, done: () => signal?.removeEventListener('abort', stop) });
      this.say({ type: 'get', id, url, accept: new Headers(init.headers).get('accept') ?? '*/*' });
    });
  }

  private hear(message: HubLineToWorker): void {
    const asked = this.asked.get(message.id);
    if (!asked) {
      return;
    }
    switch (message.type) {
      case 'head':
        asked.answer(this.response(message, asked));
        break;
      case 'chunk':
        asked.body?.enqueue(message.bytes);
        break;
      case 'end':
        this.forget(message.id);
        asked.body?.close();
        break;
      case 'failed':
        this.fail(message.id, new Error(message.reason));
        break;
    }
  }

  private response({ id, status, statusText, headers }: HubLineToWorker & { type: 'head' }, asked: Asked): Response {
    const init = { status, statusText, headers };
    if (PageFetch.BODILESS.has(status)) {
      return new Response(null, init);
    }
    return new Response(new ReadableStream<Uint8Array>({
      start: (controller) => { asked.body = controller; },
      cancel: () => {
        this.forget(id);
        this.say({ type: 'abort', id });
      },
    }), init);
  }

  /** No answer, or no more of one that began. */
  private fail(id: number, error: Error): void {
    const asked = this.asked.get(id);
    this.forget(id);
    asked?.fail(error);
    asked?.body?.error(error);
  }

  private forget(id: number): void {
    this.asked.get(id)?.done();
    this.asked.delete(id);
  }

  private say(message: WorkerToHubLine): void {
    this.port.postMessage(message);
  }
}
