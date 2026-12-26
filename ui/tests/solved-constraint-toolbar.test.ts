// @vitest-environment jsdom
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Resolved through node:path, not `new URL(...)`: under jsdom the global URL is
// jsdom's own, which fileURLToPath cannot convert.
const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
import {
  CONSTRAINT_SHORTCUTS,
  SolvedConstraintToolbar,
} from '../src/interactive/solved-constraint-toolbar/solved-constraint-toolbar';
import type { ConstraintButtonId } from '../src/interactive/solved-constraint-toolbar/legality';
import * as density from '../src/ui/density';
import { toolIndex } from '../src/ui/quick-find/tool-index';
import { TOOL_SHORTCUTS } from '../src/ui/sketch-toolbar';
import { ShortcutManager } from '../src/ui/shortcut-manager';

const LABELS = [
  'Coincident', 'Horizontal', 'Vertical', 'Parallel', 'Perpendicular', 'Tangent',
  'Equal', 'Concentric', 'Collinear', 'Midpoint', 'Symmetric', 'Fix',
  'Dimension', 'Angle', 'Delete',
];

/** The buttons are icon-only; `aria-label` carries the constraint's name. */
function buttonsOf(container: HTMLElement): Map<string, HTMLButtonElement> {
  const result = new Map<string, HTMLButtonElement>();
  for (const btn of container.querySelectorAll('button')) {
    result.set(btn.getAttribute('aria-label')!, btn);
  }
  return result;
}

describe('SolvedConstraintToolbar view', () => {
  it('points every button at artwork that exists on disk', () => {
    // Icon-only buttons: a typo'd or missing PNG silently degrades to the
    // generic fallback cube, which says nothing about the constraint.
    const container = document.createElement('div');
    new SolvedConstraintToolbar(container);

    const srcs = [...container.querySelectorAll('img')].map((img) => img.getAttribute('src')!);
    expect(srcs).toHaveLength(LABELS.length);
    for (const src of srcs) {
      expect(existsSync(join(PUBLIC_DIR, src))).toBe(true);
    }
  });

  it('names every button, in bar order', () => {
    const container = document.createElement('div');
    new SolvedConstraintToolbar(container);
    expect([...buttonsOf(container).keys()]).toEqual(LABELS);
  });

  it('desaturates the icon of a disabled button and restores it when legal', () => {
    const container = document.createElement('div');
    const view = new SolvedConstraintToolbar(container);
    const iconOf = (label: string) => buttonsOf(container).get(label)!.querySelector('img')!;

    view.setOptions([]);
    expect(iconOf('Parallel').className).toContain('grayscale');

    view.setOptions([{ id: 'parallel', enabled: true }]);
    expect(iconOf('Parallel').className).not.toContain('grayscale');
  });

  it('keeps the icon of an armed dimension button at full colour', () => {
    const container = document.createElement('div');
    const view = new SolvedConstraintToolbar(container);
    view.setOptions([]);
    view.setDimensionArmed(true);

    const btn = buttonsOf(container).get('Dimension')!;
    expect(btn.disabled).toBe(false);
    expect(btn.querySelector('img')!.className).not.toContain('grayscale');
  });
});

describe('SolvedConstraintToolbar shortcuts', () => {
  // Every sketch-mode chord lands on ONE ShortcutManager (the drawing tools,
  // the guide latch, the view key, the constraint bar), and registering the
  // same chord twice throws — so this is the collision check for the two
  // vocabularies.
  it('share the sketch-mode manager with the drawing tools without colliding', () => {
    const m = new ShortcutManager();
    for (const keys of Object.values(TOOL_SHORTCUTS)) {
      m.register(keys, () => {});
    }
    m.register('g', () => {});
    m.register('n', () => {});
    for (const keys of Object.values(CONSTRAINT_SHORTCUTS)) {
      expect(() => m.register(keys, () => {})).not.toThrow();
    }
    m.destroy();
  });

  it('show the chord in every button tooltip', () => {
    const container = document.createElement('div');
    new SolvedConstraintToolbar(container);
    for (const [id, keys] of Object.entries(CONSTRAINT_SHORTCUTS)) {
      const label = id[0].toUpperCase() + id.slice(1);
      const btn = buttonsOf(container).get(label)!;
      const kbd = btn.parentElement!.querySelector('kbd');
      expect(kbd?.textContent, id).toBe(keys);
    }
  });
});

