import type { Font, FontCollection } from "fontkit";
import type { FontFaceInfo } from "../platform/index.js";

/** What an opened font file says of the faces in it. */
export class FontFaces {
  /** The faces of a file: a collection's (`.ttc`), or the one there is. */
  static in(opened: Font | FontCollection): Font[] {
    return (opened as FontCollection).fonts ?? [opened as Font];
  }

  /** What `font` calls itself, and which of its family it is; null for one that names no family. */
  static describe(font: Font | null | undefined): FontFaceInfo | null {
    if (!font?.familyName) {
      return null;
    }
    return { family: font.familyName, psName: font.postscriptName, weight: FontFaces.weightOf(font), italic: FontFaces.isItalic(font) };
  }

  /** `faces` with the best match first: upright or italic as asked, then the nearest weight, then as listed. */
  static bestFirst<F extends FontFaceInfo>(faces: readonly F[], weight: number, italic: boolean): F[] {
    return [...faces].sort((a, b) => {
      const ai = a.italic === italic ? 0 : 1;
      const bi = b.italic === italic ? 0 : 1;
      if (ai !== bi) {
        return ai - bi;
      }
      return Math.abs(a.weight - weight) - Math.abs(b.weight - weight);
    });
  }

  /** How families are told apart: `"Liberation  Sans "` is `liberation sans`. */
  static key(family: string): string {
    return family.trim().toLowerCase().replace(/\s+/g, " ");
  }

  /**
   * A font is usable only if its outlines compute without throwing. Fonts that
   * declare an fvar variation axis but lack the variable outline tables
   * (gvar/glyf or CFF2) throw lazily when glyph paths are accessed.
   */
  static canRender(font: Font): boolean {
    try {
      const glyph = font.glyphForCodePoint(65); // 'A'
      void glyph.path.commands;
      return true;
    } catch {
      return false;
    }
  }

  private static isItalic(font: Font): boolean {
    if (font.italicAngle && Math.abs(font.italicAngle) > 0.01) {
      return true;
    }
    return /italic|oblique/i.test(font.subfamilyName || "");
  }

  private static weightOf(font: Font): number {
    const os2 = (font as any)["OS/2"];
    if (os2 && typeof os2.usWeightClass === "number") {
      return os2.usWeightClass;
    }
    return /bold/i.test(font.subfamilyName || "") ? 700 : 400;
  }
}
