import { describe, it, expect } from "vitest";
import { setupOC, render, addToScene, expectDisplayConsumed } from "../setup.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import revolve from "../../core/revolve.js";
import axis from "../../core/axis.js";
import plane from "../../core/plane.js";
import select from "../../core/select.js";
import repeat from "../../core/repeat.js";
import helix from "../../core/helix.js";
import curve from "../../core/curve.js";
import part from "../../core/part.js";
import connector from "../../core/connector.js";
import { arc, circle, line, spline } from "../../core/2d/index.js";
import { edge, face } from "../../filters/index.js";
import { getSceneManager } from "../../scene-manager.js";
import { DEFAULT_MESH_CONFIG } from "../../oc/mesh.js";
import { Explorer } from "../../oc/explorer.js";
import { FaceQuery } from "../../oc/face-query.js";
import { ShapeProps } from "../../oc/props.js";
import { ShapeOps } from "../../oc/shape-ops.js";
import { RevolveOps } from "../../oc/revolve-ops.js";
import { SurfaceClassifier } from "../../oc/surface-classifier.js";
import { SweptSurface } from "../../oc/swept-surface.js";
import { SceneObject } from "../../common/scene-object.js";
import { Edge } from "../../common/edge.js";
import { Face } from "../../common/face.js";
import { Shape } from "../../common/shape.js";
import { Sheet } from "../../common/sheet.js";
import { Solid } from "../../common/solid.js";
import { Revolve } from "../../features/revolve.js";
import { RevolveSurface, RevolveTurn } from "../../features/revolve-surface.js";
import { RepeatBase } from "../../features/repeat-base.js";
import { AxisObjectBase } from "../../features/axis-renderable-base.js";
import { Sketch } from "../../features/2d/sketch.js";
import { toAxis } from "../../math/axis.js";
import { Point } from "../../math/point.js";
import type { PlaneLike } from "../../math/plane.js";
import { buildFeatureGhost, type FeatureGhostResult, type RevolveGhostRequest } from "../../rendering/feature-ghost.js";
import { SceneCompare } from "../../rendering/scene-compare.js";
import type { Scene } from "../../rendering/scene.js";
import { explainSelection, synthesizeApplyFeature } from "../../selection/explain.js";
import { resolveFeatureSources } from "../../selection/feature-sources.js";
import { EdgeOps } from "../../oc/edge-ops.js";
import { WireOps } from "../../oc/wire-ops.js";
import { expectOptionsCarried } from "../helpers/option-contract.js";
import { testRect } from "../helpers/profiles.js";

const FILE = "/tmp/revolve-surface-test.fluid.js";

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

/** A feature's build error as the renderer records it: its message, then its hint. */
const errorOf = (feature: unknown) => asObject(feature).getError();
const refusal = (message: string, hint?: string) => (hint ? `${message}\nHint: ${hint}` : message);

const CROSSES = refusal("revolve: the profile crosses the axis.", "Keep it on one side; it may touch the axis.");
const ON_AXIS = refusal(
  "revolve: the profile lies on the axis, so turning it makes nothing.",
  "Draw the profile beside the axis, or turn it about another axis.",
);

/** A sketch of the lines given, drawn in that order. On the front plane by default, where sketch y runs up world Z. */
const segs = (lines: [Xy, Xy][], on: PlaneLike | SceneObject = "xz") => sketch(on as PlaneLike, () => {
  lines.forEach(([from, to]) => line(from, to));
}) as unknown as Sketch;

/** A line 20 tall, 10 out from the Z axis: a cylinder's profile. */
const wall = (on: PlaneLike | SceneObject = "xz") => segs([[[10, 0], [10, 20]]], on);

