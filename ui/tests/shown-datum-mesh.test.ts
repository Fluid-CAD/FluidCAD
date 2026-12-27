// @vitest-environment jsdom
// A consumed plane or axis the user showed again (the timeline eye, a dialog's
// reveal) draws the quad or line its consumer hid — with its shape id, so the
// viewport can pick and highlight it — while an unshown one draws nothing.
import { describe, it, expect } from 'vitest';
import { PerspectiveCamera } from 'three';
import { buildObjectMesh, buildSceneMesh } from '../src/meshes/mesh-factory';
import type { SceneObjectRender } from '../src/types';

const loc = { filePath: '/ws/model.fluid.js', line: 2, column: 1 };
const quadMesh = { vertices: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], indices: [0, 1, 2, 0, 2, 3] };
const lineMesh = { vertices: [0, 0, -1, 0, 0, 1], normals: [], indices: [] };

function usedPlane(): SceneObjectRender {
  return {
    id: 'p', name: 'plane', parentId: null, isContainer: false, type: 'plane', uniqueType: 'plane',
    object: { normal: { x: 0, y: 0, z: 1 }, center: { x: 0, y: 0, z: 0 } },
    sceneShapes: [], ownShapes: [], visible: false, consumedBy: 's', sourceLocation: loc,
    hiddenShapes: [{ shapeId: 'p-q', shapeType: 'face', isMetaShape: true, isGuide: false, meshes: [quadMesh] } as any],
  } as SceneObjectRender;
}

function usedAxis(): SceneObjectRender {
  return {
    id: 'a', name: 'axis', parentId: null, isContainer: false, type: 'axis', uniqueType: 'axis',
    object: {}, sceneShapes: [], ownShapes: [], visible: false, consumedBy: 'r', sourceLocation: loc,
    hiddenShapes: [{ shapeId: 'a-l', shapeType: 'edge', isMetaShape: true, isGuide: false, meshes: [lineMesh] } as any],
  } as SceneObjectRender;
}

function shapeIdsIn(root: { traverse(cb: (o: any) => void): void }): string[] {
  const ids: string[] = [];
  root.traverse(o => { if (o.userData?.shapeId) ids.push(o.userData.shapeId); });
  return ids;
}

describe('a used plane or axis in the scene mesh', () => {
  const camera = new PerspectiveCamera(50, 1, 0.1, 1000);

  it('draws nothing while hidden', () => {
    const mesh = buildSceneMesh([usedPlane(), usedAxis()], null, camera);
    expect(mesh.children).toHaveLength(0);
  });

  it('draws the hidden quad with its shape id when shown', () => {
    const mesh = buildSceneMesh([usedPlane()], null, camera, false, new Set(['p']));
    expect(shapeIdsIn(mesh)).toEqual(['p-q']);
  });

  it('draws the hidden line with its shape id when shown', () => {
    const mesh = buildSceneMesh([usedAxis()], null, camera, false, new Set(['a']));
    expect(shapeIdsIn(mesh)).toEqual(['a-l']);
  });
});

describe('a plane no feature used in the scene mesh', () => {
  const camera = new PerspectiveCamera(50, 1, 0.1, 1000);
  const freePlane = (): SceneObjectRender => {
    const { consumedBy, hiddenShapes, ...plane } = usedPlane();
    return { ...plane, visible: true, sceneShapes: hiddenShapes! } as SceneObjectRender;
  };

  it('draws its quad by default', () => {
    expect(shapeIdsIn(buildSceneMesh([freePlane()], null, camera))).toEqual(['p-q']);
  });

  it('draws nothing once the eye hid it, also under a part', () => {
    expect(shapeIdsIn(buildSceneMesh([freePlane()], null, camera, false, new Set(), new Set(['p'])))).toEqual([]);
    const part = { ...freePlane(), id: 'part', type: 'part', uniqueType: 'part', isContainer: true, sceneShapes: [] } as SceneObjectRender;
    const child = { ...freePlane(), parentId: 'part' } as SceneObjectRender;
    expect(shapeIdsIn(buildSceneMesh([part, child], null, camera))).toEqual(['p-q']);
    expect(shapeIdsIn(buildSceneMesh([part, child], null, camera, false, new Set(), new Set(['p'])))).toEqual([]);
  });
});

// A finished part is mostly rows that draw nothing — consumed sketches, used
// planes and axes — and an assembly holds the part once per instance: an
// empty object for each of them is walked every frame for nothing.
describe('a row that draws nothing, under a part', () => {
  const camera = new PerspectiveCamera(50, 1, 0.1, 1000);
  const rows = (): SceneObjectRender[] => {
    const part = {
      id: 'part', name: 'part', parentId: null, isContainer: true, type: 'part', uniqueType: 'part',
      object: {}, sceneShapes: [], ownShapes: [], visible: true, sourceLocation: loc,
    } as unknown as SceneObjectRender;
    const { consumedBy, hiddenShapes, ...free } = usedPlane();
    const drawn = { ...free, id: 'q', parentId: 'part', visible: true, sceneShapes: hiddenShapes! } as SceneObjectRender;
    return [part, drawn, { ...usedPlane(), parentId: 'part' }, { ...usedAxis(), parentId: 'part' }];
  };
  const partGroup = (shown: string[] = [], hidden: string[] = []) => (
    buildSceneMesh(rows(), null, camera, false, new Set(shown), new Set(hidden)).children[0]
  );

  it('adds no object to the part: only the rows that draw are in it', () => {
    expect(partGroup().children).toHaveLength(1);
    expect(shapeIdsIn(partGroup())).toEqual(['p-q']);
  });

  it('is in the part once it is shown, and out of it once the eye hides it', () => {
    expect(partGroup(['p']).children).toHaveLength(2);
    expect(partGroup(['p', 'a']).children).toHaveLength(3);
    expect(partGroup([], ['q']).children).toHaveLength(0);
  });

  it('is an empty object when it is the row asked for', () => {
    const all = rows();
    const alone = buildObjectMesh(all[2], all, null, camera);
    expect(alone.children).toHaveLength(0);
    expect(shapeIdsIn(alone)).toEqual([]);
  });
});
