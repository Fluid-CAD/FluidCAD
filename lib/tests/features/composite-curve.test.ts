import { describe, it, expect } from "vitest";
import { setupOC, render, addToScene, expectDisplayConsumed } from "../setup.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import plane from "../../core/plane.js";
import select from "../../core/select.js";
import fillet from "../../core/fillet.js";
import repeat from "../../core/repeat.js";
import remove from "../../core/remove.js";
import sweep from "../../core/sweep.js";
import translate from "../../core/translate.js";
import loft from "../../core/loft.js";
import helix from "../../core/helix.js";
import bridge from "../../core/bridge.js";
import curve, { curveParts } from "../../core/curve.js";
import { circle, line, offset, project } from "../../core/2d/index.js";
import { edge, face } from "../../filters/index.js";
import { getOC } from "../../oc/init.js";
import { DEFAULT_MESH_CONFIG } from "../../oc/mesh.js";
import { CurveClassifier } from "../../oc/curve-classifier.js";
import { EdgeOps } from "../../oc/edge-ops.js";
import { Explorer } from "../../oc/explorer.js";
import { ShapeProps } from "../../oc/props.js";
import { WireOps } from "../../oc/wire-ops.js";
import { SceneObject } from "../../common/scene-object.js";
import { Edge } from "../../common/edge.js";
import { Wire } from "../../common/wire.js";
import { CompositeCurve } from "../../features/composite-curve.js";
import { Bridge } from "../../features/bridge.js";
import { Extrude } from "../../features/extrude.js";
import { Fillet } from "../../features/fillet.js";
import { Loft } from "../../features/loft.js";
import { OffsetCurve } from "../../features/offset-curve.js";
import { ProjectedCurve } from "../../features/projected-curve.js";
import { RepeatBase } from "../../features/repeat-base.js";
import { SelectSceneObject } from "../../features/select.js";
import { Sketch } from "../../features/2d/sketch.js";
import { LazySelectionSceneObject } from "../../features/lazy-scene-object.js";
import { LazyVertex } from "../../features/lazy-vertex.js";
import { PointResolver } from "../../features/point-resolver.js";
import { CurveEnds } from "../../helpers/curve-end.js";
import { CurveOperand } from "../../helpers/curve-operand.js";
import { Point } from "../../math/point.js";
import { buildFeatureGhost, type GhostOperandRef } from "../../rendering/feature-ghost.js";
import type { Scene } from "../../rendering/scene.js";
import { DefaultNames } from "../../rendering/default-names.js";
import { synthesizeApplyFeature } from "../../selection/explain.js";
import { resolveFeatureSources } from "../../selection/feature-sources.js";
import { getCurrentScene } from "../../scene-manager.js";
import { testRect } from "../helpers/profiles.js";
import { TestSheets } from "../helpers/sheets.js";
import { useLoadedBodies, loadShapes } from "../helpers/loaded-bodies.js";
import { expectOptionsCarried } from "../helpers/option-contract.js";

const FILE = "/tmp/composite-curve-test.fluid.js";

type Xy = [number, number];

const asObject = (value: unknown) => value as SceneObject;
const round = (value: number) => +value.toFixed(4) + 0;
const xyz = (point: Point | { x: number; y: number; z: number }) => [point.x, point.y, point.z].map(round);
const at = (vertex: LazyVertex) => xyz(PointResolver.toWorld(vertex));
/** An edge as it runs: where it starts and where it ends, by its own orientation. */
const run = (e: Edge) => [xyz(e.getFirstPoint()), xyz(e.getLastPoint())];

/** The curve's wires, as the scene holds them. */
const wiresOf = (c: unknown) => asObject(c).getShapes() as Wire[];
/** Every edge of the result, in the order `edges()` lists them. */
const bucketOf = (c: unknown) => asObject(c).getState(CompositeCurve.EDGES_KEY) as Edge[];
/** The walk of the result: each edge of `edges()` as it runs. */
const walkOf = (c: unknown) => bucketOf(c).map(run);
/** The walk of one wire of the result. */
const walkOfWire = (wire: Wire) => wire.getEdges().map(run);
/** The length of the result: its edges' lengths, added up. */
const lengthOf = (c: unknown) => bucketOf(c).reduce((sum, e) => sum + EdgeOps.getEdgeLengthRaw(e.getShape()), 0);
/** The edges of a part as the scene holds them. */
const edgesOf = (part: unknown) => asObject(part).getShapes().filter(shape => shape instanceof Edge) as Edge[];

/** A straight walk through `points`, on z = `z`: one edge from each point to the next. */
const through = (points: Xy[], z = 0) => points.slice(1).map((to, i) => [[...points[i], z], [...to, z]]);

/** What a curve end reads as: its point and the direction the curve leaves through it. */
function readEnd(vertex: LazyVertex) {
  LazySelectionSceneObject.resolveReachable(asObject(vertex));
  const end = CurveEnds.read(asObject(vertex));
  return { point: xyz(end.point), out: end.tangent ? xyz(end.tangent) : null };
}

/** A 40 × 20 × 5 block on XY from the origin. */
function block(): Extrude {
  sketch("xy", () => {
    testRect(40, 20);
  });
  return extrude(5).new() as unknown as Extrude;
}

/** A sketch on XY lifted to `height`, drawing what `draw` draws. */
function above<T>(height: number, draw: () => T) {
  return sketch(plane("xy", height), draw);
}

/** A sketch of one line from `from` to `to`, drawn that way, on z = `z`. */
function seg(from: Xy, to: Xy, z = 0): Sketch {
  return above(z, () => {
    line(from, to);
  }) as unknown as Sketch;
}

/** A sketch of the lines given, drawn in that order, on z = `z`. */
function segs(lines: [Xy, Xy][], z = 0): Sketch {
  return above(z, () => {
    lines.forEach(([from, to]) => line(from, to));
  }) as unknown as Sketch;
}

/** The block's top edge along its front (y = 0), from (0, 0, 5) to (40, 0, 5), as a selection. */
const frontRim = () => select(edge().onPlane("xy", 5).onPlane("xz", 0));
/** The block's top edge along its left side (x = 0), from (0, 0, 5) to (0, 20, 5), as a selection. */
const leftRim = () => select(edge().onPlane("xy", 5).onPlane("yz", 0));

function located<T>(value: T, line: number): T {
  asObject(value).setSourceLocation({ filePath: FILE, line, column: 0 });
  return value;
}

/** The index of the block's edge whose ends are `a` and `b`, and the block's solid id. */
function edgeAt(box: unknown, a: number[], b: number[]): { shapeId: string; index: number } {
  const solid = asObject(box).getShapes()[0];
  const edges = Explorer.findEdgesWrapped(solid);
  const same = (p: number[], q: number[]) => p.every((value, i) => Math.abs(value - q[i]) < 1e-6);
  const index = edges.findIndex(e => {
    const [p, q] = run(e);
    return (same(p, a) && same(q, b)) || (same(p, b) && same(q, a));
  });
  edges.forEach(e => e.dispose());
  return { shapeId: solid.id, index };
}

/**
 * What the kernel makes of a wire: whether its own check passes, how many
 * edges its walk reaches from the first, and how many distinct vertices it
 * holds — one fewer joint than a loose pile of the same edges would have.
 */
function kernelView(wire: Wire) {
  const oc = getOC();
  const analyzer = new oc.BRepCheck_Analyzer(wire.getShape(), true, false, false);
  const explored = Explorer.findEdgesInWireOrderWrapped(wire);
  const vertices = Explorer.findVerticesWrapped(wire);
  try {
    const distinct = vertices.filter((vertex, i) => !vertices.slice(0, i).some(seen => seen.getShape().IsSame(vertex.getShape())));
    return { valid: analyzer.IsValid(), walked: explored.length, vertices: distinct.length };
  } finally {
    vertices.forEach(vertex => vertex.dispose());
    explored.forEach(e => e.dispose());
    analyzer.delete();
  }
}

