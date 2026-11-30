import { afterEach, describe, expect, it } from "vitest";
import { setupOC } from "../setup.js";
import { getOC } from "../../oc/init.js";
import { FillOps, type FillOrder, type FillRequest, type FillResult } from "../../oc/fill-ops.js";
import { EdgeOps } from "../../oc/edge-ops.js";
import { Geometry } from "../../oc/geometry.js";
import { ShapeProps } from "../../oc/props.js";
import { ShapeValidator } from "../../oc/shape-validator.js";
import { SurfaceClassifier } from "../../oc/surface-classifier.js";
import { WireOps } from "../../oc/wire-ops.js";
import { CurveOperand } from "../../helpers/curve-operand.js";
import { Edge } from "../../common/edge.js";
import { Face } from "../../common/face.js";
import type { Sheet } from "../../common/sheet.js";
import { Point } from "../../math/point.js";
import { Vector3d } from "../../math/vector3d.js";
import { continuityAt } from "../helpers/continuity.js";
import { TestSheets, coneWall, cylinderWall } from "../helpers/sheets.js";

const owned: { dispose(): void }[] = [];
function keep<T extends { dispose(): void }>(item: T): T {
  owned.push(item);
  return item;
}
afterEach(() => {
  for (const item of owned.reverse()) item.dispose();
  owned.length = 0;
});

const P = (x: number, y: number, z: number) => new Point(x, y, z);
const line = (from: Point, to: Point) => keep(EdgeOps.makeLineEdge(from, to));
/** An arc from `from` through `via` to `to`. */
function arc(from: Point, via: Point, to: Point): Edge {
  const curve = Geometry.makeArcThreePoints(from, via, to);
  try {
    return keep(Geometry.makeEdgeFromCurve(curve));
  } finally {
    curve.delete();
  }
}
/** The lines joining `points` in turn and back to the first. */
const polygon = (points: Point[]) => points.map((point, i) => line(point, points[(i + 1) % points.length]));

type Support = { edge: Edge; face: Face; order: FillOrder };

/** A request for the loop the edges close into, read as a boundary is (`CurveOperand`). */
function request(edges: Edge[], extras: { supports?: Support[]; guidePoints?: Point[]; guideCurves?: Edge[] } = {}): FillRequest {
  const loop = CurveOperand.loopEdgesAsGiven([edges], "fill");
  return {
    edges: loop.steps.map(step => {
      const support = extras.supports?.find(given => given.edge === step.edge);
      return support ? { ...step, support: { face: support.face, order: support.order } } : step;
    }),
    tolerance: loop.tolerance,
    guidePoints: extras.guidePoints ?? [],
    guideCurves: extras.guideCurves ?? [],
  };
}

function fill(...args: Parameters<typeof request>): FillResult {
  const result = FillOps.fill(request(...args));
  keep(result.face);
  return result;
}

const area = (face: Face) => ShapeProps.getProperties(face.getShape()).surfaceAreaMm2;
const kindOf = (face: Face) => SurfaceClassifier.classify(face).kind;
const findings = (face: Face) => ShapeValidator.validate(face.getShape(), "sheet").findings;
const distanceTo = (face: Face, point: Point) => EdgeOps.distancePointToShapeRaw(point, face.getShape());
/** The position error a build accepts without a warning. */
const TOLERANCE = 1e-3;

/** The rim edge of `sheet` lying at height `z`. */
const rimAt = (sheet: Sheet, z: number) => sheet.getBoundaryEdges()
  .find(edge => Math.abs(edge.getFirstPoint().z - z) < 1e-6 && Math.abs(edge.getLastPoint().z - z) < 1e-6)!;

/**
 * A gap in a pipe of radius 10: two walls through `sweep`, one up to
 * z = 30 and one from z = 40, and the two straight sides that close the
 * gap between their rims. The surface that fills it best is the pipe.
 */
