// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  packageUiUrl, panelAssetUrl, type CommandCatalogEntry, type PackageRef, type PanelCatalog, type PanelCatalogEntry,
} from '../src/api';
import { Navbar } from '../src/ui/navbar/navbar';
import { PanelRail } from '../src/ui/panel-rail';
import { ToolIndex } from '../src/ui/quick-find/tool-index';
import { ShortcutManager } from '../src/ui/shortcut-manager';
import { CommandRegistry, PAGE_RESERVED_SHORTCUTS } from '../src/workspace/commands';
import { ContributedPanels } from '../src/workspace/contributed-panels';
import { HTML_PANEL } from '../src/workspace/html-view-panel';
import { PackageToolbar } from '../src/workspace/package-toolbar';
import type { PanelSceneKind } from '../src/workspace/panel';
import { PanelHost } from '../src/workspace/panel-host';
import type { PartPick, PartPickRequest } from '../src/workspace/panel-picks';

// The workspace's packages' panels and commands on the page (docs/
// workspace-panels-plan.md, 2.11, WP 5.3c): read from the panel catalog,
// each panel a framed page under its keyed id with its launcher in Quick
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

function sheetsPanel(over: Partial<PanelCatalogEntry> = {}): PanelCatalogEntry {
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
    run: { panel: '@acme/nest:sheets', args: { sheets: 2 } },
    package: NEST,
    permissions: ['scene:read'],
    ...over,
  };
}

let catalog: PanelCatalog | null;
let page: { kind: PanelSceneKind | null; facts: readonly string[] | null; outputs: { id: string; args: unknown }[] };
let container: HTMLDivElement;
let index: ToolIndex;
let shortcuts: ShortcutManager;
let registry: CommandRegistry;
let navbar: Navbar;
let rail: PanelRail;
let host: PanelHost;
let contributed: ContributedPanels;
let quickFind: ReturnType<typeof vi.fn<() => void>>;
/** The documents the panels read and wrote through the page, and how often the catalog was put on the page. */
let documents: { reads: string[]; writes: { absPath: string; text: string }[]; applied: number };
/** What each opening of the page's part picker asked for; the user chooses {@link PICK}. */
let partsAsked: PartPickRequest[];
/** The pictures of the model on screen the panels asked the page for, and how often they read its parameters. */
let model: { pictures: unknown[]; parameterReads: number };
const PICK: PartPick = { absPath: '/ws/parts/bracket.part.js', path: 'parts/bracket.part.js', exportName: 'bracket', kind: 'part', name: 'Bracket', quantity: 2 };

const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const MEMORY_KEY = 'fluidcad.panel:@acme/nest:sheets:/ws';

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
  host = new PanelHost({
    container,
    scene,
    highlight: { draw: () => {} },
    sceneKind: () => page.kind,
    sceneFacts: () => page.facts,
    workspaceKey: async () => '/ws',
    commands: registry,
    rail,
    openOutput: (id, args) => void page.outputs.push({ id, args }),
  });
  contributed = new ContributedPanels(host, registry, {
    fetchCatalog: async () => (catalog ? structuredClone(catalog) : null),
    pageUrl: packageUiUrl,
    iconUrl: (key, packagePath, ref) => panelAssetUrl(key, packagePath, ref?.version),
    relativePath: absPath => ContributedPanels.relativeTo('/ws', absPath),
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
    onApplied: () => {
      documents.applied += 1;
    },
  });
}

const press = (key: string, init: KeyboardEventInit = {}) =>
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
const panelOf = () => contributed.panel('@acme/nest:sheets');
const frame = () => panelOf()?.surface.root.querySelector<HTMLIFrameElement>('[data-ref="frame"]') ?? null;
const railButton = (id = '@acme/nest:sheets') => container.querySelector<HTMLButtonElement>(`[data-ref="rail-panels"] [data-panel="${id}"]`);
const toolbarButton = (id = 'command:@acme/nest:nest') => container.querySelectorAll<HTMLButtonElement>(`[data-command="${id}"]`);
const launcher = () => registry.get('panel:@acme/nest:sheets');

beforeEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  page = { kind: 'part', facts: ['sheetMetal'], outputs: [] };
  catalog = { panels: [sheetsPanel()], commands: [nestCommand()] };
  documents = { reads: [], writes: [], applied: 0 };
  partsAsked = [];
  model = { pictures: [], parameterReads: 0 };
  build();
});

