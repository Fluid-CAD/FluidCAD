import { Axis, AxisTransformOptions } from "../math/axis.js";
import { SelectSceneObject } from "./select.js";
import { AxisObjectBase } from "./axis-renderable-base.js";
import { EdgeOps } from "../oc/edge-ops.js";
import { Edge } from "../common/edge.js";
import { SceneObject } from "../common/scene-object.js";
import { requireShapes } from "../common/operand-check.js";
import { info } from "../common/log.js";

export class AxisFromEdge extends AxisObjectBase {

  constructor(private sourceObject: SceneObject, private options_?: AxisTransformOptions) {
    super();
  }

  /** The wrapped edge/axis source (read-only — derived-op source tracking). */
  get source(): SceneObject {
    return this.sourceObject;
  }

  /** The chained transform options, if any — an offset/rotated axis is no
   * longer the source line itself. */
  get options(): AxisTransformOptions | undefined {
    return this.options_;
  }

  override validate() {
    // AxisObjectBase sources expose the axis directly — no shapes required.
    if (this.sourceObject instanceof AxisObjectBase) {
      return;
    }
    requireShapes(this.sourceObject, "source", "axis", { filter: { excludeGuide: false } });
  }

  build() {
    let axis: Axis;
    if (this.sourceObject instanceof SelectSceneObject) {
      const shapes = this.sourceObject.getShapes({ excludeGuide: false });
      info(`Axis: Retrieved ${shapes.length} shapes from selection`);
      if (shapes.length === 0) {
        throw new Error("Axis: Selected object has no shapes to extract axis from");
      }

      if (shapes.length > 1) {
        throw new Error("Axis: Selected object has multiple shapes; cannot determine axis");
      }

      const shape: Edge = shapes[0] as Edge;

      if (!shape.isEdge()) {
        throw new Error("Axis: Selected shape is not an edge; cannot extract axis: " + shape.getType());
      }

      for (const s of shapes) {
        this.sourceObject.removeShape(s, this);
      }

      axis = EdgeOps.edgeToAxis(shape);
    }
    else if (this.sourceObject instanceof AxisObjectBase) {
      axis = this.sourceObject.getAxis();
    }
    else if (this.sourceObject instanceof SceneObject) {
      const shapes = this.sourceObject.getShapes({ excludeGuide: false });
      info(`Axis: Retrieved ${shapes.length} shapes from source object`);
      if (shapes.length === 0) {
        throw new Error("Axis: Source object has no shapes to extract axis from");
      }

      if (shapes.length > 1) {
        throw new Error("Axis: Source object has multiple shapes; cannot determine axis");
      }

      const shape: Edge = shapes[0] as Edge;

      if (!shape.isEdge()) {
        throw new Error("Axis: Source shape is not an edge; cannot extract axis: " + shape.getType());
      }

      axis = EdgeOps.edgeToAxis(shape);
    }

    if (this.options_) {
      axis = axis.transform(this.options_);
    }

    this.setState('axis', axis);
    this.addAxisEdge(axis);
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const sourceObject = remap.get(this.sourceObject) || this.sourceObject;
    return new AxisFromEdge(sourceObject, this.options_);
  }

  compareTo(other: AxisFromEdge): boolean {
    if (!(other instanceof AxisFromEdge)) {
      return false;
    }

    if (!super.compareTo(other)) {
      return false;
    }

    if (!this.sourceObject.compareTo(other.sourceObject)) {
      return false;
    }

    if (JSON.stringify(this.options_) !== JSON.stringify(other.options_)) {
      return false;
    }

    return true;
  }

  getUniqueType(): string {
    return 'axis-from-edge';
  }

  serialize() {
    return {
      selection: this.sourceObject.serialize(),
      options: this.options_,
    }
  }
}
