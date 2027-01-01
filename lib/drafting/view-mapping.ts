// Where a point of a view's drawing is on the paper, and back: the one rule
// the engine places a view by (`Sheets.toPaper`, `Sheets.toDrawing`) and a
// page reads the pointer by. A view's drawing is in its own coordinates —
// model lengths from where the model's origin is seen, X to the right and Y
// up — and lies on the paper at `at + factor · p`, except in a broken
// view: a strip of it is left out and its two sides are closed up to a
// gap, so what lies past a break is nearer the origin than its coordinate
// says. Plain numbers: no kernel and no DOM.

export type MapPoint = { x: number; y: number };

/**
 * One break of a view: the strip of its drawing between `from` and `to`
 * along `axis` (the view's own coordinates) is not drawn, and the two sides
 * are closed up to `gap` millimetres of paper.
 */
export type MapBreak = { axis: 'x' | 'y'; from: number; to: number; gap: number };

/** A view as it lies on the paper: its origin, the paper millimetres one unit of its drawing is drawn as, and its breaks. */
export type ViewPlacement = { at: MapPoint; factor: number; breaks?: readonly MapBreak[] };

export class ViewMapping {
  /**
   * Where the coordinate `value` of a view's drawing along `axis` is on the
   * paper, from the view's origin: `factor · value`, less what each break
   * before it closed up. A coordinate inside a strip lands in its gap, as
   * far through it as it is through the strip.
   */
  static along(view: Pick<ViewPlacement, 'factor' | 'breaks'>, axis: 'x' | 'y', value: number): number {
    const { factor } = view;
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
  static back(view: Pick<ViewPlacement, 'factor' | 'breaks'>, axis: 'x' | 'y', paper: number): number {
    const { factor } = view;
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
  static toPaper(view: ViewPlacement, point: MapPoint): MapPoint {
    if (view.breaks?.length) {
      return { x: view.at.x + ViewMapping.along(view, 'x', point.x), y: view.at.y + ViewMapping.along(view, 'y', point.y) };
    }
    return { x: view.at.x + view.factor * point.x, y: view.at.y + view.factor * point.y };
  }

  /** A point of the paper, in the view's drawing. */
  static toDrawing(view: ViewPlacement, point: MapPoint): MapPoint {
    if (view.breaks?.length) {
      return { x: ViewMapping.back(view, 'x', point.x - view.at.x), y: ViewMapping.back(view, 'y', point.y - view.at.y) };
    }
    return { x: (point.x - view.at.x) / view.factor, y: (point.y - view.at.y) / view.factor };
  }

  /**
   * How far a broken view moves what is drawn at `point` of its drawing, on
   * the paper: nothing before its first break. One move for a whole curve,
   * which lies on one side of every break.
   */
  static moved(view: Pick<ViewPlacement, 'factor' | 'breaks'>, point: MapPoint): MapPoint {
    if (!view.breaks?.length) {
      return { x: 0, y: 0 };
    }
    return { x: ViewMapping.along(view, 'x', point.x) - view.factor * point.x, y: ViewMapping.along(view, 'y', point.y) - view.factor * point.y };
  }
}
