import { describe, it, expect } from "vitest";
import { setupOC, render } from "../setup.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import select from "../../core/select.js";
import fillet from "../../core/fillet.js";
import fill from "../../core/fill.js";
import color from "../../core/color.js";
import repeat from "../../core/repeat.js";
import deleteFace from "../../core/delete-face.js";
import thicken from "../../core/thicken.js";
import { circle } from "../../core/2d/index.js";
import plane from "../../core/plane.js";
import { edge, face } from "../../filters/index.js";
import { DeleteFace } from "../../features/delete-face.js";
import { Fill } from "../../features/fill.js";
import { ExtrudeBase } from "../../features/extrude-base.js";
import { RepeatBase } from "../../features/repeat-base.js";
import { SceneObject } from "../../common/scene-object.js";
import { SceneTypes } from "../../common/scene-types.js";
import type { Edge } from "../../common/edge.js";
import type { Face } from "../../common/face.js";
import type { Shape } from "../../common/shape.js";
import { Sheet } from "../../common/sheet.js";
import { Solid } from "../../common/solid.js";
import { Explorer } from "../../oc/explorer.js";
import { DEFAULT_MESH_CONFIG } from "../../oc/mesh.js";
import { SurfaceClassifier } from "../../oc/surface-classifier.js";
import { FaceOps } from "../../oc/face-ops.js";
import { ShapeProps } from "../../oc/props.js";
import { ShapeValidator } from "../../oc/shape-validator.js";
import { buildFeatureGhost, type DeleteFaceGhostRequest, type GhostOperandRef } from "../../rendering/feature-ghost.js";
import type { Scene } from "../../rendering/scene.js";
import { synthesizeApplyFeature } from "../../selection/explain.js";
import { resolveFeatureSources } from "../../selection/feature-sources.js";
import { nameHintFor } from "../../selection/types.js";
import { expectOptionsCarried } from "../helpers/option-contract.js";
import { testRect } from "../helpers/profiles.js";
import { expectSoundSolid } from "../helpers/sound-solids.js";
import { asObject, boxOf, bucket, errorOf, locatedIn, refusal, round, sheetsOf } from "../helpers/swept-surfaces.js";
import { runFluid } from "../helpers/run-fluid.js";
import { getSceneManager } from "../../scene-manager.js";
import { faceColorsOf } from "../utils.js";

const FILE = "/tmp/delete-face-test.fluid.js";
const located = <T>(value: T, line: number) => locatedIn(FILE, value, line);
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
type Xyz = { x: number; y: number; z: number };
/** A new, empty scene, as a test starts with: true, to chain. */
const fresh = () => {
  getSceneManager().startScene();
  getSceneManager().setCurrentFile("");
  return true;
};

type Df = DeleteFace;
const solidsOf = (feature: unknown) => asObject(feature).getShapes().filter((shape): shape is Solid => shape instanceof Solid);
const facesOf = (shape: Shape) => (shape as Solid | Sheet).getFaces();

/** A 40 × 20 × `height` block on the XY plane, x 0…40, y 0…20. */
function block(height = 10): ExtrudeBase {
  sketch("xy", () => {
    testRect(40, 20);
  });
  return extrude(height) as unknown as ExtrudeBase;
}

/** A cylinder of diameter 20 and height 10 standing on the origin. */
function post(): ExtrudeBase {
  sketch("xy", () => {
    circle([0, 0], 20);
  });
  return extrude(10) as unknown as ExtrudeBase;
}

const HEAL_HINT = "Select the whole feature (all the faces of the fillet, hole or boss), or use .mode('cap') or .mode('open').";

