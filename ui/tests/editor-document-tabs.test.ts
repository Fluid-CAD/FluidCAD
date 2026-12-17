// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Document tabs (docs/workspace-panels-plan.md, WP 4.2, 2.10): a file whose
// kind is a document opens its kind's workspace when its tab is activated
// instead of its code, and activating another tab leaves it. `*.params.js`
// is the first such kind, its workspace the Parameters column, opened by a tab
// click or a quick-open pick; `.html` / `.htm` pages (WP H.3) are the
// second, their workspace the page in the model's place (the full slot), shown
// however the tab became active, the server showing the file; `*.steps.json`
// here is a fake one whose workspace is a full workspace of the host's. The real
// EditorSurface, WorkspaceHost and both Page workspaces, wired as main.ts wires
// them, over a fake Monaco, file store and server.
//
// The suite runs unisolated (vitest.config.ts): a module another file loaded
// first stays bound to that file's mocks, and resetting the modules would
// load a second copy of modules that hold page-wide listeners. So nothing
// shared is mocked here: the server is a stubbed `fetch`, and only modules
// no other file loads (Monaco's, the editor's pane, store and picker) are fakes.

const fake = vi.hoisted(() => ({
  /** The project's files, relative. */
  files: ['a.part.js', 'project.params.js', 'helper.js', 'b.steps.json', 'c.steps.json', 'reports/sweep.html', 'old.htm'],
  /** What the server answers `GET /api/file-kinds` with; null for a server without the route. */
  kinds: null as unknown[] | null,
  /** The packages' kinds the server leaves unused, as it answers them. */
  refused: [] as unknown[],
  /** Every request the page made: its URL and JSON body. */
  requests: [] as { url: string; body: any }[],
  /** The `+` picker's handlers, as the surface hands them over. */
  picker: null as null | { onOpen(entry: { path: string; absPath: string; kind: string }): void },
  /** The last session's tabs, as the server answers them. */
  editorState: { openTabs: [] as string[], activeTab: null as string | null },
}));