afterEach(() => {
  shortcuts.destroy();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  localStorage.clear();
});

describe('a package\'s panel on the page', () => {
  it('is registered under its keyed id, its title bar buttons drawn from its icons, its launcher in Quick Find under the package\'s name', async () => {
    await refresh();
    const panel = panelOf()!;
    expect(panel.spec.id).toBe('@acme/nest:sheets');
    expect(panel.spec.package).toBe('@acme/nest');
    expect(panel.isOpen).toBe(false);

    const tool = index.get('panel:@acme/nest:sheets')!;
    expect(tool.label).toBe('Sheets');
    expect(tool.bench).toBe('@acme/nest');
    expect(tool.iconSrc).toBe('api/panels/asset?panel=%40acme%2Fnest%3Asheets&path=ui%2Fsheets.svg&v=0.3.0');
    expect(tool.isAvailable()).toBe(true);

    // The launcher toggles it, beside the model, on the package's page.
    tool.run();
    expect(panel.isOpen).toBe(true);
    expect(launcher()!.pressed).toBe(true);
    expect(frame()!.getAttribute('src')).toBe('api/package-ui/@acme/nest/0.3.0/sheets.html');
    const fit = panel.surface.root.querySelector<HTMLButtonElement>('[data-ref="fit"]')!;
    const img = fit.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('api/panels/asset?panel=%40acme%2Fnest%3Asheets&path=ui%2Ffit.svg&v=0.3.0');
    expect(img.alt).toBe('');
    expect(fit.querySelector('svg')).toBeNull();
    // Its buttons are commands named after it, in Quick Find while it is open.
    expect(registry.get('@acme/nest:sheets.fit')!.spec.package).toBe('@acme/nest');
    tool.run();
    expect(panel.isOpen).toBe(false);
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
    expect(panelOf()!.isOpen).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    // Closed by its launcher: the rail's latch follows.
    launcher()!.run();
    expect(button.getAttribute('aria-pressed')).toBe('false');

    // Without `rail`, no button.
    catalog = { panels: [sheetsPanel({ rail: undefined })], commands: [] };
    await refresh();
    expect(railButton()).toBeNull();
  });

  it('a top-level command opens its panel with the command and its arguments; one of an output opens the Export dialog', async () => {
    catalog!.commands.push(nestCommand({ id: '@acme/nest:dxf', title: 'Export DXF', toolbar: undefined, shortcut: undefined, run: { output: 'dxf', args: { layer: 'cut' } } }));
    await refresh();
    const open = vi.spyOn(panelOf()!, 'open');
    registry.get('command:@acme/nest:nest')!.run();
    expect(open).toHaveBeenCalledWith({ command: 'nest', args: { sheets: 2 } });
    expect(panelOf()!.isOpen).toBe(true);
    index.get('command:@acme/nest:dxf')!.run();
    expect(page.outputs).toEqual([{ id: 'dxf', args: { layer: 'cut' } }]);
  });

  it('a panel of the workspace\'s own package is served from its ui/ folder, and has a Reload button that loads the page again', async () => {
    catalog = { panels: [sheetsPanel({ id: 'my-shop:sheets', package: null })], commands: [] };
    await refresh();
    const panel = contributed.panel('my-shop:sheets')!;
    panel.open();
    const first = panel.surface.root.querySelector<HTMLIFrameElement>('[data-ref="frame"]')!;
    expect(first.getAttribute('src')).toBe('api/package-ui/workspace/sheets.html');
    expect(index.get('panel:my-shop:sheets')!.iconSrc).toBe('api/panels/asset?panel=my-shop%3Asheets&path=ui%2Fsheets.svg');
    const reload = panel.surface.root.querySelector<HTMLButtonElement>('[data-ref="fluidcad:reload"]')!;
    expect(reload).not.toBeNull();
    reload.click();
    const second = panel.surface.root.querySelector<HTMLIFrameElement>('[data-ref="frame"]')!;
    expect(second).not.toBe(first);
    expect(second.getAttribute('src')).toBe('api/package-ui/workspace/sheets.html');
    // An installed package's panel has none: its page is the version it was packed with.
    catalog = { panels: [sheetsPanel()], commands: [] };
    await refresh();
    expect(panelOf()!.surface.root.querySelector('[data-ref="fluidcad:reload"]')).toBeNull();
  });
});

