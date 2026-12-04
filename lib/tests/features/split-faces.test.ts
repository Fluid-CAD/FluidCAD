import { describe, it, expect } from "vitest";
import { setupOC, render } from "../setup.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import plane from "../../core/plane.js";
import select from "../../core/select.js";
import split from "../../core/split.js";
import color from "../../core/color.js";
import revolve from "../../core/revolve.js";
import loft from "../../core/loft.js";
import fill from "../../core/fill.js";
import fuse from "../../core/fuse.js";
import { circle, ellipse, line, project, spline } from "../../core/2d/index.js";
import { face } from "../../filters/index.js";
import { Split } from "../../features/split.js";
import { LazySelectionSceneObject } from "../../features/lazy-scene-object.js";
import { SceneObject } from "../../common/scene-object.js";
import { Sheet } from "../../common/sheet.js";
import { Solid } from "../../common/solid.js";
import type { Shape } from "../../common/shape.js";
import { DEFAULT_MESH_CONFIG } from "../../oc/mesh.js";
import { heldBodiesOf, liveBodiesOf } from "../../helpers/live-solids.js";
import { buildFeatureGhost, type SplitGhostRequest } from "../../rendering/feature-ghost.js";
import { resolveFeatureSources } from "../../selection/feature-sources.js";
import { synthesizeApplyFeature } from "../../selection/explain.js";
import type { Scene } from "../../rendering/scene.js";
import type { IExtrude } from "../../core/interfaces.js";
import { testRect } from "../helpers/profiles.js";
import { expectSoundSolid } from "../helpers/sound-solids.js";
import { area, asObject, boxOf, errorOf, locatedIn, refusal, segs } from "../helpers/swept-surfaces.js";
import { faceColorsOf } from "../utils.js";

const FILE = "/tmp/split-faces-test.fluid.js";
const located = <T>(value: T, line: number) => locatedIn(FILE, value, line);

/** A block: the extrude that built it, read as the object it is. */
type Block = SceneObject & Pick<IExtrude, 'endFaces'>;

/** A 40 × 30 × 10 box centred on the origin in x and y, its top (end) face at z = 10. */
function box(): Block {
  sketch("xy", () => {
    testRect(40, 30, { at: [-20, -15] });
  });
  return extrude(10).new() as unknown as Block;
}

/** A rod of radius 10 about (100, 0), 30 tall: its side one cylindrical face, its seam on the +x side. */
function rod(): SceneObject & Pick<IExtrude, 'sideFaces'> {
  sketch("xy", () => {
    circle([100, 0], 20);
  });
  return extrude(30).new() as unknown as SceneObject & Pick<IExtrude, 'sideFaces'>;
}
const ROD = Math.PI * 100 * 30;

/** A 40 × 20 wall standing on XY along y = `y`, x from -20 to 20, 20 tall. */
const wall = (y = 0) => asObject(extrude(20, segs([[[-20, y], [20, y]]])).surface());

/** A 40 × 20 wall standing on XY along x = `x`, y from -20 to 20, 20 tall. */
const crossWall = (x = 0) => asObject(extrude(20, segs([[[x, -20], [x, 20]]])).surface());

/** An L of two walls 10 tall, standing from z = `z`: along y = 0 from x 0 to 20, then along x = 20 to y = 20. */
const ell = (z = 0) => asObject(extrude(10, segs([[[0, 0], [20, 0]], [[20, 0], [20, 20]]], plane("xy", z))).surface());

/** A U of three walls 10 tall: x = 0 and x = 30 from y 0 to 20, joined along y = 0. */
const you = () => asObject(extrude(10, segs([[[0, 20], [0, 0]], [[0, 0], [30, 0]], [[30, 0], [30, 20]]])).surface());

/** The faces a selection resolves to, read once the scene is built. */
function facesOf(selection: unknown): Shape[] {
  LazySelectionSceneObject.resolveReachable(asObject(selection));
  return asObject(selection).getShapes();
}
const sheetsOf = (obj: unknown) => asObject(obj).getShapes().filter((shape): shape is Sheet => shape instanceof Sheet);
const totalArea = (shapes: Shape[]) => shapes.reduce((sum, shape) => sum + area(shape), 0);
const surfacesIn = (scene: Scene) => heldBodiesOf(scene.getSceneObjects()).map(({ body }) => body).filter(body => body instanceof Sheet);
const ghost = (scene: Scene, request: Omit<SplitGhostRequest, 'feature'>) =>
  buildFeatureGhost(scene, { feature: 'split', ...request }, DEFAULT_MESH_CONFIG);

