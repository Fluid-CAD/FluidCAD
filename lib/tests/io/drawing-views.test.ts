import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import type { TopAbs_ShapeEnum, TopoDS_Shape } from "ocjs-fluidcad";
import { setupOC, render } from "../setup.js";
import { getOC } from "../../oc/init.js";
import { Explorer } from "../../oc/explorer.js";
import { FaceOps } from "../../oc/face-ops.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import fillet from "../../core/fillet.js";
import select from "../../core/select.js";
import { edge } from "../../filters/index.js";
import { circle } from "../../core/2d/index.js";
import { Curves, DrawingExport, DrawingLayers, DrawingViews, DxfWriter, SvgWriter, VIEW_CLASS_LAYERS } from "../../io/drawing/index.js";
import type { Curve2D, Drawing2D, DrawingEntity, DrawingLayer, DrawingSource, DrawingView, ModelViewOptions, Vec2, ViewBody, ViewStats } from "../../io/drawing/index.js";
import { Plane } from "../../math/plane.js";
import type { StandardPlane } from "../../math/plane.js";
import type { Pose } from "../../math/pose.js";
import { testRect } from "../helpers/profiles.js";
import { drawnSolids, sceneSolids } from "./helpers.js";
import { runFluid } from "../helpers/run-fluid.js";
import type { Solid } from "../../common/solid.js";
import type { Edge } from "../../common/edge.js";
import type { Face } from "../../common/face.js";
import { DrawingModels as M } from "./drawing/models.js";

const SIX_VIEWS: StandardPlane[] = ['top', 'bottom', 'front', 'back', 'right', 'left'];
const FOUR_VIEWS: DrawingView[] = ['top', 'front', 'right', 'iso'];
const TWO_PI = 2 * Math.PI;

type Options = Omit<ModelViewOptions, 'view' | 'unit'>;

function view(bodies: (TopoDS_Shape | ViewBody)[], on: DrawingView, options: Options = {}): Drawing2D & { stats: ViewStats } {
  let stats!: ViewStats;
  const drawing = DrawingExport.fromView(bodies, { unit: 'mm', view: on, ...options }, (s) => { stats = s; });
  return Object.assign(drawing, { stats });
}

const bodyOf = (solid: Solid): ViewBody => ({ shape: solid.getShape(), renderSeams: solid.getRenderSeams() });

