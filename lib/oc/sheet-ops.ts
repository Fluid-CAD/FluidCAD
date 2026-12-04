import type { BRepBuilderAPI_Sewing, TopoDS_Edge, TopoDS_Face, TopoDS_Shape, TopoDS_Shell, TopoDS_Solid } from "ocjs-fluidcad";
import { getOC } from "./init.js";
import { EdgeConvexityOps } from "./edge-convexity.js";
import { FaceOps } from "./face-ops.js";
import { ShapeOps } from "./shape-ops.js";
import { TopologyIndex } from "./topology-index.js";
import { WireOps } from "./wire-ops.js";
import { requireValidSolid } from "./solid-validation.js";
import { BuildError } from "../common/build-error.js";
import { ShapeFactory } from "../common/shape-factory.js";
import { Sheet } from "../common/sheet.js";
import { Solid } from "../common/solid.js";
import type { Shape } from "../common/shape.js";
import type { Face } from "../common/face.js";
import type { Edge } from "../common/edge.js";
import type { Wire } from "../common/wire.js";
import { mmTol } from "../units/tolerance.js";

/**
 * The one home for assembling and inspecting shells: surfaces made from
 * faces, sewn from pieces, closed into solids, and their rims read back.
 * Every sheet returned belongs to the caller.
 */
export class SheetOps {
  /**
   * The default gap sewing closes: the kernel's confusion distance, in mm.
   * Faces built from shared curves meet exactly; a caller sewing faces that
   * were approximated or imported passes the tolerance their source carries.
   */
  static get SEWING_TOLERANCE(): number {
    return mmTol(1e-6);
  }

  /** One face as a one-face sheet. The sheet shares the face's geometry (its face `IsSame` the input). */
  static fromFace(face: Face): Sheet {
    return SheetOps.fromRawFace(face.getShape());
  }

  /** {@link fromFace} for a raw face handle, which stays the caller's. */
  static fromRawFace(face: TopoDS_Shape): Sheet {
    return Sheet.fromTopoDSShell(SheetOps.makeShellRaw([face]));
  }

  /**
   * One sheet per group of faces that share an edge (the same edge, not two
   * edges that happen to coincide): faces lifted out of one body keep the
   * connections they had there, and nothing is sewn. Faces that only touch
   * geometrically stay apart. Groups come in the order of their first face.
   */
  static fromFaces(faces: Face[]): Sheet[] {
    const oc = getOC();
    const distinct: Face[] = [];
    const seen = new oc.TopTools_MapOfShape();
    try {
      for (const face of faces) {
        if (seen.Add(face.getShape())) {
          distinct.push(face);
        }
      }
    } finally {
      seen.delete();
    }
    return SheetOps.connectedSets(distinct)
      .map(group => Sheet.fromTopoDSShell(SheetOps.makeShellRaw(group.map(face => face.getShape()))));
  }

  /**
   * Distinct `faces` in the sets their shared edges join: two faces are in
   * one set when a chain of shared edges (the same edge, not two that
   * coincide) leads from one to the other. `joins`, when given, is asked
   * once for each edge two or more of the faces share, with the faces it
   * bounds, and only the edges it accepts join them — how a surface split
   * along a cut falls apart into the pieces on either side. The edge handle
   * is the caller's for the call only. Sets come in the order of their
   * first face, each face in the order given.
   */
  static connectedSets(faces: Face[], joins?: (edge: TopoDS_Shape, bounding: Face[]) => boolean): Face[][] {
    if (faces.length === 0) {
      return [];
    }
    const compound = ShapeOps.makeCompoundRaw(faces.map(f => f.getShape()));
    const index = TopologyIndex.buildEdgeToFaces(compound);
    const parent = faces.map((_, i) => i);
    const root = (i: number): number => {
      while (parent[i] !== i) {
        parent[i] = parent[parent[i]];
        i = parent[i];
      }
      return i;
    };
    try {
      const position = new Map(faces.map((face, i) => [face, i]));
      for (const [slot, sharing] of TopologyIndex.groupFacesByEdgeSlot(index, faces)) {
        if (sharing.length < 2 || (joins && !SheetOps.joinsAt(index, slot, sharing, joins))) {
          continue;
        }
        for (let k = 1; k < sharing.length; k++) {
          const a = root(position.get(sharing[0])!);
          const b = root(position.get(sharing[k])!);
          if (a !== b) {
            parent[Math.max(a, b)] = Math.min(a, b);
          }
        }
      }
    } finally {
      index.delete();
      compound.delete();
    }

    const groups = new Map<number, Face[]>();
    faces.forEach((face, i) => {
      const group = root(i);
      if (!groups.has(group)) {
        groups.set(group, []);
      }
      groups.get(group)!.push(face);
    });
    return [...groups.values()];
  }

