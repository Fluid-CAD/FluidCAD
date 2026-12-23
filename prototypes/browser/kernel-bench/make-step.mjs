// Writes the STEP import's inputs with the shipped kernel in Node:
//   car.step   the assembly's 58 bodies, one of each
//   big.step   12 copies of the drilled block
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { EngineClient } from './src/client.js';

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, 'dist/site');
mkdirSync(join(here, 'dist/step'), { recursive: true });
const model = (name) => readFileSync(join(site, 'models', `${name}.js`), 'utf8');
const jobs = {
  'car.step': ['rc-car.assembly.js', () => model('rc-car')],
  'big.step': ['big.part.js', () => `${model('drilled-block')}\nglobalThis.__fluidcad['fluidcad/core'].copy('linear', ['x', 'y'], { count: [4, 3], offset: [200, 200] });`],
};
for (const [file, [entry, source]] of Object.entries(jobs)) {
  const worker = new Worker(join(site, 'node-worker.mjs'), { workerData: { engine: pathToFileURL(join(site, 'engine-worker.js')).href } });
  const client = new EngineClient(worker, (target, onMessage, onError) => target.on('message', onMessage).on('error', onError));
  await client.loaded;
  await client.call('boot', { url: pathToFileURL(join(site, 'kernel-mt')).href + '/', workers: 8 });
  await client.call('load', { entry, source: source() });
  await client.call('render');
  const { ms, data } = await client.call('exportStep');
  writeFileSync(join(here, 'dist/step', file), data);
  console.log(`${file}: ${(data.length / 1e6).toFixed(1)} MB in ${Math.round(ms)} ms`, await client.call('geometry'));
  await worker.terminate();
}
