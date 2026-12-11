import { describe, it, expect, afterAll } from "vitest";
import { setupOC, render } from "../../setup.js";
import { getSceneManager } from "../../../scene-manager.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import tab from "../../../core/sheet-metal/tab.js";
import flange from "../../../core/sheet-metal/flange.js";
import hem from "../../../core/sheet-metal/hem.js";
import cutout from "../../../core/sheet-metal/cutout.js";
import sketch from "../../../core/sketch.js";
import extrude from "../../../core/extrude.js";
import plane from "../../../core/plane.js";
import repeat from "../../../core/repeat.js";
import { circle, line } from "../../../core/2d/index.js";
import type { Face } from "../../../common/face.js";
import type { Solid } from "../../../common/solid.js";
import type { SceneObject } from "../../../common/scene-object.js";
import type { Scene } from "../../../rendering/scene.js";
import { SceneTypes } from "../../../common/scene-types.js";
import { nameHintFor } from "../../../selection/types.js";
import { Plane } from "../../../math/plane.js";
import { Point, Point2D } from "../../../math/point.js";
import type { Vector3d } from "../../../math/vector3d.js";
import { getOC } from "../../../oc/init.js";
import { FaceOps } from "../../../oc/face-ops.js";
import { ShapeOps } from "../../../oc/shape-ops.js";
import { ShapeProps } from "../../../oc/props.js";
import { ShapeValidator } from "../../../oc/shape-validator.js";
import { FlatPattern } from "../../../oc/sheet-metal/flat-pattern.js";
import { SheetMetalRules } from "../../../features/sheet-metal/rules.js";
import { SheetModel, type SheetModelFailure } from "../../../features/sheet-metal/sheet-model.js";
import { Cutout } from "../../../features/sheet-metal/cutout.js";
import { Sketch } from "../../../features/2d/sketch.js";
import { PlaneObject } from "../../../features/plane.js";
import { testRect } from "../../helpers/profiles.js";
import { expectOptionsCarried } from "../../helpers/option-contract.js";
import { buildFeatureGhost, type CutoutGhostRequest } from "../../../rendering/feature-ghost.js";
import { DEFAULT_MESH_CONFIG } from "../../../oc/mesh.js";
import { ghostBox, locatedIn } from "../../helpers/swept-surfaces.js";
import { resolveFeatureSources } from "../../../selection/feature-sources.js";

type Chain = any;
const object = (value: unknown) => value as SceneObject;
const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0;
const rad = (degrees: number) => degrees * Math.PI / 180;

const T = 2;
/** The rules' minimal gap (D7), 0.1 mm: a closed hem lies this far over its wall. */
const GAP = SheetMetalRules.DEFAULT_GAP_MM;

function solidsOf(scene: Scene): Solid[] {
  return scene.getAllSceneObjects()
    .filter(o => !o.isContainer())
    .flatMap(o => o.getShapes())
    .filter(shape => shape.isSolid()) as Solid[];
}

function errorsOf(scene: Scene): string[] {
  return scene.getAllSceneObjects().flatMap(o => o.getError() ? [`${o.getType()}: ${o.getError()}`] : []);
}

function modelOf(scene: Scene): SheetModel {
  expect(errorsOf(scene)).toEqual([]);
  const solids = solidsOf(scene);
  expect(solids).toHaveLength(1);
  const answer = SheetModel.of(solids[0], scene);
  if (SheetModel.isFailure(answer)) {
    throw new Error(`no sheet model: ${(answer as SheetModelFailure).reason}`);
  }
  return answer;
}

const volumeOf = (solid: Solid) => ShapeProps.getProperties(solid.getShape()).volumeMm3;

function expectValidSolid(solid: Solid) {
  expect(ShapeValidator.validate(solid.getShape()).findings).toEqual([]);
}

/**
 * The largest angle, in degrees, between a face and the direction `n`
 * anywhere on it: the normals read on a 7 × 7 grid over each face's
 * parameters. A face square to the sheet contains the sheet's normal: 0.
 */
