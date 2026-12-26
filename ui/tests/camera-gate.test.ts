// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { OrthographicCamera, Vector3 } from 'three';
import CameraControls from 'camera-controls';
import { CameraGate, type CameraPress } from '../src/input/camera-gate';
import { isReplayedPress, replayPress, spendPointer } from '../src/input/drag-session';
import { PALM_CONTACT_MIN_PX, PALM_GUARD_AFTER_PEN_MS, resetInputMode, setPenMode } from '../src/input/input-mode';
import { connectBehindGate, truckSpeedFor } from '../src/scene/camera-controls-adapter';
import type { PointerKind } from '../src/input/pointer-kind';

// camera-controls starts a drag on every pointerdown: a tap that slid 6 px
// turned the view, and a finger was a finger whatever else was on the glass.
// The gate decides which presses the library hears of, and when. A mouse
// must not notice it is there.

CameraControls.install({ THREE });

type Init = PointerEventInit & { button?: number; buttons?: number };

function pointer(type: string, kind: PointerKind, id: number, x: number, y: number, init: Init = {}): PointerEvent {
  const lifting = type === 'pointerup' || type === 'pointercancel';
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerType: kind,
    pointerId: id,
    isPrimary: true,
    clientX: x,
    clientY: y,
    button: type === 'pointermove' ? -1 : 0,
    buttons: lifting ? 0 : 1,
    ...init,
  });
}

const W = 800;
const H = 600;

function canvasElement(): HTMLElement {
  const container = document.createElement('div');
  const canvas = document.createElement('canvas');
  container.appendChild(canvas);
  document.body.appendChild(container);
  canvas.getBoundingClientRect = () => ({
    left: 0, top: 0, right: W, bottom: H, width: W, height: H, x: 0, y: 0, toJSON: () => ({}),
  }) as DOMRect;
  return canvas;
}

/**
 * A gate in front of a stand-in for the camera, which writes down what it is
 * handed. `pair` answers for whoever knows whether two fingers may be a tap.
 */
function rig(pair: { mayBeTap: boolean } = { mayBeTap: false }) {
  const canvas = canvasElement();
  const handed: string[] = [];
  const events: CameraPress[] = [];
  const gate = new CameraGate({
    element: canvas,
    pairMayBeTap: () => pair.mayBeTap,
    toCamera: (press) => {
      events.push(press);
      handed.push(`${press.pointerType}#${press.pointerId}@${press.clientX},${press.clientY}`);
    },
    endCameraDrag: () => {
      handed.push('end');
    },
  });
  const send = (type: string, kind: PointerKind, id: number, x: number, y: number, init: Init = {}) => {
    const e = pointer(type, kind, id, x, y, init);
    canvas.dispatchEvent(e);
    return e;
  };
  return { canvas, gate, handed, events, send };
}

/**
 * A pen taps and is gone: pen mode is on, and the pen is long enough gone
 * that a finger landing now is not taken for the hand that held it.
 */
function seePen(): void {
  window.dispatchEvent(pointer('pointerdown', 'pen', 99, 0, 0));
  window.dispatchEvent(pointer('pointerup', 'pen', 99, 0, 0));
  window.dispatchEvent(pointer('pointerout', 'pen', 99, 0, 0, { buttons: 0 }));
  vi.advanceTimersByTime(PALM_GUARD_AFTER_PEN_MS + 1);
}

beforeEach(() => {
  // The guard after a pen's lift runs on the clock.
  vi.useFakeTimers();
  resetInputMode();
  window.dispatchEvent(pointer('pointermove', 'mouse', 1, 0, 0, { buttons: 0 }));
});

afterEach(() => {
  vi.useRealTimers();
  resetInputMode();
  // The suite shares one window: leave it believing in a mouse.
  window.dispatchEvent(pointer('pointermove', 'mouse', 1, 0, 0, { buttons: 0 }));
  document.body.innerHTML = '';
});

describe('a mouse goes straight through', () => {
  it('hands on every press at once, the event itself', () => {
    const r = rig();
    const left = r.send('pointerdown', 'mouse', 1, 100, 100);
    const right = r.send('pointerdown', 'mouse', 1, 100, 100, { button: 2, buttons: 2 });
    expect(r.events).toEqual([left, right]);
  });

  it('lets the press go on up the page', () => {
    const r = rig();
    let heard = 0;
    document.addEventListener('pointerdown', () => { heard += 1; }, { once: true });
    r.send('pointerdown', 'mouse', 1, 100, 100);
    expect(heard).toBe(1);
  });
});

