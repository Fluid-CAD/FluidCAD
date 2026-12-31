import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PortEngineTransport } from '../../ui/src/engine-transport/port-engine-transport.ts';
import { installPlatform } from '../../lib/dist/platform/index.js';
import { MemoryFiles } from '../../lib/dist/platform/memory-files.js';
import { nodePlatform } from '../../lib/dist/platform/node.js';
import type { Connection, ConnectionSource } from '../src/connections.ts';
import { createEngineApp, type EngineApp, type EngineAppOptions } from '../src/engine-app.ts';
import { BrowserSceneHost } from '../src/host/browser-scene-host.ts';
import { HubRequests } from '../src/hub/hub-requests.ts';
import { dispatch } from '../src/http/dispatch.ts';
import { Router } from '../src/http/router.ts';
import { MessagePortConnections } from '../src/message-port-connections.ts';
import { browserServerPlatform } from '../src/platform/browser.ts';
import { installServerPlatform } from '../src/platform/index.ts';
import { nodeServerPlatform } from '../src/platform/node.ts';

// The engine as a browser's worker has it: the project in memory, its models
// evaluated by the browser's host, every route answered by `dispatch`, the
// pages' messages handed over in the same process. What the desktop adds to it
// is covered over the running server (`running-server.test.ts`).

const PROJECT = '/projects/pin';
const MODEL = `${PROJECT}/pin.part.js`;

const pin = (radius: number | string) => `import { part, cylinder } from 'fluidcad/core';
import { HEIGHT } from './sizes.js';
export const pin = part('Pin', () => {
  cylinder(${radius}, HEIGHT);
});
`;

/** A page in the same process: what it is sent, parsed, and what it says. */
class MemoryPage implements Connection {
  isOpen = true;
  received: any[] = [];
  private readonly listeners: ((text: string) => void)[] = [];
  private readonly closed: (() => void)[] = [];

  send(text: string): void {
    this.received.push(JSON.parse(text));
  }

  close(): void {
    this.isOpen = false;
    this.closed.forEach((listener) => listener());
  }

  onMessage(listener: (text: string) => void): void {
    this.listeners.push(listener);
  }

  onClose(listener: () => void): void {
    this.closed.push(listener);
  }

  say(message: unknown): void {
    this.listeners.forEach((listener) => listener(JSON.stringify(message)));
  }

  /** The types received since the last call, a render's with its state. */
  told(): string[] {
    return this.received.splice(0).map(({ type, state }) => (type === 'render-version' ? `${type} ${state}` : type));
  }
}

class MemoryPages implements ConnectionSource {
  private listener: (connection: Connection) => void = () => {};

  onConnection(listener: (connection: Connection) => void): void {
    this.listener = listener;
  }

  open(): MemoryPage {
    const page = new MemoryPage();
    this.listener(page);
    return page;
  }
}

