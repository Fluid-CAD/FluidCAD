// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ClaimedPress, pressIsDrag } from '../src/interactive/drag-move-handler/claimed-press';
import { isReplayedPress } from '../src/input/drag-session';
import type { PointerKind } from '../src/input/pointer-kind';

// A press a sketch drag has claimed belongs to the pointer that made it. The
// four sketch drags used to take every pointer's moves and releases for
// their own and never heard a cancel: a second finger or a palm drove the
// drag and dropped it, into the source, when it lifted.

/**
 * Pointer 1 is the first contact — the primary pointer, as the only mouse or
 * pen always is and the first finger down is; any other id is a finger that
 * landed while it was down.
 */
function pointer(type: string, kind: PointerKind, pointerId: number, x: number, y: number): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerType: kind, pointerId, clientX: x, clientY: y,
    button: 0, buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
    isPrimary: pointerId === 1,
  });
}

const canvases: HTMLElement[] = [];

/** A canvas with one owner that claims every press it may, the way a sketch drag does. */
function makeRig(mouseDragPx = 4) {
  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  canvases.push(canvas);
  const captures: string[] = [];
  (canvas as any).setPointerCapture = (id: number) => { captures.push(`set:${id}`); };
  (canvas as any).releasePointerCapture = (id: number) => { captures.push(`release:${id}`); };

  const log: string[] = [];
  let press: ClaimedPress | null = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (ClaimedPress.isSpokenFor(e, canvas)) {
      return;
    }
    press = ClaimedPress.claim(e, canvas, {
      mouseDragPx,
      onDragStart: () => { log.push('start'); },
      onMove: (move) => { log.push(`move:${move.clientX}`); },
      onRelease: (_up, dragged) => { log.push(dragged ? 'drop' : 'click'); },
      onTakenAway: () => { log.push('taken'); },
    });
  }, true);

  // What camera-controls is to the real canvas: bubble-phase listeners the
  // claim keeps its press, and the wheel, from.
  const camPresses: { id: number; replayed: boolean }[] = [];
  canvas.addEventListener('pointerdown', (e) => {
    camPresses.push({ id: e.pointerId, replayed: isReplayedPress(e) });
  });
  let camWheels = 0;
  canvas.addEventListener('wheel', () => { camWheels += 1; });

  const send = (type: string, kind: PointerKind, id: number, x: number, y: number) => {
    canvas.dispatchEvent(pointer(type, kind, id, x, y));
  };
  const wheel = () => canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 1 }));

  return {
    canvas, captures, log, camPresses, send, wheel,
    get press() { return press; },
    get camWheels() { return camWheels; },
  };
}

beforeEach(() => {
  document.body.dispatchEvent(pointer('pointerdown', 'mouse', 1, 0, 0));
});

// The suite shares one window: leave it believing in a mouse.
afterEach(() => {
  for (const canvas of canvases.splice(0)) canvas.remove();
  document.body.dispatchEvent(pointer('pointerdown', 'mouse', 1, 0, 0));
});

describe('pressIsDrag: the slop of a sketch drag', () => {
  it('keeps the mouse on the owner\'s own threshold, reached', () => {
    expect(pressIsDrag(3.9, 0, 'mouse', 4)).toBe(false);
    expect(pressIsDrag(4, 0, 'mouse', 4)).toBe(true);
    expect(pressIsDrag(2.9, 0, 'mouse', 3)).toBe(false);
    expect(pressIsDrag(3, 0, 'mouse', 3)).toBe(true);
  });

  it('gives a finger and a pen their whole tap slop, whatever the mouse has', () => {
    for (const kind of ['touch', 'pen'] as const) {
      for (const mouseDragPx of [3, 4]) {
        expect(pressIsDrag(6, 0, kind, mouseDragPx)).toBe(false);
        expect(pressIsDrag(8, 0, kind, mouseDragPx)).toBe(false);
        expect(pressIsDrag(8.5, 0, kind, mouseDragPx)).toBe(true);
        expect(pressIsDrag(6, 6, kind, mouseDragPx)).toBe(true);
      }
    }
  });
});

