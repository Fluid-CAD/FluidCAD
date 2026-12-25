import type { PointerKind } from '../../src/input/pointer-kind';

/**
 * A layout for menus, which jsdom has none of: a menu is where its `left`
 * and `top` put it (its host sits at the window's corner), 180 px wide, and
 * as tall as its rows — 28 px each as a mouse has them, 44 or 40 px once the
 * menu is stamped for a finger (`data-menu-rows`, see menu-styles.ts) — plus
 * 10 px of padding. Enough to tell where a menu ended up, and whether the
 * placement read the row height it was given.
 */
export const MENU_WIDTH = 180;
export const MENU_PADDING = 10;
export const ROW_HEIGHT = { mouse: 28, touch: 44, compact: 40 } as const;

export type MenuBox = { left: number; top: number; right: number; bottom: number; width: number; height: number };

function isMenu(el: HTMLElement): boolean {
  return el.getAttribute('role') === 'menu'
    || el.hasAttribute('data-test-menu')
    // A panel's row menu: a positioned box around a daisyUI list, or around a package row's note.
    || el.querySelector(':scope > ul.menu, :scope > [data-ref="package-row-note"]') !== null;
}

export function menuHeight(el: HTMLElement): number {
  const stamp = el.getAttribute('data-menu-rows');
  const row = stamp === 'touch' ? ROW_HEIGHT.touch : stamp === 'compact' ? ROW_HEIGHT.compact : ROW_HEIGHT.mouse;
  return MENU_PADDING + Math.max(1, el.querySelectorAll('button').length) * row;
}

/** Where the layout has `el`, client px. */
export function boxOf(el: HTMLElement): MenuBox {
  const left = parseFloat(el.style.left) || 0;
  const top = parseFloat(el.style.top) || 0;
  const height = menuHeight(el);
  return { left, top, right: left + MENU_WIDTH, bottom: top + height, width: MENU_WIDTH, height };
}

/**
 * Give every menu the layout above; returns the undo. On `Element.prototype`,
 * where the method lives: the files of a run share one window, and a copy
 * left on `HTMLElement.prototype` would hide the method from a later file
 * that stands in for it on `Element.prototype`.
 */
export function installMenuLayout(): () => void {
  const original = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function (this: Element): DOMRect {
    if (!(this instanceof HTMLElement) || !isMenu(this)) {
      return original.call(this);
    }
    const box = boxOf(this);
    return { ...box, x: box.left, y: box.top, toJSON: () => ({}) } as DOMRect;
  };
  return () => {
    Element.prototype.getBoundingClientRect = original;
  };
}

/** How far (`x`, `y`) is from `box`; 0 when it is on it. */
export function distanceTo(box: MenuBox, x: number, y: number): number {
  const dx = Math.max(box.left - x, 0, x - box.right);
  const dy = Math.max(box.top - y, 0, y - box.bottom);
  return Math.hypot(dx, dy);
}

/** Whether `box` is whole inside the window, 8 px in from each edge. */
export function insideWindow(box: MenuBox): boolean {
  return box.left >= 8 && box.top >= 8 && box.right <= window.innerWidth - 8 && box.bottom <= window.innerHeight - 8;
}

/** The least a menu keeps from the contact point that opened it (value-entry-touch.ts). */
export const KEEP_OUT: Record<Exclude<PointerKind, 'mouse'>, number> = { touch: 28, pen: 12 };

export function pointer(type: string, kind: PointerKind, x: number, y: number, init: PointerEventInit = {}): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerType: kind, pointerId: 1, isPrimary: true,
    clientX: x, clientY: y, button: 0,
    buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
    ...init,
  });
}

/**
 * Make `kind` the pointer in use, with a tap far outside the window: where
 * no menu is, and nothing an earlier test file left listening takes it for a
 * press on something of its own.
 */
export function use(kind: PointerKind): void {
  window.dispatchEvent(pointer('pointerdown', kind, -5000, -5000, { pointerId: 7 }));
  window.dispatchEvent(pointer('pointerup', kind, -5000, -5000, { pointerId: 7 }));
}
