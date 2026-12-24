// The servers a run needs: the app's (isolated as asked) and another origin's,
// which sends no isolation or resource-policy header at all.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { serve } from '../harness/serve.mjs';

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
export const ENGINE_DIR = process.env.ENGINE_DIR ?? at('../../../../FluidCAD-Viewer/dist-engines/0.2.0');

const POPUP = '<!doctype html><title>popup</title><script>opener?.postMessage("popup-hello", "*")</script>';

/** The document of the static shell: the host serves it with the product's policy, the page sends it what to show. */
const SHELL_SCRIPT = `
addEventListener('message', (event) => {
  if (event.source !== parent || typeof event.data?.html !== 'string') { return; }
  window.SHELL_FILES = event.data.files;
  document.open(); document.write(event.data.html); document.close();
  setTimeout(() => parent.postMessage({ type: 'shell-wrote', title: document.title, origin: self.origin }, '*'), 200);
});
parent.postMessage({ type: 'shell-ready' }, '*');
`;
const SHELL = `<!doctype html><script>${SHELL_SCRIPT}</script>`;
const SHELL_HASH = `'sha256-${createHash('sha256').update(SHELL_SCRIPT).digest('base64')}'`;

/** The view answers of the service worker, for the network's own answers under /views/. */
function loadViewResponse() {
  const context = vm.createContext({ URL, atob, Uint8Array });
  context.self = context;
  vm.runInContext(readFileSync(at('./dist/header-table.js'), 'utf8'), context);
  vm.runInContext(readFileSync(at('./dist/view-response.js'), 'utf8'), context);
  return context;
}

/**
 * `csp(pathname)` answers a Content-Security-Policy header for the app's own
 * files, or nothing. Set `onReport(answers)` on the result to hear from a
 * self-testing page; what it returns is the page to go to next.
 */
export async function startApp({ isolation, csp = () => null }) {
  const views = loadViewResponse();
  const app = await serve({
    isolation,
    mounts: { '/': at('./dist'), '/engine/': ENGINE_DIR },
    headers: (pathname) => {
      const policy = csp(pathname);
      return policy ? { 'Content-Security-Policy': policy } : {};
    },
    handler(req, res, url) {
      const send = (status, headers, body) => {
        res.writeHead(status, headers).end(body);
        return true;
      };
      if (url.pathname === '/report') {
        let body = '';
        req.on('data', (chunk) => { body += chunk; }).on('end', () => {
          send(200, { 'Content-Type': 'application/json' }, JSON.stringify({ next: app.onReport?.(JSON.parse(body)) ?? null }));
        });
        return true;
      }
      if (url.pathname === '/escape.html') {
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      }
      if (url.pathname.startsWith('/views/')) {
        // Only the answer's own headers count here.
        const answer = views.viewResponse(new URL(url.pathname, `http://${req.headers.host}`), 'network');
        for (const name of res.getHeaderNames()) {
          res.removeHeader(name);
        }
        return send(answer.status, answer.headers, answer.body);
      }
      if (url.pathname === '/shell.html') {
        const headers = { ...views.HEADER_TABLE.headers };
        // Images come as blob: URLs the frame makes, which the table's img-src allows.
        headers['Content-Security-Policy'] = headers['Content-Security-Policy'].replaceAll(' http://view.invalid/files/', '');
        if (url.searchParams.get('kind') === 'print') {
          // A print view runs one script, the server's (printPolicy): here the shell's own, named by its hash.
          headers['Content-Security-Policy'] = headers['Content-Security-Policy'].replace("script-src 'unsafe-inline'", `script-src ${SHELL_HASH}`);
        }
        headers['Cross-Origin-Resource-Policy'] = url.searchParams.get('corp') ?? 'same-origin';
        return send(200, { ...headers, 'Content-Type': 'text/html; charset=utf-8' }, SHELL);
      }
      if (url.pathname === '/popup.html') {
        return send(200, { 'Content-Type': 'text/html' }, POPUP);
      }
      if (url.pathname === '/popup-plain.html') {
        for (const name of ['Cross-Origin-Opener-Policy', 'Cross-Origin-Embedder-Policy', 'Document-Isolation-Policy']) {
          res.removeHeader(name);
        }
        return send(200, { 'Content-Type': 'text/html' }, POPUP);
      }
      return false;
    },
  });
  return app;
}

/** Another site: a popup page, a frame, an image and two scripts, as a server that has never heard of isolation sends them. */
export async function startOther() {
  const files = {
    '/popup.html': ['text/html', POPUP],
    '/frame.html': ['text/html', '<!doctype html><script>parent.postMessage("frame-hello", "*")</script>'],
    '/image.svg': ['image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>'],
    '/plain.js': ['text/javascript', 'window.CDN_PLAIN = true'],
    '/cors.js': ['text/javascript', 'window.CDN_CORS = true'],
  };
  const server = await serve({
    isolation: 'none',
    mounts: {},
    handler(req, res, url) {
      const file = files[url.pathname];
      if (!file) {
        return false;
      }
      res.removeHeader('Cross-Origin-Resource-Policy');
      res.writeHead(200, { 'Content-Type': file[0], ...(url.pathname === '/cors.js' || url.searchParams.has('cors') ? { 'Access-Control-Allow-Origin': '*' } : {}) }).end(file[1]);
      return true;
    },
  });
  // 127.0.0.1 is another site than localhost, not only another origin.
  return { ...server, origin: server.origin.replace('localhost', '127.0.0.1') };
}
