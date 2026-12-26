import type { RouteCall } from './http/dispatch.ts';

/**
 * What a page and the engine say to each other over the one `MessagePort`
 * they share, where no server carries it: the page's requests with their
 * replies, and the message stream that is a WebSocket elsewhere. One port for
 * both, because only messages of the same port are sure to arrive in the order
 * they were sent: a reply is never read before a message pushed ahead of it.
 *
 * The page's side is `ui/src/engine-transport/port-engine-transport.ts`,
 * which mirrors these types.
 */

/** What the page sends. */
export type PageMessage =
  | { type: 'request'; id: number; call: RouteCall }
  /** Nobody waits for the reply to request `id` any more. */
  | { type: 'abort'; id: number }
  /** Opens the message stream, answered by `opened`. */
  | { type: 'open' }
  /** A message on the stream. */
  | { type: 'message'; text: string }
  /** The page holds the web lock named `lock` until its end: see {@link PAGE_LOCK_PREFIX}. */
  | { type: 'alive'; lock: string }
  /** The page is done with the port. */
  | { type: 'leave' };

/** What the engine sends. */
export type EngineMessage =
  | { type: 'reply'; id: number; status: number; headers: Record<string, string>; body: string | ArrayBuffer | null }
  | { type: 'opened' }
  | { type: 'message'; text: string }
  /** The engine closed the message stream; requests go on. */
  | { type: 'closed' };

/** A request that cannot be run, whose sender can still be told so. */
export type RefusedRequest = { type: 'refused'; id: number; error: string };

/**
 * How the web lock a page holds is named: this, and what makes it the page's
 * own. A page that is closed, or crashes, says nothing over its port, but the
 * browser takes its locks from it, so the engine asks for the same one and is
 * given it when the page is gone.
 */
export const PAGE_LOCK_PREFIX = 'fluidcad-page-';

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);

/** Reads what came over a page's port. What a page sends is not to be trusted to be well formed, so nothing else of it is used. */
export class PageMessages {
  /** The message `data` is; null when it is none. */
  static read(data: unknown): PageMessage | RefusedRequest | null {
    if (!PageMessages.isRecord(data)) {
      return null;
    }
    switch (data.type) {
      case 'request':
        return PageMessages.isId(data.id) ? PageMessages.readRequest(data.id, data) : null;
      case 'abort':
        return PageMessages.isId(data.id) ? { type: 'abort', id: data.id } : null;
      case 'open':
        return { type: 'open' };
      case 'message':
        return typeof data.text === 'string' ? { type: 'message', text: data.text } : null;
      case 'alive':
        return typeof data.lock === 'string' && data.lock.startsWith(PAGE_LOCK_PREFIX) ? { type: 'alive', lock: data.lock } : null;
      case 'leave':
        return { type: 'leave' };
      default:
        return null;
    }
  }

  private static readRequest(id: number, data: Record<string, unknown>): PageMessage | RefusedRequest {
    const { method, url, headers, body } = data;
    if (typeof method !== 'string' || !METHODS.has(method)) {
      return { type: 'refused', id, error: 'Not a request method.' };
    }
    if (typeof url !== 'string' || !url.startsWith('/')) {
      return { type: 'refused', id, error: 'Not a path of the engine.' };
    }
    if (!PageMessages.isRecord(headers) || !Object.values(headers).every((value) => typeof value === 'string')) {
      return { type: 'refused', id, error: 'Not request headers.' };
    }
    const content = body instanceof ArrayBuffer ? new Uint8Array(body) : body ?? null;
    if (content !== null && typeof content !== 'string' && !(content instanceof Uint8Array)) {
      return { type: 'refused', id, error: 'Not a request body.' };
    }
    return { type: 'request', id, call: { method, url, headers: headers as Record<string, string>, body: content as RouteCall['body'] } };
  }

  private static isId(value: unknown): value is number {
    return Number.isSafeInteger(value);
  }

  private static isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
}
