import type { SceneObjectMesh, SceneObjectPart, SceneObjectRender } from '../types';
import type { SelectedEntity } from '../viewer';

/** A point of the scene: x, y, z. */
export type ScenePoint = readonly [number, number, number];

/**
 * An edge as the scene draws it: where its line starts and ends, and its
 * size — the largest side of the box around the line.
 */
export type EdgeLine = { start: ScenePoint; end: ScenePoint; size: number };

/**
 * What a run of connected edges is: a loop (`closed`), one chain with two
 * free ends (`open`), or neither — three ends or more meet at one point
 * (`forked`), which the engine refuses as a profile and as a path.
 */
export type ChainShape = 'closed' | 'open' | 'forked';

/** One run of connected edges: its shape, and its edges by their place in the list chained. */
export type EdgeChain = { shape: ChainShape; members: number[] };

/** Two ends closer than this are one point however small the edges: the engine's floor (`WireOps.connectTolerance`). */
const ABSOLUTE_TOLERANCE = 1e-6;
/** The share of the edges' size within which two ends meet, as the engine chains loose edges. */
const RELATIVE_TOLERANCE = 1e-3;

/**
 * Edge `index` of `shape` as the scene draws it, or null when the scene
 * carries no line for it. A wire's and a body's edge lines carry their
 * index; a shape that is one edge (a helix) draws one line, edge 0.
 */
export function edgeLineOf(shape: SceneObjectPart, index: number): EdgeLine | null {
  const mesh = (shape.meshes ?? []).find(candidate => lineIndex(shape, candidate) === index);
  return mesh ? lineOf(mesh) : null;
}

/** The edges `shape` draws a line for, by their index in it, each once, in order: a lone edge (a helix) is edge 0. */
export function shapeEdgeIndices(shape: SceneObjectPart): number[] {
  const indices = (shape.meshes ?? []).flatMap(mesh => {
    const index = lineIndex(shape, mesh);
    return index === undefined ? [] : [index];
  });
  return [...new Set(indices)].sort((a, b) => a - b);
}

/** Every edge `shape` draws, or null when it draws none or one of its lines cannot be read. */
export function shapeEdgeLines(shape: SceneObjectPart): EdgeLine[] | null {
  const lines = (shape.meshes ?? []).filter(mesh => lineIndex(shape, mesh) !== undefined).map(lineOf);
  return lines.length > 0 && lines.every((line): line is EdgeLine => line !== null) ? lines : null;
}

/** The edge a viewport pick names, as the scene draws it; null for a pick that is no edge, or an edge the scene draws no line for. */
export function entityEdgeLine(entity: SelectedEntity, sceneObjects: readonly SceneObjectRender[]): EdgeLine | null {
  if (entity.sub.type !== 'edge') {
    return null;
  }
  for (const row of sceneObjects) {
    const shape = [...(row.sceneShapes ?? []), ...(row.hiddenShapes ?? [])].find(part => part.shapeId === entity.shapeId);
    if (shape) {
      return edgeLineOf(shape, entity.sub.index);
    }
  }
  return null;
}

/**
 * The runs of connected edges `edges` make, each with its shape, in the
 * order of their first edge — chained as the engine chains loose edges
 * (`CurveOperand.chain`): two ends meet within a share of the edges' size,
 * and an edge closed on itself (a circle) is a loop of its own, which no
 * other edge joins.
 */
export function edgeChains(edges: readonly EdgeLine[]): EdgeChain[] {
  const size = Math.max(0, ...edges.map(edge => edge.size));
  const tolerance = Math.max(ABSOLUTE_TOLERANCE, size * RELATIVE_TOLERANCE);
  const points: ScenePoint[] = [];
  const pointOf = (at: ScenePoint): number => {
    const known = points.findIndex(point => distance(point, at) <= tolerance);
    return known >= 0 ? known : points.push(at) - 1;
  };
  const loops: EdgeChain[] = [];
  /** Each run's edges, and the points their ends fall on, each end once. */
  let runs: { members: number[]; ends: number[] }[] = [];
  edges.forEach((edge, index) => {
    if (distance(edge.start, edge.end) <= ABSOLUTE_TOLERANCE) {
      loops.push({ shape: 'closed', members: [index] });
      return;
    }
    const joined = { members: [index], ends: [pointOf(edge.start), pointOf(edge.end)] };
    const touching = runs.filter(run => run.ends.some(end => joined.ends.includes(end)));
    for (const run of touching) {
      joined.members.push(...run.members);
      joined.ends.push(...run.ends);
    }
    runs = [...runs.filter(run => !touching.includes(run)), joined];
  });
  const chains = [
    ...loops,
    ...runs.map(run => ({ shape: runShape(run.ends), members: run.members.sort((a, b) => a - b) })),
  ];
  return chains.sort((a, b) => a.members[0] - b.members[0]);
}

/**
 * Whether a curve's edges, taken whole, close: `closed` when every run
 * they make is a loop, `open` when they make one open run — what a path
 * is — and null otherwise: several runs not all loops, a fork, no edges.
 */
export function curveClosure(edges: readonly EdgeLine[]): 'closed' | 'open' | null {
  const chains = edgeChains(edges);
  if (chains.length > 0 && chains.every(chain => chain.shape === 'closed')) {
    return 'closed';
  }
  return chains.length === 1 && chains[0].shape === 'open' ? 'open' : null;
}

/** A run's shape from the points its edges' ends fall on, each end once: two at every point is a loop, one at exactly two points a chain. */
function runShape(ends: readonly number[]): ChainShape {
  const counts = new Map<number, number>();
  for (const end of ends) {
    counts.set(end, (counts.get(end) ?? 0) + 1);
  }
  const degrees = [...counts.values()];
  if (degrees.some(degree => degree > 2)) {
    return 'forked';
  }
  return degrees.every(degree => degree === 2) ? 'closed' : 'open';
}

/** The edge a line mesh of `shape` draws, or undefined for a mesh that draws no edge (a face). */
function lineIndex(shape: SceneObjectPart, mesh: SceneObjectMesh): number | undefined {
  if (mesh.edgeIndex !== undefined) {
    return mesh.edgeIndex;
  }
  return shape.shapeType === 'edge' && mesh.indices.length > 0 ? 0 : undefined;
}

/** A line mesh's ends — its first and last segment's outer points — and its size; null for a line of no segment. */
function lineOf(mesh: SceneObjectMesh): EdgeLine | null {
  const { vertices, indices } = mesh;
  if (indices.length < 2) {
    return null;
  }
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < vertices.length; i += 3) {
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], vertices[i + axis]);
      max[axis] = Math.max(max[axis], vertices[i + axis]);
    }
  }
  return {
    start: pointAt(vertices, indices[0]),
    end: pointAt(vertices, indices[indices.length - 1]),
    size: Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]),
  };
}

function pointAt(vertices: readonly number[], index: number): ScenePoint {
  return [vertices[index * 3], vertices[index * 3 + 1], vertices[index * 3 + 2]];
}

function distance(a: ScenePoint, b: ScenePoint): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
