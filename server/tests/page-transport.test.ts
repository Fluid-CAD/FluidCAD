import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportShapes, fetchMeshes } from '../../ui/src/api.ts';
import { PortEngineTransport } from '../../ui/src/engine-transport/port-engine-transport.ts';
import { engineTransport, setEngineTransport, type EngineTransport } from '../../ui/src/engine-transport/engine-transport.ts';
import { FluidCadServer } from '../src/fluidcad-server/index.ts';
import { dispatch } from '../src/http/dispatch.ts';
import { Router } from '../src/http/router.ts';
import { MessagePortConnections } from '../src/message-port-connections.ts';
import { createExportRouter } from '../src/routes/export.ts';
import { createFilesRouter } from '../src/routes/files.ts';
import { MeshesRoute } from '../src/routes/meshes.ts';
import { createRenderRouter } from '../src/routes/render.ts';
import { createSceneRouter } from '../src/routes/scene.ts';
import { createScreenshotRouter } from '../src/routes/screenshot.ts';
import { createServerCore, type ServerCore } from '../src/server-core.ts';
import { projectHost, type ProjectSceneHost } from './fixtures/project-host.ts';

// A page and an engine with a message port between them and no server: the
// page's end as `ui/src` has it, over the server's own routers, core and a
// real engine. The page's requests must be answered as `fetch` answers them.

const ROD = (size: number) => `import { circle, extrude, part, sketch } from 'fluidcad/core';
export const rod = part('rod', () => {
  sketch('xy', () => { circle([0, 0], ${size}); });
  extrude(${size});
});
`;

let project: string;
let host: ProjectSceneHost;
let engine: FluidCadServer;
let core: ServerCore;
let connections: MessagePortConnections;
/** Answers a request that waits for the test, and whether its caller left. */
let waiting: { answer(): void; closed: boolean }[];
const pages: PortEngineTransport[] = [];
const http: EngineTransport = engineTransport();

const modelPath = () => `${project}/rod.part.js`;
const quiet = () => (['log', 'table', 'warn'] as const).forEach((name) => vi.spyOn(console, name).mockImplementation(() => {}));

/** A page: its end of the port, and what its message stream said. */
function connect(accept: (port: MessagePort) => void = (port) => connections.accept(port)) {
  const { port1, port2 } = new MessageChannel();
  accept(port2 as unknown as MessagePort);
  const transport = new PortEngineTransport(port1 as unknown as MessagePort);
  pages.push(transport);
  return transport;
}

function listen(transport: PortEngineTransport) {
  const stream = transport.openStream();
  const messages: any[] = [];
  const events: string[] = [];
  stream.addEventListener('open', () => events.push('open'));
  stream.addEventListener('close', () => events.push('close'));
  stream.addEventListener('message', (event) => messages.push(JSON.parse(event.data)));
  return { stream, messages, events, types: () => messages.map(({ type }) => type) };
}

const post = (transport: EngineTransport, url: string, body: unknown, init: RequestInit = {}) => (
  transport.fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), ...init })
);

beforeAll(async () => {
  quiet();
  project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-page-transport-'))).replace(/\\/g, '/');
  fs.copyFileSync(path.resolve(__dirname, 'fixtures/generated-project/init.js'), `${project}/init.js`);
  fs.writeFileSync(modelPath(), ROD(10));
  host = projectHost();
  engine = new FluidCadServer(host);
  await engine.init(project);
});

afterAll(async () => {
  await host.close();
  fs.rmSync(project, { recursive: true, force: true });
});

beforeEach(() => {
  quiet();
  waiting = [];
  const app = new Router();
  connections = new MessagePortConnections({ answer: (call) => dispatch(app, call) });
  core = createServerCore(connections, { meshRefs: true });
  let version = 0;
  app.use('/api', createFilesRouter({ projectPath: project, openFile: async () => {} }));
  app.use('/api', createSceneRouter(engine));
  app.use('/api', createExportRouter(engine, project));
  app.use('/api', MeshesRoute.router(core.meshes));
  app.use('/api', createScreenshotRouter((options) => core.requestScreenshot(options)));
  app.use('/api', createRenderRouter(async (file, code) => {
    const data = (await engine.updateLiveCode(file, code))!;
    core.broadcastToUI({ type: 'scene-rendered', result: data.result, absPath: data.absPath, sceneKind: data.sceneKind, rollbackStop: data.rollbackStop } as any);
    return { state: 'rendered', version: ++version, absPath: file, durationMs: 1 };
  }));
  app.get('/api/wait', (_req, res) => {
    const entry = { answer: () => void res.json({ waited: true }), closed: false };
    waiting.push(entry);
    res.on('close', () => {
      entry.closed = !res.writableFinished;
    });
  });
  app.get('/api/pushes', (_req, res) => {
    core.broadcastToUI({ type: 'processing-file' });
    res.json({ pushed: true });
  });
  app.get('/api/breaks', () => {
    throw new Error('it broke');
  });
});

