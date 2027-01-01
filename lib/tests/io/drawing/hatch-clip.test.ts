// The pure halves of section, detail, cropped and broken views: a
// B-spline's stretch, a drawing cut to a circle or a rectangle, the lines
// of a hatch, and the paper a broken view's points land on.

import { describe, it, expect } from "vitest";
import { Curves, DrawingClip, Hatches, Sheets } from "../../../io/drawing/index.js";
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

describe("DrawingClip — a drawing cut to a rectangle, and without a strip", () => {
  const rectangle = { min: { x: 0, y: 0 }, max: { x: 10, y: 6 } };
  const within = (curves: Curve2D[], slack = 1e-9) => curves.flatMap((curve) => Curves.sample(curve, 64)).every((point) => DrawingClip.outside(rectangle, point) <= slack);

  it("cuts every kind of curve where it crosses a side, and keeps what it is", () => {
    const line = DrawingClip.curve({ kind: "line", a: { x: -5, y: 3 }, b: { x: 15, y: 3 } }, rectangle, 1e-9);
    expect(line).toEqual([{ kind: "line", a: { x: 0, y: 3 }, b: { x: 10, y: 3 } }]);
    expect(DrawingClip.curve({ kind: "line", a: { x: -5, y: 9 }, b: { x: 15, y: 9 } }, rectangle, 1e-9)).toEqual([]);
    // A line inside is kept from end to end, with the very points it had.
    const kept: Extract<Curve2D, { kind: "line" }> = { kind: "line", a: { x: 2, y: 1 }, b: { x: 8, y: 5 } };
    const [same] = DrawingClip.curve(kept, rectangle, 1e-9) as Extract<Curve2D, { kind: "line" }>[];
    expect(same.a).toBe(kept.a);
    expect(same.b).toBe(kept.b);

    // A circle about a corner: the quarter inside.
    const quarter = DrawingClip.curve({ kind: "circle", center: { x: 0, y: 0 }, radius: 4 }, rectangle, 1e-9);
    expect(quarter).toHaveLength(1);
    expect(quarter[0]).toMatchObject({ kind: "arc", radius: 4 });
    const arc = quarter[0] as Extract<Curve2D, { kind: "arc" }>;
    expect(arc.start).toBeCloseTo(0, 9);
    expect(arc.end - arc.start).toBeCloseTo(Math.PI / 2, 9);
    // A circle wholly inside is the same circle; one that pokes out on two sides is two arcs.
    const whole: Curve2D = { kind: "circle", center: { x: 5, y: 3 }, radius: 2 };
    expect(DrawingClip.curve(whole, rectangle, 1e-9)[0]).toBe(whole);
    const poking = DrawingClip.curve({ kind: "circle", center: { x: 5, y: 3 }, radius: 3.5 }, rectangle, 1e-9);
    expect(poking).toHaveLength(2);
    expect(within(poking)).toBe(true);

    const ellipse = DrawingClip.curve({ kind: "ellipse", center: { x: 5, y: 6 }, major: { x: 4, y: 0 }, ratio: 0.5, start: 0, end: 2 * Math.PI }, rectangle, 1e-9);
    expect(ellipse).toHaveLength(1);
    expect(ellipse[0].kind).toBe("ellipse");
    expect(within(ellipse)).toBe(true);
    const spline = DrawingClip.curve(cubic, { min: { x: 10, y: -100 }, max: { x: 30, y: 100 } }, 1e-9);
    expect(spline).toHaveLength(1);
    const [from, to] = Curves.endpoints(spline[0])!;
    expect(from.x).toBeCloseTo(10, 9);
    expect(to.x).toBeCloseTo(30, 9);
  });

  it("gives a drawing the box of the rectangle where the drawing reaches it", () => {
    const drawing: Drawing2D = {
      unit: "mm",
      entities: [
        { layer: "sharp", curve: { kind: "line", a: { x: -5, y: 3 }, b: { x: 7, y: 3 } }, sources: [{ body: 0, sub: { type: "edge", index: 4 } }] },
        { layer: "sharp", curve: { kind: "line", a: { x: 20, y: 0 }, b: { x: 20, y: 5 } } },
      ],
      bounds: { min: { x: -5, y: 0 }, max: { x: 20, y: 5 } },
      warnings: [],
    };
    const cut = DrawingClip.shape(drawing, rectangle, 1e-9);
    expect(cut.entities).toEqual([{ layer: "sharp", curve: { kind: "line", a: { x: 0, y: 3 }, b: { x: 7, y: 3 } }, sources: [{ body: 0, sub: { type: "edge", index: 4 } }] }]);
    expect(cut.bounds).toEqual({ min: { x: 0, y: 0 }, max: { x: 10, y: 5 } });
  });

  it("takes a strip out: each curve that crosses it is two, the stretch before it first, and the bounds stay", () => {
    const drawing: Drawing2D = {
      unit: "mm",
      entities: [
        { layer: "sharp", curve: { kind: "line", a: { x: 0, y: 1 }, b: { x: 30, y: 1 } } },
        { layer: "sharp", curve: { kind: "circle", center: { x: 15, y: 0 }, radius: 2 } },
        { layer: "sharp", curve: { kind: "circle", center: { x: 10, y: 0 }, radius: 2 } },
      ],
      bounds: { min: { x: 0, y: -2 }, max: { x: 30, y: 2 } },
      warnings: [],
    };
    const broken = DrawingClip.strip(drawing, "x", 10, 20, 1e-9);
    expect(broken.entities.map((entity) => entity.curve.kind)).toEqual(["line", "line", "arc"]);
    expect(broken.entities[0].curve).toEqual({ kind: "line", a: { x: 0, y: 1 }, b: { x: 10, y: 1 } });
    expect(broken.entities[1].curve).toEqual({ kind: "line", a: { x: 20, y: 1 }, b: { x: 30, y: 1 } });
    // The half of the circle on the strip's edge that lies before it.
    const half = broken.entities[2].curve as Extract<Curve2D, { kind: "arc" }>;
    expect(half.end - half.start).toBeCloseTo(Math.PI, 9);
    expect(Curves.sample(half, 16).every((point) => point.x <= 10 + 1e-9)).toBe(true);
    expect(broken.bounds).toEqual(drawing.bounds);
  });
});