function pipeGap(sweep: number) {
  const low = keep(cylinderWall(10, 30, sweep));
  const high = keep(cylinderWall(10, 30, sweep, 40));
  const on = (angle: number, z: number) => P(10 * Math.cos(angle), 10 * Math.sin(angle), z);
  const [lowRim, highRim] = [rimAt(low, 30), rimAt(high, 40)];
  const edges = [lowRim, line(on(0, 30), on(0, 40)), highRim, line(on(sweep, 40), on(sweep, 30))];
  const supports = (order: FillOrder): Support[] => [
    { edge: lowRim, face: low.getFaces()[0], order },
    { edge: highRim, face: high.getFaces()[0], order },
  ];
  /** Points along both rims, away from the corners. */
  const samples = [0.1, 0.3, 0.5, 0.7, 0.9].flatMap(share => [
    { point: on(sweep * share, 30), wall: low.getFaces()[0] },
    { point: on(sweep * share, 40), wall: high.getFaces()[0] },
  ]);
  return { edges, supports, samples, sweep, middle: on(sweep / 2, 35) };
}

describe("FillOps", () => {
  setupOC();

  describe("a flat loop", () => {
    it("fills a rectangle of four lines with an exact plane of its area", () => {
      const { face, positionError, tangentError, curvatureError } = fill(polygon([P(0, 0, 5), P(20, 0, 5), P(20, 10, 5), P(0, 10, 5)]));
      expect(kindOf(face)).toBe("plane");
      // An exact plane the kernel stores as one, not a fitted surface that happens to be flat.
      expect(SurfaceClassifier.classify(face).recovered).toBeFalsy();
      expect(area(face)).toBeCloseTo(200, 9);
      expect(findings(face)).toEqual([]);
      expect(positionError).toBe(0);
      expect(tangentError).toBeUndefined();
      expect(curvatureError).toBeUndefined();
    });

    it("fills a circle with a planar disc", () => {
      const circle = Geometry.makeCircle(P(0, 0, 0), 10, new Vector3d(0, 0, 1));
      const edge = keep(Geometry.makeEdgeFromCircle(circle));
      circle.delete();
      const { face } = fill([edge]);
      expect(kindOf(face)).toBe("plane");
      expect(area(face)).toBeCloseTo(Math.PI * 100, 6);
      expect(face.getEdges()).toHaveLength(1);
    });

    it("fills a loop on a tilted plane, and one whose ends only nearly meet", () => {
      const tilted = fill(polygon([P(0, 0, 0), P(10, 0, 10), P(10, 10, 10), P(0, 10, 0)]));
      expect(kindOf(tilted.face)).toBe("plane");
      expect(area(tilted.face)).toBeCloseTo(100 * Math.SQRT2, 9);

      const nearly = fill([
        line(P(0, 0, 0), P(100, 0, 0)), line(P(100, 0, 0), P(100, 100, 0)),
        line(P(100, 100, 0), P(0, 100, 0)), line(P(0, 100, 0), P(0, 0.01, 0)),
      ]);
      expect(kindOf(nearly.face)).toBe("plane");
      expect(findings(nearly.face)).toEqual([]);
      expect(area(nearly.face)).toBeCloseTo(10000, 0);
    });

    it("caps the opening of an open box with a flat face at position continuity", () => {
      const box = keep(TestSheets.openBox(20, 10, 8));
      const rim = box.getBoundaryEdges();
      const { face } = fill(rim);
      expect(kindOf(face)).toBe("plane");
      expect(area(face)).toBeCloseTo(200, 9);
      expect(face.center().z).toBeCloseTo(8, 9);
      // A face of its own: none of its edges is an edge of the box.
      expect(face.getEdges().some(edge => rim.some(source => source.isSame(edge)))).toBe(false);
    });
  });

  describe("a loop that leaves every plane", () => {
    it("fits four curves, two arcs and two lines, with one sound face whose rim is the four curves", () => {
      const quarter = (z: number) => [P(10, 0, z), P(10 * Math.SQRT1_2, 10 * Math.SQRT1_2, z), P(0, 10, z)] as const;
      const [a, b] = [quarter(0), quarter(10)];
      const edges = [arc(a[0], a[1], a[2]), line(a[2], b[2]), arc(b[2], b[1], b[0]), line(b[0], a[0])];
      const { face, positionError } = fill(edges);

      expect(findings(face)).toEqual([]);
      expect(face.getEdges()).toHaveLength(4);
      expect(kindOf(face)).not.toBe("plane");
      expect(positionError).toBeLessThan(TOLERANCE);
      // Every source curve lies on the face: its middle is on it.
      for (const edge of edges) {
        expect(distanceTo(face, EdgeOps.getEdgeMidPoint(edge))).toBeLessThan(TOLERANCE);
      }
      // Between the flat chord rectangle (141.4) and a little over the quarter pipe (157.1).
      expect(area(face)).toBeGreaterThan(145);
      expect(area(face)).toBeLessThan(160);
    });

    it("fits three curves and five", () => {
      const [a, b, c] = [P(0, 0, 0), P(20, 0, 0), P(10, 15, 8)];
      const three = fill([arc(a, P(10, -3, 2), b), line(b, c), arc(c, P(3, 8, 6), a)]);
      expect(findings(three.face)).toEqual([]);
      expect(three.face.getEdges()).toHaveLength(3);
      expect(three.positionError).toBeLessThan(TOLERANCE);

      const five = fill(polygon([P(0, 0, 0), P(20, 0, 2), P(26, 14, 0), P(10, 24, 3), P(-6, 14, 0)]));
      expect(findings(five.face)).toEqual([]);
      expect(five.face.getEdges()).toHaveLength(5);
      expect(five.positionError).toBeLessThan(TOLERANCE);
    });
  });

  describe("continuity with the faces beside the boundary", () => {
    it("meets both walls of a gap in a pipe tangentially, as the kernel's local analysis measures it", () => {
      const gap = pipeGap(Math.PI / 3);
      const flat = fill(gap.edges);
      const tangent = fill(gap.edges, { supports: gap.supports("g1") });

      expect(findings(tangent.face)).toEqual([]);
      expect(tangent.positionError).toBeLessThan(TOLERANCE);
      expect(tangent.tangentError).toBeLessThan(1e-3);
      expect(tangent.curvatureError).toBeUndefined();
      for (const { point, wall } of gap.samples) {
        expect(continuityAt(tangent.face, wall, point).g1).toBe(true);
      }
      // At position only the fill creases against the walls: the same analysis says so.
      expect(gap.samples.some(({ point, wall }) => !continuityAt(flat.face, wall, point).g1)).toBe(true);
      expect(flat.tangentError).toBeUndefined();
    });

    it("meets them with their curvature too, and then is the pipe to within 0.01", () => {
      const gap = pipeGap(Math.PI / 3);
      const curved = fill(gap.edges, { supports: gap.supports("g2") });

      expect(findings(curved.face)).toEqual([]);
      expect(curved.positionError).toBeLessThan(TOLERANCE);
      expect(curved.tangentError).toBeLessThan(1e-3);
      expect(curved.curvatureError).toBeLessThan(1e-3);
      for (const { point, wall } of gap.samples) {
        const met = continuityAt(curved.face, wall, point);
        expect(met.g1).toBe(true);
        expect(met.g2).toBe(true);
      }
      // A tangent fill does not match the walls' curvature; the curved one does.
      const tangent = fill(gap.edges, { supports: gap.supports("g1") });
      expect(gap.samples.every(({ point, wall }) => continuityAt(tangent.face, wall, point).g2)).toBe(false);
      expect(distanceTo(curved.face, gap.middle)).toBeLessThan(0.01);
      expect(area(curved.face)).toBeCloseTo(10 * gap.sweep * 10, 1);
    });

    it("reports a curvature it did not reach: across a quarter of a pipe the fill is tangent only", () => {
      const gap = pipeGap(Math.PI / 2);
      const { face, tangentError, curvatureError } = fill(gap.edges, { supports: gap.supports("g2") });
      expect(findings(face)).toEqual([]);
      expect(tangentError).toBeLessThan(1e-3);
      // Half the pipe's curvature of 0.1 is missed, and the result says so.
      expect(curvatureError).toBeGreaterThan(0.04);
      expect(gap.samples.every(({ point, wall }) => continuityAt(face, wall, point).g1)).toBe(true);
      expect(gap.samples.some(({ point, wall }) => !continuityAt(face, wall, point).g2)).toBe(true);
    });

    it("caps the end of a tube tangentially with a dome: its wall stands square to the opening, and the fit starts from a surface that rises with it", () => {
      const tube = keep(cylinderWall(10, 30, 2 * Math.PI));
      const wall = tube.getFaces()[0];
      const on = (angle: number, z: number) => P(10 * Math.cos(angle), 10 * Math.sin(angle), z);
      for (const [z, apex] of [[30, 40], [0, -10]]) {
        const rim = rimAt(tube, z);
        const { face, positionError, tangentError } = fill([rim], { supports: [{ edge: rim, face: wall, order: "g1" }] });
        expect(findings(face)).toEqual([]);
        expect(positionError).toBeLessThan(TOLERANCE);
        // Started from the plane of the rim, the kernel hands back the flat disc, 1.5708 rad off.
        expect(tangentError).toBeLessThan(1e-3);
        for (const angle of [0.5, 2, 3.5, 5]) {
          expect(continuityAt(face, wall, on(angle, z)).g1).toBe(true);
        }
        // Out of the tube, not back into it: close to a hemisphere (area 628.3) with its top 10 from the rim.
        expect(distanceTo(face, P(0, 0, apex))).toBeLessThan(0.1);
        expect(area(face)).toBeGreaterThan(620);
        expect(area(face)).toBeLessThan(680);
      }
    });

    it("caps the end of a tube with curvature asked: curvature met, the tangent 0.7° off and told", () => {
      const tube = keep(cylinderWall(10, 30, 2 * Math.PI));
      const rim = rimAt(tube, 30);
      const { face, positionError, tangentError, curvatureError } = fill([rim], { supports: [{ edge: rim, face: tube.getFaces()[0], order: "g2" }] });
      expect(findings(face)).toEqual([]);
      expect(positionError).toBeLessThan(TOLERANCE);
      // Measured: 1.22e-2 rad and 1.43e-3 per mm.
      expect(tangentError).toBeGreaterThan(0.01);
      expect(tangentError).toBeLessThan(0.02);
      expect(curvatureError).toBeLessThan(2e-3);
    });

    it.each([[15, 0.966], [10, 0.985], [1, 0.9998]])("is tangent to a cone's wall %d° off the axis at its narrow end (lean %d), on either side of where the start changes", semiAngle => {
      const cone = keep(coneWall(10, 10, semiAngle * Math.PI / 180));
      const rim = rimAt(cone, 10);
      const { face, positionError, tangentError } = fill([rim], { supports: [{ edge: rim, face: cone.getFaces()[0], order: "g1" }] });
      expect(findings(face)).toEqual([]);
      expect(positionError).toBeLessThan(TOLERANCE);
      expect(tangentError).toBeLessThan(1e-3);
      expect(continuityAt(face, cone.getFaces()[0], P(10, 0, 10)).g1).toBe(true);
    });

    it("reports a tangent it cannot reach all along: the end of a half pipe closed by its chord rises with the wall and still creases at the two corners", () => {
      const pipe = keep(TestSheets.halfPipe(10, 30));
      const end = rimAt(pipe, 30);
      const edges = [end, line(P(10, 0, 30), P(-10, 0, 30))];
      const { face, positionError, tangentError } = fill(edges, { supports: [{ edge: end, face: pipe.getFaces()[0], order: "g1" }] });
      expect(findings(face)).toEqual([]);
      expect(positionError).toBeLessThan(TOLERANCE);
      // No longer the flat half disc (157.1): it bulges out of the pipe.
      expect(area(face)).toBeGreaterThan(250);
      // At a corner the wall's plane and the chord cannot both be followed.
      expect(tangentError).toBeGreaterThan(1);
    });

    it("refuses the end of a square tube held tangent to its four flat walls, which no smooth surface is at the corners", () => {
      const box = keep(TestSheets.openBox(20, 10, 8));
      const rim = box.getBoundaryEdges();
      const supports = rim.map(edge => ({ edge, face: box.getFacesOfEdge(edge)[0], order: "g1" as const }));
      expect(() => FillOps.fill(request(rim, { supports }))).toThrow(/^the surface the kernel fitted is not sound/);
    });

    it("refuses a support whose edge is not the face's own, where the kernel would trap", () => {
      const gap = pipeGap(Math.PI / 3);
      const [support] = gap.supports("g1");
      // A copy of the rim: the same curve, no longer an edge of the wall.
      const walk = keep(WireOps.wireAlong([{ edge: support.edge, forward: true }], 1e-6, false));
      const copy = walk.getEdges()[0];
      const edges = [copy, ...gap.edges.slice(1)];
      expect(() => FillOps.fill(request(edges, { supports: [{ ...support, edge: copy }] })))
        .toThrow("a boundary edge is not an edge of the face it is to be continuous with");
    });
  });

  describe("guides", () => {
    const rectangle = () => polygon([P(0, 0, 0), P(20, 0, 0), P(20, 10, 0), P(0, 10, 0)]);

    it("passes through a guide point above a flat loop, and is then no plane", () => {
      const peak = P(10, 5, 3);
      const { face, positionError, guideError } = fill(rectangle(), { guidePoints: [peak] });
      expect(findings(face)).toEqual([]);
      expect(kindOf(face)).not.toBe("plane");
      expect(distanceTo(face, peak)).toBeLessThan(1e-6);
      expect(positionError).toBeLessThan(TOLERANCE);
      expect(guideError).toBeLessThan(1e-6);
      expect(area(face)).toBeGreaterThan(200);
    });

    it("passes through a guide curve: points sampled along it lie on the face", () => {
      const crown = arc(P(4, 5, 1), P(10, 5, 4), P(16, 5, 1));
      const { face, positionError, guideError } = fill(rectangle(), { guideCurves: [crown] });
      expect(findings(face)).toEqual([]);
      expect(positionError).toBeLessThan(TOLERANCE);
      const along = (share: number) => {
        const raw = getOC().TopoDS.Edge(crown.getShape());
        try {
          return distanceTo(face, EdgeOps.pointAlongRaw(raw, share));
        } finally {
          raw.delete();
        }
      };
      const shares = [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1];
      // Through its middle to a millionth; its free ends are met least closely (0.0098 measured).
      expect(along(0.5)).toBeLessThan(1e-4);
      for (const share of shares) {
        expect(along(share)).toBeLessThan(0.02);
      }
      // The kernel's position error (8e-5) leaves that out; the guide error is measured on the face.
      expect(guideError).toBeGreaterThanOrEqual(Math.max(along(0), along(1)) - 1e-12);
      expect(guideError).toBeLessThan(0.02);
    });

    it("measures a guide point the surface misses, which the kernel's position error does not", () => {
      // A point beside the loop, not over it: the surface stays the flat one.
      const aside = P(100, 5, 3);
      const { face, positionError, guideError } = fill(rectangle(), { guidePoints: [aside] });
      expect(findings(face)).toEqual([]);
      expect(positionError).toBeLessThan(TOLERANCE);
      expect(guideError).toBeCloseTo(distanceTo(face, aside), 9);
      expect(guideError).toBeGreaterThan(80);
    });
  });

  describe("a request the kernel cannot fit", () => {
    it("is refused, not answered with an unsound face: a guide point just off a wall the boundary is tangent to", () => {
      const gap = pipeGap(Math.PI / 3);
      const offWall = P(9.5, 4, 30.05);
      expect(() => FillOps.fill(request(gap.edges, { supports: gap.supports("g1"), guidePoints: [offWall] })))
        .toThrow(/^the surface the kernel fitted is not sound; it is up to \d[\d.e-]* away from the boundary$/);
    });

    it("is refused when the surface is sound and blown up far past the opening: the same point with curvature asked", () => {
      const gap = pipeGap(Math.PI / 3);
      const offWall = P(9.5, 4, 30.05);
      // Measured before the guard: a sound face of 34651 mm² over an opening of 105 mm².
      expect(() => FillOps.fill(request(gap.edges, { supports: gap.supports("g2"), guidePoints: [offWall] })))
        .toThrow("the surface the kernel fitted reaches far beyond the boundary");
      // The same point with nothing held to a wall is a bulge the fill takes.
      const plain = fill(gap.edges, { guidePoints: [offWall] });
      expect(findings(plain.face)).toEqual([]);
      expect(distanceTo(plain.face, offWall)).toBeLessThan(TOLERANCE);
    });

    it("is refused when the kernel finds no surface: two guide points over one spot, a guide standing square to the loop", () => {
      const rectangle = polygon([P(0, 0, 0), P(20, 0, 0), P(20, 10, 0), P(0, 10, 0)]);
      expect(() => FillOps.fill(request(rectangle, { guidePoints: [P(10, 5, 3), P(10, 5, -3)] })))
        .toThrow("the kernel found no surface");
      expect(() => FillOps.fill(request(rectangle, { guideCurves: [line(P(10, 5, 1), P(10, 5, 8))] })))
        .toThrow("the kernel found no surface (Standard_ConstructionError)");
    });
  });
});
