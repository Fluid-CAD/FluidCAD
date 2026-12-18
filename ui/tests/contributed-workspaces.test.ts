// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  packageUiUrl, workspaceAssetUrl, type CommandCatalogEntry, type PackageRef, type WorkspaceCatalog, type WorkspaceCatalogEntry,
} from '../src/api';
import { Navbar } from '../src/ui/navbar/navbar';
import { PanelRail } from '../src/ui/panel-rail';
import { ToolIndex } from '../src/ui/quick-find/tool-index';
import { ShortcutManager } from '../src/ui/shortcut-manager';
import { CommandRegistry, PAGE_RESERVED_SHORTCUTS } from '../src/workspace/commands';
import { ContributedWorkspaces } from '../src/workspace/contributed-workspaces';
import { HTML_WORKSPACE } from '../src/workspace/html-view-workspace';
import { PackageToolbar } from '../src/workspace/package-toolbar';
import type { WorkspaceSceneKind } from '../src/workspace/workspace';
import { WorkspaceHost } from '../src/workspace/workspace-host';
import type { PartPick, PartPickRequest } from '../src/workspace/workspace-picks';

// The project's packages' workspaces and commands on the page (docs/
// workspace-panels-plan.md, 2.11, WP 5.3c): read from the workspace catalog,
// each workspace a framed page under its keyed id with its launcher in Quick
// Find, its rail button when it asks for one, each command in Quick Find and
// on the toolbar when it names a group. A refresh changes only what changed.
// The page around them is a real host, registry, keyboard, navbar and rail
// over jsdom; the catalog is a fixture the tests change between refreshes.

beforeAll(() => {
  (globalThis as any).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  (globalThis as any).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  (globalThis as any).cancelAnimationFrame ??= (id: number) => clearTimeout(id);
});

const NEST: PackageRef = { name: '@acme/nest', version: '0.3.0', availability: 'dependency' };
const TOOLS: PackageRef = { name: '@lib/tools', version: '1.0.0', availability: 'library' };

function sheetsWorkspace(over: Partial<WorkspaceCatalogEntry> = {}): WorkspaceCatalogEntry {
  return {
    id: '@acme/nest:sheets',
    title: 'Sheets',
    entry: 'ui/sheets.html',
    slot: 'split',
    icon: 'ui/sheets.svg',
    rail: true,
    commands: [{ id: 'fit', title: 'Fit the sheet', icon: 'ui/fit.svg', shortcut: 'mod+shift+f' }],
    package: NEST,
    permissions: ['scene:read'],
    ...over,
  };
}

function nestCommand(over: Partial<CommandCatalogEntry> = {}): CommandCatalogEntry {
  return {
    id: '@acme/nest:nest',
    title: 'Nest parts',
    tip: 'Nest the parts on sheets',
    icon: 'ui/nest.svg',
    toolbar: 'create',
    shortcut: 'mod+k',
    run: { workspace: '@acme/nest:sheets', args: { sheets: 2 } },
    package: NEST,
    permissions: ['scene:read'],
    ...over,
  };
}

let catalog: WorkspaceCatalog | null;
/** The page around the host: the model file on screen, its scene's kind and facts, and the outputs opened. */
let page: { file: string | null; kind: WorkspaceSceneKind | null; facts: readonly string[] | null; outputs: { id: string; args: unknown }[] };
let container: HTMLDivElement;
let index: ToolIndex;
let shortcuts: ShortcutManager;
let registry: CommandRegistry;
let navbar: Navbar;
let rail: PanelRail;
let host: WorkspaceHost;
let contributed: ContributedWorkspaces;
let quickFind: ReturnType<typeof vi.fn<() => void>>;
/** The documents the workspaces read and wrote through the page, and how often the catalog was put on the page. */
let documents: { reads: string[]; writes: { absPath: string; text: string }[]; applied: number };
/** What each opening of the page's part picker asked for; the user chooses {@link PICK}. */
let partsAsked: PartPickRequest[];
/** The pictures of the model on screen the workspaces asked the page for, and how often they read its parameters. */
let model: { pictures: unknown[]; parameterReads: number };
/** The packages the page bound its package data store to, one a workspace granted files; and what each bound store was asked. */
let data: { bound: string[]; calls: { package: string; op: string; scope: string; path: string }[] };
/** The page's kinds of file (WP D3), the files it was asked to make, and the tabs it opened. */
let kinds: { list: { id: string; suffix: string; role: string }[]; made: { path: string; text: string }[]; opened: string[] };
const PICK: PartPick = { absPath: '/ws/parts/bracket.part.js', path: 'parts/bracket.part.js', exportName: 'bracket', kind: 'part', name: 'Bracket', quantity: 2 };

const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const MEMORY_KEY = 'fluidcad.workspace:@acme/nest:sheets:/ws';

/** Read the catalog as it is now, and let the remembered state come in. */
async function refresh(): Promise<void> {
  await contributed.refresh();
  await settle();
}

/** Build the page: the keyboard with the app's own keys, the toolbar's app groups, the rail, the host. */
function build(): void {
  container = document.createElement('div');
  const scene = document.createElement('div');
  container.appendChild(scene);
  document.body.appendChild(container);
  index = new ToolIndex();
  shortcuts = new ShortcutManager({ timeout: 50 });
  // The page's own Quick Find key, bound on the manager directly as main.ts does.
  quickFind = vi.fn<() => void>();
  shortcuts.register('s', quickFind);
  registry = new CommandRegistry({ index, reserved: PAGE_RESERVED_SHORTCUTS });
  registry.bindShortcuts(shortcuts);
  shortcuts.enable();
  navbar = new Navbar(container);
  const create = navbar.addGroup('create', { immune: true });
  create.appendChild(Object.assign(document.createElement('button'), { textContent: 'Extrude' }));
  navbar.addGroup('modify');
  navbar.addGroup('assembly-insert', { mode: 'assembly' });
  navbar.addGroup('sketch', { visible: false, exclusive: true });
  let bug = false;
  rail = new PanelRail(container, {
    onToggleTree: () => {},
    isTreeVisible: () => false,
    onToggleBugReport: () => { bug = !bug; },
    isBugReportOpen: () => bug,
  });
  host = new WorkspaceHost({
    container,
    scene,
    highlight: { draw: () => {} },
    sceneKind: () => page.kind,
    sceneFacts: () => page.facts,
    projectKey: async () => '/ws',
    commands: registry,
    rail,
    openOutput: (id, args) => void page.outputs.push({ id, args }),
  });
  contributed = new ContributedWorkspaces(host, registry, {
    fetchCatalog: async () => (catalog ? structuredClone(catalog) : null),
    pageUrl: packageUiUrl,
    iconUrl: (key, packagePath, ref) => workspaceAssetUrl(key, packagePath, ref?.version),
    relativePath: absPath => ContributedWorkspaces.relativeTo('/ws', absPath),
    sceneFile: () => page.file,
    sceneKind: () => page.kind,
    sceneFacts: () => page.facts,
    openOutput: (id, args) => void page.outputs.push({ id, args }),
    toolbar: new PackageToolbar(navbar, registry),
    documents: {
      read: async (absPath) => {
        documents.reads.push(absPath);
        return '{}';
      },
      write: async (absPath, text) => void documents.writes.push({ absPath, text }),
    },
    parts: {
      picking: () => false,
      pick: (request) => {
        partsAsked.push(request);
        return { result: Promise.resolve([PICK]), cancel: () => {} };
      },
      describe: async () => ({ unit: 'mm', parameters: [], configurations: [], thumbnail: null }),
    },
    model: {
      picture: async (request) => {
        model.pictures.push(request);
        return 'data:image/png;base64,iVBORw0KGgo=';
      },
      parameters: async () => {
        model.parameterReads += 1;
        return { file: '/ws/a.part.js', kind: 'part', unit: 'mm', params: [], configurations: null, globals: null };
      },
    },
    data: {
      bind: (name) => {
        data.bound.push(name);
        return {
          list: async (scope, dir) => {
            data.calls.push({ package: name, op: 'list', scope, path: dir });
            return [];
          },
          read: async (scope, path) => {
            data.calls.push({ package: name, op: 'read', scope, path });
            return { type: 'application/json', text: '{}' };
          },
          write: async (scope, path) => void data.calls.push({ package: name, op: 'write', scope, path }),
          remove: async (scope, path) => void data.calls.push({ package: name, op: 'remove', scope, path }),
        };
      },
    },
    documentKinds: {
      list: () => kinds.list,
      create: async (path, text) => {
        kinds.made.push({ path, text });
        return { path, absPath: `/ws/${path}` };
      },
      open: (absPath) => void kinds.opened.push(absPath),
    },
    onApplied: () => {
      documents.applied += 1;
    },
  });
}

