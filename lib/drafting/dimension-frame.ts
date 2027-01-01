// The frame a dimension's value is placed in, from what was picked: the
// page's half of `.labelAt(u, v)` for a dimension that is not written yet.
//
// A dimension on a sheet states where its value stands in its own frame
// (`dimension-label.ts`): a span, a radial or an angular one, in paper
// millimetres. The engine works that frame out when it builds the
// statement; a page that lets the cursor carry a dimension before it is
// written needs the same frame from the same anchors, so that the place
// under the cursor and the `.labelAt()` it writes are one. This is that
// frame, by the rules the build follows (`lib/features/drawing`: a linear
// dimension's ends and direction, a circle on the paper, the sector of an
// angle), and which of an angle's sectors the cursor is in.
//
// Pure: the anchors a pick resolves to (`dimension-inference.ts`, in the
// view's own coordinates), the view's place on the paper, plain numbers.

import { angleWithinSweep } from './arc-sweep.js';
import type { AngularFrame, RadialFrame, SpanFrame } from './dimension-label.js';
import type { InferenceAnchor, InferencePoint, InferredOrientation } from './dimension-inference.js';
import type { Vec2 } from './vec2.js';
import { ViewMapping, type MapBreak } from './view-mapping.js';

/** Where a view's drawing lies on the paper: its origin, the paper millimetres one unit of it is drawn as, and — for a broken view — the strips it leaves out. */
export type FramePlacement = { at: InferencePoint; factor: number; breaks?: readonly MapBreak[] };

/** The dimension to frame: what the rule made of the anchors (`DimensionInference`), and for an angle which sector. */
export type FramedKind = {
  kind: 'linear' | 'diameter' | 'radius' | 'angle';
  orientation: InferredOrientation | null;
  supplement?: boolean;
};

/** A dimension's frame on the paper, with what its drawing needs beside it. */
export type FramedDimension =
  /** `fromEdge`, `toEdge`: the line behind an end of the span, which its extension line starts on. */
  | { frame: SpanFrame; fromEdge?: [Vec2, Vec2]; toEdge?: [Vec2, Vec2] }
  | { frame: RadialFrame }
  /** `rays`: how much of each ray its line covers, from the corner (`AngularDimensionInput.rays`). */
  | { frame: AngularFrame; rays: [[number, number], [number, number]] };

type Line = { a: InferencePoint; b: InferencePoint };
type Straight = { kind: 'point'; at: InferencePoint } | ({ kind: 'line' } & Line);
type Ray = { angle: number; stretch: [number, number] };

/** Two directions this close to parallel (sine of the angle between them) are parallel. */
const PARALLEL = 1e-9;

export class DimensionFrames {
  /**
   * The frame of the dimension `anchors` make as `dimension` says, for a
   * view placed as `placement` says; null when they make no such dimension
   * (two lines that are not parallel for a length, a span of no length).
   */
  static of(anchors: InferenceAnchor[], dimension: FramedKind, placement: FramePlacement): FramedDimension | null {
    const [first, second] = anchors;
    if (!first) {
      return null;
    }
    // Through the view's breaks, as the build places an anchor: a span across a break is as long as it is drawn.
    const paper = (point: InferencePoint): Vec2 => {
      const at = ViewMapping.toPaper(placement, point);
      return [at.x, at.y];
    };
    if (dimension.kind === 'angle') {
      return second ? DimensionFrames.angular(DimensionFrames.plain(first), DimensionFrames.plain(second), dimension.supplement === true, paper) : null;
    }
    if (!second && first.kind === 'circle') {
      if (dimension.kind === 'linear') {
        return null;
      }
      return { frame: { type: 'radial', center: paper(first.center), radius: first.radius * placement.factor, diameter: dimension.kind === 'diameter' } };
    }
    if (dimension.kind === 'radius') {
      return null;
    }
    const axis: InferencePoint | null = dimension.orientation === 'horizontal' ? { x: 1, y: 0 } : dimension.orientation === 'vertical' ? { x: 0, y: 1 } : null;
    const measure = DimensionFrames.measure(first, second, axis);
    return measure ? DimensionFrames.span(measure, paper) : null;
  }

