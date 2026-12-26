// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SelectionGroup } from '../src/api';
import { ConnectorPickMenu } from '../src/interactive/assembly-mate/connector-pick-menu';
import { SelectionContextMenu } from '../src/interactive/selection-menu';
import { showDropupMenu, closeDropupMenu } from '../src/ui/dropup-menu';
import { MENU_LIST_TOUCH_CLASS, MENU_ROW_CLASS, MENU_ROW_TOUCH_CLASS, MENU_ROWS_ATTR } from '../src/ui/menu-styles';
import { closePopupMenu, showPopupMenu, type PopupMenuItem } from '../src/ui/popup-menu';
import { menuRowsAreTouch, openerAt, openerOf, placeTouchMenu, settleTouchMenu, sizeMenuRows } from '../src/ui/touch-menu';
import type { SelectedEntity } from '../src/viewer';
import { FakeSelectionServer } from './fixtures/fake-selection-server';
import {
  boxOf, distanceTo, insideWindow, installMenuLayout, KEEP_OUT, MENU_PADDING, pointer, ROW_HEIGHT, use,
} from './fixtures/menu-layout';

// A menu a finger or a pen opens: rows it can hit, and a place that is not
// under the hand that is still on the glass. A mouse's menu is the one it
// always had — every "mouse" assertion below is a position or a class that
// must not move by a pixel.

let restoreLayout: () => void;

beforeAll(() => {
  restoreLayout = installMenuLayout();
});

afterAll(() => {
  restoreLayout();
});

afterEach(() => {
  closePopupMenu();
  closeDropupMenu();
  use('mouse');
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('data-density');
});

/** The page at `density`, as ui/density.ts marks it; compact is also what no mark at all means. */
function atDensity(density: 'compact' | 'comfortable'): void {
  document.documentElement.setAttribute('data-density', density);
}

/** A bare menu of `rows` rows at (`left`, `top`). */
function menuAt(left: number, top: number, rows = 4): HTMLElement {
  const menu = document.createElement('div');
  menu.setAttribute('role', 'menu');
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  for (let i = 0; i < rows; i++) {
    menu.appendChild(document.createElement('button'));
  }
  document.body.appendChild(menu);
  return menu;
}

const stamp = (menu: HTMLElement) => menu.getAttribute(MENU_ROWS_ATTR);

