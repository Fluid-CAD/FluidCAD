import { readFileSync, readdirSync } from "fs";
import { join } from "path";
import { create, type Font } from "fontkit";
import { FontRegistry } from "../../../io/font-registry.js";
import { FontFaces } from "../../../io/font-faces.js";
import { installPlatform, type FontSource } from "../../../platform/index.js";
import { nodePlatform } from "../../../platform/node.js";

// The fonts a browser build ships (`web/fonts/liberation`) as the only
// fonts there are, for a test whose numbers come from a font: whatever is
// installed on the machine that runs it, the letters are these.

const FOLDER = join(import.meta.dirname, "../../../../web/fonts/liberation");

/** The site's font files, or the ones named, as a platform's fonts. */
function source(files: readonly string[]): FontSource {
  return {
    origin: "bundled",
    list: async () => [...files],
    open: (path) => create(readFileSync(join(FOLDER, path))) as Font,
  };
}

/** The registry's list of the platform's fonts, put aside while a test has fonts of its own. */
export class SiteFonts {
  private static readonly KEPT = ["index", "displayNames", "allFiles", "fontCache"] as const;
  private readonly registry = FontRegistry as unknown as Record<string, unknown>;
  private before: Record<string, unknown> | null = null;

  /** Makes the site's fonts — or only `files` of them — the platform's. */
  async use(files: readonly string[] = readdirSync(FOLDER).filter((file) => file.endsWith(".ttf")).sort()): Promise<void> {
    this.before ??= Object.fromEntries(SiteFonts.KEPT.map((name) => [name, this.registry[name]]));
    Object.assign(this.registry, { index: null, displayNames: new Map(), allFiles: [], fontCache: new Map() });
    installPlatform({ ...nodePlatform, fonts: source(files) });
    await FontRegistry.init();
  }

  /** Gives the machine's fonts back. */
  restore(): void {
    installPlatform(nodePlatform);
    if (this.before) {
      Object.assign(this.registry, this.before);
      this.before = null;
    }
  }

  /** A font of the site by its file name, opened by fontkit alone: what a measure is checked against. */
  static open(file: string): Font {
    return FontFaces.in(create(readFileSync(join(FOLDER, file))))[0];
  }
}
