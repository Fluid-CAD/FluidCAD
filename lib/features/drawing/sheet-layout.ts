import { MM_PER_UNIT } from "../../units/units.js";
import type { LengthUnit } from "../../units/units.js";
import { SheetFrames, Sheets } from "../../io/drawing/index.js";
import type { DrawingBounds, DrawingStandard, SheetFormat, SheetSize, Vec2, Vec3, ViewFrame, ViewScale } from "../../io/drawing/index.js";
import { ViewFrames } from "./view-frames.js";
import type { ViewSide } from "./view-frames.js";

/** The views a new drawing starts with. */
export type LayoutViewSet = 'none' | 'front' | 'three-view' | 'three-view+iso';

/** A model's bounding box, in the model's own unit. */
export type LayoutBox = { min: Vec3; max: Vec3 };

/** Which of a laid out sheet's views one is. */
export type LayoutRole = 'front' | 'top' | 'side' | 'iso';

/** One view of a laid out sheet. */
export type LaidOutView = {
  role: LayoutRole;
  /** The side of the front view a projected one sits on (`top`, `side`); absent for the `view()`s (`front`, `iso`). */
  side?: ViewSide;
  /** Where the model's origin lands, paper millimetres. For a projected view: where the engine puts one never placed. */
  at: Vec2;
  /** The box the view's bounding box fills on the paper. */
  box: DrawingBounds;
};

export type SheetLayoutRequest = {
  /** The model's bounding box in its unit; null lays out nothing but the scale (1:1 for `'auto'`) and leaves every view unplaced. */
  box: LayoutBox | null;
  /** The model's unit: a scale is a ratio of true lengths. Millimetres when left out. */
  unit?: LengthUnit;
  size: SheetSize;
  standard: DrawingStandard;
  views: LayoutViewSet;
  /** A scale to lay the views out at, or `'auto'` for the largest standard one at which they fit. */
  scale: ViewScale | 'auto';
};

export type SheetLayoutResult = {
  scale: ViewScale;
  /** Whether the views fit inside the frame clear of the title block at `scale`. False for a scale given that is too large, and for a model no standard scale makes small enough. */
  fits: boolean;
  /** The views in the order their statements are written: front, top, side, iso. Empty for `'none'` and for a model without a box. */
  views: LaidOutView[];
};

/** A view's extent about the model's origin, in model units along the paper's axes. */
type Extent = { min: Vec2; max: Vec2 };

/**
 * Where the first views of a new drawing go: given the model's bounding
 * box, the sheet and its standard, the scale to draw at and where each
 * view's model origin lands.
 *
 * The rule:
 * - The front view is the anchor. The top view is projected from it —
 *   below it on a first angle sheet (`'iso'`), above on a third angle one
 *   (`'asme'`) — and the side view is projected to its right, each
 *   {@link SheetLayout.GAP_MM} from the front view's box: exactly where the
 *   engine puts a projected view that was never placed, so their
 *   statements need no `.at()`. The isometric view takes the fourth corner
 *   of the grid, centred on the side view's column and the top view's row.
 * - The group is centred in the frame clear of the title block: in the
 *   band above the title block when it fits there, else in the band to its
 *   left; each band is the frame less {@link SheetLayout.MARGIN_MM} on
 *   every side.
 * - `'auto'` takes the largest of {@link SheetLayout.SCALES} at which the
 *   group fits one of the two bands; when not even the smallest does, the
 *   smallest, with `fits: false`.
 * - The positions a statement writes — the front view's and the isometric
 *   view's — are whole millimetres.
 *
 * A view's box here is the model's bounding box seen in the view's frame,
 * never smaller than what the view draws.
 */
export class SheetLayout {
  /** The blank between the front view and the views beside it: the engine's own for a projected view never placed. */
  static readonly GAP_MM = 20;

  /** The blank kept between the views and the frame, and between the views and the title block. */
  static readonly MARGIN_MM = 10;

  /** The scales `'auto'` picks from, largest first: the preferred ones of ISO 5455. */
  static readonly SCALES: readonly ViewScale[] = [
    ...[50, 20, 10, 5, 2].map((paper) => ({ paper, model: 1 })),
    { paper: 1, model: 1 },
    ...[2, 5, 10, 20, 50, 100, 200, 500, 1000].map((model) => ({ paper: 1, model })),
  ];

