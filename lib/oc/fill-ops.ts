import type { GeomAbs_Shape, TopAbs_ShapeEnum, TopoDS_Edge, TopoDS_Face } from "ocjs-fluidcad";
import { getOC } from "./init.js";
import { Convert } from "./convert.js";
import { EdgeOps } from "./edge-ops.js";
import { describeOcException } from "./errors.js";
import { Explorer } from "./explorer.js";
import { FaceOps } from "./face-ops.js";
import { KernelTraps } from "./kernel-traps.js";
import { ShapeOps } from "./shape-ops.js";
import { requireValidSheet } from "./sheet-validation.js";
import { WireOps, type WalkStep } from "./wire-ops.js";
import { Face } from "../common/face.js";
import type { Edge } from "../common/edge.js";
import { Point } from "../math/point.js";
import { Vector3d } from "../math/vector3d.js";

/** How a fill meets a face beside its boundary: tangent or curvature. */
export type FillOrder = 'g1' | 'g2';

/** One edge of a fill's boundary, as the loop's walk runs it. */
export type FillBoundaryEdge = WalkStep & {
  /**
   * The face to be continuous with, and how far. The edge must be an edge
   * of that face — the face's own, not a copy. Absent: position only.
   */
  support?: { face: Face; order: FillOrder };
};

export type FillRequest = {
  /** The closed loop, in walk order. */
  edges: FillBoundaryEdge[];
  /** The tolerance the loop's ends were joined within. */
  tolerance: number;
  /** Points the surface must pass through. */
  guidePoints: Point[];
  /** Curves the surface must pass through, inside the loop. */
  guideCurves: Edge[];
};

/**
 * A fill and how well it met what was asked. As the kernel measured it:
 * the largest distance to the boundary (`positionError`); the largest
 * angle, in radians, to a support face along a tangent or curvature edge;
 * the largest difference of curvature, per unit of length, along a
 * curvature edge. As measured here on the face, since the kernel's
 * position error leaves most of it out: the largest distance to a guide
 * point or to a point sampled along a guide curve (`guideError`). Each is
 * absent where nothing asked for it.
 */
export type FillResult = {
  face: Face;
  positionError: number;
  guideError?: number;
  tangentError?: number;
  curvatureError?: number;
};

/**
 * Fills a closed loop of edges with one face: a plane where the loop is
 * flat and nothing else is asked, else a surface fitted to the boundary,
 * to the faces it is to be continuous with and to the guides
 * (`BRepOffsetAPI_MakeFilling`). The face belongs to the caller; nothing
 * of it is a shape of its sources.
 */
export class FillOps {

  /**
   * The order of the energy the fitted surface minimises for each level of
   * continuity asked: the kernel's own rule, two above the highest order
   * of constraint, and never under its default of 3. At the default, a
   * curvature constraint is not met — measured on a 60° gap in a pipe of
   * radius 10: a curvature error of 0.4 per mm at 3, 6.6e-5 at 4.
   */
  private static readonly DEGREE: Record<'g0' | FillOrder, number> = { g0: 3, g1: 3, g2: 4 };

  /**
   * The fill of `request`. Refused, as a plain error saying what went
   * wrong, when the kernel finds no surface, or finds one whose face is
   * not sound: a caller says so in its own words. A surface that is sound
   * and misses what was asked is not refused: the errors measured come
   * back with it.
   */
  static fill(request: FillRequest): FillResult {
    const plain = request.edges.every(edge => !edge.support)
      && request.guidePoints.length === 0 && request.guideCurves.length === 0;
    if (plain && WireOps.planeOfEdges(request.edges.map(step => step.edge))) {
      return { face: FillOps.flat(request), positionError: 0 };
    }
    return FillOps.fitted(request);
  }