  /**
   * Which of the sectors two crossing lines make `cursor` is in: false for
   * the one that holds both lines and the one across the corner from it —
   * the same angle — true for the two beside them, which `.supplement()`
   * measures. Null for anchors that are not two lines that cross. All in
   * the view's own coordinates.
   */
  static supplementAt(anchors: InferenceAnchor[], cursor: InferencePoint): boolean | null {
    const [first, second] = anchors;
    if (!first || !second) {
      return null;
    }
    const sector = DimensionFrames.sector(DimensionFrames.plain(first), DimensionFrames.plain(second));
    if (!sector) {
      return null;
    }
    const bearing = Math.atan2(cursor.y - sector.corner.y, cursor.x - sector.corner.x);
    return !angleWithinSweep(sector.from.angle, sector.sweep, bearing, 1e-9) && !angleWithinSweep(sector.from.angle + Math.PI, sector.sweep, bearing, 1e-9);
  }

  // -------------------------------------------------------------------------

  /** Beside a second pick: a circle as its centre, a cylinder seen from the side as its axis. */
  private static plain(anchor: InferenceAnchor): Straight {
    if (anchor.kind === 'circle') {
      return { kind: 'point', at: anchor.center };
    }
    if (anchor.kind === 'silhouettes') {
      const [[a1, b1], [a2, b2]] = anchor.lines;
      return { kind: 'line', a: { x: (a1.x + a2.x) / 2, y: (a1.y + a2.y) / 2 }, b: { x: (b1.x + b2.x) / 2, y: (b1.y + b2.y) / 2 } };
    }
    return anchor.kind === 'line' ? { kind: 'line', a: anchor.a, b: anchor.b } : anchor;
  }

  private static direction(line: Line): InferencePoint {
    const length = Math.hypot(line.b.x - line.a.x, line.b.y - line.a.y);
    return { x: (line.b.x - line.a.x) / length, y: (line.b.y - line.a.y) / length };
  }

  /** What a linear dimension measures: its two ends, the direction between them, and the line behind an end. */
  private static measure(first: InferenceAnchor, second: InferenceAnchor | undefined, axis: InferencePoint | null): { from: InferencePoint; to: InferencePoint; along: InferencePoint; fromEdge?: Line; toEdge?: Line } | null {
    if (!second) {
      if (first.kind === 'silhouettes') {
        const [one, other] = first.lines;
        return DimensionFrames.across({ kind: 'line', a: one[0], b: one[1] }, { kind: 'line', a: other[0], b: other[1] }, axis);
      }
      if (first.kind !== 'line') {
        return null;
      }
      const length = Math.hypot(first.b.x - first.a.x, first.b.y - first.a.y);
      if (!(length > 0)) {
        return null;
      }
      return { from: first.a, to: first.b, along: axis ?? DimensionFrames.direction(first) };
    }
    return DimensionFrames.across(DimensionFrames.plain(first), DimensionFrames.plain(second), axis);
  }

  /** Between two anchors: point to point along `axis` or the line between them; to a line, square to it. */
  private static across(a: Straight, b: Straight, axis: InferencePoint | null): { from: InferencePoint; to: InferencePoint; along: InferencePoint; fromEdge?: Line; toEdge?: Line } | null {
    if (a.kind === 'point' && b.kind === 'point') {
      const length = Math.hypot(b.at.x - a.at.x, b.at.y - a.at.y);
      if (!axis && length === 0) {
        return null;
      }
      return { from: a.at, to: b.at, along: axis ?? { x: (b.at.x - a.at.x) / length, y: (b.at.y - a.at.y) / length } };
    }
    // The line everything is measured square to: the second anchor's when both are lines.
    const base = (b.kind === 'line' ? b : a) as Extract<Straight, { kind: 'line' }>;
    const run = DimensionFrames.direction(base);
    if (a.kind === 'line' && b.kind === 'line') {
      const other = DimensionFrames.direction(a);
      if (Math.abs(other.x * run.y - other.y * run.x) > PARALLEL) {
        return null;
      }
    }
    if (axis && Math.abs(axis.x * run.x + axis.y * run.y) > PARALLEL) {
      return null;
    }
    const along = axis ?? { x: -run.y, y: run.x };
    const foot = (point: InferencePoint, line: Line): InferencePoint => {
      const t = (point.x - line.a.x) * run.x + (point.y - line.a.y) * run.y;
      return { x: line.a.x + run.x * t, y: line.a.y + run.y * t };
    };
    const middle = (line: Line): InferencePoint => ({ x: (line.a.x + line.b.x) / 2, y: (line.a.y + line.b.y) / 2 });
    // One end is a point of the first anchor — itself, or an edge's middle — the other its foot on the second.
    const from = a.kind === 'point' ? a.at : b.kind === 'point' ? foot(b.at, a) : middle(a);
    const to = b.kind === 'point' ? b.at : foot(from, b);
    return {
      from,
      to,
      along,
      ...(a.kind === 'line' ? { fromEdge: { a: a.a, b: a.b } } : {}),
      ...(b.kind === 'line' ? { toEdge: { a: b.a, b: b.b } } : {}),
    };
  }

