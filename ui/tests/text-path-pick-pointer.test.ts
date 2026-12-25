// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// One sketch unit per client pixel, and a pick radius that reads in pixels.
vi.mock('../src/interactive/sketch-plane-utils', async (original) => ({
  ...(await original<typeof import('../src/interactive/sketch-plane-utils')>()),
  projectToSketch: (_ctx: unknown, _plane: unknown, x: number, y: number) => [x, y],
  pixelToSketchThreshold: (_ctx: unknown, px: number) => px,
}));

import { TextEditService } from '../src/interactive/create-feature/text-edit-service';
import { isReplayedPress, reservePressForCamera } from '../src/input/drag-session';
import { resetInputMode } from '../src/input/input-mode';
import { forgetPenHover } from '../src/input/pointer-hover';
import { notePointerKindInUse, type PointerKind } from '../src/input/pointer-kind';

// The text dialog's Path slot: armed, a pick in the viewport names the
// geometry the text follows. It listened to mouse events, so a finger
// reached it only by the burst after a clean tap, and picked blind.
//
// The mouse keeps its click (and its hand cursor over a pickable path); a
// pen that hovers is a mouse. A finger, and a pen that does not hover, press
// to light the path under the contact, slide to another and lift to pick it;
// the camera never hears of that press, and a second finger takes the
// gesture for the camera with nothing picked.

/** Two horizontal paths: the arc's statement along y = 100, the spline's along y = 300. */
const ARC = {
  shapeId: 'arc-0', shapeIds: ['arc-0', 'arc-1'],
  segments: [{ ax: 0, ay: 100, bx: 1000, by: 100 }],
  owner: { name: 'Arc 1', sourceLocation: { filePath: '/ws/a.part.js', line: 4, column: 3 } },
};
const SPLINE = {
  shapeId: 'spl-0', shapeIds: ['spl-0'],
  segments: [{ ax: 0, ay: 300, bx: 1000, by: 300 }],
  owner: { name: '', sourceLocation: { filePath: '/ws/a.part.js', line: 6, column: 3 } },
};

function pointer(type: string, kind: PointerKind, pointerId: number, x: number, y: number, buttons?: number): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerType: kind, pointerId, clientX: x, clientY: y,
    button: type === 'pointermove' ? -1 : 0,
    buttons: buttons ?? (type === 'pointerup' || type === 'pointercancel' ? 0 : 1),
    isPrimary: pointerId === 1,
  });
}

const cleanups: (() => void)[] = [];

function makeRig() {
  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  (canvas as any).setPointerCapture = () => {};
  (canvas as any).releasePointerCapture = () => {};

  const svc: any = Object.create(TextEditService.prototype);
  svc.viewer = { sceneContext: { renderer: { domElement: canvas } } };
  svc.plane = {};
  svc.armed = true;
  svc.pathArmed = false;
  svc.pathIndex = [ARC, SPLINE];
  svc.pathText = null;
  svc.keepRemoved = false;
  svc.pickedPath = null;
  svc.seededPath = null;
  svc.pathDown = null;
  svc.pathHold = null;
  // The tint in the viewport: the shapes lit now, [] for none.
  const lit: string[][] = [];
  svc.pathHighlight = {
    set: (ids: string[]) => { lit.push([...ids]); },
    clear: () => { lit.push([]); },
  };
  const chips: (string | null)[] = [];
  svc.panel = {
    pathSlot: {
      setArmed: vi.fn(),
      setChip: (chip: { label: string } | null) => { chips.push(chip ? chip.label : null); },
    },
    setPathMode: vi.fn(),
    setMessage: vi.fn(),
  };
  svc.schedulePreview = vi.fn();
  svc.boundPathPointerDown = svc.handlePathPointerDown.bind(svc);
  svc.boundPathPointerUp = svc.handlePathPointerUp.bind(svc);
  svc.boundPathPointerMove = svc.handlePathPointerMove.bind(svc);
  svc.boundPathPointerCancel = svc.handlePathPointerCancel.bind(svc);

  // What the camera is to the real canvas: a bubble-phase listener that
  // hears the presses nobody claimed.
  const camPresses: { id: number; replayed: boolean }[] = [];
  canvas.addEventListener('pointerdown', (e) => {
    camPresses.push({ id: e.pointerId, replayed: isReplayedPress(e) });
  });

  svc.togglePathArmed();
  cleanups.push(() => {
    svc.disarmPathPick();
    canvas.remove();
  });

  const send = (type: string, kind: PointerKind, id: number, x: number, y: number, buttons?: number) => {
    const e = pointer(type, kind, id, x, y, buttons);
    canvas.dispatchEvent(e);
    return e;
  };
  const picked = (): number | null => svc.pickedPath?.line ?? null;

  return { canvas, svc, send, picked, lit, chips, camPresses };
}

