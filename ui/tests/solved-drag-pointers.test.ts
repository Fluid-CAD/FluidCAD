// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Object3D, Scene } from 'three';
import { SolvedDragHandler } from '../src/interactive/drag-move-handler/solved-drag-handler';
import { isReplayedPress } from '../src/input/drag-session';
import type { PointerKind } from '../src/input/pointer-kind';

// The geometry drag belongs to the pointer that pressed the geometry. It
// used to listen on the window for ANY pointer's moves and releases and never
// heard a cancel, so a second finger or a palm drove the drag and dropped it
// — rewriting the source's coordinates — when it lifted; and it began after
// 4 px whatever pressed, so a finger's tap was an edit. The solver and the
// write-back are stand-ins here: what is under test is whose press it is,
// when it is a drag, and how it ends.

/** The one vertex of the stand-in sketch, in client px (sketch units are client px here). */
const VERTEX: [number, number] = [100, 100];

const mocks = vi.hoisted(() => ({
  live: {
    dragSolve: vi.fn(() => 'solved'),
    entityGeometry: vi.fn(),
    reset: vi.fn(),
  },
  hitTolerances: [] as [number, number][],
  writeBack: vi.fn(() => ({ edits: [{ line: 3 }] as unknown[], filePath: '/ws/a.part.js' })),
  updateSketchPositions: vi.fn(async () => ({ success: true })),
  updateDragTargets: vi.fn(),
}));

vi.mock('../src/sketch-solver-client', () => ({
  LiveSolvedSystem: { fromSnapshot: () => mocks.live },
  buildPositionWriteBack: mocks.writeBack,
  isArcLike: () => false,
  // A vertex grab within `vertexTol` of VERTEX, nothing anywhere else.
  solvedHitTest: (_model: unknown, p: [number, number], vertexTol: number, edgeTol: number) => {
    mocks.hitTolerances.push([vertexTol, edgeTol]);
    return Math.hypot(p[0] - 100, p[1] - 100) <= vertexTol
      ? { type: 'vertex', entityId: 1, ref: { entity: 1, point: 'start' }, at: [100, 100] }
      : null;
  },
  updateDragTargets: mocks.updateDragTargets,
}));

vi.mock('../src/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  updateSketchPositions: mocks.updateSketchPositions,
}));

vi.mock('../src/interactive/sketch-plane-utils', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  projectToSketch: (_ctx: unknown, _plane: unknown, clientX: number, clientY: number) => [clientX, clientY],
  pixelToSketchThreshold: (_ctx: unknown, px: number) => px,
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

const rigs: { canvas: HTMLElement; handler: SolvedDragHandler }[] = [];

function makeRig() {
  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  const captures: string[] = [];
  (canvas as any).setPointerCapture = (id: number) => { captures.push(`set:${id}`); };
  (canvas as any).releasePointerCapture = (id: number) => { captures.push(`release:${id}`); };

  const model = {
    solver: { entities: [{ id: 1, fixed: false }] },
    entities: new Map([[1, { kind: 'line', start: [100, 100], end: [200, 100] }]]),
  };
  const sketchMesh: any = new Object3D();
  sketchMesh.userData = { isSketchRoot: true, sketchObjectId: 'sk' };
  sketchMesh.solved = model;
  sketchMesh.updateSolvedGeometry = vi.fn();
  const scene = new Scene();
  scene.add(sketchMesh);

  // The camera is never switched off for a drag any more: the claimed press
  // is kept from it instead. Every write to `enabled` is on record.
  const cameraWrites: boolean[] = [];
  const cameraControls = {
    get enabled() { return true; },
    set enabled(value: boolean) { cameraWrites.push(value); },
  };
  const ctx: any = { renderer: { domElement: canvas }, scene, cameraControls, requestRender: vi.fn() };
  const snapController: any = {
    snap: (p: [number, number]) => ({ point2d: p }),
    setExcludedVertices: vi.fn(),
  };
  const messages: string[] = [];
  const handler = new SolvedDragHandler(ctx, {} as any, snapController, () => false, (m) => { messages.push(m); });
  handler.updateSceneData([], 'sk');
  handler.activate();
  rigs.push({ canvas, handler });

  // What camera-controls is to the real canvas: bubble-phase listeners the
  // drag keeps its press, and the wheel, from.
  const camPresses: { id: number; replayed: boolean }[] = [];
  canvas.addEventListener('pointerdown', (e) => {
    camPresses.push({ id: e.pointerId, replayed: isReplayedPress(e) });
  });
  let camWheels = 0;
  canvas.addEventListener('wheel', () => { camWheels += 1; });

  const send = (type: string, kind: PointerKind, id: number, x: number, y: number, isPrimary?: boolean) => {
    const e = pointer(type, kind, id, x, y, isPrimary);
    canvas.dispatchEvent(e);
    return e;
  };
  /** Where the drag last sent the grabbed vertex. */
  const draggedTo = (): [number, number] | null => {
    const calls = mocks.updateDragTargets.mock.calls;
    return calls.length ? (calls[calls.length - 1] as any)[3] : null;
  };

  return {
    canvas, handler, captures, cameraWrites, camPresses, messages, sketchMesh, send, draggedTo,
    wheel: () => canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 1 })),
    get camWheels() { return camWheels; },
  };
}

