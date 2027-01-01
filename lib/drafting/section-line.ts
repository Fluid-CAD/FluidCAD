// The rules of a section view's cutting line that the engine, the server's
// edits and the sheet's tools all go by: which way a section is seen for the
// points its statement gives, where the view then sits beside its parent,
// and what one point a reference stands for. Plain numbers in one plane —
// the parent view's, X to the right and Y up. No kernel and no DOM.

import type { InferenceAnchor } from './dimension-inference.js';

export type LinePoint = { x: number; y: number };

/** The model directions a view draws across and up the paper, and the one towards the viewer. */
export type SectionFrame = { x: [number, number, number]; y: [number, number, number]; normal: [number, number, number] };

/** What a statement says of a line through one point. */
export type SectionDirection = 'vertical' | 'horizontal';

/** Below this two points of a cutting line are one: they fix no direction. */
const SAME_POINT = 1e-9;

/** The letters a section or a detail is not named with by itself: each reads as a digit or as another letter. */
const SKIPPED_LETTERS = new Set(['I', 'O', 'Q']);

export class SectionLines {
  /**
   * The next letter no section or detail view of a drawing has: `A`, `B`, …
   * without `I`, `O` and `Q`, then `AA`, `AB`, … — the order the engine
   * hands letters out in. `taken`: the letters the drawing's views have now.
   */
  static nextLetter(taken: Iterable<string>): string {
    const has = new Set(taken);
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').filter((candidate) => !SKIPPED_LETTERS.has(candidate));
    const letter = (index: number): string => {
      const last = letters[index % letters.length];
      return index < letters.length ? last : letter(Math.floor(index / letters.length) - 1) + last;
    };
    for (let index = 0; ; index++) {
      if (!has.has(letter(index))) {
        return letter(index);
      }
    }
  }

  /**
   * The one point a reference stands for where a point is asked for: a
   * point itself, the middle of a line, a circle's centre, the middle of a
   * cylinder seen from the side — as a section's `.through()` and a
   * detail's `.circle()` read it.
   */
  static pointOf(anchor: InferenceAnchor): LinePoint {
    const middle = (points: readonly LinePoint[]): LinePoint => ({
      x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
      y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
    });
    switch (anchor.kind) {
      case 'point':
        return { x: anchor.at.x, y: anchor.at.y };
      case 'line':
        return middle([anchor.a, anchor.b]);
      case 'circle':
        return { x: anchor.center.x, y: anchor.center.y };
      case 'silhouettes':
        return middle(anchor.lines.flat());
    }
  }

  /**
   * The direction a section is seen in, a unit vector of the parent's
   * plane: to the left of the line as it runs from its first point to its
   * last; for a line through one point, from the right when it is upright
   * (the default) and from above when it is level. `flip` turns it round.
   * Null for points that fix no line.
   */
  static sight(points: readonly LinePoint[], direction: SectionDirection | null, flip: boolean): LinePoint | null {
    let sight: LinePoint;
    if (points.length === 0) {
      return null;
    }
    if (points.length === 1) {
      sight = direction === 'horizontal' ? { x: 0, y: -1 } : { x: -1, y: 0 };
    } else {
      const [first, last] = [points[0], points[points.length - 1]];
      const [dx, dy] = [last.x - first.x, last.y - first.y];
      const length = Math.hypot(dx, dy);
      if (!(length > SAME_POINT)) {
        return null;
      }
      sight = { x: -dy / length + 0, y: dx / length + 0 };
    }
    return flip ? { x: -sight.x + 0, y: -sight.y + 0 } : sight;
  }

  /**
   * The stepped line of an offset section through `points` (`.stepped()`):
   * it runs up the paper (the default) or across it, passes through each
   * point in turn and steps sideways halfway between one and the next.
   * `reach` is how far the line is to run at the least along itself — past
   * the parent's outline at both ends — as the two coordinates along its
   * run (see {@link run}); the ends go no nearer than the first and the
   * last point. Null for points that do not follow one another along the
   * line, which is then no stepped line.
   */
  static stepped(points: readonly LinePoint[], direction: SectionDirection | null, reach: { low: number; high: number } | null = null): LinePoint[] | null {
    if (points.length === 0) {
      return null;
    }
    const sight = SectionLines.sight([points[0]], direction, false)!;
    const run = SectionLines.run(direction);
    // Each point by how far along the line it is, and how far to the side.
    const placed = points.map((point) => ({ along: point.x * run.x + point.y * run.y, across: -(point.x * sight.x + point.y * sight.y) }));
    const rising = placed.every((point, index) => index === 0 || point.along > placed[index - 1].along + SAME_POINT);
    const falling = placed.every((point, index) => index === 0 || point.along < placed[index - 1].along - SAME_POINT);
    if (!rising && !falling) {
      return null;
    }
    const ordered = rising ? placed : [...placed].reverse();
    const at = (along: number, across: number): LinePoint => ({ x: run.x * along - sight.x * across + 0, y: run.y * along - sight.y * across + 0 });
    const line: LinePoint[] = [at(Math.min(ordered[0].along, reach?.low ?? Infinity), ordered[0].across)];
    ordered.slice(1).forEach((point, index) => {
      const before = ordered[index];
      if (Math.abs(point.across - before.across) > SAME_POINT) {
        const step = (before.along + point.along) / 2;
        line.push(at(step, before.across), at(step, point.across));
      }
    });
    const last = ordered[ordered.length - 1];
    line.push(at(Math.max(last.along, reach?.high ?? -Infinity), last.across));
    return line;
  }

