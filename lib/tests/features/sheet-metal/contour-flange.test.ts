import { describe, it, expect } from "vitest";
import { setupOC, render } from "../../setup.js";
import { getSceneManager } from "../../../scene-manager.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import tab from "../../../core/sheet-metal/tab.js";
import flange from "../../../core/sheet-metal/flange.js";
import contourFlange from "../../../core/sheet-metal/contour-flange.js";
import sketch from "../../../core/sketch.js";
import extrude from "../../../core/extrude.js";
import plane from "../../../core/plane.js";
import repeat from "../../../core/repeat.js";
import spline from "../../../core/2d/spline.js";
import { arc, line } from "../../../core/2d/index.js";
import type { Face } from "../../../common/face.js";
import type { Solid } from "../../../common/solid.js";
import type { SceneObject } from "../../../common/scene-object.js";
import type { Scene } from "../../../rendering/scene.js";
import { SceneTypes } from "../../../common/scene-types.js";
import { nameHintFor } from "../../../selection/types.js";
import { Point } from "../../../math/point.js";
import { Vector3d } from "../../../math/vector3d.js";
import { Explorer } from "../../../oc/explorer.js";
import { ShapeOps } from "../../../oc/shape-ops.js";
import { ShapeProps } from "../../../oc/props.js";
import { ShapeValidator } from "../../../oc/shape-validator.js";
import { ShapeInterference } from "../../../oc/shape-interference.js";
import { FaceOps } from "../../../oc/face-ops.js";
import { FaceQuery } from "../../../oc/face-query.js";
import { BendMath } from "../../../oc/sheet-metal/bend-math.js";
import { RulesLookup } from "../../../features/sheet-metal/rules-lookup.js";
import { SheetMetalRules } from "../../../features/sheet-metal/rules.js";
import { SheetModel, type SheetModelFailure } from "../../../features/sheet-metal/sheet-model.js";
import { ContourFlange } from "../../../features/sheet-metal/contour-flange.js";
import { Flange } from "../../../features/sheet-metal/flange.js";
import { FlangeCorners, type FlangeCut } from "../../../features/sheet-metal/flange-corners.js";
import { testRect } from "../../helpers/profiles.js";
import { expectOptionsCarried } from "../../helpers/option-contract.js";
import { radiusOf } from "../../helpers/sheet-metal-fixtures.js";
import { buildFeatureGhost, type ContourFlangeGhostRequest } from "../../../rendering/feature-ghost.js";
import { DEFAULT_MESH_CONFIG } from "../../../oc/mesh.js";
import { ghostBox, locatedIn } from "../../helpers/swept-surfaces.js";
import { resolveFeatureSources } from "../../../selection/feature-sources.js";

type Chain = any;
const object = (value: unknown) => value as SceneObject;
const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0;
const rad = (degrees: number) => degrees * Math.PI / 180;

const T = 2;
const R = 2;
const K = 0.45;

function solidsOf(scene: Scene): Solid[] {
  return scene.getAllSceneObjects()
    .filter(o => !o.isContainer())
    .flatMap(o => o.getShapes())
    .filter(shape => shape.isSolid()) as Solid[];
}

function errorsOf(scene: Scene): string[] {
  return scene.getAllSceneObjects().flatMap(o => o.getError() ? [`${o.getType()}: ${o.getError()}`] : []);
}

const volumeOf = (solid: Solid) => ShapeProps.getProperties(solid.getShape()).volumeMm3;

function boxOf(shape: Solid | Face) {
  const box = ShapeOps.getExactBoundingBox(shape.getShape());
  return {
    x: [round(box.minX), round(box.maxX)],
    y: [round(box.minY), round(box.maxY)],
    z: [round(box.minZ), round(box.maxZ)],
  };
}

function modelOf(scene: Scene, solid?: Solid): SheetModel {
  expect(errorsOf(scene)).toEqual([]);
  const solids = solidsOf(scene);
  if (!solid) {
    expect(solids).toHaveLength(1);
  }
  const answer = SheetModel.of(solid ?? solids[0], scene);
  if (SheetModel.isFailure(answer)) {
    throw new Error(`no sheet model: ${(answer as SheetModelFailure).reason}`);
  }
  return answer;
}

function expectValidSolid(solid: Solid) {
  expect(ShapeValidator.validate(solid.getShape()).findings).toEqual([]);
}

/**
 * Test only: the solid stands as its record says — each wall's two sides
 * parallel planes one thickness apart, each bend's two faces coaxial
 * cylinders, its inside one (on the side it folds towards) of the recorded
 * radius and its outside one of the radius and the thickness.
 */
function expectRecordHolds(model: SheetModel) {
  for (const wall of model.walls) {
    const a = FaceOps.getPlane(wall.facesA[0]);
    const b = FaceOps.getPlane(wall.facesB[0]);
    expect(Math.abs(a.normal.dot(b.normal))).toBeCloseTo(1, 9);
    expect(a.distanceToPlane(b)).toBeCloseTo(model.thickness, 9);
  }
  for (const bend of model.bends) {
    const faces = [...bend.facesA, ...bend.facesB];
    expect(faces.map(face => FaceQuery.forBuilding.surfaceType(face))).toEqual(['cylinder', 'cylinder']);
    const inside = bend.up ? bend.facesA[0] : bend.facesB[0];
    const outside = bend.up ? bend.facesB[0] : bend.facesA[0];
    expect(radiusOf(inside)).toBeCloseTo(bend.radius, 9);
    expect(radiusOf(outside)).toBeCloseTo(bend.radius + model.thickness, 9);
    const [one, other] = faces.map(face => FaceOps.axialSurfaceAxis(face)!);
    expect(Math.abs(one.direction.dot(other.direction))).toBeCloseTo(1, 9);
    expect(one.distanceToPoint(other.origin)).toBeCloseTo(0, 9);
  }
}

/** The area of a section: its walls, and each bend's annular sector. */
function sectionArea(walls: number[], bends: { angle: number; radius: number }[], thickness = T): number {
  return walls.reduce((sum, wall) => sum + wall * thickness, 0)
    + bends.reduce((sum, bend) => sum + rad(bend.angle) * thickness * (bend.radius + thickness / 2), 0);
}

/** The z of a flat face, the plane of a wall seen from the front. */
const zOf = (face: Face) => round(FaceOps.getPlane(face).origin.z);
const xOf = (face: Face) => round(FaceOps.getPlane(face).origin.x);

/** An empty scene, for a test that builds more than one model. */
function fresh() {
  getSceneManager().startScene();
  getSceneManager().setCurrentFile("");
}

/**
 * The profiles below are drawn on the front plane: sketch x is world x,
 * sketch y is world z, and its normal is −y, so a contour flange that
 * starts a part is swept towards −y. Looking along a profile from its
 * start with that normal towards the eye, "left" of a segment heading +x
 * is +z.
 */
/** An L: 50 along x, then 30 up. */
function lProfile() {
  return sketch("xz", () => {
    line([0, 0], [50, 0]);
    line([50, 0], [50, 30]);
  });
}

