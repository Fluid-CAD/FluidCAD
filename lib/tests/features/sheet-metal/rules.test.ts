import { describe, it, expect } from "vitest";
import { setupOC, render } from "../../setup.js";
import { getSceneManager } from "../../../scene-manager.js";
import { registerBuilder, SceneParserContext } from "../../../index.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import part from "../../../core/part.js";
import sketch from "../../../core/sketch.js";
import param from "../../../core/param.js";
import { SheetMetalRules, type ResolvedRules } from "../../../features/sheet-metal/rules.js";
import { RulesLookup } from "../../../features/sheet-metal/rules-lookup.js";
import { SceneObject } from "../../../common/scene-object.js";
import { withUnit } from "../../../units/registry.js";
import { SceneTypes } from "../../../common/scene-types.js";
import { DefaultNames } from "../../../rendering/default-names.js";
import { nameHintFor } from "../../../selection/types.js";
import { expectOptionsCarried } from "../../helpers/option-contract.js";
import { CheckJs } from "../../helpers/check-js.js";
import { FLUID_FILE, runFluid } from "../../helpers/run-fluid.js";
import { refusal } from "../../helpers/swept-surfaces.js";

const asRules = (value: unknown) => value as SheetMetalRules;
const resolved = (value: unknown) => asRules(value).getResolved();
const errorOf = (value: unknown) => asRules(value).getError();

/** A stand-in for a sheet metal tool: it builds nothing and keeps the rules it resolved. */
class TestWall extends SceneObject {
  built: ResolvedRules | null = null;

  constructor(readonly lookup: RulesLookup) {
    super();
  }

  rules(rules: unknown): this {
    this.lookup.use(rules as SheetMetalRules);
    return this;
  }

  build(): void {
    this.built = this.lookup.require('wall');
  }

  override getDependencies(): SceneObject[] {
    return this.lookup.dependencies();
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    return new TestWall(this.lookup.remapped(remap));
  }

  override compareTo(other: SceneObject): boolean {
    return other instanceof TestWall && super.compareTo(other) && this.lookup.matches(other.lookup);
  }

  getType(): string {
    return 'extrude';
  }

  serialize() {
    return {};
  }
}

const wall = registerBuilder((context: SceneParserContext) => () => {
  const tool = new TestWall(RulesLookup.capture(context));
  context.addSceneObject(tool);
  return tool;
});