describe('a refresh', () => {
  it('that changes nothing touches nothing: the open panel keeps its frame and its state, the buttons stay the same', async () => {
    await refresh();
    panelOf()!.open();
    const before = {
      frame: frame(),
      panel: panelOf(),
      launcher: launcher(),
      command: registry.get('command:@acme/nest:nest'),
      toolbar: toolbarButton()[0],
      rail: railButton(),
    };
    expect(before.frame).not.toBeNull();
    await refresh();
    await refresh();
    expect(frame()).toBe(before.frame);
    expect(panelOf()).toBe(before.panel);
    expect(launcher()).toBe(before.launcher);
    expect(registry.get('command:@acme/nest:nest')).toBe(before.command);
    expect(toolbarButton()[0]).toBe(before.toolbar);
    expect(railButton()).toBe(before.rail);
    expect(panelOf()!.isOpen).toBe(true);
  });

  it('with a new version replaces the panel, which opens again where it was', async () => {
    await refresh();
    panelOf()!.open();
    const old = panelOf();
    const oldFrame = frame();
    catalog = {
      panels: [sheetsPanel({ package: { ...NEST, version: '0.4.0' } })],
      commands: [nestCommand({ package: { ...NEST, version: '0.4.0' } })],
    };
    await refresh();
    expect(panelOf()).not.toBe(old);
    expect(oldFrame!.isConnected).toBe(false);
    expect(panelOf()!.isOpen).toBe(true);
    expect(frame()!.getAttribute('src')).toBe('api/package-ui/@acme/nest/0.4.0/sheets.html');
    expect(toolbarButton()).toHaveLength(1);
    expect(toolbarButton()[0].querySelector('img')!.getAttribute('src')).toContain('v=0.4.0');
    expect(container.querySelectorAll('[data-ref="rail-panels"] [data-panel]')).toHaveLength(1);
  });

  it('with the package gone takes off its panel, launcher, commands, toolbar buttons, rail button and keys, with no reload', async () => {
    catalog!.commands.push(nestCommand({ id: '@acme/nest:mark', title: 'Mark', toolbar: 'Nesting', shortcut: 'mod+alt+m', context: undefined }));
    await refresh();
    panelOf()!.open();
    const own = PackageToolbar.ownGroupKey('@acme/nest', 'Nesting', 'part');
    expect(navbar.getGroup(own)).not.toBeNull();
    expect(shortcuts.bindings()).toEqual(expect.arrayContaining(['mod+k', 'mod+shift+f', 'mod+alt+m']));
    const nest = vi.fn();
    vi.spyOn(registry.get('command:@acme/nest:nest')!, 'run').mockImplementation(nest);

    catalog = { panels: [], commands: [] };
    await refresh();
    expect(panelOf()).toBeNull();
    expect(container.querySelector('[data-ref="frame"]')).toBeNull();
    for (const id of ['panel:@acme/nest:sheets', '@acme/nest:sheets.fit', 'command:@acme/nest:nest', 'command:@acme/nest:mark']) {
      expect(registry.get(id)).toBeUndefined();
      expect(index.get(id)).toBeNull();
    }
    expect(container.querySelector('[data-command]')).toBeNull();
    expect(navbar.getGroup(own)).toBeNull();
    expect(navbar.getGroup(PackageToolbar.ownGroupKey('@acme/nest', 'Nesting', 'assembly'))).toBeNull();
    expect(railButton()).toBeNull();
    expect(container.querySelector<HTMLElement>('[data-ref="rail-panels"]')!.classList.contains('hidden')).toBe(true);
    expect(shortcuts.bindings()).toEqual(['s']);
    press('k', { ctrlKey: true });
    expect(nest).not.toHaveBeenCalled();
  });

  it('that cannot read the catalog leaves the page as it is, and only the last one asked for lands', async () => {
    await refresh();
    catalog = null;
    await refresh();
    expect(panelOf()).not.toBeNull();

    // Two refreshes in flight: the first answers last, and is dropped.
    let first!: (value: PanelCatalog) => void;
    const answers = [
      new Promise<PanelCatalog>(resolve => { first = resolve; }),
      Promise.resolve<PanelCatalog>({ panels: [], commands: [] }),
    ];
    (contributed as any).deps.fetchCatalog = () => answers.shift();
    const slow = contributed.refresh();
    await contributed.refresh();
    first({ panels: [sheetsPanel()], commands: [nestCommand()] });
    await slow;
    expect(panelOf()).toBeNull();
  });
});

