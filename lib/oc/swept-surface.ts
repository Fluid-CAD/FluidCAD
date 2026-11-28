import type { TopAbs_ShapeEnum, TopoDS_Shape, TopTools_ListOfShape } from "ocjs-fluidcad";
import { Edge } from "../common/edge.js";
import { Sheet } from "../common/sheet.js";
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

  /** Nothing swept. */
  static none(): SweptSurfaceParts {
    return { sheets: [], startEdges: [], endEdges: [], sideEdges: [] };
  }

  /**
   * The surface a kernel sweep made of `profile`, the wire handed to the
   * maker. The maker stays the caller's to delete.
   *
   * The profile at the sweep's two ends gives the start and end edges, and
   * what each vertex of the profile generated gives the side edges.
   */
  static ofMaker(maker: SweepMaker, profile: TopoDS_Shape): SweptSurfaceParts {
    const first = maker.FirstShape();
    const last = maker.LastShape();
    const vertices = SweptSurface.distinct(profile, 'vertex');
    const start = SweptSurface.distinct(first, 'edge');
    const end = SweptSurface.distinct(last, 'edge');
    const side = vertices.flatMap(vertex => ShapeOps.shapeListToArray(maker.Generated(vertex)));
    try {
      return SweptSurface.of(maker.Shape(), { start, end, side });
    } finally {
      Explorer.deleteAll([first, last, ...vertices, ...start, ...end, ...side]);
    }
  }

  /**
   * A swept shell wrapped as one surface, with `edges` — raw edges of the
   * shell, by where they came from, each once — answered as the surface's
   * own edges, in the order given. `shell` is taken over and freed; the raw
   * edges stay the caller's.
   *
   * An edge the surface hides is left out: the seam a closed edge of the
   * profile sweeps (a circle's cylinder has no side edge), a pole.
   */
  static of(shell: TopoDS_Shape, edges: { start: TopoDS_Shape[]; end: TopoDS_Shape[]; side: TopoDS_Shape[] }): SweptSurfaceParts {
    const bodies = ShapeFactory.adoptAll(shell);
    if (bodies.length !== 1 || !(bodies[0] instanceof Sheet)) {
      const held = bodies.map(body => body.getType()).join(', ') || 'nothing';
      bodies.forEach(body => body.dispose());
      throw new Error(`A swept profile makes one surface; the kernel returned ${held}.`);
    }
    const sheet = bodies[0];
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