  /** A measurement on the paper, its direction turned to run to the right, or up. */
  private static span(
    measure: { from: InferencePoint; to: InferencePoint; along: InferencePoint; fromEdge?: Line; toEdge?: Line },
    paper: (point: InferencePoint) => Vec2,
  ): FramedDimension | null {
    const flip = measure.along.x < -PARALLEL || (Math.abs(measure.along.x) <= PARALLEL && measure.along.y < 0);
    const along: Vec2 = flip ? [-measure.along.x, -measure.along.y] : [measure.along.x, measure.along.y];
    const edge = (line: Line | undefined): [Vec2, Vec2] | undefined => (line ? [paper(line.a), paper(line.b)] : undefined);
    let from = { at: paper(measure.from), edge: edge(measure.fromEdge) };
    let to = { at: paper(measure.to), edge: edge(measure.toEdge) };
    const run = (to.at[0] - from.at[0]) * along[0] + (to.at[1] - from.at[1]) * along[1];
    if (run < 0) {
      [from, to] = [to, from];
    }
    const length = Math.abs(run);
    if (!(length > 0)) {
      return null;
    }
    return {
      frame: { type: 'span', from: from.at, to: [from.at[0] + along[0] * length, from.at[1] + along[1] * length], toAnchor: to.at, arrows: 'both' },
      ...(from.edge ? { fromEdge: from.edge } : {}),
      ...(to.edge ? { toEdge: to.edge } : {}),
    };
  }

  /**
   * The sector two crossing lines make that holds both — from the corner
   * towards the middle of each, counter-clockwise from `from` by `sweep`,
   * half a turn at most; null for a point, and for parallel lines.
   */
  private static sector(first: Straight, second: Straight): { corner: InferencePoint; from: Ray; to: Ray; sweep: number } | null {
    if (first.kind !== 'line' || second.kind !== 'line') {
      return null;
    }
    const [d1, d2] = [DimensionFrames.direction(first), DimensionFrames.direction(second)];
    const cross = d1.x * d2.y - d1.y * d2.x;
    if (!(Math.abs(cross) > PARALLEL)) {
      return null;
    }
    const t = ((second.a.x - first.a.x) * d2.y - (second.a.y - first.a.y) * d2.x) / cross;
    const corner = { x: first.a.x + d1.x * t, y: first.a.y + d1.y * t };
    const ray = (line: Line, dir: InferencePoint): Ray => {
      const reach = (point: InferencePoint) => (point.x - corner.x) * dir.x + (point.y - corner.y) * dir.y;
      const [near, far] = [reach(line.a), reach(line.b)].sort((a, b) => a - b);
      return near + far >= 0 ? { angle: Math.atan2(dir.y, dir.x), stretch: [near, far] } : { angle: Math.atan2(-dir.y, -dir.x), stretch: [-far, -near] };
    };
    let [from, to] = [ray(first, d1), ray(second, d2)];
    const turn = 2 * Math.PI;
    let sweep = (((to.angle - from.angle) % turn) + turn) % turn;
    if (sweep > Math.PI) {
      [from, to] = [to, from];
      sweep = turn - sweep;
    }
    return { corner, from, to, sweep };
  }

  private static angular(first: Straight, second: Straight, supplement: boolean, paper: (point: InferencePoint) => Vec2): FramedDimension | null {
    const sector = DimensionFrames.sector(first, second);
    if (!sector) {
      return null;
    }
    let { from, to, sweep } = sector;
    if (supplement) {
      // Beside the sector that holds both: on from its second line to its first carried through the corner.
      const carried: Ray = { angle: from.angle + Math.PI, stretch: [-from.stretch[1], -from.stretch[0]] };
      [from, to] = [to, carried];
      sweep = Math.PI - sweep;
    }
    const corner = paper(sector.corner);
    const origin = paper({ x: 0, y: 0 });
    const factor = paper({ x: 1, y: 0 })[0] - origin[0];
    const scaled = (stretch: [number, number]): [number, number] => [stretch[0] * factor, stretch[1] * factor];
    return { frame: { type: 'angular', at: corner, startAngle: from.angle, sweep }, rays: [scaled(from.stretch), scaled(to.stretch)] };
  }
}