const press = (key: string, init: KeyboardEventInit = {}) =>
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
const workspaceOf = () => contributed.workspace('@acme/nest:sheets');
const frame = () => workspaceOf()?.surface.root.querySelector<HTMLIFrameElement>('[data-ref="frame"]') ?? null;
const railButton = (id = '@acme/nest:sheets') => container.querySelector<HTMLButtonElement>(`[data-ref="rail-workspaces"] [data-workspace="${id}"]`);
const toolbarButton = (id = 'command:@acme/nest:nest') => container.querySelectorAll<HTMLButtonElement>(`[data-command="${id}"]`);
const launcher = () => registry.get('workspace:@acme/nest:sheets');

beforeEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  page = { file: '/ws/a.part.js', kind: 'part', facts: ['sheetMetal'], outputs: [] };
  catalog = { workspaces: [sheetsWorkspace()], commands: [nestCommand()] };
  documents = { reads: [], writes: [], applied: 0 };
  partsAsked = [];
  model = { pictures: [], parameterReads: 0 };
  data = { bound: [], calls: [] };
  kinds = {
    list: [
      { id: 'part', suffix: '.part.js', role: 'model' },
      { id: '@acme/nest:job', suffix: '.job.json', role: 'document' },
      { id: '@acme/gears:quote', suffix: '.quote.json', role: 'document' },
      { id: '@acme/nest:helper', suffix: '.helper.js', role: 'module' },
    ],
    made: [],
    opened: [],
  };
  build();
});

afterEach(() => {
  shortcuts.destroy();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  localStorage.clear();
});

describe('a package\'s workspace on the page', () => {
  it('is registered under its keyed id, its title bar buttons drawn from its icons, its launcher in Quick Find under the package\'s name', async () => {
    await refresh();
    const workspace = workspaceOf()!;
    expect(workspace.spec.id).toBe('@acme/nest:sheets');
    expect(workspace.spec.package).toBe('@acme/nest');
    expect(workspace.isOpen).toBe(false);

    const tool = index.get('workspace:@acme/nest:sheets')!;
    expect(tool.label).toBe('Sheets');
    expect(tool.bench).toBe('@acme/nest');
    expect(tool.iconSrc).toBe('api/workspaces/asset?workspace=%40acme%2Fnest%3Asheets&path=ui%2Fsheets.svg&v=0.3.0');
    expect(tool.isAvailable()).toBe(true);

    // The launcher toggles it, beside the model, on the package's page.
    tool.run();
    expect(workspace.isOpen).toBe(true);
    expect(launcher()!.pressed).toBe(true);
    expect(frame()!.getAttribute('src')).toBe('api/package-ui/@acme/nest/0.3.0/sheets.html');
    const fit = workspace.surface.root.querySelector<HTMLButtonElement>('[data-ref="fit"]')!;
    const img = fit.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('api/workspaces/asset?workspace=%40acme%2Fnest%3Asheets&path=ui%2Ffit.svg&v=0.3.0');
    expect(img.alt).toBe('');
    expect(fit.querySelector('svg')).toBeNull();
    // Its buttons are commands named after it, in Quick Find while it is open.
    expect(registry.get('@acme/nest:sheets.fit')!.spec.package).toBe('@acme/nest');
    tool.run();
    expect(workspace.isOpen).toBe(false);
    expect(launcher()!.pressed).toBe(false);
  });

  it('has a button in the side rail when it asks, after the app\'s and before the bug report, toggling it as its launcher does', async () => {
    await refresh();
    const button = railButton()!;
    expect(button.getAttribute('aria-label')).toBe('Sheets (@acme/nest)');
    expect(button.querySelector('img')!.getAttribute('src')).toContain('path=ui%2Fsheets.svg');
    const labels = [...container.querySelectorAll<HTMLButtonElement>('button[aria-label]')].map(b => b.getAttribute('aria-label'));
    expect(labels.slice(-2)).toEqual(['Sheets (@acme/nest)', 'Report a bug']);
    button.click();
    expect(workspaceOf()!.isOpen).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    // Closed by its launcher: the rail's latch follows.
    launcher()!.run();
    expect(button.getAttribute('aria-pressed')).toBe('false');

    // Without `rail`, no button.
    catalog = { workspaces: [sheetsWorkspace({ rail: undefined })], commands: [] };
    await refresh();
    expect(railButton()).toBeNull();
  });

  it('a top-level command opens its workspace with the command and its arguments; one of an output opens the Export dialog', async () => {
    catalog!.commands.push(nestCommand({ id: '@acme/nest:dxf', title: 'Export DXF', toolbar: undefined, shortcut: undefined, run: { output: 'dxf', args: { layer: 'cut' } } }));
    await refresh();
    const open = vi.spyOn(workspaceOf()!, 'open');
    registry.get('command:@acme/nest:nest')!.run();
    expect(open).toHaveBeenCalledWith({ command: 'nest', args: { sheets: 2 } });
    expect(workspaceOf()!.isOpen).toBe(true);
    index.get('command:@acme/nest:dxf')!.run();
    expect(page.outputs).toEqual([{ id: 'dxf', args: { layer: 'cut' } }]);
  });

  it('a workspace of the project\'s own package is served from its ui/ folder, and has a Reload button that loads the page again', async () => {
    catalog = { workspaces: [sheetsWorkspace({ id: 'my-shop:sheets', package: null })], commands: [] };
    await refresh();
    const workspace = contributed.workspace('my-shop:sheets')!;
    workspace.open();
    const first = workspace.surface.root.querySelector<HTMLIFrameElement>('[data-ref="frame"]')!;
    expect(first.getAttribute('src')).toBe('api/package-ui/project/sheets.html');
    expect(index.get('workspace:my-shop:sheets')!.iconSrc).toBe('api/workspaces/asset?workspace=my-shop%3Asheets&path=ui%2Fsheets.svg');
    const reload = workspace.surface.root.querySelector<HTMLButtonElement>('[data-ref="fluidcad:reload"]')!;
    expect(reload).not.toBeNull();
    reload.click();
    const second = workspace.surface.root.querySelector<HTMLIFrameElement>('[data-ref="frame"]')!;
    expect(second).not.toBe(first);
    expect(second.getAttribute('src')).toBe('api/package-ui/project/sheets.html');
    // An installed package's workspace has none: its page is the version it was packed with.
    catalog = { workspaces: [sheetsWorkspace()], commands: [] };
    await refresh();
    expect(workspaceOf()!.surface.root.querySelector('[data-ref="fluidcad:reload"]')).toBeNull();
  });
});

