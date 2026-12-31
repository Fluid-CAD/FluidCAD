import { afterAll, beforeAll, describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { setupOC, render } from "../setup.js";
import { BORDER_SOURCE, DrawingExport, SheetFrames, SheetStyles, SheetTexts, Sheets, SvgWriter, TITLE_BLOCK_SOURCE, VIEW_CLASS_LAYERS, VIEW_CLASS_STYLES } from "../../io/drawing/index.js";
import type {
  Curve2D, Drawing2D, DrawingBounds, DrawingView, Sheet, SheetCurve, SheetEntity, SheetFormat, SheetText, SheetView, TangentEdgeMode,
  TitleBlockFields, Vec2, ViewScale,
} from "../../io/drawing/index.js";
import { drawnSolids } from "./helpers.js";
import { runFluid } from "../helpers/run-fluid.js";
import { SvgOracle } from "./drawing/svg-oracle.js";
import type { SvgElement } from "./drawing/svg-oracle.js";
import { SiteFonts } from "./drawing/site-fonts.js";

// What a sheet holds beside its views: text measured by the font, the two
// widths of line and their dashes, the border and the title block. The
// letters are the site's Liberation fonts throughout, whatever the machine
// has, so every number here is the font's own. Golden pages are beside the
// others; regenerate with `npx vitest run lib/tests/io/drawing-sheet-frame.test.ts -u`
// only when a change to the output is meant.

const golden = (name: string) => `./drawing/golden/${name}`;

/** Liberation Sans Regular, in font units: 2048 to the em. */
const SANS = { em: 2048, capital: 1409, ascent: 1854, descent: 434, H: 1479, A: 1366, V: 1366, AV: 1214 + 1366, space: 569 };

const fonts = new SiteFonts();
beforeAll(() => fonts.use());
afterAll(() => fonts.restore());

const text = (written: string, more: Partial<SheetText> = {}): SheetText => ({
  kind: 'text', layer: 'notes', text: written, at: { x: 100, y: 50 }, height: 3.5, align: 'left', valign: 'baseline', ...more,
});

function boundsOf(points: Vec2[]): DrawingBounds {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } };
}

/** The points an outline passes through or is pulled towards: its hull holds the letters. */
function outlinePoints(entity: SheetText): Vec2[] {
  return SheetTexts.outline(entity).flatMap((command) => {
    switch (command.op) {
      case 'Z':
        return [];
      case 'Q':
        return [command.control, command.to];
      case 'C':
        return [command.control1, command.control2, command.to];
      default:
        return [command.to];
    }
  });
}

const lineOf = (entity: SheetEntity) => {
  expect(entity.kind).toBe('curve');
  const { curve } = entity as SheetCurve;
  expect(curve.kind).toBe('line');
  return curve as Extract<Curve2D, { kind: 'line' }>;
};

/** The elements of a written page that are sheet entities, by their place in `sheet.entities`. */
function sheetElements(svg: string): Map<number, SvgElement> {
  return new Map(SvgOracle.parse(svg).all
    .filter((element) => element.attributes['data-sheet-entity'] !== undefined)
    .map((element) => [Number(element.attributes['data-sheet-entity']), element]));
}

