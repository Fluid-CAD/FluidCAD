import { registerBuilder, SceneParserContext } from "../../index.js";
import { SceneObject } from "../../common/scene-object.js";
import { Flange } from "../../features/sheet-metal/flange.js";
import { RulesLookup } from "../../features/sheet-metal/rules-lookup.js";
import { IFlange, ISceneObject } from "../interfaces.js";
import { OperandArguments } from "../operand-arguments.js";
import { type NumberParam, isNumberParam, resolveParam } from "../param.js";

interface FlangeFunction {
  /**
   * Adds a wall along a straight edge of a sheet metal part, joined to the
   * wall the edge is on by a bend of the rules' radius (`sheetMetal()`).
   * The flange bends towards the face the edge belongs to: the top edge of
   * a wall bends up, the bottom edge down; `.flip()` reverses it. The
   * length is measured from the corner the outside faces would make
   * (`.from()` changes that), and the wall the edge is on is trimmed back
   * so the part gets no longer (`.position()` changes that).
   *
   * Give several edges — a list, or a selection that holds several, such as
   * the whole outline of a wall — for one wall on each, all alike. Where two
   * of them meet at an outside corner their walls are mitred (`.miter()`,
   * `.gap()`) and the corner gets a relief (`.cornerRelief()`, from the
   * rules). A new flange beside an earlier one gets the corner relief too.
   *
   * Chain `.angle(60)` for another bend angle, `.radius()` and `.kFactor()`
   * to override the rules for this bend, and `.width(50)`, `.offset(10)`
   * or `.inset(25, 15)` for a flange narrower than its edge (on each edge):
   * a bend relief is then cut at each end of the bend that stops inside the
   * wall (`.relief()` sets its shape).
   * @param length - The wall's length, greater than 0.
   * @param edges - One or more straight edges on the outline of a wall, e.g. `base.endEdges(0)`, `[e1, e2]` or `base.endEdges()`; a narrow face of the wall is taken as its upper edge.
   */
  (length: NumberParam, edges: ISceneObject | ISceneObject[]): IFlange;
  /**
   * Adds a wall along one or more straight edges of a sheet metal part
   * whose length is set by a target: chain `.upTo(target)`.
   * @param edges - One or more straight edges on the outline of a wall.
   */
  (edges: ISceneObject | ISceneObject[]): IFlange;
}

function build(context: SceneParserContext): FlangeFunction {
  return function flange(...args: unknown[]) {
    if (context.getActiveSketch()) {
      throw new Error("flange() is written outside a sketch: it bends a wall up from an edge of a sheet metal part.");
    }
    const refuse = () => new Error(
      "flange() takes a length and an edge (or a list of edges), e.g. flange(40, base.endEdges(0)), or the edges alone with .upTo(…); "
      + `got ${args.map(arg => OperandArguments.describe(arg)).join(', ') || 'nothing'}.`,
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
    const result = new Flange(RulesLookup.capture(context), length, edges as SceneObject[]);
    context.addSceneObject(result);
    return result;
  } as FlangeFunction;
}

export default registerBuilder(build);
