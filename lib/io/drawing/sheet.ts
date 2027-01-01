import { MM_PER_UNIT } from "../../units/units.js";
import type { Curve2D, Drawing2D, DrawingBounds, Vec2 } from "./drawing.js";
import { Curves } from "./drawing.js";
import { DrawingViews } from "./views.js";
import type { DrawingView, DrawingViewName } from "./views.js";
import type { SheetLineType, SheetStyle, TangentEdgeMode, WidthClass } from "./sheet-style.js";
import type { ClipShape } from "./clip.js";

// The sheets of a technical drawing, beside `Drawing2D`: paper, and the
// model views placed on it. Plain data like the drawing itself — no kernel,
// no class instance — so a sheet crosses a WebSocket or a worker's
// MessagePort as JSON and the writers run wherever it lands.
//
// A sheet has entities of its own beside its views, in paper millimetres:
// curves and text, each on a layer, a curve with a width class
// (`sheet-style.ts`). The border and the title block are made of them
// (`sheet-frame.ts`); text is measured by `sheet-text.ts`.
//
// A dimension is made of the same entities — its lines and arcs as curves,
// its arrowheads as fills, its value as a text — on the layer
// {@link DIMENSION_LAYER}, each with its row as `source`. So are
// centerlines and center marks ({@link CENTERLINE_LAYER}; a view's own have
// the view's row as `source`) and notes with their leaders
// ({@link NOTE_LAYER}).
//
// A section view's hatch is one more kind of entity ({@link SheetHatch},
// on {@link HATCH_LAYER}): the area and the pattern, which each writer
// draws as lines (`Hatches.lines`). The cutting line of a section, the
// circle of a detail and their letters and labels are curves, fills and
// text on {@link SECTION_LAYER}, each with its view's row as `source`.

/** A point or a direction of the model, as JSON keeps it. */
export type Vec3 = [number, number, number];

/** The paper, in millimetres, as it is read: a landscape A3 is 420 wide and 297 high. */
export type SheetSize = { width: number; height: number };

/**
 * The sheets a drawing is made on, by name: the ISO 216 ones, `A0` the
 * largest, and the American ones, `A` (8.5 × 11 in, letter) to `E`
 * (34 × 44 in).
 */
export type SheetFormat = 'A0' | 'A1' | 'A2' | 'A3' | 'A4' | 'A' | 'B' | 'C' | 'D' | 'E';

/**
 * A view's scale as the ratio a drawing states: `paper` on the sheet stands
 * for `model` of the part. `{ paper: 1, model: 2 }` is 1:2, half size;
 * `{ paper: 2, model: 1 }` is 2:1, twice the size. The ratio is of true
 * lengths, whatever unit the model is in: at 1:1 an edge one inch long is
 * 25.4 mm on the paper.
 */
export type ViewScale = { paper: number; model: number };

/**
 * Where a view looks from, as plain numbers: the frame its drawing is in.
 * `x` is the model direction drawn to the right, `y` the one drawn up,
 * `normal` points at the viewer, and `origin` is the model point at the
 * drawing's (0, 0) — the model's own origin for every named view and every
 * direction. A drawing point (u, v) is the model point
 * `origin + u·x + v·y`, anywhere along `normal`. `name` when the view is a
 * named one.
 */
export type ViewFrame = { name?: DrawingViewName; origin: Vec3; x: Vec3; y: Vec3; normal: Vec3 };

/**
 * One view placed on a sheet.
 *
 * The drawing stays in the view's own coordinates — model lengths, the
 * model's unit, the frame of `view` — so moving the view or changing its
 * scale changes two numbers here and never the curves: nothing is projected
 * again. A point p of the drawing is on the paper at
 * `at + factor · p`, with `factor` the paper millimetres one model unit is
 * drawn as (`Sheets.factor`).
 */