describe('a package\'s title bar buttons (WP A3)', () => {
  it('a button declared hidden starts hidden, until its page shows it; its label shows beside its icon', async () => {
    catalog = {
      workspaces: [sheetsWorkspace({
        commands: [
          { id: 'fit', title: 'Fit the sheet', icon: 'ui/fit.svg' },
          { id: 'shown', title: 'Nest what is on screen', label: 'On screen', icon: 'ui/shown.svg', hidden: true },
        ],
      })],
      commands: [],
    };
    await refresh();
    const workspace = workspaceOf()!;
    const button = (id: string) => workspace.surface.root.querySelector<HTMLButtonElement>(`[data-ref="${id}"]`)!;
    expect(button('shown').classList.contains('hidden')).toBe(true);
    expect(registry.get('@acme/nest:sheets.shown')!.hidden).toBe(true);
    workspace.open();
    expect(button('shown').classList.contains('hidden')).toBe(true);
    expect(button('fit').classList.contains('hidden')).toBe(false);
    // The page shows it with command.set.
    const own = frame()!.contentWindow!;
    const sent: any[] = [];
    vi.spyOn(own, 'postMessage').mockImplementation(((data: unknown) => void sent.push(data)) as typeof own.postMessage);
    const say = (data: object) => window.dispatchEvent(new MessageEvent('message', { data: { channel: 'fluidcad-frame', version: 1, ...data }, source: own }));
    say({ type: 'hello', api: 1 });
    expect(button('shown').classList.contains('hidden')).toBe(true);
    const token = sent.find(message => message.type === 'init').token;
    say({ type: 'request', id: 1, token, method: 'command.set', params: { id: 'shown', hidden: false } });
    expect(sent.find(message => message.type === 'response')).toMatchObject({ id: 1, ok: true });
    expect(button('shown').classList.contains('hidden')).toBe(false);
    expect(registry.get('@acme/nest:sheets.shown')!.hidden).toBe(false);
    expect(button('shown').querySelector('[data-ref="label"]')!.textContent).toBe('On screen');
    expect(button('fit').querySelector('[data-ref="label"]')).toBeNull();
  });
});

describe('the pages of the project\'s own package, edited (WP A3)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('load again on a change under ui/, once the changes have settled, as Reload does', async () => {
    catalog = { workspaces: [sheetsWorkspace({ id: 'my-shop:sheets', package: null })], commands: [] };
    await refresh();
    const workspace = contributed.workspace('my-shop:sheets')!;
    const frameOf = () => workspace.surface.root.querySelector<HTMLIFrameElement>('[data-ref="frame"]');
    workspace.open();
    const first = frameOf()!;
    vi.useFakeTimers();
    // A build writing the page writes several files: one load, once they have settled.
    contributed.fileChanged('ui/index.html');
    contributed.fileChanged('ui/assets/index-a1.js');
    vi.advanceTimersByTime(ContributedWorkspaces.RELOAD_DELAY_MS - 1);
    expect(frameOf()).toBe(first);
    contributed.fileChanged('ui/assets/index-b2.css');
    vi.advanceTimersByTime(ContributedWorkspaces.RELOAD_DELAY_MS - 1);
    expect(frameOf()).toBe(first);
    vi.advanceTimersByTime(1);
    const second = frameOf()!;
    expect(second).not.toBe(first);
    expect(second.getAttribute('src')).toBe('api/package-ui/project/sheets.html');
    vi.advanceTimersByTime(ContributedWorkspaces.RELOAD_DELAY_MS * 2);
    expect(frameOf()).toBe(second);
    // A file elsewhere is not the page's.
    contributed.fileChanged('parts/bracket.part.js');
    contributed.fileChanged('app/ui/main.tsx');
    vi.advanceTimersByTime(ContributedWorkspaces.RELOAD_DELAY_MS);
    expect(frameOf()).toBe(second);
    // Closed, it has no page to load: it builds a new one when it opens.
    workspace.setOpen(false);
    contributed.fileChanged('ui/index.html');
    vi.advanceTimersByTime(ContributedWorkspaces.RELOAD_DELAY_MS);
    expect(workspace.isOpen).toBe(false);
    expect(frameOf()).toBeNull();
  });

  it('leave an installed package\'s workspace as it is: its page is the version that was packed, and read-only', async () => {
    catalog = { workspaces: [sheetsWorkspace(), sheetsWorkspace({ id: 'my-shop:list', title: 'List', package: null, rail: undefined, commands: [] })], commands: [] };
    await refresh();
    workspaceOf()!.open();
    const first = frame()!;
    vi.useFakeTimers();
    contributed.fileChanged('ui/sheets.html');
    vi.advanceTimersByTime(ContributedWorkspaces.RELOAD_DELAY_MS);
    expect(frame()).toBe(first);
    expect(contributed.workspace('my-shop:list')!.isOpen).toBe(false);
  });
});