describe('the engine app with no server and no disk', () => {
  let files: MemoryFiles;
  const opened: { app: EngineApp; host: BrowserSceneHost }[] = [];

  beforeEach(() => {
    files = new MemoryFiles();
    installPlatform({ ...nodePlatform, files, env: () => undefined });
    installServerPlatform(browserServerPlatform({
      engineVersion: '1.2.3',
      grammarLocation: nodeServerPlatform.grammarLocation,
      pageAssets: { 'bridge.js': '', 'workspace-client.js': '', 'workspace-kit.css': '' },
    }));
  });

  afterEach(async () => {
    for (const { app, host } of opened.splice(0)) {
      app.close();
      await host.close();
    }
    installPlatform(nodePlatform);
    installServerPlatform(nodeServerPlatform);
  });

  function open(project: string, contents: Record<string, string>, connections?: ConnectionSource, more: Partial<EngineAppOptions> = {}) {
    Object.entries(contents).forEach(([name, text]) => files.load(`${project}/${name}`, text));
    const pages = new MemoryPages();
    const host = new BrowserSceneHost();
    const app = createEngineApp({
      projectPath: project, host, connections: connections ?? pages, startedAt: '2026-01-01T00:00:00.000Z', ...more,
    });
    opened.push({ app, host });
    const root = new Router().use('/api', app.api);
    const ask = async (method: string, url: string, body?: unknown) => {
      const reply = await dispatch(root, {
        method, url, headers: { 'content-type': 'application/json' }, body: body === undefined ? null : JSON.stringify(body),
      });
      return { status: reply.status, body: typeof reply.body === 'string' ? JSON.parse(reply.body) : reply.body };
    };
    return { app, pages, ask, root };
  }

  const PIN_PROJECT = {
    'init.js': `import { init } from 'fluidcad'\n\nexport default await init()\n`,
    'fluidcad.json': '{ "unit": "mm" }',
    'sizes.js': 'export const HEIGHT = 10;\n',
    'pin.part.js': pin(5),
  };

  it('opens, renders and edits a project, and tells the pages what it tells them on the desktop', async () => {
    const { app, pages, ask } = open(PROJECT, PIN_PROJECT);
    const page = pages.open();
    await app.start();
    expect(page.told()).toEqual(['init-complete']);
    expect((await ask('GET', '/api/health')).body).toMatchObject({ ok: true, version: '1.2.3', projectPath: PROJECT, pid: null });

    expect((await ask('POST', '/api/files/open', { path: 'pin.part.js' })).status).toBe(200);
    const [scene] = page.received.filter((msg) => msg.type === 'scene-rendered');
    expect(scene).toMatchObject({ absPath: MODEL, sceneKind: 'part', unit: 'mm' });
    expect(scene.result.find((row: any) => row.type === 'cylinder').sourceLocation).toMatchObject({ filePath: MODEL, line: 4 });
    expect(page.told()).toEqual(['render-version start', 'processing-file', 'scene-rendered', 'render-version end']);

    const edited = await ask('POST', '/api/render', { filePath: MODEL, code: pin(6), changes: true });
    expect(edited.body).toMatchObject({ state: 'rendered', version: 2, absPath: MODEL });
    expect(page.told()).toEqual(['render-version start', 'scene-rendered', 'render-version end']);

    const broken = await ask('POST', '/api/render', { filePath: MODEL, code: pin('nope') });
    expect(broken.body).toMatchObject({ state: 'compile-error', compileError: { filePath: MODEL, sourceLocation: { line: 4 } } });
    expect(page.told()).toEqual(['render-version start', 'scene-rendered', 'render-version error']);

    expect((await ask('POST', '/api/files/write', { path: 'sizes.js', content: 'export const HEIGHT = 12;\n' })).status).toBe(200);
    expect(files.readText(`${PROJECT}/sizes.js`)).toContain('12');

    const late = pages.open();
    expect(late.told()).toEqual(['init-complete', 'scene-rendered']);
    expect((await ask('POST', '/api/files/close', { path: 'pin.part.js' })).status).toBe(200);
    expect(page.told()).toEqual(['scene-closed']);
  });

  describe('asked for a model while it starts', () => {
    const errors = (page: MemoryPage) => page.received.filter(({ compileError }) => compileError).map(({ compileError }) => compileError.message);

    it('renders it once it can, and says nothing of an engine that is not there', async () => {
      const { app, pages, ask } = open(PROJECT, PIN_PROJECT);
      const page = pages.open();
      const started = app.start();
      const opened = ask('POST', '/api/files/open', { path: 'pin.part.js' });
      await Promise.all([started, opened]);
      expect((await opened).status).toBe(200);
      expect(app.currentFile()).toBe(MODEL);
      expect(errors(page)).toEqual([]);
      // After `init-complete`, at which a page takes its "Loading" away.
      expect(page.told()).toEqual(['init-complete', 'render-version start', 'processing-file', 'scene-rendered', 'render-version end']);
    });

    it('renders the text it is given then', async () => {
      const { app, pages, ask } = open(PROJECT, PIN_PROJECT);
      const page = pages.open();
      void app.start();
      const [, edited] = await Promise.all([
        ask('POST', '/api/files/open', { path: 'pin.part.js' }),
        ask('POST', '/api/render', { filePath: MODEL, code: pin(7) }),
      ]);
      expect(edited.body).toMatchObject({ state: 'rendered', absPath: MODEL });
      expect(errors(page)).toEqual([]);
      expect(page.received.filter(({ type }) => type === 'scene-rendered')).toHaveLength(1);
      // Nor does the file's text, read meanwhile, take the place of the newer one.
      expect(app.fluidCadServer.getLiveBuffer(MODEL)).toBe(pin(7));
    });

    it('shows the one asked for last, and none that was closed again', async () => {
      const { app, pages, ask } = open(PROJECT, { ...PIN_PROJECT, 'cap.part.js': pin(3).replace('Pin', 'Cap') });
      const page = pages.open();
      const started = app.start();
      const both = [ask('POST', '/api/files/open', { path: 'pin.part.js' }), ask('POST', '/api/files/open', { path: 'cap.part.js' })];
      await Promise.all([started, ...both]);
      expect(page.received.filter(({ type }) => type === 'scene-rendered').map(({ absPath }) => absPath)).toEqual([`${PROJECT}/cap.part.js`]);

      const closing = open('/projects/closing', PIN_PROJECT);
      const other = closing.pages.open();
      const ready = closing.app.start();
      const opened = closing.ask('POST', '/api/files/open', { path: 'pin.part.js' });
      await expect.poll(() => closing.app.currentFile()).not.toBeNull();
      await closing.ask('POST', '/api/files/close', { path: 'pin.part.js' });
      await Promise.all([ready, opened]);
      expect(other.told()).toEqual(['scene-closed', 'init-complete']);
    });

    it('still says why where there is no engine to come', async () => {
      const { app, pages, ask } = open(PROJECT, { 'fluidcad.json': '{}', 'pin.part.js': pin(5) });
      const page = pages.open();
      void app.start();
      await ask('POST', '/api/files/open', { path: 'pin.part.js' });
      expect(errors(page)).toEqual([expect.stringContaining('This project has no init.js')]);
    });
  });

  it('says what it has beyond the project, and offers no page of its own where none can be framed', async () => {
    const { ask } = open(PROJECT, PIN_PROJECT);
    expect((await ask('GET', '/api/health')).body.has).toEqual({ hub: false, account: false, agent: false, pages: true });
    expect((await ask('GET', '/api/html-view')).status).toBe(200);
    const kindIds = async (from: typeof ask) => (await from('GET', '/api/file-kinds')).body.kinds.map((kind: any) => kind.id);
    expect(await kindIds(ask)).toEqual(['part', 'assembly', 'drawing', 'params', 'feature', 'html']);

    const framed = open('/projects/unframed', PIN_PROJECT, undefined, { pages: false, agentCredentials: { forget: () => {} } as any });
    expect((await framed.ask('GET', '/api/health')).body.has).toEqual({ hub: false, account: false, agent: true, pages: false });
    expect((await framed.ask('GET', '/api/html-view')).status).toBe(404);
    // The document whose workspace is the app's own stays; an .html file is its text.
    expect(await kindIds(framed.ask)).toEqual(['part', 'assembly', 'drawing', 'params', 'feature']);
  });

  it('reads the hub it is given over what carries the requests, with nobody to sign in', async () => {
    const asked: string[] = [];
    const transport = new HubRequests({
      fetch: async (url, init) => {
        asked.push(`${init.method} ${url}`);
        return new Response(JSON.stringify({ name: 'FluidCAD Hub' }), { headers: { 'content-type': 'application/json' } });
      },
    });
    const { ask } = open(PROJECT, PIN_PROJECT, undefined, { hub: { url: 'https://hub.example.com', transport } });
    expect((await ask('GET', '/api/health')).body.has).toMatchObject({ hub: true, account: false });
    expect((await ask('GET', '/api/hub/status')).body).toMatchObject({ hubUrl: 'https://hub.example.com', reachable: true, signedIn: null });
    expect(asked).toEqual(['GET https://hub.example.com/api/v1']);
    // What is asked as someone is refused before the hub hears of it, and there is no way to sign in or publish.
    expect((await ask('GET', '/api/hub/packages/@acme/kit/me')).body.code).toBe('signed-out');
    expect((await ask('PUT', '/api/hub/packages/@acme/kit/like')).body.code).toBe('signed-out');
    for (const [method, url] of [['GET', '/api/hub/login'], ['POST', '/api/hub/login'], ['POST', '/api/hub/logout'], ['GET', '/api/publish']]) {
      expect((await ask(method, url, method === 'POST' ? {} : undefined)).status, `${method} ${url}`).toBe(404);
    }
    expect(asked).toHaveLength(1);
  });

  it('tells the pages how much of the kernel has come, a percent at a time', () => {
    const { app, pages } = open(PROJECT, PIN_PROJECT);
    const page = pages.open();
    [0, 10, 15, 990, 1000].forEach((loaded) => app.noteKernelDownload(loaded, 1000));
    expect(page.received).toEqual([0, 1, 99, 100].map((percent) => ({ type: 'init-progress', percent })));
  });

  it('renders again when a file the model imports changes', async () => {
    const { app, pages, ask } = open(PROJECT, PIN_PROJECT);
    await app.start();
    await ask('POST', '/api/files/open', { path: 'pin.part.js' });
    const page = pages.open();
    page.told();
    files.write(`${PROJECT}/sizes.js`, 'export const HEIGHT = 30;\n');
    app.noteProjectFileEvent({ type: 'file-changed', path: 'sizes.js', absPath: `${PROJECT}/sizes.js`, kind: 'module' });
    await expect.poll(() => page.received.at(-1)).toMatchObject({ type: 'render-version', state: 'end' });
    expect(page.told()).toEqual(['file-changed', 'render-version start', 'scene-rendered', 'render-version end']);
  });

  it("sends an edit to the page's own editor, the only host there is", async () => {
    const { app, pages, ask } = open(PROJECT, PIN_PROJECT);
    await app.start();
    await ask('POST', '/api/files/open', { path: 'pin.part.js' });
    const page = pages.open();
    page.say({ type: 'editor-hello', capabilities: { undoRedo: false } });
    page.told();
    expect((await ask('POST', '/api/clear-breakpoints', {})).status).toBe(200);
    expect(page.received).toEqual([{ type: 'host-message', message: expect.objectContaining({ type: 'clear-breakpoints' }) }]);
  });

  it('is all a page needs over a message port', async () => {
    const ports = new MessagePortConnections({ answer: (call) => dispatch(root, call) });
    const { app, root } = open(PROJECT, PIN_PROJECT, ports);
    await app.start();
    const { port1, port2 } = new MessageChannel();
    ports.accept(port2 as unknown as MessagePort);
    const page = new PortEngineTransport(port1 as unknown as MessagePort);
    const stream = page.openStream();
    const told: any[] = [];
    stream.addEventListener('message', (event) => told.push(JSON.parse(event.data)));
    const post = (url: string, body: unknown) => (
      page.fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    );

    expect((await post('api/files/open', { path: 'pin.part.js' })).status).toBe(200);
    // All of the render, before the answer to what asked for it.
    expect(told.map(({ type }) => type)).toEqual(['init-complete', 'render-version', 'processing-file', 'scene-rendered', 'render-version']);
    expect(await (await post('api/render', { filePath: MODEL, code: pin(6) })).json()).toMatchObject({ state: 'rendered', version: 2 });
    const step = await post('api/export', { format: 'step', shapeIds: 'all' });
    expect((await step.text()).startsWith('ISO-10303-21;')).toBe(true);
    expect((await page.fetch('api/engine/types')).status).toBe(404);
    page.close();
  });

  it('has no routes for what it was not given, and refuses to restart', async () => {
    const { ask } = open(PROJECT, PIN_PROJECT);
    for (const [method, url] of [['GET', '/api/engine/types'], ['GET', '/api/hub/search'], ['POST', '/api/publish']]) {
      expect(await ask(method, url, method === 'POST' ? {} : undefined)).toEqual({ status: 404, body: { error: `Cannot ${method} ${url}` } });
    }
    expect((await ask('POST', '/api/engine/restart', {})).status).toBe(409);
  });

  it('keeps two in one process apart', async () => {
    const first = open('/projects/one', { 'a.part.js': 'export {};' });
    const second = open('/projects/two', { 'b.part.js': 'export {};' });
    const [firstPage, secondPage] = [first.pages.open(), second.pages.open()];
    for (let render = 0; render < 2; render++) {
      await first.ask('POST', '/api/render', { filePath: '/projects/one/a.part.js', code: 'export {};' });
    }
    expect(firstPage.received.length).toBeGreaterThan(0);
    expect(secondPage.received).toEqual([]);
    expect((await second.ask('POST', '/api/render', { filePath: '/projects/two/b.part.js', code: 'export {};' })).body.version).toBe(1);
    expect((await first.ask('GET', '/api/health')).body.projectPath).toBe('/projects/one');
    expect((await second.ask('GET', '/api/health')).body.projectPath).toBe('/projects/two');
  });
});
