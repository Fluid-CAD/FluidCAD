import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { setupOC, render } from "../../setup.js";
import * as core from "../../../core/index.js";
import * as constraints from "../../../core/constraints/index.js";
import * as sheetMetal from "../../../core/sheet-metal/index.js";
import { FlatPatternViews } from "../../../features/sheet-metal/flat-pattern-view.js";

// The worked example of the website's sheet-metal/workflow page ("From tab to
// DXF"): an open enclosure, tab, flange on the whole outline, a hem, a cut-out
// through the front wall only. The page quotes its flat pattern's size.

const EXAMPLE = new URL("../../../../website/docs/sheet-metal/_examples/workflow-enclosure.js", import.meta.url);

describe("the sheet metal workflow example", () => {
  setupOC();

  it("builds the enclosure the page describes, and its flat is the blank the page quotes", () => {
    const source = readFileSync(EXAMPLE, "utf8");
    const globals = { ...core, ...constraints, ...sheetMetal };
    new Function(...Object.keys(globals), source.replace(/^import .* from .*;$/gm, ""))(...Object.values(globals));
    const scene = render();
    expect(scene.getRenderedObjects().filter(object => object.hasError).map(object => object.errorMessage)).toEqual([]);
    const [view] = FlatPatternViews.of(scene, "mm");
    expect(view.error).toBeNull();
    // The plate, four walls around it, the hem's flat beyond the back wall: five bends, four of 90° and the hem's 180°.
    expect(view.bends.map(bend => bend.angle)).toEqual([90, 90, 90, 90, 180]);
    expect(view.size!.width).toBeCloseTo(194.83, 2);
    expect(view.size!.height).toBeCloseTo(160.01, 2);
    // The opening, 30 × 12, is cut through the front wall only: one hole in the flat, not two.
    expect(view.loops).toHaveLength(2);
  });
});