describe("SheetTexts — text measured by its font", () => {
  it("sets the default text in the bundled Liberation Sans, sized by its capitals", () => {
    const extent = SheetTexts.measure({ text: 'H', height: 3.5 });
    const unit = 3.5 / SANS.capital;
    expect(extent.family).toBe('Liberation Sans');
    expect(extent.em).toBeCloseTo(SANS.em * unit, 10);
    expect(extent.width).toBeCloseTo(SANS.H * unit, 10);
    expect(extent.ascent).toBeCloseTo(SANS.ascent * unit, 10);
    expect(extent.descent).toBeCloseTo(SANS.descent * unit, 10);
    // The numbers above are the file's own, read by fontkit with nothing of ours between.
    const font = SiteFonts.open('LiberationSans-Regular.ttf');
    expect([font.unitsPerEm, font.capHeight, font.ascent, -font.descent]).toEqual([SANS.em, SANS.capital, SANS.ascent, SANS.descent]);
    expect(font.glyphForCodePoint(72).advanceWidth).toBe(SANS.H);
    expect(SheetTexts.notice()).toBeNull();
  });

  it("adds the letters' advances, with the font's kerning, in proportion to the height", () => {
    const unit = 3.5 / SANS.capital;
    expect(SheetTexts.measure({ text: 'HH', height: 3.5 }).width).toBeCloseTo(2 * SANS.H * unit, 10);
    expect(SheetTexts.measure({ text: 'H H', height: 3.5 }).width).toBeCloseTo((2 * SANS.H + SANS.space) * unit, 10);
    // A and V are drawn closer than their two advances.
    expect(SANS.AV).toBeLessThan(SANS.A + SANS.V);
    expect(SheetTexts.measure({ text: 'AV', height: 3.5 }).width).toBeCloseTo(SANS.AV * unit, 10);
    expect(SheetTexts.measure({ text: 'AV', height: 7 }).width).toBeCloseTo(2 * SANS.AV * unit, 10);
    expect(SheetTexts.measure({ text: '', height: 3.5 }).width).toBe(0);
  });

  it("takes the weight, the slant and the family a text asks for", () => {
    const regular = SheetTexts.measure({ text: 'iiii', height: 3.5 });
    const bold = SheetTexts.measure({ text: 'iiii', height: 3.5, font: { weight: 700 } });
    expect(bold.family).toBe('Liberation Sans');
    expect(bold.width).toBeGreaterThan(regular.width * 1.1);
    expect(SheetTexts.face({ weight: 700 }).postscriptName).toBe('LiberationSans-Bold');
    expect(SheetTexts.face({ italic: true }).postscriptName).toBe('LiberationSans-Italic');
    const mono = SheetTexts.measure({ text: 'iW', height: 3.5, font: { family: 'Liberation Mono' } });
    expect(mono.family).toBe('Liberation Mono');
    expect(mono.width).toBeCloseTo(2 * SheetTexts.measure({ text: 'i', height: 3.5, font: { family: 'Liberation Mono' } }).width, 10);
    // The style's family when the text names none.
    expect(SheetTexts.measure({ text: 'H', height: 3.5 }, { text: { font: 'Liberation Serif', height: 3.5 } }).family).toBe('Liberation Serif');
  });

  it("stands a font of the same letter widths in for one that is not there, and says when it has none", async () => {
    // Arial is not among the site's fonts; Liberation Sans is made to its widths.
    expect(SheetTexts.measure({ text: 'H', height: 3.5, font: { family: 'Arial' } }).family).toBe('Liberation Sans');
    expect(SheetTexts.notice({ family: 'Arial' })).toBeNull();
    await fonts.use(['LiberationSerif-Regular.ttf']);
    try {
      expect(SheetTexts.measure({ text: 'H', height: 3.5 }).family).toBe('Liberation Serif');
      expect(SheetTexts.notice()).toMatch(/no font "Liberation Sans" here.*"Liberation Serif"/);
    } finally {
      await fonts.use();
    }
  });

  it("places a text by its alignment: which end of the line, and which height of it", () => {
    const unit = 3.5 / SANS.capital;
    const width = SANS.H * unit;
    for (const [align, left] of [['left', 100], ['center', 100 - width / 2], ['right', 100 - width]] as const) {
      for (const [valign, base] of [['baseline', 50], ['top', 50 - 3.5], ['middle', 50 - 1.75], ['bottom', 50 + SANS.descent * unit]] as const) {
        const placed = text('H', { align, valign });
        const { start, along, up } = SheetTexts.baseline(placed);
        expect(start.x).toBeCloseTo(left, 10);
        expect(start.y).toBeCloseTo(base, 10);
        expect([along, up]).toEqual([{ x: 1, y: 0 }, { x: -0, y: 1 }]);
        const [a, b, c, d] = SheetTexts.box(placed);
        expect([a.x, a.y, b.x, b.y]).toEqual([start.x, start.y, start.x + width, start.y]);
        expect([c.x, c.y, d.x, d.y]).toEqual([start.x + width, start.y + 3.5, start.x, start.y + 3.5]);
        // The H itself: its stems stand inside its advance, from the baseline to the capitals' top.
        const drawn = boundsOf(outlinePoints(placed));
        expect(drawn.min.x).toBeCloseTo(left + 168 * unit, 10);
        expect(drawn.max.x).toBeCloseTo(left + 1312 * unit, 10);
        expect(drawn.min.y).toBeCloseTo(base, 10);
        expect(drawn.max.y).toBeCloseTo(base + 3.5, 10);
      }
    }
  });

  it("turns a text about the point it is placed by, counter-clockwise", () => {
    const unit = 3.5 / SANS.capital;
    const width = SANS.H * unit;
    // A quarter turn: the line runs up the paper, its capitals reach to the left.
    const up = text('H', { rotation: Math.PI / 2 });
    const [a, b, c, d] = SheetTexts.box(up);
    for (const [corner, x, y] of [[a, 100, 50], [b, 100, 50 + width], [c, 100 - 3.5, 50 + width], [d, 100 - 3.5, 50]] as const) {
      expect(corner.x).toBeCloseTo(x, 10);
      expect(corner.y).toBeCloseTo(y, 10);
    }
    const drawn = boundsOf(outlinePoints(up));
    expect(drawn.min.x).toBeCloseTo(100 - 3.5, 10);
    expect(drawn.max.x).toBeCloseTo(100, 10);
    expect(drawn.min.y).toBeCloseTo(50 + 168 * unit, 10);
    expect(drawn.max.y).toBeCloseTo(50 + 1312 * unit, 10);
    // Centred and turned 30°: the anchor is the middle of the box, whatever the angle.
    const tilted = text('SCALE 1:2', { align: 'center', valign: 'middle', rotation: Math.PI / 6 });
    const corners = SheetTexts.box(tilted);
    expect(corners.reduce((sum, p) => sum + p.x, 0) / 4).toBeCloseTo(100, 10);
    expect(corners.reduce((sum, p) => sum + p.y, 0) / 4).toBeCloseTo(50, 10);
    expect(Math.atan2(corners[1].y - corners[0].y, corners[1].x - corners[0].x)).toBeCloseTo(Math.PI / 6, 12);
    expect(Math.hypot(corners[1].x - corners[0].x, corners[1].y - corners[0].y)).toBeCloseTo(SheetTexts.measure(tilted).width, 10);
  });

  it("outlines each letter as closed contours, and nothing for a space", () => {
    const commands = SheetTexts.outline(text('o o'));
    // An o is two contours: its outside and its counter.
    expect(commands.filter((c) => c.op === 'M')).toHaveLength(4);
    expect(commands.filter((c) => c.op === 'Z')).toHaveLength(4);
    expect(commands[0].op).toBe('M');
    expect(commands[commands.length - 1].op).toBe('Z');
    expect(SheetTexts.outline(text('   '))).toEqual([]);
  });

  it("fits a text to a width: as it is, then lower, then cut short with an ellipsis", () => {
    const full = SheetTexts.measure({ text: 'BRACKET', height: 5 }).width;
    expect(SheetTexts.fit('BRACKET', 5, full + 0.01, { minHeight: 1.8 })).toEqual({ text: 'BRACKET', height: 5, width: full, shrunk: false, truncated: false });
    // Half the room: half the height, the same letters.
    const lowered = SheetTexts.fit('BRACKET', 5, full / 2, { minHeight: 1.8 });
    expect(lowered.text).toBe('BRACKET');
    expect([lowered.shrunk, lowered.truncated]).toEqual([true, false]);
    expect(lowered.height).toBeCloseTo(2.5, 6);
    expect(lowered.width).toBeLessThanOrEqual(full / 2);
    expect(lowered.width).toBeCloseTo(full / 2, 6);
    // A fifth of the room: 1 mm letters would do it, but 1.8 is the lowest; letters go instead.
    const cut = SheetTexts.fit('BRACKET', 5, full / 5, { minHeight: 1.8 });
    expect(cut.height).toBe(1.8);
    expect([cut.shrunk, cut.truncated]).toEqual([true, true]);
    expect(cut.text).toMatch(/^BRA?C?\u2026$/);
    expect(cut.width).toBeLessThanOrEqual(full / 5);
    expect(cut.width).toBeCloseTo(SheetTexts.measure({ text: cut.text, height: 1.8 }).width, 12);
    // One letter more would not have fitted.
    const longer = 'BRACKET'.slice(0, cut.text.length) + '\u2026';
    expect(SheetTexts.measure({ text: longer, height: 1.8 }).width).toBeGreaterThan(full / 5);
    // No room even for the ellipsis: nothing.
    expect(SheetTexts.fit('BRACKET', 5, 0.1, { minHeight: 1.8 })).toMatchObject({ text: '', width: 0, truncated: true });
  });

  it("refuses a text no page can show", () => {
    const sheet = (entity: SheetText): Sheet => ({ size: Sheets.size('A4'), views: [], entities: [entity] });
    expect(() => Sheets.check(sheet(text('a', { height: 0 })))).toThrow(/height/);
    expect(() => Sheets.check(sheet(text('a', { at: { x: NaN, y: 0 } })))).toThrow(/position/);
    expect(() => Sheets.check(sheet(text('a', { rotation: Infinity })))).toThrow(/rotation/);
    expect(() => Sheets.check(sheet(text('a\nb')))).toThrow(/one line/);
    expect(() => Sheets.check(sheet(text('a')))).not.toThrow();
  });
});

describe("Sheets.size — the ISO and the American sheets", () => {
  const SIZES: Record<SheetFormat, [number, number]> = {
    A0: [1189, 841], A1: [841, 594], A2: [594, 420], A3: [420, 297], A4: [297, 210],
    A: [11 * 25.4, 8.5 * 25.4], B: [17 * 25.4, 11 * 25.4], C: [22 * 25.4, 17 * 25.4], D: [34 * 25.4, 22 * 25.4], E: [44 * 25.4, 34 * 25.4],
  };

  it("gives each sheet lying and standing", () => {
    for (const [format, [long, short]] of Object.entries(SIZES) as [SheetFormat, [number, number]][]) {
      const lying = Sheets.size(format);
      expect(lying.width).toBeCloseTo(long, 9);
      expect(lying.height).toBeCloseTo(short, 9);
      expect(Sheets.size(format, 'landscape')).toEqual(lying);
      expect(Sheets.size(format, 'portrait')).toEqual({ width: lying.height, height: lying.width });
      expect(lying.width).toBeGreaterThan(lying.height);
    }
    // Each American sheet is two of the one before, as each ISO one is.
    expect(Sheets.size('B').height).toBe(Sheets.size('A').width);
    expect(Sheets.size('E').width).toBe(2 * Sheets.size('D').height);
    expect(() => Sheets.size('F' as SheetFormat)).toThrow(/Unknown sheet format/);
  });
});

