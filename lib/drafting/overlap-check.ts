// Whether what is written on a sheet overlaps: the check a placement is
// held to. It reads a sheet as plain shapes — the boxes of its texts, the
// outlines of its views, the strokes of its dimensions and of its hatch —
// and names every place where two of them lie on each other.
//
// - No two texts overlap.
// - No text lies on a view's outline box, but for the views it names as
//   ones it may lie over: a letter at a cutting line or beside a detail's
//   circle is drawn on the parent, and a value along a slanting dimension
//   line may reach into the corner of its own view's box.
// - No stroke of a dimension passes through the box of a view other than
//   its own.
// - No hatch stroke runs through a text.
//
// What the user placed is theirs to overlap: two things both marked
// `pinned` are not held against each other, and a pinned text or stroke is
// not held against a view. A hatch keeps off every text, pinned or not.
//
// Pure numbers, in paper millimetres.

import type { PlaceBox, PlacePoint } from './placement.js';

/** A text as the check reads it: the four corners of its box, in turn. */
export type CheckedText = {
  /** What a problem calls it. */
  name: string;
  corners: PlacePoint[];
  /** The ids of the views it may lie over. */
  over?: readonly string[];
  /** The user placed it. */
  pinned?: boolean;
};

export type CheckedView = { id: string; name: string; box: PlaceBox };

/** A stroke of a dimension: its line, an extension line, a leader. */
export type CheckedStroke = {
  name: string;
  a: PlacePoint;
  b: PlacePoint;
  /** The id of the view the dimension measures. */
  view: string | null;
  pinned?: boolean;
};

export type OverlapInput = {
  texts: readonly CheckedText[];
  views: readonly CheckedView[];
  strokes: readonly CheckedStroke[];
  /** Every line of every hatch, from end to end. */
  hatch: readonly [PlacePoint, PlacePoint][];
};

/** Shapes that touch along an edge do not overlap: each is taken this much smaller, in millimetres. */
const TOUCHING = 1e-6;
/** A hatch line may end this far inside a text's box: the check is of strokes through the text, not of rounding at its margin. */
const HATCH_SLACK = 0.05;

export class OverlapCheck {
  /** Every overlap on the sheet, each as one sentence; empty for a sheet that has none. */
  static problems(input: OverlapInput): string[] {
    const problems: string[] = [];
    const { texts, views, strokes, hatch } = input;

    texts.forEach((text, index) => {
      for (const other of texts.slice(index + 1)) {
        if (!(text.pinned && other.pinned) && OverlapCheck.polygonsOverlap(text.corners, other.corners, TOUCHING)) {
          problems.push(`The texts ${text.name} and ${other.name} overlap.`);
        }
      }
      if (text.pinned) {
        return;
      }
      for (const view of views) {
        if (!(text.over ?? []).includes(view.id) && OverlapCheck.polygonsOverlap(text.corners, OverlapCheck.corners(view.box), TOUCHING)) {
          problems.push(`The text ${text.name} lies on the view ${view.name}.`);
        }
      }
    });

    for (const stroke of strokes) {
      if (stroke.pinned) {
        continue;
      }
      for (const view of views) {
        if (view.id !== stroke.view && OverlapCheck.segmentInside(stroke.a, stroke.b, OverlapCheck.corners(view.box), TOUCHING) !== null) {
          problems.push(`A stroke of ${stroke.name} passes through the view ${view.name}.`);
        }
      }
    }

    for (const text of texts) {
      const crossing = hatch.filter(([a, b]) => OverlapCheck.segmentInside(a, b, text.corners, HATCH_SLACK) !== null).length;
      if (crossing > 0) {
        problems.push(`${crossing} hatch line${crossing === 1 ? '' : 's'} run${crossing === 1 ? 's' : ''} through the text ${text.name}.`);
      }
    }
    return problems;
  }

  static corners(box: PlaceBox): PlacePoint[] {
    return [box.min, { x: box.max.x, y: box.min.y }, box.max, { x: box.min.x, y: box.max.y }];
  }

  /** Whether two convex shapes overlap by more than `slack`: no line along a side of either has them on its two sides. */
  static polygonsOverlap(a: readonly PlacePoint[], b: readonly PlacePoint[], slack = 0): boolean {
    for (const shape of [a, b]) {
      for (let index = 0; index < shape.length; index++) {
        const [p, q] = [shape[index], shape[(index + 1) % shape.length]];
        const length = Math.hypot(q.x - p.x, q.y - p.y);
        if (length < 1e-12) {
          continue;
        }
        // Across this side: where each shape reaches from and to.
        const normal = { x: -(q.y - p.y) / length, y: (q.x - p.x) / length };
        const reach = (points: readonly PlacePoint[]) => {
          const along = points.map((point) => point.x * normal.x + point.y * normal.y);
          return [Math.min(...along), Math.max(...along)];
        };
        const [[a0, a1], [b0, b1]] = [reach(a), reach(b)];
        if (a1 <= b0 + slack || b1 <= a0 + slack) {
          return false;
        }
      }
    }
    return true;
  }

  /**
   * The stretch of the segment `a`–`b` that lies more than `slack` inside
   * a convex shape, as its two parameters along the segment; null when
   * none of it does.
   */
  static segmentInside(a: PlacePoint, b: PlacePoint, shape: readonly PlacePoint[], slack = 0): [number, number] | null {
    let twice = 0;
    shape.forEach((corner, index) => {
      const next = shape[(index + 1) % shape.length];
      twice += corner.x * next.y - next.x * corner.y;
    });
    const turn = twice >= 0 ? 1 : -1;
    let [from, to] = [0, 1];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    for (let index = 0; index < shape.length; index++) {
      const [p, q] = [shape[index], shape[(index + 1) % shape.length]];
      const length = Math.hypot(q.x - p.x, q.y - p.y);
      if (length < 1e-12) {
        continue;
      }
      const [ex, ey] = [(q.x - p.x) / length, (q.y - p.y) / length];
      // How far inside this side: positive inside, less the slack.
      const start = turn * (ex * (a.y - p.y) - ey * (a.x - p.x)) - slack;
      const run = turn * (ex * dy - ey * dx);
      if (Math.abs(run) < 1e-12) {
        if (start <= 0) {
          return null;
        }
        continue;
      }
      const t = -start / run;
      if (run > 0) {
        from = Math.max(from, t);
      } else {
        to = Math.min(to, t);
      }
      if (to - from <= 1e-9) {
        return null;
      }
    }
    return [from, to];
  }
}
