// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIFT_GRACE_MS } from '../src/input/hold-timer';
import { longPressMs, type PointerKind } from '../src/input/pointer-kind';
import { closerOf, onLongPress, type LongPress, type LongPressHandler } from '../src/ui/long-press';

// A finger's or a pen's right click on a panel row: held still for the long
// press time it asks for the row's menu, once — whether the browser also
// sends a `contextmenu` for the press (Android, Windows), a `dragstart`
// (a draggable row on Android or an iPad), or nothing at all (an iPad).

const HOLD = longPressMs('touch');

function pointer(type: string, kind: PointerKind, init: PointerEventInit = {}): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerType: kind, pointerId: 1, isPrimary: true,
    clientX: 100, clientY: 200, button: 0,
    buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
    ...init,
  });
}

/** A mouse event the way a browser sends it after a pointer: bubbling, cancelable. */
function mouse(type: string, init: MouseEventInit = {}): MouseEvent {
  return new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 100, clientY: 200, ...init });
}

/** The page frozen for `ms`: no timer runs meanwhile, and what came due runs at the end of it, before a waiting lift is heard. */
function freeze(ms: number): void {
  (setTimeout as unknown as { clock: { jump(ms: number): void } }).clock.jump(ms);
}

/** `event` as it is heard late: it carries the time it happened at, ms, not the time it is sent. */
function happened<E extends Event>(at: number, event: E): E {
  Object.defineProperty(event, 'timeStamp', { value: at });
  return event;
}

