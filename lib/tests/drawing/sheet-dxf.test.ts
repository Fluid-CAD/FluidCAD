// A drawing file's sheet written as a DXF and read back: the sample of
// docs/tech-drawings-plan.md from its fixture files, and small drawings of
// a plate of known size, rendered as a host renders them. What is checked
// is what a program that opens the file would find — the paper, the
// layers, each curve still the kind it was, a model length at its scale,
// the title block's text — read with the import's own `DxfReader` and, for
// the tables and the header it does not keep, with the tests' `DxfOracle`.
//
// The files are held as golden files; regenerate with
// `npx vitest run lib/tests/drawing/sheet-dxf.test.ts -u` only when a
// change to the output is meant.

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { fileURLToPath } from "node:url";
import { BrowserEngineHost } from "../../browser/index.js";
import { Curves, DxfReader, DxfWriter, ImportedDrawings, SheetTexts, Sheets, SvgWriter } from "../../io/drawing/index.js";
import type { Curve2D, DrawingBounds, ImportedDrawing, Sheet, SheetText, SheetView } from "../../io/drawing/index.js";
import { ViewCache } from "../../features/drawing/view-cache.js";
import { SheetFurniture } from "../../features/drawing/sheet-furniture.js";
import type { DrawingRender } from "../../rendering/drawing-scene.js";
import { ScriptProject } from "../helpers/script-project.js";
import { SiteFonts } from "../io/drawing/site-fonts.js";
import { DxfOracle } from "../io/drawing/dxf-oracle.js";
import type { DxfFile } from "../io/drawing/dxf-oracle.js";

const FIXTURES = fileURLToPath(new URL("../fixtures/drawing", import.meta.url));
const ENTRY = "bracket.drawing.js";

/** DXF lines end in CRLF; the golden files are kept with plain newlines. */
const lf = (text: string) => text.replace(/\r\n/g, '\n');

/** The fixture project with `files` over it, rendered once: its drawing. */
async function rendered(files: Record<string, string> = {}): Promise<DrawingRender> {
  const project = ScriptProject.fromDirectory(FIXTURES);
  for (const [name, source] of Object.entries(files)) {
    project.write(name, source);
  }
  const host = new BrowserEngineHost();
  await host.init();
  host.setProject(project.sources(), project.path(ENTRY));
  host.setModuleEvaluator(project.evaluator(ENTRY));
  const outcome = await host.render();
  expect(outcome.compileError).toBeNull();
  expect(outcome.sceneKind).toBe("drawing");
  expect(outcome.drawing!.rows.map((row) => row.status)).not.toContain("error");
  return outcome.drawing!;
}

/** A plate `width` × `height` in `unit`, 2 thick, from the origin, and a drawing of its top view at `scale` at (50, 50) on an A4. */
function plateFiles(unit: 'mm' | 'in', width: number, height: number, scale: [number, number]): Record<string, string> {
  return {
    "plate.part.js": [
      "import { circle, cut, extrude, line, part, sketch, unit } from 'fluidcad/core';",
      "import { coincident, fix } from 'fluidcad/constraints';",
      `unit('${unit}');`,
      "export const plate = part('Plate', () => {",
      "  sketch('top', () => {",
      `    const corners = [[0, 0], [${width}, 0], [${width}, ${height}], [0, ${height}]];`,
      "    const sides = corners.map((corner, i) => line(corner, corners[(i + 1) % 4]));",
      "    sides.forEach((side, i) => coincident(side.end(), sides[(i + 1) % 4].start()));",
      "    fix(sides[0].start(), [0, 0]);",
      "  });",
      `  extrude(${height / 10});`,
      `  sketch('top', () => { circle([${width / 2}, ${height / 2}], ${height / 2}); });`,
      `  cut(-${height / 10});`,
      "});",
    ].join("\n"),
    [ENTRY]: [
      "import { drawing, sheet, view } from 'fluidcad/drawing';",
      "import { plate } from './plate.part.js';",
      "export const plateDrawing = drawing('Plate', () => {",
      "  sheet('A4');",
      `  view(plate, 'top').at(50, 50).scale(${scale[0]}, ${scale[1]});`,
      "});",
    ].join("\n"),
  };
}

