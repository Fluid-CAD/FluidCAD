import type { BRep_Builder, Geom2d_Curve, Geom_Surface, TopAbs_ShapeEnum, TopoDS_Edge, TopoDS_Face, TopoDS_Vertex, gp_Ax3, gp_Pnt } from "ocjs-fluidcad";
import { getOC } from "../init.js";
import { Convert } from "../convert.js";
import { Explorer } from "../explorer.js";
import { FaceOps } from "../face-ops.js";
import { Face } from "../../common/face.js";
import { interpolateBSpline2d } from "../../math/bspline-interpolation.js";
import type { Matrix4 } from "../../math/matrix4.js";
import { Point2D } from "../../math/point.js";
import { NCollections } from "../ncollection.js";
import { Point } from "../../math/point.js";
import { Vector3d } from "../../math/vector3d.js";

/**
 * Where a bend lies, as its development needs it: the axis it turns about
 * and the line it starts on. The bend turns right-handed about `axis`, from
 * `start` towards its other end, through `angle` degrees.
 */
export type BendFrame = {
  /** A point on the bend's axis; axial positions are measured from it. */
  origin: Point;
  /** The axis direction, unit. */
  axis: Vector3d;
  /** Unit and square to `axis`: from the axis towards the line the bend starts on. */
  start: Vector3d;
  /** How far the bend turns, in degrees. */
  angle: number;
  /**
   * For a bend on a cone: `origin` is the apex of the cone the layer that
   * keeps its length lies on, `halfAngle` the angle between the cone and
   * its axis in radians, and `into` the axis direction from the apex into
   * the cone (`axis` or its opposite). `start` is still square to the axis.
   */
  cone?: { halfAngle: number; into: Vector3d };
};

/** A map from a face's own parameters to the parameters of the plane it is developed onto. */
type PlaneMap = (u: number, v: number) => { x: number; y: number };

/** How an edge's curve on its face is carried onto the target surface. */
type CurveCarrier = (curve: Geom2d_Curve, first: number, last: number) => Geom2d_Curve;

/** A 2D affine map: `x' = a11·x + a12·y + b1`, `y' = a21·x + a22·y + b2`. */
type Affine2d = { a11: number; a12: number; a21: number; a22: number; b1: number; b2: number };

/** A surface's frame in the world: its parameters are read in it. */
type SurfaceFrame = { origin: Point; x: Vector3d; y: Vector3d; z: Vector3d };

/**
 * The development of a bend: the plane ↔ cylinder map of one face, by its
 * edges' curves on the face.
 *
 * A bend's face lies on a cylinder about the bend's axis. Read in the angle
 * it has turned from the bend's start line (φ) and how far along the axis
 * it lies (a), the developed face is the same curves with φ stretched to the
 * arc of the developed radius: `x = ρ·φ`, `y = a`. Both maps are affine in
 * the curves' parameters on their surfaces, so each edge's curve on the face
 * is carried across exactly by `GeomLib.GTransform` with a `gp_GTrsf2d`
 * affinity — a circle or an ellipse comes back as a rational B-spline, a
 * line as a line — and the face is rebuilt from those curves on the target
 * surface. Nothing is sampled or fitted.
 *
 * The side is kept: the developed face looks out of the same side of the
 * sheet as the face it was made from.
 */
export class BendZone {
  /** The tolerance the developed faces, edges and vertices are made with. */
  private static readonly TOLERANCE = 1e-7;