describe('what a panel waits on', () => {
  it('its launcher, its commands, its toolbar and rail buttons are off while the scene lacks its fact, saying why', async () => {
    catalog = { panels: [sheetsPanel({ when: 'sheetMetal', whenMissing: 'Open a sheet metal part to nest it.' })], commands: [nestCommand()] };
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
    expect(panelOf()!.isOpen).toBe(false);

    page.facts = ['sheetMetal'];
    host.handleSceneRendered({ rows: [], filePath: '/ws/a.fluid.js', complete: true });
    expect(launcher()!.blocked).toBeNull();
    expect(registry.get('command:@acme/nest:nest')!.blocked).toBeNull();
    expect(toolbarButton()[0].disabled).toBe(false);
    expect(toolbarButton()[0].parentElement!.dataset.tip).toBe('Nest the parts on sheets');
    expect(railButton()!.hasAttribute('aria-disabled')).toBe(false);
  });

  it('a package that can\'t be used here is listed, off, saying why, and has no panel', async () => {
    const problem = '@acme/nest needs a newer FluidCAD.';
    catalog = { panels: [sheetsPanel({ problem })], commands: [nestCommand({ problem })] };
    await refresh();
    expect(panelOf()).toBeNull();
    expect(launcher()!.blocked).toBe(problem);
    expect(index.get('panel:@acme/nest:sheets')!.disabledReason!()).toBe(problem);
    expect(registry.get('command:@acme/nest:nest')!.blocked).toBe(problem);
    expect(railButton()).toBeNull();
    expect(toolbarButton()[0].disabled).toBe(true);
  });
});

describe('a refresh never throws', () => {
  it('a panel the page cannot take is listed, off, saying so; the rest of the catalog still lands', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const register = host.register.bind(host);
    vi.spyOn(host, 'register').mockImplementation(((spec: any, module: any) => {
      if (spec.id === '@acme/nest:sheets') {
        throw new Error('no room');
      }
      return register(spec, module);
    }) as typeof host.register);
    catalog!.panels.push(sheetsPanel({ id: '@acme/nest:other', title: 'Other' }));
    await expect(contributed.refresh()).resolves.toBeUndefined();
    expect(panelOf()).toBeNull();
    expect(launcher()!.blocked).toBe('Sheets could not be added to the page.');
    expect(registry.get('command:@acme/nest:nest')!.blocked).toBe('Sheets could not be added to the page.');
    expect(contributed.panel('@acme/nest:other')).not.toBeNull();
  });
});

