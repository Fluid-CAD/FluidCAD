import type { Request, Response, NextFunction } from 'express';
import type { IncomingMessage } from 'http';
import { PublicBases } from './public-base.ts';

/**
 * The workspace server has no authentication: whoever can reach it can read
 * and rewrite workspace files. Two things keep that to the user's own
 * machine. The server binds the loopback interface (index.ts), so nothing on
 * the LAN can connect. And every request's Host header must name loopback,
 * which closes DNS rebinding: a hostile page can point its own hostname at
 * 127.0.0.1 and become same-origin with the server as far as the browser is
 * concerned, but the browser still sends that hostname as Host, and the
 * server answers 403 instead of serving the workspace.
 *
 * Deliberately exposing the server (`FLUIDCAD_SERVER_HOST=0.0.0.0`) turns the
 * Host check off: a LAN client's Host is the LAN address, and binding beyond
 * loopback is that user's explicit choice.
 */

const LOOPBACK_NAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** True for a Host header (with or without a port) that names this machine's loopback. */
export function isLoopbackHostHeader(host: string | undefined): boolean {
  if (!host) {
    return false;
  }
  const hostname = stripPort(host.trim().toLowerCase());
  if (LOOPBACK_NAMES.has(hostname) || hostname.endsWith('.localhost')) {
    return true;
  }
  // The whole 127/8 block is loopback; 127.0.0.1 is only its usual spelling.
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname);
}

/** True for a bind address that keeps the server on this machine. */
export function isLoopbackBindAddress(address: string): boolean {
  return isLoopbackHostHeader(address);
}

/** Express middleware: 403 for a Host header that is not loopback (no-op when bound beyond loopback). */
export function createHostGuard(bindAddress: string): (req: Request, res: Response, next: NextFunction) => void {
  const enforce = isLoopbackBindAddress(bindAddress);
  return (req, res, next) => {
    if (enforce && !isLoopbackHostHeader(req.headers.host)) {
      res.status(403).json({ error: `Rejected request for host "${req.headers.host ?? ''}": this server answers only to localhost.` });
      return;
    }
    next();
  };
}

/**
 * True for an upgrade whose `Origin` header is `null`: a document of an
 * opaque origin asked for it. That is a sandboxed frame (an HTML view, a
 * package panel's page) or a `data:` document such a frame moved itself to,
 * and neither may hold the workspace's socket. The app's own page always
 * names an origin, and a client that is no browser (the MCP server) sends
 * no `Origin` at all.
 */
export function isOpaqueOrigin(origin: string | string[] | undefined): boolean {
  const values = Array.isArray(origin) ? origin : [origin];
  return values.some(value => typeof value === 'string' && value.trim().toLowerCase() === 'null');
}

/**
 * True for an upgrade a page of another origin asked for: its `Origin` is
 * neither the address the request came to (`Host`), nor an address a proxy
 * says the page goes by ({@link PublicBases}), nor this machine's loopback.
 *
 * Loopback origins pass whatever their port: the page behind a start server
 * that predates the proxy's header, and a dev server's page, are on another
 * loopback port than the engine. An origin that cannot be read is foreign.
 */
export function isForeignOrigin(headers: IncomingMessage['headers']): boolean {
  const origin = Array.isArray(headers.origin) ? headers.origin[0] : headers.origin;
  if (typeof origin !== 'string') {
    return false;
  }
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return true;
  }
  const host = url.host.toLowerCase();
  const ours = [headers.host, ...PublicBases.announcedHosts(headers)]
    .filter((name): name is string => typeof name === 'string')
    .map(name => name.trim().toLowerCase());
  return !ours.includes(host) && !isLoopbackHostHeader(host);
}

/**
 * The checks of a WebSocket upgrade, in the shape `ws`'s verifyClient wants:
 * the Host check above, and neither an opaque origin nor another site's,
 * both refused however the server is bound. A client that is no browser
 * (the MCP server) sends no `Origin` and passes.
 */
export function createHostGuardVerifyClient(bindAddress: string): (info: { req: IncomingMessage }) => boolean {
  const enforce = isLoopbackBindAddress(bindAddress);
  return ({ req }) => !isOpaqueOrigin(req.headers.origin)
    && !isForeignOrigin(req.headers)
    && (!enforce || isLoopbackHostHeader(req.headers.host));
}

function stripPort(host: string): string {
  // "[::1]:3100" keeps its brackets; "localhost:3100" drops the port.
  if (host.startsWith('[')) {
    const end = host.indexOf(']');
    return end === -1 ? host : host.slice(0, end + 1);
  }
  const colon = host.indexOf(':');
  return colon === -1 ? host : host.slice(0, colon);
}