  /** The paper of a sheet as its statement names it: a format lying or standing, or a size in millimetres as it is. Throws for a format that is none. */
  static paper(size: string | SheetSize, orientation: 'landscape' | 'portrait' = 'landscape'): SheetSize {
    return typeof size === 'string' ? Sheets.size(size as SheetFormat, orientation) : { width: size.width, height: size.height };
  }

  static of(request: SheetLayoutRequest): SheetLayoutResult {
    const { box, size, standard, views } = request;
    const given = request.scale === 'auto' ? null : request.scale;
    if (given && !(given.paper > 0 && given.model > 0 && Number.isFinite(given.paper) && Number.isFinite(given.model))) {
      throw new Error(`A view's scale must be two positive numbers, got ${given.paper}:${given.model}`);
    }
    if (views === 'none' || box === null) {
      return { scale: given ?? { paper: 1, model: 1 }, fits: true, views: [] };
    }

    const areas = SheetLayout.areas(size, standard);
    const unit = MM_PER_UNIT[request.unit ?? 'mm'];
    const candidates = given ? [given] : SheetLayout.SCALES;
    let last: SheetLayoutResult | null = null;
    for (const scale of candidates) {
      const group = SheetLayout.group(box, standard, views, (scale.paper / scale.model) * unit);
      const width = group.bounds.max.x - group.bounds.min.x;
      const height = group.bounds.max.y - group.bounds.min.y;
      const area = areas.find((candidate) => width <= candidate.max.x - candidate.min.x && height <= candidate.max.y - candidate.min.y);
      last = { scale: { ...scale }, fits: area !== undefined, views: SheetLayout.centred(group, area ?? areas[0]) };
      if (area) {
        break;
      }
    }
    return last!;
  }

  /**
   * The boxes views may fill: the frame above the title block, then the
   * frame to its left, each less the margin. The second is left out when
   * the title block is as wide as the frame.
   */
  static areas(size: SheetSize, standard: DrawingStandard): DrawingBounds[] {
    const frame = SheetFrames.frame(size, standard);
    const block = SheetFrames.titleBlockBox(size, standard);
    const margin = SheetLayout.MARGIN_MM;
    const inner: DrawingBounds = {
      min: { x: frame.min.x + margin, y: frame.min.y + margin },
      max: { x: frame.max.x - margin, y: frame.max.y - margin },
    };
    const above: DrawingBounds = { min: { x: inner.min.x, y: block.max.y + margin }, max: inner.max };
    const beside: DrawingBounds = { min: inner.min, max: { x: block.min.x - margin, y: inner.max.y } };
    return [above, beside].filter((area) => area.max.x > area.min.x && area.max.y > area.min.y);
  }

  /** The extent of `box` seen in `frame`, about the model's origin, in model units. */
  static extent(box: LayoutBox, frame: ViewFrame): Extent {
    const extent: Extent = { min: { x: Infinity, y: Infinity }, max: { x: -Infinity, y: -Infinity } };
    for (const x of [box.min[0], box.max[0]]) {
      for (const y of [box.min[1], box.max[1]]) {
        for (const z of [box.min[2], box.max[2]]) {
          const p = [x - frame.origin[0], y - frame.origin[1], z - frame.origin[2]];
          const u = p[0] * frame.x[0] + p[1] * frame.x[1] + p[2] * frame.x[2];
          const v = p[0] * frame.y[0] + p[1] * frame.y[1] + p[2] * frame.y[2];
          extent.min.x = Math.min(extent.min.x, u);
          extent.min.y = Math.min(extent.min.y, v);
          extent.max.x = Math.max(extent.max.x, u);
          extent.max.y = Math.max(extent.max.y, v);
        }
      }
    }
    return extent;
  }

  /** The side of the front view the top view is projected to: below on a first angle sheet, above on a third angle one. */
  static topSide(standard: DrawingStandard): ViewSide {
    return standard === 'iso' ? 'below' : 'above';
  }

