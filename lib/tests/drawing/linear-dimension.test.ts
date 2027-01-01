// The layout of a linear dimension from plain numbers: no kernel, no font.
// A drawing's dimensions (lib/tests/drawing/dimensions.test.ts) go through
// it with real geometry; here the cases a model seldom lands on exactly.

import { describe, it, expect } from "vitest";
import { LinearDimensions } from "../../drafting/linear-dimension.js";
import type { LinearDimensionInput, LinearDimensionStyle } from "../../drafting/linear-dimension.js";
import { labelCenter, placedDimension } from "../../drafting/dimension-label.js";
import type { SpanFrame } from "../../drafting/dimension-label.js";
import type { Vec2 } from "../../drafting/vec2.js";

const ALIGNED: LinearDimensionStyle = { textHeight: 3.5, arrowLength: 3, arrowWidth: 0.8, extensionGap: 1, extensionOvershoot: 2, textGap: 1, text: "aligned" };
const UPRIGHT: LinearDimensionStyle = { ...ALIGNED, text: "horizontal" };

const span = (from: Vec2, to: Vec2, toAnchor: Vec2 = to): SpanFrame => ({ type: "span", from, to, toAnchor, arrows: "both" });
const layout = (input: Partial<LinearDimensionInput> & Pick<LinearDimensionInput, "frame" | "label">) =>
  LinearDimensions.layout({ textWidth: 6, style: ALIGNED, ...input })!;
const close = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9;
const has = (lines: [Vec2, Vec2][], a: Vec2, b: Vec2) => lines.some((line) => (close(line[0], a) && close(line[1], b)) || (close(line[0], b) && close(line[1], a)));

