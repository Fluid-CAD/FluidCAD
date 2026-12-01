import type { TopoDS_Edge, TopoDS_Shape, TopoDS_Vertex } from "ocjs-fluidcad";
import { getOC } from "./init.js";
import { Convert } from "./convert.js";
import { Axis } from "../math/axis.js";
import { Point } from "../math/point.js";
import { Vector3d } from "../math/vector3d.js";
import { Edge } from "../common/edge.js";
import { Shape } from "../common/shape.js";
import { Vertex } from "../common/vertex.js";
import { Explorer } from "./explorer.js";
import { EdgeQuery } from "./edge-query.js";
import { CurveClass, CurveClassifier } from "./curve-classifier.js";
import { mmTol } from "../units/tolerance.js";
import { BooleanBuilders } from "./boolean-builders.js";

// A wrapper's OC shape never changes while it lives, so its two end points
// are read once.
const endPoints = new WeakMap<Edge, readonly [Point, Point]>();

export class EdgeOps {
  // Wrapper methods (public API for external callers)

  /** The points of the edge's first and last vertices (see {@link endPointsRaw}), kept per wrapper. */
  static endPoints(edge: Edge): readonly [Point, Point] {
    let points = endPoints.get(edge);
    if (!points) {
      points = EdgeOps.endPointsRaw(edge.getShape() as TopoDS_Edge);
      endPoints.set(edge, points);
    }
    return points;
  }
  static getFirstVertex(edge: Edge): Vertex {
    return Vertex.fromTopoDSVertex(EdgeOps.getFirstVertexRaw(edge.getShape() as TopoDS_Edge));
  }

  static getLastVertex(edge: Edge): Vertex {
    return Vertex.fromTopoDSVertex(EdgeOps.getLastVertexRaw(edge.getShape() as TopoDS_Edge));
  }

  /** {@link edgeToAxisRaw}, answered from the wrapper's cached class. */
  static edgeToAxis(edge: Edge): Axis {
    return EdgeOps.axisOf(CurveClassifier.classify(edge));
  }

  static axisToEdge(axis: Axis): Edge {
    return Edge.fromTopoDSEdge(EdgeOps.axisToEdgeRaw(axis));
  }

  static makeLineEdge(p1: Point, p2: Point): Edge {
    const oc = getOC();
    const [gp1, dispose1] = Convert.toGpPnt(p1);
    const [gp2, dispose2] = Convert.toGpPnt(p2);
    const edgeMaker = new oc.BRepBuilderAPI_MakeEdge(gp1, gp2);

    if (!edgeMaker.IsDone()) {
      edgeMaker.delete();
      dispose1();
      dispose2();
      throw new Error("Failed to create line edge");
    }

    const edge = edgeMaker.Edge();
    edgeMaker.delete();
    dispose1();
    dispose2();
    return Edge.fromTopoDSEdge(edge);
  }

  static getVertexPoint(vertex: Vertex): Point {
    return EdgeOps.getVertexPointRaw(vertex.getShape() as TopoDS_Vertex);
  }

  static getEdgeMidPoint(edge: Edge): Point {
    return EdgeOps.getEdgeMidPointRaw(edge.getShape() as TopoDS_Edge);
  }

  static reverseEdge(edge: Edge): Edge {
    return Edge.fromTopoDSEdge(EdgeOps.reverseEdgeRaw(edge.getShape() as TopoDS_Edge));
  }

  static getEdgeOrientation(edge: Edge): number {
    return EdgeOps.getEdgeOrientationRaw(edge.getShape() as TopoDS_Edge);
  }

  static getEdgeTangentAtEnd(edge: Edge): Vector3d {
    return EdgeOps.getEdgeTangentAtEndRaw(edge.getShape() as TopoDS_Edge);
  }

  static makeEdgeFromCurveAndVertices(curve: any, v1: Vertex, v2: Vertex): Edge {
    return Edge.fromTopoDSEdge(
      EdgeOps.makeEdgeFromCurveAndVerticesRaw(curve, v1.getShape() as TopoDS_Vertex, v2.getShape() as TopoDS_Vertex)
    );
  }