describe("deleteFace", () => {
  setupOC();

  describe("heal", () => {
    it("takes away a block's fillets: the block again, held by the delete face, the fillet holding nothing", () => {
      const b = block();
      const f = fillet(2, select(edge().onPlane("xy", 10)));
      const df = deleteFace(select(face().notPlanar())) as unknown as Df;
      render();

      expect(errorOf(df)).toBeNull();
      expect(asObject(f).getShapes()).toEqual([]);
      expect(asObject(b).getShapes()).toEqual([]);
      const [solid] = solidsOf(df);
      expectSoundSolid(solid, 8000, 6);
      expect(facesOf(solid)).toHaveLength(6);
      expect(bucket(df, DeleteFace.CAP_FACES_KEY)).toEqual([]);
      expect(bucket(df, DeleteFace.BOUNDARY_EDGES_KEY)).toEqual([]);
    });

    it("refuses one side of a block, the body left with its holder", () => {
      const b = block();
      const df = deleteFace(select(face().onPlane("yz", 40))) as unknown as Df;
      render();

      expect(errorOf(df)).toBe(refusal(
        "deleteFace: the neighbouring faces cannot be extended to close the gap (the selected face, around (40, 10, 5), could not be removed).",
        HEAL_HINT,
      ));
      expect(solidsOf(b)).toHaveLength(1);
    });
  });

  describe("lineage", () => {
    it("moves the body from its builder to the delete face, the builder's variable still reaching it", () => {
      const b = block();
      const df = (deleteFace(b.endFaces()) as unknown as Df).mode("open");
      color("red", b);
      const scene = render();

      expect(errorOf(df)).toBeNull();
      expect(asObject(b).getShapes()).toEqual([]);
      const [sheet] = sheetsOf(df);
      expect(asObject(df).getShapes()).toEqual([sheet]);
      // color(b) reads b's body where the delete face left it: the surface, all five faces.
      expect([...faceColorsOf(scene, sheet).values()]).toEqual(Array(5).fill("#ff0000"));
    });
  });

  describe("open", () => {
    it("leaves a surface where the solid was, its rim in boundaryEdges()", () => {
      const b = block();
      const df = (deleteFace(b.endFaces()) as unknown as Df).mode("open");
      const rim = df.boundaryEdges();
      render();
      asObject(rim).build();

      expect(errorOf(df)).toBeNull();
      expect(solidsOf(df)).toEqual([]);
      const [sheet] = sheetsOf(df);
      expect(facesOf(sheet)).toHaveLength(5);
      const edges = asObject(rim).getShapes() as Edge[];
      expect(edges).toHaveLength(4);
      expect(edges.every(e => sheet.getBoundaryEdges().includes(e))).toBe(true);
      expect(boxOf(edges)).toEqual({ x: [0, 40], y: [0, 20], z: [10, 10] });
      expect(bucket(df, DeleteFace.CAP_FACES_KEY)).toEqual([]);
    });

    it("is closed again by fill(df.boundaryEdges()) tangent to the wall: the round trip the two tools exist for", () => {
      const p = post();
      const df = (deleteFace(p.endFaces()) as unknown as Df).mode("open");
      const lid = fill(df.boundaryEdges()).continuity("g1");
      render();

      expect([errorOf(df), errorOf(lid)]).toEqual([null, null]);
      expect(asObject(lid).getWarnings()).toEqual([]);
      // The fill joins the surface along its rim and closes it: one solid, the floor, the wall and the dome.
      const [solid] = solidsOf(lid);
      expectSoundSolid(solid, round(ShapeProps.getProperties(solid.getShape()).volumeMm3), 6);
      expect(facesOf(solid)).toHaveLength(3);
      expect(sheetsOf(df)).toEqual([]);
      // Tangent to the vertical wall, the dome rises above the rim it closes.
      const [dome] = bucket<Face>(lid, Fill.FACES_KEY);
      expect(boxOf([dome]).z[1]).toBeGreaterThan(10);
    });
  });

  describe("open, filled and thickened again", () => {
    /** The 40 × 20 × 10 block opened at its top, the rim filled through `rim` with a lid kept apart, and the two thickened by `thickness` (not at all for null), as a file builds them, in a fresh scene. */
    const closedAgain = (rim: string, thickness: number | null, lid = "") => fresh() && runFluid<{ e: ExtrudeBase; s: Df; lid: SceneObject; t: SceneObject }>(`
      const e = extrude(10, sketch("xy", () => { testRect(40, 20); }));
      const s = deleteFace(e.endFaces()).mode("open");
      const marks = sketch(plane("xy", 18), () => { const p = point([20, 10]); fix(p, [20, 10]); return { p }; });
      const lid = fill(${rim}).new()${lid};
      const t = ${thickness === null ? "null" : `thicken(${thickness}, [s, lid])`};
      return { e, s, lid, t };
    `, { testRect });
    const volumes = (feature: SceneObject) => solidsOf(feature).map(solid => round(ShapeProps.getProperties(solid.getShape()).volumeMm3));
    /** Which way the lid the fill made faces; the thicken took it up, so it is read where it was made. */
    const facing = (lid: SceneObject) => {
      const [sheet] = asObject(lid).getAddedShapes() as Sheet[];
      const n = FaceOps.meanOutwardNormalRaw(facesOf(sheet)[0].getShape())!;
      return [round(n.x), round(n.y), round(n.z)];
    };

    it("writes the rim picked as the extrude's end edges, and fills it the same as through boundaryEdges(): the lid facing out, as the walls do", () => {
      const { s } = closedAgain("s.boundaryEdges()", null);
      const scene = render();
      const [sheet] = sheetsOf(s);
      const edges = Explorer.findEdgesWrapped(sheet);
      const rim = edges.flatMap((e, index) => near(e.getFirstPoint().z, 10) && near(e.getLastPoint().z, 10) ? [index] : []);
      edges.forEach(e => e.dispose());
      expect(rim).toHaveLength(4);
      const picked = synthesizeApplyFeature(scene, rim.map(index => ({ shapeId: sheet.id, sub: { type: "edge" as const, index } })), "fill");
      expect(picked.ok && picked.args).toBe("e.endEdges()");

      // The two spellings hand the fill the same four edges in another
      // order; the lid faces out of the box either way, and thickens alike.
      const outcomes = ["e.endEdges()", "s.boundaryEdges()"].map(rimText => {
        const built = closedAgain(rimText, -1);
        render();
        expect([errorOf(built.lid), errorOf(built.t)]).toEqual([null, null]);
        return { facing: facing(built.lid), volumes: volumes(built.t) };
      });
      expect(outcomes).toEqual(Array(2).fill({ facing: [0, 0, 1], volumes: [2528] }));
    });

    it("thickens the walls and a lid domed by a guide point inward into one solid", () => {
      const built = closedAgain("s.boundaryEdges()", -1, ".guides(marks.geometries.p)");
      render();
      expect([errorOf(built.lid), errorOf(built.t)]).toEqual([null, null]);
      expect(facing(built.lid)[2]).toBeGreaterThan(0.9);
      expect(volumes(built.t)).toHaveLength(1);
      // The kernel's three integrations read 2685.5 to 2686.6 on the dome.
      expect(Math.abs(volumes(built.t)[0] - 2686)).toBeLessThan(1);
      const [solid] = solidsOf(built.t);
      expect(ShapeValidator.validate(solid.getShape()).findings).toEqual([]);
    });

    it("refuses the walls and a lid, flat or domed, thickened outward, where the two only touch along the rim, and leaves both surfaces", () => {
      for (const lid of ["", ".guides(marks.geometries.p)"]) {
        const built = closedAgain("s.boundaryEdges()", 1, lid);
        const scene = render();
        expect(errorOf(built.lid)).toBeNull();
        expect(errorOf(built.t)).toBe(refusal(
          "thicken: the surfaces meet at a sharp edge; thickened outward they only touch along it.",
          "Thicken toward the inside (a negative thickness), or thicken each surface in its own statement.",
        ));
        expect(solidsOf(built.t)).toEqual([]);
        const shown = new Set(scene.getAllSceneObjects());
        expect([built.s, built.lid].map(f => asObject(f).getShapes(undefined, undefined, shown).filter(shape => shape instanceof Sheet).length)).toEqual([1, 1]);
      }
    });

    it("thickens the can's walls and a lid tangent to them outward into one solid, in well under the test's time", () => {
      fresh();
      const df = (deleteFace(post().endFaces()) as unknown as Df).mode("open");
      const lid = fill(df.boundaryEdges()).continuity("g1").new();
      const t = asObject(thicken(1, [df, lid]));
      render();
      expect([errorOf(lid), errorOf(t)]).toEqual([null, null]);
      expect(volumes(t)).toHaveLength(1);
      // 1765.9 by a fine mesh and by the kernel's tightest integration; the
      // measure is within 0.04% of it.
      expect(Math.abs(volumes(t)[0] - 1765.9)).toBeLessThan(1);
      const [solid] = solidsOf(t);
      expect(ShapeValidator.validate(solid.getShape()).findings).toEqual([]);
    }, 15_000);

    it("refuses a lid held tangent to the four walls, naming the corner where two of them meet", () => {
      const built = closedAgain("s.boundaryEdges()", -1, ".continuity('g1')");
      render();
      expect(errorOf(built.lid)).toMatch(/^fill: the faces beside the boundary meet at an angle at \((0|40), (0|20), 10\): one surface cannot be tangent to both\.\nHint: /);
    });
  });

  describe("cap", () => {
    it("closes the opening with one new face, answered by capFaces()", () => {
      const b = block();
      const df = (deleteFace(b.endFaces()) as unknown as Df).mode("cap");
      const caps = df.capFaces();
      render();
      asObject(caps).build();

      expect(errorOf(df)).toBeNull();
      const [solid] = solidsOf(df);
      expectSoundSolid(solid, 8000, 6);
      const faces = asObject(caps).getShapes() as Face[];
      expect(faces).toHaveLength(1);
      expect(facesOf(solid)).toContain(faces[0]);
      expect(SurfaceClassifier.classify(faces[0]).kind).toBe("plane");
      expect(boxOf(faces)).toEqual({ x: [0, 40], y: [0, 20], z: [10, 10] });
      expect(bucket(df, DeleteFace.BOUNDARY_EDGES_KEY)).toEqual([]);
    });
  });

  describe("bodies", () => {
    it("treats faces of two bodies, each on its own", () => {
      const a = block();
      sketch("xy", () => {
        testRect(10, 10, { at: [100, 0] });
      });
      const c = extrude(10).new() as unknown as ExtrudeBase;
      const df = (deleteFace(select(face().onPlane("xy", 10))) as unknown as Df).mode("open");
      render();

      expect(errorOf(df)).toBeNull();
      expect([asObject(a).getShapes(), asObject(c).getShapes()]).toEqual([[], []]);
      expect(sheetsOf(df).map(sheet => facesOf(sheet).length)).toEqual([5, 5]);
      expect(bucket(df, DeleteFace.BOUNDARY_EDGES_KEY)).toHaveLength(8);
    });

    it("refuses every face of a body, naming it, and changes nothing", () => {
      const b = located(block(), 3);
      const df = located(deleteFace(b), 4);
      render();

      expect(errorOf(df)).toBe(refusal(
        "deleteFace: that would remove all of the solid from line 3; use remove().",
        "Leave at least one face of it out of the selection, or remove the whole body with remove().",
      ));
      expect(solidsOf(b)).toHaveLength(1);
    });

    it("refuses an edge selection in FaceOperand's words", () => {
      block();
      const df = deleteFace(select(edge().onPlane("xy", 10)));
      render();

      expect(errorOf(df)).toBe(refusal(
        "deleteFace is an edge selection; it needs faces.",
        "Pass a face selection such as select(face()…), or the solid or surface that holds the faces.",
      ));
    });
  });

  describe("the preceding select", () => {
    it("deletes the faces of the select written before it when given none", () => {
      const b = block();
      select(face().onPlane("xy", 10));
      const df = (deleteFace() as unknown as Df).mode("open");
      render();

      expect(errorOf(df)).toBeNull();
      expect(asObject(b).getShapes()).toEqual([]);
      expect(facesOf(sheetsOf(df)[0])).toHaveLength(5);
    });

    it("refuses a statement with no faces and no select before it", () => {
      expect(() => deleteFace()).toThrow("deleteFace: give the faces to delete.");
    });
  });

  describe("colours", () => {
    it.each(["cap", "open"] as const)("keeps the colours of the faces that stay (%s)", mode => {
      const b = block();
      color("red", b.sideFaces());
      const df = (deleteFace(b.endFaces()) as unknown as Df).mode(mode);
      const scene = render();

      expect(errorOf(df)).toBeNull();
      const [body] = asObject(df).getShapes();
      expect([...faceColorsOf(scene, body).values()]).toEqual(Array(4).fill("#ff0000"));
    });

    it("keeps the colours of the faces heal rebuilds, the faces it grows to close the gap included (heal)", () => {
      const b = block();
      color("red", b.sideFaces());
      color("blue", b.endFaces());
      fillet(2, select(edge().onPlane("xy", 10)));
      const df = deleteFace(select(face().notPlanar())) as unknown as Df;
      const scene = render();

      expect(errorOf(df)).toBeNull();
      const [solid] = solidsOf(df);
      expectSoundSolid(solid, 8000, 6);
      const painted = [...faceColorsOf(scene, solid)].map(([f, colour]) => ({ at: f.center(), colour }));
      const colourAt = (at: (centre: { x: number; y: number; z: number }) => boolean) =>
        painted.filter(entry => at(entry.at)).map(entry => entry.colour);
      // The sides and the top were cut back by the fillet (8 high, 36 × 16)
      // and grow back to the block's (10 high, 40 × 20), every one rebuilt.
      expect(colourAt(at => near(at.x, 0) || near(at.x, 40) || near(at.y, 0) || near(at.y, 20))).toEqual(Array(4).fill("#ff0000"));
      expect(colourAt(at => near(at.z, 10))).toEqual(["#0000ff"]);
      expect(colourAt(at => near(at.z, 0))).toEqual([]);
    });
  });

  describe("picks", () => {
    it("writes a pick on a face or a rim edge that stayed through the feature that made it", () => {
      const b = located(block(), 2);
      const opened = located((deleteFace(b.endFaces()) as unknown as Df).mode("open"), 3);
      const scene = render();

      const [sheet] = sheetsOf(opened);
      const faces = Explorer.findFacesWrapped(sheet);
      const front = faces.findIndex(f => near(f.center().y, 0));
      faces.forEach(f => f.dispose());
      const side = synthesizeApplyFeature(scene, [{ shapeId: sheet.id, sub: { type: "face", index: front } }], "delete-face");
      expect(side.ok && side.args).toMatch(/^e\.sideFaces\(/);

      const edges = Explorer.findEdgesWrapped(sheet);
      const rimEdge = edges.findIndex(e => near(e.getFirstPoint().z, 10) && near(e.getLastPoint().z, 10));
      edges.forEach(e => e.dispose());
      const rim = synthesizeApplyFeature(scene, [{ shapeId: sheet.id, sub: { type: "edge", index: rimEdge } }], "fill");
      expect(rim).toMatchObject({ ok: true });
      // The rim edges are the extrude's own, kept as they were: written
      // through the bucket that made them, as a face that stayed is.
      expect(rim.ok && rim.args).toMatch(/^e\.endEdges\(/);
    });

    it("writes a pick on a face heal rebuilt as it writes one after a fillet, never through the delete face, and the written pick lands back on that face", () => {
      // Each program is a file of its own, built in a fresh scene.
      const program = (heal: boolean, statement = "") => fresh() && runFluid<{ e: ExtrudeBase; last: SceneObject }>(`
        const e = extrude(10, sketch("xy", () => { testRect(40, 20); }));
        let last = fillet(2, select(edge().onPlane("xy", 10)));
        ${heal ? `last = deleteFace(select(face().notPlanar()));` : ""}
        ${statement}
        return { e, last };
      `, { testRect });
      /** What synthesis writes for the side face at y = 0 and the top face at z = 10 of `holder`'s solid. */
      const written = (scene: Scene, holder: SceneObject) => {
        const [solid] = solidsOf(holder);
        const faces = Explorer.findFacesWrapped(solid);
        const indices = [faces.findIndex(f => near(f.center().y, 0)), faces.findIndex(f => near(f.center().z, 10))];
        faces.forEach(f => f.dispose());
        return indices.map(index => {
          const picked = synthesizeApplyFeature(scene, [{ shapeId: solid.id, sub: { type: "face", index } }], "delete-face");
          expect(picked).toMatchObject({ ok: true });
          return picked.ok ? picked.args : "";
        });
      };

      const filleted = program(false);
      const afterFillet = written(render(), filleted.last);
      const healed = program(true);
      const scene = render();
      expect(errorOf(healed.last)).toBeNull();
      const [side, grown] = written(scene, healed.last);

      // Heal rebuilds every face, the side kept and the top it grew alike, as
      // a fillet rebuilds the faces it trims. A modified face is never written
      // through its ancestor's bucket, which reads the face as it was before
      // the change (selection/attribution.ts), so both are written as
      // select() stand-ins that read the solid as it is: so after the fillet,
      // and so after the heal, never through the delete face, which made
      // neither.
      expect(afterFillet.map(args => /^select\(face\(\)/.test(args))).toEqual([true, true]);
      expect([side, grown].map(args => /^select\(face\(\)/.test(args) && !args.includes("df."))).toEqual([true, true]);

      // Written into the file after the heal, each pick reads back the face
      // it was made from: as a statement colours it, and as the edit
      // dialog's sources resolve it.
      const centreOf = (solid: Shape, index: number) => {
        const faces = Explorer.findFacesWrapped(solid);
        const centre = faces[index].center();
        faces.forEach(f => f.dispose());
        return centre;
      };
      for (const [args, on] of [[side, (at: Xyz) => near(at.y, 0)], [grown, (at: Xyz) => near(at.z, 10)]] as const) {
        const tinted = program(true, `color("green", ${args});`);
        const tintedScene = render();
        const green = [...faceColorsOf(tintedScene, solidsOf(tinted.last)[0])].filter(([, colour]) => colour === "#008000");
        expect(green.map(([f]) => on(f.center()))).toEqual([true]);

        const edited = program(true, `last = deleteFace(${args}).mode("cap");`);
        const editedScene = render();
        const lid = asObject(edited.last);
        expect(errorOf(lid)).toBeNull();
        const { line, column } = lid.getSourceLocation()!;
        const sources = resolveFeatureSources(editedScene, { index: editedScene.getAllSceneObjects().indexOf(lid), type: "delete-face", line, column });
        const slot = sources.ok && sources.feature === "delete-face" ? sources.faces[0] : null;
        expect(slot?.kind).toBe("entities");
        const [entity] = slot?.kind === "entities" ? slot.entities : [];
        // The healed solid, as it stood before the lid took it.
        const heal = editedScene.getAllSceneObjects().find(obj => obj instanceof DeleteFace && obj !== lid)!;
        const [healedSolid] = heal.getAddedShapes().filter(shape => shape.isSolid());
        expect(entity.sub.type).toBe("face");
        expect(entity.shapeId).toBe(healedSolid.id);
        expect(on(centreOf(healedSolid, entity.sub.index))).toBe(true);
      }
    });

    it("writes a pick on a cap through capFaces()", () => {
      const b = located(block(), 2);
      const capped = located((deleteFace(b.endFaces()) as unknown as Df).mode("cap"), 3);
      const scene = render();

      const [solid] = solidsOf(capped);
      const faces = Explorer.findFacesWrapped(solid);
      const lid = faces.findIndex(f => near(f.center().z, 10));
      faces.forEach(f => f.dispose());
      const picked = synthesizeApplyFeature(scene, [{ shapeId: solid.id, sub: { type: "face", index: lid } }], "delete-face");
      expect(picked.ok && picked.args).toBe("df.capFaces()");
      expect(picked.ok && picked.preview).toBe("deleteFace(df.capFaces())");
    });

    it("refuses an edge among the faces to delete", () => {
      const b = located(block(), 2);
      const scene = render();
      const solid = solidsOf(b)[0];
      expect(synthesizeApplyFeature(scene, [{ shapeId: solid.id, sub: { type: "edge", index: 0 } }], "delete-face"))
        .toMatchObject({ ok: false, reason: "deleteFace takes faces — pick faces only" });
    });
  });

  describe("repeat()", () => {
    it.each([
      ["cap", DeleteFace.CAP_FACES_KEY, 1],
      ["open", DeleteFace.BOUNDARY_EDGES_KEY, 4],
    ] as const)("deletes the faces of each instance in %s mode, with its own buckets", (mode, key, count) => {
      const b = block();
      const df = (deleteFace(b.endFaces()) as unknown as Df).mode(mode);
      const r = repeat("linear", "z", { count: 2, offset: 50 }, b, df) as unknown as RepeatBase;
      render();

      expect(errorOf(df)).toBeNull();
      const copy = r.getInstanceRoots(1).find(root => root instanceof DeleteFace) as DeleteFace;
      expect(copy).toBeDefined();
      expect(copy.getError()).toBeNull();
      const [body] = asObject(copy).getShapes();
      expect(body.isSolid()).toBe(mode === "cap");
      expect(facesOf(body)).toHaveLength(mode === "cap" ? 6 : 5);
      if (body.isSolid()) {
        expectSoundSolid(body, 8000, 6);
      }
      const members = bucket<Shape>(copy, key);
      expect(members).toHaveLength(count);
      expect(boxOf(members).z).toEqual([60, 60]);
    });
  });

  describe("repeat() of a heal", () => {
    it("heals the boss of each instance, the copy's body the plain block", () => {
      const b = block();
      sketch(plane("xy", 10), () => {
        circle([20, 10], 8);
      });
      const boss = extrude(5) as unknown as ExtrudeBase;
      const df = deleteFace(boss.sideFaces(), boss.endFaces()) as unknown as Df;
      const r = repeat("linear", "z", { count: 2, offset: 50 }, b, boss, df) as unknown as RepeatBase;
      render();

      expect(errorOf(df)).toBeNull();
      expectSoundSolid(solidsOf(df)[0], 8000, 6);
      const copy = r.getInstanceRoots(1).find(root => root instanceof DeleteFace) as DeleteFace;
      expect(copy?.getError()).toBeNull();
      const [solid] = solidsOf(copy);
      expectSoundSolid(solid, 8000, 6);
      expect(boxOf([solid]).z).toEqual([50, 60]);
      expect([bucket(copy, DeleteFace.CAP_FACES_KEY), bucket(copy, DeleteFace.BOUNDARY_EDGES_KEY)]).toEqual([[], []]);
    });
  });

  describe("the statement", () => {
    it("refuses a mode it does not know where it is written", () => {
      const b = block();
      expect(() => (deleteFace(b.endFaces()) as unknown as Df).mode("melt" as "heal"))
        .toThrow("deleteFace: .mode() takes 'heal', 'cap' or 'open'.");
    });

    it("carries its faces and its mode through copy, compare and serialize", () => {
      const top = asObject(block());
      const bottom = asObject(block(12));
      const make = () => new DeleteFace([top]);
      expectOptionsCarried<DeleteFace>(make, {
        faces: tool => { (tool as unknown as { faces: SceneObject[] }).faces[0] = bottom; },
        mode: tool => tool.mode("open"),
      });
      expect(make().getDependencies()).toEqual([top]);
      expect(make().serialize()).toEqual({ faces: [top.serialize()], mode: "heal" });
      expect(make().getType()).toBe("delete-face");
      expect(make().getDisplayType()).toBe("Delete Face");
      expect(SceneTypes.isEngineType("delete-face")).toBe(true);
      expect(nameHintFor("delete-face")).toBe("df");
    });
  });

  describe("its edit dialog's sources", () => {
    it("resolves each face operand as entities on the body before it", () => {
      const b = located(block(), 2);
      const df = located((deleteFace(b.endFaces()) as unknown as Df).mode("cap"), 3);
      const scene = render();
      expect(errorOf(df)).toBeNull();

      const index = scene.getAllSceneObjects().indexOf(asObject(df));
      const result = resolveFeatureSources(scene, { index, type: "delete-face", line: 3, column: 0 });
      expect(result.ok && result.feature).toBe("delete-face");
      if (result.ok && result.feature === "delete-face") {
        expect(result.faces).toHaveLength(1);
        expect(result.faces[0]).toMatchObject({ kind: "entities", entities: [{ sub: { type: "face" } }] });
      }
    });
  });

  describe("after a solid became a surface", () => {
    it("caps a face of the surface an open left, and resolves that statement's faces as entities on the surface", () => {
      const b = located(block(), 2);
      const opened = located((deleteFace(b.endFaces()) as unknown as Df).mode("open"), 3);
      const bottom = located(select(face().onPlane("xy", 0)), 4);
      const capped = located((deleteFace(bottom) as unknown as Df).mode("cap"), 5);
      const scene = render();

      expect([errorOf(opened), errorOf(capped)]).toEqual([null, null]);
      expect(asObject(opened).getShapes()).toEqual([]);
      const [sheet] = sheetsOf(capped);
      expect(facesOf(sheet)).toHaveLength(5);
      expect(bucket(capped, DeleteFace.CAP_FACES_KEY)).toHaveLength(1);

      const index = scene.getAllSceneObjects().indexOf(asObject(capped));
      const result = resolveFeatureSources(scene, { index, type: "delete-face", line: 5, column: 0 });
      expect(result.ok && result.feature === "delete-face" && result.faces).toMatchObject([
        { kind: "entities", entities: [{ sub: { type: "face" } }] },
      ]);
    });
  });

  describe("preview", () => {
    const request = (values: Partial<DeleteFaceGhostRequest>): DeleteFaceGhostRequest => ({ feature: "delete-face", faces: [], mode: "heal", ...values });
    const preview = (scene: Scene, values: Partial<DeleteFaceGhostRequest>) => buildFeatureGhost(scene, request(values), DEFAULT_MESH_CONFIG);
    const kinds = (ghost: ReturnType<typeof preview>) => (ghost.ok ? ghost.solids.map(solid => solid.kind) : ghost);
    /** The face of `owner`'s body whose centre `at` accepts, as a pick. */
    const pick = (owner: unknown, at: (centre: { x: number; y: number; z: number }) => boolean): GhostOperandRef => {
      const body = asObject(owner).getShapes()[0];
      const faces = Explorer.findFacesWrapped(body);
      const index = faces.findIndex(f => at(f.center()));
      faces.forEach(f => f.dispose());
      expect(index).toBeGreaterThanOrEqual(0);
      return { kind: "face", shapeId: body.id, index };
    };

    it("draws the faces to delete, then the cap or the rim by mode", () => {
      const b = block();
      const scene = render();
      const top = pick(b, at => near(at.z, 10));

      expect(kinds(preview(scene, { faces: [] }))).toEqual([]);
      expect(kinds(preview(scene, { faces: [top] }))).toEqual(["remove"]);
      expect(kinds(preview(scene, { faces: [top], mode: "cap" }))).toEqual(["remove", "surface"]);
      expect(kinds(preview(scene, { faces: [top], mode: "open" }))).toEqual(["remove", "wire", "wire", "wire", "wire"]);
    });

    it("draws the faces picked so far with the refusal beside them while a heal is incomplete", () => {
      const b = block();
      const scene = render();
      const side = pick(b, at => near(at.x, 40));

      const ghost = preview(scene, { faces: [side] });
      expect(kinds(ghost)).toEqual(["remove"]);
      expect(ghost).toMatchObject({
        approximate: "deleteFace: the neighbouring faces cannot be extended to close the gap (the selected face, around (40, 10, 5), could not be removed).",
      });
    });

    it("reads a statement's faces as the build does, as of before the statement it edits", () => {
      const b = located(block(), 2);
      const top = located(b.endFaces(), 3);
      located((deleteFace(top) as unknown as Df).mode("open"), 4);
      const scene = render();

      const edited = preview(scene, { faces: [{ kind: "statement", filePath: FILE, line: 3 }], mode: "cap", exclude: { filePath: FILE, line: 4 } });
      expect(kinds(edited)).toEqual(["remove", "surface"]);
      expect(edited).not.toHaveProperty("approximate");
    });
  });
});
