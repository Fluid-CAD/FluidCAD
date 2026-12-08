import type { TopAbs_ShapeEnum, TopoDS_Edge, TopoDS_Shape } from "ocjs-fluidcad";
import { getOC } from "./init.js";
import { Convert } from "./convert.js";
import { FaceOps } from "./face-ops.js";
import { Vector3d } from "../math/vector3d.js";
import { TopologyIndex } from "./topology-index.js";
import type { BodyShape } from "../common/body-shape.js";
import { Edge } from "../common/edge.js";
import type { Face } from "../common/face.js";

/**
 * How a solid sits around one of its edges: an outer corner (`convex`), an
 * inner corner (`concave`), or no corner at all (`smooth` — the two faces
 * are tangent there, as at a fillet's boundary).
 */
export type EdgeConvexity = 'convex' | 'concave' | 'smooth';

/** Faces closer than this in normal are tangent — unit: dimensionless (cosine). */
const SMOOTH_COSINE = 1 - 1e-6;

/** Below this the normals do not turn about the edge at all — unit: dimensionless. */
const TURN_EPSILON = 1e-9;

/**
 * {@link EdgeConvexityOps.classify}'s answers, per body and edge wrapper.
 * Both wrappers' OC shapes are fixed for their lifetime, so the corner class
 * is too — and the `convex()` filter asks it of every edge in scope, once
 * per candidate atom during selector synthesis and again in the emitted
 * `select()` on every render.
 */
const classified = new WeakMap<BodyShape, WeakMap<Edge, EdgeConvexity | null>>();

export class EdgeConvexityOps {
  /**
   * Classify `edge` within `body` — a solid, or a surface, whose faces'
   * normals as oriented stand for the outward ones — or null when the body
   * does not own the edge with exactly two faces (a seam, a surface's open
   * rim, foreign geometry).
   *
   * With outward normals n1, n2 of the two faces at the edge midpoint and
   * the edge's tangent t oriented as face 1's wire traverses it (material
   * on the left, per OCCT's wire convention), the corner is convex when
   * (n1 × n2) · t > 0 and concave when it is negative.
   */
  static classify(edge: Edge, body: BodyShape): EdgeConvexity | null {
    let perBody = classified.get(body);
    if (!perBody) {
      perBody = new WeakMap();
      classified.set(body, perBody);
    }
    const known = perBody.get(edge);
    if (known !== undefined) {
      return known;
    }
    const raw = edge.getShape() as TopoDS_Edge;
    const faces = TopologyIndex.seekShapes(body.getEdgeToFacesIndex(), raw);
    const result = faces.length === 2 ? EdgeConvexityOps.classifyRaw(raw, faces[0], faces[1]) : null;
    perBody.set(edge, result);
    return result;
  }

  static classifyRaw(edge: TopoDS_Edge, face1: TopoDS_Shape, face2: TopoDS_Shape): EdgeConvexity | null {
    const n1 = EdgeConvexityOps.outwardNormalAt(edge, face1);
    const n2 = EdgeConvexityOps.outwardNormalAt(edge, face2);
    if (!n1 || !n2) {
      return null;
    }
    if (n1.dot(n2) > SMOOTH_COSINE) {
      return 'smooth';
    }

    const tangent = EdgeConvexityOps.tangentInRaw(edge, face1);
    if (!tangent) {
      return null;
    }
    const turn = n1.cross(n2).dot(tangent);
    if (Math.abs(turn) < TURN_EPSILON) {
      return 'smooth';
    }
    return turn > 0 ? 'convex' : 'concave';
  }

  /**
   * Whether `classifyRaw` would answer `'smooth'` for an edge both faces are
   * known to own — the renderer's question, asked once per edge of every
   * solid. Tangency does not depend on which way the wire runs the edge, so
   * this skips the search for the edge inside face 1 that the convex/concave
   * sign needs; that search walks the face's edges, which made classifying
   * every edge of a many-sided face (a sampled gear profile's cap) quadratic.
   */
  static isSmoothRaw(edge: TopoDS_Edge, face1: TopoDS_Shape, face2: TopoDS_Shape): boolean {
    const n1 = EdgeConvexityOps.outwardNormalAt(edge, face1);
    const n2 = EdgeConvexityOps.outwardNormalAt(edge, face2);
    if (!n1 || !n2) {
      return false;
    }
    if (n1.dot(n2) > SMOOTH_COSINE) {
      return true;
    }
    return Math.abs(n1.cross(n2).dot(EdgeConvexityOps.midTangent(edge))) < TURN_EPSILON;
  }

  /**
   * The edge's unit tangent at its mid-parameter, the way `face`'s outline
   * runs it — with the face's material on the left, seen from outside the
   * body — or null when the face does not contain the edge. `face` must
   * carry its orientation in the body (one of the body's own faces).
   */
  static tangentIn(edge: Edge, face: Face): Vector3d | null {
    return EdgeConvexityOps.tangentInRaw(edge.getShape() as TopoDS_Edge, face.getShape());
  }

  private static tangentInRaw(edge: TopoDS_Edge, face: TopoDS_Shape): Vector3d | null {
    const sign = EdgeConvexityOps.orientationIn(edge, face);
    return sign === 0 ? null : EdgeConvexityOps.midTangent(edge).multiply(sign);
  }

  /** The edge's unit tangent at its mid-parameter, in the edge's own direction. */
  private static midTangent(edge: TopoDS_Edge): Vector3d {
    const oc = getOC();
    const adaptor = new oc.BRepAdaptor_Curve(edge);
    const tangent = new oc.gp_Vec();
    const point = new oc.gp_Pnt();
    try {
      const mid = (adaptor.FirstParameter() + adaptor.LastParameter()) / 2;
      adaptor.D1(mid, point, tangent);
      return Convert.toVector3d(tangent).normalize();
    } finally {
      point.delete();
      tangent.delete();
      adaptor.delete();
    }
  }

  /** The face's outward normal at the edge's midpoint (see `FaceOps.outwardNormalOnEdge`). */
  private static outwardNormalAt(edge: TopoDS_Edge, face: TopoDS_Shape): Vector3d | null {
    const oc = getOC();
    const typed = oc.TopoDS.Face(face);
    try {
      return FaceOps.outwardNormalOnEdge(typed, edge);
    } finally {
      typed.delete();
    }
  }

  /**
   * +1 when the face's wire traverses the edge forward, −1 when reversed,
   * 0 when the face does not contain it. The explorer composes the face's
   * own orientation into each edge it yields, so a reversed face in the
   * solid reports its edges the way the outward-facing wire runs them.
   */
  private static orientationIn(edge: TopoDS_Edge, face: TopoDS_Shape): number {
    const oc = getOC();
    const explorer = new oc.TopExp_Explorer(
      face, oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum, oc.TopAbs_ShapeEnum.TopAbs_SHAPE as TopAbs_ShapeEnum,
    );
    try {
      while (explorer.More()) {
        const current = explorer.Current();
        if (current.IsSame(edge)) {
          return current.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED ? -1 : 1;
        }
        explorer.Next();
      }
      return 0;
    } finally {
      explorer.delete();
    }
  }
}
