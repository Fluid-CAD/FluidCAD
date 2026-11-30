import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import { BuildError } from "../common/build-error.js";
import { Operands } from "../common/operands.js";
import { requireShapes } from "../common/operand-check.js";
import type { Sheet } from "../common/sheet.js";
import { IOffsetSurface } from "../core/interfaces.js";
import { FaceOperand, type BodyFaces } from "../helpers/face-operand.js";
import { KernelTraps } from "../oc/kernel-traps.js";
import { OffsetOps } from "../oc/offset-ops.js";
import { SheetOps } from "../oc/sheet-ops.js";
import { SurfaceObject } from "./surface-object.js";

/**
 * `offset(distance, ...faces)` outside a sketch: a surface at a constant
 * distance from faces along their normals — out of a solid's material, to
 * a surface's own side, for a positive distance; the other way for a
 * negative one. A distance of zero copies the faces where they are.
 *
 * The faces are faces of solids or of surfaces, or every face of a whole
 * solid or surface (`FaceOperand`). Faces of one body that share edges
 * give one surface, their offsets extended or trimmed to meet again where
 * the faces meet at a sharp edge; faces of different bodies, or that do
 * not touch, give one surface each. The faces are read, not used up. The
 * tool has no options beyond its arguments.
 */
export class OffsetSurface extends SurfaceObject implements IOffsetSurface {
  /** The statement's callee, which every refusal leads with. */
  static readonly TOOL = 'offset';

  constructor(private distance: number, private targets: SceneObject[]) {
    super();
  }

  /** The distance as given: its sign picks the side, zero copies. */
  get offsetDistance(): number {
    return this.distance;
  }

  /** The faces argument's operands, in the order written. */
  get faceOperands(): readonly SceneObject[] {
    return this.targets;
  }

  protected override toolName(): string {
    return OffsetSurface.TOOL;
  }

  override validate(): void {
    if (!Number.isFinite(this.distance)) {
      throw new BuildError(`${OffsetSurface.TOOL}: the distance is not a number.`, `Give a length: positive, negative, or 0 to copy the faces.`);
    }
    for (const operand of this.targets) {
      requireShapes(operand, "faces", OffsetSurface.TOOL);
    }
  }

  protected buildSheets(context: BuildSceneObjectContext): Sheet[] {
    OffsetSurface.refuseCurves(this.targets);
    const groups = FaceOperand.byBody(this.targets, this.operandScope(context), OffsetSurface.TOOL);
    if (groups.length === 0) {
      throw new BuildError(
        `${OffsetSurface.TOOL}: the faces argument holds no faces.`,
        `Give a surface, a solid, or a selection of faces that matches some.`,
      );
    }
    const sheets = OffsetSurface.sheetsOf(groups);
    try {
      return OffsetSurface.offsetAll(sheets, this.distance);
    } finally {
      sheets.forEach(sheet => sheet.dispose());
    }
  }

  /**
   * The faces are read, not used up: a solid or a surface stays on screen
   * and in the model, and a selection's highlight leaves the display, what
   * it selects still readable.
   */
  protected override consumeOperands(): void {
    this.releaseFaceOperands(this.targets);
  }

  /**
   * Refuses operands that hold edges or curves — a sketch, a curve, an edge
   * selection — which an offset outside a sketch moves along faces only in
   * its curve form, pointing to that form.
   */
  static refuseCurves(operands: readonly SceneObject[]): void {
    const curves = operands.some(operand => operand.getType() === 'sketch'
      || operand.getShapes().some(shape => shape.isEdge() || shape.isWire()));
    if (curves) {
      throw new BuildError(
        `${OffsetSurface.TOOL}: these are edges.`,
        `To offset a curve along faces write offset(d, edges, { on: faces }).`,
      );
    }
  }

  /**
   * The sheets the faces of each body make, one per set of faces that share
   * an edge (`SheetOps.fromFaces`), bodies in the order `FaceOperand.byBody`
   * gives them. Each wraps the body's own faces; the caller owns and frees
   * the wrappers.
   */
  static sheetsOf(groups: BodyFaces[]): Sheet[] {
    return groups.flatMap(({ faces }) => SheetOps.fromFaces(faces));
  }

  /**
   * Each sheet offset by `distance` (`OffsetOps.offsetSheet`), the offsets
   * in order. A distance that reaches a sheet's tightest bend on the side
   * it moves to, where the offset would fold over itself, is refused before
   * the kernel is asked; a result the kernel cannot make, or makes unsound,
   * is refused with what went wrong. A refusal frees what was made.
   */
  static offsetAll(sheets: Sheet[], distance: number): Sheet[] {
    if (sheets.some(sheet => SheetOps.folds(sheet, distance))) {
      throw new BuildError(
        `${OffsetSurface.TOOL}: the distance is larger than the faces' tightest bend allows on this side.`,
        `Use a smaller distance, or the other side.`,
      );
    }
    const made: Sheet[] = [];
    try {
      for (const sheet of sheets) {
        made.push(...OffsetSurface.attempt(() => OffsetOps.offsetSheet(sheet, distance).sheets));
      }
      return made;
    } catch (error) {
      made.forEach(sheet => sheet.dispose());
      throw error;
    }
  }

  /** What `step` makes, or — when the kernel cannot make it or makes it unsound — the refusal saying why. */
  private static attempt<T>(step: () => T): T {
    try {
      return step();
    } catch (error) {
      if (KernelTraps.isTrap(error)) {
        throw error;
      }
      const detail = error instanceof BuildError ? error.diagnostic : error instanceof Error ? error.message : String(error);
      throw new BuildError(
        `${OffsetSurface.TOOL}: could not offset these faces (${detail.replace(/\.$/, '')}).`,
        `Try a smaller distance, or offset the faces in smaller groups.`,
      );
    }
  }

  override getType(): string {
    return 'offset-surface';
  }

  /**
   * What it makes: an unnamed row reads "Offset Surface 1", where the type
   * would read "Offset-surface 1". The sketch tool of the same callee keeps
   * its own name.
   */
  override getDisplayType(): string {
    return 'Offset Surface';
  }

  override getDependencies(): SceneObject[] {
    return [...this.targets];
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    return new OffsetSurface(this.distance, Operands.remap(this.targets, remap));
  }

  override compareTo(other: SceneObject): boolean {
    return other instanceof OffsetSurface && super.compareTo(other)
      && this.distance === other.distance && Operands.same(this.targets, other.targets);
  }

  serialize() {
    return {
      distance: this.distance,
      faces: Operands.serialize(this.targets),
    };
  }
}
