import { describe, it, expect } from 'vitest';
import { BufferGeometry } from 'three';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { EdgeRuns } from '../src/meshes/shape-meshes/edge-runs';

/**
 * A body's edges are one line: the segments of every edge back to back. The
 * runs say which segments are which edge — what a pick reads to name the
 * edge under the cursor, and a hover to find the segments to light.
 */
describe('EdgeRuns', () => {
  // Edge 4 holds segments 0-2, edge 9 segment 3, edge 2 segments 4-5.
  const runs = new EdgeRuns([4, 9, 2], [3, 1, 2]);

  it('names the edge of every segment, and none past the last', () => {
    expect(runs.count).toBe(3);
    expect(runs.segmentCount).toBe(6);
    expect([0, 1, 2, 3, 4, 5].map(segment => runs.edgeIndexOfSegment(segment))).toEqual([4, 4, 4, 9, 2, 2]);
    expect(runs.edgeIndexOfSegment(6)).toBeUndefined();
    expect(runs.edgeIndexOfSegment(-1)).toBeUndefined();
    expect(runs.edgeIndexOfSegment(Number.NaN)).toBeUndefined();
  });

  it('gives an edge its segments, and none to an edge the line does not hold', () => {
    expect(runs.rangesOfEdge(4)).toEqual([{ start: 0, count: 3 }]);
    expect(runs.rangesOfEdge(9)).toEqual([{ start: 3, count: 1 }]);
    expect(runs.rangesOfEdge(2)).toEqual([{ start: 4, count: 2 }]);
    expect(runs.rangesOfEdge(0)).toEqual([]);
  });

  it('gives an edge drawn in two runs both of them, and skips a run of no segments', () => {
    const split = new EdgeRuns([1, 5, 1, 7], [2, 0, 1, 1]);
    expect(split.rangesOfEdge(1)).toEqual([{ start: 0, count: 2 }, { start: 2, count: 1 }]);
    expect(split.rangesOfEdge(5)).toEqual([]);
    // The empty run takes no segment: the one at its place is the next run's.
    expect([0, 1, 2, 3].map(segment => split.edgeIndexOfSegment(segment))).toEqual([1, 1, 1, 7]);
  });

  it('draws an edge the engine gave no index, and names none for it', () => {
    const ghost = new EdgeRuns([undefined, 3], [2, 1]);
    expect(ghost.hasIndexedEdges).toBe(true);
    expect(ghost.edgeIndexOfSegment(0)).toBeUndefined();
    expect(ghost.edgeIndexOfSegment(2)).toBe(3);
    expect(new EdgeRuns([undefined], [4]).hasIndexedEdges).toBe(false);
    expect(new EdgeRuns([], []).hasIndexedEdges).toBe(false);
  });

  it('is found from the geometry it was attached to, and from no other', () => {
    const geometry = new BufferGeometry();
    runs.attachTo(geometry);
    expect(EdgeRuns.of(geometry)).toBe(runs);
    expect(EdgeRuns.ofObject({ geometry } as never)).toBe(runs);
    expect(EdgeRuns.of(new BufferGeometry())).toBeNull();
    expect(EdgeRuns.of(undefined)).toBeNull();
    expect(EdgeRuns.ofObject({} as never)).toBeNull();
  });

  it('bounds each run by a sphere round its own segments', () => {
    const geometry = new LineSegmentsGeometry();
    // Run 0: one segment along x from 0 to 10. Run 1: two segments round (100, 0, 0).
    geometry.setPositions(new Float32Array([
      0, 0, 0, 10, 0, 0,
      100, -3, 0, 100, 3, 0,
      100, 3, 0, 100, 3, 4,
    ]));
    const bounded = new EdgeRuns([0, 1], [1, 2]);
    const spheres = bounded.spheresOf(geometry);
    expect(Array.from(spheres.slice(0, 4))).toEqual([5, 0, 0, 5]);
    expect(Array.from(spheres.slice(4, 7))).toEqual([100, 0, 2]);
    // The corner furthest from the middle of the run's box: (100, ±3, 0 or 4).
    expect(spheres[7]).toBeCloseTo(Math.hypot(3, 2), 6);
    // Built once.
    expect(bounded.spheresOf(geometry)).toBe(spheres);
  });
});
