// The fonts FluidCAD ships reach the font registry in Node: a drawing's
// text is measured in Liberation Sans, and a machine with no such font
// installed would otherwise set it in another, with other widths than the
// browser build, which bundles the same files.

import { describe, it, expect, beforeAll } from "vitest";
import { existsSync, readFileSync, readdirSync } from "fs";
import { basename, join } from "path";
import { FontRegistry } from "../../io/font-registry.js";
import { SheetTexts } from "../../io/drawing/index.js";
import { nodePlatform, ShippedFonts } from "../../platform/node.js";

const ROOT = join(import.meta.dirname, "../../..");
const FOLDER = join(ROOT, "web/fonts/liberation");

describe("the fonts FluidCAD ships, in Node", () => {
  beforeAll(async () => {
    await FontRegistry.init();
  });

  it("are the files the browser build bundles, with their licence beside them", () => {
    const bundled = readdirSync(FOLDER).filter((name) => name.endsWith(".ttf")).sort();
    expect(bundled).toHaveLength(12);
    expect(ShippedFonts.directory()).toBe(FOLDER);
    expect(ShippedFonts.list().map((file) => basename(file))).toEqual(bundled);
    expect(ShippedFonts.list().every((file) => existsSync(file))).toBe(true);
    expect(readFileSync(join(FOLDER, "LICENSE"), "utf8")).toContain("SIL Open Font License");
  });

  it("are packed with the engine: the folder is one of the package's files", () => {
    const { files } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { files: string[] };
    expect(files).toContain(`${ShippedFonts.FOLDER}/`);
  });

  it("come before the machine's fonts, so a family both have is FluidCAD's", async () => {
    const listed = await nodePlatform.fonts.list();
    const shipped = ShippedFonts.list();
    expect(listed.slice(0, shipped.length)).toEqual(shipped);

    const index = (FontRegistry as unknown as { index: Map<string, { path: string; weight: number; italic: boolean }[]> }).index;
    for (const family of ["liberation sans", "liberation serif", "liberation mono"]) {
      expect(index.get(family)![0].path.startsWith(FOLDER)).toBe(true);
    }
    expect(FontRegistry.availableFamilies()).toContain("liberation sans");
  });

  it("set a drawing's text in Liberation Sans with nothing to say about it", () => {
    expect(SheetTexts.face().familyName).toBe("Liberation Sans");
    expect(SheetTexts.notice()).toBeNull();
    // The regular face of the shipped file, not a neighbour's: its em and the width of a known word.
    const extent = SheetTexts.measure({ text: "BRACKET", height: 5 });
    const shipped = nodePlatform.fonts.open(join(FOLDER, "LiberationSans-Regular.ttf")) as import("fontkit").Font;
    const expected = shipped.layout("BRACKET").advanceWidth * (extent.em / shipped.unitsPerEm);
    expect(extent.width).toBeCloseTo(expected, 9);
  });
});
