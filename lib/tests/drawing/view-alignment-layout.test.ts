// What the mouse-driven edits of a drawing lean on in the engine: a
// projected view freed from its parent (`.aligned(false)`), a view row's
// values as a properties panel reads them (`DrawingRow.properties`), and the
// layout of a new drawing's first views (`SheetLayout`), checked against
// the sheet the engine then draws.

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { fileURLToPath } from "node:url";
import { BrowserEngineHost } from "../../browser/index.js";
import { SheetFrames, Sheets } from "../../io/drawing/index.js";
import type { DrawingBounds, SheetView } from "../../io/drawing/index.js";
import { ViewCache } from "../../features/drawing/view-cache.js";
import { PROJECTED_VIEW_GAP_MM } from "../../features/drawing/view.js";
import { SheetLayout } from "../../features/drawing/sheet-layout.js";
import type { LaidOutView, LayoutBox, SheetLayoutResult } from "../../features/drawing/sheet-layout.js";
import { SheetFurniture } from "../../features/drawing/sheet-furniture.js";
import type { DrawingRender, DrawingRow } from "../../rendering/drawing-scene.js";
import { ScriptProject } from "../helpers/script-project.js";
import { SiteFonts } from "../io/drawing/site-fonts.js";

const FIXTURES = fileURLToPath(new URL("../fixtures/drawing", import.meta.url));
const ENTRY = "bracket.drawing.js";

/** The fixture bracket's bounding box: a foot 60 long, 40 deep about the origin, a wall 30 high. */
const BRACKET: LayoutBox = { min: [0, -20, 0], max: [60, 20, 30] };

async function render(body: string, files: Record<string, string> = {}, imports = ""): Promise<DrawingRender> {
  const project = ScriptProject.fromDirectory(FIXTURES);
  for (const [name, text] of Object.entries(files)) {
    project.write(name, text);
  }
  project.write(ENTRY, [
    "import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';",
    "import { bracket } from './bracket.part.js';",
    imports,
    "export const bracketDrawing = drawing('Bracket', () => {",
    body,
    "});",
  ].join("\n"));
  const host = new BrowserEngineHost();
  await host.init();
  host.setProject(project.sources(), project.path(ENTRY));
  host.setModuleEvaluator(project.evaluator(ENTRY));
  const outcome = await host.render();
  expect(outcome.compileError).toBeNull();
  return outcome.drawing!;
}

const viewRows = (drawing: DrawingRender): DrawingRow[] => drawing.rows.filter((row) => row.kind !== 'sheet');
const paperBox = (view: SheetView) => Sheets.bounds(view)!;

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

