import { describe, it, expect } from "vitest";
import { setupOC, render, addToScene } from "../setup.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import thicken from "../../core/thicken.js";
import select from "../../core/select.js";
import repeat from "../../core/repeat.js";
import color from "../../core/color.js";
import fillet from "../../core/fillet.js";
import plane from "../../core/plane.js";
import { face } from "../../filters/index.js";
import { Thicken } from "../../features/thicken.js";
import { ExtrudeBase } from "../../features/extrude-base.js";
import { RepeatBase } from "../../features/repeat-base.js";
import { liveOperandShapes } from "../../helpers/live-solids.js";
import { SceneObject } from "../../common/scene-object.js";
import { Edge } from "../../common/edge.js";
import { Face } from "../../common/face.js";
import { Shape } from "../../common/shape.js";
import { Sheet } from "../../common/sheet.js";
import { Solid } from "../../common/solid.js";
import { Explorer } from "../../oc/explorer.js";
import { ShapeProps } from "../../oc/props.js";
import { DEFAULT_MESH_CONFIG } from "../../oc/mesh.js";
import { buildFeatureGhost, type GhostOperandRef } from "../../rendering/feature-ghost.js";
import type { Scene } from "../../rendering/scene.js";
import { synthesizeApplyFeature } from "../../selection/explain.js";
import { resolveFeatureSources } from "../../selection/feature-sources.js";
import { nameHintFor } from "../../selection/types.js";
import { SceneTypes } from "../../common/scene-types.js";
import { expectOptionsCarried } from "../helpers/option-contract.js";
import { testRect } from "../helpers/profiles.js";
import { TestSheets } from "../helpers/sheets.js";
import { loadShapes, useLoadedBodies } from "../helpers/loaded-bodies.js";
import { expectSoundSolid, filletLoss } from "../helpers/sound-solids.js";
import { THICKEN_SIDES, type ThickenSide } from "../helpers/thicken-sides.js";
import {
  asObject, boxOf, bucket, errorOf, ghostBox, locatedIn, refusal, round, segs, vase, type Chain, type Xy,
} from "../helpers/swept-surfaces.js";

const FILE = "/tmp/thicken-test.fluid.js";
const located = <T>(value: T, line: number) => locatedIn(FILE, value, line);

/** The scene's objects, every removal applied. */
const shownIn = (scene: Scene) => new Set(scene.getAllSceneObjects());
const solidsOf = (feature: unknown) => asObject(feature).getShapes().filter((shape): shape is Solid => shape instanceof Solid);
const volumeOf = (shapes: Shape[]) => round(shapes.reduce((sum, shape) => sum + ShapeProps.getProperties(shape.getShape()).volumeMm3, 0));
const heights = (faces: Face[]) => [...new Set(faces.map(f => round(f.center().z)))].sort((a, b) => a - b);
const ys = (faces: Face[]) => [...new Set(faces.map(f => round(f.center().y)))].sort((a, b) => a - b);

/** A 20 × 10 surface standing on the XY plane along y = `y`, from x = 0 to 20; its normal points to +y. */
const wall = (y = 0) => extrude(10, segs([[[0, y], [20, y]]])).surface();

/** A 40 × 20 × `height` block on the XY plane, x 0…40, y 0…20. */
function block(height = 10): ExtrudeBase {
  sketch("xy", () => {
    testRect(40, 20);
  });
  return extrude(height) as unknown as ExtrudeBase;
}

/**
 * A `dx` × `dy` rectangle from (x, y) on the plane parallel to XY at `z`,
 * extruded `depth`: up from the plane when added, down from it with
 * `.remove()`.
 */
const boxOn = (z: number, [x, y]: Xy, [dx, dy]: Xy, depth: number) => extrude(depth, sketch(plane("xy", { offset: z }), () => {
  testRect(dx, dy, { at: [x, y] });
})) as Chain;

