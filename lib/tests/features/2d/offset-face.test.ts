import { describe, it, expect } from "vitest";
import { setupOC, render } from "../../setup.js";
import sketch from "../../../core/sketch.js";
import extrude from "../../../core/extrude.js";
import cut from "../../../core/cut.js";
import revolve from "../../../core/revolve.js";
import sweep from "../../../core/sweep.js";
import select from "../../../core/select.js";
import thicken from "../../../core/thicken.js";
import cylinder from "../../../core/cylinder.js";
import { circle, line, offset, project } from "../../../core/2d/index.js";
import { edge, face } from "../../../filters/index.js";
import { ExtrudeBase } from "../../../features/extrude-base.js";
import { OffsetSurface } from "../../../features/offset-surface.js";
import { Solid } from "../../../common/solid.js";
import { ShapeProps } from "../../../oc/props.js";
import { testRect } from "../../helpers/profiles.js";
import { asObject, boxOf, errorOf, refusal, type Chain } from "../../helpers/swept-surfaces.js";

/**
 * `offset(distance, faces)` outside a sketch used to trace the outline of
 * coplanar faces, offset on their plane, as edges to extrude; it now makes
 * an offset surface. These tests hold the migration: the old idiom is
 * refused with the sketch that gives its result, and that sketch gives the
 * very profile the old call gave — measured here as the numbers the old
 * call's extrude measured, written out, not read off the deleted code.
 */

const MESSAGE = "offset(distance, faces) now makes an offset surface, not an outline to extrude.";
const hint = (then: string) => "For the old result, sketch on the face and offset its projection, kept out of the profile: "
  + `sketch(face, () => { offset(d, project(face).guide()) }), then ${then}.`;
const holesHint = (then: string) => "For the old result, sketch on the face and offset the projections of its outer loop by d and of its holes by -d, kept out of the profile: "
  + "const outer = select(edge().outerOf(face)), holes = select(edge().holeOf(face)); "
  + `sketch(face, () => { offset(d, project(outer).guide()); offset(-d, project(holes).guide()) }), then ${then}.`;

/** A 100 × 100 × 50 block on the XY plane from the origin, with a Ø40 hole through its middle when asked. */
function block(hole = false): ExtrudeBase {
  sketch("xy", () => {
    testRect(100, 100);
    if (hole) {
      circle([50, 50], 40);
    }
  });
  return extrude(50) as unknown as ExtrudeBase;
}

/** The one solid an extrude kept apart holds, with its volume and box. */
function profileOf(feature: unknown) {
  render();
  expect(errorOf(feature)).toBeNull();
  const solids = asObject(feature).getShapes().filter((shape): shape is Solid => shape instanceof Solid);
  expect(solids).toHaveLength(1);
  return { volume: ShapeProps.getProperties(solids[0].getShape()).volumeMm3, box: boxOf(solids) };
}