describe("a projected view freed from its parent — .aligned(false)", () => {
  it("is placed by both coordinates of .at(), and still shows the folded face at its parent's scale", async () => {
    const aligned = await render([
      "sheet('A3');",
      "const front = view(bracket, 'front').at(120, 170).scale(1, 2).hiddenLines(false);",
      "projectedView(front, 'right').at(300, 60);",
      "projectedView(front, 'below').at(300, 60);",
    ].join("\n"));
    const free = await render([
      "sheet('A3');",
      "const front = view(bracket, 'front').at(120, 170).scale(1, 2).hiddenLines(false);",
      "projectedView(front, 'right').aligned(false).at(300, 60);",
      "projectedView(front, 'below').at(300, 60).aligned(false);",
    ].join("\n"));
    const [, alignedRight, alignedBelow] = aligned.drawing.sheets[0].views;
    const [, right, below] = free.drawing.sheets[0].views;

    expect(alignedRight.at).toEqual({ x: 300, y: 170 });
    expect(alignedBelow.at).toEqual({ x: 120, y: 60 });
    expect(right.at).toEqual({ x: 300, y: 60 });
    expect(below.at).toEqual({ x: 300, y: 60 });

    // The same face, the same scale: only the place changed.
    expect(right.view).toEqual(alignedRight.view);
    expect(below.view).toEqual(alignedBelow.view);
    expect(right.scale).toEqual({ paper: 1, model: 2 });
    expect(right.drawing.entities.some((entity) => entity.layer.startsWith("hidden"))).toBe(false);
    expect(viewRows(free).every((row) => row.status === 'ok')).toBe(true);
  });

  it("sits where an aligned one would when it was never placed, and .aligned(true) lines it up again", async () => {
    const sheetOf = (second: string) => render([
      "sheet('A3');",
      "const front = view(bracket, 'front').at(120, 170);",
      second,
      "projectedView(front, 'right').aligned(false).aligned(true).at(300, 60);",
      "projectedView(front, 'right').aligned().at(300, 60);",
    ].join("\n"));
    // Each on a sheet of its own: two views nobody placed on the same side do not share a place.
    const [, plain] = (await sheetOf("projectedView(front, 'right');")).drawing.sheets[0].views;
    const drawing = await sheetOf("projectedView(front, 'right').aligned(false);");
    const [front, freed, again, bare] = drawing.drawing.sheets[0].views;
    expect(freed.at).toEqual(plain.at);
    expect(paperBox(freed).min.x - paperBox(front).max.x).toBeCloseTo(PROJECTED_VIEW_GAP_MM, 9);
    expect(again.at).toEqual({ x: 300, y: 170 });
    expect(bare.at).toEqual({ x: 300, y: 170 });
  });

  it("a view projected from a freed one follows it", async () => {
    const drawing = await render([
      "sheet('A3');",
      "const front = view(bracket, 'front').at(120, 170);",
      "const side = projectedView(front, 'right').aligned(false).at(300, 60);",
      "projectedView(side, 'below');",
    ].join("\n"));
    const [, side, under] = drawing.drawing.sheets[0].views;
    expect(under.at.x).toBe(300);
    expect(paperBox(side).min.y - paperBox(under).max.y).toBeCloseTo(PROJECTED_VIEW_GAP_MM, 9);
  });

  it("is refused on a view(), and for a value that is no boolean", async () => {
    const drawing = await render([
      "sheet('A3');",
      "const front = view(bracket, 'front').aligned(false);",
      "projectedView(view(bracket, 'top'), 'right').aligned('no');",
    ].join("\n"));
    const rows = viewRows(drawing);
    expect(rows[0].status).toBe('error');
    expect(rows[0].message).toContain("only a projected view is lined up with a parent");
    expect(rows[2].status).toBe('error');
    expect(rows[2].message).toContain(".aligned() takes true or false");
  });
});

