import type { DrawingBounds, Vec2 } from "./drawing.js";
import type { SheetCurve, SheetEntity, SheetSize, SheetText } from "./sheet.js";
import { BORDER_SOURCE, TITLE_BLOCK_SOURCE } from "./sheet.js";
import type { DrawingStandard, ProjectionAngle, SheetLineType, SheetStyle, WidthClass } from "./sheet-style.js";
import { SheetStyles } from "./sheet-style.js";
import { SheetTexts } from "./sheet-text.js";

// What is on a sheet before any view: the border's frame and the title
// block. Both are made here as plain sheet entities in paper millimetres —
// nothing a writer has to know about — from the paper's size, the standard
// and, for the title block, the values the caller hands in.
//
// The sizes below are this program's own layout, not a standard's: the
// block is as wide as ISO 7200 allows at most (180 mm) and holds the fields
// the plan lists, no more.

/**
 * What a title block states. Each is written as it is given — the scale as
 * "1:2", the mass with its unit, the date in whatever form — and a field
 * left out keeps its label over an empty cell.
 */
export type TitleBlockFields = {
  title?: string;
  scale?: string;
  /** Which sheet of how many, written "2 / 5"; or the text itself. */
  sheet?: { number: number; of: number } | string;
  date?: string;
  material?: string;
  mass?: string;
  /** Which symbol is drawn. Without one, the standard's own: first angle for ISO, third for ASME. */
  projection?: ProjectionAngle;
};

/** A field a title block has a cell for. */
export type TitleBlockField = 'title' | 'material' | 'mass' | 'scale' | 'date' | 'sheet';

/** One cell of a title block: its box on the paper, and what was written in it. */
export type TitleBlockCell = {
  field: TitleBlockField | 'projection';
  box: DrawingBounds;
  /** The value as written — shrunk or cut short to fit, see `SheetTexts.fit` — or absent for an empty cell. */
  value?: { text: string; height: number; shrunk: boolean; truncated: boolean };
};

/** The layer a border's entities are on. */
export const BORDER_LAYER = 'border';
/** The layer a title block's entities are on. */
export const TITLE_BLOCK_LAYER = 'title-block';

/** The block's width where the frame has room for it; a narrower frame gets a block as wide as itself. */
const BLOCK_WIDTH = 180;
/** The upper row — title and symbol — and the lower one, in millimetres. */
const TOP_ROW = 16;
const BOTTOM_ROW = 12;
/** The lower row's cells from the left, each with its share of the block's width in 180ths. */
const BOTTOM_CELLS: readonly [TitleBlockField, number][] = [['material', 60], ['mass', 30], ['scale', 25], ['date', 35], ['sheet', 30]];
/** The share of the upper row the symbol's cell takes, at its right end: the width of the cell under it. */
const SYMBOL_CELL = 30;
const LABELS: Record<TitleBlockField, string> = { title: 'TITLE', material: 'MATERIAL', mass: 'MASS', scale: 'SCALE', date: 'DATE', sheet: 'SHEET' };
/** The height of a label's capitals, and the lowest a value is shrunk to before it is cut short. */
const LABEL_HEIGHT = 1.8;
/** Between a cell's sides and its text; between its top and its label; between its bottom and its value's baseline. */
const PAD = 1.5;
const VALUE_BASELINE = 2.5;
/** The title's capitals, in heights of ordinary text: 5 mm over 3.5. */
const TITLE_SCALE = 10 / 7;
/** The projection symbol's smaller diameter in its cell. */
const SYMBOL_SIZE = 4;

/** The border and the title block of a sheet. */
export class SheetFrames {
  /**
   * The box inside the border: the paper less the standard's margins. For
   * ISO 20 mm on the left and 10 mm elsewhere, whichever way the sheet
   * lies; for ASME 12.7 mm all round.
   */
  static frame(size: SheetSize, standard: DrawingStandard = 'iso'): DrawingBounds {
    const margins = SheetStyles.margins(standard);
    const box = {
      min: { x: margins.left, y: margins.bottom },
      max: { x: size.width - margins.right, y: size.height - margins.top },
    };
    if (!(box.max.x > box.min.x) || !(box.max.y > box.min.y)) {
      throw new Error(`A sheet of ${size.width} × ${size.height} mm is too small for a border`);
    }
    return box;
  }

  /**
   * A sheet's border: the frame, four wide lines from its bottom-left
   * corner counter-clockwise. Nothing else of a standard's border is drawn:
   * no centring marks, no grid of zones, no trimming marks.
   */
  static border(size: SheetSize, standard: DrawingStandard = 'iso'): SheetEntity[] {
    return SheetFrames.rectangle(SheetFrames.frame(size, standard), BORDER_LAYER, BORDER_SOURCE);
  }

