// Auxiliary views, cropped views, rectangular details and broken views,
// rendered end to end from `*.drawing.js` files of the block and the shaft
// fixtures: what each shows, where it is, dimensions with the model's own
// values, the rows a panel reads, the view cache, and the pages as SVG and
// DXF.
//
// The pages are held as golden files; regenerate with
// `npx vitest run lib/tests/drawing/auxiliary-crop-break.test.ts -u` only
// when a change to the output is meant.

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { BrowserEngineHost } from "../../browser/index.js";
import { BREAK_LAYER, Curves, DrawingClip, DxfReader, DxfWriter, Hatches, SECTION_LAYER, Sheets, SvgWriter } from "../../io/drawing/index.js";
import type { ClipShape, Curve2D, Sheet, SheetHatch, SheetView, Vec2 } from "../../io/drawing/index.js";
import { ViewCache } from "../../features/drawing/view-cache.js";
import { PROJECTED_VIEW_GAP_MM } from "../../features/drawing/view.js";
import { SheetFurniture } from "../../features/drawing/sheet-furniture.js";
import type { DrawingRender } from "../../rendering/drawing-scene.js";
import { SiteFonts } from "../io/drawing/site-fonts.js";
import { ViewMapping } from "../../drafting/view-mapping.js";
import { ViewSession, curvesOf, entitiesOf, errorsOf, hatchesOf, pageOf, regionArea, rendered, rowNamed, sessionOf, textsOf, viewOf } from "./view-session.js";

const fonts = new SiteFonts();
const clock = SheetFurniture.today;

beforeAll(async () => {
  await new BrowserEngineHost().init();
  await fonts.use();
  SheetFurniture.today = () => "2026-12-31";
});

afterAll(() => {
  fonts.restore();
  SheetFurniture.today = clock;
});

beforeEach(() => {
  ViewCache.shared.clear();
  ViewCache.shared.resetStats();
});

/** Points along every curve of a view's drawing. */
const pointsOf = (view: SheetView): Vec2[] => view.drawing.entities.flatMap(({ curve }) => Curves.sample(curve, 24));
const inside = (shape: ClipShape, points: Vec2[], slack = 1e-6) => points.every((point) => DrawingClip.outside(shape, point) <= slack);
const ROOT_HALF = Math.SQRT1_2;