export interface SheetView {
  /**
   * The row of the drawing's source this view is: opaque here, carried to
   * every written element so that a pick on the page finds the code.
   */
  id: string;
  /** The frame `drawing` is in. */
  view: ViewFrame;
  /** The view at model size, as `DrawingExport.fromView` makes it. */
  drawing: Drawing2D;
  /**
   * Where the drawing's (0, 0) — the model's origin, seen in this view —
   * is on the sheet, in paper millimetres from the bottom-left corner, Y
   * up. The origin rather than the middle of the view, because the origin
   * holds still: a view neither shifts when the part grows on one side nor
   * when its scale changes, and two views of one model line up exactly when
   * they share a coordinate (a top view under a front view has its X). To
   * place a view by its middle, ask `Sheets.centred` for the `at` that
   * does.
   */
  at: Vec2;
  scale: ViewScale;
  /**
   * How the smooth joins between faces are drawn, when the drawing has
   * them: `'solid'` (the default), `'phantom'` or not at all (`'hidden'`).
   * The curves stay in `drawing` whichever it is: changing it projects
   * nothing again.
   */
  tangentEdges?: TangentEdgeMode;
  /**
   * The strips a broken view leaves out ({@link ViewBreak}). The drawing
   * stays at model size, less what lay in the strips; the two sides of
   * each are drawn closer together, so a point of the drawing is on the
   * paper where `Sheets.toPaper` says — no longer `at + factor · p` beyond
   * the first break.
   */
  breaks?: ViewBreak[];
}

/**
 * One break of a view: the strip of its drawing between `from` and `to`
 * along `axis` (the view's own coordinates, model lengths) is not drawn,
 * and the two sides are closed up to `gap` millimetres of paper.
 */
export type ViewBreak = { axis: 'x' | 'y'; from: number; to: number; gap: number };

/** What `Sheets` needs of a view to say where its points are on the paper. */
type Mapped = Pick<SheetView, 'drawing' | 'scale' | 'at' | 'breaks'>;

/**
 * A curve of the sheet itself — a line of the border, of the title block —
 * in paper millimetres, origin bottom-left, Y up.
 */
export type SheetCurve = {
  kind: 'curve';
  /** What it is part of — `border`, `title-block` — any name; a written page groups a sheet's entities by it. */
  layer: string;
  /** Which of the style's two line widths it is drawn with. */
  width: WidthClass;
  /** Unbroken when absent. */
  lineType?: SheetLineType;
  curve: Curve2D;
  /**
   * The row of the drawing's source that made it: opaque here, carried to
   * the written element like a view's `id`. The border and the title block
   * use {@link BORDER_SOURCE} and {@link TITLE_BLOCK_SOURCE}.
   */
  source?: string;
};

/** The font a sheet's text is set in; what is left out is the style's family, regular and upright. */
export type SheetFont = { family?: string; weight?: number; italic?: boolean };

/**
 * One line of text of the sheet itself, in paper millimetres.
 *
 * `at` is the point the text is placed by: `align` says which end of the
 * line it is, `valign` which height of it — the baseline, the top of the
 * capitals (`'top'`), half-way between those two (`'middle'`), or the
 * lowest a letter of the font reaches (`'bottom'`). `height` is the height
 * of a capital letter, the size a drawing states ("3.5 mm text"), not the
 * font's em. `rotation` turns the line about `at`, radians
 * counter-clockwise; 0 when absent. How wide the line is comes from the
 * font, measured where the sheet is built (`SheetTexts.measure`).
 */
export type SheetText = {
  kind: 'text';
  layer: string;
  text: string;
  at: Vec2;
  height: number;
  align: 'left' | 'center' | 'right';
  valign: 'baseline' | 'bottom' | 'middle' | 'top';
  rotation?: number;
  font?: SheetFont;
  /** As a curve's. */
  source?: string;
};

/**
 * A filled shape of the sheet itself — an arrowhead — in paper millimetres:
 * the corners of its outline in turn, closed from the last to the first,
 * filled with the style's colour and not stroked.
 */
export type SheetFill = {
  kind: 'fill';
  layer: string;
  outline: Vec2[];
  /** As a curve's. */
  source?: string;
};

/** How an area is hatched: parallel lines at `angle` (degrees counter-clockwise from the paper's X axis), `spacing` millimetres of paper apart. */
export type HatchPattern = { angle: number; spacing: number };

/**
 * A hatched area of the sheet — a face a section view's cut left — in paper
 * millimetres: its outer border and its holes as loops of curves
 * (`DrawingRegion`, on the paper), and the pattern it is filled with. The
 * borders themselves are not drawn by it: they are curves of the view.
 *
 * `origin` is a point one of the pattern's lines runs through — the view's
 * model origin on the paper — so the lines keep their place on the part
 * when the view moves. `clip`, when present, is what the hatch stays
 * inside: a circle or a rectangle — a detail view's boundary, a cropped
 * view's, one side of a broken view — or several of them, inside every
 * one. A writer draws the lines
 * (`Hatches.lines`): the same ones in every format.
 */
