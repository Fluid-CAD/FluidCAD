import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import { Matrix4 } from "../math/matrix4.js";
import { ShapeOps } from "../oc/shape-ops.js";
import { LazyVertex } from "./lazy-vertex.js";
import { requireShapes } from "../common/operand-check.js";
import { transformTargets } from "../helpers/transform-targets.js";
import { PointResolver } from "./point-resolver.js";
import { SheetMetalPart } from "./sheet-metal/sheet-metal-part.js";

export class Translate extends SceneObject {
  private _targetObjects: SceneObject[] | null = null;
  private _excludedObjects: SceneObject[] = [];

  constructor(private amount: LazyVertex, private copy: boolean = false, ...targets: SceneObject[]) {
    super();
    this._targetObjects = targets.length > 0 ? targets : null;
  }

  get targetObjects(): SceneObject[] {
    return this._targetObjects;
  }

  exclude(...objects: SceneObject[]): this {
    this._excludedObjects.push(...objects);
    return this;
  }

  override validate() {
    if (!this._targetObjects) {
      return;
    }
    for (let i = 0; i < this._targetObjects.length; i++) {
      requireShapes(this._targetObjects[i], `target ${i + 1}`, "translate");
    }
  }

  build(context: BuildSceneObjectContext) {
    const exclude = (objects: SceneObject[]) => objects.filter(obj => !this._excludedObjects.includes(obj));
    const targets = this.targetObjects ? exclude(this.targetObjects) : null;
    const amount = PointResolver.toWorldVector(this.amount);
    const matrix = Matrix4.fromTranslation(amount.x, amount.y, amount.z);

    // A named target's body is moved from wherever the features since left
    // it: the holder loses it, not the variable's object.
    const held = transformTargets("translate", targets, exclude(context.getSceneObjects()), context.getSceneObjects());
    SheetMetalPart.refuseTaking("translate", this.copy ? 'copied' : 'moved', held, context.getSceneObjects());
    for (const { holder, shape } of held) {
      const colors = holder.getFaceColors(shape);
      try {
        const { shape: transformed, colors: carried } = ShapeOps.transformColored({ shape, colors }, matrix);
        transformed.setMeshSource(shape, matrix);
        this.addShape(transformed);
        this.recordCarriedColors(carried);
        if (!this.copy) {
          holder.removeShape(shape, this, [transformed]);
        }
      } finally {
        colors.delete();
      }
    }
  }

  override getDependencies(): SceneObject[] {
    return this.targetObjects ? [...this.targetObjects] : [];
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const targets = this.targetObjects
      ? this.targetObjects.map(obj => remap.get(obj) || obj)
      : [];
    const copy = new Translate(this.amount, this.copy, ...targets);
    if (this._excludedObjects.length > 0) {
      const remappedExcluded = this._excludedObjects.map(obj => remap.get(obj) || obj);
      copy.exclude(...remappedExcluded);
    }
    return copy;
  }

  compareTo(other: Translate): boolean {
    if (!(other instanceof Translate)) {
      return false;
    }

    if (!super.compareTo(other)) {
      return false;
    }

    if (!this.amount.compareTo(other.amount)) {
      return false;
    }

    if (this.copy !== other.copy) {
      return false;
    }

    const thisTargetObjects = this.targetObjects || [];
    const otherTargetObjects = other.targetObjects || [];

    if (thisTargetObjects.length !== otherTargetObjects.length) {
      return false;
    }

    for (let i = 0; i < thisTargetObjects.length; i++) {
      if (!thisTargetObjects[i].compareTo(otherTargetObjects[i])) {
        return false;
      }
    }

    if (this._excludedObjects.length !== other._excludedObjects.length) {
      return false;
    }

    for (let i = 0; i < this._excludedObjects.length; i++) {
      if (!this._excludedObjects[i].compareTo(other._excludedObjects[i])) {
        return false;
      }
    }

    return true;
  }

  getType(): string {
    return "translate";
  }

  serialize() {
    return {
      amount: this.amount
    }
  }
}
