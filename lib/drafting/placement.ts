// Where what nobody placed goes on a sheet: the rules by which a dimension
// line picks its side and its row, a label or a letter picks one of the
// places it may stand at, and a view picks its spot — each against what is
// already on the paper.
//
// The paper is described by obstacles: boxes in paper millimetres, each of
// a kind that says what it keeps off.
//
// - `'view'`: the outline of what a view draws. Nothing written about
//   another view comes nearer than the caller's margin; what is written
//   about the view itself stands outside it.
// - `'text'`: a value, a letter, a label, a note. Nothing lies on it.
// - `'line'`: a dimension line, a leader, a cutting line, an arrow, a
//   detail's boundary. Text keeps off it, and so does another dimension
//   line.
// - `'extension'`: an extension line or a centerline. Text keeps off it; a
//   dimension line may cross it or end on it.
//
// Everything here works on boxes, and on the segment or the disc behind a
// box where the box would say too much (a slanting leader, a detail's
// circle), so a pass over a sheet costs its annotations times its
// obstacles and no more. Pure numbers: no kernel, no font.

import { LinearDimensions } from './linear-dimension.js';
import type { LinearDimensionInput, LinearDimensionLayout } from './linear-dimension.js';
import type { Vec2 } from './vec2.js';

export type PlacePoint = { x: number; y: number };
export type PlaceBox = { min: PlacePoint; max: PlacePoint };

export type ObstacleKind = 'view' | 'text' | 'line' | 'extension';

/**
 * A box of the paper that is taken. `owner` is the view whose outline it
 * is, or the view the thing is written about. `segment` and `disc` say what
 * the box is the box of, when that is less than all of it: a line from end
 * to end, a circle with what it encloses.
 */
export type Obstacle = PlaceBox & {
  kind: ObstacleKind;
  owner: unknown;
  segment?: [PlacePoint, PlacePoint];
  disc?: { center: PlacePoint; radius: number };
};

/** The blank kept between something nobody placed and what is already on the sheet, in millimetres of paper. */
export const PLACEMENT_CLEARANCE_MM = 1;
/** The blank kept between two texts: more than between a text and a line, since two values side by side read as one. */
export const TEXT_APART_MM = 2;
/** How many rows out from a view a place for a dimension line is looked for on each side. */
export const STAND_OFF_ROWS = 6;

/** What a conflict costs beside a row or a side: no free place is ever passed over for a taken one. */
const TAKEN = 1000;
/** What the far side costs when its extension lines would run over more of the part than the near side's: every free row of the near side comes first. */
const ACROSS_THE_PART = 100;
/** What the other side costs when neither runs over more of the part: the near side fills its first rows first. */
const OTHER_SIDE = 3.5;

/** What a dimension line between two extension lines is placed by. */
export type SpanPlacementInput = {
  /** The dimension as `LinearDimensions.layout` takes it, without the label this works out. */
  dimension: Omit<LinearDimensionInput, 'label' | 'automatic'>;
  /** How far the first row stands off the view's outline, and how far each next row stands off the one before. */
  offset: number;
  spacing: number;
  /** The outline of what the dimension's own view draws — cut to its crop or its detail boundary; null for a view that draws nothing. */
  outline: PlaceBox | null;
  obstacles: readonly Obstacle[];
  /** The owner of the obstacle that is the dimension's own view. */
  own: unknown;
  /** The paper: a row that leaves it counts as taken. */
  paper?: PlaceBox;
};

export type SpanPlacement = {
  /** How far the dimension line stands off its span: the `v` of its label. Positive on the span's reading side. */
  v: number;
  side: 1 | -1;
  row: number;
  /** How many obstacles the place chosen still runs into: zero for a free one. */
  conflicts: number;
};

/** What a label, a letter or a leader may be tried against. */
export type Probe = {
  /** Boxes of text: they keep off every obstacle. */
  texts?: readonly PlaceBox[];
  /** Strokes: they keep off text and other lines, and off other views. */
  lines?: readonly [PlacePoint, PlacePoint][];
  /** Strokes that may cross lines — a leader, an extension line: they keep off text and other views only. */
  leaders?: readonly [PlacePoint, PlacePoint][];
};

