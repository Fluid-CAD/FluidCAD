// The mass a drawing's title block states: the volume of the part's solids
// times the density of its material, resolved as the material's name is —
// the table a host told, then the built-in list — and worked out in the
// engine, so every host states the same number.

import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { BrowserEngineHost } from "../../browser/index.js";
import { massGrams, type ProjectMaterials } from "../../common/materials.js";
import type { Sheet, SheetText } from "../../io/drawing/index.js";
import { TitleBlockMass } from "../../features/drawing/title-block-mass.js";
import { ViewCache } from "../../features/drawing/view-cache.js";
import { getSceneManager } from "../../scene-manager.js";
import { ScriptProject } from "../helpers/script-project.js";

/** A block `x` by `y` by `z`, in the file's unit, of `material` (none when null). */
function block(x: number, y: number, z: number, material: string | null, unit: string | null = null): string {
  return [
    `import { extrude, line, part, sketch${unit ? ", unit" : ""} } from 'fluidcad/core';`,
    "import { coincident, fix } from 'fluidcad/constraints';",
    unit ? `unit('${unit}');` : "",
    "export const block = part('Block', () => {",
    "  sketch('top', () => {",
    `    const corners = [[0, 0], [${x}, 0], [${x}, ${y}], [0, ${y}]];`,
    "    const sides = corners.map((corner, i) => line(corner, corners[(i + 1) % 4]));",
    "    sides.forEach((side, i) => coincident(side.end(), sides[(i + 1) % 4].start()));",
    "    fix(sides[0].start(), [0, 0]);",
    "  });",
    `  extrude(${z});`,
    `})${material ? `.material('${material}')` : ""};`,
  ].join("\n");
}

const DRAWING = [
  "import { drawing, sheet, view } from 'fluidcad/drawing';",
  "import { block } from './block.part.js';",
  "export const blockDrawing = drawing('Block', () => {",
  "  sheet('A4');",
  "  view(block, 'top').at(AT, 60);",
  "});",
].join("\n");

/** The text of the title block's cell under `label`: the text drawn next after it. */
function cell(sheet: Sheet, label: string): string | null {
  const texts = (sheet.entities ?? []).filter((entity): entity is SheetText => entity.kind === "text");
  const at = texts.findIndex((text) => text.text === label);
  expect(at).toBeGreaterThanOrEqual(0);
  const labels = new Set(["TITLE", "MATERIAL", "MASS", "SCALE", "DATE", "SHEET"]);
  const next = texts[at + 1];
  return next && !labels.has(next.text) ? next.text : null;
}

/** A host over one block part and a drawing of it; `render` answers the first sheet. */
class Session {
  readonly project = new ScriptProject();
  private readonly host = new BrowserEngineHost();
  private ready = false;

  constructor(part: string, private readonly materials: ProjectMaterials | null = null) {
    this.project.write("block.part.js", part);
    this.move(60);
  }

  /** Rewrite the drawing with its view somewhere else: the next render is an edit of the drawing alone. */
  move(x: number): void {
    this.project.write("block.drawing.js", DRAWING.replace("AT", String(x)));
  }

  async render(): Promise<Sheet> {
    if (!this.ready) {
      await this.host.init();
      this.ready = true;
    }
    this.host.setProject(this.project.sources(), this.project.path("block.drawing.js"), { materials: this.materials });
    this.host.setModuleEvaluator(this.project.evaluator("block.drawing.js"));
    const outcome = await this.host.render();
    expect(outcome.compileError).toBeNull();
    expect(outcome.objectErrors).toEqual([]);
    return outcome.drawing!.drawing.sheets[0];
  }
}

beforeAll(async () => {
  await new BrowserEngineHost().init();
});

beforeEach(() => {
  ViewCache.shared.clear();
});