describe('a finger and a pen wait for their slop', () => {
  for (const kind of ['touch', 'pen'] as const) {
    it(`a ${kind}'s tap never reaches the camera, however it drifts inside the slop`, () => {
      const r = rig();
      r.send('pointerdown', kind, 1, 100, 100);
      r.send('pointermove', kind, 1, 104, 103);
      r.send('pointermove', kind, 1, 106, 104);
      r.send('pointerup', kind, 1, 106, 104);
      // A late move of a pointer that is no longer down.
      r.send('pointermove', kind, 1, 200, 200, { buttons: 0 });
      expect(r.handed).toEqual([]);
    });

    it(`a ${kind}'s drag reaches the camera with its press, from where the pointer is by then`, () => {
      const r = rig();
      r.send('pointerdown', kind, 1, 100, 100);
      r.send('pointermove', kind, 1, 105, 100);
      expect(r.handed).toEqual([]);
      r.send('pointermove', kind, 1, 112, 100);
      r.send('pointermove', kind, 1, 150, 100);
      expect(r.handed).toEqual([`${kind}#1@112,100`]);
      expect(r.events[0]).toMatchObject({ button: 0, buttons: 1 });
    });

    it(`a ${kind}'s press goes on up the page although the camera has not heard of it`, () => {
      const r = rig();
      let heard = 0;
      document.addEventListener('pointerdown', () => { heard += 1; }, { once: true });
      r.send('pointerdown', kind, 1, 100, 100);
      expect(heard).toBe(1);
      expect(r.handed).toEqual([]);
    });
  }

  it('hears the moves wherever they go: a pen is not captured by the canvas', () => {
    const r = rig();
    r.send('pointerdown', 'pen', 1, 100, 100);
    document.body.dispatchEvent(pointer('pointermove', 'pen', 1, 130, 100));
    expect(r.handed).toEqual(['pen#1@130,100']);
  });

  it('a pen\'s barrel-button drag is handed on as one, to slide the view', () => {
    const r = rig();
    r.send('pointerdown', 'pen', 1, 100, 100, { button: 2, buttons: 2 });
    r.send('pointermove', 'pen', 1, 130, 100, { buttons: 2 });
    expect(r.events[0]).toMatchObject({ button: 2, buttons: 2, pointerType: 'pen' });
  });

  it('a cancelled pointer is forgotten', () => {
    const r = rig();
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointercancel', 'touch', 1, 100, 100);
    r.send('pointermove', 'touch', 1, 180, 100);
    expect(r.handed).toEqual([]);
  });
});

describe('two fingers', () => {
  it('a second finger hands over both presses at once, in the order they landed', () => {
    const r = rig();
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointermove', 'touch', 1, 103, 101);
    const second = r.send('pointerdown', 'touch', 2, 300, 100, { isPrimary: false });
    // The first from where it is now, the second as it landed.
    expect(r.handed).toEqual(['touch#1@103,101', 'touch#2@300,100']);
    expect(r.events[1]).toBe(second);
  });

  it('a finger joining one that already turns the view goes straight through', () => {
    const r = rig();
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointermove', 'touch', 1, 140, 100);
    r.send('pointerdown', 'touch', 2, 300, 100, { isPrimary: false });
    expect(r.handed).toEqual(['touch#1@140,100', 'touch#2@300,100']);
  });

  it('after both have lifted, the next finger waits for its slop again', () => {
    const r = rig();
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointerdown', 'touch', 2, 300, 100, { isPrimary: false });
    r.send('pointerup', 'touch', 2, 300, 100, { isPrimary: false });
    r.send('pointerup', 'touch', 1, 100, 100);
    r.handed.length = 0;
    r.send('pointerdown', 'touch', 3, 100, 100);
    expect(r.handed).toEqual([]);
  });

  it('forgets a finger whose lift it never heard when the next first finger lands', () => {
    const r = rig();
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointermove', 'touch', 1, 140, 100);
    r.handed.length = 0;
    // No pointerup. A primary finger means no other finger is down.
    r.send('pointerdown', 'touch', 2, 100, 100);
    expect(r.handed).toEqual([]);
  });

  it('a finger sent again by a drag that let it go is the camera\'s at once, and the second follows', () => {
    const r = rig();
    // What the part drag does when a second finger lands beside its own.
    replayPress(r.canvas, { pointerId: 1, pointerType: 'touch', clientX: 120, clientY: 100 });
    r.send('pointerdown', 'touch', 2, 300, 100, { isPrimary: false });
    expect(r.handed).toEqual(['touch#1@120,100', 'touch#2@300,100']);
    expect(isReplayedPress(r.events[0] as PointerEvent)).toBe(true);
  });
});

