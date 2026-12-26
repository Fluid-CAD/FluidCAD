import { setValueEntryBottomInset } from './value-entry-touch';

/**
 * How much of the bottom of the window the on-screen keyboard covers, and
 * what the chrome does about it.
 *
 * A tablet's keyboard is laid over the page, it does not resize it: on
 * iPadOS always, in Chromium by default since version 108. The layout
 * viewport, which is what `100%`, `bottom: 0` and `position: fixed` measure,
 * keeps its height, and only `window.visualViewport` shrinks. So a field in
 * the lower half of the window is focused, the keyboard comes up over it,
 * and nothing the page laid out knows. (Chromium also has the VirtualKeyboard
 * API and `interactive-widget`; Safari has neither, so nothing here depends
 * on them.)
 *
 * The inset is the layout viewport's height less the visual viewport's
 * height and its offset from the top: the strip of the page under the
 * keyboard, in CSS px, and zero with no keyboard. It is published three ways:
 *
 * - `--keyboard-inset` on `<html>`, a length, with `data-keyboard-open`
 *   beside it. styles.css lifts what is anchored to the bottom by it (the
 *   status row, the panels of the left slot, the docked dialogs' height cap,
 *   the modals' box). Neither is written while there is no keyboard: a page
 *   that never sees one is never touched.
 * - to {@link onKeyboardInsetChange}, for code that places things itself.
 * - to the value editors over the scene (`setValueEntryBottomInset`), which
 *   move out from under it.
 *
 * And the focused field is kept in sight ({@link KeyboardInset.reveal}): the
 * lists it sits in are scrolled, and a menu or popover that holds it is
 * moved up whole when scrolling was not enough.
 *
 * Only on the app's own pages (`data-fluidcad-app` on `<html>`, as the
 * page-level rules of styles.css are scoped): a page that embeds the viewer
 * is a document, and its keyboard is its own business.
 */

export const KEYBOARD_INSET_VARIABLE = '--keyboard-inset';
export const KEYBOARD_OPEN_ATTR = 'data-keyboard-open';

/** On the `<html>` of a page that is the app (see ui/density.ts). */
const APP_ATTR = 'data-fluidcad-app';
/**
 * Less than this is not a keyboard: a scrollbar the visual viewport leaves
 * out, a browser bar part way through sliding, a rounding remainder. The
 * shortest thing a keyboard leaves on screen, the bar of suggestions shown
 * with a hardware keyboard attached, is taller.
 */
const MIN_KEYBOARD_PX = 48;
/**
 * How far from 1 the page's zoom may be and still be "not zoomed". A zoomed
 * page shows a part of itself, and what is outside that part is not under a
 * keyboard: it is reached by panning, and nothing here is right for it.
 */
const SCALE_SLACK = 0.01;
/** The gap kept between a revealed field and the keyboard, and the window's top, px. */
const REVEAL_MARGIN = 8;

/** What is read off `window.visualViewport`. */
export type ViewportLike = Pick<VisualViewport, 'height' | 'offsetTop' | 'scale' | 'addEventListener' | 'removeEventListener'>;

/** What the tracker reads the page through; a parameter for the tests. */
export interface KeyboardInsetEnv {
  root: HTMLElement;
  /** `window.visualViewport`; null in a browser without one, where there is never an inset. */
  viewport: ViewportLike | null;
  /** The layout viewport's height, CSS px (`window.innerHeight`). */
  layoutHeight(): number;
  /** The element that has the focus. */
  activeElement(): Element | null;
  /** Hear every focus that lands in the page. Returns the unsubscribe. */
  onFocusIn(fn: () => void): () => void;
  /** Hear the window change size (a rotation changes the layout viewport, not always the visual one first). */
  onWindowResize(fn: () => void): () => void;
  /** Where the inset goes besides the page: the value editors. */
  publish(px: number): void;
}

type Listener = (px: number) => void;

/**
 * The strip of the layout viewport that the keyboard covers, CSS px: what is
 * below the visual viewport's bottom edge. Zero for anything too small to be
 * a keyboard and while the page is zoomed (see the constants above).
 */
