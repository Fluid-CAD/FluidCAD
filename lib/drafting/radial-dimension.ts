// A radius or a diameter as a sheet draws it: the leader, its arrowheads,
// the stretch of arc it lands on where the circle is not drawn, and where
// its value is set.
//
// Built on the radial frame of `dimension-label.ts`, so a value placed with
// `.labelAt(u, v)` sits where the same pair puts a sketch's radius: `(u, v)`
// from the centre, the leader turning to pass through it. What a sheet adds
// is the drawing of it:
//
//   * a value inside the circle sits on a line through the centre — across
//     the whole circle for a diameter, from the centre for a radius;
//   * a value outside it is reached by a leader from the rim. A diameter
//     lying along its leader keeps the line across the circle, with an
//     arrowhead at each rim, when the circle is large enough for them; any
//     other has one arrowhead outside the rim, pointing at the centre;
//   * a value that stays upright ends its leader in a short level landing
//     and is set beside it.
//
// Pure numbers, in the caller's unit — millimetres of paper for a drawing.

import { arcReach, placedDimension, readingSide } from './dimension-label.js';
import type { ArcStretch, LabelCoords, RadialFrame } from './dimension-label.js';
import { ARROWS_INSIDE_FROM, LinearDimensions } from './linear-dimension.js';
import type { LinearDimensionStyle } from './linear-dimension.js';
import { add, perp, scale, sub } from './vec2.js';
import type { Vec2 } from './vec2.js';

export type RadialDimensionStyle = LinearDimensionStyle & {
  /** The level stretch a leader ends in beside a value that stays upright. */
  leaderLanding: number;
};

export type RadialDimensionInput = {
  frame: RadialFrame;
  /** Where the value attaches, from the centre along the sheet's axes. */
  label: LabelCoords;
  /** How wide the value's text is at the style's height. */
  textWidth: number;
  style: RadialDimensionStyle;
};

/** The value as it is set: `at` is the end of its line `align` names, at the height `valign` names. */
export type RadialDimensionText = {
  at: Vec2;
  rotation: number;
  align: 'left' | 'center' | 'right';
  valign: 'baseline' | 'middle';
};

export type RadialDimensionLayout = {
  /** The leader: its line or lines, and the landing of an upright value. */
  lines: [Vec2, Vec2][];
  /** The circle carried on, where the leader lands off the arc that is drawn. */
  arcs: ArcStretch[];
  /** Each arrowhead as a triangle: its tip, then the two corners of its base. */
  arrows: [Vec2, Vec2, Vec2][];
  text: RadialDimensionText;
  /** The unit direction of the leader, from the centre out. */
  along: Vec2;
};

const EPS = 1e-9;

function dot(a: Vec2, b: Vec2): number {
  return a[0] * b[0] + a[1] * b[1];
}

export class RadialDimensions {
  /** Everything a radius or a diameter draws; null for a circle of no size. */
  static layout(input: RadialDimensionInput): RadialDimensionLayout | null {
    const { frame, style } = input;
    const placed = placedDimension(frame, input.label);
    if (!placed) {
      return null;
    }
    const dir = placed.along;
    const { attach } = placed;
    const { center, radius } = frame;
    const reach = Math.hypot(input.label[0], input.label[1]);
    const outside = reach > radius + EPS;
    const upright = style.text === 'horizontal';
    const near = add(center, scale(dir, radius));
    const far = sub(center, scale(dir, radius));
    const angle = Math.atan2(dir[1], dir[0]);

    const lines: [Vec2, Vec2][] = [];
    const arrows: [Vec2, Vec2, Vec2][] = [];
    const landings: number[] = [];
    const back = (by: number): Vec2 => add(attach, scale(dir, by));
    const opposite: Vec2 = [-dir[0], -dir[1]];
    // How much of the leader the value's text covers, measured along it.
    const extent = upright ? input.textWidth * Math.abs(dir[0]) + style.textHeight * Math.abs(dir[1]) : input.textWidth;
    /** A line from `from` to `to`, broken around an upright value that sits on it. */
    const through = (from: Vec2, to: Vec2): void => {
      if (!upright) {
        lines.push([from, to]);
        return;
      }
      const gap = extent / 2 + style.textGap;
      const before = back(-gap);
      const after = back(gap);
      if (dot(sub(before, from), dir) > EPS) {
        lines.push([from, before]);
      }
      if (dot(sub(to, after), dir) > EPS) {
        lines.push([after, to]);
      }
    };

    let text: RadialDimensionText;
    const lying = (): RadialDimensionText => {
      const n = perp(dir);
      return { at: add(attach, scale(n, readingSide(n) * style.textGap)), rotation: LinearDimensions.readable(dir), align: 'center', valign: 'baseline' };
    };
    const crossing = frame.diameter && 2 * radius >= ARROWS_INSIDE_FROM * style.arrowLength;

    if (!outside) {
      // On a line through the centre.
      if (frame.diameter) {
        through(far, near);
        if (crossing) {
          arrows.push(LinearDimensions.arrowhead(near, dir, style), LinearDimensions.arrowhead(far, opposite, style));
        } else {
          // A circle too small for its arrowheads has them outside, pointing in.
          const tail = 2 * style.arrowLength;
          arrows.push(LinearDimensions.arrowhead(near, opposite, style), LinearDimensions.arrowhead(far, dir, style));
          lines.push([near, add(near, scale(dir, tail))], [sub(far, scale(dir, tail)), far]);
        }
        landings.push(angle, angle + Math.PI);
      } else {
        through(center, near);
        arrows.push(LinearDimensions.arrowhead(near, dir, style));
        landings.push(angle);
      }
      text = upright ? { at: attach, rotation: 0, align: 'center', valign: 'middle' } : lying();
    } else if (upright) {
      // A leader from the rim to an elbow, a level landing, the value beside it.
      const side = dir[0] < -EPS ? -1 : 1;
      const end: Vec2 = [attach[0] + side * style.leaderLanding, attach[1]];
      lines.push([near, attach], [attach, end]);
      arrows.push(LinearDimensions.arrowhead(near, opposite, style));
      landings.push(angle);
      text = { at: [end[0] + side * style.textGap, end[1]], rotation: 0, align: side > 0 ? 'left' : 'right', valign: 'middle' };
    } else {
      // Lying along its leader, which runs on under the whole of it.
      const end = back(extent / 2);
      if (crossing) {
        lines.push([far, end]);
        arrows.push(LinearDimensions.arrowhead(near, dir, style), LinearDimensions.arrowhead(far, opposite, style));
        landings.push(angle, angle + Math.PI);
      } else {
        lines.push([near, end]);
        arrows.push(LinearDimensions.arrowhead(near, opposite, style));
        landings.push(angle);
      }
      text = lying();
    }

    const arcs: ArcStretch[] = [];
    if (frame.arc) {
      for (const landing of landings) {
        const carried = arcReach(center, radius, frame.arc.a0, frame.arc.sweep, landing);
        if (carried) {
          arcs.push(carried);
        }
      }
    }
    return { lines, arcs, arrows, text, along: dir };
  }
}
