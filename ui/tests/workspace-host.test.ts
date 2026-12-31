// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveHighlightEntry } from '../src/scene/live-highlight';
import type { SceneObjectRender } from '../src/types';
import type { WorkspaceContext, WorkspaceInstance, WorkspaceSceneKind, WorkspaceSelection, WorkspaceSpec } from '../src/workspace/workspace';
import { WorkspaceFrame } from '../src/workspace/workspace-frame';
import { WorkspaceHost, STACK_BELOW_PX, type WorkspaceHostEnv } from '../src/workspace/workspace-host';
import type {
  ModelBuild, ModelBuildOptions, ModelBuildOutcome, ModelBuildParameters, ModelBuildRequest, ModelPictureOptions,
} from '../src/workspace/model-builds';

// The workspace host (docs/workspace-panels-plan.md, phase 1, 2.1,
// 2.3, the data queries of 3.2, the outputs of 3.6 and the full slot of
// 2.10), with workspaces that are nobody's in particular: a "Steps" list beside
// any scene, a "Motion" workspace for assemblies only, a "Scrubber" strip in
// the bottom slot, and a "Report" in the model's place for a document's tab. The flat pattern pane's own tests
// (flat-pattern-view.test.ts) cover the host under a real split workspace: the
// refit of the model, the side panel's cover and the stacked layout; the
// animate bar's (animate-bar.test.ts) under a real bottom workspace.

const STEPS: WorkspaceSpec = {
  id: 'steps',
  title: 'Steps',
  slot: 'split',
  commands: [
    { id: 'numbers', title: 'Show numbers', icon: '<svg></svg>', toggle: true },
    { id: 'add', title: 'Add a step', icon: '<svg></svg>' },
  ],
};

const MOTION: WorkspaceSpec = { id: 'motion', title: 'Motion', slot: 'split', scenes: ['assembly'], split: { ratio: 0.7, stackedRatio: 0.6 } };

const SCRUBBER: WorkspaceSpec = { id: 'scrubber', title: 'Scrubber', slot: 'bottom', scenes: ['assembly'], chrome: 'none', remember: false };

/** A workspace of the full slot, as an `.html` file's page is. */
const REPORT: WorkspaceSpec = { id: 'report', title: 'Report', slot: 'full', commands: [{ id: 'reload', title: 'Load it again', icon: '<svg></svg>' }] };

afterEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  vi.clearAllMocks();
});

