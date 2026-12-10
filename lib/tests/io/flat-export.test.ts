import { describe, it, expect, afterAll } from "vitest";
import { setupOC, render } from "../setup.js";
import { getSceneManager } from "../../scene-manager.js";
import sheetMetal from "../../core/sheet-metal/sheet-metal.js";
import tab from "../../core/sheet-metal/tab.js";
import flange from "../../core/sheet-metal/flange.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import { circle } from "../../core/2d/index.js";
import { BendMath } from "../../oc/sheet-metal/bend-math.js";
import { FlatPattern } from "../../oc/sheet-metal/flat-pattern.js";
import { FileExport } from "../../io/file-export.js";
import type { FlatLayerOverrides } from "../../io/drawing/flat-layers.js";
import { FlatPatterns } from "../../features/sheet-metal/flat-pattern-service.js";
import type { Scene } from "../../rendering/scene.js";
import { testRect } from "../helpers/profiles.js";
import { DxfOracle, type DxfFile, type DxfObject } from "./drawing/dxf-oracle.js";
import { SvgOracle } from "./drawing/svg-oracle.js";

type Chain = any;

const T = 2;
const R = 2;
const K = 0.45;

/** The L of the plan: a tab 50 × 40, a flange 30 high on its short edge — 50 + 30 − 3.445 across, by BendMath. */
const L_WIDTH = BendMath.flatLength(50, 30, 90, R, K, T);
const L_HEIGHT = 40;

function lPart(): Chain {
  sheetMetal(2);
  const base = tab(sketch("xy", () => { testRect(50, 40); }));
  flange(30, base.endEdges(0));
  return base;
}

function onlyPattern(scene: Scene): FlatPattern {
  const parts = FlatPatterns.of(scene);
  expect(parts).toHaveLength(1);
  expect(parts[0].error).toBeNull();
  return parts[0].pattern!;
}

function dxfOf(scene: Scene, layers?: FlatLayerOverrides): DxfFile {
  const result = FileExport.exportFlat(onlyPattern(scene), { format: 'dxf', unit: 'mm', layers }, 'l-flat.dxf');
  return DxfOracle.parse(result.data as string);
}

function entitiesOf(file: DxfFile): DxfObject[] {
  return DxfOracle.section(file, 'ENTITIES').objects;
}

function onLayer(file: DxfFile, layer: string): DxfObject[] {
  return entitiesOf(file).filter(entity => DxfOracle.first(entity, 8) === layer);
}

function layerTable(file: DxfFile): { name: string; color: number; linetype: string }[] {
  return DxfOracle.tables(file).get('LAYER')!.entries.map(entry => ({
    name: DxfOracle.first(entry, 2)!,
    color: DxfOracle.number(entry, 62),
    linetype: DxfOracle.first(entry, 6)!,
  }));
}

function linetypes(file: DxfFile): string[] {
  return DxfOracle.tables(file).get('LTYPE')!.entries.map(entry => DxfOracle.first(entry, 2)!);
}

/** The x and y extents of entities, sampled. */
function extentOf(entities: DxfObject[]): { width: number; height: number; minX: number; minY: number } {
  const points = entities.flatMap(entity => DxfOracle.sample(entity, 16));
  const xs = points.map(p => p.x);
  const ys = points.map(p => p.y);
  return { width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys), minX: Math.min(...xs), minY: Math.min(...ys) };
}

