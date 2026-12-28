import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import { AxisObjectBase } from "./axis-renderable-base.js";
import { RepeatBase, RepeatAxisSource } from "./repeat-base.js";

import { type NumberParam } from "../core/param.js";
import { sameObjects } from "../helpers/same-list.js";
import { sameAxisSource } from "./axis-source.js";

export type CircularRepeatOptions = {
  count: NumberParam;
  centered?: boolean;
  skip?: number[];
} & (
    | { offset: NumberParam; angle?: never }
    | { angle: NumberParam; offset?: never }
);

export class RepeatCircular extends RepeatBase {
  constructor(
    public axis: RepeatAxisSource,
    public options: CircularRepeatOptions,
    public targetObjects: SceneObject[] | null = null
    ) {
    super();
    this.setAlwaysVisible()
  }

  isContainer(): boolean {
      return true;
  }

  build(context: BuildSceneObjectContext) {
    if (this.axis instanceof AxisObjectBase) {
      this.axis.removeShapes(this);
    }
    this.saveShapesSnapshot(context);
  }

  protected override connectorCopyAdvice(name: string): string {
    return `copy('circular', axis, options, ${name}), or copy(<this repeat>, ${name}) to follow it`;
  }

  compareTo(other: RepeatCircular): boolean {
    if (!(other instanceof RepeatCircular)) {
      return false;
    }

    if (!super.compareTo(other)) {
      return false;
    }

    if (!sameAxisSource(this.axis, other.axis)) {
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
    return "repeat-circular";
  }

  serialize() {
    return {
    }
  }
}
