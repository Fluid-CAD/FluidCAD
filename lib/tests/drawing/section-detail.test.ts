// Section and detail views, rendered end to end from `*.drawing.js` files
// of the block fixture: the cut and its hatch, the placement, the letters,
// references and dimensions on both kinds of view, the view cache, and the
// page as SVG and DXF.
//
// The pages are held as golden files; regenerate with
// `npx vitest run lib/tests/drawing/section-detail.test.ts -u` only when a
// change to the output is meant.

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { fileURLToPath } from "node:url";
import { BrowserEngineHost } from "../../browser/index.js";
import type { BrowserRenderResult } from "../../browser/index.js";
import { CENTERLINE_LAYER, Curves, DxfReader, DxfWriter, HATCH_LAYER, Hatches, SECTION_LAYER, SheetFrames, Sheets, SvgWriter } from "../../io/drawing/index.js";
import type { ClipCircle, Curve2D, Sheet, SheetCurve, SheetEntity, SheetHatch, SheetText, SheetView, Vec2 } from "../../io/drawing/index.js";
import { ViewCache } from "../../features/drawing/view-cache.js";
import { ViewLabels } from "../../features/drawing/view-labels.js";
import { PROJECTED_VIEW_GAP_MM, VIEW_CLEARANCE_MM } from "../../features/drawing/view.js";
import { SheetFurniture } from "../../features/drawing/sheet-furniture.js";
import type { DrawingRender, DrawingRow } from "../../rendering/drawing-scene.js";
import { ScriptProject } from "../helpers/script-project.js";
import { SiteFonts } from "../io/drawing/site-fonts.js";

const FIXTURES = fileURLToPath(new URL("../fixtures/drawing", import.meta.url));
const ENTRY = "block-section.drawing.js";

/** The fixture project and a host that renders its section drawing, pass after pass. */
class Session {
  readonly project = ScriptProject.fromDirectory(FIXTURES);
  private readonly host = new BrowserEngineHost();
  private ready = false;

  async pass(): Promise<BrowserRenderResult> {
    if (!this.ready) {
      await this.host.init();
      this.host.setProject(this.project.sources(), this.project.path(ENTRY));
      this.host.setModuleEvaluator(this.project.evaluator(ENTRY));
      this.ready = true;
    }
    return this.host.render();
  }

  async render(): Promise<DrawingRender> {
    const outcome = await this.pass();
    expect(outcome.compileError).toBeNull();
    expect(outcome.sceneKind).toBe("drawing");
    return outcome.drawing!;
  }

  /** Write the drawing file as `body` inside the fixture's imports and `drawing()` call. */
  write(body: string): this {
    this.project.write(ENTRY, [
      "import { drawing, sheet, view, projectedView, sectionView, detailView, dimension, diameter, radius, centerline, note } from 'fluidcad/drawing';",
      "import { edge, face } from 'fluidcad/filters';",
      "import { block } from './block.part.js';",
      "export const blockSection = drawing('Block section', () => {",
      body,
      "});",
    ].join("\n"));
    return this;
  }
}

const sessionOf = (body: string) => new Session().write(body);
const rendered = (body: string) => sessionOf(body).render();

const rowNamed = (drawing: DrawingRender, name: string): DrawingRow => {
  const row = drawing.rows.find((candidate) => candidate.name === name);
  expect(row, name).toBeDefined();
  return row!;
};
const viewOf = (drawing: DrawingRender, name: string): SheetView => {
  const row = rowNamed(drawing, name);
  expect(row.status, row.message).toBe("ok");
  return drawing.drawing.sheets[row.sheet].views[row.view!];
};
const entitiesOf = (drawing: DrawingRender, name: string, sheet = 0): SheetEntity[] => {
  const { id } = rowNamed(drawing, name);
  return (drawing.drawing.sheets[sheet].entities ?? []).filter((entity) => entity.source === id);
};
const hatchesOf = (drawing: DrawingRender, name: string) => entitiesOf(drawing, name).filter((entity): entity is SheetHatch => entity.kind === "hatch");
const textsOf = (drawing: DrawingRender, name: string) => entitiesOf(drawing, name).filter((entity): entity is SheetText => entity.kind === "text").map((entity) => entity.text);
const regionArea = (view: SheetView) => (view.drawing.regions ?? []).reduce((sum, region) => sum + Hatches.area(region, 1e-6), 0);
const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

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

