// @vitest-environment jsdom
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { FileTabs, type FileTab, type FileTabsHandlers } from '../src/editor/tabs';
import { renamedBasename, editableNameOf } from '../src/editor/tab-rename';

// The strip's scroller measures itself through ResizeObserver, which jsdom
// doesn't ship.
beforeAll(() => {
  (globalThis as any).ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
});

/** Tabs laid out in a row, 100px each, in DOM order — jsdom has no layout. */
const TAB_WIDTH = 100;
function layoutTrack(track: HTMLElement): void {
  for (const child of Array.from(track.children)) {
    (child as HTMLElement).getBoundingClientRect = () => {
      const index = Array.from(track.children).indexOf(child);
      const left = index * TAB_WIDTH;
      return { left, right: left + TAB_WIDTH, width: TAB_WIDTH, top: 0, bottom: 40, height: 40, x: left, y: 0, toJSON: () => ({}) } as DOMRect;
    };
  }
}

const TABS: FileTab[] = [
  { absPath: '/ws/bracket.part.js', relPath: 'bracket.part.js', kind: 'model', dirty: false },
  { absPath: '/ws/rig.assembly.js', relPath: 'rig.assembly.js', kind: 'model', dirty: false },
  { absPath: '/ws/init.js', relPath: 'init.js', kind: 'source', dirty: false },
];

type Harness = {
  container: HTMLElement;
  track: HTMLElement;
  tabEls(): HTMLElement[];
  handlers: FileTabsHandlers & {
    onActivate: ReturnType<typeof vi.fn>;
    onReorder: ReturnType<typeof vi.fn>;
    onRename: ReturnType<typeof vi.fn>;
    onClose: ReturnType<typeof vi.fn>;
    onCloseOthers: ReturnType<typeof vi.fn>;
    onRemove: ReturnType<typeof vi.fn>;
  };
};

const mounted: HTMLElement[] = [];
afterEach(() => {
  for (const el of mounted) {
    el.remove();
  }
  mounted.length = 0;
  document.querySelectorAll('[role="menu"]').forEach((menu) => menu.remove());
});

function mount(overrides: Partial<FileTabsHandlers> = {}, enabled = true): Harness {
  const container = document.createElement('div');
  container.id = 'fluidcad-viewer';
  document.body.appendChild(container);
  mounted.push(container);
  const handlers = {
    onActivate: vi.fn(),
    onClose: vi.fn(),
    onReorder: vi.fn(),
    onRename: vi.fn(),
    ...overrides,
  } as Harness['handlers'];
  const tabs = new FileTabs(container, handlers, enabled);
  tabs.setTabs(TABS, TABS[0].absPath, TABS[0].absPath);
  const track = container.querySelector<HTMLElement>('.w-max')!;
  return {
    container,
    track,
    handlers,
    tabEls: () => Array.from(track.children) as HTMLElement[],
  };
}

function pointer(type: string, target: EventTarget, clientX: number, extra: MouseEventInit = {}): void {
  // jsdom has no PointerEvent; a MouseEvent under the pointer type name reaches
  // the same listeners, and the reorder only reads clientX/button/pointerId.
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY: 20, button: 0, ...extra });
  (event as any).pointerId = 1;
  target.dispatchEvent(event);
}

