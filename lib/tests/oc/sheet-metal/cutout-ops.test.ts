import { describe, it, expect } from "vitest";
import { setupOC } from "../../setup.js";
import type { Face } from "../../../common/face.js";
import type { Shape } from "../../../common/shape.js";
import { Plane } from "../../../math/plane.js";
import { Point } from "../../../math/point.js";
import { Vector3d } from "../../../math/vector3d.js";
import { getOC } from "../../../oc/init.js";
import { Explorer } from "../../../oc/explorer.js";
import { FaceOps } from "../../../oc/face-ops.js";
import { Geometry } from "../../../oc/geometry.js";
import { WireOps } from "../../../oc/wire-ops.js";
import { ShapeProps } from "../../../oc/props.js";
import { CutoutOps, type CutoutSlab } from "../../../oc/sheet-metal/cutout-ops.js";

const rad = (degrees: number) => degrees * Math.PI / 180;

/** A disc of `radius` about `centre` on the plane through it with `normal`. */
function disc(centre: Point, radius: number, normal: Vector3d): Face {
  const edge = Geometry.makeEdgeFromCircle(Geometry.makeCircle(centre, radius, normal));
  const wire = WireOps.makeWireFromEdges([edge]);
  return FaceOps.makeFaceWrapped(wire);
}

/** Points along every edge of `shape`, 64 to an edge, at the edge's own parameters. */
function pointsOn(shape: Shape): Point[] {
  const oc = getOC();
  const points: Point[] = [];
  for (const edge of Explorer.findEdgesWrapped(shape)) {
    const curve = new oc.BRepAdaptor_Curve(oc.TopoDS.Edge(edge.getShape()));
    try {
      for (let i = 0; i <= 64; i++) {
        const t = curve.FirstParameter() + (curve.LastParameter() - curve.FirstParameter()) * i / 64;
        const value = curve.Value(t);
        points.push(new Point(value.X(), value.Y(), value.Z()));
        value.delete();
      }
    } finally {
      curve.delete();
    }
  }
  return points;
}

/** The area of a face, integrated to 1e-10 (the default rule is coarse on the B-spline an ellipse is carried as). */
function areaOf(face: Shape): number {
  const oc = getOC();
  const props = new oc.GProp_GProps();
  try {
    oc.BRepGProp.SurfaceProperties(face.getShape(), props, 1e-10, false);
    return props.Mass();
  } finally {
    props.delete();
  }
}

describe("CutoutOps", () => {
  setupOC();

  // A disc of radius 5 on a plane tilted 60° about x, through (10, 20, 30),
  // projected along its normal onto z = 0: an ellipse 5 along x and
  // 5 / cos 60° = 10 along y, centred where the normal through the centre
  // meets the plane.
  const tilt = rad(60);
  const normal = new Vector3d(0, -Math.sin(tilt), Math.cos(tilt));
  const centre = new Point(10, 20, 30);
  const floor = Plane.XY();
  const landing = centre.add(normal.multiply(-30 / normal.z));

  it("projects a circle exactly: every point of the footprint lies on the ellipse, and on the plane", () => {
    const footprint = CutoutOps.footprint(disc(centre, 5, normal), normal, floor, false);
    const points = pointsOn(footprint);
    expect(points.length).toBeGreaterThan(60);
    let worst = 0;
    for (const p of points) {
      const u = (p.x - landing.x) / 5;
      const v = (p.y - landing.y) / 10;
      worst = Math.max(worst, Math.abs(u * u + v * v - 1), Math.abs(p.z));
    }
    expect(worst).toBeLessThan(1e-12);
    expect(areaOf(footprint)).toBeCloseTo(Math.PI * 5 * 10, 8);
  });

  it("a region parallel to the plane is only moved: its circle stays a circle", () => {
    const footprint = CutoutOps.footprint(disc(centre, 5, Vector3d.unitZ()), Vector3d.unitZ(), floor, true);
    const [edge] = Explorer.findEdgesWrapped(footprint);
    const oc = getOC();
    const curve = new oc.BRepAdaptor_Curve(oc.TopoDS.Edge(edge.getShape()));
    try {
      expect(curve.GetType()).toBe(oc.GeomAbs_CurveType.GeomAbs_Circle);
    } finally {
      curve.delete();
    }
    expect(ShapeProps.surfaceArea(footprint.getShape())).toBeCloseTo(Math.PI * 25, 9);
  });

  it("the extents of a slab 2 thick: the faces' footprints slide t · tan θ apart; the union sweeps between them", () => {
    const slab: CutoutSlab = { mid: Plane.XY(), thickness: 2 };
    const shift = CutoutOps.halfShift(normal, slab);
    // Seen in the mid-plane, half of 2 · tan 60° along y.
    expect(shift.length()).toBeCloseTo(Math.tan(tilt), 12);
    expect(Math.abs(shift.z)).toBeLessThan(1e-12);
    expect(CutoutOps.landsAlike(normal, slab)).toBe(false);
    expect(CutoutOps.landsAlike(Vector3d.unitZ(), slab)).toBe(true);
    const mid = CutoutOps.footprint(disc(centre, 5, normal), normal, slab.mid, false);
    for (const extent of ["near", "far", "middle"] as const) {
      const faces = CutoutOps.extentFaces(mid, shift, extent, 1);
      expect(faces).toHaveLength(1);
      expect(areaOf(faces[0])).toBeCloseTo(Math.PI * 50, 8);
    }
    const union = CutoutOps.extentFaces(mid, shift, "union", 1);
    const tool = CutoutOps.tool(union, slab);
    expect(tool).toHaveLength(1);
    // Its caps, a little past each face of the slab: the ellipse, plus the band
    // its width across the slide (10) sweeps over the slide (2 · tan 60°).
    const caps = Explorer.findFacesWrapped(tool[0]).filter(face => {
      const plane = FaceOps.tryGetPlane(face);
      return plane !== null && Math.abs(Math.abs(plane.normal.z) - 1) < 1e-12;
    });
    // The fuse leaves each cap in pieces; the cut's clean-up merges the faces it lays bare.
    for (const z of [1 + CutoutOps.overreach(), -1 - CutoutOps.overreach()]) {
      const pieces = caps.filter(face => Math.abs(FaceOps.getPlane(face).origin.z - z) < 1e-12);
      expect(pieces.length).toBeGreaterThan(0);
      const area = pieces.reduce((sum, face) => sum + areaOf(face), 0);
      expect(area).toBeCloseTo(Math.PI * 50 + 10 * 2 * Math.tan(tilt), 6);
    }
    expect(caps.every(face => Math.abs(Math.abs(FaceOps.getPlane(face).origin.z) - 1 - CutoutOps.overreach()) < 1e-12)).toBe(true);
  });
});
