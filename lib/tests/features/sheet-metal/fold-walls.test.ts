import { describe, it, expect, afterAll } from "vitest";
import { setupOC, render } from "../../setup.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import tab from "../../../core/sheet-metal/tab.js";
import jog from "../../../core/sheet-metal/jog.js";
import bend from "../../../core/sheet-metal/bend.js";
import flange from "../../../core/sheet-metal/flange.js";
import cutout from "../../../core/sheet-metal/cutout.js";
import unbend from "../../../core/sheet-metal/unbend.js";
import rebend from "../../../core/sheet-metal/rebend.js";
import sketch from "../../../core/sketch.js";
import { getSceneManager } from "../../../scene-manager.js";
import plane from "../../../core/plane.js";
import extrude from "../../../core/extrude.js";
import cut from "../../../core/cut.js";
import repeat from "../../../core/repeat.js";
import { line, circle } from "../../../core/2d/index.js";
import type { Face } from "../../../common/face.js";
import type { Shape } from "../../../common/shape.js";
import type { Scene } from "../../../rendering/scene.js";
import type { SceneObject } from "../../../common/scene-object.js";
import { FaceOps } from "../../../oc/face-ops.js";
import { Explorer } from "../../../oc/explorer.js";
import { FlatPattern } from "../../../oc/sheet-metal/flat-pattern.js";
import { synthesizeApplyFeature } from "../../../selection/explain.js";
import type { ApplyFeatureKind, PickRef } from "../../../selection/types.js";
import { findSolids, setLocation } from "../../selection/pick-helpers.js";
import { testRect, testRectSketch } from "../../helpers/profiles.js";

type Chain = any;
const object = (value: unknown) => value as SceneObject;
const round = (value: number) => Math.round(value * 1e4) / 1e4 + 0;

const T = 2;

/** A 100 × 60 base tab on XY, 2 thick: bottom at z = 0, top at z = 2. */
function basePlate(): Chain {
  return tab(sketch("xy", () => { testRect(100, 60); }));
}

/** A line on a face, in world coordinates. */
function lineOn(faceOperand: Chain, from: [number, number], to: [number, number]): Chain {
  let drawn: Chain;
  sketch(faceOperand, () => { drawn = line(from, to); });
  return drawn;
}

function errorsOf(scene: Scene): string[] {
  return scene.getAllSceneObjects().flatMap(o => o.getError() ? [`${o.getType()}: ${o.getError()}`] : []);
}

/** The one refusal of a plane in the scene (the lines of a sketch on it fail after it). */
function planeRefusalOf(scene: Scene): string {
  const refusals = scene.getAllSceneObjects().filter(o => o.getType() === 'plane' && o.getError()).map(o => o.getError()!);
  expect(refusals).toHaveLength(1);
  return refusals[0];
}

function fresh() {
  getSceneManager().startScene();
  getSceneManager().setCurrentFile("");
}

/** The faces an accessor's selection resolves to after the render. */
function facesOf(selection: Chain): Face[] {
  const lazy = object(selection);
  lazy.build();
  return lazy.getShapes() as Face[];
}

/** A flat face as a test reads it: its outward normal and where it lies along it. */
function lieOf(face: Face) {
  const normal = face.calculateNormal();
  const p = FaceOps.getPlane(face);
  return {
    normal: [round(normal.x), round(normal.y), round(normal.z)],
    at: round(p.origin.x * normal.x + p.origin.y * normal.y + p.origin.z * normal.z),
  };
}

/** The one plane `faces` share: every face flat, looking the same way, at the same height along it. */
function onePlaneOf(faces: Face[]) {
  expect(faces.length).toBeGreaterThan(0);
  const lies = faces.map(lieOf);
  for (const lie of lies) {
    expect(lie).toEqual(lies[0]);
  }
  return lies[0];
}

/** Where a sketch's plane lies: its normal and its height along it. */
function planeOfSketch(drawn: Chain) {
  const p = (object(drawn) as any).planeObj.getPlane();
  return {
    normal: [round(p.normal.x), round(p.normal.y), round(p.normal.z)],
    at: round(p.origin.x * p.normal.x + p.origin.y * p.normal.y + p.origin.z * p.normal.z),
  };
}

