import { SceneObject } from "../../common/scene-object.js";
import { SheetFrames, SheetStyles, Sheets } from "../../io/drawing/index.js";
import type { DrawingBounds, DrawingStandard, SheetFormat, SheetSize, SheetStyle, SheetStyleOverrides, Vec2 } from "../../io/drawing/index.js";
import type { Obstacle, ObstacleKind } from "../../drafting/placement.js";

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
  /**
   * Values of the sheet's style stated here instead of taken from its
   * standard: `widths` (`wide`, `narrow`), `text` (`font`, `height`) and
   * `dimension` — `textHeight`, `arrowLength`, `arrowWidth`,
   * `extensionGap`, `extensionOvershoot`, `textGap`, `offset`, `spacing`,
   * `text` (`'aligned'` | `'horizontal'`), `decimalSeparator` (`'.'` |
   * `','`), `centerlineOvershoot`, `centerMarkSize`, `leaderLanding` — and
   * `section`: `cuttingLine`, `cuttingWidth`, `endLength`, `overshoot`,
   * `arrows` (`'toward'` | `'away'`), `arrowShaft`, `arrowLength`,
   * `arrowWidth`, `letterHeight`, `labelGap`, `hatchAngle`, `hatchSpacing`.
   * Lengths are millimetres of paper.
   *
   *     sheet('A3', { standard: 'iso', style: { dimension: { textHeight: 5, decimalSeparator: '.' } } });
   */
  style?: SheetStyleOverrides;
};

/**
 * What a box of the paper was taken by (`ObstacleKind`): a view's outline
 * (`'view'`), a text — a value, a letter, a label, a note (`'text'`) —, a
 * dimension line, a leader, a cutting line or a detail's boundary
 * (`'line'`), or an extension line or a centerline (`'extension'`), which
 * a value or a note keeps off, and another dimension line may cross.
 */
export type TakenBy = ObstacleKind;

