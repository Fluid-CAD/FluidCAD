import { MM_PER_UNIT } from "../../units/units.js";
import type { Curve2D, Drawing2D, DrawingBounds, Vec2 } from "./drawing.js";
import { Curves } from "./drawing.js";
import { DrawingViews } from "./views.js";
import type { DrawingView, DrawingViewName } from "./views.js";

// The sheets of a technical drawing, beside `Drawing2D`: paper, and the
// model views placed on it. Plain data like the drawing itself — no kernel,
// no class instance — so a sheet crosses a WebSocket or a worker's
// MessagePort as JSON and the writers run wherever it lands.
//
// What later phases add has its place here without moving what is here: a
// sheet's own entities in paper millimetres (border, title block, text,
// hatch, fill), the same kinds on a view in its model coordinates, and a
// width class beside each layer's `thin`.

/** A point or a direction of the model, as JSON keeps it. */
export type Vec3 = [number, number, number];

/** The paper, in millimetres, as it is read: a landscape A3 is 420 wide and 297 high. */
export type SheetSize = { width: number; height: number };

/** The ISO 216 sheets a drawing is made on, by name. */
export type SheetFormat = 'A0' | 'A1' | 'A2' | 'A3' | 'A4';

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
}

/** One sheet: its paper and the views on it. Paper coordinates are millimetres, origin bottom-left, Y up. */
export interface Sheet {
  /** What the sheet is called — "Sheet 1". */
  name?: string;
  size: SheetSize;
  views: SheetView[];
}

/** A technical drawing: its sheets, in order. */
export interface SheetDrawing {
  sheets: Sheet[];
}

/** The longer and the shorter side of each ISO sheet, in millimetres. */
const FORMATS: Record<SheetFormat, [number, number]> = {
  A0: [1189, 841],
  A1: [841, 594],
  A2: [594, 420],
  A3: [420, 297],
  A4: [297, 210],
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

  /** A point of the view's drawing, on the paper. */
  static toPaper(view: Pick<SheetView, 'drawing' | 'scale' | 'at'>, point: Vec2): Vec2 {
    const factor = Sheets.factor(view);
    return { x: view.at.x + factor * point.x, y: view.at.y + factor * point.y };
  }

  /** A point of the paper, in the view's drawing. */
  static toDrawing(view: Pick<SheetView, 'drawing' | 'scale' | 'at'>, point: Vec2): Vec2 {
    const factor = Sheets.factor(view);
    return { x: (point.x - view.at.x) / factor, y: (point.y - view.at.y) / factor };
  }

  /**
   * A curve of the view's drawing as it lies on the paper. A scale and a
   * move keep every kind of curve what it is, and its angles and knots as
   * they are.
   */
  static curve(view: Pick<SheetView, 'drawing' | 'scale' | 'at'>, curve: Curve2D): Curve2D {
    const factor = Sheets.factor(view);
    const point = (p: Vec2): Vec2 => ({ x: view.at.x + factor * p.x, y: view.at.y + factor * p.y });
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
  static bounds(view: Pick<SheetView, 'drawing' | 'scale' | 'at'>): DrawingBounds | null {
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

  /** Throws for a sheet no page can be made of: a paper without a size, a view without a place or a scale. */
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
  }
}