  // Raw methods (for oc-internal and common/ use)
  static getFirstVertexRaw(edge: TopoDS_Edge): TopoDS_Vertex {
    const oc = getOC();
    return oc.TopExp.FirstVertex(edge, true);
  }

  static getLastVertexRaw(edge: TopoDS_Edge): TopoDS_Vertex {
    const oc = getOC();
    return oc.TopExp.LastVertex(edge, true);
  }

  /** The points of the edge's first and last vertices, in the edge's own direction. */
  static endPointsRaw(edge: TopoDS_Edge): [Point, Point] {
    const first = EdgeOps.getFirstVertexRaw(edge);
    const last = EdgeOps.getLastVertexRaw(edge);
    try {
      return [EdgeOps.getVertexPointRaw(first), EdgeOps.getVertexPointRaw(last)];
    } finally {
      last.delete();
      first.delete();
    }
  }

  /**
   * The line a straight edge lies on, as an axis: a native line's own, or
   * the one {@link CurveClassifier} recovers from a straight B-spline.
   */
  static edgeToAxisRaw(edge: TopoDS_Edge): Axis {
    return EdgeOps.axisOf(CurveClassifier.classifyRaw(edge));
  }

  private static axisOf(curve: CurveClass): Axis {
    if (curve.kind !== 'line' || !curve.origin || !curve.direction) {
      throw new Error("Edge does not represent a line and cannot be converted to an axis");
    }
    return new Axis(curve.origin, curve.direction);
  }

  static axisToEdgeRaw(axis: Axis): TopoDS_Edge {
    const oc = getOC();

    // A 300 mm visual half-length, in the document's unit.
    const length = mmTol(300);

    const start = new oc.gp_Pnt(axis.origin.x + (axis.direction.x * -length),
      axis.origin.y + (axis.direction.y * -length),
      axis.origin.z + (axis.direction.z * -length)
    );

    const end = new oc.gp_Pnt(
      axis.origin.x + (axis.direction.x * length),
      axis.origin.y + (axis.direction.y * length),
      axis.origin.z + (axis.direction.z * length),
    );

    const edgeMaker = new oc.BRepBuilderAPI_MakeEdge(start, end);
    const edge = edgeMaker.Edge();
    edgeMaker.delete();
    start.delete();
    end.delete();

    return edge;
  }

  static edgeMiddlePoint(edge: TopoDS_Edge) {
    const oc = getOC();

    const curveAdaptor = new oc.BRepAdaptor_Curve(oc.TopoDS.Edge(edge));

    const midParam = (curveAdaptor.FirstParameter() + curveAdaptor.LastParameter()) / 2.0;
    const midPoint = curveAdaptor.Value(midParam);

    const result = new oc.gp_Pnt(midPoint.X(), midPoint.Y(), midPoint.Z());

    curveAdaptor.delete();

    return result;
  }

  static getVertexPointRaw(vertex: TopoDS_Vertex): Point {
    const oc = getOC();
    const pnt = oc.BRep_Tool.Pnt(vertex);
    const result = new Point(pnt.X(), pnt.Y(), pnt.Z());
    pnt.delete();
    return result;
  }

  static getEdgeMidPointRaw(edge: TopoDS_Edge): Point {
    const oc = getOC();
    const adaptor = new oc.BRepAdaptor_Curve(edge);
    const mid = adaptor.Value((adaptor.FirstParameter() + adaptor.LastParameter()) / 2);
    const result = new Point(mid.X(), mid.Y(), mid.Z());
    mid.delete();
    adaptor.delete();
    return result;
  }

