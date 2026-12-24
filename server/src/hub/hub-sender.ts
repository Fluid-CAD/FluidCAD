/**
 * How the hub classes reach the hub, whoever carries the request:
 * `HubTransport` over Node's `fetch`, or `HubRequests` over whatever else
 * there is (in a browser, the page). The client, the bridge and the
 * installer know this much and no more.
 */

/** Which FluidCAD is asking, as the user agent says it. */
export type HubClientKind = 'cli' | 'app';

export type HubTransportRequest = {
  method?: string;
  headers?: Record<string, string>;
  /** JSON text, or a stream (an upload; never retried). */
  body?: string | ReadableStream<Uint8Array>;
  /** Overrides the sender's limit for this request: the total, a streamed body's sending included. */
  timeoutMs?: number;
  /** A streamed body: fail when nothing moves for this long. */
  stallMs?: number;
  /** A streamed body: how long the answer may take after its last byte. */
  answerMs?: number;
  /** A streamed body: the bytes the request has taken so far, as it takes them. */
  onBodyProgress?: (sent: number) => void;
  /**
   * The caller's abort (a download's stall watchdog, a closed window). It
   * also ends a response body still being read. A request it stops throws
   * `HubRequestError.ABORTED`.
   */
  signal?: AbortSignal;
};

export interface HubSender {
  /**
   * Sends one request and answers the hub's response, whatever its status.
   * Throws a `HubRequestError` only when no response came: `timeout`,
   * `network`, `stalled` (an upload), or `aborted` (the caller's signal).
   */
  send(url: string, request?: HubTransportRequest): Promise<Response>;

  /** The same sender for requests that may not wait long: none that sets no limit of its own takes more than `timeoutMs`. */
  within(timeoutMs: number): HubSender;
}
