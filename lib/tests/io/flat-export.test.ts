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
import { viewerFaceIndex } from "../helpers/sheet-metal-fixtures.js";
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

  it("names a set of files, one a part, no two alike: a name one part alone makes is as it was", () => {
    expect(FileExport.flatFileNames('tray', ['Tray'], 'dxf')).toEqual(['tray-flat.dxf']);
    expect(FileExport.flatFileNames('two', ['L bracket', 'U channel'], 'svg')).toEqual(['two-l-bracket-flat.svg', 'two-u-channel-flat.svg']);
    // One part's three bodies, and a part whose own name is the number the second would take.
    expect(FileExport.flatFileNames('kit', ['Plate', 'Plate', 'Plate', 'Plate 2'], 'dxf'))
      .toEqual(['kit-plate-flat.dxf', 'kit-plate-3-flat.dxf', 'kit-plate-4-flat.dxf', 'kit-plate-2-flat.dxf']);
    // Names that are one once cleaned up, by their separators or their case.
    expect(FileExport.flatFileNames('kit', ['Side panel', 'side-panel', 'SIDE PANEL'], 'svg'))
      .toEqual(['kit-side-panel-flat.svg', 'kit-side-panel-2-flat.svg', 'kit-side-panel-3-flat.svg']);
    // Names with nothing a file name keeps, beside a part named with the number alone.
    expect(FileExport.flatFileNames('kit', ['板', '盤', '2'], 'svg')).toEqual(['kit-flat.svg', 'kit-3-flat.svg', 'kit-2-flat.svg']);
  });

  describe("the face on the bench, asked with the export", () => {
    /** A handed part: a tab 100 × 60 with a flange 20 high on its short edge and one 35 high on the long edge beside it, mitred where they meet. */
    function handedPart() {
      sheetMetal(2);
      const base = tab(sketch("xy", () => { testRect(100, 60); })) as Chain;
      flange(20, base.endEdges(0));
      flange(35, base.endEdges(1));
    }
    const pointsOf = (entities: DxfObject[]) => entities.flatMap(entity => DxfOracle.sample(entity, 4));
    /** Whether the two point sets cover each other, `map` applied to the first. */
    function sameAfter(first: { x: number; y: number }[], second: { x: number; y: number }[], map: (p: { x: number; y: number }) => { x: number; y: number }): boolean {
      const near = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.abs(p.x - q.x) < 1e-3 && Math.abs(p.y - q.y) < 1e-3;
      const moved = first.map(map);
      return moved.every(p => second.some(q => near(p, q))) && second.every(q => moved.some(p => near(p, q)));
    }
    /** The area a closed loop of straight segments encloses, whatever order they come in. */
    function loopArea(entities: DxfObject[]): number {
      const segments = entities.map(entity => DxfOracle.sample(entity, 1)).map(points => [points[0], points[points.length - 1]]);
      const key = (p: { x: number; y: number }) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`;
      const ring = [segments[0][0], segments[0][1]];
      const used = new Set([0]);
      while (used.size < segments.length) {
        const at = key(ring[ring.length - 1]);
        const next = segments.findIndex((pair, i) => !used.has(i) && (key(pair[0]) === at || key(pair[1]) === at));
        used.add(next);
        ring.push(key(segments[next][0]) === at ? segments[next][1] : segments[next][0]);
      }
      let twice = 0;
      for (let i = 0; i + 1 < ring.length; i++) {
        twice += ring[i].x * ring[i + 1].y - ring[i + 1].x * ring[i].y;
      }
      return Math.abs(twice) / 2;
    }

    it("the other face of the fixed wall: the drawing is the default one in a mirror, the bend layers changed over, the area the same", () => {
      handedPart();
      const scene = render();
      const manager = getSceneManager();
      const [part] = FlatPatterns.of(scene);
      const top = viewerFaceIndex(part.solid, part.model.walls[0].facesB[0]);
      const standard = manager.exportFlatPattern(scene, { format: 'dxf', baseName: 'model' });
      const turned = manager.exportFlatPattern(scene, { format: 'dxf', baseName: 'model', fixed: { face: top } });
      expect([standard.ok, turned.ok]).toEqual([true, true]);
      const [a, b] = [standard, turned].map(result => DxfOracle.parse((result as { data: string }).data));
      // The tab's sketch face down: both flanges rise toward the viewer. Its top face down: both fold away.
      expect([onLayer(a, 'BEND_UP').length, onLayer(a, 'BEND_DOWN').length]).toEqual([2, 0]);
      expect([onLayer(b, 'BEND_UP').length, onLayer(b, 'BEND_DOWN').length]).toEqual([0, 2]);
      expect(layerTable(a).map(layer => layer.name)).toContain('BEND_UP');
      expect(layerTable(b).map(layer => layer.name)).toContain('BEND_DOWN');
      const [outerA, outerB] = [onLayer(a, 'OUTER'), onLayer(b, 'OUTER')];
      expect(closesIntoOneLoop(outerA)).toBe(true);
      expect(closesIntoOneLoop(outerB)).toBe(true);
      const size = extentOf(outerA);
      expect(extentOf(outerB)).toMatchObject({ width: expect.closeTo(size.width, 4), height: expect.closeTo(size.height, 4) });
      // The same outline seen in a mirror — across or upside down — and not the outline itself, nor turned half round.
      const [pa, pb] = [pointsOf(outerA), pointsOf(outerB)];
      const across = sameAfter(pa, pb, p => ({ x: size.width - p.x, y: p.y }));
      const upsideDown = sameAfter(pa, pb, p => ({ x: p.x, y: size.height - p.y }));
      expect(across || upsideDown).toBe(true);
      expect(sameAfter(pa, pb, p => p)).toBe(false);
      expect(sameAfter(pa, pb, p => ({ x: size.width - p.x, y: size.height - p.y }))).toBe(false);
      expect(loopArea(outerB)).toBeCloseTo(loopArea(outerA), 4);
      // The bend lines are the same lines in that mirror.
      const bendsA = pointsOf(onLayer(a, 'BEND_UP'));
      const bendsB = pointsOf(onLayer(b, 'BEND_DOWN'));
      expect(sameAfter(bendsA, bendsB, across ? p => ({ x: size.width - p.x, y: p.y }) : p => ({ x: p.x, y: size.height - p.y }))).toBe(true);
    });

    it("the face as a flat pattern's answer names it gives the file its pick gave", () => {
      handedPart();
      const scene = render();
      scene.getAllSceneObjects().filter(o => o.getType() === 'flange').forEach((o, i) => o.setSourceLocation({ filePath: '/ws/part.fluid.js', line: 5 + i, column: 1 }));
      const manager = getSceneManager();
      const [part] = FlatPatterns.of(scene);
      const face = viewerFaceIndex(part.solid, part.model.walls[2].facesB[0]);
      const [view] = manager.flatPatterns(scene, [{ face }]);
      expect(view.fixed.face).toEqual({ statement: { filePath: '/ws/part.fluid.js', line: 6, column: 1 }, wall: 0, side: 'b' });
      const picked = manager.exportFlatPattern(scene, { format: 'dxf', baseName: 'model', fixed: { face } });
      const named = manager.exportFlatPattern(scene, { format: 'dxf', baseName: 'model', fixed: view.fixed.face! });
      expect((named as { data: string }).data).toBe((picked as { data: string }).data);
      expect((named as { data: string }).data).not.toBe((manager.exportFlatPattern(scene, { format: 'dxf', baseName: 'model' }) as { data: string }).data);
    });

    it("refuses a face that is no wall's, a face the part does not have, and a named face that is on the part no more", () => {
      handedPart();
      const scene = render();
      const manager = getSceneManager();
      const [part] = FlatPatterns.of(scene);
      const onBend = manager.exportFlatPattern(scene, { format: 'dxf', baseName: 'model', fixed: { face: viewerFaceIndex(part.solid, part.model.bends[0].facesA[0]) } });
      expect(onBend).toEqual({ ok: false, status: 422, reason: "This face is a bend, not a flat wall.\nHint: Pick the top or bottom face of a wall." });
      const past = manager.exportFlatPattern(scene, { format: 'dxf', baseName: 'model', fixed: { face: 400 } });
      expect(past).toMatchObject({ ok: false, status: 400 });
      expect((past as { reason: string }).reason).toMatch(/^Face 400 is not a face of Tab 1: it has \d+ faces/);
      const gone = manager.exportFlatPattern(scene, {
        format: 'dxf', baseName: 'model', fixed: { statement: { filePath: '/ws/part.fluid.js', line: 40, column: 1 }, wall: 0, side: 'a' },
      });
      expect(gone).toEqual({
        ok: false, status: 422,
        reason: "The face chosen to lie on the bench is not on Tab 1 any more. Choose it again, or leave it out to unfold about the first wall.",
      });
    });

    it("with several parts the face is on the part exported", () => {
      handedPart();
      const second = tab(sketch("xy", () => { testRect(40, 30, { at: [200, 0] }); })).new() as Chain;
      flange(10, second.endEdges(0));
      const scene = render();
      const manager = getSceneManager();
      const parts = FlatPatterns.of(scene);
      const small = parts.find(part => part.model.walls.length === 2)!;
      const face = viewerFaceIndex(small.solid, small.model.walls[0].facesB[0]);
      const turned = manager.exportFlatPattern(scene, { format: 'dxf', baseName: 'model', part: small.solid.id, fixed: { face } });
      expect(turned).toMatchObject({ ok: true, part: small.label });
      const file = DxfOracle.parse((turned as { data: string }).data);
      expect([onLayer(file, 'BEND_UP').length, onLayer(file, 'BEND_DOWN').length]).toEqual([0, 1]);
      // The other part's flat is not touched by it.
      const big = parts.find(part => part.model.walls.length === 3)!;
      const other = DxfOracle.parse((manager.exportFlatPattern(scene, { format: 'dxf', baseName: 'model', part: big.solid.id }) as { data: string }).data);
      expect([onLayer(other, 'BEND_UP').length, onLayer(other, 'BEND_DOWN').length]).toEqual([2, 0]);
    });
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
