import { describe, it, expect } from "vitest";
import { setupOC, render } from "../../setup.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import part from "../../../core/part.js";
import sketch from "../../../core/sketch.js";
import extrude from "../../../core/extrude.js";
import mirror from "../../../core/mirror.js";
import plane from "../../../core/plane.js";
import { circle } from "../../../core/2d/index.js";
import type { Edge } from "../../../common/edge.js";
import type { Face } from "../../../common/face.js";
import type { Solid } from "../../../common/solid.js";
import type { SceneObject } from "../../../common/scene-object.js";
import type { Scene } from "../../../rendering/scene.js";
import { EdgeOps } from "../../../oc/edge-ops.js";
import { FaceOps } from "../../../oc/face-ops.js";
import { SheetModel, type SheetModelFailure, type WallAtEdge } from "../../../features/sheet-metal/sheet-model.js";
import { testRect } from "../../helpers/profiles.js";
import { SheetFixtures, radiusOf } from "../../helpers/sheet-metal-fixtures.js";

const object = (value: unknown) => value as SceneObject;
const errorOf = (value: unknown) => object(value).getError();
const rounded = (values: number[]) => values.map(value => Math.round(value * 1e6) / 1e6 + 0);
const normalOf = (face: Face) => rounded(face.calculateNormal().toArray());

function solidsOf(scene: Scene): Solid[] {
  return scene.getAllSceneObjects()
    .filter(o => !o.isContainer())
    .flatMap(o => o.getShapes())
    .filter(shape => shape.isSolid()) as Solid[];
}

function errorsOf(scene: Scene): string[] {
  return scene.getAllSceneObjects().flatMap(o => o.getError() ? [`${o.getType()}: ${o.getError()}`] : []);
}

/** The model of the one solid `holder` holds, failing the test when there is none. */
function modelOf(scene: Scene, holder: unknown): SheetModel {
  const solids = object(holder).getShapes().filter(shape => shape.isSolid()) as Solid[];
  expect(solids).toHaveLength(1);
  const answer = SheetModel.of(solids[0], scene);
  if (SheetModel.isFailure(answer)) {
    throw new Error(`no sheet model: ${answer.reason}: ${answer.message}`);
  }
  return answer;
}

function failureOf(scene: Scene, holder: unknown): SheetModelFailure {
  const solids = object(holder).getShapes().filter(shape => shape.isSolid()) as Solid[];
  expect(solids).toHaveLength(1);
  const answer = SheetModel.of(solids[0], scene);
  if (!SheetModel.isFailure(answer)) {
    throw new Error("expected no sheet model");
  }
  return answer;
}

/** The solid's edge between the two points, whichever way it runs. */
function edgeBetween(solid: Solid, from: [number, number, number], to: [number, number, number]): Edge {
  const near = (point: { x: number; y: number; z: number }, target: number[]) =>
    Math.hypot(point.x - target[0], point.y - target[1], point.z - target[2]) < 1e-6;
  const found = solid.getEdges().filter(candidate => {
    const [first, last] = EdgeOps.endPoints(candidate as Edge);
    return (near(first, from) && near(last, to)) || (near(first, to) && near(last, from));
  });
  expect(found).toHaveLength(1);
  return found[0] as Edge;
}

const REFUSAL = "mirror: a sheet metal part can only be mirrored as a new body.";
const HINT = "Add `.new()` to keep the image as a body of its own, or mirror the part's sheet metal features with `repeat('mirror', …)`.";

