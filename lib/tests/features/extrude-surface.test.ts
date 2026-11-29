import { describe, it, expect } from "vitest";
import { setupOC, render, addToScene, expectDisplayConsumed } from "../setup.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import cut from "../../core/cut.js";
import plane from "../../core/plane.js";
import select from "../../core/select.js";
import repeat from "../../core/repeat.js";
import loft from "../../core/loft.js";
import helix from "../../core/helix.js";
import curve from "../../core/curve.js";
import { arc, circle, line, spline } from "../../core/2d/index.js";
import { coincident, tangent } from "../../core/constraints/index.js";
import { edge, face } from "../../filters/index.js";
import { getSceneManager } from "../../scene-manager.js";
import { DEFAULT_MESH_CONFIG } from "../../oc/mesh.js";
import { Explorer } from "../../oc/explorer.js";
import { ExtrudeOps } from "../../oc/extrude-ops.js";
import { FaceQuery } from "../../oc/face-query.js";
import { ShapeProps } from "../../oc/props.js";
import { ShapeOps } from "../../oc/shape-ops.js";
import { SurfaceClassifier } from "../../oc/surface-classifier.js";
import { SweptSurface } from "../../oc/swept-surface.js";
import { BuildError } from "../../common/build-error.js";
import { SceneObject } from "../../common/scene-object.js";
import { Edge } from "../../common/edge.js";
import { Face } from "../../common/face.js";
import { Shape } from "../../common/shape.js";
import { Sheet } from "../../common/sheet.js";
import { Solid } from "../../common/solid.js";
import { Extrude } from "../../features/extrude.js";
import { ExtrudeBase } from "../../features/extrude-base.js";
import { ExtrudeExtent } from "../../features/extrude-extent.js";
import { ExtrudeSurface } from "../../features/extrude-surface.js";
import { ExtrudeToFace } from "../../features/extrude-to-face.js";
import { ExtrudeTwoDistances } from "../../features/extrude-two-distances.js";
import { RepeatBase } from "../../features/repeat-base.js";
import { SurfaceMode } from "../../features/surface-mode.js";
import { Sketch } from "../../features/2d/sketch.js";
import { CurveOperand } from "../../helpers/curve-operand.js";
import { Vector3d } from "../../math/vector3d.js";
import type { PlaneLike } from "../../math/plane.js";
import { buildFeatureGhost, type ExtrudeGhostRequest, type FeatureGhostResult } from "../../rendering/feature-ghost.js";
import { SceneCompare } from "../../rendering/scene-compare.js";
import type { Scene } from "../../rendering/scene.js";
import { explainSelection, synthesizeApplyFeature } from "../../selection/explain.js";
import { resolveFeatureSources } from "../../selection/feature-sources.js";
import { TestCurves } from "../helpers/curves.js";
import { expectOptionsCarried } from "../helpers/option-contract.js";
import { testRect } from "../helpers/profiles.js";

const FILE = "/tmp/extrude-surface-test.fluid.js";

type Xy = [number, number];
/** Any chain of calls on a feature, as a `.fluid.js` file writes them: the typed result of `.surface()` leaves the refused ones out. */
type Chain = any;

const asObject = (value: unknown) => value as SceneObject;
const round = (value: number) => +value.toFixed(6) + 0;

/** The surfaces a feature holds. */
const sheetsOf = (feature: unknown) => asObject(feature).getShapes().filter((shape): shape is Sheet => shape instanceof Sheet);
/** The one surface a feature holds. */
function sheetOf(feature: unknown): Sheet {
  const sheets = sheetsOf(feature);
  expect(asObject(feature).getError()).toBeNull();
  expect(sheets).toHaveLength(1);
  return sheets[0];
}
const bucket = <T extends Shape>(feature: unknown, key: string) => (asObject(feature).getState(key) ?? []) as T[];
const area = (shape: Shape) => ShapeProps.measure(shape).surfaceAreaMm2!;
const kindsOf = (sheet: Sheet) => sheet.getFaces().map(f => SurfaceClassifier.classify(f).kind);

/** The box around shapes, as [min, max] per axis. */
function boxOf(shapes: Shape[]): { x: number[]; y: number[]; z: number[] } {
  const boxes = shapes.map(shape => ShapeOps.getExactBoundingBoxRaw(shape.getShape()));
  const span = (min: (b: typeof boxes[0]) => number, max: (b: typeof boxes[0]) => number) =>
    [round(Math.min(...boxes.map(min))), round(Math.max(...boxes.map(max)))];
  return { x: span(b => b.minX, b => b.maxX), y: span(b => b.minY, b => b.maxY), z: span(b => b.minZ, b => b.maxZ) };
}
const zOf = (shapes: Shape[]) => boxOf(shapes).z;

/** A feature's build error as the renderer records it: its message, then its hint. */
const errorOf = (feature: unknown) => asObject(feature).getError();
const refusal = (message: string, hint?: string) => (hint ? `${message}\nHint: ${hint}` : message);

/** A sketch of the lines given, drawn in that order. */
const segs = (lines: [Xy, Xy][], on: PlaneLike | SceneObject = "xy") => sketch(on as PlaneLike, () => {
  lines.forEach(([from, to]) => line(from, to));
}) as unknown as Sketch;

/** An open profile of three segments, 30 long: right 10, up 10, right 10. */
const step = (on: PlaneLike | SceneObject = "xy") => segs([[[0, 0], [10, 0]], [[10, 0], [10, 10]], [[10, 10], [20, 10]]], on);

/** A 40 x 20 x `height` block on the XY plane. */
function block(height = 10): ExtrudeBase {
  sketch("xy", () => {
    testRect(40, 20);
  });
  return extrude(height) as unknown as ExtrudeBase;
}

function located<T>(value: T, line: number): T {
  asObject(value).setSourceLocation({ filePath: FILE, line, column: 0 });
  return value;
}

/** The index of the edge of `owner`'s body `at` whose ends are `a` and `b`, with the body's id. */
function edgeAt(owner: unknown, a: number[], b: number[], at = 0): { shapeId: string; index: number } {
  const body = asObject(owner).getShapes()[at];
  const edges = Explorer.findEdgesWrapped(body);
  const xyz = (p: { x: number; y: number; z: number }) => [p.x, p.y, p.z];
  const same = (p: number[], q: number[]) => p.every((value, i) => Math.abs(value - q[i]) < 1e-6);
  const index = edges.findIndex(e => {
    const [p, q] = [xyz(e.getFirstPoint()), xyz(e.getLastPoint())];
    return (same(p, a) && same(q, b)) || (same(p, b) && same(q, a));
  });
  edges.forEach(e => e.dispose());
  expect(index).toBeGreaterThanOrEqual(0);
  return { shapeId: body.id, index };
}

const EXTRUDE_REQUEST: ExtrudeGhostRequest = {
  feature: "extrude",
  op: "new",
  distance: 20,
  distance2: null,
  symmetric: false,
  draft: null,
  endOffset: null,
  drill: true,
  thin: null,
  profile: { filePath: FILE, line: 2 },
};

const ghost = (scene: Scene, request: Partial<ExtrudeGhostRequest>): FeatureGhostResult =>
  buildFeatureGhost(scene, { ...EXTRUDE_REQUEST, ...request }, DEFAULT_MESH_CONFIG);

