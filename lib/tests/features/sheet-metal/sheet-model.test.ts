import { describe, it, expect, vi } from "vitest";
import { setupOC, render } from "../../setup.js";
import { getSceneManager } from "../../../scene-manager.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import part from "../../../core/part.js";
import sketch from "../../../core/sketch.js";
import extrude from "../../../core/extrude.js";
import plane from "../../../core/plane.js";
import select from "../../../core/select.js";
import fillet from "../../../core/fillet.js";
import repeat from "../../../core/repeat.js";
import { circle } from "../../../core/2d/index.js";
import { edge as edgeFilter } from "../../../filters/index.js";
import type { Edge } from "../../../common/edge.js";
import type { Face } from "../../../common/face.js";
import type { Solid } from "../../../common/solid.js";
import type { SceneObject } from "../../../common/scene-object.js";
import type { Scene } from "../../../rendering/scene.js";
import { EdgeOps } from "../../../oc/edge-ops.js";
import { FaceIndex } from "../../../oc/face-index.js";
import { SheetMetalRules } from "../../../features/sheet-metal/rules.js";
import {
  SheetModel, type Bend, type SheetModelFailure, type Wall, type WallAtEdge,
} from "../../../features/sheet-metal/sheet-model.js";
import { testRect } from "../../helpers/profiles.js";
import { SheetFixtures, radiusOf, sheetFixture, sheetRefold, type SheetFixture } from "../../helpers/sheet-metal-fixtures.js";

const object = (value: unknown) => value as SceneObject;

function solidsOf(scene: Scene): Solid[] {
  return scene.getAllSceneObjects()
    .filter(o => !o.isContainer())
    .flatMap(o => o.getShapes())
    .filter(shape => shape.isSolid()) as Solid[];
}

function errorsOf(scene: Scene): string[] {
  return scene.getAllSceneObjects().flatMap(o => o.getError() ? [`${o.getType()}: ${o.getError()}`] : []);
}

/** The model of the scene's one solid (or of `solid`), failing the test when there is none. */
function modelOf(scene: Scene, solid?: Solid): SheetModel {
  expect(errorsOf(scene)).toEqual([]);
  const solids = solidsOf(scene);
  if (!solid) {
    expect(solids).toHaveLength(1);
  }
  const answer = SheetModel.of(solid ?? solids[0], scene);
  if (SheetModel.isFailure(answer)) {
    throw new Error(`no sheet model: ${answer.reason}: ${answer.message}`);
  }
  return answer;
}

function failureOf(answer: SheetModel | WallAtEdge | Wall | SheetModelFailure): SheetModelFailure {
  if (!SheetModel.isFailure(answer)) {
    throw new Error("expected a failure");
  }
  return answer;
}

const rounded = (values: number[]) => values.map(value => Math.round(value * 1e6) / 1e6 + 0);
const normalOf = (face: Face) => rounded(face.calculateNormal().toArray());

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

/** Everything about a model that must not change between two builds of the same file, as plain data. */
function described(model: SheetModel) {
  const faces = model.solid.getFaces();
  const positions = (list: Face[]) => list.map(face => faces.indexOf(face));
  return {
    thickness: model.thickness,
    sideA: positions(model.sideA),
    sideB: positions(model.sideB),
    rim: positions(model.rim),
    walls: model.walls.map(wall => ({
      id: wall.id,
      a: positions(wall.facesA),
      b: positions(wall.facesB),
      normal: rounded(wall.plane.normal.toArray()),
    })),
    bends: model.bends.map(bend => ({
      id: bend.id,
      a: positions(bend.facesA),
      b: positions(bend.facesB),
      radius: bend.radius,
      angle: bend.angle,
      up: bend.up,
      kFactor: bend.kFactor,
      walls: bend.walls,
      length: Math.round(bend.length * 1e6) / 1e6,
    })),
    foreign: model.foreign.length,
  };
}

function restartScene(): void {
  getSceneManager().startScene();
  getSceneManager().setCurrentFile("");
}

