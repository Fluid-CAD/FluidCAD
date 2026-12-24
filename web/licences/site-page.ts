import fs from 'fs';
import path from 'path';

/** A page of words, beside the app: one file with its style in it, readable without scripts. */
export class SitePage {
  /**
   * Writes it as `<name>/index.html` of `folder`: an address with no file
   * name in it is one no host rewrites.
   *
   * @param up The start page, from the page's folder.
   */
  static write(folder: string, name: string, { title, body, up }: { title: string; body: string; up: string }): void {
    fs.mkdirSync(path.join(folder, name), { recursive: true });
    fs.writeFileSync(path.join(folder, name, 'index.html'), SitePage.html(title, body, up));
  }

  static escape(text: string): string {
    return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  }

  static link(url: string, text = url): string {
    return `<a href="${SitePage.escape(url)}">${SitePage.escape(text)}</a>`;
  }

  private static html(title: string, body: string, up: string): string {
    return `<!DOCTYPE html>
<html lang="en" data-theme="fluidcad-dark">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="${SitePage.POLICY}">
<script src="${up}theme.js"></script>
<title>${SitePage.escape(title)} - FluidCAD</title>
<link rel="icon" type="image/svg+xml" href="${up}logo.svg">
<style>${SitePage.STYLE}</style>
</head>
<body>
<main>
<p class="up"><a href="${up}"><img src="${up}logo.svg" alt="" width="20" height="20">FluidCAD</a></p>
<h1>${SitePage.escape(title)}</h1>
${body}
</main>
</body>
</html>
`;
  }

  /** In the page itself: a host takes only so many rules for headers, and these pages are in every version. */
  private static readonly POLICY = `default-src 'self'; style-src 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'`;

  private static readonly STYLE = `
:root { color-scheme: dark; --back: #1e1e1e; --box: #262626; --line: #ffffff1f; --text: #c9ccd1; --head: #f0f1f3; --quiet: #9ba0a8; --link: #6cb2ff; }
[data-theme="fluidcad-light"] { color-scheme: light; --back: #ffffff; --box: #f5f6f8; --line: #0000001f; --text: #3b404a; --head: #15181d; --quiet: #646a75; --link: #1d5fd1; }
body { margin: 0; background: var(--back); color: var(--text); font: 15px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 46rem; margin: 0 auto; padding: 1.5rem 1.25rem 4rem; overflow-wrap: anywhere; }
h1 { font-size: 1.6rem; line-height: 1.25; margin: 1.5rem 0 1rem; color: var(--head); }
h2 { font-size: 1.1rem; margin: 2.25rem 0 .5rem; color: var(--head); }
p, ul, dl { margin: .6rem 0; }
ul { padding-left: 1.25rem; }
a { color: var(--link); }
.up a { display: inline-flex; align-items: center; gap: .5rem; text-decoration: none; font-weight: 600; color: var(--head); }
.box { background: var(--box); border: 1px solid var(--line); border-radius: 8px; padding: 1rem 1.1rem; margin-top: 1.5rem; }
.box h2 { margin-top: 0; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: .25rem 1rem; }
dt { color: var(--quiet); }
dd { margin: 0; }
details { border-top: 1px solid var(--line); }
details:last-of-type { border-bottom: 1px solid var(--line); }
summary { cursor: pointer; padding: .5rem 0; }
summary b { color: var(--head); font-weight: 600; }
summary span { color: var(--quiet); }
pre { white-space: pre-wrap; font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: var(--box); border-radius: 6px; padding: .75rem; margin: .5rem 0 1rem; }
code { font: .9em ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.quiet { color: var(--quiet); font-size: .9rem; }
@media (max-width: 32rem) { dl { grid-template-columns: 1fr; gap: 0; } dd { margin-bottom: .5rem; } }
`;
}
