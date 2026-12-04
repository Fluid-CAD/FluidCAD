import { describe, it, expect } from "vitest";
import { setupOC, render } from "../setup.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import plane from "../../core/plane.js";
import split from "../../core/split.js";
import repeat from "../../core/repeat.js";
import thicken from "../../core/thicken.js";
import offset from "../../core/2d/offset.js";
import { circle, project } from "../../core/2d/index.js";
import { face } from "../../filters/index.js";
import { Split } from "../../features/split.js";
import { RepeatBase } from "../../features/repeat-base.js";
import { LazySelectionSceneObject } from "../../features/lazy-scene-object.js";
import { SceneObject } from "../../common/scene-object.js";
import type { Shape } from "../../common/shape.js";
import type { BodyShape } from "../../common/body-shape.js";
import { testRect } from "../helpers/profiles.js";
import { expectSoundSolid } from "../helpers/sound-solids.js";
import { area, asObject, boxOf, errorOf, ghostBox, locatedIn, segs } from "../helpers/swept-surfaces.js";
import select from "../../core/select.js";
import { buildFeatureGhost } from "../../rendering/feature-ghost.js";
import { DEFAULT_MESH_CONFIG } from "../../oc/mesh.js";

const FILE = "/tmp/split-pieces-test.fluid.js";

/** A 60 × 30 wall standing on XY along y = `y`, x from -30 to 30. */
const wall = (y = 0) => asObject(extrude(30, segs([[[-30, y], [30, y]]])).surface());

/** A ring of diameter 24 drawn in front of the wall, thrown onto it: a closed curve round (0, 15) on it. */
function ringOn(target: SceneObject): SceneObject {
  const ring = sketch(plane("xz", -20), () => {
    circle([0, 15], 24);
  });
  return asObject(project(ring, target));
}

/** A 40 × 30 × 10 box centred on the origin. */
function box(): SceneObject {
  sketch("xy", () => {
    testRect(40, 30, { at: [-20, -15] });
  });
  return asObject(extrude(10).new());
}

/** The faces an accessor resolves to, read once the scene is built. */
function facesOf(selection: unknown): Shape[] {
  LazySelectionSceneObject.resolveReachable(asObject(selection));
  return asObject(selection).getShapes();
}
const totalArea = (faces: Shape[]) => faces.reduce((sum, f) => sum + area(f), 0);
/** Whether `faces` are every face of `piece` and nothing else. */
const isWhole = (faces: Shape[], piece: Shape) => {
  const own = (piece as BodyShape).getFaces();
  return faces.length === own.length && own.every(f => faces.some(g => g.getShape().IsSame(f.getShape())));
};
const DISC = Math.PI * 12 * 12;

