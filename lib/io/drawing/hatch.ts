import type { Curve2D, DrawingRegion, Vec2 } from "./drawing.js";
import { Curves } from "./drawing.js";
import type { SheetHatch } from "./sheet.js";
import { DrawingClip } from "./clip.js";

// The lines of a hatch, and the measure of the area they fill. Pure
// TypeScript, like the writers that draw them: a hatch is stored as its
// area and its pattern (`SheetHatch`), and every format gets the same lines
// from here.

/** How far the straight sides a curved border is followed by may stray from it, in the hatch's own unit (paper millimetres). */
const FLATTEN_TOLERANCE = 0.002;
/** Two crossings of one hatch line this close are one place, in the hatch's own unit. */
const SAME_CROSSING = 1e-6;
/** The fewest and the most sides one curve of a border is followed by. */
const MIN_SIDES = 8;
const MAX_SIDES = 4096;

/** Hatched areas: their borders as polygons, their size, and the lines that fill them. */
export class Hatches {
  /**
   * A loop of curves as the corners of a polygon that follows it within
   * `tolerance`: the curves in turn, each walked the way that carries on
   * from the one before, whichever way it is stored. The last corner is
   * not repeated.
   */
  static polygon(loop: readonly Curve2D[], tolerance = FLATTEN_TOLERANCE): Vec2[] {
    const pieces = loop.map((curve) => Hatches.flatten(curve, tolerance)).filter((points) => points.length > 1);
    const corners: Vec2[] = [];
    const apart = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
    pieces.forEach((points, index) => {
      let walked = points;
      if (index === 0) {
        // The first curve ends where the second starts or ends.
        const next = pieces[1];
        if (next) {
          const [start, end] = [points[0], points[points.length - 1]];
          const toEnd = Math.min(apart(end, next[0]), apart(end, next[next.length - 1]));
          const toStart = Math.min(apart(start, next[0]), apart(start, next[next.length - 1]));
          if (toStart < toEnd) {
            walked = [...points].reverse();
          }
        }
      } else {
        const tail = corners[corners.length - 1];
        if (apart(tail, points[points.length - 1]) < apart(tail, points[0])) {
          walked = [...points].reverse();
        }
      }
      // Each curve starts where the one before ended: that corner is there already.
      corners.push(...(index === 0 ? walked : walked.slice(1)));
    });
    if (corners.length > 1 && apart(corners[0], corners[corners.length - 1]) <= tolerance) {
      corners.pop();
    }
    return corners;
  }

  /** The size of a region: what its outer border encloses, less its holes. Curved borders are followed within `tolerance`. */
  static area(region: Pick<DrawingRegion, 'outer' | 'holes'>, tolerance = FLATTEN_TOLERANCE): number {
    const enclosed = (loop: readonly Curve2D[]) => {
      const corners = Hatches.polygon(loop, tolerance);
      let twice = 0;
      corners.forEach((corner, index) => {
        const next = corners[(index + 1) % corners.length];
        twice += corner.x * next.y - next.x * corner.y;
      });
      return Math.abs(twice) / 2;
    };
    return enclosed(region.outer) - region.holes.reduce((sum, hole) => sum + enclosed(hole), 0);
  }

