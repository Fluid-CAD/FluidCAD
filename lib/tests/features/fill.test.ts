import { describe, it, expect } from "vitest";
import { setupOC, render, addToScene, expectDisplayConsumed } from "../setup.js";
import { getCurrentScene } from "../../scene-manager.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import cut from "../../core/cut.js";
import select from "../../core/select.js";
import repeat from "../../core/repeat.js";
import thicken from "../../core/thicken.js";
import fillet from "../../core/fillet.js";
import bridge from "../../core/bridge.js";
import plane from "../../core/plane.js";
import fill from "../../core/fill.js";
import { arc, circle, line, point, spline } from "../../core/2d/index.js";
import { edge, face } from "../../filters/index.js";
import { Fill } from "../../features/fill.js";
import { Fillet } from "../../features/fillet.js";
import { ExtrudeBase } from "../../features/extrude-base.js";
import { RepeatBase } from "../../features/repeat-base.js";
import { SelectSceneObject } from "../../features/select.js";
import { SceneObject } from "../../common/scene-object.js";
import { Edge } from "../../common/edge.js";
import { Face } from "../../common/face.js";
import { Shape } from "../../common/shape.js";
import { Solid } from "../../common/solid.js";
import { SceneTypes } from "../../common/scene-types.js";
import { Explorer } from "../../oc/explorer.js";
import { EdgeOps } from "../../oc/edge-ops.js";
import { ShapeProps } from "../../oc/props.js";
import { SurfaceClassifier } from "../../oc/surface-classifier.js";
import { DEFAULT_MESH_CONFIG } from "../../oc/mesh.js";
import { Point } from "../../math/point.js";
import { buildFeatureGhost, type FillGhostRequest, type GhostOperandRef } from "../../rendering/feature-ghost.js";
import type { Scene } from "../../rendering/scene.js";
import { synthesizeApplyFeature } from "../../selection/explain.js";
import { resolveFeatureSources } from "../../selection/feature-sources.js";
import { nameHintFor } from "../../selection/types.js";
import { CheckJs } from "../helpers/check-js.js";
import { continuityAt } from "../helpers/continuity.js";
import { expectOptionsCarried } from "../helpers/option-contract.js";
import { testRect } from "../helpers/profiles.js";
import { expectSoundSolid, filletLoss } from "../helpers/sound-solids.js";
import {
  area, asObject, boxOf, edgeAt, errorOf, expectNear, ghostBox, locatedIn, refusal, round, segs, sheetOf, sheetsOf, type Chain,
} from "../helpers/swept-surfaces.js";

const FILE = "/tmp/fill-test.fluid.js";
const located = <T>(value: T, line: number) => locatedIn(FILE, value, line);

/** The scene's objects, every removal applied. */
const shownIn = (scene: Scene) => new Set(scene.getAllSceneObjects());
const solidsOf = (feature: unknown) => asObject(feature).getShapes().filter((shape): shape is Solid => shape instanceof Solid);
const volumeOf = (shape: Shape) => round(ShapeProps.getProperties(shape.getShape()).volumeMm3);
const warningsOf = (feature: unknown) => asObject(feature).getWarnings();
const faceOf = (feature: unknown) => sheetOf(feature).getFaces()[0];
/** A fill's face as the kernel holds it: `plane` for the exact one, `fitted` for a surface fitted to the boundary. */
const surfaceOf = (feature: unknown) => {
  const surface = SurfaceClassifier.classify(faceOf(feature));
  return surface.kind === "plane" && !surface.recovered ? "plane" : "fitted";
};
const distanceTo = (feature: unknown, at: number[]) => EdgeOps.distancePointToShapeRaw(new Point(at[0], at[1], at[2]), sheetOf(feature).getShape());

const OPEN_HINT = "Add the missing side, or bridge the gap.";
const FIT_HINT = "Try position continuity, fewer guides, or split the boundary into simpler patches.";
const leftAtPosition = (index: number) =>
  `fill: edge ${index} lies between two faces and was matched by position only; list one of them in .adjacent().`;

/** A 40 × 20 × `height` block on the XY plane, x 0…40, y 0…20. */
function block(height = 10): ExtrudeBase {
  sketch("xy", () => {
    testRect(40, 20);
  });
  return extrude(height) as unknown as ExtrudeBase;
}

/** The block's top rim: its four edges at z = `height`. */
const topRim = (height = 10) => select(edge().onPlane("xy", height));

/** The block with a hole of diameter 10 through it at (20, 10): the hole's top rim lies between the top face and the hole's wall. */
function drilled() {
  const b = block();
  sketch(plane("xy", 10), () => {
    circle([20, 10], 10);
  });
  cut();
  // Declared here, ahead of the fill that reads them: a select() written inside a chained call runs after its statement.
  return {
    b,
    rim: select(edge().circle().onPlane("xy", 10)),
    top: select(face().onPlane("xy", 10)),
    wall: select(face().cylinder()),
  };
}

/** A cylinder of diameter 10 and height 10 standing apart at (100, 0), with the rim and the wall of its top. */
function drilledApart() {
  sketch("xy", () => {
    circle([100, 0], 10);
  });
  const post = extrude(10).surface();
  return { rim: post.endEdges(), wall: post };
}

/** A quarter arc of radius 10 about the Z axis, from the X axis to the Y axis, at height `z`. */
const quarter = (z = 0) => sketch(z === 0 ? "xy" : plane("xy", z), () => {
  arc([10, 0], [0, 10], [0, 0]);
});

/**
 * A gap in a quarter pipe of radius 10: one wall up to z = 30, one from
 * z = 40, and the two straight sides that close the gap between their
 * rims, drawn on the XZ and the YZ plane.
 */
function pipeGap() {
  const low = extrude(30, quarter()).surface();
  const high = extrude(30, quarter(40)).surface();
  const sideX = segs([[[10, 30], [10, 40]]], "xz");
  const sideY = segs([[[10, 30], [10, 40]]], "yz");
  const boundary = () => [low.endEdges(), sideX, high.startEdges(), sideY];
  const at = (share: number, z: number) => new Point(10 * Math.cos(share * Math.PI / 2), 10 * Math.sin(share * Math.PI / 2), z);
  /** Whether a fill meets both walls tangentially, at points along both rims. */
  const tangent = (feature: unknown) => [0.2, 0.5, 0.8].every(share =>
    continuityAt(faceOf(feature), sheetOf(low).getFaces()[0], at(share, 30)).g1
    && continuityAt(faceOf(feature), sheetOf(high).getFaces()[0], at(share, 40)).g1);
  return { low, high, sideX, sideY, boundary, tangent };
}