describe('row heights — one rule, keyed on the stamp of the menu', () => {
  it('names the stamp in the classes that size a row, 44 px and 40 px', () => {
    expect(MENU_ROWS_ATTR).toBe('data-menu-rows');
    expect(MENU_ROW_TOUCH_CLASS.split(' ')).toEqual([
      'in-data-[menu-rows=touch]:min-h-11', 'in-data-[menu-rows=compact]:min-h-10',
      // The comfortable density by itself, for rows nobody stamps; not inside a menu that dropped to 40 px.
      'comfortable:[&:not([data-menu-rows=compact]_*)]:min-h-11',
    ]);
    // A daisyUI list's rows, sized from the menu's root.
    expect(MENU_LIST_TOUCH_CLASS.split(' ')).toEqual([
      '[&[data-menu-rows=touch]_li>button]:min-h-11', '[&[data-menu-rows=touch]_li>button]:content-center',
      '[&[data-menu-rows=compact]_li>button]:min-h-10', '[&[data-menu-rows=compact]_li>button]:content-center',
    ]);
  });

  it('gives every shared row the rule, and no height of its own', () => {
    const classes = MENU_ROW_CLASS.split(' ');
    for (const name of MENU_ROW_TOUCH_CLASS.split(' ')) {
      expect(classes).toContain(name);
    }
    // Unstamped — a mouse's menu — nothing in the row's classes sets a height.
    expect(classes.filter((c) => /^(min-)?h-/.test(c))).toEqual([]);
  });

  it.each(['touch', 'pen'] as const)('stamps a menu a %s opens', (kind) => {
    const menu = menuAt(10, 10);
    sizeMenuRows(menu, kind);
    expect(stamp(menu)).toBe('touch');
    for (const name of MENU_LIST_TOUCH_CLASS.split(' ')) {
      expect(menu.classList.contains(name)).toBe(true);
    }
  });

  it('leaves a mouse\'s menu unstamped, and takes the stamp off a kept menu a mouse opens next', () => {
    const menu = menuAt(10, 10);
    const classes = menu.className;
    sizeMenuRows(menu, 'mouse');
    expect(stamp(menu)).toBeNull();
    expect(menu.className).toBe(classes);
    sizeMenuRows(menu, 'touch');
    sizeMenuRows(menu, 'mouse');
    expect(stamp(menu)).toBeNull();
  });

  it('follows the density: comfortable, a mouse\'s menu has the tall rows too', () => {
    atDensity('comfortable');
    expect(menuRowsAreTouch('mouse')).toBe(true);
    for (const kind of ['mouse', 'touch', 'pen'] as const) {
      const menu = menuAt(10, 10);
      sizeMenuRows(menu, kind);
      expect(stamp(menu), kind).toBe('touch');
      for (const name of MENU_LIST_TOUCH_CLASS.split(' ')) {
        expect(menu.classList.contains(name)).toBe(true);
      }
    }
    // The menus that go through the shared openers follow it without being told.
    const anchor = document.createElement('button');
    document.body.appendChild(anchor);
    expect(stamp(showDropupMenu(document.body, anchor, { items: [{ label: 'mm', onSelect: () => {} }] }))).toBe('touch');
  });

  it('keeps the tall rows for a finger or a pen under the compact density, and a mouse\'s menu as it was', () => {
    // Compact said outright on a device with a touch screen: the menu a finger opens is still a finger's.
    atDensity('compact');
    expect(menuRowsAreTouch('touch')).toBe(true);
    expect(menuRowsAreTouch('pen')).toBe(true);
    expect(menuRowsAreTouch('mouse')).toBe(false);
    const touched = menuAt(10, 10);
    sizeMenuRows(touched, 'touch');
    expect(stamp(touched)).toBe('touch');
    const moused = menuAt(10, 10);
    const before = moused.outerHTML;
    settleTouchMenu(moused, { kind: 'mouse', contact: { clientX: 300, clientY: 200 } });
    expect(moused.outerHTML).toBe(before);
    // A menu that is kept and shown again follows the density of each opening.
    atDensity('comfortable');
    sizeMenuRows(moused, 'mouse');
    expect(stamp(moused)).toBe('touch');
    atDensity('compact');
    sizeMenuRows(moused, 'mouse');
    expect(stamp(moused)).toBeNull();
  });

  it('drops a mouse\'s menu to 40 px rows under the comfortable density too, without moving it', () => {
    atDensity('comfortable');
    // 17 rows: 758 px at 44, 690 px at 40, in a window 768 px tall.
    const menu = menuAt(10, 10, 17);
    settleTouchMenu(menu, { kind: 'mouse' });
    expect(stamp(menu)).toBe('compact');
    // Where its owner put it: a mouse's menu is never placed from here.
    expect(menu.style.left).toBe('10px');
    expect(menu.style.top).toBe('10px');
    const short = menuAt(10, 10, 6);
    expect(placeTouchMenu(short, { kind: 'mouse' })).toBe(false);
    settleTouchMenu(short, { kind: 'mouse' });
    expect(stamp(short)).toBe('touch');
  });

  it('drops to 40 px rows when the menu is taller than the window at 44', () => {
    // 17 rows: 758 px at 44, 690 px at 40, in a window 768 px tall.
    const menu = menuAt(10, 10, 17);
    settleTouchMenu(menu, { kind: 'touch' });
    expect(stamp(menu)).toBe('compact');
    expect(insideWindow(boxOf(menu))).toBe(true);
    // A menu with room keeps 44.
    const short = menuAt(10, 10, 6);
    settleTouchMenu(short, { kind: 'touch' });
    expect(stamp(short)).toBe('touch');
  });
});

