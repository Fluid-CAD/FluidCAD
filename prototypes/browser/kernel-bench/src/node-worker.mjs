// Gives the browser worker bundle the worker globals it expects in a Node worker thread.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';

globalThis.self ??= globalThis;
self.postMessage = (message) => parentPort.postMessage(message);
parentPort.on('message', (data) => self.onmessage({ data }));
// A file, not a data: URL: the engine captures a stack trace per statement,
// and a data: URL would put the whole model in every line of every trace.
const dir = mkdtempSync(join(fileURLToPath(new URL('.', import.meta.url)), 'run-'));
globalThis.importModel = (text, n) => {
  const file = join(dir, 'model.mjs');
  writeFileSync(file, text);
  return import(`${pathToFileURL(file).href}?${n}`);
};
await import(workerData.engine);
