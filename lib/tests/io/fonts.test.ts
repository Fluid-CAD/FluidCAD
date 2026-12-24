import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "fs";
import * as os from "os";
import { dirname, join } from "path";
import { create, type Font } from "fontkit";
import { setupOC, render } from "../setup.js";
import { getSceneManager } from "../../scene-manager.js";
import sketch from "../../core/sketch.js";
import { text } from "../../core/2d/index.js";
import { BrowserEngineHost } from "../../browser/index.js";
import { Text } from "../../features/2d/text.js";
import { AssetRoots } from "../../io/asset-roots.js";
import { setAssetProvider } from "../../io/file-import.js";
import { FontRegistry } from "../../io/font-registry.js";
import { FontFetchError, installPlatform, type FontFaceInfo, type FontSource } from "../../platform/index.js";
import { nodePlatform } from "../../platform/node.js";
import { getBoundingBoxOfShapes } from "../utils.js";
import { renamedFont } from "../helpers/font-files.js";

// The fonts a text can be set in: the project's own files, by the family
// they name themselves, before those of the machine or, in a browser, of the
// site; and what is said when the one asked for is not there.

const MONO = renamedFont("LiberationMono-Regular.ttf", "Homestead1");
const MONO_BOLD = renamedFont("LiberationMono-Bold.ttf", "Homestead1");
const SANS = renamedFont("LiberationSans-Regular.ttf", "Homestead1");
const BRAND = "Homestead1 Mono";

/** The registry's list of the platform's fonts, put aside while a test has fonts of its own. */
class PlatformFonts {
  private static readonly KEPT = ["index", "displayNames", "allFiles", "fontCache"] as const;
  private readonly registry = FontRegistry as unknown as Record<string, unknown>;
  private readonly before = Object.fromEntries(PlatformFonts.KEPT.map((name) => [name, this.registry[name]]));

  async use(fonts: FontSource): Promise<void> {
    Object.assign(this.registry, { index: null, displayNames: new Map(), allFiles: [], fontCache: new Map() });
    installPlatform({ ...nodePlatform, fonts });
    await FontRegistry.init();
  }

  restore(): void {
    installPlatform(nodePlatform);
    Object.assign(this.registry, this.before);
  }
}

/** The site's fonts as the browser's worker has them: known without being opened. */
class SiteFonts implements FontSource {
  readonly origin = "bundled";
  readonly opened: string[] = [];
  /** The files the server does not give now. */
  readonly missing = new Set<string>();

  private static readonly FACES: Record<string, FontFaceInfo> = {
    "LiberationMono-Regular.ttf": { family: "Liberation Mono", psName: "LiberationMono", weight: 400, italic: false },
    "LiberationSans-Bold.ttf": { family: "Liberation Sans", psName: "LiberationSans-Bold", weight: 700, italic: false },
    "LiberationSans-Regular.ttf": { family: "Liberation Sans", psName: "LiberationSans", weight: 400, italic: false },
  };

  async list(): Promise<string[]> {
    return Object.keys(SiteFonts.FACES);
  }

  describe(path: string): FontFaceInfo[] {
    return [SiteFonts.FACES[path]];
  }

  open(path: string): Font {
    this.opened.push(path);
    if (this.missing.has(path)) {
      throw new FontFetchError(`${path} did not come`);
    }
    return create(fs.readFileSync(join(import.meta.dirname, "../../../web/fonts/liberation", path))) as Font;
  }
}

