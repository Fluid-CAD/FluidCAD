import { SceneObject } from "../common/scene-object.js";
import { registerBuilder, SceneParserContext } from "../index.js";
import { Sweep } from "../features/sweep.js";
import { ISweep, ISceneObject } from "./interfaces.js";
import { ProfileArgument } from "./profile-argument.js";

interface SweepFunction {
  /**
   * Sweeps the last sketch along a path. Chain `.surface()` to carry the
   * profile's curves along the path without filling them, leaving a surface.
   * @param path - The path to sweep along: a sketch, a curve or a selection of edges
   */
  (path: ISceneObject): ISweep;

  /**
   * Sweeps the given sketch along a path. Chain `.surface()` to carry the
   * profile's curves along the path without filling them, leaving a surface.
   * @param path - The path to sweep along: a sketch, a curve or a selection of edges
   * @param target - The sketch to sweep; with `.surface()`, a sketch, one of its entities (`s.geometries.l1`), a curve or a selection of edges
   */
  (path: ISceneObject, target?: ISceneObject): ISweep;

  /**
   * Sweeps several profiles along a path into surfaces in one statement,
   * with `.surface()`: the curves of them all are one profile, chained
   * together where they meet.
   * @param path - The path to sweep along: a sketch, a curve or a selection of edges
   * @param profiles - The profiles: sketches, single entities of a sketch (`s.geometries.l1`), curves, selections of edges
   */
  (path: ISceneObject, ...profiles: ISceneObject[]): ISweep;
}

function build(context: SceneParserContext): SweepFunction {

  //@ts-ignore
  return function sweep() {
    const args = [...arguments];

    if (args.length === 0) {
      throw new Error("sweep() requires at least a path argument.");
    }

    // The path comes first and is never the profile, even a sketch standing alone.
    const profile = ProfileArgument.take(args, context, 1);
    const path = args[0] as SceneObject;

    context.addSceneObject(path);
    const result = new Sweep(path, profile);
    context.addSceneObject(result);
    return result;
  } as SweepFunction;
}

export default registerBuilder(build);
