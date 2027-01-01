// The layouts of a radius, a diameter and an angle as a sheet draws them
// (`lib/drafting/radial-dimension.ts`, `angular-dimension.ts`), and the
// start of an extension line at a center mark: plain numbers, no kernel.

import { describe, it, expect } from "vitest";
import { RadialDimensions } from "../../drafting/radial-dimension.js";
import type { RadialDimensionStyle } from "../../drafting/radial-dimension.js";
import { AngularDimensions } from "../../drafting/angular-dimension.js";
import { LinearDimensions } from "../../drafting/linear-dimension.js";
import type { AngularFrame, RadialFrame, SpanFrame } from "../../drafting/dimension-label.js";
import type { Vec2 } from "../../drafting/vec2.js";

const ALIGNED: RadialDimensionStyle = { textHeight: 3.5, arrowLength: 3, arrowWidth: 0.8, extensionGap: 1, extensionOvershoot: 2, textGap: 1, text: "aligned", leaderLanding: 4 };
const UPRIGHT: RadialDimensionStyle = { ...ALIGNED, text: "horizontal" };
const close = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9;
const hasLine = (lines: [Vec2, Vec2][], a: Vec2, b: Vec2) => lines.some(([p, q]) => (close(p, a) && close(q, b)) || (close(p, b) && close(q, a)));

describe("RadialDimensions.layout", () => {
  const circle: RadialFrame = { type: "radial", center: [100, 50], radius: 10, diameter: true };

  it("draws a diameter placed inside its circle from rim to rim, an arrowhead at each", () => {
    const layout = RadialDimensions.layout({ frame: circle, label: [4, 0], textWidth: 8, style: ALIGNED })!;
    expect(hasLine(layout.lines, [90, 50], [110, 50])).toBe(true);
    expect(layout.arrows.map((arrow) => arrow[0])).toEqual([[110, 50], [90, 50]]);
    // Each arrowhead lies inside the circle.
    expect(layout.arrows[0][1][0]).toBeCloseTo(107, 9);
    expect(layout.arrows[1][1][0]).toBeCloseTo(93, 9);
    // The value lies along the line, over the point it was placed at.
    expect(layout.text).toEqual({ at: [104, 51], rotation: 0, align: "center", valign: "baseline" });
    expect(layout.arcs).toEqual([]);
  });

  it("carries the line of a diameter placed outside on under its value, and keeps a small circle's one arrowhead outside", () => {
    const large = RadialDimensions.layout({ frame: circle, label: [20, 0], textWidth: 8, style: ALIGNED })!;
    expect(large.lines).toEqual([[[90, 50], [124, 50]]]);
    expect(large.arrows).toHaveLength(2);
    const small = RadialDimensions.layout({ frame: { ...circle, radius: 4 }, label: [0, 20], textWidth: 8, style: ALIGNED })!;
    expect(small.lines).toHaveLength(1);
    expect(hasLine(small.lines, [100, 54], [100, 74])).toBe(true);
    expect(small.arrows).toHaveLength(1);
    expect(small.arrows[0][0]).toEqual([100, 54]);
    // Its base is further out than its tip: it points at the centre.
    expect(small.arrows[0][1][1]).toBeCloseTo(57, 9);
    // Upright on its side, read from the right of the sheet, on the left of its leader.
    expect(small.text.rotation).toBeCloseTo(Math.PI / 2, 12);
    expect(small.text.at[0]).toBeCloseTo(99, 9);
  });

  it("draws a radius from the centre when its value is inside, and to the rim from outside", () => {
    const arc: RadialFrame = { type: "radial", center: [0, 0], radius: 10, diameter: false, arc: { a0: 0, sweep: Math.PI / 2 } };
    const inside = RadialDimensions.layout({ frame: arc, label: [3, 4], textWidth: 6, style: ALIGNED })!;
    expect(hasLine(inside.lines, [0, 0], [6, 8])).toBe(true);
    expect(inside.arrows).toHaveLength(1);
    expect(close(inside.arrows[0][0], [6, 8])).toBe(true);
    expect(inside.arcs).toEqual([]);
    const outside = RadialDimensions.layout({ frame: arc, label: [12, 16], textWidth: 6, style: ALIGNED })!;
    // From the rim to the end of the value: half its width past the point it attaches at.
    expect(hasLine(outside.lines, [6, 8], [12 + 1.8, 16 + 2.4])).toBe(true);
    // The arrowhead is outside the arc, pointing in.
    expect(Math.hypot(outside.arrows[0][1][0], outside.arrows[0][1][1])).toBeGreaterThan(10);
  });

  it("carries an arc on to where the leader lands off it", () => {
    const arc: RadialFrame = { type: "radial", center: [0, 0], radius: 10, diameter: false, arc: { a0: 0, sweep: Math.PI / 2 } };
    const layout = RadialDimensions.layout({ frame: arc, label: [-20, 0], textWidth: 6, style: ALIGNED })!;
    expect(layout.arcs).toHaveLength(1);
    // From the arc's end at a quarter turn, on to half a turn.
    expect(layout.arcs[0].a0).toBeCloseTo(Math.PI / 2, 9);
    expect(layout.arcs[0].sweep).toBeCloseTo(Math.PI / 2, 9);
  });

  it("ends the leader of an upright value in a level landing, the value beside it", () => {
    const right = RadialDimensions.layout({ frame: circle, label: [15, 15], textWidth: 8, style: UPRIGHT })!;
    const rim: Vec2 = [100 + 10 * Math.SQRT1_2, 50 + 10 * Math.SQRT1_2];
    expect(hasLine(right.lines, rim, [115, 65])).toBe(true);
    expect(hasLine(right.lines, [115, 65], [119, 65])).toBe(true);
    expect(right.text).toEqual({ at: [120, 65], rotation: 0, align: "left", valign: "middle" });
    expect(right.arrows).toHaveLength(1);
    const left = RadialDimensions.layout({ frame: circle, label: [-15, 15], textWidth: 8, style: UPRIGHT })!;
    expect(hasLine(left.lines, [85, 65], [81, 65])).toBe(true);
    expect(left.text).toEqual({ at: [80, 65], rotation: 0, align: "right", valign: "middle" });
    // Inside the circle an upright value sits in a break of the line.
    const inside = RadialDimensions.layout({ frame: circle, label: [0, 0], textWidth: 4, style: UPRIGHT })!;
    expect(inside.lines).toHaveLength(2);
    expect(inside.text.valign).toBe("middle");
  });

  it("is nothing for a circle of no size", () => {
    expect(RadialDimensions.layout({ frame: { ...circle, radius: 0 }, label: [5, 5], textWidth: 8, style: ALIGNED })).toBeNull();
  });
});