beforeEach(() => {
  document.body.dispatchEvent(pointer('pointerdown', 'mouse', 1, 0, 0));
  mocks.hitTolerances.length = 0;
  for (const fn of [mocks.live.dragSolve, mocks.live.entityGeometry, mocks.live.reset, mocks.writeBack, mocks.updateSketchPositions, mocks.updateDragTargets]) {
    fn.mockClear();
  }
});

// The suite shares one window: leave it believing in a mouse.
afterEach(() => {
  for (const rig of rigs.splice(0)) {
    rig.handler.deactivate();
    rig.canvas.remove();
  }
  document.body.dispatchEvent(pointer('pointerdown', 'mouse', 1, 0, 0));
});

describe('sketch geometry drag: the mouse, as before', () => {
  it('claims the press, becomes a drag at 4 px, and writes the drop back', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'mouse', 1, 100, 100);
    // The claim keeps the press from the camera and holds the capture.
    expect(rig.camPresses).toEqual([]);
    expect(rig.captures).toEqual(['set:1']);

    rig.send('pointermove', 'mouse', 1, 103, 100);
    expect(rig.handler.isResizing).toBe(false);
    rig.send('pointermove', 'mouse', 1, 104, 100);
    expect(rig.handler.isResizing).toBe(true);
    expect(rig.draggedTo()).toEqual([104, 100]);

    rig.send('pointermove', 'mouse', 1, 140, 120);
    expect(rig.draggedTo()).toEqual([140, 120]);
    const up = rig.send('pointerup', 'mouse', 1, 140, 120);
    expect(rig.handler.isResizing).toBe(false);
    expect(mocks.updateSketchPositions).toHaveBeenCalledTimes(1);
    expect(mocks.live.reset).not.toHaveBeenCalled();
    // The drop is the drag's alone, as it was.
    expect(up.defaultPrevented).toBe(true);
    expect(rig.captures).toEqual(['set:1', 'release:1']);
    expect(rig.cameraWrites).toEqual([]);
  });

  it('leaves a click to the hover handler: nothing moves, nothing is written', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'mouse', 1, 100, 100);
    rig.send('pointermove', 'mouse', 1, 102, 100);
    const up = rig.send('pointerup', 'mouse', 1, 102, 100);
    expect(rig.handler.isResizing).toBe(false);
    expect(mocks.updateDragTargets).not.toHaveBeenCalled();
    expect(mocks.updateSketchPositions).not.toHaveBeenCalled();
    expect(up.defaultPrevented).toBe(false);
    expect(rig.cameraWrites).toEqual([]);
  });

  it('grabs within 12 px, and leaves a press further off to the camera', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'mouse', 1, 113, 100);
    expect(mocks.hitTolerances).toEqual([[12, 12]]);
    expect(rig.camPresses).toEqual([{ id: 1, replayed: false }]);
    expect(rig.captures).toEqual([]);
  });

  it('puts the preview back on Escape and lets go of the pointer, writing nothing', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'mouse', 1, 100, 100);
    rig.send('pointermove', 'mouse', 1, 140, 100);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(rig.handler.isResizing).toBe(false);
    expect(mocks.live.reset).toHaveBeenCalledTimes(1);
    expect(rig.captures).toEqual(['set:1', 'release:1']);
    // The button is still down: nothing of the cancelled drag follows it.
    mocks.updateDragTargets.mockClear();
    rig.send('pointermove', 'mouse', 1, 180, 100);
    rig.send('pointerup', 'mouse', 1, 180, 100);
    expect(mocks.updateDragTargets).not.toHaveBeenCalled();
    expect(mocks.updateSketchPositions).not.toHaveBeenCalled();
    expect(rig.cameraWrites).toEqual([]);
  });

  it('keeps the wheel from the camera while the press lasts, as a switched-off camera did', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'mouse', 1, 100, 100);
    rig.wheel();
    rig.send('pointermove', 'mouse', 1, 140, 100);
    rig.wheel();
    expect(rig.camWheels).toBe(0);
    rig.send('pointerup', 'mouse', 1, 140, 100);
    rig.wheel();
    expect(rig.camWheels).toBe(1);
  });
});