export function keyboardInsetOf(layoutHeight: number, viewport: Pick<ViewportLike, 'height' | 'offsetTop' | 'scale'>): number {
  if (Math.abs((viewport.scale || 1) - 1) > SCALE_SLACK) {
    return 0;
  }
  const covered = Math.round(layoutHeight - viewport.height - viewport.offsetTop);
  if (!Number.isFinite(covered) || covered < MIN_KEYBOARD_PX) {
    return 0;
  }
  // Never more than the window: a viewport read mid-rotation can be taller
  // than the layout it is about to get.
  return Math.min(covered, Math.max(0, Math.round(layoutHeight)));
}

/** Whether `el` is something the keyboard types into. */
function isTextEntry(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) {
    return false;
  }
  // The code editor keeps its caret in sight itself, and the field it types
  // through is an unseen one it moves about: not ours to scroll to.
  if (el.closest('.monaco-editor')) {
    return false;
  }
  if (el instanceof HTMLTextAreaElement || el.isContentEditable) {
    return true;
  }
  if (el instanceof HTMLInputElement) {
    return !['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'].includes(el.type);
  }
  return false;
}

/**
 * `current` (a computed `translate`) moved up by `by` px. Tailwind centres
 * with this property (`-translate-x-1/2`), so the lift is added to what is
 * there and never replaces it.
 */
export function liftedTranslate(current: string, by: number): string {
  const parts = current.trim().split(/\s+/).filter(part => part !== '' && part !== 'none');
  const x = parts[0] ?? '0px';
  const y = parts[1] ?? '0px';
  const z = parts[2];
  return `${x} calc(${y} - ${by}px)${z ? ` ${z}` : ''}`;
}

export class KeyboardInset {
  private value = 0;
  private started = false;
  private readonly listeners = new Set<Listener>();
  /** The menu or popover moved up to show its field, and the inline `translate` it had. */
  private lifted: { el: HTMLElement; translate: string } | null = null;

  constructor(private readonly env: KeyboardInsetEnv) {}

  /** Follow the viewport from here on. Idempotent; does nothing on a page that is not the app. */
  start(): void {
    if (this.started || !this.env.root.hasAttribute(APP_ATTR)) {
      return;
    }
    this.started = true;
    const update = () => this.update();
    // `resize` is the keyboard arriving and leaving; `scroll` is the browser
    // panning the visual viewport to a focused field, which moves the strip
    // the keyboard covers without changing its height.
    this.env.viewport?.addEventListener('resize', update);
    this.env.viewport?.addEventListener('scroll', update);
    this.env.onWindowResize(update);
    // A focus that moves from field to field with the keyboard already up.
    this.env.onFocusIn(() => {
      if (this.value > 0) {
        this.reveal();
      }
    });
    this.update();
  }

  /** The inset now, CSS px; zero with no keyboard. */
  get inset(): number {
    return this.value;
  }

