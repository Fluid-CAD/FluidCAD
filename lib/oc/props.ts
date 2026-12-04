import type { GProp_GProps, TopoDS_Shape } from "ocjs-fluidcad";
import { getOC } from "./init.js";
import type { Shape } from "../common/shape.js";
import { ShapeOps } from "./shape-ops.js";

/** A solid's mass properties, what a part's totals add up. */
export interface SolidProperties {
  volumeMm3: number;
  surfaceAreaMm2: number;
  centroid: { x: number; y: number; z: number };
}

/** What a rendered shape is, in the words a user reads. */
export type MeasuredShapeKind = 'solid' | 'surface' | 'face' | 'curve' | 'vertex';

/**
 * One rendered shape's properties, by what it is: a solid has a volume and
 * an area, a surface or a lone face an area and no volume, a curve a length.
 * The centroid is the centre of mass of that measure — of the volume, the
 * area or the length — and the box bounds the geometry exactly.
 */
export interface ShapeProperties {
  kind: MeasuredShapeKind;
  /** Solids only. */
  volumeMm3?: number;
  /** Solids, surfaces and faces. */
  surfaceAreaMm2?: number;
  /** Curves only. */
  length?: number;
  centroid: { x: number; y: number; z: number };
  boundingBox: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } };
}

/**
 * The surface or the curve a picked face or edge belongs to, measured whole:
 * a surface's area, a curve's length. A solid's faces and edges carry none —
 * they are read on their own.
 */
export type OwnerMeasure = { kind: 'surface'; area: number } | { kind: 'curve'; length: number };

/** A volume and the centre of it. */
export type VolumeIntegral = { volume: number; centroid: { x: number; y: number; z: number } };

export class ShapeProps {

  /** The relative error the eps-driven integration of {@link integrateVolume} refines to. */
  private static readonly VOLUME_EPS = 1e-6;

  /**
   * The error estimate its Gauss-Kronrod check stops at. The estimate is
   * generous: at this setting the check measured within 0.04% on every body
   * tried, in milliseconds.
   */
  private static readonly VOLUME_CHECK_EPS = 1e-2;

  /**
   * How far, relative to the volume, the two integrations may part and
   * still agree: above what the check itself is off by (0.04% on a wrap()
   * pad), below what a failed convergence showed (0.5% on a thickened loft).
   */
  private static readonly VOLUME_AGREEMENT = 1e-3;

  /** {@link OwnerMeasure} of the shape a face or an edge was picked on; undefined for a solid or anything else. */
  static ownerMeasure(owner: Shape): OwnerMeasure | undefined {
    if (owner.isSolid()) {
      return undefined;
    }
    if (owner.isBody()) {
      return { kind: 'surface', area: ShapeProps.massOf(owner.getShape(), 'surface').mass };
    }
    if (owner.isEdge() || owner.isWire()) {
      return { kind: 'curve', length: ShapeProps.massOf(owner.getShape(), 'linear').mass };
    }
    return undefined;
  }