  /**
   * `bendFace` (a face on the bend's cylinder) developed flat: the strip it
   * develops to starts on the line where the bend starts, on the plane
   * tangent to the face there, and is `developedRadius × angle` wide —
   * whatever the face's own radius, so both skins of a bend develop to the
   * same width. The developed face is then moved by `placement`, a rigid
   * move. The caller owns the face returned.
   *
   * `track`, when given, is told each edge of `bendFace` with the edge it
   * became on the developed face, as {@link fold} tells it.
   */
  static flatten(
    bendFace: Face,
    frame: BendFrame,
    developedRadius: number,
    placement: Matrix4,
    track?: (source: TopoDS_Edge, image: TopoDS_Edge) => void,
  ): Face {
    const oc = getOC();
    if (frame.cone) {
      return BendZone.flattenCone(bendFace, frame, placement, track);
    }
    const raw = oc.TopoDS.Face(bendFace.getShape());
    try {
      const { surface: cylinder, radius } = BendZone.cylinderOf(raw);
      const outside = BendZone.looksOutOfAxis(raw, frame);
      const turn = frame.angle * Math.PI / 180;
      const across = frame.axis.cross(frame.start).normalize();

      // Where the developed strip lands: on the plane tangent to the face at
      // the start line, moved by the placement; it looks the way the face
      // looked out at the start line.
      const start = frame.origin.add(frame.start.multiply(radius));
      const origin = placement.transformPoint(start);
      const xDirection = placement.transformVector(across).normalize();
      const along = placement.transformVector(frame.axis).normalize();
      const radial = placement.transformVector(frame.start).normalize();
      const normal = outside ? radial : radial.negate();
      const sense = Math.sign(along.dot(normal.cross(xDirection)));

      // φ from u: the angle u turns about the surface's own axis (its z for
      // a right-handed frame, −z for a left-handed one), counted from the
      // start line, in the period that holds the middle of the face.
      const turnsAbout = cylinder.y.dot(cylinder.z.cross(cylinder.x)) > 0 ? cylinder.z : cylinder.z.negate();
      const su = turnsAbout.dot(frame.axis) > 0 ? 1 : -1;
      const uStart = Math.atan2(frame.start.dot(cylinder.y), frame.start.dot(cylinder.x));
      const uMiddle = FaceOps.uvCentreRaw(raw).u;
      const periods = Math.round((turn / 2 - su * (uMiddle - uStart)) / (2 * Math.PI));
      const phiAtZero = 2 * Math.PI * periods - su * uStart;
      // a from v: the surface's v runs along its z.
      const tau = cylinder.z.dot(frame.axis);
      const aAtZero = frame.origin.vectorTo(cylinder.origin).dot(frame.axis);

      const map: Affine2d = {
        a11: developedRadius * su, a12: 0, b1: developedRadius * phiAtZero,
        a21: 0, a22: sense * tau, b2: sense * aAtZero,
      };
      const target = BendZone.planeSurface(origin, normal, xDirection);
      try {
        return BendZone.rebuilt(raw, map, target, track);
      } finally {
        target.delete();
      }
    } finally {
      raw.delete();
    }
  }

