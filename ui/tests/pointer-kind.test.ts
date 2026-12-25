// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  doubleTapSlopPx, exceedsGrabSlop, grabSlopPx,
  doubleTapMs, edgePickRadiusPx, exceedsTapSlop, installPointerKindTracker, lastPointerKind, longPressMs,
  onPointerKindChange, pickRadiusScale, pointerKindOf, scaledPickRadiusPx, tapSlopPx, tapTogglesSelection,
  tolerancesFor, type PointerKind,
} from '../src/input/pointer-kind';
import { pickRadiusPxFor, viewerSettings } from '../src/scene/viewer-settings';

// The viewport and the sketcher still pick from mouse events, and the mouse
// events a browser sends after a finger's or a pen's tap are MouseEvents
// with no `pointerType`. The tracker remembers who pressed from the
// `pointerdown` before them, so those handlers can tell a tap from a click.

function pointer(type: string, pointerType: string, init: PointerEventInit = {}): PointerEvent {
  return new PointerEvent(type, { bubbles: true, pointerType, ...init });
}

/** A press on `target`, as the window sees it on its way down. */
function press(kind: PointerKind, target: EventTarget = document.body): void {
  target.dispatchEvent(pointer('pointerdown', kind));
}

beforeEach(() => {
  installPointerKindTracker();
  press('mouse');
});

// The suite shares one window: leave it believing in a mouse.
afterEach(() => {
  press('mouse');
});

