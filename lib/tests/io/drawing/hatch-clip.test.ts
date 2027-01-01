// The pure halves of section and detail views: a B-spline's stretch, a
// drawing cut to a circle, and the lines of a hatch.

import { describe, it, expect } from "vitest";
import { Curves, DrawingClip, Hatches } from "../../../io/drawing/index.js";
import type { Curve2D, Drawing2D, SheetHatch, Vec2 } from "../../../io/drawing/index.js";
import { BSplineCurve2D } from "../../../io/drawing/bspline.js";

type BSpline = Extract<Curve2D, { kind: "bspline" }>;

const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

/** A cubic with an inner knot, and the same poles weighted: a rational one. */
const cubic: BSpline = {
  kind: "bspline",
  degree: 3,
  knots: [0, 0, 0, 0, 0.4, 1, 1, 1, 1],
  poles: [{ x: 0, y: 0 }, { x: 10, y: 20 }, { x: 25, y: -5 }, { x: 40, y: 15 }, { x: 50, y: 0 }],
};
const rational: BSpline = { ...cubic, weights: [1, 2, 0.5, 3, 1] };

describe("BSplineCurve2D.trimmed — a stretch of a spline is the same points", () => {
  for (const [name, curve] of [["a cubic", cubic], ["a rational cubic", rational]] as const) {
    it(`${name}: between two parameters, across a knot, and from an end`, () => {
      for (const [from, to] of [[0.1, 0.3], [0.2, 0.9], [0, 0.4], [0.4, 1], [0.35, 0.45], [0, 1]]) {
        const piece = BSplineCurve2D.trimmed(curve, from, to);
        expect(BSplineCurve2D.invalidReason(piece)).toBeNull();
        expect(BSplineCurve2D.domain(piece)).toEqual([from, to]);
        for (let i = 0; i <= 20; i++) {
          const t = from + ((to - from) * i) / 20;
          expect(distance(BSplineCurve2D.evaluate(piece, t), BSplineCurve2D.evaluate(curve, t))).toBeLessThan(1e-12);
        }
        expect(piece.weights === undefined).toBe(curve.weights === undefined);
      }
    });
  }

  it("refuses a stretch of no length", () => {
    expect(() => BSplineCurve2D.trimmed(cubic, 0.5, 0.5)).toThrow(/from a parameter to a larger one/);
  });
});

