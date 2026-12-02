// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  Scene,
  Vector2,
} from 'three';
import { planeTakes, Viewer } from '../src/viewer';

/**
 * The construction planes — the origin planes (XY, XZ, YZ) shown while a
 * tool takes one, and the quads of `plane()` statements — reach well past
 * the model: wherever one lies in front of it, it used to take the hover and
 * the click from the face, the edge or the axis behind it. They are the
 * lowest-priority targets of every pick now — anything else under the cursor
 * wins whatever its depth, and a plane is taken only where no face is; a
 * `plane()` quad before an origin plane. Hover and click share pickAt, so
 * both follow.
 */

/** A front-facing wall of a body, at depth `z` (the camera looks down −z from z = 20). */
function wall(shapeId: string, z: number, rotateY = 0): Mesh {
  const mesh = new Mesh(new PlaneGeometry(10, 10), new MeshBasicMaterial({ side: DoubleSide }));
  mesh.position.set(0, 0, z);
  mesh.rotation.y = rotateY;
  mesh.userData.faceMapping = [0, 0];
  mesh.userData.shapeId = shapeId;
  mesh.updateMatrixWorld(true);
  return mesh;
}

/** An origin plane's quad at depth `z`: a pick target of the viewer's own, outside the scene's candidates. */
function originPlane(z: number): Mesh {
  const mesh = new Mesh(new PlaneGeometry(40, 40), new MeshBasicMaterial({ side: DoubleSide }));
  mesh.position.set(0, 0, z);
  mesh.updateMatrixWorld(true);
  return mesh;
}

/** A `plane()` statement's quad at depth `z`. */
function planeQuad(shapeId: string, z: number): Mesh {
  const mesh = new Mesh(new PlaneGeometry(20, 20), new MeshBasicMaterial({ side: DoubleSide }));
  mesh.position.set(0, 0, z);
  mesh.userData.isConstructionPlaneQuad = true;
  const holder = new Mesh();
  holder.userData.shapeId = shapeId;
  holder.add(mesh);
  holder.updateMatrixWorld(true);
  return holder;
}

/** A straight line across the view at depth `z`: an edge of a body, or — `axis` — a shown world axis. */
function line(z: number, userData: Record<string, unknown>): LineSegments {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([-5, 0, z, 5, 0, z], 3));
  const segments = new LineSegments(geometry, new LineBasicMaterial());
  Object.assign(segments.userData, userData);
  segments.updateMatrixWorld(true);
  return segments;
}

/** pickAt at the centre of the view over `scene`, with the origin plane `plane` (and the world axis `axis`) shown. */
function pickAtCenter(
  scene: Scene,
  opts: { plane?: Mesh; axis?: LineSegments; pickFilter?: 'all' | 'face' | 'edge'; pickPlanes?: boolean } = {},
): ReturnType<Viewer['pickAt']> {
  const camera = new PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.set(0, 0, 20);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  const own = (target: Object3D | undefined) => (obj: Object3D) => obj === target;
  const fake = Object.assign(Object.create(Viewer.prototype), {
    pickFilter: opts.pickFilter ?? 'all',
    pickConnectors: false,
    _pickVertices: false,
    pickSketchWires: false,
    pickAxes: false,
    pickPlanes: opts.pickPlanes ?? false,
    standardPlanes: {
      pickTargets: opts.plane ? [opts.plane] : [],
      planeIdFor: (obj: Object3D) => own(opts.plane)(obj) ? 'xz' : null,
    },
    standardAxes: {
      pickTargets: opts.axis ? [opts.axis] : [],
      axisIdFor: (obj: Object3D) => own(opts.axis)(obj) ? 'x' : null,
    },
    computeEdgePickThreshold: () => 0.4,
    ctx: {
      camera,
      scene,
      renderer: { domElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }) } },
      createPickingRaycaster(ndcX: number, ndcY: number): Raycaster {
        const raycaster = new Raycaster();
        raycaster.setFromCamera(new Vector2(ndcX, ndcY), camera);
        return raycaster;
      },
    },
  });
  return (Viewer.prototype as unknown as { pickAt: (x: number, y: number) => ReturnType<Viewer['pickAt']> })
    .pickAt.call(fake, 200, 200);
}

