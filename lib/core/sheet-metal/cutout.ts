import { registerBuilder, SceneParserContext } from "../../index.js";
import { SceneObject } from "../../common/scene-object.js";
import { Cutout } from "../../features/sheet-metal/cutout.js";
import { ICutout, ISceneObject } from "../interfaces.js";
import { OperandArguments } from "../operand-arguments.js";

interface CutoutFunction {
  /**
   * Cuts the last sketch's closed profile through the walls of a sheet
   * metal part, square to the sheet.
   */
  (): ICutout;
  /**
   * Cuts a closed sketch profile through the walls of a sheet metal part,
   * square to the sheet, as a laser or a punch cuts it in the flat. The
   * profile is projected along its sketch's normal onto every wall it
   * meets, on both sides of the sketch, and the footprint is cut through
   * each wall along the wall's own normal: the edges of the hole are square
   * to the sheet even when the sketch is tilted to the wall. A sketch drawn
   * on a wall cuts what `extrude(…).remove()` through that wall would.
   *
   * Chain `.extent()` to choose the footprint where the sketch is tilted,
   * `.through("first")` to cut only the wall nearest the sketch, and
   * `.scope(…)` to limit the parts it cuts. A cut-out that would reach a
   * bend is refused.
   * @param profile - A sketch with a closed profile; holes are allowed.
   */
  (profile: ISceneObject): ICutout;
}

function build(context: SceneParserContext): CutoutFunction {
  return function cutout(...args: unknown[]) {
    if (context.getActiveSketch()) {
      throw new Error("cutout() is written outside a sketch: it cuts a sketch's profile through a sheet metal part.");
    }
    if (args.length > 1 || (args.length === 1 && !(args[0] instanceof SceneObject && args[0].isExtrudable()))) {
      throw new Error(
        `cutout() takes a sketch, e.g. cutout(s); got ${args.map(arg => OperandArguments.describe(arg)).join(', ')}.`,
      );
    }
    const profile = (args[0] as SceneObject | undefined) ?? context.getLastExtrudable() ?? undefined;
    const result = new Cutout(profile as SceneObject | undefined);
    context.addSceneObject(result);
    return result;
  } as CutoutFunction;
}

export default registerBuilder(build);
