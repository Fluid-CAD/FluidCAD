// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BoxGeometry,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Vector2,
  type WebGLRenderer,
} from 'three';
import { AssemblyController } from '../src/scene/assembly-controller';
import { isReplayedPress } from '../src/input/drag-session';
import type { PointerKind } from '../src/input/pointer-kind';
import type { SceneObjectRender, SerializedAssembly } from '../src/types';

// The part drag belongs to the pointer that pressed the part. It used to take
// every pointer's events for its own: a second finger or the palm under a pen
// dragged the part to itself and dropped it — written to the file — when it
// lifted, and a pointer the browser cancelled was a drop as well.

const W = 800;
const H = 600;
const CX = W / 2;
const CY = H / 2;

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

function makeRig() {
  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  canvases.push(canvas);
  canvas.getBoundingClientRect = () => ({
    left: 0, top: 0, right: W, bottom: H, width: W, height: H, x: 0, y: 0,
    toJSON: () => ({}),
  }) as DOMRect;
  const captures: string[] = [];
  (canvas as any).setPointerCapture = (id: number) => { captures.push(`set:${id}`); };
  (canvas as any).releasePointerCapture = (id: number) => { captures.push(`release:${id}`); };
  const renderer = { domElement: canvas } as unknown as WebGLRenderer;

  const camera = new PerspectiveCamera(50, W / H, 0.1, 1000);
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);

  const scene = new Scene();
  const controller = new AssemblyController(
    renderer,
    camera,
    () => {},
    (ndcX, ndcY) => {
      const raycaster = new Raycaster();
      raycaster.setFromCamera(new Vector2(ndcX, ndcY), camera);
      return raycaster;
    },
  );
  scene.add(controller.getContainer());

  const partTemplate: SceneObjectRender = {
    id: 'p1', type: 'part', visible: false, sceneShapes: [], ownShapes: [],
  };
  const assembly: SerializedAssembly = {
    instances: [{
      instanceId: 'i1', partId: 'p1', partName: 'p1',
      position: { x: 0, y: 0, z: 0 },
      quaternion: { x: 0, y: 0, z: 0, w: 1 },
      grounded: false, name: 'i1',
    }],
    mates: [],
  };
  controller.update([partTemplate], assembly);
  controller.getInstanceGroup('i1')!.add(new Mesh(new BoxGeometry(2, 2, 2), new MeshBasicMaterial()));
  scene.updateMatrixWorld(true);

  const drops: { id: string; x: number }[] = [];
  controller.setDragReleaseHandler((id, position) => { drops.push({ id, x: position.x }); });
  let claims = 0;
  controller.setDragClaimHandler(() => { claims += 1; });

  // What camera-controls is to the real canvas: a bubble-phase listener the
  // part drag keeps its presses from.
  const camPresses: { id: number; replayed: boolean }[] = [];
  canvas.addEventListener('pointerdown', (e) => {
    camPresses.push({ id: e.pointerId, replayed: isReplayedPress(e) });
  });

  const send = (type: string, kind: PointerKind, id: number, x: number, y: number) => {
    canvas.dispatchEvent(pointer(type, kind, id, x, y));
  };
  const x = () => controller.getInstancePose('i1')!.position.x;

  return {
    canvas, controller, captures, drops, camPresses, send, x,
    get claims() { return claims; },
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

describe('assembly part drag: the mouse, as before', () => {
  it('claims the press, becomes a drag at 4 px, and drops on release', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'mouse', 1, CX, CY);
    expect(rig.controller.isDragGestureActive()).toBe(true);
    // The claim keeps the press from the camera and holds the capture.
    expect(rig.camPresses).toEqual([]);
    expect(rig.captures).toEqual(['set:1']);

    rig.send('pointermove', 'mouse', 1, CX + 3, CY);
    expect(rig.controller.isDragging()).toBe(false);
    expect(rig.claims).toBe(0);
    expect(rig.x()).toBe(0);

    rig.send('pointermove', 'mouse', 1, CX + 4, CY);
    expect(rig.controller.isDragging()).toBe(true);
    expect(rig.claims).toBe(1);

    rig.send('pointermove', 'mouse', 1, CX + 60, CY);
    const dragged = rig.x();
    expect(dragged).toBeGreaterThan(0.2);

    rig.send('pointerup', 'mouse', 1, CX + 60, CY);
    expect(rig.controller.isDragGestureActive()).toBe(false);
    expect(rig.drops).toEqual([{ id: 'i1', x: dragged }]);
    expect(rig.x()).toBe(dragged);
    expect(rig.captures).toEqual(['set:1', 'release:1']);
    expect(rig.controller.consumeRecentDrag()).toEqual({ instanceId: 'i1', moved: true });
    expect(rig.claims).toBe(1);
  });

  it('a click that never moves is a click on the part, not a drop', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'mouse', 1, CX, CY);
    rig.send('pointermove', 'mouse', 1, CX + 2, CY + 2);
    rig.send('pointerup', 'mouse', 1, CX + 2, CY + 2);
    expect(rig.drops).toEqual([]);
    expect(rig.controller.consumeRecentDrag()).toEqual({ instanceId: 'i1', moved: false });
  });

  it('a gesture the viewer cancels (a scene switch) leaves the part where the drag had it', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'mouse', 1, CX, CY);
    rig.send('pointermove', 'mouse', 1, CX + 60, CY);
    const dragged = rig.x();
    rig.controller.cancelPointerGesture();
    expect(rig.controller.isDragGestureActive()).toBe(false);
    expect(rig.x()).toBe(dragged);
    expect(rig.drops).toEqual([]);
    expect(rig.captures).toEqual(['set:1', 'release:1']);
    // The claim's listeners went with it: the pointer still down moves nothing.
    rig.send('pointermove', 'mouse', 1, CX + 120, CY);
    expect(rig.x()).toBe(dragged);
  });
});