  /**
   * Where the loop crosses or touches itself away from the ends its edges
   * share, or null where it does not: a point two of its edges both pass
   * within `request.tolerance` of that is an end of neither's — or of one
   * only, an edge running into the middle of another. No surface is
   * bounded by such a loop, whatever the kernel says of its attempt.
   */
  static crossing(request: Pick<FillRequest, 'edges' | 'tolerance'>): Point | null {
    const oc = getOC();
    const tolerance = Math.max(request.tolerance, 1e-6);
    const edges = request.edges.map(step => step.edge);
    const ends = edges.map(edge => [edge.getFirstVertex(), edge.getLastVertex()].map(vertex => {
      try {
        return vertex.toPoint();
      } finally {
        vertex.dispose();
      }
    }));
    const atEndOf = (i: number, point: Point) => ends[i].some(end => end.distanceTo(point) <= tolerance * 10);
    for (let i = 0; i < edges.length; i++) {
      for (let j = i + 1; j < edges.length; j++) {
        const progress = new oc.Message_ProgressRange();
        const extrema = new oc.BRepExtrema_DistShapeShape(
          edges[i].getShape(), edges[j].getShape(),
          oc.Extrema_ExtFlag.Extrema_ExtFlag_MIN, oc.Extrema_ExtAlgo.Extrema_ExtAlgo_Grad, progress,
        );
        try {
          if (!extrema.IsDone() || extrema.Value() > tolerance) {
            continue;
          }
          for (let k = 1; k <= extrema.NbSolution(); k++) {
            const raw = extrema.PointOnShape1(k);
            const point = new Point(raw.X(), raw.Y(), raw.Z());
            raw.delete();
            if (!(atEndOf(i, point) && atEndOf(j, point))) {
              return point;
            }
          }
        } finally {
          extrema.delete();
          progress.delete();
        }
      }
    }
    return null;
  }

  /**
   * The flat fill: the plane of the loop, trimmed by it. An exact plane,
   * where the fitted surface of a flat loop would be a spline that happens
   * to be flat.
   */
  private static flat(request: FillRequest): Face {
    const oc = getOC();
    const wire = WireOps.wireAlong(request.edges, request.tolerance, true);
    const raw = oc.TopoDS.Wire(wire.getShape());
    const maker = new oc.BRepBuilderAPI_MakeFace(raw, true);
    try {
      if (!maker.IsDone()) {
        throw new Error(`the kernel made no flat face of the boundary`);
      }
      return FillOps.sound(maker.Face());
    } finally {
      maker.delete();
      raw.delete();
      wire.dispose();
    }
  }

  private static fitted(request: FillRequest): FillResult {
    const oc = getOC();
    const orders = request.edges.map(edge => edge.support?.order ?? 'g0');
    const highest = orders.includes('g2') ? 'g2' : orders.includes('g1') ? 'g1' : 'g0';
    const maker = new oc.BRepOffsetAPI_MakeFilling(FillOps.DEGREE[highest]);
    const start = FillOps.leaningStart(request);
    try {
      if (start) {
        maker.LoadInitSurface(start);
      }
      for (const { edge, support } of request.edges) {
        FillOps.withRaw(edge, raw => {
          if (support) {
            FillOps.addSupported(maker, raw, support);
          } else {
            maker.Add(raw, FillOps.order('g0'), true);
          }
        });
      }
      for (const curve of request.guideCurves) {
        FillOps.withRaw(curve, raw => maker.Add(raw, FillOps.order('g0'), false));
      }
      for (const point of request.guidePoints) {
        const [gp, dispose] = Convert.toGpPnt(point);
        try {
          maker.Add(gp);
        } finally {
          dispose();
        }
      }
      FillOps.build(maker);
      const positionError = maker.G0Error();
      const made = maker.Shape();
      let face: Face;
      try {
        face = FillOps.sound(oc.TopoDS.Face(made), positionError);
      } finally {
        made.delete();
      }
      try {
        if (FillOps.strays(face, request)) {
          throw new Error(`the surface the kernel fitted reaches far beyond the boundary`);
        }
        const guided = [...request.guidePoints, ...request.guideCurves.flatMap(FillOps.samplesOf)];
        return {
          face,
          positionError,
          ...(guided.length > 0 ? { guideError: Math.max(...guided.map(point => EdgeOps.distancePointToShapeRaw(point, face.getShape()))) } : {}),
          ...(highest !== 'g0' ? { tangentError: maker.G1Error() } : {}),
          ...(highest === 'g2' ? { curvatureError: maker.G2Error() } : {}),
        };
      } catch (error) {
        face.dispose();
        throw error;
      }
    } finally {
      maker.delete();
      start?.delete();
    }
  }

  /** How many points along each boundary edge the boundary is read at to place a leaning start. */
  private static readonly BOUNDARY_SAMPLES = 8;

  /**
   * How far the faces the fill is to continue must lean out of the
   * boundary's plane, as the sine of the angle, before the fit is started
   * from a surface that leans with them ({@link leaningStart}). Measured
   * on the narrow end of cones of radius 10: started from the plane, the
   * fit is tangent to within 1e-6 rad up to a lean of 0.966 (a wall 75°
   * out of the plane), and from 0.985 (80°) on it blows up or stays flat.
   * Below the threshold the plane is the better start: with curvature
   * asked it is met to 1e-5 per mm, against 2e-2 from a leaning start.
   */
  private static readonly LEAN_THRESHOLD = 0.97;

