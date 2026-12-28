import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import { AxisObjectBase } from "./axis-renderable-base.js";
import { RepeatBase, RepeatAxisSource } from "./repeat-base.js";
import { sameList, sameObjects } from "../helpers/same-list.js";
import { sameAxisSource } from "./axis-source.js";

export { RepeatAxisSource } from "./repeat-base.js";

import { type NumberParam } from "../core/param.js";

export type LinearRepeatOptions = {
  count: NumberParam | number[];
  centered?: boolean;
  skip?: number[][]
} & (
    | { offset: NumberParam | number[]; length?: never }
    | { length: NumberParam | number[]; offset?: never }
);

export class RepeatLinear extends RepeatBase {
  constructor(
    public axes: RepeatAxisSource[],
    public options: LinearRepeatOptions,
    public targetObjects: SceneObject[] | null = null
    ) {
    super();
    this.setAlwaysVisible()
  }

  isContainer(): boolean {
      return true;
  }

  build(context: BuildSceneObjectContext) {
    for (const axis of this.axes) {
      if (axis instanceof AxisObjectBase) {
        axis.removeShapes(this);
      }
    }
    this.saveShapesSnapshot(context);
  }

  protected override connectorCopyAdvice(name: string): string {
    const axes = this.axes.length > 1 ? "axes" : "axis";
    return `copy('linear', ${axes}, options, ${name}), or copy(<this repeat>, ${name}) to follow it`;
  }

  compareTo(other: RepeatLinear): boolean {
    if (!(other instanceof RepeatLinear)) {
      return false;
    }

    if (!super.compareTo(other)) {
      return false;
    }

    if (!sameList(this.axes, other.axes, sameAxisSource)) {
      return false;
    }

    if (!sameObjects(this.targetObjects, other.targetObjects)) {
      return false;
    }

    if (JSON.stringify(this.options) !== JSON.stringify(other.options)) {
      return false;
    }

    return true;
  }

  getType(): string {
    return "repeat-linear";
  }

  serialize() {
    return {
    }
  }
}
