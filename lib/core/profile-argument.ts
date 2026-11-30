import { SceneObject } from "../common/scene-object.js";
import { SelectSceneObject } from "../features/select.js";
import type { ProfileSource } from "../features/extrude-base.js";
import type { Extrudable } from "../helpers/types.js";
import type { SceneParserContext } from "../index.js";
import { implicitProfile } from "../features/offset-outline-guard.js";

/**
 * How a profile feature's builder (extrude, revolve, sweep) reads the profile
 * it is given last: a sketch (or one of its statements), or, after the
 * feature's own arguments, a scene object that holds what the feature can
 * sweep in place of a sketch's regions — faces, swept as they stand by a
 * solid extrude, or curves (a curve, a sketch statement, a feature's edge
 * accessor, a selection of edges), which `.surface()` sweeps. A `select()`
 * of anything but faces or edges is not taken as one. With neither, the
 * last sketch.
 *
 * Several profiles are given one after the other, after the feature's own
 * arguments (`extrude(25, s, c)`, `revolve('z', 90, s.geometries.l1, e)`):
 * `.surface()` sweeps the curves of them all as one profile. The first
 * argument is the feature's own unless it is a sketch standing alone
 * (`extrude(s)`), so a face to extrude up to (`extrude(face, s)`) and an
 * axis, a sketch line among them (`revolve(l, s)`), are never taken for a
 * profile. A feature whose first argument is its own even when it is a
 * sketch standing alone (a sweep's path, `sweep(s)`) says so with `own`.
 * With no profile written, the feature takes the last sketch, and for one
 * release the offset surface written after it (`implicitProfile`).
 */
export class ProfileArgument {

  /**
   * Takes the profile off the end of `args` (which keeps the rest), adding a
   * non-sketch one to the scene so it builds first. The first `own`
   * arguments are the feature's, whatever they are.
   */
  static take(args: unknown[], context: SceneParserContext, own = 0): ProfileSource | undefined {
    const profiles: SceneObject[] = [];
    while (args.length > own && ProfileArgument.endsInProfile(args)) {
      const source = args.pop() as SceneObject;
      if (!ProfileArgument.isExtrudable(source)) {
        context.addSceneObject(source);
      }
      profiles.unshift(source);
    }
    if (profiles.length === 0) {
      return implicitProfile(context);
    }
    return profiles.length === 1 ? profiles[0] : profiles;
  }

  /** Whether the last of `args` is a profile: a sketch standing alone, or, after the first argument, a sketch or anything else that holds faces or curves. */
  private static endsInProfile(args: unknown[]): boolean {
    const last = args[args.length - 1];
    if (args.length === 1) {
      return ProfileArgument.isExtrudable(last);
    }
    return args.length >= 2 && (ProfileArgument.isExtrudable(last) || ProfileArgument.isShapeSource(last));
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