/** The server, as the page's `fetch` reaches it. */
function serve(url: string, init?: RequestInit): Promise<unknown> {
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
  fake.requests.push({ url, body });
  const answer = (status: number, json: unknown) =>
    Promise.resolve({ ok: status < 400, status, statusText: '', json: async () => json });
  switch (url) {
    case 'api/file-kinds':
      return fake.kinds ? answer(200, { kinds: fake.kinds, ...(fake.refused.length > 0 ? { refused: fake.refused } : {}) }) : answer(404, { error: 'Not found' });
    case 'api/project/editor-state':
      return answer(200, body ?? fake.editorState);
    case 'api/files/open':
      // A nesting job is about the part it names: the server renders it and names it.
      if (body.path.endsWith('.job.json')) {
        // Named as the editor's tab names it, absolute: answered from the project's root, as the server answers.
        const rel = body.path.replace(/^\/ws\//, '');
        return answer(200, { success: true, path: rel, absPath: `/ws/${rel}`, subject: { path: 'a.part.js', absPath: '/ws/a.part.js' } });
      }
      return answer(200, { success: true, absPath: `/ws/${body.path}` });
    case 'api/files/close':
      return answer(200, { success: true, absPath: `/ws/${body.path}` });
    case 'api/files/rename':
      return answer(200, { path: body.newPath, absPath: `/ws/${body.newPath}`, kind: /\.(part|assembly|fluid)\.js$/.test(body.newPath) ? 'model' : 'source', size: 0, mtimeMs: 1, from: body.path });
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
  ProjectModels: class {
    private readonly entries = new Map<string, any>();
    projectPath: string | null = null;
    async loadProject() {
      this.projectPath = '/ws';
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

import { fetchFileKinds, openDocumentFile, type FileKindInfo } from '../src/editor/editor-api';
import { FileKinds } from '../src/editor/file-kinds';
import { DocumentWorkspaces } from '../src/workspace/document-workspaces';
import { EditorSurface } from '../src/editor/index';
import { ModelLanguage } from '../src/editor/model-language';
import {
  HTML_PAGE_WORKSPACE, HTML_WORKSPACE, HtmlPageWorkspace, HtmlViewWorkspace, type HtmlViewEntry, type HtmlViewFileRequest,
} from '../src/workspace/html-view-workspace';
import type { WorkspaceSpec } from '../src/workspace/workspace';
import { WorkspaceHost } from '../src/workspace/workspace-host';

/** The fake kind: a steps file shows the Steps workspace of the host, in the model's place. */
const STEPS_KIND: FileKindInfo = { id: 'steps', suffix: '.steps.json', role: 'document', title: 'Steps', workspace: 'steps', subject: 'none', template: false };
const STEPS: WorkspaceSpec = { id: 'steps', title: 'Steps', slot: 'full' };
/** A package's kind, as the server lists it once the package is pinned: a nesting job, about the part it names, beside it. */
const JOB_KIND: FileKindInfo = {
  id: '@acme/nest:job', suffix: '.job.json', role: 'document', title: 'Nesting job', workspace: '@acme/nest:sheets', subject: 'field', template: true,
};
const SHEETS: WorkspaceSpec = { id: '@acme/nest:sheets', title: 'Sheets', slot: 'split' };

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  fake.kinds = [...FileKinds.CORE, STEPS_KIND];
  fake.refused = [];
  fake.requests = [];
  fake.editorState = { openTabs: [], activeTab: null };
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
  const host = new WorkspaceHost({
    container,
    scene,
    highlight: { draw: () => {} },
    sceneKind: () => 'part',
    projectKey: async () => '/ws',
  });
  const shown: string[] = [];
  const steps = host.register(STEPS, { mount: () => ({ onShow: (args?: unknown) => shown.push(JSON.stringify(args)) }) });
  // A package's split workspace, as the contributed workspaces register it under its keyed id.
  const sheetsShown: string[] = [];
  const sheets = host.register(SHEETS, { mount: () => ({ onShow: (args?: unknown) => sheetsShown.push(JSON.stringify(args)) }) });
  // As main.ts wires it: the server finds the model a package's document is about.
  const documents = new DocumentWorkspaces({
    host,
    relativePath: (absPath) => (absPath.startsWith('/ws/') ? absPath.slice('/ws/'.length) : null),
    openSubject: async (absPath) => {
      const opened = await openDocumentFile(absPath);
      return { document: opened.path, subject: opened.subject?.path ?? null };
    },
    isFramed: (workspaceId) => workspaceId.includes(':'),
  });
  let editor: EditorSurface | null = null;
  // The Page workspace beside the model, which only an agent opens.
  const agentPage = host.register(HTML_WORKSPACE, HtmlViewWorkspace.module({
    list: async () => [],
    report: async () => {},
    // As main.ts wires it: the file's tab, with its code.
    openSource: (absPath) => void editor?.gotoSource({ filePath: absPath, line: 1, column: 0 }),
  }));
  // An `.html` tab's page, its server a fake that keeps one tab view per file, `v<n>`.
  const pageAsked: HtmlViewFileRequest[] = [];
  const tabViews = new Map<string, HtmlViewEntry>();
  const page = host.register(HTML_PAGE_WORKSPACE, HtmlPageWorkspace.module({
    list: async () => [...tabViews.values()],
    report: async () => {},
    showFile: async (request) => {
      pageAsked.push(request);
      const before = tabViews.get(request.path);
      const view: HtmlViewEntry = {
        id: before?.id ?? `v${tabViews.size + 1}`, title: request.path.split('/').pop()!, source: 'file', absPath: request.path,
        updatedAt: pageAsked.length, version: (before?.version ?? 0) + 1, tab: true,
      };
      tabViews.set(request.path, view);
      return view;
    },
  }));
  const showParams = vi.fn<(absPath: string) => void>();
  /** The tab strip as the surface last drew it: the active tab and the underlined one. */
  const strip = { active: null as string | null, shown: null as string | null };
  const surface = await EditorSurface.install({
    container,
    send: () => true,
    setTabs: (_tabs, activePath, _currentModelPath, shownPath) => {
      strip.active = activePath;
      strip.shown = shownPath;
    },
    slot: {} as never,
    occupant: {} as never,
    // As main.ts wires them: the host's full workspace whatever the activation, in the model's place; else the Parameters column on a click or a pick.
    onOpenDocument: (absPath, kind, activation) => {
      if (documents.open(absPath, kind)) {
        return true;
      }
      if (kind.workspace === 'parameters' && activation.reveal === undefined) {
        showParams(absPath);
      }
      return false;
    },
    onLeaveDocument: () => documents.leave(),
    // As main.ts wires it: a model renamed keeps the workspaces open beside it.
    onFileRenamed: (fromAbsPath, toAbsPath) => host.handleFileRenamed(fromAbsPath, toAbsPath),
  });
  editor = surface;
  await settle();
  const frameOf = (handle: typeof page | typeof agentPage) => handle.surface.root.querySelector('[data-ref="frame"]')?.getAttribute('src') ?? null;
  /** The file whose code the editor shows. */
  const codeShown = () => (surface.pane.getEditor() as unknown as { getModel(): { relPath: string } | null }).getModel()?.relPath ?? null;
  return { surface, host, scene, steps, shown, sheets, sheetsShown, showParams, page, pageAsked, agentPage, frameOf, codeShown, strip };
}

/** Pick a file in the `+` picker: what the picker hands the surface for the row Enter takes (quick-open.test.ts covers the rows). */
async function quickOpen(path: string): Promise<void> {
  fake.picker!.onOpen({ path, absPath: `/ws/${path}`, kind: path.endsWith('.part.js') ? 'model' : 'source' });
  await settle();
}

const tabAsk = (path: string): HtmlViewFileRequest => ({ path, tab: true, reveal: false });

describe('EditorSurface document tabs', () => {
  it('reads the file kinds from the server once, as it loads the project', async () => {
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

  it('a document whose page is in the model\'s place wears the underline while its tab is active; the model takes it back after', async () => {
    const { surface, strip, showParams } = await install();
    await surface.openFile('/ws/a.part.js');
    surface.setSceneFile('/ws/a.part.js');
    await settle();
    expect(strip).toEqual({ active: '/ws/a.part.js', shown: '/ws/a.part.js' });
    await quickOpen('reports/sweep.html');
    expect(strip).toEqual({ active: '/ws/reports/sweep.html', shown: '/ws/reports/sweep.html' });
    // Its code shown beside it: still the page in the model's place.
    await surface.gotoSource({ filePath: '/ws/reports/sweep.html', line: 1 });
    expect(strip.shown).toBe('/ws/reports/sweep.html');
    // A params tab's column sits beside the scene: the model keeps the underline.
    await surface.openFile('/ws/project.params.js');
    expect(showParams).toHaveBeenCalledWith('/ws/project.params.js');
    expect(strip).toEqual({ active: '/ws/project.params.js', shown: '/ws/a.part.js' });
    await surface.activateTab('/ws/reports/sweep.html');
    expect(strip.shown).toBe('/ws/reports/sweep.html');
    await surface.activateTab('/ws/helper.js');
    expect(strip).toEqual({ active: '/ws/helper.js', shown: '/ws/a.part.js' });
    // Closed while active: the tab that follows takes over, and with it the underline.
    await surface.activateTab('/ws/reports/sweep.html');
    surface.closeTab('/ws/reports/sweep.html');
    await settle();
    expect(strip.shown).toBe('/ws/a.part.js');
  });

  it('a plain source tab still opens its code', async () => {
    const { surface, steps, page, showParams } = await install();
    await surface.openFile('/ws/helper.js');
    expect(surface.isOpen()).toBe(true);
    expect(showParams).not.toHaveBeenCalled();
    expect(steps.isOpen).toBe(false);
    expect(page.isOpen).toBe(false);
  });

  it('a fake document kind shows its workspace in the model\'s place with its tab, and the model comes back when another tab activates', async () => {
    const { surface, scene, steps, shown } = await install();
    await surface.openFile('/ws/b.steps.json');
    expect(steps.isOpen).toBe(true);
    expect(scene.style.visibility).toBe('hidden');
    expect(shown).toEqual(['{"document":"/ws/b.steps.json"}']);
    expect(surface.isOpen()).toBe(false);
    await surface.openFile('/ws/a.part.js');
    expect(steps.isOpen).toBe(false);
    expect(scene.style.visibility).toBe('');
    await surface.activateTab('/ws/b.steps.json');
    expect(steps.isOpen).toBe(true);
    // From quick-open too.
    await surface.activateTab('/ws/a.part.js');
    await quickOpen('b.steps.json');
    expect(steps.isOpen).toBe(true);
    // Its tab closed: the tab that follows is active, the workspace goes.
    surface.closeTab('/ws/b.steps.json');
    await settle();
    expect(steps.isOpen).toBe(false);
  });

  it('from one document to another: the workspace turns to the next file, and a params file takes over from it', async () => {
    const { surface, steps, shown, showParams } = await install();
    await surface.openFile('/ws/b.steps.json');
    await surface.openFile('/ws/c.steps.json');
    expect(steps.isOpen).toBe(true);
    expect(shown).toEqual(['{"document":"/ws/b.steps.json"}', '{"document":"/ws/c.steps.json"}']);
    await surface.openFile('/ws/project.params.js');
    expect(steps.isOpen).toBe(false);
    expect(showParams).toHaveBeenCalledWith('/ws/project.params.js');
  });

  it('closing the last tab leaves the document; renaming the active one turns its workspace to the new name', async () => {
    const { surface, steps, shown } = await install();
    await surface.openFile('/ws/b.steps.json');
    surface.closeTab('/ws/b.steps.json');
    expect(steps.isOpen).toBe(false);
    await surface.openFile('/ws/c.steps.json');
    expect(steps.isOpen).toBe(true);
    await surface.renameTab('/ws/c.steps.json', 'd.steps.json');
    expect(requested('api/files/rename').map((request) => [request.body.path, request.body.newPath])).toEqual([['c.steps.json', 'd.steps.json']]);
    expect(steps.isOpen).toBe(true);
    expect(shown.at(-1)).toBe('{"document":"/ws/d.steps.json"}');
    // Renamed to no document at all: left.
    await surface.renameTab('/ws/d.steps.json', 'd.json');
    expect(steps.isOpen).toBe(false);
  });

  // WP 5.9: the page's rename path is the tab's rename, which rewrites the files importing it.
  it('a model renamed from its tab keeps the split workspace open beside it, under its new name', async () => {
    const { surface, host, sheets } = await install();
    await surface.openFile('/ws/a.part.js');
    host.handleSceneRendered({ rows: [], filePath: '/ws/a.part.js', complete: true });
    sheets.setOpen(true);
    const memory = () => JSON.parse(localStorage.getItem('fluidcad.workspace:@acme/nest:sheets:/ws') ?? 'null');
    expect(memory().files).toEqual(['a.part.js']);
    await surface.renameTab('/ws/a.part.js', 'bracket.part.js');
    expect(requested('api/files/rename').map((request) => request.body.updateImports)).toEqual([true]);
    expect(memory().files).toEqual(['bracket.part.js']);
    expect(sheets.isOpen).toBe(true);
    // The render under the new name is the same model: the workspace stays.
    host.handleSceneRendered({ rows: [], filePath: '/ws/bracket.part.js', complete: true });
    expect(sheets.isOpen).toBe(true);
    host.handleSceneRendered({ rows: [], filePath: '/ws/other.part.js', complete: true });
    expect(sheets.isOpen).toBe(false);
    host.handleSceneRendered({ rows: [], filePath: '/ws/bracket.part.js', complete: true });
    expect(sheets.isOpen).toBe(true);
  });

  it('after a reload of the kinds, a tab of a package\'s new suffix opens its workspace beside the model the server rendered for it', async () => {
    const { surface, scene, sheets, sheetsShown, strip } = await install();
    await surface.openFile('/ws/a.part.js');
    surface.setSceneFile('/ws/a.part.js');
    await surface.openFile('/ws/cuts/plate.job.json');
    // Not a kind yet: its code.
    expect(sheets.isOpen).toBe(false);
    expect(surface.isOpen()).toBe(true);
    expect(requested('api/files/open').map((request) => request.body.path)).toEqual(['a.part.js']);

    // The package is pinned: the server lists its kind, and the page reads the kinds again.
    fake.kinds = [...FileKinds.CORE, STEPS_KIND, JOB_KIND];
    fake.refused = [{ id: '@bea/nest:job', suffix: '.job.json', title: 'Cutting job', package: '@bea/nest', reason: '@bea/nest\'s Cutting job files (.job.json) are not opened by its workspace: @acme/nest opens .job.json files.' }];
    expect(await FileKinds.reload(fetchFileKinds)).toBe(true);
    expect(FileKinds.refused()).toEqual(fake.refused);
    expect(await FileKinds.reload(fetchFileKinds)).toBe(false);

    await surface.activateTab('/ws/a.part.js');
    await surface.activateTab('/ws/cuts/plate.job.json');
    await settle();
    expect(requested('api/files/open').at(-1)!.body).toEqual({ path: '/ws/cuts/plate.job.json' });
    expect(sheets.isOpen).toBe(true);
    expect(sheetsShown).toEqual(['{"document":"cuts/plate.job.json","subject":"a.part.js"}']);
    // Beside the model, which stays: the model keeps the underline.
    expect(scene.style.visibility).toBe('');
    expect(strip).toEqual({ active: '/ws/cuts/plate.job.json', shown: '/ws/a.part.js' });
    await surface.activateTab('/ws/helper.js');
    expect(sheets.isOpen).toBe(false);
  });

  it('a tab left before the server answered opens nothing', async () => {
    fake.kinds = [...FileKinds.CORE, STEPS_KIND, JOB_KIND];
    const { surface, sheets } = await install();
    void surface.openFile('/ws/cuts/plate.job.json');
    await surface.openFile('/ws/helper.js');
    await settle();
    await settle();
    expect(sheets.isOpen).toBe(false);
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

  it('an .html or .htm tab shows its page in the model\'s place, through the server, not its code; the Page workspace beside the model is never touched', async () => {
    const { surface, scene, page, pageAsked, agentPage, frameOf } = await install();
    await surface.openFile('/ws/reports/sweep.html');
    expect(page.isOpen).toBe(true);
    expect(scene.style.visibility).toBe('hidden');
    expect(surface.isOpen()).toBe(false);
    expect(pageAsked).toEqual([tabAsk('/ws/reports/sweep.html')]);
    await settle();
    expect(frameOf(page)).toBe('api/html-view/v1/');
    expect(agentPage.isOpen).toBe(false);
    // Another tab leaves it, and the model is back.
    await surface.openFile('/ws/a.part.js');
    expect(page.isOpen).toBe(false);
    expect(scene.style.visibility).toBe('');
    // Picked in quick-open: an .htm page.
    await quickOpen('old.htm');
    expect(page.isOpen).toBe(true);
    expect(pageAsked.at(-1)).toEqual(tabAsk('/ws/old.htm'));
    await settle();
    expect(frameOf(page)).toBe('api/html-view/v2/');
    // Back to the first page by its tab: its one view again, not a third.
    await surface.activateTab('/ws/reports/sweep.html');
    expect(pageAsked.at(-1)).toEqual(tabAsk('/ws/reports/sweep.html'));
    await settle();
    expect(frameOf(page)).toBe('api/html-view/v1/');
    // A steps document after it: one workspace in the model's place at a time.
    await surface.openFile('/ws/b.steps.json');
    // Closing its tab ends it; the page goes with the tab.
    await surface.activateTab('/ws/old.htm');
    expect(page.isOpen).toBe(true);
    surface.closeTab('/ws/old.htm');
    await settle();
    expect(page.isOpen).toBe(false);
    expect(agentPage.isOpen).toBe(false);
  });

  it('the Code editor button shows an .html tab\'s code beside its page, which stays; a jump to its code opens the tab with both', async () => {
    const { surface, page, frameOf, codeShown } = await install();
    await surface.openFile('/ws/reports/sweep.html');
    await settle();
    expect(surface.isOpen()).toBe(false);
    // The rail's button: the pane's toggle.
    surface.toggle();
    expect(surface.isOpen()).toBe(true);
    expect(codeShown()).toBe('reports/sweep.html');
    expect(page.isOpen).toBe(true);
    expect(frameOf(page)).toBe('api/html-view/v1/');
    surface.toggle();
    expect(page.isOpen).toBe(true);
    // From a model tab, a jump to the page's code: its tab, the page, the code beside it.
    await surface.openFile('/ws/a.part.js');
    expect(page.isOpen).toBe(false);
    await surface.gotoSource({ filePath: '/ws/old.htm', line: 1 });
    await settle();
    expect(page.isOpen).toBe(true);
    expect(surface.isOpen()).toBe(true);
    expect(codeShown()).toBe('old.htm');
    expect(frameOf(page)).toBe('api/html-view/v2/');
  });

  it('an agent\'s page stays beside an .html tab\'s page, and Open source of a file it showed opens that file\'s tab with its code', async () => {
    const { surface, page, agentPage, pageAsked, frameOf, codeShown } = await install();
    await surface.openFile('/ws/reports/sweep.html');
    await settle();
    // MCP's show_html while the tab is active: beside the page, the page staying.
    HtmlViewWorkspace.receive(agentPage, { type: 'html-view', id: 'bom', title: 'BOM', source: 'inline', updatedAt: 1, version: 1, reveal: true });
    expect(agentPage.isOpen).toBe(true);
    expect(page.isOpen).toBe(true);
    expect(frameOf(agentPage)).toBe('api/html-view/bom/');
    expect(frameOf(page)).toBe('api/html-view/v1/');
    // An agent's view of another file, then its Open source: that file's tab, its page and its code; the agent's page stays.
    await surface.openFile('/ws/a.part.js');
    expect(agentPage.isOpen).toBe(true);
    HtmlViewWorkspace.receive(agentPage, { type: 'html-view', id: 'agent', title: 'Old', source: 'file', absPath: '/ws/old.htm', path: 'old.htm', updatedAt: 2, version: 1, reveal: true });
    agentPage.surface.root.querySelector<HTMLButtonElement>('[data-ref="open-source"]')!.click();
    await settle();
    expect(page.isOpen).toBe(true);
    expect(pageAsked.at(-1)).toEqual(tabAsk('/ws/old.htm'));
    expect(surface.isOpen()).toBe(true);
    expect(codeShown()).toBe('old.htm');
    expect(agentPage.isOpen).toBe(true);
    expect(agentPage.instance.shownId).toBe('agent');
  });

  it('a restored active .html tab shows its page; a restored params tab still opens no column', async () => {
    fake.editorState = { openTabs: ['a.part.js', 'reports/sweep.html'], activeTab: 'reports/sweep.html' };
    const restored = await install();
    expect(restored.page.isOpen).toBe(true);
    expect(restored.surface.isOpen()).toBe(false);
    expect(restored.pageAsked).toEqual([tabAsk('/ws/reports/sweep.html')]);
    await settle();
    expect(restored.frameOf(restored.page)).toBe('api/html-view/v1/');
    document.body.replaceChildren();
    fake.editorState = { openTabs: ['project.params.js'], activeTab: 'project.params.js' };
    const params = await install();
    expect(params.showParams).not.toHaveBeenCalled();
    expect(params.page.isOpen).toBe(false);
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
