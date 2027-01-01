// The rules of automatic placement, from plain numbers: no kernel, no font.
// A sheet's placement pass (lib/tests/drawing/sheet-placement.test.ts)
// goes through them with real drawings; here each rule by itself, and the
// check that pass is held to.

import { describe, it, expect } from "vitest";
import { Placements, STAND_OFF_ROWS } from "../../drafting/placement.js";
import type { Obstacle, PlaceBox, SpanPlacementInput } from "../../drafting/placement.js";
import { OverlapCheck } from "../../drafting/overlap-check.js";
import type { LinearDimensionStyle } from "../../drafting/linear-dimension.js";
import type { SpanFrame } from "../../drafting/dimension-label.js";
import type { Vec2 } from "../../drafting/vec2.js";

const STYLE: LinearDimensionStyle = { textHeight: 3.5, arrowLength: 3, arrowWidth: 0.8, extensionGap: 1, extensionOvershoot: 2, textGap: 1, text: "aligned" };
const span = (from: Vec2, to: Vec2, toAnchor: Vec2 = to): SpanFrame => ({ type: "span", from, to, toAnchor, arrows: "both" });
const box = (x0: number, y0: number, x1: number, y1: number): PlaceBox => ({ min: { x: x0, y: y0 }, max: { x: x1, y: y1 } });

/** A view 100 wide and 40 high with its corner at the origin, and a dimension of it. */
const VIEW = box(0, 0, 100, 40);
const own = { view: "own" };
const outline: Obstacle = { ...VIEW, kind: "view", owner: own };
const placing = (frame: SpanFrame, obstacles: Obstacle[] = [], more: Partial<SpanPlacementInput["dimension"]> = {}) => Placements.standOff({
  dimension: { frame, textWidth: 8, style: STYLE, ...more },
  offset: 10,
  spacing: 8,
  outline: VIEW,
  obstacles: [outline, ...obstacles],
  own,
})!;

