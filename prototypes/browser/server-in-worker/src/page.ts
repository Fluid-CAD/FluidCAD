// The page's side: `fetch` answered by the worker, the server's messages in
// order, and the two things the server asks of a page: a screenshot and an
// editor that applies its edits.
export type Wire = { type: string; [key: string]: any };

export class EngineConnection {
  private readonly worker: Worker;
  private readonly channel = new MessageChannel();
  private readonly waiting = new Map<number, { resolve(r: Response): void; reject(e: unknown): void }>();
  private nextId = 0;
  readonly messages: Wire[] = [];
  onMessage: (message: Wire) => void = () => {};
  private readonly started = Promise.withResolvers<any>();
  /** Renders that never yield to waiting calls (see fake-scene-host.ts). */
  eager = false;
  private fsCalls = Promise.withResolvers<any>();

  constructor(script = './worker.js') {
    this.worker = new Worker(new URL(script, import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data }) => {
      if (data.type === 'started') { this.started.resolve(data); }
      else if (data.type === 'failed') { this.started.reject(new Error(`${data.message}\n${data.stack}`)); console.error(data.message, data.stack); }
      else if (data.type === 'fs-calls') { this.fsCalls.resolve(data); this.fsCalls = Promise.withResolvers(); }
    };
    this.worker.onerror = (event) => this.started.reject(new Error(`worker: ${event.message} ${event.filename}:${event.lineno}`));
    this.channel.port1.onmessage = ({ data }) => {
      if (typeof data !== 'string') {
        this.waiting.get(data.id)?.resolve(new Response(data.status === 204 ? null : data.body, { status: data.status, headers: data.headers }));
        this.waiting.delete(data.id);
        return;
      }
      const message = JSON.parse(data);
      this.messages.push(message);
      this.onMessage(message);
    };
  }

  start(): Promise<any> {
    this.worker.postMessage({ type: 'start', port: this.channel.port2 }, [this.channel.port2]);
    return this.started.promise;
  }

  /** What `api.ts` would call instead of `fetch`: same arguments, same Response. */
  fetch = (url: string, init: RequestInit = {}): Promise<Response> => new Promise((resolve, reject) => {
    const id = ++this.nextId;
    init.signal?.addEventListener('abort', () => {
      this.waiting.delete(id);
      this.worker.postMessage({ type: 'abort', id });
      reject(init.signal!.reason);
    });
    this.waiting.set(id, { resolve, reject });
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    this.worker.postMessage({ type: 'call', id, eager: this.eager, call: { method: init.method ?? 'GET', url: url.replace(/^\/?/, '/'), headers, body: init.body ?? null } });
  });

  /** What the page's socket would `send`. */
  send(message: Wire): void { this.channel.port1.postMessage(JSON.stringify(message)); }
  readFsCalls(type = 'fs-calls'): Promise<any> { const { promise } = this.fsCalls; this.worker.postMessage({ type }); return promise; }
}

