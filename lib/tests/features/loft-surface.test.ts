import { describe, it, expect } from "vitest";
import { setupOC, render, addToScene, expectDisplayConsumed } from "../setup.js";
import sketch from "../../core/sketch.js";
import plane from "../../core/plane.js";
import loft from "../../core/loft.js";
import extrude from "../../core/extrude.js";
import fillet from "../../core/fillet.js";
import curve from "../../core/curve.js";
import select from "../../core/select.js";
import repeat from "../../core/repeat.js";
import bridge from "../../core/bridge.js";
import { arc, bezier, circle, line, project, spline } from "../../core/2d/index.js";
import { edge, face } from "../../filters/index.js";
import { getSceneManager } from "../../scene-manager.js";
import { DEFAULT_MESH_CONFIG } from "../../oc/mesh.js";
import { EdgeOps } from "../../oc/edge-ops.js";
import { LoftOps } from "../../oc/loft-ops.js";
import { SweptSurface } from "../../oc/swept-surface.js";
import { CurveOperand } from "../../helpers/curve-operand.js";
import { SceneObject } from "../../common/scene-object.js";
import { Edge } from "../../common/edge.js";
import { Face } from "../../common/face.js";
import { Sheet } from "../../common/sheet.js";
import { Solid } from "../../common/solid.js";
import { Point } from "../../math/point.js";
import { Loft } from "../../features/loft.js";
import { LoftSurface } from "../../features/loft-surface.js";
import { RepeatBase } from "../../features/repeat-base.js";
import { Sketch } from "../../features/2d/sketch.js";
import { buildFeatureGhost, type FeatureGhostResult, type LoftGhostRequest } from "../../rendering/feature-ghost.js";
import { SceneCompare } from "../../rendering/scene-compare.js";
import type { Scene } from "../../rendering/scene.js";
import { explainSelection, synthesizeApplyFeature } from "../../selection/explain.js";
import { resolveFeatureSources } from "../../selection/feature-sources.js";
import { expectOptionsCarried } from "../helpers/option-contract.js";
import { testRect } from "../helpers/profiles.js";
import {
  area, asObject, boxOf, bucket, edgeAt, errorOf, expectNear, ghostBox, kindsOf, locatedIn, refusal, segs, sheetOf, sheetsOf,
  type Chain, type Xy,
} from "../helpers/swept-surfaces.js";

const FILE = "/tmp/loft-surface-test.fluid.js";

const located = <T>(value: T, line: number) => locatedIn(FILE, value, line);

/** A circle of `diameter` about the Z axis, `z` up. */
const ring = (z: number, diameter: number) => sketch(plane("xy", z), () => {
  circle([0, 0], diameter);
}) as unknown as Sketch;

/** A `size` square about the Z axis, `z` up. */
const square = (z: number, size: number) => sketch(plane("xy", z), () => {
  testRect(size, size, { at: [-size / 2, -size / 2] });
}) as unknown as Sketch;

/** A w × h rectangle about the Z axis, `z` up, every corner rounded to r. */
const roundedRect = (z: number, w: number, h: number, r: number) => sketch(plane("xy", z), () => {
  const [x, y] = [w / 2, h / 2];
  fillet(r, line([-x, -y], [x, -y]), line([x, -y], [x, y]), line([x, y], [-x, y]), line([-x, y], [-x, -y]));
}) as unknown as Sketch;

/** A sketch `z` up of the lines given, drawn in that order: an open profile. */
const lines = (z: number, ...drawn: [Xy, Xy][]) => segs(drawn, plane("xy", z) as never);

/** Half a circle of radius `r` about the Z axis, `z` up, on the +y side: from +x round to -x. */
const halfRing = (z: number, r: number) => sketch(plane("xy", z), () => {
  arc([r, 0], [-r, 0], [0, 0]);
}) as unknown as Sketch;

/** A bow `z` up from (r, 0) over to (-r, 0) through (0, r), or the same bow drawn back with `reversed`. */
const bow = (z: number, r: number, reversed = false) => sketch(plane("xy", z), () => {
  const ends: [Xy, Xy] = [[r, 0], [-r, 0]];
  const [from, to] = reversed ? [ends[1], ends[0]] : ends;
  bezier(from, [0, 2 * r], to);
}) as unknown as Sketch;

/** The edge of `edges` whose ends are both at height `z`, or that leaves `z` at one end: the end at `z` and the direction there. */
const tangentAt = (edge: Edge, z: number) => {
  const end = Math.abs(edge.getFirstPoint().z - z) < 1e-6 ? "start" : "end";
  const tangent = EdgeOps.getEdgeTangentRaw(edge.getShape() as never, end).normalize();
  return end === "start" ? tangent : tangent.multiply(-1);
};

/** The lateral area of a frustum between circles of radii `r1` and `r2`, `h` apart. */
const frustum = (r1: number, r2: number, h: number) => Math.PI * (r1 + r2) * Math.hypot(r2 - r1, h);

/** The length of a curve, or of several. */
const lengthOf = (edges: Edge[]) => edges.reduce((sum, e) => sum + EdgeOps.getEdgeLengthRaw(e.getShape()), 0);

/** Points round a circle of `diameter` about the Z axis, `z` up. */
const pointsRound = (z: number, diameter: number, count = 12) =>
  Array.from({ length: count }, (_, i) => {
    const angle = (2 * Math.PI * i) / count;
    return new Point((diameter / 2) * Math.cos(angle), (diameter / 2) * Math.sin(angle), z);
  });