describe("a view row's properties", () => {
  it("states each value as drawn, and which of them the statement set", async () => {
    const drawing = await render([
      "sheet('A3');",
      "const front = view(bracket, 'top').at(120, 170).scale(1, 2).tangentEdges('phantom').rotate(90);",
      "projectedView(front, 'right');",
      "projectedView(front, 'below').hiddenLines(false).aligned(false).at(60, 60);",
      "view(bracket, 'iso');",
    ].join("\n"));
    const [front, right, below, iso] = viewRows(drawing);

    expect(front.properties).toEqual({
      model: 'Bracket',
      orientation: 'top',
      side: null,
      parent: null,
      aligned: false,
      at: [120, 170],
      scale: [1, 2],
      hiddenLines: true,
      tangentEdges: 'phantom',
      centerlines: true,
      rotate: 90,
      configuration: 'Default',
      configurations: ['Default'],
      own: { at: true, scale: true, hiddenLines: false, tangentEdges: true, centerlines: false, rotate: true, configuration: false, aligned: false },
    });

    // A projected view: its parent's scale and tangent edges, its root's model, orientation and turn; nothing of its own.
    expect(right.properties).toMatchObject({
      model: 'Bracket', orientation: 'top', side: 'right', parent: front.id, aligned: true,
      scale: [1, 2], hiddenLines: true, tangentEdges: 'phantom', rotate: 90,
    });
    expect(Object.values(right.properties!.own).every((own) => own === false)).toBe(true);
    expect(right.properties!.at).toEqual([drawing.drawing.sheets[0].views[1].at.x, 170]);

    expect(below.properties).toMatchObject({ side: 'below', aligned: false, at: [60, 60], hiddenLines: false, scale: [1, 2] });
    expect(below.properties!.own).toEqual({ at: true, scale: false, hiddenLines: true, tangentEdges: false, centerlines: false, rotate: false, configuration: false, aligned: true });

    // Unset on a view(): the defaults.
    expect(iso.properties).toMatchObject({ orientation: 'iso', scale: [1, 1], hiddenLines: true, tangentEdges: 'solid', rotate: 0, aligned: false });
    expect(iso.properties!.own.at).toBe(false);
    expect(iso.properties!.at).toEqual([drawing.drawing.sheets[0].views[3].at.x, drawing.drawing.sheets[0].views[3].at.y]);
    // Plain data, as the rest of the render.
    expect(JSON.parse(JSON.stringify(drawing.rows))).toEqual(drawing.rows);
  });

  it("lists the model's configurations, and the one drawn", async () => {
    const bar = [
      "import { extrude, line, param, configurations, part, sketch } from 'fluidcad/core';",
      "import { coincident, fix } from 'fluidcad/constraints';",
      "export const bar = part('Bar', () => {",
      "  configurations({ Long: { Length: 90 }, Short: { Length: 20 } });",
      "  const length = param('Length', 40);",
      "  sketch('top', () => {",
      "    const corners = [[0, 0], [length, 0], [length, 10], [0, 10]];",
      "    const sides = corners.map((corner, i) => line(corner, corners[(i + 1) % 4]));",
      "    sides.forEach((side, i) => coincident(side.end(), sides[(i + 1) % 4].start()));",
      "    fix(sides[0].start(), [0, 0]);",
      "  });",
      "  extrude(5);",
      "});",
    ].join("\n");
    const drawing = await render([
      "sheet('A3');",
      "const top = view(bar, 'top').configuration('Long');",
      "projectedView(top, 'below');",
      "view(bar, 'top');",
      "view(bracket, 'front').configuration('Nope');",
    ].join("\n"), { "bar.part.js": bar }, "import { bar } from './bar.part.js';");
    const [long, under, plain, wrong] = viewRows(drawing);
    expect(long.properties).toMatchObject({ configuration: 'Long', configurations: ['Default', 'Long', 'Short'] });
    expect(long.properties!.own.configuration).toBe(true);
    expect(under.properties).toMatchObject({ configuration: 'Long', configurations: ['Default', 'Long', 'Short'] });
    expect(under.properties!.own.configuration).toBe(false);
    expect(plain.properties).toMatchObject({ configuration: 'Default', configurations: ['Default', 'Long', 'Short'] });
    // A row that did not build still says what its statement asked for.
    expect(wrong.status).toBe('error');
    expect(wrong.properties).toMatchObject({ configuration: 'Nope', at: null });
  });
});

