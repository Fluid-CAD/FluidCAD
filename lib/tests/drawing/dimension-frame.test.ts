// The frame a dimension's value is placed in, from what was picked: plain
// numbers, no kernel. That it is the frame the build works out is checked
// over a real engine (server/tests/routes/drawing-annotations.engine.test.ts);
// here the rules, and which sector of an angle the cursor is in.

import { describe, it, expect } from "vitest";
import { DimensionFrames } from "../../drafting/dimension-frame.js";
import type { FramedDimension } from "../../drafting/dimension-frame.js";
import type { InferenceAnchor } from "../../drafting/dimension-inference.js";
import { labelAttach, labelCoordsOf } from "../../drafting/dimension-label.js";

const point = (x: number, y: number): InferenceAnchor => ({ kind: "point", at: { x, y } });
const line = (x1: number, y1: number, x2: number, y2: number): InferenceAnchor => ({ kind: "line", a: { x: x1, y: y1 }, b: { x: x2, y: y2 } });
const circle = (x: number, y: number, radius: number): InferenceAnchor => ({ kind: "circle", center: { x, y }, radius });
const cylinder: InferenceAnchor = { kind: "silhouettes", lines: [[{ x: 14, y: 8 }, { x: 14, y: 30 }], [{ x: 26, y: 8 }, { x: 26, y: 30 }]], diameter: 12 };
/** A view whose origin is at (100, 50) of the paper, drawn 1:2. */
const PLACED = { at: { x: 100, y: 50 }, factor: 0.5 };
const linear = (orientation: "horizontal" | "vertical" | "aligned" = "aligned") => ({ kind: "linear" as const, orientation });
const span = (framed: FramedDimension | null) => {
  expect(framed?.frame.type).toBe("span");
  return framed as Extract<FramedDimension, { frame: { type: "span" } }>;
};

describe("DimensionFrames.of — a span", () => {
  it("is one line from end to end on the paper, turned to run to the right or up", () => {
    expect(span(DimensionFrames.of([line(100, 0, 0, 0)], linear(), PLACED)).frame).toEqual({ type: "span", from: [100, 50], to: [150, 50], toAnchor: [150, 50], arrows: "both" });
    expect(span(DimensionFrames.of([line(0, 30, 0, 0)], linear(), PLACED)).frame).toMatchObject({ from: [100, 50], to: [100, 65] });
  });

  it("measures a line that leans across or up the paper when told to: the span ends level with its far end", () => {
    const across = span(DimensionFrames.of([line(58, 12, 40, 30)], linear("horizontal"), PLACED)).frame;
    expect(across).toEqual({ type: "span", from: [120, 65], to: [129, 65], toAnchor: [129, 56], arrows: "both" });
    const up = span(DimensionFrames.of([line(58, 12, 40, 30)], linear("vertical"), PLACED)).frame;
    expect(up).toEqual({ type: "span", from: [129, 56], to: [129, 65], toAnchor: [120, 65], arrows: "both" });
  });

  it("measures between two parallel lines square to them, from the middle of the first, with the lines behind its ends", () => {
    const framed = span(DimensionFrames.of([line(0, 0, 100, 0), line(0, 30, 40, 30)], linear(), PLACED));
    expect(framed.frame).toEqual({ type: "span", from: [125, 50], to: [125, 65], toAnchor: [125, 65], arrows: "both" });
    expect(framed.fromEdge).toEqual([[100, 50], [150, 50]]);
    expect(framed.toEdge).toEqual([[100, 65], [120, 65]]);
  });

  it("measures from a point to a line square to the line, and between two points as it is told", () => {
    const toLine = span(DimensionFrames.of([point(100, 0), line(0, 0, 0, 30)], linear(), PLACED));
    expect(toLine.frame).toMatchObject({ from: [100, 50], to: [150, 50] });
    expect(toLine.toEdge).toBeUndefined();
    expect(toLine.fromEdge).toEqual([[100, 50], [100, 65]]);
    const holes = [circle(20, 0, 6), circle(80, 18, 4)];
    expect(span(DimensionFrames.of(holes, linear("horizontal"), PLACED)).frame).toEqual({ type: "span", from: [110, 50], to: [140, 50], toAnchor: [140, 59], arrows: "both" });
    expect(span(DimensionFrames.of(holes, linear("vertical"), PLACED)).frame).toEqual({ type: "span", from: [110, 50], to: [110, 59], toAnchor: [140, 59], arrows: "both" });
    const along = span(DimensionFrames.of(holes, linear(), PLACED)).frame;
    expect(along.from).toEqual([110, 50]);
    expect(along.to[0]).toBeCloseTo(140, 9);
    expect(along.to[1]).toBeCloseTo(59, 9);
  });

  it("stands a cylinder seen from the side for its axis beside a second pick, and measures it alone across its outline", () => {
    expect(span(DimensionFrames.of([line(0, 0, 0, 30), cylinder], linear(), PLACED)).frame).toMatchObject({ from: [100, 57.5], to: [110, 57.5] });
    expect(span(DimensionFrames.of([cylinder], { kind: "diameter", orientation: null }, PLACED)).frame).toMatchObject({ from: [107, 59.5], to: [113, 59.5] });
  });

  it("is none for what makes no length: lines that cross, an orientation a line does not stand for, two points at one place", () => {
    expect(DimensionFrames.of([line(0, 0, 100, 0), line(58, 12, 40, 30)], linear(), PLACED)).toBeNull();
    expect(DimensionFrames.of([point(0, 0), line(0, 10, 100, 10)], linear("horizontal"), PLACED)).toBeNull();
    expect(DimensionFrames.of([point(5, 5), point(5, 5)], linear(), PLACED)).toBeNull();
    expect(DimensionFrames.of([point(5, 5)], linear(), PLACED)).toBeNull();
    expect(DimensionFrames.of([], linear(), PLACED)).toBeNull();
  });
});