  /** The box the title block fills: the frame's bottom-right corner. Views are best kept out of it. */
  static titleBlockBox(size: SheetSize, standard: DrawingStandard = 'iso'): DrawingBounds {
    const frame = SheetFrames.frame(size, standard);
    const width = Math.min(BLOCK_WIDTH, frame.max.x - frame.min.x);
    return { min: { x: frame.max.x - width, y: frame.min.y }, max: { x: frame.max.x, y: frame.min.y + TOP_ROW + BOTTOM_ROW } };
  }

  /**
   * The cells of the title block and what is written in each. A value is
   * set at the style's text height, the title at 10/7 of it; one too wide
   * for its cell is made lower, down to the labels' height, and past that
   * is cut short with an ellipsis (`SheetTexts.fit`).
   */
  static titleBlockCells(size: SheetSize, standard: DrawingStandard = 'iso', fields: TitleBlockFields = {}, style?: SheetStyle): TitleBlockCell[] {
    const drawn = style ?? SheetStyles.preset(standard, size);
    const box = SheetFrames.titleBlockBox(size, standard);
    const unit = (box.max.x - box.min.x) / BLOCK_WIDTH;
    const split = box.min.y + BOTTOM_ROW;
    const cells: TitleBlockCell[] = [];
    const cell = (field: TitleBlockField, cellBox: DrawingBounds, height: number): TitleBlockCell => {
      const text = SheetFrames.valueOf(field, fields);
      if (text === '') {
        return { field, box: cellBox };
      }
      const room = cellBox.max.x - cellBox.min.x - 2 * PAD;
      const fitted = SheetTexts.fit(text, height, room, { minHeight: LABEL_HEIGHT, style: drawn });
      if (fitted.text === '') {
        return { field, box: cellBox };
      }
      return { field, box: cellBox, value: { text: fitted.text, height: fitted.height, shrunk: fitted.shrunk, truncated: fitted.truncated } };
    };

    const symbolLeft = box.max.x - SYMBOL_CELL * unit;
    cells.push(cell('title', { min: { x: box.min.x, y: split }, max: { x: symbolLeft, y: box.max.y } }, drawn.text.height * TITLE_SCALE));
    cells.push({ field: 'projection', box: { min: { x: symbolLeft, y: split }, max: { x: box.max.x, y: box.max.y } } });
    let left = box.min.x;
    BOTTOM_CELLS.forEach(([field, share], index) => {
      // The last cell ends on the block's own edge, whatever the sums round to.
      const right = index === BOTTOM_CELLS.length - 1 ? box.max.x : left + share * unit;
      cells.push(cell(field, { min: { x: left, y: box.min.y }, max: { x: right, y: split } }, drawn.text.height));
      left = right;
    });
    return cells;
  }

  /**
   * The built-in title block, in the frame's bottom-right corner: its
   * outline in wide lines, the lines between its cells in narrow ones, a
   * label in each cell, the values of `fields`, and the projection symbol.
   * The outline's bottom and right sides lie on the border's frame.
   *
   * `style` is the sheet's when it has one of its own: the text is measured
   * in its font and set at its height. Fonts must be ready
   * (`FontRegistry.init()`).
   */
  static titleBlock(size: SheetSize, standard: DrawingStandard = 'iso', fields: TitleBlockFields = {}, style?: SheetStyle): SheetEntity[] {
    const drawn = style ?? SheetStyles.preset(standard, size);
    const box = SheetFrames.titleBlockBox(size, standard);
    const cells = SheetFrames.titleBlockCells(size, standard, fields, drawn);
    const entities: SheetEntity[] = SheetFrames.rectangle(box, TITLE_BLOCK_LAYER, TITLE_BLOCK_SOURCE);
    const inner = (a: Vec2, b: Vec2) => entities.push(SheetFrames.line(a, b, 'narrow', TITLE_BLOCK_LAYER, TITLE_BLOCK_SOURCE));

    const split = box.min.y + BOTTOM_ROW;
    inner({ x: box.min.x, y: split }, { x: box.max.x, y: split });
    for (const { box: cellBox } of cells) {
      // Each cell's left side, but for the cells along the block's own.
      if (cellBox.min.x > box.min.x) {
        inner({ x: cellBox.min.x, y: cellBox.min.y }, { x: cellBox.min.x, y: cellBox.max.y });
      }
    }

    const text = (written: string, at: Vec2, height: number, valign: SheetText['valign']): SheetText => ({
      kind: 'text', layer: TITLE_BLOCK_LAYER, text: written, at, height, align: 'left', valign, source: TITLE_BLOCK_SOURCE,
    });
    for (const { field, box: cellBox, value } of cells) {
      if (field === 'projection') {
        const centre = { x: (cellBox.min.x + cellBox.max.x) / 2, y: (cellBox.min.y + cellBox.max.y) / 2 };
        // As large as the standard size, or what the cell has room for.
        const room = Math.min((cellBox.max.x - cellBox.min.x) / 6.5, (cellBox.max.y - cellBox.min.y) / 3.5);
        entities.push(...SheetFrames.projectionSymbol(fields.projection ?? drawn.projection, centre, Math.min(SYMBOL_SIZE, room)));
        continue;
      }
      entities.push(text(LABELS[field], { x: cellBox.min.x + PAD, y: cellBox.max.y - PAD }, LABEL_HEIGHT, 'top'));
      if (value) {
        entities.push(text(value.text, { x: cellBox.min.x + PAD, y: cellBox.min.y + VALUE_BASELINE }, value.height, 'baseline'));
      }
    }
    return entities;
  }

