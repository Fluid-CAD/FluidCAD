import type { Plugin, Rollup } from 'vite';
import fs from 'fs';
import path from 'path';

/**
 * What the two pages with no server behind them are built with: the start
 * page (`vite.web-start.config.ts`) and the editor (`vite.web.config.ts`).
 */

const UI_ROOT = path.resolve(import.meta.dirname);
const REPO_ROOT = path.resolve(UI_ROOT, '..');

/**
 * The files a browser build puts its own in place of
 * (`scripts/import-boundary.ts`). A page runs no engine: it needs the
 * library's platform, whose files are in memory, and never reaches the rest.
 */
const REPLACED: Record<string, string> = {
  'lib/dist/platform/default.js': `import './browser.js';`,
  'server/src/platform/default.ts': '',
  'server/src/packages/scratch-owner.ts': 'export class ScratchOwner {}',
};

/** With `path` for the browser too, what lets a page use the project store. */
export const BROWSER_ALIAS = { path: 'path-browserify' };

export function browserPlatform(): Plugin {
  return {
    name: 'fluidcad-browser-platform',
    load(id) {
      return REPLACED[path.relative(REPO_ROOT, id.split('?')[0]).replaceAll(path.sep, '/')] ?? null;
    },
  };
}

const THEME_SCRIPT = 'theme.js';

/**
 * What a page says of the app it is of (`web/app`), for a browser to install
 * it: one app, whichever version its projects are open in.
 *
 * @param root The start page, from the page.
 */
export function appLinks(root: string): string {
  return [
    `<link rel="manifest" href="${root}manifest.webmanifest">`,
    `<link rel="apple-touch-icon" href="${root}app-icons/apple-touch-icon.png">`,
    '<meta name="theme-color" content="#1e1e1e">',
  ].map((line) => `  ${line}\n`).join('');
}

/**
 * Makes `page` the `index.html` of its folder, with the script in its head
 * that puts the user's theme on before anything is painted
 * (`web/start/theme.js`). It is a file, as the page's policy allows no script
 * in its markup, and no module, which would only run once all is parsed.
 *
 * @param head More for the end of the head, made from the bundle.
 */
export function indexPage(page: string, head: (bundle: Rollup.OutputBundle) => string = () => ''): Plugin {
  return {
    name: 'fluidcad-web-page',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const built = bundle[page];
      if (built?.type !== 'asset') {
        this.error('The page is missing from the bundle.');
        return;
      }
      const html = String(built.source)
        // Relative, as all of its links are: a page's folder may be served anywhere.
        .replace('href="/logo.svg"', 'href="./logo.svg"')
        .replace('<title>', `<script src="./${THEME_SCRIPT}"></script>\n  <title>`)
        .replace('</head>', `${head(bundle)}</head>`);
      this.emitFile({ type: 'asset', fileName: 'index.html', source: html });
      this.emitFile({ type: 'asset', fileName: THEME_SCRIPT, source: fs.readFileSync(path.join(REPO_ROOT, 'web/start', THEME_SCRIPT)) });
      delete bundle[page];
    },
  };
}
