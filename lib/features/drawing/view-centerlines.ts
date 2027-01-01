import type { Face } from "../../common/face.js";
import type { Edge } from "../../common/edge.js";
import { EdgeQuery } from "../../oc/edge-query.js";
import { FaceOps } from "../../oc/face-ops.js";
import { FaceQuery } from "../../oc/face-query.js";
import { CENTERLINE_LAYER, Curves, Sheets } from "../../io/drawing/index.js";
import type { DimensionStyle, SheetEntity, Vec2 } from "../../io/drawing/index.js";
import { mmTol } from "../../units/tolerance.js";
import { withUnit } from "../../units/registry.js";
import { DimensionAnchors } from "./dimension-anchors.js";
import type { PlacedCenterMark } from "./sheet.js";
import type { PlacedView } from "./view.js";

/** Below this (cosine of the angle) a cylinder's axis lies in the view's plane: the cylinder is seen from the side. */
const SIDE_ON = 1e-6;
/** How far two numbers of the model may part and still be the same place; unit: mm. */
const SAME_PLACE_MM = 1e-6;
/** A circle covered to within this (radians) is whole. */
const WHOLE_TURN = 1e-6;
/** How many steps a circle is looked for in, in a view that may show only part of it. */
const WHOLE_STEPS = 72;

/** The centerlines and center marks of one view, in paper millimetres: what is drawn, and where each is. */
export type ViewCenterlineSet = {
  entities: SheetEntity[];
  marks: PlacedCenterMark[];
  /** Each centerline from end to end, its run past the part included. */
  lines: [Vec2, Vec2][];
};

/**
 * The centerlines and center marks a view draws by itself: one for every
 * whole cylinder of its model — a hole, a bore, a boss, a shaft — that it
 * shows.
 *
 * - A cylinder seen along its axis gets a **center mark**: a small cross at
 *   its centre and four arms running past its circle. Cylinders on one axis
 *   (a counterbore over its hole) share one mark, out to the largest.
 * - A cylinder seen from the side gets a **centerline** along its axis, a
 *   narrow chain line running past both its ends. Cylinders on one axis
 *   share one line over all of them.
 *
 * A cylinder that is only part of a turn — a fillet, a rounded end — gets
 * neither, unless its faces make the whole turn together; one seen at a
 * slant gets neither; one the view does not draw (behind the model, with
 * hidden lines off) gets neither. A statement draws what this leaves out
 * (`centerline()`, `centerMark()`).
 */
