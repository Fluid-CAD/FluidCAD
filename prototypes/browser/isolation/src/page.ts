// The page under test. It carries the three things the browser version puts on
// one page: the product's Monaco setup, sandboxed frames and the engine worker.
// run.mjs calls the functions on `window.proto`.
import { setupMonaco, EDITOR_OPTIONS } from '../../../../ui/src/editor/monaco-setup.ts';
import { javascriptDefaults, getJavaScriptWorker } from 'monaco-editor/languages/features/typescript/register.js';

const violations: string[] = [];
document.addEventListener('securitypolicyviolation', (e) => violations.push(`${e.effectiveDirective} blocked ${e.blockedURI}`));

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function until<T>(get: () => T | Promise<T>, ms = 15_000): Promise<T | null> {
  const end = performance.now() + ms;
  for (;;) {
    const value = await get();
    if (value) {
      return value;
    }
    if (performance.now() > end) {
      return null;
    }
    await sleep(25);
  }
}

/** Monaco: a diagnostic and a completion that only the TypeScript worker can produce. */
async function monacoTest() {
  const t0 = performance.now();
  const monaco = setupMonaco();
  javascriptDefaults.addExtraLib(
    'declare function probeExtrude(depth: number): { probeOnlyMember: string };', 'file:///probe.d.ts');
  const uri = monaco.Uri.parse('file:///model.js');
  const model = monaco.editor.createModel('const a = probeExtrude("x");\na.', 'javascript', uri);
  const host = document.getElementById('editor')!;
  const editor = monaco.editor.create(host, { ...EDITOR_OPTIONS, model });

  const marker = await until(() => monaco.editor.getModelMarkers({ resource: uri }).find((m) => /not assignable to parameter/.test(m.message)));
  const diagnosticMs = Math.round(performance.now() - t0);
  // The editor's own suggest widget, so the editor worker and the UI take part too.
  editor.focus();
  editor.setPosition({ lineNumber: 2, column: 3 });
  editor.trigger('test', 'editor.action.triggerSuggest', {});
  const row = await until(() => [...document.querySelectorAll('.suggest-widget .monaco-list-row')].find((r) => r.textContent?.includes('probeOnlyMember')));
  // And the worker's answer read directly.
  const direct = await Promise.race([
    (async () => (await (await getJavaScriptWorker())(uri)).getCompletionsAtPosition(uri.toString(), model.getOffsetAt({ lineNumber: 2, column: 3 })))(),
    sleep(15_000).then(() => null),
  ]);
  const tokens = await until(() => host.querySelectorAll('.view-line span[class*="mtk"]').length > 3);
  // computeDiff runs in the editor worker, not the TypeScript one.
  const other = monaco.editor.createModel('const b = 1;', 'javascript');
  const diffHost = document.body.appendChild(document.createElement('div'));
  diffHost.style.cssText = 'width:600px;height:100px';
  const diff = monaco.editor.createDiffEditor(diffHost, { automaticLayout: false });
  diff.setModel({ original: other, modified: model });
  const changes = await until(() => diff.getLineChanges()?.length);
  const files = performance.getEntriesByType('resource').map((e) => e.name.split('/').pop()!);
  diff.dispose();
  diffHost.remove();
  return {
    diagnostic: marker?.message ?? null,
    diagnosticMs,
    suggestRow: row?.textContent ?? null,
    directCompletion: (direct as { entries: { name: string }[] } | null)?.entries.map((e) => e.name) ?? null,
    editorWorkerDiff: changes,
    tokenized: Boolean(tokens),
    lazyChunks: files.filter((f) => /^(javascript|tsMode|typescript|html)-.*\.js$/.test(f)),
    violations: [...violations],
  };
}

/** Registers the service worker and waits until it answers for this page. */
async function serviceWorker() {
  await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  await until(() => navigator.serviceWorker.controller, 5000);
  return Boolean(navigator.serviceWorker.controller);
}

const SANDBOX = 'allow-scripts allow-forms';
let nextFrame = 0;

type FrameOptions = { sandbox?: string | null; keep?: boolean; ms?: number; shell?: Record<string, unknown> | null };

