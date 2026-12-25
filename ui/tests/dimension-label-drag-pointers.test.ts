// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Object3D, PerspectiveCamera, Scene, Vector3 } from 'three';
import { DimensionLabelDragHandler } from '../src/interactive/drag-move-handler/dimension-label-drag-handler';
import { isReplayedPress } from '../src/input/drag-session';
import type { PointerKind } from '../src/input/pointer-kind';

// The label drag belongs to the pointer that pressed the label. It used to
// listen on the window for ANY pointer's moves and releases and never heard
// a cancel, and it began after 4 px whatever pressed: a finger's tap on a
// dimension — the tap that selects it, the double tap that edits it — wrote
// a `.labelAt()` into the statement. The placement maths and the write are
// stand-ins here: what is under test is whose press it is, when it is a
// drag, and how it ends.

const mocks = vi.hoisted(() => ({
  setDimensionLabel: vi.fn(async () => ({ success: true })),
}));

vi.mock('../src/sketch-solver-client', () => ({
  dimensionFrame: () => ({}),
}));

// The label lands where the cursor is: its coordinates are the sketch point.
vi.mock('../src/interactive/dimension-label-placer', () => ({
  DimensionLabelPlacer: class {
    coordsFor(_plane: unknown, _frame: unknown, center: [number, number]) {
      return [center[0], center[1]];
    }
  },
}));

vi.mock('../src/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  setDimensionLabel: mocks.setDimensionLabel,
}));

vi.mock('../src/interactive/sketch-plane-utils', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  projectToSketch: (_ctx: unknown, _plane: unknown, clientX: number, clientY: number) => [clientX, clientY],
}));

/**
 * Pointer 1 is the first contact — the primary pointer, as the only mouse or
 * pen always is and the first finger down is; any other id is a finger that
 * landed while it was down.
 */
function pointer(type: string, kind: PointerKind, pointerId: number, x: number, y: number, isPrimary = pointerId === 1): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerType: kind, pointerId, clientX: x, clientY: y,
    button: 0, buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
    isPrimary,
  });
}

/** Where the label sat before any drag. */
const BEFORE: [number, number] = [7, 9];

const rigs: { canvas: HTMLElement; handler: DimensionLabelDragHandler }[] = [];

function makeRig() {
  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  canvas.getBoundingClientRect = () => ({
    left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0, toJSON: () => ({}),
  }) as DOMRect;
  const captures: string[] = [];
  (canvas as any).setPointerCapture = (id: number) => { captures.push(`set:${id}`); };
  (canvas as any).releasePointerCapture = (id: number) => { captures.push(`release:${id}`); };

  const constraint: any = {
    obj: { id: 'd1', sourceLocation: { line: 4, filePath: '/ws/a.part.js' } },
    kind: 'distance',
    label: BEFORE,
  };
  const model = { constraints: [constraint] };
  const sketchMesh: any = new Object3D();
  sketchMesh.userData = { isSketchRoot: true, sketchObjectId: 'sk', solvedBadgeTargets: [] };
  sketchMesh.solved = model;
  sketchMesh.refreshConstraintGlyphs = vi.fn();
  const scene = new Scene();
  scene.add(sketchMesh);
  const camera = new PerspectiveCamera(50, 800 / 600, 0.1, 1000);
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);

  // The camera is never switched off for a drag any more: the claimed press
  // is kept from it instead. Every write to `enabled` is on record.
  const cameraWrites: boolean[] = [];
  const cameraControls = {
    get enabled() { return true; },
    set enabled(value: boolean) { cameraWrites.push(value); },
  };
  const ctx: any = { renderer: { domElement: canvas }, scene, camera, cameraControls, requestRender: vi.fn() };

  // The label covers the 40 × 16 px box about (400, 300): the hover handler's pick, stood in for.
  const glyph: any = {
    objId: 'd1', placement: { visible: true, dx: 0, dy: 0 }, anchorWorld: new Vector3(0, 0, 0),
    halfWidthPx: 20, halfHeightPx: 8, materials: [],
  };
  const glyphAt = (x: number, y: number) => (Math.abs(x - 400) <= 20 && Math.abs(y - 300) <= 8 ? glyph : null);

  const handler = new DimensionLabelDragHandler(ctx, {} as any, glyphAt, () => {}, () => {});
  handler.updateSceneData('sk');
  handler.activate();
  rigs.push({ canvas, handler });

  // What camera-controls is to the real canvas: a bubble-phase listener the
  // drag keeps its press from.
  const camPresses: { id: number; replayed: boolean }[] = [];
  canvas.addEventListener('pointerdown', (e) => {
    camPresses.push({ id: e.pointerId, replayed: isReplayedPress(e) });
  });

  const send = (type: string, kind: PointerKind, id: number, x: number, y: number, isPrimary?: boolean) => {
    const e = pointer(type, kind, id, x, y, isPrimary);
    canvas.dispatchEvent(e);
    return e;
  };

  return { canvas, handler, constraint, captures, cameraWrites, camPresses, send };
}

