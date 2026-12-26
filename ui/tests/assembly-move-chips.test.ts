// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import './dom-reset';
import {
  BoxGeometry,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  type WebGLRenderer,
} from 'three';
import { AssemblyController } from '../src/scene/assembly-controller';
import { AssemblyMoveTool, type AssemblyMoveBindings } from '../src/interactive/assembly-move/move-tool';
import { VertexPicking } from '../src/interactive/vertex-picking';
import type { OcclusionMap, PointOcclusion } from '../src/interactive/occluder-depth';
import { pointIsVisible } from '../src/interactive/pick-visibility';
import type { PointerKind } from '../src/input/pointer-kind';
import { isReplayedPress, replayPress, reservePressForCamera } from '../src/input/drag-session';
import type { SceneObjectRender, SerializedAssembly } from '../src/types';

// The Move tool takes four keys while a part is picked up — X, Y, Z lock an
// axis, Escape puts the part back — and a tablet has none of them. Each gets
// a chip that runs the very code its key runs, shown only while a finger or
// a pen is the pointer in use and something is picked up.

const W = 800;
const H = 600;

/** Exact sight-line occlusion, as the Move tool's own tests use. */
class SightLineOcclusion implements PointOcclusion {
  constructor(private readonly ctx: { camera: PerspectiveCamera; createPickingRaycaster(x: number, y: number): Raycaster }) {}
  update(): OcclusionMap | null {
    return null;
  }
  visible(points: readonly { x: number; y: number; z: number }[], occluders: readonly Object3D[]): boolean[] {
    return points.map(p => pointIsVisible(new Vector3(p.x, p.y, p.z), [...occluders], 1e-5, this.ctx.camera,
      (x, y) => this.ctx.createPickingRaycaster(x, y)));
  }
  release(): void {}
  dispose(): void {}
}

/** The eight corners of the 2×2×2 box every instance draws, in its own frame. */
const BOX_CORNERS = [-1, 1].flatMap(x => [-1, 1].flatMap(y => [-1, 1].flatMap(z => [x, y, z])));

const cleanups: (() => void)[] = [];

/** The one pointer of these tests: the first contact, and so the primary one — a second finger says otherwise itself. */
function pointerEvent(type: string, kind: PointerKind, x: number, y: number, buttons: number): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerType: kind, pointerId: 1, clientX: x, clientY: y, button: 0, buttons,
    isPrimary: true,
  });
}