/** Row ids are minted per render: a sheet is compared under its views' places instead. */
const stable = (sheet: Sheet): Sheet => ({ ...sheet, views: sheet.views.map((view, i) => ({ ...view, id: `view-${i + 1}` })) });

const textsOf = (sheet: Sheet) => (sheet.entities ?? []).filter((entity): entity is SheetText => entity.kind === 'text');

/** How many entities of each kind each layer of a read file holds: `VISIBLE line`, `TEXT text`. */
function tally(read: ImportedDrawing): Record<string, number> {
  const out: Record<string, number> = {};
  const count = (key: string) => { out[key] = (out[key] ?? 0) + 1; };
  read.entities.forEach((entity) => count(`${entity.layer} ${entity.curve.kind}`));
  read.texts.forEach((text) => count(`${text.layer} text`));
  return out;
}

/** The same count, of what the sheet holds: what a file of it should hold, curve for curve. */
function expectedTally(sheet: Sheet): Record<string, number> {
  const out: Record<string, number> = {};
  const count = (key: string) => { out[key] = (out[key] ?? 0) + 1; };
  for (const entity of sheet.entities ?? []) {
    count(entity.kind === 'text' ? 'TEXT text' : `${entity.layer.toUpperCase()} ${entity.kind === 'fill' ? 'polyline' : entity.kind === 'hatch' ? 'hatch' : entity.curve.kind}`);
  }
  for (const view of sheet.views) {
    for (const entity of view.drawing.entities) {
      const smooth = entity.layer === 'tangent' || entity.layer === 'hidden-tangent';
      if (smooth && view.tangentEdges === 'hidden') {
        continue;
      }
      const layer = { sharp: 'VISIBLE', outline: 'VISIBLE', tangent: 'TANGENT', 'hidden-sharp': 'HIDDEN', 'hidden-outline': 'HIDDEN', 'hidden-tangent': 'HIDDEN-TANGENT' }[entity.layer];
      expect(layer, entity.layer).toBeDefined();
      count(`${layer} ${entity.curve.kind}`);
    }
  }
  return out;
}

const boxOf = (curves: Curve2D[]): DrawingBounds => ImportedDrawings.bounds(curves)!;
const on = (read: ImportedDrawing, layer: string): Curve2D[] => read.entities.filter((entity) => entity.layer === layer).map((entity) => entity.curve);
const round = (numbers: number[], digits = 6) => numbers.map((n) => Math.round(n * 10 ** digits) / 10 ** digits + 0);

/** A header variable's values, in the order the file gives them. */
const header = (file: DxfFile, name: string) => DxfOracle.headerVariable(file, name).map((pair) => Number(pair.value));

/** The entries of a table by name, each as the values of the groups asked for. */
function table(file: DxfFile, name: string, codes: number[]): Record<string, (string | undefined)[]> {
  return Object.fromEntries(DxfOracle.tables(file).get(name)!.entries.map((entry) => [DxfOracle.first(entry, 2)!, codes.map((code) => DxfOracle.first(entry, code))]));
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
});

