import type { BRepAdaptor_Curve } from "ocjs-fluidcad";
import { BuildError } from "../common/build-error.js";
import { Edge } from "../common/edge.js";
import type { Face } from "../common/face.js";
import type { Wire } from "../common/wire.js";
import { Axis } from "../math/axis.js";
import { Point } from "../math/point.js";
import { Vector3d } from "../math/vector3d.js";
import { Convert } from "../oc/convert.js";
import { EdgeOps } from "../oc/edge-ops.js";
import { Explorer } from "../oc/explorer.js";
import { getOC } from "../oc/init.js";
import { ShapeOps } from "../oc/shape-ops.js";
import { WireOps } from "../oc/wire-ops.js";
import { SweptSurface, type SweptSurfaceParts } from "../oc/swept-surface.js";
import { mmTol } from "../units/tolerance.js";

/** One branch of a profile leaving a point where it meets the axis: the edge, and the parameter it leaves that point by and moves toward. */
type Branch = { curve: BRepAdaptor_Curve; at: number; toward: number };

/**
 * What a profile turned about an axis must keep to, read the same way by
 * every path that turns one: the edges that lie on the axis turn into
 * nothing and are left out, and a profile may touch the axis but not cross
 * it, since the two sides would sweep through each other.
 *
 * `name` is the statement's callee, which every refusal leads with.
 */
export class RevolveProfile {

  /** Interior samples, besides the two ends, that an edge lying on the axis has on it. */
  private static readonly SAMPLES = 5;

  /**
   * How far along an edge, as a share of its parameter range, the sides of
   * a point on the axis are read: the nearest that leaves the axis by more
   * than the tolerance. Dimensionless.
   */
  private static readonly STEPS = [1e-3, 1e-2, 5e-2, 0.25];

  /**
   * The edges that do not lie on the axis, in their order. An edge on the
   * axis sweeps nothing. None given, none answered; edges given that all
   * lie on it are refused.
   */
  static offAxis(edges: readonly Edge[], axis: Axis, name: string): Edge[] {
    const frame = RevolveProfile.frameOf(axis);
    const kept = edges.filter(edge => !RevolveProfile.liesOn(edge, frame));
    if (edges.length > 0 && kept.length === 0) {
      throw RevolveProfile.onAxisRefusal(name);
    }
    return kept;
  }

  /**
   * Refuses a wire that crosses the axis. Where a wire meets the axis — at a
   * vertex between two of its edges, or inside an edge — the two sides it
   * leaves that point by are read just off it: each side's direction away
   * from the axis. Sides more than a right angle apart, around the axis,
   * cross it; sides that leave the same way only touch it. A wire flat in a
   * plane through the axis has sides on one line, the same way or opposite;
   * one in no such plane (a curve in space) passes through the axis when
   * its sides point apart. A wire's free end on the axis, and a wire that
   * runs along the axis then leaves it (the stretch on the axis already left
   * out, see {@link offAxis}), touch it.
   */
  static refuseCrossing(wires: readonly Wire[], axis: Axis, name: string): void {
    const frame = RevolveProfile.frameOf(axis);
    for (const wire of wires) {
      if (RevolveProfile.crosses(wire, frame)) {
        throw RevolveProfile.crossingRefusal(name);
      }
    }
  }

  /**
   * The refusal of faces a solid revolve would turn whose boundary crosses
   * the axis, or null when none does. Each boundary wire is read as
   * {@link refuseCrossing} reads a wire, its edges that lie on the axis left
   * out first (a half-profile drawn against the axis keeps one on it).
   */
  static facesCrossing(faces: readonly Face[], axis: Axis, name: string): BuildError | null {
    const frame = RevolveProfile.frameOf(axis);
    for (const wire of faces.flatMap(face => face.getWires())) {
      for (const run of RevolveProfile.runsOffAxis(wire, frame)) {
        const piece = run === null ? null : WireOps.makeWireFromEdges(run);
        try {
          if (RevolveProfile.crosses(piece ?? wire, frame)) {
            return RevolveProfile.crossingRefusal(name);
          }
        } finally {
          piece?.dispose();
        }
      }
    }
    return null;
  }

  /**
   * A closed wire's runs of edges between those that lie on the axis, in the
   * wire's order; `[null]` when no edge lies on it, which stands for the
   * wire whole.
   */
  private static runsOffAxis(wire: Wire, frame: AxisFrame): (Edge[] | null)[] {
    const edges = wire.getEdges();
    const onAxis = edges.map(edge => RevolveProfile.liesOn(edge, frame));
    const first = onAxis.indexOf(true);
    if (first < 0) {
      return [null];
    }
    const runs: Edge[][] = [[]];
    for (let k = 1; k <= edges.length; k++) {
      const i = (first + k) % edges.length;
      if (onAxis[i]) {
        runs.push([]);
      } else {
        runs[runs.length - 1].push(edges[i]);
      }
    }
    return runs.filter(run => run.length > 0);
  }

