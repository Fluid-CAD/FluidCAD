// The synchronous JS hashes against Node's, and their speed. `node check-hash.mjs`
import * as esbuild from 'esbuild';
import { createHash, randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { HERE } from './paths.mjs';

const built = await esbuild.build({
  entryPoints: [resolve(HERE, 'src/shims/crypto.ts')], bundle: true, format: 'esm', platform: 'neutral', write: false,
  inject: [resolve(HERE, 'src/shims/globals.ts')],
});
const shim = await import('data:text/javascript,' + encodeURIComponent(built.outputFiles[0].text));
let wrong = 0;
let compared = 0;
for (const size of [0, 1, 55, 56, 63, 64, 65, 1000, 100_000]) {
  const bytes = randomBytes(size);
  for (const name of ['sha1', 'sha256']) {
    for (const encoding of ['hex', 'base64']) {
      compared++;
      wrong += shim.createHash(name).update(bytes).digest(encoding) === createHash(name).update(bytes).digest(encoding) ? 0 : 1;
    }
  }
}
console.log(`${compared} digests compared, ${wrong} differ`);
const big = randomBytes(8e6);
for (const name of ['sha1', 'sha256']) {
  shim.createHash(name).update(big).digest('hex');
  const start = performance.now();
  shim.createHash(name).update(big).digest('hex');
  console.log(`${name}: ${Math.round(8000 / (performance.now() - start))} MB/s in Node's V8`);
}
process.exit(wrong > 0 ? 1 : 0);
