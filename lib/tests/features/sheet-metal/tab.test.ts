import { describe, it, expect } from "vitest";
import { setupOC, render } from "../../setup.js";
import { getSceneManager } from "../../../scene-manager.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import tab from "../../../core/sheet-metal/tab.js";
import part from "../../../core/part.js";
import sketch from "../../../core/sketch.js";
import extrude from "../../../core/extrude.js";
import plane from "../../../core/plane.js";
import repeat from "../../../core/repeat.js";
import translate from "../../../core/translate.js";
import mirror from "../../../core/mirror.js";
import { buildFeatureGhost, type TabGhostRequest } from "../../../rendering/feature-ghost.js";
import { DEFAULT_MESH_CONFIG } from "../../../oc/mesh.js";
import { ghostBox, locatedIn } from "../../helpers/swept-surfaces.js";
import { circle, line } from "../../../core/2d/index.js";
import type { Face } from "../../../common/face.js";
import type { Solid } from "../../../common/solid.js";
import type { SceneObject } from "../../../common/scene-object.js";
import type { Scene } from "../../../rendering/scene.js";
import { ShapeOps } from "../../../oc/shape-ops.js";
import { ShapeProps } from "../../../oc/props.js";
import { SceneTypes } from "../../../common/scene-types.js";
import { nameHintFor } from "../../../selection/types.js";
import { RulesLookup } from "../../../features/sheet-metal/rules-lookup.js";
import { SheetMetalRules } from "../../../features/sheet-metal/rules.js";
import { SheetModel, type SheetModelFailure } from "../../../features/sheet-metal/sheet-model.js";
import { Tab } from "../../../features/sheet-metal/tab.js";
import { Sketch } from "../../../features/2d/sketch.js";
import { PlaneObject } from "../../../features/plane.js";
import { Plane } from "../../../math/plane.js";
import { testRect } from "../../helpers/profiles.js";
import { expectOptionsCarried } from "../../helpers/option-contract.js";

const asTab = (value: unknown) => value as Tab;
const object = (value: unknown) => value as SceneObject;
const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0;

function solidsOf(scene: Scene): Solid[] {
  return scene.getAllSceneObjects()
    .filter(o => !o.isContainer())
    .flatMap(o => o.getShapes())
    .filter(shape => shape.isSolid()) as Solid[];
}

function errorsOf(scene: Scene): string[] {
  return scene.getAllSceneObjects().flatMap(o => o.getError() ? [`${o.getType()}: ${o.getError()}`] : []);
}

const volumeOf = (solid: Solid) => round(ShapeProps.getProperties(solid.getShape()).volumeMm3);

/** `[min, max]` of the solid along each axis. */
function boxOf(solid: Solid) {
  const box = ShapeOps.getBoundingBox(solid.getShape());
  return {
    x: [round(box.minX), round(box.maxX)],
    y: [round(box.minY), round(box.maxY)],
    z: [round(box.minZ), round(box.maxZ)],
  };
}

const normalOf = (face: Face) => face.calculateNormal().toArray().map(value => Math.round(value) + 0);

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

/** A 100 × 60 base tab on the XY plane, following the rules stated before it. */
function basePlate() {
  const s = sketch("xy", () => { testRect(100, 60); });
  return tab(s);
}