/** A free part `a` at the origin and a grounded `b` up and to the right of it. */
function makeRig() {
  const host = document.createElement('div');
  const canvas = document.createElement('canvas');
  host.appendChild(canvas);
  document.body.appendChild(host);
  cleanups.push(() => host.remove());
  canvas.getBoundingClientRect = () => ({
    left: 0, top: 0, right: W, bottom: H, width: W, height: H, x: 0, y: 0, toJSON: () => ({}),
  }) as DOMRect;
  (canvas as any).setPointerCapture = () => {};
  (canvas as any).releasePointerCapture = () => {};
  const renderer = { domElement: canvas } as unknown as WebGLRenderer;

  const camera = new PerspectiveCamera(50, W / H, 0.1, 1000);
  camera.position.set(4, 0, 40);
  camera.lookAt(4, 0, 0);
  camera.updateMatrixWorld(true);
  const createPickingRaycaster = (ndcX: number, ndcY: number) => {
    const raycaster = new Raycaster();
    raycaster.setFromCamera(new Vector2(ndcX, ndcY), camera);
    return raycaster;
  };

  const scene = new Scene();
  const controller = new AssemblyController(renderer, camera, () => {}, createPickingRaycaster);
  scene.add(controller.getContainer());

  const partTemplate: SceneObjectRender = { id: 'p1', type: 'part', visible: false, sceneShapes: [], ownShapes: [] };
  const assembly: SerializedAssembly = {
    instances: [
      { id: 'a', at: [0, 0, 0], grounded: false },
      { id: 'b', at: [10, 3, 0], grounded: true },
    ].map(({ id, at, grounded }, i) => ({
      instanceId: id, partId: 'p1', partName: 'block',
      position: { x: at[0], y: at[1], z: at[2] },
      quaternion: { x: 0, y: 0, z: 0, w: 1 },
      grounded, name: id,
      sourceLocation: { filePath: '/w/main.assembly.js', line: 3 + i, column: 1 },
    })),
    mates: [],
    occurrences: [],
    connectors: [],
  };
  controller.update([partTemplate], assembly);
  for (const inst of assembly.instances) {
    const box = new Mesh(new BoxGeometry(2, 2, 2), new MeshBasicMaterial());
    box.userData.faceMapping = [0, 0];
    box.userData.shapeId = 'block-solid';
    box.userData.topologyVertices = BOX_CORNERS;
    controller.getInstanceGroup(inst.instanceId)!.add(box);
  }
  scene.updateMatrixWorld(true);

  const ctx = { scene, camera, renderer, requestRender: () => {}, createPickingRaycaster };
  const channel = new VertexPicking(ctx, new SightLineOcclusion(ctx));
  cleanups.push(() => channel.dispose());

  const texts: string[] = [];
  const bindings: AssemblyMoveBindings = {
    viewer: {
      sceneContext: ctx as unknown as AssemblyMoveBindings['viewer']['sceneContext'],
      getAssemblyController: () => controller,
      addClickInterceptor: () => () => {},
      addHoverSuppressor: () => () => {},
    },
    assembly: () => assembly,
    applyInstancePose: async () => ({ success: true }),
    getPoseExpressions: async () => null,
    readout: () => ({
      showText: (label, value) => { texts.push(`${label}: ${value}`); },
      flashError: () => {},
      hide: () => {},
    }),
    currentFile: () => '/w/main.assembly.js',
    vertexChannel: channel,
    requestFrame: (callback) => callback(),
  };
  const tool = new AssemblyMoveTool(bindings);
  cleanups.push(() => tool.exit());

  const client = (p: [number, number, number]) => {
    const v = new Vector3(...p).project(camera);
    return { x: (v.x + 1) / 2 * W, y: (1 - v.y) / 2 * H };
  };
  const pointer = (type: string, kind: PointerKind, p: [number, number, number], buttons = 1) => {
    const at = client(p);
    canvas.dispatchEvent(pointerEvent(type, kind, at.x, at.y, buttons));
  };
  /** A tap (or a click) on a world point. */
  const tap = (kind: PointerKind, p: [number, number, number]) => {
    pointer('pointerdown', kind, p);
    pointer('pointerup', kind, p, 0);
  };
  const key = (k: string) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const position = () => controller.getInstancePose('a')!.position.toArray().map(v => v + 0);
  const chips = () => host.querySelector<HTMLElement>('[data-ref="touch-chips"]');
  const chip = (id: string) => chips()!.querySelector<HTMLButtonElement>(`[data-chip="${id}"]`)!;
  const chipsShown = () => chips() !== null && !chips()!.classList.contains('hidden');

  // What the camera is to the real canvas: a bubble-phase listener that hears
  // the presses the tool did not take.
  const camPresses: { id: number; replayed: boolean }[] = [];
  canvas.addEventListener('pointerdown', (e) => {
    camPresses.push({ id: e.pointerId, replayed: isReplayedPress(e) });
  });

  return { tool, controller, texts, pointer, tap, key, position, chips, chip, chipsShown, canvas, client, camPresses };
}

beforeEach(() => {
  document.body.dispatchEvent(pointerEvent('pointerdown', 'mouse', 0, 0, 1));
});

// The suite shares one window: leave it believing in a mouse.
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.dispatchEvent(pointerEvent('pointerdown', 'mouse', 0, 0, 1));
});