describe('WorkspaceFrame', () => {
  it('builds the title bar from what the workspace declares: the title, its buttons in order, and close last', () => {
    const onClose = vi.fn();
    const frame = new WorkspaceFrame(document.body, STEPS, { onClose });
    expect(frame.root.dataset.workspace).toBe('steps');
    expect(frame.visible).toBe(false);
    expect(frame.root.querySelector('[data-ref="workspace-title"]')!.textContent).toBe('Steps');
    const buttons = [...frame.root.querySelectorAll<HTMLButtonElement>('[data-ref="workspace-bar"] > button')];
    expect(buttons.map(button => [button.dataset.ref, button.title])).toEqual([
      ['numbers', 'Show numbers'], ['add', 'Add a step'], ['close', 'Close Steps'],
    ]);
    // The workspace's own header content sits between the title and the buttons.
    const bar = [...frame.root.querySelector('[data-ref="workspace-bar"]')!.children];
    expect(bar.indexOf(frame.header)).toBe(1);
    buttons[2].click();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a split workspace has the host\'s maximize button before close when the host asks for it, which shows how it is seated (WP F3)', () => {
    const onMaximize = vi.fn();
    const frame = new WorkspaceFrame(document.body, STEPS, { onMaximize });
    const buttons = [...frame.root.querySelectorAll<HTMLButtonElement>('[data-ref="workspace-bar"] > button')];
    expect(buttons.map(button => [button.dataset.ref, button.title])).toEqual([
      ['numbers', 'Show numbers'], ['add', 'Add a step'], ['workspace-maximize', 'Maximize Steps'], ['close', 'Close Steps'],
    ]);
    const maximize = buttons[2];
    expect(maximize.getAttribute('aria-pressed')).toBe('false');
    maximize.click();
    expect(onMaximize).toHaveBeenCalledTimes(1);
    // It is no command of the workspace's.
    expect(() => frame.command('workspace-maximize')).toThrow('Workspace "steps" declares no command "workspace-maximize".');
    frame.setMaximized(true, true);
    expect(maximize.getAttribute('aria-pressed')).toBe('true');
    expect(maximize.title).toBe('Restore Steps beside the model (Esc)');
    frame.setMaximized(false, false);
    expect(maximize.getAttribute('aria-pressed')).toBe('false');
    expect(maximize.disabled).toBe(true);
    // None without the host's handler, none in the bottom or full slot, none without a title bar.
    expect(new WorkspaceFrame(document.body, STEPS).root.querySelector('[data-ref="workspace-maximize"]')).toBeNull();
    for (const spec of [REPORT, { ...STEPS, id: 'strip', slot: 'bottom' } as WorkspaceSpec, { ...SCRUBBER, slot: 'split' } as WorkspaceSpec]) {
      expect(new WorkspaceFrame(document.body, spec, { onMaximize }).root.querySelector('[data-ref="workspace-maximize"]')).toBeNull();
    }
  });

  it('a button runs its handler, a toggle says whether it is pressed, and either can be hidden', () => {
    const frame = new WorkspaceFrame(document.body, STEPS);
    const run = vi.fn();
    const numbers = frame.root.querySelector<HTMLButtonElement>('[data-ref="numbers"]')!;
    const add = frame.root.querySelector<HTMLButtonElement>('[data-ref="add"]')!;
    numbers.click();
    frame.command('numbers').onRun(run);
    numbers.click();
    expect(run).toHaveBeenCalledTimes(1);
    expect(numbers.getAttribute('aria-pressed')).toBe('false');
    frame.command('numbers').setPressed(true);
    expect(numbers.getAttribute('aria-pressed')).toBe('true');
    // A plain button has no pressed state to announce.
    expect(add.hasAttribute('aria-pressed')).toBe(false);
    frame.command('add').setHidden(true);
    expect(add.classList.contains('hidden')).toBe(true);
    expect(() => frame.command('remove')).toThrow('Workspace "steps" declares no command "remove".');
  });

  it('a button declared disabled is there, greyed, and does nothing until the workspace enables it', () => {
    const spec: WorkspaceSpec = { ...STEPS, id: 'history', commands: [{ id: 'undo', title: 'Undo', icon: '<svg></svg>', disabled: true }, { id: 'fit', title: 'Fit', icon: '<svg></svg>' }] };
    const frame = new WorkspaceFrame(document.body, spec);
    const undo = frame.root.querySelector<HTMLButtonElement>('[data-ref="undo"]')!;
    const run = vi.fn();
    frame.command('undo').onRun(run);
    // On the bar, not hidden; greyed, and a press runs nothing — nor does the host running it by id.
    expect(undo.classList.contains('hidden')).toBe(false);
    expect(undo.disabled).toBe(true);
    expect(frame.root.querySelector<HTMLButtonElement>('[data-ref="fit"]')!.disabled).toBe(false);
    undo.click();
    frame.runCommand('undo');
    expect(run).not.toHaveBeenCalled();
    frame.command('undo').setEnabled(true);
    expect(undo.disabled).toBe(false);
    undo.click();
    expect(run).toHaveBeenCalledTimes(1);
    frame.command('undo').setEnabled(false);
    undo.click();
    expect(undo.disabled).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('a workspace of the full slot has its title bar and buttons but no close: its tab closes it', () => {
    const onClose = vi.fn();
    const frame = new WorkspaceFrame(document.body, REPORT, { onClose });
    const buttons = [...frame.root.querySelectorAll<HTMLButtonElement>('[data-ref="workspace-bar"] > button')];
    expect(buttons.map(button => button.dataset.ref)).toEqual(['reload']);
    expect(frame.root.querySelector('[data-ref="close"]')).toBeNull();
  });

  it('with no chrome the frame is the body alone: no title, no buttons, no close', () => {
    const frame = new WorkspaceFrame(document.body, SCRUBBER);
    expect([...frame.root.children]).toEqual([frame.body]);
    expect(frame.body.dataset.ref).toBe('workspace-body');
    expect(frame.root.querySelector('[data-ref="workspace-bar"], [data-ref="close"], button')).toBeNull();
    // Nor a surface of its own: the workspace draws all of itself.
    expect(frame.root.classList.contains('panel-bg')).toBe(false);
    expect(frame.root.contains(frame.header)).toBe(false);
    expect(() => new WorkspaceFrame(document.body, { ...SCRUBBER, id: 'busy', commands: STEPS.commands }))
      .toThrow('Workspace "busy" has no title bar for its commands.');
  });
});

describe('WorkspaceHost', () => {
  let container: HTMLDivElement;
  let scene: HTMLDivElement;
  let sceneKind: WorkspaceSceneKind | null;
  let drawn: LiveHighlightEntry[][];

  beforeEach(() => {
    sceneKind = 'part';
    drawn = [];
    mountPage();
  });

  function mountPage() {
    document.body.innerHTML = '';
    container = document.createElement('div');
    scene = document.createElement('div');
    container.appendChild(scene);
    document.body.appendChild(container);
  }

  function mountHost(width = 1600, env: Partial<WorkspaceHostEnv> = {}) {
    container.getBoundingClientRect = () => ({ left: 0, top: 0, right: width, bottom: 900, width, height: 900, x: 0, y: 0, toJSON: () => ({}) });
    scene.getBoundingClientRect = () => ({ left: 48, top: 104, right: width, bottom: 900, width: width - 48, height: 796, x: 48, y: 104, toJSON: () => ({}) });
    const onPickingChange = vi.fn();
    const refitModel = vi.fn();
    const host = new WorkspaceHost({
      container, scene,
      highlight: { draw: entries => drawn.push([...entries]) },
      sceneKind: () => sceneKind,
      projectKey: async () => '/ws',
      onPickingChange,
      refitModel,
      ...env,
    });
    return { host, onPickingChange, refitModel };
  }

  /** A workspace that records what the host tells it. */
  function recorder() {
    const calls: string[] = [];
    let context!: WorkspaceContext;
    const instance: Required<Omit<WorkspaceInstance, 'dispose'>> = {
      onShow: args => calls.push(args === undefined ? 'show' : `show ${JSON.stringify(args)}`),
      onHide: () => calls.push('hide'),
      onLayout: layout => calls.push(`${layout.stacked ? 'stacked' : 'beside'}${layout.maximized ? ' maximized' : ''}`),
      onResized: () => calls.push('resized'),
      onStateRestored: () => calls.push('restored'),
      onSceneRendered: render => calls.push(render ? `render ${render.filePath}` : 'render'),
      onModelHover: shapeId => calls.push(`hover ${shapeId}`),
      onActiveRow: row => calls.push(`active ${row ? row.id : null}`),
    };
    return {
      calls,
      context: () => context,
      module: { mount: (mounted: WorkspaceContext) => ((context = mounted), instance) },
    };
  }

  const settle = () => new Promise(resolve => setTimeout(resolve, 0));
  const cssVar = (name: string) => container.style.getPropertyValue(name);

  it('mounts a workspace hidden, and its launcher opens and closes it beside the model', async () => {
    const { host } = mountHost();
    const steps = recorder();
    const workspace = host.register(STEPS, steps.module);
    const launcher = { onClick: undefined as (() => void) | undefined, setActive: vi.fn() };
    workspace.bindLauncher(launcher);
    await settle();
    expect(workspace.isOpen).toBe(false);
    expect(workspace.surface.root.classList.contains('hidden')).toBe(true);
    expect(steps.calls).toEqual(['restored']);

    launcher.onClick!();
    expect(workspace.isOpen).toBe(true);
    expect(steps.context().isOpen).toBe(true);
    expect(launcher.setActive).toHaveBeenLastCalledWith(true);
    expect(workspace.surface.root.classList.contains('hidden')).toBe(false);
    expect(steps.calls.slice(1)).toEqual(['show', 'beside']);
    // 45 % of the room right of the scene's left edge, plus the splitter.
    expect(cssVar('--fluidcad-scene-right')).toBe(`${Math.round((1600 - 48) * 0.45) + 6}px`);
    const splitter = container.querySelector<HTMLElement>('[data-ref="workspace-splitter"]')!;
    expect(splitter.classList.contains('hidden')).toBe(false);
    expect(splitter.title).toBe('Drag to share the room between the model and Steps');

    workspace.surface.root.querySelector<HTMLButtonElement>('[data-ref="close"]')!.click();
    expect(workspace.isOpen).toBe(false);
    expect(launcher.setActive).toHaveBeenLastCalledWith(false);
    expect(steps.calls.at(-1)).toBe('hide');
    expect(cssVar('--fluidcad-scene-right')).toBe('');
    expect(splitter.classList.contains('hidden')).toBe(true);
    // What the workspace lit in the model goes with it.
    expect(drawn.at(-1)).toEqual([]);
  });

  // A workspace registered late (a package's, once the catalog answers) is told
  // of the render the others were, and opens if it was left open.
  it('tells a workspace registered after a render of that render, and reopens it from the project\'s memory', async () => {
    const { host } = mountHost();
    host.handleSceneRendered({ rows: [], filePath: '/ws/a.fluid.js', complete: true });
    localStorage.setItem('fluidcad.workspace:steps:/ws', JSON.stringify({ open: true, ratio: 0.6, stackedRatio: 0.5, state: {} }));
    const steps = recorder();
    const workspace = host.register(STEPS, steps.module);
    expect(steps.calls).toEqual(['render /ws/a.fluid.js']);
    await settle();
    expect(steps.calls).toEqual(['render /ws/a.fluid.js', 'restored', 'show', 'beside']);
    expect(workspace.isOpen).toBe(true);
    // Before any render, nothing to tell.
    const fresh = mountHost();
    const late = recorder();
    fresh.host.register({ ...STEPS, id: 'later' }, late.module);
    expect(late.calls).toEqual([]);
    localStorage.clear();
  });

  // The side rail's button of a workspace that asks for one (D18/D25).
  it('gives a workspace that asks for it a rail button while it is registered, which toggles it and follows it', async () => {
    const added: any[] = [];
    const removed = vi.fn();
    const sync = vi.fn();
    const { host } = mountHost(1600, { rail: { addWorkspace: (button) => { added.push(button); return removed; }, sync } });
    host.register({ ...STEPS, id: 'plain' }, recorder().module);
    host.register({ ...STEPS, id: 'no-icon', rail: true }, recorder().module);
    host.register({ ...REPORT, id: 'doc', rail: true, iconSrc: 'doc.svg' }, recorder().module);
    expect(added).toEqual([]);
    const workspace = host.register({
      ...STEPS, id: '@acme/nest:sheets', title: 'Sheets', package: '@acme/nest', rail: true, iconSrc: 'api/workspaces/asset?x', when: 'sheetMetal', whenMissing: 'Needs sheet metal.',
    }, recorder().module);
    expect(added).toHaveLength(1);
    const [button] = added;
    expect(button).toMatchObject({ id: '@acme/nest:sheets', label: 'Sheets (@acme/nest)', iconSrc: 'api/workspaces/asset?x' });
    expect(button.icon).toBeUndefined();
    expect(button.isOpen()).toBe(false);
    button.toggle();
    expect(workspace.isOpen).toBe(true);
    expect(button.isOpen()).toBe(true);
    expect(sync).toHaveBeenCalled();
    button.toggle();
    expect(workspace.isOpen).toBe(false);
    expect(button.blocked()).toBeNull();
    workspace.dispose();
    expect(removed).toHaveBeenCalledTimes(1);
    // An app's workspace with an SVG icon passes it as it is.
    host.register({ ...STEPS, id: 'mine', rail: true, icon: '<svg data-mine></svg>' }, recorder().module);
    expect(added.at(-1)).toMatchObject({ id: 'mine', label: 'Steps', icon: '<svg data-mine></svg>' });
  });

  it('a rail button says why its workspace cannot open while the scene lacks what it waits on', () => {
    let facts: readonly string[] | null = [];
    const added: any[] = [];
    const { host } = mountHost(1600, { sceneFacts: () => facts, rail: { addWorkspace: (button) => { added.push(button); return () => {}; }, sync: () => {} } });
    host.register({ ...STEPS, rail: true, icon: '<svg></svg>', when: 'sheetMetal', whenMissing: 'Needs sheet metal.' }, recorder().module);
    expect(added[0].blocked()).toBe('Needs sheet metal.');
    facts = ['sheetMetal'];
    expect(added[0].blocked()).toBeNull();
  });

  it('refuses a second workspace of the same id', () => {
    const { host } = mountHost();
    host.register(STEPS, recorder().module);
    expect(() => host.register(STEPS, recorder().module)).toThrow('A workspace "steps" is already registered.');
  });

  it('seats the workspace by its own share of the room, and under the model on a narrow window', async () => {
    const wide = mountHost();
    sceneKind = 'assembly';
    const motion = wide.host.register(MOTION, recorder().module);
    motion.setOpen(true);
    expect(cssVar('--fluidcad-scene-right')).toBe(`${Math.round((1600 - 48) * 0.3) + 6}px`);

    mountPage();
    const narrow = mountHost(STACK_BELOW_PX - 100);
    const steps = recorder();
    narrow.host.register(STEPS, steps.module).setOpen(true);
    expect(cssVar('--fluidcad-scene-right')).toBe('');
    expect(cssVar('--fluidcad-scene-bottom')).toBe(`${Math.round((900 - 104) * 0.42) + 6}px`);
    expect(steps.calls).toContain('stacked');
  });

  it('one workspace holds the split: opening another closes the one there', () => {
    const { host } = mountHost();
    sceneKind = 'assembly';
    const steps = host.register(STEPS, recorder().module);
    const motion = host.register(MOTION, recorder().module);
    steps.setOpen(true);
    motion.setOpen(true);
    expect(steps.isOpen).toBe(false);
    expect(motion.isOpen).toBe(true);
    expect(container.querySelectorAll('[data-ref="workspace"]:not(.hidden)')).toHaveLength(1);
  });

  it('a workspace opens only on the scenes it applies to, and closes when another kind of scene is on screen', () => {
    const { host } = mountHost();
    const motion = host.register(MOTION, recorder().module);
    motion.setOpen(true);
    expect(motion.isOpen).toBe(false);
    sceneKind = 'assembly';
    motion.setOpen(true);
    expect(motion.isOpen).toBe(true);
    sceneKind = 'part';
    host.handleSceneRendered();
    expect(motion.isOpen).toBe(false);
    // With no scene at all nothing applies but a workspace for every scene.
    sceneKind = null;
    const steps = host.register(STEPS, recorder().module);
    steps.setOpen(true);
    expect(steps.isOpen).toBe(true);
  });

  it('tells every workspace of a render, and only the open ones what is under the pointer', () => {
    const { host } = mountHost();
    const steps = recorder();
    const other = recorder();
    host.register(STEPS, steps.module).setOpen(true);
    host.register({ ...STEPS, id: 'other' }, other.module);
    host.handleSceneRendered({ rows: [], filePath: '/ws/a.part.js', complete: true });
    host.handleSceneRendered();
    host.handleModelHover('solid-1', { type: 'face', index: 0 });
    expect(steps.calls.filter(call => /^(render|hover)/.test(call))).toEqual(['render /ws/a.part.js', 'render', 'hover solid-1']);
    expect(other.calls).toEqual(['render /ws/a.part.js', 'render']);
  });

  it('remembers per project whether a workspace is open and its own state, and opens it again with the first scene it applies to', async () => {
    const first = mountHost();
    sceneKind = 'assembly';
    const motion = recorder();
    const opened = first.host.register(MOTION, motion.module);
    await settle();
    expect(motion.context().state.get('speed', 1)).toBe(1);
    opened.setOpen(true);
    motion.context().state.set('speed', 4);
    // Opened with no model on screen: open, waiting for the first model to belong to.
    expect(JSON.parse(localStorage.getItem('fluidcad.workspace:motion:/ws')!)).toEqual({ open: true, files: [], ratio: 0.7, stackedRatio: 0.6, maximized: false, state: { speed: 4 } });

    mountPage();
    sceneKind = 'part';
    const second = mountHost();
    const again = recorder();
    const workspace = second.host.register(MOTION, again.module);
    // Before the project is known the workspace has its defaults.
    expect(again.context().state.get('speed', 1)).toBe(1);
    await settle();
    expect(again.calls).toEqual(['restored']);
    expect(again.context().state.get('speed', 1)).toBe(4);
    // A part is on screen: it waits for an assembly.
    expect(workspace.isOpen).toBe(false);
    second.host.handleSceneRendered();
    expect(workspace.isOpen).toBe(false);
    sceneKind = 'assembly';
    second.host.handleSceneRendered();
    expect(workspace.isOpen).toBe(true);
    // Closed by hand, it stays closed.
    workspace.setOpen(false);
    second.host.handleSceneRendered();
    expect(workspace.isOpen).toBe(false);
  });

  it('a workspace the scene closed, not the user, opens again when a scene it applies to comes back', async () => {
    const { host } = mountHost();
    sceneKind = 'assembly';
    const workspace = host.register(MOTION, recorder().module);
    await settle();
    workspace.setOpen(true);
    sceneKind = 'part';
    host.handleSceneRendered();
    expect(workspace.isOpen).toBe(false);
    expect(JSON.parse(localStorage.getItem('fluidcad.workspace:motion:/ws')!).open).toBe(true);
    sceneKind = 'assembly';
    host.handleSceneRendered();
    expect(workspace.isOpen).toBe(true);
  });

  /** A part workspace that waits on the `sheetMetal` fact, as the flat pane does. */
  const SHEETS: WorkspaceSpec = { id: 'sheets', title: 'Sheets', slot: 'split', scenes: ['part'], when: 'sheetMetal', whenMissing: 'This model has no sheet metal part.' };

  /** A launcher that can be refused, as a menu cell is. */
  function refusable() {
    return { onClick: undefined as (() => void) | undefined, setActive: vi.fn(), setBlocked: vi.fn<(reason: string | null) => void>() };
  }

  it('a workspace that waits on a fact closes when the scene stops holding it, its launcher off saying why, and opens again when the fact is back', async () => {
    let facts: string[] | null = ['sheetMetal'];
    const { host } = mountHost(1600, { sceneFacts: () => facts });
    const sheets = recorder();
    const workspace = host.register(SHEETS, sheets.module);
    const launcher = refusable();
    workspace.bindLauncher(launcher);
    expect(launcher.setBlocked).toHaveBeenLastCalledWith(null);
    await settle();
    launcher.onClick!();
    expect(workspace.isOpen).toBe(true);

    facts = ['sectionView'];
    host.handleSceneRendered({ rows: [], filePath: '/ws/plate.part.js', complete: true });
    expect(workspace.isOpen).toBe(false);
    expect(sheets.calls.slice(-2)).toEqual(['hide', 'render /ws/plate.part.js']);
    expect(launcher.setActive).toHaveBeenLastCalledWith(false);
    expect(launcher.setBlocked).toHaveBeenLastCalledWith('This model has no sheet metal part.');
    // Off, it opens on nothing: not from its handle either.
    workspace.setOpen(true);
    expect(workspace.isOpen).toBe(false);
    // The fact took it away, not the user: it is still open in the project's memory.
    expect(JSON.parse(localStorage.getItem('fluidcad.workspace:sheets:/ws')!).open).toBe(true);

    facts = ['sheetMetal', 'sectionView'];
    host.handleSceneRendered({ rows: [], filePath: '/ws/tray.part.js', complete: true });
    expect(workspace.isOpen).toBe(true);
    expect(launcher.setActive).toHaveBeenLastCalledWith(true);
    expect(launcher.setBlocked).toHaveBeenLastCalledWith(null);
  });

  it('a workspace the user closed stays closed when its fact goes and comes back', async () => {
    let facts: string[] = ['sheetMetal'];
    const { host } = mountHost(1600, { sceneFacts: () => facts });
    const workspace = host.register(SHEETS, recorder().module);
    const launcher = refusable();
    workspace.bindLauncher(launcher);
    await settle();
    workspace.setOpen(true);
    launcher.onClick!();
    expect(workspace.isOpen).toBe(false);
    facts = [];
    host.handleSceneRendered();
    expect(launcher.setBlocked).toHaveBeenLastCalledWith('This model has no sheet metal part.');
    facts = ['sheetMetal'];
    host.handleSceneRendered();
    expect(workspace.isOpen).toBe(false);
    expect(launcher.setBlocked).toHaveBeenLastCalledWith(null);
    expect(JSON.parse(localStorage.getItem('fluidcad.workspace:sheets:/ws')!).open).toBe(false);
  });

  it('a workspace left open waits for its fact when the page opens: it opens with the first scene that holds it', async () => {
    localStorage.setItem('fluidcad.workspace:sheets:/ws', JSON.stringify({ open: true }));
    let facts: string[] = [];
    const { host } = mountHost(1600, { sceneFacts: () => facts });
    const workspace = host.register(SHEETS, recorder().module);
    const launcher = refusable();
    workspace.bindLauncher(launcher);
    expect(launcher.setBlocked).toHaveBeenLastCalledWith('This model has no sheet metal part.');
    await settle();
    expect(workspace.isOpen).toBe(false);
    facts = ['sheetMetal'];
    host.handleSceneRendered();
    expect(workspace.isOpen).toBe(true);
  });

  it('no fact holds with no scene on screen, yet no launcher is refused; a scene told with no facts holds every one', () => {
    let facts: string[] | null = null;
    const { host } = mountHost(1600, { sceneFacts: () => facts });
    // A workspace for every kind of scene, waiting on a fact of the engine's providers.
    const nests = host.register({ id: 'nests', title: 'Nests', slot: 'split', when: '@acme/nest:sheets' }, recorder().module);
    const launcher = refusable();
    nests.bindLauncher(launcher);
    sceneKind = null;
    facts = ['@acme/nest:sheets'];
    host.handleSceneRendered();
    nests.setOpen(true);
    expect(nests.isOpen).toBe(false);
    expect(launcher.setBlocked).toHaveBeenLastCalledWith(null);
    // An engine that predates facts: nothing is held back by one.
    sceneKind = 'assembly';
    facts = null;
    host.handleSceneRendered();
    nests.setOpen(true);
    expect(nests.isOpen).toBe(true);
    expect(launcher.setBlocked).toHaveBeenLastCalledWith(null);
    // Told, and not holding: off, saying so in words of its title when the workspace gives none.
    facts = [];
    host.handleSceneRendered();
    expect(nests.isOpen).toBe(false);
    expect(launcher.setBlocked).toHaveBeenLastCalledWith('Nests has nothing to show for this model.');
    // A page that tells no facts at all is a page of scenes with none.
    mountPage();
    const page = mountHost();
    const plain = page.host.register(SHEETS, recorder().module);
    sceneKind = 'part';
    plain.setOpen(true);
    expect(plain.isOpen).toBe(true);
  });

  it('a launcher that cannot be refused is still bound, and a disposed workspace lets its launcher go unrefused', () => {
    const { host } = mountHost(1600, { sceneFacts: () => [] });
    const plain = { onClick: undefined as (() => void) | undefined, setActive: vi.fn() };
    const workspace = host.register(SHEETS, recorder().module);
    workspace.bindLauncher(plain);
    host.handleSceneRendered();
    plain.onClick!();
    expect(workspace.isOpen).toBe(false);

    const other = host.register({ ...SHEETS, id: 'other' }, recorder().module);
    const launcher = refusable();
    other.bindLauncher(launcher);
    expect(launcher.setBlocked).toHaveBeenLastCalledWith('This model has no sheet metal part.');
    other.dispose();
    expect(launcher.setBlocked).toHaveBeenLastCalledWith(null);
  });

  it('the splitter shares the room: dragged, the workspace is seated again and the share remembered, within its limits', async () => {
    const { host } = mountHost();
    host.register(STEPS, recorder().module).setOpen(true);
    await settle();
    const splitter = container.querySelector<HTMLDivElement>('[data-ref="workspace-splitter"]')!;
    const pointer = (type: string, clientX: number) => {
      const event = new MouseEvent(type, { button: 0, clientX, bubbles: true });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      splitter.dispatchEvent(event);
    };
    pointer('pointerdown', 900);
    // The model takes 824 of the 1552 px right of the scene's left edge.
    pointer('pointermove', 48 + 824);
    const ratio = 824 / 1552;
    expect(cssVar('--fluidcad-scene-right')).toBe(`${Math.round(1552 * (1 - ratio)) + 6}px`);
    pointer('pointerup', 48 + 824);
    expect(JSON.parse(localStorage.getItem('fluidcad.workspace:steps:/ws')!).ratio).toBeCloseTo(ratio, 9);
    // Neither side gets less than 22 %.
    pointer('pointerdown', 900);
    pointer('pointermove', 1590);
    pointer('pointerup', 1590);
    expect(JSON.parse(localStorage.getItem('fluidcad.workspace:steps:/ws')!).ratio).toBeCloseTo(0.78, 9);
  });

  // The splitter lacked `touch-action:
  // none`, so a finger's drag on it became a pan of the page and was cancelled.
  it('the splitter keeps a finger\'s drag from the browser, and reaches further where the pointer is coarse', () => {
    mountHost();
    const splitter = container.querySelector<HTMLDivElement>('[data-ref="workspace-splitter"]')!;
    expect(splitter.classList.contains('touch-none')).toBe(true);
    // The wider strip is unseen, and only for a coarse pointer: a mouse has the 6 px it always had.
    const reach = Array.from(splitter.classList).filter((name) => name.includes('before:'));
    expect(reach.length).toBeGreaterThan(0);
    // Under the comfortable density too (ui/density.ts), which also knows the
    // touch screen of a device whose main pointer is a mouse: the same strip,
    // class for class. Under a mouse at the compact density, neither applies.
    const coarse = reach.filter((name) => name.startsWith('pointer-coarse:before:'));
    const comfortable = reach.filter((name) => name.startsWith('comfortable:before:'));
    expect(coarse.length).toBeGreaterThan(0);
    expect(coarse.length + comfortable.length).toBe(reach.length);
    expect(comfortable.map((name) => name.replace('comfortable:', 'pointer-coarse:'))).toEqual(coarse);
  });

  it('the splitter\'s drag ends when the browser cancels the pointer or the capture goes: the share it reached is kept, and later moves change nothing', async () => {
    const { host } = mountHost();
    host.register(STEPS, recorder().module).setOpen(true);
    await settle();
    const splitter = container.querySelector<HTMLDivElement>('[data-ref="workspace-splitter"]')!;
    const touch = (type: string, clientX: number, pointerId = 1) => {
      splitter.dispatchEvent(new PointerEvent(type, { button: 0, clientX, pointerId, pointerType: 'touch', bubbles: true, cancelable: true }));
    };
    const remembered = () => JSON.parse(localStorage.getItem('fluidcad.workspace:steps:/ws')!).ratio;
    const sceneRight = () => cssVar('--fluidcad-scene-right');

    for (const [ending, modelWidth] of [['pointercancel', 824], ['lostpointercapture', 700]] as const) {
      const ratio = modelWidth / 1552;
      touch('pointerdown', 900);
      touch('pointermove', 48 + modelWidth);
      const reached = sceneRight();
      expect(reached, ending).toBe(`${Math.round(1552 * (1 - ratio)) + 6}px`);
      touch(ending, 48 + modelWidth);
      expect(remembered(), ending).toBeCloseTo(ratio, 9);
      // The finger is still down and moving as far as it knows; the drag is over.
      touch('pointermove', 1300);
      touch('pointerup', 1300);
      expect(sceneRight(), ending).toBe(reached);
      expect(remembered(), ending).toBeCloseTo(ratio, 9);
    }

    // Only the pointer that took the splitter moves it: a palm beside it is another pointer.
    touch('pointerdown', 900, 1);
    touch('pointermove', 48 + 824, 1);
    const held = sceneRight();
    touch('pointermove', 1300, 2);
    touch('pointerup', 1300, 2);
    expect(sceneRight()).toBe(held);
    touch('pointermove', 48 + 700, 1);
    expect(sceneRight()).not.toBe(held);
    touch('pointerup', 48 + 700, 1);
    expect(remembered()).toBeCloseTo(700 / 1552, 9);
  });

  it('a workspace takes the viewport\'s clicks: the hint shows, the clicks are its own, and the pick ends when it says so', () => {
    const { host, onPickingChange } = mountHost();
    const steps = recorder();
    host.register(STEPS, steps.module).setOpen(true);
    const hint = container.querySelector<HTMLElement>('[data-ref="workspace-pick-hint"]')!;
    expect(host.isPicking).toBe(false);
    expect(hint.classList.contains('hidden')).toBe(true);
    // A click with no pick armed is nobody's here.
    host.handleClick('solid-1', null);

    const onPick = vi.fn();
    const session = steps.context().model.pick({ hint: 'Click the part this step installs', onPick });
    expect(host.isPicking).toBe(true);
    expect(hint.textContent).toBe('Click the part this step installs');
    expect(hint.classList.contains('hidden')).toBe(false);
    expect(onPickingChange).toHaveBeenCalledTimes(1);
    host.handleClick('solid-1', { type: 'face', index: 3 });
    host.handleClick(null, null);
    // The pick stays armed over a click: the workspace decides when it is done.
    expect(onPick.mock.calls).toEqual([[{ shapeId: 'solid-1', sub: { type: 'face', index: 3 } }], [{ shapeId: null, sub: null }]]);
    expect(host.isPicking).toBe(true);
    session.end();
    session.end();
    expect(host.isPicking).toBe(false);
    expect(hint.classList.contains('hidden')).toBe(true);
    expect(onPickingChange).toHaveBeenCalledTimes(2);
  });

  it('Esc ends a pick and tells the workspace; closing the workspace ends it too; a new pick takes the place of the last', () => {
    const { host } = mountHost();
    const steps = recorder();
    const workspace = host.register(STEPS, steps.module);
    workspace.setOpen(true);
    const onCancel = vi.fn();
    steps.context().model.pick({ hint: 'One', onPick: vi.fn(), onCancel });
    // Esc with a pick armed goes no further: no dialog behind closes on it.
    const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    window.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(host.isPicking).toBe(false);
    expect(onCancel).toHaveBeenCalledTimes(1);
    // With none armed Esc is not the host's.
    const later = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    window.dispatchEvent(later);
    expect(later.defaultPrevented).toBe(false);

    const first = steps.context().model.pick({ hint: 'One', onPick: vi.fn() });
    const second = vi.fn();
    steps.context().model.pick({ hint: 'Two', onPick: second });
    // The session that was replaced ends nothing.
    first.end();
    expect(host.isPicking).toBe(true);
    host.handleClick('solid-2', null);
    expect(second).toHaveBeenCalledTimes(1);
    workspace.setOpen(false);
    expect(host.isPicking).toBe(false);
  });

  it('a pick another workspace\'s pick takes the clicks from is told as Esc tells it; a workspace replacing its own pick is not told', () => {
    const { host } = mountHost();
    sceneKind = 'assembly';
    const steps = recorder();
    const scrubber = recorder();
    host.register(STEPS, steps.module).setOpen(true);
    host.register(SCRUBBER, scrubber.module).setOpen(true);
    const onCancel = vi.fn();
    const first = steps.context().model.pick({ hint: 'One', onPick: vi.fn(), onCancel });
    steps.context().model.pick({ hint: 'Two', onPick: vi.fn(), onCancel });
    expect(onCancel).not.toHaveBeenCalled();
    const theirs = vi.fn();
    scrubber.context().model.pick({ hint: 'Theirs', onPick: theirs, onCancel: vi.fn() });
    expect(onCancel).toHaveBeenCalledTimes(1);
    // The pick that took the clicks is armed while the other is told, and stays so whatever that workspace ends.
    first.end();
    expect(host.isPicking).toBe(true);
    host.handleClick('solid-2', null);
    expect(theirs).toHaveBeenCalledTimes(1);
    // Nothing stays armed after the test: the host listens for Esc on the window while a pick is.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(host.isPicking).toBe(false);
  });

  it('a bottom workspace lies over the scene: no room taken, no splitter, no refit, and no title bar', async () => {
    const { host, refitModel } = mountHost();
    sceneKind = 'assembly';
    const scrubber = recorder();
    const workspace = host.register(SCRUBBER, scrubber.module);
    await settle();
    const root = workspace.surface.root;
    // Seated by the slot: centred on the scene, over its bottom edge, one row up under `lg`.
    expect(root.classList).toContain('-translate-x-1/2');
    expect(root.classList).toContain('z-[115]');
    expect([...root.classList].some(name => name.startsWith('max-lg:bottom-'))).toBe(true);
    expect(root.querySelector('[data-ref="workspace-bar"], [data-ref="close"]')).toBeNull();

    workspace.setOpen(true);
    expect(workspace.isOpen).toBe(true);
    expect(root.classList.contains('hidden')).toBe(false);
    expect(cssVar('--fluidcad-scene-right')).toBe('');
    expect(cssVar('--fluidcad-scene-bottom')).toBe('');
    expect(container.querySelector('[data-ref="workspace-splitter"]')!.classList.contains('hidden')).toBe(true);
    // Not seated by the split's maths: no layout, and nothing to refit for.
    expect(scrubber.calls.slice(1)).toEqual(['show']);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    expect(refitModel).not.toHaveBeenCalled();
    // It closes itself (it has no close button of its own here).
    scrubber.context().close();
    expect(workspace.isOpen).toBe(false);
    expect(scrubber.calls.at(-1)).toBe('hide');
  });

  it('a bottom workspace is opened on something, and told again when opened on something else', async () => {
    const { host } = mountHost();
    sceneKind = 'assembly';
    const scrubber = recorder();
    const workspace = host.register(SCRUBBER, scrubber.module);
    await settle();
    workspace.open({ mateId: 'm1' });
    workspace.open({ mateId: 'm2' });
    expect(workspace.isOpen).toBe(true);
    // Opened again it stays open: no hide between the two.
    expect(scrubber.calls.slice(1)).toEqual(['show {"mateId":"m1"}', 'show {"mateId":"m2"}']);
    // Refused like any opening on a scene it is not for.
    workspace.setOpen(false);
    sceneKind = 'part';
    workspace.open({ mateId: 'm3' });
    expect(workspace.isOpen).toBe(false);
    expect(scrubber.calls.at(-1)).toBe('hide');
  });

  it('the slots are independent: a bottom workspace and a split workspace are open together, and what one does leaves the other be', () => {
    const { host } = mountHost();
    sceneKind = 'assembly';
    const motion = recorder();
    const split = host.register(MOTION, motion.module);
    const bottom = host.register(SCRUBBER, recorder().module);
    expect(host.openElement('bottom')).toBeNull();
    split.setOpen(true);
    motion.context().model.highlight([{ shapeId: 'solid-1', kind: 'face', index: 2, color: '#4DA5DF' }]);
    const right = cssVar('--fluidcad-scene-right');
    const layouts = motion.calls.filter(call => call === 'beside').length;

    bottom.open({ mateId: 'm1' });
    expect(split.isOpen).toBe(true);
    expect(host.openElement('bottom')).toBe(bottom.surface.root);
    expect(host.openElement('split')).toBe(split.surface.root);
    bottom.setOpen(false);
    expect(host.openElement('bottom')).toBeNull();
    // The split workspace is not seated again, its splitter stays, and its light stays on the model.
    expect(motion.calls.filter(call => call === 'beside')).toHaveLength(layouts);
    expect(cssVar('--fluidcad-scene-right')).toBe(right);
    expect(container.querySelector('[data-ref="workspace-splitter"]')!.classList.contains('hidden')).toBe(false);
    expect(drawn.at(-1)).toEqual([{ shapeId: 'solid-1', kind: 'face', index: 2, color: '#4DA5DF' }]);
    // Closing the workspace that lit the model puts its light out.
    split.setOpen(false);
    expect(drawn.at(-1)).toEqual([]);
  });

  it('a workspace that is not remembered keeps nothing past the page, and opens only when asked', async () => {
    const first = mountHost();
    sceneKind = 'assembly';
    const scrubber = recorder();
    const workspace = first.host.register(SCRUBBER, scrubber.module);
    await settle();
    expect(scrubber.calls).toEqual(['restored']);
    workspace.open({ mateId: 'm1' });
    scrubber.context().state.set('speed', 4);
    // Its state lasts the page.
    expect(scrubber.context().state.get('speed', 1)).toBe(4);
    expect(localStorage.length).toBe(0);

    mountPage();
    const second = mountHost();
    const again = second.host.register(SCRUBBER, recorder().module);
    await settle();
    second.host.handleSceneRendered();
    expect(again.isOpen).toBe(false);
  });

  it('a disposed workspace closes, unmounts and leaves the page, and its id can be registered again', async () => {
    const { host } = mountHost();
    sceneKind = 'assembly';
    const scrubber = recorder();
    const dispose = vi.fn();
    const workspace = host.register(SCRUBBER, { mount: context => ({ ...scrubber.module.mount(context), dispose }) });
    const launcher = { onClick: undefined as (() => void) | undefined, setActive: vi.fn() };
    workspace.bindLauncher(launcher);
    workspace.open({ mateId: 'm1' });
    const root = workspace.surface.root;
    scrubber.context().model.pick({ hint: 'Pick a part', onPick: vi.fn() });
    expect(host.isPicking).toBe(true);

    workspace.dispose();
    expect(workspace.isOpen).toBe(false);
    expect(scrubber.calls.at(-1)).toBe('hide');
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(root.isConnected).toBe(false);
    expect(host.isPicking).toBe(false);
    expect(host.openElement('bottom')).toBeNull();
    expect(launcher.setActive).toHaveBeenLastCalledWith(false);
    expect(launcher.onClick).toBeUndefined();
    // The handle does nothing afterwards, a second dispose included.
    workspace.open({ mateId: 'm2' });
    workspace.dispose();
    expect(workspace.isOpen).toBe(false);
    expect(dispose).toHaveBeenCalledTimes(1);
    // Nor does the project, arriving late, reach the unmounted workspace.
    await settle();
    expect(scrubber.calls).not.toContain('restored');

    const next = host.register(SCRUBBER, recorder().module);
    next.open({ mateId: 'm1' });
    expect(host.openElement('bottom')).toBe(next.surface.root);
  });

  it('disposing a remembered workspace is not a close by hand: it opens again with the next page', async () => {
    const first = mountHost();
    const workspace = first.host.register(STEPS, recorder().module);
    await settle();
    workspace.setOpen(true);
    workspace.dispose();
    expect(JSON.parse(localStorage.getItem('fluidcad.workspace:steps:/ws')!).open).toBe(true);
  });

  /** The page's selection, stood in for: what the measure selection holds, and its listeners. */
  function pageSelection() {
    let held: { shapeId: string; sub: { type: string; index: number }; instanceId?: string | null }[] = [];
    const listeners = new Set<() => void>();
    const source = {
      selection: () => held,
      addSelectionListener: (fn: () => void) => {
        listeners.add(fn);
        return () => {
          listeners.delete(fn);
        };
      },
      clearSelection: vi.fn(() => {
        held = [];
        listeners.forEach(fn => fn());
      }),
    };
    const select = (next: typeof held) => {
      held = next;
      listeners.forEach(fn => fn());
    };
    return { source, select, listeners };
  }

  it('a workspace reads the model\'s selection as plain faces and edges, is told when it changes, and can drop it', () => {
    const page = pageSelection();
    const { host } = mountHost(1600, { selection: page.source });
    const steps = recorder();
    const workspace = host.register(STEPS, steps.module);
    const selection = steps.context().selection;
    expect(selection.get()).toEqual([]);
    const told: WorkspaceSelection[][] = [];
    const unsubscribe = selection.subscribe(next => told.push(next));
    page.select([
      { shapeId: 'solid-1', sub: { type: 'face', index: 3 } },
      { shapeId: 'solid-2', sub: { type: 'edge', index: 7 }, instanceId: 'bolt-1' },
      // A vertex is not a workspace's: only faces and edges cross.
      { shapeId: 'solid-1', sub: { type: 'vertex', index: 0 } },
    ]);
    const expected: WorkspaceSelection[] = [
      { shapeId: 'solid-1', sub: { type: 'face', index: 3 }, instanceId: null },
      { shapeId: 'solid-2', sub: { type: 'edge', index: 7 }, instanceId: 'bolt-1' },
    ];
    expect(told).toEqual([expected]);
    expect(selection.get()).toEqual(expected);
    // Plain data: a copy, not the page's own entries.
    expect(selection.get()[0]).not.toBe(page.source.selection()[0]);
    selection.clear();
    expect(page.source.clearSelection).toHaveBeenCalledTimes(1);
    expect(told.at(-1)).toEqual([]);
    unsubscribe();
    page.select([{ shapeId: 'solid-3', sub: { type: 'face', index: 0 } }]);
    expect(told).toHaveLength(2);
    // What a workspace left subscribed goes with it.
    selection.subscribe(next => told.push(next));
    expect(page.listeners.size).toBe(1);
    workspace.dispose();
    expect(page.listeners.size).toBe(0);
  });

  it('with no selection on the page a workspace reads none and is never told', () => {
    const { host } = mountHost();
    const steps = recorder();
    host.register(STEPS, steps.module);
    const listener = vi.fn();
    steps.context().selection.subscribe(listener)();
    steps.context().selection.clear();
    expect(steps.context().selection.get()).toEqual([]);
    expect(listener).not.toHaveBeenCalled();
  });

  it('a workspace asks the engine\'s providers through the page: the id, the arguments and the signal as it gave them, the answer and the refusal as the page gave them', async () => {
    const query = vi.fn(async (id: string, args?: unknown, _signal?: AbortSignal): Promise<unknown> => {
      if (id === 'steps') {
        return { count: (args as { from: number }).from + 2 };
      }
      throw new Error(`No provider "${id}". The providers are: steps.`);
    });
    const { host } = mountHost(1600, { query: query as WorkspaceHostEnv['query'] });
    const steps = recorder();
    host.register(STEPS, steps.module);
    const data = steps.context().data;
    const abort = new AbortController();
    await expect(data.query('steps', { from: 1 }, abort.signal)).resolves.toEqual({ count: 3 });
    expect(query).toHaveBeenLastCalledWith('steps', { from: 1 }, abort.signal);
    // No arguments, no signal: none are made up on the way.
    await expect(data.query('steps', { from: 0 })).resolves.toEqual({ count: 2 });
    expect(query.mock.calls[1]).toEqual(['steps', { from: 0 }, undefined]);
    await expect(data.query('motion')).rejects.toThrow('No provider "motion". The providers are: steps.');
    expect(query.mock.calls[2]).toEqual(['motion', undefined, undefined]);
    // Asked whether the workspace is open or not.
    expect(steps.context().isOpen).toBe(false);
  });

  it('a page that throws as it is asked rejects as one that fails later, and with no way to ask every query answers null', async () => {
    const failing = mountHost(1600, {
      query: (() => {
        throw new Error('The engine is gone.');
      }) as WorkspaceHostEnv['query'],
    });
    const steps = recorder();
    failing.host.register(STEPS, steps.module);
    const asked = steps.context().data.query('steps');
    expect(asked).toBeInstanceOf(Promise);
    await expect(asked).rejects.toThrow('The engine is gone.');

    mountPage();
    const { host } = mountHost();
    const none = recorder();
    host.register(STEPS, none.module);
    await expect(none.context().data.query('steps', { from: 1 })).resolves.toBeNull();
  });

  it('a workspace opens the page\'s Export dialog on an output: the id and the arguments as it gave them, nothing once it is gone or with no dialog to open', async () => {
    const openOutput = vi.fn();
    const { host } = mountHost(1600, { openOutput });
    const steps = recorder();
    const workspace = host.register(STEPS, steps.module);
    const outputs = steps.context().outputs;
    // Open or not: an export is the page's.
    outputs.open('steps-sheet', { from: 2 });
    expect(openOutput).toHaveBeenLastCalledWith('steps-sheet', { from: 2 });
    outputs.open('steps-sheet');
    expect(openOutput).toHaveBeenLastCalledWith('steps-sheet', undefined);
    workspace.dispose();
    outputs.open('steps-sheet', { from: 3 });
    expect(openOutput).toHaveBeenCalledTimes(2);

    mountPage();
    const bare = mountHost();
    const none = recorder();
    bare.host.register(STEPS, none.module);
    expect(() => none.context().outputs.open('steps-sheet')).not.toThrow();
  });

  describe('models built off screen', () => {
    /** The page's builds, as the host lends them: each call recorded, each handle a plain one. */
    function pageModels() {
      let count = 0;
      const outcome = { state: 'rendered' } as unknown as ModelBuildOutcome;
      const models = {
        build: vi.fn((request: ModelBuildRequest, _options?: ModelBuildOptions): ModelBuild => {
          count += 1;
          return { id: count, request, outcome, built: Promise.resolve(outcome), released: false };
        }),
        picture: vi.fn(async (_model: ModelBuild, _options?: ModelPictureOptions, _signal?: AbortSignal) => 'data:image/png;base64,PICTURE'),
        parameters: vi.fn(async (_model: ModelBuild) => ({ unit: 'mm', configuration: 'Default', configurations: { active: 'Default', names: [], rows: {} }, params: [] }) as ModelBuildParameters),
        query: vi.fn(async (_model: ModelBuild, id: string, _args?: unknown, _signal?: AbortSignal): Promise<any> => ({ asked: id })),
        release: vi.fn((_model: ModelBuild) => {}),
      };
      return models;
    }

    it('builds the model on screen from the session, and a named one from its literals, with the workspace\'s values on top', async () => {
      const models = pageModels();
      let onScreen: string | null = '/ws/model.fluid.js';
      const { host } = mountHost(1600, { models, filePath: () => onScreen });
      const steps = recorder();
      host.register(STEPS, steps.module);
      const context = steps.context();
      const onChanged = vi.fn();
      const abort = new AbortController();

      const screen = context.models.build({ params: { Width: 80 }, configuration: 'Wide', queries: [{ provider: 'flat-patterns' }] }, { onChanged, signal: abort.signal });
      expect(models.build).toHaveBeenLastCalledWith(
        { file: '/ws/model.fluid.js', base: 'session', params: { Width: 80 }, configuration: 'Wide', queries: [{ provider: 'flat-patterns' }] },
        { onChanged, signal: abort.signal },
      );
      expect(screen.id).toBe(1);

      const picked = context.models.build({ model: { path: 'parts/plate.part.js', exportName: 'plate' }, params: { Length: 55 } });
      expect(models.build).toHaveBeenLastCalledWith({ file: 'parts/plate.part.js', exportName: 'plate', base: 'literals', params: { Length: 55 } }, {});
      // A named model is built from its file even when it is the file on screen.
      context.models.build({ model: { path: '/ws/model.fluid.js' } });
      expect(models.build).toHaveBeenLastCalledWith({ file: '/ws/model.fluid.js', base: 'literals' }, {});

      // No model on screen: the model on screen is refused at once, with no build asked.
      onScreen = null;
      const none = context.models.build({ params: { Width: 80 } });
      expect(models.build).toHaveBeenCalledTimes(3);
      expect(none.outcome).toEqual({ state: 'refused', status: 0, message: 'No model is on screen to build.' });
      await expect(none.built).resolves.toEqual(none.outcome);
      expect(none.released).toBe(true);
      expect(picked.request.file).toBe('parts/plate.part.js');
    });

    it('passes the picture, the parameters and the answers of the workspace\'s own builds, and refuses another workspace\'s', async () => {
      const models = pageModels();
      const { host } = mountHost(1600, { models, filePath: () => '/ws/model.fluid.js' });
      const steps = recorder();
      const motion = recorder();
      host.register(STEPS, steps.module);
      host.register(MOTION, motion.module);
      const mine = steps.context().models.build({ params: { Width: 3 } });
      const abort = new AbortController();

      await expect(steps.context().models.picture(mine, { width: 320, height: 200, view: 'front' }, abort.signal)).resolves.toBe('data:image/png;base64,PICTURE');
      expect(models.picture).toHaveBeenLastCalledWith(mine, { width: 320, height: 200, view: 'front' }, abort.signal);
      await expect(steps.context().models.parameters(mine)).resolves.toMatchObject({ unit: 'mm', configuration: 'Default' });
      expect(models.parameters).toHaveBeenLastCalledWith(mine);
      await expect(steps.context().models.query(mine, 'flat-patterns', { fixed: [] }, abort.signal)).resolves.toEqual({ asked: 'flat-patterns' });
      expect(models.query).toHaveBeenLastCalledWith(mine, 'flat-patterns', { fixed: [] }, abort.signal);
      // The data form of the same question: the model asked, not the scene on screen.
      await expect(steps.context().data.query('bend-table', { k: 0.4 }, undefined, { model: mine })).resolves.toEqual({ asked: 'bend-table' });
      expect(models.query).toHaveBeenLastCalledWith(mine, 'bend-table', { k: 0.4 }, undefined);

      // Another workspace's handle is not this one's.
      await expect(motion.context().models.picture(mine)).rejects.toThrow('This model build is not this workspace\'s');
      await expect(motion.context().models.query(mine, 'flat-patterns')).rejects.toThrow('not this workspace\'s');
      await expect(motion.context().data.query('flat-patterns', undefined, undefined, { model: mine })).rejects.toThrow('not this workspace\'s');
      await expect(motion.context().models.parameters(mine)).rejects.toThrow('not this workspace\'s');
      motion.context().models.release(mine);
      expect(models.release).not.toHaveBeenCalled();
      expect(models.picture).toHaveBeenCalledTimes(1);
    });

    it('releases a build once when the workspace lets it go, and every build left when the workspace goes', async () => {
      const models = pageModels();
      const { host } = mountHost(1600, { models, filePath: () => '/ws/model.fluid.js' });
      const steps = recorder();
      const workspace = host.register(STEPS, steps.module);
      const context = steps.context();
      const first = context.models.build({});
      const second = context.models.build({ model: { path: 'a.part.js' } });
      const third = context.models.build({ model: { path: 'b.part.js' } });

      context.models.release(first);
      context.models.release(first);
      expect(models.release.mock.calls).toEqual([[first]]);
      await expect(context.models.picture(first)).rejects.toThrow('not this workspace\'s');

      // Closing the workspace keeps them; disposing it lets them go.
      workspace.setOpen(true);
      workspace.setOpen(false);
      expect(models.release).toHaveBeenCalledTimes(1);
      workspace.dispose();
      expect(models.release.mock.calls).toEqual([[first], [second], [third]]);
      // A workspace that is gone builds nothing.
      const late = context.models.build({});
      expect(late.outcome).toMatchObject({ state: 'refused' });
      expect(models.build).toHaveBeenCalledTimes(3);
    });

    it('refuses every build on a page that lends none, and the standalone context answers the same', async () => {
      const { host } = mountHost(1600, { filePath: () => '/ws/model.fluid.js' });
      const steps = recorder();
      host.register(STEPS, steps.module);
      const build = steps.context().models.build({ model: { path: 'a.part.js' } });
      expect(build.outcome).toEqual({ state: 'refused', status: 0, message: 'This page builds no models off screen.' });
      expect(build.request.file).toBe('a.part.js');
      await expect(steps.context().models.picture(build)).rejects.toThrow('not this workspace\'s');
      expect(() => steps.context().models.release(build)).not.toThrow();

      expect(WorkspaceHost.NO_MODELS.build({}).outcome).toEqual({ state: 'refused', status: 0, message: 'This page builds no models off screen.' });
      await expect(WorkspaceHost.NO_MODELS.picture(build)).rejects.toThrow('This page builds no models off screen.');
    });
  });

  it('a session holds values per model file: the file on screen\'s, each file keeping its own while another shows, in no storage', async () => {
    const { host } = mountHost();
    const steps = recorder();
    const workspace = host.register(STEPS, steps.module);
    await settle();
    const session = steps.context().session;
    host.handleSceneRendered({ rows: [], filePath: '/ws/a.part.js', complete: true });
    expect(session.get('step', 0)).toBe(0);
    session.set('step', 3);
    session.set('names', ['Base', 'Lid']);
    expect(session.get('step', 0)).toBe(3);
    // Another tab: its own values, none of the first file's.
    host.handleSceneRendered({ rows: [], filePath: '/ws/b.part.js', complete: true });
    expect(session.get('step', 0)).toBe(0);
    session.set('step', 9);
    // The page reads them through the handle, the file on screen's or any file's, open or not.
    expect(workspace.isOpen).toBe(false);
    expect(workspace.session().get('step', 0)).toBe(9);
    expect(workspace.session('/ws/a.part.js').get('names', [])).toEqual(['Base', 'Lid']);
    expect('set' in workspace.session()).toBe(false);
    // Back on the first tab: its values are there.
    host.handleSceneRendered({ rows: [], filePath: '/ws/a.part.js', complete: true });
    expect(session.get('step', 0)).toBe(3);
    // A render with no rows (an assembly) leaves the file as it was.
    host.handleSceneRendered();
    expect(session.get('step', 0)).toBe(3);
    // Memory only: the workspace's own state is remembered, its session is not.
    steps.context().state.set('numbers', true);
    const stored = Object.keys(localStorage).map(key => `${key} ${localStorage.getItem(key)}`).join(' ');
    expect(stored).toContain('fluidcad.workspace:steps:/ws');
    expect(stored).not.toMatch(/step"|Base|Lid/);
    expect(sessionStorage.length).toBe(0);

    // Nothing outlives the page, nor the workspace.
    mountPage();
    const next = mountHost();
    const again = recorder();
    const reloaded = next.host.register(STEPS, again.module);
    next.host.handleSceneRendered({ rows: [], filePath: '/ws/a.part.js', complete: true });
    expect(again.context().session.get('step', 0)).toBe(0);
    reloaded.dispose();
    expect(workspace.session('/ws/a.part.js').get('step', 0)).toBe(3);
    workspace.dispose();
    expect(workspace.session('/ws/a.part.js').get('step', 0)).toBe(0);
  });

  it('the page names the file on screen, an assembly\'s included, when it says which', () => {
    let file: string | null = '/ws/a.part.js';
    const { host } = mountHost(1600, { filePath: () => file });
    const steps = recorder();
    const workspace = host.register(STEPS, steps.module);
    host.handleSceneRendered({ rows: [], filePath: file, complete: true });
    steps.context().session.set('step', 3);
    file = '/ws/rig.assembly.js';
    host.handleSceneRendered();
    expect(steps.context().session.get('step', 0)).toBe(0);
    steps.context().session.set('step', 5);
    expect(workspace.session('/ws/rig.assembly.js').get('step', 0)).toBe(5);
    expect(workspace.session('/ws/a.part.js').get('step', 0)).toBe(3);
  });

  it('every workspace is told the timeline\'s active row: with a render, and when it changes between renders', () => {
    const { host } = mountHost();
    const steps = recorder();
    const other = recorder();
    host.register(STEPS, steps.module).setOpen(true);
    host.register({ ...STEPS, id: 'other' }, other.module);
    const part = { id: 'p1', type: 'part', name: 'Base', sceneShapes: [] } as unknown as SceneObjectRender;
    let told: unknown;
    host.register({ ...STEPS, id: 'third' }, { mount: () => ({ onSceneRendered: render => (told = render?.activeRow) }) });
    host.handleSceneRendered({ rows: [part], filePath: '/ws/a.part.js', complete: true, activeRow: part });
    expect(told).toBe(part);
    host.handleActiveRow(null);
    host.handleActiveRow(part);
    expect(steps.calls.filter(call => call.startsWith('active'))).toEqual(['active null', 'active p1']);
    expect(other.calls.filter(call => call.startsWith('active'))).toEqual(['active null', 'active p1']);
  });

  it('a workspace lights the model through the host, and closes itself', () => {
    const { host } = mountHost();
    const steps = recorder();
    const workspace = host.register(STEPS, steps.module);
    workspace.setOpen(true);
    steps.context().model.highlight([{ shapeId: 'solid-1', kind: 'face', index: 2, color: '#4DA5DF' }]);
    expect(drawn.at(-1)).toEqual([{ shapeId: 'solid-1', kind: 'face', index: 2, color: '#4DA5DF' }]);
    steps.context().close();
    expect(workspace.isOpen).toBe(false);
    expect(steps.context().isOpen).toBe(false);
  });

  // The full slot (2.10): a workspace in the model's place, a document tab's content.
  it('the full slot takes the model\'s place: the scene hidden, not rebuilt nor framed again, and back as it was when the workspace goes', async () => {
    const { host, refitModel } = mountHost();
    const report = recorder();
    const workspace = host.register(REPORT, report.module);
    await settle();
    const root = workspace.surface.root;
    // Seated by CSS on the model's area: from the docked column's left edge to the split workspace, under the toolbars, opaque.
    for (const name of [
      'top-[var(--fluidcad-chrome-top,104px)]', 'left-[var(--fluidcad-panel-left,0px)]',
      'right-[var(--fluidcad-scene-right,0px)]', 'bottom-[var(--fluidcad-scene-bottom,0px)]', 'z-[119]', 'bg-base-100',
    ]) {
      expect(root.classList).toContain(name);
    }
    expect(root.classList).not.toContain('panel-bg');
    const canvas = document.createElement('canvas');
    scene.appendChild(canvas);

    expect(host.openForDocument({ workspace: 'report' }, '/ws/r.html')).toBe(true);
    expect(workspace.isOpen).toBe(true);
    expect(root.classList.contains('hidden')).toBe(false);
    expect(host.openElement('full')).toBe(root);
    // The scene hidden, still in the page; the viewer marked, which hides the readouts over it.
    expect(scene.style.visibility).toBe('hidden');
    expect(scene.isConnected).toBe(true);
    expect(container.dataset.workspaceFull).toBe('report');
    // Nothing laid out: no room taken, no splitter, no seating call.
    expect(cssVar('--fluidcad-scene-right')).toBe('');
    expect(cssVar('--fluidcad-scene-bottom')).toBe('');
    expect(container.querySelector('[data-ref="workspace-splitter"]')!.classList.contains('hidden')).toBe(true);
    expect(report.calls.filter(call => call === 'beside' || call === 'stacked')).toEqual([]);

    host.leaveDocument();
    expect(workspace.isOpen).toBe(false);
    expect(root.classList.contains('hidden')).toBe(true);
    expect(scene.style.visibility).toBe('');
    expect(container.dataset.workspaceFull).toBeUndefined();
    // The same canvas, never taken down, and the model not framed again either way.
    expect([...scene.children]).toEqual([canvas]);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    expect(refitModel).not.toHaveBeenCalled();
    // Its tab opened it, not the user: nothing remembered.
    expect(localStorage.getItem('fluidcad.workspace:report:/ws')).toBeNull();
  });


  it('a full workspace that keeps the panel column marks the viewer for it, and an `.html` page\'s does not', async () => {
    mountPage();
    sceneKind = 'drawing';
    const { host } = mountHost();
    host.register(REPORT, recorder().module);
    host.register({ id: 'paper', title: 'Paper', slot: 'full', scenes: ['drawing'], keepsPanels: true, remember: false }, recorder().module);
    await settle();
    expect(host.openForDocument({ workspace: 'paper', subject: 'none' }, '/ws/a.drawing.js')).toBe(true);
    expect(container.dataset.workspaceFull).toBe('paper');
    expect('workspaceFullPanels' in container.dataset).toBe(true);
    // The page of another document takes the place: it covers the column as before.
    expect(host.openForDocument({ workspace: 'report' }, '/ws/r.html')).toBe(true);
    expect(container.dataset.workspaceFull).toBe('report');
    expect('workspaceFullPanels' in container.dataset).toBe(false);
    host.leaveDocument();
    expect(container.dataset.workspaceFull).toBeUndefined();
    expect('workspaceFullPanels' in container.dataset).toBe(false);
    // Back on the drawing, then a part's scene: the workspace is not a part's.
    host.openForDocument({ workspace: 'paper', subject: 'none' }, '/ws/a.drawing.js');
    expect('workspaceFullPanels' in container.dataset).toBe(true);
    sceneKind = 'part';
    host.handleSceneRendered({ rows: [], filePath: '/ws/a.part.js', complete: true });
    expect(container.dataset.workspaceFull).toBeUndefined();
    expect('workspaceFullPanels' in container.dataset).toBe(false);
    expect(scene.style.visibility).toBe('');
  });
  it('a workspace that keeps the panel column is seated under it, and the column under the toolbar, so a toolbar tooltip is drawn over both', async () => {
    mountPage();
    sceneKind = 'drawing';
    const { host } = mountHost();
    host.register(REPORT, recorder().module);
    host.register({ id: 'paper', title: 'Paper', slot: 'full', scenes: ['drawing'], keepsPanels: true, remember: false }, recorder().module);
    await settle();
    const root = (id: string) => container.querySelector<HTMLElement>(`:scope > [data-ref="workspace"][data-workspace="${id}"]`)!;
    // The mark styles.css goes by is the workspace's own, for its life; an `.html` page's has none.
    expect('workspaceKeepsPanels' in root('paper').dataset).toBe(true);
    expect('workspaceKeepsPanels' in root('report').dataset).toBe(false);
    host.openForDocument({ workspace: 'paper', subject: 'none' }, '/ws/a.drawing.js');
    expect('workspaceFullPanels' in container.dataset).toBe(true);

    // The layers, as styles.css and the classes give them: workspace < column < toolbar < top bar.
    const css = readFileSync(resolve(import.meta.dirname, '../src/styles.css'), 'utf8');
    const layer = (selector: string) => {
      const rule = new RegExp(`${selector.replace(/[[\]>]/g, '\\$&')}\\s*\\{\\s*z-index:\\s*(\\d+);`).exec(css);
      expect(rule, `styles.css needs a z-index rule for ${selector}`).not.toBeNull();
      return Number(rule![1]);
    };
    const classLayer = (file: string, pattern: RegExp) => Number(pattern.exec(readFileSync(resolve(import.meta.dirname, file), 'utf8'))![1]);
    const workspace = layer('[data-workspace-full-panels] > [data-workspace-keeps-panels]');
    const column = layer('[data-workspace-full-panels] > [data-rail-panel]');
    const toolbar = classLayer('../src/ui/navbar/navbar.ts', /absolute top-12 left-0 right-0 h-14 z-\[(\d+)\]/);
    const topBar = classLayer('../src/ui/top-bar.ts', /absolute top-0 left-0 right-0 h-12 z-\[(\d+)\]/);
    const fullSeat = Number(/z-\[(\d+)\]/.exec(root('paper').className)![1]);
    expect(workspace).toBeLessThan(column);
    expect(column).toBeLessThan(toolbar);
    expect(toolbar).toBeLessThan(topBar);
    // Neither is lifted over the full slot's own layer, which every other full workspace keeps.
    expect(column).toBeLessThanOrEqual(fullSeat);
    // Over everything the scene's own overlays sit in (z 99 to 116).
    expect(workspace).toBeGreaterThan(116);
  });

  it('a split workspace stays beside a full workspace: the full slot takes only the model\'s place, and each comes and goes leaving the other be', async () => {
    const { host } = mountHost();
    const split = host.register(STEPS, recorder().module);
    const workspace = host.register(REPORT, recorder().module);
    await settle();
    split.setOpen(true);
    const right = cssVar('--fluidcad-scene-right');
    expect(right).not.toBe('');
    host.openForDocument({ workspace: 'report' }, '/ws/r.html');
    expect(split.isOpen).toBe(true);
    expect(workspace.isOpen).toBe(true);
    expect(host.openElement('split')).toBe(split.surface.root);
    // The page's right edge reads the room the split workspace takes.
    expect(cssVar('--fluidcad-scene-right')).toBe(right);
    split.setOpen(false);
    expect(workspace.isOpen).toBe(true);
    expect(cssVar('--fluidcad-scene-right')).toBe('');
    split.setOpen(true);
    expect(workspace.isOpen).toBe(true);
    host.leaveDocument();
    expect(split.isOpen).toBe(true);
    expect(memoryOf('steps')!.open).toBe(true);
  });

  describe('a split workspace maximized (WP F3)', () => {
    const splitter = () => container.querySelector<HTMLElement>('[data-ref="workspace-splitter"]')!;
    const maximizeButton = (handle: { surface: { root: HTMLElement } }) =>
      handle.surface.root.querySelector<HTMLButtonElement>('[data-ref="workspace-maximize"]')!;
    const twoFrames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const escape = (target: EventTarget = document.body) => {
      const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return event;
    };

    it('its maximize button puts it in the model\'s place, the scene hidden and kept, and pressed again puts it back beside the model', async () => {
      const { host, refitModel } = mountHost();
      const steps = recorder();
      const workspace = host.register(STEPS, steps.module);
      await settle();
      workspace.setOpen(true);
      await twoFrames();
      refitModel.mockClear();
      const root = workspace.surface.root;
      const right = cssVar('--fluidcad-scene-right');
      steps.calls.length = 0;

      maximizeButton(workspace).click();
      // Seated by CSS on the model's area, as the full slot is, to the window's edges, opaque and over the scene's overlays.
      for (const name of ['top-[var(--fluidcad-chrome-top,104px)]', 'left-[var(--fluidcad-panel-left,0px)]', 'right-0', 'bottom-0', 'z-[119]', 'bg-base-100']) {
        expect(root.classList).toContain(name);
      }
      expect(root.classList).not.toContain('z-[90]');
      expect(root.classList).not.toContain('border-l');
      expect(root.style.width).toBe('');
      expect(splitter().classList.contains('hidden')).toBe(true);
      // The scene hidden and kept, with the room it had: the readouts over it step back.
      expect(scene.style.visibility).toBe('hidden');
      expect(container.dataset.workspaceFull).toBe('steps');
      expect(cssVar('--fluidcad-scene-right')).toBe(right);
      // The workspace is told how it is seated, never of the button.
      expect(steps.calls).toContain('beside maximized');
      expect(maximizeButton(workspace).getAttribute('aria-pressed')).toBe('true');
      expect(memoryOf('steps')).toMatchObject({ maximized: true, ratio: 0.55 });

      maximizeButton(workspace).click();
      expect(root.classList).toContain('z-[90]');
      expect(root.classList).toContain('panel-bg');
      expect(root.classList).toContain('border-l');
      expect(root.classList).not.toContain('z-[119]');
      expect(root.style.width).not.toBe('');
      expect(splitter().classList.contains('hidden')).toBe(false);
      expect(scene.style.visibility).toBe('');
      expect(container.dataset.workspaceFull).toBeUndefined();
      expect(steps.calls.filter(call => call.startsWith('beside'))).toEqual(['beside maximized', 'beside']);
      expect(memoryOf('steps')).toMatchObject({ maximized: false });
      // Nothing was framed again either way: the scene kept its size.
      await twoFrames();
      expect(refitModel).not.toHaveBeenCalled();
    });

    it('Esc puts it back when nothing else takes it: not one a handler consumed, typed into a field, or ending a pick', async () => {
      const { host } = mountHost();
      const steps = recorder();
      const workspace = host.register(STEPS, steps.module);
      await settle();
      workspace.setOpen(true);
      // A pick armed when it is maximized ends: there is no model to click.
      const ended = vi.fn();
      steps.context().model.pick({ hint: 'One', onPick: vi.fn(), onCancel: ended });
      maximizeButton(workspace).click();
      expect(host.isPicking).toBe(false);
      expect(ended).toHaveBeenCalledTimes(1);

      // An Esc a dialog took first is the dialog's.
      const consume = (event: KeyboardEvent) => event.preventDefault();
      document.addEventListener('keydown', consume);
      escape();
      document.removeEventListener('keydown', consume);
      expect(scene.style.visibility).toBe('hidden');
      // One typed into a text field is the field's.
      const input = document.createElement('input');
      container.appendChild(input);
      expect(escape(input).defaultPrevented).toBe(false);
      expect(scene.style.visibility).toBe('hidden');
      // A pick armed meanwhile takes the Esc first.
      const onCancel = vi.fn();
      steps.context().model.pick({ hint: 'Two', onPick: vi.fn(), onCancel });
      escape();
      expect(onCancel).toHaveBeenCalledTimes(1);
      expect(scene.style.visibility).toBe('hidden');

      // Nothing else takes it: it is the host's, and the workspace is back beside the model.
      expect(escape().defaultPrevented).toBe(true);
      expect(scene.style.visibility).toBe('');
      expect(steps.calls.at(-1)).toBe('beside');
      expect(memoryOf('steps')).toMatchObject({ maximized: false });
      // Back beside the model, Esc is not the host's.
      expect(escape().defaultPrevented).toBe(false);
    });

    it('closing it gives the model back; it opens maximized again, on any model, after a page loaded again too', async () => {
      const first = mountHost();
      const workspace = first.host.register(STEPS, recorder().module);
      await settle();
      workspace.setOpen(true);
      maximizeButton(workspace).click();
      workspace.setOpen(false);
      expect(scene.style.visibility).toBe('');
      expect(container.dataset.workspaceFull).toBeUndefined();
      // Esc is not the host's while it is closed.
      expect(escape().defaultPrevented).toBe(false);
      workspace.setOpen(true);
      expect(scene.style.visibility).toBe('hidden');
      expect(memoryOf('steps')).toMatchObject({ open: true, maximized: true });
      // The page goes: what is remembered stays as it was.
      workspace.dispose();
      expect(scene.style.visibility).toBe('');

      mountPage();
      const second = mountHost();
      const again = recorder();
      const reloaded = second.host.register(STEPS, again.module);
      await settle();
      expect(reloaded.isOpen).toBe(true);
      expect(again.calls).toContain('beside maximized');
      expect(scene.style.visibility).toBe('hidden');
      expect(maximizeButton(reloaded).getAttribute('aria-pressed')).toBe('true');
      escape();
      expect(scene.style.visibility).toBe('');
      reloaded.setOpen(false);
    });

    it('a workspace in the full slot takes the model\'s place from it, the button off meanwhile, and gives it back when it goes', async () => {
      const { host } = mountHost();
      const split = recorder();
      const steps = host.register(STEPS, split.module);
      const report = host.register(REPORT, recorder().module);
      await settle();
      steps.setOpen(true);
      maximizeButton(steps).click();
      host.openForDocument({ workspace: 'report' }, '/ws/r.html');
      expect(report.isOpen).toBe(true);
      // Beside the document's page, as a split workspace is; the model stays covered by the page.
      expect(steps.surface.root.classList).toContain('z-[90]');
      expect(split.calls.at(-1)).toBe('beside');
      expect(container.dataset.workspaceFull).toBe('report');
      expect(scene.style.visibility).toBe('hidden');
      expect(maximizeButton(steps).disabled).toBe(true);
      // Esc is not the host's meanwhile, and the memory stays as the user left it.
      expect(escape().defaultPrevented).toBe(false);
      expect(memoryOf('steps')).toMatchObject({ maximized: true });

      host.leaveDocument();
      expect(steps.surface.root.classList).toContain('z-[119]');
      expect(split.calls.at(-1)).toBe('beside maximized');
      expect(container.dataset.workspaceFull).toBe('steps');
      expect(scene.style.visibility).toBe('hidden');
      expect(maximizeButton(steps).disabled).toBe(false);
      steps.setOpen(false);
      expect(scene.style.visibility).toBe('');
    });
  });

  it('a pick of the model ends when a full workspace covers it, told as Esc tells it, and its hint steps back with the scene', async () => {
    const { host, onPickingChange } = mountHost();
    const steps = recorder();
    host.register(STEPS, steps.module).setOpen(true);
    host.register(REPORT, recorder().module);
    await settle();
    const onCancel = vi.fn();
    steps.context().model.pick({ hint: 'Pick a face', onPick: () => {}, onCancel });
    const hint = container.querySelector<HTMLElement>('[data-ref="workspace-pick-hint"]')!;
    expect(hint.dataset.sceneOverlay).toBe('');
    expect(host.isPicking).toBe(true);
    host.openForDocument({ workspace: 'report' }, '/ws/r.html');
    expect(host.isPicking).toBe(false);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onPickingChange).toHaveBeenCalledTimes(2);
    expect(hint.classList.contains('hidden')).toBe(true);
  });

  // Document kinds (WP 4.2): a fake kind whose files (`*.report.json`) show
  // the Report workspace in the model's place, as an `.html` file shows its page.
  const REPORT_DOC = { id: 'report', workspace: 'report' };
  const memoryOf = (id: string) => JSON.parse(localStorage.getItem(`fluidcad.workspace:${id}:/ws`) ?? 'null') as { open: boolean } | null;

  it('a document\'s tab opens its kind\'s full workspace on the file and leaving the tab closes it; a kind whose workspace is no full one of the host\'s is the page\'s', async () => {
    const { host } = mountHost();
    const report = recorder();
    const workspace = host.register(REPORT, report.module);
    const steps = host.register(STEPS, recorder().module);
    await settle();
    expect(host.openForDocument(REPORT_DOC, '/ws/a.report.json')).toBe(true);
    expect(workspace.isOpen).toBe(true);
    expect(report.calls).toContain('show {"document":"/ws/a.report.json"}');
    host.handleSceneRendered();
    expect(workspace.isOpen).toBe(true);
    host.leaveDocument();
    expect(workspace.isOpen).toBe(false);
    expect(report.calls.at(-1)).toBe('hide');
    host.handleSceneRendered();
    expect(workspace.isOpen).toBe(false);
    // The Parameters column is the page's own; a split workspace is no document's.
    expect(host.openForDocument({ workspace: 'parameters' }, '/ws/project.params.js')).toBe(false);
    expect(host.openForDocument({}, '/ws/x.report.json')).toBe(false);
    expect(host.openForDocument({ workspace: 'steps' }, '/ws/x.steps.json')).toBe(false);
    expect(steps.isOpen).toBe(false);
    // Entering one of those leaves the document before it all the same.
    host.openForDocument(REPORT_DOC, '/ws/a.report.json');
    host.openForDocument({ workspace: 'parameters' }, '/ws/project.params.js');
    expect(workspace.isOpen).toBe(false);
    expect(scene.style.visibility).toBe('');
    expect(memoryOf('report')).toBeNull();
  });

  it('the workspace goes from file to file without closing, is told again only what is new, and its tab brings it back if it closed while the file stays active', async () => {
    const { host } = mountHost();
    const report = recorder();
    const workspace = host.register(REPORT, report.module);
    await settle();
    host.openForDocument(REPORT_DOC, '/ws/a.report.json');
    host.openForDocument(REPORT_DOC, '/ws/b.report.json');
    host.openForDocument(REPORT_DOC, '/ws/b.report.json');
    host.openForDocument(REPORT_DOC, '/ws/b.report.json', { id: 'v3' });
    expect(report.calls.filter(call => /^(show|hide)/.test(call))).toEqual([
      'show {"document":"/ws/a.report.json"}', 'show {"document":"/ws/b.report.json"}', 'show {"id":"v3"}',
    ]);
    expect(scene.style.visibility).toBe('hidden');
    // Closed by itself: the model is back, and its tab clicked again opens it on what it was told last.
    report.context().close();
    expect(workspace.isOpen).toBe(false);
    expect(scene.style.visibility).toBe('');
    host.openForDocument(REPORT_DOC, '/ws/b.report.json');
    expect(workspace.isOpen).toBe(true);
    expect(report.calls.at(-1)).toBe('show {"id":"v3"}');
  });

  it('one workspace holds the full slot: a document of another kind takes it over, the model staying covered', async () => {
    const { host } = mountHost();
    const report = host.register(REPORT, recorder().module);
    const sheet = host.register({ id: 'sheet', title: 'Sheet', slot: 'full' }, recorder().module);
    await settle();
    host.openForDocument(REPORT_DOC, '/ws/a.report.json');
    host.openForDocument({ workspace: 'sheet' }, '/ws/b.sheet.json');
    expect(report.isOpen).toBe(false);
    expect(sheet.isOpen).toBe(true);
    expect(scene.style.visibility).toBe('hidden');
    expect(container.dataset.workspaceFull).toBe('sheet');
    host.leaveDocument();
    expect(sheet.isOpen).toBe(false);
    expect(scene.style.visibility).toBe('');
  });

  it('a render that takes the document\'s workspace away brings it back while the file stays active, and not after', async () => {
    const { host } = mountHost();
    sceneKind = 'part';
    const rig = host.register({ id: 'rig', title: 'Rig', slot: 'full', scenes: ['assembly'] }, recorder().module);
    await settle();
    // Not for this scene: it waits for one it applies to.
    expect(host.openForDocument({ workspace: 'rig' }, '/ws/arm.rig.json')).toBe(true);
    expect(rig.isOpen).toBe(false);
    sceneKind = 'assembly';
    host.handleSceneRendered();
    expect(rig.isOpen).toBe(true);
    sceneKind = 'part';
    host.handleSceneRendered();
    expect(rig.isOpen).toBe(false);
    expect(scene.style.visibility).toBe('');
    sceneKind = 'assembly';
    host.handleSceneRendered();
    expect(rig.isOpen).toBe(true);
    host.leaveDocument();
    expect(rig.isOpen).toBe(false);
    sceneKind = 'part';
    host.handleSceneRendered();
    sceneKind = 'assembly';
    host.handleSceneRendered();
    expect(rig.isOpen).toBe(false);
    expect(memoryOf('rig')).toBeNull();
  });

  // A document about a model (WP 4.3): its kind's workspace opens beside the
  // model, in the split slot, while its tab is active; the model stays.
  const JOB_WORKSPACE: WorkspaceSpec = { id: 'sheets', title: 'Sheets', slot: 'split' };
  const JOB_DOC = { id: 'job', workspace: 'sheets', subject: 'field' as const };
  const JOB_ARGS = { document: 'a.job.json', subject: 'bracket.part.js' };

  /** What the workspace was last shown with. */
  const lastShow = (calls: string[]) => calls.filter(call => call.startsWith('show')).at(-1);

  /** The split workspace with a launcher, as a package's split workspace has one. */
  function sheetsWithLauncher(host: WorkspaceHost) {
    const sheets = recorder();
    const workspace = host.register(JOB_WORKSPACE, sheets.module);
    const launcher = { onClick: undefined as (() => void) | undefined, setActive: vi.fn() };
    workspace.bindLauncher(launcher);
    return { sheets, workspace, launcher };
  }

  it('a document about a model opens its kind\'s split workspace beside the model on the file, and leaving its tab closes it', async () => {
    const { host } = mountHost();
    const { sheets, workspace, launcher } = sheetsWithLauncher(host);
    await settle();
    // Beside the model, not in its place: the tab does not become the one the workspace shows.
    expect(host.openForDocument(JOB_DOC, '/ws/a.job.json', JOB_ARGS)).toBe(false);
    expect(workspace.isOpen).toBe(true);
    expect(sheets.calls).toContain(`show ${JSON.stringify(JOB_ARGS)}`);
    expect(scene.style.visibility).toBe('');
    expect(cssVar('--fluidcad-scene-right')).not.toBe('');
    expect(host.openElement('split')).toBe(workspace.surface.root);
    expect(launcher.setActive).toHaveBeenLastCalledWith(true);
    expect(sheets.context().document).toBe('/ws/a.job.json');
    expect(host.documentPath).toBe('/ws/a.job.json');
    host.handleSceneRendered();
    expect(workspace.isOpen).toBe(true);
    host.leaveDocument();
    expect(workspace.isOpen).toBe(false);
    expect(sheets.context().document).toBeNull();
    expect(host.documentPath).toBeNull();
    expect(cssVar('--fluidcad-scene-right')).toBe('');
    host.handleSceneRendered();
    expect(workspace.isOpen).toBe(false);
    // A kind about no model does not open a split workspace.
    expect(host.openForDocument({ workspace: 'sheets', subject: 'none' }, '/ws/b.job.json')).toBe(false);
    expect(workspace.isOpen).toBe(false);
  });

  it('another document\'s tab closes the workspace, or tells it the new file when its kind opens the same workspace', async () => {
    const { host } = mountHost();
    const { sheets, workspace } = sheetsWithLauncher(host);
    const report = host.register(REPORT, recorder().module);
    await settle();
    host.openForDocument(JOB_DOC, '/ws/a.job.json', JOB_ARGS);
    host.openForDocument(JOB_DOC, '/ws/b.job.json', { document: 'b.job.json', subject: null });
    expect(workspace.isOpen).toBe(true);
    expect(sheets.calls.filter(call => /^(show|hide)/.test(call))).toEqual([
      `show ${JSON.stringify(JOB_ARGS)}`, 'show {"document":"b.job.json","subject":null}',
    ]);
    expect(sheets.context().document).toBe('/ws/b.job.json');
    // A page in the model's place: the split workspace goes, the page comes.
    expect(host.openForDocument({ workspace: 'report' }, '/ws/r.html')).toBe(true);
    expect(workspace.isOpen).toBe(false);
    expect(report.isOpen).toBe(true);
    expect(sheets.context().document).toBeNull();
  });

  it('closed by hand, it stays closed while its file stays active, through renders, and its tab activated again opens it', async () => {
    const { host } = mountHost();
    const { sheets, workspace } = sheetsWithLauncher(host);
    await settle();
    host.openForDocument(JOB_DOC, '/ws/a.job.json', JOB_ARGS);
    workspace.surface.root.querySelector<HTMLButtonElement>('[data-ref="close"]')!.click();
    expect(workspace.isOpen).toBe(false);
    host.handleSceneRendered();
    host.handleSceneRendered({ rows: [], filePath: '/ws/bracket.part.js', complete: true });
    expect(workspace.isOpen).toBe(false);
    // The model it names changes meanwhile: it is told when it opens, not opened for it.
    host.updateDocument('/ws/a.job.json', { document: 'a.job.json', subject: 'plate.part.js' });
    expect(workspace.isOpen).toBe(false);
    host.openForDocument(JOB_DOC, '/ws/a.job.json');
    expect(workspace.isOpen).toBe(true);
    expect(lastShow(sheets.calls)).toBe('show {"document":"a.job.json","subject":"plate.part.js"}');
    // Nothing of it remembered: it was the document's.
    expect(memoryOf('sheets')).toBeNull();
  });

  it('tells the open workspace when the document names another model, and nothing when it names the same', async () => {
    const { host } = mountHost();
    const { sheets } = sheetsWithLauncher(host);
    await settle();
    host.openForDocument(JOB_DOC, '/ws/a.job.json', JOB_ARGS);
    const shows = () => sheets.calls.filter(call => call.startsWith('show')).length;
    host.updateDocument('/ws/a.job.json', JOB_ARGS);
    host.updateDocument('/ws/other.job.json', { document: 'other.job.json', subject: null });
    expect(shows()).toBe(1);
    host.updateDocument('/ws/a.job.json', { document: 'a.job.json', subject: null });
    expect(shows()).toBe(2);
    // Activated again with what it was told last: nothing new.
    host.openForDocument(JOB_DOC, '/ws/a.job.json', { document: 'a.job.json', subject: null });
    expect(shows()).toBe(2);
  });

  it('remembers nothing of a document\'s workspace: a page loaded again opens it closed', async () => {
    const first = mountHost();
    sheetsWithLauncher(first.host);
    await settle();
    first.host.openForDocument(JOB_DOC, '/ws/a.job.json', JOB_ARGS);
    first.host.handleSceneRendered();
    expect(localStorage.getItem('fluidcad.workspace:sheets:/ws')).toBeNull();
    mountPage();
    const second = mountHost();
    const { workspace } = sheetsWithLauncher(second.host);
    await settle();
    second.host.handleSceneRendered();
    expect(workspace.isOpen).toBe(false);
  });

  it('the launcher and the document open one workspace and do not fight over it', async () => {
    const { host } = mountHost();
    const { sheets, workspace, launcher } = sheetsWithLauncher(host);
    await settle();

    // The document holds it: the launcher closes it, and opens it again on the document.
    host.openForDocument(JOB_DOC, '/ws/a.job.json', JOB_ARGS);
    launcher.onClick!();
    expect(workspace.isOpen).toBe(false);
    expect(launcher.setActive).toHaveBeenLastCalledWith(false);
    host.handleSceneRendered();
    expect(workspace.isOpen).toBe(false);
    launcher.onClick!();
    expect(workspace.isOpen).toBe(true);
    expect(lastShow(sheets.calls)).toBe(`show ${JSON.stringify(JOB_ARGS)}`);
    expect(sheets.context().document).toBe('/ws/a.job.json');
    host.leaveDocument();
    expect(workspace.isOpen).toBe(false);
    expect(memoryOf('sheets')).toBeNull();

    // The user had it open: the document takes it, and leaving gives it back, open on no document.
    launcher.onClick!();
    expect(memoryOf('sheets')!.open).toBe(true);
    host.openForDocument(JOB_DOC, '/ws/a.job.json', JOB_ARGS);
    expect(lastShow(sheets.calls)).toBe(`show ${JSON.stringify(JOB_ARGS)}`);
    host.leaveDocument();
    expect(workspace.isOpen).toBe(true);
    expect(lastShow(sheets.calls)).toBe('show');
    expect(sheets.context().document).toBeNull();
    expect(memoryOf('sheets')!.open).toBe(true);

    // Closed by hand while the document held it: the user closed it, and it stays closed after.
    host.openForDocument(JOB_DOC, '/ws/a.job.json', JOB_ARGS);
    workspace.surface.root.querySelector<HTMLButtonElement>('[data-ref="close"]')!.click();
    host.leaveDocument();
    expect(workspace.isOpen).toBe(false);
    expect(memoryOf('sheets')!.open).toBe(false);
    host.handleSceneRendered();
    expect(workspace.isOpen).toBe(false);
  });

  it('a split workspace the user had open comes back when the document\'s workspace that took its place goes', async () => {
    const { host } = mountHost();
    const steps = host.register(STEPS, recorder().module);
    const { workspace } = sheetsWithLauncher(host);
    await settle();
    steps.setOpen(true);
    host.openForDocument(JOB_DOC, '/ws/a.job.json', JOB_ARGS);
    expect(steps.isOpen).toBe(false);
    expect(workspace.isOpen).toBe(true);
    expect(memoryOf('steps')!.open).toBe(true);
    host.leaveDocument();
    expect(workspace.isOpen).toBe(false);
    expect(steps.isOpen).toBe(true);
  });

  it('the document\'s workspace going away leaves the document, and the model comes back', async () => {
    const { host } = mountHost();
    const workspace = host.register(REPORT, recorder().module);
    await settle();
    host.openForDocument(REPORT_DOC, '/ws/a.report.json');
    workspace.dispose();
    expect(scene.style.visibility).toBe('');
    expect(container.dataset.workspaceFull).toBeUndefined();
    host.leaveDocument();
    expect(host.openForDocument(REPORT_DOC, '/ws/a.report.json')).toBe(false);
  });

  // WP 5.9: a split workspace belongs to the model it was opened beside. The
  // page names the model on screen (`filePath`), as main.ts does; no model
  // on screen is no scene at all.
  describe('split workspaces belong to their model', () => {
    let onScreen: string | null;

    beforeEach(() => {
      onScreen = null;
      sceneKind = null;
    });

    /** A host whose page says which model is on screen. */
    function tiedHost(env: Partial<WorkspaceHostEnv> = {}) {
      return mountHost(1600, { filePath: () => onScreen, ...env });
    }

    /** `file` comes on screen (null: none, the last model tab closed), as a render tells it. */
    function show(host: WorkspaceHost, file: string | null, kind: WorkspaceSceneKind = 'part') {
      onScreen = file;
      sceneKind = file === null ? null : kind;
      host.handleSceneRendered(file === null ? undefined : { rows: [], filePath: file, complete: true });
    }

    /** What the project remembers of a workspace, as stored. */
    const stored = (id: string) => JSON.parse(localStorage.getItem(`fluidcad.workspace:${id}:/ws`) ?? 'null') as
      { open: boolean; files?: string[]; ratio: number; state: Record<string, unknown> } | null;

    it('opened beside a model it belongs to that model, from the project\'s root, by every route', async () => {
      const { host } = tiedHost();
      const steps = host.register(STEPS, recorder().module);
      const launcher = refusable();
      steps.bindLauncher(launcher);
      await settle();
      show(host, '/ws/parts/a.part.js');
      launcher.onClick!();
      expect(stored('steps')).toMatchObject({ open: false, files: ['parts/a.part.js'] });
      // The page's code, an agent, a command: the same.
      steps.setOpen(false);
      expect(stored('steps')!.files).toEqual([]);
      steps.open({ id: 'v1' });
      expect(stored('steps')!.files).toEqual(['parts/a.part.js']);
    });

    it('another model on screen takes it away, the scene\'s doing: its model back, it opens again, shown what it had there', async () => {
      const { host } = tiedHost();
      const steps = recorder();
      const workspace = host.register(STEPS, steps.module);
      const launcher = refusable();
      workspace.bindLauncher(launcher);
      await settle();
      show(host, '/ws/a.part.js');
      workspace.open({ page: 2 });
      show(host, '/ws/b.part.js');
      expect(workspace.isOpen).toBe(false);
      // Hidden before the render is told: its session was still the model it was shown on.
      expect(steps.calls.slice(-2)).toEqual(['hide', 'render /ws/b.part.js']);
      expect(launcher.setActive).toHaveBeenLastCalledWith(false);
      // Not the user's doing: it is still open on its model.
      expect(stored('steps')!.files).toEqual(['a.part.js']);
      show(host, '/ws/a.part.js');
      expect(workspace.isOpen).toBe(true);
      expect(steps.calls.slice(-3)).toEqual(['render /ws/a.part.js', 'show {"page":2}', 'beside']);
      expect(launcher.setActive).toHaveBeenLastCalledWith(true);
    });

    it('open on one model and closed on another: each model keeps its own', async () => {
      const { host } = tiedHost();
      const steps = recorder();
      const workspace = host.register(STEPS, steps.module);
      await settle();
      show(host, '/ws/a.part.js');
      workspace.open({ on: 'a' });
      show(host, '/ws/b.part.js');
      workspace.open({ on: 'b' });
      expect(stored('steps')!.files).toEqual(['a.part.js', 'b.part.js']);
      // Open on both: one workspace, staying open, told each model's arguments as they come.
      const hides = steps.calls.filter(call => call === 'hide').length;
      show(host, '/ws/a.part.js');
      expect(workspace.isOpen).toBe(true);
      expect(steps.calls.slice(-2)).toEqual(['render /ws/a.part.js', 'show {"on":"a"}']);
      show(host, '/ws/b.part.js');
      expect(steps.calls.slice(-2)).toEqual(['render /ws/b.part.js', 'show {"on":"b"}']);
      expect(steps.calls.filter(call => call === 'hide')).toHaveLength(hides);
      // Closed by hand on B: closed there, still open on A.
      workspace.setOpen(false);
      expect(stored('steps')!.files).toEqual(['a.part.js']);
      show(host, '/ws/c.part.js');
      show(host, '/ws/b.part.js');
      expect(workspace.isOpen).toBe(false);
      show(host, '/ws/a.part.js');
      expect(workspace.isOpen).toBe(true);
      // The same model rendered again changes nothing.
      const shows = steps.calls.filter(call => call.startsWith('show')).length;
      show(host, '/ws/a.part.js');
      expect(steps.calls.filter(call => call.startsWith('show'))).toHaveLength(shows);
    });

    it('one model has one split workspace: opening another there closes the first on that model only', async () => {
      const { host } = tiedHost();
      const steps = host.register(STEPS, recorder().module);
      const other = host.register({ ...STEPS, id: 'other', title: 'Other' }, recorder().module);
      await settle();
      show(host, '/ws/a.part.js');
      steps.setOpen(true);
      show(host, '/ws/b.part.js');
      steps.setOpen(true);
      other.setOpen(true);
      expect(steps.isOpen).toBe(false);
      expect(stored('steps')!.files).toEqual(['a.part.js']);
      expect(stored('other')!.files).toEqual(['b.part.js']);
      show(host, '/ws/a.part.js');
      expect(steps.isOpen).toBe(true);
      expect(other.isOpen).toBe(false);
      show(host, '/ws/b.part.js');
      expect(steps.isOpen).toBe(false);
      expect(other.isOpen).toBe(true);
    });

    it('remembers per model file across a page loaded again; its size and state stay one for the project', async () => {
      const first = tiedHost();
      const steps = recorder();
      const workspace = first.host.register(STEPS, steps.module);
      await settle();
      show(first.host, '/ws/a.part.js');
      workspace.setOpen(true);
      steps.context().state.set('numbers', true);
      show(first.host, '/ws/b.part.js');
      expect(stored('steps')).toEqual({ open: false, files: ['a.part.js'], ratio: 0.55, stackedRatio: 0.58, maximized: false, state: { numbers: true } });

      mountPage();
      const second = tiedHost();
      const again = recorder();
      const reloaded = second.host.register(STEPS, again.module);
      await settle();
      // The page comes back on B: closed there.
      show(second.host, '/ws/b.part.js');
      expect(reloaded.isOpen).toBe(false);
      show(second.host, '/ws/a.part.js');
      expect(reloaded.isOpen).toBe(true);
      // A page loaded again shows it with nothing: what it was shown with lives as long as the page.
      expect(again.calls.filter(call => call.startsWith('show'))).toEqual(['show']);
      expect(again.context().state.get('numbers', false)).toBe(true);
      // Registered late (a package's workspace), on its model already on screen: it opens at once.
      mountPage();
      const third = tiedHost();
      show(third.host, '/ws/a.part.js');
      const late = third.host.register(STEPS, recorder().module);
      await settle();
      expect(late.isOpen).toBe(true);
    });

    it('a memory from before workspaces belonged to models opens on the first model it applies to, once', async () => {
      localStorage.setItem('fluidcad.workspace:sheets:/ws', JSON.stringify({ open: true, ratio: 0.6, stackedRatio: 0.5, state: {} }));
      let facts: string[] = [];
      const { host } = tiedHost({ sceneFacts: () => facts });
      const workspace = host.register(SHEETS, recorder().module);
      await settle();
      // Not on a plain part.
      show(host, '/ws/plain.part.js');
      expect(workspace.isOpen).toBe(false);
      facts = ['sheetMetal'];
      show(host, '/ws/tray.part.js');
      expect(workspace.isOpen).toBe(true);
      expect(stored('sheets')).toMatchObject({ open: false, files: ['tray.part.js'], ratio: 0.6 });
      // Once: the next sheet metal model has it closed.
      show(host, '/ws/plate.part.js');
      expect(workspace.isOpen).toBe(false);
      show(host, '/ws/tray.part.js');
      expect(workspace.isOpen).toBe(true);
    });

    it('opened while no model is on screen, it belongs to the next model shown', async () => {
      const { host } = tiedHost();
      const steps = recorder();
      const workspace = host.register(STEPS, steps.module);
      await settle();
      workspace.open({ page: 1 });
      expect(workspace.isOpen).toBe(true);
      expect(stored('steps')).toMatchObject({ open: true, files: [] });
      show(host, '/ws/a.part.js');
      expect(workspace.isOpen).toBe(true);
      expect(stored('steps')).toMatchObject({ open: false, files: ['a.part.js'] });
      // It stayed open: not shown again for a model it came to belong to.
      expect(steps.calls.filter(call => call.startsWith('show'))).toEqual(['show {"page":1}']);
      show(host, '/ws/b.part.js');
      expect(workspace.isOpen).toBe(false);
      show(host, '/ws/a.part.js');
      expect(lastShow(steps.calls)).toBe('show {"page":1}');
      // Waiting for a model, it gives way to the workspace a model has open.
      mountPage();
      localStorage.clear();
      const next = tiedHost();
      const mine = next.host.register(STEPS, recorder().module);
      const waiting = next.host.register({ ...STEPS, id: 'waiting' }, recorder().module);
      await settle();
      show(next.host, '/ws/a.part.js');
      mine.setOpen(true);
      show(next.host, null);
      expect(mine.isOpen).toBe(false);
      waiting.setOpen(true);
      show(next.host, '/ws/b.part.js');
      expect(waiting.isOpen).toBe(true);
      expect(stored('waiting')!.files).toEqual(['b.part.js']);
      // Waiting and on screen when its model came, the user's latest: it takes that model.
      waiting.setOpen(false);
      show(next.host, null);
      waiting.setOpen(true);
      show(next.host, '/ws/a.part.js');
      expect(waiting.isOpen).toBe(true);
      expect(mine.isOpen).toBe(false);
      expect(stored('steps')!.files).toEqual([]);
    });

    it('a model\'s tab closed takes its workspace with it, and the file opened again brings it back', async () => {
      const { host } = tiedHost();
      const workspace = host.register(STEPS, recorder().module);
      await settle();
      show(host, '/ws/a.part.js');
      workspace.setOpen(true);
      // The last model tab closed: no model on screen.
      show(host, null);
      expect(workspace.isOpen).toBe(false);
      expect(stored('steps')!.files).toEqual(['a.part.js']);
      show(host, '/ws/a.part.js');
      expect(workspace.isOpen).toBe(true);
    });

    it('a file renamed keeps its workspaces; a file deleted takes them, and a rename the deletion was the first half of gives them back', async () => {
      const { host } = tiedHost();
      const steps = recorder();
      const workspace = host.register(STEPS, steps.module);
      await settle();
      show(host, '/ws/a.part.js');
      workspace.open({ page: 4 });
      show(host, '/ws/b.part.js');
      host.handleFileRenamed('/ws/a.part.js', '/ws/parts/bracket.part.js');
      expect(stored('steps')!.files).toEqual(['parts/bracket.part.js']);
      show(host, '/ws/parts/bracket.part.js');
      expect(workspace.isOpen).toBe(true);
      expect(lastShow(steps.calls)).toBe('show {"page":4}');
      // The model on screen renamed: it stays open, and the render under the new name is the same model.
      host.handleFileRenamed('/ws/parts/bracket.part.js', '/ws/parts/plate.part.js');
      expect(workspace.isOpen).toBe(true);
      const shows = steps.calls.filter(call => call.startsWith('show')).length;
      show(host, '/ws/parts/plate.part.js');
      expect(workspace.isOpen).toBe(true);
      expect(steps.calls.filter(call => call.startsWith('show'))).toHaveLength(shows);
      // The watcher tells the old name gone before the rename answers.
      host.handleFileRemoved('/ws/parts/plate.part.js');
      expect(stored('steps')!.files).toEqual([]);
      host.handleFileRenamed('/ws/parts/plate.part.js', '/ws/plate.part.js');
      expect(stored('steps')!.files).toEqual(['plate.part.js']);
      // Deleted: gone from the memory; open beside it while the scene shows it.
      host.handleFileRemoved('/ws/plate.part.js');
      expect(stored('steps')!.files).toEqual([]);
      expect(workspace.isOpen).toBe(true);
      show(host, '/ws/b.part.js');
      show(host, '/ws/plate.part.js');
      expect(workspace.isOpen).toBe(false);
      // Back on disk this page's life (a checkout in mid-flight): open on it again.
      host.handleFileAdded('/ws/plate.part.js');
      expect(stored('steps')!.files).toEqual(['plate.part.js']);
      expect(workspace.isOpen).toBe(true);
      // A file no workspace is open on changes nothing.
      host.handleFileRemoved('/ws/other.part.js');
      host.handleFileRenamed('/ws/other.part.js', '/ws/else.part.js');
      expect(stored('steps')!.files).toEqual(['plate.part.js']);
    });

    it('the scene still decides on top: a workspace open on a model whose render loses its fact closes, and comes back with it', async () => {
      let facts: string[] = ['sheetMetal'];
      const { host } = tiedHost({ sceneFacts: () => facts });
      const workspace = host.register(SHEETS, recorder().module);
      const launcher = refusable();
      workspace.bindLauncher(launcher);
      await settle();
      show(host, '/ws/tray.part.js');
      workspace.setOpen(true);
      facts = [];
      show(host, '/ws/tray.part.js');
      expect(workspace.isOpen).toBe(false);
      expect(launcher.setBlocked).toHaveBeenLastCalledWith('This model has no sheet metal part.');
      expect(stored('sheets')!.files).toEqual(['tray.part.js']);
      facts = ['sheetMetal'];
      show(host, '/ws/tray.part.js');
      expect(workspace.isOpen).toBe(true);
      // An assembly on screen: not its kind of scene.
      show(host, '/ws/rig.assembly.js', 'assembly');
      expect(workspace.isOpen).toBe(false);
      show(host, '/ws/tray.part.js');
      expect(workspace.isOpen).toBe(true);
    });

    /** A split workspace that follows the project, as Kerf declares it (WP F3). */
    const KERF: WorkspaceSpec = { id: 'kerf', title: 'Kerf', slot: 'split', follows: 'project' };

    it('one that follows the project stays open across models and a page loaded again, and its memory names no model (WP F3)', async () => {
      const first = tiedHost();
      const kerf = recorder();
      const workspace = first.host.register(KERF, kerf.module);
      await settle();
      show(first.host, '/ws/bench.part.js');
      workspace.open({ sheet: 1 });
      expect(stored('kerf')).toEqual({ open: true, ratio: 0.55, stackedRatio: 0.58, maximized: false, state: {} });
      kerf.calls.length = 0;
      show(first.host, '/ws/bench.assembly.js', 'assembly');
      expect(workspace.isOpen).toBe(true);
      // Neither taken away nor shown again: told only of the render.
      expect(kerf.calls).toEqual(['render /ws/bench.assembly.js']);
      show(first.host, '/ws/bench.part.js');
      // The last model tab closed: still open.
      show(first.host, null);
      expect(workspace.isOpen).toBe(true);
      expect(stored('kerf')).not.toHaveProperty('files');

      mountPage();
      const second = tiedHost();
      const reloaded = second.host.register(KERF, recorder().module);
      await settle();
      // Open in the project: open as soon as its memory is read, and on each model after.
      expect(reloaded.isOpen).toBe(true);
      show(second.host, '/ws/bench.assembly.js', 'assembly');
      expect(reloaded.isOpen).toBe(true);
      // Closed by hand it is closed in the project, whatever model comes.
      reloaded.setOpen(false);
      expect(stored('kerf')).toEqual({ open: false, ratio: 0.55, stackedRatio: 0.58, maximized: false, state: {} });
      show(second.host, '/ws/bench.part.js');
      expect(reloaded.isOpen).toBe(false);
    });

    it('one that follows the project reads no model files of its memory, and holds the split slot when a model\'s own workspace waits there', async () => {
      // Remembered while it followed the model: the files are not read.
      localStorage.setItem('fluidcad.workspace:kerf:/ws', JSON.stringify({ open: false, files: ['bench.part.js'], ratio: 0.6, stackedRatio: 0.5, state: {} }));
      const { host } = tiedHost();
      const workspace = host.register(KERF, recorder().module);
      const steps = host.register(STEPS, recorder().module);
      await settle();
      show(host, '/ws/bench.part.js');
      expect(workspace.isOpen).toBe(false);
      // Steps belongs to the bracket.
      show(host, '/ws/bracket.part.js');
      steps.setOpen(true);
      show(host, '/ws/bench.part.js');
      expect(steps.isOpen).toBe(false);
      workspace.setOpen(true);
      expect(stored('kerf')).toEqual({ open: true, ratio: 0.6, stackedRatio: 0.5, maximized: false, state: {} });
      // A scene change never takes it away: the bracket's own workspace waits for the slot.
      show(host, '/ws/bracket.part.js');
      expect(workspace.isOpen).toBe(true);
      expect(steps.isOpen).toBe(false);
      expect(stored('steps')!.files).toEqual(['bracket.part.js']);
      workspace.setOpen(false);
      show(host, '/ws/bracket.part.js');
      expect(steps.isOpen).toBe(true);
    });

    it('the scene still decides on top for one that follows the project: its scenes and its fact close it, and it comes back on any model that holds them', async () => {
      let facts: string[] = ['sheetMetal'];
      const { host } = tiedHost({ sceneFacts: () => facts });
      const workspace = host.register({ ...SHEETS, follows: 'project' }, recorder().module);
      await settle();
      show(host, '/ws/tray.part.js');
      workspace.setOpen(true);
      show(host, '/ws/plate.part.js');
      expect(workspace.isOpen).toBe(true);
      facts = [];
      show(host, '/ws/plate.part.js');
      expect(workspace.isOpen).toBe(false);
      facts = ['sheetMetal'];
      show(host, '/ws/bracket.part.js');
      expect(workspace.isOpen).toBe(true);
      show(host, '/ws/rig.assembly.js', 'assembly');
      expect(workspace.isOpen).toBe(false);
      show(host, '/ws/tray.part.js');
      expect(workspace.isOpen).toBe(true);
      // The scene's doing, not the user's: open in the project throughout.
      expect(stored('sheets')).toMatchObject({ open: true });
      expect(stored('sheets')).not.toHaveProperty('files');
    });

    it('the rail and the launcher show the workspace as it is on the model on screen', async () => {
      const buttons: any[] = [];
      const sync = vi.fn();
      const { host } = tiedHost({ rail: { addWorkspace: (button) => { buttons.push(button); return () => {}; }, sync } });
      const workspace = host.register({ ...STEPS, rail: true, icon: '<svg></svg>' }, recorder().module);
      const launcher = refusable();
      workspace.bindLauncher(launcher);
      await settle();
      show(host, '/ws/a.part.js');
      buttons[0].toggle();
      expect(buttons[0].isOpen()).toBe(true);
      sync.mockClear();
      show(host, '/ws/b.part.js');
      expect(sync).toHaveBeenCalled();
      expect(buttons[0].isOpen()).toBe(false);
      expect(launcher.setActive).toHaveBeenLastCalledWith(false);
      // Pressed on B, it opens there too.
      buttons[0].toggle();
      expect(stored('steps')!.files).toEqual(['a.part.js', 'b.part.js']);
      show(host, '/ws/a.part.js');
      expect(buttons[0].isOpen()).toBe(true);
      expect(launcher.setActive).toHaveBeenLastCalledWith(true);
    });

    it('a workspace not remembered belongs to its models for the page\'s life', async () => {
      const first = tiedHost();
      const page = recorder();
      const workspace = first.host.register({ ...STEPS, id: 'page', remember: false }, page.module);
      await settle();
      show(first.host, '/ws/a.part.js');
      workspace.open({ id: 'v1', quiet: true });
      show(first.host, '/ws/b.part.js');
      expect(workspace.isOpen).toBe(false);
      show(first.host, '/ws/a.part.js');
      expect(workspace.isOpen).toBe(true);
      expect(lastShow(page.calls)).toBe('show {"id":"v1","quiet":true}');
      expect(localStorage.length).toBe(0);
      mountPage();
      const second = tiedHost();
      const again = second.host.register({ ...STEPS, id: 'page', remember: false }, recorder().module);
      await settle();
      show(second.host, '/ws/a.part.js');
      expect(again.isOpen).toBe(false);
    });

    it('a document\'s tab holds its workspace as before; one the launcher opened on a model goes back to that model when the document goes', async () => {
      const { host } = tiedHost();
      const { sheets, workspace, launcher } = sheetsWithLauncher(host);
      await settle();
      show(host, '/ws/plate.part.js');
      launcher.onClick!();
      workspace.open({ view: 'nest' });
      // A document about another model takes it; the server renders that model.
      host.openForDocument(JOB_DOC, '/ws/a.job.json', JOB_ARGS);
      show(host, '/ws/bracket.part.js');
      expect(workspace.isOpen).toBe(true);
      expect(lastShow(sheets.calls)).toBe(`show ${JSON.stringify(JOB_ARGS)}`);
      // The document's opening is no model's: it belongs to the model it was opened on.
      expect(stored('sheets')!.files).toEqual(['plate.part.js']);
      host.leaveDocument();
      expect(workspace.isOpen).toBe(false);
      show(host, '/ws/plate.part.js');
      expect(workspace.isOpen).toBe(true);
      expect(lastShow(sheets.calls)).toBe('show {"view":"nest"}');
      // A document about its own model: leaving gives it back open, shown what it had on the model.
      host.openForDocument(JOB_DOC, '/ws/b.job.json', { document: 'b.job.json', subject: 'plate.part.js' });
      host.leaveDocument();
      expect(workspace.isOpen).toBe(true);
      expect(lastShow(sheets.calls)).toBe('show {"view":"nest"}');
      // A document's workspace never opened by hand belongs to no model.
      mountPage();
      localStorage.clear();
      const fresh = tiedHost();
      const doc = sheetsWithLauncher(fresh.host);
      await settle();
      show(fresh.host, '/ws/bracket.part.js');
      fresh.host.openForDocument(JOB_DOC, '/ws/a.job.json', JOB_ARGS);
      show(fresh.host, '/ws/bracket.part.js');
      fresh.host.leaveDocument();
      expect(doc.workspace.isOpen).toBe(false);
      expect(stored('sheets')).toBeNull();
    });
  });
});