/** Every object of the render that failed to build, with its error. */
const errorsOf = (scene: Scene) =>
  scene.getAllSceneObjects().flatMap(obj => obj.getError() ? [`${obj.getUniqueType()}: ${obj.getError()}`] : []);

/** The scoped read of a render: what still shows on screen. */
const onScreen = (scene: Scene, obj: unknown) => asObject(obj).getShapes(undefined, undefined, new Set(scene.getAllSceneObjects()));

/**
 * The model of the spec: an edge of a solid, a sketch away from it, and a
 * bridge from the one to the other. The rim runs from (0, 0, 5) to
 * (40, 0, 5), the bridge on to (60, 10, 5), the tail on to (80, 10, 5).
 */
function rimBridgeTail() {
  const box = block();
  const rim = frontRim();
  const tail = above(5, () => ({ l: line([60, 10], [80, 10]) }));
  const br = bridge(rim.end(), tail.geometries.l.start()) as unknown as Bridge;
  return { box, rim, tail, br };
}

describe("curve(...parts)", () => {
  setupOC();
  useLoadedBodies();

  describe("joining", () => {
    it("joins an edge of a solid, a bridge and a sketch into one wire of three edges, walked from the first part", () => {
      const { rim, tail, br } = rimBridgeTail();
      const path = curve(rim, br, tail) as unknown as CompositeCurve;
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(path).toBeInstanceOf(CompositeCurve);
      expect(wiresOf(path)).toHaveLength(1);
      expect(wiresOf(path)[0]).toBeInstanceOf(Wire);
      expect(bucketOf(path)).toHaveLength(3);
      expect(bucketOf(path).map(e => CurveClassifier.classify(e).kind)).toEqual(["line", "spline", "line"]);
      const walk = walkOf(path);
      expect(walk[0]).toEqual([[0, 0, 5], [40, 0, 5]]);
      expect(walk[1][0]).toEqual([40, 0, 5]);
      expect(walk[1][1]).toEqual([60, 10, 5]);
      expect(walk[2]).toEqual([[60, 10, 5], [80, 10, 5]]);
      expect(wiresOf(path)[0].isClosed()).toBe(false);
      expect(kernelView(wiresOf(path)[0])).toEqual({ valid: true, walked: 3, vertices: 4 });
    });

    it("makes no new geometry: each edge lies on the piece it copies, corners kept", () => {
      const corner = curve(seg([0, 0], [10, 0]), seg([10, 0], [10, 10])) as unknown as CompositeCurve;
      render();

      expect(corner.getError()).toBeNull();
      expect(walkOf(corner)).toEqual(through([[0, 0], [10, 0], [10, 10]]));
      expect(bucketOf(corner).map(e => CurveClassifier.classify(e).kind)).toEqual(["line", "line"]);
      expect(lengthOf(corner)).toBeCloseTo(20, 9);
    });

    it("gives one wire per group of parts that touch", () => {
      const c = curve(seg([0, 0], [10, 0]), seg([10, 0], [20, 0]), seg([0, 50], [10, 50])) as unknown as CompositeCurve;
      render();

      expect(c.getError()).toBeNull();
      expect(wiresOf(c)).toHaveLength(2);
      expect(wiresOf(c).map(walkOfWire)).toEqual([
        through([[0, 0], [10, 0], [20, 0]]),
        through([[0, 50], [10, 50]]),
      ]);
      expect(walkOf(c)).toHaveLength(3);
    });

    it("joins ends that nearly meet, within the tolerance sketch profiles chain with, into a wire the kernel finds connected", () => {
      const a = seg([0, 0], [10, 0]);
      const near = seg([10.005, 0], [20, 0]);
      const c = curve(a, near) as unknown as CompositeCurve;
      render();

      const sources = [...edgesOf(a), ...edgesOf(near)];
      // A thousandth of the longest edge: the 0.005 gap is inside it, the next test's 0.02 is not.
      const tolerance = WireOps.connectTolerance(sources);
      expect(tolerance).toBeGreaterThan(0.005);
      expect(tolerance).toBeLessThan(0.02);
      expect(c.getError()).toBeNull();
      expect(wiresOf(c)).toHaveLength(1);
      expect(bucketOf(c)).toHaveLength(2);
      // One vertex at the joint, where two loose edges would have two.
      expect(kernelView(wiresOf(c)[0])).toEqual({ valid: true, walked: 2, vertices: 3 });
      expect(CurveOperand.openEnds(wiresOf(c))).toHaveLength(2);
      expect(walkOf(c)[0][0]).toEqual([0, 0, 0]);
      expect(walkOf(c)[1][1]).toEqual([20, 0, 0]);
    });

    it("leaves ends just beyond that tolerance apart: two wires", () => {
      const c = curve(seg([0, 0], [10, 0]), seg([10.02, 0], [20, 0])) as unknown as CompositeCurve;
      render();

      expect(c.getError()).toBeNull();
      expect(wiresOf(c)).toHaveLength(2);
      expect(wiresOf(c).map(wire => kernelView(wire))).toEqual([
        { valid: true, walked: 1, vertices: 2 },
        { valid: true, walked: 1, vertices: 2 },
      ]);
    });

    it("closes a loop whose last end nearly meets its first", () => {
      const c = curve(
        seg([0, 0], [20, 0]), seg([20, 0], [20, 10]), seg([20, 10], [0, 10]), seg([0, 10], [0, 0.004]),
      ) as unknown as CompositeCurve;
      render();

      expect(c.getError()).toBeNull();
      expect(wiresOf(c)).toHaveLength(1);
      expect(wiresOf(c)[0].isClosed()).toBe(true);
      expect(kernelView(wiresOf(c)[0])).toEqual({ valid: true, walked: 4, vertices: 4 });
      expect(CurveOperand.openEnds(wiresOf(c))).toEqual([]);
    });

    it("keeps the two ends of an edge shorter than the tolerance apart: no fork where it joins its neighbours", () => {
      // The tolerance is 0.1 here (a thousandth of the longest edge); the
      // middle edge is 0.05 long, so its neighbours end within it of each other.
      const c = curve(seg([0, 0], [100, 0]), seg([100, 0], [100.05, 0]), seg([100.05, 0], [200, 0])) as unknown as CompositeCurve;
      render();

      expect(c.getError()).toBeNull();
      expect(wiresOf(c)).toHaveLength(1);
      expect(walkOf(c)).toEqual(through([[0, 0], [100, 0], [100.05, 0], [200, 0]]));
      expect(kernelView(wiresOf(c)[0])).toEqual({ valid: true, walked: 3, vertices: 4 });
    });
  });

  describe("the walk", () => {
    it("starts at the free end of the first part: curve(b, a) starts with b, whichever way b was drawn", () => {
      const a = seg([0, 0], [10, 0]);
      const b = seg([10, 0], [20, 0]);
      const bBack = seg([20, 0], [10, 0]);
      const ab = curve(a, b);
      const ba = curve(b, a);
      const abBack = curve(a, bBack);
      const bBackA = curve(bBack, a);
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      const forth = through([[0, 0], [10, 0], [20, 0]]);
      const back = through([[20, 0], [10, 0], [0, 0]]);
      expect(walkOf(ab)).toEqual(forth);
      expect(walkOf(ba)).toEqual(back);
      expect(walkOf(abBack)).toEqual(forth);
      expect(walkOf(bBackA)).toEqual(back);
      // The copies are turned to run the way the walk does, whatever the source's own way.
      expect(run(edgesOf(bBack)[0])).toEqual([[20, 0, 0], [10, 0, 0]]);
      expect(walkOf(abBack)[1]).toEqual([[10, 0, 0], [20, 0, 0]]);
    });

    it("starts at the free end of a solid's edge given first, with or against the edge's own direction", () => {
      block();
      const rim = frontRim();
      const before = seg([-10, 0], [0, 0], 5);
      const after = seg([40, 0], [50, 0], 5);
      const onwards = curve(rim, after);
      const backwards = curve(rim, before);
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(walkOf(onwards)).toEqual(through([[0, 0], [40, 0], [50, 0]], 5));
      expect(walkOf(backwards)).toEqual(through([[40, 0], [0, 0], [-10, 0]], 5));
      // One of the two walks the rim against its own direction, which nobody sees.
      const own = run(edgesOf(rim)[0]);
      expect([walkOf(onwards)[0], walkOf(backwards)[0]]).toContainEqual(own);
      expect([walkOf(onwards)[0], walkOf(backwards)[0]]).toContainEqual([own[1], own[0]]);
    });

    it("walks a part given alone its own way", () => {
      block();
      const rim = frontRim();
      const drawnBack = curve(seg([10, 0], [0, 0]));
      const drawnForth = curve(seg([0, 0], [10, 0]));
      const alone = curve(rim);
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(walkOf(drawnBack)).toEqual(through([[10, 0], [0, 0]]));
      expect(walkOf(drawnForth)).toEqual(through([[0, 0], [10, 0]]));
      expect(walkOf(alone)).toEqual([run(edgesOf(rim)[0])]);
    });

    it("goes the first part's own way from the open end before it, when that part is in the middle", () => {
      const a = seg([0, 0], [10, 0]);
      const c = seg([20, 0], [30, 0]);
      const forth = curve(seg([10, 0], [20, 0]), a, c);
      const back = curve(seg([20, 0], [10, 0]), a, c);
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(walkOf(forth)).toEqual(through([[0, 0], [10, 0], [20, 0], [30, 0]]));
      expect(walkOf(back)).toEqual(through([[30, 0], [20, 0], [10, 0], [0, 0]]));
    });

    it("goes a solid edge's own way when that edge is given first and sits in the middle", () => {
      block();
      const rim = frontRim();
      const c = curve(rim, seg([-10, 0], [0, 0], 5), seg([40, 0], [50, 0], 5));
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      const own = run(edgesOf(rim)[0]);
      const forth = through([[-10, 0], [0, 0], [40, 0], [50, 0]], 5);
      const back = through([[50, 0], [40, 0], [0, 0], [-10, 0]], 5);
      expect(walkOf(c)).toEqual(own[0][0] === 0 ? forth : back);
      expect(walkOf(c)[1]).toEqual(own);
    });

    it("starts a closed loop where the first part starts, going that part's way", () => {
      const p = seg([0, 0], [20, 0]);
      const q = seg([20, 0], [20, 10]);
      const r = seg([20, 10], [0, 10]);
      const s = seg([0, 10], [0, 0]);
      const fromP = curve(p, q, r, s);
      const fromQ = curve(q, p, r, s);
      const fromQBack = curve(seg([20, 10], [20, 0]), p, r, s);
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(wiresOf(fromP)[0].isClosed()).toBe(true);
      expect(walkOf(fromP)).toEqual(through([[0, 0], [20, 0], [20, 10], [0, 10], [0, 0]]));
      expect(walkOf(fromQ)).toEqual(through([[20, 0], [20, 10], [0, 10], [0, 0], [20, 0]]));
      expect(walkOf(fromQBack)).toEqual(through([[20, 10], [20, 0], [0, 0], [0, 10], [20, 10]]));
      // The wire lists its edges in that walk, where one read off the kernel
      // starts at the edge with the smallest midpoint: the left side.
      expect(walkOfWire(wiresOf(fromQ)[0])).toEqual(walkOf(fromQ));
      expect(kernelView(wiresOf(fromQ)[0])).toEqual({ valid: true, walked: 4, vertices: 4 });
    });

    it("starts a closed sketch where its first line starts, and a solid's rim where its first edge starts", () => {
      const box = block();
      const rect = sketch("xy", () => {
        testRect(20, 10);
      });
      const loop = curve(rect);
      const top = box.endEdges();
      const rim = curve(top);
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(walkOf(loop)).toEqual(through([[0, 0], [20, 0], [20, 10], [0, 10], [0, 0]]));
      expect(wiresOf(loop)[0].isClosed()).toBe(true);
      const first = edgesOf(top)[0];
      expect(wiresOf(rim)[0].isClosed()).toBe(true);
      expect(walkOf(rim)).toHaveLength(4);
      expect(walkOf(rim)[0]).toEqual(run(first));
      // Each edge starts where the one before it ended, round to the start.
      walkOf(rim).forEach((step, i, all) => expect(step[0]).toEqual(all[(i + all.length - 1) % all.length][1]));
    });

    it("counts a part of several edges as one piece, running from its first edge into the rest", () => {
      // Drawn left to right, and the other way: the second line first.
      const leftToRight = segs([[[0, 0], [10, 0]], [[10, 0], [20, 0]]]);
      const rightToLeft = segs([[[10, 0], [20, 0]], [[0, 0], [10, 0]]]);
      const before = seg([-10, 0], [0, 0]);
      const after = seg([20, 0], [30, 0]);
      const alone = curve(rightToLeft);
      const atAnEnd = curve(leftToRight, before);
      const between = curve(leftToRight, before, after);
      const betweenBack = curve(rightToLeft, before, after);
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      // Alone: from its first-drawn line's free end, though that line was drawn towards +X.
      expect(walkOf(alone)).toEqual(through([[20, 0], [10, 0], [0, 0]]));
      // At an end of the run: from the piece's free end, against the way it was drawn.
      expect(walkOf(atAnEnd)).toEqual(through([[20, 0], [10, 0], [0, 0], [-10, 0]]));
      // In the middle: the piece's own way.
      expect(walkOf(between)).toEqual(through([[-10, 0], [0, 0], [10, 0], [20, 0], [30, 0]]));
      expect(walkOf(betweenBack)).toEqual(through([[30, 0], [20, 0], [10, 0], [0, 0], [-10, 0]]));
    });

    it("walks a piece whose first edge is inside it that edge's own way", () => {
      const middleFirst = segs([[[10, 0], [20, 0]], [[0, 0], [10, 0]], [[20, 0], [30, 0]]]);
      const middleFirstBack = segs([[[20, 0], [10, 0]], [[0, 0], [10, 0]], [[20, 0], [30, 0]]]);
      const forth = curve(middleFirst);
      const back = curve(middleFirstBack);
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(walkOf(forth)).toEqual(through([[0, 0], [10, 0], [20, 0], [30, 0]]));
      expect(walkOf(back)).toEqual(through([[30, 0], [20, 0], [10, 0], [0, 0]]));
    });

    it("starts a closed loop of two pieces where the first piece starts: at its first edge, or at the edge before it", () => {
      const rest = () => segs([[[20, 10], [0, 10]], [[0, 10], [0, 0]]]);
      // Bottom then right: the piece runs on from its first line.
      const runsOn = curve(segs([[[0, 0], [20, 0]], [[20, 0], [20, 10]]]), rest());
      // Right then bottom: the piece runs from its first line back into the bottom.
      const runsBack = curve(segs([[[20, 0], [20, 10]], [[0, 0], [20, 0]]]), rest());
      // Right, bottom, top: the first line is inside the piece, which starts at the bottom's start.
      const inside = curve(segs([[[20, 0], [20, 10]], [[0, 0], [20, 0]], [[20, 10], [0, 10]]]), seg([0, 10], [0, 0]));
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(walkOf(runsOn)).toEqual(through([[0, 0], [20, 0], [20, 10], [0, 10], [0, 0]]));
      expect(walkOf(runsBack)).toEqual(through([[20, 10], [20, 0], [0, 0], [0, 10], [20, 10]]));
      expect(walkOf(inside)).toEqual(through([[0, 0], [20, 0], [20, 10], [0, 10], [0, 0]]));
      [runsOn, runsBack, inside].forEach(c => expect(wiresOf(c)[0].isClosed()).toBe(true));
    });

    it("orders several runs by the first part of each, each walked from its own first part", () => {
      const x1 = seg([0, 0], [10, 0]);
      const x2 = seg([10, 0], [20, 0]);
      const y1 = seg([0, 50], [10, 50]);
      const y2 = seg([10, 50], [20, 50]);
      const xFirst = curve(x1, y2, x2, y1) as unknown as CompositeCurve;
      const yFirst = curve(y2, x1, x2, y1) as unknown as CompositeCurve;
      const start = xFirst.start();
      const end = xFirst.end();
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      const x = through([[0, 0], [10, 0], [20, 0]]);
      const y = through([[20, 50], [10, 50], [0, 50]]);
      expect(wiresOf(xFirst).map(walkOfWire)).toEqual([x, y]);
      expect(wiresOf(yFirst).map(walkOfWire)).toEqual([y, x]);
      expect(walkOf(xFirst)).toEqual([...x, ...y]);
      // start() and end() are the first run's.
      expect(at(start)).toEqual([0, 0, 0]);
      expect(at(end)).toEqual([20, 0, 0]);
    });

    it("reads an edge's own direction off its orientation: the same edge turned round is walked the other way", () => {
      const forward = EdgeOps.makeLineEdge(new Point(0, 0, 0), new Point(10, 0, 0));
      const next = EdgeOps.makeLineEdge(new Point(10, 0, 0), new Point(20, 0, 0));
      const before = EdgeOps.makeLineEdge(new Point(-10, 0, 0), new Point(0, 0, 0));
      const flipped = forward.getShape().Reversed();
      const turned = Edge.fromTopoDSEdge(getOC().TopoDS.Edge(flipped));
      flipped.delete();
      const walk = (pieces: Edge[][]) => {
        const wires = CurveOperand.chainAsGiven(pieces, "curve");
        try {
          return wires.map(wire => wire.getEdges().map(run));
        } finally {
          wires.forEach(wire => wire.dispose());
        }
      };

      expect(run(turned)).toEqual([[10, 0, 0], [0, 0, 0]]);
      // Alone, and in the middle: its own way.
      expect(walk([[forward]])).toEqual([through([[0, 0], [10, 0]])]);
      expect(walk([[turned]])).toEqual([through([[10, 0], [0, 0]])]);
      expect(walk([[forward], [before], [next]])).toEqual([through([[-10, 0], [0, 0], [10, 0], [20, 0]])]);
      expect(walk([[turned], [before], [next]])).toEqual([through([[20, 0], [10, 0], [0, 0], [-10, 0]])]);
      // At an end of the run: from its free end, either way round.
      expect(walk([[forward], [next]])).toEqual([through([[0, 0], [10, 0], [20, 0]])]);
      expect(walk([[turned], [next]])).toEqual([through([[0, 0], [10, 0], [20, 0]])]);
      // The same edge under its two orientations is one edge.
      expect(walk([[forward], [turned], [next]])).toEqual([through([[0, 0], [10, 0], [20, 0]])]);
      [forward, next, before, turned].forEach(e => e.dispose());
    });

    it("builds the same walk twice, and again when a dimension upstream changes", () => {
      const build = (width: number) => {
        const a = seg([0, 0], [width, 0]);
        const b = seg([width, 0], [width, 10]);
        const c = curve(b, a);
        render();
        return walkOf(c);
      };
      expect(build(10)).toEqual(through([[10, 10], [10, 0], [0, 0]]));
      expect(build(10)).toEqual(through([[10, 10], [10, 0], [0, 0]]));
      expect(build(30)).toEqual(through([[30, 10], [30, 0], [0, 0]]));
    });
  });

  describe("an edge given twice", () => {
    it("counts a sketch and one of its own lines once: no doubled edge, no fork", () => {
      const s = above(0, () => ({ a: line([0, 0], [10, 0]), b: line([10, 0], [20, 0]) }));
      const whole = curve(s);
      const lineThenSketch = curve(s.geometries.b, s);
      const sketchThenLine = curve(s, s.geometries.b);
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(walkOf(whole)).toEqual(through([[0, 0], [10, 0], [20, 0]]));
      expect(walkOf(sketchThenLine)).toEqual(walkOf(whole));
      // The line counts where it is first named: the walk starts at its free end.
      expect(walkOf(lineThenSketch)).toEqual(through([[20, 0], [10, 0], [0, 0]]));
      [whole, lineThenSketch, sketchThenLine].forEach(c => expect(wiresOf(c)).toHaveLength(1));
    });

    it("counts an edge of a solid named by two selections, and a part given twice, once", () => {
      block();
      const rim = frontRim();
      const again = frontRim();
      const left = leftRim();
      const twoSelections = curve(rim, again, left);
      const sameTwice = curve(left, rim, left);
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(edgesOf(rim)[0].isSame(edgesOf(again)[0])).toBe(true);
      expect(walkOf(twoSelections)).toEqual(through([[40, 0], [0, 0], [0, 20]], 5));
      expect(walkOf(sameTwice)).toEqual(through([[0, 20], [0, 0], [40, 0]], 5));
    });

    it("counts an edge lying on one already given once: a sketch's copy of a body's edge", () => {
      block();
      const rim = frontRim();
      const traced = seg([0, 0], [40, 0], 5);
      const c = curve(rim, traced, leftRim());
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(wiresOf(c)).toHaveLength(1);
      expect(walkOf(c)).toEqual(through([[40, 0], [0, 0], [0, 20]], 5));
    });
  });

  describe("a fork", () => {
    const branching = /^curve: the pieces branch at \((.+)\); a curve cannot fork\.\nHint: Leave out one of the pieces that meet there, or give each branch a curve of its own\.$/;

    it("refuses three pieces that meet at one point, naming the point", () => {
      const c = curve(seg([0, 0], [10, 0]), seg([10, 0], [20, 0]), seg([10, 0], [10, 10])) as unknown as CompositeCurve;
      render();

      expect(c.getError()).toMatch(branching);
      expect(c.getError()!.match(branching)![1]).toBe("10, 0, 0");
      expect(c.getShapes()).toEqual([]);
    });

    it("refuses a tail on a corner of a closed loop", () => {
      const box = block();
      const c = curve(box.endEdges(), seg([0, 0], [-10, -10], 5)) as unknown as CompositeCurve;
      render();

      expect(c.getError()!.match(branching)![1]).toBe("0, 0, 5");
    });

    it("refuses a tail that touches a circle anywhere along it, and a line that ends on the middle of another", () => {
      const ring = sketch("xy", () => {
        circle([0, 0], 20);
      });
      // The circle's own vertex is at (10, 0); the tail leaves from its top.
      const onCircle = curve(ring, seg([0, 10], [0, 30])) as unknown as CompositeCurve;
      const tee = curve(seg([0, 50], [20, 50]), seg([10, 50], [10, 70])) as unknown as CompositeCurve;
      render();

      expect(onCircle.getError()!.match(branching)![1]).toBe("0, 10, 0");
      expect(tee.getError()!.match(branching)![1]).toBe("10, 50, 0");
    });

    it("refuses a third end that only nearly meets two that meet", () => {
      const c = curve(seg([0, 0], [10, 0]), seg([10, 0], [20, 0]), seg([10, 0.004], [10, 10])) as unknown as CompositeCurve;
      render();

      expect(c.getError()).toMatch(branching);
    });

    it("leaves pieces that cross away from their ends as separate wires", () => {
      const c = curve(seg([0, 0], [20, 0]), seg([10, -10], [10, 10])) as unknown as CompositeCurve;
      render();

      expect(c.getError()).toBeNull();
      expect(wiresOf(c)).toHaveLength(2);
    });
  });

  describe("what a part can be", () => {
    it("refuses a face selection, a solid and a surface in the curve reader's words, naming the piece", () => {
      const box = block();
      const a = seg([0, 0], [10, 0]);
      const sheet = asObject(loadShapes([TestSheets.plate(10, 10)]));
      const faces = curve(box.endFaces()) as unknown as CompositeCurve;
      const solid = curve(a, asObject(box)) as unknown as CompositeCurve;
      const surface = curve(a, seg([10, 0], [20, 0]), sheet) as unknown as CompositeCurve;
      render();

      expect(faces.getError()).toMatch(/^curve: piece 1 is a face selection; pick its edges\.\nHint: Select the edges round those faces, for example select\(edge\(\)\.boundaryOf\(face\(\)…\)\)\.$/);
      expect(solid.getError()).toMatch(/^curve: piece 2 is a solid; pick the edges to use\.\nHint: Select the edges/);
      expect(surface.getError()).toMatch(/^curve: piece 3 is a surface; pick the edges to use\./);
    });

    it("refuses a part that holds no edge", () => {
      const c = curve(seg([0, 0], [10, 0]), above(0, () => ({}))) as unknown as CompositeCurve;
      render();

      expect(c.getError()).toMatch(/^curve: piece 2 has no edges to build a curve from\./);
    });

    it("takes a sketch statement, a curve object, a helix and another composite", () => {
      const s = above(0, () => ({ a: line([0, 0], [10, 0]), b: line([30, 0], [40, 0]) }));
      const inner = curve(seg([10, 0], [20, 0]), seg([20, 0], [30, 0]));
      const outer = curve(s.geometries.a, inner, s.geometries.b) as unknown as CompositeCurve;
      const coil = helix("z").radius(10).pitch(5).turns(2);
      // The coil starts at (0, -10, 0).
      const lead = curve(seg([0, -30], [0, -10]), coil) as unknown as CompositeCurve;
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(walkOf(outer)).toEqual(through([[0, 0], [10, 0], [20, 0], [30, 0], [40, 0]]));
      // A composite used as a part is hidden like any curve, and its own parts with it.
      expectDisplayConsumed(scene, asObject(inner));
      expect(wiresOf(lead)).toHaveLength(1);
      // The helix keeps what makes it a helix through the copy.
      expect(wiresOf(lead)[0].getHelixEdges().length).toBeGreaterThan(0);
    });
  });

  describe("the result", () => {
    it("holds edges of its own: none is a shape of its sources, and a pick on one names the composite", () => {
      const { box, rim, tail, br } = rimBridgeTail();
      const path = located(curve(rim, br, tail), 9) as unknown as CompositeCurve;
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      const sources = [...edgesOf(rim), ...bucketOf(br), ...edgesOf(tail), ...Explorer.findEdgesWrapped(asObject(box).getShapes()[0])];
      for (const own of bucketOf(path)) {
        expect(sources.some(source => source === own || source.id === own.id || source.isSame(own))).toBe(false);
      }
      const wire = wiresOf(path)[0];
      const picked = synthesizeApplyFeature(scene, [{ shapeId: wire.id, sub: { type: "edge", index: 0 } }], "sweep");
      expect(picked.ok).toBe(true);
      if (picked.ok) {
        expect(picked.spec.producers.map(producer => producer.nameHint)).toEqual(["c"]);
        expect(picked.args).toMatch(/^c\.edges\(/);
      }
    });

    it("leaves the solid's own edges the solid's: a later selection finds as many as before, and a fillet of the copy finds no solid", () => {
      const box = block();
      const before = select(edge().onPlane("xy", 5));
      const c = curve(frontRim(), leftRim()) as unknown as CompositeCurve;
      const after = select(edge().onPlane("xy", 5));
      const rounded = fillet(1, c.edges(0)) as unknown as Fillet;
      render();

      expect(c.getError()).toBeNull();
      expect(walkOf(c)).toHaveLength(2);
      expect(edgesOf(before)).toHaveLength(4);
      expect(edgesOf(after)).toHaveLength(4);
      // The copy lies on the rim and is not the rim: the solid is not rounded through it.
      expect(rounded.getError()).toMatch(/^fillet: 1 selected edge\(s\) matched no solid in the scene/);
      expect(Explorer.findEdgesWrapped(asObject(box).getShapes()[0])).toHaveLength(12);
    });

    it("copies the edges of a body that was moved where they are now", () => {
      const box = block();
      const moved = translate([100, 0, 50], asObject(box));
      const c = curve(select(edge().onPlane("xy", 55).onPlane("xz", 0)), select(edge().onPlane("xy", 55).onPlane("yz", 100)));
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(asObject(moved).getShapes()).toHaveLength(1);
      expect(walkOf(c)).toEqual([[[140, 0, 55], [100, 0, 55]], [[100, 0, 55], [100, 20, 55]]]);
      expect(kernelView(wiresOf(c)[0])).toEqual({ valid: true, walked: 2, vertices: 3 });
    });

    it("stays as it is when a source curve is removed afterwards, and when a source body changes", () => {
      const { box, rim, tail, br } = rimBridgeTail();
      const path = curve(rim, br, tail) as unknown as CompositeCurve;
      remove(tail, br);
      const rounded = fillet(1, box.endEdges()) as unknown as Fillet;
      const swept = asObject(sweep(path, sketch("yz", () => {
        circle([0, 5], 1);
      })));
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(rounded.getError()).toBeNull();
      expect(asObject(tail).getShapes()).toEqual([]);
      expect(onScreen(scene, path)).toHaveLength(0);
      expect(path.getShapes()).toHaveLength(1);
      expect(walkOf(path)[0]).toEqual([[0, 0, 5], [40, 0, 5]]);
      expect(walkOf(path)[2]).toEqual([[60, 10, 5], [80, 10, 5]]);
      expect(kernelView(wiresOf(path)[0])).toEqual({ valid: true, walked: 3, vertices: 4 });
      expect(swept.getShapes().some(shape => shape.isSolid())).toBe(true);
    });
  });

  describe("accessors", () => {
    it("answers edges() in walk order, edges(i), and start() and end() at the run's ends, leaving the curve", () => {
      const { rim, tail, br } = rimBridgeTail();
      const forth = curve(rim, br, tail) as unknown as CompositeCurve;
      const back = curve(tail, br, rim) as unknown as CompositeCurve;
      const all = asObject(forth.edges());
      const second = asObject(forth.edges(1));
      addToScene(all);
      addToScene(second);
      const ends = [forth.start(), forth.end(), back.start(), back.end()];
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(all.getShapes()).toEqual(bucketOf(forth));
      expect(second.getShapes()).toEqual([bucketOf(forth)[1]]);
      expect(walkOf(back).map(step => [step[1], step[0]]).reverse()).toEqual(walkOf(forth));
      // The tangent points out of the curve: against the walk at its start, along it at its end.
      expect(ends.map(readEnd)).toEqual([
        { point: [0, 0, 5], out: [-1, 0, 0] },
        { point: [80, 10, 5], out: [1, 0, 0] },
        { point: [80, 10, 5], out: [1, 0, 0] },
        { point: [0, 0, 5], out: [-1, 0, 0] },
      ]);
      expect(ends.map(at)).toEqual([[0, 0, 5], [80, 10, 5], [80, 10, 5], [0, 0, 5]]);
    });

    it("reads start() and end() of a walk that runs against its edges: of one edge, and of a closed loop", () => {
      const one = curve(seg([10, 0], [0, 0])) as unknown as CompositeCurve;
      const turned = curve(seg([20, 50], [10, 50]), seg([0, 50], [10, 50])) as unknown as CompositeCurve;
      const loop = curve(seg([20, 10], [20, 0]), seg([0, 0], [20, 0]), seg([20, 10], [0, 10]), seg([0, 10], [0, 0])) as unknown as CompositeCurve;
      const ends = [one, turned, loop].map(c => [c.start(), c.end()]);
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(ends[0].map(readEnd)).toEqual([{ point: [10, 0, 0], out: [1, 0, 0] }, { point: [0, 0, 0], out: [-1, 0, 0] }]);
      expect(ends[1].map(readEnd)).toEqual([{ point: [20, 50, 0], out: [1, 0, 0] }, { point: [0, 50, 0], out: [-1, 0, 0] }]);
      // The loop leaves (20, 10) downwards and comes back to it along the top.
      expect(walkOf(loop)).toEqual(through([[20, 10], [20, 0], [0, 0], [0, 10], [20, 10]]));
      expect(ends[2].map(readEnd)).toEqual([{ point: [20, 10, 0], out: [0, 1, 0] }, { point: [20, 10, 0], out: [1, 0, 0] }]);
    });

    it("serves a bridge that leaves from its end", () => {
      const c = curve(seg([0, 0], [10, 0]), seg([10, 0], [10, 10])) as unknown as CompositeCurve;
      const far = above(0, () => ({ l: line([30, 30], [40, 30]) }));
      const br = bridge(c.end(), far.geometries.l.start()) as unknown as Bridge;
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      const leaving = CurveEnds.ofEdge(bucketOf(br)[0], "start");
      expect(xyz(leaving.point)).toEqual([10, 10, 0]);
      expect(xyz(leaving.tangent!)).toEqual([0, -1, 0]);
    });
  });

  describe("the parts", () => {
    it("hides a sketch and a bridge used as parts, which later statements still read, and leaves the solid untouched", () => {
      const { box, rim, tail, br } = rimBridgeTail();
      const path = curve(rim, br, tail) as unknown as CompositeCurve;
      const again = curve(tail, br) as unknown as CompositeCurve;
      const onward = bridge(br.end(), above(5, () => ({ l: line([90, 30], [95, 30]) })).geometries.l.start()) as unknown as Bridge;
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expectDisplayConsumed(scene, asObject(tail));
      expectDisplayConsumed(scene, asObject(br));
      expect(again.getError()).toBeNull();
      expect(walkOf(again)).toHaveLength(2);
      expect(onward.getError()).toBeNull();
      expect(onScreen(scene, box)).toHaveLength(1);
      expect(asObject(box).getShapes()).toHaveLength(1);
      expect(asObject(box).getShapes()[0].isSolid()).toBe(true);
      expect(onScreen(scene, path)).toHaveLength(1);
    });

    it("takes the highlight of an edge selection off the display, keeps the solid on screen and the selection readable", () => {
      const box = block();
      const rim = frontRim();
      const c = curve(rim, leftRim()) as unknown as CompositeCurve;
      const beside = offset(2, rim, { on: box.endFaces() }) as unknown as OffsetCurve;
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expectDisplayConsumed(scene, asObject(rim));
      expect(onScreen(scene, box)).toHaveLength(1);
      expect(asObject(box).getShapes()[0].isSolid()).toBe(true);
      expect(Explorer.findEdgesWrapped(asObject(box).getShapes()[0])).toHaveLength(12);
      expect(c.getError()).toBeNull();
      expect(beside.getError()).toBeNull();
    });

    it("claims a select() given bare and one inside a list, so a later bare fillet(2) takes neither", () => {
      block();
      const c = curve(frontRim(), [leftRim()]) as unknown as CompositeCurve;
      const selections = getCurrentScene().getAllSceneObjects().filter(obj => obj instanceof SelectSceneObject) as SelectSceneObject[];
      const rounded = fillet(2) as unknown as Fillet;

      expect(selections).toHaveLength(2);
      expect(selections.map(selection => selection.isClaimed())).toEqual([true, true]);
      expect(getCurrentScene().getLastSelection()).toBeNull();
      selections.forEach(selection => expect(rounded.targetEdges).not.toContain(selection));
      render();
      expect(c.getError()).toBeNull();
      expect(walkOf(c)).toEqual(through([[40, 0], [0, 0], [0, 20]], 5));
    });
  });

  describe("as an input", () => {
    const profile = () => sketch("yz", () => {
      circle([0, 5], 1);
    });

    it("is a sweep path: sweep(curve(rim, br, tail), profile) builds one solid along the whole run", () => {
      const { rim, tail, br } = rimBridgeTail();
      const path = curve(rim, br, tail);
      const swept = asObject(sweep(path, profile()).new());
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      const solids = swept.getShapes().filter(shape => shape.isSolid());
      expect(solids).toHaveLength(1);
      // A tube of radius 0.5 along the three pieces: its volume is the area times the run's length.
      const length = lengthOf(path);
      const volume = ShapeProps.getProperties(solids[0].getShape()).volumeMm3;
      expect(length).toBeGreaterThan(40 + 20 + 20);
      expect(Math.abs(volume - Math.PI * 0.25 * length) / volume).toBeLessThan(0.02);
    });

    it("is a sweep path when it closes into a flat loop: a ring along the four pieces", () => {
      const loop = curve(seg([0, 0], [40, 0]), seg([40, 0], [40, 20]), seg([40, 20], [0, 20]), seg([0, 20], [0, 0]));
      const ring = asObject(sweep(loop, sketch("yz", () => {
        circle([0, 0], 2);
      })).new());
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(wiresOf(loop)[0].isClosed()).toBe(true);
      expect(ring.getShapes().filter(shape => shape.isSolid())).toHaveLength(1);
    });

    it("is refused as a sweep path when it is two runs, in the sweep's own words", () => {
      const two = curve(seg([0, 0], [10, 0]), seg([0, 50], [10, 50]));
      const swept = asObject(sweep(two, profile()));
      render();

      expect(asObject(two).getError()).toBeNull();
      expect(swept.getError()).toMatch(/^sweep path is 2 separate curves, not one connected curve; the nearest ends, .+ and .+, are 50 apart\./);
      expect(swept.getShapes()).toEqual([]);
    });

    it("is a loft guide: one rail of two pieces, as the same rail in one piece", () => {
      const profiles = () => [
        sketch("xy", () => {
          circle([0, 0], 80);
        }),
        sketch(plane("xy", { offset: 60 }), () => {
          circle([0, 0], 80);
        }),
      ] as const;
      const rail = (lines: [Xy, Xy][]) => lines.map(([from, to]) => sketch("xz", () => {
        line(from, to);
      }));
      const [a1, a2] = profiles();
      const pieces = curve(...rail([[[40, 0], [55, 30]], [[55, 30], [40, 60]]]));
      const whole = loft(a1, a2).guides(pieces).new() as Loft;
      const [b1, b2] = profiles();
      const onePiece = sketch("xz", () => {
        line([40, 0], [55, 30]);
        line([55, 30], [40, 60]);
      });
      const single = loft(b1, b2).guides(onePiece).new() as Loft;
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      const volume = (l: Loft) => ShapeProps.getProperties(l.getShapes()[0].getShape()).volumeMm3;
      expect(whole.getShapes()).toHaveLength(1);
      expect(volume(whole)).toBeCloseTo(volume(single), 6);
      expect(volume(whole)).toBeGreaterThan(Math.PI * 40 * 40 * 60);
    });

    it("is an offset curve's source: one run, offset as one wire round its corner", () => {
      const box = block();
      // Walked from (0, 20, 5) to the corner and on to (40, 0, 5): the top face is on its left.
      const corner = curve(leftRim(), frontRim());
      const inset = offset(3, corner, { on: box.endFaces() }) as unknown as OffsetCurve;
      // The same pieces the other way round are walked the other way: the face is on the right.
      const outside = offset(3, curve(frontRim(), leftRim()), { on: box.endFaces() }) as unknown as OffsetCurve;
      const inside = offset(-3, curve(frontRim(), leftRim()), { on: box.endFaces() }) as unknown as OffsetCurve;
      render();

      expect(inset.getError()).toBeNull();
      const wires = inset.getShapes() as Wire[];
      expect(wires).toHaveLength(1);
      // The two lines 3 inside the rim, meeting at (3, 3, 5): the corner is one curve's, not two ends.
      expect(wires[0].getEdges().map(run)).toEqual(through([[3, 20], [3, 3], [40, 3]], 5));
      expect(outside.getError()).toMatch(/^offset: at this distance the curve leaves the faces\./);
      expect(inside.getError()).toBeNull();
      expect((inside.getShapes() as Wire[])[0].getEdges().map(run)).toEqual(through([[40, 3], [3, 3], [3, 20]], 5));
    });

    it("is a projected curve's source: one run, thrown onto the face as one wire", () => {
      const box = block();
      const drawn = curve(seg([5, 5], [20, 5], 20), seg([20, 5], [20, 15], 20));
      const dropped = project(drawn, box.endFaces()) as unknown as ProjectedCurve;
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      const wires = dropped.getShapes() as Wire[];
      expect(wires).toHaveLength(1);
      expect(wires[0].getEdges().map(run)).toEqual(through([[5, 5], [20, 5], [20, 15]], 5));
    });
  });

  describe("its arguments", () => {
    it("needs at least one part", () => {
      expect(() => curve()).toThrow("curve: give at least one curve or edge.");
      expect(() => curve([])).toThrow("curve: give at least one curve or edge.");
      expect(() => curveParts([])).toThrow("curve: give at least one curve or edge.");
    });

    it("flattens lists, keeping the order written", () => {
      const a = seg([0, 0], [10, 0]);
      const b = seg([10, 0], [20, 0]);
      const c = seg([20, 0], [30, 0]);
      expect(curveParts([a, [b, c]])).toEqual([a, b, c]);
      expect(curveParts([[c], a, [], b])).toEqual([c, a, b]);
      const listed = curve([b, a], c) as unknown as CompositeCurve;
      render();

      expect(listed.partOperands).toEqual([b, a, c]);
      expect(walkOf(listed)).toEqual(through([[0, 0], [10, 0], [20, 0], [30, 0]]));
    });

    it("refuses what is not a scene object where the statement is written, naming its place among the parts", () => {
      const a = seg([0, 0], [10, 0]);
      const takes = "must be a curve — a sketch, a curve or a selection of edges";
      expect(() => curve(a, 3 as never)).toThrow(`curve: piece 2 ${takes}; got 3.`);
      expect(() => curve("xy" as never)).toThrow(`curve: piece 1 ${takes}; got 'xy'.`);
      expect(() => curve(a, [a, edge().line() as never])).toThrow(`curve: piece 3 ${takes}; got an object.`);
      expect(() => curve(a, [[a]] as never)).toThrow(`curve: piece 2 ${takes}; got a nested list.`);
      expect(() => curve(a, undefined as never)).toThrow(`curve: piece 2 ${takes}; got undefined.`);
    });

    it("is refused inside a sketch", () => {
      expect(() => sketch("xy", () => {
        const l = line([0, 0], [10, 0]);
        curve(l);
      })).toThrow("curve: is written outside a sketch; inside one, edges that meet already form one curve.");
    });

    it("carries its parts, in their order, through createCopy, compareTo, getDependencies and serialize", () => {
      const a = asObject(seg([0, 0], [10, 0]));
      const b = asObject(seg([10, 0], [20, 0]));
      const other = asObject(block().endEdges());
      const make = () => new CompositeCurve([a, b]);
      expectOptionsCarried<CompositeCurve>(make, {
        parts: tool => { tool["parts"][1] = other; },
        another: tool => { tool["parts"].push(other); },
      });
      expect(make().getDependencies()).toEqual([a, b]);
      expect(make().getType()).toBe("curve");
      expect(Object.keys(make().serialize())).toEqual(["parts"]);
      expect(make().serialize().parts).toHaveLength(2);
      // The order is part of the curve: the same parts the other way round are another one.
      expect(new CompositeCurve([b, a]).compareTo(make())).toBe(false);
      expect(make().compareTo(new CompositeCurve([b, a]))).toBe(false);
      const remapped = make().createCopy(new Map([[a, other]])) as CompositeCurve;
      expect(remapped.partOperands).toEqual([other, b]);
    });
  });

  describe("repeat()", () => {
    it("repeats the curve with its edges bucket, in the same walk", () => {
      const c = curve(seg([10, 0], [20, 0]), seg([0, 0], [10, 0])) as unknown as CompositeCurve;
      const r = repeat("linear", "y", { count: 2, offset: 50 }, c) as unknown as RepeatBase;
      const copied = asObject(r.instance(1).edges(0));
      addToScene(copied);
      render();

      const [copy] = r.getInstanceRoots(1);
      expect(copy).toBeInstanceOf(CompositeCurve);
      expect(copy.getError()).toBeNull();
      const bucket = copy.getState(CompositeCurve.EDGES_KEY) as Edge[];
      expect(bucket.map(run)).toEqual([[[20, 50, 0], [10, 50, 0]], [[10, 50, 0], [0, 50, 0]]]);
      expect(copied.getShapes()).toEqual([bucket[0]]);
    });
  });

  describe("its row", () => {
    it("reads Composite Curve 1 in an unnamed row, its type staying curve", () => {
      const c = curve(seg([0, 0], [10, 0])) as unknown as CompositeCurve;
      render();

      const labels = DefaultNames.labelsFor(getCurrentScene().getTimelineObjects());
      expect(c.getType()).toBe("curve");
      expect(c.getDisplayType()).toBe("Composite Curve");
      expect(DefaultNames.labelFor(c, labels)).toBe("Composite Curve 1");
    });
  });

  describe("the preview", () => {
    const ref = (line: number): GhostOperandRef => ({ kind: "statement", filePath: FILE, line });

    it("draws the joined curve as a wire from statements and picked edges, in pick order", () => {
      const box = located(block(), 2);
      located(seg([40, 0], [60, 0], 5), 3);
      located(seg([60, 0], [60, 10], 5), 4);
      const scene = render() as Scene;
      const front = edgeAt(box, [0, 0, 5], [40, 0, 5]);
      const left = edgeAt(box, [0, 0, 5], [0, 20, 5]);

      const joined = buildFeatureGhost(scene, {
        feature: "curve", parts: [{ kind: "edge", ...front }, ref(3), ref(4)],
      }, DEFAULT_MESH_CONFIG);
      expect(joined).toMatchObject({ ok: true, solids: [{ kind: "wire" }] });
      expect(joined.ok && joined.solids).toHaveLength(1);

      const apart = buildFeatureGhost(scene, {
        feature: "curve", parts: [{ kind: "edge", ...left }, ref(4)],
      }, DEFAULT_MESH_CONFIG);
      expect(apart.ok && apart.solids).toHaveLength(2);

      const missing = buildFeatureGhost(scene, { feature: "curve", parts: [ref(3), ref(9)] }, DEFAULT_MESH_CONFIG);
      expect(missing).toMatchObject({ ok: false, reason: "Those picks are not in the rendered scene." });
      const empty = buildFeatureGhost(scene, { feature: "curve", parts: [] }, DEFAULT_MESH_CONFIG);
      expect(empty.ok).toBe(false);
    });

    it("refuses a fork, a face and a solid in the build's words", () => {
      const box = located(block(), 2);
      located(seg([40, 0], [60, 0], 5), 3);
      located(seg([40, 0], [40, -10], 5), 4);
      located(select(face().onPlane("xy", 5)), 5);
      const scene = render() as Scene;
      const front = edgeAt(box, [0, 0, 5], [40, 0, 5]);

      const fork = buildFeatureGhost(scene, {
        feature: "curve", parts: [{ kind: "edge", ...front }, ref(3), ref(4)],
      }, DEFAULT_MESH_CONFIG);
      expect(fork).toMatchObject({
        ok: false, surface: true, reason: "curve: the pieces branch at (40, 0, 5); a curve cannot fork.",
      });

      const faceSelection = buildFeatureGhost(scene, { feature: "curve", parts: [ref(3), ref(5)] }, DEFAULT_MESH_CONFIG);
      expect(faceSelection).toMatchObject({ ok: false, surface: true, reason: "curve: piece 2 is a face selection; pick its edges." });
      const pickedFace = buildFeatureGhost(scene, {
        feature: "curve", parts: [{ kind: "face", shapeId: front.shapeId, index: 0 }],
      }, DEFAULT_MESH_CONFIG);
      expect(pickedFace).toMatchObject({ ok: false, surface: true, reason: "curve: piece 1 is a face selection; pick its edges." });
      const solid = buildFeatureGhost(scene, { feature: "curve", parts: [ref(2)] }, DEFAULT_MESH_CONFIG);
      expect(solid).toMatchObject({ ok: false, surface: true, reason: "curve: piece 1 is a solid; pick the edges to use." });
    });

    it("still reads the parts of a composite that is in the scene, which hid them", () => {
      located(seg([0, 0], [10, 0]), 2);
      located(seg([10, 0], [20, 0]), 3);
      const scene = getCurrentScene();
      const [a, b] = scene.getAllSceneObjects().filter(obj => obj instanceof Sketch);
      located(curve(a, b), 4);
      const rendered = render() as Scene;

      const again = buildFeatureGhost(rendered, { feature: "curve", parts: [ref(3), ref(2)] }, DEFAULT_MESH_CONFIG);
      expect(again).toMatchObject({ ok: true, solids: [{ kind: "wire" }] });
    });
  });

  describe("its edit dialog's sources", () => {
    it("resolves each part in the order written: a sketch and a curve by call site, an edge selection as entities", () => {
      const { rim, tail, br } = rimBridgeTail();
      located(rim, 3);
      located(tail, 4);
      located(br, 5);
      const path = located(curve(rim, br, tail), 6);
      const scene = render();
      expect(asObject(path).getError()).toBeNull();

      const index = scene.getAllSceneObjects().indexOf(asObject(path));
      const result = resolveFeatureSources(scene, { index, type: "curve", line: 6, column: 0 });
      expect(result.ok).toBe(true);
      if (result.ok && result.feature === "curve") {
        expect(result.parts).toHaveLength(3);
        expect(result.parts[0]).toMatchObject({ kind: "entities" });
        expect(result.parts[1]).toEqual({ kind: "sketch", filePath: FILE, line: 5, column: 0 });
        expect(result.parts[2]).toEqual({ kind: "sketch", filePath: FILE, line: 4, column: 0 });
      } else {
        throw new Error("expected the composite curve's sources");
      }
    });
  });

  describe("picks", () => {
    it("synthesizes edge picks as curve(...) arguments, one pick on its own too, and refuses a face", () => {
      const box = located(block(), 2);
      const scene = render();
      const front = edgeAt(box, [0, 0, 5], [40, 0, 5]);
      const left = edgeAt(box, [0, 0, 5], [0, 20, 5]);

      const one = synthesizeApplyFeature(scene, [{ shapeId: front.shapeId, sub: { type: "edge", index: front.index } }], "curve");
      expect(one.ok).toBe(true);
      if (one.ok) {
        expect(one.preview).toBe(`curve(${one.args})`);
        expect(one.spec.feature).toBe("curve");
        expect(one.spec.value).toBeUndefined();
      }
      const two = synthesizeApplyFeature(scene, [
        { shapeId: front.shapeId, sub: { type: "edge", index: front.index } },
        { shapeId: left.shapeId, sub: { type: "edge", index: left.index } },
      ], "curve");
      expect(two.ok).toBe(true);

      const withFace = synthesizeApplyFeature(scene, [
        { shapeId: front.shapeId, sub: { type: "edge", index: front.index } },
        { shapeId: front.shapeId, sub: { type: "face", index: 0 } },
      ], "curve");
      expect(withFace).toMatchObject({ ok: false, reason: "curve takes edges — pick edges only" });
    });
  });

  describe("CurveOperand.wires beside it", () => {
    it("still reads its argument in statement order, as the sources' own edges", () => {
      block();
      const first = asObject(frontRim());
      const second = asObject(leftRim());
      render();

      const sources = [...edgesOf(first), ...edgesOf(second)];
      // Statement order, whatever the order of the list: the front rim was selected first.
      expect(CurveOperand.edges([second, first], "path")).toEqual(sources);
      const inStatementOrder = CurveOperand.wires([second, first], "path");
      expect(inStatementOrder).toHaveLength(1);
      expect(inStatementOrder[0].getEdges().every(e => sources.some(source => source.isSame(e)))).toBe(true);

      const asGiven = CurveOperand.wiresAsGiven([second, first], "curve");
      expect(asGiven).toHaveLength(1);
      expect(asGiven[0].getEdges().map(run)).toEqual(through([[0, 20], [0, 0], [40, 0]], 5));
      expect(asGiven[0].getEdges().some(e => sources.some(source => source.isSame(e)))).toBe(false);
      [...inStatementOrder, ...asGiven].forEach(wire => wire.dispose());
    });

    it("refuses three ends at one point as the pieces given in order are refused, each in its own words", () => {
      const tee = asObject(segs([[[0, 0], [10, 0]], [[10, 0], [20, 0]], [[10, 0], [10, 10]]]));
      render();

      expect(() => CurveOperand.wires(tee, "path")).toThrow("path branches at (10, 0, 0); a curve cannot fork.");
      expect(() => CurveOperand.wire(tee, "sweep path")).toThrow("sweep path branches at (10, 0, 0); a curve cannot fork.");
      expect(() => CurveOperand.wiresAsGiven([tee], "curve")).toThrow("curve: the pieces branch at (10, 0, 0); a curve cannot fork.");
    });

    it("leaves an end on the middle of another edge two wires, where the pieces given in order are refused", () => {
      const touching = asObject(segs([[[0, 0], [20, 0]], [[10, 0], [10, 10]]]));
      render();

      const wires = CurveOperand.wires(touching, "path");
      expect(wires.map(wire => wire.getEdges().map(run))).toEqual([
        through([[0, 0], [20, 0]]),
        through([[10, 0], [10, 10]]),
      ]);
      expect(() => CurveOperand.wiresAsGiven([touching], "curve")).toThrow("curve: the pieces branch at (10, 0, 0); a curve cannot fork.");
      wires.forEach(wire => wire.dispose());
    });

    it("leaves a line that ends on a circle two wires, on its seam as on its middle, where the pieces given in order are refused both times", () => {
      // The circle's seam, where its two ends are, is (10, 0); (0, 10) is on its middle.
      const drawings = [
        { at: "10, 0, 0", draw: () => { circle([0, 0], 20); line([10, 0], [30, 0]); } },
        { at: "10, 0, 0", draw: () => { line([10, 0], [30, 0]); circle([0, 0], 20); } },
        { at: "0, 10, 0", draw: () => { circle([0, 0], 20); line([0, 10], [0, 30]); } },
      ].map(({ at, draw }) => ({ at, drawn: asObject(sketch("xy", draw)) }));
      render();

      for (const { at, drawn } of drawings) {
        const wires = CurveOperand.wires(drawn, "path");
        expect(wires.map(wire => wire.getEdges().length)).toEqual([1, 1]);
        expect(wires.filter(wire => wire.isClosed())).toHaveLength(1);
        wires.forEach(wire => wire.dispose());
        expect(() => CurveOperand.wiresAsGiven([drawn], "curve")).toThrow(`curve: the pieces branch at (${at}); a curve cannot fork.`);
      }
    });
  });
});
