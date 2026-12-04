import { SceneObject } from "../common/scene-object.js";
import { CompositeCurve } from "../features/composite-curve.js";
import { registerBuilder, SceneParserContext } from "../index.js";
import { ICompositeCurve, ISceneObject } from "./interfaces.js";
import { OperandArguments } from "./operand-arguments.js";

interface CurveFunction {
  /**
   * Joins several curves and edges into one curve object — a composite
   * curve — so a run made of different pieces can be used wherever one
   * curve is expected (a sweep path, a loft guide, the source of an offset
   * or a projected curve) and reused under one name.
   *
   * It makes no new geometry: the result is a copy of the pieces, joined
   * end to end. It does not smooth anything — pieces that meet at a corner
   * still meet at a corner; `bridge()` makes smooth joins. It does not merge
   * the pieces into one spline. It does not use up solids: a sketch or a
   * curve given as a part is hidden and stays readable, an edge of a body
   * leaves the body as it is.
   *
   * Pieces that connect form one curve; pieces that do not touch form one
   * curve per connected run, and the tool that reads the object says whether
   * several are acceptable. Ends that nearly meet are joined. An edge given
   * twice counts once. Pieces that branch — three ends at one point, or an
   * end on the middle of another piece — are refused, naming the point.
   *
   * The order of the parts sets the walk: the curve starts at the free end
   * of the first part, so `curve(b, a)` starts with `b`. Where the first
   * part has no free end of its own — it is alone, in the middle of the
   * run, or the run closes into a loop — its own direction decides.
   * `edges()` lists the edges in that order, `start()` and `end()` read
   * the ends of the run.
   * @param parts - Curves: sketches, sketch statements, curve objects, selections of edges, or lists of those. At least one.
   */
  (...parts: (ISceneObject | ISceneObject[])[]): ICompositeCurve;
}

/**
 * The parts of `curve(...parts)`, in the order written: each argument one
 * scene object or a list of them, the lists flattened. No part at all, or
 * something that is not a scene object, is refused — the latter naming its
 * place among the parts. That a part holds curves is read when the curve
 * builds (`CurveOperand`).
 */
export function curveParts(args: readonly unknown[]): SceneObject[] {
  const parts = args.flatMap(arg => Array.isArray(arg) ? arg as unknown[] : [arg]);
  if (parts.length === 0) {
    throw new Error(`curve: give at least one curve or edge.`);
  }
  parts.forEach((part, i) => {
    if (!(part instanceof SceneObject)) {
      throw new Error(`curve: piece ${i + 1} must be a curve — a sketch, a curve or a selection of edges; got ${OperandArguments.describe(part)}.`);
    }
  });
  return parts as SceneObject[];
}

function build(context: SceneParserContext): CurveFunction {
  return function curve(...args: unknown[]) {
    if (context.getActiveSketch()) {
      throw new Error(`curve: is written outside a sketch; inside one, edges that meet already form one curve.`);
    }
    const parts = curveParts(args);
    return OperandArguments.addTool(context, parts, () => new CompositeCurve(parts));
  } as CurveFunction;
}

export default registerBuilder(build);
