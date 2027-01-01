import { SceneObject } from "../../common/scene-object.js";
import { Sheets } from "../../io/drawing/index.js";
import type { DrawingBounds, DrawingStandard, SheetFormat, SheetSize } from "../../io/drawing/index.js";

/** The conventions a sheet follows: ISO's, or the American ones (ASME Y14) — `DrawingStandard`, as the sheet's style and frame name them. */
export type SheetStandard = DrawingStandard;

/**
 * How the views of a part are laid out around its front view. First angle:
 * each view is drawn on the far side of the front view from where the
 * viewer stands, so the view from above sits below. Third angle: on the
 * near side, so the view from above sits above.
 */
export type SheetProjection = 'first' | 'third';

export type SheetOrientation = 'landscape' | 'portrait';

/** What `sheet()` takes after the size. */
export type SheetOptions = {
  /**
   * The conventions the sheet follows, which fix its projection: `'iso'` is
   * first angle, `'asme'` third angle; `'ansi'` is read as `'asme'`. Left
   * out: `'asme'` for the American sizes `'A'` to `'E'`, `'iso'` for every
   * other.
   */
  standard?: SheetStandard | 'ansi';
  /** The paper lying (`'landscape'`, the default) or standing. Not for a size given in millimetres, which is already one or the other. */
  orientation?: SheetOrientation;
};

/** A sheet's paper as its statement gave it: a named format, or its width and height in millimetres. */
export type SheetPaper = SheetFormat | SheetSize;

/** The paper a sheet falls back to when its statement names none that exists, so that its views still show. */
const FALLBACK_FORMAT: SheetFormat = 'A3';

const AMERICAN_FORMATS: readonly string[] = ['A', 'B', 'C', 'D', 'E'];

/**
 * One sheet of a drawing: `sheet('A3', { standard: 'iso' })`. A row of the
 * timeline and the container of the views written after it, up to the next
 * `sheet()`. It builds nothing itself — its paper, standard and projection
 * are read by its views and by the scene that puts the drawing together
 * (`DrawingScene.getDrawing`).
 *
 * A size or an option the statement got wrong is the row's build error and
 * the sheet falls back to a lying A3, ISO, so the rest of the drawing still
 * renders.
 */
export class SheetObject extends SceneObject {
  private readonly format: SheetFormat | null;
  private readonly paper: SheetSize;
  private readonly sheetStandard: SheetStandard;
  private readonly paperOrientation: SheetOrientation;
  /** The boxes of the paper this render's views and dimensions have taken so far, in the order they built. */
  private readonly taken: DrawingBounds[] = [];

  constructor(size: unknown, options: unknown) {
    super();
    let problem: string | null = null;
    let format: SheetFormat | null = FALLBACK_FORMAT;
    let paper: SheetSize = Sheets.size(FALLBACK_FORMAT);
    let standard: SheetStandard = 'iso';
    let orientation: SheetOrientation = 'landscape';
    try {
      const read = SheetObject.read(size, options);
      ({ format, paper, standard, orientation } = read);
    } catch (error) {
      problem = (error as Error).message;
    }
    this.format = format;
    this.paper = paper;
    this.sheetStandard = standard;
    this.paperOrientation = orientation;
    if (problem !== null) {
      this.refuse(problem);
    }
  }

  /** The statement's arguments as a sheet keeps them; throws, with what to write instead, for ones it cannot use. */
  private static read(size: unknown, options: unknown): {
    format: SheetFormat | null; paper: SheetSize; standard: SheetStandard; orientation: SheetOrientation;
  } {
    if (options !== undefined && (options === null || typeof options !== 'object' || Array.isArray(options))) {
      throw new Error("sheet(): the second argument is the sheet's options, e.g. sheet('A3', { standard: 'iso' }).");
    }
    const given = (options ?? {}) as { standard?: unknown; orientation?: unknown };
    if (given.orientation !== undefined && given.orientation !== 'landscape' && given.orientation !== 'portrait') {
      throw new Error(`sheet(): orientation is 'landscape' or 'portrait', got ${JSON.stringify(given.orientation)}.`);
    }
    if (given.standard !== undefined && given.standard !== 'iso' && given.standard !== 'ansi' && given.standard !== 'asme') {
      throw new Error(`sheet(): standard is 'iso' or 'asme', got ${JSON.stringify(given.standard)}.`);
    }
    const orientation = (given.orientation ?? 'landscape') as SheetOrientation;

    if (typeof size === 'string') {
      let paper: SheetSize;
      try {
        paper = Sheets.size(size as SheetFormat, orientation);
      } catch {
        throw new Error(
          `sheet(): unknown sheet size ${JSON.stringify(size)} — use 'A0' to 'A4', 'A' to 'E', or { width, height } in millimetres.`,
        );
      }
      const standard: SheetStandard = given.standard === undefined
        ? (AMERICAN_FORMATS.includes(size) ? 'asme' : 'iso')
        : (given.standard === 'iso' ? 'iso' : 'asme');
      return { format: size as SheetFormat, paper, standard, orientation };
    }

    const custom = size as { width?: unknown; height?: unknown } | null;
    if (!custom || typeof custom !== 'object' || typeof custom.width !== 'number' || typeof custom.height !== 'number'
      || !Number.isFinite(custom.width) || !Number.isFinite(custom.height) || custom.width <= 0 || custom.height <= 0) {
      throw new Error("sheet(): the first argument is the sheet's size — 'A3', or { width, height } in millimetres.");
    }
    if (given.orientation !== undefined) {
      throw new Error("sheet(): a size given as { width, height } is already lying or standing — leave orientation out.");
    }
    return {
      format: null,
      paper: { width: custom.width, height: custom.height },
      standard: given.standard === undefined || given.standard === 'iso' ? 'iso' : 'asme',
      orientation: custom.width >= custom.height ? 'landscape' : 'portrait',
    };
  }

  /** The named format, or null for a size given in millimetres. */
  getFormat(): SheetFormat | null {
    return this.format;
  }

  /** The paper as it is read, in millimetres. */
  getSize(): SheetSize {
    return { ...this.paper };
  }

  getStandard(): SheetStandard {
    return this.sheetStandard;
  }

  getOrientation(): SheetOrientation {
    return this.paperOrientation;
  }

  /** First angle for an ISO sheet, third angle for an American one. */
  getProjection(): SheetProjection {
    return this.sheetStandard === 'iso' ? 'first' : 'third';
  }

  /**
   * Note a box of the paper as taken — a view's outline, a dimension's line
   * and value — so that a dimension placed by no one stands clear of it.
   */
  occupy(box: DrawingBounds): void {
    this.taken.push({ min: { ...box.min }, max: { ...box.max } });
  }

  /** What {@link occupy} was told so far in this render. */
  getOccupied(): readonly DrawingBounds[] {
    return this.taken;
  }

  override isContainer(): boolean {
    return true;
  }

  build(): void {}

  /** A sheet is never taken over from the render before: it holds nothing worth keeping, and its views decide for themselves. */
  override compareTo(_other: SceneObject): boolean {
    return false;
  }

  getType(): string {
    return 'sheet';
  }

  /** A sheet is numbered by its place in the drawing: an unnamed second sheet is "Sheet 2" after a named first. */
  override numbersByPosition(): boolean {
    return true;
  }

  serialize() {
    return {
      format: this.format,
      size: this.getSize(),
      standard: this.sheetStandard,
      orientation: this.paperOrientation,
      projection: this.getProjection(),
    };
  }
}