  /** The way a line through one point, and a stepped line, runs: up the paper unless `direction` says across it, with the sight to its left. */
  static run(direction: SectionDirection | null): LinePoint {
    const sight = direction === 'horizontal' ? { x: 0, y: -1 } : { x: -1, y: 0 };
    return { x: sight.y + 0, y: -sight.x + 0 };
  }

  /**
   * The direction an auxiliary view folded about the edge from `a` to `b`
   * is seen in when nothing says: square to the edge, from outside — the
   * viewer stands on the side of the edge away from `middle`, the middle of
   * the parent's picture, and looks back at it. Null for an edge of no
   * length.
   */
  static outside(a: LinePoint, b: LinePoint, middle: LinePoint | null): LinePoint | null {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (!(length > SAME_POINT)) {
      return null;
    }
    const sight = { x: -(b.y - a.y) / length + 0, y: (b.x - a.x) / length + 0 };
    if (middle && (middle.x - a.x) * sight.x + (middle.y - a.y) * sight.y < -SAME_POINT) {
      return { x: -sight.x + 0, y: -sight.y + 0 };
    }
    return sight;
  }

  /**
   * The side of its parent a section seen along `sight` sits on: where the
   * arrows point on a first angle sheet, behind them on a third angle one.
   */
  static towards(sight: LinePoint, projection: 'first' | 'third'): LinePoint {
    return projection === 'first' ? { ...sight } : { x: -sight.x + 0, y: -sight.y + 0 };
  }

  /**
   * The frame a section is drawn in: the parent's, folded about the cutting
   * line so that the viewer looks along `sight` — the engine's
   * `SectionProjection.frame`, for whoever sizes a section before it is
   * cut. `x` and `y` are the model directions drawn across and up the
   * paper, `normal` the one towards the viewer.
   */
  static frame(parent: SectionFrame, sight: LinePoint): SectionFrame {
    type V = [number, number, number];
    const along: LinePoint = { x: sight.y, y: -sight.x };
    const mix = (a: V, fa: number, b: V, fb: number): V => [fa * a[0] + fb * b[0] + 0, fa * a[1] + fb * b[1] + 0, fa * a[2] + fb * b[2] + 0];
    const line = mix(parent.x, along.x, parent.y, along.y);
    const towards = mix(parent.x, sight.x, parent.y, sight.y);
    return {
      x: mix(line, along.x, parent.normal, sight.x),
      y: mix(line, along.y, parent.normal, sight.y),
      normal: [-towards[0] + 0, -towards[1] + 0, -towards[2] + 0],
    };
  }

  /**
   * Whether a section is to be flipped for its view to sit on the side of
   * its cutting line `cursor` is on: the view goes where the pointer is,
   * and the arrows follow from the sheet's projection.
   */
  static flipToward(points: readonly LinePoint[], direction: SectionDirection | null, projection: 'first' | 'third', cursor: LinePoint): boolean {
    const sight = SectionLines.sight(points, direction, false);
    if (!sight) {
      return false;
    }
    const towards = SectionLines.towards(sight, projection);
    return (cursor.x - points[0].x) * towards.x + (cursor.y - points[0].y) * towards.y < 0;
  }

  /**
   * `at` brought onto the line a section lined up with its parent moves
   * along: through `parentAt`, along `sight`. What the engine makes of a
   * lined up section's `.at()`, so a statement says where the view is.
   */
  static aligned(at: readonly [number, number], parentAt: readonly [number, number], sight: LinePoint): [number, number] {
    const reach = (at[0] - parentAt[0]) * sight.x + (at[1] - parentAt[1]) * sight.y;
    return [parentAt[0] + sight.x * reach + 0, parentAt[1] + sight.y * reach + 0];
  }

  /**
   * `to` as the second point of a line from `from`: level with it or
   * straight above it when the line between the two is within `degrees` of
   * that, so a line drawn by hand comes out square.
   */
  static squared(from: LinePoint, to: LinePoint, degrees = 5): LinePoint {
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    if (dx === 0 && dy === 0) {
      return { ...to };
    }
    const lean = Math.abs((Math.atan2(dy, dx) * 180) / Math.PI);
    if (lean <= degrees || lean >= 180 - degrees) {
      return { x: to.x, y: from.y };
    }
    if (Math.abs(lean - 90) <= degrees) {
      return { x: from.x, y: to.y };
    }
    return { ...to };
  }
}