describe('placement — clear of the contact point, inside the window', () => {
  it('does nothing at all for a mouse', () => {
    const menu = menuAt(300, 200);
    const before = menu.outerHTML;
    expect(placeTouchMenu(menu, { kind: 'mouse', contact: { clientX: 300, clientY: 200 } })).toBe(false);
    settleTouchMenu(menu, { kind: 'mouse', contact: { clientX: 300, clientY: 200 } });
    expect(menu.outerHTML).toBe(before);
  });

  it('opens above a finger that has room above it: the hand is below', () => {
    const menu = menuAt(500, 400);
    settleTouchMenu(menu, { kind: 'touch', contact: { clientX: 500, clientY: 400 } });
    const box = boxOf(menu);
    expect(box.bottom).toBeLessThanOrEqual(400 - KEEP_OUT.touch);
    // Centred on the finger, so neither half is under the hand.
    expect(box.left + box.width / 2).toBe(500);
    expect(box.height).toBe(MENU_PADDING + 4 * ROW_HEIGHT.touch);
  });

  it('opens beside a finger near the top edge, on the side with more room', () => {
    const menu = menuAt(120, 60);
    settleTouchMenu(menu, { kind: 'touch', contact: { clientX: 120, clientY: 60 } });
    const box = boxOf(menu);
    expect(box.left).toBeGreaterThanOrEqual(120 + KEEP_OUT.touch);
    expect(box.top).toBeGreaterThanOrEqual(8);
    expect(box.top).toBeLessThan(60);
  });

  it.each(['touch', 'pen'] as const)('never covers the contact point of a %s, and stays whole inside the window, wherever it opens', (kind) => {
    for (let x = 0; x <= window.innerWidth; x += 64) {
      for (let y = 0; y <= window.innerHeight; y += 48) {
        for (const rows of [1, 4, 10]) {
          const menu = menuAt(x, y, rows);
          settleTouchMenu(menu, { kind, contact: { clientX: x, clientY: y } });
          const box = boxOf(menu);
          const where = `${rows} rows at ${x},${y}`;
          expect(distanceTo(box, x, y), where).toBeGreaterThanOrEqual(KEEP_OUT[kind]);
          expect(insideWindow(box), where).toBe(true);
          menu.remove();
        }
      }
    }
  });

  it('keeps clear of a second contact too: the palm, another finger', () => {
    // A finger is down above the long press, where the menu would have gone.
    window.dispatchEvent(pointer('pointerdown', 'touch', 500, 300, { pointerId: 1 }));
    const menu = menuAt(500, 400);
    settleTouchMenu(menu, { kind: 'touch', contact: { clientX: 500, clientY: 400 } });
    const box = boxOf(menu);
    expect(distanceTo(box, 500, 300)).toBeGreaterThanOrEqual(KEEP_OUT.touch);
    expect(distanceTo(box, 500, 400)).toBeGreaterThanOrEqual(KEEP_OUT.touch);
    window.dispatchEvent(pointer('pointerup', 'touch', 500, 300, { pointerId: 1 }));
  });

  it('leaves a menu hung from a button where it hangs, pulled inside the window if it runs out of it', () => {
    const hung = menuAt(40, 100);
    settleTouchMenu(hung, { kind: 'touch' });
    expect(boxOf(hung)).toMatchObject({ left: 40, top: 100 });

    const low = menuAt(40, 700);
    settleTouchMenu(low, { kind: 'touch' });
    const box = boxOf(low);
    expect(box.left).toBe(40);
    expect(box.bottom).toBe(window.innerHeight - 8);
  });

  it('moves the menu by the distance it is off, whatever it is positioned in', () => {
    // A host that is not at the window's corner: `left` is 40 px for a menu drawn at 240.
    const menu = menuAt(40, 30);
    menu.getBoundingClientRect = () => ({
      left: 240, top: 730, right: 420, bottom: 730 + 186, width: 180, height: 186, x: 240, y: 730, toJSON: () => ({}),
    }) as DOMRect;
    placeTouchMenu(menu, { kind: 'touch' });
    // 156 px too low: up by that much, sideways by nothing.
    expect(menu.style.left).toBe('40px');
    expect(menu.style.top).toBe(`${30 - (730 + 186 - (window.innerHeight - 8))}px`);
  });

  it('reads who opened a menu from the event that did', () => {
    use('touch');
    // A browser that names the pointer on `contextmenu` is believed over the last pointer seen.
    const rightClick = new PointerEvent('contextmenu', { pointerType: 'mouse', clientX: 5, clientY: 6 });
    expect(openerAt(rightClick)).toEqual({ kind: 'mouse', contact: { clientX: 5, clientY: 6 } });
    // One that does not: the pointer before it.
    expect(openerAt(new MouseEvent('contextmenu', { clientX: 5, clientY: 6 })).kind).toBe('touch');
    expect(openerAt({ clientX: 1, clientY: 2, pointerType: 'pen' })).toEqual({ kind: 'pen', contact: { clientX: 1, clientY: 2 } });
    // A button's click: no contact point, the menu hangs from the button.
    expect(openerOf(new PointerEvent('click', { pointerType: 'pen' }))).toEqual({ kind: 'pen' });
    use('mouse');
    expect(openerOf(null)).toEqual({ kind: 'mouse' });
  });
});