/** Whether the line segments, joined end to end, close into one loop. */
function closesIntoOneLoop(entities: DxfObject[]): boolean {
  const ends = entities.map(entity => {
    const points = DxfOracle.sample(entity, 1);
    return [points[0], points[points.length - 1]];
  });
  const key = (p: { x: number; y: number }) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`;
  const degree = new Map<string, number>();
  for (const [a, b] of ends) {
    degree.set(key(a), (degree.get(key(a)) ?? 0) + 1);
    degree.set(key(b), (degree.get(key(b)) ?? 0) + 1);
  }
  if ([...degree.values()].some(count => count !== 2)) {
    return false;
  }
  // One connected loop: walk it.
  const seen = new Set<number>([0]);
  let at = key(ends[0][1]);
  for (let steps = 0; steps < ends.length; steps++) {
    const next = ends.findIndex((pair, i) => !seen.has(i) && (key(pair[0]) === at || key(pair[1]) === at));
    if (next < 0) {
      break;
    }
    seen.add(next);
    at = key(ends[next][0]) === at ? key(ends[next][1]) : key(ends[next][0]);
  }
  return seen.size === ends.length;
}

describe("flat pattern export", () => {
  setupOC();
  afterAll(() => FlatPattern.clearCache());

  describe("an L → DXF", () => {
    it("the outline on OUTER closes into one loop; one LINE on BEND_UP; the size is 76.555 × 40; mm declared; the LAYER table carries each default", () => {
      lPart();
      const file = dxfOf(render());
      const outer = onLayer(file, 'OUTER');
      expect(outer.length).toBe(4);
      expect(closesIntoOneLoop(outer)).toBe(true);
      const size = extentOf(outer);
      expect(L_WIDTH).toBeCloseTo(76.555, 3);
      expect(size.width).toBeCloseTo(L_WIDTH, 6);
      expect(size.height).toBeCloseTo(L_HEIGHT, 6);
      // Placed by its lower-left corner.
      expect(size.minX).toBeCloseTo(0, 9);
      expect(size.minY).toBeCloseTo(0, 9);
      const up = onLayer(file, 'BEND_UP');
      expect(up.map(entity => entity.type)).toEqual(['LINE']);
      expect(extentOf(up).height).toBeCloseTo(40, 6);
      // The bend line is half the allowance past the base's 46: across from the flange side or the base side.
      const x = Number(DxfOracle.first(up[0], 10));
      const half = 46 + BendMath.allowance(90, R, K, T) / 2;
      expect([x, L_WIDTH - x].some(value => Math.abs(value - half) < 1e-6)).toBe(true);
      expect(onLayer(file, 'BEND_DOWN')).toEqual([]);
      expect(DxfOracle.headerVariable(file, '$INSUNITS')[0].value).toBe('4');
      expect(layerTable(file)).toEqual([
        { name: '0', color: 7, linetype: 'Continuous' },
        { name: 'OUTER', color: 7, linetype: 'Continuous' },
        { name: 'BEND_UP', color: 5, linetype: 'DASHED' },
      ]);
      expect(linetypes(file)).toEqual(['ByBlock', 'ByLayer', 'Continuous', 'DASHED']);
      // Entities leave colour and line type to their layer.
      expect(entitiesOf(file).every(entity => DxfOracle.first(entity, 62) === undefined && DxfOracle.first(entity, 6) === undefined)).toBe(true);
    });

    it("the extents, when switched on, run across the strip: the bend's allowance apart, on BEND_EXTENT, grey", () => {
      lPart();
      const file = dxfOf(render(), { 'bend-extent': { export: true } });
      const extents = onLayer(file, 'BEND_EXTENT');
      expect(extents).toHaveLength(2);
      const xs = extents.map(entity => Number(DxfOracle.first(entity, 10))).sort((a, b) => a - b);
      expect(xs[1] - xs[0]).toBeCloseTo(BendMath.allowance(90, R, K, T), 9);
      expect(layerTable(file)).toContainEqual({ name: 'BEND_EXTENT', color: 8, linetype: 'Continuous' });
    });
  });

  it("an L with a hole → DXF: the hole on INNER, the outline on OUTER", () => {
    lPart();
    sketch("xy", () => { circle([20, 20], 10); });
    extrude(20).symmetric().remove();
    const file = dxfOf(render());
    const inner = onLayer(file, 'INNER');
    expect(inner.map(entity => entity.type)).toEqual(['CIRCLE']);
    expect(Number(DxfOracle.first(inner[0], 40))).toBeCloseTo(5, 9);
    expect(closesIntoOneLoop(onLayer(file, 'OUTER'))).toBe(true);
    expect(layerTable(file).map(layer => layer.name)).toEqual(['0', 'OUTER', 'INNER', 'BEND_UP']);
  });

  it("a hole across a bend: one closed loop on INNER, its part on the bend written as a spline, unrolled at the neutral radius", () => {
    // The L's wall stands on x 48..50; its bend turns about (46, 4) in the
    // xz plane, R 2 inside, 4 outside. A hole of diameter 4 drilled along x
    // at z 4.5 cuts the wall from z 4 to 6.5 and the bend from z 4 down to 2.5.
    lPart();
    sketch("yz", () => { circle([20, 4.5], 4); });
    extrude(200).symmetric().remove();
    const file = dxfOf(render());
    const inner = onLayer(file, 'INNER');
    expect(inner.map(entity => entity.type).sort()).toEqual(['ARC', 'SPLINE']);
    expect(closesIntoOneLoop(inner)).toBe(true);
    expect(closesIntoOneLoop(onLayer(file, 'OUTER'))).toBe(true);
    // Across the strip: 2.5 on the wall, then the bend's outside face from 0
    // to asin(1.5 / 4) of its 90°, laid out as that share of the allowance.
    const onBend = Math.asin(1.5 / 4) / (Math.PI / 2) * BendMath.allowance(90, R, K, T);
    const extent = extentOf(inner);
    expect(extent.width).toBeCloseTo(2.5 + onBend, 3);
    expect(extent.height).toBeCloseTo(4, 2);
    // The wall's straight run is 30 − 4 = 26 from its free edge, at x 0.
    expect(extent.minX).toBeCloseTo(26 - 2.5, 6);
  });

  it("→ SVG: one group per layer with its kinds as class, the ACI colours as strokes, dashes for the bend lines, the size in mm", () => {
    lPart();
    const pattern = onlyPattern(render());
    const svg = FileExport.exportFlat(pattern, { format: 'svg', unit: 'mm', layers: { 'bend-extent': { export: true } } }, 'l-flat.svg');
    const file = SvgOracle.parse(svg.data as string);
    expect(file.title).toBe('Flat pattern');
    expect(file.groups.map(group => group.id)).toEqual(['BEND_EXTENT', 'BEND_UP', 'OUTER']);
    const outer = SvgOracle.group(file, 'OUTER');
    expect(outer.attributes).toMatchObject({ class: 'outer', 'inkscape:label': 'OUTER', stroke: '#000000', 'stroke-width': '0.25' });
    expect(outer.attributes['stroke-dasharray']).toBeUndefined();
    const up = SvgOracle.group(file, 'BEND_UP');
    expect(up.attributes).toMatchObject({ class: 'bend-up', stroke: '#0000ff', 'stroke-dasharray': '3 1' });
    expect(SvgOracle.group(file, 'BEND_EXTENT').attributes).toMatchObject({ stroke: '#808080', 'stroke-width': '0.125' });
    // The page: the flat and a 5 mm margin each side.
    expect(parseFloat(file.attributes.width)).toBeCloseTo(L_WIDTH + 10, 6);
    expect(parseFloat(file.attributes.height)).toBeCloseTo(L_HEIGHT + 10, 6);
  });

  it("a kind switched off: its layer and entities are absent", () => {
    lPart();
    const file = dxfOf(render(), { 'bend-up': { export: false } });
    expect(onLayer(file, 'BEND_UP')).toEqual([]);
    expect(layerTable(file).map(layer => layer.name)).toEqual(['0', 'OUTER']);
    expect(linetypes(file)).not.toContain('DASHED');
  });

  it("a workshop's table: outline and cut-outs magenta on CUT, bends blue dashed on BEND, renamed; the LTYPE defined", () => {
    lPart();
    sketch("xy", () => { circle([20, 20], 10); });
    extrude(20).symmetric().remove();
    const file = dxfOf(render(), {
      'outer': { name: 'CUT', color: 6 },
      'inner': { name: 'CUT_INNER', color: 6 },
      'bend-up': { name: 'BEND', color: 5, lineType: 'dashed' },
      'bend-down': { name: 'BEND_DN', color: 5, lineType: 'chain' },
    });
    expect(layerTable(file)).toEqual([
      { name: '0', color: 7, linetype: 'Continuous' },
      { name: 'CUT', color: 6, linetype: 'Continuous' },
      { name: 'CUT_INNER', color: 6, linetype: 'Continuous' },
      { name: 'BEND', color: 5, linetype: 'DASHED' },
    ]);
    expect(onLayer(file, 'CUT')).toHaveLength(4);
    expect(onLayer(file, 'CUT_INNER')).toHaveLength(1);
    expect(onLayer(file, 'BEND')).toHaveLength(1);
    const dashed = DxfOracle.tables(file).get('LTYPE')!.entries.find(entry => DxfOracle.first(entry, 2) === 'DASHED')!;
    expect(DxfOracle.all(dashed, 49).map(Number)).toEqual([12.7, -6.35]);
  });

  it("two kinds on one layer name: one LAYER entry with the first row's style", () => {
    lPart();
    sketch("xy", () => { circle([20, 20], 10); });
    extrude(20).symmetric().remove();
    const file = dxfOf(render(), { outer: { name: 'CUT', color: 6 }, inner: { name: 'cut', color: 3, lineType: 'chain' } });
    expect(layerTable(file).filter(layer => layer.name.toUpperCase() === 'CUT')).toEqual([{ name: 'CUT', color: 6, linetype: 'Continuous' }]);
    expect(onLayer(file, 'CUT')).toHaveLength(5);
    expect(linetypes(file)).not.toContain('CENTER');
  });

  it("a layer named 0 is written on layer 0 with its style", () => {
    lPart();
    const file = dxfOf(render(), { outer: { name: '0', color: 6 } });
    expect(layerTable(file)[0]).toEqual({ name: '0', color: 6, linetype: 'Continuous' });
    expect(layerTable(file).filter(layer => layer.name === '0')).toHaveLength(1);
    expect(onLayer(file, '0')).toHaveLength(4);
  });

  it("a chain line type is the CENTER pattern", () => {
    lPart();
    const file = dxfOf(render(), { 'bend-up': { lineType: 'chain' } });
    const center = DxfOracle.tables(file).get('LTYPE')!.entries.find(entry => DxfOracle.first(entry, 2) === 'CENTER')!;
    expect(DxfOracle.all(center, 49).map(Number)).toEqual([31.75, -6.35, 6.35, -6.35]);
    expect(layerTable(file)).toContainEqual({ name: 'BEND_UP', color: 5, linetype: 'CENTER' });
  });

  it("names the file after the model, and after the part when there are several", () => {
    expect(FileExport.flatFileName('tray', null, 'dxf')).toBe('tray-flat.dxf');
    expect(FileExport.flatFileName('Bracket set', 'Side Panel', 'svg')).toBe('bracket-set-side-panel-flat.svg');
  });

  it("the scene manager exports one part, names the parts when the scene has several and none is asked for", () => {
    lPart();
    tab(sketch("xy", () => { testRect(30, 30, { at: [100, 0] }); })).new();
    const scene = render();
    const manager = getSceneManager();
    const refused = manager.exportFlatPattern(scene, { format: 'dxf', baseName: 'model' });
    expect(refused).toMatchObject({ ok: false, status: 400 });
    expect((refused as { parts: string[] }).parts).toHaveLength(2);
    const views = manager.flatPatterns(scene);
    const first = manager.exportFlatPattern(scene, { format: 'dxf', baseName: 'model', part: views[0].shapeId });
    expect(first).toMatchObject({ ok: true });
    expect((first as { fileName: string }).fileName).toMatch(/^model-.+-flat\.dxf$/);
  });
});
