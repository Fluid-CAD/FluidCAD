// The kinds of section beside the plain full one, rendered end to end from
// `*.drawing.js` files of the block and the flange fixtures: the offset
// section along a stepped line, the half section, the unfolded (aligned)
// section along a line with a bend, and the section taken from a
// `section()` of the part — the cut and its hatch, the cutting line on the
// parent, dimensions on each, the view cache, and the page as SVG and DXF.
//
// The pages are held as golden files; regenerate with
// `npx vitest run lib/tests/drawing/section-kinds.test.ts -u` only when a
// change to the output is meant.

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { BrowserEngineHost } from "../../browser/index.js";
import { CENTERLINE_LAYER, DxfReader, DxfWriter, Hatches, SECTION_LAYER, SvgWriter } from "../../io/drawing/index.js";
import type { Sheet, SheetFill, SheetHatch } from "../../io/drawing/index.js";
import { ViewCache } from "../../features/drawing/view-cache.js";
import { SheetFurniture } from "../../features/drawing/sheet-furniture.js";
import type { DrawingRender } from "../../rendering/drawing-scene.js";
import { SiteFonts } from "../io/drawing/site-fonts.js";
import { ViewSession, curvesOf, entitiesOf, errorsOf, hatchesOf, pageOf, regionArea, rendered, rowNamed, sessionOf, textsOf, viewOf } from "./view-session.js";
import { SectionLines } from "../../drafting/section-line.js";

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

/** The block's profile cut along its length at a depth that misses every hole: the base, the pad and the ramp. */
const PROFILE_LEFT = 50 * 12 + 40 * 18 + ((18 + 8) / 2) * 10;
const PROFILE_RIGHT = 50 * 12 + (8 * 8) / 2;
const BORE = 12 * 22 + 22 * 8;
const HOLE = 8 * 12;

