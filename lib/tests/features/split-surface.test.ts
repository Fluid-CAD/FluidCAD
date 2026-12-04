import { describe, it, expect } from "vitest";
import { setupOC, render, expectDisplayConsumed } from "../setup.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import plane from "../../core/plane.js";
import select from "../../core/select.js";
import split from "../../core/split.js";
import repeat from "../../core/repeat.js";
import thicken from "../../core/thicken.js";
import { arc, circle, intersect, line, project } from "../../core/2d/index.js";
import { face } from "../../filters/index.js";
import { Split } from "../../features/split.js";
import { RepeatBase } from "../../features/repeat-base.js";
import { SceneObject } from "../../common/scene-object.js";
import { Sheet } from "../../common/sheet.js";
import { Solid } from "../../common/solid.js";
import type { Shape } from "../../common/shape.js";
import { FaceOps } from "../../oc/face-ops.js";
import { DEFAULT_MESH_CONFIG } from "../../oc/mesh.js";
import { heldBodiesOf, liveBodiesOf } from "../../helpers/live-solids.js";
import { buildFeatureGhost, type SplitGhostRequest } from "../../rendering/feature-ghost.js";
import { resolveFeatureSources } from "../../selection/feature-sources.js";
import type { Scene } from "../../rendering/scene.js";
import { testRect } from "../helpers/profiles.js";
import { TestSheets } from "../helpers/sheets.js";
import { loadShapes, useLoadedBodies } from "../helpers/loaded-bodies.js";
import { expectSoundSolid } from "../helpers/sound-solids.js";
import { area, asObject, boxOf, errorOf, locatedIn, refusal, segs } from "../helpers/swept-surfaces.js";

const FILE = "/tmp/split-surface-test.fluid.js";
const located = <T>(value: T, line: number) => locatedIn(FILE, value, line);

/** A 40 × 20 wall standing on XY along y = `y`, x from -20 to 20, 20 tall: a surface an extrude makes. */
const wall = (y = 0) => asObject(extrude(20, segs([[[-20, y], [20, y]]])).surface());

/** A 40 × 20 wall standing on XY along x = `x`, y from -20 to 20, 20 tall. */
const crossWall = (x = 0) => asObject(extrude(20, segs([[[x, -20], [x, 20]]])).surface());

/** A 40 × 20 plate on XY from the origin, its normal +z, loaded as an imported surface is. */
const plate = () => asObject(loadShapes([TestSheets.plate(40, 20)]));

/** A 40 × 30 × 10 box centred on the origin. */
function box(): SceneObject {
  sketch("xy", () => {
    testRect(40, 30, { at: [-20, -15] });
  });
  return asObject(extrude(10).new());
}

/** A line 30 above XY from (x, y0) to (x, y1), thrown down onto `target`. */
function droppedLine(target: SceneObject, x: number, y0: number, y1: number): SceneObject {
  const sk = sketch(plane("xy", 30), () => {
    line([x, y0], [x, y1]);
  });
  return asObject(project(sk, target));
}

const sheetsOf = (obj: SceneObject) => obj.getShapes().filter((shape): shape is Sheet => shape instanceof Sheet);
const surfacesIn = (scene: Scene) => heldBodiesOf(scene.getSceneObjects()).map(({ body }) => body).filter(body => body instanceof Sheet);
const solidsIn = (scene: Scene) => heldBodiesOf(scene.getSceneObjects()).map(({ body }) => body).filter(body => body instanceof Solid);
const shownIn = (scene: Scene) => new Set(scene.getAllSceneObjects());
const xSpan = (shape: Shape) => boxOf([shape]).x;

const ghost = (scene: Scene, request: Omit<SplitGhostRequest, 'feature'>) =>
  buildFeatureGhost(scene, { feature: 'split', ...request }, DEFAULT_MESH_CONFIG);

