import { describe, it, expect } from "vitest";
import { DrawingCleanup } from "../../../io/drawing/cleanup.js";
import { Curves, DRAWING_LAYERS, DrawingLayers } from "../../../io/drawing/drawing.js";
import type { Curve2D, Drawing2D, DrawingEntity, DrawingLayer, LayerStyle, Vec2 } from "../../../io/drawing/drawing.js";
import { DxfWriter } from "../../../io/drawing/dxf-writer.js";
import { SvgWriter } from "../../../io/drawing/svg-writer.js";
import { FlatLayers } from "../../../io/drawing/flat-layers.js";
import type { LayerTable } from "../../../io/drawing/flat-layers.js";
import { DxfOracle } from "./dxf-oracle.js";
import type { DxfFile } from "./dxf-oracle.js";
import { SvgOracle } from "./svg-oracle.js";

// A drawing's layers are any names: a kind the built-in order does not know
// (an engraving) is cleaned, chained and written like the built-in ones,
// never dropped, in the place the drawing's `layerOrder` gives it.

const TOL = 1e-5;
const p = (x: number, y: number): Vec2 => ({ x, y });
const line = (a: Vec2, b: Vec2, layer: DrawingLayer): DrawingEntity => ({ layer, curve: { kind: 'line', a, b } });

/** A closed square of four lines, `size` wide, its lower-left corner at `at`. */
function square(at: Vec2, size: number, layer: DrawingLayer): DrawingEntity[] {
  const [a, b, c, d] = [p(at.x, at.y), p(at.x + size, at.y), p(at.x + size, at.y + size), p(at.x, at.y + size)];
  return [line(a, b, layer), line(b, c, layer), line(c, d, layer), line(d, a, layer)];
}

/** One curve of every kind on `layer`, none touching another. */
function everyKind(layer: DrawingLayer): DrawingEntity[] {
  const curves: Curve2D[] = [
    { kind: 'line', a: p(0, 0), b: p(10, 0) },
    { kind: 'circle', center: p(30, 5), radius: 4 },
    { kind: 'arc', center: p(50, 5), radius: 4, start: 0.3, end: 2.1 },
    { kind: 'ellipse', center: p(70, 5), major: p(4, 0), ratio: 0.5, start: 0, end: 2 * Math.PI },
    { kind: 'bspline', degree: 3, knots: [0, 0, 0, 0, 1, 1, 1, 1], poles: [p(0, 20), p(3, 26), p(7, 18), p(10, 24)] },
    { kind: 'polyline', points: [p(20, 20), p(24, 22), p(22, 27)], closed: false },
  ];
  return curves.map((curve) => ({ layer, curve }));
}

function drawingOf(entities: DrawingEntity[], extra: Partial<Drawing2D> = {}): Drawing2D {
  return { unit: 'mm', entities, bounds: Curves.boundsOf(entities), warnings: [], ...extra };
}

function layerTable(file: DxfFile): { name: string; color: number; linetype: string }[] {
  return DxfOracle.tables(file).get('LAYER')!.entries.map((entry) => ({
    name: DxfOracle.first(entry, 2)!,
    color: DxfOracle.number(entry, 62),
    linetype: DxfOracle.first(entry, 6)!,
  }));
}

function entityLayers(file: DxfFile): string[] {
  return DxfOracle.section(file, 'ENTITIES').objects.map((entity) => DxfOracle.first(entity, 8)!);
}

const ENGRAVE: LayerStyle = { name: 'ENGRAVE', color: 3, lineType: 'dashed', thin: true, label: 'Engraving' };

describe("DrawingLayers.order", () => {
  it("is the built-in order when the drawing gives none, with an unknown layer after it", () => {
    const drawing = drawingOf([...square(p(0, 0), 5, 'engrave'), ...square(p(10, 0), 5, 'visible')]);
    expect(DrawingLayers.order(drawing)).toEqual([...DRAWING_LAYERS, 'engrave']);
  });

  it("is the drawing's own order, then the layers it leaves out in the order the entities first show them, each once", () => {
    const entities = [line(p(0, 0), p(1, 0), 'label'), line(p(0, 1), p(1, 1), 'visible'), line(p(0, 2), p(1, 2), 'engrave'), line(p(0, 3), p(1, 3), 'label')];
    expect(DrawingLayers.order(drawingOf(entities, { layerOrder: ['engrave', 'outer', 'engrave'] })))
      .toEqual(['engrave', 'outer', 'label', 'visible']);
  });
});

