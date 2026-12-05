// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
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
import type {
  SceneObjectRender,
  SerializedAssembly,
  SerializedAssemblyConnector,
  SerializedAssemblyInstance,
  SerializedAssemblyMate,
  SerializedAssemblyOccurrence,
} from '../src/types';

// The assembly Move tool: pick a vertex of a free part — or of an inserted
// sub-assembly — drop it on another part's vertex, and its insert() gets the
// new .translate(), the parts moving live through the controller's external
// drag meanwhile. Runs the real controller (and its solver) and the real
// vertex channel, with the occlusion decided by sight lines in place of the
// GPU depth map. The joints are the tool's to read: the controller gets
// none, the test parts carrying no connectors for its solver.

const W = 800;
const H = 600;

/** Exact sight-line occlusion, as the vertex-picking tests use. */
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

type InstanceSpec = { id: string; at: [number, number, number]; grounded?: boolean; owner?: string };

type OccurrenceSpec = {
  id: string;
  name: string;
  /** The frame's position: its insert()'s `.translate()`. */
  at?: [number, number, number];
  grounded?: boolean;
  replica?: boolean;
};

type RigOptions = {
  /** Parts a joint holds to the assembly (an assembly connector the open file declares). */
  mated?: string[];
  occurrences?: OccurrenceSpec[];
  mates?: SerializedAssemblyMate[];
  connectors?: SerializedAssemblyConnector[];
  /** Hold back the render a landed write causes until `flushRender()`. */
  deferRenders?: boolean;
};

/** A fastened joint between two parts' connectors. */
function joint(a: string, b: string): SerializedAssemblyMate {
  return {
    mateId: `${a}-${b}`, type: 'fastened', status: 'satisfied',
    connectorA: { instanceId: a, connectorId: 'c' }, connectorB: { instanceId: b, connectorId: 'c' },
  };
}

/** A fastened joint between a part's connector and an assembly connector. */
function frameJoint(a: string, connectorId: string): SerializedAssemblyMate {
  return {
    mateId: `${a}-${connectorId}`, type: 'fastened', status: 'satisfied',
    connectorA: { instanceId: a, connectorId: 'c' }, frameB: { connectorId },
  };
}

/** An assembly connector declared in `owner`'s scope ("" for the open file). */
function frame(connectorId: string, owner: string): SerializedAssemblyConnector {
  return {
    connectorId, name: connectorId, owner,
    origin: { x: 0, y: 0, z: 0 }, xDirection: { x: 1, y: 0, z: 0 }, yDirection: { x: 0, y: 1, z: 0 }, normal: { x: 0, y: 0, z: 1 },
  };
}