/** The box around a preview's meshes, as [min, max] per axis. */
function ghostBox(result: FeatureGhostResult): { x: number[]; y: number[]; z: number[] } {
  if (!result.ok) {
    throw new Error(`the preview was refused: ${(result as { reason: string }).reason}`);
  }
  const vertices = result.solids.flatMap(solid => solid.meshes.flatMap(mesh => mesh.vertices));
  const axis = (offset: number) => {
    const values = vertices.filter((_, i) => i % 3 === offset);
    return [round(Math.min(...values)), round(Math.max(...values))];
  };
  return { x: axis(0), y: axis(1), z: axis(2) };
}

describe("extrude(…).surface()", () => {
  setupOC();

  describe("the surface", () => {
    it("sweeps an open profile of three segments into one surface of three flat faces", () => {
      step();
      const e = extrude(20).surface();
      render();

      const sheet = sheetOf(e);
      expect(asObject(e).getShapes()).toEqual([sheet]);
      expect(kindsOf(sheet)).toEqual(["plane", "plane", "plane"]);
      expect(area(sheet)).toBeCloseTo(30 * 20, 6);
      expect(sheet.isClosed()).toBe(false);
      expect(zOf([sheet])).toEqual([0, 20]);
    });

    it("sweeps a closed rectangle into a tube: four faces, two closed rims, no caps", () => {
      sketch("xy", () => {
        testRect(40, 20);
      });
      const e = extrude(20).surface();
      render();

      const sheet = sheetOf(e);
      expect(sheet.getFaces()).toHaveLength(4);
      expect(area(sheet)).toBeCloseTo(120 * 20, 6);
      const rims = sheet.getBoundaryWires();
      expect(rims).toHaveLength(2);
      expect(rims.every(rim => rim.isClosed())).toBe(true);
      expect(rims.map(rim => zOf([rim])).sort()).toEqual([[0, 0], [20, 20]]);
      // No cap: every face stands on the plane, none lies in it.
      expect(sheet.getFaces().every(f => Math.abs(FaceQuery.meanNormal(f)!.z) < 1e-9)).toBe(true);
    });

    it("makes one surface per connected chain", () => {
      segs([[[0, 0], [10, 0]], [[10, 0], [10, 10]], [[30, 0], [40, 0]]]);
      const e = extrude(20).surface();
      render();

      expect(errorOf(e)).toBeNull();
      expect(sheetsOf(e).map(sheet => sheet.getFaces().length)).toEqual([2, 1]);
    });

    it("makes a tube and a ribbon of a rectangle with a line across it, and of a circle with a line that touches it", () => {
      sketch("xy", () => {
        testRect(40, 20);
        line([20, 0], [20, 20]);
      });
      const divided = extrude(20).surface();
      sketch(plane("xy", { offset: 100 }), () => {
        circle([0, 0], 20);
        line([10, 0], [30, 0]);
      });
      const touched = extrude(20).surface();
      render();

      expect(errorOf(divided)).toBeNull();
      expect(sheetsOf(divided).map(sheet => sheet.getFaces().length)).toEqual([4, 1]);
      // The tube has a rim at each end; the ribbon's rim is one loop around it.
      expect(sheetsOf(divided).map(sheet => sheet.getBoundaryWires().length)).toEqual([2, 1]);
      expect(errorOf(touched)).toBeNull();
      expect(sheetsOf(touched).map(kindsOf)).toEqual([["cylinder"], ["plane"]]);
    });

    it("sweeps a spline into one face the selection calls extruded", () => {
      sketch("xy", () => {
        spline([0, 0], [20, 30], [50, 10], [80, 40], [100, 0]);
      });
      const e = extrude(20).surface();
      render();

      expect(kindsOf(sheetOf(e))).toEqual(["extruded"]);
    });

    it("keeps one face per profile edge where the edges meet tangentially", () => {
      sketch("xy", () => {
        const run = line([0, 0], [10, 0]);
        const bend = arc([10, 0], [20, 10], [10, 10]);
        coincident(run.end(), bend.start());
        tangent(run, bend);
      });
      const e = extrude(20).surface();
      render();

      expect(kindsOf(sheetOf(e)).sort()).toEqual(["cylinder", "plane"]);
    });

    it("sweeps a circle into a cylinder whose seam is no edge: two rims, no side edge", () => {
      sketch("xy", () => {
        circle([0, 0], 20);
      });
      const e = extrude(20).surface();
      render();

      const sheet = sheetOf(e);
      expect(kindsOf(sheet)).toEqual(["cylinder"]);
      expect(sheet.getEdges()).toHaveLength(2);
      expect(sheet.getIndexedShapes("edge")).toHaveLength(3);
      expect(bucket(e, "start-edges")).toHaveLength(1);
      expect(bucket(e, "end-edges")).toHaveLength(1);
      expect(bucket(e, "side-edges")).toHaveLength(0);
      expect(bucket(e, "boundary-edges")).toHaveLength(2);
    });

    it("gives the same surface wherever .surface() stands in the chain", () => {
      step();
      const first = (extrude(20) as Chain).surface().symmetric().endOffset(2);
      step();
      const last = (extrude(20) as Chain).symmetric().endOffset(2).surface();
      render();

      expect(zOf(sheetsOf(first))).toEqual([-8, 8]);
      expect(boxOf(sheetsOf(first))).toEqual(boxOf(sheetsOf(last)));
      expect(area(sheetOf(first))).toBeCloseTo(area(sheetOf(last)), 9);
    });
  });

  describe("the profile", () => {
    it("takes the last sketch, a named sketch, and one statement of a sketch", () => {
      const named = step();
      segs([[[0, 50], [10, 50]]]);
      const last = extrude(20).surface();
      const byName = extrude(20, named).surface();
      const drawn = sketch("xy", () => {
        const one = line([0, 80], [10, 80]);
        line([10, 80], [10, 90]);
        return { one };
      }) as unknown as Sketch & { geometries: { one: SceneObject } };
      const statement = extrude(20, drawn.geometries.one as never).surface();
      render();

      expect(sheetOf(last).getFaces()).toHaveLength(1);
      expect(sheetOf(byName).getFaces()).toHaveLength(3);
      expect(sheetOf(statement).getFaces()).toHaveLength(1);
      expect(boxOf(sheetsOf(statement)).y).toEqual([80, 80]);
    });

    it("leaves a sketch's construction geometry out", () => {
      sketch("xy", () => {
        line([0, 0], [10, 0]);
        line([10, 0], [10, 10]).guide();
      });
      const e = extrude(20).surface();
      render();

      expect(sheetOf(e).getFaces()).toHaveLength(1);
    });

    it("takes a flat curve object, extruded along the normal of the plane it lies in, the one that points up", () => {
      const raised = curve(step(plane("xy", { offset: 30 })));
      const up = extrude(10, raised as never).surface();
      const upright = curve(step("xz"));
      const along = extrude(10, upright as never).surface();
      const flipped = curve(step("-xy"));
      const stillUp = extrude(10, flipped as never).surface();
      render();

      expect(sheetOf(up).getFaces()).toHaveLength(3);
      expect(zOf(sheetsOf(up))).toEqual([30, 40]);
      expect(boxOf(sheetsOf(along)).y).toEqual([0, 10]);
      expect(zOf(sheetsOf(stillUp))).toEqual([0, 10]);
    });

    it("takes the edges of a body through an accessor, and leaves the body as it was", () => {
      const box = block(10);
      const rim = extrude(5, box.endEdges() as never).surface();
      render();

      const sheet = sheetOf(rim);
      expect(sheet.getFaces()).toHaveLength(4);
      expect(zOf([sheet])).toEqual([10, 15]);
      const solids = asObject(box).getShapes();
      expect(solids).toHaveLength(1);
      expect(solids[0]).toBeInstanceOf(Solid);
      expect((solids[0] as Solid).getFaces()).toHaveLength(6);
    });

    it("takes an edge selection as its profile, whichever edges it holds", () => {
      const box = block(10);
      const rim = extrude(5, select(edge().onPlane("xy", 10))).surface();
      const corner = extrude(5, select(edge().onPlane("xy", 10).onPlane("xz", 0))).surface();
      render();

      expect(sheetOf(rim).getFaces()).toHaveLength(4);
      expect(zOf(sheetsOf(rim))).toEqual([10, 15]);
      // One straight edge of a body lies in many planes, as any straight line outside a sketch.
      expect(errorOf(corner)).toMatch(/^extrude: the profile is a straight line, which lies in many planes/);
      expect(asObject(box).getShapes().map(s => s.getType())).toEqual(["solid"]);
    });

    it("refuses a profile that lies in no plane, naming ruled", () => {
      const h = helix("z");
      const e = extrude(10, h as never).surface();
      render();

      expect(errorOf(e)).toBe(refusal(
        "extrude: the profile does not lie in a plane, so it has no extrude direction.",
        "Use ruled(edges).direction(d).length(n).",
      ));
      expect(asObject(e).getShapes()).toHaveLength(0);
    });

    it("refuses a straight line from outside a sketch in its own words, one edge or several along one line", () => {
      const one = extrude(10, curve(segs([[[0, 0], [10, 0]]])) as never).surface();
      const two = extrude(10, curve(segs([[[0, 30], [10, 30]], [[10, 30], [25, 30]]])) as never).surface();
      const apart = extrude(10, curve(segs([[[0, 60], [10, 60]], [[20, 60], [30, 60]]])) as never).surface();
      // The same line in a sketch has the sketch's plane.
      segs([[[0, 90], [10, 90]]]);
      const sketched = extrude(10).surface();
      render();

      const straight = refusal(
        "extrude: the profile is a straight line, which lies in many planes, so it has no extrude direction.",
        "Draw the line in a sketch, whose plane gives the direction, or use ruled(edges).direction(d).length(n).",
      );
      expect(errorOf(one)).toBe(straight);
      expect(errorOf(two)).toBe(straight);
      expect(errorOf(apart)).toBe(straight);
      expect(zOf(sheetsOf(sketched))).toEqual([0, 10]);
    });

    it("refuses a profile with no curve", () => {
      sketch("xy", () => {});
      const empty = extrude(10).surface();
      sketch("xy", () => {
        line([0, 0], [10, 0]).guide();
      });
      const guides = extrude(10).surface();
      render();

      const none = refusal(
        "extrude: the profile has no curves to extrude.",
        "Draw the profile in a sketch, or give a curve or a selection of edges.",
      );
      expect(errorOf(empty)).toBe(none);
      expect(errorOf(guides)).toBe(none);
    });

    it("refuses a face source and a body, pointing to their edges", () => {
      const box = block(10);
      const faces = extrude(5, box.endFaces() as never).surface();
      const selected = extrude(5, select(face().onPlane("xy", 10)) as never).surface();
      const body = extrude(5, box as never).surface();
      render();

      const faceRefusal = refusal(
        "extrude: .surface() extrudes curves; the profile is a face selection.",
        "Pick its edges, for example edge().boundaryOf(…).",
      );
      expect(errorOf(faces)).toBe(faceRefusal);
      expect(errorOf(selected)).toBe(faceRefusal);
      expect(errorOf(body)).toBe(refusal(
        "extrude: the profile is a solid; pick the edges to use.",
        "Select the edges, for example select(edge().from(…)), or draw the curve in a sketch.",
      ));
    });

    it("refuses a profile that forks, naming the point, whatever was drawn first", () => {
      segs([[[0, 0], [10, 0]], [[10, 0], [20, 0]], [[10, 0], [10, 10]]]);
      const tee = extrude(10).surface();
      segs([[[10, 30], [10, 40]], [[0, 30], [10, 30]], [[10, 30], [20, 30]]]);
      const teeAgain = extrude(10).surface();
      sketch("xy", () => {
        testRect(40, 20, { at: [0, 60] });
        line([0, 60], [-10, 50]);
      });
      const tail = extrude(10).surface();
      render();

      const hint = "Remove one of the curves that meet there, or use each branch on its own.";
      expect(errorOf(tee)).toBe(refusal("extrude: the profile branches at (10, 0, 0); a curve cannot fork.", hint));
      expect(errorOf(teeAgain)).toBe(refusal("extrude: the profile branches at (10, 30, 0); a curve cannot fork.", hint));
      expect(errorOf(tail)).toBe(refusal("extrude: the profile branches at (0, 60, 0); a curve cannot fork.", hint));
    });

    it("counts an edge its source reaches twice once", () => {
      const drawn = sketch("xy", () => {
        const base = line([0, 0], [10, 0]);
        return { base };
      }) as unknown as Sketch & { geometries: { base: SceneObject } };
      render();

      // The sketch and one of its statements hold the same edge.
      const wires = SurfaceMode.profileWires(drawn, "extrude");
      const both = CurveOperand.held([drawn, drawn.geometries.base], "extrude: the profile");
      try {
        expect(wires.map(wire => wire.getEdges().length)).toEqual([1]);
        expect(both).toHaveLength(1);
      } finally {
        wires.forEach(wire => wire.dispose());
      }
    });
  });

  describe("where it runs", () => {
    /** The same statement as a solid kept on its own and as a surface. */
    const forms: [string, () => Chain, [number, number]][] = [
      ["a distance", () => extrude(20), [0, 20]],
      ["a negative distance", () => extrude(-20), [-20, 0]],
      ["symmetric", () => extrude(20).symmetric(), [-10, 10]],
      ["two distances", () => extrude(10, 5), [-5, 10]],
      ["an end offset", () => extrude(20).endOffset(5), [0, 15]],
      ["an end offset that lengthens", () => extrude(20).endOffset(-5), [0, 25]],
      ["a negative distance with an end offset", () => extrude(-20).endOffset(5), [-15, 0]],
      ["symmetric with an end offset", () => extrude(20).symmetric().endOffset(2), [-8, 8]],
      ["two distances with an end offset", () => extrude(10, 5).endOffset(2), [-3, 8]],
    ];

    it.each(forms)("covers what the solid covers: %s", (_name, make, span) => {
      sketch("xy", () => {
        testRect(40, 20);
      });
      const solid = make().new();
      sketch("xy", () => {
        testRect(40, 20);
      });
      const surface = make().surface();
      render();

      expect(errorOf(solid)).toBeNull();
      expect(zOf(sheetsOf(surface))).toEqual(span);
      expect(boxOf(sheetsOf(surface))).toEqual(boxOf(asObject(solid).getShapes()));
    });

    it.each(forms)("starts and ends where the solid's start and end faces are: %s", (_name, make) => {
      sketch("xy", () => {
        testRect(40, 20);
      });
      const solid = make().new();
      sketch("xy", () => {
        testRect(40, 20);
      });
      const surface = make().surface();
      render();

      expect(zOf(bucket<Edge>(surface, "start-edges"))).toEqual(zOf(bucket<Face>(solid, "start-faces")));
      expect(zOf(bucket<Edge>(surface, "end-edges"))).toEqual(zOf(bucket<Face>(solid, "end-faces")));
    });

    it("covers from the plane to the further reach when both distances go the same way, as the two solids fused do", () => {
      for (const [d1, d2, span] of [[10, -4, [0, 10]], [4, -10, [0, 10]], [-10, 4, [-10, 0]]] as [number, number, number[]][]) {
        sketch("xy", () => {
          testRect(40, 20);
        });
        const solid = extrude(d1, d2).new();
        sketch("xy", () => {
          testRect(40, 20);
        });
        const surface = extrude(d1, d2).surface();
        render();

        expect(zOf(sheetsOf(surface))).toEqual(span);
        expect(boxOf(sheetsOf(surface))).toEqual(boxOf(asObject(solid).getShapes()));
        getSceneManager().startScene();
      }
    });

    const planes: [string, () => PlaneLike | SceneObject][] = [
      ["the flipped xy plane", () => "-xy"],
      ["an offset plane", () => plane("xy", { offset: 30 }) as unknown as SceneObject],
      ["the xz plane", () => "xz"],
      ["a tilted plane", () => plane("xy", { offset: 5, rotateX: 30 }) as unknown as SceneObject],
    ];

    it.each(planes)("goes the way the solid of the same sketch goes, on %s", (_name, on) => {
      for (const make of [() => extrude(20) as Chain, () => extrude(10, 5) as Chain, () => (extrude(20) as Chain).symmetric()]) {
        sketch(on() as PlaneLike, () => {
          testRect(40, 20);
        });
        const solid = make().new();
        sketch(on() as PlaneLike, () => {
          testRect(40, 20);
        });
        const surface = make().surface();
        render();

        expect(errorOf(surface)).toBeNull();
        expect(boxOf(sheetsOf(surface))).toEqual(boxOf(asObject(solid).getShapes()));
        expect(boxOf(bucket<Edge>(surface, "end-edges"))).toEqual(boxOf(bucket<Face>(solid, "end-faces")));
        getSceneManager().startScene();
      }
    });

    it("refuses a distance of zero, and an end offset that leaves nothing, as the solid does", () => {
      step();
      const zero = extrude(0).surface();
      step();
      const eaten = (extrude(20) as Chain).endOffset(20).surface();
      step();
      const half = (extrude(20) as Chain).symmetric().endOffset(10).surface();
      step();
      const solid = (extrude(20) as Chain).thin(1).endOffset(20);
      render();

      expect(errorOf(zero)).toBe("Cannot extrude by a zero distance");
      expect(errorOf(eaten)).toBe("Cannot extrude by a zero distance: the end offset leaves nothing to extrude");
      expect(errorOf(half)).toBe(errorOf(eaten));
      expect(errorOf(solid)).toBe(errorOf(eaten));
    });

    it("faces the same way whatever the sign of the distance", () => {
      segs([[[0, 0], [10, 0]]]);
      const up = extrude(20).surface();
      segs([[[0, 0], [10, 0]]]);
      const down = extrude(-20).surface();
      segs([[[0, 0], [10, 0]]]);
      const both = extrude(20).symmetric().surface();
      render();

      const normal = (e: unknown) => {
        const n = FaceQuery.meanNormal(sheetOf(e).getFaces()[0])!;
        return [round(n.x), round(n.y), round(n.z)];
      };
      expect(normal(down)).toEqual(normal(up));
      expect(normal(both)).toEqual(normal(up));
    });
  });

  describe("ExtrudeExtent", () => {
    it("names the sweeps of each form, and where the result starts and ends", () => {
      expect(ExtrudeExtent.oneWay(20).legs).toEqual([20]);
      expect(ExtrudeExtent.oneWay(20).ends()).toEqual({ start: 0, end: 20 });
      expect(ExtrudeExtent.oneWay(20).reversed().ends()).toEqual({ start: 0, end: -20 });
      expect(ExtrudeExtent.symmetric(20).legs).toEqual([10, -10]);
      expect(ExtrudeExtent.symmetric(20).ends()).toEqual({ start: 10, end: -10 });
      expect(ExtrudeExtent.symmetric(20).reversed().legs).toEqual([-10, 10]);
      expect(ExtrudeExtent.twoWay(10, 5).ends()).toEqual({ start: 10, end: -5 });
      expect(ExtrudeExtent.twoWay(10, 5, 2).ends()).toEqual({ start: 8, end: -3 });
      expect(ExtrudeExtent.oneWay(-20, 5).ends()).toEqual({ start: 0, end: -15 });
      // Two sweeps to one side cover from the plane to the further reach.
      expect(ExtrudeExtent.twoWay(10, -4).ends()).toEqual({ start: 10, end: 0 });
      expect(ExtrudeExtent.twoWay(-10, 4).ends()).toEqual({ start: -10, end: 0 });
    });

    it("gives a preview the stretch it covers, or none", () => {
      expect(ExtrudeExtent.oneWay(20).span()).toEqual({ from: 0, to: 20 });
      expect(ExtrudeExtent.oneWay(20).reversed().span()).toEqual({ from: 0, to: -20 });
      expect(ExtrudeExtent.symmetric(20).reversed().span()).toEqual({ from: -10, to: 10 });
      expect(ExtrudeExtent.twoWay(10, 5, 2).span()).toEqual({ from: -3, to: 8 });
      expect(ExtrudeExtent.twoWay(10, -4).span()).toEqual({ from: 0, to: 10 });
      expect(ExtrudeExtent.oneWay(0).span()).toBeNull();
      expect(ExtrudeExtent.twoWay(10, 0).span()).toBeNull();
      expect(ExtrudeExtent.oneWay(20, 20).span()).toBeNull();
    });

    it("refuses a sweep of no length, with the end offset when it is the cause", () => {
      expect(() => ExtrudeExtent.oneWay(0).ends()).toThrow("Cannot extrude by a zero distance");
      expect(() => ExtrudeExtent.twoWay(10, 5, 5).ends()).toThrow("the end offset leaves nothing to extrude");
      expect(ExtrudeExtent.sweepReach(-20, 5)).toBe(-15);
    });
  });

  describe("ExtrudeOps.prismOfWire", () => {
    const up = new Vector3d(0, 0, 1);

    it("answers one surface with its edges by where they came from, as the surface's own", () => {
      const wire = TestCurves.threeEdges();
      const parts = ExtrudeOps.prismOfWire(wire, up, 0, 20);
      try {
        expect(parts.sheets).toHaveLength(1);
        const own = parts.sheets[0].getEdges();
        expect(parts.sheets[0].getFaces()).toHaveLength(3);
        expect([parts.startEdges.length, parts.endEdges.length, parts.sideEdges.length]).toEqual([3, 3, 4]);
        for (const listed of [...parts.startEdges, ...parts.endEdges, ...parts.sideEdges]) {
          expect(own).toContain(listed);
        }
        expect(zOf(parts.startEdges)).toEqual([0, 0]);
        expect(zOf(parts.endEdges)).toEqual([20, 20]);
        expect(zOf(parts.sideEdges)).toEqual([0, 20]);
        // The surface holds a copy of the wire, not its edges.
        const given = wire.getEdges();
        expect(own.some(e => given.some(g => g.getShape().IsSame(e.getShape())))).toBe(false);
      } finally {
        SweptSurface.dispose(parts);
        wire.dispose();
      }
    });

    it("starts where it is told to, and names start and end by the profile's first and last position", () => {
      const wire = TestCurves.threeEdges();
      const raised = ExtrudeOps.prismOfWire(wire, up, 5, 10);
      const lowered = ExtrudeOps.prismOfWire(wire, up, 5, -10);
      try {
        expect(zOf(raised.sheets)).toEqual([5, 15]);
        expect(zOf(raised.startEdges)).toEqual([5, 5]);
        expect(zOf(raised.endEdges)).toEqual([15, 15]);
        expect(zOf(lowered.sheets)).toEqual([-5, 5]);
        expect(zOf(lowered.startEdges)).toEqual([5, 5]);
        expect(zOf(lowered.endEdges)).toEqual([-5, -5]);
        expect(lowered.sideEdges).toHaveLength(4);
      } finally {
        SweptSurface.dispose(raised);
        SweptSurface.dispose(lowered);
        wire.dispose();
      }
    });
  });

  describe("its buckets", () => {
    it("answers every face, the edges at the plane and at the distance, the edges the vertices trace, and the rim", () => {
      step();
      const e = extrude(20).surface();
      const picks = {
        sideFaces: asObject(e.sideFaces()),
        faces: asObject(e.faces()),
        startEdges: asObject(e.startEdges()),
        endEdges: asObject(e.endEdges()),
        sideEdges: asObject(e.sideEdges()),
        boundaryEdges: asObject(e.boundaryEdges()),
        secondFace: asObject(e.faces(1)),
        firstRim: asObject(e.boundaryEdges(0)),
        straightRim: asObject(e.boundaryEdges(edge().line())),
      };
      Object.values(picks).forEach(addToScene);
      render();

      const sheet = sheetOf(e);
      expect(picks.sideFaces.getShapes()).toEqual(sheet.getFaces());
      expect(picks.faces.getShapes()).toEqual(sheet.getFaces());
      expect(picks.startEdges.getShapes()).toHaveLength(3);
      expect(zOf(picks.startEdges.getShapes())).toEqual([0, 0]);
      expect(picks.endEdges.getShapes()).toHaveLength(3);
      expect(zOf(picks.endEdges.getShapes())).toEqual([20, 20]);
      // One per vertex of the profile: two seams and the two free sides.
      expect(picks.sideEdges.getShapes()).toHaveLength(4);
      expect(picks.sideEdges.getShapes().every(s => round(zOf([s])[1] - zOf([s])[0]) === 20)).toBe(true);
      expect(picks.boundaryEdges.getShapes()).toEqual(sheet.getBoundaryEdges());
      expect(picks.boundaryEdges.getShapes()).toHaveLength(8);
      expect(picks.secondFace.getShapes()).toEqual([sheet.getFaces()[1]]);
      expect(picks.firstRim.getShapes()).toEqual([sheet.getBoundaryEdges()[0]]);
      expect(picks.straightRim.getShapes()).toHaveLength(8);
      // Every edge of the surface is in a bucket, and each bucket holds the surface's own edges.
      const listed = [...bucket<Edge>(e, "start-edges"), ...bucket<Edge>(e, "end-edges"), ...bucket<Edge>(e, "side-edges")];
      expect(new Set(listed).size).toBe(10);
      expect(sheet.getEdges().every(own => listed.includes(own))).toBe(true);
    });

    it("lists the faces and the start and end edges in the profile's order, and the side edges in the order of its vertices", () => {
      step();
      const e = extrude(20).surface();
      render();

      const along = (key: string) => bucket<Edge>(e, key).map(member => [boxOf([member]).x, boxOf([member]).y]);
      const profile = [[[0, 10], [0, 0]], [[10, 10], [0, 10]], [[10, 20], [10, 10]]];
      expect(along("start-edges")).toEqual(profile);
      expect(along("end-edges")).toEqual(profile);
      // Face i is the one curve i of the profile swept.
      expect(along("side-faces")).toEqual(profile);
      expect(along("side-edges")).toEqual([[[0, 0], [0, 0]], [[10, 10], [0, 0]], [[10, 10], [10, 10]], [[20, 20], [10, 10]]]);
    });

    it("counts the side edges of a closed profile by its vertices, none of them on the rim", () => {
      sketch("xy", () => {
        testRect(40, 20);
      });
      const e = extrude(20).surface();
      render();

      expect(bucket(e, "start-edges")).toHaveLength(4);
      expect(bucket(e, "end-edges")).toHaveLength(4);
      expect(bucket(e, "side-edges")).toHaveLength(4);
      expect(bucket(e, "boundary-edges")).toHaveLength(8);
      expect(bucket<Edge>(e, "side-edges").some(side => bucket<Edge>(e, "boundary-edges").includes(side))).toBe(false);
    });

    it("records the surface's faces and edges as the feature's additions", () => {
      step();
      const e = asObject(extrude(20).surface());
      render();

      expect(e.getAddedFaces()).toHaveLength(3);
      expect(e.getAddedEdges()).toHaveLength(10);
    });

    it("answers no faces() and no boundaryEdges() for a solid, and offers a solid neither", () => {
      sketch("xy", () => {
        testRect(40, 20);
      });
      const solid = extrude(20) as unknown as ExtrudeBase;
      const faces = solid.faces();
      const rim = solid.boundaryEdges();
      addToScene(faces);
      addToScene(rim);
      step();
      const surface = asObject(extrude(20).surface());
      render();

      expect(faces.getShapes()).toHaveLength(0);
      expect(rim.getShapes()).toHaveLength(0);
      expect(solid.bucketDefs("face").map(def => def.accessor)).not.toContain("faces");
      expect(solid.bucketDefs("edge").map(def => def.accessor)).not.toContain("boundaryEdges");
      expect(surface.bucketDefs("face").map(def => def.accessor)).toContain("faces");
      expect(surface.bucketDefs("edge").map(def => def.accessor)).toContain("boundaryEdges");
    });
  });

  describe("what a surface cannot carry", () => {
    const shaping: [string, (e: Chain) => Chain][] = [
      ["thin", e => e.thin(1)],
      ["draft", e => e.draft(5)],
      ["drill", e => e.drill(false)],
      ["region", e => e.region("a")],
    ];
    const placing: [string, (e: Chain) => Chain][] = [
      ["add", e => e.add()],
      ["remove", e => e.remove()],
      ["scope", e => e.scope(e)],
    ];

    it.each(shaping)("refuses .%s(), before or after .surface()", (name, set) => {
      step();
      const before = set(extrude(20)).surface();
      step();
      const after = set(extrude(20).surface());
      step();
      const twoDistances = set(extrude(10, 5)).surface();
      render();

      const text = refusal(
        `extrude: .${name}() does not apply to a surface.`,
        `Take .${name}() out, or take .surface() out to make a solid.`,
      );
      expect(errorOf(before)).toBe(text);
      expect(errorOf(after)).toBe(text);
      expect(errorOf(twoDistances)).toBe(text);
      expect(asObject(before).getShapes()).toHaveLength(0);
    });

    it.each(placing)("refuses .%s(), before or after .surface()", (name, set) => {
      step();
      const before = set(extrude(20)).surface();
      step();
      const after = set(extrude(20).surface());
      render();

      const text = `extrude: a surface is always a separate body; remove .${name}().`;
      expect(errorOf(before)).toBe(text);
      expect(errorOf(after)).toBe(text);
    });

    it("leaves the refused calls out of what .surface() answers, for an editor's completion", () => {
      step();
      const e = extrude(20).surface();
      // @ts-expect-error a swept surface has no thin()
      expect(typeof e.thin).toBe("function");
      // @ts-expect-error nor a scope()
      expect(typeof e.scope).toBe("function");
      // @ts-expect-error nor the faces of a solid's ends
      expect(typeof e.endFaces).toBe("function");
      expect(typeof e.boundaryEdges).toBe("function");
    });

    it("takes .new(), which says what a surface is anyway", () => {
      step();
      const e = (extrude(20) as Chain).new().surface();
      render();

      expect(sheetOf(e).getFaces()).toHaveLength(3);
    });

    it("refuses a cut in a cut's words, whatever else is chained", () => {
      step();
      const plain = (cut(10) as Chain).surface();
      step();
      const thin = (cut(10) as Chain).thin(1).surface();
      step();
      const twoDistances = (cut(10, 5) as Chain).surface();
      step();
      const toFace = (cut("first-face") as Chain).surface();
      render();

      const text = refusal(
        "cut: a cut takes material away, so it cannot make a surface.",
        "Use extrude(…).surface() for a surface.",
      );
      for (const refused of [plain, thin, twoDistances, toFace]) {
        expect(errorOf(refused)).toBe(text);
      }
    });

    it("refuses an extrude up to a face", () => {
      block(10);
      step(plane("xy", { offset: -30 }));
      const first = (extrude("first-face") as Chain).surface();
      step(plane("xy", { offset: -30 }));
      const picked = (extrude(select(face().onPlane("xy", 0))) as Chain).surface();
      render();

      const text = refusal(
        "extrude: extruding a surface up to a face is not supported.",
        "Give a distance instead: extrude(d).surface().",
      );
      expect(errorOf(first)).toBe(text);
      expect(errorOf(picked)).toBe(text);
    });

    it("is refused by a feature that has no surface mode", () => {
      const lower = sketch("xy", () => {
        circle([0, 0], 5);
      });
      const upper = sketch(plane("xy", { offset: 30 }), () => {
        circle([0, 0], 8);
      });
      const lofted = (loft(lower as never, upper as never) as Chain).surface();
      render();

      expect(errorOf(lofted)).toBe("loft: .surface() is not supported.");
    });
  });

  describe("a solid", () => {
    it("refuses an open profile, with what to do about it", () => {
      step();
      const e = extrude(20);
      step();
      const twoDistances = extrude(10, 5);
      step();
      const symmetric = extrude(20).symmetric();
      block(10);
      step(plane("xy", { offset: -30 }));
      const toFace = extrude("first-face");
      render();

      const text = refusal(
        "extrude: the profile is open, so it encloses nothing to fill.",
        "Close the profile, use .thin(t) for a wall, or .surface() for a surface.",
      );
      for (const refused of [e, twoDistances, symmetric, toFace]) {
        expect(errorOf(refused)).toBe(text);
        expect(asObject(refused).getShapes()).toHaveLength(0);
      }
    });

    it("refuses an open profile of a cut in the cut's own words", () => {
      block(10);
      step(plane("xy", { offset: 10 }));
      const c = cut(5);
      step(plane("xy", { offset: 10 }));
      const through = cut();
      step(plane("xy", { offset: 10 }));
      const removing = extrude(5).remove();
      render();

      const text = refusal(
        "cut: the profile is open, so it encloses nothing to cut with.",
        "Close the profile, or use .thin(t) to cut a slot along it.",
      );
      expect(errorOf(c)).toBe(text);
      expect(errorOf(through)).toBe(text);
      expect(errorOf(removing)).toBe(text);
    });

    it("still builds a closed region with a stray open line beside it, a thin wall on an open profile, and nothing of an empty sketch", () => {
      sketch("xy", () => {
        testRect(40, 20);
        line([60, 0], [80, 0]);
      });
      const withStray = extrude(20).new();
      step(plane("xy", { offset: 100 }));
      const wall = extrude(20).thin(1).new();
      sketch("xy", () => {});
      const nothing = extrude(20);
      render();

      expect(errorOf(withStray)).toBeNull();
      expect(asObject(withStray).getShapes().map(s => s.getType())).toEqual(["solid"]);
      expect(errorOf(wall)).toBeNull();
      expect(asObject(wall).getShapes().map(s => s.getType())).toEqual(["solid"]);
      expect(errorOf(nothing)).toBeNull();
      expect(asObject(nothing).getShapes()).toHaveLength(0);
    });

    it("refuses a source of curves, which has no face to sweep", () => {
      const box = block(10);
      const fromEdges = extrude(5, box.endEdges() as never);
      const cutting = cut(5, box.endEdges() as never);
      render();

      expect(errorOf(fromEdges)).toBe(refusal(
        "extrude: the source has no face to extrude.",
        "Give a sketch or planar faces, or add .surface() to extrude its curves as a surface.",
      ));
      expect(errorOf(cutting)).toBe(refusal("cut: the source has no face to cut with.", "Give a sketch or planar faces."));
    });
  });

  describe("in the scene", () => {
    it("stands on its own: a solid in its way is neither fused with nor cut", () => {
      const box = block(10);
      sketch("xy", () => {
        testRect(20, 10, { at: [10, 5] });
      });
      const e = extrude(30).symmetric().surface();
      render();

      const solids = asObject(box).getShapes();
      expect(solids).toHaveLength(1);
      expect((solids[0] as Solid).getFaces()).toHaveLength(6);
      expect(ShapeProps.getProperties(solids[0].getShape()).volumeMm3).toBeCloseTo(40 * 20 * 10, 6);
      const sheet = sheetOf(e);
      expect(sheet.getFaces()).toHaveLength(4);
      expect(area(sheet)).toBeCloseTo(60 * 30, 6);
    });

    it("hides its sketch and leaves it readable: a second feature takes the same sketch", () => {
      const s = step();
      const first = extrude(20, s).surface();
      const second = extrude(-5, s).surface();
      const scene = render();

      expectDisplayConsumed(scene, s);
      expect(sheetOf(first).getFaces()).toHaveLength(3);
      expect(zOf(sheetsOf(second))).toEqual([-5, 0]);
    });

    it("hides a curve object and leaves it readable", () => {
      const c = asObject(curve(step(plane("xy", { offset: 30 }))));
      const e = extrude(10, c as never).surface();
      const scene = render();

      expect(errorOf(e)).toBeNull();
      expectDisplayConsumed(scene, c);
    });

    it("is repeated as a surface, with its buckets", () => {
      step();
      const e = extrude(20).surface();
      const r = repeat("linear", "y", { count: 2, offset: 50 }, e) as unknown as RepeatBase;
      const copiedRim = asObject((r.instance(1) as Chain).boundaryEdges());
      const copiedEnd = asObject(r.instance(1).endEdges(0));
      addToScene(copiedRim);
      addToScene(copiedEnd);
      render();

      const [copy] = r.getInstanceRoots(1);
      expect(copy).toBeInstanceOf(Extrude);
      expect((copy as Extrude).isSurface()).toBe(true);
      const sheet = sheetOf(copy);
      expect(boxOf([sheet])).toEqual({ x: [0, 20], y: [50, 60], z: [0, 20] });
      expect(bucket(copy, "side-faces")).toEqual(sheet.getFaces());
      expect(bucket(copy, "faces")).toEqual(sheet.getFaces());
      expect([bucket(copy, "start-edges").length, bucket(copy, "end-edges").length, bucket(copy, "side-edges").length]).toEqual([3, 3, 4]);
      expect(bucket(copy, "boundary-edges")).toEqual(sheet.getBoundaryEdges());
      expect(copiedRim.getShapes()).toEqual(sheet.getBoundaryEdges());
      expect(copiedEnd.getShapes()).toEqual([bucket<Edge>(copy, "end-edges")[0]]);
    });
  });

  describe("what carries the flag", () => {
    it("is carried by createCopy, compareTo and serialize, for a distance, two distances and up to a face", () => {
      const s = step();
      expectOptionsCarried(() => new Extrude(20, s), { surface: e => e.surface() });
      expectOptionsCarried(() => new ExtrudeTwoDistances(10, 5, s), { surface: e => e.surface() });
      expectOptionsCarried(() => new ExtrudeToFace("first-face", s), { surface: e => e.surface() });

      expect(new Extrude(20, s).surface().serialize()).toMatchObject({ surface: true });
      expect(new Extrude(20, s).serialize().surface).toBeUndefined();
      expect(new ExtrudeTwoDistances(10, 5, s).surface().serialize()).toMatchObject({ surface: true });
      expect(new Extrude(20, s).surface().isSurface()).toBe(true);
      expect(new Extrude(20, s).isSurface()).toBe(false);
    });

    it("compares the calls a surface refuses by, since they can leave the state as it was", () => {
      const s = step();
      const make = () => new Extrude(20, s).surface();

      expect(make().compareTo(make())).toBe(true);
      expect(make().add().compareTo(make())).toBe(false);
      expect(make().drill().compareTo(make())).toBe(false);
      expect(make().add().compareTo(make().add())).toBe(true);
      expect(make().asCut().compareTo(make().remove())).toBe(false);
      // A copy refuses what its original refuses.
      const copy = make().add().createCopy(new Map()) as Extrude;
      expect([...copy.solidCalls()]).toEqual(["add"]);
      expect((make().asCut().createCopy(new Map()) as Extrude).isCutStatement()).toBe(true);
    });

    it("rebuilds when .surface() is added to a statement, and when it is taken out", () => {
      const build = (surface: boolean) => {
        sketch("xy", () => {
          testRect(40, 20);
        });
        const e = extrude(20) as Chain;
        return surface ? e.surface() : e;
      };
      build(false);
      render();
      const solidScene = getSceneManager().currentScene;

      const surfaceScene = getSceneManager().startScene();
      const asSurface = build(true);
      SceneCompare.compare(solidScene, surfaceScene);
      render();
      expect(asObject(asSurface).getShapes().map(s => s.getType())).toEqual(["surface"]);

      const again = getSceneManager().startScene();
      const asSolid = build(false);
      SceneCompare.compare(surfaceScene, again);
      render();
      expect(asObject(asSolid).getShapes().map(s => s.getType())).toEqual(["solid"]);
    });
  });

  describe("the preview", () => {
    it("draws the surfaces the build makes, as bodies of kind surface", () => {
      located(step(), 2);
      const e = located(extrude(20).symmetric().surface(), 3);
      const scene = render() as Scene;

      const preview = ghost(scene, { surface: true, symmetric: true });
      expect(preview).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
      expect(preview.ok && preview.solids).toHaveLength(1);
      expect(ghostBox(preview)).toEqual(boxOf(sheetsOf(e)));

      const forms: Partial<ExtrudeGhostRequest>[] = [
        { distance: 20 },
        { distance: -20 },
        { distance: 10, distance2: 5 },
        { distance: 20, endOffset: 5 },
        { distance: 20, symmetric: true, endOffset: 2 },
      ];
      const spans = forms.map(form => ghostBox(ghost(scene, { surface: true, ...form })).z);
      expect(spans).toEqual([[0, 20], [-20, 0], [-5, 10], [0, 15], [-8, 8]]);
    });

    it("draws one body per chain, and reads a curve by its statement and picked edges", () => {
      located(segs([[[0, 0], [10, 0]], [[30, 0], [40, 0]]]), 2);
      const c = located(curve(step(plane("xy", { offset: 30 }))), 4);
      const box = located(block(10), 6);
      const scene = render() as Scene;
      expect(errorOf(c)).toBeNull();

      const chains = ghost(scene, { surface: true });
      expect(chains.ok && chains.solids.map(solid => solid.kind)).toEqual(["surface", "surface"]);

      const ofCurve = ghost(scene, { surface: true, distance: 10, profile: { filePath: FILE, line: 4 } });
      expect(ghostBox(ofCurve).z).toEqual([30, 40]);

      const front = edgeAt(box, [0, 0, 10], [40, 0, 10]);
      const left = edgeAt(box, [0, 0, 10], [0, 20, 10]);
      const ofEdges = ghost(scene, { surface: true, distance: 5, profile: { kind: "edges", edges: [front, left] } });
      expect(ofEdges).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
      expect(ghostBox(ofEdges)).toEqual({ x: [0, 40], y: [0, 20], z: [10, 15] });
    });

    it("does not read the operation, and shows nothing for values that describe no extent yet", () => {
      located(step(), 2);
      const scene = render() as Scene;

      for (const op of ["add", "remove", "new"] as const) {
        expect(ghostBox(ghost(scene, { surface: true, op })).z).toEqual([0, 20]);
      }
      expect(ghost(scene, { surface: true, distance: 0 })).toEqual({ ok: true, solids: [] });
      expect(ghost(scene, { surface: true, distance: null })).toEqual({ ok: true, solids: [] });
      expect(ghost(scene, { surface: true, distance: 20, endOffset: 20 })).toEqual({ ok: true, solids: [] });
      expect(ghost(scene, { surface: true, profile: { filePath: FILE, line: 9 } }))
        .toEqual({ ok: false, reason: "Those picks are not in the rendered scene." });
      expect(ghost(scene, { surface: true, profile: { kind: "edges", edges: [{ shapeId: "gone", index: 0 }] } }))
        .toEqual({ ok: false, reason: "Those picks are not in the rendered scene." });
    });

    it("says what the build refuses, marked for the dialog to show", () => {
      located(step(), 2);
      located(segs([[[0, 30], [10, 30]], [[10, 30], [20, 30]], [[10, 30], [10, 40]]]), 3);
      located(helix("z"), 4);
      located(sketch("xy", () => {}), 5);
      const box = located(block(10), 7);
      located(curve(segs([[[0, 60], [10, 60]]])), 9);
      const scene = render() as Scene;
      const said = (reason: string) => ({ ok: false, reason, surface: true });

      expect(ghost(scene, { surface: true, thin: [1] })).toEqual(said("extrude: .thin() does not apply to a surface."));
      expect(ghost(scene, { surface: true, draft: 5 })).toEqual(said("extrude: .draft() does not apply to a surface."));
      expect(ghost(scene, { surface: true, regions: [] })).toEqual(said("extrude: .region() does not apply to a surface."));
      expect(ghost(scene, { surface: true, toFace: { kind: "first-face" } }))
        .toEqual(said("extrude: extruding a surface up to a face is not supported."));
      expect(ghost(scene, { surface: true, profile: { kind: "face", shapeId: asObject(box).getShapes()[0].id, index: 0 } }))
        .toEqual(said("extrude: .surface() extrudes curves; the profile is a face selection."));
      expect(ghost(scene, { surface: true, profile: { filePath: FILE, line: 3 } }))
        .toEqual(said("extrude: the profile branches at (10, 30, 0); a curve cannot fork."));
      expect(ghost(scene, { surface: true, profile: { filePath: FILE, line: 4 } }))
        .toEqual(said("extrude: the profile does not lie in a plane, so it has no extrude direction."));
      expect(ghost(scene, { surface: true, profile: { filePath: FILE, line: 5 } }))
        .toEqual(said("extrude: the profile has no curves to extrude."));
      expect(ghost(scene, { surface: true, profile: { filePath: FILE, line: 9 } }))
        .toEqual(said("extrude: the profile is a straight line, which lies in many planes, so it has no extrude direction."));
      expect(ghost(scene, { surface: true, profile: { kind: "edges", edges: [] } }))
        .toEqual(said("extrude: the profile has no curves to extrude."));
    });

    it("says an open profile is open when a solid is asked for, and that edges have no face to sweep", () => {
      located(step(), 2);
      located(sketch("xy", () => {
        testRect(40, 20);
      }), 3);
      const box = located(block(10), 5);
      const scene = render() as Scene;

      expect(ghost(scene, {})).toEqual({ ok: false, surface: true, reason: "extrude: the profile is open, so it encloses nothing to fill." });
      expect(ghost(scene, { op: "remove" })).toEqual({ ok: false, surface: true, reason: "cut: the profile is open, so it encloses nothing to cut with." });
      // Thin walls take an open profile, and a closed one builds as it did.
      expect(ghost(scene, { thin: [1] }).ok).toBe(true);
      const closed = ghost(scene, { profile: { filePath: FILE, line: 3 } });
      expect(closed.ok && closed.solids).toHaveLength(1);
      expect(closed.ok && closed.solids[0].kind).toBeUndefined();

      const front = edgeAt(box, [0, 0, 10], [40, 0, 10]);
      expect(ghost(scene, { profile: { kind: "edges", edges: [front] } }))
        .toEqual({ ok: false, surface: true, reason: "extrude: the source has no face to extrude." });
    });

    it("still reads the profile of the surface being edited, which hid it", () => {
      located(step(), 2);
      located(extrude(20).surface(), 3);
      const scene = render() as Scene;

      expect(ghostBox(ghost(scene, { surface: true, distance: 30 })).z).toEqual([0, 30]);
    });
  });

  describe("its edit dialog's sources", () => {
    const sourcesOf = (scene: Scene, feature: unknown, line: number) =>
      resolveFeatureSources(scene, { index: scene.getAllSceneObjects().indexOf(asObject(feature)), type: "extrude", line, column: 0 });

    it("reports a sketch and a curve by their statement, and edges as entities", () => {
      located(step(), 2);
      const ofSketch = located(extrude(20).surface(), 3);
      const c = located(curve(located(step(plane("xy", { offset: 30 })), 4)), 5);
      const ofCurve = located(extrude(10, c as never).surface(), 6);
      const box = located(block(10), 8);
      const ofEdges = located(extrude(5, box.endEdges() as never).surface(), 10);
      const scene = render() as Scene;
      expect([ofSketch, ofCurve, ofEdges].map(errorOf)).toEqual([null, null, null]);

      expect(sourcesOf(scene, ofSketch, 3)).toEqual({
        ok: true, feature: "extrude", profile: { kind: "sketch", filePath: FILE, line: 2, column: 0 },
        profiles: [{ kind: "sketch", filePath: FILE, line: 2, column: 0 }],
      });
      expect(sourcesOf(scene, ofCurve, 6)).toEqual({
        ok: true, feature: "extrude", profile: { kind: "sketch", filePath: FILE, line: 5, column: 0 },
        profiles: [{ kind: "sketch", filePath: FILE, line: 5, column: 0 }],
      });
      const edges = sourcesOf(scene, ofEdges, 10);
      expect(edges).toMatchObject({ ok: true, feature: "extrude", profile: { kind: "entities" } });
      if (edges.ok && edges.feature === "extrude" && edges.profile.kind === "entities") {
        expect(edges.profile.entities).toHaveLength(4);
        expect(edges.profile.entities.every(entity => entity.sub.type === "edge" && entity.shapeId === asObject(box).getShapes()[0].id)).toBe(true);
      }
    });
  });

  describe("picks on it", () => {
    it("writes a face as a side face, and an edge by where it came from", () => {
      located(step(), 2);
      const e = located(extrude(20).surface(), 3);
      const scene = render() as Scene;
      const sheet = sheetOf(e);
      const edges = sheet.getIndexedShapes("edge") as Edge[];
      const indexOf = (key: string, at = 0) => edges.indexOf(bucket<Edge>(e, key)[at]);
      const accessorOf = (sub: { type: "face" | "edge"; index: number }) =>
        explainSelection(scene, [{ shapeId: sheet.id, sub }]).picks[0].producer?.accessor;

      expect(sheet.getFaces().map((_, index) => accessorOf({ type: "face", index }))).toEqual(["sideFaces", "sideFaces", "sideFaces"]);
      expect(accessorOf({ type: "edge", index: indexOf("start-edges") })).toBe("startEdges");
      expect(accessorOf({ type: "edge", index: indexOf("end-edges") })).toBe("endEdges");
      // A free side and a seam between two faces are both side edges.
      expect(bucket<Edge>(e, "side-edges").map((_, at) => accessorOf({ type: "edge", index: indexOf("side-edges", at) })))
        .toEqual(["sideEdges", "sideEdges", "sideEdges", "sideEdges"]);
      // Every edge is written through a bucket of its own before the rim.
      expect(edges.map((_, index) => accessorOf({ type: "edge", index }))).not.toContain("boundaryEdges");
      expect(edges.map((_, index) => accessorOf({ type: "edge", index }))).not.toContain(undefined);
    });

    it("gives a tool that takes its edges a selector that resolves to the edge picked", () => {
      located(step(), 2);
      const e = located(extrude(20).surface(), 3);
      const scene = render() as Scene;
      const sheet = sheetOf(e);
      const edges = sheet.getIndexedShapes("edge") as Edge[];
      const end = edges.indexOf(bucket<Edge>(e, "end-edges")[1]);

      const picked = synthesizeApplyFeature(scene, [{ shapeId: sheet.id, sub: { type: "edge", index: end } }], "curve");
      expect(picked.ok).toBe(true);
      if (picked.ok) {
        expect(picked.args).toMatch(/\.endEdges\(/);
      }
      const colored = synthesizeApplyFeature(scene, [{ shapeId: sheet.id, sub: { type: "face", index: 0 } }], "color");
      expect(colored.ok).toBe(true);
    });
  });

  describe("SurfaceMode", () => {
    it("refuses the calls a feature names beyond those no surface takes", () => {
      const s = step();
      const e = new Extrude(20, s).surface().endOffset(2);

      expect(() => SurfaceMode.refuseSolidOptions(e, "sweep")).not.toThrow();
      expect(() => SurfaceMode.refuseSolidOptions(e, "sweep", ["endOffset"]))
        .toThrow("sweep: .endOffset() does not apply to a surface.");
    });

    it("reads a profile by the name of the feature that asks", () => {
      const forked = segs([[[0, 0], [10, 0]], [[10, 0], [20, 0]], [[10, 0], [10, 10]]]);
      const box = block(10);
      const top = asObject(box.endFaces());
      addToScene(top);
      render();

      const said = (run: () => unknown) => {
        try {
          run();
        } catch (error) {
          expect(error).toBeInstanceOf(BuildError);
          return (error as BuildError).diagnostic;
        }
        throw new Error("expected a refusal");
      };
      expect(said(() => SurfaceMode.profileWires(forked, "revolve"))).toBe("revolve: the profile branches at (10, 0, 0); a curve cannot fork.");
      expect(said(() => SurfaceMode.profileWires(top, "loft"))).toBe("loft: .surface() lofts curves; the profile is a face selection.");
      expect(said(() => SurfaceMode.profileWires(null, "sweep"))).toBe("sweep: the profile has no curves to sweep.");
    });

    it("sweeps the profile of a build and of a preview by one call", () => {
      const s = step();
      render();

      const extent = ExtrudeExtent.twoWay(10, 5);
      const ofSource = ExtrudeSurface.ofSource(s, extent);
      const ofEdges = ExtrudeSurface.ofEdges(s.getEdges(), extent);
      try {
        expect(boxOf(ofEdges.sheets)).toEqual(boxOf(ofSource.sheets));
        expect(zOf(ofSource.startEdges)).toEqual([10, 10]);
        expect(zOf(ofSource.endEdges)).toEqual([-5, -5]);
      } finally {
        SweptSurface.dispose(ofSource);
        SweptSurface.dispose(ofEdges);
      }
    });
  });
});
