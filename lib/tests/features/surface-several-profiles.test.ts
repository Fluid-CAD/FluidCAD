import { describe, it, expect } from "vitest";
import { setupOC, render, expectDisplayConsumed } from "../setup.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import revolve from "../../core/revolve.js";
import bridge from "../../core/bridge.js";
import curve from "../../core/curve.js";
import helix from "../../core/helix.js";
import plane from "../../core/plane.js";
import select from "../../core/select.js";
import { line } from "../../core/2d/index.js";
import { face } from "../../filters/index.js";
import { DEFAULT_MESH_CONFIG } from "../../oc/mesh.js";
import { Explorer } from "../../oc/explorer.js";
import { ShapeOps } from "../../oc/shape-ops.js";
import { SceneObject } from "../../common/scene-object.js";
import { Shape } from "../../common/shape.js";
import { Sheet } from "../../common/sheet.js";
import { Solid } from "../../common/solid.js";
import { Extrude } from "../../features/extrude.js";
import { ExtrudeBase } from "../../features/extrude-base.js";
import { ExtrudeToFace } from "../../features/extrude-to-face.js";
import { ExtrudeTwoDistances } from "../../features/extrude-two-distances.js";
import { Revolve } from "../../features/revolve.js";
import { Sketch } from "../../features/2d/sketch.js";
import type { PlaneLike } from "../../math/plane.js";
import {
  buildFeatureGhost,
  type ExtrudeGhostRequest,
  type FeatureGhostResult,
  type RevolveGhostRequest,
} from "../../rendering/feature-ghost.js";
import type { Scene } from "../../rendering/scene.js";
import { resolveFeatureSources } from "../../selection/feature-sources.js";
import { testRect } from "../helpers/profiles.js";

const FILE = "/tmp/surface-several-profiles-test.fluid.js";

type Xy = [number, number];
/** Any chain of calls on a feature, as a `.fluid.js` file writes them. */
type Chain = any;

const asObject = (value: unknown) => value as SceneObject;
const round = (value: number) => +value.toFixed(6) + 0;
const sheetsOf = (feature: unknown) => asObject(feature).getShapes().filter((shape): shape is Sheet => shape instanceof Sheet);
const facesOf = (feature: unknown) => sheetsOf(feature).map(sheet => sheet.getFaces().length);
const errorOf = (feature: unknown) => asObject(feature).getError();
const refusal = (message: string, hint?: string) => (hint ? `${message}\nHint: ${hint}` : message);

/** The box around shapes, as [min, max] per axis. */
function boxOf(shapes: Shape[]): { x: number[]; y: number[]; z: number[] } {
  const boxes = shapes.map(shape => ShapeOps.getExactBoundingBoxRaw(shape.getShape()));
  const span = (min: (b: typeof boxes[0]) => number, max: (b: typeof boxes[0]) => number) =>
    [round(Math.min(...boxes.map(min))), round(Math.max(...boxes.map(max)))];
  return { x: span(b => b.minX, b => b.maxX), y: span(b => b.minY, b => b.maxY), z: span(b => b.minZ, b => b.maxZ) };
}

/** A sketch of the lines given, drawn in that order, each returned by its place: `geometries.l0`, `l1`, … */
function segs(lines: [Xy, Xy][], on: PlaneLike | SceneObject = "xy") {
  return sketch(on as PlaneLike, () => {
    const drawn = lines.map(([from, to]) => line(from, to));
    return Object.fromEntries(drawn.map((entity, i) => [`l${i}`, entity]));
  }) as unknown as Sketch & { geometries: Record<string, Chain> };
}

/** A 40 x 20 x `height` block on the XY plane. */
function block(height = 10): ExtrudeBase {
  sketch("xy", () => {
    testRect(40, 20);
  });
  return extrude(height) as unknown as ExtrudeBase;
}