  /** {@link connectedSets}' question for the edge at `slot` of the index, its handle freed after. */
  private static joinsAt(
    index: ReturnType<typeof TopologyIndex.buildEdgeToFaces>,
    slot: number,
    bounding: Face[],
    joins: (edge: TopoDS_Shape, bounding: Face[]) => boolean,
  ): boolean {
    const edge = index.FindKey(slot);
    try {
      return joins(edge, bounding);
    } finally {
      edge.delete();
    }
  }

  /**
   * Faces and surfaces from different sources sewn into surfaces: edges
   * closer than `tolerance` become one, and every connected result is one
   * sheet. A sewn result that closes stays a sheet — making it a solid is
   * {@link solidFromClosed}'s decision, not sewing's.
   */
  static sew(shapes: Shape[], tolerance = SheetOps.SEWING_TOLERANCE): Sheet[] {
    const refused = shapes.find(shape => !shape.isFace() && !shape.isSheet());
    if (refused) {
      throw new BuildError(
        `Only faces and surfaces can be sewn into a surface; got a ${refused.getType()}.`,
        "Pass the faces to join, for example a body's faces(), rather than the body itself.",
      );
    }
    const { sewn } = SheetOps.sewRaw(shapes.map(s => s.getShape()), tolerance);
    const bodies = ShapeFactory.adoptAll(sewn);
    if (bodies.some(body => !body.isSheet())) {
      const kinds = bodies.map(body => body.getType()).join(", ");
      for (const body of bodies) body.dispose();
      throw new Error(`SheetOps.sew: sewing returned more than surfaces (${kinds}).`);
    }
    return bodies as Sheet[];
  }

  /**
   * The sewing every caller shares, so its options live in one place: sew
   * (option 1), analyse degenerated shapes (2), cut free edges at their
   * intersections (3), manifold output only (4 off). Hands back the sewn
   * shape, which the caller owns, and how many free edges remain — a closed
   * result has none. `trace`, when given, is called once the sewing is
   * done and before it is freed, for a caller that reads what became of
   * each face and edge sewn (`ModifiedSubShape`).
   */
  static sewRaw(
    shapes: TopoDS_Shape[],
    tolerance: number,
    trace?: (sewing: BRepBuilderAPI_Sewing) => void,
  ): { sewn: TopoDS_Shape; freeEdges: number } {
    const oc = getOC();
    const sewing = new oc.BRepBuilderAPI_Sewing(tolerance, true, true, true, false);
    const progress = new oc.Message_ProgressRange();
    try {
      for (const shape of shapes) {
        sewing.Add(shape);
      }
      sewing.Perform(progress);
      trace?.(sewing);
      return { sewn: sewing.SewedShape(), freeEdges: sewing.NbFreeEdges() };
    } finally {
      progress.delete();
      sewing.delete();
    }
  }

  /**
   * The sheet with its faces turned to agree with their neighbours across
   * every shared edge, so its normals run to one side throughout. Sewing
   * joins faces whatever their orientation; this is the pass after it.
   * The input sheet is left as it was.
   */
  static orient(sheet: Sheet): Sheet {
    const oc = getOC();
    const fixer = new oc.ShapeFix_Shell();
    try {
      // One shell out, as one went in: the sheet is already one connected surface.
      fixer.FixFaceOrientation(sheet.getShape(), false, false);
      return Sheet.fromTopoDSShell(fixer.Shell());
    } finally {
      fixer.delete();
    }
  }

  /** The sheet's rim chained into wires — closed loops, or open chains where a seam interrupts it. The caller owns them. */
  static boundaryWires(sheet: Sheet): Wire[] {
    const rim = sheet.getBoundaryEdges();
    return rim.length === 0 ? [] : WireOps.connectEdgesToWires(rim);
  }