describe("Hatches.lines — kept to a rectangle, and to several shapes at once", () => {
  it("ends its lines on the rectangle's sides, and inside every shape of a list", () => {
    const area: Pick<SheetHatch, "outer" | "holes" | "pattern" | "origin"> = {
      outer: [{ kind: "polyline", points: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }], closed: true }],
      holes: [],
      pattern: { angle: 45, spacing: 2 },
      origin: { x: 0, y: 0 },
    };
    const box = { min: { x: 4, y: 6 }, max: { x: 12, y: 18 } };
    const boxed = Hatches.lines({ ...area, clip: box });
    expect(boxed.length).toBeGreaterThan(5);
    expect(boxed.flat().every((end) => DrawingClip.outside(box, end) <= 1e-9)).toBe(true);
    expect(boxed.flat().every((end) => Math.abs(DrawingClip.outside(box, end)) <= 1e-9)).toBe(true);

    const circle = { center: { x: 12, y: 12 }, radius: 5 };
    const both = Hatches.lines({ ...area, clip: [box, circle] });
    expect(both.length).toBeGreaterThan(2);
    expect(both.length).toBeLessThan(boxed.length);
    expect(both.flat().every((end) => DrawingClip.outside(box, end) <= 1e-9 && DrawingClip.outside(circle, end) <= 1e-9)).toBe(true);
  });
});

