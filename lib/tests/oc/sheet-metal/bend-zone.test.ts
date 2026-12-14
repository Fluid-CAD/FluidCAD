import { describe, it, expect } from "vitest";
import { setupOC, render } from "../../setup.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import type { Face } from "../../../common/face.js";
import type { Solid } from "../../../common/solid.js";
import type { Scene } from "../../../rendering/scene.js";
import { Matrix4 } from "../../../math/matrix4.js";
import { Point } from "../../../math/point.js";
import { Vector3d } from "../../../math/vector3d.js";
import { getOC } from "../../../oc/init.js";
import { Explorer } from "../../../oc/explorer.js";
import { FaceOps } from "../../../oc/face-ops.js";
import { ShapeOps } from "../../../oc/shape-ops.js";
import { ShapeProps } from "../../../oc/props.js";
import { BendMath } from "../../../oc/sheet-metal/bend-math.js";
import { BendZone, type BendFrame } from "../../../oc/sheet-metal/bend-zone.js";
import { SheetModel } from "../../../features/sheet-metal/sheet-model.js";
import { SheetFixtures } from "../../helpers/sheet-metal-fixtures.js";

const T = 2;
const R = 2;
const K = 0.45;
const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0;

function modelOf(scene: Scene): SheetModel {
  const solids = scene.getAllSceneObjects()
    .filter(o => !o.isContainer())
    .flatMap(o => o.getShapes())
    .filter(shape => shape.isSolid()) as Solid[];
  expect(solids).toHaveLength(1);
  const answer = SheetModel.of(solids[0], scene);
  if (SheetModel.isFailure(answer)) {
    throw new Error(answer.message);
  }
  return answer;
}

function boxOf(face: Face) {
  const box = ShapeOps.getExactBoundingBox(face.getShape());
  return {
    x: [round(box.minX), round(box.maxX)],
    y: [round(box.minY), round(box.maxY)],
    z: [round(box.minZ), round(box.maxZ)],
  };
}

const areaOf = (face: Face) => ShapeProps.surfaceArea(face.getShape());

function isValid(face: Face): boolean {
  const check = new (getOC().BRepCheck_Analyzer)(face.getShape(), true, false);
  try {
    return check.IsValid();
  } finally {
    check.delete();
  }
}

/** The kinds of curve the face's edges are: 'line', 'circle', 'bspline'... */
function curveKinds(face: Face): string[] {
  const oc = getOC();
  return Explorer.withShapes(face.getShape(), oc.TopAbs_ShapeEnum.TopAbs_EDGE as never, edges => edges.map(edge => {
    const typed = oc.TopoDS.Edge(edge);
    const adaptor = new oc.BRepAdaptor_Curve(typed);
    try {
      const type = adaptor.GetType();
      return type === oc.GeomAbs_CurveType.GeomAbs_Line ? 'line'
        : type === oc.GeomAbs_CurveType.GeomAbs_Circle ? 'circle'
          : type === oc.GeomAbs_CurveType.GeomAbs_BSplineCurve ? 'bspline' : 'other';
    } finally {
      adaptor.delete();
      typed.delete();
    }
  }));
}

/**
 * The L fixture 46 / 26 (flat runs), 40 wide: its base lies on z = 0..2,
 * side A up (z = 2) and inside the bend. Worked out by hand: the bend's
 * axis runs along y at x = 46, z = 2 + r = 4; it starts where it leaves
 * the base, straight below the axis, and turns towards +x about −y.
 */
function lBend() {
  sheetMetal(2);
  SheetFixtures.L(46, 26, 40);
  const model = modelOf(render());
  const [bend] = model.bends;
  const frame: BendFrame = {
    origin: new Point(46, 0, 4),
    axis: new Vector3d(0, -1, 0),
    start: new Vector3d(0, 0, -1),
    angle: 90,
  };
  return { inside: bend.facesA[0], outside: bend.facesB[0], frame };
}

