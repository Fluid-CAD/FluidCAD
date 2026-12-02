import type { BRepTools_History, TopAbs_ShapeEnum, TopoDS_Shape } from "ocjs-fluidcad";
import { getOC } from "./init.js";
import { BooleanBuilders } from "./boolean-builders.js";
import { ColorTransfer, type CarriedColor, type SourceColors } from "./color-transfer.js";
import { Explorer } from "./explorer.js";
import { FillOps } from "./fill-ops.js";
import { KernelTraps } from "./kernel-traps.js";
import { RenderSeams } from "./render-seams.js";
import { SheetOps } from "./sheet-ops.js";
import { TracedSewing } from "./traced-sewing.js";
import { WireOps } from "./wire-ops.js";
import { requireValidSheet } from "./sheet-validation.js";
import { requireValidSolid } from "./solid-validation.js";
import { BuildError } from "../common/build-error.js";
import type { BodyShape } from "../common/body-shape.js";
import type { Edge } from "../common/edge.js";
import type { Face } from "../common/face.js";
import { ShapeHistoryTracker, type ShapeHistory } from "../common/shape-history-tracker.js";
import type { Sheet } from "../common/sheet.js";
import { Solid } from "../common/solid.js";
import { CurveOperand, type CurveLoop } from "../helpers/curve-operand.js";

/** What happens to the gap the deleted faces leave. */
export type DeleteFaceMode = 'heal' | 'cap' | 'open';

/** What deleting faces made of one body. Every shape in it is the caller's. */
export type DeleteFaceResult = {
  /**
   * What the body became: one solid (heal; cap on a solid), or the
   * surfaces it fell into (open; cap on a surface), one per connected set
   * of the faces left.
   */
  bodies: BodyShape[];
  /** What became of the body's faces and edges: removed, modified (grown, re-sewn), or new (a cap). */
  history: ShapeHistory;
  /** The new faces, as the bodies hold them: one per opening in cap mode, none otherwise. */
  capFaces: Face[];
  /** The rim the faces left open, as the bodies hold it: in open mode, none otherwise. */
  rimEdges: Edge[];
  /** The colours of the faces that stay, carried onto the bodies. */
  colors: CarriedColor[];
};

/**
 * The faces left once the selected ones are taken out of a body, gathered
 * into surfaces, with the rim they leave and the removals recorded. The
 * sheets and the history are the caller's.
 */
type Opening = {
  sheets: Sheet[];
  /** Edges of the sheets that bounded a deleted face: the rim, as the sheets hold it. */
  rim: Edge[];
  /** The deleted faces and the edges only they had, marked removed. */
  history: BRepTools_History;
};

/**
 * Deletes faces of a body and closes the gap by growing the faces around it
 * (heal), closes it with a new face per opening (cap), or leaves it open
 * (open), a solid becoming a surface. The faces given are the body's own
 * (`IsSame` faces of it); that they leave some of it is the caller's to
 * check.
 */
export class DeleteFaceOps {
  static readonly TOOL = 'deleteFace';

  /**
   * The solid without `faces`, the faces around them extended until they
   * close the gap (`BRepAlgoAPI_Defeaturing`). The kernel removes what it
   * can and leaves the rest in place with a warning, so every face asked
   * for is checked: one still there refuses the whole, naming how many
   * stayed and where, never a solid with part of the feature gone.
   */
  static heal(source: SourceColors, faces: Face[]): DeleteFaceResult {
    if (!source.shape.isSolid()) {
      throw new BuildError(
        `${DeleteFaceOps.TOOL}: healing needs a solid.`,
        `Use .mode('open') to remove faces from a surface.`,
      );
    }
    const oc = getOC();
    const solid = source.shape;
    const defeaturing = new oc.BRepAlgoAPI_Defeaturing();
    try {
      defeaturing.SetShape(solid.getShape());
      for (const face of faces) {
        defeaturing.AddFaceToRemove(face.getShape());
      }
      defeaturing.SetToFillHistory(true);
      const progress = new oc.Message_ProgressRange();
      try {
        defeaturing.Build(progress);
      } catch (error) {
        if (KernelTraps.isTrap(error)) {
          throw error;
        }
        throw DeleteFaceOps.healRefusal(faces, faces);
      } finally {
        progress.delete();
      }
      if (!defeaturing.IsDone() || defeaturing.HasErrors()) {
        throw DeleteFaceOps.healRefusal(faces, faces);
      }
      const stayed = faces.filter(face => !defeaturing.IsDeleted(face.getShape()));
      if (stayed.length > 0) {
        throw DeleteFaceOps.healRefusal(stayed, faces);
      }
      const healed = DeleteFaceOps.healedSolid(defeaturing.Shape(), faces);
      try {
        RenderSeams.throughHistory(healed, [solid], defeaturing);
        return {
          bodies: [healed],
          history: ShapeHistoryTracker.collect(defeaturing, [solid]),
          capFaces: [],
          rimEdges: [],
          colors: ColorTransfer.applyThroughMaker([source], [healed], defeaturing),
        };
      } catch (error) {
        healed.dispose();
        throw error;
      }
    } finally {
      BooleanBuilders.release(defeaturing);
    }
  }