describe("an offset section — a stepped cutting line", () => {
  it("cuts along each cutting stretch and leaves the step out: the hatch has the area of both profiles, and no line stands where the line steps", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const top = view(block, 'top').at(60, 110).name('Top');
      sectionView(top).through([-10, 18], [50, 18], [50, 0], [110, 0]).name('Offset');
    `);
    expect(errorsOf(drawing)).toEqual([]);
    const section = viewOf(drawing, "Offset");
    // 18 off the middle up to X = 50, where no hole is; along the middle beyond, past the ramp's foot.
    expect(regionArea(section)).toBeCloseTo(PROFILE_LEFT + PROFILE_RIGHT, 6);
    expect(section.drawing.regions).toHaveLength(2);
    // The two cut faces meet at X = 50 with nothing drawn between them: the step is where the cut turns, not an edge of the part.
    const upright = section.drawing.entities.filter(({ curve }) => curve.kind === "line" && Math.abs(curve.a.x - 50) < 1e-6 && Math.abs(curve.b.x - 50) < 1e-6);
    expect(upright).toEqual([]);
    // Every curve still names what it came from.
    expect(section.drawing.entities.every((entity) => (entity.sources ?? []).length > 0)).toBe(true);
    // One hatch origin: the lines run on across the step.
    const hatches = hatchesOf(drawing, "Offset");
    expect(hatches).toHaveLength(2);
    expect(hatches[0].origin).toEqual(hatches[1].origin);
  });

  it("draws the stepped line on the parent: wide at its ends and its corners, an arrow and the letter at each end", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const top = view(block, 'top').at(60, 110).name('Top');
      sectionView(top).through([-10, 18], [50, 18], [50, 0], [110, 0]).name('Offset');
    `);
    const row = rowNamed(drawing, "Offset");
    expect(row.section).toMatchObject({
      kind: "offset",
      stepped: false,
      half: null,
      named: null,
      sight: [0, 1],
      line: { model: [[-10, 18], [110, 0]], paper: [[50, 128], [170, 110]] },
      path: { model: [[-10, 18], [50, 18], [50, 0], [110, 0]], paper: [[50, 128], [110, 128], [110, 110], [170, 110]] },
    });
    const lines = curvesOf(drawing, "Offset", SECTION_LAYER);
    const [path] = lines;
    expect(path).toMatchObject({ width: "narrow", lineType: "chain", curve: { kind: "polyline", closed: false } });
    expect((path.curve as { points: unknown[] }).points).toHaveLength(4);
    // A stroke over each end, two over each corner — one along each stretch that meets there — and the two arrows' shafts.
    expect(lines.filter((line) => line.width === "wide")).toHaveLength(2 + 2 * 2 + 2);
    expect(entitiesOf(drawing, "Offset").filter((entity): entity is SheetFill => entity.kind === "fill")).toHaveLength(2);
    expect(textsOf(drawing, "Offset")).toEqual(["A", "A", "A–A"]);
  });

  it("passes through the points of .stepped(): a cut through the bore and a hole shows both, and follows them", async () => {
    const body = `
      sheet('A3');
      const top = view(block, 'top').at(240, 110).name('Top');
      const c = sectionView(top).through(top.feature('Bore').internalFaces(face().cylinder()), top.feature('Holes').internalFaces(0)).stepped().horizontal().name('Stepped');
      diameter(c.feature('Bore').internalFaces(face().cylinder())).name('Bore');
      diameter(c.feature('Holes').internalFaces(0)).name('Hole');
      dimension(c.feature('Bore').internalFaces(face().cylinder()), c.feature('Holes').internalFaces(0)).name('Pitch');
    `;
    const session = sessionOf(body);
    const drawing = await session.render();
    expect(errorsOf(drawing)).toEqual([]);
    // Along the middle through the bore and its counterbore, 18 off it through the hole.
    expect(regionArea(viewOf(drawing, "Stepped"))).toBeCloseTo(PROFILE_LEFT - BORE + PROFILE_RIGHT - HOLE, 6);
    expect(rowNamed(drawing, "Bore").dimension).toMatchObject({ value: 12, text: "Ø12" });
    expect(rowNamed(drawing, "Hole").dimension).toMatchObject({ value: 8, text: "Ø8" });
    expect(rowNamed(drawing, "Pitch").dimension).toMatchObject({ value: 60, text: "60" });
    const row = rowNamed(drawing, "Stepped");
    expect(row.section).toMatchObject({ kind: "offset", stepped: true, direction: "horizontal", through: [{ kind: "reference" }, { kind: "reference" }] });
    // The line runs to the left, past the outline at both ends, and steps halfway between the bore (X = 20) and the hole (X = 80).
    expect(row.section!.path!.model).toEqual([[108, 18], [50, 18], [50, 0], [-8, 0]]);
    // Where the statement's own points are, in turn: what a page takes each by. And the very line the shared rule gives a page for them.
    expect(row.section!.points!.model).toEqual([[20, 0], [80, 18]]);
    expect(row.section!.points!.paper).toEqual([[260, 110], [320, 128]]);
    expect(SectionLines.stepped([{ x: 20, y: 0 }, { x: 80, y: 18 }], "horizontal", { low: -108, high: 8 })).toEqual([{ x: 108, y: 18 }, { x: 50, y: 18 }, { x: 50, y: 0 }, { x: -8, y: 0 }]);
    // The block saves no section(): there is none to cut along.
    expect(row.section!.sections).toEqual([]);

    // The hole moved in the part file moves the step and the stretch through it.
    session.project.write("block.part.js", session.project.read("block.part.js").replace("circle([80, 18], 8);", "circle([70, 24], 8);"));
    const moved = await session.render();
    expect(errorsOf(moved)).toEqual([]);
    expect(rowNamed(moved, "Stepped").section!.path!.model).toEqual([[108, 24], [45, 24], [45, 0], [-8, 0]]);
    expect(rowNamed(moved, "Pitch").dimension).toMatchObject({ value: 50 });
  });

  it("is its row's error for a line that does not cut and step in turn, and for points .stepped() cannot follow", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const top = view(block, 'top').at(60, 110).name('Top');
      sectionView(top).through([0, 0], [10, 0], [10, 10]).name('Ends on a step');
      sectionView(top).through([0, 0], [10, 0], [10, 10], [30, 20]).name('Not parallel');
      sectionView(top).through([0, 0], [10, 0], [20, 10], [30, 10]).name('Not square');
      sectionView(top).through([0, 0], [10, 0], [10, 10], [30, 10]).vertical().name('Both');
      sectionView(top).through([0, 0], [0, 10]).stepped().horizontal().name('Out of turn');
      sectionView(top).through([0, 0], [10, 0], [10, 0], [20, 0]).name('Twice');
      sectionView(top).through([20, 0], [80, 18]).stepped().half().name('Two kinds');
    `);
    for (const name of ["Ends on a step", "Not parallel", "Not square"]) {
      expect(rowNamed(drawing, name), name).toMatchObject({ status: "error", message: expect.stringContaining("are no stepped line") });
      expect(rowNamed(drawing, name).section).toMatchObject({ line: null, path: null, sight: null });
    }
    expect(rowNamed(drawing, "Both").message).toContain("the points already say which way the line runs");
    expect(rowNamed(drawing, "Out of turn").message).toContain("these do not follow one another that way");
    expect(rowNamed(drawing, "Twice").message).toContain("points 2 and 3 of the cutting line are the same point");
    expect(rowNamed(drawing, "Two kinds").message).toContain("three kinds of section");
  });
});

describe("a half section", () => {
  const body = (modifiers: string) => `
    sheet('A3');
    const plan = view(flange, 'top').at(140, 200).name('Plan');
    const a = sectionView(plan).through([0, 0])${modifiers}.name('Half');
    diameter(a.feature('Bore').internalFaces()).name('Bore');
    dimension(a.feature('Disc').startFaces(), a.feature('Hub').endFaces()).name('Height');
  `;
  /** What a cut along a diameter leaves of half the flange: the disc and the hub outside the bore. */
  const HALF = 40 * 12 + 10 * 18;

  it("cuts a quarter away: one half of the view is hatched, the other shows the outside, with a centerline where they meet", async () => {
    const drawing = await rendered(body(".half()"));
    expect(errorsOf(drawing)).toEqual([]);
    const section = viewOf(drawing, "Half");
    // The half the line runs into, up the paper: the one with the hole at 90°.
    expect(regionArea(section)).toBeCloseTo(HALF - 10 * 12, 6);
    // The hatch keeps to the upper half of the view.
    const lines = hatchesOf(drawing, "Half").flatMap((hatch) => Hatches.lines(hatch));
    expect(lines.length).toBeGreaterThan(10);
    expect(lines.flat().every((end) => end.y >= section.at.y - 1e-9)).toBe(true);
    // The other half is drawn whole: the hub's and the disc's outline below the middle.
    expect(section.drawing.entities.some(({ curve }) => curve.kind === "line" && Math.min(curve.a.y, curve.b.y) < -40)).toBe(true);
    // No edge where the cut ends: the two halves are one part.
    const across = section.drawing.entities.filter(({ curve }) => curve.kind === "line" && Math.abs(curve.a.y) < 1e-6 && Math.abs(curve.b.y) < 1e-6);
    expect(across).toEqual([]);
    // One chain line along the middle, on the centerlines' layer, past the view at both ends.
    const centerlines = curvesOf(drawing, "Half", CENTERLINE_LAYER).filter((line) => line.curve.kind === "line" && Math.abs(line.curve.a.y - section.at.y) < 1e-9 && Math.abs(line.curve.b.y - section.at.y) < 1e-9);
    expect(centerlines).toHaveLength(1);
    expect(centerlines[0]).toMatchObject({ lineType: "chain", width: "narrow" });
    // Both kinds of half are dimensioned, with the model's own values.
    expect(rowNamed(drawing, "Bore").dimension).toMatchObject({ value: 20, text: "Ø20" });
    expect(rowNamed(drawing, "Height").dimension).toMatchObject({ value: 30 });
  });

  it("draws its cutting line from the middle to the end of the cut half, with one arrow and one letter", async () => {
    const drawing = await rendered(body(".half()"));
    const row = rowNamed(drawing, "Half");
    expect(row.section).toMatchObject({ kind: "half", half: "end", sight: [-1, 0], line: { model: [[0, 0], [0, 58]], paper: [[140, 200], [140, 258]] } });
    expect(entitiesOf(drawing, "Half").filter((entity): entity is SheetFill => entity.kind === "fill")).toHaveLength(1);
    expect(textsOf(drawing, "Half")).toEqual(["A", "A–A"]);
  });

  it("cuts the other half with .half('start'), and .flip() looks at the same cut from the other side", async () => {
    const start = await rendered(body(".half('start')"));
    // The lower half has no hole on the line.
    expect(regionArea(viewOf(start, "Half"))).toBeCloseTo(HALF, 6);
    expect(rowNamed(start, "Half").section).toMatchObject({ half: "start", line: { model: [[0, 0], [0, -58]] } });

    const flipped = await rendered(body(".half().flip()"));
    const section = viewOf(flipped, "Half");
    expect(rowNamed(flipped, "Half").section).toMatchObject({ half: "end", flip: true, sight: [1, 0], line: { model: [[0, 0], [0, 58]] } });
    // The same half is cut — the one with the hole — and seen from the left it is still the upper half of the view.
    expect(regionArea(section)).toBeCloseTo(HALF - 10 * 12, 6);
    const lines = hatchesOf(flipped, "Half").flatMap((hatch) => Hatches.lines(hatch));
    expect(lines.flat().every((end) => end.y >= section.at.y - 1e-9)).toBe(true);
    // On a first angle sheet it sits where it looks: to the right of its parent now.
    expect(section.at.x).toBeGreaterThan(viewOf(flipped, "Plan").at.x);
  });

  it("is cut from half-way between two points, towards the second", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const plan = view(flange, 'top').at(140, 200).name('Plan');
      sectionView(plan).through([-60, 0], [60, 0]).half().name('Half');
      sectionView(plan).through([0, 0], [10, 0], [10, 10], [20, 10]).half().name('Stepped');
    `);
    expect(rowNamed(drawing, "Half").section).toMatchObject({ line: { model: [[0, 0], [60, 0]] }, sight: [0, 1] });
    // Along the X axis to the right: no hole on it.
    expect(regionArea(viewOf(drawing, "Half"))).toBeCloseTo(HALF, 6);
    expect(rowNamed(drawing, "Stepped").message).toContain("a half section is cut along a straight line");
  });
});

