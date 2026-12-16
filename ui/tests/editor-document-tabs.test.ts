// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Document tabs (docs/workspace-panels-plan.md, WP 4.2): a file whose kind
// is a document opens its kind's panel when its tab is activated — from the
// tab strip or a quick-open pick — instead of its code, and activating
// another tab leaves it. `*.params.js` is the first such kind, its panel the
// Parameters column; `.html` / `.htm` pages (WP H.3) are the second, their
// panel the Page panel, which has the server show the file; `*.steps.json`
// here is a fake one whose panel is the panel host's. The real
// EditorSurface, PanelHost and Page panel, wired as main.ts wires them, over
// a fake Monaco, file store and server.
//
// The suite runs unisolated (vitest.config.ts): a module another file loaded
// first stays bound to that file's mocks, and resetting the modules would
// load a second copy of modules that hold page-wide listeners. So nothing
// shared is mocked here: the server is a stubbed `fetch`, and only modules
// no other file loads (Monaco's, the editor's pane, store and picker) are fakes.

const fake = vi.hoisted(() => ({
  /** The workspace's files, relative. */
  files: ['a.part.js', 'project.params.js', 'helper.js', 'b.steps.json', 'c.steps.json', 'reports/sweep.html', 'old.htm'],
  /** What the server answers `GET /api/file-kinds` with; null for a server without the route. */
  kinds: null as unknown[] | null,
  /** Every request the page made: its URL and JSON body. */
  requests: [] as { url: string; body: any }[],
  /** The `+` picker's handlers, as the surface hands them over. */
  picker: null as null | { onOpen(entry: { path: string; absPath: string; kind: string }): void },
}));

/** The server, as the page's `fetch` reaches it. */
function serve(url: string, init?: RequestInit): Promise<unknown> {
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
  fake.requests.push({ url, body });
  const answer = (status: number, json: unknown) =>
    Promise.resolve({ ok: status < 400, status, statusText: '', json: async () => json });
  switch (url) {
    case 'api/file-kinds':
      return fake.kinds ? answer(200, { kinds: fake.kinds }) : answer(404, { error: 'Not found' });
    case 'api/workspace/editor-state':
      return answer(200, body ?? { openTabs: [], activeTab: null });
    case 'api/files/open':
    case 'api/files/close':
      return answer(200, { success: true, absPath: `/ws/${body.path}` });
    case 'api/files/rename':
      return answer(200, { path: body.newPath, absPath: `/ws/${body.newPath}`, kind: 'source', size: 0, mtimeMs: 1, from: body.path });
    default:
      return answer(404, { error: `No route ${url}` });
  }
}

const requested = (url: string) => fake.requests.filter((request) => request.url === url);

vi.mock('../src/editor/quick-open', () => ({
  QuickOpen: class {
    constructor(handlers: typeof fake.picker) {
      fake.picker = handlers;
    }
    open() {}
    isOpen() { return false; }
    close() {}
  },
}));
vi.mock('../src/editor/monaco-setup', () => ({
  setupMonaco: vi.fn(),
  monaco: { KeyMod: { CtrlCmd: 2048 }, KeyCode: { KeyS: 49 }, editor: {} },
}));
vi.mock('../src/editor/engine-types', () => ({
  loadEngineTypes: vi.fn(),
  loadOcctTypes: vi.fn(),
  packageTypes: { refresh: vi.fn(async () => {}) },
}));
vi.mock('../src/editor/occt-types', () => ({ OcctTypes: { watch: vi.fn() } }));
vi.mock('../src/editor/diagnostics', () => ({ Diagnostics: class { update() {} clear() {} } }));
vi.mock('../src/editor/breakpoints', () => ({
  Breakpoints: class { attach() {} refresh() {} refreshAll() {} forget() {} },
}));
vi.mock('../src/editor/editor-pane', () => ({
  EditorPane: class {
    open: boolean;
    private model: unknown = null;
    private readonly editor = {
      getModel: () => this.model,
      setModel: (model: unknown) => { this.model = model; },
      addCommand: () => {},
      onDidChangeModelContent: () => {},
      revealLineInCenter: () => {},
      setPosition: () => {},
      focus: () => {},
      saveViewState: () => null,
      restoreViewState: () => {},
    };
    constructor(options: { initialOpen?: boolean }) {
      this.open = options.initialOpen === true;
    }
    isOpen() { return this.open; }
    setOpen(open: boolean) { this.open = open; }
    toggle() { this.open = !this.open; }
    ensureEditor() { return this.editor; }
    getEditor() { return this.editor; }
  },
}));
vi.mock('../src/editor/models', () => ({
  WorkspaceModels: class {
    private readonly entries = new Map<string, any>();
    workspacePath: string | null = null;
    async loadWorkspace() {
      this.workspacePath = '/ws';
      for (const path of fake.files) {
        this.add(path);
      }
    }
    private add(relPath: string) {
      const entry = { model: { relPath }, relPath, absPath: `/ws/${relPath}`, kind: relPath.endsWith('.part.js') ? 'model' : 'source', mtimeMs: 0 };
      this.entries.set(entry.absPath, entry);
      return entry;
    }
    async ensure(path: string) {
      const relPath = path.startsWith('/ws/') ? path.slice('/ws/'.length) : path;
      return this.entries.get(`/ws/${relPath}`) ?? this.add(relPath);
    }
    get(absPath: string) { return this.entries.get(absPath); }
    list() { return [...this.entries.values()]; }
    rename(from: string, _to: string, relPath: string) {
      this.entries.delete(from);
      return this.add(relPath);
    }
    forget(absPath: string) { this.entries.delete(absPath); }
    findByModel() { return undefined; }
    isDirty() { return false; }
    dirtyPaths() { return []; }
    onDirtyChange() { return () => {}; }
    async save() {}
  },
}));

