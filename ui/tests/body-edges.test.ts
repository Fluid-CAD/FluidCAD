// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  Box3,
  type Camera,
  Color,
  Group,
  type InterleavedBufferAttribute,
  type Intersection,
  type Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Sphere,
  Vector2,
  Vector3,
} from 'three';
import type { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { collectPickCandidates } from '../src/interactive/pick-candidates';
import { ShapeGroup } from '../src/meshes/containers/shape-group';
import { EntityGeometry } from '../src/meshes/entity-geometry';
import { BodyEdgeLine, BodyEdges } from '../src/meshes/shape-meshes/body-edges';
import { BodyMesh } from '../src/meshes/shape-meshes/body-mesh';
import { EdgeMesh } from '../src/meshes/shape-meshes/edge-mesh';
import { EdgeRuns } from '../src/meshes/shape-meshes/edge-runs';
import { FaceEdgeGeometry, FaceEdgeMaterial } from '../src/meshes/shape-meshes/face-edge-line';
import { meshCache } from '../src/scene/mesh-cache';
import { themeColors } from '../src/scene/theme-colors';
import { viewerSettings } from '../src/scene/viewer-settings';
import { Viewer } from '../src/viewer';
import type { SceneObjectMesh, SceneObjectPart, SceneObjectRender } from '../src/types';

/**
 * A body's edges are drawn together: one line for all that draw alike, where
 * each used to be a line object of its own (body-edges.ts). What addressed an
 * edge by its object — a pick, a hover, a selection — reads the line's runs.
 */

afterEach(() => {
  viewerSettings.update({ dimTangentEdges: false });
  meshCache.clear();
});

/** An edge's mesh through `points`, as the engine sends a solid's. */
function edge(edgeIndex: number | undefined, points: number[][], extra: Partial<SceneObjectMesh> = {}): SceneObjectMesh {
  return {
    label: 'solid-edges',
    vertices: points.flat(),
    normals: [],
    indices: points.slice(1).flatMap((_, i) => [i, i + 1]),
    ...(edgeIndex === undefined ? {} : { edgeIndex }),
    ...extra,
  };
}

/** The face vectors of an edge of `segments` segments: `a` and `b` for every one. */
function sides(segments: number, a: number[], b: number[]): number[] {
  return Array.from({ length: segments }, () => [...a, ...b]).flat();
}

const SQUARE: SceneObjectMesh = {
  label: 'solid-faces',
  vertices: [0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0],
  normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
  indices: [0, 1, 2, 0, 2, 3],
  faceMapping: [0, 0],
};

/** A square's four edges: 0 along the bottom (two segments), then round. */
function squareEdges(): SceneObjectMesh[] {
  return [
    edge(0, [[0, 0, 0], [5, 0, 0], [10, 0, 0]]),
    edge(1, [[10, 0, 0], [10, 10, 0]]),
    edge(2, [[10, 10, 0], [0, 10, 0]]),
    edge(3, [[0, 10, 0], [0, 0, 0]]),
  ];
}

function solid(edges: SceneObjectMesh[], shapeId = 'solid-1'): SceneObjectPart {
  return { shapeId, shapeType: 'solid', meshes: [SQUARE, ...edges] };
}

function row(part: SceneObjectPart): SceneObjectRender {
  return { id: `${part.shapeId}-row`, type: 'extrude', sceneShapes: [part], ownShapes: [] };
}

function linesOf(root: Object3D): LineSegments2[] {
  const lines: LineSegments2[] = [];
  root.traverse(node => {
    if (node.userData.isEdgeLine) {
      lines.push(node as LineSegments2);
    }
  });
  return lines;
}

/** A line's segments as flat start/end coordinates. */
function segmentsOf(line: LineSegments2): number[] {
  return Array.from((line.geometry.getAttribute('instanceStart') as InterleavedBufferAttribute).data.array);
}

const colorOf = (line: LineSegments2) => line.material.color.getHex();

describe("a body's edges, drawn together", () => {
  it('draws every edge of a body as one line, edge after edge, and names each by its run', () => {
    const body = new BodyMesh(solid(squareEdges()));
    const lines = linesOf(body);
    expect(lines).toHaveLength(1);
    const [line] = lines;
    expect(line).toBeInstanceOf(BodyEdgeLine);
    expect(segmentsOf(line)).toEqual([
      0, 0, 0, 5, 0, 0, 5, 0, 0, 10, 0, 0,
      10, 0, 0, 10, 10, 0,
      10, 10, 0, 0, 10, 0,
      0, 10, 0, 0, 0, 0,
    ]);
    const runs = EdgeRuns.ofObject(line)!;
    expect([0, 1, 2, 3, 4].map(segment => runs.edgeIndexOfSegment(segment))).toEqual([0, 0, 1, 2, 3]);
    expect(colorOf(line)).toBe(themeColors.edgeColor.getHex());
    expect(line.material.linewidth).toBe(1);
  });

  it('draws after the faces, in the place the edge lines had', () => {
    const body = new BodyMesh(solid(squareEdges()));
    expect(body.children.map(child => child.renderOrder)).toEqual([1, 2]);
    expect(body.children[1]).toBeInstanceOf(BodyEdges);
    expect(body.children[1].children).toEqual(linesOf(body));
  });

  it('adds no line to a body without edges', () => {
    expect(linesOf(new BodyMesh(solid([])))).toEqual([]);
  });

  it('lays the line on the faces of the edges that know them, and leaves the rest at their own depth', () => {
    const edges = [
      edge(0, [[0, 0, 0], [5, 0, 0], [10, 0, 0]], { faceSides: sides(2, [0, 1, 0], [0, 0, -1]) }),
      edge(1, [[10, 0, 0], [10, 10, 0]]),
      // Face vectors that do not match the segments are no face vectors.
      edge(2, [[10, 10, 0], [0, 10, 0]], { faceSides: [1, 2, 3] }),
    ];
    const [line] = linesOf(new BodyMesh(solid(edges)));
    expect(line.geometry).toBeInstanceOf(FaceEdgeGeometry);
    expect(line.material).toBeInstanceOf(FaceEdgeMaterial);
    const sideA = line.geometry.getAttribute('instanceSideA') as InterleavedBufferAttribute;
    expect(Array.from(sideA.data.array)).toEqual([
      0, 1, 0, 0, 0, -1,
      0, 1, 0, 0, 0, -1,
      0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0,
    ]);

    // No edge knows its faces (an engine older than them): a plain fat line.
    const [plain] = linesOf(new BodyMesh(solid(squareEdges())));
    expect(plain.geometry).not.toBeInstanceOf(FaceEdgeGeometry);
    expect(plain.material).not.toBeInstanceOf(FaceEdgeMaterial);
  });

  it('draws the tangent junctions as a line of their own only while they are dimmed', () => {
    const edges = () => [
      edge(0, [[0, 0, 0], [10, 0, 0]]),
      edge(1, [[10, 0, 0], [10, 10, 0]], { smooth: true }),
      edge(2, [[10, 10, 0], [0, 10, 0]]),
      edge(3, [[0, 10, 0], [0, 0, 0]], { smooth: true }),
      // A surface's rim is never dimmed, whatever else the engine says of it.
      edge(4, [[0, 0, 5], [10, 0, 5]], { smooth: true, boundary: true }),
    ];
    expect(linesOf(new BodyMesh(solid(edges())))).toHaveLength(1);

    viewerSettings.update({ dimTangentEdges: true });
    const [creases, tangents] = linesOf(new BodyMesh(solid(edges())));
    const edgesOf = (line: LineSegments2) => {
      const runs = EdgeRuns.ofObject(line)!;
      return Array.from({ length: runs.segmentCount }, (_, segment) => runs.edgeIndexOfSegment(segment));
    };
    expect(edgesOf(creases)).toEqual([0, 2, 4]);
    expect(edgesOf(tangents)).toEqual([1, 3]);
    expect(colorOf(creases)).toBe(themeColors.edgeColor.getHex());
    expect(colorOf(tangents)).toBe(themeColors.edgeColor.clone().lerp(themeColors.faceColor, 0.75).getHex());
    expect(tangents.userData.smoothEdge).toBe(true);
    expect(creases.userData.smoothEdge).toBeUndefined();

    // A colour asked for (a ghost, a selection) is every edge's: one line again.
    const restyled = linesOf(new BodyMesh(solid(edges()), { edge: { color: '#ff0000', lineWidth: 3 } }));
    expect(restyled).toHaveLength(1);
    expect(colorOf(restyled[0])).toBe(0xff0000);
    expect(restyled[0].material.linewidth).toBe(3);

    // A body of tangent junctions alone is one line, dimmed.
    const smoothOnly = linesOf(new BodyMesh(solid([edge(0, [[0, 0, 0], [10, 0, 0]], { smooth: true })])));
    expect(smoothOnly).toHaveLength(1);
    expect(colorOf(smoothOnly[0])).toBe(colorOf(tangents));
  });

  it('draws every object of a kept body with one geometry, by the way its edges are split', () => {
    const kept = meshCache.keep('BODY', { meshes: [SQUARE, ...squareEdges().map((mesh, i) => ({ ...mesh, smooth: i % 2 === 1 }))] });
    const part: SceneObjectPart = { shapeId: 'kept', shapeType: 'solid', meshes: kept.meshes };
    const [first] = linesOf(new BodyMesh(part));
    const [second] = linesOf(new BodyMesh(part));
    expect(second.geometry).toBe(first.geometry);
    expect(meshCache.isShared(first.geometry)).toBe(true);
    expect(second.material).not.toBe(first.material);

    // Split for the dimming, the two lines are two more geometries, shared alike.
    viewerSettings.update({ dimTangentEdges: true });
    const split = linesOf(new BodyMesh(part));
    expect(split).toHaveLength(2);
    expect(split.map(line => line.geometry)).not.toContain(first.geometry);
    expect(linesOf(new BodyMesh(part)).map(line => line.geometry)).toEqual(split.map(line => line.geometry));

    // And back: the one line's geometry is still the cache's.
    viewerSettings.update({ dimTangentEdges: false });
    expect(linesOf(new BodyMesh(part))[0].geometry).toBe(first.geometry);

    // A body the page never kept has geometry of its own.
    const loose = linesOf(new BodyMesh(solid(squareEdges())));
    expect(meshCache.isShared(loose[0].geometry)).toBe(false);
  });

  it('frees a kept body\'s line with its cache entry, and not while something draws it', () => {
    const kept = meshCache.keep('BODY', { meshes: [SQUARE, ...squareEdges()] });
    const root = new Group();
    const unwatch = meshCache.watch(root);
    const body = new BodyMesh({ shapeId: 'kept', shapeType: 'solid', meshes: kept.meshes });
    root.add(body);
    const [line] = linesOf(body);
    let disposed = 0;
    line.geometry.addEventListener('dispose', () => { disposed++; });

    // A tree that is freed leaves the cache's geometry alone.
    line.geometry.dispose();
    expect(disposed).toBe(0);
    // Dropped from the cache while drawn: the tree's own from here on.
    meshCache.clear();
    expect(disposed).toBe(0);
    expect(meshCache.isShared(line.geometry)).toBe(false);
    line.geometry.dispose();
    expect(disposed).toBe(1);
    unwatch();

    // Dropped while nothing draws it: freed there and then.
    const again = meshCache.keep('BODY', { meshes: [SQUARE, ...squareEdges()] });
    const [undrawn] = linesOf(new BodyMesh({ shapeId: 'kept', shapeType: 'solid', meshes: again.meshes }));
    let freed = 0;
    undrawn.geometry.addEventListener('dispose', () => { freed++; });
    meshCache.clear();
    expect(freed).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Picking
// ---------------------------------------------------------------------------

/** Deterministic pseudo-random numbers in [0, 1). */
function randomSource(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/** `count` edges of one to six joined segments each, inside a box 40 across. */
function randomEdges(count: number, random: () => number): SceneObjectMesh[] {
  return Array.from({ length: count }, (_, edgeIndex) => {
    const points: number[][] = [[random() * 40 - 20, random() * 40 - 20, random() * 40 - 20]];
    const segments = 1 + Math.floor(random() * 6);
    for (let i = 0; i < segments; i++) {
      const last = points[points.length - 1];
      points.push([last[0] + random() * 6 - 3, last[1] + random() * 6 - 3, last[2] + random() * 6 - 3]);
    }
    return edge(edgeIndex, points);
  });
}

const RESOLUTION = new Vector2(800, 600);

function perspectiveCamera(): PerspectiveCamera {
  const camera = new PerspectiveCamera(50, RESOLUTION.x / RESOLUTION.y, 0.5, 500);
  camera.position.set(30, -45, 38);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  return camera;
}

function orthographicCamera(): OrthographicCamera {
  const camera = new OrthographicCamera(-40, 40, 30, -30, -400, 400);
  camera.position.set(30, -45, 38);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  return camera;
}

/** A pick's ray through (`x`, `y`) of the view, reaching `threshold` pixels wider than the line. */
function pickRay(camera: Camera, x: number, y: number, threshold: number): Raycaster {
  const raycaster = new Raycaster();
  raycaster.setFromCamera(new Vector2(x, y), camera);
  if ((camera as OrthographicCamera).isOrthographicCamera) {
    // As the viewer starts an orthographic pick: from in front of everything.
    raycaster.ray.origin.addScaledVector(raycaster.ray.direction, -400);
  }
  raycaster.params.Line2 = { threshold };
  return raycaster;
}

type Hit = { segment: number; distance: number; point: number[]; pointOnLine: number[] };

function hitsOf(line: LineSegments2, raycaster: Raycaster): Hit[] {
  const intersects: Intersection[] = [];
  line.raycast(raycaster, intersects);
  return intersects
    .map(hit => ({
      segment: hit.faceIndex!,
      distance: hit.distance,
      point: hit.point.toArray(),
      pointOnLine: (hit as unknown as { pointOnLine: Vector3 }).pointOnLine.toArray(),
    }))
    .sort((a, b) => a.segment - b.segment);
}

describe("picking on the line of a body's edges", () => {
  const edges = randomEdges(60, randomSource(7));
  const material = () => {
    const made = new LineSegments2().material as LineMaterial;
    made.linewidth = 1;
    made.resolution.copy(RESOLUTION);
    return made;
  };

  /** The body's line, and the same segments as three tests them: every one, nothing culled. */
  function lines(): { merged: BodyEdgeLine; reference: LineSegments2; parent: Group } {
    const parent = new Group();
    parent.position.set(3, -2, 1);
    parent.rotation.set(0.3, -0.5, 0.2);
    parent.scale.set(1.5, 0.8, 1.2);
    const merged = new BodyEdgeLine(BodyEdges.buildGeometry(edges), material());
    const everySegment = BodyEdges.buildGeometry(edges);
    everySegment.boundingSphere = new Sphere(new Vector3(), 1e9);
    everySegment.boundingBox = new Box3(new Vector3(-1e9, -1e9, -1e9), new Vector3(1e9, 1e9, 1e9));
    const reference = new LineSegments2(everySegment, material());
    parent.add(merged, reference);
    parent.updateMatrixWorld(true);
    return { merged, reference, parent };
  }

  it.each([
    ['perspective', perspectiveCamera],
    ['orthographic', orthographicCamera],
  ])('finds the hits three finds testing every segment: %s', (_name, makeCamera) => {
    const camera = makeCamera();
    const { merged, reference } = lines();
    const random = randomSource(11);
    let found = 0;
    for (let i = 0; i < 400; i++) {
      const raycaster = pickRay(camera, random() * 2 - 1, random() * 2 - 1, i % 3 === 0 ? 23 : 8);
      const expected = hitsOf(reference, raycaster);
      const actual = hitsOf(merged, raycaster);
      expect(actual.map(hit => hit.segment)).toEqual(expected.map(hit => hit.segment));
      actual.forEach((hit, at) => {
        expect(hit.distance).toBeCloseTo(expected[at].distance, 9);
        hit.point.forEach((value, axis) => expect(value).toBeCloseTo(expected[at].point[axis], 9));
        hit.pointOnLine.forEach((value, axis) => expect(value).toBeCloseTo(expected[at].pointOnLine[axis], 9));
      });
      found += actual.length;
    }
    // The rays are not all misses: the comparison compares something.
    expect(found).toBeGreaterThan(100);
  });

  it('finds what a line object an edge found, edge by edge', () => {
    const camera = orthographicCamera();
    const { merged, parent } = lines();
    const perEdge = edges.map((mesh) => {
      const line = new LineSegments2(EdgeMesh.buildGeometry(mesh), material());
      line.userData.edgeIndex = mesh.edgeIndex;
      parent.add(line);
      return line;
    });
    parent.updateMatrixWorld(true);
    const runs = EdgeRuns.ofObject(merged)!;
    const random = randomSource(23);
    let found = 0;
    for (let i = 0; i < 400; i++) {
      const raycaster = pickRay(camera, random() * 2 - 1, random() * 2 - 1, 8);
      const before = perEdge.flatMap(line => hitsOf(line, raycaster).map(hit => `${line.userData.edgeIndex}:${hit.segment}`)).sort();
      const now = hitsOf(merged, raycaster).map((hit) => {
        const edgeIndex = runs.edgeIndexOfSegment(hit.segment)!;
        return `${edgeIndex}:${hit.segment - runs.rangesOfEdge(edgeIndex)[0].start}`;
      }).sort();
      expect(now).toEqual(before);
      found += now.length;
    }
    // The rays are not all misses here either.
    expect(found).toBeGreaterThan(30);
  });

  it('tests no segment of a body the ray passes clear of', () => {
    const camera = orthographicCamera();
    const { merged } = lines();
    // Far off to one side of the view: outside the line's own bounds.
    expect(hitsOf(merged, pickRay(camera, 0.99, 0.99, 8))).toEqual([]);
  });

  it('is a pick candidate that names the edge of each hit, unless it names none', () => {
    const root = new Scene();
    root.add(new ShapeGroup(row(solid(squareEdges()))));
    const outlined = new ShapeGroup(row(solid([edge(undefined, [[0, 0, 20], [10, 0, 20]])], 'outline')));
    root.add(outlined);
    const candidates = collectPickCandidates(root, { sketchWires: false, axes: false, planes: false });
    expect(candidates.edges).toHaveLength(1);
    const [line] = candidates.edges;
    expect(EntityGeometry.belongsToShape(line, 'solid-1')).toBe(true);
    expect(EntityGeometry.edgeIndexOfHit({ object: line, faceIndex: 0 })).toBe(0);
    expect(EntityGeometry.edgeIndexOfHit({ object: line, faceIndex: 1 })).toBe(0);
    expect(EntityGeometry.edgeIndexOfHit({ object: line, faceIndex: 4 })).toBe(3);
    expect(EntityGeometry.edgeIndexOfHit({ object: line, faceIndex: 5 })).toBeUndefined();
    expect(EntityGeometry.edgeIndexOfHit({ object: line })).toBeUndefined();
    // A line that is one edge whole names it itself.
    const whole = new LineSegments2();
    whole.userData.edgeIndex = 6;
    expect(EntityGeometry.edgeIndexOfHit({ object: whole, faceIndex: 0 })).toBe(6);
    expect(EntityGeometry.edgeIndexOfHit({ object: new LineSegments2(), faceIndex: 0 })).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Marking one edge
// ---------------------------------------------------------------------------

describe("marking one edge of a body's line", () => {
  /** A viewer reduced to what marking an edge reads. */
  function viewerOver(scene: Scene) {
    return Object.assign(Object.create(Viewer.prototype), {
      ctx: { scene, requestRender: () => {}, render: () => {}, renderer: { domElement: { style: {} } } },
      assemblyController: null,
      overlayClipPlanes: null,
      pickSketchWires: false,
      highlightOverlays: [],
      hoverOverlays: [],
      highlightedEntities: [],
      highlightedSketchWires: [],
      highlightedSolidShapeIds: [],
      highlightedPlaneQuads: [],
      highlightedConnectorIds: new Set(),
      detachedHighlightGroups: [],
      highlightedShapeId: null,
    }) as {
      applyHoverEdge(shapeId: string, edgeIndex: number, instanceId: string | null): void;
      applyEdgeHighlight(shapeId: string, edgeIndex: number, instanceId: string | null): void;
      removeHoverDecorations(): void;
      clearHighlightState(options: { render: boolean }): void;
      hoverOverlays: LineSegments2[];
      highlightOverlays: LineSegments2[];
    };
  }

  function sceneWith(part: SceneObjectPart): { scene: Scene; line: LineSegments2 } {
    const scene = new Scene();
    scene.add(new ShapeGroup(row(part)));
    return { scene, line: linesOf(scene)[0] };
  }

  it('draws the hovered edge again over the line, and leaves the line as it was', () => {
    const { scene, line } = sceneWith(solid(squareEdges()));
    const viewer = viewerOver(scene);
    viewer.applyHoverEdge('solid-1', 0, null);

    expect(viewer.hoverOverlays).toHaveLength(1);
    const [overlay] = viewer.hoverOverlays;
    expect(overlay.parent).toBe(line.parent);
    // Edge 0's two segments, and nothing of its neighbours.
    expect(segmentsOf(overlay)).toEqual([0, 0, 0, 5, 0, 0, 5, 0, 0, 10, 0, 0]);
    expect(colorOf(overlay)).toBe(themeColors.highlightColor.getHex());
    expect(overlay.material.linewidth).toBe(2);
    // Drawn after the line, a depth step nearer, and out of every pick.
    expect(overlay.renderOrder).toBeGreaterThan(line.renderOrder);
    expect(overlay.material.polygonOffset).toBe(true);
    expect(overlay.material.polygonOffsetUnits).toBeLessThan(0);
    expect(collectPickCandidates(scene, { sketchWires: false, axes: false, planes: false }).edges).toEqual([line]);
    const intersects: Intersection[] = [];
    overlay.raycast(pickRay(orthographicCamera(), 0, 0, 8), intersects);
    expect(intersects).toEqual([]);

    expect(colorOf(line)).toBe(themeColors.edgeColor.getHex());
    expect(line.material.linewidth).toBe(1);
    expect(line.userData.hoverOriginalColor).toBeUndefined();

    let freed = 0;
    overlay.geometry.addEventListener('dispose', () => { freed++; });
    overlay.material.addEventListener('dispose', () => { freed++; });
    viewer.removeHoverDecorations();
    expect(viewer.hoverOverlays).toEqual([]);
    expect(overlay.parent).toBeNull();
    expect(freed).toBe(2);
    expect(linesOf(scene)).toEqual([line]);
  });

  it('draws a selected edge again over the line until the selection clears', () => {
    const { scene, line } = sceneWith(solid(squareEdges()));
    const viewer = viewerOver(scene);
    viewer.applyEdgeHighlight('solid-1', 2, null);
    viewer.applyEdgeHighlight('solid-1', 3, null);
    // An edge the body does not have marks nothing.
    viewer.applyEdgeHighlight('solid-1', 9, null);

    expect(viewer.highlightOverlays.map(segmentsOf)).toEqual([
      [10, 10, 0, 0, 10, 0],
      [0, 10, 0, 0, 0, 0],
    ]);
    expect(viewer.highlightOverlays.every(overlay => colorOf(overlay) === themeColors.highlightColor.getHex())).toBe(true);
    expect(colorOf(line)).toBe(themeColors.edgeColor.getHex());
    expect(line.userData.originalColor).toBeUndefined();

    const overlays = [...viewer.highlightOverlays];
    viewer.clearHighlightState({ render: false });
    expect(viewer.highlightOverlays).toEqual([]);
    expect(overlays.every(overlay => overlay.parent === null)).toBe(true);
  });

  it('keeps an edge\'s mark as it is when its whole body is tinted after it', () => {
    const part = solid(squareEdges());
    const { scene, line } = sceneWith(part);
    const viewer = Object.assign(viewerOver(scene), { sceneObjects: [row(part)] }) as ReturnType<typeof viewerOver> & {
      applyShapeHighlight(shapeId: string, instanceId: string | null, tint: Color | null): void;
    };
    viewer.applyEdgeHighlight('solid-1', 1, null);
    const [mark] = viewer.highlightOverlays;
    // A dialog's picks in its own colour: the body's faces take it, its lines do not.
    viewer.applyShapeHighlight('solid-1', null, new Color('#3b82f6'));
    expect(colorOf(mark)).toBe(themeColors.highlightColor.getHex());
    expect(mark.userData.originalColor).toBeUndefined();
    expect(colorOf(line)).toBe(themeColors.edgeColor.getHex());
    const faces: Object3D[] = [];
    scene.traverse((node) => { if (node.userData.faceMapping) faces.push(node); });
    expect(faces).toHaveLength(1);
    expect((faces[0] as unknown as { material: { color: Color } }).material.color.getHex()).toBe(0x3b82f6);
  });

  it('takes the marks off wherever they hang, for a render that wipes the selection and the hover', () => {
    const { scene, line } = sceneWith(solid(squareEdges()));
    const viewer = viewerOver(scene);
    viewer.applyEdgeHighlight('solid-1', 1, null);
    viewer.applyHoverEdge('solid-1', 2, null);
    const marks = [...viewer.highlightOverlays, ...viewer.hoverOverlays];
    expect(marks).toHaveLength(2);
    let freed = 0;
    for (const mark of marks) {
      mark.geometry.addEventListener('dispose', () => { freed++; });
      mark.material.addEventListener('dispose', () => { freed++; });
    }
    // What a part's render does to them (Viewer.updateView): an assembly's
    // instance groups outlive it, and must not keep a mark nothing knows of.
    const discard = (Viewer as unknown as { discardOverlays(overlays: readonly Object3D[]): void }).discardOverlays;
    discard(viewer.highlightOverlays);
    discard(viewer.hoverOverlays);
    expect(marks.every(mark => mark.parent === null)).toBe(true);
    expect(freed).toBe(4);
    expect(line.parent!.children).toEqual([line]);
  });

  it('draws the mark as the line under it draws: as see-through, as deep, on the same faces', () => {
    const part = solid([
      edge(0, [[0, 0, 0], [10, 0, 0]], { faceSides: sides(1, [0, 1, 0], [0, 0, -1]) }),
      edge(1, [[10, 0, 0], [10, 10, 0]], { faceSides: sides(1, [-1, 0, 0], [0, 0, -1]) }),
    ]);
    const { scene, line } = sceneWith(part);
    // An instance faded by the parts panel.
    line.material.transparent = true;
    line.material.opacity = 0.4;
    line.material.depthWrite = false;
    const viewer = viewerOver(scene);
    viewer.applyHoverEdge('solid-1', 1, null);
    const [overlay] = viewer.hoverOverlays;
    expect(overlay.material).toBeInstanceOf(FaceEdgeMaterial);
    expect(Array.from((overlay.geometry.getAttribute('instanceSideA') as InterleavedBufferAttribute).data.array))
      .toEqual([-1, 0, 0, 0, 0, -1]);
    expect(overlay.material.transparent).toBe(true);
    expect(overlay.material.opacity).toBe(0.4);
    expect(overlay.material.depthWrite).toBe(false);
    expect(overlay.material.depthTest).toBe(true);
  });

  it('marks the edge on one instance of a part and on no other, though they share the line\'s geometry', () => {
    const kept = meshCache.keep('BODY', { meshes: [SQUARE, ...squareEdges()] });
    const part: SceneObjectPart = { shapeId: 'shared', shapeType: 'solid', meshes: kept.meshes };
    const scene = new Scene();
    const instances = ['a', 'b'].map((instanceId) => {
      const group = new Group();
      group.userData.instanceId = instanceId;
      group.add(new ShapeGroup(row(part)));
      scene.add(group);
      return group;
    });
    const [lineA, lineB] = instances.map(group => linesOf(group)[0]);
    expect(lineB.geometry).toBe(lineA.geometry);

    const viewer = Object.assign(viewerOver(scene), {
      assemblyController: { getInstanceGroup: (id: string) => instances[id === 'a' ? 0 : 1] },
    });
    viewer.applyHoverEdge('shared', 1, 'b');
    expect(viewer.hoverOverlays).toHaveLength(1);
    expect(viewer.hoverOverlays[0].parent).toBe(lineB.parent);
    expect(linesOf(instances[0])).toEqual([lineA]);
    // The geometry both draw is untouched: the mark has its own.
    expect(viewer.hoverOverlays[0].geometry).not.toBe(lineA.geometry);
    expect(segmentsOf(lineA)).toHaveLength(5 * 6);
  });

  it('still restyles a line that is one edge whole: a curve of its own', () => {
    const scene = new Scene();
    const wire: SceneObjectRender = {
      id: 'curve',
      type: 'helix',
      sceneShapes: [{ shapeId: 'wire', shapeType: 'wire', meshes: [{ ...edge(0, [[0, 0, 0], [10, 0, 0]]), label: undefined }] }],
      ownShapes: [],
    };
    scene.add(new ShapeGroup(wire));
    const [line] = linesOf(scene);
    const resting = colorOf(line);
    const viewer = viewerOver(scene);
    viewer.applyHoverEdge('wire', 0, null);
    expect(viewer.hoverOverlays).toEqual([]);
    expect(colorOf(line)).toBe(themeColors.highlightColor.getHex());
    viewer.removeHoverDecorations();
    expect(colorOf(line)).toBe(resting);
  });

  it('a capture draws a body\'s edge through whatever stands in front, in the colour asked for', () => {
    const { line } = sceneWith(solid(squareEdges()));
    const overlay = BodyEdges.overlay(line, { start: 2, count: 1 }, { color: new Color('#e5484d'), lineWidth: 4, onTop: true, opacity: 1 });
    expect(segmentsOf(overlay)).toEqual([10, 0, 0, 10, 10, 0]);
    expect(colorOf(overlay)).toBe(0xe5484d);
    expect(overlay.material.linewidth).toBe(4);
    expect(overlay.material.depthTest).toBe(false);
    expect(overlay.material.depthWrite).toBe(false);
    expect(overlay.material.transparent).toBe(true);
    expect(overlay.material.opacity).toBe(1);
  });
});