/** The pick of the solid's flat face looking along `normal` at height `at` along it, holding `through` when given. */
function pickOf(scene: Scene, normal: [number, number, number], at: number, through?: (box: { x: number[]; y: number[]; z: number[] }) => boolean): PickRef {
  const refs: PickRef[] = [];
  for (const solid of findSolids(scene)) {
    Explorer.findFacesWrapped(solid).forEach((face: Shape, index: number) => {
      const own = face as Face;
      if (!FaceOps.tryGetPlane(own)) {
        return;
      }
      const lie = lieOf(own);
      if (lie.normal.every((value, i) => Math.abs(value - normal[i]) < 1e-6) && Math.abs(lie.at - at) < 1e-6) {
        refs.push({ shapeId: solid.id, sub: { type: 'face', index } });
      }
    });
  }
  expect(refs).toHaveLength(1);
  return refs[0];
}

/** What a click on `ref` writes for `feature`. */
function written(scene: Scene, ref: PickRef, feature: ApplyFeatureKind = 'sketch'): string {
  const result = synthesizeApplyFeature(scene, [ref], feature);
  if (result.ok === false) {
    throw new Error(result.reason);
  }
  return result.args;
}

/** Tab on line 2, the fold on line 4. */
function located<F>(base: Chain, fold: F, others: Chain[] = []): F {
  setLocation(base, 2);
  setLocation(fold, 4);
  others.forEach((other, at) => setLocation(other, 6 + 2 * at));
  return fold;
}

