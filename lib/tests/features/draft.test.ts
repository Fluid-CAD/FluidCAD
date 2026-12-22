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
import { DraftOps } from "../../oc/draft-ops.js";
import { EdgeProps } from "../../oc/edge-props.js";
import { ShapeProps } from "../../oc/props.js";
import { face, edge } from "../../filters/index.js";
import { testRect } from "../helpers/profiles.js";
import { getSceneManager } from "../../scene-manager.js";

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

/** How far a wall `h` tall leans at its far end when drafted by `angle` degrees. */
const lean = (angle: number, h: number) => Math.tan(angle * Math.PI / 180) * h;

/** Every solid the scene renders, each once. */
function solidsOf(scene: Scene): Solid[] {
  const scope = new Set(scene.getAllSceneObjects());
  return [...new Set(scene.getAllSceneObjects()
    .filter(o => !o.isContainer())
    .flatMap(o => o.getShapes(undefined, 'solid', scope)))] as Solid[];
}

const volumeOf = (solid: Solid) => ShapeProps.getProperties(solid.getShape()).volumeMm3;

function errorsOf(scene: Scene): string[] {
  return scene.getAllSceneObjects().map(o => o.getError()).filter((e): e is string => e !== null);
}

/**
 * The radius of the rib's inner face where it crosses the plane `at` along
 * `axis` — read off the arc the drafted (conical) face ends on there.
 */