describe("SheetStyles — widths and dashes in millimetres of paper", () => {
  it("has a wide and a narrow line per standard, wider from A1 up", () => {
    expect(SheetStyles.preset().widths).toEqual({ wide: 0.5, narrow: 0.25 });
    for (const format of ['A4', 'A3', 'A2', 'A', 'B', 'C'] as const) {
      expect(SheetStyles.preset('iso', Sheets.size(format)).widths).toEqual({ wide: 0.5, narrow: 0.25 });
    }
    for (const format of ['A1', 'A0', 'D', 'E'] as const) {
      expect(SheetStyles.preset('iso', Sheets.size(format)).widths).toEqual({ wide: 0.7, narrow: 0.35 });
      expect(SheetStyles.preset('iso', Sheets.size(format, 'portrait')).widths).toEqual({ wide: 0.7, narrow: 0.35 });
    }
    const iso = SheetStyles.preset('iso', Sheets.size('A3'));
    expect([iso.color, iso.text, iso.projection]).toEqual(['#000000', { font: 'Liberation Sans', height: 3.5 }, 'first']);
    const asme = SheetStyles.preset('asme', Sheets.size('B'));
    expect([asme.widths, asme.text.height, asme.projection]).toEqual([{ wide: 0.6, narrow: 0.3 }, 3, 'third']);
    expect(() => SheetStyles.preset('din' as 'iso')).toThrow(/Unknown drawing standard/);
    // A preset is the caller's to change.
    iso.widths.wide = 2;
    expect(SheetStyles.preset('iso', Sheets.size('A3')).widths.wide).toBe(0.5);
  });

  it("draws each kind of line of a view wide or narrow, by the view's tangent edge mode", () => {
    const line = (layer: string, mode?: TangentEdgeMode) => SheetStyles.viewLine(layer, VIEW_CLASS_STYLES[layer], mode);
    for (const layer of ['visible', 'sharp', 'outline']) {
      expect(line(layer)).toEqual({ width: 'wide', lineType: 'continuous' });
    }
    for (const layer of ['hidden', 'hidden-sharp', 'hidden-outline']) {
      expect(line(layer, 'phantom')).toEqual({ width: 'narrow', lineType: 'hidden' });
    }
    expect(line('tangent')).toEqual({ width: 'narrow', lineType: 'continuous' });
    expect(line('tangent', 'solid')).toEqual({ width: 'narrow', lineType: 'continuous' });
    expect(line('tangent', 'phantom')).toEqual({ width: 'narrow', lineType: 'phantom' });
    expect(line('hidden-tangent', 'phantom')).toEqual({ width: 'narrow', lineType: 'hidden' });
    expect(line('tangent', 'hidden')).toBeNull();
    expect(line('hidden-tangent', 'hidden')).toBeNull();
    // A kind of the drawing's own goes by its layer's style.
    expect(SheetStyles.viewLine('centre', { lineType: 'chain', thin: true })).toEqual({ width: 'narrow', lineType: 'chain' });
    expect(SheetStyles.viewLine('engrave', undefined)).toEqual({ width: 'wide', lineType: 'continuous' });
  });

  it("counts dashes in widths of the line: a phantom is a long dash and two short ones", () => {
    const style = SheetStyles.preset('iso', Sheets.size('A3'));
    expect(SheetStyles.dashes(style, { width: 'wide', lineType: 'continuous' })).toEqual([]);
    expect(SheetStyles.dashes(style, { width: 'narrow', lineType: 'hidden' })).toEqual([3, 0.75]);
    expect(SheetStyles.dashes(style, { width: 'narrow', lineType: 'phantom' })).toEqual([6, 0.75, 1.5, 0.75, 1.5, 0.75]);
    expect(SheetStyles.dashes(style, { width: 'narrow', lineType: 'chain' })).toEqual([6, 0.75, 0.125, 0.75]);
    expect(SheetStyles.dashes(style, { width: 'wide', lineType: 'hidden' })).toEqual([6, 1.5]);
    const large = SheetStyles.preset('iso', Sheets.size('A0'));
    const [dash, gap] = SheetStyles.dashes(large, { width: 'narrow', lineType: 'hidden' });
    expect(dash).toBeCloseTo(4.2, 12);
    expect(gap).toBeCloseTo(1.05, 12);
    expect(() => SheetStyles.check({ ...style, widths: { wide: 0, narrow: 0.25 } })).toThrow(/wide line width/);
    expect(() => SheetStyles.check({ ...style, dashes: { ...style.dashes, hidden: [3] } })).toThrow(/dashes and gaps in turn/);
  });

  describe("on a written page", () => {
    const curve = (layer: string, y: number) => ({ layer, curve: { kind: 'line' as const, a: { x: 0, y }, b: { x: 40, y } } });
    const drawing: Drawing2D = {
      unit: 'mm',
      entities: VIEW_CLASS_LAYERS.map((layer, index) => curve(layer, index * 5)),
      bounds: { min: { x: 0, y: 0 }, max: { x: 40, y: 25 } },
      warnings: [],
      layerOrder: [...VIEW_CLASS_LAYERS],
      styles: VIEW_CLASS_STYLES,
    };
    const view = (scale: ViewScale, tangentEdges?: TangentEdgeMode): SheetView => ({
      id: 'v', view: Sheets.frame('front'), drawing, at: { x: 50, y: 50 }, scale, ...(tangentEdges ? { tangentEdges } : {}),
    });
    /** Each written layer of the one view: its width and dashes, and the entities under it. */
    const layers = (svg: string) => {
      const out: Record<string, { width: string; dash?: string; stroke: string; kind: string; entities: number[] }> = {};
      const file = SvgOracle.parse(svg);
      let current = '';
      for (const element of file.all) {
        const id = element.attributes.id;
        if (element.tag === 'g' && id?.startsWith('view-1-')) {
          current = id.slice('view-1-'.length);
          out[current] = {
            width: element.attributes['stroke-width'], dash: element.attributes['stroke-dasharray'], stroke: element.attributes.stroke,
            kind: `${element.attributes['data-width']} ${element.attributes['data-line-type']}`, entities: [],
          };
        } else if (element.attributes['data-entity'] !== undefined) {
          out[current].entities.push(Number(element.attributes['data-entity']));
        }
      }
      return out;
    };

    it("strokes and dashes the same at every scale of the view, all in black", () => {
      for (const scale of [{ paper: 1, model: 1 }, { paper: 1, model: 10 }, { paper: 1, model: 2.5 }, { paper: 5, model: 1 }]) {
        const written = layers(SvgWriter.writeSheet({ size: Sheets.size('A3'), views: [view(scale)] }));
        expect(Object.keys(written)).toEqual(['HIDDEN-TANGENT', 'HIDDEN', 'TANGENT', 'VISIBLE']);
        expect(written.VISIBLE).toEqual({ width: '0.5', dash: undefined, stroke: '#000000', kind: 'wide continuous', entities: [0, 1] });
        expect(written.TANGENT).toEqual({ width: '0.25', dash: undefined, stroke: '#000000', kind: 'narrow continuous', entities: [2] });
        // 3 mm dashes 0.75 mm apart as seen: the round caps are a quarter of a millimetre of each dash.
        expect(written.HIDDEN).toEqual({ width: '0.25', dash: '2.75 1', stroke: '#000000', kind: 'narrow hidden', entities: [3, 4] });
        expect(written['HIDDEN-TANGENT']).toEqual({ width: '0.25', dash: '2.75 1', stroke: '#000000', kind: 'narrow hidden', entities: [5] });
      }
    });

    it("draws the smooth joins as the view says: solid, phantom, or not at all", () => {
      const sheet = (mode: TangentEdgeMode): Sheet => ({ size: Sheets.size('A3'), views: [view({ paper: 1, model: 2 }, mode)] });
      const phantom = layers(SvgWriter.writeSheet(sheet('phantom')));
      expect(phantom.TANGENT).toMatchObject({ width: '0.25', dash: '5.75 1 1.25 1 1.25 1', kind: 'narrow phantom', entities: [2] });
      expect(phantom['HIDDEN-TANGENT']).toMatchObject({ dash: '2.75 1', kind: 'narrow hidden' });
      expect(layers(SvgWriter.writeSheet(sheet('solid'))).TANGENT).toMatchObject({ dash: undefined, kind: 'narrow continuous' });
      const none = layers(SvgWriter.writeSheet(sheet('hidden')));
      expect(Object.keys(none)).toEqual(['HIDDEN', 'VISIBLE']);
      // The entities that are drawn keep their places in the view's drawing.
      expect([none.VISIBLE.entities, none.HIDDEN.entities]).toEqual([[0, 1], [3, 4]]);
      // Two views of one drawing, each in its own mode.
      const both = SvgWriter.writeSheet({ size: Sheets.size('A3'), views: [view({ paper: 1, model: 1 }, 'phantom'), { ...view({ paper: 1, model: 1 }), id: 'w' }] });
      const groups = SvgOracle.parse(both).all.filter((e) => e.tag === 'g' && /-TANGENT$/.test(e.attributes.id ?? '') && !/HIDDEN/.test(e.attributes.id));
      expect(groups.map((g) => [g.attributes.id, g.attributes['data-line-type']])).toEqual([['view-1-TANGENT', 'phantom'], ['view-2-TANGENT', 'continuous']]);
    });

    it("takes the sheet's own style, the wider lines of a large sheet, and a style given to the writer", () => {
      const large = layers(SvgWriter.writeSheet({ size: Sheets.size('A1'), views: [view({ paper: 1, model: 1 })] }));
      expect([large.VISIBLE.width, large.HIDDEN.width, large.HIDDEN.dash]).toEqual(['0.7', '0.35', '3.85 1.4']);
      const own = { ...SheetStyles.preset('asme', Sheets.size('B')), color: '#102030' };
      const styled = layers(SvgWriter.writeSheet({ size: Sheets.size('B'), views: [view({ paper: 1, model: 1 })], style: own }));
      expect([styled.VISIBLE.width, styled.HIDDEN.width, styled.HIDDEN.dash, styled.HIDDEN.stroke]).toEqual(['0.6', '0.3', '3.3 1.2', '#102030']);
      const given = layers(SvgWriter.writeSheet({ size: Sheets.size('B'), views: [view({ paper: 1, model: 1 })], style: own }, { style: SheetStyles.preset('iso') }));
      expect([given.VISIBLE.width, given.VISIBLE.stroke]).toEqual(['0.5', '#000000']);
    });
  });
});

