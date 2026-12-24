/** Shown in place of a page that is not in the browser while the site cannot be reached. It is all in one: nothing else could be had for it. */
export class OfflinePage {
  /** `version` is null for the start page. */
  static response(version: string | null, root: string): Response {
    const what = version === null ? 'FluidCAD' : `FluidCAD ${version}`;
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Offline - FluidCAD</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 15px/1.55 system-ui, sans-serif; background: light-dark(#f7f8fa, #1c1c1c); color: light-dark(#2b2f36, #d5d8dd); }
  main { max-width: 26rem; padding: 2rem 1.5rem; }
  h1 { font-size: 1.15rem; font-weight: 600; margin: 0 0 .75rem; }
  p { margin: 0 0 1.25rem; color: light-dark(#5a606b, #a0a5ad); }
  a { color: light-dark(#0b63c4, #63adff); margin-right: 1.25rem; }
</style>
</head>
<body>
<main>
<h1>${what} cannot be reached</h1>
<p>You seem to be offline, and not all of ${version === null ? 'it' : 'this version'} is in your browser yet. It is downloaded the first time you use it online, and works without a network from then on. Your projects are where they were.</p>
<a href="">Try again</a>${version === null ? '' : `<a href="${root}">All projects</a>`}
</main>
</body>
</html>
`;
    return new Response(html, {
      // Not 200: nobody is to take it for the page.
      status: 503,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'`,
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
      },
    });
  }
}