describe("tab", () => {
  setupOC();

  describe("a base tab", () => {
    it("fills a 100 × 60 rectangle with the rules' thickness along the sketch normal", () => {
      sheetMetal(2);
      const base = basePlate();
      const scene = render();
      const [solid] = solidsOf(scene);
      expect(errorsOf(scene)).toEqual([]);
      expect(solidsOf(scene)).toHaveLength(1);
      expect(boxOf(solid)).toEqual({ x: [0, 100], y: [0, 60], z: [0, 2] });
      expect(volumeOf(solid)).toBe(12000);
      expect(object(base).getType()).toBe("tab");
    });

    it("records one wall whose side A is on the sketch plane, as thick as the rules", () => {
      sheetMetal(2);
      const base = basePlate();
      const scene = render();
      const model = modelOf(scene);
      expect(model.thickness).toBe(2);
      expect(model.walls).toHaveLength(1);
      expect(model.bends).toHaveLength(0);
      expect(model.foreign).toEqual([]);
      expect(model.walls[0].feature).toBe(base);
      // Side A is the face lying on the sketch plane: it looks down, away from the material above it.
      expect(model.walls[0].facesA.map(normalOf)).toEqual([[0, 0, -1]]);
      expect(model.walls[0].facesA[0].getPlane().origin.z).toBeCloseTo(0, 9);
      expect(model.walls[0].facesB.map(normalOf)).toEqual([[0, 0, 1]]);
      expect(model.rim).toHaveLength(4);
    });

    it("answers its faces and edges through the accessors", () => {
      sheetMetal(2);
      const base = basePlate();
      const picks = [base.startFaces(), base.endFaces(), base.sideFaces(), base.bendFaces(), base.endEdges(), base.sideEdges()];
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const [start, end, side, bends, endEdges, sideEdges] = picks.map(pick => {
        const selection = object(pick);
        selection.build({ getSceneObjects: () => scene.getAllSceneObjects() } as never);
        return selection.getShapes();
      });
      expect(start.map(face => normalOf(face as Face))).toEqual([[0, 0, -1]]);
      expect(end.map(face => normalOf(face as Face))).toEqual([[0, 0, 1]]);
      expect(side).toHaveLength(4);
      expect(bends).toHaveLength(0);
      expect(endEdges).toHaveLength(4);
      expect(sideEdges).toHaveLength(4);
      expect(object(base).bucketDefs('face').map(def => def.accessor)).toContain('bendFaces');
    });

    it(".flip() puts the thickness on the other side, side A still on the sketch plane", () => {
      sheetMetal(2);
      basePlate().flip();
      const scene = render();
      const model = modelOf(scene);
      expect(boxOf(model.solid).z).toEqual([-2, 0]);
      expect(model.walls[0].facesA.map(normalOf)).toEqual([[0, 0, 1]]);
      expect(model.walls[0].facesA[0].getPlane().origin.z).toBeCloseTo(0, 9);
    });

    it(".symmetric() puts half the thickness on each side", () => {
      sheetMetal(3);
      basePlate().symmetric();
      const scene = render();
      const model = modelOf(scene);
      expect(boxOf(model.solid).z).toEqual([-1.5, 1.5]);
      expect(volumeOf(model.solid)).toBe(100 * 60 * 3);
      expect(model.walls).toHaveLength(1);
      expect(model.walls[0].facesA.map(normalOf)).toEqual([[0, 0, -1]]);
    });

    it("takes the last sketch when none is given", () => {
      sheetMetal(2);
      sketch("xy", () => { testRect(40, 30); });
      tab();
      const scene = render();
      expect(volumeOf(solidsOf(scene)[0])).toBe(40 * 30 * 2);
    });

    it("a profile with a hole is one solid, the hole's wall among its side faces", () => {
      sheetMetal(2);
      const s = sketch("xy", () => {
        testRect(100, 60);
        circle([50, 30], 20);
      });
      const base = tab(s);
      const scene = render();
      const model = modelOf(scene);
      expect(volumeOf(model.solid)).toBeCloseTo((100 * 60 - Math.PI * 100) * 2, 3);
      expect(object(base).getState('side-faces')).toHaveLength(5);
      expect(model.walls).toHaveLength(1);
      expect(model.rim).toHaveLength(5);
    });

    it("two regions apart are two walls of one statement", () => {
      sheetMetal(2);
      const s = sketch("xy", () => {
        testRect(40, 30);
        testRect(40, 30, { at: [100, 0] });
      });
      const base = tab(s);
      const scene = render();
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(2);
      for (const solid of solids) {
        const model = modelOf(scene, solid);
        expect(model.walls).toHaveLength(1);
        expect(model.walls[0].feature).toBe(base);
      }
    });

    it("follows the rules handed to .rules() instead of the nearest", () => {
      const thick = sheetMetal(5);
      sheetMetal(2);
      const s = sketch("xy", () => { testRect(10, 10); });
      tab(s).rules(thick);
      const scene = render();
      expect(boxOf(solidsOf(scene)[0]).z).toEqual([0, 5]);
      expect(modelOf(scene).thickness).toBe(5);
    });

    it("builds in a part, where the scene summary's sheet model finds it", () => {
      part("Bracket", () => {
        sheetMetal(2);
        basePlate();
      });
      const scene = render();
      const model = modelOf(scene);
      expect(model.walls).toHaveLength(1);
    });
  });

  describe("on an existing wall", () => {
    it("an ear over the edge of a wall's top face merges into the wall, inside its thickness", () => {
      sheetMetal(2);
      const base = basePlate();
      const ear = sketch(base.endFaces(), () => { testRect(20, 20, { at: [90, 20] }); });
      const t = tab(ear);
      const scene = render();
      const model = modelOf(scene);
      expect(boxOf(model.solid)).toEqual({ x: [0, 110], y: [0, 60], z: [0, 2] });
      expect(volumeOf(model.solid)).toBe((100 * 60 + 10 * 20) * 2);
      expect(model.walls).toHaveLength(1);
      expect(model.walls[0].feature).toBe(base);
      expect(model.walls[0].facesA).toHaveLength(1);
      expect(model.walls[0].facesB).toHaveLength(1);
      expect(model.walls[0].facesA.map(normalOf)).toEqual([[0, 0, -1]]);
      expect(model.foreign).toEqual([]);
      expect(object(t).getWarnings()).toEqual([]);
      expect(object(t).serialize()).toMatchObject({ onWall: true });
    });

    it("an ear drawn on the wall's bottom face runs up into the wall", () => {
      sheetMetal(2);
      const base = basePlate();
      // Wider than the wall whichever way the face's own axes run.
      const ear = sketch(base.startFaces(), () => { testRect(240, 200, { at: [-120, -100] }); });
      tab(ear);
      const scene = render();
      const model = modelOf(scene);
      expect(boxOf(model.solid)).toEqual({ x: [-120, 120], y: [-100, 100], z: [0, 2] });
      expect(model.walls).toHaveLength(1);
      expect(model.walls[0].facesA.map(normalOf)).toEqual([[0, 0, -1]]);
    });

    it("an ear that leaves the wall entirely is its own wall on the same sides", () => {
      sheetMetal(2);
      const base = basePlate();
      const ear = sketch(base.endFaces(), () => { testRect(20, 20, { at: [200, 20] }); });
      const t = tab(ear);
      const scene = render();
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(2);
      const apart = modelOf(scene, solids.find(solid => boxOf(solid).x[0] > 100)!);
      expect(boxOf(apart.solid).z).toEqual([0, 2]);
      expect(apart.walls[0].feature).toBe(t);
      // The sketch was drawn on side B (the top), so the tab's face there is side B.
      expect(apart.walls[0].facesB.map(normalOf)).toEqual([[0, 0, 1]]);
      expect(apart.walls[0].facesA.map(normalOf)).toEqual([[0, 0, -1]]);
    });

    it("a tab drawn fully inside a wall changes nothing: the wall stays the earlier tab's", () => {
      sheetMetal(2);
      const base = basePlate();
      const inside = sketch(base.endFaces(), () => { testRect(20, 20, { at: [40, 20] }); });
      tab(inside);
      const scene = render();
      const model = modelOf(scene);
      expect(volumeOf(model.solid)).toBe(12000);
      expect(model.walls).toHaveLength(1);
      expect(model.walls[0].feature).toBe(base);
      expect(model.walls[0].facesA).toHaveLength(1);
      expect(model.walls[0].facesB).toHaveLength(1);
      expect(model.rim).toHaveLength(4);
      expect(model.foreign).toEqual([]);
    });

    it("a tab that only partly overlaps a wall, drawn on the plane the wall was, merges into it", () => {
      sheetMetal(2);
      const base = basePlate();
      const over = sketch("xy", () => { testRect(30, 80, { at: [80, -10] }); });
      tab(over);
      const scene = render();
      const model = modelOf(scene);
      expect(boxOf(model.solid)).toEqual({ x: [0, 110], y: [-10, 70], z: [0, 2] });
      expect(model.walls).toHaveLength(1);
      expect(model.walls[0].feature).toBe(base);
      expect(model.walls[0].facesA).toHaveLength(1);
      expect(model.walls[0].facesB).toHaveLength(1);
      expect(model.walls[0].facesA.map(normalOf)).toEqual([[0, 0, -1]]);
      expect(model.rim).toHaveLength(8);
    });

    it("bridges two walls lying in the same plane into one solid with one wall", () => {
      sheetMetal(2);
      const s = sketch("xy", () => {
        testRect(40, 30);
        testRect(40, 30, { at: [60, 0] });
      });
      const base = tab(s);
      const bridge = sketch(base.endFaces(0), () => { testRect(40, 10, { at: [30, 10] }); });
      tab(bridge);
      const scene = render();
      const model = modelOf(scene);
      expect(boxOf(model.solid)).toEqual({ x: [0, 100], y: [0, 30], z: [0, 2] });
      expect(volumeOf(model.solid)).toBe((40 * 30 * 2 + 20 * 10) * 2);
      expect(model.walls).toHaveLength(1);
      expect(model.walls[0].facesA).toHaveLength(1);
    });

    it(".new() keeps the ear apart, still inside the wall's thickness", () => {
      sheetMetal(2);
      const base = basePlate();
      const ear = sketch(base.endFaces(), () => { testRect(20, 20, { at: [90, 20] }); });
      tab(ear).new();
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(2);
      expect(solids.map(solid => boxOf(solid).z)).toEqual([[0, 2], [0, 2]]);
    });

    it.each([
      ["flip", (t: Tab) => t.flip()],
      ["symmetric", (t: Tab) => t.symmetric()],
    ] as const)(".%s() has no effect there, and says so", (name, set) => {
      sheetMetal(2);
      const base = basePlate();
      const ear = sketch(base.endFaces(), () => { testRect(20, 20, { at: [90, 20] }); });
      const t = asTab(tab(ear));
      set(t);
      const scene = render();
      expect(boxOf(modelOf(scene).solid).z).toEqual([0, 2]);
      expect(t.getWarnings()).toEqual([
        `.${name}() has no effect: the sketch lies on a wall, and the tab is added inside that wall's thickness.`,
      ]);
    });

    it("a sketch on a plane made from the wall's face is on the wall too", () => {
      sheetMetal(2);
      const base = basePlate();
      const top = plane(base.endFaces());
      const ear = sketch(top, () => { testRect(20, 20, { at: [90, 20] }); });
      tab(ear);
      const scene = render();
      expect(boxOf(modelOf(scene).solid)).toEqual({ x: [0, 110], y: [0, 60], z: [0, 2] });
    });

    it("a sketch on a plane offset from the wall is not on it: the tab is a wall of its own", () => {
      sheetMetal(2);
      const base = basePlate();
      const above = plane(base.endFaces(), 10);
      const s = sketch(above, () => { testRect(20, 20); });
      tab(s);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(solidsOf(scene).map(solid => boxOf(solid).z)).toEqual([[0, 2], [12, 14]]);
    });
  });

  describe("refusals", () => {
    const errorOf = (value: unknown) => object(value).getError();

    it("needs rules", () => {
      const s = sketch("xy", () => { testRect(10, 10); });
      const t = tab(s);
      render();
      expect(errorOf(t)).toBe("tab() needs sheet metal rules.\nHint: Add `sheetMetal(2)` (the sheet thickness) before it.");
    });

    it("refuses an open profile, pointing to contourFlange", () => {
      sheetMetal(2);
      const s = sketch("xy", () => {
        line([0, 0], [50, 0]);
        line([50, 0], [50, 30]);
      });
      const t = tab(s);
      render();
      expect(errorOf(t)).toBe("tab() needs a closed profile.\nHint: Close the sketch, or use contourFlange() for an open profile.");
    });

    it("refuses a sketch on a body that was not made with sheet metal tools", () => {
      sheetMetal(2);
      const s = sketch("xy", () => { testRect(100, 60); });
      const block = extrude(2, s);
      const ear = sketch(block.endFaces(), () => { testRect(20, 20, { at: [90, 20] }); });
      const t = tab(ear);
      const scene = render();
      expect(errorOf(t)).toBe("This body was not made with sheet metal tools.\nHint: Start it with tab() or contourFlange().");
      expect(solidsOf(scene)).toHaveLength(1);
      expect(volumeOf(solidsOf(scene)[0])).toBe(12000);
    });

    it("refuses a wall built with other rules", () => {
      sheetMetal(3);
      const base = basePlate();
      const thin = sheetMetal(2);
      const ear = sketch(base.endFaces(), () => { testRect(20, 20, { at: [90, 20] }); });
      const t = tab(ear);
      render();
      expect(errorOf(t)).toBe("This wall was built 3 mm thick; these rules say 2 mm.\nHint: Pass the wall's rules with .rules().");
      expect(thin).toBeInstanceOf(SheetMetalRules);
    });

    it("builds on that wall once handed the wall's rules", () => {
      const thick = sheetMetal(3);
      const base = basePlate();
      sheetMetal(2);
      const ear = sketch(base.endFaces(), () => { testRect(20, 20, { at: [90, 20] }); });
      tab(ear).rules(thick);
      const scene = render();
      expect(boxOf(modelOf(scene).solid)).toEqual({ x: [0, 110], y: [0, 60], z: [0, 3] });
    });

    it("refuses a sketch on the thickness of the sheet", () => {
      sheetMetal(2);
      const base = basePlate();
      const edge = sketch(base.sideFaces(0), () => { testRect(1, 1); });
      const t = tab(edge);
      render();
      expect(errorOf(t)).toBe("A tab must be drawn on a flat wall.\nHint: This face is on the thickness of the sheet, not on a wall.");
    });

    it.each([
      ["remove", (t: Tab) => t.remove(), "tab() adds material; it has no .remove().\nHint: Cut a sheet metal part with extrude(…).remove() or cut(…)."],
      ["thin", (t: Tab) => t.thin(1), "tab: .thin() does not apply to sheet metal.\nHint: Take .thin() out: the sheet has one thickness, the rules', and square edges."],
      ["draft", (t: Tab) => t.draft(5), "tab: .draft() does not apply to sheet metal.\nHint: Take .draft() out: the sheet has one thickness, the rules', and square edges."],
      ["surface", (t: Tab) => t.surface(), "tab: .surface() is not supported."],
    ] as const)("refuses .%s()", (_name, set, message) => {
      sheetMetal(2);
      const t = asTab(basePlate());
      set(t);
      const scene = render();
      expect(errorOf(t)).toBe(message);
      expect(solidsOf(scene)).toHaveLength(0);
    });

    it("refuses anything but a sketch, and being written in one", () => {
      sheetMetal(2);
      expect(() => (tab as unknown as (value: unknown) => unknown)(5)).toThrow("tab() takes a sketch, e.g. tab(s); got 5.");
      const s = sketch("xy", () => { testRect(10, 10); });
      expect(() => (tab as unknown as (...values: unknown[]) => unknown)(s, s)).toThrow("tab() takes a sketch");
      sketch("xy", () => {
        expect(() => tab()).toThrow("tab() is written outside a sketch");
      });
    });
  });

  describe("repeats", () => {
    it("repeat('linear') of a base tab gives each copy its own recorded wall", () => {
      sheetMetal(2);
      const s = sketch("xy", () => { testRect(40, 30); });
      const base = tab(s).new();
      repeat("linear", "x", { count: 3, offset: 100 }, base);
      const scene = render();
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(3);
      const models = solids.map(solid => modelOf(scene, solid));
      for (const model of models) {
        expect(model.thickness).toBe(2);
        expect(model.walls).toHaveLength(1);
        expect(model.walls[0].facesA.map(normalOf)).toEqual([[0, 0, -1]]);
        expect(boxOf(model.solid).z).toEqual([0, 2]);
      }
      expect(new Set(models.map(model => model.walls[0].feature)).size).toBe(3);
      expect(models.map(model => boxOf(model.solid).x[0]).sort((a, b) => a - b)).toEqual([0, 100, 200]);
    });

    it("repeat('mirror') of a base tab gives a recorded copy, side A on its own sketch plane", () => {
      sheetMetal(2);
      const s = sketch("xy", () => { testRect(40, 30, { at: [10, 0] }); });
      const base = tab(s).new();
      repeat("mirror", "yz", base);
      const scene = render();
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(2);
      const copy = modelOf(scene, solids.find(solid => boxOf(solid).x[1] <= 0)!);
      expect(boxOf(copy.solid)).toEqual({ x: [-50, -10], y: [0, 30], z: [0, 2] });
      expect(copy.walls).toHaveLength(1);
      expect(copy.walls[0].feature).not.toBe(base);
      expect(copy.walls[0].facesA.map(normalOf)).toEqual([[0, 0, -1]]);
    });

    it("a mirror through a plane beside the sheet turns the copy over with its side A", () => {
      sheetMetal(2);
      const s = sketch("xy", () => { testRect(40, 30); });
      const base = tab(s).new();
      repeat("mirror", plane("xy", -5), base);
      const scene = render();
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(2);
      const copy = modelOf(scene, solids.find(solid => boxOf(solid).z[1] < 0)!);
      expect(boxOf(copy.solid).z).toEqual([-12, -10]);
      expect(copy.walls[0].facesA.map(normalOf)).toEqual([[0, 0, 1]]);
    });

    it("repeat('linear') of an ear gives ears along the wall, all one wall", () => {
      sheetMetal(2);
      const base = basePlate();
      const ear = sketch(base.endFaces(), () => { testRect(20, 10, { at: [90, 5] }); });
      const t = tab(ear);
      repeat("linear", "y", { count: 3, offset: 20 }, t);
      const scene = render();
      const model = modelOf(scene);
      expect(boxOf(model.solid)).toEqual({ x: [0, 110], y: [0, 60], z: [0, 2] });
      expect(volumeOf(model.solid)).toBe((100 * 60 + 3 * 10 * 10) * 2);
      expect(model.walls).toHaveLength(1);
      expect(model.walls[0].feature).toBe(base);
      expect(model.walls[0].facesA).toHaveLength(1);
    });

    it("repeat('mirror') of an ear puts one on the other end of the wall", () => {
      sheetMetal(2);
      const base = basePlate();
      const ear = sketch(base.endFaces(), () => { testRect(20, 20, { at: [90, 20] }); });
      const t = tab(ear);
      repeat("mirror", plane("yz", 50), t);
      const scene = render();
      const model = modelOf(scene);
      expect(boxOf(model.solid)).toEqual({ x: [-10, 110], y: [0, 60], z: [0, 2] });
      expect(model.walls).toHaveLength(1);
      expect(model.walls[0].feature).toBe(base);
    });
  });

  describe("the rules", () => {
    it("a tab and the ear on it rebuild when the rules' thickness changes", () => {
      const build = (thickness: number) => {
        sheetMetal(thickness);
        const base = basePlate();
        const ear = sketch(base.endFaces(), () => { testRect(20, 20, { at: [90, 20] }); });
        return { base, ear: tab(ear) };
      };
      build(2);
      expect(boxOf(modelOf(render()).solid).z).toEqual([0, 2]);

      // The same file read again with the rules edited: the build cache is the previous scene's.
      getSceneManager().startScene();
      const edited = build(3);
      const scene = render();
      expect(scene.isCached(object(edited.base))).toBe(false);
      expect(scene.isCached(object(edited.ear))).toBe(false);
      const model = modelOf(scene);
      expect(boxOf(model.solid)).toEqual({ x: [0, 110], y: [0, 60], z: [0, 3] });
      expect(model.thickness).toBe(3);
      expect(model.walls).toHaveLength(1);
    });

    it("compares equal to itself read again while the rules stand, and not once they change", () => {
      const build = (thickness: number) => {
        sheetMetal(thickness);
        return object(basePlate());
      };
      const first = build(2);
      render();
      getSceneManager().startScene();
      const same = build(2);
      render();
      expect(same.compareTo(first)).toBe(true);
      getSceneManager().startScene();
      const edited = build(3);
      render();
      expect(edited.compareTo(first)).toBe(false);
    });
  });

  describe("the preview", () => {
    const FILE = "/ws/model.fluid.js";
    const located = <T,>(value: T, line: number) => locatedIn(FILE, value, line);
    const ghost = (scene: Scene, line: number, options: Partial<TabGhostRequest> = {}) => buildFeatureGhost(scene, {
      feature: "tab", op: "add", flip: false, symmetric: false, thickness: null, profile: { filePath: FILE, line }, ...options,
    }, DEFAULT_MESH_CONFIG);

    it("draws the plate the rules' thickness would give, to the side asked for", () => {
      sheetMetal(2);
      located(sketch("xy", () => { testRect(100, 60); }), 3);
      const scene = render();
      expect(ghost(scene, 3)).toMatchObject({ ok: true });
      expect(ghost(scene, 3)).not.toHaveProperty("derived");
      expect(ghostBox(ghost(scene, 3))).toEqual({ x: [0, 100], y: [0, 60], z: [0, 2] });
      expect(ghostBox(ghost(scene, 3, { flip: true })).z).toEqual([-2, 0]);
      expect(ghostBox(ghost(scene, 3, { symmetric: true })).z).toEqual([-1, 1]);
    });

    it("draws with the thickness the dialog asks for while the part states no rules, and refuses without one", () => {
      located(sketch("xy", () => { testRect(100, 60); }), 3);
      const scene = render();
      expect(ghostBox(ghost(scene, 3, { thickness: 1.5 })).z).toEqual([0, 1.5]);
      expect(ghost(scene, 3)).toEqual({ ok: false, reason: "tab() needs sheet metal rules.", surface: true });
    });

    it("draws an ear inside the wall its sketch lies on, whatever side is asked for", () => {
      sheetMetal(2);
      const base = basePlate();
      located(sketch(base.endFaces(), () => { testRect(20, 20, { at: [90, 20] }); }), 5);
      const scene = render();
      expect(ghostBox(ghost(scene, 5))).toEqual({ x: [90, 110], y: [20, 40], z: [0, 2] });
      // The dialog is told, so it offers no side.
      expect(ghost(scene, 5)).toMatchObject({ ok: true, derived: { onWall: true } });
      expect(ghostBox(ghost(scene, 5, { flip: true })).z).toEqual([0, 2]);
    });

    it("in the edit dialog, reads the wall from what the edited tab found when it built", () => {
      sheetMetal(2);
      const base = basePlate();
      const ear = located(sketch(base.endFaces(), () => { testRect(20, 20, { at: [90, 20] }); }), 5);
      located(tab(ear), 6);
      const scene = render();
      expect(ghostBox(ghost(scene, 5, { exclude: { filePath: FILE, line: 6 } })).z).toEqual([0, 2]);
    });

    it("refuses what the build refuses, in its words", () => {
      sheetMetal(2);
      located(sketch("xy", () => { line([0, 0], [50, 0]); }), 3);
      const s = sketch("xy", () => { testRect(100, 60); });
      const block = extrude(2, s);
      located(sketch(block.endFaces(), () => { testRect(20, 20); }), 7);
      const scene = render();
      expect(ghost(scene, 3)).toEqual({ ok: false, reason: "tab() needs a closed profile.", surface: true });
      expect(ghost(scene, 7)).toEqual({ ok: false, reason: "This body was not made with sheet metal tools.", surface: true });
      expect(ghost(scene, 99)).toEqual({ ok: false, reason: "That sketch is not in the rendered scene." });
    });
  });

  describe("with the tools that take a body as it is", () => {
    it("translate() is refused, and mirror().new() gives a second sheet metal body", () => {
      sheetMetal(2);
      const s = sketch("xy", () => { testRect(40, 30, { at: [10, 0] }); });
      const base = tab(s);
      const moved = translate([100, 0, 0], base);
      const image = mirror("yz", base).new();
      const scene = render();
      expect(object(moved).getError()).toContain("translate: a sheet metal part cannot be moved with translate().");
      expect(object(image).getError()).toBeNull();
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(2);
      for (const solid of solids) {
        const model = SheetModel.of(solid, scene);
        expect(SheetModel.isFailure(model)).toBe(false);
        expect((model as SheetModel).walls).toHaveLength(1);
        expect((model as SheetModel).thickness).toBe(2);
      }
    });
  });

  describe("the statement as a scene object", () => {
    const make = () => {
      const profile = new Sketch(new PlaneObject(Plane.XY()));
      return new Tab(RulesLookup.capture({ getLastStatement: () => null } as never), profile);
    };

    it("carries every chained option through copy, compare, dependencies and serialize", () => {
      expectOptionsCarried(make, {
        flip: t => t.flip(),
        symmetric: t => t.symmetric(),
        new: t => t.new(),
        region: t => t.region("a"),
        rules: t => t.rules(new SheetMetalRules(3)),
      });
    });

    it("is a known type with a variable hint", () => {
      expect(SceneTypes.ENGINE.has("tab")).toBe(true);
      expect(nameHintFor("tab")).toBe("tb");
    });
  });
});
