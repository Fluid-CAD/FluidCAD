// @vitest-environment jsdom
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { FileTabs, type FileTab, type FileTabsHandlers } from '../src/editor/tabs';
import { renamedBasename, editableNameOf } from '../src/editor/tab-rename';
import { closePopupMenu } from '../src/ui/popup-menu';
import { MENU_ROWS_ATTR } from '../src/ui/menu-styles';
import { longPressMs } from '../src/input/pointer-kind';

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

// The strip scrolls under a sideways drag, and a tab used to take every drag
// on it for a reorder, so a finger could not reach a tab that was out of
// view. A finger or a pen now holds a tab still to lift it; a move before
// that is the strip's. A mouse drags as it did.
//
// The hold is the long press that also asks for the tab's menu: one press,
// timed once, and the tab lifts as its menu opens (see "FileTabs held press"
// below for the menu's half).
const HOLD_MS = longPressMs('touch');
const ORDER = TABS.map((tab) => tab.absPath);
const MOVED = ['/ws/rig.assembly.js', '/ws/bracket.part.js', '/ws/init.js'];

function press(type: string, target: EventTarget, clientX: number, pointerType: 'touch' | 'pen' | 'mouse', clientY = 20): void {
  target.dispatchEvent(new PointerEvent(type, {
    bubbles: true, cancelable: true, clientX, clientY, button: 0, pointerId: 3, pointerType, isPrimary: true,
    buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
  }));
}

/** The strip of three 100px tabs in a 150px viewport, so there is something to pan. */
function strip(overrides: Partial<FileTabsHandlers> = {}): Harness & { offset(): number } {
  // The hold is a timeout, and how long it lasted is read from the events'
  // times (jsdom stamps them with Date). Nothing else is faked: the frame the
  // strip measures on stays the stub below, and the suite's own after it.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const rafs: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => rafs.push(cb));
  const h = mount(overrides);
  Object.defineProperty(h.track.parentElement!, 'clientWidth', { get: () => 150 });
  Object.defineProperty(h.track, 'scrollWidth', { get: () => TABS.length * TAB_WIDTH });
  rafs.splice(0).forEach((cb) => cb(0));
  layoutTrack(h.track);
  return { ...h, offset: () => 0 - (parseFloat(h.track.style.left) || 0) };
}

const order = (h: Harness) => h.tabEls().map((el) => el.dataset.tabKey);
const lifted = (tab: HTMLElement) => tab.classList.contains('shadow-lg');
const menusOf = (h: Harness) => Array.from(h.container.querySelectorAll<HTMLElement>(':scope > [role="menu"]'));

/** What every test of a finger or a pen leaves behind it: no press still timed, no menu, a mouse in use. */
function endOfTouchTest(): void {
  // A mouse press ends whatever press was left timed, and is the pointer in
  // use for the tests that follow.
  window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', pointerId: 99 }));
  window.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'mouse', pointerId: 99 }));
  closePopupMenu();
  vi.unstubAllGlobals();
  vi.useRealTimers();
}

