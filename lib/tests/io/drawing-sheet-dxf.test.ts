import { afterAll, beforeAll, describe, it, expect } from "vitest";
import { Curves, DxfReader, DxfWriter, SheetStyles, SheetTexts, Sheets, VIEW_CLASS_LAYERS, VIEW_CLASS_STYLES } from "../../io/drawing/index.js";
import type { Curve2D, Drawing2D, Sheet, SheetCurve, SheetText, SheetView, TangentEdgeMode, Vec2, ViewScale } from "../../io/drawing/index.js";
import { DxfOracle } from "./drawing/dxf-oracle.js";
import type { DxfFile, DxfObject } from "./drawing/dxf-oracle.js";
import { SiteFonts } from "./drawing/site-fonts.js";

// `DxfWriter.writeSheet` on sheets made by hand, no kernel: every kind of
// curve, the views' kinds of line and tangent edge modes, the sheet's own
// curves and its text in every justification. Read back with the tests'
// `DxfOracle` (group codes, written from the format's definition) and with
// the import's `DxfReader`. The golden files are beside the others;
// regenerate with `npx vitest run lib/tests/io/drawing-sheet-dxf.test.ts -u`
// only when a change to the output is meant.

/** DXF lines end in CRLF; the golden files are kept with plain newlines. */
const lf = (text: string) => text.replace(/\r\n/g, '\n');
const golden = (name: string) => `./drawing/golden/${name}`;

const fonts = new SiteFonts();
beforeAll(() => fonts.use());
afterAll(() => fonts.restore());

const entitiesOf = (file: DxfFile) => DxfOracle.section(file, 'ENTITIES').objects;
const onLayer = (file: DxfFile, layer: string) => entitiesOf(file).filter((entity) => DxfOracle.first(entity, 8) === layer);
const layers = (file: DxfFile) => Object.fromEntries(
  DxfOracle.tables(file).get('LAYER')!.entries.map((entry) => [DxfOracle.first(entry, 2)!, [Number(DxfOracle.first(entry, 62)), DxfOracle.first(entry, 6), Number(DxfOracle.first(entry, 370))]]),
);
const linetypes = (file: DxfFile) => Object.fromEntries(
  DxfOracle.tables(file).get('LTYPE')!.entries.map((entry) => [DxfOracle.first(entry, 2)!, DxfOracle.all(entry, 49).map(Number)]),
);
const point = (entity: DxfObject, code: number): Vec2 => ({ x: DxfOracle.number(entity, code), y: DxfOracle.number(entity, code + 10) });

/** The farthest any of `count` points along the written entity is from the curve it should be. */
function deviation(entity: DxfObject, expected: Curve2D, count = 64): number {
  const along = Curves.sample(expected, 2048);
  return Math.max(...DxfOracle.sample(entity, count).map((p) => Math.min(...along.map((q) => Math.hypot(p.x - q.x, p.y - q.y)))));
}

const CURVES: Curve2D[] = [
  { kind: 'line', a: { x: 20, y: 20 }, b: { x: 60, y: 20 } },
  { kind: 'circle', center: { x: 40, y: 40 }, radius: 5 },
  { kind: 'arc', center: { x: 60, y: 40 }, radius: 5, start: 0, end: Math.PI / 2 },
  { kind: 'ellipse', center: { x: 80, y: 40 }, major: { x: 6, y: 2 }, ratio: 0.5, start: 0, end: 2 * Math.PI },
  { kind: 'bspline', degree: 3, knots: [0, 0, 0, 0, 1, 1, 1, 1], poles: [{ x: 20, y: 60 }, { x: 30, y: 70 }, { x: 40, y: 50 }, { x: 50, y: 60 }] },
  { kind: 'polyline', points: [{ x: 60, y: 60 }, { x: 70, y: 65 }, { x: 80, y: 60 }], closed: false },
];