function census(drawing: Drawing2D): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const entity of drawing.entities) {
    const key = `${entity.layer}:${entity.curve.kind}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

const bare = (drawing: Drawing2D) => drawing.entities.map(({ layer, curve }) => ({ layer, curve }));

function on<K extends Curve2D['kind']>(drawing: Drawing2D, kind: K, layer: DrawingLayer = 'visible'): (DrawingEntity & { curve: Extract<Curve2D, { kind: K }> })[] {
  return drawing.entities.filter((e) => e.layer === layer && e.curve.kind === kind) as (DrawingEntity & { curve: Extract<Curve2D, { kind: K }> })[];
}

const length = (curve: Curve2D): number => {
  const points = Curves.sample(curve, 256);
  let sum = 0;
  for (let i = 1; i < points.length; i++) {
    sum += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return sum;
};

const drawnLength = (drawing: Drawing2D, layers: DrawingLayer[]) =>
  drawing.entities.filter((e) => layers.includes(e.layer)).reduce((sum, e) => sum + length(e.curve), 0);

/** A point of a model edge or face, by the index a source carries: the middle of the edge, the centre of the face's box. */
function centreOf(shape: TopoDS_Shape): [number, number, number] {
  const oc = getOC();
  const box = new oc.Bnd_Box();
  oc.BRepBndLib.Add(shape, box, false);
  const min = box.CornerMin();
  const max = box.CornerMax();
  const centre: [number, number, number] = [(min.X() + max.X()) / 2, (min.Y() + max.Y()) / 2, (min.Z() + max.Z()) / 2];
  min.delete();
  max.delete();
  box.delete();
  return centre;
}

function rawSubShapes(shape: TopoDS_Shape, kind: 'edge' | 'face'): TopoDS_Shape[] {
  const oc = getOC();
  return Explorer.findShapes(shape, (kind === 'edge' ? oc.TopAbs_ShapeEnum.TopAbs_EDGE : oc.TopAbs_ShapeEnum.TopAbs_FACE) as TopAbs_ShapeEnum);
}

function isCylinder(face: TopoDS_Shape): boolean {
  const oc = getOC();
  const adaptor = new oc.BRepAdaptor_Surface(Explorer.toFace(face), false);
  const cylinder = adaptor.GetType() === oc.GeomAbs_SurfaceType.GeomAbs_Cylinder;
  adaptor.delete();
  return cylinder;
}

const EXAMPLE = (name: string) => fileURLToPath(new URL(`../../../website/docs/tutorials/_examples/${name}.js`, import.meta.url));

function tutorialPart(name: string): Solid[] {
  const code = readFileSync(EXAMPLE(name), "utf8").replace(/^\s*import\s[\s\S]*?from\s+['"][^'"]+['"]\s*;?\s*$/gm, "");
  runFluid(code);
  return drawnSolids(render());
}

function turned(axis: [number, number, number], degrees: number, position: [number, number, number] = [0, 0, 0]): Pose {
  const half = (degrees * Math.PI) / 360;
  const s = Math.sin(half);
  return {
    position: { x: position[0], y: position[1], z: position[2] },
    quaternion: { x: axis[0] * s, y: axis[1] * s, z: axis[2] * s, w: Math.cos(half) },
  };
}

describe("DrawingViews — the plane of a view", () => {
  const frame = (plane: Plane) => [plane.xDirection, plane.yDirection, plane.normal].map((v) => [v.x, v.y, v.z].map((n) => Math.round(n * 1e9) / 1e9 + 0));

  it("gives a standard plane's name the plane the export draws on", () => {
    expect(frame(DrawingViews.plane('top'))).toEqual([[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
    expect(frame(DrawingViews.plane('front'))).toEqual([[1, 0, 0], [0, 0, 1], [0, -1, 0]]);
    expect(frame(DrawingViews.plane('right'))).toEqual([[0, 1, 0], [0, 0, 1], [1, 0, 0]]);
  });

  it("reads a direction as the line of sight and up as the drawing's upright: the six views by their directions", () => {
    const looking: [StandardPlane, [number, number, number], [number, number, number]][] = [
      ['top', [0, 0, -1], [0, 1, 0]],
      ['bottom', [0, 0, 1], [0, 1, 0]],
      ['front', [0, 1, 0], [0, 0, 1]],
      ['back', [0, -1, 0], [0, 0, 1]],
      ['right', [-1, 0, 0], [0, 0, 1]],
      ['left', [1, 0, 0], [0, 0, 1]],
    ];
    for (const [name, direction, up] of looking) {
      expect(frame(DrawingViews.plane({ direction, up })), name).toEqual(frame(DrawingViews.plane(name)));
    }
  });

  it("takes the part of up across the line of sight, vectors of any length, and components by name", () => {
    const plane = DrawingViews.plane({ direction: { x: 0, y: 5, z: 0 }, up: [0, 3, 7] });
    expect(frame(plane)).toEqual(frame(DrawingViews.plane('front')));
  });

  it("defaults up to Z, and to Y for a view along Z", () => {
    expect(frame(DrawingViews.plane({ direction: [0, 1, 0] }))).toEqual(frame(DrawingViews.plane('front')));
    expect(frame(DrawingViews.plane({ direction: [0, 0, -1] }))).toEqual(frame(DrawingViews.plane('top')));
  });

  it("looks from (+X, −Y, +Z) for 'iso', Z up: a right-handed frame with the three axes foreshortened alike", () => {
    const plane = DrawingViews.plane('iso');
    const s = 1 / Math.sqrt(3);
    expect(plane.normal.x).toBeCloseTo(s, 12);
    expect(plane.normal.y).toBeCloseTo(-s, 12);
    expect(plane.normal.z).toBeCloseTo(s, 12);
    expect(plane.yDirection.z).toBeGreaterThan(0);
    expect(plane.xDirection.cross(plane.yDirection).dot(plane.normal)).toBeCloseTo(1, 12);
    // Each model axis is drawn √⅔ long.
    for (const axis of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
      const x = plane.xDirection.x * axis[0] + plane.xDirection.y * axis[1] + plane.xDirection.z * axis[2];
      const y = plane.yDirection.x * axis[0] + plane.yDirection.y * axis[1] + plane.yDirection.z * axis[2];
      expect(Math.hypot(x, y)).toBeCloseTo(Math.sqrt(2 / 3), 12);
    }
    // Z is drawn straight up, X down to the right, Y up to the right.
    expect(plane.xDirection.z).toBeCloseTo(0, 12);
    expect(plane.xDirection.x).toBeGreaterThan(0);
    expect(plane.xDirection.y).toBeGreaterThan(0);
  });

  it("refuses a direction with no length, an up along the direction, and a name that is none", () => {
    expect(() => DrawingViews.plane({ direction: [0, 0, 0] })).toThrow(/direction/);
    expect(() => DrawingViews.plane({ direction: [0, 1, 0], up: [0, -2, 0] })).toThrow(/up vector/);
    expect(() => DrawingViews.plane({ direction: [0, 1, 0], up: [0, 0, 0] })).toThrow(/up vector/);
    expect(() => DrawingViews.plane({ direction: [0, NaN, 0] })).toThrow(/finite/);
    expect(() => DrawingViews.plane('dimetric' as StandardPlane)).toThrow(/Unknown drawing view/);
    expect(DrawingViews.isName('iso')).toBe(true);
    expect(DrawingViews.isName('xy')).toBe(true);
    expect(DrawingViews.isName('dimetric')).toBe(false);
  });
});

describe("DrawingExport.fromView — any direction", () => {
  setupOC();

  it("draws the six standard views as the plane export does, by name and by direction", () => {
    const shapes = () => [M.plateWithHole(), M.cylinder(4, 30, [30, 20, 10])];
    for (const name of SIX_VIEWS) {
      const exported = DrawingExport.fromShapes(shapes(), { unit: 'mm', plane: name, hiddenLines: true, tangentEdges: true });
      const named = view(shapes(), name, { hiddenLines: true, tangentEdges: true });
      expect(named.entities, name).toEqual(exported.entities);
      expect(named.plane).toBe(name);
      const normal = DrawingViews.plane(name).normal;
      const up = DrawingViews.plane(name).yDirection;
      const looked = view(shapes(), { direction: [-normal.x, -normal.y, -normal.z], up: [up.x, up.y, up.z] }, { hiddenLines: true, tangentEdges: true });
      expect(looked.entities, name).toEqual(exported.entities);
      expect(looked.plane).toBeUndefined();
    }
  });

  it("draws a cube's isometric view as nine lines of one length, the far corner's three behind", () => {
    const drawing = view([M.box([10, 10, 10])], 'iso', { hiddenLines: true });
    expect(census(drawing)).toEqual({ 'visible:line': 9, 'hidden:line': 3 });
    for (const entity of drawing.entities) {
      expect(length(entity.curve)).toBeCloseTo(10 * Math.sqrt(2 / 3), 9);
    }
    // The outline is a regular hexagon: as wide as two face diagonals seen square on, as high as two edges and a rise.
    expect(drawing.bounds!.max.x - drawing.bounds!.min.x).toBeCloseTo(10 * Math.SQRT2, 9);
    expect(drawing.bounds!.max.y - drawing.bounds!.min.y).toBeCloseTo(20 * Math.sqrt(2 / 3), 9);
    expect(drawing.plane).toBeUndefined();
    expect(drawing.warnings).toEqual([]);
  });

  it("keeps model lengths and the model's origin: a point of the model is where the view's axes put it", () => {
    const plane = DrawingViews.plane('iso');
    const drawing = view([M.box([4, 3, 2], [100, -50, 7])], 'iso');
    const corner = (x: number, y: number, z: number): Vec2 => ({
      x: plane.xDirection.x * x + plane.xDirection.y * y + plane.xDirection.z * z,
      y: plane.yDirection.x * x + plane.yDirection.y * y + plane.yDirection.z * z,
    });
    // The corner nearest the viewer: three visible lines leave it.
    const nearest = corner(104, -50, 9);
    const leaving = on(drawing, 'line').filter((e) => [e.curve.a, e.curve.b].some((p) => Math.hypot(p.x - nearest.x, p.y - nearest.y) <= 1e-9));
    expect(leaving).toHaveLength(3);
  });

  it("draws a circle seen obliquely as the ellipse of its closed form", () => {
    // A cylinder of radius 5 along Z: its rims are circles in planes the
    // isometric line of sight meets at asin(1/√3), so each is drawn as an
    // ellipse of major semi-axis 5 across the drawing and ratio 1/√3.
    const drawing = view([M.cylinder(5, 20)], 'iso', { hiddenLines: true });
    const ellipses = [...on(drawing, 'ellipse'), ...on(drawing, 'ellipse', 'hidden')];
    expect(ellipses.length).toBeGreaterThanOrEqual(2);
    for (const { curve } of ellipses) {
      expect(Math.hypot(curve.major.x, curve.major.y)).toBeCloseTo(5, 9);
      expect(Math.abs(curve.major.y)).toBeLessThan(1e-9);
      expect(curve.ratio).toBeCloseTo(1 / Math.sqrt(3), 9);
    }
    // The top rim is seen whole; the bottom one half in front, half behind the wall.
    const full = on(drawing, 'ellipse').filter((e) => e.curve.end - e.curve.start >= TWO_PI - 1e-9);
    expect(full).toHaveLength(1);
    expect(full[0].curve.center.y).toBeCloseTo(20 * Math.sqrt(2 / 3), 9);
    const halves = [...on(drawing, 'ellipse'), ...on(drawing, 'ellipse', 'hidden')].filter((e) => Math.abs(e.curve.center.y) < 1e-9);
    expect(halves.map((e) => e.layer).sort()).toEqual(['hidden', 'visible']);
    for (const { curve } of halves) {
      expect(curve.end - curve.start).toBeCloseTo(Math.PI, 6);
    }
    // And the wall's two silhouettes, upright, a diameter apart.
    const walls = on(drawing, 'line');
    expect(walls).toHaveLength(2);
    expect(walls.map((e) => e.curve.a.x).sort((p, q) => p - q).map((x) => Math.round(x * 1e9) / 1e9)).toEqual([-5, 5]);
    for (const { curve } of walls) {
      expect(curve.a.x).toBeCloseTo(curve.b.x, 9);
      expect(Math.abs(curve.b.y - curve.a.y)).toBeCloseTo(20 * Math.sqrt(2 / 3), 9);
    }
  });

  it("draws a hole seen obliquely from an arbitrary direction as an ellipse whose ratio is the direction's rise", () => {
    // Looking down at 30° above the plate, from a compass direction that is no axis.
    const direction: [number, number, number] = [Math.cos(0.7) * Math.cos(Math.PI / 6), Math.sin(0.7) * Math.cos(Math.PI / 6), -Math.sin(Math.PI / 6)];
    const drawing = view([M.plateWithHole()], { direction, up: [0, 0, 1] });
    const rims = on(drawing, 'ellipse');
    expect(rims.length).toBeGreaterThanOrEqual(1);
    for (const { curve } of rims) {
      expect(Math.hypot(curve.major.x, curve.major.y)).toBeCloseTo(5, 9);
      expect(curve.ratio).toBeCloseTo(0.5, 9);
    }
    expect(rims.some((e) => e.curve.end - e.curve.start >= TWO_PI - 1e-9)).toBe(true);
    expect(drawing.warnings).toEqual([]);
  });

  it("writes an oblique view as DXF and SVG", () => {
    const drawing = view([M.plateWithHole()], 'iso', { hiddenLines: true });
    expect(DxfWriter.write(drawing)).toContain('ELLIPSE');
    expect(SvgWriter.write(drawing)).toContain('<svg');
  });

  it("still refuses 'iso' on the plane export: fromShapes and fromBodies take the six planes only", () => {
    expect(() => DrawingExport.fromShapes([M.box([1, 1, 1])], { unit: 'mm', plane: 'iso' as StandardPlane })).toThrow(/plane/);
    expect(() => DrawingExport.fromBodies([{ shape: M.box([1, 1, 1]) }], { unit: 'mm', plane: 'iso' as StandardPlane })).toThrow(/plane/);
  });
});

describe("DrawingExport.fromView — sources", () => {
  setupOC();

  /** A 40 × 30 × 10 plate built in the scene, so its edges and faces have the indices a pick carries. */
  function plate(): Solid {
    sketch("xy", () => {
      testRect(40, 30, { at: [0, 0] });
    });
    extrude(10);
    render();
    return sceneSolids().at(-1)!;
  }

  /** The plate with a round post of radius 5, 20 high, standing on it. */
  function plateWithPost(): Solid {
    sketch("xy", () => {
      testRect(40, 30, { at: [0, 0] });
    });
    extrude(10);
    sketch("xy", () => {
      circle([20, 15], 10);
    });
    extrude(30);
    return drawnSolids(render()).at(-1)!;
  }

  const edgeAt = (solid: Solid, source: DrawingSource) => (solid.getIndexedShapes('edge') as Edge[])[source.sub.index];
  const faceAt = (solid: Solid, source: DrawingSource) => (solid.getIndexedShapes('face') as Face[])[source.sub.index];

  it("names no source unless asked, and draws the same curves when asked", () => {
    const solid = plateWithPost();
    for (const name of [...SIX_VIEWS, 'iso' as const]) {
      const plain = view([bodyOf(solid)], name, { hiddenLines: true, tangentEdges: true });
      expect(plain.entities.every((e) => !('sources' in e)), name).toBe(true);
      expect(plain.stats.sources).toBeUndefined();
      expect(plain.stats.sourcesMs).toBe(0);
      const traced = view([bodyOf(solid)], name, { hiddenLines: true, tangentEdges: true, sources: true });
      expect(bare(traced), name).toEqual(plain.entities);
      expect(traced.entities.every((e) => e.sources && e.sources.length > 0), name).toBe(true);
    }
  });

  it("names each line of a plate's top view by the edges the pick indices name, and by the wall it is the edge-on view of", () => {
    const solid = plate();
    const drawing = view([bodyOf(solid)], 'top', { hiddenLines: true, sources: true });
    expect(census(drawing)).toEqual({ 'visible:line': 4 });
    for (const { curve, sources } of on(drawing, 'line')) {
      expect(sources!.every((s) => s.body === 0 && !s.ambiguous)).toBe(true);
      // The top face's edge and the bottom face's exactly under it: both on the plate's outline, so both seen.
      const edges = sources!.filter((s) => s.sub.type === 'edge');
      expect(edges).toHaveLength(2);
      const [behind, seen] = edges.map((s) => centreOf(edgeAt(solid, s).getShape())).sort((p, q) => p[2] - q[2]);
      expect(seen[2]).toBeCloseTo(10, 9);
      expect(behind[2]).toBeCloseTo(0, 9);
      // And the side wall between them, which the view looks along: the line is all the wall shows.
      const faces = sources!.filter((s) => s.sub.type === 'face');
      expect(faces).toHaveLength(1);
      const wall = centreOf(faceAt(solid, faces[0]).getShape());
      expect(wall[2]).toBeCloseTo(5, 9);
      const middle = { x: (curve.a.x + curve.b.x) / 2, y: (curve.a.y + curve.b.y) / 2 };
      for (const centre of [seen, behind, wall]) {
        expect(centre[0]).toBeCloseTo(middle.x, 9);
        expect(centre[1]).toBeCloseTo(middle.y, 9);
      }
    }
  });

  it("names a round post's silhouettes by its wall, and its rim by the rim's edge", () => {
    const solid = plateWithPost();
    const drawing = view([bodyOf(solid)], 'front', { sources: true });
    // The post stands on the plate from z = 10 to 30, between x = 15 and 25.
    const walls = on(drawing, 'line').filter((e) => Math.abs(e.curve.a.x - e.curve.b.x) < 1e-9 && Math.max(e.curve.a.y, e.curve.b.y) > 29);
    expect(walls.map((e) => Math.round(e.curve.a.x)).sort((p, q) => p - q)).toEqual([15, 25]);
    for (const wall of walls) {
      expect(wall.sources).toHaveLength(1);
      expect(wall.sources![0].sub.type).toBe('face');
      expect(isCylinder(faceAt(solid, wall.sources![0]).getShape())).toBe(true);
    }
    expect(walls[0].sources![0].sub.index).toBe(walls[1].sources![0].sub.index);
    const top = on(drawing, 'line').find((e) => Math.abs(e.curve.a.y - 30) < 1e-9 && Math.abs(e.curve.b.y - 30) < 1e-9)!;
    expect(top.sources!.every((s) => s.sub.type === 'edge')).toBe(true);
    expect(centreOf(edgeAt(solid, top.sources![0]).getShape())[2]).toBeCloseTo(30, 9);
  });

  it("names a flat face seen edge-on by the line it is drawn as", () => {
    // In the front view the plate's top face is the line z = 10 beside the post.
    const solid = plateWithPost();
    const drawing = view([bodyOf(solid)], 'front', { sources: true });
    const faces = new Set<number>();
    for (const entity of drawing.entities) {
      for (const source of entity.sources ?? []) {
        if (source.sub.type === 'face' && !isCylinder(faceAt(solid, source).getShape())) {
          faces.add(source.sub.index);
        }
      }
    }
    const flat = [...faces].map((index) => (solid.getIndexedShapes('face') as Face[])[index].getShape());
    // The plate's top is one of them, at z = 10.
    expect(flat.some((face) => Math.abs(centreOf(face)[2] - 10) < 1e-9 && Math.abs(FaceOps.outwardNormalRaw(Explorer.toFace(face))!.z) > 0.5)).toBe(true);
    // Every flat face named is one the front view looks along.
    for (const face of flat) {
      expect(Math.abs(FaceOps.outwardNormalRaw(Explorer.toFace(face))!.y)).toBeLessThan(1e-9);
    }
  });

  it("names the hidden walls of a hole by the hole's face", () => {
    const shape = M.plateWithHole();
    const drawing = view([shape], 'front', { hiddenLines: true, sources: true });
    const hidden = on(drawing, 'line', 'hidden');
    expect(hidden.map((e) => Math.round(e.curve.a.x)).sort((p, q) => p - q)).toEqual([15, 25]);
    const faces = rawSubShapes(shape, 'face');
    for (const wall of hidden) {
      expect(wall.sources!.map((s) => s.sub.type)).toEqual(['face']);
      expect(isCylinder(faces[wall.sources![0].sub.index])).toBe(true);
    }
  });

  it("names the sources of an oblique view: each ellipse by its rim, each silhouette by the wall", () => {
    const shape = M.cylinder(5, 20);
    const edges = rawSubShapes(shape, 'edge');
    const faces = rawSubShapes(shape, 'face');
    const drawing = view([shape], 'iso', { hiddenLines: true, sources: true });
    expect(drawing.stats.sources!.edges.unmatched).toBe(0);
    expect(drawing.stats.sources!.outlines.unmatched).toBe(0);
    for (const entity of drawing.entities) {
      expect(entity.sources, JSON.stringify(entity.curve)).toHaveLength(1);
      const source = entity.sources![0];
      if (entity.curve.kind === 'ellipse') {
        expect(source.sub.type).toBe('edge');
        // The rim at the height the ellipse's centre is drawn at.
        expect(centreOf(edges[source.sub.index])[2] * Math.sqrt(2 / 3)).toBeCloseTo(entity.curve.center.y, 9);
      } else {
        expect(entity.curve.kind).toBe('line');
        expect(source.sub.type).toBe('face');
        expect(isCylinder(faces[source.sub.index])).toBe(true);
      }
    }
  });

  it("keeps the sources of two copies of one shape apart, though they share one run of the kernel", () => {
    const shape = M.plateWithHole();
    const bodies: ViewBody[] = [
      { shape },
      { shape, pose: turned([0, 0, 1], 90, [100, 0, 0]) },
      { shape, pose: turned([0, 0, 1], 180, [0, 100, 0]) },
    ];
    const drawing = view(bodies, 'top', { sources: true });
    // Turned about the view direction: one outline run serves all three.
    expect(drawing.stats.views).toBe(1);
    expect(drawing.stats.sources!.edges.pieces).toBe(3 * (drawing.stats.sources!.edges.pieces / 3));
    const circles = on(drawing, 'circle');
    expect(circles).toHaveLength(3);
    const byBody = new Map(circles.map((e) => [e.sources![0].body, e]));
    expect([...byBody.keys()].sort()).toEqual([0, 1, 2]);
    // Each copy's hole where its pose puts it, and the same edge of the shape under each.
    expect(byBody.get(0)!.curve.center.x).toBeCloseTo(20, 9);
    expect(byBody.get(0)!.curve.center.y).toBeCloseTo(15, 9);
    expect(byBody.get(1)!.curve.center.x).toBeCloseTo(85, 9);
    expect(byBody.get(1)!.curve.center.y).toBeCloseTo(20, 9);
    expect(byBody.get(2)!.curve.center.x).toBeCloseTo(-20, 9);
    expect(byBody.get(2)!.curve.center.y).toBeCloseTo(85, 9);
    expect(new Set(circles.map((e) => e.sources![0].sub.index)).size).toBe(1);
    // No entity mixes bodies here: the copies do not touch.
    for (const entity of drawing.entities) {
      expect(new Set(entity.sources!.map((s) => s.body)).size).toBe(1);
    }
  });

  it("names both bodies on a line two solids share", () => {
    const drawing = view([M.box([10, 10, 10]), M.box([10, 10, 10], [10, 0, 0])], 'top', { sources: true });
    const long = on(drawing, 'line').filter((e) => length(e.curve) > 15);
    expect(long).toHaveLength(2);
    for (const entity of long) {
      expect([...new Set(entity.sources!.map((s) => s.body))].sort()).toEqual([0, 1]);
      // Each body's own edges are among them.
      expect([...new Set(entity.sources!.filter((s) => s.sub.type === 'edge').map((s) => s.body))].sort()).toEqual([0, 1]);
    }
  });

  describe("on the tutorial parts", () => {
    const PARTS = ['cswp-sample-exam-final', 'gear-housing-final', 'custom-elbow-final'];

    for (const name of PARTS) {
      it(`traces every piece of ${name} in the top, front, right and isometric views`, () => {
        const solids = tutorialPart(name);
        for (const on of FOUR_VIEWS) {
          const drawing = view(solids.map(bodyOf), on, { hiddenLines: true, tangentEdges: true, sources: true });
          const { edges, outlines } = drawing.stats.sources!;
          const label = `${name} ${JSON.stringify(on)}`;
          expect(edges.pieces, label).toBeGreaterThan(50);
          expect(edges.unmatched, label).toBe(0);
          // An edge piece lies on one edge only: a body has no two edges along one curve.
          expect(edges.ambiguous, label).toBe(0);
          expect(edges.matched, label).toBe(edges.pieces);
          expect(outlines.unmatched, label).toBe(0);
          expect(outlines.matched + outlines.ambiguous, label).toBe(outlines.pieces);
          expect(drawing.entities.every((e) => e.sources && e.sources.length > 0), label).toBe(true);
          // Every source is an edge or a face the body has.
          for (const entity of drawing.entities) {
            for (const source of entity.sources!) {
              const list = solids[source.body].getIndexedShapes(source.sub.type);
              expect(source.sub.index, label).toBeLessThan(list.length);
            }
          }
        }
      });
    }
  });
});

describe("DrawingExport.fromView — classes of line", () => {
  setupOC();

  /** A 40 × 30 × 10 plate with its four upright edges rounded: creases, silhouettes and smooth joins in one part. */
  function filletedPlate(): Solid {
    sketch("xy", () => {
      testRect(40, 30);
    });
    extrude(10);
    select(edge().verticalTo("xy"));
    fillet(4);
    return drawnSolids(render()).at(-1)!;
  }

  it("keeps the plane export's layers unless asked", () => {
    const drawing = view([M.cylinder(5, 20)], 'front', { hiddenLines: true, tangentEdges: true });
    expect(new Set(drawing.entities.map((e) => e.layer))).toEqual(new Set(['visible']));
    expect(drawing.layerOrder).toBeUndefined();
    expect(drawing.styles).toBeUndefined();
  });

  it("puts a cylinder's rims on sharp and its silhouettes on outline", () => {
    const drawing = view([M.cylinder(5, 20)], 'front', { lineClasses: true });
    expect(census(drawing)).toEqual({ 'sharp:line': 2, 'outline:line': 2 });
    for (const { curve } of on(drawing, 'line', 'sharp')) {
      expect(curve.a.y).toBeCloseTo(curve.b.y, 9);
    }
    for (const { curve } of on(drawing, 'line', 'outline')) {
      expect(curve.a.x).toBeCloseTo(curve.b.x, 9);
    }
    expect(drawing.layerOrder).toEqual([...VIEW_CLASS_LAYERS]);
  });

  it("puts what is behind the model on the hidden layer of its class", () => {
    const drawing = view([M.plateWithHole()], 'front', { hiddenLines: true, lineClasses: true });
    // The hole's walls are silhouettes behind the plate's front.
    expect(census(drawing)).toEqual({ 'sharp:line': 4, 'hidden-outline:line': 2 });
    const cube = view([M.box([10, 10, 10])], 'iso', { hiddenLines: true, lineClasses: true });
    expect(census(cube)).toEqual({ 'sharp:line': 9, 'hidden-sharp:line': 3 });
  });

  it("draws the smooth joins behind the model only when hidden lines and tangent edges are both on", () => {
    const solid = filletedPlate();
    // Seen from a little to one side and above, the far side's rounded corners are behind the plate, beside the near ones.
    const aside: DrawingView = { direction: [0.3, 1, -0.2], up: [0, 0, 1] };
    const both = view([bodyOf(solid)], aside, { hiddenLines: true, tangentEdges: true, lineClasses: true });
    expect(both.entities.some((e) => e.layer === 'hidden-tangent')).toBe(true);
    expect(both.entities.some((e) => e.layer === 'tangent')).toBe(true);
    for (const options of [{ hiddenLines: true }, { tangentEdges: true }, {}]) {
      const drawing = view([bodyOf(solid)], aside, { ...options, lineClasses: true });
      expect(drawing.entities.some((e) => e.layer === 'hidden-tangent')).toBe(false);
    }
  });

  it("draws as much as the plane export: sharp and outline are its visible, the hidden pair its hidden", () => {
    const solid = filletedPlate();
    for (const name of [...SIX_VIEWS, 'iso' as const]) {
      const plain = view([bodyOf(solid)], name, { hiddenLines: true, tangentEdges: true });
      const classed = view([bodyOf(solid)], name, { hiddenLines: true, tangentEdges: true, lineClasses: true });
      expect(drawnLength(classed, ['sharp', 'outline']), `${name} visible`).toBeCloseTo(drawnLength(plain, ['visible']), 4);
      expect(drawnLength(classed, ['tangent']), `${name} tangent`).toBeCloseTo(drawnLength(plain, ['tangent']), 4);
      expect(drawnLength(classed, ['hidden-sharp', 'hidden-outline']), `${name} hidden`).toBeCloseTo(drawnLength(plain, ['hidden']), 4);
      expect(classed.bounds).toEqual(plain.bounds);
    }
  });

  it("is written on the layers the plane export writes, the hidden smooth joins on one of their own", () => {
    const solid = filletedPlate();
    const aside: DrawingView = { direction: [0.3, 1, -0.2], up: [0, 0, 1] };
    const classed = view([bodyOf(solid)], aside, { hiddenLines: true, tangentEdges: true, lineClasses: true });
    const written = DrawingLayers.written(classed);
    expect(written.map((layer) => layer.style.name)).toEqual(['VISIBLE', 'TANGENT', 'HIDDEN', 'HIDDEN-TANGENT']);
    const plain = view([bodyOf(solid)], aside, { hiddenLines: true, tangentEdges: true });
    expect(DrawingLayers.written(plain).map((layer) => layer.style.name)).toEqual(['VISIBLE', 'TANGENT', 'HIDDEN']);
    const dxf = DxfWriter.write(classed);
    for (const name of ['VISIBLE', 'TANGENT', 'HIDDEN', 'HIDDEN-TANGENT']) {
      expect(dxf).toContain(`\r\n${name}\r\n`);
    }
    expect(dxf).not.toContain('\r\nSHARP\r\n');
    expect(SvgWriter.write(classed)).toContain('inkscape:label="Hidden tangent"');
  });

  it("carries sources on the classed layers too: creases name edges, silhouettes faces", () => {
    const shape = M.cylinder(5, 20);
    const drawing = view([shape], 'front', { lineClasses: true, sources: true });
    for (const entity of drawing.entities) {
      expect(entity.sources!.map((s) => s.sub.type)).toEqual([entity.layer === 'sharp' ? 'edge' : 'face']);
    }
  });
});
