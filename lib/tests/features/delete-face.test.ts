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
import { circle } from "../../core/2d/index.js";
import { edge, face } from "../../filters/index.js";
import { DeleteFace } from "../../features/delete-face.js";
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
import { buildFeatureGhost, type DeleteFaceGhostRequest, type GhostOperandRef } from "../../rendering/feature-ghost.js";
import type { Scene } from "../../rendering/scene.js";
import { synthesizeApplyFeature } from "../../selection/explain.js";
import { resolveFeatureSources } from "../../selection/feature-sources.js";
import { nameHintFor } from "../../selection/types.js";
import { expectOptionsCarried } from "../helpers/option-contract.js";
import { testRect } from "../helpers/profiles.js";
import { expectSoundSolid } from "../helpers/sound-solids.js";
import { asObject, boxOf, bucket, errorOf, locatedIn, refusal, sheetsOf } from "../helpers/swept-surfaces.js";
import { faceColorsOf } from "../utils.js";

const FILE = "/tmp/delete-face-test.fluid.js";
const located = <T>(value: T, line: number) => locatedIn(FILE, value, line);
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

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

    it("is filled again by fill(df.boundaryEdges()) tangent to the wall: the round trip the two tools exist for", () => {
      const p = post();
      const df = (deleteFace(p.endFaces()) as unknown as Df).mode("open");
      const lid = fill(df.boundaryEdges()).continuity("g1");
      render();

      expect([errorOf(df), errorOf(lid)]).toEqual([null, null]);
      expect(asObject(lid).getWarnings()).toEqual([]);
      const [dome] = sheetsOf(lid);
      expect(facesOf(dome)).toHaveLength(1);
      // Tangent to the vertical wall, the lid rises above the rim it closes.
      expect(boxOf([dome]).z[1]).toBeGreaterThan(10);
      expect(sheetsOf(df)).toHaveLength(1);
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
