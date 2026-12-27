import type { BufferGeometry, InterleavedBufferAttribute, Object3D } from 'three';

/** A run of consecutive segments in a line's geometry. */
export type SegmentRange = { start: number; count: number };

/**
 * Which segments of a line are which edge.
 *
 * A body's edges are drawn together: one fat line holds every edge that
 * draws alike, each edge a run of consecutive segments (body-edges.ts). This
 * is that line's index of its runs, what `faceMapping` is to a body's face
 * mesh: a raycast hit names a segment and the index says which edge it is
 * of; a hover names an edge and the index says which segments to light.
 *
 * It belongs to the geometry, not to a line object: every instance of an
 * assembly's part draws the same geometry (the page's mesh cache), and so
 * does a ghost cloned from one. {@link of} finds it from any of them.
 */
export class EdgeRuns {
  /** An edge mesh the engine gave no index (a ghost's outline): drawn, never picked. */
  static readonly UNINDEXED = -1;

  private static readonly byGeometry = new WeakMap<BufferGeometry, EdgeRuns>();

  /** Per run, its first segment; one entry more closes the last run. */
  private readonly starts: Uint32Array;
  /** Per run, the edge's index in its body, or {@link UNINDEXED}. */
  private readonly edgeIndices: Int32Array;
  /** Per run, the sphere round its segments in the geometry's own space (x, y, z, radius); built on first use. */
  private spheres: Float32Array | null = null;
  /** Whether any run is an edge a pick can name: asked of every line on every pick. */
  readonly hasIndexedEdges: boolean;

  /**
   * @param edgeIndices The edge of each run, in the order the runs lie in the geometry.
   * @param segmentCounts How many segments each run holds.
   */
  constructor(edgeIndices: readonly (number | undefined)[], segmentCounts: readonly number[]) {
    this.edgeIndices = new Int32Array(edgeIndices.length);
    this.starts = new Uint32Array(edgeIndices.length + 1);
    for (let run = 0; run < edgeIndices.length; run++) {
      this.edgeIndices[run] = edgeIndices[run] ?? EdgeRuns.UNINDEXED;
      this.starts[run + 1] = this.starts[run] + segmentCounts[run];
    }
    this.hasIndexedEdges = this.edgeIndices.some(index => index !== EdgeRuns.UNINDEXED);
  }

  /** The runs of the line drawn with `geometry`, or null for a line that is one edge whole (or no edge). */
  static of(geometry: BufferGeometry | undefined | null): EdgeRuns | null {
    return geometry ? EdgeRuns.byGeometry.get(geometry) ?? null : null;
  }

  /** The runs of the line `object` is, or null: see {@link of}. */
  static ofObject(object: Object3D): EdgeRuns | null {
    return EdgeRuns.of((object as { geometry?: BufferGeometry }).geometry);
  }

  /** Name `geometry`'s runs: it holds them in this order, back to back. */
  attachTo(geometry: BufferGeometry): void {
    EdgeRuns.byGeometry.set(geometry, this);
  }

  /** How many runs the line holds. */
  get count(): number {
    return this.edgeIndices.length;
  }

  /** How many segments the runs hold between them. */
  get segmentCount(): number {
    return this.starts[this.count];
  }

  /** The segments of run `run`. */
  rangeOf(run: number): SegmentRange {
    return { start: this.starts[run], count: this.starts[run + 1] - this.starts[run] };
  }

  /** The edge segment `segment` is of, or undefined: no such segment, or its edge has no index. */
  edgeIndexOfSegment(segment: number): number | undefined {
    if (!(segment >= 0) || segment >= this.segmentCount) {
      return undefined;
    }
    // The last run that starts at or before the segment.
    let low = 0;
    let high = this.count - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.starts[middle] <= segment) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    const edgeIndex = this.edgeIndices[low];
    return edgeIndex === EdgeRuns.UNINDEXED ? undefined : edgeIndex;
  }

  /** The segments of edge `edgeIndex`: one run as the engine meshes a body, none when the line does not hold the edge. */
  rangesOfEdge(edgeIndex: number): SegmentRange[] {
    const ranges: SegmentRange[] = [];
    for (let run = 0; run < this.count; run++) {
      if (this.edgeIndices[run] === edgeIndex && this.starts[run + 1] > this.starts[run]) {
        ranges.push(this.rangeOf(run));
      }
    }
    return ranges;
  }

  /**
   * The sphere round each run's segments, in the space of `geometry` (the
   * one these runs are attached to): four floats a run, x y z radius. What a
   * raycast culls by before it tests segments.
   */
  spheresOf(geometry: BufferGeometry): Float32Array {
    if (this.spheres) {
      return this.spheres;
    }
    const spheres = new Float32Array(this.count * 4);
    const start = geometry.getAttribute('instanceStart') as InterleavedBufferAttribute | undefined;
    // Start and end interleaved: six floats a segment.
    const points = start?.data.array;
    if (points) {
      for (let run = 0; run < this.count; run++) {
        const from = this.starts[run] * 6;
        const to = this.starts[run + 1] * 6;
        let minX = Infinity;
        let minY = Infinity;
        let minZ = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        let maxZ = -Infinity;
        for (let i = from; i < to; i += 3) {
          const x = points[i];
          const y = points[i + 1];
          const z = points[i + 2];
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          if (z < minZ) minZ = z;
          if (z > maxZ) maxZ = z;
        }
        if (to <= from) {
          continue;
        }
        const cx = (minX + maxX) / 2;
        const cy = (minY + maxY) / 2;
        const cz = (minZ + maxZ) / 2;
        let radiusSq = 0;
        for (let i = from; i < to; i += 3) {
          const dx = points[i] - cx;
          const dy = points[i + 1] - cy;
          const dz = points[i + 2] - cz;
          radiusSq = Math.max(radiusSq, dx * dx + dy * dy + dz * dz);
        }
        spheres.set([cx, cy, cz, Math.sqrt(radiusSq)], run * 4);
      }
    }
    this.spheres = spheres;
    return spheres;
  }
}
