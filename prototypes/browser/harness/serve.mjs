// Static server for the prototypes, with switchable isolation headers.
//
//   const server = await serve({ mounts: { '/': dir, '/ocjs/': dir2 }, isolation: 'coep' });
//   server.origin; await server.close();
//
// isolation: 'coep' (COOP same-origin + COEP require-corp), 'dip'
// (Document-Isolation-Policy, Chromium only) or 'none'.
import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm',
  '.ttf': 'font/ttf', '.svg': 'image/svg+xml', '.png': 'image/png',
};

const ISOLATION = {
  coep: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' },
  dip: { 'Document-Isolation-Policy': 'isolate-and-require-corp' },
  none: {},
};

/** `headers(pathname)` may add or replace response headers; `handler(req, res, url)` may answer first by returning true. */
export async function serve({ mounts, isolation = 'coep', headers = () => ({}), handler = () => false, port = 0 }) {
  if (!ISOLATION[isolation]) {
    throw new Error(`Unknown isolation mode "${isolation}"`);
  }
  // Longest prefix first, so '/ocjs/' wins over '/'.
  const prefixes = Object.entries(mounts).sort((a, b) => b[0].length - a[0].length);
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const base = { 'Cross-Origin-Resource-Policy': 'same-origin', 'Cache-Control': 'no-store', ...ISOLATION[isolation], ...headers(url.pathname) };
    for (const [name, value] of Object.entries(base)) {
      res.setHeader(name, value);
    }
    if (await handler(req, res, url)) {
      return;
    }
    const mount = prefixes.find(([prefix]) => url.pathname.startsWith(prefix));
    const root = mount && resolve(mount[1]);
    let file = mount && resolve(root, '.' + sep + decodeURIComponent(url.pathname.slice(mount[0].length)));
    if (!file || (file !== root && !file.startsWith(root + sep))) {
      res.writeHead(404).end();
      return;
    }
    let stat = statSync(file, { throwIfNoEntry: false });
    if (stat?.isDirectory()) {
      file = resolve(file, 'index.html');
      stat = statSync(file, { throwIfNoEntry: false });
    }
    if (!stat) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Content-Length': stat.size });
    createReadStream(file).pipe(res);
  });
  await new Promise((done) => server.listen(port, '127.0.0.1', done));
  return {
    origin: `http://localhost:${server.address().port}`,
    close: () => new Promise((done) => { server.close(done); server.closeAllConnections(); }),
  };
}
