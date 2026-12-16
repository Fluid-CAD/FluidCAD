import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import { join } from "path";
import { setupOC, render } from "../../setup.js";
import { getSceneManager } from "../../../scene-manager.js";
import { FileExport } from "../../../io/file-export.js";
import { FileImport, setAssetProvider } from "../../../io/file-import.js";
import load from "../../../core/load.js";
import sketch from "../../../core/sketch.js";
import extrude from "../../../core/extrude.js";
import select from "../../../core/select.js";
import { edge, face } from "../../../filters/index.js";
import { line, circle } from "../../../core/2d/index.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import tab from "../../../core/sheet-metal/tab.js";
import flange from "../../../core/sheet-metal/flange.js";
import hem from "../../../core/sheet-metal/hem.js";
import bend from "../../../core/sheet-metal/bend.js";
import jog from "../../../core/sheet-metal/jog.js";
import cutout from "../../../core/sheet-metal/cutout.js";
import unbend from "../../../core/sheet-metal/unbend.js";
import contourFlange from "../../../core/sheet-metal/contour-flange.js";
import type { Scene } from "../../../rendering/scene.js";
import type { Solid } from "../../../common/solid.js";
import { SheetModel, type SheetModelFailure } from "../../../features/sheet-metal/sheet-model.js";
import { FlatPatterns } from "../../../features/sheet-metal/flat-pattern-service.js";
import { FlatPatternViews } from "../../../features/sheet-metal/flat-pattern-view.js";
import { testRect } from "../../helpers/profiles.js";
import { exportable } from "../../io/helpers.js";

type Chain = any;

/** What step 03's sheet model says of a body no sheet metal tool built, as a tool's refusal reads. */
const NOT_SHEET_METAL = "This body was not made with sheet metal tools.\nHint: Start it with tab() or contourFlange().";

function errorsOf(scene: Scene): string[] {
  return scene.getAllSceneObjects().flatMap(o => o.getError() ? [`${o.getType()}: ${o.getError()}`] : []);
}

function solidsOf(scene: Scene): Solid[] {
  return scene.getAllSceneObjects()
    .filter(o => !o.isContainer())
    .flatMap(o => o.getShapes())
    .filter(shape => shape.isSolid()) as Solid[];
}

/**
 * D1: a part is a sheet metal part because it states rules and was built
 * with sheet metal tools, never because of its shape. An extruded plate and
 * a folded part imported from STEP — even one a sheet metal tool built in
 * another file — are ordinary solids in a part that states rules: no sheet
 * model, no flat pattern, and every sheet metal tool that acts on a wall
 * refuses them in step 03's words.
 */
describe("what is not a sheet metal part", () => {
  setupOC();
  let workspace: string;

  beforeAll(() => {
    workspace = fs.mkdtempSync(join(os.tmpdir(), "fluidcad-not-sheet-metal-"));
    fs.mkdirSync(join(workspace, "imports"));
    setAssetProvider(rel => {
      const file = join(workspace, rel);
      return fs.existsSync(file) ? fs.readFileSync(file) : null;
    });
    // A folded L made with the sheet metal tools, exported to STEP: the file keeps the shape, not the record.
    getSceneManager().startScene();
    sheetMetal(2);
    const base = tab(sketch("xy", () => { testRect(60, 40); }) as Chain) as Chain;
    flange(20, base.endEdges(0));
    const folded = solidsOf(render());
    expect(folded).toHaveLength(1);
    const bytes = new TextEncoder().encode(FileExport.exportShapes(exportable(folded), { format: "step" }).data as string);
    expect(FileImport.importFile(workspace, "folded-l.step", bytes).contents).toEqual({ solids: 1, surfaces: 0, curves: 0 });
    getSceneManager().startScene();
  });

  afterAll(() => {
    setAssetProvider(null);
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  /** The two bodies, each in a part that states rules: a 60 × 40 plate 2 thick, its top face at z = 2. */
  const bodies: [string, () => void][] = [
    ["an extruded plate", () => { sketch("xy", () => { testRect(60, 40); }); extrude(2); }],
    ["a folded part imported from STEP", () => { load("folded-l.step"); }],
  ];
  /** The top face's outline edges, and a line across that face. */
  const topEdges = () => select(edge().line().onPlane("xy", 2));
  const lineOnTop = () => {
    let drawn: Chain;
    sketch(select(face().onPlane("xy", 2)) as Chain, () => { drawn = line([30, -10], [30, 60]); });
    return drawn;
  };

  describe.each(bodies)("%s", (_name, build) => {
    it("is an ordinary solid: no sheet model, and no flat pattern is offered", () => {
      sheetMetal(2);
      build();
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const [solid] = solidsOf(scene);
      const model = SheetModel.of(solid, scene);
      expect(SheetModel.isFailure(model)).toBe(true);
      expect((model as SheetModelFailure).reason).toBe("not-sheet-metal");
      expect(FlatPatterns.of(scene)).toEqual([]);
      expect(FlatPatternViews.of(scene, "mm")).toEqual([]);
    });

    it.each([
      ["flange", () => flange(20, topEdges())],
      ["hem", () => hem(6, topEdges())],
      ["contour flange along its edges", () => contourFlange(sketch("xz", () => { line([0, 2], [0, 20]); }) as Chain, topEdges())],
      ["tab on its face", () => tab(sketch(select(face().onPlane("xy", 2)) as Chain, () => { testRect(10, 10, { at: [10, 10] }); }) as Chain)],
      ["bend", () => bend(lineOnTop())],
      ["jog", () => jog(lineOnTop(), 6)],
    ] as const)("is refused by %s in the sheet model's words", (_tool, use) => {
      sheetMetal(2);
      build();
      const tool = use() as Chain;
      const scene = render();
      expect((tool as { getError(): string | null }).getError()).toBe(NOT_SHEET_METAL);
      expect(errorsOf(scene)).toHaveLength(1);
    });

    it("is no part for cutout() or unbend(): each says there is no sheet metal part there", () => {
      sheetMetal(2);
      build();
      const cut = cutout(sketch("xy", () => { circle([20, 20], 8); }) as Chain) as Chain;
      const flat = unbend() as Chain;
      render();
      expect(cut.getError()).toBe("The profile does not meet a sheet metal part.\nHint: Draw it over a wall of the part: the profile is projected along its sketch's normal.");
      expect(flat.getError()).toBe("There is no sheet metal part to unbend.\nHint: Build one first, starting with tab() or contourFlange().");
    });
  });
});
