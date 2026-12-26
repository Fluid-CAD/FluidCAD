// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setDensityPreference } from '../src/ui/density';
import { PanelRail, type PanelRailHandlers } from '../src/ui/panel-rail';

// The rail that replaced the top bar's hamburger: a latch per docked surface.
// What matters is that the latch always reflects the surface rather than a
// remembered click — the pane and the panels are toggled from the keyboard and
// the desktop menu too — that a host without a code editor gets no button for
// one, and that a narrow window drops the bar for floating circles without the
// shell left behind eating the scene's drags.

/**
 * Stands in for the float media query, which jsdom never matches on its own.
 * Returns a setter that fires `change` the way a real resize past the
 * breakpoint would.
 */
function stubFloatQuery(initial: boolean): (matches: boolean) => void {
  const listeners: (() => void)[] = [];
  const query = {
    matches: initial,
    addEventListener: (_: string, fn: () => void) => { listeners.push(fn); },
    removeEventListener: () => undefined,
  };
  vi.stubGlobal('matchMedia', () => query);
  return (matches: boolean) => {
    query.matches = matches;
    listeners.forEach((fn) => fn());
  };
}

afterEach(() => vi.unstubAllGlobals());

function mount(handlers: Partial<PanelRailHandlers> = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  let treeVisible = false;
  let editorOpen = false;
  const rail = new PanelRail(container, {
    onToggleTree: () => { treeVisible = !treeVisible; },
    isTreeVisible: () => treeVisible,
    onToggleEditor: () => { editorOpen = !editorOpen; },
    isEditorOpen: () => editorOpen,
    ...handlers,
  });
  const buttons = () => [...container.querySelectorAll('button')];
  return {
    container,
    rail,
    shell: () => container.firstElementChild as HTMLElement,
    buttons,
    button: (label: string) =>
      buttons().find((b) => b.getAttribute('aria-label') === label)!,
    setEditorOpen: (open: boolean) => { editorOpen = open; },
  };
}

