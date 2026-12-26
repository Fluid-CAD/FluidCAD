import { create } from "fontkit";
import type { Font } from "fontkit";
import { FileImport } from "./file-import.js";
import { AssetRoots, type AssetRoot } from "./asset-roots.js";
import { FontFaces } from "./font-faces.js";
import { ProjectFonts } from "./project-fonts.js";
import { info } from "../common/log.js";
import { FontFetchError, platform, type FontFaceInfo, type FontSource } from "../platform/index.js";

/**
 * A single registered font face within a family (one weight/style variant).
 */
interface FontVariant extends FontFaceInfo {
  path: string;
}

/** What a `text()` asks for. */
export interface FontRequest {
  font?: string;
  weight?: number;
  italic?: boolean;
  /** Where a font file, and a family's own files, are read: an installed package's directory, the project for null. */
  root?: AssetRoot | null;
}

/** A family there is to choose, and where its letters come from. */
export interface FontChoice {
  family: string;
  source: "project" | FontSource["origin"];
  /** The files of a `project` family, from the project. */
  files?: string[];
}

/** From this weight on a face is bold. */
const BOLD_FROM = 600;

/**
 * A `.font(...)` argument is treated as a local project file when it ends in a
 * font extension; otherwise it is a system family name (e.g. "Arial").
 */
const FONT_FILE_RE = /\.(ttf|otf|ttc|woff2?|dfont)$/i;

/**
 * Fallback families for common names that may be absent on a given OS. The OS
 * matcher (fontconfig/CoreText/DirectWrite) would normally substitute these;
 * since the platform only lists files, we substitute ourselves.
 */
const FAMILY_ALIASES: Record<string, string[]> = {
  "arial": ["helvetica", "helvetica neue", "liberation sans", "arimo", "dejavu sans", "noto sans"],
  "helvetica": ["helvetica neue", "arial", "liberation sans", "arimo", "dejavu sans", "noto sans"],
  "times new roman": ["times", "liberation serif", "tinos", "dejavu serif", "noto serif"],
  "times": ["times new roman", "liberation serif", "tinos", "dejavu serif"],
  "courier new": ["courier", "liberation mono", "cousine", "dejavu sans mono", "noto sans mono"],
  "courier": ["courier new", "liberation mono", "dejavu sans mono"],
  "comic sans ms": ["comic neue", "dejavu sans"],
  "segoe ui": ["liberation sans", "dejavu sans", "noto sans", "arial"],
  "calibri": ["carlito", "liberation sans", "dejavu sans"],
  "cambria": ["caladea", "liberation serif", "dejavu serif"],
  "verdana": ["dejavu sans", "liberation sans", "noto sans"],
  "tahoma": ["dejavu sans", "liberation sans"],
};

/**
 * Preferred default families (in order) when no font is specified.
 */
const DEFAULT_FAMILIES = [
  "helvetica", "arial", "liberation sans", "dejavu sans", "noto sans",
  "segoe ui", "san francisco", "roboto",
];

/**
 * Resolves font names/paths to ready-to-use fontkit `Font` instances.
 *
 * `init()` enumerates system fonts (the platform's `fonts`) once per process and
 * builds a family -> variants index (via `fontkit`). `resolve()` is synchronous
 * so it can be called from `SceneObject.build()`; it requires `init()` to have
 * completed first, mirroring `getOC()` / `loadOC()`.
 *
 * The fonts a project carries ({@link ProjectFonts}) come before the
 * platform's and are not part of that index: they come and go while it stands.
 */
export class FontRegistry {
  private static index: Map<string, FontVariant[]> | null = null;
  private static displayNames = new Map<string, string>();
  private static allFiles: string[] = [];
  private static fontCache = new Map<string, Font | null>();

  static async init(): Promise<void> {
    if (this.index) {
      return;
    }
    const index = new Map<string, FontVariant[]>();
    let files: string[] = [];
    try {
      files = await platform.fonts.list();
    } catch (e) {
      console.warn("FontRegistry: failed to list system fonts:", (e as Error).message);
    }
    this.allFiles = files;

    for (const file of files) {
      try {
        for (const face of platform.fonts.describe?.(file) ?? FontFaces.in(platform.fonts.open(file)).map(FontFaces.describe)) {
          if (!face) {
            continue;
          }
          const key = FontFaces.key(face.family);
          if (!this.displayNames.has(key)) {
            this.displayNames.set(key, face.family);
          }
          const variant: FontVariant = { ...face, path: file };
          const list = index.get(key);
          if (list) {
            list.push(variant);
          } else {
            index.set(key, [variant]);
          }
        }
      } catch {
        // Skip unreadable / unsupported font files.
      }
    }

    this.index = index;
    info(`FontRegistry: indexed ${index.size} families from ${files.length} files`);
  }

