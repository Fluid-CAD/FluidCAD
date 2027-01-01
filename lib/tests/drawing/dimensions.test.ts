// Dimensions of a drawing's views, end to end: the fixture part
// `fixtures/drawing/plate.part.js` and drawing files written here, evaluated
// as a host evaluates them into a drawing scene, against the real kernel.
//
// What is checked is what a dimension promises: a reference resolves to the
// part's own geometry without touching the part, the value is the model's,
// the lines are where the geometry is on the paper, and a reference that
// names nothing leaves its row dangling and the rest of the sheet intact.
//
// The dimensioned page is held as a golden file; regenerate with
// `npx vitest run lib/tests/drawing/dimensions.test.ts -u` only when a
// change to the output is meant.

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { fileURLToPath } from "node:url";
import { BrowserEngineHost } from "../../browser/index.js";
import type { BrowserRenderResult } from "../../browser/index.js";
import { DIMENSION_LAYER, DxfWriter, SheetStyles, Sheets, SvgWriter } from "../../io/drawing/index.js";
import type { Sheet, SheetCurve, SheetEntity, SheetFill, SheetText, SheetView, Vec2, Vec3 } from "../../io/drawing/index.js";
import { ViewCache } from "../../features/drawing/view-cache.js";
import { SheetFurniture } from "../../features/drawing/sheet-furniture.js";
import type { DrawingRender, DrawingRow } from "../../rendering/drawing-scene.js";
import { ScriptProject } from "../helpers/script-project.js";
import { SiteFonts } from "../io/drawing/site-fonts.js";

const FIXTURES = fileURLToPath(new URL("../fixtures/drawing", import.meta.url));
const ENTRY = "plate.drawing.js";

/** A project of the fixture files and a host that renders one of its files, pass after pass. */
class Session {
  readonly project = ScriptProject.fromDirectory(FIXTURES);
  private readonly host = new BrowserEngineHost();
  private ready = false;

  constructor(private readonly entry: string = ENTRY) {}

