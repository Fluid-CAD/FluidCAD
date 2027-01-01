import { Face } from "../../common/face.js";
import { Edge } from "../../common/edge.js";
import type { Point } from "../../math/point.js";
import type { Scene } from "../../rendering/scene.js";
import { EdgeQuery } from "../../oc/edge-query.js";
import { FaceOps } from "../../oc/face-ops.js";
import { FaceQuery } from "../../oc/face-query.js";
import { Curves, DrawingLayers, SheetStyles } from "../../io/drawing/index.js";
import type { Curve2D, Vec2, ViewFrame } from "../../io/drawing/index.js";
import { mmTol } from "../../units/tolerance.js";
import { withUnit } from "../../units/registry.js";
import { anchorFromShape } from "../shape-anchor.js";
import { DanglingReference, ViewReferences } from "./view-reference.js";
import type { ViewReference } from "./view-reference.js";
import type { PlacedView } from "./view.js";

/**
 * What a reference is in its view, in the view's own coordinates and the
 * model's unit: the geometry a dimension measures between.
 *
 * - `point`: one point — a snap (`.center()`), or geometry seen end-on.
 * - `line`: a straight stretch — a straight edge, a flat face seen edge-on,
 *   a circle seen from the side, or several of them lying on one line in
 *   this view. `trueLength` when it is one straight edge: its length in the
 *   model, which is longer than `a`–`b` when the edge leans out of the
 *   view's plane.
 * - `silhouettes`: the two outline lines of a cylinder seen from the side,
 *   `diameter` apart.
 */
export type DimensionAnchor =
  | { kind: 'point'; at: Vec2 }
  | { kind: 'line'; a: Vec2; b: Vec2; trueLength?: number }
  | { kind: 'silhouettes'; lines: [[Vec2, Vec2], [Vec2, Vec2]]; diameter: number };

/**
 * A reference that is round in its view, for a radius, a diameter or a
 * center mark: a circular edge or a cylindrical face seen along its axis —
 * a `circle` with the model's own radius, and the stretch of it that is
 * there when it is an arc (`a0`, then `sweep` counter-clockwise, radians) —
 * or a cylindrical face seen from the side, its two outline lines.
 */
export type RoundAnchor =
  | { kind: 'circle'; center: Vec2; radius: number; arc?: { a0: number; sweep: number } }
  | Extract<DimensionAnchor, { kind: 'silhouettes' }>;

/** One shape as a circle of its view: where its centre is seen, its radius in the model, and the stretches of the circle it covers. */
export type SeenCircle = { center: Vec2; radius: number; arcs: { a0: number; sweep: number }[] };

/** Above this (cosine of the angle) an axis points at the viewer: what turns about it is seen as a circle. */
const END_ON = 1 - 1e-9;
/** A circle covered to within this (radians) is whole. */
const WHOLE_TURN = 1e-6;

/** How far two numbers of the model may part and still be the same place; unit: mm. */
const SAME_PLACE_MM = 1e-6;
/** Where along a curved edge it is looked at to tell what it is in the view, beside its two ends. */
const EDGE_PROBES = [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875];
/** How many points a drawn curve other than a line is followed by when a point is looked for on it. */
const CURVE_SAMPLES = 96;
/** Below this (cosine of the angle) a cylinder's axis lies in the view's plane: the cylinder is seen from the side. */
const SIDE_ON = 1e-6;

/**
 * A view's references as the geometry a dimension is drawn to.
 *
 * The rule is one: **an anchor is what the reference looks like in the
 * view.** Everything a reference names is seen through the view's frame; if
 * it all falls on one point the anchor is that point, if it all falls on
 * one straight line it is that line — so `feature('Boss').endEdges()` is a
 * line in a view that sees the boss from the side, whatever the shape of
 * its end. Anything else (an edge seen as a curve, a face seen from the
 * front) is no place to hang a linear dimension from, and the reference is
 * narrowed with an index, a filter or `.center()`.
 *
 * The numbers come from the model's own edges and faces, never from the
 * curves the view drew: those only say whether the geometry is in the view
 * at all (`DrawingEntity.sources`).
 */