describe('assembly Move tool: on-screen keys', () => {
  it('shows a mouse no chips, picked up or not', () => {
    const rig = makeRig();
    rig.tool.enter();
    expect(rig.chipsShown()).toBe(false);
    rig.tap('mouse', [1, 1, 1]);
    expect(rig.tool.isMoving).toBe(true);
    expect(rig.chipsShown()).toBe(false);
  });

  it('shows a finger the chips while a part is picked up, and only then', () => {
    const rig = makeRig();
    rig.tool.enter();
    // At pick-up there is nothing for X, Y, Z or Escape to act on.
    expect(rig.chipsShown()).toBe(false);

    rig.tap('touch', [1, 1, 1]);
    expect(rig.tool.isMoving).toBe(true);
    expect(rig.chipsShown()).toBe(true);
    for (const id of ['x', 'y', 'z', 'cancel']) {
      expect(rig.chip(id).getAttribute('aria-label')).toBeTruthy();
    }
    expect(rig.chip('x').getAttribute('aria-label')).toMatch(/X axis/);
    expect(rig.chip('cancel').getAttribute('aria-label')).toMatch(/Escape/);

    rig.chip('cancel').click();
    expect(rig.tool.isMoving).toBe(false);
    expect(rig.chipsShown()).toBe(false);

    rig.tap('touch', [1, 1, 1]);
    expect(rig.chipsShown()).toBe(true);
    rig.tool.exit();
    expect(rig.chipsShown()).toBe(false);
  });

  it('an axis chip locks, lights and unlocks exactly as its key does', () => {
    const keyed = makeRig();
    keyed.tool.enter();
    keyed.tap('touch', [1, 1, 1]);
    keyed.key('x');
    keyed.pointer('pointermove', 'touch', [9, 4, 1]);
    const lockedByKey = keyed.position();
    keyed.key('x');
    keyed.pointer('pointermove', 'touch', [8, 3, 1]);
    const freedByKey = keyed.position();
    keyed.tool.exit();

    const tapped = makeRig();
    tapped.tool.enter();
    tapped.tap('touch', [1, 1, 1]);
    expect(tapped.chip('x').getAttribute('aria-pressed')).toBe('false');
    tapped.chip('x').click();
    // Latched: nothing is held down while the part is moved.
    expect(tapped.chip('x').getAttribute('aria-pressed')).toBe('true');
    expect(tapped.chip('y').getAttribute('aria-pressed')).toBe('false');
    tapped.pointer('pointermove', 'touch', [9, 4, 1]);
    expect(tapped.position()).toEqual(lockedByKey);
    // Locked to X: the part did not rise with the pointer.
    expect(tapped.position()[1]).toBe(0);

    tapped.chip('x').click();
    expect(tapped.chip('x').getAttribute('aria-pressed')).toBe('false');
    tapped.pointer('pointermove', 'touch', [8, 3, 1]);
    expect(tapped.position()).toEqual(freedByKey);
    expect(tapped.position()[1]).not.toBe(0);

    // Line for line what the readout said under the keys.
    expect(tapped.texts).toEqual(keyed.texts);
    expect(tapped.texts.some(text => text.startsWith('Move a along X'))).toBe(true);
  });

  it('one axis at a time: another chip moves the lock, and the key lights the chip', () => {
    const rig = makeRig();
    rig.tool.enter();
    rig.tap('touch', [1, 1, 1]);
    rig.chip('x').click();
    rig.chip('z').click();
    expect(rig.chip('x').getAttribute('aria-pressed')).toBe('false');
    expect(rig.chip('z').getAttribute('aria-pressed')).toBe('true');
    rig.key('y');
    expect(rig.chip('z').getAttribute('aria-pressed')).toBe('false');
    expect(rig.chip('y').getAttribute('aria-pressed')).toBe('true');
  });

  it('Cancel puts the part back as Escape does', () => {
    const escaped = makeRig();
    escaped.tool.enter();
    escaped.tap('touch', [1, 1, 1]);
    escaped.pointer('pointermove', 'touch', [9, 4, 1]);
    expect(escaped.position()).not.toEqual([0, 0, 0]);
    escaped.key('Escape');
    const byKey = { position: escaped.position(), moving: escaped.tool.isMoving, active: escaped.tool.isActive };
    expect(byKey).toEqual({ position: [0, 0, 0], moving: false, active: true });

    const tapped = makeRig();
    tapped.tool.enter();
    tapped.tap('touch', [1, 1, 1]);
    tapped.pointer('pointermove', 'touch', [9, 4, 1]);
    tapped.chip('cancel').click();
    expect({ position: tapped.position(), moving: tapped.tool.isMoving, active: tapped.tool.isActive }).toEqual(byKey);
    expect(tapped.texts).toEqual(escaped.texts);
  });
});

