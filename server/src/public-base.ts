import type { IncomingHttpHeaders } from 'http';

/**
 * Where the server's pages really are, as the browser sees them.
 *
 * Served directly, that is the request's Host. Behind `npx fluidcad`'s
 * proxy it is not: the proxy sets Host to the engine's loopback address and
 * serves the page under `/p/<id>/` on the start server. The proxy says so in
 * the `x-fluidcad-public-base` header (`launcher/src/server/engine-proxy.ts`):
 * the project's address once per origin the page goes by, separated by
 * commas (`http://localhost:3000/p/<id>`).
 *
 * Two things read it: the policy of a sandboxed page, which names the page's
 * own files by absolute URL, and the WebSocket upgrade, which must tell the
 * page's origin from a stranger's.
 */
export class PublicBases {
  static readonly HEADER = 'x-fluidcad-public-base';

  /** An address a policy's source expression can hold: a scheme, a name or IPv4 address, a port, plain path segments. */
  private static readonly BASE = /^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?(?:\/[A-Za-z0-9._~%-]+)*$/;

  /** More addresses than a page goes by are no proxy's doing. */
  private static readonly MOST = 4;

  /** The addresses a proxy announced, each without a trailing slash; none when the request came directly, or the header is not well formed. */
  static announced(headers: IncomingHttpHeaders): string[] {
    const value = headers[PublicBases.HEADER];
    if (typeof value !== 'string') {
      return [];
    }
    const bases = value.split(',').map(base => base.trim()).filter(base => base !== '');
    return bases.length <= PublicBases.MOST && bases.every(base => PublicBases.BASE.test(base)) ? bases : [];
  }

  /**
   * The addresses the pages of this request go by: the announced ones, else
   * the Host's when a source expression can hold it (a name or an IPv4
   * address, and a port), else none.
   */
  static of(req: { headers: IncomingHttpHeaders; protocol: string }): string[] {
    const announced = PublicBases.announced(req.headers);
    if (announced.length > 0) {
      return announced;
    }
    const host = req.headers.host;
    return typeof host === 'string' && /^[A-Za-z0-9.-]+(?::\d{1,5})?$/.test(host) ? [`${req.protocol}://${host}`] : [];
  }

  /** The path the pages are served under behind a proxy (`/p/<id>`); empty when served directly. */
  static pathPrefix(headers: IncomingHttpHeaders): string {
    const [first] = PublicBases.announced(headers);
    return first === undefined ? '' : new URL(first).pathname.replace(/\/$/, '');
  }

  /** The hosts (name and port) of the announced addresses. */
  static announcedHosts(headers: IncomingHttpHeaders): string[] {
    return PublicBases.announced(headers).map(base => new URL(base).host);
  }
}
