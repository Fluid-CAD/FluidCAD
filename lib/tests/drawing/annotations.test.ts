// The annotations of a drawing beside its linear dimensions, end to end:
// diameters, radii and angles, how a value is stated, centerlines and center
// marks, notes with leaders, the sheet's style, and what a dangling row
// remembers. The fixture part `fixtures/drawing/block.part.js` — a stepped
// block with a ramp, a counterbored bore, two holes and two rounded corners
// — and drawing files written here, evaluated as a host evaluates them,
// against the real kernel.
//
// The annotated page is held as a golden file; regenerate with
// `npx vitest run lib/tests/drawing/annotations.test.ts -u` only when a
// change to the output is meant.

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { fileURLToPath } from "node:url";
import { BrowserEngineHost } from "../../browser/index.js";
import type { BrowserRenderResult } from "../../browser/index.js";
import { CENTERLINE_LAYER, DIMENSION_LAYER, DxfWriter, NOTE_LAYER, SheetStyles, Sheets, SvgWriter } from "../../io/drawing/index.js";
import type { Sheet, SheetCurve, SheetEntity, SheetFill, SheetText, SheetView, Vec2, Vec3 } from "../../io/drawing/index.js";
import { ViewCache } from "../../features/drawing/view-cache.js";
import { AnnotationGhosts } from "../../features/drawing/annotation-ghosts.js";
import { SheetFurniture } from "../../features/drawing/sheet-furniture.js";
import type { DrawingRender, DrawingRow } from "../../rendering/drawing-scene.js";
import { ScriptProject } from "../helpers/script-project.js";
import { SiteFonts } from "../io/drawing/site-fonts.js";

const FIXTURES = fileURLToPath(new URL("../fixtures/drawing", import.meta.url));
const ENTRY = "block.drawing.js";

/** A project of the fixture files and a host that renders one of its files, pass after pass. */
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

  /** One render that compiled, as its drawing. */
  async render(): Promise<DrawingRender> {
    const outcome = await this.pass();
    expect(outcome.compileError).toBeNull();
    expect(outcome.sceneKind).toBe("drawing");
    return outcome.drawing!;
  }
}

const IMPORTS = [
  "import { drawing, sheet, view, projectedView, dimension, diameter, radius, angle, centerline, centerMark, note } from 'fluidcad/drawing';",
  "import { edge, face } from 'fluidcad/filters';",
];

/** A session whose drawing file is `body` on an A3 sheet with the block's front view, the view under it and the one to its right. */
function sessionOf(body: string, options: { sheet?: string; front?: string; top?: string; imports?: string; model?: string } = {}): Session {
  const session = new Session();
  session.project.write(ENTRY, [
    ...IMPORTS,
    options.imports ?? "import { block } from './block.part.js';",
    "export const blockDrawing = drawing('Block', () => {",
    options.sheet ?? "sheet('A3', { standard: 'iso' });",
    options.front ?? `const front = view(${options.model ?? "block"}, 'front').at(95, 205);`,
    options.top ?? "const top = projectedView(front, 'below').at(0, 95);",
    "const side = projectedView(front, 'right').at(285, 0);",
    body,
    "});",
  ].join("\n"));
  return session;
}

/** A model point on the paper, through one view. */
function onPaper(view: SheetView, p: Vec3): Vec2 {
  const { origin, x, y } = view.view;
  const d: Vec3 = [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]];
  return Sheets.toPaper(view, { x: d[0] * x[0] + d[1] * x[1] + d[2] * x[2], y: d[0] * y[0] + d[1] * y[1] + d[2] * y[2] });
}

const named = (drawing: DrawingRender, name: string): DrawingRow => {
  const row = drawing.rows.find((candidate) => candidate.name === name);
  expect(row, `a row called ${name}`).toBeDefined();
  return row!;
};
const round = (numbers: number[], digits = 6) => numbers.map((n) => Math.round(n * 10 ** digits) / 10 ** digits + 0);
const near = (a: Vec2, b: Vec2, slack = 1e-6) => Math.hypot(a.x - b.x, a.y - b.y) < slack;

/** What a row drew on its sheet. */
function drawnBy(drawing: DrawingRender, row: DrawingRow) {
  const entities: SheetEntity[] = (drawing.drawing.sheets[row.sheet].entities ?? []).filter((entity) => entity.source === row.id);
  const curves = entities.filter((entity): entity is SheetCurve => entity.kind === "curve");
  return {
    entities,
    lines: curves.flatMap((entity) => (entity.curve.kind === "line" ? [{ a: entity.curve.a, b: entity.curve.b, lineType: entity.lineType }] : [])),
    arcs: curves.flatMap((entity) => (entity.curve.kind === "arc" ? [entity.curve] : [])),
    arrows: entities.filter((entity): entity is SheetFill => entity.kind === "fill"),
    texts: entities.filter((entity): entity is SheetText => entity.kind === "text"),
  };
}

/** Whether one of the lines runs from `a` to `b`, either way. */
const hasLine = (lines: { a: Vec2; b: Vec2 }[], a: Vec2, b: Vec2): boolean =>
  lines.some((line) => (near(line.a, a) && near(line.b, b)) || (near(line.a, b) && near(line.b, a)));

/** Whether `point` lies on one of the lines. */
const onALine = (lines: { a: Vec2; b: Vec2 }[], point: Vec2): boolean => lines.some(({ a, b }) => {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const t = ((point.x - a.x) * (b.x - a.x) + (point.y - a.y) * (b.y - a.y)) / (length * length);
  return t > -1e-9 && t < 1 + 1e-9 && Math.abs((point.x - a.x) * (b.y - a.y) - (point.y - a.y) * (b.x - a.x)) / length < 1e-6;
});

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
  AnnotationGhosts.shared.clear();
});