  /**
   * A face on a bend's cone developed flat. The layer that keeps its length
   * is a cone about the bend's axis; it unrolls about its apex into a
   * sector whose angle is the bend's turn times the sine of the half-angle,
   * every point keeping its distance from the apex along the cone. A face
   * of the sheet lies a fixed distance off that layer and is carried
   * through the thickness onto it, so both skins develop to the same
   * sector, each on the plane tangent to it along the line the bend starts
   * on. Lines along the cone come out straight, circles about its axis
   * circular; any other edge is fitted through its developed points.
   */
  private static flattenCone(
    bendFace: Face,
    frame: BendFrame,
    placement: Matrix4,
    track?: (source: TopoDS_Edge, image: TopoDS_Edge) => void,
  ): Face {
    const oc = getOC();
    const raw = oc.TopoDS.Face(bendFace.getShape());
    try {
      const cone = BendZone.coneOf(raw);
      const { halfAngle, into } = frame.cone!;
      const [sine, cosine] = [Math.sin(halfAngle), Math.cos(halfAngle)];
      const outside = BendZone.looksOutOfAxis(raw, frame);
      // How far the face lies off the developed layer, away from the axis.
      const off = -frame.origin.vectorTo(cone.apex).dot(into) * sine;
      const ruling = frame.start.multiply(sine).add(into.multiply(cosine)).normalize();
      const outward = frame.start.multiply(cosine).subtract(into.multiply(sine)).normalize();
      const round = frame.axis.cross(frame.start).normalize();
      const centre = frame.origin.add(outward.multiply(off));

      const origin = placement.transformPoint(centre);
      const xDirection = placement.transformVector(ruling).normalize();
      const normal = placement.transformVector(outside ? outward : outward.negate()).normalize();
      const sense = Math.sign(placement.transformVector(round).dot(normal.cross(xDirection))) || 1;

      const surface = cone.surface;
      const turnsAbout = surface.y.dot(surface.z.cross(surface.x)) > 0 ? surface.z : surface.z.negate();
      const su = turnsAbout.dot(frame.axis) > 0 ? 1 : -1;
      const uStart = Math.atan2(frame.start.dot(surface.y), frame.start.dot(surface.x));
      const turn = frame.angle * Math.PI / 180;
      const uMiddle = FaceOps.uvCentreRaw(raw).u;
      const periods = Math.round((turn / 2 - su * (uMiddle - uStart)) / (2 * Math.PI));
      const map: PlaneMap = (u, v) => {
        const around = (su * (u - uStart) + 2 * Math.PI * periods) * sine;
        // Along the cone from the developed layer's apex: the face's own distance, less what the thickness adds.
        const along = (cone.radius + v * Math.sin(cone.semiAngle)) / sine - off * cosine / sine;
        return { x: along * Math.cos(around), y: sense * along * Math.sin(around) };
      };
      const target = BendZone.planeSurface(origin, normal, xDirection);
      try {
        return BendZone.rebuiltBy(raw, (curve, first, last) => BendZone.developedCurve(curve, first, last, map), target, track);
      } finally {
        target.delete();
      }
    } finally {
      raw.delete();
    }
  }

  /**
   * An edge's curve on a cone, carried onto the plane the cone develops
   * to: a line along the cone as a line, a circle about its axis as an arc
   * of a circle, anything else as a curve through its developed points.
   */
  private static developedCurve(curve: Geom2d_Curve, first: number, last: number, map: PlaneMap): Geom2d_Curve {
    const oc = getOC();
    const at = (parameter: number) => {
      const uv = curve.Value(parameter);
      try {
        return { u: uv.X(), v: uv.Y() };
      } finally {
        uv.delete();
      }
    };
    const SAME = 1e-11;
    const probes = [0, 0.25, 0.5, 0.75, 1].map(fraction => at(first + (last - first) * fraction));
    const from = map(probes[0].u, probes[0].v);
    const to = map(probes[4].u, probes[4].v);
    if (probes.every(probe => Math.abs(probe.u - probes[0].u) < SAME)) {
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      const point = new oc.gp_Pnt2d(from.x, from.y);
      const direction = new oc.gp_Dir2d(to.x - from.x, to.y - from.y);
      const line = new oc.Geom2d_Line(point, direction);
      try {
        return new oc.Geom2d_TrimmedCurve(line, 0, length, true, true);
      } finally {
        line.delete();
        direction.delete();
        point.delete();
      }
    }
    if (probes.every(probe => Math.abs(probe.v - probes[0].v) < SAME)) {
      const radius = Math.hypot(from.x, from.y);
      const middle = map(probes[2].u, probes[2].v);
      const startAngle = Math.atan2(from.y, from.x);
      // The developed sector is under a full turn: the arc runs the short way its middle lies on.
      const swing = (angle: number) => Math.atan2(Math.sin(angle - startAngle), Math.cos(angle - startAngle));
      const half = swing(Math.atan2(middle.y, middle.x));
      const whole = 2 * half;
      const centre = new oc.gp_Pnt2d(0, 0);
      const direction = new oc.gp_Dir2d(from.x, from.y);
      const axis = new oc.gp_Ax2d(centre, direction);
      const circle = new oc.Geom2d_Circle(axis, radius, whole > 0);
      try {
        return new oc.Geom2d_TrimmedCurve(circle, 0, Math.abs(whole), true, true);
      } finally {
        circle.delete();
        axis.delete();
        direction.delete();
        centre.delete();
      }
    }
    const samples: { x: number; y: number }[] = [];
    for (let k = 0; k <= BendZone.FIT_SAMPLES; k++) {
      const uv = at(first + (last - first) * k / BendZone.FIT_SAMPLES);
      samples.push(map(uv.u, uv.v));
    }
    const data = interpolateBSpline2d(samples);
    const [poles, disposePoles] = NCollections.toArray1Pnt2d(data.poles.map(pole => new Point2D(pole.x, pole.y)));
    const [knots, disposeKnots] = NCollections.toArray1Double(data.knots);
    const [multiplicities, disposeMultiplicities] = NCollections.toArray1Int(data.multiplicities);
    try {
      return new oc.Geom2d_BSplineCurve(poles, knots, multiplicities, data.degree);
    } finally {
      disposePoles();
      disposeKnots();
      disposeMultiplicities();
    }
  }

