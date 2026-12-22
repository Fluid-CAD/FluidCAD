import { describe, it, expect } from "vitest";
import { setupOC, render } from "../setup.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import draft from "../../core/draft.js";
import select from "../../core/select.js";
import chamfer from "../../core/chamfer.js";
import plane from "../../core/plane.js";
import { arc, line } from "../../core/2d/index.js";
import { Solid } from "../../common/solid.js";
import { SceneObject } from "../../common/scene-object.js";
import { Scene } from "../../rendering/scene.js";
import { Extrude } from "../../features/extrude.js";
import { SelectSceneObject } from "../../features/select.js";
import { countShapes, getFacesByType } from "../utils.js";
import { ShapeOps } from "../../oc/shape-ops.js";
import { ShapeProps } from "../../oc/props.js";
import { face, edge } from "../../filters/index.js";
import { testRect } from "../helpers/profiles.js";

/**
 * A C-shaped rib standing on a plate: a 100 × 60 plate `plate` thick, and
 * on it a wall `t` thick and `h` tall whose inner face is half a cylinder
 * of radius 15 about the sketch point (50, 30), carried on by two flat
 * faces tangent to it. On "xy" the rib stands along +Z from z = `plate`;
 * on "xz" along −Y from y = −`plate`.
 */
function thinRib(t: number, h: number, plate: number, onPlane: "xy" | "xz" = "xy"): Extrude {
  const R = 15 + t;
  sketch(onPlane, () => { testRect(100, 60); });
  extrude(plate);
  sketch(plane(onPlane, plate), () => {
    arc([50, 30 + R], [50, 30 - R], [50, 30]);
    line([50, 30 - R], [70, 30 - R]);
    line([70, 30 - R], [70, 15]);
    line([70, 15], [50, 15]);
    arc([50, 15], [50, 45], [50, 30]).cw();
    line([50, 45], [70, 45]);
    line([70, 45], [70, 30 + R]);
    line([70, 30 + R], [50, 30 + R]);
  });
  return extrude(h) as Extrude;
}

/** The inner concave face of a {@link thinRib}; the kernel carries its draft across the two flat faces tangent to it. */
const innerFace = () => select(face().cylinderCurve(30)) as SelectSceneObject;

/** Every solid the scene renders, each once. */
function solidsOf(scene: Scene): Solid[] {
  const scope = new Set(scene.getAllSceneObjects());
  return [...new Set(scene.getAllSceneObjects()
    .filter(o => !o.isContainer())
    .flatMap(o => o.getShapes(undefined, 'solid', scope)))] as Solid[];
}

const volumeOf = (solid: Solid) => ShapeProps.getProperties(solid.getShape()).volumeMm3;

/** The volume of an undrafted `thinRib(2, 20, 5)`, plate and rib. */
const THIN_RIB_VOLUME = 100 * 60 * 5 + (Math.PI * (17 ** 2 - 15 ** 2) / 2 + 2 * 20 * 2) * 20;