  /**
   * Splits an edge at its parametric midpoint into two edges on the same
   * curve, in the curve's own direction. Returns the pieces and the new
   * shared vertex position.
   */
  static splitEdgeAtMid(edge: Edge): { pieces: [Edge, Edge]; point: Point } {
    const oc = getOC();
    const info = oc.BRep_Tool.Curve(edge.getShape(), 0, 1);
    try {
      const mid = (info.First + info.Last) / 2;
      const pieces = [[info.First, mid], [mid, info.Last]].map(([from, to]) => {
        const maker = new oc.BRepBuilderAPI_MakeEdge(info.returnValue, from, to);
        try {
          if (!maker.IsDone()) {
            throw new Error("Failed to split edge: " + maker.Error());
          }
          return Edge.fromTopoDSEdge(maker.Edge());
        } finally {
          maker.delete();
        }
      }) as [Edge, Edge];
      const pnt = new oc.gp_Pnt();
      info.returnValue.D0(mid, pnt);
      const point = new Point(pnt.X(), pnt.Y(), pnt.Z());
      pnt.delete();
      return { pieces, point };
    } finally {
      // The curve handle the read hands back is the caller's to release.
      info[Symbol.dispose]();
    }
  }

  /**
   * The point `fraction` of the way along the edge's parameter range, in
   * the edge's traversal direction: 0 where it starts, 1 where it ends (a
   * reversed edge is walked from its curve's last parameter to its first).
   */
  static pointAlongRaw(edge: TopoDS_Edge, fraction: number): Point {
    const oc = getOC();
    const adaptor = new oc.BRepAdaptor_Curve(edge);
    try {
      const along = edge.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED ? 1 - fraction : fraction;
      return Convert.toPoint(adaptor.Value(adaptor.FirstParameter() + (adaptor.LastParameter() - adaptor.FirstParameter()) * along), true);
    } finally {
      adaptor.delete();
    }
  }

  static reverseEdgeRaw(edge: TopoDS_Edge): TopoDS_Edge {
    const oc = getOC();
    return oc.TopoDS.Edge(edge.Reversed());
  }

  static getEdgeOrientationRaw(edge: TopoDS_Edge): number {
    const oc = getOC();
    return edge.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED ? -1 : 1;
  }

  static getEdgeTangentAtEndRaw(edge: TopoDS_Edge): Vector3d {
    return EdgeOps.getEdgeTangentRaw(edge, "end");
  }

  static getEdgeTangentAtStartRaw(edge: TopoDS_Edge): Vector3d {
    return EdgeOps.getEdgeTangentRaw(edge, "start");
  }

  /**
   * Unit tangent at one end of the edge, in the edge's traversal direction
   * (a reversed edge is walked from its curve's last parameter to its first).
   * Evaluated through `BRepAdaptor_Curve`, whose parameter range is the
   * edge's own trim — the underlying `Geom_Curve` of an arc spans the whole
   * circle, so its first/last parameters say nothing about the edge's ends.
   */
  static getEdgeTangentRaw(edge: TopoDS_Edge, end: "start" | "end"): Vector3d {
    const oc = getOC();
    const isReversed = edge.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED;
    const adaptor = new oc.BRepAdaptor_Curve(edge);
    const atCurveEnd = (end === "end") !== isReversed;
    const param = atCurveEnd ? adaptor.LastParameter() : adaptor.FirstParameter();
    const edgeSign = isReversed ? -1 : 1;

    const tangentVec = new oc.gp_Vec();
    const pnt = new oc.gp_Pnt();
    adaptor.D1(param, pnt, tangentVec);
    const result = Convert.toVector3d(tangentVec, true).normalize().multiply(edgeSign);
    pnt.delete();
    adaptor.delete();

    return result;
  }

  /** Arc length of the edge, exact for any curve type. */
  static getEdgeLengthRaw(edge: TopoDS_Edge): number {
    const oc = getOC();
    const adaptor = new oc.BRepAdaptor_Curve(edge);
    const length = oc.GCPnts_AbscissaPoint.Length(adaptor);
    adaptor.delete();
    return length;
  }

  static makeEdgeFromCurveAndVerticesRaw(curve: any, v1: TopoDS_Vertex, v2: TopoDS_Vertex): TopoDS_Edge {
    const oc = getOC();
    // Handles are unwrapped in V8: pass the Geom_Curve straight to MakeEdge
    // (constructing the abstract oc.Geom_Curve base throws at runtime).
    const edgeMaker = new oc.BRepBuilderAPI_MakeEdge(curve, v1, v2);
    const edge = edgeMaker.Edge();
    edgeMaker.delete();
    return edge;
  }