describe("a center mark in a view that shows part of a cylinder", () => {
  /** How far the arms of the mark at the view's origin reach from it, along the paper's X. */
  const reach = (drawing: DrawingRender, name: string) => {
    const view = viewOf(drawing, name);
    const ends = curvesOf(drawing, name, CENTERLINE_LAYER).flatMap((line) => (line.curve.kind === "line" ? [line.curve.a, line.curve.b] : []));
    return Math.max(0, ...ends.filter((end) => Math.abs(end.y - view.at.y) < 1e-9).map((end) => Math.abs(end.x - view.at.x)));
  };

  it("runs out to the largest circle the view draws whole, not to one it shows a part of", async () => {
    const drawing = await rendered(`
      sheet('A3');
      view(flange, 'top').at(100, 200).name('Whole');
      view(flange, 'top').at(250, 200).crop({ from: [-60, -60], to: [12, 60] }).name('Cropped');
      view(flange, 'top').at(100, 80).crop({ from: [-60, -60], to: [5, 60] }).name('Through the bore');
      const front = view(flange, 'front').at(300, 80).name('Front');
      sectionView(front).through([0, 6]).horizontal().half().aligned(false).at(250, 80).name('Half');
    `);
    expect(errorsOf(drawing)).toEqual([]);
    // The whole view: past the disc's rim, 50 from the middle, by the 3 mm a centerline runs on.
    expect(reach(drawing, "Whole")).toBeCloseTo(53, 9);
    // Cut off at X = 12: the bore is whole, the hub and the disc are not.
    expect(reach(drawing, "Cropped")).toBeCloseTo(13, 9);
    // Cut off through the bore itself: nothing round about the middle is whole, and there is no mark.
    expect(reach(drawing, "Through the bore")).toBe(0);
    // A half section through the disc, seen from above: the hub stands on the side that is not cut, half a circle — the disc's rim is whole.
    const hub = viewOf(drawing, "Half").drawing.entities.filter(({ curve }) => curve.kind === "arc" && Math.abs(curve.radius - 20) < 1e-9);
    expect(hub.reduce((sum, { curve }) => sum + (curve.kind === "arc" ? curve.end - curve.start : 0), 0)).toBeCloseTo(Math.PI, 6);
    expect(reach(drawing, "Half")).toBeCloseTo(53, 9);
  });
});

