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
import { contentTypeOf } from './content-types.ts';
import { HeaderRules } from './header-rules.ts';
import { SiteHeaders } from './site-headers.ts';

export class SiteServer {
  /** Serves `site` at `base` on this machine alone; port 0 takes any that is free, `hub` puts another hub in the usual one's place, and `usage` another collector of what the app is used for. */
  static async start({ site, base = '/', port = 0, hub = SiteHeaders.HUB, usage = SiteHeaders.USAGE }: { site: string; base?: string; port?: number; hub?: string; usage?: string }): Promise<{ url: string; close(): Promise<void> }> {
    // Named in the pages and in their policies, both as they were built.
    const put = (text: string) => text.replaceAll(SiteHeaders.HUB, hub).replaceAll(SiteHeaders.USAGE, usage);
    const server = http.createServer((req, res) => SiteServer.answer(site, base, put, req, res));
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

  private static answer(site: string, base: string, put: (text: string) => string, req: http.IncomingMessage, res: http.ServerResponse): void {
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
    const headers = HeaderRules.of(HeaderRules.parse(put(fs.readFileSync(path.join(site, SiteHeaders.FILE), 'utf8'))), pathname);
    if (!file.startsWith(site + path.sep) || path.basename(file) === SiteHeaders.FILE || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
      res.writeHead(404, headers).end();
      return;
    }
    const built = fs.readFileSync(file);
    const content = path.extname(file) === '.html' ? Buffer.from(put(built.toString())) : built;
    res.writeHead(200, {
      'Content-Type': contentTypeOf(file), 'Content-Length': content.length, 'Cache-Control': SiteHeaders.LOOKED_FOR_ANEW, ...headers,
    });
    res.end(content);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { port: { type: 'string', default: '3300' }, base: { type: 'string', default: '/' }, hub: { type: 'string' } } });
  const { url } = await SiteServer.start({ site: path.join(import.meta.dirname, 'dist'), base: values.base, port: Number(values.port), hub: values.hub });
  console.log(`FluidCAD for the browser at ${url}`);
}
