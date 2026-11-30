import type { TopAbs_ShapeEnum, TopoDS_Shape, TopTools_ListOfShape } from "ocjs-fluidcad";
import { Edge } from "../common/edge.js";
import { Sheet } from "../common/sheet.js";
import type { Wire } from "../common/wire.js";
import { ShapeFactory } from "../common/shape-factory.js";
import { Explorer } from "./explorer.js";
import { getOC } from "./init.js";
import { ShapeOps } from "./shape-ops.js";

/**
 * What a profile swept without being filled leaves: the surfaces, and their
 * edges by where they came from. Every edge listed is one of its surface's
 * own edges (`Sheet.getEdges()`), so the lists address the bodies the scene
 * holds.
 */
export type SweptSurfaceParts = {
  /** One surface per connected chain of the profile. */
  sheets: Sheet[];
  /** The edges at the profile's first position. */
  startEdges: Edge[];
  /** The edges at the profile's last position. */
  endEdges: Edge[];
  /** The edges the profile's vertices trace: the seams between faces and, for an open profile, its two free sides. */
  sideEdges: Edge[];
};

/**
 * Where an edge of a swept surface lies: on the profile at its first
 * position, at its last, or along the sweep; `rank` orders the edges of
 * each list (where along the profile the edge is).
 */
export type SweptEdgePlace = { at: 'start' | 'end' | 'side'; rank: number };

/** What a kernel sweep (a prism, a revolution, a pipe) answers about the profile it swept. */
export type SweepMaker = {
  Shape(): TopoDS_Shape;
  FirstShape(): TopoDS_Shape;
  LastShape(): TopoDS_Shape;
  Generated(shape: TopoDS_Shape): TopTools_ListOfShape;
};

/**
 * Reads the result of sweeping a wire as a surface: the one place that
 * wraps the swept shell and tells its edges apart, for every tool that
 * sweeps a profile's curves (extrude, revolve, sweep, loft in surface mode).
 */
export class SweptSurface {

  /**
   * The surface a kernel sweep made of `profile`, the wire handed to the
   * maker. The maker stays the caller's to delete.
   *
   * The profile at the sweep's two ends gives the start and end edges, and
   * what each vertex of the profile generated gives the side edges. A sweep
   * that comes back to where it started (a full turn) has no ends: its
   * first and last positions are one, the seams the faces close on, so it
   * answers no start and no end edge. A vertex that sweeps nothing (a
   * pole, where a profile touches a revolve's axis) generates an edge the
   * surface hides, which is left out as {@link of} leaves out every hidden
   * edge.
   */
  static ofMaker(maker: SweepMaker, profile: TopoDS_Shape): SweptSurfaceParts {
    const first = maker.FirstShape();
    const last = maker.LastShape();
    const closed = first.IsSame(last);
    const vertices = SweptSurface.distinct(profile, 'vertex');
    const start = closed ? [] : SweptSurface.distinct(first, 'edge');
    const end = closed ? [] : SweptSurface.distinct(last, 'edge');
    const side = vertices.flatMap(vertex => ShapeOps.shapeListToArray(maker.Generated(vertex)));
    try {
      return SweptSurface.of(maker.Shape(), { start, end, side });
    } finally {
      Explorer.deleteAll([first, last, ...vertices, ...start, ...end, ...side]);
    }
  }

  /**
   * The surfaces of several wires, each made by `sweep`, as one: in the
   * wires' order, as {@link merge} joins them. A sweep that throws frees the
   * surfaces made before it. The wires stay the caller's.
   */
  static ofEach(wires: readonly Wire[], sweep: (wire: Wire) => SweptSurfaceParts): SweptSurfaceParts {
    const swept: SweptSurfaceParts[] = [];
    try {
      for (const wire of wires) {
        swept.push(sweep(wire));
      }
    } catch (error) {
      swept.forEach(SweptSurface.dispose);
      throw error;
    }
    return SweptSurface.merge(swept);
  }