/** Loads `url` in a frame as ui/src/workspace/sandboxed-frame.ts does and gathers what its document says. */
function frameTest(url: string, { sandbox = SANDBOX, keep = false, ms = 2500, shell = null }: FrameOptions = {}) {
  return new Promise((done) => {
    const frame = document.createElement('iframe');
    const messages: Record<string, unknown>[] = [];
    let origin: string | null = null;
    let bridge = false;
    let shellReady = 0;
    let loads = 0;
    frame.id = `frame-${nextFrame++}`;
    if (sandbox !== null) {
      frame.setAttribute('sandbox', sandbox);
    }
    frame.setAttribute('referrerpolicy', 'no-referrer');
    const finish = () => {
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
      const find = (type: string) => messages.find((m) => m.type === type);
      const { type: _hello, ...hello } = find('hello') ?? {};
      const { type: _files, ...files } = find('files') ?? {};
      if (!keep) {
        frame.remove();
      }
      const wrote = find('shell-wrote');
      done({ ...(wrote ? { shellWrote: wrote.title } : {}), ran: Boolean(find('hello')), productBridge: bridge, messageOrigin: origin, loads, shellReady: Boolean(shellReady), ...hello, files: find('files') ? files : null });
    };
    const timer = setTimeout(finish, ms);
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) {
        return;
      }
      if (event.data?.channel === 'fluidcad-frame') {
        bridge ||= event.data.type === 'loaded';
        return;
      }
      if (event.data?.type === 'shell-ready') {
        shellReady++;
        frame.contentWindow!.postMessage(shell, '*');
        return;
      }
      messages.push(event.data);
      origin = event.origin;
      if (event.data.type === 'files') {
        // The bridge's own `loaded` follows the document's load event.
        setTimeout(finish, 100);
      }
    };
    window.addEventListener('message', onMessage);
    frame.addEventListener('load', () => loads++);
    frame.src = url;
    document.getElementById('frames')!.appendChild(frame);
  });
}

/** The static shell: a document of the host's, told by the page what to show. No service worker answers it. */
async function shellTest(corp: string, { kind = 'view', keep = false } = {}) {
  const view = '/views/doc=blob';
  const html = await (await fetch(`${view}/doc.html`)).text();
  const image = await (await fetch(`${view}/files/probe.png`)).blob();
  return frameTest(`/shell.html?corp=${corp}&kind=${kind}`, { keep, shell: { html, files: { image } } });
}

type Engine = { worker: Worker; log: any[]; waitFor(match: (m: any) => boolean, ms?: number): Promise<any> };
const engines = new Map<string, Engine>();

function startWorker(name: string, url: string): Engine {
  const worker = new Worker(url, { type: 'module', name });
  const log: any[] = [];
  worker.onmessage = (e) => log.push(e.data);
  worker.onerror = (e) => log.push({ type: 'worker-error', message: e.message ?? 'worker failed to load' });
  const engine = { worker, log, waitFor: (match: (m: any) => boolean, ms = 40_000) => until(() => log.find((m) => match(m) || m.type === 'worker-error'), ms) };
  engines.set(name, engine);
  return engine;
}

/** The viewer's real engine worker renders a real model. */
async function engineTest(name: string, { query = '', model = 'model.fluid.js', ms = 60_000 } = {}) {
  const t0 = performance.now();
  const files = { 'model.fluid.js': await (await fetch(`/${model}`)).text() };
  const engine = startWorker(name, `/engine-probe.js${query}`);
  engine.worker.postMessage({ type: 'load-model', files, entry: 'model.fluid.js', loadId: 1 });
  const answer = await engine.waitFor((m) => m.type === 'scene' || m.type === 'error', ms);
  const probe = await askProbe(name);
  const scene = answer?.outcome;
  let triangles = 0;
  JSON.stringify(scene ?? null, (key, value) => {
    if (key === 'indices' && Array.isArray(value)) {
      triangles += value.length / 3;
      return undefined;
    }
    return value;
  });
  return {
    answer: answer?.type ?? 'timeout', message: answer?.message, compileError: scene?.compileError?.message,
    triangles, renderMs: answer?.ms, totalMs: Math.round(performance.now() - t0),
    ...(answer ? {} : { said: engine.log.map((m) => m.type) }),
    engineReadyMs: engine.log.find((m) => m.type === 'engine-ready')?.ms, pthreads: probe,
  };
}

