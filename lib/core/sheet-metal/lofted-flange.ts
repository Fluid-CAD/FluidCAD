import { registerBuilder, SceneParserContext } from "../../index.js";
import { SceneObject } from "../../common/scene-object.js";
import { LoftedFlange } from "../../features/sheet-metal/lofted-flange.js";
import { RulesLookup } from "../../features/sheet-metal/rules-lookup.js";
import { ILoftedFlange, ISceneObject } from "../interfaces.js";
import { OperandArguments } from "../operand-arguments.js";

interface LoftedFlangeFunction {
  /**
   * Makes a sheet metal transition between two sketch profiles on parallel
   * planes — a square-to-round, a cone, a hopper — that still unfolds.
   * Each profile is one chain of lines and arcs, both open or both closed;
   * a closed one bulges outward everywhere. The sheet touches both profiles
   * along straight lines: a straight side becomes a flat wall, facing the
   * parallel side or the point of the other profile that runs its way; a
   * curve becomes flat facets with a bend of the rules' radius
   * (`sheetMetal()`) between each two — `.facets(n)` or `.tolerance(t)` say
   * how many — or stays smooth with `.rolled()` where it is a cone or a
   * cylinder. A sharp corner needs no rounding: facing a corner it is one
   * bend, facing a curve it is rounded by the bend radius and the facets
   * fan out from it.
   *
   * The sheet is as thick as the rules say, outside the profiles
   * (`.side()` for inside or centred). Closed profiles are split by the
   * rules' gap in the middle of the longest straight side (`.rip(point)`
   * for another place), so the part opens flat.
   * @param first - A sketch holding one chain of lines and arcs.
   * @param second - A sketch on a parallel plane, open or closed like the first.
   */
  (first: ISceneObject, second: ISceneObject): ILoftedFlange;
}

function build(context: SceneParserContext): LoftedFlangeFunction {
  return function loftedFlange(...args: unknown[]) {
    if (context.getActiveSketch()) {
      throw new Error("loftedFlange() is written outside a sketch: it joins two sketch profiles with sheet metal.");
    }
    const [first, second] = args;
    if (args.length !== 2 || !(first instanceof SceneObject) || !(second instanceof SceneObject) || !first.isExtrudable() || !second.isExtrudable()) {
      throw new Error(
        "loftedFlange() takes two sketches, e.g. loftedFlange(a, b); "
        + `got ${args.map(arg => OperandArguments.describe(arg)).join(', ') || 'nothing'}.`,
      );
    }
    const result = new LoftedFlange(RulesLookup.capture(context), first, second);
    context.addSceneObject(result);
    return result;
  } as LoftedFlangeFunction;
}

export default registerBuilder(build);