  /**
   * The body without `faces` and nothing in their place: the faces left,
   * as they are (the same faces, sharing the same edges), in one surface
   * per connected set. A solid becomes a surface; a surface may fall into
   * several. The rim is every edge of the result that bounded a deleted
   * face.
   */
  static open(source: SourceColors, faces: Face[]): DeleteFaceResult {
    const opening = DeleteFaceOps.opening(source.shape as BodyShape, faces);
    try {
      for (const sheet of opening.sheets) {
        requireValidSheet(sheet.getShape(), DeleteFaceOps.TOOL, 1);
      }
      return { ...TracedSewing.recorded([source], opening.sheets, opening.history), capFaces: [], rimEdges: opening.rim };
    } catch (error) {
      opening.sheets.forEach(sheet => sheet.dispose());
      throw error;
    } finally {
      opening.history.delete();
    }
  }

  /**
   * The body with each opening the deleted faces leave closed by one new
   * face through its rim: the plane of the rim where it is flat, else a
   * surface fitted to it, meeting the faces around in position
   * (`FillOps.fill`). The faces left and the caps are sewn into one body:
   * a solid again when the body was one, a surface when it was one. A set
   * of faces that leaves several openings (a through hole's wall) gets a
   * cap in each.
   */
  static cap(source: SourceColors, faces: Face[]): DeleteFaceResult {
    const body = source.shape as BodyShape;
    const opening = DeleteFaceOps.opening(body, faces);
    const caps: Face[] = [];
    try {
      let tolerance = SheetOps.SEWING_TOLERANCE;
      for (const loop of DeleteFaceOps.rimLoops(opening.rim, body)) {
        const fill = DeleteFaceOps.capOf(loop);
        caps.push(fill.face);
        tolerance = Math.max(tolerance, loop.tolerance, fill.positionError);
      }
      const sewn = TracedSewing.sew({
        sources: [source],
        pieces: opening.sheets,
        added: caps,
        tolerance,
        closing: body.isSolid() ? { kind: 'solid', refusal: DeleteFaceOps.unclosedRefusal() } : { kind: 'surfaces' },
        tool: DeleteFaceOps.TOOL,
        history: opening.history,
      });
      return { bodies: sewn.bodies, history: sewn.history, colors: sewn.colors, capFaces: sewn.added, rimEdges: [] };
    } finally {
      opening.sheets.forEach(sheet => sheet.dispose());
      caps.forEach(cap => cap.dispose());
      opening.history.delete();
    }
  }

  /**
   * The refusal of a deletion that would leave nothing of a body: `body`
   * names it as the message reads it (`the solid from line 4`).
   */
  static allFacesRefusal(body: string): BuildError {
    return new BuildError(
      `${DeleteFaceOps.TOOL}: that would remove all of ${body}; use remove().`,
      `Leave at least one face of it out of the selection, or remove the whole body with remove().`,
    );
  }

  /** The faces of `body` left once `faces` are taken out, in surfaces, with the rim and the removals. */
  private static opening(body: BodyShape, faces: Face[]): Opening {
    const oc = getOC();
    const EDGE = oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum;
    const deleted = new oc.TopTools_MapOfShape();
    const kept = new oc.TopTools_MapOfShape();
    const bordering = new oc.TopTools_MapOfShape();
    const history = new oc.BRepTools_History();
    try {
      for (const face of faces) {
        deleted.Add(face.getShape());
      }
      const remaining = body.getFaces().filter(face => !deleted.Contains(face.getShape()));
      if (remaining.length === 0) {
        throw new Error(`DeleteFaceOps: every face of the body is selected.`);
      }
      for (const face of remaining) {
        Explorer.withShapes(face.getShape(), EDGE, edges => edges.forEach(edge => kept.Add(edge)));
      }
      for (const face of body.getFaces()) {
        if (deleted.Contains(face.getShape())) {
          history.Remove(face.getShape());
          Explorer.withShapes(face.getShape(), EDGE, edges => edges.forEach(edge => bordering.Add(edge)));
        }
      }
      Explorer.withShapes(body.getShape(), EDGE, edges => {
        for (const edge of edges) {
          if (!kept.Contains(edge)) {
            history.Remove(edge);
          }
        }
      });
      const sheets = SheetOps.fromFaces(remaining);
      const rim = sheets.flatMap(sheet => sheet.getBoundaryEdges().filter(edge => bordering.Contains(edge.getShape())));
      return { sheets, rim, history };
    } catch (error) {
      history.delete();
      throw error;
    } finally {
      deleted.delete();
      kept.delete();
      bordering.delete();
    }
  }

