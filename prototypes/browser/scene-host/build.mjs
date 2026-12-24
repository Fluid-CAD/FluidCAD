// Bundles the check's workers, product code in them, into dist/web.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = fileURLToPath(new URL('.', import.meta.url)).replace(/\/$/, '');
export const FLUIDCAD = fileURLToPath(new URL('../../..', import.meta.url)).replace(/\/$/, '');
export const WEB = join(HERE, 'dist/web');

export async function buildWeb() {
  const esbuild = createRequire(join(FLUIDCAD, 'package.json'))('esbuild');
  mkdirSync(WEB, { recursive: true });
  // The host's package resolver still imports two files that use Node's
  // modules (the import boundary's allow list); nothing here reaches them.
  const node = join(HERE, 'web/shims/node-builtins.js');
  const path = join(HERE, 'web/shims/path.js');
  const builtins = ['fs', 'os', 'crypto', 'url', 'module', 'child_process'];
  await esbuild.build({
    entryPoints: { 'runner-worker': join(HERE, 'web/runner-worker.ts'), 'engine-worker': join(HERE, 'web/engine-worker.ts') },
    alias: {
      ...Object.fromEntries(builtins.flatMap((name) => [[name, node], [`node:${name}`, node]])),
      path, 'node:path': path,
      'ocjs-fluidcad': join(HERE, 'web/shims/ocjs.js'),
    },
    define: { ENGINE_VERSION: JSON.stringify(JSON.parse(readFileSync(join(FLUIDCAD, 'package.json'), 'utf8')).version) },
    plugins: [{
      // As a browser build does (lib/platform/default.ts, server/src/platform/default.ts).
      name: 'browser-platform',
      setup({ onResolve }) {
        onResolve({ filter: /\/(default|scratch-owner)\.(js|ts)$/ }, ({ path: specifier, resolveDir }) => ({
          [join(FLUIDCAD, 'lib/dist/platform/default.js')]: { path: join(FLUIDCAD, 'lib/dist/platform/browser.js') },
          [join(FLUIDCAD, 'server/src/platform/default.ts')]: { path: join(HERE, 'web/server-platform.ts') },
          [join(FLUIDCAD, 'server/src/packages/scratch-owner.ts')]: { path: join(FLUIDCAD, 'web/worker/scratch-owner.ts') },
        })[join(resolveDir, specifier)]);
      },
    }],
    outdir: WEB, bundle: true, format: 'esm', platform: 'browser', target: 'es2022', logLevel: 'warning',
  });
  writeFileSync(join(WEB, 'index.html'), '<!doctype html><meta charset="utf-8"><title>Scene host</title>');
}