describe("SheetFrames.border — the frame inside the paper's edge", () => {
  const corners = (entities: SheetEntity[]) => entities.map((entity) => {
    const { a, b } = lineOf(entity);
    return [a.x, a.y, b.x, b.y];
  });

  it("leaves 20 mm on the left and 10 mm elsewhere on an ISO sheet, lying or standing", () => {
    const a3 = SheetFrames.border(Sheets.size('A3'));
    expect(corners(a3)).toEqual([[20, 10, 410, 10], [410, 10, 410, 287], [410, 287, 20, 287], [20, 287, 20, 10]]);
    for (const entity of a3) {
      expect(entity).toMatchObject({ kind: 'curve', layer: 'border', width: 'wide', source: BORDER_SOURCE });
      expect((entity as SheetCurve).lineType).toBeUndefined();
    }
    expect(corners(SheetFrames.border(Sheets.size('A4', 'portrait'), 'iso'))).toEqual([[20, 10, 200, 10], [200, 10, 200, 287], [200, 287, 20, 287], [20, 287, 20, 10]]);
    expect(SheetFrames.frame(Sheets.size('A0'))).toEqual({ min: { x: 20, y: 10 }, max: { x: 1179, y: 831 } });
  });

  it("leaves half an inch all round on an American sheet", () => {
    const frame = SheetFrames.frame(Sheets.size('B'), 'asme');
    expect(frame.min).toEqual({ x: 12.7, y: 12.7 });
    expect(frame.max.x).toBeCloseTo(431.8 - 12.7, 9);
    expect(frame.max.y).toBeCloseTo(279.4 - 12.7, 9);
    const [bottom, right, top, left] = corners(SheetFrames.border(Sheets.size('B'), 'asme'));
    expect(bottom.slice(0, 2)).toEqual([12.7, 12.7]);
    expect(right[0]).toBeCloseTo(419.1, 9);
    expect(top[1]).toBeCloseTo(266.7, 9);
    expect(left.slice(2)).toEqual([12.7, 12.7]);
    expect(() => SheetFrames.border({ width: 25, height: 100 })).toThrow(/too small/);
  });

  it("is on every size of sheet a closed frame inside the paper", () => {
    for (const standard of SheetStyles.STANDARDS) {
      for (const format of ['A0', 'A1', 'A2', 'A3', 'A4', 'A', 'B', 'C', 'D', 'E'] as const) {
        for (const orientation of ['landscape', 'portrait'] as const) {
          const size = Sheets.size(format, orientation);
          const lines = SheetFrames.border(size, standard).map(lineOf);
          expect(lines).toHaveLength(4);
          lines.forEach((line, index) => expect(line.b).toEqual(lines[(index + 1) % 4].a));
          const box = boundsOf(lines.map((line) => line.a));
          expect(box).toEqual(SheetFrames.frame(size, standard));
          expect(box.min.x).toBeGreaterThan(0);
          expect(box.min.y).toBeGreaterThan(0);
          expect(box.max.x).toBeLessThan(size.width);
          expect(box.max.y).toBeLessThan(size.height);
        }
      }
    }
  });
});