describe("Placements.standOff — the side and the row of a dimension line nobody placed", () => {
  it("stands the style's offset outside the view's outline, on the side its span is nearer", () => {
    // Along the top edge: above. Along the bottom edge: below.
    expect(placing(span([0, 40], [100, 40]))).toEqual({ v: 10, side: 1, row: 0, conflicts: 0 });
    expect(placing(span([0, 0], [100, 0]))).toEqual({ v: -10, side: -1, row: 0, conflicts: 0 });
    // Up the left edge: to the left, which is the reading side of an upright line; up the right edge: to the right.
    expect(placing(span([0, 0], [0, 40]))).toMatchObject({ v: 10, side: 1, row: 0 });
    expect(placing(span([100, 0], [100, 40]))).toMatchObject({ v: -10, side: -1, row: 0 });
  });

  it("measures the stand-off from the span, so a span inside the view still clears the outline", () => {
    // A level span 10 above the bottom edge and 30 below the top one: below is nearer.
    expect(placing(span([20, 10], [60, 10]))).toMatchObject({ v: -20, side: -1, row: 0 });
    expect(placing(span([20, 30], [60, 30]))).toMatchObject({ v: 20, side: 1, row: 0 });
  });

  it("takes the reading side when neither side runs its extension lines over more of the view", () => {
    // Between two edges that cross the whole view: above and below are alike.
    const between = placing(span([20, 20], [60, 20]), [], { fromEdge: [[20, 0], [20, 40]], toEdge: [[60, 0], [60, 40]] });
    expect(between).toMatchObject({ v: 30, side: 1, row: 0 });
  });

  it("steps a row further out where the first is taken, and a second row at the style's spacing", () => {
    const first: Obstacle = { ...box(0, 50, 100, 50), kind: "line", owner: own, segment: [{ x: 0, y: 50 }, { x: 100, y: 50 }] };
    expect(placing(span([10, 40], [90, 40]), [first])).toMatchObject({ v: 18, side: 1, row: 1, conflicts: 0 });
    const second: Obstacle = { ...box(0, 58, 100, 58), kind: "line", owner: own, segment: [{ x: 0, y: 58 }, { x: 100, y: 58 }] };
    expect(placing(span([10, 40], [90, 40]), [first, second])).toMatchObject({ v: 26, side: 1, row: 2 });
  });

  it("keeps its value off a text, and its line off one too", () => {
    const label: Obstacle = { ...box(40, 51, 60, 56), kind: "text", owner: null };
    expect(placing(span([0, 40], [100, 40]), [label])).toMatchObject({ side: 1, row: 1 });
    // A text beside the span, clear of line, value and extension lines, moves nothing.
    const aside: Obstacle = { ...box(120, 45, 140, 55), kind: "text", owner: null };
    expect(placing(span([0, 40], [100, 40]), [aside])).toMatchObject({ side: 1, row: 0 });
  });

  it("may cross an extension line or a centerline with its line, but not set its value on one", () => {
    const beside: Obstacle = { ...box(20, 38, 20, 80), kind: "extension", owner: own, segment: [{ x: 20, y: 38 }, { x: 20, y: 80 }] };
    expect(placing(span([0, 40], [100, 40]), [beside])).toMatchObject({ row: 0 });
    const through: Obstacle = { ...box(50, 38, 50, 55), kind: "extension", owner: own, segment: [{ x: 50, y: 38 }, { x: 50, y: 55 }] };
    expect(placing(span([0, 40], [100, 40]), [through])).toMatchObject({ row: 1 });
  });

  it("uses every free row of the near side before it runs its extension lines over the part on the far side", () => {
    // Along the top edge: the far side is below, across the whole view.
    const rows = (count: number): Obstacle[] => Array.from({ length: count }, (_, row): Obstacle => {
      const y = 50 + row * 8;
      return { ...box(0, y, 100, y), kind: "line", owner: own, segment: [{ x: 0, y }, { x: 100, y }] };
    });
    expect(placing(span([10, 40], [90, 40]), rows(3))).toMatchObject({ side: 1, row: 3 });
    expect(placing(span([10, 40], [90, 40]), rows(STAND_OFF_ROWS))).toMatchObject({ side: -1, row: 0, conflicts: 0 });
  });

  it("goes to the other side after its first rows when neither side runs over more of the part", () => {
    const edges = { fromEdge: [[20, 0], [20, 40]] as [Vec2, Vec2], toEdge: [[60, 0], [60, 40]] as [Vec2, Vec2] };
    const rows = (count: number): Obstacle[] => Array.from({ length: count }, (_, row): Obstacle => {
      const y = 50 + row * 8;
      return { ...box(0, y, 100, y), kind: "line", owner: own, segment: [{ x: 0, y }, { x: 100, y }] };
    });
    expect(placing(span([20, 20], [60, 20]), rows(3), edges)).toMatchObject({ side: 1, row: 3 });
    expect(placing(span([20, 20], [60, 20]), rows(4), edges)).toMatchObject({ side: -1, row: 0 });
  });

  it("keeps the style's offset from another view's outline, and never runs through it", () => {
    // Another view 20 above: the band between holds a line 10 from both, but not that line's value; below is free.
    const above: Obstacle = { ...box(0, 60, 100, 100), kind: "view", owner: { view: "other" } };
    const edges = { fromEdge: [[20, 0], [20, 40]] as [Vec2, Vec2], toEdge: [[60, 0], [60, 40]] as [Vec2, Vec2] };
    expect(placing(span([20, 20], [60, 20]), [above], edges)).toMatchObject({ side: -1, row: 0, conflicts: 0 });
  });

  it("takes the place that runs into least when there is no free one, and says how much", () => {
    const wall: Obstacle = { ...box(-50, -200, 150, 200), kind: "text", owner: null };
    const placed = placing(span([0, 40], [100, 40]), [wall]);
    expect(placed.conflicts).toBeGreaterThan(0);
    expect(placed).toMatchObject({ side: 1, row: 0 });
  });

  it("counts a row that leaves the paper as taken", () => {
    const inside = Placements.standOff({
      dimension: { frame: span([0, 40], [100, 40]), textWidth: 8, style: STYLE },
      offset: 10, spacing: 8, outline: VIEW, obstacles: [outline], own,
      paper: box(-20, -40, 120, 45),
    })!;
    expect(inside).toMatchObject({ side: -1, row: 0, conflicts: 0 });
  });

  it("gives the same place for the same input, and none for a span of no length", () => {
    const label: Obstacle = { ...box(40, 51, 60, 56), kind: "text", owner: null };
    expect(placing(span([0, 40], [100, 40]), [label])).toEqual(placing(span([0, 40], [100, 40]), [label]));
    expect(Placements.standOff({ dimension: { frame: span([5, 5], [5, 5]), textWidth: 8, style: STYLE }, offset: 10, spacing: 8, outline: VIEW, obstacles: [], own })).toBeNull();
  });
});