describe('panel rail', () => {
  it('offers one button per surface, timeline above the editor', () => {
    const h = mount();
    expect(h.buttons().map((b) => b.getAttribute('aria-label')))
      .toEqual(['Feature tree', 'Code editor']);
  });

  it('shows the Hub button while the engine has a hub', () => {
    let hub = true;
    const h = mount({ onToggleHub: () => {}, isHubAvailable: () => hub });
    const shown = () => !h.button('FluidCAD Hub').parentElement!.classList.contains('hidden');
    h.rail.sync();
    expect(shown()).toBe(true);
    hub = false;
    h.rail.sync();
    expect(shown()).toBe(false);
  });

  it('puts the bug report at the foot of the bar, apart from the surfaces', () => {
    let open = false;
    const h = mount({ onToggleBugReport: () => { open = !open; }, isBugReportOpen: () => open });
    expect(h.buttons().map((b) => b.getAttribute('aria-label')))
      .toEqual(['Feature tree', 'Code editor', 'Report a bug']);
    const bug = h.button('Report a bug');
    expect(bug.parentElement!.classList.contains('mt-auto')).toBe(true);
    bug.click();
    expect(bug.getAttribute('aria-pressed')).toBe('true');
  });

  it('drops the editor button on a host that has no editor', () => {
    const h = mount({ onToggleEditor: undefined, isEditorOpen: undefined });
    expect(h.buttons().map((b) => b.getAttribute('aria-label'))).toEqual(['Feature tree']);
  });

  it('latches a button when its surface opens, and releases it again', () => {
    const h = mount();
    const tree = h.button('Feature tree');
    expect(tree.getAttribute('aria-pressed')).toBe('false');

    tree.click();
    expect(tree.className).toContain('btn-primary');
    expect(tree.getAttribute('aria-pressed')).toBe('true');

    tree.click();
    expect(tree.className).not.toContain('btn-primary');
    expect(tree.getAttribute('aria-pressed')).toBe('false');
  });

  it('follows a toggle it did not make (Ctrl+B, the desktop menu) on sync', () => {
    const h = mount();
    h.setEditorOpen(true);
    expect(h.button('Code editor').getAttribute('aria-pressed')).toBe('false');

    h.rail.sync();
    expect(h.button('Code editor').getAttribute('aria-pressed')).toBe('true');
  });

  it('renames the tree button for the workbench the scene mounted', () => {
    let kind = 'part';
    const h = mount({ treeLabel: () => (kind === 'assembly' ? 'Parts' : 'Feature tree') });
    expect(h.button('Feature tree').parentElement!.dataset.tip).toBe('Feature tree');

    kind = 'assembly';
    h.rail.sync();
    expect(h.button('Parts').parentElement!.dataset.tip).toBe('Parts');
  });

  it('publishes the width everything docked to its right clears', () => {
    // The editor pane reads it directly and --fluidcad-scene-left folds it in
    // for the scene and its overlays; unpublished, they all sit under the rail.
    document.documentElement.style.removeProperty('--fluidcad-rail-width');
    mount();
    expect(document.documentElement.style.getPropertyValue('--fluidcad-rail-width')).toBe('48px');
  });

  it('never lets a click hold focus (a latch would lose its styling)', () => {
    const h = mount();
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    h.button('Feature tree').dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('calls the handler exactly once per click', () => {
    const onToggleTree = vi.fn();
    const h = mount({ onToggleTree, isTreeVisible: () => false });
    h.button('Feature tree').click();
    expect(onToggleTree).toHaveBeenCalledTimes(1);
  });

  it('floats the buttons as circles once the window is too narrow for a bar', () => {
    stubFloatQuery(true);
    const h = mount();
    expect(h.shell().className).not.toContain('panel-bg');
    expect(h.shell().className).not.toContain('bottom-0');
    for (const button of h.buttons()) {
      expect(button.className).toContain('btn-circle');
    }
  });

  it('hands the scene back the drags the floating shell covers', () => {
    // Docked it is real chrome and nothing is behind it; floating, everything
    // between the circles is scene.
    stubFloatQuery(true);
    const h = mount();
    expect(h.shell().className).toContain('pointer-events-none');
    expect(h.button('Feature tree').parentElement!.className).toContain('pointer-events-auto');
  });

  it('swaps shape when the window crosses the breakpoint, latches intact', () => {
    const setFloating = stubFloatQuery(false);
    const h = mount();
    h.button('Feature tree').click();
    expect(h.button('Feature tree').className).toContain('btn-square');

    setFloating(true);
    expect(h.button('Feature tree').className).toContain('btn-circle');
    expect(h.button('Feature tree').getAttribute('aria-pressed')).toBe('true');
    expect(h.button('Code editor').className).toContain('panel-bg');
  });
});

describe('the Hub button (H11)', () => {
  it('sits below the editor button, says "FluidCAD Hub", toggles the panel and latches', () => {
    let open = false;
    const onToggleHub = vi.fn(() => { open = !open; });
    const h = mount({ onToggleHub, isHubOpen: () => open });
    expect(h.buttons().map((b) => b.getAttribute('aria-label'))).toEqual(['Feature tree', 'Code editor', 'FluidCAD Hub']);
    const hub = h.button('FluidCAD Hub');
    expect(hub.parentElement!.dataset.tip).toBe('FluidCAD Hub');
    hub.click();
    expect(onToggleHub).toHaveBeenCalledTimes(1);
    expect(hub.getAttribute('aria-pressed')).toBe('true');
    // Closed from elsewhere (its own close button, the editor taking the slot): sync follows.
    open = false;
    h.rail.sync();
    expect(hub.getAttribute('aria-pressed')).toBe('false');
  });

  it('sits below the tree button on a host without the in-app editor (VS Code, Neovim)', () => {
    const h = mount({ onToggleEditor: undefined, isEditorOpen: undefined, onToggleHub: () => undefined, isHubOpen: () => false });
    expect(h.buttons().map((b) => b.getAttribute('aria-label'))).toEqual(['Feature tree', 'FluidCAD Hub']);
  });
});

describe('the Agent button (agent-chat-plan §10.1)', () => {
  it('sits last, below the Hub button, says "Agent", toggles the panel and latches', () => {
    let open = false;
    const onToggleAgent = vi.fn(() => { open = !open; });
    const h = mount({ onToggleHub: () => undefined, isHubOpen: () => false, onToggleAgent, isAgentOpen: () => open });
    expect(h.buttons().map((b) => b.getAttribute('aria-label'))).toEqual(['Feature tree', 'Code editor', 'FluidCAD Hub', 'Agent']);
    const agent = h.button('Agent');
    expect(agent.parentElement!.dataset.tip).toBe('Agent');
    agent.click();
    expect(onToggleAgent).toHaveBeenCalledTimes(1);
    expect(agent.getAttribute('aria-pressed')).toBe('true');
    // Closed from elsewhere (its own close button, another panel taking the slot): sync follows.
    open = false;
    h.rail.sync();
    expect(agent.getAttribute('aria-pressed')).toBe('false');
  });

  it('shows only once the engine answered for an agent runtime', () => {
    let available = false;
    const h = mount({ onToggleAgent: () => undefined, isAgentOpen: () => false, isAgentAvailable: () => available });
    expect(h.button('Agent').parentElement!.classList.contains('hidden')).toBe(true);
    available = true;
    h.rail.sync();
    expect(h.button('Agent').parentElement!.classList.contains('hidden')).toBe(false);
  });

  it('is absent without its handlers', () => {
    const h = mount();
    expect(h.buttons().map((b) => b.getAttribute('aria-label'))).not.toContain('Agent');
  });
});

// A workspace's button (D18/D25): a package's workspace that asks for one.
// Its buttons sit in a section of their own after the app's and before the
// bug report; however many there are, the app's buttons stay put and the
// section scrolls.
describe('the workspaces\' buttons', () => {
  function workspace(id: string, label: string, state: { open?: boolean; blocked?: string | null } = {}) {
    const toggle = vi.fn(() => { state.open = !state.open; });
    return {
      state,
      toggle,
      button: {
        id,
        label,
        iconSrc: `api/workspaces/asset?workspace=${encodeURIComponent(id)}&path=ui%2Ficon.svg`,
        isOpen: () => state.open === true,
        blocked: () => state.blocked ?? null,
        toggle,
      },
    };
  }

  function withBug() {
    let open = false;
    return mount({ onToggleBugReport: () => { open = !open; }, isBugReportOpen: () => open });
  }

  it('sit after the app\'s buttons and before the bug report, as images, and toggle their workspace', () => {
    const h = withBug();
    const section = h.container.querySelector<HTMLElement>('[data-ref="rail-workspaces"]')!;
    expect(section.classList.contains('hidden')).toBe(true);
    const sheets = workspace('@acme/nest:sheets', 'Sheets (@acme/nest)');
    const remove = h.rail.addWorkspace(sheets.button);
    expect(section.classList.contains('hidden')).toBe(false);
    expect(h.buttons().map((b) => b.getAttribute('aria-label')))
      .toEqual(['Feature tree', 'Code editor', 'Sheets (@acme/nest)', 'Report a bug']);
    const button = h.button('Sheets (@acme/nest)');
    expect(section.contains(button)).toBe(true);
    expect(button.dataset.workspace).toBe('@acme/nest:sheets');
    const img = button.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('api/workspaces/asset?workspace=%40acme%2Fnest%3Asheets&path=ui%2Ficon.svg');
    expect(img.alt).toBe('');
    expect(button.querySelector('svg')).toBeNull();

    button.click();
    expect(sheets.toggle).toHaveBeenCalledTimes(1);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.className).toContain('btn-primary');
    // Closed from elsewhere (its launcher, its own close button): the latch follows on sync.
    sheets.state.open = false;
    h.rail.sync();
    expect(button.getAttribute('aria-pressed')).toBe('false');

    remove();
    remove();
    expect(h.container.querySelector('[data-workspace]')).toBeNull();
    expect(section.classList.contains('hidden')).toBe(true);
  });

  it('a press does nothing while the workspace cannot open, and the button says why', () => {
    const h = mount();
    const flat = workspace('@acme/nest:flat', 'Flat (@acme/nest)', { blocked: 'Open a sheet metal part first.' });
    h.rail.addWorkspace(flat.button);
    const button = h.container.querySelector<HTMLButtonElement>('[data-workspace="@acme/nest:flat"]')!;
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.getAttribute('aria-label')).toBe('Flat (@acme/nest): Open a sheet metal part first.');
    expect(button.className).toContain('opacity-40');
    button.click();
    expect(flat.toggle).not.toHaveBeenCalled();
    flat.state.blocked = null;
    h.rail.sync();
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    button.click();
    expect(flat.toggle).toHaveBeenCalledTimes(1);
  });

  it('many of them scroll in their own section: the app\'s buttons are never in it, docked or floating', () => {
    const setFloating = stubFloatQuery(false);
    const h = withBug();
    for (let i = 0; i < 30; i++) {
      h.rail.addWorkspace(workspace(`@acme/p${i}:main`, `Workspace ${i}`).button);
    }
    const section = h.container.querySelector<HTMLElement>('[data-ref="rail-workspaces"]')!;
    for (const name of ['overflow-y-auto', 'min-h-0', 'shrink']) {
      expect(section.classList.contains(name)).toBe(true);
    }
    for (const label of ['Feature tree', 'Code editor', 'Report a bug']) {
      expect(section.contains(h.button(label))).toBe(false);
      expect(h.button(label).parentElement!.parentElement).toBe(h.shell());
    }
    expect(section.querySelectorAll('button')).toHaveLength(30);
    expect(h.button('Report a bug').parentElement!.classList.contains('mt-auto')).toBe(true);

    setFloating(true);
    expect(section.classList.contains('overflow-y-auto')).toBe(true);
    expect(h.shell().className).toContain('max-h-[calc(100%-var(--fluidcad-chrome-top,104px)-24px)]');
    expect(h.button('Workspace 0').className).toContain('btn-circle');
    expect(h.button('Workspace 0').parentElement!.className).toContain('pointer-events-auto');
    expect(h.buttons().at(-1)!.getAttribute('aria-label')).toBe('Report a bug');
  });

  it('their tooltip is drawn outside the scrolling section, and a title with markup is text', () => {
    const h = mount();
    const evil = workspace('@evil/pkg:x', '<img src=x onerror=alert(1)> Evil (@evil/pkg)');
    h.rail.addWorkspace(evil.button);
    const button = h.container.querySelector<HTMLButtonElement>('[data-workspace="@evil/pkg:x"]')!;
    const tip = h.container.querySelector<HTMLElement>('[data-ref="rail-workspace-tip"]')!;
    const section = h.container.querySelector<HTMLElement>('[data-ref="rail-workspaces"]')!;
    expect(section.contains(tip)).toBe(false);
    expect(tip.classList.contains('tooltip-open')).toBe(false);
    // No daisyUI tooltip on the wrap: the scrolling section would cut it off.
    expect(button.parentElement!.classList.contains('tooltip')).toBe(false);

    button.parentElement!.dispatchEvent(new Event('pointerenter'));
    expect(tip.classList.contains('tooltip-open')).toBe(true);
    expect(tip.dataset.tip).toBe('<img src=x onerror=alert(1)> Evil (@evil/pkg)');
    expect(button.getAttribute('aria-label')).toBe('<img src=x onerror=alert(1)> Evil (@evil/pkg)');
    // Only the workspace's own icon is an image in the button; the title made none.
    expect(button.querySelectorAll('img')).toHaveLength(1);
    expect(h.container.querySelectorAll('img')).toHaveLength(1);

    section.dispatchEvent(new Event('scroll'));
    expect(tip.classList.contains('tooltip-open')).toBe(false);
    button.parentElement!.dispatchEvent(new Event('pointerenter'));
    button.parentElement!.dispatchEvent(new Event('pointerleave'));
    expect(tip.classList.contains('tooltip-open')).toBe(false);
  });
});