const MODEL = '/projects/demo/bracket.part.js';
const post = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** Everything the prototype has to show, run once; the harness reads the result. */
export async function scenario() {
  const engine = new EngineConnection();
  const started = await engine.start();
  const json = async (url: string, init?: RequestInit) => {
    const at = performance.now();
    const response = await engine.fetch(url, init);
    return { status: response.status, body: await response.json(), ms: Math.round((performance.now() - at) * 10) / 10 };
  };
  let buffer = await (await fetch('./model.txt')).text();
  const rendered: Promise<any>[] = [];

  // The page as an editor host: what ui/src/editor/host/editor-host.ts does.
  engine.onMessage = async (message) => {
    if (message.type === 'host-message' && message.message.type === 'apply-feature-edit') {
      const result = await json('/api/code/apply-feature', post({ code: buffer, spec: message.message.spec }));
      buffer = result.body.newCode;
      rendered.push(json('/api/render', post({ filePath: MODEL, code: buffer })));
    }
    // The reverse request: the engine asks for a picture, the page draws one.
    if (message.type === 'take-screenshot') {
      const canvas = new OffscreenCanvas(64, 48);
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#c60';
      context.fillRect(8, 8, 48, 32);
      const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
      engine.send({ type: 'screenshot-result', requestId: message.requestId, success: true, data: btoa(String.fromCharCode(...bytes)) });
    }
  };
  engine.send({ type: 'ui-hello', sceneAcks: false });
  engine.send({ type: 'editor-hello', capabilities: { undoRedo: false } });

  // 1. A render.
  const first = await json('/api/render', post({ filePath: MODEL, code: buffer }));
  const scene = engine.messages.findLast((m) => m.type === 'scene-rendered')!;
  const shapes = (m: Wire) => m.result.flatMap((row: any) => (row.sceneShapes ?? []).map((s: any) => ({ id: s.shapeId, row: row.name ?? row.type, line: row.sourceLocation?.line, column: row.sourceLocation?.column, meshes: s.meshes?.length })));
  const again = await json('/api/render', post({ filePath: MODEL, code: buffer }));
  const summary = await json('/api/scene/summary');
  const renderFs = await engine.readFsCalls();

  // 2. A code transform: text in, text out.
  const transform = await json('/api/code/set-feature-name', post({ code: buffer, sourceLine: 9, name: 'Base' }));

  // 3. An apply-feature edit: route → host message → transform → render.
  const solid = shapes(scene).findLast((s: any) => s.id !== undefined && s.meshes > 0);
  const edges = await json('/api/apply-feature', post({ feature: 'fillet', value: 2, entities: [{ shapeId: solid.id, sub: { type: 'edge', index: 0 } }] }));
  const afterEdit = await Promise.all(rendered);

  // 4. Binary replies, one of them behind a reverse request.
  const stl = await engine.fetch('/api/export', post({ format: 'stl', shapeIds: 'all' }));
  const step = await engine.fetch('/api/export', post({ format: 'step', shapeIds: 'all' }));
  const png = await engine.fetch('/api/screenshot', post({}));
  const head = async (r: Response) => { const b = new Uint8Array(await r.arrayBuffer()); return { status: r.status, type: r.headers.get('content-type'), disposition: r.headers.get('content-disposition'), bytes: b.length, head: new TextDecoder('latin1').decode(b.slice(0, 16)) }; };

  // 5. Refusals and order.
  const bad = await json('/api/render', post({ filePath: MODEL }));
  const missing = await engine.fetch('/api/nothing-here');
  const broken = await json('/api/render', post({ filePath: MODEL, code: buffer.replace('extrude(10)', 'extrude(10).nope()') }));
  // Ten edits at once: the superseded ones say so, and the versions the page hears never go back.
  const tenRenders = () => Promise.all(Array.from({ length: 10 }, (_, i) => json('/api/render', post({ filePath: MODEL, code: buffer.replace('extrude(10)', `extrude(${11 + i})`) }))));
  engine.eager = true;
  const burstEager = await tenRenders();
  engine.eager = false;
  await json('/api/render', post({ filePath: MODEL, code: buffer }));
  const burst = await tenRenders();
  const versions = engine.messages.filter((m) => m.type === 'render-version' && m.state === 'start').map((m) => m.version);
  const small: number[] = [];
  for (let i = 0; i < 200; i++) {
    const at = performance.now();
    await engine.fetch('/api/scene/summary').then((r) => r.json());
    small.push(performance.now() - at);
  }
  return {
    started, first, again: again.ms, summaryRows: summary.body.objects?.length, renderFs: renderFs.calls, files: renderFs.files,
    rows: shapes(scene), transform: { status: transform.status, statement: transform.body.newCode?.split('\n')[8], error: transform.body.error, ms: transform.ms },
    apply: edges, buffer, afterEdit: afterEdit.map((r) => ({ state: r.body.state, ms: r.ms, objectErrors: r.body.objectErrors })),
    stl: await head(stl), step: await head(step), png: await head(png),
    bad, missing: missing.status, broken: { state: broken.body.state, error: broken.body.compileError },
    burstEager: burstEager.map((r) => r.body.state), burst: burst.map((r) => r.body.state), versionsInOrder: versions.every((v, i) => i === 0 || v > versions[i - 1]),
    messageTypes: engine.messages.map((m) => m.type), callMedianMs: Math.round(small.sort((a, b) => a - b)[100] * 100) / 100,
  };
}

