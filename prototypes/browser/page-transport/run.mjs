// Runs the page's transport against the engine app in a worker, in each
// browser, and ends with a non-zero code when something is not as it should
// be. `npm start`; ENGINES=chromium,firefox narrows it. lib/dist and
// server/dist must be built.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { runInBrowsers } from '../harness/browsers.mjs';
import { serve } from '../harness/serve.mjs';
import { buildProductWorker } from '../server-in-worker/build.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');
const DIST = resolve(HERE, 'dist');

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST);
await buildProductWorker(resolve(HERE, 'src/worker.ts'), DIST);
await esbuild.build({
  entryPoints: { page: resolve(HERE, 'src/page.ts'), frame: resolve(HERE, 'src/frame.ts') },
  outdir: DIST, bundle: true, format: 'esm', target: 'es2022', logLevel: 'warning',
});
copyFileSync(resolve(REPO, 'node_modules/web-tree-sitter/tree-sitter.wasm'), resolve(DIST, 'tree-sitter.wasm'));
for (const name of ['page', 'frame']) {
  writeFileSync(resolve(DIST, `${name === 'page' ? 'index' : name}.html`), `<!doctype html><meta charset="utf-8"><title>${name}</title><body><script type="module" src="./${name}.js"></script>\n`);
}
execFileSync('npm', ['run', '--silent', 'build:editor-types', '--', DIST], { cwd: REPO, stdio: 'inherit' });

const fixture = (name) => readFileSync(resolve(REPO, 'server/tests/fixtures/custom-features', name), 'utf8');
const files = { '/projects/demo/boss.feature.js': fixture('boss.feature.js'), '/projects/demo/boss.svg': fixture('boss.svg') };
const server = await serve({ mounts: {
  '/': DIST, '/icons/': resolve(REPO, 'ui/public/icons'),
  '/ocjs/': resolve(REPO, 'node_modules/ocjs-fluidcad/dist'), '/server/vendor/': resolve(REPO, 'server/vendor'),
} });
const answers = await runInBrowsers(async ({ page }) => {
  page.setDefaultTimeout(90_000);
  await page.goto(`${server.origin}/index.html`);
  return Promise.race([
    page.evaluate((given) => globalThis.check(given), files),
    new Promise((_, reject) => setTimeout(() => reject(new Error('no end after 90 s')), 90_000).unref()),
  ]);
}, { serial: true });
await server.close();

for (const { name, version, ok, value, error, log } of answers) {
  const wrong = ok ? Object.entries(value.results).filter(([, good]) => good !== true).map(([what]) => what) : [error];
  if (wrong.length > 0) {
    process.exitCode = 1;
    console.log(`${name} ${version ?? ''}: WRONG\n  ${wrong.join('\n  ')}\n  ${log.slice(-10).join('\n  ')}`);
  } else {
    console.log(`${name} ${version}: all ${Object.keys(value.results).length} hold; 64 MB in ${value.ms} ms, a vanished page noticed after ${value.noticed} ms`);
  }
}