function worstTilt(faces: Face[], n: Vector3d): number {
  const oc = getOC();
  let worst = 0;
  for (const face of faces) {
    const raw = oc.TopoDS.Face(face.getShape());
    try {
      const bounds = oc.BRepTools.UVBounds(raw);
      for (let i = 0; i <= 6; i++) {
        for (let j = 0; j <= 6; j++) {
          const u = bounds.UMin + (bounds.UMax - bounds.UMin) * i / 6;
          const v = bounds.VMin + (bounds.VMax - bounds.VMin) * j / 6;
          const normal = FaceOps.outwardNormalRaw(raw, { u, v });
          if (normal) {
            worst = Math.max(worst, Math.asin(Math.min(1, Math.abs(normal.dot(n)))) * 180 / Math.PI);
          }
        }
      }
    } finally {
      raw.delete();
    }
  }
  return worst;
}

/** A face's holes, each as the box of its wire. */
function holeBoxes(face: Face) {
  return face.getHoleWires().map(wire => {
    const box = ShapeOps.getExactBoundingBox(wire.getShape());
    return { x: [round(box.minX), round(box.maxX)], y: [round(box.minY), round(box.maxY)], z: [round(box.minZ), round(box.maxZ)] };
  });
}

/** The area a wire encloses. */
/**
 * The area a wire encloses, integrated to 1e-10: the fixed-order rule
 * `ShapeProps` uses is a few parts in ten thousand off on the rational
 * B-spline an ellipse is carried as.
 */
function areaInside(wire: { getShape(): unknown }): number {
  const oc = getOC();
  const face = FaceOps.makeFace(wire.getShape() as never);
  const props = new oc.GProp_GProps();
  try {
    oc.BRepGProp.SurfaceProperties(face, props, 1e-10, false);
    return props.Mass();
  } finally {
    props.delete();
    face.delete();
  }
}

/** The area of each hole of a face. */
const holeAreas = (face: Face) => face.getHoleWires().map(areaInside);

function fresh() {
  getSceneManager().startScene();
  getSceneManager().setCurrentFile("");
}

/** A 100 × 60 base tab on XY, 2 thick: bottom at z = 0 (side A), top at z = 2 (side B). */
function basePlate(): Chain {
  return tab(sketch("xy", () => { testRect(100, 60); }));
}

/** A plane 10 above XY tilted 30° about its own x: a circle drawn on it lands on the plate as an ellipse. */
const tilted = () => plane("xy", { offset: 10, rotateX: 30 });

/** Where the line from `point` along `d` meets the plane z = `z`. */
function along(point: Point, d: Vector3d, z: number): Point {
  return point.add(d.multiply((z - point.z) / d.z));
}