describe('origin planes are the lowest-priority pick', () => {
  it('lose a face behind them, whatever its depth', () => {
    const scene = new Scene();
    scene.add(wall('block', -2));
    expect(pickAtCenter(scene, { plane: originPlane(5) })).toMatchObject({ shapeId: 'block', sub: { type: 'face', index: 0 } });
    // In front of the plane the face won before too.
    expect(pickAtCenter(scene, { plane: originPlane(-6) })).toMatchObject({ shapeId: 'block', sub: { type: 'face' } });
  });

  it('are taken where nothing else is under the cursor', () => {
    expect(pickAtCenter(new Scene(), { plane: originPlane(5) })).toEqual({ standardPlane: 'xz' });
    // A body's back face is no target on screen: the plane behind nothing visible is still taken.
    const scene = new Scene();
    scene.add(wall('far', -5, Math.PI));
    expect(pickAtCenter(scene, { plane: originPlane(5) })).toEqual({ standardPlane: 'xz' });
  });

  it('lose an edge behind them: a plane in front hides no edge', () => {
    const scene = new Scene();
    scene.add(line(-2, { shapeId: 'rim', edgeIndex: 3, isEdgeLine: true }));
    expect(pickAtCenter(scene, { plane: originPlane(5) })).toMatchObject({ shapeId: 'rim', sub: { type: 'edge', index: 3 } });
  });

  it('lose a shown world axis behind them', () => {
    const axis = line(-2, {});
    expect(pickAtCenter(new Scene(), { plane: originPlane(5), axis })).toEqual({ standardAxis: 'x' });
  });

  it('lose a plane() quad behind them', () => {
    const scene = new Scene();
    scene.add(planeQuad('datum', -2));
    expect(pickAtCenter(scene, { plane: originPlane(5), pickPlanes: true })).toMatchObject({ shapeId: 'datum', sub: { type: 'plane' } });
  });

  it('are not taken through a face the filter leaves unpickable: the face is still under the cursor', () => {
    const scene = new Scene();
    scene.add(wall('block', -2));
    expect(pickAtCenter(scene, { plane: originPlane(5), pickFilter: 'edge' })).toBeNull();
  });
});

describe('plane() quads give way like the origin planes', () => {
  it('lose a face behind them, whatever its depth', () => {
    const scene = new Scene();
    scene.add(planeQuad('datum', 5), wall('block', -2));
    expect(pickAtCenter(scene, { pickPlanes: true })).toMatchObject({ shapeId: 'block', sub: { type: 'face', index: 0 } });
  });

  it('are taken where no face is under the cursor, a face behind nothing visible included', () => {
    const scene = new Scene();
    scene.add(planeQuad('datum', 5));
    expect(pickAtCenter(scene, { pickPlanes: true })).toMatchObject({ shapeId: 'datum', sub: { type: 'plane' } });
    scene.add(wall('far', -5, Math.PI));
    expect(pickAtCenter(scene, { pickPlanes: true })).toMatchObject({ shapeId: 'datum', sub: { type: 'plane' } });
  });

  it('lose an edge behind them', () => {
    const scene = new Scene();
    scene.add(planeQuad('datum', 5), line(-2, { shapeId: 'rim', edgeIndex: 3, isEdgeLine: true }));
    expect(pickAtCenter(scene, { pickPlanes: true })).toMatchObject({ shapeId: 'rim', sub: { type: 'edge', index: 3 } });
  });

  it('are not taken through a face the filter leaves unpickable', () => {
    const scene = new Scene();
    scene.add(planeQuad('datum', 5), wall('block', -2));
    expect(pickAtCenter(scene, { pickPlanes: true, pickFilter: 'edge' })).toBeNull();
  });

  it('are only picked while a tool takes planes', () => {
    const scene = new Scene();
    scene.add(planeQuad('datum', 5));
    expect(pickAtCenter(scene)).toBeNull();
  });
});

describe('planeTakes', () => {
  it('takes the plane only when it is under the cursor and no face is', () => {
    expect(planeTakes(true, false)).toBe(true);
    expect(planeTakes(true, true)).toBe(false);
    expect(planeTakes(false, false)).toBe(false);
    expect(planeTakes(false, true)).toBe(false);
  });
});