describe("an annotated drawing — the block, from its fixture files", () => {
  it("states the part's own sizes, each row saying what kind of thing it is", async () => {
    const outcome = await new Session().pass();
    expect(outcome.compileError).toBeNull();
    expect(outcome.objectErrors).toEqual([]);
    const drawing = outcome.drawing!;
    expect(drawing.dangling).toBe(0);
    expect(drawing.rows.slice(5).map((row) => `${row.name}|${row.kind}|${row.dimension?.kind ?? ""}|${row.dimension?.text ?? ""}|${row.status}`)).toEqual([
      "Bore position|dimension|linear|20|ok",
      "Length|dimension|linear|100|ok",
      "Thickness|dimension|linear|12,0|ok",
      "Height|dimension|linear|30|ok",
      "Ramp|dimension|angle|135°|ok",
      "Bore|dimension|diameter|Ø12 H7|ok",
      "Counterbore|dimension|diameter|Ø22|ok",
      "Holes|dimension|diameter|2× Ø8|ok",
      "Hole position|dimension|linear|60|ok",
      "Hole spacing|dimension|linear|36|ok",
      "Symmetry|centerline|||ok",
      "Corner centre|center-mark|||ok",
      "Corner|dimension|radius|R10|ok",
      "Depth|dimension|linear|60|ok",
      "Finish|note|||ok",
      "General|note|||ok",
    ]);
    expect(named(drawing, "Bore").dimension).toMatchObject({ value: 12, modelUnit: "mm", orientation: null, frame: { type: "radial", radius: 6, diameter: true } });
    expect(named(drawing, "Corner").dimension).toMatchObject({ value: 10, modelUnit: "mm", frame: { type: "radial", radius: 10, diameter: false } });
    expect(named(drawing, "Ramp").dimension).toMatchObject({ modelUnit: null, orientation: null, frame: { type: "angular" } });
    expect(named(drawing, "Ramp").dimension!.value).toBeCloseTo(135, 9);
    expect(named(drawing, "Holes").dimension).toMatchObject({ prefix: "2× ", suffix: "", precision: 2, own: { prefix: true, suffix: false, precision: false, labelAt: false } });
    expect(named(drawing, "Counterbore").dimension).toMatchObject({ labelAt: [-24, -24], own: { labelAt: true } });
    expect(named(drawing, "General").note).toEqual({ view: null, text: "BREAK ALL EDGES\n0.5 MAX", at: [30, 30], leader: false, dangling: false, own: { at: true } });
    expect(named(drawing, "Finish").note).toMatchObject({ view: drawing.rows[2].id, leader: true, own: { at: false } });
    expect(named(drawing, "Corner centre").centerline).toEqual({ view: drawing.rows[2].id, dangling: false });
    // The scene lists them like any row: every dimension under the type `dimension`, the rest under their own.
    const listed = (outcome.result as { name: string; type: string }[]).filter((row) => ["dimension", "center-mark", "centerline", "note"].includes(row.type));
    expect(listed.map((row) => row.type)).toEqual([...Array(10).fill("dimension"), "centerline", "center-mark", "dimension", "dimension", "note", "note"]);
  });

  it("names an unnamed row after what it is", async () => {
    const drawing = await sessionOf([
      "diameter(top.feature('Bore').internalFaces());",
      "radius(top.edges(edge().arc(10).nearest('y')));",
      "angle(front.feature('Body').sideFaces(face().onPlane('xy', 12)), front.faces(face().planar().facing([1, 0, 1], 10)));",
      "dimension(front.feature('Body').sideFaces(face().onPlane('xy')));",
      "centerMark(top.edges(edge().arc(10).nearest('y')));",
      "centerline(front.feature('Bore').internalFaces());",
      "note('A');",
    ].join("\n")).render();
    expect(drawing.rows.slice(4).map((row) => `${row.name}:${row.status}`)).toEqual([
      "Diameter 1:ok", "Radius 1:ok", "Angle 1:ok", "Dimension 1:ok", "Center mark 1:ok", "Centerline 1:ok", "Note 1:ok",
    ]);
  });

  it("writes them on the page and in the DXF: arcs, chain lines and text, each on its layer", async () => {
    const drawing = await new Session().render();
    const sheet = drawing.drawing.sheets[0];
    // Row ids are minted per render: the page is compared under the rows' names instead.
    const nameOf = new Map(drawing.rows.map((row) => [row.id, row.name]));
    const stable: Sheet = {
      ...sheet,
      views: sheet.views.map((view) => ({ ...view, id: nameOf.get(view.id)! })),
      entities: sheet.entities!.map((entity) => (nameOf.has(entity.source ?? "") ? { ...entity, source: nameOf.get(entity.source!)! } : entity)),
    };
    await expect(SvgWriter.writeSheet(stable)).toMatchFileSnapshot("./golden/block-a3-annotated.svg");

    const svg = SvgWriter.writeSheet(sheet);
    for (const layer of [DIMENSION_LAYER, CENTERLINE_LAYER, NOTE_LAYER]) {
      expect(svg).toContain(`data-sheet-layer="${layer}"`);
    }
    for (const text of ["Ø12 H7", "12,0", "2× Ø8", "R10", "135°", "RAMP MACHINED", "BREAK ALL EDGES", "0.5 MAX"]) {
      expect(svg).toContain(`data-text="${text}"`);
    }
    // A centerline is a narrow chain line: a long dash, a gap, a dot, a gap.
    const centerlines = svg.slice(svg.indexOf('data-sheet-layer="centerlines"'), svg.indexOf('data-sheet-layer="dimensions"'));
    expect(centerlines).toMatch(/stroke-width="0\.25" stroke-dasharray="5\.75 1 0 1"/);
    // The angle's arc is an arc of the page.
    const ramp = named(drawing, "Ramp");
    expect(svg).toMatch(new RegExp(`data-source="${ramp.id}"[^>]* d="M [^"]* A `));

    const dxf = DxfWriter.writeSheet(sheet);
    const count = (text: string, kind: string) => text.split(/\r?\n/).filter((line, index, lines) => line === kind && lines[index - 1] === "0").length;
    const own = new Set([DIMENSION_LAYER, CENTERLINE_LAYER, NOTE_LAYER]);
    const without = DxfWriter.writeSheet({ ...sheet, entities: sheet.entities!.filter((entity) => !own.has(entity.layer)) });
    const drawn = sheet.entities!.filter((entity) => own.has(entity.layer));
    const curves = drawn.filter((entity): entity is SheetCurve => entity.kind === "curve");
    // Exploded: every line a LINE, every arc an ARC, every arrowhead and dot a closed LWPOLYLINE, every line of text a TEXT.
    expect(count(dxf, "LINE") - count(without, "LINE")).toBe(curves.filter((entity) => entity.curve.kind === "line").length);
    expect(count(dxf, "ARC") - count(without, "ARC")).toBe(curves.filter((entity) => entity.curve.kind === "arc").length);
    expect(curves.filter((entity) => entity.curve.kind === "arc").length).toBeGreaterThan(0);
    expect(count(dxf, "LWPOLYLINE") - count(without, "LWPOLYLINE")).toBe(drawn.filter((entity) => entity.kind === "fill").length);
    expect(count(dxf, "TEXT") - count(without, "TEXT")).toBe(drawn.filter((entity) => entity.kind === "text").length);
    expect(count(dxf, "DIMENSION")).toBe(0);
    for (const layer of ["DIMENSIONS", "CENTERLINES", "NOTES"]) {
      expect(dxf).toMatch(new RegExp(`\\n2\\r?\\n${layer}\\r?\\n`));
    }
    // A letter outside ASCII by its code; the centerlines in the line type CENTER.
    expect(dxf).toMatch(/\n1\r?\nR10\r?\n/);
    expect(dxf).toMatch(/\n1\r?\n\\U\+00D812 H7\r?\n/);
    expect(dxf).toMatch(/\n1\r?\n135\\U\+00B0\r?\n/);
    expect(dxf).toMatch(/\n6\r?\nCENTER\r?\n/);
    expect(DxfWriter.writeSheet(sheet, { text: "outlines" })).toContain("CENTERLINES");
  });
});

