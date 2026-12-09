import { registerBuilder, SceneParserContext } from "../../index.js";
import { SceneObject } from "../../common/scene-object.js";
import { ContourFlange } from "../../features/sheet-metal/contour-flange.js";
import { RulesLookup } from "../../features/sheet-metal/rules-lookup.js";
import { IContourFlange, ISceneObject } from "../interfaces.js";
import { OperandArguments } from "../operand-arguments.js";

interface ContourFlangeFunction {
  /**
   * Starts a sheet metal part from an open sketch profile: every straight
   * segment becomes a wall, every sharp corner a bend of the rules' radius
   * (`sheetMetal()`), every arc a bend of its own radius. The section is
   * swept along the sketch plane's normal by `.distance(d)` — or
   * `.distance(d1, d2)` both ways, `.symmetric()` half each way — and the
   * sheet, as thick as the rules say, goes to the left of the profile
   * seen from its start: `.side('right')` or `.side('center')` for the
   * other side or the middle. The drawn segments are that face of the
   * sheet, so each wall lies on its segment.
   * @param profile - A sketch holding one open chain of lines and arcs; arcs meet their neighbours tangent.
   */
  (profile: ISceneObject): IContourFlange;
  /**
   * Runs an open profile along one or more straight edges of a wall of a
   * sheet metal part. Sketch the profile on a plane square to one of the
   * edges, starting on it: it is the face that edge is on, the sheet
   * continues the wall's thickness, and every edge gets the same section.
   * Where it leaves the edge at an angle a bend of the rules' radius joins
   * it to the wall, starting on the edge; the wall is not trimmed. `.width()`, `.offset()` and `.inset()` place
   * it on part of each edge; where two edges meet at an outside corner the
   * walls are mitred (`.miter()`, `.gap()`) with a corner relief
   * (`.cornerRelief()`), as a flange's.
   * @param profile - A sketch holding one open chain of lines and arcs, on a plane square to one of the edges, starting on it.
   * @param edges - One or more straight edges on the outline of a wall, e.g. `base.endEdges(1)` or `[e1, e2]`.
   */
  (profile: ISceneObject, edges: ISceneObject | ISceneObject[]): IContourFlange;
}

function build(context: SceneParserContext): ContourFlangeFunction {
  return function contourFlange(...args: unknown[]) {
    if (context.getActiveSketch()) {
      throw new Error("contourFlange() is written outside a sketch: it folds an open sketch profile into sheet metal.");
    }
    const refuse = () => new Error(
      "contourFlange() takes a sketch, and optionally the edges it runs along, e.g. contourFlange(s) or contourFlange(s, base.endEdges(1)); "
      + `got ${args.map(arg => OperandArguments.describe(arg)).join(', ') || 'nothing'}.`,
    );
    if (args.length < 1 || args.length > 2) {
      throw refuse();
    }
    const [profile, given] = args;
    if (!(profile instanceof SceneObject) || !profile.isExtrudable()) {
      throw refuse();
    }
    const edges = given === undefined ? [] : Array.isArray(given) ? given : [given];
    if ((given !== undefined && edges.length === 0) || !edges.every(edge => edge instanceof SceneObject)) {
      throw refuse();
    }
    for (const edge of edges as SceneObject[]) {
      context.addSceneObject(edge);
    }
    const result = new ContourFlange(RulesLookup.capture(context), profile, edges as SceneObject[]);
    context.addSceneObject(result);
    return result;
  } as ContourFlangeFunction;
}

export default registerBuilder(build);
