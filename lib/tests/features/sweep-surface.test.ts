import { describe, it, expect } from "vitest";
import { setupOC, render, addToScene, expectDisplayConsumed } from "../setup.js";
import sketch from "../../core/sketch.js";
import sweep from "../../core/sweep.js";
import extrude from "../../core/extrude.js";
import helix from "../../core/helix.js";
import curve from "../../core/curve.js";
import select from "../../core/select.js";
import repeat from "../../core/repeat.js";
import { arc, circle, line, spline } from "../../core/2d/index.js";
import { edge, face } from "../../filters/index.js";
import { getSceneManager } from "../../scene-manager.js";
import { DEFAULT_MESH_CONFIG } from "../../oc/mesh.js";
import { EdgeOps } from "../../oc/edge-ops.js";
import { ShapeProps } from "../../oc/props.js";
import { SweepOps } from "../../oc/sweep-ops.js";
import { SweptSurface } from "../../oc/swept-surface.js";
import { CurveOperand } from "../../helpers/curve-operand.js";
import { SceneObject } from "../../common/scene-object.js";
import { Edge } from "../../common/edge.js";
import { Shape } from "../../common/shape.js";
import { Solid } from "../../common/solid.js";
import { Sweep } from "../../features/sweep.js";
import { SweepSurface } from "../../features/sweep-surface.js";
import { RepeatBase } from "../../features/repeat-base.js";
import { Sketch } from "../../features/2d/sketch.js";
import { buildFeatureGhost, type FeatureGhostResult, type SweepGhostRequest } from "../../rendering/feature-ghost.js";
import { SceneCompare } from "../../rendering/scene-compare.js";
import type { Scene } from "../../rendering/scene.js";
import { explainSelection, synthesizeApplyFeature } from "../../selection/explain.js";
import { resolveFeatureSources } from "../../selection/feature-sources.js";
import { expectOptionsCarried } from "../helpers/option-contract.js";
import { testRect } from "../helpers/profiles.js";
import {
  area, asObject, boxOf, bucket, edgeAt, errorOf, expectNear, ghostBox, kindsOf, locatedIn, refusal, segs, sheetOf, sheetsOf,
  type Chain,
} from "../helpers/swept-surfaces.js";

const FILE = "/tmp/sweep-surface-test.fluid.js";

const located = <T>(value: T, line: number) => locatedIn(FILE, value, line);

const CORNER = refusal(
  "sweep: a surface cannot be swept around a sharp corner yet.",
  "Round the corner in the path, or sweep each straight run separately.",
);

/** A straight path up world Z from the origin. */
const rise = (length = 50) => segs([[[0, 0], [0, length]]], "xz");

/** A quarter circle of radius 20 on the XY plane, from +x round to +y. */
const quarter = () => sketch("xy", () => {
  arc([20, 0], [0, 20], [0, 0]);
}) as unknown as Sketch;

/** A spline that wanders up the front plane from the origin. */
const wave = () => sketch("xz", () => {
  spline([0, 0], [10, 20], [0, 40], [15, 60]);
}) as unknown as Sketch;

/** Half a circle of radius 10 on the XY plane, open toward -y: a gutter's profile. */
const gutter = () => sketch("xy", () => {
  arc([10, 0], [-10, 0], [0, 0]);
}) as unknown as Sketch;

/** An L on the front plane that starts on {@link quarter}: 10 up at x = 20, then 10 out. */
const step = () => segs([[[20, 0], [20, 10]], [[20, 10], [30, 10]]], "xz");

/** A quarter circle of radius 30 on the front plane that rises from the block's top at the origin. */
const quarterUp = () => sketch("xz", () => {
  arc([0, 5], [30, 35], [30, 5]);
}) as unknown as Sketch;

/** A 20 x 10 x `height` block on the XY plane. */
function block(height = 5): SceneObject {
  sketch("xy", () => {
    testRect(20, 10);
  });
  return extrude(height).new() as unknown as SceneObject;
}

const SWEEP_REQUEST: SweepGhostRequest = {
  feature: "sweep",
  op: "new",
  thin: null,
  path: { kind: "wire", filePath: FILE, line: 2 },
  profile: { filePath: FILE, line: 3 },
};

const ghost = (scene: Scene, request: Partial<SweepGhostRequest>): FeatureGhostResult =>
  buildFeatureGhost(scene, { ...SWEEP_REQUEST, ...request }, DEFAULT_MESH_CONFIG);