describe("diameter() and radius()", () => {
  it("draws a diameter through the centre of its circle, the value from the model", async () => {
    const drawing = await sessionOf([
      "diameter(top.feature('Bore').internalFaces()).name('Placed by no one');",
      "diameter(top.feature('Bore').internalFaces()).labelAt(2, 0).name('Inside');",
      "diameter(top.edges(edge().circle(8).nearest('y'))).labelAt(0, 15).name('Small');",
    ].join("\n")).render();
    const sheet = drawing.drawing.sheets[0];
    const top = sheet.views[1];
    const style = SheetStyles.dimension(sheet.style!);
    const centre = onPaper(top, [20, 0, 0]);

    // Nobody placed it: the value outside the view's outline, the leader across the whole circle with an arrowhead at each rim.
    const free = named(drawing, "Placed by no one");
    expect(free.dimension).toMatchObject({ kind: "diameter", value: 12, text: "Ø12", frame: { type: "radial", center: [centre.x, centre.y], radius: 6, diameter: true } });
    const auto = drawnBy(drawing, free);
    expect(auto.lines).toHaveLength(1);
    expect(auto.arrows).toHaveLength(2);
    const tips = auto.arrows.map((arrow) => arrow.outline[0]);
    for (const tip of tips) {
      expect(Math.hypot(tip.x - centre.x, tip.y - centre.y)).toBeCloseTo(6, 9);
    }
    expect(near({ x: (tips[0].x + tips[1].x) / 2, y: (tips[0].y + tips[1].y) / 2 }, centre)).toBe(true);
    expect(onALine(auto.lines, centre)).toBe(true);
    const box = Sheets.bounds(top)!;
    const [value] = auto.texts;
    expect(value.at.x < box.min.x || value.at.x > box.max.x || value.at.y < box.min.y || value.at.y > box.max.y).toBe(true);
    // Its label is where it was put, in the radial frame: from the centre.
    const [u, v] = free.dimension!.labelAt!;
    expect(Math.hypot(u, v)).toBeGreaterThan(6);
    expect(Math.abs(Math.abs(u) - Math.abs(v))).toBeLessThan(1e-9);

    // Placed inside: rim to rim along the sheet's X, the value over the point it was placed at.
    const inside = drawnBy(drawing, named(drawing, "Inside"));
    expect(hasLine(inside.lines, { x: centre.x - 6, y: centre.y }, { x: centre.x + 6, y: centre.y })).toBe(true);
    expect(round([inside.texts[0].at.x, inside.texts[0].at.y])).toEqual(round([centre.x + 2, centre.y + style.textGap]));

    // A circle too small for two arrowheads: one, outside, pointing at the centre, on a leader from the rim.
    const small = drawnBy(drawing, named(drawing, "Small"));
    const hole = named(drawing, "Small").dimension!.frame as { center: [number, number]; radius: number };
    expect(hole.radius).toBe(4);
    expect(small.arrows).toHaveLength(1);
    expect(round([small.arrows[0].outline[0].x, small.arrows[0].outline[0].y])).toEqual(round([hole.center[0], hole.center[1] + 4]));
    // The arrowhead's base is further from the centre than its tip.
    expect((small.arrows[0].outline[1].y + small.arrows[0].outline[2].y) / 2).toBeCloseTo(hole.center[1] + 4 + style.arrowLength, 9);
    expect(small.texts[0].rotation).toBeCloseTo(Math.PI / 2, 12);
  });

  it("draws a radius to its arc, and carries the arc on to where a placed leader lands off it", async () => {
    const drawing = await sessionOf([
      "radius(top.edges(edge().arc(10).nearest('y'))).name('Corner');",
      "radius(top.edges(edge().arc(10).nearest('y'))).labelAt(4, 3).name('Inside');",
      "radius(top.edges(edge().arc(10).nearest('y'))).labelAt(-16, 0).name('Off the arc');",
    ].join("\n")).render();
    const corner = named(drawing, "Corner");
    const frame = corner.dimension!.frame as { center: [number, number]; radius: number; arc?: { a0: number; sweep: number } };
    expect(corner.dimension).toMatchObject({ kind: "radius", value: 10, text: "R10" });
    expect(frame.radius).toBe(10);
    // A quarter of a turn.
    expect(frame.arc!.sweep).toBeCloseTo(Math.PI / 2, 9);

    // Nobody placed it: through the middle of the arc, one arrowhead on it, nothing carried on.
    const auto = drawnBy(drawing, corner);
    expect(auto.arrows).toHaveLength(1);
    expect(auto.arcs).toHaveLength(0);
    const tip = auto.arrows[0].outline[0];
    expect(Math.hypot(tip.x - frame.center[0], tip.y - frame.center[1])).toBeCloseTo(10, 9);
    const bearing = Math.atan2(tip.y - frame.center[1], tip.x - frame.center[0]);
    const middle = frame.arc!.a0 + frame.arc!.sweep / 2;
    expect(Math.cos(bearing - middle)).toBeCloseTo(1, 9);

    // Inside: from the centre to the rim.
    const inside = drawnBy(drawing, named(drawing, "Inside"));
    expect(inside.lines).toHaveLength(1);
    expect(onALine(inside.lines, { x: frame.center[0], y: frame.center[1] })).toBe(true);
    expect(inside.arrows).toHaveLength(1);

    // A leader that lands where the circle is not drawn: the arc is carried on to it.
    const off = drawnBy(drawing, named(drawing, "Off the arc"));
    expect(off.arcs).toHaveLength(1);
    expect(off.arcs[0].radius).toBeCloseTo(10, 9);
    expect(round([off.arcs[0].center.x, off.arcs[0].center.y])).toEqual(round(frame.center));
  });

  it("draws the diameter of a cylinder seen from the side across its outline, as dimension() does — and no radius", async () => {
    const drawing = await sessionOf([
      "diameter(front.feature('Bore').internalFaces()).name('Diameter');",
      "dimension(front.feature('Bore').internalFaces()).name('Dimension');",
      "diameter(front.feature('Bore').internalFaces()).labelAt(0, 6).name('Placed');",
      "radius(front.feature('Bore').internalFaces()).name('Radius');",
    ].join("\n")).render();
    for (const name of ["Diameter", "Dimension"]) {
      expect(named(drawing, name).dimension).toMatchObject({ kind: "diameter", orientation: "aligned", value: 12, text: "Ø12", frame: { type: "span" } });
      // Two extension lines, a dimension line, two arrowheads.
      expect(drawnBy(drawing, named(drawing, name)).arrows).toHaveLength(2);
    }
    expect(named(drawing, "Placed").dimension).toMatchObject({ labelAt: [0, 6], own: { labelAt: true } });
    const radius = named(drawing, "Radius");
    expect(radius).toMatchObject({ status: "error", dimension: { kind: "radius", dangling: true } });
    expect(radius.message).toMatch(/is a cylinder seen from the side in this view: a radius is drawn to a circle or an arc/);
  });

  it("takes the round part of what a reference names, and says what is not round", async () => {
    const drawing = await sessionOf([
      // A counterbore's faces are its wall and its flat floor.
      "diameter(top.feature('Counterbore').internalFaces()).name('Wall and floor');",
      "diameter(top.feature('Holes').internalFaces()).name('Two holes');",
      "diameter(top.feature('Body').sideFaces(face().onPlane('xy', 30))).name('Flat');",
      "diameter(top.feature('Bore').internalFaces().center()).name('A point');",
      "radius(side.edges(edge().arc(10).nearest('y'))).name('Edge-on');",
    ].join("\n")).render();
    expect(named(drawing, "Wall and floor").dimension).toMatchObject({ value: 22, text: "Ø22" });
    expect(named(drawing, "Two holes").message).toMatch(/is 2 circles in this view/);
    expect(named(drawing, "Flat").message).toMatch(/is a face that is no cylinder seen along its axis or from the side in this view/);
    expect(named(drawing, "A point").message).toMatch(/is one point in this view: it takes a circular edge or a cylindrical face/);
    expect(named(drawing, "Edge-on").message).toMatch(/none of them a circle in this view/);
    expect(drawing.dangling).toBe(4);
  });
});

describe("angle()", () => {
  it("measures the sector that holds both lines, and draws an arc through the value's place", async () => {
    const drawing = await sessionOf([
      "const ramp = front.faces(face().planar().facing([1, 0, 1], 10));",
      "angle(front.feature('Body').sideFaces(face().onPlane('xy', 12)), ramp).labelAt(20, 0).name('Ramp');",
      "angle(ramp, front.feature('Body').sideFaces(face().onPlane('xy', 12))).name('Either order');",
      "angle(ramp, front.edges(edge().line().onPlane('yz'))).labelAt(30, 0).name('To the end');",
      "angle(front.feature('Bore').internalFaces(), ramp).name('To an axis');",
    ].join("\n")).render();
    const sheet = drawing.drawing.sheets[0];
    const [front] = sheet.views;
    const style = SheetStyles.dimension(sheet.style!);
    const corner = onPaper(front, [58, 0, 12]);

    const ramp = named(drawing, "Ramp");
    expect(ramp.dimension!.value).toBeCloseTo(135, 9);
    expect(ramp.dimension!.text).toBe("135°");
    const frame = ramp.dimension!.frame as { at: [number, number]; startAngle: number; sweep: number };
    expect(round(frame.at)).toEqual(round([corner.x, corner.y]));
    // From the base's top, level to the right, round to the ramp, up and to the left.
    expect(frame.startAngle).toBeCloseTo(0, 9);
    expect(frame.sweep).toBeCloseTo((135 * Math.PI) / 180, 9);
    const drawn = drawnBy(drawing, ramp);
    expect(drawn.arcs).toHaveLength(1);
    expect(round([drawn.arcs[0].center.x, drawn.arcs[0].center.y, drawn.arcs[0].radius])).toEqual(round([corner.x, corner.y, 20]));
    expect(drawn.arcs[0].end - drawn.arcs[0].start).toBeCloseTo(frame.sweep, 9);
    // An arrowhead at each end of the arc, its tip on the measured line.
    expect(drawn.arrows).toHaveLength(2);
    const tips = drawn.arrows.map((arrow) => arrow.outline[0]).sort((a, b) => b.x - a.x);
    expect(round([tips[0].x, tips[0].y])).toEqual(round([corner.x + 20, corner.y]));
    expect(round([tips[1].x, tips[1].y])).toEqual(round([corner.x - 20 * Math.SQRT1_2, corner.y + 20 * Math.SQRT1_2]));
    // The arc passes inside both lines' lengths: no extension line.
    expect(drawn.lines).toHaveLength(0);
    // The value lies along the arc's tangent at the bisector, outside the arc.
    const [value] = drawn.texts;
    const bisector = frame.sweep / 2;
    expect(round([value.at.x, value.at.y])).toEqual(round([corner.x + Math.cos(bisector) * (20 + style.textGap), corner.y + Math.sin(bisector) * (20 + style.textGap)]));
    expect(value.rotation).toBeCloseTo(bisector - Math.PI / 2, 9);

    expect(named(drawing, "Either order").dimension!.value).toBeCloseTo(135, 9);
    // The ramp and the upright end meet far over the pad: the sharp angle between them, the lines carried out to the arc.
    const end = named(drawing, "To the end");
    expect(end.dimension!.value).toBeCloseTo(45, 9);
    expect(drawnBy(drawing, end).lines.length).toBeGreaterThan(0);
    const meet = onPaper(front, [0, 0, 70]);
    expect(round((end.dimension!.frame as { at: [number, number] }).at)).toEqual(round([meet.x, meet.y]));
    // A cylinder seen from the side stands for its axis.
    expect(named(drawing, "To an axis").dimension!.value).toBeCloseTo(45, 9);
  });

  it("measures the sector beside that one with .supplement(), whichever order its lines are written in", async () => {
    const drawing = await sessionOf([
      "const ramp = front.faces(face().planar().facing([1, 0, 1], 10));",
      "const ledge = front.feature('Body').sideFaces(face().onPlane('xy', 12));",
      "angle(ledge, ramp).supplement().labelAt(20, 0).name('Ramp');",
      "angle(ramp, ledge).supplement().labelAt(-20, 0).name('Across the corner');",
      "angle(ramp, ledge).supplement().name('Unplaced');",
      "angle(ledge, ramp).name('Between');",
    ].join("\n")).render();
    const [front] = drawing.drawing.sheets[0].views;
    const corner = onPaper(front, [58, 0, 12]);

    const ramp = named(drawing, "Ramp");
    expect(ramp.dimension).toMatchObject({ kind: "angle", supplement: true, text: "45°", dangling: false });
    expect(ramp.dimension!.value).toBeCloseTo(45, 9);
    expect(named(drawing, "Between").dimension).toMatchObject({ supplement: false, text: "135°" });
    // On from the ramp, up and to the left, to the base's top carried through the corner: the 45° under the ramp.
    const frame = ramp.dimension!.frame as { at: [number, number]; startAngle: number; sweep: number };
    expect(round(frame.at)).toEqual(round([corner.x, corner.y]));
    expect(frame.startAngle).toBeCloseTo((135 * Math.PI) / 180, 9);
    expect(frame.sweep).toBeCloseTo(Math.PI / 4, 9);
    const drawn = drawnBy(drawing, ramp);
    expect(drawn.arcs).toHaveLength(1);
    expect(round([drawn.arcs[0].start, drawn.arcs[0].end - drawn.arcs[0].start])).toEqual(round([(135 * Math.PI) / 180, Math.PI / 4]));
    // The base's top does not reach left of the corner: it is carried out to the arc by an extension line.
    expect(drawn.lines).toHaveLength(1);
    expect(onALine(drawn.lines, { x: corner.x - 20, y: corner.y })).toBe(true);

    // The same statement with its lines the other way round is the same sector; its value put across the corner has the arc drawn there.
    const across = named(drawing, "Across the corner");
    const same = across.dimension!.frame as typeof frame;
    expect(round([...same.at, same.startAngle, same.sweep])).toEqual(round([...frame.at, frame.startAngle, frame.sweep]));
    const opposite = drawnBy(drawing, across);
    expect(opposite.arcs).toHaveLength(1);
    expect(round([opposite.arcs[0].start, opposite.arcs[0].end - opposite.arcs[0].start])).toEqual(round([(315 * Math.PI) / 180, Math.PI / 4]));
    expect(opposite.texts[0].at.y).toBeLessThan(corner.y);
    expect(named(drawing, "Unplaced").dimension).toMatchObject({ supplement: true, text: "45°", own: { labelAt: false } });
  });

  it("dangles on two parallel lines and on a point, and refuses a statement written wrong", async () => {
    const drawing = await sessionOf([
      "angle(front.feature('Body').sideFaces(face().onPlane('xy')), front.feature('Body').sideFaces(face().onPlane('xy', 12))).name('Parallel');",
      "angle(front.feature('Body').sideFaces(face().onPlane('xy')), front.feature('Body').sideFaces(face().onPlane('xy', 12)).center()).name('A point');",
      "angle(front.feature('Body').sideFaces(face().onPlane('xy'))).name('One');",
      "angle(front.feature('Body').sideFaces(face().onPlane('xy')), top.feature('Body').startFaces()).name('Two views');",
    ].join("\n")).render();
    expect(named(drawing, "Parallel")).toMatchObject({ status: "error", dimension: { kind: "angle", dangling: true } });
    expect(named(drawing, "Parallel").message).toMatch(/are parallel in this view: there is no angle between them/);
    expect(named(drawing, "A point").message).toMatch(/is one point in this view: an angle is measured between two straight lines/);
    expect(named(drawing, "One")).toMatchObject({ status: "error", dimension: { dangling: false } });
    expect(named(drawing, "One").message).toMatch(/angle\(\): takes two references to straight lines/);
    expect(named(drawing, "Two views").message).toMatch(/both references are of one view/);
    expect(drawing.dangling).toBe(2);
  });
});