describe("thicken", () => {
  setupOC();
  useLoadedBodies();

  describe("a whole surface", () => {
    it("becomes a solid: the surface is gone, and its variable names the solid", () => {
      const s = wall();
      const t = thicken(2, s);
      const scene = render();

      expect(errorOf(t)).toBeNull();
      const [solid, ...rest] = solidsOf(t);
      expect(rest).toHaveLength(0);
      expect(boxOf([solid])).toEqual({ x: [0, 20], y: [0, 2], z: [0, 10] });
      expect(volumeOf([solid])).toBe(400);
      expect(asObject(s).getShapes(undefined, undefined, shownIn(scene))).toHaveLength(0);
      expect(scene.getAllSceneObjects().flatMap(obj => obj.getShapes(undefined, undefined, shownIn(scene)))
        .some(shape => shape instanceof Sheet)).toBe(false);
      expect(liveOperandShapes(asObject(s)).map(held => held.shape)).toEqual([solid]);
    });

    it("goes against the normal for a negative thickness", () => {
      const t = thicken(-2, wall());
      render();
      expect(boxOf(solidsOf(t))).toEqual({ x: [0, 20], y: [-2, 0], z: [0, 10] });
    });

    it("thickens half to each side with .symmetric(), its start faces half behind the surface", () => {
      const t = thicken(3, wall()).symmetric();
      render();
      expect(boxOf(solidsOf(t))).toEqual({ x: [0, 20], y: [-1.5, 1.5], z: [0, 10] });
      expect(ys(bucket<Face>(t, "start-faces"))).toEqual([-1.5]);
      expect(ys(bucket<Face>(t, "end-faces"))).toEqual([1.5]);
    });

    it("thickens a surface with a sharp edge, its corner mitred", () => {
      const s = extrude(5, segs([[[0, 0], [10, 0]], [[10, 0], [10, 10]]])).surface();
      const t = thicken(-2, s);
      render();
      expect(errorOf(t)).toBeNull();
      expect(boxOf(solidsOf(t))).toEqual({ x: [0, 12], y: [-2, 10], z: [0, 5] });
      expect(volumeOf(solidsOf(t))).toBe((12 * 2 + 10 * 2) * 5);
    });

    // The kernel cannot extend a lofted wall far enough to mitre it with the
    // bottom outside their corner, and cannot offset an offset of the two a
    // second time: the corner is rounded, and both sides start from the vase.
    it.each([
      ["inward, its inside corner cut back", (s: Chain) => thicken(-2, s), 18986.6, 5],
      ["outward, its outside corner rounded", (s: Chain) => thicken(2, s), 21320.7, 6],
      ["half to each side", (s: Chain) => thicken(2, s).symmetric(), 20175.9, 6],
    ] as const)("thickens a free-form surface with a sharp edge %s", (_side, make, volume, faces) => {
      const t = make(vase());
      render();
      expect(errorOf(t)).toBeNull();
      const solids = solidsOf(t);
      expect(solids).toHaveLength(1);
      expectSoundSolid(solids[0], volume, 0);
      expect(solids[0].getFaces()).toHaveLength(faces);
    });
  });

  describe("the operation", () => {
    it("keeps the solid apart with .new()", () => {
      const b = block();
      const t = thicken(2, wall(20)).new();
      const scene = render();
      expect(solidsOf(t)).toHaveLength(1);
      expect(boxOf(solidsOf(t))).toEqual({ x: [0, 20], y: [20, 22], z: [0, 10] });
      expect(asObject(b).getShapes(undefined, undefined, shownIn(scene))).toHaveLength(1);
    });

    it("fuses with a solid it touches by default", () => {
      const b = block();
      const t = thicken(2, wall(20));
      const scene = render();
      expect(errorOf(t)).toBeNull();
      expect(asObject(b).getShapes(undefined, undefined, shownIn(scene))).toHaveLength(0);
      expect(solidsOf(t)).toHaveLength(1);
      expect(volumeOf(solidsOf(t))).toBe(40 * 20 * 10 + 20 * 2 * 10);
    });

    it("cuts the thick shape out of a solid it passes through with .remove(), and leaves no body of its own", () => {
      const b = block();
      const s = wall(5);
      const t = thicken(2, s).remove();
      const scene = render();
      expect(errorOf(t)).toBeNull();
      const shown = scene.getAllSceneObjects().flatMap(obj => obj.getShapes(undefined, undefined, shownIn(scene)));
      expect(shown.filter(shape => shape instanceof Sheet)).toHaveLength(0);
      const solids = shown.filter((shape): shape is Solid => shape instanceof Solid);
      expect(solids).toHaveLength(1);
      expect(volumeOf(solids)).toBe(40 * 20 * 10 - 20 * 2 * 10);
      expect(asObject(b).getShapes(undefined, undefined, shownIn(scene))).toHaveLength(0);
      expect(liveOperandShapes(asObject(s))).toEqual([]);
    });

    it("limits the boolean to the solids .scope() names", () => {
      const b = block();
      const other = extrude(10, sketch("xy", () => {
        testRect(10, 10, { at: [0, 22] });
      }));
      const t = thicken(2, wall(20)).scope(b);
      const scene = render();
      expect(errorOf(t)).toBeNull();
      expect(asObject(b).getShapes(undefined, undefined, shownIn(scene))).toHaveLength(0);
      expect(asObject(other).getShapes(undefined, undefined, shownIn(scene))).toHaveLength(1);
      expect(volumeOf(solidsOf(t))).toBe(40 * 20 * 10 + 20 * 2 * 10);
    });

    it("adds surfaces apart as one solid each", () => {
      const t = thicken(1, [wall(0), wall(30)]);
      render();
      expect(errorOf(t)).toBeNull();
      expect(solidsOf(t).map(solid => boxOf([solid]).y)).toEqual([[0, 1], [30, 31]]);
    });

    describe("surfaces that meet at a sharp edge", () => {
      /** Two 20 × 10 walls standing on the XY plane in an L cornered at (20, 0), along y = 0 and along x = 20, their normals pointing into the L. */
      const corner = () => [wall(0), extrude(10, segs([[[20, 0], [20, 20]]])).surface()];

      it("adds them as one solid thickened into the corner, where the two overlap", () => {
        const t = thicken(1, corner());
        render();
        expect(errorOf(t)).toBeNull();
        expect(solidsOf(t)).toHaveLength(1);
        expect(boxOf(solidsOf(t))).toEqual({ x: [0, 20], y: [0, 20], z: [0, 10] });
        expect(volumeOf(solidsOf(t))).toBe((20 + 20 - 1) * 10);
      });

      it("refuses them thickened away from the corner, where the two only touch along it, and leaves both surfaces", () => {
        const surfaces = corner();
        const t = thicken(-1, surfaces);
        const scene = render();
        expect(errorOf(t)).toBe(refusal(
          "thicken: the surfaces meet at a sharp edge; thickened inward they only touch along it.",
          "Thicken toward the outside (a positive thickness), or thicken each surface in its own statement.",
        ));
        expect(solidsOf(t)).toEqual([]);
        expect(surfaces.map(s => asObject(s).getShapes(undefined, undefined, shownIn(scene)).filter(shape => shape instanceof Sheet))).toEqual([
          [expect.any(Sheet)], [expect.any(Sheet)],
        ]);
      });

      it("keeps them apart with .new(), one solid each", () => {
        const t = thicken(-1, corner()).new();
        render();
        expect(errorOf(t)).toBeNull();
        expect(solidsOf(t).map(solid => boxOf([solid]))).toEqual([
          { x: [0, 20], y: [-1, 0], z: [0, 10] },
          { x: [20, 21], y: [0, 20], z: [0, 10] },
        ]);
      });
    });
  });

  describe("faces that are left as they are", () => {
    it("gives the side faces of a solid an outward shell, and leaves the solid as it was, with .new()", () => {
      const b = block();
      const t = thicken(1, b.sideFaces()).new();
      const scene = render();
      expect(errorOf(t)).toBeNull();
      expect(asObject(b).getShapes(undefined, undefined, shownIn(scene))).toHaveLength(1);
      expect(volumeOf(solidsOf(b))).toBe(8000);
      expect(boxOf(solidsOf(t))).toEqual({ x: [-1, 41], y: [-1, 21], z: [0, 10] });
      expect(volumeOf(solidsOf(t))).toBe((42 * 22 - 40 * 20) * 10);
      // Built on a copy: no face of the shell is a face of the block.
      const blockFaces = solidsOf(b)[0].getFaces();
      expect(solidsOf(t)[0].getFaces().some(f => blockFaces.some(g => g.getShape().IsSame(f.getShape())))).toBe(false);
    });

    it("thickens some faces of a surface, and the surface stays", () => {
      const s = extrude(5, segs([[[0, 0], [10, 0]], [[10, 0], [10, 10]]])).surface();
      const one = located(select(face().onPlane("xz")), 3);
      const t = thicken(1, one).new();
      const scene = render();
      expect(errorOf(t)).toBeNull();
      expect(asObject(s).getShapes(undefined, undefined, shownIn(scene)).filter(shape => shape instanceof Sheet)).toHaveLength(1);
      expect(boxOf(solidsOf(t))).toEqual({ x: [0, 10], y: [0, 1], z: [0, 5] });
    });

    it("makes one solid of each surface in a list", () => {
      const t = thicken(1, [wall(0), wall(30)]).new();
      render();
      expect(errorOf(t)).toBeNull();
      expect(solidsOf(t).map(solid => boxOf([solid]).y)).toEqual([[0, 1], [30, 31]]);
    });
  });

  describe("a later feature on the solid", () => {
    /**
     * Each route's thicken, and by side what its solid measures and the
     * edge length a 0.5 fillet of its end edges rounds (an inside corner
     * counted against the rest); a box notched into it from above and what
     * that takes out; a box touching it and the box's volume. A whole
     * surface is added; faces of a solid are kept apart from it, and every
     * box is scoped to the thickened solid.
     */
    const ROUTES = [
      {
        route: "the simple route",
        build: (side: ThickenSide) => thicken(side.thickness, wall()) as Chain,
        volume: [400, 400, 400],
        rounded: [60, 60, 60],
        cutter: () => boxOn(20, [5, -10], [5, 20], 15).remove(),
        cut: 50,
        touching: () => boxOn(0, [20, -5], [10, 10], 10),
        touchingVolume: 1000,
      },
      {
        route: "the joined route",
        build: (side: ThickenSide) => thicken(side.thickness, extrude(5, segs([[[0, 0], [10, 0]], [[10, 0], [10, 10]]])).surface()) as Chain,
        volume: [180, 220, 200],
        rounded: [37, 63, 41],
        cutter: () => boxOn(10, [2, -10], [2, 20], 8).remove(),
        cut: 12,
        touching: () => boxOn(0, [-10, -5], [10, 10], 5),
        touchingVolume: 500,
      },
      {
        route: "faces of a solid",
        build: (side: ThickenSide) => thicken(side.thickness, block().sideFaces()).new() as Chain,
        volume: [2560, 2240, 2400],
        rounded: [312, 168, 296],
        cutter: () => boxOn(20, [5, -10], [5, 40], 15).remove(),
        cut: 100,
        touching: () => boxOn(10, [-5, -5], [50, 30], 5),
        touchingVolume: 7500,
      },
    ];

    describe.each(ROUTES)("$route", ({ build, volume, rounded, cutter, cut, touching, touchingVolume }) => {
      const thickened = (side: ThickenSide) => {
        const t = build(side);
        return side.symmetric ? t.symmetric() : t;
      };
      /** The one solid `feature` holds once the scene is rendered. */
      const builtBy = (feature: unknown) => {
        render();
        expect(errorOf(feature)).toBeNull();
        const solids = solidsOf(feature);
        expect(solids).toHaveLength(1);
        return solids[0];
      };

      it.each(THICKEN_SIDES)("$side: is a sound solid", side => {
        expectSoundSolid(builtBy(thickened(side)), volume[side.index]);
      });

      it.each(THICKEN_SIDES)("$side: takes a fillet on its end edges", side => {
        const f = fillet(0.5, thickened(side).endEdges());
        expectSoundSolid(builtBy(f), volume[side.index] - filletLoss(0.5, rounded[side.index]));
      });

      it.each(THICKEN_SIDES)("$side: has a notch cut into it", side => {
        const t = thickened(side);
        expectSoundSolid(builtBy(cutter().scope(t)), volume[side.index] - cut);
      });

      it.each(THICKEN_SIDES)("$side: fuses with a box it touches", side => {
        const t = thickened(side);
        expectSoundSolid(builtBy(touching().scope(t)), volume[side.index] + touchingVolume);
      });
    });
  });

  describe("buckets", () => {
    it("holds the start, end and side faces and their edges as built", () => {
      const t = thicken(2, wall()) as unknown as Thicken;
      render();
      expect(ys(bucket<Face>(t, "start-faces"))).toEqual([0]);
      expect(ys(bucket<Face>(t, "end-faces"))).toEqual([2]);
      expect(bucket<Face>(t, "side-faces")).toHaveLength(4);
      expect(bucket<Edge>(t, "start-edges")).toHaveLength(4);
      expect(bucket<Edge>(t, "end-edges")).toHaveLength(4);
      expect(bucket<Edge>(t, "side-edges")).toHaveLength(4);
      const solidFaces = solidsOf(t)[0].getFaces();
      for (const f of [...bucket<Face>(t, "start-faces"), ...bucket<Face>(t, "end-faces"), ...bucket<Face>(t, "side-faces")]) {
        expect(solidFaces.some(g => g.getShape().IsSame(f.getShape()))).toBe(true);
      }
    });

    it("carries them across a fuse, the start face merged into the solid it lay on", () => {
      block();
      const t = thicken(2, wall(20)) as unknown as Thicken;
      const top = asObject(t.endFaces());
      const sides = asObject(t.sideEdges());
      addToScene(top);
      addToScene(sides);
      render();
      expect(errorOf(t)).toBeNull();
      expect(ys(bucket<Face>(t, "end-faces"))).toEqual([22]);
      expect(ys(top.getShapes() as Face[])).toEqual([22]);
      // The start face lies on the block's back wall and merges into it.
      expect(ys(bucket<Face>(t, "start-faces"))).toEqual([20]);
      expect(sides.getShapes().length).toBeGreaterThan(0);
      const fused = solidsOf(t)[0];
      for (const f of bucket<Face>(t, "end-faces")) {
        expect(fused.getFaces().some(g => g.getShape().IsSame(f.getShape()))).toBe(true);
      }
    });
  });

  describe("colours", () => {
    it("keeps a painted face's colour on the start face of a solid kept apart", () => {
      const s = wall();
      color("#ff0000", asObject(s));
      const t = thicken(2, s).new() as unknown as Thicken;
      render();
      const [solid] = solidsOf(t);
      const [start] = bucket<Face>(t, "start-faces");
      expect(asObject(t).faceColorOf(solid, start)).toBe("#ff0000");
      for (const other of [...bucket<Face>(t, "end-faces"), ...bucket<Face>(t, "side-faces")]) {
        expect(asObject(t).faceColorOf(solid, other)).toBeUndefined();
      }
    });
  });

  describe("refusals", () => {
    const refusalOf = (t: unknown) => (render(), errorOf(t));

    it("refuses a zero thickness", () => {
      expect(refusalOf(thicken(0, wall()))).toBe(refusal("thicken: the thickness is zero.", "Give a thickness, positive or negative."));
    });

    it("refuses a thickness past the surface's tightest bend on that side", () => {
      const pipe = loadShapes([TestSheets.halfPipe(10, 20)]);
      expect(refusalOf(thicken(-12, pipe))).toBe(refusal(
        "thicken: the thickness is larger than the surface's tightest bend allows on this side.",
        "Use a smaller thickness, the other side, or .symmetric().",
      ));
    });

    it("refuses a closed surface", () => {
      const closed = loadShapes([TestSheets.closedBox(10, 10, 10)]);
      expect(refusalOf(thicken(1, closed))).toBe(refusal(
        "thicken: the surface is closed, so thickening it would enclose a void.",
        "To make it a solid body, this needs a tool that is not available yet.",
      ));
    });

    it("refuses a whole solid", () => {
      expect(refusalOf(thicken(1, block()))).toBe(refusal(
        "thicken: a whole solid has no open rim to thicken from.",
        "Give some of its faces, for example b.sideFaces(), or a surface.",
      ));
    });

    it("refuses edges and a curve, as the face reader does", () => {
      const b = block();
      expect(refusalOf(thicken(1, b.endEdges()))).toMatch(/^thicken is an edge selection; it needs faces\./);
      expect(refusalOf(thicken(1, segs([[[0, 0], [5, 0]]])))).toMatch(/^thicken is a sketch; it needs faces\./);
    });

    it.each(["thin", "draft", "drill", "region", "endOffset"] as const)("refuses .%s(), which does not apply", call => {
      const t = thicken(2, wall()) as Chain;
      const args: Record<string, unknown[]> = { thin: [1], draft: [5], drill: [false], region: ["a"], endOffset: [1] };
      t[call](...args[call]);
      expect(refusalOf(t)).toBe(refusal(`thicken: .${call}() does not apply.`, `Take .${call}() out.`));
    });

    it("refuses .surface(), which it has no mode for", () => {
      const t = (thicken(2, wall()) as Chain).surface();
      expect(refusalOf(t)).toBe("thicken: .surface() is not supported.");
    });
  });

  describe("the statement", () => {
    it("carries its thickness, surfaces, symmetric, operation and scope through the four methods", () => {
      const s = asObject(wall());
      const other = asObject(extrude(12, segs([[[0, 30], [20, 30]]])).surface());
      const b = asObject(block());
      const make = () => new Thicken(2, [s]);
      expectOptionsCarried<Thicken>(make, {
        thickness: tool => { tool.thickness = 3; },
        surfaces: tool => { (tool as unknown as { surfaces: SceneObject[] }).surfaces[0] = other; },
        symmetric: tool => { tool.symmetric(); },
        new: tool => { tool.new(); },
        remove: tool => { tool.remove(); },
        scope: tool => { tool.scope(b); },
      });
      expect(make().getDependencies()).toEqual([s]);
      expect(make().getType()).toBe("thicken");
      expect(make().getDisplayType()).toBe("Thicken");
      expect(Object.keys(make().serialize())).toEqual(["thickness", "surfaces", "symmetric", "operationMode", "scope"]);
      expect(SceneTypes.isEngineType("thicken")).toBe(true);
      expect(nameHintFor("thicken")).toBe("th");
    });

    it("refuses a call without the two arguments, or with a thickness that is no number", () => {
      expect(() => (thicken as Chain)(2)).toThrow("thicken: takes the thickness and the surfaces, thicken(2, s); got 1 argument.");
      expect(() => (thicken as Chain)("2", wall())).toThrow("thicken: the thickness must be a number or a parameter; got '2'.");
      expect(() => (thicken as Chain)(2, [])).toThrow("thicken: the surfaces argument is an empty list; give it the surfaces to thicken.");
    });

    it("is refused inside a sketch", () => {
      expect(() => sketch("xy", () => {
        (thicken as Chain)(2, wall());
      })).toThrow("thicken: is written outside a sketch; it thickens surfaces and faces of solids.");
    });
  });

  describe("repeat()", () => {
    it("repeats the thickened surface", () => {
      const t = thicken(2, wall()).new();
      const r = repeat("linear", "z", { count: 2, offset: 50 }, t) as unknown as RepeatBase;
      const scene = render();
      expect(errorOf(t)).toBeNull();
      const [copy] = r.getInstanceRoots(1);
      expect(copy).toBeInstanceOf(Thicken);
      expect(copy.getError()).toBeNull();
      expect(boxOf(solidsOf(copy))).toEqual({ x: [0, 20], y: [0, 2], z: [50, 60] });
      expect(heights(bucket<Face>(copy, "end-faces"))).toEqual([55]);
      const solids = new Set(scene.getAllSceneObjects().flatMap(obj => obj.getShapes(undefined, undefined, shownIn(scene)))
        .filter(shape => shape instanceof Solid));
      expect(solids.size).toBe(2);
    });
  });

  describe("the preview", () => {
    const ref = (line: number): GhostOperandRef => ({ kind: "statement", filePath: FILE, line });

    it("draws the solid in the add colour, or the remove colour for .remove()", () => {
      located(wall(), 2);
      const scene = render();
      const added = buildFeatureGhost(scene, {
        feature: "thicken", op: "add", thickness: 2, symmetric: false, surfaces: [ref(2)],
      }, DEFAULT_MESH_CONFIG);
      expect(added).toMatchObject({ ok: true, solids: [{ kind: "add" }] });
      expect(ghostBox(added).y).toEqual([0, 2]);

      const removed = buildFeatureGhost(scene, {
        feature: "thicken", op: "remove", thickness: 2, symmetric: true, surfaces: [ref(2)],
      }, DEFAULT_MESH_CONFIG);
      expect(removed).toMatchObject({ ok: true, solids: [{ kind: "remove" }] });
      expect(ghostBox(removed).y).toEqual([-1, 1]);

      const kept = buildFeatureGhost(scene, {
        feature: "thicken", op: "new", thickness: -2, symmetric: false, surfaces: [ref(2)],
      }, DEFAULT_MESH_CONFIG);
      expect(kept).toMatchObject({ ok: true, solids: [{ kind: "add" }] });
      expect(ghostBox(kept).y).toEqual([-2, 0]);
    });

    it("draws picked faces of a solid thickened outward", () => {
      const b = located(block(), 2);
      const scene = render();
      const solid = asObject(b).getShapes()[0];
      const faces = Explorer.findFacesWrapped(solid);
      const top = faces.findIndex(f => Math.abs(f.center().z - 10) < 1e-6);
      faces.forEach(f => f.dispose());
      const result = buildFeatureGhost(scene, {
        feature: "thicken", op: "new", thickness: 3, symmetric: false, surfaces: [{ kind: "face", shapeId: solid.id, index: top }],
      }, DEFAULT_MESH_CONFIG);
      expect(result).toMatchObject({ ok: true, solids: [{ kind: "add" }] });
      expect(ghostBox(result)).toEqual({ x: [0, 40], y: [0, 20], z: [10, 13] });
    });

    it("draws surfaces an addition would refuse, meeting at a sharp edge and only touching along it, with that refusal beside them", () => {
      located(wall(0), 2);
      located(extrude(10, segs([[[20, 0], [20, 20]]])).surface(), 3);
      const scene = render();
      const ghost = (thickness: number, op: "add" | "new" = "add") => buildFeatureGhost(scene, {
        feature: "thicken", op, thickness, symmetric: false, surfaces: [ref(2), ref(3)],
      }, DEFAULT_MESH_CONFIG);
      const apart = ghost(-1);
      expect(apart).toMatchObject({
        ok: true,
        solids: [{ kind: "add" }, { kind: "add" }],
        approximate: "thicken: the surfaces meet at a sharp edge; thickened inward they only touch along it.",
      });
      // Into the corner they overlap and join; kept apart, nothing joins them.
      for (const joined of [ghost(1), ghost(-1, "new")]) {
        expect(joined).toMatchObject({ ok: true });
        expect(joined).not.toHaveProperty("approximate");
      }
    });

    it("lets a solid of the scene both pieces reach join them, as the build's fuse does", () => {
      const surfaces = [located(wall(0), 2), located(extrude(10, segs([[[20, 0], [20, 20]]])).surface(), 3)];
      located(extrude(10, sketch("xy", () => {
        testRect(4, 4, { at: [19, -3] });
      })), 4);
      const t = located(thicken(-1, surfaces), 5);
      const scene = render();
      expect(errorOf(t)).toBeNull();
      expect(solidsOf(t)).toHaveLength(1);
      // The statement reopened: the block before it joins the pieces in the preview too.
      const result = buildFeatureGhost(scene, {
        feature: "thicken", op: "add", thickness: -1, symmetric: false, surfaces: [ref(2), ref(3)],
        exclude: { filePath: FILE, line: 5 },
      }, DEFAULT_MESH_CONFIG);
      expect(result).toMatchObject({ ok: true });
      expect(result).not.toHaveProperty("approximate");
    });

    it("says why the build refuses, and shows nothing for a pick the scene no longer holds", () => {
      located(wall(), 2);
      const scene = render();
      const zero = buildFeatureGhost(scene, {
        feature: "thicken", op: "add", thickness: 0, symmetric: false, surfaces: [ref(2)],
      }, DEFAULT_MESH_CONFIG);
      expect(zero).toEqual({ ok: false, surface: true, reason: "thicken: the thickness is zero." });
      const missing = buildFeatureGhost(scene, {
        feature: "thicken", op: "add", thickness: 2, symmetric: false, surfaces: [ref(9)],
      }, DEFAULT_MESH_CONFIG);
      expect(missing.ok).toBe(false);
    });

    it("reads the surface the edited statement consumed as it was before it", () => {
      const s = located(wall(), 2);
      located(thicken(2, s), 3);
      const scene = render();
      const plain = buildFeatureGhost(scene, {
        feature: "thicken", op: "add", thickness: 4, symmetric: false, surfaces: [ref(2)],
      }, DEFAULT_MESH_CONFIG);
      expect(plain).toMatchObject({ ok: false, reason: "thicken: a whole solid has no open rim to thicken from." });
      const edited = buildFeatureGhost(scene, {
        feature: "thicken", op: "add", thickness: 4, symmetric: false, surfaces: [ref(2)],
        exclude: { filePath: FILE, line: 3 },
      }, DEFAULT_MESH_CONFIG);
      expect(edited).toMatchObject({ ok: true, solids: [{ kind: "add" }] });
      expect(ghostBox(edited).y).toEqual([0, 4]);
    });
  });

  describe("its edit dialog's sources", () => {
    it("resolves the surfaces, a statement by call site and a selection as entities, and the scope", () => {
      const b = located(block(), 2);
      const s = located(wall(30), 4);
      const sides = located(select(face().onPlane("xz")), 5);
      const t = located(thicken(1, [s, sides]).scope(b), 7);
      const scene = render();
      expect(errorOf(t)).toBeNull();

      const index = scene.getAllSceneObjects().indexOf(asObject(t));
      const result = resolveFeatureSources(scene, { index, type: "thicken", line: 7, column: 0 });
      expect(result.ok).toBe(true);
      if (result.ok && result.feature === "thicken") {
        expect(result.surfaces).toHaveLength(2);
        expect(result.surfaces[0]).toEqual({ kind: "sketch", filePath: FILE, line: 4, column: 0 });
        expect(result.surfaces[1]).toMatchObject({ kind: "entities" });
        expect(result.scope).toEqual([{ kind: "sketch", filePath: FILE, line: 2, column: 0 }]);
      }
    });
  });

  describe("picks", () => {
    it("synthesizes face picks as thicken(...) arguments, and refuses an edge", () => {
      const b = located(block(), 2);
      const scene = render();
      const solid = asObject(b).getShapes()[0];
      const faces = Explorer.findFacesWrapped(solid);
      const top = faces.findIndex(f => Math.abs(f.center().z - 10) < 1e-6);
      faces.forEach(f => f.dispose());

      const picked = synthesizeApplyFeature(scene, [{ shapeId: solid.id, sub: { type: "face", index: top } }], "thicken");
      expect(picked.ok).toBe(true);
      if (picked.ok) {
        expect(picked.preview).toBe(`thicken(${picked.args})`);
        expect(picked.spec.feature).toBe("thicken");
        expect(picked.spec.value).toBeUndefined();
      }
      const edge = synthesizeApplyFeature(scene, [{ shapeId: solid.id, sub: { type: "edge", index: 0 } }], "thicken");
      expect(edge).toMatchObject({ ok: false, reason: "thicken takes faces — pick faces only" });
    });
  });
});
