import { BuildError } from "../../common/build-error.js";
import { SceneObject } from "../../common/scene-object.js";
import type { SceneParserContext } from "../../index.js";
import { ResolvedRules, SheetMetalRules } from "./rules.js";

/**
 * The rules one sheet metal tool follows: the `sheetMetal()` handed to its
 * `.rules()`, else the nearest one before it in the same part. The nearest
 * one is found when the statement is written, where "before it" is known;
 * a tool keeps the lookup and lists {@link dependencies} among its own, so
 * a change to the rules rebuilds the tool.
 */
export class RulesLookup {
  private explicit: SheetMetalRules | null = null;

  private constructor(private readonly nearest: SheetMetalRules | null) {}

  /** The lookup of the statement being written: the last `sheetMetal()` of its part so far. */
  static capture(context: SceneParserContext): RulesLookup {
    const nearest = context.getLastStatement(object => object instanceof SheetMetalRules);
    return new RulesLookup(nearest as SheetMetalRules | null);
  }

  /** Follow `rules` in place of the nearest statement: the tool's `.rules(sm)`. */
  use(rules: SheetMetalRules): void {
    if (!(rules instanceof SheetMetalRules)) {
      throw new Error(".rules() takes what sheetMetal() returns, e.g. const sm = sheetMetal(2); … .rules(sm).");
    }
    this.explicit = rules;
  }

  /** The statement the tool follows; null when the part states no rules before it. */
  get rules(): SheetMetalRules | null {
    return this.explicit ?? this.nearest;
  }

  /**
   * The rules a tool that cannot work without them builds with. `tool` is
   * the callee as written (`tab`).
   */
  require(tool: string): ResolvedRules {
    const rules = this.rules;
    if (!rules) {
      throw new BuildError(
        `${tool}() needs sheet metal rules.`,
        "Add `sheetMetal(2)` (the sheet thickness) before it.",
      );
    }
    const resolved = rules.getResolved();
    if (!resolved) {
      throw new BuildError(
        `${tool}() follows sheet metal rules that did not build.`,
        "Fix the error on the `sheetMetal()` statement first.",
      );
    }
    return resolved;
  }

  dependencies(): SceneObject[] {
    const rules = this.rules;
    return rules ? [rules] : [];
  }

  /** The lookup of a copy of the tool: the same statements, or the copies `remap` holds of them. */
  remapped(remap: Map<SceneObject, SceneObject>): RulesLookup {
    const copy = new RulesLookup(RulesLookup.remap(this.nearest, remap));
    copy.explicit = RulesLookup.remap(this.explicit, remap);
    return copy;
  }

  /** Whether both lookups lead to rules that compare equal. */
  matches(other: RulesLookup): boolean {
    const mine = this.rules;
    const theirs = other.rules;
    if (!mine || !theirs) {
      return mine === theirs;
    }
    return mine.compareTo(theirs);
  }

  private static remap(rules: SheetMetalRules | null, remap: Map<SceneObject, SceneObject>): SheetMetalRules | null {
    return rules ? (remap.get(rules) as SheetMetalRules | undefined) ?? rules : null;
  }
}