describe("a section view — the cut and its hatch", () => {
  it("cuts the block through its bore: the cut faces have the area the part's numbers give", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const front = view(block, 'front').at(170, 210).name('Front');
      sectionView(front).through([20, 0]).vertical().name('Across');
    `);
    const section = viewOf(drawing, "Across");
    // The pad, 60 deep and 30 high, less the 12 bore over the 22 high above the counterbore and the 22 counterbore, 8 deep.
    expect(regionArea(section)).toBeCloseTo(60 * 30 - 12 * 22 - 22 * 8, 6);
    // Two faces: one either side of the bore, which is not hatched.
    expect(section.drawing.regions).toHaveLength(2);
    const hatches = hatchesOf(drawing, "Across");
    expect(hatches).toHaveLength(2);
    expect(hatches.every((hatch) => hatch.layer === HATCH_LAYER && hatch.pattern.angle === 45 && hatch.pattern.spacing === 3)).toBe(true);
    expect(hatches.reduce((sum, hatch) => sum + Hatches.area(hatch, 1e-6), 0)).toBeCloseTo(1360, 6);
    // Every line of the hatch lies in a cut face: none crosses the bore, whose walls are 6 either side of the view's origin.
    const origin = section.at.x;
    for (const [a, b] of hatches.flatMap((hatch) => Hatches.lines(hatch))) {
      const middle = (a.x + b.x) / 2 - origin;
      const height = (a.y + b.y) / 2 - section.at.y;
      expect(Math.abs(middle) > (height < 8 ? 11 : 6) - 1e-6, `${middle}, ${height}`).toBe(true);
    }
  });

  it("cuts along the block: the profile less the bore, seen from above in the top view", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const top = view(block, 'top').at(150, 200).name('Top');
      sectionView(top).through([0, 0]).horizontal().name('Along');
    `);
    // The base, the pad and the ramp's triangle, less the bore and its counterbore.
    expect(regionArea(viewOf(drawing, "Along"))).toBeCloseTo(100 * 12 + 40 * 18 + (18 * 18) / 2 - 12 * 22 - 22 * 8, 6);
  });

  it("follows curved borders: a cut through the rounded corners and the holes has arcs and circles round it", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const front = view(block, 'front').at(150, 200).name('Front');
      sectionView(front).through([0, 6]).horizontal().scale(1, 2).name('Plan');
    `);
    const section = viewOf(drawing, "Plan");
    const regions = section.drawing.regions!;
    expect(regions).toHaveLength(1);
    const kinds = (loop: Curve2D[]) => loop.map((curve) => curve.kind).sort();
    expect(kinds(regions[0].outer).filter((kind) => kind === "arc")).toHaveLength(2);
    expect(regions[0].holes.map(kinds)).toEqual([["circle"], ["circle"], ["circle"]]);
    // The base's plan with two corners of radius 10, less the counterbore and the two holes.
    const area = 100 * 60 - 2 * (100 - 25 * Math.PI) - Math.PI * 11 * 11 - 2 * Math.PI * 4 * 4;
    expect(regionArea(section)).toBeCloseTo(area, 3);
    // On the paper, at 1:2, the hatch fills a quarter of it.
    const [hatch] = hatchesOf(drawing, "Plan");
    expect(Hatches.area(hatch, 1e-6)).toBeCloseTo(area / 4, 3);
    // Each line ends on a border: its ends are in the area's outline box, and its middle is not inside a hole.
    const holes = hatch.holes.map((hole) => hole[0] as Extract<Curve2D, { kind: "circle" }>);
    const lines = Hatches.lines(hatch);
    expect(lines.length).toBeGreaterThan(10);
    for (const [a, b] of lines) {
      const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      expect(holes.every((hole) => distance(middle, hole.center) > hole.radius - 1e-3)).toBe(true);
      expect(holes.every((hole) => distance(a, hole.center) > hole.radius - 5e-3 && distance(b, hole.center) > hole.radius - 5e-3)).toBe(true);
    }
  });

  it("cuts round bodies: a ball's cut is a disc, a cylinder cut at a slant an ellipse, and two bodies are two faces", async () => {
    const session = new Session();
    session.project.write("round.part.js", [
      "import { cylinder, part, sphere } from 'fluidcad/core';",
      "export const ball = part('Ball', () => { sphere(20); });",
      "export const rod = part('Rod', () => { cylinder(10, 40); });",
      "export const pair = part('Pair', () => { sphere(20); cylinder(10, 40).translate(50, 0, 0); });",
    ].join("\n"));
    session.project.write(ENTRY, [
      "import { drawing, sheet, view, sectionView } from 'fluidcad/drawing';",
      "import { ball, rod, pair } from './round.part.js';",
      "export const blockSection = drawing('Round', () => {",
      "  sheet('A3');",
      "  const front = view(ball, 'front').at(80, 220);",
      "  sectionView(front).through([5, 0]).vertical().name('Ball');",
      "  const side = view(rod, 'front').at(200, 200);",
      "  sectionView(side).through([-10, 0], [10, 20]).name('Rod');",
      "  const both = view(pair, 'top').at(120, 90);",
      "  sectionView(both).through([0, 0]).horizontal().name('Pair');",
      "});",
    ].join("\n"));
    const drawing = await session.render();
    expect(drawing.rows.filter((row) => row.status === "error").map((row) => `${row.name}: ${row.message}`)).toEqual([]);
    // 5 off the ball's middle: a disc of radius √(20² − 5²).
    const ball = viewOf(drawing, "Ball").drawing.regions!;
    expect(ball).toHaveLength(1);
    expect(Hatches.area(ball[0], 1e-7)).toBeCloseTo(Math.PI * (20 * 20 - 5 * 5), 3);
    // At 45° through the rod's axis: an ellipse, √2 times as long as the rod is wide.
    const rod = viewOf(drawing, "Rod").drawing.regions!;
    expect(rod).toHaveLength(1);
    expect(Hatches.area(rod[0], 1e-7)).toBeCloseTo(Math.PI * 10 * 10 * Math.SQRT2, 3);
    expect(Hatches.lines(hatchesOf(drawing, "Rod")[0]).length).toBeGreaterThan(5);
    // The ball's disc and the rod's rectangle, each the cut face of its own body.
    const pair = viewOf(drawing, "Pair").drawing.regions!;
    expect(pair.map((region) => region.body).sort()).toEqual([0, 1]);
    expect(pair.reduce((sum, region) => sum + Hatches.area(region, 1e-7), 0)).toBeCloseTo(Math.PI * 400 + 20 * 40, 3);
  });

  it("is hatched as its statement says, or not at all", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const front = view(block, 'front').at(200, 200);
      sectionView(front).through([20, 0]).hatch({ angle: 30, spacing: 5 }).name('Wide');
      sectionView(front).through([20, 0]).hatch(false).at(60, 0).name('Blank');
      sectionView(front).through([20, 0]).hatch({ spacing: 0 }).name('Wrong');
    `);
    expect(hatchesOf(drawing, "Wide").map((hatch) => hatch.pattern)).toEqual([{ angle: 30, spacing: 5 }, { angle: 30, spacing: 5 }]);
    expect(rowNamed(drawing, "Wide").section).toMatchObject({ hatch: { angle: 30, spacing: 5 }, ownHatch: true });
    expect(hatchesOf(drawing, "Blank")).toEqual([]);
    expect(rowNamed(drawing, "Blank").section).toMatchObject({ hatch: null, ownHatch: true });
    expect(viewOf(drawing, "Blank").drawing.regions).toHaveLength(2);
    expect(rowNamed(drawing, "Wrong")).toMatchObject({ status: "error", message: expect.stringContaining(".hatch() takes { angle, spacing }") });
  });

  it("draws no hidden lines unless asked, and a centerline along the bore it cuts", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const front = view(block, 'front').at(200, 200);
      sectionView(front).through([20, 0]).name('Across');
      sectionView(front).through([20, 0]).flip().name('Back');
      sectionView(front).through([20, 0]).flip().hiddenLines(true).at(360, 0).name('With hidden');
    `);
    // Looking back along the block, the two holes through the base are behind the ramp.
    const hidden = (view: SheetView) => view.drawing.entities.filter((entity) => entity.layer.startsWith("hidden")).length;
    expect(hidden(viewOf(drawing, "Across"))).toBe(0);
    expect(hidden(viewOf(drawing, "Back"))).toBe(0);
    expect(hidden(viewOf(drawing, "With hidden"))).toBeGreaterThan(0);
    expect(rowNamed(drawing, "Across").properties).toMatchObject({ hiddenLines: false, own: { hiddenLines: false } });

    const section = viewOf(drawing, "Across");
    const centerlines = entitiesOf(drawing, "Across").filter((entity): entity is SheetCurve => entity.kind === "curve" && entity.layer === CENTERLINE_LAYER);
    // The bore and its counterbore share one axis: one chain line, upright, through the view's origin, past both ends of the pad.
    expect(centerlines).toHaveLength(1);
    const line = centerlines[0].curve as Extract<Curve2D, { kind: "line" }>;
    expect(centerlines[0].lineType).toBe("chain");
    expect([line.a.x, line.b.x]).toEqual([section.at.x, section.at.x]);
    expect(Math.min(line.a.y, line.b.y)).toBeCloseTo(section.at.y - 3, 9);
    expect(Math.max(line.a.y, line.b.y)).toBeCloseTo(section.at.y + 30 + 3, 9);
  });

  it("names the model's own faces and edges in its curves: the lines the cut leaves in the bore name the bore's wall", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const front = view(block, 'front').at(200, 200);
      const a = sectionView(front).through([20, 0]).name('Across');
      diameter(a.feature('Bore').internalFaces(face().cylinder())).name('Bore');
      diameter(a.feature('Counterbore').internalFaces(face().cylinder())).name('Counterbore');
      dimension(a.feature('Body').startFaces(), a.feature('Body').endFaces()).name('Depth');
      dimension(a.feature('Body').sideFaces(face().onPlane('xy')), a.feature('Body').sideFaces(face().onPlane('xy', 30))).name('Height');
      centerline(a.feature('Body').startFaces(), a.feature('Body').endFaces()).name('Symmetry');
      note('CUT').leader(a.feature('Bore').internalFaces(face().cylinder())).name('Note');
      // What the cut took away is not in the view: the two holes at the base's far end are before the cutting plane.
      diameter(a.feature('Holes').internalFaces(0)).name('Gone');
    `);
    expect(rowNamed(drawing, "Bore").dimension).toMatchObject({ kind: "diameter", value: 12, text: "Ø12", dangling: false });
    expect(rowNamed(drawing, "Counterbore").dimension).toMatchObject({ value: 22, text: "Ø22" });
    expect(rowNamed(drawing, "Depth").dimension).toMatchObject({ value: 60, text: "60" });
    expect(rowNamed(drawing, "Height").dimension).toMatchObject({ value: 30, text: "30" });
    expect(rowNamed(drawing, "Symmetry").status).toBe("ok");
    expect(rowNamed(drawing, "Note").status).toBe("ok");
    expect(rowNamed(drawing, "Gone")).toMatchObject({ status: "error", message: expect.stringContaining("is not visible in this view") });
    expect(rowNamed(drawing, "Gone").dimension!.dangling).toBe(true);
    // Every curve of the section names something of the part as it is in its own file, never a face of the cut piece.
    const section = viewOf(drawing, "Across");
    expect(section.drawing.entities.every((entity) => (entity.sources ?? []).length > 0)).toBe(true);
    expect(section.drawing.entities.every((entity) => entity.sources!.every((source) => source.body === 0))).toBe(true);
  });
});