describe("the mass a title block states", () => {
  it("is the part's volume times its built-in material's density", async () => {
    // 20 × 10 × 5 mm is one cubic centimetre: the density is the mass.
    const sheet = await new Session(block(20, 10, 5, "fluidcad-steel-1020")).render();
    expect(cell(sheet, "MATERIAL")).toBe("Steel (AISI 1020)");
    expect(cell(sheet, "MASS")).toBe("7.87 g");
  });

  it("measures an inch part in cubic inches", async () => {
    const sheet = await new Session(block(2, 1, 0.25, "fluidcad-steel-1020", "in")).render();
    // Half a cubic inch of steel: 0.5 × 16.387064 cm³ × 7.87 g/cm³.
    expect(massGrams(0.5, "in", 7.87)).toBeCloseTo(64.4831, 3);
    expect(cell(sheet, "MASS")).toBe("64.5 g");
  });

  it("takes the density a host told over the built-in one, and a material only the host knows", async () => {
    const lighter = await new Session(block(20, 10, 5, "fluidcad-steel-1020"), {
      "fluidcad-steel-1020": { name: "Shop steel", density: 7500, densityUnit: "kg/m³" },
    }).render();
    expect(cell(lighter, "MATERIAL")).toBe("Shop steel");
    expect(cell(lighter, "MASS")).toBe("7.5 g");

    const oak = await new Session(block(200, 100, 50, "oak"), { oak: { name: "Oak", density: 0.7 } }).render();
    expect(cell(oak, "MATERIAL")).toBe("Oak");
    expect(cell(oak, "MASS")).toBe("700 g");

    // Told straight to the engine, as the desktop's server tells it.
    const manager = getSceneManager()!;
    const session = new Session(block(20, 10, 5, "fluidcad-steel-1020"));
    await session.render();
    manager.setProviderMaterials([{ id: "fluidcad-steel-1020", name: "Told steel", density: 2, densityUnit: "g/cm³", source: "project" }]);
    const told = manager.getDrawingData((manager as unknown as { currentScene: never }).currentScene)!.drawing.sheets[0];
    expect(cell(told, "MATERIAL")).toBe("Told steel");
    expect(cell(told, "MASS")).toBe("2 g");
    manager.setProviderMaterials([]);
  });

  it("leaves the cell empty for a part with no material, and for one no table knows", async () => {
    const bare = await new Session(block(20, 10, 5, null)).render();
    expect(cell(bare, "MATERIAL")).toBeNull();
    expect(cell(bare, "MASS")).toBeNull();

    const unknown = await new Session(block(20, 10, 5, "unobtainium")).render();
    expect(cell(unknown, "MATERIAL")).toBe("unobtainium");
    expect(cell(unknown, "MASS")).toBeNull();
  });

  it("measures a part once, however often its drawing renders", async () => {
    const session = new Session(block(20, 10, 5, "fluidcad-aluminum-6061"));
    expect(cell(await session.render(), "MASS")).toBe("2.7 g");
    const measured = TitleBlockMass.measured;
    session.move(80);
    expect(cell(await session.render(), "MASS")).toBe("2.7 g");
    session.move(100);
    expect(cell(await session.render(), "MASS")).toBe("2.7 g");
    expect(TitleBlockMass.measured).toBe(measured);
  });

  it("writes three figures in the unit that keeps them readable", () => {
    expect(TitleBlockMass.text(0)).toBe("0 g");
    expect(TitleBlockMass.text(0.8649)).toBe("0.865 g");
    expect(TitleBlockMass.text(7.87)).toBe("7.87 g");
    expect(TitleBlockMass.text(64.4831)).toBe("64.5 g");
    expect(TitleBlockMass.text(412.4)).toBe("412 g");
    expect(TitleBlockMass.text(999.96)).toBe("1000 g");
    expect(TitleBlockMass.text(1240)).toBe("1.24 kg");
    expect(TitleBlockMass.text(2000)).toBe("2 kg");
    expect(TitleBlockMass.text(12_500_000)).toBe("12.5 t");
    expect(TitleBlockMass.text(0.0000042)).toBe("0.000004 g");
    expect(TitleBlockMass.text(Number.NaN)).toBeUndefined();
    expect(TitleBlockMass.text(-1)).toBeUndefined();
  });
});