describe("Placements.conflicts — what keeps off what", () => {
  const text: Obstacle = { ...box(0, 0, 10, 4), kind: "text", owner: null };
  const line: Obstacle = { ...box(0, 0, 10, 10), kind: "line", owner: null, segment: [{ x: 0, y: 0 }, { x: 10, y: 10 }] };
  const extension: Obstacle = { ...box(5, -10, 5, 10), kind: "extension", owner: null, segment: [{ x: 5, y: -10 }, { x: 5, y: 10 }] };
  const disc: Obstacle = { ...box(-10, -10, 10, 10), kind: "line", owner: null, disc: { center: { x: 0, y: 0 }, radius: 10 } };

  it("keeps a text off a text, further than off a line", () => {
    expect(Placements.conflicts({ texts: [box(11.5, 0, 20, 4)] }, [text])).toBe(1);
    expect(Placements.conflicts({ texts: [box(12.5, 0, 20, 4)] }, [text])).toBe(0);
  });

  it("reads a slanting line as the line, not as its box", () => {
    // In the box's empty corner, well off the diagonal.
    expect(Placements.conflicts({ texts: [box(7, 0, 10, 1.5)] }, [line])).toBe(0);
    expect(Placements.conflicts({ texts: [box(4, 4, 6, 6)] }, [line])).toBe(1);
    expect(Placements.conflicts({ lines: [[{ x: 0, y: 10 }, { x: 10, y: 0 }]] }, [line])).toBe(1);
    expect(Placements.conflicts({ lines: [[{ x: 8, y: 0 }, { x: 10, y: 2 }]] }, [line])).toBe(0);
  });

  it("reads a circle as its disc", () => {
    expect(Placements.conflicts({ texts: [box(8.5, 8.5, 12, 12)] }, [disc])).toBe(0);
    expect(Placements.conflicts({ texts: [box(6, 6, 12, 12)] }, [disc])).toBe(1);
  });

  it("lets a line and a leader cross an extension line, and a leader cross a line", () => {
    const across: [{ x: number; y: number }, { x: number; y: number }] = [{ x: 0, y: 6 }, { x: 10, y: 6 }];
    expect(Placements.conflicts({ lines: [across] }, [extension])).toBe(0);
    expect(Placements.conflicts({ texts: [box(4, 0, 8, 3)] }, [extension])).toBe(1);
    expect(Placements.conflicts({ leaders: [[{ x: 0, y: 10 }, { x: 10, y: 0 }]] }, [line])).toBe(0);
    expect(Placements.conflicts({ leaders: [[{ x: -5, y: 2 }, { x: 15, y: 2 }]] }, [text])).toBe(1);
  });

  it("counts the lines a leader crosses, which tells two free places apart", () => {
    const leader: [{ x: number; y: number }, { x: number; y: number }][] = [[{ x: 0, y: 10 }, { x: 10, y: 0 }]];
    expect(Placements.crossings(leader, [line, text, extension, disc])).toBe(1);
    expect(Placements.crossings([[{ x: 20, y: 0 }, { x: 30, y: 10 }]], [line, text, extension, disc])).toBe(0);
  });

  it("holds a text off its own view's outline unless it is written inside it", () => {
    const view: Obstacle = { ...box(0, 0, 50, 50), kind: "view", owner: "v" };
    expect(Placements.conflicts({ texts: [box(10, 10, 20, 14)] }, [view], { own: "v" })).toBe(1);
    expect(Placements.conflicts({ texts: [box(10, 10, 20, 14)] }, [view], { own: "v", within: true })).toBe(0);
    // On the outline's edge is outside it.
    expect(Placements.conflicts({ texts: [box(50, 10, 60, 14)] }, [view], { own: "v" })).toBe(0);
    // Another view's outline is kept the margin off.
    expect(Placements.conflicts({ texts: [box(55, 10, 60, 14)] }, [view], { own: "w", margin: 10 })).toBe(1);
    expect(Placements.conflicts({ texts: [box(61, 10, 66, 14)] }, [view], { own: "w", margin: 10 })).toBe(0);
  });
});