/** The whole server (`full-worker.ts`): every GET route that takes no parameter, and a few that write. */
export async function fullScenario(getRoutes: string[]) {
  const engine = new EngineConnection('./full-worker.js');
  const ready = new Promise<Wire>((resolve) => { engine.onMessage = (m) => { if (m.type === 'init-complete') { resolve(m); } }; });
  const started = await engine.start();
  const init = await ready;
  const call = async (method: string, url: string, body?: unknown) => {
    const response = await engine.fetch(url, body === undefined ? { method } : { ...post(body), method });
    const text = await response.text();
    return { route: `${method} ${url}`, status: response.status, bytes: text.length, ...(response.status >= 400 ? { answer: text.slice(0, 200) } : {}) };
  };
  const code = await (await fetch('./model.txt')).text();
  const results = [await call('POST', '/api/render', { filePath: MODEL, code })];
  for (const route of getRoutes) { results.push(await call('GET', `/api${route}`)); }
  results.push(await call('POST', '/api/lint-fluid-js', { code }));
  results.push(await call('POST', '/api/files/write', { path: `${MODEL}`, content: `${code}\n// saved\n` }));
  results.push(await call('POST', '/api/export', { format: 'stl', shapeIds: 'all' }));
  const fs = await engine.readFsCalls();
  return { started, init, results, files: fs.files, fsCalls: fs.calls };
}

/** Which file reads and hashes each interaction makes, by call site (trace-hot.mjs). */
export async function traceScenario() {
  const engine = new EngineConnection('./full-worker.js');
  const ready = new Promise<void>((resolve) => { engine.onMessage = (m) => { if (m.type === 'init-complete') { resolve(); } }; });
  await engine.start();
  await ready;
  const failed: string[] = [];
  const call = async (url: string, body?: unknown) => {
    const response = await engine.fetch(url, body === undefined ? {} : post(body));
    const text = await response.text();
    if (!response.ok || /^\{"success":false/.test(text)) { failed.push(`${url} ${response.status} ${text.slice(0, 300)}`); }
    return JSON.parse(text);
  };
  let code = await (await fetch('./model.txt')).text();
  await call('/api/render', { filePath: MODEL, code });
  const phases: Record<string, any[]> = {};
  const phase = async (name: string, run: () => Promise<unknown>) => {
    await engine.readFsCalls('trace');
    await run();
    phases[name] = (await engine.readFsCalls('trace')).trace;
  };
  await phase('render', () => call('/api/render', { filePath: MODEL, code: code.replace('extrude(10)', 'extrude(12)') }));
  await phase('sameCode', () => call('/api/render', { filePath: MODEL, code: code.replace('extrude(10)', 'extrude(12)') }));
  await call('/api/render', { filePath: MODEL, code });
  const scene = engine.messages.findLast((m) => m.type === 'scene-rendered')!;
  const shapeId = scene.result.flatMap((row: any) => row.sceneShapes ?? []).findLast((s: any) => s.meshes?.length > 0).shapeId;
  let edited: Promise<unknown> = Promise.resolve();
  engine.onMessage = (message) => {
    if (message.type === 'host-message' && message.message.type === 'apply-feature-edit') {
      edited = call('/api/code/apply-feature', { code, spec: message.message.spec }).then((r) => { code = r.newCode; });
    }
  };
  engine.send({ type: 'editor-hello', capabilities: { undoRedo: false } });
  const entities = [{ shapeId, sub: { type: 'edge', index: 0 } }];
  await phase('ghost', () => call('/api/feature-ghost', { feature: 'fillet', value: 2, edges: [{ shapeId, index: 0, kind: 'edge' }] }));
  await phase('dialogPreview', () => call('/api/apply-feature', { feature: 'fillet', value: 2, entities, preview: true }));
  await phase('applyFeature', async () => { await call('/api/apply-feature', { feature: 'fillet', value: 2, entities }); await edited; });
  await phase('codeTransform', () => call('/api/code/set-feature-name', { code, sourceLine: 9, name: 'Base' }));
  await phase('hover', () => call('/api/scene/summary'));
  await phase('fileTree', () => call('/api/files/tree'));
  await phase('save', () => call('/api/files/write', { path: MODEL, content: code }));
  return { phases, failed };
}
Object.assign(globalThis, { traceScenario, scenario, fullScenario });