/** A 40 x 20 x `height` block on the XY plane, off the Z axis. */
function block(height = 10): SceneObject {
  sketch("xy", () => {
    testRect(40, 20, { at: [20, -10] });
  });
  return extrude(height).new() as unknown as SceneObject;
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

/** Whether a face's normal points away from the Z axis, read at its middle. */
function facesOutward(f: Face): boolean {
  const normal = FaceQuery.meanNormal(f)!;
  const box = ShapeOps.getExactBoundingBoxRaw(f.getShape());
  const radial = [(box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2];
  return normal.x * radial[0] + normal.y * radial[1] > 0;
}

const REVOLVE_REQUEST: RevolveGhostRequest = {
  feature: "revolve",
  op: "new",
  angle: 360,
  symmetric: false,
  thin: null,
  profile: { filePath: FILE, line: 2 },
  axis: { kind: "standard", axis: "z" },
};

const ghost = (scene: Scene, request: Partial<RevolveGhostRequest>): FeatureGhostResult =>
  buildFeatureGhost(scene, { ...REVOLVE_REQUEST, ...request }, DEFAULT_MESH_CONFIG);

/** The box around a preview's meshes, as [min, max] per axis. */
function ghostBox(result: FeatureGhostResult): { x: number[]; y: number[]; z: number[] } {
  if (!result.ok) {
    throw new Error(`the preview was refused: ${(result as { reason: string }).reason}`);
  }
  const vertices = result.solids.flatMap(solid => solid.meshes.flatMap(mesh => mesh.vertices));
  const axisOf = (offset: number) => {
    const values = vertices.filter((_, i) => i % 3 === offset);
    return [round(Math.min(...values)), round(Math.max(...values))];
  };
  return { x: axisOf(0), y: axisOf(1), z: axisOf(2) };
}

/** Two boxes within a preview mesh's chord error of each other. */
function expectNear(actual: { x: number[]; y: number[]; z: number[] }, expected: { x: number[]; y: number[]; z: number[] }): void {
  for (const key of ["x", "y", "z"] as const) {
    actual[key].forEach((value, i) => expect(value).toBeCloseTo(expected[key][i], 1));
  }
}

/** A wire the test owns, through the points given. */
function polyline(points: [number, number, number][]): ReturnType<typeof WireOps.makeWireFromEdges> {
  const edges = points.slice(1).map((to, i) => EdgeOps.makeLineEdge(new Point(...points[i]), new Point(...to)));
  try {
    return WireOps.makeWireFromEdges(edges);
  } finally {
    edges.forEach(e => e.dispose());
  }
}

describe("revolve(…).surface()", () => {
  setupOC();

  describe("the surface", () => {
    it("turns a line beside the axis a full turn into one cylinder with two circular rims", () => {
      wall();
      const r = revolve("z").surface();
      render();

      const sheet = sheetOf(r);
      expect(asObject(r).getShapes()).toEqual([sheet]);
      expect(kindsOf(sheet)).toEqual(["cylinder"]);
      expect(FaceQuery.isCylinderFace(sheet.getFaces()[0], 20)).toBe(true);
      expect(area(sheet)).toBeCloseTo(2 * Math.PI * 10 * 20, 6);
      const rims = sheet.getBoundaryWires();
      expect(rims).toHaveLength(2);
      expect(rims.every(rim => rim.isClosed())).toBe(true);
      expect(rims.map(rim => boxOf([rim]).z).sort()).toEqual([[0, 0], [20, 20]]);
      expect(sheet.isClosed()).toBe(false);
    });

    it("turns a sloped line half a turn into half a cone, its start and end the line at 0° and 180°", () => {
      segs([[[10, 0], [20, 20]]]);
      const r = revolve("z", 180).surface();
      render();

      const sheet = sheetOf(r);
      expect(kindsOf(sheet)).toEqual(["cone"]);
      expect(boxOf([sheet])).toEqual({ x: [-20, 20], y: [0, 20], z: [0, 20] });
      expect(boxOf(bucket<Edge>(r, "start-edges"))).toEqual({ x: [10, 20], y: [0, 0], z: [0, 20] });
      expect(boxOf(bucket<Edge>(r, "end-edges"))).toEqual({ x: [-20, -10], y: [0, 0], z: [0, 20] });
      expect(bucket(r, "side-edges")).toHaveLength(2);
      expect(bucket(r, "boundary-edges")).toHaveLength(4);
    });

    it("turns an arc a full turn into a band closed around the axis, with two rims", () => {
      sketch("xz", () => {
        arc([20, -10], [20, 10], [10, 0]);
      });
      const r = revolve("z").surface();
      render();

      const sheet = sheetOf(r);
      expect(kindsOf(sheet)).toEqual(["torus"]);
      expect(sheet.getBoundaryWires()).toHaveLength(2);
      expect(sheet.getBoundaryWires().every(rim => rim.isClosed())).toBe(true);
      expect([bucket(r, "start-edges").length, bucket(r, "end-edges").length]).toEqual([0, 0]);
    });

    it("closes to a tip with no hole where the profile touches the axis, the pole in no bucket", () => {
      segs([[[0, 0], [10, 20]]]);
      const r = revolve("z").surface();
      render();

      const sheet = sheetOf(r);
      expect(kindsOf(sheet)).toEqual(["cone"]);
      // One rim, at the top: the tip is closed.
      expect(sheet.getBoundaryEdges()).toHaveLength(1);
      expect(boxOf(sheet.getBoundaryEdges()).z).toEqual([20, 20]);
      // The seam and the pole are the surface's hidden edges, beside its one model edge.
      expect(sheet.getIndexedShapes("edge")).toHaveLength(3);
      expect(sheet.getEdges()).toHaveLength(1);
      const listed = [...bucket<Edge>(r, "side-edges"), ...bucket<Edge>(r, "boundary-edges")];
      expect(listed.every(e => sheet.getEdges().includes(e))).toBe(true);
      expect(bucket(r, "side-edges")).toHaveLength(1);
      expect(boxOf(bucket<Edge>(r, "side-edges")).z).toEqual([20, 20]);
    });

    it("turns a spline into one face the selection calls revolved", () => {
      sketch("xz", () => {
        spline([10, 0], [15, 10], [12, 20], [18, 30]);
      });
      const r = revolve("z").surface();
      render();

      expect(kindsOf(sheetOf(r))).toEqual(["revolved"]);
    });

    it("turns a circle off the axis a full turn into a torus wall: closed, no rim, still a surface", () => {
      sketch("xz", () => {
        circle([20, 0], 5);
      });
      const r = revolve("z").surface();
      render();

      const sheet = sheetOf(r);
      expect(sheet).toBeInstanceOf(Sheet);
      expect(sheet.getType()).toBe("surface");
      expect(kindsOf(sheet)).toEqual(["torus"]);
      expect(sheet.isClosed()).toBe(true);
      expect(sheet.getBoundaryEdges()).toHaveLength(0);
      // circle() takes a diameter: the tube's radius is 2.5.
      expect(area(sheet)).toBeCloseTo(4 * Math.PI * Math.PI * 20 * 2.5, 4);
      expect([bucket(r, "start-edges").length, bucket(r, "end-edges").length, bucket(r, "side-edges").length]).toEqual([0, 0, 0]);
    });

    it("turns a closed rectangle a full turn into a closed ring of four faces, its corners' circles the side edges", () => {
      sketch("xz", () => {
        testRect(10, 10, { at: [10, 0] });
      });
      const r = revolve("z").surface();
      render();

      const sheet = sheetOf(r);
      expect(sheet.getFaces()).toHaveLength(4);
      expect(sheet.isClosed()).toBe(true);
      expect(bucket(r, "side-edges")).toHaveLength(4);
      expect([bucket(r, "start-edges").length, bucket(r, "end-edges").length, bucket(r, "boundary-edges").length]).toEqual([0, 0, 0]);
    });

    it("turns a curve that lies in no plane", () => {
      const h = helix("x");
      const r = revolve("z", 90, h as never).surface();
      render();

      expect(kindsOf(sheetOf(r))).toEqual(["revolved"]);
    });

    it("spans half the angle each way of the profile when symmetric", () => {
      wall();
      const r = revolve("z", 90).symmetric().surface();
      render();

      const half = round(10 * Math.sin(Math.PI / 4));
      expect(boxOf(sheetsOf(r))).toEqual({ x: [round(10 * Math.cos(Math.PI / 4)), 10], y: [-half, half], z: [0, 20] });
      expect(boxOf(bucket<Edge>(r, "start-edges")).y).toEqual([-half, -half]);
      expect(boxOf(bucket<Edge>(r, "end-edges")).y).toEqual([half, half]);
    });

    it("gives the same surface wherever .surface() stands in the chain", () => {
      wall();
      const first = (revolve("z", 90) as Chain).surface().symmetric();
      wall();
      const last = (revolve("z", 90) as Chain).symmetric().surface();
      render();

      expect(boxOf(sheetsOf(first))).toEqual(boxOf(sheetsOf(last)));
      expect(area(sheetOf(first))).toBeCloseTo(area(sheetOf(last)), 9);
    });

    it("makes one surface per connected chain", () => {
      segs([[[10, 0], [10, 10]], [[10, 10], [15, 10]], [[30, 0], [30, 10]]]);
      const r = revolve("z").surface();
      render();

      expect(errorOf(r)).toBeNull();
      expect(sheetsOf(r).map(sheet => sheet.getFaces().length)).toEqual([2, 1]);
    });
  });

  describe("the axis", () => {
    it("is read as the solid reads it: a world axis, an axis(), an edge, a connector", () => {
      wall();
      const world = revolve("x", 90).surface();
      wall();
      const made = revolve(axis("z", { offsetX: 50 }), 90).surface();
      const box = block(10);
      wall(plane("xz", { offset: -100 }));
      const alongEdge = revolve(select(edge().onPlane("xy", 10).onPlane("yz", 20)) as never, 90).surface();
      render();

      expect([world, made, alongEdge].map(errorOf)).toEqual([null, null, null]);
      expect(boxOf(sheetsOf(world)).x).toEqual([10, 10]);
      expect(boxOf(sheetsOf(made)).x).toEqual([10, 50]);
      expect(sheetsOf(alongEdge)).toHaveLength(1);
      expect(asObject(box).getShapes().map(s => s.getType())).toEqual(["solid"]);

      const byConnector = {} as { r: unknown };
      getSceneManager().startScene();
      part("flange", () => {
        block(10);
        const bolt = connector("bolt", select(face().onPlane("xy", 10)) as never);
        sketch("xz", () => {
          line([45, 20], [45, 30]);
        });
        byConnector.r = revolve(bolt as never, 90).surface();
      });
      render();
      expect(errorOf(byConnector.r)).toBeNull();
      expect(sheetsOf(byConnector.r)).toHaveLength(1);
    });

    it("leaves out the edges that lie on the axis, and refuses a profile that lies on it whole", () => {
      // Down the axis, out to 10, and back: the stretch on the axis turns into nothing.
      segs([[[10, 0], [0, 0]], [[0, 0], [0, 10]], [[0, 10], [10, 10]]]);
      const stretch = revolve("z").surface();
      segs([[[0, 0], [0, 10]]]);
      const onAxis = revolve("z").surface();
      sketch("xz", () => {
        line([0, -10], [0, 10]);
        arc([0, 10], [0, -10], [0, 0]);
      });
      const halfDisc = revolve("z").surface();
      render();

      expect(errorOf(stretch)).toBeNull();
      expect(sheetsOf(stretch).map(kindsOf)).toEqual([["plane"], ["plane"]]);
      expect(errorOf(onAxis)).toBe(ON_AXIS);
      expect(asObject(onAxis).getShapes()).toHaveLength(0);
      // A half disc's straight side on the axis leaves its arc: a sphere, with a pole at each end.
      const sphere = sheetOf(halfDisc);
      expect(kindsOf(sphere)).toEqual(["sphere"]);
      expect(sphere.isClosed()).toBe(true);
    });

    it("takes a profile that touches the axis: at an end, at a vertex between two edges, a closed loop tangent to it", () => {
      segs([[[10, 0], [0, 5]], [[0, 5], [10, 10]]]);
      const corner = revolve("z").surface();
      sketch("xz", () => {
        circle([5, 10], 5);
      });
      const tangent = revolve("z").surface();
      segs([[[0, 5], [10, 0]], [[10, 0], [10, 10]], [[10, 10], [0, 5]]]);
      const apex = revolve("z").surface();
      render();

      // The two sides of a corner on the axis meet only at that point: a surface each.
      expect(errorOf(corner)).toBeNull();
      expect(sheetsOf(corner).map(kindsOf)).toEqual([["cone"], ["cone"]]);
      expect(kindsOf(sheetOf(tangent))).toEqual(["torus"]);
      expect(sheetOf(tangent).isClosed()).toBe(true);
      // A closed loop with one corner on the axis is one closed surface.
      expect(kindsOf(sheetOf(apex)).sort()).toEqual(["cone", "cone", "cylinder"]);
      expect(sheetOf(apex).isClosed()).toBe(true);
    });

    it("refuses a profile that crosses the axis: inside an edge, at a vertex, a closed loop across it", () => {
      segs([[[-10, 0], [10, 10]]]);
      const through = revolve("z").surface();
      segs([[[10, 0], [0, 5]], [[0, 5], [-10, 10]]]);
      const atVertex = revolve("z", 90).surface();
      sketch("xz", () => {
        circle([2, 10], 5);
      });
      const loop = revolve("z").surface();
      render();

      for (const refused of [through, atVertex, loop]) {
        expect(errorOf(refused)).toBe(CROSSES);
        expect(asObject(refused).getShapes()).toHaveLength(0);
      }
    });

    it("reads a curve in space as crossing when its two sides leave the axis more than a right angle apart", () => {
      const pieces = (turn: number) => curve(
        segs([[[10, 0], [0, 10]]]),
        segs([[[0, 10], [10, 20]]], plane("xz", { rotateZ: turn, rotationAxes: "world" }) as never),
      );
      const across = revolve("z", 90, pieces(150) as never).surface();
      const aside = revolve("z", 90, pieces(60) as never).surface();
      render();

      expect(errorOf(across)).toBe(CROSSES);
      expect(errorOf(aside)).toBeNull();
      expect(sheetsOf(aside)).toHaveLength(2);
    });
  });

  describe("the profile", () => {
    it("takes the last sketch, a named sketch, one statement of a sketch, a curve, a feature's edges and an edge selection", () => {
      const named = segs([[[10, 0], [10, 10]], [[10, 10], [15, 10]]]);
      wall(plane("xz", { offset: -50 }));
      const last = revolve("z", 90).surface();
      const byName = revolve("z", 90, named).surface();
      const drawn = sketch("xz", () => {
        const one = line([30, 0], [30, 10]);
        line([30, 10], [35, 10]);
        return { one };
      }) as unknown as Sketch & { geometries: { one: SceneObject } };
      const statement = revolve("z", 90, drawn.geometries.one as never).surface();
      const c = curve(wall(plane("xz", { offset: 100 })));
      const ofCurve = revolve("z", 90, c as never).surface();
      const box = block(10) as unknown as { sideEdges(): SceneObject };
      const ofEdges = revolve("z", 90, box.sideEdges() as never).surface();
      const ofSelection = revolve("z", 90, select(edge().onPlane("xy", 10).onPlane("xz", 10)) as never).surface();
      render();

      expect([last, byName, statement, ofCurve, ofEdges, ofSelection].map(errorOf)).toEqual([null, null, null, null, null, null]);
      expect(sheetOf(last).getFaces()).toHaveLength(1);
      expect(sheetOf(byName).getFaces()).toHaveLength(2);
      expect(sheetOf(statement).getFaces()).toHaveLength(1);
      expect(sheetOf(ofCurve).getFaces()).toHaveLength(1);
      // Four upright edges apart: four surfaces.
      expect(sheetsOf(ofEdges)).toHaveLength(4);
      expect(sheetOf(ofSelection).getFaces()).toHaveLength(1);
    });

    it("leaves a sketch's construction geometry out", () => {
      sketch("xz", () => {
        line([10, 0], [10, 10]);
        line([10, 10], [0, 30]).guide();
      });
      const r = revolve("z").surface();
      render();

      expect(sheetOf(r).getFaces()).toHaveLength(1);
    });

    it("refuses no curve, a face source, a body and a fork, in revolve's words", () => {
      sketch("xz", () => {});
      const empty = revolve("z").surface();
      const box = block(10) as unknown as { endFaces(): SceneObject };
      const faces = revolve("z", 90, box.endFaces() as never).surface();
      const selected = revolve("z", 90, select(face().onPlane("xy", 10)) as never).surface();
      const body = revolve("z", 90, box as never).surface();
      segs([[[10, 0], [20, 0]], [[20, 0], [30, 0]], [[20, 0], [20, 10]]]);
      const fork = revolve("z").surface();
      render();

      expect(errorOf(empty)).toBe(refusal(
        "revolve: the profile has no curves to revolve.",
        "Draw the profile in a sketch, or give a curve or a selection of edges.",
      ));
      const faceRefusal = refusal(
        "revolve: .surface() revolves curves; the profile is a face selection.",
        "Pick its edges, for example edge().boundaryOf(…).",
      );
      expect(errorOf(faces)).toBe(faceRefusal);
      expect(errorOf(selected)).toBe(faceRefusal);
      expect(errorOf(body)).toBe(refusal(
        "revolve: the profile is a solid; pick the edges to use.",
        "Select the edges, for example select(edge().from(…)), or draw the curve in a sketch.",
      ));
      expect(errorOf(fork)).toBe(refusal(
        "revolve: the profile branches at (20, 0, 0); a curve cannot fork.",
        "Remove one of the curves that meet there, or use each branch on its own.",
      ));
    });
  });

  describe("where it runs", () => {
    /** The same statement as a solid kept on its own and as a surface, from a closed profile. */
    const forms: [string, () => Chain][] = [
      ["a quarter turn", () => revolve("z", 90)],
      ["a negative quarter turn", () => revolve("z", -90)],
      ["three quarters", () => revolve("z", 270)],
      ["symmetric", () => revolve("z", 90).symmetric()],
    ];

    it.each(forms)("covers what the solid covers and starts and ends where its start and end faces are: %s", (_name, make) => {
      sketch("xz", () => {
        testRect(10, 10, { at: [10, 0] });
      });
      const solid = make().new();
      sketch("xz", () => {
        testRect(10, 10, { at: [10, 0] });
      });
      const surface = make().surface();
      render();

      expect(errorOf(solid)).toBeNull();
      expect(boxOf(sheetsOf(surface))).toEqual(boxOf(asObject(solid).getShapes()));
      expect(boxOf(bucket<Edge>(surface, "start-edges"))).toEqual(boxOf(bucket<Face>(solid, "start-faces")));
      expect(boxOf(bucket<Edge>(surface, "end-edges"))).toEqual(boxOf(bucket<Face>(solid, "end-faces")));
    });

    it("faces the same way whatever the sign of the angle, and symmetric", () => {
      wall();
      const up = revolve("z", 90).surface();
      wall();
      const down = revolve("z", -90).surface();
      wall();
      const both = revolve("z", 90).symmetric().surface();
      render();

      const outward = [up, down, both].map(r => facesOutward(sheetOf(r).getFaces()[0]));
      expect(outward).toEqual([outward[0], outward[0], outward[0]]);
    });

    it("refuses an angle of 0", () => {
      wall();
      const r = revolve("z", 0).surface();
      render();

      expect(errorOf(r)).toBe(refusal("revolve: the angle is 0, so turning the profile makes nothing.", "Give an angle, up to 360."));
    });
  });

  describe("RevolveOps.revolveWire", () => {
    const z = toAxis("z");

    it("answers one surface with its edges by where they came from, as the surface's own", () => {
      const wire = polyline([[10, 0, 0], [10, 0, 10], [20, 0, 10]]);
      const parts = RevolveOps.revolveWire(wire, z, 0, Math.PI / 2);
      try {
        expect(parts.sheets).toHaveLength(1);
        const own = parts.sheets[0].getEdges();
        expect(parts.sheets[0].getFaces()).toHaveLength(2);
        expect([parts.startEdges.length, parts.endEdges.length, parts.sideEdges.length]).toEqual([2, 2, 3]);
        for (const listed of [...parts.startEdges, ...parts.endEdges, ...parts.sideEdges]) {
          expect(own).toContain(listed);
        }
        expect(boxOf(parts.startEdges).y).toEqual([0, 0]);
        expect(boxOf(parts.endEdges).x).toEqual([0, 0]);
        // The surface holds a copy of the wire, not its edges.
        const given = wire.getEdges();
        expect(own.some(e => given.some(g => g.getShape().IsSame(e.getShape())))).toBe(false);
      } finally {
        SweptSurface.dispose(parts);
        wire.dispose();
      }
    });

    it("starts where it is told to, names start and end by the profile's first and last position, and has neither for a full turn", () => {
      const wire = polyline([[10, 0, 0], [10, 0, 10]]);
      const quarter = RevolveOps.revolveWire(wire, z, Math.PI / 2, Math.PI / 2);
      const back = RevolveOps.revolveWire(wire, z, Math.PI / 2, -Math.PI / 2);
      const full = RevolveOps.revolveWire(wire, z, 0, 2 * Math.PI);
      try {
        expect(boxOf(quarter.startEdges)).toMatchObject({ x: [0, 0], y: [10, 10] });
        expect(boxOf(quarter.endEdges)).toMatchObject({ x: [-10, -10], y: [0, 0] });
        expect(boxOf(back.startEdges)).toMatchObject({ x: [0, 0], y: [10, 10] });
        expect(boxOf(back.endEdges)).toMatchObject({ x: [10, 10], y: [0, 0] });
        expect([full.startEdges.length, full.endEdges.length, full.sideEdges.length]).toEqual([0, 0, 2]);
        expect(full.sheets[0].getBoundaryEdges()).toHaveLength(2);
      } finally {
        [quarter, back, full].forEach(SweptSurface.dispose);
        wire.dispose();
      }
    });

    it("traces no side edge from a vertex on the axis", () => {
      const wire = polyline([[0, 0, 0], [10, 0, 10]]);
      const parts = RevolveOps.revolveWire(wire, z, 0, Math.PI);
      try {
        expect([parts.startEdges.length, parts.endEdges.length, parts.sideEdges.length]).toEqual([1, 1, 1]);
        expect(boxOf(parts.sideEdges).z).toEqual([10, 10]);
        expect(parts.sheets[0].getBoundaryEdges()).toHaveLength(3);
      } finally {
        SweptSurface.dispose(parts);
        wire.dispose();
      }
    });
  });

  describe("its buckets", () => {
    it("answers every face, the profile at both ends, the arcs the vertices trace, and the rim", () => {
      segs([[[10, 0], [10, 10]], [[10, 10], [20, 10]]]);
      const r = revolve("z", 90).surface();
      const picks = {
        sideFaces: asObject(r.sideFaces()),
        faces: asObject(r.faces()),
        startEdges: asObject(r.startEdges()),
        endEdges: asObject(r.endEdges()),
        sideEdges: asObject(r.sideEdges()),
        boundaryEdges: asObject(r.boundaryEdges()),
        secondFace: asObject(r.faces(1)),
      };
      Object.values(picks).forEach(addToScene);
      render();

      const sheet = sheetOf(r);
      expect(picks.sideFaces.getShapes()).toEqual(sheet.getFaces());
      expect(picks.faces.getShapes()).toEqual(sheet.getFaces());
      expect(picks.startEdges.getShapes()).toHaveLength(2);
      expect(boxOf(picks.startEdges.getShapes()).y).toEqual([0, 0]);
      expect(picks.endEdges.getShapes()).toHaveLength(2);
      expect(boxOf(picks.endEdges.getShapes()).x).toEqual([0, 0]);
      // One arc per vertex of the profile: the seam between the faces and the two free sides.
      expect(picks.sideEdges.getShapes()).toHaveLength(3);
      expect(picks.sideEdges.getShapes().every(s => EdgeOps.isClosed(s as Edge) === false)).toBe(true);
      expect(picks.boundaryEdges.getShapes()).toEqual(sheet.getBoundaryEdges());
      expect(picks.boundaryEdges.getShapes()).toHaveLength(6);
      expect(picks.secondFace.getShapes()).toEqual([sheet.getFaces()[1]]);
      // Every edge of the surface is in a bucket, and each bucket holds the surface's own edges.
      const listed = [...bucket<Edge>(r, "start-edges"), ...bucket<Edge>(r, "end-edges"), ...bucket<Edge>(r, "side-edges")];
      expect(new Set(listed).size).toBe(7);
      expect(sheet.getEdges().every(own => listed.includes(own))).toBe(true);
    });

    it("lists the faces and the start and end edges in the profile's order", () => {
      segs([[[10, 0], [10, 10]], [[10, 10], [20, 10]]]);
      const r = revolve("z", 90).surface();
      render();

      const zOf = (key: string) => bucket<Edge>(r, key).map(member => boxOf([member]).z);
      expect(zOf("start-edges")).toEqual([[0, 10], [10, 10]]);
      expect(zOf("end-edges")).toEqual([[0, 10], [10, 10]]);
      expect(zOf("side-faces")).toEqual([[0, 10], [10, 10]]);
    });

    it("of a full turn: the rims as side edges, no start or end edge", () => {
      segs([[[10, 0], [10, 10]], [[10, 10], [20, 10]]]);
      const r = revolve("z").surface();
      render();

      const sheet = sheetOf(r);
      expect([bucket(r, "start-edges").length, bucket(r, "end-edges").length]).toEqual([0, 0]);
      expect(bucket(r, "side-edges")).toHaveLength(3);
      expect(sheet.getBoundaryEdges()).toHaveLength(2);
      expect(sheet.getBoundaryEdges().every(rim => bucket<Edge>(r, "side-edges").includes(rim))).toBe(true);
    });

    it("records the surface's faces and edges as the feature's additions", () => {
      segs([[[10, 0], [10, 10]], [[10, 10], [20, 10]]]);
      const r = asObject(revolve("z", 90).surface());
      render();

      expect(r.getAddedFaces()).toHaveLength(2);
      expect(r.getAddedEdges()).toHaveLength(7);
    });

    it("offers faces() and boundaryEdges() for a surface only", () => {
      sketch("xz", () => {
        testRect(10, 10, { at: [10, 0] });
      });
      const solid = revolve("z") as unknown as Revolve;
      wall();
      const surface = asObject(revolve("z").surface());
      render();

      expect(solid.bucketDefs("face").map(def => def.accessor)).not.toContain("faces");
      expect(solid.bucketDefs("edge").map(def => def.accessor)).not.toContain("boundaryEdges");
      expect(surface.bucketDefs("face").map(def => def.accessor)).toContain("faces");
      expect(surface.bucketDefs("edge").map(def => def.accessor)).toContain("boundaryEdges");
    });
  });

  describe("what a surface cannot carry", () => {
    const shaping: [string, (r: Chain) => Chain][] = [
      ["thin", r => r.thin(1)],
      ["region", r => r.region("a")],
    ];
    const placing: [string, (r: Chain) => Chain][] = [
      ["add", r => r.add()],
      ["remove", r => r.remove()],
      ["scope", r => r.scope(r)],
    ];

    it.each(shaping)("refuses .%s(), before or after .surface()", (name, set) => {
      wall();
      const before = set(revolve("z", 90)).surface();
      wall();
      const after = set(revolve("z", 90).surface());
      render();

      const text = refusal(
        `revolve: .${name}() does not apply to a surface.`,
        `Take .${name}() out, or take .surface() out to make a solid.`,
      );
      expect(errorOf(before)).toBe(text);
      expect(errorOf(after)).toBe(text);
      expect(asObject(before).getShapes()).toHaveLength(0);
    });

    it.each(placing)("refuses .%s(), before or after .surface()", (name, set) => {
      wall();
      const before = set(revolve("z", 90)).surface();
      wall();
      const after = set(revolve("z", 90).surface());
      render();

      const text = `revolve: a surface is always a separate body; remove .${name}().`;
      expect(errorOf(before)).toBe(text);
      expect(errorOf(after)).toBe(text);
    });

    it("takes .new() and .symmetric(), and leaves the refused calls out of what .surface() answers", () => {
      wall();
      const r = (revolve("z", 90) as Chain).new().symmetric().surface();
      render();

      expect(sheetOf(r).getFaces()).toHaveLength(1);
      const typed = revolve("z", 90).surface();
      // @ts-expect-error a swept surface has no thin()
      expect(typeof typed.thin).toBe("function");
      expect(typeof typed.boundaryEdges).toBe("function");
    });
  });

  describe("a solid", () => {
    it("refuses an open profile, with what to do about it", () => {
      wall();
      const full = revolve("z");
      wall();
      const partial = revolve("z", 90);
      wall();
      const symmetric = revolve("z", 90).symmetric();
      render();

      const text = refusal(
        "revolve: the profile is open, so it encloses nothing to fill.",
        "Close the profile, use .thin(t) for a wall, or .surface() for a surface.",
      );
      for (const refused of [full, partial, symmetric]) {
        expect(errorOf(refused)).toBe(text);
        expect(asObject(refused).getShapes()).toHaveLength(0);
      }
    });

    it("still builds a closed region with a stray open line beside it, a thin wall on an open profile, and nothing of an empty sketch", () => {
      sketch("xz", () => {
        testRect(10, 10, { at: [10, 0] });
        line([30, 0], [30, 10]);
      });
      const withStray = revolve("z").new();
      wall(plane("xz", { offset: 100 }));
      const thinWall = revolve("z").thin(1).new();
      sketch("xz", () => {});
      const nothing = revolve("z");
      render();

      expect(errorOf(withStray)).toBeNull();
      expect(asObject(withStray).getShapes().map(s => s.getType())).toEqual(["solid"]);
      expect(errorOf(thinWall)).toBeNull();
      expect(asObject(thinWall).getShapes().map(s => s.getType())).toEqual(["solid"]);
      expect(errorOf(nothing)).toBeNull();
      expect(asObject(nothing).getShapes()).toHaveLength(0);
    });

    it("refuses a region or a thin wall that crosses the axis, where the kernel failed, and builds a region against it or touching it", () => {
      sketch("xz", () => {
        testRect(20, 10, { at: [-10, 0] });
      });
      const across = revolve("z", 180).new();
      sketch("xz", () => {
        testRect(10, 10, { at: [0, 20] });
      });
      const against = revolve("z").new();
      segs([[[0, 40], [10, 50]], [[10, 50], [10, 40]], [[10, 40], [0, 40]]]);
      const touching = revolve("z").new();
      segs([[[0, 60], [10, 70]], [[10, 70], [10, 60]], [[10, 60], [0, 60]]]);
      // A wall around a profile that ends on the axis reaches past it.
      const thinAcross = revolve("z").thin(1).new();
      render();

      for (const refused of [across, thinAcross]) {
        expect(errorOf(refused)).toBe(CROSSES);
        expect(asObject(refused).getShapes()).toHaveLength(0);
      }
      for (const built of [against, touching]) {
        expect(errorOf(built)).toBeNull();
        expect(asObject(built).getShapes().map(s => s.getType())).toEqual(["solid"]);
      }
    });

    it("refuses a source that is not a sketch: curves point to .surface(), faces to a sketch", () => {
      const c = curve(wall());
      const ofCurve = revolve("z", 90, c as never);
      const box = block(10) as unknown as { endEdges(): SceneObject; endFaces(): SceneObject };
      const ofEdges = revolve("z", 90, box.endEdges() as never);
      const ofFaces = revolve("z", 90, box.endFaces() as never);
      render();

      const noFace = refusal(
        "revolve: the source has no face to revolve.",
        "Give a sketch, or add .surface() to revolve its curves as a surface.",
      );
      expect(errorOf(ofCurve)).toBe(noFace);
      expect(errorOf(ofEdges)).toBe(noFace);
      expect(errorOf(ofFaces)).toBe(refusal(
        "revolve: a solid is made from a sketch's regions, and the source is not a sketch.",
        "Give a sketch.",
      ));
    });
  });

  describe("in the scene", () => {
    it("stands on its own: a solid in its way is neither fused with nor cut", () => {
      const box = block(10);
      wall();
      const r = revolve("z").surface();
      sketch("xz", () => {
        line([30, -5], [30, 20]);
      });
      const through = revolve("z").surface();
      render();

      const solids = asObject(box).getShapes();
      expect(solids).toHaveLength(1);
      expect((solids[0] as Solid).getFaces()).toHaveLength(6);
      expect(ShapeProps.getProperties(solids[0].getShape()).volumeMm3).toBeCloseTo(40 * 20 * 10, 6);
      expect(sheetOf(r).getFaces()).toHaveLength(1);
      expect(area(sheetOf(through))).toBeCloseTo(2 * Math.PI * 30 * 25, 6);
    });

    it("hides its sketch and its axis and leaves both readable: a second feature takes the same sketch", () => {
      const s = wall();
      const a = axis("z");
      const first = revolve(a, 90, s).surface();
      const second = revolve(a, -90, s).surface();
      const scene = render();

      expectDisplayConsumed(scene, s);
      expectDisplayConsumed(scene, asObject(a));
      expect(sheetOf(first).getFaces()).toHaveLength(1);
      expect(boxOf(sheetsOf(second)).y).toEqual([-10, 0]);
    });

    it("hides a curve object and leaves it readable", () => {
      const c = asObject(curve(wall(plane("xz", { offset: 30 }))));
      const r = revolve("z", 90, c as never).surface();
      const scene = render();

      expect(errorOf(r)).toBeNull();
      expectDisplayConsumed(scene, c);
    });

    it("is repeated as a surface, with its buckets", () => {
      segs([[[10, 0], [10, 10]], [[10, 10], [20, 10]]]);
      const r = revolve("z", 90).surface();
      const copies = repeat("linear", "z", { count: 2, offset: 50 }, r) as unknown as RepeatBase;
      const copiedRim = asObject((copies.instance(1) as Chain).boundaryEdges());
      const copiedEnd = asObject(copies.instance(1).endEdges(0));
      addToScene(copiedRim);
      addToScene(copiedEnd);
      render();

      const [copy] = copies.getInstanceRoots(1);
      expect(copy).toBeInstanceOf(Revolve);
      expect((copy as Revolve).isSurface()).toBe(true);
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
    const around = () => axis("z") as unknown as AxisObjectBase;

    it("is carried by createCopy, compareTo and serialize", () => {
      const s = wall();
      const a = around();
      expectOptionsCarried(() => new Revolve(a, 180, s), { surface: r => r.surface() });

      expect(new Revolve(a, 180, s).surface().serialize()).toMatchObject({ surface: true });
      expect(new Revolve(a, 180, s).serialize().surface).toBeUndefined();
      expect(new Revolve(a, 180, s).surface().isSurface()).toBe(true);
    });

    it("carries a curve source as it carries a sketch", () => {
      const c = asObject(curve(wall()));
      const a = around();
      expectOptionsCarried(() => new Revolve(a, 180, c), { surface: r => r.surface() });
      expect(new Revolve(a, 180, c).getDependencies()).toEqual([c]);
    });

    it("compares the calls a surface refuses by, since they can leave the state as it was", () => {
      const s = wall();
      const a = around();
      const make = () => new Revolve(a, 180, s).surface();

      expect(make().compareTo(make())).toBe(true);
      expect(make().add().compareTo(make())).toBe(false);
      expect(make().add().compareTo(make().add())).toBe(true);
      const copy = make().add().createCopy(new Map()) as Revolve;
      expect([...copy.solidCalls()]).toEqual(["add"]);
    });

    it("rebuilds when .surface() is added to a statement, and when it is taken out", () => {
      const build = (surface: boolean) => {
        sketch("xz", () => {
          testRect(10, 10, { at: [10, 0] });
        });
        const r = revolve("z", 90) as Chain;
        return surface ? r.surface() : r;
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
      located(segs([[[10, 0], [10, 10]], [[10, 10], [20, 10]]]), 2);
      const r = located(revolve("z", 90).symmetric().surface(), 3);
      const scene = render() as Scene;

      const preview = ghost(scene, { surface: true, angle: 90, symmetric: true });
      expect(preview).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
      expect(preview.ok && preview.solids).toHaveLength(1);
      // The meshes run through the surface's vertices; between them they cut the arcs' chords.
      expectNear(ghostBox(preview), boxOf(sheetsOf(r)));

      expect(ghostBox(ghost(scene, { surface: true, angle: -90 })).y).toEqual([-20, 0]);
      expect(ghostBox(ghost(scene, { surface: true, axis: { kind: "standard", axis: "x" } })).x).toEqual([10, 20]);
    });

    it("draws one body per chain, and reads a curve by its statement and picked edges", () => {
      located(segs([[[10, 0], [10, 10]], [[30, 0], [30, 10]]]), 2);
      located(curve(wall(plane("xz", { offset: 30 }))), 4);
      const box = located(block(10), 6);
      const scene = render() as Scene;

      const chains = ghost(scene, { surface: true });
      expect(chains.ok && chains.solids.map(solid => solid.kind)).toEqual(["surface", "surface"]);

      expect(ghostBox(ghost(scene, { surface: true, angle: 90, profile: { filePath: FILE, line: 4 } })).z).toEqual([0, 20]);

      const upright = edgeAt(box, [20, -10, 0], [20, -10, 10]);
      const ofEdges = ghost(scene, { surface: true, angle: 90, profile: { kind: "edges", edges: [upright] } });
      expect(ofEdges).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
      expect(ghostBox(ofEdges).z).toEqual([0, 10]);
    });

    it("does not read the operation, and shows nothing for an angle of zero or what the scene no longer holds", () => {
      located(wall(), 2);
      const scene = render() as Scene;

      for (const op of ["add", "remove", "new"] as const) {
        expect(ghostBox(ghost(scene, { surface: true, op })).z).toEqual([0, 20]);
      }
      expect(ghost(scene, { surface: true, angle: 0 })).toEqual({ ok: true, solids: [] });
      const lost = { ok: false, reason: "Those picks are not in the rendered scene." };
      expect(ghost(scene, { surface: true, profile: { filePath: FILE, line: 9 } })).toEqual(lost);
      expect(ghost(scene, { surface: true, profile: { kind: "edges", edges: [{ shapeId: "gone", index: 0 }] } })).toEqual(lost);
      expect(ghost(scene, { surface: true, axis: { kind: "edge", shapeId: "gone", index: 0 } })).toEqual(lost);
    });

    it("says what the build refuses, marked for the dialog to show", () => {
      located(wall(), 2);
      located(segs([[[10, 30], [20, 30]], [[20, 30], [30, 30]], [[20, 30], [20, 40]]]), 3);
      located(segs([[[-10, 0], [10, 10]]]), 4);
      located(segs([[[0, 0], [0, 10]]]), 5);
      located(sketch("xz", () => {}), 6);
      const box = located(block(10), 8);
      const scene = render() as Scene;
      const said = (reason: string) => ({ ok: false, reason, surface: true });

      expect(ghost(scene, { surface: true, thin: [1] })).toEqual(said("revolve: .thin() does not apply to a surface."));
      expect(ghost(scene, { surface: true, regions: [] })).toEqual(said("revolve: .region() does not apply to a surface."));
      expect(ghost(scene, { surface: true, profile: { filePath: FILE, line: 3 } }))
        .toEqual(said("revolve: the profile branches at (20, 0, 30); a curve cannot fork."));
      expect(ghost(scene, { surface: true, profile: { filePath: FILE, line: 4 } })).toEqual(said("revolve: the profile crosses the axis."));
      expect(ghost(scene, { surface: true, profile: { filePath: FILE, line: 5 } }))
        .toEqual(said("revolve: the profile lies on the axis, so turning it makes nothing."));
      expect(ghost(scene, { surface: true, profile: { filePath: FILE, line: 6 } })).toEqual(said("revolve: the profile has no curves to revolve."));
      expect(ghost(scene, { surface: true, profile: { kind: "edges", edges: [] } })).toEqual(said("revolve: the profile has no curves to revolve."));
      expect(asObject(box).getShapes()).toHaveLength(1);
    });

    it("says an open profile is open when a solid is asked for, and that edges have no face to turn", () => {
      located(wall(), 2);
      located(sketch("xz", () => {
        testRect(10, 10, { at: [10, 0] });
      }), 3);
      const box = located(block(10), 5);
      const scene = render() as Scene;

      expect(ghost(scene, {})).toEqual({ ok: false, surface: true, reason: "revolve: the profile is open, so it encloses nothing to fill." });
      // Thin walls take an open profile, and a closed one builds as it did.
      expect(ghost(scene, { thin: [1] }).ok).toBe(true);
      const closed = ghost(scene, { profile: { filePath: FILE, line: 3 } });
      expect(closed.ok && closed.solids).toHaveLength(1);
      expect(closed.ok && closed.solids[0].kind).toBeUndefined();

      const top = edgeAt(box, [20, -10, 10], [20, 10, 10]);
      expect(ghost(scene, { profile: { kind: "edges", edges: [top] } }))
        .toEqual({ ok: false, surface: true, reason: "revolve: the source has no face to revolve." });
    });

    it("says a solid's region crosses the axis in the build's words", () => {
      located(sketch("xz", () => {
        testRect(20, 10, { at: [-10, 0] });
      }), 2);
      const scene = render() as Scene;

      expect(ghost(scene, {})).toEqual({ ok: false, surface: true, reason: "revolve: the profile crosses the axis." });
    });

    it("still reads the profile of the surface being edited, which hid it", () => {
      located(wall(), 2);
      located(revolve("z", 90).surface(), 3);
      const scene = render() as Scene;

      expectNear(ghostBox(ghost(scene, { surface: true, angle: 180 })), { x: [-10, 10], y: [0, 10], z: [0, 20] });
    });

    it("turns the profile of a build and of a preview by one call", () => {
      const s = wall();
      render();

      const turn = RevolveTurn.of(toAxis("z"), 90, true);
      const ofSource = RevolveSurface.ofSource(s, turn);
      const ofEdges = RevolveSurface.ofEdges(s.getEdges(), turn);
      try {
        expect(boxOf(ofEdges.sheets)).toEqual(boxOf(ofSource.sheets));
        expect(boxOf(ofSource.startEdges).y[0]).toBeLessThan(0);
        expect(boxOf(ofSource.endEdges).y[0]).toBeGreaterThan(0);
      } finally {
        SweptSurface.dispose(ofSource);
        SweptSurface.dispose(ofEdges);
      }
    });
  });

  describe("its edit dialog's sources", () => {
    const sourcesOf = (scene: Scene, feature: unknown, line: number) =>
      resolveFeatureSources(scene, { index: scene.getAllSceneObjects().indexOf(asObject(feature)), type: "revolve", line, column: 0 });

    it("reports a sketch and a curve by their statement, and edges as entities", () => {
      located(wall(), 2);
      const ofSketch = located(revolve("z", 90).surface(), 3);
      const c = located(curve(located(wall(plane("xz", { offset: 30 })), 4)), 5);
      const ofCurve = located(revolve("z", 90, c as never).surface(), 6);
      const box = located(block(10), 8) as unknown as { sideEdges(): SceneObject };
      const ofEdges = located(revolve("z", 90, box.sideEdges() as never).surface(), 10);
      const scene = render() as Scene;
      expect([ofSketch, ofCurve, ofEdges].map(errorOf)).toEqual([null, null, null]);

      expect(sourcesOf(scene, ofSketch, 3)).toMatchObject({
        ok: true, feature: "revolve", profile: { kind: "sketch", filePath: FILE, line: 2, column: 0 },
      });
      expect(sourcesOf(scene, ofCurve, 6)).toMatchObject({
        ok: true, feature: "revolve", profile: { kind: "sketch", filePath: FILE, line: 5, column: 0 },
      });
      const edges = sourcesOf(scene, ofEdges, 10);
      expect(edges).toMatchObject({ ok: true, feature: "revolve", profile: { kind: "entities" } });
      if (edges.ok && edges.feature === "revolve" && edges.profile.kind === "entities") {
        expect(edges.profile.entities).toHaveLength(4);
        expect(edges.profile.entities.every(entity => entity.sub.type === "edge" && entity.shapeId === asObject(box).getShapes()[0].id)).toBe(true);
      }
    });
  });

  describe("picks on it", () => {
    it("writes a face as a side face, and an edge by where it came from", () => {
      located(segs([[[10, 0], [10, 10]], [[10, 10], [20, 10]]]), 2);
      const r = located(revolve("z", 90).surface(), 3);
      const scene = render() as Scene;
      const sheet = sheetOf(r);
      const edges = sheet.getIndexedShapes("edge") as Edge[];
      const indexOf = (key: string, at = 0) => edges.indexOf(bucket<Edge>(r, key)[at]);
      const accessorOf = (sub: { type: "face" | "edge"; index: number }) =>
        explainSelection(scene, [{ shapeId: sheet.id, sub }]).picks[0].producer?.accessor;

      expect(sheet.getFaces().map((_, index) => accessorOf({ type: "face", index }))).toEqual(["sideFaces", "sideFaces"]);
      expect(accessorOf({ type: "edge", index: indexOf("start-edges") })).toBe("startEdges");
      expect(accessorOf({ type: "edge", index: indexOf("end-edges") })).toBe("endEdges");
      expect(bucket<Edge>(r, "side-edges").map((_, at) => accessorOf({ type: "edge", index: indexOf("side-edges", at) })))
        .toEqual(["sideEdges", "sideEdges", "sideEdges"]);
      expect(edges.map((_, index) => accessorOf({ type: "edge", index }))).not.toContain("boundaryEdges");
      expect(edges.map((_, index) => accessorOf({ type: "edge", index }))).not.toContain(undefined);
    });

    it("writes the rims of a full turn as side edges", () => {
      located(wall(), 2);
      const r = located(revolve("z").surface(), 3);
      const scene = render() as Scene;
      const sheet = sheetOf(r);
      const edges = sheet.getIndexedShapes("edge") as Edge[];
      const rims = sheet.getBoundaryEdges().map(rim => edges.indexOf(rim));

      expect(rims.map(index => explainSelection(scene, [{ shapeId: sheet.id, sub: { type: "edge", index } }]).picks[0].producer?.accessor))
        .toEqual(["sideEdges", "sideEdges"]);
    });

    it("gives a tool that takes its edges a selector that resolves to the edge picked", () => {
      located(segs([[[10, 0], [10, 10]], [[10, 10], [20, 10]]]), 2);
      const r = located(revolve("z", 90).surface(), 3);
      const scene = render() as Scene;
      const sheet = sheetOf(r);
      const end = (sheet.getIndexedShapes("edge") as Edge[]).indexOf(bucket<Edge>(r, "end-edges")[1]);

      const picked = synthesizeApplyFeature(scene, [{ shapeId: sheet.id, sub: { type: "edge", index: end } }], "curve");
      expect(picked.ok).toBe(true);
      if (picked.ok) {
        expect(picked.args).toMatch(/\.endEdges\(/);
      }
    });
  });
});

