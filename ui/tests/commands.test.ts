// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CustomFeaturesMenu } from '../src/interactive/create-feature/schema/custom-features-menu';
import { ToolMenu } from '../src/interactive/create-feature/tool-menu';
import { Navbar } from '../src/ui/navbar/navbar';
import { ToolIndex, toolIndex } from '../src/ui/quick-find/tool-index';
import { ShortcutManager } from '../src/ui/shortcut-manager';
import { CommandRegistry, commandRegistry, type CommandContext } from '../src/workspace/commands';
import type { PanelContext, PanelSpec } from '../src/workspace/panel';
import { PanelHost } from '../src/workspace/panel-host';

// The command registry (docs/workspace-panels-plan.md, WP 2.2): one
// declaration per command, read by Quick Find (through the tool index), the
// keyboard (one ShortcutManager), a toolbar dropdown's cells and a panel's
// title bar. Each test builds its own registry over its own index, but for
// the custom features menu, which registers on the page's.

beforeAll(() => {
  // jsdom has no ResizeObserver/rAF; the navbar's scroller only measures with them.
  (globalThis as any).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  (globalThis as any).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  (globalThis as any).cancelAnimationFrame ??= (id: number) => clearTimeout(id);
});

const managers: ShortcutManager[] = [];
const menus: ToolMenu[] = [];

afterEach(() => {
  for (const manager of managers.splice(0)) {
    manager.destroy();
  }
  for (const menu of menus.splice(0)) {
    menu.close();
  }
  document.body.innerHTML = '';
  localStorage.clear();
  vi.restoreAllMocks();
});

function keyboard(timeout = 50): ShortcutManager {
  const manager = new ShortcutManager({ timeout });
  managers.push(manager);
  return manager;
}

function press(key: string, init: KeyboardEventInit = {}): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
}

function type(keys: string): void {
  for (const key of keys) {
    press(key);
  }
}

