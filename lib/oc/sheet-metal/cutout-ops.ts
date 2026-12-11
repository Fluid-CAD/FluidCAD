import type { TopAbs_ShapeEnum, TopoDS_Shape } from "ocjs-fluidcad";
import { Edge } from "../../common/edge.js";
import { Face } from "../../common/face.js";
import { ShapeFactory } from "../../common/shape-factory.js";
import type { Shape } from "../../common/shape.js";
import type { BoundingBox } from "../../helpers/types.js";
import { Matrix4 } from "../../math/matrix4.js";
import type { Plane } from "../../math/plane.js";
import type { Point } from "../../math/point.js";
import type { Vector3d } from "../../math/vector3d.js";
import { mmTol, mmTol2 } from "../../units/tolerance.js";
import { BooleanOps } from "../boolean-ops.js";
import { BooleanBuilders } from "../boolean-builders.js";
import { EdgeOps } from "../edge-ops.js";
import { EdgeQuery } from "../edge-query.js";
import { Explorer } from "../explorer.js";
import { ExtrudeOps } from "../extrude-ops.js";
import { FaceOps } from "../face-ops.js";
import { getOC } from "../init.js";
import { ProjectionOps } from "../projection-ops.js";
import { ShapeProps } from "../props.js";
import { ShapeOps } from "../shape-ops.js";
import { WireOps } from "../wire-ops.js";
import { BendZone } from "./bend-zone.js";

/**
 * Which footprint of a profile a cut-out removes where the sketch is tilted
 * to the wall: the profile lands differently on the wall's two faces.
 * `union` removes everything a straight cut along the sketch's normal would
 * touch; `near` and `far` the footprint on one face (the one nearer the
 * sketch, the other); `middle` the footprint on the layer half way through.
 */
export type CutoutExtent = 'union' | 'near' | 'far' | 'middle';

/**
 * A wall as a cut-out goes through it: the plane half way between its two
 * faces, its normal square to them, and the thickness between them.
 */
export type CutoutSlab = { mid: Plane; thickness: number };

/**
 * The geometry of a cut-out: a profile projected along its sketch's normal
 * onto a wall, and the tool that cuts that footprint through the wall
 * square to its faces.
 *
 * Everything is exact. A planar profile projected along a direction onto a
 * plane is an affine image of it, so each edge's curve is carried across
 * by `GeomLib.GTransform` ({@link BendZone.carriedFlat}): a circle lands as
 * an ellipse, a line as a line. The tool is that footprint swept along the
 * wall's normal, so every face it cuts round the hole contains the normal:
 * the cut's edges are square to the sheet.
 */
export class CutoutOps {
  /**
   * Below this, |d·n| says the sketch's normal runs along the wall: the
   * profile has no projection onto it. Unit: dimensionless.
   */
  static readonly EDGE_ON = 1e-6;

  /**
   * At most this far apart, the footprints of a profile on a wall's two
   * faces are the same: the sketch is parallel to the wall, and every extent
   * cuts the same. A hundredth of a micron, in mm.
   */
  static readonly ALIKE_MM = 1e-5;

  /**
   * How far the tool reaches past each face of the wall it cuts: clear of
   * those faces, so the cut is no flush boolean, and far short of any wall
   * lying a gap away (a closed hem's flat, 0.1 mm over its wall).
   */
  static overreach(): number {
    return mmTol(1e-3);
  }

  /** Below this, an area where a tool meets faces is a touch, not an overlap. */
  static touchArea(): number {
    return mmTol2(1e-6);
  }

  /**
   * `region`, a face of a sketch, projected along `direction` onto `plane`:
   * every point moves along the direction until it meets the plane. With
   * `parallel` (the region's plane parallel to `plane`, see {@link landsAlike})
   * the region is only moved, its curves kept as they are: a circle stays a
   * circle. The caller owns the face. `direction` must not run along the
   * plane, and `region` must be flat.
   */
  static footprint(region: Face, direction: Vector3d, plane: Plane, parallel: boolean): Face {
    const d = direction.normalize();
    const n = plane.normal.normalize();
    const along = d.dot(n);
    const image = (point: Point) => point.add(d.multiply(point.vectorTo(plane.origin).dot(n) / along));
    if (parallel) {
      const centre = region.center();
      return ShapeOps.transform(region, Matrix4.fromTranslationVector(centre.vectorTo(image(centre)))) as Face;
    }
    return BendZone.carriedFlat(region, image, { origin: plane.origin, normal: n, xDirection: plane.xDirection });
  }

  /**
   * Whether a profile projected along `direction` lands on the slab's two
   * faces alike: the sketch is parallel to the wall, to within
   * {@link ALIKE_MM} of slide across the thickness.
   */
  static landsAlike(direction: Vector3d, slab: CutoutSlab): boolean {
    return CutoutOps.slide(direction, slab).length() <= mmTol(CutoutOps.ALIKE_MM);
  }