describe('a refresh', () => {
  it('that changes nothing touches nothing: the open workspace keeps its frame and its state, the buttons stay the same', async () => {
    await refresh();
    workspaceOf()!.open();
    const before = {
      frame: frame(),
      workspace: workspaceOf(),
      launcher: launcher(),
      command: registry.get('command:@acme/nest:nest'),
      toolbar: toolbarButton()[0],
      rail: railButton(),
    };
    expect(before.frame).not.toBeNull();
    await refresh();
    await refresh();
    expect(frame()).toBe(before.frame);
    expect(workspaceOf()).toBe(before.workspace);
    expect(launcher()).toBe(before.launcher);
    expect(registry.get('command:@acme/nest:nest')).toBe(before.command);
    expect(toolbarButton()[0]).toBe(before.toolbar);
    expect(railButton()).toBe(before.rail);
    expect(workspaceOf()!.isOpen).toBe(true);
  });

  it('with a new version replaces the workspace, which opens again where it was', async () => {
    await refresh();
    workspaceOf()!.open();
    const old = workspaceOf();
    const oldFrame = frame();
    catalog = {
      workspaces: [sheetsWorkspace({ package: { ...NEST, version: '0.4.0' } })],
      commands: [nestCommand({ package: { ...NEST, version: '0.4.0' } })],
    };
    await refresh();
    expect(workspaceOf()).not.toBe(old);
    expect(oldFrame!.isConnected).toBe(false);
    expect(workspaceOf()!.isOpen).toBe(true);
    expect(frame()!.getAttribute('src')).toBe('api/package-ui/@acme/nest/0.4.0/sheets.html');
    expect(toolbarButton()).toHaveLength(1);
    expect(toolbarButton()[0].querySelector('img')!.getAttribute('src')).toContain('v=0.4.0');
    expect(container.querySelectorAll('[data-ref="rail-workspaces"] [data-workspace]')).toHaveLength(1);
  });

  it('with the package gone takes off its workspace, launcher, commands, toolbar buttons, rail button and keys, with no reload', async () => {
    catalog!.commands.push(nestCommand({ id: '@acme/nest:mark', title: 'Mark', toolbar: 'Nesting', shortcut: 'mod+alt+m', context: undefined }));
    await refresh();
    workspaceOf()!.open();
    const own = PackageToolbar.ownGroupKey('@acme/nest', 'Nesting', 'part');
    expect(navbar.getGroup(own)).not.toBeNull();
    expect(shortcuts.bindings()).toEqual(expect.arrayContaining(['mod+k', 'mod+shift+f', 'mod+alt+m']));
    const nest = vi.fn();
    vi.spyOn(registry.get('command:@acme/nest:nest')!, 'run').mockImplementation(nest);

    catalog = { workspaces: [], commands: [] };
    await refresh();
    expect(workspaceOf()).toBeNull();
    expect(container.querySelector('[data-ref="frame"]')).toBeNull();
    for (const id of ['workspace:@acme/nest:sheets', '@acme/nest:sheets.fit', 'command:@acme/nest:nest', 'command:@acme/nest:mark']) {
      expect(registry.get(id)).toBeUndefined();
      expect(index.get(id)).toBeNull();
    }
    expect(container.querySelector('[data-command]')).toBeNull();
    expect(navbar.getGroup(own)).toBeNull();
    expect(navbar.getGroup(PackageToolbar.ownGroupKey('@acme/nest', 'Nesting', 'assembly'))).toBeNull();
    expect(railButton()).toBeNull();
    expect(container.querySelector<HTMLElement>('[data-ref="rail-workspaces"]')!.classList.contains('hidden')).toBe(true);
    expect(shortcuts.bindings()).toEqual(['s']);
    press('k', { ctrlKey: true });
    expect(nest).not.toHaveBeenCalled();
  });

  it('that cannot read the catalog leaves the page as it is, and only the last one asked for lands', async () => {
    await refresh();
    catalog = null;
    await refresh();
    expect(workspaceOf()).not.toBeNull();

    // Two refreshes in flight: the first answers last, and is dropped.
    let first!: (value: WorkspaceCatalog) => void;
    const answers = [
      new Promise<WorkspaceCatalog>(resolve => { first = resolve; }),
      Promise.resolve<WorkspaceCatalog>({ workspaces: [], commands: [] }),
    ];
    (contributed as any).deps.fetchCatalog = () => answers.shift();
    const slow = contributed.refresh();
    await contributed.refresh();
    first({ workspaces: [sheetsWorkspace()], commands: [nestCommand()] });
    await slow;
    expect(workspaceOf()).toBeNull();
  });
});

describe('what a workspace waits on', () => {
  it('its launcher, its commands, its toolbar and rail buttons are off while the scene lacks its fact, saying why', async () => {
    catalog = { workspaces: [sheetsWorkspace({ when: 'sheetMetal', whenMissing: 'Open a sheet metal part to nest it.' })], commands: [nestCommand()] };
    page.facts = [];
    await refresh();
    host.handleSceneRendered({ rows: [], filePath: '/ws/a.fluid.js', complete: true });
    const reason = 'Open a sheet metal part to nest it.';
    expect(launcher()!.blocked).toBe(reason);
    expect(registry.get('command:@acme/nest:nest')!.blocked).toBe(reason);
    const button = toolbarButton()[0];
    expect(button.disabled).toBe(true);
    expect(button.parentElement!.dataset.tip).toBe(reason);
    expect(railButton()!.getAttribute('aria-disabled')).toBe('true');
    railButton()!.click();
    expect(workspaceOf()!.isOpen).toBe(false);

    page.facts = ['sheetMetal'];
    host.handleSceneRendered({ rows: [], filePath: '/ws/a.fluid.js', complete: true });
    expect(launcher()!.blocked).toBeNull();
    expect(registry.get('command:@acme/nest:nest')!.blocked).toBeNull();
    expect(toolbarButton()[0].disabled).toBe(false);
    expect(toolbarButton()[0].parentElement!.dataset.tip).toBe('Nest the parts on sheets');
    expect(railButton()!.hasAttribute('aria-disabled')).toBe(false);
  });

  it('a package that can\'t be used here is listed, off, saying why, and has no workspace', async () => {
    const problem = '@acme/nest needs a newer FluidCAD.';
    catalog = { workspaces: [sheetsWorkspace({ problem })], commands: [nestCommand({ problem })] };
    await refresh();
    expect(workspaceOf()).toBeNull();
    expect(launcher()!.blocked).toBe(problem);
    expect(index.get('workspace:@acme/nest:sheets')!.disabledReason!()).toBe(problem);
    expect(registry.get('command:@acme/nest:nest')!.blocked).toBe(problem);
    expect(railButton()).toBeNull();
    expect(toolbarButton()[0].disabled).toBe(true);
  });
});

describe('a refresh never throws', () => {
  it('a workspace the page cannot take is listed, off, saying so; the rest of the catalog still lands', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const register = host.register.bind(host);
    vi.spyOn(host, 'register').mockImplementation(((spec: any, module: any) => {
      if (spec.id === '@acme/nest:sheets') {
        throw new Error('no room');
      }
      return register(spec, module);
    }) as typeof host.register);
    catalog!.workspaces.push(sheetsWorkspace({ id: '@acme/nest:other', title: 'Other' }));
    await expect(contributed.refresh()).resolves.toBeUndefined();
    expect(workspaceOf()).toBeNull();
    expect(launcher()!.blocked).toBe('Sheets could not be added to the page.');
    expect(registry.get('command:@acme/nest:nest')!.blocked).toBe('Sheets could not be added to the page.');
    expect(contributed.workspace('@acme/nest:other')).not.toBeNull();
  });
});

describe('a package\'s titles and pictures', () => {
  it('are text and image sources, never markup', async () => {
    const evil = '<img src=x onerror="window.pwned=1">Sheets';
    catalog = {
      workspaces: [sheetsWorkspace({ title: evil, commands: [{ id: 'fit', title: '<b>Fit</b>', label: '<i>Fit</i>', icon: 'ui/"><svg onload=1>.svg' }] })],
      commands: [nestCommand({ title: '<script>1</script>Nest', tip: '<u>tip</u>' })],
    };
    await refresh();
    workspaceOf()!.open();
    expect(document.querySelectorAll('img[src="x"], b, i, u, script, svg[onload]')).toHaveLength(0);
    expect(workspaceOf()!.surface.root.textContent).toContain(evil);
    expect(index.get('workspace:@acme/nest:sheets')!.label).toBe(evil);
    expect(railButton()!.getAttribute('aria-label')).toBe(`${evil} (@acme/nest)`);
    const button = toolbarButton()[0];
    expect(button.textContent).toBe('<script>1</script>Nest');
    expect(button.parentElement!.dataset.tip).toBe('<u>tip</u>');
    const fit = workspaceOf()!.surface.root.querySelector<HTMLButtonElement>('[data-ref="fit"]')!;
    expect(fit.querySelectorAll('img')).toHaveLength(1);
    expect(fit.querySelector('img')!.getAttribute('src')).toContain(`&${new URLSearchParams({ path: 'ui/"><svg onload=1>.svg' })}&`);
    expect((window as any).pwned).toBeUndefined();
  });
});

