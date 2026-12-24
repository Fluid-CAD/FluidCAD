import type { HubLineToWorker, WorkerToHubLine } from '../worker/hub-messages.ts';

/** One worker's way to the hub. */
export type HubLine = { origin: string; port: MessagePort; close(): void };

/**
 * The hub as the engine's worker reaches it. The worker runs the code of
 * models and packages and can reach nothing but this site, so the page asks
 * for it, and does no more than the engine needs: it reads what anyone may
 * read of the hub's packages, as nobody in particular. Whatever else is
 * asked for at the port never leaves the page.
 */
export class HubLines {
  /** The hub's routes that a line reads: what the hub is, searches, and a package with its versions, archives, files and screenshots. */
  private static readonly ROUTE = /^\/api\/v1(?:\/search|\/packages\/@[a-z0-9-]+\/[a-z0-9-]+(?:\/media\/[A-Za-z0-9-]+|\/versions\/[A-Za-z0-9.+%-]+(?:\/archive|\/files\/[^?#]+)?)?)?$/;
  /** Longer than any the engine asks for. */
  private static readonly MAX_URL = 4096;

  constructor(readonly origin: string) {}

  /** A line for one worker, to be closed when that is gone. */
  open(): HubLine {
    const { port1, port2 } = new MessageChannel();
    const reads = new Map<number, AbortController>();
    port1.onmessage = ({ data }: MessageEvent<WorkerToHubLine>) => {
      if (data.type === 'abort') {
        reads.get(data.id)?.abort();
      } else if (data.type === 'get') {
        const read = new AbortController();
        reads.set(data.id, read);
        void this.read(data, read.signal, (message) => port1.postMessage(message)).finally(() => reads.delete(data.id));
      }
    };
    return {
      origin: this.origin,
      port: port2,
      close: () => {
        reads.forEach((read) => read.abort());
        port1.close();
      },
    };
  }

  /** Whether a line reads `url`. */
  allows(url: unknown): url is string {
    if (typeof url !== 'string' || url.length > HubLines.MAX_URL || !URL.canParse(url)) {
      return false;
    }
    const { origin, username, password, pathname } = new URL(url);
    return origin === this.origin && username === '' && password === '' && HubLines.ROUTE.test(pathname);
  }

  private async read({ id, url, accept }: WorkerToHubLine & { type: 'get' }, signal: AbortSignal, say: (message: HubLineToWorker) => void): Promise<void> {
    if (!this.allows(url)) {
      say({ type: 'failed', id, reason: 'this is not something FluidCAD reads there' });
      return;
    }
    let begun = false;
    try {
      const response = await fetch(url, {
        headers: { accept: String(accept) }, signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      });
      begun = true;
      say({ type: 'head', id, status: response.status, statusText: response.statusText, headers: [...response.headers] });
      const reader = response.body?.getReader();
      for (let chunk = await reader?.read(); chunk && !chunk.done; chunk = await reader!.read()) {
        say({ type: 'chunk', id, bytes: chunk.value });
      }
      say({ type: 'end', id });
    } catch {
      // A worker that asked for the end is not waiting for this.
      say({ type: 'failed', id, reason: HubLines.reason(begun) });
    }
  }

  /** A browser does not say why a request came to nothing: that the hub is silent looks the same as that it does not let this site read it. */
  private static reason(begun: boolean): string {
    if (!navigator.onLine) {
      return 'this computer is offline';
    }
    return begun ? 'the connection was lost' : 'it doesn\'t answer, or doesn\'t let this page read its packages';
  }
}
