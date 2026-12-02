import { describe, it, expect } from "vitest";
import { setupOC, render } from "../setup.js";
import { getSceneManager } from "../../scene-manager.js";
import { Fill } from "../../features/fill.js";
import type { BuildError } from "../../common/build-error.js";
import type { Edge } from "../../common/edge.js";
import type { Face } from "../../common/face.js";
import type { SceneObject } from "../../common/scene-object.js";
import type { Shape } from "../../common/shape.js";
import { Sheet } from "../../common/sheet.js";
import { Solid } from "../../common/solid.js";
import { CurveOperand } from "../../helpers/curve-operand.js";
import { FaceOperand } from "../../helpers/face-operand.js";
import { Point } from "../../math/point.js";
import { Explorer } from "../../oc/explorer.js";
import { DEFAULT_MESH_CONFIG } from "../../oc/mesh.js";
import { ShapeProps } from "../../oc/props.js";
import { SheetOps } from "../../oc/sheet-ops.js";
import { buildFeatureGhost, type FillGhostRequest } from "../../rendering/feature-ghost.js";
import type { Scene } from "../../rendering/scene.js";
import { synthesizeApplyFeature } from "../../selection/explain.js";
import { resolveFeatureSources } from "../../selection/feature-sources.js";
import { continuityAt } from "../helpers/continuity.js";
import { testRect } from "../helpers/profiles.js";
import { expectSoundSolid } from "../helpers/sound-solids.js";
import { FLUID_FILE, runFluid } from "../helpers/run-fluid.js";
import { asObject, boxOf, bucket, errorOf, round } from "../helpers/swept-surfaces.js";
import { faceColorsOf } from "../utils.js";

/** A new, empty scene, as a file builds in. */
const fresh = () => {
  getSceneManager().startScene();
  getSceneManager().setCurrentFile("");
};

/** `code` built as a file builds it, in a fresh scene: what its `return` hands back. */
const program = <T = Record<string, SceneObject>>(code: string) => {
  fresh();
  return runFluid<T>(code, { testRect });
};

const shapesOf = (feature: unknown) => asObject(feature).getShapes();
const solidsOf = (feature: unknown) => shapesOf(feature).filter((shape): shape is Solid => shape instanceof Solid);
const sheetsOf = (feature: unknown) => shapesOf(feature).filter((shape): shape is Sheet => shape instanceof Sheet);
const volumeOf = (shape: Shape) => round(ShapeProps.getProperties(shape.getShape()).volumeMm3);
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
/** The index of the face of `body` whose centre `at` accepts. */
const faceWhere = (body: Shape, at: (centre: { x: number; y: number; z: number }) => boolean) => {
  const faces = Explorer.findFacesWrapped(body);
  const index = faces.findIndex(f => at(f.center()));
  faces.forEach(f => f.dispose());
  return index;
};

/** The 40 × 20 × 10 block opened at its top, then `fill(s.boundaryEdges())` with `chain` after it. */
const OPENED_BOX = `
  const e = extrude(10, sketch("xy", () => { testRect(40, 20); }));
  const s = deleteFace(e.endFaces()).mode("open");`;
const openedBox = (chain = "", after = "") => program<{ e: SceneObject; s: SceneObject; fl: Fill }>(`${OPENED_BOX}
  const marks = sketch(plane("xy", 15), () => ({ p: point([20, 10]) }));
  const fl = fill(s.boundaryEdges())${chain};
  ${after}
  return { e, s, fl };
`);

