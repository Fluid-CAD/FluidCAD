import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { JSDOM } from "jsdom";
import { setupOC, render } from "../setup.js";
import { getOC } from "../../oc/init.js";
import { EdgeQuery } from "../../oc/edge-query.js";
import { DrawingExport, Sheets, SvgWriter } from "../../io/drawing/index.js";
import type { Drawing2D, DrawingEntity, DrawingView, Sheet, SheetView, Vec2, Vec3, ViewScale } from "../../io/drawing/index.js";
import { drawnSolids } from "./helpers.js";
import { runFluid } from "../helpers/run-fluid.js";
import type { Solid } from "../../common/solid.js";
import type { Edge } from "../../common/edge.js";
import { SvgOracle } from "./drawing/svg-oracle.js";

// Phase 0's exit, as tests: a part → front, top, right and isometric views
// on an A3 sheet at a given scale, written as one SVG page, in which any
// curve names the model edge it came from. The pages are held as golden
// files beside the single-drawing ones; regenerate with
// `npx vitest run lib/tests/io/drawing-sheet.test.ts -u` only when a change
// to the output is meant.

const golden = (name: string) => `./drawing/golden/${name}`;

const EXAMPLE = (name: string) => fileURLToPath(new URL(`../../../website/docs/tutorials/_examples/${name}.js`, import.meta.url));

function tutorialPart(name: string): Solid[] {
  const code = readFileSync(EXAMPLE(name), "utf8").replace(/^\s*import\s[\s\S]*?from\s+['"][^'"]+['"]\s*;?\s*$/gm, "");
  runFluid(code);
  return drawnSolids(render());
}

/** One written curve of a sheet: its element, the entity it says it is, and points along it on the page. */
type Written = { tag: string; attributes: Record<string, string>; entity: number; layer: string; points: Vec2[] };

/** One view of a written sheet, read back from the page alone. */
type WrittenView = {
  id: string;
  scale: string;
  /** Where the model's origin is on the page, in SVG coordinates (Y down). */
  origin: Vec2;
  factor: number;
  layers: { id: string; attributes: Record<string, string>; curves: Written[] }[];
  curves: Written[];
};

type Page = { width: string; height: string; viewBox: string; title: string; views: WrittenView[] };

/** The page as any reader of the format sees it: a real XML parser, paths by the SVG grammar. */
function read(svg: string): Page {
  const root = new JSDOM(svg, { contentType: 'image/svg+xml' }).window.document.documentElement;
  const attributesOf = (element: any): Record<string, string> =>
    Object.fromEntries((Array.from(element.attributes) as any[]).map((a) => [a.name, a.value]));
  const pageHeight = Number(root.getAttribute('viewBox')!.split(' ')[3]);
  const views: WrittenView[] = [];
  for (const group of (Array.from(root.children) as any[]).filter((c) => c.localName === 'g')) {
    const [x, y] = group.getAttribute('data-at')!.split(' ').map(Number);
    const layers = (Array.from(group.children) as any[]).map((layer) => {
      expect(layer.localName).toBe('g');
      const curves = (Array.from(layer.children) as any[]).map((element): Written => {
        const attributes = attributesOf(element);
        let points: Vec2[];
        if (element.localName === 'circle') {
          const [cx, cy, r] = [attributes.cx, attributes.cy, attributes.r].map(Number);
          points = Array.from({ length: 64 }, (_, i) => ({ x: cx + r * Math.cos((i * Math.PI) / 32), y: cy + r * Math.sin((i * Math.PI) / 32) }));
        } else {
          expect(element.localName).toBe('path');
          points = SvgOracle.segments(attributes.d).flatMap((segment) => SvgOracle.sample(segment, 32));
        }
        return { tag: element.localName, attributes, entity: Number(attributes['data-entity']), layer: attributes['data-layer'], points };
      });
      return { id: layer.getAttribute('id')!, attributes: attributesOf(layer), curves };
    });
    views.push({
      id: group.getAttribute('data-view')!,
      scale: group.getAttribute('data-scale')!,
      origin: { x, y: pageHeight - y },
      factor: Number(group.getAttribute('data-factor')),
      layers,
      curves: layers.flatMap((layer) => layer.curves),
    });
  }
  return {
    width: root.getAttribute('width')!,
    height: root.getAttribute('height')!,
    viewBox: root.getAttribute('viewBox')!,
    title: root.querySelector('title')!.textContent!,
    views,
  };
}