describe("cutout", () => {
  setupOC();
  afterAll(() => FlatPattern.clearCache());

  describe("a sketch on a wall", () => {
    it("cuts what extrude().remove() through that wall cuts, with the same new faces", () => {
      sheetMetal(2);
      const base = basePlate();
      const s = sketch(base.endFaces(), () => { circle([30, 30], 10); testRect(20, 10, { at: [60, 20] }); });
      const c = cutout(s) as Chain;
      const model = modelOf(render());
      expectValidSolid(model.solid);
      const viaCutout = volumeOf(model.solid);
      const sides = object(c).getState('side-faces') as Face[];
      expect(sides).toHaveLength(5);
      expect(worstTilt(sides, model.walls[0].plane!.normal)).toBeLessThan(1e-9);

      fresh();
      sheetMetal(2);
      const other = basePlate();
      sketch(other.endFaces(), () => { circle([30, 30], 10); testRect(20, 10, { at: [60, 20] }); });
      const e = extrude(T).remove() as Chain;
      const plain = modelOf(render());
      expect(viaCutout).toBeCloseTo(volumeOf(plain.solid), 6);
      expect(viaCutout).toBeCloseTo(100 * 60 * T - (Math.PI * 25 + 200) * T, 6);
      expect((object(e).getState('internal-faces') as Face[]).length).toBe(sides.length);
      expect(plain.solid.getFaces().length).toBe(model.solid.getFaces().length);
    });

    it("leaves the part one wall with two holes, the cut faces on its rim, and the flat pattern showing both", () => {
      sheetMetal(2);
      const base = basePlate();
      cutout(sketch(base.endFaces(), () => { circle([30, 30], 10); testRect(20, 10, { at: [60, 20] }); }));
      const scene = render();
      const model = modelOf(scene);
      expect(model.walls).toHaveLength(1);
      expect(model.walls[0].facesA[0].getHoleWires()).toHaveLength(2);
      expect(model.walls[0].facesB[0].getHoleWires()).toHaveLength(2);
      // Round the plate, round the circle, the slot's four sides.
      expect(model.rim).toHaveLength(4 + 1 + 4);
      const pattern = FlatPattern.unfold(model, { scene });
      try {
        expect(pattern.faces.map(face => face.getHoleWires().length)).toEqual([2]);
      } finally {
        pattern.dispose();
      }
    });
  });

  describe("a sketch parallel to the wall", () => {
    it("on a plane away from the wall, above or below it, cuts as on the wall; a hair's tilt counts as none", () => {
      for (const offset of [10, -10]) {
        fresh();
        sheetMetal(2);
        basePlate();
        const c = cutout(sketch(plane("xy", { offset }), () => { circle([30, 30], 10); }));
        const model = modelOf(render());
        expect(volumeOf(model.solid)).toBeCloseTo(100 * 60 * T - Math.PI * 25 * T, 6);
        expect(holeBoxes(model.walls[0].facesB[0])).toEqual([{ x: [25, 35], y: [25, 35], z: [2, 2] }]);
        expect(object(c).serialize().tilted).toBeUndefined();
      }
      fresh();
      sheetMetal(2);
      basePlate();
      // 1e-7° over a thickness of 2: the faces' footprints 3.5e-9 apart.
      const c = cutout(sketch(plane("xy", { offset: 10, rotateX: 1e-7 }), () => { circle([30, 30], 10); }));
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(object(c).serialize().tilted).toBeUndefined();
      expect(holeAreas(model.walls[0].facesB[0])[0]).toBeCloseTo(Math.PI * 25, 6);
    });
  });

  describe("a sketch tilted 30° to the wall", () => {
    /** A circle 10 across, drawn at (50, 20) on the tilted plane, cut out of the plate with `extent`. */
    function tiltedCut(extent?: "union" | "near" | "far" | "middle") {
      sheetMetal(2);
      basePlate();
      const s = sketch(tilted(), () => { circle([50, 20], 10); });
      const c = cutout(s) as Chain;
      if (extent) {
        c.extent(extent);
      }
      const scene = render();
      const model = modelOf(scene);
      const sketchPlane = (object(s) as unknown as Sketch).getPlane();
      const centre = sketchPlane.localToWorld(new Point2D(50, 20));
      return { scene, model, c, d: sketchPlane.normal, centre };
    }

    // The circle lands on any plane z = const as an ellipse 10 along x and
    // 10 / cos 30° along y, and slides t·tan 30° along y from the bottom
    // face to the top one.
    const across = 10 / Math.cos(rad(30));
    const slide = T * Math.tan(rad(30));

    it("every new rim face is square to the wall, for every extent, where extrude().remove() leaves them 30° off", () => {
      for (const extent of ["union", "near", "far", "middle"] as const) {
        fresh();
        const { model, c } = tiltedCut(extent);
        expectValidSolid(model.solid);
        const sides = object(c).getState('side-faces') as Face[];
        expect(sides.length).toBeGreaterThan(0);
        expect(worstTilt(sides, model.walls[0].plane!.normal)).toBeLessThan(1e-9);
      }
      fresh();
      sheetMetal(2);
      basePlate();
      sketch(tilted(), () => { circle([50, 20], 10); });
      const e = extrude(100).symmetric().remove() as Chain;
      const plain = modelOf(render());
      expect(worstTilt(object(e).getState('internal-faces') as Face[], plain.walls[0].plane!.normal)).toBeCloseTo(30, 6);
    });

    it("middle: the footprint on the layer half way through, the same hole on both faces", () => {
      const { model, d, centre } = tiltedCut("middle");
      const mid = along(centre, d, T / 2);
      const holes = [...holeBoxes(model.walls[0].facesA[0]), ...holeBoxes(model.walls[0].facesB[0])];
      expect(holes).toHaveLength(2);
      for (const hole of holes) {
        expect(hole.x).toEqual([round(mid.x - 5), round(mid.x + 5)]);
        expect(hole.y).toEqual([round(mid.y - across / 2), round(mid.y + across / 2)]);
      }
      // The same footprint on both faces: the hole goes straight through.
      for (const area of [...holeAreas(model.walls[0].facesA[0]), ...holeAreas(model.walls[0].facesB[0])]) {
        expect(area).toBeCloseTo(Math.PI * 25 / Math.cos(rad(30)), 6);
      }
    });

    it("near and far: the footprint on the face nearer the sketch, and on the other", () => {
      for (const [extent, z] of [["near", T], ["far", 0]] as const) {
        fresh();
        const { model, d, centre } = tiltedCut(extent);
        const on = along(centre, d, z);
        const [hole] = holeBoxes(model.walls[0].facesA[0]);
        expect(hole.y).toEqual([round(on.y - across / 2), round(on.y + across / 2)]);
        expect(hole.x).toEqual([round(on.x - 5), round(on.x + 5)]);
        expect(holeAreas(model.walls[0].facesB[0])).toHaveLength(1);
        expect(holeAreas(model.walls[0].facesB[0])[0]).toBeCloseTo(Math.PI * 25 / Math.cos(rad(30)), 6);
      }
    });

    it("union (the default): everything a straight cut would touch — both faces' footprints and the band between", () => {
      const { model, d, centre, c } = tiltedCut();
      expect(object(c).serialize().extent).toBeUndefined();
      const mid = along(centre, d, T / 2);
      const [hole] = holeBoxes(model.walls[0].facesB[0]);
      expect(hole.x).toEqual([round(mid.x - 5), round(mid.x + 5)]);
      expect(hole.y).toEqual([round(mid.y - across / 2 - slide / 2), round(mid.y + across / 2 + slide / 2)]);
      const area = Math.PI * 25 / Math.cos(rad(30)) + slide * 10;
      for (const face of [model.walls[0].facesA[0], model.walls[0].facesB[0]]) {
        expect(holeAreas(face)[0]).toBeCloseTo(area, 6);
      }
      // A straight cut along the sketch's normal touches nothing the union leaves:
      // its hole on each face lies inside the union's.
      fresh();
      sheetMetal(2);
      basePlate();
      sketch(tilted(), () => { circle([50, 20], 10); });
      extrude(100).symmetric().remove();
      const plain = modelOf(render());
      for (const face of [plain.walls[0].facesA[0], plain.walls[0].facesB[0]]) {
        const [straight] = holeBoxes(face);
        expect(straight.y[0]).toBeGreaterThanOrEqual(hole.y[0] - 1e-6);
        expect(straight.y[1]).toBeLessThanOrEqual(hole.y[1] + 1e-6);
      }
    });

    it("the flat pattern shows the hole with the footprint's shape", () => {
      const { scene, model } = tiltedCut("middle");
      const pattern = FlatPattern.unfold(model, { scene });
      try {
        expect(pattern.faces.map(face => face.getHoleWires().length)).toEqual([1]);
        const [hole] = pattern.faces[0].getHoleWires();
        expect(areaInside(hole)).toBeCloseTo(Math.PI * 25 / Math.cos(rad(30)), 6);
        const box = ShapeOps.getExactBoundingBox(hole.getShape());
        const sizes = [box.maxX - box.minX, box.maxY - box.minY, box.maxZ - box.minZ].filter(size => size > 1e-6).sort((a, b) => a - b);
        expect(sizes).toHaveLength(2);
        expect(sizes[0]).toBeCloseTo(10, 6);
        expect(sizes[1]).toBeCloseTo(across, 6);
      } finally {
        pattern.dispose();
      }
    });

    it("tells the dialog the sketch is tilted; a sketch on the wall is not", () => {
      const { c } = tiltedCut();
      expect(object(c).serialize()).toMatchObject({ tilted: true });
      fresh();
      sheetMetal(2);
      const base = basePlate();
      const flat = cutout(sketch(base.endFaces(), () => { circle([30, 30], 10); }));
      render();
      expect(object(flat).serialize().tilted).toBeUndefined();
    });
  });

  describe("on a flange at 60°, a circle on a plane above it", () => {
    it("cuts an ellipse with square edges through the flange", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(30, base.endEdges(2)).angle(60);
      const c = cutout(sketch(plane("xy", { offset: 50 }), () => { circle([108, 30], 8); })).extent("middle") as Chain;
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(2);
      const flangeWall = model.walls[1];
      expect(worstTilt(object(c).getState('side-faces') as Face[], flangeWall.plane!.normal)).toBeLessThan(1e-9);
      // Seen from above the wall is 60° steep: the circle lands twice as long down its slope.
      const [hole] = flangeWall.facesA[0].getHoleWires();
      expect(areaInside(hole)).toBeCloseTo(Math.PI * 4 * 8, 6);
      const pattern = FlatPattern.unfold(model, { scene });
      try {
        expect(pattern.faces.map(face => face.getHoleWires().length)).toEqual([1]);
      } finally {
        pattern.dispose();
      }
    });
  });

  describe("a profile meeting two walls: a closed hem", () => {
    /** A 100 × 60 plate with a closed hem on its back edge: the hem's flat lies 0.1 over the plate at y 54…57.9. */
    function hemmed(): Chain {
      sheetMetal(2);
      const base = basePlate();
      hem(6, base.endEdges(3));
      return base;
    }

    const holesIn = (model: SheetModel) => model.walls.map(wall => wall.facesA[0].getHoleWires().length);

    it("through('all') (the default) cuts the wall and the returning flat; the flat pattern shows both holes", () => {
      hemmed();
      cutout(sketch(plane("xy", { offset: 20 }), () => { circle([50, 56], 2); }));
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(holesIn(model)).toEqual([1, 1]);
      const pattern = FlatPattern.unfold(model, { scene });
      try {
        expect(pattern.faces.map(face => face.getHoleWires().length)).toEqual([2]);
      } finally {
        pattern.dispose();
      }
    });

    it("through('first') cuts only the wall nearest the sketch: the flat from above, the plate from below", () => {
      hemmed();
      cutout(sketch(plane("xy", { offset: 20 }), () => { circle([50, 56], 2); })).through("first");
      let scene = render();
      let model = modelOf(scene);
      expect(holesIn(model)).toEqual([0, 1]);
      let pattern = FlatPattern.unfold(model, { scene });
      try {
        expect(pattern.faces.map(face => face.getHoleWires().length)).toEqual([1]);
      } finally {
        pattern.dispose();
      }
      fresh();
      hemmed();
      cutout(sketch(plane("xy", { offset: -20 }), () => { circle([50, 56], 2); })).through("first");
      scene = render();
      model = modelOf(scene);
      expect(holesIn(model)).toEqual([1, 0]);
      pattern = FlatPattern.unfold(model, { scene });
      try {
        expect(pattern.faces.map(face => face.getHoleWires().length)).toEqual([1]);
      } finally {
        pattern.dispose();
      }
    });

    it("through('first') leaves the plate 0.1 under the flat untouched", () => {
      hemmed();
      let model = modelOf(render());
      const before = model.walls[0].facesB.map(face => ShapeProps.surfaceArea(face.getShape()));
      fresh();
      hemmed();
      cutout(sketch(plane("xy", { offset: 20 }), () => { circle([50, 56], 2); })).through("first");
      model = modelOf(render());
      expect(model.walls[0].facesB.map(face => face.getHoleWires().length)).toEqual([0]);
      expect(model.walls[0].facesB.map(face => ShapeProps.surfaceArea(face.getShape()))[0]).toBeCloseTo(before[0], 9);
      expect(model.walls[1].facesB[0].getHoleWires()).toHaveLength(1);
      expect(GAP).toBe(0.1);
    });
  });

  describe("refusals", () => {
    it("a footprint on a bend, or a profile over a bend only", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(20, base.endEdges(2));
      const across = cutout(sketch(plane("xy", { offset: 40 }), () => { circle([97, 30], 6); }));
      render();
      expect(object(across).getError()).toBe(`The cut-out crosses a bend.\nHint: ${Cutout.ACROSS_BEND_HINT}`);
      fresh();
      sheetMetal(2);
      const other = basePlate();
      flange(20, other.endEdges(2));
      const onBend = cutout(sketch(plane("xy", { offset: 40 }), () => { circle([98, 30], 2); }));
      render();
      expect(object(onBend).getError()).toBe(`The cut-out crosses a bend.\nHint: ${Cutout.ACROSS_BEND_HINT}`);
    });

    it("the hint names extrude().remove() until unbend() exists", () => {
      expect(Cutout.ACROSS_BEND_HINT).toBe("Draw it on the flat wall only, or cut across the bend with extrude(…).remove().");
    });

    it("an open profile, a profile that misses the part, a part no sheet metal tool built", () => {
      sheetMetal(2);
      basePlate();
      const open = cutout(sketch(plane("xy", { offset: 10 }), () => { line([10, 10], [40, 10]); }));
      const missing = cutout(sketch(plane("xy", { offset: 10 }), () => { circle([300, 30], 10); }));
      // Square to the plate: its normal runs along the wall, which it never lands on.
      const edgeOn = cutout(sketch("xz", () => { circle([50, 1], 10); }));
      render();
      expect(object(edgeOn).getError()).toContain("The profile does not meet a sheet metal part.");
      expect(object(open).getError()).toBe("cutout() needs a closed profile.\nHint: Close the outline: a cut-out removes the area it encloses.");
      expect(object(missing).getError()).toBe(
        "The profile does not meet a sheet metal part.\nHint: Draw it over a wall of the part: the profile is projected along its sketch's normal.");
      fresh();
      extrude(T, sketch("xy", () => { testRect(100, 60); }));
      const plain = cutout(sketch(plane("xy", { offset: 10 }), () => { circle([30, 30], 10); }));
      render();
      expect(object(plain).getError()).toBe(
        "The profile does not meet a sheet metal part.\nHint: Draw it over a wall of the part: the profile is projected along its sketch's normal.");
    });

    it("the calls of an extrude a cut-out has no use for, and words it does not know", () => {
      const cases: [(c: Chain) => void, string][] = [
        [c => c.thin(1), "cutout: .thin() does not apply.\nHint: Take it out: a cut-out goes through the sheet, square to it."],
        [c => c.draft(5), "cutout: .draft() does not apply.\nHint: Take it out: a cut-out goes through the sheet, square to it."],
        [c => c.add(), "cutout: .add() does not apply.\nHint: Take it out: a cut-out always removes material."],
        [c => c.remove(), "cutout: .remove() does not apply.\nHint: Take it out: a cut-out always removes material."],
        [c => c.new(), "cutout: .new() does not apply.\nHint: Take it out: a cut-out removes material from the parts it meets."],
        [c => c.symmetric(), "cutout: .symmetric() does not apply.\nHint: Take it out: a cut-out reaches the walls on both sides of its sketch."],
        [c => c.extent("outer"), 'cutout: "outer" is not an extent.\nHint: Use one of "union", "near", "far", "middle": .extent("union").'],
        [c => c.through("last"), 'cutout: "last" is not a choice of walls.\nHint: Use one of "all", "first": .through("all").'],
      ];
      for (const [call, error] of cases) {
        fresh();
        sheetMetal(2);
        const base = basePlate();
        const c = cutout(sketch(base.endFaces(), () => { circle([30, 30], 10); })) as Chain;
        call(c);
        render();
        expect(object(c).getError()).toBe(error);
      }
    });

    it("is written outside a sketch, and takes a sketch", () => {
      sheetMetal(2);
      const base = basePlate();
      expect(() => cutout(base.endFaces() as never)).toThrow(/cutout\(\) takes a sketch/);
      expect(() => sketch("xy", () => { cutout(); })).toThrow("cutout() is written outside a sketch");
    });
  });

  describe("with the other tools", () => {
    it("repeat('linear') cuts each copy's profile where the copy lands", () => {
      sheetMetal(2);
      const base = basePlate();
      const c = cutout(sketch(base.endFaces(), () => { circle([15, 30], 6); }));
      repeat("linear", "x", { count: 4, offset: 20 }, c);
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(model.walls[0].facesB[0].getHoleWires()).toHaveLength(4);
      expect(volumeOf(model.solid)).toBeCloseTo(100 * 60 * T - 4 * Math.PI * 9 * T, 6);
    });

    it("repeat('linear') of a tilted cut-out lands each copy square to the wall", () => {
      sheetMetal(2);
      basePlate();
      const c = cutout(sketch(tilted(), () => { circle([15, 20], 6); })).extent("middle");
      repeat("linear", "x", { count: 3, offset: 30 }, c);
      const model = modelOf(render());
      expect(model.walls[0].facesB[0].getHoleWires()).toHaveLength(3);
      for (const area of holeAreas(model.walls[0].facesB[0])) {
        expect(area).toBeCloseTo(Math.PI * 9 / Math.cos(rad(30)), 6);
      }
    });

    it(".scope() limits the parts it cuts", () => {
      sheetMetal(2);
      const first = basePlate();
      const second = tab(sketch(plane("xy", { offset: 20 }), () => { testRect(100, 60); })).new();
      const c = cutout(sketch(plane("xy", { offset: 40 }), () => { circle([50, 30], 10); })).scope(second);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const holes = solidsOf(scene).map(solid => (SheetModel.of(solid, scene) as SheetModel).walls[0].facesA[0].getHoleWires().length);
      expect(holes.sort()).toEqual([0, 1]);
      expect(object(c).getType()).toBe("cutout");
      expect(object(first).getError()).toBeNull();
    });

    it("its side faces are its selection: sideFaces() picks the rim of each hole", () => {
      sheetMetal(2);
      const base = basePlate();
      const c = cutout(sketch(base.endFaces(), () => { circle([30, 30], 10); testRect(20, 10, { at: [60, 20] }); })) as Chain;
      const picks = [c.sideFaces(), c.sideEdges()];
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const [faces, edges] = picks.map(pick => {
        const selection = object(pick);
        selection.build({ getSceneObjects: () => scene.getAllSceneObjects() } as never);
        return selection.getShapes();
      });
      expect(faces).toHaveLength(5);
      // Round each hole on both faces of the sheet (1 + 4, twice), and through the
      // thickness the slot's four corners and the round hole's seam.
      expect(edges).toHaveLength(2 * 5 + 4 + 1);
      expect(object(c).bucketDefs('face').map((def: { accessor: string }) => def.accessor)).toEqual(['sideFaces']);
      expect(object(c).bucketDefs('edge').map((def: { accessor: string }) => def.accessor)).toEqual(['sideEdges']);
    });
  });

  describe("the preview", () => {
    const FILE = "/ws/cutout.fluid.js";
    const located = <T,>(value: T, line: number) => locatedIn(FILE, value, line);
    const ghost = (scene: Scene, line: number, options: Partial<CutoutGhostRequest> = {}) => buildFeatureGhost(scene, {
      feature: "cutout", profile: { filePath: FILE, line }, extent: "union", through: "all", scope: [], ...options,
    }, DEFAULT_MESH_CONFIG);

    it("draws the removed volume, and tells the dialog whether the sketch is tilted", () => {
      sheetMetal(2);
      const base = basePlate();
      located(sketch(base.endFaces(), () => { testRect(10, 10, { at: [25, 25] }); }), 4);
      located(sketch(tilted(), () => { circle([50, 20], 10); }), 5);
      const scene = render();
      expect(ghost(scene, 4)).toMatchObject({ ok: true, derived: { tilted: false } });
      expect(ghostBox(ghost(scene, 4))).toEqual({ x: [25, 35], y: [25, 35], z: [0, 2] });
      expect(ghost(scene, 5)).toMatchObject({ ok: true, derived: { tilted: true } });
      const middle = ghostBox(ghost(scene, 5, { extent: "middle" }));
      const union = ghostBox(ghost(scene, 5));
      expect(middle.z).toEqual([0, 2]);
      expect(union.y[1] - union.y[0]).toBeGreaterThan(middle.y[1] - middle.y[0]);
    });

    it("refuses what the build refuses, in its words", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(20, base.endEdges(2));
      located(sketch(plane("xy", { offset: 40 }), () => { circle([97, 30], 6); }), 4);
      located(sketch(plane("xy", { offset: 40 }), () => { line([10, 10], [40, 10]); }), 5);
      located(sketch(plane("xy", { offset: 40 }), () => { circle([300, 30], 6); }), 6);
      const scene = render();
      expect(ghost(scene, 4)).toEqual({ ok: false, reason: "The cut-out crosses a bend.", surface: true });
      expect(ghost(scene, 5)).toEqual({ ok: false, reason: "cutout() needs a closed profile.", surface: true });
      expect(ghost(scene, 6)).toEqual({ ok: false, reason: "The profile does not meet a sheet metal part.", surface: true });
      expect(ghost(scene, 99)).toEqual({ ok: false, reason: "That sketch is not in the rendered scene." });
    });

    it("in the edit dialog, reads the part as it stood before the edited cut-out", () => {
      sheetMetal(2);
      const base = basePlate();
      const s = located(sketch(base.endFaces(), () => { testRect(10, 10, { at: [25, 25] }); }), 4);
      located(cutout(s), 5);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(ghostBox(ghost(scene, 4, { exclude: { filePath: FILE, line: 5 } }))).toEqual({ x: [25, 35], y: [25, 35], z: [0, 2] });
    });
  });

  describe("the statement as a scene object", () => {
    const make = () => new Cutout(new Sketch(new PlaneObject(Plane.XY())));

    it("carries every chained option through copy, compare, dependencies and serialize", () => {
      expectOptionsCarried(make, {
        extent: c => c.extent("near"),
        through: c => c.through("first"),
      });
    });

    it("is a known type with a variable hint, and removes material", () => {
      expect(SceneTypes.ENGINE.has("cutout")).toBe(true);
      expect(nameHintFor("cutout")).toBe("co");
      expect(make().getOperationMode()).toBe("remove");
    });

    it("gives the edit dialog its profile and scope", () => {
      const FILE = "/tmp/cutout-sources.fluid.js";
      sheetMetal(2);
      const base = locatedIn(FILE, basePlate(), 3);
      const s = locatedIn(FILE, sketch(base.endFaces(), () => { circle([30, 30], 10); }), 4);
      const c = locatedIn(FILE, cutout(s).scope(base), 5);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const index = scene.getAllSceneObjects().indexOf(object(c));
      const result = resolveFeatureSources(scene, { index, type: "cutout", line: 5, column: 0 });
      expect(result).toMatchObject({
        ok: true, feature: "cutout",
        profile: { kind: "sketch", line: 4 },
        scope: [{ kind: "sketch", line: 3 }],
      });
    });
  });
});