describe("draft", () => {
  setupOC();

  describe("draft with implicit selection", () => {
    it("should apply draft to the last selected face", () => {
      sketch("xy", () => {
          testRect(100, 100);
        });
      extrude(80);

      select(face().onPlane("front"));
      draft(5);

      const scene = render();
      expect(countShapes(scene)).toBe(1);

      const solid = scene.getAllSceneObjects()
        .flatMap(o => o.getShapes())
        .find(s => s.getType() === "solid") as Solid;

      expect(solid).toBeDefined();
    });

    it("should change the bounding box when drafting a side face", () => {
      sketch("xy", () => {
          testRect(100, 100);
        });
      extrude(80);

      select(face().onPlane("front"));
      draft(5);

      const scene = render();

      const solid = scene.getAllSceneObjects()
        .flatMap(o => o.getShapes())
        .find(s => s.getType() === "solid") as Solid;

      const bbox = ShapeOps.getBoundingBox(solid);
      // 5 deg draft over 80mm height: tan(5°) * 80 ≈ 7mm extension
      expect(bbox.maxY - bbox.minY).toBeGreaterThan(103);
    });

    it("should change volume compared to original box", () => {
      sketch("xy", () => {
          testRect(100, 100);
        });
      extrude(80);

      select(face().onPlane("front"));
      draft(5);

      const scene = render();

      const solid = scene.getAllSceneObjects()
        .flatMap(o => o.getShapes())
        .find(s => s.getType() === "solid") as Solid;

      const props = ShapeProps.getProperties(solid.getShape());
      const originalVolume = 100 * 100 * 80;
      expect(Math.abs(props.volumeMm3 - originalVolume)).toBeGreaterThan(1000);
    });
  });

  describe("draft with explicit selection", () => {
    it("should apply draft using e.sideFaces()", () => {
      sketch("xy", () => {
          testRect(100, 100);
        });
      const e = extrude(80) as Extrude;

      draft(5, e.sideFaces());

      const scene = render();
      expect(countShapes(scene)).toBe(1);

      const solid = scene.getAllSceneObjects()
        .flatMap(o => o.getShapes())
        .find(s => s.getType() === "solid") as Solid;

      expect(solid).toBeDefined();
    });

    it("should apply draft using explicit select()", () => {
      sketch("xy", () => {
          testRect(100, 100);
        });
      extrude(80);

      const sel = select(face().onPlane("front"));
      draft(5, sel);

      const scene = render();
      expect(countShapes(scene)).toBe(1);
    });
  });

  describe("draft angle effect", () => {
    it("should produce larger extension with 10 degrees than 3 degrees", () => {
      sketch("xy", () => {
          testRect(100, 100);
        });
      extrude(80);

      select(face().onPlane("front"));
      draft(10);

      const scene = render();

      const solid = scene.getAllSceneObjects()
        .flatMap(o => o.getShapes())
        .find(s => s.getType() === "solid") as Solid;

      const bbox = ShapeOps.getBoundingBox(solid);
      // tan(10°) * 80 ≈ 14.1mm
      expect(bbox.maxY - bbox.minY).toBeGreaterThan(110);
    });

    it("should produce smaller extension with 3 degrees", () => {
      sketch("xy", () => {
          testRect(100, 100);
        });
      extrude(80);

      select(face().onPlane("front"));
      draft(3);

      const scene = render();

      const solid = scene.getAllSceneObjects()
        .flatMap(o => o.getShapes())
        .find(s => s.getType() === "solid") as Solid;

      const bbox = ShapeOps.getBoundingBox(solid);
      // tan(3°) * 80 ≈ 4.2mm
      expect(bbox.maxY - bbox.minY).toBeGreaterThan(103);
      expect(bbox.maxY - bbox.minY).toBeLessThan(110);
    });
  });

  describe("draft removes selection shapes", () => {
    it("should remove the face selection after drafting", () => {
      sketch("xy", () => {
          testRect(100, 100);
        });
      extrude(80);

      const sel = select(face().onPlane("front")) as SelectSceneObject;
      draft(5, sel);

      render();

      expect(sel.getShapes()).toHaveLength(0);
    });
  });

  describe("draft on multiple faces", () => {
    it("should draft all four side faces via sideFaces()", () => {
      sketch("xy", () => {
          testRect(100, 100);
        });
      const e = extrude(80) as Extrude;

      draft(5, e.sideFaces());

      const scene = render();

      const solid = scene.getAllSceneObjects()
        .flatMap(o => o.getShapes())
        .find(s => s.getType() === "solid") as Solid;

      const bbox = ShapeOps.getBoundingBox(solid);
      // All four sides drafted — bounding box should extend in both X and Y
      expect(bbox.maxX - bbox.minX).toBeGreaterThan(103);
      expect(bbox.maxY - bbox.minY).toBeGreaterThan(103);
    });
  });

  describe("draft on a rib standing on a plate", () => {
    it("reports a draft the kernel refuses, and leaves the solid with its owner", () => {
      const rib = thinRib(2, 20, 5) as unknown as SceneObject;
      innerFace();
      // tan(8°) × 20 = 2.81: the inner face would pass through the outer one, 2 mm away.
      const d = draft(-8) as unknown as SceneObject;
      const scene = render();

      expect(d.getError()).toBe(
        "draft: the kernel could not build a draft of -8° on the 1 selected face(s). "
        + "The angle may be too large for the wall — tilted that far, a face would pass through the one opposite it — "
        + "or the faces are not parallel to the pull direction. "
        + "The solid was left undrafted.");
      expect(rib.getError()).toBeNull();

      // One solid in the scene, not the same one twice.
      expect(countShapes(scene)).toBe(1);
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(1);
      expect(d.getShapes(undefined, 'solid')).toEqual([]);
      expect(rib.getShapes(undefined, 'solid')).toEqual(solids);
      expect(volumeOf(solids[0])).toBeCloseTo(THIN_RIB_VOLUME, 3);
      expect(getFacesByType(solids[0], "cone")).toHaveLength(0);
    });

    it("leaves one solid for a chamfer that follows a refused draft", () => {
      thinRib(2, 20, 5);
      innerFace();
      const d = draft(-8) as unknown as SceneObject;
      // The plate's four bottom edges.
      const c = chamfer(1, select(edge().onPlane("xy"))) as unknown as SceneObject;
      const scene = render();

      expect(d.getError()).toContain("The solid was left undrafted.");
      expect(c.getError()).toBeNull();
      expect(countShapes(scene)).toBe(1);
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(1);
      expect(c.getShapes(undefined, 'solid')).toEqual(solids);
      // 13 planar faces before, and one chamfer face per bottom edge.
      expect(getFacesByType(solids[0], "plane")).toHaveLength(17);
      expect(volumeOf(solids[0])).toBeLessThan(THIN_RIB_VOLUME - 100);
      expect(volumeOf(solids[0])).toBeGreaterThan(THIN_RIB_VOLUME - 200);
    });
  });
});
