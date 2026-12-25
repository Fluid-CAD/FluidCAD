import { ICON_SCROLL_LEFT, ICON_SCROLL_RIGHT } from '../icons';

/** One arrow click travels this fraction of the visible width. */
const PAGE_FRACTION = 0.8;
/** Sub-pixel slack, so a rounding remainder never reads as "there is more". */
const EPSILON = 1;
/** Pixels per notch for wheels that report line deltas (`DOM_DELTA_LINE`). */
const PIXELS_PER_LINE = 40;
/**
 * How far a press travels sideways before it is a drag of the bar and no
 * longer a tap on a button, by what is pressing: a fingertip rolls as it
 * lands and lifts, a pen's tip much less.
 */
const TOUCH_SLOP_PX = 8;
const PEN_SLOP_PX = 4;
/**
 * The click a browser sends for a press arrives right after its lift; past
 * this many milliseconds a click is somebody's own (a key on a focused
 * button, a tool run from Quick Find) and is never taken for a drag's.
 */
const CLICK_AFTER_DRAG_MS = 400;
/**
 * What a press inside the bar may land on that takes a sideways drag for
 * itself: a text field (the drag moves its caret), and anything that turned
 * the browser's own touch handling off (`touch-none`) because it follows the
 * pointer on its own account.
 */
const OWN_DRAG = 'input, textarea, select, [contenteditable], .touch-none';
/**
 * Set by a `touch-none` element that follows the pointer only once a finger
 * or a pen has rested on it, as a file tab does to be reordered: a sideways
 * move before that is the bar's, or a strip of such elements could never be
 * scrolled by the drag that scrolls every other bar.
 */
export const DRAG_ONCE_HELD_ATTRIBUTE = 'data-drag-once-held';
/** Set by such an element from the moment it does follow the pointer until it lets go. */
export const DRAGGING_ATTRIBUTE = 'data-dragging';

/**
 * The slop of a pointer that drags a bar, null for one that does not. A
 * mouse does not: it has the wheel and the arrows, a mouse drag never
 * scrolled a bar, and it must not start to.
 */
export function panSlopPx(pointerType: string): number | null {
  if (pointerType === 'touch') {
    return TOUCH_SLOP_PX;
  }
  return pointerType === 'pen' ? PEN_SLOP_PX : null;
}

// Opaque, so the tools scrolling underneath do not bleed through the chip.
const ARROW_BASE =
  'btn btn-circle btn-sm absolute top-1/2 -translate-y-1/2 z-10 '
  + 'bg-base-300 border border-base-content/20 text-base-content/80 shadow-lg';

export interface ToolbarScrollerOptions {
  /** What the arrows' accessible names say they scroll. Default: `tools`. */
  noun?: string;
  /**
   * Arrows against the very ends of the bar instead of a step in from them,
   * for a bar with no padding of its own: any step in would leave a sliver of
   * the scrolled content showing past the arrow.
   */
  flush?: boolean;
}

/** A finger's or a pen's press on the bar, from its landing to its lift. */
type Pan = {
  pointerId: number;
  /** What the press landed on. */
  target: EventTarget | null;
  /** Where the drag is measured from: the landing, then the edge of the slop on the side it was crossed. */
  startX: number;
  /** The bar's offset at that point. */
  startOffset: number;
  slop: number;
  /** Past the slop: the bar follows the pointer, and the lift is not a tap. */
  active: boolean;
};

/**
 * Horizontal scrolling for the {@link Navbar}. The tool groups sit on a track
 * inside a clipped viewport, and two arrows float over the ends of the bar,
 * each shown only while there is something to scroll to in its direction — so
 * on a window wide enough for every tool the bar looks exactly as it always
 * did.
 *
 * A wheel scrolls it, the arrows page it, and a finger or a pen drags it:
 * with no hover to find a 32 px arrow by and no wheel, a sideways drag on
 * the tools is the only thing a tablet has that reads as scrolling.
 *
 * The viewport clips with `overflow-x: clip` instead of scrolling with
 * `overflow-x: auto`, because a scroll container would also clip *vertically*
 * (CSS forces `overflow-y: visible` to `auto` alongside a scrolling axis) and
 * cut off everything the toolbar hangs below itself: button tooltips, the
 * Rectangle options menu. `clip` beside `visible` is
 * the one combination that leaves the vertical axis unclipped, which makes the
 * scroll offset ours to own — a relative `left` on the track.
 */