describe("an auxiliary view", () => {
  const body = (modifiers = "") => `
    sheet('A3', { standard: 'asme' });
    const front = view(block, 'front').at(120, 90).name('Front');
    const ramp = auxiliaryView(front, front.feature('Body').sideFaces(3))${modifiers}.name('Ramp');
    dimension(ramp.feature('Body').startFaces(), ramp.feature('Body').endFaces()).name('Width');
    dimension(ramp.feature('Body').sideEdges(4), ramp.feature('Body').sideEdges(5)).name('Slope');
    dimension(ramp.feature('Body').startEdges(4)).name('Edge');
  `;

  it("looks square at the edge: the ramp is seen from the front, at its true size", async () => {
    const drawing = await rendered(body());
    expect(errorsOf(drawing)).toEqual([]);
    const ramp = viewOf(drawing, "Ramp");
    // The ramp's own normal, up and to the right in the front view: the viewer stands outside the part.
    expect(ramp.view.normal[0]).toBeCloseTo(ROOT_HALF, 12);
    expect(ramp.view.normal[1]).toBeCloseTo(0, 12);
    expect(ramp.view.normal[2]).toBeCloseTo(ROOT_HALF, 12);
    // The ramp runs 18 along and 18 up, and is 60 wide: both are stated as the model has them.
    expect(rowNamed(drawing, "Slope").dimension!.value).toBeCloseTo(Math.hypot(18, 18), 9);
    expect(rowNamed(drawing, "Slope").dimension).toMatchObject({ text: "25.46" });
    expect(rowNamed(drawing, "Width").dimension!.value).toBeCloseTo(60, 9);
    expect(rowNamed(drawing, "Width").dimension).toMatchObject({ text: "60" });
    // The ramp's sloping edge lies in the view's plane: no warning that the view draws it shorter.
    expect(rowNamed(drawing, "Edge").dimension!.value).toBeCloseTo(Math.hypot(18, 18), 9);
    expect(rowNamed(drawing, "Edge").warnings).toEqual([]);
    // The ramp itself is drawn as the rectangle it is: its two long edges, 60 long, lie as far apart as the ramp is long.
    const long = ramp.drawing.entities.map(({ curve }) => curve).filter((curve): curve is Extract<Curve2D, { kind: "line" }> => curve.kind === "line")
      .filter((line) => Math.abs(Math.hypot(line.b.x - line.a.x, line.b.y - line.a.y) - 60) < 1e-6);
    const apart = (one: Extract<Curve2D, { kind: "line" }>, other: Extract<Curve2D, { kind: "line" }>) =>
      Math.abs((other.a.x - one.a.x) * (one.b.y - one.a.y) - (other.a.y - one.a.y) * (one.b.x - one.a.x)) / 60;
    expect(long.some((one) => long.some((other) => Math.abs(apart(one, other) - Math.hypot(18, 18)) < 1e-6))).toBe(true);
  });

  it("is lined up with its parent square to the edge, on the side the sheet's projection gives, and its row tells the edge", async () => {
    const drawing = await rendered(body());
    const [front, ramp] = [viewOf(drawing, "Front"), viewOf(drawing, "Ramp")];
    const row = rowNamed(drawing, "Ramp");
    expect(row).toMatchObject({ kind: "auxiliary-view", status: "ok", properties: { aligned: true, parent: rowNamed(drawing, "Front").id, scale: [1, 1] } });
    expect(row.auxiliary).toMatchObject({
      parent: rowNamed(drawing, "Front").id,
      edge: [{ kind: "reference", reference: "feature('Body').sideFaces(3)" }],
      flip: false,
      line: { model: [[58, 12], [40, 30]], paper: [[178, 102], [160, 120]] },
    });
    expect(row.auxiliary!.sight![0]).toBeCloseTo(-ROOT_HALF, 12);
    expect(row.auxiliary!.sight![1]).toBeCloseTo(-ROOT_HALF, 12);
    // Third angle: the view sits on the side it is seen from — up and to the right, along the ramp's normal.
    const [dx, dy] = [ramp.at.x - front.at.x, ramp.at.y - front.at.y];
    expect(dx).toBeCloseTo(dy, 9);
    expect(dx).toBeGreaterThan(0);
    // A gap of 20 mm between the two boxes, measured along that line.
    const own = Sheets.bounds(ramp)!;
    const box = Sheets.bounds(front)!;
    const reach = (point: Vec2) => (point.x + point.y) * ROOT_HALF;
    const corners = (bounds: { min: Vec2; max: Vec2 }) => [bounds.min, bounds.max, { x: bounds.min.x, y: bounds.max.y }, { x: bounds.max.x, y: bounds.min.y }];
    expect(Math.min(...corners(own).map(reach)) - Math.max(...corners(box).map(reach))).toBeCloseTo(PROJECTED_VIEW_GAP_MM, 9);
  });

  it("moves along that line with .at(), anywhere once .aligned(false) frees it, and looks the other way flipped", async () => {
    const moved = await rendered(body(".at(300, 0)"));
    const [front, ramp] = [viewOf(moved, "Front"), viewOf(moved, "Ramp")];
    expect(ramp.at.x - front.at.x).toBeCloseTo(ramp.at.y - front.at.y, 9);
    expect(ramp.at.x).toBeCloseTo(120 + (300 - 120 + (0 - 90)) / 2, 9);

    const freed = await rendered(body(".aligned(false).at(300, 200)"));
    expect(viewOf(freed, "Ramp").at).toEqual({ x: 300, y: 200 });
    expect(rowNamed(freed, "Ramp").properties).toMatchObject({ aligned: false, own: { aligned: true, at: true } });

    const flipped = await rendered(body(".flip()"));
    const other = viewOf(flipped, "Ramp");
    expect(rowNamed(flipped, "Ramp").auxiliary).toMatchObject({ flip: true });
    expect(other.view.normal[0]).toBeCloseTo(-ROOT_HALF, 12);
    expect(other.view.normal[2]).toBeCloseTo(-ROOT_HALF, 12);
    // From underneath, on the other side of the parent.
    expect(other.at.x).toBeLessThan(viewOf(flipped, "Front").at.x);
    // The width is the same seen from either side.
    expect(rowNamed(flipped, "Width").dimension).toMatchObject({ text: "60" });
  });

  it("takes two points for the edge, seen to the left of the line from the first to the second", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const front = view(block, 'front').at(250, 215).name('Front');
      auxiliaryView(front, [58, 12], [40, 30]).name('Two points');
      auxiliaryView(front, front.feature('Body').sideFaces(3)).name('Reference');
    `);
    expect(errorsOf(drawing)).toEqual([]);
    const [points, reference] = [viewOf(drawing, "Two points"), viewOf(drawing, "Reference")];
    expect(rowNamed(drawing, "Two points").auxiliary).toMatchObject({ edge: [{ kind: "point", at: [58, 12] }, { kind: "point", at: [40, 30] }], line: { model: [[58, 12], [40, 30]] } });
    // The same view: one projection serves both.
    expect(points.view).toEqual(reference.view);
    expect(points.drawing).toBe(reference.drawing);
    expect(drawing.cache).toEqual({ projections: 2, hits: 1 });
  });

  it("is its row's error for an edge that is none, and refuses what only another kind of view takes", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const front = view(block, 'front').at(250, 215).name('Front');
      const top = view(block, 'top').at(100, 100).name('Top');
      auxiliaryView(front, [58, 12]).name('One point');
      auxiliaryView(front, [58, 12], [58, 12]).name('Same point');
      auxiliaryView(front, front.feature('Bore').internalFaces(face().cylinder())).name('Round');
      auxiliaryView(front, top.feature('Body').sideFaces(3)).name('Other view');
      auxiliaryView(front, front.feature('Nope').sideFaces()).name('No feature');
      auxiliaryView(front, [58, 12], [40, 30]).rotate(10).name('Turned');
      auxiliaryView(front, [58, 12], [40, 30]).configuration('Long').name('Configured');
    `);
    expect(rowNamed(drawing, "One point")).toMatchObject({ kind: "auxiliary-view", status: "error", view: null, message: expect.stringContaining("one point is no edge") });
    expect(rowNamed(drawing, "One point").auxiliary).toMatchObject({ line: null, sight: null });
    expect(rowNamed(drawing, "Same point").message).toContain("the two points of the edge are the same point");
    expect(rowNamed(drawing, "Round").message).toContain("an auxiliary view is folded about something straight");
    expect(rowNamed(drawing, "Other view").message).toContain("it was made from another view");
    expect(rowNamed(drawing, "No feature").message).toContain("has no feature 'Nope'");
    expect(rowNamed(drawing, "Turned").message).toContain("an auxiliary view cannot be turned");
    expect(rowNamed(drawing, "Configured").message).toContain("an auxiliary view draws what its parent draws");
  });
});