// The comfortable density's labels: a finger
// has no tooltip to read an icon by, so each docked button says its name
// under its icon. Written into the markup always and shown by the
// `comfortable:` variant alone, so under the compact density the button is
// the icon it always was.
describe('the rail buttons\' labels', () => {
  const label = (button: HTMLElement) => button.querySelector<HTMLElement>('[data-ref="rail-label"]')!;

  it('names every docked button in a word, shown under the comfortable density only', () => {
    const h = mount({
      onToggleGlobalParams: () => {}, isGlobalParamsOpen: () => false,
      onToggleHub: () => {}, isHubOpen: () => false,
      onToggleAgent: () => {}, isAgentOpen: () => false,
      onToggleBugReport: () => {}, isBugReportOpen: () => false,
    });
    const names = Object.fromEntries(h.buttons().map(b => [b.getAttribute('aria-label'), label(b).textContent]));
    expect(names).toEqual({
      'Feature tree': 'Tree',
      'Code editor': 'Code',
      'Global Parameters': 'Params',
      'FluidCAD Hub': 'Hub',
      'Agent': 'Agent',
      'Report a bug': 'Bug',
    });
    for (const button of h.buttons()) {
      const classes = label(button).className.split(' ');
      // Hidden unless the density is comfortable: the only class that shows it is the variant's.
      expect(classes).toContain('hidden');
      expect(classes).toContain('comfortable:block');
      expect(classes.filter(name => /^(block|inline|flex)/.test(name))).toEqual([]);
      // And what makes room for it on the button is the variant's too.
      const sized = button.className.split(' ').filter(name => /flex-col|gap-|size-\[18px\]/.test(name));
      expect(sized.length).toBeGreaterThan(0);
      expect(sized.filter(name => !name.startsWith('comfortable:'))).toEqual([]);
    }
  });

  it('keeps the whole name as the accessible name and the tooltip', () => {
    const h = mount();
    const tree = h.button('Feature tree');
    expect(tree.parentElement!.dataset.tip).toBe('Feature tree');
    expect(label(tree).textContent).toBe('Tree');
  });

  it('follows the tree button\'s name: the assembly\'s column is "Parts"', () => {
    let name = 'Feature tree';
    const h = mount({ treeLabel: () => name });
    name = 'Parts';
    h.rail.sync();
    expect(label(h.button('Parts')).textContent).toBe('Parts');
  });

  it('shows none on the floating circles, whatever the density', () => {
    stubFloatQuery(true);
    const h = mount();
    for (const button of h.buttons()) {
      expect(label(button).className).toBe('hidden');
      expect(button.className).not.toContain('comfortable:flex-col');
    }
  });

  it('labels a workspace\'s button with its short name, or its own name cut to fit', () => {
    const h = mount();
    const base = { isOpen: () => false, blocked: () => null, toggle: () => {} };
    h.rail.addWorkspace({ ...base, id: 'a', label: 'Drawing (from acme-drawings)', shortLabel: 'Drawing', icon: '<svg></svg>' });
    h.rail.addWorkspace({ ...base, id: 'b', label: 'Bill of materials', icon: '<svg></svg>' });
    const a = h.container.querySelector<HTMLElement>('[data-workspace="a"]')!;
    const b = h.container.querySelector<HTMLElement>('[data-workspace="b"]')!;
    expect(label(a).textContent).toBe('Drawing');
    expect(label(b).textContent).toBe('Bill of materials');
    expect(label(b).className.split(' ')).toEqual(expect.arrayContaining(['hidden', 'comfortable:block', 'truncate']));
    expect(a.getAttribute('aria-label')).toBe('Drawing (from acme-drawings)');
  });
});