describe("an unfolded section — a cutting line with a bend", () => {
  const body = `
    sheet('A3');
    const plan = view(flange, 'top').at(80, 90).name('Plan');
    const b = sectionView(plan).through([0, 60], [0, 0], [51.96152422706632, -30]).unfolded().name('Unfolded');
    diameter(b.feature('Holes').internalFaces(1)).name('Lower hole');
    diameter(b.feature('Holes').internalFaces(2)).name('Upper hole');
    dimension(b.feature('Holes').internalFaces(1), b.feature('Holes').internalFaces(2)).name('Spread');
    dimension(b.feature('Disc').startFaces(), b.feature('Hub').endFaces()).name('Height');
    diameter(b.feature('Holes').internalFaces(0)).name('Third hole');
  `;

  it("cuts along both stretches and lays them side by side: two holes and the bore, as wide as the stretches are long", async () => {
    const drawing = await rendered(body);
    const section = viewOf(drawing, "Unfolded");
    // A whole cut along a diameter, with a hole in each half: the line bends to meet the second.
    expect(regionArea(section)).toBeCloseTo(100 * 12 + 40 * 18 - 20 * 30 - 2 * 10 * 12, 5);
    const bounds = section.drawing.bounds!;
    // Each stretch runs 50 from the middle to the rim: the view is as high as both together, and as wide as the flange is thick.
    expect(bounds.max.y - bounds.min.y).toBeCloseTo(100, 6);
    expect(bounds.max.x - bounds.min.x).toBeCloseTo(30, 6);
    expect(rowNamed(drawing, "Unfolded").section).toMatchObject({ kind: "unfolded", sight: [1, 0] });
    expect(rowNamed(drawing, "Unfolded").section!.path!.model).toHaveLength(3);
    expect(textsOf(drawing, "Unfolded")).toEqual(["A", "A", "A–A"]);
  });

  it("states the model's own values in every stretch, and the unfolded distance between two", async () => {
    const drawing = await rendered(body);
    expect(rowNamed(drawing, "Lower hole").dimension).toMatchObject({ value: 10, text: "Ø10" });
    expect(rowNamed(drawing, "Upper hole").dimension).toMatchObject({ value: 10, text: "Ø10" });
    // Each hole is 35 from the middle along its own stretch.
    expect(rowNamed(drawing, "Spread").dimension!.value).toBeCloseTo(70, 6);
    expect(rowNamed(drawing, "Height").dimension).toMatchObject({ value: 30 });
    // The hole at 210° is on neither stretch.
    expect(rowNamed(drawing, "Third hole")).toMatchObject({ status: "error", message: expect.stringContaining("is not visible in this view") });
    // The two holes' diameters are drawn in different halves of the view.
    const section = viewOf(drawing, "Unfolded");
    const middle = (name: string) => {
      const ys = entitiesOf(drawing, name).flatMap((entity) => (entity.kind === "curve" && entity.curve.kind === "line" ? [entity.curve.a.y, entity.curve.b.y] : []));
      return ys.reduce((sum, y) => sum + y, 0) / ys.length - section.at.y;
    };
    expect(middle("Upper hole")).toBeGreaterThan(20);
    expect(middle("Lower hole")).toBeLessThan(-20);
  });

  it("needs a line with a bend, and refuses one that turns back", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const plan = view(flange, 'top').at(80, 90).name('Plan');
      sectionView(plan).through([0, 60], [0, 0]).unfolded().name('Straight');
      sectionView(plan).through([0, 0]).unfolded().name('One point');
      sectionView(plan).through([0, 60], [0, 0], [0, 30]).unfolded().name('Back');
    `);
    expect(rowNamed(drawing, "Straight").message).toContain(".unfolded() takes a line with a bend");
    expect(rowNamed(drawing, "One point").message).toContain(".unfolded() takes a line with a bend");
    expect(rowNamed(drawing, "Back").message).toContain("turns back on itself at point 2");
  });
});

describe("a section taken from a section() of the part", () => {
  const body = `
    sheet('A3');
    const plan = view(flange, 'top').at(100, 200).name('Plan');
    const a = sectionView(plan).section('Middle').name('Named');
    diameter(a.feature('Bore').internalFaces()).name('Bore');
    const side = view(flange, 'right').at(300, 200).name('Side');
    sectionView(side).section('Middle').name('Skew');
    sectionView(plan).section('Nope').name('Missing');
    sectionView(plan).section('Middle').through([0, 0]).name('Both');
  `;

  it("cuts where the plane is seen edge-on in the parent, seen from the side the part's section keeps", async () => {
    const drawing = await rendered(body);
    // The YZ plane through the bore and the hole at 90°.
    expect(regionArea(viewOf(drawing, "Named"))).toBeCloseTo(100 * 12 + 40 * 18 - 20 * 30 - 10 * 12, 6);
    expect(rowNamed(drawing, "Named").section).toMatchObject({ named: "Middle", kind: "full", through: [], sight: [-1, 0], line: { model: [[0, -58], [0, 58]] } });
    // The rows of a section say which of the part's section()s its parent sees edge-on: Middle from above, none from the side it is seen flat from. A named cut has no points of its own.
    expect(rowNamed(drawing, "Named").section).toMatchObject({ sections: ["Middle"], points: null });
    expect(rowNamed(drawing, "Skew").section!.sections).toEqual([]);
    expect(rowNamed(drawing, "Bore").dimension).toMatchObject({ value: 20 });
  });

  it("says which views a plane is square to when this one is not, and which sections the part has", async () => {
    const drawing = await rendered(body);
    const skew = rowNamed(drawing, "Skew");
    expect(skew).toMatchObject({ status: "error", message: expect.stringContaining("section('Middle') is not square to this view") });
    expect(skew.message).toContain("It is square to the 'front', 'back', 'top', 'bottom' views");
    expect(rowNamed(drawing, "Missing").message).toContain("the part 'Flange' has no section('Nope')");
    expect(rowNamed(drawing, "Missing").message).toContain("It has 'Middle'");
    expect(rowNamed(drawing, "Both").message).toContain(".section('Middle') says where the cut is");
  });

  it("follows the plane when the part moves it", async () => {
    const session = sessionOf(body);
    await session.render();
    session.project.write("flange.part.js", session.project.read("flange.part.js").replace("section('Middle', 'yz');", "section('Middle', 'yz', { offset: 30, flip: true });"));
    const moved = await session.render();
    const row = rowNamed(moved, "Named");
    expect(row.status, row.message).toBe("ok");
    // 30 along X, and seen from the other side.
    expect(row.section).toMatchObject({ sight: [1, 0] });
    expect(row.section!.line!.model.map(([x]) => x)).toEqual([30, 30]);
    // A chord of the disc 30 off its middle, 80 long, and nothing of the hub or the bore: the cut passes 0.31 from the hole at 330°.
    const chord = 2 * Math.sqrt(50 * 50 - 30 * 30);
    const hole = 2 * Math.sqrt(25 - (35 * Math.cos(Math.PI / 6) - 30) ** 2);
    expect(regionArea(viewOf(moved, "Named"))).toBeCloseTo((chord - hole) * 12, 4);
    expect(rowNamed(moved, "Bore")).toMatchObject({ status: "error" });
  });
});

describe("the kinds of section and the view cache", () => {
  const body = (at: string, label: string, precision: string, corner: string, half: string) => `
    sheet('A3');
    const plan = view(flange, 'top').at(80, 215).name('Plan');
    const a = sectionView(plan).through([0, 0])${half}.flip()${label}.name('Half');
    diameter(a.feature('Bore').internalFaces())${precision}.name('Bore');
    const b = sectionView(plan).through([0, 60], [0, 0], [51.96, -30]).unfolded()${at}.name('Unfolded');
    const top = view(block, 'top').at(270, 225).name('Top');
    sectionView(top).through([-10, 18], [${corner}, 18], [${corner}, 0], [110, 0]).name('Offset');
  `;

  it("cuts each once: a move, a letter or a dimension's precision cuts nothing again, and a changed line cuts its own view alone", async () => {
    const session = sessionOf(body("", "", "", "50", ".half()"));
    const first = await session.render();
    expect(errorsOf(first)).toEqual([]);
    // The two parents and the three sections.
    expect(first.cache).toEqual({ projections: 5, hits: 0 });
    const kept = ["Half", "Unfolded", "Offset"].map((name) => viewOf(first, name).drawing);

    ViewCache.shared.resetStats();
    session.write(body(".at(300, 0)", ".label('K')", ".precision(2)", "50", ".half()"));
    const moved = await session.render();
    expect(errorsOf(moved)).toEqual([]);
    expect(moved.cache).toEqual({ projections: 0, hits: 5 });
    expect(["Half", "Unfolded", "Offset"].map((name) => viewOf(moved, name).drawing)).toEqual(kept);
    ["Half", "Unfolded", "Offset"].forEach((name, index) => expect(viewOf(moved, name).drawing).toBe(kept[index]));
    expect(rowNamed(moved, "Bore").dimension).toMatchObject({ text: "Ø20,00" });

    // The step moved: the offset section alone is cut again.
    ViewCache.shared.resetStats();
    session.write(body(".at(300, 0)", ".label('K')", ".precision(2)", "45", ".half()"));
    const stepped = await session.render();
    expect(stepped.cache).toEqual({ projections: 1, hits: 4 });
    expect(rowNamed(stepped, "Offset").projected).toBe(true);

    // The other half: the half section alone.
    ViewCache.shared.resetStats();
    session.write(body(".at(300, 0)", ".label('K')", ".precision(2)", "45", ".half('start')"));
    const other = await session.render();
    expect(other.cache).toEqual({ projections: 1, hits: 4 });
    expect(rowNamed(other, "Half").projected).toBe(true);
  });

  it("is one cut for a stepped line whose ends moved along their own stretches", async () => {
    const line = (from: number, to: number) => `
      sheet('A3');
      const top = view(block, 'top').at(270, 225).name('Top');
      sectionView(top).through([${from}, 18], [50, 18], [50, 0], [${to}, 0]).name('Offset');
    `;
    const session = sessionOf(line(-10, 110));
    await session.render();
    ViewCache.shared.resetStats();
    session.write(line(-4, 104));
    const shorter = await session.render();
    expect(shorter.cache).toEqual({ projections: 0, hits: 2 });
    expect(rowNamed(shorter, "Offset").section!.path!.model[0]).toEqual([-4, 18]);
  });
});

describe("the sections sheet — the fixture file, as pages", () => {
  let drawing: DrawingRender;
  let sheet: Sheet;

  beforeAll(async () => {
    drawing = await new ViewSession("flange-sections.drawing.js").render();
    sheet = pageOf(drawing);
  });

  it("renders every row: a half section and an unfolded one of the flange, an offset one of the block, and their dimensions", () => {
    expect(errorsOf(drawing)).toEqual([]);
    expect(drawing.rows.filter((row) => row.kind === "section-view").map((row) => row.section!.kind)).toEqual(["half", "unfolded", "offset"]);
    expect(drawing.rows.filter((row) => row.kind === "dimension").map((row) => `${row.name} ${row.dimension!.text}`)).toEqual([
      "Bore Ø20", "Height 30", "Hole Ø10", "Spread 70", "Mounting hole Ø8", "Pitch 60",
    ]);
    expect(drawing.rows.flatMap((row) => row.warnings)).toEqual([]);
  });

  it("is the same SVG page as the golden file", async () => {
    const svg = SvgWriter.writeSheet(sheet);
    await expect(svg).toMatchFileSnapshot("./golden/flange-a3-sections.svg");
    expect(SvgWriter.writeSheet(JSON.parse(JSON.stringify(sheet)))).toBe(svg);
    for (const label of ["A–A", "B–B", "C–C"]) {
      expect(svg).toContain(`data-text="${label}"`);
    }
  });

  it("is the same DXF as the golden file, with every hatch line the page draws", async () => {
    const text = DxfWriter.writeSheet(sheet);
    await expect(text.replace(/\r\n/g, "\n")).toMatchFileSnapshot("./golden/flange-a3-sections.dxf");
    const read = DxfReader.read(text);
    const hatches = (sheet.entities ?? []).filter((entity): entity is SheetHatch => entity.kind === "hatch");
    expect(read.entities.filter((entity) => entity.layer === "HATCH")).toHaveLength(hatches.flatMap((hatch) => Hatches.lines(hatch)).length);
    expect(read.entities.filter((entity) => entity.layer === "SECTION-LINES").length).toBeGreaterThan(20);
    expect(read.texts.map((line) => line.lines.join(" "))).toEqual(expect.arrayContaining(["A–A", "B–B", "C–C"]));
  });
});
