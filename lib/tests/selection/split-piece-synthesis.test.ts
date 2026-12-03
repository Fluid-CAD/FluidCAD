import { describe, it, expect } from "vitest";
import { setupOC, render } from "../setup.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import plane from "../../core/plane.js";
import split from "../../core/split.js";
import thicken from "../../core/thicken.js";
import { arc, circle, project } from "../../core/2d/index.js";
import { SceneObject } from "../../common/scene-object.js";
import type { Shape } from "../../common/shape.js";
import type { BodyShape } from "../../common/body-shape.js";
import { Split } from "../../features/split.js";
import { synthesizeApplyFeature } from "../../selection/explain.js";
import { resolveFeatureSources } from "../../selection/feature-sources.js";
import type { PickRef } from "../../selection/types.js";
import { testRect } from "../helpers/profiles.js";
import { area, asObject, errorOf, locatedIn, segs } from "../helpers/swept-surfaces.js";

const FILE = "/ws/model.fluid.js";
const located = <T>(value: T, line: number) => locatedIn(FILE, value, line);

/** Every face of `body`, as viewport picks. */
const picksOf = (body: Shape): PickRef[] =>
  (body as BodyShape).getFaces().map((_, index) => ({ shapeId: body.id, sub: { type: 'face', index } }));

/** The argument text the synthesis writes for picks in a row of `feature`. */
function argsFor(scene: ReturnType<typeof render>, picks: PickRef[], feature: 'thicken' | 'offset-surface'): string {
  const result = synthesizeApplyFeature(scene, picks, feature, 2);
  if (result.ok === false) {
    throw new Error(result.reason);
  }
  return result.args;
}

/**
 * The owner's model: a wall, a ring drawn in front of it thrown onto it,
 * and the split of the wall along the ring — a disc and the wall with a
 * hole. `withThicken` thickens the side `withThicken` names, at line 6.
 */
function ringModel(withThicken?: 'front' | 'back'): { sp: Split; thick: SceneObject | null } {
  const w = located(asObject(extrude(30, segs([[[-30, 0], [30, 0]]])).surface()), 2);
  const ring = located(asObject(sketch(plane("xz", -20), () => {
    circle([0, 15], 24);
  })), 3);
  const c = located(asObject(project(ring, w)), 4);
  const sp = located(split(c, w) as unknown as Split, 5);
  const thick = withThicken ? located(asObject(thicken(2, sp[withThicken]())), 6) : null;
  return { sp, thick };
}

const bySize = (shapes: Shape[]) => shapes.slice().sort((a, b) => area(a) - area(b));