describe("SheetFrames.projectionSymbol — first and third angle", () => {
  /** The symbol read back from its curves alone. */
  function read(curves: SheetCurve[]) {
    const wide = curves.filter((c) => c.width === 'wide');
    const circles = wide.filter((c) => c.curve.kind === 'circle').map((c) => c.curve as Extract<Curve2D, { kind: 'circle' }>);
    const sides = wide.filter((c) => c.curve.kind === 'line').map((c) => c.curve as Extract<Curve2D, { kind: 'line' }>);
    // The cone's two ends are its upright sides: the short one is the narrow end.
    const ends = sides.filter((s) => Math.abs(s.a.x - s.b.x) < 1e-12).map((s) => ({ x: s.a.x, height: Math.abs(s.a.y - s.b.y), mid: (s.a.y + s.b.y) / 2 }));
    ends.sort((p, q) => p.height - q.height);
    const slanted = sides.filter((s) => Math.abs(s.a.x - s.b.x) >= 1e-12);
    const centreLines = curves.filter((c) => c.width === 'narrow');
    return { circles, narrow: ends[0], wide: ends[1], ends, slanted, sides, centreLines };
  }

  it("draws a cone cut short and, seen from its narrow end, two full circles", () => {
    for (const angle of ['first', 'third'] as const) {
      const symbol = read(SheetFrames.projectionSymbol(angle, { x: 100, y: 50 }, 4));
      expect(symbol.ends).toHaveLength(2);
      expect(symbol.slanted).toHaveLength(2);
      expect([symbol.narrow.height, symbol.wide.height]).toEqual([4, 8]);
      expect(Math.abs(symbol.wide.x - symbol.narrow.x)).toBe(8);
      expect([symbol.narrow.mid, symbol.wide.mid]).toEqual([50, 50]);
      // The four sides close into the cone's outline.
      symbol.sides.forEach((side, index) => expect(side.b).toEqual(symbol.sides[(index + 1) % 4].a));
      // Both ends show from the narrow end: two circles about one centre, as large as the ends.
      expect(symbol.circles.map((c) => c.radius).sort()).toEqual([2, 4]);
      expect(symbol.circles[0].center).toEqual(symbol.circles[1].center);
      expect(symbol.circles[0].center.y).toBe(50);
      // The two views are a narrow diameter apart, and the whole is centred on its point.
      const coneBox = boundsOf(symbol.sides.flatMap((s) => [s.a, s.b]));
      const circleBox = { min: symbol.circles[0].center.x - 4, max: symbol.circles[0].center.x + 4 };
      expect(Math.min(coneBox.min.x, circleBox.min) + Math.max(coneBox.max.x, circleBox.max)).toBe(200);
      expect(Math.max(coneBox.max.x, circleBox.max) - Math.min(coneBox.min.x, circleBox.min)).toBe(20);
      expect(Math.max(coneBox.min.x, circleBox.min) - Math.min(coneBox.max.x, circleBox.max)).toBe(4);
      // Centre lines: narrow chain lines along the cone's axis and through the circles, reaching past them.
      expect(symbol.centreLines).toHaveLength(3);
      for (const centreLine of symbol.centreLines) {
        expect(centreLine).toMatchObject({ lineType: 'chain', layer: 'title-block', source: TITLE_BLOCK_SOURCE });
      }
      const upright = symbol.centreLines.map(lineOf).filter((l) => l.a.x === l.b.x);
      expect(upright).toHaveLength(1);
      expect(upright[0].a.x).toBe(symbol.circles[0].center.x);
      expect(Math.abs(upright[0].a.y - upright[0].b.y)).toBe(11);
    }
  });

  it("puts the view from the narrow end on the far side for first angle, on the near side for third", () => {
    const first = read(SheetFrames.projectionSymbol('first', { x: 100, y: 50 }, 4));
    const third = read(SheetFrames.projectionSymbol('third', { x: 100, y: 50 }, 4));
    // In both the cone narrows to the left: the circles are what an eye on the left sees.
    expect(first.narrow.x).toBeLessThan(first.wide.x);
    expect(third.narrow.x).toBeLessThan(third.wide.x);
    // First angle: that view is drawn on the right, beyond the wide end.
    expect(first.circles[0].center.x).toBeGreaterThan(first.wide.x);
    expect([first.narrow.x, first.wide.x, first.circles[0].center.x]).toEqual([90, 98, 106]);
    // Third angle: it is drawn on the left, where the eye is, next to the narrow end.
    expect(third.circles[0].center.x).toBeLessThan(third.narrow.x);
    expect([third.circles[0].center.x, third.narrow.x, third.wide.x]).toEqual([94, 102, 110]);
    expect(() => SheetFrames.projectionSymbol('second' as 'first', { x: 0, y: 0 })).toThrow(/Unknown projection angle/);
  });

  it("is in the title block the standard's own, unless the fields say", () => {
    const circlesOf = (entities: SheetEntity[]) => entities.filter((e): e is SheetCurve => e.kind === 'curve' && e.curve.kind === 'circle');
    const symbolCell = (standard: 'iso' | 'asme', format: SheetFormat) =>
      SheetFrames.titleBlockCells(Sheets.size(format), standard).find((cell) => cell.field === 'projection')!.box;
    const side = (standard: 'iso' | 'asme', format: SheetFormat, fields: TitleBlockFields = {}) => {
      const [circle] = circlesOf(SheetFrames.titleBlock(Sheets.size(format), standard, fields));
      const cell = symbolCell(standard, format);
      const centre = (cell.min.x + cell.max.x) / 2;
      const { center, radius } = circle.curve as Extract<Curve2D, { kind: 'circle' }>;
      // The whole symbol is inside its cell.
      expect(center.x - 2 * radius).toBeGreaterThan(cell.min.x);
      expect(center.x + 2 * radius).toBeLessThan(cell.max.x);
      expect(center.y).toBeCloseTo((cell.min.y + cell.max.y) / 2, 9);
      return center.x > centre ? 'right' : 'left';
    };
    expect(side('iso', 'A3')).toBe('right');
    expect(side('asme', 'B')).toBe('left');
    expect(side('iso', 'A3', { projection: 'third' })).toBe('left');
    expect(side('asme', 'B', { projection: 'first' })).toBe('right');
  });
});