describe("SheetLayout — the first views of a new drawing", () => {
  const A3 = { width: 420, height: 297 };
  const within = (box: DrawingBounds, area: DrawingBounds) =>
    box.min.x >= area.min.x - 0.5 && box.min.y >= area.min.y - 0.5 && box.max.x <= area.max.x + 0.5 && box.max.y <= area.max.y + 0.5;
  const overlaps = (a: DrawingBounds, b: DrawingBounds) => a.min.x < b.max.x && b.min.x < a.max.x && a.min.y < b.max.y && b.min.y < a.max.y;
  const groupOf = (views: LaidOutView[]): DrawingBounds => ({
    min: { x: Math.min(...views.map((view) => view.box.min.x)), y: Math.min(...views.map((view) => view.box.min.y)) },
    max: { x: Math.max(...views.map((view) => view.box.max.x)), y: Math.max(...views.map((view) => view.box.max.y)) },
  });
  const roles = (layout: SheetLayoutResult) => layout.views.map((view) => view.role);

  it("uses the engine's own gap for a projected view never placed", () => {
    expect(SheetLayout.GAP_MM).toBe(PROJECTED_VIEW_GAP_MM);
  });

  it("lays out nothing for 'none', and nothing for a model without a box", () => {
    expect(SheetLayout.of({ box: BRACKET, size: A3, standard: 'iso', views: 'none', scale: 'auto' })).toEqual({ scale: { paper: 1, model: 1 }, fits: true, views: [] });
    expect(SheetLayout.of({ box: null, size: A3, standard: 'iso', views: 'three-view', scale: { paper: 1, model: 5 } })).toEqual({ scale: { paper: 1, model: 5 }, fits: true, views: [] });
  });

  it("picks the largest standard scale at which the views fit clear of the title block, and centres them there", () => {
    for (const standard of ['iso', 'asme'] as const) {
      const frame = SheetFrames.frame(A3, standard);
      const block = SheetFrames.titleBlockBox(A3, standard);
      for (const views of ['front', 'three-view', 'three-view+iso'] as const) {
        const layout = SheetLayout.of({ box: BRACKET, size: A3, standard, views, scale: 'auto' });
        expect(layout.fits).toBe(true);
        const group = groupOf(layout.views);
        expect(within(group, frame)).toBe(true);
        expect(layout.views.some((view) => overlaps(view.box, block))).toBe(false);
        const area = SheetLayout.areas(A3, standard).find((candidate) => within(group, candidate))!;
        expect(area).toBeDefined();
        // Centred, to the whole millimetre.
        expect(Math.abs((group.min.x + group.max.x) / 2 - (area.min.x + area.max.x) / 2)).toBeLessThanOrEqual(0.5);
        expect(Math.abs((group.min.y + group.max.y) / 2 - (area.min.y + area.max.y) / 2)).toBeLessThanOrEqual(0.5);
        // The next larger scale would not fit either band.
        const index = SheetLayout.SCALES.findIndex((scale) => scale.paper === layout.scale.paper && scale.model === layout.scale.model);
        expect(index).toBeGreaterThan(0);
        expect(SheetLayout.of({ box: BRACKET, size: A3, standard, views, scale: SheetLayout.SCALES[index - 1] }).fits).toBe(false);
        // What a statement writes is on whole millimetres.
        for (const view of layout.views.filter((laid) => laid.role === 'front' || laid.role === 'iso')) {
          expect([view.at.x, view.at.y].every(Number.isInteger)).toBe(true);
        }
      }
    }
    expect(SheetLayout.of({ box: BRACKET, size: A3, standard: 'iso', views: 'three-view+iso', scale: 'auto' }).scale).toEqual({ paper: 2, model: 1 });
    expect(SheetLayout.of({ box: BRACKET, size: A3, standard: 'iso', views: 'front', scale: 'auto' }).scale).toEqual({ paper: 5, model: 1 });
  });

  it("puts the top view below the front view at first angle, above at third angle, and the side view on the right", () => {
    const first = SheetLayout.of({ box: BRACKET, size: A3, standard: 'iso', views: 'three-view+iso', scale: 'auto' });
    const third = SheetLayout.of({ box: BRACKET, size: A3, standard: 'asme', views: 'three-view+iso', scale: 'auto' });
    expect(roles(first)).toEqual(['front', 'top', 'side', 'iso']);
    for (const [layout, side] of [[first, 'below'], [third, 'above']] as const) {
      const [front, top, right, iso] = layout.views;
      expect(top.side).toBe(side);
      expect(right.side).toBe('right');
      expect(front.side).toBeUndefined();
      expect(top.at.x).toBe(front.at.x);
      expect(right.at.y).toBe(front.at.y);
      expect(right.box.min.x - front.box.max.x).toBeCloseTo(SheetLayout.GAP_MM, 9);
      if (side === 'below') {
        expect(front.box.min.y - top.box.max.y).toBeCloseTo(SheetLayout.GAP_MM, 9);
        expect(iso.box.max.y).toBeLessThanOrEqual(front.box.min.y - SheetLayout.GAP_MM + 0.5);
      } else {
        expect(top.box.min.y - front.box.max.y).toBeCloseTo(SheetLayout.GAP_MM, 9);
        expect(iso.box.min.y).toBeGreaterThanOrEqual(front.box.max.y + SheetLayout.GAP_MM - 0.5);
      }
      // (The isometric view is nudged onto a whole millimetre: half a millimetre of the gap at most.)
      expect(iso.box.min.x).toBeGreaterThanOrEqual(front.box.max.x + SheetLayout.GAP_MM - 0.5);
      // No two views overlap.
      layout.views.forEach((a, i) => layout.views.slice(i + 1).forEach((b) => expect(overlaps(a.box, b.box)).toBe(false)));
    }
  });

  it("lays a given scale out as it is, and says when it does not fit", () => {
    const fitting = SheetLayout.of({ box: BRACKET, size: A3, standard: 'iso', views: 'three-view', scale: { paper: 1, model: 1 } });
    expect(fitting).toMatchObject({ scale: { paper: 1, model: 1 }, fits: true });
    const tooLarge = SheetLayout.of({ box: BRACKET, size: A3, standard: 'iso', views: 'three-view', scale: { paper: 10, model: 1 } });
    expect(tooLarge).toMatchObject({ scale: { paper: 10, model: 1 }, fits: false });
    expect(tooLarge.views).toHaveLength(3);
    expect(() => SheetLayout.of({ box: BRACKET, size: A3, standard: 'iso', views: 'front', scale: { paper: 0, model: 1 } })).toThrow("two positive numbers");
  });

  it("reduces a large model, counts the model's unit, and falls back to the smallest scale for one nothing fits", () => {
    const machine: LayoutBox = { min: [-900, -400, 0], max: [900, 400, 1200] };
    expect(SheetLayout.of({ box: machine, size: A3, standard: 'iso', views: 'three-view', scale: 'auto' }).scale).toEqual({ paper: 1, model: 10 });
    // The bracket's numbers read as inches are 25.4 times the paper.
    const mm = SheetLayout.of({ box: BRACKET, size: A3, standard: 'iso', views: 'three-view', scale: 'auto' });
    const inches = SheetLayout.of({ box: BRACKET, unit: 'in', size: A3, standard: 'iso', views: 'three-view', scale: 'auto' });
    expect(mm.scale).toEqual({ paper: 2, model: 1 });
    expect(inches.scale).toEqual({ paper: 1, model: 10 });
    const planet: LayoutBox = { min: [0, 0, 0], max: [1e9, 1e9, 1e9] };
    expect(SheetLayout.of({ box: planet, size: A3, standard: 'iso', views: 'front', scale: 'auto' })).toMatchObject({ scale: { paper: 1, model: 1000 }, fits: false });
  });

  it("takes the band beside the title block on a sheet too low for the band above it", () => {
    // A strip: nothing fits above the title block, a front view does to its left.
    const strip = { width: 420, height: 100 };
    const [above, beside] = SheetLayout.areas(strip, 'iso');
    const layout = SheetLayout.of({ box: BRACKET, size: strip, standard: 'iso', views: 'front', scale: { paper: 2, model: 1 } });
    expect(layout.fits).toBe(true);
    expect(within(layout.views[0].box, beside)).toBe(true);
    expect(within(layout.views[0].box, above)).toBe(false);
  });

  it("agrees with the sheet the engine draws: boxes where it said, projected views where the engine puts unplaced ones", async () => {
    for (const standard of ['iso', 'asme'] as const) {
      const layout = SheetLayout.of({ box: BRACKET, size: A3, standard, views: 'three-view+iso', scale: 'auto' });
      const [front, top, side, iso] = layout.views;
      const scale = `.scale(${layout.scale.paper}, ${layout.scale.model})`;
      const drawing = await render([
        `sheet('A3', { standard: '${standard}' });`,
        `const front = view(bracket, 'front').at(${front.at.x}, ${front.at.y})${scale};`,
        `projectedView(front, '${top.side}');`,
        `projectedView(front, '${side.side}');`,
        `view(bracket, 'iso').at(${iso.at.x}, ${iso.at.y})${scale};`,
      ].join("\n"));
      const views = drawing.drawing.sheets[0].views;
      expect(viewRows(drawing).every((row) => row.status === 'ok' && row.warnings.length === 0)).toBe(true);
      expect(views[1].view.name).toBe('top');
      layout.views.forEach((laid, index) => {
        expect(views[index].at.x).toBeCloseTo(laid.at.x, 6);
        expect(views[index].at.y).toBeCloseTo(laid.at.y, 6);
        const drawn = paperBox(views[index]);
        // The orthographic views fill the box exactly; the isometric one stays inside its own.
        const digits = laid.role === 'iso' ? -1 : 6;
        if (laid.role === 'iso') {
          expect(within(drawn, laid.box)).toBe(true);
        } else {
          expect(drawn.min.x).toBeCloseTo(laid.box.min.x, digits);
          expect(drawn.min.y).toBeCloseTo(laid.box.min.y, digits);
          expect(drawn.max.x).toBeCloseTo(laid.box.max.x, digits);
          expect(drawn.max.y).toBeCloseTo(laid.box.max.y, digits);
        }
      });
    }
  });
});