describe('the History column\'s clearance', () => {
  it('is published while the column shows, for the bars that would run under it', () => {
    const h = mount();
    const clear = () => document.documentElement.style.getPropertyValue('--fluidcad-tree-clear');
    expect(clear()).toBe('0px');
    h.button('Feature tree').click();
    expect(clear()).toBe('244px');
    h.button('Feature tree').click();
    expect(clear()).toBe('0px');
    document.documentElement.style.removeProperty('--fluidcad-tree-clear');
  });

  it('is as wide as the column the host says is showing: wider with build timings on', () => {
    let width: number | undefined;
    const h = mount({ treeWidth: () => width });
    const clear = () => document.documentElement.style.getPropertyValue('--fluidcad-tree-clear');
    h.button('Feature tree').click();
    expect(clear()).toBe('244px');
    width = 270;
    h.rail.sync();
    expect(clear()).toBe('294px');
    document.documentElement.style.removeProperty('--fluidcad-tree-clear');
  });
});

// Tablet mode: the column is a docked panel there. It takes its width from the
// scene (`--fluidcad-tree-width`, folded into the scene's left edge by
// styles.css) and covers none of it (`--fluidcad-tree-clear`).
describe('the docked tree of tablet mode', () => {
  const root = document.documentElement;
  const taken = () => root.style.getPropertyValue('--fluidcad-tree-width');
  const covered = () => root.style.getPropertyValue('--fluidcad-tree-clear');

  /** The app's own page at the comfortable density. */
  function tablet(): void {
    root.setAttribute('data-fluidcad-app', '');
    root.setAttribute('data-density', 'comfortable');
  }

  afterEach(() => {
    for (const name of ['data-fluidcad-app', 'data-density', 'data-layout']) {
      root.removeAttribute(name);
    }
    for (const name of ['--fluidcad-tree-width', '--fluidcad-tree-clear']) {
      root.style.removeProperty(name);
    }
  });

  it('takes the column\'s width from the scene while it shows, and covers nothing', () => {
    tablet();
    const h = mount();
    expect([taken(), covered()]).toEqual(['0px', '0px']);
    h.button('Feature tree').click();
    expect([taken(), covered()]).toEqual(['220px', '0px']);
    h.button('Feature tree').click();
    expect([taken(), covered()]).toEqual(['0px', '0px']);
  });

  it('is as wide as the column the host says is showing: wider with build timings on', () => {
    tablet();
    let width: number | undefined = 270;
    const onTreeDock = vi.fn();
    const h = mount({ treeWidth: () => width, onTreeDock });
    h.button('Feature tree').click();
    expect(taken()).toBe('270px');
    width = undefined;
    h.rail.sync();
    expect(taken()).toBe('220px');
    expect(onTreeDock).toHaveBeenCalledTimes(2);
  });

  it('says so when the scene\'s edge has moved, with the width already published, and only then', () => {
    tablet();
    const seen: string[] = [];
    const h = mount({ onTreeDock: () => seen.push(taken()) });
    h.rail.sync();
    expect(seen).toEqual([]);
    h.button('Feature tree').click();
    h.rail.sync();
    h.button('Feature tree').click();
    expect(seen).toEqual(['220px', '0px']);
  });

  it('takes nothing at the compact density, nor on a page that embeds the viewer', () => {
    const onTreeDock = vi.fn();
    root.setAttribute('data-fluidcad-app', '');
    root.setAttribute('data-density', 'compact');
    const h = mount({ onTreeDock });
    h.button('Feature tree').click();
    expect([taken(), covered()]).toEqual(['0px', '244px']);
    // Somebody else's page, opted in to the larger controls: the column floats as ever.
    root.removeAttribute('data-fluidcad-app');
    root.setAttribute('data-density', 'comfortable');
    h.rail.sync();
    expect([taken(), covered()]).toEqual(['0px', '244px']);
    expect(onTreeDock).not.toHaveBeenCalled();
  });

  it('lies over the scene where the rail floats: the scene gives nothing, and the panel covers the rail\'s gutter too', () => {
    tablet();
    const resize = stubFloatQuery(true);
    const h = mount();
    h.button('Feature tree').click();
    expect([taken(), covered()]).toEqual(['0px', 'calc(var(--fluidcad-rail-width, 0px) + 220px)']);
    // Past the breakpoint it docks.
    resize(false);
    expect([taken(), covered()]).toEqual(['220px', '0px']);
  });

  it('docks and floats with the density', () => {
    root.setAttribute('data-fluidcad-app', '');
    setDensityPreference('compact');
    const h = mount();
    h.button('Feature tree').click();
    expect([taken(), covered()]).toEqual(['0px', '244px']);
    setDensityPreference('comfortable');
    expect([taken(), covered()]).toEqual(['220px', '0px']);
    setDensityPreference('compact');
    expect([taken(), covered()]).toEqual(['0px', '244px']);
  });
});

