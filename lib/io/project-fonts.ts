import { create } from "fontkit";
import type { Font } from "fontkit";
import type { FontFaceInfo } from "../platform/index.js";
import type { AssetRoot } from "./asset-roots.js";
import { FileImport } from "./file-import.js";
import { FontFaces } from "./font-faces.js";

/** A face of a font file the project carries. */
export interface ProjectFace extends FontFaceInfo {
  /** The file, by its path from the project: `fonts/Brand-Bold.ttf`. */
  path: string;
  font: Font;
}

/**
 * The fonts a project carries: the font files in its `fonts/` folder, each
 * known by the family it names itself, so `.font("Brand")` is the same
 * letters on every machine the project is opened on. An installed package
 * has its own, in its own `fonts/`.
 *
 * The folder is listed each time it is asked for, so a file added or taken
 * out is noticed by the next render. A file is read once for each state it
 * was in, and nothing else is kept.
 */
export class ProjectFonts {
  static readonly FOLDER = "fonts";

  private static readonly FILE_RE = /\.(ttf|otf|ttc|woff2?)$/i;

  private static readonly read = new Map<string, { stamp: string; faces: ProjectFace[] }>();

  /** Every face under `root` (the project for null), by path. A file that is no font, or one no text can be set in, has none. */
  static under(root: AssetRoot | null): ProjectFace[] {
    return FileImport.listAssets(ProjectFonts.FOLDER, root)
      .filter(({ path }) => ProjectFonts.FILE_RE.test(path))
      .flatMap(({ path, stamp }) => ProjectFonts.facesOf(path, stamp, root));
  }

  /** The faces of the family `name` for a call that reads under `root`: the package's own when it has the family, else the project's. */
  static named(name: string, root: AssetRoot | null): ProjectFace[] {
    return ProjectFonts.find(name, root).faces;
  }

  /**
   * The on-disk identity of what {@link named} answers, or null when that is
   * nothing. The render being evaluated is told that it depends on those
   * files, and on the folders looked in: a font that appears there later may
   * be the one the name means.
   */
  static stamp(name: string, root: AssetRoot | null): string | null {
    const { faces, looked } = ProjectFonts.find(name, root);
    looked.forEach((place) => FileImport.diskStamp([ProjectFonts.FOLDER], place));
    return faces.length === 0 ? null : FileImport.diskStamp([...new Set(faces.map(({ path }) => path))], looked.at(-1));
  }

  static forget(): void {
    ProjectFonts.read.clear();
  }

  private static find(name: string, root: AssetRoot | null): { faces: ProjectFace[]; looked: (AssetRoot | null)[] } {
    const wanted = FontFaces.key(name);
    const looked: (AssetRoot | null)[] = [];
    for (const place of root ? [root, null] : [null]) {
      looked.push(place);
      const faces = ProjectFonts.under(place).filter(({ family }) => FontFaces.key(family) === wanted);
      if (faces.length > 0) {
        return { faces, looked };
      }
    }
    return { faces: [], looked };
  }

  private static facesOf(path: string, stamp: string, root: AssetRoot | null): ProjectFace[] {
    const key = FileImport.assetKey(path, root);
    const known = ProjectFonts.read.get(key);
    if (known?.stamp === stamp) {
      return known.faces;
    }
    const faces = ProjectFonts.open(path, root);
    ProjectFonts.read.set(key, { stamp, faces });
    return faces;
  }

  /** Some fonts draw a letter and yet have layout tables fontkit cannot read, so no text can be set in them. */
  private static canLayOut(font: Font): boolean {
    try {
      font.layout("A");
      return true;
    } catch {
      return false;
    }
  }

  private static open(path: string, root: AssetRoot | null): ProjectFace[] {
    try {
      // As the registry opens a font file named by its path: fontkit's types say Buffer.
      return FontFaces.in(create(FileImport.readAssetBytes(path, root) as Buffer)).flatMap((font) => {
        const face = FontFaces.describe(font);
        return face && FontFaces.canRender(font) && ProjectFonts.canLayOut(font) ? [{ ...face, path, font }] : [];
      });
    } catch {
      return [];
    }
  }
}
