// The points where the edges of a sketch meet, as the arrangement found
// them — what `crossing(a, b, n)` counts.
//
// Entities and sides cannot tell every region apart: a spline weaving across
// a line cuts off several cells that all read `line far(spline)`, an ellipse
// inside a circle leaves two tips and two caps that read the same pairwise.
// What still differs is WHERE on the two curves the cell sits, and the one
// topological way to say that is to count: the cell has, for a corner, the
// n-th point where `a` meets `b` along `a`.
//
// The table is plain data read off the arrangement while it is built
// (region-builder.ts): every source edge with the arrangement vertices that
// lie on it, in order along the edge's own direction. A vertex is a meeting
// of `a` with `b` when a piece of each ends there — a crossing, a touching
// end, a shared corner. Nothing here holds an OCCT object.

import type { Point } from "../../../math/point.js";
import { RegionCrossing, RegionEdgeKey, RegionItem, keyCovers, sameKey } from "./region-ref.js";

/** One source edge of the arrangement and the vertices on it. */
export type MeetingEdge = RegionEdgeKey & {
  /** The edge's other name — see `RegionItem.alias`. */
  alias?: string;
  /** Position of the edge inside its statement, in build order. */
  index: number;
  /** The curve closes on itself (a circle, an ellipse, a closed spline). */
  closed: boolean;
  /** The closed curve is a full circle. */
  circular: boolean;
  /** The arrangement vertices on the edge, in order along its own direction, each once. */
  vertices: number[];
};

export class RegionMeetings {

  constructor(
    private readonly edges: MeetingEdge[],
    /** Where each vertex lies; a vertex's id is its position here. */
    private readonly points: Point[],
  ) {}

  /** A table with nothing in it — the arrangement of an empty sketch. */
  static none(): RegionMeetings {
    return new RegionMeetings([], []);
  }

  /** The edges of the arrangement `key` names, in build order. */
  edgesOf(key: RegionEdgeKey): MeetingEdge[] {
    return this.edges.filter(edge => keyCovers(key, edge)).sort((x, y) => x.index - y.index);
  }

  /**
   * The vertices where `a` meets `b`, in order along `a`: through the edges
   * of `a` in build order, each along its own direction. A vertex counts
   * once, where the walk first reaches it — the joint of two edges of `a`,
   * the point a closed curve starts and ends at.
   */
  along(a: RegionEdgeKey, b: RegionEdgeKey): number[] {
    const others = this.edgesOf(b);
    const out: number[] = [];
    for (const edge of this.edgesOf(a)) {
      for (const vertex of edge.vertices) {
        if (!out.includes(vertex) && others.some(other => other !== edge && other.vertices.includes(vertex))) {
          out.push(vertex);
        }
      }
    }
    return out;
  }

  /** The vertex a crossing names, and how many times its entities meet now. */
  vertexOf(crossing: RegionCrossing): { vertex: number | null; count: number } {
    const met = this.along(crossing.a, crossing.b);
    return { vertex: met[crossing.n - 1] ?? null, count: met.length };
  }

  /**
   * Every way to name one of `vertices` as a meeting of two of `keys`, best
   * first. Numbering is only as stable as the curve it runs along: an open
   * curve (a line, an arc, a spline) starts where the user drew its start;
   * a closed curve that is not a circle (an ellipse, a closed spline) starts
   * at a point that moves with the shape; a circle starts at a point fixed
   * to the sketch frame, so a meeting that slides past it renumbers the
   * rest. `a` is therefore taken open first, a circle last; ties go to the
   * earlier keys, then to the lower count.
   */
  namesOf(vertices: number[], keys: RegionEdgeKey[]): RegionCrossing[] {
    const distinct = keys.filter((key, i) => keys.findIndex(other => sameKey(other, key)) === i);
    const ranked: { crossing: RegionCrossing; rank: number; order: number }[] = [];
    distinct.forEach((a, i) => {
      distinct.forEach((b, j) => {
        if (i === j) {
          return;
        }
        this.along(a, b).forEach((vertex, at) => {
          if (vertices.includes(vertex)) {
            ranked.push({ crossing: { a: bare(a), b: bare(b), n: at + 1 }, rank: this.drift(a), order: i * distinct.length + j });
          }
        });
      });
    });
    return ranked
      .sort((x, y) => x.rank - y.rank || x.order - y.order || x.crossing.n - y.crossing.n)
      .map(entry => entry.crossing);
  }

  /** Where a vertex lies, for a message or a test; null for an id the table does not hold. */
  pointOf(vertex: number): Point | null {
    return this.points[vertex] ?? null;
  }

  /** How readily numbering along `key` shifts: 0 an open curve, 1 a closed one, 2 a circle. */
  private drift(key: RegionEdgeKey): number {
    const edges = this.edgesOf(key);
    if (edges.length === 0 || edges.some(edge => !edge.closed)) {
      return 0;
    }
    return edges.every(edge => edge.circular) ? 2 : 1;
  }
}

/** The key alone — an item's side and alias are not part of a crossing. */
function bare(key: RegionEdgeKey | RegionItem): RegionEdgeKey {
  return { owner: key.owner, path: key.path };
}
