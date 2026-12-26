// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// One sketch unit per client pixel: where the value is asked to be reads
// straight off the events.
vi.mock('../src/interactive/sketch-plane-utils', async (original) => ({
  ...(await original<typeof import('../src/interactive/sketch-plane-utils')>()),
  projectToSketch: (_ctx: unknown, _plane: unknown, x: number, y: number) => [x, y],
}));

import { SolvedConstraintToolbarService } from '../src/interactive/solved-constraint-toolbar/solved-constraint-toolbar-service';
import { ClaimedPress } from '../src/interactive/drag-move-handler/claimed-press';
import { isReplayedPress, reservePressForCamera } from '../src/input/drag-session';
import { resetInputMode } from '../src/input/input-mode';
import { forgetPenHover } from '../src/input/pointer-hover';
import { notePointerKindInUse, type PointerKind } from '../src/input/pointer-kind';

// Placing a dimension, by a mouse, a finger and a pen. The flow used to
// listen to mouse events: a finger reached it only through the burst a
// browser sends after a clean tap, so the value never followed a contact and
// a tap dropped it blind.
//
// The mouse keeps what it had: the value rides the cursor, a click drops it,
// a drag is the camera's. A pen that hovers is a mouse. A finger, and a pen
// that does not hover, press to show the value, slide to move it and lift to
// drop it; the camera never hears of that press, and a second finger takes
// the gesture for the camera with nothing placed.

const CIRCLE = { entityId: 1, kind: 'circle' } as any;
const OTHER_CIRCLE = { entityId: 2, kind: 'circle' } as any;
const DIAMETER = { kind: 'diameter', axisChoice: false, tangencyChoice: false } as any;

/**
 * Pointer 1 is the first contact — the primary pointer, as the only mouse or
 * pen always is and the first finger down is; any other id is a finger that
 * landed while it was down.
 */
function pointer(type: string, kind: PointerKind, pointerId: number, x: number, y: number, buttons?: number): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerType: kind, pointerId, clientX: x, clientY: y,
    button: type === 'pointermove' ? -1 : 0,
    buttons: buttons ?? (type === 'pointerup' || type === 'pointercancel' ? 0 : 1),
    isPrimary: pointerId === 1,
  });
}

const cleanups: (() => void)[] = [];

