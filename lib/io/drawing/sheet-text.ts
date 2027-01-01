import type { Font } from "fontkit";
import { FontRegistry } from "../font-registry.js";
import { FontFaces } from "../font-faces.js";
import type { Vec2 } from "./drawing.js";
import type { SheetFont, SheetText } from "./sheet.js";
import type { SheetStyle } from "./sheet-style.js";
import { SHEET_FONT } from "./sheet-style.js";

// The text of a sheet, measured and outlined where the sheet is built.
//
// A `SheetText` says what is written, where and how high; how wide it comes
// out is the font's to say. It is asked here, once, in the engine, so that a
// title block's cells and a dimension's gap are laid out on the font's own
// numbers and every output shows the same page — a writer that cannot count
// on the reader having the font writes the letters' outlines, which are
// made here too.
//
// Fonts come from `FontRegistry`, as a model's `text()` gets them: it must
// have been initialised (`FontRegistry.init()`, which the engine's `init()`
// awaits), after which everything here is synchronous. In a browser build
// the registry's fonts are the ones the site ships, each fetched the first
// time a text is set in it.

/**
 * Families made to the letter widths of another: a line set in one is as
 * long as in the other, so layout holds when one stands in for the other.
 */
const SAME_WIDTHS: Readonly<Record<string, readonly string[]>> = {
  'liberation sans': ['arimo', 'arial', 'helvetica'],
  'arial': ['liberation sans', 'arimo', 'helvetica'],
  'helvetica': ['arial', 'liberation sans', 'arimo'],
  'liberation serif': ['tinos', 'times new roman'],
  'liberation mono': ['cousine', 'courier new'],
};

/** How a text measures, in millimetres of paper. */
export type TextExtent = {
  /** The family it is set in here: the one asked for, or what stands in for it. */
  family: string;
  /** The font's em: what an SVG's `font-size` is. */
  em: number;
  /** How far the line advances from its first letter's origin to its end. */
  width: number;
  /** Above the baseline, and below it (a depth: positive), for the font as a whole. */
  ascent: number;
  descent: number;
};

/** One step of a letter's outline, in paper millimetres, Y up. */
export type TextPathCommand =
  | { op: 'M' | 'L'; to: Vec2 }
  | { op: 'Q'; control: Vec2; to: Vec2 }
  | { op: 'C'; control1: Vec2; control2: Vec2; to: Vec2 }
  | { op: 'Z' };

/** A text made to fit a width: what is written, how high, and what was done to it. */
export type FittedText = { text: string; height: number; width: number; shrunk: boolean; truncated: boolean };

/** What of a text its measure depends on. */
type Measured = Pick<SheetText, 'text' | 'height' | 'font'>;

/** What of a style a text reads: the family it is set in when it names none. */
type TextStyle = Pick<SheetStyle, 'text'>;

export class SheetTexts {
  /**
   * The font a text is set in: its own family, else the style's, else
   * {@link SHEET_FONT}. When that family is not there, one made to its
   * letter widths stands in (Arial for Liberation Sans), and only then the
   * registry's own fallback, which may be any font at all: {@link notice}
   * says so.
   */
  static face(font?: SheetFont, style?: TextStyle): Font {
    const weight = font?.weight ?? 400;
    const italic = font?.italic ?? false;
    const asked = SheetTexts.family(font, style);
    if (FontRegistry.isLocalFile(asked)) {
      return FontRegistry.resolve({ font: asked, weight, italic });
    }
    const key = FontFaces.key(asked);
    const installed = new Set(FontRegistry.availableFamilies());
    for (const candidate of [key, ...(SAME_WIDTHS[key] ?? [])]) {
      if (installed.has(candidate) || FontRegistry.stamp(candidate) !== null) {
        return FontRegistry.resolve({ font: candidate, weight, italic });
      }
    }
    return FontRegistry.resolve({ weight, italic });
  }

