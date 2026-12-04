import { describe, it, expect } from "vitest";
import { setupOC, render, addToScene, expectDisplayConsumed } from "../setup.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import select from "../../core/select.js";
import repeat from "../../core/repeat.js";
import thicken from "../../core/thicken.js";
import fillet from "../../core/fillet.js";
import translate from "../../core/translate.js";
import { circle, offset } from "../../core/2d/index.js";
import { edge, face } from "../../filters/index.js";
import { OffsetSurface } from "../../features/offset-surface.js";
import { OffsetCurve } from "../../features/offset-curve.js";
import { Offset } from "../../features/2d/offset.js";
import { ExtrudeBase } from "../../features/extrude-base.js";
import { RepeatBase } from "../../features/repeat-base.js";
import { SceneObject } from "../../common/scene-object.js";
import { Edge } from "../../common/edge.js";
import { Shape } from "../../common/shape.js";
import { Sheet } from "../../common/sheet.js";
import { Solid } from "../../common/solid.js";
import { SceneTypes } from "../../common/scene-types.js";
import { Explorer } from "../../oc/explorer.js";
import { ShapeProps } from "../../oc/props.js";
import { SurfaceClassifier } from "../../oc/surface-classifier.js";
import { DEFAULT_MESH_CONFIG } from "../../oc/mesh.js";
import { buildFeatureGhost, type GhostOperandRef } from "../../rendering/feature-ghost.js";
import type { Scene } from "../../rendering/scene.js";
import { synthesizeApplyFeature } from "../../selection/explain.js";
import { resolveFeatureSources } from "../../selection/feature-sources.js";
import { nameHintFor } from "../../selection/types.js";
import { CheckJs } from "../helpers/check-js.js";
import { expectOptionsCarried } from "../helpers/option-contract.js";
import { testRect } from "../helpers/profiles.js";
import { TestSheets } from "../helpers/sheets.js";
import { loadShapes, useLoadedBodies } from "../helpers/loaded-bodies.js";
import { expectSoundSolid, filletLoss } from "../helpers/sound-solids.js";
import {
  area, asObject, boxOf, errorOf, ghostBox, locatedIn, refusal, round, segs, sheetsOf, vase, type Chain,
} from "../helpers/swept-surfaces.js";

const FILE = "/tmp/offset-surface-test.fluid.js";
const located = <T>(value: T, line: number) => locatedIn(FILE, value, line);

/** The scene's objects, every removal applied. */
const shownIn = (scene: Scene) => new Set(scene.getAllSceneObjects());
const solidsOf = (feature: unknown) => asObject(feature).getShapes().filter((shape): shape is Solid => shape instanceof Solid);
/** What a feature built, whether a later feature has taken it since or not. */
const addedBy = <T extends Shape>(feature: unknown, type: new (...args: never[]) => T) => asObject(feature).getAddedShapes().filter((shape): shape is T => shape instanceof type);
const volumeOf = (shapes: Shape[]) => round(shapes.reduce((sum, shape) => sum + ShapeProps.getProperties(shape.getShape()).volumeMm3, 0));
const areaOf = (sheets: Sheet[]) => round(sheets.reduce((sum, sheet) => sum + area(sheet), 0));

/** Whether any face of `sheets` is a face of `body` itself rather than one built apart from it. */
const sharesFaces = (sheets: Sheet[], body: Solid | Sheet) =>
  sheets.some(sheet => sheet.getFaces().some(f => body.getFaces().some(g => g.getShape().IsSame(f.getShape()))));

/** A 40 × 20 × `height` block on the XY plane, x 0…40, y 0…20. */
function block(height = 10): ExtrudeBase {
  sketch("xy", () => {
    testRect(40, 20);
  });
  return extrude(height) as unknown as ExtrudeBase;
}

/** A 20 × 10 surface standing on the XY plane along y = `y`, from x = 0 to 20; its normal points to +y. */
const wall = (y = 0) => extrude(10, segs([[[0, y], [20, y]]])).surface();

/** A disc of diameter 20 at the origin, extruded 10: a cylinder of radius 10. */
function rod(): ExtrudeBase {
  sketch("xy", () => {
    circle([0, 0], 20);
  });
  return extrude(10) as unknown as ExtrudeBase;
}