describe("SheetModel", () => {
  setupOC();

  describe("a plate", () => {
    it("is one wall with no bend, as thick as the rules say", () => {
      const sm = sheetMetal(2);
      const plate = SheetFixtures.plate(100, 60);
      const scene = render();
      const model = modelOf(scene);

      expect(model.thickness).toBe(2);
      expect(model.rules).toEqual((sm as unknown as SheetMetalRules).getResolved());
      expect(model.bends).toEqual([]);
      expect(model.walls).toHaveLength(1);
      const [wall] = model.walls;
      expect(wall.id).toBe(0);
      expect(wall.feature).toBe(plate);
      expect(wall.facesA.map(normalOf)).toEqual([[0, 0, 1]]);
      expect(wall.facesB.map(normalOf)).toEqual([[0, 0, -1]]);
      expect(rounded(wall.plane.normal.toArray())).toEqual([0, 0, 1]);
      expect(wall.plane.origin.z).toBeCloseTo(2, 9);
      expect(model.sideA).toEqual(wall.facesA);
      expect(model.sideB).toEqual(wall.facesB);
      expect(model.rim).toHaveLength(4);
      expect(model.foreign).toEqual([]);
      expect(model.solid.getFaces()).toHaveLength(6);
    });
  });

  describe("folded fixtures", () => {
    const joined = (bends: Bend[]) => bends.map(bend => bend.walls);

    it("an L is two walls joined by the bend the fixture recorded", () => {
      sheetMetal(2).radius(3).kFactor(0.4);
      const fixture = SheetFixtures.L(50, 30, 40);
      const model = modelOf(render());

      expect(model.walls.map(wall => wall.id)).toEqual([0, 1]);
      expect(model.walls.map(wall => rounded(wall.plane.normal.toArray()))).toEqual([[0, 0, 1], [-1, 0, 0]]);
      expect(model.bends).toHaveLength(1);
      const [bend] = model.bends;
      expect(bend).toMatchObject({ id: 0, radius: 3, angle: 90, up: true, kFactor: 0.4, walls: [0, 1], feature: fixture });
      expect(bend.length).toBeCloseTo(40, 9);
      // Folded towards side A: the axis lies above the base, one radius from it.
      expect(Math.abs(bend.axis!.direction.y)).toBeCloseTo(1, 9);
      expect(bend.axis!.origin.x).toBeCloseTo(50, 9);
      expect(bend.axis!.origin.z).toBeCloseTo(2 + 3, 9);
      // The side A face is the inside one: the smaller cylinder.
      expect(bend.facesA).toHaveLength(1);
      expect(radiusOf(bend.facesA[0])).toBeCloseTo(3, 9);
      expect(radiusOf(bend.facesB[0])).toBeCloseTo((3 + 2), 9);
      expect(model.sideA).toHaveLength(3);
      expect(model.sideB).toHaveLength(3);
      expect(model.rim).toHaveLength(4);
    });

    it("a U is three walls and two bends, each bend between its neighbours", () => {
      sheetMetal(2);
      SheetFixtures.U(30, 60, 40);
      const model = modelOf(render());

      expect(model.walls).toHaveLength(3);
      expect(joined(model.bends)).toEqual([[0, 1], [1, 2]]);
      expect(model.bends.map(bend => bend.up)).toEqual([true, true]);
      expect(model.bends.map(bend => [bend.radius, bend.angle, bend.kFactor])).toEqual([[2, 90, 0.45], [2, 90, 0.45]]);
    });

    it("a Z has one bend up and one down, with the K-factor the fixture was given", () => {
      sheetMetal(2).radius(1.5);
      SheetFixtures.Z(40, 20, 30, 50).kFactor(0.3);
      const model = modelOf(render());

      expect(model.walls).toHaveLength(3);
      expect(joined(model.bends)).toEqual([[0, 1], [1, 2]]);
      expect(model.bends.map(bend => bend.up)).toEqual([true, false]);
      expect(model.bends.map(bend => [bend.radius, bend.angle, bend.kFactor])).toEqual([[1.5, 90, 0.3], [1.5, 90, 0.3]]);
      // Side A is one side of the sheet throughout: its inside face is the small cylinder on the first bend, the large one on the second.
      expect(radiusOf(model.bends[0].facesA[0])).toBeCloseTo(1.5, 9);
      expect(radiusOf(model.bends[1].facesA[0])).toBeCloseTo((1.5 + 2), 9);
    });

    it("a rolled end is a bend with one wall", () => {
      sheetMetal(1);
      SheetFixtures.rolled(40, 120, 25);
      const model = modelOf(render());

      expect(model.walls).toHaveLength(1);
      expect(model.bends).toHaveLength(1);
      expect(model.bends[0]).toMatchObject({ angle: 120, radius: 1, walls: [0], up: true });
      expect(model.bends[0].length).toBeCloseTo(25, 9);
    });
  });

  describe("the same file", () => {
    const build = (unrelated: number | null) => {
      sheetMetal(2);
      if (unrelated !== null) {
        sketch("xy", () => { testRect(unrelated, 10, { at: [-200, -200] }); });
        extrude(10).new();
      }
      const fixture = SheetFixtures.Z(40, 20, 30, 50);
      sketch("xy", () => { circle([20, 25], 6); });
      extrude(20).symmetric().remove();
      const scene = render();
      const solid = solidsOf(scene).find(candidate => SheetModel.of(candidate, scene) instanceof SheetModel)!;
      return { scene, fixture, model: modelOf(scene, solid) };
    };

    it("gives the same model twice", () => {
      const first = build(null);
      const again = SheetModel.of(first.model.solid, first.scene);
      expect(again).toBe(first.model);
      // Put together afresh from the objects, with no scene to remember it.
      const fresh = SheetModel.of(first.model.solid, first.scene.getAllSceneObjects()) as SheetModel;
      expect(fresh).not.toBe(first.model);
      expect(described(fresh)).toEqual(described(first.model));

      const before = described(first.model);
      restartScene();
      expect(described(build(null).model)).toEqual(before);
    });

    it("gives the same model after an unrelated edit elsewhere in the file", () => {
      const before = described(build(12).model);
      restartScene();
      expect(described(build(31).model)).toEqual(before);
    });
  });

  describe("ordinary features that remove material", () => {
    it("a cut through a wall leaves the walls and bends as they were; what it made is rim", () => {
      sheetMetal(2);
      SheetFixtures.L(50, 30, 40);
      sketch("xy", () => { testRect(10, 10, { at: [15, 15] }); });
      extrude(20).symmetric().remove();
      const model = modelOf(render());

      expect(model.walls).toHaveLength(2);
      expect(model.bends).toHaveLength(1);
      expect(model.bends[0].walls).toEqual([0, 1]);
      expect(model.walls[0].facesA).toHaveLength(1);
      expect(model.walls[0].facesB).toHaveLength(1);
      expect(model.walls[0].facesA[0].getHoleWires()).toHaveLength(1);
      expect(model.rim).toHaveLength(4 + 4);
      expect(model.foreign).toEqual([]);
    });

    it("a slot that splits a wall's face leaves one wall with two faces on that side", () => {
      sheetMetal(2);
      SheetFixtures.L(50, 30, 40);
      // A groove 1 deep into side B, right across the base.
      sketch("xy", () => { testRect(10, 60, { at: [20, -10] }); });
      extrude(1).remove().symmetric();
      const model = modelOf(render());

      expect(model.walls).toHaveLength(2);
      expect(model.bends).toHaveLength(1);
      expect(model.walls[0].facesA).toHaveLength(1);
      expect(model.walls[0].facesB).toHaveLength(2);
      expect(model.sideB).toHaveLength(4);
      // The groove's floor and its two walls are rim.
      expect(model.rim).toHaveLength(model.solid.getFaces().length - 3 - 4);
      expect(model.rim.length).toBeGreaterThan(4);
    });

    it("a hole across a bend leaves the bend, its numbers and its two walls", () => {
      sheetMetal(2).radius(3);
      SheetFixtures.L(50, 30, 40);
      // Spans the end of the base and the bend, below the leg.
      sketch("xy", () => { circle([50, 20], 7); });
      extrude(9).symmetric().remove();
      const model = modelOf(render());

      expect(model.walls).toHaveLength(2);
      expect(model.bends).toHaveLength(1);
      expect(model.bends[0]).toMatchObject({ radius: 3, angle: 90, up: true, walls: [0, 1] });
      expect(model.bends[0].facesA.length).toBeGreaterThanOrEqual(1);
      expect(model.bends[0].facesB.length).toBeGreaterThanOrEqual(1);
      expect(model.bends[0].length).toBeCloseTo(40, 9);
      expect(model.rim.length).toBeGreaterThan(4);
      const skin = [...model.sideA, ...model.sideB];
      expect(new Set(skin).size).toBe(skin.length);
    });

    it("a fillet on the outline corners leaves the wall; the rounds are rim", () => {
      sheetMetal(2);
      SheetFixtures.plate(100, 60);
      select(edgeFilter().verticalTo("xy"));
      fillet(5);
      const model = modelOf(render());

      expect(model.walls).toHaveLength(1);
      expect(model.walls[0].facesA.map(normalOf)).toEqual([[0, 0, 1]]);
      expect(model.walls[0].facesB.map(normalOf)).toEqual([[0, 0, -1]]);
      expect(model.rim).toHaveLength(8);
    });
  });

  describe("repeats of a fixture", () => {
    it("repeat('linear') gives each copy its own walls and bends", () => {
      sheetMetal(2);
      const fixture = SheetFixtures.L(50, 30, 40).new() as SheetFixture;
      repeat("linear", "x", { count: 3, offset: 150 }, fixture);
      const scene = render();
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(3);

      const models = solids.map(solid => modelOf(scene, solid));
      for (const model of models) {
        expect(model.walls).toHaveLength(2);
        expect(model.bends).toHaveLength(1);
        expect(model.bends[0]).toMatchObject({ radius: 2, angle: 90, up: true, kFactor: 0.45, walls: [0, 1] });
        expect(model.walls.map(wall => rounded(wall.plane.normal.toArray()))).toEqual([[0, 0, 1], [-1, 0, 0]]);
      }
      // Each copy recorded for itself.
      expect(new Set(models.map(model => model.walls[0].feature)).size).toBe(3);
      expect(models.map(model => model.bends[0].axis!.origin.x).sort((a, b) => a - b).map(x => Math.round(x))).toEqual([50, 200, 350]);
    });

    it("repeat('mirror') gives the copy the same bend, folding towards its own side A", () => {
      sheetMetal(2);
      const fixture = SheetFixtures.L(50, 30, 40, { at: [20, 0, 0] }).new() as SheetFixture;
      repeat("mirror", "yz", fixture);
      const scene = render();
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(2);

      const copy = modelOf(scene, solids.find(solid => modelOf(scene, solid).walls[0].feature !== fixture)!);
      expect(copy.walls).toHaveLength(2);
      expect(copy.bends).toHaveLength(1);
      expect(copy.bends[0]).toMatchObject({ radius: 2, angle: 90, up: true, kFactor: 0.45, walls: [0, 1] });
      // The base still looks up and the leg now looks the other way: side A is the inside of the fold on both.
      expect(copy.walls.map(wall => rounded(wall.plane.normal.toArray()))).toEqual([[0, 0, 1], [1, 0, 0]]);
      expect(copy.bends[0].axis!.origin.x).toBeCloseTo(-70, 9);
      expect(radiusOf(copy.bends[0].facesA[0])).toBeCloseTo(2, 9);
    });

    it("a mirror through the sheet's own plane turns side A over, and the bend folds that way", () => {
      sheetMetal(2);
      const fixture = SheetFixtures.L(50, 30, 40, { at: [0, 0, 10] }).new() as SheetFixture;
      repeat("mirror", "xy", fixture);
      const scene = render();
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(2);

      const original = modelOf(scene, solids.find(solid => modelOf(scene, solid).walls[0].feature === fixture)!);
      const copy = modelOf(scene, solids.find(solid => modelOf(scene, solid).walls[0].feature !== fixture)!);
      expect(original.bends[0].up).toBe(true);
      expect(copy.bends[0].up).toBe(true);
      expect(normalOf(original.walls[0].facesA[0])).toEqual([0, 0, 1]);
      expect(normalOf(copy.walls[0].facesA[0])).toEqual([0, 0, -1]);
      expect(copy.bends[0].axis!.origin.z).toBeCloseTo(-(10 + 2 + 2), 9);
    });

    it("a mirrored copy that meets the original in its plane fuses into it: the bases are one wall", () => {
      sheetMetal(2);
      const fixture = SheetFixtures.L(50, 30, 40);
      repeat("mirror", "yz", fixture);
      const model = modelOf(render());

      expect(model.walls).toHaveLength(3);
      expect(model.walls[0].feature).toBe(fixture);
      expect(model.walls[0].facesA).toHaveLength(1);
      expect(model.bends.map(bend => bend.walls)).toEqual([[0, 1], [0, 2]]);
      expect(model.bends.map(bend => bend.up)).toEqual([true, true]);
      expect(model.foreign).toEqual([]);
    });
  });

  describe("several records on one solid", () => {
    it("two fixtures fused in one plane are one wall, the earlier fixture's", () => {
      sheetMetal(2);
      const first = SheetFixtures.plate(100, 60);
      SheetFixtures.plate(50, 60, { at: [100, 0, 0] });
      const model = modelOf(render());

      expect(model.walls).toHaveLength(1);
      expect(model.walls[0].feature).toBe(first);
      expect(model.walls[0].facesA).toHaveLength(1);
      expect(model.walls[0].facesB).toHaveLength(1);
      expect(model.rim).toHaveLength(4);
      expect(model.foreign).toEqual([]);
    });

    it("a later record of the same faces wins: a wall recorded again as two walls and a bend is gone", () => {
      sheetMetal(2);
      const plate = SheetFixtures.plate(100, 60);
      const refold = sheetRefold(plate, [{ wall: 40 }, { bend: 90 }, { wall: 50 }]);
      const model = modelOf(render());

      expect(model.walls).toHaveLength(2);
      expect(model.walls.map(wall => wall.feature)).toEqual([refold, refold]);
      expect(model.bends).toHaveLength(1);
      expect(model.bends[0]).toMatchObject({ feature: refold, walls: [0, 1], angle: 90 });
      expect(model.foreign).toEqual([]);
    });
  });

  describe("material no sheet metal tool recorded", () => {
    it("an ordinary extrude added to a wall is named as foreign; the walls are still read", () => {
      sheetMetal(2);
      SheetFixtures.plate(100, 60);
      sketch(plane("xy", 2), () => { testRect(10, 10, { at: [20, 20] }); });
      const boss = extrude(5);
      const model = modelOf(render());

      expect(model.walls).toHaveLength(1);
      expect(model.walls[0].facesA).toHaveLength(1);
      expect(model.foreign).toEqual([{ feature: boss }]);
      expect(object(boss).getError()).toBeNull();
    });

    it("a fixture fused onto an ordinary solid names the feature that built that solid", () => {
      sheetMetal(2);
      sketch("xy", () => { testRect(20, 60, { at: [-20, 0] }); });
      const block = extrude(2);
      SheetFixtures.plate(100, 60);
      const model = modelOf(render());

      expect(model.foreign).toEqual([{ feature: block }]);
      expect(model.walls).toHaveLength(1);
    });

    it("a cut, a fillet and a second fixture are not foreign", () => {
      sheetMetal(2);
      SheetFixtures.plate(100, 60);
      SheetFixtures.plate(50, 60, { at: [100, 0, 0] });
      sketch("xy", () => { circle([20, 25], 6); });
      extrude(20).symmetric().remove();
      select(edgeFilter().verticalTo("xy"));
      fillet(3);
      expect(modelOf(render()).foreign).toEqual([]);
    });
  });

  describe("a solid that is no sheet metal part", () => {
    it("a body from extrude() in a part with rules was not made with sheet metal tools", () => {
      sheetMetal(2);
      sketch("xy", () => { testRect(100, 60); });
      extrude(2);
      const scene = render();
      const failure = failureOf(SheetModel.of(solidsOf(scene)[0], scene));

      expect(failure.reason).toBe('not-sheet-metal');
      expect(failure.message).toBe("This body was not made with sheet metal tools.");
      expect(failure.hint).toBe("Start it with tab() or contourFlange().");
    });

    it("a fixture in a part without rules has no rules", () => {
      part("with rules", () => {
        sheetMetal(2);
        SheetFixtures.plate(100, 60);
      });
      part("without", () => {
        SheetFixtures.plate(100, 60, { at: [0, 200, 0], thickness: 3 });
      });
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const answers = solidsOf(scene).map(solid => SheetModel.of(solid, scene));
      expect(answers).toHaveLength(2);

      const failures = answers.filter(answer => SheetModel.isFailure(answer)) as SheetModelFailure[];
      expect(failures).toHaveLength(1);
      expect(failures[0].reason).toBe('no-rules');
      expect(failures[0].message).toBe("This part has no sheet metal rules.");
      expect(answers.filter(answer => answer instanceof SheetModel)).toHaveLength(1);
    });

    it("a fixture in a file with no rules at all has no rules", () => {
      SheetFixtures.plate(100, 60);
      const scene = render();
      expect(failureOf(SheetModel.of(solidsOf(scene)[0], scene)).reason).toBe('no-rules');
    });
  });

  describe("wallAtEdge", () => {
    it("reads the wall from an edge of its top face and of its bottom face: the side and up flip", () => {
      sheetMetal(2);
      SheetFixtures.plate(100, 60);
      const model = modelOf(render());

      const top = SheetModel.wallAtEdge(model, edgeBetween(model.solid, [100, 0, 2], [100, 60, 2])) as WallAtEdge;
      expect(SheetModel.isFailure(top)).toBe(false);
      expect(top.wall).toBe(model.walls[0]);
      expect(top.side).toBe('a');
      expect(top.wallFace).toBe(model.walls[0].facesA[0]);
      expect(normalOf(top.rimFace)).toEqual([1, 0, 0]);
      expect(rounded(top.up.toArray())).toEqual([0, 0, 1]);
      expect(rounded(top.outward.toArray())).toEqual([1, 0, 0]);
      expect(rounded(top.edgeDir.toArray())).toEqual([0, 1, 0]);

      const bottom = SheetModel.wallAtEdge(model, edgeBetween(model.solid, [100, 0, 0], [100, 60, 0])) as WallAtEdge;
      expect(bottom.side).toBe('b');
      expect(bottom.wallFace).toBe(model.walls[0].facesB[0]);
      expect(rounded(bottom.up.toArray())).toEqual([0, 0, -1]);
      expect(rounded(bottom.outward.toArray())).toEqual([1, 0, 0]);
      expect(rounded(bottom.edgeDir.toArray())).toEqual([0, -1, 0]);

      // Outward follows the edge, not the axes: the near edge points the other way.
      const near = SheetModel.wallAtEdge(model, edgeBetween(model.solid, [0, 0, 2], [0, 60, 2])) as WallAtEdge;
      expect(rounded(near.outward.toArray())).toEqual([-1, 0, 0]);
    });

    it("refuses an edge that is not on a wall's outline, saying what it is on", () => {
      sheetMetal(2);
      SheetFixtures.L(50, 30, 40);
      const model = modelOf(render());

      const meetsBend = failureOf(SheetModel.wallAtEdge(model, edgeBetween(model.solid, [50, 0, 2], [50, 40, 2])));
      expect(meetsBend.reason).toBe('edge-not-on-wall');
      expect(meetsBend.message).toBe("This edge is where a wall meets a bend.");
      expect(meetsBend.faces).toHaveLength(2);

      const throughThickness = failureOf(SheetModel.wallAtEdge(model, edgeBetween(model.solid, [0, 0, 0], [0, 0, 2])));
      expect(throughThickness.reason).toBe('edge-not-on-wall');
      expect(throughThickness.message).toBe("This edge runs through the thickness of the sheet.");
      expect(throughThickness.hint).toBe("Pick the edge of a wall's top or bottom face.");

      // The arc at the end of the bend: a bend face and a narrow face.
      const arc = model.bends[0].facesA[0].getEdges().find(candidate =>
        model.solid.getFacesOfEdge(candidate).some(face => model.rim.includes(face)))!;
      const onBend = failureOf(SheetModel.wallAtEdge(model, arc));
      expect(onBend.message).toBe("This edge is on a bend.");
    });

    it("refuses an edge of another body", () => {
      sheetMetal(2);
      SheetFixtures.plate(100, 60);
      SheetFixtures.plate(100, 60, { at: [0, 200, 0] }).new();
      const scene = render();
      const [first, second] = solidsOf(scene);
      const model = modelOf(scene, first);

      const foreign = failureOf(SheetModel.wallAtEdge(model, second.getEdges()[0] as Edge));
      expect(foreign.message).toBe("This edge is not an edge of the sheet metal part.");
      expect(foreign.faces).toEqual([]);
    });
  });

  describe("wallAtFace", () => {
    it("gives the wall of a face on either side and refuses a bend and a narrow face", () => {
      sheetMetal(2);
      SheetFixtures.L(50, 30, 40);
      const model = modelOf(render());

      expect(SheetModel.wallAtFace(model, model.walls[1].facesA[0])).toBe(model.walls[1]);
      expect(SheetModel.wallAtFace(model, model.walls[0].facesB[0])).toBe(model.walls[0]);

      const rim = failureOf(SheetModel.wallAtFace(model, model.rim[0]));
      expect(rim.reason).toBe('face-not-on-wall');
      expect(rim.message).toBe("This face is on the thickness of the sheet, not on a wall.");
      expect(rim.faces).toEqual([model.rim[0]]);

      const bend = failureOf(SheetModel.wallAtFace(model, model.bends[0].facesB[0]));
      expect(bend.message).toBe("This face is a bend, not a flat wall.");
    });
  });

  describe("the thickness", () => {
    const build = (thickness: number) => {
      sheetMetal(thickness);
      SheetFixtures.plate(100, 60);
      return modelOf(render());
    };

    it("follows an edit of the rules", () => {
      expect(build(2).thickness).toBe(2);
      restartScene();
      const edited = build(3);
      expect(edited.thickness).toBe(3);
      expect(edited.rules.thickness).toBe(3);
    });

    it("is the rules', not what the solid measures: a plate milled thinner is still the rules' thickness", () => {
      sheetMetal(2);
      SheetFixtures.plate(100, 60);
      // Takes the top 1.5 off the whole plate: side A is gone, and the solid is 0.5 thick.
      sketch(plane("xy", 2), () => { testRect(120, 80, { at: [-10, -10] }); });
      extrude(1.5).remove();
      const model = modelOf(render());

      const heights = model.solid.getFaces().flatMap(face => [face.getBoundingBox().minZ, face.getBoundingBox().maxZ]);
      expect(Math.max(...heights) - Math.min(...heights)).toBeCloseTo(0.5, 5);
      expect(model.thickness).toBe(2);
      expect(model.walls).toHaveLength(1);
      expect(model.walls[0].facesA).toEqual([]);
      expect(model.walls[0].facesB).toHaveLength(1);
    });
  });

  describe("kernel memory", () => {
    it("frees the face index it reads the solid through", () => {
      sheetMetal(2);
      SheetFixtures.U(30, 60, 40);
      const scene = render();
      const [solid] = solidsOf(scene);

      const deleted = vi.spyOn(FaceIndex.prototype, "delete");
      try {
        SheetModel.of(solid, scene.getAllSceneObjects());
        SheetModel.of(solid, scene.getAllSceneObjects());
        expect(deleted).toHaveBeenCalledTimes(2);
      } finally {
        deleted.mockRestore();
      }
    });
  });

  it("sheetFixture() builds what it is asked: a plate spans its length, its width and the rules' thickness", () => {
    sheetMetal(2);
    sheetFixture([{ wall: 100 }], 60);
    const scene = render();
    expect(errorsOf(scene)).toEqual([]);
    const box = solidsOf(scene)[0].getFaces().flatMap(face => {
      const b = face.getBoundingBox();
      return [[b.minX, b.minY, b.minZ], [b.maxX, b.maxY, b.maxZ]];
    });
    const span = (axis: number) => Math.round((Math.max(...box.map(p => p[axis])) - Math.min(...box.map(p => p[axis]))) * 1e6) / 1e6;
    expect([span(0), span(1), span(2)]).toEqual([100, 60, 2]);
  });
});