describe("a split's pieces, by side", () => {
  setupOC();

  describe("of a surface", () => {
    it("names the disc and the wall with a hole a ring cuts out of a wall", () => {
      const w = wall();
      const sp = split(ringOn(w), w) as unknown as Split;
      const front = sp.front(), back = sp.back(), all = sp.faces();

      render();

      expect(errorOf(sp)).toBeNull();
      const [disc, holed] = sp.getShapes().slice().sort((a, b) => area(a) - area(b));
      expect(area(disc)).toBeCloseTo(DISC, 4);
      // The ring is seen along its projection, as its sketch is: drawn
      // counter-clockwise there, its outside is the front.
      expect(isWhole(facesOf(front), holed)).toBe(true);
      expect(isWhole(facesOf(back), disc)).toBe(true);
      expect(facesOf(all)).toHaveLength(2);
      expect(totalArea(facesOf(all))).toBeCloseTo(60 * 30, 4);
      expect(facesOf(all)[0].getShape().IsSame(facesOf(front)[0].getShape())).toBe(true);
    });

    it("keeps only the side kept: the other reads nothing", () => {
      const front = split("yz", { keep: 'front' }, wall(0)) as unknown as Split;
      const back = split("yz", { keep: 'back' }, wall(50)) as unknown as Split;
      const reads = [front.front(), front.back(), front.faces(), back.front(), back.back(), back.faces()];

      render();

      const [ff, fb, fa, bf, bb, ba] = reads.map(facesOf);
      expect(boxOf(ff).x).toEqual([0, 30]);
      expect(fb).toEqual([]);
      expect(fa.map(f => f.getShape())).toHaveLength(1);
      expect(bf).toEqual([]);
      expect(boxOf(bb).x).toEqual([-30, 0]);
      expect(ba).toHaveLength(1);
    });

    it("reads a side holding several pieces whole, and one of them through a filter or an index", () => {
      // A U of three walls cut at y = 10: the bottom of the U on one side,
      // the two arms' ends on the other.
      const u = asObject(extrude(10, segs([[[0, 20], [0, 0]], [[0, 0], [30, 0]], [[30, 0], [30, 20]]])).surface());
      const sp = split(plane("xz", -10), u) as unknown as Split;
      const ends = sp.back(), right = sp.back(face().farthest("x")), first = sp.back(0), bottom = sp.front();

      render();

      expect(errorOf(sp)).toBeNull();
      expect(sp.getShapes()).toHaveLength(3);
      expect(facesOf(ends)).toHaveLength(2);
      expect(boxOf(facesOf(ends)).y).toEqual([10, 20]);
      expect(boxOf(facesOf(right)).x).toEqual([30, 30]);
      expect(facesOf(first)).toHaveLength(1);
      expect(facesOf(bottom)).toHaveLength(3);
      expect(totalArea(facesOf(bottom))).toBeCloseTo(500, 6);
    });
  });

  describe("of a solid", () => {
    it("names every face of each half", () => {
      box();
      const sp = split("yz") as unknown as Split;
      const front = sp.front(), back = sp.back(), all = sp.faces();

      render();

      const [plusX, minusX] = sp.getShapes();
      expect(isWhole(facesOf(front), plusX)).toBe(true);
      expect(isWhole(facesOf(back), minusX)).toBe(true);
      expect(facesOf(front)).toHaveLength(6);
      expect(facesOf(all)).toHaveLength(12);
    });
  });

  describe("given to a later feature", () => {
    it("thickens the one piece named, the other staying with the split", () => {
      const w = wall();
      const sp = split(ringOn(w), w) as unknown as Split;
      const t = asObject(thicken(2, sp.back()));

      render();

      expect(errorOf(t)).toBeNull();
      expectSoundSolid(t.getShapes()[0], DISC * 2, 2);
      // The disc is used up; the wall with the hole stays the split's.
      expect(sp.getShapes()).toHaveLength(1);
      expect(area(sp.getShapes()[0])).toBeCloseTo(60 * 30 - DISC, 4);
    });

    it("still names the other piece after a later feature took one", () => {
      const w = wall();
      const sp = split(ringOn(w), w) as unknown as Split;
      thicken(2, sp.back());
      const rest = asObject(offset(1, sp.front()));

      render();

      expect(errorOf(rest)).toBeNull();
      expect(totalArea(rest.getShapes())).toBeCloseTo(60 * 30 - DISC, 3);
      expect(sp.getShapes()).toHaveLength(1);
    });
  });

  describe("as the cut of a later split", () => {
    /**
     * A flat panel on x from -30 to 30 in the plane y = 0, split at x = 0,
     * and two walls standing across that plane: one at x = 15, where the
     * front piece reaches, one at x = -15, where only the back piece does.
     */
    function panelAndWalls() {
      const panel = wall();
      const sp = split("yz", panel) as unknown as Split;
      const near = asObject(extrude(20, segs([[[15, -20], [15, 20]]])).surface());
      const far = asObject(extrude(20, segs([[[-15, -20], [-15, 20]]])).surface());
      return { sp, near, far };
    }

    it("cuts with a flat piece as it is, only where it reaches", () => {
      const { sp, near, far } = panelAndWalls();
      const cut = split(sp.front(), near, far) as unknown as Split;

      render();

      expect(errorOf(cut)).toBeNull();
      expect(cut.getCutKind()).toBe('surface');
      expect(cut.getShapes()).toHaveLength(2);
      expect(cut.getShapes().map(piece => boxOf([piece]).x)).toEqual([[15, 15], [15, 15]]);
      // The wall the piece does not reach is untouched.
      expect(far.getShapes()).toHaveLength(1);
    });

    it("keeps reading a selection of the same flat faces as their whole plane", () => {
      const { far } = panelAndWalls();
      const cut = split(select(face().onPlane("xz")), far) as unknown as Split;

      render();

      expect(errorOf(cut)).toBeNull();
      expect(cut.getCutKind()).toBe('plane');
      expect(cut.getShapes()).toHaveLength(2);
    });

    it("previews a pick of a whole flat piece as that piece, not its plane", () => {
      const { sp, near, far } = panelAndWalls();
      locatedIn(FILE, near, 7);
      locatedIn(FILE, far, 8);
      const scene = render();
      const piece = sp.getShapes()[0];
      const pick = { kind: 'face' as const, shapeId: piece.id, index: 0 };

      const result = buildFeatureGhost(scene, {
        feature: 'split', keep: 'both', targets: [{ filePath: FILE, line: 7 }, { filePath: FILE, line: 8 }], cut: [pick],
      }, DEFAULT_MESH_CONFIG);

      expect(result.ok).toBe(true);
      if (result.ok) {
        // The cut drawn (the piece itself), then the near wall's two pieces; the far wall is not divided.
        expect(result.solids.map(solid => solid.kind)).toEqual([undefined, 'surface', 'surface']);
        expect(ghostBox({ ok: true, solids: [result.solids[0]] })).toEqual({ x: [0, 30], y: [0, 0], z: [0, 30] });
      }
    });
  });

  describe("repeated", () => {
    it("names each instance's own pieces through instance(k)", () => {
      // The original cuts the wall at x = 10; its mirror image cuts what the
      // original left at x = -10, its front the image of the original's (-x).
      const w = wall();
      const sp = split(plane("yz", 10), w);
      const r = repeat("mirror", "yz", sp) as unknown as RepeatBase;
      const theirs = (r as unknown as { instance(k: number): Split }).instance(1);
      const back = theirs.back(), first = theirs.front(0);
      const t = asObject(thicken(1, theirs.back()).new());

      render();

      expect(boxOf(facesOf(back))).toEqual({ x: [-10, 10], y: [0, 0], z: [0, 30] });
      expect(boxOf(facesOf(first)).x).toEqual([-30, -10]);
      expect(errorOf(t)).toBeNull();
      expect(boxOf(t.getShapes()).x).toEqual([-10, 10]);
    });
  });
});