describe('two fingers that may be a tap of both', () => {
  const second = { isPrimary: false };

  it('never reach the camera when a tap is what they were', () => {
    const pair = { mayBeTap: false };
    const r = rig(pair);
    r.send('pointerdown', 'touch', 1, 100, 100);
    pair.mayBeTap = true;
    r.send('pointerdown', 'touch', 2, 300, 100, second);
    r.send('pointermove', 'touch', 1, 104, 103);
    r.send('pointermove', 'touch', 2, 296, 98, second);
    r.send('pointerup', 'touch', 1, 104, 103);
    r.send('pointermove', 'touch', 2, 297, 98, second);
    r.send('pointerup', 'touch', 2, 297, 98, second);
    pair.mayBeTap = false;
    expect(r.handed).toEqual([]);
    // Nothing of them is left on the books.
    r.send('pointerdown', 'touch', 3, 100, 100);
    r.send('pointermove', 'touch', 3, 120, 100);
    expect(r.handed).toEqual(['touch#3@120,100']);
  });

  it('are handed over as soon as they cannot be one, from where they were when the second landed', () => {
    const pair = { mayBeTap: false };
    const r = rig(pair);
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointermove', 'touch', 1, 103, 101);
    pair.mayBeTap = true;
    r.send('pointerdown', 'touch', 2, 300, 100, second);
    r.send('pointermove', 'touch', 1, 99, 101);
    r.send('pointermove', 'touch', 2, 304, 100, second);
    expect(r.handed).toEqual([]);
    pair.mayBeTap = false;
    r.send('pointermove', 'touch', 1, 90, 101);
    expect(r.handed).toEqual(['touch#1@103,101', 'touch#2@300,100']);
    r.send('pointermove', 'touch', 2, 320, 100, second);
    expect(r.handed).toHaveLength(2);
  });

  it('are waited for when a drag had the first finger and sent it again', () => {
    const pair = { mayBeTap: true };
    const r = rig(pair);
    replayPress(r.canvas, { pointerId: 1, pointerType: 'touch', clientX: 120, clientY: 100 });
    r.send('pointerdown', 'touch', 2, 300, 100, second);
    expect(r.handed).toEqual([]);
    pair.mayBeTap = false;
    r.send('pointermove', 'touch', 2, 320, 100, second);
    expect(r.handed).toEqual(['touch#1@120,100', 'touch#2@300,100']);
  });

  it('go to the camera with a third finger, and before a pen that lands beside them', () => {
    const pair = { mayBeTap: false };
    for (const [kind, handed] of [
      ['touch', ['touch#1@100,100', 'touch#2@300,100', 'touch#5@400,400']],
      // The camera cannot mix a pen with fingers: they were first.
      ['pen', ['touch#1@100,100', 'touch#2@300,100']],
    ] as const) {
      const r = rig(pair);
      r.send('pointerdown', 'touch', 1, 100, 100);
      pair.mayBeTap = true;
      r.send('pointerdown', 'touch', 2, 300, 100, second);
      pair.mayBeTap = false;
      r.send('pointerdown', kind, 5, 400, 400, { isPrimary: kind === 'pen' });
      r.send('pointermove', kind, 5, 460, 400, { isPrimary: kind === 'pen' });
      expect(r.handed).toEqual(handed);
      r.send('pointerup', kind, 5, 460, 400);
      r.gate.dispose();
    }
  });

  it('of which one has lifted leave a single finger: it waits for its slop and turns the view from where it is', () => {
    const pair = { mayBeTap: false };
    const r = rig(pair);
    r.send('pointerdown', 'touch', 1, 100, 100);
    pair.mayBeTap = true;
    r.send('pointerdown', 'touch', 2, 300, 100, second);
    r.send('pointerup', 'touch', 1, 100, 100);
    r.send('pointermove', 'touch', 2, 305, 100, second);
    expect(r.handed).toEqual([]);
    pair.mayBeTap = false;
    r.send('pointermove', 'touch', 2, 320, 100, second);
    expect(r.handed).toEqual(['touch#2@320,100']);
  });
});

describe('a pointer spent on a long press', () => {
  it('is never handed on, however far it moves afterwards', () => {
    const r = rig();
    r.send('pointerdown', 'touch', 1, 100, 100);
    const unspend = spendPointer(1);
    r.send('pointermove', 'touch', 1, 180, 100);
    r.send('pointerup', 'touch', 1, 180, 100);
    unspend();
    expect(r.handed).toEqual([]);
    // The next press of the same finger is a new one.
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointermove', 'touch', 1, 180, 100);
    expect(r.handed).toEqual(['touch#1@180,100']);
  });
});