function box(points: Vec2[]): { min: Vec2; max: Vec2; width: number; height: number } {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const min = { x: Math.min(...xs), y: Math.min(...ys) };
  const max = { x: Math.max(...xs), y: Math.max(...ys) };
  return { min, max, width: max.x - min.x, height: max.y - min.y };
}

/** A model point where the view's frame draws it, at model size. */
function seen(view: SheetView, p: { x: number; y: number; z: number }): Vec2 {
  const { origin, x, y } = view.view;
  const d: Vec3 = [p.x - origin[0], p.y - origin[1], p.z - origin[2]];
  return { x: d[0] * x[0] + d[1] * x[1] + d[2] * x[2], y: d[0] * y[0] + d[1] * y[1] + d[2] * y[2] };
}

/** A model point on the page (SVG coordinates), worked out from the sheet's data alone. */
function onPage(sheet: Sheet, view: SheetView, p: { x: number; y: number; z: number }): Vec2 {
  const paper = Sheets.toPaper(view, seen(view, p));
  return { x: paper.x, y: sheet.size.height - paper.y };
}

function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

const VIEWS: { id: string; view: DrawingView; at: Vec2 }[] = [
  // Third angle, by hand: the top view above the front view on its X, the right view beside it on its height.
  { id: 'front', view: 'front', at: { x: 40, y: 40 } },
  { id: 'top', view: 'top', at: { x: 40, y: 130 } },
  { id: 'right', view: 'right', at: { x: 170, y: 40 } },
  { id: 'iso', view: 'iso', at: { x: 255, y: 175 } },
];

function sheetOf(drawings: Drawing2D[], scale: ViewScale, name: string): Sheet {
  return {
    name,
    size: Sheets.size('A3'),
    views: VIEWS.map(({ id, view, at }, i) => ({ id, view: Sheets.frame(view), drawing: drawings[i], at, scale })),
  };
}