describe("the sample drawing's sheet as a DXF", () => {
  let sheet: Sheet;
  let text: string;
  let read: ImportedDrawing;
  let file: DxfFile;

  beforeAll(async () => {
    sheet = stable((await rendered()).drawing.sheets[0]);
    text = DxfWriter.writeSheet(sheet);
    read = DxfReader.read(text);
    file = DxfOracle.parse(text);
  });

  it("is the same file every time, and after the sheet went through JSON", async () => {
    await expect(lf(text)).toMatchFileSnapshot("./golden/bracket-a3.dxf");
    expect(DxfWriter.writeSheet(JSON.parse(JSON.stringify(sheet)))).toBe(text);
    await expect(lf(DxfWriter.writeSheet(sheet, { text: 'outlines' }))).toMatchFileSnapshot("./golden/bracket-a3-outlines.dxf");
  });

  it("is in millimetres of paper, and its extents are the paper", () => {
    expect(read.unit).toEqual({ name: 'mm', mm: 1 });
    expect(header(file, '$INSUNITS')).toEqual([4]);
    expect(header(file, '$MEASUREMENT')).toEqual([1]);
    expect(header(file, '$EXTMIN')).toEqual([0, 0, 0]);
    expect(header(file, '$EXTMAX')).toEqual([420, 297, 0]);
    expect(header(file, '$LIMMIN')).toEqual([0, 0]);
    expect(header(file, '$LIMMAX')).toEqual([420, 297]);
    expect(header(file, '$LTSCALE')).toEqual([1]);
    // Everything written is on the paper.
    const all = boxOf(read.entities.map((entity) => entity.curve));
    expect(all.min.x).toBeGreaterThanOrEqual(0);
    expect(all.min.y).toBeGreaterThanOrEqual(0);
    expect(all.max.x).toBeLessThanOrEqual(420);
    expect(all.max.y).toBeLessThanOrEqual(297);
    expect(read.warnings).toEqual([]);
    expect(read.skipped).toEqual({});
  });

  it("has one layer per kind of line, each with its colour, line type and lineweight", () => {
    // Colour (62), line type (6), lineweight (370, hundredths of a millimetre).
    expect(table(file, 'LAYER', [62, 6, 370])).toEqual({
      '0': ['7', 'Continuous', '-3'],
      BORDER: ['7', 'Continuous', '50'],
      'TITLE-BLOCK': ['7', 'Continuous', '50'],
      // The first of the views' own centerlines is the hole's axis seen from the side: a chain line.
      CENTERLINES: ['7', 'CENTER', '25'],
      TEXT: ['7', 'Continuous', '25'],
      VISIBLE: ['7', 'Continuous', '50'],
      TANGENT: ['9', 'Continuous', '25'],
      HIDDEN: ['8', 'HIDDEN', '25'],
    });
    expect(read.layers.map((layer) => layer.name).sort()).toEqual(['BORDER', 'CENTERLINES', 'HIDDEN', 'TANGENT', 'TEXT', 'TITLE-BLOCK', 'VISIBLE']);
  });

  it("defines its line types with the sheet's dashes, in millimetres of paper", () => {
    const patterns = Object.fromEntries(DxfOracle.tables(file).get('LTYPE')!.entries.map((entry) => [DxfOracle.first(entry, 2)!, DxfOracle.all(entry, 49).map(Number)]));
    // A hidden line 0.25 wide: dashes of 12 widths, gaps of 3. A chain line: 24, 3, 0.5, 3.
    expect(patterns.HIDDEN).toEqual([3, -0.75]);
    expect(patterns.CENTER).toEqual([6, -0.75, 0.125, -0.75]);
    expect(Object.keys(patterns)).toEqual(['ByBlock', 'ByLayer', 'Continuous', 'CENTER', 'HIDDEN']);
    const lengths = Object.fromEntries(DxfOracle.tables(file).get('LTYPE')!.entries.map((entry) => [DxfOracle.first(entry, 2)!, Number(DxfOracle.first(entry, 40))]));
    expect(lengths.HIDDEN).toBeCloseTo(3.75, 9);
    expect(lengths.CENTER).toBeCloseTo(7.625, 9);
  });

  it("holds every curve of the sheet as the kind it is, on its layer", () => {
    const counted = tally(read);
    expect(counted).toEqual(expectedTally(sheet));
    // The sample has all of these: lines, the hole's circle, the fillet's arcs, the isometric view's ellipses.
    expect(counted['VISIBLE line']).toBeGreaterThan(20);
    expect(counted['VISIBLE circle']).toBeGreaterThanOrEqual(1);
    expect(counted['VISIBLE arc']).toBeGreaterThanOrEqual(1);
    expect(counted['VISIBLE ellipse']).toBeGreaterThanOrEqual(1);
    expect(counted['HIDDEN line']).toBeGreaterThanOrEqual(1);
    expect(counted['BORDER line']).toBe(4);
    expect(counted['TEXT text']).toBe(textsOf(sheet).length);
  });

  it("states an entity's own line type and lineweight only where it is not drawn as its layer is", () => {
    const entities = DxfOracle.section(file, 'ENTITIES').objects;
    const own = entities.filter((entity) => DxfOracle.first(entity, 6) !== undefined || DxfOracle.first(entity, 370) !== undefined);
    // The title block's narrow lines between cells, the projection symbol's three centre lines, and the unbroken
    // strokes of a center mark on a layer of chain lines.
    expect(new Set(own.map((entity) => DxfOracle.first(entity, 8)))).toEqual(new Set(['TITLE-BLOCK', 'CENTERLINES']));
    expect(own.every((entity) => (DxfOracle.first(entity, 370) ?? '25') === '25')).toBe(true);
    expect(own.filter((entity) => DxfOracle.first(entity, 6) === 'CENTER')).toHaveLength(3);
    expect(own.filter((entity) => DxfOracle.first(entity, 6) === undefined).length).toBeGreaterThanOrEqual(6);
    // No colour is stated on any entity: all are by layer.
    expect(entities.some((entity) => DxfOracle.first(entity, 62) !== undefined)).toBe(false);
  });

  it("draws each view at its place and scale: the bracket measures right on the paper", () => {
    const [front, top, side, iso] = sheet.views;
    expect(Sheets.scaleText(front.scale)).toBe('1:1');
    expect(Sheets.scaleText(iso.scale)).toBe('1:2');
    // Each view's box on the paper holds exactly its curves of the file.
    const inside = (view: SheetView) => {
      const box = Sheets.bounds(view)!;
      return read.entities.filter((entity) => ['VISIBLE', 'HIDDEN', 'TANGENT'].includes(entity.layer)).map((entity) => entity.curve).filter((curve) => {
        const b = Curves.bounds(curve);
        return b.min.x >= box.min.x - 1e-6 && b.max.x <= box.max.x + 1e-6 && b.min.y >= box.min.y - 1e-6 && b.max.y <= box.max.y + 1e-6;
      });
    };
    // The front view at 1:1: the foot is 60 long and the wall 30 high, from the origin at (120, 170).
    const frontBox = boxOf(inside(front));
    expect(round([frontBox.min.x, frontBox.min.y, frontBox.max.x, frontBox.max.y])).toEqual([120, 170, 180, 200]);
    // The view under it: 60 long, 40 deep.
    const topBox = boxOf(inside(top));
    expect(round([topBox.max.x - topBox.min.x, topBox.max.y - topBox.min.y])).toEqual([60, 40]);
    // The hole through the foot is still a circle, 12 across, 40 along the foot from the wall's back.
    const holes = inside(top).filter((curve): curve is Extract<Curve2D, { kind: 'circle' }> => curve.kind === 'circle');
    expect(holes.length).toBeGreaterThanOrEqual(1);
    for (const hole of holes) {
      expect(hole.radius).toBeCloseTo(6, 9);
      expect(hole.center.x - topBox.min.x).toBeCloseTo(40, 9);
    }
    // The side view: 40 deep, 30 high.
    const sideBox = boxOf(inside(side));
    expect(round([sideBox.max.x - sideBox.min.x, sideBox.max.y - sideBox.min.y])).toEqual([40, 30]);
    // The isometric view at 1:2: the same circle is an ellipse there, half the size.
    const ellipses = inside(iso).filter((curve): curve is Extract<Curve2D, { kind: 'ellipse' }> => curve.kind === 'ellipse');
    expect(ellipses.length).toBeGreaterThanOrEqual(1);
    for (const ellipse of ellipses.filter((e) => Math.abs(Math.hypot(e.major.x, e.major.y) - 3) < 0.5)) {
      // A circle of radius 6 seen at an angle keeps its radius along the ellipse's major axis: 3 at 1:2.
      expect(Math.hypot(ellipse.major.x, ellipse.major.y)).toBeCloseTo(3, 6);
    }
  });

  it("writes the title block's text as TEXT: its string, its point, its height and its justification", () => {
    const written = textsOf(sheet);
    expect(read.texts).toHaveLength(written.length);
    read.texts.forEach((back, index) => {
      const text = written[index];
      expect(back.lines).toEqual([text.text]);
      expect(back.layer).toBe('TEXT');
      expect(back.at.x).toBeCloseTo(text.at.x, 9);
      expect(back.at.y).toBeCloseTo(text.at.y, 9);
      expect(back.size).toEqual({ capital: text.height });
      expect(back.align).toBe(text.align);
      expect(back.rise).toBe({ baseline: 0, top: 1, middle: 0.5, bottom: NaN }[text.valign]);
      expect(back.angle).toBeCloseTo(text.rotation ?? 0, 12);
      expect(back.font).toEqual({ families: ['Liberation Sans'], bold: false, italic: false });
      expect(back.issue).toBeUndefined();
    });
    expect(written.map((text) => text.text)).toEqual(expect.arrayContaining(['TITLE', 'Bracket', 'SCALE', '1:1', 'DATE', '2026-12-31', 'SHEET', '1 / 1']));
    // Labels are 1.8 high, values 3.5, the title 5: the height of a capital, as the sheet states it.
    expect([...new Set(read.texts.map((back) => ('capital' in back.size ? back.size.capital : 0)))].sort()).toEqual([1.8, 3.5, 5]);
    // The font's style: its file, and its family as AutoCAD writes a TrueType style's.
    expect(table(file, 'STYLE', [3, 1000, 1071])).toEqual({
      Standard: ['txt', undefined, undefined],
      'Liberation Sans': ['LiberationSans-Regular.ttf', 'Liberation Sans', '0'],
    });
  });

  it("puts a text's first point where its baseline starts in the sheet's font", () => {
    const records = DxfOracle.section(file, 'ENTITIES').objects.filter((entity) => entity.type === 'TEXT');
    const written = textsOf(sheet);
    records.forEach((record, index) => {
      const { start } = SheetTexts.baseline(written[index], sheet.style);
      expect(DxfOracle.number(record, 10)).toBeCloseTo(start.x, 8);
      expect(DxfOracle.number(record, 20)).toBeCloseTo(start.y, 8);
      // A label is placed by the top of its capitals: its baseline is their height lower.
      if (written[index].valign === 'top') {
        expect(DxfOracle.first(record, 73)).toBe('3');
        expect(DxfOracle.number(record, 21) - DxfOracle.number(record, 20)).toBeCloseTo(written[index].height, 8);
      } else {
        expect(DxfOracle.first(record, 73)).toBeUndefined();
        expect(DxfOracle.first(record, 11)).toBeUndefined();
      }
    });
  });

  it("writes the letters' outlines instead when asked: closed curves on the TEXT layer, and no TEXT", () => {
    const outlined = DxfWriter.writeSheet(sheet, { text: 'outlines' });
    const back = DxfReader.read(outlined);
    expect(back.texts).toEqual([]);
    const letters = on(back, 'TEXT');
    expect(letters.length).toBeGreaterThan(textsOf(sheet).length);
    // A contour with a curve in it is one spline that ends where it starts; one of straight sides a closed
    // polyline, which the reader hands back side by side.
    expect(new Set(letters.map((curve) => curve.kind))).toEqual(new Set(['bspline', 'line']));
    for (const curve of letters.filter((letter) => letter.kind === 'bspline')) {
      expect(Curves.isClosed(curve, 1e-9)).toBe(true);
      expect(curve.kind === 'bspline' && curve.degree).toBe(2);
    }
    const records = DxfOracle.section(DxfOracle.parse(outlined), 'ENTITIES').objects.filter((entity) => DxfOracle.first(entity, 8) === 'TEXT');
    expect(new Set(records.map((record) => record.type))).toEqual(new Set(['SPLINE', 'LWPOLYLINE']));
    expect(records.filter((record) => record.type === 'LWPOLYLINE').every((record) => DxfOracle.first(record, 70) === '1')).toBe(true);
    // The outlines fill the same boxes the texts do: each text's letters, from its baseline's start.
    const box = boxOf(letters);
    const starts = textsOf(sheet).map((entity) => SheetTexts.baseline(entity, sheet.style).start);
    expect(box.min.x).toBeGreaterThanOrEqual(Math.min(...starts.map((p) => p.x)) - 0.5);
    expect(box.min.y).toBeGreaterThanOrEqual(Math.min(...starts.map((p) => p.y)) - 1.5);
    // Everything else is the same file: the same curves on the other layers.
    const rest = (drawing: ImportedDrawing) => Object.fromEntries(Object.entries(tally(drawing)).filter(([key]) => !key.startsWith('TEXT ')));
    expect(rest(back)).toEqual(rest(read));
    expect(table(DxfOracle.parse(outlined), 'LAYER', [370]).TEXT).toEqual(['0']);
    expect(Object.keys(table(DxfOracle.parse(outlined), 'STYLE', [3]))).toEqual(['Standard']);
  });

  it("shows the page the SVG shows: the same curves at the same places", () => {
    // The SVG's own numbers: every circle it writes is a circle of the DXF, Y flipped about the paper's height.
    const svg = SvgWriter.writeSheet(sheet);
    const circles = [...svg.matchAll(/<circle[^>]* cx="([^"]+)" cy="([^"]+)" r="([^"]+)"/g)].map((m) => m.slice(1, 4).map(Number));
    const written = read.entities.map((entity) => entity.curve).filter((curve): curve is Extract<Curve2D, { kind: 'circle' }> => curve.kind === 'circle');
    expect(circles.length).toBe(written.length);
    for (const [cx, cy, r] of circles) {
      expect(written.some((circle) => Math.abs(circle.center.x - cx) < 1e-6 && Math.abs(circle.center.y - (297 - cy)) < 1e-6 && Math.abs(circle.radius - r) < 1e-6)).toBe(true);
    }
  });
});