describe('pen and fingers together', () => {
  it('a finger landing while a pen is in contact gets nothing: it is the hand that holds the pen', () => {
    const r = rig();
    r.send('pointerdown', 'pen', 5, 100, 100);
    r.send('pointerdown', 'touch', 1, 400, 400);
    r.send('pointermove', 'touch', 1, 460, 400);
    expect(r.handed).toEqual([]);
    r.send('pointerup', 'pen', 5, 100, 100);
  });

  it('with pen mode off, a pen landing while a finger turns the view gets nothing', () => {
    const r = rig();
    seePen();
    setPenMode(false);
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointermove', 'touch', 1, 140, 100);
    r.send('pointerdown', 'pen', 5, 400, 400);
    r.send('pointermove', 'pen', 5, 460, 400);
    expect(r.handed).toEqual(['touch#1@140,100']);
    r.send('pointerup', 'pen', 5, 460, 400);
  });

  it('a pen landing while two fingers turn the view gets nothing, in pen mode too', () => {
    const r = rig();
    seePen();
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointerdown', 'touch', 2, 300, 100, { isPrimary: false });
    r.send('pointerdown', 'pen', 5, 400, 400);
    r.send('pointermove', 'pen', 5, 460, 400);
    expect(r.handed).toEqual(['touch#1@100,100', 'touch#2@300,100']);
    r.send('pointerup', 'pen', 5, 460, 400);
  });

  it('in pen mode a finger still navigates: one after its slop, two at once', () => {
    const r = rig();
    seePen();
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointermove', 'touch', 1, 104, 100);
    expect(r.handed).toEqual([]);
    r.send('pointermove', 'touch', 1, 120, 100);
    r.send('pointerdown', 'touch', 2, 300, 100, { isPrimary: false });
    expect(r.handed).toEqual(['touch#1@120,100', 'touch#2@300,100']);
  });

  it('in pen mode a finger\'s press on the canvas is kept for the camera before anyone can claim it', () => {
    const r = rig();
    seePen();
    const seen: boolean[] = [];
    // A claimer further out than the canvas, as the gizmo is.
    r.canvas.parentElement!.addEventListener('pointerdown', (e) => { seen.push(isReplayedPress(e)); }, true);
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointerdown', 'pen', 5, 100, 100);
    r.send('pointerup', 'pen', 5, 100, 100);
    r.send('pointerdown', 'mouse', 7, 100, 100);
    // The finger's is nobody's to claim; the pen's and the mouse's are.
    expect(seen).toEqual([true, false, false]);
  });

  it('with pen mode off, or on anything but the canvas, a finger\'s press is its own', () => {
    const r = rig();
    seePen();
    const seen: boolean[] = [];
    document.body.addEventListener('pointerdown', (e) => { seen.push(isReplayedPress(e)); }, true);
    r.canvas.parentElement!.dispatchEvent(pointer('pointerdown', 'touch', 1, 10, 10));
    setPenMode(false);
    r.send('pointerdown', 'touch', 1, 100, 100);
    expect(seen).toEqual([false, false]);
  });
});

// The same, on the real library: what the gate hands on is all it hears.

function eyeOf(cc: CameraControls): Vector3 {
  return cc.getPosition(new Vector3());
}

function realRig(pair: { mayBeTap: boolean } = { mayBeTap: false }) {
  const canvas = canvasElement();
  const camera = new OrthographicCamera(-W / 20, W / 20, H / 20, -H / 20, 0.1, 1000);
  const cc = new CameraControls(camera);
  const press = connectBehindGate(cc, canvas);
  cc.setLookAt(40, -40, 30, 0, 0, 0, false);
  cc.update(0);
  const gate = new CameraGate({
    element: canvas,
    toCamera: (p) => press(p as PointerEvent),
    endCameraDrag: () => cc.cancel(),
    pairMayBeTap: () => pair.mayBeTap,
  });
  const send = (type: string, kind: PointerKind, id: number, x: number, y: number, init: Init = {}) => {
    const e = pointer(type, kind, id, x, y, init);
    // Presses land on the canvas; the library follows moves and lifts on the document.
    (type === 'pointerdown' ? canvas : document).dispatchEvent(e);
    cc.update(1);
    return e;
  };
  const settle = () => {
    for (let i = 0; i < 30; i += 1) {
      cc.update(1);
    }
  };
  return { canvas, cc, gate, send, settle };
}

