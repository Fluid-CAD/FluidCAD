/** A face of a font of this computer, as Chromium's Local Font Access gives it. */
export interface InstalledFace {
  family: string;
  postscriptName: string;
  style: string;
  /** The font's whole file. */
  blob(): Promise<Blob>;
}

type FontQuery = () => Promise<InstalledFace[]>;

/** A font file to put in the project. */
export interface FontUpload {
  name: string;
  content: Blob;
}

/**
 * The fonts installed on this computer, which only Chromium tells a page of,
 * once the user allowed it. The engine cannot read them: a font is used by
 * copying its files into the project, where every browser and the desktop
 * have it too.
 */
export class InstalledFonts {
  /** The faces a text can ask for by its bold and italic; a family of other styles is copied whole. */
  private static readonly BASIC = /^(regular|normal|book|roman|bold|italic|oblique|bold (italic|oblique))$/i;

  static get offered(): boolean {
    return InstalledFonts.query !== undefined;
  }

  /** The faces of each family, by name. Throws when the user or the browser does not allow it. */
  static async families(): Promise<Map<string, InstalledFace[]>> {
    const families = new Map<string, InstalledFace[]>();
    for (const face of await InstalledFonts.query!()) {
      families.set(face.family, [...(families.get(face.family) ?? []), face]);
    }
    return new Map([...families].sort(([a], [b]) => a.localeCompare(b)));
  }

  /** The files of a family's faces, one each: the named styles of a variable font are all in the same one. */
  static async files(faces: readonly InstalledFace[]): Promise<FontUpload[]> {
    const basic = faces.filter(({ style }) => InstalledFonts.BASIC.test(style));
    const files = new Map<string, FontUpload>();
    for (const face of basic.length > 0 ? basic : faces) {
      const content = await face.blob();
      const digest = String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', await content.arrayBuffer())));
      if (!files.has(digest)) {
        files.set(digest, { name: `${face.postscriptName.replace(/[^\w-]+/g, '-')}.${await InstalledFonts.extension(content)}`, content });
      }
    }
    return [...files.values()];
  }

  /** Of the file's first four bytes. */
  private static async extension(content: Blob): Promise<string> {
    const tag = String.fromCharCode(...new Uint8Array(await content.slice(0, 4).arrayBuffer()));
    return ({ OTTO: 'otf', ttcf: 'ttc' } as Record<string, string>)[tag] ?? 'ttf';
  }

  private static get query(): FontQuery | undefined {
    return (window as unknown as { queryLocalFonts?: FontQuery }).queryLocalFonts?.bind(window);
  }
}