describe("BendZone", () => {
  setupOC();

  const allowance = BendMath.allowance(90, R, K, T);
  const neutral = R + K * T;

  it("reads a bend face's radius and side", () => {
    const { inside, outside, frame } = lBend();
    expect(BendZone.radiusOf(inside)).toBeCloseTo(R, 12);
    expect(BendZone.radiusOf(outside)).toBeCloseTo(R + T, 12);
    expect(BendZone.isOutside(inside, frame)).toBe(false);
    expect(BendZone.isOutside(outside, frame)).toBe(true);
  });

  it("finds the end a bend face starts from, for either sense of its axis", () => {
    const { inside } = lBend();
    const towardsLeg = BendZone.startOf(inside, new Vector3d(0, -1, 0));
    expect([towardsLeg.x, towardsLeg.y, towardsLeg.z].map(round)).toEqual([0, 0, -1]);
    const towardsBase = BendZone.startOf(inside, new Vector3d(0, 1, 0));
    expect([towardsBase.x, towardsBase.y, towardsBase.z].map(round)).toEqual([1, 0, 0]);
  });

  it("develops the inside face onto the plane it starts on, the allowance wide, exactly", () => {
    const { inside, frame } = lBend();
    const flat = BendZone.flatten(inside, frame, neutral, Matrix4.identity());
    try {
      expect(isValid(flat)).toBe(true);
      // Tangent to the inside face where it leaves the base: the base's side A plane, z = 2.
      expect(boxOf(flat)).toEqual({ x: [46, round(46 + allowance)], y: [0, 40], z: [2, 2] });
      expect(areaOf(flat)).toBeCloseTo(allowance * 40, 9);
      // Every edge is carried by an affine map: lines stay lines, nothing is fitted.
      expect(curveKinds(flat)).toEqual(['line', 'line', 'line', 'line']);
      expect(FaceOps.getPlane(flat).normal.z).toBeCloseTo(1, 12);
    } finally {
      flat.dispose();
    }
  });

  it("develops the outside face to the same width: the neutral radius, whatever the skin", () => {
    const { outside, frame } = lBend();
    const flat = BendZone.flatten(outside, frame, neutral, Matrix4.identity());
    try {
      expect(isValid(flat)).toBe(true);
      expect(boxOf(flat)).toEqual({ x: [46, round(46 + allowance)], y: [0, 40], z: [0, 0] });
      expect(areaOf(flat)).toBeCloseTo(allowance * 40, 9);
      // It looks the way the outside face looked where it starts: down.
      expect(FaceOps.getPlane(flat).normal.z).toBeCloseTo(-1, 12);
    } finally {
      flat.dispose();
    }
  });

  it("moves the developed face by the placement it is given", () => {
    const { inside, frame } = lBend();
    const placement = Matrix4.fromTranslation(10, 0, 5).multiply(Matrix4.fromRotationZ(Math.PI / 2));
    const flat = BendZone.flatten(inside, frame, neutral, placement);
    try {
      // (x, y, 2) turns to (−y, x, 2), then moves by (10, 0, 5).
      expect(boxOf(flat)).toEqual({ x: [-30, 10], y: [46, round(46 + allowance)], z: [7, 7] });
    } finally {
      flat.dispose();
    }
  });

  for (const which of ['inside', 'outside'] as const) {
    it(`fold(flatten(f)) gives back the ${which} face: same cylinder, same bounds, same area`, () => {
      const faces = lBend();
      const face = faces[which];
      const flat = BendZone.flatten(face, faces.frame, neutral, Matrix4.identity());
      const folded = BendZone.fold(flat, faces.frame, neutral, Matrix4.identity(), BendZone.radiusOf(face));
      try {
        expect(isValid(folded)).toBe(true);
        expect(areaOf(folded)).toBeCloseTo(areaOf(face), 9);
        expect(boxOf(folded)).toEqual(boxOf(face));
        const axis = FaceOps.axialSurfaceAxis(folded)!;
        const original = FaceOps.axialSurfaceAxis(face)!;
        expect(Math.abs(axis.direction.dot(original.direction))).toBeCloseTo(1, 12);
        expect(original.distanceToPoint(axis.origin)).toBeCloseTo(0, 9);
        expect(BendZone.radiusOf(folded)).toBeCloseTo(BendZone.radiusOf(face), 12);
        // It looks out of the same side as the face it came from.
        expect(BendZone.isOutside(folded, faces.frame)).toBe(which === 'outside');
      } finally {
        folded.dispose();
        flat.dispose();
      }
    });
  }

  it("fold(flatten(f)) holds through a placement", () => {
    const { outside, frame } = lBend();
    const placement = Matrix4.fromTranslation(-3, 7, 1).multiply(Matrix4.fromRotationX(0.3));
    const flat = BendZone.flatten(outside, frame, neutral, placement);
    const folded = BendZone.fold(flat, frame, neutral, placement, R + T);
    try {
      expect(areaOf(folded)).toBeCloseTo(areaOf(outside), 9);
      expect(boxOf(folded)).toEqual(boxOf(outside));
    } finally {
      folded.dispose();
      flat.dispose();
    }
  });
});