describe('what the bar shows, by density', () => {
  /** What a picked line allows, less Dimension, which is always there. */
  const LINE: ConstraintButtonId[] = ['horizontal', 'vertical'];

  // The page's density controller is one for every test file, and starts for
  // good on the first page it finds marked: here the attribute is written and
  // its followers told without it.
  let followers: ((now: density.Density) => void)[] = [];

  function setDensity(now: density.Density): void {
    document.documentElement.setAttribute(density.DENSITY_ATTR, now);
    followers.forEach(tell => tell(now));
  }

  beforeEach(() => {
    followers = [];
    vi.spyOn(density, 'onDensityChange').mockImplementation((follow) => {
      followers.push(follow);
      return () => {};
    });
    setDensity('comfortable');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.documentElement.removeAttribute(density.DENSITY_ATTR);
  });

  function mount() {
    const container = document.createElement('div');
    const view = new SolvedConstraintToolbar(container);
    view.show();
    const bar = container.firstElementChild as HTMLElement;
    const isShown = (el: Element) => !el.classList.contains('hidden');
    /** The bar as it reads from left to right: a button's name, `|` for a divider. */
    const reads = () => [...bar.children].filter(isShown)
      .map(el => el.querySelector('button')?.getAttribute('aria-label') ?? '|');
    const button = (label: string) => buttonsOf(container).get(label)!;
    const pick = (...ids: ConstraintButtonId[]) => view.setOptions(ids.map(id => ({ id, enabled: true })));
    return { view, reads, button, pick };
  }

  const EVERYTHING = [...LABELS.slice(0, 12), '|', 'Dimension', 'Angle', '|', 'Delete'];

  it('is every button at the compact density, whatever the picks allow', () => {
    setDensity('compact');
    const { view, reads, pick } = mount();
    expect(reads()).toEqual(EVERYTHING);
    pick(...LINE);
    expect(reads()).toEqual(EVERYTHING);
    view.setBusy(true);
    expect(reads()).toEqual(EVERYTHING);
  });

  it('is only what can be used at the comfortable density: Dimension alone while nothing is picked', () => {
    const { view, reads, pick } = mount();
    expect(reads()).toEqual(['Dimension']);
    pick(...LINE);
    view.setDeleteEnabled(true);
    expect(reads()).toEqual(['Horizontal', 'Vertical', '|', 'Dimension', '|', 'Delete']);
    pick();
    view.setDeleteEnabled(false, undefined, 'The origin cannot be deleted');
    expect(reads()).toEqual(['Dimension']);
  });

  it('shows a divider only between two buttons that show', () => {
    const { view, reads, pick } = mount();
    pick('fix');
    expect(reads()).toEqual(['Fix', '|', 'Dimension']);
    pick('angle');
    expect(reads()).toEqual(['Dimension', 'Angle']);
    view.setDeleteEnabled(true);
    expect(reads()).toEqual(['Dimension', 'Angle', '|', 'Delete']);
  });

  it('keeps what it shows, greyed, while a statement is applied, and changes when the new options arrive', () => {
    const { view, reads, button, pick } = mount();
    pick(...LINE);
    view.setDeleteEnabled(true);
    const shown = reads();
    view.setBusy(true);
    expect(reads()).toEqual(shown);
    for (const label of ['Horizontal', 'Vertical', 'Dimension', 'Delete']) {
      expect(button(label).disabled, label).toBe(true);
      expect(button(label).querySelector('img')!.className, label).toContain('grayscale');
    }
    view.setBusy(false);
    expect(reads()).toEqual(shown);
    expect(button('Horizontal').disabled).toBe(false);
    pick('vertical');
    expect(reads()).toEqual(['Vertical', '|', 'Dimension', '|', 'Delete']);
  });

  it('follows the density as it changes, both ways', () => {
    const { reads, pick } = mount();
    pick(...LINE);
    expect(reads()).toEqual(['Horizontal', 'Vertical', '|', 'Dimension']);
    setDensity('compact');
    expect(reads()).toEqual(EVERYTHING);
    setDensity('comfortable');
    expect(reads()).toEqual(['Horizontal', 'Vertical', '|', 'Dimension']);
  });

  it('ends the preview of a hovered button it takes away, once, and leaves one that stays', () => {
    const { view, button, pick } = mount();
    const hovered = vi.fn();
    view.onHoverButton = hovered;
    pick(...LINE);
    button('Horizontal').dispatchEvent(new MouseEvent('mouseenter'));
    expect(hovered.mock.calls).toEqual([['horizontal']]);
    // Greyed for the moment of an apply, and still there after it.
    view.setBusy(true);
    view.setBusy(false);
    pick('horizontal');
    expect(hovered).toHaveBeenCalledTimes(1);
    pick('vertical');
    expect(hovered.mock.calls).toEqual([['horizontal'], [null]]);
    pick();
    expect(hovered).toHaveBeenCalledTimes(2);
  });

  it('ends it as well when the density is what takes the button away', () => {
    setDensity('compact');
    const { view, button, pick } = mount();
    const hovered = vi.fn();
    view.onHoverButton = hovered;
    pick(...LINE);
    button('Horizontal').dispatchEvent(new MouseEvent('mouseenter'));
    pick();
    // Compact: the button is greyed where it stands, and the pointer has yet to leave it.
    expect(hovered).toHaveBeenCalledTimes(1);
    setDensity('comfortable');
    expect(hovered.mock.calls).toEqual([['horizontal'], [null]]);
  });

  it('changes nothing in what is enabled, nor in what Quick Find lists and says of the rest', () => {
    const { view, pick } = mount();
    view.setOptions([{ id: 'horizontal', enabled: true }, { id: 'parallel', enabled: false, reason: 'pick two lines' }]);
    expect(view.isEnabled('horizontal')).toBe(true);
    expect(view.isEnabled('dimension')).toBe(true);
    expect(view.isEnabled('parallel')).toBe(false);
    const parallel = toolIndex.get('constraint:parallel')!;
    expect(parallel.isAvailable!()).toBe(true);
    expect(parallel.isDisabled!()).toBe(true);
    expect(parallel.disabledReason!()).toBe('Parallel: pick two lines');
    pick('parallel');
    expect(parallel.isDisabled!()).toBe(false);
  });
});