/** A Z: 40 along x, 30 up, 40 along x. */
function zProfile() {
  return sketch("xz", () => {
    line([0, 0], [40, 0]);
    line([40, 0], [40, 30]);
    line([40, 30], [80, 30]);
  });
}

/** A U: 30 down, 60 along x, 30 up. */
function uProfile() {
  return sketch("xz", () => {
    line([0, 30], [0, 0]);
    line([0, 0], [60, 0]);
    line([60, 0], [60, 30]);
  });
}

/** A hat: a 20 brim, 30 up, 40 across, 30 down, a 20 brim. */
function hatProfile() {
  return sketch("xz", () => {
    line([0, 0], [20, 0]);
    line([20, 0], [20, 30]);
    line([20, 30], [60, 30]);
    line([60, 30], [60, 0]);
    line([60, 0], [80, 0]);
  });
}

/** A 100 × 60 base tab on the XY plane, 2 thick: bottom at z = 0 (side A), top at z = 2 (side B). */
function basePlate(): Chain {
  const s = sketch("xy", () => { testRect(100, 60); });
  return tab(s);
}

/**
 * The base's edges as its tab lists them.
 * `topLong` (`endEdges(1)`): on the top face along y = 0, from x = 0 to 100; a wall grown from it heads towards −y, up is +z.
 * `topShort` (`endEdges(0)`): on the top face along x = 0, from y = 60 to 0; a wall grown from it heads towards −x.
 */
const topLong = (base: Chain) => base.endEdges(1);
const topShort = (base: Chain) => base.endEdges(0);

/**
 * An L for the top long edge, on the side plane at x = 0 (sketch x is
 * world y, sketch y is world z): from the edge 30 up, then 20 out (−y).
 */
function edgeL(at = 0) {
  return sketch(plane("yz", at), () => {
    line([0, 2], [0, 32]);
    line([0, 32], [-20, 32]);
  });
}

