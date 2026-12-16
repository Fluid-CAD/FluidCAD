import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import { cutWithSceneObjects } from "../helpers/scene-helpers.js";
import { BOOLEAN_SURFACE_HINT, requireShapes, requireSolidOperand } from "../common/operand-check.js";
import { liveOperandShapes } from "../helpers/live-solids.js";

export class Subtract extends SceneObject {

  constructor(public solid1: SceneObject, public solid2: SceneObject) {
    super();
  }

  override validate() {
    requireShapes(this.solid1, "first operand", "subtract");
    requireShapes(this.solid2, "second operand", "subtract");
    requireSolidOperand(this.solid1, "first operand", "subtract", BOOLEAN_SURFACE_HINT);
    requireSolidOperand(this.solid2, "second operand", "subtract", BOOLEAN_SURFACE_HINT);
  }

  build(context: BuildSceneObjectContext) {
    const p = context.getProfiler();
    // Each operand's body as the features since left it, with its holder
    // (liveOperandShapes) — the holder is what loses it to the cut.
    const stock = liveOperandShapes(this.solid1, {}, 'solid');
    const toBeRemoved = liveOperandShapes(this.solid2, {}, 'solid');

    // The cut every removing feature runs: each stock solid the tool
    // reaches becomes this statement's, with what the cut made of its
    // faces and edges recorded on the object that held it — a face named
    // through the feature that built it is followed into what is left.
    p.record('Cut solids', () => cutWithSceneObjects(
      stock.map(({ holder, shape }) => ({ holder, solid: shape })),
      toBeRemoved.map(held => held.shape),
      null, 0, this, { recordHistoryFor: this },
    ));

    // A stock solid the tool does not reach is this statement's result all
    // the same: it is taken over as it stands, its faces the faces they were.
    for (const { holder, shape } of stock) {
      if (holder.getRemovedShapes().some(removal => removal.shape === shape && removal.removedBy === this)) {
        continue;
      }
      const taken = shape.copy();
      holder.removeShape(shape, this, [taken]);
      this.addShape(taken);
      this.carryFaceColors(holder, shape, taken);
    }

    // The tool is cut away entirely — nothing is made of it.
    for (const { holder, shape } of toBeRemoved) {
      holder.removeShape(shape, this, []);
    }
  }

  compareTo(other: Subtract): boolean {
    if (!(other instanceof Subtract)) {
      return false;
    }

    if (!super.compareTo(other)) {
      return false;
    }

    if (this.solid1.constructor !== other.solid1.constructor
      || this.solid2.constructor !== other.solid2.constructor) {
      return false;
    }

    if (!this.solid1.compareTo(other.solid1) || !this.solid2.compareTo(other.solid2)) {
      return false;
    }

    return true;
  }

  getType(): string {
    return "subtract";
  }

  serialize() {
    return {
      shape1: this.solid1.serialize(),
      shape2: this.solid2.serialize()
    }
  }
}