// The hand that holds the pen rests on the glass. In pen mode the gate keeps
// it from turning the view, by where the pen is and by how wide the contact
// is; with the mode off, and for a mouse, none of it applies.
describe('the palm of the writing hand, in pen mode', () => {
  const penModeAtRest = seePen;
  const hover = { buttons: 0 };
  const palm = { width: PALM_CONTACT_MIN_PX + 40, height: 60 };

  it('a pen touching down ends the turn of the one finger that landed before it, and that finger is ignored until it lifts', () => {
    const r = rig();
    penModeAtRest();
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointermove', 'touch', 1, 140, 100);
    expect(r.handed).toEqual(['touch#1@140,100']);
    r.send('pointerdown', 'pen', 5, 400, 400);
    expect(r.handed).toEqual(['touch#1@140,100', 'end']);
    // The palm slides on while the pen writes: nothing of it reaches the camera.
    r.send('pointermove', 'touch', 1, 220, 100);
    r.send('pointerup', 'pen', 5, 400, 400);
    vi.advanceTimersByTime(PALM_GUARD_AFTER_PEN_MS + 1);
    r.send('pointermove', 'touch', 1, 300, 100);
    expect(r.handed).toEqual(['touch#1@140,100', 'end']);
    // Lifted and landed again, it is a finger like any other.
    r.send('pointerup', 'touch', 1, 300, 100);
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointermove', 'touch', 1, 130, 100);
    expect(r.handed).toEqual(['touch#1@140,100', 'end', 'touch#1@130,100']);
  });

  it('the pen that took the view from the palm turns it itself', () => {
    const r = rig();
    penModeAtRest();
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointermove', 'touch', 1, 140, 100);
    r.send('pointerdown', 'pen', 5, 400, 400);
    r.send('pointermove', 'pen', 5, 460, 400);
    expect(r.handed).toEqual(['touch#1@140,100', 'end', 'pen#5@460,400']);
  });

  it('a pen coming into range drops a finger still waiting for its slop: it never reaches the camera', () => {
    const r = rig();
    penModeAtRest();
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointermove', 'pen', 5, 400, 400, hover);
    r.send('pointermove', 'touch', 1, 180, 100);
    expect(r.handed).toEqual([]);
  });

  it('a pen coming into range ends a one-finger turn; one that was already there and moves on does not', () => {
    const r = rig();
    penModeAtRest();
    // In range first: its arrival finds no finger.
    r.send('pointermove', 'pen', 5, 400, 400, hover);
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointermove', 'touch', 1, 140, 100);
    r.send('pointermove', 'pen', 5, 410, 400, hover);
    expect(r.handed).toEqual(['touch#1@140,100']);
    // Out of range and back in: an arrival.
    r.send('pointerout', 'pen', 5, 410, 400, hover);
    r.send('pointermove', 'pen', 5, 420, 400, hover);
    expect(r.handed).toEqual(['touch#1@140,100', 'end']);
  });

  it('two fingers already navigating go on when a pen arrives', () => {
    const r = rig();
    penModeAtRest();
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointerdown', 'touch', 2, 300, 100, { isPrimary: false });
    r.send('pointermove', 'pen', 5, 400, 400, hover);
    r.send('pointerdown', 'pen', 5, 400, 400);
    expect(r.handed).toEqual(['touch#1@100,100', 'touch#2@300,100']);
  });

  it('a finger landing alone just after the pen lifts starts nothing; after the guard it turns the view', () => {
    const r = rig();
    penModeAtRest();
    r.send('pointerdown', 'pen', 5, 400, 400);
    r.send('pointerup', 'pen', 5, 400, 400);
    vi.advanceTimersByTime(PALM_GUARD_AFTER_PEN_MS - 50);
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointermove', 'touch', 1, 160, 100);
    expect(r.handed).toEqual([]);
    // Still down long after: ignored until it lifts, not until the clock says.
    vi.advanceTimersByTime(PALM_GUARD_AFTER_PEN_MS * 3);
    r.send('pointermove', 'touch', 1, 220, 100);
    expect(r.handed).toEqual([]);
    r.send('pointerup', 'touch', 1, 220, 100);
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointermove', 'touch', 1, 160, 100);
    expect(r.handed).toEqual(['touch#1@160,100']);
  });

  it('the guard also follows a pen that leaves range without having touched', () => {
    const r = rig();
    penModeAtRest();
    r.send('pointermove', 'pen', 5, 400, 400, hover);
    r.send('pointerout', 'pen', 5, 400, 400, hover);
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointermove', 'touch', 1, 160, 100);
    expect(r.handed).toEqual([]);
  });

  it('a pen moving from one element to the next has not left range', () => {
    const r = rig();
    penModeAtRest();
    r.send('pointermove', 'pen', 5, 400, 400, hover);
    r.send('pointerout', 'pen', 5, 400, 400, { ...hover, relatedTarget: document.body });
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointermove', 'touch', 1, 160, 100);
    expect(r.handed).toEqual(['touch#1@160,100']);
  });

  it('within the guard a finger beside a resting, ignored palm is alone and is ignored too; a second beside a real one is a pinch', () => {
    const r = rig();
    penModeAtRest();
    r.send('pointerdown', 'pen', 5, 400, 400);
    r.send('pointerup', 'pen', 5, 400, 400);
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointerdown', 'touch', 2, 300, 100, { isPrimary: false });
    r.send('pointermove', 'touch', 2, 360, 100, { isPrimary: false });
    expect(r.handed).toEqual([]);
    r.send('pointerup', 'touch', 1, 100, 100);
    r.send('pointerup', 'touch', 2, 360, 100, { isPrimary: false });
    vi.advanceTimersByTime(PALM_GUARD_AFTER_PEN_MS + 1);
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointerdown', 'touch', 2, 300, 100, { isPrimary: false });
    expect(r.handed).toEqual(['touch#1@100,100', 'touch#2@300,100']);
  });

  it('a contact too wide for a fingertip is a palm: it turns nothing and is no first finger for a second to join', () => {
    const r = rig();
    penModeAtRest();
    r.send('pointerdown', 'touch', 1, 100, 100, palm);
    r.send('pointermove', 'touch', 1, 180, 100, palm);
    expect(r.handed).toEqual([]);
    // The other hand's finger is alone as far as the camera goes: it waits for its slop.
    r.send('pointerdown', 'touch', 2, 400, 300, { isPrimary: false, width: 30, height: 30 });
    expect(r.handed).toEqual([]);
    r.send('pointermove', 'touch', 2, 440, 300, { isPrimary: false, width: 30, height: 30 });
    expect(r.handed).toEqual(['touch#2@440,300']);
  });

  it('a palm landing beside a finger that turns the view does not make it a pinch', () => {
    const r = rig();
    penModeAtRest();
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointermove', 'touch', 1, 140, 100);
    r.send('pointerdown', 'touch', 2, 500, 400, { isPrimary: false, ...palm });
    expect(r.handed).toEqual(['touch#1@140,100']);
  });

  it('a lone contact that spreads into a palm is dropped, waiting or turning; part of a pinch it stays', () => {
    const r = rig();
    penModeAtRest();
    r.send('pointerdown', 'touch', 1, 100, 100, { width: 30, height: 30 });
    r.send('pointermove', 'touch', 1, 103, 100, palm);
    r.send('pointermove', 'touch', 1, 180, 100, palm);
    expect(r.handed).toEqual([]);
    r.send('pointerup', 'touch', 1, 180, 100);

    r.send('pointerdown', 'touch', 1, 100, 100, { width: 30, height: 30 });
    r.send('pointermove', 'touch', 1, 140, 100, { width: 30, height: 30 });
    r.send('pointermove', 'touch', 1, 150, 100, palm);
    expect(r.handed).toEqual(['touch#1@140,100', 'end']);
    r.send('pointerup', 'touch', 1, 150, 100);

    r.handed.length = 0;
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointerdown', 'touch', 2, 300, 100, { isPrimary: false });
    r.send('pointermove', 'touch', 2, 310, 100, { isPrimary: false, ...palm });
    expect(r.handed).toEqual(['touch#1@100,100', 'touch#2@300,100']);
  });

  it('the sizes a platform reports where it measures nothing are no palm', () => {
    for (const size of [{}, { width: 1, height: 1 }, { width: 23, height: 23 }, { width: 0, height: 0 }]) {
      const r = rig();
      penModeAtRest();
      r.send('pointerdown', 'touch', 1, 100, 100, size);
      r.send('pointermove', 'touch', 1, 140, 100, size);
      expect(r.handed).toEqual(['touch#1@140,100']);
      r.send('pointerup', 'touch', 1, 140, 100);
      r.gate.dispose();
      resetInputMode();
    }
  });

  it('with pen mode off none of it applies: the pen arriving, the guard after it, the width', () => {
    const r = rig();
    seePen();
    setPenMode(false);
    // A wide contact, landing right after the pen lifted.
    r.send('pointerdown', 'pen', 5, 400, 400);
    r.send('pointerup', 'pen', 5, 400, 400);
    r.send('pointerdown', 'touch', 1, 100, 100, palm);
    r.send('pointermove', 'touch', 1, 140, 100, palm);
    expect(r.handed).toEqual(['touch#1@140,100']);
    r.send('pointermove', 'pen', 5, 400, 400, hover);
    r.send('pointerout', 'pen', 5, 400, 400, hover);
    r.send('pointermove', 'pen', 5, 400, 400, hover);
    r.send('pointermove', 'touch', 1, 150, 100, palm);
    expect(r.handed).toEqual(['touch#1@140,100']);
  });

  it('a mouse is never taken for a palm, whatever size it reports and wherever the pen is', () => {
    const r = rig();
    penModeAtRest();
    r.send('pointerdown', 'pen', 5, 400, 400);
    r.send('pointerup', 'pen', 5, 400, 400);
    const press = r.send('pointerdown', 'mouse', 1, 100, 100, palm);
    r.send('pointermove', 'pen', 5, 400, 400, hover);
    expect(r.events).toEqual([press]);
    expect(r.handed).toHaveLength(1);
  });

  it('a gate that is gone no longer hears the pen', () => {
    const r = rig();
    penModeAtRest();
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointermove', 'touch', 1, 140, 100);
    r.gate.dispose();
    r.send('pointerdown', 'pen', 5, 400, 400);
    expect(r.handed).toEqual(['touch#1@140,100']);
  });
});