  /**
   * A swept shell wrapped as one surface, with `edges` — raw edges of the
   * shell, by where they came from, each once — answered as the surface's
   * own edges, in the order given. `shell` is taken over and freed; the raw
   * edges stay the caller's.
   *
   * An edge the surface hides is left out: the seam a closed edge of the
   * profile sweeps (a circle's cylinder has no side edge), the profile
   * itself where a full turn closes on it, a pole.
   */
  static of(shell: TopoDS_Shape, edges: { start: TopoDS_Shape[]; end: TopoDS_Shape[]; side: TopoDS_Shape[] }): SweptSurfaceParts {
    const sheet = SweptSurface.sheetOf(shell);
    const own = sheet.getEdges();
    // In the order given, which is the profile's: start edge i and end edge i are the same curve of it.
    const ownOf = (raws: TopoDS_Shape[]) => raws
      .map(raw => own.find(edge => raw.IsSame(edge.getShape())))
      .filter((edge): edge is Edge => edge !== undefined);
    return {
      sheets: [sheet],
      startEdges: ownOf(edges.start),
      endEdges: ownOf(edges.end),
      sideEdges: ownOf(edges.side),
    };
  }

  /**
   * A swept shell wrapped as one surface, its own edges told apart by
   * `place`, for a sweep whose kernel does not say where they came from (a
   * loft, skinned in-house): each list in the order of the ranks `place`
   * gives. Only the surface's own edges are asked about, so an edge it
   * hides (a seam) is in no list. `shell` is taken over and freed.
   */
  static placed(shell: TopoDS_Shape, place: (edge: Edge) => SweptEdgePlace): SweptSurfaceParts {
    const sheet = SweptSurface.sheetOf(shell);
    let placed: (SweptEdgePlace & { edge: Edge })[];
    try {
      placed = sheet.getEdges().map(edge => ({ edge, ...place(edge) })).sort((a, b) => a.rank - b.rank);
    } catch (error) {
      sheet.dispose();
      throw error;
    }
    const at = (where: SweptEdgePlace['at']) => placed.filter(entry => entry.at === where).map(entry => entry.edge);
    return { sheets: [sheet], startEdges: at('start'), endEdges: at('end'), sideEdges: at('side') };
  }

  /** The parts with start and end exchanged: a sweep read from its far end. */
  static reversed(parts: SweptSurfaceParts): SweptSurfaceParts {
    return { ...parts, startEdges: parts.endEdges, endEdges: parts.startEdges };
  }

  /** Several sweeps' parts as one, in order: the surfaces of a profile of several chains. */
  static merge(parts: readonly SweptSurfaceParts[]): SweptSurfaceParts {
    return {
      sheets: parts.flatMap(part => part.sheets),
      startEdges: parts.flatMap(part => part.startEdges),
      endEdges: parts.flatMap(part => part.endEdges),
      sideEdges: parts.flatMap(part => part.sideEdges),
    };
  }

  /** Frees the surfaces, and with them the edges the lists hold. */
  static dispose(parts: SweptSurfaceParts): void {
    parts.sheets.forEach(sheet => sheet.dispose());
  }

  /** The one surface a swept shell makes, wrapped; anything else is a fault of the sweep. `shell` is taken over and freed. */
  private static sheetOf(shell: TopoDS_Shape): Sheet {
    const bodies = ShapeFactory.adoptAll(shell);
    if (bodies.length !== 1 || !(bodies[0] instanceof Sheet)) {
      const held = bodies.map(body => body.getType()).join(', ') || 'nothing';
      bodies.forEach(body => body.dispose());
      throw new Error(`A swept profile makes one surface; the kernel returned ${held}.`);
    }
    return bodies[0];
  }

  /** The sub-shapes of one kind in `shape`, each once: copies the caller deletes. */
  private static distinct(shape: TopoDS_Shape, kind: 'vertex' | 'edge'): TopoDS_Shape[] {
    const all = Explorer.findShapes(shape, Explorer.getOcShapeType(kind) as TopAbs_ShapeEnum);
    const seen = new (getOC().TopTools_MapOfShape)();
    try {
      const kept = all.filter(raw => seen.Add(raw));
      Explorer.deleteAll(all.filter(raw => !kept.includes(raw)));
      return kept;
    } finally {
      seen.delete();
    }
  }
}
