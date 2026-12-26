/**
 * Marks a box of a docked panel column that is layout and nothing else: the
 * column itself and any wrapper it stacks its sections in. styles.css turns
 * the pointer off on it and back on for each child that is not another such
 * box, so the scene behind the empty part of the column stays clickable while
 * headers, rows, menus and popovers keep it.
 */
export const CLICK_THROUGH = 'fluidcad-click-through';

/**
 * The column above as tablet mode has it (`tablet:`, styles.css: the app's
 * own page at the comfortable density, `isTabletMode` in layout-class.ts): a
 * docked panel like {@link GLOBAL_PANEL_CLASS}, not cards over the scene. It
 * is flush against the rail (and the code pane and the project Parameters
 * column, whichever is open) and the toolbar, on the same opaque surface
 * with the same right-hand border, down to the window's bottom or the
 * on-screen keyboard's top; and it takes the pointer over its whole box,
 * having no scene behind it to let a press through to. The scene starts
 * where it ends ({@link TREE_WIDTH_VARIABLE}).
 *
 * On a window too narrow to give up that width (`max-sm:`, the 40rem under
 * which the rail floats too) the same panel lies over the scene, and ends
 * above a workspace stacked under the scene as the floating column does. The
 * status row keeps to the scene, which is under the panel there, so the
 * panel's rows end 8 px above that row, on a surface that still runs to the
 * bottom: the terms after the first are where the row's top is
 * (bottom-right-row.ts), and with the row hidden the fallback leaves the
 * plain padding. Beside the scene the panel's rows run to the bottom.
 */
const TABLET_PANEL_CLASS =
  'tablet:left-[var(--fluidcad-panel-left,0px)] tablet:top-[var(--fluidcad-chrome-top,104px)] ' +
  'tablet:[--fluidcad-tree-bottom:var(--keyboard-inset,0px)] ' +
  'max-sm:tablet:[--fluidcad-tree-bottom:max(var(--fluidcad-scene-bottom,0px),var(--keyboard-inset,0px))] ' +
  'tablet:bottom-[var(--fluidcad-tree-bottom)] ' +
  'tablet:p-1 max-sm:tablet:pb-[max(0.25rem,calc(max(var(--fluidcad-scene-bottom,0px)+1.5rem,var(--keyboard-inset,0px)+0.5rem)+var(--fluidcad-status-row-height,-999rem)+8px-var(--fluidcad-tree-bottom)))] ' +
  'tablet:bg-base-100 tablet:border-r tablet:border-base-content/10 tablet:pointer-events-auto';

/**
 * The class string both left rails wear — the part scene's feature tree
 * (TimelinePanel) and the assembly scene's parts/joints column (PartsPanel).
 * They occupy the same slot and are swapped as the scene kind changes, so
 * their geometry lives in one place.
 *
 * What is described here is the column floating over the scene, which it is
 * everywhere but in tablet mode ({@link TABLET_PANEL_CLASS}).
 *
 * These custom properties place it, all defaulting to the desktop app's own
 * layout so an unset host gets today's behaviour:
 *
 * - `--fluidcad-panel-left`    the scene's left gutter (styles.css folds the
 *   panel rail, the code editor's width and the project Parameters column
 *   into it)
 * - `--fluidcad-panel-gap`     the inset from that gutter and the chrome
 * - `--fluidcad-chrome-top`    the host chrome above the scene (toolbars)
 * - `--fluidcad-panel-inset-top` / `--fluidcad-panel-inset-bottom`
 *   room an embedding host has claimed inside the viewport for its own
 *   overlays. The scene still fills the frame — only the floating panels
 *   step aside — so a page can set copy over the top of the viewport, or
 *   controls along its bottom, without the rail running underneath.
 * - `--fluidcad-scene-bottom`  the flat pattern pane stacked under the scene
 *   on a narrow window (step 15): the rail ends above it.
 * - `--keyboard-inset`  the on-screen keyboard (ui/keyboard-inset.ts): the
 *   rail ends above it too, so a row being renamed can be scrolled into
 *   sight. Unset with no keyboard, where the bottom is what it always was.
 *
 * It runs to the bottom of the viewport whatever its sections hold, so it is
 * {@link CLICK_THROUGH}: only the cards in it take the pointer.
 */
export const RAIL_PANEL_CLASS =
  'absolute left-[calc(var(--fluidcad-panel-left,0px)+var(--fluidcad-panel-gap))] ' +
  'top-[calc(var(--fluidcad-chrome-top,104px)+var(--fluidcad-panel-inset-top,0px)+var(--fluidcad-panel-gap))] ' +
  'bottom-[calc(max(var(--fluidcad-panel-inset-bottom,0px)+var(--fluidcad-scene-bottom,0px),var(--keyboard-inset,0px))+1.5rem)] ' +
  `w-[220px] z-[99] flex flex-col gap-1 select-none hidden ${CLICK_THROUGH} ${TABLET_PANEL_CLASS}`;