describe('FileTabs drag reorder under a finger or a pen', () => {
  afterEach(endOfTouchTest);

  it('a swipe along the strip pans it: no tab lifts, none moves, and the lift opens none', () => {
    for (const kind of ['touch', 'pen'] as const) {
      const h = strip();
      const second = h.tabEls()[1];
      press('pointerdown', second, 140, kind);
      press('pointermove', window, 120, kind);
      press('pointermove', window, 60, kind);
      expect(h.offset(), kind).toBeGreaterThan(60);
      // The hold's time passing changes nothing: the press was given up.
      vi.advanceTimersByTime(HOLD_MS * 2);
      press('pointermove', window, 40, kind);
      expect(lifted(second), kind).toBe(false);
      expect(menusOf(h), kind).toEqual([]);
      expect(order(h), kind).toEqual(ORDER);
      press('pointerup', window, 40, kind);
      // The click the browser sends for the lift is the swipe's, not the tab's.
      second.click();
      expect(h.handlers.onActivate, kind).not.toHaveBeenCalled();
      expect(h.handlers.onReorder, kind).not.toHaveBeenCalled();
    }
  });

  it('a tab held still lifts, and is then dragged into a new place while the strip stays', () => {
    for (const kind of ['touch', 'pen'] as const) {
      const h = strip();
      const [first] = h.tabEls();
      press('pointerdown', first, 50, kind);
      vi.advanceTimersByTime(HOLD_MS - 1);
      expect(lifted(first), kind).toBe(false);
      vi.advanceTimersByTime(1);
      expect(lifted(first), kind).toBe(true);
      press('pointermove', window, 170, kind); // past the second tab's midpoint
      expect(order(h), kind).toEqual(MOVED);
      expect(h.offset(), kind).toBe(0);
      press('pointerup', window, 170, kind);
      expect(lifted(first), kind).toBe(false);
      expect(h.handlers.onReorder, kind).toHaveBeenCalledWith(MOVED);
      first.click();
      expect(h.handlers.onActivate, kind).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1000);
    }
  });

  it('a tap opens the tab, and a tab lifted and put back where it was moves nothing', () => {
    const h = strip();
    const [first, second] = h.tabEls();
    press('pointerdown', second, 150, 'touch');
    vi.advanceTimersByTime(100);
    press('pointermove', window, 153, 'touch'); // a fingertip rolling, inside the slop
    press('pointerup', window, 153, 'touch');
    second.click();
    expect(h.handlers.onActivate).toHaveBeenCalledWith('/ws/rig.assembly.js');
    // The hold's timer went with the press.
    vi.advanceTimersByTime(HOLD_MS);
    expect(lifted(second)).toBe(false);
    expect(menusOf(h)).toEqual([]);

    press('pointerdown', first, 50, 'touch');
    vi.advanceTimersByTime(HOLD_MS);
    expect(lifted(first)).toBe(true);
    press('pointerup', window, 50, 'touch');
    expect(lifted(first)).toBe(false);
    expect(order(h)).toEqual(ORDER);
    expect(h.handlers.onReorder).not.toHaveBeenCalled();
  });

  it('a lifted tab rests where it is while the fingertip only rolls, and follows once it leaves its slop', () => {
    const h = strip();
    const [first] = h.tabEls();
    press('pointerdown', first, 50, 'touch');
    vi.advanceTimersByTime(HOLD_MS);
    press('pointermove', window, 55, 'touch', 23);
    expect(first.style.transform).toBe('');
    expect(order(h)).toEqual(ORDER);
    press('pointermove', window, 70, 'touch');
    expect(first.style.transform).toBe('translateX(20px)');
    press('pointerup', window, 70, 'touch');
    // Not past its neighbour's middle: back where it was.
    expect(h.handlers.onReorder).not.toHaveBeenCalled();
  });

  it('a press that drifts up or down before the hold is over is given up too', () => {
    const h = strip();
    const [first] = h.tabEls();
    press('pointerdown', first, 50, 'touch', 20);
    press('pointermove', window, 50, 'touch', 32);
    vi.advanceTimersByTime(HOLD_MS);
    expect(lifted(first)).toBe(false);
    expect(menusOf(h)).toEqual([]);
    press('pointerup', window, 50, 'touch', 32);
  });

  it('a press the browser cancels while it waits never lifts the tab', () => {
    const h = strip();
    const [first] = h.tabEls();
    press('pointerdown', first, 50, 'touch');
    press('pointercancel', window, 50, 'touch');
    vi.advanceTimersByTime(HOLD_MS);
    expect(lifted(first)).toBe(false);
    expect(menusOf(h)).toEqual([]);
    press('pointermove', window, 170, 'touch');
    expect(order(h)).toEqual(ORDER);
  });

  it('a mouse drags a tab from its first pixels, with no hold, and never pans the strip', () => {
    const h = strip();
    const [first] = h.tabEls();
    press('pointerdown', first, 50, 'mouse');
    press('pointermove', window, 55, 'mouse');
    expect(lifted(first)).toBe(true);
    press('pointermove', window, 170, 'mouse');
    expect(order(h)).toEqual(MOVED);
    press('pointerup', window, 170, 'mouse');
    expect(h.handlers.onReorder).toHaveBeenCalledWith(MOVED);
    expect(h.offset()).toBe(0);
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

describe('FileTabs create drawing', () => {
  const rowLabels = (menu: HTMLElement) => Array.from(menu.querySelectorAll(':scope > button')).map((row) => row.textContent?.trim());
  it('a part\'s tab offers to create a drawing of it, set apart, ahead of Remove file; no other kind of tab does', () => {
    const onCreateDrawing = vi.fn();
    const h = mount({ onRemove: vi.fn(), onCloseOthers: vi.fn(), onCreateDrawing });
    const part = openMenu(h, h.tabEls()[0]);
    expect(rowLabels(part)).toEqual(['Rename', 'Close', 'Close other tabs', 'Create drawing…', 'Remove file']);
    const row = menuRow(part, 'Create drawing…');
    expect(row.previousElementSibling?.getAttribute('role')).toBe('separator');
    row.click();
    expect(onCreateDrawing).toHaveBeenCalledWith('/ws/bracket.part.js');
    // An assembly cannot be drawn yet, and a plain module is no model.
    expect(rowLabels(openMenu(h, h.tabEls()[1]))).toEqual(['Rename', 'Close', 'Close other tabs', 'Remove file']);
    expect(rowLabels(openMenu(h, h.tabEls()[2]))).toEqual(['Rename', 'Close', 'Close other tabs', 'Remove file']);
  });

  it('is not offered by a host that does not take it on', () => {
    const h = mount({ onRemove: vi.fn(), onCloseOthers: vi.fn() });
    expect(rowLabels(openMenu(h, h.tabEls()[0]))).toEqual(['Rename', 'Close', 'Close other tabs', 'Remove file']);
  });
});

// A finger and a pen have no right button, and Safari on an iPad sends no
// `contextmenu` for a long press: the tab's menu opens for a press held on
// the tab, timed by the strip itself. The same press lifts the tab; what the
// pointer does next says which of the two it was for.
describe('FileTabs held press', () => {
  const ALL = { onRemove: vi.fn(), onCloseOthers: vi.fn() };
  const rowLabels = (menu: HTMLElement) =>
    Array.from(menu.querySelectorAll(':scope > button')).map((row) => row.textContent?.trim());
  const leftOf = (menu: HTMLElement) => parseFloat(menu.style.left);

  /** A contextmenu the way a browser sends one for a finger's or a pen's held press. */
  function nativeMenu(target: EventTarget, pointerType: 'touch' | 'pen', clientX = 50): PointerEvent {
    const event = new PointerEvent('contextmenu', { bubbles: true, cancelable: true, clientX, clientY: 20, pointerId: 3, pointerType });
    target.dispatchEvent(event);
    return event;
  }

  afterEach(endOfTouchTest);

  it.each(['touch', 'pen'] as const)('held by %s for the long press time, a tab shows its menu, not before, and lifts with it', (kind) => {
    const h = strip(ALL);
    const [first] = h.tabEls();
    press('pointerdown', first, 50, kind);
    vi.advanceTimersByTime(longPressMs(kind) - 1);
    expect(menusOf(h)).toEqual([]);
    expect(lifted(first)).toBe(false);
    vi.advanceTimersByTime(1);
    const [menu] = menusOf(h);
    expect(menu).toBeDefined();
    expect(lifted(first)).toBe(true);
    // The rows a right click shows, a finger's size.
    expect(rowLabels(menu)).toEqual(['Rename', 'Close', 'Close other tabs', 'Remove file']);
    expect(menu.getAttribute(MENU_ROWS_ATTR)).toBe('touch');
    // Holding on changes nothing.
    vi.advanceTimersByTime(5000);
    expect(menusOf(h)).toEqual([menu]);
    press('pointerup', window, 50, kind);
  });

  it('hangs the menu from the tab, not from where the finger is on it', () => {
    const open = (tabIndex: number, clientX: number) => {
      const h = strip(ALL);
      press('pointerdown', h.tabEls()[tabIndex], clientX, 'touch');
      vi.advanceTimersByTime(HOLD_MS);
      const [menu] = menusOf(h);
      const at = { left: leftOf(menu), top: parseFloat(menu.style.top) };
      press('pointerup', window, clientX, 'touch');
      endOfTouchTest();
      return at;
    };
    const nearLeftEdge = open(1, 110);
    const nearRightEdge = open(1, 190);
    const firstTab = open(0, 50);
    expect(nearRightEdge).toEqual(nearLeftEdge);
    // One tab along is one tab's width along, and under the strip either way.
    expect(nearLeftEdge.left - firstTab.left).toBe(TAB_WIDTH);
    expect(nearLeftEdge.top).toBe(firstTab.top);
    expect(firstTab.top).toBeGreaterThanOrEqual(40);
  });

  it('a move before the hold is over opens nothing: the strip pans, or the tap slid', () => {
    const h = strip(ALL);
    const second = h.tabEls()[1];
    press('pointerdown', second, 140, 'touch');
    press('pointermove', window, 120, 'touch');
    vi.advanceTimersByTime(HOLD_MS * 2);
    expect(menusOf(h)).toEqual([]);
    expect(lifted(second)).toBe(false);
    expect(h.offset()).toBeGreaterThan(0);
    press('pointerup', window, 120, 'touch');

    // A pen's slop along the strip is 4 px: past it the press is the strip's,
    // though a pen's tap may still slide further than that elsewhere.
    press('pointerdown', second, 140, 'pen');
    press('pointermove', window, 134, 'pen');
    vi.advanceTimersByTime(HOLD_MS * 2);
    expect(menusOf(h)).toEqual([]);
    expect(lifted(second)).toBe(false);
    press('pointerup', window, 134, 'pen');
    expect(h.handlers.onReorder).not.toHaveBeenCalled();
  });

  it('a move after the hold closes the menu and carries the tab to a new place', () => {
    const h = strip(ALL);
    const [first] = h.tabEls();
    press('pointerdown', first, 50, 'touch');
    vi.advanceTimersByTime(HOLD_MS);
    const [menu] = menusOf(h);
    // A fingertip rolling where it rests is not a move.
    press('pointermove', window, 54, 'touch');
    expect(menu.isConnected).toBe(true);
    expect(order(h)).toEqual(ORDER);

    press('pointermove', window, 170, 'touch'); // past the second tab's midpoint
    expect(menu.isConnected).toBe(false);
    expect(menusOf(h)).toEqual([]);
    expect(lifted(first)).toBe(true);
    expect(order(h)).toEqual(MOVED);
    press('pointerup', window, 170, 'touch');
    expect(h.handlers.onReorder).toHaveBeenCalledWith(MOVED);
    expect(lifted(first)).toBe(false);
    // The drop's click opens neither the tab nor a menu.
    first.click();
    expect(h.handlers.onActivate).not.toHaveBeenCalled();
    expect(menusOf(h)).toEqual([]);
  });

  it('a lift without a move keeps the menu, puts the tab back down and reports no reorder', () => {
    const h = strip(ALL);
    const [first, second] = h.tabEls();
    press('pointerdown', first, 50, 'touch');
    vi.advanceTimersByTime(HOLD_MS);
    const [menu] = menusOf(h);
    press('pointerup', window, 50, 'touch');
    expect(lifted(first)).toBe(false);
    expect(order(h)).toEqual(ORDER);
    expect(h.handlers.onReorder).not.toHaveBeenCalled();
    expect(menu.isConnected).toBe(true);

    // The click a browser sends for the lift is not a click on the tab, and
    // closes nothing.
    first.click();
    expect(h.handlers.onActivate).not.toHaveBeenCalled();
    expect(menu.isConnected).toBe(true);
    expect(menusOf(h)).toEqual([menu]);

    // A row of it works.
    menuRow(menu, 'Close').click();
    expect(h.handlers.onClose).toHaveBeenLastCalledWith('/ws/bracket.part.js');
    expect(menu.isConnected).toBe(false);

    // And the next tap on a tab is a tap.
    vi.advanceTimersByTime(1000);
    press('pointerdown', second, 150, 'touch');
    press('pointerup', window, 150, 'touch');
    second.click();
    expect(h.handlers.onActivate).toHaveBeenCalledTimes(1);
    expect(h.handlers.onActivate).toHaveBeenLastCalledWith('/ws/rig.assembly.js');
  });

  it('a tap whose lift is heard only after the hold closes the menu, puts the tab down and opens the tab', () => {
    const h = strip(ALL);
    const second = h.tabEls()[1];
    const downAt = Date.now();
    press('pointerdown', second, 140, 'touch');
    vi.advanceTimersByTime(HOLD_MS + 100);
    expect(menusOf(h)).toHaveLength(1);
    expect(lifted(second)).toBe(true);
    const up = new PointerEvent('pointerup', { bubbles: true, cancelable: true, clientX: 140, clientY: 20, button: 0, buttons: 0, pointerId: 3, pointerType: 'touch', isPrimary: true });
    Object.defineProperty(up, 'timeStamp', { value: downAt + 73 });
    second.dispatchEvent(up);
    expect(menusOf(h)).toEqual([]);
    expect(lifted(second)).toBe(false);
    expect(order(h)).toEqual(ORDER);
    second.click();
    expect(h.handlers.onActivate).toHaveBeenCalledTimes(1);
    expect(h.handlers.onActivate).toHaveBeenLastCalledWith('/ws/rig.assembly.js');
    expect(h.handlers.onReorder).not.toHaveBeenCalled();
  });

  it('a click that comes late for the lift still opens no tab, and the tap after it does', () => {
    const h = strip(ALL);
    const [first] = h.tabEls();
    press('pointerdown', first, 50, 'touch');
    vi.advanceTimersByTime(HOLD_MS);
    const [menu] = menusOf(h);
    press('pointerup', window, 50, 'touch');
    // Past the time the long press itself waits for the click.
    vi.advanceTimersByTime(2000);
    first.click();
    expect(h.handlers.onActivate).not.toHaveBeenCalled();
    expect(menu.isConnected).toBe(true);

    // No click came at all for this one: the tap after it is not the one that pays.
    closePopupMenu();
    press('pointerdown', first, 50, 'touch');
    vi.advanceTimersByTime(HOLD_MS);
    press('pointerup', window, 50, 'touch');
    vi.advanceTimersByTime(2000);
    closePopupMenu();
    press('pointerdown', first, 50, 'touch');
    press('pointerup', window, 50, 'touch');
    first.click();
    expect(h.handlers.onActivate).toHaveBeenCalledTimes(1);
  });

  it('closes on a press outside it, as any menu does', () => {
    const h = strip(ALL);
    const [first] = h.tabEls();
    press('pointerdown', first, 50, 'touch');
    vi.advanceTimersByTime(HOLD_MS);
    const [menu] = menusOf(h);
    press('pointerup', window, 50, 'touch');
    vi.advanceTimersByTime(1000);
    // A press inside it is not one outside.
    press('pointerdown', menuRow(menu, 'Rename'), 60, 'touch', 60);
    expect(menu.isConnected).toBe(true);
    press('pointerup', window, 60, 'touch', 60);
    press('pointerdown', document.body, 400, 'touch', 300);
    expect(menu.isConnected).toBe(false);
    press('pointerup', window, 400, 'touch', 300);
  });

  it('a contextmenu the browser sends for the same press opens no second menu and leaves the first open', () => {
    const h = strip(ALL);
    const [first] = h.tabEls();
    press('pointerdown', first, 50, 'touch');
    vi.advanceTimersByTime(HOLD_MS);
    const [menu] = menusOf(h);

    // During the hold (Chromium on Android).
    const during = nativeMenu(first, 'touch');
    expect(during.defaultPrevented).toBe(true);
    expect(menusOf(h)).toEqual([menu]);
    expect(lifted(first)).toBe(true);

    // And only once the finger has lifted (Windows).
    press('pointerup', window, 50, 'touch');
    vi.advanceTimersByTime(200);
    const atLift = nativeMenu(first, 'touch');
    expect(atLift.defaultPrevented).toBe(true);
    expect(menusOf(h)).toEqual([menu]);
    expect(menu.isConnected).toBe(true);
  });

  it('a contextmenu the browser sends first is the same answer, and the hold adds no second one', () => {
    const h = strip(ALL);
    const second = h.tabEls()[1];
    press('pointerdown', second, 150, 'touch');
    vi.advanceTimersByTime(HOLD_MS / 2);
    const sent = nativeMenu(second, 'touch', 150);
    expect(sent.defaultPrevented).toBe(true);
    const [menu] = menusOf(h);
    expect(menu).toBeDefined();
    expect(lifted(second)).toBe(true);
    expect(menu.getAttribute(MENU_ROWS_ATTR)).toBe('touch');
    // Hung from the tab, as the hold's own menu is: where the same hold puts it.
    const left = leftOf(menu);

    vi.advanceTimersByTime(HOLD_MS * 2);
    expect(menusOf(h)).toEqual([menu]);
    press('pointerup', window, 150, 'touch');
    expect(lifted(second)).toBe(false);
    expect(menu.isConnected).toBe(true);
    second.click();
    expect(h.handlers.onActivate).not.toHaveBeenCalled();
    endOfTouchTest();

    const again = strip(ALL);
    press('pointerdown', again.tabEls()[1], 150, 'touch');
    vi.advanceTimersByTime(HOLD_MS);
    expect(leftOf(menusOf(again)[0])).toBe(left);
    press('pointerup', window, 150, 'touch');
  });

  it('a mouse is as it was: a right click opens the menu at the pointer, and a held button opens nothing', () => {
    const h = strip(ALL);
    const [first] = h.tabEls();
    press('pointerdown', first, 50, 'mouse');
    vi.advanceTimersByTime(HOLD_MS * 3);
    expect(menusOf(h)).toEqual([]);
    expect(lifted(first)).toBe(false);
    press('pointerup', window, 50, 'mouse');

    const menu = openMenu(h, first);
    expect(rowLabels(menu)).toEqual(['Rename', 'Close', 'Close other tabs', 'Remove file']);
    // At the click (40, 20), with the rows a mouse has always had.
    expect(menu.style.left).toBe('40px');
    expect(menu.style.top).toBe('20px');
    expect(menu.getAttribute(MENU_ROWS_ATTR)).toBeNull();
    expect(lifted(first)).toBe(false);
  });

  it('a press in the rename field, or on the close button, opens nothing', () => {
    const h = strip(ALL);
    menuRow(openMenu(h, h.tabEls()[0]), 'Rename').click();
    layoutTrack(h.track);
    const field = h.tabEls()[0].querySelector<HTMLInputElement>('[data-rename-input]')!;
    press('pointerdown', field, 50, 'touch');
    vi.advanceTimersByTime(HOLD_MS * 2);
    expect(menusOf(h)).toEqual([]);
    expect(lifted(h.tabEls()[0])).toBe(false);
    press('pointerup', window, 50, 'touch');
    // The field is still there to type in.
    expect(field.isConnected).toBe(true);

    const second = h.tabEls()[1];
    press('pointerdown', second.querySelector('button[title="Close tab"]')!, 190, 'touch');
    vi.advanceTimersByTime(HOLD_MS * 2);
    expect(menusOf(h)).toEqual([]);
    expect(lifted(second)).toBe(false);
    press('pointerup', window, 190, 'touch');
  });

  it('a tab with no menu to show just lifts, and is carried as any other', () => {
    // The viewer's package files: a fixed tab set, nothing to rename or close.
    const h = strip({ onRename: undefined, onClose: undefined });
    const [first] = h.tabEls();
    press('pointerdown', first, 50, 'touch');
    vi.advanceTimersByTime(HOLD_MS);
    expect(lifted(first)).toBe(true);
    expect(menusOf(h)).toEqual([]);
    press('pointermove', window, 170, 'touch');
    press('pointerup', window, 170, 'touch');
    expect(h.handlers.onReorder).toHaveBeenCalledWith(MOVED);
  });

  it('opens the menu where tabs do not reorder too, and lifts nothing there', () => {
    const h = strip({ ...ALL, onReorder: undefined });
    const [first, second] = h.tabEls();
    press('pointerdown', first, 50, 'touch');
    vi.advanceTimersByTime(HOLD_MS);
    const [menu] = menusOf(h);
    expect(rowLabels(menu)).toEqual(['Rename', 'Close', 'Close other tabs', 'Remove file']);
    expect(lifted(first)).toBe(false);
    // Nothing to carry: the finger sliding to a row moves no tab and leaves the menu.
    press('pointermove', window, 170, 'touch');
    expect(menu.isConnected).toBe(true);
    expect(h.tabEls().map((el) => el.title)).toEqual(TABS.map((tab) => tab.relPath));
    press('pointerup', window, 170, 'touch');
    closePopupMenu();
    vi.advanceTimersByTime(1000);

    // A pen that has begun to pan the strip is not holding a tab, though its
    // tap slop is wider than the strip's.
    press('pointerdown', second, 140, 'pen');
    press('pointermove', window, 134, 'pen');
    expect(h.offset()).toBeGreaterThan(0);
    vi.advanceTimersByTime(HOLD_MS * 2);
    expect(menusOf(h)).toEqual([]);
    press('pointerup', window, 134, 'pen');
  });

  it('leaves no button for the menu in the strip', () => {
    const h = mount({ ...ALL, onAdd: vi.fn() });
    const names = Array.from(h.container.querySelectorAll('button')).map((button) => button.getAttribute('aria-label'));
    expect(names).toEqual([
      'Close bracket.part.js', 'Close rig.assembly.js', 'Close init.js',
      'Scroll tabs left', 'Scroll tabs right',
      'Open a file',
    ]);
  });
});

describe('FileTabs close button', () => {
  const closeOf = (tab: HTMLElement) => tab.querySelector<HTMLButtonElement>('button[title="Close tab"]')!;

  it('always shows on the active tab, and on the others under the pointer or wherever it cannot hover', () => {
    const h = mount();
    const [active, other] = h.tabEls().map(closeOf);
    expect(active.classList.contains('opacity-0')).toBe(false);
    expect(active.classList.contains('opacity-70')).toBe(true);
    // `group-hover:opacity-100` is what styles.css shows outright where
    // nothing hovers, unless the button names a coarse-pointer opacity itself.
    for (const cls of ['opacity-0', 'group-hover:opacity-100']) {
      expect(other.classList.contains(cls), cls).toBe(true);
    }
    for (const close of [active, other]) {
      expect(close.className).not.toContain('pointer-coarse:opacity-');
    }
    expect(other.getAttribute('aria-label')).toBe('Close rig.assembly.js');
  });

  it('is a 24px target that takes no more room in the tab than the 16px one did', () => {
    const h = mount();
    for (const close of h.tabEls().map(closeOf)) {
      // 12px glyph + 6px padding a side; the margins give the extra 8px back.
      for (const cls of ['p-1.5', '[&>svg]:size-3', '-my-1', '-mr-1']) {
        expect(close.classList.contains(cls), cls).toBe(true);
      }
      expect(close.classList.contains('ml-1')).toBe(false);
    }
  });

  it('closes its tab without activating it', () => {
    const h = mount();
    closeOf(h.tabEls()[1]).click();
    expect(h.handlers.onClose).toHaveBeenCalledWith('/ws/rig.assembly.js');
    expect(h.handlers.onActivate).not.toHaveBeenCalled();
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
