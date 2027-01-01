import type { Curve2D, Drawing2D, DrawingEntity, Vec2 } from "./drawing.js";
import { Curves } from "./drawing.js";
import { BSplineCurve2D } from "./bspline.js";

// A drawing cut to a circle or a rectangle: what a detail view shows of its
// parent, what a cropped view keeps, and the two sides of a broken view.
// Pure TypeScript. The curves are cut, not masked, so every format has the
// real geometry: a line stays a line, an arc an arc, an ellipse an ellipse
// and a spline a spline (`BSplineCurve2D.trimmed`), each ending on the
// boundary.

const TWO_PI = 2 * Math.PI;
/** How many steps an ellipse's turn, and each span of a spline, is searched for crossings in. */
const ELLIPSE_STEPS = 720;
const SPLINE_STEPS_PER_POLE = 32;
/** How often a crossing is closed in on: each halves the stretch it is known to lie in. */
const BISECTIONS = 60;

/** A circle of a drawing, in the drawing's own coordinates. */
export type ClipCircle = { center: Vec2; radius: number };

/**
 * A rectangle of a drawing with its sides along the axes, in the drawing's
 * own coordinates. A side may lie at infinity: the half of a drawing left
 * of a line is a rectangle with three such sides.
 */
export type ClipRect = { min: Vec2; max: Vec2 };

/** What a drawing is cut to: a circle or a rectangle. */
export type ClipShape = ClipCircle | ClipRect;

/** Drawings cut to a circle or a rectangle. */
export class DrawingClip {
  static isCircle(shape: ClipShape): shape is ClipCircle {
    return 'radius' in shape;
  }

  /** The box a shape fills. */
  static box(shape: ClipShape): ClipRect {
    if (!DrawingClip.isCircle(shape)) {
      return shape;
    }
    const { center, radius } = shape;
    return { min: { x: center.x - radius, y: center.y - radius }, max: { x: center.x + radius, y: center.y + radius } };
  }

  /** How far `point` is outside `shape`: positive outside, negative inside, zero on its boundary. */
  static outside(shape: ClipShape, point: Vec2): number {
    if (DrawingClip.isCircle(shape)) {
      return Math.hypot(point.x - shape.center.x, point.y - shape.center.y) - shape.radius;
    }
    return Math.max(shape.min.x - point.x, point.x - shape.max.x, shape.min.y - point.y, point.y - shape.max.y);
  }

  /**
   * What of `drawing` lies inside `shape`: as {@link circle}, for a circle
   * or a rectangle. The bounds are the shape's box where the drawing
   * reaches it: a view cut to a rectangle larger than itself is no larger
   * for it.
   */
  static shape(drawing: Drawing2D, shape: ClipShape, tolerance: number): Drawing2D {
    if (DrawingClip.isCircle(shape)) {
      return DrawingClip.circle(drawing, shape, tolerance);
    }
    const entities: DrawingEntity[] = [];
    for (const entity of drawing.entities) {
      for (const curve of DrawingClip.curve(entity.curve, shape, tolerance)) {
        entities.push({ ...entity, curve });
      }
    }
    const whole = drawing.bounds ?? Curves.boundsOf(drawing.entities);
    const bounds = whole ? {
      min: { x: Math.max(whole.min.x, shape.min.x), y: Math.max(whole.min.y, shape.min.y) },
      max: { x: Math.min(whole.max.x, shape.max.x), y: Math.min(whole.max.y, shape.max.y) },
    } : null;
    return { ...drawing, entities, ...(bounds && bounds.min.x <= bounds.max.x && bounds.min.y <= bounds.max.y ? { bounds } : {}) };
  }

  /**
   * `drawing` without the strip between `from` and `to` along `axis`: what
   * lies on either side of it, every entity cut where it crosses one of the
   * two lines, in the order they were (the stretch before the strip first).
   * The regions and the bounds are kept whole.
   */
  static strip(drawing: Drawing2D, axis: 'x' | 'y', from: number, to: number, tolerance: number): Drawing2D {
    const side = (low: number, high: number): ClipRect => axis === 'x'
      ? { min: { x: low, y: -Infinity }, max: { x: high, y: Infinity } }
      : { min: { x: -Infinity, y: low }, max: { x: Infinity, y: high } };
    const sides = [side(-Infinity, from), side(to, Infinity)];
    const entities: DrawingEntity[] = [];
    for (const entity of drawing.entities) {
      for (const shape of sides) {
        for (const curve of DrawingClip.curve(entity.curve, shape, tolerance)) {
          entities.push({ ...entity, curve });
        }
      }
    }
    const bounds = drawing.bounds ?? Curves.boundsOf(drawing.entities);
    return { ...drawing, entities, ...(bounds ? { bounds } : {}) };
  }