describe("SheetFrames.titleBlock — cells, labels and values", () => {
  const FILLED: TitleBlockFields = {
    title: 'CSWP SAMPLE PART', scale: '1:2', sheet: { number: 1, of: 3 }, date: '2026-12-31', material: 'AISI 1020 STEEL', mass: '2.85 kg',
  };
  const inside = (inner: DrawingBounds, outer: DrawingBounds, slack = 1e-9) => {
    expect(inner.min.x).toBeGreaterThanOrEqual(outer.min.x - slack);
    expect(inner.min.y).toBeGreaterThanOrEqual(outer.min.y - slack);
    expect(inner.max.x).toBeLessThanOrEqual(outer.max.x + slack);
    expect(inner.max.y).toBeLessThanOrEqual(outer.max.y + slack);
  };
  const texts = (entities: SheetEntity[]) => entities.filter((e): e is SheetText => e.kind === 'text');
  /** Every text of the block lies in the cell its point is in, descenders and all. */
  const expectTextsInCells = (size: { width: number; height: number }, standard: 'iso' | 'asme', fields: TitleBlockFields) => {
    const cells = SheetFrames.titleBlockCells(size, standard, fields);
    const written = texts(SheetFrames.titleBlock(size, standard, fields));
    for (const entity of written) {
      const cell = cells.find(({ box }) => entity.at.x > box.min.x && entity.at.x < box.max.x && entity.at.y > box.min.y && entity.at.y < box.max.y)!;
      expect(cell, entity.text).toBeDefined();
      inside(boundsOf(SheetTexts.box(entity)), cell.box);
      const letters = outlinePoints(entity);
      if (letters.length > 0) {
        inside(boundsOf(letters), cell.box);
      }
    }
    return { cells, written };
  };

  it("sits in the frame's bottom-right corner, 180 mm wide, its cells filling it", () => {
    const size = Sheets.size('A3');
    expect(SheetFrames.titleBlockBox(size)).toEqual({ min: { x: 230, y: 10 }, max: { x: 410, y: 38 } });
    const cells = SheetFrames.titleBlockCells(size, 'iso', FILLED);
    expect(cells.map((cell) => [cell.field, cell.box.min.x, cell.box.min.y, cell.box.max.x, cell.box.max.y])).toEqual([
      ['title', 230, 22, 380, 38],
      ['projection', 380, 22, 410, 38],
      ['material', 230, 10, 290, 22],
      ['mass', 290, 10, 320, 22],
      ['scale', 320, 10, 345, 22],
      ['date', 345, 10, 380, 22],
      ['sheet', 380, 10, 410, 22],
    ]);
    const area = cells.reduce((sum, { box }) => sum + (box.max.x - box.min.x) * (box.max.y - box.min.y), 0);
    expect(area).toBeCloseTo(180 * 28, 9);
    // On a standing A4 the frame is exactly as wide as the block.
    expect(SheetFrames.titleBlockBox(Sheets.size('A4', 'portrait'))).toEqual({ min: { x: 20, y: 10 }, max: { x: 200, y: 38 } });
    // A paper narrower than the block gets one as wide as its frame, its cells in the same shares.
    const narrow = SheetFrames.titleBlockCells({ width: 120, height: 200 }, 'iso');
    expect(narrow.map((cell) => [cell.box.min.x, cell.box.max.x])).toEqual([[20, 95], [95, 110], [20, 50], [50, 65], [65, 77.5], [77.5, 95], [95, 110]]);
  });

  it("outlines the block in wide lines and parts its cells with narrow ones", () => {
    const entities = SheetFrames.titleBlock(Sheets.size('A3'), 'iso', FILLED);
    for (const entity of entities) {
      expect(entity).toMatchObject({ layer: 'title-block', source: TITLE_BLOCK_SOURCE });
    }
    const lines = entities.filter((e): e is SheetCurve => e.kind === 'curve' && e.curve.kind === 'line' && e.lineType === undefined);
    const outline = lines.slice(0, 4).map(lineOf);
    expect(lines.slice(0, 4).every((line) => line.width === 'wide')).toBe(true);
    expect(boundsOf(outline.map((line) => line.a))).toEqual({ min: { x: 230, y: 10 }, max: { x: 410, y: 38 } });
    // Its bottom and right sides lie on the border's frame.
    const [frameBottom, frameRight] = SheetFrames.border(Sheets.size('A3')).map(lineOf);
    expect([outline[0].a.y, outline[0].b.y]).toEqual([frameBottom.a.y, frameBottom.b.y]);
    expect([outline[1].a.x, outline[1].b.x]).toEqual([frameRight.a.x, frameRight.b.x]);
    // Inside: the line between the rows, and one at the left of each cell that is not on the outline.
    const inner = lines.filter((line) => line.width === 'narrow').map(lineOf).map(({ a, b }) => [a.x, a.y, b.x, b.y]);
    expect(inner).toEqual([
      [230, 22, 410, 22],
      [380, 22, 380, 38],
      [290, 10, 290, 22],
      [320, 10, 320, 22],
      [345, 10, 345, 22],
      [380, 10, 380, 22],
    ]);
  });

  it("writes a label and the value in each cell, each inside it", () => {
    const { cells, written } = expectTextsInCells(Sheets.size('A3'), 'iso', FILLED);
    expect(written.map((t) => t.text)).toEqual([
      'TITLE', 'CSWP SAMPLE PART', 'MATERIAL', 'AISI 1020 STEEL', 'MASS', '2.85 kg', 'SCALE', '1:2', 'DATE', '2026-12-31', 'SHEET', '1 / 3',
    ]);
    // Labels at 1.8 mm under the cell's top; values at the style's 3.5 mm, the title at 5, on a line 2.5 mm up.
    const byText = Object.fromEntries(written.map((t) => [t.text, t]));
    expect(byText.TITLE).toMatchObject({ at: { x: 231.5, y: 36.5 }, height: 1.8, align: 'left', valign: 'top' });
    expect(byText['CSWP SAMPLE PART']).toMatchObject({ at: { x: 231.5, y: 24.5 }, align: 'left', valign: 'baseline' });
    expect(byText['CSWP SAMPLE PART'].height).toBeCloseTo(5, 12);
    expect(byText['1:2']).toMatchObject({ at: { x: 321.5, y: 12.5 }, height: 3.5 });
    expect(byText.SCALE).toMatchObject({ at: { x: 321.5, y: 20.5 }, height: 1.8 });
    // Nothing had to give.
    for (const cell of cells.filter((c) => c.field !== 'projection')) {
      expect(cell.value).toMatchObject({ shrunk: false, truncated: false });
    }
    // A label clears its value: the label's foot is above the value's capitals.
    expect(20.5 - 1.8).toBeGreaterThan(12.5 + 3.5);
    expect(36.5 - 1.8).toBeGreaterThan(24.5 + 5);
  });

  it("keeps the label over an empty cell when a field is missing", () => {
    const { cells, written } = expectTextsInCells(Sheets.size('A3'), 'iso', { title: 'BRACKET', scale: '', mass: '   ' });
    expect(written.map((t) => t.text)).toEqual(['TITLE', 'BRACKET', 'MATERIAL', 'MASS', 'SCALE', 'DATE', 'SHEET']);
    expect(cells.filter((cell) => cell.value).map((cell) => cell.field)).toEqual(['title']);
    const none = SheetFrames.titleBlock(Sheets.size('A3'));
    expect(texts(none).map((t) => t.text)).toEqual(['TITLE', 'MATERIAL', 'MASS', 'SCALE', 'DATE', 'SHEET']);
    // The lines and the symbol are there all the same.
    expect(none.filter((e) => e.kind === 'curve')).toHaveLength(SheetFrames.titleBlock(Sheets.size('A3'), 'iso', FILLED).filter((e) => e.kind === 'curve').length);
  });

  it("lowers a value too long for its cell, and cuts it short when 1.8 mm is still too high", () => {
    const long: TitleBlockFields = {
      // 5 mm capitals would run to about 245 mm: lower letters fit the 147 mm there is.
      title: 'MOUNTING BRACKET, LEFT HAND, WITH REINFORCING RIB AND SLOTTED HOLES',
      // Even 1.8 mm letters do not fit 57 mm.
      material: 'STAINLESS STEEL X5CrNi18-10 (1.4301), COLD ROLLED, ANNEALED, PICKLED AND PASSIVATED, 2B FINISH',
      mass: '12 345.678 kg',
      scale: '1:2',
      date: '31 December 2026',
      sheet: 'sheet 12 of 2400',
    };
    const { cells, written } = expectTextsInCells(Sheets.size('A3'), 'iso', long);
    const value = (field: string) => cells.find((cell) => cell.field === field)!.value!;
    expect(value('title')).toMatchObject({ text: long.title, shrunk: true, truncated: false });
    expect(value('title').height).toBeLessThan(5);
    expect(value('title').height).toBeGreaterThan(1.8);
    expect(SheetTexts.measure(value('title')).width).toBeCloseTo(147, 5);
    expect(value('material')).toMatchObject({ height: 1.8, shrunk: true, truncated: true });
    expect(value('material').text).toMatch(/^STAINLESS STEEL X5CrNi18-10 .*\u2026$/);
    expect(long.material!.startsWith(value('material').text.slice(0, -1))).toBe(true);
    expect(SheetTexts.measure(value('material')).width).toBeLessThanOrEqual(57);
    expect(value('scale')).toEqual({ text: '1:2', height: 3.5, shrunk: false, truncated: false });
    expect(value('mass')).toMatchObject({ text: '12 345.678 kg', shrunk: true, truncated: false });
    expect(value('date')).toMatchObject({ text: '31 December 2026', truncated: false });
    expect(value('sheet')).toMatchObject({ text: 'sheet 12 of 2400', shrunk: true, truncated: false });
    // What is written is what the cells say.
    expect(written.find((t) => t.text === long.title)!.height).toBe(value('title').height);
    expect(written.some((t) => t.text === value('material').text && t.height === 1.8)).toBe(true);
  });

  it("holds its text inside its cells on every sheet, in both standards", () => {
    for (const standard of SheetStyles.STANDARDS) {
      for (const format of ['A0', 'A3', 'A4', 'A', 'B', 'E'] as const) {
        for (const orientation of ['landscape', 'portrait'] as const) {
          const size = Sheets.size(format, orientation);
          const { cells } = expectTextsInCells(size, standard, FILLED);
          const block = SheetFrames.titleBlockBox(size, standard);
          const frame = SheetFrames.frame(size, standard);
          expect(block.max).toEqual({ x: frame.max.x, y: frame.min.y + 28 });
          expect(block.max.x - block.min.x).toBeCloseTo(180, 9);
          cells.forEach((cell) => inside(cell.box, block));
        }
      }
    }
    // The American style's text is 3 mm high, its title 10/7 of that.
    const asme = SheetFrames.titleBlockCells(Sheets.size('B'), 'asme', FILLED);
    expect(asme.find((cell) => cell.field === 'scale')!.value!.height).toBe(3);
    expect(asme.find((cell) => cell.field === 'title')!.value!.height).toBeCloseTo(30 / 7, 12);
  });
});