// A press that is the camera's is not the tool's to act on. In pen mode a
// finger on the canvas only navigates — its press is kept for the camera
// before anything sees it — and the second finger of a pinch is the camera's
// wherever it lands. The tool took both: a navigating finger that landed on
// a vertex picked the part up, and its tap dropped a part that was following
// the pen.
describe('assembly Move tool: presses that are the camera\'s', () => {
  /** A finger's press on a world point, kept for the camera as the gate keeps it while fingers only navigate. */
  const reservedPress = (rig: ReturnType<typeof makeRig>, p: [number, number, number], pointerId = 1) => {
    const at = rig.client(p);
    const press = new PointerEvent('pointerdown', {
      bubbles: true, cancelable: true, pointerType: 'touch', pointerId, clientX: at.x, clientY: at.y,
      button: 0, buttons: 1, isPrimary: true,
    });
    reservePressForCamera(press);
    rig.canvas.dispatchEvent(press);
  };
  const lift = (rig: ReturnType<typeof makeRig>, kind: PointerKind, p: [number, number, number], pointerId = 1) => {
    const at = rig.client(p);
    rig.canvas.dispatchEvent(new PointerEvent('pointerup', {
      bubbles: true, cancelable: true, pointerType: kind, pointerId, clientX: at.x, clientY: at.y,
      button: 0, buttons: 0, isPrimary: pointerId === 1,
    }));
  };

  it('a finger\'s own press on a vertex picks the part up, and the camera never hears of it', () => {
    const rig = makeRig();
    rig.tool.enter();
    rig.pointer('pointerdown', 'touch', [1, 1, 1]);
    expect(rig.tool.isMoving).toBe(true);
    expect(rig.camPresses).toEqual([]);
  });

  it('a press kept for the camera picks nothing up, on a vertex or not', () => {
    const rig = makeRig();
    rig.tool.enter();
    reservedPress(rig, [1, 1, 1]);
    expect(rig.tool.isMoving).toBe(false);
    // It went on to the camera, as the press it is.
    expect(rig.camPresses).toEqual([{ id: 1, replayed: true }]);
    lift(rig, 'touch', [1, 1, 1]);
    expect(rig.tool.isMoving).toBe(false);
    expect(rig.position()).toEqual([0, 0, 0]);
  });

  it('a press sent again to hand a finger on to the camera picks nothing up', () => {
    const rig = makeRig();
    rig.tool.enter();
    const at = rig.client([1, 1, 1]);
    replayPress(rig.canvas, { pointerId: 1, pointerType: 'touch', clientX: at.x, clientY: at.y });
    expect(rig.tool.isMoving).toBe(false);
    expect(rig.camPresses).toEqual([{ id: 1, replayed: true }]);
  });

  it('the second finger of a pinch picks nothing up', () => {
    const rig = makeRig();
    rig.tool.enter();
    const at = rig.client([1, 1, 1]);
    rig.canvas.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 2, clientX: at.x, clientY: at.y,
      button: 0, buttons: 1, isPrimary: false,
    }));
    expect(rig.tool.isMoving).toBe(false);
    expect(rig.camPresses).toEqual([{ id: 2, replayed: false }]);
  });

  /** A second finger landing on a world point, beside the one that is down. */
  const secondFinger = (rig: ReturnType<typeof makeRig>, p: [number, number, number]) => {
    const at = rig.client(p);
    rig.canvas.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 2, clientX: at.x, clientY: at.y,
      button: 0, buttons: 1, isPrimary: false,
    }));
  };

  it('a second finger beside one that has just picked a part up puts it back, and both are the camera\'s', () => {
    const rig = makeRig();
    rig.tool.enter();
    rig.pointer('pointerdown', 'touch', [1, 1, 1]);
    expect(rig.tool.isMoving).toBe(true);
    secondFinger(rig, [5, 2, 1]);
    expect(rig.tool.isMoving).toBe(false);
    expect(rig.camPresses).toEqual([{ id: 1, replayed: true }, { id: 2, replayed: false }]);
    lift(rig, 'touch', [1, 1, 1], 1);
    lift(rig, 'touch', [5, 2, 1], 2);
    expect({ moving: rig.tool.isMoving, active: rig.tool.isActive }).toEqual({ moving: false, active: true });
    expect(rig.position()).toEqual([0, 0, 0]);
  });

  it('two fingers do not drop a part that follows the taps of one', () => {
    const rig = makeRig();
    rig.tool.enter();
    rig.tap('touch', [1, 1, 1]);
    expect(rig.tool.isMoving).toBe(true);
    rig.pointer('pointerdown', 'touch', [9, 4, 1]);
    secondFinger(rig, [5, 2, 1]);
    lift(rig, 'touch', [9, 4, 1], 1);
    lift(rig, 'touch', [5, 2, 1], 2);
    expect(rig.tool.isMoving).toBe(true);
    rig.tap('touch', [9, 4, 1]);
    expect(rig.tool.isMoving).toBe(false);
  });

  it('a navigating finger\'s tap does not drop the part that follows the pen', () => {
    const rig = makeRig();
    rig.tool.enter();
    // The pen picks the part up with a tap: it follows until the next click.
    rig.tap('pen', [1, 1, 1]);
    expect(rig.tool.isMoving).toBe(true);
    rig.pointer('pointermove', 'pen', [5, 2, 1], 0);
    const carried = rig.position();
    expect(carried).not.toEqual([0, 0, 0]);

    // A finger turns the view: its press is the camera's, and so is its lift.
    reservedPress(rig, [9, 4, 1], 5);
    lift(rig, 'touch', [9, 4, 1], 5);
    expect(rig.tool.isMoving).toBe(true);

    // The pen's own tap drops it.
    rig.tap('pen', [5, 2, 1]);
    expect(rig.tool.isMoving).toBe(false);
  });
});