/** A center mark on a sheet: where it is, and how far each of its arms reaches from there; millimetres of paper. */
export type PlacedCenterMark = { at: Vec2; reach: number };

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
  private readonly overrides: SheetStyleOverrides | null;
  /** The boxes of the paper this render's views and annotations have taken so far, in the order they were placed. */
  private taken: Obstacle[] = [];
  /** Whether the placement pass has run over what the sheet's statements built (`SheetPlacement.settle`). */
  private settled = false;
  /** The center marks drawn so far in this render: a view's own, and the ones a statement drew. */
  private readonly centerMarks: PlacedCenterMark[] = [];
  /** The centerlines drawn so far in this render, each from end to end. */
  private readonly centerlines: [Vec2, Vec2][] = [];

  constructor(size: unknown, options: unknown) {
    super();
    let problem: string | null = null;
    let format: SheetFormat | null = FALLBACK_FORMAT;
    let paper: SheetSize = Sheets.size(FALLBACK_FORMAT);
    let standard: SheetStandard = 'iso';
    let orientation: SheetOrientation = 'landscape';
    let overrides: SheetStyleOverrides | null = null;
    try {
      const read = SheetObject.read(size, options);
      ({ format, paper, standard, orientation } = read);
      const style = (options as { style?: unknown } | undefined)?.style;
      if (style !== undefined) {
        if (style === null || typeof style !== 'object' || Array.isArray(style)) {
          throw new Error("sheet(): style is an object of the values to state, e.g. { dimension: { textHeight: 5 } }.");
        }
        try {
          SheetStyles.withOverrides(SheetStyles.preset(standard, paper), style as SheetStyleOverrides);
        } catch (error) {
          throw new Error(`sheet(): ${(error as Error).message}`);
        }
        overrides = style as SheetStyleOverrides;
      }
    } catch (error) {
      problem = (error as Error).message;
    }
    this.overrides = overrides;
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
   * What the sheet is drawn with: its standard's style for its paper, with
   * the values its statement states put over it. A new object each time.
   */
  getStyle(): SheetStyle {
    const style = { ...SheetStyles.preset(this.sheetStandard, this.paper), projection: this.getProjection() };
    return this.overrides ? SheetStyles.withOverrides(style, this.overrides) : style;
  }

  /**
   * Note a box of the paper as taken — a view's outline, a value, a label —
   * so that what is placed by no one stands clear of it. `owner` is the
   * view whose outline it is, or the view the thing is written about.
   * `disc`: the box is that of a circle and what it encloses.
   */
  occupy(box: DrawingBounds, by: TakenBy = 'text', owner: unknown = null, disc?: { center: Vec2; radius: number }): void {
    this.taken.push({ min: { ...box.min }, max: { ...box.max }, kind: by, owner, ...(disc ? { disc: { center: { ...disc.center }, radius: disc.radius } } : {}) });
    this.settled = false;
  }

  /** Note a stroke from `a` to `b` as taken: a dimension line, a leader, a cutting line (`'line'`), or an extension line or a centerline (`'extension'`). */
  occupyLine(a: Vec2, b: Vec2, by: 'line' | 'extension', owner: unknown = null): void {
    this.taken.push({
      min: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) },
      max: { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) },
      kind: by,
      owner,
      segment: [{ ...a }, { ...b }],
    });
    this.settled = false;
  }

  /** What {@link occupy} and {@link occupyLine} were told so far. */
  getOccupied(): readonly Obstacle[] {
    return this.taken;
  }

  /** Forget what was noted as taken: the placement pass notes it again, in its own order. */
  clearOccupied(): void {
    this.taken = [];
  }

  /** Whether the placement pass ran since anything on the sheet last built. */
  isSettled(): boolean {
    return this.settled;
  }

  markSettled(): void {
    this.settled = true;
  }

  /** The sheet's frame as a box of the paper: what is placed by no one stays inside the border. */
  getFrameBox(): DrawingBounds {
    return SheetFrames.frame(this.paper, this.sheetStandard);
  }

  /** Note a center mark as drawn, so that a dimension to its middle starts its extension line where the mark's arm ends. */
  addCenterMark(mark: PlacedCenterMark): void {
    if (!this.centerMarks.some((known) => Math.hypot(known.at.x - mark.at.x, known.at.y - mark.at.y) < 1e-9 && known.reach === mark.reach)) {
      this.centerMarks.push({ at: { ...mark.at }, reach: mark.reach });
    }
  }

  /** Note a centerline as drawn, from end to end, so that a dimension to the axis it is drawn along starts where the centerline ends. */
  addCenterline(from: Vec2, to: Vec2): void {
    const same = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-9;
    if (!this.centerlines.some(([a, b]) => same(a, from) && same(b, to))) {
      this.centerlines.push([{ ...from }, { ...to }]);
    }
  }

  /** The centerline drawn so far in this render that runs through both `a` and `b`, or null. */
  centerlineAlong(a: Vec2, b: Vec2): [Vec2, Vec2] | null {
    const on = (point: Vec2, [from, to]: [Vec2, Vec2]) => {
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      if (length === 0) {
        return false;
      }
      const t = ((point.x - from.x) * (to.x - from.x) + (point.y - from.y) * (to.y - from.y)) / (length * length);
      const off = Math.abs((point.x - from.x) * (to.y - from.y) - (point.y - from.y) * (to.x - from.x)) / length;
      return off < 1e-6 && t > -1e-9 && t < 1 + 1e-9;
    };
    return this.centerlines.find((line) => on(a, line) && on(b, line)) ?? null;
  }

  /** The center mark drawn at `point` in this render, or null. */
  centerMarkAt(point: Vec2): PlacedCenterMark | null {
    // Two marks at one place — a view's own and one a statement drew — are drawn as one: the one that reaches further.
    const here = this.centerMarks.filter((mark) => Math.hypot(mark.at.x - point.x, mark.at.y - point.y) < 1e-6);
    return here.length === 0 ? null : here.reduce((widest, mark) => (mark.reach > widest.reach ? mark : widest));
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
      ...(this.overrides ? { style: this.overrides } : {}),
    };
  }
}