describe('sketch geometry drag: fingers and pens', () => {
  it('takes a finger\'s or a pen\'s wobble for a tap, and drags past the tap slop', () => {
    for (const kind of ['touch', 'pen'] as const) {
      const rig = makeRig();
      rig.send('pointerdown', kind, 1, 100, 100);
      rig.send('pointermove', kind, 1, 106, 100);   // a mouse's drag; a tap's wobble
      rig.send('pointerup', kind, 1, 106, 100);
      expect(rig.handler.isResizing).toBe(false);
      expect(mocks.updateDragTargets).not.toHaveBeenCalled();
      expect(mocks.updateSketchPositions).not.toHaveBeenCalled();

      rig.send('pointerdown', kind, 1, 100, 100);
      rig.send('pointermove', kind, 1, 108, 100);   // the slop itself: reached, not left
      expect(rig.handler.isResizing).toBe(false);
      rig.send('pointermove', kind, 1, 109, 100);
      expect(rig.handler.isResizing).toBe(true);
      rig.send('pointerup', kind, 1, 109, 100);
      expect(mocks.updateSketchPositions).toHaveBeenCalledTimes(1);
      expect(rig.cameraWrites).toEqual([]);
      mocks.updateSketchPositions.mockClear();
      mocks.updateDragTargets.mockClear();
    }
  });

  it('reaches further under a pen, and further still under a finger', () => {
    const rig = makeRig();
    // 14 px off the vertex: past the mouse's 12.
    rig.send('pointerdown', 'pen', 1, 114, 100);
    expect(mocks.hitTolerances.pop()).toEqual([15, 15]);
    expect(rig.captures).toEqual(['set:1']);
    rig.send('pointerup', 'pen', 1, 114, 100);

    rig.send('pointerdown', 'touch', 1, 117, 100);
    expect(mocks.hitTolerances.pop()).toEqual([18, 18]);
    expect(rig.captures).toEqual(['set:1', 'release:1', 'set:1']);
    rig.send('pointerup', 'touch', 1, 117, 100);
    expect(rig.camPresses).toEqual([]);
  });

  it('follows the pointer that pressed and no other', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'pen', 1, 100, 100);
    rig.send('pointermove', 'pen', 1, 140, 100);
    expect(rig.draggedTo()).toEqual([140, 100]);
    // The palm of the hand that holds the pen: its moves are not the drag's
    // and its lift is not a drop.
    rig.send('pointermove', 'touch', 7, 400, 400);
    expect(rig.draggedTo()).toEqual([140, 100]);
    rig.send('pointerup', 'touch', 7, 400, 400);
    rig.send('pointercancel', 'touch', 7, 400, 400);
    expect(rig.handler.isResizing).toBe(true);
    expect(mocks.updateSketchPositions).not.toHaveBeenCalled();
    // Its press, even on the geometry, is neither a grab nor the camera's.
    rig.send('pointerdown', 'touch', 5, 100, 100, true);
    expect(rig.camPresses).toEqual([]);
    expect(rig.handler.isResizing).toBe(true);
    rig.send('pointermove', 'touch', 5, 300, 300);
    expect(rig.draggedTo()).toEqual([140, 100]);

    rig.send('pointermove', 'pen', 1, 150, 100);
    expect(rig.draggedTo()).toEqual([150, 100]);
    rig.send('pointerup', 'pen', 1, 150, 100);
    expect(mocks.updateSketchPositions).toHaveBeenCalledTimes(1);
    expect(rig.cameraWrites).toEqual([]);
  });

  it('puts the preview back, and writes nothing, when the browser cancels the pointer or the capture is lost', () => {
    for (const end of ['pointercancel', 'lostpointercapture']) {
      const rig = makeRig();
      rig.send('pointerdown', 'touch', 1, 100, 100);
      rig.send('pointermove', 'touch', 1, 140, 100);
      expect(rig.handler.isResizing).toBe(true);
      rig.send(end, 'touch', 1, 140, 100);
      expect(rig.handler.isResizing).toBe(false);
      // Back on the payload: the live system reset, the mesh redrawn from it.
      expect(mocks.live.reset).toHaveBeenCalledTimes(1);
      expect(rig.sketchMesh.updateSolvedGeometry).toHaveBeenCalled();
      expect(mocks.writeBack).not.toHaveBeenCalled();
      expect(mocks.updateSketchPositions).not.toHaveBeenCalled();
      // The pointer's later lift drops nothing.
      rig.send('pointerup', 'touch', 1, 140, 100);
      expect(mocks.updateSketchPositions).not.toHaveBeenCalled();
      expect(rig.cameraWrites).toEqual([]);
      mocks.live.reset.mockClear();
    }
  });

  it('gives a second finger, and the first with it, to the camera — the drag put back, nothing written', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, 100, 100);
    rig.send('pointermove', 'touch', 1, 140, 100);
    expect(rig.handler.isResizing).toBe(true);
    rig.send('pointerdown', 'touch', 2, 200, 100);   // on the line, as it happens
    expect(rig.handler.isResizing).toBe(false);
    expect(mocks.live.reset).toHaveBeenCalledTimes(1);
    // Both fingers reach the camera, in the order they landed.
    expect(rig.camPresses).toEqual([{ id: 1, replayed: true }, { id: 2, replayed: false }]);
    expect(rig.captures).toEqual(['set:1', 'release:1']);
    // The pinch that follows drags nothing and writes nothing.
    mocks.updateDragTargets.mockClear();
    rig.send('pointermove', 'touch', 1, 160, 100);
    rig.send('pointermove', 'touch', 2, 220, 100);
    rig.send('pointerup', 'touch', 1, 160, 100);
    rig.send('pointerup', 'touch', 2, 220, 100);
    expect(mocks.updateDragTargets).not.toHaveBeenCalled();
    expect(mocks.updateSketchPositions).not.toHaveBeenCalled();
    expect(rig.cameraWrites).toEqual([]);
  });

  it('never grabs with a finger that lands while another is already down', () => {
    const rig = makeRig();
    // The first finger is on empty space, the camera's; the second lands on the vertex.
    rig.send('pointerdown', 'touch', 1, 400, 400);
    rig.send('pointerdown', 'touch', 2, 100, 100);
    expect(rig.camPresses).toEqual([{ id: 1, replayed: false }, { id: 2, replayed: false }]);
    expect(rig.captures).toEqual([]);
    rig.send('pointermove', 'touch', 2, 140, 100);
    expect(rig.handler.isResizing).toBe(false);
  });

  it('puts the preview back and lets go of the pointer when it is put away mid-drag', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'pen', 1, 100, 100);
    rig.send('pointermove', 'pen', 1, 140, 100);
    rig.handler.deactivate();
    expect(rig.handler.isResizing).toBe(false);
    expect(mocks.live.reset).toHaveBeenCalledTimes(1);
    expect(rig.captures).toEqual(['set:1', 'release:1']);
    rig.send('pointerup', 'pen', 1, 140, 100);
    expect(mocks.updateSketchPositions).not.toHaveBeenCalled();
    expect(rig.cameraWrites).toEqual([]);
    // The wheel is the camera's again.
    rig.wheel();
    expect(rig.camWheels).toBe(1);
  });
});
