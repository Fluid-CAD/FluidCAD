// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DRAGGING_ATTRIBUTE, DRAG_ONCE_HELD_ATTRIBUTE, ToolbarScroller } from '../src/ui/navbar/toolbar-scroller';

// The bar a finger or a pen can drag:
// the tool navbar and the editor's tab strip scrolled by wheel and by two
// 32 px arrows only, which is nothing a tablet has. A sideways drag past a
// slop now pans the strip; a tap is still the button's, a mouse drag still
// does nothing, and something in the bar that drags on its own account (a
// text field, a tab once a hold has lifted it) keeps its drag.

// The scroller measures itself through ResizeObserver, which jsdom doesn't ship.
beforeAll(() => {
  (globalThis as any).ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
});

const VIEWPORT_WIDTH = 300;
const TRACK_WIDTH = 1000;

const mounted: HTMLElement[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  for (const el of mounted) {
    el.remove();
  }
  mounted.length = 0;
});

type Harness = {
  viewport: HTMLElement;
  track: HTMLElement;
  /** Three tools on the strip, each counting its clicks. */
  buttons: HTMLButtonElement[];
  clicks: ReturnType<typeof vi.fn>[];
  /** The strip's offset: how far its content is pulled left, in px. */
  offset(): number;
};

/** A bar with 1000 px of tools in a 300 px viewport — jsdom has no layout, so both are given. */
function mount(trackWidth = TRACK_WIDTH): Harness {
  const rafs: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => rafs.push(cb));
  const bar = document.createElement('div');
  document.body.appendChild(bar);
  mounted.push(bar);
  const scroller = new ToolbarScroller(bar);
  const track = scroller.track;
  const viewport = track.parentElement!;
  Object.defineProperty(viewport, 'clientWidth', { get: () => VIEWPORT_WIDTH });
  Object.defineProperty(track, 'scrollWidth', { get: () => trackWidth });
  const clicks = [vi.fn(), vi.fn(), vi.fn()];
  const buttons = clicks.map((onClick) => {
    const button = document.createElement('button');
    button.addEventListener('click', onClick);
    track.appendChild(button);
    return button;
  });
  scroller.refresh();
  rafs.splice(0).forEach((cb) => cb(0));
  return { viewport, track, buttons, clicks, offset: () => 0 - parseFloat(track.style.left) };
}

type PointerKind = 'touch' | 'pen' | 'mouse';

/** One pointer event as a browser sends it: bubbling, of a kind, from one pointer. */
function pointer(
  type: string,
  target: EventTarget,
  clientX: number,
  pointerType: PointerKind,
  init: PointerEventInit & { timeStamp?: number } = {},
): PointerEvent {
  const { timeStamp, ...rest } = init;
  const event = new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 7, pointerType, clientX, clientY: 20, ...rest });
  if (timeStamp !== undefined) {
    Object.defineProperty(event, 'timeStamp', { value: timeStamp });
  }
  target.dispatchEvent(event);
  return event;
}

/** A press on `target` at `from`, moved through each of `via`, lifted at the last of them. Moves and the lift arrive on the window, as they do once the pointer has left the bar. */
function drag(target: EventTarget, from: number, via: number[], pointerType: PointerKind, init: PointerEventInit & { timeStamp?: number } = {}): void {
  pointer('pointerdown', target, from, pointerType, init);
  for (const x of via) {
    pointer('pointermove', window, x, pointerType, init);
  }
  pointer('pointerup', window, via[via.length - 1], pointerType, init);
}

/** The click a browser sends after a lift, at `timeStamp` ms. */
function click(target: EventTarget, timeStamp?: number): MouseEvent {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true });
  if (timeStamp !== undefined) {
    Object.defineProperty(event, 'timeStamp', { value: timeStamp });
  }
  target.dispatchEvent(event);
  return event;
}

