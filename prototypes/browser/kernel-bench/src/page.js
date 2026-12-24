import { EngineClient } from './client.js';
import { obey } from './remote.js';

const listen = (worker, onMessage, onError) => {
  worker.onmessage = (event) => onMessage(event.data);
  worker.onerror = (event) => onError(new Error(event.message || 'worker error'));
};
const kernels = {};

globalThis.bench = {
  client: null,
  /** `retained`: hand the worker a module this page compiled once and kept. */
  async boot({ kernel, workers, retained = false }) {
    const url = new URL(`./${kernel}/`, location.href).href;
    let module;
    let compileMs;
    if (retained) {
      if (!kernels[kernel]) {
        const wasm = (await (await fetch(`${url}wasm.json`)).json()).file;
        const from = performance.now();
        kernels[kernel] = { module: await WebAssembly.compileStreaming(fetch(url + wasm)) };
        kernels[kernel].compileMs = performance.now() - from;
      }
      ({ module, compileMs } = kernels[kernel]);
    }
    const start = performance.now();
    this.client?.worker.terminate();
    const terminateMs = performance.now() - start;
    this.client = new EngineClient(new Worker('./engine-worker.js', { type: 'module' }), listen);
    await this.client.loaded;
    const workerMs = performance.now() - start;
    const inner = await this.client.call('boot', { url, workers, module });
    return { totalMs: performance.now() - start, terminateMs, workerMs, compileMs, inner };
  },
  call(op, args) {
    return this.client.call(op, args);
  },
  /** Bytes stay in the page: a 40 MB file does not cross the automation protocol. */
  async importStep(url) {
    const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
    const start = performance.now();
    const value = await this.client.call('importStep', { bytes }, [bytes.buffer]);
    return { ...value, totalMs: performance.now() - start };
  },
  stop() {
    this.client?.worker.terminate();
    this.client = null;
  },
  info: () => ({ isolated: crossOriginIsolated, cpus: navigator.hardwareConcurrency }),
};

if (location.search === '?remote') {
  obey();
}