beforeEach(() => {
  resetInputMode();
  forgetPenHover();
  notePointerKindInUse('mouse');
});

afterEach(() => {
  for (const fn of cleanups.splice(0)) {
    fn();
  }
});

describe('picking a text path with the mouse', () => {
  it('shows the hand over a pickable path and picks it with a click, the press left to the camera', () => {
    const rig = makeRig();
    rig.send('pointermove', 'mouse', 1, 500, 105, 0);
    expect(rig.canvas.style.cursor).toBe('pointer');
    rig.send('pointermove', 'mouse', 1, 500, 200, 0);
    expect(rig.canvas.style.cursor).toBe('');

    rig.send('pointerdown', 'mouse', 1, 500, 105);
    expect(rig.camPresses).toEqual([{ id: 1, replayed: false }]);
    // Nothing is lit by a mouse's press: it saw the hand.
    expect(rig.lit).toEqual([]);
    rig.send('pointerup', 'mouse', 1, 502, 106);

    expect(rig.picked()).toBe(4);
    expect(rig.chips).toEqual(['Arc 1']);
    expect(rig.lit.at(-1)).toEqual(['arc-0', 'arc-1']);
    expect(rig.svc.pathArmed).toBe(false);
  });

  it('keeps its reach of 12 px and its slop of 8 px', () => {
    const rig = makeRig();
    // 13 px off the path: out of reach.
    rig.send('pointerdown', 'mouse', 1, 500, 113);
    rig.send('pointerup', 'mouse', 1, 500, 113);
    expect(rig.picked()).toBeNull();
    // A press that travelled 9 px is a drag of the view, not a click.
    rig.send('pointerdown', 'mouse', 1, 500, 100);
    rig.send('pointerup', 'mouse', 1, 509, 100);
    expect(rig.picked()).toBeNull();
    expect(rig.svc.pathArmed).toBe(true);
    // 11 px off, 8 px travelled: a pick.
    rig.send('pointerdown', 'mouse', 1, 500, 111);
    rig.send('pointerup', 'mouse', 1, 508, 111);
    expect(rig.picked()).toBe(4);
  });

  it('hears nothing once the slot is disarmed', () => {
    const rig = makeRig();
    rig.svc.disarmPathPick();
    rig.send('pointerdown', 'mouse', 1, 500, 100);
    rig.send('pointerup', 'mouse', 1, 500, 100);
    expect(rig.picked()).toBeNull();
  });
});

