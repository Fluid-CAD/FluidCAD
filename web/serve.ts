// Serves web/dist with the headers its `_headers` file asks for, as a static
// host does:
//
//   npm run serve:web                      http://localhost:3300/
//   npm run serve:web -- --port=8080       http://localhost:8080/
//   npm run serve:web -- --hub=http://localhost:8787   with another hub
//
// A site built with `--base` is served there: `--base=/app/`.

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
  '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2',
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
    const { pathname, search } = new URL(req.url!, 'http://localhost');
    if (!pathname.startsWith(base)) {
      res.writeHead(404).end();
      return;
    }
    const asked = path.join(site, decodeURIComponent(pathname.slice(base.length)));
    const isFolder = fs.statSync(asked, { throwIfNoEntry: false })?.isDirectory() === true;
    if (isFolder && !pathname.endsWith('/')) {
      res.writeHead(301, { Location: `${pathname}/${search}` }).end();
      return;
    }
    const file = isFolder ? path.join(asked, 'index.html') : asked;
    // Named in the page and in its policy, both as they were built.
    const toHub = (text: string) => text.replaceAll(SiteHeaders.HUB, hub);
    const headers = SiteHeaders.of(SiteHeaders.parse(toHub(fs.readFileSync(path.join(site, SiteHeaders.FILE), 'utf8'))), pathname);
    if (!file.startsWith(site + path.sep) || path.basename(file) === SiteHeaders.FILE || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
      res.writeHead(404, headers).end();
      return;
    }
    const built = fs.readFileSync(file);
    const content = path.extname(file) === '.html' ? Buffer.from(toHub(built.toString())) : built;
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Content-Length': content.length, 'Cache-Control': 'no-cache', ...headers,
    });
    res.end(content);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { port: { type: 'string', default: '3300' }, base: { type: 'string', default: '/' }, hub: { type: 'string' } } });
  const { url } = await SiteServer.start({ site: path.join(import.meta.dirname, 'dist'), base: values.base, port: Number(values.port), hub: values.hub });
  console.log(`FluidCAD for the browser at ${url}`);
}
