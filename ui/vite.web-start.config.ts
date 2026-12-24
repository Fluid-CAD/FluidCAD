import { defineConfig, mergeConfig } from 'vite';
import fs from 'fs';
import path from 'path';
import startConfig from './vite.start.config.ts';
import { appLinks, BROWSER_ALIAS, browserPlatform, indexPage } from './web-pages.ts';

/**
 * The web app's start page (`ui/web-start.html` → `web/start/dist/`): the
 * desktop's start screen, built the same way and under the same denylist,
 * with a host of its own (`web/start`) that keeps projects in the browser.
 *
 * It is the page at the root of the site. Its links are relative, so it
 * works wherever the site is served, and each version of the app lies beside
 * it in a folder of its own, `v<version>/` (`web/start/engine-versions.ts`).
 * `npm run build:web` builds the whole site and says which versions there
 * are; `npm run build:web-start` builds this page alone, to look at.
 */

const UI_ROOT = path.resolve(import.meta.dirname);
const REPO_ROOT = path.resolve(UI_ROOT, '..');
const PAGE = 'web-start.html';

/** The page alone is tried under what the site is served with (`web/site-headers.ts`). */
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
  plugins: [browserPlatform(), indexPage(PAGE, () => appLinks('./'))],
  resolve: { alias: BROWSER_ALIAS },
  define: { FLUIDCAD_VERSIONS: JSON.stringify([version]) },
  build: {
    outDir: path.join(REPO_ROOT, 'web/start/dist'),
    rolldownOptions: { input: path.join(UI_ROOT, PAGE) },
  },
  preview: { port: 3301, headers: SITE_HEADERS },
}));
