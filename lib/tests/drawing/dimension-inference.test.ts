// Which dimension a pick or two make, from plain numbers: no kernel. The
// annotation routes (server/tests/routes/drawing-annotations.engine.test.ts)
// go through it with the anchors a real view gives; here the whole table.

import { describe, it, expect } from "vitest";
import { DimensionInference } from "../../drafting/dimension-inference.js";
import type { InferenceAnchor } from "../../drafting/dimension-inference.js";

const point = (x: number, y: number): InferenceAnchor => ({ kind: "point", at: { x, y } });
const line = (x1: number, y1: number, x2: number, y2: number, trueLength?: number): InferenceAnchor =>
  ({ kind: "line", a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, ...(trueLength !== undefined ? { trueLength } : {}) });
const circle = (x: number, y: number, radius: number, sweep?: number): InferenceAnchor =>
  ({ kind: "circle", center: { x, y }, radius, ...(sweep !== undefined ? { sweep } : {}) });
/** A cylinder of `diameter` seen from the side, its axis along X at `y`, from `x1` to `x2`. */
const cylinder = (y: number, diameter: number, x1 = 0, x2 = 40): InferenceAnchor => ({
  kind: "silhouettes",
  lines: [[{ x: x1, y: y + diameter / 2 }, { x: x2, y: y + diameter / 2 }], [{ x: x1, y: y - diameter / 2 }, { x: x2, y: y - diameter / 2 }]],
  diameter,
});

describe("DimensionInference.of — one pick", () => {
  it("a whole circle is its diameter, and an arc of half a turn or more too", () => {
    expect(DimensionInference.of([circle(0, 0, 6)])).toEqual({ kind: "diameter", orientation: null, value: 12 });
    expect(DimensionInference.of([circle(0, 0, 6, Math.PI)])).toEqual({ kind: "diameter", orientation: null, value: 12 });
    expect(DimensionInference.of([circle(0, 0, 6, 1.5 * Math.PI)])).toEqual({ kind: "diameter", orientation: null, value: 12 });
  });

  it("an arc under half a turn is its radius", () => {
    expect(DimensionInference.of([circle(0, 0, 10, Math.PI / 2)])).toEqual({ kind: "radius", orientation: null, value: 10 });
  });

  it("a circle takes the kind asked for", () => {
    expect(DimensionInference.of([circle(0, 0, 6)], null, "radius")).toEqual({ kind: "radius", orientation: null, value: 6 });
    expect(DimensionInference.of([circle(0, 0, 10, 1)], null, "diameter")).toEqual({ kind: "diameter", orientation: null, value: 20 });
    expect(DimensionInference.of([circle(0, 0, 6)], null, "linear")).toMatchObject({ kind: null });
  });

  it("a cylinder seen from the side is its diameter, and has no radius", () => {
    expect(DimensionInference.of([cylinder(10, 30)])).toEqual({ kind: "diameter", orientation: null, value: 30 });
    expect(DimensionInference.of([cylinder(10, 30)], null, "linear")).toEqual({ kind: "diameter", orientation: null, value: 30 });
    expect(DimensionInference.of([cylinder(10, 30)], null, "radius")).toMatchObject({ kind: null });
  });

  it("a straight line is its length: the model's when the edge leans out of the view", () => {
    expect(DimensionInference.of([line(0, 0, 30, 40)])).toEqual({ kind: "linear", orientation: "aligned", value: 50 });
    expect(DimensionInference.of([line(0, 0, 30, 40, 60)])).toEqual({ kind: "linear", orientation: "aligned", value: 60 });
    expect(DimensionInference.of([line(0, 0, 30, 40)], null, null, "horizontal")).toEqual({ kind: "linear", orientation: "horizontal", value: 30 });
    expect(DimensionInference.of([line(0, 0, 30, 40)], null, null, "vertical")).toEqual({ kind: "linear", orientation: "vertical", value: 40 });
    expect(DimensionInference.of([line(0, 0, 30, 40)], null, "diameter")).toMatchObject({ kind: null });
  });

  it("one point, and no pick, measure nothing", () => {
    expect(DimensionInference.of([point(1, 2)])).toMatchObject({ kind: null });
    expect(DimensionInference.of([])).toMatchObject({ kind: null });
    expect(DimensionInference.of([line(0, 0, 1, 0)], null, "angle")).toMatchObject({ kind: null });
  });
});

