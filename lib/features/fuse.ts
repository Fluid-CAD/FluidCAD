import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import { Shape } from "../common/shape.js";
import { BooleanOps } from "../oc/boolean-ops.js";
import { ColorTransfer } from "../oc/color-transfer.js";
import { BOOLEAN_SURFACE_HINT, requireShapes, requireSolidOperand } from "../common/operand-check.js";
import { liveOperandShapes } from "../helpers/live-solids.js";
import { fusedInto, recordModifierHistory } from "../helpers/scene-helpers.js";
import { ShapeHistoryTracker } from "../common/shape-history-tracker.js";

export class Fuse extends SceneObject {
  private _sceneObjects: SceneObject[] = [];

  constructor(...objects: SceneObject[]) {
    super();
    this._sceneObjects = objects;
  }

  get sceneObjects(): SceneObject[] {
    return this._sceneObjects;
  }

  override validate() {
    for (let i = 0; i < this._sceneObjects.length; i++) {
      requireShapes(this._sceneObjects[i], `operand ${i + 1}`, "fuse");
      requireSolidOperand(this._sceneObjects[i], `operand ${i + 1}`, "fuse", BOOLEAN_SURFACE_HINT);
    }
  }

  build(context: BuildSceneObjectContext) {
    const p = context.getProfiler();
    let sceneObjects = this.sceneObjects;

    if (sceneObjects?.length === 0) {
      sceneObjects = context.getSceneObjects();
    }

    // Each operand's body as the features since left it, keyed to its holder
    // (liveOperandShapes) — the holder is what loses it to the fuse.
    const objShapeMap = new Map<Shape, SceneObject>();
    for (const obj of sceneObjects) {
      for (const { holder, shape } of liveOperandShapes(obj, {}, 'solid')) {
        objShapeMap.set(shape, holder);
      }
    }

    const allShapes = Array.from(objShapeMap.keys());
    if (allShapes.length < 2) {
      return;
    }

    const fuseResult = p.record('Fuse solids', () => BooleanOps.fuse(allShapes));

    if (fuseResult.result.length === allShapes.length) {
      fuseResult.dispose();
      return;
    }

    if (!fuseResult.modifiedShapes.length) {
      fuseResult.dispose();
      return;
    }

    // Color rule for the user-facing Fuse op: the FIRST input is dominant.
    // If it has any colors, propagate those to the result (and bleed across
    // adjacent faces from any uncolored input). If the first input has no
    // colors, the fused result stays uncolored — even if other inputs are
    // colored, those colors are intentionally dropped.
    const firstShape = allShapes[0];
    const firstView = objShapeMap.get(firstShape).getFaceColors(firstShape);
    try {
      if (!firstView.isEmpty()) {
        const source = { shape: firstShape, colors: firstView };
        const carried = ColorTransfer.applyThroughMaker([source], fuseResult.newShapes, fuseResult.maker);
        carried.push(...ColorTransfer.applyBleeding([source], fuseResult.newShapes, fuseResult.maker, undefined, carried));
        this.recordCarriedColors(carried);
      }
    } finally {
      firstView.delete();
    }

    // Each input leaves its holder for the body the fuse merged it into.
    const successors = fusedInto(fuseResult.modifiedShapes, fuseResult.newShapes, fuseResult.newShapes, fuseResult.maker);
    for (const shape of fuseResult.modifiedShapes) {
      const obj = objShapeMap.get(shape);
      obj.removeShape(shape, this, successors.get(shape));
    }

    this.addShapes(fuseResult.newShapes);

    // What the fuse made of each input's faces and edges, recorded on the
    // input's holder as a feature's fuse records it: a face or edge named
    // through the feature that built it is followed into the fused body.
    const inputs = fuseResult.modifiedShapes;
    const history = ShapeHistoryTracker.collect(fuseResult.maker, inputs);
    const { parts, rest } = ShapeHistoryTracker.partition(history, inputs);
    inputs.forEach((shape, i) => recordModifierHistory(parts[i], objShapeMap.get(shape), this));
    recordModifierHistory(rest, this, this);

    fuseResult.dispose();
  }

  compareTo(other: Fuse): boolean {
    if (!(other instanceof Fuse)) {
      return false;
    }

    if (!super.compareTo(other)) {
      return false;
    }

    if (this.sceneObjects.length !== other.sceneObjects.length) {
      return false;
    }

    for (let i = 0; i < this.sceneObjects.length; i++) {
      if (!this.sceneObjects[i].compareTo(other.sceneObjects[i])) {
        return false;
      }
    }

    return true;
  }

  getType(): string {
    return "fuse";
  }

  serialize() {
    return {
    }
  }
}
