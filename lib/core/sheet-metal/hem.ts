import { registerBuilder, SceneParserContext } from "../../index.js";
import { SceneObject } from "../../common/scene-object.js";
import { Hem } from "../../features/sheet-metal/hem.js";
import { RulesLookup } from "../../features/sheet-metal/rules-lookup.js";
import { IHem, ISceneObject } from "../interfaces.js";
import { OperandArguments } from "../operand-arguments.js";
import { type NumberParam, isNumberParam, resolveParam } from "../param.js";

interface HemFunction {
  /**
   * Folds the border of a wall of a sheet metal part back on itself along a
   * straight edge, to stiffen it and hide the sharp edge. By default the
   * hem is closed — it lies flat over the wall, the rules' minimal gap from
   * it (`sheetMetal()`) — folds towards the face the edge belongs to, and
   * keeps the part's size: the wall is shortened so the outside of the fold
   * lies where the edge was.
   *
   * Chain `.type("open")` with `.gap()`, `.type("teardrop")` with
   * `.radius()` and `.gap()`, or `.type("rolled")` with `.radius()` and
   * `.angle()` for the other shapes; `.flip()` to fold to the other side;
   * `.position("outside")` to add the fold beyond the edge.
   *
   * Give several edges — a list, or a selection that holds several — for a
   * hem on each, all alike; where two meet at an outside corner they are
   * mitred. `.width()`, `.offset()` and `.inset()` make a hem narrower than
   * its edge, with a bend relief at each end of the fold that stops inside
   * the wall.
   * @param length - From the outside of the fold to the end of the hem, greater than 0.
   * @param edges - One or more straight edges on the outline of a wall, e.g. `base.endEdges(0)`, `[e1, e2]` or `fg.endEdges(0)`; a narrow face of the wall is taken as its upper edge.
   */
  (length: NumberParam, edges: ISceneObject | ISceneObject[]): IHem;
  /**
   * Rolls the border of a wall into a curl, with no flat: chain
   * `.type("rolled").radius(r)` and, for another turn than 270°, `.angle()`.
   * @param edges - One or more straight edges on the outline of a wall.
   */
  (edges: ISceneObject | ISceneObject[]): IHem;
}

function build(context: SceneParserContext): HemFunction {
  return function hem(...args: unknown[]) {
    if (context.getActiveSketch()) {
      throw new Error("hem() is written outside a sketch: it folds back the border of a wall of a sheet metal part.");
    }
    const refuse = () => new Error(
      "hem() takes a length and an edge (or a list of edges), e.g. hem(8, base.endEdges(0)), or the edges alone for a roll: "
      + `hem(e).type("rolled").radius(2); got ${args.map(arg => OperandArguments.describe(arg)).join(', ') || 'nothing'}.`,
    );
    let length: number | null = null;
    let given: unknown;
    if (args.length === 2 && isNumberParam(args[0])) {
      length = resolveParam(args[0]);
      given = args[1];
    } else if (args.length === 1) {
      given = args[0];
    } else {
      throw refuse();
    }
    const edges = Array.isArray(given) ? given : [given];
    if (edges.length === 0 || !edges.every(edge => edge instanceof SceneObject)) {
      throw refuse();
    }
    for (const edge of edges as SceneObject[]) {
      context.addSceneObject(edge);
    }
    const result = new Hem(RulesLookup.capture(context), length, edges as SceneObject[]);
    context.addSceneObject(result);
    return result;
  } as HemFunction;
}

export default registerBuilder(build);