async function askProbe(name: string) {
  const engine = engines.get(name)!;
  engine.worker.postMessage({ type: '__probe' });
  const count = engine.log.length;
  return until(() => engine.log.slice(count > 0 ? count - 1 : 0).findLast((m) => m.type === '__probe'), 3000);
}

async function kernelStart(name: string, query = '') {
  const engine = startWorker(name, `/kernel-worker.js${query}`);
  return engine.waitFor((m) => m.type === 'ready' || m.type === 'failed');
}

async function kernelMesh(name: string, threads: number) {
  const engine = engines.get(name)!;
  engine.log.length = 0;
  engine.worker.postMessage({ type: 'mesh', threads });
  return engine.waitFor((m) => m.type === 'meshed' || m.type === 'failed');
}

function kernelClosePool(name: string) {
  const engine = engines.get(name)!;
  engine.worker.postMessage({ type: 'close-pool' });
  return engine.waitFor((m) => m.type === 'pool-closed' || m.type === 'failed', 5000);
}

function kernelSpin(name: string) {
  engines.get(name)!.worker.postMessage({ type: 'spin' });
}

function terminate(name: string) {
  engines.get(name)?.worker.terminate();
  engines.delete(name);
}

/** Every pthread worker started with `?locks` holds one Web Lock for life: a live holder is a live worker. */
async function heldLocks() {
  return ((await navigator.locks.query()).held ?? []).filter((l) => l.name?.startsWith('pthread-')).length;
}

/** Terminates a kernel in the middle of one long call, on one thread or eight: how long does the call go on? */
async function cancelLongCall() {
  const answers: Record<string, string> = {};
  for (const threads of [1, 8]) {
    const name = `long-${threads}`;
    await kernelStart(name, '?locks');
    engines.get(name)!.worker.postMessage({ type: 'long', threads });
    await sleep(900);
    const running = async () => ((await navigator.locks.query()).held ?? []).some((lock) => lock.name === 'kernel-in-a-long-call');
    if (!await running()) {
      answers[`${threads} threads`] = 'the call was not running';
      continue;
    }
    const t0 = performance.now();
    terminate(name);
    const ended = await until(async () => !(await running()), 6000);
    answers[`${threads} threads`] = ended ? `ends in ${Math.round(performance.now() - t0)} ms` : 'still running after 6 s';
    if (!ended) {
      break;
    }
  }
  return answers;
}

/** How many pthread workers are in their event loop, not blocked inside the kernel. */
async function idlePthreads() {
  const channel = new BroadcastChannel('pthread-ping');
  let idle = 0;
  channel.onmessage = ({ data }) => { idle += data === 'idle' ? 1 : 0; };
  channel.postMessage('ping');
  await sleep(400);
  channel.close();
  return idle;
}

/** Whether a mesh on every thread of the pool finishes, by pool size, with and without shared-memory.js's patch. */
async function poolSizes() {
  const answers: Record<string, unknown> = {};
  for (const query of ['', '&unpatched']) {
    for (const pool of [1, 2, 4, 8]) {
      const name = `pool-${pool}${query}`;
      const start = await kernelStart(name, `?pool=${pool}${query}`);
      const engine = engines.get(name)!;
      engine.worker.postMessage({ type: 'mesh', threads: pool });
      const mesh = await engine.waitFor((m) => m.type === 'meshed' || m.type === 'failed', 2500);
      answers[`${query ? 'unpatched' : 'patched'}, ${pool} threads`] = start?.type !== 'ready' ? start : mesh ? `${mesh.ms ?? mesh.message} ms` : 'hangs';
      if (mesh) {
        // Or the threads outlive the worker, and too many of them leave no memory for the next kernel.
        await kernelClosePool(name);
        await sleep(100);
      }
      terminate(name);
    }
  }
  return answers;
}