  static toAnalyticEdge(edge: Edge, tolerance?: number): Edge {
    const raw = EdgeOps.toAnalyticEdgeRaw(edge.getShape() as TopoDS_Edge, tolerance);
    return raw === edge.getShape() ? edge : Edge.fromTopoDSEdge(raw);
  }

  /** Recognize an approximation-only edge (B-spline/bezier) as an analytic
   * line, circle or ellipse and rebuild it on the exact curve. Projection and
   * section algorithms emit B-splines even for straight/circular results;
   * those edges classify as 'other' and cannot join the sketch solver as
   * reference entities. Returns the input edge unchanged when it is already
   * analytic or nothing fits within tolerance. */
  static toAnalyticEdgeRaw(edge: TopoDS_Edge, tolerance?: number): TopoDS_Edge {
    const oc = getOC();
    const adaptor = new oc.BRepAdaptor_Curve(edge);
    const curveType = adaptor.GetType();
    adaptor.delete();
    if (curveType !== oc.GeomAbs_CurveType.GeomAbs_BSplineCurve
      && curveType !== oc.GeomAbs_CurveType.GeomAbs_BezierCurve) {
      return edge;
    }

    const curveResult = oc.BRep_Tool.Curve(edge, 0, 1);
    const curve = curveResult?.returnValue;
    if (!curve) {
      return edge;
    }

    // BRepAlgo_NormalProjection approximates to 1e-4 by default, so
    // recognition must admit at least that much deviation or a projected
    // straight edge stays a B-spline.
    const tol = tolerance ?? Math.max(oc.BRep_Tool.Tolerance(edge), mmTol(1e-4));
    const converted = oc.GeomConvert_CurveToAnaCurve.ComputeCurve(
      curve, tol, curveResult.First, curveResult.Last, 0, 0, 0,
      oc.GeomConvert_ConvType.GeomConvert_MinGap,
      oc.GeomAbs_CurveType.GeomAbs_Line,
    );
    const analytic = converted?.returnValue;
    if (!analytic) {
      return edge;
    }

    const maker = new oc.BRepBuilderAPI_MakeEdge(analytic, converted.cf, converted.cl);
    if (!maker.IsDone()) {
      maker.delete();
      return edge;
    }
    // Keep the original traversal direction — first/last vertices must not
    // swap under the caller's feet.
    const rebuilt = oc.TopoDS.Edge(maker.Edge().Oriented(edge.Orientation()));
    maker.delete();
    return rebuilt;
  }

  static splitEdges(edges: Edge[]): Edge[] {
    return EdgeOps.splitEdgesWithMapping(edges).edges;
  }