  async pass(): Promise<BrowserRenderResult> {
    if (!this.ready) {
      await this.host.init();
      this.host.setProject(this.project.sources(), this.project.path(this.entry));
      this.host.setModuleEvaluator(this.project.evaluator(this.entry));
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

/** A session whose drawing file is `body` on an A3 sheet with the plate's front view and the view under it. */
function sessionOf(body: string, options: { sheet?: string; front?: string; imports?: string } = {}): Session {
  const session = new Session();
  session.project.write(ENTRY, [
    "import { drawing, sheet, view, projectedView, dimension } from 'fluidcad/drawing';",
    "import { edge, face } from 'fluidcad/filters';",
    "import { plate } from './plate.part.js';",
    options.imports ?? "",
    "export const plateDrawing = drawing('Plate', () => {",
    options.sheet ?? "sheet('A3', { standard: 'iso' });",
    options.front ?? "const front = view(plate, 'front').at(120, 200);",
    "const top = projectedView(front, 'below');",
    body,
    "});",
  ].join("\n"));
  return session;
}

/** A closed rectangle from the origin, as the lines of a sketch body. */
const rectangle = (width: number | string, height: number | string) => [
  "  sketch('top', () => {",
  `    const corners = [[0, 0], [${width}, 0], [${width}, ${height}], [0, ${height}]];`,
  "    const sides = corners.map((corner, i) => line(corner, corners[(i + 1) % 4]));",
  "    sides.forEach((side, i) => coincident(side.end(), sides[(i + 1) % 4].start()));",
  "    fix(sides[0].start(), [0, 0]);",
  "  });",
].join("\n");

/** A model point on the paper, through one view. */
function onPaper(view: SheetView, p: Vec3): Vec2 {
  const { origin, x, y } = view.view;
  const d: Vec3 = [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]];
  return Sheets.toPaper(view, { x: d[0] * x[0] + d[1] * x[1] + d[2] * x[2], y: d[0] * y[0] + d[1] * y[1] + d[2] * y[2] });
}

const dimensionRows = (drawing: DrawingRender): DrawingRow[] => drawing.rows.filter((row) => row.kind === "dimension");
const named = (drawing: DrawingRender, name: string): DrawingRow => {
  const row = drawing.rows.find((candidate) => candidate.name === name);
  expect(row, `a row called ${name}`).toBeDefined();
  return row!;
};
const round = (numbers: number[], digits = 6) => numbers.map((n) => Math.round(n * 10 ** digits) / 10 ** digits + 0);

/** What a dimension's row drew on its sheet. */
function drawnBy(drawing: DrawingRender, row: DrawingRow) {
  const entities: SheetEntity[] = (drawing.drawing.sheets[row.sheet].entities ?? []).filter((entity) => entity.source === row.id);
  const lines = entities.filter((entity): entity is SheetCurve => entity.kind === "curve").map((entity) => {
    expect(entity.curve.kind).toBe("line");
    const { a, b } = entity.curve as { a: Vec2; b: Vec2 };
    return { a, b };
  });
  return {
    entities,
    lines,
    arrows: entities.filter((entity): entity is SheetFill => entity.kind === "fill"),
    texts: entities.filter((entity): entity is SheetText => entity.kind === "text"),
  };
}

/** The values of a render's dimensions by row name; null for one that did not build. */
const values = (drawing: DrawingRender): Record<string, number | null> =>
  Object.fromEntries(dimensionRows(drawing).map((row) => [row.name, row.dimension!.value === null ? null : round([row.dimension!.value])[0]]));

/** Whether one of the lines runs from `a` to `b`, either way. */
const hasLine = (lines: { a: Vec2; b: Vec2 }[], a: Vec2, b: Vec2): boolean => {
  const same = (p: Vec2, q: Vec2) => Math.hypot(p.x - q.x, p.y - q.y) < 1e-6;
  return lines.some((line) => (same(line.a, a) && same(line.b, b)) || (same(line.a, b) && same(line.b, a)));
};

/** A render's rows of the parts its views draw, as their timeline lists them, without what differs between two renders of the same thing. */
function partRows(outcome: BrowserRenderResult): string {
  const own = new Set(outcome.drawing?.rows.map((row) => row.id) ?? []);
  const rows = (outcome.result as { id: string }[]).filter((row) => !own.has(row.id));
  const text = JSON.stringify(rows, (key, value) => (key === "buildDurationMs" || key === "profile" || key === "profileCategories" ? undefined : value));
  return text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "#");
}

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

describe("a dimensioned drawing — the plate, from its fixture files", () => {
  it("measures the model: every dimension of the sample states the part's own size", async () => {
    const session = new Session();
    const outcome = await session.pass();
    expect(outcome.compileError).toBeNull();
    expect(outcome.objectErrors).toEqual([]);
    const drawing = outcome.drawing!;
    expect(drawing.rows.map((row) => `${row.kind}:${row.status}`)).toEqual([
      "sheet:ok", "view:ok", "projected-view:ok",
      "dimension:ok", "dimension:ok", "dimension:ok", "dimension:ok", "dimension:ok", "dimension:ok", "dimension:ok",
    ]);
    expect(values(drawing)).toEqual({
      "Length": 80, "Height": 30, "Thickness": 10, "Boss diameter": 30, "Bore position": 60, "Centres": 35, "Depth": 50,
    });
    expect(drawing.dangling).toBe(0);
    // Each row names its statement, the view it measures and the text on the sheet.
    const length = named(drawing, "Length");
    // Seven lines under the front view's statement in the file.
    expect(length.sourceLocation).toMatchObject({ filePath: session.project.path(ENTRY), line: drawing.rows[1].sourceLocation!.line + 7 });
    expect(length.parentId).toBe(drawing.rows[0].id);
    expect(length.dimension).toMatchObject({
      view: drawing.rows[1].id, orientation: "aligned", text: "80", modelUnit: "mm", dangling: false,
      own: { orientation: false, labelAt: false, precision: false, prefix: false, suffix: false },
    });
    expect(named(drawing, "Centres").dimension!.view).toBe(drawing.rows[2].id);
    expect(named(drawing, "Bore position").dimension).toMatchObject({ orientation: "horizontal", own: { orientation: true, labelAt: false } });
    expect(named(drawing, "Thickness").dimension).toMatchObject({ labelAt: [0, -8], own: { orientation: false, labelAt: true } });
    // The scene lists them like any row, under their names.
    const listed = (outcome.result as { id: string; name: string; type: string }[]).filter((row) => row.type === "dimension");
    expect(listed.map((row) => row.name)).toEqual(["Bore position", "Boss diameter", "Length", "Height", "Thickness", "Centres", "Depth"]);
    // One cylinder seen from the side is a diameter, and says so.
    expect(named(drawing, "Boss diameter").dimension).toMatchObject({ kind: "diameter", text: "Ø30", value: 30 });
    expect(length.dimension!.kind).toBe("linear");
  });

  it("draws each dimension where the geometry is on the paper: extension lines, a dimension line, two arrowheads, the value", async () => {
    const drawing = await new Session().render();
    const sheet = drawing.drawing.sheets[0];
    const [front] = sheet.views;
    const style = SheetStyles.dimension(sheet.style!);

    // The length: under the view there is room for the bore's position alone before the view below, so it stands
    // over the view, a step beyond the boss's diameter written before it, its line as long as the plate, an
    // extension line from each bottom corner.
    const length = drawnBy(drawing, named(drawing, "Length"));
    expect(length.entities.every((entity) => entity.layer === DIMENSION_LAYER)).toBe(true);
    expect(length.lines).toHaveLength(3);
    expect(length.arrows).toHaveLength(2);
    expect(length.texts.map((text) => text.text)).toEqual(["80"]);
    const [left, right] = [onPaper(front, [0, 0, 0]), onPaper(front, [80, 0, 0])];
    const y = onPaper(front, [0, 0, 30]).y + style.offset + style.spacing;
    expect(hasLine(length.lines, { x: left.x, y }, { x: right.x, y })).toBe(true);
    const position = drawnBy(drawing, named(drawing, "Bore position"));
    expect(hasLine(position.lines, { x: left.x, y: left.y - style.offset }, { x: onPaper(front, [60, 0, 0]).x, y: left.y - style.offset })).toBe(true);
    for (const corner of [left, right]) {
      expect(hasLine(length.lines, { x: corner.x, y: corner.y + style.extensionGap }, { x: corner.x, y: y + style.extensionOvershoot })).toBe(true);
    }
    // The arrowheads point outwards, their tips on the ends of the dimension line.
    const tips = length.arrows.map((arrow) => arrow.outline[0]).sort((a, b) => a.x - b.x);
    expect(round([tips[0].x, tips[0].y, tips[1].x, tips[1].y])).toEqual(round([left.x, y, right.x, y]));
    const bases = length.arrows.map((arrow) => (arrow.outline[1].x + arrow.outline[2].x) / 2).sort((a, b) => a - b);
    expect(round(bases)).toEqual(round([left.x + style.arrowLength, right.x - style.arrowLength]));
    // The value sits over the middle of the line, upright.
    const [value] = length.texts;
    expect(round([value.at.x, value.at.y])).toEqual(round([(left.x + right.x) / 2, y + style.textGap]));
    expect(value).toMatchObject({ align: "center", valign: "baseline", height: style.textHeight });
    expect(value.rotation).toBeUndefined();

    // The height: left of the view, read from the right of the sheet.
    const height = drawnBy(drawing, named(drawing, "Height"));
    const x = left.x - style.offset;
    expect(hasLine(height.lines, { x, y: left.y }, { x, y: onPaper(front, [0, 0, 30]).y })).toBe(true);
    expect(height.texts[0].rotation).toBeCloseTo(Math.PI / 2, 12);
    expect(round([height.texts[0].at.x])).toEqual(round([x - style.textGap]));

    // No extension line starts on the outline: each leaves the style's blank first.
    const box = Sheets.bounds(front)!;
    for (const name of ["Length", "Height", "Boss diameter"]) {
      for (const line of drawnBy(drawing, named(drawing, name)).lines) {
        const inside = (p: Vec2) => p.x > box.min.x + 1e-6 && p.x < box.max.x - 1e-6 && p.y > box.min.y + 1e-6 && p.y < box.max.y - 1e-6;
        expect(inside(line.a) && inside(line.b), `${name} keeps out of the view`).toBe(false);
      }
    }
  });

  it("writes them on the page and in the DXF", async () => {
    const drawing = await new Session().render();
    const sheet = drawing.drawing.sheets[0];
    // Row ids are minted per render: the page is compared under the rows' names instead.
    const nameOf = new Map(drawing.rows.map((row) => [row.id, row.name]));
    const stable: Sheet = {
      ...sheet,
      views: sheet.views.map((view) => ({ ...view, id: nameOf.get(view.id)! })),
      entities: sheet.entities!.map((entity) => (nameOf.has(entity.source ?? "") ? { ...entity, source: nameOf.get(entity.source!)! } : entity)),
    };
    await expect(SvgWriter.writeSheet(stable)).toMatchFileSnapshot("./golden/plate-a4-dimensions.svg");
    const svg = SvgWriter.writeSheet(sheet);
    expect(svg).toContain('data-sheet-layer="dimensions"');
    for (const row of dimensionRows(drawing)) {
      expect(svg).toContain(`data-source="${row.id}"`);
      expect(svg).toContain(`data-text="${row.dimension!.text}"`);
    }
    // Arrowheads are filled, lines are narrow.
    const group = svg.slice(svg.indexOf('data-sheet-layer="dimensions"'));
    expect(group).toMatch(/<path data-sheet-entity="\d+" data-source="[^"]+" fill="#000000" stroke="none" d="M [^"]+ Z"\/>/);
    expect(group).toMatch(new RegExp(`stroke-width="${sheet.style!.widths.narrow}"`));

    // Exploded: lines and closed arrowheads on their layer, each value a TEXT.
    const dxf = DxfWriter.writeSheet(sheet);
    expect(dxf).toContain("DIMENSIONS");
    for (const row of dimensionRows(drawing)) {
      // Group 1 of a TEXT is what it says, a letter outside ASCII by its code.
      expect(dxf).toMatch(new RegExp(`\\n1\\r?\\n${row.dimension!.text!.replace("Ø", "\\\\U\\+00D8")}\\r?\\n`));
    }
    const written = (kind: string) => dxf.split(/\r?\n/).filter((line, index, lines) => line === kind && lines[index - 1] === "0").length;
    const before = DxfWriter.writeSheet({ ...sheet, entities: sheet.entities!.filter((entity) => entity.layer !== DIMENSION_LAYER) });
    const count = (text: string, kind: string) => text.split(/\r?\n/).filter((line, index, lines) => line === kind && lines[index - 1] === "0").length;
    const drawn = sheet.entities!.filter((entity) => entity.layer === DIMENSION_LAYER);
    expect(written("LINE") - count(before, "LINE")).toBe(drawn.filter((entity) => entity.kind === "curve").length);
    expect(written("LWPOLYLINE") - count(before, "LWPOLYLINE")).toBe(drawn.filter((entity) => entity.kind === "fill").length);
    expect(written("TEXT") - count(before, "TEXT")).toBe(drawn.filter((entity) => entity.kind === "text").length);
    expect(DxfWriter.writeSheet(sheet, { text: "outlines" })).toContain("DIMENSIONS");
  });

  it("follows the model: a face that moves takes its dimension along", async () => {
    const session = new Session();
    const before = await session.render();
    const heightBefore = drawnBy(before, named(before, "Height"));
    // The boss grows from 30 to 45 high and from 30 to 36 across; nothing in the drawing file changes.
    session.project.edit("plate.part.js", "extrude(30).name('Boss')", "extrude(45).name('Boss')");
    session.project.edit("plate.part.js", "circle([25, 25], 30)", "circle([25, 25], 36)");
    const after = await session.render();
    expect(dimensionRows(after).map((row) => row.status)).toEqual(["ok", "ok", "ok", "ok", "ok", "ok", "ok"]);
    expect(values(after)).toEqual({
      "Length": 80, "Height": 45, "Thickness": 10, "Boss diameter": 36, "Bore position": 60, "Centres": 35, "Depth": 50,
    });
    expect(named(after, "Height").dimension!.text).toBe("45");
    // The upper extension line now starts at the new top of the boss.
    const [front] = after.drawing.sheets[0].views;
    const top = onPaper(front, [0, 0, 45]).y;
    const heightAfter = drawnBy(after, named(after, "Height"));
    expect(heightAfter.lines.some((line) => Math.abs(line.a.y - top) < 1e-6 || Math.abs(line.b.y - top) < 1e-6)).toBe(true);
    const reach = (lines: { a: Vec2; b: Vec2 }[]) => Math.max(...lines.flatMap((line) => [line.a.y, line.b.y])) - Math.min(...lines.flatMap((line) => [line.a.y, line.b.y]));
    expect(reach(heightAfter.lines) - reach(heightBefore.lines)).toBeCloseTo(15, 6);
    // The boss's diameter is drawn across its new outline.
    const diameter = drawnBy(after, named(after, "Boss diameter"));
    const [l, r] = [onPaper(front, [7, 0, 45]).x, onPaper(front, [43, 0, 45]).x];
    expect(diameter.lines.some((line) => Math.abs(Math.min(line.a.x, line.b.x) - l) < 1e-6 && Math.abs(Math.max(line.a.x, line.b.x) - r) < 1e-6)).toBe(true);
  });
});

describe("references — a view's feature(), edges(), faces() and exposed()", () => {
  it("resolves a feature by its .name(), then by its numbered label", async () => {
    const session = sessionOf([
      "dimension(front.feature('Base').startEdges()).name('By name');",
      "dimension(front.feature('Bore').internalFaces()).name('Bore');",
      "const side = view(bracket, 'right').at(300, 200);",
      "dimension(side.feature('Extrude 1').startFaces(), side.feature('Extrude 1').endFaces()).name('By label');",
      "dimension(side.feature('Cut 1').internalFaces()).name('Hole');",
    ].join("\n"), { imports: "import { bracket } from './bracket.part.js';" });
    const drawing = await session.render();
    expect(dimensionRows(drawing).map((row) => row.message ?? row.status)).toEqual(["ok", "ok", "ok", "ok"]);
    // The bracket's extrude is 40 through, both ways from its sketch; its hole is 12 across.
    expect(values(drawing)).toEqual({ "By name": 80, "Bore": 12, "By label": 40, "Hole": 12 });
  });

  it("takes the indices and the filters a bucket takes in a part file, and a point of what they name", async () => {
    const session = sessionOf([
      // The plate's upright edges: four of them, each 10 long. One by index is one edge.
      "dimension(front.feature('Base').sideEdges(0)).name('One edge');",
      // Its bottom edge on the YZ plane, as a filter over the bucket.
      "dimension(top.feature('Base').startEdges(edge().line().onPlane('yz'))).name('Filtered');",
      // The middle of the boss's top, and the start of the edge the first one names.
      "dimension(front.feature('Boss').endEdges().center(), front.feature('Base').startEdges()).name('Centre to line');",
      "dimension(front.feature('Base').sideEdges(0).start(), front.feature('Base').sideEdges(0).end()).name('Ends');",
    ].join("\n"));
    const drawing = await session.render();
    expect(dimensionRows(drawing).map((row) => row.message ?? row.status)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(values(drawing)).toEqual({ "One edge": 10, "Filtered": 50, "Centre to line": 30, "Ends": 10 });
  });

  it("falls back to a filter over the whole model, and reads an exposure", async () => {
    const session = sessionOf([
      "dimension(front.edges(edge().circle(12)).center(), front.edges(edge().line().onPlane('yz'))).name('Filter');",
      "dimension(front.faces(face().cylinder(30))).name('Face filter');",
      "dimension(front.exposed('bore')).name('Exposed');",
      "dimension(front.exposed('rim').center(), front.exposed('bore').center()).name('Exposed points');",
    ].join("\n"));
    session.project.edit("plate.part.js", "import { circle, cut, extrude, line, part, sketch }", "import { circle, cut, expose, extrude, line, part, sketch }");
    session.project.edit("plate.part.js", "extrude(30).name('Boss');", "const boss = extrude(30).name('Boss');\n  expose('rim', boss.endEdges());");
    session.project.edit("plate.part.js", "cut(-10).name('Bore');", "const bore = cut(-10).name('Bore');\n  expose('bore', bore.internalFaces());");
    const drawing = await session.render();
    expect(dimensionRows(drawing).map((row) => row.message ?? row.status)).toEqual(["ok", "ok", "ok", "ok"]);
    // The boss's top is 30 up and its axis 35 from the bore's, whose middle is 5 up: 25 up and 35 across.
    expect(values(drawing)).toEqual({ "Filter": 60, "Face filter": 30, "Exposed": 12, "Exposed points": round([Math.hypot(35, 25)])[0] });
  });

  it("resolves against the configuration its view shows", async () => {
    const session = sessionOf([
      "const short = view(bar, 'top').at(250, 250);",
      "const long = view(bar, 'top').at(250, 200).configuration('Long');",
      "dimension(short.feature('Extrude 1').endEdges(edge().line().onPlane('xz', -10))).horizontal().name('Short');",
      "dimension(long.feature('Extrude 1').endEdges(edge().line().onPlane('xz', -10))).horizontal().name('Long');",
      "dimension(long.feature('Body').endEdges(edge().line().onPlane('yz'))).name('Named');",
    ].join("\n"), { imports: "import { bar } from './bar.part.js';" });
    session.project.write("bar.part.js", [
      "import { configurations, extrude, line, param, part, sketch } from 'fluidcad/core';",
      "import { coincident, fix } from 'fluidcad/constraints';",
      "export const bar = part('Bar', () => {",
      "  configurations({ Long: { Length: 100 } });",
      "  const length = param('Length', 50);",
      rectangle("length", 10),
      "  extrude(5);",
      rectangle(4, 4),
      "  extrude(9).name('Body');",
      "});",
    ].join("\n"));
    const drawing = await session.render();
    expect(dimensionRows(drawing).map((row) => row.message ?? row.status)).toEqual(["ok", "ok", "ok"]);
    expect(values(drawing)).toEqual({ "Short": 50, "Long": 100, "Named": 4 });
  });

  it("refuses a name two rows carry instead of picking one, and says what a feature answers", async () => {
    const session = sessionOf([
      "const twice = view(twin, 'front').at(300, 200);",
      "dimension(twice.feature('Block').startEdges()).name('Ambiguous');",
      "dimension(front.feature('Base').tipFaces()).name('No bucket');",
    ].join("\n"), { imports: "import { twin } from './twin.part.js';" });
    session.project.write("twin.part.js", [
      "import { extrude, line, part, sketch } from 'fluidcad/core';",
      "import { coincident, fix } from 'fluidcad/constraints';",
      "export const twin = part('Twin', () => {",
      rectangle(20, 10),
      "  extrude(5).name('Block');",
      rectangle(10, 10),
      "  extrude(9).name('Block');",
      "});",
    ].join("\n"));
    const drawing = await session.render();
    const [ambiguous, bucket] = dimensionRows(drawing);
    expect(ambiguous.status).toBe("error");
    expect(ambiguous.message).toMatch(/feature\('Block'\) is ambiguous: 2 rows of 'Twin' are called 'Block'/);
    expect(ambiguous.dimension!.dangling).toBe(true);
    expect(bucket.message).toMatch(/feature\('Base'\) has no tipFaces\(\)[\s\S]*startEdges\(\)/);
    expect(bucket.dimension!.dangling).toBe(true);
  });

  it("reports a numbered label a copy carries too as ambiguous, and finds the feature once it has a name", async () => {
    const part = (pin: string) => [
      "import { extrude, line, part, repeat, sketch } from 'fluidcad/core';",
      "import { coincident, fix } from 'fluidcad/constraints';",
      "export const rail = part('Rail', () => {",
      rectangle(60, 10),
      "  extrude(5);",
      rectangle(4, 10),
      `  const pin = ${pin};`,
      "  repeat('linear', 'x', { count: 3, offset: 20 }, pin);",
      "});",
    ].join("\n");
    const session = sessionOf([
      "const side = view(rail, 'front').at(300, 200);",
      "dimension(side.feature('Extrude 2').endEdges(), side.feature('Extrude 1').startEdges()).name('By label');",
      "dimension(side.feature('Pin').endEdges(), side.feature('Extrude 1').startEdges()).name('By name');",
    ].join("\n"), { imports: "import { rail } from './rail.part.js';" });
    session.project.write("rail.part.js", part("extrude(9)"));
    const unnamed = await session.render();
    expect(named(unnamed, "By label").message).toMatch(/feature\('Extrude 2'\) is ambiguous: 3 rows of 'Rail' are called 'Extrude 2'[\s\S]*\.name\(\)/);
    expect(named(unnamed, "By name").message).toMatch(/'Rail' has no feature 'Pin'/);

    session.project.write("rail.part.js", part("extrude(9).name('Pin')"));
    const withName = await session.render();
    expect(named(withName, "By name").message ?? "ok").toBe("ok");
    expect(values(withName)["By name"]).toBe(9);
    // The name took the label away: no row is "Extrude 2" any more.
    expect(named(withName, "By label").message).toMatch(/'Rail' has no feature 'Extrude 2'/);
  });

  it("only reads: the part renders the same with dimensions on it, without them, and with a view alone", async () => {
    const bare = sessionOf("");
    const withDimensions = sessionOf([
      "dimension(front.feature('Base').startEdges());",
      "dimension(front.feature('Base').startFaces(), front.feature('Boss').endEdges());",
      "dimension(front.feature('Boss').sideFaces());",
      "dimension(front.edges(edge().circle(12)).center(), front.edges(edge().line().onPlane('yz'))).horizontal();",
      "dimension(top.feature('Boss').sideFaces().center(), top.feature('Bore').internalFaces().center());",
    ].join("\n"));
    const [plain, dimensioned] = [await bare.pass(), await withDimensions.pass()];
    expect(dimensionRows(dimensioned.drawing!).map((row) => row.message ?? row.status)).toEqual(["ok", "ok", "ok", "ok", "ok"]);
    // Row for row: the same names, the same shapes, nothing consumed, nothing added.
    expect(partRows(dimensioned)).toBe(partRows(plain));
    expect((dimensioned.result as unknown[]).length).toBe((plain.result as unknown[]).length + 5);
    // And the views drawn from it are the same curves.
    const curves = (outcome: BrowserRenderResult) => outcome.drawing!.drawing.sheets[0].views.map((view) => view.drawing.entities);
    expect(curves(dimensioned)).toEqual(curves(plain));
    // No reference became a row of the part: the scene lists no selection.
    expect((dimensioned.result as { type: string }[]).filter((row) => row.type === "select")).toEqual([]);
  });
});

describe("what a dimension measures — orientation, units, the label's place", () => {
  it("measures two points across, up, or along the line between them", async () => {
    // The boss's axis and the bore's upper rim: 35 apart across the front view, the boss's top 20 above the plate's.
    const session = sessionOf([
      "const a = front.feature('Boss').endEdges().center();",
      "const b = front.feature('Bore').internalFaces().center();",
      "dimension(a, b).horizontal().name('Across');",
      "dimension(a, b).vertical().name('Up');",
      "dimension(a, b).aligned().name('Along');",
      "dimension(a, b).name('Default');",
    ].join("\n"));
    const drawing = await session.render();
    expect(dimensionRows(drawing).map((row) => row.message ?? row.status)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(values(drawing)).toEqual({ "Across": 35, "Up": 25, "Along": round([Math.hypot(35, 25)])[0], "Default": round([Math.hypot(35, 25)])[0] });
    expect(dimensionRows(drawing).map((row) => row.dimension!.orientation)).toEqual(["horizontal", "vertical", "aligned", "aligned"]);

    const [front] = drawing.drawing.sheets[0].views;
    const [a, b] = [onPaper(front, [25, 0, 30]), onPaper(front, [60, 0, 5])];
    const dimensionLine = (name: string) => {
      const drawn = drawnBy(drawing, named(drawing, name));
      // The one both arrowheads end on.
      const tips = drawn.arrows.map((arrow) => arrow.outline[0]);
      return drawn.lines.find((line) => hasLine([line], tips[0], tips[1]))!;
    };
    const across = dimensionLine("Across");
    expect(across.a.y).toBeCloseTo(across.b.y, 9);
    expect(round([Math.min(across.a.x, across.b.x), Math.max(across.a.x, across.b.x)])).toEqual(round([a.x, b.x]));
    const up = dimensionLine("Up");
    expect(up.a.x).toBeCloseTo(up.b.x, 9);
    expect(round([Math.min(up.a.y, up.b.y), Math.max(up.a.y, up.b.y)])).toEqual(round([b.y, a.y]));
    const along = dimensionLine("Along");
    const slope = (line: { a: Vec2; b: Vec2 }) => Math.abs((line.b.y - line.a.y) / (line.b.x - line.a.x));
    expect(slope(along)).toBeCloseTo(25 / 35, 9);
    expect(Math.hypot(along.b.x - along.a.x, along.b.y - along.a.y)).toBeCloseTo(Math.hypot(35, 25), 9);
  });

  it("measures to a line square to it, and refuses an orientation the line is not square to", async () => {
    const session = sessionOf([
      "const bore = front.feature('Bore').internalFaces().center();",
      "dimension(bore, front.feature('Base').startEdges()).name('Point to line');",
      "dimension(front.feature('Base').startEdges(), front.feature('Base').endFaces()).vertical().name('Line to line');",
      "dimension(bore, front.feature('Base').startEdges()).horizontal().name('Wrong way');",
      "dimension(front.feature('Base').startEdges(), front.edges(edge().line().onPlane('yz'))).name('Not parallel');",
      "dimension(bore).name('One point');",
      "dimension(bore, bore).name('Nothing');",
    ].join("\n"));
    const drawing = await session.render();
    expect(values(drawing)).toEqual({ "Point to line": 5, "Line to line": 10, "Wrong way": null, "Not parallel": null, "One point": null, "Nothing": null });
    expect(named(drawing, "Wrong way").message).toMatch(/startEdges\(\) is not upright in this view: \.horizontal\(\) measures to a line that is/);
    expect(named(drawing, "Not parallel").message).toMatch(/are not parallel in this view/);
    expect(named(drawing, "One point").message).toMatch(/is one point in this view/);
    expect(named(drawing, "Nothing").message).toMatch(/at the same place in this view/);
  });

  it("states an edge's own length, and says so when the view draws it shorter", async () => {
    const session = sessionOf([
      "const iso = view(plate, 'iso').at(300, 120);",
      "dimension(iso.feature('Base').sideEdges(0)).name('Upright');",
      "dimension(iso.feature('Base').startEdges(edge().line().onPlane('yz'))).labelAt(0, -10).name('Along Y');",
    ].join("\n"));
    const drawing = await session.render();
    expect(dimensionRows(drawing).map((row) => row.message ?? row.status)).toEqual(["ok", "ok"]);
    expect(values(drawing)).toEqual({ "Upright": 10, "Along Y": 50 });
    for (const row of dimensionRows(drawing)) {
      expect(row.warnings.join(" ")).toMatch(/leans out of the view's plane: the value is its true length/);
    }
  });

  it("measures an inch part in inches and states the value in the drawing's unit", async () => {
    const session = sessionOf([
      "const slab = view(inch, 'top').at(250, 150);",
      "dimension(slab.feature('Slab').startEdges(edge().line().onPlane('xz'))).horizontal().name('Width');",
      "dimension(slab.feature('Slab').startEdges(edge().line().onPlane('yz'))).vertical().name('Depth');",
    ].join("\n"), { imports: "import { inch } from './inch.part.js';" });
    session.project.write("inch.part.js", [
      "import { extrude, line, part, sketch, unit } from 'fluidcad/core';",
      "import { coincident, fix } from 'fluidcad/constraints';",
      "unit('in');",
      "export const inch = part('Inch', () => {",
      rectangle(2, 1.25),
      "  extrude(0.25).name('Slab');",
      "});",
    ].join("\n"));
    const drawing = await session.render();
    expect(dimensionRows(drawing).map((row) => row.message ?? row.status)).toEqual(["ok", "ok"]);
    // The value is the model's, in its unit; the sheet states it in the drawing file's, millimetres — on an ISO
    // sheet with a comma before its decimals.
    expect(dimensionRows(drawing).map((row) => [row.dimension!.value, row.dimension!.modelUnit, row.dimension!.text])).toEqual([
      [2, "in", "50,8"], [1.25, "in", "31,75"],
    ]);
    // And it is drawn at the view's scale: 2 in at 1:1 is 50.8 mm of paper.
    const width = drawnBy(drawing, named(drawing, "Width"));
    const tips = width.arrows.map((arrow) => arrow.outline[0].x);
    expect(Math.abs(tips[0] - tips[1])).toBeCloseTo(50.8, 9);
  });

  it("is drawn at its view's scale in paper millimetres, the value unchanged", async () => {
    const session = sessionOf("dimension(front.feature('Base').startEdges()).name('Length');", { front: "const front = view(plate, 'front').at(120, 200).scale(1, 2);" });
    const drawing = await session.render();
    expect(values(drawing)).toEqual({ "Length": 80 });
    const { arrows, texts } = drawnBy(drawing, named(drawing, "Length"));
    expect(Math.abs(arrows[0].outline[0].x - arrows[1].outline[0].x)).toBeCloseTo(40, 9);
    // Arrowheads and text keep their paper size at any scale.
    const style = SheetStyles.dimension(drawing.drawing.sheets[0].style!);
    expect(Math.abs(arrows[0].outline[0].x - arrows[0].outline[1].x)).toBeCloseTo(style.arrowLength, 9);
    expect(texts[0].height).toBe(style.textHeight);
  });

  it("places the value with .labelAt(u, v) as a sketch does: along the line from its middle, and off what it measures", async () => {
    const session = sessionOf([
      "dimension(front.feature('Base').startEdges()).labelAt(0, 15).name('Above');",
      "dimension(front.feature('Base').startEdges()).labelAt(10, -25).name('Below, slid');",
      "dimension(front.feature('Base').startEdges()).labelAt(60, -40).name('Beyond');",
      "dimension(front.feature('Base').startFaces(), front.feature('Boss').endEdges()).labelAt(0, 30).name('Left');",
      "dimension(front.feature('Base').startFaces(), front.feature('Boss').endEdges()).labelAt(0, -70).name('Right');",
    ].join("\n"));
    const drawing = await session.render();
    expect(dimensionRows(drawing).map((row) => row.message ?? row.status)).toEqual(["ok", "ok", "ok", "ok", "ok"]);
    const sheet = drawing.drawing.sheets[0];
    const [front] = sheet.views;
    const style = SheetStyles.dimension(sheet.style!);
    const [left, right] = [onPaper(front, [0, 0, 0]), onPaper(front, [80, 0, 0])];
    const middle = (left.x + right.x) / 2;

    // A positive v is the side the value is read from: above a level span.
    const above = drawnBy(drawing, named(drawing, "Above"));
    expect(hasLine(above.lines, { x: left.x, y: left.y + 15 }, { x: right.x, y: left.y + 15 })).toBe(true);
    expect(round([above.texts[0].at.x, above.texts[0].at.y])).toEqual(round([middle, left.y + 15 + style.textGap]));
    expect(named(drawing, "Above").dimension).toMatchObject({ labelAt: [0, 15], own: { labelAt: true } });

    const below = drawnBy(drawing, named(drawing, "Below, slid"));
    expect(hasLine(below.lines, { x: left.x, y: left.y - 25 }, { x: right.x, y: left.y - 25 })).toBe(true);
    expect(round([below.texts[0].at.x, below.texts[0].at.y])).toEqual(round([middle + 10, left.y - 25 + style.textGap]));

    // Past the end of the span the line runs on under the value.
    const beyond = drawnBy(drawing, named(drawing, "Beyond"));
    expect(round([beyond.texts[0].at.x])).toEqual(round([middle + 60]));
    expect(Math.max(...beyond.lines.flatMap((line) => [line.a.x, line.b.x]))).toBeGreaterThan(middle + 60);

    // An upright span runs upwards: a positive v is to its left, and the value reads from the right.
    const plateMiddle = onPaper(front, [40, 0, 0]).x;
    const leftOf = drawnBy(drawing, named(drawing, "Left"));
    expect(leftOf.lines.some((line) => Math.abs(line.a.x - (plateMiddle - 30)) < 1e-6 && Math.abs(line.b.x - (plateMiddle - 30)) < 1e-6)).toBe(true);
    const rightOf = drawnBy(drawing, named(drawing, "Right"));
    expect(rightOf.lines.some((line) => Math.abs(line.a.x - (plateMiddle + 70)) < 1e-6 && Math.abs(line.b.x - (plateMiddle + 70)) < 1e-6)).toBe(true);
    expect(rightOf.texts[0].rotation).toBeCloseTo(Math.PI / 2, 12);
  });

  it("stands dimensions nobody placed clear of the views and of each other", async () => {
    const drawing = await new Session().render();
    const sheet = drawing.drawing.sheets[0];
    const boxes = sheet.views.map((view) => Sheets.bounds(view)!);
    const values = dimensionRows(drawing).filter((row) => !row.dimension!.own.labelAt).map((row) => drawnBy(drawing, row).texts[0]);
    for (const value of values) {
      expect(boxes.some((box) => value.at.x > box.min.x && value.at.x < box.max.x && value.at.y > box.min.y && value.at.y < box.max.y), `"${value.text}" is outside every view`).toBe(false);
    }
    for (const [index, value] of values.entries()) {
      for (const other of values.slice(index + 1)) {
        expect(Math.hypot(value.at.x - other.at.x, value.at.y - other.at.y), `"${value.text}" and "${other.text}" are apart`).toBeGreaterThan(SheetStyles.dimension(sheet.style!).textHeight);
      }
    }
  });

  it("sets the value upright in a break of its line on an American sheet", async () => {
    const session = sessionOf([
      "dimension(front.feature('Base').startEdges()).name('Length');",
      "dimension(front.feature('Base').startFaces(), front.feature('Boss').endEdges()).name('Height');",
    ].join("\n"), { sheet: "sheet('B', { standard: 'asme' });" });
    const drawing = await session.render();
    const sheet = drawing.drawing.sheets[0];
    const style = SheetStyles.dimension(sheet.style!);
    expect(style.text).toBe("horizontal");
    for (const name of ["Length", "Height"]) {
      const drawn = drawnBy(drawing, named(drawing, name));
      expect(drawn.texts[0]).toMatchObject({ valign: "middle", align: "center" });
      expect(drawn.texts[0].rotation).toBeUndefined();
      // Two extension lines, and the dimension line in two pieces around the value.
      expect(drawn.lines).toHaveLength(4);
    }
  });
});

describe("a dangling dimension — the reference names nothing to measure", () => {
  it("marks the row, says why, and leaves the rest of the sheet as it is", async () => {
    const good = [
      "dimension(front.feature('Base').startEdges()).name('Length');",
      "dimension(top.feature('Boss').sideFaces().center(), top.feature('Bore').internalFaces().center()).name('Centres');",
    ];
    const session = sessionOf([
      good[0],
      "dimension(front.feature('Flange').startEdges()).name('No feature');",
      "dimension(front.feature('Bore').sideFaces()).name('Empty bucket');",
      "dimension(front.edges(edge().circle(99))).name('Empty filter');",
      "dimension(front.exposed('rim')).name('No exposure');",
      "dimension(front.feature('Boss').sideFaces(), front.feature('Base').startEdges()).vertical().name('Not a line');",
      "dimension(top.feature('Boss').sideFaces()).name('Seen from the front');",
      good[1],
    ].join("\n"));
    const outcome = await session.pass();
    expect(outcome.compileError).toBeNull();
    const drawing = outcome.drawing!;
    const rows = dimensionRows(drawing);
    expect(rows.map((row) => `${row.name}:${row.status}:${row.dimension!.dangling}`)).toEqual([
      "Length:ok:false",
      "No feature:error:true",
      "Empty bucket:error:true",
      "Empty filter:error:true",
      "No exposure:error:true",
      "Not a line:error:true",
      "Seen from the front:error:true",
      "Centres:ok:false",
    ]);
    expect(drawing.dangling).toBe(6);
    expect(named(drawing, "No feature").message).toMatch(/'Plate' has no feature 'Flange'/);
    expect(named(drawing, "Empty bucket").message).toMatch(/feature\('Bore'\)\.sideFaces\(\) names no geometry in 'Plate'/);
    expect(named(drawing, "Empty filter").message).toMatch(/edges\(…\) names no geometry in 'Plate'/);
    expect(named(drawing, "No exposure").message).toMatch(/'Plate' exposes no 'rim'/);
    expect(named(drawing, "Seen from the front").message).toMatch(/is a face seen from the front in this view/);
    // A dangling row keeps its statement and draws nothing; the render reports it as the row's error.
    for (const row of rows.filter((candidate) => candidate.status === "error")) {
      expect(row.sourceLocation).toBeDefined();
      expect(drawnBy(drawing, row).entities).toEqual([]);
      expect(row.dimension).toMatchObject({ value: null, text: null });
    }
    expect((outcome.objectErrors as unknown[]).length).toBe(6);
    // The views and the sound dimensions are what they are without the dangling ones.
    const alone = await sessionOf(good.join("\n")).render();
    expect(drawing.drawing.sheets[0].views.map((view) => view.drawing.entities)).toEqual(alone.drawing.sheets[0].views.map((view) => view.drawing.entities));
    expect(values(drawing)).toMatchObject({ "Length": 80, "Centres": 35 });
    const strip = (entities: SheetEntity[]) => entities.map(({ source: _source, ...rest }) => rest);
    expect(strip(drawnBy(drawing, named(drawing, "Length")).entities)).toEqual(strip(drawnBy(alone, named(alone, "Length")).entities));
    // The page still writes.
    expect(SvgWriter.writeSheet(drawing.drawing.sheets[0])).toContain('data-text="80"');
  });

  it("dangles on geometry the view does not show, and on a feature a model edit takes away", async () => {
    // The bore is behind the plate's front in a front view: drawn dashed, or not at all.
    const session = sessionOf("dimension(front.feature('Bore').internalFaces()).name('Bore');");
    expect(values(await session.render())).toEqual({ "Bore": 12 });
    const hidden = sessionOf("dimension(front.feature('Bore').internalFaces()).name('Bore');", { front: "const front = view(plate, 'front').at(120, 200).hiddenLines(false);" });
    const unseen = await hidden.render();
    expect(named(unseen, "Bore")).toMatchObject({ status: "error", dimension: { dangling: true } });
    expect(named(unseen, "Bore").message).toMatch(/is not visible in this view[\s\S]*hidden lines/);

    // The part loses its bore: the dimension dangles, and comes back with the feature.
    session.project.edit("plate.part.js", "cut(-10).name('Bore');", "cut(-10).name('Hole');");
    const renamed = await session.render();
    expect(named(renamed, "Bore")).toMatchObject({ status: "error", dimension: { dangling: true } });
    expect(named(renamed, "Bore").message).toMatch(/'Plate' has no feature 'Bore'/);
    expect(renamed.dangling).toBe(1);
    session.project.edit("plate.part.js", "cut(-10).name('Hole');", "cut(-10).name('Bore');");
    expect(values(await session.render())).toEqual({ "Bore": 12 });
  });

  it("refuses a statement written wrong where it is written — an error, not a dangling reference", async () => {
    const session = sessionOf([
      "dimension(front).name('A view');",
      "dimension(front.feature('Base').startEdges(), top.feature('Base').startEdges()).name('Two views');",
      "dimension(front.feature('Base').startEdges()).labelAt('a', 2).name('Label');",
    ].join("\n"));
    const drawing = await session.render();
    const rows = dimensionRows(drawing);
    expect(rows.map((row) => `${row.status}:${row.dimension!.dangling}`)).toEqual(["error:false", "error:false", "error:false"]);
    expect(rows[0].message).toMatch(/takes one or two references to a view's model/);
    expect(rows[1].message).toMatch(/both references are of one view/);
    expect(rows[2].message).toMatch(/\.labelAt\(u, v\) takes two numbers of millimetres/);
    expect(drawing.dangling).toBe(0);
  });
});