  /**
   * The lines a hatch is drawn as, each from end to end: parallel, at the
   * pattern's angle and spacing, one of them through the hatch's `origin`,
   * each cut to the area — inside the outer border, outside every hole —
   * and to the hatch's `clip` when it has one. A curved border is
   * followed within a fraction of a line's width, so an end lies on it to
   * the eye at any zoom a sheet is read at.
   */
  static lines(hatch: Pick<SheetHatch, 'outer' | 'holes' | 'pattern' | 'origin' | 'clip' | 'gaps'>): [Vec2, Vec2][] {
    const { angle, spacing } = hatch.pattern;
    if (!Number.isFinite(angle) || !Number.isFinite(spacing) || spacing <= 0) {
      throw new Error(`A hatch is an angle and a positive spacing in millimetres, got ${angle}, ${spacing}`);
    }
    const turn = (angle * Math.PI) / 180;
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    // In the pattern's own frame its lines are level: u runs along them, v across.
    const into = (p: Vec2): Vec2 => ({ x: (p.x - hatch.origin.x) * cos + (p.y - hatch.origin.y) * sin, y: -(p.x - hatch.origin.x) * sin + (p.y - hatch.origin.y) * cos });
    const back = (p: Vec2): Vec2 => ({ x: hatch.origin.x + p.x * cos - p.y * sin, y: hatch.origin.y + p.x * sin + p.y * cos });

    const sides: [Vec2, Vec2][] = [];
    for (const loop of [hatch.outer, ...hatch.holes]) {
      const corners = Hatches.polygon(loop).map(into);
      corners.forEach((corner, index) => sides.push([corner, corners[(index + 1) % corners.length]]));
    }
    if (sides.length === 0) {
      return [];
    }
    const low = Math.min(...sides.map(([a, b]) => Math.min(a.y, b.y)));
    const high = Math.max(...sides.map(([a, b]) => Math.max(a.y, b.y)));
    const lines: [Vec2, Vec2][] = [];
    for (let k = Math.ceil(low / spacing); k * spacing <= high; k++) {
      const v = k * spacing;
      // Where the line crosses the borders: a side counts from its lower end up to, not including, its upper one, so a corner is crossed once.
      const crossings: number[] = [];
      for (const [a, b] of sides) {
        if ((a.y <= v) !== (b.y <= v)) {
          crossings.push(a.x + ((v - a.y) / (b.y - a.y)) * (b.x - a.x));
        }
      }
      crossings.sort((a, b) => a - b);
      // Two crossings at one place are a border touched, not crossed — a hole's rim, a corner: neither starts nor ends a stretch.
      const crossed: number[] = [];
      for (const crossing of crossings) {
        if (crossed.length > 0 && crossing - crossed[crossed.length - 1] <= SAME_CROSSING) {
          crossed.pop();
        } else {
          crossed.push(crossing);
        }
      }
      crossings.length = 0;
      crossings.push(...crossed);
      // Even-odd: inside between the first and the second crossing, outside to the third.
      for (let i = 0; i + 1 < crossings.length; i += 2) {
        const piece = Hatches.within([back({ x: crossings[i], y: v }), back({ x: crossings[i + 1], y: v })], hatch.clip);
        if (piece) {
          lines.push(...Hatches.around(piece, hatch.gaps));
        }
      }
    }
    return lines;
  }

  /**
   * What is left of a segment outside every one of `gaps`, each the
   * corners of a convex shape: the segment itself without any, a stretch
   * on either side of each it crosses. A stretch too short to see is
   * dropped.
   */
  private static around(segment: [Vec2, Vec2], gaps: SheetHatch['gaps']): [Vec2, Vec2][] {
    let pieces: [Vec2, Vec2][] = [segment];
    for (const gap of gaps ?? []) {
      if (gap.length < 3) {
        continue;
      }
      // Counter-clockwise or not: which side of every edge is the inside.
      let twice = 0;
      gap.forEach((corner, index) => {
        const next = gap[(index + 1) % gap.length];
        twice += corner.x * next.y - next.x * corner.y;
      });
      const turn = twice >= 0 ? 1 : -1;
      const next: [Vec2, Vec2][] = [];
      for (const [a, b] of pieces) {
        // The stretch of the segment inside the shape: cut by each of its edges in turn.
        let [from, to] = [0, 1];
        const [dx, dy] = [b.x - a.x, b.y - a.y];
        for (let index = 0; index < gap.length && to > from; index++) {
          const [p, q] = [gap[index], gap[(index + 1) % gap.length]];
          const [ex, ey] = [q.x - p.x, q.y - p.y];
          // Positive on the inside of this edge.
          const start = turn * (ex * (a.y - p.y) - ey * (a.x - p.x));
          const run = turn * (ex * dy - ey * dx);
          if (Math.abs(run) < 1e-12) {
            if (start < 0) {
              to = from;
            }
            continue;
          }
          const t = -start / run;
          if (run > 0) {
            from = Math.max(from, t);
          } else {
            to = Math.min(to, t);
          }
        }
        if (!(to - from > 1e-9)) {
          next.push([a, b]);
          continue;
        }
        const at = (t: number): Vec2 => ({ x: a.x + dx * t, y: a.y + dy * t });
        const length = Math.hypot(dx, dy);
        if (from * length > SAME_CROSSING) {
          next.push([a, at(from)]);
        }
        if ((1 - to) * length > SAME_CROSSING) {
          next.push([at(to), b]);
        }
      }
      pieces = next;
    }
    return pieces;
  }