/** What a page keeps of a window it opened. */
async function popupTest(url: string) {
  const popup = window.open(url, '_blank');
  if (!popup) {
    return { opened: false };
  }
  const heard = new Promise<boolean>((done) => {
    const listener = (e: MessageEvent) => e.data === 'popup-hello' && (window.removeEventListener('message', listener), done(true));
    window.addEventListener('message', listener);
    setTimeout(() => done(false), 1200);
  });
  const message = await heard;
  return { opened: true, handleLooksClosed: popup.closed, messageFromPopup: message };
}

/** Whether a cross-origin picture loads into this page. */
function imageLoads(url: string, crossOrigin: string | null = null) {
  return new Promise((done) => {
    const image = new Image();
    image.crossOrigin = crossOrigin;
    image.onload = () => done(true);
    image.onerror = () => done(false);
    image.src = url;
  });
}

/** A framed document that sends itself to an ordinary page of this origin: does the page land with this origin's rights? */
function escapeTest(sandbox: string | null) {
  return new Promise((done) => {
    const frame = document.createElement('iframe');
    const finish = (value: unknown) => {
      window.removeEventListener('message', onMessage);
      frame.remove();
      done(value);
    };
    const onMessage = (e: MessageEvent) => e.source === frame.contentWindow && e.data?.type === 'escaped' && finish(e.data);
    window.addEventListener('message', onMessage);
    setTimeout(finish, 3000, 'the page did not load');
    if (sandbox !== null) {
      frame.setAttribute('sandbox', sandbox);
    }
    frame.src = '/views/coep=require-corp~corp=cross-origin~doc=escape/doc.html';
    document.getElementById('frames')!.appendChild(frame);
  });
}

/** Which headers and which frame attribute a view needs, and who answers its files. `cdn`: another site's script base. */
async function frameMatrix(cdn: string | null, isolation: 'coep' | 'dip' = 'coep') {
  const documents: Record<string, string> = {};
  const files: Record<string, string> = {};
  const jobs: Promise<unknown>[] = [];
  const view = (config: string, sandbox: string | null) => frameTest(`/views/${config}/doc.html`, { sandbox, ms: 3500 }) as Promise<any>;
  for (const [attribute, sandbox] of [['product attribute', SANDBOX], ['attribute + allow-same-origin', `${SANDBOX} allow-same-origin`], ['no attribute', null]] as const) {
    for (const coep of ['none', 'require-corp']) {
      for (const corp of ['none', 'same-origin', 'cross-origin']) {
        jobs.push(view(`coep=${coep}~corp=${corp}~sub=cross-origin~doc=files`, sandbox).then((answer) => {
          documents[`${attribute} | COEP ${coep} | CORP ${corp}`] = answer.ran ? answer.answeredBy : 'blocked';
        }));
      }
    }
    for (const sub of ['none', 'same-origin', 'cross-origin']) {
      jobs.push(view(`coep=require-corp~corp=cross-origin~sub=${sub}~doc=files`, sandbox).then((answer) => {
        files[`${attribute} | files' CORP ${sub}`] = answer.files ? `script: ${answer.files.script}, image: ${answer.files.image}, style: ${answer.files.style}` : 'no document';
      }));
    }
  }
  await Promise.all(jobs);
  const sorted = (of: Record<string, string>) => Object.fromEntries(Object.entries(of).sort());
  return {
    documents: sorted(documents),
    files: sorted(files),
    shell: { 'CORP same-origin': await shellTest('same-origin'), 'CORP cross-origin': await shellTest('cross-origin') },
    printShell: await shellTest('cross-origin', { kind: 'print' }),
    ...(cdn ? { networkPage: await view(`coep=${isolation === 'coep' ? 'require-corp' : 'none'}~corp=cross-origin~doc=inline~cdn=${encodeURIComponent(cdn)}`, SANDBOX) } : {}),
    selfNavigation: { 'product attribute': await escapeTest(SANDBOX), 'attribute + allow-same-origin': await escapeTest(`${SANDBOX} allow-same-origin`) },
  };
}

