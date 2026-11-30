import { SceneObject } from "../common/scene-object.js";
import { Fill } from "../features/fill.js";
import { registerBuilder, SceneParserContext } from "../index.js";
import { IFill, ISceneObject } from "./interfaces.js";
import { OperandArguments } from "./operand-arguments.js";

interface FillFunction {
  /**
   * Makes a surface of one face inside a closed boundary of edges and
   * curves: a cap on an opening of a surface or of a solid's shell, a
   * patch between curves that no extrude, revolve, sweep or loft
   * describes (three sides, five, a wavy outline), or a flat face inside
   * a closed sketch.
   *
   * The boundary is one closed loop: its pieces, in any order, must join
   * end to end and close. Ends that nearly meet are joined; an edge given
   * twice counts once. An open boundary is refused, naming its open ends;
   * so are several loops, pieces that branch, and a curve lying on another
   * piece of the boundary.
   *
   * By default the fill meets the faces beside its boundary in position
   * only. Chain `.continuity('g1')` for a tangent join or
   * `.continuity('g2')` for a curvature-continuous one, `.adjacent(…)` to
   * say which faces to be continuous with, and `.guides(…)` for points
   * and curves the surface must pass through. A flat loop with none of
   * these is filled with its plane exactly.
   *
   * The fill is a surface of its own: it is not joined to the surfaces
   * round it. It does not use up what it reads: a sketch or a curve of
   * the boundary is hidden and stays readable, an edge of a body leaves
   * the body as it is.
   * @param boundary - Curves forming one closed loop: selections of edges of solids or surfaces, curve objects, sketches, or lists of those. At least one.
   */
  (...boundary: (ISceneObject | ISceneObject[])[]): IFill;
}

/**
 * The boundary of `fill(...boundary)`, in the order written: each argument
 * one scene object or a list of them, the lists flattened. No piece at
 * all, or something that is not a scene object, is refused — the latter
 * naming its place. That the pieces hold curves and close into one loop is
 * read when the fill builds (`CurveOperand.loopEdges`).
 */
export function fillBoundary(args: readonly unknown[]): SceneObject[] {
  const pieces = args.flatMap(arg => Array.isArray(arg) ? arg as unknown[] : [arg]);
  if (pieces.length === 0) {
    throw new Error(`${Fill.TOOL}: give the boundary to fill: the edges of one closed loop.`);
  }
  pieces.forEach((piece, i) => {
    if (!(piece instanceof SceneObject)) {
      throw new Error(`${Fill.TOOL}: piece ${i + 1} of the boundary must be a curve — a sketch, a curve or a selection of edges; got ${OperandArguments.describe(piece)}.`);
    }
  });
  return pieces as SceneObject[];
}

function build(context: SceneParserContext): FillFunction {
  return function fill(...args: unknown[]) {
    if (context.getActiveSketch()) {
      throw new Error(`${Fill.TOOL}: is written outside a sketch; it fills a closed loop of edges with a surface.`);
    }
    const boundary = fillBoundary(args);
    return OperandArguments.addTool(context, boundary, () => new Fill(boundary));
  } as FillFunction;
}

export default registerBuilder(build);