  /** How many points a curve that is neither straight nor round once developed is fitted through. */
  private static readonly FIT_SAMPLES = 64;

  /**
   * The inverse of {@link flatten}: `flatFace`, lying on the plane the bend
   * of `frame` develops onto (moved by `placement`), wrapped back onto the
   * cylinder of `radius` about the bend's axis. A face of the outside of the
   * bend (it looks away from the axis once folded) comes back looking out of
   * the axis, one of the inside looking into it. The caller owns the face.
   *
   * `track`, when given, is told each edge of `flatFace` with the edge it
   * became on the folded face — a fold that follows the faces beside the
   * flat one onto the bend needs to know which edge went where. Both edges
   * passed are copies the callee owns.
   */
  static fold(
    flatFace: Face,
    frame: BendFrame,
    developedRadius: number,
    placement: Matrix4,
    radius: number,
    track?: (source: TopoDS_Edge, image: TopoDS_Edge) => void,
  ): Face {
    const oc = getOC();
    if (frame.cone) {
      throw new Error("BendZone.fold: a bend on a cone is not folded back");
    }
    const raw = oc.TopoDS.Face(flatFace.getShape());
    try {
      const plane = BendZone.planeOf(raw);
      const back = placement.inverse();
      const across = frame.axis.cross(frame.start).normalize();
      // The flat surface's parameters, read back in the bend's frame.
      const at = back.transformPoint(plane.origin);
      const du = back.transformVector(plane.x);
      const dv = back.transformVector(plane.y);
      const outward = FaceOps.outwardNormalRaw(raw);
      if (!outward) {
        throw new Error("BendZone.fold: the flat face has no normal");
      }
      const outside = back.transformVector(outward).dot(frame.start) > 0;
      // A left-handed frame for the inside: its surface then looks into the axis, as the face does.
      const s = outside ? 1 : -1;
      const fromOrigin = frame.origin.vectorTo(at);
      const map: Affine2d = {
        a11: s * du.dot(across) / developedRadius,
        a12: s * dv.dot(across) / developedRadius,
        b1: s * fromOrigin.dot(across) / developedRadius,
        a21: du.dot(frame.axis),
        a22: dv.dot(frame.axis),
        b2: fromOrigin.dot(frame.axis),
      };
      const target = BendZone.cylinderSurface(frame, radius, outside);
      try {
        return BendZone.rebuilt(raw, map, target, track);
      } finally {
        target.delete();
      }
    } finally {
      raw.delete();
    }
  }