describe("DimensionFrames.of — a circle and an angle", () => {
  it("is a circle on the paper for a diameter and a radius, and no length", () => {
    expect(DimensionFrames.of([circle(20, 0, 6)], { kind: "diameter", orientation: null }, PLACED)).toEqual({ frame: { type: "radial", center: [110, 50], radius: 3, diameter: true } });
    expect(DimensionFrames.of([circle(20, 0, 6)], { kind: "radius", orientation: null }, PLACED)).toEqual({ frame: { type: "radial", center: [110, 50], radius: 3, diameter: false } });
    expect(DimensionFrames.of([circle(20, 0, 6)], linear(), PLACED)).toBeNull();
    expect(DimensionFrames.of([line(0, 0, 10, 0)], { kind: "radius", orientation: null }, PLACED)).toBeNull();
  });

  it("is the sector that holds both lines, counter-clockwise from the first of them round to the second", () => {
    const framed = DimensionFrames.of([line(58, 12, 40, 30), line(58, 12, 100, 12)], { kind: "angle", orientation: null }, PLACED) as Extract<FramedDimension, { frame: { type: "angular" } }>;
    expect(framed.frame.at).toEqual([129, 56]);
    expect(framed.frame.startAngle).toBeCloseTo(0, 12);
    expect(framed.frame.sweep).toBeCloseTo((135 * Math.PI) / 180, 12);
    // How much of each ray its line covers, on the paper.
    expect(framed.rays[0]).toEqual([0, 21]);
    expect(framed.rays[1][1]).toBeCloseTo(Math.hypot(9, 9), 9);
  });

  it("is the sector beside it for a supplement: on from the second line to the first carried through the corner", () => {
    const framed = DimensionFrames.of([line(58, 12, 100, 12), line(58, 12, 40, 30)], { kind: "angle", orientation: null, supplement: true }, PLACED) as Extract<FramedDimension, { frame: { type: "angular" } }>;
    expect(framed.frame.startAngle).toBeCloseTo((135 * Math.PI) / 180, 12);
    expect(framed.frame.sweep).toBeCloseTo(Math.PI / 4, 12);
    // The base's top lies behind the corner on the ray that carries it on.
    expect(framed.rays[1]).toEqual([-21, -0]);
    // A value on the bisector, 20 out, is under the ramp, left of the corner.
    const attach = labelAttach(framed.frame, [20, 0]);
    expect(attach[0]).toBeLessThan(129);
    expect(attach[1]).toBeGreaterThan(56);
    expect(labelCoordsOf(framed.frame, attach)[0]).toBeCloseTo(20, 9);
  });

  it("is none for parallel lines, a point, and one line", () => {
    const angle = { kind: "angle" as const, orientation: null };
    expect(DimensionFrames.of([line(0, 0, 10, 0), line(0, 5, 10, 5)], angle, PLACED)).toBeNull();
    expect(DimensionFrames.of([line(0, 0, 10, 0), point(5, 5)], angle, PLACED)).toBeNull();
    expect(DimensionFrames.of([line(0, 0, 10, 0)], angle, PLACED)).toBeNull();
  });
});

describe("DimensionFrames.supplementAt", () => {
  const ramp = [line(58, 12, 100, 12), line(58, 12, 40, 30)];

  it("tells the two sectors that hold the lines' angle from the two beside them", () => {
    // Above the base, right of the ramp: the sector that holds both lines. Across the corner from it: the same angle.
    expect(DimensionFrames.supplementAt(ramp, { x: 75, y: 28 })).toBe(false);
    expect(DimensionFrames.supplementAt(ramp, { x: 50, y: 0 })).toBe(false);
    // Under the ramp, and across the corner from there.
    expect(DimensionFrames.supplementAt(ramp, { x: 40, y: 19 })).toBe(true);
    expect(DimensionFrames.supplementAt(ramp, { x: 75, y: 5 })).toBe(true);
    // Whichever order, and whichever way round each line is written.
    expect(DimensionFrames.supplementAt([line(40, 30, 58, 12), line(100, 12, 58, 12)], { x: 40, y: 19 })).toBe(true);
  });

  it("is of a cylinder's axis as of a line, and of nothing but two lines that cross", () => {
    expect(DimensionFrames.supplementAt([cylinder, line(58, 12, 40, 30)], { x: 20, y: 60 })).toBe(false);
    expect(DimensionFrames.supplementAt([line(0, 0, 10, 0), line(0, 5, 10, 5)], { x: 1, y: 1 })).toBeNull();
    expect(DimensionFrames.supplementAt([line(0, 0, 10, 0), point(3, 3)], { x: 1, y: 1 })).toBeNull();
    expect(DimensionFrames.supplementAt([line(0, 0, 10, 0)], { x: 1, y: 1 })).toBeNull();
  });
});
