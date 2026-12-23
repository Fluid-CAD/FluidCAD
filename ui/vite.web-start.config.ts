import { defineConfig, mergeConfig, type Plugin } from 'vite';
import fs from 'fs';
import path from 'path';
import startConfig from './vite.start.config.ts';

/**
 * The web app's start page (`ui/web-start.html` → `web/start/dist/`): the
 * desktop's start screen, built the same way and under the same denylist,
 * with a host of its own (`web/start`) that keeps projects in the browser.
 *
 * It is the page at the root of the site. Its links are relative, so it
 * works wherever the site is served, and each version of the app lies beside
 * it in a folder of its own, `v<version>/` (`web/start/engine-versions.ts`).
 */

const UI_ROOT = path.resolve(import.meta.dirname);
const REPO_ROOT = path.resolve(UI_ROOT, '..');
const PAGE = 'web-start.html';

/**
 * The files a browser build puts its own in place of
 * (`scripts/import-boundary.ts`). The start page runs no engine: it needs the
 * library's platform, whose files are in memory, and never reaches the rest.
 */
const REPLACED: Record<string, string> = {
  'lib/dist/platform/default.js': `import './browser.js';`,
  'server/src/platform/default.ts': '',
  'server/src/packages/scratch-owner.ts': 'export class ScratchOwner {}',
};

function browserPlatform(): Plugin {
  return {
    name: 'fluidcad-browser-platform',
    load(id) {
      return REPLACED[path.relative(REPO_ROOT, id.split('?')[0]).replaceAll(path.sep, '/')] ?? null;
    },
  };
}

/** The page of a folder is its `index.html`; its icon is beside it, wherever that folder is served. */
function indexPage(): Plugin {
  return {
    name: 'fluidcad-web-start-page',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const page = bundle[PAGE];
      if (page?.type !== 'asset') {
        this.error('The page is missing from the bundle.');
        return;
      }
      this.emitFile({ type: 'asset', fileName: 'index.html', source: String(page.source).replace('href="/logo.svg"', 'href="./logo.svg"') });
      delete bundle[PAGE];
    },
  };
}

/**
 * The headers of a site whose pages share memory between threads, which the
 * editor needs, and which ask no other site for anything. The start page is
 * tried under them, so that it works beside the editor.
 */
const SITE_HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy':
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
};

const { version } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));

export default mergeConfig(startConfig, defineConfig({
  base: './',
  // A path without a page is a 404, as on the site.
  appType: 'mpa',
  plugins: [browserPlatform(), indexPage()],
  resolve: { alias: { path: 'path-browserify' } },
  define: { FLUIDCAD_VERSION: JSON.stringify(version) },
  build: {
    outDir: path.join(REPO_ROOT, 'web/start/dist'),
    rolldownOptions: { input: path.join(UI_ROOT, PAGE) },
  },
  preview: { port: 3301, headers: SITE_HEADERS },
}));
