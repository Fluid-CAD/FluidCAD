// The kernel benchmark. Engines run strictly one after another.
//
//   node run.mjs [--engines node,chromium,firefox,webkit,webkitgtk] [--phases start,render,memory,step]
//                [--variants mt,mt4,mt1,st] [--models a,b] [--budget 1500] [--timeout 45000]
//                [--isolation coep|none] [--label timed]
//
// Results land in dist/results/<label>/<engine>.<phase>.json; `node report.mjs <label>` tabulates them.
//   mt   the shipped threaded kernel with the default pool, 8 threads
//   mt4  the same binary with 4 threads
//   mt1  the same binary with one thread, as setMaxWorkers(1) starts it
//   st   the single-threaded kernel
// A call that outlives --timeout is recorded as a stall and its worker is
// replaced, so a deadlocked kernel is a result and not a hung run.
// Engines: `chromium` and `webkit` are Playwright's; `firefox` and `webkitgtk`
// are the ones installed on this machine. `firefox-playwright` is Playwright's
// Firefox, several times slower on this wasm and so not in the default set.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { loadavg } from 'node:os';
import { parseArgs } from 'node:util';
import { serve } from '../harness/serve.mjs';
import { runInBrowsers, WEBKIT_PORT } from '../harness/browsers.mjs';
import { runInWebKitGtk } from '../runner/webkitgtk.mjs';
import { Remote, runInFirefox } from './src/firefox.mjs';
import { EngineClient } from './src/client.js';

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, 'dist/site');
const steps = join(here, 'dist/step');
const VARIANTS = { mt: { kernel: 'kernel-mt', workers: 8 }, mt4: { kernel: 'kernel-mt', workers: 4 }, mt1: { kernel: 'kernel-mt', workers: 1 }, st: { kernel: 'kernel-st', workers: 1 } };
const list = (text) => text.split(',').filter(Boolean);
const { values: flags } = parseArgs({ options: {
  engines: { type: 'string', default: 'node,chromium,firefox,webkit,webkitgtk' },
  phases: { type: 'string', default: 'start,render,memory,step' },
  variants: { type: 'string', default: 'mt,mt4,mt1,st' },
  models: { type: 'string', default: '' },
  budget: { type: 'string', default: '1500' },
  timeout: { type: 'string', default: '45000' },
  boots: { type: 'string', default: '5' },
  isolation: { type: 'string', default: 'coep' },
  label: { type: 'string', default: 'sanity' },
} });
const out = join(here, 'dist/results', flags.label);
mkdirSync(out, { recursive: true });
const variants = list(flags.variants).filter((name) => existsSync(join(site, VARIANTS[name].kernel, 'index.js')));
const models = readdirSync(join(site, 'models')).map((file) => file.replace(/\.js$/, ''))
  .filter((name) => !flags.models || list(flags.models).includes(name))
  // The assembly last: it is the slowest.
  .sort((a, b) => (a === 'rc-car') - (b === 'rc-car') || a.localeCompare(b));
const source = (name) => readFileSync(join(site, 'models', `${name}.js`), 'utf8');
const entry = (name) => (name === 'rc-car' ? 'rc-car.assembly.js' : `${name}.part.js`);

/** Proportional memory (MB) of the processes `match` accepts: shared pages are split, so a sum does not count them twice. */
function processMB(match) {
  let kb = 0;
  let unreadable = 0;
  for (const pid of readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
    try {
      if (match(Number(pid))) {
        kb += Number(/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))?.[1] ?? 0);
      }
    } catch (error) {
      unreadable += error.code === 'EACCES' ? 1 : 0;
    }
  }
  return unreadable && !kb ? null : kb / 1024;
}
const parentOf = (pid) => Number(/^\d+ \(.*\) \S (\d+)/s.exec(readFileSync(`/proc/${pid}/stat`, 'utf8'))?.[1] ?? 0);
function isBelow(pid, ancestor) {
  for (let at = pid; at > 1; at = parentOf(at)) {
    if (at === ancestor) {
      return pid !== ancestor;
    }
  }
  return false;
}
const isDescendant = (pid) => isBelow(pid, process.pid);
/** Playwright's WebKit runs below the container's browser server, whose pid is found by the port on its command line. */
let webkitServer;
function isWebKit(pid) {
  webkitServer ??= readdirSync('/proc').filter((name) => /^\d+$/.test(name)).map(Number).find((candidate) => {
    try {
      const command = readFileSync(`/proc/${candidate}/cmdline`, 'utf8').split('\0');
      return /node$/.test(command[0]) && command.includes('run-server') && command.includes(String(WEBKIT_PORT));
    } catch {
      return false;
    }
  }) ?? -1;
  return isBelow(pid, webkitServer);
}