describe("the walls of a fold", () => {
  setupOC();
  afterAll(() => FlatPattern.clearCache());

  describe("a jog's accessors", () => {
    it("at 90°: each wall by skin, the side the line was drawn on and the back", () => {
      sheetMetal(T);
      const base = basePlate();
      // x < 50 steps up 5 between the facing skins: the far wall from z = 7 to 9.
      const j = jog(lineOn(base.endFaces(), [50, 0], [50, 60]), 5);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(onePlaneOf(facesOf(j.fixedWall()))).toEqual({ normal: [0, 0, 1], at: 2 });
      expect(onePlaneOf(facesOf(j.fixedWall("back")))).toEqual({ normal: [0, 0, -1], at: 0 });
      expect(onePlaneOf(facesOf(j.farWall()))).toEqual({ normal: [0, 0, 1], at: 9 });
      expect(onePlaneOf(facesOf(j.farWall("back")))).toEqual({ normal: [0, 0, -1], at: -7 });
      const middle = onePlaneOf(facesOf(j.middleWall()));
      const middleBack = onePlaneOf(facesOf(j.middleWall("back")));
      expect(middle.normal[2]).toBe(0);
      expect(middleBack.normal).toEqual(middle.normal.map(value => -value + 0));
      expect(round(middle.at + middleBack.at)).toBe(T);
      // One face each, and none shared.
      const all = [j.fixedWall(), j.fixedWall("back"), j.middleWall(), j.middleWall("back"), j.farWall(), j.farWall("back")].map(facesOf);
      expect(all.map(faces => faces.length)).toEqual([1, 1, 1, 1, 1, 1]);
      expect(new Set(all.flat()).size).toBe(6);
    });

    it("at 45°: the middle wall slopes, the far wall is parallel to the fixed one", () => {
      sheetMetal(T);
      const base = basePlate();
      const j = jog(lineOn(base.endFaces(), [50, 0], [50, 60]), 10).angle(45);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(onePlaneOf(facesOf(j.fixedWall()))).toEqual({ normal: [0, 0, 1], at: 2 });
      expect(onePlaneOf(facesOf(j.farWall()))).toEqual({ normal: [0, 0, 1], at: 14 });
      expect(onePlaneOf(facesOf(j.farWall("back")))).toEqual({ normal: [0, 0, -1], at: -12 });
      const middle = onePlaneOf(facesOf(j.middleWall()));
      expect(Math.abs(middle.normal[2])).toBeCloseTo(Math.SQRT1_2, 3);
    });

    it(".flip(): the walls keep their names, the back is still the other side of the sheet", () => {
      sheetMetal(T);
      const base = basePlate();
      const j = jog(lineOn(base.endFaces(), [50, 0], [50, 60]), 5).flip();
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(onePlaneOf(facesOf(j.fixedWall()))).toEqual({ normal: [0, 0, 1], at: 2 });
      expect(onePlaneOf(facesOf(j.farWall()))).toEqual({ normal: [0, 0, 1], at: -5 });
      expect(onePlaneOf(facesOf(j.farWall("back")))).toEqual({ normal: [0, 0, -1], at: 7 });
    });

    it("a sketch on each wall lies on that wall", () => {
      sheetMetal(T);
      const base = basePlate();
      const j = jog(lineOn(base.endFaces(), [50, 0], [50, 60]), 5);
      const onFixed = sketch(j.fixedWall(), () => { line([70, 10], [70, 30]); });
      const onFar = sketch(j.farWall(), () => { line([20, 10], [20, 30]); });
      const onFarBack = sketch(j.farWall("back"), () => { line([20, 10], [20, 30]); });
      const onMiddle = sketch(j.middleWall(), () => { line([0, 0], [1, 1]); });
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(planeOfSketch(onFixed)).toEqual({ normal: [0, 0, 1], at: 2 });
      expect(planeOfSketch(onFar)).toEqual({ normal: [0, 0, 1], at: 9 });
      expect(planeOfSketch(onFarBack)).toEqual({ normal: [0, 0, -1], at: -7 });
      expect(planeOfSketch(onMiddle).normal[2]).toBe(0);
    });

    it("refuses an argument that is not \"back\"", () => {
      sheetMetal(T);
      const base = basePlate();
      const j = jog(lineOn(base.endFaces(), [50, 0], [50, 60]), 5);
      expect(() => (j as Chain).farWall("front")).toThrow('jog: farWall() takes "back" or nothing.');
      expect(() => (j as Chain).farWall(1)).toThrow('jog: farWall() takes "back" or nothing.');
    });
  });

  describe("a bend's accessors", () => {
    it("one line: the wall that stayed and the wall that moved, by skin", () => {
      sheetMetal(T);
      const base = basePlate();
      // x < 80 stays; the rest folds up, towards the face the line is drawn on.
      const b = bend(lineOn(base.endFaces(), [80, 0], [80, 60]));
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(onePlaneOf(facesOf(b.fixedWall()))).toEqual({ normal: [0, 0, 1], at: 2 });
      expect(onePlaneOf(facesOf(b.fixedWall("back")))).toEqual({ normal: [0, 0, -1], at: 0 });
      const far = onePlaneOf(facesOf(b.farWall()));
      const farBack = onePlaneOf(facesOf(b.farWall("back")));
      // The skin the line was drawn on is the inside of the fold: it looks back over the wall that stayed.
      expect(far.normal).toEqual([-1, 0, 0]);
      expect(farBack.normal).toEqual([1, 0, 0]);
      expect(round(far.at + farBack.at)).toBe(T);
      expect(facesOf(b.fixedWall(0))).toEqual(facesOf(b.fixedWall()));
      expect(facesOf(b.farWall(0, "back"))).toEqual(facesOf(b.farWall("back")));
    });

    it("two lines: each line's walls by its index, as the statement leaves them", () => {
      sheetMetal(T);
      const base = basePlate();
      const lines: Chain[] = [];
      sketch(base.endFaces(), () => {
        lines.push(line([20, 0], [20, 60]));
        lines.push(line([80, 0], [80, 60]));
      });
      const b = bend(lines);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      // A channel: the base between the lines is the wall that stayed for both.
      expect(onePlaneOf(facesOf(b.fixedWall()))).toEqual({ normal: [0, 0, 1], at: 2 });
      expect(facesOf(b.fixedWall(1))).toEqual(facesOf(b.fixedWall(0)));
      expect(onePlaneOf(facesOf(b.farWall(0))).normal).toEqual([1, 0, 0]);
      expect(onePlaneOf(facesOf(b.farWall(1))).normal).toEqual([-1, 0, 0]);
      expect(onePlaneOf(facesOf(b.farWall(1, "back"))).normal).toEqual([1, 0, 0]);
      const beyond = object(b.farWall(2));
      expect(() => beyond.build()).toThrow("bend: farWall(2) names the wall at line 2, and this bend has 2 lines.");
    });

    it("a sketch on the far wall lies on it", () => {
      sheetMetal(T);
      const base = basePlate();
      const b = bend(lineOn(base.endFaces(), [80, 0], [80, 60]));
      const s = sketch(b.farWall(), () => { line([0, 0], [1, 1]); });
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(planeOfSketch(s)).toEqual(onePlaneOf(facesOf(b.farWall())));
    });
  });

  describe("through later features", () => {
    it("a flange and a cut-out on the far wall: the accessor names what they left of it", () => {
      sheetMetal(T);
      const base = basePlate();
      const tip = base.endEdges(0);
      const j = jog(lineOn(base.endFaces(), [50, 0], [50, 60]), 5);
      flange(20, tip);
      cutout(sketch(j.farWall(), () => { circle([25, 30], 5); }));
      const late = sketch(j.farWall(), () => { line([20, 10], [20, 30]); });
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(onePlaneOf(facesOf(j.farWall()))).toEqual({ normal: [0, 0, 1], at: 9 });
      expect(onePlaneOf(facesOf(j.farWall("back")))).toEqual({ normal: [0, 0, -1], at: -7 });
      expect(onePlaneOf(facesOf(j.fixedWall()))).toEqual({ normal: [0, 0, 1], at: 2 });
      expect(planeOfSketch(late)).toEqual({ normal: [0, 0, 1], at: 9 });
      // The hole is in the face the accessor names.
      expect(facesOf(j.farWall())[0].getHoleWires()).toHaveLength(1);
    });

    it("a bend that moves the jog: its walls are named where they now are", () => {
      sheetMetal(T);
      const base = basePlate();
      const j = jog(lineOn(base.endFaces(), [30, 0], [30, 60]), 5);
      // The bend keeps x > 55 and folds the side holding the jog.
      const b = bend(lineOn(j.fixedWall(), [55, 0], [55, 60])).keep("other");
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const far = onePlaneOf(facesOf(j.farWall()));
      expect(far.normal).toEqual(onePlaneOf(facesOf(b.farWall())).normal);
      expect(far.normal).toEqual([1, 0, 0]);
      expect(onePlaneOf(facesOf(j.middleWall())).normal[0]).toBe(0);
    });

    it("unbend … rebend: every wall still resolves, where it was", () => {
      const build = () => {
        sheetMetal(T);
        const base = basePlate();
        return jog(lineOn(base.endFaces(), [50, 0], [50, 60]), 5);
      };
      const walls = (j: Chain) => [j.fixedWall(), j.fixedWall("back"), j.middleWall(), j.middleWall("back"), j.farWall(), j.farWall("back")]
        .map(wall => onePlaneOf(facesOf(wall)));
      const first = build();
      expect(errorsOf(render())).toEqual([]);
      const before = walls(first);

      fresh();
      const j = build();
      const u = unbend();
      const flat = sketch(j.farWall(), () => { line([20, 10], [20, 30]); });
      rebend(u);
      const after = sketch(j.farWall(), () => { line([20, 10], [20, 30]); });
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(walls(j)).toEqual(before);
      // Laid flat, the far wall is level with the wall that stayed; folded back, where the jog put it.
      expect(planeOfSketch(flat)).toEqual({ normal: [0, 0, 1], at: 2 });
      expect(planeOfSketch(after)).toEqual({ normal: [0, 0, 1], at: 9 });
    });

    it("nested unbends, folded back in reverse: every wall still resolves, where it was", () => {
      sheetMetal(T);
      const base = basePlate();
      const j = jog(lineOn(base.endFaces(), [50, 0], [50, 60]), 5);
      const outer = unbend(j.bendFaces(0));
      const inner = unbend(j.bendFaces(2));
      rebend(inner);
      rebend(outer);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(onePlaneOf(facesOf(j.fixedWall()))).toEqual({ normal: [0, 0, 1], at: 2 });
      expect(onePlaneOf(facesOf(j.fixedWall("back")))).toEqual({ normal: [0, 0, -1], at: 0 });
      expect(onePlaneOf(facesOf(j.middleWall())).normal[2]).toBe(0);
      expect(onePlaneOf(facesOf(j.farWall()))).toEqual({ normal: [0, 0, 1], at: 9 });
      expect(onePlaneOf(facesOf(j.farWall("back")))).toEqual({ normal: [0, 0, -1], at: -7 });
      expect(facesOf(j.bendFaces())).toHaveLength(4);
      // The part is as the jog left it: the faces the rebends kept apart are merged again by the last.
      const solids = scene.getAllSceneObjects().filter(o => !o.isContainer()).flatMap(o => o.getShapes()).filter(shape => shape.isSolid());
      expect(solids).toHaveLength(1);
      expect(Explorer.findFacesWrapped(solids[0])).toHaveLength(14);
    });

    it("a bend's walls after unbend … rebend", () => {
      sheetMetal(T);
      const base = basePlate();
      const b = bend(lineOn(base.endFaces(), [80, 0], [80, 60]));
      rebend(unbend());
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(onePlaneOf(facesOf(b.fixedWall()))).toEqual({ normal: [0, 0, 1], at: 2 });
      expect(onePlaneOf(facesOf(b.farWall())).normal).toEqual([-1, 0, 0]);
    });

    it("a repeat of the jog: the copy's walls through instance()", () => {
      sheetMetal(T);
      const base = basePlate();
      // x < 30 steps; the copy's line lands at x = 70, where x > 70 is the smaller side.
      const j = jog(lineOn(base.endFaces(), [30, 0], [30, 60]), 5);
      const r = (repeat as Chain)("linear", "x", { count: 2, offset: 40 }, j);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(onePlaneOf(facesOf(r.instance(1).farWall()))).toEqual({ normal: [0, 0, 1], at: 9 });
      expect(onePlaneOf(facesOf(r.instance(1).farWall("back")))).toEqual({ normal: [0, 0, -1], at: -7 });
      expect(onePlaneOf(facesOf(r.instance(1).fixedWall()))).toEqual({ normal: [0, 0, 1], at: 2 });
      // The original's wall that stayed is what the copy stepped again: its heirs are no longer on one plane.
      expect(facesOf(j.fixedWall()).length).toBeGreaterThan(1);
    });
  });

  describe("a selection on several planes", () => {
    it("sketch(tb.endFaces()) after a jog is refused, naming the jog's walls", () => {
      sheetMetal(T);
      const base = basePlate();
      jog(lineOn(base.endFaces(), [50, 0], [50, 60]), 5).name("Jog 1");
      sketch(base.endFaces(), () => { line([70, 10], [70, 30]); });
      const errors = [planeRefusalOf(render())];
      // The face is now the three walls and the two bends between them.
      expect(errors[0]).toContain("The selection names 5 faces that are not on one plane, so it gives no plane to build on.");
      expect(errors[0]).toContain(
        'A fold left that face as walls on different planes. Name one wall through the fold: '
        + 'jg.fixedWall(), jg.middleWall() or jg.farWall(), with jg the jog "Jog 1".',
      );
      expect(errors[0]).toContain("The selection names 5 faces");
    });

    it("sketch(tb.endFaces()) after a bend is refused the same way, not as a face that is not planar", () => {
      sheetMetal(T);
      const base = basePlate();
      bend(lineOn(base.endFaces(), [80, 0], [80, 60]));
      sketch(base.endFaces(), () => { line([20, 10], [20, 30]); });
      const errors = [planeRefusalOf(render())];
      expect(errors[0]).toContain("The selection names 3 faces that are not on one plane");
      expect(errors[0]).toContain("Name one wall through the fold: bd.fixedWall() or bd.farWall(), with bd the bend.");
    });

    it("plane(tb.endFaces()) after a jog is refused too", () => {
      sheetMetal(T);
      const base = basePlate();
      jog(lineOn(base.endFaces(), [50, 0], [50, 60]), 5);
      const p = plane(base.endFaces());
      render();
      expect(object(p).getError()).toContain("jg.fixedWall(), jg.middleWall() or jg.farWall(), with jg the jog.");
    });

    it("a wall a later fold split is refused, naming the later fold's walls", () => {
      sheetMetal(T);
      const base = basePlate();
      const j = jog(lineOn(base.endFaces(), [30, 0], [30, 60]), 5);
      bend(lineOn(j.fixedWall(), [80, 0], [80, 60])).name("Bend 1");
      sketch(j.fixedWall(), () => { line([50, 10], [50, 30]); });
      const errors = [planeRefusalOf(render())];
      expect(errors[0]).toContain('Name one wall through the fold: bd.fixedWall() or bd.farWall(), with bd the bend "Bend 1".');
      // The jog's wall that was asked for is the one split: it is not offered back.
      expect(errors[0]).not.toContain("jg.");
    });

    it("faces on several planes that no fold made: an index or a filter is what works", () => {
      const e = extrude(10, testRectSketch("xy", 20, 20)) as Chain;
      sketch(e.sideFaces(), () => { line([0, 0], [1, 1]); });
      const errors = [planeRefusalOf(render())];
      expect(errors[0]).toContain("The selection names 4 faces that are not on one plane");
      expect(errors[0]).toContain("Name one face of it: give the accessor an index or a filter, e.g. e.sideFaces(0).");
    });

    it("the pieces a cut left of one face share its plane: the sketch builds on it, as before", () => {
      const e = extrude(10, testRectSketch("xy", 20, 20)) as Chain;
      // A groove right across the top leaves it in two pieces.
      sketch(e.endFaces(), () => { testRect(4, 30, { at: [8, -5] }); });
      cut(3);
      const s = sketch(e.endFaces(), () => { line([1, 1], [2, 2]); });
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(facesOf(e.endFaces())).toHaveLength(2);
      expect(planeOfSketch(s)).toEqual({ normal: [0, 0, 1], at: 10 });
    });
  });

  describe("a click on a wall", () => {
    it("after a jog: each wall is written through the jog, by skin", () => {
      sheetMetal(T);
      const base = basePlate();
      const j = located(base, jog(lineOn(base.endFaces(), [50, 0], [50, 60]), 5)) as Chain;
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(written(scene, pickOf(scene, [0, 0, 1], 2))).toBe("jg.fixedWall()");
      expect(written(scene, pickOf(scene, [0, 0, -1], 0))).toBe('jg.fixedWall("back")');
      expect(written(scene, pickOf(scene, [0, 0, 1], 9))).toBe("jg.farWall()");
      expect(written(scene, pickOf(scene, [0, 0, -1], -7))).toBe('jg.farWall("back")');
      const middle = lieOf(facesOf(j.middleWall())[0]);
      expect(written(scene, pickOf(scene, middle.normal as [number, number, number], middle.at))).toBe("jg.middleWall()");
      // A plane takes its face the same way.
      expect(written(scene, pickOf(scene, [0, 0, 1], 9), 'plane')).toBe("jg.farWall()");
      expect(written(scene, pickOf(scene, [0, 0, 1], 2), 'plane')).toBe("jg.fixedWall()");
    });

    it("after a bend: the wall that stayed and the wall that moved", () => {
      sheetMetal(T);
      const base = basePlate();
      const b = located(base, bend(lineOn(base.endFaces(), [80, 0], [80, 60]))) as Chain;
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(written(scene, pickOf(scene, [0, 0, 1], 2))).toBe("bd.fixedWall()");
      expect(written(scene, pickOf(scene, [0, 0, -1], 0))).toBe('bd.fixedWall("back")');
      const far = lieOf(facesOf(b.farWall())[0]);
      const farBack = lieOf(facesOf(b.farWall("back"))[0]);
      expect(written(scene, pickOf(scene, far.normal as [number, number, number], far.at))).toBe("bd.farWall()");
      expect(written(scene, pickOf(scene, farBack.normal as [number, number, number], farBack.at))).toBe('bd.farWall("back")');
    });

    it("after a bend of two lines: the second line's wall by its index", () => {
      sheetMetal(T);
      const base = basePlate();
      const lines: Chain[] = [];
      sketch(base.endFaces(), () => {
        lines.push(line([20, 0], [20, 60]));
        lines.push(line([80, 0], [80, 60]));
      });
      const b = located(base, bend(lines)) as Chain;
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(written(scene, pickOf(scene, [0, 0, 1], 2))).toBe("bd.fixedWall()");
      const second = lieOf(facesOf(b.farWall(1))[0]);
      const secondBack = lieOf(facesOf(b.farWall(1, "back"))[0]);
      expect(written(scene, pickOf(scene, second.normal as [number, number, number], second.at))).toBe("bd.farWall(1)");
      expect(written(scene, pickOf(scene, secondBack.normal as [number, number, number], secondBack.at))).toBe('bd.farWall(1, "back")');
    });

    it("after a cut-out in the far wall: still the jog's wall", () => {
      sheetMetal(T);
      const base = basePlate();
      const j = located(base, jog(lineOn(base.endFaces(), [50, 0], [50, 60]), 5)) as Chain;
      setLocation(cutout(sketch(j.farWall(), () => { circle([25, 30], 5); })), 6);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(written(scene, pickOf(scene, [0, 0, 1], 9))).toBe("jg.farWall()");
      expect(written(scene, pickOf(scene, [0, 0, 1], 2))).toBe("jg.fixedWall()");
    });

    it("a wall a later bend moved is written through the fold that made it; a wall the bend split, through the bend", () => {
      sheetMetal(T);
      const base = basePlate();
      const j = located(base, jog(lineOn(base.endFaces(), [30, 0], [30, 60]), 5)) as Chain;
      // The bend keeps x > 55 and folds the side holding the jog.
      const b = bend(lineOn(j.fixedWall(), [55, 0], [55, 60])).keep("other") as Chain;
      setLocation(b, 6);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const far = lieOf(facesOf(j.farWall())[0]);
      expect(written(scene, pickOf(scene, far.normal as [number, number, number], far.at))).toBe("jg.farWall()");
      expect(written(scene, pickOf(scene, [0, 0, 1], 2))).toBe("bd.fixedWall()");
      const middle = lieOf(facesOf(j.middleWall())[0]);
      expect(written(scene, pickOf(scene, middle.normal as [number, number, number], middle.at))).toBe("jg.middleWall()");
      const moved = lieOf(facesOf(b.farWall())[0]);
      expect(written(scene, pickOf(scene, moved.normal as [number, number, number], moved.at))).toBe("bd.farWall()");
    });

    it("what a click writes builds a sketch on the clicked face", () => {
      for (const [normal, at, call] of [[[0, 0, 1], 2, 'fixedWall'], [[0, 0, 1], 9, 'farWall']] as const) {
        sheetMetal(T);
        const base = basePlate();
        located(base, jog(lineOn(base.endFaces(), [50, 0], [50, 60]), 5));
        const first = render();
        expect(written(first, pickOf(first, [...normal], at))).toBe(`jg.${call}()`);
        fresh();
        sheetMetal(T);
        const again = basePlate();
        const jg = jog(lineOn(again.endFaces(), [50, 0], [50, 60]), 5) as Chain;
        const s = sketch(jg[call](), () => { line([1, 1], [2, 2]); });
        expect(errorsOf(render()).filter(error => !error.startsWith('solved-line'))).toEqual([]);
        expect(planeOfSketch(s)).toEqual({ normal: [...normal], at });
        fresh();
      }
    });

    it("the pieces a cut left of a face are still written through the face's bucket", () => {
      const e = extrude(10, testRectSketch("xy", 20, 20)) as Chain;
      setLocation(e, 2);
      sketch(e.endFaces(), () => { testRect(4, 30, { at: [8, -5] }); });
      setLocation(cut(3), 4);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const refs: PickRef[] = [];
      for (const solid of findSolids(scene)) {
        Explorer.findFacesWrapped(solid).forEach((face: Shape, index: number) => {
          const lie = FaceOps.tryGetPlane(face as Face) ? lieOf(face as Face) : null;
          if (lie && lie.normal[2] === 1 && lie.at === 10) {
            refs.push({ shapeId: solid.id, sub: { type: 'face', index } });
          }
        });
      }
      expect(refs).toHaveLength(2);
      expect(written(scene, refs[0])).toBe("e.endFaces()");
      expect(written(scene, refs[1])).toBe("e.endFaces()");
    });
  });
});