describe("DrawingClip.circle — a drawing cut to a circle", () => {
  const circle = { center: { x: 10, y: 5 }, radius: 8 };
  const clip = (curve: Curve2D) => DrawingClip.curve(curve, circle, 1e-7);
  const inside = (curve: Curve2D) => Curves.sample(curve, 200).every((point) => distance(point, circle.center) <= circle.radius + 1e-9);
  const onCircle = (point: Vec2) => Math.abs(distance(point, circle.center) - circle.radius) < 1e-9;

  it("keeps a line's stretch inside, each new end on the circle", () => {
    expect(clip({ kind: "line", a: { x: -20, y: 5 }, b: { x: 40, y: 5 } })).toEqual([{ kind: "line", a: { x: 2, y: 5 }, b: { x: 18, y: 5 } }]);
    // An end inside stays the curve's own end.
    const [half] = clip({ kind: "line", a: { x: 10, y: 5 }, b: { x: 40, y: 5 } });
    expect(half).toEqual({ kind: "line", a: { x: 10, y: 5 }, b: { x: 18, y: 5 } });
    expect(clip({ kind: "line", a: { x: -20, y: 14 }, b: { x: 40, y: 14 } })).toEqual([]);
    const whole: Curve2D = { kind: "line", a: { x: 8, y: 4 }, b: { x: 12, y: 7 } };
    expect(clip(whole)).toEqual([whole]);
  });

  it("keeps a circle whole, drops it, or leaves the one arc inside", () => {
    const small: Curve2D = { kind: "circle", center: { x: 11, y: 5 }, radius: 2 };
    expect(clip(small)).toEqual([small]);
    expect(clip({ kind: "circle", center: { x: 40, y: 5 }, radius: 2 })).toEqual([]);
    // Round the clip circle, never reaching in.
    expect(clip({ kind: "circle", center: { x: 10, y: 5 }, radius: 20 })).toEqual([]);
    const [arc] = clip({ kind: "circle", center: { x: 18, y: 5 }, radius: 4 });
    expect(arc).toMatchObject({ kind: "arc", center: { x: 18, y: 5 }, radius: 4 });
    expect(inside(arc)).toBe(true);
    expect(Curves.endpoints(arc)!.every(onCircle)).toBe(true);
    // The part of it towards the clip circle's centre: through (14, 5).
    expect(Curves.sample(arc, 2)[1].x).toBeCloseTo(14, 9);
  });

  it("cuts an arc that enters twice into two arcs of the same circle", () => {
    // A circle round a point on the clip circle's rim, open towards the clip circle's middle: what is inside lies on both sides of the gap.
    const open: Curve2D = { kind: "arc", center: { x: 18, y: 5 }, radius: 4, start: Math.PI + 0.2, end: 3 * Math.PI - 0.2 };
    const pieces = clip(open);
    expect(pieces).toHaveLength(2);
    expect(pieces.every((piece) => piece.kind === "arc" && inside(piece))).toBe(true);
    const sweep = (curve: Curve2D) => (curve as { start: number; end: number }).end - (curve as { start: number }).start;
    const [whole] = clip({ kind: "circle", center: { x: 18, y: 5 }, radius: 4 });
    expect(pieces.reduce((sum, piece) => sum + sweep(piece), 0)).toBeCloseTo(sweep(whole) - 0.4, 9);
  });

  it("cuts an ellipse and a spline into stretches of themselves that end on the circle", () => {
    const ellipse: Curve2D = { kind: "ellipse", center: { x: 10, y: 5 }, major: { x: 12, y: 3 }, ratio: 0.4, start: 0, end: 2 * Math.PI };
    const pieces = clip(ellipse);
    // A long ellipse through the circle's middle sticks out at both ends: two stretches, one of them over the seam.
    expect(pieces).toHaveLength(2);
    for (const piece of pieces) {
      expect(piece).toMatchObject({ kind: "ellipse", center: ellipse.center, major: ellipse.major, ratio: 0.4 });
      expect(inside(piece)).toBe(true);
      expect(Curves.endpoints(piece)!.every(onCircle)).toBe(true);
      const { start, end } = piece as { start: number; end: number };
      expect(start).toBeGreaterThanOrEqual(0);
      expect(start).toBeLessThan(2 * Math.PI);
      expect(end).toBeGreaterThan(start);
    }

    const spline: BSpline = { ...cubic, poles: cubic.poles.map((pole) => ({ x: pole.x - 10, y: pole.y })) };
    const stretches = clip(spline);
    expect(stretches.length).toBeGreaterThan(0);
    for (const stretch of stretches) {
      expect(stretch.kind).toBe("bspline");
      expect(inside(stretch)).toBe(true);
      const [t0, t1] = BSplineCurve2D.domain(stretch as BSpline);
      // The very curve: a point of the stretch is the spline's point at the same parameter.
      expect(distance(BSplineCurve2D.evaluate(stretch as BSpline, (t0 + t1) / 2), BSplineCurve2D.evaluate(spline, (t0 + t1) / 2))).toBeLessThan(1e-12);
      for (const end of Curves.endpoints(stretch)!) {
        expect(onCircle(end) || distance(end, spline.poles[0]) < 1e-12 || distance(end, spline.poles[4]) < 1e-12).toBe(true);
      }
    }
  });

  it("cuts a polyline into runs", () => {
    const runs = clip({ kind: "polyline", points: [{ x: -20, y: 5 }, { x: 10, y: 5 }, { x: 10, y: 40 }, { x: 40, y: 40 }], closed: false });
    expect(runs).toEqual([{ kind: "polyline", points: [{ x: 2, y: 5 }, { x: 10, y: 5 }, { x: 10, y: 13 }], closed: false }]);
  });

  it("cuts a drawing entity by entity, with its layers and sources, and gives it the circle's box", () => {
    const drawing: Drawing2D = {
      unit: "mm",
      entities: [
        { layer: "sharp", curve: { kind: "line", a: { x: -20, y: 5 }, b: { x: 40, y: 5 } }, sources: [{ body: 0, sub: { type: "edge", index: 3 } }] },
        { layer: "hidden-sharp", curve: { kind: "line", a: { x: -20, y: 30 }, b: { x: 40, y: 30 } } },
        { layer: "outline", curve: { kind: "circle", center: { x: 11, y: 5 }, radius: 2 } },
      ],
      bounds: { min: { x: -20, y: 3 }, max: { x: 40, y: 30 } },
      warnings: [],
      regions: [{ outer: [{ kind: "circle", center: { x: 0, y: 0 }, radius: 50 }], holes: [] }],
    };
    const cut = DrawingClip.circle(drawing, circle, 1e-7);
    expect(cut.entities).toEqual([
      { layer: "sharp", curve: { kind: "line", a: { x: 2, y: 5 }, b: { x: 18, y: 5 } }, sources: [{ body: 0, sub: { type: "edge", index: 3 } }] },
      { layer: "outline", curve: { kind: "circle", center: { x: 11, y: 5 }, radius: 2 } },
    ]);
    expect(cut.bounds).toEqual({ min: { x: 2, y: -3 }, max: { x: 18, y: 13 } });
    expect(cut.regions).toBe(drawing.regions);
    expect(drawing.entities).toHaveLength(3);
  });
});