  /**
   * `flatFace`, a face on a plane, carried onto the plane of `onto` by
   * `image`, an affine map of space (a projection along a direction, say):
   * each edge's curve on the face goes across exactly, as for a bend's
   * development — a circle comes back as a rational B-spline ellipse, a
   * line as a line. The face lands on `onto`'s plane looking along
   * `onto.normal` or against it, whichever keeps its outline bounding the
   * same side. The caller owns the face.
   */
  static carriedFlat(flatFace: Face, image: (point: Point) => Point, onto: { origin: Point; normal: Vector3d; xDirection: Vector3d }): Face {
    const oc = getOC();
    const raw = oc.TopoDS.Face(flatFace.getShape());
    try {
      const source = BendZone.planeOf(raw);
      const x = onto.xDirection.normalize();
      const o = image(source.origin);
      const u = image(source.origin.add(source.x));
      const v = image(source.origin.add(source.y));
      const mapOn = (normal: Vector3d): Affine2d => {
        const y = normal.cross(x).normalize();
        const local = (point: Point) => {
          const offset = onto.origin.vectorTo(point);
          return { x: offset.dot(x), y: offset.dot(y) };
        };
        const b = local(o);
        const du = local(u);
        const dv = local(v);
        return { a11: du.x - b.x, a21: du.y - b.y, a12: dv.x - b.x, a22: dv.y - b.y, b1: b.x, b2: b.y };
      };
      // The rebuilt face keeps each edge's orientation and lies forward on its
      // plane: the map must turn the parameters as the face's own orientation
      // reads them, else the outline would bound the plane outside it.
      const reversed = raw.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED;
      let normal = onto.normal.normalize();
      let map = mapOn(normal);
      const determinant = map.a11 * map.a22 - map.a12 * map.a21;
      if ((determinant < 0) !== reversed) {
        normal = normal.negate();
        map = mapOn(normal);
      }
      const target = BendZone.planeSurface(onto.origin, normal, x);
      try {
        return BendZone.rebuilt(raw, map, target);
      } finally {
        target.delete();
      }
    } finally {
      raw.delete();
    }
  }

  /** Whether `face`, a face of the bend of `frame`, is on the outside of the bend: it looks away from the axis. */
  static isOutside(face: Face, frame: BendFrame): boolean {
    const raw = getOC().TopoDS.Face(face.getShape());
    try {
      return BendZone.looksOutOfAxis(raw, frame);
    } finally {
      raw.delete();
    }
  }

  /**
   * The line a bend face starts on when it turns right-handed about `axis`:
   * the unit vector from the axis towards that end of the face. For a bend
   * that no wall starts — a sheet of arcs only.
   */
  static startOf(face: Face, axis: Vector3d): Vector3d {
    const oc = getOC();
    const raw = oc.TopoDS.Face(face.getShape());
    try {
      const { surface } = BendZone.roundOf(raw);
      const bounds = oc.BRepTools.UVBounds(raw);
      const turnsAbout = surface.y.dot(surface.z.cross(surface.x)) > 0 ? surface.z : surface.z.negate();
      const u = turnsAbout.dot(axis) > 0 ? bounds.UMin : bounds.UMax;
      return surface.x.multiply(Math.cos(u)).add(surface.y.multiply(Math.sin(u))).normalize();
    } finally {
      raw.delete();
    }
  }

  /** The radius of the cylinder `face` lies on. */
  static radiusOf(face: Face): number {
    const raw = getOC().TopoDS.Face(face.getShape());
    try {
      return BendZone.cylinderOf(raw).radius;
    } finally {
      raw.delete();
    }
  }

  /**
   * `source` rebuilt on `target`: each edge's curve on `source` carried by
   * `map` into `target`'s parameters, the wires and the face made again
   * from them. The new face is FORWARD on `target`, whose normal is the
   * side the face looks out of; each edge keeps the orientation it has in
   * `source` (read through the face, so with the face's own composed in),
   * which keeps the material on the same side of it. The edges of a wire
   * share their vertices, as the source's do. The caller owns the face.
   * `track` is told each source edge with its image (see {@link fold}).
   */
  private static rebuilt(
    source: TopoDS_Face,
    map: Affine2d,
    target: Geom_Surface,
    track?: (source: TopoDS_Edge, image: TopoDS_Edge) => void,
  ): Face {
    const oc = getOC();
    const affinity = new oc.gp_GTrsf2d();
    const translation = new oc.gp_XY(map.b1, map.b2);
    try {
      affinity.SetValue(1, 1, map.a11);
      affinity.SetValue(1, 2, map.a12);
      affinity.SetValue(2, 1, map.a21);
      affinity.SetValue(2, 2, map.a22);
      affinity.SetTranslationPart(translation);
      return BendZone.rebuiltBy(source, (curve, first, last) => {
        // Trimmed first, so a line's new parameters follow its stretch.
        const trimmed = new oc.Geom2d_TrimmedCurve(curve, first, last, true, true);
        try {
          const carried = oc.GeomLib.GTransform(trimmed, affinity);
          if (!carried) {
            throw new Error("BendZone: the kernel did not carry an edge's curve across");
          }
          return carried;
        } finally {
          trimmed.delete();
        }
      }, target, track);
    } finally {
      translation.delete();
      affinity.delete();
    }
  }