describe("BendZone on a cone", () => {
  setupOC();

  /** The curve kinds of a face's edges, sorted. */
  const curvesOf = (face: Face): string[] => {
    const oc = getOC();
    return face.getEdges().map(edge => {
      const raw = oc.TopoDS.Edge(edge.getShape());
      const adaptor = new oc.BRepAdaptor_Curve(raw);
      try {
        const type = adaptor.GetType();
        return type === oc.GeomAbs_CurveType.GeomAbs_Line ? 'line' : type === oc.GeomAbs_CurveType.GeomAbs_Circle ? 'circle' : 'other';
      } finally {
        adaptor.delete();
        raw.delete();
      }
    }).sort();
  };
  const areaOf = (face: Face) => {
    const oc = getOC();
    const props = new oc.GProp_GProps();
    try {
      oc.BRepGProp.SurfaceProperties(face.getShape(), props, 1e-9, false);
      return props.Mass();
    } finally {
      props.delete();
    }
  };

  it("develops both skins of a rolled cone to the same sector of the layer that keeps its length, a thickness apart", async () => {
    const { default: loftedFlange } = await import("../../../core/sheet-metal/lofted-flange.js");
    const { default: sketch } = await import("../../../core/sketch.js");
    const { default: plane } = await import("../../../core/plane.js");
    const { circle } = await import("../../../core/2d/index.js");
    const { FlatPattern } = await import("../../../oc/sheet-metal/flat-pattern.js");
    sheetMetal(T);
    const a = sketch("xy", () => { circle([0, 0], 100); });
    const b = sketch(plane("xy", { offset: 80 }), () => { circle([0, 0], 60); });
    (loftedFlange as (...args: unknown[]) => { rolled(): unknown })(a, b).rolled();
    const model = modelOf(render());
    const [bend] = model.bends;
    const frame = FlatPattern.treeOf(model).nodes[0].frame!;
    const beta = Math.atan2(20, 80);
    expect(frame.cone!.halfAngle).toBeCloseTo(beta, 10);
    // The frame stands on the apex of the layer K·t out of the inside face: K·t / sin β behind the inside cone's.
    expect(round(frame.origin.z)).toBe(round(200 + K * T / Math.sin(beta)));

    const outer = (50 + K * T * Math.cos(beta)) / Math.sin(beta);
    const inner = (30 + K * T * Math.cos(beta)) / Math.sin(beta);
    const sector = (frame.angle * Math.PI / 180) * Math.sin(beta);
    const flats = [bend.facesA[0], bend.facesB[0]].map(face => BendZone.flatten(face, frame, 0, Matrix4.identity()));
    try {
      for (const flat of flats) {
        expect(areaOf(flat)).toBeCloseTo(sector / 2 * (outer * outer - inner * inner), 6);
        // Lines along the cone stay lines, its circles are arcs of circles about the developed apex.
        expect(curvesOf(flat)).toEqual(['circle', 'circle', 'line', 'line']);
      }
      const [planeA, planeB] = flats.map(flat => FaceOps.getPlane(flat));
      expect(Math.abs(planeA.normal.dot(planeB.normal))).toBeCloseTo(1, 9);
      expect(planeA.distanceToPlane(planeB)).toBeCloseTo(T, 8);
      // Each looks out of the side its face did: away from each other.
      expect(planeA.normal.dot(planeB.normal)).toBeCloseTo(-1, 9);
    } finally {
      flats.forEach(flat => flat.dispose());
    }
  });

  it("does not fold a cone back", () => {
    const frame: BendFrame = {
      origin: new Point(0, 0, 0), axis: new Vector3d(0, 0, 1), start: new Vector3d(1, 0, 0), angle: 90,
      cone: { halfAngle: 0.2, into: new Vector3d(0, 0, 1) },
    };
    expect(() => BendZone.fold(null as never, frame, 1, Matrix4.identity(), 1)).toThrow("a bend on a cone is not folded back");
  });
});