describe("a section view — where it is and which way it looks", () => {
  const body = (standard: string, rest: string) => `
    sheet('A3', { standard: '${standard}' });
    const front = view(block, 'front').at(200, 180).name('Front');
    ${rest}
  `;

  it("is lined up with its parent across the cutting line, on the side the sheet's projection gives", async () => {
    const iso = await rendered(body("iso", "sectionView(front).through([20, 0]).vertical().name('Across'); sectionView(front).through([0, 6]).horizontal().name('Plan');"));
    const front = viewOf(iso, "Front");
    // Seen from the right, looking left. First angle: where the arrows point, on the left; the gap is between the two boxes.
    const across = viewOf(iso, "Across");
    expect(rowNamed(iso, "Across").section!.sight).toEqual([-1, 0]);
    expect(across.at.y).toBe(front.at.y);
    expect(Sheets.bounds(across)!.max.x).toBeCloseTo(Sheets.bounds(front)!.min.x - PROJECTED_VIEW_GAP_MM, 9);
    expect(across.view.name).toBe("right");
    // Seen from above, looking down: below the parent.
    const plan = viewOf(iso, "Plan");
    expect(rowNamed(iso, "Plan").section!.sight).toEqual([0, -1]);
    expect(plan.at.x).toBe(front.at.x);
    expect(Sheets.bounds(plan)!.max.y).toBeCloseTo(Sheets.bounds(front)!.min.y - PROJECTED_VIEW_GAP_MM, 9);
    expect(plan.view.name).toBe("top");

    // Third angle: behind the arrows — on the right, and above.
    const asme = await rendered(body("asme", "sectionView(front).through([20, 0]).vertical().name('Across'); sectionView(front).through([0, 6]).horizontal().name('Plan');"));
    const asmeFront = viewOf(asme, "Front");
    expect(viewOf(asme, "Across").at.y).toBe(asmeFront.at.y);
    expect(Sheets.bounds(viewOf(asme, "Across"))!.min.x).toBeCloseTo(Sheets.bounds(asmeFront)!.max.x + PROJECTED_VIEW_GAP_MM, 9);
    // Above, lined up — and, where the usual gap would take it over the frame's top edge, pulled back to lie inside it.
    const asmePlan = Sheets.bounds(viewOf(asme, "Plan"))!;
    const top = SheetFrames.frame(asme.drawing.sheets[0].size, "asme").max.y;
    expect(viewOf(asme, "Plan").at.x).toBe(asmeFront.at.x);
    expect(asmePlan.min.y).toBeCloseTo(Math.min(Sheets.bounds(asmeFront)!.max.y + PROJECTED_VIEW_GAP_MM, top - (asmePlan.max.y - asmePlan.min.y)), 9);
    expect(asmePlan.min.y).toBeGreaterThan(Sheets.bounds(asmeFront)!.max.y + VIEW_CLEARANCE_MM);
    expect(asmePlan.max.y).toBeLessThanOrEqual(top + 1e-9);
  });

  it("moves along that line with .at(), and anywhere once .aligned(false) frees it", async () => {
    const drawing = await rendered(body("iso", `
      sectionView(front).through([20, 0]).at(60, 90).name('Moved');
      sectionView(front).through([20, 0]).aligned(false).at(60, 90).name('Freed');
    `));
    expect(viewOf(drawing, "Moved").at).toEqual({ x: 60, y: 180 });
    expect(rowNamed(drawing, "Moved").properties).toMatchObject({ aligned: true, own: { at: true, aligned: false } });
    expect(viewOf(drawing, "Freed").at).toEqual({ x: 60, y: 90 });
    expect(rowNamed(drawing, "Freed").properties).toMatchObject({ aligned: false, own: { at: true, aligned: true } });
  });

  it("flipped, looks the other way: the mirror image, on the other side of its parent, with the same cut faces", async () => {
    const drawing = await rendered(body("iso", `
      sectionView(front).through([0, 6]).horizontal().name('Down');
      sectionView(front).through([0, 6]).horizontal().flip().name('Up');
      sectionView(front).through([-10, 6], [120, 6]).name('Two points');
    `));
    const [down, up] = [viewOf(drawing, "Down"), viewOf(drawing, "Up")];
    expect(rowNamed(drawing, "Up").section).toMatchObject({ flip: true, sight: [0, 1] });
    expect(up.view.normal).toEqual(down.view.normal.map((n) => -n + 0));
    // The line is drawn the same way in both; what is across it is turned over.
    expect(up.view.x).toEqual(down.view.x);
    expect(up.view.y).toEqual(down.view.y.map((n) => -n + 0));
    expect(regionArea(up)).toBeCloseTo(regionArea(down), 6);
    const box = (view: SheetView) => view.drawing.bounds!;
    expect(box(up).min.y).toBeCloseTo(-box(down).max.y, 9);
    expect(box(up).max.y).toBeCloseTo(-box(down).min.y, 9);
    const front = viewOf(drawing, "Front");
    expect(Sheets.bounds(down)!.max.y).toBeLessThan(Sheets.bounds(front)!.min.y);
    expect(Sheets.bounds(up)!.min.y).toBeGreaterThan(Sheets.bounds(front)!.max.y);

    // Two points from left to right are seen to the left of the way they run: upwards, as the flipped one.
    const two = viewOf(drawing, "Two points");
    expect(rowNamed(drawing, "Two points").section).toMatchObject({ sight: [0, 1], direction: null, line: { model: [[-10, 6], [120, 6]] } });
    expect(two.view).toEqual(up.view);
    expect(two.drawing).toBe(up.drawing);
  });

  it("draws its cutting line on the parent, with an arrow and its letter at each end, and its label underneath", async () => {
    const drawing = await rendered(body("iso", "sectionView(front).through([20, 0]).name('Across');"));
    const row = rowNamed(drawing, "Across");
    const front = viewOf(drawing, "Front");
    // Across the parent's outline — the block is 30 high — and 8 mm past it each way.
    expect(row.section!.line).toEqual({ model: [[20, -8], [20, 38]], paper: [[220, 172], [220, 218]] });
    const own = entitiesOf(drawing, "Across").filter((entity) => entity.layer === SECTION_LAYER);
    const curves = own.filter((entity): entity is SheetCurve => entity.kind === "curve");
    const [line, ...strokes] = curves;
    expect(line).toMatchObject({ width: "narrow", lineType: "chain", curve: { kind: "line", a: { x: 220, y: 172 }, b: { x: 220, y: 218 } } });
    // A wide stroke over each end, and the shaft of each arrow, on the viewer's side of the line.
    expect(strokes.every((stroke) => stroke.width === "wide" && stroke.lineType === undefined)).toBe(true);
    expect(strokes).toHaveLength(4);
    const heads = own.filter((entity) => entity.kind === "fill");
    expect(heads.map((head) => (head as { outline: Vec2[] }).outline[0])).toEqual([{ x: 220, y: 172 }, { x: 220, y: 218 }]);
    expect(heads.every((head) => (head as { outline: Vec2[] }).outline.slice(1).every((corner) => corner.x > 220))).toBe(true);
    expect(textsOf(drawing, "Across")).toEqual(["A", "A", "A–A"]);
    const texts = own.filter((entity): entity is SheetText => entity.kind === "text");
    // The letters stand clear of the parent's outline; the label is centred under the section.
    const outline = Sheets.bounds(front)!;
    expect(texts.slice(0, 2).every((text) => text.at.y < outline.min.y - 5 || text.at.y > outline.max.y + 5)).toBe(true);
    const section = Sheets.bounds(viewOf(drawing, "Across"))!;
    expect(texts[2].at.x).toBeCloseTo((section.min.x + section.max.x) / 2, 9);
    expect(texts[2].at.y).toBeLessThan(section.min.y);
  });

  it("states its scale under it when that is not the sheet's, and reads as the sheet's standard has it", async () => {
    const iso = await rendered(body("iso", "sectionView(front).through([20, 0]).name('Same'); sectionView(front).through([20, 0]).scale(2, 1).at(40, 0).label('K').name('Larger');"));
    expect(textsOf(iso, "Same")).toEqual(["A", "A", "A–A"]);
    expect(textsOf(iso, "Larger")).toEqual(["K", "K", "K–K (2 : 1)"]);
    const asme = await rendered(body("asme", "sectionView(front).through([20, 0]).name('Same'); sectionView(front).through([20, 0]).scale(2, 1).at(360, 0).label('K').name('Larger');"));
    expect(textsOf(asme, "Same")).toEqual(["A", "A", "SECTION A–A"]);
    expect(textsOf(asme, "Larger")).toEqual(["K", "K", "SECTION K–K  SCALE 2 : 1"]);
    // An American sheet's cutting line is wide all along, and its arrows leave from its ends.
    const [line] = entitiesOf(asme, "Same").filter((entity): entity is SheetCurve => entity.kind === "curve" && entity.layer === SECTION_LAYER);
    expect(line).toMatchObject({ width: "wide", lineType: "phantom" });
    const heads = entitiesOf(asme, "Same").filter((entity) => entity.kind === "fill").map((head) => (head as { outline: Vec2[] }).outline[0]);
    expect(heads.every((tip) => tip.x < (line.curve as { a: Vec2 }).a.x)).toBe(true);
  });
});