export class DimensionAnchors {
  /** The anchor `reference` is in the view placed as `placed`; throws a {@link DanglingReference} when it is none. */
  static of(scene: Scene, reference: ViewReference, placed: PlacedView): DimensionAnchor {
    const shapes = ViewReferences.resolve(scene, reference);
    return withUnit(placed.drawing.unit, () => {
      const tolerance = mmTol(SAME_PLACE_MM);
      const seen = (point: Point): Vec2 => DimensionAnchors.seen(placed, point);

      if (reference.snap) {
        // The first face or edge, as a selection's `.center()` reads it in a part file.
        const shape = shapes[0];
        let point: Point;
        try {
          point = anchorFromShape(shape, { kind: reference.snap }).origin;
        } catch (error) {
          throw new DanglingReference(`${reference.describe()}: ${(error as Error).message}`);
        }
        DimensionAnchors.requireShown(reference, placed, [shape], tolerance);
        return { kind: 'point', at: seen(point) };
      }

      const points = shapes.flatMap((shape) => DimensionAnchors.probes(shape).map(seen));
      const [a, b] = DimensionAnchors.farthest(points);
      const reach = Math.hypot(b.x - a.x, b.y - a.y);
      if (reach <= tolerance) {
        DimensionAnchors.requireShown(reference, placed, shapes, tolerance);
        return { kind: 'point', at: a };
      }
      const offLine = (p: Vec2) => Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / reach;
      if (points.every((p) => offLine(p) <= Math.max(tolerance, reach * 1e-9))) {
        DimensionAnchors.requireShown(reference, placed, shapes, tolerance);
        const only = shapes.length === 1 ? shapes[0] : null;
        const straight = only instanceof Edge && EdgeQuery.isLineEdge(only);
        return { kind: 'line', a, b, ...(straight ? { trueLength: only.getFirstPoint().distanceTo(only.getLastPoint()) } : {}) };
      }

      const silhouettes = shapes.length === 1 && shapes[0] instanceof Face ? DimensionAnchors.silhouettes(shapes[0], placed, points) : null;
      if (silhouettes) {
        // The outline itself has to be drawn: a rim of the face lying under another line of the view is not it.
        DimensionAnchors.requireShown(reference, placed, shapes, tolerance, true);
        return silhouettes;
      }
      const what = shapes.length === 1 ? (shapes[0] instanceof Face ? 'a face seen from the front' : 'an edge seen as a curve') : `${shapes.length} faces or edges that are not on one line`;
      throw new DanglingReference(
        `${reference.describe()} is ${what} in this view: a dimension is drawn to a point or a straight line.`,
        "Narrow it with an index or a filter, or take one point of it with .start(), .end() or .center().",
        true,
      );
    });
  }

  /**
   * The round thing `reference` is in the view placed as `placed`: see
   * {@link RoundAnchor}. Of several edges or faces the round ones count,
   * when they are stretches of one circle. Throws a
   * {@link DanglingReference} for anything else.
   */
  static round(scene: Scene, reference: ViewReference, placed: PlacedView): RoundAnchor {
    const shapes = ViewReferences.resolve(scene, reference);
    return withUnit(placed.drawing.unit, () => {
      const tolerance = mmTol(SAME_PLACE_MM);
      const unsuitable = (what: string) => new DanglingReference(
        `${reference.describe()} is ${what} in this view: it takes a circular edge or a cylindrical face, seen along its axis.`,
        "Name the circle itself, in a view that looks along its axis; a cylinder seen from the side has a diameter(), and anything straight a dimension().",
        true,
      );
      if (reference.snap) {
        throw unsuitable('one point');
      }
      // What is round among what the reference names: a counterbore's wall, beside its flat floor.
      const round = shapes.map((shape) => ({ shape, circle: DimensionAnchors.circleOf(shape, placed) }))
        .filter((found): found is { shape: Face | Edge; circle: SeenCircle } => found.circle !== null);
      if (round.length > 0) {
        const [{ circle: first }] = round;
        const same = (circle: SeenCircle) => Math.hypot(circle.center.x - first.center.x, circle.center.y - first.center.y) <= tolerance
          && Math.abs(circle.radius - first.radius) <= tolerance;
        if (!round.every((found) => same(found.circle))) {
          throw unsuitable(`${round.length} circles`);
        }
        DimensionAnchors.requireShown(reference, placed, round.map((found) => found.shape), tolerance);
        const arc = DimensionAnchors.covered(round.flatMap((found) => found.circle.arcs));
        return { kind: 'circle', center: first.center, radius: first.radius, ...(arc ? { arc } : {}) };
      }
      const only = shapes.length === 1 ? shapes[0] : null;
      const silhouettes = only instanceof Face ? DimensionAnchors.silhouettes(only, placed, DimensionAnchors.probes(only).map((point) => DimensionAnchors.seen(placed, point))) : null;
      if (silhouettes) {
        DimensionAnchors.requireShown(reference, placed, shapes, tolerance, true);
        return silhouettes;
      }
      throw unsuitable(only instanceof Face ? 'a face that is no cylinder seen along its axis or from the side' : only ? 'an edge that is no circle seen along its axis' : `${shapes.length} faces or edges, none of them a circle`);
    });
  }