/** Whether a message reaches a nested worker while its parent blocks: what starting a pthread rests on. */
function nestedTest() {
  return new Promise((done) => {
    const worker = new Worker('/nested-parent.js', { type: 'module' });
    const finish = (value: unknown) => (worker.terminate(), done(value));
    worker.onmessage = (e) => finish(e.data);
    worker.onerror = (e) => finish(e.message);
    setTimeout(finish, 12_000, 'no answer');
  });
}

/** Whether terminate() ends a worker that is blocked for good, and whether waking it afterwards does. */
async function blockedWorkers() {
  const answers: Record<string, string> = {};
  await Promise.all((['js', 'slices', 'wasm', 'wasmLoop', 'wasmSlices', 'wasmBusy'] as const).flatMap((how) => [false, true].map(async (nested) => {
    const memory = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
    const name = `blocked-${how}-${nested}`;
    const alive = async () => ((await navigator.locks.query()).held ?? []).some((lock) => lock.name === name);
    const gone = async (ms: number) => Boolean(await until(async () => !(await alive()), ms));
    const worker = new Worker('/blocked-worker.js', { type: 'module' });
    const blocking = new Promise((done) => { worker.onmessage = done; });
    worker.postMessage({ how, nested, memory, name });
    await blocking;
    await sleep(300);
    const t0 = performance.now();
    worker.terminate();
    let answer = 'survives terminate and a later notify';
    if (await gone(3500)) {
      answer = `ends in ${Math.round(performance.now() - t0)} ms`;
    } else {
      Atomics.notify(new Int32Array(memory.buffer), 0);
      if (await gone(1500)) {
        answer = 'survives terminate, ends once notified';
      }
      const cell = new Int32Array(memory.buffer);
      Atomics.store(cell, 0, 1);
      Atomics.notify(cell, 0);
      if (answer.includes('later') && await gone(1500)) {
        answer = 'survives terminate and a notify, ends when its code returns';
      }
    }
    answers[`${nested ? 'nested, ' : ''}${{ js: 'Atomics.wait', slices: 'Atomics.wait in 100 ms slices', wasm: 'wasm wait', wasmLoop: 'wasm wait in a loop', wasmSlices: 'wasm wait in 100 ms slices', wasmBusy: 'wasm computing' }[how]}`] = answer;
  })));
  return answers;
}

(window as any).proto = {
  environment: () => ({ isolated: crossOriginIsolated, sharedArrayBuffer: typeof SharedArrayBuffer, cpus: navigator.hardwareConcurrency, dip: (document as any).documentIsolationPolicy }),
  monacoTest, serviceWorker, frameTest, shellTest, frameMatrix, nestedTest, blockedWorkers, cancelLongCall, engineTest, askProbe, kernelStart, kernelMesh, kernelSpin, terminate, heldLocks, idlePthreads, kernelClosePool, poolSizes, popupTest, imageLoads, escapeTest, violations,
};

/**
 * `/#auto=<what>`: the page tests itself and posts the answers, for a browser
 * no driver is attached to. The server's reply says which page is next.
 */
