/**
 * Which of three layouts the window has room for, by its width and nothing
 * else: `narrow` (under 640 px, a phone held upright), `medium` (640 px to
 * under 1100, a tablet either way up, half a laptop screen) and `wide` (the
 * desktop layout the app has always had).
 *
 * By the width there is to lay out in, never by what the device says it is:
 * a tablet in landscape with 1180 px is laid out exactly like a laptop
 * window of 1180 px, and a desktop window dragged down to 800 px gets what
 * a tablet held upright gets. No user agent is read anywhere.
 *
 * `narrow` is the one breakpoint the chrome already had (`FLOAT_QUERY` in
 * panel-rail.ts, `COLLAPSE_QUERY` in top-bar-actions.ts, the rule beside
 * `#fluidcad-scene` in styles.css): those keep their own media queries, and
 * this class names the same width for code that wants to ask.
 *
 * `medium` is new. The desktop layout docks everything beside the scene at
 * fixed widths (the rail 48 px, the History column 232, a feature dialog
 * 256, the code pane 420 by default), 956 px in all: under about 1100 px
 * wide the scene they leave is a strip. So in this class a side panel that
 * would leave the scene too narrow lies over it instead of pushing it
 * (left-slot.ts), the bars over the scene wrap instead of running under the
 * panels, and what is docked in the scene's corners keeps out of each
 * other's way (the `tight:` variant in styles.css).
 *
 * The class is an attribute on `<html>`, `data-layout`, beside the density's
 * (ui/density.ts) and on the same pages: the app's own (`data-fluidcad-app`).
 * An embedded viewer's page is not marked and is laid out as wide, which is
 * what it always was.
 */

import { currentDensity } from './density';

export type LayoutClass = 'narrow' | 'medium' | 'wide';

export const LAYOUT_ATTR = 'data-layout';
/** From this width up the layout is at least `medium`: the breakpoint the chrome always had (40rem). */
export const MEDIUM_MIN_WIDTH = 640;
/** From this width up the layout is `wide`: the desktop's, unchanged. */
export const WIDE_MIN_WIDTH = 1100;

/** On the `<html>` of a page that is the app (see ui/density.ts). */
const APP_ATTR = 'data-fluidcad-app';

/** The layout a window `width` CSS px wide gets. */
export function layoutClassFor(width: number): LayoutClass {
  if (!(width >= MEDIUM_MIN_WIDTH)) {
    // A width that cannot be read (NaN) is not a narrow one: it gets the
    // layout the app has always had.
    return Number.isFinite(width) ? 'narrow' : 'wide';
  }
  return width < WIDE_MIN_WIDTH ? 'medium' : 'wide';
}

type Listener = (next: LayoutClass, previous: LayoutClass) => void;

/** What the tracker reads the window through; a parameter for the tests. */
export interface LayoutClassEnv {
  root: HTMLElement;
  /** The width there is to lay out in, CSS px. */
  width(): number;
  /** Hear the window change size (a rotation is one). Returns the unsubscribe. */
  onResize(fn: () => void): () => void;
}

export class LayoutClassTracker {
  private value: LayoutClass = 'wide';
  private started = false;
  private readonly listeners = new Set<Listener>();

  constructor(private readonly env: LayoutClassEnv) {}

  /** Mark the page and follow the window from here on. Idempotent; does nothing on a page that is not the app. */
  start(): void {
    if (this.started || !this.env.root.hasAttribute(APP_ATTR)) {
      return;
    }
    this.started = true;
    this.env.onResize(() => this.update());
    this.value = layoutClassFor(this.env.width());
    this.env.root.setAttribute(LAYOUT_ATTR, this.value);
  }

  /** The layout in force: wide on a page this tracker does not mark. */
  get layout(): LayoutClass {
    return this.value;
  }

  /** Called when the window crosses into another class, with the one it left. Returns the unsubscribe. */
  onChange(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  /** Read the width again. */
  update(): void {
    if (!this.started) {
      return;
    }
    const next = layoutClassFor(this.env.width());
    const previous = this.value;
    if (next === previous) {
      return;
    }
    this.value = next;
    this.env.root.setAttribute(LAYOUT_ATTR, next);
    for (const fn of [...this.listeners]) {
      fn(next, previous);
    }
  }
}

/**
 * Which panels are open, kept apart for each layout class.
 *
 * A tablet turned on its side changes class, and what suits one does not
 * suit the other: the code pane docked beside the scene in landscape would
 * lie over most of it upright. So each class keeps the arrangement the user
 * left it in. Leaving a class remembers it; coming back to it restores it;
 * and a class never visited starts from the arrangement in force, so the
 * first turn of the tablet moves nothing by itself. Turned back and forth,
 * each way up keeps its own panels and neither shuffles the other's.
 *
 * Only as long as the page lives: at the next start every panel is where
 * its own preference or default puts it.
 */
export class PanelLayoutMemory<Panel extends string> {
  private readonly kept = new Map<LayoutClass, Record<Panel, boolean>>();

  /** Keep `open` as how `layout` was left. */
  remember(layout: LayoutClass, open: Record<Panel, boolean>): void {
    this.kept.set(layout, { ...open });
  }

  /** How `layout` was last left; null for one never left. */
  recall(layout: LayoutClass): Record<Panel, boolean> | null {
    const open = this.kept.get(layout);
    return open ? { ...open } : null;
  }
}

let shared: LayoutClassTracker | null = null;

/** The page's own tracker, started if the page is the app's; null where there is no page. */
function tracker(): LayoutClassTracker | null {
  if (!shared && typeof document !== 'undefined' && typeof window !== 'undefined') {
    shared = new LayoutClassTracker({
      root: document.documentElement,
      width: () => window.innerWidth,
      onResize: (fn) => {
        window.addEventListener('resize', fn);
        return () => window.removeEventListener('resize', fn);
      },
    });
  }
  // Again at each call, as ui/density.ts does: a page marked after this
  // module loaded is picked up then.
  shared?.start();
  return shared;
}

/**
 * Tablet mode: the app's own page at the comfortable density, whatever the
 * window's width. The `tablet:` variant in styles.css is the same condition.
 *
 * Not an embedded viewer whose page opted in to the comfortable density: its
 * controls grow, but how it is laid out stays its page's business. The tree
 * column closed by default there might have no button to open it by.
 */
export function isTabletMode(): boolean {
  return typeof document !== 'undefined'
    && document.documentElement.hasAttribute(APP_ATTR)
    && currentDensity() === 'comfortable';
}

/** The layout class in force on this page; wide wherever nothing says otherwise. */
export function currentLayoutClass(): LayoutClass {
  return tracker()?.layout ?? 'wide';
}

/** Called when the window crosses into another layout class. Returns the unsubscribe. */
export function onLayoutClassChange(fn: Listener): () => void {
  return tracker()?.onChange(fn) ?? (() => {});
}

// Marked as this module loads, where the page is the app's: in the same task
// that builds the chrome, so its first paint is already laid out for the
// window it has.
tracker();