describe("a cropped view", () => {
  it("keeps what lies inside a circle, cut exactly, and is as large as what is left", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const top = view(block, 'top').at(100, 200).crop({ center: [20, 0], radius: 24 }).name('Pocket');
      diameter(top.feature('Bore').internalFaces(face().cylinder())).name('Bore');
      diameter(top.feature('Holes').internalFaces(0)).name('Hole');
    `);
    const view = viewOf(drawing, "Pocket");
    const circle = { center: { x: 20, y: 0 }, radius: 24 };
    expect(view.drawing.entities.length).toBeGreaterThan(2);
    expect(inside(circle, pointsOf(view))).toBe(true);
    // The pad's two edges across the part, at X = 0 and X = 40, end on the circle.
    const ends = view.drawing.entities.flatMap(({ curve }) => (curve.kind === "line" ? [curve.a, curve.b] : []));
    expect(ends.length).toBeGreaterThan(0);
    ends.forEach((end) => expect(Math.hypot(end.x - 20, end.y)).toBeCloseTo(24, 9));
    expect(view.drawing.bounds).toEqual({ min: { x: -4, y: -24 }, max: { x: 44, y: 24 } });
    expect(rowNamed(drawing, "Pocket").crop).toEqual({ kind: "circle", center: [20, 0], radius: 24, boundary: false, paper: { center: [120, 200], radius: 24 } });
    // No boundary unless asked for.
    expect(curvesOf(drawing, "Pocket", BREAK_LAYER)).toEqual([]);
    // What is inside is dimensioned as ever; what the crop took away is not in the view.
    expect(rowNamed(drawing, "Bore").dimension).toMatchObject({ value: 12 });
    expect(rowNamed(drawing, "Hole")).toMatchObject({ status: "error", message: expect.stringContaining("is not visible in this view") });
    // The bore's center mark stays; the holes' are outside.
    const marks = entitiesOf(drawing, "Pocket").filter((entity) => entity.layer === "centerlines");
    expect(marks.length).toBeGreaterThan(0);
    expect(marks.every((entity) => entity.kind === "curve" && inside({ center: { x: 120, y: 200 }, radius: 24 }, Curves.sample(entity.curve, 4)))).toBe(true);
  });

  it("keeps what lies inside a rectangle, with its boundary drawn when asked", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const front = view(block, 'front').at(100, 200).crop({ from: [70, 20], to: [30, -5] }, { boundary: true }).name('Ramp');
      dimension(front.feature('Body').startEdges(4)).name('Slope');
    `);
    expect(errorsOf(drawing)).toEqual([]);
    const view = viewOf(drawing, "Ramp");
    const rectangle = { min: { x: 30, y: -5 }, max: { x: 70, y: 20 } };
    expect(inside(rectangle, pointsOf(view))).toBe(true);
    // The box of what is kept: the rectangle where the part reaches it.
    expect(view.drawing.bounds).toEqual({ min: { x: 30, y: 0 }, max: { x: 70, y: 20 } });
    expect(rowNamed(drawing, "Ramp").crop).toEqual({ kind: "rectangle", from: [30, -5], to: [70, 20], boundary: true, paper: { from: [130, 195], to: [170, 220] } });
    const [boundary] = curvesOf(drawing, "Ramp", BREAK_LAYER);
    expect(boundary).toMatchObject({ width: "narrow", curve: { kind: "polyline", closed: true, points: [{ x: 130, y: 195 }, { x: 170, y: 195 }, { x: 170, y: 220 }, { x: 130, y: 220 }] } });
    // The edge is cut by the crop; the dimension still states the whole of it.
    expect(rowNamed(drawing, "Slope").dimension!.value).toBeCloseTo(Math.hypot(18, 18), 9);
  });

  it("cuts a section's hatch with its curves, and costs no projection", async () => {
    const body = (crop: string) => `
      sheet('A3');
      const front = view(block, 'front').at(100, 200).name('Front');
      sectionView(front).through([20, 0]).vertical().at(250, 0)${crop}.name('Across');
    `;
    const session = sessionOf(body(""));
    const whole = await session.render();
    const full = hatchesOf(whole, "Across").flatMap((hatch) => Hatches.lines(hatch));

    ViewCache.shared.resetStats();
    session.write(body(".crop({ from: [-30, 10], to: [0, 40] })"));
    const drawing = await session.render();
    // The same cut, from the cache; only the crop is new.
    expect(drawing.cache).toEqual({ projections: 0, hits: 2 });
    const section = viewOf(drawing, "Across");
    expect(inside({ min: { x: -30, y: 10 }, max: { x: 0, y: 40 } }, pointsOf(section))).toBe(true);
    const lines = hatchesOf(drawing, "Across").flatMap((hatch) => Hatches.lines(hatch));
    expect(lines.length).toBeGreaterThan(3);
    expect(lines.length).toBeLessThan(full.length);
    const paper = { min: { x: section.at.x - 30, y: section.at.y + 10 }, max: { x: section.at.x, y: section.at.y + 40 } };
    expect(inside(paper, lines.flat(), 1e-9)).toBe(true);
    // The cut faces themselves are kept whole: the hatch is what is cut to the crop.
    expect(regionArea(section)).toBeCloseTo(60 * 30 - 12 * 22 - 22 * 8, 6);

    // Moved, the very same cropped drawing is drawn again.
    ViewCache.shared.resetStats();
    session.write(body(".crop({ from: [-30, 10], to: [0, 40] }).aligned(false).at(300, 100)"));
    const moved = await session.render();
    expect(moved.cache).toEqual({ projections: 0, hits: 2 });
    expect(viewOf(moved, "Across").drawing).toBe(section.drawing);
  });

  it("is its row's error when it holds nothing, and for a shape that is none", async () => {
    const drawing = await rendered(`
      sheet('A3');
      view(block, 'front').at(100, 200).crop({ center: [500, 500], radius: 5 }).name('Empty');
      view(block, 'front').at(100, 100).crop({ center: [0, 0] }).name('No radius');
      view(block, 'front').at(100, 100).crop({ from: [0, 0], to: [0, 10] }).name('Flat');
    `);
    expect(rowNamed(drawing, "Empty")).toMatchObject({ status: "error", message: expect.stringContaining("the crop holds nothing of the view") });
    expect(rowNamed(drawing, "Empty").crop).toMatchObject({ kind: "circle", paper: null });
    expect(rowNamed(drawing, "No radius").message).toContain(".crop() takes a circle");
    expect(rowNamed(drawing, "Flat").message).toContain(".crop() takes a circle");
  });
});