  /** {@link rebuilt}, with each edge's curve carried onto `target` by `carry`. */
  private static rebuiltBy(
    source: TopoDS_Face,
    carry: CurveCarrier,
    target: Geom_Surface,
    track?: (source: TopoDS_Edge, image: TopoDS_Edge) => void,
  ): Face {
    const oc = getOC();
    const WIRE = oc.TopAbs_ShapeEnum.TopAbs_WIRE as TopAbs_ShapeEnum;
    const EDGE = oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum;
    const builder = new oc.BRep_Builder();
    const face = new oc.TopoDS_Face();
    const images = new VertexImages(builder);
    try {
      builder.MakeFace(face, target, BendZone.TOLERANCE);
      Explorer.withShapes(source, WIRE, wires => {
        for (const wire of wires) {
          const rebuilt = new oc.TopoDS_Wire();
          try {
            builder.MakeWire(rebuilt);
            Explorer.withShapes(wire, EDGE, edges => {
              for (const edge of edges) {
                const typed = oc.TopoDS.Edge(edge);
                try {
                  const carried = BendZone.carriedEdge(typed, source, carry, target, images);
                  try {
                    builder.Add(rebuilt, carried);
                    track?.(oc.TopoDS.Edge(typed), oc.TopoDS.Edge(carried));
                  } finally {
                    carried.delete();
                  }
                } finally {
                  typed.delete();
                }
              }
            });
            rebuilt.Closed(wire.Closed());
            builder.Add(face, rebuilt);
          } finally {
            rebuilt.delete();
          }
        }
      });
      return Face.fromTopoDSFace(oc.TopoDS.Face(face));
    } finally {
      images.delete();
      face.delete();
      builder.delete();
    }
  }

  /** `edge` (an edge of `face`) carried by `carry` onto `target`, oriented as in the face, its vertices from `images`. */
  private static carriedEdge(
    edge: TopoDS_Edge,
    face: TopoDS_Face,
    carry: CurveCarrier,
    target: Geom_Surface,
    images: VertexImages,
  ): TopoDS_Edge {
    const oc = getOC();
    const onFace = oc.BRep_ToolExt.CurveOnFace(edge, face);
    const curve = onFace.returnValue;
    try {
      if (!curve) {
        throw new Error("BendZone: an edge of the face has no curve on it");
      }
      const carried = carry(curve, onFace.First, onFace.Last);
      try {
        const p1 = carried.FirstParameter();
        const p2 = carried.LastParameter();
        // The carried curve runs the way the source's does: its first
        // parameter is at the edge's first vertex, unoriented.
        const first = BendZone.vertexImage(oc.TopExp.FirstVertex(edge, false), carried, p1, target, images);
        const last = BendZone.vertexImage(oc.TopExp.LastVertex(edge, false), carried, p2, target, images);
        const maker = new oc.BRepBuilderAPI_MakeEdge(carried, target, first, last, p1, p2);
        try {
          if (!maker.IsDone()) {
            throw new Error("BendZone: an edge could not be made on the developed surface");
          }
          const made = maker.Edge();
          try {
            oc.BRepLib.BuildCurves3d(made);
            const oriented = made.Oriented(edge.Orientation());
            try {
              return oc.TopoDS.Edge(oriented);
            } finally {
              oriented.delete();
            }
          } finally {
            made.delete();
          }
        } finally {
          maker.delete();
        }
      } finally {
        carried.delete();
      }
    } finally {
      curve?.delete();
      onFace[Symbol.dispose]?.();
    }
  }

