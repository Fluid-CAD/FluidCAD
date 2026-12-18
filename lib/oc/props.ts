import type { GProp_GProps, TopoDS_Shape } from "ocjs-fluidcad";
import { getOC } from "./init.js";
import type { Shape } from "../common/shape.js";
import type { Solid } from "../common/solid.js";
import { ShapeOps } from "./shape-ops.js";
import type { Vec3 } from "./oriented-box.js";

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

/**
 * Measures of a shape: what the Properties panel and the measure tools
 * read. `volume`, `area` and `centroid` are the ones `fluidcad/sdk/kernel`
 * documents; the rest take raw shapes and are the engine's own.
 */
export class ShapeProps {

  /** The relative error the eps-driven integration of {@link integrateVolume} refines to. */
  private static readonly VOLUME_EPS = 1e-6;

  /**
   * The error estimate its Gauss-Kronrod integration stops at. The estimate
   * is generous: at this setting it measured within 0.04% on every body
   * tried, in milliseconds.
   */
  private static readonly VOLUME_CHECK_EPS = 1e-2;

  /**
   * The volume of a solid, in its unit cubed (mm³ for a model in mm): the
   * measure the Properties panel shows, the middle of three integrations
   * ({@link integrateVolume}).
   */
  static volume(solid: Solid): number {
    return ShapeProps.integrateVolume(solid.getShape()).volume;
  }

  /**
   * The area of every face of a shape, in its unit squared: a solid's
   * whole skin, a surface's or a face's area; 0 for an edge.
   */
  static area(shape: Shape): number {
    return ShapeProps.surfaceArea(shape.getShape());
  }

  /** The centre of a solid's volume, `[x, y, z]` in its unit, by the same integration as {@link volume}. */
  static centroid(solid: Solid): Vec3 {
    const { centroid } = ShapeProps.integrateVolume(solid.getShape());
    return [centroid.x, centroid.y, centroid.z];
  }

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
   * Signed volume and centre of mass: the middle of three integrations,
   * since no one integration of the kernel's holds on every kind of face
   * and each fails on its own:
   *
   * - the fixed-order quadrature under-integrates faces trimmed by fitted
   *   B-spline pcurves (a wrap() pad measured about 7% low);
   * - the eps-driven `VolumeProperties` is exact there, but on some
   *   free-form faces settles on a wrong value while reporting a tiny
   *   error: a thickened loft measured 0.5% low, its centre 0.6 off its
   *   axis of symmetry, and differently at every eps;
   * - the Gauss-Kronrod `VolumePropertiesGK`, by spans and run loosely
   *   ({@link VOLUME_CHECK_EPS}: tight, it takes minutes on a few faces),
   *   holds on both to within a few parts in ten thousand.
   *
   * Where two of them are right they stand either side of, or on, the
   * truth, and the one that failed is the outlier: the middle volume is
   * within 0.04% on every body measured against a fine mesh.
   */
  static integrateVolume(shape: TopoDS_Shape): VolumeIntegral {
    const oc = getOC();
    const integrals = [
      ShapeProps.integral(props => oc.BRepGProp.VolumeProperties(shape, props, false, false, false)),
      ShapeProps.adaptiveVolume(shape),
      // OnlyClosed, IsUseSpan, CGFlag (the centre is wanted), IFlag (no inertia), SkipShared.
      ShapeProps.integral(props => oc.BRepGProp.VolumePropertiesGK(
        shape, props, ShapeProps.VOLUME_CHECK_EPS, false, true, true, false, false,
      )),
    ];
    return integrals.sort((a, b) => a.volume - b.volume)[1];
  }

  /**
   * The eps-driven integration alone. Not the best measure of a body
   * ({@link integrateVolume} is), but one integration applied the same way
   * to a body and to its pieces, which is what comparing them needs: its
   * error on a face is the same before and after a cut elsewhere.
   */
  static adaptiveVolume(shape: TopoDS_Shape): VolumeIntegral {
    const oc = getOC();
    return ShapeProps.integral(props => oc.BRepGProp.VolumeProperties(shape, props, ShapeProps.VOLUME_EPS, false, false));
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
