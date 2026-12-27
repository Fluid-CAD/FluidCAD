// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { Color, Mesh, Object3D, PerspectiveCamera, Raycaster, Scene, Vector2 } from 'three';
import { Viewer } from '../src/viewer';
import { ShapeGroup } from '../src/meshes/containers/shape-group';
import { collectPickCandidates, type PickChannels } from '../src/interactive/pick-candidates';
import { EntityGeometry } from '../src/meshes/entity-geometry';
import { EdgeRuns } from '../src/meshes/shape-meshes/edge-runs';
import { themeColors } from '../src/scene/theme-colors';
import { viewerSettings } from '../src/scene/viewer-settings';
import type { SceneObjectMesh, SceneObjectPart, SceneObjectRender, ShapeType } from '../src/types';

/**
 * A surface arrives as shape type `surface` with the meshes a solid sends —
 * `solid-faces` with a face mapping, `solid-edges` with edge indices — and
 * its open rim flagged `boundary`. It draws as a body that says it is a
 * surface (not a solid), every edge of it, the rim included, in the colour and at the width of a
 * solid's edges — one line between them, as a solid's are (body-edges.ts); its faces and edges
 * pick like a solid's, from either side; a whole-shape highlight tints its faces.
 */

const NO_CHANNELS: PickChannels = { sketchWires: false, axes: false, planes: false };

/**
 * Two square faces on z = 0, side by side: face 0 over x ∈ [-5, 5], face 1
 * over x ∈ [5, 15], both y ∈ [-5, 5]. `facing` is the side their triangles
 * face (by winding and normals).
 */
function twoFaces(facing: 1 | -1): SceneObjectMesh {
  const quad = (x0: number, x1: number) => [x0, -5, 0, x1, -5, 0, x1, 5, 0, x0, 5, 0];
  const vertices = [...quad(-5, 5), ...quad(5, 15)];
  const front = [0, 1, 2, 0, 2, 3];
  const winding = facing === 1 ? front : [0, 2, 1, 0, 3, 2];
  return {
    label: 'solid-faces',
    vertices,
    normals: Array.from({ length: 8 }, () => [0, 0, facing]).flat(),
    indices: [...winding, ...winding.map(i => i + 4)],
    faceMapping: [0, 0, 1, 1],
  };
}

function edgeLine(edgeIndex: number, from: number[], to: number[], boundary: boolean): SceneObjectMesh {
  return {
    label: 'solid-edges',
    vertices: [...from, ...to],
    normals: [],
    indices: [0, 1],
    edgeIndex,
    ...(boundary ? { boundary: true } : {}),
  };
}

/** The two faces' outline: six rim edges and the shared one (index 3) between them. */
function outline(): SceneObjectMesh[] {
  return [
    edgeLine(0, [-5, -5, 0], [5, -5, 0], true),
    edgeLine(1, [-5, 5, 0], [5, 5, 0], true),
    edgeLine(2, [-5, -5, 0], [-5, 5, 0], true),
    edgeLine(3, [5, -5, 0], [5, 5, 0], false),
    edgeLine(4, [5, -5, 0], [15, -5, 0], true),
    edgeLine(5, [5, 5, 0], [15, 5, 0], true),
    edgeLine(6, [15, -5, 0], [15, 5, 0], true),
  ];
}

function bodyPart(shapeType: ShapeType, facing: 1 | -1 = 1): SceneObjectPart {
  return { shapeId: `${shapeType}-1`, shapeType, meshes: [twoFaces(facing), ...outline()] };
}

function rowOf(part: SceneObjectPart): SceneObjectRender {
  return { id: `${part.shapeType}-row`, type: 'extrude', sceneShapes: [part], ownShapes: [] };
}

function linesOf(root: Object3D): Object3D[] {
  const lines: Object3D[] = [];
  root.traverse(node => {
    if (node.userData.isEdgeLine) {
      lines.push(node);
    }
  });
  return lines;
}

function faceMeshesOf(root: Object3D): Mesh[] {
  const meshes: Mesh[] = [];
  root.traverse(node => {
    if ((node as Mesh).isMesh && node.userData.faceMapping) {
      meshes.push(node as Mesh);
    }
  });
  return meshes;
}

