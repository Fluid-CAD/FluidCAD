// A `*.drawing.js` file rendered end to end: the fixture files under
// `fixtures/drawing` (the sample of docs/tech-drawings-plan.md and the part
// it draws) evaluated as a host evaluates them — real imports of
// `fluidcad/drawing` and of the part file, real source locations — into a
// drawing scene, and read back as the display list and its rows.
//
// The page is held as a golden file; regenerate with
// `npx vitest run lib/tests/drawing/drawing-file.test.ts -u` only when a
// change to the output is meant. Its text is set in the fonts the site
// ships and dated by a clock that stands still, so it is the same page on
// every machine and every day.

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { fileURLToPath } from "node:url";
import { BrowserEngineHost } from "../../browser/index.js";
import type { BrowserRenderResult } from "../../browser/index.js";
import { SheetFrames, Sheets, SvgWriter } from "../../io/drawing/index.js";
import type { DrawingEntity, Sheet, SheetText, SheetView, Vec2, Vec3 } from "../../io/drawing/index.js";
import { ViewCache } from "../../features/drawing/view-cache.js";
import { PROJECTED_VIEW_GAP_MM } from "../../features/drawing/view.js";
import { SheetFurniture } from "../../features/drawing/sheet-furniture.js";
import type { DrawingRender, DrawingRow } from "../../rendering/drawing-scene.js";
import { ScriptProject } from "../helpers/script-project.js";
import { SiteFonts } from "../io/drawing/site-fonts.js";

const FIXTURES = fileURLToPath(new URL("../fixtures/drawing", import.meta.url));
const ENTRY = "bracket.drawing.js";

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

  recompute(): Promise<BrowserRenderResult> {
    return this.host.recompute();
  }
}