describe("fill", () => {
  setupOC();

  describe("a closed boundary", () => {
    it("fills a closed sketch with a surface of one flat face, and the sketch hides and stays readable", () => {
      const s = sketch("xy", () => {
        testRect(20, 10);
      });
      const fl = fill(s);
      const scene = render();

      expect(errorOf(fl)).toBeNull();
      const sheet = sheetOf(fl);
      expect(sheet.getFaces()).toHaveLength(1);
      expect(surfaceOf(fl)).toBe("plane");
      expect(area(sheet)).toBeCloseTo(200, 9);
      expect(boxOf([sheet])).toEqual({ x: [0, 20], y: [0, 10], z: [0, 0] });
      expect(warningsOf(fl)).toEqual([]);
      expectDisplayConsumed(scene, asObject(s));
      // Still readable: a second fill of the same sketch builds.
      expect(asObject(fl).getShapes(undefined, undefined, shownIn(scene))).toEqual([sheet]);
    });

    it("takes its pieces as arguments or as a list, in any order", () => {
      const bottom = segs([[[0, 0], [20, 0]]]);
      const right = segs([[[20, 0], [20, 10]]]);
      const rest = segs([[[20, 10], [0, 10]], [[0, 10], [0, 0]]]);
      const separate = fill(rest, bottom, right);
      const listed = fill([right, rest], bottom);
      render();
      for (const fl of [separate, listed]) {
        expect(errorOf(fl)).toBeNull();
        expect(area(sheetOf(fl))).toBeCloseTo(200, 9);
      }
    });

    it("builds from a mixed boundary: two edges of a solid, a sketch line and a bridge", () => {
      const b = block();
      const front = select(edge().onPlane("xy", 10).onPlane("xz", 0));
      const left = select(edge().onPlane("xy", 10).onPlane("yz", 0));
      const out = sketch(plane("xy", 10), () => ({ l: line([40, 0], [50, 10]) }));
      // From the far end of the line back to the far end of the left edge, (0, 20, 10).
      const back = bridge(out.geometries.l.end(), (left as Chain).end()).continuity("g0");
      const fl = fill(front, left, out, back);
      const scene = render();

      expect(scene.getRenderedObjects().filter(row => row.hasError).map(row => row.errorMessage)).toEqual([]);
      const sheet = sheetOf(fl);
      expect(sheet.getBoundaryEdges()).toHaveLength(4);
      expect(surfaceOf(fl)).toBe("plane");
      // The quadrilateral (0,0) (40,0) (50,10) (0,20) at z = 10.
      expect(area(sheet)).toBeCloseTo(700, 6);
      expect(boxOf([sheet]).z).toEqual([10, 10]);
      // The solid is as it was, and still on screen.
      const [solid] = solidsOf(b);
      expect(volumeOf(solid)).toBe(8000);
      expect(asObject(b).getShapes(undefined, undefined, shownIn(scene))).toEqual([solid]);
    });

    it("fills a loop that leaves every plane with a fitted surface through its edges", () => {
      const gap = pipeGap();
      // Kept apart, to read the fill's own surface: joined, it would hold the walls too.
      const fl = fill(...gap.boundary()).new();
      render();
      expect(errorOf(fl)).toBeNull();
      const sheet = sheetOf(fl);
      expect(surfaceOf(fl)).toBe("fitted");
      expect(sheet.getBoundaryEdges()).toHaveLength(4);
      expect(boxOf([sheet])).toEqual({ x: [0, 10], y: [0, 10], z: [30, 40] });
      // Close to the quarter pipe's 157.08 over the gap.
      expect(area(sheet)).toBeGreaterThan(155);
      expect(area(sheet)).toBeLessThan(160);
      expect(warningsOf(fl)).toEqual([]);
    });

    it("takes its boundary from a filter with no indices: the rim loops of a surface, and the chain of one rim edge", () => {
      sketch("xy", () => {
        circle([0, 0], 20);
      });
      const tube = extrude(30).surface();
      const top = fill(select(edge().boundary().farthest("z").withChain()));
      const bottom = fill(tube.boundaryEdges(edge().nearest("z").withChain()));
      render();
      for (const [fl, z] of [[top, 30], [bottom, 0]] as const) {
        expect(errorOf(fl)).toBeNull();
        const own = asObject(fl).getState(Fill.FACES_KEY) as Face[];
        expect(own).toHaveLength(1);
        expect(area(own[0])).toBeCloseTo(Math.PI * 100, 6);
        expect(boxOf(own).z).toEqual([z, z]);
      }
      // Each end joins the tube along its rim: the top makes a cup of it, the bottom closes the cup into a solid.
      expect(sheetsOf(tube)).toEqual([]);
      expect(sheetsOf(top)).toEqual([]);
      expectSoundSolid(solidsOf(bottom)[0], Math.PI * 100 * 30, 3);
    });
  });

  describe("a boundary that is not one closed loop", () => {
    it("refuses an open boundary, naming its two open ends", () => {
      const fl = fill(segs([[[0, 0], [20, 0]], [[20, 0], [20, 10]], [[20, 10], [0, 10]]]));
      render();
      expect(errorOf(fl)).toBe(refusal("fill: the boundary is not closed: it has open ends at (0, 0, 0) and (0, 10, 0).", OPEN_HINT));
      expect(sheetsOf(fl)).toEqual([]);
    });

    it("refuses two loops", () => {
      const fl = fill(sketch("xy", () => {
        testRect(20, 10);
        circle([50, 0], 10);
      }));
      render();
      expect(errorOf(fl)).toBe(refusal("fill: the boundary is 2 separate loops; a fill takes one.", "Give the edges of one loop."));
    });

    it("refuses a fork, a curve lying on an edge of the boundary, and a piece that is no curve", () => {
      const forked = fill(sketch("xy", () => {
        testRect(20, 10);
        line([20, 10], [30, 20]);
      }));
      const b = block();
      const doubled = fill(select(edge().onPlane("xy", 0)), segs([[[40, 0], [0, 0]]]));
      const solid = fill(b);
      render();
      expect(errorOf(forked)).toMatch(/^fill: the boundary branches at \(20, 10, 0\); a curve cannot fork\./);
      expect(errorOf(doubled)).toMatch(/^fill: two boundary pieces overlap at \(20, 0, 0\)\./);
      expect(errorOf(solid)).toMatch(/^fill: piece 1 is a solid; pick the edges to use\./);
    });

    it("refuses a call with no boundary, a piece that is no object, and a call inside a sketch", () => {
      expect(() => fill()).toThrow("fill: give the boundary to fill: the edges of one closed loop.");
      expect(() => fill([])).toThrow("fill: give the boundary to fill: the edges of one closed loop.");
      const s = segs([[[0, 0], [20, 0]]]);
      expect(() => (fill as Chain)(s, 3)).toThrow("fill: piece 2 of the boundary must be a curve — a sketch, a curve or a selection of edges; got 3.");
      expect(() => sketch("xy", () => {
        fill(s);
      })).toThrow("fill: is written outside a sketch; it fills a closed loop of edges with a surface.");
    });
  });

  describe("continuity", () => {
    it("matches the rim of a surface to the surface's face without .adjacent(), and warns of nothing", () => {
      const gap = pipeGap();
      // Each kept apart: joined, the first would take the walls the second is compared with.
      const plain = fill(...gap.boundary()).new();
      const fl = fill(...gap.boundary()).continuity("g1").new();
      render();

      expect(errorOf(fl)).toBeNull();
      expect(warningsOf(fl)).toEqual([]);
      expect(gap.tangent(fl)).toBe(true);
      // At position the fill creases against the walls.
      expect(gap.tangent(plain)).toBe(false);
      // The walls are as they were.
      expect(boxOf(sheetsOf(gap.low))).toEqual({ x: [0, 10], y: [0, 10], z: [0, 30] });
      expect(boxOf(sheetsOf(gap.high))).toEqual({ x: [0, 10], y: [0, 10], z: [40, 70] });
    });

    it("leaves the edges of a solid at position without .adjacent(), with a warning naming each", () => {
      block();
      const fl = fill(topRim()).continuity("g1");
      const scene = render();

      expect(errorOf(fl)).toBeNull();
      expect(warningsOf(fl)).toEqual([1, 2, 3, 4].map(leftAtPosition));
      // Nothing was matched, so the flat loop is filled with its plane.
      expect(surfaceOf(fl)).toBe("plane");
      expect(area(sheetOf(fl))).toBeCloseTo(800, 9);
      // The row carries the warnings, where the timeline reads them.
      expect(scene.getRenderedObject(asObject(fl))!.object.warnings).toEqual(warningsOf(fl));
    });

    it("matches an edge of a solid to the one of its two faces listed in .adjacent(), whatever the order of the chain", () => {
      const { rim, top } = drilled();
      const one = fill(rim).continuity("g1").adjacent(top);
      const other = fill(rim).adjacent(top).continuity("g1");
      const scene = render();

      for (const fl of [one, other]) {
        expect(errorOf(fl)).toBeNull();
        expect(warningsOf(fl)).toEqual([]);
        // Matched: the surface is fitted to the top face, and continues it over the hole.
        expect(surfaceOf(fl)).toBe("fitted");
        expect(area(sheetOf(fl))).toBeCloseTo(Math.PI * 25, 3);
        expect(boxOf([sheetOf(fl)]).z).toEqual([10, 10]);
        expect(scene.getRenderedObject(asObject(fl))!.object).not.toHaveProperty("warnings");
      }
      expect(asObject(one).serialize()).toEqual(asObject(other).serialize());
    });

    it("leaves an edge of a solid neither of whose faces is listed at position, with the warning", () => {
      const { b, rim } = drilled();
      const fl = fill(rim).continuity("g2").adjacent(b.startFaces());
      render();
      expect(errorOf(fl)).toBeNull();
      expect(warningsOf(fl)).toEqual([leftAtPosition(1), "fill: a face in .adjacent() is not beside the boundary."]);
      expect(surfaceOf(fl)).toBe("plane");
    });

    it("warns of a listed face that is not beside the boundary, each face of a selection counted and a surface given whole counted once", () => {
      const { b, rim, top } = drilled();
      const one = fill(rim).continuity("g1").adjacent(top, b.startFaces());
      const several = fill(rim).continuity("g1").adjacent(top, b.sideFaces());
      const gap = pipeGap();
      const whole = fill(...gap.boundary()).continuity("g1").adjacent(gap.low, gap.high, b).new();
      render();
      expect(warningsOf(one)).toEqual(["fill: a face in .adjacent() is not beside the boundary."]);
      expect(warningsOf(several)).toEqual(["fill: 4 faces in .adjacent() are not beside the boundary."]);
      // Each wall has its one face beside the boundary; the block has none.
      expect(warningsOf(whole)).toEqual(["fill: a face in .adjacent() is not beside the boundary."]);
      expect(gap.tangent(whole)).toBe(true);
    });

    it("refuses both faces beside an edge listed", () => {
      const { rim, top, wall } = drilled();
      const fl = fill(rim).continuity("g1").adjacent(top, wall);
      render();
      expect(errorOf(fl)).toBe(refusal(
        "fill: both faces beside edge 1 are in .adjacent(); list the one to be continuous with.",
        "An edge of a solid lies between two faces: the fill can continue only one of them.",
      ));
    });

    it("warns that .adjacent() has no effect with position continuity", () => {
      const { rim, top } = drilled();
      const fl = fill(rim).adjacent(top);
      render();
      expect(errorOf(fl)).toBeNull();
      expect(warningsOf(fl)).toEqual(["fill: .adjacent() has no effect with position continuity."]);
      expect(surfaceOf(fl)).toBe("plane");
    });

    it("matches a rim only to its face when that face is listed", () => {
      const gap = pipeGap();
      const lowOnly = fill(...gap.boundary()).continuity("g1").adjacent(gap.low).new();
      render();
      expect(errorOf(lowOnly)).toBeNull();
      expect(warningsOf(lowOnly)).toEqual([]);
      const lowWall = sheetOf(gap.low).getFaces()[0];
      const highWall = sheetOf(gap.high).getFaces()[0];
      const middle = (z: number) => new Point(10 * Math.SQRT1_2, 10 * Math.SQRT1_2, z);
      expect(continuityAt(faceOf(lowOnly), lowWall, middle(30)).g1).toBe(true);
      expect(continuityAt(faceOf(lowOnly), highWall, middle(40)).g1).toBe(false);
    });

    it("caps an opening whose wall stands square to it with a dome tangent to the wall: the end of a tube, a hole's rim with its wall listed", () => {
      const { rim, wall } = drilled();
      const boss = fill(rim).continuity("g1").adjacent(wall);
      sketch(plane("xy", 50), () => {
        circle([0, 0], 20);
      });
      const tube = extrude(30).surface();
      // Kept apart, to measure the dome against the tube's wall.
      const cap = fill(tube.endEdges()).continuity("g1").new();
      render();

      for (const fl of [cap, boss]) {
        expect(errorOf(fl)).toBeNull();
        expect(warningsOf(fl)).toEqual([]);
        expect(surfaceOf(fl)).toBe("fitted");
      }
      // Half as high as the opening is wide, close to a hemisphere, rising out of the tube.
      expect(distanceTo(cap, [0, 0, 90])).toBeLessThan(0.1);
      expect(distanceTo(cap, [0, 0, 80])).toBeGreaterThan(9);
      const tubeWall = sheetOf(tube).getFaces()[0];
      expect([0.5, 2, 3.5, 5].every(angle => continuityAt(faceOf(cap), tubeWall, new Point(10 * Math.cos(angle), 10 * Math.sin(angle), 80)).g1)).toBe(true);
      expect(distanceTo(boss, [20, 10, 15])).toBeLessThan(0.1);
    });

    it("builds a fill that cannot reach what was asked, and says so: a tangent at the corners of a half pipe's end, a curvature across a quarter pipe", () => {
      const half = extrude(30, sketch(plane("xy", 100), () => {
        arc([10, 0], [-10, 0], [0, 0]);
      })).surface();
      const chord = segs([[[10, 0], [-10, 0]]], plane("xy", 130) as unknown as SceneObject);
      const cornered = fill(half.endEdges(), chord).continuity("g1");
      const gap = pipeGap();
      const curved = fill(...gap.boundary()).continuity("g2").new();
      render();

      expect(errorOf(cornered)).toBeNull();
      expect(warningsOf(cornered)).toHaveLength(1);
      expect(warningsOf(cornered)[0]).toMatch(/^fill: the surface is up to (89|90)° off tangent to its adjacent faces\.$/);

      expect(errorOf(curved)).toBeNull();
      expect(warningsOf(curved)).toEqual(["fill: the surface does not match the curvature of its adjacent faces."]);
      // It is tangent to both walls all the same.
      expect(gap.tangent(curved)).toBe(true);
    });

    it("refuses the end of a square tube held tangent to its four walls, saying the faces meet at corners of the boundary", () => {
      sketch("xy", () => {
        testRect(20, 10);
      });
      const tube = extrude(8).surface();
      const fl = fill(tube.endEdges()).continuity("g1");
      const hole = drilledApart();
      const round = fill(hole.rim).continuity("g1").adjacent(hole.wall);
      render();
      // Refused before any fit: the first corner of the walk is named.
      expect(errorOf(fl)).toMatch(/^fill: the faces beside the boundary meet at an angle at \((0|20), (0|10), 8\): one surface cannot be tangent to both\.\nHint: Use position continuity, leave one of them out of \.adjacent\(\), or round the corner first \(a fillet on the edge between the two faces\)\.$/);
      // One wall all round has no corner: it is capped.
      expect(errorOf(round)).toBeNull();
    });

    it("refuses a value that is no continuity where the statement is written", () => {
      const s = segs([[[0, 0], [20, 0]]]);
      expect(() => (fill(s) as Chain).continuity("g3")).toThrow("fill: .continuity() takes 'g0', 'g1' or 'g2'.");
      expect(() => (fill(s) as Chain).adjacent(3)).toThrow("fill: .adjacent() takes faces: a face selection, or a surface or a solid for all of its faces.");
      expect(() => (fill(s) as Chain).guides("p")).toThrow("fill: .guides() takes points and curves: a vertex, a sketch, a curve or a selection of edges.");
    });
  });

  describe("guides", () => {
    const rectangle = () => sketch("xy", () => {
      testRect(20, 10);
    });

    it("passes through a sketch point, a vertex of a solid and a curve", () => {
      const peak = sketch(plane("xy", 3), () => ({ p: point([10, 5]) }));
      const byPoint = fill(rectangle()).guides(peak.geometries.p);

      const post = sketch(plane("xy", -20), () => {
        testRect(2, 2, { at: [9, 4] });
      });
      const pin = extrude(22, post).new() as unknown as ExtrudeBase;
      const byVertex = fill(rectangle()).guides((pin.endEdges(0) as Chain).start());

      const crown = sketch("xz", () => {
        arc([4, 1], [16, 1], [10, -3.5]).cw();
      });
      // A rectangle the XZ plane cuts down the middle, so the crown runs over it.
      const astride = sketch("xy", () => {
        testRect(20, 10, { at: [0, -5] });
      });
      const byCurve = fill(astride).guides(crown);
      const scene = render();

      expect(scene.getRenderedObjects().filter(row => row.hasError).map(row => row.errorMessage)).toEqual([]);
      for (const fl of [byPoint, byVertex, byCurve]) {
        expect(surfaceOf(fl)).toBe("fitted");
        expect(warningsOf(fl)).toEqual([]);
      }
      expect(distanceTo(byPoint, [10, 5, 3])).toBeLessThan(1e-6);
      expect(boxOf([sheetOf(byPoint)]).z).toEqual([0, 3]);
      // One corner of the pin's top, at z = 2: where its first top edge starts.
      const corners = [[9, 4, 2], [11, 4, 2], [11, 6, 2], [9, 6, 2]];
      expect(Math.min(...corners.map(corner => distanceTo(byVertex, corner)))).toBeLessThan(1e-3);
      // The crown, an arc of radius 7.5 about (10, 0, -3.5) on the XZ plane, peaks at z = 4.
      expect(distanceTo(byCurve, [10, 0, 4])).toBeLessThan(1e-3);
      // The guides are read, not used up: the sketches hide and stay readable, the pin stands.
      expectDisplayConsumed(scene, asObject(crown));
      expect(solidsOf(pin)).toHaveLength(1);
    });

    it("warns of a guide the surface does not reach, and builds", () => {
      const aside = sketch(plane("xy", 3), () => ({ p: point([100, 5]) }));
      const fl = fill(rectangle()).guides(aside.geometries.p);
      render();
      expect(errorOf(fl)).toBeNull();
      expect(warningsOf(fl)).toEqual(["fill: the surface passes up to 80 from its guides."]);
    });

    it("refuses a boundary that crosses itself, saying where", () => {
      // Two curves from [0, 0] to [30, 0] that swap sides on the way.
      const eight = sketch("xy", () => {
        spline([0, 0], [8, 4], [22, -4], [30, 0]);
        spline([0, 0], [10, -2], [24, 6], [30, 0]);
      });
      const fl = fill(eight);
      render();
      expect(errorOf(fl)).toMatch(/^fill: the boundary crosses itself at \(1\d(\.\d+)?, -?[0-2](\.\d+)?, 0\): no surface is bounded by it\.\nHint: Redraw the boundary so that no two of its curves cross or touch away from their ends\.$/);
      expect(sheetsOf(fl)).toEqual([]);
    });

    it("refuses guides the kernel cannot fit a surface to, with what went wrong", () => {
      const over = sketch(plane("xy", 3), () => ({ p: point([10, 5]) }));
      const under = sketch(plane("xy", -3), () => ({ p: point([10, 5]) }));
      const fl = fill(rectangle()).guides(over.geometries.p, under.geometries.p);
      const b = block();
      const faces = fill(rectangle()).guides(b);
      const nothing = select(edge().circle());
      const nowhere = fill(rectangle()).guides((nothing as Chain).start());
      render();
      expect(errorOf(nowhere)).toBe(refusal(
        "fill: guide 1 names no point.",
        "Check what the point is taken on: a selection that matches nothing has no start or end.",
      ));
      expect(errorOf(fl)).toBe(refusal("fill: could not fit a surface to this boundary (the kernel found no surface).", FIT_HINT));
      expect(sheetsOf(fl)).toEqual([]);
      expect(errorOf(faces)).toMatch(/^fill: guide 1 is a solid; pick the edges to use\./);
    });
  });

  describe("a select(…) given through a chain", () => {
    it("is claimed when given to .adjacent() or to .guides(), so a later bare fillet(2) does not take it", () => {
      const { rim } = drilled();
      const neighbour = select(face().onPlane("xy", 10)) as unknown as SelectSceneObject;
      expect(getCurrentScene().getLastSelection()).toBe(neighbour);
      const fl = fill(rim).continuity("g1").adjacent(neighbour);
      expect(neighbour.isClaimed()).toBe(true);

      const guide = select(edge().onPlane("xy", 0).onPlane("xz", 0)) as unknown as SelectSceneObject;
      expect(getCurrentScene().getLastSelection()).toBe(guide);
      fill(rim).guides(guide);
      expect(guide.isClaimed()).toBe(true);

      const rounded = fillet(2) as unknown as Fillet;
      expect(rounded.targetEdges).not.toContain(guide);
      expect(rounded.targetEdges).not.toContain(neighbour);
      const scene = render();
      expect(errorOf(fl)).toBeNull();
      // The selections' highlights leave the display; what they select stays readable.
      expectDisplayConsumed(scene, neighbour);
      expectDisplayConsumed(scene, asObject(rim));
    });
  });

  describe("accessors", () => {
    it("reads its one face and the loop it fills", () => {
      block();
      const fl = fill(topRim()) as unknown as Fill;
      const only = asObject(fl.faces());
      const rim = asObject(fl.boundaryEdges());
      addToScene(only);
      addToScene(rim);
      render();
      const sheet = sheetOf(fl);
      expect(fl.getState(Fill.FACES_KEY)).toEqual(sheet.getFaces());
      expect(only.getShapes()).toEqual(sheet.getFaces());
      expect(rim.getShapes()).toHaveLength(4);
      expect((rim.getShapes() as Edge[]).every(e => sheet.getBoundaryEdges().includes(e))).toBe(true);
    });
  });

  describe("single edges of a sketch", () => {
    /** A 20 by 10 rectangle drawn line by line with a fifth line apart from it, and a point 4 above its middle, each exported. */
    const drawn = () => {
      const outline = sketch("xy", () => ({
        a: line([0, 0], [20, 0]),
        b: line([20, 0], [20, 10]),
        c: line([20, 10], [0, 10]),
        d: line([0, 10], [0, 0]),
        spare: line([30, 0], [40, 0]),
      }));
      const marks = sketch(plane("xy", 4), () => ({ ridge: line([5, 5], [15, 5]), far: line([5, 8], [15, 8]) }));
      return { outline, marks };
    };

    it("fills the loop its boundary names edge by edge, hiding the edges it read and leaving the sketch's others on screen", () => {
      const { outline } = drawn();
      const g = outline.geometries;
      const fl = fill(g.a, g.b, g.c, g.d);
      const scene = render();

      expect(errorOf(fl)).toBeNull();
      expect(surfaceOf(fl)).toBe("plane");
      expect(area(sheetOf(fl))).toBeCloseTo(200, 9);
      for (const used of [g.a, g.b, g.c, g.d]) {
        expectDisplayConsumed(scene, asObject(used));
      }
      // The line the fill did not name is still drawn: a sketch is hidden only as far as it was used.
      expect(asObject(g.spare).getShapes(undefined, undefined, shownIn(scene))).toHaveLength(1);
    });

    it("mixes them with edges of a body, and refuses the ones that leave the loop open by its two ends", () => {
      const wall = extrude(10, segs([[[0, 0], [20, 0]]])).surface() as unknown as ExtrudeBase;
      const rest = sketch(plane("xy", 10), () => ({
        up: line([20, 0], [20, 10]),
        back: line([20, 10], [0, 10]),
        down: line([0, 10], [0, 0]),
      }));
      const closed = fill(wall.endEdges(), rest.geometries.up, rest.geometries.back, rest.geometries.down);
      const open = fill(wall.endEdges(), rest.geometries.up, rest.geometries.back);
      render();
      expect(errorOf(closed)).toBeNull();
      // Joined to the wall along its rim: one surface of the wall and the fill's own face.
      expect(sheetOf(closed).getFaces()).toHaveLength(2);
      expect(area(sheetOf(closed))).toBeCloseTo(400, 9);
      expect(area((asObject(closed).getState(Fill.FACES_KEY) as Face[])[0])).toBeCloseTo(200, 9);
      expect(errorOf(open)).toBe(refusal("fill: the boundary is not closed: it has open ends at (0, 0, 10) and (0, 10, 10).", OPEN_HINT));
    });

    it("takes one as a guide, the surface rising to it, and hides that edge alone", () => {
      const { outline, marks } = drawn();
      const g = outline.geometries;
      const fl = fill(g.a, g.b, g.c, g.d).guides(marks.geometries.ridge);
      const scene = render();
      expect(errorOf(fl)).toBeNull();
      expect(boxOf([sheetOf(fl)]).z[1]).toBeGreaterThan(3.9);
      expectDisplayConsumed(scene, asObject(marks.geometries.ridge));
      expect(asObject(marks.geometries.far).getShapes(undefined, undefined, shownIn(scene))).toHaveLength(1);
    });

    it("gives each edge back to its edit dialog by its own statement, which the preview reads the same edge from", () => {
      const outline = located(sketch("xy", () => ({
        a: located(line([0, 0], [20, 0]), 3),
        b: located(line([20, 0], [20, 10]), 4),
        c: located(line([20, 10], [0, 10]), 5),
        d: located(line([0, 10], [0, 0]), 6),
      })), 2);
      const g = outline.geometries;
      const fl = located(fill(g.a, g.b, g.c, g.d), 9);
      const scene = render();
      const index = scene.getAllSceneObjects().indexOf(asObject(fl));
      const result = resolveFeatureSources(scene, { index, type: "fill", line: 9, column: 0 });
      if (!result.ok || result.feature !== "fill") {
        throw new Error("expected the fill's sources");
      }
      expect(result.boundary).toEqual([3, 4, 5, 6].map(at => ({ kind: "sketch", filePath: FILE, line: at, column: 0 })));
      const ghost = buildFeatureGhost(scene, {
        feature: "fill",
        boundary: result.boundary.flatMap(slot => slot.kind === "sketch" ? [{ kind: "statement" as const, filePath: slot.filePath, line: slot.line }] : []),
        continuity: "g0", adjacent: [], guides: [], exclude: { filePath: FILE, line: 9 },
      }, DEFAULT_MESH_CONFIG);
      expect(ghost).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
      expect(ghost).not.toHaveProperty("approximate");
      expect(ghostBox(ghost)).toEqual({ x: [0, 20], y: [0, 10], z: [0, 0] });
    });

    it("types a sketch's exported edges as boundary pieces and guides", () => {
      const check = CheckJs.check({
        "model.fluid.js": [
          `import { sketch, line, fill } from "fluidcad/core";`,
          `const s = sketch("xy", () => { const a = line([0, 0], [20, 0]); const b = line([20, 0], [0, 10]); const c = line([0, 10], [0, 0]); return { a, b, c }; });`,
          `const fl = fill(s.geometries.a, s.geometries.b, s.geometries.c).guides(s.geometries.a);`,
        ].join("\n"),
      });
      expect(check.diagnostics()).toEqual([]);
      expect(check.typeOf("model.fluid.js", "fl")).toBe("IFill");
    });
  });

  describe("what it reads", () => {
    it("leaves the bodies beside it unchanged, and is a body of its own", () => {
      const b = block();
      const fl = fill(topRim()).continuity("g1").adjacent(b.endFaces());
      const scene = render();

      expect(errorOf(fl)).toBeNull();
      const [solid] = solidsOf(b);
      expect(asObject(b).getShapes(undefined, undefined, shownIn(scene))).toEqual([solid]);
      expect(volumeOf(solid)).toBe(8000);
      expect(solid.getFaces()).toHaveLength(6);
      // None of the fill's faces or edges is the solid's.
      const sheet = sheetOf(fl);
      expect(sheet.getFaces().some((f: Face) => solid.getFaces().some(own => own.isSame(f)))).toBe(false);
      expect(sheet.getEdges().some((e: Edge) => solid.getEdges().some(own => own.isSame(e)))).toBe(false);
    });
  });

  describe("the statement", () => {
    it("carries its boundary, continuity, adjacent faces and guides through the four methods", () => {
      const b = asObject(block());
      const rim = asObject(topRim());
      const faces = asObject(select(face().onPlane("xy", 10)));
      const guide = asObject(segs([[[5, 5], [15, 5]]]));
      const other = asObject(segs([[[0, 0], [20, 0]]]));
      const make = () => new Fill([rim]);
      expectOptionsCarried<Fill>(make, {
        boundary: tool => { (tool as unknown as { boundary: SceneObject[] }).boundary[0] = other; },
        continuity: tool => tool.continuity("g1"),
        adjacent: tool => tool.adjacent(faces),
        guides: tool => tool.guides(guide, [b]),
        new: tool => tool.new(),
      });
      expect(make().getDependencies()).toEqual([rim]);
      expect(make().continuity("g2").adjacent(faces).guides(guide).getDependencies()).toEqual([rim, faces, guide]);
      expect(make().getType()).toBe("fill");
      expect(make().getDisplayType()).toBe("Fill");
      expect(make().serialize()).toMatchObject({ continuity: "g0", adjacent: [], guides: [] });
      expect(Object.keys(make().serialize())).toEqual(["boundary", "continuity", "adjacent", "guides"]);
      expect(make().new().serialize()).toMatchObject({ operationMode: "new" });
      expect(SceneTypes.isEngineType("fill")).toBe(true);
      expect(nameHintFor("fill")).toBe("fl");
    });

    it("is typed as a fill: its options chain, and it answers faces() and boundaryEdges()", () => {
      const check = CheckJs.check({
        "model.fluid.js": [
          `import { sketch, extrude, circle, fill, select, thicken } from "fluidcad/core";`,
          `import { edge, face } from "fluidcad/filters";`,
          `const tube = extrude(10, sketch("xy", () => { circle([0, 0], 20); })).surface();`,
          `const cap = fill(tube.endEdges());`,
          `const apart = fill(tube.startEdges()).new().continuity("g1");`,
          `const smooth = fill(tube.startEdges(), [tube.endEdges()]).continuity("g1").adjacent(tube.sideFaces()).guides(select(edge().line()));`,
          `smooth.faces(0); smooth.boundaryEdges(); cap.faces(face().planar());`,
          `thicken(2, cap);`,
        ].join("\n"),
      });
      expect(check.diagnostics()).toEqual([]);
      expect(check.typeOf("model.fluid.js", "cap")).toBe("IFill");
      expect(check.typeOf("model.fluid.js", "smooth")).toBe("IFill");
      expect(check.typeOf("model.fluid.js", "apart")).toBe("IFill");
      const wrong = CheckJs.check({
        "model.fluid.js": [
          `import { sketch, circle, fill } from "fluidcad/core";`,
          `fill(sketch("xy", () => { circle([0, 0], 20); })).continuity("g3");`,
        ].join("\n"),
      });
      expect(wrong.diagnostics()).toHaveLength(1);
    });
  });

  describe("repeat()", () => {
    it("repeats the fill with its buckets", () => {
      const b = block();
      const fl = fill(b.endEdges());
      const r = repeat("linear", "z", { count: 2, offset: 50 }, fl) as unknown as RepeatBase;
      render();
      expect(errorOf(fl)).toBeNull();
      const [copy] = r.getInstanceRoots(1);
      expect(copy).toBeInstanceOf(Fill);
      expect(copy.getError()).toBeNull();
      const [sheet] = sheetsOf(copy);
      expect(boxOf([sheet])).toEqual({ x: [0, 40], y: [0, 20], z: [60, 60] });
      expect(copy.getState(Fill.FACES_KEY)).toEqual(sheet.getFaces());
      expect(copy.getState(Fill.BOUNDARY_EDGES_KEY)).toEqual(sheet.getBoundaryEdges());
    });
  });

  describe("a thickened fill", () => {
    it.each([2, -2])("thickens a flat fill by %d into a sound solid a fillet rounds", thickness => {
      const fl = fill(sketch("xy", () => {
        testRect(20, 10);
      }));
      const t = thicken(thickness, fl).new() as Chain;
      const f = fillet(0.5, t.endEdges());
      render();
      expect(errorOf(t)).toBeNull();
      // The fillet has taken the solid since: read what the thicken built.
      expectSoundSolid(asObject(t).getAddedShapes()[0], 400, 6);
      expect(errorOf(f)).toBeNull();
      // The rounds lose a little less at the four corners, where they meet.
      expectSoundSolid(solidsOf(f)[0], 400 - filletLoss(0.5, 60), 0);
    });

    it("thickens a fitted fill, tangent to the walls beside it, into a sound solid", () => {
      const gap = pipeGap();
      // The fill alone: joined, the walls would be thickened with it.
      const fl = fill(...gap.boundary()).continuity("g1").new();
      const t = thicken(1, fl).new();
      render();
      expect(errorOf(t)).toBeNull();
      const [solid] = solidsOf(t);
      // About the quarter pipe's wall over the gap, 1 thick: between its two sides' areas.
      expectSoundSolid(solid, volumeOf(solid), 6);
      expect(volumeOf(solid)).toBeGreaterThan(150);
      expect(volumeOf(solid)).toBeLessThan(175);
      // The fill was used up: the solid stands in for it.
      expect(sheetsOf(fl)).toEqual([]);
    });

    it("thickens the dome over a tube's end into a sound solid", () => {
      sketch("xy", () => {
        circle([0, 0], 20);
      });
      const tube = extrude(30).surface();
      const t = thicken(1, fill(tube.endEdges()).continuity("g1").new()).new();
      render();
      expect(errorOf(t)).toBeNull();
      const [solid] = solidsOf(t);
      expectSoundSolid(solid, volumeOf(solid), 6);
      // A shell 1 thick on a dome of about a hemisphere's area (628): inside or outside it.
      expect(volumeOf(solid)).toBeGreaterThan(550);
      expect(volumeOf(solid)).toBeLessThan(760);
    });

    it("caps a solid's opening so the cap thickens into the solid", () => {
      const { b, rim } = drilled();
      const fl = fill(rim);
      // Half to each side, whichever way the cap faces: a plug down the hole and a boss of the same size above it.
      const t = thicken(20, fl).symmetric();
      render();
      expect(errorOf(fl)).toBeNull();
      expect(errorOf(t)).toBeNull();
      const [solid] = solidsOf(t);
      expectSoundSolid(solid, 8000 + Math.PI * 25 * 10, 3);
      expect(boxOf([solid])).toEqual({ x: [0, 40], y: [0, 20], z: [0, 20] });
      expect(solidsOf(b)).toEqual([]);
    });
  });

  describe("the preview", () => {
    const ref = (line: number): GhostOperandRef => ({ kind: "statement", filePath: FILE, line });
    const request = (values: Partial<FillGhostRequest>): FillGhostRequest =>
      ({ feature: "fill", boundary: [], continuity: "g0", adjacent: [], guides: [], ...values });
    const preview = (scene: Scene, values: Partial<FillGhostRequest>) => buildFeatureGhost(scene, request(values), DEFAULT_MESH_CONFIG);

    it("draws the surface from a sketch, and from picked edges of a solid", () => {
      located(sketch("xy", () => {
        testRect(20, 10);
      }), 2);
      const b = located(block(), 3);
      const scene = render();

      const fromSketch = preview(scene, { boundary: [ref(2)] });
      expect(fromSketch).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
      expect(fromSketch).not.toHaveProperty("warnings");
      expect(ghostBox(fromSketch)).toEqual({ x: [0, 20], y: [0, 10], z: [0, 0] });

      const corners = [[0, 0, 10], [40, 0, 10], [40, 20, 10], [0, 20, 10]];
      const picks = corners.map((corner, i) => ({ kind: "edge" as const, ...edgeAt(b, corner, corners[(i + 1) % 4]) }));
      const fromPicks = preview(scene, { boundary: picks });
      expect(fromPicks).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
      expect(ghostBox(fromPicks)).toEqual({ x: [0, 40], y: [0, 20], z: [10, 10] });
    });

    it("carries the warnings the build would, beside the surface", () => {
      const b = located(block(), 2);
      const scene = render();
      const corners = [[0, 0, 10], [40, 0, 10], [40, 20, 10], [0, 20, 10]];
      const picks = corners.map((corner, i) => ({ kind: "edge" as const, ...edgeAt(b, corner, corners[(i + 1) % 4]) }));

      const tangent = preview(scene, { boundary: picks, continuity: "g1" });
      expect(tangent).toMatchObject({ ok: true, solids: [{ kind: "surface" }], warnings: [1, 2, 3, 4].map(leftAtPosition) });

      // The top face picked as the adjacent face: every edge is matched, and nothing is left to say.
      const solid = asObject(b).getShapes()[0];
      const faces = Explorer.findFacesWrapped(solid);
      const top = faces.findIndex(f => Math.abs(f.center().z - 10) < 1e-6);
      faces.forEach(f => f.dispose());
      const matched = preview(scene, { boundary: picks, continuity: "g1", adjacent: [{ kind: "face", shapeId: solid.id, index: top }] });
      expect(matched).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
      expect(matched).not.toHaveProperty("warnings");

      const position = preview(scene, { boundary: picks, adjacent: [{ kind: "face", shapeId: solid.id, index: top }] });
      expect(position).toMatchObject({ ok: true, warnings: ["fill: .adjacent() has no effect with position continuity."] });
    });

    it("matches the rim of a surface as the build does, from statements and from picked edges", () => {
      const gap = pipeGap();
      const [lowRim, sideX, highRim, sideY] = gap.boundary().map((piece, i) => located(asObject(piece), 2 + i));
      addToScene(lowRim);
      addToScene(highRim);
      const scene = render();
      expect([sideX, sideY].map(side => side.getError())).toEqual([null, null]);
      const boundary = [ref(2), ref(3), ref(4), ref(5)];
      const tangent = preview(scene, { boundary, continuity: "g1" });
      expect(tangent).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
      expect(tangent).not.toHaveProperty("warnings");
      expectNear(ghostBox(tangent), { x: [0, 10], y: [0, 10], z: [30, 40] });
      const curved = preview(scene, { boundary, continuity: "g2" });
      expect(curved).toMatchObject({ ok: true, warnings: ["fill: the surface does not match the curvature of its adjacent faces."] });
    });

    it("passes through a picked vertex and a guide statement", () => {
      located(sketch("xy", () => {
        testRect(20, 10);
      }), 2);
      const post = sketch(plane("xy", -20), () => {
        testRect(2, 2, { at: [9, 4] });
      });
      const pin = located(extrude(22, post).new(), 4);
      located(sketch(plane("xy", 5), () => ({ p: point([10, 5]) })).geometries.p, 6);
      const scene = render();

      const solid = asObject(pin).getShapes()[0];
      const vertices = Explorer.findVerticesWrapped(solid);
      const corner = vertices.findIndex(v => { const p = v.toPoint(); return Math.abs(p.x - 9) < 1e-6 && Math.abs(p.y - 4) < 1e-6 && Math.abs(p.z - 2) < 1e-6; });
      vertices.forEach(v => v.dispose());
      expect(corner).toBeGreaterThanOrEqual(0);
      const byVertex = preview(scene, { boundary: [ref(2)], guides: [{ kind: "vertex", shapeId: solid.id, index: corner }] });
      expect(byVertex).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
      expect(ghostBox(byVertex).z[1]).toBeGreaterThan(1.9);

      const byStatement = preview(scene, { boundary: [ref(2)], guides: [ref(6)] });
      expect(byStatement).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
      expect(ghostBox(byStatement).z[1]).toBeCloseTo(5, 1);
    });

    it("says why the build refuses, and shows nothing for a pick the scene no longer holds or an empty boundary", () => {
      located(sketch("xy", () => {
        testRect(20, 10);
        circle([50, 0], 10);
      }), 2);
      const scene = render();
      expect(preview(scene, { boundary: [ref(2)] })).toEqual({
        ok: false, surface: true, reason: "fill: the boundary is 2 separate loops; a fill takes one.",
      });
      const missing = preview(scene, { boundary: [ref(9)] });
      expect(missing.ok).toBe(false);
      expect(missing).not.toHaveProperty("surface");
      expect(preview(scene, {}).ok).toBe(false);
    });

    describe("of a boundary still open", () => {
      const OPEN = "fill: the boundary is not closed: it has open ends at (0, 0, 0) and (0, 10, 0).";
      /** Four lines of a 20 by 10 rectangle and a line apart from them, each on its own line of the file, 3 to 7. */
      const lines = () => located(sketch("xy", () => {
        located(line([0, 0], [20, 0]), 3);
        located(line([20, 0], [20, 10]), 4);
        located(line([20, 10], [0, 10]), 5);
        located(line([0, 10], [0, 0]), 6);
        located(line([0, 0], [20, 10]), 7);
      }), 2);

      it("draws the surface over the pieces closed by a straight segment across the one gap, marked approximate with the build's refusal", () => {
        lines();
        const scene = render();
        const three = preview(scene, { boundary: [ref(3), ref(4), ref(5)] });
        expect(three).toMatchObject({ ok: true, solids: [{ kind: "surface" }], approximate: OPEN });
        expect(three).not.toHaveProperty("warnings");
        expect(ghostBox(three)).toEqual({ x: [0, 20], y: [0, 10], z: [0, 0] });
        // Two sides are a triangle once closed.
        const two = preview(scene, { boundary: [ref(3), ref(4)] });
        expect(two).toMatchObject({ ok: true, approximate: "fill: the boundary is not closed: it has open ends at (0, 0, 0) and (20, 10, 0)." });
        expect(ghostBox(two)).toEqual({ x: [0, 20], y: [0, 10], z: [0, 0] });
        // Closed, the preview is the build's own: nothing approximate about it.
        expect(preview(scene, { boundary: [ref(3), ref(4), ref(5), ref(6)] })).not.toHaveProperty("approximate");
      });

      it("strings two runs that do not touch into one loop, each free end to the nearest", () => {
        lines();
        const scene = render();
        const opposite = preview(scene, { boundary: [ref(3), ref(5)] });
        expect(opposite).toMatchObject({
          ok: true,
          solids: [{ kind: "surface" }],
          approximate: "fill: the boundary is not closed: it has open ends at (0, 0, 0), (20, 0, 0), (20, 10, 0) and (0, 10, 0).",
        });
        expect(ghostBox(opposite)).toEqual({ x: [0, 20], y: [0, 10], z: [0, 0] });
      });

      it("keeps the continuity asked along the real edges, the closing segment a free curve", () => {
        const wall = located(extrude(10, quarter()).surface(), 3);
        const scene = render();
        const rim = edgeAt(wall, [10, 0, 10], [0, 10, 10]);
        const side = edgeAt(wall, [10, 0, 0], [10, 0, 10]);
        const open = preview(scene, {
          boundary: [{ kind: "edge", ...rim }, { kind: "edge", ...side }], continuity: "g1",
        });
        expect(open).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
        expect(open).toHaveProperty("approximate");
      });

      it("shows nothing but the refusal where no stand-in has an area: one straight edge, two in a line", () => {
        lines();
        located(segs([[[0, 30], [10, 30]], [[10, 30], [20, 30]]]), 12);
        const scene = render();
        expect(preview(scene, { boundary: [ref(3)] })).toEqual({
          ok: false, surface: true, reason: "fill: the boundary is not closed: it has open ends at (0, 0, 0) and (20, 0, 0).",
        });
        expect(preview(scene, { boundary: [ref(12)] })).toEqual({
          ok: false, surface: true, reason: "fill: the boundary is not closed: it has open ends at (0, 30, 0) and (20, 30, 0).",
        });
      });

      it("still refuses a fork in its own words, and leaves the build refusing an open boundary", () => {
        lines();
        const fl = located(fill(segs([[[0, 40], [20, 40]], [[20, 40], [20, 50]], [[20, 50], [0, 50]]])), 14);
        const scene = render();
        const forked = preview(scene, { boundary: [ref(3), ref(4), ref(7), ref(6)] });
        expect(forked).toMatchObject({ ok: false, surface: true });
        expect((forked as { reason: string }).reason).toContain("a curve cannot fork");
        expect(errorOf(fl)).toBe(refusal("fill: the boundary is not closed: it has open ends at (0, 40, 0) and (0, 50, 0).", OPEN_HINT));
        expect(sheetsOf(fl)).toEqual([]);
      });
    });

    it("reads the bodies beside the boundary as they were before the edited statement", () => {
      const { rim, top } = drilled();
      located(rim, 4);
      located(top, 5);
      located(fill(rim).continuity("g1").adjacent(top), 6);
      const scene = render();
      const edited = preview(scene, { boundary: [ref(4)], continuity: "g1", adjacent: [ref(5)], exclude: { filePath: FILE, line: 6 } });
      expect(edited).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
      expect(edited).not.toHaveProperty("warnings");
    });
  });

  describe("its edit dialog's sources", () => {
    it("resolves the boundary, the adjacent faces and the guides, a statement by call site, a selection as entities and a point opaque", () => {
      const { rim, top } = drilled();
      const boundary = located(rim, 4);
      const neighbour = located(top, 5);
      const crown = located(segs([[[18, 10], [22, 10]]], plane("xy", 10) as unknown as SceneObject), 6);
      const peak = sketch(plane("xy", 10), () => ({ p: point([20, 12]) }));
      const fl = located(fill(boundary).continuity("g1").adjacent(neighbour).guides(crown, peak.geometries.p.start()), 8);
      const scene = render();
      expect(errorOf(fl)).toBeNull();

      const index = scene.getAllSceneObjects().indexOf(asObject(fl));
      const result = resolveFeatureSources(scene, { index, type: "fill", line: 8, column: 0 });
      expect(result.ok && result.feature).toBe("fill");
      if (result.ok && result.feature === "fill") {
        expect(result.boundary).toHaveLength(1);
        expect(result.boundary[0]).toMatchObject({ kind: "entities", entities: [{ sub: { type: "edge" } }] });
        expect(result.adjacent).toHaveLength(1);
        expect(result.adjacent[0]).toMatchObject({ kind: "entities", entities: [{ sub: { type: "face" } }] });
        expect(result.guides).toHaveLength(2);
        expect(result.guides[0]).toEqual({ kind: "sketch", filePath: FILE, line: 6, column: 0 });
        // The sketch point is the vertex of the sketch lying at it.
        expect(result.guides[1]).toMatchObject({ kind: "entities", entities: [{ sub: { type: "vertex" } }] });
      }
    });

    it("resolves a guide point to a vertex the preview takes: a sketch point, the end of a sketch line, a corner of a solid; a point no vertex lies at stays opaque", () => {
      const outline = located(sketch("xy", () => {
        testRect(20, 10);
      }), 2);
      const marks = sketch(plane("xy", 3), () => ({ p: point([10, 5]), l: line([4, 2], [8, 2]) }));
      const post = sketch(plane("xy", -20), () => {
        testRect(2, 2, { at: [14, 6] });
      });
      const pin = extrude(22, post).new() as unknown as ExtrudeBase;
      const guides = [
        marks.geometries.p,
        marks.geometries.l.start(),
        (pin.endEdges(0) as Chain).start(),
        (pin.endFaces() as Chain).center(),
      ];
      const fl = located(fill(outline).guides(...guides), 9);
      const scene = render();
      expect(errorOf(fl)).toBeNull();

      const index = scene.getAllSceneObjects().indexOf(asObject(fl));
      const result = resolveFeatureSources(scene, { index, type: "fill", line: 9, column: 0 });
      if (!result.ok || result.feature !== "fill") {
        throw new Error("expected the fill's sources");
      }
      expect(result.guides.map(slot => slot.kind)).toEqual(["entities", "entities", "entities", "opaque"]);

      // Each vertex slot, sent back as the dialog's kept chip sends it, lies where the guide does...
      const refs = result.guides.flatMap(slot => slot.kind === "entities"
        ? slot.entities.map(entity => ({ kind: "vertex" as const, shapeId: entity.shapeId, index: entity.sub.index }))
        : []);
      const at = refs.map(ref => {
        const shape = scene.getAllSceneObjects().flatMap(obj => obj.getAddedShapes()).find(candidate => candidate.id === ref.shapeId)!;
        const vertex = Explorer.findVerticesWrapped(shape)[ref.index].toPoint();
        return [round(vertex.x), round(vertex.y), round(vertex.z)];
      });
      expect(at[0]).toEqual([10, 5, 3]);
      expect(at[1]).toEqual([4, 2, 3]);
      expect(at[2][2]).toBe(2);
      // ...and the preview through them rises to the guides, 3 above the sketch.
      const ghost = buildFeatureGhost(scene, {
        feature: "fill", boundary: [{ kind: "statement", filePath: FILE, line: 2 }], continuity: "g0", adjacent: [], guides: refs,
        exclude: { filePath: FILE, line: 9 },
      }, DEFAULT_MESH_CONFIG);
      expect(ghost).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
      expect(ghostBox(ghost).z[1]).toBeGreaterThan(2.9);
    });
  });

  describe("picks", () => {
    it("synthesizes a row of edge picks or of face picks as fill(...) arguments, and refuses a row of both", () => {
      const b = located(block(), 2);
      const scene = render();
      const solid = asObject(b).getShapes()[0];
      const edgePick = { shapeId: solid.id, sub: { type: "edge" as const, index: edgeAt(b, [0, 0, 10], [40, 0, 10]).index } };
      const faces = Explorer.findFacesWrapped(solid);
      const top = faces.findIndex(f => Math.abs(f.center().z - 10) < 1e-6);
      faces.forEach(f => f.dispose());
      const facePick = { shapeId: solid.id, sub: { type: "face" as const, index: top } };

      for (const pick of [edgePick, facePick]) {
        const picked = synthesizeApplyFeature(scene, [pick], "fill");
        expect(picked.ok).toBe(true);
        if (picked.ok) {
          expect(picked.preview).toBe(`fill(${picked.args})`);
          expect(picked.spec.feature).toBe("fill");
          expect(picked.spec.value).toBeUndefined();
        }
      }
      expect(synthesizeApplyFeature(scene, [edgePick, facePick], "fill")).toMatchObject({
        ok: false, reason: "fill takes edges for its boundary and guides and faces for its adjacent faces — pick one kind per row",
      });
    });
  });
});