describe("offset(distance, faces): the migration from the face outline", () => {
  setupOC();

  describe("the old idiom", () => {
    it("is refused where the offset of a face is extruded, with the sketch that gives the old result", () => {
      const body = block();
      const rim = offset(3, body.endFaces());
      const e = extrude(5, rim);
      render();
      expect(rim).toBeInstanceOf(OffsetSurface);
      expect(errorOf(rim)).toBeNull();
      expect(errorOf(e)).toBe(refusal(MESSAGE, hint("extrude")));
    });

    it("is refused in a cut, a revolve and a sweep, each hint ending in the statement's own callee", () => {
      const body = block();
      const path = sketch("xz", () => {
        line([0, 50], [0, 80]);
      });
      const cutting = cut(5, offset(-3, body.endFaces()));
      const revolving = revolve("x", offset(3, body.endFaces()));
      const sweeping = sweep(path, offset(3, body.endFaces()));
      render();
      expect(errorOf(cutting)).toBe(refusal(MESSAGE, hint("cut")));
      expect(errorOf(revolving)).toBe(refusal(MESSAGE, hint("revolve")));
      expect(errorOf(sweeping)).toBe(refusal(MESSAGE, hint("sweep")));
    });

    it("is refused for the select(…) written before a bare offset", () => {
      block();
      select(face().onPlane("xy", 50));
      const implicit = extrude(5, offset(3));
      render();
      expect(errorOf(implicit)).toBe(refusal(MESSAGE, hint("extrude")));
    });

    it("is refused for coplanar faces of two bodies", () => {
      sketch("xy", () => testRect(50, 50));
      extrude(30);
      sketch("xy", () => testRect(50, 50, { at: [100, 0] }));
      extrude(30);
      const e = extrude(5, offset(5, select(face().onPlane("xy", 30))));
      render();
      expect(errorOf(e)).toBe(refusal(MESSAGE, hint("extrude")));
    });

    it("gives the two-offset form for a face with a hole", () => {
      const body = block(true);
      const e = extrude(5, offset(3, body.endFaces()));
      render();
      expect(errorOf(e)).toBe(refusal(MESSAGE, holesHint("extrude")));
    });

    describe.each([
      { face: "a plain face", hole: false, hintFor: hint },
      { face: "a face with a hole", hole: true, hintFor: holesHint },
    ])("written without a profile, after the offset of $face", ({ hole, hintFor }) => {
      // What the old meaning made the last profile, and so what each of
      // these took: the offset written after the last sketch.
      const STATEMENTS: Record<string, (path: unknown) => unknown> = {
        extrude: () => extrude(5),
        cut: () => cut(5),
        revolve: () => revolve("x"),
        sweep: path => sweep(path as Chain),
      };

      it.each(Object.keys(STATEMENTS))("is refused in %s", callee => {
        const body = block(hole);
        const path = sketch("xz", () => {
          line([0, 50], [0, 80]);
        });
        offset(3, body.endFaces());
        const feature = STATEMENTS[callee](path);
        render();
        expect(errorOf(feature)).toBe(refusal(MESSAGE, hintFor(callee)));
      });
    });

    it("is refused written without a profile where no sketch comes before the offset", () => {
      cylinder(20, 10);
      offset(3, select(face().onPlane("xy", 10)));
      const e = extrude(5);
      render();
      expect(errorOf(e)).toBe(refusal(MESSAGE, hint("extrude")));
    });
  });

  describe("the replacement gives the profile the old call gave", () => {
    it("for a plain face: the outline 3 out, its corners rounded", () => {
      const body = block();
      sketch(body.endFaces(), () => {
        offset(3, (project(body.endFaces()) as Chain).guide());
      });
      const { volume, box } = profileOf((extrude(5) as Chain).new());
      // What offset(3, body.endFaces()) then extrude(5, it) built:
      // (100² + 4 · 100 · 3 + π · 3²) · 5.
      expect(volume).toBeCloseTo(56141.371669, 5);
      expect(box).toEqual({ x: [-3, 103], y: [-3, 103], z: [50, 55] });
    });

    it("for a face with a hole: the outline 3 out and the hole 3 in, with the outer loop and the holes offset apart", () => {
      const body = block(true);
      const outer = select(edge().outerOf(body.endFaces()));
      const holes = select(edge().holeOf(body.endFaces()));
      sketch(body.endFaces(), () => {
        offset(3, (project(outer) as Chain).guide());
        offset(-3, (project(holes) as Chain).guide());
      });
      const { volume, box } = profileOf((extrude(5) as Chain).new());
      // The old call grew the outline and shrank the Ø40 hole to Ø34:
      // (100² + 4 · 100 · 3 + π · 3² − π · 17²) · 5.
      expect(volume).toBeCloseTo(51601.770285, 5);
      expect(box).toEqual({ x: [-3, 103], y: [-3, 103], z: [50, 55] });
    });

    it("for a face with a hole, the one-offset form grows the hole too: why the hint gives two", () => {
      const body = block(true);
      sketch(body.endFaces(), () => {
        offset(3, (project(body.endFaces()) as Chain).guide());
      });
      const { volume } = profileOf((extrude(5) as Chain).new());
      // The Ø40 hole grows to Ø46: (100² + 4 · 100 · 3 + π · 3² − π · 23²) · 5.
      expect(volume).toBeCloseTo(47831.859101, 5);
    });

    it("for the example the old docs gave: a disc grown by 3", () => {
      sketch("xy", () => {
        circle([0, 0], 60);
      });
      const body = extrude(20) as unknown as ExtrudeBase;
      sketch(body.endFaces(), () => {
        offset(3, (project(body.endFaces()) as Chain).guide());
      });
      const { volume, box } = profileOf((extrude(5) as Chain).new());
      // π · 33² · 5.
      expect(volume).toBeCloseTo(17105.971999, 5);
      expect(box).toEqual({ x: [-33, 33], y: [-33, 33], z: [20, 25] });
    });

    it("needs the projection kept out of the profile: without .guide() it extrudes the band between them", () => {
      const body = block();
      sketch(body.endFaces(), () => {
        offset(3, project(body.endFaces()));
      });
      const { volume } = profileOf((extrude(5) as Chain).new());
      // (4 · 100 · 3 + π · 3²) · 5: the ring only.
      expect(volume).toBeCloseTo(6141.371669, 5);
    });
  });

  describe("what is not the old idiom", () => {
    it("lets the offset of curved faces through to the extrude's own refusal", () => {
      sketch("xy", () => {
        circle([0, 0], 40);
      });
      const body = extrude(50) as unknown as ExtrudeBase;
      const e = extrude(5, offset(3, body.sideFaces()));
      render();
      expect(errorOf(e)).toBeTruthy();
      expect(errorOf(e)).not.toContain(MESSAGE);
    });

    it("lets the offset of planar faces that are not coplanar through", () => {
      const body = block();
      const e = extrude(5, offset(3, body.endFaces(), body.sideFaces(0)));
      render();
      expect(errorOf(e) ?? "").not.toContain(MESSAGE);
    });

    it("lets a statement written without a profile take the sketch written after the offset", () => {
      const body = block();
      offset(3, body.endFaces());
      sketch("xy", () => {
        testRect(10, 10, { at: [200, 0] });
      });
      const { volume, box } = profileOf((extrude(5) as Chain).new());
      expect(volume).toBeCloseTo(500, 6);
      expect(box).toEqual({ x: [200, 210], y: [0, 10], z: [0, 5] });
    });

    it("lets a statement written without a profile after the offset of curved faces take the last sketch", () => {
      sketch("xy", () => {
        circle([0, 0], 40);
      });
      const body = extrude(50) as unknown as ExtrudeBase;
      offset(3, body.sideFaces());
      const { volume, box } = profileOf((extrude(5) as Chain).new());
      expect(volume).toBeCloseTo(Math.PI * 20 ** 2 * 5, 6);
      expect(box).toEqual({ x: [-20, 20], y: [-20, 20], z: [0, 5] });
    });

    it("lets the offset of a face be used as a surface: thickened, it is a solid", () => {
      const body = block();
      const t = (thicken(2, offset(3, body.endFaces())) as Chain).new();
      render();
      expect(errorOf(t)).toBeNull();
      expect(boxOf(asObject(t).getShapes())).toEqual({ x: [0, 100], y: [0, 100], z: [53, 55] });
    });
  });
});