describe("sheetMetal()", () => {
  setupOC();

  describe("the resolved rules", () => {
    it("applies every default from the thickness alone", () => {
      const sm = sheetMetal(2);
      const scene = render();

      expect(errorOf(sm)).toBeNull();
      expect(resolved(sm)).toEqual({
        thickness: 2,
        radius: 2,
        kFactor: 0.45,
        relief: 'rectangle',
        reliefDepth: 1,
        reliefWidth: 2,
        cornerRelief: 'square',
        gap: 0.1,
      });
      expect(asRules(sm).getShapes()).toEqual([]);
      expect(scene.getAllSceneObjects()).toContain(sm);
    });

    it("takes each chained value", () => {
      const sm = sheetMetal(1.5)
        .radius(3)
        .kFactor(0.3)
        .relief("obround")
        .reliefSize({ depth: 0.5, width: 1.25 })
        .cornerRelief("round")
        .gap(0.2);
      render();

      expect(resolved(sm)).toEqual({
        thickness: 1.5,
        radius: 3,
        kFactor: 0.3,
        relief: 'obround',
        reliefDepth: 0.5,
        reliefWidth: 1.25,
        cornerRelief: 'round',
        gap: 0.2,
      });
    });

    it("derives the relief depth from a stated radius, and keeps the size left out", () => {
      const byRadius = sheetMetal(2).radius(3);
      const depthOnly = sheetMetal(2).reliefSize({ depth: 0 });
      const widthOnly = sheetMetal(2).reliefSize({ width: 5 });
      render();

      expect(resolved(byRadius)).toMatchObject({ reliefDepth: 1.5, reliefWidth: 2 });
      expect(resolved(depthOnly)).toMatchObject({ reliefDepth: 0, reliefWidth: 2 });
      expect(resolved(widthOnly)).toMatchObject({ reliefDepth: 1, reliefWidth: 5 });
    });

    it("accepts both ends of the K-factor range, a tear relief and a closed corner", () => {
      const inside = sheetMetal(1).kFactor(0).relief("tear").cornerRelief("closed");
      const outside = sheetMetal(1).kFactor(1);
      render();

      expect(resolved(inside)).toMatchObject({ kFactor: 0, relief: 'tear', cornerRelief: 'closed' });
      expect(resolved(outside)).toMatchObject({ kFactor: 1 });
    });

    it("takes the thickness from a parameter", () => {
      let sm: unknown;
      part("bracket", () => {
        const t = param("Thickness", 3);
        sm = sheetMetal(t);
      });
      render();

      expect(resolved(sm)).toMatchObject({ thickness: 3, radius: 3 });
    });

    it("states the default gap, 0.1 mm, in the document's unit", () => {
      const sm = withUnit("in", () => sheetMetal(0.06));
      render();

      expect(resolved(sm)!.gap).toBeCloseTo(0.1 / 25.4, 12);
      expect(resolved(sm)!.radius).toBe(0.06);
    });
  });

  describe("errors", () => {
    const cases: [string, () => unknown, string, string][] = [
      ["a negative thickness", () => sheetMetal(-1),
        "sheetMetal: the thickness must be greater than 0; got -1.", "Give a positive length, e.g. `sheetMetal(2)`."],
      ["a zero thickness", () => sheetMetal(0),
        "sheetMetal: the thickness must be greater than 0; got 0.", "Give a positive length, e.g. `sheetMetal(2)`."],
      ["a zero radius", () => sheetMetal(2).radius(0),
        "sheetMetal: the bend radius must be greater than 0; got 0.", "Give a positive length, e.g. `.radius(2)`."],
      ["a negative gap", () => sheetMetal(2).gap(-0.1),
        "sheetMetal: the minimal gap must be greater than 0; got -0.1.", "Give a positive length, e.g. `.gap(0.1)`."],
      ["a K-factor above 1", () => sheetMetal(2).kFactor(1.2),
        "sheetMetal: the K-factor must be between 0 and 1; got 1.2.",
        "0 puts the layer that keeps its length on the inside face of a bend, 1 on the outside face; most sheet is near 0.45."],
      ["a K-factor below 0", () => sheetMetal(2).kFactor(-0.1),
        "sheetMetal: the K-factor must be between 0 and 1; got -0.1.",
        "0 puts the layer that keeps its length on the inside face of a bend, 1 on the outside face; most sheet is near 0.45."],
      ["a negative relief depth", () => sheetMetal(2).reliefSize({ depth: -1 }),
        "sheetMetal: the relief depth must be 0 or more; got -1.",
        "It is how far the relief runs past the bend, e.g. `.reliefSize({ depth: 0.5 })`."],
      ["a zero relief width", () => sheetMetal(2).reliefSize({ width: 0 }),
        "sheetMetal: the relief width must be greater than 0; got 0.", "Give a positive length, e.g. `.reliefSize({ width: 1.5 })`."],
      ["an unknown bend relief", () => sheetMetal(2).relief("oval" as never),
        'sheetMetal: "oval" is not a bend relief.', 'Use one of "rectangle", "obround", "tear".'],
      ["an unknown corner relief", () => sheetMetal(2).cornerRelief("sharp" as never),
        'sheetMetal: "sharp" is not a corner relief.', 'Use one of "square", "round", "closed".'],
    ];

    for (const [name, make, message, hint] of cases) {
      it(`names ${name}`, () => {
        const sm = make();
        render();

        expect(errorOf(sm)).toBe(refusal(message, hint));
        expect(resolved(sm)).toBeNull();
      });
    }

    it("refuses a call without the thickness", () => {
      const call = sheetMetal as unknown as (...args: unknown[]) => unknown;
      expect(() => call()).toThrow("sheetMetal() takes the thickness of the sheet, e.g. sheetMetal(2); got no argument.");
      expect(() => call("2")).toThrow("sheetMetal() takes the thickness of the sheet, e.g. sheetMetal(2); got '2'.");
      expect(() => call(2, 3)).toThrow(/takes the thickness of the sheet/);
    });

    it("refuses a relief size that is not an object", () => {
      const sm = sheetMetal(2) as unknown as { reliefSize(size: unknown): unknown };
      expect(() => sm.reliefSize(1)).toThrow(/takes an object with the depth, the width or both/);
    });

    it("refuses a statement inside a sketch", () => {
      expect(() => sketch("xy", () => {
        sheetMetal(2);
      })).toThrow("sheetMetal() is written outside a sketch: it states the rules of the whole part.");
    });

    it("says it belongs in a part at the top level of an assembly file", () => {
      getSceneManager().startAssemblyScene();
      expect(() => sheetMetal(2)).toThrow("sheetMetal() belongs in a part.");
    });
  });

  describe("the rules a tool follows", () => {
    it("is the nearest statement before it", () => {
      const first = sheetMetal(1);
      const early = wall();
      const second = sheetMetal(3).radius(1);
      const late = wall();
      render();

      expect(early.lookup.rules).toBe(first);
      expect(early.built).toMatchObject({ thickness: 1, radius: 1 });
      expect(late.lookup.rules).toBe(second);
      expect(late.built).toMatchObject({ thickness: 3, radius: 1 });
      expect(late.getDependencies()).toEqual([second]);
    });

    it("is the statement given to .rules(), whatever is nearer", () => {
      const thin = sheetMetal(1);
      sheetMetal(3);
      const tool = wall().rules(thin);
      render();

      expect(tool.lookup.rules).toBe(thin);
      expect(tool.built).toMatchObject({ thickness: 1 });
      expect(tool.getDependencies()).toEqual([thin]);
    });

    it("stays inside its own part", () => {
      let inner!: TestWall;
      let outer!: TestWall;
      let innerRules: unknown;
      const outerRules = sheetMetal(1);
      part("lid", () => {
        innerRules = sheetMetal(2);
        inner = wall();
      });
      part("base", () => {
        outer = wall();
      });
      render();

      expect(outerRules).toBeDefined();
      expect(inner.lookup.rules).toBe(innerRules);
      expect(outer.lookup.rules).toBeNull();
      expect(outer.getError()).toBe(refusal("wall() needs sheet metal rules.", "Add `sheetMetal(2)` (the sheet thickness) before it."));
    });

    it("fails with the line to add when the part states none", () => {
      const tool = wall();
      render();

      expect(tool.lookup.rules).toBeNull();
      expect(tool.getDependencies()).toEqual([]);
      expect(tool.getError()).toBe(refusal("wall() needs sheet metal rules.", "Add `sheetMetal(2)` (the sheet thickness) before it."));
    });

    it("fails on the rules' own error when they did not build", () => {
      sheetMetal(-2);
      const tool = wall();
      render();

      expect(tool.getError()).toBe(refusal(
        "wall() follows sheet metal rules that did not build.",
        "Fix the error on the `sheetMetal()` statement first.",
      ));
    });

    it("refuses .rules() given anything else", () => {
      expect(() => wall().rules(2)).toThrow(/\.rules\(\) takes what sheetMetal\(\) returns/);
    });

    it("compares by the rules it leads to and follows a remap", () => {
      const a = sheetMetal(2);
      const first = wall();
      const b = sheetMetal(2);
      const same = wall();
      const c = sheetMetal(2).kFactor(0.3);
      const other = wall();

      expect(a).not.toBe(b);
      expect(first.compareTo(same)).toBe(true);
      expect(first.compareTo(other)).toBe(false);
      expect(other.lookup.rules).toBe(c);

      const stand = asRules(c).createCopy();
      const copy = other.createCopy(new Map([[asRules(c) as SceneObject, stand]])) as TestWall;
      expect(copy.lookup.rules).toBe(stand);
      expect(copy.getDependencies()).toEqual([stand]);
    });
  });

  describe("the statement as a scene object", () => {
    it("carries every chained option through copy, compare and serialize", () => {
      expectOptionsCarried(() => new SheetMetalRules(2), {
        radius: rules => rules.radius(3),
        kFactor: rules => rules.kFactor(0.3),
        relief: rules => rules.relief("obround"),
        reliefSizeDepth: rules => rules.reliefSize({ depth: 0.5 }),
        reliefSizeWidth: rules => rules.reliefSize({ width: 1.5 }),
        cornerRelief: rules => rules.cornerRelief("round"),
        gap: rules => rules.gap(0.2),
      });
      expect(new SheetMetalRules(2).compareTo(new SheetMetalRules(3))).toBe(false);
      expect(new SheetMetalRules(2).serialize()).toMatchObject({ thickness: 2 });
    });

    it("has an engine type, a Rules row and the sm variable", () => {
      const sm = asRules(sheetMetal(2));
      const scene = render();

      expect(sm.getType()).toBe('sheet-metal-rules');
      expect(SceneTypes.isEngineType(sm.getType())).toBe(true);
      expect(sm.getDisplayType()).toBe('Rules');
      expect(DefaultNames.labelsFor(scene.getAllSceneObjects()).get(sm)).toBe('Rules 1');
      expect(sm.isAlwaysVisible()).toBe(true);
      expect(nameHintFor(sm.getType())).toBe('sm');
    });

    it("takes a name", () => {
      const sm = asRules(sheetMetal(2).name("Steel 2 mm"));
      render();

      expect(sm.getName()).toBe("Steel 2 mm");
      expect(resolved(sm)).toMatchObject({ thickness: 2 });
    });

    it("type-checks in a model file as the editor checks it, and flags a wrong relief", () => {
      const model = [
        `import { part, param } from "fluidcad/core";`,
        `import { sheetMetal } from "fluidcad/sheet-metal";`,
        `export const bracket = part("Bracket", () => {`,
        `  const t = param("Thickness", 2);`,
        `  const sm = sheetMetal(t).radius(2).kFactor(0.4).relief("obround").reliefSize({ depth: 0.5 }).cornerRelief("round").gap(0.2).name("Steel");`,
        `  return { sm };`,
        `});`,
      ].join("\n");
      const checked = CheckJs.check({ "bracket.part.js": model });
      expect(checked.diagnostics()).toEqual([]);
      expect(checked.typeOf("bracket.part.js", "sm")).toBe("ISheetMetalRules");

      const wrong = CheckJs.check({ "wrong.part.js": `import { sheetMetal } from "fluidcad/sheet-metal";\nsheetMetal(2).relief("oval");\nsheetMetal("2");\n` });
      expect(wrong.diagnostics().map(diagnostic => diagnostic.line)).toEqual([2, 3]);
    });

    it("runs from a model file with its statement located", () => {
      const { sm } = runFluid<{ sm: SheetMetalRules }>(`
        const sm = sheetMetal(2).radius(1);
        return { sm };
      `);
      render();

      expect(sm.getSourceLocation()).toMatchObject({ filePath: FLUID_FILE });
      expect(resolved(sm)).toMatchObject({ thickness: 2, radius: 1 });
    });
  });
});
