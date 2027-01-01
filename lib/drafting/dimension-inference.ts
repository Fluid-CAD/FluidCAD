// Which dimension a pick or two make: the rule behind a drawing's one
// dimension tool.
//
// The tool is handed what was picked as it is seen in its view — a point, a
// straight line, a circle or an arc, a cylinder's two outline lines — and
// where the cursor is, and answers the dimension it would write:
//
//   * one circle                → its diameter; its radius for an arc under
//                                 half a turn
//   * one cylinder from the side → its diameter, across the outline
//   * one straight line         → its length
//   * two parallel lines        → the distance between them
//   * the two outline lines of  → its diameter: the two lines a cylinder
//     one cylinder                shows from the side, or that a cut along
//                                 its axis leaves of it, are one cylinder
//   * two lines that cross      → the angle between them: of the sector
//                                 that holds both, or of the one beside it
//                                 when that is the one asked for
//   * a point and a line        → the distance, square to the line
//   * two points                → the distance between them: across the
//                                 paper with the cursor above or below the
//                                 two, up it with the cursor to their left
//                                 or right, along the line between them
//                                 anywhere else
//
// Beside a second pick a circle stands for its centre and a cylinder seen
// from the side for its axis, as they do in the dimension that is written.
//
// Pure: plain numbers in the view's own coordinates (the model's unit, X to
// the right, Y up), no kernel. The engine answers a pick with its anchors
// (`DrawingPicks`), and a page re-reads the rule from them as the cursor
// moves without asking again.

/** A point of a view, in the view's own coordinates. */
export type InferencePoint = { x: number; y: number };

/** What a pick is in its view. */
export type InferenceAnchor =
  | { kind: 'point'; at: InferencePoint }
  /** `trueLength`: the length of the one straight edge behind it, longer than `a`–`b` when the edge leans out of the view's plane. */
  | { kind: 'line'; a: InferencePoint; b: InferencePoint; trueLength?: number }
  /** `sweep`: how much of the circle is there, radians; absent for a whole one. */
  | { kind: 'circle'; center: InferencePoint; radius: number; sweep?: number }
  | { kind: 'silhouettes'; lines: [[InferencePoint, InferencePoint], [InferencePoint, InferencePoint]]; diameter: number };

export type InferredOrientation = 'horizontal' | 'vertical' | 'aligned';

/** The dimension the anchors make; `kind: null` with the reason when they make none. */
export type InferredDimension =
  /** `value` in the model's unit. */
  | { kind: 'linear'; orientation: InferredOrientation; value: number }
  | { kind: 'diameter' | 'radius'; orientation: null; value: number }
  /** `value` in degrees. */
  | { kind: 'angle'; orientation: null; value: number }
  | { kind: null; reason: string };

/** The kind a caller may ask for instead of leaving it to the rule. */
export type WantedDimension = 'linear' | 'diameter' | 'radius' | 'angle';

/** Two directions this close to parallel (sine of the angle between them) are parallel. */
const PARALLEL = 1e-9;
/** Two points this close, against the distance between the picks, are level or plumb. */
const LEVEL = 1e-9;

type Straight = Extract<InferenceAnchor, { kind: 'point' | 'line' }>;

export class DimensionInference {
  /**
   * The dimension `anchors` — one or two — make with the cursor at
   * `cursor`. `wanted` asks for one kind: the answer is that kind, or the
   * reason the anchors do not make it. `orientation` fixes a linear
   * dimension's, whatever the cursor says. `supplement` asks an angle for
   * the sector beside the one that holds both lines: what is left of a
   * half turn.
   */
  static of(
    anchors: InferenceAnchor[],
    cursor: InferencePoint | null = null,
    wanted: WantedDimension | null = null,
    orientation: InferredOrientation | null = null,
    supplement = false,
  ): InferredDimension {
    const [first, second] = anchors;
    if (!first) {
      return { kind: null, reason: 'Pick an edge, a circle or a point of a view.' };
    }
    if (!second) {
      return DimensionInference.single(first, wanted, orientation);
    }
    const cylinder = DimensionInference.outlinePair(first, second);
    if (cylinder) {
      // Its two outline lines are the cylinder itself: across them is its diameter, not the nothing between its axis and its axis.
      if (wanted === 'angle') {
        return { kind: null, reason: 'The two lines are the outline of one cylinder: they are parallel, and there is no angle between them.' };
      }
      return DimensionInference.single(cylinder, wanted, orientation);
    }
    if (wanted === 'diameter' || wanted === 'radius') {
      return { kind: null, reason: `A ${wanted} is measured of one circle: pick one.` };
    }
    const [a, b] = [DimensionInference.plain(first), DimensionInference.plain(second)];
    if (a.kind === 'line' && b.kind === 'line') {
      const crossing = DimensionInference.crossing(a, b);
      if (wanted === 'angle' || (wanted === null && crossing !== null)) {
        return crossing === null
          ? { kind: null, reason: 'The two lines are parallel in this view: there is no angle between them.' }
          : { kind: 'angle', orientation: null, value: supplement ? 180 - crossing : crossing };
      }
      if (crossing !== null) {
        return { kind: null, reason: 'The two lines are not parallel in this view: a linear dimension measures between parallel lines.' };
      }
      return DimensionInference.linear('aligned', DimensionInference.offLine(a.a, b), orientation, b);
    }
    if (wanted === 'angle') {
      return { kind: null, reason: 'An angle is measured between two straight lines.' };
    }
    if (a.kind === 'point' && b.kind === 'point') {
      const chosen = orientation ?? DimensionInference.orientation(a.at, b.at, cursor);
      const [dx, dy] = [Math.abs(b.at.x - a.at.x), Math.abs(b.at.y - a.at.y)];
      return DimensionInference.linear(chosen, chosen === 'horizontal' ? dx : chosen === 'vertical' ? dy : Math.hypot(dx, dy), null);
    }
    const [point, line] = a.kind === 'point' ? [a, b as Extract<Straight, { kind: 'line' }>] : [b as Extract<Straight, { kind: 'point' }>, a as Extract<Straight, { kind: 'line' }>];
    return DimensionInference.linear('aligned', DimensionInference.offLine(point.at, line), orientation, line);
  }