  /**
   * The symbol that says how a drawing's views are laid out: a cone cut
   * short, seen from the side, and beside it the same cone seen from its
   * narrow end — two full circles, since both ends show from there.
   *
   * The cone's narrow end is on the left in both symbols. For first angle
   * the circles are on the right: what is seen from the left is drawn on
   * the right. For third angle they are on the left, where it is seen from.
   *
   * `d` is the narrow end's diameter. The wide end is 2 d, the cone 2 d
   * long, the views d apart; the whole is 5 d wide and 2 d high about
   * `centre`, its centre lines reaching 0.375 d further. Six wide curves —
   * the cone's four sides, the two circles — then three narrow chain lines:
   * the cone's axis, and the circles' two. The proportions are this
   * program's, not checked against ISO 5456-2.
   */
  static projectionSymbol(angle: ProjectionAngle, centre: Vec2, d: number = SYMBOL_SIZE): SheetCurve[] {
    if (angle !== 'first' && angle !== 'third') {
      throw new Error(`Unknown projection angle ${JSON.stringify(angle)}`);
    }
    const [small, large, length, gap, over] = [d / 2, d, 2 * d, d, 0.375 * d];
    // The cone's two ends and the circles' middle, as distances right of the centre.
    const [narrow, wide, circles] = angle === 'first'
      ? [-2.5 * d, -0.5 * d, 0.5 * d + large]
      : [-2.5 * d + 2 * large + gap, -2.5 * d + 2 * large + gap + length, -2.5 * d + large];
    const at = (x: number, y: number): Vec2 => ({ x: centre.x + x, y: centre.y + y });
    const line = (a: Vec2, b: Vec2, width: WidthClass, lineType?: SheetLineType) =>
      SheetFrames.line(a, b, width, TITLE_BLOCK_LAYER, TITLE_BLOCK_SOURCE, lineType);
    const circle = (radius: number): SheetCurve => ({
      kind: 'curve', layer: TITLE_BLOCK_LAYER, width: 'wide', curve: { kind: 'circle', center: at(circles, 0), radius }, source: TITLE_BLOCK_SOURCE,
    });
    return [
      line(at(narrow, -small), at(narrow, small), 'wide'),
      line(at(narrow, small), at(wide, large), 'wide'),
      line(at(wide, large), at(wide, -large), 'wide'),
      line(at(wide, -large), at(narrow, -small), 'wide'),
      circle(small),
      circle(large),
      line(at(narrow - over, 0), at(wide + over, 0), 'narrow', 'chain'),
      line(at(circles - large - over, 0), at(circles + large + over, 0), 'narrow', 'chain'),
      line(at(circles, -large - over), at(circles, large + over), 'narrow', 'chain'),
    ];
  }

  /** What a field's cell says: the value as given, a sheet's number as "2 / 5"; empty for none. */
  private static valueOf(field: TitleBlockField, fields: TitleBlockFields): string {
    const value = fields[field];
    if (value === undefined || value === null) {
      return '';
    }
    const text = typeof value === 'string' ? value : `${value.number} / ${value.of}`;
    // One line, whatever was handed in.
    return text.replace(/\s+/g, ' ').trim();
  }

  private static line(a: Vec2, b: Vec2, width: WidthClass, layer: string, source: string, lineType?: SheetLineType): SheetCurve {
    return { kind: 'curve', layer, width, ...(lineType ? { lineType } : {}), curve: { kind: 'line', a, b }, source };
  }

  /** A box as four wide lines, from its bottom-left corner counter-clockwise. */
  private static rectangle(box: DrawingBounds, layer: string, source: string): SheetCurve[] {
    const corners: Vec2[] = [box.min, { x: box.max.x, y: box.min.y }, box.max, { x: box.min.x, y: box.max.y }];
    return corners.map((corner, index) => SheetFrames.line({ ...corner }, { ...corners[(index + 1) % 4] }, 'wide', layer, source));
  }
}
