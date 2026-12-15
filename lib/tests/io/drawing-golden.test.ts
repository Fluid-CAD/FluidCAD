import { describe, it, expect, afterAll } from "vitest";
import { setupOC, render } from "../setup.js";
import { getSceneManager } from "../../scene-manager.js";
import sheetMetal from "../../core/sheet-metal/sheet-metal.js";
import tab from "../../core/sheet-metal/tab.js";
import flange from "../../core/sheet-metal/flange.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import select from "../../core/select.js";
import fillet from "../../core/fillet.js";
import { circle } from "../../core/2d/index.js";
import { edge } from "../../filters/index.js";
import { FlatPattern } from "../../oc/sheet-metal/flat-pattern.js";
import { FlatPatterns } from "../../features/sheet-metal/flat-pattern-service.js";
import { FileExport } from "../../io/file-export.js";
import type { FlatExportOptions } from "../../io/file-export.js";
import { Curves, DRAWING_LAYERS, DrawingCleanup, DrawingExport, DxfWriter, FlatLayers, SvgWriter } from "../../io/drawing/index.js";
import type { Drawing2D, DrawingEntity, DrawingLayer } from "../../io/drawing/index.js";
import type { FlatLayerOverrides } from "../../io/drawing/flat-layers.js";
import type { Scene } from "../../rendering/scene.js";
import { testRect } from "../helpers/profiles.js";
import { viewerFaceIndex } from "../helpers/sheet-metal-fixtures.js";
import { drawnSolids } from "./helpers.js";

// The writers' bytes for the flat patterns and model views the export tests
// build, held as golden files: a change to how layers are ordered, merged,
// named or styled that moves a single byte of an existing drawing fails here.
// Regenerate with `npx vitest run lib/tests/io/drawing-golden.test.ts -u`
// only when a change to the output is meant.

/** DXF lines end in CRLF; the golden files are kept with plain newlines. */
const dxf = (text: string) => text.replace(/\r\n/g, '\n');

const golden = (name: string) => `./drawing/golden/${name}`;

/** The L of the flat export tests: a tab 50 × 40, a flange 30 high on its short edge. */
function lPart(): void {
  sheetMetal(2);
  const base = tab(sketch("xy", () => { testRect(50, 40); })) as any;
  flange(30, base.endEdges(0));
}

/** The L with a hole through its base. */
function lWithHole(): void {
  lPart();
  sketch("xy", () => { circle([20, 20], 10); });
  extrude(20).symmetric().remove();
}

/** The L with a hole drilled across its bend: an arc and a spline on INNER. */
function lWithHoleAcrossBend(): void {
  lPart();
  sketch("yz", () => { circle([20, 4.5], 4); });
  extrude(200).symmetric().remove();
}

/** A tab 100 × 60 with flanges on two edges that meet: bend lines up or down by the face on the bench. */
function handedPart(): void {
  sheetMetal(2);
  const base = tab(sketch("xy", () => { testRect(100, 60); })) as any;
  flange(20, base.endEdges(0));
  flange(35, base.endEdges(1));
}

function onlyPattern(scene: Scene): FlatPattern {
  const parts = FlatPatterns.of(scene);
  expect(parts).toHaveLength(1);
  expect(parts[0].error).toBeNull();
  return parts[0].pattern!;
}

function flat(scene: Scene, format: 'dxf' | 'svg', layers?: FlatLayerOverrides): string {
  const options: FlatExportOptions = { format, unit: 'mm', layers };
  const data = FileExport.exportFlat(onlyPattern(scene), options, `flat.${format}`).data as string;
  return format === 'dxf' ? dxf(data) : data;
}

/** Every kind of line on, the extents included. */
const ALL_ON: FlatLayerOverrides = { 'bend-extent': { export: true } };

/** A workshop's table: renamed layers, two kinds sharing one, a chain line type. */
const WORKSHOP: FlatLayerOverrides = {
  'outer': { name: 'CUT', color: 6 },
  'inner': { name: 'cut', color: 3, lineType: 'chain' },
  'bend-up': { name: 'BEND', color: 5, lineType: 'dashed' },
  'bend-down': { name: 'BEND_DN', color: 5, lineType: 'chain' },
  'bend-extent': { name: '0', color: 8, export: true },
};