describe("DrawingCleanup with a layer of its own", () => {
  it("run keeps every curve of every kind on an unknown layer", () => {
    const cleaned = DrawingCleanup.run(everyKind('engrave'), TOL);
    expect(cleaned).toHaveLength(6);
    expect(cleaned.every((entity) => entity.layer === 'engrave')).toBe(true);
    expect(cleaned.map((entity) => entity.curve.kind).sort()).toEqual(['arc', 'bspline', 'circle', 'ellipse', 'line', 'polyline']);
  });

  it("chain joins an unknown layer's lines into its loop, after the built-in layers", () => {
    const chains = DrawingCleanup.chain([...square(p(0, 0), 5, 'engrave'), ...square(p(10, 0), 5, 'outer')], TOL);
    expect(chains.map((chain) => [chain.layer, chain.closed, chain.items.length])).toEqual([
      ['outer', true, 4],
      ['engrave', true, 4],
    ]);
  });

  it("an unknown layer yields to the built-in ones where they overlap, and keeps what runs past them", () => {
    const merged = DrawingCleanup.mergeOverlaps([line(p(0, 0), p(10, 0), 'visible'), line(p(0, 0), p(15, 0), 'engrave')], TOL);
    expect(merged).toEqual([
      line(p(0, 0), p(10, 0), 'visible'),
      line(p(10, 0), p(15, 0), 'engrave'),
    ]);
  });

  it("wins an overlap when the order puts it first: lines, arcs and a spline drawn twice", () => {
    const spline: Curve2D = { kind: 'bspline', degree: 3, knots: [0, 0, 0, 0, 1, 1, 1, 1], poles: [p(0, 20), p(3, 26), p(7, 18), p(10, 24)] };
    const entities: DrawingEntity[] = [
      line(p(0, 0), p(10, 0), 'visible'),
      line(p(0, 0), p(10, 0), 'engrave'),
      { layer: 'visible', curve: { kind: 'circle', center: p(30, 5), radius: 4 } },
      { layer: 'engrave', curve: { kind: 'arc', center: p(30, 5), radius: 4, start: 0, end: 1 } },
      { layer: 'visible', curve: spline },
      { layer: 'engrave', curve: spline },
    ];
    const merged = DrawingCleanup.run(entities, TOL, ['engrave', 'visible']);
    const census = (layer: DrawingLayer) => merged.filter((entity) => entity.layer === layer).map((entity) => entity.curve.kind).sort();
    expect(census('engrave')).toEqual(['arc', 'bspline', 'line']);
    expect(census('visible')).toEqual(['arc']);
    // The engraving comes first in the written order too.
    expect(merged[0].layer).toBe('engrave');
  });

  it("two unknown layers come in the order the entities first show them; a repeated name in the order is one layer", () => {
    const entities = [...square(p(10, 0), 5, 'label'), ...square(p(0, 0), 5, 'engrave'), line(p(0, 10), p(5, 10), 'label')];
    expect(DrawingCleanup.chain(entities, TOL).map((chain) => chain.layer)).toEqual(['label', 'label', 'engrave']);
    const twice = DrawingCleanup.chain(entities, TOL, ['engrave', 'engrave']);
    expect(twice.map((chain) => chain.layer)).toEqual(['engrave', 'label', 'label']);
    expect(DrawingCleanup.run(entities, TOL, ['engrave', 'engrave'])).toHaveLength(9);
  });
});