export type SheetHatch = {
  kind: 'hatch';
  layer: string;
  outer: Curve2D[];
  holes: Curve2D[][];
  pattern: HatchPattern;
  origin: Vec2;
  clip?: ClipShape | ClipShape[];
  /** As a curve's. */
  source?: string;
};

/** What a sheet holds beside its views. */
export type SheetEntity = SheetCurve | SheetText | SheetFill | SheetHatch;

/** The `source` of every entity of a built-in border. */
export const BORDER_SOURCE = 'border';
/** The `source` of every entity of a built-in title block. */
export const TITLE_BLOCK_SOURCE = 'title-block';
/** The layer a dimension's lines, arrowheads and value are on. */
export const DIMENSION_LAYER = 'dimensions';
/** The layer of centerlines and center marks: a view's own, and the ones a statement draws. */
export const CENTERLINE_LAYER = 'centerlines';
/** The layer a note's text and its leader are on. */
export const NOTE_LAYER = 'notes';
/** The layer of a section view's hatch. */
export const HATCH_LAYER = 'hatch';
/** The layer of what names a section or a detail: the cutting line with its arrows and letters, the detail's circles, the label under the view. */
export const SECTION_LAYER = 'section-lines';
/** The layer of the lines a view is cut off at: the break lines of a broken view, and the boundary of a cropped one. */
export const BREAK_LAYER = 'break-lines';

/** One sheet: its paper and the views on it. Paper coordinates are millimetres, origin bottom-left, Y up. */
export interface Sheet {
  /** What the sheet is called — "Sheet 1". */
  name?: string;
  size: SheetSize;
  views: SheetView[];
  /** The sheet's own curves, fills and text: border, title block, dimensions. Drawn under the views, in this order within a layer. */
  entities?: SheetEntity[];
  /**
   * The widths, dashes, colour and font everything on the sheet is drawn
   * with. Without one, the ISO style for the sheet's size
   * (`SheetStyles.preset`).
   */
  style?: SheetStyle;
}

/** A technical drawing: its sheets, in order. */
export interface SheetDrawing {
  sheets: Sheet[];
}

/** The longer and the shorter side of each sheet, in millimetres: an American one is its inches, exactly. */
const FORMATS: Record<SheetFormat, [number, number]> = {
  A0: [1189, 841],
  A1: [841, 594],
  A2: [594, 420],
  A3: [420, 297],
  A4: [297, 210],
  A: [279.4, 215.9],
  B: [431.8, 279.4],
  C: [558.8, 431.8],
  D: [863.6, 558.8],
  E: [1117.6, 863.6],
};

/** Sheets and the views placed on them: sizes, frames, and the map between a view's drawing and the paper. */
export class Sheets {
  /** The paper of a named sheet, lying (`'landscape'`, the default) or standing. */
  static size(format: SheetFormat, orientation: 'landscape' | 'portrait' = 'landscape'): SheetSize {
    if (!Object.hasOwn(FORMATS, format)) {
      throw new Error(`Unknown sheet format ${JSON.stringify(format)}`);
    }
    const [long, short] = FORMATS[format];
    return orientation === 'portrait' ? { width: short, height: long } : { width: long, height: short };
  }

  /** The frame of a view, as a sheet keeps it: the plane `DrawingExport.fromView` draws the same view on. */
  static frame(view: DrawingView): ViewFrame {
    const plane = DrawingViews.plane(view);
    // A zero is written as zero: JSON has no −0, and a frame is the same after it.
    const numbers = (v: { x: number; y: number; z: number }): Vec3 => [v.x + 0, v.y + 0, v.z + 0];
    const frame: ViewFrame = {
      origin: numbers(plane.origin),
      x: numbers(plane.xDirection),
      y: numbers(plane.yDirection),
      normal: numbers(plane.normal),
    };
    return typeof view === 'string' ? { name: view, ...frame } : frame;
  }

  /** The scale as a drawing states it: "1:2". */
  static scaleText(scale: ViewScale): string {
    return `${scale.paper}:${scale.model}`;
  }

