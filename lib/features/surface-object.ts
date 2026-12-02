import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import type { BodyShape } from "../common/body-shape.js";
import type { Edge } from "../common/edge.js";
import type { Face } from "../common/face.js";
import type { FaceColorView } from "../common/face-color-view.js";
import { Shape } from "../common/shape.js";
import { Sheet } from "../common/sheet.js";
import { BuildError } from "../common/build-error.js";
import { ShapeHistoryTracker } from "../common/shape-history-tracker.js";
import { ISelection, ISurfaceResult } from "../core/interfaces.js";
import { recordModifierHistory } from "../helpers/scene-helpers.js";
import { ColorTransfer, type SourceColors } from "../oc/color-transfer.js";
import { requireValidSheet } from "../oc/sheet-validation.js";
import { TracedSewing, type Sewn } from "../oc/traced-sewing.js";
import { BucketSelection, EdgeBucketArgs, FaceBucketArgs } from "./bucket-selection.js";
import { ClassifiedBuckets } from "./classified-buckets.js";
import { ResultObject } from "./result-object.js";

/** A surface standing in the scene that a tool's sheets are sewn into. */
export type JoinedSurface = {
  sheet: Sheet;
  /** The object holding it, which it leaves for the body it becomes part of. */
  holder: SceneObject;
  /** Its rim edges the sheets run along: the sewing must make each one with an edge of the sheets. */
  along: Edge[];
};

/**
 * Surfaces already standing in the scene that a tool's sheets go on from,
 * along their rims: the build sews the sheets into them, the surfaces and
 * the sheets becoming one body — a solid where no rim is left.
 */
export type SurfaceJoin = {
  /** Each surface once, in scene order. */
  surfaces: JoinedSurface[];
  /** The largest gap between two edges the sewing makes one: how far the sheets' edges may stand off the rims they run along. */
  tolerance: number;
  /** What the refusal of a sewing that leaves the sheets apart from a surface suggests instead. */
  hint: string;
};

/** What a surface tool's build makes (see {@link SurfaceObject.buildSheets}). */
export type SurfaceBuild = {
  /** The surfaces the tool made. */
  sheets: Sheet[];
  /** The surfaces the sheets are sewn into; absent where they stand as bodies of their own. */
  join?: SurfaceJoin;
};

/**
 * A tool whose result is a surface: one or more sheets standing in the scene
 * as bodies (an offset surface, a fill, a ruled surface). A subclass builds
 * the sheets in {@link buildSheets}; this class validates them, adds them,
 * records them, writes the `faces` and `boundaryEdges` buckets and takes the
 * operands.
 *
 * A tool whose sheets go on from surfaces already in the scene — a fill
 * along a surface's rim — names those surfaces beside its sheets
 * ({@link SurfaceJoin}). The build then sews the sheets into them
 * ({@link joined}): each surface leaves its holder for the body it became
 * part of, its faces and edges recorded as what they became there and its
 * colours carried, and the object holds that body — a solid where the
 * sewing closed it. `faces()` still answers the tool's own faces.
 *
 * A subclass with buckets of its own (a ruled surface's start, end and side
 * edges) writes their state in `buildSheets` and defines the accessors with
 * `BucketSelection`.
 */
export abstract class SurfaceObject extends ResultObject implements ISurfaceResult {

  /** State key of the result's faces, the bucket `faces()` reads (see `BucketDefs.FACES`). */
  static readonly FACES_KEY = 'faces';

  /** State key of the result's rim, the bucket `boundaryEdges()` reads (see `BucketDefs.EDGES`). */
  static readonly BOUNDARY_EDGES_KEY = 'boundary-edges';

  /**
   * The surfaces the tool makes, and the surfaces in the scene they are
   * sewn into, if any. Standing apart, the sheets become the object's
   * shapes as they are; an empty list, or a sheet whose faces are not
   * sound, fails the build.
   */
  protected abstract buildSheets(context: BuildSceneObjectContext): SurfaceBuild;

  override build(context?: BuildSceneObjectContext): void {
    this.resolveLazyOperands();
    const { sheets, join } = this.buildSheets(context);

    try {
      const stray = (sheets as Shape[]).find(shape => !(shape instanceof Sheet));
      if (stray) {
        throw new Error(`${this.toolName()}: a surface tool leaves surfaces, and its build returned a ${stray.getType()}.`);
      }
      if (sheets.length === 0) {
        throw new BuildError(
          `${this.toolName()}: no surface was made.`,
          `Check that the inputs describe a surface: a closed boundary, edges with room to grow from.`,
        );
      }
      for (const sheet of sheets) {
        requireValidSheet(sheet.getShape(), this.toolName(), 1);
      }
    } catch (error) {
      sheets.forEach(sheet => sheet.dispose());
      throw error;
    }

    const { bodies, faces } = join && join.surfaces.length > 0 ? this.sewInto(sheets, join) : this.standApart(sheets);
    this.setState(SurfaceObject.FACES_KEY, faces);
    this.setState(SurfaceObject.BOUNDARY_EDGES_KEY, bodies.flatMap(body => body instanceof Sheet ? body.getBoundaryEdges() : []));

    this.consumeOperands();
  }