function located<T>(value: T, at: number): T {
  asObject(value).setSourceLocation({ filePath: FILE, line: at, column: 0 });
  return value;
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
  feature: "extrude",
  op: "new",
  distance: 20,
  distance2: null,
  symmetric: false,
  draft: null,
  endOffset: null,
  drill: true,
  thin: null,
  surface: true,
  profile: { filePath: FILE, line: 2 },
};

const REVOLVE_REQUEST: RevolveGhostRequest = {
  feature: "revolve",
  op: "new",
  angle: 90,
  symmetric: false,
  thin: null,
  surface: true,
  profile: { filePath: FILE, line: 2 },
  axis: { kind: "standard", axis: "y" },
};

describe("several profiles in one statement", () => {
  setupOC();

  describe("extrude(d, a, b, …).surface()", () => {
    it("sweeps the curves of every profile: one surface per chain, each profile taken as one is", () => {
      const a = segs([[[0, 0], [10, 0]], [[10, 0], [10, 10]]]);
      const b = segs([[[50, 0], [60, 0]]]);
      const e = extrude(20, a, b).surface();
      const scene = render();

      expect(errorOf(e)).toBeNull();
      expect(facesOf(e)).toEqual([2, 1]);
      expect(boxOf(sheetsOf(e))).toEqual({ x: [0, 60], y: [0, 10], z: [0, 20] });
      expectDisplayConsumed(scene, a);
      expectDisplayConsumed(scene, b);
    });

    it("chains profiles that meet into one surface: a sketch's two curves and the bridge between them", () => {
      const s = segs([[[0, 0], [10, 0]], [[30, 10], [40, 10]]]);
      const br = bridge(s.geometries.l0.end(), s.geometries.l1.start());
      const e = extrude(20, s, br as never).surface();
      const scene = render();

      expect(errorOf(e)).toBeNull();
      expect(facesOf(e)).toEqual([3]);
      expect(boxOf(sheetsOf(e))).toEqual({ x: [0, 40], y: [0, 10], z: [0, 20] });
      expectDisplayConsumed(scene, s);
      expectDisplayConsumed(scene, asObject(br));
    });

    it("takes single statements of a sketch, and leaves the rest of the sketch out", () => {
      const s = segs([[[0, 0], [10, 0]], [[10, 0], [10, 10]], [[50, 0], [60, 0]], [[70, 0], [80, 0]]]);
      const e = extrude(20, s.geometries.l0, s.geometries.l1, s.geometries.l3).surface();
      render();

      expect(errorOf(e)).toBeNull();
      expect(facesOf(e)).toEqual([2, 1]);
      expect(boxOf(sheetsOf(e)).x).toEqual([0, 80]);
    });

    it("counts an edge two profiles hold once", () => {
      const s = segs([[[0, 0], [10, 0]], [[10, 0], [10, 10]]]);
      const e = extrude(20, s, s.geometries.l0).surface();
      render();

      expect(errorOf(e)).toBeNull();
      expect(facesOf(e)).toEqual([2]);
    });

    it("takes a sketch beside a curve object and a selection's edges, for one and for two distances", () => {
      const box = block(10);
      const s = segs([[[0, 50], [10, 50]]]);
      const c = curve(segs([[[0, 80], [10, 80]], [[10, 80], [10, 90]]]));
      const one = extrude(5, s, c as never, box.endEdges() as never).surface();
      const two = extrude(5, 3, s, c as never).surface();
      render();

      expect([one, two].map(errorOf)).toEqual([null, null]);
      expect(one).toBeInstanceOf(Extrude);
      expect(two).toBeInstanceOf(ExtrudeTwoDistances);
      expect(facesOf(one).sort()).toEqual([1, 2, 4]);
      expect(facesOf(two)).toEqual([1, 2]);
      expect(boxOf(sheetsOf(two)).z).toEqual([-3, 5]);
      const solids = asObject(box).getShapes();
      expect(solids).toHaveLength(1);
      expect(solids[0]).toBeInstanceOf(Solid);
    });

    it("goes the way the sketch faces: a curve in no plane beside it is extruded along the sketch's normal", () => {
      const s = segs([[[0, 0], [10, 0]]], "xz");
      const coil = helix("z").radius(5).pitch(4).turns(1);
      const e = extrude(20, s, coil as never).surface();
      const alone = extrude(20, coil as never).surface();
      render();

      expect(errorOf(e)).toBeNull();
      expect(boxOf(sheetsOf(e)).y[1] - boxOf(sheetsOf(e)).y[0]).toBeCloseTo(30, 6);
      expect(errorOf(alone)).toContain("extrude: the profile does not lie in a plane");
    });

    it("takes sketches in planes that face the same way, and refuses sketches that face different ways", () => {
      const low = segs([[[0, 0], [10, 0]]]);
      const high = segs([[[0, 5], [10, 5]]], plane("xy", { offset: 30 }));
      const upright = segs([[[0, 0], [10, 0]]], "xz");
      const stacked = extrude(10, low, high).surface();
      const crossed = extrude(10, low, upright).surface();
      render();

      expect(errorOf(stacked)).toBeNull();
      expect(sheetsOf(stacked).map(sheet => boxOf([sheet]).z)).toEqual([[0, 10], [30, 40]]);
      expect(errorOf(crossed)).toBe(refusal(
        "extrude: the profiles are drawn in sketches that face different ways, so they have no one extrude direction.",
        "Write one extrude per sketch.",
      ));
    });

    it("refuses a face among the profiles, as it refuses one alone", () => {
      const box = block(10);
      const s = segs([[[0, 50], [10, 50]]]);
      const e = extrude(5, s, select(face().onPlane("xy", 10)) as never).surface();
      render();

      expect(asObject(box).getShapes()).toHaveLength(1);
      expect(errorOf(e)).toContain("extrude: .surface() extrudes curves; the profile is a face selection.");
    });
  });

  describe("what reads the arguments", () => {
    it("leaves the first argument the feature's own: a face to extrude up to, and a lone sketch its profile", () => {
      const box = block(10);
      const s = segs([[[0, 0], [10, 0]], [[10, 0], [10, 5]], [[10, 5], [0, 5]], [[0, 5], [0, 0]]], plane("xy", { offset: 30 }));
      const upTo = extrude(box.endFaces() as never, s);
      const lone = extrude(segs([[[0, 50], [10, 50]]])).surface();
      render();

      expect(upTo).toBeInstanceOf(ExtrudeToFace);
      expect((upTo as unknown as ExtrudeBase).getSources()).toEqual([s]);
      expect(lone).toBeInstanceOf(Extrude);
      expect((lone as unknown as Extrude).distance).toBe(25);
      expect(facesOf(lone)).toEqual([1]);
    });

    it("gives every profile to getSources, in the order written, and the last sketch when none is written", () => {
      const a = segs([[[0, 0], [10, 0]]]);
      const b = segs([[[0, 20], [10, 20]]]);
      const both = extrude(20, b, a).surface() as unknown as ExtrudeBase;
      const implicit = extrude(20).surface() as unknown as ExtrudeBase;
      render();

      expect(both.getSources()).toEqual([b, a]);
      expect(both.getSource()).toBe(b);
      expect(implicit.getSources()).toEqual([b]);
    });

    it("is carried by createCopy, compareTo and serialize", () => {
      const a = segs([[[0, 0], [10, 0]]]);
      const b = segs([[[0, 20], [10, 20]]]);
      const c = segs([[[0, 40], [10, 40]]]);
      const features = [
        extrude(20, a, b).surface(),
        extrude(5, 3, a, b).surface(),
        revolve("y", 90, a, b).surface(),
      ] as unknown as ExtrudeBase[];
      const others = [
        extrude(20, a, c).surface(),
        extrude(5, 3, a, c).surface(),
        revolve("y", 90, a, c).surface(),
      ] as unknown as ExtrudeBase[];
      const fewer = extrude(20, a).surface() as unknown as ExtrudeBase;
      render();

      features.forEach((feature, i) => {
        const copy = feature.createCopy(new Map()) as ExtrudeBase;
        expect(copy.getSources()).toEqual([a, b]);
        expect(feature.compareTo(copy as never)).toBe(true);
        expect(feature.compareTo(others[i] as never)).toBe(false);
        const moved = feature.createCopy(new Map<SceneObject, SceneObject>([[b, c]])) as ExtrudeBase;
        expect(moved.getSources()).toEqual([a, c]);
        expect((feature.serialize() as { moreProfiles?: unknown[] }).moreProfiles).toHaveLength(1);
        expect(feature.getDependencies()).toEqual(expect.arrayContaining([a, b]));
      });
      expect(features[0].compareTo(fewer as never)).toBe(false);
      expect((fewer.serialize() as { moreProfiles?: unknown[] }).moreProfiles).toBeUndefined();
    });
  });

  describe("a solid", () => {
    it("takes one profile: several are refused, for a distance, two distances, up to a face and a revolve", () => {
      const box = block(10);
      const rect = (y: number) => sketch(plane("xy", { offset: 30 }), () => {
        testRect(10, 5, { at: [0, y] });
      }) as unknown as Sketch;
      const [a, b] = [rect(40), rect(60)];
      const built = [
        extrude(20, a, b),
        extrude(5, 3, a, b),
        extrude(box.endFaces() as never, a, b),
        revolve("y", 90, a, b),
      ];
      render();

      const hint = (name: string) => `Add .surface() to ${name} their curves into surfaces, or write one ${name} per profile.`;
      expect(built.map(errorOf)).toEqual([
        refusal("extrude: 2 profiles are given; a solid takes one.", hint("extrude")),
        refusal("extrude: 2 profiles are given; a solid takes one.", hint("extrude")),
        refusal("extrude: 2 profiles are given; a solid takes one.", hint("extrude")),
        refusal("revolve: 2 profiles are given; a solid takes one.", hint("revolve")),
      ]);
      expect(built[2]).toBeInstanceOf(ExtrudeToFace);
    });
  });

  describe("revolve(axis, angle, a, b, …).surface()", () => {
    it("turns the curves of every profile, chained together where they meet", () => {
      const s = segs([[[10, 0], [20, 0]], [[40, 10], [50, 10]]]);
      const br = bridge(s.geometries.l0.end(), s.geometries.l1.start());
      const apart = segs([[[70, 0], [80, 0]]]);
      const r = revolve("y", 90, s, br as never, apart).surface();
      const full = revolve("y", s.geometries.l0, apart).surface();
      const scene = render();

      expect([r, full].map(errorOf)).toEqual([null, null]);
      expect(r).toBeInstanceOf(Revolve);
      expect(facesOf(r)).toEqual([3, 1]);
      expect(facesOf(full)).toEqual([1, 1]);
      expect((full as unknown as Revolve).angle).toBe(360);
      expectDisplayConsumed(scene, asObject(br));
    });

    it("keeps a sketch line given as the axis the axis", () => {
      const s = segs([[[0, 0], [0, 30]], [[10, 0], [20, 0]]]);
      const r = revolve(s.geometries.l0, 90, s.geometries.l1).surface() as unknown as Revolve;
      render();

      expect(errorOf(r)).toBeNull();
      expect(r.getSources()).toEqual([s.geometries.l1]);
      expect(facesOf(r)).toEqual([1]);
    });
  });

  describe("the preview", () => {
    it("draws what the build makes of statements and picked edges together", () => {
      const box = located(block(10), 3);
      const s = located(segs([[[0, 50], [10, 50]]]), 5);
      const c = located(curve(located(segs([[[0, 80], [10, 80]]]), 6)), 7);
      const built = extrude(20, s, c as never, box.endEdges() as never).surface();
      const scene = render() as Scene;
      expect(errorOf(built)).toBeNull();

      const body = asObject(box).getShapes()[0];
      const edges = Explorer.findEdgesWrapped(body);
      const top = edges.map((edge, index) => ({ edge, index }))
        .filter(({ edge }) => edge.getFirstPoint().z === 10 && edge.getLastPoint().z === 10)
        .map(({ index }) => ({ shapeId: body.id, index }));
      edges.forEach(edge => edge.dispose());
      expect(top).toHaveLength(4);

      const preview = buildFeatureGhost(scene, {
        ...EXTRUDE_REQUEST,
        profile: { kind: "curves", statements: [{ filePath: FILE, line: 5 }, { filePath: FILE, line: 7 }], edges: top },
      }, DEFAULT_MESH_CONFIG);
      expect(preview.ok && preview.solids.map(solid => solid.kind)).toEqual(["surface", "surface", "surface"]);
      expect(ghostBox(preview)).toEqual(boxOf(sheetsOf(built)));

      const statementsOnly = buildFeatureGhost(scene, {
        ...EXTRUDE_REQUEST,
        profile: { kind: "curves", statements: [{ filePath: FILE, line: 5 }, { filePath: FILE, line: 7 }], edges: [] },
      }, DEFAULT_MESH_CONFIG);
      expect(ghostBox(statementsOnly)).toEqual({ x: [0, 10], y: [50, 80], z: [0, 20] });
    });

    it("answers nothing for a statement the scene lost, and draws a revolve of several", () => {
      located(segs([[[10, 0], [20, 0]]]), 2);
      located(segs([[[40, 0], [50, 0]]]), 3);
      const scene = render() as Scene;

      const lost = buildFeatureGhost(scene, {
        ...EXTRUDE_REQUEST,
        profile: { kind: "curves", statements: [{ filePath: FILE, line: 2 }, { filePath: FILE, line: 99 }], edges: [] },
      }, DEFAULT_MESH_CONFIG);
      expect(lost.ok).toBe(false);

      const turned = buildFeatureGhost(scene, {
        ...REVOLVE_REQUEST,
        profile: { kind: "curves", statements: [{ filePath: FILE, line: 2 }, { filePath: FILE, line: 3 }], edges: [] },
      }, DEFAULT_MESH_CONFIG);
      expect(turned.ok && turned.solids).toHaveLength(2);
      expect(ghostBox(turned).x).toEqual([0, 50]);
    });
  });

  describe("the edit dialog's sources", () => {
    it("reports every profile of a surface, in the order written, and none for a solid", () => {
      const s = located(segs([[[10, 50], [20, 50]]]), 2);
      const c = located(curve(located(segs([[[10, 80], [20, 80]]]), 3)), 4);
      const box = located(block(10), 6);
      const e = located(extrude(5, c as never, s, box.endEdges() as never).surface(), 8);
      const r = located(revolve("y", 90, s, c as never).surface(), 9);
      const solid = located(extrude(5, located(sketch("xy", () => {
        testRect(5, 5, { at: [100, 0] });
      }), 10)), 11);
      const scene = render() as Scene;
      expect([e, r, solid].map(errorOf)).toEqual([null, null, null]);
      const sourcesOf = (feature: unknown, type: string, at: number) =>
        resolveFeatureSources(scene, { index: scene.getAllSceneObjects().indexOf(asObject(feature)), type, line: at, column: 0 });

      const sketchSlot = { kind: "sketch", filePath: FILE, line: 2, column: 0 };
      const curveSlot = { kind: "sketch", filePath: FILE, line: 4, column: 0 };
      const ofExtrude = sourcesOf(e, "extrude", 8) as { profile: unknown; profiles: { kind: string; entities?: unknown[] }[] };
      expect(ofExtrude.profile).toEqual(curveSlot);
      expect(ofExtrude.profiles.slice(0, 2)).toEqual([curveSlot, sketchSlot]);
      expect(ofExtrude.profiles[2].kind).toBe("entities");
      expect(ofExtrude.profiles[2].entities).toHaveLength(4);
      expect(sourcesOf(r, "revolve", 9)).toMatchObject({ ok: true, profile: sketchSlot, profiles: [sketchSlot, curveSlot] });
      expect(sourcesOf(solid, "extrude", 11)).not.toHaveProperty("profiles");
    });
  });
});