  /** The properties of a rendered shape, measured as what it is (see {@link ShapeProperties}). */
  static measure(shape: Shape): ShapeProperties {
    const raw = shape.getShape();
    const box = ShapeOps.getExactBoundingBoxRaw(raw);
    const boundingBox = {
      min: { x: box.minX, y: box.minY, z: box.minZ },
      max: { x: box.maxX, y: box.maxY, z: box.maxZ },
    };
    if (shape.isSolid()) {
      return { kind: 'solid', ...ShapeProps.getProperties(raw), boundingBox };
    }
    if (shape.isBody() || shape.isFace()) {
      const { mass, centroid } = ShapeProps.massOf(raw, 'surface');
      return { kind: shape.isBody() ? 'surface' : 'face', surfaceAreaMm2: mass, centroid, boundingBox };
    }
    if (shape.isEdge() || shape.isWire()) {
      const { mass, centroid } = ShapeProps.massOf(raw, 'linear');
      return { kind: 'curve', length: mass, centroid, boundingBox };
    }
    const centre = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2, z: (box.minZ + box.maxZ) / 2 };
    return { kind: 'vertex', centroid: centre, boundingBox };
  }

  /** The area of every face of `shape`, in mm². */
  static surfaceArea(shape: TopoDS_Shape): number {
    return ShapeProps.massOf(shape, 'surface').mass;
  }

  private static massOf(shape: TopoDS_Shape, measure: 'surface' | 'linear'): { mass: number; centroid: { x: number; y: number; z: number } } {
    const oc = getOC();
    const props = new oc.GProp_GProps();
    try {
      if (measure === 'surface') {
        oc.BRepGProp.SurfaceProperties(shape, props, false, false);
      } else {
        oc.BRepGProp.LinearProperties(shape, props, false, false);
      }
      const cog = props.CentreOfMass();
      const centroid = { x: cog.X(), y: cog.Y(), z: cog.Z() };
      cog.delete();
      return { mass: props.Mass(), centroid };
    } finally {
      props.delete();
    }
  }

  static getProperties(shape: TopoDS_Shape): SolidProperties {
    const oc = getOC();

    const { volume: volumeMm3, centroid } = ShapeProps.integrateVolume(shape);

    const surfaceProps = new oc.GProp_GProps();
    oc.BRepGProp.SurfaceProperties(shape, surfaceProps, false, false);
    const surfaceAreaMm2 = surfaceProps.Mass();
    surfaceProps.delete();

    return { volumeMm3, surfaceAreaMm2, centroid };
  }

  /**
   * Signed volume and centre of mass, integrated two ways and cross-checked,
   * since no one integration of the kernel's holds on every kind of face:
   *
   * - the eps-driven `VolumeProperties` is exact where it converges, faces
   *   trimmed by fitted B-spline pcurves included (the fixed-order
   *   quadrature measures a wrap() pad about 7% low). On some free-form
   *   faces it settles on a wrong value while reporting a tiny error: a
   *   thickened loft measured 0.5% low, its centre 0.6 off its axis of
   *   symmetry, and differently at every eps;
   * - the Gauss-Kronrod `VolumePropertiesGK`, by spans, holds on those
   *   faces, a little less exactly on the pcurve-trimmed ones, and at a
   *   tight eps takes minutes on a few.
   *
   * So the first is the answer wherever the second, run loosely
   * ({@link VOLUME_CHECK_EPS}), agrees with it within
   * {@link VOLUME_AGREEMENT}; where they part, the first did not converge
   * and the second is the answer.
   */
  static integrateVolume(shape: TopoDS_Shape): VolumeIntegral {
    const oc = getOC();
    const exact = ShapeProps.integral(props => oc.BRepGProp.VolumeProperties(shape, props, ShapeProps.VOLUME_EPS, false, false));
    // OnlyClosed, IsUseSpan, CGFlag (the centre is wanted), IFlag (no inertia), SkipShared.
    const check = ShapeProps.integral(props => oc.BRepGProp.VolumePropertiesGK(
      shape, props, ShapeProps.VOLUME_CHECK_EPS, false, true, true, false, false,
    ));
    const agree = Math.abs(exact.volume - check.volume) <= ShapeProps.VOLUME_AGREEMENT * Math.abs(check.volume);
    return agree ? exact : check;
  }

  private static integral(integrate: (props: GProp_GProps) => void): VolumeIntegral {
    const props = new (getOC().GProp_GProps)();
    try {
      integrate(props);
      const cog = props.CentreOfMass();
      const centroid = { x: cog.X(), y: cog.Y(), z: cog.Z() };
      cog.delete();
      return { volume: props.Mass(), centroid };
    } finally {
      props.delete();
    }
  }

  /**
   * Volume and centre of mass by the kernel's fixed-order quadrature — several
   * times cheaper than {@link getProperties}' adaptive pass, and less exact on
   * the faces that pass exists for. It integrates the same geometry to the
   * same number every time, which is all telling two bodies apart needs; a
   * number shown to the user wants `getProperties`.
   */
  static getVolumeAndCentroid(shape: TopoDS_Shape): { volume: number; centroid: { x: number; y: number; z: number } } {
    const oc = getOC();
    const props = new oc.GProp_GProps();
    try {
      oc.BRepGProp.VolumeProperties(shape, props, false, false, false);
      const cog = props.CentreOfMass();
      const centroid = { x: cog.X(), y: cog.Y(), z: cog.Z() };
      cog.delete();
      return { volume: props.Mass(), centroid };
    } finally {
      props.delete();
    }
  }
}