describe('assembly part drag: a finger and a pen', () => {
  it('a tap that drifts inside the tap slop does not move the part', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, CX, CY);
    // Past the mouse's 4 px, inside the finger's 8.
    rig.send('pointermove', 'touch', 1, CX + 6, CY);
    expect(rig.controller.isDragging()).toBe(false);
    expect(rig.x()).toBe(0);
    rig.send('pointerup', 'touch', 1, CX + 6, CY);
    expect(rig.drops).toEqual([]);
    expect(rig.controller.consumeRecentDrag()).toEqual({ instanceId: 'i1', moved: false });
  });

  it('drags and drops with one finger past the slop', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, CX, CY);
    rig.send('pointermove', 'touch', 1, CX + 60, CY);
    expect(rig.controller.isDragging()).toBe(true);
    const dragged = rig.x();
    expect(dragged).toBeGreaterThan(0.2);
    rig.send('pointerup', 'touch', 1, CX + 60, CY);
    expect(rig.drops).toEqual([{ id: 'i1', x: dragged }]);
  });

  it('a palm landing under a dragging pen neither takes the part nor ends the drag', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'pen', 1, CX, CY);
    rig.send('pointermove', 'pen', 1, CX + 60, CY);
    const dragged = rig.x();

    // The palm: on the part, moving, then lifting — all of it another pointer.
    // (The first TOUCH contact, so a primary pointer of its own kind.)
    rig.canvas.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 2, isPrimary: true,
      clientX: CX - 20, clientY: CY + 30, button: 0, buttons: 1,
    }));
    rig.send('pointermove', 'touch', 2, CX - 200, CY + 30);
    expect(rig.x()).toBe(dragged);
    rig.send('pointerup', 'touch', 2, CX - 200, CY + 30);
    expect(rig.controller.isDragging()).toBe(true);
    expect(rig.drops).toEqual([]);
    // Its press started nothing else either: the camera never saw it.
    expect(rig.camPresses).toEqual([]);

    // A palm the browser rejects is not the pen's cancel.
    rig.send('pointerdown', 'touch', 3, CX - 20, CY + 30);
    rig.send('pointercancel', 'touch', 3, CX - 20, CY + 30);
    expect(rig.controller.isDragging()).toBe(true);
    expect(rig.x()).toBe(dragged);

    // The pen is still the drag, and its release is the drop.
    rig.send('pointermove', 'pen', 1, CX + 90, CY);
    const further = rig.x();
    expect(further).toBeGreaterThan(dragged);
    rig.send('pointerup', 'pen', 1, CX + 90, CY);
    expect(rig.drops).toEqual([{ id: 'i1', x: further }]);
  });

  it('a finger landing on a part while another is already down is the camera\'s, not a grab', () => {
    const rig = makeRig();
    // The first finger is on empty space, turning the view...
    rig.send('pointerdown', 'touch', 1, 20, 20);
    expect(rig.controller.isDragGestureActive()).toBe(false);
    // ...and the second comes down on the part: the other half of a pinch.
    rig.send('pointerdown', 'touch', 2, CX, CY);
    expect(rig.controller.isDragGestureActive()).toBe(false);
    expect(rig.camPresses).toEqual([{ id: 1, replayed: false }, { id: 2, replayed: false }]);
    rig.send('pointermove', 'touch', 2, CX + 60, CY);
    rig.send('pointerup', 'touch', 2, CX + 60, CY);
    expect(rig.x()).toBe(0);
    expect(rig.drops).toEqual([]);
  });

  it('a second finger cancels a pending one-finger press and hands both fingers to the camera', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, CX, CY);
    expect(rig.controller.isDragGestureActive()).toBe(true);
    expect(rig.camPresses).toEqual([]);

    rig.send('pointerdown', 'touch', 2, CX + 80, CY);
    expect(rig.controller.isDragGestureActive()).toBe(false);
    // The camera hears of the first finger (replayed) and then the second,
    // in the order they landed: a two-finger gesture.
    expect(rig.camPresses).toEqual([{ id: 1, replayed: true }, { id: 2, replayed: false }]);
    expect(rig.captures).toEqual(['set:1', 'release:1']);

    // Nothing of the pinch that follows moves or drops the part.
    rig.send('pointermove', 'touch', 1, CX - 60, CY);
    rig.send('pointermove', 'touch', 2, CX + 140, CY);
    rig.send('pointerup', 'touch', 1, CX - 60, CY);
    rig.send('pointerup', 'touch', 2, CX + 140, CY);
    expect(rig.x()).toBe(0);
    expect(rig.drops).toEqual([]);
    expect(rig.controller.consumeRecentDrag()).toBeNull();
  });

  it('a second finger cancels a one-finger drag in flight and puts the part back', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, CX, CY);
    rig.send('pointermove', 'touch', 1, CX + 60, CY);
    expect(rig.x()).toBeGreaterThan(0.2);

    rig.send('pointerdown', 'touch', 2, CX + 160, CY);
    expect(rig.controller.isDragGestureActive()).toBe(false);
    expect(rig.x()).toBe(0);
    expect(rig.drops).toEqual([]);
    expect(rig.camPresses).toEqual([{ id: 1, replayed: true }, { id: 2, replayed: false }]);

    rig.send('pointerup', 'touch', 2, CX + 160, CY);
    rig.send('pointerup', 'touch', 1, CX + 60, CY);
    expect(rig.x()).toBe(0);
    expect(rig.drops).toEqual([]);
  });

  it('a cancelled pointer reverts the drag instead of dropping it', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, CX, CY);
    rig.send('pointermove', 'touch', 1, CX + 60, CY);
    expect(rig.x()).toBeGreaterThan(0.2);

    rig.send('pointercancel', 'touch', 1, CX + 60, CY);
    expect(rig.controller.isDragGestureActive()).toBe(false);
    expect(rig.x()).toBe(0);
    expect(rig.drops).toEqual([]);
    // No click follows a cancelled pointer: nothing is left to swallow one.
    expect(rig.controller.consumeRecentDrag()).toBeNull();
  });

  it('a capture lost mid-drag reverts it too', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'pen', 1, CX, CY);
    rig.send('pointermove', 'pen', 1, CX + 60, CY);
    expect(rig.x()).toBeGreaterThan(0.2);

    rig.send('lostpointercapture', 'pen', 1, CX + 60, CY);
    expect(rig.controller.isDragGestureActive()).toBe(false);
    expect(rig.x()).toBe(0);
    expect(rig.drops).toEqual([]);
  });
});