describe("how a value is stated — precision, prefix, suffix, and the sheet's style", () => {
  const INCH = [
    "import { circle, cut, extrude, fillet, line, part, sketch } from 'fluidcad/core';",
    "import { coincident, fix } from 'fluidcad/constraints';",
    "import { edge } from 'fluidcad/filters';",
    "unit('in');",
    "export const inch = part('Inch', () => {",
    "  sketch('top', () => {",
    "    const corners = [[0, 0], [2, 0], [2, 1.25], [0, 1.25]];",
    "    const sides = corners.map((corner, i) => line(corner, corners[(i + 1) % 4]));",
    "    sides.forEach((side, i) => coincident(side.end(), sides[(i + 1) % 4].start()));",
    "    fix(sides[0].start(), [0, 0]);",
    "  });",
    "  const slab = extrude(0.25).name('Slab');",
    "  fillet(0.375, slab.sideEdges(0)).name('Round');",
    "  sketch('top', () => {",
    "    circle([1, 0.625], 0.5);",
    "  });",
    "  cut(-0.25).name('Hole');",
    "});",
  ].join("\n").replace("import { circle, cut, extrude, fillet, line, part, sketch }", "import { circle, cut, extrude, fillet, line, part, sketch, unit }");

  it("measures an inch part in inches, and states millimetres with the mark its standard puts before the decimals", async () => {
    const body = [
      "diameter(top.feature('Hole').internalFaces()).name('Hole');",
      "radius(top.edges(edge().arc(0.375))).name('Round');",
      "dimension(front.feature('Slab').startFaces(), front.feature('Slab').endFaces()).name('Thickness');",
    ].join("\n");
    const options = { imports: "import { inch } from './inch.part.js';", model: "inch", front: "const front = view(inch, 'front').at(95, 205);" };
    const iso = sessionOf(body, options);
    iso.project.write("inch.part.js", INCH);
    const metric = await iso.render();
    expect(metric.rows.filter((row) => row.kind === "dimension").map((row) => row.message ?? [row.dimension!.value, row.dimension!.modelUnit, row.dimension!.text])).toEqual([
      [0.5, "in", "Ø12,7"], [0.375, "in", "R9,53"], [0.25, "in", "6,35"],
    ]);
    // The circle is drawn at its view's scale: half an inch across is 12.7 mm of paper.
    expect((named(metric, "Hole").dimension!.frame as { radius: number }).radius).toBeCloseTo(6.35, 9);

    const asme = sessionOf(body, { ...options, sheet: "sheet('B', { standard: 'asme' });" });
    asme.project.write("inch.part.js", INCH);
    const american = await asme.render();
    expect(american.rows.filter((row) => row.kind === "dimension").map((row) => row.dimension!.text)).toEqual(["Ø12.7", "R9.53", "6.35"]);
  });

  it("states a value to .precision(), between .prefix() and .suffix(), on every kind", async () => {
    const drawing = await sessionOf([
      "dimension(front.feature('Body').sideFaces(face().onPlane('xy'))).precision(1).suffix(' REF').name('Length');",
      "diameter(top.feature('Bore').internalFaces()).precision(2).prefix('1× ').suffix(' H7').name('Bore');",
      "radius(top.edges(edge().arc(10).nearest('y'))).precision(0).prefix('2× ').name('Corner');",
      "angle(front.feature('Body').sideFaces(face().onPlane('xy', 12)), front.faces(face().planar().facing([1, 0, 1], 10))).precision(1).suffix(' ±1°').name('Ramp');",
      "diameter(front.feature('Bore').internalFaces()).prefix('THRU ').name('Side');",
      "dimension(front.feature('Body').sideFaces(face().onPlane('xy'))).precision(1.5).name('Not a count');",
      "dimension(front.feature('Body').sideFaces(face().onPlane('xy'))).prefix(3).name('Not a text');",
    ].join("\n")).render();
    const text = (name: string) => named(drawing, name).dimension!.text;
    // Every decimal asked for is written, after the ISO comma; the prefix comes before the sign.
    expect(text("Length")).toBe("100,0 REF");
    expect(text("Bore")).toBe("1× Ø12,00 H7");
    expect(text("Corner")).toBe("2× R10");
    expect(text("Ramp")).toBe("135,0° ±1°");
    expect(text("Side")).toBe("THRU Ø12");
    expect(named(drawing, "Bore").dimension).toMatchObject({ precision: 2, prefix: "1× ", suffix: " H7", own: { precision: true, prefix: true, suffix: true } });
    expect(named(drawing, "Side").dimension).toMatchObject({ precision: 2, suffix: "", own: { precision: false, prefix: true, suffix: false } });
    expect(named(drawing, "Ramp").dimension).toMatchObject({ precision: 1 });
    // The sheet's text is what the row says.
    expect(drawnBy(drawing, named(drawing, "Bore")).texts.map((entity) => entity.text)).toEqual(["1× Ø12,00 H7"]);
    expect(named(drawing, "Not a count")).toMatchObject({ status: "error", dimension: { dangling: false } });
    expect(named(drawing, "Not a count").message).toMatch(/\.precision\(\) takes the number of decimals to state, 0 to 8/);
    expect(named(drawing, "Not a text").message).toMatch(/\.prefix\(\) takes the text to write before the value/);
  });

  it("draws the sheet with the values its statement states over its standard's", async () => {
    const body = [
      "dimension(front.feature('Body').sideFaces(face().onPlane('xy')), front.feature('Body').sideFaces(face().onPlane('xy', 12))).precision(1).name('Thickness');",
      "note('A').at(30, 30).name('Note');",
    ].join("\n");
    const plain = await sessionOf(body).render();
    const styled = await sessionOf(body, {
      sheet: "sheet('A3', { standard: 'iso', style: { widths: { narrow: 0.18 }, text: { height: 5 }, dimension: { textHeight: 5, arrowLength: 4.5, decimalSeparator: '.', centerMarkSize: 2.5, centerlineOvershoot: 5 } } });",
    }).render();
    const [before, after] = [plain, styled].map((drawing) => drawing.drawing.sheets[0].style!);
    expect(SheetStyles.dimension(before)).toMatchObject({ textHeight: 3.5, arrowLength: 3, decimalSeparator: ",", centerMarkSize: 1.5, centerlineOvershoot: 3, text: "aligned" });
    expect(after.widths).toEqual({ wide: before.widths.wide, narrow: 0.18 });
    expect(after.text).toEqual({ font: before.text.font, height: 5 });
    // What was stated, and the rest as the standard has it.
    expect(SheetStyles.dimension(after)).toEqual({ ...SheetStyles.dimension(before), textHeight: 5, arrowLength: 4.5, decimalSeparator: ".", centerMarkSize: 2.5, centerlineOvershoot: 5 });
    expect(named(plain, "Thickness").dimension!.text).toBe("12,0");
    expect(named(styled, "Thickness").dimension!.text).toBe("12.0");
    expect(drawnBy(styled, named(styled, "Thickness")).texts[0].height).toBe(5);
    expect(drawnBy(styled, named(styled, "Note")).texts[0].height).toBe(5);
    // An arrowhead as long as stated.
    const [tip, one, other] = drawnBy(styled, named(styled, "Thickness")).arrows[0].outline;
    expect(Math.hypot(tip.x - (one.x + other.x) / 2, tip.y - (one.y + other.y) / 2)).toBeCloseTo(4.5, 9);
    // A center mark's arms run past their circle by the overshoot stated: the bore's counterbore is 22 across.
    const marks = (drawing: DrawingRender) => drawing.drawing.sheets[0].entities!.filter((entity): entity is SheetCurve => entity.layer === CENTERLINE_LAYER && entity.source === drawing.rows[2].id && entity.kind === "curve");
    const reach = (drawing: DrawingRender) => {
      const centre = onPaper(drawing.drawing.sheets[0].views[1], [20, 0, 0]);
      return Math.max(...marks(drawing).flatMap((entity) => (entity.curve.kind === "line" && Math.abs(entity.curve.a.y - centre.y) < 1e-6 && Math.abs(entity.curve.b.y - centre.y) < 1e-6 ? [entity.curve.a.x - centre.x, entity.curve.b.x - centre.x] : [])).filter((x) => x < 20));
    };
    expect(reach(plain)).toBeCloseTo(11 + 3, 9);
    expect(reach(styled)).toBeCloseTo(11 + 5, 9);
    expect(SvgWriter.writeSheet(styled.drawing.sheets[0])).toContain('stroke-width="0.18"');
  });

  it("refuses a style that is none, and draws the sheet with its standard's", async () => {
    for (const [style, message] of [
      ["{ dimension: { textHeight: -1 } }", /sheet\(\): a sheet's dimension textHeight must be a positive number of millimetres, got -1/],
      ["{ dimension: { arrows: 3 } }", /sheet\(\): a style's dimension has textHeight, .* — not "arrows"/],
      ["{ colour: 'red' }", /sheet\(\): a style has widths, text, dimension, section — not "colour"/],
      ["{ dimension: { decimalSeparator: ';' } }", /decimalSeparator is "\." or ",", got ";"/],
      ["'iso'", /sheet\(\): style is an object of the values to state/],
    ] as [string, RegExp][]) {
      const drawing = await sessionOf("dimension(front.feature('Body').sideFaces(face().onPlane('xy'))).name('Length');", { sheet: `sheet('A3', { style: ${style} });` }).render();
      expect(drawing.rows[0].status, style).toBe("error");
      expect(drawing.rows[0].message, style).toMatch(message);
      expect(named(drawing, "Length").dimension!.text).toBe("100");
    }
  });
});

describe("centerlines and center marks", () => {
  /** The centerline entities one view drew by itself. */
  const ownOf = (drawing: DrawingRender, view: number) => {
    const row = drawing.rows.filter((candidate) => candidate.kind === "view" || candidate.kind === "projected-view")[view];
    return (drawing.drawing.sheets[0].entities ?? [])
      .filter((entity): entity is SheetCurve => entity.layer === CENTERLINE_LAYER && entity.source === row.id && entity.kind === "curve")
      .map((entity) => ({ ...(entity.curve as { a: Vec2; b: Vec2 }), lineType: entity.lineType, width: entity.width }));
  };

  it("marks every whole cylinder a view sees along its axis, and draws the axis of every one it sees from the side", async () => {
    const drawing = await sessionOf("view(block, 'iso').at(330, 105).scale(1, 2);").render();
    const sheet = drawing.drawing.sheets[0];
    const [front, top] = sheet.views;
    const style = SheetStyles.dimension(sheet.style!);
    const { centerMarkSize: size, centerlineOvershoot: over } = style;

    // The top view: a mark on the bore, out past its counterbore, and one on each hole. None on the rounded corners.
    const marks = ownOf(drawing, 1);
    expect(marks.every((line) => line.lineType === undefined && line.width === "narrow")).toBe(true);
    // A cross and four arms each.
    expect(marks).toHaveLength(3 * 6);
    for (const [centre, radius] of [[[20, 0, 0], 11], [[80, 18, 0], 4], [[80, -18, 0], 4]] as [Vec3, number][]) {
      const at = onPaper(top, centre);
      expect(hasLine(marks, { x: at.x - size, y: at.y }, { x: at.x + size, y: at.y })).toBe(true);
      expect(hasLine(marks, { x: at.x, y: at.y - size }, { x: at.x, y: at.y + size })).toBe(true);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        expect(hasLine(marks, { x: at.x + dx * size * 1.5, y: at.y + dy * size * 1.5 }, { x: at.x + dx * (radius + over), y: at.y + dy * (radius + over) })).toBe(true);
      }
    }

    // The front view: a chain line along the bore's axis over bore and counterbore, and one over the two holes, which are one behind the other.
    const axes = ownOf(drawing, 0);
    expect(axes.every((line) => line.lineType === "chain" && line.width === "narrow")).toBe(true);
    expect(axes).toHaveLength(2);
    const [low, high] = [onPaper(front, [20, 0, 0]), onPaper(front, [20, 0, 30])];
    expect(hasLine(axes, { x: low.x, y: low.y - over }, { x: high.x, y: high.y + over })).toBe(true);
    const [foot, head] = [onPaper(front, [80, 0, 0]), onPaper(front, [80, 0, 12])];
    expect(hasLine(axes, { x: foot.x, y: foot.y - over }, { x: head.x, y: head.y + over })).toBe(true);
    // The side view sees all three from the side; the isometric view sees none along its axis or from the side.
    expect(ownOf(drawing, 2)).toHaveLength(3);
    expect(ownOf(drawing, 3)).toHaveLength(0);
    expect(drawing.rows.slice(1, 5).map((row) => [row.properties!.centerlines, row.properties!.own.centerlines])).toEqual([[true, false], [true, false], [true, false], [true, false]]);
  });

  it("leaves them out of a view that says so, its projected views with it, and of what the view does not draw", async () => {
    const off = await sessionOf("", { front: "const front = view(block, 'front').at(95, 205).centerlines(false);", top: "const top = projectedView(front, 'below').at(0, 95);" }).render();
    expect((off.drawing.sheets[0].entities ?? []).filter((entity) => entity.layer === CENTERLINE_LAYER)).toEqual([]);
    expect(off.rows.slice(1, 4).map((row) => [row.properties!.centerlines, row.properties!.own.centerlines])).toEqual([[false, true], [false, false], [false, false]]);

    const back = await sessionOf("", { top: "const top = projectedView(front, 'below').at(0, 95).centerlines(true);", front: "const front = view(block, 'front').at(95, 205).centerlines(false);" }).render();
    expect(ownOf(back, 0)).toHaveLength(0);
    expect(ownOf(back, 1)).toHaveLength(18);

    // Without hidden lines the front view draws no hole: nothing to put an axis on.
    const unseen = await sessionOf("", { front: "const front = view(block, 'front').at(95, 205).hiddenLines(false);" }).render();
    expect(ownOf(unseen, 0)).toHaveLength(0);
    // The holes still show from above; the counterbore underneath does not, so the bore's mark reaches past the bore alone.
    const marks = ownOf(unseen, 1);
    expect(marks).toHaveLength(18);
    const at = onPaper(unseen.drawing.sheets[0].views[1], [20, 0, 0]);
    expect(hasLine(marks, { x: at.x + 2.25, y: at.y }, { x: at.x + 6 + 3, y: at.y })).toBe(true);
  });

  it("draws the ones a statement asks for: a mark on an arc, a line along an axis, a line between two places", async () => {
    const drawing = await sessionOf([
      "centerMark(top.edges(edge().arc(10).nearest('y'))).name('Corner');",
      "centerline(front.feature('Bore').internalFaces()).name('Axis');",
      "centerline(top.feature('Holes').internalFaces(0).center(), top.feature('Holes').internalFaces(1).center()).name('Between holes');",
      "centerline(top.feature('Body').startFaces(), top.feature('Body').endFaces()).name('Symmetry');",
      "centerMark(front.feature('Bore').internalFaces()).name('Mark from the side');",
      "centerline(top.feature('Bore').internalFaces()).name('Line along a circle');",
      "centerline(top.feature('Bore').internalFaces().center(), top.feature('Body').startFaces()).name('Point and line');",
      "centerMark(top).name('A view');",
    ].join("\n"), { front: "const front = view(block, 'front').at(95, 205).centerlines(false);" }).render();
    const sheet = drawing.drawing.sheets[0];
    const [front, top] = sheet.views;
    const over = SheetStyles.dimension(sheet.style!).centerlineOvershoot;

    expect(drawing.rows.slice(4, 8).map((row) => `${row.kind}:${row.status}`)).toEqual(["center-mark:ok", "centerline:ok", "centerline:ok", "centerline:ok"]);
    const corner = drawnBy(drawing, named(drawing, "Corner"));
    expect(corner.entities.every((entity) => entity.layer === CENTERLINE_LAYER)).toBe(true);
    expect(corner.lines).toHaveLength(6);
    const centre = onPaper(top, [90, -20, 0]);
    expect(hasLine(corner.lines, { x: centre.x - 1.5, y: centre.y }, { x: centre.x + 1.5, y: centre.y })).toBe(true);
    expect(hasLine(corner.lines, { x: centre.x + 2.25, y: centre.y }, { x: centre.x + 13, y: centre.y })).toBe(true);

    const axis = drawnBy(drawing, named(drawing, "Axis"));
    expect(axis.lines.map((line) => line.lineType)).toEqual(["chain"]);
    // The bore's own face starts where its counterbore ends, 8 up.
    const [low, high] = [onPaper(front, [20, 0, 8]), onPaper(front, [20, 0, 30])];
    expect(hasLine(axis.lines, { x: low.x, y: low.y - over }, { x: high.x, y: high.y + over })).toBe(true);

    const between = drawnBy(drawing, named(drawing, "Between holes"));
    const [one, other] = [onPaper(top, [80, 18, 0]), onPaper(top, [80, -18, 0])].sort((a, b) => a.y - b.y);
    expect(hasLine(between.lines, { x: one.x, y: one.y - over }, { x: other.x, y: other.y + over })).toBe(true);

    // Midway between the block's two long sides, over the whole of them: they end where the rounded corners start.
    const symmetry = drawnBy(drawing, named(drawing, "Symmetry"));
    const [left, right] = [onPaper(top, [0, 0, 0]), onPaper(top, [90, 0, 0])];
    expect(hasLine(symmetry.lines, { x: left.x - over, y: left.y }, { x: right.x + over, y: right.y })).toBe(true);

    expect(named(drawing, "Mark from the side")).toMatchObject({ status: "error", centerline: { dangling: true } });
    expect(named(drawing, "Mark from the side").message).toMatch(/is a cylinder seen from the side in this view: a center mark is drawn on a circle/);
    expect(named(drawing, "Line along a circle").message).toMatch(/is a circle in this view: a centerline is drawn along a cylinder seen from the side/);
    expect(named(drawing, "Point and line").message).toMatch(/are a point and a line in this view/);
    expect(named(drawing, "A view")).toMatchObject({ status: "error", centerline: { dangling: false } });
    expect(named(drawing, "A view").message).toMatch(/centerMark\(\): takes a reference to a circle or a cylinder/);
    expect(drawing.dangling).toBe(3);
  });

  it("starts a dimension to a centre where the center mark's arm ends, and to an axis where its centerline ends", async () => {
    const body = [
      "dimension(top.feature('Holes').internalFaces(0).center(), top.feature('Holes').internalFaces(1).center()).vertical().name('Spacing');",
      "dimension(top.feature('Bore').internalFaces().center(), top.feature('Holes').internalFaces(0).center()).name('Slanted');",
      "dimension(front.edges(edge().line().onPlane('yz')), front.feature('Bore').internalFaces()).name('Position');",
    ].join("\n");
    const drawing = await sessionOf(body).render();
    const sheet = drawing.drawing.sheets[0];
    const [front, top] = sheet.views;
    const style = SheetStyles.dimension(sheet.style!);
    const reach = 4 + style.centerlineOvershoot;

    // Level extension lines from two holes: each starts at the end of its mark's arm, with no blank, and none is drawn over the hole.
    const spacing = drawnBy(drawing, named(drawing, "Spacing"));
    const x = Math.max(...spacing.lines.flatMap((line) => [line.a.x, line.b.x])) - style.extensionOvershoot;
    for (const hole of [[80, 18, 0], [80, -18, 0]] as Vec3[]) {
      const at = onPaper(top, hole);
      const side = x > at.x ? 1 : -1;
      expect(hasLine(spacing.lines, { x: at.x + side * reach, y: at.y }, { x: x + side * style.extensionOvershoot, y: at.y })).toBe(true);
      expect(spacing.lines.some((line) => near(line.a, at) || near(line.b, at) || near(line.a, { x: at.x + side * style.extensionGap, y: at.y }))).toBe(false);
    }
    // A slanted one does not run along an arm: it starts past the mark's cross.
    const slanted = drawnBy(drawing, named(drawing, "Slanted"));
    const bore = onPaper(top, [20, 0, 0]);
    const starts = slanted.lines.flatMap((line) => [line.a, line.b]).map((point) => Math.hypot(point.x - bore.x, point.y - bore.y));
    expect(Math.min(...starts)).toBeCloseTo(style.centerMarkSize + style.extensionGap, 9);

    // To the bore's axis in the front view: from the end of the chain line drawn along it.
    const position = drawnBy(drawing, named(drawing, "Position"));
    const head = onPaper(front, [20, 0, 30]);
    const y = Math.max(...position.lines.flatMap((line) => [line.a.y, line.b.y]));
    expect(hasLine(position.lines, { x: head.x, y: head.y + style.centerlineOvershoot }, { x: head.x, y })).toBe(true);

    // Without the view's own marks the extension lines start at the centres, after the style's blank.
    const bare = await sessionOf(body, { front: "const front = view(block, 'front').at(95, 205).centerlines(false);" }).render();
    const plain = drawnBy(bare, named(bare, "Spacing"));
    const at = onPaper(bare.drawing.sheets[0].views[1], [80, 18, 0]);
    expect(plain.lines.some((line) => near(line.a, { x: at.x + style.extensionGap, y: at.y }) || near(line.b, { x: at.x + style.extensionGap, y: at.y }))).toBe(true);
    const axisFree = drawnBy(bare, named(bare, "Position"));
    const top30 = onPaper(bare.drawing.sheets[0].views[0], [20, 0, 30]);
    expect(axisFree.lines.some((line) => near(line.a, { x: top30.x, y: top30.y + style.extensionGap }) || near(line.b, { x: top30.x, y: top30.y + style.extensionGap }))).toBe(true);
  });
});

describe("note()", () => {
  it("writes its lines where .at() puts them, and points a leader at what it references", async () => {
    const drawing = await sessionOf([
      "note('BREAK ALL EDGES\\n0.5 MAX').at(30, 40).name('General');",
      "note('DRILL').leader(top.feature('Holes').internalFaces(0)).at(250, 130).name('To a hole');",
      "note('MACHINED').leader(top.faces(face().planar().facing([1, 0, 1], 10))).at(20, 100).name('To a face');",
      "note('DATUM A').leader(front.feature('Body').sideFaces(face().onPlane('xy'))).at(150, 160).name('To an edge');",
      "note('CENTRE').leader(top.feature('Bore').internalFaces().center()).at(60, 150).name('To a point');",
      "note('NO PLACE');",
      "note('BY ITSELF').leader(top.feature('Holes').internalFaces(1)).name('Placed by no one');",
    ].join("\n")).render();
    const sheet = drawing.drawing.sheets[0];
    const [front, top] = sheet.views;
    const style = SheetStyles.dimension(sheet.style!);
    const height = style.textHeight;

    // Two lines, left-aligned, the second a line pitch under the first; no leader.
    const general = drawnBy(drawing, named(drawing, "General"));
    expect(general.entities.every((entity) => entity.layer === NOTE_LAYER)).toBe(true);
    expect(general.texts.map((text) => [text.text, text.at.x, text.at.y, text.align, text.valign, text.height])).toEqual([
      ["BREAK ALL EDGES", 30, 40, "left", "baseline", height],
      ["0.5 MAX", 30, 40 - height * 1.6, "left", "baseline", height],
    ]);
    expect(general.lines).toHaveLength(0);
    expect(general.arrows).toHaveLength(0);

    // To a hole, from its right: a landing before the text, a leader to the rim, an arrowhead pointing at the centre.
    const hole = drawnBy(drawing, named(drawing, "To a hole"));
    const centre = onPaper(top, [80, 18, 0]);
    const inner = { x: 250 - style.textGap, y: 130 + height / 2 };
    const elbow = { x: inner.x - style.leaderLanding, y: inner.y };
    expect(hasLine(hole.lines, elbow, inner)).toBe(true);
    expect(hole.arrows).toHaveLength(1);
    const tip = hole.arrows[0].outline[0];
    expect(Math.hypot(tip.x - centre.x, tip.y - centre.y)).toBeCloseTo(4, 9);
    expect(hasLine(hole.lines, tip, elbow)).toBe(true);
    // The tip is the point of the rim towards the note.
    const towards = Math.hypot(elbow.x - centre.x, elbow.y - centre.y);
    expect(round([tip.x, tip.y])).toEqual(round([centre.x + ((elbow.x - centre.x) / towards) * 4, centre.y + ((elbow.y - centre.y) / towards) * 4]));

    // To a face seen from the front, from its left: the leader leaves the end of the text and ends in a dot on the face.
    const face = drawnBy(drawing, named(drawing, "To a face"));
    const ramp = onPaper(top, [49, 0, 21]);
    expect(face.arrows).toHaveLength(1);
    expect(face.arrows[0].outline).toHaveLength(16);
    const dot = face.arrows[0].outline.reduce((sum, corner) => ({ x: sum.x + corner.x / 16, y: sum.y + corner.y / 16 }), { x: 0, y: 0 });
    expect(round([dot.x, dot.y])).toEqual(round([ramp.x, ramp.y]));
    expect(face.lines.some((line) => near(line.a, ramp) || near(line.b, ramp))).toBe(true);
    expect(Math.min(...face.lines.flatMap((line) => [line.a.x, line.b.x]))).toBeGreaterThan(20);

    // To a straight edge: its middle. To a point: the point.
    const edge = drawnBy(drawing, named(drawing, "To an edge"));
    const middle = onPaper(front, [50, 0, 0]);
    expect(round([edge.arrows[0].outline[0].x, edge.arrows[0].outline[0].y])).toEqual(round([middle.x, middle.y]));
    const point = drawnBy(drawing, named(drawing, "To a point"));
    const bore = onPaper(top, [20, 0, 0]);
    expect(round([point.arrows[0].outline[0].x, point.arrows[0].outline[0].y])).toEqual(round([bore.x, bore.y]));

    // Nobody placed it and it points at nothing: the top-left corner of the sheet's frame.
    const corner = named(drawing, "Note 1");
    expect(corner.note).toMatchObject({ at: [30, 287 - 10 - height], leader: false, own: { at: false } });
    // Nobody placed it and it has a leader: outside the view it points into, and the row says where.
    const free = named(drawing, "Placed by no one");
    const [text] = drawnBy(drawing, free).texts;
    const box = Sheets.bounds(top)!;
    expect(text.at.x > box.max.x || text.at.x < box.min.x || text.at.y > box.max.y || text.at.y < box.min.y).toBe(true);
    expect(free.note!.at).toEqual([text.at.x, text.at.y]);
    expect(drawnBy(drawing, free).arrows).toHaveLength(1);
  });

  it("refuses a note written wrong, and dangles only on a leader that names nothing", async () => {
    const drawing = await sessionOf([
      "note('').name('Empty');",
      "note(12).name('A number');",
      "note('A').at('x', 2).name('No place');",
      "note('A').leader(top).name('A view');",
      "note('A').leader(top.feature('Gone').faces()).name('Gone');",
      "note('A').leader(front.feature('Holes').internalFaces(0)).name('Still there');",
    ].join("\n"), { front: "const front = view(block, 'front').at(95, 205).hiddenLines(false);" }).render();
    for (const name of ["Empty", "A number", "No place", "A view"]) {
      expect(named(drawing, name), name).toMatchObject({ status: "error", note: { dangling: false } });
    }
    expect(named(drawing, "Empty").message).toMatch(/note\(\): takes the text to write/);
    expect(named(drawing, "No place").message).toMatch(/\.at\(x, y\) takes two numbers of millimetres on the sheet/);
    expect(named(drawing, "A view").message).toMatch(/\.leader\(\) takes a reference to a view's model/);
    expect(named(drawing, "Gone")).toMatchObject({ status: "error", note: { dangling: true, text: "A", at: null } });
    expect(named(drawing, "Gone").message).toMatch(/'Block' has no feature 'Gone'/);
    // A hole the view does not draw.
    expect(named(drawing, "Still there")).toMatchObject({ status: "error", note: { dangling: true } });
    expect(named(drawing, "Still there").message).toMatch(/is not visible in this view/);
    expect(drawnBy(drawing, named(drawing, "Gone")).entities).toEqual([]);
    expect(drawing.dangling).toBe(2);
  });
});

describe("a dangling annotation — every kind, and what it remembers", () => {
  const BODY = [
    "diameter(top.feature('Bore').internalFaces()).name('Diameter');",
    "radius(top.edges(edge().arc(10).nearest('y'))).name('Radius');",
    "angle(front.feature('Bore').internalFaces(), front.faces(face().planar().facing([1, 0, 1], 10))).name('Angle');",
    "dimension(front.edges(edge().line().onPlane('yz')), front.feature('Bore').internalFaces()).name('Linear');",
    "centerMark(top.feature('Bore').internalFaces()).name('Mark');",
    "centerline(front.feature('Bore').internalFaces()).name('Line');",
    "note('REAM').leader(top.feature('Bore').internalFaces()).name('Note');",
    "note('GENERAL').at(30, 30).name('Plain note');",
  ].join("\n");
  const BROKEN = ["Diameter", "Angle", "Linear", "Mark", "Line", "Note"];
  const strip = (entities: SheetEntity[]) => entities.map(({ source: _source, ...rest }) => rest);

  it("marks the row of each kind whose reference a model edit breaks, and keeps the rest", async () => {
    const session = sessionOf(BODY);
    const before = await session.render();
    expect(before.dangling).toBe(0);
    expect(before.rows.every((row) => row.ghost === undefined)).toBe(true);

    // The bore is renamed in the part file by hand: nothing follows it into the drawing.
    session.project.edit("block.part.js", "cut(-30).name('Bore');", "cut(-30).name('Drill');");
    const outcome = await session.pass();
    const after = outcome.drawing!;
    expect(after.dangling).toBe(BROKEN.length);
    expect((outcome.objectErrors as unknown[]).length).toBe(BROKEN.length);
    for (const name of BROKEN) {
      const row = named(after, name);
      expect(row.status, name).toBe("error");
      expect(row.message, name).toMatch(/'Block' has no feature 'Bore'/);
      expect((row.dimension ?? row.centerline ?? row.note)!.dangling, name).toBe(true);
      expect(drawnBy(after, row).entities, name).toEqual([]);
      expect(row.sourceLocation).toBeDefined();
    }
    expect(named(after, "Diameter").dimension).toMatchObject({ kind: "diameter", value: null, text: null, frame: null, labelAt: null });
    expect(named(after, "Angle").dimension).toMatchObject({ kind: "angle", value: null });
    for (const name of ["Radius", "Plain note"]) {
      expect(named(after, name).status).toBe("ok");
      expect(strip(drawnBy(after, named(after, name)).entities)).toEqual(strip(drawnBy(before, named(before, name)).entities));
    }
    // The page still writes, without them.
    const svg = SvgWriter.writeSheet(after.drawing.sheets[0]);
    expect(svg).toContain('data-text="R10"');
    expect(svg).not.toContain('data-text="Ø12"');

    // The name comes back: so does every row.
    session.project.edit("block.part.js", "cut(-30).name('Drill');", "cut(-30).name('Bore');");
    const again = await session.render();
    expect(again.dangling).toBe(0);
    expect(again.rows.every((row) => row.ghost === undefined)).toBe(true);
    expect(strip(drawnBy(again, named(again, "Diameter")).entities)).toEqual(strip(drawnBy(before, named(before, "Diameter")).entities));
  });

  it("gives a dangling row what it last drew in this session, moved along with its view", async () => {
    const session = sessionOf(BODY);
    const before = await session.render();
    session.project.edit("block.part.js", "cut(-30).name('Bore');", "cut(-30).name('Drill');");
    const after = await session.render();
    for (const name of BROKEN) {
      const [row, was] = [named(after, name), named(before, name)];
      // The ghost is the row's own, and is on no sheet.
      expect(row.ghost, name).toBeDefined();
      expect(row.ghost!.every((entity) => entity.source === row.id), name).toBe(true);
      expect(strip(row.ghost!), name).toEqual(strip(drawnBy(before, was).entities));
      // A row that reads the same keeps its id from one render to the next.
      expect(row.id, name).toBe(was.id);
    }
    expect(named(after, "Radius").ghost).toBeUndefined();
    const onSheet = new Set(after.drawing.sheets[0].entities!.map((entity) => entity.source));
    expect(BROKEN.some((name) => onSheet.has(named(after, name).id))).toBe(false);

    // The views move 10 mm to the right and 5 up while the reference is broken: the ghosts go with them.
    session.project.edit(ENTRY, "view(block, 'front').at(95, 205)", "view(block, 'front').at(105, 210)");
    session.project.edit(ENTRY, "projectedView(front, 'below').at(0, 95)", "projectedView(front, 'below').at(0, 100)");
    const moved = await session.render();
    const shift = (entity: SheetEntity): Vec2 => (entity.kind === "text" ? entity.at : entity.kind === "fill" ? entity.outline[0] : entity.kind === "hatch" ? entity.origin : (entity.curve as { a?: Vec2; center?: Vec2 }).a ?? (entity.curve as { center: Vec2 }).center);
    for (const name of BROKEN) {
      const [now, then] = [named(moved, name).ghost!, named(after, name).ghost!];
      expect(now).toHaveLength(then.length);
      now.forEach((entity, index) => {
        const [to, from] = [shift(entity), shift(then[index])];
        expect(round([to.x - from.x, to.y - from.y]), name).toEqual([10, 5]);
      });
    }

    // A reference that never resolved in this session has no ghost; one written again forgets the old one.
    const fresh = await sessionOf("diameter(top.feature('Never').internalFaces()).name('Never');").render();
    expect(named(fresh, "Never")).toMatchObject({ status: "error", dimension: { dangling: true } });
    expect(named(fresh, "Never").ghost).toBeUndefined();
    session.project.edit(ENTRY, "diameter(top.feature('Bore').internalFaces())", "diameter(top.feature('Boring').internalFaces())");
    const rewritten = await session.render();
    expect(named(rewritten, "Diameter").ghost).toBeUndefined();
    expect(named(rewritten, "Mark").ghost).toBeDefined();
  });
});

describe("dimensions nobody placed, beside another view", () => {
  it("keep the style's offset clear of the other view: what does not fit between two views goes to the free side", async () => {
    const session = new Session();
    // The plate's sample: a front view and the view under it, 20 mm apart, neither dimension line placed by hand.
    session.project.write(ENTRY, session.project.read("plate.drawing.js"));
    const drawing = await session.render();
    const sheet = drawing.drawing.sheets[0];
    const style = SheetStyles.dimension(sheet.style!);
    const boxes = sheet.views.map((view) => Sheets.bounds(view)!);
    expect(boxes[0].min.y - boxes[1].max.y).toBeCloseTo(20, 9);
    const away = (point: Vec2, box: { min: Vec2; max: Vec2 }) =>
      Math.hypot(Math.max(box.min.x - point.x, 0, point.x - box.max.x), Math.max(box.min.y - point.y, 0, point.y - box.max.y));
    for (const row of drawing.rows.filter((candidate) => candidate.kind === "dimension" && !candidate.dimension!.own.labelAt)) {
      const own = sheet.views.findIndex((view) => view.id === row.dimension!.view);
      const drawn = drawnBy(drawing, row);
      // The value and the two ends of the dimension line.
      for (const point of [...drawn.texts.map((text) => text.at), ...drawn.arrows.map((arrow) => arrow.outline[0])]) {
        expect(away(point, boxes[1 - own]), `${row.name} stands clear of the other view`).toBeGreaterThanOrEqual(style.offset - 1e-6);
      }
    }
    // One fits in the band under the front view; the next one written for that side stands over the view instead.
    const [front] = sheet.views;
    const under = (name: string) => drawnBy(drawing, named(drawing, name)).texts[0].at.y < boxes[0].min.y;
    expect(under("Bore position")).toBe(true);
    expect(under("Length")).toBe(false);
    expect(drawnBy(drawing, named(drawing, "Length")).texts[0].at.y).toBeGreaterThan(onPaper(front, [0, 0, 30]).y);

    // A view placed further off leaves the band room for both.
    session.project.edit(ENTRY, "projectedView(front, 'below')", "projectedView(front, 'below').at(0, 30)");
    const apart = await session.render();
    const frontBox = Sheets.bounds(apart.drawing.sheets[0].views[0])!;
    for (const name of ["Bore position", "Length"]) {
      expect(drawnBy(apart, named(apart, name)).texts[0].at.y, name).toBeLessThan(frontBox.min.y);
    }
  });

  it("puts a value and a note nobody placed clear of the views and of each other", async () => {
    const drawing = await new Session().render();
    const sheet = drawing.drawing.sheets[0];
    const boxes = sheet.views.map((view) => Sheets.bounds(view)!);
    const rows = drawing.rows.filter((row) => (row.dimension && !row.dimension.own.labelAt) || (row.note && !row.note.own.at));
    const places = rows.flatMap((row) => drawnBy(drawing, row).texts.map((text) => ({ name: row.name, at: text.at })));
    expect(places.length).toBeGreaterThan(10);
    for (const { name, at } of places) {
      expect(boxes.some((box) => at.x > box.min.x && at.x < box.max.x && at.y > box.min.y && at.y < box.max.y), `${name} is outside every view`).toBe(false);
    }
    for (const [index, one] of places.entries()) {
      for (const other of places.slice(index + 1)) {
        expect(Math.hypot(one.at.x - other.at.x, one.at.y - other.at.y), `${one.name} and ${other.name} are apart`).toBeGreaterThan(SheetStyles.dimension(sheet.style!).textHeight);
      }
    }
  });
});

describe("an American sheet", () => {
  it("keeps every value upright: a radius and a diameter beside a landing, an angle in a break of its arc", async () => {
    const drawing = await sessionOf([
      "diameter(top.feature('Bore').internalFaces()).name('Bore');",
      "radius(top.edges(edge().arc(10).nearest('y'))).name('Corner');",
      "angle(front.feature('Body').sideFaces(face().onPlane('xy', 12)), front.faces(face().planar().facing([1, 0, 1], 10))).labelAt(20, 0).name('Ramp');",
      "note('REAM').leader(top.feature('Bore').internalFaces()).name('Note');",
    ].join("\n"), { sheet: "sheet('B', { standard: 'asme' });", top: "const top = projectedView(front, 'above').at(0, 185);", front: "const front = view(block, 'front').at(95, 80);" }).render();
    const sheet = drawing.drawing.sheets[0];
    const style = SheetStyles.dimension(sheet.style!);
    expect(style).toMatchObject({ text: "horizontal", decimalSeparator: "." });
    for (const name of ["Bore", "Corner"]) {
      const drawn = drawnBy(drawing, named(drawing, name));
      const [value] = drawn.texts;
      expect(value.rotation, name).toBeUndefined();
      expect(value.valign, name).toBe("middle");
      expect(["left", "right"], name).toContain(value.align);
      // One arrowhead on the rim, and a level landing that ends a blank before the value.
      expect(drawn.arrows, name).toHaveLength(1);
      const landing = drawn.lines.find((line) => Math.abs(line.a.y - line.b.y) < 1e-9 && Math.abs(Math.abs(line.a.x - line.b.x) - style.leaderLanding) < 1e-9);
      expect(landing, name).toBeDefined();
      const end = Math.abs(landing!.a.x - value.at.x) < Math.abs(landing!.b.x - value.at.x) ? landing!.a : landing!.b;
      expect(Math.abs(end.x - value.at.x), name).toBeCloseTo(style.textGap, 9);
      expect(end.y, name).toBeCloseTo(value.at.y, 9);
    }
    // The angle's arc is in two pieces around its value.
    const ramp = drawnBy(drawing, named(drawing, "Ramp"));
    expect(ramp.arcs).toHaveLength(2);
    expect(ramp.texts[0]).toMatchObject({ valign: "middle", align: "center" });
    expect(ramp.texts[0].rotation).toBeUndefined();
    const swept = ramp.arcs.reduce((sum, arc) => sum + arc.end - arc.start, 0);
    expect(swept).toBeLessThan((135 * Math.PI) / 180);
    expect(swept).toBeGreaterThan((90 * Math.PI) / 180);
    expect(drawnBy(drawing, named(drawing, "Note")).texts[0].height).toBe(style.textHeight);
  });
});
