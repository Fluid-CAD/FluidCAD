import type { BRepOffsetAPI_MakeOffsetShape } from "ocjs-fluidcad";
import { getOC } from "./init.js";
import { KernelTraps } from "./kernel-traps.js";
import { ShapeOps } from "./shape-ops.js";
import { SheetOps } from "./sheet-ops.js";
import { requireValidSheet } from "./sheet-validation.js";
import { ShapeFactory } from "../common/shape-factory.js";
import type { Edge } from "../common/edge.js";
import type { Face } from "../common/face.js";
import type { Shape } from "../common/shape.js";
import type { Sheet } from "../common/sheet.js";

/** A sheet offset by {@link OffsetOps.offsetSheet}. */
export type OffsetSheetResult = {
  /** The offset surfaces, the caller's: one for a connected source, unless the kernel parted it. */
  sheets: Sheet[];
  /**
   * What a face or a rim edge of the source became: the offset's own face
   * or edge wrappers the kernel generated from it. Empty for any other
   * shape.
   */
  imageOf(source: Face | Edge): Shape[];
};

/** How the faces of the source meet again once each is offset. */
type OffsetRoute = 'simple' | 'joined';

/**
 * Offsets surfaces: every face moved along its normal by a distance,
 * positive the way the normal points, negative against it. A smooth sheet
 * is offset face by face; where faces meet at a sharp edge, the offset
 * faces are extended or trimmed to meet again (an intersection join), so
 * the result is one surface without gaps or overlaps.
 */
export class OffsetOps {

  /**
   * The sheet offset by `distance` (not zero). The simple route
   * (`PerformBySimple`) serves a smooth sheet ({@link SheetOps.isSmooth});
   * the joined route (`PerformByJoin`, intersection join) a sheet with a
   * sharp edge, and a smooth one whose simple offset is not sound. The
   * source is left as it was.
   *
   * How far the sheet bends is not checked here: past its tightest bend
   * ({@link SheetOps.tightestBend}) the offset folds over itself, which a
   * caller refuses in its own words before asking. A result the kernel
   * cannot make, or makes unsound, throws.
   */
  static offsetSheet(sheet: Sheet, distance: number): OffsetSheetResult {
    if (distance === 0) {
      throw new Error("OffsetOps.offsetSheet: the distance is zero.");
    }
    if (SheetOps.isSmooth(sheet)) {
      try {
        return OffsetOps.offsetBy(sheet, distance, 'simple');
      } catch (error) {
        // A smooth sheet the face-by-face offset cannot keep sound still
        // offsets with its faces joined; a trap leaves nothing to retry on.
        if (KernelTraps.isTrap(error)) {
          throw error;
        }
      }
    }
    return OffsetOps.offsetBy(sheet, distance, 'joined');
  }

  private static offsetBy(sheet: Sheet, distance: number, route: OffsetRoute): OffsetSheetResult {
    const oc = getOC();
    const maker = new oc.BRepOffsetAPI_MakeOffsetShape();
    try {
      if (route === 'simple') {
        maker.PerformBySimple(sheet.getShape(), distance);
      } else {
        const progress = new oc.Message_ProgressRange();
        try {
          maker.PerformByJoin(
            sheet.getShape(), distance, oc.Precision.Confusion(), oc.BRepOffset_Mode.BRepOffset_Skin,
            false, false, oc.GeomAbs_JoinType.GeomAbs_Intersection, false, progress,
          );
        } finally {
          progress.delete();
        }
      }
      if (!maker.IsDone()) {
        throw new Error(`OffsetOps.offsetSheet: the ${route} offset failed.`);
      }
      const bodies = ShapeFactory.adoptAll(maker.Shape());
      if (bodies.length === 0 || bodies.some(body => !body.isSheet())) {
        for (const body of bodies) body.dispose();
        throw new Error(`OffsetOps.offsetSheet: the ${route} offset made no surface.`);
      }
      const sheets = bodies as Sheet[];
      try {
        for (const offset of sheets) {
          requireValidSheet(offset.getShape(), `${route} offset`);
        }
        return { sheets, imageOf: OffsetOps.images(maker, sheet, sheets) };
      } catch (error) {
        for (const offset of sheets) offset.dispose();
        throw error;
      }
    } finally {
      maker.delete();
    }
  }

  /**
   * Each face and rim edge of `source`, with what the maker generated from
   * it, as the offset sheets' own wrappers — read while the maker lives.
   */
  private static images(maker: BRepOffsetAPI_MakeOffsetShape, source: Sheet, sheets: Sheet[]): (shape: Face | Edge) => Shape[] {
    const faces = sheets.flatMap(offset => offset.getFaces());
    const edges = sheets.flatMap(offset => offset.getEdges());
    const generated = new Map<Shape, Shape[]>();
    for (const shape of [...source.getFaces(), ...source.getBoundaryEdges()]) {
      const among: Shape[] = shape.isFace() ? faces : edges;
      const raws = ShapeOps.shapeListToArray(maker.Generated(shape.getShape()));
      try {
        generated.set(shape, among.filter(candidate => raws.some(raw => raw.IsSame(candidate.getShape()))));
      } finally {
        for (const raw of raws) raw.delete();
      }
    }
    return (shape: Face | Edge) => {
      const key = [...generated.keys()].find(known => known === shape || known.getShape().IsSame(shape.getShape()));
      return key ? generated.get(key)! : [];
    };
  }
}