const ITEMS: PopupMenuItem[] = [
  { icon: '', label: 'Rename' },
  { icon: '', label: 'Close others', submenu: [{ icon: '', label: 'To the right' }] },
  { icon: '', label: 'Remove file', separated: true },
];

function host(): HTMLElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  return el;
}

describe('the shared popup menu', () => {
  it('opens a mouse\'s right click at the cursor, rows unstamped', () => {
    use('mouse');
    const menu = showPopupMenu(host(), new MouseEvent('contextmenu', { clientX: 300, clientY: 200 }), ITEMS);
    expect(menu.style.left).toBe('300px');
    expect(menu.style.top).toBe('200px');
    expect(stamp(menu)).toBeNull();
  });

  it('opens a mouse\'s button menu at the point given, and still pulls it off the bottom edge', () => {
    use('mouse');
    const menu = showPopupMenu(host(), { clientX: 40, clientY: 100 }, ITEMS);
    expect(menu.style.left).toBe('40px');
    expect(menu.style.top).toBe('100px');
    const low = showPopupMenu(host(), { clientX: 40, clientY: 750 }, ITEMS);
    const height = MENU_PADDING + 3 * ROW_HEIGHT.mouse;
    expect(low.style.top).toBe(`${window.innerHeight - 8 - height}px`);
    expect(stamp(low)).toBeNull();
  });

  it.each(['touch', 'pen'] as const)('opens a %s\'s contextmenu clear of the contact point, with tall rows', (kind) => {
    use(kind);
    const menu = showPopupMenu(host(), new PointerEvent('contextmenu', { pointerType: kind, clientX: 300, clientY: 200 }), ITEMS);
    expect(stamp(menu)).toBe('touch');
    const box = boxOf(menu);
    expect(box.height).toBe(MENU_PADDING + 3 * ROW_HEIGHT.touch);
    expect(distanceTo(box, 300, 200)).toBeGreaterThanOrEqual(KEEP_OUT[kind]);
    expect(insideWindow(box)).toBe(true);
  });

  it('takes a long press for a contact point as it takes a contextmenu', () => {
    use('mouse');
    const menu = showPopupMenu(host(), { clientX: 300, clientY: 200, pointerType: 'touch' }, ITEMS);
    expect(stamp(menu)).toBe('touch');
    expect(distanceTo(boxOf(menu), 300, 200)).toBeGreaterThanOrEqual(KEEP_OUT.touch);
  });

  it('leaves a finger\'s button menu under its button, with tall rows', () => {
    use('touch');
    const menu = showPopupMenu(host(), { clientX: 40, clientY: 100 }, ITEMS);
    expect(stamp(menu)).toBe('touch');
    expect(boxOf(menu)).toMatchObject({ left: 40, top: 100 });
    // A dropup measures the taller rows it was given.
    const up = showPopupMenu(host(), { clientX: 40, clientY: 600 }, ITEMS, { placement: 'above' });
    expect(boxOf(up).bottom).toBe(600);
  });

  it('sizes a submenu\'s rows with its menu', () => {
    use('touch');
    const menu = showPopupMenu(host(), { clientX: 40, clientY: 100 }, ITEMS);
    menu.querySelector<HTMLElement>('[aria-haspopup="menu"]')!.click();
    const submenu = menu.querySelector<HTMLElement>('[role="menu"]')!;
    // Mounted inside the stamped menu, whose stamp its rows read.
    expect(submenu.closest(`[${MENU_ROWS_ATTR}="touch"]`)).toBe(menu);
    expect(submenu.querySelector('button')!.className).toContain('in-data-[menu-rows=touch]:min-h-11');
  });

  it('goes back to a mouse\'s menu when a mouse opens the next one', () => {
    use('touch');
    showPopupMenu(host(), { clientX: 40, clientY: 100 }, ITEMS);
    use('mouse');
    const menu = showPopupMenu(host(), new MouseEvent('contextmenu', { clientX: 300, clientY: 200 }), ITEMS);
    expect(stamp(menu)).toBeNull();
    expect(menu.style.left).toBe('300px');
    expect(menu.style.top).toBe('200px');
  });
});

