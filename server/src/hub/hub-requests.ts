import { HubRequestError } from './hub-request-error.ts';
import type { HubSender, HubTransportRequest } from './hub-sender.ts';
import { StallWatchdog } from './hub-stall-watchdog.ts';

/**
 * What every hub request is held to, whoever carries it (`fetch`). It
 * carries the lessons of GH #80 (desktop projects that hung on a bad
 * network), ported here because the server never imports from `launcher/`:
 * - every request has a time limit (`AbortSignal.timeout`, 20 s for JSON),
 *   so a stalled link fails in seconds instead of undici's 300 s;
 * - an idempotent GET is retried once, after a short pause, on a network
 *   error or a 502/503/504, the failures a retry can fix. Writes are never
 *   retried: the hub may have acted on the first one;
 * - a streamed body (an upload) is sent with `duplex: 'half'` under a
 *   {@link StallWatchdog}: it fails when nothing moves for the stall limit,
 *   however long the request's total limit is. The caller sets
 *   `Content-Length` itself: without it Node's `fetch` sends a stream
 *   chunked, and the hub refuses that (`length-required`).
 */

export type HubRequestsOptions = {
  /** What carries each request; `init.signal` ends it. */
  fetch(url: string, init: RequestInit): Promise<Response>;
  /** Headers of every request, before its own. */
  headers?: Record<string, string>;
  /** Per-request limit; defaults to {@link HubRequests.JSON_TIMEOUT_MS}. */
  timeoutMs?: number;
  /** The pause before the one retry; defaults to {@link HubRequests.RETRY_DELAY_MS}. */
  retryDelayMs?: number;
};

export class HubRequests implements HubSender {
  static readonly JSON_TIMEOUT_MS = 20_000;
  static readonly RETRY_DELAY_MS = 500;
  /** A streamed body that takes nothing for this long has stalled. */
  static readonly STALL_MS = 30_000;
  /** After a streamed body's last byte, the hub checks the whole archive before it answers. */
  static readonly ANSWER_MS = 120_000;
  static readonly RETRY_STATUSES: ReadonlySet<number> = new Set([502, 503, 504]);
  private static readonly IDEMPOTENT_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD']);

  private readonly requests: HubRequestsOptions;
  protected readonly timeoutMs: number;
  private readonly retryDelayMs: number;

  constructor(options: HubRequestsOptions) {
    this.requests = options;
    this.timeoutMs = options.timeoutMs ?? HubRequests.JSON_TIMEOUT_MS;
    this.retryDelayMs = options.retryDelayMs ?? HubRequests.RETRY_DELAY_MS;
  }

  within(timeoutMs: number): HubRequests {
    return new HubRequests({ ...this.requests, timeoutMs: Math.min(this.timeoutMs, timeoutMs) });
  }

  /**
   * Sends one request and answers the hub's response, whatever its status.
   * Throws a {@link HubRequestError} only when no response came: `timeout`,
   * `network`, `stalled` (an upload), or `aborted` (the caller's signal).
   */
  async send(url: string, request: HubTransportRequest = {}): Promise<Response> {
    const method = (request.method ?? 'GET').toUpperCase();
    const retryable = HubRequests.IDEMPOTENT_METHODS.has(method);
    try {
      const response = await this.attempt(url, method, request);
      if (!retryable || !HubRequests.RETRY_STATUSES.has(response.status)) {
        return response;
      }
      await response.body?.cancel();
    } catch (err) {
      if (!retryable || !(err instanceof HubRequestError) || err.code !== HubRequestError.NETWORK) {
        throw err;
      }
    }
    await HubRequests.pause(this.retryDelayMs);
    return this.attempt(url, method, request);
  }

  private async attempt(url: string, method: string, request: HubTransportRequest): Promise<Response> {
    const timeoutMs = request.timeoutMs ?? this.timeoutMs;
    const stream = typeof request.body === 'string' || request.body === undefined ? null : request.body;
    const watchdog = stream ? new StallWatchdog(request.stallMs ?? HubRequests.STALL_MS, request.answerMs ?? HubRequests.ANSWER_MS) : null;
    const signals = [AbortSignal.timeout(timeoutMs)];
    if (watchdog) {
      signals.push(watchdog.signal);
    }
    if (request.signal) {
      signals.push(request.signal);
    }
    // `duplex` isn't in the DOM's RequestInit yet; undici requires it for a stream body.
    const init: RequestInit & { duplex?: 'half' } = {
      method,
      headers: { ...this.requests.headers, accept: 'application/json', ...request.headers },
      body: stream && watchdog ? watchdog.meter(stream, request.onBodyProgress) : (request.body as string | undefined),
      redirect: 'manual',
      signal: signals.length === 1 ? signals[0] : AbortSignal.any(signals),
    };
    if (stream) {
      init.duplex = 'half';
    }
    try {
      return await this.requests.fetch(url, init);
    } catch (err) {
      const origin = HubRequests.originOf(url);
      if (watchdog?.fired === 'sending') {
        throw new HubRequestError(0, HubRequestError.STALLED, `The upload to ${origin} stalled: nothing moved for ${HubRequests.duration(watchdog.stallMs)}.`, { cause: err });
      }
      if (request.signal?.aborted) {
        throw new HubRequestError(0, HubRequestError.ABORTED, `The request to ${origin} was stopped.`, { cause: err });
      }
      if (watchdog?.fired === 'answering') {
        throw new HubRequestError(0, HubRequestError.TIMEOUT, `${origin} didn't answer within ${HubRequests.duration(watchdog.answerMs)} of the upload's last byte.`, { cause: err });
      }
      if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw new HubRequestError(0, HubRequestError.TIMEOUT, `${origin} didn't answer within ${HubRequests.duration(timeoutMs)}.`, { cause: err });
      }
      throw new HubRequestError(0, HubRequestError.NETWORK, `Couldn't reach ${origin}: ${HubRequests.reasonOf(err)}.`, { cause: err });
    } finally {
      watchdog?.stop();
    }
  }

  /** `ECONNREFUSED`, `ENOTFOUND`, … from undici's `fetch failed`, else the message. */
  private static reasonOf(err: unknown): string {
    const cause = (err as { cause?: { code?: string; message?: string } })?.cause;
    if (cause?.code) {
      return cause.code;
    }
    if (cause?.message) {
      return cause.message;
    }
    return err instanceof Error ? err.message : String(err);
  }

  /** `20 s`, `10 min`, or `150 ms` under a second. */
  private static duration(ms: number): string {
    if (ms < 1000) {
      return `${ms} ms`;
    }
    if (ms >= 120_000 && ms % 60_000 === 0) {
      return `${ms / 60_000} min`;
    }
    return `${Math.round(ms / 1000)} s`;
  }

  private static originOf(url: string): string {
    try {
      return new URL(url).origin;
    } catch {
      return url;
    }
  }

  private static pause(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
