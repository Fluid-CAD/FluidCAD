// Derives the single-threaded FluidCAD kernel config from the multi-threaded
// one: same symbols, same sources, same optimisation, minus the block the
// config marks as its "Multi-threading additions".
//   node derive.mjs <fluidcad_multi.yml> > fluidcad_single.yml
import { readFileSync } from 'node:fs';

let text = readFileSync(process.argv[2], 'utf8');
/** Replaces exactly one occurrence, so a changed source config fails here instead of deriving a half-threaded build. */
function swap(from, to) {
  const parts = text.split(from);
  if (parts.length !== 2) {
    throw new Error(`expected exactly one ${JSON.stringify(from.slice(0, 60))}, found ${parts.length - 1}`);
  }
  text = parts.join(to);
}

swap('name: opencascade.fluidcad.multi-threaded.js', 'name: opencascade.fluidcad.single-threaded.js');
swap('"FS","PThread","wasmMemory"', '"FS","wasmMemory"');
const start = text.indexOf('    # ── Multi-threading additions');
const end = text.indexOf('    - -sENVIRONMENT=web,worker,node');
if (start < 0 || end < start) {
  throw new Error('the threading block moved');
}
const removed = text.slice(start, end).split('\n').filter((line) => /^\s*- /.test(line)).map((line) => line.trim());
const expected = ['- -pthread', '- -sUSE_PTHREADS=1', `- "-sPTHREAD_POOL_SIZE=Module['pthreadPoolSize']??navigator.hardwareConcurrency"`, '- -sSHARED_MEMORY=1'];
if (JSON.stringify(removed) !== JSON.stringify(expected)) {
  throw new Error(`the threading block changed: ${removed.join(' ')}`);
}
text = text.slice(0, start) + text.slice(end);
const header = text.indexOf('\nmainBuild:');
process.stdout.write('# DERIVED by derive.mjs from build-configs/fluidcad_multi.yml. Do not edit.\n' + text.slice(header));