/** The eight corners of the 2×2×2 box every instance draws, in its own frame. */
const BOX_CORNERS = [-1, 1].flatMap(x => [-1, 1].flatMap(y => [-1, 1].flatMap(z => [x, y, z])));

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function makeRig(specs: InstanceSpec[], opts: RigOptions = {}) {
  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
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
  const instances: SerializedAssemblyInstance[] = specs.map(({ id, at, grounded, owner }, i) => ({
    instanceId: id, partId: 'p1', partName: 'block',
    position: { x: at[0], y: at[1], z: at[2] },
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    grounded: grounded === true, name: id,
    ...(owner ? { owner } : {}),
    sourceLocation: { filePath: '/w/main.assembly.js', line: 3 + i, column: 1 },
  }));
  const occurrences: SerializedAssemblyOccurrence[] = (opts.occurrences ?? []).map(({ id, name, at, grounded, replica }, i) => ({
    occurrenceId: id, assemblyName: name, name,
    parentPath: id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : '',
    position: { x: at?.[0] ?? 0, y: at?.[1] ?? 0, z: at?.[2] ?? 0 },
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    grounded: grounded === true, groundConnected: grounded === true, exports: [],
    sourceLocation: { filePath: '/w/main.assembly.js', line: 20 + i, column: 1 },
    ...(replica ? { replica: { of: 'asm-0', statement: 'rep-0', row: 0 } } : {}),
  }));
  const mates = [...(opts.mates ?? []), ...(opts.mated ?? []).map(id => frameJoint(id, 'anchor'))];
  const connectors = [...(opts.connectors ?? []), frame('anchor', '')];
  let assembly: SerializedAssembly = { instances, mates, occurrences, connectors };
  const render = (next: SerializedAssembly) => {
    assembly = next;
    controller.update([partTemplate], { ...assembly, mates: [], connectors: [] });
    for (const inst of assembly.instances) {
      const group = controller.getInstanceGroup(inst.instanceId)!;
      if (group.children.some(child => child.userData.faceMapping)) {
        continue;
      }
      const box = new Mesh(new BoxGeometry(2, 2, 2), new MeshBasicMaterial());
      box.userData.faceMapping = [0, 0];
      box.userData.shapeId = 'block-solid';
      box.userData.topologyVertices = BOX_CORNERS;
      group.add(box);
    }
    scene.updateMatrixWorld(true);
  };
  render(assembly);

  const ctx = { scene, camera, renderer, requestRender: () => {}, createPickingRaycaster };
  const channel = new VertexPicking(ctx, new SightLineOcclusion(ctx));
  cleanups.push(() => channel.dispose());

  const interceptors: (() => boolean)[] = [];
  const writes: { sourceLocation: { filePath: string; line: number }; position: [number, number, number]; options: unknown }[] = [];
  let writeResult: { success: boolean; reason?: string } = { success: true };
  let pendingRender: (() => void) | null = null;
  const flashes: string[] = [];
  const texts: string[] = [];
  const activity: boolean[] = [];
  const translateTexts = { x: '0', y: 'w', z: 'h' } as { x: string | null; y: string | null; z: string | null };

  const bindings: AssemblyMoveBindings = {
    viewer: {
      sceneContext: ctx as unknown as AssemblyMoveBindings['viewer']['sceneContext'],
      getAssemblyController: () => controller,
      addClickInterceptor: (fn) => { interceptors.push(fn); return () => {}; },
      addHoverSuppressor: () => () => {},
    },
    assembly: () => assembly,
    applyInstancePose: async (sourceLocation, position, _rotate, options) => {
      writes.push({ sourceLocation, position, options });
      if (writeResult.success) {
        // The server's file write renders after its ack, as the engine does.
        pendingRender = () => {
          render(applied(assembly, sourceLocation.line, position));
          tool.handleSceneRendered('assembly');
        };
        if (!opts.deferRenders) {
          setTimeout(flushRender, 0);
        }
      }
      return writeResult;
    },
    getPoseExpressions: async () => ({ translate: translateTexts }),
    readout: () => ({
      showText: (label, value) => { texts.push(`${label}: ${value}`); },
      flashError: (message) => { flashes.push(message); },
      hide: () => {},
    }),
    currentFile: () => '/w/main.assembly.js',
    onActiveChange: (active) => { activity.push(active); },
    vertexChannel: channel,
    requestFrame: (callback) => callback(),
  };
  const tool = new AssemblyMoveTool(bindings);
  cleanups.push(() => tool.exit());
  function flushRender(): void {
    const next = pendingRender;
    pendingRender = null;
    next?.();
  }

  /** Where a world point shows on the canvas. */
  const client = (p: [number, number, number]) => {
    const v = new Vector3(...p).project(camera);
    return { x: (v.x + 1) / 2 * W, y: (1 - v.y) / 2 * H };
  };
  const pointer = (type: string, p: [number, number, number] | { x: number; y: number }, buttons = 1) => {
    const at = Array.isArray(p) ? client(p) : p;
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, button: 0, buttons });
    (e as any).pointerId = 1;
    canvas.dispatchEvent(e);
    return e;
  };
  const click = (p: [number, number, number]) => {
    pointer('pointerdown', p);
    pointer('pointerup', p, 0);
  };
  const key = (k: string) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const position = (id: string) => controller.getInstancePose(id)!.position.toArray().map(v => v + 0);

  return {
    tool, controller, channel, canvas, interceptors, writes, flashes, texts, activity, translateTexts,
    render, pointer, click, key, position, client, flushRender,
    get assembly() { return assembly; },
    setWriteResult: (result: { success: boolean; reason?: string }) => { writeResult = result; },
  };
}

/** The write's answer, then the render it causes (two macrotasks). */
const settle = async () => {
  await new Promise(resolve => setTimeout(resolve, 0));
  await new Promise(resolve => setTimeout(resolve, 0));
};

/**
 * The payload after the engine applied a `.translate()` write to the
 * statement on `line`: a part's place, or a sub-assembly's frame with every
 * part under it carried along.
 */
function applied(assembly: SerializedAssembly, line: number, position: [number, number, number]): SerializedAssembly {
  const [x, y, z] = position;
  const occ = assembly.occurrences?.find(o => o.sourceLocation?.line === line);
  if (!occ) {
    return {
      ...assembly,
      instances: assembly.instances.map(i => (i.sourceLocation?.line === line && !i.owner ? { ...i, position: { x, y, z } } : i)),
    };
  }
  const shift = { x: x - occ.position.x, y: y - occ.position.y, z: z - occ.position.z };
  const inside = (owner?: string) => owner !== undefined && (owner === occ.occurrenceId || owner.startsWith(`${occ.occurrenceId}/`));
  return {
    ...assembly,
    occurrences: assembly.occurrences!.map(o => (o === occ ? { ...o, position: { x, y, z } } : o)),
    instances: assembly.instances.map(i => (inside(i.owner)
      ? { ...i, position: { x: i.position.x + shift.x, y: i.position.y + shift.y, z: i.position.z + shift.z } }
      : i)),
  };
}