beforeEach(() => {
  document.body.dispatchEvent(pointer('pointerdown', 'mouse', 1, 0, 0));
  mocks.setDimensionLabel.mockClear();
});

// The suite shares one window: leave it believing in a mouse.
afterEach(() => {
  for (const rig of rigs.splice(0)) {
    rig.handler.deactivate();
    rig.canvas.remove();
  }
  document.body.dispatchEvent(pointer('pointerdown', 'mouse', 1, 0, 0));
});

describe('dimension label drag: the mouse, as before', () => {
  it('claims the press, becomes a drag at 4 px, and writes the drop', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'mouse', 1, 400, 300);
    // The claim keeps the press from the camera and holds the capture.
    expect(rig.camPresses).toEqual([]);
    expect(rig.captures).toEqual(['set:1']);

    rig.send('pointermove', 'mouse', 1, 403, 300);
    expect(rig.handler.isDragging).toBe(false);
    rig.send('pointermove', 'mouse', 1, 404, 300);
    expect(rig.handler.isDragging).toBe(true);
    rig.send('pointermove', 'mouse', 1, 450, 320);
    const up = rig.send('pointerup', 'mouse', 1, 450, 320);
    expect(rig.handler.isDragging).toBe(false);
    expect(mocks.setDimensionLabel).toHaveBeenCalledTimes(1);
    expect(rig.constraint.label).not.toEqual(BEFORE);
    expect(up.defaultPrevented).toBe(true);
    expect(rig.captures).toEqual(['set:1', 'release:1']);
    expect(rig.cameraWrites).toEqual([]);
  });

  it('leaves a click to the hover handler, and a press off any label to the camera', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'mouse', 1, 400, 300);
    rig.send('pointermove', 'mouse', 1, 402, 300);
    const up = rig.send('pointerup', 'mouse', 1, 402, 300);
    expect(mocks.setDimensionLabel).not.toHaveBeenCalled();
    expect(rig.constraint.label).toBe(BEFORE);
    expect(up.defaultPrevented).toBe(false);

    rig.send('pointerdown', 'mouse', 1, 100, 100);
    expect(rig.camPresses).toEqual([{ id: 1, replayed: false }]);
    expect(rig.cameraWrites).toEqual([]);
  });

  it('puts the label back on Escape and lets go of the pointer, writing nothing', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'mouse', 1, 400, 300);
    rig.send('pointermove', 'mouse', 1, 450, 300);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(rig.handler.isDragging).toBe(false);
    expect(rig.constraint.label).toBe(BEFORE);
    expect(rig.captures).toEqual(['set:1', 'release:1']);
    rig.send('pointermove', 'mouse', 1, 480, 300);
    rig.send('pointerup', 'mouse', 1, 480, 300);
    expect(rig.constraint.label).toBe(BEFORE);
    expect(mocks.setDimensionLabel).not.toHaveBeenCalled();
    expect(rig.cameraWrites).toEqual([]);
  });
});

