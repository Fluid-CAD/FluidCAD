import { registerBuilder, SceneParserContext } from "../../index.js";
import { Rebend } from "../../features/sheet-metal/rebend.js";
import { RulesLookup } from "../../features/sheet-metal/rules-lookup.js";
import { Unbend } from "../../features/sheet-metal/unbend.js";
import { IRebend, ISceneObject } from "../interfaces.js";
import { OperandArguments } from "../operand-arguments.js";

interface RebendFunction {
  /**
   * Folds back the bends of the nearest `unbend()` before it that no other
   * rebend folds back: each as the unbend recorded it — the same axis,
   * radius, angle, direction and K-factor — with what was cut through its
   * strip while it lay flat.
   */
  (): IRebend;
  /**
   * Folds back the bends of `unbend`.
   * @param unbend - The unbend to fold back, e.g. `u` from `const u = unbend()`.
   */
  (unbend: ISceneObject): IRebend;
}

function build(context: SceneParserContext): RebendFunction {
  return function rebend(...args: unknown[]) {
    if (context.getActiveSketch()) {
      throw new Error("rebend() is written outside a sketch: it folds back the bends of an unbend().");
    }
    if (args.length > 1 || (args.length === 1 && !(args[0] instanceof Unbend))) {
      throw new Error(
        "rebend() takes the unbend to fold back, or nothing for the nearest one before it, e.g. rebend(u) or rebend(); "
        + `got ${args.map(arg => OperandArguments.describe(arg)).join(', ')}.`,
      );
    }
    const unbend = args.length === 1
      ? args[0] as Unbend
      : context.getLastStatement(object => object instanceof Unbend && !object.isClosed()) as Unbend | null;
    const again = unbend !== null && unbend.isClosed();
    const result = new Rebend(RulesLookup.capture(context), unbend, again);
    if (unbend && !again) {
      unbend.closeWith(result);
    }
    context.addSceneObject(result);
    return result;
  } as RebendFunction;
}

export default registerBuilder(build);
