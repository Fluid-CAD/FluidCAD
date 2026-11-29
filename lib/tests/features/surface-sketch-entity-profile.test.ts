import { describe, it, expect } from "vitest";
import { setupOC, render, expectDisplayConsumed } from "../setup.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import revolve from "../../core/revolve.js";
import { arc, circle, line } from "../../core/2d/index.js";
import { DEFAULT_MESH_CONFIG } from "../../oc/mesh.js";
import { ShapeOps } from "../../oc/shape-ops.js";
import { SceneObject } from "../../common/scene-object.js";
import { Shape } from "../../common/shape.js";
import { Sheet } from "../../common/sheet.js";
import { Sketch } from "../../features/2d/sketch.js";
import {
  buildFeatureGhost,
  type ExtrudeGhostRequest,
  type FeatureGhostResult,
  type RevolveGhostRequest,
} from "../../rendering/feature-ghost.js";
import type { Scene } from "../../rendering/scene.js";
import { resolveFeatureSources } from "../../selection/feature-sources.js";

// Single entities of a sketch as the profile of a surface: `extrude(d,
// s.geometries.a, s.geometries.c).surface()` sweeps the entities named and
// leaves the rest of the sketch out. A dialog picks them one by one; its
// preview names each by the line of its own statement, and its edit reads
// each back the same way.

const FILE = "/tmp/surface-sketch-entity-profile-test.fluid.js";

/** Any chain of calls on a feature, as a `.fluid.js` file writes them. */
type Chain = any;

const asObject = (value: unknown) => value as SceneObject;
const round = (value: number) => +value.toFixed(6) + 0;
const sheetsOf = (feature: unknown) => asObject(feature).getShapes().filter((shape): shape is Sheet => shape instanceof Sheet);
const facesOf = (feature: unknown) => sheetsOf(feature).map(sheet => sheet.getFaces().length);
const errorOf = (feature: unknown) => asObject(feature).getError();

/** The box around shapes, as [min, max] per axis. */
function boxOf(shapes: Shape[]): { x: number[]; y: number[]; z: number[] } {
  const boxes = shapes.map(shape => ShapeOps.getExactBoundingBoxRaw(shape.getShape()));
  const span = (min: (b: typeof boxes[0]) => number, max: (b: typeof boxes[0]) => number) =>
    [round(Math.min(...boxes.map(min))), round(Math.max(...boxes.map(max)))];
  return { x: span(b => b.minX, b => b.maxX), y: span(b => b.minY, b => b.maxY), z: span(b => b.minZ, b => b.maxZ) };
}

function located<T>(value: T, at: number): T {
  asObject(value).setSourceLocation({ filePath: FILE, line: at, column: 0 });
  return value;
}

/**
 * A sketch on `on` with an L of two lines, a line apart, a circle and a
 * construction line, each statement on a line of its own from `at + 1`.
 */
function drawn(at: number, on: "xy" | "xz" = "xy") {
  return located(sketch(on, () => {
    const a = located(line([10, 0], [20, 0]), at + 1);
    const b = located(line([20, 0], [20, 10]), at + 2);
    const apart = located(line([40, 0], [50, 0]), at + 3);
    const round = located(circle([80, 0], 5), at + 4);
    const guide = located(line([0, 30], [50, 30]).guide(), at + 5);
    return { a, b, apart, round, guide };
  }), at) as unknown as Sketch & { geometries: Record<string, Chain> };
}

/** The box around a preview's meshes, as [min, max] per axis. */
function ghostBox(result: FeatureGhostResult): { x: number[]; y: number[]; z: number[] } {
  if (!result.ok) {
    throw new Error(`the preview was refused: ${(result as { reason: string }).reason}`);
  }
  const vertices = result.solids.flatMap(solid => solid.meshes.flatMap(mesh => mesh.vertices));
  const axis = (offset: number) => {
    const values = vertices.filter((_, i) => i % 3 === offset);
    return [round(Math.min(...values)), round(Math.max(...values))];
  };
  return { x: axis(0), y: axis(1), z: axis(2) };
}

const EXTRUDE_REQUEST: ExtrudeGhostRequest = {
  feature: "extrude", op: "new", distance: 20, distance2: null, symmetric: false, draft: null, endOffset: null,
  drill: true, thin: null, surface: true, profile: { filePath: FILE, line: 2 },
};

const REVOLVE_REQUEST: RevolveGhostRequest = {
  feature: "revolve", op: "new", angle: 90, symmetric: false, thin: null, surface: true,
  profile: { filePath: FILE, line: 2 }, axis: { kind: "standard", axis: "y" },
};