  static splitEdgesWithMapping(edges: Edge[]): {
    edges: Edge[];
    sourceIndex: number[];
  } {
    const oc = getOC();
    // Parameter-space dedup of split points; a line's parameter is arc length.
    const tol = mmTol(1e-7);

    // Extract individual edges (expand wires passed at runtime)
    const allEdges: TopoDS_Edge[] = [];
    const inputIndex: number[] = []; // maps allEdges index → original edges[] index
    for (let ei = 0; ei < edges.length; ei++) {
      const shape = edges[ei].getShape();
      if (shape.ShapeType() === oc.TopAbs_ShapeEnum.TopAbs_WIRE) {
        const wireEdges = Explorer.findShapes<TopoDS_Edge>(
          shape, oc.TopAbs_ShapeEnum.TopAbs_EDGE
        );
        for (const we of wireEdges) {
          allEdges.push(we);
          inputIndex.push(ei);
        }
      } else {
        allEdges.push(shape as TopoDS_Edge);
        inputIndex.push(ei);
      }
    }

    // Gather split parameters for each edge via IntTools_EdgeEdge
    const splitParams: number[][] = allEdges.map(() => []);

    for (let i = 0; i < allEdges.length; i++) {
      for (let j = i + 1; j < allEdges.length; j++) {
        const tool = new oc.IntTools_EdgeEdge(allEdges[i], allEdges[j]);
        tool.Perform();

        if (tool.IsDone()) {
          const parts = tool.CommonParts();
          for (let k = 1; k <= parts.Length(); k++) {
            const cp = parts.Value(k);
            if (cp.Type() === oc.TopAbs_ShapeEnum.TopAbs_VERTEX) {
              splitParams[i].push(cp.VertexParameter1());
              splitParams[j].push(cp.VertexParameter2());
            }
          }
        }

        tool.delete();
      }
    }

    // Split each edge at its collected intersection parameters
    const result: Edge[] = [];
    const sourceIndex: number[] = [];
    for (let i = 0; i < allEdges.length; i++) {
      const edge = allEdges[i];
      const params = splitParams[i];
      const srcIdx = inputIndex[i];

      if (params.length === 0) {
        result.push(Edge.fromTopoDSEdge(edge));
        sourceIndex.push(srcIdx);
        continue;
      }

      const adaptor = new oc.BRepAdaptor_Curve(edge);
      const first = adaptor.FirstParameter();
      const last = adaptor.LastParameter();
      const isClosed = adaptor.IsClosed();
      adaptor.delete();

      // Deduplicate and sort
      const sorted = [...params].sort((a, b) => a - b);
      const unique: number[] = [];
      for (const p of sorted) {
        if (unique.length === 0 || Math.abs(p - unique[unique.length - 1]) > tol) {
          unique.push(p);
        }
      }

      // For closed curves, deduplicate wrap-around (e.g. params near 0 and 2π are the same point)
      if (isClosed && unique.length >= 2) {
        const period = last - first;
        if (Math.abs(unique[unique.length - 1] - unique[0] - period) < tol) {
          unique.pop();
        }
      }

      // Filter out params at edge boundaries (skip for closed curves — their boundaries are the seam, not real endpoints)
      const interior = isClosed
        ? unique
        : unique.filter(p => p > first + tol && p < last - tol);

      if (interior.length === 0) {
        result.push(Edge.fromTopoDSEdge(edge));
        sourceIndex.push(srcIdx);
        continue;
      }

      // Get the underlying curve for creating sub-edges. Handles are unwrapped in
      // V8 — use the returned Geom_Curve directly (the abstract oc.Geom_Curve base
      // has no constructor).
      const geomCurve = oc.BRep_Tool.Curve(edge, 0, 1).returnValue;

      if (isClosed && interior.length >= 2) {
        // Closed curve: N split points → N arcs (no seam split)
        const period = last - first;
        for (let k = 0; k < interior.length; k++) {
          const u1 = interior[k];
          const u2 = k < interior.length - 1 ? interior[k + 1] : interior[0] + period;
          const maker = new oc.BRepBuilderAPI_MakeEdge(geomCurve, u1, u2);
          if (maker.IsDone()) {
            result.push(Edge.fromTopoDSEdge(maker.Edge()));
            sourceIndex.push(srcIdx);
          }
          maker.delete();
        }
      } else if (!isClosed) {
        // Open curve: include edge endpoints as boundaries
        const allParams = [first, ...interior, last];
        for (let k = 0; k < allParams.length - 1; k++) {
          const maker = new oc.BRepBuilderAPI_MakeEdge(geomCurve, allParams[k], allParams[k + 1]);
          if (maker.IsDone()) {
            result.push(Edge.fromTopoDSEdge(maker.Edge()));
            sourceIndex.push(srcIdx);
          }
          maker.delete();
        }
      } else {
        // Closed curve with < 2 split points: return as-is
        result.push(Edge.fromTopoDSEdge(edge));
        sourceIndex.push(srcIdx);
      }

      geomCurve.delete();
    }

    return { edges: result, sourceIndex };
  }

  /** Minimum distance from a point to an edge (or any shape); Infinity when the extrema fails. */
  static distancePointToEdge(point: Point, edge: Shape): number {
    return EdgeOps.distancePointToShapeRaw(point, edge.getShape());
  }