/** The sheet of the SVG tests' "every kind": a view at 1:2 in phantom mode, six curves on two layers, two texts. */
const everyKind = (): Sheet => ({
  name: 'Every kind',
  size: Sheets.size('A4'),
  style: SheetStyles.preset('iso', Sheets.size('A4')),
  views: [{
    id: 'row-3',
    view: Sheets.frame('front'),
    drawing: {
      unit: 'mm',
      entities: [
        { layer: 'sharp', curve: { kind: 'line', a: { x: 0, y: 0 }, b: { x: 30, y: 0 } }, sources: [{ body: 0, sub: { type: 'edge', index: 4 } }] },
        { layer: 'tangent', curve: { kind: 'line', a: { x: 0, y: 5 }, b: { x: 30, y: 5 } } },
        { layer: 'hidden-sharp', curve: { kind: 'circle', center: { x: 15, y: 10 }, radius: 3 } },
      ],
      bounds: { min: { x: 0, y: 0 }, max: { x: 30, y: 13 } },
      warnings: [],
      layerOrder: [...VIEW_CLASS_LAYERS],
      styles: VIEW_CLASS_STYLES,
    },
    at: { x: 150, y: 100 },
    scale: { paper: 1, model: 2 },
    tangentEdges: 'phantom',
  }],
  entities: [
    ...CURVES.map((curve, index): SheetCurve => ({
      kind: 'curve', layer: index < 3 ? 'marks' : 'notes', width: index % 2 === 0 ? 'wide' : 'narrow', curve,
      ...(index === 1 ? { lineType: 'chain' as const } : {}), ...(index === 5 ? { lineType: 'phantom' as const, source: 'row-9' } : {}),
    })),
    { kind: 'text', layer: 'notes', text: 'Scale 1:2 <A&B> "q"', at: { x: 100, y: 150 }, height: 3.5, align: 'center', valign: 'middle', source: 'row-7' },
    { kind: 'text', layer: 'marks', text: 'Up', at: { x: 30, y: 100 }, height: 5, align: 'left', valign: 'baseline', rotation: Math.PI / 2, font: { family: 'Liberation Serif', weight: 700, italic: true } },
  ],
});

/** A view of one line on each of a model view's six kinds, 40 long, 5 apart. */
function classView(id: string, at: Vec2, scale: ViewScale, tangentEdges?: TangentEdgeMode, unit: Drawing2D['unit'] = 'mm'): SheetView {
  return {
    id,
    view: Sheets.frame('front'),
    drawing: {
      unit,
      entities: VIEW_CLASS_LAYERS.map((layer, index) => ({ layer, curve: { kind: 'line' as const, a: { x: 0, y: index * 5 }, b: { x: 40, y: index * 5 } } })),
      bounds: { min: { x: 0, y: 0 }, max: { x: 40, y: 25 } },
      warnings: [],
      layerOrder: [...VIEW_CLASS_LAYERS],
      styles: VIEW_CLASS_STYLES,
    },
    at,
    scale,
    ...(tangentEdges ? { tangentEdges } : {}),
  };
}