describe("a detail view cut to a rectangle", () => {
  it("shows what its parent draws inside the rectangle, with the boundary on both and its row telling it three ways", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const front = view(block, 'front').at(100, 200).name('Front');
      const corner = detailView(front).rectangle([64, 34], [34, 8]).at(300, 150).name('Corner');
      dimension(corner.feature('Body').startEdges(4)).name('Ramp');
      detailView(front).rectangle([0, 0], [0, 10]).name('Flat');
      detailView(front).rectangle([500, 500], [510, 510]).name('Empty');
    `);
    const detail = viewOf(drawing, "Corner");
    expect(inside({ min: { x: 34, y: 8 }, max: { x: 64, y: 34 } }, pointsOf(detail))).toBe(true);
    expect(detail.scale).toEqual({ paper: 2, model: 1 });
    expect(detail.drawing.bounds).toEqual({ min: { x: 34, y: 8 }, max: { x: 64, y: 34 } });
    expect(rowNamed(drawing, "Corner").detail).toEqual({
      parent: rowNamed(drawing, "Front").id,
      label: "A",
      ownLabel: false,
      center: null,
      radius: null,
      circle: null,
      shape: "rectangle",
      corners: [{ kind: "point", at: [64, 34] }, { kind: "point", at: [34, 8] }],
      rectangle: {
        model: { from: [34, 8], to: [64, 34] },
        paper: { from: [134, 208], to: [164, 234] },
        // Its middle where .at() says, twice the size.
        boundary: { from: [270, 124], to: [330, 176] },
      },
    });
    const outlines = curvesOf(drawing, "Corner", SECTION_LAYER).map((entity) => entity.curve);
    expect(outlines).toHaveLength(2);
    expect(outlines.every((curve) => curve.kind === "polyline" && curve.closed && curve.points.length === 4)).toBe(true);
    expect(textsOf(drawing, "Corner")).toEqual(["A", "A (2 : 1)"]);
    expect(rowNamed(drawing, "Ramp").dimension!.value).toBeCloseTo(Math.hypot(18, 18), 9);
    expect(rowNamed(drawing, "Flat").message).toContain("the two corners of the rectangle are in one line");
    expect(rowNamed(drawing, "Empty").message).toContain("the rectangle holds nothing of the parent view");
  });
});

describe("a broken view", () => {
  const body = (extra = "", style = "") => `
    sheet('A3'${style});
    const front = view(shaft, 'front').at(60, 200).break({ from: 60, to: 240${extra} }).name('Front');
    dimension(front.feature('Journal').startFaces(), front.feature('Journal').endFaces()).name('Length');
    dimension(front.feature('Journal').startFaces(), front.feature('Cross hole').internalFaces()).horizontal().name('Hole position');
    diameter(front.feature('Journal').sideFaces()).name('Journal');
  `;

  it("leaves the strip out and closes the two sides up: the view is shorter by the strip, less the gap", async () => {
    const drawing = await rendered(body());
    expect(errorsOf(drawing)).toEqual([]);
    const front = viewOf(drawing, "Front");
    expect(front.breaks).toEqual([{ axis: "x", from: 60, to: 240, gap: 6 }]);
    // Nothing of the drawing lies in the strip, and it is still at model size: the right end is at 300.
    const points = pointsOf(front);
    expect(points.some((point) => point.x > 60 + 1e-6 && point.x < 240 - 1e-6)).toBe(false);
    expect(Math.max(...points.map((point) => point.x))).toBeCloseTo(300, 9);
    // On the paper the 300 long shaft takes 300 − 180 + 6.
    const box = Sheets.bounds(front)!;
    expect(box.max.x - box.min.x).toBeCloseTo(126, 9);
    expect(box.min.x).toBeCloseTo(60, 9);
    // A point of the model on the paper and back: before, inside and after the strip.
    expect(Sheets.toPaper(front, { x: 50, y: 3 })).toEqual({ x: 110, y: 203 });
    expect(Sheets.toPaper(front, { x: 280, y: -3 })).toEqual({ x: 60 + 280 - 174, y: 197 });
    expect(Sheets.toPaper(front, { x: 150, y: 0 }).x).toBeCloseTo(123, 9);
    for (const point of [{ x: 50, y: 3 }, { x: 280, y: -3 }, { x: 150, y: 0 }]) {
      const back = Sheets.toDrawing(front, Sheets.toPaper(front, point));
      expect(back.x).toBeCloseTo(point.x, 9);
      expect(back.y).toBeCloseTo(point.y, 9);
    }
    expect(rowNamed(drawing, "Front").breaks).toEqual([{ direction: "horizontal", from: 60, to: 240, gap: 6, ownGap: false, paper: { from: 120, to: 126 } }]);
  });

  it("states the model's own length across the break, with the dimension drawn to where the geometry is now", async () => {
    const drawing = await rendered(body());
    const length = rowNamed(drawing, "Length").dimension!;
    expect(length).toMatchObject({ value: 300, text: "300" });
    // Its two ends on the paper: the shaft's left end, and its right end moved in by what the break closed.
    const frame = length.frame as { type: string; from: [number, number]; to: [number, number] };
    expect(frame.type).toBe("span");
    expect([frame.from[0], frame.to[0]].sort((a, b) => a - b)).toEqual([60, 186]);
    expect(rowNamed(drawing, "Hole position").dimension).toMatchObject({ value: 280, text: "280" });
    expect(rowNamed(drawing, "Journal").dimension).toMatchObject({ value: 20 });
  });

  it("draws a break line either side of the gap: with a jog by default, plain when the sheet's style says so, as wide apart as the statement says", async () => {
    const drawing = await rendered(body());
    const lines = curvesOf(drawing, "Front", BREAK_LAYER);
    expect(lines).toHaveLength(2);
    expect(lines.every((line) => line.width === "narrow" && line.curve.kind === "polyline" && line.curve.points.length === 6)).toBe(true);
    const xs = lines.map((line) => (line.curve as Extract<Curve2D, { kind: "polyline" }>).points[0].x);
    expect(xs).toEqual([120, 126]);
    // Past the collar, which is 32 across, by 2 mm each way.
    const ys = (lines[0].curve as Extract<Curve2D, { kind: "polyline" }>).points.map((point) => point.y);
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([200 - 16 - 2, 200 + 16 + 2]);

    const plain = await rendered(body(", gap: 10", ", { style: { section: { breakLine: 'straight' } } }"));
    const straight = curvesOf(plain, "Front", BREAK_LAYER);
    expect(straight.map((line) => line.curve.kind)).toEqual(["line", "line"]);
    expect(straight.map((line) => (line.curve as Extract<Curve2D, { kind: "line" }>).a.x)).toEqual([120, 130]);
    expect(rowNamed(plain, "Front").breaks).toMatchObject([{ gap: 10, ownGap: true, paper: { from: 120, to: 130 } }]);
  });

  it("does not show what lies in the strip: a reference to it is not visible, and its center mark is left out", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const top = view(block, 'top').at(100, 200).break({ from: 5, to: 35 }).name('Top');
      diameter(top.feature('Bore').internalFaces(face().cylinder())).name('Bore');
      diameter(top.feature('Holes').internalFaces(0)).name('Hole');
      dimension(top.feature('Body').sideFaces(0), top.feature('Holes').internalFaces(0)).horizontal().name('Hole position');
    `);
    expect(rowNamed(drawing, "Top").status).toBe("ok");
    expect(rowNamed(drawing, "Bore")).toMatchObject({ status: "error", message: expect.stringContaining("is not visible in this view") });
    expect(rowNamed(drawing, "Hole").dimension).toMatchObject({ value: 8 });
    // Two center marks: the holes'. The bore's, whose middle is in the strip, is gone.
    const top = viewOf(drawing, "Top");
    const crosses = entitiesOf(drawing, "Top").filter((entity) => entity.layer === "centerlines" && entity.kind === "curve" && entity.curve.kind === "line")
      .map((entity) => (entity as { curve: Extract<Curve2D, { kind: "line" }> }).curve);
    const middles = new Set(crosses.map((line) => `${((line.a.x + line.b.x) / 2).toFixed(3)} ${((line.a.y + line.b.y) / 2).toFixed(3)}`));
    const hole = Sheets.toPaper(top, { x: 80, y: 18 });
    expect(hole.x).toBeCloseTo(100 + 80 - 24, 9);
    expect([...middles].some((middle) => middle.startsWith(`${hole.x.toFixed(3)} `))).toBe(true);
    expect([...middles].some((middle) => middle.startsWith((100 + 20).toFixed(3)))).toBe(false);
  });

  it("takes several breaks, along either direction, and refuses two that overlap", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const front = view(shaft, 'front').at(60, 200).break({ from: 40, to: 120 }).break({ from: 260, to: 160, gap: 4 }).break({ from: -8, to: 8, direction: 'vertical', gap: 2 }).name('Front');
      dimension(front.feature('Journal').startFaces(), front.feature('Journal').endFaces()).name('Length');
      diameter(front.feature('Collar').sideFaces()).name('Collar');
      view(shaft, 'front').at(60, 100).break({ from: 40, to: 120 }).break({ from: 100, to: 160 }).name('Overlap');
      view(shaft, 'front').at(60, 100).break({ from: 40, to: 40 }).name('Nothing');
      view(shaft, 'front').at(60, 100).break({ from: 40, to: 80, direction: 'across' }).name('Which way');
    `);
    const front = viewOf(drawing, "Front");
    const box = Sheets.bounds(front)!;
    expect(box.max.x - box.min.x).toBeCloseTo(300 - 80 + 6 - 100 + 4, 9);
    expect(box.max.y - box.min.y).toBeCloseTo(32 - 16 + 2, 9);
    expect(curvesOf(drawing, "Front", BREAK_LAYER)).toHaveLength(6);
    expect(rowNamed(drawing, "Front").breaks!.map((gone) => [gone.direction, gone.from, gone.to, gone.gap])).toEqual([
      ["horizontal", 40, 120, 6], ["horizontal", 160, 260, 4], ["vertical", -8, 8, 2],
    ]);
    expect(rowNamed(drawing, "Length").dimension).toMatchObject({ value: 300 });
    expect(rowNamed(drawing, "Collar").dimension).toMatchObject({ value: 32 });
    expect(rowNamed(drawing, "Overlap").message).toContain("two breaks along one direction overlap");
    expect(rowNamed(drawing, "Nothing").message).toContain(".break() takes { from, to, direction, gap }");
    expect(rowNamed(drawing, "Which way").message).toContain(".break() takes { from, to, direction, gap }");
  });

  it("hatches a broken section on both sides of the gap and nowhere in it", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const top = view(shaft, 'top').at(60, 200).name('Top');
      sectionView(top).through([0, 0]).horizontal().break({ from: 60, to: 240, gap: 10 }).name('Along');
    `);
    expect(errorsOf(drawing)).toEqual([]);
    const section = viewOf(drawing, "Along");
    // Two cut faces, one either side of the cross hole: the first reaches across the break and is hatched on both sides of it.
    expect(section.drawing.regions).toHaveLength(2);
    const hatches = hatchesOf(drawing, "Along");
    expect(hatches).toHaveLength(3);
    // A hatch is kept to its side by a rectangle a page can carry: every number finite.
    expect(JSON.parse(JSON.stringify(hatches))).toEqual(hatches);
    const lines = hatches.flatMap((hatch) => Hatches.lines(hatch));
    const [left, right] = [section.at.x + 60, section.at.x + 70];
    expect(lines.some(([a, b]) => Math.max(a.x, b.x) <= left + 1e-9)).toBe(true);
    expect(lines.some(([a, b]) => Math.min(a.x, b.x) >= right - 1e-9)).toBe(true);
    expect(lines.every(([a, b]) => Math.max(a.x, b.x) <= left + 1e-9 || Math.min(a.x, b.x) >= right - 1e-9)).toBe(true);
    // The right side ends where the shaft does, moved in.
    expect(Math.max(...lines.flat().map((end) => end.x))).toBeLessThanOrEqual(section.at.x + 300 - 170 + 1e-9);
  });

  it("costs no projection: a break added, changed or moved cuts the drawing the cache holds", async () => {
    const session = sessionOf(`
      sheet('A3');
      view(shaft, 'front').at(60, 200).name('Front');
    `);
    const whole = await session.render();
    expect(whole.cache).toEqual({ projections: 1, hits: 0 });
    ViewCache.shared.resetStats();
    session.write(body());
    const broken = await session.render();
    expect(broken.cache).toEqual({ projections: 0, hits: 1 });
    const kept = viewOf(broken, "Front").drawing;
    expect(kept).not.toBe(viewOf(whole, "Front").drawing);

    ViewCache.shared.resetStats();
    session.write(body(", gap: 12").replace(".at(60, 200)", ".at(80, 180)").replace("name('Length')", "precision(1).name('Length')"));
    const moved = await session.render();
    expect(moved.cache).toEqual({ projections: 0, hits: 1 });
    // The gap is a matter of the paper: the very same broken drawing.
    expect(viewOf(moved, "Front").drawing).toBe(kept);
    expect(rowNamed(moved, "Length").dimension).toMatchObject({ text: "300,0" });
  });
});

