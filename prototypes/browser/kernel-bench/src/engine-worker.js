// The bench's engine worker: BrowserEngineHost as the viewer runs it, with
// models bundled ahead of time (so esbuild-wasm is not part of any timing) and
// commands that answer { id, ok, value }.
import { BrowserEngineHost } from '#lib/browser/index.js';
import { setMaxWorkers } from '#lib/oc/init.js';
import { Explorer } from '#lib/oc/explorer.js';
import { FileImport } from '#lib/io/file-import.js';
import { kernel } from './shims/ocjs.js';
import { memory } from './shims/fs.js';

// Playwright forwards console calls to Node; a render makes several.
console.log = console.info = console.debug = () => {};

// WebKitGTK 2.54 isolates workers and shares wasm memory but defines no
// SharedArrayBuffer, and the kernel then waits forever for threads that never
// start (../isolation/FINDINGS.md). Results with this patch are labelled.
const patched = typeof SharedArrayBuffer === 'undefined' && self.crossOriginIsolated === true;
if (patched) {
  self.SharedArrayBuffer = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }).buffer.constructor;
}

const host = new BrowserEngineHost();
let code = null;
let evaluations = 0;

/** A fresh module per render: a blob URL as in the viewer. Node cannot import those and node-worker.mjs supplies `importModel`. */
async function evaluate() {
  const text = `${code}\n//${evaluations++}`;
  if (globalThis.importModel) {
    return globalThis.importModel(text, evaluations);
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
  try {
    return await import(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

const heapMB = () => kernel.instance.wasmMemory.buffer.byteLength / 2 ** 20;

function check(outcome) {
  if (outcome.compileError || outcome.objectErrors.length) {
    throw new Error(outcome.compileError?.message ?? outcome.objectErrors.map((e) => `${e.name}: ${e.message}`).join('; '));
  }
  return outcome;
}

/** The visible bodies of the last render, each with the feature that holds it. */
function visibleBodies(outcome) {
  const shown = new Set(outcome.result.filter((row) => row.visible !== false).flatMap((row) => row.sceneShapes.map((s) => s.shapeId)));
  const bodies = [];
  for (const object of host.previousScene.getAllSceneObjects()) {
    for (const shape of object.getAddedShapes()) {
      if (shape.isBody() && shown.has(shape.id)) {
        bodies.push(shape);
      }
    }
  }
  return bodies;
}

/** What both kernels must agree on. */
function geometry(outcome) {
  const type = kernel.instance.TopAbs_ShapeEnum;
  const total = { bodies: 0, faces: 0, edges: 0, triangles: 0, volume: 0, instances: outcome.assembly?.instances?.length ?? 0 };
  for (const body of visibleBodies(outcome)) {
    total.bodies++;
    for (const [key, kind] of [['faces', type.TopAbs_FACE], ['edges', type.TopAbs_EDGE]]) {
      const found = Explorer.findShapes(body.getShape(), kind);
      total[key] += found.length;
      found.forEach((shape) => shape.delete());
    }
    total.volume += host.getShapeProperties(body.id)?.volumeMm3 ?? 0;
  }
  for (const row of outcome.result) {
    if (row.visible === false) {
      continue;
    }
    for (const mesh of row.sceneShapes.flatMap((shape) => shape.meshes)) {
      if (mesh.faceMapping) {
        total.triangles += mesh.indices.length / 3;
      }
    }
  }
  return total;
}

let last = null;

const commands = {
  async boot({ url, workers, module }) {
    kernel.url = url;
    kernel.module = module ?? null;
    if (workers) {
      setMaxWorkers(workers);
    }
    const start = performance.now();
    await host.init();
    return { ms: performance.now() - start, ...kernel.timings, heapMB: heapMB(), patched };
  },
  /** Ends the kernel's own threads, so that terminate() leaves none waiting. Init(0) would mean the default size. */
  closePool() {
    const pool = kernel.instance.OSD_ThreadPool.DefaultPool();
    pool.Init(1);
    pool.delete();
  },
  load({ entry, source }) {
    host.unloadModel();
    code = source;
    host.setProject({}, entry);
    host.setModuleEvaluator(evaluate);
  },
  /** One full rebuild: the previous scene is dropped first, so nothing is reused. */
  async render({ keep = false } = {}) {
    if (!keep) {
      host.unloadModel();
      host.setModuleEvaluator(evaluate);
    }
    const start = performance.now();
    const outcome = await host.render();
    const ms = performance.now() - start;
    last = check(outcome);
    return { ms, heapMB: heapMB() };
  },
  geometry: () => geometry(last),
  exportStep() {
    const start = performance.now();
    const { data } = host.exportShapes(visibleBodies(last).map((shape) => shape.id), { format: 'step', includeColors: true });
    return { ms: performance.now() - start, data };
  },
  /** FileImport.importFile as the product runs it, then the load() of its cache as a model. */
  async importStep({ bytes }) {
    const before = heapMB();
    const start = performance.now();
    const { contents, bodies } = FileImport.importFile('/project', 'big.step', bytes);
    const importMs = performance.now() - start;
    const importHeapMB = heapMB();
    bodies.forEach(({ shape }) => shape.dispose?.());
    const files = {};
    for (const [path, data] of memory) {
      files[path.replace('/project/', '')] = data;
    }
    memory.clear();
    host.unloadModel();
    code = "globalThis.__fluidcad['fluidcad/core'].load('big');";
    host.setProject(files, 'big.part.js');
    host.setModuleEvaluator(evaluate);
    const from = performance.now();
    last = check(await host.render());
    return { importMs, loadMs: performance.now() - from, contents, heapBeforeMB: before, importHeapMB, peakHeapMB: heapMB() };
  },
  heap: () => heapMB(),
};

let queue = Promise.resolve();
self.onmessage = ({ data: { id, op, args } }) => {
  queue = queue.then(async () => {
    try {
      self.postMessage({ id, ok: true, value: await commands[op](args ?? {}) });
    } catch (error) {
      self.postMessage({ id, ok: false, error: `${op}: ${error?.stack ?? error?.message ?? error}` });
    }
  });
};
self.postMessage({ id: 0, ok: true });