function innerRadiusAt(solid: Solid, axis: "y" | "z", at: number): number {
  const [cone] = getFacesByType(solid, "cone");
  expect(cone).toBeDefined();
  const [min, max] = axis === "z" ? ["minZ", "maxZ"] as const : ["minY", "maxY"] as const;
  const rims = cone.getEdges().filter(e => {
    const box = ShapeOps.getExactBoundingBox(e);
    return Math.abs(box[min] - at) < 1e-6 && Math.abs(box[max] - at) < 1e-6;
  });
  expect(rims).toHaveLength(1);
  const props = EdgeProps.getProperties(rims[0].getShape());
  expect(props.curveType).toBe("arc");
  return props.radius!;
}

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
    it("hinges at the rib's root by default, tilting outward and inward alike", () => {
      thinRib(2, 20, 5);
      const plain = solidsOf(render());
      expect(plain).toHaveLength(1);
      expect(volumeOf(plain[0])).toBeCloseTo(THIN_RIB_VOLUME, 3);

      for (const angle of [5, -5]) {
        getSceneManager().startScene();
        thinRib(2, 20, 5);
        innerFace();
        const d = draft(angle) as unknown as SceneObject;
        const scene = render();

        expect(errorsOf(scene)).toEqual([]);
        expect(countShapes(scene)).toBe(1);
        const [solid] = solidsOf(scene);
        expect(d.getShapes(undefined, 'solid')).toEqual([solid]);
        expect(getFacesByType(solid, "cone")).toHaveLength(1);
        // The rib's root stays where it was: the draft hinges at z = 5, not
        // at the plate's underside 5 mm below it.
        expect(innerRadiusAt(solid, "z", 5)).toBeCloseTo(15, 6);
        // A positive angle flares the face outward going up — the wall
        // thickens, so the inner radius shrinks — and a negative one inward.
        expect(innerRadiusAt(solid, "z", 25)).toBeCloseTo(15 - lean(angle, 20), 6);
        if (angle > 0) {
          expect(volumeOf(solid)).toBeGreaterThan(THIN_RIB_VOLUME + 1000);
        } else {
          expect(volumeOf(solid)).toBeLessThan(THIN_RIB_VOLUME - 1000);
        }
        // The plate is untouched.
        const bbox = ShapeOps.getExactBoundingBox(solid);
        expect(bbox.minZ).toBeCloseTo(0, 6);
        expect(bbox.maxZ).toBeCloseTo(25, 6);
      }
    });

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

  describe("draft about a named neutral plane", () => {
    it("hinges on a plane, pulling along its normal", () => {
      thinRib(2, 20, 5);
      const inner = innerFace();
      draft(-5, { neutral: plane("xy", 25) }, inner);
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(countShapes(scene)).toBe(1);
      const [solid] = solidsOf(scene);
      // The top edge stays; the same inward tilt now adds material at the root.
      expect(innerRadiusAt(solid, "z", 25)).toBeCloseTo(15, 6);
      expect(innerRadiusAt(solid, "z", 5)).toBeCloseTo(15 - lean(5, 20), 6);
      expect(volumeOf(solid)).toBeGreaterThan(THIN_RIB_VOLUME + 1000);
    });

    it("hinges on a planar face, pulling along its outward normal", () => {
      const rib = thinRib(2, 20, 5);
      const inner = innerFace();
      // The rib's top face: z = 25, looking up.
      draft(-5, { neutral: rib.endFaces() }, inner);
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(countShapes(scene)).toBe(1);
      const [solid] = solidsOf(scene);
      expect(innerRadiusAt(solid, "z", 25)).toBeCloseTo(15, 6);
      expect(innerRadiusAt(solid, "z", 5)).toBeCloseTo(15 - lean(5, 20), 6);
    });

    it("takes an origin plane by name, and the last selection with it", () => {
      sketch("xy", () => {
        testRect(100, 100);
      });
      extrude(80);
      select(face().onPlane("front"));
      // The origin plane is the block's bottom: the hinge the default finds too.
      draft(5, { neutral: "xy" });
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      const bbox = ShapeOps.getExactBoundingBox(solidsOf(scene)[0]);
      expect(bbox.minY).toBeCloseTo(-lean(5, 80), 6);
      expect(bbox.maxY).toBeCloseTo(100, 6);
    });

    it("keeps the top of a box when the neutral plane is its top", () => {
      sketch("xy", () => {
        testRect(100, 100);
      });
      const e = extrude(80) as Extrude;
      draft(5, { neutral: plane("xy", 80) }, e.sideFaces());
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      const [solid] = solidsOf(scene);
      // Flaring outward going up from a hinge at the top narrows the bottom.
      const bbox = ShapeOps.getExactBoundingBox(solid);
      expect(bbox.maxX - bbox.minX).toBeCloseTo(100, 6);
      expect(bbox.maxY - bbox.minY).toBeCloseTo(100, 6);
      expect(volumeOf(solid)).toBeLessThan(100 * 100 * 80 - 1000);
      const bottom = getFacesByType(solid, "plane")
        .map(f => ShapeOps.getExactBoundingBox(f))
        .find(box => Math.abs(box.maxZ) < 1e-6)!;
      expect(bottom.maxX - bottom.minX).toBeCloseTo(100 - 2 * lean(5, 80), 6);
    });

    it("pulls along a straight edge given as the pull direction", () => {
      sketch("xy", () => {
        testRect(100, 100);
      });
      const e = extrude(80) as Extrude;
      // An upright edge of the block: along Z, whichever way it runs.
      const d = draft(5, { neutral: "xy", pull: e.sideEdges(0) }, select(face().onPlane("front"))) as unknown as SceneObject;
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(countShapes(scene)).toBe(1);
      expect((d as unknown as { values: { pull: SceneObject } }).values.pull.getType()).toBe("axis");
      // The front wall leans by 5° about its foot, out or in with the edge's direction.
      const wedge = 100 * 80 * lean(5, 80) / 2;
      expect(Math.abs(volumeOf(solidsOf(scene)[0]) - 100 * 100 * 80)).toBeCloseTo(wedge, 3);
    });

    it("matches a draft about the same neutral plane, and misses one about another", () => {
      const build = (offset: number | null) => {
        getSceneManager().startScene();
        thinRib(2, 20, 5);
        const inner = innerFace();
        const d = (offset === null ? draft(-5, inner) : draft(-5, { neutral: plane("xy", offset) }, inner)) as unknown as SceneObject;
        render();
        return d;
      };
      const top = build(25);
      expect(top.compareTo(build(25))).toBe(true);
      expect(top.compareTo(build(5))).toBe(false);
      expect(top.compareTo(build(null))).toBe(false);
      // The plane is one of the references the draft depends on.
      expect(top.getDependencies().some(dep => dep.getType() === "plane")).toBe(true);
    });
  });

  describe("draft on a rib standing along Y", () => {
    // Sketched on "xz", the plate fills y ∈ [-5, 0] and the rib y ∈ [-25, -5].
    it("pulls along the axis of the drafted cylinder", () => {
      thinRib(5, 20, 5, "xz");
      innerFace();
      draft(3);
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(countShapes(scene)).toBe(1);
      const [solid] = solidsOf(scene);
      expect(getFacesByType(solid, "cone")).toHaveLength(1);
      // Pulled along +Y from the lowest reach of the face along it, y = -25:
      // that end stays, and the face flares outward toward +Y.
      expect(innerRadiusAt(solid, "y", -25)).toBeCloseTo(15, 6);
      expect(innerRadiusAt(solid, "y", -5)).toBeCloseTo(15 - lean(3, 20), 6);
      const bbox = ShapeOps.getExactBoundingBox(solid);
      expect(bbox.minY).toBeCloseTo(-25, 6);
      expect(bbox.maxY).toBeCloseTo(0, 6);
    });

    it("hinges at the rib's root when the neutral is the face it stands on", () => {
      thinRib(5, 20, 5, "xz");
      const inner = innerFace();
      // The plate's face the rib stands on: y = -5, looking along -Y.
      draft(3, { neutral: select(face().onPlane("xz", 5)) }, inner);
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      expect(countShapes(scene)).toBe(1);
      const [solid] = solidsOf(scene);
      expect(innerRadiusAt(solid, "y", -5)).toBeCloseTo(15, 6);
      expect(innerRadiusAt(solid, "y", -25)).toBeCloseTo(15 - lean(3, 20), 6);
    });

    it("pulls along a named axis in place of the neutral plane's normal", () => {
      thinRib(5, 20, 5, "xz");
      const inner = innerFace();
      // Hinged at the root still, but pulled along +Y: the face flares toward the plate.
      draft(3, { neutral: plane("xz", 5), pull: "y" }, inner);
      const scene = render();

      expect(errorsOf(scene)).toEqual([]);
      const [solid] = solidsOf(scene);
      expect(innerRadiusAt(solid, "y", -5)).toBeCloseTo(15, 6);
      expect(innerRadiusAt(solid, "y", -25)).toBeCloseTo(15 + lean(3, 20), 6);
    });

    it("refuses a pull direction the faces are not parallel to", () => {
      thinRib(5, 20, 5, "xz");
      const inner = innerFace();
      const d = draft(3, { pull: "x" }, inner) as unknown as SceneObject;
      const scene = render();

      expect(d.getError()).toContain("draft: the kernel could not build a draft of 3°");
      expect(countShapes(scene)).toBe(1);
      expect(getFacesByType(solidsOf(scene)[0], "cone")).toHaveLength(0);
    });
  });

  describe("the pull direction a draft infers", () => {
    /** The pull direction inferred for the faces of `solid` that `pick` keeps. */
    const pullOf = (solid: Solid, pick: (normal: { x: number; y: number; z: number }) => boolean) => {
      const faces = solid.getFaces().filter(f => pick(f.getPlane().normal));
      expect(faces.length).toBeGreaterThan(0);
      const pull = DraftOps.inferPull(faces.map(f => f.getShape()));
      return [pull.x, pull.y, pull.z].map(c => Math.round(c * 1e9) / 1e9 + 0);
    };

    const box = (on: "xy" | "xz") => {
      sketch(on, () => {
        testRect(40, 30);
      });
      extrude(20);
      return solidsOf(render())[0];
    };

    it("is +Z for one upright face, and +Y for one that lies flat", () => {
      const solid = box("xy");
      expect(pullOf(solid, n => Math.abs(n.y + 1) < 1e-9)).toEqual([0, 0, 1]);
      expect(pullOf(solid, n => Math.abs(n.x) > 0.5)).toEqual([0, 0, 1]);
      expect(pullOf(solid, n => Math.abs(n.z - 1) < 1e-9)).toEqual([0, 1, 0]);
    });

    it("is the direction two planar faces share, turned to its positive world axis", () => {
      // Extruded along -Y: the side faces share Y, and it comes out as +Y.
      const solid = box("xz");
      expect(pullOf(solid, n => Math.abs(n.y) < 1e-9)).toEqual([0, 1, 0]);
      expect(pullOf(solid, n => Math.abs(n.z) > 0.5 || n.x > 0.5)).toEqual([0, 1, 0]);
    });

    it("falls back to +Z for faces that share no direction", () => {
      const solid = box("xy");
      expect(pullOf(solid, () => true)).toEqual([0, 0, 1]);
    });
  });
});