describe("contourFlange", () => {
  setupOC();

  describe("starting a part: an L profile 50 / 30, 120 deep", () => {
    /** The inside radius at the corner is the rules'; the drawn face is rounded by it, or by it and the thickness. */
    it("left (the default): the profile is the outside of the L; 2 walls, 1 bend of the rules' radius", () => {
      sheetMetal(2);
      const cf = contourFlange(lProfile()).distance(120);
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(2);
      expect(model.bends).toHaveLength(1);
      const [bend] = model.bends;
      expect([bend.radius, bend.angle, bend.kFactor, bend.up, bend.walls]).toEqual([R, 90, K, false, [0, 1]]);
      expect(model.walls.every(wall => wall.feature === object(cf))).toBe(true);
      expect(model.thickness).toBe(2);
      // The drawn lines are the outside of the corner: rounded by r + t there.
      const setback = BendMath.setback(90, R, T);
      expect(boxOf(model.solid)).toEqual({ x: [0, 50], y: [-120, 0], z: [0, 30] });
      expect(volumeOf(model.solid)).toBeCloseTo(sectionArea([50 - setback, 30 - setback], [{ angle: 90, radius: R }]) * 120, 6);
      // Side A is the face on the drawn line: the horizontal wall's at z = 0, its other side at z = 2.
      expect([zOf(model.walls[0].facesA[0]), zOf(model.walls[0].facesB[0])]).toEqual([0, 2]);
      expect([xOf(model.walls[1].facesA[0]), xOf(model.walls[1].facesB[0])]).toEqual([50, 48]);
      expect(radiusOf(bend.facesA[0])).toBeCloseTo(R + T, 9);
      expectRecordHolds(model);
    });

    it("right: the profile is the inside of the L, rounded by the rules' radius", () => {
      sheetMetal(2);
      contourFlange(lProfile()).distance(120).side("right");
      const model = modelOf(render());
      expectValidSolid(model.solid);
      const [bend] = model.bends;
      expect([bend.radius, bend.angle, bend.up, bend.walls]).toEqual([R, 90, true, [0, 1]]);
      const setback = BendMath.insideSetback(90, R);
      expect(boxOf(model.solid)).toEqual({ x: [0, 52], y: [-120, 0], z: [-2, 30] });
      expect(volumeOf(model.solid)).toBeCloseTo(sectionArea([50 - setback, 30 - setback], [{ angle: 90, radius: R }]) * 120, 6);
      expect([zOf(model.walls[0].facesA[0]), zOf(model.walls[0].facesB[0])]).toEqual([0, -2]);
      expect([xOf(model.walls[1].facesA[0]), xOf(model.walls[1].facesB[0])]).toEqual([50, 52]);
      expect(radiusOf(bend.facesA[0])).toBeCloseTo(R, 9);
      expectRecordHolds(model);
    });

    it("center: the profile is the middle of the sheet, rounded by r + t/2", () => {
      sheetMetal(2);
      contourFlange(lProfile()).distance(120).side("center");
      const model = modelOf(render());
      expectValidSolid(model.solid);
      const [bend] = model.bends;
      expect([bend.radius, bend.angle, bend.up]).toEqual([R, 90, false]);
      const setback = (R + T / 2) * Math.tan(rad(45));
      expect(boxOf(model.solid)).toEqual({ x: [0, 51], y: [-120, 0], z: [-1, 30] });
      expect(volumeOf(model.solid)).toBeCloseTo(sectionArea([50 - setback, 30 - setback], [{ angle: 90, radius: R }]) * 120, 6);
      expect([zOf(model.walls[0].facesA[0]), zOf(model.walls[0].facesB[0])]).toEqual([-1, 1]);
      expectRecordHolds(model);
    });

    it("two distances and symmetric: along the normal (−y), then against it", () => {
      sheetMetal(2);
      contourFlange(lProfile()).distance(80, 40);
      expect(boxOf(modelOf(render()).solid).y).toEqual([-80, 40]);
      fresh();
      sheetMetal(2);
      contourFlange(lProfile()).distance(120).symmetric();
      expect(boxOf(modelOf(render()).solid).y).toEqual([-60, 60]);
      fresh();
      sheetMetal(2);
      contourFlange(lProfile()).distance(0, 50);
      expect(boxOf(modelOf(render()).solid).y).toEqual([0, 50]);
    });

    it("follows the statement's radius and K-factor, and the rules' thickness when it changes", () => {
      sheetMetal(2);
      contourFlange(lProfile()).distance(120).radius(1).kFactor(0.3);
      let model = modelOf(render());
      expect(model.bends.map(bend => [bend.radius, bend.kFactor])).toEqual([[1, 0.3]]);
      expect(volumeOf(model.solid)).toBeCloseTo(sectionArea([47, 27], [{ angle: 90, radius: 1 }]) * 120, 6);
      expectRecordHolds(model);
      fresh();
      sheetMetal(3);
      contourFlange(lProfile()).distance(120);
      model = modelOf(render());
      // Rules 3: radius 3 by default, the outside rounded by 6.
      expect([model.thickness, model.bends[0].radius]).toEqual([3, 3]);
      expect(volumeOf(model.solid)).toBeCloseTo(sectionArea([44, 24], [{ angle: 90, radius: 3 }], 3) * 120, 6);
      expectRecordHolds(model);
    });
  });

  describe("starting a part: other profiles", () => {
    it("a Z: 3 walls, 2 bends turning opposite ways", () => {
      sheetMetal(2);
      contourFlange(zProfile()).distance(100);
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(3);
      expect(model.bends.map(bend => [bend.radius, bend.angle, bend.up, bend.walls])).toEqual([
        [R, 90, false, [0, 1]],
        [R, 90, true, [1, 2]],
      ]);
      // The first corner turns away from the sheet (rounded by 4), the second towards it (by 2).
      const out = BendMath.setback(90, R, T);
      const into = BendMath.insideSetback(90, R);
      expect(boxOf(model.solid)).toEqual({ x: [0, 80], y: [-100, 0], z: [0, 32] });
      expect(volumeOf(model.solid)).toBeCloseTo(
        sectionArea([40 - out, 30 - out - into, 40 - into], [{ angle: 90, radius: R }, { angle: 90, radius: R }]) * 100, 6);
      expectRecordHolds(model);
    });

    it("a U: 3 walls, 2 bends turning the same way", () => {
      sheetMetal(2);
      contourFlange(uProfile()).distance(100);
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(model.bends.map(bend => [bend.angle, bend.up, bend.walls])).toEqual([[90, false, [0, 1]], [90, false, [1, 2]]]);
      const out = BendMath.setback(90, R, T);
      expect(boxOf(model.solid)).toEqual({ x: [0, 60], y: [-100, 0], z: [0, 30] });
      expect(volumeOf(model.solid)).toBeCloseTo(
        sectionArea([30 - out, 60 - 2 * out, 30 - out], [{ angle: 90, radius: R }, { angle: 90, radius: R }]) * 100, 6);
      expectRecordHolds(model);
    });

    it("a hat: 5 walls, 4 bends, the outer two turning one way and the inner two the other", () => {
      sheetMetal(2);
      contourFlange(hatProfile()).distance(120);
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(5);
      expect(model.bends.map(bend => [bend.radius, bend.angle, bend.up, bend.walls])).toEqual([
        [R, 90, false, [0, 1]],
        [R, 90, true, [1, 2]],
        [R, 90, true, [2, 3]],
        [R, 90, false, [3, 4]],
      ]);
      const out = BendMath.setback(90, R, T);
      const into = BendMath.insideSetback(90, R);
      const walls = [20 - out, 30 - out - into, 40 - 2 * into, 30 - into - out, 20 - out];
      expect(boxOf(model.solid)).toEqual({ x: [0, 80], y: [-120, 0], z: [0, 32] });
      expect(volumeOf(model.solid)).toBeCloseTo(sectionArea(walls, Array(4).fill({ angle: 90, radius: R })) * 120, 6);
      expectRecordHolds(model);
    });

    it("an arc drawn on the inside of a corner, radius 5: one bend of radius 5, no bend added", () => {
      sheetMetal(2);
      const s = sketch("xz", () => {
        line([0, 0], [40, 0]);
        arc([40, 0], [45, 5], [40, 5]);
        line([45, 5], [45, 30]);
      });
      contourFlange(s).distance(100).side("right");
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(2);
      expect(model.bends.map(bend => [bend.radius, bend.angle, bend.up, bend.walls])).toEqual([[5, 90, true, [0, 1]]]);
      expect(volumeOf(model.solid)).toBeCloseTo(sectionArea([40, 25], [{ angle: 90, radius: 5 }]) * 100, 6);
      expect(boxOf(model.solid)).toEqual({ x: [0, 47], y: [-100, 0], z: [-2, 30] });
      expectRecordHolds(model);
    });

    it("a rolled region: an arc of radius 20 between two walls is one bend of its inside radius, 18 on the outside of it", () => {
      sheetMetal(2);
      const s = sketch("xz", () => {
        line([0, 0], [30, 0]);
        arc([30, 0], [50, 20], [30, 20]);
        line([50, 20], [50, 50]);
      });
      contourFlange(s).distance(100);
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(model.bends.map(bend => [bend.radius, bend.angle, bend.up, bend.walls])).toEqual([[18, 90, false, [0, 1]]]);
      expect(volumeOf(model.solid)).toBeCloseTo(sectionArea([30, 30], [{ angle: 90, radius: 18 }]) * 100, 6);
      expect(boxOf(model.solid)).toEqual({ x: [0, 50], y: [-100, 0], z: [0, 50] });
      expectRecordHolds(model);
    });

    it("a profile ending in an arc: a rolled end, a bend joining one wall", () => {
      sheetMetal(2);
      const s = sketch("xz", () => {
        line([0, 0], [30, 0]);
        arc([30, 0], [40, 10], [30, 10]);
      });
      contourFlange(s).distance(50).side("right");
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(1);
      expect(model.bends.map(bend => [bend.radius, bend.angle, bend.walls])).toEqual([[10, 90, [0]]]);
      expectRecordHolds(model);
    });

    it("an L with its corner drawn as a fillet of r + t is the same part as the sharp L", () => {
      sheetMetal(2);
      contourFlange(lProfile()).distance(120);
      const sharp = modelOf(render());
      const sharpVolume = volumeOf(sharp.solid);
      const sharpBox = boxOf(sharp.solid);
      fresh();
      sheetMetal(2);
      const s = sketch("xz", () => {
        line([0, 0], [46, 0]);
        arc([46, 0], [50, 4], [46, 4]);
        line([50, 4], [50, 30]);
      });
      contourFlange(s).distance(120);
      const drawn = modelOf(render());
      expectValidSolid(drawn.solid);
      expect(drawn.bends.map(bend => [bend.radius, bend.angle, bend.up])).toEqual([[R, 90, false]]);
      expect(volumeOf(drawn.solid)).toBeCloseTo(sharpVolume, 6);
      expect(boxOf(drawn.solid)).toEqual(sharpBox);
    });

    it("a hat with two corners drawn as fillets and two left sharp: still 5 walls and 4 bends of the rules' radius", () => {
      sheetMetal(2);
      const s = sketch("xz", () => {
        line([0, 0], [16, 0]);
        arc([16, 0], [20, 4], [16, 4]);
        line([20, 4], [20, 30]);
        line([20, 30], [60, 30]);
        line([60, 30], [60, 4]);
        arc([60, 4], [64, 0], [64, 4]);
        line([64, 0], [80, 0]);
      });
      contourFlange(s).distance(120);
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(5);
      expect(model.bends.map(bend => [bend.radius, bend.up])).toEqual([[R, false], [R, true], [R, true], [R, false]]);
      const out = BendMath.setback(90, R, T);
      const into = BendMath.insideSetback(90, R);
      const walls = [20 - out, 30 - out - into, 40 - 2 * into, 30 - into - out, 20 - out];
      expect(volumeOf(model.solid)).toBeCloseTo(sectionArea(walls, Array(4).fill({ angle: 90, radius: R })) * 120, 6);
      expectRecordHolds(model);
    });

    it("an obtuse and an acute corner: the bends turn by the corners' angles", () => {
      sheetMetal(2);
      const s = sketch("xz", () => {
        line([0, 0], [40, 0]);
        line([40, 0], [60, 20]);
        line([60, 20], [40, 40]);
      });
      contourFlange(s).distance(60).side("right");
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(model.bends.map(bend => [round(bend.angle), bend.radius])).toEqual([[45, R], [90, R]]);
      // On the right of the profile the drawn lines are the insides of both corners.
      const first = BendMath.insideSetback(45, R);
      const second = BendMath.insideSetback(90, R);
      const walls = [40 - first, Math.hypot(20, 20) - first - second, Math.hypot(20, 20) - second];
      expect(volumeOf(model.solid)).toBeCloseTo(sectionArea(walls, [{ angle: 45, radius: R }, { angle: 90, radius: R }]) * 60, 6);
      expectRecordHolds(model);
    });

    it("joins a plate it touches, as a new body with .new()", () => {
      sheetMetal(2);
      basePlate();
      const s = sketch("xz", () => {
        line([100, 2], [100, 30]);
        line([100, 30], [130, 30]);
      });
      contourFlange(s).distance(60, 0).side("right").new();
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(solidsOf(scene)).toHaveLength(2);
    });

    it("names its faces and its far end's edges", () => {
      sheetMetal(2);
      const cf = contourFlange(lProfile()).distance(120) as Chain;
      const starts = cf.startFaces();
      const ends = cf.endFaces();
      const bends = cf.bendFaces();
      const tips = cf.endEdges();
      const next = flange(10, cf.endEdges(1));
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const [start, end, bend, tip] = [starts, ends, bends, tips].map(pick => {
        const selection = object(pick);
        selection.build({ getSceneObjects: () => scene.getAllSceneObjects() } as never);
        return selection.getShapes();
      });
      expect(start).toHaveLength(2);
      expect(end).toHaveLength(2);
      expect(bend).toHaveLength(2);
      // The far end's two long edges, as built: on the profile's side (x = 50), then the other (x = 48).
      expect(tip.map((edge: Chain) => round(edge.getFirstPoint().x))).toEqual([50, 48]);
      expect(tip.map((edge: Chain) => round(edge.getFirstPoint().z))).toEqual([30, 30]);
      // A flange takes the inner one: the part grows a third wall.
      const model = modelOf(scene);
      expect(model.walls).toHaveLength(3);
      expect(model.bends.map(bend => bend.feature)).toEqual([object(cf), object(next)]);
    });
  });

  describe("along an edge of a tab", () => {
    it("an L up and out from the top long edge: the bend starts on the edge, 3 walls, 2 bends turning opposite ways", () => {
      sheetMetal(2);
      const base = basePlate();
      const cf = contourFlange(edgeL(), topLong(base));
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(3);
      expect(model.bends.map(bend => [bend.radius, bend.angle, bend.kFactor, bend.up, bend.walls])).toEqual([
        [R, 90, K, false, [0, 1]],
        [R, 90, K, true, [1, 2]],
      ]);
      expect(model.walls.slice(1).every(wall => wall.feature === object(cf))).toBe(true);
      // The bend from the wall starts on the edge: the profile stands one inside setback out from where it was drawn.
      const attach = BendMath.insideSetback(90, R);
      const top = BendMath.setback(90, R, T);
      expect(boxOf(model.solid)).toEqual({ x: [0, 100], y: [-(20 + attach), 60], z: [0, 32] });
      expect(volumeOf(model.solid)).toBeCloseTo(
        100 * 60 * 2 + 100 * sectionArea([30 - attach - top, 20 - top], [{ angle: 90, radius: R }, { angle: 90, radius: R }]), 6);
      // The vertical wall's face on the profile's side (side B, continuing the plate's top face) faces the plate.
      expect(FaceOps.getPlane(model.walls[1].facesB[0]).origin.y).toBeCloseTo(-attach, 9);
      expectRecordHolds(model);
      expect(object(cf).getWarnings()).toEqual([]);
    });

    it("a profile leaving the edge in the wall's plane continues the wall, with no bend at the edge", () => {
      sheetMetal(2);
      const base = basePlate();
      const s = sketch(plane("yz", 0), () => {
        line([0, 2], [-10, 2]);
        line([-10, 2], [-10, 22]);
      });
      const cf = contourFlange(s, topLong(base));
      const model = modelOf(render());
      expectValidSolid(model.solid);
      // The strip continuing the plate in its plane merges with it: one wall, the plate's; one bend, up 8 out from the edge.
      expect(model.walls).toHaveLength(2);
      expect(model.walls.map(wall => wall.feature === object(cf))).toEqual([false, true]);
      expect(model.bends.map(bend => [bend.radius, bend.angle, bend.up, bend.walls])).toEqual([[R, 90, false, [0, 1]]]);
      const into = BendMath.insideSetback(90, R);
      expect(boxOf(model.solid)).toEqual({ x: [0, 100], y: [-12, 60], z: [0, 22] });
      expect(volumeOf(model.solid)).toBeCloseTo(100 * 60 * 2 + 100 * sectionArea([10 - into, 20 - into], [{ angle: 90, radius: R }]), 6);
      expectRecordHolds(model);
    });

    it("a profile down from the top edge folds away from it: the plate's top face goes round the outside", () => {
      sheetMetal(2);
      const base = basePlate();
      const s = sketch(plane("yz", 0), () => {
        line([0, 2], [0, -28]);
      });
      contourFlange(s, topLong(base));
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(model.bends.map(bend => [bend.radius, bend.angle, bend.up])).toEqual([[R, 90, true]]);
      // The drawn line is the outside of this bend, rounded by r + t: the wall stands 4 out, 26 long below the edge plane.
      const out = BendMath.setback(90, R, T);
      expect(boxOf(model.solid)).toEqual({ x: [0, 100], y: [round(-out), 60], z: [-28, 2] });
      expect(volumeOf(model.solid)).toBeCloseTo(100 * 60 * 2 + 100 * sectionArea([30 - out], [{ angle: 90, radius: R }]), 6);
      expectRecordHolds(model);
    });

    it("partial: .width(50) centred on the edge, the wall left whole (the bend starts on the edge: no relief)", () => {
      sheetMetal(2);
      const base = basePlate();
      contourFlange(edgeL(), topLong(base)).width(50);
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(3);
      expect(model.walls.slice(1).map(wall => boxOf(wall.facesA[0]).x)).toEqual([[25, 75], [25, 75]]);
      const attach = BendMath.insideSetback(90, R);
      const top = BendMath.setback(90, R, T);
      expect(volumeOf(model.solid)).toBeCloseTo(
        100 * 60 * 2 + 50 * sectionArea([30 - attach - top, 20 - top], [{ angle: 90, radius: R }, { angle: 90, radius: R }]), 6);
      expectRecordHolds(model);
    });

    it("partial: .width(30).offset(10, 'end') and .inset(10, 20) place it from the edge's ends", () => {
      sheetMetal(2);
      contourFlange(edgeL(), topLong(basePlate())).width(30).offset(10, "end");
      let model = modelOf(render());
      expect(boxOf(model.walls[1].facesA[0]).x).toEqual([60, 90]);
      fresh();
      sheetMetal(2);
      contourFlange(edgeL(), topLong(basePlate())).inset(10, 20);
      model = modelOf(render());
      expect(boxOf(model.walls[1].facesA[0]).x).toEqual([10, 80]);
      expectRecordHolds(model);
    });

    describe("along two neighbouring edges, mitred", () => {
      /** The faces of `solid` whose plane is square to `normal`, and the distance between the two such planes. */
      function mitreFaces(solid: Solid, normal: Vector3d) {
        const faces = solid.getFaces().filter(face => {
          const p = FaceOps.tryGetPlane(face);
          return p !== null && Math.abs(Math.abs(p.normal.dot(normal)) - 1) < 1e-9;
        });
        const planes = faces.map(face => FaceOps.getPlane(face));
        return { count: faces.length, distance: planes.length === 2 ? round(planes[0].distanceToPlane(planes[1])) : NaN };
      }

      it("an L on the top long and short edges: one valid solid, 5 walls, 4 bends, mitred the rules' gap apart", () => {
        sheetMetal(2);
        const base = basePlate();
        const cf = contourFlange(edgeL(), [topLong(base), topShort(base)]);
        const scene = render();
        const model = modelOf(scene);
        expectValidSolid(model.solid);
        expect(model.walls).toHaveLength(5);
        expect(model.bends.map(bend => [bend.radius, bend.angle, bend.up, bend.walls])).toEqual([
          [R, 90, false, [0, 1]],
          [R, 90, true, [1, 2]],
          [R, 90, false, [0, 3]],
          [R, 90, true, [3, 4]],
        ]);
        expect(object(cf).getWarnings()).toEqual([]);
        // The two sections meet on the plane halving the corner, gap apart.
        const gap = model.rules.gap;
        expect(mitreFaces(model.solid, new Vector3d(1, -1, 0).normalize())).toEqual({ count: 2, distance: round(gap) });
        // The bends from the wall are cut back from the corner to the corner relief's reach, r + t.
        expect(model.bends.map(bend => round(bend.length))).toEqual([100 - (R + T), expect.any(Number), 60 - (R + T), expect.any(Number)]);
        expectRecordHolds(model);
      });

      it("works the corner out per section: each section's own bend at the corner is cut back, its walls mitred", () => {
        sheetMetal(2);
        const base = basePlate();
        const cf = contourFlange(edgeL(), [topLong(base), topShort(base)]) as unknown as ContourFlange;
        const scene = render();
        expect(errorsOf(scene)).toEqual([]);
        const plan = cf.builtPlan()!;
        expect(plan.layouts.map(layout => FlangeCorners.cornerBend(layout))).toEqual([
          { line: 0, angle: 90, radius: R },
          { line: 0, angle: 90, radius: R },
        ]);
        const kinds = (cuts: FlangeCut[]) => cuts.map(cut => cut.kind).sort();
        expect(plan.wallCuts.map(kinds)).toEqual([['bend-end', 'miter'], ['bend-end', 'miter']]);
        const ends = plan.wallCuts.flat().filter((cut): cut is Extract<FlangeCut, { kind: 'bend-end' }> => cut.kind === 'bend-end');
        expect(ends.map(cut => [cut.site.start, cut.site.bend, cut.site.radius])).toEqual([[0, 90, R], [0, 90, R]]);
        const relief = plan.stockCuts.find((cut): cut is Extract<FlangeCut, { kind: 'corner-relief' }> => cut.kind === 'corner-relief')!;
        expect([round(relief.site.centre.x), round(relief.site.centre.y), round(relief.site.centre.z), relief.site.reach]).toEqual([0, 0, 2, R + T]);
        // The two walls, rebuilt from the plan, share no volume.
        const walls = Flange.buildWalls(plan, T);
        try {
          expect(ShapeInterference.commonVolume(walls[0].solid.getShape(), walls[1].solid.getShape())).toBeLessThan(1e-6);
        } finally {
          walls.forEach(Flange.disposeWall);
        }
      });

      it("a profile leaving the edges in the plate's plane: the corner relief is cut where the first bends cross, out on the new walls", () => {
        sheetMetal(2);
        const base = basePlate();
        const s = sketch(plane("yz", 0), () => {
          line([0, 2], [-10, 2]);
          line([-10, 2], [-10, 22]);
        });
        const cf = contourFlange(s, [topLong(base), topShort(base)]) as unknown as ContourFlange;
        const scene = render();
        const model = modelOf(scene);
        expectValidSolid(model.solid);
        // Each strip continuing the plate merges with it; the two walls standing up are the contour flange's.
        expect(model.walls).toHaveLength(3);
        expect(model.bends.map(bend => [bend.radius, bend.angle, bend.walls])).toEqual([[R, 90, [0, 1]], [R, 90, [0, 2]]]);
        const into = BendMath.insideSetback(90, R);
        const plan = cf.builtPlan()!;
        expect(plan.layouts.map(layout => FlangeCorners.cornerBend(layout)!.line)).toEqual([10 - into, 10 - into]);
        // The relief is centred where the two bend lines cross, 8 out from each edge, and cut from both new walls.
        const relief = plan.wallCuts[0].find((cut): cut is Extract<FlangeCut, { kind: 'corner-relief' }> => cut.kind === 'corner-relief')!;
        expect([round(relief.site.centre.x), round(relief.site.centre.y), round(relief.site.centre.z)]).toEqual([-(10 - into), -(10 - into), 2]);
        expect(plan.wallCuts.map(cuts => cuts.filter(cut => cut.kind === 'corner-relief').length)).toEqual([1, 1]);
        // It stops 4 short of the plate, so nothing is cut from the plate.
        expect(plan.stockCuts).toEqual([]);
        expect(plan.wallCuts.flat().filter(cut => cut.kind === 'bend-end').map(cut => (cut as Chain).site.start)).toEqual([10 - into, 10 - into]);
        // The plate keeps every corner: the relief stops 4 short of it.
        expect(boxOf(model.solid).z).toEqual([0, 22]);
        expect(model.bends.map(bend => round(bend.length))).toEqual([100 - (R + T), 60 - (R + T)]);
        expectRecordHolds(model);
      });

      it("draws the profile against the edge it starts on, whatever the edges' order: the outline in one selector", () => {
        sheetMetal(2);
        const base = basePlate();
        // The short edge first: the profile is square to the long one, which it starts on.
        contourFlange(edgeL(), [topShort(base), topLong(base)]);
        const swapped = modelOf(render());
        expectValidSolid(swapped.solid);
        const volume = volumeOf(swapped.solid);
        expect(swapped.bends).toHaveLength(4);
        fresh();
        sheetMetal(2);
        const again = basePlate();
        contourFlange(edgeL(), [topLong(again), topShort(again)]);
        expect(volumeOf(modelOf(render()).solid)).toBeCloseTo(volume, 6);
        // The whole top outline, as a double-click picks it: an L round all four sides, mitred at each corner.
        fresh();
        sheetMetal(2);
        const outline = basePlate();
        contourFlange(edgeL(), outline.endEdges());
        const tray = modelOf(render());
        expectValidSolid(tray.solid);
        expect(tray.walls).toHaveLength(9);
        expect(tray.bends).toHaveLength(8);
        expectRecordHolds(tray);
      });

      it("ends square with .miter(false), the gap apart", () => {
        sheetMetal(2);
        const base = basePlate();
        contourFlange(edgeL(), [topLong(base), topShort(base)]).miter(false);
        const model = modelOf(render());
        expectValidSolid(model.solid);
        expect(model.walls).toHaveLength(5);
        expect(mitreFaces(model.solid, new Vector3d(1, -1, 0).normalize()).count).toBe(0);
        expectRecordHolds(model);
      });

      it("takes .cornerRelief('round') and ('closed')", () => {
        for (const relief of ['round', 'closed'] as const) {
          fresh();
          sheetMetal(2);
          const base = basePlate();
          contourFlange(edgeL(), [topLong(base), topShort(base)]).cornerRelief(relief);
          const model = modelOf(render());
          expectValidSolid(model.solid);
          expect(model.bends).toHaveLength(4);
          expectRecordHolds(model);
        }
      });
    });

    it("on a flange's end edge: a lip folded in over the plate, continuing the flange's sides", () => {
      sheetMetal(2);
      const base = basePlate();
      // The flange stands on the plate's front edge, its inside face at y = 2, its top at z = 20.
      const f = flange(20, topLong(base)) as Chain;
      const lip = sketch(plane("yz", 0), () => {
        line([2, 20], [17, 20]);
      });
      const cf = contourFlange(lip, f.endEdges(0));
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(3);
      expect(model.bends.map(bend => [bend.radius, bend.angle, bend.up, bend.walls])).toEqual([
        [R, 90, false, [0, 1]],
        [R, 90, false, [1, 2]],
      ]);
      expect(model.bends[1].feature).toBe(object(cf));
      // The lip's bend starts on the edge and folds towards the flange's inside: its underside at z = 22, 13 long.
      const attach = BendMath.insideSetback(90, R);
      expect(boxOf(model.walls[2].facesA[0])).toMatchObject({ y: [2 + attach, 17], z: [20 + attach + T, 20 + attach + T] });
      expect(boxOf(model.solid).z).toEqual([0, 20 + attach + T]);
      expectRecordHolds(model);
    });
  });

  describe("errors", () => {
    function errorOf(build: () => unknown): string {
      try {
        build();
      } catch (error) {
        return (error as Error).message;
      }
      const scene = render();
      return errorsOf(scene).join("\n");
    }

    it("a closed profile", () => {
      sheetMetal(2);
      const s = sketch("xz", () => { testRect(40, 30); });
      const cf = contourFlange(s).distance(50);
      render();
      expect(object(cf).getError()).toBe("contourFlange() needs an open profile.\nHint: Use tab() for a closed one.");
    });

    it("a profile that branches, and one of two chains", () => {
      sheetMetal(2);
      const branched = contourFlange(sketch("xz", () => {
        line([0, 0], [20, 0]);
        line([20, 0], [40, 0]);
        line([20, 0], [20, 20]);
      })).distance(50);
      const apart = contourFlange(sketch("xz", () => {
        line([0, 0], [20, 0]);
        line([30, 0], [50, 0]);
      })).distance(50);
      render();
      expect(object(branched).getError()).toContain("The profile must be one chain.");
      expect(object(apart).getError()).toContain("The profile must be one chain.");
    });

    it("a spline", () => {
      sheetMetal(2);
      const cf = contourFlange(sketch("xz", () => { (spline as Chain)([0, 0], [20, 10], [40, 0]); })).distance(50);
      render();
      expect(object(cf).getError()).toContain("Only lines and arcs can be folded.");
    });

    it("a segment too short for its bends names it and the room it needs", () => {
      sheetMetal(2);
      const cf = contourFlange(sketch("xz", () => {
        line([0, 0], [3, 0]);
        line([3, 0], [3, 30]);
      })).distance(50);
      render();
      expect(object(cf).getError()).toBe(
        "The profile's segment 1 (3 mm) is too short for its bends: it needs at least 4 mm.\n"
        + "Hint: Lengthen it, or bend its corners round a smaller radius with .radius().");
    });

    it("an arc too tight for the sheet on the outside of its bend", () => {
      sheetMetal(2);
      const cf = contourFlange(sketch("xz", () => {
        line([0, 0], [40, 0]);
        arc([40, 0], [41, 1], [40, 1]);
        line([41, 1], [41, 30]);
      })).distance(50);
      render();
      expect(object(cf).getError()).toContain("The arc of the profile's segment 2 (radius 1 mm) is too tight for a 2 mm sheet on the outside of its bend.");
    });

    it("an arc meeting a line at a corner, and one turning more than 180°", () => {
      sheetMetal(2);
      const corner = contourFlange(sketch("xz", () => {
        line([0, 0], [40, 0]);
        (arc([40, 0], [50, 10], [50, 0]) as Chain).cw();
      })).distance(50);
      const curl = contourFlange(sketch("xz", () => {
        line([0, 0], [40, 0]);
        arc([40, 0], [30, 10], [40, 10]);
      })).distance(50);
      render();
      expect(object(corner).getError()).toContain("An arc of the profile meets the piece beside it at a corner, at the start of its segment 2.");
      expect(object(curl).getError()).toContain("turns 270°; a bend turns 180° at most.");
    });

    it("a profile that turns back on itself", () => {
      sheetMetal(2);
      const cf = contourFlange(sketch("xz", () => {
        line([0, 0], [50, 0]);
        line([50, 0], [20, 0]);
      })).distance(50);
      render();
      expect(object(cf).getError()).toContain("The profile turns back on itself at the start of its segment 2.");
    });

    it("along an edge: a sketch not square to the edge, a profile not starting on it", () => {
      sheetMetal(2);
      const base = basePlate();
      const slanted = contourFlange(sketch("xz", () => { line([0, 2], [0, 30]); }), topLong(base));
      const away = contourFlange(sketch(plane("yz", 0), () => { line([-5, 2], [-5, 30]); }), topLong(base));
      render();
      expect(object(slanted).getError()).toBe(
        "The profile's sketch is not square to the edge.\nHint: Sketch on a plane normal to the edge, starting at the edge.");
      expect(object(away).getError()).toBe(
        "The profile does not start on the edge.\nHint: Sketch on a plane normal to the edge, starting at the edge.");
    });

    it("along an edge: a profile folding back into the plate", () => {
      sheetMetal(2);
      const base = basePlate();
      const cf = contourFlange(sketch(plane("yz", 0), () => {
        line([0, 2], [0, 12]);
        line([0, 12], [30, 12]);
        line([30, 12], [30, -10]);
      }), topLong(base));
      render();
      expect(object(cf).getError()).toBe(
        "The contour flange runs into the part.\nHint: Change the profile, or pick edges it does not fold back over.");
    });

    it("an edge of a body no sheet metal tool built, and no rules", () => {
      sheetMetal(2);
      const plate = extrude(2, sketch("xy", () => { testRect(100, 60); })) as Chain;
      const cf = contourFlange(edgeL(), plate.endEdges(1));
      render();
      expect(object(cf).getError()).toContain("This body was not made with sheet metal tools.");
      fresh();
      const bare = contourFlange(lProfile()).distance(50);
      render();
      expect(object(bare).getError()).toContain("contourFlange");
      expect(object(bare).getError()).toContain("sheetMetal(");
    });

    it("options that do not fit the mode", () => {
      sheetMetal(2);
      const base = basePlate();
      const noDistance = contourFlange(lProfile());
      const width = contourFlange(lProfile()).distance(50).width(20);
      const distance = contourFlange(edgeL(), topLong(base)).distance(50);
      const side = contourFlange(edgeL(), topLong(base)).side("right");
      const both = contourFlange(lProfile()).distance(50, 20).symmetric();
      render();
      expect(object(noDistance).getError()).toBe("contourFlange() needs a distance.\nHint: Give how far the profile is swept, e.g. contourFlange(s).distance(120).");
      expect(object(width).getError()).toContain("contourFlange: .width() applies along edges.");
      expect(object(distance).getError()).toContain("contourFlange: .distance() applies to a contour flange that starts a part.");
      expect(object(side).getError()).toContain("contourFlange: .side() applies to a contour flange that starts a part.");
      expect(object(both).getError()).toContain("contourFlange: .symmetric() takes one distance.");
    });

    it("values out of range", () => {
      sheetMetal(2);
      const cases: [Chain, string][] = [
        [contourFlange(lProfile()).distance(0), "contourFlange: the distance must be greater than 0; got 0."],
        [contourFlange(lProfile()).distance(-5, 2), "the two distances must be 0 or more"],
        [contourFlange(lProfile()).distance(50).radius(0), "contourFlange: the bend radius must be greater than 0; got 0."],
        [contourFlange(lProfile()).distance(50).kFactor(2), "contourFlange: the K-factor must be between 0 and 1; got 2."],
        [(contourFlange(lProfile()).distance(50) as Chain).side("up"), "contourFlange: \"up\" is not a side of the profile."],
      ];
      render();
      for (const [cf, message] of cases) {
        expect(object(cf).getError()).toContain(message);
      }
    });

    it("the builder's arguments", () => {
      sheetMetal(2);
      expect(errorOf(() => (contourFlange as Chain)())).toContain("contourFlange() takes a sketch, and optionally the edges it runs along");
      expect(errorOf(() => (contourFlange as Chain)(3))).toContain("contourFlange() takes a sketch");
      expect(errorOf(() => (contourFlange as Chain)(lProfile(), []))).toContain("contourFlange() takes a sketch");
    });
  });

  describe("repeats", () => {
    it("repeat('linear') of a contour flange that starts a part: each copy is its own sheet metal part", () => {
      sheetMetal(2);
      const cf = contourFlange(lProfile()).distance(40);
      (repeat as Chain)("linear", "x", { count: 2, offset: 100 }, cf);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(2);
      expect(solids.map(solid => boxOf(solid).x).sort((a, b) => a[0] - b[0])).toEqual([[0, 50], [100, 150]]);
      for (const solid of solids) {
        const model = modelOf(scene, solid);
        expect(model.bends.map(bend => [bend.radius, bend.up])).toEqual([[R, false]]);
      }
    });

    it("repeat('mirror') of one keeps the sheet on the mirrored side: the copy is the original's image", () => {
      sheetMetal(2);
      const cf = contourFlange(lProfile()).distance(40);
      (repeat as Chain)("mirror", plane("yz", 100), cf);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(2);
      const [original, image] = solids.sort((a, b) => boxOf(a).x[0] - boxOf(b).x[0]);
      expect(boxOf(image)).toEqual({ x: [150, 200], y: [-40, 0], z: [0, 30] });
      expect(volumeOf(image)).toBeCloseTo(volumeOf(original), 6);
      // Sides stay sides: the image's bend folds the same way relative to side A.
      expect(modelOf(scene, image).bends.map(bend => bend.up)).toEqual([false]);
    });

    it("repeat('linear') of a tab and its contour flange along an edge gives each copy its own part", () => {
      sheetMetal(2);
      const s = sketch("xy", () => { testRect(40, 30); });
      const base = (tab(s) as Chain).new();
      const profile = sketch(plane("yz", 0), () => {
        line([0, 2], [0, 22]);
      });
      const cf = contourFlange(profile, base.endEdges(1));
      (repeat as Chain)("linear", "x", { count: 2, offset: 100 }, base, cf);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(2);
      for (const solid of solids) {
        const model = modelOf(scene, solid);
        expect(model.walls).toHaveLength(2);
        expect(model.bends.map(bend => [bend.radius, bend.angle])).toEqual([[R, 90]]);
        expect(boxOf(solid).z).toEqual([0, 22]);
      }
      expect(solids.map(solid => boxOf(solid).x).sort((a, b) => a[0] - b[0])).toEqual([[0, 40], [100, 140]]);
    });
  });

  describe("the statement", () => {
    it("carries every option to its copies and comparisons", () => {
      const rules = new SheetMetalRules(2);
      const profile = lProfile() as unknown as SceneObject;
      const edge = object(sketch("xy", () => { line([0, 0], [10, 0]); }));
      const lookup = () => RulesLookup.capture({ getLastStatement: () => null } as never);
      expectOptionsCarried(() => new ContourFlange(lookup(), profile, []), {
        distance: f => { f.distance(80); },
        distances: f => { f.distance(80, 40); },
        symmetric: f => { f.symmetric(); },
        side: f => { f.side('right'); },
        radius: f => { f.radius(1); },
        kFactor: f => { f.kFactor(0.3); },
        rules: f => { f.rules(rules); },
        new: f => { f.new(); },
      });
      expectOptionsCarried(() => new ContourFlange(lookup(), profile, [edge]), {
        width: f => { f.width(50); },
        offset: f => { f.width(50).offset(10, 'end'); },
        inset: f => { f.inset(25, 15); },
        miter: f => { f.miter(false); },
        gap: f => { f.gap(0.5); },
        cornerRelief: f => { f.cornerRelief('round'); },
      });
    });

    it("lists its profile, its edges and its rules among what it depends on", () => {
      const sm = sheetMetal(2);
      const base = basePlate();
      const profile = edgeL();
      const edge = topLong(base);
      const cf = contourFlange(profile, edge) as unknown as ContourFlange;
      expect(cf.getDependencies()).toEqual(expect.arrayContaining([object(profile), object(edge), object(sm)]));
    });

    it("is typed contour-flange, an engine type, bound as cf", () => {
      sheetMetal(2);
      const cf = contourFlange(lProfile()).distance(50) as unknown as ContourFlange;
      expect(cf.getType()).toBe('contour-flange');
      expect(SceneTypes.ENGINE.has('contour-flange')).toBe(true);
      expect(nameHintFor('contour-flange')).toBe('cf');
    });

    it("serializes what the edit dialog reads back", () => {
      sheetMetal(2);
      const alone = contourFlange(lProfile()).distance(80, 40).side("center").radius(1) as unknown as ContourFlange;
      render();
      expect(alone.serialize()).toMatchObject({ distance: 80, distance2: 40, side: 'center', radius: 1, thickness: 2, edges: [] });
      fresh();
      sheetMetal(2);
      const along = contourFlange(edgeL(), topLong(basePlate())).inset(10, 20).miter(false) as unknown as ContourFlange;
      render();
      expect(along.serialize()).toMatchObject({ inset: [10, 20], miter: false, edgeLength: 100, thickness: 2 });
    });
  });

  describe("the preview", () => {
    const FILE = "/tmp/contour-flange-test.fluid.js";

    /** The viewport address of the base's edge whose ends are `from` and `to`, on the rendered solid. */
    function edgeRef(scene: Scene, from: [number, number, number], to: [number, number, number]) {
      const [solid] = solidsOf(scene);
      const edges = Explorer.findEdgesWrapped(solid);
      const near = (p: Point, q: [number, number, number]) => p.distanceTo(new Point(...q)) < 1e-6;
      const index = edges.findIndex(edge => (near(edge.getFirstPoint(), from) && near(edge.getLastPoint(), to))
        || (near(edge.getFirstPoint(), to) && near(edge.getLastPoint(), from)));
      expect(index).toBeGreaterThanOrEqual(0);
      const shapeId = scene.getAllSceneObjects().flatMap(o => o.getShapes()).find(shape => shape === solid)!.id;
      return { shapeId, index, kind: 'edge' as const };
    }
    const request = (line: number, over: Partial<ContourFlangeGhostRequest> = {}): ContourFlangeGhostRequest => ({
      feature: 'contour-flange', op: 'add', profile: { filePath: FILE, line }, edges: [],
      distance: 120, distance2: null, symmetric: false, side: null, radius: null, thickness: null,
      width: null, offset: null, offsetFrom: 'start', inset: null, miter: true, gap: null, cornerRelief: null,
      ...over,
    });

    it("starting a part: the swept section, where the build puts it, for each side and extent", () => {
      sheetMetal(2);
      locatedIn(FILE, lProfile(), 3);
      const scene = render();
      expect(ghostBox(buildFeatureGhost(scene, request(3), DEFAULT_MESH_CONFIG))).toEqual({ x: [0, 50], y: [-120, 0], z: [0, 30] });
      expect(ghostBox(buildFeatureGhost(scene, request(3, { side: 'right' }), DEFAULT_MESH_CONFIG))).toEqual({ x: [0, 52], y: [-120, 0], z: [-2, 30] });
      expect(ghostBox(buildFeatureGhost(scene, request(3, { symmetric: true }), DEFAULT_MESH_CONFIG)).y).toEqual([-60, 60]);
      expect(ghostBox(buildFeatureGhost(scene, request(3, { distance: 80, distance2: 40 }), DEFAULT_MESH_CONFIG)).y).toEqual([-80, 40]);
    });

    it("starting a part with no rules yet: the thickness the dialog asks for, and a refusal without one", () => {
      locatedIn(FILE, lProfile(), 3);
      const scene = render();
      expect(ghostBox(buildFeatureGhost(scene, request(3, { thickness: 1 }), DEFAULT_MESH_CONFIG))).toEqual({ x: [0, 50], y: [-120, 0], z: [0, 30] });
      expect(buildFeatureGhost(scene, request(3), DEFAULT_MESH_CONFIG))
        .toEqual({ ok: false, reason: "contourFlange() needs sheet metal rules.", surface: true });
    });

    it("says what the build would refuse, in its words", () => {
      sheetMetal(2);
      locatedIn(FILE, sketch("xz", () => { testRect(40, 30); }), 3);
      const scene = render();
      expect(buildFeatureGhost(scene, request(3), DEFAULT_MESH_CONFIG))
        .toMatchObject({ ok: false, reason: "contourFlange() needs an open profile.", surface: true });
    });

    it("along an edge: the walls alone, with the edge's frame for the dialog", () => {
      sheetMetal(2);
      basePlate();
      locatedIn(FILE, edgeL(), 5);
      const scene = render();
      const edge = edgeRef(scene, [0, 0, 2], [100, 0, 2]);
      const ghost = buildFeatureGhost(scene, request(5, { edges: [edge], distance: null, width: 50 }), DEFAULT_MESH_CONFIG);
      expect(ghost.ok).toBe(true);
      if (!ghost.ok) return;
      const box = ghostBox(ghost);
      expect(box.x).toEqual([25, 75]);
      expect(box.y).toEqual([-22, 0]);
      expect(box.z).toEqual([0, 32]);
      expect(ghost.derived).toMatchObject({ originX: 0, originY: 0, originZ: 2, alongX: 1, outwardY: -1, upZ: 1, edgeLength: 100, spanStart: 25, spanLength: 50 });
      expect(modelOf(scene).walls).toHaveLength(1);
    });

    it("along an edge: refuses a profile that runs into the part, as Apply does, and still shows one that fits", () => {
      fresh();
      sheetMetal(2);
      basePlate();
      locatedIn(FILE, edgeL(), 5);
      // Over the plate and down through it, as the build's refusal test ("a profile folding back into the plate").
      locatedIn(FILE, sketch(plane("yz", 0), () => {
        line([0, 2], [0, 12]);
        line([0, 12], [30, 12]);
        line([30, 12], [30, -10]);
      }), 7);
      const scene = render();
      const edge = edgeRef(scene, [0, 0, 2], [100, 0, 2]);
      expect(buildFeatureGhost(scene, request(7, { edges: [edge], distance: null }), DEFAULT_MESH_CONFIG))
        .toEqual({ ok: false, reason: "The contour flange runs into the part.", surface: true });
      expect(buildFeatureGhost(scene, request(5, { edges: [edge], distance: null }), DEFAULT_MESH_CONFIG).ok).toBe(true);
    });
  });

  describe("the edit dialog's sources", () => {
    const FILE = "/tmp/contour-flange-sources.fluid.js";

    it("gives the profile, and no edges for one that starts a part", () => {
      sheetMetal(2);
      locatedIn(FILE, lProfile(), 3);
      const cf = locatedIn(FILE, contourFlange(object(getSceneManager().currentScene.getSceneObjects().find(o => o.getType() === 'sketch')) as Chain).distance(50), 5);
      const scene = render();
      const index = scene.getAllSceneObjects().indexOf(object(cf));
      const result = resolveFeatureSources(scene, { index, type: "contour-flange", line: 5, column: 0 });
      expect(result).toMatchObject({ ok: true, feature: "contour-flange", profile: { kind: "sketch", filePath: FILE, line: 3 } });
      expect(result).not.toHaveProperty("edges");
    });

    it("gives the edges as picks on the solid as it stood before", () => {
      sheetMetal(2);
      const base = basePlate();
      const profile = locatedIn(FILE, edgeL(), 4);
      const cf = locatedIn(FILE, contourFlange(profile, topLong(base)), 6);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const index = scene.getAllSceneObjects().indexOf(object(cf));
      const result = resolveFeatureSources(scene, { index, type: "contour-flange", line: 6, column: 0 });
      expect(result).toMatchObject({
        ok: true, feature: "contour-flange",
        profile: { kind: "sketch", filePath: FILE, line: 4 },
        edges: { kind: "entities", entities: [{ sub: { type: "edge" } }] },
      });
    });
  });
});
