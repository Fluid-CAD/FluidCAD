import { build } from '../../../../node_modules/esbuild/lib/main.js';
import { copyFileSync, mkdirSync } from 'node:fs';
import { DIST, HERE } from './paths.mjs';

/** Bundles the page into `dist/site`. */
export async function buildSite() {
  mkdirSync(`${DIST}/site`, { recursive: true });
  await build({ entryPoints: [`${HERE}/page/entry.ts`], bundle: true, format: 'esm', target: 'es2022', outdir: `${DIST}/site`, logLevel: 'error' });
  copyFileSync(`${HERE}/page/index.html`, `${DIST}/site/index.html`);
}
