// A linear dimension as it is drawn: the dimension line, its extension
// lines, its arrowheads and where its value is set.
//
// Built on the span frame of `dimension-label.ts`, so a value placed with
// `.labelAt(u, v)` sits where the same pair puts a sketch's distance. What
// is added here is what a sheet draws and a sketch does not: a blank before
// each extension line and its run past the dimension line, arrowheads that
// move outside a span too short for them, and the value either lying along
// its line or upright in a break of it.
//
// Pure numbers, in whatever unit the caller's lengths are in — a drawing
// feeds it millimetres of paper. How wide the value's text is comes from
// the caller, who knows the font.

import { placedDimension } from './dimension-label.js';
import type { LabelCoords, SpanFrame } from './dimension-label.js';
import { add, norm, normalize, perp, scale, sub } from './vec2.js';
import type { Vec2 } from './vec2.js';

/** The lengths a linear dimension is drawn with, all in the caller's unit. */
export type LinearDimensionStyle = {
  textHeight: number;
  arrowLength: number;
  arrowWidth: number;
  extensionGap: number;
  extensionOvershoot: number;
  textGap: number;
  /** `'aligned'`: the value lies along its line, on its reading side. `'horizontal'`: upright, in a break of the line. */
  text: 'aligned' | 'horizontal';
};

export type LinearDimensionInput = {
  /**
   * What is measured: `from` and `to` are the ends of the span along the
   * measured direction, `toAnchor` the real point behind `to` when the span
   * measures one component only.
   */
  frame: SpanFrame;
  /** The value's place in the span's frame: `u` along it from its middle, `v` how far the dimension line stands off it. */
  label: LabelCoords;
  /**
   * The edge behind an end of the span, when that end is an edge lying
   * across the measured direction: its extension line then starts at the
   * point of the edge nearest the dimension line, and is left out where the
   * dimension line crosses the edge itself.
   */
  fromEdge?: [Vec2, Vec2];
  toEdge?: [Vec2, Vec2];
  /**
   * How far from an end of the span its extension line starts, in place of
   * the style's blank: the reach of the center mark or the centerline drawn
   * there, which the extension line carries on from. Nothing is drawn for
   * an end whose dimension line is nearer than that.
   */
  fromClear?: number;
  toClear?: number;
  /** How wide the value's text is at the style's height. */
  textWidth: number;
  style: LinearDimensionStyle;
  /**
   * The value was placed by no one: when it does not fit between the
   * extension lines it is moved past the span's end. A value someone placed
   * stays where it was put.
   */
  automatic?: boolean;
};

/** The value as it is set: centred on `at` along its line, turned by `rotation` (radians counter-clockwise). */
export type LinearDimensionText = {
  at: Vec2;
  rotation: number;
  /** Which height of the text `at` is: its baseline for a value above its line, its middle for one in a break. */
  valign: 'baseline' | 'middle';
};

export type LinearDimensionLayout = {
  /** The dimension line: one piece, two around a value set in a break, and the run out to a value parked beyond the span. */
  lines: [Vec2, Vec2][];
  /** The extension lines, from the blank after the measured point to past the dimension line. */
  extensions: [Vec2, Vec2][];
  /** Each arrowhead as a triangle: its tip, then the two corners of its base. */
  arrows: [Vec2, Vec2, Vec2][];
  text: LinearDimensionText;
  /** The two ends of the dimension line, where the arrowheads point. */
  ends: [Vec2, Vec2];
  /** The label the layout used: the one given, or the one an automatic value was moved to. */
  label: LabelCoords;
};

/** Below this a length is nothing to draw. */
const EPS = 1e-9;
/** A span shorter than this many arrow lengths has its arrowheads outside, pointing in. */
export const ARROWS_INSIDE_FROM = 3;
/** How long the line behind an outside arrowhead is, in arrow lengths. */
export const OUTSIDE_TAIL = 2;

function dot(a: Vec2, b: Vec2): number {
  return a[0] * b[0] + a[1] * b[1];
}