describe("split of faces", () => {
  setupOC();

  describe("of a solid", () => {
    it("divides the named face in place: one sound solid with one face more, its colour on both pieces, a later selection reading both", () => {
      const b = box();
      color("red", b.endFaces());
      const sp = split("yz", b.endFaces()) as unknown as Split;
      const tops = select(face().onPlane("xy", 10));
      const front = sp.front(), back = sp.back(), all = sp.faces();

      const scene = render();

      expect(errorOf(sp)).toBeNull();
      expect(sp.getMode()).toBe('face');
      expect(sp.getShapes()).toHaveLength(1);
      const solid = sp.getShapes()[0] as Solid;
      expectSoundSolid(solid, 40 * 30 * 10, 6);
      expect(solid.getFaces()).toHaveLength(7);
      // The extrude lost its solid to the split, and its variable leads there.
      expect(b.getShapes()).toHaveLength(0);
      expect(liveBodiesOf(b).map(({ body }) => body)).toEqual([solid]);
      // Both pieces of the painted top are red; no other face is.
      const painted = [...faceColorsOf(scene, solid).entries()];
      expect(painted.map(([, value]) => value)).toEqual(["#ff0000", "#ff0000"]);
      expect(boxOf(painted.map(([f]) => f)).z).toEqual([10, 10]);
      expect(facesOf(tops)).toHaveLength(2);
      // The front is the +x side, the YZ plane's normal.
      expect(boxOf(facesOf(front))).toEqual({ x: [0, 20], y: [-15, 15], z: [10, 10] });
      expect(boxOf(facesOf(back)).x).toEqual([-20, 0]);
      expect(facesOf(all)).toHaveLength(2);
    });

    it("builds on the divided faces: a face of one side extruded adds over that half only", () => {
      const b = box();
      const sp = split("yz", b.endFaces()) as unknown as Split;
      const boss = asObject(extrude(5, sp.front()));

      render();

      expect(errorOf(boss)).toBeNull();
      const [solid] = heldBodiesOf([boss]).map(({ body }) => body);
      expectSoundSolid(solid, 40 * 30 * 10 + 20 * 30 * 5, 4);
    });

    it("divides a face along a curve thrown onto it: a disc and the face round it, the solid one", () => {
      const b = box();
      const ring = sketch(plane("xy", 30), () => {
        circle([0, 0], 10);
      });
      const pc = asObject(project(ring, b.endFaces()));
      const sp = split(pc, b.endFaces()) as unknown as Split;

      render();

      expect(errorOf(sp)).toBeNull();
      expect(sp.getCutKind()).toBe('curve');
      const solid = sp.getShapes()[0] as Solid;
      expectSoundSolid(solid, 40 * 30 * 10, 6);
      expect(solid.getFaces()).toHaveLength(7);
      const areas = facesOf(sp.faces()).map(area).sort((x, y) => x - y);
      expect(areas[0]).toBeCloseTo(Math.PI * 25, 4);
      expect(areas[1]).toBeCloseTo(1200 - Math.PI * 25, 4);
      // The ring runs counter-clockwise seen from above, the top's outer side: the disc is behind it.
      expect(facesOf(sp.front()).map(area)).toEqual([expect.closeTo(1200 - Math.PI * 25, 4)]);
      expect(facesOf(sp.back()).map(area)).toEqual([expect.closeTo(Math.PI * 25, 4)]);
    });

    it("divides only the faces named with a surface crossing more of the solid, which stays on screen", () => {
      const b = box();
      const blade = crossWall(5);
      const sp = split(blade, b.endFaces()) as unknown as Split;

      const scene = render();

      expect(errorOf(sp)).toBeNull();
      expect(sp.getCutKind()).toBe('surface');
      const solid = sp.getShapes()[0] as Solid;
      // The blade crosses the top and the two long sides: only the top is divided.
      expect(solid.getFaces()).toHaveLength(7);
      expect(facesOf(sp.faces()).map(f => boxOf([f]).x).sort((p, q) => p[0] - q[0])).toEqual([[-20, 5], [5, 20]]);
      expect(sheetsOf(blade)).toHaveLength(1);
      expect(surfacesIn(scene)).toHaveLength(1);
    });

    it("refuses a side kept on a solid's faces, leaving the solid as it is", () => {
      const b = box();
      const sp = split("yz", b.endFaces()).keep('front') as unknown as Split;

      render();

      expect(errorOf(sp)).toBe(refusal(
        "split: .keep('front') would remove faces of a solid, which would open it.",
        "Leave .keep() out to divide the solid's faces in place, or split the solid itself — split(cut, solid).keep('front') — to cut it.",
      ));
      expect(b.getShapes()).toHaveLength(1);
      expect((b.getShapes()[0] as Solid).getFaces()).toHaveLength(6);
    });

    it("warns, and leaves the solid as it is, when the cut misses the faces named", () => {
      const b = box();
      const sp = split(plane("yz", 100), b.endFaces()) as unknown as Split;

      render();

      expect(errorOf(sp)).toBeNull();
      expect(sp.getWarnings()).toEqual([Split.NOT_DIVIDED]);
      expect(b.getShapes()).toHaveLength(1);
      expect(facesOf(sp.faces())).toEqual([]);
    });
  });

  describe("of a surface", () => {
    it("divides a surface named whole into the surfaces either side", () => {
      const w = wall();
      const sp = split("yz", w) as unknown as Split;

      render();

      expect(sp.getMode()).toBe('face');
      expect(sheetsOf(sp).map(sheet => boxOf([sheet]).x)).toEqual([[0, 20], [-20, 0]]);
    });

    it("divides only the faces named: the U's left arm falls apart, its right arm stays whole", () => {
      const u = you();
      const sp = split(plane("xz", -10), select(face().onPlane("yz"))) as unknown as Split;

      render();

      expect(errorOf(sp)).toBeNull();
      const pieces = sheetsOf(sp).slice().sort((p, q) => area(p) - area(q));
      expect(pieces).toHaveLength(2);
      // The arm's free end, alone; the rest — the bottom, the right arm whole, the arm's lower half.
      expect(boxOf([pieces[0]])).toEqual({ x: [0, 0], y: [10, 20], z: [0, 10] });
      expect(pieces[1].getFaces()).toHaveLength(3);
      expect(boxOf([pieces[1]]).y).toEqual([0, 20]);
      expect(totalArea(pieces)).toBeCloseTo(700, 6);
      expect(u.getShapes()).toHaveLength(0);
      // Only the arm's two pieces are named; the right arm is no piece of a target.
      expect(facesOf(sp.faces())).toHaveLength(2);
    });

    it("stays one surface, its face divided, where the cut does not part it", () => {
      const l = ell();
      const sp = split(plane("xy", 5), select(face().onPlane("xz"))) as unknown as Split;

      render();

      expect(errorOf(sp)).toBeNull();
      expect(sp.getWarnings()).toEqual([]);
      const [sheet] = sheetsOf(sp);
      expect(sheetsOf(sp)).toHaveLength(1);
      expect(sheet.getFaces()).toHaveLength(3);
      expect(area(sheet)).toBeCloseTo(400, 6);
      expect(liveBodiesOf(l).map(({ body }) => body)).toEqual([sheet]);
      // The front is above z = 5, the XY plane's normal side.
      expect(boxOf(facesOf(sp.front()))).toEqual({ x: [0, 20], y: [0, 0], z: [5, 10] });
      expect(boxOf(facesOf(sp.back())).z).toEqual([0, 5]);
    });

    it("trims: .keep('front') removes the target face's piece behind the cut, the rest staying one surface", () => {
      ell();
      const sp = split(plane("xy", 5), select(face().onPlane("xz"))).keep('front') as unknown as Split;

      render();

      expect(errorOf(sp)).toBeNull();
      const [sheet] = sheetsOf(sp);
      expect(sheetsOf(sp)).toHaveLength(1);
      expect(sheet.getFaces()).toHaveLength(2);
      expect(area(sheet)).toBeCloseTo(300, 6);
      expect(boxOf(facesOf(sp.front())).z).toEqual([5, 10]);
      expect(facesOf(sp.back())).toEqual([]);
    });

    it("trims where the division parts the surface: .keep('front') drops the arm's free end, .keep('back') its lower half", () => {
      // The plane faces -y: the arm's lower half is its front.
      you();
      const front = split(plane("xz", -10), select(face().onPlane("yz"))).keep('front') as unknown as Split;

      render();

      expect(errorOf(front)).toBeNull();
      expect(sheetsOf(front)).toHaveLength(1);
      expect(sheetsOf(front)[0].getFaces()).toHaveLength(3);
      expect(area(sheetsOf(front)[0])).toBeCloseTo(600, 6);
      expect(boxOf(facesOf(front.front()))).toEqual({ x: [0, 0], y: [0, 10], z: [0, 10] });
    });

    it("regroups what a trim leaves: dropping the arm's lower half leaves its free end apart", () => {
      you();
      const back = split(plane("xz", -10), select(face().onPlane("yz"))).keep('back') as unknown as Split;

      render();

      expect(errorOf(back)).toBeNull();
      const pieces = sheetsOf(back).slice().sort((p, q) => area(p) - area(q));
      expect(pieces.map(area)).toEqual([100, 500].map(value => expect.closeTo(value, 6)));
      expect(boxOf([pieces[0]])).toEqual({ x: [0, 0], y: [10, 20], z: [0, 10] });
      expect(facesOf(back.back())).toHaveLength(1);
    });
  });

  describe("keep", () => {
    it("builds the same from .keep() and the deprecated options object", () => {
      const chained = split("yz", wall(0)).keep('front') as unknown as Split;
      const object = split("yz", { keep: 'front' }, wall(50)) as unknown as Split;
      const both = split("yz", { keep: 'back' }, wall(100)).keep('back') as unknown as Split;

      render();

      expect(chained.getKeep()).toBe('front');
      expect(object.getKeep()).toBe('front');
      expect(sheetsOf(chained).map(sheet => boxOf([sheet]).x)).toEqual([[0, 20]]);
      expect(sheetsOf(object).map(sheet => boxOf([sheet]).x)).toEqual([[0, 20]]);
      expect(sheetsOf(both).map(sheet => boxOf([sheet]).x)).toEqual([[-20, 0]]);
      expect(chained.serialize()).toMatchObject({ keep: 'front', mode: 'face' });
    });

    it("refuses two different sides through both forms, and a side outside the set", () => {
      const w = wall();
      expect(() => split("yz", { keep: 'front' }, w).keep('back')).toThrow(
        "split: keep is given twice, { keep: 'front' } and .keep('back') — give it once, as .keep('back').",
      );
      expect(() => split("yz", w).keep('top' as never)).toThrow("split: .keep() takes 'both', 'front' or 'back' (got \"top\").");
    });

    it("keeps the solid's pieces on one side when it cuts solids", () => {
      box();
      const sp = split("yz").keep('back') as unknown as Split;

      render();

      expect(sp.getMode()).toBe('solid');
      expect(sp.getShapes()).toHaveLength(1);
      expect(boxOf(sp.getShapes()).x).toEqual([-20, 0]);
    });
  });

  describe("targets", () => {
    it("refuses solids mixed with faces or surfaces", () => {
      const b = box();
      const w = wall(50);
      const sp = split("yz", b, w) as unknown as Split;

      render();

      expect(errorOf(sp)).toBe(refusal(
        "split: the targets mix solids with faces or surfaces.",
        "A split cuts solids, or divides faces: split the solids and the faces in two split() statements.",
      ));
      expect(b.getShapes()).toHaveLength(1);
      expect(sheetsOf(w)).toHaveLength(1);
    });

    it("refuses a target holding neither a body nor a face", () => {
      const w = wall();
      const ring = sketch(plane("xz", -30), () => {
        circle([0, 10], 8);
      });
      const pc = asObject(project(ring, w));
      const sp = split("yz", pc) as unknown as Split;

      render();

      expect(errorOf(sp)).toBe(refusal("split: target 1 holds no solid, surface or face.", "Name the solids to cut, or the faces or surfaces to divide."));
    });

    it("reads a face selection of a surface and the surface whole alike", () => {
      const w = wall();
      const sp = split("yz", select(face().onPlane("xz"))) as unknown as Split;

      render();

      expect(errorOf(sp)).toBeNull();
      expect(sheetsOf(sp)).toHaveLength(2);
      expect(w.getShapes()).toHaveLength(0);
    });
  });

  describe("its preview", () => {
    it("draws the division on a solid's face, picked on the solid, as lines over the cut", () => {
      const b = box();
      const scene = render();
      const solid = b.getShapes()[0] as Solid;
      const top = solid.getFaces().findIndex(f => boxOf([f]).z[0] === 10);

      const result = ghost(scene, { keep: 'both', targets: [{ kind: 'face', shapeId: solid.id, index: top }], plane: { kind: 'standard', plane: 'yz' } });

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.solids.map(entry => entry.kind)).toEqual([undefined, 'wire']);
        expect(result.solids[0].plane?.normal).toEqual({ x: 1, y: 0, z: 0 });
        expect(result.warnings).toBeUndefined();
      }
    });

    it("draws a trimmed surface's pieces, the dropped face red", () => {
      located(ell(-5), 2);
      located(select(face().onPlane("xz")), 3);
      const scene = render();

      const result = ghost(scene, { keep: 'front', targets: [{ filePath: FILE, line: 3 }], plane: { kind: 'standard', plane: 'xy' } });

      expect(result.ok && result.solids.map(entry => entry.kind)).toEqual([undefined, 'surface', 'remove']);
    });

    it("says the build's refusals: a side kept on a solid's faces, solids mixed with faces", () => {
      const b = located(box(), 3);
      located(wall(50), 5);
      const scene = render();
      const solid = b.getShapes()[0] as Solid;

      const kept = ghost(scene, { keep: 'back', targets: [{ kind: 'face', shapeId: solid.id, index: 0 }], plane: { kind: 'standard', plane: 'yz' } });
      expect(kept).toEqual({ ok: false, surface: true, reason: "split: .keep('back') would remove faces of a solid, which would open it." });

      const mixed = ghost(scene, { keep: 'both', targets: [{ filePath: FILE, line: 3 }, { filePath: FILE, line: 5 }], plane: { kind: 'standard', plane: 'yz' } });
      expect(mixed).toEqual({ ok: false, surface: true, reason: "split: the targets mix solids with faces or surfaces." });
    });

    it("warns when the cut divides none of the faces", () => {
      const b = box();
      const scene = render();
      const solid = b.getShapes()[0] as Solid;

      const result = ghost(scene, { keep: 'both', targets: [{ kind: 'face', shapeId: solid.id, index: 0 }], plane: { kind: 'standard', plane: 'xy' } });

      expect(result.ok && result.warnings).toEqual([Split.NOT_DIVIDED]);
    });
  });

  describe("its edit dialog's sources", () => {
    it("says the mode, names face targets as faces and surfaces as statements, and reads keep from either form", () => {
      const b = located(box(), 2);
      const top = b.endFaces();
      located(top as unknown as SceneObject, 3);
      const w = located(wall(50), 4);
      const onFaces = located(split("yz", top), 5);
      const onSurface = located(split("yz", { keep: 'back' }, w), 6);
      const onSolids = located(split("xz").keep('front'), 7);
      const scene = render();
      expect([onFaces, onSurface, onSolids].map(errorOf)).toEqual([null, null, null]);

      const sources = (feature: unknown, line: number) =>
        resolveFeatureSources(scene, { index: scene.getAllSceneObjects().indexOf(asObject(feature)), type: "split", line, column: 0 });

      expect(sources(onFaces, 5)).toMatchObject({ ok: true, feature: 'split', mode: 'face', targets: [{ kind: 'entities' }], cutKind: 'plane', keep: 'both' });
      expect(sources(onSurface, 6)).toMatchObject({ ok: true, mode: 'face', targets: [{ kind: 'sketch', filePath: FILE, line: 4 }], keep: 'back' });
      expect(sources(onSolids, 7)).toMatchObject({ ok: true, mode: 'solid', targets: [], keep: 'front' });
    });
  });

  describe("whole bodies", () => {
    /** Whether each of `sp`'s buckets — front, back, faces — lists whole bodies, as its accessors read them. */
    const whole = (sp: Split) => [sp.front(), sp.back(), sp.faces()].map(sel => (sel as unknown as LazySelectionSceneObject).namesWholeBodies);

    it("reads a divided face of a solid, given as a cut, as the plane it lies on, as any planar face selection of a solid", () => {
      const b = box();
      sketch("xy", () => {
        testRect(20, 20, { at: [100, -10] });
      });
      const o = asObject(extrude(20).new());
      const sp = split("yz", b.endFaces()) as unknown as Split;
      const cut = split(sp.front(), o) as unknown as Split;

      render();

      expect(errorOf(cut)).toBeNull();
      expect(cut.getCutKind()).toBe('plane');
      expect(cut.getShapes().map(piece => boxOf([piece]).z)).toEqual([[10, 20], [0, 10]]);
      expect(whole(sp)).toEqual([false, false, false]);
      expect(sp.bucketDefs('face').map(def => def.bodies)).toEqual([false, false, false]);
    });

    it("still reads a piece of a surface split whole, given as a cut, as that piece as it is", () => {
      const w = wall();
      const sp = split("yz", w) as unknown as Split;
      const blade = crossWall(10);
      const cut = split(sp.front(), blade) as unknown as Split;

      render();

      expect(errorOf(cut)).toBeNull();
      expect(cut.getCutKind()).toBe('surface');
      expect(whole(sp)).toEqual([true, true, true]);
    });

    it("lists whole bodies only where its build made them: a solid's pieces, never some faces of a surface", () => {
      box();
      const solids = split("xz") as unknown as Split;
      ell(100);
      const ellFaces = split(plane("xy", 105), select(face().onPlane("xz"))) as unknown as Split;
      you();
      const uFaces = split(plane("xz", -10), select(face().onPlane("yz", 0))) as unknown as Split;

      render();

      expect([solids, ellFaces, uFaces].map(errorOf)).toEqual([null, null, null]);
      expect(whole(solids)).toEqual([true, true, true]);
      // The L stays one surface: none of its faces' pieces is a whole surface.
      expect(whole(ellFaces)).toEqual([false, false, false]);
      // The U's free end falls apart alone, behind the cut; its front is part of the rest.
      expect(whole(uFaces)).toEqual([false, true, false]);
    });

    it("synthesizes a pick of a solid's divided face through its side, as a face it reads as its plane", () => {
      const b = located(box(), 2);
      const sp = located(split("yz", b.endFaces()) as unknown as Split, 3);
      const scene = render();

      const solid = sp.getShapes()[0] as Solid;
      const plusX = solid.getFaces().findIndex(f => boxOf([f]).z[0] === 10 && boxOf([f]).x[0] === 0);
      const result = synthesizeApplyFeature(scene, [{ shapeId: solid.id, sub: { type: 'face', index: plusX } }], "split");

      expect(result.ok && result.args).toBe("sp.front()");
    });

    it("synthesizes a pick of a whole piece of a surface split whole through its side", () => {
      const w = located(wall(), 2);
      const sp = located(split("yz", w) as unknown as Split, 3);
      const scene = render();

      const [front, back] = sp.getShapes();
      const pick = (piece: Shape) => synthesizeApplyFeature(scene, [{ shapeId: piece.id, sub: { type: 'face', index: 0 } }], "split");

      expect([pick(front), pick(back)].map(result => result.ok && result.args)).toEqual(["sp.front()", "sp.back()"]);
    });
  });

  describe("seam fragments", () => {
    const faceCount = (shape: Shape) => (shape as Solid | Sheet).getFaces().length;

    it("merges back what a cut through a rod's axis left of its side at the seam: four faces, sound, the colour on both halves", () => {
      const r = rod();
      color("red", r.sideFaces());
      const sp = split(plane("yz", 100), r.sideFaces()) as unknown as Split;

      const scene = render();

      expect(errorOf(sp)).toBeNull();
      const [solid] = sp.getShapes() as Solid[];
      expectSoundSolid(solid, ROD, 6);
      // Top, bottom and the two halves of the side — not the seam's fragments of the +x half.
      expect(solid.getFaces()).toHaveLength(4);
      expect([...faceColorsOf(scene, solid).values()]).toEqual(["#ff0000", "#ff0000"]);
      expect([sp.front(), sp.back()].map(sel => facesOf(sel).length)).toEqual([1, 1]);
      expect(boxOf(facesOf(sp.front())).x).toEqual([100, 110]);
    });

    it("leaves a division the faces already had: a rod's side in bands, then cut across, merges at the seam only", () => {
      const r = rod();
      const bands = split(plane("xy", 15), r.sideFaces()) as unknown as Split;
      const sp = split(plane("yz", 100), bands.faces()) as unknown as Split;

      render();

      expect(errorOf(sp)).toBeNull();
      const [solid] = sp.getShapes() as Solid[];
      expectSoundSolid(solid, ROD, 6);
      expect(solid.getFaces()).toHaveLength(6);
      expect([sp.front(), sp.back()].map(sel => facesOf(sel).length)).toEqual([2, 2]);
    });

    it("has nothing to merge where the cut runs along the seam or across it", () => {
      const along = rod();
      const onSeam = split(plane("xz", 0), along.sideFaces()) as unknown as Split;
      render();
      expect(faceCount(onSeam.getShapes()[0])).toBe(4);
    });

    it("merges a tube split whole across its seam into one face a half, and what a trim keeps", () => {
      const tube = () => asObject(extrude(20, sketch("xy", () => {
        circle([0, 0], 20);
      })).surface());
      const both = split(plane("yz", 0), tube()) as unknown as Split;
      const front = split(plane("yz", 0), tube()).keep('front') as unknown as Split;

      render();

      expect(sheetsOf(both).map(faceCount)).toEqual([1, 1]);
      expect(sheetsOf(front).map(faceCount)).toEqual([1]);
      expect(area(sheetsOf(front)[0])).toBeCloseTo(Math.PI * 20 * 20 / 2, 6);
      expect(boxOf(sheetsOf(front)).x).toEqual([0, 10]);
    });

    it("merges the wall of a revolved cup named alone, its floor ring left as it is", () => {
      sketch("xz", () => {
        line([10, 0], [10, 20]);
        line([10, 20], [20, 20]);
      });
      revolve("z").surface();
      const sp = split(plane("yz", 0), select(face().cylinder())) as unknown as Split;

      render();

      expect(errorOf(sp)).toBeNull();
      expect(sheetsOf(sp).map(faceCount)).toEqual([3]);
      expect(area(sheetsOf(sp)[0])).toBeCloseTo(Math.PI * 20 * 20 + Math.PI * (400 - 100), 6);
      expect([sp.front(), sp.back()].map(sel => facesOf(sel).length)).toEqual([1, 1]);
    });

    it("previews a surface merged as the apply makes it", () => {
      located(asObject(extrude(20, sketch("xy", () => {
        circle([0, 0], 20);
      })).surface()), 2);
      const scene = render();

      const result = ghost(scene, { keep: 'front', targets: [{ filePath: FILE, line: 2 }], plane: { kind: 'standard', plane: 'yz' } });

      expect(result.ok && result.solids.map(entry => entry.kind)).toEqual([undefined, 'surface', 'remove']);
    });
  });

  describe("a freeform face trimmed by fitted curves", () => {
    /** An airfoil on `on`: two splines from its nose at [x, z] to its tail a chord `c` behind. */
    const airfoil = (on: "xz" | ReturnType<typeof plane>, x: number, z: number, c: number) => sketch(on as "xz", () => {
      const at = ([u, v]: number[]): [number, number] => [x + u * c, z + v * c];
      spline([x, z], ...[[0.02, 0.028], [0.1, 0.06], [0.3, 0.082], [0.6, 0.058], [0.85, 0.024]].map(at), [x + c, z]);
      spline([x, z], ...[[0.02, -0.02], [0.1, -0.034], [0.3, -0.04], [0.6, -0.024], [0.85, -0.008]].map(at), [x + c, z]);
    });

    // The quadrature the split checks its volume with reads the hull's skin,
    // once the wing has cut a hole in it, 9e-5 of the volume apart before
    // and after the skin is divided: no material is lost, and the split
    // must not say so.
    it("divides a lofted hull's skin along a curve laid on it once a wing is fused in, the volume kept", () => {
      const sections = [[12, 9, 9, 0], [50, 17, 18, 2], [110, 20, 22, 4], [190, 18, 19, 5], [270, 8, 9, 10], [300, 3, 4, 13]]
        .map(([x, w, h, z]) => sketch(plane("yz", x), () => {
          ellipse([0, z], w, h);
        }));
      const skin = loft(...sections).surface();
      const nose = fill(skin.startEdges()).continuity("g1");
      const hull = fill(nose.boundaryEdges()).continuity("g1");
      const wingSkin = loft(airfoil("xz", 92, -9, 72), airfoil(plane("xz", 180), 140, 3, 30)).surface();
      const tip = fill(wingSkin.endEdges());
      const wing = fill(tip.boundaryEdges());
      fuse(hull, wing);
      const wall = select(face().adjacentTo(nose.faces()));
      const ring = sketch(plane("xy", 60), () => {
        ellipse([64, 0], 22, 10);
      });
      const sp = split(project(ring, wall), wall) as unknown as Split;

      render();

      expect(errorOf(sp)).toBeNull();
      const [divided] = asObject(sp).getShapes().filter((shape): shape is Solid => shape instanceof Solid);
      // The hull and the wing as fused, as the scene measures them (291006.49
      // by the eps-driven integration alone, which the split's own check uses).
      expectSoundSolid(divided, 290989.6, 0);
      // The skin in two, the nose, the tail, and the wing's top, bottom and tip.
      expect(divided.getFaces()).toHaveLength(7);
      expect([sp.front(), sp.back()].map(sel => facesOf(sel).length)).toEqual([1, 1]);
    });

    // The circles land on both sides of the hull running the same way in
    // space, so seen from the skin's outer side they run opposite ways: the
    // split sees them along the projection, as the sketch is seen.
    it("puts the discs a projection lays on both sides of a hull on one side of the cut, the skin on the other", () => {
      const sections = [[12, 9, 9, 0], [110, 20, 22, 4], [300, 3, 4, 13]]
        .map(([x, w, h, z]) => sketch(plane("yz", x), () => {
          ellipse([0, z], w, h);
        }));
      const skin = loft(...sections).surface();
      const nose = fill(skin.startEdges()).continuity("g1");
      fill(nose.boundaryEdges()).continuity("g1");
      const wall = select(face().adjacentTo(nose.faces()));
      const circles = sketch("xz", () => {
        // Below the skin's seam, which runs along its widest line.
        circle([100, -6], 6);
        circle([130, -6], 6);
      });
      const sp = split(project(circles, wall).keep("all"), wall) as unknown as Split;

      render();

      expect(errorOf(sp)).toBeNull();
      // The skin round the discs in front, the four discs behind: inside a
      // circle drawn counter-clockwise is its back, as on the sketch.
      expect([sp.front(), sp.back()].map(sel => facesOf(sel).length)).toEqual([1, 4]);
    });

    // The skin's side face is rebuilt by each fill sewn along its rims, and
    // again by the wing's fuse: the loft's accessor names what they left.
    it("divides the skin named through the loft's own sideFaces(), after the fills and the fuse that reshaped it", () => {
      const sections = [[12, 9, 9, 0], [110, 20, 22, 4], [300, 3, 4, 13]]
        .map(([x, w, h, z]) => sketch(plane("yz", x), () => {
          ellipse([0, z], w, h);
        }));
      const skin = loft(...sections).surface();
      const nose = fill(skin.startEdges()).continuity("g1");
      const hull = fill(nose.boundaryEdges()).continuity("g1");
      const wingSkin = loft(airfoil("xz", 92, -9, 72), airfoil(plane("xz", 180), 140, 3, 30)).surface();
      const tip = fill(wingSkin.endEdges());
      const wing = fill(tip.boundaryEdges());
      fuse(hull, wing);
      const ring = sketch(plane("xy", 60), () => {
        ellipse([64, 0], 22, 10);
      });
      const sp = split(project(ring, skin.sideFaces()), skin.sideFaces()) as unknown as Split;

      render();

      expect(errorOf(sp)).toBeNull();
      const [divided] = asObject(sp).getShapes().filter((shape): shape is Solid => shape instanceof Solid);
      expect(divided.getFaces()).toHaveLength(7);
      expect([sp.front(), sp.back()].map(sel => facesOf(sel).length)).toEqual([1, 1]);
    });
  });
});