describe("Sheets — paper, frames and the map of a view onto it", () => {
  const line = (ax: number, ay: number, bx: number, by: number): DrawingEntity =>
    ({ layer: 'visible', curve: { kind: 'line', a: { x: ax, y: ay }, b: { x: bx, y: by } } });
  const drawingOf = (entities: DrawingEntity[], unit: Drawing2D['unit'] = 'mm'): Drawing2D =>
    ({ unit, entities, bounds: { min: { x: 0, y: 0 }, max: { x: 2, y: 1 } }, warnings: [] });

  it("knows the ISO sheets, lying and standing", () => {
    expect(Sheets.size('A3')).toEqual({ width: 420, height: 297 });
    expect(Sheets.size('A4', 'portrait')).toEqual({ width: 210, height: 297 });
    expect(Sheets.size('A0', 'landscape')).toEqual({ width: 1189, height: 841 });
    expect(() => Sheets.size('B5' as 'A4')).toThrow(/Unknown sheet format/);
  });

  it("keeps a view's frame as plain numbers, with its name when it has one", () => {
    expect(Sheets.frame('front')).toEqual({ name: 'front', origin: [0, 0, 0], x: [1, 0, 0], y: [0, 0, 1], normal: [0, -1, 0] });
    const looked = Sheets.frame({ direction: [0, 1, 0], up: [0, 0, 1] });
    expect(looked.name).toBeUndefined();
    expect(looked.x.map((v) => v + 0)).toEqual([1, 0, 0]);
    const iso = Sheets.frame('iso');
    expect(JSON.parse(JSON.stringify(iso))).toEqual(iso);
    expect(iso.normal[0]).toBeCloseTo(1 / Math.sqrt(3), 12);
  });

  it("draws 1:1 at true size whatever the model's unit, and a ratio as a ratio", () => {
    const mm = drawingOf([line(0, 0, 2, 1)]);
    const inch = drawingOf([line(0, 0, 2, 1)], 'in');
    expect(Sheets.factor({ drawing: mm, scale: { paper: 1, model: 1 } })).toBe(1);
    expect(Sheets.factor({ drawing: mm, scale: { paper: 1, model: 2 } })).toBe(0.5);
    expect(Sheets.factor({ drawing: mm, scale: { paper: 2, model: 1 } })).toBe(2);
    expect(Sheets.factor({ drawing: inch, scale: { paper: 1, model: 1 } })).toBe(25.4);
    expect(Sheets.factor({ drawing: inch, scale: { paper: 1, model: 4 } })).toBe(6.35);
    expect(Sheets.scaleText({ paper: 1, model: 2 })).toBe('1:2');
    expect(() => Sheets.factor({ drawing: mm, scale: { paper: 0, model: 1 } })).toThrow(/scale/);
    expect(() => Sheets.factor({ drawing: mm, scale: { paper: 1, model: NaN } })).toThrow(/scale/);
  });

  it("puts the drawing's origin at the view's position, and comes back from the paper", () => {
    const view = { drawing: drawingOf([line(0, 0, 2, 1)], 'in'), scale: { paper: 1, model: 2 }, at: { x: 100, y: 50 } };
    expect(Sheets.toPaper(view, { x: 0, y: 0 })).toEqual({ x: 100, y: 50 });
    expect(Sheets.toPaper(view, { x: 2, y: 1 })).toEqual({ x: 125.4, y: 62.7 });
    const back = Sheets.toDrawing(view, { x: 125.4, y: 62.7 });
    expect(back.x).toBeCloseTo(2, 12);
    expect(back.y).toBeCloseTo(1, 12);
    expect(Sheets.bounds(view)).toEqual({ min: { x: 100, y: 50 }, max: { x: 125.4, y: 62.7 } });
    expect(Sheets.bounds({ ...view, drawing: { unit: 'mm', entities: [], bounds: null, warnings: [] } })).toBeNull();
  });

  it("finds the position that centres a view's box on a point", () => {
    const drawing = drawingOf([line(0, 0, 2, 1)]);
    const scale = { paper: 10, model: 1 };
    const at = Sheets.centred(drawing, scale, { x: 100, y: 100 });
    expect(at).toEqual({ x: 90, y: 95 });
    expect(Sheets.bounds({ drawing, scale, at })).toEqual({ min: { x: 90, y: 95 }, max: { x: 110, y: 105 } });
  });

  it("scales every kind of curve as the kind it is", () => {
    const view = { drawing: drawingOf([]), scale: { paper: 1, model: 2 }, at: { x: 10, y: 20 } };
    expect(Sheets.curve(view, { kind: 'circle', center: { x: 4, y: 6 }, radius: 3 })).toEqual({ kind: 'circle', center: { x: 12, y: 23 }, radius: 1.5 });
    expect(Sheets.curve(view, { kind: 'arc', center: { x: 4, y: 6 }, radius: 3, start: 1, end: 2 }))
      .toEqual({ kind: 'arc', center: { x: 12, y: 23 }, radius: 1.5, start: 1, end: 2 });
    expect(Sheets.curve(view, { kind: 'ellipse', center: { x: 0, y: 0 }, major: { x: 4, y: 2 }, ratio: 0.5, start: 0, end: 1 }))
      .toEqual({ kind: 'ellipse', center: { x: 10, y: 20 }, major: { x: 2, y: 1 }, ratio: 0.5, start: 0, end: 1 });
    const spline = { kind: 'bspline' as const, degree: 1, knots: [0, 0, 1, 1], poles: [{ x: 0, y: 0 }, { x: 2, y: 2 }], weights: [1, 2] };
    expect(Sheets.curve(view, spline)).toEqual({ ...spline, poles: [{ x: 10, y: 20 }, { x: 11, y: 21 }] });
    expect(Sheets.curve(view, { kind: 'polyline', points: [{ x: 2, y: 2 }, { x: 4, y: 0 }], closed: true }))
      .toEqual({ kind: 'polyline', points: [{ x: 11, y: 21 }, { x: 12, y: 20 }], closed: true });
  });

  it("refuses a sheet without a size and a view without a place", () => {
    const view: SheetView = { id: 'a', view: Sheets.frame('top'), drawing: drawingOf([]), at: { x: 0, y: 0 }, scale: { paper: 1, model: 1 } };
    expect(() => Sheets.check({ size: { width: 0, height: 297 }, views: [] })).toThrow(/size/);
    expect(() => Sheets.check({ size: Sheets.size('A4'), views: [{ ...view, at: { x: NaN, y: 0 } }] })).toThrow(/position/);
    expect(() => SvgWriter.writeSheet({ size: Sheets.size('A4'), views: [{ ...view, scale: { paper: -1, model: 1 } }] })).toThrow(/scale/);
    expect(() => SvgWriter.writeSheet({ size: Sheets.size('A4'), views: [view] }, { strokeWidth: 0 })).toThrow(/stroke width/);
  });
});