describe("SvgWriter.writeSheet — the sheet's own entities", () => {
  const CURVES: Curve2D[] = [
    { kind: 'line', a: { x: 20, y: 20 }, b: { x: 60, y: 20 } },
    { kind: 'circle', center: { x: 40, y: 40 }, radius: 5 },
    { kind: 'arc', center: { x: 60, y: 40 }, radius: 5, start: 0, end: Math.PI / 2 },
    { kind: 'ellipse', center: { x: 80, y: 40 }, major: { x: 6, y: 2 }, ratio: 0.5, start: 0, end: 2 * Math.PI },
    { kind: 'bspline', degree: 3, knots: [0, 0, 0, 0, 1, 1, 1, 1], poles: [{ x: 20, y: 60 }, { x: 30, y: 70 }, { x: 40, y: 50 }, { x: 50, y: 60 }] },
    { kind: 'polyline', points: [{ x: 60, y: 60 }, { x: 70, y: 65 }, { x: 80, y: 60 }], closed: false },
  ];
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

  it("is the same sheet, and the same page, after going through JSON", () => {
    const made = everyKind();
    const back: Sheet = JSON.parse(JSON.stringify(made));
    expect(back).toEqual(made);
    expect(new Set(back.entities!.map((e) => (e.kind === 'curve' ? e.curve.kind : e.kind)))).toEqual(new Set(['line', 'circle', 'arc', 'ellipse', 'bspline', 'polyline', 'text']));
    for (const text of ['outlines', 'text'] as const) {
      expect(SvgWriter.writeSheet(back, { text })).toBe(SvgWriter.writeSheet(made, { text }));
    }
    // A sheet without entities or a style is the page it was before there were any.
    const { entities: _entities, style: _style, ...plain } = made;
    expect(SvgWriter.writeSheet(plain)).not.toContain('sheet-layer');
  });

  it("groups them by layer under the views, each curve with its own width and dashes", async () => {
    const svg = SvgWriter.writeSheet(everyKind());
    await expect(svg).toMatchFileSnapshot(golden('sheet-entities-outlines.svg'));
    const file = SvgOracle.parse(svg);
    // The sheet's layers in the order they first appear, then the view.
    expect(file.groups.map((g) => g.id)).toEqual(['sheet-marks', 'sheet-notes', 'view-1']);
    const [marks, notes] = file.groups;
    expect(marks.attributes).toMatchObject({ class: 'sheet-layer', 'data-sheet-layer': 'marks', fill: 'none', stroke: '#000000', 'stroke-linecap': 'round' });
    expect(marks.elements.map((e) => e.attributes['data-sheet-entity'])).toEqual(['0', '1', '2', '7']);
    expect(notes.elements.map((e) => e.attributes['data-sheet-entity'])).toEqual(['3', '4', '5', '6']);
    const elements = sheetElements(svg);
    expect(elements.get(0)!.attributes).toMatchObject({ d: 'M 20 190 L 60 190', 'stroke-width': '0.5' });
    expect(elements.get(0)!.attributes['stroke-dasharray']).toBeUndefined();
    // A narrow chain line: 6 mm dashes and dots, 0.75 mm apart as seen.
    expect(elements.get(1)!).toMatchObject({ tag: 'circle', attributes: { cx: '40', cy: '170', r: '5', 'stroke-width': '0.25', 'stroke-dasharray': '5.75 1 0 1' } });
    expect(elements.get(2)!.attributes['stroke-width']).toBe('0.5');
    expect(elements.get(3)!.attributes['stroke-width']).toBe('0.25');
    expect(elements.get(4)!.attributes.d).toBe('M 20 150 C 30 140 40 160 50 150');
    // A narrow phantom line, and the row that made it.
    expect(elements.get(5)!.attributes).toMatchObject({ 'stroke-width': '0.25', 'stroke-dasharray': '5.75 1 1.25 1 1.25 1', 'data-source': 'row-9' });
    expect(elements.get(0)!.attributes['data-source']).toBeUndefined();
    // The view after them, its smooth joins phantom.
    const tangent = file.all.find((e) => e.attributes.id === 'view-1-TANGENT')!;
    expect(tangent.attributes).toMatchObject({ 'data-line-type': 'phantom', 'stroke-width': '0.25', 'stroke-dasharray': '5.75 1 1.25 1 1.25 1' });
  });

  it("writes a text as its letters' outlines, filled, where the sheet places it", () => {
    const sheet = everyKind();
    const elements = sheetElements(SvgWriter.writeSheet(sheet));
    for (const place of [6, 7]) {
      const entity = sheet.entities![place] as SheetText;
      const element = elements.get(place)!;
      expect(element.tag).toBe('path');
      expect(element.attributes).toMatchObject({ 'data-text': entity.text, fill: '#000000', stroke: 'none' });
      expect(element.attributes['stroke-width']).toBeUndefined();
      // The page's letters are the engine's outline, Y turned down the page, to a micrometre.
      const drawn = SvgOracle.segments(element.attributes.d).flatMap((segment) => SvgOracle.sample(segment, 8));
      const page = boundsOf(drawn);
      const paper = boundsOf(outlinePoints(entity));
      // Control points pull a curve without lying on it: the letters are within the hull, and reach its flat sides.
      expect(page.min.x).toBeGreaterThanOrEqual(paper.min.x - 1e-3);
      expect(page.max.x).toBeLessThanOrEqual(paper.max.x + 1e-3);
      expect(210 - page.max.y).toBeGreaterThanOrEqual(paper.min.y - 1e-3);
      expect(210 - page.min.y).toBeLessThanOrEqual(paper.max.y + 1e-3);
      // And they fill the box the sheet's layout counts on: its length along the line, a capital's height across.
      const box = boundsOf(SheetTexts.box(entity));
      const [along, across] = place === 6 ? ['x', 'y'] as const : ['y', 'x'] as const;
      const extentOf = (b: DrawingBounds, axis: 'x' | 'y') => b.max[axis] - b.min[axis];
      const pageBox = { min: { x: page.min.x, y: 210 - page.max.y }, max: { x: page.max.x, y: 210 - page.min.y } };
      expect(extentOf(pageBox, along)).toBeGreaterThan(0.9 * extentOf(box, along));
      expect(extentOf(pageBox, along)).toBeLessThanOrEqual(extentOf(box, along) + 0.5);
      expect(extentOf(pageBox, across)).toBeGreaterThan(0.95 * extentOf(box, across));
    }
    // The centred note is about its point.
    const note = boundsOf(SvgOracle.segments(elements.get(6)!.attributes.d).flatMap((segment) => SvgOracle.sample(segment, 8)));
    expect((note.min.x + note.max.x) / 2).toBeCloseTo(100, 0);
    expect(210 - (note.min.y + note.max.y) / 2).toBeCloseTo(150, 0);
    // A text of spaces has no outline: no element.
    const blank = SvgWriter.writeSheet({ size: Sheets.size('A4'), views: [], entities: [{ kind: 'text', layer: 'notes', text: '  ', at: { x: 1, y: 1 }, height: 3, align: 'left', valign: 'baseline' }] });
    expect(sheetElements(blank).size).toBe(0);
  });

  it("writes a text as a <text> held to its measured length, when asked", async () => {
    const sheet = everyKind();
    const svg = SvgWriter.writeSheet(sheet, { text: 'text' });
    await expect(svg).toMatchFileSnapshot(golden('sheet-entities-text.svg'));
    const elements = sheetElements(svg);
    const note = elements.get(6)!;
    const noteExtent = SheetTexts.measure(sheet.entities![6] as SheetText);
    expect(note.tag).toBe('text');
    expect(note.attributes).toMatchObject({
      'font-family': "'Liberation Sans', Arimo, Arial, Helvetica, sans-serif", fill: '#000000', stroke: 'none', lengthAdjust: 'spacingAndGlyphs', 'xml:space': 'preserve',
    });
    expect(Number(note.attributes['font-size'])).toBeCloseTo(noteExtent.em, 6);
    expect(Number(note.attributes.textLength)).toBeCloseTo(noteExtent.width, 6);
    // Placed by the start of its baseline: half its length left of the point, half a capital under it.
    expect(Number(note.attributes.x)).toBeCloseTo(100 - noteExtent.width / 2, 6);
    expect(Number(note.attributes.y)).toBeCloseTo(210 - (150 - 1.75), 6);
    expect(note.attributes.transform).toBeUndefined();
    expect(svg).toContain('>Scale 1:2 &lt;A&amp;B&gt; &quot;q&quot;</text>');
    const up = elements.get(7)!;
    expect(up.attributes).toMatchObject({
      'font-family': "'Liberation Serif', Tinos, 'Times New Roman', sans-serif", 'font-weight': '700', 'font-style': 'italic', x: '30', y: '110', transform: 'rotate(-90 30 110)',
    });
  });
});

