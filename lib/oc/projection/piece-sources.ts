import type { GeomAbs_CurveType, IntCurvesFace_ShapeIntersector, TopAbs_ShapeEnum, TopoDS_Edge, TopoDS_Face, TopoDS_Shape } from "ocjs-fluidcad";
import { getOC } from "../init.js";
import { Explorer } from "../explorer.js";
import { FaceOps } from "../face-ops.js";
import { mmTol } from "../../units/tolerance.js";
import { EdgeStretch } from "./edge-stretch.js";

type Xyz = [number, number, number];

/**
 * Where a piece of a view comes from in its shape: the edge it is a stretch
 * of, or — a silhouette — the face it is the outline of. An index counts
 * along the shape's indexed list (`Shape.getIndexedShapes`: explorer order,
 * seams in their slots), the index a pick, `measure` and the renderer carry.
 * `indices` holds one index, or every edge or face the geometry fits when
 * it cannot tell them apart, in ascending order.
 */
export type PieceSource = { type: 'edge' | 'face'; indices: number[] };

/** How a view's pieces were traced back, counted per body. */
export type SourceTally = { pieces: number; matched: number; ambiguous: number; unmatched: number };

/**
 * How far a piece may sit from an edge and still be a stretch of it. The
 * pieces are trimmed stretches of the very curve, so the real distance is
 * rounding noise; unit: mm.
 */
const SAME_EDGE_TOLERANCE_MM = 1e-5;

/** Where along a piece it is compared with an edge: both ends and three points between. */
const EDGE_PROBES = [0, 0.25, 0.5, 0.75, 1];

/**
 * How far a silhouette may sit from the face it outlines. A cylinder's or a
 * cone's is one of its own lines and a sphere's a circle of it, to rounding
 * noise; the outline of a torus or a free-form face is a curve the kernel
 * fits through points of the true one, and strays from the face between
 * them — by 1.4e-3 mm on the worst of the tutorial parts. The face is only
 * looked for along its own normal, so a wide margin lets in no neighbour.
 * Unit: mm.
 */
const OUTLINE_TOLERANCE_MM = 1e-2;

/** Where along a silhouette the face under it is looked for: clear of the ends, where it runs into the face's border. */
const OUTLINE_PROBES = [0.5, 0.25, 0.75];

/** A silhouette tangent this close to the view direction (sine of the angle) is seen end-on: its face cannot be read there. */
const MIN_OUTLINE_SINE = 1e-6;

/**
 * A face turns away from the viewer where its normal is square to the view
 * direction; at a silhouette that is the line the face is probed along.
 * This is how far the two may part (sine of the angle) — wide, because the
 * probe is on a fitted curve, yet far from any face that merely passes
 * through the silhouette.
 */
const MAX_OUTLINE_TILT = 0.05;

type EdgeEntry = { index: number; kind: GeomAbs_CurveType; stretch: EdgeStretch };

type FaceEntry = {
  index: number;
  face: TopoDS_Face;
  /** `[minX, minY, minZ, maxX, maxY, maxZ]`, grown by the outline tolerance. */
  box: number[];
  intersector: IntCurvesFace_ShapeIntersector | null;
};

/**
 * The edges and faces of one shape, as what the pieces of its views are
 * traced back to.
 *
 * The hidden-line algorithm hands back new edges with no link to their
 * source, and asking it for the pieces of one edge or face does not close
 * the gap: it returns nothing for a face and leaves out every edge it cut at
 * a silhouette. So the source is read from the geometry, the way the view's
 * unseen edges already are (`UnseenEdges`):
 *
 * - **A crease or smooth edge** is a trimmed stretch of its edge's own
 *   curve: the edge is the one the piece lies on along its whole length.
 * - **A silhouette** lies in the face it outlines, where the face turns away
 *   from the viewer. There the face's normal is square to both the view
 *   direction and the silhouette, so a short line through a point of the
 *   silhouette along that normal crosses the face squarely, at the point:
 *   the face is the one every such line meets head-on. A flat face seen
 *   edge-on is one too — the algorithm files the line it is drawn as under
 *   the silhouettes — and is found the same way.
 *
 * Indices count along the shape's indexed lists, so a source names the same
 * edge or face a pick does. Everything is built on first use and freed by
 * `dispose()`.
 */
