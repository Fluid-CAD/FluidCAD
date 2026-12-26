import type { EngineRequest, EngineStream, EngineTransport } from './engine-transport';

/**
 * The engine behind the server the page came from. Everything is asked for
 * next to the page: at `/` under `fluidcad serve`, under `/p/<project>/`
 * behind `npx fluidcad`'s proxy.
 */
export class HttpEngineTransport implements EngineTransport {
  readonly servesUrls = true;

  fetch(...request: EngineRequest): Promise<Response> {
    return fetch(...request);
  }

  openStream(): EngineStream {
    // Protocol-relative: plain ws:// is blocked from an https page.
    const url = new URL('.', window.location.href);
    url.protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return new WebSocket(url);
  }
}