  /**
   * The surfaces `sweep` makes of the wire, parted where it touches the axis
   * at a vertex between two of its edges: turned, the two sides meet only at
   * that point, so each is a surface of its own. A wire that touches the
   * axis nowhere inside is swept whole. The wire stays the caller's.
   */
  static eachSide(wire: Wire, axis: Axis, sweep: (side: Wire) => SweptSurfaceParts): SweptSurfaceParts {
    const runs = RevolveProfile.runsBetweenAxisPoints(wire, RevolveProfile.frameOf(axis));
    if (runs.length === 1) {
      return sweep(wire);
    }
    const sides = runs.map(run => WireOps.makeWireFromEdges(run));
    try {
      return SweptSurface.ofEach(sides, sweep);
    } finally {
      sides.forEach(side => side.dispose());
    }
  }

  /** The wire's edges in its order, cut at every vertex between two of them that lies on the axis. */
  private static runsBetweenAxisPoints(wire: Wire, frame: AxisFrame): Edge[][] {
    const edges = wire.getEdges();
    const count = wire.isClosed() ? edges.length : edges.length - 1;
    const cuts = [...Array(Math.max(count, 0)).keys()]
      .filter(i => frame.away(edges[i].getLastPoint()).length() <= frame.tolerance);
    if (cuts.length === 0) {
      return [[...edges]];
    }
    // A closed wire is walked from just past its first cut, so no run wraps round.
    const from = wire.isClosed() ? cuts[0] + 1 : 0;
    const walk = edges.map((_, i) => edges[(from + i) % edges.length]);
    const cutAfter = new Set(cuts.map(i => (i - from + edges.length) % edges.length));
    const runs: Edge[][] = [[]];
    walk.forEach((edge, i) => {
      runs[runs.length - 1].push(edge);
      if (cutAfter.has(i) && i < walk.length - 1) {
        runs.push([]);
      }
    });
    return runs;
  }

  /** The refusal of a profile that crosses the axis. */
  static crossingRefusal(name: string): BuildError {
    return new BuildError(`${name}: the profile crosses the axis.`, `Keep it on one side; it may touch the axis.`);
  }

  /** The refusal of a profile whose every edge lies on the axis. */
  static onAxisRefusal(name: string): BuildError {
    return new BuildError(
      `${name}: the profile lies on the axis, so turning it makes nothing.`,
      `Draw the profile beside the axis, or turn it about another axis.`,
    );
  }

  /** Whether every point of `edge` lies on the axis: its ends and samples between them. */
  private static liesOn(edge: Edge, frame: AxisFrame): boolean {
    return RevolveProfile.withCurve(edge, curve => {
      const first = curve.FirstParameter();
      const last = curve.LastParameter();
      const steps = RevolveProfile.SAMPLES + 1;
      for (let i = 0; i <= steps; i++) {
        if (frame.away(RevolveProfile.pointAt(curve, first + (last - first) * i / steps)).length() > frame.tolerance) {
          return false;
        }
      }
      return true;
    });
  }

  private static crosses(wire: Wire, frame: AxisFrame): boolean {
    const edges = wire.getEdges();
    const curves = edges.map(edge => new (getOC().BRepAdaptor_Curve)(edge.getShape()));
    try {
      return RevolveProfile.meetings(edges, curves, frame).some(([a, b]) => RevolveProfile.apart(a, b, frame));
    } finally {
      curves.forEach(curve => curve.delete());
    }
  }

  /**
   * Every point where the wire meets the axis, as the two branches that
   * leave it: an end shared by two edge ends (a vertex inside the chain, or
   * a closed edge's seam), and a point inside an edge. A free end has one
   * branch and is no meeting.
   */
  private static meetings(edges: readonly Edge[], curves: readonly BRepAdaptor_Curve[], frame: AxisFrame): [Branch, Branch][] {
    const ends: { point: Point; branch: Branch }[] = [];
    curves.forEach(curve => {
      const first = curve.FirstParameter();
      const last = curve.LastParameter();
      for (const [at, toward] of [[first, last], [last, first]]) {
        const point = RevolveProfile.pointAt(curve, at);
        if (frame.away(point).length() <= frame.tolerance) {
          ends.push({ point, branch: { curve, at, toward } });
        }
      }
    });
    const meetings: [Branch, Branch][] = [];
    const paired = new Set<number>();
    ends.forEach((end, i) => {
      const j = ends.findIndex((other, k) => k > i && !paired.has(k) && other.point.distanceTo(end.point) <= frame.tolerance);
      if (!paired.has(i) && j >= 0) {
        paired.add(i).add(j);
        meetings.push([end.branch, ends[j].branch]);
      }
    });
    edges.forEach((edge, i) => {
      for (const at of RevolveProfile.innerMeetings(edge, curves[i], frame)) {
        meetings.push([
          { curve: curves[i], at, toward: curves[i].FirstParameter() },
          { curve: curves[i], at, toward: curves[i].LastParameter() },
        ]);
      }
    });
    return meetings;
  }

