// Bundles the engine worker, the page and the models into dist/site, beside a
// copy of each kernel. Reads the repo's lib/dist; writes only to dist/.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const site = join(here, 'dist/site');
const RC_CAR = process.env.RC_CAR ?? resolve(repo, '../sample-projects/rc-car');
const esbuild = createRequire(join(repo, 'package.json'))('esbuild');
const shim = (name) => join(here, 'src/shims', `${name}.js`);

rmSync(site, { recursive: true, force: true });
mkdirSync(join(site, 'models'), { recursive: true });

await esbuild.build({
  entryPoints: [join(here, 'src/engine-worker.js'), join(here, 'src/page.js')],
  outdir: site,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  alias: {
    '#lib': join(repo, 'lib/dist'),
    'ocjs-fluidcad': shim('ocjs'), 'get-system-fonts': shim('get-system-fonts'), fontkit: shim('fontkit'),
    ...Object.fromEntries(['fs', 'path', 'crypto'].flatMap((name) => [[name, shim(name)], [`node:${name}`, shim(name)]])),
  },
  define: { 'process.env.FLUIDCAD_WORKSPACE_PATH': '""', 'process.env.NODE_ENV': '"production"' },
  banner: { js: 'globalThis.process ??= { env: {}, platform: "browser", cwd: () => "/" };' },
  logLevel: 'warning',
});
cpSync(join(here, 'src/node-worker.mjs'), join(site, 'node-worker.mjs'));
writeFileSync(join(site, 'index.html'), '<!doctype html><meta charset="utf-8"><title>kernel bench</title><script type="module" src="./page.js"></script>\n');

// Models: each one module, its fluidcad imports reading the worker's namespaces.
const { ENGINE_NAMESPACE_SPECIFIERS, engineShimModuleSource } = await import(join(repo, 'lib/dist/browser/index.js'));
const engineModules = {
  name: 'engine-modules',
  setup(build) {
    build.onResolve({ filter: /^fluidcad(\/|$)/ }, ({ path }) => (ENGINE_NAMESPACE_SPECIFIERS.includes(path) ? { path, namespace: 'engine' } : undefined));
    build.onLoad({ filter: /.*/, namespace: 'engine' }, ({ path }) => ({ contents: engineShimModuleSource(path) }));
  },
};
const models = Object.fromEntries(readdirSync(join(here, 'models')).map((file) => [file.split('.')[0], join(here, 'models', file)]));
if (existsSync(RC_CAR)) {
  models['rc-car'] = join(RC_CAR, 'rc-car.assembly.js');
} else {
  console.warn(`no assembly model: ${RC_CAR} is missing (set RC_CAR)`);
}
for (const [name, entry] of Object.entries(models)) {
  await esbuild.build({ entryPoints: [entry], outfile: join(site, 'models', `${name}.js`), bundle: true, format: 'esm', plugins: [engineModules], logLevel: 'warning' });
}

const kernels = { 'kernel-mt': join(repo, 'node_modules/ocjs-fluidcad/dist'), 'kernel-st': join(here, 'dist/kernel-st') };
for (const [name, from] of Object.entries(kernels)) {
  if (!existsSync(join(from, 'index.js'))) {
    console.warn(`${name} is not built yet`);
    continue;
  }
  const files = readdirSync(from).filter((file) => /\.(js|wasm)$/.test(file));
  mkdirSync(join(site, name));
  files.forEach((file) => cpSync(join(from, file), join(site, name, file), { dereference: true }));
  writeFileSync(join(site, name, 'wasm.json'), JSON.stringify({ file: files.find((file) => file.endsWith('.wasm')) }));
}
console.log(`built ${site}: ${Object.keys(models).join(', ')}`);
process.exit(0);