  /** Called whenever the inset changes. Returns the unsubscribe. */
  onChange(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  /** Read the viewport again and publish what changed. */
  update(): void {
    const { root, viewport } = this.env;
    const next = viewport ? keyboardInsetOf(this.env.layoutHeight(), viewport) : 0;
    if (next !== this.value) {
      this.value = next;
      if (next > 0) {
        root.style.setProperty(KEYBOARD_INSET_VARIABLE, `${next}px`);
        root.setAttribute(KEYBOARD_OPEN_ATTR, '');
      } else {
        root.style.removeProperty(KEYBOARD_INSET_VARIABLE);
        root.removeAttribute(KEYBOARD_OPEN_ATTR);
      }
      this.env.publish(next);
      for (const fn of [...this.listeners]) {
        fn(next);
      }
    }
    // Also when the height did not change: the browser may have panned the
    // viewport, and what was in sight a moment ago is not now.
    if (next > 0) {
      this.reveal();
    } else {
      this.settle();
    }
  }

  /**
   * Bring the focused field out from under the keyboard.
   *
   * First by scrolling: every list the field sits in is scrolled just far
   * enough, to the part of it the keyboard leaves in sight. Only boxes that
   * scroll for the user (`overflow-y: auto` or `scroll`) are moved; a
   * `scrollIntoView` would also shift the clipped ones (`overflow: hidden`),
   * the page's own body among them, and nothing on screen scrolls those
   * back.
   *
   * Then, if the field is still covered, by moving what holds it: the
   * nearest box that floats over the page (a row menu with a Rename field, a
   * popover) goes up whole, as far as the field needs and no further than
   * the window's top. It comes back when the keyboard leaves or the focus
   * goes elsewhere. A box as tall as the window is not one of these (a
   * modal's backdrop, a docked panel): styles.css fits those above the
   * keyboard itself.
   */
  reveal(): void {
    this.settle();
    const field = this.env.activeElement();
    if (this.value <= 0 || !isTextEntry(field)) {
      return;
    }
    const layoutHeight = this.env.layoutHeight();
    const visibleTop = (this.env.viewport?.offsetTop ?? 0) + REVEAL_MARGIN;
    const visibleBottom = layoutHeight - this.value - REVEAL_MARGIN;

    for (let box = field.parentElement; box && box !== this.env.root; box = box.parentElement) {
      if (!/auto|scroll/.test(getComputedStyle(box).overflowY) || box.scrollHeight <= box.clientHeight) {
        continue;
      }
      const frame = box.getBoundingClientRect();
      const top = Math.max(frame.top, visibleTop);
      const bottom = Math.min(frame.bottom, visibleBottom);
      const at = field.getBoundingClientRect();
      if (at.bottom > bottom) {
        // Not so far that the field's own top leaves by the other end.
        box.scrollTop += Math.max(0, Math.min(at.bottom - bottom, at.top - top));
      } else if (at.top < top) {
        box.scrollTop -= top - at.top;
      }
    }

    const over = field.getBoundingClientRect().bottom - visibleBottom;
    if (over <= 0) {
      return;
    }
    const shell = floatingShellOf(field, this.env.root, layoutHeight);
    if (!shell) {
      return;
    }
    const by = Math.min(over, shell.getBoundingClientRect().top - visibleTop);
    if (by <= 0) {
      return;
    }
    this.lifted = { el: shell, translate: shell.style.translate };
    shell.style.translate = liftedTranslate(getComputedStyle(shell).translate ?? '', Math.round(by));
  }

  /** Put back what {@link reveal} moved. */
  private settle(): void {
    if (!this.lifted) {
      return;
    }
    this.lifted.el.style.translate = this.lifted.translate;
    this.lifted = null;
  }
}

/**
 * The nearest box around `field` that floats over the page (`fixed` or
 * `absolute`) and is shorter than the window, so moving it up can show the
 * field without losing the box's own top. Null when the first floating box is
 * as tall as the window: that one is laid out against the keyboard by CSS.
 */
function floatingShellOf(field: HTMLElement, root: HTMLElement, layoutHeight: number): HTMLElement | null {
  for (let box = field.parentElement; box && box !== root && box !== document.body; box = box.parentElement) {
    const position = getComputedStyle(box).position;
    if (position === 'fixed' || position === 'absolute') {
      return box.getBoundingClientRect().height < layoutHeight - 1 ? box : null;
    }
  }
  return null;
}

let shared: KeyboardInset | null = null;

/**
 * The page's own tracker, started if the page is the app's; null where there
 * is no page (a module loaded outside a browser).
 */
function tracker(): KeyboardInset | null {
  if (!shared && typeof document !== 'undefined' && typeof window !== 'undefined') {
    shared = new KeyboardInset({
      root: document.documentElement,
      viewport: window.visualViewport ?? null,
      layoutHeight: () => window.innerHeight,
      activeElement: () => document.activeElement,
      onFocusIn: (fn) => {
        document.addEventListener('focusin', fn);
        return () => document.removeEventListener('focusin', fn);
      },
      onWindowResize: (fn) => {
        window.addEventListener('resize', fn);
        return () => window.removeEventListener('resize', fn);
      },
      publish: setValueEntryBottomInset,
    });
  }
  // Again at each call, as ui/density.ts does: a page marked after this
  // module loaded is picked up then.
  shared?.start();
  return shared;
}

/** How many CSS px of the bottom of the window the keyboard covers now. */
export function keyboardInset(): number {
  return tracker()?.inset ?? 0;
}

/** Called whenever the keyboard's inset changes. Returns the unsubscribe. */
export function onKeyboardInsetChange(fn: Listener): () => void {
  return tracker()?.onChange(fn) ?? (() => {});
}

// Started as this module loads, where the page is the app's: nothing has to
// remember to switch it on, and the first field focused is already followed.
tracker();