  /**
   * The surface the fit starts from where the faces it is to continue
   * lean out of the boundary's plane to one side — the wall of a tube at
   * its end, which stands square to the opening. Left alone, the kernel
   * starts from the plane of the boundary and deforms it; a tangent that
   * far from the plane it does not reach, and hands back the flat face
   * (measured on the end of a tube of radius 10: 1.5708 rad off). Started
   * from a surface that already rises the way the faces go on, it does
   * (1.5e-4 rad).
   *
   * The start is the position-only fill of the same boundary through one
   * point: the boundary's centre, pushed along its plane's normal to the
   * side the faces continue to, by half the boundary's radius times the
   * lean — over a tube's end the fit then settles close to a hemisphere
   * (radius 10: a dome 10 high).
   * Null where no edge has a face to continue, where the faces lean less
   * than {@link LEAN_THRESHOLD} or to both sides (a gap between two
   * walls), or where no such start can be built: the fit then starts from
   * the plane, as it always did.
   */
  private static leaningStart(request: FillRequest): TopoDS_Face | null {
    if (request.edges.every(step => !step.support)) {
      return null;
    }
    const oc = getOC();
    const count = FillOps.BOUNDARY_SAMPLES;
    const points: Point[] = [];
    let onward = new Vector3d(0, 0, 0);
    let read = 0;
    for (const { edge, forward, support } of request.edges) {
      FillOps.withRaw(edge, raw => {
        const face = support ? oc.TopoDS.Face(support.face.getShape()) : null;
        const adaptor = new oc.BRepAdaptor_Curve(raw);
        const at = new oc.gp_Pnt();
        const along = new oc.gp_Vec();
        try {
          const [first, last] = [adaptor.FirstParameter(), adaptor.LastParameter()];
          const sense = face ? FillOps.senseIn(raw, face) : 0;
          for (let i = 0; i < count; i++) {
            // In the walk's order, so the points go round the loop once.
            const share = (i + 0.5) / count;
            const onCurve = forward ? share : 1 - share;
            adaptor.D1(first + (last - first) * onCurve, at, along);
            points.push(new Point(at.X(), at.Y(), at.Z()));
            const normal = face && sense !== 0 ? FaceOps.outwardNormalOnEdge(face, raw, onCurve) : null;
            if (normal) {
              // The face lies to the left of its edge, seen along its normal: onward is to the right.
              const tangent = new Vector3d(along.X(), along.Y(), along.Z()).normalize().multiply(sense);
              onward = onward.add(tangent.cross(normal));
              read++;
            }
          }
        } finally {
          along.delete();
          at.delete();
          adaptor.delete();
          face?.delete();
        }
      });
    }
    if (read === 0) {
      return null;
    }
    const centre = points.reduce((sum, point) => sum.add(new Vector3d(point.x, point.y, point.z)), new Vector3d(0, 0, 0)).divide(points.length);
    const spokes = points.map(point => new Vector3d(point.x, point.y, point.z).subtract(centre));
    // The normal of the plane nearest the loop: the sum of the triangles it fans into from its centre.
    const fan = spokes.reduce((sum, spoke, i) => sum.add(spoke.cross(spokes[(i + 1) % spokes.length])), new Vector3d(0, 0, 0));
    if (fan.isZero(1e-12)) {
      return null;
    }
    const normal = fan.normalize();
    const lean = onward.divide(read).dot(normal);
    if (Math.abs(lean) < FillOps.LEAN_THRESHOLD) {
      return null;
    }
    const radius = spokes.reduce((sum, spoke) => sum + spoke.length(), 0) / spokes.length;
    const apex = centre.add(normal.multiply(lean * radius / 2));
    return FillOps.through(request, new Point(apex.x, apex.y, apex.z));
  }