describe("SvgWriter.writeSheet — a page of placed views", () => {
  const entities: DrawingEntity[] = [
    { layer: 'visible', curve: { kind: 'line', a: { x: 0, y: 0 }, b: { x: 2, y: 0 } } },
    { layer: 'visible', curve: { kind: 'arc', center: { x: 2, y: 0.5 }, radius: 0.5, start: 1.5 * Math.PI, end: 2.5 * Math.PI } },
    { layer: 'hidden', curve: { kind: 'circle', center: { x: 1, y: 0.5 }, radius: 0.125 }, sources: [{ body: 0, sub: { type: 'edge', index: 7 } }, { body: 1, sub: { type: 'face', index: 2 }, ambiguous: true }] },
    { layer: 'visible', curve: { kind: 'line', a: { x: 2, y: 1 }, b: { x: 0, y: 1 } } },
  ];
  const inch: Drawing2D = { unit: 'in', entities, bounds: { min: { x: 0, y: 0 }, max: { x: 2.5, y: 1 } }, warnings: [] };
  const sheet = (scale: ViewScale): Sheet => ({
    size: Sheets.size('A4'),
    views: [{ id: 'row "1" <a&b>', view: Sheets.frame('top'), drawing: inch, at: { x: 50, y: 60 }, scale }],
  });

  it("draws an inch model at true size on a millimetre page: 1:1 is 25.4 mm to the inch", async () => {
    const svg = SvgWriter.writeSheet(sheet({ paper: 1, model: 1 }));
    await expect(svg).toMatchFileSnapshot(golden('sheet-inch.svg'));
    const page = read(svg);
    expect([page.width, page.height, page.viewBox, page.title]).toEqual(['297mm', '210mm', '0 0 297 210', 'Sheet']);
    const [view] = page.views;
    expect(view.id).toBe('row "1" <a&b>');
    expect(view.scale).toBe('1:1');
    expect(view.factor).toBe(25.4);
    // The 2 in edge is 50.8 mm long and starts where the view is placed: 50 from the left, 60 up from the bottom.
    const edge = view.curves.find((c) => c.entity === 0)!;
    expect(edge.attributes.d).toBe('M 50 150 L 100.8 150');
    // The hidden circle, radius an eighth of an inch.
    const circle = view.curves.find((c) => c.tag === 'circle')!;
    expect([circle.attributes.cx, circle.attributes.cy, circle.attributes.r]).toEqual(['75.4', '137.3', '3.175']);
    expect(circle.attributes['data-sources']).toBe('0:edge:7 1:face:2?');
    expect(circle.attributes['data-layer']).toBe('hidden');
    expect(edge.attributes['data-sources']).toBeUndefined();
  });

  it("strokes and dashes in paper millimetres at every scale, and writes one element per entity", () => {
    for (const scale of [{ paper: 1, model: 1 }, { paper: 1, model: 4 }, { paper: 5, model: 1 }]) {
      const [view] = read(SvgWriter.writeSheet(sheet(scale))).views;
      const [hidden, visible] = view.layers;
      expect(hidden.id).toBe('view-1-hidden');
      expect(visible.id).toBe('view-1-visible');
      // The ISO style of an A4: visible lines wide, hidden ones narrow, 3 mm dashes 0.75 mm apart as seen —
      // written a width shorter and longer, for the round caps.
      expect(visible.attributes['stroke-width']).toBe('0.5');
      expect(visible.attributes['stroke-dasharray']).toBeUndefined();
      expect(hidden.attributes['stroke-width']).toBe('0.25');
      expect(hidden.attributes['stroke-dasharray']).toBe('2.75 1');
      expect(view.curves.map((c) => c.entity).sort()).toEqual([0, 1, 2, 3]);
      expect(view.origin).toEqual({ x: 50, y: 150 });
    }
    const [wide] = read(SvgWriter.writeSheet(sheet({ paper: 1, model: 1 }), { strokeWidth: 1, title: 'Bracket' })).views;
    expect(wide.layers[1].attributes['stroke-width']).toBe('1');
    expect(wide.layers[0].attributes['stroke-width']).toBe('0.5');
    expect(wide.layers[0].attributes['stroke-dasharray']).toBe('5.5 2');
  });

  it("writes the same page from a sheet that went through JSON", () => {
    const made = sheet({ paper: 1, model: 2 });
    expect(SvgWriter.writeSheet(JSON.parse(JSON.stringify(made)))).toBe(SvgWriter.writeSheet(made));
  });

  it("writes an empty sheet and an empty view", () => {
    const empty: Drawing2D = { unit: 'mm', entities: [], bounds: null, warnings: [] };
    const svg = SvgWriter.writeSheet({
      name: 'Sheet 1',
      size: Sheets.size('A4', 'portrait'),
      views: [{ id: 'v', view: Sheets.frame('iso'), drawing: empty, at: { x: 10, y: 10 }, scale: { paper: 1, model: 1 } }],
    });
    const page = read(svg);
    expect([page.width, page.height, page.title]).toEqual(['210mm', '297mm', 'Sheet 1']);
    expect(page.views).toHaveLength(1);
    expect(page.views[0].curves).toEqual([]);
    expect(read(SvgWriter.writeSheet({ size: Sheets.size('A4'), views: [] })).views).toEqual([]);
  });
});

