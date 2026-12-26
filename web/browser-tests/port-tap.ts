/** What {@link tapPort} leaves in the page. */
export interface PortTap {
  ask(method: string, url: string, body: string | null): Promise<{ status: number; headers: Record<string, string>; body: string }>;
  /** The messages of the engine's stream from the `from`th on, but for those of a mouse's move. */
  messages: string[];
}

/**
 * Runs in the page before its own scripts: listens at the page's end of the
 * port to its engine, and asks there what a test wants to know. The page has
 * no way in for that, on purpose. Ids from a thousand million on are the
 * test's: the page takes no notice of a reply it did not ask for.
 */
export function tapPort(): void {
  const waiting = new Map<number, (reply: any) => void>();
  let engine: MessagePort | null = null;
  let id = 1e9;
  const tap: PortTap = {
    messages: [],
    ask: (method, url, body) => new Promise((resolve) => {
      waiting.set(++id, resolve);
      engine!.postMessage({ type: 'request', id, method, url: `/${url}`, headers: { 'content-type': 'application/json' }, body });
    }),
  };
  const latin1 = (bytes: Uint8Array) => Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
  globalThis.MessageChannel = class extends MessageChannel {
    constructor() {
      super();
      this.port1.addEventListener('message', ({ data }) => {
        if (data?.type === 'opened') {
          engine = this.port1;
        } else if (data?.type === 'message') {
          tap.messages.push(data.text);
        } else if (data?.type === 'reply' && waiting.has(data.id)) {
          const body = typeof data.body === 'string' ? new TextEncoder().encode(data.body) : new Uint8Array(data.body ?? 0);
          waiting.get(data.id)!({ status: data.status, headers: data.headers, body: latin1(body) });
          waiting.delete(data.id);
        }
      });
    }
  };
  (globalThis as any).portTap = tap;
}