describe("Placements.choose, slide and nearestFree — the first free place", () => {
  it("takes the first candidate that costs nothing, else the first that costs least", () => {
    expect(Placements.choose(["a", "b", "c"], (name) => (name === "a" ? 2 : 0))).toEqual({ candidate: "b", cost: 0 });
    expect(Placements.choose(["a", "b", "c"], (name) => (name === "a" ? 2 : 1))).toEqual({ candidate: "b", cost: 1 });
  });

  it("slides a box along a line past what is in its way, keeping the gap", () => {
    const taken = [box(0, 0, 50, 30), box(60, 0, 100, 30)];
    // Free where it is.
    expect(Placements.slide(box(0, 50, 40, 80), { x: 1, y: 0 }, taken, null, 10)).toBe(0);
    // On the first box: past it, then past the second, which the gap does not leave room before.
    expect(Placements.slide(box(10, 0, 40, 30), { x: 1, y: 0 }, taken, null, 10)).toBeCloseTo(100, 9);
    expect(Placements.slide(box(10, 0, 40, 30), { x: 0, y: -1 }, taken, null, 10)).toBeCloseTo(40, 9);
    // The first free place is outside the frame: none.
    expect(Placements.slide(box(10, 0, 40, 30), { x: 1, y: 0 }, taken, box(0, 0, 120, 100), 10)).toBeNull();
  });

  it("finds the free place nearest a point, or none", () => {
    const frame = box(0, 0, 100, 100);
    const taken = [box(0, 0, 100, 40)];
    const spot = Placements.nearestFree({ x: 20, y: 20 }, { x: 50, y: 20 }, taken, frame, 10)!;
    expect(spot.y).toBeGreaterThanOrEqual(60);
    expect(Math.abs(spot.x - 50)).toBeLessThanOrEqual(5);
    expect(Placements.nearestFree({ x: 20, y: 70 }, { x: 50, y: 20 }, taken, frame, 10)).toBeNull();
  });

  it("boxes a turned text about the point it is set at", () => {
    expect(Placements.textBox([10, 10], 0, "baseline", 8, 3)).toEqual(box(6, 10, 14, 13));
    expect(Placements.textBox([10, 10], 0, "middle", 8, 3)).toEqual(box(6, 8.5, 14, 11.5));
    const upright = Placements.textBox([10, 10], Math.PI / 2, "baseline", 8, 3);
    expect(upright.min.x).toBeCloseTo(7, 9);
    expect(upright.max.x).toBeCloseTo(10, 9);
    expect(upright.min.y).toBeCloseTo(6, 9);
    expect(upright.max.y).toBeCloseTo(14, 9);
  });
});

