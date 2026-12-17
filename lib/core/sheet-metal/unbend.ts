import { registerBuilder, SceneParserContext } from "../../index.js";
import { SceneObject } from "../../common/scene-object.js";
import { Unbend } from "../../features/sheet-metal/unbend.js";
import { RulesLookup } from "../../features/sheet-metal/rules-lookup.js";
import { IUnbend, ISceneObject } from "../interfaces.js";
import { OperandArguments } from "../operand-arguments.js";

interface UnbendFunction {
  /**
   * Lays every bend of the sheet metal part flat: each bend becomes a flat
   * strip as wide as its allowance, and the walls beyond lie flat beside
   * it, as in the flat pattern. Cut what is easy to cut flat — a slot
   * across a bend line — then fold the bends back with `rebend()`. Only
   * cuts carry across a bend reliably: material added on a strip folds
   * back only when it is one sheet thick, in the sheet's plane.
   *
   * By default the side holding the part's first wall stays where it is;
   * chain `.fixed(face)` to keep another wall in place. An unbend no
   * `rebend()` folds back builds with a warning.
   */
  (): IUnbend;
  /**
   * Lays the given bends flat.
   * @param bends - A bend's curved face, a selection of bend faces (`f.bendFaces()`), or the feature whose bends to lay flat (`f`); or a list of them.
   */
  (bends: ISceneObject | ISceneObject[]): IUnbend;
}

function build(context: SceneParserContext): UnbendFunction {
  return function unbend(...args: unknown[]) {
    if (context.getActiveSketch()) {
      throw new Error("unbend() is written outside a sketch: it lays bends of a sheet metal part flat.");
    }
    const given = args[0];
    const targets = args.length === 0 ? [] : Array.isArray(given) ? given : [given];
    if (args.length > 1 || (args.length === 1 && targets.length === 0) || !targets.every(target => target instanceof SceneObject)) {
      throw new Error(
        "unbend() takes the bends to lay flat — a bend face, a feature, or a list of them — or nothing for every bend, "
        + `e.g. unbend(), unbend(f) or unbend(f.bendFaces()); got ${args.map(arg => OperandArguments.describe(arg)).join(', ')}.`,
      );
    }
    for (const target of targets as SceneObject[]) {
      context.addSceneObject(target);
    }
    const result = new Unbend(RulesLookup.capture(context), targets as SceneObject[]);
    context.addSceneObject(result);
    return result;
  } as UnbendFunction;
}

export default registerBuilder(build);
