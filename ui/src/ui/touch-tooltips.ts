import { lastPointerKind, onPointerKindChange, type PointerKind } from '../input/pointer-kind';
import { onLongPress } from './long-press';

/**
 * Tooltips under a finger.
 *
 * The chrome's tooltips are shown by `:hover`: daisyUI's (`tooltip` with a
 * `data-tip`: the panel rail, the workspace frames) and the tips the sketch
 * tools and the constraint bar hang under their buttons (`group-hover:`). A
 * finger has no hover, but a browser gives it one all the same: the element
 * it tapped stays `:hover` until the next tap lands elsewhere. So a tap on a
 * rail button opened the panel and left "Feature tree" standing beside the
 * button for as long as the user worked in that panel.
 *
 * Two things here, both for a finger only:
 *
 * - While the pointer in use is a finger, `<html>` says so
 *   ({@link TOUCH_POINTER_ATTR}) and styles.css shows no tooltip for a hover.
 *   The moment a mouse or a pen moves, it is taken back and hover works as
 *   it always did: a laptop with a touch screen loses nothing.
 * - A long press on a control reads its tooltip, which is what a hover was
 *   for ({@link holdTooltipOnLongPress}): it shows while the finger rests,
 *   stays a moment after the lift, and that press does not also press the
 *   control.
 *
 * A pen is left with its hover. One that hovers above the glass behaves as a
 * mouse does; one that does not (an older tablet's) leaves a tooltip up
 * after a tap the way a finger did, until it taps elsewhere.
 *
 * Only on the app's own pages (`data-fluidcad-app`), like every mark this
 * code puts on `<html>`.
 */

export const TOUCH_POINTER_ATTR = 'data-touch-pointer';

/** On the `<html>` of a page that is the app (see ui/density.ts). */
const APP_ATTR = 'data-fluidcad-app';
/** daisyUI's own switch for a tooltip that shows whatever the pointer does. */
const OPEN_CLASS = 'tooltip-open';
/** How long a tooltip read by a long press stays after the lift, ms: time to finish reading it. */
export const TOOLTIP_LINGER_MS = 1500;

function mark(kind: PointerKind): void {
  if (typeof document === 'undefined') {
    return;
  }
  const root = document.documentElement;
  if (root.hasAttribute(APP_ATTR)) {
    root.toggleAttribute(TOUCH_POINTER_ATTR, kind === 'touch');
  }
}

/**
 * Show `host`'s daisyUI tooltip for a long press of a finger or a pen on it,
 * until the pointer lifts and {@link TOOLTIP_LINGER_MS} more. `host` is the
 * element that wears `tooltip`. Returns the detach.
 *
 * The press is answered by the tooltip, so its click never reaches the
 * control (`onLongPress` drops it): reading a button's name does not press
 * the button.
 */
export function holdTooltipOnLongPress(host: HTMLElement): () => void {
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  let unwatchLift: (() => void) | null = null;
  const close = () => {
    if (closeTimer !== null) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
    unwatchLift?.();
    unwatchLift = null;
    host.classList.remove(OPEN_CLASS);
  };
  const detach = onLongPress(host, () => {
    // Nothing to read: the press is the control's own, click and all.
    if (!host.dataset.tip) {
      return false;
    }
    close();
    host.classList.add(OPEN_CLASS);
    const onLift = () => {
      unwatchLift?.();
      unwatchLift = null;
      closeTimer = setTimeout(close, TOOLTIP_LINGER_MS);
    };
    window.addEventListener('pointerup', onLift, true);
    window.addEventListener('pointercancel', onLift, true);
    unwatchLift = () => {
      window.removeEventListener('pointerup', onLift, true);
      window.removeEventListener('pointercancel', onLift, true);
    };
    return close;
  });
  return () => {
    detach();
    close();
  };
}

// Followed as this module loads: the mark is on the page before the first
// tap can leave a tooltip behind.
if (typeof document !== 'undefined') {
  mark(lastPointerKind());
  onPointerKindChange(mark);
}