  /**
   * A closed sheet as a solid, oriented outward and validated. A sheet with
   * a rim does not bound a volume, and is refused with the size of its gap.
   * `tool`, when given, is the statement whose result the solid is: each
   * refusal then leads with it, as the tool's own refusals do.
   */
  static solidFromClosed(sheet: Sheet, tool?: string): Solid {
    const oc = getOC();
    const refusal = (diagnostic: string, hint: string) => new BuildError(
      tool ? `${tool}: ${diagnostic.charAt(0).toLowerCase()}${diagnostic.slice(1)}` : diagnostic,
      hint,
    );
    if (!sheet.isClosed()) {
      const rim = sheet.getBoundaryEdges().length;
      throw refusal(
        `The surface is open along ${rim} edge${rim === 1 ? "" : "s"}, so it does not enclose a volume.`,
        "Close the opening, by adding the missing faces or filling the open rim, before making the surface a solid.",
      );
    }

    const maker = new oc.BRepBuilderAPI_MakeSolid(sheet.getShape());
    let outward: TopoDS_Solid | null;
    try {
      if (!maker.IsDone()) {
        throw refusal(
          "The kernel could not make a solid from the closed surface.",
          "Check the surface for faces that overlap or cross each other.",
        );
      }
      const solid = maker.Solid();
      try {
        // The faces carry whatever orientation the sheet gave them; the
        // solid must face outward or its volume comes out negative.
        outward = SheetOps.orientOutward(solid);
      } finally {
        solid.delete();
      }
    } finally {
      maker.delete();
    }

    if (!outward) {
      throw refusal(
        "The closed surface could not be oriented as a solid.",
        "Check the surface for faces that overlap or cross each other.",
      );
    }
    try {
      requireValidSolid(outward, tool ?? "Solid from closed surface", 1);
      return Solid.fromTopoDSSolid(outward);
    } catch (error) {
      outward.delete();
      throw error;
    }
  }

  /**
   * A closed solid with its material inside, as a new FORWARD handle the
   * caller owns; null when the kernel finds no inside to turn it toward
   * (an open or incoherent solid). `solid` is left as it was.
   *
   * `BRepLib.OrientClosedSolid` turns an inside-out solid by reversing the
   * solid itself, which keeps its shells pointing into the material:
   * volumes still measure right, but fillets and booleans read the shells
   * and build inside-out results from them. The kernel's own
   * `ShapeFix_Solid` turns the shells instead, and so does this: every face
   * stays the same face (`IsSame`) and points out of the material.
   */
  static orientOutward(solid: TopoDS_Shape): TopoDS_Solid | null {
    const oc = getOC();
    const oriented = oc.TopoDS.Solid(solid);
    try {
      if (!oc.BRepLib.OrientClosedSolid(oriented)) {
        return null;
      }
      return oriented.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED
        ? SheetOps.forwardSolidRaw(oriented)
        : oc.TopoDS.Solid(oriented);
    } finally {
      oriented.delete();
    }
  }

  /**
   * Whether the sheet's faces meet smoothly wherever two of them share an
   * edge (`EdgeConvexityOps.isSmoothRaw`, the renderer's test): an offset
   * then moves each face on its own without opening a gap or making an
   * overlap. A one-face sheet is smooth; a sharp edge between two faces is
   * not.
   */
  static isSmooth(sheet: Sheet): boolean {
    return sheet.getEdges().every(edge => {
      const faces = sheet.getFacesOfEdge(edge);
      return faces.length !== 2
        || EdgeConvexityOps.isSmoothRaw(edge.getShape() as TopoDS_Edge, faces[0].getShape(), faces[1].getShape());
    });
  }

  /**
   * The smallest radius any face of the sheet bends with toward `side` of
   * its faces' normals (`FaceOps.tightestBendRaw`): how far the sheet can be
   * offset that way before the offset folds over itself. Infinity when no
   * face bends toward that side.
   */
  static tightestBend(sheet: Sheet, side: 1 | -1): number {
    return Math.min(...sheet.getFaces().map(face => FaceOps.tightestBendRaw(face.getShape() as TopoDS_Face, side)));
  }

  /**
   * Whether moving the sheet's faces along their normals by `distance` —
   * or, with `symmetric`, half of it to each side — reaches its
   * {@link tightestBend} on a side it moves to: there the moved faces fold
   * over themselves. Each tool that offsets refuses it in its own words,
   * before asking the kernel.
   */
  static folds(sheet: Sheet, distance: number, symmetric = false): boolean {
    const reach = symmetric ? Math.abs(distance) / 2 : Math.abs(distance);
    const sides: (1 | -1)[] = symmetric ? [1, -1] : [distance > 0 ? 1 : -1];
    return sides.some(side => reach >= SheetOps.tightestBend(sheet, side) - mmTol(1e-7));
  }

