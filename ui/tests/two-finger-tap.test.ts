// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SECOND_FINGER_MS, TWO_FINGER_TAP_MS, TwoFingerTap } from '../src/input/two-finger-tap';
import { replayPress, reservePressForCamera } from '../src/input/drag-session';
import { PALM_CONTACT_MIN_PX, resetInputMode, setPenMode } from '../src/input/input-mode';

// Two fingers are the camera's, except where they land together, hold still
// and lift at once. What tells the two apart is where and when things
// happened, by the events' own times: the page may hear them much later.

/** When the first finger of a gesture lands, on the events' clock, ms. */
const T0 = 10_000;

type Where = { x?: number; y?: number; on?: EventTarget; isPrimary?: boolean; width?: number; kind?: string };

const made: TwoFingerTap[] = [];

function rig() {
  const canvas = document.createElement('canvas');
  const panel = document.createElement('div');
  document.body.append(canvas, panel);
  const tap = new TwoFingerTap(canvas);
  made.push(tap);
  const tapped = vi.fn();
  tap.onTap = tapped;

  /** `type` of finger `id`, `at` ms after the first landing. Finger 1 is the primary one. */
  const send = (at: number, type: string, id: number, where: Where = {}): PointerEvent => {
    const e = new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerType: where.kind ?? 'touch',
      pointerId: id,
      isPrimary: where.isPrimary ?? id === 1,
      clientX: where.x ?? id * 100,
      clientY: where.y ?? 100,
      width: where.width ?? 20,
      height: 20,
    });
    Object.defineProperty(e, 'timeStamp', { value: T0 + at });
    (where.on ?? canvas).dispatchEvent(e);
    return e;
  };
  /** Both fingers land, `gap` ms apart, and lift, the last of them at `lift`. */
  const twoFingers = (gap: number, lift: number, start = 0): void => {
    send(start, 'pointerdown', 1);
    send(start + gap, 'pointerdown', 2);
    send(start + lift - 10, 'pointerup', 1);
    send(start + lift, 'pointerup', 2);
  };
  return { canvas, panel, tap, tapped, send, twoFingers };
}

beforeEach(() => {
  resetInputMode();
});

afterEach(() => {
  for (const tap of made.splice(0)) {
    tap.dispose();
  }
  resetInputMode();
  // The suite shares one window: leave it believing in a mouse.
  window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', pointerId: 1 }));
  document.body.innerHTML = '';
});

describe('a tap with two fingers', () => {
  it('is reported once, at the lift of the second finger, in whichever order they lift', () => {
    const r = rig();
    r.send(0, 'pointerdown', 1);
    r.send(30, 'pointerdown', 2);
    r.send(90, 'pointerup', 2);
    expect(r.tapped).not.toHaveBeenCalled();
    r.send(100, 'pointerup', 1);
    expect(r.tapped).toHaveBeenCalledTimes(1);
  });

  it('is reported for every tap of several in a row', () => {
    const r = rig();
    r.twoFingers(20, 90);
    r.twoFingers(0, 80, 200);
    r.twoFingers(30, 100, 400);
    expect(r.tapped).toHaveBeenCalledTimes(3);
  });

  it('allows each finger its tap slop, and no more', () => {
    const r = rig();
    r.send(0, 'pointerdown', 1);
    r.send(20, 'pointerdown', 2);
    r.send(50, 'pointermove', 1, { x: 106, y: 104 });
    r.send(60, 'pointermove', 2, { x: 194, y: 96 });
    r.send(90, 'pointerup', 1, { x: 106, y: 104 });
    r.send(95, 'pointerup', 2, { x: 194, y: 96 });
    expect(r.tapped).toHaveBeenCalledTimes(1);
    // Out and back again is a slide too.
    r.send(500, 'pointerdown', 1);
    r.send(520, 'pointerdown', 2);
    r.send(550, 'pointermove', 2, { x: 209 });
    r.send(560, 'pointermove', 2, { x: 200 });
    r.send(590, 'pointerup', 1);
    r.send(595, 'pointerup', 2);
    // As is a lift further off, with no move heard before it.
    r.send(1000, 'pointerdown', 1);
    r.send(1020, 'pointerdown', 2);
    r.send(1080, 'pointerup', 1, { x: 112 });
    r.send(1090, 'pointerup', 2);
    expect(r.tapped).toHaveBeenCalledTimes(1);
  });

  it('works for presses kept for the camera, as every finger\'s is in pen mode', () => {
    setPenMode(true);
    const r = rig();
    window.addEventListener('pointerdown', reservePressForCamera, { capture: true });
    try {
      r.twoFingers(20, 90);
    } finally {
      window.removeEventListener('pointerdown', reservePressForCamera, { capture: true });
    }
    expect(r.tapped).toHaveBeenCalledTimes(1);
  });

  it('counts a press sent again to hand its finger on as no third finger', () => {
    const r = rig();
    r.send(0, 'pointerdown', 1);
    // What a drag does with its finger when a second one lands beside it.
    r.canvas.addEventListener('pointerdown', () => {
      replayPress(r.canvas, { pointerId: 1, pointerType: 'touch', clientX: 100, clientY: 100 });
    }, { once: true });
    r.send(20, 'pointerdown', 2);
    r.send(80, 'pointerup', 1);
    r.send(90, 'pointerup', 2);
    expect(r.tapped).toHaveBeenCalledTimes(1);
  });
});

