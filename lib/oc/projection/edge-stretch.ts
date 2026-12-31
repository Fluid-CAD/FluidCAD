import type { Geom_Curve, TopoDS_Edge } from "ocjs-fluidcad";
import { getOC } from "../init.js";

type Xyz = [number, number, number];

/**
 * One edge of a shape as the curve stretch a piece of a view is measured
 * against: the hidden-line result comes back as new edges with no link to
 * their source, each a trimmed stretch of the source's own curve, so "which
 * edge is this piece of" is asked of the geometry.
 */
export class EdgeStretch {
  private constructor(
    private readonly curve: Geom_Curve,
    private readonly first: number,
    private readonly last: number,
    /** The stretch's end points, for a probe whose foot falls outside it. */
    private readonly ends: Xyz[],
    /** A box around the stretch, grown by the tolerance: `[minX, minY, minZ, maxX, maxY, maxZ]`. */
    private readonly box: number[],
    private readonly release: () => void,
  ) {}

  /**
   * The stretch of `edge`, its box grown by `tolerance` (a length in the
   * document's unit); null for an edge with no curve of its own — a
   * degenerated one.
   */
  static of(edge: TopoDS_Edge, tolerance: number): EdgeStretch | null {
    const oc = getOC();
    if (oc.BRep_Tool.Degenerated(edge)) {
      return null;
    }
    const handle = oc.BRep_Tool.Curve(edge, 0, 1);
    const curve = handle?.returnValue;
    if (!curve || curve.isNull()) {
      handle?.[Symbol.dispose]();
      return null;
    }
    const { First: first, Last: last } = handle;
    const ends: Xyz[] = [];
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    // The box only has to hold the stretch: a line is its ends, a curve is sampled.
    const samples = 16;
    for (let i = 0; i <= samples; i++) {
      const point = curve.Value(first + ((last - first) * i) / samples);
      const xyz: Xyz = [point.X(), point.Y(), point.Z()];
      point.delete();
      if (i === 0 || i === samples) {
        ends.push(xyz);
      }
      for (let axis = 0; axis < 3; axis++) {
        box[axis] = Math.min(box[axis], xyz[axis]);
        box[axis + 3] = Math.max(box[axis + 3], xyz[axis]);
      }
    }
    // A sampled arc bulges past its samples by at most the sagitta of one step.
    const reach = Math.hypot(box[3] - box[0], box[4] - box[1], box[5] - box[2]);
    const margin = tolerance + reach / samples;
    for (let axis = 0; axis < 3; axis++) {
      box[axis] -= margin;
      box[axis + 3] += margin;
    }
    return new EdgeStretch(curve, first, last, ends, box, () => handle[Symbol.dispose]());
  }

  /** The points of `piece` at `fractions` of its parameter range. */
  static probesOf(piece: TopoDS_Edge, fractions: readonly number[]): Xyz[] {
    const oc = getOC();
    const adaptor = new oc.BRepAdaptor_Curve(piece);
    try {
      const first = adaptor.FirstParameter();
      const last = adaptor.LastParameter();
      return fractions.map((fraction): Xyz => {
        const point = adaptor.Value(first + (last - first) * fraction);
        const xyz: Xyz = [point.X(), point.Y(), point.Z()];
        point.delete();
        return xyz;
      });
    } finally {
      adaptor.delete();
    }
  }

  /** The distance from `probe` to the stretch; infinite once it is outside the stretch's box. */
  distanceTo(probe: Xyz): number {
    const { box } = this;
    for (let axis = 0; axis < 3; axis++) {
      if (probe[axis] < box[axis] || probe[axis] > box[axis + 3]) {
        return Infinity;
      }
    }
    const oc = getOC();
    // The nearest of the stretch's ends, and of the feet of the perpendiculars onto it.
    let nearest = Math.min(...this.ends.map((end) => Math.hypot(end[0] - probe[0], end[1] - probe[1], end[2] - probe[2])));
    const point = new oc.gp_Pnt(probe[0], probe[1], probe[2]);
    const projection = new oc.GeomAPI_ProjectPointOnCurve(point, this.curve, this.first, this.last);
    try {
      if (projection.NbPoints() > 0) {
        nearest = Math.min(nearest, projection.LowerDistance());
      }
    } finally {
      projection.delete();
      point.delete();
    }
    return nearest;
  }

  dispose(): void {
    this.release();
  }
}