/** How far the farthest of `points` lies from `shape`. */
const farthestFrom = (shape: Sheet, points: Point[]) =>
  Math.max(...points.map(point => EdgeOps.distancePointToShapeRaw(point, shape.getShape())));

/** Whether every edge of `edges` lies along one of `profile`'s own curves. */
const liesOn = (edges: Edge[], profile: SceneObject, tolerance = 1e-3) =>
  edges.every(part => EdgeOps.edgeLiesOnEdges(part, CurveOperand.held(profile, "profile"), tolerance));

/** A 40 x 20 x `height` block on the XY plane. */
function block(height = 10): SceneObject {
  sketch("xy", () => {
    testRect(40, 20);
  });
  return extrude(height).new() as unknown as SceneObject;
}

const LOFT_REQUEST: LoftGhostRequest = {
  feature: "loft",
  op: "new",
  thin: null,
  profiles: [{ kind: "sketch", filePath: FILE, line: 2 }, { kind: "sketch", filePath: FILE, line: 3 }],
  guides: [],
  startCondition: null,
  endCondition: null,
};

const ghost = (scene: Scene, request: Partial<LoftGhostRequest>): FeatureGhostResult =>
  buildFeatureGhost(scene, { ...LOFT_REQUEST, ...request }, DEFAULT_MESH_CONFIG);