describe('dimension label drag: fingers and pens', () => {
  it('takes a finger\'s or a pen\'s wobble for a tap, and drags past the tap slop', () => {
    for (const kind of ['touch', 'pen'] as const) {
      const rig = makeRig();
      rig.send('pointerdown', kind, 1, 400, 300);
      rig.send('pointermove', kind, 1, 406, 300);   // a mouse's drag; a tap's wobble
      rig.send('pointerup', kind, 1, 406, 300);
      expect(rig.handler.isDragging).toBe(false);
      expect(rig.constraint.label).toBe(BEFORE);
      expect(mocks.setDimensionLabel).not.toHaveBeenCalled();

      rig.send('pointerdown', kind, 1, 400, 300);
      rig.send('pointermove', kind, 1, 408, 300);   // the slop itself: reached, not left
      expect(rig.handler.isDragging).toBe(false);
      rig.send('pointermove', kind, 1, 409, 300);
      expect(rig.handler.isDragging).toBe(true);
      rig.send('pointerup', kind, 1, 409, 300);
      expect(mocks.setDimensionLabel).toHaveBeenCalledTimes(1);
      expect(rig.cameraWrites).toEqual([]);
      mocks.setDimensionLabel.mockClear();
    }
  });

  it('follows the pointer that pressed and no other', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'pen', 1, 400, 300);
    rig.send('pointermove', 'pen', 1, 450, 300);
    const held = rig.constraint.label;
    // The palm of the hand that holds the pen.
    rig.send('pointermove', 'touch', 7, 100, 500);
    rig.send('pointerup', 'touch', 7, 100, 500);
    expect(rig.constraint.label).toBe(held);
    expect(rig.handler.isDragging).toBe(true);
    expect(mocks.setDimensionLabel).not.toHaveBeenCalled();
    rig.send('pointerdown', 'touch', 5, 100, 500, true);
    expect(rig.camPresses).toEqual([]);
    expect(rig.handler.isDragging).toBe(true);

    rig.send('pointerup', 'pen', 1, 450, 300);
    expect(mocks.setDimensionLabel).toHaveBeenCalledTimes(1);
    expect(rig.cameraWrites).toEqual([]);
  });

  it('puts the label back, and writes nothing, when the browser cancels the pointer or the capture is lost', () => {
    for (const end of ['pointercancel', 'lostpointercapture']) {
      const rig = makeRig();
      rig.send('pointerdown', 'touch', 1, 400, 300);
      rig.send('pointermove', 'touch', 1, 450, 320);
      expect(rig.constraint.label).not.toEqual(BEFORE);
      rig.send(end, 'touch', 1, 450, 320);
      expect(rig.handler.isDragging).toBe(false);
      expect(rig.constraint.label).toBe(BEFORE);
      rig.send('pointerup', 'touch', 1, 450, 320);
      expect(mocks.setDimensionLabel).not.toHaveBeenCalled();
      expect(rig.cameraWrites).toEqual([]);
    }
  });

  it('gives a second finger, and the first with it, to the camera — the label back, nothing written', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, 400, 300);
    rig.send('pointermove', 'touch', 1, 450, 300);
    rig.send('pointerdown', 'touch', 2, 405, 300);   // on the label, as it happens
    expect(rig.handler.isDragging).toBe(false);
    expect(rig.constraint.label).toBe(BEFORE);
    expect(rig.camPresses).toEqual([{ id: 1, replayed: true }, { id: 2, replayed: false }]);
    rig.send('pointermove', 'touch', 1, 470, 300);
    rig.send('pointerup', 'touch', 1, 470, 300);
    rig.send('pointerup', 'touch', 2, 405, 300);
    expect(rig.constraint.label).toBe(BEFORE);
    expect(mocks.setDimensionLabel).not.toHaveBeenCalled();
    expect(rig.cameraWrites).toEqual([]);
  });

  it('drops the gesture, pointer and all, when a render replaces the sketch mid-drag', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'pen', 1, 400, 300);
    rig.send('pointermove', 'pen', 1, 450, 300);
    rig.handler.updateSceneData('sk');
    expect(rig.handler.isDragging).toBe(false);
    expect(rig.captures).toEqual(['set:1', 'release:1']);
    rig.send('pointerup', 'pen', 1, 450, 300);
    expect(mocks.setDimensionLabel).not.toHaveBeenCalled();
    expect(rig.cameraWrites).toEqual([]);
  });
});
