/**
 * The one look every popup menu in the viewer shares — the tab context menu,
 * a start card's and the configuration band's ⋮ menus, the unit chip's
 * dropup, the section and connector pick menus. Kept as class strings, not
 * a component: each menu positions itself differently and that is the only
 * thing that differs.
 *
 * The surface is solid `bg-base-100`, the popups' surface everywhere else
 * (the viewport's pick menu, an expression field's suggestions, the
 * dialogs), never the docked chrome's translucent `panel-bg`: a menu opens
 * over panels full of text and fields, and their labels must not read
 * through its rows.
 */
// z-[1000]: a transient menu must clear the docked feature panels (z-[999]);
// toasts stay above it at 1003.
export const MENU_CLASS =
  'absolute z-[1000] min-w-[160px] p-1 bg-base-100 border border-base-content/10 rounded-md ' +
  'shadow-[0_4px_12px_rgba(0,0,0,0.4)]';

/**
 * The stamp on a menu whose rows are sized for a finger, and the one rule
 * that reads it: `touch` makes the menu's rows at least 44 px tall, `compact`
 * 40 px (a menu too tall for the window at 44). A menu without the stamp
 * keeps the rows it always had, 24 to 28 px.
 *
 * `sizeMenuRows` (touch-menu.ts) stamps the menu as it opens: under the
 * comfortable density (`data-density` on `<html>`, ui/density.ts) whoever
 * opens it, and under the compact one when a finger or a pen does, by the
 * `pointerType` of what opened it. The second is why this is a stamp on the
 * menu and not a rule on the density alone: someone who chose Compact on a
 * device with a touch screen still gets rows a finger can hit from the menu
 * the finger opened. The sizes are the three class strings below and nothing
 * else, each written out whole because Tailwind finds class names by reading
 * this file.
 */
export const MENU_ROWS_ATTR = 'data-menu-rows';

/**
 * On a row that is given its classes one by one: {@link MENU_ROW_CLASS}, the
 * pick menu's rows.
 *
 * The third class is the comfortable density by itself, for a row in
 * something nobody stamps (a panel of rows that is not opened through
 * touch-menu.ts): 44 px there too. It steps aside inside a menu stamped
 * `compact`, where 40 px was chosen because 44 did not fit.
 */
export const MENU_ROW_TOUCH_CLASS =
  'in-data-[menu-rows=touch]:min-h-11 in-data-[menu-rows=compact]:min-h-10 ' +
  'comfortable:[&:not([data-menu-rows=compact]_*)]:min-h-11';

/**
 * On the root of a menu whose rows are a daisyUI list (`menu menu-xs`, the
 * panels' row menus), where the rows carry no class of ours. A list's row is
 * a grid that packs to its top edge: taller, it has to centre its line.
 * (Under the comfortable density every such list has the 44 px rows from
 * styles.css, stamped or not; these are what a finger's menu gets under the
 * compact one, and what drops a stamped menu to 40 px under either.)
 */
export const MENU_LIST_TOUCH_CLASS =
  '[&[data-menu-rows=touch]_li>button]:min-h-11 [&[data-menu-rows=touch]_li>button]:content-center ' +
  '[&[data-menu-rows=compact]_li>button]:min-h-10 [&[data-menu-rows=compact]_li>button]:content-center';

export const MENU_ROW_CLASS =
  'flex items-center gap-2.5 w-full px-2 py-1.5 rounded text-left text-[13px] ' +
  'text-base-content/80 cursor-pointer hover:bg-base-content/[0.08] ' +
  'focus-visible:outline-none focus-visible:bg-base-content/[0.08] ' +
  MENU_ROW_TOUCH_CLASS;

/** A non-interactive caption row above a menu's items. */
export const MENU_HEADER_CLASS =
  'px-2 pt-1 pb-1.5 text-[11px] uppercase tracking-wide text-base-content/40 select-none whitespace-nowrap';