describe('the status row\'s dropup menu', () => {
  it('stamps its rows for a finger and not for a mouse', () => {
    const anchor = document.createElement('button');
    const container = host();
    container.appendChild(anchor);
    use('touch');
    expect(stamp(showDropupMenu(container, anchor, { items: [{ label: 'mm', onSelect: () => {} }] }))).toBe('touch');
    use('mouse');
    expect(stamp(showDropupMenu(container, anchor, { items: [{ label: 'mm', onSelect: () => {} }] }))).toBeNull();
  });
});

const edge = (index: number): SelectedEntity => ({ shapeId: 'block', sub: { type: 'edge', index } });
const GROUPS: SelectionGroup[] = [
  { kind: 'tangent', label: 'Tangent Edges', members: [edge(1), edge(2)] },
  { kind: 'loop', label: 'Outer Loop', members: [edge(1), edge(2), edge(3), edge(4)] },
] as SelectionGroup[];

describe('the viewport\'s selection menu', () => {
  let server: FakeSelectionServer;

  beforeEach(() => {
    vi.useFakeTimers();
    server = new FakeSelectionServer().install();
    server.groups = GROUPS;
  });

  function mount() {
    const container = host();
    const onSelectGroup = vi.fn();
    const onPreview = vi.fn();
    const menu = new SelectionContextMenu(container, 'touch-test-selection-menu', {
      kinds: ['tangent', 'loop'], onSelectGroup, onPreview,
    });
    const el = container.querySelector<HTMLElement>('#touch-test-selection-menu')!;
    el.setAttribute('data-test-menu', '');
    const open = async (x: number, y: number) => {
      const opening = menu.open(edge(1), x, y);
      await vi.advanceTimersByTimeAsync(0);
      await opening;
    };
    const items = () => [...el.querySelectorAll<HTMLButtonElement>('button')];
    return { container, menu, el, onSelectGroup, onPreview, open, items };
  }

  it('opens at the cursor for a mouse, before and after its rows arrive', async () => {
    use('mouse');
    const h = mount();
    const opening = h.menu.open(edge(1), 200, 150);
    expect(h.el.style.left).toBe('200px');
    expect(h.el.style.top).toBe('150px');
    await vi.advanceTimersByTimeAsync(0);
    await opening;
    expect(h.items().map((b) => b.textContent)).toEqual(['Tangent Edges (2)', 'Outer Loop (4)']);
    expect(h.el.style.left).toBe('200px');
    expect(h.el.style.top).toBe('150px');
    expect(stamp(h.el)).toBeNull();
  });

  it('opens clear of a held finger, at the size of its loading row and again at its full size', async () => {
    const h = mount();
    // The finger is down, and stays down: the viewer's long press opens the menu under it.
    window.dispatchEvent(pointer('pointerdown', 'touch', 400, 300));
    const opening = h.menu.open(edge(1), 400, 300);
    expect(stamp(h.el)).toBe('touch');
    expect(distanceTo(boxOf(h.el), 400, 300)).toBeGreaterThanOrEqual(KEEP_OUT.touch);
    await vi.advanceTimersByTimeAsync(0);
    await opening;
    const box = boxOf(h.el);
    expect(box.height).toBe(MENU_PADDING + 2 * ROW_HEIGHT.touch);
    expect(distanceTo(box, 400, 300)).toBeGreaterThanOrEqual(KEEP_OUT.touch);
    expect(insideWindow(box)).toBe(true);
    // Above the finger, not under the hand.
    expect(box.bottom).toBeLessThan(300);
    for (const item of h.items()) {
      expect(item.className).toContain('in-data-[menu-rows=touch]:min-h-11');
    }
    window.dispatchEvent(pointer('pointerup', 'touch', 400, 300));
  });

  it('is a mouse\'s menu again when a mouse opens it after a finger did', async () => {
    const h = mount();
    use('touch');
    await h.open(400, 300);
    h.menu.hide();
    use('mouse');
    await h.open(200, 150);
    expect(stamp(h.el)).toBeNull();
    expect(h.el.style.left).toBe('200px');
    expect(h.el.style.top).toBe('150px');
  });

  it('survives the lift of the long press that opened it, and closes at the next press outside', async () => {
    const h = mount();
    const canvas = document.createElement('canvas');
    h.container.appendChild(canvas);
    canvas.dispatchEvent(pointer('pointerdown', 'touch', 400, 300));
    await h.open(400, 300);
    // The lift, and the click some browsers send for it.
    canvas.dispatchEvent(pointer('pointerup', 'touch', 400, 300));
    canvas.dispatchEvent(new PointerEvent('click', { bubbles: true, pointerType: 'touch', pointerId: 1 }));
    canvas.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(h.menu.isOpen).toBe(true);
    // A press inside is not a press outside.
    h.items()[0].dispatchEvent(pointer('pointerdown', 'touch', 410, 200));
    expect(h.menu.isOpen).toBe(true);
    // A press on the canvas is — even one a gizmo claims before it bubbles.
    canvas.addEventListener('pointerdown', (e) => e.stopImmediatePropagation());
    canvas.dispatchEvent(pointer('pointerdown', 'touch', 600, 500));
    expect(h.menu.isOpen).toBe(false);
  });

  it.each(['pen'] as const)('closes at a %s\'s press outside too', async (kind) => {
    const h = mount();
    use(kind);
    await h.open(400, 300);
    document.body.dispatchEvent(pointer('pointerdown', kind, 600, 500));
    expect(h.menu.isOpen).toBe(false);
  });

  it('closes a mouse\'s menu on the click outside, as before, and not on the press', async () => {
    use('mouse');
    const h = mount();
    await h.open(200, 150);
    document.body.dispatchEvent(pointer('pointerdown', 'mouse', 600, 500));
    expect(h.menu.isOpen).toBe(true);
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(h.menu.isOpen).toBe(false);
  });

  it('previews an item while a finger is pressed on it, and selects on the lift', async () => {
    const h = mount();
    use('touch');
    await h.open(400, 300);
    h.onPreview.mockClear();
    const [tangent] = h.items();
    tangent.dispatchEvent(pointer('pointerdown', 'touch', 410, 200));
    expect(h.onPreview).toHaveBeenLastCalledWith(GROUPS[0].members);
    // Sliding off the item, or lifting: the preview goes.
    tangent.dispatchEvent(pointer('pointerleave', 'touch', 410, 400, { bubbles: false }));
    expect(h.onPreview).toHaveBeenLastCalledWith(null);
    expect(h.onSelectGroup).not.toHaveBeenCalled();
    // A plain tap ends in the click that selects.
    tangent.dispatchEvent(pointer('pointerdown', 'touch', 410, 200));
    tangent.dispatchEvent(pointer('pointerup', 'touch', 410, 200));
    tangent.click();
    expect(h.onSelectGroup).toHaveBeenCalledWith('tangent', edge(1), GROUPS[0].members);
    expect(h.menu.isOpen).toBe(false);
  });

  it('drops the preview of a press the browser cancels', async () => {
    const h = mount();
    use('pen');
    await h.open(400, 300);
    const [tangent] = h.items();
    tangent.dispatchEvent(pointer('pointerdown', 'pen', 410, 200));
    expect(h.onPreview).toHaveBeenLastCalledWith(GROUPS[0].members);
    tangent.dispatchEvent(pointer('pointercancel', 'pen', 410, 200));
    expect(h.onPreview).toHaveBeenLastCalledWith(null);
  });

  it('previews for a mouse on hover only: its press and its leaving pointer add nothing', async () => {
    use('mouse');
    const h = mount();
    await h.open(200, 150);
    h.onPreview.mockClear();
    const [tangent] = h.items();
    tangent.dispatchEvent(pointer('pointerdown', 'mouse', 210, 160));
    tangent.dispatchEvent(pointer('pointerleave', 'mouse', 210, 400, { bubbles: false }));
    expect(h.onPreview).not.toHaveBeenCalled();
    tangent.dispatchEvent(new MouseEvent('mouseenter'));
    expect(h.onPreview).toHaveBeenCalledTimes(1);
    expect(h.onPreview).toHaveBeenLastCalledWith(GROUPS[0].members);
  });

  // What a held press is answered by: asked straight after a pick mode was
  // handed the request, whether one of these menus opened for it.
  it('knows whether any of them is open: from the moment one opens, before its rows arrive', async () => {
    use('touch');
    const h = mount();
    const other = new SelectionContextMenu(h.container, 'touch-test-other-menu', {
      kinds: ['tangent'], onSelectGroup: vi.fn(), onPreview: vi.fn(),
    });
    expect(SelectionContextMenu.anyOpen()).toBe(false);
    const opening = h.menu.open(edge(1), 400, 300);
    expect(SelectionContextMenu.anyOpen()).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    await opening;
    expect(SelectionContextMenu.anyOpen()).toBe(true);
    // Another mode's menu open beside it, then the first one closed.
    void other.open(edge(2), 100, 100);
    h.menu.hide();
    expect(SelectionContextMenu.anyOpen()).toBe(true);
    other.hide();
    expect(SelectionContextMenu.anyOpen()).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
  });

  it('hands out what closes the menu that is open, and closes no later one', async () => {
    use('touch');
    const h = mount();
    expect(SelectionContextMenu.closerOfOpen()).toBe(false);
    void h.menu.open(edge(1), 400, 300);
    const close = SelectionContextMenu.closerOfOpen() as () => void;
    close();
    expect(h.menu.isOpen).toBe(false);
    // The rows that were on their way open nothing.
    await vi.advanceTimersByTimeAsync(0);
    expect(h.menu.isOpen).toBe(false);
    await h.open(400, 300);
    close();
    expect(h.menu.isOpen).toBe(true);
  });

  it('is not open once it closed itself: a pick with nothing to offer, Escape, a press outside, a choice', async () => {
    use('touch');
    const h = mount();
    server.groups = [];
    await h.open(400, 300);
    expect(SelectionContextMenu.anyOpen()).toBe(false);

    server.groups = GROUPS;
    await h.open(400, 300);
    expect(SelectionContextMenu.anyOpen()).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(SelectionContextMenu.anyOpen()).toBe(false);

    await h.open(400, 300);
    document.body.dispatchEvent(pointer('pointerdown', 'touch', 20, 20));
    expect(SelectionContextMenu.anyOpen()).toBe(false);

    await h.open(400, 300);
    h.items()[0].click();
    expect(SelectionContextMenu.anyOpen()).toBe(false);
  });

  it('a menu that left the page while open, or was hidden by other hands, does not count', async () => {
    use('touch');
    const h = mount();
    await h.open(400, 300);
    h.el.classList.add('hidden');
    expect(SelectionContextMenu.anyOpen()).toBe(false);

    await h.open(400, 300);
    expect(SelectionContextMenu.anyOpen()).toBe(true);
    h.container.remove();
    expect(SelectionContextMenu.anyOpen()).toBe(false);
  });
});