describe('FileTabs drag reorder', () => {
  it('reports the new order after dragging a tab past its neighbour', () => {
    const h = mount();
    layoutTrack(h.track);
    const [first] = h.tabEls();
    pointer('pointerdown', first, 50);
    pointer('pointermove', window, 60); // under the threshold: not yet a drag
    expect(h.handlers.onReorder).not.toHaveBeenCalled();
    pointer('pointermove', window, 170); // past the second tab's midpoint
    expect(h.tabEls().map((el) => el.dataset.tabKey)).toEqual([
      '/ws/rig.assembly.js',
      '/ws/bracket.part.js',
      '/ws/init.js',
    ]);
    pointer('pointerup', window, 170);
    expect(h.handlers.onReorder).toHaveBeenCalledWith([
      '/ws/rig.assembly.js',
      '/ws/bracket.part.js',
      '/ws/init.js',
    ]);
  });

  it('swallows the click that ends a drag, but not a plain click', () => {
    const h = mount();
    layoutTrack(h.track);
    const [first] = h.tabEls();
    pointer('pointerdown', first, 50);
    pointer('pointermove', window, 260);
    pointer('pointerup', window, 260);
    first.click();
    expect(h.handlers.onActivate).not.toHaveBeenCalled();
    first.click();
    expect(h.handlers.onActivate).toHaveBeenCalledWith('/ws/bracket.part.js');
  });

  it('does not report an unchanged order, and a press without travel is a click', () => {
    const h = mount();
    layoutTrack(h.track);
    const [first] = h.tabEls();
    pointer('pointerdown', first, 50);
    pointer('pointerup', window, 50);
    first.click();
    expect(h.handlers.onReorder).not.toHaveBeenCalled();
    expect(h.handlers.onActivate).toHaveBeenCalledTimes(1);
  });

  it('restores the order when the gesture is cancelled', () => {
    const h = mount();
    layoutTrack(h.track);
    const [first] = h.tabEls();
    pointer('pointerdown', first, 50);
    pointer('pointermove', window, 260);
    pointer('pointercancel', window, 260);
    expect(h.tabEls().map((el) => el.dataset.tabKey)).toEqual(TABS.map((tab) => tab.absPath));
    expect(h.handlers.onReorder).not.toHaveBeenCalled();
  });

  it('is off when the host offers no reorder handler', () => {
    const h = mount({ onReorder: undefined });
    layoutTrack(h.track);
    const [first] = h.tabEls();
    expect(first.dataset.tabKey).toBeUndefined();
    pointer('pointerdown', first, 50);
    pointer('pointermove', window, 260);
    pointer('pointerup', window, 260);
    expect(h.tabEls().map((el) => el.title)).toEqual(TABS.map((tab) => tab.relPath));
  });
});

function openMenu(h: Harness, tab: HTMLElement): HTMLElement {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 20 });
  tab.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  const menu = h.container.querySelector<HTMLElement>('[role="menu"]');
  expect(menu).not.toBeNull();
  return menu!;
}

function menuRow(menu: HTMLElement, label: string): HTMLButtonElement {
  const row = Array.from(menu.querySelectorAll('button')).find((button) => button.textContent?.trim() === label);
  expect(row, `menu row "${label}"`).toBeDefined();
  return row!;
}

