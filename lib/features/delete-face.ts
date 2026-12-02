import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import { BuildError } from "../common/build-error.js";
import { Operands } from "../common/operands.js";
import { requireShapes } from "../common/operand-check.js";
import type { BodyShape } from "../common/body-shape.js";
import type { Edge } from "../common/edge.js";
import type { Face } from "../common/face.js";
import { ShapeHistoryTracker } from "../common/shape-history-tracker.js";
import { IDeleteFace, ISelection } from "../core/interfaces.js";
import { FaceOperand } from "../helpers/face-operand.js";
import { recordModifierHistory } from "../helpers/scene-helpers.js";
import { ColorTransfer, type SourceColors } from "../oc/color-transfer.js";
import { DeleteFaceOps, type DeleteFaceMode, type DeleteFaceResult } from "../oc/delete-face-ops.js";
import { BucketSelection, EdgeBucketArgs, FaceBucketArgs } from "./bucket-selection.js";

/** The faces to delete of one body, with the object holding it (none for a preview's picked face no statement names). */
export type DeleteFaceGroup = { body: BodyShape; holder: SceneObject | null; faces: Face[] };

/**
 * `deleteFace(...faces)`: takes faces out of the bodies that own them and,
 * as `.mode()` says, closes the gap by growing the faces around it
 * (`'heal'`, the default), closes each opening with a new face (`'cap'`),
 * or leaves it open (`'open'`), a solid becoming a surface. Each body is
 * treated on its own and changed in place in the model's history: its
 * holder loses it and the delete face holds what it became, as a fillet or
 * a draft does.
 *
 * `capFaces()` answers the new faces (cap) and `boundaryEdges()` the rim
 * left open (open); each is empty in the other modes.
 */
export class DeleteFace extends SceneObject implements IDeleteFace {
  /** The statement's callee, which every refusal leads with. */
  static readonly TOOL = DeleteFaceOps.TOOL;

  /** The values `.mode()` takes, in the order of the dialog's tabs. */
  static readonly MODES: readonly DeleteFaceMode[] = ['heal', 'cap', 'open'];

  /** State key of the new faces, the bucket `capFaces()` reads (see `BucketDefs.FACES`). */
  static readonly CAP_FACES_KEY = 'cap-faces';

  /** State key of the rim left open, the bucket `boundaryEdges()` reads (see `BucketDefs.EDGES`). */
  static readonly BOUNDARY_EDGES_KEY = 'boundary-edges';

  private _mode: DeleteFaceMode = 'heal';

  constructor(private faces: SceneObject[]) {
    super();
  }

  /** The face operands, in the order given. */
  get faceOperands(): readonly SceneObject[] {
    return this.faces;
  }

  mode(value: DeleteFaceMode): this {
    if (!DeleteFace.MODES.includes(value)) {
      throw new Error(`${DeleteFace.TOOL}: .mode() takes 'heal', 'cap' or 'open'.`);
    }
    this._mode = value;
    return this;
  }

  /** What happens to the gap: `'heal'` unless `.mode()` says otherwise. */
  getMode(): DeleteFaceMode {
    return this._mode;
  }

  /** The new faces, one per opening, in cap mode; none otherwise. */
  capFaces(...args: FaceBucketArgs): ISelection {
    const name = this.generateUniqueName(BucketSelection.suffix(DeleteFace.CAP_FACES_KEY, args));
    return BucketSelection.faces(this, name, DeleteFace.CAP_FACES_KEY, args);
  }

  /** The rim the deleted faces left, in open mode; none otherwise. */
  boundaryEdges(...args: EdgeBucketArgs): ISelection {
    const name = this.generateUniqueName(BucketSelection.suffix(DeleteFace.BOUNDARY_EDGES_KEY, args));
    return BucketSelection.edges(this, name, DeleteFace.BOUNDARY_EDGES_KEY, args);
  }

  override validate(): void {
    this.faces.forEach((operand, i) => requireShapes(operand, `face selection ${i + 1}`, DeleteFace.TOOL));
  }