describe("DimensionInference.of — two picks", () => {
  it("two parallel lines are the distance between them", () => {
    expect(DimensionInference.of([line(0, 0, 80, 0), line(10, 10, 60, 10)])).toEqual({ kind: "linear", orientation: "aligned", value: 10 });
    // Slanted ones too, square to them.
    const slanted = DimensionInference.of([line(0, 0, 10, 10), line(0, 4, 10, 14)]);
    expect(slanted).toMatchObject({ kind: "linear", orientation: "aligned" });
    expect((slanted as { value: number }).value).toBeCloseTo(4 / Math.SQRT2, 12);
    expect(DimensionInference.of([line(0, 0, 80, 0), line(10, 10, 60, 10)], null, "angle")).toEqual({ kind: null, reason: "The two lines are parallel in this view: there is no angle between them." });
  });

  it("two upright lines take .horizontal(), and no .vertical()", () => {
    expect(DimensionInference.of([line(0, 0, 0, 10), line(25, 0, 25, 10)], null, null, "horizontal")).toEqual({ kind: "linear", orientation: "horizontal", value: 25 });
    expect(DimensionInference.of([line(0, 0, 0, 10), line(25, 0, 25, 10)], null, null, "vertical")).toMatchObject({ kind: null });
  });

  it("two lines that cross are the angle of the sector that holds both", () => {
    const of = (a: InferenceAnchor, b: InferenceAnchor) => (DimensionInference.of([a, b]) as { kind: string; value: number });
    expect(of(line(0, 0, 10, 0), line(0, 0, 0, 10))).toMatchObject({ kind: "angle", value: 90 });
    expect(of(line(0, 0, 10, 0), line(0, 0, 10, 10)).value).toBeCloseTo(45, 12);
    // A ramp down from a ledge: the two lines meet at the corner and open 135° apart.
    expect(of(line(58, 12, 100, 12), line(58, 12, 40, 30)).value).toBeCloseTo(135, 12);
    // Whichever way round each is written.
    expect(of(line(100, 12, 58, 12), line(40, 30, 58, 12)).value).toBeCloseTo(135, 12);
    expect(DimensionInference.of([line(0, 0, 10, 0), line(0, 0, 0, 10)], null, "linear")).toMatchObject({ kind: null });
  });

  it("two lines that cross are the angle beside that one when it is the one asked for: what is left of a half turn", () => {
    const beside = (a: InferenceAnchor, b: InferenceAnchor) => (DimensionInference.of([a, b], null, null, null, true) as { kind: string; value: number });
    expect(beside(line(58, 12, 100, 12), line(58, 12, 40, 30)).value).toBeCloseTo(45, 12);
    expect(beside(line(40, 30, 58, 12), line(100, 12, 58, 12)).value).toBeCloseTo(45, 12);
    expect(beside(line(0, 0, 10, 0), line(0, 0, 0, 10))).toMatchObject({ kind: "angle", value: 90 });
    // Asked of anything else it changes nothing: only an angle has a sector beside it.
    expect(DimensionInference.of([line(0, 0, 80, 0), line(10, 10, 60, 10)], null, null, null, true)).toEqual({ kind: "linear", orientation: "aligned", value: 10 });
    expect(DimensionInference.of([circle(0, 0, 6)], null, null, null, true)).toEqual({ kind: "diameter", orientation: null, value: 12 });
  });

  it("a point and a line are the distance square to the line", () => {
    expect(DimensionInference.of([point(40, 30), line(80, 0, 80, 10)])).toEqual({ kind: "linear", orientation: "aligned", value: 40 });
    expect(DimensionInference.of([line(0, 0, 80, 0), point(40, 30)])).toEqual({ kind: "linear", orientation: "aligned", value: 30 });
    expect(DimensionInference.of([point(40, 30), line(80, 0, 80, 10)], null, "angle")).toMatchObject({ kind: null });
  });

  it("two points: across with the cursor above or below, up with it to a side, along anywhere else", () => {
    const [a, b] = [point(20, 0), point(80, 18)];
    const at = (x: number, y: number) => DimensionInference.of([a, b], { x, y });
    expect(at(50, 60)).toEqual({ kind: "linear", orientation: "horizontal", value: 60 });
    expect(at(50, -30)).toEqual({ kind: "linear", orientation: "horizontal", value: 60 });
    expect(at(120, 9)).toEqual({ kind: "linear", orientation: "vertical", value: 18 });
    expect(at(-10, 9)).toEqual({ kind: "linear", orientation: "vertical", value: 18 });
    const along = Math.hypot(60, 18);
    expect(at(50, 9)).toEqual({ kind: "linear", orientation: "aligned", value: along });
    expect(at(120, 60)).toEqual({ kind: "linear", orientation: "aligned", value: along });
    expect(DimensionInference.of([a, b])).toEqual({ kind: "linear", orientation: "aligned", value: along });
    // An orientation asked for wins over the cursor.
    expect(DimensionInference.of([a, b], { x: 50, y: 60 }, null, "vertical")).toEqual({ kind: "linear", orientation: "vertical", value: 18 });
  });

  it("two points level or plumb with one another are measured along, wherever the cursor is", () => {
    expect(DimensionInference.of([point(0, 5), point(35, 5)], { x: 10, y: 90 })).toEqual({ kind: "linear", orientation: "aligned", value: 35 });
    expect(DimensionInference.orientation({ x: 3, y: 0 }, { x: 3, y: 9 }, { x: 40, y: 4 })).toBe("aligned");
  });

  it("beside a second pick a circle is its centre and a cylinder its axis", () => {
    expect(DimensionInference.of([circle(25, 25, 15), circle(60, 25, 6)])).toEqual({ kind: "linear", orientation: "aligned", value: 35 });
    expect(DimensionInference.of([cylinder(10, 30), line(0, 50, 40, 50)])).toEqual({ kind: "linear", orientation: "aligned", value: 40 });
    expect(DimensionInference.of([circle(0, 0, 6), circle(9, 0, 6)], null, "diameter")).toMatchObject({ kind: null });
  });

  it("two picks at one place measure nothing", () => {
    expect(DimensionInference.of([point(1, 1), point(1, 1)])).toMatchObject({ kind: null });
    expect(DimensionInference.of([point(5, 0), line(0, 0, 10, 0)])).toMatchObject({ kind: null });
  });
});