describe('FileTabs rename', () => {
  it('right-click ▸ Rename turns the label into a field holding the stem, and Enter commits the file name', () => {
    const h = mount();
    const [bracket] = h.tabEls();
    const menu = openMenu(h, bracket);
    menuRow(menu, 'Rename').click();
    expect(h.container.querySelector('[role="menu"]')).toBeNull();

    const field = h.tabEls()[0].querySelector<HTMLInputElement>('[data-rename-input]');
    expect(field).not.toBeNull();
    expect(field!.value).toBe('bracket');
    expect(document.activeElement).toBe(field);

    field!.value = 'arm';
    field!.dispatchEvent(new Event('input', { bubbles: true }));
    field!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(h.handlers.onRename).toHaveBeenCalledWith('/ws/bracket.part.js', 'arm.part.js');
    // The label is back while the owner does the rename.
    expect(h.tabEls()[0].querySelector('[data-rename-input]')).toBeNull();
    expect(h.tabEls()[0].textContent).toContain('bracket');
  });

  it('Escape cancels without renaming', () => {
    const h = mount();
    menuRow(openMenu(h, h.tabEls()[2]), 'Rename').click();
    const field = h.tabEls()[2].querySelector<HTMLInputElement>('[data-rename-input]')!;
    field.value = 'helpers.js';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(h.handlers.onRename).not.toHaveBeenCalled();
    expect(h.tabEls()[2].querySelector('[data-rename-input]')).toBeNull();
  });

  it('an unchanged name commits nothing', () => {
    const h = mount();
    menuRow(openMenu(h, h.tabEls()[0]), 'Rename').click();
    const field = h.tabEls()[0].querySelector<HTMLInputElement>('[data-rename-input]')!;
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(h.handlers.onRename).not.toHaveBeenCalled();
  });

  it('the field survives a strip re-render mid-edit, keeping the draft', () => {
    const h = mount();
    const tabs = new FileTabs(h.container, h.handlers, true);
    tabs.setTabs(TABS, TABS[0].absPath, TABS[0].absPath);
    const track = h.container.querySelectorAll<HTMLElement>('.w-max')[1];
    const tabEl = track.children[0] as HTMLElement;
    menuRow(openMenu({ ...h, track } as Harness, tabEl), 'Rename').click();
    const field = track.children[0].querySelector<HTMLInputElement>('[data-rename-input]')!;
    field.value = 'ar';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    // A dirty-state change re-renders the strip.
    tabs.setTabs(TABS.map((tab, i) => (i === 0 ? { ...tab, dirty: true } : tab)), TABS[0].absPath, TABS[0].absPath);
    const rebuilt = track.children[0].querySelector<HTMLInputElement>('[data-rename-input]')!;
    expect(rebuilt).not.toBe(field);
    expect(rebuilt.value).toBe('ar');
    expect(document.activeElement).toBe(rebuilt);
    // The torn-down field's blur must not commit.
    expect(h.handlers.onRename).not.toHaveBeenCalled();
  });

  it('the underline marks what the workspace shows: the scene\'s model, or a document whose page is in its place', () => {
    const h = mount();
    const underlined = () => h.tabEls().map((el) => el.querySelector('.bg-primary') !== null);
    expect(underlined()).toEqual([true, false, false]);
    const page: FileTab = { absPath: '/ws/report.html', relPath: 'report.html', kind: 'source', dirty: false };
    const tabs = new FileTabs(h.container, h.handlers, true);
    const track = h.container.querySelectorAll<HTMLElement>('.w-max')[1];
    const marks = () => Array.from(track.children).map((el) => el.querySelector('.bg-primary') !== null);
    tabs.setTabs([...TABS, page], page.absPath, TABS[0].absPath, page.absPath);
    expect(marks()).toEqual([false, false, false, true]);
    // The model's icon keeps its full strength: the scene is still its own.
    expect(track.children[0].querySelector('.opacity-40')).toBeNull();
    // A helper's code beside the scene shows no page: the model keeps the underline.
    tabs.setTabs([...TABS, page], TABS[2].absPath, TABS[0].absPath);
    expect(marks()).toEqual([true, false, false, false]);
  });

  it('the menu also closes the tab, and is absent without handlers', () => {
    const h = mount();
    menuRow(openMenu(h, h.tabEls()[1]), 'Close').click();
    expect(h.handlers.onClose).toHaveBeenCalledWith('/ws/rig.assembly.js');

    const bare = mount({ onRename: undefined, onClose: undefined });
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 20 });
    bare.tabEls()[0].dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(bare.container.querySelector('[role="menu"]')).toBeNull();
  });
});

