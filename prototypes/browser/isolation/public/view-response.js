// Answers /views/<config>/<path>: a sandboxed document and its files, with the
// product's header table (header-table.js, generated from
// server/src/html-view/html-document.ts by build.mjs). A plain script shared
// by the service worker and by run.mjs's server, so a document can tell which
// of the two answered.
//
// <config> is `key=value` pairs joined by `~`:
//   coep  the document's Cross-Origin-Embedder-Policy (or `none`)
//   corp  the document's Cross-Origin-Resource-Policy (or `none`)
//   sub   the files' Cross-Origin-Resource-Policy (or `none`)
//   doc   `files` (loads its files by URL), `inline` (carries them itself) or
//         `blob` (as inline, its image a blob: URL made from what the static
//         shell was sent) or `escape` (sends itself to a page of the app)
//   cdn   a cross-origin script base the policy also allows
(function () {
  const PNG = {
    // 2x1 from the service worker, 3x1 from the network.
    'service worker': 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAC0lEQVR4nGNgAAMAAAcAAbKGrPQAAAAASUVORK5CYII=',
    network: 'iVBORw0KGgoAAAANSUhEUgAAAAMAAAABCAIAAACUgoPjAAAAC0lEQVR4nGNggAEAAAoAAX+AdF4AAAAASUVORK5CYII=',
  };

  /** Runs in the document: says what it is, then what became of its files. */
  function report() {
    const say = (data) => window.parent.postMessage(data, '*');
    const attempt = (read) => {
      try {
        return read();
      } catch (error) {
        return error.name;
      }
    };
    say({
      type: 'hello', answeredBy: window.ANSWERED_BY, origin: self.origin, isolated: self.crossOriginIsolated,
      storage: attempt(() => typeof localStorage),
      controlled: attempt(() => (navigator.serviceWorker ? Boolean(navigator.serviceWorker.controller) : 'no API')),
      parentReadable: attempt(() => typeof window.parent.document),
    });
    addEventListener('load', async () => {
      // Firefox 162 answers no computed style at all for a moment after a shell's document loads.
      const t0 = performance.now();
      while (getComputedStyle(document.body).color === '' && performance.now() - t0 < 1500) {
        await new Promise((done) => setTimeout(done, 20));
      }
      const waited = Math.round(performance.now() - t0);
      const image = document.getElementById('image');
      // Settles it: among many frames, WebKit can say an image is complete before it knows its size.
      await image?.decode().catch(() => {});
      const width = image && image.complete ? image.naturalWidth : 0;
      const color = getComputedStyle(document.body).color;
      say({
        type: 'files',
        script: window.PROBE_SCRIPT || false,
        image: { 2: 'service worker', 3: 'network' }[width] || false,
        style: { 'rgb(1, 2, 3)': 'service worker', 'rgb(3, 2, 1)': 'network' }[color] || false,
        ...(waited > 10 ? { styleReadyMs: waited } : {}),
        ...(window.CDN_ASKED ? { cdn: window.CDN_ASKED, cdnPlain: Boolean(window.CDN_PLAIN), cdnCors: Boolean(window.CDN_CORS) } : {}),
      });
    });
  }

  function page(source, kind, cdn) {
    const css = source === 'network' ? 'body{color:rgb(3,2,1)}' : 'body{color:rgb(1,2,3)}';
    const image = kind === 'blob' ? `<img id="image"><script>document.getElementById('image').src=URL.createObjectURL(window.SHELL_FILES.image)</script>` : `<img id="image" src="data:image/png;base64,${PNG[source]}">`;
    if (kind === 'escape') {
      return '<!doctype html><script>location.href = "/escape.html"</script>';
    }
    const own = kind === 'files'
      ? '<link rel="stylesheet" href="files/probe.css"><script src="files/probe.js"></script><img id="image" src="files/probe.png">'
      : `<style>${css}</style><script>window.PROBE_SCRIPT=${JSON.stringify(source)}</script>${image}`;
    const remote = cdn ? `<script>window.CDN_ASKED=true</script><script src="${cdn}plain.js"></script><script src="${cdn}cors.js" crossorigin="anonymous"></script>` : '';
    return `<!doctype html><script>${self.HEADER_TABLE.bridge}</script><title>view</title><script>window.ANSWERED_BY=${JSON.stringify(source)};(${report})()</script><body>${own}${remote}</body>`;
  }

  /** `source` is 'service worker' or 'network'. Answers { status, headers, body } with a string or Uint8Array body. */
  function viewResponse(url, source) {
    const [, config, name] = /^\/views\/([^/]+)\/(.*)$/.exec(url.pathname) ?? [];
    if (!config) {
      return null;
    }
    const settings = Object.fromEntries(config.split('~').map((pair) => pair.split('=').map(decodeURIComponent)));
    const isDocument = name === 'doc.html';
    const base = `${url.origin}/views/${config}/files/`;
    const headers = { ...self.HEADER_TABLE.headers };
    let policy = headers['Content-Security-Policy'].replaceAll('http://view.invalid/files/', base);
    if (settings.cdn) {
      policy = policy.replace("script-src 'unsafe-inline'", `script-src 'unsafe-inline' ${settings.cdn}`);
    }
    headers['Content-Security-Policy'] = policy;
    const corp = isDocument ? settings.corp : settings.sub;
    if (corp && corp !== 'none') {
      headers['Cross-Origin-Resource-Policy'] = corp;
    }
    if (isDocument && settings.coep && settings.coep !== 'none') {
      headers['Cross-Origin-Embedder-Policy'] = settings.coep;
    }
    const answer = (type, body) => ({ status: 200, headers: { ...headers, 'Content-Type': type }, body });
    if (isDocument) {
      return answer('text/html; charset=utf-8', page(source, settings.doc, settings.cdn));
    }
    if (name === 'files/probe.js') {
      return answer('text/javascript; charset=utf-8', `window.PROBE_SCRIPT=${JSON.stringify(source)}`);
    }
    if (name === 'files/probe.css') {
      return answer('text/css; charset=utf-8', source === 'network' ? 'body{color:rgb(3,2,1)}' : 'body{color:rgb(1,2,3)}');
    }
    if (name === 'files/probe.png') {
      return answer('image/png', Uint8Array.from(atob(PNG[source]), (c) => c.charCodeAt(0)));
    }
    return { status: 404, headers, body: '' };
  }

  self.viewResponse = viewResponse;
})();