describe("mirror() of a body in a sheet metal part", () => {
  setupOC();

  describe("kept as a new body", () => {
    it("the image is a sheet metal body with the same walls and bend, folding towards its own side A", () => {
      sheetMetal(2);
      const fixture = SheetFixtures.L(50, 30, 40, { at: [20, 0, 0] }).new();
      const image = mirror("yz", fixture).new();
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(solidsOf(scene)).toHaveLength(2);
      const model = modelOf(scene, image);
      expect(model.thickness).toBe(2);
      expect(model.walls).toHaveLength(2);
      expect(model.bends).toHaveLength(1);
      expect(model.bends[0]).toMatchObject({ radius: 2, angle: 90, up: true, kFactor: 0.45, walls: [0, 1], length: 40 });
      // As for a mirrored copy of the feature: the base still looks up, the leg looks the other way.
      expect(model.walls.map(wall => rounded(wall.plane!.normal.toArray()))).toEqual([[0, 0, 1], [1, 0, 0]]);
      expect(model.bends[0].axis!.origin.x).toBeCloseTo(-70, 9);
      expect(radiusOf(model.bends[0].facesA[0])).toBeCloseTo(2, 9);
      // Every face of the image is accounted for: two sides and the narrow faces between.
      expect(model.sideA).toHaveLength(3);
      expect(model.sideB).toHaveLength(3);
      expect(model.sideA.length + model.sideB.length + model.rim.length).toBe(model.solid.getFaces().length);
      // The mirror recorded the image; it brought no material of its own.
      expect(model.walls.map(wall => wall.feature)).toEqual([image, image]);
      expect(model.bends[0].feature).toBe(image);
      expect(model.foreign).toEqual([]);
    });

    it("the original keeps its record", () => {
      sheetMetal(2);
      const fixture = SheetFixtures.L(50, 30, 40, { at: [20, 0, 0] }).new();
      mirror("yz", fixture).new();
      const scene = render();

      const model = modelOf(scene, fixture);
      expect(model.walls.map(wall => wall.feature)).toEqual([fixture, fixture]);
      expect(model.walls.map(wall => rounded(wall.plane!.normal.toArray()))).toEqual([[0, 0, 1], [-1, 0, 0]]);
      expect(model.bends[0]).toMatchObject({ radius: 2, angle: 90, up: true, walls: [0, 1] });
      expect(model.bends[0].axis!.origin.x).toBeCloseTo(70, 9);
      expect(model.foreign).toEqual([]);
    });

    it("a mirror through the sheet's own plane turns side A over, and the bend folds that way", () => {
      sheetMetal(2);
      const fixture = SheetFixtures.L(50, 30, 40, { at: [0, 0, 10] }).new();
      const image = mirror("xy", fixture).new();
      const scene = render();

      const original = modelOf(scene, fixture);
      const copy = modelOf(scene, image);
      expect(original.bends[0].up).toBe(true);
      expect(copy.bends[0].up).toBe(true);
      expect(normalOf(original.walls[0].facesA[0])).toEqual([0, 0, 1]);
      expect(normalOf(copy.walls[0].facesA[0])).toEqual([0, 0, -1]);
      expect(copy.bends[0].axis!.origin.z).toBeCloseTo(-(10 + 2 + 2), 9);
    });

    it("mirrors the last statement's body when no target is named", () => {
      sheetMetal(2);
      SheetFixtures.plate(100, 60, { at: [20, 0, 0] }).new();
      const image = mirror("yz").new();
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      const model = modelOf(scene, image);
      expect(model.walls).toHaveLength(1);
      expect(model.walls[0].feature).toBe(image);
    });

    it("an image that overlaps the original stays a body of its own, and a sheet metal body", () => {
      sheetMetal(2);
      const fixture = SheetFixtures.plate(100, 60).new();
      const image = mirror("yz", fixture).new();
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(solidsOf(scene)).toHaveLength(2);
      expect(modelOf(scene, image).walls).toHaveLength(1);
      expect(modelOf(scene, fixture).walls).toHaveLength(1);
    });

    it("a wall of the image answers at its edge", () => {
      sheetMetal(2);
      const fixture = SheetFixtures.plate(100, 60, { at: [20, 0, 0] }).new();
      const image = mirror("yz", fixture).new();
      const scene = render();
      const model = modelOf(scene, image);

      const far = SheetModel.wallAtEdge(model, edgeBetween(model.solid, [-120, 0, 2], [-120, 60, 2])) as WallAtEdge;
      expect(SheetModel.isFailure(far)).toBe(false);
      expect(far.wall).toBe(model.walls[0]);
      expect(far.side).toBe('a');
      expect(rounded(far.up.toArray())).toEqual([0, 0, 1]);
      expect(rounded(far.outward.toArray())).toEqual([-1, 0, 0]);

      const under = SheetModel.wallAtEdge(model, edgeBetween(model.solid, [-120, 0, 0], [-120, 60, 0])) as WallAtEdge;
      expect(under.side).toBe('b');
      expect(rounded(under.up.toArray())).toEqual([0, 0, -1]);
    });

    it("a later cut through the image is followed from the image's faces", () => {
      sheetMetal(2);
      const fixture = SheetFixtures.L(50, 30, 40, { at: [20, 0, 0] }).new();
      const image = mirror("yz", fixture).new();
      sketch("xy", () => { circle([-40, 20], 6); });
      const cut = extrude(20).symmetric().remove();
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      const model = modelOf(scene, cut);
      expect(model.walls).toHaveLength(2);
      expect(model.walls.map(wall => wall.feature)).toEqual([image, image]);
      expect(model.walls[0].facesA).toHaveLength(1);
      expect(model.walls[0].facesB).toHaveLength(1);
      expect(model.bends[0]).toMatchObject({ radius: 2, angle: 90, up: true, walls: [0, 1] });
      // The hole's wall is one more narrow face.
      expect(model.rim.length).toBe(model.solid.getFaces().length - 6);
      expect(model.rim.filter(face => FaceOps.axialSurfaceAxis(face)).map(face => rounded([radiusOf(face)]))).toEqual([[3]]);
      expect(model.foreign).toEqual([]);
      // The original, which the cut does not reach, is as it was.
      const original = modelOf(scene, fixture);
      expect(original.rim).toHaveLength(original.solid.getFaces().length - 6);
    });

    it("the image of a body with material no sheet metal tool recorded says so, naming the mirror", () => {
      sheetMetal(2);
      SheetFixtures.plate(100, 60, { at: [20, 0, 0] }).new();
      sketch(plane("xy", 2), () => { testRect(10, 10, { at: [40, 20] }); });
      const boss = extrude(5);
      const image = mirror("yz", boss).new();
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(modelOf(scene, boss).foreign).toEqual([{ feature: boss }]);
      const model = modelOf(scene, image);
      expect(model.walls).toHaveLength(1);
      expect(model.foreign).toEqual([{ feature: image }]);
    });

    it("the image of a body an ordinary extrude built is an ordinary body", () => {
      sheetMetal(2);
      SheetFixtures.plate(100, 60).new();
      sketch("xy", () => { testRect(30, 30, { at: [200, 0] }); });
      const block = extrude(10).new();
      const image = mirror("yz", block).new();
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(solidsOf(scene)).toHaveLength(3);
      expect(failureOf(scene, image).reason).toBe('not-sheet-metal');
      expect(failureOf(scene, block).reason).toBe('not-sheet-metal');
    });
  });

  describe("joined to the part", () => {
    it("is refused in the default mode, and the body stays the sheet metal part it was", () => {
      sheetMetal(2);
      const fixture = SheetFixtures.L(50, 30, 40);
      const image = mirror("yz", fixture);
      const scene = render();

      expect(errorOf(image)).toContain(REFUSAL);
      expect(errorOf(image)).toContain(HINT);
      expect(object(image).getShapes()).toEqual([]);
      expect(solidsOf(scene)).toHaveLength(1);
      const model = modelOf(scene, fixture);
      expect(model.walls).toHaveLength(2);
      expect(model.foreign).toEqual([]);
    });

    it("is refused when written .add(), though the image would stand apart from the original", () => {
      sheetMetal(2);
      const fixture = SheetFixtures.plate(100, 60, { at: [20, 0, 0] });
      const image = mirror("yz", fixture).add();
      render();

      expect(errorOf(image)).toContain(REFUSAL);
    });

    it("is refused without a target: the last statement's body is the part's", () => {
      sheetMetal(2);
      SheetFixtures.plate(100, 60, { at: [20, 0, 0] });
      const image = mirror("yz");
      render();

      expect(errorOf(image)).toContain(REFUSAL);
    });

    it("is refused for a body an ordinary extrude built in the part too", () => {
      sheetMetal(2);
      SheetFixtures.plate(100, 60).new();
      sketch("xy", () => { testRect(30, 30, { at: [200, 0] }); });
      const block = extrude(10).new();
      const image = mirror("yz", block);
      render();

      expect(errorOf(image)).toContain(REFUSAL);
    });
  });

  describe("what the rule leaves alone", () => {
    it("a sketch mirrored in a sheet metal part needs no mode", () => {
      sheetMetal(2);
      SheetFixtures.plate(100, 60);
      const outline = sketch("xy", () => { testRect(10, 10, { at: [200, 0] }); });
      const image = mirror("yz", object(outline) as never);
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(object(image).getShapes().length).toBeGreaterThan(0);
      expect(object(image).getShapes().some(shape => shape.isSolid())).toBe(false);
    });

    it(".remove() cuts the image out of the part, which stays a sheet metal part", () => {
      sheetMetal(2);
      const plate = SheetFixtures.plate(100, 60, { at: [-80, 0, 0] });
      sketch("xy", () => { testRect(10, 10, { at: [40, 20] }); });
      const tool = extrude(10).symmetric().new();
      const cut = mirror("yz", tool).remove();
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      const model = modelOf(scene, cut);
      expect(model.walls).toHaveLength(1);
      expect(model.walls[0].feature).toBe(plate);
      expect(model.walls[0].facesA).toHaveLength(1);
      expect(model.rim).toHaveLength(8);
      expect(model.foreign).toEqual([]);
    });

    it("an ordinary part mirrors as before: joined by default, apart with .new(), and has no sheet model", () => {
      let joined: unknown;
      let apart: unknown;
      let sheet: unknown;
      part("bracket", () => {
        sheetMetal(2);
        const plate = SheetFixtures.plate(100, 60);
        sheet = mirror("yz", plate);
      });
      part("block", () => {
        sketch("xy", () => { testRect(30, 30, { at: [0, 200] }); });
        const block = extrude(10);
        joined = mirror("yz", block);
      });
      part("pair", () => {
        sketch("xy", () => { testRect(30, 30, { at: [0, 400] }); });
        const block = extrude(10);
        apart = mirror("yz", block).new();
      });
      const scene = render();

      expect(errorOf(sheet)).toContain(REFUSAL);
      expect(errorOf(joined)).toBeNull();
      expect(errorOf(apart)).toBeNull();
      // Joined: the block and its image are one solid, 60 long.
      const one = object(joined).getShapes().filter(shape => shape.isSolid()) as Solid[];
      expect(one).toHaveLength(1);
      expect(one[0].getFaces()).toHaveLength(6);
      // Apart: the image is a second solid beside the block.
      expect(object(apart).getShapes().filter(shape => shape.isSolid())).toHaveLength(1);
      expect(failureOf(scene, apart).reason).toBe('no-rules');
      expect(failureOf(scene, joined).reason).toBe('no-rules');
    });

    it("a file without rules mirrors as before", () => {
      sketch("xy", () => { testRect(30, 30); });
      const block = extrude(10);
      mirror("yz", block);
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(solidsOf(scene)).toHaveLength(1);
    });
  });
});
