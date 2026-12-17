import { describe, it, expect } from "vitest";
import { setupOC, render } from "../../setup.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import part from "../../../core/part.js";
import sketch from "../../../core/sketch.js";
import extrude from "../../../core/extrude.js";
import translate from "../../../core/translate.js";
import rotate from "../../../core/rotate.js";
import copy from "../../../core/copy.js";
import select from "../../../core/select.js";
import connector from "../../../core/connector.js";
import { face } from "../../../filters/index.js";
import type { Solid } from "../../../common/solid.js";
import type { SceneObject } from "../../../common/scene-object.js";
import type { Scene } from "../../../rendering/scene.js";
import { SheetModel } from "../../../features/sheet-metal/sheet-model.js";
import { testRect } from "../../helpers/profiles.js";
import { SheetFixtures } from "../../helpers/sheet-metal-fixtures.js";

const object = (value: unknown) => value as SceneObject;
const errorOf = (value: unknown) => object(value).getError();

function solidsOf(scene: Scene): Solid[] {
  return scene.getAllSceneObjects()
    .filter(o => !o.isContainer())
    .flatMap(o => o.getShapes())
    .filter(shape => shape.isSolid()) as Solid[];
}

function errorsOf(scene: Scene): string[] {
  return scene.getAllSceneObjects().flatMap(o => o.getError() ? [`${o.getType()}: ${o.getError()}`] : []);
}

const MOVE_HINT = "Draw its first sketch where the part belongs, or place the part in an assembly with insert().";
const COPY_HINT = "Repeat its sheet metal features with repeat(), or insert the part several times in an assembly.";

describe("moving and copying a sheet metal part", () => {
  setupOC();

  describe("in a part that states rules", () => {
    it("translate() of its body is refused, and the body stays a sheet metal part where it was", () => {
      sheetMetal(2);
      const plate = SheetFixtures.plate(100, 60);
      const moved = translate(10, 0, 0, plate);
      const scene = render();

      expect(errorOf(moved)).toContain("translate: a sheet metal part cannot be moved with translate().");
      expect(errorOf(moved)).toContain(MOVE_HINT);
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(1);
      expect(SheetModel.of(solids[0], scene)).toBeInstanceOf(SheetModel);
      expect(object(moved).getShapes()).toEqual([]);
    });

    it("translate() without targets is refused: it would take the part's body", () => {
      sheetMetal(2);
      SheetFixtures.plate(100, 60);
      const moved = translate(10, 0, 0);
      render();
      expect(errorOf(moved)).toContain("translate: a sheet metal part cannot be moved with translate().");
    });

    it("translate() and rotate() keeping the original are refused as copies", () => {
      sheetMetal(2);
      const plate = SheetFixtures.plate(100, 60);
      const shifted = translate(200, true, plate);
      const turned = rotate("z", 90, true, plate);
      const scene = render();

      expect(errorOf(shifted)).toContain("translate: a sheet metal part cannot be copied with translate().");
      expect(errorOf(shifted)).toContain(COPY_HINT);
      expect(errorOf(turned)).toContain("rotate: a sheet metal part cannot be copied with rotate().");
      expect(solidsOf(scene)).toHaveLength(1);
    });

    it("rotate() of its body is refused", () => {
      sheetMetal(2);
      const plate = SheetFixtures.plate(100, 60);
      const turned = rotate("z", 30, plate);
      const scene = render();

      expect(errorOf(turned)).toContain("rotate: a sheet metal part cannot be turned with rotate().");
      expect(errorOf(turned)).toContain(MOVE_HINT);
      expect(solidsOf(scene)).toHaveLength(1);
    });

    it("copy() of its body is refused, linear and circular, named or not", () => {
      sheetMetal(2);
      const plate = SheetFixtures.plate(100, 60);
      const linear = copy("linear", "x", { count: 2, offset: 200 }, plate);
      const circular = copy("circular", "z", { count: 3, angle: 360 }, plate);
      const everything = copy("linear", "y", { count: 2, offset: 200 });
      const scene = render();

      for (const refused of [linear, circular, everything]) {
        expect(errorOf(refused)).toContain("copy: a sheet metal part cannot be copied with copy().");
        expect(errorOf(refused)).toContain(COPY_HINT);
      }
      expect(solidsOf(scene)).toHaveLength(1);
    });

    it("a body an ordinary feature built in that part is refused too: the part is a sheet metal part", () => {
      sheetMetal(2);
      sketch("xy", () => { testRect(30, 30); });
      const block = extrude(10);
      const moved = translate(10, 0, 0, block);
      render();
      expect(errorOf(moved)).toContain("translate: a sheet metal part cannot be moved with translate().");
    });

    it("what is no body still moves and copies: a sketch, and a connector", () => {
      let moved: unknown;
      let turned: unknown;
      let seats: unknown;
      part("bracket", () => {
        sheetMetal(2);
        SheetFixtures.plate(100, 60);
        const outline = sketch("xy", () => { testRect(10, 10, { at: [200, 0] }); });
        moved = translate(0, 50, 0, object(outline) as never);
        const other = sketch("xy", () => { testRect(10, 10, { at: [300, 0] }); });
        turned = rotate("z", 90, object(other) as never);
        const seat = connector("seat", select(face().planar().onPlane("xy", 2)));
        seats = copy("linear", "x", { count: 3, offset: 20 }, seat);
      });
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(object(moved).getShapes().length).toBeGreaterThan(0);
      expect(object(turned).getShapes().length).toBeGreaterThan(0);
      expect(object(seats).getChildren()).toHaveLength(2);
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(1);
      expect(SheetModel.of(solids[0], scene)).toBeInstanceOf(SheetModel);
    });
  });

  describe("in an ordinary part", () => {
    it("translate(), rotate() and copy() work as before", () => {
      sketch("xy", () => { testRect(30, 30); });
      const block = extrude(10);
      translate(100, 0, 0, block);
      rotate("z", 45, block);
      copy("linear", "x", { count: 3, offset: 80 }, block);
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(solidsOf(scene)).toHaveLength(3);
    });

    it("works beside a sheet metal part in the same file: only that part's bodies are refused", () => {
      let ordinary: unknown;
      let sheet: unknown;
      part("bracket", () => {
        sheetMetal(2);
        const plate = SheetFixtures.plate(100, 60);
        sheet = translate(0, 0, 50, plate);
      });
      part("block", () => {
        sketch("xy", () => { testRect(30, 30, { at: [0, 200] }); });
        const block = extrude(10);
        ordinary = translate(0, 0, 50, block);
      });
      const scene = render();

      expect(errorOf(sheet)).toContain("translate: a sheet metal part cannot be moved with translate().");
      expect(errorOf(ordinary)).toBeNull();
      expect(solidsOf(scene)).toHaveLength(2);
    });
  });
});