describe("a section view — what goes wrong", () => {
  it("is its row's error when the line misses the model, and what is written about it dangles", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const front = view(block, 'front').at(200, 200).name('Front');
      const a = sectionView(front).through([500, 0]).name('Missed');
      diameter(a.feature('Bore').internalFaces()).name('Bore');
      detailView(a).circle([0, 0], 5).name('Detail');
      sectionView(front).name('Nowhere');
      sectionView(front).through([0, 0], [0, 0]).name('No line');
      sectionView(front).through([0, 0], [1, 1]).vertical().name('Both');
      sectionView(front).through('here').name('Words');
      sectionView(front).through(front.feature('Nope').internalFaces()).name('No feature');
    `);
    expect(rowNamed(drawing, "Missed")).toMatchObject({ kind: "section-view", status: "error", view: null, message: expect.stringContaining("the cutting line does not pass through the model") });
    expect(rowNamed(drawing, "Missed").section).toMatchObject({ line: null, sight: null, label: "A" });
    expect(rowNamed(drawing, "Bore")).toMatchObject({ status: "error", message: expect.stringContaining("the view it is written about did not build") });
    expect(rowNamed(drawing, "Detail")).toMatchObject({ status: "error", message: expect.stringContaining("the parent view did not build") });
    expect(rowNamed(drawing, "Nowhere").message).toContain("nothing says where it cuts");
    expect(rowNamed(drawing, "No line").message).toContain("the same point");
    expect(rowNamed(drawing, "Both").message).toContain("two points already say which way the line runs");
    expect(rowNamed(drawing, "Words").message).toContain(".through() takes one point or two");
    expect(rowNamed(drawing, "No feature").message).toContain("has no feature 'Nope'");
    // The view that built is still there.
    expect(drawing.drawing.sheets[0].views).toHaveLength(1);
    expect(rowNamed(drawing, "Front").status).toBe("ok");
  });

  it("refuses what only another kind of view takes", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const front = view(block, 'front').at(200, 200);
      sectionView(front).through([20, 0]).rotate(30).name('Turned');
      sectionView(front).through([20, 0]).configuration('Long').name('Configured');
      detailView(front).circle([20, 4], 10).aligned(false).name('Aligned');
      detailView(front).name('No circle');
      detailView(front).circle([20, 4], -1).name('No radius');
      detailView(front).circle([500, 500], 3).name('Empty');
    `);
    expect(rowNamed(drawing, "Turned").message).toContain("a section view cannot be turned");
    expect(rowNamed(drawing, "Configured").message).toContain("a section view draws what its parent draws");
    expect(rowNamed(drawing, "Aligned").message).toContain("a detail view is lined up with nothing");
    expect(rowNamed(drawing, "No circle").message).toContain("nothing says what it shows");
    expect(rowNamed(drawing, "No radius").message).toContain(".circle(center, radius) takes");
    expect(rowNamed(drawing, "Empty").message).toContain("the circle holds nothing of the parent view");
  });
});

