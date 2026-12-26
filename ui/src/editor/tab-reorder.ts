/**
 * Drag-to-reorder for the file tabs.
 *
 * Pointer events rather than HTML5 drag-and-drop: the native API paints its
 * own ghost, reports no pointer position on `drag` in Firefox and does nothing
 * on touch. Here the pressed tab follows the pointer with a transform while
 * the DOM order updates live underneath it — a tab is moved into the slot
 * whose midpoint the pointer has crossed, exactly as a browser's tab strip
 * behaves — and the new order is reported once on release.
 *
 * A mouse drags a tab from its first few pixels. A finger or a pen has to
 * hold it still first: the strip scrolls under a sideways drag
 * ({@link ToolbarScroller}), and with no wheel and no hover that drag is the
 * only way a tablet has to reach a tab that is out of view. So a move before
 * the hold is over is the strip's, and the tab lifts — it takes the look of
 * a dragged tab — once it is.
 *
 * The hold is not timed here. A press held on a tab is also the press that
 * asks for the tab's menu, and the two are one moment: the strip times it
 * once (`ui/long-press.ts`) and says when it is over ({@link TabReorder.lift}).
 * The tab then rests lifted where it is until the pointer leaves its slop,
 * which is when the menu gives way to the drag
 * ({@link TabReorderHandlers.onCarry}).
 *
 * Owns no tab state: the strip re-renders from its owner after
 * {@link TabReorderHandlers.onReorder}, so the live DOM shuffle is only ever a
 * preview of what the owner is about to confirm.
 */
import { DRAGGING_ATTRIBUTE, DRAG_ONCE_HELD_ATTRIBUTE, panSlopPx } from '../ui/navbar/toolbar-scroller';

export interface TabReorderHandlers {
  /** The strip's keys in their new order. Only fires when the order changed. */
  onReorder(keys: string[]): void;
  /**
   * A tab that was lifted by a held press has begun to travel: from here on
   * the press is a drag, and whatever the hold opened beside the tab is in
   * its way. Fires once a press, and never for a mouse.
   */
  onCarry?(): void;
}

/** A mouse press that travels this far starts a drag; anything shorter is a click. */
const DRAG_THRESHOLD_PX = 4;

const DRAGGING_CLASSES = ['shadow-lg', 'opacity-80', 'z-10'];

type Drag = {
  el: HTMLElement;
  pointerId: number;
  startX: number;
  startY: number;
  /** Where inside the tab the pointer grabbed it, so the tab doesn't jump to the cursor. */
  grabOffsetX: number;
  translate: number;
  active: boolean;
  /**
   * How far a finger's or a pen's press may stray and still count as held
   * still: the strip's own pan slop, so the move that starts the pan is also
   * the move that gives the reorder up. Null for a mouse, which has no hold.
   */
  slop: number | null;
  /**
   * Where a finger's or a pen's press is on its way to a drag: `waiting` for
   * its hold to be over, `resting` once lifted and not yet moved, `carried`
   * from the move that takes the tab along. A mouse's is `carried` from the
   * start: its only wait is the few pixels of {@link DRAG_THRESHOLD_PX}.
   */
  stage: 'waiting' | 'resting' | 'carried';
  /** The order at press time, restored if the gesture is cancelled. */
  original: HTMLElement[];
};

export class TabReorder {
  private drag: Drag | null = null;
  /** Set when a drag just ended — the click that follows it is not a tab click. */
  private clickSuppressed = false;

  constructor(private readonly track: HTMLElement, private readonly handlers: TabReorderHandlers) {}

  /** Make `el` draggable within the track under `key`. */
  attach(el: HTMLElement, key: string): void {
    el.dataset.tabKey = key;
    // `touch-none`: once lifted the tab follows the finger wherever it goes,
    // and a drift up or down must not become the browser's pan and cancel
    // the pointer. The strip's scroller leaves `touch-none` elements their
    // own drags, so the tab also says that it claims one only once held.
    el.classList.add('touch-none');
    el.setAttribute(DRAG_ONCE_HELD_ATTRIBUTE, '');
    el.addEventListener('pointerdown', (event) => this.onPointerDown(event, el));
  }

  /**
   * Whether the click now being handled is the tail of a drag. Reading it
   * clears it, so the next real click goes through.
   */
  consumeClick(): boolean {
    const suppressed = this.clickSuppressed;
    this.clickSuppressed = false;
    return suppressed;
  }

  /** Whether a finger or a pen is pressing `el` and has held still so far: its hold is still running. */
  holds(el: HTMLElement): boolean {
    return this.drag?.el === el && this.drag.stage === 'waiting';
  }

  /**
   * The press on `el` has been held long enough: the tab lifts, and is the
   * pointer's from here on. False, and nothing lifts, when no press is
   * waiting on `el` any more: it moved off (the strip pans, or the tap
   * slid), was cancelled, or was never this class's (a press on the close
   * button, in the rename field).
   */
  lift(el: HTMLElement): boolean {
    const drag = this.drag;
    if (!drag || drag.el !== el || drag.stage !== 'waiting') {
      return false;
    }
    drag.stage = 'resting';
    this.activate(drag);
    return true;
  }