describe("a pick of one piece of a split", () => {
  setupOC();

  it("names the disc and the wall with a hole each by its side, never by a scene-wide select()", () => {
    const { sp } = ringModel();
    const scene = render();

    const [disc, holed] = bySize(sp.getShapes());
    // The ring is seen along its projection, as its sketch is: its inside is the back.
    expect(argsFor(scene, picksOf(disc), "thicken")).toBe("sp.back()");
    expect(argsFor(scene, picksOf(holed), "thicken")).toBe("sp.front()");
  });

  it("thickens that piece alone when written as synthesized", () => {
    const { sp, thick } = ringModel('back');
    render();

    expect(errorOf(thick)).toBeNull();
    expect(thick!.getShapes()).toHaveLength(1);
    expect(sp.getShapes()).toHaveLength(1);
    expect(area(sp.getShapes()[0])).toBeCloseTo(60 * 30 - Math.PI * 144, 4);
  });

  it("narrows a side holding several pieces to the one picked", () => {
    // A U of three walls cut at y = 10: its bottom on the front, the two
    // arms' ends behind.
    const u = located(asObject(extrude(10, segs([[[0, 20], [0, 0]], [[0, 0], [30, 0]], [[30, 0], [30, 20]]])).surface()), 2);
    const sp = located(split(plane("xz", -10), u) as unknown as Split, 3);
    const scene = render();

    const [left, right] = sp.getShapes().filter(piece => area(piece) < 101)
      .sort((a, b) => (a as BodyShape).getFaces()[0].center().x - (b as BodyShape).getFaces()[0].center().x);
    expect(argsFor(scene, picksOf(left), "thicken")).toBe("sp.back(face().onPlane('yz'))");
    expect(argsFor(scene, picksOf(right), "thicken")).toBe("sp.back(face().farthest('x'))");
  });

  it("names every face of a solid half by its side, its untouched faces included", () => {
    sketch("xy", () => {
      testRect(40, 30, { at: [-20, -15] });
    });
    located(asObject(extrude(10).new()), 2);
    const sp = located(split("yz") as unknown as Split, 3);
    const scene = render();

    const [plusX, minusX] = sp.getShapes();
    expect(argsFor(scene, picksOf(plusX), "offset-surface")).toBe("sp.front()");
    expect(argsFor(scene, picksOf(minusX), "offset-surface")).toBe("sp.back()");
  });

  describe("as a split's cut", () => {
    /** A flat panel split at x = 0 (line 3), and an arc wall split at x = 0 (line 5). */
    function pieces() {
      const panel = located(asObject(extrude(30, segs([[[-30, 0], [30, 0]]])).surface()), 2);
      const flat = located(split("yz", panel) as unknown as Split, 3);
      const arcWall = located(asObject(extrude(30, sketch("xy", () => {
        arc([20, 40], [-20, 40], [0, 40]);
      })).surface()), 4);
      const curved = located(split("yz", arcWall) as unknown as Split, 5);
      return { flat, curved };
    }
    /** A synthesis whose producer probe refuses to bind a split statement. */
    const noSplits = { bindable: ({ featureType }: { featureType: string }) => featureType !== 'split' };

    it("writes a whole flat piece through its side", () => {
      const { flat } = pieces();
      const scene = render();

      const result = synthesizeApplyFeature(scene, picksOf(flat.getShapes()[0]), "split");
      expect(result.ok && result.args).toBe("sp.front()");
    });

    it("refuses a whole flat piece it could only write as a selection of its faces, which would cut with their plane", () => {
      const { flat } = pieces();
      const scene = render();
      const picks = picksOf(flat.getShapes()[0]);

      const result = synthesizeApplyFeature(scene, picks, "split", undefined, [], noSplits);
      expect(result).toEqual({
        ok: false,
        reason: "split: that flat surface can only be written here as a selection of its faces, which a split reads as the whole plane "
          + "they lie on — cut with the surface by its own statement, or with its split's front() or back()",
        pick: picks[0],
      });
    });

    it("writes a curved piece as a selection when it must: its faces are no plane", () => {
      const { curved } = pieces();
      const scene = render();

      const result = synthesizeApplyFeature(scene, picksOf(curved.getShapes()[0]), "split", undefined, [], noSplits);
      expect(result.ok && result.args).toMatch(/^select\(face\(\)/);
    });
  });

  it("is reopened by the edit dialog's sources as the piece's faces, on the piece", () => {
    const { sp, thick } = ringModel('back');
    const scene = render();
    const index = scene.getAllSceneObjects().indexOf(thick!);

    const result = resolveFeatureSources(scene, { index, type: "thicken", line: 6, column: 0 });
    // Before the thicken the split holds the disc, the piece it used up: the
    // slot names the disc's one face, on the disc.
    const disc = sp.getRemovedShapes().find(record => record.removedBy === thick)!.shape;
    expect(area(disc)).toBeCloseTo(Math.PI * 144, 4);
    expect(result).toEqual({
      ok: true,
      feature: 'thicken',
      surfaces: [{ kind: 'entities', entities: [{ shapeId: disc.id, sub: { type: 'face', index: 0 } }] }],
      scope: [],
    });
  });
});