describe('a command\'s toolbar button', () => {
  it('naming an app group goes at the end of it, on that group\'s bench only, and follows the command', async () => {
    catalog!.commands.push(
      nestCommand({ id: '@acme/nest:place', title: 'Place', toolbar: 'insert', shortcut: undefined, context: undefined }),
      // A part group, for a command of the assembly bench only: no button.
      nestCommand({ id: '@acme/nest:never', title: 'Never', toolbar: 'modify', shortcut: undefined, context: 'assembly' }),
    );
    await refresh();
    const end = navbar.groupEnd('create')!;
    const [nest] = toolbarButton();
    expect(end.contains(nest)).toBe(true);
    expect(end.previousElementSibling!.textContent).toBe('Extrude');
    expect(nest.querySelector('img')!.getAttribute('src')).toBe('api/workspaces/asset?workspace=%40acme%2Fnest%3Anest&path=ui%2Fnest.svg&v=0.3.0');
    expect(navbar.groupEnd('assembly-insert')!.contains(toolbarButton('command:@acme/nest:place')[0])).toBe(true);
    expect(toolbarButton('command:@acme/nest:never')).toHaveLength(0);

    nest.click();
    expect(workspaceOf()!.isOpen).toBe(true);
    const handle = registry.get('command:@acme/nest:nest')!;
    handle.setHidden(true);
    expect(nest.parentElement!.classList.contains('hidden')).toBe(true);
    handle.setHidden(false);
    handle.setEnabled(false);
    expect(nest.disabled).toBe(true);
  });

  it('naming another group makes the package\'s own, one per package and name, after the app\'s, gone with its last button', async () => {
    catalog = {
      workspaces: [sheetsWorkspace()],
      commands: [
        nestCommand({ id: '@acme/nest:a', title: 'A', toolbar: 'Nesting', shortcut: undefined, context: 'part' }),
        nestCommand({ id: '@acme/nest:b', title: 'B', toolbar: 'Nesting', shortcut: undefined, context: 'part' }),
        nestCommand({ id: '@lib/tools:a', title: 'Other A', toolbar: 'Nesting', shortcut: undefined, context: 'part', package: TOOLS, run: { output: 'x' } }),
        // A name of the app's that this page has no group for: the package's own.
        nestCommand({ id: '@acme/nest:c', title: 'C', toolbar: 'surfaces', shortcut: undefined, context: 'part' }),
      ],
    };
    await refresh();
    const mine = navbar.getGroup(PackageToolbar.ownGroupKey('@acme/nest', 'Nesting', 'part'))!;
    const theirs = navbar.getGroup(PackageToolbar.ownGroupKey('@lib/tools', 'Nesting', 'part'))!;
    expect(mine).not.toBe(theirs);
    expect([...mine.querySelectorAll<HTMLButtonElement>('[data-command]')].map(b => b.textContent)).toEqual(['A', 'B']);
    expect(theirs.querySelectorAll('[data-command]')).toHaveLength(1);
    expect(mine.dataset.package).toBe('@acme/nest');
    // After the app's groups, and only on the bench the commands are for.
    const track = navbar.getGroup('create')!.parentElement!;
    const order = [...track.children];
    expect(order.indexOf(mine)).toBeGreaterThan(order.indexOf(navbar.getGroup('assembly-insert')!));
    expect(navbar.getGroup(PackageToolbar.ownGroupKey('@acme/nest', 'Nesting', 'assembly'))).toBeNull();
    navbar.setMode('assembly');
    expect(mine.classList.contains('hidden')).toBe(true);
    navbar.setMode('part');
    expect(mine.classList.contains('hidden')).toBe(false);
    expect(navbar.getGroup(PackageToolbar.ownGroupKey('@acme/nest', 'surfaces', 'part'))).not.toBeNull();

    // One button left: the group stays; none, it goes.
    catalog.commands = catalog.commands.filter(command => command.id !== '@acme/nest:a');
    await refresh();
    expect(navbar.getGroup(PackageToolbar.ownGroupKey('@acme/nest', 'Nesting', 'part'))).toBe(mine);
    catalog.commands = catalog.commands.filter(command => command.id !== '@acme/nest:b');
    await refresh();
    expect(navbar.getGroup(PackageToolbar.ownGroupKey('@acme/nest', 'Nesting', 'part'))).toBeNull();
    expect(navbar.getGroup(PackageToolbar.ownGroupKey('@lib/tools', 'Nesting', 'part'))).toBe(theirs);
  });
});

describe('a package\'s shortcuts', () => {
  it('lose to the app\'s keys, bound or reserved, are left unbound saying why, and the command stays reachable', async () => {
    catalog!.commands.push(
      nestCommand({ id: '@acme/nest:new', title: 'New sheet', toolbar: undefined, shortcut: 'mod+shift+n' }),
      nestCommand({ id: '@acme/nest:search', title: 'Search sheets', toolbar: undefined, shortcut: 's' }),
    );
    await refresh();
    expect(registry.get('command:@acme/nest:new')!.shortcutUnbound).toBe('Ctrl+Shift+N is not bound: FluidCAD uses it.');
    expect(index.get('command:@acme/nest:search')!.shortcutUnbound!()).toBe('s is not bound: FluidCAD uses it.');
    expect(registry.get('command:@acme/nest:nest')!.shortcutUnbound).toBeNull();
    press('s');
    expect(quickFind).toHaveBeenCalledTimes(1);
    index.get('command:@acme/nest:search')!.run();
    expect(workspaceOf()!.isOpen).toBe(true);

    // The app binds the package's keys after it did: the package's give way, nothing throws.
    expect(() => registry.register({ id: 'part:knife', title: 'Knife', shortcut: 'mod+k' }, () => {})).not.toThrow();
    expect(registry.get('command:@acme/nest:nest')!.shortcutUnbound).toBe('Ctrl+K is not bound: FluidCAD uses it.');
  });

  it('between packages, the catalog\'s order decides: the pins, then the library\'s, then the project\'s own', async () => {
    const own = (id: string): CommandCatalogEntry => nestCommand({ id, toolbar: undefined, shortcut: 'mod+j', run: { output: 'x' } });
    catalog = {
      workspaces: [],
      commands: [
        { ...own('my-shop:go'), package: null },
        { ...own('@lib/tools:go'), package: TOOLS },
        { ...own('@acme/nest:go'), package: NEST },
      ],
    };
    expect(ContributedWorkspaces.packageOrder(catalog)).toEqual(['@acme/nest', '@lib/tools', 'my-shop']);
    await refresh();
    expect(registry.get('command:@acme/nest:go')!.shortcutUnbound).toBeNull();
    expect(registry.get('command:@lib/tools:go')!.shortcutUnbound).toBe('Ctrl+J is not bound: @acme/nest uses it.');
    expect(registry.get('command:my-shop:go')!.shortcutUnbound).toBe('Ctrl+J is not bound: @acme/nest uses it.');

    // The pin goes: the library's package has the keys.
    catalog.commands = catalog.commands.filter(command => command.package !== NEST);
    await refresh();
    expect(registry.get('command:@lib/tools:go')!.shortcutUnbound).toBeNull();
    expect(registry.get('command:my-shop:go')!.shortcutUnbound).toBe('Ctrl+J is not bound: @lib/tools uses it.');
  });
});