  /**
   * `face` turned, where need be, to go on from the faces beside its
   * boundary as the faces of one shell do: each walks the edge it shares
   * with the next the other way, so their normals keep to one side. A fill
   * is new geometry whose side the kernel picks from the order its edges
   * come in — the same rim read in another order gave the other side — so
   * a surface that closes an opening is turned to face as the faces round
   * the opening do: out of the solid the opening was cut in. Each pair is
   * a boundary edge and the one face of a body beside it (a rim edge); the
   * pairs vote, and a face they mostly find running the same way as its
   * neighbours is handed back reversed, `face` freed. `face` itself where
   * it already runs right, or where no pair can be read.
   */
  static continuing(face: Face, pairs: readonly { edge: Edge; neighbour: Face }[]): Face {
    const oc = getOC();
    let vote = 0;
    const found = Explorer.findShapes(face.getShape(), oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum);
    const own = found.map(raw => oc.TopoDS.Edge(raw));
    try {
      for (const { edge, neighbour } of pairs) {
        FillOps.withRaw(edge, raw => {
          const across = oc.TopoDS.Face(neighbour.getShape());
          try {
            const sense = FillOps.senseIn(raw, across);
            if (sense === 0) {
              return;
            }
            const mid = EdgeOps.getEdgeMidPointRaw(raw);
            // The face's own edge along this one: the fill's edges are its
            // own, made along the boundary, so they are found by place.
            const along = own.find(candidate => EdgeOps.getEdgeMidPointRaw(candidate).distanceTo(mid) < FillOps.ALONG_TOLERANCE * Math.max(1, EdgeOps.getEdgeLengthRaw(raw)));
            if (!along) {
              return;
            }
            const theirs = FillOps.midTangent(raw).multiply(sense);
            const ours = FillOps.midTangent(along).multiply(along.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED ? -1 : 1);
            vote += ours.dot(theirs) < 0 ? 1 : -1;
          } finally {
            across.delete();
          }
        });
      }
    } finally {
      own.forEach(edge => edge.delete());
      found.forEach(raw => raw.delete());
    }
    if (vote >= 0) {
      return face;
    }
    const flipped = face.getShape().Reversed();
    try {
      const reversed = Face.fromTopoDSFace(oc.TopoDS.Face(flipped));
      face.dispose();
      return reversed;
    } finally {
      flipped.delete();
    }
  }

  /** How close, as a share of the boundary edge's length (or of one unit for a short edge), a face's edge's middle must lie to a boundary edge's to be taken as running along it. */
  private static readonly ALONG_TOLERANCE = 1e-3;

  /** The edge's unit tangent at its mid-parameter, along its curve. */
  private static midTangent(edge: TopoDS_Edge): Vector3d {
    const oc = getOC();
    const adaptor = new oc.BRepAdaptor_Curve(edge);
    const at = new oc.gp_Pnt();
    const along = new oc.gp_Vec();
    try {
      adaptor.D1((adaptor.FirstParameter() + adaptor.LastParameter()) / 2, at, along);
      return new Vector3d(along.X(), along.Y(), along.Z()).normalize();
    } finally {
      along.delete();
      at.delete();
      adaptor.delete();
    }
  }

  /**
   * Which way an edge runs in a face's own boundary against the way its
   * curve runs: 1 the same way, -1 against it, 0 where the edge is not an
   * edge of the face.
   */
  private static senseIn(edge: TopoDS_Edge, face: TopoDS_Face): 1 | -1 | 0 {
    const oc = getOC();
    const edges = Explorer.findShapes(face, oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum);
    try {
      const own = edges.find(candidate => candidate.IsSame(edge));
      if (!own) {
        return 0;
      }
      return own.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED ? -1 : 1;
    } finally {
      edges.forEach(candidate => candidate.delete());
    }
  }

  /** The position-only fill of the request's boundary through `point`, as a raw face the caller frees; null where the kernel makes none. */
  private static through(request: FillRequest, point: Point): TopoDS_Face | null {
    const oc = getOC();
    const maker = new oc.BRepOffsetAPI_MakeFilling();
    const [gp, dispose] = Convert.toGpPnt(point);
    try {
      for (const { edge } of request.edges) {
        FillOps.withRaw(edge, raw => maker.Add(raw, FillOps.order('g0'), true));
      }
      maker.Add(gp);
      FillOps.build(maker);
      const made = maker.Shape();
      try {
        return oc.TopoDS.Face(made);
      } finally {
        made.delete();
      }
    } catch (error) {
      if (KernelTraps.isTrap(error)) {
        throw error;
      }
      return null;
    } finally {
      dispose();
      maker.delete();
    }
  }