describe("LinearDimensions.layout", () => {
  it("draws a level dimension: the line off its span, an extension line from each end, arrowheads pointing out", () => {
    const made = layout({ frame: span([0, 0], [40, 0]), label: [0, 10] });
    expect(made.lines).toEqual([[[0, 10], [40, 10]]]);
    expect(has(made.extensions, [0, 1], [0, 12])).toBe(true);
    expect(has(made.extensions, [40, 1], [40, 12])).toBe(true);
    expect(made.arrows.map((arrow) => arrow[0])).toEqual([[0, 10], [40, 10]]);
    // Each base is one arrow length inside the span, as wide as the style says.
    expect(made.arrows[0].slice(1)).toEqual([[3, 10.4], [3, 9.6]]);
    expect(made.arrows[1].slice(1)).toEqual([[37, 10.4], [37, 9.6]]);
    expect(made.text).toEqual({ at: [20, 11], rotation: 0, valign: "baseline" });
    expect(made.ends).toEqual([[0, 10], [40, 10]]);
  });

  it("places the value where the same pair places a sketch's: the attach point of dimension-label, one clearance off", () => {
    const frame = span([10, 5], [50, 35]);
    const label: [number, number] = [4, -12];
    const made = layout({ frame, label });
    const placed = placedDimension(frame, label)!;
    expect(close(made.ends[0], placed.line!.from) && close(made.ends[1], placed.line!.to)).toBe(true);
    // The middle of the text is the label's centre at the style's clearance.
    const centre = labelCenter(placed, () => LinearDimensions.clearance(ALIGNED));
    const up: Vec2 = [-Math.sin(made.text.rotation), Math.cos(made.text.rotation)];
    expect(close([made.text.at[0] + up[0] * ALIGNED.textHeight / 2, made.text.at[1] + up[1] * ALIGNED.textHeight / 2], centre)).toBe(true);
    // The value lies along the line, read from below.
    expect(made.text.rotation).toBeCloseTo(Math.atan2(30, 40), 12);
  });

  it("reads an upright dimension from the right of the sheet, whichever way its span runs", () => {
    expect(layout({ frame: span([0, 0], [0, 30]), label: [0, 8] }).text.rotation).toBeCloseTo(Math.PI / 2, 12);
    expect(layout({ frame: span([0, 30], [0, 0]), label: [0, 8] }).text.rotation).toBeCloseTo(Math.PI / 2, 12);
  });

  it("ties a one-component measurement back to its real point", () => {
    // Across from (0, 0) to a point at (40, 15): the span ends level with it, the extension line starts on it.
    const made = layout({ frame: span([0, 0], [40, 0], [40, 15]), label: [0, -10] });
    expect(made.lines).toEqual([[[0, -10], [40, -10]]]);
    expect(has(made.extensions, [40, 14], [40, -12])).toBe(true);
    expect(has(made.extensions, [0, -1], [0, -12])).toBe(true);
  });

  it("starts an edge's extension line at the point of the edge nearest the dimension line, and draws none across the edge", () => {
    // Two upright edges 40 apart, the left from 0 to 20 and the right from 5 to 30.
    const frame = span([0, 10], [40, 10]);
    const edges = { fromEdge: [[0, 0], [0, 20]] as [Vec2, Vec2], toEdge: [[40, 5], [40, 30]] as [Vec2, Vec2] };
    const above = layout({ frame, label: [0, 30], ...edges });
    expect(has(above.extensions, [0, 21], [0, 42])).toBe(true);
    expect(has(above.extensions, [40, 31], [40, 42])).toBe(true);
    const below = layout({ frame, label: [0, -20], ...edges });
    expect(has(below.extensions, [0, -1], [0, -12])).toBe(true);
    expect(has(below.extensions, [40, 4], [40, -12])).toBe(true);
    // A line through both edges needs no extension line at all.
    expect(layout({ frame, label: [0, 2], ...edges }).extensions).toEqual([]);
  });

  it("turns the arrowheads inwards on a span too short for them, each with a line behind it", () => {
    const made = layout({ frame: span([0, 0], [5, 0]), label: [0, 10], textWidth: 3 });
    expect(made.arrows.map((arrow) => arrow[0])).toEqual([[0, 10], [5, 10]]);
    expect(made.arrows[0][1][0]).toBe(-3);
    expect(made.arrows[1][1][0]).toBe(8);
    expect(has(made.lines, [-6, 10], [0, 10])).toBe(true);
    expect(has(made.lines, [5, 10], [11, 10])).toBe(true);
    expect(has(made.lines, [0, 10], [5, 10])).toBe(true);
  });

  it("moves a value nobody placed past the end of a span it does not fit, and leaves a placed one alone", () => {
    const frame = span([0, 0], [5, 0]);
    const placed = layout({ frame, label: [0, 10], textWidth: 9 });
    expect(placed.label).toEqual([0, 10]);
    expect(placed.text.at).toEqual([2.5, 11]);
    const moved = layout({ frame, label: [0, 10], textWidth: 9, automatic: true });
    // Clear of the outside arrowhead and its line: half the span, two arrow lengths, the blank, half the text.
    expect(moved.label).toEqual([2.5 + 6 + 1 + 4.5, 10]);
    expect(moved.text.at).toEqual([16.5, 11]);
    // The line runs on under the whole value.
    expect(has(moved.lines, [5, 10], [21, 10])).toBe(true);
  });

  it("sets an upright value in a break of its line", () => {
    const made = layout({ frame: span([0, 0], [40, 0]), label: [0, 10], style: UPRIGHT });
    expect(made.text).toEqual({ at: [20, 10], rotation: 0, valign: "middle" });
    // The line stops a blank short of the text on each side: 6 wide, 1 of blank.
    expect(made.lines).toEqual([[[0, 10], [16, 10]], [[24, 10], [40, 10]]]);
    // On an upright line the text's height is what breaks it.
    const upright = layout({ frame: span([0, 0], [0, 40]), label: [0, 10], style: UPRIGHT });
    expect(upright.text).toEqual({ at: [-10, 20], rotation: 0, valign: "middle" });
    expect(upright.lines).toEqual([[[-10, 0], [-10, 17.25]], [[-10, 22.75], [-10, 40]]]);
    expect(LinearDimensions.clearance(UPRIGHT)).toBe(0);
  });

  it("has nothing to draw for a span of no length", () => {
    expect(LinearDimensions.layout({ frame: span([3, 3], [3, 3]), label: [0, 5], textWidth: 4, style: ALIGNED })).toBeNull();
  });
});