export class Placements {
  static boxOf(points: readonly PlacePoint[]): PlaceBox {
    let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const point of points) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
    return { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } };
  }

  static grown(box: PlaceBox, by: number): PlaceBox {
    return { min: { x: box.min.x - by, y: box.min.y - by }, max: { x: box.max.x + by, y: box.max.y + by } };
  }

  static moved(box: PlaceBox, by: PlacePoint): PlaceBox {
    return { min: { x: box.min.x + by.x, y: box.min.y + by.y }, max: { x: box.max.x + by.x, y: box.max.y + by.y } };
  }

  /** Whether two boxes come within `clearance` of each other. */
  static overlap(a: PlaceBox, b: PlaceBox, clearance = 0): boolean {
    return a.min.x < b.max.x + clearance && b.min.x < a.max.x + clearance && a.min.y < b.max.y + clearance && b.min.y < a.max.y + clearance;
  }

  static contains(outer: PlaceBox, inner: PlaceBox): boolean {
    return inner.min.x >= outer.min.x && inner.min.y >= outer.min.y && inner.max.x <= outer.max.x && inner.max.y <= outer.max.y;
  }

  /** Whether the segment from `a` to `b` comes within `clearance` of `box`. */
  static segmentHitsBox(a: PlacePoint, b: PlacePoint, box: PlaceBox, clearance = 0): boolean {
    // The stretch of the segment inside the grown box, one axis after the other.
    let [from, to] = [0, 1];
    for (const axis of ['x', 'y'] as const) {
      const [low, high] = [box.min[axis] - clearance, box.max[axis] + clearance];
      const run = b[axis] - a[axis];
      if (Math.abs(run) < 1e-12) {
        if (a[axis] <= low || a[axis] >= high) {
          return false;
        }
        continue;
      }
      const [t1, t2] = [(low - a[axis]) / run, (high - a[axis]) / run];
      from = Math.max(from, Math.min(t1, t2));
      to = Math.min(to, Math.max(t1, t2));
      if (to - from <= 1e-12) {
        return false;
      }
    }
    return true;
  }

  /** How far `point` is from the segment `a`–`b`. */
  static distanceToSegment(point: PlacePoint, a: PlacePoint, b: PlacePoint): number {
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const square = dx * dx + dy * dy;
    const t = square < 1e-18 ? 0 : Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / square));
    return Math.hypot(point.x - (a.x + dx * t), point.y - (a.y + dy * t));
  }

  /** Whether `box` comes within `clearance` of what `obstacle` stands for: its segment or its disc when it has one, else its box. */
  static boxHits(box: PlaceBox, obstacle: Obstacle, clearance = 0): boolean {
    if (!Placements.overlap(box, obstacle, clearance)) {
      return false;
    }
    if (obstacle.segment) {
      return Placements.segmentHitsBox(obstacle.segment[0], obstacle.segment[1], box, clearance);
    }
    if (obstacle.disc) {
      const { center, radius } = obstacle.disc;
      const nearest = { x: Math.min(Math.max(center.x, box.min.x), box.max.x), y: Math.min(Math.max(center.y, box.min.y), box.max.y) };
      return Math.hypot(nearest.x - center.x, nearest.y - center.y) < radius + clearance;
    }
    return true;
  }

  /** Whether the segment `a`–`b` comes within `clearance` of what `obstacle` stands for. */
  static segmentHits(a: PlacePoint, b: PlacePoint, obstacle: Obstacle, clearance = 0): boolean {
    if (!Placements.segmentHitsBox(a, b, obstacle, clearance)) {
      return false;
    }
    if (obstacle.segment) {
      return Placements.segmentsWithin(a, b, obstacle.segment[0], obstacle.segment[1], clearance);
    }
    if (obstacle.disc) {
      return Placements.distanceToSegment(obstacle.disc.center, a, b) < obstacle.disc.radius + clearance;
    }
    return true;
  }

  /** Whether two segments cross, or come within `clearance` of each other. */
  static segmentsWithin(a: PlacePoint, b: PlacePoint, c: PlacePoint, d: PlacePoint, clearance = 0): boolean {
    const side = (p: PlacePoint, q: PlacePoint, r: PlacePoint) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    const [s1, s2, s3, s4] = [side(a, b, c), side(a, b, d), side(c, d, a), side(c, d, b)];
    if (((s1 > 0 && s2 < 0) || (s1 < 0 && s2 > 0)) && ((s3 > 0 && s4 < 0) || (s3 < 0 && s4 > 0))) {
      return true;
    }
    const nearest = Math.min(
      Placements.distanceToSegment(a, c, d), Placements.distanceToSegment(b, c, d),
      Placements.distanceToSegment(c, a, b), Placements.distanceToSegment(d, a, b),
    );
    return nearest < Math.max(clearance, 1e-9);
  }

  /**
   * The box a line of text fills: `width` by `height`, centred along its
   * line on `at`, turned by `rotation` (radians counter-clockwise), `at`
   * being on its baseline or at its middle height.
   */
  static textBox(at: Vec2 | PlacePoint, rotation: number, valign: 'baseline' | 'middle' | 'top', width: number, height: number): PlaceBox {
    const [x, y] = Array.isArray(at) ? at : [(at as PlacePoint).x, (at as PlacePoint).y];
    const [cos, sin] = [Math.cos(rotation), Math.sin(rotation)];
    const [low, high] = valign === 'baseline' ? [0, height] : valign === 'top' ? [-height, 0] : [-height / 2, height / 2];
    const corners: PlacePoint[] = [];
    for (const u of [-width / 2, width / 2]) {
      for (const v of [low, high]) {
        corners.push({ x: x + u * cos - v * sin, y: y + u * sin + v * cos });
      }
    }
    return Placements.boxOf(corners);
  }

  /**
   * How many of `obstacles` a candidate runs into. A text keeps
   * {@link PLACEMENT_CLEARANCE_MM} off everything, and
   * {@link TEXT_APART_MM} off another text; a line keeps the first off
   * text and other lines; a leader off text. Another view's outline is kept
   * `margin` off by all three; `own`'s outline only by text and lines —
   * `within` lets them lie over it (a letter at a circle inside its view).
   * Leaving `paper` counts once. `clearance` is the blank kept in place of
   * {@link PLACEMENT_CLEARANCE_MM}: a label keeps more.
   */
  static conflicts(probe: Probe, obstacles: readonly Obstacle[], options: { own?: unknown; within?: boolean; margin?: number; paper?: PlaceBox; clearance?: number } = {}): number {
    const clear = options.clearance ?? PLACEMENT_CLEARANCE_MM;
    const margin = options.margin ?? clear;
    const texts = probe.texts ?? [];
    const lines = probe.lines ?? [];
    const leaders = probe.leaders ?? [];
    let count = 0;
    for (const obstacle of obstacles) {
      let hit = false;
      if (obstacle.kind === 'view') {
        if (obstacle.owner === options.own) {
          // Its own view: on the outline's edge is outside it.
          hit = !options.within && (texts.some((box) => Placements.overlap(box, obstacle, -1e-6)) || lines.some(([a, b]) => Placements.segmentHitsBox(a, b, obstacle, -1e-6)));
        } else {
          hit = texts.some((box) => Placements.overlap(box, obstacle, margin))
            || lines.some(([a, b]) => Placements.segmentHitsBox(a, b, obstacle, margin))
            || leaders.some(([a, b]) => Placements.segmentHitsBox(a, b, obstacle, 0));
        }
      } else if (obstacle.kind === 'text') {
        hit = texts.some((box) => Placements.overlap(box, obstacle, Math.max(clear, TEXT_APART_MM)))
          || lines.some(([a, b]) => Placements.segmentHitsBox(a, b, obstacle, clear))
          || leaders.some(([a, b]) => Placements.segmentHitsBox(a, b, obstacle, 0));
      } else if (obstacle.kind === 'line') {
        hit = texts.some((box) => Placements.boxHits(box, obstacle, clear)) || lines.some(([a, b]) => Placements.segmentHits(a, b, obstacle, clear));
      } else {
        hit = texts.some((box) => Placements.boxHits(box, obstacle, clear));
      }
      if (hit) {
        count++;
      }
    }
    if (options.paper) {
      const paper = options.paper;
      const inside = (point: PlacePoint) => point.x >= paper.min.x && point.y >= paper.min.y && point.x <= paper.max.x && point.y <= paper.max.y;
      if (texts.some((box) => !Placements.contains(paper, box)) || [...lines, ...leaders].some(([a, b]) => !inside(a) || !inside(b))) {
        count++;
      }
    }
    return count;
  }

  /**
   * How many lines on the sheet — dimension lines, other leaders, cutting
   * lines — the strokes of `leaders` cross. A leader may cross a line, so
   * this is no conflict; it tells two free places apart.
   */
  static crossings(leaders: readonly [PlacePoint, PlacePoint][], obstacles: readonly Obstacle[]): number {
    let count = 0;
    for (const obstacle of obstacles) {
      if (obstacle.kind === 'line' && obstacle.segment) {
        const [c, d] = obstacle.segment;
        if (leaders.some(([a, b]) => Placements.segmentsWithin(a, b, c, d, 0))) {
          count++;
        }
      }
    }
    return count;
  }

  /**
   * The first of `candidates` that costs least: the first that costs
   * nothing when there is one, so the order they are given in is the order
   * they are preferred in.
   */
  static choose<T>(candidates: readonly T[], cost: (candidate: T) => number): { candidate: T; cost: number } {
    let best: { candidate: T; cost: number } | null = null;
    for (const candidate of candidates) {
      const price = cost(candidate);
      if (best === null || price < best.cost - 1e-9) {
        best = { candidate, cost: price };
      }
      if (price <= 1e-9) {
        break;
      }
    }
    return best!;
  }

  /**
   * Where the dimension line of a dimension nobody placed stands.
   *
   * It stands outside its view's outline, in rows: the first `offset` off
   * the outline, each next one `spacing` further out. Of the two sides, the
   * near one is the one its extension lines reach over less of the view —
   * from each end of what is measured to the outline's edge on that side —
   * and the reading side (above, or to the left) when both are alike. A row
   * is free when the line, its value and its extension lines run into
   * nothing ({@link conflicts}, other views kept `offset` off). The free
   * row nearest the view on the near side is taken; the far side only when
   * the near one has none, or — when neither runs over more of the part —
   * after its first rows. With no free row anywhere, the one that runs
   * into least.
   *
   * The same input gives the same place: the rule reads nothing but what
   * it is given. Null for a span of no length.
   */
  static standOff(input: SpanPlacementInput): SpanPlacement | null {
    const { dimension, offset, spacing, outline, obstacles, own, paper } = input;
    const { frame } = dimension;
    const length = Math.hypot(frame.to[0] - frame.from[0], frame.to[1] - frame.from[1]);
    if (!(length > 0)) {
      return null;
    }
    const along: Vec2 = [(frame.to[0] - frame.from[0]) / length, (frame.to[1] - frame.from[1]) / length];
    const normal: Vec2 = [-along[1], along[0]];
    const height = (x: number, y: number) => x * normal[0] + y * normal[1];
    const base = height(frame.from[0], frame.from[1]);
    const corners = outline
      ? [height(outline.min.x, outline.min.y), height(outline.max.x, outline.max.y), height(outline.min.x, outline.max.y), height(outline.max.x, outline.min.y)]
      : [base];
    const [top, bottom] = [Math.max(...corners, base), Math.min(...corners, base)];
    const above = top - base;
    const below = base - bottom;

    // How much of the view each side's extension lines reach over: from where each starts to the outline's edge on that side.
    const ends = (point: Vec2, edge: [Vec2, Vec2] | undefined): number[] => (edge ? edge.map(([x, y]) => height(x, y)) : [height(point[0], point[1])]);
    const [fromEnds, toEnds] = [ends(frame.from, dimension.fromEdge), ends(frame.toAnchor, dimension.toEdge)];
    const over = (side: 1 | -1) => [fromEnds, toEnds].reduce((sum, heights) => sum + Math.max(0, side > 0 ? top - Math.max(...heights) : Math.min(...heights) - bottom), 0);
    const nearer: 1 | -1 = over(-1) < over(1) - 1e-6 ? -1 : 1;
    const alike = Math.abs(over(1) - over(-1)) <= 1e-6;

    let best: SpanPlacement | null = null;
    let bestCost = Infinity;
    for (const side of [nearer, -nearer] as (1 | -1)[]) {
      for (let row = 0; row < STAND_OFF_ROWS; row++) {
        const v = side * ((side > 0 ? above : below) + offset + row * spacing);
        const layout = LinearDimensions.layout({ ...dimension, label: [0, v], automatic: true });
        if (!layout) {
          return null;
        }
        const conflicts = Placements.conflicts(Placements.spanProbe(layout, dimension.textWidth, dimension.style.textHeight), obstacles, { own, margin: offset - 1e-6, paper });
        const cost = conflicts * TAKEN + (side === nearer ? 0 : alike ? OTHER_SIDE : ACROSS_THE_PART) + row;
        if (cost < bestCost - 1e-9) {
          bestCost = cost;
          best = { v, side, row, conflicts };
        }
      }
    }
    return best;
  }

  /** What a laid out linear dimension takes of the paper: its value, its dimension line, and its extension lines. */
  static spanProbe(layout: LinearDimensionLayout, textWidth: number, textHeight: number): Required<Probe> {
    const point = ([x, y]: Vec2): PlacePoint => ({ x, y });
    return {
      texts: [Placements.textBox(layout.text.at, layout.text.rotation, layout.text.valign, textWidth, textHeight)],
      lines: layout.lines.map(([a, b]): [PlacePoint, PlacePoint] => [point(a), point(b)]),
      leaders: layout.extensions.map(([a, b]): [PlacePoint, PlacePoint] => [point(a), point(b)]),
    };
  }

  /**
   * How far a box has to slide along `along` (a unit direction) from where
   * it is to come clear of every box of `taken` by `gap`: zero when it
   * already is. Null when the first such place along that line is not
   * inside `frame`.
   */
  static slide(box: PlaceBox, along: PlacePoint, taken: readonly PlaceBox[], frame: PlaceBox | null, gap: number): number | null {
    let by = 0;
    // Each turn steps past one more box at least: more turns than boxes means the line has no free place.
    for (let turn = 0; turn <= taken.length; turn++) {
      const here = Placements.moved(box, { x: along.x * by, y: along.y * by });
      const blockers = taken.filter((other) => Placements.overlap(here, other, gap - 1e-9));
      if (blockers.length === 0) {
        return !frame || Placements.contains(frame, here) ? by : null;
      }
      // Past every blocker: clear of each along one axis or the other.
      const past = (other: PlaceBox): number => {
        const x = along.x > 1e-9 ? (other.max.x + gap - here.min.x) / along.x : along.x < -1e-9 ? (other.min.x - gap - here.max.x) / along.x : Infinity;
        const y = along.y > 1e-9 ? (other.max.y + gap - here.min.y) / along.y : along.y < -1e-9 ? (other.min.y - gap - here.max.y) / along.y : Infinity;
        return Math.min(x, y);
      };
      const step = Math.max(...blockers.map(past));
      if (!Number.isFinite(step) || step <= 0) {
        return null;
      }
      by += step;
    }
    return null;
  }

  /**
   * The free place for a box of `size` nearest to `near` (its middle):
   * inside `frame`, clear of every box of `taken` by `gap`. Looked for on a
   * grid of `step`; null when the frame has none.
   */
  static nearestFree(size: PlacePoint, near: PlacePoint, taken: readonly PlaceBox[], frame: PlaceBox, gap: number, step = 5): PlacePoint | null {
    const [halfX, halfY] = [size.x / 2, size.y / 2];
    let best: PlacePoint | null = null;
    let bestDistance = Infinity;
    for (let x = frame.min.x + halfX; x <= frame.max.x - halfX + 1e-9; x += step) {
      for (let y = frame.min.y + halfY; y <= frame.max.y - halfY + 1e-9; y += step) {
        const distance = Math.hypot(x - near.x, y - near.y);
        if (distance >= bestDistance) {
          continue;
        }
        const box = { min: { x: x - halfX, y: y - halfY }, max: { x: x + halfX, y: y + halfY } };
        if (!taken.some((other) => Placements.overlap(box, other, gap - 1e-9))) {
          best = { x, y };
          bestDistance = distance;
        }
      }
    }
    return best;
  }

  /** Whether `point` is inside the polygon (even-odd). */
  static insidePolygon(point: PlacePoint, polygon: readonly PlacePoint[]): boolean {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const [a, b] = [polygon[i], polygon[j]];
      if ((a.y > point.y) !== (b.y > point.y) && point.x < a.x + ((point.y - a.y) / (b.y - a.y)) * (b.x - a.x)) {
        inside = !inside;
      }
    }
    return inside;
  }
}