describe('FileTabs close other tabs', () => {
  function hover(el: HTMLElement): void {
    el.dispatchEvent(new MouseEvent('pointerenter'));
  }

  function submenuOf(menu: HTMLElement): HTMLElement | null {
    return menu.querySelector<HTMLElement>('[role="menu"]');
  }

  it('hovering the row opens a submenu; each of its rows closes tabs around the clicked one', () => {
    const h = mount({ onCloseOthers: vi.fn() });
    for (const [label, which] of [['All other tabs', 'all'], ['Tabs to the left', 'left'], ['Tabs to the right', 'right']]) {
      const menu = openMenu(h, h.tabEls()[1]);
      const parent = menuRow(menu, 'Close other tabs');
      expect(parent.getAttribute('aria-expanded')).toBe('false');
      expect(submenuOf(menu)).toBeNull();
      hover(parent);
      expect(parent.getAttribute('aria-expanded')).toBe('true');
      menuRow(submenuOf(menu)!, label).click();
      expect(h.handlers.onCloseOthers).toHaveBeenLastCalledWith('/ws/rig.assembly.js', which);
      expect(h.container.querySelector('[role="menu"]')).toBeNull();
    }
  });

  it('disables the side with no tabs, and the whole row for a lone tab', () => {
    const h = mount({ onCloseOthers: vi.fn() });
    const first = openMenu(h, h.tabEls()[0]);
    hover(menuRow(first, 'Close other tabs'));
    expect(menuRow(submenuOf(first)!, 'Tabs to the left').disabled).toBe(true);
    expect(menuRow(submenuOf(first)!, 'Tabs to the right').disabled).toBe(false);

    const last = openMenu(h, h.tabEls()[2]);
    hover(menuRow(last, 'Close other tabs'));
    expect(menuRow(submenuOf(last)!, 'Tabs to the left').disabled).toBe(false);
    expect(menuRow(submenuOf(last)!, 'Tabs to the right').disabled).toBe(true);

    const lone = mount({ onCloseOthers: vi.fn() });
    const tabs = new FileTabs(lone.container, lone.handlers, true);
    tabs.setTabs([TABS[0]], TABS[0].absPath, TABS[0].absPath);
    const track = lone.container.querySelectorAll<HTMLElement>('.w-max')[1];
    const menu = openMenu(lone, track.children[0] as HTMLElement);
    expect(menuRow(menu, 'Close other tabs').disabled).toBe(true);
  });

  it("another row's hover closes the submenu, and a click opens it too", () => {
    const h = mount({ onCloseOthers: vi.fn() });
    const menu = openMenu(h, h.tabEls()[1]);
    const parent = menuRow(menu, 'Close other tabs');
    parent.click();
    expect(submenuOf(menu)).not.toBeNull();
    // A click on the row opens; it doesn't pick anything or close the menu.
    expect(h.handlers.onCloseOthers).not.toHaveBeenCalled();
    expect(menu.isConnected).toBe(true);
    hover(menuRow(menu, 'Rename'));
    expect(submenuOf(menu)).toBeNull();
    expect(parent.getAttribute('aria-expanded')).toBe('false');
  });

  it('ArrowRight opens the submenu onto its first row, ArrowLeft goes back', () => {
    const h = mount({ onCloseOthers: vi.fn() });
    const menu = openMenu(h, h.tabEls()[1]);
    const parent = menuRow(menu, 'Close other tabs');
    parent.focus();
    parent.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    const submenu = submenuOf(menu)!;
    expect(document.activeElement).toBe(menuRow(submenu, 'All other tabs'));
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(submenuOf(menu)).toBeNull();
    expect(document.activeElement).toBe(parent);
  });
});

describe('FileTabs remove file', () => {
  it('asks the owner to remove the file, from a row set apart from the rest', () => {
    const h = mount({ onRemove: vi.fn(), onCloseOthers: vi.fn() });
    const menu = openMenu(h, h.tabEls()[2]);
    const labels = Array.from(menu.querySelectorAll(':scope > button')).map((row) => row.textContent?.trim());
    expect(labels).toEqual(['Rename', 'Close', 'Close other tabs', 'Remove file']);
    const row = menuRow(menu, 'Remove file');
    expect(row.previousElementSibling?.getAttribute('role')).toBe('separator');
    row.click();
    expect(h.handlers.onRemove).toHaveBeenCalledWith('/ws/init.js');
    expect(h.container.querySelector('[role="menu"]')).toBeNull();
  });

  it('is the only row, with no rule above it, on a host that offers nothing else', () => {
    const h = mount({ onRemove: vi.fn(), onRename: undefined, onClose: undefined });
    const menu = openMenu(h, h.tabEls()[0]);
    expect(menu.querySelector('[role="separator"]')).toBeNull();
    expect(menuRow(menu, 'Remove file')).toBeDefined();
  });
});

