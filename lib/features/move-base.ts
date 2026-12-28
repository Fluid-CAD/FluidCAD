import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import { requireShapes } from "../common/operand-check.js";
import type { HeldShape } from "../helpers/live-solids.js";
import { sameObjects } from "../helpers/same-list.js";
import type { Matrix4 } from "../math/matrix4.js";
import { ShapeOps } from "../oc/shape-ops.js";

/**
 * Shared base of the statements that move the model's bodies by one
 * transform — `translate`, `rotate`, `mirror`. It holds what they have in
 * common as statements: the targets they name, the objects `.exclude()`
 * leaves out, and how those compare between two builds. Which shapes a move
 * acts on is decided in one place too (`transformTargets`); the transform
 * itself is each statement's own.
 */
export abstract class MoveBase extends SceneObject {
  private _excludedObjects: SceneObject[] = [];

  /** @param _targetObjects - The targets the statement names, or null when it names none. */
  constructor(private readonly _targetObjects: SceneObject[] | null) {
    super();
  }

  get targetObjects(): SceneObject[] | null {
    return this._targetObjects;
  }

  exclude(...objects: SceneObject[]): this {
    this._excludedObjects.push(...objects);
    return this;
  }

  /** The objects `.exclude()` named, in the order given. */
  protected get excludedObjects(): readonly SceneObject[] {
    return this._excludedObjects;
  }

  /** `objects` without those `.exclude()` named. */
  protected withoutExcluded(objects: SceneObject[]): SceneObject[] {
    return objects.filter(obj => !this._excludedObjects.includes(obj));
  }

  /** What the statement can see: its earlier siblings inside a container, else the whole scene. */
  protected objectsInScope(context: BuildSceneObjectContext): SceneObject[] {
    return this.parentId ? this.getParent().getPreviousSiblings(this) : context.getSceneObjects();
  }

  /** The named targets found among `objects`, in the order `objects` lists them, or null when the statement names none. */
  protected namedAmong(objects: SceneObject[]): SceneObject[] | null {
    const targets = this.targetObjects;
    return targets && targets.length > 0 ? objects.filter(obj => targets.includes(obj)) : null;
  }

  override validate() {
    (this.targetObjects ?? []).forEach((target, i) => requireShapes(target, `target ${i + 1}`, this.getType()));
  }

  /** Whether `other` names the same targets and leaves the same objects out. */
  protected sameTargets(other: MoveBase): boolean {
    return sameObjects(this.targetObjects, other.targetObjects)
      && sameObjects(this._excludedObjects, other._excludedObjects);
  }

  /**
   * Adds the image of every held shape under `matrix`, its face colours
   * carried along. Unless the originals are kept (`copy`), each holder loses
   * the shape it held — a named target's body is taken from wherever the
   * features since left it, not from the variable's object.
   */
  protected moveHeld(held: readonly HeldShape[], matrix: Matrix4, copy: boolean): void {
    for (const { holder, shape } of held) {
      const colors = holder.getFaceColors(shape);
      try {
        const { shape: transformed, colors: carried } = ShapeOps.transformColored({ shape, colors }, matrix);
        transformed.setMeshSource(shape, matrix);
        this.addShape(transformed);
        this.recordCarriedColors(carried);
        if (!copy) {
          holder.removeShape(shape, this, [transformed]);
        }
      } finally {
        colors.delete();
      }
    }
  }
}
