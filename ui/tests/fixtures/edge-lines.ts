// Edges as the scene draws them — line meshes through their points, a
// wire's and a body's numbered by `edgeIndex` — for the tests that tell an
// open selection from a closed one: a box's edges, a closed curve, a helix
// and an open curve.

type Point = readonly [number, number, number];

/** An edge's line through `points`, as the scene draws it; `edgeIndex` numbers a wire's or a body's line. */
export function edgeLine(points: readonly Point[], edgeIndex?: number) {
  return {
    vertices: points.flatMap(point => [...point]),
    normals: [],
    indices: points.slice(1).flatMap((_, i) => [i, i + 1]),
    ...(edgeIndex === undefined ? {} : { edgeIndex }),
  };
}

/** The points of a circle about `center` in its XY plane, the first one again at the end. */
export function circlePoints(center: Point, radius: number, segments = 16): Point[] {
  return Array.from({ length: segments + 1 }, (_, i) => {
    const angle = (2 * Math.PI * i) / segments;
    return [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle), center[2]] as const;
  });
}

/** The edge lines round a polygon of `corners`, numbered from 0. */
function loopLines(corners: readonly Point[]) {
  return corners.map((corner, i) => edgeLine([corner, corners[(i + 1) % corners.length]], i));
}

const TOP: Point[] = [[0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10]];

/**
 * A box's edge lines, 10 a side: 0–3 the loop round its top face, 4–7 the
 * uprights, 4 under the top's corner 0 and on round, and 8 a round rim on
 * the top face, a loop of its own.
 */
export const BOX_EDGES = [
  ...loopLines(TOP),
  ...TOP.map((corner, i) => edgeLine([[corner[0], corner[1], 0], corner], 4 + i)),
  edgeLine(circlePoints([5, 5, 10], 2), 8),
];

/** A closed curve of its own: a square of four edges at height 20. */
export const SQUARE_LOOP = loopLines([[0, 0, 20], [10, 0, 20], [10, 10, 20], [0, 10, 20]]);

/** A helix of two turns, one edge, drawn without an index. */
export const HELIX = edgeLine(Array.from({ length: 33 }, (_, i) => {
  const angle = (4 * Math.PI * i) / 32;
  return [3 * Math.cos(angle), 3 * Math.sin(angle), 2 * i] as const;
}));

/** An open curve of its own: a wire of one bent edge. */
export const OPEN_CURVE = [edgeLine([[20, 0, 0], [25, 0, 3], [30, 0, 5]], 0)];