describe("a section view through a reference", () => {
  const body = `
    sheet('A3');
    const front = view(block, 'front').at(200, 200).name('Front');
    const top = projectedView(front, 'below').name('Top');
    sectionView(front).through(front.feature('Bore').internalFaces(face().cylinder())).name('Across');
    sectionView(top).through(top.feature('Holes').internalFaces(0).center()).horizontal().name('Through a hole');
    sectionView(top).through(top.feature('Bore').internalFaces(face().cylinder()), top.feature('Holes').internalFaces(1)).name('Slanted');
    sectionView(front).through(top.feature('Bore').internalFaces()).name('Another view');
  `;

  it("cuts where the reference is seen in the parent: a cylinder's axis, a circle's centre", async () => {
    const drawing = await rendered(body);
    // The bore is seen from the side in the front view: the middle of its axis.
    expect(rowNamed(drawing, "Across").section).toMatchObject({
      through: [{ kind: "reference", reference: "feature('Bore').internalFaces(…)" }],
      line: { model: [[20, -8], [20, 38]] },
    });
    expect(regionArea(viewOf(drawing, "Across"))).toBeCloseTo(1360, 6);
    // The first hole is at (80, 18): a cut along the block there goes through it alone.
    const hole = rowNamed(drawing, "Through a hole").section!;
    expect(hole.line!.model.map(([, y]) => y)).toEqual([18, 18]);
    expect(regionArea(viewOf(drawing, "Through a hole"))).toBeCloseTo(2082 - 8 * 12, 6);
    // From the bore's centre to the other hole's: a line at a slant, and a view turned with it.
    const slanted = rowNamed(drawing, "Slanted");
    expect(slanted.status, slanted.message).toBe("ok");
    expect(slanted.section!.line!.model).toEqual([[20, 0], [80, -18]]);
    const length = Math.hypot(60, 18);
    expect(slanted.section!.sight![0]).toBeCloseTo(18 / length, 12);
    expect(slanted.section!.sight![1]).toBeCloseTo(60 / length, 12);
    expect(rowNamed(drawing, "Another view")).toMatchObject({ status: "error", message: expect.stringContaining("a reference names geometry of the parent view") });
  });

  it("follows the model: the bore moved in the part file moves the cut", async () => {
    const session = sessionOf(body);
    await session.render();
    const part = session.project.read("block.part.js");
    expect(part).toContain("circle([20, 0], 12)");
    session.project.write("block.part.js", part.replace("circle([20, 0], 12)", "circle([26, 0], 12)").replace("circle([20, 0], 22)", "circle([26, 0], 22)"));
    const moved = await session.render();
    expect(rowNamed(moved, "Across").section!.line!.model).toEqual([[26, -8], [26, 38]]);
    expect(regionArea(viewOf(moved, "Across"))).toBeCloseTo(1360, 6);
    expect(rowNamed(moved, "Slanted").section!.line!.model).toEqual([[26, 0], [80, -18]]);
  });
});