describe("the auxiliary and the break sheets — the fixture files, as pages", () => {
  let auxiliary: DrawingRender;
  let broken: DrawingRender;
  let pages: Record<string, Sheet>;

  beforeAll(async () => {
    auxiliary = await new ViewSession("block-auxiliary.drawing.js").render();
    broken = await new ViewSession("shaft-break.drawing.js").render();
    pages = { auxiliary: pageOf(auxiliary), broken: pageOf(broken) };
  });

  it("render every row", () => {
    expect(errorsOf(auxiliary)).toEqual([]);
    expect(auxiliary.rows.map((row) => row.kind)).toEqual(["sheet", "view", "auxiliary-view", "dimension", "dimension", "projected-view", "dimension", "detail-view", "dimension"]);
    expect(auxiliary.rows.filter((row) => row.kind === "dimension").map((row) => `${row.name} ${row.dimension!.text}`)).toEqual(["Width 60", "Slope 25,46", "Bore Ø12", "Ramp 25,46"]);
    expect(errorsOf(broken)).toEqual([]);
    expect(broken.rows.map((row) => row.kind)).toEqual(["sheet", "view", "dimension", "dimension", "dimension", "projected-view", "dimension", "section-view", "dimension", "section-view"]);
    expect(broken.rows.filter((row) => row.kind === "dimension").map((row) => `${row.name} ${row.dimension!.text}`)).toEqual(["Length 300", "Hole position 280", "Journal Ø20", "Cross hole Ø6", "Collar Ø32"]);
    // The section across the cross hole is cut where the hole is in the model, and its line drawn where the broken view shows it.
    const across = broken.rows.filter((row) => row.kind === "section-view")[1].section!;
    expect(across.line!.model.map(([x]) => x)).toEqual([280, 280]);
    expect(across.line!.paper.map(([x]) => x)).toEqual([166, 166]);
  });

  it("are mapped by the one rule a page reads the pointer by: the paper and the drawing of a broken view, both ways", () => {
    const sheet = pages.broken;
    const row = broken.rows.find((candidate) => candidate.kind === "view")!;
    const view = sheet.views[row.view!];
    // What a page is sent of the view: its origin, its factor and its strips — nothing of the kernel.
    const placement = Sheets.placement(view);
    expect(placement).toEqual({ at: { x: 60, y: 230 }, factor: 1, breaks: [{ axis: "x", from: 60, to: 240, gap: view.breaks![0].gap }] });
    const gap = view.breaks![0].gap;
    // Before the break nothing moves; past it everything is 180 less the gap nearer; the strip itself is the gap.
    expect(ViewMapping.toPaper(placement, { x: 24, y: 10 })).toEqual({ x: 84, y: 240 });
    expect(ViewMapping.toPaper(placement, { x: 60, y: 0 })).toEqual({ x: 120, y: 230 });
    expect(ViewMapping.toPaper(placement, { x: 240, y: 0 })).toEqual({ x: 120 + gap, y: 230 });
    expect(ViewMapping.toPaper(placement, { x: 300, y: -10 })).toEqual({ x: 180 + gap, y: 220 });
    expect(ViewMapping.toPaper(placement, { x: 150, y: 0 }).x).toBeCloseTo(120 + gap / 2, 9);
    // The engine's own answers are the rule's: the break lines its row tells, and every point there and back.
    expect(row.breaks![0].paper).toEqual({ from: ViewMapping.toPaper(placement, { x: 60, y: 0 }).x, to: ViewMapping.toPaper(placement, { x: 240, y: 0 }).x });
    for (const point of [{ x: -5, y: 3 }, { x: 59.5, y: -16 }, { x: 100, y: 0 }, { x: 239, y: 2 }, { x: 280, y: 10 }, { x: 300, y: -10 }]) {
      const paper = ViewMapping.toPaper(placement, point);
      expect(paper).toEqual(Sheets.toPaper(view, point));
      expect(Sheets.toDrawing(view, paper)).toEqual(ViewMapping.toDrawing(placement, paper));
      const back = ViewMapping.toDrawing(placement, paper);
      expect(back.x).toBeCloseTo(point.x, 9);
      expect(back.y).toBeCloseTo(point.y, 9);
    }
    // A curve past the break is drawn moved as a whole: by what the rule says of any point of it.
    expect(ViewMapping.moved(placement, { x: 280, y: 0 })).toEqual({ x: gap - 180, y: 0 });
    expect(ViewMapping.moved(placement, { x: 30, y: 0 })).toEqual({ x: 0, y: 0 });
  });

  it("the mapping takes breaks along both directions, and several along one", () => {
    const placement = { at: { x: 10, y: 20 }, factor: 2, breaks: [{ axis: "x" as const, from: 10, to: 30, gap: 4 }, { axis: "x" as const, from: 50, to: 90, gap: 6 }, { axis: "y" as const, from: 0, to: 10, gap: 2 }] };
    // 100 along X: 200 mm at the factor, less (40 - 4) and (80 - 6) closed up; 20 up: 40 mm less (20 - 2).
    expect(ViewMapping.toPaper(placement, { x: 100, y: 20 })).toEqual({ x: 10 + 200 - 36 - 74, y: 20 + 40 - 18 });
    for (const point of [{ x: 0, y: -4 }, { x: 20, y: 5 }, { x: 40, y: 12 }, { x: 70, y: 30 }, { x: 95, y: 1 }]) {
      const back = ViewMapping.toDrawing(placement, ViewMapping.toPaper(placement, point));
      expect(back.x).toBeCloseTo(point.x, 9);
      expect(back.y).toBeCloseTo(point.y, 9);
    }
    // No break: the plain scale and move.
    expect(ViewMapping.toPaper({ at: { x: 10, y: 20 }, factor: 2 }, { x: 3, y: 4 })).toEqual({ x: 16, y: 28 });
    expect(ViewMapping.toDrawing({ at: { x: 10, y: 20 }, factor: 2 }, { x: 16, y: 28 })).toEqual({ x: 3, y: 4 });
  });

  it("are the same SVG pages as the golden files", async () => {
    const svg = SvgWriter.writeSheet(pages.auxiliary);
    await expect(svg).toMatchFileSnapshot("./golden/block-a3-auxiliary.svg");
    expect(svg).toContain('data-sheet-layer="break-lines"');
    const short = SvgWriter.writeSheet(pages.broken);
    await expect(short).toMatchFileSnapshot("./golden/shaft-a3-break.svg");
    expect(SvgWriter.writeSheet(JSON.parse(JSON.stringify(pages.broken)))).toBe(short);
    // A broken view says so on its group, for whoever maps the page back to the model.
    expect(short).toContain('data-breaks="x 60 240 6"');
  });

  it("are the same DXF as the golden files: the break lines and the crop's boundary on BREAK-LINES, each curve where the page has it", async () => {
    const text = DxfWriter.writeSheet(pages.auxiliary);
    await expect(text.replace(/\r\n/g, "\n")).toMatchFileSnapshot("./golden/block-a3-auxiliary.dxf");
    expect(DxfReader.read(text).entities.filter((entity) => entity.layer === "BREAK-LINES").map((entity) => entity.curve.kind)).toEqual(["circle"]);

    const short = DxfWriter.writeSheet(pages.broken);
    await expect(short.replace(/\r\n/g, "\n")).toMatchFileSnapshot("./golden/shaft-a3-break.dxf");
    const read = DxfReader.read(short);
    // Three broken views, two zigzag lines of five strokes each.
    expect(read.entities.filter((entity) => entity.layer === "BREAK-LINES")).toHaveLength(3 * 2 * 5);
    const hatches = (pages.broken.entities ?? []).filter((entity): entity is SheetHatch => entity.kind === "hatch");
    expect(read.entities.filter((entity) => entity.layer === "HATCH")).toHaveLength(hatches.flatMap((hatch) => Hatches.lines(hatch)).length);
    // Nothing of the front view is written further right than its closed-up end.
    const front = pages.broken.views[0];
    const end = Sheets.bounds(front)!.max.x;
    const visible = read.entities.filter((entity) => entity.layer === "VISIBLE").flatMap((entity) => Curves.sample(entity.curve, 8)).filter((point) => point.y > 200 && point.x < 250);
    expect(visible.length).toBeGreaterThan(0);
    expect(Math.max(...visible.map((point) => point.x))).toBeCloseTo(end, 6);
  });
});