describe("AngularDimensions.layout", () => {
  const right: AngularFrame = { type: "angular", at: [10, 10], startAngle: 0, sweep: Math.PI / 2 };

  it("draws the arc through the value's place, an arrowhead at each end, the value outside it", () => {
    const r = 20;
    const layout = AngularDimensions.layout({ frame: right, label: [r, 0], rays: [[0, 30], [0, 30]], textWidth: 8, style: ALIGNED })!;
    expect(layout.radius).toBeCloseTo(r, 9);
    expect(layout.arcs).toHaveLength(1);
    expect(layout.arcs[0]).toMatchObject({ center: [10, 10], a0: 0, sweep: Math.PI / 2 });
    expect(layout.arcs[0].radius).toBeCloseTo(r, 9);
    expect(layout.arrows).toHaveLength(2);
    expect(close(layout.arrows[0][0], [30, 10])).toBe(true);
    expect(close(layout.arrows[1][0], [10, 30])).toBe(true);
    // Inside the sector: the first arrowhead's base is counter-clockwise of its tip.
    expect((layout.arrows[0][1][1] + layout.arrows[0][2][1]) / 2).toBeGreaterThan(10);
    expect(layout.extensions).toEqual([]);
    const out = r + ALIGNED.textGap;
    expect(close(layout.text.at, [10 + out * Math.SQRT1_2, 10 + out * Math.SQRT1_2])).toBe(true);
    expect(layout.text.rotation).toBeCloseTo(-Math.PI / 4, 9);
  });

  it("carries a line out to an arc beyond its end, and back to one before its start", () => {
    const layout = AngularDimensions.layout({ frame: right, label: [40, 0], rays: [[0, 30], [50, 80]], textWidth: 8, style: ALIGNED })!;
    const r = layout.radius;
    expect(layout.extensions).toHaveLength(2);
    expect(hasLine(layout.extensions, [10 + 31, 10], [10 + r + 2, 10])).toBe(true);
    expect(hasLine(layout.extensions, [10, 10 + 49], [10, 10 + r - 2])).toBe(true);
  });

  it("moves the arrowheads outside an arc too short for them, and breaks the arc around an upright value", () => {
    const narrow: AngularFrame = { type: "angular", at: [0, 0], startAngle: 0, sweep: 0.1 };
    const tight = AngularDimensions.layout({ frame: narrow, label: [20, 0], rays: [[0, 30], [0, 30]], textWidth: 8, style: ALIGNED })!;
    // The arc and a tail behind each arrowhead.
    expect(tight.arcs).toHaveLength(3);
    expect(tight.arrows[0][1][1]).toBeLessThan(0);
    const upright = AngularDimensions.layout({ frame: right, label: [30, 0], rays: [[0, 30], [0, 30]], textWidth: 8, style: { ...ALIGNED, text: "horizontal" } })!;
    expect(upright.arcs).toHaveLength(2);
    expect(upright.text).toMatchObject({ rotation: 0, valign: "middle" });
    expect(upright.arcs[0].a0 + upright.arcs[0].sweep).toBeLessThan(Math.PI / 4);
    expect(upright.arcs[1].a0).toBeGreaterThan(Math.PI / 4);
  });

  it("draws the arc across the corner for a value placed in the sector opposite the measured one", () => {
    // Between the two lines carried on through the corner: the same angle, and no arc round to it.
    const layout = AngularDimensions.layout({ frame: right, label: [-20, 0], rays: [[0, 30], [5, 30]], textWidth: 8, style: ALIGNED })!;
    expect(layout.arcs).toHaveLength(1);
    expect(layout.arcs[0].a0).toBeCloseTo(Math.PI, 9);
    expect(layout.arcs[0].sweep).toBeCloseTo(Math.PI / 2, 9);
    expect(layout.arrows).toHaveLength(2);
    expect(close(layout.arrows[0][0], [-10, 10])).toBe(true);
    expect(close(layout.arrows[1][0], [10, -10])).toBe(true);
    // Neither line reaches across the corner: each is carried out to the arc, from a blank past its end —
    // the second's end stops 5 short of the corner, and its extension line runs on through it.
    expect(layout.extensions).toHaveLength(2);
    expect(hasLine(layout.extensions, [10 - 1, 10], [10 - 22, 10])).toBe(true);
    expect(hasLine(layout.extensions, [10, 10 + 4], [10, 10 - 22])).toBe(true);
    const out = 20 + ALIGNED.textGap;
    expect(layout.text.at[0]).toBeLessThan(10);
    expect(Math.hypot(layout.text.at[0] - 10, layout.text.at[1] - 10)).toBeGreaterThanOrEqual(out - 1e-9);
    // Beside the sector, not across from it, the arc is still carried round.
    expect(AngularDimensions.layout({ frame: right, label: [0, 20], rays: [[0, 30], [0, 30]], textWidth: 8, style: ALIGNED })!.arcs).toHaveLength(2);
  });

  it("carries the arc on to a value placed beside the sector, and is nothing on the corner itself", () => {
    const layout = AngularDimensions.layout({ frame: right, label: [0, 20], rays: [[0, 30], [0, 30]], textWidth: 8, style: ALIGNED })!;
    expect(layout.arcs.length).toBe(2);
    expect(layout.arcs[1].a0).toBeCloseTo(Math.PI / 2, 9);
    expect(layout.arcs[1].sweep).toBeGreaterThan(Math.PI / 4);
    expect(AngularDimensions.layout({ frame: right, label: [0, 0], rays: [[0, 30], [0, 30]], textWidth: 8, style: ALIGNED })).toBeNull();
  });
});

describe("LinearDimensions.layout — an extension line that carries a center mark on", () => {
  const frame: SpanFrame = { type: "span", from: [0, 0], to: [40, 0], toAnchor: [40, 0], arrows: "both" };

  it("starts where it is told to in place of the style's blank, and is left out where the dimension line is nearer", () => {
    const plain = LinearDimensions.layout({ frame, label: [0, 12], textWidth: 8, style: ALIGNED })!;
    expect(plain.extensions).toEqual([[[0, 1], [0, 14]], [[40, 1], [40, 14]]]);
    const marked = LinearDimensions.layout({ frame, label: [0, 12], fromClear: 7, toClear: 0, textWidth: 8, style: ALIGNED })!;
    expect(marked.extensions).toEqual([[[0, 7], [0, 14]], [[40, 0], [40, 14]]]);
    const near = LinearDimensions.layout({ frame, label: [0, 5], fromClear: 7, textWidth: 8, style: ALIGNED })!;
    expect(near.extensions).toEqual([[[40, 1], [40, 7]]]);
  });
});
