import { describe, expect, it } from 'vitest';
import {
  HEADER_BTN_COMFORTABLE, HEADER_BTN_END_COMFORTABLE, HIT_AREA_FROM_16, HIT_AREA_FROM_20, HIT_AREA_FROM_24,
  LINK_COMFORTABLE, PILL_COMFORTABLE,
} from '../src/ui/density-styles';
import {
  PANEL_ROW_BTN_COMFORTABLE, PANEL_ROW_COMFORTABLE, PANEL_ROW_FOLD_COMFORTABLE, PANEL_ROW_FOLD_SMALL_COMFORTABLE,
} from '../src/ui/rail-styles';
import { TOOLBAR_BTN_ACTIVE, TOOLBAR_BTN_ACTIVE_STRONG, TOOLBAR_BTN_BASE } from '../src/ui/toolbar-styles';

/**
 * The class strings that size a control for the comfortable density (touch
 * and pen plan, phase 4). Two things are kept here. Every class in them is a
 * `comfortable:` variant, which styles.css compiles under
 * `[data-density="comfortable"]` alone: under the compact density a control
 * that wears them is exactly what it was. And a hit area grows by a box the
 * margins hand back in full, so nothing around the control moves.
 */

/** Tailwind's spacing scale: one unit is 4 px. */
const px = (units: string): number => parseFloat(units) * 4;

/** The classes of `list` as `property -> px`, e.g. `size-11` -> 44, `-m-3.5` -> -14. */
function sizes(list: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const name of list.split(' ')) {
    const match = name.match(/^comfortable:(-?)([a-z-]+)-([\d.]+)$/);
    expect(match, name).not.toBeNull();
    out[match![2]] = (match![1] ? -1 : 1) * px(match![3]);
  }
  return out;
}

const ALL = [
  HIT_AREA_FROM_16, HIT_AREA_FROM_20, HIT_AREA_FROM_24, PILL_COMFORTABLE, LINK_COMFORTABLE,
  HEADER_BTN_COMFORTABLE, HEADER_BTN_END_COMFORTABLE,
  PANEL_ROW_COMFORTABLE, PANEL_ROW_BTN_COMFORTABLE, PANEL_ROW_FOLD_COMFORTABLE, PANEL_ROW_FOLD_SMALL_COMFORTABLE,
];

describe('the comfortable density\'s class strings', () => {
  it('are inert under the compact density: every class is a `comfortable:` variant', () => {
    for (const list of ALL) {
      expect(list.split(' ').filter(name => !name.startsWith('comfortable:')), list).toEqual([]);
    }
  });

  it.each([
    [16, HIT_AREA_FROM_16], [20, HIT_AREA_FROM_20], [24, HIT_AREA_FROM_24], [16, PANEL_ROW_FOLD_SMALL_COMFORTABLE],
  ] as const)('give a %i px control 44 px to hit, and hand the difference back', (shown, list) => {
    const { size, m } = sizes(list) as { size: number; m: number };
    expect(size).toBe(44);
    // What the layout sees is what the control had: the box less its margins.
    expect(size + 2 * m).toBe(shown);
  });

  it('give a panel row 40 px, its buttons 44 px in a row no taller for them, and its fold arrow a box that leaves the arrow in place', () => {
    expect(sizes(PANEL_ROW_COMFORTABLE)).toEqual({ 'min-h': 40 });
    // The History rows' eye and dots are 20 px tall: the margin gives back all the box adds.
    const button = sizes(PANEL_ROW_BTN_COMFORTABLE);
    expect([button.w, button.h]).toEqual([36, 44]);
    expect(button.h + 2 * button.my).toBe(20);
    // No margin on the left: the first button's `ml-auto` is what sends it to
    // the right edge. The one on the right closes the row's 4 px gap.
    expect(Object.keys(button).sort()).toEqual(['h', 'mr', 'my', 'w']);
    expect(button.mr).toBe(-4);
    const fold = sizes(PANEL_ROW_FOLD_COMFORTABLE.replace(' comfortable:shrink-0', ''));
    expect(PANEL_ROW_FOLD_COMFORTABLE.split(' ')).toContain('comfortable:shrink-0');
    expect([fold.w + 2 * fold.mx, fold.h + 2 * fold.my]).toEqual([20, 20]);
    expect(fold.h).toBe(44);
  });

  it('give a panel header\'s button 44 px in a header no taller for it, and no margin on its left', () => {
    const button = sizes(HEADER_BTN_COMFORTABLE);
    expect(button.size).toBe(44);
    // 24 px to the layout, the `btn-xs` it is under the compact density: the
    // header's own 44 px is then what decides how tall the header is.
    expect(button.size + 2 * button.my).toBe(24);
    // Sideways only the end of the row is handed back, into the header's
    // 12 px of padding: an `ml-auto` keeps the left.
    expect(Object.keys(button).sort()).toEqual(['my', 'size']);
    expect(sizes(HEADER_BTN_END_COMFORTABLE)).toEqual({ mr: -10 });
  });

  it('make a toolbar button at least 44 px wide, in each of its looks', () => {
    for (const look of [TOOLBAR_BTN_BASE, TOOLBAR_BTN_ACTIVE, TOOLBAR_BTN_ACTIVE_STRONG]) {
      expect(look.split(' ')).toContain('comfortable:min-w-11');
      // Nothing else of the shape moved: still as tall as its icon and caption.
      expect(look.split(' ')).toContain('h-auto');
    }
  });
});