describe('ToolbarScroller drag panning', () => {
  it('leaves a finger\'s sideways movement to itself: the browser pans only up and down on it', () => {
    const h = mount();
    expect(h.viewport.classList.contains('touch-pan-y')).toBe(true);
  });

  it('a finger dragging sideways pans the strip, from the edge of the slop', () => {
    const h = mount();
    pointer('pointerdown', h.buttons[0], 200, 'touch');
    // Inside the 8 px slop nothing moves: this may still be a tap.
    pointer('pointermove', window, 193, 'touch');
    expect(h.offset()).toBe(0);
    // Crossing it starts the drag there, without a jump to catch up with the 8 px.
    pointer('pointermove', window, 192, 'touch');
    expect(h.offset()).toBe(0);
    // The content follows the finger: 42 px left of the crossing, 42 px scrolled.
    pointer('pointermove', window, 150, 'touch');
    expect(h.offset()).toBe(42);
    expect(h.track.style.transitionDuration).toBe('0s');
    // And back the other way, past where it began: clamped at the start.
    pointer('pointermove', window, 260, 'touch');
    expect(h.offset()).toBe(0);
    pointer('pointerup', window, 260, 'touch');
  });

  it('loses the slop and no more, however far the move that crosses it goes', () => {
    const h = mount();
    // A fast finger: the first move the browser reports is already 60 px out.
    drag(h.buttons[0], 200, [140], 'touch');
    expect(h.offset()).toBe(52);
    // The same to the right, from where that left the strip.
    drag(h.buttons[0], 100, [130], 'touch');
    expect(h.offset()).toBe(30);
  });

  it('stops at the far end, and a drag that starts scrolled carries on from there', () => {
    const h = mount();
    drag(h.buttons[0], 290, [282, 82], 'touch');
    expect(h.offset()).toBe(200);
    drag(h.buttons[1], 290, [282, 182], 'touch');
    expect(h.offset()).toBe(300);
    // 700 px is all there is past the viewport.
    drag(h.buttons[1], 290, [282, -900], 'touch');
    expect(h.offset()).toBe(TRACK_WIDTH - VIEWPORT_WIDTH);
  });

  it('a pen drags it too, past a smaller slop', () => {
    const h = mount();
    pointer('pointerdown', h.buttons[0], 200, 'pen');
    pointer('pointermove', window, 197, 'pen');
    expect(h.offset()).toBe(0);
    pointer('pointermove', window, 196, 'pen');
    pointer('pointermove', window, 166, 'pen');
    expect(h.offset()).toBe(30);
    pointer('pointerup', window, 166, 'pen');
  });

  it('only the pen\'s tip drags: its barrel button and its eraser do not', () => {
    const h = mount();
    drag(h.buttons[0], 200, [150, 100], 'pen', { button: 2 });
    drag(h.buttons[0], 200, [150, 100], 'pen', { button: 5 });
    expect(h.offset()).toBe(0);
  });

  it('a mouse drag never pans: a mouse has the wheel and the arrows', () => {
    const h = mount();
    drag(h.buttons[0], 200, [150, 50], 'mouse');
    expect(h.offset()).toBe(0);
    // The click that ends a mouse's press on a button is that button's, however far the mouse went meanwhile.
    click(h.buttons[0]);
    expect(h.clicks[0]).toHaveBeenCalledTimes(1);
  });

  it('a tap is still the button\'s: a press that lifts inside the slop moves nothing and keeps its click', () => {
    const h = mount();
    drag(h.buttons[1], 200, [203, 196], 'touch', { timeStamp: 1000 });
    expect(h.offset()).toBe(0);
    const tapped = click(h.buttons[1], 1010);
    expect(h.clicks[1]).toHaveBeenCalledTimes(1);
    expect(tapped.defaultPrevented).toBe(false);
  });

  it('the click that follows a drag is swallowed, and only that one', () => {
    const h = mount();
    drag(h.buttons[1], 200, [192, 122], 'touch', { timeStamp: 1000 });
    expect(h.offset()).toBe(70);
    // The browser's click for that lift, headed for the button the press began on.
    const afterDrag = click(h.buttons[1], 1012);
    expect(h.clicks[1]).not.toHaveBeenCalled();
    expect(afterDrag.defaultPrevented).toBe(true);
    // The next click is a click.
    click(h.buttons[1], 1020);
    expect(h.clicks[1]).toHaveBeenCalledTimes(1);
  });

  it('swallows it wherever in the strip the browser sends it: the strip itself, when it holds the capture', () => {
    const h = mount();
    const onBar = vi.fn();
    h.viewport.parentElement!.addEventListener('click', onBar);
    drag(h.buttons[0], 200, [196, 120], 'pen', { timeStamp: 1000 });
    click(h.viewport, 1001);
    expect(onBar).not.toHaveBeenCalled();
  });

  it('a click long after the lift is somebody\'s own, and so is the click of the next press', () => {
    const h = mount();
    // No click came for this drag (a finger that travels sends none)...
    drag(h.buttons[1], 200, [192, 122], 'touch', { timeStamp: 1000 });
    // ...so a key pressed on the focused button a moment later clicks it.
    click(h.buttons[1], 1000 + 401);
    expect(h.clicks[1]).toHaveBeenCalledTimes(1);

    drag(h.buttons[2], 200, [192, 122], 'touch', { timeStamp: 5000 });
    // A new press at once, a tap this time: its click is its own.
    drag(h.buttons[2], 200, [201], 'touch', { timeStamp: 5050 });
    click(h.buttons[2], 5060);
    expect(h.clicks[2]).toHaveBeenCalledTimes(1);
  });

  it('pointercancel ends the drag where it got to: later moves change nothing, and no click is waited for', () => {
    const h = mount();
    pointer('pointerdown', h.buttons[0], 200, 'touch', { timeStamp: 1000 });
    pointer('pointermove', window, 192, 'touch');
    pointer('pointermove', window, 142, 'touch');
    expect(h.offset()).toBe(50);
    pointer('pointercancel', window, 142, 'touch', { timeStamp: 1001 });
    pointer('pointermove', window, 40, 'touch');
    pointer('pointerup', window, 40, 'touch', { timeStamp: 1002 });
    expect(h.offset()).toBe(50);
    click(h.buttons[0], 1003);
    expect(h.clicks[0]).toHaveBeenCalledTimes(1);
  });

  it('losing the capture ends the drag too, but not the loss of the pressed button\'s own', () => {
    const h = mount();
    pointer('pointerdown', h.buttons[0], 200, 'touch');
    pointer('pointermove', window, 192, 'touch');
    // The button the finger landed on loses the browser's capture as the strip takes it: that bubbles through the strip.
    pointer('lostpointercapture', h.buttons[0], 192, 'touch');
    pointer('pointermove', window, 142, 'touch');
    expect(h.offset()).toBe(50);
    pointer('lostpointercapture', h.viewport, 142, 'touch');
    pointer('pointermove', window, 40, 'touch');
    expect(h.offset()).toBe(50);
  });

  it('follows the pointer that pressed: another finger moves nothing, and cannot start a drag of its own meanwhile', () => {
    const h = mount();
    pointer('pointerdown', h.buttons[0], 200, 'touch', { pointerId: 1 });
    pointer('pointermove', window, 192, 'touch', { pointerId: 1 });
    pointer('pointerdown', h.buttons[2], 250, 'touch', { pointerId: 2 });
    pointer('pointermove', window, 100, 'touch', { pointerId: 2 });
    expect(h.offset()).toBe(0);
    pointer('pointerup', window, 100, 'touch', { pointerId: 2 });
    pointer('pointermove', window, 152, 'touch', { pointerId: 1 });
    expect(h.offset()).toBe(40);
    pointer('pointerup', window, 150, 'touch', { pointerId: 1 });
  });

  it('leaves the drag to what drags on its own account: a handle that follows the pointer, a text field', () => {
    const h = mount();
    // `touch-none`: it follows the pointer itself, from the press on.
    h.buttons[0].classList.add('touch-none');
    const label = document.createElement('span');
    h.buttons[0].appendChild(label);
    drag(label, 200, [192, 102], 'touch', { timeStamp: 1000 });
    expect(h.offset()).toBe(0);
    // Its click is not the scroller's to take either.
    click(h.buttons[0], 1001);
    expect(h.clicks[0]).toHaveBeenCalledTimes(1);

    // A tab's rename field: the drag moves its caret.
    const field = document.createElement('input');
    h.track.appendChild(field);
    drag(field, 200, [196, 100], 'pen');
    expect(h.offset()).toBe(0);

    // A marker further out than the strip says nothing about what is in it.
    h.viewport.parentElement!.classList.add('touch-none');
    drag(h.buttons[1], 200, [192, 102], 'touch');
    expect(h.offset()).toBe(90);
  });

  it('pans over what drags only once held, a file tab, until it says it is dragging', () => {
    const h = mount();
    // What TabReorder writes on a tab: `touch-none`, and that it waits for a hold.
    const tab = h.buttons[0];
    tab.classList.add('touch-none');
    tab.setAttribute(DRAG_ONCE_HELD_ATTRIBUTE, '');
    const label = document.createElement('span');
    tab.appendChild(label);
    // A swipe that starts on it is the strip's.
    drag(label, 200, [192, 102], 'touch', { timeStamp: 1000 });
    expect(h.offset()).toBe(90);
    click(tab, 1001);
    expect(h.clicks[0]).not.toHaveBeenCalled();

    // Held long enough it lifts, and from then on the drag is its own:
    // the strip stays where it is, and the click is the tab's to judge.
    pointer('pointerdown', label, 200, 'touch', { timeStamp: 5000 });
    tab.setAttribute(DRAGGING_ATTRIBUTE, '');
    pointer('pointermove', window, 102, 'touch', { timeStamp: 5400 });
    pointer('pointermove', window, 60, 'touch', { timeStamp: 5450 });
    pointer('pointerup', window, 60, 'touch', { timeStamp: 5500 });
    expect(h.offset()).toBe(90);
    click(tab, 5501);
    expect(h.clicks[0]).toHaveBeenCalledTimes(1);
  });

  it('with nothing to scroll a drag is nothing: the tap\'s click is never held back', () => {
    const h = mount(VIEWPORT_WIDTH);
    drag(h.buttons[0], 200, [192, 102], 'touch', { timeStamp: 1000 });
    expect(h.offset()).toBe(0);
    click(h.buttons[0], 1001);
    expect(h.clicks[0]).toHaveBeenCalledTimes(1);
  });
});
