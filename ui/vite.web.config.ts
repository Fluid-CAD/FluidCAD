import { defineConfig, type Rollup } from 'vite';
import path from 'path';
import tailwindcss from '@tailwindcss/vite';
import { buildLogger } from './build-logger.ts';
import { appLinks, BROWSER_ALIAS, browserPlatform, indexPage } from './web-pages.ts';

/**
 * The editor with no server behind it (`ui/web.html`), its engine in a
 * worker: the product page (`src/main.ts`) with `web/page` in front. Built
 * apart from `vite.config.ts`, so that the desktop's page holds none of it.
 *
 * `npm run build:web` runs this, once it has built the worker, whose place
 * in the site is `import.meta.env.ENGINE_WORKER`.
 */

const UI_ROOT = path.resolve(import.meta.dirname);
const EDITOR = path.join(UI_ROOT, 'src/main.ts');

/** Tells the browser of the product page's code at once: that is only imported when the engine answers. */
function preloads(bundle: Rollup.OutputBundle): string {
  const editor = Object.values(bundle).find((file) => file.type === 'chunk' && file.facadeModuleId === EDITOR);
  if (editor?.type !== 'chunk') {
    throw new Error('The editor is missing from the bundle.');
  }
  return [editor.fileName, ...editor.imports].map((file) => `  <link rel="modulepreload" crossorigin href="./${file}">\n`).join('');
}

export default defineConfig({
  root: UI_ROOT,
  customLogger: buildLogger(),
  // Relative links: a version of the site lives at a path of its own.
  base: './',
  plugins: [tailwindcss(), browserPlatform(), indexPage('web.html', (bundle) => appLinks('../') + preloads(bundle))],
  resolve: { alias: { ...BROWSER_ALIAS, 'fluidcad-editor': EDITOR } },
  build: {
    reportCompressedSize: false,
    // Just above today's largest chunk, as in `vite.config.ts`.
    chunkSizeWarningLimit: 3600,
    rolldownOptions: {
      input: path.resolve(UI_ROOT, 'web.html'),
    },
  },
});
