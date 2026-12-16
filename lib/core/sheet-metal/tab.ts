import { registerBuilder, SceneParserContext } from "../../index.js";
import { SceneObject } from "../../common/scene-object.js";
import { RulesLookup } from "../../features/sheet-metal/rules-lookup.js";
import { Tab } from "../../features/sheet-metal/tab.js";
import { ISceneObject, ITab } from "../interfaces.js";
import { OperandArguments } from "../operand-arguments.js";

interface TabFunction {
  /**
   * Makes a flat wall of sheet metal from the last sketch: its closed
   * profile filled, as thick as the part's rules say.
   */
  (): ITab;
  /**
   * Makes a flat wall of sheet metal from a closed sketch profile, as thick
   * as the part's rules say (`sheetMetal()`); it takes no thickness of its
   * own. The first tab of a part is its base. The thickness goes along the
   * sketch plane's normal: chain `.flip()` for the other side,
   * `.symmetric()` for half to each side.
   *
   * A tab whose sketch was drawn on a wall of a sheet metal part
   * (`sketch(wall.endFaces(), …)`) is added inside that wall's thickness
   * and merges with it: the wall grows an ear. It may bridge two walls
   * lying in the same plane.
   *
   * The tab is fused with the bodies it touches: chain `.new()` to keep it
   * apart, `.scope(…)` to limit what it fuses with, `.region(…)` to fill
   * only some regions of the sketch, `.rules(sm)` to follow other rules
   * than the nearest `sheetMetal()` before it.
   * @param profile - A sketch with a closed profile; holes are allowed.
   */
  (profile: ISceneObject): ITab;
}

function build(context: SceneParserContext): TabFunction {
  return function tab(...args: unknown[]) {
    if (context.getActiveSketch()) {
      throw new Error("tab() is written outside a sketch: it fills a sketch's profile with sheet metal.");
    }
    if (args.length > 1 || (args.length === 1 && !(args[0] instanceof SceneObject && args[0].isExtrudable()))) {
      throw new Error(
        `tab() takes a sketch, e.g. tab(s); got ${args.map(arg => OperandArguments.describe(arg)).join(', ')}.`,
      );
    }
    const profile = (args[0] as SceneObject | undefined) ?? context.getLastExtrudable() ?? undefined;
    const result = new Tab(RulesLookup.capture(context), profile as SceneObject | undefined);
    context.addSceneObject(result);
    return result;
  } as TabFunction;
}

export default registerBuilder(build);
