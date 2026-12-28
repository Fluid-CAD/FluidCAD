import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import { Matrix4 } from "../math/matrix4.js";
import { LazyVertex } from "./lazy-vertex.js";
import { transformTargets } from "../helpers/transform-targets.js";
import { MoveBase } from "./move-base.js";
import { PointResolver } from "./point-resolver.js";
import { SheetMetalPart } from "./sheet-metal/sheet-metal-part.js";

export class Translate extends MoveBase {
  constructor(private amount: LazyVertex, private copy: boolean = false, ...targets: SceneObject[]) {
    super(targets.length > 0 ? targets : null);
  }

  build(context: BuildSceneObjectContext) {
    const targets = this.targetObjects ? this.withoutExcluded(this.targetObjects) : null;
    const amount = PointResolver.toWorldVector(this.amount);
    const matrix = Matrix4.fromTranslation(amount.x, amount.y, amount.z);

    const held = transformTargets("translate", targets, this.withoutExcluded(context.getSceneObjects()), context.getSceneObjects());
    SheetMetalPart.refuseTaking("translate", this.copy ? 'copied' : 'moved', held, context.getSceneObjects());
    this.moveHeld(held, matrix, this.copy);
  }

  override getDependencies(): SceneObject[] {
    return this.targetObjects ? [...this.targetObjects] : [];
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const targets = this.targetObjects
      ? this.targetObjects.map(obj => remap.get(obj) || obj)
      : [];
    const copy = new Translate(this.amount, this.copy, ...targets);
    if (this.excludedObjects.length > 0) {
      copy.exclude(...this.excludedObjects.map(obj => remap.get(obj) || obj));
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

    return this.sameTargets(other);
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