describe("OverlapCheck — the check a placed sheet is held to", () => {
  const corners = (b: PlaceBox) => OverlapCheck.corners(b);
  const view = { id: "v", name: "Front", box: box(0, 0, 100, 40) };

  it("passes a sheet where nothing lies on anything", () => {
    expect(OverlapCheck.problems({
      texts: [{ name: "60", corners: corners(box(40, 51, 50, 55)) }, { name: "A–A", corners: corners(box(40, -12, 60, -6)) }],
      views: [view],
      strokes: [{ name: "60", view: "v", a: { x: 0, y: 50 }, b: { x: 100, y: 50 } }],
      hatch: [[{ x: 0, y: 0 }, { x: 40, y: 40 }]],
    })).toEqual([]);
  });

  it("names two texts that overlap, a text on a view, a stroke through another view, and a hatch line through a text", () => {
    const other = { id: "w", name: "Side", box: box(120, 0, 160, 40) };
    const problems = OverlapCheck.problems({
      texts: [
        { name: "60", corners: corners(box(40, 51, 50, 55)) },
        { name: "A", corners: corners(box(48, 53, 54, 58)) },
        { name: "B", corners: corners(box(10, 10, 16, 16)) },
      ],
      views: [view, other],
      strokes: [{ name: "100", view: "v", a: { x: 0, y: 20 }, b: { x: 150, y: 20 } }],
      hatch: [[{ x: 0, y: 0 }, { x: 40, y: 40 }]],
    });
    expect(problems).toEqual([
      "The texts 60 and A overlap.",
      "The text B lies on the view Front.",
      "A stroke of 100 passes through the view Side.",
      "1 hatch line runs through the text B.",
    ]);
  });

  it("lets a text lie over a view it names, and holds nothing the user placed against a view or against another such thing", () => {
    expect(OverlapCheck.problems({
      texts: [
        { name: "B", corners: corners(box(10, 10, 16, 16)), over: ["v"] },
        { name: "40", corners: corners(box(30, 10, 40, 14)), pinned: true },
        { name: "41", corners: corners(box(32, 11, 42, 15)), pinned: true },
      ],
      views: [view],
      strokes: [{ name: "40", view: "w", a: { x: 0, y: 20 }, b: { x: 150, y: 20 }, pinned: true }],
      hatch: [],
    })).toEqual([]);
    // But a hatch keeps off a pinned text too, and what nobody placed keeps off a pinned one.
    expect(OverlapCheck.problems({
      texts: [{ name: "40", corners: corners(box(30, 10, 40, 14)), pinned: true }, { name: "C", corners: corners(box(38, 12, 44, 18)), over: ["v"] }],
      views: [view],
      strokes: [],
      hatch: [[{ x: 0, y: 12 }, { x: 100, y: 12 }]],
    })).toEqual(["The texts 40 and C overlap.", "1 hatch line runs through the text 40."]);
  });

  it("reads a turned text as it is turned: boxes that overlap are not texts that do", () => {
    // Two texts lying along parallel diagonals, three millimetres apart.
    const turned = (x: number, y: number) => [{ x, y }, { x: x + 10, y: y + 10 }, { x: x + 8, y: y + 12 }, { x: x - 2, y: y + 2 }];
    expect(OverlapCheck.polygonsOverlap(turned(0, 0), turned(5, 0))).toBe(false);
    expect(OverlapCheck.polygonsOverlap(turned(0, 0), turned(1, 0))).toBe(true);
    expect(OverlapCheck.segmentInside({ x: -5, y: 6 }, { x: 15, y: 6 }, turned(0, 0))).not.toBeNull();
    expect(OverlapCheck.segmentInside({ x: 6, y: 0 }, { x: 15, y: 0 }, turned(0, 0))).toBeNull();
  });
});