  /**
   * The orientation of a dimension between two points with the cursor at
   * `cursor`: `'horizontal'` with the cursor above or below the two and
   * between them across the paper, `'vertical'` with it to their left or
   * right and between them up the paper, `'aligned'` anywhere else — over
   * the two, or off a corner of the box they span. Two points level or
   * plumb with one another are measured along the line between them
   * wherever the cursor is.
   */
  static orientation(a: InferencePoint, b: InferencePoint, cursor: InferencePoint | null): InferredOrientation {
    if (!cursor) {
      return 'aligned';
    }
    const [minX, maxX] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
    const [minY, maxY] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
    const reach = Math.hypot(maxX - minX, maxY - minY);
    if (maxX - minX <= reach * LEVEL || maxY - minY <= reach * LEVEL) {
      return 'aligned';
    }
    const across = cursor.x >= minX && cursor.x <= maxX;
    const up = cursor.y >= minY && cursor.y <= maxY;
    if (across && !up) {
      return 'horizontal';
    }
    if (up && !across) {
      return 'vertical';
    }
    return 'aligned';
  }

  /**
   * The cylinder two picks are the two outline lines of, when they are:
   * both read as the same cylinder seen from the side, or one read so and
   * the other a straight line lying along one of its outline lines and no
   * longer than it — the seam a kernel gives a cylinder runs along one.
   * Null for any other pair.
   */
  static outlinePair(first: InferenceAnchor, second: InferenceAnchor): Extract<InferenceAnchor, { kind: 'silhouettes' }> | null {
    const apart = (p: InferencePoint, q: InferencePoint) => Math.hypot(p.x - q.x, p.y - q.y);
    const reach = (anchor: Extract<InferenceAnchor, { kind: 'silhouettes' }>) => Math.max(anchor.diameter, apart(anchor.lines[0][0], anchor.lines[0][1]));
    if (first.kind === 'silhouettes' && second.kind === 'silhouettes') {
      const near = reach(first) * 1e-9;
      const same = (a: [InferencePoint, InferencePoint], b: [InferencePoint, InferencePoint]) =>
        (apart(a[0], b[0]) <= near && apart(a[1], b[1]) <= near) || (apart(a[0], b[1]) <= near && apart(a[1], b[0]) <= near);
      const [[a1, a2], [b1, b2]] = [first.lines, second.lines];
      return Math.abs(first.diameter - second.diameter) <= near && ((same(a1, b1) && same(a2, b2)) || (same(a1, b2) && same(a2, b1))) ? first : null;
    }
    const [cylinder, line] = first.kind === 'silhouettes' ? [first, second] : [second, first];
    if (cylinder.kind !== 'silhouettes' || line.kind !== 'line') {
      return null;
    }
    const near = reach(cylinder) * 1e-9;
    return cylinder.lines.some(([a, b]) => {
      const length = apart(a, b);
      if (!(length > 0)) {
        return false;
      }
      const run = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
      return [line.a, line.b].every((point) => {
        const along = (point.x - a.x) * run.x + (point.y - a.y) * run.y;
        const off = Math.abs((point.x - a.x) * -run.y + (point.y - a.y) * run.x);
        return off <= near && along >= -near && along <= length + near;
      });
    }) ? cylinder : null;
  }

