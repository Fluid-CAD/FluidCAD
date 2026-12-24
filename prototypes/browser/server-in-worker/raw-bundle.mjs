// The evidence: bundle the three routes and FluidCadServer for a browser with
// no shims, and list every Node import that is reached with the shortest
// importer chain from the entry.
//
//   node raw-bundle.mjs            writes evidence/raw-node-imports.txt
import * as esbuild from 'esbuild';
import { builtinModules } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { HERE, REPO } from './paths.mjs';
import { libSourcePlugin } from './lib-source-plugin.mjs';

const ENTRY = resolve(HERE, 'probe/entry.ts');
const BUILTINS = new Set(builtinModules);
const isBuiltin = (id) => id.startsWith('node:') || BUILTINS.has(id);

const options = (plugins) => ({
  entryPoints: [ENTRY], bundle: true, platform: 'browser', format: 'esm', write: false,
  outdir: resolve(HERE, 'dist/raw'), logLevel: 'silent', logLimit: 0, metafile: true, absWorkingDir: REPO,
  loader: { '.node': 'empty', '.wasm': 'empty' }, plugins: [libSourcePlugin, ...plugins],
});

// 1. As it is: how many errors esbuild reports.
const failed = await esbuild.build(options([])).then(() => ({ errors: [] }), (error) => error);

// 2. The same build with the Node modules left as externals, for the graph.
const built = await esbuild.build(options([{
  name: 'node-as-external',
  setup(build) {
    build.onResolve({ filter: /.*/ }, (args) => (isBuiltin(args.path) ? { path: args.path, external: true } : undefined));
    // Not a Node import, but a failure of its own: fontkit's browser build has no openSync.
    build.onResolve({ filter: /^fontkit$/ }, (args) => ({ path: args.path, external: true }));
    build.onResolve({ filter: /^@vitejs\/devtools/ }, (args) => ({ path: args.path, external: true }));
  },
}]));

const inputs = built.metafile.inputs;
const parent = new Map([[relative(REPO, ENTRY), null]]);
const queue = [relative(REPO, ENTRY)];
const nodeImports = [];
for (let file = queue.shift(); file; file = queue.shift()) {
  for (const { path, external } of inputs[file]?.imports ?? []) {
    // esbuild also lists the type-only imports it drops as external: only real Node modules count.
    if (external && !isBuiltin(path) && path !== 'fontkit') {
      continue;
    }
    if (external) {
      nodeImports.push({ module: path.replace(/^node:/, ''), importer: file });
    } else if (!parent.has(path)) {
      parent.set(path, file);
      queue.push(path);
    }
  }
}
const chainOf = (file) => {
  const chain = [];
  for (let at = file; at; at = parent.get(at)) {
    chain.unshift(at);
  }
  return chain;
};
/** `node_modules/@scope/name/…` → `@scope/name`; null for the repository's own code. */
const packageOf = (file) => /^(?:.*\/)?node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(file)?.[1] ?? null;

const own = new Map();
const packages = new Map();
for (const { module, importer } of nodeImports) {
  const pkg = packageOf(importer);
  const bucket = pkg ? packages : own;
  const key = pkg ?? importer;
  if (!bucket.has(key)) {
    bucket.set(key, { modules: new Set(), chain: chainOf(importer) });
  }
  bucket.get(key).modules.add(module);
}
// A package is entered from the first own file on the chain.
const reachedOwn = [...parent.keys()].filter((file) => !packageOf(file));
const reachedPackages = new Set([...parent.keys()].map(packageOf).filter(Boolean));

const report = {
  esbuildErrors: failed.errors.length,
  ownFilesBundled: reachedOwn.length,
  serverFiles: reachedOwn.filter((f) => f.startsWith('server/')).length,
  libFiles: reachedOwn.filter((f) => f.startsWith('lib/')).length,
  ownFileList: reachedOwn.sort(),
  packagesBundled: [...reachedPackages].sort(),
  bytes: Object.values(built.metafile.outputs).reduce((sum, o) => sum + o.bytes, 0),
  own: [...own].map(([file, { modules, chain }]) => ({ file, modules: [...modules].sort(), chain })).sort((a, b) => a.file.localeCompare(b.file)),
  packages: [...packages].map(([name, { modules, chain }]) => ({ name, modules: [...modules].sort(), chain })).sort((a, b) => a.name.localeCompare(b.name)),
};
mkdirSync(resolve(HERE, 'evidence'), { recursive: true });
mkdirSync(resolve(HERE, 'dist'), { recursive: true });
writeFileSync(resolve(HERE, 'dist/raw-node-imports.json'), JSON.stringify(report, null, 1) + '\n');
const short = (chain) => chain.slice(1).map((f) => f.replace(/^server\/src\//, '').replace(/^.*node_modules\//, 'npm:')).join(' > ');
const lines = [
  `esbuild errors without shims: ${report.esbuildErrors}`,
  `own files bundled: ${report.ownFilesBundled} (server ${report.serverFiles}, lib ${report.libFiles}); packages: ${report.packagesBundled.length}; ${(report.bytes / 1e6).toFixed(1)} MB`,
  '', `OWN CODE importing Node (${report.own.length} files)`,
  ...report.own.map((o) => `  ${o.file}  [${o.modules.join(', ')}]\n      ${short(o.chain)}`),
  '', `PACKAGES importing Node (${report.packages.length})`,
  ...report.packages.map((o) => `  ${o.name}  [${o.modules.join(', ')}]\n      ${short(o.chain)}`),
];
writeFileSync(resolve(HERE, 'evidence/raw-node-imports.txt'), lines.join('\n') + '\n');
console.log(lines.slice(0, 2).join('\n'));
console.log(`own files importing Node: ${report.own.length}; packages importing Node: ${report.packages.length} (evidence/raw-node-imports.txt)`);