describe("loft(…).surface()", () => {
  setupOC();

  describe("closed profiles", () => {
    it("skins two circles into a tube wall: one surface, two circular rims, no caps", () => {
      const s = loft(ring(0, 40), ring(30, 60)).surface();
      render();

      const sheet = sheetOf(s);
      expect(sheet.getFaces()).toHaveLength(1);
      expect(sheet.isClosed()).toBe(false);
      expect(sheet.getBoundaryWires()).toHaveLength(2);
      expect(area(sheet)).toBeCloseTo(frustum(20, 30, 30), 6);
      expect(boxOf([sheet])).toEqual({ x: [-30, 30], y: [-30, 30], z: [0, 30] });
    });

    it("skins a circle to a rounded rectangle, its rims the two profiles", () => {
      const bottom = ring(0, 40);
      const top = roundedRect(40, 60, 30, 5);
      const s = loft(bottom, top).surface();
      render();

      const sheet = sheetOf(s);
      const [start, end] = [bucket<Edge>(s, "start-edges"), bucket<Edge>(s, "end-edges")];
      expect(boxOf(start).z).toEqual([0, 0]);
      expect(boxOf(end).z).toEqual([40, 40]);
      expect(lengthOf(start)).toBeCloseTo(Math.PI * 40, 3);
      expect(lengthOf(end)).toBeCloseTo(2 * (60 + 30) - 8 * 5 + 2 * Math.PI * 5, 3);
      expect(liesOn(start, bottom)).toBe(true);
      expect(liesOn(end, top)).toBe(true);
      expect(sheet.getBoundaryEdges()).toHaveLength(start.length + end.length);
    });

    it("passes through every profile, the middle one included", () => {
      const s = loft(ring(0, 40), ring(20, 60), ring(40, 40)).surface();
      render();

      const sheet = sheetOf(s);
      expect(farthestFrom(sheet, pointsRound(20, 60))).toBeLessThan(1e-6);
      expect(boxOf([sheet]).z).toEqual([0, 40]);
    });

    it("follows a guide: the guide lies on the surface", () => {
      const guide = sketch("xz", () => {
        bezier([40, 0], [65, 30], [40, 60]);
      }) as unknown as Sketch;
      const s = loft(ring(0, 80), ring(60, 80)).guides(guide).surface();
      render();

      const sheet = sheetOf(s);
      const rail = CurveOperand.held(guide, "guide")[0];
      expect(farthestFrom(sheet, [rail.getFirstPoint(), EdgeOps.getEdgeMidPoint(rail), rail.getLastPoint()])).toBeLessThan(1e-3);
      expect(boxOf([sheet]).x[1]).toBeGreaterThan(46);
    });

    it("runs a connection as an edge of the surface", () => {
      const s = loft(square(0, 40), square(60, 40)).connect([-20, -20, 0], [20, -20, 60]).surface();
      render();

      const sheet = sheetOf(s);
      const [from, to] = [new Point(-20, -20, 0), new Point(20, -20, 60)];
      const joining = sheet.getEdges().filter(e => [from, to].every(p => EdgeOps.distancePointToEdge(p, e) < 1e-6));
      expect(joining).toHaveLength(1);
      expect(bucket<Edge>(s, "side-edges")).toContain(joining[0]);
    });

    it.each(["normal", "tangent"] as const)("leaves its first and last ring %s to their planes, as the solid loft does", kind => {
      const surface = loft(ring(0, 80), ring(60, 80)).startCondition(kind).endCondition(kind).surface();
      const solid = loft(ring(0, 80), ring(60, 80)).startCondition(kind).endCondition(kind).new();
      render();

      const sheet = sheetOf(surface);
      const walls = bucket<Face>(solid, "side-faces");
      expect(boxOf([sheet])).toEqual(boxOf(walls));
      expect(area(sheet)).toBeCloseTo(walls.reduce((sum, wall) => sum + area(wall), 0), 4);
      if (kind === "tangent") {
        // Two Ø80 circles 60 apart barrel out to a radius of 55 halfway up.
        expect(boxOf([sheet]).x).toEqual([-55, 55]);
      }
    });

    it("has the solid loft's walls: the same area", () => {
      const surface = loft(roundedRect(0, 60, 30, 5), roundedRect(50, 30, 40, 8)).surface();
      const solid = loft(roundedRect(0, 60, 30, 5), roundedRect(50, 30, 40, 8)).new();
      render();

      const sheet = sheetOf(surface);
      const walls = bucket<Face>(solid, "side-faces");
      expect(sheet.getFaces()).toHaveLength(walls.length);
      expect(area(sheet)).toBeCloseTo(walls.reduce((sum, wall) => sum + area(wall), 0), 6);
    });
  });

  describe("open profiles", () => {
    it("skins two parallel lines into a plane", () => {
      const s = loft(lines(0, [[0, 0], [10, 0]]), lines(30, [[0, 0], [10, 0]])).surface();
      render();

      const sheet = sheetOf(s);
      expect(kindsOf(sheet)).toEqual(["plane"]);
      expect(area(sheet)).toBeCloseTo(300, 6);
      expect(boxOf([sheet])).toEqual({ x: [0, 10], y: [0, 0], z: [0, 30] });
    });

    it("skins two arcs on parallel planes into one face, its rim the two arcs and the two sides between their ends", () => {
      const bottom = halfRing(0, 10);
      const top = halfRing(30, 20);
      const s = loft(bottom, top).surface();
      render();

      const sheet = sheetOf(s);
      expect(sheet.getFaces()).toHaveLength(1);
      expect(area(sheet)).toBeCloseTo(frustum(10, 20, 30) / 2, 6);
      const [start, end, sides] = [bucket<Edge>(s, "start-edges"), bucket<Edge>(s, "end-edges"), bucket<Edge>(s, "side-edges")];
      expect(liesOn(start, bottom)).toBe(true);
      expect(liesOn(end, top)).toBe(true);
      expect(sides.map(side => [side.getFirstPoint(), side.getLastPoint()].map(p => Math.abs(p.y)).every(y => y < 1e-6))).toEqual([true, true]);
      expect(sheet.getBoundaryEdges()).toHaveLength(4);
      expect(new Set(sheet.getBoundaryEdges())).toEqual(new Set([...start, ...end, ...sides]));
    });

    it("passes through every profile, the middle one included", () => {
      const middle = sketch(plane("xy", 20), () => {
        spline([0, 0], [10, 10], [20, 0]);
      }) as unknown as Sketch;
      const s = loft(
        sketch("xy", () => {
          spline([0, 0], [10, 5], [20, 0]);
        }) as never,
        middle,
        sketch(plane("xy", 40), () => {
          spline([0, 0], [10, -5], [20, 0]);
        }) as never,
      ).surface();
      render();

      const sheet = sheetOf(s);
      const curve = CurveOperand.held(middle, "middle")[0];
      expect(farthestFrom(sheet, [curve.getFirstPoint(), EdgeOps.getEdgeMidPoint(curve), curve.getLastPoint()])).toBeLessThan(1e-6);
      expect(boxOf([sheet]).z).toEqual([0, 40]);
    });

    it("does not twist when the profiles are drawn in opposite directions", () => {
      const same = loft(bow(0, 10), bow(30, 20)).surface();
      const opposite = loft(bow(0, 10), bow(30, 20, true)).surface();
      const backFirst = loft(bow(0, 10, true), bow(30, 20)).surface();
      render();

      const sheet = sheetOf(same);
      for (const other of [opposite, backFirst].map(sheetOf)) {
        expect(area(other)).toBeCloseTo(area(sheet), 6);
        expect(boxOf([other])).toEqual(boxOf([sheet]));
        expect(farthestFrom(sheet, other.getEdges().map(e => EdgeOps.getEdgeMidPoint(e)))).toBeLessThan(1e-6);
      }
    });

    it("splits the spans so a line and an arc–line–arc chain make one surface", () => {
      const s = loft(lines(0, [[0, 0], [30, 0]]), sketch(plane("xy", 30), () => {
        arc([0, 0], [10, 0], [5, 0]);
        line([10, 0], [20, 0]);
        arc([20, 0], [30, 0], [25, 0]);
      }) as never).surface();
      render();

      const sheet = sheetOf(s);
      expect(sheet.getFaces()).toHaveLength(3);
      expect(kindsOf(sheet)[1]).toBe("plane");
      expect([bucket(s, "start-edges").length, bucket(s, "end-edges").length, bucket(s, "side-edges").length]).toEqual([3, 3, 4]);
      expect(sheet.getBoundaryEdges()).toHaveLength(8);
    });

    it("takes curve objects: a projected curve and a bridge", () => {
      const box = block(5) as unknown as { endFaces(): SceneObject };
      const projected = project(sketch(plane("xy", 20), () => {
        line([5, 5], [35, 5]);
      }) as never, box.endFaces() as never);
      const ends = sketch(plane("xy", 25), () => {
        const a = line([5, 10], [5, 15]);
        const b = line([35, 15], [35, 10]);
        return { a, b };
      }) as unknown as { geometries: Record<string, Chain> };
      const arch = bridge(ends.geometries.a.end(), ends.geometries.b.start());
      const s = loft(projected as never, arch as never).surface();
      render();

      expect(errorOf(s)).toBeNull();
      const sheet = sheetOf(s);
      expect(boxOf(bucket(s, "start-edges"))).toEqual({ x: [5, 35], y: [5, 5], z: [5, 5] });
      expect(boxOf(bucket(s, "end-edges")).z).toEqual([25, 25]);
      expect(bucket(s, "side-edges")).toHaveLength(2);
      expect(sheet.getBoundaryEdges()).toHaveLength(4);
    });

    it("leaves its first profile normal to its plane, and refuses a tangent takeoff", () => {
      const plain = loft(halfRing(0, 10), halfRing(30, 20)).surface();
      const normal = loft(halfRing(0, 10), halfRing(30, 20)).startCondition("normal").endCondition("normal").surface();
      const tangent = loft(halfRing(0, 10), halfRing(30, 20)).startCondition("tangent").surface();
      const tangentEnd = loft(halfRing(0, 10), halfRing(30, 20)).endCondition("tangent", 2).surface();
      render();

      const sideOf = (s: unknown) => bucket<Edge>(s, "side-edges")[0];
      expect(tangentAt(sideOf(plain), 0).z).toBeLessThan(0.99);
      expect(tangentAt(sideOf(normal), 0).z).toBeCloseTo(1, 6);
      expect(tangentAt(sideOf(normal), 30).z).toBeCloseTo(-1, 6);
      expect(errorOf(tangent)).toBe(refusal(
        "loft: .startCondition('tangent') needs closed profiles.",
        "An open profile has no outward side to leave by: use 'normal', or close the profiles.",
      ));
      expect(errorOf(tangentEnd)).toMatch(/^loft: \.endCondition\('tangent'\) needs closed profiles\./);
    });

    it("refuses a normal takeoff from a profile that lies in no one plane", () => {
      const straight = loft(lines(0, [[0, 0], [10, 0]]), lines(30, [[0, 0], [10, 0]])).startCondition("normal").surface();
      render();

      expect(errorOf(straight)).toBe(refusal(
        "loft: profile 1 is a straight line, which lies in many planes, so .startCondition('normal') has no plane to leave.",
        "Take .startCondition() out, or give a flat profile that is not a straight line.",
      ));
    });

    it("refuses guides and connections", () => {
      const guide = sketch("xz", () => {
        line([10, 0], [20, 30]);
      });
      const guided = loft(halfRing(0, 10), halfRing(30, 20)).guides(guide).surface();
      const connected = loft(halfRing(0, 10), halfRing(30, 20)).connect([10, 0, 0], [20, 0, 30]).surface();
      render();

      expect(errorOf(guided)).toBe(refusal(
        "loft: .guides() needs closed profiles.",
        "Take .guides() out, or close the profiles: open profiles do not take it yet.",
      ));
      expect(errorOf(connected)).toBe(refusal(
        "loft: .connect() needs closed profiles.",
        "Take .connect() out, or close the profiles: open profiles do not take it yet.",
      ));
    });

    it("answers its buckets: the first and last profile, the two sides and the seams, and the rim", () => {
      const s = loft(lines(0, [[0, 0], [10, 0]], [[10, 0], [10, 10]]), lines(30, [[0, 0], [10, 0]], [[10, 0], [10, 10]])).surface();
      const picks = { startEdges: asObject(s.startEdges()), endEdges: asObject(s.endEdges()), sideEdges: asObject(s.sideEdges()), boundaryEdges: asObject(s.boundaryEdges()) };
      Object.values(picks).forEach(addToScene);
      render();

      const sheet = sheetOf(s);
      expect(sheet.getFaces()).toHaveLength(2);
      expect(boxOf(picks.startEdges.getShapes())).toEqual({ x: [0, 10], y: [0, 10], z: [0, 0] });
      expect(boxOf(picks.endEdges.getShapes())).toEqual({ x: [0, 10], y: [0, 10], z: [30, 30] });
      // The two free sides and the seam at the corner, in order along the profiles.
      expect(picks.sideEdges.getShapes().map(side => boxOf([side]))).toEqual([
        { x: [0, 0], y: [0, 0], z: [0, 30] },
        { x: [10, 10], y: [0, 0], z: [0, 30] },
        { x: [10, 10], y: [10, 10], z: [0, 30] },
      ]);
      expect(picks.boundaryEdges.getShapes()).toEqual(sheet.getBoundaryEdges());
      expect(picks.boundaryEdges.getShapes()).toHaveLength(6);
    });
  });

  describe("the profiles", () => {
    it("takes a named sketch, one entity of a sketch, a curve, a feature's edges and an edge selection", () => {
      const drawn = sketch(plane("xy", 30), () => {
        const c = circle([0, 0], 30);
        line([40, 0], [50, 0]);
        return { c };
      }) as unknown as Sketch & { geometries: Record<string, Chain> };
      const box = block() as unknown as { endEdges(...args: number[]): SceneObject };
      const rim = select(edge().onPlane("xy", 10));
      const ofEntity = loft(box.endEdges() as never, drawn.geometries.c).surface();
      const ofCurve = loft(rim as never, curve(ring(40, 30)) as never).surface();
      render();

      expect([ofEntity, ofCurve].map(errorOf)).toEqual([null, null]);
      expect(boxOf(sheetsOf(ofEntity)).z).toEqual([10, 30]);
      expect(boxOf(sheetsOf(ofCurve)).z).toEqual([10, 40]);
      // The block's top rim is four lines: the circle is split to match them.
      expect(sheetOf(ofEntity).getFaces()).toHaveLength(4);
    });

    it("refuses a profile of separate curves, an empty one, a face profile and a fork, naming the profile", () => {
      const two = sketch(plane("xy", 30), () => {
        circle([0, 0], 20);
        circle([40, 0], 20);
      });
      const separate = loft(ring(0, 40), two as never).surface();
      const empty = loft(ring(0, 40), sketch(plane("xy", 30), () => {}) as never).surface();
      block();
      const ofFaces = loft(select(face().onPlane("xy", 10)) as never, ring(40, 30)).surface();
      const forked = loft(ring(0, 40), sketch(plane("xy", 30), () => {
        line([0, 0], [10, 0]);
        line([10, 0], [20, 0]);
        line([10, 0], [10, 10]);
      }) as never).surface();
      render();

      expect(errorOf(separate)).toBe(refusal(
        "loft: profile 2 is 2 separate curves, not one connected curve.",
        "Make each piece start where the previous one ends, or pass a single connected curve.",
      ));
      // As for a solid: a profile that holds nothing at all is refused before it is read.
      expect(errorOf(empty)).toBe(refusal(
        "loft: profile 2 (sketch) has no shapes.",
        "Make sure the upstream operation produced geometry.",
      ));
      expect(errorOf(ofFaces)).toBe(refusal(
        "loft: .surface() lofts curves; profile 1 is a face selection.",
        "Pick its edges, for example edge().boundaryOf(…).",
      ));
      expect(errorOf(forked)).toMatch(/^loft: profile 2 branches at \(10, 0, 30\); a curve cannot fork\./);
    });

    it("refuses open and closed profiles together", () => {
      const s = loft(ring(0, 40), ring(20, 40), sketch(plane("xy", 40), () => {
        line([0, 0], [10, 0]);
      }) as never).surface();
      render();

      expect(errorOf(s)).toBe(refusal(
        "loft: profiles 1 and 3 differ: one is open, the other closed.",
        "Give profiles that are all closed or all open.",
      ));
    });

    it("refuses fewer than two profiles, as a solid does", () => {
      expect(() => loft(ring(0, 40)).surface()).toThrow("Loft requires at least two profiles.");
    });
  });

  describe("LoftOps.loftSurface", () => {
    it("answers one surface with its edges by where they lie, as the surface's own, each list along the sections", () => {
      const a = square(0, 40);
      const b = square(30, 20);
      render();

      const wires = [a, b].map(s => CurveOperand.wire(s, "profile"));
      const parts = LoftOps.loftSurface(wires);
      try {
        expect(parts.sheets).toHaveLength(1);
        const own = parts.sheets[0].getEdges();
        expect([parts.startEdges.length, parts.endEdges.length, parts.sideEdges.length]).toEqual([4, 4, 4]);
        expect([...parts.startEdges, ...parts.endEdges, ...parts.sideEdges].every(part => own.includes(part))).toBe(true);
        expect(boxOf(parts.startEdges).z).toEqual([0, 0]);
        expect(boxOf(parts.endEdges).z).toEqual([30, 30]);
        // Start edge i and end edge i bound the same face.
        const sheet = parts.sheets[0];
        parts.startEdges.forEach((start, i) => {
          const faces = sheet.getFacesOfEdge(start);
          expect(faces).toHaveLength(1);
          expect(sheet.getFacesOfEdge(parts.endEdges[i])).toEqual(faces);
        });
      } finally {
        SweptSurface.dispose(parts);
        wires.forEach(wire => wire.dispose());
      }
    });
  });

  describe("its buckets", () => {
    it("answers every face, the first and last profile, the seams, and the rim", () => {
      const s = loft(square(0, 40), square(30, 20)).surface();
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
      expect(picks.startEdges.getShapes()).toHaveLength(4);
      expect(boxOf(picks.startEdges.getShapes())).toEqual({ x: [-20, 20], y: [-20, 20], z: [0, 0] });
      expect(picks.endEdges.getShapes()).toHaveLength(4);
      expect(boxOf(picks.endEdges.getShapes())).toEqual({ x: [-10, 10], y: [-10, 10], z: [30, 30] });
      // One seam per corner, running from the first square to the second.
      expect(picks.sideEdges.getShapes()).toHaveLength(4);
      expect(picks.sideEdges.getShapes().every(side => boxOf([side]).z.join() === "0,30")).toBe(true);
      expect(picks.boundaryEdges.getShapes()).toEqual(sheet.getBoundaryEdges());
      expect(picks.boundaryEdges.getShapes()).toHaveLength(8);
      expect(picks.secondFace.getShapes()).toEqual([sheet.getFaces()[1]]);
      const listed = [...bucket<Edge>(s, "start-edges"), ...bucket<Edge>(s, "end-edges"), ...bucket<Edge>(s, "side-edges")];
      expect(new Set(listed).size).toBe(12);
      expect(sheet.getEdges().every(own => listed.includes(own))).toBe(true);
    });

    it("hides the seam of a smooth closed wall: no side edge", () => {
      const s = loft(ring(0, 40), ring(30, 40)).surface();
      render();

      expect([bucket(s, "start-edges").length, bucket(s, "end-edges").length, bucket(s, "side-edges").length]).toEqual([1, 1, 0]);
      expect(bucket(s, "boundary-edges")).toHaveLength(2);
    });

    it("records the surface's faces and edges as the feature's additions", () => {
      const s = asObject(loft(square(0, 40), square(30, 20)).surface());
      render();

      expect(s.getAddedFaces()).toHaveLength(4);
      expect(s.getAddedEdges()).toHaveLength(12);
    });

    it("offers faces() and boundaryEdges() for a surface only", () => {
      const solid = loft(ring(0, 40), ring(30, 40)).new() as unknown as Loft;
      const surface = asObject(loft(ring(0, 40), ring(30, 40)).surface());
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
      ["drill", s => s.drill(false)],
      ["region", s => s.region("a")],
    ];
    const placing: [string, (s: Chain) => Chain][] = [
      ["add", s => s.add()],
      ["remove", s => s.remove()],
      ["scope", s => s.scope("none")],
    ];

    it.each(shaping)("refuses .%s(), before or after .surface()", (call, chain) => {
      const after = chain(loft(ring(0, 40), ring(30, 40)).surface());
      const before = (chain(loft(ring(0, 40), ring(30, 40))) as Chain).surface();
      render();

      const text = refusal(`loft: .${call}() does not apply to a surface.`, `Take .${call}() out, or take .surface() out to make a solid.`);
      expect([errorOf(after), errorOf(before)]).toEqual([text, text]);
      expect(sheetsOf(after)).toHaveLength(0);
    });

    it.each(placing)("refuses .%s(): a surface is always a body of its own", (call, chain) => {
      const s = chain(loft(ring(0, 40), ring(30, 40)).surface());
      render();

      expect(errorOf(s)).toBe(`loft: a surface is always a separate body; remove .${call}().`);
    });

    it("takes .new(), which changes nothing a surface is", () => {
      const s = (loft(ring(0, 40), ring(30, 40)).surface() as Chain).new();
      render();

      expect(errorOf(s)).toBeNull();
    });
  });

  describe("a solid", () => {
    it("refuses an open profile, naming it, with what to do about it", () => {
      const open = loft(ring(0, 40), sketch(plane("xy", 30), () => {
        arc([20, 0], [-20, 0], [0, 0]);
      }) as never);
      render();

      expect(errorOf(open)).toBe(refusal(
        "loft: profile 2 is open, so it encloses nothing to fill.",
        "Close the profile, use .thin(t) for a wall, or .surface() for a surface.",
      ));
      expect(asObject(open).getShapes()).toHaveLength(0);
    });

    it("refuses edges, which hold no face, pointing to .surface()", () => {
      const box = block() as unknown as { endEdges(): SceneObject };
      const s = loft(box.endEdges() as never, ring(30, 40));
      render();

      expect(errorOf(s)).toBe(refusal(
        "loft: the source has no face to loft.",
        "Give a sketch or planar faces, or add .surface() to loft its curves as a surface.",
      ));
    });
  });

  describe("in the scene", () => {
    it("stands on its own: a solid in its way is neither fused with nor cut", () => {
      const box = block(10);
      const s = loft(ring(0, 20), ring(30, 20)).surface();
      render();

      const solids = asObject(box).getShapes();
      expect(solids).toHaveLength(1);
      expect((solids[0] as Solid).getFaces()).toHaveLength(6);
      expect(area(sheetOf(s))).toBeCloseTo(Math.PI * 20 * 30, 6);
    });

    it("hides its profiles and its guide and leaves them readable: a second loft takes them again", () => {
      const a = ring(0, 80);
      const b = ring(60, 80);
      const guide = sketch("xz", () => {
        line([40, 0], [40, 60]);
      }) as unknown as Sketch;
      const first = loft(a, b).guides(guide).surface();
      const second = loft(a, b).surface();
      const scene = render();

      expect([first, second].map(errorOf)).toEqual([null, null]);
      expectDisplayConsumed(scene, a);
      expectDisplayConsumed(scene, b);
      expectDisplayConsumed(scene, guide);
    });

    it("is repeated as a surface, with its buckets", () => {
      const s = loft(square(0, 40), square(30, 20)).surface();
      const copies = repeat("linear", "z", { count: 2, offset: 50 }, s) as unknown as RepeatBase;
      const copiedRim = asObject((copies.instance(1) as Chain).boundaryEdges());
      const copiedEnd = asObject(copies.instance(1).endEdges(0));
      addToScene(copiedRim);
      addToScene(copiedEnd);
      render();

      const [copy] = copies.getInstanceRoots(1);
      expect(copy).toBeInstanceOf(Loft);
      expect((copy as Loft).isSurface()).toBe(true);
      const sheet = sheetOf(copy);
      expect(boxOf([sheet]).z).toEqual([50, 80]);
      expect(bucket(copy, "side-faces")).toEqual(sheet.getFaces());
      expect([bucket(copy, "start-edges").length, bucket(copy, "end-edges").length, bucket(copy, "side-edges").length]).toEqual([4, 4, 4]);
      expect(bucket(copy, "boundary-edges")).toEqual(sheet.getBoundaryEdges());
      expect(copiedRim.getShapes()).toEqual(sheet.getBoundaryEdges());
      expect(copiedEnd.getShapes()).toEqual([bucket<Edge>(copy, "end-edges")[0]]);
    });
  });

  describe("what carries the flag", () => {
    it("is carried by createCopy, compareTo and serialize", () => {
      const a = ring(0, 40);
      const b = ring(30, 40);
      expectOptionsCarried(() => new Loft(a, b), {
        surface: l => l.surface(),
      });

      expect(new Loft(a, b).surface().serialize()).toMatchObject({ surface: true });
      expect(new Loft(a, b).serialize().surface).toBeUndefined();
      expect(new Loft(a, b).surface().isSurface()).toBe(true);
    });

    it("compares the calls a surface refuses by, since they can leave the state as it was", () => {
      const a = ring(0, 40);
      const b = ring(30, 40);
      const make = () => new Loft(a, b).surface();

      expect(make().compareTo(make())).toBe(true);
      expect(make().add().compareTo(make())).toBe(false);
      expect(make().add().compareTo(make().add())).toBe(true);
      expect([...(make().add().createCopy(new Map()) as Loft).solidCalls()]).toEqual(["add"]);
    });

    it("rebuilds when .surface() is added to a statement, and when it is taken out", () => {
      const build = (surface: boolean) => {
        const l = loft(ring(0, 40), ring(30, 40)).new() as Chain;
        return surface ? l.surface() : l;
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
    it("draws the surface the build makes, as a body of kind surface, and does not read the operation", () => {
      const a = located(square(0, 40), 2);
      const b = located(square(30, 20), 3);
      const s = located(loft(a, b).surface(), 4);
      const scene = render() as Scene;
      expect(errorOf(s)).toBeNull();

      const preview = ghost(scene, { surface: true });
      expect(preview).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
      expect(preview.ok && preview.solids).toHaveLength(1);
      expectNear(ghostBox(preview), boxOf(sheetsOf(s)));
      for (const op of ["add", "remove", "new"] as const) {
        expect(ghostBox(ghost(scene, { surface: true, op }))).toEqual(ghostBox(preview));
      }
    });

    it("reads guides, connections and conditions as the build does", () => {
      located(ring(0, 80), 2);
      located(ring(60, 80), 3);
      located(sketch("xz", () => {
        bezier([40, 0], [65, 30], [40, 60]);
      }), 4);
      const scene = render() as Scene;

      expectNear(ghostBox(ghost(scene, { surface: true })), { x: [-40, 40], y: [-40, 40], z: [0, 60] });
      expect(ghostBox(ghost(scene, { surface: true, guides: [{ filePath: FILE, line: 4 }] })).x[1]).toBeGreaterThan(46);
      const barrel = ghost(scene, { surface: true, startCondition: { type: "tangent", magnitude: 1 }, endCondition: { type: "tangent", magnitude: 1 } });
      expectNear(ghostBox(barrel), { x: [-55, 55], y: [-55, 55], z: [0, 60] });
    });

    it("reads a profile by its statement — a sketch, a curve — or as picked edges", () => {
      located(ring(20, 30), 2);
      located(curve(located(ring(30, 30), 5)), 6);
      const box = located(block(10), 8);
      const scene = render() as Scene;

      const ofCurve = ghost(scene, { surface: true, profiles: [{ kind: "sketch", filePath: FILE, line: 2 }, { kind: "sketch", filePath: FILE, line: 6 }] });
      expect(ghostBox(ofCurve).z).toEqual([20, 30]);

      const rim = [
        edgeAt(box, [0, 0, 10], [40, 0, 10]), edgeAt(box, [40, 0, 10], [40, 20, 10]),
        edgeAt(box, [40, 20, 10], [0, 20, 10]), edgeAt(box, [0, 20, 10], [0, 0, 10]),
      ];
      const ofEdges = ghost(scene, { surface: true, profiles: [{ kind: "edges", entities: rim }, { kind: "sketch", filePath: FILE, line: 2 }] });
      expect(ofEdges).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
      expect(ghostBox(ofEdges).z).toEqual([10, 20]);
    });

    it("shows nothing for what the scene no longer holds, nor for fewer than two profiles", () => {
      located(ring(0, 40), 2);
      located(ring(30, 40), 3);
      const scene = render() as Scene;

      const lost = { ok: false, reason: "Those picks are not in the rendered scene." };
      expect(ghost(scene, { surface: true, profiles: [{ kind: "sketch", filePath: FILE, line: 2 }, { kind: "sketch", filePath: FILE, line: 9 }] })).toEqual(lost);
      expect(ghost(scene, { surface: true, profiles: [{ kind: "sketch", filePath: FILE, line: 2 }, { kind: "edges", entities: [{ shapeId: "gone", index: 0 }] }] })).toEqual(lost);
      expect(ghost(scene, { surface: true, guides: [{ filePath: FILE, line: 9 }] })).toEqual(lost);
      expect(ghost(scene, { surface: true, profiles: [{ kind: "sketch", filePath: FILE, line: 2 }] })).toEqual({ ok: true, solids: [] });
    });

    it("says what the build refuses, marked for the dialog to show", () => {
      located(ring(0, 40), 2);
      located(ring(30, 40), 3);
      located(sketch(plane("xy", 40), () => {
        line([0, 0], [10, 0]);
      }), 4);
      located(sketch(plane("xy", 40), () => {}), 5);
      const box = located(block(), 7);
      const scene = render() as Scene;
      const said = (reason: string) => ({ ok: false, reason, surface: true });
      const top = edgeAt(box, [0, 0, 10], [40, 0, 10]);

      expect(ghost(scene, { surface: true, thin: [1] })).toEqual(said("loft: .thin() does not apply to a surface."));
      expect(ghost(scene, { surface: true, profiles: [...LOFT_REQUEST.profiles, { kind: "sketch", filePath: FILE, line: 4 }] }))
        .toEqual(said("loft: profiles 1 and 3 differ: one is open, the other closed."));
      expect(ghost(scene, { surface: true, profiles: [{ kind: "sketch", filePath: FILE, line: 2 }, { kind: "sketch", filePath: FILE, line: 5 }] }))
        .toEqual(said("loft: profile 2 has no curves to loft."));
      expect(ghost(scene, { surface: true, profiles: [{ kind: "faces", entities: [top] }, { kind: "sketch", filePath: FILE, line: 2 }] }))
        .toEqual(said("loft: .surface() lofts curves; profile 1 is a face selection."));
    });

    it("draws a loft of open profiles, and refuses a guide for them in the build's words", () => {
      located(halfRing(0, 10), 2);
      located(halfRing(30, 20), 3);
      located(sketch("xz", () => {
        line([10, 0], [20, 30]);
      }), 4);
      const scene = render() as Scene;

      const open = ghost(scene, { surface: true });
      expect(open).toMatchObject({ ok: true, solids: [{ kind: "surface" }] });
      expectNear(ghostBox(open), { x: [-20, 20], y: [0, 20], z: [0, 30] });
      expect(ghost(scene, { surface: true, guides: [{ filePath: FILE, line: 4 }] }))
        .toEqual({ ok: false, surface: true, reason: "loft: .guides() needs closed profiles." });
    });

    it("says an open profile is open when a solid is asked for, and that edges have no face to loft", () => {
      located(ring(0, 40), 2);
      located(sketch(plane("xy", 30), () => {
        arc([20, 0], [-20, 0], [0, 0]);
      }), 3);
      located(ring(60, 40), 4);
      const box = located(block(), 6);
      const scene = render() as Scene;

      expect(ghost(scene, {})).toEqual({ ok: false, surface: true, reason: "loft: profile 2 is open, so it encloses nothing to fill." });
      const closed = ghost(scene, { profiles: [{ kind: "sketch", filePath: FILE, line: 2 }, { kind: "sketch", filePath: FILE, line: 4 }] });
      expect(closed.ok && closed.solids).toHaveLength(1);
      expect(closed.ok && closed.solids[0].kind).toBeUndefined();

      const top = edgeAt(box, [0, 0, 10], [40, 0, 10]);
      expect(ghost(scene, { profiles: [{ kind: "edges", entities: [top] }, { kind: "sketch", filePath: FILE, line: 2 }] }))
        .toEqual({ ok: false, surface: true, reason: "loft: the source has no face to loft." });
    });

    it("still reads the profiles and the guide of the surface being edited, which hid them", () => {
      const a = located(ring(0, 80), 2);
      const b = located(ring(60, 80), 3);
      const guide = located(sketch("xz", () => {
        bezier([40, 0], [65, 30], [40, 60]);
      }), 4);
      located(loft(a, b).guides(guide as never).surface(), 5);
      const scene = render() as Scene;

      expect(ghostBox(ghost(scene, { surface: true, guides: [{ filePath: FILE, line: 4 }] })).x[1]).toBeGreaterThan(46);
    });

    it("skins the profiles of a build and of a preview by one call", () => {
      const a = square(0, 40);
      const b = ring(30, 30);
      render();

      const ofSources = LoftSurface.of([{ sources: [a] }, { sources: [b] }]);
      const ofEdges = LoftSurface.of([{ sources: [], picked: CurveOperand.held(a, "a") }, { sources: [b] }]);
      try {
        expect(boxOf(ofEdges.sheets)).toEqual(boxOf(ofSources.sheets));
        expect(boxOf(ofSources.startEdges).z).toEqual([0, 0]);
        expect(boxOf(ofSources.endEdges).z).toEqual([30, 30]);
      } finally {
        SweptSurface.dispose(ofSources);
        SweptSurface.dispose(ofEdges);
      }
    });
  });

  describe("its edit dialog's sources", () => {
    const sourcesOf = (scene: Scene, feature: unknown, line: number) =>
      resolveFeatureSources(scene, { index: scene.getAllSceneObjects().indexOf(asObject(feature)), type: "loft", line, column: 0 });

    it("reports a sketch and a curve by their statement, edges as entities on the solids and surfaces", () => {
      const a = located(ring(20, 30), 2);
      const c = located(curve(located(ring(30, 30), 3)), 4);
      const ofCurve = located(loft(a, c as never).surface(), 5);
      const box = located(block(10), 7) as unknown as { endEdges(): SceneObject };
      const ofEdges = located(loft(box.endEdges() as never, a).surface(), 9);
      const scene = render() as Scene;
      expect([ofCurve, ofEdges].map(errorOf)).toEqual([null, null]);

      const bySketch = { kind: "sketch", filePath: FILE, line: 2, column: 0 };
      const byCurve = { kind: "sketch", filePath: FILE, line: 4, column: 0 };
      expect(sourcesOf(scene, ofCurve, 5)).toMatchObject({ ok: true, feature: "loft", profiles: [bySketch, byCurve], guides: [] });
      const edges = sourcesOf(scene, ofEdges, 9);
      expect(edges).toMatchObject({ ok: true, feature: "loft", profiles: [{ kind: "entities" }, bySketch] });
      if (edges.ok && edges.feature === "loft" && edges.profiles[0].kind === "entities") {
        expect(edges.profiles[0].entities).toHaveLength(4);
        expect(edges.profiles[0].entities.every(entity => entity.sub.type === "edge" && entity.shapeId === asObject(box).getShapes()[0].id)).toBe(true);
      }
    });
  });

  describe("picks on it", () => {
    it("writes a face as a side face, and an edge by where it lies", () => {
      const a = located(square(0, 40), 2);
      const b = located(square(30, 20), 3);
      const s = located(loft(a, b).surface(), 4);
      const scene = render() as Scene;
      const sheet = sheetOf(s);
      const edges = sheet.getIndexedShapes("edge") as Edge[];
      const indexOf = (key: string, at = 0) => edges.indexOf(bucket<Edge>(s, key)[at]);
      const accessorOf = (sub: { type: "face" | "edge"; index: number }) =>
        explainSelection(scene, [{ shapeId: sheet.id, sub }]).picks[0].producer?.accessor;

      expect(sheet.getFaces().map((_, index) => accessorOf({ type: "face", index }))).toEqual(Array(4).fill("sideFaces"));
      expect(accessorOf({ type: "edge", index: indexOf("start-edges") })).toBe("startEdges");
      expect(accessorOf({ type: "edge", index: indexOf("end-edges") })).toBe("endEdges");
      expect(accessorOf({ type: "edge", index: indexOf("side-edges") })).toBe("sideEdges");
      expect(edges.map((_, index) => accessorOf({ type: "edge", index }))).not.toContain(undefined);
    });

    it("gives a tool that takes its edges a selector that resolves to the edge picked", () => {
      const a = located(square(0, 40), 2);
      const b = located(square(30, 20), 3);
      const s = located(loft(a, b).surface(), 4);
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