describe("a model length on the paper, read back from the DXF", () => {
  const plate = async (unit: 'mm' | 'in', width: number, height: number, scale: [number, number]) => {
    const { drawing } = await rendered(plateFiles(unit, width, height, scale));
    const read = DxfReader.read(DxfWriter.writeSheet(drawing.sheets[0]));
    const visible = on(read, 'VISIBLE');
    const box = boxOf(visible);
    const circles = visible.filter((curve): curve is Extract<Curve2D, { kind: 'circle' }> => curve.kind === 'circle');
    return { box: round([box.min.x, box.min.y, box.max.x, box.max.y]), circles, unit: read.unit };
  };

  it("a plate 40 × 20 mm at 1:2 is 20 × 10 on the paper, its Ø10 hole a circle of radius 2.5", async () => {
    const { box, circles, unit } = await plate('mm', 40, 20, [1, 2]);
    expect(box).toEqual([50, 50, 70, 60]);
    expect(circles.length).toBeGreaterThanOrEqual(1);
    for (const circle of circles) {
      expect(round([circle.center.x, circle.center.y, circle.radius])).toEqual([60, 55, 2.5]);
    }
    expect(unit).toEqual({ name: 'mm', mm: 1 });
  });

  it("the same plate at 2:1 is 80 × 40, its hole a circle of radius 10", async () => {
    const { box, circles } = await plate('mm', 40, 20, [2, 1]);
    expect(box).toEqual([50, 50, 130, 90]);
    expect(circles.length).toBeGreaterThanOrEqual(1);
    for (const circle of circles) {
      expect(round([circle.center.x, circle.center.y, circle.radius])).toEqual([90, 70, 10]);
    }
  });

  it("an inch plate 2 × 1 in at 1:1 is 50.8 × 25.4 mm, and the file is still in millimetres", async () => {
    const { box, circles, unit } = await plate('in', 2, 1, [1, 1]);
    expect(box).toEqual([50, 50, 100.8, 75.4]);
    expect(circles.length).toBeGreaterThanOrEqual(1);
    for (const circle of circles) {
      expect(round([circle.center.x, circle.center.y, circle.radius])).toEqual([75.4, 62.7, 6.35]);
    }
    expect(unit).toEqual({ name: 'mm', mm: 1 });
  });
});
