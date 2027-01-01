import type { DrawingLayer, LayerStyle, LineType } from "./drawing.js";
import type { SheetSize } from "./sheet.js";

// What a sheet is drawn with: two line widths, the dashes of each broken
// line, one colour, the font and height of its text, and the sizes of a
// dimension's arrowheads, blanks and value, of a center mark and of a
// leader. Plain data, kept on the sheet, so every writer draws the same
// page.
//
// THE NUMBERS BELOW WERE NOT CHECKED AGAINST THE STANDARDS' TEXTS. They are
// the values the plan starts from (docs/tech-drawings-plan.md, section 7),
// kept in the one table `STANDARDS` so that a correction is one edit. Nothing
// here claims a page conforms to ISO 128, ISO 129, ISO 3098, ISO 5457, ASME
// Y14.2 or ASME Y14.5.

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

/**
 * How a sheet's dimensions are drawn. Lengths are millimetres of paper,
 * whatever the scale of the view a dimension measures.
 */
export interface DimensionStyle {
  /** The height of a capital of a dimension's value. */
  textHeight: number;
  /** An arrowhead from its tip to its base, and across its base. */
  arrowLength: number;
  arrowWidth: number;
  /** The blank between the measured point and the start of its extension line. */
  extensionGap: number;
  /** How far an extension line runs past the dimension line. */
  extensionOvershoot: number;
  /** The blank between the dimension line and the value beside it; either side of a value set in a break of the line. */
  textGap: number;
  /** How far the first dimension line stands off the outline of its view when its statement does not place it, and each further one off the one before. */
  offset: number;
  spacing: number;
  /**
   * How the value is set: `'aligned'` lies along the dimension line, above
   * it (to the left of an upright one, read from the right of the sheet);
   * `'horizontal'` stays upright whichever way the line runs, in a break of
   * the line.
   */
  text: 'aligned' | 'horizontal';
  /** The mark between a value's whole part and its decimals. */
  decimalSeparator: '.' | ',';
  /** How far a centerline runs past what it is the axis of, and a center mark's arms past their circle. */
  centerlineOvershoot: number;
  /** Half the length of each stroke of the small cross at the middle of a center mark. */
  centerMarkSize: number;
  /** The level stretch a leader ends in beside its text: a note's, and a radius or diameter whose value stays upright. */
  leaderLanding: number;
}

/**
 * How a sheet draws what names its section and detail views, and how it
 * hatches a cut. Lengths are millimetres of paper.
 */
export interface SectionStyle {
  /** The cutting line between its ends: its line type and which of the two widths it has. */
  cuttingLine: SheetLineType;
  cuttingWidth: WidthClass;
  /** The wide unbroken stroke the cutting line starts and ends with; 0 for a line that is one width all along. */
  endLength: number;
  /** How far the cutting line runs past the outline of the view it cuts, when its statement gives no ends. */
  overshoot: number;
  /**
   * Where the arrows that show the viewing direction are: `'toward'` — each
   * points at its end of the cutting line, its shaft on the viewer's side;
   * `'away'` — each starts at its end of the line and points off it.
   */
  arrows: 'toward' | 'away';
  /** An arrow from its tip to its tail, and its head from tip to base and across the base. */
  arrowShaft: number;
  arrowLength: number;
  arrowWidth: number;
  /** The height of a capital of the letters at the cutting line and of the label under the view. */
  letterHeight: number;
  /** The blank between the view (or a detail's boundary) and the label under it, and between a detail's circle and its letter. */
  labelGap: number;
  /** The hatch of a cut face when its statement states none: degrees counter-clockwise, and millimetres between lines. */
  hatchAngle: number;
  hatchSpacing: number;
  /** The blank a broken view leaves between the two sides of a break, when its statement states none. */
  breakGap: number;
  /** How a break line is drawn: a plain narrow line, or one with a jog in its middle. */
  breakLine: 'straight' | 'zigzag';
}
/**
 * The values of a sheet's style a drawing file may state itself:
 * `sheet('A3', { style: { dimension: { textHeight: 5 } } })`. What is left
 * out stays the standard's.
 */
