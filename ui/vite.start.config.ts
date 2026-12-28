import { defineConfig, type Plugin } from 'vite';
import fs from 'fs';
import path from 'path';
import tailwindcss from '@tailwindcss/vite';
import { buildLogger } from './build-logger.ts';
import { importDenylist, type DeniedModule } from './import-denylist.ts';

/**
 * The desktop app's start screen (`ui/start.html` → `ui/dist-start/`), built
 * apart from the product page the way `vite.lib.config.ts` builds the viewer.
 *
 * The two pages never share a document or an origin — the start page is
 * served by the shell over `fluidcad-app://start/`, the product page by each
 * project's own engine over http — so a shared chunk graph would save nothing,
 * and a second input in `vite.config.ts` would only reshuffle the product's
 * chunks. Its own output directory also means a project engine's static
 * route never serves the start page at all.
 *
 * `start.html` carries the literal `data-theme="fluidcad-dark"`: the shell
 * replaces it with the saved theme before the first paint, the same trick as
 * `sendIndexHtml` in `server/src/index.ts`, so keep it exactly as written.
 */

const UI_ROOT = path.resolve(import.meta.dirname);

/**
 * The only `ui/public/` files the start page references. The rest of that
 * folder is the product's toolbar art, which would ride along for nothing.
 */
const START_PUBLIC_FILES = ['logo.svg'];

function startPublicFiles(): Plugin {
  return {
    name: 'fluidcad-start-public-files',
    apply: 'build',
    generateBundle() {
      for (const fileName of START_PUBLIC_FILES) {
        this.emitFile({ type: 'asset', fileName, source: fs.readFileSync(path.join(UI_ROOT, 'public', fileName)) });
      }
    },
  };
}

/** It would load the product's weight for a page that shows a grid of cards. */
const START_DENYLIST: DeniedModule[] = [
  { pattern: /[\\/]node_modules[\\/]three[\\/]/, what: 'three.js' },
  { pattern: /[\\/]node_modules[\\/]monaco-editor[\\/]/, what: 'Monaco' },
  { pattern: /[\\/]ui[\\/]src[\\/]api(?:\.ts|[\\/].+)$/, what: "the product's server client (ui/src/api.ts and its modules under ui/src/api/)" },
  { pattern: /[\\/]ui[\\/]src[\\/]main\.ts$/, what: "the product page's entry (ui/src/main.ts)" },
];

export default defineConfig({
  root: UI_ROOT,
  customLogger: buildLogger(),
  publicDir: false,
  plugins: [tailwindcss(), startPublicFiles(), importDenylist('The start page', START_DENYLIST)],
  build: {
    outDir: 'dist-start',
    reportCompressedSize: false,
    emptyOutDir: true,
    rolldownOptions: {
      input: path.resolve(UI_ROOT, 'start.html'),
    },
  },
});
