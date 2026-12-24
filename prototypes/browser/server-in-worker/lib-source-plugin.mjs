// The server imports the engine as `lib/dist/x.js`. Resolve those to the
// TypeScript sources, so the evidence names real files and never depends on a
// stale build.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { LIB } from './paths.mjs';

export const libSourcePlugin = {
  name: 'lib-source',
  setup(build) {
    build.onResolve({ filter: /\/lib\/dist\/.*\.js$/ }, (args) => {
      const inner = args.path.slice(args.path.lastIndexOf('/lib/dist/') + '/lib/dist/'.length);
      const source = resolve(LIB, inner.replace(/\.js$/, '.ts'));
      return existsSync(source) ? { path: source } : undefined;
    });
  },
};