export type SheetStyleOverrides = {
  widths?: Partial<Record<WidthClass, number>>;
  text?: Partial<SheetStyle['text']>;
  dimension?: Partial<DimensionStyle>;
  section?: Partial<SectionStyle>;
};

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
  /** How dimensions are drawn. Without it, the standard's own (`SheetStyles.dimension`). */
  dimension?: DimensionStyle;
  /** How section and detail views are named and a cut is hatched. Without it, the standard's own (`SheetStyles.section`). */
  section?: SectionStyle;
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
  dimension: DimensionStyle;
  section: SectionStyle;
}> = {
  iso: {
    widths: { wide: 0.5, narrow: 0.25 },
    large: { wide: 0.7, narrow: 0.35 },
    largeFrom: 841,
    textHeight: 3.5,
    projection: 'first',
    // ISO 5457 as the plan has it: room for filing on the left.
    margins: { left: 20, right: 10, top: 10, bottom: 10 },
    // Read from summaries of ISO 129-1: a narrow closed arrowhead, the
    // value above its line and lying along it, the first line 10 mm off the
    // outline and 7 mm between lines, a comma before the decimals —
    // unverified, like the rest.
    dimension: {
      textHeight: 3.5,
      arrowLength: 3,
      arrowWidth: 0.8,
      extensionGap: 1,
      extensionOvershoot: 2,
      textGap: 1,
      offset: 10,
      spacing: 8,
      text: 'aligned',
      decimalSeparator: ',',
      centerlineOvershoot: 3,
      centerMarkSize: 1.5,
      leaderLanding: 4,
    },
    // As drawings made to ISO 128 are usually seen: a narrow chain line
    // with a short wide stroke at each end, the arrows pointing at those
    // ends, letters larger than a dimension's value — unverified, like the
    // rest.
    section: {
      cuttingLine: 'chain',
      cuttingWidth: 'narrow',
      endLength: 6,
      overshoot: 8,
      arrows: 'toward',
      arrowShaft: 9,
      arrowLength: 4.5,
      arrowWidth: 1.5,
      letterHeight: 5,
      labelGap: 5,
      hatchAngle: 45,
      hatchSpacing: 3,
      breakGap: 6,
      breakLine: 'zigzag',
    },
  },
  asme: {
    widths: { wide: 0.6, narrow: 0.3 },
    large: { wide: 0.7, narrow: 0.35 },
    largeFrom: 841,
    textHeight: 3,
    projection: 'third',
    // A plain band of half an inch all round: ASME Y14.1's own margins differ by sheet size and are not followed.
    margins: { left: 12.7, right: 12.7, top: 12.7, bottom: 12.7 },
    // As summaries of ASME Y14.5 have it: an arrowhead three times as long
    // as wide, a visible gap before an extension line, the value upright in
    // a break of its line, a point before the decimals — placeholders,
    // like the rest.
    dimension: {
      textHeight: 3,
      arrowLength: 3.2,
      arrowWidth: 1.07,
      extensionGap: 1.5,
      extensionOvershoot: 3,
      textGap: 1.5,
      offset: 10,
      spacing: 8,
      text: 'horizontal',
      decimalSeparator: '.',
      centerlineOvershoot: 3,
      centerMarkSize: 1.5,
      leaderLanding: 4,
    },
    // As drawings made to ASME Y14.3 are usually seen: a wide phantom line
    // all along, turned square at each end into an arrow that points the
    // way the section is seen — placeholders, like the rest.
    section: {
      cuttingLine: 'phantom',
      cuttingWidth: 'wide',
      endLength: 0,
      overshoot: 8,
      arrows: 'away',
      arrowShaft: 10,
      arrowLength: 5,
      arrowWidth: 1.7,
      letterHeight: 5,
      labelGap: 5,
      hatchAngle: 45,
      hatchSpacing: 3,
      breakGap: 6,
      breakLine: 'zigzag',
    },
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
      dimension: { ...values.dimension },
    };
  }
  /** How a style names section and detail views and hatches a cut: its own values, else those of its standard. A new object each time. */
  static section(style: Pick<SheetStyle, 'standard' | 'section'>): SectionStyle {
    return { ...(style.section ?? SheetStyles.values(style.standard).section) };
  }

  /** How a style draws dimensions: its own values, else those of its standard. A new object each time. */
  static dimension(style: Pick<SheetStyle, 'standard' | 'dimension'>): DimensionStyle {
    return { ...(style.dimension ?? SheetStyles.values(style.standard).dimension) };
  }

  /**
   * `style` with the values a drawing file states put over its own. Throws,
   * naming what to write instead, for a value that is none: a key the style
   * does not have, a length that is no number.
   */
  static withOverrides(style: SheetStyle, overrides: SheetStyleOverrides): SheetStyle {
    const given = overrides as Record<string, unknown>;
    const groups = { widths: ['wide', 'narrow'], text: ['font', 'height'], dimension: Object.keys(SheetStyles.dimension(style)), section: Object.keys(SheetStyles.section(style)) };
    const result: SheetStyle = {
      ...style,
      widths: { ...style.widths },
      text: { ...style.text },
      dimension: SheetStyles.dimension(style),
      // A style states its section values only once a file overrides one: without them they are its standard's.
      ...(style.section || Object.hasOwn(given, 'section') ? { section: SheetStyles.section(style) } : {}),
    };
    for (const [group, values] of Object.entries(given)) {
      if (!Object.hasOwn(groups, group)) {
        throw new Error(`a style has ${Object.keys(groups).join(', ')} — not ${JSON.stringify(group)}.`);
      }
      if (values === null || typeof values !== 'object' || Array.isArray(values)) {
        throw new Error(`a style's ${group} is an object of its values, e.g. { ${groups[group as keyof typeof groups][0]}: … }.`);
      }
      const known = groups[group as keyof typeof groups];
      for (const [name, value] of Object.entries(values)) {
        if (!known.includes(name)) {
          throw new Error(`a style's ${group} has ${known.join(', ')} — not ${JSON.stringify(name)}.`);
        }
        (result[group as keyof typeof groups] as Record<string, unknown>)[name] = value;
      }
    }
    try {
      SheetStyles.check(result);
    } catch (error) {
      const message = (error as Error).message;
      throw new Error(`${message.charAt(0).toLowerCase()}${message.slice(1)}.`);
    }
    return result;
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
    if (typeof style.text.font !== 'string' || style.text.font.length === 0) {
      throw new Error(`A sheet's text font must be the name of a family, got ${JSON.stringify(style.text.font)}`);
    }
    if (style.dimension) {
      const { text, decimalSeparator, ...lengths } = style.dimension;
      for (const [name, length] of Object.entries(lengths)) {
        const positive = name === 'textHeight' || name === 'arrowLength' || name === 'arrowWidth' || name === 'centerMarkSize';
        if (!Number.isFinite(length) || length < 0 || (positive && length === 0)) {
          throw new Error(`A sheet's dimension ${name} must be ${positive ? 'a positive number' : 'zero or more'} of millimetres, got ${length}`);
        }
      }
      if (text !== 'aligned' && text !== 'horizontal') {
        throw new Error(`A sheet's dimension text is "aligned" or "horizontal", got ${JSON.stringify(text)}`);
      }
      if (decimalSeparator !== '.' && decimalSeparator !== ',') {
        throw new Error(`A sheet's dimension decimalSeparator is "." or ",", got ${JSON.stringify(decimalSeparator)}`);
      }
    }
    if (style.section) {
      const { cuttingLine, cuttingWidth, arrows, hatchAngle, breakLine, ...lengths } = style.section;
      for (const [name, length] of Object.entries(lengths)) {
        const positive = name !== 'endLength' && name !== 'overshoot' && name !== 'labelGap' && name !== 'breakGap';
        if (!Number.isFinite(length) || length < 0 || (positive && length === 0)) {
          throw new Error(`A sheet's section ${name} must be ${positive ? 'a positive number' : 'zero or more'} of millimetres, got ${length}`);
        }
      }
      if (!Number.isFinite(hatchAngle)) {
        throw new Error(`A sheet's section hatchAngle must be a number of degrees, got ${hatchAngle}`);
      }
      if (!['continuous', 'dashed', 'chain', 'hidden', 'phantom'].includes(cuttingLine)) {
        throw new Error(`A sheet's section cuttingLine is "chain", "phantom", "dashed" or "continuous", got ${JSON.stringify(cuttingLine)}`);
      }
      if (cuttingWidth !== 'wide' && cuttingWidth !== 'narrow') {
        throw new Error(`A sheet's section cuttingWidth is "wide" or "narrow", got ${JSON.stringify(cuttingWidth)}`);
      }
      if (breakLine !== 'straight' && breakLine !== 'zigzag') {
        throw new Error(`A sheet's section breakLine is "straight" or "zigzag", got ${JSON.stringify(breakLine)}`);
      }
      if (arrows !== 'toward' && arrows !== 'away') {
        throw new Error(`A sheet's section arrows is "toward" or "away", got ${JSON.stringify(arrows)}`);
      }
    }
  }

  private static values(standard: DrawingStandard) {
    if (!Object.hasOwn(STANDARDS, standard)) {
      throw new Error(`Unknown drawing standard ${JSON.stringify(standard)}`);
    }
    return STANDARDS[standard];
  }
}
