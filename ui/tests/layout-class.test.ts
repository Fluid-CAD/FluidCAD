// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  LAYOUT_ATTR, LayoutClassTracker, MEDIUM_MIN_WIDTH, PanelLayoutMemory, WIDE_MIN_WIDTH, layoutClassFor,
  type LayoutClass,
} from '../src/ui/layout-class';

/**
 * The three layout classes: which one a window
 * gets is its width and nothing else, and each keeps its own arrangement of
 * panels.
 */

function mount(width: number, app = true) {
  const root = document.createElement('html');
  if (app) {
    root.setAttribute('data-fluidcad-app', '');
  }
  let current = width;
  let onResize: (() => void) | null = null;
  const tracker = new LayoutClassTracker({
    root,
    width: () => current,
    onResize: (fn) => {
      onResize = fn;
      return () => {};
    },
  });
  tracker.start();
  return {
    root, tracker,
    resize: (next: number) => {
      current = next;
      onResize?.();
    },
  };
}

describe('the layout class of a window', () => {
  it('is narrow under 640 px, medium up to 1100, wide from there', () => {
    expect(MEDIUM_MIN_WIDTH).toBe(640);
    expect(WIDE_MIN_WIDTH).toBe(1100);
    const cases: [number, LayoutClass][] = [
      [360, 'narrow'], [639, 'narrow'], [639.5, 'narrow'],
      [640, 'medium'], [744, 'medium'], [820, 'medium'], [1024, 'medium'], [1099, 'medium'],
      [1100, 'wide'], [1180, 'wide'], [1366, 'wide'], [1440, 'wide'], [3840, 'wide'],
    ];
    for (const [width, layout] of cases) {
      expect(layoutClassFor(width), `${width} px`).toBe(layout);
    }
  });

  it('gives a tablet the same class as a desktop window of its width: nothing but the width is read', () => {
    // An upright tablet and a narrow desktop window; a tablet on its side and a laptop.
    expect(layoutClassFor(820)).toBe(layoutClassFor(820.0));
    expect(layoutClassFor(1180)).toBe('wide');
    expect(layoutClassFor(1024)).toBe('medium');
  });

  it('is wide for a width that cannot be read', () => {
    expect(layoutClassFor(Number.NaN)).toBe('wide');
    expect(layoutClassFor(0)).toBe('narrow');
  });
});

describe('the layout class tracker', () => {
  it('marks the page at once, follows the window, and says which class it left', () => {
    const h = mount(1180);
    expect(h.root.getAttribute(LAYOUT_ATTR)).toBe('wide');
    expect(h.tracker.layout).toBe('wide');
    const heard: string[] = [];
    h.tracker.onChange((next, previous) => heard.push(`${previous} -> ${next}`));

    // Turned upright.
    h.resize(820);
    expect(h.root.getAttribute(LAYOUT_ATTR)).toBe('medium');
    expect(h.tracker.layout).toBe('medium');
    // A resize inside the class says nothing.
    h.resize(900);
    h.resize(640);
    h.resize(500);
    h.resize(1180);
    expect(heard).toEqual(['wide -> medium', 'medium -> narrow', 'narrow -> wide']);
    expect(h.root.getAttribute(LAYOUT_ATTR)).toBe('wide');
  });

  it('stops telling a listener that left', () => {
    const h = mount(1180);
    const heard: string[] = [];
    const leave = h.tracker.onChange(next => heard.push(next));
    leave();
    h.resize(800);
    expect(heard).toEqual([]);
  });

  it('leaves a page that is not the app unmarked and wide', () => {
    const h = mount(800, false);
    expect(h.root.hasAttribute(LAYOUT_ATTR)).toBe(false);
    expect(h.tracker.layout).toBe('wide');
    h.resize(500);
    expect(h.root.hasAttribute(LAYOUT_ATTR)).toBe(false);
    expect(h.tracker.layout).toBe('wide');
  });
});

describe('the panels remembered for each layout class', () => {
  it('keeps each class as it was left, and knows nothing of one never left', () => {
    const memory = new PanelLayoutMemory<'tree' | 'editor'>();
    expect(memory.recall('medium')).toBeNull();
    memory.remember('wide', { tree: true, editor: true });
    memory.remember('medium', { tree: true, editor: false });
    expect(memory.recall('wide')).toEqual({ tree: true, editor: true });
    expect(memory.recall('medium')).toEqual({ tree: true, editor: false });
    expect(memory.recall('narrow')).toBeNull();
  });

  it('keeps a copy: what the caller does with its record afterwards changes nothing', () => {
    const memory = new PanelLayoutMemory<'tree'>();
    const open = { tree: true };
    memory.remember('wide', open);
    open.tree = false;
    const kept = memory.recall('wide')!;
    expect(kept.tree).toBe(true);
    kept.tree = false;
    expect(memory.recall('wide')!.tree).toBe(true);
  });
});