export class ShapeSources {
  private edges: EdgeEntry[] | null = null;
  private faces: FaceEntry[] | null = null;
  private readonly edgeTolerance = mmTol(SAME_EDGE_TOLERANCE_MM);
  private readonly outlineTolerance = mmTol(OUTLINE_TOLERANCE_MM);

  constructor(private readonly shape: TopoDS_Shape) {}

  /** The edge `piece` — a crease or a smooth edge of a view of the shape — is a stretch of; null when it lies on none. */
  edgeOf(piece: TopoDS_Edge): PieceSource | null {
    const oc = getOC();
    const adaptor = new oc.BRepAdaptor_Curve(piece);
    const kind = adaptor.GetType();
    adaptor.delete();
    const probes = EdgeStretch.probesOf(piece, EDGE_PROBES);
    const entries = this.edgeEntries();
    const lying = (among: EdgeEntry[]) => among.filter((entry) =>
      // The middle first: it is outside most edges' boxes, which costs nothing.
      entry.stretch.distanceTo(probes[2]) <= this.edgeTolerance
      && probes.every((probe) => entry.stretch.distanceTo(probe) <= this.edgeTolerance));
    // A stretch of a line is a line: the edges of another kind are only asked when none of its own fits.
    let found = lying(entries.filter((entry) => entry.kind === kind));
    if (found.length === 0) {
      found = lying(entries.filter((entry) => entry.kind !== kind));
    }
    if (found.length === 0) {
      return null;
    }
    return { type: 'edge', indices: found.map((entry) => entry.index).sort((p, q) => p - q) };
  }

  /**
   * The face `piece` — a silhouette of the shape seen along `direction`, in
   * the shape's frame — is the outline of; null when no face holds it. A
   * silhouette along the border of faces that all turn away there (a
   * fillet running into a wall seen edge-on, the two halves of a round
   * post) belongs to the one it runs inside, and to all of them when it
   * runs inside none.
   */
  faceOf(piece: TopoDS_Edge, direction: Xyz): PieceSource | null {
    const oc = getOC();
    const adaptor = new oc.BRepAdaptor_Curve(piece);
    const point = new oc.gp_Pnt();
    const tangent = new oc.gp_Vec();
    const probes: { at: Xyz; normal: Xyz }[] = [];
    try {
      const first = adaptor.FirstParameter();
      const last = adaptor.LastParameter();
      for (const fraction of OUTLINE_PROBES) {
        adaptor.D1(first + (last - first) * fraction, point, tangent);
        const t: Xyz = [tangent.X(), tangent.Y(), tangent.Z()];
        const length = Math.hypot(t[0], t[1], t[2]);
        const normal: Xyz = [
          t[1] * direction[2] - t[2] * direction[1],
          t[2] * direction[0] - t[0] * direction[2],
          t[0] * direction[1] - t[1] * direction[0],
        ];
        const sine = Math.hypot(normal[0], normal[1], normal[2]);
        if (!(length > 0) || sine <= MIN_OUTLINE_SINE * length) {
          continue;
        }
        probes.push({ at: [point.X(), point.Y(), point.Z()], normal: [normal[0] / sine, normal[1] / sine, normal[2] / sine] });
      }
    } finally {
      tangent.delete();
      point.delete();
      adaptor.delete();
    }
    if (probes.length === 0) {
      return null;
    }

    const holding: { entry: FaceEntry; inside: boolean }[] = [];
    for (const entry of this.faceEntries()) {
      let inside = true;
      const held = probes.every((probe) => {
        const state = this.crossing(entry, probe.at, probe.normal);
        inside &&= state === 'in';
        return state !== null;
      });
      if (held) {
        holding.push({ entry, inside });
      }
    }
    if (holding.length === 0) {
      return null;
    }
    const within = holding.filter((held) => held.inside);
    const found = within.length > 0 ? within : holding;
    return { type: 'face', indices: found.map((held) => held.entry.index) };
  }

