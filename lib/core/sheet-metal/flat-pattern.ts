import { registerBuilder, SceneParserContext } from "../../index.js";
import { SceneObject } from "../../common/scene-object.js";
import { FlatPatternSettings } from "../../features/sheet-metal/flat-pattern.js";
import { IFlatPattern, ISceneObject } from "../interfaces.js";
import { OperandArguments } from "../operand-arguments.js";

interface FlatPatternFunction {
  /**
   * States that the part's flat pattern keeps its defaults: the part's
   * first wall stays fixed, the face its sketch is drawn on lying on the
   * bench. It records nothing; the flat pattern needs no statement at all.
   */
  (): IFlatPattern;
  /**
   * Chooses the wall that stays fixed when the part is unfolded: the wall
   * `face` is on. That face lies on the bench and the flat is seen from
   * above it, so a bend whose flange rises toward the viewer is Up. The
   * statement builds nothing: the flat pane, the bend table and the DXF and
   * SVG exports read it.
   *
   * The flat pattern itself is computed from the folded part whenever it
   * is shown or exported, so it is never out of date.
   * @param face - One flat face of a wall, e.g. `base.startFaces()`.
   */
  (face: ISceneObject): IFlatPattern;
}

function build(context: SceneParserContext): FlatPatternFunction {
  return function flatPattern(...args: unknown[]) {
    if (context.getActiveSketch()) {
      throw new Error("flatPattern() is written outside a sketch: it chooses how a sheet metal part is unfolded.");
    }
    if (args.length > 1 || (args.length === 1 && !(args[0] instanceof SceneObject))) {
      throw new Error(
        `flatPattern() takes the face that lies on the bench, e.g. flatPattern(base.startFaces()); got ${args.map(arg => OperandArguments.describe(arg)).join(', ')}.`,
      );
    }
    const face = (args[0] as SceneObject | undefined) ?? null;
    if (face) {
      context.addSceneObject(face);
    }
    const result = new FlatPatternSettings(face);
    context.addSceneObject(result);
    return result;
  } as FlatPatternFunction;
}

export default registerBuilder(build);