/** Live worker threads of the same processes, by thread name: 1 engine worker plus the kernel's pool. */
function workerThreads(match) {
  let count = 0;
  for (const pid of readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
    try {
      if (match(Number(pid))) {
        for (const task of readdirSync(`/proc/${pid}/task`)) {
          count += /DedicatedWorker|DOM Worker|WebCore: Worker|em-pthread|^node-Worker/i.test(readFileSync(`/proc/${pid}/task/${task}/comm`, 'utf8')) ? 1 : 0;
        }
      }
    } catch {
      // The process or thread ended between the two reads.
    }
  }
  return count;
}

/** One engine session: the same calls whether the worker lives in a page or in Node. */
class NodeSession {
  #modules = {};
  client = null;

  async boot({ kernel, workers, retained = false }) {
    const dir = join(site, kernel);
    let module;
    let compileMs;
    if (retained) {
      if (!this.#modules[kernel]) {
        const bytes = readFileSync(join(dir, JSON.parse(readFileSync(join(dir, 'wasm.json'), 'utf8')).file));
        const from = performance.now();
        this.#modules[kernel] = { module: await WebAssembly.compile(bytes), compileMs: performance.now() - from };
      }
      ({ module, compileMs } = this.#modules[kernel]);
    }
    const start = performance.now();
    await this.client?.worker.terminate();
    const terminateMs = performance.now() - start;
    const worker = new Worker(join(site, 'node-worker.mjs'), { workerData: { engine: pathToFileURL(join(site, 'engine-worker.js')).href } });
    this.client = new EngineClient(worker, (target, onMessage, onError) => target.on('message', onMessage).on('error', onError));
    await this.client.loaded;
    const workerMs = performance.now() - start;
    const inner = await this.client.call('boot', { url: pathToFileURL(dir).href + '/', workers, module });
    return { totalMs: performance.now() - start, terminateMs, workerMs, compileMs, inner };
  }
  call(op, args) { return this.client.call(op, args); }
  async importStep(file) {
    const bytes = new Uint8Array(readFileSync(join(steps, file)));
    const start = performance.now();
    const value = await this.client.call('importStep', { bytes }, [bytes.buffer]);
    return { ...value, totalMs: performance.now() - start };
  }
  async reload() { await this.stop(); }
  async stop() { await this.client?.worker.terminate(); this.client = null; }
  #mine = (pid) => pid === process.pid;
  memoryMB() { return processMB(this.#mine); }
  threads() { return workerThreads(this.#mine); }
}

class PageSession {
  constructor(page, name, origin) {
    this.page = page;
    this.name = name;
    this.origin = origin;
  }
  async open() { await this.page.goto(this.origin); await this.page.waitForFunction(() => globalThis.bench); }
  boot(options) { return this.page.evaluate((o) => bench.boot(o), options); }
  call(op, args) { return this.page.evaluate(([o, a]) => bench.call(o, a), [op, args]); }
  importStep(file) { return this.page.evaluate((url) => bench.importStep(url), `./step/${file}`); }
  reload() { return this.open(); }
  stop() { return this.page.evaluate(() => bench.stop()); }
  get #mine() { return this.name === 'webkit' ? isWebKit : isDescendant; }
  memoryMB() { return processMB(this.#mine); }
  threads() { return workerThreads(this.#mine); }
}

/** The session with every call under the time limit. */
function limited(session) {
  const limit = Number(flags.timeout);
  let boots = 0;
  let calls = 0;
  // A browser that dies says only that its page closed: add where it was.
  const step = (ms, what, work) => within(ms, what, work).catch((error) => {
    if (!(error instanceof Stall)) {
      error.message = `${error.message.trim()} (in ${what}, call ${calls} of kernel ${boots})`;
    }
    throw error;
  });
  return {
    boot: (options) => { boots++; calls = 0; return step(limit, 'boot', session.boot(options)); },
    call: (op, args) => { calls++; return step(limit, op, session.call(op, args)); },
    importStep: (file) => step(limit * 2, 'STEP import', session.importStep(file)),
    reload: () => session.reload(),
    stop: () => session.stop(),
    memoryMB: () => session.memoryMB(),
    threads: () => session.threads(),
  };
}

/** Runs `task(session)` in a fresh engine: a new browser process, or this Node process. */
async function inEngine(engine, task) {
  if (engine === 'node') {
    const session = new NodeSession();
    try {
      return { version: process.version, value: await task(limited(session)) };
    } finally {
      await session.stop();
    }
  }
  const drive = async ({ page, name }) => {
    const session = new PageSession(page, name, server.origin);
    await session.open();
    return task(limited(session));
  };
  const playwright = async (name) => (await runInBrowsers(drive, { engines: [name], serial: true }))[0];
  const runners = {
    firefox: () => runInFirefox(drive, remote, server.origin),
    webkitgtk: () => runInWebKitGtk(drive),
    'firefox-playwright': () => playwright('firefox'),
  };
  const result = await (runners[engine] ?? (() => playwright(engine)))();
  if (!result.ok) {
    throw new Error(`${result.error}\n${result.log.slice(-5).join('\n')}`);
  }
  return result;
}

class Stall extends Error {}
/** `work`, or a Stall once it has run for `ms`. */
function within(ms, what, work) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Stall(`${what} did not finish in ${ms / 1000} s`)), ms);
  });
  work.catch(() => {});
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

// Playwright closes its browsers on these signals but lets the process go on.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.once(signal, () => setTimeout(() => process.exit(1), 500));
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const phases = {
  /** cold: first boot of a fresh engine. warm: after a page reload, HTTP cache filled. restart: terminate and boot again. */
  async start(engine, variant) {
    const run = await inEngine(engine, async (session) => {
      const cold = await session.boot(variant);
      // A short model run, so an engine that caches optimised code has some to cache.
      let stalled;
      await session.call('load', { entry: entry('circle-loft'), source: source('circle-loft') });
      await session.call('render').catch((error) => { stalled = error.message; });
      await session.reload();
      const warm = await session.boot(variant);
      const scratch = [];
      const retained = [];
      const closed = [];
      const warmUp = async () => {
        await session.call('load', { entry: entry('circle-loft'), source: source('circle-loft') });
        await session.call('render').catch((error) => { stalled = error.message; });
      };
      // Each replaced kernel has rendered, so its threads exist and wait.
      for (let i = 0; i < Number(flags.boots); i++) {
        await warmUp();
        scratch.push(await session.boot(variant));
      }
      if (variant.kernel === 'kernel-mt') {
        for (let i = 0; i < Number(flags.boots); i++) {
          await warmUp();
          const from = performance.now();
          await session.call('closePool');
          const closeMs = performance.now() - from;
          const boot = await session.boot(variant);
          closed.push({ ...boot, closeMs, totalMs: boot.totalMs + closeMs });
        }
      }
      for (let i = 0; i < Number(flags.boots); i++) {
        await warmUp();
        retained.push(await session.boot({ ...variant, retained: true }));
      }
      return { cold, warm, scratch, closed, retained, stalled };
    });
    return { version: run.version, ...run.value };
  },

  /** Per model, a fresh worker: first and second render, then full rebuilds until the time budget. */
  async render(engine, variant) {
    const run = await inEngine(engine, async (session) => {
      const results = {};
      let patched = false;
      for (const name of models) {
        const runs = [];
        results[name] = { runs };
        try {
          patched ||= (await session.boot(variant)).inner.patched;
          await session.call('load', { entry: entry(name), source: source(name) });
          const until = performance.now() + Number(flags.budget);
          while (runs.length < (name === 'rc-car' ? 3 : 4) || (performance.now() < until && runs.length < 40)) {
            runs.push((await session.call('render')).ms);
          }
          Object.assign(results[name], { geometry: await session.call('geometry'), heapMB: await session.call('heap') });
        } catch (error) {
          if (!(error instanceof Stall)) {
            throw error;
          }
          results[name].stalled = error.message;
        }
      }
      return { results, patched };
    });
    return { version: run.version, models: run.value.results, patched: run.value.patched };
  },

  /** Process memory before the engine boots, after it, after a model, after five restarts that each run the model, and after terminate. */
  async memory(engine, variant) {
    const run = await inEngine(engine, async (session) => {
      const settle = async (ms = 1500) => { await sleep(ms); return { mb: session.memoryMB(), threads: session.threads() }; };
      const renderOnce = async () => {
        await session.call('load', { entry: entry('drilled-block'), source: source('drilled-block') });
        await session.call('render');
      };
      const before = await settle();
      const boot = await session.boot(variant);
      const booted = await settle();
      await renderOnce();
      const heapMB = await session.call('heap');
      const used = await settle();
      /** Replaces a kernel that rendered, then watches for 6 s: two may be alive at once. */
      const replace = async (close) => {
        if (close) {
          await session.call('closePool');
        }
        const from = performance.now();
        await session.boot(variant);
        let peakMB = 0;
        let oldThreadsMs = 0;
        while (performance.now() - from < 6000) {
          peakMB = Math.max(peakMB, session.memoryMB());
          if (session.threads() > booted.threads + 2) {
            oldThreadsMs = performance.now() - from;
          }
          await sleep(100);
        }
        await renderOnce();
        return { peakMB, oldThreadsMs };
      };
      // The clean way first: threads the other way leaves behind would spoil its count.
      const replacedClosed = variant.kernel === 'kernel-mt' ? await replace(true) : null;
      const replaced = await replace(false);
      for (let i = 0; i < 5; i++) {
        await session.boot(variant);
        await renderOnce();
      }
      const restarted = await settle();
      await session.stop();
      return { before, booted, used, replaced, replacedClosed, restarted, stopped: await settle(5000), bootHeapMB: boot.inner.heapMB, heapMB, patched: boot.inner.patched };
    });
    return { version: run.version, ...run.value };
  },

  /** Each file in a fresh worker, so the heap peak is that import's. */
  async step(engine, variant) {
    const run = await inEngine(engine, async (session) => {
      const files = {};
      for (const file of readdirSync(steps).sort()) {
        await session.boot(variant);
        files[file] = { ...await session.importStep(file), geometry: await session.call('geometry'), processMB: session.memoryMB() };
      }
      return files;
    });
    return { version: run.version, files: run.value };
  },
};

const wasmCache = { 'Cache-Control': 'public, max-age=31536000, immutable' };
const remote = new Remote();
const server = await serve({ isolation: flags.isolation, mounts: { '/': site, '/step/': steps }, handler: (...args) => remote.handler(...args), headers: (path) => (/\/kernel-|engine-worker/.test(path) ? wasmCache : {}) });

if (list(flags.phases).includes('step') && !existsSync(join(steps, 'big.step'))) {
  throw new Error('no STEP files: run `node make-step.mjs` first');
}
let failed = false;
for (const engine of list(flags.engines)) {
  for (const phase of list(flags.phases)) {
    const began = performance.now();
    const file = join(out, `${engine}.${phase}.json`);
    const record = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { variants: {} };
    for (const name of variants) {
      try {
        const load = loadavg()[0];
        const { version, ...value } = await phases[phase](engine, VARIANTS[name]);
        record.version = version;
        record.patched ||= JSON.stringify(value).includes('"patched":true') || value.patched === true;
        if (value.models) {
          // Models may be measured in several commands.
          value.models = { ...record.variants[name]?.models, ...value.models };
        }
        record.variants[name] = { ...value, load, at: new Date().toISOString() };
      } catch (error) {
        failed = true;
        record.variants[name] = { error: String(error.message).slice(0, 600) };
        console.error(`${engine} ${phase} ${name}: ${record.variants[name].error}`);
      }
      writeFileSync(file, JSON.stringify(record, null, 1));
    }
    console.log(`${engine} ${phase}: ${((performance.now() - began) / 1000).toFixed(1)} s`);
  }
}
await server.close();
process.exit(failed ? 1 : 0);