describe("DxfWriter.writeSheet — a sheet as a DXF in millimetres of paper", () => {
  it("writes every kind of curve and text of a sheet, the same file each time", async () => {
    const sheet = everyKind();
    const text = DxfWriter.writeSheet(sheet);
    await expect(lf(text)).toMatchFileSnapshot(golden('sheet-entities.dxf'));
    await expect(lf(DxfWriter.writeSheet(sheet, { text: 'outlines' }))).toMatchFileSnapshot(golden('sheet-entities-outlines.dxf'));
    expect(DxfWriter.writeSheet(JSON.parse(JSON.stringify(sheet)))).toBe(text);
    // Nothing of the day or the machine: no date, no path, and handles that only count up.
    const file = DxfOracle.parse(text);
    // The first handle of the file is the header's `$HANDSEED`: the one after the last given out.
    const [seed, ...handles] = file.pairs.filter((pair) => pair.code === 5 || pair.code === 105).map((pair) => parseInt(pair.value, 16));
    expect(handles).toEqual(handles.map((_, index) => index + 1));
    expect(seed).toBe(handles.length + 1);
  });

  it("states the paper as its extents and limits, in millimetres", () => {
    const file = DxfOracle.parse(DxfWriter.writeSheet(everyKind()));
    const numbers = (name: string) => DxfOracle.headerVariable(file, name).map((pair) => Number(pair.value));
    expect(DxfOracle.headerVariable(file, '$ACADVER')[0].value).toBe('AC1015');
    expect(numbers('$INSUNITS')).toEqual([4]);
    expect(numbers('$MEASUREMENT')).toEqual([1]);
    expect(numbers('$EXTMIN')).toEqual([0, 0, 0]);
    expect(numbers('$EXTMAX')).toEqual([297, 210, 0]);
    expect(numbers('$LIMMIN')).toEqual([0, 0]);
    expect(numbers('$LIMMAX')).toEqual([297, 210]);
    expect(numbers('$LWDISPLAY')).toEqual([1]);
    // A standing sheet is its own paper.
    const standing = DxfOracle.parse(DxfWriter.writeSheet({ size: Sheets.size('A4', 'portrait'), views: [] }));
    expect(DxfOracle.headerVariable(standing, '$EXTMAX').map((pair) => Number(pair.value))).toEqual([210, 297, 0]);
  });

  it("keeps each curve of the sheet its kind, where the sheet has it, Y up", () => {
    const file = DxfOracle.parse(DxfWriter.writeSheet(everyKind()));
    const own = entitiesOf(file).filter((entity) => ['MARKS', 'NOTES'].includes(DxfOracle.first(entity, 8)!));
    expect(own.map((entity) => entity.type)).toEqual(['LINE', 'CIRCLE', 'ARC', 'ELLIPSE', 'SPLINE', 'LWPOLYLINE']);
    own.forEach((entity, index) => {
      expect(deviation(entity, CURVES[index]), entity.type).toBeLessThan(1e-6);
    });
    expect(point(own[1], 10)).toEqual({ x: 40, y: 40 });
    expect(DxfOracle.number(own[1], 40)).toBe(5);
    expect([DxfOracle.number(own[2], 50), DxfOracle.number(own[2], 51)]).toEqual([0, 90]);
  });

  it("draws a view's curves at its scale and place, each still its kind", () => {
    const file = DxfOracle.parse(DxfWriter.writeSheet(everyKind()));
    // At 1:2 from (150, 100): the line 30 long is 15, the circle of radius 3 at (15, 10) one of 1.5 at (157.5, 105).
    const [line] = onLayer(file, 'VISIBLE');
    expect(line.type).toBe('LINE');
    expect([point(line, 10), point(line, 11)]).toEqual([{ x: 150, y: 100 }, { x: 165, y: 100 }]);
    const [circle] = onLayer(file, 'HIDDEN');
    expect(circle.type).toBe('CIRCLE');
    expect(point(circle, 10)).toEqual({ x: 157.5, y: 105 });
    expect(DxfOracle.number(circle, 40)).toBe(1.5);
  });

  it("scales an arc, an ellipse and a spline exactly, an inch model by 25.4 to the inch", () => {
    const curves: Curve2D[] = [
      { kind: 'arc', center: { x: 1, y: 1 }, radius: 0.5, start: Math.PI / 6, end: Math.PI },
      { kind: 'ellipse', center: { x: 2, y: 1 }, major: { x: 0.3, y: 0.4 }, ratio: 0.4, start: 0.5, end: 4 },
      { kind: 'bspline', degree: 2, knots: [0, 0, 0, 1, 1, 1], poles: [{ x: 0, y: 0 }, { x: 1, y: 2 }, { x: 2, y: 0 }], weights: [1, 0.5, 1] },
      { kind: 'bspline', degree: 5, knots: [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1], poles: [{ x: 0, y: 0 }, { x: 0.4, y: 1 }, { x: 0.8, y: -1 }, { x: 1.2, y: 1 }, { x: 1.6, y: -1 }, { x: 2, y: 0 }] },
    ];
    const view: SheetView = {
      id: 'v', view: Sheets.frame('top'), at: { x: 30, y: 40 }, scale: { paper: 2, model: 1 },
      drawing: { unit: 'in', entities: curves.map((curve) => ({ layer: 'visible', curve })), bounds: null, warnings: [] },
    };
    expect(Sheets.factor(view)).toBe(50.8);
    const file = DxfOracle.parse(DxfWriter.writeSheet({ size: Sheets.size('A1'), views: [view] }));
    const written = onLayer(file, 'VISIBLE');
    expect(written.map((entity) => entity.type)).toEqual(['ARC', 'ELLIPSE', 'SPLINE', 'SPLINE']);
    written.forEach((entity, index) => {
      expect(deviation(entity, Sheets.curve(view, curves[index])), `${index}`).toBeLessThan(index === 3 ? 1e-3 : 1e-6);
    });
    // The arc keeps its angles and takes the factor on its radius.
    expect(DxfOracle.number(written[0], 40)).toBeCloseTo(25.4, 9);
    expect([DxfOracle.number(written[0], 50), DxfOracle.number(written[0], 51)]).toEqual([30, 180]);
    // The ellipse keeps its ratio and its parameters.
    expect([DxfOracle.number(written[1], 40), DxfOracle.number(written[1], 41), DxfOracle.number(written[1], 42)]).toEqual([0.4, 0.5, 4]);
    // A rational spline keeps its weights; one above a cubic is written as a cubic, as in a plane export.
    expect(DxfOracle.all(written[2], 41).map(Number)).toEqual([1, 0.5, 1]);
    expect(DxfOracle.number(written[3], 71)).toBe(3);
    // The file is millimetres whatever the model counts in.
    expect(DxfOracle.headerVariable(file, '$INSUNITS')[0].value).toBe('4');
  });

  it("puts every view's lines on one layer per kind, wide or narrow, with the style's widths as lineweights", () => {
    const sheet: Sheet = { size: Sheets.size('A3'), views: [classView('a', { x: 50, y: 50 }, { paper: 1, model: 1 }), classView('b', { x: 150, y: 50 }, { paper: 1, model: 5 })] };
    const file = DxfOracle.parse(DxfWriter.writeSheet(sheet));
    expect(layers(file)).toEqual({
      '0': [7, 'Continuous', -3],
      VISIBLE: [7, 'Continuous', 50],
      TANGENT: [9, 'Continuous', 25],
      HIDDEN: [8, 'HIDDEN', 25],
      'HIDDEN-TANGENT': [8, 'HIDDEN', 25],
    });
    // Both views' sharp and outline lines are on VISIBLE, and so on: six kinds, four layers, two views.
    expect(Object.fromEntries(['VISIBLE', 'TANGENT', 'HIDDEN', 'HIDDEN-TANGENT'].map((name) => [name, onLayer(file, name).length]))).toEqual({ VISIBLE: 4, TANGENT: 2, HIDDEN: 4, 'HIDDEN-TANGENT': 2 });
    // Every entity is by layer: no colour, no line type, no lineweight of its own.
    expect(entitiesOf(file).some((entity) => [6, 62, 370].some((code) => DxfOracle.first(entity, code) !== undefined))).toBe(false);
    // Dashes are millimetres of paper, the same at 1:1 and at 1:5: one line type, the style's lengths.
    expect(linetypes(file).HIDDEN).toEqual([3, -0.75]);
    expect(DxfOracle.headerVariable(file, '$LTSCALE')[0].value).toBe('1.0');
    // A large sheet's wider lines are its layers' lineweights.
    expect(layers(DxfOracle.parse(DxfWriter.writeSheet({ ...sheet, size: Sheets.size('A0') })))).toMatchObject({ VISIBLE: [7, 'Continuous', 70], HIDDEN: [8, 'HIDDEN', 35] });
    expect(linetypes(DxfOracle.parse(DxfWriter.writeSheet({ ...sheet, size: Sheets.size('A0') }))).HIDDEN.map((n) => Math.round(n * 1e6) / 1e6)).toEqual([4.2, -1.05]);
    // The American style: 0.6 and 0.3.
    expect(layers(DxfOracle.parse(DxfWriter.writeSheet(sheet, { style: SheetStyles.preset('asme') })))).toMatchObject({ VISIBLE: [7, 'Continuous', 60], TANGENT: [9, 'Continuous', 30] });
    // A stroke width in place of the style's: 0.35 and half of it, as the nearest lineweights there are.
    expect(layers(DxfOracle.parse(DxfWriter.writeSheet(sheet, { strokeWidth: 0.35 })))).toMatchObject({ VISIBLE: [7, 'Continuous', 35], TANGENT: [9, 'Continuous', 18] });
    expect(() => DxfWriter.writeSheet(sheet, { strokeWidth: 0 })).toThrow(/stroke width/);
  });

  it("draws the smooth joins as each view says: solid, phantom, or not at all", () => {
    const one = (mode?: TangentEdgeMode) => DxfOracle.parse(DxfWriter.writeSheet({ size: Sheets.size('A3'), views: [classView('a', { x: 50, y: 50 }, { paper: 1, model: 1 }, mode)] }));
    expect(layers(one()).TANGENT).toEqual([9, 'Continuous', 25]);
    expect(layers(one('solid')).TANGENT).toEqual([9, 'Continuous', 25]);
    // Phantom: the layer's own line type, a long dash and two short ones in widths of the narrow line.
    const phantom = one('phantom');
    expect(layers(phantom).TANGENT).toEqual([9, 'PHANTOM', 25]);
    expect(linetypes(phantom).PHANTOM).toEqual([6, -0.75, 1.5, -0.75, 1.5, -0.75]);
    expect(layers(phantom)['HIDDEN-TANGENT']).toEqual([8, 'HIDDEN', 25]);
    // Hidden: neither the joins the viewer sees nor those behind the model are written, nor their layers.
    const hidden = one('hidden');
    expect(Object.keys(layers(hidden))).toEqual(['0', 'VISIBLE', 'HIDDEN']);
    expect(entitiesOf(hidden)).toHaveLength(4);
    expect(linetypes(hidden).PHANTOM).toBeUndefined();

    // Views that differ share the layer: it is drawn as the first, and the other's joins say their own line type.
    const mixed = DxfOracle.parse(DxfWriter.writeSheet({
      size: Sheets.size('A3'),
      views: [
        classView('a', { x: 50, y: 50 }, { paper: 1, model: 1 }, 'solid'),
        classView('b', { x: 150, y: 50 }, { paper: 1, model: 1 }, 'phantom'),
        classView('c', { x: 250, y: 50 }, { paper: 1, model: 1 }, 'hidden'),
      ],
    }));
    expect(layers(mixed).TANGENT).toEqual([9, 'Continuous', 25]);
    const joins = onLayer(mixed, 'TANGENT');
    expect(joins.map((entity) => [point(entity, 10).x, DxfOracle.first(entity, 6), DxfOracle.first(entity, 370)])).toEqual([[50, undefined, undefined], [150, 'PHANTOM', undefined]]);
    expect(onLayer(mixed, 'VISIBLE')).toHaveLength(6);
  });

  it("gives each layer of the sheet's own curves the look of its first, and says so on a curve drawn otherwise", () => {
    const file = DxfOracle.parse(DxfWriter.writeSheet(everyKind()));
    // `marks` begins with a wide unbroken line, `notes` with a narrow ellipse.
    expect(layers(file)).toMatchObject({ MARKS: [7, 'Continuous', 50], NOTES: [7, 'Continuous', 25] });
    const own = [...onLayer(file, 'MARKS'), ...onLayer(file, 'NOTES')].map((entity) => [entity.type, DxfOracle.first(entity, 6), DxfOracle.first(entity, 370)]);
    expect(own).toEqual([
      ['LINE', undefined, undefined],
      ['CIRCLE', 'CENTER', '25'],
      ['ARC', undefined, undefined],
      ['ELLIPSE', undefined, undefined],
      ['SPLINE', undefined, '50'],
      ['LWPOLYLINE', 'PHANTOM', undefined],
    ]);
    expect(linetypes(file)).toMatchObject({ CENTER: [6, -0.75, 0.125, -0.75], PHANTOM: [6, -0.75, 1.5, -0.75, 1.5, -0.75] });
    // A wide broken line has longer dashes: a line type of its own.
    const wide: Sheet = { size: Sheets.size('A4'), views: [], entities: [{ kind: 'curve', layer: 'cut here: a/b', width: 'wide', lineType: 'dashed', curve: CURVES[0] }] };
    const wideFile = DxfOracle.parse(DxfWriter.writeSheet(wide));
    expect(linetypes(wideFile).DASHED_WIDE).toEqual([6, -1.5]);
    // A layer's name is in capitals, without what DXF refuses in one.
    expect(layers(wideFile)).toEqual({ '0': [7, 'Continuous', -3], 'CUT HERE_ A_B': [7, 'DASHED_WIDE', 50] });
  });

  it("writes a text as TEXT: a capital's height, the sheet's point and justification, its rotation in degrees", () => {
    const sheet = everyKind();
    const file = DxfOracle.parse(DxfWriter.writeSheet(sheet));
    const [scale, up] = onLayer(file, 'TEXT');
    const [scaleText, upText] = sheet.entities!.filter((entity): entity is SheetText => entity.kind === 'text');
    expect(layers(file).TEXT).toEqual([7, 'Continuous', 25]);

    // Centred on the middle of its capitals: justified 1 / 2 by its second point; its first is the baseline's start.
    expect(scale.type).toBe('TEXT');
    expect(DxfOracle.first(scale, 1)).toBe('Scale 1:2 <A&B> "q"');
    expect(DxfOracle.number(scale, 40)).toBe(3.5);
    expect([DxfOracle.first(scale, 72), DxfOracle.first(scale, 73)]).toEqual(['1', '2']);
    expect(point(scale, 11)).toEqual({ x: 100, y: 150 });
    const width = SheetTexts.measure(scaleText, sheet.style).width;
    expect(point(scale, 10).x).toBeCloseTo(100 - width / 2, 8);
    expect(point(scale, 10).y).toBeCloseTo(150 - 3.5 / 2, 8);
    expect(DxfOracle.first(scale, 50)).toBeUndefined();
    expect(DxfOracle.first(scale, 7)).toBe('Liberation Sans');

    // Left on its baseline: placed by its first point alone, turned a quarter.
    expect(DxfOracle.first(up, 1)).toBe('Up');
    expect(point(up, 10)).toEqual({ x: 30, y: 100 });
    expect(DxfOracle.number(up, 50)).toBe(90);
    expect([DxfOracle.first(up, 72), DxfOracle.first(up, 73), DxfOracle.first(up, 11)]).toEqual([undefined, undefined, undefined]);
    expect(DxfOracle.first(up, 7)).toBe('Liberation Serif Bold Italic');
    expect(upText.font).toEqual({ family: 'Liberation Serif', weight: 700, italic: true });

    // One style per font: its TrueType file, and its family with the weight and slant in ACAD's extended data.
    const styles = Object.fromEntries(DxfOracle.tables(file).get('STYLE')!.entries.map((entry) => [DxfOracle.first(entry, 2)!, [DxfOracle.first(entry, 3), DxfOracle.first(entry, 1000), DxfOracle.first(entry, 1071)]]));
    expect(styles).toEqual({
      Standard: ['txt', undefined, undefined],
      'Liberation Sans': ['LiberationSans-Regular.ttf', 'Liberation Sans', '0'],
      'Liberation Serif Bold Italic': ['LiberationSerif-BoldItalic.ttf', 'Liberation Serif', String(0x2000000 + 0x1000000)],
    });

    // The import's reader takes them back as the texts they were.
    const read = DxfReader.read(DxfWriter.writeSheet(sheet));
    expect(read.texts.map((text) => [text.lines, text.at, text.size, text.align, text.rise, text.font, text.issue])).toEqual([
      [['Scale 1:2 <A&B> "q"'], { x: 100, y: 150 }, { capital: 3.5 }, 'center', 0.5, { families: ['Liberation Sans'], bold: false, italic: false }, undefined],
      [['Up'], { x: 30, y: 100 }, { capital: 5 }, 'left', 0, { families: ['Liberation Serif'], bold: true, italic: true }, undefined],
    ]);
    expect(read.texts[1].angle).toBeCloseTo(Math.PI / 2, 12);
  });

  it("justifies a text every way a sheet aligns one", () => {
    const aligns = ['left', 'center', 'right'] as const;
    const valigns = ['baseline', 'bottom', 'middle', 'top'] as const;
    const texts: SheetText[] = aligns.flatMap((align, i) => valigns.map((valign, j): SheetText => ({
      kind: 'text', layer: 'notes', text: 'Hg', at: { x: 40 + 40 * i, y: 40 + 20 * j }, height: 4, align, valign, rotation: Math.PI / 6,
    })));
    const sheet: Sheet = { size: Sheets.size('A4'), views: [], entities: texts };
    const written = onLayer(DxfOracle.parse(DxfWriter.writeSheet(sheet)), 'TEXT');
    expect(written).toHaveLength(12);
    written.forEach((entity, index) => {
      const text = texts[index];
      const horizontal = aligns.indexOf(text.align);
      const vertical = valigns.indexOf(text.valign);
      expect(Number(DxfOracle.first(entity, 72) ?? 0)).toBe(horizontal);
      expect(Number(DxfOracle.first(entity, 73) ?? 0)).toBe(vertical);
      expect(DxfOracle.number(entity, 50)).toBeCloseTo(30, 9);
      const { start } = SheetTexts.baseline(text);
      expect(point(entity, 10).x).toBeCloseTo(start.x, 8);
      expect(point(entity, 10).y).toBeCloseTo(start.y, 8);
      if (horizontal === 0 && vertical === 0) {
        expect(DxfOracle.first(entity, 11)).toBeUndefined();
        expect(point(entity, 10)).toEqual(text.at);
      } else {
        expect(point(entity, 11)).toEqual(text.at);
      }
    });
  });

  it("writes what a text holds beyond ASCII, and its percent signs and carets, as the format spells them", () => {
    const text = (written: string): Sheet => ({
      size: Sheets.size('A4'), views: [],
      entities: [{ kind: 'text', layer: 'notes', text: written, at: { x: 50, y: 50 }, height: 3.5, align: 'left', valign: 'baseline' }],
    });
    const value = (written: string) => DxfOracle.first(onLayer(DxfOracle.parse(DxfWriter.writeSheet(text(written))), 'TEXT')[0], 1);
    expect(value('Ø12 ±0.1 — 45°')).toBe('\\U+00D812 \\U+00B10.1 \\U+2014 45\\U+00B0');
    expect(value('Stahl S235 …')).toBe('Stahl S235 \\U+2026');
    expect(value('50% of 100%')).toBe('50% of 100%');
    expect(value('100%%d')).toBe('100%%%%%%d');
    expect(value('mm^2')).toBe('mm^ 2');
    // The file itself is ASCII throughout.
    expect(/^[\x00-\x7f]*$/.test(DxfWriter.writeSheet(text('Ø12 — 日本')))).toBe(true);
    // The reader takes the characters back.
    const read = (written: string) => DxfReader.read(DxfWriter.writeSheet(text(written))).texts[0].lines[0];
    expect(read('Ø12 ±0.1 — 45°')).toBe('Ø12 ±0.1 — 45°');
    expect(read('100%%d')).toBe('100%%d');
    // A text of spaces draws nothing and is not written.
    expect(entitiesOf(DxfOracle.parse(DxfWriter.writeSheet(text('   '))))).toHaveLength(0);
  });

  it("writes a text's outlines when asked: each contour one closed curve, where the letters are", () => {
    const sheet = everyKind();
    const file = DxfOracle.parse(DxfWriter.writeSheet(sheet, { text: 'outlines' }));
    const letters = onLayer(file, 'TEXT');
    expect(letters.some((entity) => entity.type === 'TEXT')).toBe(false);
    expect(new Set(letters.map((entity) => entity.type))).toEqual(new Set(['SPLINE', 'LWPOLYLINE']));
    // The outline is the letter's edge: the thinnest line, on the layer.
    expect(layers(file).TEXT).toEqual([7, 'Continuous', 0]);
    expect(letters.some((entity) => DxfOracle.first(entity, 370) !== undefined)).toBe(false);
    // No font is named: the file needs none.
    expect(DxfOracle.tables(file).get('STYLE')!.entries.map((entry) => DxfOracle.first(entry, 2))).toEqual(['Standard']);

    // As many curves as the font's outlines have contours, each closed.
    const texts = sheet.entities!.filter((entity): entity is SheetText => entity.kind === 'text');
    const contours = texts.flatMap((text) => SheetTexts.outline(text, sheet.style)).filter((command) => command.op === 'M').length;
    expect(letters).toHaveLength(contours);
    for (const entity of letters) {
      if (entity.type === 'LWPOLYLINE') {
        expect(DxfOracle.first(entity, 70)).toBe('1');
        continue;
      }
      // A spline of the font's quadratic pieces: degree 2, each joint a double knot, ending where it starts.
      expect(DxfOracle.number(entity, 71)).toBe(2);
      const xs = DxfOracle.all(entity, 10).map(Number);
      const ys = DxfOracle.all(entity, 20).map(Number);
      expect([xs[0], ys[0]]).toEqual([xs[xs.length - 1], ys[ys.length - 1]]);
      const knots = DxfOracle.all(entity, 40).map(Number);
      expect(knots.length).toBe(xs.length + 3);
    }
    // Every point of every outline is one the font's outline passes through or is pulled towards.
    const hull = (text: SheetText) => SheetTexts.outline(text, sheet.style).flatMap((command) => (command.op === 'Z' ? [] : command.op === 'Q' ? [command.control, command.to] : command.op === 'C' ? [command.control1, command.control2, command.to] : [command.to]));
    const all = texts.flatMap(hull);
    const box = { minX: Math.min(...all.map((p) => p.x)), maxX: Math.max(...all.map((p) => p.x)), minY: Math.min(...all.map((p) => p.y)), maxY: Math.max(...all.map((p) => p.y)) };
    for (const entity of letters) {
      for (const p of DxfOracle.sample(entity, 16)) {
        expect(p.x).toBeGreaterThanOrEqual(box.minX - 1e-6);
        expect(p.x).toBeLessThanOrEqual(box.maxX + 1e-6);
        expect(p.y).toBeGreaterThanOrEqual(box.minY - 1e-6);
        expect(p.y).toBeLessThanOrEqual(box.maxY + 1e-6);
      }
    }
    // An "o" is two contours, and each passes through the font's own points on the curve.
    const o: SheetText = { kind: 'text', layer: 'notes', text: 'o', at: { x: 50, y: 50 }, height: 10, align: 'left', valign: 'baseline' };
    const rings = onLayer(DxfOracle.parse(DxfWriter.writeSheet({ size: Sheets.size('A4'), views: [], entities: [o] }, { text: 'outlines' })), 'TEXT');
    expect(rings.map((entity) => entity.type)).toEqual(['SPLINE', 'SPLINE']);
    const onCurve = SheetTexts.outline(o).flatMap((command) => (command.op === 'Z' ? [] : [command.to]));
    const sampled = rings.flatMap((ring) => DxfOracle.sample(ring, 4096));
    for (const p of onCurve) {
      expect(Math.min(...sampled.map((q) => Math.hypot(p.x - q.x, p.y - q.y)))).toBeLessThan(5e-3);
    }
    expect(() => DxfWriter.writeSheet(sheet, { text: 'paths' as never })).toThrow(/"text" or as "outlines"/);
  });

  it("writes an empty sheet and an empty view, and refuses what no page can be made of", () => {
    const empty = DxfOracle.parse(DxfWriter.writeSheet({ size: Sheets.size('A4'), views: [] }));
    expect(entitiesOf(empty)).toHaveLength(0);
    expect(Object.keys(layers(empty))).toEqual(['0']);
    const blank: SheetView = { id: 'v', view: Sheets.frame('top'), at: { x: 10, y: 10 }, scale: { paper: 1, model: 1 }, drawing: { unit: 'mm', entities: [], bounds: null, warnings: [] } };
    expect(entitiesOf(DxfOracle.parse(DxfWriter.writeSheet({ size: Sheets.size('A4'), views: [blank] })))).toHaveLength(0);
    expect(() => DxfWriter.writeSheet({ size: { width: 0, height: 210 }, views: [] })).toThrow(/size/);
    expect(() => DxfWriter.writeSheet({ size: Sheets.size('A4'), views: [{ ...blank, scale: { paper: 0, model: 1 } }] })).toThrow(/scale/);
    const broken: Curve2D = { kind: 'bspline', degree: 3, knots: [0, 0, 1, 1], poles: [{ x: 0, y: 0 }, { x: 1, y: 1 }] };
    expect(() => DxfWriter.writeSheet({ size: Sheets.size('A4'), views: [{ ...blank, drawing: { ...blank.drawing, entities: [{ layer: 'visible', curve: broken }] } }] })).toThrow(/Cannot write B-spline to DXF/);
  });
});