/** A session whose drawing file is `body` inside the sample's imports and `drawing()` call. */
function sessionOf(body: string, extraImports = ""): Session {
  const session = new Session();
  session.project.write(ENTRY, [
    "import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';",
    "import { bracket } from './bracket.part.js';",
    extraImports,
    "export const bracketDrawing = drawing('Bracket', () => {",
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

/** A model point where the view's frame draws it, at model size. */
function seen(view: SheetView, p: Vec3): Vec2 {
  const { origin, x, y } = view.view;
  const d: Vec3 = [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]];
  return { x: d[0] * x[0] + d[1] * x[1] + d[2] * x[2], y: d[0] * y[0] + d[1] * y[1] + d[2] * y[2] };
}

/** A model point on the paper, through one view. */
function onPaper(view: SheetView, p: Vec3): Vec2 {
  return Sheets.toPaper(view, seen(view, p));
}

/** The layers of the view's lines that run through both points of its drawing. */
function linesThrough(view: SheetView, a: Vec2, b: Vec2): string[] {
  const on = (p: Vec2, s: Vec2, e: Vec2) => {
    const [dx, dy] = [e.x - s.x, e.y - s.y];
    const t = ((p.x - s.x) * dx + (p.y - s.y) * dy) / (dx * dx + dy * dy);
    return t > -1e-6 && t < 1 + 1e-6 && Math.hypot(p.x - (s.x + t * dx), p.y - (s.y + t * dy)) < 1e-6;
  };
  return view.drawing.entities
    .filter((entity) => entity.curve.kind === 'line' && on(a, entity.curve.a, entity.curve.b) && on(b, entity.curve.a, entity.curve.b))
    .map((entity) => entity.layer);
}

const viewRows = (drawing: DrawingRender): DrawingRow[] => drawing.rows.filter((row) => row.kind !== 'sheet');
const sheetRows = (drawing: DrawingRender): DrawingRow[] => drawing.rows.filter((row) => row.kind === 'sheet');
const paperBox = (view: SheetView) => Sheets.bounds(view)!;
const round = (numbers: number[], digits = 6) => numbers.map((n) => Math.round(n * 10 ** digits) / 10 ** digits + 0);
const texts = (sheet: Sheet) => (sheet.entities ?? []).filter((entity): entity is SheetText => entity.kind === 'text').map((entity) => entity.text);
const hasHidden = (view: SheetView) => view.drawing.entities.some((entity) => entity.layer.startsWith("hidden"));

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

describe("a *.drawing.js file — the sample, from its fixture files", () => {
  it("renders a drawing scene: one A3 sheet, the four views, and a row for each", async () => {
    const session = new Session();
    const outcome = await session.pass();
    expect(outcome.compileError).toBeNull();
    expect(outcome.sceneKind).toBe("drawing");
    expect(outcome.objectErrors).toEqual([]);
    expect(outcome.assembly).toBeUndefined();
    const drawing = outcome.drawing!;

    expect(drawing.name).toBe("Bracket");
    expect(drawing.warnings).toEqual([]);
    expect(drawing.drawing.sheets).toHaveLength(1);
    const [sheet] = drawing.drawing.sheets;
    expect(sheet.name).toBe("Sheet 1");
    expect(sheet.size).toEqual({ width: 420, height: 297 });
    expect(sheet.views).toHaveLength(4);

    // Rows: the sheet, then its views in the order they are written, each a child of the sheet.
    expect(drawing.rows.map((row) => [row.kind, row.name, row.status])).toEqual([
      ["sheet", "Sheet 1", "ok"],
      ["view", "View 1", "ok"],
      ["projected-view", "Projected view 1", "ok"],
      ["projected-view", "Projected view 2", "ok"],
      ["view", "View 2", "ok"],
    ]);
    const [sheetRow, ...views] = drawing.rows;
    expect(sheetRow.parentId).toBeNull();
    expect(sheetRow.info).toEqual({ format: "A3", size: { width: 420, height: 297 }, orientation: "landscape", standard: "iso", projection: "first" });
    expect(views.every((row) => row.parentId === sheetRow.id && row.sheet === 0 && row.warnings.length === 0)).toBe(true);

    // A view's row id is its SheetView's id, and its place on the sheet is the row's `view`.
    expect(views.map((row) => row.view)).toEqual([0, 1, 2, 3]);
    expect(sheet.views.map((view) => view.id)).toEqual(views.map((row) => row.id));

    // The same rows are in the render's result, where every scene's rows are, after the part the views draw.
    const result = outcome.result as { id: string; type: string; name: string; parentId: string | null; isContainer: boolean; sourceLocation?: { filePath: string; line: number } }[];
    const listed = result.filter((row) => ["sheet", "view", "projected-view"].includes(row.type));
    expect(listed.map((row) => row.id)).toEqual(drawing.rows.map((row) => row.id));
    expect(listed.map((row) => row.name)).toEqual(drawing.rows.map((row) => row.name));
    expect(listed.map((row) => row.parentId)).toEqual(drawing.rows.map((row) => row.parentId));
    expect(listed[0].isContainer).toBe(true);
    expect(result.filter((row) => row.type === "part").map((row) => row.name)).toEqual(["Bracket"]);
    expect(result.findIndex((row) => row.type === "part")).toBeLessThan(result.findIndex((row) => row.type === "sheet"));

    // Every row is located in the drawing file, one statement after the other.
    const lines = drawing.rows.map((row) => row.sourceLocation!);
    expect(lines.every((location) => location.filePath === session.project.path(ENTRY))).toBe(true);
    expect(lines.map((location) => location.line - lines[0].line)).toEqual([0, 1, 2, 3, 4]);
    expect(listed.map((row) => row.sourceLocation?.line)).toEqual(lines.map((location) => location.line));
  });

  it("places and scales each view as its statement says", async () => {
    const { drawing } = await new Session().render();
    const [front, top, side, iso] = drawing.sheets[0].views;

    expect(front.view.name).toBe("front");
    expect(front.at).toEqual({ x: 120, y: 170 });
    expect(front.scale).toEqual({ paper: 1, model: 1 });
    expect(iso.view.name).toBe("iso");
    expect(iso.at).toEqual({ x: 330, y: 230 });
    expect(iso.scale).toEqual({ paper: 1, model: 2 });

    // The bracket is 60 long, 40 deep and 30 high, drawn in millimetres at model size.
    expect(front.drawing.unit).toBe("mm");
    const box = front.drawing.bounds!;
    expect(round([box.max.x - box.min.x, box.max.y - box.min.y])).toEqual([60, 30]);
    const paper = paperBox(top);
    expect(round([paper.max.x - paper.min.x, paper.max.y - paper.min.y])).toEqual([60, 40]);
    const half = paperBox(iso);
    expect(half.max.x - half.min.x).toBeCloseTo((iso.drawing.bounds!.max.x - iso.drawing.bounds!.min.x) / 2, 9);

    // Hidden lines by default, and none where the statement switched them off.
    expect([front, side, iso].map(hasHidden)).toEqual([true, true, false]);
    expect(drawing.sheets[0].views.map((view) => view.tangentEdges)).toEqual(Array(4).fill("solid"));

    // Line classes and sources, for the dimensions to come: every curve says what it came from.
    for (const view of drawing.sheets[0].views) {
      expect(view.drawing.entities.length).toBeGreaterThan(0);
      expect(view.drawing.entities.every((entity) => (entity.sources?.length ?? 0) > 0)).toBe(true);
      expect(view.drawing.entities.every((entity) => /^(hidden-)?(sharp|outline|tangent)$/.test(entity.layer))).toBe(true);
    }
  });

  it("gives the sheet its standard's style, border and title block", async () => {
    const { drawing } = await new Session().render();
    const [sheet] = drawing.sheets;
    expect(sheet.style).toMatchObject({ standard: "iso", projection: "first" });
    const layers = new Set((sheet.entities ?? []).map((entity) => entity.layer));
    // And the centerlines its views draw by themselves: the bracket's hole.
    expect([...layers].sort()).toEqual(["border", "centerlines", "title-block"]);
    // The drawing's name, the first view's scale, the sheet's number and the day.
    expect(texts(sheet)).toEqual(expect.arrayContaining(["Bracket", "1:1", "1 / 1", "2026-12-31"]));
    // The border is the standard's frame.
    const frame = SheetFrames.frame(sheet.size, "iso");
    expect(frame).toEqual({ min: { x: 20, y: 10 }, max: { x: 410, y: 287 } });
  });

  it("is plain data: the drawing and its rows are the same after JSON", async () => {
    const drawing = await new Session().render();
    expect(JSON.parse(JSON.stringify(drawing))).toEqual(drawing);
  });

  it("writes the sheet as an SVG page", async () => {
    const { drawing } = await new Session().render();
    // Row ids are minted per render: the page is compared under the views' places instead — a view's own centerlines, which name it as their source, with it.
    const place = new Map(drawing.sheets[0].views.map((view, i) => [view.id, `view-${i + 1}`]));
    const sheet: Sheet = {
      ...drawing.sheets[0],
      views: drawing.sheets[0].views.map((view) => ({ ...view, id: place.get(view.id)! })),
      entities: drawing.sheets[0].entities!.map((entity) => (place.has(entity.source ?? "") ? { ...entity, source: place.get(entity.source!)! } : entity)),
    };
    const svg = SvgWriter.writeSheet(sheet);
    await expect(svg).toMatchFileSnapshot("./golden/bracket-a3.svg");
    expect(svg).toContain('width="420mm" height="297mm" viewBox="0 0 420 297"');
    for (const view of sheet.views) {
      expect(svg).toContain(`data-view="${view.id}"`);
    }
    // The page written from what crossed a wire is the same page.
    expect(SvgWriter.writeSheet(JSON.parse(JSON.stringify(sheet)))).toBe(svg);
  });
});

describe("projected views — first and third angle", () => {
  const FOUR_SIDES = [
    "const front = view(bracket, 'front').at(200, 200);",
    "projectedView(front, 'above');",
    "projectedView(front, 'below');",
    "projectedView(front, 'left');",
    "projectedView(front, 'right');",
  ].join("\n");

  async function around(standard: string): Promise<{ sheet: Sheet; front: SheetView; above: SheetView; below: SheetView; left: SheetView; right: SheetView }> {
    const { drawing } = await sessionOf(`sheet('A2', { standard: '${standard}' });\n${FOUR_SIDES}`).render();
    const [front, above, below, left, right] = drawing.sheets[0].views;
    return { sheet: drawing.sheets[0], front, above, below, left, right };
  }

  it("first angle (iso): each view shows the model from the far side of where it sits", async () => {
    const { sheet, above, below, left, right } = await around("iso");
    // The view below the front view is the top view: seen from +Z.
    expect([below.view.name, below.view.normal]).toEqual(["top", [0, 0, 1]]);
    // The view above is the one from below, with the front of the part towards the front view: the fold
    // of the front view, which is not the frame the name 'bottom' stands for.
    expect([above.view.name, above.view.normal, above.view.x, above.view.y]).toEqual([undefined, [0, 0, -1], [1, 0, 0], [0, -1, 0]]);
    // The view on the right is the view from the left: seen from −X.
    expect([right.view.name, right.view.normal]).toEqual(["left", [-1, 0, 0]]);
    expect([left.view.name, left.view.normal]).toEqual(["right", [1, 0, 0]]);
    expect(sheet.style?.projection).toBe("first");
  });

  it("third angle (asme, or ansi): each view shows the model from the side it sits on", async () => {
    for (const standard of ["asme", "ansi"]) {
      const { sheet, above, below, left, right } = await around(standard);
      expect([above.view.name, above.view.normal]).toEqual(["top", [0, 0, 1]]);
      expect([below.view.normal, below.view.x, below.view.y]).toEqual([[0, 0, -1], [1, 0, 0], [0, -1, 0]]);
      expect([right.view.name, right.view.normal]).toEqual(["right", [1, 0, 0]]);
      expect([left.view.name, left.view.normal]).toEqual(["left", [-1, 0, 0]]);
      expect(sheet.style).toMatchObject({ standard: "asme", projection: "third" });
    }
  });

  it("shows the face the angle says, in the curves themselves", async () => {
    // Where the wall meets the foot (x = 8, z = 8) is an edge seen from above and behind the foot from below.
    const step = (view: SheetView) => linesThrough(view, seen(view, [8, -20, 8]), seen(view, [8, 20, 8]));
    const first = await around("iso");
    expect(step(first.below)).toEqual(["sharp"]);
    expect(step(first.above)).toEqual(["hidden-sharp"]);
    const third = await around("asme");
    expect(step(third.above)).toEqual(["sharp"]);
    expect(step(third.below)).toEqual(["hidden-sharp"]);

    // The top of the foot (z = 8) is an edge of the foot's end seen from the right; from the left the wall is in front of it.
    const top = (view: SheetView) => linesThrough(view, seen(view, [60, -20, 8]), seen(view, [60, 20, 8]));
    expect(top(third.right)).toEqual(["sharp"]);
    expect(top(third.left)).toEqual(["hidden-sharp"]);
    expect(top(first.left)).toEqual(["sharp"]);
    expect(top(first.right)).toEqual(["hidden-sharp"]);
  });

  it("lines a projected view up with its parent, a gap from its edge", async () => {
    for (const standard of ["iso", "asme"]) {
      const { front, above, below, left, right } = await around(standard);
      const parent = paperBox(front);

      // The axis the two share is at the same place on the paper: the model's X in the views above and below…
      for (const view of [above, below]) {
        expect(view.at.x).toBe(front.at.x);
        for (const x of [0, 8, 40, 60]) {
          expect(onPaper(view, [x, 0, 0]).x).toBeCloseTo(onPaper(front, [x, 0, 0]).x, 9);
        }
      }
      // …and the model's Z in the views beside it.
      for (const view of [left, right]) {
        expect(view.at.y).toBe(front.at.y);
        for (const z of [0, 8, 30]) {
          expect(onPaper(view, [0, 0, z]).y).toBeCloseTo(onPaper(front, [0, 0, z]).y, 9);
        }
      }

      expect(paperBox(right).min.x - parent.max.x).toBeCloseTo(PROJECTED_VIEW_GAP_MM, 9);
      expect(parent.min.x - paperBox(left).max.x).toBeCloseTo(PROJECTED_VIEW_GAP_MM, 9);
      expect(paperBox(above).min.y - parent.max.y).toBeCloseTo(PROJECTED_VIEW_GAP_MM, 9);
      expect(parent.min.y - paperBox(below).max.y).toBeCloseTo(PROJECTED_VIEW_GAP_MM, 9);
    }
  });

  it("moves a projected view along the line to its parent only", async () => {
    const { drawing } = await sessionOf([
      "sheet('A3');",
      "const front = view(bracket, 'front').at(120, 170);",
      "projectedView(front, 'right').at(260, 40);",
      "projectedView(front, 'below').at(300, 60);",
    ].join("\n")).render();
    const [, right, below] = drawing.sheets[0].views;
    expect(right.at).toEqual({ x: 260, y: 170 });
    expect(below.at).toEqual({ x: 120, y: 60 });
  });

  it("takes its parent's scale, hidden lines and tangent edges unless it sets its own", async () => {
    const { drawing } = await sessionOf([
      "sheet('A3');",
      "const front = view(bracket, 'front').at(120, 170).scale(1, 2).hiddenLines(false).tangentEdges('phantom');",
      "const side = projectedView(front, 'right');",
      "projectedView(side, 'right');",
      "projectedView(front, 'below').scale(2, 1).hiddenLines(true).tangentEdges('hidden');",
    ].join("\n")).render();
    const [front, side, far, below] = drawing.sheets[0].views;

    expect([front.scale, side.scale, far.scale]).toEqual(Array(3).fill({ paper: 1, model: 2 }));
    expect([front, side, far].map(hasHidden)).toEqual([false, false, false]);
    expect([front, side, far].map((view) => view.tangentEdges)).toEqual(["phantom", "phantom", "phantom"]);
    expect(below.scale).toEqual({ paper: 2, model: 1 });
    expect(below.tangentEdges).toBe("hidden");
    // Hidden lines switched back on: the view from the left of this first angle sheet has the hole behind the wall.
    const { drawing: again } = await sessionOf("sheet('A3');\nconst f = view(bracket, 'front').hiddenLines(false);\nprojectedView(f, 'right').hiddenLines(true);").render();
    expect(again.sheets[0].views.map(hasHidden)).toEqual([false, true]);

    // A view projected from a projected one: twice to the right of the front view is the back view.
    expect(far.view.name).toBe("back");
    // At 1:2 the gap is still paper millimetres, and the views still line up.
    expect(paperBox(side).min.x - paperBox(front).max.x).toBeCloseTo(PROJECTED_VIEW_GAP_MM, 9);
    expect(onPaper(side, [0, 0, 30]).y).toBeCloseTo(onPaper(front, [0, 0, 30]).y, 9);
  });
});

describe("views — orientation, rotation, units, configurations", () => {
  it("draws a view from a direction, and turns one on the paper", async () => {
    const { drawing } = await sessionOf([
      "sheet('A3');",
      "view(bracket, { direction: [0, 1, 0], up: [0, 0, 1] }).at(100, 200);",
      "view(bracket, 'front').at(100, 100).rotate(90);",
      "view(bracket).at(300, 100);",
    ].join("\n")).render();
    const [looking, turned, plain] = drawing.sheets[0].views;
    // Looking along +Y with Z up is the front view, and is known for it.
    expect(looking.view.name).toBe("front");
    expect(plain.view.name).toBe("front");
    expect(looking.drawing).toBe(plain.drawing);

    // A quarter turn counter-clockwise: the model's X is drawn up, its Z to the left.
    expect(turned.view.name).toBeUndefined();
    expect([turned.view.x, turned.view.y, turned.view.normal]).toEqual([[0, 0, -1], [1, 0, 0], [0, -1, 0]]);
    const box = turned.drawing.bounds!;
    expect(round([box.min.x, box.max.x, box.min.y, box.max.y])).toEqual([-30, 0, 0, 60]);
    // The model's origin stays where the statement put it.
    expect(onPaper(turned, [0, 0, 0])).toEqual({ x: 100, y: 100 });
  });

  it("takes a plane's axis name for the view that looks at that plane", async () => {
    const pairs = [["xy", "top"], ["-xy", "bottom"], ["xz", "front"], ["-xz", "back"], ["yz", "right"], ["-yz", "left"]];
    const { drawing, rows } = await sessionOf([
      "sheet('A0');",
      ...pairs.flatMap(([axes, name]) => [`view(bracket, '${axes}').at(100, 100);`, `view(bracket, '${name}').at(100, 100);`]),
    ].join("\n")).render();
    expect(rows.every((row) => row.status === "ok")).toBe(true);
    const views = drawing.sheets[0].views;
    pairs.forEach(([, name], i) => {
      const [byAxes, byName] = [views[2 * i], views[2 * i + 1]];
      // The frame keeps the name it was asked by; the picture is the named view's.
      expect(byAxes.view.name).toBe(pairs[i][0]);
      expect(byName.view.name).toBe(name);
      expect([byAxes.view.x, byAxes.view.y, byAxes.view.normal]).toEqual([byName.view.x, byName.view.y, byName.view.normal]);
      expect(byAxes.drawing).toBe(byName.drawing);
    });
  });

  it("centres a view its statement does not place in the sheet's frame", async () => {
    const { drawing } = await sessionOf("sheet('A4');\nview(bracket, 'top');").render();
    const box = paperBox(drawing.sheets[0].views[0]);
    // An ISO A4 lying: the frame runs from 20 to 287 and from 10 to 200.
    expect(round([(box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2])).toEqual([153.5, 105]);
  });

  it("draws an inch part in inches: 1:1 is 25.4 mm on the paper to the inch", async () => {
    const session = sessionOf("sheet('A4');\nview(plate, 'top').at(50, 50);", "import { plate } from './plate.part.js';");
    session.project.write("plate.part.js", [
      "import { extrude, line, part, sketch, unit } from 'fluidcad/core';",
      "import { coincident, fix } from 'fluidcad/constraints';",
      "unit('in');",
      "export const plate = part('Plate', () => {",
      rectangle(2, 1),
      "  extrude(0.25);",
      "}).material('fluidcad-steel-1020');",
    ].join("\n"));
    const { drawing, rows } = await session.render();
    expect(rows.map((row) => row.status)).toEqual(["ok", "ok"]);
    const [view] = drawing.sheets[0].views;
    expect(view.drawing.unit).toBe("in");
    const model = view.drawing.bounds!;
    expect(round([model.max.x - model.min.x, model.max.y - model.min.y], 9)).toEqual([2, 1]);
    const paper = paperBox(view);
    expect(round([paper.min.x, paper.min.y, paper.max.x, paper.max.y])).toEqual([50, 50, 100.8, 75.4]);
    // The title block states the part's material by its name, not its id.
    expect(texts(drawing.sheets[0]).some((text) => /steel/i.test(text) && !text.startsWith("fluidcad-"))).toBe(true);
  });

  it("draws the configuration a view names", async () => {
    const session = sessionOf([
      "sheet('A3');",
      "view(bar, 'top').at(50, 200);",
      "view(bar, 'top').at(50, 150).configuration('Long');",
      "view(bar, 'top').at(50, 100).configuration('Default');",
      "view(bar, 'top').at(50, 50).configuration('Wide');",
      "view(bracket, 'top').at(250, 50).configuration('Long');",
    ].join("\n"), "import { bar } from './bar.part.js';");
    session.project.write("bar.part.js", [
      "import { configurations, extrude, line, param, part, sketch } from 'fluidcad/core';",
      "import { coincident, fix } from 'fluidcad/constraints';",
      "export const bar = part('Bar', () => {",
      "  configurations({ Long: { Length: 100 } });",
      "  const length = param('Length', 50);",
      rectangle("length", 10),
      "  extrude(5);",
      "});",
    ].join("\n"));
    const outcome = await session.pass();
    expect(outcome.compileError).toBeNull();
    const { drawing, rows } = outcome.drawing!;
    const views = rows.filter((row) => row.kind === "view");
    expect(views.map((row) => row.status)).toEqual(["ok", "ok", "ok", "error", "error"]);
    expect(views[3].message).toMatch(/'Bar' has no configuration 'Wide'.*'Long'/);
    expect(views[4].message).toMatch(/'Bracket' has no configuration 'Long'/);
    const widths = drawing.sheets[0].views.map((view) => Math.round(view.drawing.bounds!.max.x - view.drawing.bounds!.min.x));
    expect(widths).toEqual([50, 100, 50]);
    // Two views of the literals are one part and one projection.
    expect(drawing.sheets[0].views[2].drawing).toBe(drawing.sheets[0].views[0].drawing);
    // A part's parameters are its own: none reaches the drawing's panel.
    expect(outcome.params).toEqual([]);
  });
});

describe("several sheets", () => {
  it("gives each sheet the views written after it", async () => {
    const drawing = await sessionOf([
      "sheet('A3', { standard: 'iso' });",
      "const front = view(bracket, 'front').at(120, 170);",
      "projectedView(front, 'below');",
      "sheet('B', { orientation: 'portrait' }).name('Details');",
      "const top = view(bracket, 'top').at(100, 300).scale(2, 1).name('Plan');",
      "projectedView(top, 'below');",
      "sheet({ width: 500, height: 200 }, { standard: 'ansi' });",
    ].join("\n")).render();

    expect(drawing.drawing.sheets.map((sheet) => [sheet.name, sheet.size, sheet.views.length])).toEqual([
      ["Sheet 1", { width: 420, height: 297 }, 2],
      ["Details", { width: 279.4, height: 431.8 }, 2],
      ["Sheet 3", { width: 500, height: 200 }, 0],
    ]);
    expect(sheetRows(drawing).map((row) => [row.sheet, row.info!.format, row.info!.standard, row.info!.projection, row.info!.orientation])).toEqual([
      [0, "A3", "iso", "first", "landscape"],
      [1, "B", "asme", "third", "portrait"],
      [2, null, "asme", "third", "landscape"],
    ]);
    expect(drawing.rows.map((row) => [row.kind, row.name, row.sheet, row.view ?? null])).toEqual([
      ["sheet", "Sheet 1", 0, null],
      ["view", "View 1", 0, 0],
      ["projected-view", "Projected view 1", 0, 1],
      ["sheet", "Details", 1, null],
      ["view", "Plan", 1, 0],
      ["projected-view", "Projected view 2", 1, 1],
      ["sheet", "Sheet 3", 2, null],
    ]);
    const parents = sheetRows(drawing).map((row) => row.id);
    expect(viewRows(drawing).map((row) => row.parentId)).toEqual([parents[0], parents[0], parents[1], parents[1]]);

    // Each sheet lays its projected views out by its own standard: below the front view is the top view
    // on the first angle sheet, and below the top view is the front view on the third angle one.
    expect(drawing.drawing.sheets[0].views[1].view.name).toBe("top");
    expect(drawing.drawing.sheets[1].views[1].view.name).toBe("front");
    // One part, whichever sheet draws it: each of its two views was projected once.
    expect(drawing.drawing.sheets[1].views[0].drawing).toBe(drawing.drawing.sheets[0].views[1].drawing);
    expect(drawing.cache).toEqual({ projections: 2, hits: 2 });

    // Each title block counts its sheet and states its own first view's scale.
    expect(texts(drawing.drawing.sheets[0])).toEqual(expect.arrayContaining(["1 / 3", "1:1"]));
    expect(texts(drawing.drawing.sheets[1])).toEqual(expect.arrayContaining(["2 / 3", "2:1"]));
    expect(texts(drawing.drawing.sheets[2])).toEqual(expect.arrayContaining(["3 / 3"]));

    // Every sheet writes as a page of its own.
    for (const sheet of drawing.drawing.sheets) {
      expect(SvgWriter.writeSheet(sheet)).toContain(`viewBox="0 0 ${sheet.size.width} ${sheet.size.height}"`);
    }
  });
});

describe("rows that do not build", () => {
  it("reports a view's error on its row and still draws the others", async () => {
    const session = sessionOf([
      "sheet('A3');",
      "view(42, 'front');",
      "view(gantry, 'front');",
      "view(bracket, 'sideways');",
      "const broken = view(bracket, 'top').scale(0, 1);",
      "projectedView(broken, 'right');",
      "projectedView(view(bracket, 'front').at(100, 100), 'diagonal');",
      "view(bracket, 'front').at(100, 200).rotate(Infinity);",
      "view(bracket, 'iso').at(300, 200);",
    ].join("\n"), "import { assembly } from 'fluidcad/core';\nconst gantry = assembly('Gantry', () => {});");
    const outcome = await session.pass();
    expect(outcome.compileError).toBeNull();
    const drawing = outcome.drawing!;
    const rows = viewRows(drawing);
    expect(rows.map((row) => row.status)).toEqual(["error", "error", "error", "error", "error", "ok", "error", "error", "ok"]);
    expect(rows[0].message).toMatch(/the first argument is the part to draw.*got a number/);
    expect(rows[1].message).toMatch(/an assembly cannot be drawn yet/);
    expect(rows[2].message).toBe(`view(): Unknown drawing view "sideways". Use 'front', 'back', 'top', 'bottom', 'left', 'right', 'iso', a plane's axis name such as 'xz', or { direction, up }.`);
    expect(rows[3].message).toMatch(/\.scale\(paper, model\) takes two positive numbers/);
    expect(rows[4].message).toMatch(/the parent view did not build/);
    expect(rows[6].message).toMatch(/the side is 'above', 'below', 'left' or 'right', got "diagonal"/);
    expect(rows[7].message).toMatch(/\.rotate\(degrees\) takes a number/);

    // A row in error is not on the sheet; the ones that built are, under their rows' ids.
    expect(rows.map((row) => row.view)).toEqual([null, null, null, null, null, 0, null, null, 1]);
    expect(drawing.drawing.sheets[0].views.map((view) => view.id)).toEqual([rows[5].id, rows[8].id]);

    // The same errors are the render's object errors, at their statements.
    const failed = rows.filter((row) => row.status === "error");
    const errors = outcome.objectErrors.filter((error) => error.sourceLocation?.filePath === session.project.path(ENTRY));
    expect(errors.map((error) => error.id)).toEqual(failed.map((row) => row.id));
    expect(errors.map((error) => error.message)).toEqual(failed.map((row) => row.message));
  });

  it("a view that reaches beyond its sheet is drawn, with a warning", async () => {
    const drawing = await sessionOf("sheet('A4');\nview(bracket, 'front').at(280, 100);\nview(bracket, 'front').at(100, 100);").render();
    const [outside, inside] = viewRows(drawing);
    expect([outside.status, inside.status]).toEqual(["ok", "ok"]);
    expect(outside.warnings).toEqual(["The view reaches beyond the edge of its sheet."]);
    expect(inside.warnings).toEqual([]);
    expect(drawing.drawing.sheets[0].views).toHaveLength(2);
  });

  it("leaves a part's surfaces out of its views, with a warning; a part of surfaces alone is an error", async () => {
    const session = sessionOf(
      "sheet('A3');\nview(mixed, 'top').at(100, 100);\nview(skin, 'top').at(300, 100);",
      "import { mixed, skin } from './surfaces.part.js';",
    );
    session.project.write("surfaces.part.js", [
      "import { extrude, line, part, sketch } from 'fluidcad/core';",
      "import { coincident, fix } from 'fluidcad/constraints';",
      "export const mixed = part('Mixed', () => {",
      rectangle(20, 20),
      "  extrude(5);",
      rectangle(50, 50),
      "  extrude(30).surface();",
      "});",
      "export const skin = part('Skin', () => {",
      rectangle(20, 20),
      "  extrude(5).surface();",
      "});",
    ].join("\n"));
    const outcome = await session.pass();
    expect(outcome.compileError).toBeNull();
    const drawing = outcome.drawing!;
    const [mixed, skin] = viewRows(drawing);
    expect([mixed.status, mixed.message]).toEqual(["ok", undefined]);
    expect(mixed.warnings).toEqual(["1 surface left out: a view draws solids."]);
    // Only the 20 mm solid is drawn, not the 50 mm surface around it.
    const box = drawing.drawing.sheets[0].views[0].drawing.bounds!;
    expect(round([box.max.x - box.min.x, box.max.y - box.min.y])).toEqual([20, 20]);
    expect(skin.status).toBe("error");
    expect(skin.message).toMatch(/'Skin' has only surfaces — a view draws solids/);
    // The warning is the render's too.
    expect(outcome.objectWarnings?.filter((warning) => warning.id === mixed.id).map((warning) => warning.message))
      .toEqual(["1 surface left out: a view draws solids."]);
  });

  it("a sheet whose size is none is an error on its row, and its views are still drawn", async () => {
    const drawing = await sessionOf("sheet('A7');\nview(bracket, 'front').at(100, 100);\nsheet('A4', { standard: 'din' });").render();
    const [first, second] = sheetRows(drawing);
    expect(first.status).toBe("error");
    expect(first.message).toMatch(/unknown sheet size "A7"/);
    expect(second.message).toMatch(/standard is 'iso' or 'asme', got "din"/);
    expect(drawing.drawing.sheets[0].size).toEqual({ width: 420, height: 297 });
    expect(drawing.drawing.sheets[0].views).toHaveLength(1);
    expect(viewRows(drawing)[0].status).toBe("ok");
  });

  it("refuses statements where they do not belong, as the file's error", async () => {
    const failing = async (session: Session) => (await session.pass()).compileError?.message ?? "";

    expect(await failing(sessionOf("view(bracket, 'front');"))).toMatch(/view\(\): a view goes on a sheet — start one first/);
    expect(await failing(sessionOf("sheet('A3');\nprojectedView(bracket, 'right');"))).toMatch(/the first argument is the parent view/);
    expect(await failing(sessionOf("sheet('A3');\nsketch('top', () => {});", "import { sketch } from 'fluidcad/core';")))
      .toMatch(/part-design only and cannot be used in a \*\.drawing\.js file/);

    const outside = new Session();
    outside.project.write(ENTRY, "import { drawing, sheet } from 'fluidcad/drawing';\nsheet('A3');\nexport const d = drawing('D', () => {});");
    expect(await failing(outside)).toMatch(/sheet\(\) is written inside a drawing's body/);

    const inches = new Session();
    inches.project.write(ENTRY, "import { unit } from 'fluidcad/core';\nimport { drawing, sheet } from 'fluidcad/drawing';\nunit('in');\nexport const d = drawing('D', () => { sheet('A3'); });");
    expect(await failing(inches)).toMatch(/unit\(\) is not allowed in drawing files/);

    const unexported = new Session();
    unexported.project.write(ENTRY, "import { drawing, sheet } from 'fluidcad/drawing';\ndrawing('Loose', () => { sheet('A3'); });");
    expect(await failing(unexported)).toMatch(/drawing\('Loose'\) is defined but never rendered — export it/);

    const two = new Session();
    two.project.write(ENTRY, "import { drawing, sheet } from 'fluidcad/drawing';\nexport const a = drawing('One', () => { sheet('A3'); });\nexport const b = drawing('Two', () => { sheet('A4'); });");
    expect(await failing(two)).toMatch(/a \*\.drawing\.js file holds one drawing, and this one already renders 'One'/);
  });

  it("refuses a drawing's statements in a part file", async () => {
    const session = new Session("stray.part.js");
    session.project.write("stray.part.js", "import { sheet } from 'fluidcad/drawing';\nsheet('A3');");
    expect((await session.pass()).compileError?.message).toMatch(/sheet\(\) can only be used in \*\.drawing\.js files/);
  });

  it("renders a drawing with no sheet as an empty drawing", async () => {
    const drawing = await sessionOf("").render();
    expect(drawing).toEqual({ name: "Bracket", drawing: { sheets: [] }, rows: [], dangling: 0, cache: { projections: 0, hits: 0 }, warnings: [] });
  });

  it("says so when the drawing's font is not there", async () => {
    await fonts.use(["LiberationMono-Regular.ttf"]);
    try {
      const drawing = await sessionOf("sheet('A4');").render();
      expect(drawing.warnings).toHaveLength(1);
      expect(drawing.warnings[0]).toMatch(/There is no font "Liberation Sans" here/);
    } finally {
      await fonts.use();
    }
  });
});

describe("the view cache — a render projects only what changed", () => {
  const projectedOf = (drawing: DrawingRender) => viewRows(drawing).map((row) => row.projected);

  it("projects every view once, and none again when a view moves", async () => {
    const session = new Session();
    const first = await session.render();
    expect(first.cache).toEqual({ projections: 4, hits: 0 });
    expect(projectedOf(first)).toEqual([true, true, true, true]);
    expect(ViewCache.shared.getStats()).toMatchObject({ projections: 4, hits: 0, views: 4 });

    ViewCache.shared.resetStats();
    session.project.edit(ENTRY, ".at(120, 170)", ".at(96, 181)");
    const moved = await session.render();

    // The second render, after changing only .at(), ran zero projections.
    expect(ViewCache.shared.getStats()).toMatchObject({ projections: 0, hits: 4 });
    expect(moved.cache).toEqual({ projections: 0, hits: 4 });
    expect(projectedOf(moved)).toEqual([false, false, false, false]);
    // The view is where the edit put it, and the views projected from it followed.
    const [front, top, side] = moved.drawing.sheets[0].views;
    expect(front.at).toEqual({ x: 96, y: 181 });
    expect(top.at.x).toBe(96);
    expect(side.at.y).toBe(181);
    // The curves are the very ones the first render projected.
    moved.drawing.sheets[0].views.forEach((view, i) => expect(view.drawing).toBe(first.drawing.sheets[0].views[i].drawing));
    // And the rows are still the same rows: a selection on the page survives the edit.
    expect(moved.rows.map((row) => row.id)).toEqual(first.rows.map((row) => row.id));
  });

  it("projects nothing for a new scale, a new name, another way to draw smooth edges, or views in another order", async () => {
    const session = new Session();
    await session.render();
    ViewCache.shared.resetStats();

    session.project.edit(ENTRY, ".scale(1, 1)", ".scale(2, 1).name('Front').tangentEdges('phantom')");
    const scaled = await session.render();
    expect(scaled.cache).toEqual({ projections: 0, hits: 4 });
    expect(scaled.drawing.sheets[0].views[0].scale).toEqual({ paper: 2, model: 1 });
    expect(scaled.drawing.sheets[0].views[1].scale).toEqual({ paper: 2, model: 1 });
    expect(scaled.drawing.sheets[0].views[0].tangentEdges).toBe("phantom");
    expect(viewRows(scaled)[0].name).toBe("Front");

    // The iso view written first: the part is asked for by another view first, and is still the same part.
    session.project.write(ENTRY, [
      "import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';",
      "import { bracket } from './bracket.part.js';",
      "export const bracketDrawing = drawing('Bracket', () => {",
      "  sheet('A2', { standard: 'iso' });",
      "  view(bracket, 'iso').at(330, 230).hiddenLines(false);",
      "  const front = view(bracket, 'front').at(120, 170);",
      "  projectedView(front, 'right');",
      "  projectedView(front, 'below');",
      "});",
    ].join("\n"));
    const reordered = await session.render();
    expect(reordered.cache).toEqual({ projections: 0, hits: 4 });
    expect(ViewCache.shared.getStats()).toMatchObject({ projections: 0, hits: 8 });
  });

  it("projects only the view that is new, or seen another way", async () => {
    const session = new Session();
    await session.render();

    session.project.edit(ENTRY, "const side =", "projectedView(front, 'above');\n  const side =");
    const added = await session.render();
    expect(added.cache).toEqual({ projections: 1, hits: 4 });
    expect(viewRows(added).map((row) => [row.name, row.projected])).toEqual([
      ["View 1", false], ["Projected view 1", false], ["Projected view 2", true], ["Projected view 3", false], ["View 2", false],
    ]);

    // Hidden lines are part of what is projected; the iso view alone is drawn again.
    session.project.edit(ENTRY, ".hiddenLines(false)", ".hiddenLines(true)");
    expect(projectedOf(await session.render())).toEqual([false, false, false, false, true]);
    // …and is still held as it was without them.
    session.project.edit(ENTRY, ".hiddenLines(true)", ".hiddenLines(false)");
    expect(projectedOf(await session.render())).toEqual([false, false, false, false, false]);

    // A turn is another frame: that view alone.
    session.project.edit(ENTRY, "view(bracket, 'iso')", "view(bracket, 'iso').rotate(30)");
    expect(projectedOf(await session.render())).toEqual([false, false, false, false, true]);

    // On a third angle sheet the view on the right shows another face; the views above and below swap the two they showed.
    session.project.edit(ENTRY, "standard: 'iso'", "standard: 'asme'");
    expect(projectedOf(await session.render())).toEqual([false, false, false, true, false]);
  });

  it("projects every view of a part again when the part changed, and none when its file was only read again", async () => {
    const session = new Session();
    const first = await session.render();
    ViewCache.shared.resetStats();

    // The part file evaluated again as it was: a new definition, the same statements, the same bodies.
    session.project.write("bracket.part.js", session.project.read("bracket.part.js"));
    const reread = await session.render();
    expect(session.project.evaluations.get(session.project.path("bracket.part.js"))).toBe(2);
    expect(reread.cache).toEqual({ projections: 0, hits: 4 });

    session.project.edit("bracket.part.js", "extrude(40)", "extrude(44)");
    const changed = await session.render();
    expect(changed.cache).toEqual({ projections: 4, hits: 0 });
    const depth = (drawing: DrawingRender) => {
      const box = drawing.drawing.sheets[0].views[1].drawing.bounds!;
      return round([box.max.y - box.min.y])[0];
    };
    expect([depth(first), depth(changed)]).toEqual([40, 44]);

    // The change undone: the bodies are built again, so their views are projected again.
    session.project.edit("bracket.part.js", "extrude(44)", "extrude(40)");
    expect((await session.render()).cache).toEqual({ projections: 4, hits: 0 });
  });

  it("projects everything again on a recompute", async () => {
    const session = new Session();
    await session.render();
    const outcome = await session.recompute();
    expect(outcome.drawing!.cache).toEqual({ projections: 4, hits: 0 });
  });

  it("renders a part file and a drawing file in turn on one engine", async () => {
    // As a host switching tabs does: the scenes are of different kinds and share nothing.
    const session = new Session();
    const first = await session.render();
    const part = new Session("bracket.part.js");
    const model = await part.pass();
    expect(model.compileError).toBeNull();
    expect(model.sceneKind).toBe("part");
    expect(model.drawing).toBeUndefined();
    const again = await session.render();
    expect(again.rows.map((row) => row.status)).toEqual(first.rows.map((row) => row.status));
    expect(again.drawing.sheets[0].views).toHaveLength(4);
  });
});

describe("ViewCache — bounded, least recently used first", () => {
  const request = (body: string, hiddenLines = false) => ({
    bodies: [body], unit: "mm" as const, frame: Sheets.frame("front"), hiddenLines, tangentEdges: true, sources: true, lineClasses: true,
  });
  const drawingOf = (curves: number) => ({
    unit: "mm" as const,
    entities: Array.from({ length: curves }, (): DrawingEntity => ({ layer: "sharp", curve: { kind: "line", a: { x: 0, y: 0 }, b: { x: 1, y: 0 } } })),
    bounds: null,
    warnings: [],
  });

  it("answers a view it holds without projecting, and tells the requests apart", () => {
    const cache = new ViewCache();
    let made = 0;
    const take = (...args: Parameters<typeof request>) => cache.take(request(...args), () => { made++; return drawingOf(3); });
    const first = take("a");
    expect(first.projected).toBe(true);
    expect(take("a")).toEqual({ drawing: first.drawing, projected: false });
    expect(take("a").drawing).toBe(first.drawing);
    expect(take("b").projected).toBe(true);
    expect(take("a", true).projected).toBe(true);
    expect(cache.take({ ...request("a"), frame: Sheets.frame("top") }, () => drawingOf(1)).projected).toBe(true);
    expect(cache.take({ ...request("a"), unit: "in" }, () => drawingOf(1)).projected).toBe(true);
    expect(cache.take({ ...request("a"), bodies: ["a", "b"] }, () => drawingOf(1)).projected).toBe(true);
    expect(made).toBe(3);
    expect(cache.getStats()).toEqual({ hits: 2, projections: 6, evictions: 0, views: 6, entities: 12 });
  });

  it("lets the least recently used views go past its limits, and keeps the one just asked for", () => {
    const cache = new ViewCache({ views: 2, entities: 100 });
    cache.take(request("a"), () => drawingOf(10));
    cache.take(request("b"), () => drawingOf(10));
    cache.take(request("a"), () => drawingOf(10));          // a is now the most recent
    cache.take(request("c"), () => drawingOf(10));          // b goes
    expect([cache.has(request("a")), cache.has(request("b")), cache.has(request("c"))]).toEqual([true, false, true]);
    expect(cache.getStats()).toMatchObject({ views: 2, entities: 20, evictions: 1 });

    // Too many curves: everything else goes, the view asked for stays even though it alone is over.
    cache.take(request("d"), () => drawingOf(500));
    expect([cache.has(request("a")), cache.has(request("c")), cache.has(request("d"))]).toEqual([false, false, true]);
    expect(cache.getStats()).toMatchObject({ views: 1, entities: 500, evictions: 3 });

    cache.setLimits({ views: 0 });
    expect(cache.getStats()).toMatchObject({ views: 0, entities: 0 });
    expect(cache.getLimits()).toEqual({ views: 0, entities: 100 });
  });

  it("does not keep a projection that failed", () => {
    const cache = new ViewCache();
    expect(() => cache.take(request("a"), () => { throw new Error("no view"); })).toThrow("no view");
    expect(cache.has(request("a"))).toBe(false);
    expect(cache.getStats()).toMatchObject({ projections: 0, views: 0 });
  });

  it("is what the engine's drawings share, within the default limits", () => {
    expect(ViewCache.shared.getLimits()).toEqual(ViewCache.DEFAULT_LIMITS);
    expect(ViewCache.DEFAULT_LIMITS.views).toBeGreaterThan(0);
    expect(ViewCache.DEFAULT_LIMITS.entities).toBeGreaterThan(0);
  });
});