export class ToolbarScroller {
  /** Where the bar's content lives: the group hosts and their dividers. */
  readonly track: HTMLDivElement;

  private readonly viewport: HTMLDivElement;
  private readonly prevArrow: HTMLButtonElement;
  private readonly nextArrow: HTMLButtonElement;
  /** How far the track is pulled left of its resting position, in pixels. */
  private offset = 0;
  /** The largest useful offset: the width the track overruns the viewport by. */
  private maxOffset = 0;
  private pendingMeasure = 0;
  /** Resolves the item to bring into view on the next measure, if it sits outside the viewport. */
  private pendingReveal: (() => HTMLElement | null) | null = null;
  /** The finger or pen now pressing the bar, if one is. */
  private pan: Pan | null = null;
  /** When the last drag was lifted (an event `timeStamp`): the click that lift sends is not a button's. */
  private panEndedAt = -Infinity;

  constructor(bar: HTMLElement, options: ToolbarScrollerOptions = {}) {
    // `touch-pan-y` leaves a finger's sideways movement to the drag below:
    // with the default the browser claims the first few pixels of it for a
    // pan of the page (which has nowhere to go) and cancels the pointer.
    // Said here and not left to the bar, so the scroller drags wherever it is
    // mounted. Up and down stays the browser's, as it is everywhere else.
    this.viewport = document.createElement('div');
    this.viewport.className = 'flex-1 min-w-0 overflow-x-clip overflow-y-visible touch-pan-y';

    // `w-max` keeps the track at its natural width inside the narrower
    // viewport (that overrun is what there is to scroll); `relative` + `left`
    // moves it without the stacking context a transform would introduce.
    this.track = document.createElement('div');
    this.track.className = 'relative flex items-center w-max transition-[left] ease-out';
    this.viewport.appendChild(this.track);
    bar.appendChild(this.viewport);

    this.prevArrow = this.addArrow(bar, -1, options);
    this.nextArrow = this.addArrow(bar, 1, options);

    bar.addEventListener('wheel', this.onWheel, { passive: false });
    // On the viewport, not the bar: the arrows float over the bar's ends
    // beside it, and a press on one is that arrow's.
    this.viewport.addEventListener('pointerdown', this.onPointerDown);
    this.viewport.addEventListener('lostpointercapture', this.onPointerLost);
    // Capturing, to stand between the click and the button it is headed for.
    this.viewport.addEventListener('click', this.onClickCapture, true);
    // Both sides of the comparison move on their own: the viewport with the
    // window, the track as groups and buttons come and go.
    const resize = new ResizeObserver(() => this.scheduleMeasure());
    resize.observe(this.viewport);
    resize.observe(this.track);
  }

  /**
   * Whether a finger or a pen is dragging the bar now. What times a held
   * press on something in the bar asks this before it answers: a press that
   * became a drag of the bar is no longer held on anything.
   */
  get panning(): boolean {
    return this.pan?.active === true;
  }

  /** Re-measure after the bar's contents changed. */
  refresh(): void {
    this.scheduleMeasure();
  }

  /** Re-measure and return to the start — the bar is showing a new tool set. */
  reset(): void {
    this.offset = 0;
    this.scheduleMeasure();
  }

  /**
   * Scroll the least distance that brings `item` (a child of the track) fully
   * into the viewport. Nothing moves when it is already visible, so a user who
   * scrolled the bar by hand keeps their place unless the item they need is
   * off-screen. Deferred to the next measure, which is when the layout the
   * item was just rendered into is settled enough to read.
   *
   * A resolver instead of an element survives a track rebuilt before that
   * measure (two renders in one tick): it is asked for the item as it stands
   * then, so the reveal lands on the element in the document rather than on
   * the detached one the first render made.
   */
  reveal(item: HTMLElement | (() => HTMLElement | null)): void {
    this.pendingReveal = typeof item === 'function' ? item : () => item;
    this.scheduleMeasure();
  }

