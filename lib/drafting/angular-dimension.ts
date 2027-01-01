// An angle as a sheet draws it: the arc between the two measured lines, its
// arrowheads, the extension lines that carry each line out to the arc, and
// where its value is set.
//
// Built on the angular frame of `dimension-label.ts`, so a value placed
// with `.labelAt(u, v)` sits where the same pair puts a sketch's angle: `u`
// out along the bisector of the measured sector from its corner, `v` to the
// side, the arc drawn through it. What a sheet adds: arrowheads that move
// outside an arc too short for them, an extension line where the arc passes
// beyond the end of a measured line (or before its start), and the value
// either lying along the arc's tangent outside it, or upright in a break of
// the arc. A value placed across the corner, in the sector opposite the
// measured one, has the arc drawn there: the same angle, between the two
// lines carried on through the corner.
//
// Pure numbers, in the caller's unit — millimetres of paper for a drawing.

import { placedDimension } from './dimension-label.js';
import type { AngularFrame, ArcStretch, LabelCoords } from './dimension-label.js';
import { angleWithinSweep } from './arc-sweep.js';
import { ARROWS_INSIDE_FROM, LinearDimensions, OUTSIDE_TAIL } from './linear-dimension.js';
import type { LinearDimensionStyle } from './linear-dimension.js';
import { add, normalize, scale, sub } from './vec2.js';
import type { Vec2 } from './vec2.js';

export type AngularDimensionInput = {
  frame: AngularFrame;
  /** The value's place: `u` out along the sector's bisector from the corner, `v` to its side. */
  label: LabelCoords;
  /**
   * How much of each of the two rays its measured line covers: the
   * distances of its two ends from the corner, along the ray (the first may
   * be negative, for a line that runs through the corner). The first is the
   * ray at `frame.startAngle`, the second the one at the end of the sweep.
   */
  rays: [[number, number], [number, number]];
  /** How wide the value's text is at the style's height. */
  textWidth: number;
  style: LinearDimensionStyle;
};

export type AngularDimensionText = {
  at: Vec2;
  rotation: number;
  valign: 'baseline' | 'middle';
};

export type AngularDimensionLayout = {
  /** The dimension arc: one piece, two around a value set in a break, a stretch out to a value beside the sector, and the tails of outside arrowheads. */
  arcs: ArcStretch[];
  extensions: [Vec2, Vec2][];
  /** Each arrowhead as a triangle: its tip, then the two corners of its base. */
  arrows: [Vec2, Vec2, Vec2][];
  text: AngularDimensionText;
  /** The radius of the dimension arc. */
  radius: number;
};

const EPS = 1e-9;

function unit(angle: number): Vec2 {
  return [Math.cos(angle), Math.sin(angle)];
}

export class AngularDimensions {
  /** Everything an angle draws; null for a value placed on the corner itself, which has no arc to ride. */
  static layout(input: AngularDimensionInput): AngularDimensionLayout | null {
    const { frame, style } = input;
    const placed = placedDimension(frame, input.label);
    if (!placed?.arc || !(frame.sweep > EPS)) {
      return null;
    }
    const { radius } = placed.arc;
    const corner = frame.at;
    const out = placed.push;
    const at = Math.atan2(out[1], out[0]);
    // Across the corner the two lines make the same angle: the arc is drawn where the value was put.
    const opposite = !angleWithinSweep(frame.startAngle, frame.sweep, at, 1e-6) && angleWithinSweep(frame.startAngle + Math.PI, frame.sweep, at, 1e-6);
    const start = frame.startAngle + (opposite ? Math.PI : 0);
    const end = start + frame.sweep;
    const rays = opposite ? input.rays.map(([near, far]) => [-far, -near]) : input.rays;
    const reach = opposite ? null : placed.arc.witness ?? null;
    const on = (angle: number): Vec2 => add(corner, scale(unit(angle), radius));
    const upright = style.text === 'horizontal';
    const tangent = placed.along;
    // How much of the arc the value's text covers, as an angle.
    const extent = (upright ? input.textWidth * Math.abs(tangent[0]) + style.textHeight * Math.abs(tangent[1]) : input.textWidth) / radius;
    const within = opposite || angleWithinSweep(start, frame.sweep, at, 1e-6);

    const arcs: ArcStretch[] = [];
    if (within && upright) {
      const gap = extent / 2 + style.textGap / radius;
      // The label's angle as one between the sector's two ends.
      let middle = at;
      while (middle < start - 1e-6) {
        middle += 2 * Math.PI;
      }
      while (middle > end + 1e-6) {
        middle -= 2 * Math.PI;
      }
      if (middle - gap > start + EPS) {
        arcs.push({ center: corner, radius, a0: start, sweep: middle - gap - start });
      }
      if (end > middle + gap + EPS) {
        arcs.push({ center: corner, radius, a0: middle + gap, sweep: end - middle - gap });
      }
    } else {
      arcs.push({ center: corner, radius, a0: start, sweep: frame.sweep });
    }
    if (reach) {
      // Out to a value beside the sector: under the whole of one lying along it, up to the near side of an upright one.
      const turn = reach.sweep >= 0 ? 1 : -1;
      const run = Math.abs(reach.sweep) + (upright ? -(extent / 2 + style.textGap / radius) : extent / 2);
      if (run > EPS) {
        arcs.push({ ...reach, sweep: turn * run });
      }
    }

    const arrows: [Vec2, Vec2, Vec2][] = [];
    const step = style.arrowLength / radius;
    const inside = radius * frame.sweep >= ARROWS_INSIDE_FROM * style.arrowLength;
    /** An arrowhead with its tip on the arc at `tip`, its base `turn` (±1, counter-clockwise positive) along the arc from there. */
    const arrow = (tip: number, turn: 1 | -1): void => {
      const point = on(tip);
      arrows.push(LinearDimensions.arrowhead(point, normalize(sub(point, on(tip + turn * step))), style));
    };
    if (inside) {
      arrow(start, 1);
      arrow(end, -1);
    } else {
      arrow(start, -1);
      arrow(end, 1);
      const tail = OUTSIDE_TAIL * step;
      arcs.push({ center: corner, radius, a0: start, sweep: -tail }, { center: corner, radius, a0: end, sweep: tail });
    }

    const extensions: [Vec2, Vec2][] = [];
    [start, end].forEach((angle, index) => {
      const [near, far] = rays[index];
      const ray = unit(angle);
      const along = (distance: number): Vec2 => add(corner, scale(ray, distance));
      if (radius > far + EPS) {
        extensions.push([along(Math.min(far + style.extensionGap, radius)), along(radius + style.extensionOvershoot)]);
      } else if (radius < near - EPS) {
        extensions.push([along(Math.max(near - style.extensionGap, radius)), along(Math.max(radius - style.extensionOvershoot, 0))]);
      }
    });

    let text: AngularDimensionText;
    if (upright) {
      text = { at: placed.attach, rotation: 0, valign: 'middle' };
    } else {
      // Outside the arc, along its tangent. Where that reads with its head towards the corner, its baseline is the far side.
      const rotation = LinearDimensions.readable(tangent);
      const up: Vec2 = [-Math.sin(rotation), Math.cos(rotation)];
      const away = up[0] * out[0] + up[1] * out[1] >= 0;
      text = { at: add(placed.attach, scale(out, style.textGap + (away ? 0 : style.textHeight))), rotation, valign: 'baseline' };
    }
    return { arcs, extensions, arrows, text, radius };
  }
}