describe('the gate in front of camera-controls', () => {
  it('a turn taken from a palm stops where it is: no jump, and the palm moves the view no further', () => {
    const r = realRig();
    seePen();
    r.send('pointerdown', 'touch', 1, 300, 300);
    r.send('pointermove', 'touch', 1, 340, 300);
    r.send('pointermove', 'touch', 1, 380, 300);
    r.settle();
    const turned = eyeOf(r.cc);
    r.send('pointerdown', 'pen', 5, 600, 400);
    r.settle();
    expect(eyeOf(r.cc).distanceTo(turned)).toBeLessThan(1e-6);
    r.send('pointermove', 'touch', 1, 460, 300);
    r.send('pointerup', 'touch', 1, 460, 300);
    r.settle();
    expect(eyeOf(r.cc).distanceTo(turned)).toBeLessThan(1e-6);
    r.send('pointerup', 'pen', 5, 600, 400);
    r.cc.dispose();
  });

  it('connects everything but the press handler, and leaves the canvas as it found it', () => {
    const canvas = canvasElement();
    const cc = new CameraControls(new OrthographicCamera(-1, 1, 1, -1, 0.1, 10));
    const press = connectBehindGate(cc, canvas);
    expect(typeof press).toBe('function');
    expect(Object.prototype.hasOwnProperty.call(canvas, 'addEventListener')).toBe(false);
    expect(canvas.style.touchAction).toBe('none');
    // The library hears no press of its own accord.
    const before = eyeOf(cc);
    canvas.dispatchEvent(pointer('pointerdown', 'mouse', 1, 100, 100));
    document.dispatchEvent(pointer('pointermove', 'mouse', 1, 200, 100));
    cc.update(1);
    expect(eyeOf(cc).distanceTo(before)).toBe(0);
    cc.dispose();
  });

  for (const kind of ['touch', 'pen'] as const) {
    it(`a ${kind}'s tap that drifts 6 px leaves the camera exactly where it was`, () => {
      const r = realRig();
      const before = eyeOf(r.cc);
      r.send('pointerdown', kind, 1, 400, 300);
      r.send('pointermove', kind, 1, 403, 302);
      r.send('pointermove', kind, 1, 406, 304);
      r.send('pointerup', kind, 1, 406, 304);
      r.settle();
      expect(eyeOf(r.cc).toArray()).toEqual(before.toArray());
      r.cc.dispose();
    });

    it(`a ${kind}'s drag turns the view, by its travel past the slop and no more`, () => {
      // The same 100 px of travel, once behind the gate and once from a
      // press the library hears at once: the gated drag starts where the
      // slop ended (12 px in), so it turns by 88 px' worth — no jump to make
      // up for the wait.
      const turnOf = (downX: number, viaGate: boolean): number => {
        const r = realRig();
        const start = r.cc.azimuthAngle;
        if (viaGate) {
          r.send('pointerdown', kind, 1, downX, 300);
        } else {
          replayPress(r.canvas, { pointerId: 1, pointerType: kind, clientX: downX, clientY: 300 });
          r.cc.update(1);
        }
        for (const x of [312, 350, 400]) {
          r.send('pointermove', kind, 1, x, 300);
        }
        r.send('pointerup', kind, 1, 400, 300);
        r.settle();
        const turned = r.cc.azimuthAngle - start;
        r.cc.dispose();
        return turned;
      };
      const gated = turnOf(300, true);
      expect(Math.abs(gated)).toBeGreaterThan(0.1);
      expect(gated).toBeCloseTo(turnOf(312, false), 6);
    });
  }

  it('a mouse drag turns the view from its very first pixel, as it always has', () => {
    const r = realRig();
    const start = r.cc.azimuthAngle;
    r.send('pointerdown', 'mouse', 1, 300, 300);
    r.send('pointermove', 'mouse', 1, 303, 300);
    r.send('pointerup', 'mouse', 1, 303, 300);
    r.settle();
    expect(r.cc.azimuthAngle).not.toBe(start);
    r.cc.dispose();
  });

  it('a pinch starts at once and from where the fingers are: no zoom until they move', () => {
    const r = realRig();
    const zoom = r.cc.camera.zoom;
    r.send('pointerdown', 'touch', 1, 300, 300);
    r.send('pointermove', 'touch', 1, 305, 300);
    r.send('pointerdown', 'touch', 2, 500, 300, { isPrimary: false });
    r.settle();
    expect(r.cc.camera.zoom).toBe(zoom);
    // Spreading by a few pixels already zooms: no dead zone for two fingers.
    r.send('pointermove', 'touch', 2, 506, 300, { isPrimary: false });
    r.send('pointermove', 'touch', 1, 299, 300);
    r.settle();
    expect(r.cc.camera.zoom).toBeGreaterThan(zoom);
    r.cc.dispose();
  });
});