describe("offset surface", () => {
  setupOC();
  useLoadedBodies();

  describe("faces of a solid", () => {
    it("offsets the side faces outward into one surface, and leaves the solid as it was", () => {
      const b = block();
      const os = offset(2, b.sideFaces());
      const scene = render();

      expect(errorOf(os)).toBeNull();
      const sheets = sheetsOf(os);
      expect(sheets).toHaveLength(1);
      expect(sheets[0].getFaces()).toHaveLength(4);
      // Each wall moved 2 out, extended to meet its neighbours at the corners.
      expect(boxOf(sheets)).toEqual({ x: [-2, 42], y: [-2, 22], z: [0, 10] });
      expect(areaOf(sheets)).toBe((44 + 24) * 2 * 10);
      const [solid] = solidsOf(b);
      expect(asObject(b).getShapes(undefined, undefined, shownIn(scene))).toEqual([solid]);
      expect(volumeOf([solid])).toBe(8000);
      expect(sharesFaces(sheets, solid)).toBe(false);
    });

    it("goes out of the material for a positive distance and into it for a negative one", () => {
      const b = block();
      const up = offset(2, b.endFaces());
      const down = offset(-2, b.endFaces());
      const under = offset(2, b.startFaces());
      render();
      expect(boxOf(sheetsOf(up))).toEqual({ x: [0, 40], y: [0, 20], z: [12, 12] });
      expect(boxOf(sheetsOf(down))).toEqual({ x: [0, 40], y: [0, 20], z: [8, 8] });
      expect(boxOf(sheetsOf(under))).toEqual({ x: [0, 40], y: [0, 20], z: [-2, -2] });
    });

    it("changes a cylinder's radius by the distance", () => {
      const r = rod();
      const outward = offset(3, r.sideFaces());
      const inward = offset(-3, r.sideFaces());
      render();
      const radii = (feature: unknown) => sheetsOf(feature).flatMap(sheet => sheet.getFaces())
        .map(f => round(SurfaceClassifier.classify(f).radius!));
      expect([...new Set(radii(outward))]).toEqual([13]);
      expect([...new Set(radii(inward))]).toEqual([7]);
      expect(areaOf(sheetsOf(outward))).toBeCloseTo(2 * Math.PI * 13 * 10, 6);
      expect(areaOf(sheetsOf(inward))).toBeCloseTo(2 * Math.PI * 7 * 10, 6);
    });

    it("closes the corner of a free-form surface with a round face where its faces cannot be extended to meet", () => {
      const out = offset(2, vase());
      const inside = offset(-2, vase());
      render();
      for (const [feature, faces] of [[out, 3], [inside, 2]] as const) {
        expect(errorOf(feature)).toBeNull();
        const sheets = sheetsOf(feature);
        expect(sheets).toHaveLength(1);
        expect(sheets[0].getFaces()).toHaveLength(faces);
      }
    });

    it("joins two faces meeting at a sharp edge again, outward and inward", () => {
      const b = block();
      const out = offset(2, b.endFaces(), select(face().onPlane("yz", 40)));
      const inside = offset(-2, b.endFaces(), select(face().onPlane("yz", 40)));
      render();
      for (const [feature, top, side] of [[out, 12, 42], [inside, 8, 38]] as const) {
        expect(errorOf(feature)).toBeNull();
        const sheets = sheetsOf(feature);
        expect(sheets).toHaveLength(1);
        expect(sheets[0].getFaces()).toHaveLength(2);
        // The top reaches the moved side, the side the moved top: they meet along one edge.
        expect(boxOf(sheets)).toEqual({ x: [0, side], y: [0, 20], z: [0, top] });
        expect(areaOf(sheets)).toBe(side * 20 + top * 20);
        expect(sheets[0].getEdges().filter(e => sheets[0].getFacesOfEdge(e).length === 2)).toHaveLength(1);
      }
    });

    it("offsets a whole solid into a closed surface round it", () => {
      const b = block();
      const os = offset(1, b);
      render();
      expect(errorOf(os)).toBeNull();
      const sheets = sheetsOf(os);
      expect(sheets).toHaveLength(1);
      expect(sheets[0].isClosed()).toBe(true);
      expect(boxOf(sheets)).toEqual({ x: [-1, 41], y: [-1, 21], z: [-1, 11] });
    });

    it("copies the faces where they are at distance zero, on geometry of its own, which moves apart from the solid", () => {
      const b = block();
      const copy = offset(0, b.sideFaces());
      const moved = translate(0, 0, 30, copy);
      const scene = render();
      expect(errorOf(copy)).toBeNull();
      const sheets = addedBy(copy, Sheet);
      expect(sheets).toHaveLength(1);
      expect(boxOf(sheets)).toEqual({ x: [0, 40], y: [0, 20], z: [0, 10] });
      expect(areaOf(sheets)).toBe(1200);
      const [solid] = solidsOf(b);
      expect(sharesFaces(sheets, solid)).toBe(false);

      expect(errorOf(moved)).toBeNull();
      const shown = scene.getAllSceneObjects().flatMap(obj => obj.getShapes(undefined, undefined, shownIn(scene)));
      expect(boxOf(shown.filter((shape): shape is Sheet => shape instanceof Sheet))).toEqual({ x: [0, 40], y: [0, 20], z: [30, 40] });
      expect(boxOf(asObject(b).getShapes(undefined, undefined, shownIn(scene)))).toEqual({ x: [0, 40], y: [0, 20], z: [0, 10] });
    });
  });

  describe("surfaces", () => {
    it("offsets a whole surface into a parallel one to its own side, and the surface stays", () => {
      const s = wall();
      const ahead = offset(2, s);
      const behind = offset(-2, s);
      const scene = render();
      expect(boxOf(sheetsOf(ahead))).toEqual({ x: [0, 20], y: [2, 2], z: [0, 10] });
      expect(boxOf(sheetsOf(behind))).toEqual({ x: [0, 20], y: [-2, -2], z: [0, 10] });
      expect(asObject(s).getShapes(undefined, undefined, shownIn(scene)).filter(shape => shape instanceof Sheet)).toHaveLength(1);
    });

    it("offsets an imported curved surface", () => {
      const pipe = loadShapes([TestSheets.halfPipe(10, 20)]);
      const os = offset(3, pipe);
      render();
      expect(errorOf(os)).toBeNull();
      expect(areaOf(sheetsOf(os))).toBeCloseTo(Math.PI * 13 * 20, 6);
    });
  });

  describe("faces that do not make one surface", () => {
    it("gives one surface per body", () => {
      block();
      sketch("xy", () => {
        testRect(10, 10, { at: [60, 0] });
      });
      extrude(10);
      const os = offset(2, select(face().onPlane("xy", 10)));
      render();
      const sheets = sheetsOf(os);
      expect(sheets).toHaveLength(2);
      expect(sheets.map(sheet => boxOf([sheet]))).toEqual([
        { x: [0, 40], y: [0, 20], z: [12, 12] },
        { x: [60, 70], y: [0, 10], z: [12, 12] },
      ]);
    });

    it("gives one surface per set of faces of one body that do not touch", () => {
      const b = block();
      const os = offset(2, b.endFaces(), b.startFaces());
      render();
      expect(sheetsOf(os).map(sheet => boxOf([sheet]).z)).toEqual([[12, 12], [-2, -2]]);
    });
  });

  describe("the select(…) before it", () => {
    it("is the faces when none are given, and its highlight leaves the display", () => {
      block();
      const top = asObject(select(face().onPlane("xy", 10)));
      const os = offset(2);
      const scene = render();
      expect(errorOf(os)).toBeNull();
      expect(boxOf(sheetsOf(os))).toEqual({ x: [0, 40], y: [0, 20], z: [12, 12] });
      expectDisplayConsumed(scene, top);
    });

    it("given as the faces, loses its highlight and is spoken for", () => {
      block();
      const top = asObject(select(face().onPlane("xy", 10)));
      const os = offset(2, top);
      const scene = render();
      expect(errorOf(os)).toBeNull();
      expectDisplayConsumed(scene, top);
      expect(() => offset(3)).toThrow("offset: outside a sketch, give the faces to offset.");
    });
  });

  describe("accessors", () => {
    it("reads the faces and the open rim of every surface it made", () => {
      const b = block();
      const os = offset(2, b.sideFaces()) as unknown as OffsetSurface;
      const first = asObject(os.faces(0));
      const rim = asObject(os.boundaryEdges());
      addToScene(first);
      addToScene(rim);
      render();
      const [sheet] = sheetsOf(os);
      expect(os.getState(OffsetSurface.FACES_KEY)).toEqual(sheet.getFaces());
      expect(first.getShapes()).toEqual([sheet.getFaces()[0]]);
      // The band's top and bottom loops.
      expect(rim.getShapes()).toHaveLength(8);
      expect((rim.getShapes() as Edge[]).every(e => sheet.getBoundaryEdges().includes(e))).toBe(true);
    });
  });

  describe("refusals", () => {
    const refusalOf = (feature: unknown) => (render(), errorOf(feature));

    it("refuses edges and a sketch, pointing to the curve's form", () => {
      const b = block();
      const edgesRefusal = refusal("offset: these are edges.", "To offset a curve along faces write offset(d, edges, { on: faces }).");
      expect(refusalOf(offset(2, b.endEdges()))).toBe(edgesRefusal);
      expect(refusalOf(offset(2, select(edge().onPlane("xy", 10))))).toBe(edgesRefusal);
      expect(refusalOf(offset(2, segs([[[0, 30], [10, 30]]])))).toBe(edgesRefusal);
    });

    it("refuses a distance past the faces' tightest bend on that side", () => {
      const r = rod();
      expect(refusalOf(offset(-10, r.sideFaces()))).toBe(refusal(
        "offset: the distance is larger than the faces' tightest bend allows on this side.",
        "Use a smaller distance, or the other side.",
      ));
      // Outward, a cylinder never folds.
      expect(refusalOf(offset(30, r.sideFaces()))).toBeNull();
    });

    it("refuses an offset the kernel cannot make, with what its check found", () => {
      // Inward past half its width, the walls of a box would cross.
      const box = loadShapes([TestSheets.openBox(10, 10, 10)]);
      const error = refusalOf(offset(-6, box))!;
      expect(error).toMatch(/^offset: could not offset these faces \(joined offset validation failed: invalidTopology: /);
      expect(error).toMatch(/\.\nHint: Try a smaller distance, or offset the faces in smaller groups\.$/);
    });

    it("refuses faces that hold no face", () => {
      const b = block();
      expect(refusalOf(offset(2, b.sideFaces(face().cylinder())))).toBe(refusal(
        "offset: the faces argument holds no faces.",
        "Give a surface, a solid, or a selection of faces that matches some.",
      ));
    });

    it("refuses a call with no faces, a distance that is no number, an empty list and an argument that is no object", () => {
      const b = block();
      expect(() => (offset as Chain)(2)).toThrow("offset: outside a sketch, give the faces to offset.");
      expect(() => (offset as Chain)("2", b)).toThrow("offset: the distance must be a number; got '2'.");
      expect(() => (offset as Chain)(2, [])).toThrow("offset: the faces argument is an empty list; give it the faces to offset.");
      expect(() => (offset as Chain)(2, b, 3)).toThrow("offset: the faces argument must be faces, a surface or a solid or a list of them; got 3.");
    });
  });

  describe("the statement", () => {
    it("carries its distance and faces through the four methods", () => {
      const b = asObject(block());
      const s = asObject(wall());
      const make = () => new OffsetSurface(2, [b]);
      expectOptionsCarried<OffsetSurface>(make, {
        distance: tool => { (tool as unknown as { distance: number }).distance = 0; },
        faces: tool => { (tool as unknown as { targets: SceneObject[] }).targets[0] = s; },
      });
      expect(make().getDependencies()).toEqual([b]);
      expect(make().getType()).toBe("offset-surface");
      expect(make().getDisplayType()).toBe("Offset Surface");
      expect(Object.keys(make().serialize())).toEqual(["distance", "faces"]);
      expect(SceneTypes.isEngineType("offset-surface")).toBe(true);
      expect(nameHintFor("offset-surface")).toBe("os");
    });

    it("is the sketch tool inside a sketch, the offset curve with { on } and the offset surface otherwise", () => {
      const b = block();
      let inSketch!: unknown;
      sketch("xy", () => {
        inSketch = offset(5, circle([0, 40], 10));
      });
      const curve = offset(2, b.endEdges(), { on: b.endFaces() });
      const surface = offset(2, b.endFaces());
      render();
      expect(inSketch).toBeInstanceOf(Offset);
      expect(curve).toBeInstanceOf(OffsetCurve);
      expect(surface).toBeInstanceOf(OffsetSurface);
      expect([inSketch, curve, surface].map(errorOf)).toEqual([null, null, null]);
    });

    it("is typed by where it is written: the surface for faces, the sketch offset for sketch geometry and filters", () => {
      const check = CheckJs.check({
        "model.fluid.js": [
          `import { sketch, extrude, circle, offset } from "fluidcad/core";`,
          `import { edge } from "fluidcad/filters";`,
          `const b = extrude(10, sketch("xy", () => { circle([0, 0], 20); }));`,
          `sketch("xy", () => {`,
          `  const c = circle([0, 0], 20);`,
          `  const around = offset(5, c);`,
          `  around.close().edge(0).start();`,
          `  const whole = offset(-2);`,
          `  const arcs = offset(1, edge().arc());`,
          `});`,
          `const os = offset(2, b.sideFaces());`,
          `os.faces(0); os.boundaryEdges();`,
          `const copy = offset(0, b.endFaces(), [b.startFaces()]);`,
          `const oc = offset(2, b.endEdges(), { on: b.sideFaces() });`,
        ].join("\n"),
      });
      expect(check.diagnostics()).toEqual([]);
      expect(check.typeOf("model.fluid.js", "around")).toBe("IOffset");
      expect(check.typeOf("model.fluid.js", "whole")).toBe("IOffset");
      expect(check.typeOf("model.fluid.js", "arcs")).toBe("IOffset");
      expect(check.typeOf("model.fluid.js", "os")).toBe("IOffsetSurface");
      expect(check.typeOf("model.fluid.js", "copy")).toBe("IOffsetSurface");
      expect(check.typeOf("model.fluid.js", "oc")).toBe("IOffsetCurve");
    });
  });

  describe("repeat()", () => {
    it("repeats the surface with its buckets", () => {
      const b = block();
      const os = offset(2, b.endFaces());
      const r = repeat("linear", "z", { count: 2, offset: 50 }, os) as unknown as RepeatBase;
      render();
      expect(errorOf(os)).toBeNull();
      const [copy] = r.getInstanceRoots(1);
      expect(copy).toBeInstanceOf(OffsetSurface);
      expect(copy.getError()).toBeNull();
      const [sheet] = sheetsOf(copy);
      expect(boxOf([sheet])).toEqual({ x: [0, 40], y: [0, 20], z: [62, 62] });
      expect(copy.getState(OffsetSurface.FACES_KEY)).toEqual(sheet.getFaces());
      expect(copy.getState(OffsetSurface.BOUNDARY_EDGES_KEY)).toEqual(sheet.getBoundaryEdges());
    });
  });

  describe("a thickened offset", () => {
    it.each([1, -1])("thickens by %d into a sound solid a fillet rounds", thickness => {
      const b = block();
      const t = thicken(thickness, offset(2, b.endFaces())).new() as Chain;
      const f = fillet(0.25, t.endEdges());
      render();
      expect(errorOf(t)).toBeNull();
      const [solid] = addedBy(t, Solid);
      expect(boxOf([solid]).z).toEqual(thickness > 0 ? [12, 13] : [11, 12]);
      expectSoundSolid(solid, 800, 6);
      expect(errorOf(f)).toBeNull();
      // The rounds lose a little less at the four corners, where they meet.
      expectSoundSolid(solidsOf(f)[0], 800 - filletLoss(0.25, 120), 1);
    });

    it.each([[1, (46 * 26 - 44 * 24) * 10], [-1, (44 * 24 - 42 * 22) * 10]])("thickens the joined offset of the side faces by %d into a sound solid", (thickness, volume) => {
      const b = block();
      const t = thicken(thickness, offset(2, b.sideFaces())).new();
      render();
      expect(errorOf(t)).toBeNull();
      expectSoundSolid(solidsOf(t)[0], volume, 6);
    });
  });

  describe("the preview", () => {
    const ref = (line: number): GhostOperandRef => ({ kind: "statement", filePath: FILE, line });

    it("draws the surfaces from a statement, a whole surface or a solid's faces", () => {
      located(wall(), 2);
      const b = located(block(), 3);
      located(b.endFaces(), 4);
      const scene = render();
      const ahead = buildFeatureGhost(scene, { feature: "offset-surface", distance: 2, faces: [ref(2)] }, DEFAULT_MESH_CONFIG);
      expect(ahead).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
      expect(ghostBox(ahead).y).toEqual([2, 2]);
      const solid = buildFeatureGhost(scene, { feature: "offset-surface", distance: 1, faces: [ref(3)] }, DEFAULT_MESH_CONFIG);
      expect(ghostBox(solid)).toEqual({ x: [-1, 41], y: [-1, 21], z: [-1, 11] });
    });

    it("draws a picked face of a solid offset outward", () => {
      const b = located(block(), 2);
      const scene = render();
      const solid = asObject(b).getShapes()[0];
      const faces = Explorer.findFacesWrapped(solid);
      const top = faces.findIndex(f => Math.abs(f.center().z - 10) < 1e-6);
      faces.forEach(f => f.dispose());
      const result = buildFeatureGhost(scene, {
        feature: "offset-surface", distance: 3, faces: [{ kind: "face", shapeId: solid.id, index: top }],
      }, DEFAULT_MESH_CONFIG);
      expect(result).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
      expect(ghostBox(result)).toEqual({ x: [0, 40], y: [0, 20], z: [13, 13] });
    });

    it("says why the build refuses, and shows nothing for a pick the scene no longer holds", () => {
      located(rod(), 2);
      const scene = render();
      const folded = buildFeatureGhost(scene, { feature: "offset-surface", distance: -10, faces: [ref(2)] }, DEFAULT_MESH_CONFIG);
      expect(folded).toEqual({
        ok: false, surface: true, reason: "offset: the distance is larger than the faces' tightest bend allows on this side.",
      });
      const missing = buildFeatureGhost(scene, { feature: "offset-surface", distance: 2, faces: [ref(9)] }, DEFAULT_MESH_CONFIG);
      expect(missing.ok).toBe(false);
    });

    it("reads the faces of the edited statement as they were before it, a later fillet notwithstanding", () => {
      const b = located(block(), 2);
      located(select(face().onPlane("xy", 10)), 3);
      located(offset(2), 4);
      located(fillet(1, b.endEdges()), 5);
      const scene = render();
      const plain = buildFeatureGhost(scene, { feature: "offset-surface", distance: 2, faces: [ref(3)] }, DEFAULT_MESH_CONFIG);
      expect(plain).toMatchObject({ ok: false, reason: "offset: no solid or surface in scope holds a selected face." });
      const edited = buildFeatureGhost(scene, {
        feature: "offset-surface", distance: 2, faces: [ref(3)], exclude: { filePath: FILE, line: 4 },
      }, DEFAULT_MESH_CONFIG);
      expect(edited).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
      expect(ghostBox(edited).z).toEqual([12, 12]);
    });
  });

  describe("its edit dialog's sources", () => {
    it("resolves the faces, a statement by call site and a selection as entities, each argument a slot", () => {
      located(block(), 2);
      const s = located(wall(30), 4);
      const sides = located(select(face().onPlane("xz")), 5);
      const os = located(offset(1, s, sides), 7);
      const scene = render();
      expect(errorOf(os)).toBeNull();

      const index = scene.getAllSceneObjects().indexOf(asObject(os));
      const result = resolveFeatureSources(scene, { index, type: "offset-surface", line: 7, column: 0 });
      expect(result.ok && result.feature).toBe("offset-surface");
      if (result.ok && result.feature === "offset-surface") {
        expect(result.faces).toHaveLength(2);
        expect(result.faces[0]).toEqual({ kind: "sketch", filePath: FILE, line: 4, column: 0 });
        expect(result.faces[1]).toMatchObject({ kind: "entities" });
      }
    });
  });

  describe("picks", () => {
    it("synthesizes face picks as offset(...) arguments, and refuses an edge", () => {
      const b = located(block(), 2);
      const scene = render();
      const solid = asObject(b).getShapes()[0];
      const faces = Explorer.findFacesWrapped(solid);
      const top = faces.findIndex(f => Math.abs(f.center().z - 10) < 1e-6);
      faces.forEach(f => f.dispose());

      const picked = synthesizeApplyFeature(scene, [{ shapeId: solid.id, sub: { type: "face", index: top } }], "offset-surface");
      expect(picked.ok).toBe(true);
      if (picked.ok) {
        expect(picked.preview).toBe(`offset(${picked.args})`);
        expect(picked.spec.feature).toBe("offset-surface");
        expect(picked.spec.value).toBeUndefined();
      }
      const edgePick = synthesizeApplyFeature(scene, [{ shapeId: solid.id, sub: { type: "edge", index: 0 } }], "offset-surface");
      expect(edgePick).toMatchObject({ ok: false, reason: "offset takes faces — pick faces only" });
    });
  });
});
