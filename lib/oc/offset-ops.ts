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
   * or edge wrappers the kernel made from it. Empty for any other shape.
   */
  imageOf(source: Face | Edge): Shape[];
};

/** How the faces of the source meet again once each is offset. */
type OffsetRoute = 'simple' | 'joined' | 'rounded';

/**
 * Offsets surfaces: every face moved along its normal by a distance,
 * positive the way the normal points, negative against it; a distance of
 * zero copies them where they are. A smooth sheet is offset face by face;
 * where faces meet at a sharp edge, the offset faces are extended or
 * trimmed to meet again (an intersection join), so the result is one
 * surface without gaps or overlaps. Where the kernel cannot extend them
 * that far, the gap an outside corner opens is closed by a round face
 * instead (an arc join), which is the offset's true shape there.
 */
export class OffsetOps {

  /**
   * How far past the source's box an offset may reach, in distances and on
   * top of the box's own size, before it is taken for the kernel
   * "succeeding" on faces it could not offset: where faces collapse to
   * nothing it can hand back unbounded planes. An offset face lies the
   * distance from its source, and one extended to meet a neighbour at a
   * sharp edge farther the sharper the edge, so the bound is generous.
   */
  private static readonly REACH_FACTOR = 10;

  /**
   * The sheet offset by `distance`. The simple route (`PerformBySimple`)
   * serves a smooth sheet ({@link SheetOps.isSmooth}); the joined route
   * (`PerformByJoin`, intersection join) a sheet with a sharp edge, and a
   * smooth one whose simple offset is not sound. The rounded route (the
   * same with an arc join) serves a sheet the joined route fails on or
   * parts: free-form faces the kernel could not extend to meet past an
   * outside corner. A zero distance gives a copy of the sheet on geometry
   * of its own ({@link SheetOps.copy}). The source is left as it was.
   *
   * How far the sheet bends is not checked here: past its tightest bend
   * ({@link SheetOps.folds}) the offset folds over itself, which a caller
   * refuses in its own words before asking. A result the kernel cannot
   * make, makes unsound or makes reaching far beyond the source
   * ({@link REACH_FACTOR}) throws, saying which.
   */
  static offsetSheet(sheet: Sheet, distance: number): OffsetSheetResult {
    if (distance === 0) {
      const { copy, imageOf } = SheetOps.tracedCopy(sheet);
      return { sheets: [copy], imageOf };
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
    return OffsetOps.joinedOrRounded(sheet, distance);
  }

  /**
   * The joined offset when it holds together as one surface, else the
   * rounded one when that does. When neither does, the joined route's own
   * outcome stands: its parted surfaces, or its failure.
   */
  private static joinedOrRounded(sheet: Sheet, distance: number): OffsetSheetResult {
    let parted: OffsetSheetResult | null = null;
    let failure: unknown;
    try {
      const joined = OffsetOps.offsetBy(sheet, distance, 'joined');
      if (joined.sheets.length === 1) {
        return joined;
      }
      parted = joined;
    } catch (error) {
      if (KernelTraps.isTrap(error)) {
        throw error;
      }
      failure = error;
    }
    try {
      const rounded = OffsetOps.offsetBy(sheet, distance, 'rounded');
      if (rounded.sheets.length === 1) {
        for (const piece of parted?.sheets ?? []) piece.dispose();
        return rounded;
      }
      for (const piece of rounded.sheets) piece.dispose();
    } catch (error) {
      if (KernelTraps.isTrap(error)) {
        for (const piece of parted?.sheets ?? []) piece.dispose();
        throw error;
      }
    }
    if (parted) {
      return parted;
    }
    throw failure;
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
            false, false, route === 'rounded' ? oc.GeomAbs_JoinType.GeomAbs_Arc : oc.GeomAbs_JoinType.GeomAbs_Intersection, false, progress,
          );
        } finally {
          progress.delete();
        }
      }
      if (!maker.IsDone()) {
        throw new Error(`the ${route} offset failed`);
      }
      const bodies = ShapeFactory.adoptAll(maker.Shape());
      if (bodies.length === 0 || bodies.some(body => !body.isSheet())) {
        for (const body of bodies) body.dispose();
        throw new Error(`the ${route} offset made no surface`);
      }
      const sheets = bodies as Sheet[];
      try {
        for (const offset of sheets) {
          requireValidSheet(offset.getShape(), `${route} offset`);
        }
        OffsetOps.requireNear(sheet, sheets, distance, route);
        return { sheets, imageOf: SheetOps.images(sheet, sheets, raw => ShapeOps.shapeListToArray(maker.Generated(raw))) };
      } catch (error) {
        for (const offset of sheets) offset.dispose();
        throw error;
      }
    } finally {
      maker.delete();
    }
  }

  /** Throws when an offset reaches farther past the source's box than {@link REACH_FACTOR} allows. */
  private static requireNear(source: Sheet, made: Sheet[], distance: number, route: OffsetRoute): void {
    const box = ShapeOps.getBoundingBox(source);
    const size = Math.hypot(box.maxX - box.minX, box.maxY - box.minY, box.maxZ - box.minZ);
    const reach = OffsetOps.REACH_FACTOR * Math.abs(distance) + size;
    if (made.some(sheet => ShapeOps.reachesBeyond(ShapeOps.getBoundingBox(sheet), box, reach))) {
      throw new Error(`the ${route} offset reaches far beyond the faces`);
    }
  }
}