describe('CommandRegistry', () => {
  it('registers a command, lists it in Quick Find, tells its listeners of every change, and takes it out again', () => {
    const index = new ToolIndex();
    const registry = new CommandRegistry({ index });
    const heard = vi.fn();
    const unsubscribe = registry.subscribe(heard);
    const run = vi.fn();
    const handle = registry.register(
      { id: 'part:fold', title: 'Fold', tip: 'Fold a wall along a line', iconSrc: 'icons/fold.png', bench: 'Sheet Metal', keywords: ['crease'] },
      run,
    );
    expect(heard).toHaveBeenCalledTimes(1);
    expect(registry.get('part:fold')).toBe(handle);
    expect(registry.list().map(spec => spec.id)).toEqual(['part:fold']);
    expect([handle.enabled, handle.blocked, handle.pressed, handle.hidden, handle.available]).toEqual([true, null, false, false, true]);

    const tool = index.get('part:fold')!;
    expect([tool.label, tool.tip, tool.bench, tool.iconSrc]).toEqual(['Fold', 'Fold a wall along a line', 'Sheet Metal', 'icons/fold.png']);
    expect(index.search('crease').map(match => match.tool.id)).toEqual(['part:fold']);
    handle.run();
    expect(run).toHaveBeenCalledTimes(1);

    // Each change is heard once; setting what is already so is not a change.
    handle.setEnabled(false);
    handle.setEnabled(false);
    expect(heard).toHaveBeenCalledTimes(2);
    expect(tool.isDisabled!()).toBe(true);
    expect(tool.disabledReason!()).toBeNull();
    // A disabled command does not run.
    handle.run();
    expect(run).toHaveBeenCalledTimes(1);
    handle.setEnabled(true);
    handle.setBlocked('The part states no sheet metal rules.');
    expect(heard).toHaveBeenCalledTimes(4);
    expect(tool.isDisabled!()).toBe(true);
    expect(tool.disabledReason!()).toBe('The part states no sheet metal rules.');
    handle.run();
    expect(run).toHaveBeenCalledTimes(1);
    handle.setBlocked(null);
    handle.setPressed(true);
    expect(tool.isActive!()).toBe(true);
    handle.setHidden(true);
    expect(heard).toHaveBeenCalledTimes(7);
    expect(handle.available).toBe(false);
    expect(tool.isAvailable()).toBe(false);
    handle.setHidden(false);
    expect(tool.isAvailable()).toBe(true);

    handle.remove();
    expect(heard).toHaveBeenCalledTimes(9);
    expect(registry.get('part:fold')).toBeUndefined();
    expect(registry.list()).toEqual([]);
    expect(index.get('part:fold')).toBeNull();
    // A removed command is silent and does nothing.
    handle.remove();
    handle.setPressed(false);
    handle.run();
    expect(heard).toHaveBeenCalledTimes(9);
    expect(run).toHaveBeenCalledTimes(1);

    unsubscribe();
    registry.register({ id: 'part:other', title: 'Other' }, () => {});
    expect(heard).toHaveBeenCalledTimes(9);
  });

  it('a second command under an id takes the place of the first, which then does nothing to the page', () => {
    const index = new ToolIndex();
    const registry = new CommandRegistry({ index });
    const first = vi.fn();
    const second = vi.fn();
    const old = registry.register({ id: 'part:helix', title: 'Helix' }, first);
    const fresh = registry.register({ id: 'part:helix', title: 'Helix' }, second);
    expect(registry.list()).toHaveLength(1);
    old.setPressed(true);
    old.remove();
    expect(registry.get('part:helix')).toBe(fresh);
    expect(index.get('part:helix')!.isActive!()).toBe(false);
    index.get('part:helix')!.run();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('keeps a command out of Quick Find when it says so', () => {
    const index = new ToolIndex();
    const registry = new CommandRegistry({ index });
    registry.register({ id: 'part:quiet', title: 'Quiet', quickFind: false }, () => {});
    expect(registry.list().map(spec => spec.id)).toEqual(['part:quiet']);
    expect(index.get('part:quiet')).toBeNull();
  });

  it('offers a command of one bench on that bench only', () => {
    const index = new ToolIndex();
    let bench: CommandContext | null = 'part';
    const registry = new CommandRegistry({ index, context: () => bench });
    const spin = registry.register({ id: 'assembly:spin', title: 'Spin', context: 'assembly' }, () => {});
    const anywhere = registry.register({ id: 'part:anywhere', title: 'Anywhere' }, () => {});
    expect(spin.available).toBe(false);
    expect(index.get('assembly:spin')!.isAvailable()).toBe(false);
    bench = 'assembly';
    expect(spin.available).toBe(true);
    // With no scene, no bench: only the commands that name none.
    bench = null;
    expect(spin.available).toBe(false);
    expect(anywhere.available).toBe(true);
  });
});

describe('shortcuts', () => {
  it('a duplicate shortcut throws, and the command that asked for it is not registered', () => {
    const index = new ToolIndex();
    const shortcuts = keyboard();
    const registry = new CommandRegistry({ index, shortcuts });
    const export1 = vi.fn();
    registry.register({ id: 'part:export', title: 'Export', shortcut: 'mod+e' }, export1);
    expect(() => registry.register({ id: 'part:extrude', title: 'Extrude', shortcut: 'mod+e' }, () => {}))
      .toThrow('Shortcut "mod+e" is already registered');
    expect(registry.get('part:extrude')).toBeUndefined();
    expect(index.get('part:extrude')).toBeNull();
    // Quick Find shows the keys it binds.
    expect(index.get('part:export')!.shortcut).toBe('mod+e');

    shortcuts.enable();
    press('e', { ctrlKey: true });
    expect(export1).toHaveBeenCalledTimes(1);

    // The same id registered again keeps its keys.
    const export2 = vi.fn();
    registry.register({ id: 'part:export', title: 'Export', shortcut: 'mod+e' }, export2);
    press('e', { ctrlKey: true });
    expect(export2).toHaveBeenCalledTimes(1);
    expect(export1).toHaveBeenCalledTimes(1);

    // Removed, the keys are free for another command.
    registry.get('part:export')!.remove();
    press('e', { ctrlKey: true });
    expect(export2).toHaveBeenCalledTimes(1);
    const extrude = vi.fn();
    registry.register({ id: 'part:extrude', title: 'Extrude', shortcut: 'mod+e' }, extrude);
    press('e', { ctrlKey: true });
    expect(extrude).toHaveBeenCalledTimes(1);
  });

  it('the keys run the command only while it can be reached, and a letter chord waits while the page\'s letters stand down', () => {
    const registry = new CommandRegistry();
    const run = vi.fn();
    let shown = true;
    let sketching = false;
    // Registered before the page binds its keys: bound when it does.
    const fold = registry.register({ id: 'part:fold', title: 'Fold', shortcut: 'fo' }, { run, isAvailable: () => shown });
    const shortcuts = keyboard();
    registry.bindShortcuts(shortcuts, { chordsWhen: () => !sketching });
    expect(shortcuts.bindings()).toEqual(['fo']);
    shortcuts.enable();

    type('fo');
    expect(run).toHaveBeenCalledTimes(1);
    shown = false;
    type('fo');
    shown = true;
    fold.setEnabled(false);
    type('fo');
    fold.setEnabled(true);
    fold.setHidden(true);
    type('fo');
    fold.setHidden(false);
    sketching = true;
    type('fo');
    expect(run).toHaveBeenCalledTimes(1);
    sketching = false;
    type('fo');
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe('a toolbar dropdown\'s tools', () => {
  function mountMenu(registry: CommandRegistry) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const navbar = new Navbar(container);
    navbar.addGroup('create', { immune: true });
    navbar.addGroup('modify');
    const menu = new ToolMenu(navbar, {
      group: 'sheet-metal',
      before: 'modify',
      label: 'Sheet Metal',
      icon: 'sheet-metal',
      tip: 'Sheet metal tools',
      tool: 'sheet-metal',
      bench: 'Sheet Metal',
      quickFindPrefix: 'part',
      emptyText: 'No tools yet',
      commands: registry,
    });
    menus.push(menu);
    return { navbar, menu };
  }

  it('a cell is a command under its Quick Find id, and what the dialog sets on the cell it sets on the command', () => {
    const index = new ToolIndex();
    const registry = new CommandRegistry({ index });
    const { menu } = mountMenu(registry);
    // The call site is as it always was.
    const cell = menu.add({ id: 'flange', label: 'Flange', iconSrc: 'icons/flange.png', tip: 'Flange', description: 'Grow a wall from an edge', order: 10 });
    const opened = vi.fn();
    cell.onClick = opened;

    const command = registry.get('part:flange')!;
    expect(command).toBe(cell.command);
    expect(command.spec).toMatchObject({
      title: 'Flange', tip: 'Grow a wall from an edge', iconSrc: 'icons/flange.png', toolbar: 'sheet-metal', bench: 'Sheet Metal',
    });
    expect(command.available).toBe(true);
    expect(index.get('part:flange')!.label).toBe('Flange');

    // Blocking the cell blocks the command: refused, saying why, wherever it is offered.
    cell.setBlocked('The part states no sheet metal rules.');
    expect(command.blocked).toBe('The part states no sheet metal rules.');
    expect(index.get('part:flange')!.isDisabled!()).toBe(true);
    expect(index.get('part:flange')!.disabledReason!()).toBe('The part states no sheet metal rules.');
    command.run();
    expect(opened).not.toHaveBeenCalled();
    cell.setBlocked(null);
    expect(command.blocked).toBeNull();
    command.run();
    expect(opened).toHaveBeenCalledTimes(1);

    cell.setDisabled(true);
    expect(command.enabled).toBe(false);
    cell.setDisabled(false);
    expect(command.enabled).toBe(true);
    cell.setActive(true);
    expect(command.pressed).toBe(true);
    expect(index.get('part:flange')!.isActive!()).toBe(true);
    cell.setActive(false);

    // Off the bar with the menu's button.
    menu.setSketchHidden(true);
    expect(command.available).toBe(false);
    menu.setSketchHidden(false);
    expect(command.available).toBe(true);

    cell.remove();
    expect(registry.get('part:flange')).toBeUndefined();
    expect(index.get('part:flange')).toBeNull();
  });

  it('a greyed entry starts as a disabled command', () => {
    const registry = new CommandRegistry({ index: new ToolIndex() });
    const { menu } = mountMenu(registry);
    menu.add({ id: 'jog', label: 'Jog', iconSrc: 'icons/jog.png', tip: 'Jog', disabled: true });
    expect(registry.get('part:jog')!.enabled).toBe(false);
  });

  it('a custom feature the catalog cannot offer says why with its tip, as Quick Find always did', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const navbar = new Navbar(container);
    navbar.addGroup('create', { immune: true });
    const custom = new CustomFeaturesMenu(navbar);
    const broken = custom.add({ id: 'gear', label: 'Gear', iconSrc: 'icons/gear.png', tip: 'gear.feature.js did not load', group: 'create', disabled: true });
    // On the page's registry, so in the page's Quick Find.
    expect(commandRegistry.get('custom:gear')).toBe(broken.command);
    expect(toolIndex.get('custom:gear')!.disabledReason!()).toBe('gear.feature.js did not load');
    broken.remove();
    expect(toolIndex.get('custom:gear')).toBeNull();
  });
});

describe('a panel\'s buttons', () => {
  const STEPS: PanelSpec = {
    id: 'steps',
    title: 'Steps',
    slot: 'split',
    commands: [
      { id: 'numbers', title: 'Show the step numbers', label: 'Numbers', icon: '<svg data-icon="numbers"></svg>', toggle: true },
      { id: 'add', title: 'Add a step', icon: '<svg></svg>', keywords: ['new step'], shortcut: 'mod+shift+a' },
    ],
  };

  function mount() {
    const container = document.createElement('div');
    const scene = document.createElement('div');
    container.appendChild(scene);
    document.body.appendChild(container);
    container.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1600, bottom: 900, width: 1600, height: 900, x: 0, y: 0, toJSON: () => ({}) });
    scene.getBoundingClientRect = () => ({ left: 48, top: 104, right: 1600, bottom: 900, width: 1552, height: 796, x: 48, y: 104, toJSON: () => ({}) });
    const index = new ToolIndex();
    const shortcuts = keyboard();
    const registry = new CommandRegistry({ index, shortcuts });
    const host = new PanelHost({
      container, scene,
      highlight: { draw: () => {} },
      sceneKind: () => 'part',
      workspaceKey: async () => '/ws',
      commands: registry,
    });
    const ran: string[] = [];
    let context!: PanelContext;
    const panel = host.register(STEPS, {
      mount: (mounted) => {
        context = mounted;
        mounted.command('numbers').onRun(() => ran.push('numbers'));
        mounted.command('add').onRun(() => ran.push('add'));
        return {};
      },
    });
    const button = (ref: string) => panel.surface.root.querySelector<HTMLButtonElement>(`[data-ref="${ref}"]`)!;
    return { host, panel, index, registry, shortcuts, ran, context: () => context, button };
  }

  it('are commands named after the panel, in Quick Find only while it is open', () => {
    const { panel, index, ran } = mount();
    const numbers = index.get('steps.numbers')!;
    const add = index.get('steps.add')!;
    expect([numbers.label, numbers.tip, numbers.bench, numbers.iconSrc, numbers.iconSvg])
      .toEqual(['Steps: Numbers', 'Show the step numbers', 'Steps', null, '<svg data-icon="numbers"></svg>']);
    // With no short name of its own, the tooltip names it.
    expect(add.label).toBe('Steps: Add a step');

    expect(numbers.isAvailable()).toBe(false);
    expect(index.search('numbers')).toEqual([]);
    panel.setOpen(true);
    expect(numbers.isAvailable()).toBe(true);
    expect(index.search('numbers').map(match => match.tool.id)).toEqual(['steps.numbers']);
    expect(index.search('new step').map(match => match.tool.id)).toEqual(['steps.add']);
    // Run from Quick Find, the panel's own handler does the work.
    numbers.run();
    expect(ran).toEqual(['numbers']);
    panel.setOpen(false);
    expect(numbers.isAvailable()).toBe(false);
  });

  it('the title bar draws them: a press runs the command, and the button shows what the panel or anyone sets on it', () => {
    const { panel, registry, index, ran, context, button } = mount();
    panel.setOpen(true);
    const bar = [...panel.surface.root.querySelectorAll<HTMLButtonElement>('[data-ref="panel-bar"] > button')];
    expect(bar.map(each => [each.dataset.ref, each.title])).toEqual([
      ['numbers', 'Show the step numbers'], ['add', 'Add a step'], ['close', 'Close Steps'],
    ]);
    expect(button('numbers').getAttribute('aria-pressed')).toBe('false');
    expect(button('add').hasAttribute('aria-pressed')).toBe(false);
    button('add').click();
    expect(ran).toEqual(['add']);

    context().command('numbers').setPressed(true);
    expect(button('numbers').getAttribute('aria-pressed')).toBe('true');
    expect(button('numbers').classList.contains('text-primary')).toBe(true);
    expect(registry.get('steps.numbers')!.pressed).toBe(true);
    expect(index.get('steps.numbers')!.isActive!()).toBe(true);

    context().command('add').setHidden(true);
    expect(button('add').classList.contains('hidden')).toBe(true);
    expect(index.get('steps.add')!.isAvailable()).toBe(false);
    context().command('add').setHidden(false);

    registry.get('steps.add')!.setBlocked('Nothing to add a step to.');
    expect(button('add').disabled).toBe(true);
    expect(button('add').title).toBe('Nothing to add a step to.');
    registry.get('steps.add')!.setBlocked(null);
    expect(button('add').title).toBe('Add a step');

    expect(() => context().command('remove')).toThrow('Panel "steps" declares no command "remove".');
  });

  it('a panel\'s shortcut runs its command while the panel is open', () => {
    const { panel, shortcuts, ran } = mount();
    shortcuts.enable();
    press('a', { ctrlKey: true, shiftKey: true });
    expect(ran).toEqual([]);
    panel.setOpen(true);
    press('a', { ctrlKey: true, shiftKey: true });
    expect(ran).toEqual(['add']);
  });

  it('leave with the panel: disposed, its commands and keys are gone, and it can be registered again', () => {
    const { host, panel, registry, index, shortcuts } = mount();
    panel.dispose();
    expect(registry.list()).toEqual([]);
    expect(index.get('steps.numbers')).toBeNull();
    expect(shortcuts.bindings()).toEqual([]);
    const again = host.register(STEPS, { mount: () => ({}) });
    expect(registry.list().map(spec => spec.id)).toEqual(['steps.numbers', 'steps.add']);
    expect(again.surface.root.querySelector('[data-ref="numbers"]')).not.toBeNull();
  });

  it('a panel whose shortcut another command holds is refused whole', () => {
    const { host, registry } = mount();
    expect(() => host.register({ ...STEPS, id: 'more' }, { mount: () => ({}) })).toThrow('Shortcut "mod+shift+a" is already registered');
    expect(registry.list().map(spec => spec.id)).toEqual(['steps.numbers', 'steps.add']);
  });

  // A document's page in the model's place (an `.html` tab): its buttons are
  // all the page's toolbar shows while it is open.
  it('a full panel\'s are toolbar cells, all the page\'s toolbar shows while it is open, and none is in its title bar', () => {
    const container = document.createElement('div');
    const scene = document.createElement('div');
    container.appendChild(scene);
    document.body.appendChild(container);
    const registry = new CommandRegistry({ index: new ToolIndex(), shortcuts: keyboard() });
    const covers: (HTMLElement | null)[] = [];
    const host = new PanelHost({
      container, scene,
      highlight: { draw: () => {} },
      sceneKind: () => 'part',
      workspaceKey: async () => '/ws',
      commands: registry,
      toolbar: { cover: tools => covers.push(tools) },
    });
    const ran: string[] = [];
    let context!: PanelContext;
    const page = host.register({ ...STEPS, id: 'page', title: 'Page', slot: 'full' }, {
      mount: (mounted) => {
        context = mounted;
        mounted.command('numbers').onRun(() => ran.push('numbers'));
        mounted.command('add').onRun(() => ran.push('add'));
        return {};
      },
    });
    expect(page.surface.root.querySelector('button')).toBeNull();
    expect(covers).toEqual([]);

    host.openForDocument({ panel: 'page' }, '/ws/a.html');
    const tools = covers.at(-1)!;
    expect(tools.dataset).toMatchObject({ ref: 'panel-tools', panel: 'page' });
    const cell = (ref: string) => tools.querySelector<HTMLButtonElement>(`[data-ref="${ref}"]`)!;
    // Captioned as the toolbar's tools are, the short name else the tooltip; the tooltip on the wrapper.
    expect([...tools.querySelectorAll<HTMLButtonElement>('button')].map(button => [
      button.dataset.ref, button.textContent, button.parentElement!.dataset.tip,
    ])).toEqual([['numbers', 'Numbers', 'Show the step numbers'], ['add', 'Add a step', 'Add a step']]);
    cell('add').click();
    expect(ran).toEqual(['add']);

    context.command('numbers').setPressed(true);
    expect(cell('numbers').getAttribute('aria-pressed')).toBe('true');
    expect(cell('numbers').classList.contains('btn-primary')).toBe(true);
    context.command('numbers').setPressed(false);
    expect(cell('numbers').classList.contains('btn-primary')).toBe(false);
    context.command('add').setHidden(true);
    expect(cell('add').parentElement!.classList.contains('hidden')).toBe(true);
    context.command('add').setHidden(false);
    registry.get('page.add')!.setBlocked('Nothing to add a step to.');
    expect(cell('add').disabled).toBe(true);
    expect(cell('add').parentElement!.dataset.tip).toBe('Nothing to add a step to.');

    host.leaveDocument();
    expect(covers.at(-1)).toBeNull();
    page.dispose();
    expect(tools.isConnected).toBe(false);
  });
});