  /**
   * How far a footprint moves, seen in the wall's mid-plane, from the mid
   * layer to the face `slab.mid.normal` looks out of: half the slide of a
   * straight cut through the wall. Its opposite is the move to the other
   * face. Zero where the profile lands on both faces alike.
   */
  static halfShift(direction: Vector3d, slab: CutoutSlab): Vector3d {
    const shift = CutoutOps.slide(direction, slab);
    return shift.length() <= mmTol(CutoutOps.ALIKE_MM) ? shift.multiply(0) : shift;
  }

  private static slide(direction: Vector3d, slab: CutoutSlab): Vector3d {
    const d = direction.normalize();
    const n = slab.mid.normal.normalize();
    return d.multiply(1 / d.dot(n)).subtract(n).multiply(slab.thickness / 2);
  }

  /**
   * The faces, on the mid-plane, whose union is the footprint `extent`
   * keeps of `mid` (the footprint on the mid layer): `mid` itself for
   * `middle`; moved by `shift` or against it for the face the sketch is
   * nearer to (`nearSign`, +1 when that is the face the mid-plane's normal
   * looks out of) or the other one; and for `union`, the footprint swept
   * from one face to the other — both faces' footprints and, between them,
   * the band each stretch of the outline sweeps. The outline is cut where
   * it turns back across the shift first, so each band is a simple region:
   * a stretch, its image across, and the two straight lines joining their
   * ends. The caller owns the faces; `mid` is left as it is.
   */
  static extentFaces(mid: Face, shift: Vector3d, extent: CutoutExtent, nearSign: 1 | -1): Face[] {
    const moved = (by: Vector3d) => ShapeOps.transform(mid, Matrix4.fromTranslationVector(by)) as Face;
    if (extent === 'middle' || shift.length() === 0) {
      return [moved(shift.multiply(0))];
    }
    if (extent === 'near' || extent === 'far') {
      const sign = extent === 'near' ? nearSign : -nearSign;
      return [moved(shift.multiply(sign))];
    }
    return [moved(shift.negate()), moved(shift), ...CutoutOps.bands(mid, shift)];
  }

  /** The band each stretch of `face`'s outline sweeps from `−shift` to `+shift`. */
  private static bands(face: Face, shift: Vector3d): Face[] {
    const unit = shift.normalize();
    // Wrappers of the build's own: the face keeps those `getWires()` hands
    // out, and the split frees the wires it replaces.
    const wires = ProjectionOps.splitAtFolds(Explorer.findWiresWrapped(face), unit);
    const bands: Face[] = [];
    try {
      for (const wire of wires) {
        for (const edge of wire.getEdges()) {
          const band = CutoutOps.band(edge, shift, unit);
          if (band) {
            bands.push(band);
          }
        }
      }
      return bands;
    } catch (error) {
      bands.forEach(band => band.dispose());
      throw error;
    } finally {
      wires.forEach(wire => wire.dispose());
    }
  }

  /** The region `edge` sweeps from `−shift` to `+shift`; null for a straight edge along the shift, which sweeps none. */
  private static band(edge: Edge, shift: Vector3d, unit: Vector3d): Face | null {
    const from = edge.getFirstPoint();
    const to = edge.getLastPoint();
    if (from.distanceTo(to) <= mmTol(1e-7)) {
      throw new Error("CutoutOps: an outline could not be cut where it turns back across the shift");
    }
    if (EdgeQuery.isLineEdge(edge) && Math.abs(from.vectorTo(to).normalize().dot(unit)) > 1 - 1e-9) {
      return null;
    }
    const back = ShapeOps.transform(edge, Matrix4.fromTranslationVector(shift.negate())) as Edge;
    const across = ShapeOps.transform(edge, Matrix4.fromTranslationVector(shift)) as Edge;
    const atFrom = EdgeOps.makeLineEdge(from.add(shift.negate()), from.add(shift));
    const atTo = EdgeOps.makeLineEdge(to.add(shift.negate()), to.add(shift));
    const pieces = [back, atTo, across, atFrom];
    let wires: ReturnType<typeof WireOps.connectEdgesToWires> = [];
    try {
      wires = WireOps.connectEdgesToWires(pieces, mmTol(1e-6));
      const closed = wires.filter(wire => wire.isClosed());
      if (closed.length !== 1) {
        throw new Error("CutoutOps: the band an outline sweeps did not close");
      }
      return FaceOps.makeFaceWrapped(closed[0]);
    } finally {
      wires.forEach(wire => wire.dispose());
      pieces.forEach(piece => piece.dispose());
    }
  }

  /**
   * The solids that cut `faces` (on the slab's mid-plane) through the wall:
   * each face swept along the wall's normal from a little past one face of
   * the wall to a little past the other ({@link overreach}), fused into one
   * where they overlap. The caller owns the solids; `faces` are left as
   * they are.
   */
  static tool(faces: Face[], slab: CutoutSlab): Shape[] {
    const n = slab.mid.normal.normalize();
    const reach = slab.thickness / 2 + CutoutOps.overreach();
    const down = Matrix4.fromTranslationVector(n.multiply(-reach));
    const prisms: Shape[] = [];
    try {
      for (const face of faces) {
        const start = ShapeOps.transform(face, down);
        try {
          const { solid, firstFace, lastFace } = ExtrudeOps.makePrismFromVec(start, n.multiply(2 * reach));
          firstFace.dispose();
          lastFace.dispose();
          prisms.push(solid);
        } finally {
          start.dispose();
        }
      }
      if (prisms.length <= 1) {
        return prisms.splice(0);
      }
      const fused = BooleanOps.fuse(prisms);
      try {
        return fused.result.filter(shape => shape.isSolid());
      } finally {
        fused.result.filter(shape => !shape.isSolid()).forEach(shape => shape.dispose());
        fused.dispose();
      }
    } finally {
      prisms.forEach(prism => prism.dispose());
    }
  }