  /**
   * The paper millimetres one unit of the view's drawing is drawn as: its
   * scale times the millimetres in the drawing's unit. 0.5 for a millimetre
   * model at 1:2, 25.4 for an inch model at 1:1.
   */
  static factor(view: Pick<SheetView, 'drawing' | 'scale'>): number {
    const { paper, model } = view.scale;
    if (!Number.isFinite(paper) || !Number.isFinite(model) || paper <= 0 || model <= 0) {
      throw new Error(`A view's scale must be two positive numbers, got ${paper}:${model}`);
    }
    return (paper / model) * MM_PER_UNIT[view.drawing.unit];
  }

  /**
   * Where the coordinate `value` of a view's drawing along `axis` is on the
   * paper, from the view's origin: `factor · value`, less what each break
   * before it closed up. A coordinate inside a strip lands in its gap, as
   * far through it as it is through the strip.
   */
  static along(view: Pick<SheetView, 'drawing' | 'scale' | 'breaks'>, axis: 'x' | 'y', value: number): number {
    const factor = Sheets.factor(view);
    let paper = factor * value;
    for (const gone of view.breaks ?? []) {
      if (gone.axis !== axis || value <= gone.from) {
        continue;
      }
      const inside = Math.min(value, gone.to) - gone.from;
      paper -= factor * inside - (gone.gap * inside) / (gone.to - gone.from);
    }
    return paper;
  }

  /** The coordinate of a view's drawing along `axis` that is `paper` millimetres from the view's origin: what {@link along} maps there. */
  private static back(view: Pick<SheetView, 'drawing' | 'scale' | 'breaks'>, axis: 'x' | 'y', paper: number): number {
    const factor = Sheets.factor(view);
    const breaks = (view.breaks ?? []).filter((gone) => gone.axis === axis).sort((a, b) => a.from - b.from);
    // The paper each stretch starts at, walking up from the first break; below it nothing is moved.
    let closed = 0;
    for (const gone of breaks) {
      const start = factor * gone.from - closed;
      if (paper <= start) {
        break;
      }
      if (paper < start + gone.gap) {
        return gone.from + ((paper - start) / gone.gap) * (gone.to - gone.from);
      }
      closed += factor * (gone.to - gone.from) - gone.gap;
    }
    return (paper + closed) / factor;
  }

  /** A point of the view's drawing, on the paper. */
  static toPaper(view: Mapped, point: Vec2): Vec2 {
    if (view.breaks?.length) {
      return { x: view.at.x + Sheets.along(view, 'x', point.x), y: view.at.y + Sheets.along(view, 'y', point.y) };
    }
    const factor = Sheets.factor(view);
    return { x: view.at.x + factor * point.x, y: view.at.y + factor * point.y };
  }

  /** A point of the paper, in the view's drawing. */
  static toDrawing(view: Mapped, point: Vec2): Vec2 {
    if (view.breaks?.length) {
      return { x: Sheets.back(view, 'x', point.x - view.at.x), y: Sheets.back(view, 'y', point.y - view.at.y) };
    }
    const factor = Sheets.factor(view);
    return { x: (point.x - view.at.x) / factor, y: (point.y - view.at.y) / factor };
  }

  /**
   * How far a broken view moves what is drawn at `point` of its drawing, on
   * the paper: nothing before its first break. One move for a whole curve,
   * which lies on one side of every break.
   */
  static moved(view: Pick<SheetView, 'drawing' | 'scale' | 'breaks'>, point: Vec2): Vec2 {
    if (!view.breaks?.length) {
      return { x: 0, y: 0 };
    }
    const factor = Sheets.factor(view);
    return { x: Sheets.along(view, 'x', point.x) - factor * point.x, y: Sheets.along(view, 'y', point.y) - factor * point.y };
  }