describe("writing a drawing with an engrave layer", () => {
  const entities = DrawingCleanup.run([...square(p(0, 0), 40, 'outer'), ...square(p(10, 10), 5, 'engrave'), line(p(20, 20), p(30, 20), 'engrave')], TOL);

  it("survives the cleanup whole", () => {
    expect(entities.filter((entity) => entity.layer === 'engrave')).toHaveLength(5);
    expect(entities.filter((entity) => entity.layer === 'outer')).toHaveLength(4);
  });

  it("DXF: its own layer with its colour and line type, its entities on it", () => {
    const file = DxfOracle.parse(DxfWriter.write(drawingOf(entities, { styles: { engrave: ENGRAVE, outer: { name: 'CUT', color: 6, lineType: 'continuous' } } })));
    expect(layerTable(file)).toEqual([
      { name: '0', color: 7, linetype: 'Continuous' },
      { name: 'CUT', color: 6, linetype: 'Continuous' },
      { name: 'ENGRAVE', color: 3, linetype: 'DASHED' },
    ]);
    expect(entityLayers(file).filter((name) => name === 'ENGRAVE')).toHaveLength(5);
    expect(entityLayers(file).filter((name) => name === 'CUT')).toHaveLength(4);
  });

  it("DXF: without a style, a layer of its own name", () => {
    const file = DxfOracle.parse(DxfWriter.write(drawingOf(entities)));
    expect(layerTable(file)).toContainEqual({ name: 'ENGRAVE', color: 7, linetype: 'Continuous' });
    expect(entityLayers(file).filter((name) => name === 'ENGRAVE')).toHaveLength(5);
  });

  it("SVG: a group with its colour, dashes, label and thin stroke, its kind as class", () => {
    const file = SvgOracle.parse(SvgWriter.write(drawingOf(entities, { styles: { engrave: ENGRAVE } })));
    expect(file.groups.map((group) => group.id)).toEqual(['ENGRAVE', 'outer']);
    const engrave = SvgOracle.group(file, 'ENGRAVE');
    expect(engrave.attributes).toMatchObject({
      'class': 'engrave',
      'inkscape:label': 'Engraving',
      'stroke': '#00ff00',
      'stroke-width': '0.125',
      'stroke-dasharray': '3 1',
    });
    // The square is one closed path, the lone line another.
    expect(engrave.elements).toHaveLength(2);
  });

  it("SVG: without a style, a full-width group of its own name; with the order turned, painted last", () => {
    const plain = SvgOracle.parse(SvgWriter.write(drawingOf(entities)));
    expect(SvgOracle.group(plain, 'engrave').attributes).toMatchObject({ 'inkscape:label': 'ENGRAVE', 'stroke-width': '0.25' });
    expect(SvgOracle.group(plain, 'engrave').attributes.class).toBeUndefined();
    const turned = SvgOracle.parse(SvgWriter.write(drawingOf(entities, { layerOrder: ['engrave', 'outer'] })));
    expect(turned.groups.map((group) => group.id)).toEqual(['outer', 'engrave']);
  });

  it("SVG: a built-in kind's style may set its label and stroke too", () => {
    const hidden = DrawingCleanup.run(square(p(0, 0), 10, 'hidden'), TOL);
    const file = SvgOracle.parse(SvgWriter.write(drawingOf(hidden, {
      styles: { hidden: { name: 'HIDDEN', color: 8, lineType: 'hidden', thin: false, label: 'Behind' } },
    })));
    expect(SvgOracle.group(file, 'HIDDEN').attributes).toMatchObject({ 'inkscape:label': 'Behind', 'stroke-width': '0.25' });
  });

  it("a kind named like an object's own property is still a layer of its own", () => {
    const odd = DrawingCleanup.run(square(p(0, 0), 10, 'constructor'), TOL);
    expect(odd).toHaveLength(4);
    const dxf = DxfOracle.parse(DxfWriter.write(drawingOf(odd)));
    expect(entityLayers(dxf)).toEqual(['CONSTRUCTOR', 'CONSTRUCTOR', 'CONSTRUCTOR', 'CONSTRUCTOR']);
    const svg = SvgOracle.parse(SvgWriter.write(drawingOf(odd)));
    expect(SvgOracle.group(svg, 'constructor').attributes).toMatchObject({ 'inkscape:label': 'CONSTRUCTOR', 'stroke': '#000000' });
  });

  it("an output's own layer table styles it, through the same table methods as the flat pattern's", () => {
    const table: LayerTable<'cut' | 'engrave'> = {
      defaults: [
        { kind: 'cut', name: 'CUT', color: 7, lineType: 'continuous', export: true },
        { kind: 'engrave', name: 'ENGRAVE', color: 3, lineType: 'continuous', export: true },
      ],
      labels: { cut: 'Cut', engrave: 'Engraving' },
    };
    const rows = FlatLayers.resolve({ engrave: { color: 4, lineType: 'chain' } }, table);
    const cleaned = DrawingCleanup.run([...square(p(0, 0), 40, 'cut'), ...square(p(10, 10), 5, 'engrave')], TOL, FlatLayers.kindsOf(table));
    const drawing = drawingOf(cleaned, { styles: FlatLayers.styles(rows), layerOrder: FlatLayers.kindsOf(table) });
    expect(layerTable(DxfOracle.parse(DxfWriter.write(drawing)))).toEqual([
      { name: '0', color: 7, linetype: 'Continuous' },
      { name: 'CUT', color: 7, linetype: 'Continuous' },
      { name: 'ENGRAVE', color: 4, linetype: 'CENTER' },
    ]);
    const svg = SvgOracle.parse(SvgWriter.write(drawing));
    expect(svg.groups.map((group) => group.id)).toEqual(['ENGRAVE', 'CUT']);
    expect(SvgOracle.group(svg, 'ENGRAVE').attributes).toMatchObject({ 'class': 'engrave', 'stroke': '#00ffff' });
  });
});
