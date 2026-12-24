// Mirrored from web/worker/hub-messages.ts — the UI does not import the
// engine's code.

/** From the engine's worker. */
export type WorkerToHubLine =
  /** Read `url`, a route of the hub's API that anyone may read. */
  | { type: 'get'; id: number; url: string; accept: string }
  /** Nobody waits for it any more. */
  | { type: 'abort'; id: number };

/** From the page. */
export type HubLineToWorker =
  /** The hub's answer has begun, with the headers a page may see. */
  | { type: 'head'; id: number; status: number; statusText: string; headers: [string, string][] }
  /** Some of its body. */
  | { type: 'chunk'; id: number; bytes: Uint8Array }
  /** All of its body has come. */
  | { type: 'end'; id: number }
  /** There is no answer, or no more of it: `reason` completes "Couldn't reach the hub: …". */
  | { type: 'failed'; id: number; reason: string };