  private static single(anchor: InferenceAnchor, wanted: WantedDimension | null, orientation: InferredOrientation | null): InferredDimension {
    if (wanted === 'angle') {
      return { kind: null, reason: 'An angle is measured between two straight lines: pick a second one.' };
    }
    switch (anchor.kind) {
      case 'circle': {
        if (wanted === 'linear') {
          return { kind: null, reason: 'A circle has a diameter or a radius: pick a second point to measure a distance to its centre.' };
        }
        const arc = anchor.sweep !== undefined && anchor.sweep < Math.PI;
        const kind = wanted ?? (arc ? 'radius' : 'diameter');
        return { kind, orientation: null, value: kind === 'radius' ? anchor.radius : 2 * anchor.radius };
      }
      case 'silhouettes':
        if (wanted === 'radius') {
          return { kind: null, reason: 'A cylinder seen from the side has a diameter: a radius is drawn to a circle or an arc.' };
        }
        return { kind: 'diameter', orientation: null, value: anchor.diameter };
      case 'line': {
        if (wanted === 'diameter' || wanted === 'radius') {
          return { kind: null, reason: `A ${wanted} is measured of a circle, an arc or a cylinder.` };
        }
        const [dx, dy] = [Math.abs(anchor.b.x - anchor.a.x), Math.abs(anchor.b.y - anchor.a.y)];
        if (orientation === 'horizontal' || orientation === 'vertical') {
          return DimensionInference.linear(orientation, orientation === 'horizontal' ? dx : dy, null);
        }
        return DimensionInference.linear('aligned', anchor.trueLength ?? Math.hypot(dx, dy), null);
      }
      case 'point':
        return { kind: null, reason: 'One point measures nothing: pick a second point or an edge.' };
    }
  }

  /**
   * A linear dimension of `value`. One measured to `line` is square to it:
   * a `fixed` orientation is kept when the line stands that way (upright
   * for `'horizontal'`, level for `'vertical'`), and refused when not.
   */
  private static linear(
    orientation: InferredOrientation,
    value: number,
    fixed: InferredOrientation | null,
    line: { a: InferencePoint; b: InferencePoint } | null = null,
  ): InferredDimension {
    if (fixed !== null && fixed !== 'aligned' && line !== null) {
      const run = DimensionInference.direction(line);
      if (Math.abs(fixed === 'horizontal' ? run.x : run.y) > PARALLEL) {
        return { kind: null, reason: `The line is not ${fixed === 'horizontal' ? 'upright' : 'level'} in this view: .${fixed}() measures to a line that is.` };
      }
      orientation = fixed;
    }
    if (!(value > 0)) {
      return { kind: null, reason: 'The two picks are at the same place in this view: there is nothing to measure.' };
    }
    return { kind: 'linear', orientation, value };
  }

  /** Beside a second pick: a circle as its centre, a cylinder seen from the side as its axis. */
  private static plain(anchor: InferenceAnchor): Straight {
    if (anchor.kind === 'circle') {
      return { kind: 'point', at: anchor.center };
    }
    if (anchor.kind === 'silhouettes') {
      const [[a1, b1], [a2, b2]] = anchor.lines;
      return { kind: 'line', a: { x: (a1.x + a2.x) / 2, y: (a1.y + a2.y) / 2 }, b: { x: (b1.x + b2.x) / 2, y: (b1.y + b2.y) / 2 } };
    }
    return anchor;
  }

  private static direction(line: { a: InferencePoint; b: InferencePoint }): InferencePoint {
    const length = Math.hypot(line.b.x - line.a.x, line.b.y - line.a.y);
    return { x: (line.b.x - line.a.x) / length, y: (line.b.y - line.a.y) / length };
  }

  /** How far `point` is from the line through `line`'s ends. */
  private static offLine(point: InferencePoint, line: { a: InferencePoint; b: InferencePoint }): number {
    const run = DimensionInference.direction(line);
    return Math.abs((point.x - line.a.x) * -run.y + (point.y - line.a.y) * run.x);
  }

  /**
   * The angle between two lines, degrees, or null for parallel ones: of
   * the four sectors they make, the one that holds both — from the corner
   * where they cross towards the middle of each.
   */
  private static crossing(first: { a: InferencePoint; b: InferencePoint }, second: { a: InferencePoint; b: InferencePoint }): number | null {
    const [d1, d2] = [DimensionInference.direction(first), DimensionInference.direction(second)];
    const cross = d1.x * d2.y - d1.y * d2.x;
    if (Math.abs(cross) <= PARALLEL) {
      return null;
    }
    const t = ((second.a.x - first.a.x) * d2.y - (second.a.y - first.a.y) * d2.x) / cross;
    const corner = { x: first.a.x + d1.x * t, y: first.a.y + d1.y * t };
    const bearing = (line: { a: InferencePoint; b: InferencePoint }, dir: InferencePoint): number => {
      const reach = (point: InferencePoint) => (point.x - corner.x) * dir.x + (point.y - corner.y) * dir.y;
      return reach(line.a) + reach(line.b) >= 0 ? Math.atan2(dir.y, dir.x) : Math.atan2(-dir.y, -dir.x);
    };
    const turn = 2 * Math.PI;
    const sweep = (((bearing(second, d2) - bearing(first, d1)) % turn) + turn) % turn;
    return ((sweep > Math.PI ? turn - sweep : sweep) * 180) / Math.PI;
  }
}
