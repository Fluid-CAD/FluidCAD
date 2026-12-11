import { registerBuilder, SceneParserContext } from "../../index.js";
import { SceneObject } from "../../common/scene-object.js";
import { Jog } from "../../features/sheet-metal/jog.js";
import { RulesLookup } from "../../features/sheet-metal/rules-lookup.js";
import { IJog, ISceneObject } from "../interfaces.js";
import { OperandArguments } from "../operand-arguments.js";

interface JogFunction {
  /**
   * Makes a step in a flat wall of a sheet metal part along a straight line
   * drawn on it: two opposite bends with a short wall between them, so the
   * far side ends up parallel to where it was, shifted by `offset`. Draw the
   * line in a sketch on the wall's face (`sketch(base.endFaces(), () => …)`);
   * it is carried to the wall's outline if it is shorter, and must cross the
   * wall from edge to edge.
   *
   * By default the side with more material stays and the other steps
   * towards the face the line is drawn on, with two 90° bends of the rules'
   * radius and K-factor (`sheetMetal()`), the first centred on the line; the
   * offset is measured between the two skins that face each other across
   * the step, and material is preserved: the flat pattern is unchanged.
   * Chain `.angle()`, `.flip()`, `.keep("other")`, `.measure()`,
   * `.fixedLength()`, `.radius()` and `.kFactor()` to change them.
   * @param line - A straight sketch line on a wall's face, or a straight edge on one, e.g. `l`.
   * @param offset - How far the far side steps, greater than 0, e.g. `5`.
   */
  (line: ISceneObject, offset: number): IJog;
}

function build(context: SceneParserContext): JogFunction {
  return function jog(...args: unknown[]) {
    if (context.getActiveSketch()) {
      throw new Error("jog() is written outside a sketch: it steps a wall of a sheet metal part along a line drawn in one.");
    }
    const [line, offset] = args;
    if (args.length !== 2 || !(line instanceof SceneObject) || typeof offset !== 'number') {
      throw new Error(
        "jog() takes a line drawn on a wall and the offset, e.g. jog(l, 5); "
        + `got ${args.map(arg => OperandArguments.describe(arg)).join(', ') || 'nothing'}.`,
      );
    }
    context.addSceneObject(line);
    const result = new Jog(RulesLookup.capture(context), line, offset);
    context.addSceneObject(result);
    return result;
  } as JogFunction;
}

export default registerBuilder(build);
