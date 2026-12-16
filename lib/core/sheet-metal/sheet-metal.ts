import { registerBuilder, SceneParserContext } from "../../index.js";
import { getCurrentScene } from "../../scene-manager.js";
import { AssemblyScene } from "../../rendering/assembly-scene.js";
import { SheetMetalRules } from "../../features/sheet-metal/rules.js";
import { ISheetMetalRules } from "../interfaces.js";
import { OperandArguments } from "../operand-arguments.js";
import { type NumberParam, isNumberParam, resolveParam } from "../param.js";

interface SheetMetalFunction {
  /**
   * States the sheet metal rules of a part: the thickness of the sheet and,
   * through chained methods, the inside bend radius (`.radius()`), the
   * K-factor (`.kFactor()`), the bend relief (`.relief()`, `.reliefSize()`),
   * the corner relief (`.cornerRelief()`) and the minimal gap (`.gap()`).
   * It builds nothing: every sheet metal tool after it in the same part,
   * and the flat pattern, follow these rules. A part may state rules more
   * than once; a tool uses the nearest statement before it.
   * @param thickness - The thickness of the sheet, greater than 0.
   */
  (thickness: NumberParam): ISheetMetalRules;
}

function build(context: SceneParserContext): SheetMetalFunction {
  return function sheetMetal(...args: unknown[]) {
    const scene = getCurrentScene();
    if (scene instanceof AssemblyScene && !scene.getActivePart()) {
      throw new Error("sheetMetal() belongs in a part.");
    }
    if (context.getActiveSketch()) {
      throw new Error("sheetMetal() is written outside a sketch: it states the rules of the whole part.");
    }
    if (args.length !== 1 || !isNumberParam(args[0])) {
      throw new Error(
        `sheetMetal() takes the thickness of the sheet, e.g. sheetMetal(2); got ${args.length === 0 ? 'no argument' : args.map(arg => OperandArguments.describe(arg)).join(', ')}.`,
      );
    }
    const rules = new SheetMetalRules(resolveParam(args[0]));
    context.addSceneObject(rules);
    return rules;
  } as SheetMetalFunction;
}

// Registered for the top level of an assembly file so the statement can say where it belongs.
export default registerBuilder(build, { allowAssemblyTopLevel: true });