  /**
   * Adds a boundary edge with the face it is to be continuous with. The
   * kernel reads the constraint off the edge's curve on that face and
   * traps where there is none — a copy of the edge, an edge of another
   * face — so that is refused here first.
   */
  private static addSupported(
    maker: InstanceType<ReturnType<typeof getOC>["BRepOffsetAPI_MakeFilling"]>,
    edge: TopoDS_Edge,
    support: NonNullable<FillBoundaryEdge["support"]>,
  ): void {
    const oc = getOC();
    const face: TopoDS_Face = oc.TopoDS.Face(support.face.getShape());
    const onFace = oc.BRep_ToolExt.CurveOnFace(edge, face);
    try {
      if (!onFace.returnValue) {
        throw new Error(`a boundary edge is not an edge of the face it is to be continuous with`);
      }
      maker.Add(edge, face, FillOps.order(support.order), true);
    } finally {
      onFace.returnValue?.delete();
      onFace[Symbol.dispose]?.();
      face.delete();
    }
  }

  /**
   * Runs the fit. The kernel says a boundary it cannot fit in two ways: it
   * raises, or it finishes not done. Both are the one refusal; a trap is
   * passed on as it is.
   */
  private static build(maker: { Build(): void; IsDone(): boolean }): void {
    try {
      maker.Build();
    } catch (error) {
      if (KernelTraps.isTrap(error)) {
        throw error;
      }
      throw new Error(`the kernel found no surface (${describeOcException(error).replace(/[:\s]+$/, '')})`);
    }
    if (!maker.IsDone()) {
      throw new Error(`the kernel found no surface`);
    }
  }

  /**
   * The raw face wrapped, once it is checked to be sound; refused
   * otherwise, with the position error the fit reached when there is one,
   * and the raw face freed.
   */
  private static sound(raw: TopoDS_Face, positionError?: number): Face {
    try {
      requireValidSheet(raw, 'fill');
    } catch (error) {
      raw.delete();
      const reached = positionError === undefined ? '' : `; it is up to ${+positionError.toPrecision(2)} away from the boundary`;
      throw new Error(`the surface the kernel fitted is not sound${reached}`, { cause: error });
    }
    return Face.fromTopoDSFace(raw);
  }

  /**
   * Whether a fitted face reaches farther past what it was fitted to — the
   * boundary and the guides — than their own size: a surface the kernel
   * calls done and sound where the constraints fight each other, blown up
   * to many times the opening. A fill that bulges stays well inside.
   */
  private static strays(face: Face, request: FillRequest): boolean {
    const curves = ShapeOps.makeCompoundRaw([...request.edges.map(step => step.edge), ...request.guideCurves].map(edge => edge.getShape()));
    try {
      const box = ShapeOps.getBoundingBoxRaw(curves);
      for (const point of request.guidePoints) {
        box.minX = Math.min(box.minX, point.x); box.maxX = Math.max(box.maxX, point.x);
        box.minY = Math.min(box.minY, point.y); box.maxY = Math.max(box.maxY, point.y);
        box.minZ = Math.min(box.minZ, point.z); box.maxZ = Math.max(box.maxZ, point.z);
      }
      const size = Math.hypot(box.maxX - box.minX, box.maxY - box.minY, box.maxZ - box.minZ);
      return ShapeOps.reachesBeyond(ShapeOps.getExactBoundingBox(face), box, size);
    } finally {
      curves.delete();
    }
  }

  /**
   * The kernel's value for a level of continuity. The filling algorithm
   * reads the order by the value's place in the enumeration (0, 1, 2), not
   * by its name: place 2 is `GeomAbs_C1`, and `GeomAbs_G2`, at place 3, is
   * refused ("The continuity is not G0 G1 or G2"). So curvature is asked
   * with `GeomAbs_C1`; the result measures as curvature-continuous.
   */
  private static order(order: 'g0' | FillOrder): GeomAbs_Shape {
    const shape = getOC().GeomAbs_Shape;
    return (order === 'g0' ? shape.GeomAbs_C0 : order === 'g1' ? shape.GeomAbs_G1 : shape.GeomAbs_C1) as GeomAbs_Shape;
  }

  /** How many points along a guide curve its distance to the fill is measured at, both ends among them. */
  private static readonly GUIDE_SAMPLES = 9;

  /** Points spread evenly along a guide curve, from its start to its end. */
  private static samplesOf(curve: Edge): Point[] {
    const last = FillOps.GUIDE_SAMPLES - 1;
    return FillOps.withRaw(curve, raw => Array.from({ length: FillOps.GUIDE_SAMPLES }, (_, i) => EdgeOps.pointAlongRaw(raw, i / last)));
  }

  /** What `use` makes of the edge's raw handle, which is freed after. */
  private static withRaw<T>(edge: Edge, use: (raw: TopoDS_Edge) => T): T {
    const raw = getOC().TopoDS.Edge(edge.getShape());
    try {
      return use(raw);
    } finally {
      raw.delete();
    }
  }
}