  /** The smallest distance from `point` to any raw shape — an edge, a wire, faces; Infinity when the kernel finds none. */
  static distancePointToShapeRaw(point: Point, shape: TopoDS_Shape): number {
    const oc = getOC();
    const gpPnt = new oc.gp_Pnt(point.x, point.y, point.z);
    const vertexMaker = new oc.BRepBuilderAPI_MakeVertex(gpPnt);
    const vertexShape = vertexMaker.Shape();
    gpPnt.delete();
    try {
      return EdgeOps.distanceBetweenRaw(vertexShape, shape);
    } finally {
      vertexShape.delete();
      vertexMaker.delete();
    }
  }

  /** The smallest distance between two raw shapes, anywhere along them; Infinity when the kernel finds none. */
  static distanceBetweenRaw(a: TopoDS_Shape, b: TopoDS_Shape): number {
    const oc = getOC();
    const progress = new oc.Message_ProgressRange();
    const extrema = new oc.BRepExtrema_DistShapeShape(
      a,
      b,
      oc.Extrema_ExtFlag.Extrema_ExtFlag_MIN,
      oc.Extrema_ExtAlgo.Extrema_ExtAlgo_Grad,
      progress,
    );
    try {
      return extrema.IsDone() ? extrema.Value() : Infinity;
    } finally {
      extrema.delete();
      progress.delete();
    }
  }

  /**
   * True when `part` lies on `whole`: interior sample points of `part` are all
   * within `tol` of `whole`. Curve-type agnostic (lines, arcs, ellipses,
   * beziers alike) — the geometric primitive for attributing split products
   * back to their source edges. Interior samples (never the endpoints, which
   * sit on every edge meeting at a junction) keep junction-adjacent segments
   * from matching their neighbors.
   */
  static edgeLiesOnEdge(part: Edge, whole: Edge, tol: number): boolean {
    return EdgeOps.edgeLiesOnEdges(part, [whole], tol);
  }

  /**
   * True when `part` lies on the union of `wholes`: every interior sample is
   * within `tol` of SOME edge of the set. The union form matters when the
   * set is a boundary decomposition that splits closed curves at their
   * period seam — a wrapped arc spans two boundary pieces, so no single-edge
   * containment can match it.
   */
  static edgeLiesOnEdges(part: Edge, wholes: Edge[], tol: number): boolean {
    return EdgeOps.edgeLiesOnRaw(part.getShape() as TopoDS_Edge, wholes.map(whole => whole.getShape()), tol);
  }

  /**
   * {@link edgeLiesOnEdges} for raw shapes, and for any shape the edge may
   * lie on — edges, faces, a surface: every interior sample of `part` is
   * within `tol` of some shape of `wholes`.
   */
  static edgeLiesOnRaw(part: TopoDS_Edge, wholes: readonly TopoDS_Shape[], tol: number): boolean {
    let params: { first: number; last: number };
    try {
      params = EdgeQuery.getEdgeCurveParamsRaw(part);
    } catch {
      return false;
    }

    for (const t of [0.25, 0.5, 0.75]) {
      let point: Point;
      try {
        point = EdgeQuery.sampleEdgeCurvePointRaw(part, params.first + (params.last - params.first) * t);
      } catch {
        return false;
      }
      if (!wholes.some(whole => EdgeOps.distancePointToShapeRaw(point, whole) <= tol)) {
        return false;
      }
    }
    return true;
  }

  static findNearestEdgeIndex(edges: Edge[], point: Point, tolerance: number = -1): number {
    const indices = EdgeOps.findNearestEdgeIndices(edges, point, tolerance);
    return indices.length > 0 ? indices[0] : -1;
  }