  /**
   * Resolves a font request into a ready fontkit `Font`. A font file name is
   * read under `root` — an installed package's directory, the project for
   * null (see `AssetRoots`) — and a missing one throws, naming where it was
   * looked for. A family name is the package's or the project's own font when
   * one of their files has it, whatever else is installed. Otherwise it never
   * fails: it falls back through aliases -> default families -> any
   * available font ({@link noticeOf} says so), and only throws if the
   * machine has no usable fonts at all, or a font that is there does not come
   * ({@link FontFetchError}). Without a name the project's fonts are not looked
   * at: adding one changes no text that does not name it.
   */
  static resolve(opts: FontRequest): Font {
    const weight = opts.weight ?? 400;
    const italic = opts.italic ?? false;
    const name = opts.font?.trim();

    // 1. Local font file, detected by extension.
    if (this.isLocalFile(name)) {
      return this.loadLocalFile(name, opts.root ?? null);
    }

    const index = this.ensureInit();

    // 2. A family of the package or the project, then of the system (+ aliases).
    if (name) {
      const [own] = FontFaces.bestFirst(ProjectFonts.named(name, opts.root ?? null), weight, italic);
      if (own) {
        return own.font;
      }
      const font = this.openFirstRenderable(this.collectVariants(FontFaces.key(name), true), weight, italic);
      if (font) {
        return font;
      }
      console.warn(`FontRegistry: font "${name}" not usable; falling back to a default font.`);
    }

    // 3. Default family priority list.
    for (const fam of DEFAULT_FAMILIES) {
      const font = this.openFirstRenderable(this.collectVariants(fam, false), weight, italic);
      if (font) {
        return font;
      }
    }

    // 4. Any indexed family.
    const anyFamily = this.openFirstRenderable([...index.values()].flat(), weight, italic);
    if (anyFamily) {
      return anyFamily;
    }

    // 5. Any font file at all (index may be empty if name parsing failed).
    for (const file of this.allFiles) {
      const font = this.tryOpenFile(file);
      if (font) {
        return font;
      }
    }

    throw new Error(
      'No fonts available on this system. Install a font package, or specify a ' +
      'local font file, e.g. text(...).font("fonts/MyFont.ttf").',
    );
  }

  /**
   * Whether a `.font(...)` argument names a project font file (by its
   * extension) rather than a system family.
   */
  static isLocalFile(name: string | undefined): name is string {
    const trimmed = name?.trim();
    return !!trimmed && FONT_FILE_RE.test(trimmed);
  }

  /**
   * What the user is to know of `font`, the answer {@link resolve} gave to
   * `opts`: that it stands in for a family that is not there, or that the
   * project's own files of the family lack the bold or the italic asked for.
   * Null when it is what was asked for.
   */
  static noticeOf(opts: FontRequest, font: Font): string | null {
    const name = opts.font?.trim();
    if (!name || this.isLocalFile(name)) {
      return null;
    }
    if (FontFaces.key(font.familyName) !== FontFaces.key(name)) {
      return `There is no font "${name}" here that can be used, so the text is set in "${font.familyName}". `
        + `Put a font file of "${name}" in the project's ${ProjectFonts.FOLDER} folder to have its letters everywhere.`;
    }
    const face = ProjectFonts.named(name, opts.root ?? null).find((own) => own.font === font);
    const bold = (opts.weight ?? 400) >= BOLD_FROM;
    const italic = opts.italic ?? false;
    if (!face || ((face.weight >= BOLD_FROM) === bold && face.italic === italic)) {
      return null;
    }
    const asked = [bold ? "bold" : "", italic ? "italic" : ""].filter(Boolean).join(" ") || "regular";
    return `The project's files of the font "${face.family}" have no ${asked} face, so the text is set in the nearest there is (${face.path}).`;
  }

  /**
   * The on-disk identity under `root` (the project for null) of the files a
   * `.font(...)` argument names: a font file's own, or those of the package's
   * or the project's fonts of that family. They are noted as inputs of the
   * render being evaluated ({@link FileImport.diskStamp}); null for a family
   * neither has, or when fonts come from an asset provider. `text()` takes it
   * when `.font()` runs — every render, even one whose text build the scene
   * compare reuses — and compares it, so an edited, added or removed font file
   * rebuilds the text, and a share link carries the file.
   */
  static stamp(name: string, root: AssetRoot | null = null): string | null {
    return this.isLocalFile(name) ? FileImport.diskStamp([name], root) : ProjectFonts.stamp(name, root);
  }

  /**
   * Forget the project font files opened so far. A host that installs a
   * new project through an asset provider (a viewer opening another link)
   * calls it: the same path may now hold another font, and provider files
   * carry no on-disk identity to tell them apart.
   */
  static forgetLocalFiles(): void {
    ProjectFonts.forget();
    for (const key of [...this.fontCache.keys()]) {
      if (key.startsWith("file:")) {
        this.fontCache.delete(key);
      }
    }
  }

