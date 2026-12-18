// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CustomFeaturesMenu } from '../src/interactive/create-feature/schema/custom-features-menu';
import { ToolMenu } from '../src/interactive/create-feature/tool-menu';
import { Navbar } from '../src/ui/navbar/navbar';
import { ToolIndex, toolIndex } from '../src/ui/quick-find/tool-index';
import { ShortcutManager } from '../src/ui/shortcut-manager';
import { CommandRegistry, commandRegistry, type CommandContext } from '../src/workspace/commands';
import type { WorkspaceContext, WorkspaceSpec } from '../src/workspace/workspace';
import { WorkspaceHost } from '../src/workspace/workspace-host';

// The command registry (docs/workspace-panels-plan.md, WP 2.2): one
// declaration per command, read by Quick Find (through the tool index), the
// keyboard (one ShortcutManager), a toolbar dropdown's cells and a workspace's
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

// A package's shortcut (D19): the app's keys always win, whichever came
// first, and between packages the catalog's order decides. A shortcut that
// lost is not bound; the command stays, and Quick Find says why.
describe('a package\'s shortcuts', () => {
  it('give way to an app command that holds the keys first: no throw, the command stays, and Quick Find says why', () => {
    const index = new ToolIndex();
    const shortcuts = keyboard();
    const registry = new CommandRegistry({ index, shortcuts });
    shortcuts.enable();
    const app = vi.fn();
    const nest = vi.fn();
    registry.register({ id: 'part:export', title: 'Export', shortcut: 'mod+k' }, app);
    const handle = registry.register({ id: 'command:@acme/nest:nest', title: 'Nest', shortcut: 'ctrl+k', package: '@acme/nest' }, nest);
    expect(registry.get('command:@acme/nest:nest')).toBe(handle);
    expect(handle.shortcutUnbound).toBe('Ctrl+K is not bound: FluidCAD uses it.');
    expect(index.get('command:@acme/nest:nest')!.shortcutUnbound!()).toBe('Ctrl+K is not bound: FluidCAD uses it.');
    press('k', { ctrlKey: true });
    expect(app).toHaveBeenCalledTimes(1);
    expect(nest).not.toHaveBeenCalled();
    // Still reachable from Quick Find.
    index.get('command:@acme/nest:nest')!.run();
    expect(nest).toHaveBeenCalledTimes(1);
    // The app's command gone, the package's is bound.
    registry.get('part:export')!.remove();
    expect(handle.shortcutUnbound).toBeNull();
    press('k', { ctrlKey: true });
    expect(nest).toHaveBeenCalledTimes(2);
  });

  it('give way to keys the app takes after them: an app command, or a binding on the manager itself', () => {
    const shortcuts = keyboard();
    const registry = new CommandRegistry({ shortcuts });
    shortcuts.enable();
    const nest = vi.fn();
    const handle = registry.register({ id: 'command:@acme/nest:nest', title: 'Nest', shortcut: 'mod+k', package: '@acme/nest' }, nest);
    press('k', { ctrlKey: true });
    expect(nest).toHaveBeenCalledTimes(1);
    const changes = vi.fn();
    registry.subscribe(changes);
    const app = vi.fn();
    expect(() => registry.register({ id: 'part:export', title: 'Export', shortcut: 'mod+k' }, app)).not.toThrow();
    expect(handle.shortcutUnbound).toBe('Ctrl+K is not bound: FluidCAD uses it.');
    expect(changes).toHaveBeenCalled();
    press('k', { ctrlKey: true });
    expect(app).toHaveBeenCalledTimes(1);
    expect(nest).toHaveBeenCalledTimes(1);

    // The page's own `m` (the assembly Move tool), bound on the manager after the package's.
    const move = registry.register({ id: 'command:@acme/nest:mark', title: 'Mark', shortcut: 'm', package: '@acme/nest' }, () => {});
    expect(move.shortcutUnbound).toBeNull();
    expect(() => shortcuts.register('m', () => {})).not.toThrow();
    expect(move.shortcutUnbound).toBe('m is not bound: FluidCAD uses it.');
  });

  it('may not take the page\'s own keys, the reserved ones, or a chord that would make one of them wait', () => {
    const shortcuts = keyboard();
    shortcuts.register('s', () => {});
    shortcuts.register('mod+z', () => {});
    const registry = new CommandRegistry({ shortcuts, reserved: ['mod+b'] });
    const quick = registry.register({ id: 'command:@acme/nest:a', title: 'A', shortcut: 's', package: '@acme/nest' }, () => {});
    const chord = registry.register({ id: 'command:@acme/nest:b', title: 'B', shortcut: 'sx', package: '@acme/nest' }, () => {});
    const undo = registry.register({ id: 'command:@acme/nest:c', title: 'C', shortcut: 'meta+z', package: '@acme/nest' }, () => {});
    const editor = registry.register({ id: 'command:@acme/nest:d', title: 'D', shortcut: 'ctrl+b', package: '@acme/nest' }, () => {});
    const bad = registry.register({ id: 'command:@acme/nest:e', title: 'E', shortcut: 'ctrl+', package: '@acme/nest' }, () => {});
    expect(quick.shortcutUnbound).toBe('s is not bound: FluidCAD uses it.');
    expect(chord.shortcutUnbound).toBe('sx is not bound: FluidCAD uses s.');
    expect(undo.shortcutUnbound).toBe('Meta+Z is not bound: FluidCAD uses it.');
    expect(editor.shortcutUnbound).toBe('Ctrl+B is not bound: FluidCAD uses it.');
    expect(bad.shortcutUnbound).toBe('"ctrl+" is not bound: it is not a shortcut FluidCAD reads.');
    expect(shortcuts.bindings().sort()).toEqual(['mod+z', 's']);
  });

  it('between packages, the one first in the order wins, in either order of registration', () => {
    const index = new ToolIndex();
    const shortcuts = keyboard();
    const registry = new CommandRegistry({ index, shortcuts });
    shortcuts.enable();
    registry.setPackageOrder(['@pins/first', '@lib/second']);
    const second = vi.fn();
    const first = vi.fn();
    const later = registry.register({ id: 'command:@lib/second:go', title: 'Go', shortcut: 'mod+j', package: '@lib/second' }, second);
    expect(later.shortcutUnbound).toBeNull();
    const earlier = registry.register({ id: 'command:@pins/first:go', title: 'Go', shortcut: 'mod+j', package: '@pins/first' }, first);
    expect(earlier.shortcutUnbound).toBeNull();
    expect(later.shortcutUnbound).toBe('Ctrl+J is not bound: @pins/first uses it.');
    press('j', { ctrlKey: true });
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();

    // The order changes: so does the winner.
    registry.setPackageOrder(['@lib/second', '@pins/first']);
    expect(later.shortcutUnbound).toBeNull();
    expect(earlier.shortcutUnbound).toBe('Ctrl+J is not bound: @lib/second uses it.');
    press('j', { ctrlKey: true });
    expect(second).toHaveBeenCalledTimes(1);

    // The winner gone, the other has the keys.
    later.remove();
    expect(earlier.shortcutUnbound).toBeNull();
    press('j', { ctrlKey: true });
    expect(first).toHaveBeenCalledTimes(2);
  });

  it('a package\'s commands registered before the page binds its keys are settled when it does, after the app\'s', () => {
    const registry = new CommandRegistry();
    const nest = registry.register({ id: 'command:@acme/nest:nest', title: 'Nest', shortcut: 'mod+k', package: '@acme/nest' }, () => {});
    registry.register({ id: 'part:export', title: 'Export', shortcut: 'mod+k' }, () => {});
    expect(nest.shortcutUnbound).toBeNull();
    const shortcuts = keyboard();
    expect(() => registry.bindShortcuts(shortcuts)).not.toThrow();
    expect(nest.shortcutUnbound).toBe('Ctrl+K is not bound: FluidCAD uses it.');
    expect(shortcuts.bindings()).toEqual(['mod+k']);
  });

  it('a workspace\'s button of a package gives way too: the workspace is not refused', () => {
    const container = document.createElement('div');
    const scene = document.createElement('div');
    container.appendChild(scene);
    document.body.appendChild(container);
    const shortcuts = keyboard();
    const registry = new CommandRegistry({ shortcuts });
    registry.register({ id: 'part:add', title: 'Add', shortcut: 'mod+shift+a' }, () => {});
    const host = new WorkspaceHost({
      container, scene,
      highlight: { draw: () => {} },
      sceneKind: () => 'part',
      projectKey: async () => '/ws',
      commands: registry,
    });
    const workspace = host.register({
      id: '@acme/nest:sheets',
      title: 'Sheets',
      slot: 'split',
      package: '@acme/nest',
      commands: [{ id: 'add', title: 'Add a sheet', iconSrc: 'api/workspaces/asset?workspace=x&path=ui%2Fadd.svg', shortcut: 'mod+shift+a' }],
    }, { mount: () => ({}) });
    expect(registry.get('@acme/nest:sheets.add')!.shortcutUnbound).toBe('Ctrl+Shift+A is not bound: FluidCAD uses it.');
    const img = workspace.surface.root.querySelector<HTMLImageElement>('[data-ref="add"] img')!;
    expect(img.getAttribute('src')).toBe('api/workspaces/asset?workspace=x&path=ui%2Fadd.svg');
    expect(img.alt).toBe('');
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

describe('a workspace\'s buttons', () => {
  const STEPS: WorkspaceSpec = {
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
    const host = new WorkspaceHost({
      container, scene,
      highlight: { draw: () => {} },
      sceneKind: () => 'part',
      projectKey: async () => '/ws',
      commands: registry,
    });
    const ran: string[] = [];
    let context!: WorkspaceContext;
    const workspace = host.register(STEPS, {
      mount: (mounted) => {
        context = mounted;
        mounted.command('numbers').onRun(() => ran.push('numbers'));
        mounted.command('add').onRun(() => ran.push('add'));
        return {};
      },
    });
    const button = (ref: string) => workspace.surface.root.querySelector<HTMLButtonElement>(`[data-ref="${ref}"]`)!;
    return { host, workspace, index, registry, shortcuts, ran, context: () => context, button };
  }

  it('are commands named after the workspace, in Quick Find only while it is open', () => {
    const { workspace, index, ran } = mount();
    const numbers = index.get('steps.numbers')!;
    const add = index.get('steps.add')!;
    expect([numbers.label, numbers.tip, numbers.bench, numbers.iconSrc, numbers.iconSvg])
      .toEqual(['Steps: Numbers', 'Show the step numbers', 'Steps', null, '<svg data-icon="numbers"></svg>']);
    // With no short name of its own, the tooltip names it.
    expect(add.label).toBe('Steps: Add a step');

    expect(numbers.isAvailable()).toBe(false);
    expect(index.search('numbers')).toEqual([]);
    workspace.setOpen(true);
    expect(numbers.isAvailable()).toBe(true);
    expect(index.search('numbers').map(match => match.tool.id)).toEqual(['steps.numbers']);
    expect(index.search('new step').map(match => match.tool.id)).toEqual(['steps.add']);
    // Run from Quick Find, the workspace's own handler does the work.
    numbers.run();
    expect(ran).toEqual(['numbers']);
    workspace.setOpen(false);
    expect(numbers.isAvailable()).toBe(false);
  });

  it('the title bar draws them: a press runs the command, and the button shows what the workspace or anyone sets on it', () => {
    const { workspace, registry, index, ran, context, button } = mount();
    workspace.setOpen(true);
    const bar = [...workspace.surface.root.querySelectorAll<HTMLButtonElement>('[data-ref="workspace-bar"] > button')];
    expect(bar.map(each => [each.dataset.ref, each.title])).toEqual([
      // The host's maximize button sits before the close button: neither is a command of the workspace.
      ['numbers', 'Show the step numbers'], ['add', 'Add a step'], ['workspace-maximize', 'Maximize Steps'], ['close', 'Close Steps'],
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

    expect(() => context().command('remove')).toThrow('Workspace "steps" declares no command "remove".');
  });

  it('a workspace\'s shortcut runs its command while the workspace is open', () => {
    const { workspace, shortcuts, ran } = mount();
    shortcuts.enable();
    press('a', { ctrlKey: true, shiftKey: true });
    expect(ran).toEqual([]);
    workspace.setOpen(true);
    press('a', { ctrlKey: true, shiftKey: true });
    expect(ran).toEqual(['add']);
  });

  it('leave with the workspace: disposed, its commands and keys are gone, and it can be registered again', () => {
    const { host, workspace, registry, index, shortcuts } = mount();
    workspace.dispose();
    expect(registry.list()).toEqual([]);
    expect(index.get('steps.numbers')).toBeNull();
    expect(shortcuts.bindings()).toEqual([]);
    const again = host.register(STEPS, { mount: () => ({}) });
    expect(registry.list().map(spec => spec.id)).toEqual(['steps.numbers', 'steps.add']);
    expect(again.surface.root.querySelector('[data-ref="numbers"]')).not.toBeNull();
  });

  it('a workspace whose shortcut another command holds is refused whole', () => {
    const { host, registry } = mount();
    expect(() => host.register({ ...STEPS, id: 'more' }, { mount: () => ({}) })).toThrow('Shortcut "mod+shift+a" is already registered');
    expect(registry.list().map(spec => spec.id)).toEqual(['steps.numbers', 'steps.add']);
  });

  // A document's page in the model's place (an `.html` tab): its buttons are
  // all the page's toolbar shows while it is open.
  it('a full workspace\'s are toolbar cells, all the page\'s toolbar shows while it is open, and none is in its title bar', () => {
    const container = document.createElement('div');
    const scene = document.createElement('div');
    container.appendChild(scene);
    document.body.appendChild(container);
    const registry = new CommandRegistry({ index: new ToolIndex(), shortcuts: keyboard() });
    const covers: (HTMLElement | null)[] = [];
    const host = new WorkspaceHost({
      container, scene,
      highlight: { draw: () => {} },
      sceneKind: () => 'part',
      projectKey: async () => '/ws',
      commands: registry,
      toolbar: { cover: tools => covers.push(tools) },
    });
    const ran: string[] = [];
    let context!: WorkspaceContext;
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

    host.openForDocument({ workspace: 'page' }, '/ws/a.html');
    const tools = covers.at(-1)!;
    expect(tools.dataset).toMatchObject({ ref: 'workspace-tools', workspace: 'page' });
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