describe("a part on an A3 sheet with its border and title block", () => {
  setupOC();

  const EXAMPLE = (name: string) => fileURLToPath(new URL(`../../../website/docs/tutorials/_examples/${name}.js`, import.meta.url));
  const VIEWS: { id: string; view: DrawingView; at: Vec2 }[] = [
    { id: 'front', view: 'front', at: { x: 50, y: 55 } },
    { id: 'top', view: 'top', at: { x: 50, y: 145 } },
    { id: 'right', view: 'right', at: { x: 180, y: 55 } },
    { id: 'iso', view: 'iso', at: { x: 250, y: 190 } },
  ];

  it("writes the Phase 0 views inside the frame, clear of the title block", async () => {
    const code = readFileSync(EXAMPLE('cswp-sample-exam-final'), "utf8").replace(/^\s*import\s[\s\S]*?from\s+['"][^'"]+['"]\s*;?\s*$/gm, "");
    runFluid(code);
    const bodies = drawnSolids(render()).map((solid) => ({ shape: solid.getShape(), renderSeams: solid.getRenderSeams() }));
    const size = Sheets.size('A3');
    const scale = { paper: 1, model: 2 };
    const sheet: Sheet = {
      name: 'CSWP sample',
      size,
      views: VIEWS.map(({ id, view, at }) => ({
        id,
        view: Sheets.frame(view),
        drawing: DrawingExport.fromView(bodies, { unit: 'mm', view, hiddenLines: true, tangentEdges: true, sources: true, lineClasses: true }),
        at,
        scale,
        tangentEdges: id === 'iso' ? 'phantom' : 'solid',
      })),
      entities: [
        ...SheetFrames.border(size, 'iso'),
        ...SheetFrames.titleBlock(size, 'iso', {
          title: 'CSWP SAMPLE PART', scale: Sheets.scaleText(scale), sheet: { number: 1, of: 1 }, date: '2026-12-31', material: 'AISI 1020 STEEL', mass: '2.85 kg',
        }),
      ],
    };
    const svg = SvgWriter.writeSheet(sheet);
    await expect(svg).toMatchFileSnapshot(golden('sheet-cswp-a3-titled.svg'));

    const frame = SheetFrames.frame(size);
    const block = SheetFrames.titleBlockBox(size);
    for (const view of sheet.views) {
      const box = Sheets.bounds(view)!;
      expect(box.min.x).toBeGreaterThan(frame.min.x);
      expect(box.min.y).toBeGreaterThan(frame.min.y);
      expect(box.max.x).toBeLessThan(frame.max.x);
      expect(box.max.y).toBeLessThan(frame.max.y);
      expect(box.max.x < block.min.x || box.min.y > block.max.y).toBe(true);
    }
    const file = SvgOracle.parse(svg);
    expect(file.groups.map((g) => g.id)).toEqual(['sheet-border', 'sheet-title-block', 'view-1', 'view-2', 'view-3', 'view-4']);
    expect(file.groups[0].elements.map((e) => e.attributes['data-source'])).toEqual(Array(4).fill(BORDER_SOURCE));
    expect(new Set(file.groups[1].elements.map((e) => e.attributes['data-source']))).toEqual(new Set([TITLE_BLOCK_SOURCE]));
    expect(file.groups[1].elements.filter((e) => e.attributes['data-text'] !== undefined).map((e) => e.attributes['data-text'])).toContain('CSWP SAMPLE PART');
  });
});