  /** The image of `source` (deleted here) where `curve` is at `parameter` on `target`: one vertex per source vertex. */
  private static vertexImage(
    source: TopoDS_Vertex,
    curve: Geom2d_Curve,
    parameter: number,
    target: Geom_Surface,
    images: VertexImages,
  ): TopoDS_Vertex {
    const oc = getOC();
    const uv = curve.Value(parameter);
    try {
      const point = target.Value(uv.X(), uv.Y());
      try {
        return images.of(source, point, oc.BRep_Tool.Tolerance(source));
      } finally {
        point.delete();
      }
    } finally {
      uv.delete();
    }
  }

  /** The cylinder `face` lies on, as the face sits (its location applied); refused for a face of any other surface. */
  private static cylinderOf(face: TopoDS_Face): { surface: SurfaceFrame; radius: number } {
    const oc = getOC();
    const adaptor = new oc.BRepAdaptor_Surface(face, false);
    try {
      if (adaptor.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Cylinder) {
        throw new Error("BendZone: a bend face is not cylindrical");
      }
      const cylinder = adaptor.Cylinder();
      try {
        const position = cylinder.Position();
        try {
          return { surface: BendZone.frameOf(position), radius: cylinder.Radius() };
        } finally {
          position.delete();
        }
      } finally {
        cylinder.delete();
      }
    } finally {
      adaptor.delete();
    }
  }

  /** The cone `face` lies on, as the face sits: its frame, its radius at the frame's origin, its signed half-angle and its apex. */
  private static coneOf(face: TopoDS_Face): { surface: SurfaceFrame; radius: number; semiAngle: number; apex: Point } {
    const oc = getOC();
    const adaptor = new oc.BRepAdaptor_Surface(face, false);
    try {
      if (adaptor.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Cone) {
        throw new Error("BendZone: a conical bend's face is not on a cone");
      }
      const cone = adaptor.Cone();
      try {
        const position = cone.Position();
        try {
          return {
            surface: BendZone.frameOf(position),
            radius: cone.RefRadius(),
            semiAngle: cone.SemiAngle(),
            apex: Convert.toPoint(cone.Apex(), true),
          };
        } finally {
          position.delete();
        }
      } finally {
        cone.delete();
      }
    } finally {
      adaptor.delete();
    }
  }

  /** The frame of the cylinder or the cone `face` lies on. */
  private static roundOf(face: TopoDS_Face): { surface: SurfaceFrame } {
    const oc = getOC();
    const adaptor = new oc.BRepAdaptor_Surface(face, false);
    try {
      return adaptor.GetType() === oc.GeomAbs_SurfaceType.GeomAbs_Cone ? BendZone.coneOf(face) : BendZone.cylinderOf(face);
    } finally {
      adaptor.delete();
    }
  }

  /** The plane `face` lies on, as the face sits; refused for a face of any other surface. */
  private static planeOf(face: TopoDS_Face): SurfaceFrame {
    const oc = getOC();
    const adaptor = new oc.BRepAdaptor_Surface(face, false);
    try {
      if (adaptor.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Plane) {
        throw new Error("BendZone: a flat face is not planar");
      }
      const plane = adaptor.Plane();
      try {
        const position = plane.Position();
        try {
          return BendZone.frameOf(position);
        } finally {
          position.delete();
        }
      } finally {
        plane.delete();
      }
    } finally {
      adaptor.delete();
    }
  }

  private static frameOf(position: gp_Ax3): SurfaceFrame {
    return {
      origin: Convert.toPoint(position.Location(), true),
      x: Convert.toVector3dFromGpDir(position.XDirection(), true),
      y: Convert.toVector3dFromGpDir(position.YDirection(), true),
      z: Convert.toVector3dFromGpDir(position.Direction(), true),
    };
  }

