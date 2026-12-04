import { registerBuilder, SceneParserContext } from "../index.js";
import { AxisLike } from "../math/axis.js";
import { Revolve } from "../features/revolve.js";
import { resolveAxis } from "../helpers/resolve.js";
import type { ProfileSource } from "../features/extrude-base.js";
import { SceneObject } from "../common/scene-object.js";
import { IConnector, IRevolve, ISceneObject } from "./interfaces.js";
import { type NumberParam, isNumberParam, resolveParam } from "./param.js";
import { ProfileArgument } from "./profile-argument.js";

interface RevolveFunction {
  /**
   * Revolves the last sketch 360 degrees around an axis. Chain `.surface()`
   * to turn the profile's curves without filling them, leaving a surface.
   * @param axisLike - The axis to revolve around — a world axis, an `axis()`, or a connector (its Z axis through its origin)
   * @param target - The sketch to revolve; with `.surface()`, a sketch, one of its entities (`s.geometries.l1`), a curve or a selection of edges
   */
  (axisLike: AxisLike | IConnector, target?: ISceneObject): IRevolve;
  /**
   * Revolves several profiles 360 degrees into surfaces in one statement,
   * with `.surface()`: the curves of them all are one profile, chained
   * together where they meet.
   * @param axisLike - The axis to revolve around — a world axis, an `axis()`, or a connector (its Z axis through its origin)
   * @param profiles - The profiles: sketches, single entities of a sketch (`s.geometries.l1`), curves, selections of edges
   */
  (axisLike: AxisLike | IConnector, ...profiles: ISceneObject[]): IRevolve;
  /**
   * Revolves the last sketch by a given angle around an axis. Chain
   * `.surface()` to turn the profile's curves without filling them, leaving
   * a surface.
   * @param axisLike - The axis to revolve around — a world axis, an `axis()`, or a connector (its Z axis through its origin)
   * @param angle - The sweep angle in degrees
   * @param target - The sketch to revolve; with `.surface()`, a sketch, one of its entities, a curve or a selection of edges
   */
  (axisLike: AxisLike | IConnector, angle: NumberParam, target?: ISceneObject): IRevolve;
  /**
   * Revolves several profiles by a given angle into surfaces, with
   * `.surface()`.
   * @param axisLike - The axis to revolve around — a world axis, an `axis()`, or a connector (its Z axis through its origin)
   * @param angle - The sweep angle in degrees
   * @param profiles - The profiles: sketches, single entities of a sketch, curves, selections of edges
   */
  (axisLike: AxisLike | IConnector, angle: NumberParam, ...profiles: ISceneObject[]): IRevolve;
}

function build(context: SceneParserContext): RevolveFunction {

  function doRevolve(params: any[], extrudable?: ProfileSource): Revolve {
    const defaultAngle = 360;

    // (axis)
    if (params.length === 1) {
      const axis = resolveAxis(params[0], context);
      return new Revolve(axis, defaultAngle, extrudable);
    }

    // (axis, angle)
    if (params.length === 2) {
      const axis = resolveAxis(params[0], context);
      if (isNumberParam(params[1])) {
        return new Revolve(axis, resolveParam(params[1] as NumberParam), extrudable);
      }
    }

    throw new Error("Invalid parameters for revolve function.");
  }

  return function revolve(): Revolve {
    const args = [...arguments];
    const extrudable = ProfileArgument.take(args, context);
    const result = doRevolve(args, extrudable);
    context.addSceneObject(result);
    return result;
  }
}

export default registerBuilder(build);