describe("a part on an A3 sheet: front, top, right and isometric views", () => {
  setupOC();

  const HALF: ViewScale = { paper: 1, model: 2 };
  const FULL: ViewScale = { paper: 1, model: 1 };

  /** The CSWP sample part — 210 long, 223 deep over its bosses, 133⅓ high — drawn four times, with classes and sources. */
  function part(): { solid: Solid; drawings: Drawing2D[] } {
    const solids = tutorialPart('cswp-sample-exam-final');
    expect(solids).toHaveLength(1);
    const bodies = solids.map((solid) => ({ shape: solid.getShape(), renderSeams: solid.getRenderSeams() }));
    const drawings = VIEWS.map(({ view }) => DrawingExport.fromView(bodies, { unit: 'mm', view, hiddenLines: true, sources: true, lineClasses: true }));
    return { solid: solids[0], drawings };
  }

  /** The part's extent along each model axis, from the kernel. */
  function extent(solid: Solid): Vec3 {
    const oc = getOC();
    const bounds = new oc.Bnd_Box();
    oc.BRepBndLib.AddOptimal(solid.getShape(), bounds, false, false);
    const min = bounds.CornerMin();
    const max = bounds.CornerMax();
    const size: Vec3 = [max.X() - min.X(), max.Y() - min.Y(), max.Z() - min.Z()];
    min.delete();
    max.delete();
    bounds.delete();
    return size;
  }

  it("writes the page at 1:2 and at 1:1, and the part measures right on paper at both", async () => {
    const { solid, drawings } = part();
    const half = sheetOf(drawings, HALF, 'CSWP sample 1:2');
    const full = sheetOf(drawings, FULL, 'CSWP sample 1:1');
    const pages = [SvgWriter.writeSheet(half), SvgWriter.writeSheet(full)];
    await expect(pages[0]).toMatchFileSnapshot(golden('sheet-cswp-a3-1to2.svg'));
    await expect(pages[1]).toMatchFileSnapshot(golden('sheet-cswp-a3-1to1.svg'));

    // What the model measures, asked of the kernel rather than of the drawing.
    const [long, deep, high] = extent(solid);
    expect(long).toBeCloseTo(210, 4);
    expect(deep).toBeCloseTo(223, 4);
    expect(high).toBeCloseTo(400 / 3, 4);

    for (const [index, factor] of [0.5, 1].entries()) {
      const page = read(pages[index]);
      expect([page.width, page.height, page.viewBox]).toEqual(['420mm', '297mm', '0 0 420 297']);
      expect(page.views.map((v) => v.id)).toEqual(['front', 'top', 'right', 'iso']);
      expect(page.views.map((v) => v.scale)).toEqual(Array(4).fill(index === 0 ? '1:2' : '1:1'));
      const [front, top, right] = page.views.map((v) => box(v.curves.flatMap((c) => c.points)));
      // Length and height in the front view, length and depth from above, depth and height from the right.
      expect(front.width).toBeCloseTo(long * factor, 4);
      expect(front.height).toBeCloseTo(high * factor, 4);
      expect(top.width).toBeCloseTo(long * factor, 4);
      expect(top.height).toBeCloseTo(deep * factor, 4);
      expect(right.width).toBeCloseTo(deep * factor, 4);
      expect(right.height).toBeCloseTo(high * factor, 4);
      // The views line up as projections do: top over front on one X, right beside front on one height.
      expect(top.min.x).toBeCloseTo(front.min.x, 6);
      expect(top.max.x).toBeCloseTo(front.max.x, 6);
      expect(right.min.y).toBeCloseTo(front.min.y, 6);
      expect(right.max.y).toBeCloseTo(front.max.y, 6);
      // A width on the page is a width of paper: the same strokes and dashes at both scales.
      for (const view of page.views) {
        const byId = Object.fromEntries(view.layers.map((layer) => [layer.id.replace(/^view-\d+-/, ''), layer.attributes]));
        expect(Object.keys(byId)).toEqual(['HIDDEN', 'VISIBLE']);
        expect([byId.VISIBLE['stroke-width'], byId.VISIBLE['stroke-dasharray']]).toEqual(['0.5', undefined]);
        expect([byId.HIDDEN['stroke-width'], byId.HIDDEN['stroke-dasharray']]).toEqual(['0.25', '2.75 1']);
      }
    }

    // At 1:2 the four views are on the paper and clear of each other; at 1:1 this part is too big for an A3.
    const boxes = half.views.map((view) => Sheets.bounds(view)!);
    for (const b of boxes) {
      expect(b.min.x).toBeGreaterThan(10);
      expect(b.min.y).toBeGreaterThan(10);
      expect(b.max.x).toBeLessThan(410);
      expect(b.max.y).toBeLessThan(287);
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const apart = boxes[i].max.x < boxes[j].min.x || boxes[j].max.x < boxes[i].min.x
          || boxes[i].max.y < boxes[j].min.y || boxes[j].max.y < boxes[i].min.y;
        expect(apart, `${half.views[i].id} and ${half.views[j].id}`).toBe(true);
      }
    }
    expect(full.views.some((view) => Sheets.bounds(view)!.max.y > 297)).toBe(true);
  });

  it("keeps each view where it is placed when its scale changes: every curve grows about the model's origin", () => {
    const { drawings } = part();
    const half = read(SvgWriter.writeSheet(sheetOf(drawings, HALF, 'half')));
    const full = read(SvgWriter.writeSheet(sheetOf(drawings, FULL, 'full')));
    for (const [index, placed] of VIEWS.entries()) {
      const [small, large] = [half.views[index], full.views[index]];
      // The model's origin is at the view's position, measured from the bottom-left corner, whatever the scale.
      expect(small.origin).toEqual({ x: placed.at.x, y: 297 - placed.at.y });
      expect(large.origin).toEqual(small.origin);
      expect([small.factor, large.factor]).toEqual([0.5, 1]);
      expect(small.curves.map((c) => [c.entity, c.layer, c.tag])).toEqual(large.curves.map((c) => [c.entity, c.layer, c.tag]));
      let worst = 0;
      small.curves.forEach((curve, i) => {
        expect(curve.points.length).toBe(large.curves[i].points.length);
        curve.points.forEach((p, k) => {
          const q = large.curves[i].points[k];
          worst = Math.max(worst, Math.abs((p.x - small.origin.x) * 2 - (q.x - large.origin.x)), Math.abs((p.y - small.origin.y) * 2 - (q.y - large.origin.y)));
        });
      });
      expect(worst, placed.id).toBeLessThan(1e-6);
    }
  });

  it("names, for the curves of the page, the model edge each came from — and it is that edge", () => {
    const { solid, drawings } = part();
    const edges = solid.getIndexedShapes('edge') as Edge[];
    for (const scale of [HALF, FULL]) {
      const sheet = sheetOf(drawings, scale, 'sources');
      const page = read(SvgWriter.writeSheet(sheet));
      let lines = 0;
      let circles = 0;
      for (const [index, view] of page.views.entries()) {
        const placed = sheet.views[index];
        expect(view.curves).toHaveLength(placed.drawing.entities.length);
        for (const curve of view.curves) {
          // The element says which entity it is; the entity's sources are the element's.
          const entity = placed.drawing.entities[curve.entity];
          expect(curve.layer).toBe(entity.layer);
          const named = (curve.attributes['data-sources'] ?? '').split(' ').map((token) => /^(\d+):(edge|face):(\d+)(\??)$/.exec(token)!);
          expect(named.every(Boolean), curve.attributes['data-sources']).toBe(true);
          expect(named.map((m) => ({ body: Number(m[1]), type: m[2], index: Number(m[3]) })))
            .toEqual(entity.sources!.map((s) => ({ body: s.body, type: s.sub.type, index: s.sub.index })));

          const sources = named.map((m) => ({ type: m[2], index: Number(m[3]) }));
          // From here on only the page and the model: the edges the element names, placed by the sheet's numbers.
          if (curve.tag === 'path' && /^M [-\d.]+ [-\d.]+ L [-\d.]+ [-\d.]+$/.test(curve.attributes.d)
            && sources.every((s) => s.type === 'edge' && EdgeQuery.isLineEdge(edges[s.index]))) {
            // A straight stretch that names straight edges only lies on them: on one, or on several in a row
            // (edges along one line are drawn as one) — every point of it is on an edge it names, as the view sees it.
            const spans = sources.map((s) => [onPage(sheet, placed, edges[s.index].getFirstPoint()), onPage(sheet, placed, edges[s.index].getLastPoint())]);
            for (const point of curve.points) {
              const off = Math.min(...spans.map(([a, b]) => distanceToSegment(point, a, b)));
              expect(off, `${view.id} entity ${curve.entity} ${curve.attributes['data-sources']}`).toBeLessThan(1e-5);
            }
            lines++;
          } else if (curve.tag === 'circle') {
            // A circle on the page is a circular edge seen square on: its centre and radius are the edge's, at the scale.
            expect(sources[0].type).toBe('edge');
            const edge = edges[sources[0].index];
            expect(EdgeQuery.isCircleEdge(edge), `${view.id} entity ${curve.entity}`).toBe(true);
            const { center, radius } = EdgeQuery.getCircleDataFromEdge(edge);
            const centre = onPage(sheet, placed, center);
            expect(Number(curve.attributes.cx)).toBeCloseTo(centre.x, 5);
            expect(Number(curve.attributes.cy)).toBeCloseTo(centre.y, 5);
            expect(Number(curve.attributes.r)).toBeCloseTo(radius * Sheets.factor(placed), 5);
            circles++;
          }
        }
      }
      expect(lines).toBeGreaterThan(50);
      expect(circles).toBeGreaterThanOrEqual(8);
    }
  });

  it("names one chosen curve: the front view's largest circle is the rim of the bore, 2:1 smaller on the page at 1:2", () => {
    const { solid, drawings } = part();
    const sheet = sheetOf(drawings, HALF, 'chosen');
    const [front] = read(SvgWriter.writeSheet(sheet)).views;
    const circles = front.curves.filter((c) => c.tag === 'circle').sort((p, q) => Number(q.attributes.r) - Number(p.attributes.r));
    const chosen = circles[0];
    const [body, type, index] = chosen.attributes['data-sources'].split(' ')[0].split(':');
    expect([body, type]).toEqual(['0', 'edge']);
    const edge = (solid.getIndexedShapes('edge') as Edge[])[Number(index)];
    const { center, radius, axisDirection } = EdgeQuery.getCircleDataFromEdge(edge);
    // A circle the front view sees square on has its axis along Y.
    expect(Math.abs(axisDirection.y)).toBeCloseTo(1, 9);
    expect(Number(chosen.attributes.r)).toBeCloseTo(radius / 2, 6);
    expect(Number(chosen.attributes.cx)).toBeCloseTo(40 + center.x / 2, 6);
    expect(Number(chosen.attributes.cy)).toBeCloseTo(297 - (40 + center.z / 2), 6);
  });
});