  /** Whether the face looks away from the bend's axis (the outside of the bend), read at the middle of its parameters. */
  private static looksOutOfAxis(face: TopoDS_Face, frame: BendFrame): boolean {
    const uv = FaceOps.uvCentreRaw(face);
    const normal = FaceOps.outwardNormalRaw(face, uv);
    if (!normal) {
      throw new Error("BendZone: a bend face has no normal");
    }
    const offset = frame.origin.vectorTo(FaceOps.pointAtRaw(face, uv));
    const radial = offset.subtract(frame.axis.multiply(offset.dot(frame.axis)));
    return normal.dot(radial) > 0;
  }

  /** A plane through `origin` facing `normal`, its parameters along `xDirection` and `normal × xDirection`. */
  private static planeSurface(origin: Point, normal: Vector3d, xDirection: Vector3d): Geom_Surface {
    const oc = getOC();
    const [location, disposeLocation] = Convert.toGpPnt(origin);
    const [n, disposeN] = Convert.toGpDir(normal);
    const [x, disposeX] = Convert.toGpDir(xDirection);
    const frame = new oc.gp_Ax3(location, n, x);
    try {
      return new oc.Geom_Plane(frame);
    } finally {
      frame.delete();
      disposeX();
      disposeN();
      disposeLocation();
    }
  }

  /**
   * The cylinder of `radius` about the bend's axis, its u the angle from the
   * start line and its v the axial position. Seen from outside it is
   * right-handed (its normal looks out of the axis); for the inside of the
   * bend it is left-handed, so its normal looks into the axis and u turns the
   * other way.
   */
  private static cylinderSurface(frame: BendFrame, radius: number, outside: boolean): Geom_Surface {
    const oc = getOC();
    const [location, disposeLocation] = Convert.toGpPnt(frame.origin);
    const [z, disposeZ] = Convert.toGpDir(frame.axis);
    const [x, disposeX] = Convert.toGpDir(frame.start);
    const placement = new oc.gp_Ax3(location, z, x);
    try {
      if (!outside) {
        placement.YReverse();
      }
      return new oc.Geom_CylindricalSurface(placement, radius);
    } finally {
      placement.delete();
      disposeX();
      disposeZ();
      disposeLocation();
    }
  }
}

/**
 * The vertices of a rebuilt face, one per vertex of the face it was rebuilt
 * from, so the rebuilt edges join as the source's did. A source vertex met
 * again far from its image (the two sides of a seam) gets a vertex of its own.
 */
class VertexImages {
  private readonly entries: { source: TopoDS_Vertex; image: TopoDS_Vertex; x: number; y: number; z: number; tolerance: number }[] = [];

  constructor(private readonly builder: BRep_Builder) {}

  /** The image of `source` at `point`; takes `source` (deleted here or kept and deleted with the rest). The image is this map's. */
  of(source: TopoDS_Vertex, point: gp_Pnt, sourceTolerance: number): TopoDS_Vertex {
    const x = point.X(), y = point.Y(), z = point.Z();
    for (const entry of this.entries) {
      if (!entry.source.IsSame(source)) {
        continue;
      }
      const distance = Math.hypot(entry.x - x, entry.y - y, entry.z - z);
      if (distance > VertexImages.SEAM_GAP) {
        continue;
      }
      if (distance > entry.tolerance) {
        entry.tolerance = distance * 1.01;
        this.builder.UpdateVertex(entry.image, entry.tolerance);
      }
      source.delete();
      return entry.image;
    }
    const oc = getOC();
    const image = new oc.TopoDS_Vertex();
    const tolerance = Math.max(2 * sourceTolerance, 1e-7);
    this.builder.MakeVertex(image, point, tolerance);
    this.entries.push({ source, image, x, y, z, tolerance });
    return image;
  }

  delete(): void {
    for (const entry of this.entries) {
      entry.source.delete();
      entry.image.delete();
    }
    this.entries.length = 0;
  }

  /** Farther apart than this, two images of one source vertex are two vertices. */
  private static readonly SEAM_GAP = 1e-3;
}