describe("a detail view", () => {
  const body = `
    sheet('A3');
    const top = view(block, 'top').at(120, 180).name('Top');
    const corner = detailView(top).circle([92, -22], 14).at(300, 180).name('Corner');
    radius(corner.edges(edge().arc(10).nearest('y'))).name('Round');
    diameter(corner.feature('Holes').internalFaces(1)).name('Hole');
    diameter(corner.feature('Bore').internalFaces(face().cylinder())).name('Outside');
  `;

  it("shows what its parent draws inside the circle, cut exactly, twice as large where the statement puts it", async () => {
    const drawing = await rendered(body);
    const [top, corner] = [viewOf(drawing, "Top"), viewOf(drawing, "Corner")];
    expect(corner.scale).toEqual({ paper: 2, model: 1 });
    expect(corner.view).toEqual(top.view);
    // The circle's centre lands where .at() says.
    expect(Sheets.toPaper(corner, { x: 92, y: -22 })).toEqual({ x: 300, y: 180 });
    expect(corner.drawing.bounds).toEqual({ min: { x: 78, y: -36 }, max: { x: 106, y: -8 } });

    const centre = { x: 92, y: -22 };
    const parentEnds = top.drawing.entities.flatMap((entity) => Curves.endpoints(entity.curve) ?? []);
    expect(corner.drawing.entities.length).toBeGreaterThan(3);
    for (const entity of corner.drawing.entities) {
      // Nothing of any curve is outside the circle.
      for (const point of Curves.sample(entity.curve, 64)) {
        expect(distance(point, centre)).toBeLessThanOrEqual(14 + 1e-9);
      }
      // An end is on the circle, or it is an end the parent's curve has too.
      for (const end of Curves.endpoints(entity.curve) ?? []) {
        const onCircle = Math.abs(distance(end, centre) - 14) < 1e-9;
        expect(onCircle || parentEnds.some((known) => distance(known, end) < 1e-9), JSON.stringify(end)).toBe(true);
      }
      // Each is a stretch of a curve of the parent, of its kind and on its layer, with its sources.
      expect(entity.sources!.length).toBeGreaterThan(0);
    }
    // The rounded corner at (100, -30) is an arc still, and the hole at (80, -18) a stretch of its circle.
    const arcs = corner.drawing.entities.filter((entity) => entity.curve.kind === "arc").map((entity) => entity.curve as Extract<Curve2D, { kind: "arc" }>);
    expect(arcs.some((arc) => arc.radius === 10 && distance(arc.center, { x: 90, y: -20 }) < 1e-9)).toBe(true);
    expect(arcs.some((arc) => arc.radius === 4 && distance(arc.center, { x: 80, y: -18 }) < 1e-9)).toBe(true);
  });

  it("is named on its parent and under itself, and its row tells the circle three ways", async () => {
    const drawing = await rendered(body);
    const row = rowNamed(drawing, "Corner");
    expect(row).toMatchObject({ kind: "detail-view", status: "ok", properties: { scale: [2, 1], aligned: false, own: { scale: false, at: true } } });
    expect(row.detail).toEqual({
      parent: rowNamed(drawing, "Top").id,
      label: "A",
      ownLabel: false,
      center: { kind: "point", at: [92, -22] },
      radius: 14,
      circle: {
        model: { center: [92, -22], radius: 14 },
        paper: { center: [212, 158], radius: 14 },
        boundary: { center: [300, 180], radius: 28 },
      },
      shape: "circle",
      corners: null,
      rectangle: null,
    });
    const own = entitiesOf(drawing, "Corner").filter((entity) => entity.layer === SECTION_LAYER);
    const circles = own.filter((entity): entity is SheetCurve => entity.kind === "curve").map((entity) => entity.curve);
    expect(circles).toEqual([
      { kind: "circle", center: { x: 212, y: 158 }, radius: 14 },
      { kind: "circle", center: { x: 300, y: 180 }, radius: 28 },
    ]);
    expect(textsOf(drawing, "Corner")).toEqual(["A", "A (2 : 1)"]);
    const [letter, label] = own.filter((entity): entity is SheetText => entity.kind === "text");
    expect(distance(letter.at, { x: 212, y: 158 })).toBeGreaterThan(14 + 2.5);
    expect(label.at).toEqual({ x: 300, y: 180 - 28 - 5 });
  });

  it("states the model's own lengths, whatever its scale, and only of what it shows", async () => {
    const drawing = await rendered(body);
    expect(rowNamed(drawing, "Round").dimension).toMatchObject({ kind: "radius", value: 10, text: "R10", dangling: false });
    expect(rowNamed(drawing, "Hole").dimension).toMatchObject({ value: 8, text: "Ø8" });
    // The bore is at (20, 0): the parent draws it, the detail does not.
    expect(rowNamed(drawing, "Outside")).toMatchObject({ status: "error", message: expect.stringContaining("is not visible in this view") });
  });

  it("keeps its own centerlines inside its boundary", async () => {
    const drawing = await rendered(body);
    const marks = entitiesOf(drawing, "Corner").filter((entity): entity is SheetCurve => entity.kind === "curve" && entity.layer === CENTERLINE_LAYER);
    // The hole's center mark: at (80, -18) of the model, which is inside the circle.
    expect(marks.length).toBeGreaterThan(0);
    for (const mark of marks) {
      for (const point of Curves.sample(mark.curve, 8)) {
        expect(distance(point, { x: 300, y: 180 })).toBeLessThanOrEqual(28 + 1e-9);
      }
    }
  });

  it("of a section is hatched like it, inside its boundary; its centre may be a reference", async () => {
    const drawing = await rendered(`
      sheet('A3', { standard: 'asme' });
      const front = view(block, 'front').at(150, 200).name('Front');
      const a = sectionView(front).through([20, 0]).hatch({ angle: 60, spacing: 2 }).name('Across');
      const b = detailView(a).circle(a.feature('Counterbore').internalFaces(face().cylinder()), 14).scale(4, 1).at(320, 110).hiddenLines(true).name('Pocket');
      dimension(b.feature('Body').sideFaces(face().onPlane('xy')), b.feature('Counterbore').internalFaces(face().planar())).name('Depth');
    `);
    const row = rowNamed(drawing, "Pocket");
    expect(row.status, row.message).toBe("ok");
    // The counterbore is seen from the side: the middle of its axis, 4 above the underside.
    expect(row.detail).toMatchObject({ label: "B", center: { kind: "reference" }, circle: { model: { center: [0, 4], radius: 14 }, boundary: { center: [320, 110], radius: 56 } } });
    expect(textsOf(drawing, "Pocket")).toEqual(["B", "DETAIL B  SCALE 4 : 1"]);
    const hatches = hatchesOf(drawing, "Pocket");
    expect(hatches).toHaveLength(2);
    expect(hatches.every((hatch) => hatch.pattern.angle === 60 && hatch.pattern.spacing === 2 && (hatch.clip as ClipCircle).radius === 56)).toBe(true);
    const lines = hatches.flatMap((hatch) => Hatches.lines(hatch));
    expect(lines.length).toBeGreaterThan(20);
    for (const end of lines.flat()) {
      expect(distance(end, { x: 320, y: 110 })).toBeLessThanOrEqual(56 + 1e-9);
    }
    // Its own hidden lines: the section draws none, the detail asked for them.
    expect(viewOf(drawing, "Across").drawing.entities.some((entity) => entity.layer.startsWith("hidden"))).toBe(false);
    expect(rowNamed(drawing, "Pocket").properties).toMatchObject({ hiddenLines: true, own: { hiddenLines: true } });
    expect(rowNamed(drawing, "Depth").dimension).toMatchObject({ value: 8, text: "8" });
  });
});

