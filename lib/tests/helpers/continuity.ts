import { expect } from "vitest";
import type { GeomAbs_Shape, Geom_Surface } from "ocjs-fluidcad";
import { getOC } from "../../oc/init.js";
import type { Face } from "../../common/face.js";
import type { Point } from "../../math/point.js";

/** The surface under a face, as the face holds it. */
function surfaceOf(face: Face): Geom_Surface {
  const oc = getOC();
  const raw = oc.TopoDS.Face(face.getShape());
  try {
    return oc.BRep_Tool.Surface(raw);
  } finally {
    raw.delete();
  }
}

/** How two faces meet at a point: what {@link continuityAt} answers. */
export type MeasuredContinuity = {
  /** Whether the kernel calls the join tangent, and curvature-continuous, within its own tolerances. */
  g1: boolean;
  g2: boolean;
  /** The angle between the two normals, in radians. */
  angle: number;
  /** The gap between the two curvatures. */
  curvatureGap: number;
};

/**
 * How two faces meet at a point both pass through, as the kernel's local
 * analysis (`LocalAnalysis_SurfaceContinuity`) measures it with its own
 * tolerances: the check a test of a tangent or curvature-continuous join
 * reads, in place of trusting the tool that made the join.
 */
export function continuityAt(a: Face, b: Face, point: Point): MeasuredContinuity {
  const oc = getOC();
  const [first, second] = [surfaceOf(a), surfaceOf(b)];
  const [onFirst, onSecond] = [new oc.ShapeAnalysis_Surface(first), new oc.ShapeAnalysis_Surface(second)];
  const at = new oc.gp_Pnt(point.x, point.y, point.z);
  const [uv1, uv2] = [onFirst.ValueOfUV(at, 1e-6), onSecond.ValueOfUV(at, 1e-6)];
  // EpsNul is passed on purpose: with seven arguments the call dispatches
  // to the tolerance-only constructor and every verdict is meaningless.
  const analysis = new oc.LocalAnalysis_SurfaceContinuity(
    first, uv1.X(), uv1.Y(), second, uv2.X(), uv2.Y(), oc.GeomAbs_Shape.GeomAbs_G2 as GeomAbs_Shape, 0.001,
  );
  try {
    expect(analysis.IsDone()).toBe(true);
    return { g1: analysis.IsG1(), g2: analysis.IsG2(), angle: analysis.G1Angle(), curvatureGap: analysis.G2CurvatureGap() };
  } finally {
    analysis.delete();
    uv1.delete();
    uv2.delete();
    at.delete();
    onFirst.delete();
    onSecond.delete();
  }
}