describe("golden files — flat patterns", () => {
  setupOC();
  afterAll(() => FlatPattern.clearCache());

  it("the L, every kind of line on", async () => {
    lPart();
    const scene = render();
    await expect(flat(scene, 'dxf', ALL_ON)).toMatchFileSnapshot(golden('flat-l.dxf'));
    await expect(flat(scene, 'svg', ALL_ON)).toMatchFileSnapshot(golden('flat-l.svg'));
  });

  it("the L with a hole, the default table", async () => {
    lWithHole();
    const scene = render();
    await expect(flat(scene, 'dxf')).toMatchFileSnapshot(golden('flat-l-hole.dxf'));
    await expect(flat(scene, 'svg')).toMatchFileSnapshot(golden('flat-l-hole.svg'));
  });

  it("the L with a hole, a workshop's table", async () => {
    lWithHole();
    const scene = render();
    await expect(flat(scene, 'dxf', WORKSHOP)).toMatchFileSnapshot(golden('flat-l-hole-workshop.dxf'));
    await expect(flat(scene, 'svg', WORKSHOP)).toMatchFileSnapshot(golden('flat-l-hole-workshop.svg'));
  });

  it("the L with a hole across its bend", async () => {
    lWithHoleAcrossBend();
    const scene = render();
    await expect(flat(scene, 'dxf', ALL_ON)).toMatchFileSnapshot(golden('flat-l-bend-hole.dxf'));
    await expect(flat(scene, 'svg', ALL_ON)).toMatchFileSnapshot(golden('flat-l-bend-hole.svg'));
  });

  it("the handed part, on either face of its first wall", async () => {
    handedPart();
    const scene = render();
    const manager = getSceneManager();
    const [part] = FlatPatterns.of(scene);
    const top = viewerFaceIndex(part.solid, part.model.walls[0].facesB[0]);
    const standard = manager.exportFlatPattern(scene, { format: 'dxf', baseName: 'model' }) as { data: string };
    const turned = manager.exportFlatPattern(scene, { format: 'svg', baseName: 'model', fixed: { face: top } }) as { data: string };
    await expect(dxf(standard.data)).toMatchFileSnapshot(golden('flat-handed.dxf'));
    await expect(turned.data).toMatchFileSnapshot(golden('flat-handed-turned.svg'));
  });
});

describe("golden files — model views", () => {
  setupOC();

  /** A 40 × 30 × 10 plate, its vertical edges filleted, a hole through it. */
  function filletedPlateWithHole(): Drawing2D[] {
    sketch("xy", () => { testRect(40, 30); });
    extrude(10);
    select(edge().verticalTo("xy"));
    fillet(4);
    sketch("xy", () => { circle([20, 15], 10); });
    extrude(30).symmetric().remove();
    const shapes = drawnSolids(render()).map(solid => solid.getShape());
    expect(shapes).toHaveLength(1);
    return [
      DrawingExport.fromShapes(shapes, { unit: 'mm', plane: 'front', hiddenLines: true, tangentEdges: true }),
      DrawingExport.fromShapes(shapes, { unit: 'mm', plane: 'top', tangentEdges: true }),
    ];
  }

  it("a filleted plate with a hole, front with hidden and tangent edges, and top", async () => {
    const [front, top] = filletedPlateWithHole();
    expect(new Set(front.entities.map(e => e.layer))).toEqual(new Set(['visible', 'tangent', 'hidden']));
    await expect(dxf(DxfWriter.write(front))).toMatchFileSnapshot(golden('model-fillet-front.dxf'));
    await expect(SvgWriter.write(front, { title: 'Front view' })).toMatchFileSnapshot(golden('model-fillet-front.svg'));
    await expect(dxf(DxfWriter.write(top))).toMatchFileSnapshot(golden('model-fillet-top.dxf'));
    await expect(SvgWriter.write(top, { title: 'Top view' })).toMatchFileSnapshot(golden('model-fillet-top.svg'));
  });
});