  /**
   * What of `drawing` lies inside `circle`: every entity cut where it
   * crosses the circle, on its layer and with its sources, in the order
   * they were. A stretch shorter than `tolerance` is dropped. The regions
   * are kept whole — whoever hatches them keeps to the circle
   * (`SheetHatch.clip`) — and the bounds are the circle's box: a detail is
   * as large as its boundary, whatever it holds.
   */
  static circle(drawing: Drawing2D, circle: ClipCircle, tolerance: number): Drawing2D {
    const entities: DrawingEntity[] = [];
    for (const entity of drawing.entities) {
      for (const curve of DrawingClip.curve(entity.curve, circle, tolerance)) {
        entities.push({ ...entity, curve });
      }
    }
    const { center, radius } = circle;
    return {
      ...drawing,
      entities,
      bounds: { min: { x: center.x - radius, y: center.y - radius }, max: { x: center.x + radius, y: center.y + radius } },
    };
  }

  /** The stretches of one curve inside the shape. */
  static curve(curve: Curve2D, circle: ClipShape, tolerance: number): Curve2D[] {
    switch (curve.kind) {
      case 'line': {
        const piece = DrawingClip.segment(curve.a, curve.b, circle, tolerance);
        return piece ? [{ kind: 'line', a: piece[0], b: piece[1] }] : [];
      }
      case 'circle':
      case 'arc': {
        if (DrawingClip.isCircle(circle)) {
          return DrawingClip.round(curve, circle, tolerance);
        }
        const box = Curves.bounds(curve);
        if (DrawingClip.outside(circle, box.min) <= 0 && DrawingClip.outside(circle, box.max) <= 0) {
          return [curve];
        }
        const [start, end] = curve.kind === 'circle' ? [0, TWO_PI] : [curve.start, curve.end];
        const at = (t: number) => Curves.circlePoint(curve.center, curve.radius, t);
        const steps = Math.max(8, Math.ceil((ELLIPSE_STEPS * (end - start)) / TWO_PI));
        const pieces = DrawingClip.stretches(at, start, end, steps, circle, tolerance);
        // A whole circle has no ends: the stretch over its seam is one.
        const last = pieces[pieces.length - 1];
        if (pieces.length > 1 && curve.kind === 'circle' && pieces[0][0] === start && last[1] === end) {
          pieces.pop();
          pieces[0] = [last[0] - TWO_PI, pieces[0][1]];
        }
        return pieces.map(([from, to]) => {
          const a0 = Curves.normalizeAngle(from);
          return { kind: 'arc', center: curve.center, radius: curve.radius, start: a0, end: a0 + (to - from) };
        });
      }
      case 'ellipse': {
        const at = (t: number) => Curves.ellipsePoint(curve, t);
        const steps = Math.max(8, Math.ceil((ELLIPSE_STEPS * (curve.end - curve.start)) / TWO_PI));
        const pieces = DrawingClip.stretches(at, curve.start, curve.end, steps, circle, tolerance);
        // A whole ellipse has no ends: the stretch over its seam is one.
        const last = pieces[pieces.length - 1];
        if (pieces.length > 1 && curve.end - curve.start >= TWO_PI - 1e-12 && pieces[0][0] === curve.start && last[1] === curve.end) {
          pieces.pop();
          pieces[0] = [last[0] - TWO_PI, pieces[0][1]];
        }
        return pieces.map(([from, to]) => {
          // An ellipse starts within its first turn.
          const start = Curves.normalizeAngle(from);
          return { kind: 'ellipse', center: curve.center, major: curve.major, ratio: curve.ratio, start, end: start + (to - from) };
        });
      }
      case 'bspline': {
        const [t0, t1] = BSplineCurve2D.domain(curve);
        const at = (t: number) => BSplineCurve2D.evaluate(curve, t);
        const pieces = DrawingClip.stretches(at, t0, t1, curve.poles.length * SPLINE_STEPS_PER_POLE, circle, tolerance);
        return pieces.map(([from, to]) => (from === t0 && to === t1 ? curve : BSplineCurve2D.trimmed(curve, from, to)));
      }
      case 'polyline': {
        const points = curve.closed ? [...curve.points, curve.points[0]] : curve.points;
        const runs: Vec2[][] = [];
        for (let i = 0; i + 1 < points.length; i++) {
          const piece = DrawingClip.segment(points[i], points[i + 1], circle, tolerance);
          if (!piece) {
            continue;
          }
          const run = runs[runs.length - 1];
          const tail = run?.[run.length - 1];
          // A side kept from its start carries the run on; one cut at its start begins another.
          if (tail && Math.hypot(tail.x - piece[0].x, tail.y - piece[0].y) <= tolerance) {
            run.push(piece[1]);
          } else {
            runs.push([piece[0], piece[1]]);
          }
        }
        return runs.map((run) => ({ kind: 'polyline', points: run, closed: false }));
      }
    }
  }