  private addArrow(
    bar: HTMLElement,
    direction: -1 | 1,
    { noun = 'tools', flush = false }: ToolbarScrollerOptions,
  ): HTMLButtonElement {
    const back = direction < 0;
    const arrow = document.createElement('button');
    const edge = flush ? (back ? 'left-0' : 'right-0') : (back ? 'left-1' : 'right-1');
    arrow.className = `${ARROW_BASE} ${edge} hidden`;
    arrow.setAttribute('aria-label', `Scroll ${noun} ${back ? 'left' : 'right'}`);
    arrow.innerHTML = `<span class="[&>svg]:size-4">${back ? ICON_SCROLL_LEFT : ICON_SCROLL_RIGHT}</span>`;
    arrow.addEventListener('click', () => this.page(direction));
    bar.appendChild(arrow);
    return arrow;
  }

  /**
   * Coalesce measurement into one pass per frame: resize notifications arrive
   * in bursts (a window resize moves the viewport, and the track's own reflow
   * follows), and measuring straight from the observer callback would read a
   * layout that same batch is still settling.
   */
  private scheduleMeasure(): void {
    if (this.pendingMeasure) {
      return;
    }
    this.pendingMeasure = requestAnimationFrame(() => {
      this.pendingMeasure = 0;
      this.measure();
    });
  }

  private measure(): void {
    this.maxOffset = Math.max(0, this.track.scrollWidth - this.viewport.clientWidth);
    const reveal = this.pendingReveal?.() ?? null;
    this.pendingReveal = null;
    if (reveal && reveal.parentElement === this.track) {
      this.scrollTo(this.offsetRevealing(reveal), true);
      return;
    }
    // Re-apply the current offset so a viewport that just grew (or content
    // that just shrank) pulls the track back into range.
    this.scrollTo(this.offset, false);
  }

  /**
   * The offset closest to the current one at which `item` is wholly inside
   * the viewport. The track is the item's offset parent, and `offsetLeft` is
   * measured before the track's own `left` is applied, so it reads as a
   * position on the unscrolled track.
   */
  private offsetRevealing(item: HTMLElement): number {
    const start = item.offsetLeft;
    const end = start + item.offsetWidth;
    const visibleWidth = this.viewport.clientWidth;
    if (start < this.offset) {
      return start;
    }
    if (end > this.offset + visibleWidth) {
      return end - visibleWidth;
    }
    return this.offset;
  }

  private page(direction: -1 | 1): void {
    this.scrollTo(this.offset + direction * this.viewport.clientWidth * PAGE_FRACTION, true);
  }

  /** Move the track, clamped to the scrollable range, and sync the arrows. */
  private scrollTo(target: number, animate: boolean): void {
    this.offset = Math.round(Math.min(Math.max(target, 0), this.maxOffset));
    this.track.style.transitionDuration = animate ? '180ms' : '0s';
    this.track.style.left = `${-this.offset}px`;
    this.prevArrow.classList.toggle('hidden', this.offset <= EPSILON);
    this.nextArrow.classList.toggle('hidden', this.offset >= this.maxOffset - EPSILON);
  }

  /**
   * A wheel over the bar scrolls it. Trackpads report a sideways gesture on
   * `deltaX` while a plain mouse only ever reports `deltaY`, so whichever axis
   * moved further drives the one direction this bar can go.
   */
  private readonly onWheel = (event: WheelEvent): void => {
    if (this.maxOffset <= EPSILON) {
      return;
    }
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (delta === 0) {
      return;
    }
    event.preventDefault();
    this.scrollTo(this.offset + delta * this.wheelStep(event.deltaMode), false);
  };

  /** Wheel deltas arrive in pixels, lines or pages depending on the device. */
  private wheelStep(deltaMode: number): number {
    if (deltaMode === WheelEvent.DOM_DELTA_LINE) {
      return PIXELS_PER_LINE;
    }
    if (deltaMode === WheelEvent.DOM_DELTA_PAGE) {
      return this.viewport.clientWidth * PAGE_FRACTION;
    }
    return 1;
  }