import type { FileKindInfo } from '../src/editor/editor-api';
import { FileKinds } from '../src/editor/file-kinds';
import { EditorSurface } from '../src/editor/index';
import { ModelLanguage } from '../src/editor/model-language';
import { HTML_PANEL, HtmlViewPanel, type HtmlViewFileRequest } from '../src/workspace/html-view-panel';
import type { PanelSpec } from '../src/workspace/panel';
import { PanelHost } from '../src/workspace/panel-host';

/** The fake kind: a steps file opens the Steps panel of the host. */
const STEPS_KIND: FileKindInfo = { id: 'steps', suffix: '.steps.json', role: 'document', title: 'Steps', panel: 'steps', subject: 'none', template: false };
const STEPS: PanelSpec = { id: 'steps', title: 'Steps', slot: 'split' };

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  fake.kinds = [...FileKinds.CORE, STEPS_KIND];
  fake.requests = [];
  FileKinds.reset();
  vi.stubGlobal('fetch', vi.fn(serve));
});

afterEach(() => {
  FileKinds.reset();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  localStorage.clear();
});

async function install() {
  const container = document.createElement('div');
  const scene = document.createElement('div');
  container.appendChild(scene);
  document.body.appendChild(container);
  const host = new PanelHost({
    container,
    scene,
    highlight: { draw: () => {} },
    sceneKind: () => 'part',
    workspaceKey: async () => '/ws',
  });
  const shown: string[] = [];
  const steps = host.register(STEPS, { mount: () => ({ onShow: (args?: unknown) => shown.push(JSON.stringify(args)) }) });
  // The Page panel, its server a fake that shows every file asked for as view `v<n>`.
  const pageAsked: HtmlViewFileRequest[] = [];
  let editor: EditorSurface | null = null;
  const page = host.register(HTML_PANEL, HtmlViewPanel.module({
    list: async () => [],
    report: async () => {},
    showFile: async (request) => {
      pageAsked.push(request);
      return { id: `v${pageAsked.length}`, title: request.path, source: 'file', absPath: request.path, updatedAt: pageAsked.length, version: 1 };
    },
    // As main.ts wires it: the file in the in-page editor.
    openSource: (absPath) => void editor?.gotoSource({ filePath: absPath, line: 1, column: 0 }),
  }));
  const showParams = vi.fn<(absPath: string) => void>();
  const surface = await EditorSurface.install({
    container,
    send: () => true,
    setTabs: () => {},
    slot: {} as never,
    occupant: {} as never,
    // As main.ts wires them: the host's panel, else the Parameters column.
    onOpenDocument: (absPath, kind) => {
      if (!host.openForDocument(kind, absPath) && kind.panel === 'parameters') {
        showParams(absPath);
      }
    },
    onLeaveDocument: () => host.leaveDocument(),
  });
  editor = surface;
  await settle();
  return { surface, host, steps, shown, showParams, page, pageAsked };
}

