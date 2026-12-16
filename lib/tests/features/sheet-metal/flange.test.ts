import { describe, it, expect } from "vitest";
import { setupOC, render } from "../../setup.js";
import { getSceneManager } from "../../../scene-manager.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import tab from "../../../core/sheet-metal/tab.js";
import flange from "../../../core/sheet-metal/flange.js";
import sketch from "../../../core/sketch.js";
import extrude from "../../../core/extrude.js";
import plane from "../../../core/plane.js";
import repeat from "../../../core/repeat.js";
import { circle } from "../../../core/2d/index.js";
import type { Face } from "../../../common/face.js";
import type { Solid } from "../../../common/solid.js";
import type { SceneObject } from "../../../common/scene-object.js";
import type { Scene } from "../../../rendering/scene.js";
import { ShapeOps } from "../../../oc/shape-ops.js";
import { ShapeProps } from "../../../oc/props.js";
import { ShapeValidator } from "../../../oc/shape-validator.js";
import { FaceOps } from "../../../oc/face-ops.js";
import { FaceQuery } from "../../../oc/face-query.js";
import { BendMath } from "../../../oc/sheet-metal/bend-math.js";
import { EdgeSpan } from "../../../oc/sheet-metal/edge-wall-ops.js";
import { SceneTypes } from "../../../common/scene-types.js";
import { nameHintFor } from "../../../selection/types.js";
import { Point } from "../../../math/point.js";
import { RulesLookup } from "../../../features/sheet-metal/rules-lookup.js";
import { SheetMetalRules } from "../../../features/sheet-metal/rules.js";
import { SheetModel, type SheetModelFailure } from "../../../features/sheet-metal/sheet-model.js";
import { Flange } from "../../../features/sheet-metal/flange.js";
import { FlangeGeometry } from "../../../features/sheet-metal/flange-geometry.js";
import { testRect } from "../../helpers/profiles.js";
import { expectOptionsCarried } from "../../helpers/option-contract.js";
import { radiusOf } from "../../helpers/sheet-metal-fixtures.js";
import { buildFeatureGhost, type FlangeGhostRequest } from "../../../rendering/feature-ghost.js";
import { DEFAULT_MESH_CONFIG } from "../../../oc/mesh.js";
import { ghostBox, locatedIn } from "../../helpers/swept-surfaces.js";
import { resolveFeatureSources } from "../../../selection/feature-sources.js";
import { Explorer } from "../../../oc/explorer.js";

type Chain = any;
const object = (value: unknown) => value as SceneObject;
const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0;
const rad = (degrees: number) => degrees * Math.PI / 180;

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

/** `[min, max]` of the shape's geometry along each axis. */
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
  const validation = ShapeValidator.validate(solid.getShape());
  expect(validation.findings).toEqual([]);
}

/** A 100 × 60 base tab on the XY plane, 2 thick: bottom at z = 0 (side A), top at z = 2 (side B). */
function basePlate(): Chain {
  const s = sketch("xy", () => { testRect(100, 60); });
  return tab(s);
}

/**
 * The base's edges as its tab lists them.
 * `topShort`: on the top face along x = 0, starting at y = 60 and running to y = 0; the flange grows towards -x and bends up.
 * `topLong`: on the top face along y = 0, starting at x = 0 and running to x = 100; the flange grows towards -y and bends up.
 * `bottomShort`: on the bottom face along x = 0, starting at y = 0; the flange grows towards -x and bends down.
 */
const topShort = (base: Chain) => base.endEdges(0);
const topLong = (base: Chain) => base.endEdges(1);
const bottomShort = (base: Chain) => base.startEdges(0);

const T = 2;
const R = 2;

/** An empty scene, for a test that builds more than one model. */
function fresh() {
  getSceneManager().startScene();
  getSceneManager().setCurrentFile("");
}

/**
 * A flange's cross-section worked out by hand, in the plane square to its
 * edge: `x` outward from the edge's plane, `z` up from the face the flange
 * bends towards. The bend starts at `bendLine`, turns about a centre one
 * radius above it, and the wall runs on from its end.
 */
function sectionOf(bendLine: number, angle: number, wallLength: number, radius = R, thickness = T) {
  const a = rad(angle);
  const inner = { x: bendLine + radius * Math.sin(a), z: radius * (1 - Math.cos(a)) };
  const outer = { x: bendLine + (radius + thickness) * Math.sin(a), z: radius - (radius + thickness) * Math.cos(a) };
  const tipInner = { x: inner.x + wallLength * Math.cos(a), z: inner.z + wallLength * Math.sin(a) };
  const tipOuter = { x: outer.x + wallLength * Math.cos(a), z: outer.z + wallLength * Math.sin(a) };
  // Past 90° the outside of the bend itself reaches furthest out.
  const reachOut = angle > 90 ? bendLine + radius + thickness : tipOuter.x;
  return { inner, outer, tipInner, tipOuter, reachOut, reachUp: Math.max(tipInner.z, tipOuter.z) };
}

/** Where the bend starts for each position, by hand. */
function bendLineOf(position: string, angle: number, radius = R, thickness = T): number {
  if (position === 'bend-outside') {
    return 0;
  }
  if (position === 'material-inside') {
    return -(angle > 90 ? radius + thickness : (radius + thickness) * Math.tan(rad(angle) / 2));
  }
  return -(angle > 90 ? radius : radius * Math.tan(rad(angle) / 2));
}

/** The wall's length past the bend for each way of measuring, by hand. */
function wallLengthOf(from: string, length: number, angle: number, radius = R, thickness = T): number {
  const sharp = Math.min(angle, 180 - angle);
  if (from === 'outer') {
    return length - BendMath.setback(sharp, radius, thickness);
  }
  if (from === 'inner') {
    return length - BendMath.insideSetback(sharp, radius);
  }
  return length;
}

const sectorVolume = (angle: number, width: number, radius = R, thickness = T) =>
  rad(angle) / 2 * ((radius + thickness) ** 2 - radius ** 2) * width;