describe("single entities of a sketch as the profile of a surface", () => {
  setupOC();

  describe("the build", () => {
    it("sweeps the entities named and leaves the rest of the sketch out, chained where they meet", () => {
      const s = drawn(2);
      const corner = extrude(20, s.geometries.a, s.geometries.b).surface();
      const two = extrude(20, s.geometries.a, s.geometries.apart, s.geometries.round).surface();
      render();

      expect([corner, two].map(errorOf)).toEqual([null, null]);
      expect(facesOf(corner)).toEqual([2]);
      expect(boxOf(sheetsOf(corner))).toEqual({ x: [10, 20], y: [0, 10], z: [0, 20] });
      expect(facesOf(two)).toEqual([1, 1, 1]);
      expect(boxOf(sheetsOf(two)).x).toEqual([10, 82.5]);
    });

    it("goes the way the sketch faces, a single straight line included", () => {
      const s = drawn(2, "xz");
      const e = extrude(20, s.geometries.apart).surface();
      render();

      expect(errorOf(e)).toBeNull();
      const box = boxOf(sheetsOf(e));
      expect(box.x).toEqual([40, 50]);
      expect(Math.abs(box.y[1] - box.y[0])).toBe(20);
    });

    it("takes an entity off the screen and leaves it, and the sketch's other entities, to a later statement", () => {
      const s = drawn(2);
      const first = extrude(20, s.geometries.a).surface();
      const second = extrude(10, s.geometries.b, s.geometries.a).surface();
      const whole = extrude(5, s).surface();
      const scene = render();

      expectDisplayConsumed(scene, asObject(s.geometries.a));
      expectDisplayConsumed(scene, asObject(s.geometries.b));
      expect([first, second, whole].map(errorOf)).toEqual([null, null, null]);
      expect(facesOf(first)).toEqual([1]);
      expect(facesOf(second)).toEqual([2]);
      expect(facesOf(whole)).toEqual([2, 1, 1]);
    });

    it("says a construction entity given alone has no curve to sweep", () => {
      const s = drawn(2);
      const e = extrude(20, s.geometries.guide).surface();
      render();

      expect(errorOf(e)).toContain("extrude: the profile has no curves to extrude.");
    });

    it("revolves the entities named about the axis", () => {
      const s = drawn(2);
      const r = revolve("y", 90, s.geometries.a, s.geometries.b).surface();
      const full = revolve("y", s.geometries.apart).surface();
      render();

      expect([r, full].map(errorOf)).toEqual([null, null]);
      expect(facesOf(r)).toEqual([2]);
      expect(facesOf(full)).toEqual([1]);
      expect(boxOf(sheetsOf(full)).x).toEqual([-50, 50]);
    });

    it("takes an arc among them", () => {
      const s = sketch("xy", () => {
        const l = line([0, 0], [10, 0]);
        const bend = arc([10, 0], [20, 10], [10, 10]);
        const far = line([0, 40], [10, 40]);
        return { l, bend, far };
      }) as unknown as Sketch & { geometries: Record<string, Chain> };
      const e = extrude(10, s.geometries.l, s.geometries.bend).surface();
      render();

      expect(errorOf(e)).toBeNull();
      expect(facesOf(e)).toEqual([2]);
      expect(boxOf(sheetsOf(e)).y[1]).toBeLessThan(40);
    });
  });

  describe("the preview", () => {
    it("draws the entities a dialog names by the lines of their statements, beside a whole sketch", () => {
      const s = drawn(2);
      located(sketch("xy", () => {
        line([0, 60], [10, 60]);
      }), 10);
      const built = extrude(20, s.geometries.a, s.geometries.b).surface();
      const scene = render() as Scene;
      const entities = (...lines: number[]) => ({ kind: "curves" as const, statements: lines.map(at => ({ filePath: FILE, line: at })), edges: [] });

      const corner = buildFeatureGhost(scene, { ...EXTRUDE_REQUEST, profile: entities(3, 4) }, DEFAULT_MESH_CONFIG);
      expect(corner.ok && corner.solids.map(solid => solid.kind)).toEqual(["surface"]);
      expect(ghostBox(corner)).toEqual(boxOf(sheetsOf(built)));

      const one = buildFeatureGhost(scene, { ...EXTRUDE_REQUEST, profile: { filePath: FILE, line: 5 } }, DEFAULT_MESH_CONFIG);
      expect(ghostBox(one)).toEqual({ x: [40, 50], y: [0, 0], z: [0, 20] });

      const beside = buildFeatureGhost(scene, { ...EXTRUDE_REQUEST, profile: entities(5, 10) }, DEFAULT_MESH_CONFIG);
      expect(beside.ok && beside.solids).toHaveLength(2);
      expect(ghostBox(beside)).toEqual({ x: [0, 50], y: [0, 60], z: [0, 20] });

      const turned = buildFeatureGhost(scene, { ...REVOLVE_REQUEST, profile: entities(3, 4) }, DEFAULT_MESH_CONFIG);
      expect(turned.ok && turned.solids).toHaveLength(1);
    });
  });

  describe("the edit dialog's sources", () => {
    it("reports each entity by its own statement, in the order written", () => {
      const s = drawn(2);
      const e = located(extrude(20, s.geometries.b, s.geometries.apart).surface(), 9);
      const r = located(revolve("y", 90, s.geometries.a, s).surface(), 10);
      const scene = render() as Scene;
      expect([e, r].map(errorOf)).toEqual([null, null]);
      const sourcesOf = (feature: unknown, type: string, at: number) =>
        resolveFeatureSources(scene, { index: scene.getAllSceneObjects().indexOf(asObject(feature)), type, line: at, column: 0 });
      const at = (lineNo: number) => ({ kind: "sketch", filePath: FILE, line: lineNo, column: 0 });

      expect(sourcesOf(e, "extrude", 9)).toMatchObject({ ok: true, profile: at(4), profiles: [at(4), at(5)] });
      expect(sourcesOf(r, "revolve", 10)).toMatchObject({ ok: true, profile: at(3), profiles: [at(3), at(2)] });
    });
  });
});