  override build(context: BuildSceneObjectContext): void {
    const groups = FaceOperand.byBody(this.faces, context.getSceneObjects(), DeleteFace.TOOL);
    if (groups.length === 0) {
      // A lazy accessor is empty only once built, past validate().
      throw new BuildError(
        `${DeleteFace.TOOL}: the selection holds no faces.`,
        `A later operation may have removed the selected faces, or the filter matched nothing. Select faces of the model as it stands here.`,
      );
    }
    const results = DeleteFace.deleteAll(groups, this._mode, group => group.holder!.getFaceColors(group.body));

    const caps: Face[] = [];
    const rim: Edge[] = [];
    results.forEach((result, i) => {
      const { body, holder } = groups[i];
      holder.removeShape(body, this, result.bodies);
      recordModifierHistory(result.history, holder, this);
      this.recordCarriedColors(result.colors);
      this.addShapes(result.bodies);
      caps.push(...result.capFaces);
      rim.push(...result.rimEdges);
    });
    this.setState(DeleteFace.CAP_FACES_KEY, caps);
    this.setState(DeleteFace.BOUNDARY_EDGES_KEY, rim);

    // A face selection is claimed, as split claims one: its highlight
    // leaves the display from here on, while its faces stay readable — the
    // edit dialog's preview reads them on the body as it stood before.
    for (const operand of this.faces) {
      if (operand.isSelection() || operand.isLazy()) {
        operand.removeShapesFromDisplay(this);
      }
    }
  }

  /**
   * What deleting each group's faces as `mode` says makes of its body, in
   * the groups' order: every group is refused, or every result made, so a
   * refusal of the second body leaves the first as it was. A group naming
   * every face of its body is refused. `colorsOf` gives the colours of a
   * group's body, freed here; without it the faces carry none (a preview).
   */
  static deleteAll(
    groups: readonly DeleteFaceGroup[],
    mode: DeleteFaceMode,
    colorsOf?: (group: DeleteFaceGroup) => ReturnType<SceneObject['getFaceColors']>,
  ): DeleteFaceResult[] {
    for (const group of groups) {
      if (group.faces.length >= group.body.getFaces().length) {
        throw DeleteFaceOps.allFacesRefusal(DeleteFace.nameOf(group));
      }
    }
    const results: DeleteFaceResult[] = [];
    try {
      for (const group of groups) {
        const source: SourceColors = colorsOf
          ? { shape: group.body, colors: colorsOf(group) }
          : ColorTransfer.plain(group.body);
        try {
          results.push(DeleteFace.deleteOne(source, group.faces, mode));
        } finally {
          if (colorsOf) {
            source.colors.delete();
          }
        }
      }
      return results;
    } catch (error) {
      DeleteFace.release(results);
      throw error;
    }
  }

  /** Frees everything `results` hold: what a preview drew, or results a later refusal left unused. */
  static release(results: readonly DeleteFaceResult[]): void {
    for (const result of results) {
      ShapeHistoryTracker.shapesOf(result.history).forEach(shape => shape.dispose());
      ColorTransfer.disposeCarried(result.colors);
      result.bodies.forEach(body => body.dispose());
    }
  }

  private static deleteOne(source: SourceColors, faces: Face[], mode: DeleteFaceMode): DeleteFaceResult {
    switch (mode) {
      case 'heal': return DeleteFaceOps.heal(source, faces);
      case 'cap': return DeleteFaceOps.cap(source, faces);
      case 'open': return DeleteFaceOps.open(source, faces);
    }
  }

  /** How a refusal names a group's body: `the solid from line 4`. */
  private static nameOf(group: DeleteFaceGroup): string {
    const line = group.holder?.getSourceLocation()?.line;
    return `the ${group.body.isSolid() ? 'solid' : 'surface'}${line ? ` from line ${line}` : ''}`;
  }

  override getType(): string {
    return 'delete-face';
  }

  override getDisplayType(): string {
    return 'Delete Face';
  }

  override getDependencies(): SceneObject[] {
    return Operands.all(this.faces);
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const copy = new DeleteFace(Operands.remap(this.faces, remap));
    copy._mode = this._mode;
    return copy;
  }

  override compareTo(other: SceneObject): boolean {
    return other instanceof DeleteFace && super.compareTo(other)
      && this._mode === other._mode
      && Operands.same(this.faces, other.faces);
  }

  serialize() {
    return {
      faces: Operands.serialize(this.faces),
      mode: this._mode,
    };
  }
}