  static findNearestEdgeIndices(edges: Edge[], point: Point, tolerance: number = -1): number[] {
    const oc = getOC();
    const DISTANCE_EPSILON = mmTol(1e-6);

    const gpPnt = new oc.gp_Pnt(point.x, point.y, point.z);
    const vertexMaker = new oc.BRepBuilderAPI_MakeVertex(gpPnt);
    const vertexShape = vertexMaker.Shape();
    gpPnt.delete();

    let minDist = Infinity;
    const distances: number[] = [];

    const progress = new oc.Message_ProgressRange();
    for (let i = 0; i < edges.length; i++) {
      const distCalc = new oc.BRepExtrema_DistShapeShape(
        vertexShape,
        edges[i].getShape(),
        oc.Extrema_ExtFlag.Extrema_ExtFlag_MIN,
        oc.Extrema_ExtAlgo.Extrema_ExtAlgo_Grad,
        progress,
      );
      if (distCalc.IsDone()) {
        const d = distCalc.Value();
        distances[i] = d;
        if (d < minDist) {
          minDist = d;
        }
      } else {
        distances[i] = Infinity;
      }
      distCalc.delete();
    }
    progress.delete();
    vertexMaker.delete();

    if (tolerance >= 0 && minDist > tolerance) {
      return [];
    }

    const result: number[] = [];
    for (let i = 0; i < edges.length; i++) {
      if (distances[i] <= minDist + DISTANCE_EPSILON) {
        result.push(i);
      }
    }

    return result;
  }

  static isClosed(edge: Edge): boolean {
    const oc = getOC();
    const adaptor = new oc.BRepAdaptor_Curve(edge.getShape() as TopoDS_Edge);
    const closed = adaptor.IsClosed();
    adaptor.delete();
    return closed;
  }

  /**
   * Removes coincident edges from an edge set and splits any pairs that
   * intersect, while preserving each input edge's original boundaries.
   *
   * Uses OCCT's General Fuse: it splits inputs at mutual intersections and
   * detects same-domain (coincident) pieces, keeping a single representative
   * per group. `SimplifyResult` is intentionally not called — its
   * edge-unification step concatenates tangent-continuous chains (line + arc
   * fillets, etc.) into single BSpline curves, which destroys the per-edge
   * structure callers need for downstream filter/trim operations.
   *
   * `fuzzy` overrides the matching tolerance — defaults to a value loose enough
   * to absorb the vertex-tolerance drift produced by `BRepAlgo_NormalProjection`
   * on coincident edges from independent face projections.
   */
  static unifyCoincident(edges: Edge[], fuzzy?: number): Edge[] {
    const raw = edges.map(e => e.getShape() as TopoDS_Edge);
    const unique = EdgeOps.unifyCoincidentRaw(raw, fuzzy);
    return unique.map(e => Edge.fromTopoDSEdge(e));
  }

  static unifyCoincidentRaw(edges: TopoDS_Edge[], fuzzy?: number): TopoDS_Edge[] {
    const oc = getOC();

    // Filter out degenerate edges (e.g. projection of an edge parallel to the
    // projection direction collapses to zero length). These confuse the fuse.
    const live = edges.filter(e => !oc.BRep_Tool.Degenerated(e));

    if (live.length <= 1) {
      return live;
    }

    // Precision.Confusion() is the kernel floor in any unit; the 1e-6 mm part scales.
    const fuzzValue = fuzzy ?? Math.max(oc.Precision.Confusion() * 100, mmTol(1e-6));

    const args = new oc.TopTools_ListOfShape();
    let builder: any = null;
    let progress: any = null;

    try {
      for (const e of live) {
        args.Append(e);
      }

      builder = new oc.BRepAlgoAPI_BuilderAlgo();
      builder.SetArguments(args);
      builder.SetNonDestructive(true);
      builder.SetFuzzyValue(fuzzValue);

      progress = new oc.Message_ProgressRange();
      builder.Build(progress);

      const result = builder.Shape();
      const unique = Explorer.findShapes<TopoDS_Edge>(
        result,
        oc.TopAbs_ShapeEnum.TopAbs_EDGE
      ).map(s => oc.TopoDS.Edge(s));

      return unique;
    } catch (err) {
      console.error('EdgeOps.unifyCoincidentRaw failed, falling back to input edges:', err);
      return live;
    } finally {
      args.delete();
      BooleanBuilders.release(builder);
      if (progress) {
        progress.delete();
      }
    }
  }
}
