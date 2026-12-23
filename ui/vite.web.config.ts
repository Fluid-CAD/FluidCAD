import { defineConfig, type Plugin } from 'vite';
import path from 'path';
import tailwindcss from '@tailwindcss/vite';
import { buildLogger } from './build-logger.ts';

/**
 * The page that has no server behind it (`ui/web.html`), its engine in a
 * worker: the product page (`src/main.ts`) with `src/web/` in front. Built
 * apart from `vite.config.ts`, so that the desktop's page holds none of it.
 *
 * `npm run build:web` runs this, once it has built the worker, whose place
 * in the site is `import.meta.env.ENGINE_WORKER`.
 */

const UI_ROOT = path.resolve(import.meta.dirname);

/**
 * The built page is served as `index.html`, and tells the browser of the
 * product page's code at once: that is only imported when the engine answers.
 */
function webPage(): Plugin {
  return {
    name: 'fluidcad-web-page',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const page = bundle['web.html'];
      const main = Object.values(bundle).find((file) => file.type === 'chunk' && file.facadeModuleId === path.join(UI_ROOT, 'src/main.ts'));
      if (page?.type !== 'asset' || main?.type !== 'chunk') {
        this.error('The page or its code is missing from the bundle.');
        return;
      }
      const preloads = [main.fileName, ...main.imports].map((file) => `  <link rel="modulepreload" crossorigin href="./${file}">\n`);
      this.emitFile({ type: 'asset', fileName: 'index.html', source: String(page.source).replace('</head>', `${preloads.join('')}</head>`) });
      delete bundle['web.html'];
    },
  };
}

export default defineConfig({
  root: UI_ROOT,
  customLogger: buildLogger(),
  // Relative links: a version of the site lives at a path of its own.
  base: './',
  plugins: [tailwindcss(), webPage()],
  build: {
    reportCompressedSize: false,
    // Just above today's largest chunk, as in `vite.config.ts`.
    chunkSizeWarningLimit: 3600,
    rolldownOptions: {
      input: path.resolve(UI_ROOT, 'web.html'),
    },
  },
});