  /** The views about a front view whose model origin is at (0, 0), each box `factor` paper millimetres a model unit, and the box of them all. */
  private static group(box: LayoutBox, standard: DrawingStandard, views: Exclude<LayoutViewSet, 'none'>, factor: number): { views: LaidOutView[]; bounds: DrawingBounds } {
    const projection = standard === 'iso' ? 'first' : 'third';
    const gap = SheetLayout.GAP_MM;
    const boxAt = (extent: Extent, at: Vec2): DrawingBounds => ({
      min: { x: at.x + factor * extent.min.x, y: at.y + factor * extent.min.y },
      max: { x: at.x + factor * extent.max.x, y: at.y + factor * extent.max.y },
    });

    const frontFrame = ViewFrames.of('front');
    const front: LaidOutView = { role: 'front', at: { x: 0, y: 0 }, box: boxAt(SheetLayout.extent(box, frontFrame), { x: 0, y: 0 }) };
    const laid: LaidOutView[] = [front];

    if (views !== 'front') {
      const topSide = SheetLayout.topSide(standard);
      const top = SheetLayout.extent(box, ViewFrames.seenFrom(frontFrame, ViewFrames.shown(topSide, projection)));
      const topAt = {
        x: 0,
        y: topSide === 'below' ? front.box.min.y - gap - factor * top.max.y : front.box.max.y + gap - factor * top.min.y,
      };
      const side = SheetLayout.extent(box, ViewFrames.seenFrom(frontFrame, ViewFrames.shown('right', projection)));
      const sideAt = { x: front.box.max.x + gap - factor * side.min.x, y: 0 };
      const topView: LaidOutView = { role: 'top', side: topSide, at: topAt, box: boxAt(top, topAt) };
      const sideView: LaidOutView = { role: 'side', side: 'right', at: sideAt, box: boxAt(side, sideAt) };
      laid.push(topView, sideView);

      if (views === 'three-view+iso') {
        const iso = SheetLayout.extent(box, ViewFrames.of('iso'));
        const width = factor * (iso.max.x - iso.min.x);
        const height = factor * (iso.max.y - iso.min.y);
        // The side view's column, as wide as the wider of the two; the top view's row, as high as the higher.
        const columnStart = sideView.box.min.x;
        const columnWidth = Math.max(sideView.box.max.x - sideView.box.min.x, width);
        const rowHeight = Math.max(topView.box.max.y - topView.box.min.y, height);
        const rowStart = topSide === 'below' ? topView.box.max.y - rowHeight : topView.box.min.y;
        const isoAt = {
          x: columnStart + (columnWidth - width) / 2 - factor * iso.min.x,
          y: rowStart + (rowHeight - height) / 2 - factor * iso.min.y,
        };
        laid.push({ role: 'iso', at: isoAt, box: boxAt(iso, isoAt) });
      }
    }

    const bounds: DrawingBounds = {
      min: { x: Math.min(...laid.map((view) => view.box.min.x)), y: Math.min(...laid.map((view) => view.box.min.y)) },
      max: { x: Math.max(...laid.map((view) => view.box.max.x)), y: Math.max(...laid.map((view) => view.box.max.y)) },
    };
    return { views: laid, bounds };
  }

  /** The group moved so that its box is centred in `area`, by whole millimetres. */
  private static centred(group: { views: LaidOutView[]; bounds: DrawingBounds }, area: DrawingBounds): LaidOutView[] {
    const dx = Math.round((area.min.x + area.max.x) / 2 - (group.bounds.min.x + group.bounds.max.x) / 2);
    const dy = Math.round((area.min.y + area.max.y) / 2 - (group.bounds.min.y + group.bounds.max.y) / 2);
    const moved = (point: Vec2): Vec2 => ({ x: point.x + dx, y: point.y + dy });
    return group.views.map((view) => {
      const at = SheetLayout.tidy(moved(view.at));
      // The isometric view is placed by its statement: on a whole millimetre too, its box going along.
      const placed = view.role === 'iso' ? { x: Math.round(at.x), y: Math.round(at.y) } : at;
      const nudge = (point: Vec2): Vec2 => ({ x: point.x + dx + placed.x - at.x, y: point.y + dy + placed.y - at.y });
      return { ...view, at: placed, box: { min: nudge(view.box.min), max: nudge(view.box.max) } };
    });
  }

  /** A position without the float noise of the arithmetic behind it: whole tenths of a micrometre. */
  private static tidy(point: Vec2): Vec2 {
    const one = (n: number) => Math.round(n * 1e4) / 1e4 + 0;
    return { x: one(point.x), y: one(point.y) };
  }
}