afterEach(() => {
  setEngineTransport(http);
  pages.splice(0).forEach((page) => page.close());
  vi.restoreAllMocks();
});

describe('a page whose engine is at the other end of a port', () => {
  it('renders, is sent the scene before the answer, and exports what it sees', async () => {
    const page = connect();
    const { messages, types } = listen(page);
    const outcome = await post(page, 'api/render', { filePath: modelPath(), code: ROD(20) });
    expect(await outcome.json()).toMatchObject({ state: 'rendered' });
    expect(types()).toEqual(['scene-rendered']);
    expect(messages[0].result.filter((row: any) => row.hasError)).toEqual([]);

    const summary = await (await page.fetch('api/scene/summary')).json();
    expect(summary.file).toBe(modelPath());
    setEngineTransport(page);
    const { blob } = await exportShapes({ format: 'step', shapeIds: 'all' });
    expect(blob.type).toBe('application/step');
    expect(await blob.text()).toMatch(/^ISO-10303-21;/);
    expect(await fetchMeshes(['no-such-mesh'])).toEqual({ meshes: {}, missing: ['no-such-mesh'] });
  }, 60_000);

  it('gets a `Response` that is no different: status, headers, JSON, bytes', async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 255]);
    fs.writeFileSync(`${project}/a picture.png`, bytes);
    const page = connect();
    const picture = await page.fetch('api/files/raw?path=a%20picture.png&v=2');
    expect(picture).toBeInstanceOf(Response);
    expect(picture.headers.get('Content-Type')).toBe('image/png');
    expect((await picture.clone().blob()).type).toBe('image/png');
    expect(new Uint8Array(await picture.arrayBuffer())).toEqual(bytes);

    const missing = await page.fetch('api/files/raw?path=none.png');
    expect([missing.status, missing.ok, await missing.json()]).toEqual([404, false, { error: 'File not found.' }]);
    const nowhere = await page.fetch('/api/nowhere', { method: 'DELETE' });
    expect([nowhere.status, await nowhere.json()]).toEqual([404, { error: 'Cannot DELETE /api/nowhere' }]);
    expect(await (await page.fetch('api/files/tree', { method: 'HEAD' })).text()).toBe('');
  });

  it('is answered an error where a handler throws or the body is no JSON, and goes on', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const page = connect();
    const broke = await page.fetch('api/breaks');
    expect([broke.status, await broke.json()]).toEqual([500, { error: 'it broke' }]);
    expect((await post(page, 'api/render', null, { body: '{ not json' })).status).toBe(400);
    expect((await page.fetch('api/files/tree')).ok).toBe(true);
  });

  it('carries large bodies both ways', async () => {
    const page = connect();
    const text = `// ${'fluidcad '.repeat(700_000)}`;
    const written = await post(page, 'api/files/write', { path: 'large.js', content: text });
    expect(written.status).toBe(200);
    expect(fs.statSync(`${project}/large.js`).size).toBe(text.length);
    expect((await (await page.fetch('api/files/read?path=large.js')).json()).content).toBe(text);

    const bytes = new Uint8Array(30 * 1024 * 1024).fill(5);
    fs.writeFileSync(`${project}/large.png`, bytes);
    const read = new Uint8Array(await (await page.fetch('api/files/raw?path=large.png')).arrayBuffer());
    expect(read.length).toBe(bytes.length);
    expect(Buffer.compare(read, bytes)).toBe(0);
  });

  it('sends a body as bytes, and keeps them', async () => {
    const page = connect();
    const body = new TextEncoder().encode(JSON.stringify({ keys: [] }));
    const answered = await post(page, 'api/meshes', null, { body });
    expect(await answered.json()).toEqual({ meshes: {}, missing: [] });
    expect(body.byteLength).toBeGreaterThan(0);
    await expect(page.fetch('api/meshes', { method: 'POST', body: new FormData() })).rejects.toThrow(TypeError);
  });

  it('reads every reply after what was pushed before it', async () => {
    const page = connect();
    const { messages } = listen(page);
    const seen = await Promise.all(Array.from({ length: 50 }, async () => {
      await page.fetch('api/pushes');
      return messages.length;
    }));
    expect(messages).toHaveLength(50);
    seen.forEach((count, i) => expect(count).toBeGreaterThanOrEqual(i + 1));
  });

  it('gives a request up as `fetch` does, and the handler learns of it', async () => {
    const page = connect();
    const abort = new AbortController();
    const given = page.fetch('api/wait', { signal: abort.signal });
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    abort.abort();
    await expect(given).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(waiting[0].closed).toBe(true));
    waiting[0].answer();

    await expect(page.fetch('api/wait', { signal: abort.signal })).rejects.toMatchObject({ name: 'AbortError' });
    const late = page.fetch('api/wait', { signal: AbortSignal.timeout(20) });
    await expect(late).rejects.toMatchObject({ name: 'TimeoutError' });
    // A signal that aborts after the answer changes nothing.
    const later = new AbortController();
    const answered = await page.fetch('api/files/tree', { signal: later.signal });
    later.abort();
    expect((await answered.json()).projectPath).toBe(project);
    expect(waiting).toHaveLength(2);
  });

  it('asks the engine of nothing but its routes', async () => {
    const page = connect();
    await expect(page.fetch('https://hub.example/api/files/tree')).rejects.toThrow(TypeError);
    // `..` ends at the root, as in an address.
    expect((await page.fetch('../../api/files/tree')).ok).toBe(true);
  });
});