describe('the host', () => {
  it('reopens a workspace left open last session, though it registers late, once the scene is rendered', async () => {
    localStorage.setItem(MEMORY_KEY, JSON.stringify({ open: true, ratio: 0.6, stackedRatio: 0.5, state: {} }));
    // The page reloads: the scene renders before the catalog answers.
    host.handleSceneRendered({ rows: [], filePath: '/ws/a.fluid.js', complete: true });
    await refresh();
    expect(workspaceOf()!.isOpen).toBe(true);
    expect(frame()).not.toBeNull();
    expect(railButton()!.getAttribute('aria-pressed')).toBe('true');
  });

  it('reopens it too when the catalog answers before the first render', async () => {
    localStorage.setItem(MEMORY_KEY, JSON.stringify({ open: true, ratio: 0.6, stackedRatio: 0.5, state: {} }));
    page.kind = null;
    page.facts = null;
    catalog = { workspaces: [sheetsWorkspace({ scenes: ['part'] })], commands: [] };
    await refresh();
    expect(workspaceOf()!.isOpen).toBe(false);
    page.kind = 'part';
    page.facts = [];
    host.handleSceneRendered({ rows: [], filePath: '/ws/a.fluid.js', complete: true });
    expect(workspaceOf()!.isOpen).toBe(true);
  });

  it('keeps one workspace in the split slot: the agent\'s page and a package\'s workspace take turns', async () => {
    const page = host.register(HTML_WORKSPACE, { mount: () => ({}) });
    await refresh();
    page.open();
    workspaceOf()!.open();
    expect(page.isOpen).toBe(false);
    expect(workspaceOf()!.isOpen).toBe(true);
    page.open();
    expect(workspaceOf()!.isOpen).toBe(false);
    expect(railButton()!.getAttribute('aria-pressed')).toBe('false');
  });

  // WP 5.9: a package's split workspace belongs to the model it was opened beside.
  it('belongs to the model it was opened beside: its launcher, rail button and frame follow the model on screen', async () => {
    const show = (filePath: string) => host.handleSceneRendered({ rows: [], filePath, complete: true });
    await refresh();
    show('/ws/a.part.js');
    registry.get('command:@acme/nest:nest')!.run();
    expect(workspaceOf()!.isOpen).toBe(true);
    expect(JSON.parse(localStorage.getItem(MEMORY_KEY)!)).toMatchObject({ files: ['a.part.js'] });
    show('/ws/b.part.js');
    expect(workspaceOf()!.isOpen).toBe(false);
    // Hidden, it runs none of the package's code.
    expect(frame()).toBeNull();
    expect(launcher()!.pressed).toBe(false);
    expect(railButton()!.getAttribute('aria-pressed')).toBe('false');
    show('/ws/a.part.js');
    expect(workspaceOf()!.isOpen).toBe(true);
    expect(frame()).not.toBeNull();
    expect(launcher()!.pressed).toBe(true);
    expect(railButton()!.getAttribute('aria-pressed')).toBe('true');
    // A new version replaces the workspace: it is still open on its model.
    catalog = { workspaces: [sheetsWorkspace({ package: { ...NEST, version: '0.4.0' } })], commands: [] };
    await refresh();
    expect(workspaceOf()!.isOpen).toBe(true);
    show('/ws/b.part.js');
    expect(workspaceOf()!.isOpen).toBe(false);
  });

  it('one that declares follows: project stays open whatever model is on screen, and its memory names no model (WP F3)', async () => {
    const show = (filePath: string) => host.handleSceneRendered({ rows: [], filePath, complete: true });
    catalog = { workspaces: [sheetsWorkspace({ follows: 'project' })], commands: [] };
    await refresh();
    expect(workspaceOf()!.spec.follows).toBe('project');
    show('/ws/bench.part.js');
    launcher()!.run();
    expect(workspaceOf()!.isOpen).toBe(true);
    show('/ws/other.part.js');
    expect(workspaceOf()!.isOpen).toBe(true);
    expect(frame()).not.toBeNull();
    expect(JSON.parse(localStorage.getItem(MEMORY_KEY)!)).toMatchObject({ open: true });
    expect(JSON.parse(localStorage.getItem(MEMORY_KEY)!)).not.toHaveProperty('files');
    // Left out, it follows the model.
    catalog = { workspaces: [sheetsWorkspace()], commands: [] };
    await refresh();
    expect(workspaceOf()!.spec).not.toHaveProperty('follows');
  });
});

describe('a package\'s workspace a document opens (WP 4.3)', () => {
  const REPORT_WORKSPACE = (): WorkspaceCatalogEntry => ({
    id: '@acme/nest:report', title: 'Cut report', entry: 'ui/report.html', slot: 'full', package: NEST, permissions: [],
  });

  it('a full workspace, registered under its keyed id, is opened by its document\'s tab; a command that names it stays off', async () => {
    catalog = {
      workspaces: [sheetsWorkspace(), REPORT_WORKSPACE()],
      commands: [nestCommand({ id: '@acme/nest:report', title: 'Open the report', run: { workspace: '@acme/nest:report' }, toolbar: undefined, shortcut: undefined })],
    };
    await refresh();
    expect(documents.applied).toBe(1);
    const report = contributed.workspace('@acme/nest:report')!;
    expect(registry.get('workspace:@acme/nest:report')).toBeUndefined();
    expect(registry.get('command:@acme/nest:report')!.blocked).toBe('Cut report opens with a document of its kind.');
    const args = { document: 'cuts/a.report.js', subject: null };
    expect(host.openForDocument({ workspace: '@acme/nest:report', subject: 'none' }, '/ws/cuts/a.report.js', args)).toBe(true);
    expect(report.isOpen).toBe(true);
    expect(report.surface.root.querySelector('[data-ref="frame"]')!.getAttribute('src')).toBe('api/package-ui/@acme/nest/0.3.0/report.html');
    host.leaveDocument();
    expect(report.isOpen).toBe(false);
  });

  it('a split workspace keeps its launcher, and its document\'s tab opens it beside the model on the document, which its frame reads through the page', async () => {
    await refresh();
    const workspace = workspaceOf()!;
    expect(host.openForDocument({ workspace: '@acme/nest:sheets', subject: 'field' }, '/ws/cuts/a.job.json', { document: 'cuts/a.job.json', subject: 'a.part.js' })).toBe(false);
    expect(workspace.isOpen).toBe(true);
    expect(launcher()!.pressed).toBe(true);
    expect(workspace.instance.frame).not.toBeNull();
    // The launcher closes it while the document holds it, and opens it again on the document.
    launcher()!.run();
    expect(workspace.isOpen).toBe(false);
    launcher()!.run();
    expect(workspace.isOpen).toBe(true);
    host.leaveDocument();
    expect(workspace.isOpen).toBe(false);
    expect(localStorage.getItem(MEMORY_KEY)).toBeNull();
  });
});