describe("sweep(…).surface()", () => {
  setupOC();

  describe("the surface", () => {
    it("carries an arc along a straight path into one piece of a cylinder", () => {
      const path = rise();
      gutter();
      const s = sweep(path).surface();
      render();

      const sheet = sheetOf(s);
      expect(asObject(s).getShapes()).toEqual([sheet]);
      expect(kindsOf(sheet)).toEqual(["cylinder"]);
      expect(area(sheet)).toBeCloseTo(Math.PI * 10 * 50, 6);
      expect(boxOf([sheet])).toEqual({ x: [-10, 10], y: [0, 10], z: [0, 50] });
      expect(sheet.isClosed()).toBe(false);
    });

    it("carries a line along an arc into a cylinder, a flat ring or a cone, by how the line stands, with a rim at both ends", () => {
      const built = ([[[20, 0], [20, 10]], [[20, 0], [30, 0]], [[20, 0], [30, 10]]] as const).map(([from, to]) => {
        const path = quarter();
        const profile = segs([[[...from], [...to]]], "xz");
        return sweep(path, profile).surface();
      });
      render();

      const [upright, flat, sloped] = built.map(sheetOf);
      expect(built.map(s => kindsOf(sheetOf(s)))).toEqual([["cylinder"], ["plane"], ["cone"]]);
      expect(area(upright)).toBeCloseTo((Math.PI / 2) * 20 * 10, 6);
      expect(area(flat)).toBeCloseTo((Math.PI / 4) * (30 ** 2 - 20 ** 2), 6);
      expect(boxOf([sloped])).toEqual({ x: [0, 30], y: [0, 30], z: [0, 10] });
      for (const s of built) {
        expect(boxOf(bucket(s, "start-edges")).y).toEqual([0, 0]);
        expect(boxOf(bucket(s, "end-edges")).x).toEqual([0, 0]);
      }
    });

    it("carries an open profile of two segments along a spline into one surface of two faces that share an edge", () => {
      const path = wave();
      segs([[[0, 0], [10, 0]], [[10, 0], [10, 10]]]);
      const s = sweep(path).surface();
      render();

      const sheet = sheetOf(s);
      expect(sheet.getFaces()).toHaveLength(2);
      // The two free sides and the seam the faces share.
      expect(bucket(s, "side-edges")).toHaveLength(3);
      expect(sheet.getBoundaryEdges()).toHaveLength(6);
      expect(bucket<Edge>(s, "side-edges").filter(side => !sheet.getBoundaryEdges().includes(side))).toHaveLength(1);
    });

    it("carries a closed circle along a spline into a tube wall with two circular rims and no caps", () => {
      const path = wave();
      sketch("xy", () => {
        circle([0, 0], 5);
      });
      const s = sweep(path).surface();
      render();

      const sheet = sheetOf(s);
      expect(sheet.getFaces()).toHaveLength(1);
      expect(sheet.isClosed()).toBe(false);
      const rims = sheet.getBoundaryWires();
      expect(rims).toHaveLength(2);
      expect(rims.every(rim => rim.isClosed())).toBe(true);
      // A closed edge's seam is no edge of the surface.
      expect(bucket(s, "side-edges")).toHaveLength(0);
      expect([bucket(s, "start-edges").length, bucket(s, "end-edges").length]).toEqual([1, 1]);
    });

    it("carries a line along a helix into a helicoid: one surface, a face per turn", () => {
      const path = helix("z").radius(20).pitch(10).turns(3);
      const profile = segs([[[-20, 0], [-30, 0]]], "yz");
      const s = sweep(path as never, profile).surface();
      render();

      const sheet = sheetOf(s);
      expect(sheet.getFaces()).toHaveLength(3);
      expect(sheet.getBoundaryWires()).toHaveLength(1);
      const pitchPerRadian = 10 / (2 * Math.PI);
      const swept = (r: number) => (r * Math.hypot(r, pitchPerRadian) + pitchPerRadian ** 2 * Math.log(r + Math.hypot(r, pitchPerRadian))) / 2;
      expect(area(sheet) / (6 * Math.PI * (swept(30) - swept(20)))).toBeCloseTo(1, 4);
      expectNear(boxOf([sheet]), { x: [-30, 30], y: [-30, 30], z: [0, 30] });
      // Two sides of the line, each traced once per turn.
      expect(bucket(s, "side-edges")).toHaveLength(6);
      expect([bucket(s, "start-edges").length, bucket(s, "end-edges").length]).toEqual([1, 1]);
    });

    it("carries a profile round a closed path into a closed band with no start and no end", () => {
      const path = sketch("xy", () => {
        circle([0, 0], 40);
      });
      const profile = segs([[[20, 0], [20, 10]]], "xz");
      const band = sweep(path, profile).surface();
      const ring = sketch("xy", () => {
        circle([0, 0], 40);
      });
      const tube = sketch("xz", () => {
        circle([20, 0], 6);
      });
      const torus = sweep(ring, tube).surface();
      render();

      const sheet = sheetOf(band);
      expect(kindsOf(sheet)).toEqual(["cylinder"]);
      expect(area(sheet)).toBeCloseTo(2 * Math.PI * 20 * 10, 6);
      expect([bucket(band, "start-edges").length, bucket(band, "end-edges").length]).toEqual([0, 0]);
      expect(sheet.getBoundaryWires()).toHaveLength(2);
      expect(bucket(band, "side-edges")).toEqual(sheet.getBoundaryEdges());

      const closed = sheetOf(torus);
      expect(closed.isClosed()).toBe(true);
      expect(closed.getBoundaryEdges()).toHaveLength(0);
      expect(asObject(torus).getShapes().map(shape => shape.getType())).toEqual(["surface"]);
    });

    it("runs on past the path where .extend() says", () => {
      const path = rise();
      const profile = gutter();
      const longer = sweep(path, profile).extend("end", 5).surface();
      const both = (sweep(path, profile).surface() as Chain).extend("start", 3).extend("end", 5);
      render();

      expect(boxOf(sheetsOf(longer)).z).toEqual([0, 55]);
      expect(area(sheetOf(longer))).toBeCloseTo(Math.PI * 10 * 55, 6);
      expect(boxOf(sheetsOf(both)).z).toEqual([-3, 55]);
      expect(boxOf(bucket(longer, "end-edges")).z).toEqual([55, 55]);
    });

    it("refuses a path with a sharp corner, and takes the same path with the corner rounded", () => {
      const sharp = segs([[[0, 0], [0, 40]], [[0, 40], [30, 40]]], "xz");
      const profile = segs([[[0, -5], [0, 5]]]);
      const cornered = sweep(sharp, profile).surface();
      const rounded = sketch("xz", () => {
        line([0, 0], [0, 30]);
        arc([10, 40], [0, 30], [10, 30]);
        line([10, 40], [30, 40]);
      });
      const smooth = sweep(rounded, profile).surface();
      render();

      expect(errorOf(cornered)).toBe(CORNER);
      expect(sheetsOf(cornered)).toHaveLength(0);
      const sheet = sheetOf(smooth);
      expect(kindsOf(sheet)).toEqual(["plane", "cylinder", "plane"]);
    });

    it("makes one surface per connected chain", () => {
      const path = rise();
      segs([[[0, 0], [10, 0]], [[20, 0], [30, 5]]]);
      const s = sweep(path).surface();
      render();

      expect(errorOf(s)).toBeNull();
      expect(sheetsOf(s).map(sheet => boxOf([sheet]).x)).toEqual([[0, 10], [20, 30]]);
      expect([bucket(s, "start-edges").length, bucket(s, "end-edges").length, bucket(s, "side-edges").length]).toEqual([2, 2, 4]);
    });

    it("gives the same surface wherever .surface() stands in the chain", () => {
      const path = rise();
      const profile = gutter();
      const first = (sweep(path, profile).surface() as Chain).extend("end", 5).new();
      const last = (sweep(path, profile).extend("end", 5).new() as Chain).surface();
      render();

      expect(boxOf(sheetsOf(first))).toEqual(boxOf(sheetsOf(last)));
      expect(area(sheetOf(first))).toBeCloseTo(area(sheetOf(last)), 9);
    });
  });

  describe("the profile", () => {
    it("is set on the path as a solid's is: a profile askew to the path is squared to it", () => {
      const tilted = () => sketch("xy", () => {
        circle([0, 0], 10);
      }) as unknown as Sketch;
      const lean = () => segs([[[0, 0], [20, 40]]], "xz");
      const solid = sweep(lean(), tilted()).new();
      const surface = sweep(lean(), tilted()).surface();
      render();

      const wall = (asObject(solid).getState("side-faces") as Shape[])[0];
      expect(area(sheetOf(surface))).toBeCloseTo(area(wall), 6);
      expect(boxOf([sheetOf(surface)])).toEqual(boxOf([wall]));
    });

    it("follows a helix as a solid's does: a circle leaves the wall of the solid's coil", () => {
      const coil = () => helix("z").radius(20).pitch(10).turns(2) as never;
      const ring = () => sketch("yz", () => {
        circle([-20, 0], 4);
      }) as unknown as Sketch;
      const solid = sweep(coil(), ring()).new();
      const surface = sweep(coil(), ring()).surface();
      render();

      const walls = asObject(solid).getState("side-faces") as Shape[];
      expect(area(sheetOf(surface))).toBeCloseTo(walls.reduce((sum, wall) => sum + area(wall), 0), 6);
      expect(boxOf([sheetOf(surface)])).toEqual(boxOf(walls));
      expect(sheetOf(surface).getFaces()).toHaveLength(walls.length);
    });

    it("that spans no plane is carried as it stands: a straight line askew to the path", () => {
      const path = segs([[[0, 0], [10, 50]]]);
      const profile = segs([[[0, 0], [10, 10]]], "xz");
      const s = sweep(path, profile).surface();
      render();

      const sheet = sheetOf(s);
      expect(kindsOf(sheet)).toEqual(["plane"]);
      expect(boxOf([sheet])).toEqual({ x: [0, 20], y: [0, 50], z: [0, 10] });
      expect(boxOf(bucket(s, "start-edges"))).toEqual({ x: [0, 10], y: [0, 0], z: [0, 10] });
    });

    it("takes a named sketch, one entity of a sketch, a curve, a feature's edges and an edge selection", () => {
      const drawn = sketch("xy", () => {
        const a = line([0, 0], [10, 0]);
        const b = line([20, 0], [30, 0]);
        return { a, b };
      }) as unknown as Sketch & { geometries: Record<string, Chain> };
      const ofSketch = sweep(rise(), drawn).surface();
      const ofEntity = sweep(rise(), drawn.geometries.b).surface();
      const ofCurve = sweep(rise(), curve(gutter()) as never).surface();
      const box = block() as unknown as { endEdges(...args: number[]): SceneObject };
      const ofSelection = sweep(quarterUp(), select(edge().onPlane("xy", 5)) as never).surface();
      const ofEdges = sweep(quarterUp(), box.endEdges() as never).surface();
      render();

      expect([ofSketch, ofEntity, ofCurve, ofEdges, ofSelection].map(errorOf)).toEqual([null, null, null, null, null]);
      expect(sheetsOf(ofSketch)).toHaveLength(2);
      expect(boxOf(sheetsOf(ofEntity)).x).toEqual([20, 30]);
      expect(kindsOf(sheetOf(ofCurve))).toEqual(["cylinder"]);
      // The block's top rim, a closed loop of four lines: a tube of four faces with a rim at each end.
      expect(sheetOf(ofEdges).getFaces()).toHaveLength(4);
      expect(sheetOf(ofEdges).getBoundaryWires()).toHaveLength(2);
      expect(boxOf(sheetsOf(ofSelection))).toEqual(boxOf(sheetsOf(ofEdges)));
    });

    it("takes several in one statement as one profile, chained where they meet", () => {
      const path = rise();
      const a = segs([[[0, 0], [10, 0]]]);
      const b = curve(segs([[[10, 0], [10, 10]]])) as unknown as SceneObject;
      const apart = segs([[[30, 0], [40, 0]]]);
      const s = sweep(path, a, b as never, apart).surface();
      render();

      expect(errorOf(s)).toBeNull();
      expect(sheetsOf(s).map(sheet => sheet.getFaces().length)).toEqual([2, 1]);
      expect((s as unknown as Sweep).getSources()).toEqual([a, b, apart]);
    });

    it("leaves a sketch standing alone as the path, the last sketch as the profile", () => {
      const path = rise();
      const profile = gutter();
      const s = sweep(path).surface() as unknown as Sweep;
      render();

      expect(s.path).toBe(path);
      expect(s.getSources()).toEqual([profile]);
      expect(errorOf(s)).toBeNull();
    });

    it("refuses no curve, a face source and a fork, in sweep's words", () => {
      const path = rise();
      const empty = sweep(path, sketch("xy", () => {})).surface();
      const box = block();
      const ofFaces = sweep(path, select(face().onPlane("xy", 5)) as never).surface();
      const forked = sweep(path, segs([[[0, 0], [10, 0]], [[10, 0], [20, 0]], [[10, 0], [10, 10]]])).surface();
      render();

      expect(errorOf(empty)).toBe(refusal(
        "sweep: the profile has no curves to sweep.",
        "Draw the profile in a sketch, or give a curve or a selection of edges.",
      ));
      expect(errorOf(ofFaces)).toBe(refusal(
        "sweep: .surface() sweeps curves; the profile is a face selection.",
        "Pick its edges, for example edge().boundaryOf(…).",
      ));
      expect(errorOf(forked)).toMatch(/^sweep: the profile branches at \(10, 0, 0\); a curve cannot fork\./);
      expect(asObject(box).getShapes()).toHaveLength(1);
    });
  });

  describe("SweepOps.sweepSurface", () => {
    it("answers one surface with its edges by where they came from, as the surface's own", () => {
      const path = quarter();
      const profile = step();
      render();

      const spine = CurveOperand.wire(path, "path");
      const [wire] = CurveOperand.chain(profile.getEdges(), "profile");
      const parts = SweepOps.sweepSurface(spine, wire, [profile.getPlane()]);
      try {
        expect(parts.sheets).toHaveLength(1);
        const own = parts.sheets[0].getEdges();
        expect([parts.startEdges.length, parts.endEdges.length, parts.sideEdges.length]).toEqual([2, 2, 3]);
        expect([...parts.startEdges, ...parts.endEdges, ...parts.sideEdges].every(part => own.includes(part))).toBe(true);
        expect(boxOf(parts.startEdges).y).toEqual([0, 0]);
        expect(boxOf(parts.endEdges).x).toEqual([0, 0]);
      } finally {
        SweptSurface.dispose(parts);
        spine.dispose();
        wire.dispose();
      }
    });
  });

  describe("its buckets", () => {
    it("answers every face, the profile at both ends, the edges the vertices trace, and the rim", () => {
      const path = quarter();
      step();
      const s = sweep(path).surface();
      const picks = {
        sideFaces: asObject(s.sideFaces()),
        faces: asObject(s.faces()),
        startEdges: asObject(s.startEdges()),
        endEdges: asObject(s.endEdges()),
        sideEdges: asObject(s.sideEdges()),
        boundaryEdges: asObject(s.boundaryEdges()),
        secondFace: asObject(s.faces(1)),
      };
      Object.values(picks).forEach(addToScene);
      render();

      const sheet = sheetOf(s);
      expect(picks.sideFaces.getShapes()).toEqual(sheet.getFaces());
      expect(picks.faces.getShapes()).toEqual(sheet.getFaces());
      expect(picks.startEdges.getShapes()).toHaveLength(2);
      expect(boxOf(picks.startEdges.getShapes()).y).toEqual([0, 0]);
      expect(picks.endEdges.getShapes()).toHaveLength(2);
      expect(boxOf(picks.endEdges.getShapes()).x).toEqual([0, 0]);
      // One arc per vertex of the profile: the seam between the faces and the two free sides.
      expect(picks.sideEdges.getShapes()).toHaveLength(3);
      expect(picks.sideEdges.getShapes().every(side => EdgeOps.isClosed(side as Edge) === false)).toBe(true);
      expect(picks.boundaryEdges.getShapes()).toEqual(sheet.getBoundaryEdges());
      expect(picks.boundaryEdges.getShapes()).toHaveLength(6);
      expect(picks.secondFace.getShapes()).toEqual([sheet.getFaces()[1]]);
      // Every edge of the surface is in a bucket, and each bucket holds the surface's own edges.
      const listed = [...bucket<Edge>(s, "start-edges"), ...bucket<Edge>(s, "end-edges"), ...bucket<Edge>(s, "side-edges")];
      expect(new Set(listed).size).toBe(7);
      expect(sheet.getEdges().every(own => listed.includes(own))).toBe(true);
    });

    it("lists the start and end edges in the profile's order", () => {
      const path = quarter();
      step();
      const s = sweep(path).surface();
      render();

      const zOf = (key: string) => bucket<Edge>(s, key).map(member => boxOf([member]).z);
      expect(zOf("start-edges")).toEqual([[0, 10], [10, 10]]);
      expect(zOf("end-edges")).toEqual([[0, 10], [10, 10]]);
    });

    it("records the surface's faces and edges as the feature's additions", () => {
      const path = quarter();
      step();
      const s = asObject(sweep(path).surface());
      render();

      expect(s.getAddedFaces()).toHaveLength(2);
      expect(s.getAddedEdges()).toHaveLength(7);
    });

    it("offers faces() and boundaryEdges() for a surface only", () => {
      const path = rise();
      sketch("xy", () => {
        circle([0, 0], 5);
      });
      const solid = sweep(path).new() as unknown as Sweep;
      const surface = asObject(sweep(path).surface());
      render();

      expect(solid.bucketDefs("face").map(def => def.accessor)).not.toContain("faces");
      expect(solid.bucketDefs("edge").map(def => def.accessor)).not.toContain("boundaryEdges");
      expect(surface.bucketDefs("face").map(def => def.accessor)).toContain("faces");
      expect(surface.bucketDefs("edge").map(def => def.accessor)).toContain("boundaryEdges");
    });
  });

  describe("what a surface cannot carry", () => {
    const shaping: [string, (s: Chain) => Chain][] = [
      ["thin", s => s.thin(1)],
      ["draft", s => s.draft(2)],
      ["endOffset", s => s.endOffset(1)],
      ["drill", s => s.drill(false)],
      ["region", s => s.region("a")],
    ];
    const placing: [string, (s: Chain) => Chain][] = [
      ["add", s => s.add()],
      ["remove", s => s.remove()],
      ["scope", s => s.scope("none")],
    ];

    it.each(shaping)("refuses .%s(), before or after .surface()", (call, chain) => {
      const path = rise();
      const profile = gutter();
      const after = chain(sweep(path, profile).surface());
      const before = (chain(sweep(path, profile)) as Chain).surface();
      render();

      const text = refusal(`sweep: .${call}() does not apply to a surface.`, `Take .${call}() out, or take .surface() out to make a solid.`);
      expect([errorOf(after), errorOf(before)]).toEqual([text, text]);
      expect(sheetsOf(after)).toHaveLength(0);
    });

    it.each(placing)("refuses .%s(): a surface is always a body of its own", (call, chain) => {
      const s = chain(sweep(rise(), gutter()).surface());
      render();

      expect(errorOf(s)).toBe(`sweep: a surface is always a separate body; remove .${call}().`);
    });

    it("takes .new() and .extend(), which change nothing a surface is", () => {
      const s = (sweep(rise(), gutter()).surface() as Chain).new().extend("end", 1);
      render();

      expect(errorOf(s)).toBeNull();
    });
  });

  describe("a solid", () => {
    it("refuses an open profile, with what to do about it", () => {
      const path = rise();
      const profile = gutter();
      const open = sweep(path, profile);
      const walled = sweep(path, profile).thin(1).new();
      render();

      expect(errorOf(open)).toBe(refusal(
        "sweep: the profile is open, so it encloses nothing to fill.",
        "Close the profile, use .thin(t) for a wall, or .surface() for a surface.",
      ));
      expect(asObject(open).getShapes()).toHaveLength(0);
      expect(asObject(walled).getShapes().map(shape => shape.getType())).toEqual(["solid"]);
    });

    it("still builds a closed region with a stray open line beside it", () => {
      const path = rise();
      sketch("xy", () => {
        circle([0, 0], 5);
        line([20, 0], [30, 0]);
      });
      const s = sweep(path).new();
      render();

      expect(asObject(s).getShapes().map(shape => shape.getType())).toEqual(["solid"]);
    });

    it("refuses several profiles, and a source that is not a sketch: curves point to .surface(), faces to a sketch", () => {
      const path = rise();
      const a = sketch("xy", () => {
        circle([0, 0], 5);
      });
      const b = sketch("xy", () => {
        circle([20, 0], 5);
      });
      const several = sweep(path, a, b);
      const ofCurve = sweep(path, curve(gutter()) as never);
      block();
      const ofFaces = sweep(path, select(face().onPlane("xy", 5)) as never);
      render();

      expect(errorOf(several)).toBe(refusal(
        "sweep: 2 profiles are given; a solid takes one.",
        "Add .surface() to sweep their curves into surfaces, or write one sweep per profile.",
      ));
      expect(errorOf(ofCurve)).toBe(refusal(
        "sweep: the source has no face to sweep.",
        "Give a sketch, or add .surface() to sweep its curves as a surface.",
      ));
      expect(errorOf(ofFaces)).toBe(refusal(
        "sweep: a solid is made from a sketch's regions, and the source is not a sketch.",
        "Give a sketch.",
      ));
    });
  });

  describe("in the scene", () => {
    it("stands on its own: a solid in its way is neither fused with nor cut", () => {
      const box = block(10);
      const path = rise();
      const s = sweep(path, gutter()).surface();
      render();

      const solids = asObject(box).getShapes();
      expect(solids).toHaveLength(1);
      expect((solids[0] as Solid).getFaces()).toHaveLength(6);
      expect(ShapeProps.getProperties(solids[0].getShape()).volumeMm3).toBeCloseTo(20 * 10 * 10, 6);
      expect(area(sheetOf(s))).toBeCloseTo(Math.PI * 10 * 50, 6);
    });

    it("hides its sketch and its path and leaves both readable: a second feature takes them again", () => {
      const path = rise();
      const profile = gutter();
      const first = sweep(path, profile).surface();
      const second = sweep(path, profile).extend("end", 10).surface();
      const scene = render();

      expectDisplayConsumed(scene, profile);
      expectDisplayConsumed(scene, path);
      expect(boxOf(sheetsOf(first)).z).toEqual([0, 50]);
      expect(boxOf(sheetsOf(second)).z).toEqual([0, 60]);
    });

    it("hides a curve object and leaves it readable", () => {
      const c = asObject(curve(gutter()));
      const s = sweep(rise(), c as never).surface();
      const scene = render();

      expect(errorOf(s)).toBeNull();
      expectDisplayConsumed(scene, c);
    });

    it("is repeated as a surface, with its buckets", () => {
      const path = quarter();
      step();
      const s = sweep(path).surface();
      const copies = repeat("linear", "z", { count: 2, offset: 50 }, s) as unknown as RepeatBase;
      const copiedRim = asObject((copies.instance(1) as Chain).boundaryEdges());
      const copiedEnd = asObject(copies.instance(1).endEdges(0));
      addToScene(copiedRim);
      addToScene(copiedEnd);
      render();

      const [copy] = copies.getInstanceRoots(1);
      expect(copy).toBeInstanceOf(Sweep);
      expect((copy as Sweep).isSurface()).toBe(true);
      const sheet = sheetOf(copy);
      expect(boxOf([sheet]).z).toEqual([50, 60]);
      expect(bucket(copy, "side-faces")).toEqual(sheet.getFaces());
      expect(bucket(copy, "faces")).toEqual(sheet.getFaces());
      expect([bucket(copy, "start-edges").length, bucket(copy, "end-edges").length, bucket(copy, "side-edges").length]).toEqual([2, 2, 3]);
      expect(bucket(copy, "boundary-edges")).toEqual(sheet.getBoundaryEdges());
      expect(copiedRim.getShapes()).toEqual(sheet.getBoundaryEdges());
      expect(copiedEnd.getShapes()).toEqual([bucket<Edge>(copy, "end-edges")[0]]);
    });
  });

  describe("what carries the flag", () => {
    it("is carried by createCopy, compareTo and serialize", () => {
      const path = rise();
      const profile = gutter();
      expectOptionsCarried(() => new Sweep(path, profile), {
        surface: s => s.surface(),
        extend: s => s.extend("end", 5),
      });

      expect(new Sweep(path, profile).surface().serialize()).toMatchObject({ surface: true });
      expect(new Sweep(path, profile).serialize().surface).toBeUndefined();
      expect(new Sweep(path, profile).surface().isSurface()).toBe(true);
    });

    it("carries a curve source and several profiles as it carries a sketch", () => {
      const path = rise();
      const profile = gutter();
      const c = asObject(curve(gutter()));
      expectOptionsCarried(() => new Sweep(path, c), { surface: s => s.surface() });
      expect(new Sweep(path, c).getDependencies()).toEqual([c, path]);

      const several = new Sweep(path, [profile, c]).surface();
      expect(several.getDependencies()).toEqual([profile, c, path]);
      expect(several.serialize().moreProfiles).toHaveLength(1);
      expect((several.createCopy(new Map()) as Sweep).getSources()).toEqual([profile, c]);
      expect(several.compareTo(new Sweep(path, profile).surface())).toBe(false);
    });

    it("compares the calls a surface refuses by, since they can leave the state as it was", () => {
      const path = rise();
      const profile = gutter();
      const make = () => new Sweep(path, profile).surface();

      expect(make().compareTo(make())).toBe(true);
      expect(make().add().compareTo(make())).toBe(false);
      expect(make().add().compareTo(make().add())).toBe(true);
      const copy = make().add().createCopy(new Map()) as Sweep;
      expect([...copy.solidCalls()]).toEqual(["add"]);
    });

    it("rebuilds when .surface() is added to a statement, and when it is taken out", () => {
      const build = (surface: boolean) => {
        const path = rise();
        sketch("xy", () => {
          circle([0, 0], 5);
        });
        const s = sweep(path).new() as Chain;
        return surface ? s.surface() : s;
      };
      build(false);
      render();
      const solidScene = getSceneManager().currentScene;

      const surfaceScene = getSceneManager().startScene();
      const asSurface = build(true);
      SceneCompare.compare(solidScene, surfaceScene);
      render();
      expect(asObject(asSurface).getShapes().map(shape => shape.getType())).toEqual(["surface"]);

      const again = getSceneManager().startScene();
      const asSolid = build(false);
      SceneCompare.compare(surfaceScene, again);
      render();
      expect(asObject(asSolid).getShapes().map(shape => shape.getType())).toEqual(["solid"]);
    });
  });

  describe("the preview", () => {
    it("draws the surfaces the build makes, as bodies of kind surface", () => {
      const path = located(quarter(), 2);
      located(step(), 3);
      const s = located(sweep(path).surface(), 4);
      const scene = render() as Scene;
      expect(errorOf(s)).toBeNull();

      const preview = ghost(scene, { surface: true });
      expect(preview).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
      expect(preview.ok && preview.solids).toHaveLength(1);
      // The meshes run through the surface's vertices; between them they cut the arcs' chords.
      expectNear(ghostBox(preview), boxOf(sheetsOf(s)));
    });

    it("runs on past the path as the dialog's extend rows say, and does not read the operation", () => {
      located(rise(), 2);
      located(gutter(), 3);
      const scene = render() as Scene;

      expect(ghostBox(ghost(scene, { surface: true })).z).toEqual([0, 50]);
      expect(ghostBox(ghost(scene, { surface: true, extendStart: 3, extendEnd: 5 })).z).toEqual([-3, 55]);
      for (const op of ["add", "remove", "new"] as const) {
        expect(ghostBox(ghost(scene, { surface: true, op })).z).toEqual([0, 50]);
      }
    });

    it("draws one body per chain, and reads a curve by its statement, picked edges, and several of them together", () => {
      located(rise(), 2);
      located(segs([[[0, 0], [10, 0]], [[20, 0], [30, 5]]]), 3);
      located(curve(located(segs([[[40, 0], [50, 0]]]), 4)), 5);
      const box = located(block(), 7);
      const scene = render() as Scene;

      const chains = ghost(scene, { surface: true });
      expect(chains.ok && chains.solids.map(solid => solid.kind)).toEqual(["surface", "surface"]);
      expect(ghostBox(ghost(scene, { surface: true, profile: { filePath: FILE, line: 5 } })).x).toEqual([40, 50]);

      const top = edgeAt(box, [0, 0, 5], [20, 0, 5]);
      const ofEdges = ghost(scene, { surface: true, profile: { kind: "edges", edges: [top] } });
      expect(ofEdges).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
      // The path passes through the edge 5 up, and the surface runs the whole path through it.
      expect(ghostBox(ofEdges)).toEqual({ x: [0, 20], y: [0, 0], z: [0, 50] });

      const together = ghost(scene, {
        surface: true,
        profile: { kind: "curves", statements: [{ filePath: FILE, line: 5 }], edges: [top] },
      });
      expect(together.ok && together.solids).toHaveLength(2);
    });

    it("takes the path as picked edges", () => {
      const box = located(block(40), 2);
      located(gutter(), 3);
      const scene = render() as Scene;

      const upright = edgeAt(box, [0, 0, 0], [0, 0, 40]);
      const preview = ghost(scene, { surface: true, path: { kind: "edges", entities: [upright] } });
      expect(ghostBox(preview).z).toEqual([0, 40]);
    });

    it("shows nothing for what the scene no longer holds", () => {
      located(rise(), 2);
      located(gutter(), 3);
      const scene = render() as Scene;

      const lost = { ok: false, reason: "Those picks are not in the rendered scene." };
      expect(ghost(scene, { surface: true, profile: { filePath: FILE, line: 9 } })).toEqual(lost);
      expect(ghost(scene, { surface: true, profile: { kind: "edges", edges: [{ shapeId: "gone", index: 0 }] } })).toEqual(lost);
      expect(ghost(scene, { surface: true, path: { kind: "wire", filePath: FILE, line: 9 } })).toEqual(lost);
      expect(ghost(scene, { surface: true, path: { kind: "edges", entities: [{ shapeId: "gone", index: 0 }] } })).toEqual(lost);
    });

    it("says what the build refuses, marked for the dialog to show", () => {
      located(rise(), 2);
      located(gutter(), 3);
      located(segs([[[0, 0], [0, 40]], [[0, 40], [30, 40]]], "xz"), 4);
      located(segs([[[0, 0], [10, 0]], [[10, 0], [20, 0]], [[10, 0], [10, 10]]]), 5);
      located(sketch("xy", () => {}), 6);
      const scene = render() as Scene;
      const said = (reason: string) => ({ ok: false, reason, surface: true });

      expect(ghost(scene, { surface: true, thin: [1] })).toEqual(said("sweep: .thin() does not apply to a surface."));
      expect(ghost(scene, { surface: true, regions: [] })).toEqual(said("sweep: .region() does not apply to a surface."));
      expect(ghost(scene, { surface: true, path: { kind: "wire", filePath: FILE, line: 4 } }))
        .toEqual(said("sweep: a surface cannot be swept around a sharp corner yet."));
      expect(ghost(scene, { surface: true, profile: { filePath: FILE, line: 5 } }))
        .toEqual(said("sweep: the profile branches at (10, 0, 0); a curve cannot fork."));
      expect(ghost(scene, { surface: true, profile: { filePath: FILE, line: 6 } })).toEqual(said("sweep: the profile has no curves to sweep."));
      expect(ghost(scene, { surface: true, profile: { kind: "edges", edges: [] } })).toEqual(said("sweep: the profile has no curves to sweep."));
    });

    it("says an open profile is open when a solid is asked for, and that edges have no face to sweep", () => {
      located(rise(), 2);
      located(gutter(), 3);
      located(sketch("xy", () => {
        circle([0, 0], 5);
      }), 4);
      const box = located(block(), 6);
      const scene = render() as Scene;

      expect(ghost(scene, {})).toEqual({ ok: false, surface: true, reason: "sweep: the profile is open, so it encloses nothing to fill." });
      // Thin walls take an open profile, and a closed one builds as it did.
      expect(ghost(scene, { thin: [1] }).ok).toBe(true);
      const closed = ghost(scene, { profile: { filePath: FILE, line: 4 } });
      expect(closed.ok && closed.solids).toHaveLength(1);
      expect(closed.ok && closed.solids[0].kind).toBeUndefined();

      const top = edgeAt(box, [0, 0, 5], [20, 0, 5]);
      expect(ghost(scene, { profile: { kind: "edges", edges: [top] } }))
        .toEqual({ ok: false, surface: true, reason: "sweep: the source has no face to sweep." });
    });

    it("still reads the profile and the path of the surface being edited, which hid them", () => {
      const path = located(rise(), 2);
      located(gutter(), 3);
      located(sweep(path).surface(), 4);
      const scene = render() as Scene;

      expectNear(ghostBox(ghost(scene, { surface: true, extendEnd: 10 })), { x: [-10, 10], y: [0, 10], z: [0, 60] });
    });

    it("carries the profile of a build and of a preview by one call", () => {
      const path = rise();
      const profile = gutter();
      render();

      const spine = CurveOperand.wire(path, "path");
      const ofSource = SweepSurface.of({ sources: [profile] }, spine);
      const ofEdges = SweepSurface.of({ sources: [], picked: profile.getEdges() }, spine);
      try {
        expect(boxOf(ofEdges.sheets)).toEqual(boxOf(ofSource.sheets));
        expect(boxOf(ofSource.startEdges).z).toEqual([0, 0]);
        expect(boxOf(ofSource.endEdges).z).toEqual([50, 50]);
      } finally {
        SweptSurface.dispose(ofSource);
        SweptSurface.dispose(ofEdges);
        spine.dispose();
      }
    });
  });

  describe("its edit dialog's sources", () => {
    const sourcesOf = (scene: Scene, feature: unknown, line: number) =>
      resolveFeatureSources(scene, { index: scene.getAllSceneObjects().indexOf(asObject(feature)), type: "sweep", line, column: 0 });

    it("reports a sketch and a curve by their statement, edges as entities, and every profile of several", () => {
      const path = located(rise(), 2);
      const profile = located(gutter(), 3);
      const ofSketch = located(sweep(path, profile).surface(), 4);
      const c = located(curve(located(gutter(), 5)), 6);
      const ofCurve = located(sweep(path, c as never).surface(), 7);
      const box = located(block(), 9) as unknown as { endEdges(): SceneObject };
      const ofEdges = located(sweep(path, box.endEdges() as never).surface(), 11);
      const ofSeveral = located(sweep(path, profile, c as never).surface(), 12);
      const scene = render() as Scene;
      expect([ofSketch, ofCurve, ofEdges, ofSeveral].map(errorOf)).toEqual([null, null, null, null]);

      const bySketch = { kind: "sketch", filePath: FILE, line: 3, column: 0 };
      const byCurve = { kind: "sketch", filePath: FILE, line: 6, column: 0 };
      const byPath = { kind: "sketch", filePath: FILE, line: 2, column: 0 };
      expect(sourcesOf(scene, ofSketch, 4)).toMatchObject({ ok: true, feature: "sweep", profile: bySketch, profiles: [bySketch], path: byPath });
      expect(sourcesOf(scene, ofCurve, 7)).toMatchObject({ ok: true, feature: "sweep", profile: byCurve, path: byPath });
      const edges = sourcesOf(scene, ofEdges, 11);
      expect(edges).toMatchObject({ ok: true, feature: "sweep", profile: { kind: "entities" } });
      if (edges.ok && edges.feature === "sweep" && edges.profile.kind === "entities") {
        expect(edges.profile.entities).toHaveLength(4);
        expect(edges.profile.entities.every(entity => entity.sub.type === "edge" && entity.shapeId === asObject(box).getShapes()[0].id)).toBe(true);
      }
      expect(sourcesOf(scene, ofSeveral, 12)).toMatchObject({ ok: true, feature: "sweep", profile: bySketch, profiles: [bySketch, byCurve] });
    });

    it("reports no list of profiles for a solid", () => {
      const path = located(rise(), 2);
      located(sketch("xy", () => {
        circle([0, 0], 5);
      }), 3);
      const solid = located(sweep(path).new(), 4);
      const scene = render() as Scene;

      const sources = sourcesOf(scene, solid, 4);
      expect(sources).toMatchObject({ ok: true, feature: "sweep", profile: { kind: "sketch", line: 3 } });
      expect(sources.ok && "profiles" in sources).toBe(false);
    });
  });

  describe("picks on it", () => {
    it("writes a face as a side face, and an edge by where it came from", () => {
      const path = located(quarter(), 2);
      located(step(), 3);
      const s = located(sweep(path).surface(), 4);
      const scene = render() as Scene;
      const sheet = sheetOf(s);
      const edges = sheet.getIndexedShapes("edge") as Edge[];
      const indexOf = (key: string, at = 0) => edges.indexOf(bucket<Edge>(s, key)[at]);
      const accessorOf = (sub: { type: "face" | "edge"; index: number }) =>
        explainSelection(scene, [{ shapeId: sheet.id, sub }]).picks[0].producer?.accessor;

      expect(sheet.getFaces().map((_, index) => accessorOf({ type: "face", index }))).toEqual(["sideFaces", "sideFaces"]);
      expect(accessorOf({ type: "edge", index: indexOf("start-edges") })).toBe("startEdges");
      expect(accessorOf({ type: "edge", index: indexOf("end-edges") })).toBe("endEdges");
      expect(bucket<Edge>(s, "side-edges").map((_, at) => accessorOf({ type: "edge", index: indexOf("side-edges", at) })))
        .toEqual(["sideEdges", "sideEdges", "sideEdges"]);
      expect(edges.map((_, index) => accessorOf({ type: "edge", index }))).not.toContain("boundaryEdges");
      expect(edges.map((_, index) => accessorOf({ type: "edge", index }))).not.toContain(undefined);
    });

    it("gives a tool that takes its edges a selector that resolves to the edge picked", () => {
      const path = located(quarter(), 2);
      located(step(), 3);
      const s = located(sweep(path).surface(), 4);
      const scene = render() as Scene;
      const sheet = sheetOf(s);
      const end = (sheet.getIndexedShapes("edge") as Edge[]).indexOf(bucket<Edge>(s, "end-edges")[1]);

      const picked = synthesizeApplyFeature(scene, [{ shapeId: sheet.id, sub: { type: "edge", index: end } }], "curve");
      expect(picked.ok).toBe(true);
      if (picked.ok) {
        expect(picked.args).toMatch(/\.endEdges\(/);
      }
    });
  });
});
