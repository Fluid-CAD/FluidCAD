// Bundles the page into dist/ with vite, as ui/ does, and generates the header
// table the service worker answers with from the product's own module.
import { cpSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { HtmlDocuments } from '../../../server/src/html-view/html-document.ts';

const at = (path) => fileURLToPath(new URL(path, import.meta.url));

export async function buildPage() {
  await build({
    configFile: false,
    root: at('./src'),
    publicDir: at('./public'),
    logLevel: 'error',
    build: { outDir: at('./dist'), emptyOutDir: true, chunkSizeWarningLimit: 10_000, target: 'es2022' },
  });
  const table = { headers: HtmlDocuments.headers('http://view.invalid/files/'), bridge: HtmlDocuments.bridgeScript() };
  writeFileSync(at('./dist/header-table.js'), `self.HEADER_TABLE = ${JSON.stringify(table, null, 2)};\n`);
  cpSync(at('../../../website/docs/tutorials/_examples/custom-elbow-final.js'), at('./dist/model.fluid.js'));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await buildPage();
}