const colorOf = (node: Object3D) => ((node as unknown as { material: { color: Color } }).material.color.getHex());
const widthOf = (node: Object3D) => ((node as unknown as { material: { linewidth: number } }).material.linewidth);

/** A viewer reduced to what pickAt reads, looking down -Z at the origin from z = 20, picking the canvas's centre. */
function pickAtCenter(scene: Scene): ReturnType<Viewer['pickAt']> {
  return pickAt(scene, 200, 200);
}

/** The same viewer, picking (`x`, `y`) of its 400 px square canvas. */
function pickAt(scene: Scene, x: number, y: number): ReturnType<Viewer['pickAt']> {
  const camera = new PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.set(0, 0, 20);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  scene.updateMatrixWorld(true);
  const fake = Object.assign(Object.create(Viewer.prototype), {
    pickFilter: 'all',
    pickConnectors: false,
    _pickVertices: false,
    pickSketchWires: false,
    pickAxes: false,
    pickPlanes: false,
    standardPlanes: { pickTargets: [] },
    standardAxes: { pickTargets: [] },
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
    .pickAt.call(fake, x, y);
}

describe('a surface body in the viewport', () => {
  it('ShapeGroup draws a surface as a body marked a surface, not a solid', () => {
    const group = new ShapeGroup(rowOf(bodyPart('surface')));
    const body = group.children[0];
    expect(body.userData.isSurface).toBe(true);
    expect(body.userData.isSolid).toBeUndefined();
    expect(body.userData.shapeId).toBe('surface-1');

    const [faces] = faceMeshesOf(group);
    expect(faces.userData.faceMapping).toEqual([0, 0, 1, 1]);
    expect(colorOf(faces)).toBe(themeColors.surfaceFace.getHex());
  });

  it("draws the rim and the shared edge in the edge colour, at the width of a solid's edges", () => {
    const solidWidths = new Set(linesOf(new ShapeGroup(rowOf(bodyPart('solid')))).map(widthOf));
    expect(solidWidths.size).toBe(1);
    const [solidWidth] = solidWidths;

    // The rim and the shared edge alike: all seven are one line.
    const lines = linesOf(new ShapeGroup(rowOf(bodyPart('surface'))));
    expect(lines).toHaveLength(1);
    const runs = EdgeRuns.ofObject(lines[0])!;
    expect(Array.from({ length: runs.segmentCount }, (_, segment) => runs.edgeIndexOfSegment(segment))).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(colorOf(lines[0])).toBe(themeColors.edgeColor.getHex());
    expect(widthOf(lines[0])).toBe(solidWidth);
  });

  it('keeps the rim in the edge colour when tangent junctions are dimmed', () => {
    viewerSettings.update({ dimTangentEdges: true });
    try {
      const part = bodyPart('surface');
      // A rim the engine also called smooth, and a junction that is one.
      part.meshes[1].smooth = true;
      part.meshes[4].smooth = true;
      const lines = linesOf(new ShapeGroup(rowOf(part)));
      expect(lines).toHaveLength(2);
      const [creases, tangents] = lines;
      expect(creases.userData.smoothEdge).toBeUndefined();
      expect(EdgeRuns.ofObject(creases)!.rangesOfEdge(0)).toEqual([{ start: 0, count: 1 }]);
      expect(colorOf(creases)).toBe(themeColors.edgeColor.getHex());
      expect(tangents.userData.smoothEdge).toBe(true);
      expect(EdgeRuns.ofObject(tangents)!.rangesOfEdge(3)).toEqual([{ start: 0, count: 1 }]);
      expect(colorOf(tangents)).not.toBe(themeColors.edgeColor.getHex());
    } finally {
      viewerSettings.update({ dimTangentEdges: false });
    }
  });

  it('leaves a solid as it was: isSolid, the solid face colour', () => {
    const group = new ShapeGroup(rowOf(bodyPart('solid')));
    expect(group.children[0].userData.isSolid).toBe(true);
    expect(group.children[0].userData.isSurface).toBeUndefined();
    expect(colorOf(faceMeshesOf(group)[0])).toBe(themeColors.faceColor.getHex());
  });

  it("collects a surface's faces and edges as pick candidates", () => {
    const root = new Object3D();
    root.add(new ShapeGroup(rowOf(bodyPart('surface'))));
    const candidates = collectPickCandidates(root, NO_CHANNELS);
    expect(candidates.faces).toHaveLength(1);
    // The body's one line, which names every edge.
    expect(candidates.edges).toHaveLength(1);
    expect(EdgeRuns.ofObject(candidates.edges[0])!.hasIndexedEdges).toBe(true);

    // A single face's or edge's hover and selection overlay find their geometry by the same indices.
    const [face] = EntityGeometry.faceTriangles(root, 'surface-1', 1);
    expect(face.positions).toHaveLength(2 * 9);
    expect(EntityGeometry.edges(root, 'surface-1', 3)).toEqual([{ line: candidates.edges[0], segments: { start: 3, count: 1 } }]);
    expect(EntityGeometry.edges(root, 'surface-1', 7)).toEqual([]);
  });

  it("picks the edge of a surface under the cursor by its index in the body", () => {
    const scene = new Scene();
    scene.add(new ShapeGroup(rowOf(bodyPart('surface'))));
    // 20 away through a 50° lens, the canvas is 18.65 across: x = 5 is 107 px right of its centre.
    // The shared edge runs up the screen there.
    expect(pickAt(scene, 307, 200)).toMatchObject({ shapeId: 'surface-1', sub: { type: 'edge', index: 3 } });
    // And the rim along the top of the first face, y = 5, 107 px above the centre.
    expect(pickAt(scene, 200, 93)).toMatchObject({ shapeId: 'surface-1', sub: { type: 'edge', index: 1 } });
    // Between them, the face.
    expect(pickAt(scene, 250, 150)).toMatchObject({ shapeId: 'surface-1', sub: { type: 'face', index: 0 } });
  });

  it("collects each line of a multi-edge wire as an edge candidate with its own index", () => {
    const wire: SceneObjectRender = {
      id: 'curve-1',
      type: 'helix',
      sceneShapes: [{
        shapeId: 'wire-shape',
        shapeType: 'wire',
        meshes: [
          { vertices: [0, 0, 0, 10, 0, 0], normals: [], indices: [0, 1], edgeIndex: 0 },
          { vertices: [10, 0, 0, 10, 10, 0], normals: [], indices: [0, 1], edgeIndex: 1 },
          { vertices: [10, 10, 0, 0, 10, 0], normals: [], indices: [0, 1], edgeIndex: 2 },
        ],
      }],
      ownShapes: [],
    };
    const root = new Object3D();
    root.add(new ShapeGroup(wire));
    const candidates = collectPickCandidates(root, NO_CHANNELS);
    expect(candidates.edges.map(edge => edge.userData.edgeIndex)).toEqual([0, 1, 2]);
    // A wire's line is one edge whole: no run of a longer line.
    expect(EntityGeometry.edges(root, 'wire-shape', 1)).toEqual([{ line: candidates.edges[1], segments: null }]);
  });

  it('picks a surface face seen from behind', () => {
    const scene = new Scene();
    scene.add(new ShapeGroup(rowOf(bodyPart('surface', -1))));
    expect(pickAtCenter(scene)).toMatchObject({ shapeId: 'surface-1', sub: { type: 'face', index: 0 } });
  });

  it('still refuses a solid face seen from behind', () => {
    const scene = new Scene();
    scene.add(new ShapeGroup(rowOf(bodyPart('solid', -1))));
    expect(pickAtCenter(scene)).toBeNull();
  });

  it("tints a surface's faces for a whole-shape highlight, not its edges", () => {
    const part = bodyPart('surface');
    const scene = new Scene();
    const group = new ShapeGroup(rowOf(part));
    scene.add(group);
    const fake = Object.assign(Object.create(Viewer.prototype), {
      sceneObjects: [rowOf(part)],
      ctx: { scene },
      assemblyController: null,
    });
    (Viewer.prototype as unknown as { applyShapeHighlight: (id: string) => void }).applyShapeHighlight.call(fake, 'surface-1');

    expect(colorOf(faceMeshesOf(group)[0])).toBe(themeColors.highlightColor.getHex());
    const [edges] = linesOf(group);
    expect(colorOf(edges)).toBe(themeColors.edgeColor.getHex());
    expect(widthOf(edges)).toBe(1);
  });
});
