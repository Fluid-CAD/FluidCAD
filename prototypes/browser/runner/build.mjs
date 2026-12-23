// Bundles the runner's browser side into dist/web with the repository's esbuild.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { FLUIDCAD, HERE } from './paths.mjs';

const esbuild = createRequire(join(FLUIDCAD, 'package.json'))('esbuild');
export const WEB = join(HERE, 'dist/web');

export async function buildWeb() {
  mkdirSync(WEB, { recursive: true });
  const shim = join(HERE, 'web/shims/node-builtins.js');
  const builtins = ['fs', 'path', 'crypto', 'get-system-fonts', 'fontkit'];
  await esbuild.build({
    entryPoints: { worker: join(HERE, 'web/worker.ts'), 'engine-worker': join(HERE, 'web/engine-worker.ts'), memory: join(HERE, 'web/memory.ts'), 'csp-worker': join(HERE, 'web/csp-worker.ts') },
    alias: {
      ...Object.fromEntries(builtins.flatMap((name) => [[name, shim], [`node:${name}`, shim]])),
      'ocjs-fluidcad': join(HERE, 'web/shims/ocjs.js'),
    },
    banner: { js: 'globalThis.process ??= { env: {}, platform: "browser", cwd: () => "/" };' },
    outdir: WEB, bundle: true, format: 'esm', platform: 'browser', target: 'es2022', logLevel: 'warning',
  });
  writeFileSync(join(WEB, 'index.html'), '<!doctype html><meta charset="utf-8"><title>Module runner</title>');
}
