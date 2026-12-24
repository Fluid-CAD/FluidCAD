// Which parser should do the rewrite: acorn, or the tree-sitter grammar the
// server's code edits already load? Size, speed, and the faults each finds.
import { gzipSync, brotliCompressSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { FLUIDCAD, HERE } from './paths.mjs';
import { ModuleRewrite } from './src/module-rewrite.ts';

const require = createRequire(join(FLUIDCAD, 'package.json'));
const esbuild = require('esbuild');

const sizeOf = (bytes) => ({ bytes: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length, brotli: brotliCompressSync(bytes).length });

async function bundled(contents) {
  const { outputFiles } = await esbuild.build({ stdin: { contents, resolveDir: HERE, loader: 'ts' }, bundle: true, minify: true, format: 'esm', target: 'es2022', write: false });
  return sizeOf(Buffer.from(outputFiles[0].contents));
}

const msPer = (count, body) => {
  for (let n = 0; n < count; n++) {
    body();
  }
  const start = performance.now();
  for (let n = 0; n < count; n++) {
    body();
  }
  return (performance.now() - start) / count;
};

export async function compareParsers(files, syntaxCases, moduleCases) {
  const { parse } = await import(require.resolve('acorn'));
  const TreeSitter = require('web-tree-sitter');
  await TreeSitter.init();
  const grammar = join(FLUIDCAD, 'server/vendor/tree-sitter-javascript.wasm');
  const parser = new TreeSitter();
  parser.setLanguage(await TreeSitter.Language.load(grammar));

  const sources = Object.entries(files).filter(([path]) => path.endsWith('.js'));
  const firstError = (root) => {
    // A cursorless walk to the first ERROR or missing node.
    const visit = (node) => (node.type === 'ERROR' || node.isMissing ? node : node.children.map(visit).find(Boolean));
    return root.hasError ? visit(root) : null;
  };
  return {
    sizes: {
      'acorn, minified': await bundled(`export { parse } from 'acorn';`),
      'the runner with acorn, minified': await bundled(`export * from './src/module-runner.ts'; export * from './src/project-resolver.ts';`),
      'web-tree-sitter': sizeOf(Buffer.concat(['tree-sitter.js', 'tree-sitter.wasm'].map((name) => readFileSync(join(FLUIDCAD, 'node_modules/web-tree-sitter', name))))),
      'the JavaScript grammar': sizeOf(readFileSync(grammar)),
    },
    milliseconds: {
      files: sources.length,
      characters: sources.reduce((sum, [, source]) => sum + source.length, 0),
      acornParse: msPer(200, () => sources.forEach(([, source]) => parse(source, { ecmaVersion: 'latest', sourceType: 'module' }))),
      wholeRewrite: msPer(200, () => sources.forEach(([path, source]) => ModuleRewrite.of(source, path))),
      // Parsing alone; a rewrite would also read the tree across the wasm boundary.
      treeSitterParse: msPer(200, () => sources.forEach(([, source]) => parser.parse(source).delete())),
    },
    // Files every engine runs, in which the grammar sees a fault.
    validCodeRefused: moduleCases.flatMap(({ name, files: modules }) => Object.entries(modules)
      .filter(([path, source]) => path.endsWith('.js') && firstError(parser.parse(source).rootNode))
      .map(([path]) => `${name}: ${path}`)),
    faults: syntaxCases.map(({ name, source, line, column }) => {
      const found = firstError(parser.parse(source).rootNode);
      return { name, expected: `${line}:${column}`, treeSitter: found ? `${found.startPosition.row + 1}:${found.startPosition.column + 1}` : 'none seen' };
    }),
  };
}