  /**
   * What the user is to know of the font a text came to: null when it is
   * the family asked for or one of the same letter widths, else that the
   * text is set in another and may not fit as it does elsewhere.
   */
  static notice(font?: SheetFont, style?: TextStyle): string | null {
    const asked = SheetTexts.family(font, style);
    if (FontRegistry.isLocalFile(asked)) {
      return null;
    }
    const key = FontFaces.key(asked);
    const got = SheetTexts.face(font, style).familyName;
    if ([key, ...(SAME_WIDTHS[key] ?? [])].includes(FontFaces.key(got))) {
      return null;
    }
    return `There is no font "${asked}" here, nor one of its letter widths, so the drawing's text is set in "${got}": `
      + 'it may be wider or narrower than where the font is installed.';
  }

  /**
   * The sign a diameter is stated with: ⌀ where the sheet's font has it,
   * else Ø, which every Latin font has.
   */
  static diameterSign(style?: TextStyle): string {
    return SheetTexts.face(undefined, style).hasGlyphForCodePoint(0x2300) ? '\u2300' : '\u00d8';
  }

  /** How a text measures in its font at its height. */
  static measure(text: Measured, style?: TextStyle): TextExtent {
    const font = SheetTexts.face(text.font, style);
    const scale = SheetTexts.scale(font, text.height);
    const advance = font.layout(text.text).positions.reduce((sum, position) => sum + position.xAdvance, 0);
    return {
      family: font.familyName,
      em: font.unitsPerEm * scale,
      width: advance * scale,
      ascent: font.ascent * scale,
      descent: -font.descent * scale,
    };
  }

  /**
   * Where a text's baseline starts on the paper, and the unit directions
   * along it and up from it, once its alignment and rotation are applied.
   */
  static baseline(text: SheetText, style?: TextStyle): { start: Vec2; along: Vec2; up: Vec2; width: number } {
    const extent = SheetTexts.measure(text, style);
    const angle = text.rotation ?? 0;
    const along = { x: Math.cos(angle), y: Math.sin(angle) };
    const up = { x: -along.y, y: along.x };
    const back = text.align === 'left' ? 0 : text.align === 'center' ? extent.width / 2 : extent.width;
    // How far above the baseline the anchor is.
    const rise = { baseline: 0, top: text.height, middle: text.height / 2, bottom: -extent.descent }[text.valign];
    return {
      start: { x: text.at.x - along.x * back - up.x * rise, y: text.at.y - along.y * back - up.y * rise },
      along,
      up,
      width: extent.width,
    };
  }

  /**
   * The box a text fills on the paper, from its baseline to the top of its
   * capitals: four corners, counter-clockwise from the baseline's start. A
   * letter that hangs under the line (a g, a comma) reaches below it.
   */
  static box(text: SheetText, style?: TextStyle): Vec2[] {
    const { start, along, up, width } = SheetTexts.baseline(text, style);
    const end = { x: start.x + along.x * width, y: start.y + along.y * width };
    const rise = { x: up.x * text.height, y: up.y * text.height };
    return [start, end, { x: end.x + rise.x, y: end.y + rise.y }, { x: start.x + rise.x, y: start.y + rise.y }];
  }

