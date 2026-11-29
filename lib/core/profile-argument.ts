import { SceneObject } from "../common/scene-object.js";
import { SelectSceneObject } from "../features/select.js";
import type { Extrudable } from "../helpers/types.js";
import type { SceneParserContext } from "../index.js";

/**
 * How a profile feature's builder (extrude, revolve) reads the profile
 * it is given last: a sketch (or one of its statements), or, after the
 * feature's own arguments, a scene object that holds what the feature can
 * sweep in place of a sketch's regions — faces, swept as they stand by a
 * solid extrude, or curves (a curve, a sketch statement, a feature's edge
 * accessor, a selection of edges), which `.surface()` sweeps. A `select()`
 * of anything but faces or edges is not taken as one. With neither, the
 * last sketch.
 */
export class ProfileArgument {

  /** Takes the profile off the end of `args` (which keeps the rest), adding a non-sketch one to the scene so it builds first. */
  static take(args: unknown[], context: SceneParserContext): Extrudable | SceneObject | undefined {
    const last = args.length > 0 ? args[args.length - 1] : undefined;
    if (ProfileArgument.isExtrudable(last)) {
      return args.pop() as Extrudable;
    }
    if (args.length >= 2 && ProfileArgument.isShapeSource(last)) {
      const source = args.pop() as SceneObject;
      context.addSceneObject(source);
      return source;
    }
    return context.getLastExtrudable() || undefined;
  }

  static isExtrudable(obj: unknown): obj is Extrudable {
    return obj instanceof SceneObject && obj.isExtrudable();
  }

  private static isShapeSource(obj: unknown): obj is SceneObject {
    if (!(obj instanceof SceneObject) || ProfileArgument.isExtrudable(obj)) {
      return false;
    }
    if (obj instanceof SelectSceneObject) {
      return obj.shapeType() === 'face' || obj.shapeType() === 'edge';
    }
    return true;
  }
}