  /**
   * The press that lifted `el` was a tap, or a swipe, after all: its lift was
   * heard too late (`HeldAnswer`). The tab goes back to its slot, and the
   * click that follows is a tab click.
   */
  putBack(el: HTMLElement): void {
    const drag = this.drag;
    if (!drag || drag.el !== el || drag.slop === null) {
      return;
    }
    if (drag.stage === 'carried') {
      this.restoreOrder(drag);
    }
    this.finish(drag);
  }

  private onPointerDown(event: PointerEvent, el: HTMLElement): void {
    this.clickSuppressed = false;
    if (event.button !== 0 || this.drag) {
      return;
    }
    // A press on the close button, or inside a rename field, is theirs.
    const target = event.target as HTMLElement;
    if (target.closest('button, input')) {
      return;
    }
    const slop = panSlopPx(event.pointerType);
    this.drag = {
      el,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      grabOffsetX: event.clientX - el.getBoundingClientRect().left,
      translate: 0,
      active: false,
      slop,
      stage: slop === null ? 'carried' : 'waiting',
      original: this.tabs(),
    };
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerCancel);
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }
    if (drag.stage !== 'carried') {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < (drag.slop ?? 0)) {
        // A fingertip rolling where it rests.
        return;
      }
      if (drag.stage === 'waiting') {
        // Moved before the hold was over: a swipe along the strip, or a tap
        // that slid. Either way not a reorder, and the press is left alone.
        this.finish(drag);
        return;
      }
      drag.stage = 'carried';
      this.handlers.onCarry?.();
    }
    if (!drag.active) {
      if (Math.abs(event.clientX - drag.startX) < DRAG_THRESHOLD_PX) {
        return;
      }
      this.activate(drag);
    }
    event.preventDefault();
    this.placeInSlot(drag, event.clientX);
    // The tab rides with the pointer: its slot moved with the DOM, so the
    // offset is measured from wherever the slot now is.
    const slotLeft = drag.el.getBoundingClientRect().left - drag.translate;
    drag.translate = event.clientX - drag.grabOffsetX - slotLeft;
    drag.el.style.transform = `translateX(${drag.translate}px)`;
  };

  private activate(drag: Drag): void {
    drag.active = true;
    drag.el.classList.add(...DRAGGING_CLASSES);
    drag.el.setAttribute(DRAGGING_ATTRIBUTE, '');
    drag.el.style.cursor = 'grabbing';
    // Capture keeps the moves coming when the pointer leaves the window;
    // the window listeners above already cover a browser without it.
    try {
      drag.el.setPointerCapture(drag.pointerId);
    } catch {
      // Not every environment implements capture.
    }
  }

  /** Move the dragged tab before the first sibling whose midpoint the pointer hasn't passed. */
  private placeInSlot(drag: Drag, clientX: number): void {
    const siblings = this.tabs().filter((tab) => tab !== drag.el);
    const next = siblings.find((tab) => {
      const rect = tab.getBoundingClientRect();
      return clientX < rect.left + rect.width / 2;
    });
    if (next) {
      if (drag.el.nextElementSibling !== next) {
        this.track.insertBefore(drag.el, next);
      }
    } else if (this.track.lastElementChild !== drag.el) {
      this.track.appendChild(drag.el);
    }
  }

  private readonly onPointerUp = (event: PointerEvent): void => {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }
    const wasActive = drag.active;
    this.finish(drag);
    if (!wasActive) {
      return;
    }
    // Also for a tab that was lifted and put back where it was: the press
    // was a hold, and its click opens nothing.
    this.clickSuppressed = true;
    const keys = this.tabs().map((tab) => tab.dataset.tabKey!);
    const before = drag.original.map((tab) => tab.dataset.tabKey!);
    if (keys.some((key, index) => key !== before[index])) {
      this.handlers.onReorder(keys);
    }
  };

  private readonly onPointerCancel = (event: PointerEvent): void => {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }
    if (drag.active) {
      this.restoreOrder(drag);
    }
    this.finish(drag);
  };

  private restoreOrder(drag: Drag): void {
    for (const tab of drag.original) {
      this.track.appendChild(tab);
    }
  }

  private finish(drag: Drag): void {
    this.drag = null;
    drag.el.removeAttribute(DRAGGING_ATTRIBUTE);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerCancel);
    drag.el.classList.remove(...DRAGGING_CLASSES);
    drag.el.style.cursor = '';
    drag.el.style.transform = '';
    try {
      drag.el.releasePointerCapture(drag.pointerId);
    } catch {
      // Never captured, or the environment has no capture at all.
    }
  }

  private tabs(): HTMLElement[] {
    return Array.from(this.track.children).filter(
      (child): child is HTMLElement => child instanceof HTMLElement && child.dataset.tabKey !== undefined,
    );
  }
}