describe('a pair held back until it cannot be a tap, on the real library', () => {
  it('ends as far slid and as far zoomed as one that was never held back', () => {
    const slideOf = (held: boolean): number[] => {
      const pair = { mayBeTap: held };
      const r = realRig(pair);
      r.cc.touches.two = CameraControls.ACTION.TOUCH_ZOOM_TRUCK;
      r.send('pointerdown', 'touch', 1, 300, 300);
      r.send('pointerdown', 'touch', 2, 500, 300, { isPrimary: false });
      r.send('pointermove', 'touch', 1, 306, 304);
      r.send('pointermove', 'touch', 2, 507, 303, { isPrimary: false });
      pair.mayBeTap = false;
      r.send('pointermove', 'touch', 1, 320, 310);
      r.send('pointermove', 'touch', 2, 540, 306, { isPrimary: false });
      r.send('pointermove', 'touch', 1, 360, 330);
      r.send('pointermove', 'touch', 2, 600, 320, { isPrimary: false });
      r.send('pointerup', 'touch', 1, 360, 330);
      r.send('pointerup', 'touch', 2, 600, 320, { isPrimary: false });
      r.settle();
      const target = r.cc.getTarget(new Vector3());
      const zoom = r.cc.camera.zoom;
      r.gate.dispose();
      r.cc.dispose();
      return [...target.toArray(), zoom];
    };
    const held = slideOf(true);
    const free = slideOf(false);
    expect(free[3]).not.toBe(1);
    // Zoom and slide are taken in turns along the way, so not to the last
    // digit: within a pixel, 0.1 of the scene here.
    held.forEach((value, i) => expect(Math.abs(value - free[i])).toBeLessThan(0.1));
  });

  it('leaves the camera exactly where it was when it is a tap, however the fingers drift inside their slop', () => {
    const r = realRig({ mayBeTap: true });
    const before = [...eyeOf(r.cc).toArray(), r.cc.camera.zoom];
    let begun = 0;
    r.cc.addEventListener('controlstart', () => { begun += 1; });
    r.send('pointerdown', 'touch', 1, 300, 300);
    r.send('pointerdown', 'touch', 2, 500, 300, { isPrimary: false });
    r.send('pointermove', 'touch', 1, 306, 304);
    r.send('pointermove', 'touch', 2, 494, 296, { isPrimary: false });
    r.send('pointerup', 'touch', 2, 494, 296, { isPrimary: false });
    r.send('pointerup', 'touch', 1, 306, 304);
    r.settle();
    expect([...eyeOf(r.cc).toArray(), r.cc.camera.zoom]).toEqual(before);
    expect(begun).toBe(0);
    r.cc.dispose();
  });
});

describe('pan speed', () => {
  it('a pen slides the model as far as it travels in the orthographic view, as fingers do', () => {
    expect(truckSpeedFor('pen', true)).toBe(1);
    expect(truckSpeedFor('touch', true)).toBe(1);
    expect(truckSpeedFor('pen', false)).toBe(2);
    expect(truckSpeedFor('mouse', true)).toBe(2);
  });
});