describe('a package\'s titles and pictures', () => {
  it('are text and image sources, never markup', async () => {
    const evil = '<img src=x onerror="window.pwned=1">Sheets';
    catalog = {
      panels: [sheetsPanel({ title: evil, commands: [{ id: 'fit', title: '<b>Fit</b>', label: '<i>Fit</i>', icon: 'ui/"><svg onload=1>.svg' }] })],
      commands: [nestCommand({ title: '<script>1</script>Nest', tip: '<u>tip</u>' })],
    };
    await refresh();
    panelOf()!.open();
    expect(document.querySelectorAll('img[src="x"], b, i, u, script, svg[onload]')).toHaveLength(0);
    expect(panelOf()!.surface.root.textContent).toContain(evil);
    expect(index.get('panel:@acme/nest:sheets')!.label).toBe(evil);
    expect(railButton()!.getAttribute('aria-label')).toBe(`${evil} (@acme/nest)`);
    const button = toolbarButton()[0];
    expect(button.textContent).toBe('<script>1</script>Nest');
    expect(button.parentElement!.dataset.tip).toBe('<u>tip</u>');
    const fit = panelOf()!.surface.root.querySelector<HTMLButtonElement>('[data-ref="fit"]')!;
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
    expect(nest.querySelector('img')!.getAttribute('src')).toBe('api/panels/asset?panel=%40acme%2Fnest%3Anest&path=ui%2Fnest.svg&v=0.3.0');
    expect(navbar.groupEnd('assembly-insert')!.contains(toolbarButton('command:@acme/nest:place')[0])).toBe(true);
    expect(toolbarButton('command:@acme/nest:never')).toHaveLength(0);

    nest.click();
    expect(panelOf()!.isOpen).toBe(true);
    const handle = registry.get('command:@acme/nest:nest')!;
    handle.setHidden(true);
    expect(nest.parentElement!.classList.contains('hidden')).toBe(true);
    handle.setHidden(false);
    handle.setEnabled(false);
    expect(nest.disabled).toBe(true);
  });

  it('naming another group makes the package\'s own, one per package and name, after the app\'s, gone with its last button', async () => {
    catalog = {
      panels: [sheetsPanel()],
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
    expect(panelOf()!.isOpen).toBe(true);

    // The app binds the package's keys after it did: the package's give way, nothing throws.
    expect(() => registry.register({ id: 'part:knife', title: 'Knife', shortcut: 'mod+k' }, () => {})).not.toThrow();
    expect(registry.get('command:@acme/nest:nest')!.shortcutUnbound).toBe('Ctrl+K is not bound: FluidCAD uses it.');
  });

  it('between packages, the catalog\'s order decides: the pins, then the library\'s, then the workspace\'s own', async () => {
    const own = (id: string): CommandCatalogEntry => nestCommand({ id, toolbar: undefined, shortcut: 'mod+j', run: { output: 'x' } });
    catalog = {
      panels: [],
      commands: [
        { ...own('my-shop:go'), package: null },
        { ...own('@lib/tools:go'), package: TOOLS },
        { ...own('@acme/nest:go'), package: NEST },
      ],
    };
    expect(ContributedPanels.packageOrder(catalog)).toEqual(['@acme/nest', '@lib/tools', 'my-shop']);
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
  it('reopens a panel left open last session, though it registers late, once the scene is rendered', async () => {
    localStorage.setItem(MEMORY_KEY, JSON.stringify({ open: true, ratio: 0.6, stackedRatio: 0.5, state: {} }));
    // The page reloads: the scene renders before the catalog answers.
    host.handleSceneRendered({ rows: [], filePath: '/ws/a.fluid.js', complete: true });
    await refresh();
    expect(panelOf()!.isOpen).toBe(true);
    expect(frame()).not.toBeNull();
    expect(railButton()!.getAttribute('aria-pressed')).toBe('true');
  });

  it('reopens it too when the catalog answers before the first render', async () => {
    localStorage.setItem(MEMORY_KEY, JSON.stringify({ open: true, ratio: 0.6, stackedRatio: 0.5, state: {} }));
    page.kind = null;
    page.facts = null;
    catalog = { panels: [sheetsPanel({ scenes: ['part'] })], commands: [] };
    await refresh();
    expect(panelOf()!.isOpen).toBe(false);
    page.kind = 'part';
    page.facts = [];
    host.handleSceneRendered({ rows: [], filePath: '/ws/a.fluid.js', complete: true });
    expect(panelOf()!.isOpen).toBe(true);
  });

  it('keeps one panel in the split slot: the agent\'s page and a package\'s panel take turns', async () => {
    const page = host.register(HTML_PANEL, { mount: () => ({}) });
    await refresh();
    page.open();
    panelOf()!.open();
    expect(page.isOpen).toBe(false);
    expect(panelOf()!.isOpen).toBe(true);
    page.open();
    expect(panelOf()!.isOpen).toBe(false);
    expect(railButton()!.getAttribute('aria-pressed')).toBe('false');
  });

  // WP 5.9: a package's split panel belongs to the model it was opened beside.
  it('belongs to the model it was opened beside: its launcher, rail button and frame follow the model on screen', async () => {
    const show = (filePath: string) => host.handleSceneRendered({ rows: [], filePath, complete: true });
    await refresh();
    show('/ws/a.part.js');
    registry.get('command:@acme/nest:nest')!.run();
    expect(panelOf()!.isOpen).toBe(true);
    expect(JSON.parse(localStorage.getItem(MEMORY_KEY)!)).toMatchObject({ files: ['a.part.js'] });
    show('/ws/b.part.js');
    expect(panelOf()!.isOpen).toBe(false);
    // Hidden, it runs none of the package's code.
    expect(frame()).toBeNull();
    expect(launcher()!.pressed).toBe(false);
    expect(railButton()!.getAttribute('aria-pressed')).toBe('false');
    show('/ws/a.part.js');
    expect(panelOf()!.isOpen).toBe(true);
    expect(frame()).not.toBeNull();
    expect(launcher()!.pressed).toBe(true);
    expect(railButton()!.getAttribute('aria-pressed')).toBe('true');
    // A new version replaces the panel: it is still open on its model.
    catalog = { panels: [sheetsPanel({ package: { ...NEST, version: '0.4.0' } })], commands: [] };
    await refresh();
    expect(panelOf()!.isOpen).toBe(true);
    show('/ws/b.part.js');
    expect(panelOf()!.isOpen).toBe(false);
  });
});

describe('a package\'s panel a document opens (WP 4.3)', () => {
  const REPORT_PANEL = (): PanelCatalogEntry => ({
    id: '@acme/nest:report', title: 'Cut report', entry: 'ui/report.html', slot: 'full', package: NEST, permissions: [],
  });

  it('a full panel, registered under its keyed id, is opened by its document\'s tab; a command that names it stays off', async () => {
    catalog = {
      panels: [sheetsPanel(), REPORT_PANEL()],
      commands: [nestCommand({ id: '@acme/nest:report', title: 'Open the report', run: { panel: '@acme/nest:report' }, toolbar: undefined, shortcut: undefined })],
    };
    await refresh();
    expect(documents.applied).toBe(1);
    const report = contributed.panel('@acme/nest:report')!;
    expect(registry.get('panel:@acme/nest:report')).toBeUndefined();
    expect(registry.get('command:@acme/nest:report')!.blocked).toBe('Cut report opens with a document of its kind.');
    const args = { document: 'cuts/a.report.js', subject: null };
    expect(host.openForDocument({ panel: '@acme/nest:report', subject: 'none' }, '/ws/cuts/a.report.js', args)).toBe(true);
    expect(report.isOpen).toBe(true);
    expect(report.surface.root.querySelector('[data-ref="frame"]')!.getAttribute('src')).toBe('api/package-ui/@acme/nest/0.3.0/report.html');
    host.leaveDocument();
    expect(report.isOpen).toBe(false);
  });

  it('a split panel keeps its launcher, and its document\'s tab opens it beside the model on the document, which its frame reads through the page', async () => {
    await refresh();
    const panel = panelOf()!;
    expect(host.openForDocument({ panel: '@acme/nest:sheets', subject: 'field' }, '/ws/cuts/a.job.json', { document: 'cuts/a.job.json', subject: 'a.part.js' })).toBe(false);
    expect(panel.isOpen).toBe(true);
    expect(launcher()!.pressed).toBe(true);
    expect(panel.instance.frame).not.toBeNull();
    // The launcher closes it while the document holds it, and opens it again on the document.
    launcher()!.run();
    expect(panel.isOpen).toBe(false);
    launcher()!.run();
    expect(panel.isOpen).toBe(true);
    host.leaveDocument();
    expect(panel.isOpen).toBe(false);
    expect(localStorage.getItem(MEMORY_KEY)).toBeNull();
  });
});

describe('the model on screen, for a panel granted scene:read (WP 5.11a)', () => {
  /** Open the panel, greet its frame, and ask for a picture and the parameters; answers what the frame was told. */
  async function ask(): Promise<any[]> {
    await refresh();
    panelOf()!.open();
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

  it('reaches the page\'s pictures and parameters through the panel', async () => {
    const answers = await ask();
    expect(model.pictures).toEqual([{ width: 320, height: 200, view: 'top', transparent: false, fitToModel: false }]);
    expect(model.parameterReads).toBe(1);
    expect(answers.find(answer => answer.id === 1)).toMatchObject({ ok: true, result: { png: 'data:image/png;base64,iVBORw0KGgo=' } });
    expect(answers.find(answer => answer.id === 2)).toMatchObject({ ok: true, result: { file: 'a.part.js', kind: 'part', unit: 'mm' } });
  });

  it('is refused to a panel that did not declare scene:read, and the page is asked nothing', async () => {
    catalog = { panels: [sheetsPanel({ permissions: ['selection'] })], commands: [] };
    const answers = await ask();
    expect(answers.map(answer => answer.error?.code)).toEqual(['denied', 'denied']);
    expect(model).toEqual({ pictures: [], parameterReads: 0 });
  });
});

describe('a title bar button that opens the part picker (WP 5.10)', () => {
  it('a press opens the page\'s picker with the button\'s pick under the panel\'s title; the frame hears parts-picked, and the pick is in the store the page shares', async () => {
    catalog = {
      panels: [sheetsPanel({
        commands: [
          { id: 'fit', title: 'Fit the sheet', icon: 'ui/fit.svg' },
          { id: 'add', title: 'Add parts', icon: 'ui/add.svg', pick: { kinds: ['part'], quantities: true, hint: 'Nest these' } },
        ],
      })],
      commands: [],
    };
    await refresh();
    const panel = panelOf()!;
    panel.open();
    const own = frame()!.contentWindow!;
    const sent: any[] = [];
    vi.spyOn(own, 'postMessage').mockImplementation(((data: unknown) => void sent.push(data)) as typeof own.postMessage);
    window.dispatchEvent(new MessageEvent('message', { data: { channel: 'fluidcad-frame', version: 1, type: 'hello', api: 1 }, source: own }));
    panel.surface.root.querySelector<HTMLButtonElement>('[data-ref="add"]')!.click();
    panel.surface.root.querySelector<HTMLButtonElement>('[data-ref="fit"]')!.click();
    await settle();
    expect(partsAsked).toEqual([{ panel: 'Sheets', kinds: ['part'], multiple: false, quantities: true, hint: 'Nest these' }]);
    const events = sent.filter(message => message.type === 'event');
    expect(events.map(message => [message.name, message.data])).toEqual([
      ['command', { id: 'fit' }],
      ['parts-picked', { button: 'add', picked: [{ path: 'parts/bracket.part.js', exportName: 'bracket', kind: 'part', name: 'Bracket', quantity: 2 }] }],
    ]);
    expect(contributed.picks.list('@acme/nest:sheets', null)).toEqual([PICK]);
    // Kept past the frame (WP 5.12).
    panel.setOpen(false);
    expect(contributed.picks.list('@acme/nest:sheets', null)).toEqual([PICK]);
  });

  it('keeps the picks past the page, in its storage for the workspace: the page loaded again, the panel\'s new frame lists them (WP 5.12)', async () => {
    await refresh();
    let panel = panelOf()!;
    panel.open();
    let own = frame()!.contentWindow!;
    let sent: any[] = [];
    vi.spyOn(own, 'postMessage').mockImplementation(((data: unknown) => void sent.push(data)) as typeof own.postMessage);
    const say = (data: object) => window.dispatchEvent(new MessageEvent('message', { data: { channel: 'fluidcad-frame', version: 1, ...data }, source: own }));
    say({ type: 'hello', api: 1 });
    let token = sent.find(message => message.type === 'init').token;
    frame()!.focus();
    say({ type: 'request', id: 1, token, method: 'parts.pick', params: { quantities: true } });
    await settle();
    expect(JSON.parse(localStorage.getItem('fluidcad.panel-picks:/ws')!)).toEqual({ version: 1, panels: [{ panel: '@acme/nest:sheets', document: null, picks: [PICK] }] });
    // The page loaded again: a new host, a new store, the same storage.
    shortcuts.destroy();
    document.body.innerHTML = '';
    build();
    await refresh();
    expect(contributed.picks.list('@acme/nest:sheets', null)).toEqual([PICK]);
    panel = panelOf()!;
    panel.open();
    own = frame()!.contentWindow!;
    sent = [];
    vi.spyOn(own, 'postMessage').mockImplementation(((data: unknown) => void sent.push(data)) as typeof own.postMessage);
    say({ type: 'hello', api: 1 });
    token = sent.find(message => message.type === 'init').token;
    say({ type: 'request', id: 2, token, method: 'parts.picked' });
    expect(sent.find(message => message.type === 'response' && message.id === 2).result)
      .toEqual({ picked: [{ path: 'parts/bracket.part.js', exportName: 'bracket', kind: 'part', name: 'Bracket', quantity: 2 }] });
    // The title bar says so.
    expect(panel.surface.root.querySelector('[data-ref="panel-picks-count"]')!.textContent).toBe('1');
  });

  it('lists a button\'s pick by its id, and no button without one', () => {
    expect(ContributedPanels.pickButtonsOf(sheetsPanel({
      commands: [{ id: 'fit', title: 'Fit', icon: 'ui/fit.svg' }, { id: 'add', title: 'Add', icon: 'ui/add.svg', pick: { multiple: true } }],
    }))).toEqual({ add: { multiple: true } });
    expect(ContributedPanels.pickButtonsOf(sheetsPanel({ commands: undefined }))).toEqual({});
  });
});
