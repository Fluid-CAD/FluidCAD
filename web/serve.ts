// Serves web/dist with the headers it needs (`site-headers.ts`), as a static
// host does:
//
//   npm run serve:web                              http://localhost:3300/
//   npm run serve:web -- --port=8080 --base=/v1/   http://localhost:8080/v1/
//   npm run serve:web -- --hub=http://localhost:8787   with another hub

import fs from 'fs';
import http from 'http';
import type { AddressInfo } from 'net';
import path from 'path';
import { pathToFileURL } from 'url';
import { parseArgs } from 'util';
import { SiteHeaders } from './site-headers.ts';

const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.ico': 'image/x-icon', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ttf': 'font/ttf',
  '.wasm': 'application/wasm', '.woff2': 'font/woff2',
};

export class SiteServer {
  /** Serves `site` at `base` on this machine alone; port 0 takes any that is free, and `hub` puts another hub in the usual one's place. */
  static async start({ site, base = '/', port = 0, hub = SiteHeaders.HUB }: { site: string; base?: string; port?: number; hub?: string }): Promise<{ url: string; close(): Promise<void> }> {
    const server = http.createServer((req, res) => SiteServer.answer(site, base, hub, req, res));
    await new Promise<void>((resolve, reject) => {
      server.on('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
    return {
      url: `http://localhost:${(server.address() as AddressInfo).port}${base}`,
      close: () => new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
    };
  }

  private static answer(site: string, base: string, hub: string, req: http.IncomingMessage, res: http.ServerResponse): void {
    const { pathname } = new URL(req.url!, 'http://localhost');
    if (!pathname.startsWith(base)) {
      res.writeHead(404).end();
      return;
    }
    const asked = decodeURIComponent(pathname.slice(base.length - 1));
    const file = path.join(site, asked === '/' ? 'index.html' : asked);
    if (!file.startsWith(site + path.sep) || asked === `/${SiteHeaders.FILE}` || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
      res.writeHead(404, SiteHeaders.of(asked, hub)).end();
      return;
    }
    const built = fs.readFileSync(file);
    const content = path.extname(file) === '.html' ? Buffer.from(built.toString().replace(`content="${SiteHeaders.HUB}"`, `content="${hub}"`)) : built;
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Content-Length': content.length, 'Cache-Control': 'no-cache', ...SiteHeaders.of(asked, hub),
    });
    res.end(content);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { port: { type: 'string', default: '3300' }, base: { type: 'string', default: '/' }, hub: { type: 'string' } } });
  const { url } = await SiteServer.start({ site: path.join(import.meta.dirname, 'dist'), base: values.base, port: Number(values.port), hub: values.hub });
  console.log(`FluidCAD for the browser at ${url}`);
}
