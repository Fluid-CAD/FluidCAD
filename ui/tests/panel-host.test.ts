// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveHighlightEntry } from '../src/scene/live-highlight';
import type { PanelContext, PanelInstance, PanelSceneKind, PanelSpec } from '../src/workspace/panel';
import { PanelFrame } from '../src/workspace/panel-frame';
import { PanelHost, STACK_BELOW_PX } from '../src/workspace/panel-host';

// The workspace's panel host (docs/workspace-panels-plan.md, phase 1), with
// panels that are nobody's in particular: a "Steps" list beside any scene
// and a "Motion" panel for assemblies only. The flat pattern pane's own
// tests (flat-pattern-view.test.ts) cover the host under a real panel: the
// refit of the model, the side panel's cover and the stacked layout.

const STEPS: PanelSpec = {
  id: 'steps',
  title: 'Steps',
  slot: 'split',
  commands: [
    { id: 'numbers', title: 'Show numbers', icon: '<svg></svg>', toggle: true },
    { id: 'add', title: 'Add a step', icon: '<svg></svg>' },
  ],
};

const MOTION: PanelSpec = { id: 'motion', title: 'Motion', slot: 'split', scenes: ['assembly'], split: { ratio: 0.7, stackedRatio: 0.6 } };

afterEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  vi.clearAllMocks();
});

describe('PanelFrame', () => {
  it('builds the title bar from what the panel declares: the title, its buttons in order, and close last', () => {
    const onClose = vi.fn();
    const frame = new PanelFrame(document.body, STEPS, onClose);
    expect(frame.root.dataset.panel).toBe('steps');
    expect(frame.visible).toBe(false);
    expect(frame.root.querySelector('[data-ref="panel-title"]')!.textContent).toBe('Steps');
    const buttons = [...frame.root.querySelectorAll<HTMLButtonElement>('[data-ref="panel-bar"] > button')];
    expect(buttons.map(button => [button.dataset.ref, button.title])).toEqual([
      ['numbers', 'Show numbers'], ['add', 'Add a step'], ['close', 'Close Steps'],
    ]);
    // The panel's own header content sits between the title and the buttons.
    const bar = [...frame.root.querySelector('[data-ref="panel-bar"]')!.children];
    expect(bar.indexOf(frame.header)).toBe(1);
    buttons[2].click();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a button runs its handler, a toggle says whether it is pressed, and either can be hidden', () => {
    const frame = new PanelFrame(document.body, STEPS);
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
    expect(() => frame.command('remove')).toThrow('Panel "steps" declares no command "remove".');
  });
});

