import { pointerKindOf, type PointerKind } from '../input/pointer-kind';
import { currentDensity } from './density';
import { MENU_LIST_TOUCH_CLASS, MENU_ROWS_ATTR } from './menu-styles';
import { clampIntoBounds, contactPoints, placeClearOfContact, visibleBounds } from './value-entry-touch';

/**
 * What a menu does differently for a finger or a pen: rows tall enough to
 * hit, and a place that is not under the hand.
 *
 * The rows follow the density (`density.ts`): comfortable, every menu has
 * them, a mouse's too, like every other control at that density. Compact,
 * the menu a finger or a pen opens still has them, by the pointer that
 * opened it (`pointerType`, through `pointer-kind.ts`). The place follows
 * that pointer alone, never a media query. Both are decided once, when the
 * menu opens: a menu whose rows grew under a finger on its way to one of
 * them would put another row there. A mouse's menu under the compact density
 * is left exactly as its owner built and placed it: nothing here moves or
 * sizes it.
 */

/** Who opened a menu, and where the menu opens when it opens at the pointer. */
export type MenuOpener = {
  kind: PointerKind;
  /**
   * Where the pointer is, client px, for a menu that opens at it (a right
   * click, a long press). Absent for a menu hung from a button: the finger
   * that tapped the button has left it by the time the menu shows.
   */
  contact?: { clientX: number; clientY: number };
};

export const MOUSE_OPENER: MenuOpener = { kind: 'mouse' };

/**
 * The opener of a menu that opens where `at` is: a `contextmenu` event, a
 * long press (`long-press.ts`). A right click's kind is its own
 * `pointerType` where the browser gives one, else that of the pointer before
 * it — so the `contextmenu` Android sends for a finger's long press is a
 * finger's.
 */
export function openerAt(at: { clientX: number; clientY: number; pointerType?: string }): MenuOpener {
  return { kind: pointerKindOf(at), contact: { clientX: at.clientX, clientY: at.clientY } };
}

/** The opener of a menu hung from the button `e` clicked. */
export function openerOf(e: Event | null | undefined): MenuOpener {
  return { kind: pointerKindOf(e) };
}

/** Whether a menu `kind` opens gets rows sized for a finger: always under the comfortable density, and for a finger or a pen under any. */
export function menuRowsAreTouch(kind: PointerKind): boolean {
  return kind !== 'mouse' || currentDensity() === 'comfortable';
}

/**
 * Size the rows of `menu` as it opens, before the menu is measured: at least
 * 44 px under the comfortable density and for a finger or a pen, untouched
 * for a mouse under the compact one.
 *
 * It only stamps the menu; the sizes are in `menu-styles.ts`, as one rule
 * keyed on the stamp. A menu element that is kept and shown again (the
 * viewport's pick menu) is stamped afresh at each opening.
 */
export function sizeMenuRows(menu: HTMLElement, kind: PointerKind): void {
  if (!menuRowsAreTouch(kind)) {
    menu.removeAttribute(MENU_ROWS_ATTR);
    return;
  }
  menu.setAttribute(MENU_ROWS_ATTR, 'touch');
  // Inert without the stamp; idempotent.
  menu.classList.add(...MENU_LIST_TOUCH_CLASS.split(' '));
}

/** A window's worth of rows at 44 px that does not fit drops to 40 px, the least a finger gets. */
function fitMenuRows(menu: HTMLElement, room: number): void {
  if (menu.getAttribute(MENU_ROWS_ATTR) === 'touch' && menu.getBoundingClientRect().height > room) {
    menu.setAttribute(MENU_ROWS_ATTR, 'compact');
  }
}

/** The menu stays this far inside the visible window, as `clampIntoBounds` keeps it. */
const EDGE_MARGIN = 8;

/**
 * Place `menu` for a finger or a pen; returns false, with the menu where it
 * was, for a mouse. Call it once the menu is in the document, filled, and placed
 * the way a mouse has it (`left` and `top` in px, in whatever it is
 * positioned in).
 *
 * Opened at the pointer, the menu goes clear of it by the rule the value
 * editors follow ({@link placeClearOfContact}): above the contact point,
 * where a hand never is; beside it when the top edge leaves no room; below
 * only when nothing else fits — and never over the point itself, so no row
 * is under the finger that is still down from the long press. Hung from a
 * button it stays where it is. Either way it ends up whole inside the visual
 * viewport, which is what is left of the window beside an on-screen
 * keyboard.
 *
 * Call it again when the menu's content changes size (rows that arrive from
 * the server, a list swapped in for the rows).
 */
export function placeTouchMenu(menu: HTMLElement, opener: MenuOpener): boolean {
  const bounds = visibleBounds({ left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight });
  // Before the mouse is turned away: under the comfortable density its menu
  // has the tall rows too, and one too tall for the window drops to 40 px
  // like a finger's. That only makes the menu shorter where its owner put
  // it. A mouse's menu under the compact density carries no stamp, and this
  // does nothing to it.
  fitMenuRows(menu, bounds.bottom - bounds.top - 2 * EDGE_MARGIN);
  if (opener.kind === 'mouse') {
    return false;
  }
  const rect = menu.getBoundingClientRect();
  const at = opener.contact
    ? placeClearOfContact({
      x: opener.contact.clientX,
      y: opener.contact.clientY,
      width: rect.width,
      height: rect.height,
      bounds,
      kind: opener.kind,
      // A palm, a second finger: not under those either.
      avoid: contactPoints(),
    })
    : clampIntoBounds(rect.left, rect.top, rect.width, rect.height, bounds);
  // By how far it has to move, not to where: whatever the menu is positioned
  // in (a panel with a border, a scrolled host), `left` and `top` shift it
  // by the same number of px.
  menu.style.left = `${(parseFloat(menu.style.left) || 0) + at.left - rect.left}px`;
  menu.style.top = `${(parseFloat(menu.style.top) || 0) + at.top - rect.top}px`;
  return true;
}

/** {@link sizeMenuRows} and {@link placeTouchMenu}, for a menu that is filled before it is placed. */
export function settleTouchMenu(menu: HTMLElement, opener: MenuOpener): void {
  sizeMenuRows(menu, opener.kind);
  placeTouchMenu(menu, opener);
}