describe("split of surfaces", () => {
  setupOC();
  useLoadedBodies();

  describe("at a plane", () => {
    it("cuts a surface into the two surfaces either side, and the surface's variable leads to both", () => {
      const w = wall();
      const s = split("yz", w) as unknown as Split;

      const scene = render();

      expect(errorOf(s)).toBeNull();
      const pieces = sheetsOf(s);
      expect(pieces).toHaveLength(2);
      // Front (+x, the YZ normal) first.
      expect(xSpan(pieces[0])).toEqual([0, 20]);
      expect(xSpan(pieces[1])).toEqual([-20, 0]);
      expect(area(pieces[0]) + area(pieces[1])).toBeCloseTo(800, 6);
      // The wall's extrude lost its surface to the split's pieces.
      expect(w.getShapes()).toHaveLength(0);
      expect(surfacesIn(scene)).toHaveLength(2);
      expect(new Set(liveBodiesOf(w).map(({ body }) => body))).toEqual(new Set(pieces));
      expect(s.getCutKind()).toBe('plane');
    });

    it("keeps the front piece, or the back one", () => {
      const front = split("yz", { keep: 'front' }, wall(0)) as unknown as Split;
      const back = split("yz", { keep: 'back' }, wall(50)) as unknown as Split;

      const scene = render();

      expect(sheetsOf(front)).toHaveLength(1);
      expect(xSpan(sheetsOf(front)[0])).toEqual([0, 20]);
      expect(sheetsOf(back)).toHaveLength(1);
      expect(xSpan(sheetsOf(back)[0])).toEqual([-20, 0]);
      expect(surfacesIn(scene)).toHaveLength(2);
    });

    it("cuts the solids in scope and leaves a surface untouched when no target is named", () => {
      box();
      const w = wall(50);
      const s = split("yz") as unknown as Split;

      const scene = render();

      expect(errorOf(s)).toBeNull();
      expect(s.getShapes().every(shape => shape instanceof Solid)).toBe(true);
      expect(solidsIn(scene)).toHaveLength(2);
      expect(sheetsOf(w)).toHaveLength(1);
      expect(surfacesIn(scene)).toEqual(sheetsOf(w));
    });

    it("reads a planar face selection as the whole plane, past the face's own edges", () => {
      box();
      // The box's +x side lies on x = 20; the wall far behind it reaches x = 30.
      const w = asObject(extrude(20, segs([[[-30, 50], [30, 50]]])).surface());
      const s = split(select(face().onPlane("yz", 20)), w) as unknown as Split;

      render();

      expect(errorOf(s)).toBeNull();
      expect(s.getCutKind()).toBe('plane');
      expect(sheetsOf(s).map(xSpan)).toEqual([[20, 30], [-30, 20]]);
    });
  });

  describe("by another surface", () => {
    it("cuts where the other surface crosses, which stays in the scene; front is its normal's side", () => {
      const w = wall();
      const cutter = crossWall();
      const s = split(cutter, w) as unknown as Split;

      const scene = render();

      expect(errorOf(s)).toBeNull();
      expect(s.getCutKind()).toBe('surface');
      expect(sheetsOf(s)).toHaveLength(2);
      // The cutting surface is untouched and on screen.
      expect(sheetsOf(cutter)).toHaveLength(1);
      expect(cutter.getShapes(undefined, undefined, shownIn(scene))).toHaveLength(1);
      expect(surfacesIn(scene)).toHaveLength(3);
      const normal = FaceOps.outwardNormalRaw(sheetsOf(cutter)[0].getFaces()[0].getShape())!;
      const [front, back] = sheetsOf(s).map(xSpan);
      expect(normal.x > 0 ? front : back).toEqual([0, 20]);
      expect(normal.x > 0 ? back : front).toEqual([-20, 0]);
    });

    it("trims two crossing surfaces to each other in two steps, the second cut by the first's trimmed piece", () => {
      const a = wall();
      const b = crossWall();
      const first = split(b, { keep: 'back' }, a) as unknown as Split;
      // `a` now leads to its trimmed piece, which ends on `b`.
      const second = split(a, { keep: 'back' }, b) as unknown as Split;

      const scene = render();

      expect(errorOf(first)).toBeNull();
      expect(errorOf(second)).toBeNull();
      expect(sheetsOf(first)).toHaveLength(1);
      expect(sheetsOf(second)).toHaveLength(1);
      expect(area(sheetsOf(first)[0])).toBeCloseTo(400, 6);
      expect(area(sheetsOf(second)[0])).toBeCloseTo(400, 6);
      expect(surfacesIn(scene)).toHaveLength(2);
    });

    it("reads a selection of faces not flat on one plane as the surface they make", () => {
      // A rod of radius 10 standing through the plate: its wall crosses the
      // plate on a quarter circle from (10, 0) to (0, 10).
      const p = plate();
      sketch(plane("xy", -5), () => {
        circle([0, 0], 20);
      });
      extrude(10).new();
      const s = split(select(face().cylinder()), p) as unknown as Split;

      render();

      expect(errorOf(s)).toBeNull();
      expect(s.getCutKind()).toBe('surface');
      const areas = sheetsOf(s).map(area).sort((a, b) => a - b);
      expect(areas[0]).toBeCloseTo(Math.PI * 25, 4);
      expect(areas[1]).toBeCloseTo(800 - Math.PI * 25, 4);
    });

    it("refuses a surface that would cut itself", () => {
      const w = wall();
      const s = split(w, w) as unknown as Split;

      render();

      expect(errorOf(s)).toBe("split: target 1 cannot cut itself.");
      expect(w.getShapes()).toHaveLength(1);
    });
  });

  describe("by a curve on the surface", () => {
    it("trims along a projected curve, front to the right of the curve; the curve hides and stays readable", () => {
      const p = plate();
      // The line runs +y, so its right seen from the plate's +z side is +x.
      const pc = droppedLine(p, 10, -5, 25);
      const s = split(pc, { keep: 'front' }, p) as unknown as Split;

      const scene = render();

      expect(errorOf(s)).toBeNull();
      expect(s.getCutKind()).toBe('curve');
      expect(sheetsOf(s)).toHaveLength(1);
      expect(xSpan(sheetsOf(s)[0])).toEqual([10, 40]);
      expect(area(sheetsOf(s)[0])).toBeCloseTo(600, 6);
      expectDisplayConsumed(scene, pc);
    });

    it("cuts a window out of a surface along a closed projected curve", () => {
      const p = plate();
      const sk = sketch(plane("xy", 30), () => {
        circle([20, 10], 10);
      });
      const pc = asObject(project(sk, p));
      const s = split(pc, p) as unknown as Split;

      render();

      expect(errorOf(s)).toBeNull();
      const areas = sheetsOf(s).map(area).sort((a, b) => a - b);
      expect(areas[0]).toBeCloseTo(Math.PI * 25, 4);
      expect(areas[1]).toBeCloseTo(800 - Math.PI * 25, 4);
    });

    it("cuts along an intersection curve of two surfaces", () => {
      const w = wall();
      const ic = asObject(intersect(w, crossWall()));
      const s = split(ic, w) as unknown as Split;

      render();

      expect(errorOf(s)).toBeNull();
      expect(sheetsOf(s).map(xSpan).sort((a, b) => a[0] - b[0])).toEqual([[-20, 0], [0, 20]]);
    });

    it("warns, and leaves the surface as it is, when the curve stops inside it", () => {
      const p = plate();
      const pc = droppedLine(p, 10, -5, 12);
      const s = split(pc, p) as unknown as Split;

      render();

      expect(errorOf(s)).toBeNull();
      expect(s.getWarnings()).toEqual(["split: the cut does not divide any of the targets."]);
      expect(s.getShapes()).toHaveLength(0);
      expect(sheetsOf(p)).toHaveLength(1);
    });

    it("refuses a curve with no surface named", () => {
      const p = plate();
      const pc = droppedLine(p, 10, -5, 25);
      const s = split(pc) as unknown as Split;

      render();

      expect(errorOf(s)).toBe("split: name the surface the curve lies on: split(curve, surface).");
    });

    it("refuses a curve that does not lie on the surface, pointing to project()", () => {
      const p = plate();
      const pc = droppedLine(p, 10, -5, 25);
      const w = wall(50);
      const s = split(pc, w) as unknown as Split;

      render();

      expect(errorOf(s)).toBe(refusal(
        "split: the curve does not lie on target 1.",
        "Project it onto the surface first: project(curve, surface).",
      ));
      expect(sheetsOf(w)).toHaveLength(1);
    });
  });

  describe("by a sketched edge", () => {
    it("trims a surface along an arc's sheet and hides the sketch as for a solid", () => {
      let seed: any;
      // Half a circle of radius 15 about (0, -10), counter-clockwise over the
      // top: it crosses the wall at x = ±11.18, and its front (to its right)
      // is its outside, the wall's two ends. The back keeps the middle.
      const sk = sketch("xy", () => {
        seed = arc([15, -10], [-15, -10], [0, -10]).guide();
      });
      const w = wall();
      const s = split(seed, { keep: 'back' }, w) as unknown as Split;

      const scene = render();

      expect(errorOf(s)).toBeNull();
      expect(s.getCutKind()).toBe('sheet');
      expect(sheetsOf(s)).toHaveLength(1);
      const [min, max] = xSpan(sheetsOf(s)[0]);
      expect(min).toBeCloseTo(-Math.sqrt(125), 4);
      expect(max).toBeCloseTo(Math.sqrt(125), 4);
      expectDisplayConsumed(scene, asObject(sk));
    });
  });

  describe("refusals", () => {
    it("refuses a surface cutter on a solid", () => {
      const b = box();
      const s = split(wall(), b) as unknown as Split;

      render();

      expect(errorOf(s)).toBe(refusal(
        "split: a surface cuts surfaces, not solids.",
        "Cut the solid with a plane or a sketched edge, or name its faces to divide them: split(cut, select(face()…)).",
      ));
      expect(b.getShapes()).toHaveLength(1);
    });

    it("refuses a curve cutter given a solid to cut", () => {
      const b = box();
      const p = plate();
      const pc = droppedLine(p, 10, -5, 25);
      const s = split(pc, b) as unknown as Split;

      render();

      expect(errorOf(s)).toBe(refusal(
        "split: a curve cuts surfaces, not solids.",
        "Cut the solid with a plane or a sketched edge, or name its faces to divide them: split(cut, select(face()…)).",
      ));
      expect(b.getShapes()).toHaveLength(1);
    });
  });

  it("leaves a trimmed piece a later feature thickens into a sound solid", () => {
    const w = wall();
    const s = split("yz", { keep: 'front' }, w);
    const t = asObject(thicken(2, s).new());

    render();

    expect(errorOf(t)).toBeNull();
    const solids = t.getShapes();
    expect(solids).toHaveLength(1);
    expectSoundSolid(solids[0], 20 * 20 * 2, 4);
  });

  describe("repeated", () => {
    it("trims every instance of a surface repeated with its split", () => {
      const w = wall();
      const s = split(plane("yz", 10), { keep: 'back' }, w);
      const r = repeat("linear", "y", { count: 2, offset: 30 }, w, s) as unknown as RepeatBase;

      const scene = render();

      const clone = r.getInstanceRoots(1).find(obj => obj instanceof Split) as Split;
      expect(errorOf(clone)).toBeNull();
      expect(sheetsOf(clone)).toHaveLength(1);
      expect(boxOf(sheetsOf(clone))).toEqual({ x: [-20, 10], y: [30, 30], z: [0, 20] });
      expect(surfacesIn(scene)).toHaveLength(2);
    });

    it("moves a surface cutter it reads where it stands, without copying it", () => {
      const w = wall();
      const cutter = crossWall();
      const s = split(cutter, { keep: 'back' }, w);
      const r = repeat("linear", "x", { count: 2, offset: 5 }, w, s) as unknown as RepeatBase;

      const scene = render();

      // The instance's wall lies 5 further along x, and so does the cut.
      const clone = r.getInstanceRoots(1).find(obj => obj instanceof Split) as Split;
      expect(errorOf(clone)).toBeNull();
      expect(sheetsOf(clone)).toHaveLength(1);
      const original = sheetsOf(asObject(s))[0];
      expect(xSpan(sheetsOf(clone)[0])).toEqual(xSpan(original).map(x => x + 5));
      // Two trimmed walls and the one cutter: no copy of it was made.
      expect(surfacesIn(scene)).toHaveLength(3);
    });
  });

  describe("its preview", () => {
    it("previews the pieces of a surface target, the dropped side red, and the cut with its front", () => {
      located(wall(), 2);
      const scene = render();

      const result = ghost(scene, { keep: 'front', targets: [{ filePath: FILE, line: 2 }], plane: { kind: 'standard', plane: 'yz' } });

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.solids.map(solid => solid.kind)).toEqual([undefined, 'surface', 'remove']);
        expect(result.solids[0].plane?.normal).toEqual({ x: 1, y: 0, z: 0 });
        expect(result.warnings).toBeUndefined();
      }
    });

    it("previews a curve cut read from the cut row's picks, and warns when nothing divides", () => {
      const p = located(plate(), 2);
      located(droppedLine(p, 10, -5, 25), 4);
      located(droppedLine(p, 30, -5, 12), 6);
      const scene = render();

      const across = ghost(scene, { keep: 'both', targets: [{ filePath: FILE, line: 2 }], cut: [{ kind: 'statement', filePath: FILE, line: 4 }] });
      expect(across.ok && across.solids.map(solid => solid.kind)).toEqual(['wire', 'surface', 'surface']);

      const short = ghost(scene, { keep: 'both', targets: [{ filePath: FILE, line: 2 }], cut: [{ kind: 'statement', filePath: FILE, line: 6 }] });
      expect(short.ok && short.warnings).toEqual(["split: the cut does not divide any of the targets."]);
    });

    it("says the build's refusal", () => {
      located(box(), 3);
      located(wall(50), 5);
      const scene = render();

      const result = ghost(scene, { keep: 'both', targets: [{ filePath: FILE, line: 3 }], cut: [{ kind: 'statement', filePath: FILE, line: 5 }] });

      expect(result).toEqual({ ok: false, surface: true, reason: "split: a surface cuts surfaces, not solids." });
    });
  });

  describe("its edit dialog's sources", () => {
    it("names a curve cut by its statement, with what it was built as", () => {
      const p = located(plate(), 2);
      const pc = located(droppedLine(p, 10, -5, 25), 4);
      const s = located(split(pc, p), 6);
      const scene = render();
      expect(errorOf(s)).toBeNull();

      const index = scene.getAllSceneObjects().indexOf(asObject(s));
      const result = resolveFeatureSources(scene, { index, type: "split", line: 6, column: 0 });
      expect(result).toMatchObject({
        ok: true,
        feature: 'split',
        targets: [{ kind: 'sketch', filePath: FILE, line: 2 }],
        plane: { kind: 'sketch', filePath: FILE, line: 4 },
        cutKind: 'curve',
      });
    });
  });
});