describe('the "which connector?" menu', () => {
  function mount() {
    const container = host();
    // The canvas's container fills the window.
    container.getBoundingClientRect = () => ({
      left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight,
      width: window.innerWidth, height: window.innerHeight, x: 0, y: 0, toJSON: () => ({}),
    }) as DOMRect;
    const menu = new ConnectorPickMenu(container);
    const hovered = vi.fn();
    const picked = vi.fn();
    const left = vi.fn();
    const show = (x: number, y: number) => {
      menu.show(x, y, [
        { label: 'bolt', onHover: () => hovered('bolt'), onPick: () => picked('bolt') },
        { label: 'hinge', onHover: () => hovered('hinge'), onPick: () => picked('hinge') },
      ], left);
      return container.querySelector<HTMLElement>('[data-role="connector-pick-menu"]')!;
    };
    return { container, menu, show, hovered, picked, left };
  }

  it('opens 6 px from a mouse\'s click, rows unstamped', () => {
    use('mouse');
    const h = mount();
    const el = h.show(300, 200);
    expect(el.style.left).toBe('306px');
    expect(el.style.top).toBe('206px');
    expect(stamp(el)).toBeNull();
    h.menu.close();
  });

  it.each(['touch', 'pen'] as const)('opens clear of a %s\'s tap, with tall rows', (kind) => {
    use(kind);
    const h = mount();
    const el = h.show(300, 200);
    expect(stamp(el)).toBe('touch');
    const box = boxOf(el);
    expect(distanceTo(box, 300, 200)).toBeGreaterThanOrEqual(KEEP_OUT[kind]);
    expect(insideWindow(box)).toBe(true);
    expect(el.querySelector('button')!.className).toContain('in-data-[menu-rows=touch]:min-h-11');
    h.menu.close();
  });

  it('highlights a row\'s gizmo while a finger is pressed on it, and picks on the lift', () => {
    use('touch');
    const h = mount();
    const el = h.show(300, 200);
    const hinge = el.querySelector<HTMLButtonElement>('[data-index="1"]')!;
    hinge.dispatchEvent(pointer('pointerdown', 'touch', 310, 120));
    expect(h.hovered).toHaveBeenLastCalledWith('hinge');
    hinge.dispatchEvent(pointer('pointerleave', 'touch', 310, 400, { bubbles: false }));
    expect(h.left).toHaveBeenCalledTimes(1);
    hinge.click();
    expect(h.picked).toHaveBeenCalledWith('hinge');
    expect(h.menu.isOpen).toBe(false);
  });

  it('highlights for a mouse on hover only', () => {
    use('mouse');
    const h = mount();
    const el = h.show(300, 200);
    const hinge = el.querySelector<HTMLButtonElement>('[data-index="1"]')!;
    hinge.dispatchEvent(pointer('pointerdown', 'mouse', 310, 220));
    hinge.dispatchEvent(pointer('pointerleave', 'mouse', 310, 400, { bubbles: false }));
    expect(h.hovered).not.toHaveBeenCalled();
    expect(h.left).not.toHaveBeenCalled();
    hinge.dispatchEvent(new MouseEvent('mouseenter'));
    expect(h.hovered).toHaveBeenCalledWith('hinge');
    h.menu.close();
  });
});