describe('two pages of one engine', () => {
  it('are told the same, and answered each its own', async () => {
    const [first, second] = [connect(), connect()];
    const [one, two] = [listen(first), listen(second)];
    const [tree, missing] = await Promise.all([first.fetch('api/files/tree'), second.fetch('api/files/raw?path=none')]);
    expect([tree.status, missing.status]).toEqual([200, 404]);
    core.broadcastToUI({ type: 'processing-file' });
    await vi.waitFor(() => expect(two.types()).toEqual(['processing-file']));
    expect(one.types()).toEqual(['processing-file']);
  });

  it('one of them draws the picture the other asked for', async () => {
    const [asking, showing] = [connect(), connect()];
    core.broadcastToUI({ type: 'scene-rendered', result: [], absPath: modelPath(), sceneKind: 'part', rollbackStop: -1 } as any);
    const { stream } = listen(showing);
    stream.addEventListener('open', () => {
      stream.send(JSON.stringify({ type: 'ui-hello', sceneAcks: true }));
    });
    const png = new Uint8Array(1000).fill(1);
    stream.addEventListener('message', (event) => {
      const { type, sceneVersion, requestId } = JSON.parse(event.data);
      if (type === 'scene-rendered') {
        stream.send(JSON.stringify({ type: 'scene-applied', version: sceneVersion }));
      } else if (type === 'take-screenshot') {
        stream.send(JSON.stringify({ type: 'screenshot-result', requestId, success: true, data: Buffer.from(png).toString('base64') }));
      }
    });
    await vi.waitFor(() => expect(core.isLatestSceneApplied()).toBe(true));
    const shot = await post(asking, 'api/screenshot', {});
    expect(shot.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await shot.arrayBuffer())).toEqual(png);
  });
});

describe('a page that goes away', () => {
  it('is forgotten, and what it asked for is given up; the other goes on', async () => {
    const [leaving, staying] = [connect(), connect()];
    const [gone, kept] = [listen(leaving), listen(staying)];
    const asked = [leaving.fetch('api/wait'), staying.fetch('api/wait')];
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    expect(core.uiClients.size).toBe(2);
    leaving.close();
    await expect(asked[0]).rejects.toThrow(TypeError);
    expect(gone.events).toEqual(['open', 'close']);
    await vi.waitFor(() => expect(core.uiClients.size).toBe(1));
    expect(waiting.map(({ closed }) => closed)).toEqual([true, false]);
    core.broadcastToUI({ type: 'processing-file' });
    waiting[1].answer();
    expect((await asked[1]).ok).toBe(true);
    expect(kept.types()).toEqual(['processing-file']);
    expect(gone.messages).toEqual([]);
  });

  it('is told that its engine went, and opens a stream again at the next one', async () => {
    let port!: MessagePort;
    const page = connect((given) => {
      port = given;
    });
    const { events } = listen(page);
    const asked = page.fetch('api/files/tree');
    port.close();
    await expect(asked).rejects.toThrow(TypeError);
    expect(events).toEqual(['close']);
    await expect(page.fetch('api/files/tree')).rejects.toThrow(TypeError);
    const again = listen(page);
    expect(again.events).toEqual([]);
    await vi.waitFor(() => expect(again.events).toEqual(['close']));

    setEngineTransport(connect());
    const next = listen(engineTransport() as PortEngineTransport);
    await vi.waitFor(() => expect(next.events).toEqual(['open']));
  });

  it('is noticed by its lock where the port says nothing', async () => {
    const page = connect();
    listen(page);
    await vi.waitFor(() => expect(core.uiClients.size).toBe(1));
    const { held } = await navigator.locks.query();
    expect(held!.filter(({ name }) => name!.startsWith('fluidcad-page-')).length).toBeGreaterThan(0);
    // What a crash does: the browser takes the lock, and nothing is said.
    (page as unknown as { releaseLock(): void }).releaseLock();
    await vi.waitFor(() => expect(core.uiClients.size).toBe(0));
  });
});