describe('FileTabs active-tab reveal', () => {
  const VIEWPORT_WIDTH = 250;
  const MANY: FileTab[] = Array.from({ length: 6 }, (_, i) => ({
    absPath: `/ws/p${i}.part.js`,
    relPath: `p${i}.part.js`,
    kind: 'model' as const,
    dirty: false,
  }));

  /** A strip too narrow for its tabs; each tab 100px wide, laid out in DOM order. */
  function narrowStrip(): { tabs: FileTabs; track: HTMLElement; frame(): void } {
    const h = mount();
    const rafs: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => rafs.push(cb));
    const tabs = new FileTabs(h.container, h.handlers, true);
    const track = h.container.querySelectorAll<HTMLElement>('.w-max')[1];
    const viewport = track.parentElement!;
    Object.defineProperty(viewport, 'clientWidth', { get: () => VIEWPORT_WIDTH });
    Object.defineProperty(track, 'scrollWidth', { get: () => track.children.length * TAB_WIDTH });
    return {
      tabs,
      track,
      // Lay out the tabs the strip just rendered, then run the measure frame.
      frame: () => {
        Array.from(track.children).forEach((child, index) => {
          Object.defineProperty(child, 'offsetLeft', { get: () => index * TAB_WIDTH });
          Object.defineProperty(child, 'offsetWidth', { get: () => TAB_WIDTH });
        });
        for (const cb of rafs.splice(0)) {
          cb(0);
        }
      },
    };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('scrolls a hidden tab into view when it becomes active, and no further', () => {
    const s = narrowStrip();
    s.tabs.setTabs(MANY, MANY[0].absPath, MANY[0].absPath);
    s.frame();
    expect(s.track.style.left).toBe('0px');
    // The server switched to the fifth tab (400..500px) — off the right edge.
    s.tabs.setTabs(MANY, MANY[4].absPath, MANY[4].absPath);
    s.frame();
    expect(s.track.style.left).toBe(`-${500 - VIEWPORT_WIDTH}px`);
    // Back to the first tab, off the left edge now.
    s.tabs.setTabs(MANY, MANY[0].absPath, MANY[0].absPath);
    s.frame();
    expect(s.track.style.left).toBe('0px');
  });

  it('leaves the strip alone when the active tab is already visible or unchanged', () => {
    const s = narrowStrip();
    s.tabs.setTabs(MANY, MANY[4].absPath, MANY[4].absPath);
    s.frame();
    expect(s.track.style.left).toBe('-250px');
    // The fourth tab (300..400px) is inside the 250..500px window: no move.
    s.tabs.setTabs(MANY, MANY[3].absPath, MANY[3].absPath);
    s.frame();
    expect(s.track.style.left).toBe('-250px');
    // A dirty-dot re-render of the same active tab doesn't scroll either.
    s.tabs.setTabs(MANY.map((tab, i) => (i === 3 ? { ...tab, dirty: true } : tab)), MANY[3].absPath, MANY[3].absPath);
    s.frame();
    expect(s.track.style.left).toBe('-250px');
  });

  // An agent writing a second file moves the scene (the underline) without
  // moving the active tab — the one tab the watcher needs is the scene's.
  it('scrolls the scene\'s tab into view when the scene moves to a tab that is not active', () => {
    const s = narrowStrip();
    s.tabs.setTabs(MANY, MANY[0].absPath, MANY[0].absPath);
    s.frame();
    expect(s.track.style.left).toBe('0px');
    // The scene now comes from the sixth tab (500..600px); the first stays active.
    s.tabs.setTabs(MANY, MANY[0].absPath, MANY[5].absPath);
    s.frame();
    expect(s.track.style.left).toBe(`-${600 - VIEWPORT_WIDTH}px`);
    // Another render of the same file re-renders the strip but doesn't scroll it.
    s.tabs.setTabs(MANY.map((tab, i) => (i === 5 ? { ...tab, dirty: true } : tab)), MANY[0].absPath, MANY[5].absPath);
    s.frame();
    expect(s.track.style.left).toBe('-350px');
    // The user goes back to the first tab: the active tab wins over an unchanged scene.
    s.tabs.setTabs(MANY, MANY[0].absPath, MANY[5].absPath);
    s.frame();
    expect(s.track.style.left).toBe('-350px');
    s.tabs.setTabs(MANY, MANY[1].absPath, MANY[5].absPath);
    s.frame();
    expect(s.track.style.left).toBe('-100px');
  });

  // The scene following a render re-renders the strip twice in one tick
  // (once as the file opens, once after). The reveal must land on the tab
  // in the document, not on the one the first render built and the second
  // threw away.
  it('survives a second render before the frame that measures the reveal', () => {
    const s = narrowStrip();
    s.tabs.setTabs(MANY, MANY[0].absPath, MANY[0].absPath);
    s.frame();
    s.tabs.setTabs(MANY, MANY[0].absPath, MANY[5].absPath);
    s.tabs.setTabs(MANY, MANY[0].absPath, MANY[5].absPath);
    s.frame();
    expect(s.track.style.left).toBe('-350px');
  });

  it('reveals a scene tab that closed and reopened off-screen', () => {
    const s = narrowStrip();
    s.tabs.setTabs(MANY, MANY[0].absPath, MANY[0].absPath);
    s.frame();
    s.tabs.setTabs(MANY, MANY[0].absPath, MANY[5].absPath);
    s.frame();
    expect(s.track.style.left).toBe('-350px');
    // The scene's tab closes; the strip scrolls back as the track shrinks.
    s.tabs.setTabs(MANY.slice(0, 5), MANY[0].absPath, null);
    s.frame();
    // It reopens as the scene's tab again — off the right edge, so it is revealed afresh.
    s.tabs.setTabs(MANY, MANY[0].absPath, MANY[5].absPath);
    s.frame();
    expect(s.track.style.left).toBe('-350px');
  });
});