  /**
   * The rim as the loops it closes into, one per opening. A surface's rim
   * that runs out to the surface's own edge closes no loop: there is no
   * opening to cap, only a notch.
   */
  private static rimLoops(rim: Edge[], body: BodyShape): CurveLoop[] {
    return WireOps.groupConnectedEdges(rim).map(group => {
      try {
        return CurveOperand.loopEdgesAsGiven([group], DeleteFaceOps.TOOL);
      } catch (error) {
        if (body.isSheet() && error instanceof BuildError) {
          throw new BuildError(
            `${DeleteFaceOps.TOOL}: the faces reach the edge of the surface, so the gap they leave has no closed rim to cap.`,
            `Use .mode('open') to take them away, or select faces with surface all round them.`,
          );
        }
        throw error;
      }
    });
  }

  /** The cap of one opening: a fill of its rim, in position only; the fill's refusal, in deleteFace's words. */
  private static capOf(loop: CurveLoop): ReturnType<typeof FillOps.fill> {
    try {
      return FillOps.fill({ edges: loop.steps, tolerance: loop.tolerance, guidePoints: [], guideCurves: [] });
    } catch (error) {
      if (KernelTraps.isTrap(error)) {
        throw error;
      }
      const detail = error instanceof BuildError ? error.diagnostic : error instanceof Error ? error.message : String(error);
      throw new BuildError(
        `${DeleteFaceOps.TOOL}: could not fit a face to the opening (${detail.replace(/\.$/, '')}).`,
        `Use .mode('open') and fill the rim with fill(), which takes guides and continuity, or select fewer faces.`,
      );
    }
  }

  /**
   * The refusal of caps that, sewn to what is left of a solid, do not
   * close it into one solid again.
   */
  private static unclosedRefusal(): BuildError {
    return new BuildError(
      `${DeleteFaceOps.TOOL}: the caps do not close the solid again.`,
      `Each rim the faces leave is closed on its own, and a band of faces between two rims (a round fillet) leaves no rim one face closes. Use .mode('heal'), or .mode('open') and close the gap with fill() or loft().`,
    );
  }

  /**
   * The one sound solid a defeaturing made, freeing `raw`; the heal refusal
   * when it made anything else.
   */
  private static healedSolid(raw: TopoDS_Shape, faces: Face[]): Solid {
    const oc = getOC();
    const solids = Explorer.findShapes(raw, oc.TopAbs_ShapeEnum.TopAbs_SOLID as TopAbs_ShapeEnum);
    try {
      if (solids.length !== 1) {
        throw DeleteFaceOps.healRefusal(faces, faces);
      }
      try {
        requireValidSolid(solids[0], DeleteFaceOps.TOOL, 1);
      } catch {
        throw DeleteFaceOps.healRefusal(faces, faces);
      }
      return Solid.fromTopoDSSolid(Explorer.toSolid(solids[0]));
    } finally {
      Explorer.deleteAll(solids);
      raw.delete();
    }
  }

  /**
   * The refusal of a heal that left `stayed` of the `asked` faces in
   * place: how many, and where the first few lie.
   */
  private static healRefusal(stayed: Face[], asked: Face[]): BuildError {
    const where = stayed.slice(0, 3).map(face => CurveOperand.formatPoint(face.center()));
    const at = `${where.join(', ')}${stayed.length > where.length ? ', …' : ''}`;
    const count = asked.length === 1
      ? `the selected face, around ${at}, could not be removed`
      : stayed.length === asked.length
        ? `none of the ${asked.length} selected faces could be removed`
        : `${stayed.length} of the ${asked.length} selected faces could not be removed: around ${at}`;
    return new BuildError(
      `${DeleteFaceOps.TOOL}: the neighbouring faces cannot be extended to close the gap (${count}).`,
      `Select the whole feature (all the faces of the fillet, hole or boss), or use .mode('cap') or .mode('open').`,
    );
  }
}

