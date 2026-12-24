// Builds the worker and the page into dist/.
//   node build.mjs [--full]      --full also bundles server/src/index.ts itself (see FINDINGS.md)
import * as esbuild from 'esbuild';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DIST, HERE, REPO } from './paths.mjs';
import { libSourcePlugin } from './lib-source-plugin.mjs';

const shim = (name) => resolve(HERE, 'src/shims', name);
const both = (names, file) => Object.fromEntries(names.flatMap((n) => [[n, file], [`node:${n}`, file]]));
/** Every module that had to be replaced for the bundle to load, and by what. */
export const ALIASES = {
  ...both(['fs', 'fs/promises'], shim('fs.ts')),
  ...both(['path'], resolve(REPO, 'node_modules/path-browserify/index.js')),
  ...both(['crypto'], shim('crypto.ts')),
  ...both(['os', 'url', 'module', 'async_hooks', 'stream'], shim('unavailable.ts')),
  ...both(['http'], shim('http.ts')),
  vite: shim('unavailable.ts'), esbuild: shim('unavailable.ts'), chokidar: shim('unavailable.ts'), undici: shim('unavailable.ts'),
  express: shim('express.ts'), ws: shim('ws.ts'),
  'get-system-fonts': shim('fonts.ts'), fontkit: shim('fontkit.ts'), 'ocjs-fluidcad': shim('ocjs.ts'),
  'fontkit-browser-build': resolve(REPO, 'node_modules/fontkit/dist/browser-module.mjs'),
};

/** Longest names first, exact matches only. */
const aliasPlugin = {
  name: 'aliases',
  setup(build) {
    build.onResolve({ filter: /^[^./]/ }, (args) => (Object.hasOwn(ALIASES, args.path) ? { path: ALIASES[args.path] } : undefined));
  },
};

const common = {
  bundle: true, platform: 'browser', format: 'esm', target: 'es2022', logLevel: 'warning', absWorkingDir: REPO,
  nodePaths: [resolve(REPO, 'node_modules')],
};

export async function buildWorker(entry, name, { extraPlugins = [], minify = false } = {}) {
  const result = await esbuild.build({
    ...common, entryPoints: { [name]: entry }, outdir: DIST, metafile: true, minify, sourcemap: 'external',
    define: { 'import.meta.dirname': '"/server/src/x"' },
    inject: [shim('globals.ts')],
    plugins: [...extraPlugins, libSourcePlugin, aliasPlugin],
  });
  return result.metafile;
}

/**
 * The worker over the product's own `createEngineApp`: no shims, only what a
 * browser build supplies. That is a POSIX `path`, the kernel by its URL, and
 * its own file in place of each one below. tree-sitter's `require('fs')` sits
 * behind a check for Node and never runs.
 */
export async function buildProductWorker(entry = resolve(HERE, 'src/worker.ts'), outdir = DIST) {
  const replaced = {
    [resolve(REPO, 'lib/dist/platform/default.js')]: resolve(REPO, 'lib/dist/platform/browser.js'),
    [resolve(REPO, 'server/src/platform/default.ts')]: resolve(HERE, 'src/server-platform.ts'),
    [resolve(REPO, 'server/src/packages/scratch-owner.ts')]: resolve(HERE, 'src/scratch-owner.ts'),
  };
  const { metafile } = await esbuild.build({
    ...common, entryPoints: { worker: entry }, outdir, metafile: true, sourcemap: 'external',
    alias: { path: ALIASES.path, 'ocjs-fluidcad': ALIASES['ocjs-fluidcad'] },
    external: ['fs'],
    plugins: [{
      name: 'browser-build',
      setup(build) {
        build.onResolve({ filter: /\/(default|scratch-owner)\.(js|ts)$/ }, ({ path, resolveDir }) => {
          const own = replaced[resolve(resolveDir, path)];
          return own ? { path: own } : undefined;
        });
      },
    }],
  });
  return metafile;
}

export async function buildAll() {
  mkdirSync(DIST, { recursive: true });
  const metafile = await buildProductWorker();
  await esbuild.build({ ...common, entryPoints: { page: resolve(HERE, 'src/page.ts') }, outdir: DIST });
  copyFileSync(resolve(REPO, 'node_modules/web-tree-sitter/tree-sitter.wasm'), resolve(DIST, 'tree-sitter.wasm'));
  writeFileSync(resolve(DIST, 'index.html'), '<!doctype html><meta charset="utf-8"><title>server in a worker</title><script type="module" src="./page.js"></script>\n');
  return metafile;
}

/** server/src/index.ts itself, its Vite host swapped for the fake one. */
export async function buildFull() {
  const fakeHost = resolve(HERE, 'src/fake-scene-host.ts');
  return buildWorker(resolve(HERE, 'src/full-worker.ts'), 'full-worker', {
    extraPlugins: [{
      name: 'fake-host',
      setup(build) {
        build.onResolve({ filter: /local-scene-host\.ts$/ }, () => ({ path: 'local-scene-host', namespace: 'fake' }));
        build.onLoad({ filter: /.*/, namespace: 'fake' }, () => ({ contents: `export { FakeSceneHost as LocalSceneHost } from ${JSON.stringify(fakeHost)};`, resolveDir: HERE, loader: 'ts' }));
      },
    }],
  });
}

if (process.argv[1] === resolve(HERE, 'build.mjs')) {
  const metafile = process.argv.includes('--full') ? await buildFull() : await buildAll();
  const inputs = Object.keys(metafile.inputs);
  const bytes = Object.entries(metafile.outputs).find(([name]) => name.endsWith('.js'))[1].bytes;
  console.log(`${process.argv.includes('--full') ? 'full-worker' : 'worker'}.js ${(bytes / 1e6).toFixed(2)} MB from ${inputs.filter((f) => f.startsWith('server/')).length} server and ${inputs.filter((f) => f.startsWith('lib/')).length} lib files`);
}