describe("the letters of sections and details", () => {
  it("are one sequence over the drawing, in the order written, past the ones a statement states", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const front = view(block, 'front').at(200, 200);
      const first = sectionView(front).through([20, 0]).name('First');
      detailView(first).circle([0, 4], 10).name('Second');
      sectionView(front).through([80, 0]).label('A').at(330, 0).name('Third');
      sheet('A4');
      const top = view(block, 'top').at(100, 100);
      detailView(top).circle([80, 18], 8).name('Fourth');
    `);
    expect(rowNamed(drawing, "First").section).toMatchObject({ label: "B", ownLabel: false });
    expect(rowNamed(drawing, "Second").detail).toMatchObject({ label: "C", ownLabel: false });
    expect(rowNamed(drawing, "Third").section).toMatchObject({ label: "A", ownLabel: true });
    expect(rowNamed(drawing, "Fourth").detail).toMatchObject({ label: "D" });
    expect(textsOf(drawing, "First")).toEqual(["B", "B", "B–B"]);
  });

  it("leave out I, O and Q, and go on in pairs after Z", () => {
    const letters = ViewLabels.assign(new Array(26).fill(null));
    expect(letters.slice(0, 23).join("")).toBe("ABCDEFGHJKLMNPRSTUVWXYZ");
    expect(letters.slice(23)).toEqual(["AA", "AB", "AC"]);
    expect(ViewLabels.assign([null, "A", "B", null, "D", null])).toEqual(["C", "A", "B", "E", "D", "F"]);
  });
});

describe("section and detail views and the view cache", () => {
  const body = (at: string, label: string, hatch: string, through: string, precision: string) => `
    sheet('A3');
    const front = view(block, 'front').at(170, 210).name('Front');
    const a = sectionView(front).through(${through})${at}${label}${hatch}.name('Across');
    detailView(a).circle([0, 4], 14).at(330, 150).name('Pocket');
    diameter(a.feature('Bore').internalFaces(face().cylinder()))${precision}.name('Bore');
  `;

  it("cuts once: a move, a letter, a hatch or a dimension cuts nothing again, and another cutting point cuts that view alone", async () => {
    const session = sessionOf(body("", "", "", "[20, 0]", ""));
    const first = await session.render();
    expect(first.rows.filter((row) => row.status === "error")).toEqual([]);
    // The front view and the section are projected; the detail is a cut of the section's drawing.
    expect(first.cache).toEqual({ projections: 2, hits: 1 });
    expect(ViewCache.shared.getStats()).toMatchObject({ projections: 2, views: 2 });
    const section = viewOf(first, "Across").drawing;
    const detail = viewOf(first, "Pocket").drawing;

    ViewCache.shared.resetStats();
    session.write(body(".at(60, 0)", ".label('K')", ".hatch({ angle: 30, spacing: 4 })", "[20, 0]", ".precision(1)"));
    const moved = await session.render();
    expect(moved.cache).toEqual({ projections: 0, hits: 3 });
    expect(ViewCache.shared.getStats()).toMatchObject({ projections: 0, hits: 2 });
    expect(viewOf(moved, "Across").at).toEqual({ x: 60, y: 210 });
    // The very drawings of the render before: neither the cut nor the detail's clip was made again.
    expect(viewOf(moved, "Across").drawing).toBe(section);
    expect(viewOf(moved, "Pocket").drawing).toBe(detail);
    expect(textsOf(moved, "Across")).toEqual(["K", "K", "K–K"]);
    expect(rowNamed(moved, "Bore").dimension).toMatchObject({ text: "Ø12,0" });

    ViewCache.shared.resetStats();
    session.write(body("", "", "", "[14, 0]", ""));
    const recut = await session.render();
    expect(recut.cache).toEqual({ projections: 1, hits: 2 });
    expect(rowNamed(recut, "Front").projected).toBe(false);
    expect(rowNamed(recut, "Across").projected).toBe(true);
    expect(viewOf(recut, "Across").drawing).not.toBe(section);
    // 6 off the bore's axis the plane still touches its wall: the cut goes through the counterbore alone, along a chord of it.
    expect(regionArea(viewOf(recut, "Across"))).toBeCloseTo(60 * 30 - 2 * Math.sqrt(11 * 11 - 36) * 8, 4);
  });
});

describe("the section sheet — the fixture file, as pages", () => {
  let drawing: DrawingRender;
  let sheet: Sheet;

  /** Row ids are minted per render: a page is compared under the views' places instead, each view's own entities with it. */
  const placed = (rendered: DrawingRender): Sheet => {
    const [first] = rendered.drawing.sheets;
    const place = new Map(first.views.map((view, index) => [view.id, `view-${index + 1}`]));
    const rows = new Map(rendered.rows.map((row) => [row.id, row.name]));
    return {
      ...first,
      views: first.views.map((view) => ({ ...view, id: place.get(view.id)! })),
      entities: first.entities!.map((entity) => {
        const source = place.get(entity.source ?? "") ?? rows.get(entity.source ?? "");
        return source === undefined ? entity : { ...entity, source };
      }),
    };
  };

  beforeAll(async () => {
    drawing = await new Session().render();
    sheet = placed(drawing);
  });

  it("renders every row: the front and top views, section A–A through the bore, detail B of the counterbore, and their dimensions", () => {
    expect(drawing.rows.filter((row) => row.status === "error").map((row) => `${row.name}: ${row.message}`)).toEqual([]);
    expect(drawing.rows.map((row) => row.kind)).toEqual(["sheet", "view", "projected-view", "section-view", "dimension", "dimension", "detail-view", "dimension", "dimension"]);
    expect(drawing.rows.map((row) => row.name)).toEqual(["Sheet 1", "View 1", "Projected view 1", "Section view 1", "Bore", "Depth", "Detail view 1", "Counterbore", "Counterbore depth"]);
    expect(rowNamed(drawing, "Counterbore").dimension).toMatchObject({ value: 22, text: "Ø22" });
    expect(rowNamed(drawing, "Counterbore depth").dimension).toMatchObject({ value: 8, text: "8" });
    expect(textsOf(drawing, "Section view 1")).toEqual(["A", "A", "A–A"]);
    expect(textsOf(drawing, "Detail view 1")).toEqual(["B", "B (2 : 1)"]);
  });

  it("is the same SVG page as the golden file, with the hatch as strokes of one path per cut face", async () => {
    const svg = SvgWriter.writeSheet(sheet);
    await expect(svg).toMatchFileSnapshot("./golden/block-a3-section.svg");
    expect(SvgWriter.writeSheet(JSON.parse(JSON.stringify(sheet)))).toBe(svg);
    expect(svg).toContain('data-sheet-layer="hatch"');
    expect(svg).toContain('data-sheet-layer="section-lines"');
    expect(svg.match(/data-hatch="45 3"/g)).toHaveLength(4);
    expect(svg).toContain('data-text="A–A"');
    expect(svg).toContain('data-text="B (2 : 1)"');
  });

  it("is the same DXF as the golden file: the hatch exploded to lines on HATCH, the cutting line and circles on SECTION-LINES", async () => {
    const text = DxfWriter.writeSheet(sheet);
    await expect(text.replace(/\r\n/g, "\n")).toMatchFileSnapshot("./golden/block-a3-section.dxf");
    const read = DxfReader.read(text);
    const on = (layer: string) => read.entities.filter((entity) => entity.layer === layer);
    const hatches = (sheet.entities ?? []).filter((entity): entity is SheetHatch => entity.kind === "hatch");
    const lines = hatches.flatMap((hatch) => Hatches.lines(hatch));
    expect(on("HATCH")).toHaveLength(lines.length);
    expect(on("HATCH").every((entity) => entity.curve.kind === "line")).toBe(true);
    const drawn = on("HATCH").map((entity) => entity.curve as Extract<Curve2D, { kind: "line" }>);
    lines.forEach(([a, b], index) => {
      expect(distance(drawn[index].a, a)).toBeLessThan(1e-9);
      expect(distance(drawn[index].b, b)).toBeLessThan(1e-9);
    });
    // The cutting line, its two end strokes and two arrow shafts, two arrowheads of three sides each, and the detail's two circles.
    const kinds = on("SECTION-LINES").map((entity) => entity.curve.kind);
    expect(kinds.filter((kind) => kind === "line")).toHaveLength(5 + 2 * 3);
    expect(kinds.filter((kind) => kind === "circle")).toHaveLength(2);
    expect(kinds).toHaveLength(13);
    expect(read.texts.map((text) => text.lines.join(" "))).toEqual(expect.arrayContaining(["A", "A–A", "B", "B (2 : 1)"]));
  });

  it("reads as an American sheet has it when its standard is 'asme'", async () => {
    const session = new Session();
    const source = session.project.read(ENTRY);
    session.project.write(ENTRY, source.replace("standard: 'iso'", "standard: 'asme'"));
    const asme = await session.render();
    expect(asme.rows.filter((row) => row.status === "error").map((row) => `${row.name}: ${row.message}`)).toEqual([]);
    expect(textsOf(asme, "Section view 1")).toEqual(["A", "A", "SECTION A–A"]);
    expect(textsOf(asme, "Detail view 1")).toEqual(["B", "DETAIL B  SCALE 2 : 1"]);
    const svg = SvgWriter.writeSheet(placed(asme));
    await expect(svg).toMatchFileSnapshot("./golden/block-a3-section-asme.svg");
  });
});