/** Move an instance on screen as a hand drag does, its statement untouched (no write yet, or none ever). */
function handDrag(controller: AssemblyController, instanceId: string, to: [number, number, number]): void {
  expect(controller.beginExternalDrag(instanceId)).toBe(true);
  controller.updateExternalDragTranslate(new Vector3(...to));
  controller.endExternalDrag();
}

/** Drag several instances by hand as one piece — a sub-assembly its joints hold together — never written. */
function handDragGroup(controller: AssemblyController, instanceIds: string[], by: [number, number, number]): void {
  expect(controller.beginExternalGroupDrag(instanceIds)).toBe(true);
  controller.updateExternalGroupTranslate(new Vector3(...by));
  controller.endExternalDrag();
}

describe('assembly Move tool', () => {
  it('snaps a picked vertex onto another part\'s vertex and writes the translate', async () => {
    const rig = makeRig([{ id: 'a', at: [0, 0, 0] }, { id: 'b', at: [10, 0, 0], grounded: true }]);
    rig.tool.enter();
    expect(rig.activity).toEqual([true]);
    expect(rig.controller.isPointerDragSuspended()).toBe(true);

    // Click a's front top-right corner: it is picked up and follows the cursor.
    rig.click([1, 1, 1]);
    expect(rig.tool.isMoving).toBe(true);
    // Over b's front top-left corner — a moves along, its corner onto b's.
    rig.pointer('pointermove', [9, 1, 1], 0);
    expect(rig.position('a')).toEqual([8, 0, 0]);
    // The second click drops it there.
    rig.click([9, 1, 1]);
    await settle();

    expect(rig.writes).toHaveLength(1);
    const write = rig.writes[0];
    expect(write.sourceLocation).toEqual({ filePath: '/w/main.assembly.js', line: 3 });
    expect(write.position).toEqual([8, 0, 0]);
    // Only X moved: `.translate(0, w, h)` keeps `w` and `h`.
    expect(write.options).toEqual({ translateExprs: [null, 'w', 'h'], row: 'a' });
    expect(rig.position('a')).toEqual([8, 0, 0]);
    // The tool stays open for the next move, the claim released.
    expect(rig.tool.isActive).toBe(true);
    expect(rig.tool.isMoving).toBe(false);
    expect(rig.controller.isDragGestureActive()).toBe(false);
  });

  it('drops where a drag that picked the part up is released', async () => {
    const rig = makeRig([{ id: 'a', at: [0, 0, 0] }, { id: 'b', at: [10, 3, 0], grounded: true }]);
    rig.tool.enter();
    rig.pointer('pointerdown', [1, 1, 1]);
    rig.pointer('pointermove', [5, 2, 1]);
    rig.pointer('pointermove', [9, 4, 1]);
    rig.pointer('pointerup', [9, 4, 1], 0);
    await settle();
    // a's (1, 1, 1) onto b's (9, 4, 1): every axis but Z moved.
    expect(rig.writes.map(w => w.position)).toEqual([[8, 3, 0]]);
    expect(rig.writes[0].options).toEqual({ translateExprs: [null, null, 'h'], row: 'a' });
  });

  it('keeps the press away from the camera and the viewer\'s click', () => {
    const rig = makeRig([{ id: 'a', at: [0, 0, 0] }]);
    let reachedCamera = 0;
    rig.canvas.addEventListener('pointerdown', () => { reachedCamera++; });
    rig.tool.enter();
    expect(rig.interceptors.some(fn => fn())).toBe(true);
    rig.pointer('pointerdown', [1, 1, 1]);
    expect(reachedCamera).toBe(0);
    rig.pointer('pointerup', [1, 1, 1], 0);
    // Following the cursor, a press is the camera's again — a drag orbits.
    rig.pointer('pointerdown', [5, 5, 1]);
    expect(reachedCamera).toBe(1);
    rig.tool.exit();
    expect(rig.interceptors.some(fn => fn())).toBe(false);
  });

  it('an orbit while following does not drop the part', async () => {
    const rig = makeRig([{ id: 'a', at: [0, 0, 0] }, { id: 'b', at: [10, 0, 0], grounded: true }]);
    rig.tool.enter();
    rig.click([1, 1, 1]);
    rig.pointer('pointerdown', { x: 100, y: 100 });
    rig.pointer('pointermove', { x: 200, y: 160 });
    rig.pointer('pointerup', { x: 200, y: 160 }, 0);
    await settle();
    expect(rig.writes).toEqual([]);
    expect(rig.tool.isMoving).toBe(true);
  });

  it('Escape puts the part back, and a second Escape leaves the tool', () => {
    const rig = makeRig([{ id: 'a', at: [0, 0, 0] }, { id: 'b', at: [10, 0, 0], grounded: true }]);
    rig.tool.enter();
    rig.click([1, 1, 1]);
    rig.pointer('pointermove', [9, 1, 1], 0);
    expect(rig.position('a')).toEqual([8, 0, 0]);

    rig.key('Escape');
    expect(rig.position('a')).toEqual([0, 0, 0]);
    expect(rig.tool.isMoving).toBe(false);
    expect(rig.tool.isActive).toBe(true);
    expect(rig.controller.isDragGestureActive()).toBe(false);

    rig.key('Escape');
    expect(rig.tool.isActive).toBe(false);
    expect(rig.activity).toEqual([true, false]);
    expect(rig.controller.isPointerDragSuspended()).toBe(false);
    expect(rig.writes).toEqual([]);
  });

  it('an axis lock moves along that axis only, in line with the snapped vertex', async () => {
    const rig = makeRig([{ id: 'a', at: [0, 0, 0] }, { id: 'b', at: [10, 3, 0], grounded: true }]);
    rig.tool.enter();
    rig.click([1, 1, 1]);
    rig.key('x');
    // b's corner sits 3 higher: the lock keeps Y, taking only b's X.
    rig.pointer('pointermove', [9, 4, 1], 0);
    expect(rig.position('a')).toEqual([8, 0, 0]);
    expect(rig.texts.at(-1)).toContain('along X');
    expect(rig.texts.at(-1)).toContain('in line with a vertex');
    rig.click([9, 4, 1]);
    await settle();
    expect(rig.writes.map(w => w.position)).toEqual([[8, 0, 0]]);
    expect(rig.writes[0].options).toEqual({ translateExprs: [null, 'w', 'h'], row: 'a' });
  });

  it('offers no vertex of a part it cannot move, and says why on a click', () => {
    const rig = makeRig([
      { id: 'base', at: [0, 0, 0], grounded: true },
      { id: 'arm', at: [10, 0, 0] },
      { id: 'nested', at: [-10, 0, 0], owner: 'asm-0' },
    ], { mated: ['arm'], occurrences: [{ id: 'asm-0', name: 'frame', grounded: true }] });
    rig.tool.enter();
    expect(rig.texts.at(-1)).toContain('Nothing can move');

    // Their corners are no pick: a press there picks nothing up.
    rig.click([1, 1, 1]);
    expect(rig.tool.isMoving).toBe(false);
    // A click on each part's face says why it stays put.
    rig.click([0.3, 0.2, 1]);
    expect(rig.flashes.at(-1)).toBe('base is grounded — unground it to move it.');
    rig.click([10.3, 0.2, 1]);
    expect(rig.flashes.at(-1)).toBe('arm is held by its joints — Move places parts that have none.');
    // A part of a sub-assembly answers for the sub-assembly.
    rig.click([-9.7, 0.2, 1]);
    expect(rig.flashes.at(-1)).toBe('frame is grounded — unground it to move it.');
    // Hovering one says it too.
    rig.pointer('pointermove', [0.3, 0.2, 1], 0);
    expect(rig.texts.at(-1)).toBe('Move: base is grounded — unground it to move it.');
    expect(rig.controller.isDragGestureActive()).toBe(false);
  });

  it('dropping where it was picked up writes nothing', async () => {
    const rig = makeRig([{ id: 'a', at: [0, 0, 0] }]);
    rig.tool.enter();
    rig.click([1, 1, 1]);
    rig.click([1, 1, 1]);
    await settle();
    expect(rig.writes).toEqual([]);
    expect(rig.controller.isDragGestureActive()).toBe(false);
    expect(rig.tool.isMoving).toBe(false);
  });

  it('a refused write puts the part back and says why', async () => {
    const rig = makeRig([{ id: 'a', at: [0, 0, 0] }, { id: 'b', at: [10, 0, 0], grounded: true }]);
    rig.setWriteResult({ success: false, reason: 'the scene is out of date' });
    rig.tool.enter();
    rig.click([1, 1, 1]);
    rig.pointer('pointermove', [9, 1, 1], 0);
    rig.click([9, 1, 1]);
    await settle();
    expect(rig.writes).toHaveLength(1);
    expect(rig.position('a')).toEqual([0, 0, 0]);
    expect(rig.flashes).toEqual(['the scene is out of date']);
    expect(rig.controller.isDragGestureActive()).toBe(false);
    expect(rig.tool.isActive).toBe(true);
  });

  it('a render that takes the moved part away, or joins it, puts the move back', () => {
    const rig = makeRig([{ id: 'a', at: [0, 0, 0] }, { id: 'b', at: [10, 0, 0], grounded: true }]);
    rig.tool.enter();
    rig.click([1, 1, 1]);
    // Grounded in source mid-move: its place is no longer the tool's.
    rig.render({ ...rig.assembly, instances: rig.assembly.instances.map(i => (i.instanceId === 'a' ? { ...i, grounded: true } : i)) });
    rig.tool.handleSceneRendered('assembly');
    expect(rig.tool.isMoving).toBe(false);
    expect(rig.flashes.at(-1)).toBe('a is grounded — unground it to move it.');
    expect(rig.controller.isDragGestureActive()).toBe(false);
  });

  it('closes when the scene becomes a part file', () => {
    const rig = makeRig([{ id: 'a', at: [0, 0, 0] }]);
    rig.tool.enter();
    rig.click([1, 1, 1]);
    rig.tool.handleSceneRendered('part');
    expect(rig.tool.isActive).toBe(false);
    expect(rig.controller.isDragGestureActive()).toBe(false);
    expect(rig.controller.isPointerDragSuspended()).toBe(false);
  });

  it('picks up the part whose face is under the cursor when two share a vertex', () => {
    // b sits on a's right side: a's (1, 1, 1) and b's (-1, 1, 1) are one dot.
    const rig = makeRig([{ id: 'a', at: [0, 0, 0] }, { id: 'b', at: [2, 0, 0] }]);
    rig.tool.enter();
    const corner = rig.client([1, 1, 1]);
    // A hair to the right of the shared corner, over b's front face.
    rig.pointer('pointerdown', { x: corner.x + 3, y: corner.y + 3 });
    rig.pointer('pointerup', { x: corner.x + 3, y: corner.y + 3 }, 0);
    expect(rig.tool.isMoving).toBe(true);
    expect(rig.texts.at(-1)).toContain('Move b');
  });

  it('moves a part from where it shows, writing numbers where its statement lags behind', async () => {
    const rig = makeRig([{ id: 'a', at: [0, 0, 0] }, { id: 'b', at: [10, 3, 0], grounded: true }]);
    // Dragged by hand up to y = 3, its write still on the way: the
    // statement (and its texts `0, w, h`) still reads y = 0.
    handDrag(rig.controller, 'a', [0, 3, 0]);
    rig.tool.enter();
    rig.click([1, 4, 1]);
    // Onto b's corner: only X changes.
    rig.pointer('pointermove', [9, 4, 1], 0);
    expect(rig.position('a')).toEqual([8, 3, 0]);
    rig.click([9, 4, 1]);
    await settle();
    // Y keeps where the part showed, as a number: `w` gives 0 there.
    expect(rig.writes.map(w => w.position)).toEqual([[8, 3, 0]]);
    expect(rig.writes[0].options).toEqual({ translateExprs: [null, null, 'h'], row: 'a' });
    expect(rig.position('a')).toEqual([8, 3, 0]);
  });

  it('holds a drop until the render it causes shows it', async () => {
    const rig = makeRig([{ id: 'a', at: [0, 0, 0] }, { id: 'b', at: [10, 0, 0], grounded: true }], { deferRenders: true });
    rig.tool.enter();
    rig.click([1, 1, 1]);
    rig.pointer('pointermove', [9, 1, 1], 0);
    rig.click([9, 1, 1]);
    await settle();
    expect(rig.writes).toHaveLength(1);
    // Written, not yet rendered: the part stays where it was dropped and
    // no pick starts from the place the records still read.
    expect(rig.texts.at(-1)).toBe('Move: Placing a…');
    expect(rig.controller.isDragGestureActive()).toBe(true);
    rig.click([7, 1, 1]);
    expect(rig.tool.isMoving).toBe(false);
    expect(rig.position('a')).toEqual([8, 0, 0]);

    rig.flushRender();
    expect(rig.controller.isDragGestureActive()).toBe(false);
    expect(rig.texts.at(-1)).toBe('Move: Click a vertex of the part to move.');
    // The next move starts from the new place: a's left corner onto b's right one.
    rig.click([7, 1, 1]);
    expect(rig.tool.isMoving).toBe(true);
    rig.pointer('pointermove', [11, 1, 1], 0);
    rig.click([11, 1, 1]);
    await settle();
    rig.flushRender();
    expect(rig.writes[1].position).toEqual([12, 0, 0]);
    expect(rig.writes[1].options).toEqual({ translateExprs: [null, 'w', 'h'], row: 'a' });
    expect(rig.position('a')).toEqual([12, 0, 0]);
  });

  it('lets go of a landed write when the tool closes before its render', async () => {
    const rig = makeRig([{ id: 'a', at: [0, 0, 0] }, { id: 'b', at: [10, 0, 0], grounded: true }], { deferRenders: true });
    rig.tool.enter();
    rig.click([1, 1, 1]);
    rig.pointer('pointermove', [9, 1, 1], 0);
    rig.click([9, 1, 1]);
    await settle();
    rig.tool.exit();
    expect(rig.controller.isDragGestureActive()).toBe(false);
    expect(rig.controller.isPointerDragSuspended()).toBe(false);
  });

  describe('an inserted sub-assembly', () => {
    // gantry (asm-0) inserts g1 and a carriage (asm-0/asm-1) that inserts g2;
    // its frame sits at (5, 1, 2), its insert()'s `.translate()`.
    const gantry = (opts: RigOptions = {}) => makeRig([
      { id: 'g1', at: [-8, 0, 0], owner: 'asm-0' },
      { id: 'g2', at: [-4, 0, 0], owner: 'asm-0/asm-1' },
      { id: 'b', at: [10, 0, 0], grounded: true },
    ], {
      ...opts,
      occurrences: [{ id: 'asm-0', name: 'gantry', at: [5, 1, 2] }, { id: 'asm-0/asm-1', name: 'carriage', at: [2, 0, 0] }],
    });

    it('moves whole by any vertex of any part under it, and writes its insert()', async () => {
      const rig = gantry();
      rig.tool.enter();
      // g2 sits two levels down: picking it moves what this file inserts.
      rig.pointer('pointermove', [-3, 1, 1], 0);
      expect(rig.texts.at(-1)).toBe('Move: Click to move gantry from this vertex.');
      rig.click([-3, 1, 1]);
      expect(rig.tool.isMoving).toBe(true);
      rig.pointer('pointermove', [9, 1, 1], 0);
      // Every part under it moved by the same offset.
      expect(rig.position('g2')).toEqual([8, 0, 0]);
      expect(rig.position('g1')).toEqual([4, 0, 0]);
      expect(rig.texts.at(-1)).toBe('Move gantry: Δ 12.00, 0.00, 0.00 mm · onto a vertex');
      // A render mid-move (the payload's poses) leaves every part where the move has it.
      rig.render(rig.assembly);
      rig.tool.handleSceneRendered('assembly');
      expect(rig.tool.isMoving).toBe(true);
      expect(rig.position('g1')).toEqual([4, 0, 0]);
      expect(rig.position('g2')).toEqual([8, 0, 0]);
      rig.click([9, 1, 1]);
      await settle();

      expect(rig.writes).toHaveLength(1);
      const write = rig.writes[0];
      // The sub-assembly's own insert(), its frame moved by the offset.
      expect(write.sourceLocation).toEqual({ filePath: '/w/main.assembly.js', line: 20 });
      expect(write.position).toEqual([17, 1, 2]);
      expect(write.options).toEqual({ translateExprs: [null, 'w', 'h'], row: 'asm-0' });
      expect(rig.position('g1')).toEqual([4, 0, 0]);
      expect(rig.controller.isDragGestureActive()).toBe(false);
    });

    it('picks a sub-assembly dragged by hand up where it shows, and writes where it ends up', async () => {
      const rig = gantry();
      // Dragged up by hand as one piece: never written, its statement still reads (5, 1, 2).
      handDragGroup(rig.controller, ['g1', 'g2'], [0, 6, 0]);
      rig.tool.enter();
      rig.click([-7, 7, 1]);
      expect(rig.tool.isMoving).toBe(true);
      // Nothing on screen moves at pick-up…
      expect(rig.position('g1')).toEqual([-8, 6, 0]);
      expect(rig.position('g2')).toEqual([-4, 6, 0]);
      // …and the offset reads from where the vertex was clicked.
      rig.pointer('pointermove', [9, 1, 1], 0);
      expect(rig.texts.at(-1)).toBe('Move gantry: Δ 16.00, -6.00, 0.00 mm · onto a vertex');
      expect(rig.position('g1')).toEqual([8, 0, 0]);
      expect(rig.position('g2')).toEqual([12, 0, 0]);
      rig.click([9, 1, 1]);
      await settle();
      // The hand drag's offset and the move's: back to Y's text, X a number.
      expect(rig.writes.map(w => w.position)).toEqual([[21, 1, 2]]);
      expect(rig.writes[0].options).toEqual({ translateExprs: [null, 'w', 'h'], row: 'asm-0' });
      expect(rig.position('g1')).toEqual([8, 0, 0]);
      expect(rig.position('g2')).toEqual([12, 0, 0]);
      expect(rig.controller.isDragGestureActive()).toBe(false);
    });

    it('gives a sub-assembly dragged by hand back where it showed when the move is called off', async () => {
      const rig = gantry();
      handDragGroup(rig.controller, ['g1', 'g2'], [0, 6, 0]);
      rig.tool.enter();
      rig.click([-7, 7, 1]);
      rig.pointer('pointermove', [9, 1, 1], 0);
      rig.key('Escape');
      expect(rig.position('g1')).toEqual([-8, 6, 0]);
      expect(rig.position('g2')).toEqual([-4, 6, 0]);
      expect(rig.controller.isDragGestureActive()).toBe(false);
      // Dropped where it was picked up: the same, and nothing written.
      rig.click([-7, 7, 1]);
      rig.click([-7, 7, 1]);
      await settle();
      expect(rig.tool.isMoving).toBe(false);
      expect(rig.position('g1')).toEqual([-8, 6, 0]);
      expect(rig.position('g2')).toEqual([-4, 6, 0]);
      // A refused write as well.
      rig.setWriteResult({ success: false, reason: 'the scene is out of date' });
      rig.click([-7, 7, 1]);
      rig.pointer('pointermove', [9, 1, 1], 0);
      rig.click([9, 1, 1]);
      await settle();
      expect(rig.flashes.at(-1)).toBe('the scene is out of date');
      expect(rig.position('g1')).toEqual([-8, 6, 0]);
      expect(rig.position('g2')).toEqual([-4, 6, 0]);
      expect(rig.writes).toHaveLength(1);
      expect(rig.controller.isDragGestureActive()).toBe(false);
    });

    it('re-forms a sub-assembly a part was pulled out of around the picked vertex', async () => {
      const rig = gantry();
      // g1 dragged up on its own: its insert()'s .translate() can't keep it apart from g2.
      handDrag(rig.controller, 'g1', [-8, 5, 0]);
      rig.tool.enter();
      // Picked by g1's corner where it shows: g1 stays, g2 comes back beside it.
      rig.click([-7, 6, 1]);
      expect(rig.tool.isMoving).toBe(true);
      expect(rig.position('g1')).toEqual([-8, 5, 0]);
      expect(rig.position('g2')).toEqual([-4, 5, 0]);
      rig.pointer('pointermove', [9, 1, 1], 0);
      expect(rig.texts.at(-1)).toBe('Move gantry: Δ 16.00, -5.00, 0.00 mm · onto a vertex');
      expect(rig.position('g1')).toEqual([8, 0, 0]);
      expect(rig.position('g2')).toEqual([12, 0, 0]);
      rig.click([9, 1, 1]);
      await settle();
      expect(rig.writes.map(w => w.position)).toEqual([[21, 1, 2]]);
      // The render puts every part where the move showed it.
      expect(rig.position('g1')).toEqual([8, 0, 0]);
      expect(rig.position('g2')).toEqual([12, 0, 0]);
      expect(rig.controller.isDragGestureActive()).toBe(false);
    });

    it('is no target for itself while it moves, and Escape puts every part back', () => {
      const rig = gantry();
      rig.tool.enter();
      rig.click([-7, 1, 1]);
      // g2's corner is the gantry's own: no snap, the cursor's plane instead.
      rig.pointer('pointermove', [-3, 1, 1], 0);
      expect(rig.texts.at(-1)).not.toContain('onto a vertex');
      rig.key('Escape');
      expect(rig.position('g1')).toEqual([-8, 0, 0]);
      expect(rig.position('g2')).toEqual([-4, 0, 0]);
      expect(rig.controller.isDragGestureActive()).toBe(false);
      expect(rig.writes).toEqual([]);
    });

    it('stays put when grounded, jointed to the rest of the assembly, or a replica', () => {
      const rig = makeRig([
        { id: 'f', at: [-12, 0, 0], owner: 'asm-0' },
        { id: 't', at: [-6, 0, 0], owner: 'asm-1' },
        { id: 'r', at: [0, 0, 0], owner: 'asm-2' },
        { id: 'l1', at: [6, 0, 0], owner: 'asm-3' },
        { id: 'l2', at: [9, 0, 0], owner: 'asm-3' },
        { id: 'b', at: [16, 0, 0], grounded: true },
      ], {
        occurrences: [
          { id: 'asm-0', name: 'fixed', grounded: true },
          { id: 'asm-1', name: 'tied' },
          { id: 'asm-2', name: 'copy', replica: true },
          { id: 'asm-3', name: 'linked' },
        ],
        // t is held by b; l1 by l2 and by a connector linked declares — both within it.
        mates: [joint('t', 'b'), joint('l1', 'l2'), frameJoint('l1', 'own')],
        connectors: [frame('own', 'asm-3')],
      });
      rig.tool.enter();
      rig.click([-11.7, 0.2, 1]);
      expect(rig.flashes.at(-1)).toBe('fixed is grounded — unground it to move it.');
      rig.click([-5.7, 0.2, 1]);
      expect(rig.flashes.at(-1)).toBe('tied is jointed to the rest of the assembly — Move places sub-assemblies that are not.');
      rig.click([0.3, 0.2, 1]);
      expect(rig.flashes.at(-1)).toBe('copy is a replica — its place comes from its replicate() row.');
      expect(rig.tool.isMoving).toBe(false);
      // The joints within linked move along with it.
      rig.click([10, 1, 1]);
      expect(rig.tool.isMoving).toBe(true);
      expect(rig.texts.at(-1)).toContain('Move linked');
    });

    it('goes back where the render places it when the render rearranges it under the move', () => {
      const rig = gantry();
      handDragGroup(rig.controller, ['g1', 'g2'], [0, 6, 0]);
      rig.tool.enter();
      rig.click([-7, 7, 1]);
      rig.pointer('pointermove', [9, 1, 1], 0);
      // Its own file moved g1 within it: the frame is the same, the picked part's place is not.
      const inside = rig.assembly.instances.map(i => (i.instanceId === 'g1' ? { ...i, position: { x: -9, y: 0, z: 0 } } : i));
      rig.render({ ...rig.assembly, instances: inside });
      rig.tool.handleSceneRendered('assembly');
      expect(rig.tool.isMoving).toBe(false);
      expect(rig.flashes.at(-1)).toBe('gantry changed while it was moving — pick it up again.');
      // Where that render places them, as it would have with no move under way.
      expect(rig.position('g1')).toEqual([-9, 0, 0]);
      expect(rig.position('g2')).toEqual([-4, 0, 0]);
      expect(rig.controller.isDragGestureActive()).toBe(false);
      expect(rig.writes).toEqual([]);
    });

    it('goes back when a render joins it to the rest, or changes it under the move', () => {
      const rig = gantry();
      rig.tool.enter();
      rig.click([-3, 1, 1]);
      rig.pointer('pointermove', [9, 1, 1], 0);
      // Fastened in source to the open file's own connector mid-move.
      rig.render({ ...rig.assembly, mates: [frameJoint('g1', 'anchor')] });
      rig.tool.handleSceneRendered('assembly');
      expect(rig.tool.isMoving).toBe(false);
      expect(rig.flashes.at(-1)).toBe('gantry is jointed to the rest of the assembly — Move places sub-assemblies that are not.');
      expect(rig.position('g1')).toEqual([-8, 0, 0]);
      expect(rig.position('g2')).toEqual([-4, 0, 0]);

      // Its frame retyped in source mid-move: the offset no longer reads against it.
      rig.render({ ...rig.assembly, mates: [] });
      rig.tool.handleSceneRendered('assembly');
      rig.click([-3, 1, 1]);
      rig.pointer('pointermove', [9, 1, 1], 0);
      const moved = rig.assembly.occurrences!.map(o => (o.occurrenceId === 'asm-0' ? { ...o, position: { x: 6, y: 1, z: 2 } } : o));
      rig.render({ ...rig.assembly, occurrences: moved });
      rig.tool.handleSceneRendered('assembly');
      expect(rig.tool.isMoving).toBe(false);
      expect(rig.flashes.at(-1)).toBe('gantry changed while it was moving — pick it up again.');
      expect(rig.controller.isDragGestureActive()).toBe(false);
      expect(rig.writes).toEqual([]);
    });
  });

  it('Escape belongs to the tool while it is open', () => {
    const rig = makeRig([{ id: 'a', at: [0, 0, 0] }]);
    const seen = vi.fn();
    document.addEventListener('keydown', seen);
    cleanups.push(() => document.removeEventListener('keydown', seen));
    rig.tool.enter();
    rig.key('Escape');
    expect(seen).not.toHaveBeenCalled();
    rig.key('Escape');
    expect(seen).toHaveBeenCalledTimes(1);
  });
});