const [, auto, cdnBase] = /^#auto=(\w+),?(.*)$/.exec(location.hash) ?? [];
if (auto) {
  const answers: Record<string, unknown> = { userAgent: navigator.userAgent, environment: (window as any).proto.environment() };
  const report = async () => (await fetch('/report', { method: 'POST', body: JSON.stringify(answers) })).json();
  // The server counts this browser's worker threads at some of the reports.
  const say = (label: string) => {
    answers.at = label;
    return report();
  };
  const attempt = async (name: string, run: () => Promise<unknown>) => {
    // Before the step as well, so a page that hangs or crashes says where.
    answers.at = name;
    await report();
    try {
      answers[name] = await run();
    } catch (error) {
      answers[name] = String(error);
    }
  };
  if (auto === 'all') {
    await attempt('serviceWorker', () => Promise.race([serviceWorker(), sleep(6000).then(() => 'never ready')]));
    await attempt('nestedWorkers', nestedTest);
    await attempt('blockedWorkers', blockedWorkers);
    await attempt('together', async () => {
      const [monaco, shellFrame, engine] = await Promise.all([monacoTest(), shellTest('cross-origin', { keep: true }), engineTest('engine', { ms: 30_000 })]);
      return { monaco, shellFrame, engine };
    });
    terminate('engine');
    await attempt('frames', () => frameMatrix(cdnBase || null));
    await attempt('mesh', async () => ({
      start: await kernelStart('kernel', '?locks'), one: await kernelMesh('kernel', 1), eight: await kernelMesh('kernel', 8), pthreads: await askProbe('kernel'),
    }));
    const end = async (state: 'idle' | 'used' | 'closed' | 'busy') => {
      if (!engines.has('kernel')) {
        await kernelStart('kernel', '?locks');
      }
      if (state !== 'idle') {
        await kernelMesh('kernel', 8);
      }
      if (state === 'busy') {
        kernelSpin('kernel');
        await sleep(500);
      }
      await say(`${state}: before terminate`);
      let closed: string | undefined;
      if (state === 'closed') {
        // Ask the kernel to end its pool's threads first, which needs it to be listening.
        closed = (await kernelClosePool('kernel'))?.type ?? 'no answer';
        await sleep(300);
      }
      const idle = await idlePthreads();
      const before = await heldLocks();
      const t0 = performance.now();
      terminate('kernel');
      const ended = await until(async () => (await heldLocks()) === leaked, 4500);
      const ms = Math.round(performance.now() - t0);
      await say(`${state}: ${ended ? 'all ended' : '4.5 s after terminate'}`);
      const answer = { closed, live: before - leaked, idle, ...(ended ? { allEndedMs: ms } : { stillLiveAfter4500ms: await heldLocks() - leaked }) };
      leaked = await heldLocks();
      return answer;
    };
    let leaked = 0;
    await kernelClosePool('kernel');
    terminate('kernel');
    await until(async () => (await heldLocks()) === 0, 4500);
    leaked = await heldLocks();
    for (const state of ['idle', 'used', 'closed', 'busy'] as const) {
      await attempt(`terminate ${state}`, () => end(state));
    }
    await attempt('cancelLongCall', cancelLongCall);
    if (leaked > 0) {
      await attempt('restartsUntilTheKernelFailsToStart', async () => {
        for (let restarts = 1; restarts <= 10; restarts++) {
          const start = await kernelStart('again', '?locks');
          const mesh = start?.type === 'ready' ? await kernelMesh('again', 8) : start;
          terminate('again');
          if (mesh?.type !== 'meshed') {
            return { restarts, threadsLeaked: await heldLocks(), message: mesh?.message ?? 'no answer' };
          }
        }
        return 'ten restarts worked';
      });
    }
    // The next page of the chain is this same origin again: does a worker stuck in wasm outlive this one?
    await attempt('leftComputing', async () => {
      const worker = new Worker('/blocked-worker.js', { type: 'module' });
      const started = new Promise((done) => { worker.onmessage = done; });
      worker.postMessage({ how: 'wasmBusy', nested: false, memory: new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }), name: 'pthread-hung' });
      await started;
      await sleep(200);
      worker.terminate();
      return 'started and terminated';
    });
  } else if (auto === 'leftover') {
    await attempt('locksOfThePageBefore', async () => {
      const at = async () => ((await navigator.locks.query()).held ?? []).map((lock) => lock.name).filter((name) => name?.startsWith('pthread-'));
      await sleep(1000);
      await say('1 s after reload');
      await sleep(2500);
      await say('3.5 s after reload');
      const held = await at();
      return { live: held.length, stuckOneStillThere: held.includes('pthread-hung') };
    });
  } else if (auto === 'pools') {
    await attempt('meshByPoolSize', poolSizes);
  } else if (auto === 'policy') {
    await attempt('monaco', async () => { const m = await monacoTest(); return Boolean(m.diagnostic && m.suggestRow); });
    await attempt('engine', () => engineTest('engine', { model: 'small.fluid.js', ms: 8000 }));
  }
  answers.violations = violations;
  answers.at = 'done';
  const { next } = await report();
  if (next) {
    location.href = next;
  }
}