describe('FileTabs strip controls', () => {
  it('names its scroll arrows after the tabs they scroll', () => {
    const h = mount();
    const names = Array.from(h.container.querySelectorAll('[aria-label^="Scroll"]'), (el) => el.getAttribute('aria-label'));
    expect(names).toEqual(['Scroll tabs left', 'Scroll tabs right']);
  });

  it('the + stays outside the scrolled strip, and hands itself over as the anchor', () => {
    const onAdd = vi.fn();
    const h = mount({ onAdd });
    const add = h.container.querySelector<HTMLButtonElement>('[aria-label="Open a file"]')!;
    expect(h.track.contains(add)).toBe(false);
    add.click();
    expect(onAdd).toHaveBeenCalledWith(add);
  });

  it('has no + on a host that cannot open files', () => {
    expect(mount().container.querySelector('[aria-label="Open a file"]')).toBeNull();
  });
});

describe('renamedBasename', () => {
  it('keeps a model suffix the field never showed', () => {
    expect(editableNameOf('bracket.part.js')).toBe('bracket');
    expect(renamedBasename('bracket.part.js', 'arm')).toBe('arm.part.js');
    expect(renamedBasename('rig.assembly.js', ' frame ')).toBe('frame.assembly.js');
    expect(renamedBasename('main.fluid.js', 'plate')).toBe('plate.fluid.js');
  });

  it('lets a typed model suffix change the kind', () => {
    expect(renamedBasename('bracket.part.js', 'bracket.assembly.js')).toBe('bracket.assembly.js');
    expect(renamedBasename('bracket.part.js', 'bracket.part.js')).toBeNull();
  });

  it('treats a helper name as the whole file name, defaulting the extension', () => {
    expect(editableNameOf('init.js')).toBe('init.js');
    expect(renamedBasename('init.js', 'helpers')).toBe('helpers.js');
    expect(renamedBasename('init.js', 'helpers.mjs')).toBe('helpers.mjs');
    expect(renamedBasename('init.js', 'init.js')).toBeNull();
  });

  it('rejects an empty or folder-only name', () => {
    expect(renamedBasename('init.js', '   ')).toBeNull();
    expect(renamedBasename('init.js', 'sub/')).toBeNull();
  });
});
