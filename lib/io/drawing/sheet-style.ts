import type { DrawingLayer, LayerStyle, LineType } from "./drawing.js";
import type { SheetSize } from "./sheet.js";

// What a sheet is drawn with: two line widths, the dashes of each broken
// line, one colour, the font and height of its text. Plain data, kept on the
// sheet, so every writer draws the same page.
//
// THE NUMBERS BELOW WERE NOT CHECKED AGAINST THE STANDARDS' TEXTS. They are
// the values the plan starts from (docs/tech-drawings-plan.md, section 7),
// kept in the one table `STANDARDS` so that a correction is one edit. Nothing
// here claims a page conforms to ISO 128, ISO 3098, ISO 5457 or ASME Y14.2.

/** The two widths of line a drawing has: `wide` for what is seen and the frame, `narrow` for everything else. */
export type WidthClass = 'wide' | 'narrow';

/**
 * How a line of a sheet is drawn: a drawing's line types, and `phantom` —
 * a long dash and two short ones.
 */
export type SheetLineType = LineType | 'phantom';

/** The set of conventions a sheet follows: the ISO ones, or the American (ASME Y14) ones. */
export type DrawingStandard = 'iso' | 'asme';

/** The way the views of a part are laid out around its front view, which the title block's symbol states. */
export type ProjectionAngle = 'first' | 'third';

/**
 * How a view draws the smooth joins between faces: as narrow unbroken lines,
 * as narrow phantom lines, or not at all.
 */
export type TangentEdgeMode = 'solid' | 'phantom' | 'hidden';

/** The blank band between the paper's edge and the border's frame, in millimetres. */
export type SheetMargins = { left: number; right: number; top: number; bottom: number };

/** Everything a sheet is drawn with. Lengths are millimetres of paper. */
export interface SheetStyle {
  standard: DrawingStandard;
  widths: Record<WidthClass, number>;
  /** The one colour of every line and letter, as CSS writes it. */
  color: string;
  /**
   * Each broken line's dashes and gaps, in turn, counted in widths of the
   * line itself: a hidden line `[12, 3]` drawn narrow at 0.25 mm has 3 mm
   * dashes 0.75 mm apart, at any scale of its view.
   */
  dashes: Record<Exclude<SheetLineType, 'continuous'>, number[]>;
  /** The family text is set in when it names none, and the height of a capital of ordinary text. */
  text: { font: string; height: number };
  projection: ProjectionAngle;
}

/** How one kind of line is drawn: its width class and its line type. */
export type SheetLine = { width: WidthClass; lineType: SheetLineType };

/**
 * The family a sheet's text is set in: one of the fonts a browser build
 * ships (`web/fonts/liberation`), so that it is there on every platform.
 */
export const SHEET_FONT = 'Liberation Sans';

/**
 * Dashes and gaps in widths of the line. Read from summaries of ISO 128's
 * line elements (dash 12, long dash 24, short dash 6, dot at most 0.5, gap
 * 3) — unverified.
 */
const DASHES: SheetStyle['dashes'] = {
  hidden: [12, 3],
  dashed: [12, 3],
  chain: [24, 3, 0.5, 3],
  phantom: [24, 3, 6, 3, 6, 3],
};

/**
 * The one table of each standard's values — all unverified, see the head of
 * this file. `large` are the widths on a sheet whose longer side is
 * `largeFrom` millimetres or more: A1 and A0, and by the same measure the
 * American D and E.
 */
const STANDARDS: Record<DrawingStandard, {
  widths: Record<WidthClass, number>;
  large: Record<WidthClass, number>;
  largeFrom: number;
  textHeight: number;
  projection: ProjectionAngle;
  margins: SheetMargins;
}> = {
  iso: {
    widths: { wide: 0.5, narrow: 0.25 },
    large: { wide: 0.7, narrow: 0.35 },
    largeFrom: 841,
    textHeight: 3.5,
    projection: 'first',
    // ISO 5457 as the plan has it: room for filing on the left.
    margins: { left: 20, right: 10, top: 10, bottom: 10 },
  },
  asme: {
    widths: { wide: 0.6, narrow: 0.3 },
    large: { wide: 0.7, narrow: 0.35 },
    largeFrom: 841,
    textHeight: 3,
    projection: 'third',
    // A plain band of half an inch all round: ASME Y14.1's own margins differ by sheet size and are not followed.
    margins: { left: 12.7, right: 12.7, top: 12.7, bottom: 12.7 },
  },
};

const WIDE: SheetLine = { width: 'wide', lineType: 'continuous' };
const NARROW_HIDDEN: SheetLine = { width: 'narrow', lineType: 'hidden' };