/** Pick a file in the `+` picker: what the picker hands the surface for the row Enter takes (quick-open.test.ts covers the rows). */
async function quickOpen(path: string): Promise<void> {
  fake.picker!.onOpen({ path, absPath: `/ws/${path}`, kind: path.endsWith('.part.js') ? 'model' : 'source' });
  await settle();
}

describe('EditorSurface document tabs', () => {
  it('reads the file kinds from the server once, as it loads the workspace', async () => {
    await install();
    expect(requested('api/file-kinds')).toHaveLength(1);
    expect(FileKinds.documentOf('/ws/x.steps.json')).toEqual(STEPS_KIND);
  });

  it('a params tab opens the Parameters column, not its code — from the tab strip and from quick-open', async () => {
    const { surface, showParams } = await install();
    await surface.openFile('/ws/project.params.js');
    expect(showParams).toHaveBeenCalledWith('/ws/project.params.js');
    expect(surface.isOpen()).toBe(false);
    await surface.openFile('/ws/a.part.js');
    expect(requested('api/files/open').map((request) => request.body)).toEqual([{ path: 'a.part.js' }]);
    // The tab clicked in the strip.
    await surface.activateTab('/ws/project.params.js');
    expect(showParams).toHaveBeenCalledTimes(2);
    // Picked in quick-open.
    await quickOpen('project.params.js');
    expect(showParams).toHaveBeenCalledTimes(3);
    expect(surface.isOpen()).toBe(false);
    // Its code only when asked for, with no column.
    await surface.gotoSource({ filePath: '/ws/project.params.js', line: 1 });
    expect(surface.isOpen()).toBe(true);
    expect(showParams).toHaveBeenCalledTimes(3);
    // The last session's tabs coming back open no column either.
    await surface.activateTab('/ws/project.params.js', { reveal: false });
    expect(showParams).toHaveBeenCalledTimes(3);
  });

  it('a plain source tab still opens its code', async () => {
    const { surface, steps, showParams } = await install();
    await surface.openFile('/ws/helper.js');
    expect(surface.isOpen()).toBe(true);
    expect(showParams).not.toHaveBeenCalled();
    expect(steps.isOpen).toBe(false);
  });

  it('a fake document kind opens its panel with its tab, and closes it when another tab activates', async () => {
    const { surface, steps, shown } = await install();
    await surface.openFile('/ws/b.steps.json');
    expect(steps.isOpen).toBe(true);
    expect(shown).toEqual(['{"document":"/ws/b.steps.json"}']);
    expect(surface.isOpen()).toBe(false);
    await surface.openFile('/ws/a.part.js');
    expect(steps.isOpen).toBe(false);
    await surface.activateTab('/ws/b.steps.json');
    expect(steps.isOpen).toBe(true);
    // From quick-open too.
    await surface.activateTab('/ws/a.part.js');
    await quickOpen('b.steps.json');
    expect(steps.isOpen).toBe(true);
    // Its tab closed: the tab that follows is active, the panel goes.
    surface.closeTab('/ws/b.steps.json');
    await settle();
    expect(steps.isOpen).toBe(false);
  });

  it('a document the user closed the panel of stays so while its tab stays active, and opens again with the tab', async () => {
    const { surface, steps } = await install();
    await surface.openFile('/ws/b.steps.json');
    steps.surface.root.querySelector<HTMLButtonElement>('[data-ref="close"]')!.click();
    await surface.activateTab('/ws/b.steps.json');
    expect(steps.isOpen).toBe(false);
    // Its code shown, the file still active: still closed.
    await surface.gotoSource({ filePath: '/ws/b.steps.json', line: 1 });
    expect(steps.isOpen).toBe(false);
    await surface.openFile('/ws/a.part.js');
    await surface.activateTab('/ws/b.steps.json');
    expect(steps.isOpen).toBe(true);
  });

  it('from one document to another: the panel turns to the next file, and a params file takes over from it', async () => {
    const { surface, steps, shown, showParams } = await install();
    await surface.openFile('/ws/b.steps.json');
    await surface.openFile('/ws/c.steps.json');
    expect(steps.isOpen).toBe(true);
    expect(shown.at(-1)).toBe('{"document":"/ws/c.steps.json"}');
    await surface.openFile('/ws/project.params.js');
    expect(steps.isOpen).toBe(false);
    expect(showParams).toHaveBeenCalledWith('/ws/project.params.js');
  });

  it('closing the last tab, or renaming the document, leaves it', async () => {
    const { surface, steps } = await install();
    await surface.openFile('/ws/b.steps.json');
    surface.closeTab('/ws/b.steps.json');
    expect(steps.isOpen).toBe(false);
    await surface.openFile('/ws/c.steps.json');
    expect(steps.isOpen).toBe(true);
    await surface.renameTab('/ws/c.steps.json', 'd.steps.json');
    expect(requested('api/files/rename').map((request) => [request.body.path, request.body.newPath])).toEqual([['c.steps.json', 'd.steps.json']]);
    expect(steps.isOpen).toBe(false);
    // Opened again under its new name.
    await surface.activateTab('/ws/d.steps.json');
    expect(steps.isOpen).toBe(true);
  });

  it('a server without the route leaves the core kinds: params files are still documents', async () => {
    fake.kinds = null;
    const { surface, steps, showParams } = await install();
    expect(FileKinds.list()).toEqual(FileKinds.CORE);
    await surface.openFile('/ws/project.params.js');
    expect(showParams).toHaveBeenCalledWith('/ws/project.params.js');
    // The fake kind is unknown: its file is plain source.
    await surface.openFile('/ws/b.steps.json');
    expect(steps.isOpen).toBe(false);
    expect(surface.isOpen()).toBe(true);
  });

  it('an .html or .htm tab opens the Page panel on the file through the server, not its code, which shows only on Open source', async () => {
    const { surface, steps, page, pageAsked } = await install();
    const frameSrc = () => page.surface.root.querySelector('[data-ref="frame"]')?.getAttribute('src') ?? null;
    await surface.openFile('/ws/reports/sweep.html');
    expect(page.isOpen).toBe(true);
    expect(surface.isOpen()).toBe(false);
    expect(pageAsked).toEqual([{ path: '/ws/reports/sweep.html', reveal: false }]);
    await settle();
    expect(frameSrc()).toBe('api/html-view/v1/');
    // Its code on Open source, the page staying beside it.
    page.surface.root.querySelector<HTMLButtonElement>('[data-ref="open-source"]')!.click();
    await settle();
    expect(surface.isOpen()).toBe(true);
    expect(page.isOpen).toBe(true);
    // Another tab leaves it.
    await surface.openFile('/ws/a.part.js');
    expect(page.isOpen).toBe(false);
    // Picked in quick-open: an .htm page.
    await quickOpen('old.htm');
    expect(page.isOpen).toBe(true);
    expect(pageAsked.at(-1)).toEqual({ path: '/ws/old.htm', reveal: false });
    await settle();
    expect(frameSrc()).toBe('api/html-view/v2/');
    // Back to the first page: shown again under its view's id.
    await surface.activateTab('/ws/reports/sweep.html');
    expect(pageAsked.at(-1)).toEqual({ path: '/ws/reports/sweep.html', id: 'v1', reveal: false });
    // A steps document after it: one panel in the split slot at a time.
    await surface.openFile('/ws/b.steps.json');
    expect(page.isOpen).toBe(false);
    expect(steps.isOpen).toBe(true);
    // The last session's tabs coming back open no page.
    const asks = pageAsked.length;
    await surface.activateTab('/ws/old.htm', { reveal: false });
    expect(page.isOpen).toBe(false);
    expect(pageAsked).toHaveLength(asks);
  });

  it('an .html page\'s code is HTML, never checked as JavaScript; everything else the editor loads is JavaScript', () => {
    expect(ModelLanguage.of('/ws/reports/sweep.html')).toBe('html');
    expect(ModelLanguage.of('C:\\proj\\old.HTM')).toBe('html');
    expect(ModelLanguage.of('/ws/a.part.js')).toBe('javascript');
    expect(ModelLanguage.of('/ws/project.params.js')).toBe('javascript');
    expect(ModelLanguage.of('/ws/fluidcad.json')).toBe('javascript');
    expect(ModelLanguage.of('/ws/Makefile')).toBe('javascript');
  });
});