  /** The stretch of the segment from `a` to `b` inside the shape, or null. */
  static segment(a: Vec2, b: Vec2, circle: ClipShape, tolerance: number): [Vec2, Vec2] | null {
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    if (!DrawingClip.isCircle(circle)) {
      // Each side of the rectangle keeps the part of the segment on its inner side.
      let [from, to] = [0, 1];
      for (const [delta, low, high, start] of [[dx, circle.min.x, circle.max.x, a.x], [dy, circle.min.y, circle.max.y, a.y]]) {
        if (delta === 0) {
          if (start < low || start > high) {
            return null;
          }
          continue;
        }
        const [t0, t1] = [(low - start) / delta, (high - start) / delta];
        from = Math.max(from, Math.min(t0, t1));
        to = Math.min(to, Math.max(t0, t1));
      }
      if (!(to > from) || (to - from) * Math.hypot(dx, dy) <= tolerance) {
        return null;
      }
      return [
        from === 0 ? a : { x: a.x + dx * from, y: a.y + dy * from },
        to === 1 ? b : { x: a.x + dx * to, y: a.y + dy * to },
      ];
    }
    const [fx, fy] = [a.x - circle.center.x, a.y - circle.center.y];
    const square = dx * dx + dy * dy;
    const half = fx * dx + fy * dy;
    const discriminant = half * half - square * (fx * fx + fy * fy - circle.radius * circle.radius);
    if (square === 0 || discriminant <= 0) {
      return null;
    }
    const root = Math.sqrt(discriminant);
    const from = Math.max(0, (-half - root) / square);
    const to = Math.min(1, (-half + root) / square);
    if ((to - from) * Math.sqrt(square) <= tolerance) {
      return null;
    }
    return [
      from === 0 ? a : { x: a.x + dx * from, y: a.y + dy * from },
      to === 1 ? b : { x: a.x + dx * to, y: a.y + dy * to },
    ];
  }

  /** A circle or an arc inside the clip circle: two circles cross at two points at most, which the triangle of their centres gives exactly. */
  private static round(curve: Extract<Curve2D, { kind: 'circle' | 'arc' }>, circle: ClipCircle, tolerance: number): Curve2D[] {
    const { center, radius } = curve;
    const apart = Math.hypot(circle.center.x - center.x, circle.center.y - center.y);
    if (apart + radius <= circle.radius) {
      return [curve];
    }
    if (apart >= circle.radius + radius || apart + circle.radius <= radius || apart === 0) {
      return [];
    }
    // Seen from the curve's centre, the clip circle covers the bearings within `half` of the line between the centres.
    const towards = Math.atan2(circle.center.y - center.y, circle.center.x - center.x);
    const half = Math.acos(Math.min(1, Math.max(-1, (apart * apart + radius * radius - circle.radius * circle.radius) / (2 * apart * radius))));
    const inside = Curves.normalizeAngle(towards - half);
    const keep = (start: number, end: number): Curve2D[] => {
      if ((end - start) * radius <= tolerance) {
        return [];
      }
      const from = Curves.normalizeAngle(start);
      return [{ kind: 'arc', center, radius, start: from, end: from + (end - start) }];
    };
    if (curve.kind === 'circle') {
      return keep(inside, inside + 2 * half);
    }
    // The covered bearings, a turn before and a turn after: an arc may reach them on either side of zero.
    return [-1, 0, 1].flatMap((turn) => keep(Math.max(curve.start, inside + turn * TWO_PI), Math.min(curve.end, inside + turn * TWO_PI + 2 * half)));
  }

  /**
   * The stretches of a curve given by its points that lie inside the
   * circle, as parameter ranges: the curve is walked in `steps` steps, each
   * change of side is closed in on, and a stretch counts by its middle.
   * A curve that only touches the circle between two steps is not cut there.
   */
  private static stretches(at: (t: number) => Vec2, from: number, to: number, steps: number, circle: ClipShape, tolerance: number): [number, number][] {
    const outside = (t: number) => DrawingClip.outside(circle, at(t));
    const cuts: number[] = [from];
    let before = outside(from);
    for (let i = 1; i <= steps; i++) {
      const t = i === steps ? to : from + ((to - from) * i) / steps;
      const now = outside(t);
      if ((before > 0) !== (now > 0)) {
        let [low, high] = [from + ((to - from) * (i - 1)) / steps, t];
        const lowOutside = before > 0;
        for (let round = 0; round < BISECTIONS; round++) {
          const middle = (low + high) / 2;
          if ((outside(middle) > 0) === lowOutside) {
            low = middle;
          } else {
            high = middle;
          }
        }
        cuts.push((low + high) / 2);
      }
      before = now;
    }
    cuts.push(to);
    const kept: [number, number][] = [];
    for (let i = 0; i + 1 < cuts.length; i++) {
      const [a, b] = [cuts[i], cuts[i + 1]];
      const [start, end] = [at(a), at(b)];
      const middle = at((a + b) / 2);
      const long = Math.hypot(end.x - start.x, end.y - start.y) > tolerance || Math.hypot(middle.x - start.x, middle.y - start.y) > tolerance;
      if (b > a && long && outside((a + b) / 2) <= 0) {
        kept.push([a, b]);
      }
    }
    return kept;
  }
}