  /**
   * A curve of the view's drawing as it lies on the paper. A scale and a
   * move keep every kind of curve what it is, and its angles and knots as
   * they are.
   */
  static curve(view: Mapped, curve: Curve2D): Curve2D {
    const factor = Sheets.factor(view);
    // A broken view moves each curve as a whole, by where a point inside it is: a curve is on one side of every break.
    let at = view.at;
    if (view.breaks?.length) {
      const moved = Sheets.moved(view, Curves.sample(curve, 3)[1]);
      at = { x: at.x + moved.x, y: at.y + moved.y };
    }
    const point = (p: Vec2): Vec2 => ({ x: at.x + factor * p.x, y: at.y + factor * p.y });
    switch (curve.kind) {
      case 'line':
        return { kind: 'line', a: point(curve.a), b: point(curve.b) };
      case 'circle':
        return { kind: 'circle', center: point(curve.center), radius: curve.radius * factor };
      case 'arc':
        return { kind: 'arc', center: point(curve.center), radius: curve.radius * factor, start: curve.start, end: curve.end };
      case 'ellipse':
        return {
          kind: 'ellipse',
          center: point(curve.center),
          major: { x: curve.major.x * factor, y: curve.major.y * factor },
          ratio: curve.ratio,
          start: curve.start,
          end: curve.end,
        };
      case 'bspline':
        return {
          kind: 'bspline',
          degree: curve.degree,
          knots: curve.knots,
          poles: curve.poles.map(point),
          ...(curve.weights ? { weights: curve.weights } : {}),
        };
      case 'polyline':
        return { kind: 'polyline', points: curve.points.map(point), closed: curve.closed };
    }
  }

  /** The box the view's curves fill on the paper; null for a view that draws nothing. */
  static bounds(view: Mapped): DrawingBounds | null {
    const bounds = view.drawing.bounds ?? Curves.boundsOf(view.drawing.entities);
    return bounds ? { min: Sheets.toPaper(view, bounds.min), max: Sheets.toPaper(view, bounds.max) } : null;
  }

  /**
   * The `at` that puts the middle of the view's box at `centre` on the
   * paper, at this scale; `centre` itself for a view that draws nothing.
   * The answer is a position of the model's origin like any other: it does
   * not follow the box when the model or the scale changes later.
   */
  static centred(drawing: Drawing2D, scale: ViewScale, centre: Vec2): Vec2 {
    const bounds = drawing.bounds ?? Curves.boundsOf(drawing.entities);
    if (!bounds) {
      return { x: centre.x, y: centre.y };
    }
    const factor = Sheets.factor({ drawing, scale });
    return {
      x: centre.x - (factor * (bounds.min.x + bounds.max.x)) / 2,
      y: centre.y - (factor * (bounds.min.y + bounds.max.y)) / 2,
    };
  }

  /** Throws for a sheet no page can be made of: a paper without a size, a view without a place or a scale, a text without a height. */
  static check(sheet: Sheet): void {
    const { width, height } = sheet.size;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      throw new Error(`A sheet's size must be two positive numbers of millimetres, got ${width} × ${height}`);
    }
    for (const view of sheet.views) {
      Sheets.factor(view);
      if (!Number.isFinite(view.at.x) || !Number.isFinite(view.at.y)) {
        throw new Error(`A view's position must be two numbers of millimetres, got ${view.at.x}, ${view.at.y}`);
      }
    }
    for (const entity of sheet.entities ?? []) {
      if (entity.kind === 'fill') {
        if (entity.outline.length < 3 || entity.outline.some((corner) => !Number.isFinite(corner.x) || !Number.isFinite(corner.y))) {
          throw new Error('A filled shape of a sheet is three or more corners, each two numbers of millimetres');
        }
        continue;
      }
      if (entity.kind === 'hatch') {
        const { angle, spacing } = entity.pattern;
        if (!Number.isFinite(angle) || !Number.isFinite(spacing) || spacing <= 0) {
          throw new Error(`A hatch is an angle and a positive spacing in millimetres, got ${angle}, ${spacing}`);
        }
        continue;
      }
      if (entity.kind !== 'text') {
        continue;
      }
      if (!Number.isFinite(entity.at.x) || !Number.isFinite(entity.at.y)) {
        throw new Error(`A text's position must be two numbers of millimetres, got ${entity.at.x}, ${entity.at.y}`);
      }
      if (!Number.isFinite(entity.height) || entity.height <= 0) {
        throw new Error(`A text's height must be a positive number of millimetres, got ${entity.height}`);
      }
      if (!Number.isFinite(entity.rotation ?? 0)) {
        throw new Error(`A text's rotation must be a number of radians, got ${entity.rotation}`);
      }
      if (/[\r\n]/.test(entity.text)) {
        throw new Error('A text of a sheet is one line: write each line as a text of its own');
      }
    }
  }
}