describe("the fonts of a text", () => {
  setupOC();

  let scratch: string;
  let project: string;
  let previousRoot: string;
  let clock = Date.now();
  const platformFonts = new PlatformFonts();
  let site: SiteFonts;

  /** Writes a font file, its time moved on so that a rewrite in the same tick is a change. */
  const place = (path: string, content: Uint8Array, under = project) => {
    const file = join(under, path);
    fs.mkdirSync(dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    clock += 1000;
    fs.utimesSync(file, new Date(clock), new Date(clock));
  };
  const lettered = (font?: string, build: (made: Text) => Text = (made) => made) => {
    getSceneManager().startScene();
    let made!: Text;
    sketch("xy", () => {
      made = build(text("iiiii").size(10) as Text);
      if (font) {
        made.font(font);
      }
    });
    render();
    return made;
  };
  const widthOf = (made: Text) => getBoundingBoxOfShapes(made.getShapes()).maxX;

  beforeAll(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  beforeEach(async () => {
    scratch = fs.mkdtempSync(join(fs.realpathSync(os.tmpdir()), "fluidcad-fonts-"));
    project = join(scratch, "project");
    fs.mkdirSync(project);
    previousRoot = getSceneManager().rootPath;
    getSceneManager().rootPath = project;
    setAssetProvider(null);
    site = new SiteFonts();
    await platformFonts.use(site);
  });

  afterEach(() => {
    platformFonts.restore();
    setAssetProvider(null);
    FontRegistry.forgetLocalFiles();
    getSceneManager().rootPath = previousRoot;
    fs.rmSync(scratch, { recursive: true, force: true });
  });

  describe("of the platform", () => {
    it("are opened when a text is first set in them, once, where the platform says what is in them", () => {
      expect(site.opened).toEqual([]);
      expect(FontRegistry.choices()).toEqual([{ family: "Liberation Mono", source: "bundled" }, { family: "Liberation Sans", source: "bundled" }]);
      expect(site.opened).toEqual([]);
      lettered();
      lettered();
      expect(site.opened).toEqual(["LiberationSans-Regular.ttf"]);
      expect(lettered("Liberation Mono").getWarnings()).toEqual([]);
      expect(site.opened).toEqual(["LiberationSans-Regular.ttf", "LiberationMono-Regular.ttf"]);
    });

    it("have no stand-in when one does not come, and are asked for again by the next render", () => {
      site.missing.add("LiberationMono-Regular.ttf");
      const failed = lettered("Liberation Mono");
      expect(failed.getError()).toContain("LiberationMono-Regular.ttf did not come");
      expect(failed.getShapes()).toEqual([]);
      // The scene compare must not hand the failure on to the next render.
      expect(new Text("iiiii").size(10).font("Liberation Mono").compareTo(failed)).toBe(false);
      site.missing.clear();
      expect(lettered("Liberation Mono").getError()).toBeFalsy();
    });
  });

  describe("that is not there", () => {
    it("are stood in for, and the text says by which", () => {
      const made = lettered(BRAND);
      expect(made.getError()).toBeFalsy();
      expect(widthOf(made)).toBeCloseTo(widthOf(lettered()), 9);
      expect(made.getWarnings()).toEqual([
        `There is no font "${BRAND}" here that can be used, so the text is set in "Liberation Sans". `
        + `Put a font file of "${BRAND}" in the project's fonts folder to have its letters everywhere.`,
      ]);
    });

    it("are not spoken of for a text that names none", () => {
      expect(lettered().getWarnings()).toEqual([]);
    });
  });

  describe("of the project", () => {
    it("are found by the family in the file, however it is spelled, before the platform's", () => {
      place("fonts/any-name.ttf", MONO);
      place("fonts/deeper/sans.ttf", SANS);
      const made = lettered(` ${BRAND.toUpperCase()} `);
      expect(made.getWarnings()).toEqual([]);
      expect(widthOf(made)).toBeCloseTo(widthOf(lettered("Liberation Mono")), 9);
      expect(FontRegistry.choices()).toEqual([
        { family: BRAND, source: "project", files: ["fonts/any-name.ttf"] },
        { family: "Homestead1 Sans", source: "project", files: ["fonts/deeper/sans.ttf"] },
        { family: "Liberation Mono", source: "bundled" }, { family: "Liberation Sans", source: "bundled" },
      ]);
    });

    it("answer for a family of the platform's too, which is listed once", () => {
      const own = fs.readFileSync(join(import.meta.dirname, "../../../web/fonts/liberation/LiberationSans-Bold.ttf"));
      place("fonts/sans.ttf", own);
      expect(FontRegistry.resolve({ font: "Liberation Sans" }).postscriptName).toBe("LiberationSans-Bold");
      expect(FontRegistry.choices().filter(({ family }) => family === "Liberation Sans")).toEqual([{ family: "Liberation Sans", source: "project", files: ["fonts/sans.ttf"] }]);
    });

    it("change no text that names no font", () => {
      const before = widthOf(lettered());
      place("fonts/brand.ttf", MONO);
      expect(widthOf(lettered())).toBe(before);
      expect(getSceneManager().getRenderInputs()).toEqual([]);
    });

    it("are noticed when they come, change and go, and are the same letters each time", () => {
      const inputs = () => getSceneManager().getRenderInputs().map((file) => file.slice(project.length + 1)).sort();
      const standIn = lettered(BRAND);
      expect(inputs()).toEqual(["fonts"]);
      place("fonts/brand.ttf", MONO);
      const set = lettered(BRAND);
      expect(inputs()).toEqual(["fonts", "fonts/brand.ttf"]);
      expect(set.compareTo(standIn)).toBe(false);
      expect(widthOf(set)).toBeGreaterThan(widthOf(standIn) * 1.5);
      const again = lettered(BRAND);
      expect(again.compareTo(set)).toBe(true);
      expect(widthOf(again)).toBe(widthOf(set));

      place("fonts/brand.ttf", MONO);
      expect(lettered(BRAND).compareTo(set)).toBe(false);
      fs.rmSync(join(project, "fonts/brand.ttf"));
      const gone = lettered(BRAND);
      expect(gone.compareTo(again)).toBe(false);
      expect(widthOf(gone)).toBe(widthOf(standIn));
      expect(gone.getWarnings()).toHaveLength(1);
    });

    it("are taken in the face nearest to the one asked for, which is said when it is another", () => {
      place("fonts/regular.ttf", MONO);
      const bold = (made: Text) => made.weight("bold") as Text;
      expect(lettered(BRAND, bold).getWarnings()).toEqual([
        `The project's files of the font "${BRAND}" have no bold face, so the text is set in the nearest there is (fonts/regular.ttf).`,
      ]);
      place("fonts/bold.ttf", MONO_BOLD);
      expect(lettered(BRAND, bold).getWarnings()).toEqual([]);
      expect(FontRegistry.resolve({ font: BRAND, weight: 700 }).postscriptName).toBe("Homestead1Mono-Bold");
      expect(FontRegistry.resolve({ font: BRAND }).postscriptName).toBe("Homestead1Mono");
    });

    it("are not files that hold no font, whatever they are called", () => {
      place("fonts/letter.ttf", new TextEncoder().encode("Dear reader"));
      place("fonts/OFL.txt", MONO);
      expect(FontRegistry.choices().filter(({ source }) => source === "project")).toEqual([]);
    });

    it("are not fonts that draw their letters and yet cannot be laid out, so no text fails on one", () => {
      // As fontkit does of Adwaita Mono, whose tables of substitutions it cannot read.
      const fonts = Object.getPrototypeOf(create(Buffer.from(MONO))) as Font;
      const layout = fonts.layout;
      const broken = vi.spyOn(fonts, "layout").mockImplementation(function (this: Font, ...asked) {
        if (this.familyName === BRAND) {
          throw new Error("Not a fixed size");
        }
        return layout.apply(this, asked);
      });
      place("fonts/broken.ttf", MONO);
      const made = lettered(BRAND);
      expect(made.getError()).toBeFalsy();
      expect(made.getWarnings()).toHaveLength(1);
      expect(FontRegistry.choices().filter(({ source }) => source === "project")).toEqual([]);
      broken.mockRestore();
    });

    it("come after an installed package's own, for a call the package makes", () => {
      const own = join(scratch, "package");
      place("fonts/brand.ttf", SANS, own);
      place("fonts/brand.ttf", MONO);
      const root = { dir: own, key: "packages/@acme/kit/1.0.0/", label: "@acme/kit@1.0.0" };
      expect(FontRegistry.resolve({ font: "Homestead1 Sans", root }).postscriptName).toBe("Homestead1Sans");
      expect(FontRegistry.resolve({ font: BRAND, root }).postscriptName).toBe("Homestead1Mono");
      // The package's is its own: the project does not see it.
      expect(FontRegistry.resolve({ font: "Homestead1 Sans" }).familyName).toBe("Liberation Sans");
      expect(AssetRoots.forCall("project")).toBeNull();
    });
  });

  it("are found in the files a viewer was given, which are the next project's once it is there", async () => {
    const host = new BrowserEngineHost();
    await host.init();
    host.setProject({ "a.part.js": "", "fonts/brand.ttf": MONO }, "a.part.js");
    expect(FontRegistry.resolve({ font: BRAND }).familyName).toBe(BRAND);
    host.setProject({ "a.part.js": "", "fonts/brand.ttf": SANS }, "a.part.js");
    expect(FontRegistry.choices().filter(({ source }) => source === "project").map(({ family }) => family)).toEqual(["Homestead1 Sans"]);
  });
});