describe('ClaimedPress: one pointer owns the press', () => {
  it('keeps the press from the camera, captures it, and tells a drop from a click', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'mouse', 1, 100, 100);
    expect(rig.camPresses).toEqual([]);
    expect(rig.captures).toEqual(['set:1']);

    rig.send('pointermove', 'mouse', 1, 103, 100);
    expect(rig.log).toEqual([]);
    rig.send('pointermove', 'mouse', 1, 104, 100);
    expect(rig.log).toEqual(['start', 'move:104']);
    rig.send('pointerup', 'mouse', 1, 120, 100);
    expect(rig.log).toEqual(['start', 'move:104', 'drop']);
    expect(rig.captures).toEqual(['set:1', 'release:1']);

    rig.log.length = 0;
    rig.send('pointerdown', 'mouse', 1, 100, 100);
    rig.send('pointermove', 'mouse', 1, 102, 100);
    rig.send('pointerup', 'mouse', 1, 102, 100);
    expect(rig.log).toEqual(['click']);
  });

  it('takes a finger\'s wobble for a tap, not a drag', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, 100, 100);
    rig.send('pointermove', 'touch', 1, 106, 100);
    rig.send('pointerup', 'touch', 1, 106, 100);
    expect(rig.log).toEqual(['click']);
  });

  it('ignores every other pointer\'s moves, lift and cancel', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'pen', 1, 100, 100);
    rig.send('pointermove', 'pen', 1, 120, 100);
    rig.log.length = 0;
    rig.send('pointermove', 'touch', 7, 300, 300);
    rig.send('pointerup', 'touch', 7, 300, 300);
    rig.send('pointercancel', 'touch', 7, 300, 300);
    expect(rig.log).toEqual([]);
    expect(rig.press!.isActive).toBe(true);
    rig.send('pointermove', 'pen', 1, 130, 100);
    expect(rig.log).toEqual(['move:130']);
  });

  it('is taken away, not dropped, by a cancelled pointer and by a lost capture', () => {
    const cancelled = makeRig();
    cancelled.send('pointerdown', 'touch', 1, 100, 100);
    cancelled.send('pointermove', 'touch', 1, 130, 100);
    cancelled.send('pointercancel', 'touch', 1, 130, 100);
    expect(cancelled.log).toEqual(['start', 'move:130', 'taken']);
    expect(cancelled.press!.isActive).toBe(false);
    // Nothing of the gesture is left to hear the pointer by.
    cancelled.send('pointerup', 'touch', 1, 130, 100);
    expect(cancelled.log).toEqual(['start', 'move:130', 'taken']);

    const lost = makeRig();
    lost.send('pointerdown', 'pen', 1, 100, 100);
    lost.send('pointermove', 'pen', 1, 130, 100);
    lost.send('lostpointercapture', 'pen', 1, 130, 100);
    expect(lost.log).toEqual(['start', 'move:130', 'taken']);
  });

  it('lets go without a word when its owner releases it', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'mouse', 1, 100, 100);
    rig.send('pointermove', 'mouse', 1, 120, 100);
    rig.log.length = 0;
    rig.press!.release();
    expect(rig.captures).toEqual(['set:1', 'release:1']);
    rig.send('pointermove', 'mouse', 1, 140, 100);
    rig.send('pointerup', 'mouse', 1, 140, 100);
    expect(rig.log).toEqual([]);
  });

  it('keeps the wheel from the camera while it holds the press, and no longer', () => {
    const rig = makeRig();
    rig.wheel();
    expect(rig.camWheels).toBe(1);
    rig.send('pointerdown', 'mouse', 1, 100, 100);
    rig.wheel();
    rig.send('pointermove', 'mouse', 1, 120, 100);
    rig.wheel();
    expect(rig.camWheels).toBe(1);
    rig.send('pointerup', 'mouse', 1, 120, 100);
    rig.wheel();
    expect(rig.camWheels).toBe(2);
  });
});

describe('ClaimedPress: a second pointer', () => {
  it('gives a second finger, and the first with it, to the camera — the drag taken away', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, 100, 100);
    rig.send('pointermove', 'touch', 1, 130, 100);
    rig.send('pointerdown', 'touch', 2, 300, 300);
    expect(rig.log).toEqual(['start', 'move:130', 'taken']);
    // Both fingers reach the camera, in the order they landed; the first by
    // a replayed press, from where it is now.
    expect(rig.camPresses).toEqual([{ id: 1, replayed: true }, { id: 2, replayed: false }]);
    expect(rig.captures).toEqual(['set:1', 'release:1']);
    // The first finger's lift drops nothing.
    rig.send('pointerup', 'touch', 1, 130, 100);
    expect(rig.log).toEqual(['start', 'move:130', 'taken']);
  });

  it('does the same while the first finger\'s press is still pending', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, 100, 100);
    rig.send('pointerdown', 'touch', 2, 300, 300);
    expect(rig.log).toEqual(['taken']);
    expect(rig.camPresses).toEqual([{ id: 1, replayed: true }, { id: 2, replayed: false }]);
  });

  it('never claims a finger that lands while another is already down', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 2, 100, 100);
    expect(rig.press).toBeNull();
    expect(rig.camPresses).toEqual([{ id: 2, replayed: false }]);
  });

  it('gives a palm under a dragging pen nothing: not the drag, not the camera', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'pen', 1, 100, 100);
    rig.send('pointermove', 'pen', 1, 130, 100);
    const first = rig.press;
    // The palm is the first touch contact: a primary pointer of its own.
    rig.canvas.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 5, clientX: 300, clientY: 300,
      button: 0, buttons: 1, isPrimary: true,
    }));
    expect(rig.camPresses).toEqual([]);
    expect(rig.press).toBe(first);
    expect(rig.log).toEqual(['start', 'move:130']);
    rig.send('pointerup', 'pen', 1, 130, 100);
    expect(rig.log).toEqual(['start', 'move:130', 'drop']);
  });

  it('takes a stale press away when its own pointer presses again', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'mouse', 1, 100, 100);
    rig.send('pointermove', 'mouse', 1, 120, 100);
    const stale = rig.press;
    // The release never arrived.
    rig.send('pointerdown', 'mouse', 1, 200, 200);
    expect(rig.log).toEqual(['start', 'move:120', 'taken']);
    expect(rig.press).not.toBe(stale);
    expect(rig.press!.isActive).toBe(true);
  });
});