export class ViewCenterlines {
  /**
   * `keep`, when given, says of a cylinder seen along its axis whether its
   * mark is wanted, by where its centre is in the view's drawing: a cropped
   * or a broken view leaves out the ones whose middle it does not show.
   */
  static of(placed: PlacedView, style: DimensionStyle, source: string, keep?: (center: Vec2) => boolean): ViewCenterlineSet {
    return withUnit(placed.drawing.unit, () => {
      const tolerance = mmTol(SAME_PLACE_MM);
      const near = (a: number, b: number) => Math.abs(a - b) <= tolerance;

      /** Cylinders seen along their axis, by where that axis is seen: the radii there, and how much of a turn each has. */
      const ends: { center: Vec2; radii: { radius: number; sweep: number; shown: boolean }[] }[] = [];
      /** Cylinders seen from the side, by the line their axis is seen as. */
      const sides: { origin: Vec2; along: Vec2; low: number; high: number; radii: { radius: number; sweep: number; shown: boolean; low: number; high: number }[] }[] = [];

      for (const solid of placed.solids) {
        for (const face of solid.getSubShapes('face') as Face[]) {
          const radius = FaceQuery.cylinderRadiusRaw(face.getShape());
          const axis = radius === null ? null : FaceOps.axialSurfaceAxis(face);
          if (radius === null || !axis) {
            continue;
          }
          const direction = axis.direction.normalize();
          // The frame this cylinder is seen in: the view's, or that of the piece of an unfolded section it lies in.
          const frame = DimensionAnchors.frameAt(placed, axis.origin);
          const [nx, ny, nz] = frame.normal;
          const towards = Math.abs(direction.x * nx + direction.y * ny + direction.z * nz);
          const sweep = ViewCenterlines.sweepOf(face);
          if (towards >= 1 - 1e-9) {
            const center = DimensionAnchors.seen(placed, axis.origin);
            let group = ends.find((candidate) => near(candidate.center.x, center.x) && near(candidate.center.y, center.y));
            if (!group) {
              group = { center, radii: [] };
              ends.push(group);
            }
            const entry = group.radii.find((candidate) => near(candidate.radius, radius));
            const shown = DimensionAnchors.isShown(placed, face);
            if (entry) {
              entry.sweep += sweep;
              entry.shown ||= shown;
            } else {
              group.radii.push({ radius, sweep, shown });
            }
          } else if (towards <= SIDE_ON) {
            const origin = DimensionAnchors.seen(placed, axis.origin);
            let along: Vec2 = DimensionAnchors.direction(frame, direction);
            // One sign for a direction and its reverse, so two cylinders on one axis are found on one line.
            if (along.x < -1e-12 || (Math.abs(along.x) <= 1e-12 && along.y < 0)) {
              along = { x: -along.x, y: -along.y };
            }
            const reach = DimensionAnchors.probes(face).map((point) => {
              const seen = DimensionAnchors.seen(placed, point);
              return (seen.x - origin.x) * along.x + (seen.y - origin.y) * along.y;
            });
            let group = sides.find((candidate) => Math.abs(candidate.along.x * along.y - candidate.along.y * along.x) <= 1e-9
              && near((origin.x - candidate.origin.x) * candidate.along.y - (origin.y - candidate.origin.y) * candidate.along.x, 0));
            if (!group) {
              group = { origin, along, low: Infinity, high: -Infinity, radii: [] };
              sides.push(group);
            }
            // Along the group's own line, from its own origin.
            const shift = (origin.x - group.origin.x) * group.along.x + (origin.y - group.origin.y) * group.along.y;
            const [low, high] = [Math.min(...reach) + shift, Math.max(...reach) + shift];
            const entry = group.radii.find((candidate) => near(candidate.radius, radius) && candidate.low <= high + tolerance && low <= candidate.high + tolerance);
            // By its own outline: its rims lie under the lines of the faces it ends on, which are drawn whether it is or not.
            const shown = DimensionAnchors.isShown(placed, face, true);
            if (entry) {
              entry.sweep += sweep;
              entry.shown ||= shown;
              entry.low = Math.min(entry.low, low);
              entry.high = Math.max(entry.high, high);
            } else {
              group.radii.push({ radius, sweep, shown, low, high });
            }
          }
        }
      }

      const set: ViewCenterlineSet = { entities: [], marks: [], lines: [] };
      const factor = Sheets.factor(placed);
      const whole = (entry: { sweep: number; shown: boolean }) => entry.shown && entry.sweep >= 2 * Math.PI - WHOLE_TURN;
      for (const group of ends) {
        // In a view that shows a cut or a part of the model, a whole cylinder may be drawn in part: its circle has to be there whole.
        const partial = placed.drawing.regions !== undefined || placed.crop !== undefined || (placed.breaks?.length ?? 0) > 0;
        const radii = group.radii.filter(whole).map((entry) => entry.radius)
          .filter((radius) => !partial || ViewCenterlines.drawnWhole(placed, group.center, radius, tolerance));
        if (radii.length > 0 && (!keep || keep(group.center))) {
          ViewCenterlines.mark(set, Sheets.toPaper(placed, group.center), Math.max(...radii) * factor, style, source);
        }
      }
      for (const group of sides) {
        const spans = group.radii.filter(whole);
        if (spans.length === 0) {
          continue;
        }
        const at = (reach: number): Vec2 => Sheets.toPaper(placed, { x: group.origin.x + group.along.x * reach, y: group.origin.y + group.along.y * reach });
        ViewCenterlines.line(set, at(Math.min(...spans.map((span) => span.low))), at(Math.max(...spans.map((span) => span.high))), style, source);
      }
      return set;
    });
  }