describe('what is timed is when things happened', () => {
  it('the second finger lands in time, and both lift in time, or it is no tap', () => {
    const r = rig();
    r.twoFingers(SECOND_FINGER_MS - 1, TWO_FINGER_TAP_MS - 1);
    expect(r.tapped).toHaveBeenCalledTimes(1);
    r.twoFingers(SECOND_FINGER_MS, SECOND_FINGER_MS + 60, 1000);
    r.twoFingers(20, TWO_FINGER_TAP_MS, 2000);
    expect(r.tapped).toHaveBeenCalledTimes(1);
  });

  it('a page that hears a quick tap late, all at once or its lifts long after, still hears a tap', () => {
    vi.useFakeTimers();
    try {
      const r = rig();
      r.send(0, 'pointerdown', 1);
      vi.advanceTimersByTime(900);
      r.send(20, 'pointerdown', 2);
      vi.advanceTimersByTime(2500);
      r.send(90, 'pointerup', 1);
      r.send(95, 'pointerup', 2);
      expect(r.tapped).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('two fingers that rested are no tap, though the page hears all of it in one go', () => {
    const r = rig();
    r.twoFingers(20, 700);
    expect(r.tapped).not.toHaveBeenCalled();
  });
});

describe('what is no two-finger tap', () => {
  it('one finger, or two that tap one after the other', () => {
    const r = rig();
    r.send(0, 'pointerdown', 1);
    r.send(60, 'pointerup', 1);
    r.send(100, 'pointerdown', 2, { isPrimary: true });
    r.send(150, 'pointerup', 2);
    expect(r.tapped).not.toHaveBeenCalled();
  });

  it('a third finger at any moment, on the canvas or on a panel, before them or while one is still down', () => {
    const r = rig();
    r.send(0, 'pointerdown', 1);
    r.send(10, 'pointerdown', 2);
    r.send(20, 'pointerdown', 3);
    r.send(60, 'pointerup', 3);
    r.send(70, 'pointerup', 2);
    r.send(80, 'pointerup', 1);
    // A thumb resting on a panel, and two fingers of the other hand.
    r.send(1000, 'pointerdown', 1, { on: r.panel });
    r.send(1040, 'pointerdown', 2);
    r.send(1050, 'pointerdown', 3);
    r.send(1100, 'pointerup', 2);
    r.send(1110, 'pointerup', 3);
    r.send(1120, 'pointerup', 1);
    // The first one lifts and lands again.
    r.send(2000, 'pointerdown', 1);
    r.send(2010, 'pointerdown', 2);
    r.send(2050, 'pointerup', 1);
    r.send(2080, 'pointerdown', 4, { isPrimary: false });
    r.send(2120, 'pointerup', 4);
    r.send(2130, 'pointerup', 2);
    expect(r.tapped).not.toHaveBeenCalled();
  });

  it('two fingers of which one, or both, land beside the canvas', () => {
    const r = rig();
    for (const [start, first, second] of [[0, r.panel, r.canvas], [1000, r.canvas, r.panel], [2000, r.panel, r.panel]] as const) {
      r.send(start, 'pointerdown', 1, { on: first });
      r.send(start + 20, 'pointerdown', 2, { on: second });
      r.send(start + 80, 'pointerup', 1, { on: first });
      r.send(start + 90, 'pointerup', 2, { on: second });
    }
    expect(r.tapped).not.toHaveBeenCalled();
  });

  it('a pair of which the browser takes one away', () => {
    const r = rig();
    r.send(0, 'pointerdown', 1);
    r.send(20, 'pointerdown', 2);
    r.send(60, 'pointercancel', 2);
    r.send(90, 'pointerup', 1);
    expect(r.tapped).not.toHaveBeenCalled();
  });

  it('fingers beside a pen in contact, or beside one that lands', () => {
    const r = rig();
    r.send(0, 'pointerdown', 9, { kind: 'pen', isPrimary: true });
    r.twoFingers(20, 90, 1000);
    r.send(2000, 'pointerup', 9, { kind: 'pen', isPrimary: true });
    resetInputMode();
    r.send(3000, 'pointerdown', 1);
    r.send(3020, 'pointerdown', 2);
    r.send(3040, 'pointerdown', 9, { kind: 'pen', isPrimary: true });
    r.send(3060, 'pointerup', 9, { kind: 'pen', isPrimary: true });
    r.send(3080, 'pointerup', 1);
    r.send(3090, 'pointerup', 2);
    expect(r.tapped).not.toHaveBeenCalled();
  });

  it('the hand that held a pen: just after the pen has gone, and too wide for a fingertip at any time', () => {
    const r = rig();
    setPenMode(true);
    r.send(0, 'pointerdown', 9, { kind: 'pen', isPrimary: true });
    r.send(50, 'pointerup', 9, { kind: 'pen', isPrimary: true });
    r.twoFingers(20, 90, 100);
    resetInputMode();
    r.send(1000, 'pointerdown', 1);
    r.send(1010, 'pointerdown', 2, { width: PALM_CONTACT_MIN_PX });
    r.send(1080, 'pointerup', 1);
    r.send(1090, 'pointerup', 2);
    expect(r.tapped).not.toHaveBeenCalled();
    r.twoFingers(20, 90, 2000);
    expect(r.tapped).toHaveBeenCalledTimes(1);
  });
});

describe('a finger whose lift was never heard', () => {
  it('does not stand in the way of the next tap', () => {
    const r = rig();
    r.send(0, 'pointerdown', 1);
    r.send(20, 'pointerdown', 2);
    r.send(60, 'pointerup', 1);
    r.twoFingers(20, 90, 5000);
    expect(r.tapped).toHaveBeenCalledTimes(1);
  });
});

describe('whether a pair may still be a tap', () => {
  it('is so from the second landing until the last lift, and never with one finger', () => {
    const r = rig();
    r.send(0, 'pointerdown', 1);
    expect(r.tap.pending).toBe(false);
    r.send(20, 'pointerdown', 2);
    r.send(40, 'pointermove', 2, { x: 204 });
    r.send(80, 'pointerup', 1);
    expect(r.tap.pending).toBe(true);
    r.send(90, 'pointerup', 2);
    expect(r.tap.pending).toBe(false);
  });

  it('is over with the event that rules it out, for a listener of that very event', () => {
    for (const rulesItOut of [
      (r: ReturnType<typeof rig>) => r.send(60, 'pointermove', 2, { x: 212 }),
      (r: ReturnType<typeof rig>) => r.send(TWO_FINGER_TAP_MS + 5, 'pointermove', 2, { x: 201 }),
      (r: ReturnType<typeof rig>) => r.send(60, 'pointerdown', 3),
    ]) {
      const r = rig();
      r.send(0, 'pointerdown', 1);
      r.send(20, 'pointerdown', 2);
      expect(r.tap.pending).toBe(true);
      let heard: boolean | null = null;
      const listen = () => { heard = r.tap.pending; };
      for (const type of ['pointermove', 'pointerdown']) {
        window.addEventListener(type, listen, { capture: true, once: true });
      }
      rulesItOut(r);
      for (const type of ['pointermove', 'pointerdown']) {
        window.removeEventListener(type, listen, { capture: true });
      }
      expect(heard).toBe(false);
      r.tap.dispose();
    }
  });

  it('is never so while nobody listens for the tap', () => {
    const r = rig();
    r.tap.onTap = null;
    r.send(0, 'pointerdown', 1);
    r.send(20, 'pointerdown', 2);
    expect(r.tap.pending).toBe(false);
    r.send(80, 'pointerup', 1);
    r.send(90, 'pointerup', 2);
  });
});