describe('picking a text path with a finger', () => {
  it('press, slide, lift: the path under the contact is lit, and the lift picks it', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, 500, 110);
    // The press is the pick's: the camera never hears of it.
    expect(rig.camPresses).toEqual([]);
    expect(rig.lit.at(-1)).toEqual(['arc-0', 'arc-1']);
    expect(rig.picked()).toBeNull();

    // Off every path: the tint goes back to what the statement follows — nothing.
    rig.send('pointermove', 'touch', 1, 500, 200);
    expect(rig.lit.at(-1)).toEqual([]);
    // Onto the other one.
    rig.send('pointermove', 'touch', 1, 500, 295);
    expect(rig.lit.at(-1)).toEqual(['spl-0']);

    rig.send('pointerup', 'touch', 1, 500, 296);
    expect(rig.picked()).toBe(6);
    // An unnamed statement's chip says what it is.
    expect(rig.chips).toEqual(['Curve']);
    expect(rig.svc.pathArmed).toBe(false);
    expect(rig.camPresses).toEqual([]);
  });

  it('a tap picks at the tap, with the reach of a finger', () => {
    const rig = makeRig();
    // 16 px off: out of a mouse's reach, within a finger's (12 px × 1.5).
    rig.send('pointerdown', 'touch', 1, 500, 116);
    rig.send('pointerup', 'touch', 1, 500, 116);
    expect(rig.picked()).toBe(4);
  });

  it('sliding off every path and lifting picks nothing, and the slot stays armed', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, 500, 100);
    rig.send('pointermove', 'touch', 1, 500, 200);
    rig.send('pointerup', 'touch', 1, 500, 200);

    expect(rig.picked()).toBeNull();
    expect(rig.lit.at(-1)).toEqual([]);
    expect(rig.svc.pathArmed).toBe(true);
  });

  it('a second finger gives the press up: nothing is picked and both fingers go to the camera', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, 500, 100);
    expect(rig.lit.at(-1)).toEqual(['arc-0', 'arc-1']);

    rig.send('pointerdown', 'touch', 2, 600, 300);
    expect(rig.camPresses).toEqual([{ id: 1, replayed: true }, { id: 2, replayed: false }]);
    // What the press lit is put back.
    expect(rig.lit.at(-1)).toEqual([]);

    rig.send('pointermove', 'touch', 1, 480, 300);
    rig.send('pointerup', 'touch', 2, 600, 300);
    rig.send('pointerup', 'touch', 1, 480, 300);
    expect(rig.picked()).toBeNull();
    expect(rig.svc.pathArmed).toBe(true);
  });

  it('a contact the browser cancels picks nothing', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, 500, 100);
    rig.send('pointercancel', 'touch', 1, 500, 100);
    expect(rig.picked()).toBeNull();
    expect(rig.lit.at(-1)).toEqual([]);
  });

  it('leaves alone a press kept for the camera (fingers only navigate)', () => {
    const rig = makeRig();
    const press = pointer('pointerdown', 'touch', 1, 500, 100);
    reservePressForCamera(press);
    rig.canvas.dispatchEvent(press);
    expect(rig.camPresses).toEqual([{ id: 1, replayed: true }]);
    expect(rig.lit).toEqual([]);

    rig.send('pointerup', 'touch', 1, 500, 100);
    expect(rig.picked()).toBeNull();
  });

  it('lets go of a held press when the slot is disarmed under it', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, 500, 100);
    rig.svc.disarmPathPick();
    expect(rig.lit.at(-1)).toEqual([]);
    rig.send('pointerup', 'touch', 1, 500, 100);
    expect(rig.picked()).toBeNull();
  });
});

describe('picking a text path with a pen', () => {
  it('a pen that hovers is a mouse: the hand shows, a tap picks, its press is everyone\'s', () => {
    const rig = makeRig();
    // Seen above the glass, nothing pressed: this pen hovers.
    rig.send('pointermove', 'pen', 1, 500, 100, 0);
    expect(rig.canvas.style.cursor).toBe('pointer');

    rig.send('pointerdown', 'pen', 1, 500, 100);
    expect(rig.camPresses).toEqual([{ id: 1, replayed: false }]);
    expect(rig.lit).toEqual([]);
    rig.send('pointerup', 'pen', 1, 503, 100);
    expect(rig.picked()).toBe(4);
  });

  it('a pen that does not hover presses, slides and lifts, as a finger does', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'pen', 1, 500, 100);
    expect(rig.camPresses).toEqual([]);
    expect(rig.lit.at(-1)).toEqual(['arc-0', 'arc-1']);
    rig.send('pointermove', 'pen', 1, 500, 300);
    rig.send('pointerup', 'pen', 1, 500, 300);
    expect(rig.picked()).toBe(6);
  });
});