  /** A sheet of the same faces built on geometry of its own: nothing of it `IsSame` the input, which is left as it was. */
  static copy(sheet: Sheet): Sheet {
    return SheetOps.tracedCopy(sheet).copy;
  }

  /**
   * {@link copy}, with what each face and rim edge of the input became in
   * the copy ({@link images}).
   */
  static tracedCopy(sheet: Sheet): { copy: Sheet; imageOf: (source: Face | Edge) => Shape[] } {
    const oc = getOC();
    const copier = new oc.BRepBuilderAPI_Copy(sheet.getShape(), true, false);
    try {
      const copied = copier.Shape();
      let copy: Sheet;
      try {
        copy = Sheet.fromTopoDSShell(oc.TopoDS.Shell(copied));
      } finally {
        copied.delete();
      }
      try {
        return { copy, imageOf: SheetOps.images(sheet, [copy], raw => ShapeOps.shapeListToArray(copier.Modified(raw))) };
      } catch (error) {
        copy.dispose();
        throw error;
      }
    } finally {
      copier.delete();
    }
  }

  /**
   * What each face and rim edge of `source` became in `made`, as `made`'s
   * own face and edge wrappers: the shapes among them that `IsSame` what
   * `history` answers for the source shape — the raw shapes an operation
   * generated or modified from it, which `history` hands over and this
   * frees. Read here, while the operation lives; the answer is a lookup,
   * empty for any other shape.
   */
  static images(source: Sheet, made: Sheet[], history: (raw: TopoDS_Shape) => TopoDS_Shape[]): (shape: Face | Edge) => Shape[] {
    const faces = made.flatMap(sheet => sheet.getFaces());
    const edges = made.flatMap(sheet => sheet.getEdges());
    const traced = new Map<Shape, Shape[]>();
    for (const shape of [...source.getFaces(), ...source.getBoundaryEdges()]) {
      const among: Shape[] = shape.isFace() ? faces : edges;
      const raws = history(shape.getShape());
      try {
        traced.set(shape, among.filter(candidate => raws.some(raw => raw.IsSame(candidate.getShape()))));
      } finally {
        for (const raw of raws) raw.delete();
      }
    }
    return (shape: Face | Edge) => {
      const key = [...traced.keys()].find(known => known === shape || known.getShape().IsSame(shape.getShape()));
      return key ? traced.get(key)! : [];
    };
  }

  /** The one or two faces of the sheet that `edge` bounds, as the sheet's own face wrappers. */
  static facesConnectedAt(sheet: Sheet, edge: Edge): Face[] {
    return sheet.getFacesOfEdge(edge);
  }

  /**
   * A new FORWARD solid holding `solid`'s shells composed with its
   * orientation and location, so each face is explored as it was. The
   * caller owns it.
   */
  private static forwardSolidRaw(solid: TopoDS_Solid): TopoDS_Solid {
    const oc = getOC();
    const builder = new oc.BRep_Builder();
    const forward = new oc.TopoDS_Solid();
    const shells = new oc.TopoDS_Iterator(solid, true, true);
    try {
      builder.MakeSolid(forward);
      for (; shells.More(); shells.Next()) {
        const shell = shells.Value();
        try {
          builder.Add(forward, shell);
        } finally {
          shell.delete();
        }
      }
      return forward;
    } catch (error) {
      forward.delete();
      throw error;
    } finally {
      shells.delete();
      builder.delete();
    }
  }

  /**
   * A new shell holding `faces` as they are (same faces, same orientation),
   * flagged closed when no edge is left free, as the kernel's own shell
   * makers flag theirs. The caller owns the shell.
   */
  private static makeShellRaw(faces: TopoDS_Shape[]): TopoDS_Shell {
    const oc = getOC();
    const builder = new oc.BRep_Builder();
    const shell = new oc.TopoDS_Shell();
    try {
      builder.MakeShell(shell);
      for (const face of faces) {
        builder.Add(shell, face);
      }
      shell.Closed(oc.BRep_Tool.IsClosed(shell));
      return shell;
    } catch (error) {
      shell.delete();
      throw error;
    } finally {
      builder.delete();
    }
  }
}