/** How a model view's own kinds of line are drawn on a sheet, whatever their layer's style says. */
const VIEW_LINES: Readonly<Record<string, SheetLine>> = {
  visible: WIDE,
  sharp: WIDE,
  outline: WIDE,
  hidden: NARROW_HIDDEN,
  'hidden-sharp': NARROW_HIDDEN,
  'hidden-outline': NARROW_HIDDEN,
  'hidden-tangent': NARROW_HIDDEN,
};

/** The smooth joins the viewer sees, by the view's mode; null for the mode that leaves them out. */
const TANGENT_LINES: Readonly<Record<TangentEdgeMode, SheetLine | null>> = {
  solid: { width: 'narrow', lineType: 'continuous' },
  phantom: { width: 'narrow', lineType: 'phantom' },
  hidden: null,
};

/** The kinds of line that are smooth joins: what a view's tangent edge mode decides. */
const TANGENT_LAYERS: ReadonlySet<DrawingLayer> = new Set(['tangent', 'hidden-tangent']);

/** The styles sheets are drawn with, and how each kind of line comes out under one. */
export class SheetStyles {
  /** The standards there are. */
  static readonly STANDARDS: readonly DrawingStandard[] = ['iso', 'asme'];

  /**
   * A standard's style for a sheet of `size`: the wider pair of line widths
   * from A1 up, the usual pair under it or when no size is given. A new
   * object each time: change it freely.
   */
  static preset(standard: DrawingStandard = 'iso', size?: SheetSize): SheetStyle {
    const values = SheetStyles.values(standard);
    const large = size !== undefined && Math.max(size.width, size.height) >= values.largeFrom;
    return {
      standard,
      widths: { ...(large ? values.large : values.widths) },
      color: '#000000',
      dashes: { hidden: [...DASHES.hidden], dashed: [...DASHES.dashed], chain: [...DASHES.chain], phantom: [...DASHES.phantom] },
      text: { font: SHEET_FONT, height: values.textHeight },
      projection: values.projection,
    };
  }

  /** The blank band a standard's border leaves at each edge of the paper. */
  static margins(standard: DrawingStandard = 'iso'): SheetMargins {
    return { ...SheetStyles.values(standard).margins };
  }

  /**
   * How a kind of line of a view is drawn: a model view's own kinds by the
   * table here, the smooth joins by the view's `mode`, and any other kind
   * by its layer's style (`thin` is narrow). Null for a kind the view does
   * not draw: its smooth joins in `'hidden'` mode, both those the viewer
   * sees and those behind the model.
   */
  static viewLine(layer: DrawingLayer, style: Pick<LayerStyle, 'lineType' | 'thin'> | undefined, mode: TangentEdgeMode = 'solid'): SheetLine | null {
    if (TANGENT_LAYERS.has(layer)) {
      const seen = TANGENT_LINES[mode];
      if (!seen) {
        return null;
      }
      return layer === 'tangent' ? seen : NARROW_HIDDEN;
    }
    if (Object.hasOwn(VIEW_LINES, layer)) {
      return VIEW_LINES[layer];
    }
    return { width: style?.thin ? 'narrow' : 'wide', lineType: style?.lineType ?? 'continuous' };
  }

  /**
   * The dashes and gaps of a line in millimetres of paper, in turn, as they
   * are to be seen; empty for an unbroken one.
   */
  static dashes(style: SheetStyle, line: SheetLine): number[] {
    if (line.lineType === 'continuous') {
      return [];
    }
    const width = style.widths[line.width];
    return style.dashes[line.lineType].map((widths) => widths * width);
  }

  /** Throws for a style no page can be drawn with. */
  static check(style: SheetStyle): void {
    for (const name of ['wide', 'narrow'] as const) {
      const width = style.widths[name];
      if (!Number.isFinite(width) || width <= 0) {
        throw new Error(`A sheet's ${name} line width must be a positive number of millimetres, got ${width}`);
      }
    }
    for (const [name, pattern] of Object.entries(style.dashes)) {
      if (pattern.length === 0 || pattern.length % 2 !== 0 || pattern.some((length) => !Number.isFinite(length) || length < 0)) {
        throw new Error(`A sheet's ${name} line must be dashes and gaps in turn, each zero or more widths long`);
      }
    }
    if (!Number.isFinite(style.text.height) || style.text.height <= 0) {
      throw new Error(`A sheet's text height must be a positive number of millimetres, got ${style.text.height}`);
    }
  }

  private static values(standard: DrawingStandard) {
    if (!Object.hasOwn(STANDARDS, standard)) {
      throw new Error(`Unknown drawing standard ${JSON.stringify(standard)}`);
    }
    return STANDARDS[standard];
  }
}