  /**
   * A circular edge, or a cylindrical face, as the circle the view sees it
   * as when it looks along its axis; null for any other shape, and for one
   * seen from any other side. To be called with the view's unit current.
   */
  static circleOf(shape: Face | Edge, placed: PlacedView): SeenCircle | null {
    const endOn = (direction: { x: number; y: number; z: number }, at: { x: number; y: number; z: number }) => {
      const [nx, ny, nz] = DimensionAnchors.frameAt(placed, at).normal;
      const length = Math.hypot(direction.x, direction.y, direction.z);
      return length > 0 && Math.abs(direction.x * nx + direction.y * ny + direction.z * nz) / length >= END_ON;
    };
    if (shape instanceof Edge) {
      if (EdgeQuery.getEdgeCurveType(shape) !== 'circle') {
        return null;
      }
      const circle = EdgeQuery.getCircleDataFromEdge(shape);
      if (!endOn(circle.axisDirection, circle.center)) {
        return null;
      }
      const center = DimensionAnchors.seen(placed, circle.center);
      if (EdgeQuery.isEdgeClosedCurve(shape)) {
        return { center, radius: circle.radius, arcs: [{ a0: 0, sweep: 2 * Math.PI }] };
      }
      const { first, last } = EdgeQuery.getEdgeCurveParams(shape);
      const bearing = (point: Point) => {
        const seen = DimensionAnchors.seen(placed, point);
        return Math.atan2(seen.y - center.y, seen.x - center.x);
      };
      const turn = (from: number, to: number) => (((to - from) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      const [a0, middle, a1] = [shape.getFirstPoint(), EdgeQuery.sampleEdgeCurvePoint(shape, (first + last) / 2), shape.getLastPoint()].map(bearing);
      // Counter-clockwise from its start when its middle comes before its end that way round, else from its end.
      const sweep = turn(a0, a1);
      return { center, radius: circle.radius, arcs: [turn(a0, middle) < sweep ? { a0, sweep } : { a0: a1, sweep: 2 * Math.PI - sweep }] };
    }
    const radius = FaceQuery.cylinderRadiusRaw(shape.getShape());
    const axis = FaceOps.axialSurfaceAxis(shape);
    if (radius === null || !axis || !endOn(axis.direction, axis.origin)) {
      return null;
    }
    const center = DimensionAnchors.seen(placed, axis.origin);
    const rims = shape.getEdges().map((edge) => DimensionAnchors.circleOf(edge, placed)).filter((rim): rim is SeenCircle => rim !== null);
    return { center, radius, arcs: rims.flatMap((rim) => rim.arcs) };
  }

  /**
   * What stretches of one circle cover together: nothing (undefined) for
   * the whole of it, else the longest unbroken stretch.
   */
  static covered(arcs: { a0: number; sweep: number }[]): { a0: number; sweep: number } | undefined {
    const turn = 2 * Math.PI;
    if (arcs.length === 0 || arcs.some((arc) => arc.sweep >= turn - WHOLE_TURN)) {
      return undefined;
    }
    const sorted = arcs.map((arc) => ({ a0: ((arc.a0 % turn) + turn) % turn, sweep: arc.sweep })).sort((a, b) => a.a0 - b.a0);
    const merged: { a0: number; sweep: number }[] = [];
    for (const arc of sorted) {
      const last = merged[merged.length - 1];
      if (last && arc.a0 <= last.a0 + last.sweep + WHOLE_TURN) {
        last.sweep = Math.max(last.sweep, arc.a0 + arc.sweep - last.a0);
      } else {
        merged.push({ ...arc });
      }
    }
    // The last stretch may run on through the turn's end into the first.
    if (merged.length > 1) {
      const [first, last] = [merged[0], merged[merged.length - 1]];
      if (last.a0 + last.sweep >= first.a0 + turn - WHOLE_TURN) {
        last.sweep = Math.max(last.sweep, first.a0 + turn + first.sweep - last.a0);
        merged.shift();
      }
    }
    if (merged.some((arc) => arc.sweep >= turn - WHOLE_TURN)) {
      return undefined;
    }
    return merged.reduce((longest, arc) => (arc.sweep > longest.sweep ? arc : longest));
  }

  /** Whether the view draws the shape, with its unit current: see {@link shown}. */
  static isShown(placed: PlacedView, shape: Face | Edge, outlineOnly = false): boolean {
    return DimensionAnchors.shown(placed, shape, mmTol(SAME_PLACE_MM), outlineOnly);
  }

  /**
   * The frame the model point `point` is seen in: the view's own, or — in a
   * view made of several side by side (an unfolded section) — that of the
   * piece the point lies in, the nearest one for a point in none.
   */
  static frameAt(placed: PlacedView, point: { x: number; y: number; z: number }): ViewFrame {
    if (!placed.pieces?.length) {
      return placed.frame;
    }
    let best = placed.pieces[0];
    let off = Infinity;
    for (const piece of placed.pieces) {
      const s = (point.x - piece.origin[0]) * piece.along[0] + (point.y - piece.origin[1]) * piece.along[1] + (point.z - piece.origin[2]) * piece.along[2];
      const out = Math.max(piece.from === null ? 0 : piece.from - s, piece.to === null ? 0 : s - piece.to, 0);
      if (out < off) {
        [best, off] = [piece, out];
      }
    }
    return best.frame;
  }

  /** A direction of the model as `frame` draws it. */
  static direction(frame: ViewFrame, direction: { x: number; y: number; z: number }): Vec2 {
    const { x, y } = frame;
    return { x: direction.x * x[0] + direction.y * x[1] + direction.z * x[2], y: direction.x * y[0] + direction.y * y[1] + direction.z * y[2] };
  }

  /** A model point where the view draws it, at model size. */
  static seen(placed: PlacedView, point: { x: number; y: number; z: number }): Vec2 {
    const { origin, x, y } = DimensionAnchors.frameAt(placed, point);
    const d = [point.x - origin[0], point.y - origin[1], point.z - origin[2]];
    return { x: d[0] * x[0] + d[1] * x[1] + d[2] * x[2], y: d[0] * y[0] + d[1] * y[1] + d[2] * y[2] };
  }

  /** Points of an edge or of a face's border that tell what it is in a view: the ends of a straight edge, more along a curved one. */
  static probes(shape: Face | Edge): Point[] {
    if (shape instanceof Face) {
      return shape.getEdges().flatMap((edge) => DimensionAnchors.probes(edge));
    }
    const ends = [shape.getFirstPoint(), shape.getLastPoint()];
    if (EdgeQuery.isLineEdge(shape)) {
      return ends;
    }
    const { first, last } = EdgeQuery.getEdgeCurveParams(shape);
    return [...ends, ...EDGE_PROBES.map((t) => EdgeQuery.sampleEdgeCurvePoint(shape, first + (last - first) * t))];
  }

  /** Two of the points as far apart as any: the one farthest from the first, and the one farthest from that. */
  private static farthest(points: Vec2[]): [Vec2, Vec2] {
    const from = (origin: Vec2) => points.reduce((far, p) =>
      (Math.hypot(p.x - origin.x, p.y - origin.y) > Math.hypot(far.x - origin.x, far.y - origin.y) ? p : far), origin);
    const a = from(points[0]);
    return [a, from(a)];
  }

  /**
   * The two outline lines of a cylindrical face seen from the side, along
   * the stretch of its axis the face covers; null for any other face, and
   * for a cylinder seen at a slant.
   */
  static silhouettes(face: Face, placed: PlacedView, border: Vec2[]): Extract<DimensionAnchor, { kind: 'silhouettes' }> | null {
    const radius = FaceQuery.cylinderRadiusRaw(face.getShape());
    const axis = FaceOps.axialSurfaceAxis(face);
    if (radius === null || !axis) {
      return null;
    }
    const frame = DimensionAnchors.frameAt(placed, axis.origin);
    const [nx, ny, nz] = frame.normal;
    const direction = axis.direction.normalize();
    if (Math.abs(direction.x * nx + direction.y * ny + direction.z * nz) > SIDE_ON) {
      return null;
    }
    const origin = DimensionAnchors.seen(placed, axis.origin);
    const along = DimensionAnchors.direction(frame, direction);
    const reach = border.map((p) => (p.x - origin.x) * along.x + (p.y - origin.y) * along.y);
    const [low, high] = [Math.min(...reach), Math.max(...reach)];
    const line = (side: 1 | -1): [Vec2, Vec2] => {
      const off = { x: -along.y * radius * side, y: along.x * radius * side };
      return [
        { x: origin.x + along.x * low + off.x, y: origin.y + along.y * low + off.y },
        { x: origin.x + along.x * high + off.x, y: origin.y + along.y * high + off.y },
      ];
    };
    return { kind: 'silhouettes', lines: [line(1), line(-1)], diameter: 2 * radius };
  }

  /**
   * Throws unless the view shows one of the shapes; names the reference.
   * One is enough: together they are one point or one line of the view, and
   * a line drawn there is what the dimension is hung from — the edge at the
   * back of a face seen edge-on is behind the one at its front.
   */
  private static requireShown(reference: ViewReference, placed: PlacedView, shapes: (Face | Edge)[], tolerance: number, outlineOnly = false): void {
    if (!shapes.some((shape) => DimensionAnchors.shown(placed, shape, tolerance, outlineOnly))) {
      throw new DanglingReference(
        `${reference.describe()} is not visible in this view.`,
        placed.drawing.regions
          // A section: what is before the cutting line is gone, and a detail of one shows only what is inside its circle.
          ? "The cut took it away, or the view does not draw it: dimension it in a view that shows it."
          : placed.hiddenLines ? "The view does not draw it: dimension it in a view that does." : "It is behind the model and the view draws no hidden lines: dimension it in another view, or turn .hiddenLines() on.",
      );
    }
  }

  /**
   * Whether the view draws the shape: a curve of it names the edge or the
   * face as what it came from. A face is also there when one of its edges
   * is — a flat face seen from the front is the source of no curve — and
   * an edge seen end-on, which no curve is a stretch of, when a curve the
   * view draws runs through its point. `outlineOnly` counts a face by its
   * own outline alone.
   */
  private static shown(placed: PlacedView, shape: Face | Edge, tolerance: number, outlineOnly = false): boolean {
    const listed = (candidate: Face | Edge): boolean => {
      const type = candidate instanceof Face ? 'face' : 'edge';
      return placed.solids.some((solid, body) => {
        const index = solid.getIndexedShapes(type).findIndex((indexed) => indexed.isSame(candidate));
        return index !== -1 && DimensionAnchors.drawnSources(placed).has(`${body}:${type}:${index}`);
      });
    };
    if (listed(shape)) {
      return true;
    }
    if (outlineOnly) {
      return false;
    }
    if (shape instanceof Face) {
      return shape.getEdges().some(listed);
    }
    const [start, end] = [DimensionAnchors.seen(placed, shape.getFirstPoint()), DimensionAnchors.seen(placed, shape.getLastPoint())];
    if (!EdgeQuery.isLineEdge(shape) || Math.hypot(end.x - start.x, end.y - start.y) > tolerance) {
      return false;
    }
    return DimensionAnchors.drawnCurves(placed).some((curve) => DimensionAnchors.runsThrough(curve, start, tolerance));
  }

  private static readonly sources = new WeakMap<PlacedView, Set<string>>();

  /** Every edge and face a curve the view draws came from, as `body:type:index`. */
  private static drawnSources(placed: PlacedView): Set<string> {
    let known = DimensionAnchors.sources.get(placed);
    if (!known) {
      known = new Set<string>();
      for (const entity of DimensionAnchors.drawnEntities(placed)) {
        for (const source of entity.sources ?? []) {
          known.add(`${source.body}:${source.sub.type}:${source.sub.index}`);
        }
      }
      DimensionAnchors.sources.set(placed, known);
    }
    return known;
  }

  /** The curves of the projection the view draws: all but the smooth joins of a view that leaves them out. */
  private static drawnEntities(placed: PlacedView) {
    const { drawing } = placed;
    return drawing.entities.filter((entity) => SheetStyles.viewLine(entity.layer, DrawingLayers.styleOf(drawing, entity.layer), placed.tangentEdges) !== null);
  }

  private static drawnCurves(placed: PlacedView): Curve2D[] {
    return DimensionAnchors.drawnEntities(placed).map((entity) => entity.curve);
  }

  /** Whether `curve` passes through `point`: exactly for a line, along a fine polyline for any other curve. */
  private static runsThrough(curve: Curve2D, point: Vec2, tolerance: number): boolean {
    const near = (a: Vec2, b: Vec2, slack: number): boolean => {
      const [dx, dy] = [b.x - a.x, b.y - a.y];
      const square = dx * dx + dy * dy;
      const t = square === 0 ? 0 : Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / square));
      return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy)) <= slack;
    };
    if (curve.kind === 'line') {
      return near(curve.a, curve.b, tolerance * 10);
    }
    const bounds = Curves.bounds(curve);
    const size = Math.hypot(bounds.max.x - bounds.min.x, bounds.max.y - bounds.min.y);
    const samples = Curves.sample(curve, CURVE_SAMPLES);
    // A polyline strays from its curve by the sagitta of one step: under four sizes over the square of the steps.
    const slack = Math.max(tolerance * 10, (4 * size) / (CURVE_SAMPLES * CURVE_SAMPLES));
    return samples.some((sample, index) => index > 0 && near(samples[index - 1], sample, slack));
  }
}