describe('pointer kind tracker', () => {
  it('starts as a mouse', () => {
    expect(lastPointerKind()).toBe('mouse');
  });

  it('takes the kind of every press, wherever it lands', () => {
    const deep = document.createElement('div');
    document.body.appendChild(deep);
    // A handler below that stops the press does not hide it: capture phase.
    deep.addEventListener('pointerdown', e => e.stopImmediatePropagation(), true);
    for (const kind of ['touch', 'pen', 'mouse', 'pen'] as const) {
      press(kind, deep);
      expect(lastPointerKind()).toBe(kind);
    }
    deep.remove();
  });

  it('is already current when the handlers of the same press run', () => {
    const seen: PointerKind[] = [];
    const listener = () => seen.push(lastPointerKind());
    document.body.addEventListener('pointerdown', listener, true);
    press('touch');
    document.body.removeEventListener('pointerdown', listener, true);
    expect(seen).toEqual(['touch']);
  });

  it('keeps a tap\'s kind through the compatibility mouse events that follow it', () => {
    press('touch');
    document.body.dispatchEvent(pointer('pointerup', 'touch'));
    // What Chromium sends after a clean tap: MouseEvents, no pointerType.
    for (const type of ['mousemove', 'mousedown', 'mouseup', 'click']) {
      const e = new MouseEvent(type, { bubbles: true });
      document.body.dispatchEvent(e);
      expect(lastPointerKind()).toBe('touch');
      expect(pointerKindOf(e)).toBe('touch');
    }
  });

  it('learns a hovering pen and a mouse from their moves, before any press', () => {
    press('touch');
    document.body.dispatchEvent(pointer('pointermove', 'pen'));
    expect(lastPointerKind()).toBe('pen');
    document.body.dispatchEvent(pointer('pointermove', 'mouse'));
    expect(lastPointerKind()).toBe('mouse');
  });

  it('settles on the pointer that lifts, whatever moved while it was down', () => {
    press('touch');
    document.body.dispatchEvent(pointer('pointermove', 'mouse'));
    document.body.dispatchEvent(pointer('pointerup', 'touch'));
    expect(lastPointerKind()).toBe('touch');
  });

  it('counts a pointer of no known type as a mouse', () => {
    press('touch');
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(lastPointerKind()).toBe('mouse');
    press('pen');
    // The tests' older stand-in for a pointer event: a MouseEvent by that name.
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(lastPointerKind()).toBe('mouse');
  });

  it('tells subscribers of changes only, until they unsubscribe', () => {
    const fn = vi.fn();
    const off = onPointerKindChange(fn);
    press('mouse');
    expect(fn).not.toHaveBeenCalled();
    press('pen');
    press('pen');
    press('touch');
    expect(fn.mock.calls).toEqual([['pen'], ['touch']]);
    off();
    press('mouse');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('installs once per target', () => {
    const fn = vi.fn();
    const off = onPointerKindChange(fn);
    installPointerKindTracker();
    installPointerKindTracker(window);
    press('touch');
    expect(fn).toHaveBeenCalledTimes(1);
    off();
  });

  it('reads an event\'s own kind when it carries one, the last pointer\'s when it does not', () => {
    press('touch');
    expect(pointerKindOf(pointer('pointerup', 'pen'))).toBe('pen');
    // Chromium's `contextmenu` and `click` are PointerEvents.
    expect(pointerKindOf(pointer('contextmenu', 'mouse'))).toBe('mouse');
    expect(pointerKindOf(new MouseEvent('mouseup'))).toBe('touch');
    expect(pointerKindOf({ clientX: 1, clientY: 2 })).toBe('touch');
    expect(pointerKindOf(null)).toBe('touch');
  });
});

describe('pointer tolerances', () => {
  it('leaves the mouse exactly where it was', () => {
    // The viewer's `dx² + dy² > 64`, a fat-line threshold of 8 on a 1 px
    // edge, and the pick radii as the preference states them.
    expect(tolerancesFor('mouse')).toMatchObject({ tapSlopPx: 8, pickRadiusScale: 1, edgePickRadiusPx: 4.5 });
    expect(scaledPickRadiusPx(12, 'mouse')).toBe(12);
  });

  it('gives a pen more room than a mouse and a finger more than a pen', () => {
    expect(edgePickRadiusPx('pen')).toBe(8.5);
    expect(edgePickRadiusPx('touch')).toBe(12.5);
    expect(pickRadiusScale('mouse')).toBeLessThan(pickRadiusScale('pen'));
    expect(pickRadiusScale('pen')).toBeLessThan(pickRadiusScale('touch'));
    // Modest: a vertex inside its radius outranks the edge it ends.
    expect(scaledPickRadiusPx(12, 'touch')).toBe(18);
    expect(scaledPickRadiusPx(12, 'pen')).toBe(15);
  });

  it('times a finger and a pen by Android\'s defaults', () => {
    for (const kind of ['touch', 'pen'] as const) {
      expect(tapSlopPx(kind)).toBe(8);
      expect(longPressMs(kind)).toBe(400);
      expect(doubleTapMs(kind)).toBe(300);
    }
  });

  it('states the slop of a grab beside the slop of a tap: half of it for a mouse, all of it for the rest', () => {
    expect(grabSlopPx('mouse')).toBe(4);
    expect(grabSlopPx('pen')).toBe(tapSlopPx('pen'));
    expect(grabSlopPx('touch')).toBe(tapSlopPx('touch'));
    // A mouse's is reached; a finger's and a pen's are exceeded, as a tap's is.
    expect(exceedsGrabSlop(4, 0, 'mouse')).toBe(true);
    expect(exceedsGrabSlop(3.9, 0, 'mouse')).toBe(false);
    expect(exceedsGrabSlop(8, 0, 'touch')).toBe(false);
    expect(exceedsGrabSlop(8.5, 0, 'pen')).toBe(true);
  });

  it('lets the two taps of a double tap land as far apart as the pointer is loose', () => {
    expect(doubleTapSlopPx('pen')).toBeLessThan(doubleTapSlopPx('touch'));
    expect(doubleTapSlopPx('pen')).toBeGreaterThanOrEqual(tapSlopPx('pen'));
  });

  it('calls a press a drag once it leaves the slop', () => {
    for (const kind of ['mouse', 'touch', 'pen'] as const) {
      expect(exceedsTapSlop(8, 0, kind)).toBe(false);
      expect(exceedsTapSlop(5, 6, kind)).toBe(false); // 61 ≤ 64
      expect(exceedsTapSlop(6, 6, kind)).toBe(true); // 72 > 64
      expect(exceedsTapSlop(0, -9, kind)).toBe(true);
    }
  });

  it('makes taps add to the selection, clicks replace it', () => {
    expect(tapTogglesSelection('mouse')).toBe(false);
    expect(tapTogglesSelection('touch')).toBe(true);
    expect(tapTogglesSelection('pen')).toBe(true);
  });

  it('defaults to the pointer in use', () => {
    press('touch');
    expect(tolerancesFor()).toBe(tolerancesFor('touch'));
    expect(tapTogglesSelection()).toBe(true);
    press('mouse');
    expect(edgePickRadiusPx()).toBe(4.5);
  });

  it('widens the pick radius preference where it is read, never where it is stored', () => {
    const stored = viewerSettings.current.pickRadiusPx;
    try {
      viewerSettings.update({ pickRadiusPx: 10 });
      press('mouse');
      expect(pickRadiusPxFor()).toBe(10);
      press('pen');
      expect(pickRadiusPxFor()).toBe(12.5);
      press('touch');
      expect(pickRadiusPxFor()).toBe(15);
      expect(viewerSettings.current.pickRadiusPx).toBe(10);
    } finally {
      viewerSettings.update({ pickRadiusPx: stored });
    }
  });
});