describe("golden files — every built-in layer at once", () => {
  /**
   * Curves on all eight built-in kinds, some lying on others: what the
   * cleanup merges by priority (a stretch under a higher layer goes, what
   * runs past it stays) and the writers order by layer.
   */
  function crowded(): DrawingEntity[] {
    const line = (layer: DrawingLayer, ax: number, ay: number, bx: number, by: number): DrawingEntity =>
      ({ layer, curve: { kind: 'line', a: { x: ax, y: ay }, b: { x: bx, y: by } } });
    const entities: DrawingEntity[] = [
      line('visible', 0, 0, 40, 0),
      line('tangent', 10, 0, 30, 0),
      line('hidden', 40, 0, 40, 20),
      line('outer', 40, 20, 0, 20),
      line('inner', 0, 20, 0, 0),
      { layer: 'bend-up', curve: { kind: 'circle', center: { x: 20, y: 10 }, radius: 5 } },
      { layer: 'bend-down', curve: { kind: 'arc', center: { x: 20, y: 10 }, radius: 5, start: 0.5, end: 2.5 } },
      { layer: 'bend-down', curve: { kind: 'arc', center: { x: 20, y: 10 }, radius: 7, start: 0.5, end: 2.5 } },
      line('bend-extent', 5, 0, 5, 20),
      line('bend-extent', 30, 0, 45, 0),
      line('visible', 35, 0, 35, 20),
      line('outer', 35, 0, 35, 20),
      { layer: 'tangent', curve: { kind: 'ellipse', center: { x: 10, y: 10 }, major: { x: 3, y: 0 }, ratio: 0.5, start: 0, end: 2 * Math.PI } },
      {
        layer: 'hidden',
        curve: { kind: 'bspline', degree: 3, knots: [0, 0, 0, 0, 1, 1, 1, 1], poles: [{ x: 25, y: 2 }, { x: 28, y: 8 }, { x: 32, y: 4 }, { x: 36, y: 12 }] },
      },
      { layer: 'outer', curve: { kind: 'polyline', points: [{ x: 2, y: 2 }, { x: 4, y: 3 }, { x: 3, y: 6 }], closed: false } },
      line('bend-up', 12, 4, 16, 4),
      line('bend-down', 12, 16, 16, 16),
    ];
    // Every layer's curves also given again on the layer after it, which yields to it.
    const echoes = entities.map((entity) => ({
      layer: DRAWING_LAYERS[(DRAWING_LAYERS.indexOf(entity.layer) + 1) % DRAWING_LAYERS.length],
      curve: entity.curve,
    })).filter((echo) => echo.layer !== 'visible');
    return [...entities, ...echoes];
  }

  function drawingOf(styled: boolean): Drawing2D {
    const tolerance = Curves.tolerance('mm', 1e-5);
    const entities = DrawingCleanup.run(crowded(), tolerance);
    const drawing: Drawing2D = { unit: 'mm', entities, bounds: Curves.boundsOf(entities), warnings: [] };
    if (styled) {
      drawing.styles = FlatLayers.styles(FlatLayers.resolve(ALL_ON));
    }
    return drawing;
  }

  it("unstyled: each kind a layer of its own", async () => {
    const drawing = drawingOf(false);
    await expect(dxf(DxfWriter.write(drawing))).toMatchFileSnapshot(golden('layers-plain.dxf'));
    await expect(SvgWriter.write(drawing)).toMatchFileSnapshot(golden('layers-plain.svg'));
  });

  it("the flat kinds styled by the flat pattern's table", async () => {
    const drawing = drawingOf(true);
    await expect(dxf(DxfWriter.write(drawing))).toMatchFileSnapshot(golden('layers-styled.dxf'));
    await expect(SvgWriter.write(drawing)).toMatchFileSnapshot(golden('layers-styled.svg'));
  });
});