export class LinearDimensions {
  /**
   * Everything a linear dimension draws; null for a span of no length,
   * which has no direction to draw a line in.
   */
  static layout(input: LinearDimensionInput): LinearDimensionLayout | null {
    const { frame, style } = input;
    const first = placedDimension(frame, input.label);
    if (!first?.line) {
      return null;
    }
    const dir = first.along;
    const length = norm(sub(first.line.to, first.line.from));
    const half = length / 2;
    // How much of the line the value's text covers, measured along it.
    const upright = style.text === 'horizontal';
    const extent = upright
      ? input.textWidth * Math.abs(dir[0]) + style.textHeight * Math.abs(dir[1])
      : input.textWidth;
    const arrowsInside = length >= ARROWS_INSIDE_FROM * style.arrowLength;
    const room = upright ? length - 2 * (arrowsInside ? style.arrowLength : 0) - 2 * style.textGap : length;

    let label = input.label;
    if (input.automatic && Math.abs(label[0]) <= half + EPS && extent > room + EPS) {
      // Past the span's end, clear of an outside arrowhead and its line.
      const clear = arrowsInside ? style.textGap : OUTSIDE_TAIL * style.arrowLength + style.textGap;
      label = [half + clear + extent / 2, label[1]];
    }
    const placed = label === input.label ? first : placedDimension(frame, label)!;
    const line = placed.line!;
    const [u] = label;
    const inside = Math.abs(u) <= half + EPS;

    const lines: [Vec2, Vec2][] = [];
    const back = (point: Vec2, by: number): Vec2 => add(point, scale(dir, by));
    if (inside && upright) {
      const gap = extent / 2 + style.textGap;
      const before = back(placed.attach, -gap);
      const after = back(placed.attach, gap);
      if (dot(sub(before, line.from), dir) > EPS) {
        lines.push([line.from, before]);
      }
      if (dot(sub(line.to, after), dir) > EPS) {
        lines.push([after, line.to]);
      }
    } else {
      lines.push([line.from, line.to]);
    }
    if (!inside) {
      // The run out to the value: under the whole of one lying along it, up to the near side of an upright one.
      const side = u > 0 ? 1 : -1;
      const end = side > 0 ? line.to : line.from;
      const reach = upright ? -(extent / 2 + style.textGap) : extent / 2;
      const far = back(placed.attach, side * reach);
      if (dot(sub(far, end), dir) * side > EPS) {
        lines.push([end, far]);
      }
    }

    const arrows: [Vec2, Vec2, Vec2][] = [];
    const across = perp(dir);
    const arrow = (tip: Vec2, pointing: 1 | -1): void => {
      const base = back(tip, -pointing * style.arrowLength);
      const halfWidth = scale(across, style.arrowWidth / 2);
      arrows.push([tip, add(base, halfWidth), sub(base, halfWidth)]);
    };
    if (arrowsInside) {
      arrow(line.from, -1);
      arrow(line.to, 1);
    } else {
      arrow(line.from, 1);
      arrow(line.to, -1);
      // The line behind each outside arrowhead, unless the run out to the value already draws it.
      const tail = OUTSIDE_TAIL * style.arrowLength;
      if (inside || u > 0) {
        lines.push([back(line.from, -tail), line.from]);
      }
      if (inside || u < 0) {
        lines.push([line.to, back(line.to, tail)]);
      }
    }

    const extensions: [Vec2, Vec2][] = [];
    const extension = (origin: Vec2, edge: [Vec2, Vec2] | undefined, end: Vec2, clear: number | undefined): void => {
      const start = edge ? LinearDimensions.nearestOn(edge, end) : origin;
      const run = sub(end, start);
      const reach = norm(run);
      if (reach < EPS || (clear !== undefined && reach <= clear + EPS)) {
        return;
      }
      const along = normalize(run);
      extensions.push([add(start, scale(along, clear ?? Math.min(style.extensionGap, reach))), add(end, scale(along, style.extensionOvershoot))]);
    };
    extension(frame.from, input.fromEdge, line.from, input.fromClear);
    extension(frame.toAnchor, input.toEdge, line.to, input.toClear);

    return {
      lines,
      extensions,
      arrows,
      text: LinearDimensions.text(placed.attach, dir, placed.push, style),
      ends: [line.from, line.to],
      label,
    };
  }

  /**
   * How far the middle of a value's text sits off the point it attaches to
   * its line at: nothing for one in a break of the line, the blank and half
   * its height for one beside it. What `labelCoordsForCenter` takes as its
   * clearance when a value is dragged.
   */
  static clearance(style: LinearDimensionStyle): number {
    return style.text === 'horizontal' ? 0 : style.textGap + style.textHeight / 2;
  }

  private static text(attach: Vec2, dir: Vec2, push: Vec2, style: LinearDimensionStyle): LinearDimensionText {
    if (style.text === 'horizontal') {
      return { at: attach, rotation: 0, valign: 'middle' };
    }
    return { at: add(attach, scale(push, style.textGap)), rotation: LinearDimensions.readable(dir), valign: 'baseline' };
  }

  /**
   * The angle a text lying along `dir` is turned by so that it is read from
   * below, or from the right of the sheet: the direction's own angle,
   * turned to lie within a quarter turn of level.
   */
  static readable(dir: Vec2): number {
    let rotation = Math.atan2(dir[1], dir[0]);
    if (rotation > Math.PI / 2 + EPS) {
      rotation -= Math.PI;
    } else if (rotation <= -Math.PI / 2 + EPS) {
      rotation += Math.PI;
    }
    return rotation;
  }

  /** An arrowhead as a triangle: its tip, then the two corners of its base, `pointing` being the unit direction it points in. */
  static arrowhead(tip: Vec2, pointing: Vec2, style: Pick<LinearDimensionStyle, 'arrowLength' | 'arrowWidth'>): [Vec2, Vec2, Vec2] {
    const base = sub(tip, scale(pointing, style.arrowLength));
    const halfWidth = scale(perp(pointing), style.arrowWidth / 2);
    return [tip, add(base, halfWidth), sub(base, halfWidth)];
  }

  /** The point of the segment nearest `point`. */
  private static nearestOn(edge: [Vec2, Vec2], point: Vec2): Vec2 {
    const run = sub(edge[1], edge[0]);
    const square = dot(run, run);
    if (square < EPS) {
      return edge[0];
    }
    const t = Math.min(1, Math.max(0, dot(sub(point, edge[0]), run) / square));
    return add(edge[0], scale(run, t));
  }
}
