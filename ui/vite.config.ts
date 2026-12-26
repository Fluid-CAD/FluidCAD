import { defineConfig } from 'vite';
import path from 'path';
import tailwindcss from '@tailwindcss/vite';
import { buildLogger } from './build-logger.ts';
import { importDenylist } from './import-denylist.ts';

/** A server is behind this page: the engine in a worker is `vite.web.config.ts`'s. */
const WEB_ONLY = [{ pattern: /[\\/]web[\\/](page|start|worker)[\\/]/, what: 'the page that has no server (web/)' }];

export default defineConfig({
  root: path.resolve(import.meta.dirname),
  customLogger: buildLogger(),
  // Relative asset links: the built page is served at `/` by an engine and
  // under `/p/<project>/` by the proxy in front of it (`npx fluidcad`).
  base: './',
  plugins: [tailwindcss(), importDenylist('The product page', WEB_ONLY)],
  server: {
    port: 3200
  },
  build: {
    outDir: 'dist',
    reportCompressedSize: false,
    // Monaco's editor API alone is ~2.7 MB minified, so the 500 kB default
    // fires on every build. The limit sits above today's largest chunk to
    // keep flagging real growth.
    chunkSizeWarningLimit: 3500
  }
});
