import { HttpEngineTransport } from './http-engine-transport';

/** The messages between the page and the engine, in order both ways: as much of a WebSocket as the page uses. */
export type EngineStream = Pick<WebSocket, 'readyState' | 'send' | 'addEventListener'>;

/**
 * What carries the page's requests to its engine and the messages between
 * them. Behind a server that is HTTP and a WebSocket
 * (`http-engine-transport.ts`); an engine that runs in a worker of the page
 * is reached over a `MessagePort` (`port-engine-transport.ts`).
 */
export interface EngineTransport {
  /** Whether what the engine answers `GET` with can be named by its URL, in an `<img>` say. */
  readonly servesUrls: boolean;
  /** `fetch`, for a route of the engine named relative to the page: `api/scene/summary`. */
  fetch(...request: EngineRequest): Promise<Response>;
  /** Opens the message stream. Never throws: a stream that cannot be had closes. */
  openStream(): EngineStream;
}

export type EngineRequest = [url: string, init?: RequestInit];

let transport: EngineTransport = new HttpEngineTransport();

/** What the page reaches its engine over. */
export function engineTransport(): EngineTransport {
  return transport;
}

/** Reach the engine over `next` from now on: set before the page asks it anything, and again for an engine that took its place. */
export function setEngineTransport(next: EngineTransport): void {
  transport = next;
}

/**
 * `fetch` for the engine: every request of the page to a route of its engine
 * goes through here, whatever carries it.
 */
export function engineFetch(...request: EngineRequest): Promise<Response> {
  return transport.fetch(...request);
}
