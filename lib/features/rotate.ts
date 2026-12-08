import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import { Matrix4 } from "../math/matrix4.js";
import { rad } from "../helpers/math-helpers.js";
import { ShapeOps } from "../oc/shape-ops.js";
import { AxisObjectBase } from "./axis-renderable-base.js";
import { requireShapes } from "../common/operand-check.js";
import { transformTargets } from "../helpers/transform-targets.js";
import { SheetMetalPart } from "./sheet-metal/sheet-metal-part.js";

export class Rotate extends SceneObject {
  private _targetObjects: SceneObject[] | null = null;
  private _excludedObjects: SceneObject[] = [];

  constructor(
    public axis: AxisObjectBase,
    public angle: number,
    private copy: boolean = false,
    ...targets: SceneObject[]) {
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
      requireShapes(this._targetObjects[i], `target ${i + 1}`, "rotate");
    }
  }

  build(context: BuildSceneObjectContext) {
    let objects: SceneObject[];

    if (this.parentId) {
      objects = this.getParent().getPreviousSiblings(this);
    }
    else {
      objects = context.getSceneObjects();
    }

    const named = this.targetObjects && this.targetObjects.length > 0
      ? objects.filter(obj => this.targetObjects.includes(obj))
      : null;
    const exclude = (list: SceneObject[]) => list.filter(obj => !this._excludedObjects.includes(obj));

    this.axis.removeShapes(this)

    const axis = this.axis.getAxis();
    const matrix = Matrix4.fromRotationAroundAxis(axis.origin, axis.direction, rad(this.angle));

    // A named target's body is turned from wherever the features since left
    // it: the holder loses it, not the variable's object.
    const held = transformTargets("rotate", named && exclude(named), exclude(objects), context.getSceneObjects());
    SheetMetalPart.refuseTaking("rotate", this.copy ? 'copied' : 'turned', held, context.getSceneObjects());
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

  compareTo(other: Rotate): boolean {
    if (!(other instanceof Rotate)) {
      return false;
    }

    if (!super.compareTo(other)) {
      return false;
    }

    if (this.copy !== other.copy) {
      return false;
    }

    if (this.angle !== other.angle) {
      return false;
    }

    if (this.axis) {
      if (!this.axis.compareTo(other.axis)) {
        return false;
      }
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
    return "rotate";
  }

  getUniqueType(): string {
    return 'rotate-shape'
  }

  serialize() {
    return {
      angle: this.angle
    }
  }
}