describe("fill joined along a surface's rim", () => {
  setupOC();

  it("closes the opened top of a box into one solid, which the opened surface leaves the scene for", () => {
    const { e, s, fl } = openedBox();
    const scene = render();

    expect(errorOf(fl)).toBeNull();
    const [solid] = solidsOf(fl);
    expect(shapesOf(fl)).toEqual([solid]);
    expectSoundSolid(solid, 8000, 6);
    expect(solid.getFaces()).toHaveLength(6);
    // The surface the open left, and the box before it, hold nothing now.
    const shown = new Set(scene.getAllSceneObjects());
    for (const gone of [e, s]) {
      expect(asObject(gone).getShapes(undefined, undefined, shown)).toEqual([]);
    }
    // faces() is the fill's own face, the lid; a solid has no rim.
    const [lid] = bucket<Face>(fl, Fill.FACES_KEY);
    expect(bucket(fl, Fill.FACES_KEY)).toHaveLength(1);
    expect(solid.getFaces().some(f => f.isSame(lid))).toBe(true);
    expect(boxOf([lid])).toEqual({ x: [0, 40], y: [0, 20], z: [10, 10] });
    expect(bucket(fl, Fill.BOUNDARY_EDGES_KEY)).toEqual([]);
  });

  it("domes the lid through a guide point 5 above the centre: a solid holding more", () => {
    const { fl } = openedBox(".guides(marks.geometries.p)");
    render();
    expect(errorOf(fl)).toBeNull();
    const [solid] = solidsOf(fl);
    expectSoundSolid(solid, volumeOf(solid), 6);
    expect(volumeOf(solid)).toBeGreaterThan(8000);
    expect(boxOf([solid]).z[1]).toBeGreaterThan(14.9);
  });

  it("stands apart with .new(): the opened surface stays as it was, the fill a surface of its own", () => {
    const { s, fl } = openedBox(".new()");
    render();
    expect(errorOf(fl)).toBeNull();
    const [walls] = sheetsOf(s);
    expect(walls.getFaces()).toHaveLength(5);
    expect(walls.getBoundaryEdges()).toHaveLength(4);
    const [lid] = sheetsOf(fl);
    expect(shapesOf(fl)).toEqual([lid]);
    expect(lid.getFaces()).toHaveLength(1);
    expect(bucket(fl, Fill.BOUNDARY_EDGES_KEY)).toEqual(lid.getBoundaryEdges());
    expect(asObject(fl).serialize()).toMatchObject({ operationMode: "new" });
  });

  it("closes a can with a dome tangent to its wall: a solid, smooth along the rim", () => {
    const { s, fl } = program<{ s: SceneObject; fl: Fill }>(`
      const e = extrude(10, sketch("xy", () => { circle([0, 0], 20); }));
      const s = deleteFace(e.endFaces()).mode("open");
      const fl = fill(s.boundaryEdges()).continuity("g1");
      return { s, fl };
    `);
    render();
    expect([errorOf(fl), asObject(fl).getWarnings()]).toEqual([null, []]);
    expect(shapesOf(s)).toEqual([]);
    const [solid] = solidsOf(fl);
    expectSoundSolid(solid, volumeOf(solid), 6);
    expect(volumeOf(solid)).toBeGreaterThan(Math.PI * 100 * 10);
    const [dome] = bucket<Face>(fl, Fill.FACES_KEY);
    const wall = solid.getFaces().find(f => !f.isSame(dome) && boxOf([f]).z[1] - boxOf([f]).z[0] > 9)!;
    const rimAt = (angle: number) => new Point(10 * Math.cos(angle), 10 * Math.sin(angle), 10);
    expect([0.5, 2, 3.5, 5].every(angle => continuityAt(dome, wall, rimAt(angle)).g1)).toBe(true);
  });

  it("fills one end of an open tube into one surface whose rim is the other end, and that end into a solid", () => {
    const TUBE = `const t = extrude(30, sketch("xy", () => { circle([0, 0], 20); })).surface();
      const f1 = fill(t.endEdges());`;
    const once = program<{ t: SceneObject; f1: Fill }>(`${TUBE} return { t, f1 };`);
    render();
    expect(errorOf(once.f1)).toBeNull();
    expect(shapesOf(once.t)).toEqual([]);
    const [cup] = sheetsOf(once.f1);
    expect(shapesOf(once.f1)).toEqual([cup]);
    // The tube's one face and the fill's.
    expect(cup.getFaces()).toHaveLength(2);
    const rim = bucket<Edge>(once.f1, Fill.BOUNDARY_EDGES_KEY);
    expect(rim).toHaveLength(1);
    expect(boxOf(rim).z).toEqual([0, 0]);
    expect(cup.getBoundaryEdges()).toEqual(rim);

    const twice = program<{ f1: Fill; f2: Fill }>(`${TUBE} const f2 = fill(f1.boundaryEdges()); return { f1, f2 };`);
    render();
    expect(errorOf(twice.f2)).toBeNull();
    expect(shapesOf(twice.f1)).toEqual([]);
    const [can] = solidsOf(twice.f2);
    expectSoundSolid(can, Math.PI * 100 * 30, 3);
    expect(can.getFaces()).toHaveLength(3);
    expect(bucket(twice.f2, Fill.BOUNDARY_EDGES_KEY)).toEqual([]);
  });

  it("stands apart on a sketch and on edges of a solid, the solid left as it was", () => {
    const { e, rim, outline } = program<{ e: SceneObject; rim: Fill; outline: Fill }>(`
      const e = extrude(10, sketch("xy", () => { testRect(40, 20); }));
      const rim = fill(e.endEdges());
      const outline = fill(sketch("xy", () => { testRect(10, 10, { at: [60, 0] }); }));
      return { e, rim, outline };
    `);
    render();
    for (const fl of [rim, outline]) {
      expect(errorOf(fl)).toBeNull();
      const [sheet] = sheetsOf(fl);
      expect(shapesOf(fl)).toEqual([sheet]);
      expect(sheet.getFaces()).toHaveLength(1);
      expect(bucket(fl, Fill.BOUNDARY_EDGES_KEY)).toHaveLength(4);
    }
    const [block] = solidsOf(e);
    expect(volumeOf(block)).toBe(8000);
    expect(block.getFaces()).toHaveLength(6);
  });

  it("joins every surface with a rim edge in the boundary into one body: the two halves of a tube's end", () => {
    const { a, b, fl } = program<{ a: SceneObject; b: SceneObject; fl: Fill }>(`
      const a = extrude(30, sketch("xy", () => { arc([10, 0], [-10, 0], [0, 0]); })).surface();
      const b = extrude(30, sketch("xy", () => { arc([-10, 0], [10, 0], [0, 0]); })).surface();
      const fl = fill(a.endEdges(), b.endEdges());
      return { a, b, fl };
    `);
    render();
    expect(errorOf(fl)).toBeNull();
    expect([shapesOf(a), shapesOf(b)]).toEqual([[], []]);
    const [body] = sheetsOf(fl);
    expect(shapesOf(fl)).toEqual([body]);
    expect(body.getFaces()).toHaveLength(3);
    // The sewing closes the halves' seams as well: the rim left is the tube's other end, in its two halves.
    const rim = bucket<Edge>(fl, Fill.BOUNDARY_EDGES_KEY);
    expect(rim).toHaveLength(2);
    expect(boxOf(rim).z).toEqual([0, 0]);
  });

  it("carries the colours painted on the opened box onto the faces they were on, the lid unpainted", () => {
    const painted = program<{ fl: Fill }>(`${OPENED_BOX}
      color("red", s);
      const fl = fill(s.boundaryEdges());
      return { fl };
    `);
    const scene = render();
    expect(errorOf(painted.fl)).toBeNull();
    const [solid] = solidsOf(painted.fl);
    const colours = [...faceColorsOf(scene, solid)];
    const [lid] = bucket<Face>(painted.fl, Fill.FACES_KEY);
    expect(colours.map(([, colour]) => colour)).toEqual(Array(5).fill("#ff0000"));
    expect(colours.some(([f]) => f.isSame(lid))).toBe(false);
  });

  it("lets the variable naming the opened surface reach the solid the fill made of it", () => {
    const { fl } = openedBox("", `color("blue", s);`);
    const scene = render();
    const [solid] = solidsOf(fl);
    expect([...faceColorsOf(scene, solid).values()]).toEqual(Array(6).fill("#0000ff"));
  });

  it("writes a pick on a wall of the solid as a select() stand-in that lands back on that wall, and one on the lid through faces()", () => {
    const { fl } = openedBox();
    const scene = render();
    const [solid] = solidsOf(fl);
    const written = [faceWhere(solid, c => near(c.y, 0)), faceWhere(solid, c => near(c.z, 10))].map(index => {
      const picked = synthesizeApplyFeature(scene, [{ shapeId: solid.id, sub: { type: "face", index } }], "delete-face");
      expect(picked).toMatchObject({ ok: true });
      return picked.ok ? picked.args : "";
    });
    // The wall was rebuilt by the sewing: never written through an
    // accessor of the surface or the box the fill used up.
    expect(written[0]).toMatch(/^select\(face\(\)/);
    expect(written[0]).not.toMatch(/\b[es]\./);
    expect(written[1]).toBe("fl.faces()");

    const tinted = openedBox("", `color("green", ${written[0]});`);
    const tintedScene = render();
    const [tintedSolid] = solidsOf(tinted.fl);
    const green = [...faceColorsOf(tintedScene, tintedSolid)].filter(([, colour]) => colour === "#008000");
    expect(green.map(([f]) => near(f.center().y, 0))).toEqual([true]);
  });

  it("refuses a sewing that leaves the fill apart from a surface whose rim it names, naming that surface's statement", () => {
    const { s, away } = program<{ s: SceneObject; away: Fill }>(`${OPENED_BOX}
      const away = fill(sketch(plane("xy", 50), () => { testRect(40, 20); }));
      return { s, away };
    `);
    const scene = render();
    // A surface made elsewhere, handed in as the fill of the box's rim: no
    // build makes one, so the refusal is read where the build and the
    // preview read it.
    const rimOf = asObject((s as unknown as { boundaryEdges(): unknown }).boundaryEdges());
    rimOf.build();
    const loop = CurveOperand.loopEdges([rimOf], Fill.TOOL);
    const held = FaceOperand.bodiesIn(scene.getAllSceneObjects());
    const [sheet] = sheetsOf(away);
    const refused = Fill.refusalOfJoining({ sheet, warnings: [], tolerance: SheetOps.SEWING_TOLERANCE }, loop, held) as BuildError;
    const line = asObject(s).getSourceLocation()!.line;
    expect([refused.diagnostic, refused.hint]).toEqual([
      `fill: the surface could not be joined to the surface from line ${line} along its rim.`,
      "Use .new() to keep the fill a surface of its own.",
    ]);
    // Refused, the surface is as it was.
    expect(sheetsOf(s)).toHaveLength(1);
  });

  describe("the preview", () => {
    const preview = (scene: Scene, values: Partial<FillGhostRequest>) => buildFeatureGhost(
      scene, { feature: "fill", boundary: [], continuity: "g0", adjacent: [], guides: [], ...values }, DEFAULT_MESH_CONFIG);

    it("runs the join the build runs: the edited fill's rim read as before it, joined or kept apart, nothing approximate", () => {
      const { fl } = openedBox();
      const scene = render();
      const { line, column } = asObject(fl).getSourceLocation()!;
      const sources = resolveFeatureSources(scene, { index: scene.getAllSceneObjects().indexOf(asObject(fl)), type: "fill", line, column });
      if (!sources.ok || sources.feature !== "fill") {
        throw new Error("expected the fill's sources");
      }
      // The rim, as entities of the opened surface as it stood before the fill took it.
      expect(sources.boundary).toHaveLength(1);
      const slot = sources.boundary[0];
      expect(slot.kind).toBe("entities");
      const boundary = slot.kind === "entities"
        ? slot.entities.map(entity => ({ kind: "edge" as const, shapeId: entity.shapeId, index: entity.sub.index }))
        : [];
      expect(boundary).toHaveLength(4);
      const exclude = { filePath: FLUID_FILE, line };
      for (const operation of [undefined, "add", "new"] as const) {
        const ghost = preview(scene, { boundary, exclude, ...(operation ? { operation } : {}) });
        expect(ghost).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
        expect(ghost).not.toHaveProperty("approximate");
      }
    });
  });
});