  /**
   * The outlines of a text's letters on the paper, as the font draws them:
   * closed contours to be filled by the non-zero rule. Empty for a text of
   * spaces.
   */
  static outline(text: SheetText, style?: TextStyle): TextPathCommand[] {
    const font = SheetTexts.face(text.font, style);
    const scale = SheetTexts.scale(font, text.height);
    const { start, along, up } = SheetTexts.baseline(text, style);
    const run = font.layout(text.text);
    const commands: TextPathCommand[] = [];
    let pen = 0;
    run.glyphs.forEach((glyph, index) => {
      const position = run.positions[index];
      const [dx, dy] = [pen + (position.xOffset || 0), position.yOffset || 0];
      const at = (x: number, y: number): Vec2 => {
        const [u, v] = [(dx + x) * scale, (dy + y) * scale];
        return { x: start.x + along.x * u + up.x * v, y: start.y + along.y * u + up.y * v };
      };
      let open = false;
      for (const { command, args } of glyph.path?.commands ?? []) {
        switch (command) {
          case 'moveTo':
            if (open) {
              commands.push({ op: 'Z' });
            }
            commands.push({ op: 'M', to: at(args[0], args[1]) });
            open = true;
            break;
          case 'lineTo':
            commands.push({ op: 'L', to: at(args[0], args[1]) });
            break;
          case 'quadraticCurveTo':
            commands.push({ op: 'Q', control: at(args[0], args[1]), to: at(args[2], args[3]) });
            break;
          case 'bezierCurveTo':
            commands.push({ op: 'C', control1: at(args[0], args[1]), control2: at(args[2], args[3]), to: at(args[4], args[5]) });
            break;
          case 'closePath':
            if (open) {
              commands.push({ op: 'Z' });
            }
            open = false;
            break;
        }
      }
      if (open) {
        commands.push({ op: 'Z' });
      }
      pen += position.xAdvance;
    });
    return commands;
  }

  /**
   * A text made to fit `room` millimetres of width. In order: as it is when
   * it fits at `height`; else lower, in proportion, down to `minHeight`;
   * else at `minHeight` with letters taken off its end and an ellipsis in
   * their place, as few as makes it fit — nothing at all when not even the
   * ellipsis does.
   */
  static fit(text: string, height: number, room: number, options: { minHeight: number; font?: SheetFont; style?: TextStyle }): FittedText {
    const { font, style } = options;
    const widthAt = (written: string, at: number) => SheetTexts.measure({ text: written, height: at, font }, style).width;
    const full = widthAt(text, height);
    if (full <= room) {
      return { text, height, width: full, shrunk: false, truncated: false };
    }
    const minHeight = Math.min(options.minHeight, height);
    // A hair under the exact ratio, so that rounding never leaves the text a hair over the room.
    const lowered = (height * room / full) * (1 - 1e-9);
    if (lowered >= minHeight) {
      return { text, height: lowered, width: widthAt(text, lowered), shrunk: true, truncated: false };
    }
    const ellipsis = SheetTexts.face(font, style).hasGlyphForCodePoint(0x2026) ? '\u2026' : '...';
    const letters = [...text];
    for (let kept = letters.length - 1; kept >= 0; kept--) {
      const written = letters.slice(0, kept).join('').trimEnd() + ellipsis;
      const width = widthAt(written, minHeight);
      if (width <= room) {
        return { text: written, height: minHeight, width, shrunk: minHeight < height, truncated: true };
      }
    }
    return { text: '', height: minHeight, width: 0, shrunk: minHeight < height, truncated: true };
  }

  /**
   * The family a text names, else the style's, else {@link SHEET_FONT}.
   */
  static family(font?: SheetFont, style?: TextStyle): string {
    return font?.family?.trim() || style?.text.font.trim() || SHEET_FONT;
  }

  /**
   * The families an SVG `<text>` names, most wanted first: the one the text
   * is set in, those of its letter widths, then any sans-serif.
   */
  static fallbacks(family: string): string[] {
    const key = FontFaces.key(family);
    const titled = (name: string) => name.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
    return [family, ...(SAME_WIDTHS[key] ?? []).map(titled)];
  }

  /** Millimetres per font unit that make the font's capitals `height` high. */
  private static scale(font: Font, height: number): number {
    return height / SheetTexts.capital(font);
  }

  /** The height of a flat capital in font units: the H's own outline, else what the font says, else seven tenths of its em. */
  private static capital(font: Font): number {
    try {
      const top = font.glyphForCodePoint(72).bbox.maxY;
      if (Number.isFinite(top) && top > 0) {
        return top;
      }
    } catch {
      // A font without an H, or whose outlines do not compute.
    }
    return font.capHeight > 0 ? font.capHeight : 0.7 * font.unitsPerEm;
  }
}