describe("DimensionInference.of — the two outline lines of one cylinder", () => {
  it("the cylinder picked twice — once by each of its lines — is its diameter, not the nothing between its axis and itself", () => {
    expect(DimensionInference.of([cylinder(10, 30), cylinder(10, 30)])).toEqual({ kind: "diameter", orientation: null, value: 30 });
    expect(DimensionInference.of([cylinder(10, 30), cylinder(10, 30)], null, "linear")).toEqual({ kind: "diameter", orientation: null, value: 30 });
    expect(DimensionInference.of([cylinder(10, 30), cylinder(10, 30)], null, "diameter")).toEqual({ kind: "diameter", orientation: null, value: 30 });
    expect(DimensionInference.of([cylinder(10, 30), cylinder(10, 30)], null, "angle")).toMatchObject({ kind: null });
    expect(DimensionInference.of([cylinder(10, 30), cylinder(10, 30)], null, "radius")).toMatchObject({ kind: null });
  });

  it("the cylinder and a line along one of its outline lines — its seam, which a cut along the axis shows as an edge — are the cylinder too", () => {
    const seam = line(0, 25, 40, 25, 40);
    expect(DimensionInference.outlinePair(cylinder(10, 30), seam)).toMatchObject({ diameter: 30 });
    expect(DimensionInference.of([seam, cylinder(10, 30)])).toEqual({ kind: "diameter", orientation: null, value: 30 });
    // A stretch of the outline line is still the cylinder's.
    expect(DimensionInference.of([cylinder(10, 30), line(5, -5, 30, -5)])).toEqual({ kind: "diameter", orientation: null, value: 30 });
  });

  it("any other line beside a cylinder is measured from its axis, as before", () => {
    // Parallel and elsewhere; along an outline line but running on past its end: a face the cylinder touches.
    expect(DimensionInference.of([cylinder(10, 30), line(0, 40, 40, 40)])).toEqual({ kind: "linear", orientation: "aligned", value: 30 });
    expect(DimensionInference.outlinePair(cylinder(10, 30), line(0, 25, 80, 25))).toBeNull();
    expect(DimensionInference.of([cylinder(10, 30), line(0, 25, 80, 25)])).toEqual({ kind: "linear", orientation: "aligned", value: 15 });
    // Two cylinders on one axis are two cylinders.
    expect(DimensionInference.outlinePair(cylinder(10, 30), cylinder(10, 20))).toBeNull();
    expect(DimensionInference.outlinePair(cylinder(10, 30), point(0, 25))).toBeNull();
  });
});