  /**
   * A finger or a pen landed on the bar: watch where it goes. Nothing moves
   * yet, and nothing is taken from the button under it: a press that lifts
   * inside the slop is that button's tap, exactly as before.
   *
   * The moves are heard on the window, as a tab's reorder hears its own: a
   * pen that slides off the bar before the slop is crossed is still followed.
   */
  private readonly onPointerDown = (event: PointerEvent): void => {
    // A new press: the click the last drag was waiting for is not coming.
    this.panEndedAt = -Infinity;
    const slop = panSlopPx(event.pointerType);
    // Only the pen's tip drags: its barrel button and its eraser are other buttons.
    if (slop === null || event.button !== 0 || this.maxOffset <= EPSILON) {
      return;
    }
    if (this.pan) {
      // A second finger while the first drags the bar is not a second drag.
      if (this.pan.active) {
        return;
      }
      this.endPan();
    }
    if (this.ownsDrag(event.target)) {
      return;
    }
    this.pan = {
      pointerId: event.pointerId,
      target: event.target,
      startX: event.clientX,
      startOffset: this.offset,
      slop,
      active: false,
    };
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerCancel);
  };

  /**
   * Whether a press on `target` belongs to something in the bar that drags
   * on its own account ({@link OWN_DRAG}). What drags only once held
   * ({@link DRAG_ONCE_HELD_ATTRIBUTE}) owns the press from the moment it says
   * it is dragging, and not before.
   */
  private ownsDrag(target: EventTarget | null): boolean {
    const owner = target instanceof Element ? target.closest(OWN_DRAG) : null;
    if (owner === null || !this.viewport.contains(owner)) {
      return false;
    }
    return !owner.hasAttribute(DRAG_ONCE_HELD_ATTRIBUTE) || owner.hasAttribute(DRAGGING_ATTRIBUTE);
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    const pan = this.pan;
    if (!pan || event.pointerId !== pan.pointerId) {
      return;
    }
    if (!pan.active) {
      const travelled = event.clientX - pan.startX;
      if (Math.abs(travelled) < pan.slop) {
        return;
      }
      // What the press landed on took the drag while it rested there.
      if (this.ownsDrag(pan.target)) {
        this.endPan();
        return;
      }
      pan.active = true;
      // Measured from the edge of the slop, not from the landing: the bar
      // does not jump the slop to catch up with the finger, and loses no
      // more than the slop however far the move that crossed it went.
      pan.startX += Math.sign(travelled) * pan.slop;
      pan.startOffset = this.offset;
      // Capture keeps the moves coming wherever the pointer goes, and has
      // the browser send the lift's click here instead of to the button the
      // press began on. The window listeners cover a browser without it.
      try {
        this.viewport.setPointerCapture(pan.pointerId);
      } catch {
        // Not every environment implements capture.
      }
    }
    // The content follows the finger, so the offset runs against it.
    this.scrollTo(pan.startOffset - (event.clientX - pan.startX), false);
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    const pan = this.pan;
    if (!pan || event.pointerId !== pan.pointerId) {
      return;
    }
    if (pan.active) {
      this.panEndedAt = event.timeStamp;
    }
    this.endPan();
  };

  /**
   * The browser took the pointer back (it read the gesture as its own, or a
   * palm was rejected): the drag is over and the bar stays where it got to.
   * No click follows a cancelled press, so there is none to wait for.
   */
  private readonly onPointerCancel = (event: PointerEvent): void => {
    if (event.pointerId === this.pan?.pointerId) {
      this.endPan();
    }
  };

  /**
   * Capture went without a lift or a cancel being heard first: the same
   * ending. Only the viewport's own loss counts: the event bubbles, and the
   * button a finger landed on loses the capture the browser gave it at the
   * very moment the drag takes it over.
   */
  private readonly onPointerLost = (event: PointerEvent): void => {
    if (event.target === this.viewport && event.pointerId === this.pan?.pointerId) {
      this.endPan();
    }
  };

  private endPan(): void {
    const pan = this.pan;
    if (!pan) {
      return;
    }
    this.pan = null;
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerCancel);
    try {
      this.viewport.releasePointerCapture(pan.pointerId);
    } catch {
      // Never captured, or the environment has no capture at all.
    }
  }

  /**
   * The click that ends a drag is not a click on the button the drag began
   * on (or ended on): it goes no further. Only the one click, and only right
   * after the lift, so a click from anything else is never swallowed.
   */
  private readonly onClickCapture = (event: MouseEvent): void => {
    if (event.timeStamp - this.panEndedAt > CLICK_AFTER_DRAG_MS) {
      return;
    }
    this.panEndedAt = -Infinity;
    event.preventDefault();
    event.stopPropagation();
  };
}
