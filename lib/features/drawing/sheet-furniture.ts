import { SheetFrames, SheetStyles, SheetTexts, Sheets } from "../../io/drawing/index.js";
import type { Sheet, SheetFormat, SheetStyle } from "../../io/drawing/index.js";
import type { SheetOrientation, SheetProjection, SheetStandard } from "./sheet.js";

/**
 * What a sheet's border and title block are made from: everything the
 * drawing's scene knows about the sheet that is not already on the `Sheet`
 * (its `name`, `size` and `views`).
 */
export type SheetFurnitureContext = {
  /** The drawing's name — `drawing('Bracket', …)`. */
  drawing: string | null;
  /** The sheet's place among the drawing's sheets, from 0, and how many there are: "sheet 1 of 2". */
  index: number;
  count: number;
  /** The named format, or null for a size given in millimetres. */
  format: SheetFormat | null;
  orientation: SheetOrientation;
  standard: SheetStandard;
  projection: SheetProjection;
  /** The sheet's style when its statement states values of its own; without it, its standard's. */
  style?: SheetStyle;
  /**
   * The parts the sheet's views draw, each once, in the order the views are
   * written; `material` as a title block states it, or null; `mass` with
   * its unit ("412 g"), when its material's density is known (`TitleBlockMass`).
   */
  parts: { name: string; material: string | null; mass?: string }[];
};

/**
 * ============================ SEAM ============================
 * The one place a sheet gets what is on it beside its views: its style
 * (line widths, dashes, font), its border and its title block.
 *
 * `DrawingScene.getDrawing` calls {@link attach} for every sheet, once the
 * sheet's `name`, `size` and `views` are in place and before the drawing is
 * handed to anyone. Anything else a sheet is to carry by itself — another
 * title block, a revision table — is attached here, from `context`, and
 * nowhere else.
 * ==============================================================
 */
export class SheetFurniture {
  /**
   * The date a title block states: today's, as `2026-12-31`, by the clock
   * of the machine the engine runs on. A host with a date of its own, and a
   * test that compares pages, puts another function here.
   */
  static today: () => string = () => {
    const now = new Date();
    const two = (n: number) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  };

  /**
   * Gives `sheet` the style of its standard, its border and the built-in
   * title block: the drawing's name, the scale of the sheet's first view,
   * "n / N", today's date, the material and the mass of the first part its
   * views draw, and the symbol of the projection its projected views are
   * laid out by. The mass cell stays empty for a part with no material, or
   * one whose density no table knows.
   */
  static attach(sheet: Sheet, context: SheetFurnitureContext): void {
    const { standard } = context;
    const style = context.style ?? { ...SheetStyles.preset(standard, sheet.size), projection: context.projection };
    const first = sheet.views[0];
    const material = context.parts[0]?.material ?? null;
    const mass = context.parts[0]?.mass;
    sheet.style = style;
    sheet.entities = [
      ...SheetFrames.border(sheet.size, standard),
      ...SheetFrames.titleBlock(sheet.size, standard, {
        ...(context.drawing !== null ? { title: context.drawing } : {}),
        ...(first ? { scale: Sheets.scaleText(first.scale) } : {}),
        sheet: { number: context.index + 1, of: context.count },
        date: SheetFurniture.today(),
        ...(material !== null ? { material } : {}),
        ...(mass !== undefined ? { mass } : {}),
        projection: context.projection,
      }, style),
    ];
  }

  /**
   * What the user is to know of the font the sheets' text is set in, or
   * null: the drawing's font is not on this machine, so the text may fit
   * differently than elsewhere (`SheetTexts.notice`).
   */
  static notice(standard: SheetStandard): string | null {
    return SheetTexts.notice(undefined, SheetStyles.preset(standard));
  }
}