describe("flange", () => {
  setupOC();

  describe("on the top edge of a tab", () => {
    it("flange(40, edge) adds a wall 40 high at 90°, one solid, and the part gets no longer", () => {
      sheetMetal(2);
      const base = basePlate();
      const f = flange(40, topShort(base));
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const [solid] = solidsOf(scene);
      expect(solidsOf(scene)).toHaveLength(1);
      expectValidSolid(solid);
      expect(boxOf(solid)).toEqual({ x: [0, 100], y: [0, 60], z: [0, 40] });
      expect(object(f).getType()).toBe("flange");
      // The base lost the outside setback (4); the bend is a quarter ring of radii 2 and 4; the wall is 36 past it.
      expect(volumeOf(solid)).toBeCloseTo(96 * 60 * 2 + sectorVolume(90, 60) + 36 * 2 * 60, 4);
    });

    it("records two walls and one bend with the rules' radius and K-factor, joined to the base", () => {
      sheetMetal(2);
      const base = basePlate();
      const f = flange(40, topShort(base));
      const scene = render();
      const model = modelOf(scene);
      expect(model.thickness).toBe(2);
      expect(model.walls).toHaveLength(2);
      expect(model.bends).toHaveLength(1);
      expect(model.foreign).toEqual([]);
      expect(model.walls[0].feature).toBe(base);
      expect(model.walls[1].feature).toBe(f);
      const [bend] = model.bends;
      expect(bend.feature).toBe(f);
      expect(bend.radius).toBe(2);
      expect(bend.angle).toBe(90);
      expect(bend.kFactor).toBe(0.45);
      expect(bend.walls).toEqual([0, 1]);
      expect(bend.length).toBeCloseTo(60, 6);
      // The tab's side A is its bottom face; the flange bends up, towards side B.
      expect(bend.up).toBe(false);
    });

    it("the base wall still resolves after the trim, shorter by the setback", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(40, topShort(base));
      const scene = render();
      const model = modelOf(scene);
      const [wall] = model.walls;
      expect(wall.facesA).toHaveLength(1);
      expect(wall.facesB).toHaveLength(1);
      expect(boxOf(wall.facesA[0])).toEqual({ x: [4, 100], y: [0, 60], z: [0, 0] });
      expect(boxOf(wall.facesB[0])).toEqual({ x: [4, 100], y: [0, 60], z: [2, 2] });
    });

    it("the solid agrees with its record: the wall's sides are one thickness apart, the bend's faces coaxial cylinders of r and r + t", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(40, topShort(base)).angle(60).radius(3);
      const scene = render();
      const model = modelOf(scene);
      const wall = model.walls[1];
      const sideA = FaceOps.getPlane(wall.facesA[0]);
      const sideB = FaceOps.getPlane(wall.facesB[0]);
      expect(Math.abs(sideA.normal.dot(sideB.normal))).toBeCloseTo(1, 9);
      expect(sideA.distanceToPlane(sideB)).toBeCloseTo(model.thickness, 9);
      const [bend] = model.bends;
      // It bends towards side B: the inside face is the one on side B.
      expect(FaceQuery.forBuilding.surfaceType(bend.facesA[0])).toBe('cylinder');
      expect(FaceQuery.forBuilding.surfaceType(bend.facesB[0])).toBe('cylinder');
      expect(radiusOf(bend.facesB[0])).toBeCloseTo(3, 9);
      expect(radiusOf(bend.facesA[0])).toBeCloseTo(3 + model.thickness, 9);
      const inner = FaceOps.axialSurfaceAxis(bend.facesB[0])!;
      const outer = FaceOps.axialSurfaceAxis(bend.facesA[0])!;
      expect(Math.abs(inner.direction.dot(outer.direction))).toBeCloseTo(1, 9);
      expect(inner.distanceToPoint(outer.origin)).toBeCloseTo(0, 9);
    });
  });

  describe("position, measure and angle", () => {
    const positions = ['material-inside', 'material-outside', 'bend-outside'] as const;
    const measures = ['outer', 'inner', 'bend'] as const;
    const angles = [45, 60, 90, 120, 135];

    for (const position of positions) {
      for (const from of measures) {
        for (const angle of angles) {
          it(`${position}, from ${from}, ${angle}°: the box, the wall's faces, the base's length and the model are as worked out by hand`, () => {
            sheetMetal(2);
            const base = basePlate();
            const f = flange(40, topShort(base)).position(position).from(from).angle(angle);
            const scene = render();
            const model = modelOf(scene);
            expectValidSolid(model.solid);

            const bendLine = bendLineOf(position, angle);
            const wallLength = wallLengthOf(from, 40, angle);
            const section = sectionOf(bendLine, angle, wallLength);
            // The edge lies along x = 0 on the top face (z = 2): outward is -x, up is +z.
            const box = boxOf(model.solid);
            expect(box.x[0]).toBeCloseTo(-section.reachOut, 5);
            expect(box.x[1]).toBe(100);
            expect(box.y).toEqual([0, 60]);
            expect(box.z[0]).toBe(0);
            expect(box.z[1]).toBeCloseTo(2 + section.reachUp, 5);

            // The base wall ends where the bend starts.
            const baseBox = boxOf(model.walls[0].facesB[0]);
            expect(baseBox.x[0]).toBeCloseTo(-bendLine, 6);
            expect(baseBox.x[1]).toBe(100);

            expect(model.walls).toHaveLength(2);
            expect(model.walls[1].feature).toBe(f);
            const [bend] = model.bends;
            expect(model.bends).toHaveLength(1);
            expect(bend.radius).toBe(2);
            expect(bend.angle).toBe(angle);
            expect(bend.kFactor).toBe(0.45);
            expect(bend.up).toBe(false);
            expect(bend.walls).toEqual([0, 1]);

            // The new wall: its inside face (side B) and its outside face
            // (side A) pass through the hand-computed ends of the bend and of the wall.
            const world = (at: { x: number; z: number }) => new Point(-at.x, 30, 2 + at.z);
            const inside = FaceOps.getPlane(model.walls[1].facesB[0]);
            const outside = FaceOps.getPlane(model.walls[1].facesA[0]);
            expect(inside.distanceToPoint(world(section.inner))).toBeCloseTo(0, 6);
            expect(inside.distanceToPoint(world(section.tipInner))).toBeCloseTo(0, 6);
            expect(outside.distanceToPoint(world(section.outer))).toBeCloseTo(0, 6);
            expect(outside.distanceToPoint(world(section.tipOuter))).toBeCloseTo(0, 6);
            expect(inside.distanceToPlane(outside)).toBeCloseTo(2, 9);
            // The wall's flat length is what the measure leaves of the 40.
            const wallBox = boxOf(model.walls[1].facesB[0]);
            const flat = Math.hypot(wallBox.x[1] - wallBox.x[0], wallBox.z[1] - wallBox.z[0]);
            expect(flat).toBeCloseTo(wallLength, 5);

            expect(volumeOf(model.solid)).toBeCloseTo(
              (100 + bendLine) * 60 * 2 + sectorVolume(angle, 60) + wallLength * 2 * 60, 3);
          });
        }
      }
    }

    it("at 90° the three positions give the sizes a drawing would: 100, 102 and 104 long", () => {
      const lengths: number[][] = [];
      for (const position of positions) {
        fresh();
        sheetMetal(2);
        const base = basePlate();
        flange(40, topShort(base)).position(position);
        const scene = render();
        lengths.push(boxOf(modelOf(scene).solid).x);
      }
      expect(lengths).toEqual([[0, 100], [-2, 100], [-4, 100]]);
    });

    it("at 90° the three measures give walls 40, 42 and 44 high over the base's bottom", () => {
      const heights: number[] = [];
      for (const from of measures) {
        fresh();
        sheetMetal(2);
        const base = basePlate();
        flange(40, topShort(base)).from(from);
        const scene = render();
        heights.push(boxOf(modelOf(scene).solid).z[1]);
      }
      expect(heights).toEqual([40, 42, 44]);
    });

    it("at 45° measured from the outer corner, the wall's outer tip is 40 along the slope from the edge's plane", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(40, topShort(base)).angle(45);
      const scene = render();
      const box = boxOf(modelOf(scene).solid);
      expect(box.x[0]).toBeCloseTo(-40 * Math.SQRT1_2, 5);
      // The inner tip stands a thickness, seen at 45°, above the outer one.
      expect(box.z[1]).toBeCloseTo(40 * Math.SQRT1_2 + 2 * Math.SQRT1_2, 5);
    });
  });

  describe("direction", () => {
    it("the bottom edge bends down, towards side A", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(40, bottomShort(base));
      const scene = render();
      const model = modelOf(scene);
      expect(boxOf(model.solid)).toEqual({ x: [0, 100], y: [0, 60], z: [-38, 2] });
      expect(model.bends[0].up).toBe(true);
      expectValidSolid(model.solid);
    });

    it(".flip() on the top edge bends down as the bottom edge does", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(40, topShort(base)).flip();
      const scene = render();
      const model = modelOf(scene);
      expect(boxOf(model.solid)).toEqual({ x: [0, 100], y: [0, 60], z: [-38, 2] });
      expect(model.bends[0].up).toBe(true);
    });

    it(".flip() on the bottom edge bends up", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(40, bottomShort(base)).flip();
      const scene = render();
      const model = modelOf(scene);
      expect(boxOf(model.solid)).toEqual({ x: [0, 100], y: [0, 60], z: [0, 40] });
      expect(model.bends[0].up).toBe(false);
    });

    it("a narrow face of the wall is taken as its edge on side A: it bends towards side A, and .flip() the other way", () => {
      sheetMetal(2);
      const base = basePlate();
      // The tab's narrow face along x = 0.
      flange(40, base.sideFaces(0));
      const scene = render();
      const model = modelOf(scene);
      expect(model.bends[0].up).toBe(true);
      const box = boxOf(model.solid);
      expect(box.z).toEqual([-38, 2]);
    });
  });

  describe("length up to a target", () => {
    it(".upTo(plane) ends the wall on the plane", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(topShort(base)).upTo(plane("xy", 30) as unknown as SceneObject);
      const scene = render();
      const model = modelOf(scene);
      expect(boxOf(model.solid).z).toEqual([0, 30]);
    });

    it(".upTo(plane) at 60° puts the middle of the wall's end on the plane", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(topShort(base)).upTo(plane("xy", 30) as unknown as SceneObject).angle(60);
      const scene = render();
      const model = modelOf(scene);
      const box = boxOf(model.solid);
      // The end face is square to the wall: its two corners stand half a thickness, seen at 60°, above and below the plane.
      expect(box.z[1]).toBeCloseTo(30 + Math.cos(rad(60)), 5);
    });

    it("a plane the wall runs away from is refused", () => {
      sheetMetal(2);
      const base = basePlate();
      const f = flange(topShort(base)).upTo(plane("xy", -30) as unknown as SceneObject);
      render();
      expect(object(f).getError()).toContain("The flange never reaches the target.");
    });
  });

  describe("overrides", () => {
    it(".radius(1).kFactor(0.3) are this bend's own", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(40, topShort(base)).radius(1).kFactor(0.3);
      const scene = render();
      const model = modelOf(scene);
      const [bend] = model.bends;
      expect(bend.radius).toBe(1);
      expect(bend.kFactor).toBe(0.3);
      expect(radiusOf(bend.facesB[0])).toBeCloseTo(1, 9);
      expect(radiusOf(bend.facesA[0])).toBeCloseTo(3, 9);
      // The setback is now 3: the base is 97 long and the part still 100.
      expect(boxOf(model.walls[0].facesB[0]).x).toEqual([3, 100]);
      expect(boxOf(model.solid).x).toEqual([0, 100]);
      // The rules are unchanged.
      expect(model.rules.radius).toBe(2);
    });
  });

  describe("a flange on a flange", () => {
    it("the inner end edge bends on the same way: three walls, two bends, a U", () => {
      sheetMetal(2);
      const base = basePlate();
      const first = flange(40, topShort(base)) as Chain;
      const second = flange(15, first.endEdges(0));
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(3);
      expect(model.bends).toHaveLength(2);
      expect(model.bends[1].walls).toEqual([1, 2]);
      expect(model.bends[1].feature).toBe(second);
      expect(model.bends[1].up).toBe(false);
      // The second wall runs back over the base, 15 from the first wall's outside face.
      expect(boxOf(model.solid)).toEqual({ x: [0, 100], y: [0, 60], z: [0, 40] });
      expect(boxOf(model.walls[2].facesA[0]).x).toEqual([4, 15]);
    });

    it("the outer end edge bends back: a Z, its second bend towards the other side", () => {
      sheetMetal(2);
      const base = basePlate();
      const first = flange(40, topShort(base)) as Chain;
      flange(15, first.endEdges(1)).angle(60);
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(3);
      expect(model.bends).toHaveLength(2);
      expect(model.bends[1].angle).toBe(60);
      expect(model.bends[1].up).toBe(true);
      expect(model.bends[1].walls).toEqual([1, 2]);
    });
  });

  describe("partial width", () => {
    /** The x range of the new wall's inside face, for a flange on the 100 long edge. */
    const wallRange = (model: SheetModel) => boxOf(model.walls[1].facesB[0]).x;
    /** The base's volume with a 4 deep trim `width` wide and reliefs of `reliefArea` each. */
    const expectedVolume = (width: number, reliefs: number, reliefArea: number) =>
      12000 - 4 * width * 2 - reliefs * reliefArea * 2 + sectorVolume(90, width) + 36 * 2 * width;

    it(".width(50) is centred: 25 from each end, with two bend reliefs of the rules' size", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(40, topLong(base)).width(50);
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(wallRange(model)).toEqual([25, 75]);
      expect(model.walls).toHaveLength(2);
      expect(model.bends).toHaveLength(1);
      expect(model.bends[0].length).toBeCloseTo(50, 6);
      expect(model.bends[0].walls).toEqual([0, 1]);
      // Each relief is a rectangle 2 wide, from the edge to 1 past the bend line 4 in.
      expect(volumeOf(model.solid)).toBeCloseTo(expectedVolume(50, 2, 2 * 5), 3);
      expect(boxOf(model.solid)).toEqual({ x: [0, 100], y: [0, 60], z: [0, 40] });
    });

    it(".width(50).offset(10) starts 10 from the edge's start", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(40, topLong(base)).width(50).offset(10);
      const scene = render();
      expect(wallRange(modelOf(scene))).toEqual([10, 60]);
    });

    it(".width(50).offset(10, 'end') ends 10 from the edge's end", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(40, topLong(base)).width(50).offset(10, "end");
      const scene = render();
      expect(wallRange(modelOf(scene))).toEqual([40, 90]);
    });

    it(".inset(25, 15) leaves 25 at the start and 15 at the end: 60 wide", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(40, topLong(base)).inset(25, 15);
      const scene = render();
      const model = modelOf(scene);
      expect(wallRange(model)).toEqual([25, 85]);
      expect(volumeOf(model.solid)).toBeCloseTo(expectedVolume(60, 2, 2 * 5), 3);
    });

    it(".inset(0, 40) cuts one relief only: its other end is the edge's end", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(40, topLong(base)).inset(0, 40);
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(wallRange(model)).toEqual([0, 60]);
      expect(volumeOf(model.solid)).toBeCloseTo(expectedVolume(60, 1, 2 * 5), 3);
    });

    it("the start of the edge is the end that keeps the wall on the left seen from the bend's side: flipped, it is the other end", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(40, topLong(base)).width(50).offset(10).flip();
      const scene = render();
      const model = modelOf(scene);
      expect(boxOf(model.walls[1].facesA[0]).x).toEqual([40, 90]);
      expect(boxOf(model.solid).z).toEqual([-38, 2]);
    });

    const reliefs: [string, (f: Chain) => Chain, number][] = [
      ["rectangle", f => f.relief("rectangle"), 2 * 5],
      // Round ended, 2 wide: the full width reaches the bend line, the half disc lies past it.
      ["obround", f => f.relief("obround"), 2 * 4 + Math.PI / 2],
      // A cut of the rules' gap (0.1) that stops on the bend line.
      ["tear", f => f.relief("tear"), 0.1 * 4],
      ["rectangle sized { depth: 3, width: 5 }", f => f.relief("rectangle", { depth: 3, width: 5 }), 5 * 7],
      ["obround sized { depth: 3, width: 4 }", f => f.relief("obround", { depth: 3, width: 4 }), 4 * 5 + Math.PI * 2],
    ];
    const placements: [string, (f: Chain) => Chain, number, number][] = [
      ["centred", f => f.width(50), 50, 2],
      ["from start", f => f.width(50).offset(10), 50, 2],
      ["from end", f => f.width(50).offset(10, "end"), 50, 2],
      ["from both ends", f => f.inset(25, 15), 60, 2],
    ];
    for (const [reliefName, relief, area] of reliefs) {
      for (const [placementName, place, width, count] of placements) {
        it(`${placementName} with a ${reliefName} relief: a valid solid, two walls and a bend, the relief's volume gone`, () => {
          sheetMetal(2);
          const base = basePlate();
          relief(place(flange(40, topLong(base))));
          const scene = render();
          const model = modelOf(scene);
          expectValidSolid(model.solid);
          expect(model.walls).toHaveLength(2);
          expect(model.bends).toHaveLength(1);
          expect(model.bends[0].length).toBeCloseTo(width, 6);
          expect(model.walls[0].facesA).toHaveLength(1);
          expect(volumeOf(model.solid)).toBeCloseTo(expectedVolume(width, count, area), 3);
        });
      }
    }

    it("the rules' relief is used unless the statement says otherwise", () => {
      sheetMetal(2).relief("obround").reliefSize({ depth: 3, width: 4 });
      const base = basePlate();
      flange(40, topLong(base)).width(50);
      const scene = render();
      expect(volumeOf(modelOf(scene).solid)).toBeCloseTo(expectedVolume(50, 2, 4 * 5 + Math.PI * 2), 3);
    });

    it("bend-outside, partial: the base is untouched and no relief is cut", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(40, topLong(base)).width(50).position("bend-outside");
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(boxOf(model.walls[0].facesB[0])).toEqual({ x: [0, 100], y: [0, 60], z: [2, 2] });
      // From the outer corner the wall is 36 past the bend whatever the position.
      expect(volumeOf(model.solid)).toBeCloseTo(12000 + sectorVolume(90, 50) + 36 * 2 * 50, 3);
      expect(boxOf(model.solid).y).toEqual([-4, 60]);
    });
  });

  describe("the two flanges of the issue", () => {
    it("a full-width flange 30 high, and one 25 and 15 from the ends of its edge", () => {
      sheetMetal(2);
      const base = basePlate();
      const full = flange(30, base.endEdges(3));
      const partial = flange(30, topLong(base)).inset(25, 15);
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(3);
      expect(model.bends).toHaveLength(2);
      expect(model.walls[1].feature).toBe(full);
      expect(model.walls[2].feature).toBe(partial);
      // Both stand 30 over the base's bottom; the part is still 100 × 60.
      expect(boxOf(model.solid)).toEqual({ x: [0, 100], y: [0, 60], z: [0, 30] });
      // The full one runs the whole 100 of its edge (y = 60).
      expect(boxOf(model.walls[1].facesB[0])).toEqual({ x: [0, 100], y: [58, 58], z: [4, 30] });
      // The partial one starts 25 from its edge's start (x = 0) and ends 15 from its end (x = 100).
      expect(boxOf(model.walls[2].facesB[0])).toEqual({ x: [25, 85], y: [2, 2], z: [4, 30] });
      expect(model.bends[1].length).toBeCloseTo(60, 6);
    });
  });

  describe("EdgeSpan.resolve", () => {
    const words = { noun: 'flange', unit: 'mm' };
    it("turns each placement into a range along the edge", () => {
      expect(EdgeSpan.resolve(100, {}, words)).toEqual({ start: 0, length: 100 });
      expect(EdgeSpan.resolve(100, { width: 50 }, words)).toEqual({ start: 25, length: 50 });
      expect(EdgeSpan.resolve(100, { width: 50, offset: 10 }, words)).toEqual({ start: 10, length: 50 });
      expect(EdgeSpan.resolve(100, { width: 50, offset: 10, from: 'start' }, words)).toEqual({ start: 10, length: 50 });
      expect(EdgeSpan.resolve(100, { width: 50, offset: 10, from: 'end' }, words)).toEqual({ start: 40, length: 50 });
      expect(EdgeSpan.resolve(100, { inset: [25, 15] }, words)).toEqual({ start: 25, length: 60 });
      expect(EdgeSpan.resolve(100, { inset: [0, 0] }, words)).toEqual({ start: 0, length: 100 });
      expect(EdgeSpan.resolve(100, { width: 100 }, words)).toEqual({ start: 0, length: 100 });
      expect(EdgeSpan.resolve(100, { width: 90, offset: 10 }, words)).toEqual({ start: 10, length: 90 });
    });

    it("refuses a width wider than the edge", () => {
      expect(() => EdgeSpan.resolve(100, { width: 120 }, words))
        .toThrow("The flange is wider than its edge (100 mm).\nHint: The width can be 100 mm at most.");
    });

    it("refuses a width that does not fit past its distance from an end", () => {
      expect(() => EdgeSpan.resolve(100, { width: 50, offset: 60 }, words))
        .toThrow("The flange is wider than its edge (100 mm).\nHint: 40 mm of the edge is left 60 mm from its start.");
      expect(() => EdgeSpan.resolve(100, { width: 50, offset: 60, from: 'end' }, words))
        .toThrow("40 mm of the edge is left 60 mm from its end.");
    });

    it("refuses distances from both ends that leave nothing", () => {
      expect(() => EdgeSpan.resolve(100, { inset: [25, 80] }, words))
        .toThrow("Nothing is left of the edge (100 mm) after 25 mm and 80 mm.");
    });

    it("refuses a width of 0 and a negative distance", () => {
      expect(() => EdgeSpan.resolve(100, { width: 0 }, words)).toThrow("the width must be greater than 0");
      expect(() => EdgeSpan.resolve(100, { width: 10, offset: -1 }, words)).toThrow("must be 0 or more");
      expect(() => EdgeSpan.resolve(100, { inset: [-1, 5] }, words)).toThrow("must be 0 or more");
    });
  });

  describe("what is refused", () => {
    const errorOf = (make: (base: Chain) => unknown, rules: () => void = () => { sheetMetal(2); }) => {
      fresh();
      rules();
      const base = basePlate();
      const f = make(base);
      render();
      return object(f).getError();
    };

    it("a curved edge", () => {
      sheetMetal(2);
      const s = sketch("xy", () => { circle([0, 0], 30); });
      const disc = tab(s) as Chain;
      const f = flange(10, disc.endEdges(0));
      render();
      expect(object(f).getError()).toBe("A flange needs a straight edge.\nHint: For a curved edge use a contour or lofted flange.");
    });

    it("an edge that is not on a wall's outline: through the thickness, or on a bend", () => {
      expect(errorOf(base => flange(10, base.sideEdges(0)))).toBe(
        "This edge is not on the outline of a flat wall.\nHint: This edge runs through the thickness of the sheet. Pick the edge of a wall's top or bottom face.");
      fresh();
      sheetMetal(2);
      const base = basePlate();
      const first = flange(40, topShort(base)) as Chain;
      const f = flange(10, first.bendFaces(0));
      render();
      expect(object(f).getError()).toContain("This face is not on the outline of a flat wall.");
    });

    it("an edge of a body no sheet metal tool built", () => {
      sheetMetal(2);
      const s = sketch("xy", () => { testRect(100, 60); });
      const plate = extrude(2, s) as Chain;
      const f = flange(40, plate.endEdges(0));
      render();
      expect(object(f).getError()).toBe("This body was not made with sheet metal tools.\nHint: Start it with tab() or contourFlange().");
    });

    it("a part with no rules", () => {
      const s = sketch("xy", () => { testRect(100, 60); });
      const plate = extrude(2, s) as Chain;
      const f = flange(40, plate.endEdges(0));
      render();
      expect(object(f).getError()).toBe("flange() needs sheet metal rules.\nHint: Add `sheetMetal(2)` (the sheet thickness) before it.");
    });

    it("a length shorter than the bend", () => {
      expect(errorOf(base => flange(3, topShort(base)))).toBe(
        "3 mm is shorter than the bend (4 mm).\nHint: Measured from the outer corner the flange must be longer than 4 mm; "
        + "give a longer one, a smaller radius, or measure from the bend with `.from(\"bend\")`.");
      expect(errorOf(base => flange(2, topShort(base)).from("inner"))).toContain("2 mm is shorter than the bend (2 mm).");
      expect(errorOf(base => flange(3, topShort(base)).from("bend"))).toBeNull();
    });

    it("a bend the wall is too narrow for", () => {
      sheetMetal(2);
      const s = sketch("xy", () => { testRect(3, 60); });
      const strip = tab(s) as Chain;
      const f = flange(40, strip.endEdges(0));
      render();
      expect(object(f).getError()).toBe("The wall is too narrow for this bend.\nHint: Use position bend-outside or a smaller radius.");
    });

    it("a flange that runs into the part", () => {
      sheetMetal(2);
      const base = basePlate();
      const first = flange(40, topShort(base)) as Chain;
      // Bent back over the base and far longer than the first wall is high.
      const f = flange(60, first.endEdges(0)).angle(135);
      render();
      expect(object(f).getError()).toBe("The flange runs into the part.\nHint: Change the angle, flip it, or shorten it.");
    });

    it("a width that does not fit the edge", () => {
      expect(errorOf(base => flange(40, topLong(base)).width(120))).toContain("The flange is wider than its edge (100 mm).");
      expect(errorOf(base => flange(40, topLong(base)).width(50).offset(60))).toContain("40 mm of the edge is left 60 mm from its start.");
      expect(errorOf(base => flange(40, topLong(base)).inset(25, 80))).toBe(
        "Nothing is left of the edge (100 mm) after 25 mm and 80 mm.\nHint: The two distances must add up to less than 100 mm.");
    });

    it("a relief wider than the edge left beside the flange", () => {
      expect(errorOf(base => flange(40, topLong(base)).inset(1, 15))).toBe(
        "The rectangle bend relief is 2 mm wide; only 1 mm of the edge is left beside the flange.\nHint: Use a smaller relief or position bend-outside.");
      expect(errorOf(base => flange(40, topLong(base)).inset(1, 15).position("bend-outside"))).toBeNull();
      expect(errorOf(base => flange(40, topLong(base)).inset(1, 15).relief("tear"))).toBeNull();
    });

    it("values no flange has", () => {
      expect(errorOf(base => flange(40, topShort(base)).angle(180))).toContain("the angle must be more than 0° and less than 180°; got 180.");
      expect(errorOf(base => flange(40, topShort(base)).angle(0))).toContain("got 0.");
      expect(errorOf(base => flange(40, topShort(base)).radius(0))).toContain("the bend radius must be greater than 0; got 0.");
      expect(errorOf(base => flange(40, topShort(base)).kFactor(2))).toContain("the K-factor must be between 0 and 1; got 2.");
      expect(errorOf(base => flange(-5, topShort(base)))).toContain("the length must be greater than 0; got -5.");
      expect(errorOf(base => (flange(40, topShort(base)) as Chain).position("middle"))).toContain("\"middle\" is not a position.");
      expect(errorOf(base => (flange(40, topShort(base)) as Chain).from("top"))).toContain("\"top\" is not a reference");
      expect(errorOf(base => (flange(40, topShort(base)) as Chain).relief("round"))).toContain("\"round\" is not a bend relief.");
    });

    it("options that do not go together", () => {
      expect(errorOf(base => flange(topShort(base)))).toContain("flange() needs a length.");
      expect(errorOf(base => flange(40, topShort(base)).upTo(plane("xy", 30) as unknown as SceneObject)))
        .toContain("a length and .upTo() are given together.");
      expect(errorOf(base => flange(40, topLong(base)).width(50).inset(5, 5))).toContain(".inset() is given together with .width() or .offset().");
      expect(errorOf(base => flange(40, topLong(base)).offset(5))).toContain(".offset() needs a width.");
      expect(errorOf(base => (flange(40, topShort(base)) as Chain).remove())).toContain("flange() adds material; it has no .remove().");
      expect(errorOf(base => (flange(40, topShort(base)) as Chain).scope(base))).toContain(".scope() does not apply.");
    });

    it("other rules than the wall was built with", () => {
      const first = sheetMetal(2);
      const base = basePlate();
      sheetMetal(3);
      const f = flange(40, topShort(base));
      const g = (flange(40, topLong(base)) as Chain).rules(first);
      render();
      expect(object(f).getError()).toBe("This wall was built 2 mm thick; these rules say 3 mm.\nHint: Pass the wall's rules with .rules().");
      expect(object(g).getError()).toBeNull();
    });

    it("the builder refuses arguments that are no length and edge", () => {
      sheetMetal(2);
      const base = basePlate();
      expect(() => (flange as Chain)()).toThrow("flange() takes a length and an edge");
      expect(() => (flange as Chain)(40)).toThrow("flange() takes a length and an edge");
      expect(() => (flange as Chain)(40, topShort(base), 3)).toThrow("flange() takes a length and an edge");
    });
  });

  describe("after the flange", () => {
    it(".new() keeps the bend and the wall as a body of their own, the base trimmed for them", () => {
      sheetMetal(2);
      const base = basePlate();
      const f = (flange(40, topShort(base)) as Chain).new();
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(2);
      const models = solids.map(solid => modelOf(scene, solid));
      const own = models.find(model => model.walls[0].feature === f)!;
      const rest = models.find(model => model !== own)!;
      expect(own.walls).toHaveLength(1);
      expect(own.bends).toHaveLength(1);
      expect(rest.walls).toHaveLength(1);
      expect(boxOf(rest.solid).x).toEqual([4, 100]);
    });

    it("an ordinary cut through the new wall leaves the part a sheet metal part", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(40, topShort(base));
      // A hole through the base, and one through the new wall (x from 0 to 2).
      const inBase = sketch("xy", () => { circle([50, 30], 10); });
      (extrude(10, inBase) as Chain).symmetric().remove();
      const inWall = sketch("yz", () => { circle([30, 20], 6); });
      (extrude(10, inWall) as Chain).symmetric().remove();
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(volumeOf(model.solid)).toBeLessThan(96 * 60 * 2 + sectorVolume(90, 60) + 36 * 2 * 60 - 100);
      expect(model.walls).toHaveLength(2);
      expect(model.walls.map(wall => [wall.facesA.length, wall.facesB.length])).toEqual([[1, 1], [1, 1]]);
      expect(model.bends).toHaveLength(1);
      expect(model.foreign).toEqual([]);
    });

    it("a rules change rebuilds the flange with it", () => {
      sheetMetal(3).radius(1);
      const base = basePlate();
      flange(40, topShort(base));
      const scene = render();
      const model = modelOf(scene);
      expect(model.thickness).toBe(3);
      expect(model.bends[0].radius).toBe(1);
      expect(boxOf(model.solid)).toEqual({ x: [0, 100], y: [0, 60], z: [0, 40] });
      expect(boxOf(model.walls[0].facesB[0]).x).toEqual([4, 100]);
    });
  });

  describe("repeats", () => {
    it("repeat('linear') of a narrow flange puts flanges along the same edge, each recorded", () => {
      sheetMetal(2);
      const base = basePlate();
      const f = flange(20, topLong(base)).width(10).offset(10);
      (repeat as Chain)("linear", "x", { count: 3, offset: 30 }, f);
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(4);
      expect(model.bends).toHaveLength(3);
      expect(model.walls.slice(1).map(wall => boxOf(wall.facesB[0]).x)).toEqual([[10, 20], [40, 50], [70, 80]]);
      expect(model.bends.map(bend => bend.walls)).toEqual([[0, 1], [0, 2], [0, 3]]);
      expect(new Set(model.bends.map(bend => bend.feature)).size).toBe(3);
    });

    it("repeat('mirror') of a narrow flange puts one on the other half of the edge, bent the same way", () => {
      sheetMetal(2);
      const base = basePlate();
      const f = flange(20, topLong(base)).width(10).offset(10);
      (repeat as Chain)("mirror", plane("yz", 50), f);
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(3);
      expect(model.bends).toHaveLength(2);
      expect(model.walls.slice(1).map(wall => boxOf(wall.facesB[0]).x)).toEqual([[10, 20], [80, 90]]);
      expect(model.bends.map(bend => bend.up)).toEqual([false, false]);
      expect(boxOf(model.solid).z).toEqual([0, 20]);
    });

    it("repeat('linear') of a tab and its flange gives each copy its own flanged part", () => {
      sheetMetal(2);
      const s = sketch("xy", () => { testRect(40, 30); });
      const base = (tab(s) as Chain).new();
      const f = flange(20, base.endEdges(0));
      (repeat as Chain)("linear", "x", { count: 2, offset: 100 }, base, f);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(2);
      for (const solid of solids) {
        const model = modelOf(scene, solid);
        expect(model.walls).toHaveLength(2);
        expect(model.bends).toHaveLength(1);
        expect(boxOf(solid).z).toEqual([0, 20]);
      }
      expect(solids.map(solid => boxOf(solid).x).sort((a, b) => a[0] - b[0])).toEqual([[0, 40], [100, 140]]);
    });
  });

  describe("the statement", () => {
    it("is a known feature type with its own variable hint", () => {
      expect(SceneTypes.ENGINE.has('flange')).toBe(true);
      expect(nameHintFor('flange')).toBe('fg');
    });

    it("carries every option through copy, compare, serialize and dependencies", () => {
      sheetMetal(2);
      const base = basePlate();
      const edge = topShort(base) as SceneObject;
      const rules = new SheetMetalRules(3);
      const target = plane("xy", 30) as unknown as SceneObject;
      const lookup = () => RulesLookup.capture({ getLastStatement: () => null } as never);
      expectOptionsCarried(() => new Flange(lookup(), 40, [edge]), {
        angle: f => { f.angle(60); },
        flip: f => { f.flip(); },
        position: f => { f.position('bend-outside'); },
        from: f => { f.from('inner'); },
        radius: f => { f.radius(1); },
        kFactor: f => { f.kFactor(0.3); },
        width: f => { f.width(50); },
        offset: f => { f.width(50).offset(10, 'end'); },
        inset: f => { f.inset(25, 15); },
        relief: f => { f.relief('obround', { depth: 1, width: 2 }); },
        rules: f => { f.rules(rules); },
        new: f => { f.new(); },
      });
      expectOptionsCarried(() => new Flange(lookup(), null, [edge]), {
        upTo: f => { f.upTo(target); },
      });
    });

    it("lists its edge and its rules among what it depends on", () => {
      const sm = sheetMetal(2);
      const base = basePlate();
      const edge = topShort(base);
      const f = flange(40, edge) as unknown as Flange;
      expect(f.getDependencies()).toContain(edge);
      expect(f.getDependencies()).toContain(sm);
    });
  });

  describe("the arithmetic", () => {
    it("the bend line of each position", () => {
      expect(FlangeGeometry.bendLine('material-inside', 90, 2, 2)).toBeCloseTo(-4, 12);
      expect(FlangeGeometry.bendLine('material-outside', 90, 2, 2)).toBeCloseTo(-2, 12);
      expect(FlangeGeometry.bendLine('bend-outside', 90, 2, 2)).toBe(0);
      expect(FlangeGeometry.bendLine('material-inside', 60, 2, 2)).toBeCloseTo(-4 * Math.tan(rad(30)), 12);
      // Past 90° the outside of the bend, not a corner that runs away, lies on the edge's plane.
      expect(FlangeGeometry.bendLine('material-inside', 135, 2, 2)).toBe(-4);
      expect(FlangeGeometry.bendLine('material-outside', 135, 2, 2)).toBe(-2);
    });

    it("the setback of each measure, taken at the supplementary angle past 90°", () => {
      expect(FlangeGeometry.setback('outer', 90, 2, 2)).toBeCloseTo(4, 12);
      expect(FlangeGeometry.setback('inner', 90, 2, 2)).toBeCloseTo(2, 12);
      expect(FlangeGeometry.setback('bend', 90, 2, 2)).toBe(0);
      expect(FlangeGeometry.setback('outer', 60, 2, 2)).toBeCloseTo(4 * Math.tan(rad(30)), 12);
      expect(FlangeGeometry.setback('outer', 120, 2, 2)).toBeCloseTo(4 * Math.tan(rad(30)), 12);
      expect(FlangeGeometry.setback('inner', 135, 2, 2)).toBeCloseTo(2 * Math.tan(rad(22.5)), 12);
    });
  });

  describe("the preview", () => {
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
    const request = (edge: FlangeGhostRequest['edges'][number], over: Partial<FlangeGhostRequest> = {}): FlangeGhostRequest => ({
      feature: 'flange', op: 'add', edges: [edge], length: 40, upTo: null, angle: 90, flip: false,
      position: 'material-inside', from: 'outer', radius: null, kFactor: null,
      width: null, offset: null, offsetFrom: 'start', inset: null, relief: null, reliefDepth: null, reliefWidth: null,
      miter: true, gap: null, cornerRelief: null,
      ...over,
    });

    it("is the bend and the wall alone, where the build puts them, with the edge's frame for the dialog", () => {
      sheetMetal(2);
      basePlate();
      const scene = render();
      const edge = edgeRef(scene, [0, 0, 2], [100, 0, 2]);
      const ghost = buildFeatureGhost(scene, request(edge, { inset: [25, 15] }), DEFAULT_MESH_CONFIG);
      expect(ghost.ok).toBe(true);
      if (!ghost.ok) return;
      const box = ghostBox(ghost);
      // The bend starts 4 inside the edge's plane (y = 0) and the wall stands 40 over the base's bottom.
      expect(box.x.map(round)).toEqual([25, 85]);
      expect(box.y.map(round)).toEqual([0, 4]);
      expect(box.z.map(round)).toEqual([0, 40]);
      expect(ghost.derived).toMatchObject({
        originX: 0, originY: 0, originZ: 2,
        alongX: 1, alongY: 0, alongZ: 0,
        outwardY: -1, upZ: 1,
        edgeLength: 100, spanStart: 25, spanLength: 60,
      });
      // The model is as it was: a preview builds nothing into it.
      expect(modelOf(scene).walls).toHaveLength(1);
    });

    it("follows flip, the position and the angle", () => {
      sheetMetal(2);
      basePlate();
      const scene = render();
      const edge = edgeRef(scene, [0, 0, 2], [100, 0, 2]);
      const ghost = buildFeatureGhost(scene, request(edge, { flip: true, position: 'bend-outside' }), DEFAULT_MESH_CONFIG);
      expect(ghost.ok).toBe(true);
      if (!ghost.ok) return;
      const box = ghostBox(ghost);
      expect(box.y.map(round)).toEqual([-4, 0]);
      expect(box.z.map(round)).toEqual([-38, 2]);
      // Flipped, the edge is read from its other end.
      expect(ghost.derived).toMatchObject({ originX: 100, originZ: 0, alongX: -1, upZ: -1 });
    });

    it("ends on an origin plane given as the target", () => {
      sheetMetal(2);
      basePlate();
      const scene = render();
      const edge = edgeRef(scene, [0, 0, 2], [100, 0, 2]);
      const ghost = buildFeatureGhost(scene, request(edge, { length: null, upTo: { kind: 'standard', plane: 'xz' }, angle: 45, position: 'bend-outside' }), DEFAULT_MESH_CONFIG);
      // The xz plane is the edge's own plane (y = 0): a wall leaning out at 45° never comes back to it.
      expect(ghost).toMatchObject({ ok: false, reason: "The flange never reaches the target.", surface: true });
    });

    it("says what the build would refuse, in its words", () => {
      sheetMetal(2);
      basePlate();
      const scene = render();
      const edge = edgeRef(scene, [0, 0, 2], [100, 0, 2]);
      expect(buildFeatureGhost(scene, request(edge, { width: 120 }), DEFAULT_MESH_CONFIG))
        .toMatchObject({ ok: false, reason: "The flange is wider than its edge (100 mm).", surface: true });
      expect(buildFeatureGhost(scene, request(edge, { length: 3 }), DEFAULT_MESH_CONFIG))
        .toMatchObject({ ok: false, reason: "3 mm is shorter than the bend (4 mm).", surface: true });
      const through = edgeRef(scene, [0, 0, 0], [0, 0, 2]);
      expect(buildFeatureGhost(scene, request(through), DEFAULT_MESH_CONFIG))
        .toMatchObject({ ok: false, reason: "This edge is not on the outline of a flat wall.", surface: true });
    });

    it("refuses a flange that runs into the part, as Apply does, and still shows one that fits", () => {
      // The tray: a 100 × 60 base, its walls 20 high; the back wall's inside top edge, y = 58, z = 20.
      fresh();
      sheetMetal(2);
      flange(20, basePlate().endEdges());
      const scene = render();
      const [solid] = solidsOf(scene);
      const index = Explorer.findEdgesWrapped(solid).findIndex(edge => [edge.getFirstPoint(), edge.getLastPoint()]
        .every(p => Math.abs(p.y - 58) < 1e-6 && Math.abs(p.z - 20) < 1e-6));
      expect(index).toBeGreaterThanOrEqual(0);
      const shapeId = scene.getAllSceneObjects().flatMap(o => o.getShapes()).find(shape => shape === solid)!.id;
      const edge = { shapeId, index, kind: 'edge' as const };
      // 70 long across the inside of a 60 deep tray: into the front wall.
      expect(buildFeatureGhost(scene, request(edge, { length: 70 }), DEFAULT_MESH_CONFIG))
        .toEqual({ ok: false, reason: "The flange runs into the part.", surface: true });
      expect(buildFeatureGhost(scene, request(edge, { length: 70, flip: true }), DEFAULT_MESH_CONFIG).ok).toBe(true);
      // Apply: the same statement fails the build in the same words.
      fresh();
      sheetMetal(2);
      const walls = flange(20, basePlate().endEdges()) as Chain;
      const f = flange(70, walls.endEdges(3));
      render();
      expect(object(f).getError()).toBe("The flange runs into the part.\nHint: Change the angle, flip it, or shorten it.");
    });

    it("refuses an edge of a body no sheet metal tool built", () => {
      sheetMetal(2);
      const s = sketch("xy", () => { testRect(100, 60); });
      extrude(2, s);
      const scene = render();
      const edge = edgeRef(scene, [0, 0, 2], [100, 0, 2]);
      expect(buildFeatureGhost(scene, request(edge), DEFAULT_MESH_CONFIG))
        .toMatchObject({ ok: false, reason: "This body was not made with sheet metal tools.", surface: true });
    });
  });

  describe("the edit dialog's sources", () => {
    const FILE = "/tmp/flange-test.fluid.js";

    it("gives the edge as one pick on the solid as it stood before the flange, which previews the same flange", () => {
      sheetMetal(2);
      const base = basePlate();
      const target = locatedIn(FILE, plane("xy", 30), 4);
      const f = locatedIn(FILE, flange(topLong(base)).upTo(target as unknown as SceneObject).inset(25, 15), 6);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const index = scene.getAllSceneObjects().indexOf(object(f));
      const result = resolveFeatureSources(scene, { index, type: "flange", line: 6, column: 0 });
      if (!result.ok || result.feature !== "flange") {
        throw new Error("expected the flange's sources");
      }
      expect(result.edge).toMatchObject({ kind: "entities", entities: [{ sub: { type: "edge" } }] });
      expect(result.target).toEqual({ kind: "sketch", filePath: FILE, line: 4, column: 0 });
    });

    it("gives no target for a flange with a length", () => {
      sheetMetal(2);
      const base = basePlate();
      const f = locatedIn(FILE, flange(40, topLong(base)), 6);
      const scene = render();
      const index = scene.getAllSceneObjects().indexOf(object(f));
      const result = resolveFeatureSources(scene, { index, type: "flange", line: 6, column: 0 });
      expect(result).toMatchObject({ ok: true, feature: "flange", edge: { kind: "entities" } });
      expect(result).not.toHaveProperty("target");
    });
  });
});