  /** The stretch of a segment inside what the hatch is kept to — every one of its shapes — or null; the segment itself without one. */
  private static within(segment: [Vec2, Vec2], clips: SheetHatch['clip']): [Vec2, Vec2] | null {
    if (!clips) {
      return segment;
    }
    if (Array.isArray(clips)) {
      let kept: [Vec2, Vec2] | null = segment;
      for (const shape of clips) {
        kept = kept && Hatches.within(kept, shape);
      }
      return kept;
    }
    const clip = clips as Exclude<SheetHatch['clip'], undefined | unknown[]>;
    if (!DrawingClip.isCircle(clip)) {
      return DrawingClip.segment(segment[0], segment[1], clip, 1e-12);
    }
    const [a, b] = segment;
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const [fx, fy] = [a.x - clip.center.x, a.y - clip.center.y];
    const square = dx * dx + dy * dy;
    const half = fx * dx + fy * dy;
    const discriminant = half * half - square * (fx * fx + fy * fy - clip.radius * clip.radius);
    if (square === 0 || discriminant <= 0) {
      return null;
    }
    const root = Math.sqrt(discriminant);
    const from = Math.max(0, (-half - root) / square);
    const to = Math.min(1, (-half + root) / square);
    if (to - from <= 1e-12) {
      return null;
    }
    return [{ x: a.x + dx * from, y: a.y + dy * from }, { x: a.x + dx * to, y: a.y + dy * to }];
  }

  /** Points along a curve, from its start to its end, that follow it within `tolerance`. */
  private static flatten(curve: Curve2D, tolerance: number): Vec2[] {
    const sidesFor = (radius: number, sweep: number) => {
      if (!(radius > tolerance)) {
        return MIN_SIDES;
      }
      // A chord of a circle strays from it by its sagitta: r · (1 − cos(step / 2)).
      const step = 2 * Math.acos(1 - tolerance / radius);
      return Math.min(MAX_SIDES, Math.max(MIN_SIDES, Math.ceil(sweep / step)));
    };
    switch (curve.kind) {
      case 'line':
        return [curve.a, curve.b];
      case 'polyline':
        return curve.closed ? [...curve.points, curve.points[0]] : [...curve.points];
      case 'circle':
        return Curves.sample(curve, sidesFor(curve.radius, 2 * Math.PI));
      case 'arc':
        return Curves.sample(curve, sidesFor(curve.radius, curve.end - curve.start));
      case 'ellipse':
        // An ellipse is a circle on its major axis squeezed one way: a chord strays no farther from it than that circle's does.
        return Curves.sample(curve, sidesFor(Math.hypot(curve.major.x, curve.major.y), curve.end - curve.start));
      case 'bspline': {
        const bounds = Curves.bounds(curve);
        const size = Math.hypot(bounds.max.x - bounds.min.x, bounds.max.y - bounds.min.y);
        // A spline has no one radius: as a whole turn of a circle of its size, and no fewer sides than its poles ask for.
        return Curves.sample(curve, Math.min(MAX_SIDES, Math.max(curve.poles.length * 8, sidesFor(size, 2 * Math.PI))));
      }
    }
  }
}