describe('a package\'s files, for a workspace granted files (WP D2)', () => {
  /** Open the workspace of `key`, greet its frame, and list a folder; answers what the frame was told. */
  async function list(key: string): Promise<any[]> {
    const workspace = contributed.workspace(key)!;
    workspace.open();
    const own = workspace.surface.root.querySelector<HTMLIFrameElement>('[data-ref="frame"]')!.contentWindow!;
    const sent: any[] = [];
    vi.spyOn(own, 'postMessage').mockImplementation(((message: unknown) => void sent.push(message)) as typeof own.postMessage);
    const say = (message: object) => window.dispatchEvent(new MessageEvent('message', { data: { channel: 'fluidcad-frame', version: 1, ...message }, source: own }));
    say({ type: 'hello', api: 1 });
    const token = sent.find(message => message.type === 'init').token;
    say({ type: 'request', id: 1, token, method: 'files.list', params: { scope: 'user' } });
    await settle();
    return sent.filter(message => message.type === 'response');
  }

  it('lends each workspace the store bound to its own package, by the name its keyed id carries, the project\'s own package\'s too', async () => {
    catalog = {
      workspaces: [
        sheetsWorkspace({ permissions: ['files'] }),
        sheetsWorkspace({ id: '@acme/gears:teeth', title: 'Teeth', package: null, rail: false, commands: [], permissions: ['files', 'scene:read'] }),
      ],
      commands: [],
    };
    await refresh();
    expect(data.bound).toEqual(['@acme/nest', '@acme/gears']);
    expect((await list('@acme/nest:sheets'))[0]).toMatchObject({ ok: true, result: { entries: [] } });
    expect((await list('@acme/gears:teeth'))[0]).toMatchObject({ ok: true });
    expect(data.calls).toEqual([
      { package: '@acme/nest', op: 'list', scope: 'user', path: '' },
      { package: '@acme/gears', op: 'list', scope: 'user', path: '' },
    ]);
  });

  it('lends none to a workspace without files, whose frame is denied and the store asked nothing', async () => {
    await refresh();
    expect(data.bound).toEqual([]);
    expect((await list('@acme/nest:sheets'))[0]).toMatchObject({ ok: false, error: { code: 'denied' } });
    expect(data.calls).toEqual([]);
  });

  it('tells a change of a package\'s folder to that package\'s workspaces only', async () => {
    catalog = {
      workspaces: [
        sheetsWorkspace({ permissions: ['files'] }),
        sheetsWorkspace({ id: '@lib/tools:bench', title: 'Bench', package: TOOLS, rail: false, commands: [], permissions: ['files'] }),
      ],
      commands: [],
    };
    await refresh();
    const nest = vi.spyOn(contributed.workspace('@acme/nest:sheets')!.instance, 'filesChanged');
    const tools = vi.spyOn(contributed.workspace('@lib/tools:bench')!.instance, 'filesChanged');
    contributed.dataChanged({ package: '@acme/nest', scope: 'user', paths: ['materials.json'] });
    expect(nest).toHaveBeenCalledWith('user', ['materials.json']);
    expect(tools).not.toHaveBeenCalled();
    contributed.dataChanged({ package: '@acme/other', scope: 'project', paths: ['a.json'] });
    contributed.dataChanged({ package: '@acme/nest', scope: 'project', paths: 'a.json' } as any);
    expect(nest).toHaveBeenCalledTimes(1);
    expect(tools).not.toHaveBeenCalled();
  });
});

describe('the documents a workspace granted files makes (WP D3)', () => {
  /** Open the workspace of `key`, greet its frame, and ask it to make each of `asked`; answers what the frame was told. */
  async function create(key: string, asked: object[]): Promise<any[]> {
    const workspace = contributed.workspace(key)!;
    workspace.open();
    const own = workspace.surface.root.querySelector<HTMLIFrameElement>('[data-ref="frame"]')!.contentWindow!;
    const sent: any[] = [];
    vi.spyOn(own, 'postMessage').mockImplementation(((message: unknown) => void sent.push(message)) as typeof own.postMessage);
    const say = (message: object) => window.dispatchEvent(new MessageEvent('message', { data: { channel: 'fluidcad-frame', version: 1, ...message }, source: own }));
    say({ type: 'hello', api: 1 });
    const token = sent.find(message => message.type === 'init').token;
    asked.forEach((params, at) => say({ type: 'request', id: at + 1, token, method: 'documents.create', params }));
    await settle();
    await settle();
    // In the order asked: a refusal is answered before a file is made.
    return sent.filter(message => message.type === 'response').sort((one, two) => one.id - two.id);
  }

  it('are of its own package\'s kinds of document only, by their plain id, beside the model on screen', async () => {
    catalog = { workspaces: [sheetsWorkspace({ permissions: ['files'] })], commands: [] };
    page.file = '/ws/shop/a.part.js';
    await refresh();
    const answers = await create('@acme/nest:sheets', [
      { id: 'job', name: 'plate', text: '{"model":"shop/a.part.js"}', open: true },
      // Another package's kind, a module, a model: none is a document of its package.
      { id: 'quote', name: 'plate', text: '{}' },
      { id: 'helper', name: 'plate', text: '' },
      { id: 'part', name: 'plate', text: '' },
    ]);
    expect(answers.map(answer => answer.ok ? answer.result : answer.error.code)).toEqual([{ path: 'shop/plate.job.json' }, 'bad-params', 'bad-params', 'bad-params']);
    expect(kinds.made).toEqual([{ path: 'shop/plate.job.json', text: '{"model":"shop/a.part.js"}' }]);
    expect(kinds.opened).toEqual(['/ws/shop/plate.job.json']);
  });

  it('read the kinds when asked: a kind the page learned since is made; the project\'s own package\'s too', async () => {
    catalog = { workspaces: [sheetsWorkspace({ id: '@acme/gears:teeth', title: 'Teeth', package: null, rail: false, commands: [], permissions: ['files'] })], commands: [] };
    await refresh();
    kinds.list = [...kinds.list, { id: '@acme/gears:order', suffix: '.order.json', role: 'document' }];
    const answers = await create('@acme/gears:teeth', [{ id: 'order', name: 'gear', text: '[]' }, { id: 'job', name: 'gear', text: '{}' }]);
    expect(answers.map(answer => answer.ok ? answer.result : answer.error.code)).toEqual([{ path: 'gear.order.json' }, 'bad-params']);
  });

  it('are refused to a workspace without files, and the page is asked nothing', async () => {
    await refresh();
    const answers = await create('@acme/nest:sheets', [{ id: 'job', name: 'plate', text: '{}' }]);
    expect(answers[0]).toMatchObject({ ok: false, error: { code: 'denied' } });
    expect(kinds.made).toEqual([]);
  });
});