function rig(result?: ReturnType<LongPressHandler>) {
  const scroller = document.createElement('div');
  const row = document.createElement('div');
  const label = document.createElement('span');
  row.appendChild(label);
  scroller.appendChild(row);
  document.body.appendChild(scroller);
  const presses: LongPress[] = [];
  const detach = onLongPress(row, (press) => {
    presses.push(press);
    return result;
  });
  // What the row itself does with the events the press may be followed by.
  const clicks = vi.fn();
  const menus = vi.fn();
  const drags = vi.fn();
  row.addEventListener('click', clicks);
  row.addEventListener('contextmenu', menus);
  row.addEventListener('dragstart', drags);
  return { scroller, row, label, presses, detach, clicks, menus, drags };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  // No press outlives its test: a mouse press ends whatever was left timed.
  window.dispatchEvent(pointer('pointerdown', 'mouse', { pointerId: 99 }));
  window.dispatchEvent(pointer('pointerup', 'mouse', { pointerId: 99 }));
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('long press — when it fires', () => {
  it.each(['touch', 'pen'] as const)('calls back with the press position once a %s has stayed down for its long press time', (kind) => {
    const h = rig();
    h.label.dispatchEvent(pointer('pointerdown', kind, { clientX: 31, clientY: 47 }));
    vi.advanceTimersByTime(longPressMs(kind) - 1);
    expect(h.presses).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(h.presses).toEqual([{ clientX: 31, clientY: 47, pointerType: kind, target: h.label }]);
    // Once: holding on changes nothing.
    vi.advanceTimersByTime(5000);
    expect(h.presses).toHaveLength(1);
  });

  it.each(['touch', 'pen'] as const)('a %s that tapped while the page was frozen is a tap: the row gets its click, and no menu', (kind) => {
    const h = rig();
    h.row.dispatchEvent(pointer('pointerdown', kind));
    vi.advanceTimersByTime(10);
    freeze(700);
    // The lift is heard a moment after the page is free again.
    vi.advanceTimersByTime(30);
    h.row.dispatchEvent(pointer('pointerup', kind));
    h.row.dispatchEvent(mouse('click'));
    vi.advanceTimersByTime(HOLD * 5);
    expect(h.presses).toEqual([]);
    expect(h.clicks).toHaveBeenCalledTimes(1);
  });

  it('a finger that slid away, or was taken away, while the page was frozen asks for nothing', () => {
    const h = rig();
    for (const event of [pointer('pointermove', 'touch', { clientX: 140 }), pointer('pointercancel', 'touch')]) {
      h.row.dispatchEvent(pointer('pointerdown', 'touch'));
      freeze(700);
      vi.advanceTimersByTime(30);
      h.row.dispatchEvent(event);
      vi.advanceTimersByTime(HOLD * 5);
      expect(h.presses, event.type).toEqual([]);
    }
  });

  it('a finger held through the freeze gets its menu, once, a little later, and its lift is no click', () => {
    const h = rig();
    h.row.dispatchEvent(pointer('pointerdown', 'touch'));
    freeze(700);
    expect(h.presses).toEqual([]);
    vi.advanceTimersByTime(LIFT_GRACE_MS);
    expect(h.presses).toHaveLength(1);
    vi.advanceTimersByTime(HOLD * 5);
    h.row.dispatchEvent(pointer('pointerup', 'touch'));
    h.row.dispatchEvent(mouse('click'));
    expect(h.presses).toHaveLength(1);
    expect(h.clicks).not.toHaveBeenCalled();
  });

  it('never fires for a mouse, however long it is held', () => {
    const h = rig();
    h.row.dispatchEvent(pointer('pointerdown', 'mouse'));
    vi.advanceTimersByTime(HOLD * 10);
    expect(h.presses).toEqual([]);
    h.row.dispatchEvent(pointer('pointerup', 'mouse'));
    h.row.dispatchEvent(mouse('click'));
    expect(h.clicks).toHaveBeenCalledTimes(1);
  });

  it('leaves a pen\'s barrel button to the browser\'s own right click', () => {
    const h = rig();
    h.row.dispatchEvent(pointer('pointerdown', 'pen', { button: 2, buttons: 2 }));
    vi.advanceTimersByTime(HOLD * 2);
    expect(h.presses).toEqual([]);
  });

  it('tolerates the drift of a held finger, up to the tap slop', () => {
    const h = rig();
    h.row.dispatchEvent(pointer('pointerdown', 'touch'));
    h.row.dispatchEvent(pointer('pointermove', 'touch', { clientX: 105, clientY: 204 }));
    vi.advanceTimersByTime(HOLD);
    expect(h.presses).toHaveLength(1);
    // The menu opens where the finger landed, not where it drifted to.
    expect(h.presses[0]).toMatchObject({ clientX: 100, clientY: 200 });
  });
});

describe('long press — what cancels it', () => {
  it('a move past the tap slop', () => {
    const h = rig();
    h.row.dispatchEvent(pointer('pointerdown', 'touch'));
    h.row.dispatchEvent(pointer('pointermove', 'touch', { clientX: 100, clientY: 212 }));
    vi.advanceTimersByTime(HOLD * 2);
    expect(h.presses).toEqual([]);
  });

  it('the lift: a tap stays a tap, and its click is the row\'s', () => {
    const h = rig();
    h.row.dispatchEvent(pointer('pointerdown', 'touch'));
    vi.advanceTimersByTime(HOLD - 50);
    h.row.dispatchEvent(pointer('pointerup', 'touch'));
    h.row.dispatchEvent(mouse('click'));
    vi.advanceTimersByTime(HOLD * 2);
    expect(h.presses).toEqual([]);
    expect(h.clicks).toHaveBeenCalledTimes(1);
  });

  it('a pointercancel — the browser took the press for a pan', () => {
    const h = rig();
    h.row.dispatchEvent(pointer('pointerdown', 'touch'));
    h.row.dispatchEvent(pointer('pointercancel', 'touch'));
    vi.advanceTimersByTime(HOLD * 2);
    expect(h.presses).toEqual([]);
  });

  it('a second pointer landing anywhere', () => {
    const h = rig();
    h.row.dispatchEvent(pointer('pointerdown', 'touch'));
    document.body.dispatchEvent(pointer('pointerdown', 'touch', { pointerId: 2, isPrimary: false, clientX: 300 }));
    vi.advanceTimersByTime(HOLD * 2);
    expect(h.presses).toEqual([]);
  });

  it('a scroll of what carries the row — and of nothing else', () => {
    const h = rig();
    h.row.dispatchEvent(pointer('pointerdown', 'touch'));
    h.scroller.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(HOLD * 2);
    expect(h.presses).toEqual([]);

    // A list scrolling somewhere else is not this press's business.
    const elsewhere = document.createElement('div');
    document.body.appendChild(elsewhere);
    window.dispatchEvent(pointer('pointerup', 'touch'));
    h.row.dispatchEvent(pointer('pointerdown', 'touch'));
    elsewhere.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(HOLD);
    expect(h.presses).toHaveLength(1);
  });

  it('the row leaving the document while it is pressed', () => {
    const h = rig();
    h.row.dispatchEvent(pointer('pointerdown', 'touch'));
    h.row.remove();
    vi.advanceTimersByTime(HOLD * 2);
    expect(h.presses).toEqual([]);
  });

  it('being detached', () => {
    const h = rig();
    h.row.dispatchEvent(pointer('pointerdown', 'touch'));
    h.detach();
    vi.advanceTimersByTime(HOLD * 2);
    expect(h.presses).toEqual([]);
    // And no later press is timed.
    h.row.dispatchEvent(pointer('pointerdown', 'touch'));
    vi.advanceTimersByTime(HOLD * 2);
    expect(h.presses).toEqual([]);
  });

  it('does not stop the row from scrolling: no touch-action, no cancelled event', () => {
    const h = rig();
    const down = pointer('pointerdown', 'touch');
    h.row.dispatchEvent(down);
    const move = pointer('pointermove', 'touch', { clientY: 230 });
    h.row.dispatchEvent(move);
    expect(down.defaultPrevented).toBe(false);
    expect(move.defaultPrevented).toBe(false);
    expect(h.row.style.touchAction).toBe('');
  });
});

describe('long press — one menu, not two', () => {
  it('swallows the click of the lift, and only that one', () => {
    const h = rig();
    // A panel closes its open menu at any click that reaches the document.
    const outside = vi.fn();
    document.addEventListener('click', outside);
    h.row.dispatchEvent(pointer('pointerdown', 'touch'));
    vi.advanceTimersByTime(HOLD);
    h.row.dispatchEvent(pointer('pointerup', 'touch'));
    const click = mouse('click');
    h.row.dispatchEvent(click);
    expect(h.clicks).not.toHaveBeenCalled();
    expect(outside).not.toHaveBeenCalled();
    expect(click.defaultPrevented).toBe(true);

    // The next tap is a tap again.
    h.row.dispatchEvent(pointer('pointerdown', 'touch'));
    h.row.dispatchEvent(pointer('pointerup', 'touch'));
    h.row.dispatchEvent(mouse('click'));
    expect(h.clicks).toHaveBeenCalledTimes(1);
    expect(outside).toHaveBeenCalledTimes(1);
    document.removeEventListener('click', outside);
  });

  it('swallows no click where the browser sends none for the lift (Android): a later one goes through', () => {
    const h = rig();
    h.row.dispatchEvent(pointer('pointerdown', 'touch'));
    vi.advanceTimersByTime(HOLD);
    h.row.dispatchEvent(pointer('pointerup', 'touch'));
    vi.advanceTimersByTime(400);
    // A click made by code, with no press before it.
    h.row.click();
    expect(h.clicks).toHaveBeenCalledTimes(1);
  });

  it('lets another pointer\'s click through', () => {
    const h = rig();
    h.row.dispatchEvent(pointer('pointerdown', 'touch'));
    vi.advanceTimersByTime(HOLD);
    h.row.dispatchEvent(pointer('pointerup', 'touch'));
    h.row.dispatchEvent(new PointerEvent('click', { bubbles: true, cancelable: true, pointerId: 5, pointerType: 'mouse' }));
    expect(h.clicks).toHaveBeenCalledTimes(1);
  });

  it('drops the contextmenu the browser sends while the finger is still down (Android)', () => {
    const h = rig();
    const outside = vi.fn();
    document.addEventListener('contextmenu', outside);
    h.row.dispatchEvent(pointer('pointerdown', 'touch'));
    vi.advanceTimersByTime(HOLD);
    expect(h.presses).toHaveLength(1);
    const native = mouse('contextmenu');
    h.row.dispatchEvent(native);
    // Neither a second menu, nor the dismissal of the first, nor the browser's own.
    expect(h.menus).not.toHaveBeenCalled();
    expect(outside).not.toHaveBeenCalled();
    expect(native.defaultPrevented).toBe(true);
    document.removeEventListener('contextmenu', outside);
  });

  it('drops the contextmenu the browser sends only after the lift (Windows)', () => {
    const h = rig();
    h.row.dispatchEvent(pointer('pointerdown', 'touch'));
    vi.advanceTimersByTime(HOLD);
    h.row.dispatchEvent(pointer('pointerup', 'touch'));
    vi.advanceTimersByTime(300);
    h.row.dispatchEvent(mouse('contextmenu'));
    expect(h.menus).not.toHaveBeenCalled();
    // Long after, a right click is a right click.
    vi.advanceTimersByTime(1000);
    h.row.dispatchEvent(mouse('contextmenu'));
    expect(h.menus).toHaveBeenCalledTimes(1);
  });

  it('stands down where the browser\'s contextmenu comes first: the row\'s own listener opens the menu', () => {
    const h = rig();
    h.row.dispatchEvent(pointer('pointerdown', 'touch'));
    vi.advanceTimersByTime(HOLD - 100);
    const native = mouse('contextmenu');
    h.row.dispatchEvent(native);
    expect(h.menus).toHaveBeenCalledTimes(1);
    expect(native.defaultPrevented).toBe(false);
    vi.advanceTimersByTime(HOLD * 2);
    expect(h.presses).toEqual([]);
    // The lift of that press is spent too.
    h.row.dispatchEvent(pointer('pointerup', 'touch'));
    h.row.dispatchEvent(mouse('click'));
    expect(h.clicks).not.toHaveBeenCalled();
  });

  it('a handler that opened nothing leaves the press alone', () => {
    const h = rig(false);
    h.row.dispatchEvent(pointer('pointerdown', 'touch'));
    vi.advanceTimersByTime(HOLD);
    expect(h.presses).toHaveLength(1);
    h.row.dispatchEvent(mouse('contextmenu'));
    h.row.dispatchEvent(pointer('pointerup', 'touch'));
    h.row.dispatchEvent(mouse('click'));
    expect(h.menus).toHaveBeenCalledTimes(1);
    expect(h.clicks).toHaveBeenCalledTimes(1);
  });

  it('times the inner of two nested elements only', () => {
    const outer = document.createElement('div');
    const inner = document.createElement('div');
    outer.appendChild(inner);
    document.body.appendChild(outer);
    const onOuter = vi.fn();
    const onInner = vi.fn();
    onLongPress(outer, onOuter);
    onLongPress(inner, onInner);
    inner.dispatchEvent(pointer('pointerdown', 'touch'));
    vi.advanceTimersByTime(HOLD);
    expect(onInner).toHaveBeenCalledTimes(1);
    expect(onOuter).not.toHaveBeenCalled();
  });
});

describe('long press — a draggable row', () => {
  it('cancels the drag the browser starts for the same long press, and opens the menu at once', () => {
    const h = rig();
    h.row.draggable = true;
    h.row.dispatchEvent(pointer('pointerdown', 'touch'));
    // The browser's long press beat the timer by a few ms.
    vi.advanceTimersByTime(HOLD - 20);
    const drag = mouse('dragstart');
    h.row.dispatchEvent(drag);
    expect(drag.defaultPrevented).toBe(true);
    expect(h.drags).not.toHaveBeenCalled();
    expect(h.presses).toHaveLength(1);
    // The timer has nothing left to do, and the pointer the drag cancelled
    // counts as the lift.
    vi.advanceTimersByTime(HOLD);
    expect(h.presses).toHaveLength(1);
    h.row.dispatchEvent(pointer('pointercancel', 'touch'));
    h.row.dispatchEvent(mouse('contextmenu'));
    expect(h.menus).not.toHaveBeenCalled();
  });

  it('cancels a drag that starts once the menu is open', () => {
    const h = rig();
    h.row.draggable = true;
    h.row.dispatchEvent(pointer('pointerdown', 'touch'));
    vi.advanceTimersByTime(HOLD);
    expect(h.presses).toHaveLength(1);
    vi.advanceTimersByTime(150);
    const drag = mouse('dragstart');
    h.row.dispatchEvent(drag);
    expect(drag.defaultPrevented).toBe(true);
    expect(h.drags).not.toHaveBeenCalled();
    expect(h.presses).toHaveLength(1);
  });

  it('stands down for a drag that starts too soon to be a long press: a pen dragging as a mouse does', () => {
    const h = rig();
    h.row.draggable = true;
    h.row.dispatchEvent(pointer('pointerdown', 'pen'));
    vi.advanceTimersByTime(80);
    h.row.dispatchEvent(pointer('pointermove', 'pen', { clientX: 105 }));
    const drag = mouse('dragstart');
    h.row.dispatchEvent(drag);
    expect(drag.defaultPrevented).toBe(false);
    expect(h.drags).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(HOLD * 2);
    expect(h.presses).toEqual([]);
  });

  it('leaves a mouse\'s drag alone', () => {
    const h = rig();
    h.row.draggable = true;
    h.row.dispatchEvent(pointer('pointerdown', 'mouse'));
    vi.advanceTimersByTime(HOLD * 2);
    const drag = mouse('dragstart');
    h.row.dispatchEvent(drag);
    expect(drag.defaultPrevented).toBe(false);
    expect(h.drags).toHaveBeenCalledTimes(1);
  });
});

// The page keeps time and the browser does not: the lift of a short tap is
// heard hundreds of ms after it happened, when the menu is already open. Its
// own time tells.
describe('long press — a lift heard after the menu opened', () => {
  /** A press answered by our timer, with a way to close what was opened. */
  function answered(kind: 'touch' | 'pen' = 'touch') {
    const close = vi.fn();
    const h = rig(close);
    const downAt = Date.now();
    h.row.dispatchEvent(pointer('pointerdown', kind));
    vi.advanceTimersByTime(HOLD + 100);
    expect(h.presses).toHaveLength(1);
    return { ...h, close, downAt, kind };
  }

  it.each(['touch', 'pen'] as const)('closes the menu for a %s that was down for 73 ms, and the click is the row\'s', (kind) => {
    const h = answered(kind);
    h.row.dispatchEvent(happened(h.downAt + 73, pointer('pointerup', kind)));
    expect(h.close).toHaveBeenCalledTimes(1);
    const click = mouse('click');
    h.row.dispatchEvent(click);
    expect(h.clicks).toHaveBeenCalledTimes(1);
    expect(click.defaultPrevented).toBe(false);
    // The press is over: a right click after it is one.
    h.row.dispatchEvent(mouse('contextmenu'));
    expect(h.menus).toHaveBeenCalledTimes(1);
    expect(h.close).toHaveBeenCalledTimes(1);
  });

  it('closes it for a press that slid away, or was taken away, before the time was up', () => {
    for (const event of [pointer('pointermove', 'touch', { clientY: 230 }), pointer('pointercancel', 'touch')]) {
      const h = answered();
      h.row.dispatchEvent(happened(h.downAt + 90, event));
      expect(h.close, event.type).toHaveBeenCalledTimes(1);
    }
  });

  it('keeps the menu of a real hold whose lift is heard late, and swallows its click', () => {
    const h = answered();
    vi.advanceTimersByTime(600);
    h.row.dispatchEvent(happened(h.downAt + HOLD, pointer('pointerup', 'touch')));
    h.row.dispatchEvent(mouse('click'));
    expect(h.close).not.toHaveBeenCalled();
    expect(h.clicks).not.toHaveBeenCalled();
  });

  it('keeps it when the finger moves on after the hold, and for a move inside the slop before it', () => {
    const h = answered();
    h.row.dispatchEvent(happened(h.downAt + 90, pointer('pointermove', 'touch', { clientX: 104 })));
    h.row.dispatchEvent(happened(h.downAt + HOLD + 90, pointer('pointermove', 'touch', { clientX: 160 })));
    h.row.dispatchEvent(pointer('pointerup', 'touch', { clientX: 160 }));
    expect(h.close).not.toHaveBeenCalled();
  });

  it('keeps it where the lift carries no usable time: none, or one before the press', () => {
    for (const at of [0, 1]) {
      const h = answered();
      h.row.dispatchEvent(happened(at, pointer('pointerup', 'touch')));
      h.row.dispatchEvent(mouse('click'));
      expect(h.close, `at ${at}`).not.toHaveBeenCalled();
      expect(h.clicks, `at ${at}`).not.toHaveBeenCalled();
    }
  });

  it('keeps it where the browser\'s contextmenu opened it, or came for the press as well', () => {
    const close = vi.fn();
    const first = rig(close);
    const downAt = Date.now();
    first.row.dispatchEvent(pointer('pointerdown', 'touch'));
    vi.advanceTimersByTime(HOLD - 100);
    first.row.dispatchEvent(mouse('contextmenu'));
    first.row.dispatchEvent(happened(downAt + 73, pointer('pointerup', 'touch')));
    first.row.dispatchEvent(mouse('click'));
    expect(first.presses).toEqual([]);
    expect(close).not.toHaveBeenCalled();
    expect(first.clicks).not.toHaveBeenCalled();

    const both = answered();
    both.row.dispatchEvent(mouse('contextmenu'));
    both.row.dispatchEvent(happened(both.downAt + 73, pointer('pointerup', 'touch')));
    expect(both.close).not.toHaveBeenCalled();
  });

  it('keeps it once the user has done something in it: a key, another finger', () => {
    const typed = answered();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    typed.row.dispatchEvent(happened(typed.downAt + 73, pointer('pointerup', 'touch')));
    expect(typed.close).not.toHaveBeenCalled();

    const pressed = answered();
    document.body.dispatchEvent(pointer('pointerdown', 'touch', { pointerId: 2, isPrimary: false }));
    pressed.row.dispatchEvent(happened(pressed.downAt + 73, pointer('pointerup', 'touch')));
    expect(pressed.close).not.toHaveBeenCalled();
  });

  it('leaves alone what a handler gave no way to close: its click is swallowed as before', () => {
    const h = rig(true);
    const downAt = Date.now();
    h.row.dispatchEvent(pointer('pointerdown', 'touch'));
    vi.advanceTimersByTime(HOLD + 100);
    h.row.dispatchEvent(happened(downAt + 73, pointer('pointerup', 'touch')));
    h.row.dispatchEvent(mouse('click'));
    expect(h.clicks).not.toHaveBeenCalled();
  });

  it('closerOf closes the menu it was asked about, and none opened since', () => {
    let open: string | null = null;
    const close = vi.fn(() => { open = null; });
    expect(closerOf(() => open, close)).toBe(false);
    open = 'first';
    const closeFirst = closerOf(() => open, close) as () => void;
    open = 'second';
    closeFirst();
    expect(close).not.toHaveBeenCalled();
    (closerOf(() => open, close) as () => void)();
    expect(open).toBeNull();
  });
});