  /** The sheets as bodies of their own, every face and edge of them new. */
  private standApart(sheets: Sheet[]): { bodies: BodyShape[]; faces: Face[] } {
    this.addShapes(sheets);
    ClassifiedBuckets.recordAdditions(this, sheets);
    return { bodies: sheets, faces: sheets.flatMap(sheet => sheet.getFaces()) };
  }

  /**
   * The sheets sewn into the join's surfaces ({@link joined}), which the
   * object holds in their place: each surface leaves its holder for what
   * the sewing made — a variable naming it reaches that — its faces and
   * edges recorded on its holder as what they became, its colours carried.
   * The sheets' faces and their edges are the tool's, new. The sheets are
   * freed: the bodies hold what was sewn of them.
   */
  private sewInto(sheets: Sheet[], join: SurfaceJoin): { bodies: BodyShape[]; faces: Face[] } {
    let sewn: Sewn;
    try {
      sewn = SurfaceObject.joined(sheets, join, this.toolName(), surface => surface.holder.getFaceColors(surface.sheet));
    } finally {
      sheets.forEach(sheet => sheet.dispose());
    }
    const { parts, rest } = ShapeHistoryTracker.partition(sewn.history, join.surfaces.map(surface => surface.sheet));
    join.surfaces.forEach(({ sheet, holder }, i) => {
      holder.removeShape(sheet, this, sewn.bodies);
      recordModifierHistory(parts[i], holder, this);
    });
    recordModifierHistory(rest, this, this);
    this.recordCarriedColors(sewn.colors);
    this.addShapes(sewn.bodies);
    return { bodies: sewn.bodies, faces: sewn.added };
  }

  /**
   * `sheets` sewn into the join's surfaces (`TracedSewing`), within its
   * tolerance: one body per connected result, a solid where no rim is left
   * (oriented outward), each checked sound, with what became of the
   * surfaces' faces and edges. The sewing must make each rim edge a surface
   * lists in `along` one with an edge of the sheets: one it leaves apart is
   * refused, naming the surface's statement. `colorsOf` gives a surface's
   * colours, freed here; without it the faces carry none (a preview). The
   * sheets stay the caller's.
   */
  static joined(
    sheets: readonly Sheet[],
    join: SurfaceJoin,
    tool: string,
    colorsOf?: (surface: JoinedSurface) => FaceColorView,
  ): Sewn {
    const sources: SourceColors[] = join.surfaces.map(surface => colorsOf
      ? { shape: surface.sheet, colors: colorsOf(surface) }
      : ColorTransfer.plain(surface.sheet));
    let sewn: Sewn;
    try {
      sewn = TracedSewing.sew({
        sources,
        pieces: join.surfaces.map(surface => surface.sheet),
        added: sheets.flatMap(sheet => sheet.getFaces()),
        tolerance: join.tolerance,
        closing: { kind: 'closed-solids' },
        tool,
      });
    } finally {
      sources.forEach(source => source.colors.delete());
    }
    try {
      const own = sewn.added.flatMap(face => face.getEdges());
      const apart = join.surfaces.find(surface => surface.along.some(edge =>
        !ShapeHistoryTracker.remapEdges([edge], sewn.history).some(image => own.some(mine => mine.isSame(image)))));
      if (apart) {
        const line = apart.holder.getSourceLocation()?.line;
        throw new BuildError(
          `${tool}: the surface could not be joined to the surface${line ? ` from line ${line}` : ''} along its rim.`,
          join.hint,
        );
      }
      return sewn;
    } catch (error) {
      TracedSewing.release(sewn);
      throw error;
    }
  }

  /** Every face the tool made, as the bodies it holds have them. */
  faces(...args: FaceBucketArgs): ISelection {
    const name = this.generateUniqueName(BucketSelection.suffix(SurfaceObject.FACES_KEY, args));
    return BucketSelection.faces(this, name, SurfaceObject.FACES_KEY, args);
  }

  /** The open rim: every edge of the bodies the object holds that bounds one face only. None for a solid. */
  boundaryEdges(...args: EdgeBucketArgs): ISelection {
    const name = this.generateUniqueName(BucketSelection.suffix(SurfaceObject.BOUNDARY_EDGES_KEY, args));
    return BucketSelection.edges(this, name, SurfaceObject.BOUNDARY_EDGES_KEY, args);
  }
}