describe('PanelHost', () => {
  let container: HTMLDivElement;
  let scene: HTMLDivElement;
  let sceneKind: PanelSceneKind | null;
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

  function mountHost(width = 1600) {
    container.getBoundingClientRect = () => ({ left: 0, top: 0, right: width, bottom: 900, width, height: 900, x: 0, y: 0, toJSON: () => ({}) });
    scene.getBoundingClientRect = () => ({ left: 48, top: 104, right: width, bottom: 900, width: width - 48, height: 796, x: 48, y: 104, toJSON: () => ({}) });
    const onPickingChange = vi.fn();
    const host = new PanelHost({
      container, scene,
      highlight: { draw: entries => drawn.push([...entries]) },
      sceneKind: () => sceneKind,
      workspaceKey: async () => '/ws',
      onPickingChange,
    });
    return { host, onPickingChange };
  }

  /** A panel that records what the host tells it. */
  function recorder() {
    const calls: string[] = [];
    let context!: PanelContext;
    const instance: Required<Omit<PanelInstance, 'dispose'>> = {
      onShow: () => calls.push('show'),
      onHide: () => calls.push('hide'),
      onLayout: layout => calls.push(layout.stacked ? 'stacked' : 'beside'),
      onResized: () => calls.push('resized'),
      onStateRestored: () => calls.push('restored'),
      onSceneRendered: render => calls.push(render ? `render ${render.filePath}` : 'render'),
      onModelHover: shapeId => calls.push(`hover ${shapeId}`),
    };
    return {
      calls,
      context: () => context,
      module: { mount: (mounted: PanelContext) => ((context = mounted), instance) },
    };
  }

  const settle = () => new Promise(resolve => setTimeout(resolve, 0));
  const cssVar = (name: string) => container.style.getPropertyValue(name);

  it('mounts a panel hidden, and its launcher opens and closes it beside the model', async () => {
    const { host } = mountHost();
    const steps = recorder();
    const panel = host.register(STEPS, steps.module);
    const launcher = { onClick: undefined as (() => void) | undefined, setActive: vi.fn() };
    panel.bindLauncher(launcher);
    await settle();
    expect(panel.isOpen).toBe(false);
    expect(panel.surface.root.classList.contains('hidden')).toBe(true);
    expect(steps.calls).toEqual(['restored']);

    launcher.onClick!();
    expect(panel.isOpen).toBe(true);
    expect(steps.context().isOpen).toBe(true);
    expect(launcher.setActive).toHaveBeenLastCalledWith(true);
    expect(panel.surface.root.classList.contains('hidden')).toBe(false);
    expect(steps.calls.slice(1)).toEqual(['show', 'beside']);
    // 45 % of the room right of the scene's left edge, plus the splitter.
    expect(cssVar('--fluidcad-scene-right')).toBe(`${Math.round((1600 - 48) * 0.45) + 6}px`);
    const splitter = container.querySelector<HTMLElement>('[data-ref="panel-splitter"]')!;
    expect(splitter.classList.contains('hidden')).toBe(false);
    expect(splitter.title).toBe('Drag to share the room between the model and Steps');

    panel.surface.root.querySelector<HTMLButtonElement>('[data-ref="close"]')!.click();
    expect(panel.isOpen).toBe(false);
    expect(launcher.setActive).toHaveBeenLastCalledWith(false);
    expect(steps.calls.at(-1)).toBe('hide');
    expect(cssVar('--fluidcad-scene-right')).toBe('');
    expect(splitter.classList.contains('hidden')).toBe(true);
    // What the panel lit in the model goes with it.
    expect(drawn.at(-1)).toEqual([]);
  });

  it('refuses a second panel of the same id', () => {
    const { host } = mountHost();
    host.register(STEPS, recorder().module);
    expect(() => host.register(STEPS, recorder().module)).toThrow('A panel "steps" is already registered.');
  });

  it('seats the panel by its own share of the room, and under the model on a narrow window', async () => {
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

  it('one panel holds the split: opening another closes the one there', () => {
    const { host } = mountHost();
    sceneKind = 'assembly';
    const steps = host.register(STEPS, recorder().module);
    const motion = host.register(MOTION, recorder().module);
    steps.setOpen(true);
    motion.setOpen(true);
    expect(steps.isOpen).toBe(false);
    expect(motion.isOpen).toBe(true);
    expect(container.querySelectorAll('[data-ref="panel"]:not(.hidden)')).toHaveLength(1);
  });

  it('a panel opens only on the scenes it applies to, and closes when another kind of scene is on screen', () => {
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
    // With no scene at all nothing applies but a panel for every scene.
    sceneKind = null;
    const steps = host.register(STEPS, recorder().module);
    steps.setOpen(true);
    expect(steps.isOpen).toBe(true);
  });

  it('tells every panel of a render, and only the open ones what is under the pointer', () => {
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

  it('remembers per workspace whether a panel is open and its own state, and opens it again with the first scene it applies to', async () => {
    const first = mountHost();
    sceneKind = 'assembly';
    const motion = recorder();
    const opened = first.host.register(MOTION, motion.module);
    await settle();
    expect(motion.context().state.get('speed', 1)).toBe(1);
    opened.setOpen(true);
    motion.context().state.set('speed', 4);
    expect(JSON.parse(localStorage.getItem('fluidcad.panel:motion:/ws')!)).toEqual({ open: true, ratio: 0.7, stackedRatio: 0.6, state: { speed: 4 } });

    mountPage();
    sceneKind = 'part';
    const second = mountHost();
    const again = recorder();
    const panel = second.host.register(MOTION, again.module);
    // Before the workspace is known the panel has its defaults.
    expect(again.context().state.get('speed', 1)).toBe(1);
    await settle();
    expect(again.calls).toEqual(['restored']);
    expect(again.context().state.get('speed', 1)).toBe(4);
    // A part is on screen: it waits for an assembly.
    expect(panel.isOpen).toBe(false);
    second.host.handleSceneRendered();
    expect(panel.isOpen).toBe(false);
    sceneKind = 'assembly';
    second.host.handleSceneRendered();
    expect(panel.isOpen).toBe(true);
    // Closed by hand, it stays closed.
    panel.setOpen(false);
    second.host.handleSceneRendered();
    expect(panel.isOpen).toBe(false);
  });

  it('the splitter shares the room: dragged, the panel is seated again and the share remembered, within its limits', async () => {
    const { host } = mountHost();
    host.register(STEPS, recorder().module).setOpen(true);
    await settle();
    const splitter = container.querySelector<HTMLDivElement>('[data-ref="panel-splitter"]')!;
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
    expect(JSON.parse(localStorage.getItem('fluidcad.panel:steps:/ws')!).ratio).toBeCloseTo(ratio, 9);
    // Neither side gets less than 22 %.
    pointer('pointerdown', 900);
    pointer('pointermove', 1590);
    pointer('pointerup', 1590);
    expect(JSON.parse(localStorage.getItem('fluidcad.panel:steps:/ws')!).ratio).toBeCloseTo(0.78, 9);
  });

  it('a panel takes the viewport\'s clicks: the hint shows, the clicks are its own, and the pick ends when it says so', () => {
    const { host, onPickingChange } = mountHost();
    const steps = recorder();
    host.register(STEPS, steps.module).setOpen(true);
    const hint = container.querySelector<HTMLElement>('[data-ref="panel-pick-hint"]')!;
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
    // The pick stays armed over a click: the panel decides when it is done.
    expect(onPick.mock.calls).toEqual([[{ shapeId: 'solid-1', sub: { type: 'face', index: 3 } }], [{ shapeId: null, sub: null }]]);
    expect(host.isPicking).toBe(true);
    session.end();
    session.end();
    expect(host.isPicking).toBe(false);
    expect(hint.classList.contains('hidden')).toBe(true);
    expect(onPickingChange).toHaveBeenCalledTimes(2);
  });

  it('Esc ends a pick and tells the panel; closing the panel ends it too; a new pick takes the place of the last', () => {
    const { host } = mountHost();
    const steps = recorder();
    const panel = host.register(STEPS, steps.module);
    panel.setOpen(true);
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
    panel.setOpen(false);
    expect(host.isPicking).toBe(false);
  });

  it('a panel lights the model through the host, and closes itself', () => {
    const { host } = mountHost();
    const steps = recorder();
    const panel = host.register(STEPS, steps.module);
    panel.setOpen(true);
    steps.context().model.highlight([{ shapeId: 'solid-1', kind: 'face', index: 2, color: '#4DA5DF' }]);
    expect(drawn.at(-1)).toEqual([{ shapeId: 'solid-1', kind: 'face', index: 2, color: '#4DA5DF' }]);
    steps.context().close();
    expect(panel.isOpen).toBe(false);
    expect(steps.context().isOpen).toBe(false);
  });
});