  /**
   * Display names of every indexed font family, sorted alphabetically.
   * Hidden system faces (macOS families starting with ".") are skipped —
   * they're substitution-only and not meant to be requested by name.
   * Requires `init()` to have completed, like `resolve()`.
   */
  static families(): string[] {
    this.ensureInit();
    return [...this.displayNames.values()]
      .filter((name) => !name.startsWith("."))
      .sort((a, b) => a.localeCompare(b));
  }

  /**
   * Every family to choose from: the project's, then the platform's others,
   * each by name. Requires `init()` to have completed, like `resolve()`.
   */
  static choices(): FontChoice[] {
    const own = new Map<string, FontChoice & { files: string[] }>();
    for (const { family, path } of ProjectFonts.under(null)) {
      const key = FontFaces.key(family);
      const choice = own.get(key) ?? { family, source: "project", files: [] };
      own.set(key, { ...choice, files: [...new Set([...choice.files, path])] });
    }
    const others = this.families().filter((family) => !own.has(FontFaces.key(family)));
    return [
      ...[...own.values()].sort((a, b) => a.family.localeCompare(b.family)),
      ...others.map((family): FontChoice => ({ family, source: platform.fonts.origin })),
    ];
  }

  private static ensureInit(): Map<string, FontVariant[]> {
    if (!this.index) {
      throw new Error("Fonts not initialized. Call FontRegistry.init() first.");
    }
    return this.index;
  }

  /** Collects a family's variants plus its alias families' variants, unsorted. */
  private static collectVariants(key: string, useAliases: boolean): FontVariant[] {
    const index = this.ensureInit();
    const out: FontVariant[] = [];
    const direct = index.get(key);
    if (direct) {
      out.push(...direct);
    }
    if (useAliases) {
      for (const alias of FAMILY_ALIASES[key] ?? []) {
        const list = index.get(FontFaces.key(alias));
        if (list) {
          out.push(...list);
        }
      }
    }
    return out;
  }

  /**
   * Sorts variants by italic match then nearest weight, and opens the first that
   * actually renders (skipping fonts that throw on outline access).
   */
  private static openFirstRenderable(list: FontVariant[], weight: number, italic: boolean): Font | null {
    for (const variant of FontFaces.bestFirst(list, weight, italic)) {
      const font = this.openVariant(variant);
      if (font) {
        return font;
      }
    }
    return null;
  }

  /** Opens and validates a variant; caches the result, including known-bad (null). */
  private static openVariant(variant: FontVariant): Font | null {
    const cacheKey = `${variant.path}|${variant.psName}`;
    const cached = this.fontCache.get(cacheKey);
    if (cached !== undefined) {
      return cached;
    }
    let font: Font | null = null;
    try {
      // Open the file, then pick the matching face out of a collection (.ttc)
      // ourselves.
      const list = FontFaces.in(platform.fonts.open(variant.path));
      const picked = list.find(f => f.postscriptName === variant.psName) ?? list[0];
      // Weight/italic come from face selection above; we never call fontkit
      // getVariation() — some fonts declare an fvar wght axis without the
      // variable outline tables and throw lazily at layout() time.
      font = picked && FontFaces.canRender(picked) ? picked : null;
    } catch (error) {
      if (error instanceof FontFetchError) {
        throw error;
      }
      font = null;
    }
    this.fontCache.set(cacheKey, font);
    return font;
  }

  /** All indexed system font family names (lowercased). Useful for tooling/tests. */
  static availableFamilies(): string[] {
    return [...this.ensureInit().keys()];
  }

  private static tryOpenFile(file: string): Font | null {
    try {
      const face = FontFaces.in(platform.fonts.open(file))[0];
      if (face?.familyName && FontFaces.canRender(face)) {
        return face;
      }
    } catch {
      // skip unreadable / unusable font file
    }
    return null;
  }

  /**
   * Opens a font file under `root` (the project for null), cached by its
   * root, its relative path and its on-disk identity: a file edited on disk
   * opens again, and the project's `fonts/Brand.ttf` and a package's never
   * share an entry — not even behind an asset provider, which gives no
   * on-disk identity. Resolving notes the file as an input of the render,
   * like {@link stamp}. A missing file is never looked for under
   * another root.
   */
  private static loadLocalFile(name: string, root: AssetRoot | null): Font {
    const relPath = FileImport.projectPath(name);
    const cacheKey = `file:${root?.dir ?? ""}|${relPath}|${FileImport.diskStamp([relPath], root) ?? ""}`;
    const cached = this.fontCache.get(cacheKey);
    if (cached) {
      return cached;
    }
    const bytes = FileImport.readAssetBytes(relPath, root);
    if (!bytes) {
      throw new Error(root
        ? AssetRoots.describeMissing('Font file not found', relPath, root, ".font(name, { from: 'project' })")
        : `Font file not found in project: ${relPath}`);
    }
    // The bytes as they are: fontkit 2 parses a plain Uint8Array (its types
    // still say Buffer), and a viewer's browser worker has no Buffer.
    const font = FontFaces.in(create(bytes as Buffer))[0];
    this.fontCache.set(cacheKey, font);
    return font;
  }
}