  /**
   * The solid a straight cut along `direction` would remove: `region`
   * swept `reach` each way along it. Only for telling what a profile lies
   * over; the cut-out never cuts with it. The caller owns it.
   */
  static straightTool(region: Face, direction: Vector3d, reach: number): Shape {
    const d = direction.normalize();
    const start = ShapeOps.transform(region, Matrix4.fromTranslationVector(d.multiply(-reach)));
    try {
      const { solid, firstFace, lastFace } = ExtrudeOps.makePrismFromVec(start, d.multiply(2 * reach));
      firstFace.dispose();
      lastFace.dispose();
      return solid;
    } finally {
      start.dispose();
    }
  }

  /** How much of `faces` lies inside `tools`. Faces whose box the tools' box misses are not measured. */
  static overlapArea(tools: Shape[], faces: Shape[]): number {
    if (tools.length === 0 || faces.length === 0) {
      return 0;
    }
    const oc = getOC();
    const margin = mmTol(1e-6);
    const toolBox = CutoutOps.boxOf(tools);
    const near = faces.filter(face => CutoutOps.boxesMeet(toolBox, ShapeOps.getBoundingBox(face), margin));
    if (near.length === 0) {
      return 0;
    }
    const compound = tools.length === 1 ? null : ShapeOps.makeCompoundRaw(tools.map(tool => tool.getShape()));
    const against: TopoDS_Shape = compound ?? tools[0].getShape();
    let area = 0;
    try {
      for (const face of near) {
        const progress = new oc.Message_ProgressRange();
        const common = new oc.BRepAlgoAPI_Common(face.getShape(), against, progress);
        try {
          if (!common.IsDone() || common.HasErrors()) {
            throw new Error("CutoutOps: the kernel could not measure where a cut-out meets the sheet");
          }
          const result = common.Shape();
          try {
            area += ShapeProps.surfaceArea(result);
          } finally {
            result.delete();
          }
        } finally {
          BooleanBuilders.release(common);
          progress.delete();
        }
      }
    } finally {
      compound?.delete();
    }
    return area;
  }

  /**
   * What `tools` would cut from `solid`: the solids of their common part.
   * The preview's removed volume; the caller owns the solids.
   */
  static removed(solid: Shape, tools: Shape[]): Shape[] {
    if (tools.length === 0) {
      return [];
    }
    const oc = getOC();
    const compound = ShapeOps.makeCompoundRaw(tools.map(tool => tool.getShape()));
    const progress = new oc.Message_ProgressRange();
    const common = new oc.BRepAlgoAPI_Common(solid.getShape(), compound, progress);
    try {
      if (!common.IsDone() || common.HasErrors()) {
        throw new Error("CutoutOps: the kernel could not take what a cut-out removes");
      }
      const result = common.Shape();
      try {
        return Explorer.findShapes(result, oc.TopAbs_ShapeEnum.TopAbs_SOLID as TopAbs_ShapeEnum).map(raw => ShapeFactory.adopt(raw));
      } finally {
        result.delete();
      }
    } finally {
      BooleanBuilders.release(common);
      progress.delete();
      compound.delete();
    }
  }

  /** Whether the bounding boxes of two sets of shapes meet, `margin` apart at most. */
  static shapesMayMeet(one: Shape[], other: Shape[], margin = mmTol(1e-6)): boolean {
    if (one.length === 0 || other.length === 0) {
      return false;
    }
    return CutoutOps.boxesMeet(CutoutOps.boxOf(one), CutoutOps.boxOf(other), margin);
  }

  private static boxOf(shapes: Shape[]): BoundingBox {
    const boxes = shapes.map(shape => ShapeOps.getBoundingBox(shape));
    return {
      minX: Math.min(...boxes.map(box => box.minX)),
      minY: Math.min(...boxes.map(box => box.minY)),
      minZ: Math.min(...boxes.map(box => box.minZ)),
      maxX: Math.max(...boxes.map(box => box.maxX)),
      maxY: Math.max(...boxes.map(box => box.maxY)),
      maxZ: Math.max(...boxes.map(box => box.maxZ)),
    };
  }

  private static boxesMeet(a: BoundingBox, b: BoundingBox, margin: number): boolean {
    return a.minX <= b.maxX + margin && b.minX <= a.maxX + margin
      && a.minY <= b.maxY + margin && b.minY <= a.maxY + margin
      && a.minZ <= b.maxZ + margin && b.minZ <= a.maxZ + margin;
  }
}