/**
 * How much of the scene's left the column above covers while it shows: its
 * width and the gap on either side of it. The panel rail publishes it on
 * `<html>` (`0px` while the column is hidden, and while it is docked and the
 * scene starts past it, see `PanelRail.publishTree`), and a bar laid over
 * the scene starts past it where the window has no room to spare (the
 * `tight:` variant in styles.css; the sketch constraint bar). Unset on a
 * host with no rail, which is 0px wherever it is read.
 */
export const TREE_CLEAR_VARIABLE = '--fluidcad-tree-clear';
/**
 * The width the docked column takes from the scene (tablet mode only,
 * {@link TABLET_PANEL_CLASS}), published by the panel rail: `0px` while the
 * column is hidden, floats, or lies over a narrow window's scene. styles.css
 * adds it to `--fluidcad-scene-left` alone: the column itself starts at
 * `--fluidcad-panel-left`, and so does whatever takes the model's whole
 * place (workspace-host.ts), over the column. The left slot reads it to keep
 * the scene its least width (left-slot.ts).
 */
export const TREE_WIDTH_VARIABLE = '--fluidcad-tree-width';
/** How wide the column above is, px: the `w-[220px]` of its class. */
export const TREE_COLUMN_WIDTH = 220;
/** `--fluidcad-panel-gap`, px (styles.css). */
const PANEL_GAP = 12;

/**
 * The clearance for a floating column `columnWidth` px wide. The History
 * column is wider than the rest while it shows build timings, so its width
 * is asked for, not assumed.
 */
export function treeClearWidth(columnWidth: number = TREE_COLUMN_WIDTH): string {
  return `${columnWidth + 2 * PANEL_GAP}px`;
}

/**
 * What the rows of the docked panels (History, Shapes, Parts, Joints,
 * Connectors) add under the comfortable density (`comfortable:`, see
 * styles.css and ui/density.ts). Each is inert under the compact one, where
 * a row is exactly what its own template says.
 */

/** A row: at least 40 px tall, so a finger lands on one row and not between two. */
export const PANEL_ROW_COMFORTABLE = 'comfortable:min-h-10';

/**
 * A row's small button that fits the text line (the History rows' eye and
 * dots, 24 x 20): 36 x 44 around the same glyph. A real box, not an unseen
 * fringe: a fringe around a button inside a clickable row handed its taps to
 * the row (see density-styles.ts). The negative margin gives back the
 * height, so the button never makes its row taller.
 *
 * 36 wide and not 44: the column is 220 px, and an eye and the dots at 44
 * each left a feature's name 56 px. The margin on the right closes the gap
 * to the next button, so the two meet, and lets the last one reach into the
 * row's own padding. None on the left: the first of a row's buttons is
 * pushed to the right edge by its `ml-auto`, which a margin there would
 * replace.
 */
export const PANEL_ROW_BTN_COMFORTABLE = 'comfortable:w-9 comfortable:h-11 comfortable:-my-3 comfortable:-mr-1';

/**
 * A row's fold arrow, 20 px: 36 x 44 around the same arrow, given back to
 * the layout by its margins so the arrow and everything after it stay where
 * they were. No wider: past 8 px a side it would take the taps meant for the
 * row's icon. It keeps its width (`shrink-0`) in a row a long name fills,
 * where the box would otherwise be squeezed back toward the arrow.
 */
export const PANEL_ROW_FOLD_COMFORTABLE = 'comfortable:w-9 comfortable:h-11 comfortable:-mx-2 comfortable:-my-3 comfortable:shrink-0';

/** The same for a 16 px fold arrow that is a button of its own (a connector family's). */
export const PANEL_ROW_FOLD_SMALL_COMFORTABLE = 'comfortable:size-11 comfortable:-m-3.5';

/** How wide the project Parameters column is, in px — published through {@link GLOBAL_PANEL_WIDTH_VARIABLE} while open. */
export const GLOBAL_PANEL_WIDTH = 260;

/**
 * The width the project Parameters column takes off the left while open:
 * styles.css adds it to `--fluidcad-panel-left` (and so the scene's left
 * edge), which is what shifts the scene and the feature tree / parts column
 * right by exactly the column. Unset (or 0px) while closed, so a host that
 * never mounts it is untouched.
 */
export const GLOBAL_PANEL_WIDTH_VARIABLE = '--fluidcad-global-params-width';

/**
 * The project Parameters column: chrome like the editor pane, at any density,
 * where the rails above float outside tablet mode — flush against `--fluidcad-dock-left` (the
 * rail plus the editor pane, WITHOUT its own width) and the toolbar, down to
 * the window's bottom (or the on-screen keyboard's top, `--keyboard-inset`:
 * its rows are fields), on the editor's opaque base surface with the same
 * right-hand border. Wider than the rails: its rows carry a label, a control
 * and an identifier.
 */
export const GLOBAL_PANEL_CLASS =
  'absolute left-[var(--fluidcad-dock-left,0px)] top-[var(--fluidcad-chrome-top,104px)] bottom-[var(--keyboard-inset,0px)] ' +
  'w-[260px] z-[99] flex flex-col select-none hidden ' +
  'bg-base-100 border-r border-base-content/10';