describe('the model on screen, for a workspace granted scene:read (WP 5.11a)', () => {
  /** Open the workspace, greet its frame, and ask for a picture and the parameters; answers what the frame was told. */
  async function ask(): Promise<any[]> {
    await refresh();
    workspaceOf()!.open();
    const own = frame()!.contentWindow!;
    const sent: any[] = [];
    vi.spyOn(own, 'postMessage').mockImplementation(((data: unknown) => void sent.push(data)) as typeof own.postMessage);
    const say = (data: object) => window.dispatchEvent(new MessageEvent('message', { data: { channel: 'fluidcad-frame', version: 1, ...data }, source: own }));
    say({ type: 'hello', api: 1 });
    const token = sent.find(message => message.type === 'init').token;
    say({ type: 'request', id: 1, token, method: 'model.screenshot', params: { width: 320, height: 200, view: 'top' } });
    say({ type: 'request', id: 2, token, method: 'model.parameters' });
    await settle();
    await settle();
    return sent.filter(message => message.type === 'response');
  }

  it('reaches the page\'s pictures and parameters through the workspace', async () => {
    const answers = await ask();
    expect(model.pictures).toEqual([{ width: 320, height: 200, view: 'top', transparent: false, fitToModel: false, hide: [], focus: [], fitTo: null }]);
    expect(model.parameterReads).toBe(1);
    expect(answers.find(answer => answer.id === 1)).toMatchObject({ ok: true, result: { png: 'data:image/png;base64,iVBORw0KGgo=' } });
    expect(answers.find(answer => answer.id === 2)).toMatchObject({ ok: true, result: { file: 'a.part.js', kind: 'part', unit: 'mm' } });
  });

  it('is refused to a workspace that did not declare scene:read, and the page is asked nothing', async () => {
    catalog = { workspaces: [sheetsWorkspace({ permissions: ['selection'] })], commands: [] };
    const answers = await ask();
    expect(answers.map(answer => answer.error?.code)).toEqual(['denied', 'denied']);
    expect(model).toEqual({ pictures: [], parameterReads: 0 });
  });

  it('tells the frame an assembly\'s file, which the page names and no render does', async () => {
    catalog = { workspaces: [sheetsWorkspace({ scenes: ['assembly'] })], commands: [] };
    page.file = '/ws/bench.assembly.js';
    page.kind = 'assembly';
    await refresh();
    host.handleSceneRendered(undefined);
    workspaceOf()!.open();
    const own = frame()!.contentWindow!;
    const sent: any[] = [];
    vi.spyOn(own, 'postMessage').mockImplementation(((data: unknown) => void sent.push(data)) as typeof own.postMessage);
    window.dispatchEvent(new MessageEvent('message', { data: { channel: 'fluidcad-frame', version: 1, type: 'hello', api: 1 }, source: own }));
    expect(sent.find(message => message.type === 'init').scene).toMatchObject({ filePath: 'bench.assembly.js', kind: 'assembly', rows: [] });
  });
});

describe('a title bar button that opens the part picker (WP 5.10)', () => {
  it('a press opens the page\'s picker with the button\'s pick under the workspace\'s title; the frame hears parts-picked, and the pick is in the store the page shares', async () => {
    catalog = {
      workspaces: [sheetsWorkspace({
        commands: [
          { id: 'fit', title: 'Fit the sheet', icon: 'ui/fit.svg' },
          { id: 'add', title: 'Add parts', icon: 'ui/add.svg', pick: { kinds: ['part'], quantities: true, hint: 'Nest these' } },
        ],
      })],
      commands: [],
    };
    await refresh();
    const workspace = workspaceOf()!;
    workspace.open();
    const own = frame()!.contentWindow!;
    const sent: any[] = [];
    vi.spyOn(own, 'postMessage').mockImplementation(((data: unknown) => void sent.push(data)) as typeof own.postMessage);
    window.dispatchEvent(new MessageEvent('message', { data: { channel: 'fluidcad-frame', version: 1, type: 'hello', api: 1 }, source: own }));
    workspace.surface.root.querySelector<HTMLButtonElement>('[data-ref="add"]')!.click();
    workspace.surface.root.querySelector<HTMLButtonElement>('[data-ref="fit"]')!.click();
    await settle();
    expect(partsAsked).toEqual([{ workspace: 'Sheets', kinds: ['part'], multiple: false, quantities: true, hint: 'Nest these' }]);
    const events = sent.filter(message => message.type === 'event');
    expect(events.map(message => [message.name, message.data])).toEqual([
      ['command', { id: 'fit' }],
      ['parts-picked', { button: 'add', picked: [{ path: 'parts/bracket.part.js', exportName: 'bracket', kind: 'part', name: 'Bracket', quantity: 2 }] }],
    ]);
    expect(contributed.picks.list('@acme/nest:sheets', null)).toEqual([PICK]);
    // Kept past the frame (WP 5.12).
    workspace.setOpen(false);
    expect(contributed.picks.list('@acme/nest:sheets', null)).toEqual([PICK]);
  });

  it('keeps the picks past the page, in its storage for the project: the page loaded again, the workspace\'s new frame lists them (WP 5.12)', async () => {
    await refresh();
    let workspace = workspaceOf()!;
    workspace.open();
    let own = frame()!.contentWindow!;
    let sent: any[] = [];
    vi.spyOn(own, 'postMessage').mockImplementation(((data: unknown) => void sent.push(data)) as typeof own.postMessage);
    const say = (data: object) => window.dispatchEvent(new MessageEvent('message', { data: { channel: 'fluidcad-frame', version: 1, ...data }, source: own }));
    say({ type: 'hello', api: 1 });
    let token = sent.find(message => message.type === 'init').token;
    frame()!.focus();
    say({ type: 'request', id: 1, token, method: 'parts.pick', params: { quantities: true } });
    await settle();
    expect(JSON.parse(localStorage.getItem('fluidcad.workspace-picks:/ws')!)).toEqual({ version: 1, workspaces: [{ workspace: '@acme/nest:sheets', document: null, picks: [PICK] }] });
    // The page loaded again: a new host, a new store, the same storage.
    shortcuts.destroy();
    document.body.innerHTML = '';
    build();
    await refresh();
    expect(contributed.picks.list('@acme/nest:sheets', null)).toEqual([PICK]);
    workspace = workspaceOf()!;
    workspace.open();
    own = frame()!.contentWindow!;
    sent = [];
    vi.spyOn(own, 'postMessage').mockImplementation(((data: unknown) => void sent.push(data)) as typeof own.postMessage);
    say({ type: 'hello', api: 1 });
    token = sent.find(message => message.type === 'init').token;
    say({ type: 'request', id: 2, token, method: 'parts.picked' });
    expect(sent.find(message => message.type === 'response' && message.id === 2).result)
      .toEqual({ picked: [{ path: 'parts/bracket.part.js', exportName: 'bracket', kind: 'part', name: 'Bracket', quantity: 2 }] });
    // The title bar says so.
    expect(workspace.surface.root.querySelector('[data-ref="workspace-picks-count"]')!.textContent).toBe('1');
  });

  it('lists a button\'s pick by its id, and no button without one', () => {
    expect(ContributedWorkspaces.pickButtonsOf(sheetsWorkspace({
      commands: [{ id: 'fit', title: 'Fit', icon: 'ui/fit.svg' }, { id: 'add', title: 'Add', icon: 'ui/add.svg', pick: { multiple: true } }],
    }))).toEqual({ add: { multiple: true } });
    expect(ContributedWorkspaces.pickButtonsOf(sheetsWorkspace({ commands: undefined }))).toEqual({});
  });
});