function makeRig(opts: { dragClaimsPresses?: boolean } = {}) {
  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  (canvas as any).setPointerCapture = () => {};
  (canvas as any).releasePointerCapture = () => {};

  if (opts.dragClaimsPresses) {
    // The geometry drag: on the canvas before the placement starts, it
    // claims the press it finds geometry under.
    canvas.addEventListener('pointerdown', (e) => {
      if (ClaimedPress.isSpokenFor(e, canvas)) {
        return;
      }
      ClaimedPress.claim(e, canvas, { mouseDragPx: 4, onMove: () => {}, onRelease: () => {}, onTakenAway: () => {} });
    }, true);
  }

  // What the camera is to the real canvas: its gate hears a press in the
  // bubble phase, and the library ends a drag on the `pointerup` it hears at
  // the document.
  const camPresses: { id: number; replayed: boolean }[] = [];
  canvas.addEventListener('pointerdown', (e) => {
    camPresses.push({ id: e.pointerId, replayed: isReplayedPress(e) });
  });
  const camReleases: number[] = [];
  const onDocumentUp = (e: Event) => { camReleases.push((e as PointerEvent).pointerId); };
  document.addEventListener('pointerup', onDocumentUp);
  // What the hover handler is: it reads its selection click from the
  // `pointerup` on the canvas, bubble phase.
  const selectionClicks: number[] = [];
  canvas.addEventListener('pointerup', (e) => { selectionClicks.push(e.pointerId); });

  const svc: any = Object.create(SolvedConstraintToolbarService.prototype);
  svc.ctx = { renderer: { domElement: canvas } };
  svc.model = { plane: {} };
  svc.valueInput = { hide: vi.fn(), isVisible: false };
  svc.preview = { clear: vi.fn(), show: vi.fn() };
  svc.placement = null;
  svc.placementDown = null;
  svc.placementHold = null;
  svc.pointer = null;
  svc.dimensionArmed = false;
  svc.handler = { hoverPick: () => null };
  svc.boundPointerMove = svc.handlePointerMove.bind(svc);
  svc.boundPlacementDown = svc.handlePlacementDown.bind(svc);
  svc.boundPlacementUp = svc.handlePlacementUp.bind(svc);
  svc.boundPlacementCancel = svc.handlePlacementCancel.bind(svc);
  svc.boundPlacementHold = svc.handlePlacementHold.bind(svc);
  // The dimension is drawn where it is asked to be; the geometry of that is
  // the preview's own business.
  svc.drawPlacement = (p: any) => {
    p.label = p.cursor ? { at: [...p.cursor] } : null;
    return 'placing';
  };
  const placed: ([number, number] | null)[] = [];
  svc.openValueInput = (_id: string, _picks: unknown, _sector: unknown, _axis: unknown, _rawKey: unknown, label?: { at: [number, number] }) => {
    placed.push(label ? label.at : null);
  };
  // What show() does for the value's ride.
  window.addEventListener('pointermove', svc.boundPointerMove);

  cleanups.push(() => {
    svc.cancelPlacement();
    window.removeEventListener('pointermove', svc.boundPointerMove);
    document.removeEventListener('pointerup', onDocumentUp);
    canvas.remove();
  });

  const send = (type: string, kind: PointerKind, id: number, x: number, y: number, buttons?: number) => {
    const e = pointer(type, kind, id, x, y, buttons);
    canvas.dispatchEvent(e);
    return e;
  };
  /** Start placing with a pointer of `kind` in use — the one that clicked the bar's button. */
  const start = (kind: PointerKind) => {
    notePointerKindInUse(kind);
    svc.startPlacement('dimension', [CIRCLE], DIAMETER);
  };
  const cursor = (): [number, number] | null => svc.placement?.cursor ?? null;

  return { canvas, svc, send, start, cursor, placed, camPresses, camReleases, selectionClicks };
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

describe('placing a dimension with the mouse', () => {
  it('rides the cursor and is dropped by a click, which the selection never hears and the camera hears the end of', () => {
    const rig = makeRig();
    rig.send('pointermove', 'mouse', 1, 80, 90, 0);
    rig.start('mouse');
    // It begins under the cursor, where the pointer already is.
    expect(rig.cursor()).toEqual([80, 90]);

    rig.send('pointermove', 'mouse', 1, 120, 130, 0);
    expect(rig.cursor()).toEqual([120, 130]);

    rig.send('pointerdown', 'mouse', 1, 120, 130);
    // The press is everyone's: the camera has it, as it always had.
    expect(rig.camPresses).toEqual([{ id: 1, replayed: false }]);
    rig.send('pointerup', 'mouse', 1, 122, 131);

    expect(rig.placed).toEqual([[122, 131]]);
    expect(rig.svc.placement).toBeNull();
    // The click that places is not a selection click...
    expect(rig.selectionClicks).toEqual([]);
    // ...and the camera, which was given the press, is told it is over.
    expect(rig.camReleases).toEqual([1]);
  });

  it('leaves a press that travels to the camera: nothing is placed, and the release is everyone\'s', () => {
    const rig = makeRig();
    rig.start('mouse');
    rig.send('pointerdown', 'mouse', 1, 100, 100);
    rig.send('pointermove', 'mouse', 1, 130, 100);
    rig.send('pointerup', 'mouse', 1, 130, 100);

    expect(rig.placed).toEqual([]);
    expect(rig.svc.placement).not.toBeNull();
    expect(rig.selectionClicks).toEqual([1]);
    expect(rig.camReleases).toEqual([1]);
  });

  it('keeps the 4 px threshold of the mouse', () => {
    const rig = makeRig();
    rig.start('mouse');
    rig.send('pointerdown', 'mouse', 1, 100, 100);
    rig.send('pointerup', 'mouse', 1, 105, 100);
    expect(rig.placed).toEqual([]);

    rig.send('pointerdown', 'mouse', 1, 100, 100);
    rig.send('pointerup', 'mouse', 1, 104, 100);
    expect(rig.placed).toEqual([[104, 100]]);
  });

  it('leaves the click to the selection when the armed tool takes it as a second pick', () => {
    const rig = makeRig();
    rig.svc.dimensionArmed = true;
    rig.svc.handler = { hoverPick: () => OTHER_CIRCLE };
    rig.start('mouse');
    rig.send('pointerdown', 'mouse', 1, 100, 100);
    rig.send('pointerup', 'mouse', 1, 100, 100);

    expect(rig.placed).toEqual([]);
    expect(rig.selectionClicks).toEqual([1]);
  });

  it('does not follow the cursor over anything but the canvas', () => {
    const rig = makeRig();
    rig.send('pointermove', 'mouse', 1, 80, 90, 0);
    rig.start('mouse');
    const panel = document.createElement('div');
    document.body.appendChild(panel);
    panel.dispatchEvent(pointer('pointermove', 'mouse', 1, 300, 300, 0));
    panel.remove();
    expect(rig.cursor()).toEqual([80, 90]);
  });
});

describe('placing a dimension with a finger', () => {
  it('shows the automatic layout until the finger presses: a finger has no cursor', () => {
    const rig = makeRig();
    // Where a mouse was last seen is not where the finger is.
    rig.send('pointermove', 'mouse', 1, 80, 90, 0);
    rig.start('touch');
    expect(rig.cursor()).toBeNull();
  });

  it('press, slide, lift: the value goes under the contact, follows it, and the lift drops it', () => {
    const rig = makeRig();
    rig.start('touch');

    rig.send('pointerdown', 'touch', 1, 200, 200);
    // The press is the placement's: the camera never hears of it.
    expect(rig.camPresses).toEqual([]);
    expect(rig.cursor()).toEqual([200, 200]);

    // Inside the tap slop as well.
    rig.send('pointermove', 'touch', 1, 203, 200);
    expect(rig.cursor()).toEqual([203, 200]);
    rig.send('pointermove', 'touch', 1, 260, 240);
    expect(rig.cursor()).toEqual([260, 240]);
    expect(rig.placed).toEqual([]);

    rig.send('pointerup', 'touch', 1, 262, 241);
    expect(rig.placed).toEqual([[262, 241]]);
    expect(rig.svc.placement).toBeNull();
    expect(rig.selectionClicks).toEqual([]);
    expect(rig.camPresses).toEqual([]);
  });

  it('a tap drops it at the tap, once', () => {
    const rig = makeRig();
    rig.start('touch');
    rig.send('pointerdown', 'touch', 1, 200, 200);
    rig.send('pointerup', 'touch', 1, 201, 200);

    expect(rig.placed).toEqual([[201, 200]]);
    expect(rig.selectionClicks).toEqual([]);
  });

  it('a second finger gives the press up: nothing is placed and both fingers go to the camera', () => {
    const rig = makeRig();
    rig.start('touch');
    rig.send('pointerdown', 'touch', 1, 200, 200);
    rig.send('pointermove', 'touch', 1, 230, 200);
    expect(rig.cursor()).toEqual([230, 200]);

    rig.send('pointerdown', 'touch', 2, 300, 300);
    // The first finger by a press sent again, from where it is now, and
    // ahead of the second.
    expect(rig.camPresses).toEqual([{ id: 1, replayed: true }, { id: 2, replayed: false }]);
    // The value is back where the press found it: on the automatic layout.
    expect(rig.cursor()).toBeNull();

    // The pinch moves and ends: the value stays out of it.
    rig.send('pointermove', 'touch', 1, 180, 180);
    rig.send('pointermove', 'touch', 2, 340, 340);
    rig.send('pointerup', 'touch', 2, 340, 340);
    rig.send('pointerup', 'touch', 1, 180, 180);

    expect(rig.cursor()).toBeNull();
    expect(rig.placed).toEqual([]);
    expect(rig.svc.placement).not.toBeNull();
    // Their releases are everyone's.
    expect(rig.selectionClicks).toEqual([2, 1]);
  });

  it('a contact the browser cancels places nothing', () => {
    const rig = makeRig();
    rig.start('touch');
    rig.send('pointerdown', 'touch', 1, 200, 200);
    rig.send('pointermove', 'touch', 1, 250, 200);
    rig.send('pointercancel', 'touch', 1, 250, 200);

    expect(rig.placed).toEqual([]);
    expect(rig.cursor()).toBeNull();
    expect(rig.svc.placement).not.toBeNull();

    // The next press is judged afresh.
    rig.send('pointerdown', 'touch', 1, 210, 210);
    rig.send('pointerup', 'touch', 1, 210, 210);
    expect(rig.placed).toEqual([[210, 210]]);
  });

  it('leaves alone a press kept for the camera (fingers only navigate) and one sent again', () => {
    const rig = makeRig();
    rig.start('touch');
    const press = pointer('pointerdown', 'touch', 1, 200, 200);
    reservePressForCamera(press);
    rig.canvas.dispatchEvent(press);
    expect(rig.camPresses).toEqual([{ id: 1, replayed: true }]);

    rig.send('pointermove', 'touch', 1, 240, 200);
    expect(rig.cursor()).toBeNull();
    rig.send('pointerup', 'touch', 1, 200, 200);

    expect(rig.placed).toEqual([]);
    expect(rig.svc.placement).not.toBeNull();
    expect(rig.selectionClicks).toEqual([1]);
  });

  it('a tap on geometry a drag has claimed still drops the value there, and no release is sent on for a camera that never had the press', () => {
    const rig = makeRig({ dragClaimsPresses: true });
    rig.start('touch');
    rig.send('pointerdown', 'touch', 1, 200, 200);
    expect(rig.camPresses).toEqual([]);
    rig.send('pointerup', 'touch', 1, 202, 200);

    expect(rig.placed).toEqual([[202, 200]]);
    expect(rig.selectionClicks).toEqual([]);
    expect(rig.camReleases).toEqual([]);
  });

  it('a tap the armed tool takes as a second pick is the selection\'s, and holds nothing', () => {
    const rig = makeRig();
    rig.svc.dimensionArmed = true;
    rig.svc.handler = { hoverPick: () => OTHER_CIRCLE };
    rig.start('touch');
    rig.send('pointerdown', 'touch', 1, 200, 200);
    expect(rig.camPresses).toEqual([{ id: 1, replayed: false }]);
    rig.send('pointerup', 'touch', 1, 200, 200);

    expect(rig.placed).toEqual([]);
    expect(rig.selectionClicks).toEqual([1]);
  });

  it('lets go of a held press when the placement is cancelled under it', () => {
    const rig = makeRig();
    rig.start('touch');
    rig.send('pointerdown', 'touch', 1, 200, 200);
    rig.svc.cancelPlacement();
    rig.send('pointermove', 'touch', 1, 260, 200);
    rig.send('pointerup', 'touch', 1, 260, 200);
    expect(rig.placed).toEqual([]);
  });
});

describe('placing a dimension with a pen', () => {
  it('a pen that hovers is a mouse: the value rides it, a tap drops it, its press is everyone\'s', () => {
    const rig = makeRig();
    // Seen above the glass, nothing pressed: this pen hovers.
    rig.send('pointermove', 'pen', 1, 80, 90, 0);
    rig.start('pen');
    expect(rig.cursor()).toEqual([80, 90]);
    rig.send('pointermove', 'pen', 1, 120, 130, 0);
    expect(rig.cursor()).toEqual([120, 130]);

    rig.send('pointerdown', 'pen', 1, 120, 130);
    expect(rig.camPresses).toEqual([{ id: 1, replayed: false }]);
    // A pen does not hold still through a tap: it gets its tap slop, not
    // the mouse's 4 px.
    rig.send('pointerup', 'pen', 1, 126, 130);

    expect(rig.placed).toEqual([[126, 130]]);
    expect(rig.selectionClicks).toEqual([]);
  });

  it('a pen that does not hover presses, slides and lifts, as a finger does', () => {
    const rig = makeRig();
    rig.start('pen');
    expect(rig.cursor()).toBeNull();

    rig.send('pointerdown', 'pen', 1, 200, 200);
    expect(rig.camPresses).toEqual([]);
    expect(rig.cursor()).toEqual([200, 200]);
    rig.send('pointermove', 'pen', 1, 250, 220);
    expect(rig.cursor()).toEqual([250, 220]);
    rig.send('pointerup', 'pen', 1, 250, 220);

    expect(rig.placed).toEqual([[250, 220]]);
  });

  it('the palm that lands under the pen neither takes the value nor places it', () => {
    const rig = makeRig();
    rig.start('pen');
    rig.send('pointerdown', 'pen', 1, 200, 200);
    // A finger of the hand that holds the pen: another pointer, primary
    // among the touches.
    const palm = new PointerEvent('pointerdown', {
      bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 7, clientX: 400, clientY: 400,
      button: 0, buttons: 1, isPrimary: true,
    });
    rig.canvas.dispatchEvent(palm);
    expect(rig.camPresses).toEqual([]);
    rig.canvas.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 7, clientX: 420, clientY: 420, buttons: 1, isPrimary: true,
    }));
    expect(rig.cursor()).toEqual([200, 200]);

    rig.send('pointermove', 'pen', 1, 240, 200);
    rig.send('pointerup', 'pen', 1, 240, 200);
    expect(rig.placed).toEqual([[240, 200]]);
  });
});