  dispose(): void {
    for (const entry of this.edges ?? []) {
      entry.stretch.dispose();
    }
    for (const entry of this.faces ?? []) {
      entry.intersector?.delete();
      entry.face.delete();
    }
    this.edges = null;
    this.faces = null;
  }

  private edgeEntries(): EdgeEntry[] {
    if (this.edges) {
      return this.edges;
    }
    const oc = getOC();
    const EDGE = oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum;
    const entries: EdgeEntry[] = [];
    Explorer.withShapes(this.shape, EDGE, (raws) => {
      raws.forEach((raw, index) => {
        const edge = Explorer.toEdge(raw);
        try {
          const stretch = EdgeStretch.of(edge, this.edgeTolerance);
          if (!stretch) {
            return;
          }
          const adaptor = new oc.BRepAdaptor_Curve(edge);
          entries.push({ index, kind: adaptor.GetType(), stretch });
          adaptor.delete();
        } finally {
          edge.delete();
        }
      });
    });
    this.edges = entries;
    return entries;
  }

  private faceEntries(): FaceEntry[] {
    if (this.faces) {
      return this.faces;
    }
    const oc = getOC();
    const FACE = oc.TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum;
    const entries: FaceEntry[] = [];
    Explorer.withShapes(this.shape, FACE, (raws) => {
      raws.forEach((raw, index) => {
        const face = Explorer.toFace(raw);
        const bounds = new oc.Bnd_Box();
        try {
          oc.BRepBndLib.Add(face, bounds, false);
          const min = bounds.CornerMin();
          const max = bounds.CornerMax();
          const grow = this.outlineTolerance;
          const box = [min.X() - grow, min.Y() - grow, min.Z() - grow, max.X() + grow, max.Y() + grow, max.Z() + grow];
          min.delete();
          max.delete();
          entries.push({ index, face, box, intersector: null });
        } catch {
          // A face with no extent holds no silhouette.
          face.delete();
        } finally {
          bounds.delete();
        }
      });
    });
    this.faces = entries;
    return entries;
  }

  /**
   * Whether the face is met head-on within the outline tolerance of `at`
   * along `normal` — `'in'` inside the face, `'on'` on its border — or null
   * when it is not there, or passes through at another angle.
   */
  private crossing(entry: FaceEntry, at: Xyz, normal: Xyz): 'in' | 'on' | null {
    const { box } = entry;
    for (let axis = 0; axis < 3; axis++) {
      if (at[axis] < box[axis] || at[axis] > box[axis + 3]) {
        return null;
      }
    }
    const oc = getOC();
    if (!entry.intersector) {
      entry.intersector = new oc.IntCurvesFace_ShapeIntersector();
      // 1e-7 is the kernel's classification floor (unit-free), as in OccHitTest.
      entry.intersector.Load(entry.face, 1e-7);
    }
    const intersector = entry.intersector;
    const origin = new oc.gp_Pnt(at[0], at[1], at[2]);
    const dir = new oc.gp_Dir(normal[0], normal[1], normal[2]);
    const line = new oc.gp_Lin(origin, dir);
    try {
      intersector.Perform(line, -this.outlineTolerance, this.outlineTolerance);
      if (!intersector.IsDone()) {
        return null;
      }
      let state: 'in' | 'on' | null = null;
      for (let i = 1; i <= intersector.NbPnt(); i++) {
        const found = intersector.State(i);
        if (found !== oc.TopAbs_State.TopAbs_IN && found !== oc.TopAbs_State.TopAbs_ON) {
          continue;
        }
        const facing = FaceOps.outwardNormalRaw(entry.face, { u: intersector.UParameter(i), v: intersector.VParameter(i) });
        const cos = facing ? Math.abs(facing.x * normal[0] + facing.y * normal[1] + facing.z * normal[2]) : 0;
        if (cos * cos < 1 - MAX_OUTLINE_TILT * MAX_OUTLINE_TILT) {
          continue;
        }
        if (found === oc.TopAbs_State.TopAbs_IN) {
          return 'in';
        }
        state = 'on';
      }
      return state;
    } finally {
      line.delete();
      dir.delete();
      origin.delete();
    }
  }
}