  /** The parameters, strictly inside the edge, where it meets the axis. */
  private static innerMeetings(edge: Edge, curve: BRepAdaptor_Curve, frame: AxisFrame): number[] {
    const oc = getOC();
    const first = curve.FirstParameter();
    const last = curve.LastParameter();
    const margin = (last - first) * RevolveProfile.STEPS[0];
    const line = frame.segmentAlong(edge);
    const progress = new oc.Message_ProgressRange();
    const extrema = new oc.BRepExtrema_DistShapeShape(
      edge.getShape(), line.getShape(),
      oc.Extrema_ExtFlag.Extrema_ExtFlag_MIN, oc.Extrema_ExtAlgo.Extrema_ExtAlgo_Grad, progress,
    );
    try {
      if (!extrema.IsDone() || extrema.Value() > frame.tolerance) {
        return [];
      }
      const inside: number[] = [];
      for (let i = 1; i <= extrema.NbSolution(); i++) {
        const support = extrema.SupportOnShape1(i);
        const onEdge = Explorer.isEdge(support);
        support.delete();
        if (!onEdge) {
          continue;
        }
        const at = extrema.ParOnEdgeS1(i).t;
        if (at > first + margin && at < last - margin && !inside.some(seen => Math.abs(seen - at) <= margin)) {
          inside.push(at);
        }
      }
      return inside;
    } finally {
      extrema.delete();
      progress.delete();
      line.dispose();
    }
  }

  /**
   * Whether two branches leaving one point of the axis go to sides more
   * than a right angle apart around it. Each is read at the nearest step
   * along its edge that has left the axis; branches that never leave it
   * within their edge are taken to touch.
   */
  private static apart(a: Branch, b: Branch, frame: AxisFrame): boolean {
    for (const step of RevolveProfile.STEPS) {
      const sideA = RevolveProfile.sideOf(a, step, frame);
      const sideB = RevolveProfile.sideOf(b, step, frame);
      if (sideA && sideB) {
        return sideA.dot(sideB) < 0;
      }
    }
    return false;
  }

  /** The direction away from the axis of the point `step` of the way from where the branch leaves toward its other end, or null while it is still on the axis. */
  private static sideOf(branch: Branch, step: number, frame: AxisFrame): Vector3d | null {
    const away = frame.away(RevolveProfile.pointAt(branch.curve, branch.at + (branch.toward - branch.at) * step));
    return away.length() > frame.tolerance ? away.normalize() : null;
  }

  private static pointAt(curve: BRepAdaptor_Curve, parameter: number): Point {
    return Convert.toPoint(curve.Value(parameter), true);
  }

  private static withCurve<T>(edge: Edge, read: (curve: BRepAdaptor_Curve) => T): T {
    const curve = new (getOC().BRepAdaptor_Curve)(edge.getShape());
    try {
      return read(curve);
    } finally {
      curve.delete();
    }
  }

  private static frameOf(axis: Axis): AxisFrame {
    return new AxisFrame(axis.origin, axis.direction.normalize(), mmTol(1e-4));
  }
}

/** An axis as the checks read it: a point on it, its unit direction, and how near counts as on it. */
class AxisFrame {
  constructor(readonly origin: Point, readonly direction: Vector3d, readonly tolerance: number) {}

  /** The part of `point`'s offset from the axis square to it: from the nearest point of the axis to `point`. */
  away(point: Point): Vector3d {
    const offset = this.origin.vectorTo(point);
    return offset.subtract(this.direction.multiply(offset.dot(this.direction)));
  }

  /** A stretch of the axis reaching past both ends of `edge` along it, as an edge the caller disposes. */
  segmentAlong(edge: Edge): Edge {
    const box = ShapeOps.getExactBoundingBoxRaw(edge.getShape());
    const corners = [box.minX, box.maxX].flatMap(x => [box.minY, box.maxY].flatMap(y => [box.minZ, box.maxZ].map(z => new Point(x, y, z))));
    const along = corners.map(corner => this.origin.vectorTo(corner).dot(this.direction));
    const reach = 10 * this.tolerance;
    const at = (t: number) => this.origin.add(this.direction.multiply(t));
    return EdgeOps.makeLineEdge(at(Math.min(...along) - reach), at(Math.max(...along) + reach));
  }
}