  /**
   * A center mark at `at` for a circle of `radius`, both on the paper: the
   * cross, and an arm each way from a blank after the cross to past the
   * circle. A circle no larger than the cross and its blanks has the cross
   * alone, grown to run past it.
   */
  static mark(set: ViewCenterlineSet, at: Vec2, radius: number, style: DimensionStyle, source: string): void {
    const size = style.centerMarkSize;
    const blank = size / 2;
    const reach = radius + style.centerlineOvershoot;
    const stroke = (a: Vec2, b: Vec2): SheetEntity => ({ kind: 'curve', layer: CENTERLINE_LAYER, width: 'narrow', curve: { kind: 'line', a, b }, source });
    const armed = reach > size + 2 * blank;
    const half = armed ? size : Math.max(size, reach);
    set.entities.push(
      stroke({ x: at.x - half, y: at.y }, { x: at.x + half, y: at.y }),
      stroke({ x: at.x, y: at.y - half }, { x: at.x, y: at.y + half }),
    );
    if (armed) {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        set.entities.push(stroke({ x: at.x + dx * (size + blank), y: at.y + dy * (size + blank) }, { x: at.x + dx * reach, y: at.y + dy * reach }));
      }
    }
    set.marks.push({ at, reach: Math.max(half, reach) });
  }

  /** A centerline over the stretch from `a` to `b` on the paper: a narrow chain line running past both. */
  static line(set: ViewCenterlineSet, a: Vec2, b: Vec2, style: DimensionStyle, source: string): void {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 1e-9) {
      return;
    }
    const by = { x: ((b.x - a.x) / length) * style.centerlineOvershoot, y: ((b.y - a.y) / length) * style.centerlineOvershoot };
    const from = { x: a.x - by.x, y: a.y - by.y };
    const to = { x: b.x + by.x, y: b.y + by.y };
    set.entities.push({ kind: 'curve', layer: CENTERLINE_LAYER, width: 'narrow', lineType: 'chain', curve: { kind: 'line', a: from, b: to }, source });
    set.lines.push([from, to]);
  }

  /**
   * Whether the view's drawing has the whole circle of `radius` about
   * `center`: the curves that run along it — circles, arcs, or whatever a
   * rim that is no plain circle is drawn as — cover the turn together.
   */
  private static drawnWhole(placed: PlacedView, center: Vec2, radius: number, tolerance: number): boolean {
    const slack = Math.max(tolerance * 10, radius * 1e-3);
    const covered = new Array<boolean>(WHOLE_STEPS).fill(false);
    for (const { curve } of placed.drawing.entities) {
      if (curve.kind === 'line') {
        continue;
      }
      const box = Curves.bounds(curve);
      // Roughly first: a spline's box is that of its poles, which lie outside the curve.
      const reach = radius * 2;
      if (box.min.x < center.x - reach || box.max.x > center.x + reach || box.min.y < center.y - reach || box.max.y > center.y + reach) {
        continue;
      }
      if (curve.kind === 'circle' && Math.abs(curve.radius - radius) <= slack && Math.hypot(curve.center.x - center.x, curve.center.y - center.y) <= slack) {
        return true;
      }
      for (const point of Curves.sample(curve, WHOLE_STEPS * 4)) {
        const [dx, dy] = [point.x - center.x, point.y - center.y];
        if (Math.abs(Math.hypot(dx, dy) - radius) <= slack) {
          const turn = (Math.atan2(dy, dx) + 2 * Math.PI) % (2 * Math.PI);
          covered[Math.min(WHOLE_STEPS - 1, Math.floor((turn / (2 * Math.PI)) * WHOLE_STEPS))] = true;
        }
      }
    }
    return covered.every(Boolean);
  }

  /** How much of a turn about its axis a cylindrical face covers, by its widest circular rim; a whole turn for a rim that closes. */
  private static sweepOf(face: Face): number {
    return Math.max(0, ...face.getEdges().map((edge) => ViewCenterlines.turnOf(edge)));
  }

  /** How much of a turn a circular edge covers; none for any other edge. */
  private static turnOf(edge: Edge): number {
    if (EdgeQuery.getEdgeCurveType(edge) !== 'circle') {
      return 0;
    }
    if (EdgeQuery.isEdgeClosedCurve(edge)) {
      return 2 * Math.PI;
    }
    // A circle's parameter is its angle.
    const { first, last } = EdgeQuery.getEdgeCurveParams(edge);
    return Math.abs(last - first);
  }
}
