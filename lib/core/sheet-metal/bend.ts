import { registerBuilder, SceneParserContext } from "../../index.js";
import { SceneObject } from "../../common/scene-object.js";
import { Bend } from "../../features/sheet-metal/bend.js";
import { RulesLookup } from "../../features/sheet-metal/rules-lookup.js";
import { IBend, ISceneObject } from "../interfaces.js";
import { OperandArguments } from "../operand-arguments.js";

interface BendFunction {
  /**
   * Folds a flat wall of a sheet metal part along a straight line drawn on
   * it. Material is folded, not added: the flat pattern of the part is the
   * same before and after. Draw the line in a sketch on the wall's face
   * (`sketch(base.endFaces(), () => …)`); it is carried to the wall's
   * outline if it is shorter, and must cross the wall from edge to edge.
   *
   * By default the side with more material stays and the other folds 90°
   * up, towards the face the line is drawn on, the bend centred on the
   * line, with the rules' radius and K-factor (`sheetMetal()`). Chain
   * `.angle()`, `.flip()`, `.keep("other")`, `.align()`, `.radius()` and
   * `.kFactor()` to change them.
   *
   * Give several lines — a list — for one bend on each, all alike, folded
   * one after the other.
   * @param lines - A straight sketch line on a wall's face, or a straight edge on one, e.g. `l`, or a list of them, e.g. `[l1, l2]`.
   */
  (lines: ISceneObject | ISceneObject[]): IBend;
}

function build(context: SceneParserContext): BendFunction {
  return function bend(...args: unknown[]) {
    if (context.getActiveSketch()) {
      throw new Error("bend() is written outside a sketch: it folds a wall of a sheet metal part along a line drawn in one.");
    }
    const given = args[0];
    const lines = Array.isArray(given) ? given : [given];
    if (args.length !== 1 || lines.length === 0 || !lines.every(line => line instanceof SceneObject)) {
      throw new Error(
        "bend() takes a line drawn on a wall (or a list of lines), e.g. bend(l) or bend([l1, l2]); "
        + `got ${args.map(arg => OperandArguments.describe(arg)).join(', ') || 'nothing'}.`,
      );
    }
    for (const line of lines as SceneObject[]) {
      context.addSceneObject(line);
    }
    const result = new Bend(RulesLookup.capture(context), lines as SceneObject[]);
    context.addSceneObject(result);
    return result;
  } as BendFunction;
}

export default registerBuilder(build);