// Which surfaces are open is kept apart for each layout class, so a tablet
// turned on its side finds each way up as it was left.
describe('the rail across layout classes', () => {
  function surfaces() {
    const open = { tree: true, editor: false, hub: false, agent: false };
    // The left slot holds one surface at a time: opening one closes the others.
    const slot = (name: 'editor' | 'hub' | 'agent') => () => {
      const next = !open[name];
      open.editor = open.hub = open.agent = false;
      open[name] = next;
    };
    const h = mount({
      onToggleTree: () => { open.tree = !open.tree; },
      isTreeVisible: () => open.tree,
      onToggleEditor: slot('editor'), isEditorOpen: () => open.editor,
      onToggleHub: slot('hub'), isHubOpen: () => open.hub,
      onToggleAgent: slot('agent'), isAgentOpen: () => open.agent,
    });
    return { ...h, open };
  }

  it('moves nothing the first time the window enters a class', () => {
    const h = surfaces();
    h.open.editor = true;
    h.rail.followLayout('medium', 'wide');
    expect(h.open).toEqual({ tree: true, editor: true, hub: false, agent: false });
  });

  it('gives each class back what it had open when it was left', () => {
    const h = surfaces();
    // On its side: the tree and the code pane.
    h.open.editor = true;
    h.rail.followLayout('medium', 'wide');
    // Upright, the user closes the pane and the tree and opens the Hub.
    h.open.editor = false;
    h.open.tree = false;
    h.open.hub = true;
    h.rail.followLayout('wide', 'medium');
    expect(h.open).toEqual({ tree: true, editor: true, hub: false, agent: false });
    h.rail.followLayout('medium', 'wide');
    expect(h.open).toEqual({ tree: false, editor: false, hub: true, agent: false });
    // And again: neither way up has shuffled the other.
    h.rail.followLayout('wide', 'medium');
    expect(h.open).toEqual({ tree: true, editor: true, hub: false, agent: false });
  });

  it('repaints the latches for what it restored', () => {
    const h = surfaces();
    h.rail.followLayout('medium', 'wide');
    h.open.tree = false;
    h.rail.followLayout('wide', 'medium');
    expect(h.button('Feature tree').getAttribute('aria-pressed')).toBe('true');
    h.rail.followLayout('medium', 'wide');
    expect(h.button('Feature tree').getAttribute('aria-pressed')).toBe('false');
  });

  it('keeps what the user chose for the tree, not what a default made of it', () => {
    // A host that opens the tree by a default until the user toggles it.
    let choice: boolean | null = null;
    let byDefault = true;
    const visible = () => choice ?? byDefault;
    const h = mount({
      onToggleTree: () => { choice = !visible(); },
      isTreeVisible: visible,
      treeChoice: { get: () => choice, set: (next) => { choice = next; } },
    });
    h.rail.followLayout('medium', 'wide');
    // The default changes meanwhile (the first touch): coming back does not
    // open the tree again because it was open when the class was left.
    byDefault = false;
    h.rail.followLayout('wide', 'medium');
    expect(choice).toBeNull();
    expect(h.button('Feature tree').getAttribute('aria-pressed')).toBe('false');
    // Opened by the user, it is kept for the class it was opened in.
    h.button('Feature tree').click();
    h.rail.followLayout('medium', 'wide');
    expect(visible()).toBe(false);
    h.rail.followLayout('wide', 'medium');
    expect(visible()).toBe(true);
    expect(h.button('Feature tree').getAttribute('aria-pressed')).toBe('true');
  });

  it('leaves a surface this host does not have out of it', () => {
    const h = mount();
    expect(() => h.rail.followLayout('medium', 'wide')).not.toThrow();
    expect(() => h.rail.followLayout('wide', 'medium')).not.toThrow();
  });
});