describe("Sheets — the paper of a broken view", () => {
  const view = {
    drawing: { unit: "mm", entities: [], bounds: { min: { x: 0, y: -5 }, max: { x: 100, y: 5 } }, warnings: [] } as Drawing2D,
    scale: { paper: 1, model: 2 },
    at: { x: 10, y: 50 },
    breaks: [{ axis: "x" as const, from: 20, to: 60, gap: 4 }, { axis: "x" as const, from: 80, to: 90, gap: 1 }],
  };

  it("closes each strip up to its gap: before it nothing moves, inside it lands in the gap, after it moves in", () => {
    expect(Sheets.toPaper(view, { x: 10, y: 2 })).toEqual({ x: 15, y: 51 });
    expect(Sheets.toPaper(view, { x: 20, y: 0 }).x).toBe(20);
    expect(Sheets.toPaper(view, { x: 40, y: 0 }).x).toBe(22);
    expect(Sheets.toPaper(view, { x: 60, y: 0 }).x).toBe(24);
    // 70 at half size is 35 from the origin; the first strip took 20 of paper and gave 4 back.
    expect(Sheets.toPaper(view, { x: 70, y: 0 }).x).toBe(10 + 35 - 16);
    expect(Sheets.toPaper(view, { x: 100, y: 0 }).x).toBe(10 + 50 - 16 - 4);
    expect(Sheets.bounds(view)).toEqual({ min: { x: 10, y: 47.5 }, max: { x: 40, y: 52.5 } });
    for (const x of [-5, 10, 20, 33, 60, 75, 80, 86, 90, 100]) {
      const back = Sheets.toDrawing(view, Sheets.toPaper(view, { x, y: 1 }));
      expect(back.x).toBeCloseTo(x, 9);
      expect(back.y).toBeCloseTo(1, 12);
    }
  });

  it("moves a curve as a whole, by the side of the breaks it is on, and leaves a view with no break as it was", () => {
    const circle: Curve2D = { kind: "circle", center: { x: 70, y: 0 }, radius: 4 };
    expect(Sheets.curve(view, circle)).toEqual({ kind: "circle", center: { x: 29, y: 50 }, radius: 2 });
    const { breaks: _breaks, ...whole } = view;
    expect(Sheets.curve(whole, circle)).toEqual({ kind: "circle", center: { x: 45, y: 50 }, radius: 2 });
    expect(Sheets.moved(view, { x: 95, y: 0 })).toEqual({ x: -20, y: 0 });
    expect(Sheets.moved(whole, { x: 95, y: 0 })).toEqual({ x: 0, y: 0 });
  });
});

describe("Hatches.lines — left out round a text that lies on the hatch", () => {
  const area: Pick<SheetHatch, "outer" | "holes" | "pattern" | "origin"> = {
    outer: [{ kind: "polyline", points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 20 }, { x: 0, y: 20 }], closed: true }],
    holes: [],
    pattern: { angle: 45, spacing: 2 },
    origin: { x: 0, y: 0 },
  };
  const length = (lines: [Vec2, Vec2][]) => lines.reduce((sum, [a, b]) => sum + Math.hypot(b.x - a.x, b.y - a.y), 0);

  it("stops each line at the gap's side and starts it again at the far one, and leaves the rest as it was", () => {
    const whole = Hatches.lines(area);
    const gap: Vec2[] = [{ x: 10, y: 8 }, { x: 22, y: 8 }, { x: 22, y: 13 }, { x: 10, y: 13 }];
    const broken = Hatches.lines({ ...area, gaps: [gap] });
    // No stretch of a line inside the gap: the middle of every piece is outside it, and every end is on its side or outside.
    const inside = (point: Vec2) => point.x > 10 + 1e-9 && point.x < 22 - 1e-9 && point.y > 8 + 1e-9 && point.y < 13 - 1e-9;
    expect(broken.some(([a, b]) => inside({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }))).toBe(false);
    expect(broken.flat().some(inside)).toBe(false);
    // More pieces, shorter together — by what the whole lines had inside the gap, which a hatch kept to the gap measures.
    expect(broken.length).toBeGreaterThan(whole.length);
    expect(length(whole) - length(broken)).toBeCloseTo(length(Hatches.lines({ ...area, clip: { min: gap[0], max: gap[2] } })), 9);
    // A gap the hatch does not reach changes nothing; neither does the way its corners turn.
    expect(Hatches.lines({ ...area, gaps: [[{ x: 50, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 5 }, { x: 50, y: 5 }]] })).toEqual(whole);
    expect(Hatches.lines({ ...area, gaps: [[...gap].reverse()] })).toEqual(broken);
  });

  it("follows a gap that is turned, as the box of a text lying along a slanting line is", () => {
    // A box 12 by 4 about (20, 10), turned 30 degrees.
    const [cos, sin] = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)];
    const corner = (u: number, v: number): Vec2 => ({ x: 20 + u * cos - v * sin, y: 10 + u * sin + v * cos });
    const gap = [corner(-6, -2), corner(6, -2), corner(6, 2), corner(-6, 2)];
    const broken = Hatches.lines({ ...area, gaps: [gap] });
    const within = (point: Vec2) => {
      const [u, v] = [(point.x - 20) * cos + (point.y - 10) * sin, -(point.x - 20) * sin + (point.y - 10) * cos];
      return Math.abs(u) < 6 - 1e-9 && Math.abs(v) < 2 - 1e-9;
    };
    expect(broken.some(([a, b]) => within({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }))).toBe(false);
    expect(broken.length).toBeGreaterThan(Hatches.lines(area).length);
  });
});