describe("Hatches — the lines of a hatch", () => {
  const square: Curve2D[] = [
    { kind: "line", a: { x: 0, y: 0 }, b: { x: 20, y: 0 } },
    { kind: "line", a: { x: 20, y: 0 }, b: { x: 20, y: 20 } },
    // Stored the other way round: a loop is followed by its ends, not by how each curve is kept.
    { kind: "line", a: { x: 0, y: 20 }, b: { x: 20, y: 20 } },
    { kind: "line", a: { x: 0, y: 20 }, b: { x: 0, y: 0 } },
  ];
  const hole: Curve2D[] = [{ kind: "circle", center: { x: 10, y: 10 }, radius: 5 }];
  const hatch = (over: Partial<SheetHatch> = {}): SheetHatch => ({ kind: "hatch", layer: "hatch", outer: square, holes: [hole], pattern: { angle: 0, spacing: 2 }, origin: { x: 0, y: 1 }, ...over });

  it("measures an area with curved borders: the outer loop less its holes", () => {
    expect(Hatches.polygon(square)).toEqual([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }]);
    expect(Hatches.area({ outer: square, holes: [] })).toBe(400);
    expect(Hatches.area({ outer: square, holes: [hole] }, 1e-7)).toBeCloseTo(400 - 25 * Math.PI, 4);
    // A loop of two arcs and two lines: a slot 20 long between centres, 10 wide.
    const slot: Curve2D[] = [
      { kind: "line", a: { x: 0, y: -5 }, b: { x: 20, y: -5 } },
      { kind: "arc", center: { x: 20, y: 0 }, radius: 5, start: 1.5 * Math.PI, end: 2.5 * Math.PI },
      { kind: "line", a: { x: 20, y: 5 }, b: { x: 0, y: 5 } },
      { kind: "arc", center: { x: 0, y: 0 }, radius: 5, start: 0.5 * Math.PI, end: 1.5 * Math.PI },
    ];
    expect(Hatches.area({ outer: slot, holes: [] }, 1e-7)).toBeCloseTo(200 + 25 * Math.PI, 4);
  });

  it("draws level lines through its origin, a spacing apart, broken where they cross a hole", () => {
    const lines = Hatches.lines(hatch());
    // At y = 1, 3, …, 19; the ones from 7 to 13 cross the hole (5 to 15) and are two pieces each, the ones that only touch it stay whole.
    expect([...new Set(lines.map(([a]) => a.y))]).toEqual([1, 3, 5, 7, 9, 11, 13, 15, 17, 19]);
    expect(lines).toHaveLength(10 + 4);
    expect(lines.every(([a, b]) => a.y === b.y && a.x < b.x)).toBe(true);
    const across = lines.filter(([a]) => a.y === 9);
    const reach = Math.sqrt(25 - 1);
    expect(across[0][0].x).toBe(0);
    expect(across[0][1].x).toBeCloseTo(10 - reach, 2);
    expect(across[1][0].x).toBeCloseTo(10 + reach, 2);
    expect(across[1][1].x).toBe(20);
    // What is drawn is what the area and the spacing give: the lines' lengths times the spacing is the area, nearly.
    const drawn = lines.reduce((sum, [a, b]) => sum + distance(a, b), 0) * 2;
    expect(Math.abs(drawn - (400 - 25 * Math.PI))).toBeLessThan(10);
  });

  it("turns with its angle, keeps a line through its origin, and stays inside its clip", () => {
    const turned = Hatches.lines(hatch({ holes: [], pattern: { angle: 45, spacing: 3 }, origin: { x: 7, y: 7 } }));
    for (const [a, b] of turned) {
      expect(b.y - a.y).toBeCloseTo(b.x - a.x, 9);
      // A whole number of spacings from the line through the origin.
      const off = ((a.y - 7) - (a.x - 7)) / Math.SQRT2 / 3;
      expect(Math.abs(off - Math.round(off))).toBeLessThan(1e-9);
    }
    expect(turned.some(([a, b]) => distance(a, { x: 0, y: 0 }) < 1e-9 && distance(b, { x: 20, y: 20 }) < 1e-9)).toBe(true);

    const clip = { center: { x: 10, y: 10 }, radius: 6 };
    const clipped = Hatches.lines(hatch({ holes: [], clip }));
    expect(clipped.length).toBeGreaterThan(3);
    expect(clipped.flat().every((end) => distance(end, clip.center) <= 6 + 1e-9)).toBe(true);
    expect(clipped.every(([a, b]) => Math.abs(distance(a, clip.center) - 6) < 1e-9 && Math.abs(distance(b, clip.center) - 6) < 1e-9)).toBe(true);
  });

  it("refuses a pattern that is none", () => {
    expect(() => Hatches.lines(hatch({ pattern: { angle: 45, spacing: 0 } }))).toThrow(/positive spacing/);
  });
});
