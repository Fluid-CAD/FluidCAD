import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import { Matrix4 } from "../math/matrix4.js";
import { rad } from "../helpers/math-helpers.js";
import { AxisObjectBase } from "./axis-renderable-base.js";
import { transformTargets } from "../helpers/transform-targets.js";
import { MoveBase } from "./move-base.js";
import { SheetMetalPart } from "./sheet-metal/sheet-metal-part.js";

export class Rotate extends MoveBase {
  constructor(
    public axis: AxisObjectBase,
    public angle: number,
    private copy: boolean = false,
    ...targets: SceneObject[]) {
    super(targets.length > 0 ? targets : null);
  }

  build(context: BuildSceneObjectContext) {
    const objects = this.objectsInScope(context);
    const named = this.namedAmong(objects);

    this.axis.removeShapes(this)

    const axis = this.axis.getAxis();
    const matrix = Matrix4.fromRotationAroundAxis(axis.origin, axis.direction, rad(this.angle));

    const held = transformTargets("rotate", named && this.withoutExcluded(named), this.withoutExcluded(objects), context.getSceneObjects());
    SheetMetalPart.refuseTaking("rotate", this.copy ? 'copied' : 'turned', held, context.getSceneObjects());
    this.moveHeld(held, matrix, this.copy);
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

    return this.sameTargets(other);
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
