import { Curves } from '../../../../lib/io/drawing/drawing';
import { MM_PER_UNIT } from '../../../../lib/units/units';
import { ViewMapping } from '../../../../lib/drafting/view-mapping';
import type { DrawingRow, Sheet } from './drawing-payload';

type SheetView = Sheet['views'][number];
type ViewFrame = SheetView['view'];
type Vec3 = [number, number, number];

/** A move on the paper, in millimetres, Y up. */
export type PaperDelta = { dx: number; dy: number };
/** A point of the paper, in millimetres from its bottom-left corner, Y up. */
export type PaperPoint = { x: number; y: number };
/** A box of the paper, in millimetres, Y up. */
export type PaperBox = { min: PaperPoint; max: PaperPoint };
export type ViewSide = 'above' | 'below' | 'left' | 'right';
/** A line a snapped view is held on: `x` a vertical line at that x, `y` a level one at that y. */
export type SnapGuide = { axis: 'x' | 'y'; at: number };

/** Just the part of a row a drag reads. */
type DragRow = Pick<DrawingRow, 'id' | 'kind' | 'properties'> & Partial<Pick<DrawingRow, 'section' | 'detail' | 'auxiliary'>>;

/** Below this a component of a direction is none: the direction is level or upright. */
const SQUARE = 1e-9;

/**
 * The arithmetic of dragging a view on a sheet (docs/tech-drawings-plan.md,
 * Phase 2), with no DOM in it: which way a view may go, which views go
 * along, and where a drop snaps to. Lengths are paper millimetres, Y up.
 */
export class ViewDrag {
  /**
   * The one axis a view moves along: a projected view lined up with its
   * parent slides along the line between the two (`x` beside it, `y` above
   * or below it). Null for a view that goes anywhere: a `view()`, and a
   * projected view freed by `.aligned(false)`.
   */
  static axisOf(row: DragRow | undefined): 'x' | 'y' | null {
    const direction = ViewDrag.directionOf(row);
    if (!direction) {
      return null;
    }
    return Math.abs(direction.y) < SQUARE ? 'x' : Math.abs(direction.x) < SQUARE ? 'y' : null;
  }

  /**
   * The line a view lined up with its parent slides along, as a unit vector
   * of the paper: level or upright for a projected view, by the side it is
   * on; the line of sight for a section view, whichever way its cutting
   * line runs. Null for a view that goes anywhere: a `view()`, a detail,
   * one freed by `.aligned(false)`, and a section that did not build.
   */
  static directionOf(row: DragRow | undefined): PaperPoint | null {
    const properties = row?.properties;
    if (!properties || properties.parent === null || !properties.aligned) {
      return null;
    }
    if (properties.side !== null) {
      return properties.side === 'left' || properties.side === 'right' ? { x: 1, y: 0 } : { x: 0, y: 1 };
    }
    // A section and an auxiliary view slide the way they are seen.
    const sight = row?.section?.sight ?? row?.auxiliary?.sight;
    const length = sight ? Math.hypot(sight[0], sight[1]) : 0;
    return length > SQUARE ? { x: sight![0] / length + 0, y: sight![1] / length + 0 } : null;
  }

  /** `delta` as `row` can take it: along its one line only ({@link directionOf}). */
  static constrain(row: DragRow | undefined, delta: PaperDelta): PaperDelta {
    const direction = ViewDrag.directionOf(row);
    if (!direction) {
      return { ...delta };
    }
    const reach = delta.dx * direction.x + delta.dy * direction.y;
    return { dx: direction.x * reach + 0, dy: direction.y * reach + 0 };
  }

  /**
   * Where a view held to a line that is neither level nor upright lands
   * (a section across a leaning cutting line): `from` moved by `delta`
   * along `direction`, a whole number of millimetres along it unless
   * `enabled` is false.
   */
  static snapAlong(from: PaperPoint, delta: PaperDelta, direction: PaperPoint, enabled: boolean): PaperPoint {
    const reach = delta.dx * direction.x + delta.dy * direction.y;
    const whole = enabled ? Math.round(reach) : reach;
    return { x: from.x + direction.x * whole, y: from.y + direction.y * whole };
  }

  /**
   * How far each view moves when `draggedId` is dragged by `delta`: the
   * dragged view (as far as it can go, {@link constrain}), and every view
   * made of it that is lined up with it — projected from it, a section of
   * it — and theirs in turn. A lined up child that has no `.at()` of its
   * own keeps its gap, so it moves as its parent does; one that has keeps
   * the place it was given along its line and follows across it only. A
   * freed child stays where it is. A detail never placed sits beside its
   * parent, and goes with it; one that was placed stays.
   */
  static deltas(rows: readonly DragRow[], draggedId: string, delta: PaperDelta): Map<string, PaperDelta> {
    const moves = new Map<string, PaperDelta>();
    const dragged = rows.find(row => row.id === draggedId);
    if (!dragged) {
      return moves;
    }
    const visit = (id: string, move: PaperDelta) => {
      moves.set(id, move);
      for (const child of rows) {
        const properties = child.properties;
        if (!properties || properties.parent !== id || moves.has(child.id)) {
          continue;
        }
        if (!properties.aligned) {
          if (child.detail && !properties.own.at) {
            visit(child.id, move);
          }
          continue;
        }
        const along = ViewDrag.directionOf(child);
        const reach = along ? move.dx * along.x + move.dy * along.y : 0;
        const follows = !properties.own.at || !along
          ? move
          : { dx: move.dx - along.x * reach + 0, dy: move.dy - along.y * reach + 0 };
        if (follows.dx !== 0 || follows.dy !== 0) {
          visit(child.id, follows);
        }
      }
    };
    visit(draggedId, ViewDrag.constrain(dragged, delta));
    return moves;
  }

  /**
   * Where a view dropped at `at` (its model's origin) lands. Each coordinate
   * the view is free in goes to a whole millimetre; a view free both ways
   * (`axis` null) is also brought level with, or straight above, the origin
   * of another view (`others`) when it is within `tolerance` millimetres of
   * it, which wins over the whole millimetre and is told as a guide.
   * `enabled` false (the modifier held): `at` as it is.
   */
  static snap(
    at: PaperPoint,
    others: readonly PaperPoint[],
    options: { axis: 'x' | 'y' | null; tolerance: number; enabled: boolean },
  ): { at: PaperPoint; guides: SnapGuide[] } {
    if (!options.enabled) {
      return { at: { ...at }, guides: [] };
    }
    const guides: SnapGuide[] = [];
    const nearest = (value: number, candidates: number[]): number | null => {
      let best: number | null = null;
      for (const candidate of candidates) {
        if (Math.abs(candidate - value) <= options.tolerance && (best === null || Math.abs(candidate - value) < Math.abs(best - value))) {
          best = candidate;
        }
      }
      return best;
    };
    let { x, y } = at;
    if (options.axis !== 'y') {
      const aligned = options.axis === null ? nearest(x, others.map(other => other.x)) : null;
      if (aligned !== null) {
        guides.push({ axis: 'x', at: aligned });
      }
      x = aligned ?? Math.round(x);
    }
    if (options.axis !== 'x') {
      const aligned = options.axis === null ? nearest(y, others.map(other => other.y)) : null;
      if (aligned !== null) {
        guides.push({ axis: 'y', at: aligned });
      }
      y = aligned ?? Math.round(y);
    }
    return { at: { x, y }, guides };
  }

  /** A point of the page (millimetres, origin top-left, Y down: the pane's own) on the paper of a sheet `height` millimetres high. */
  static toPaper(page: { x: number; y: number }, height: number): PaperPoint {
    return { x: page.x, y: height - page.y };
  }

  /** The move between two points of the page, on the paper: Y turned over. */
  static paperDelta(from: { x: number; y: number }, to: { x: number; y: number }): PaperDelta {
    return { dx: to.x - from.x, dy: from.y - to.y };
  }

  /** `at` to the tenth of a millimetre a statement is written with. */
  static written(at: PaperPoint): [number, number] {
    return [Math.round(at.x * 10) / 10 + 0, Math.round(at.y * 10) / 10 + 0];
  }

  /**
   * The side of a view the pointer is on: the direction it is furthest in
   * from the view's centre, measured against the view's own half size so a
   * wide view does not make every point "beside" it.
   */
  static sideOf(box: PaperBox, cursor: PaperPoint): ViewSide {
    const cx = (box.min.x + box.max.x) / 2;
    const cy = (box.min.y + box.max.y) / 2;
    // How far past the box's edge the pointer is each way; inside the box, how near the edge.
    const dx = Math.abs(cursor.x - cx) - (box.max.x - box.min.x) / 2;
    const dy = Math.abs(cursor.y - cy) - (box.max.y - box.min.y) / 2;
    if (dx >= dy) {
      return cursor.x >= cx ? 'right' : 'left';
    }
    return cursor.y >= cy ? 'above' : 'below';
  }
}

/** A view to be, as the sheet shows it before it is made: the box it would fill and where its model's origin would be. */
export type GhostPlacement = { box: PaperBox; at: PaperPoint; exact: boolean };

/** The frames of the named views (`Sheets.frame` of the engine), which the page cannot ask the kernel for. */
const NAMED_FRAMES: Record<string, { x: Vec3; y: Vec3; normal: Vec3 }> = {
  front: { x: [1, 0, 0], y: [0, 0, 1], normal: [0, -1, 0] },
  back: { x: [-1, 0, 0], y: [0, 0, 1], normal: [0, 1, 0] },
  top: { x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] },
  bottom: { x: [-1, 0, 0], y: [0, 1, 0], normal: [0, 0, -1] },
  left: { x: [0, -1, 0], y: [0, 0, 1], normal: [-1, 0, 0] },
  right: { x: [0, 1, 0], y: [0, 0, 1], normal: [1, 0, 0] },
  iso: {
    x: [Math.SQRT1_2, Math.SQRT1_2, 0],
    y: [-1 / Math.sqrt(6), 1 / Math.sqrt(6), Math.sqrt(2 / 3)],
    normal: [1 / Math.sqrt(3), -1 / Math.sqrt(3), 1 / Math.sqrt(3)],
  },
};

/** The gap a ghost keeps from the view it is projected from at the least, in paper millimetres. */
const MIN_GHOST_GAP_MM = 2;
/** The box a ghost is drawn as when nothing on the sheet tells its size, in paper millimetres. */
const NOMINAL_GHOST_MM = { width: 60, height: 40 };

/**
 * Where a view that is not there yet would be drawn: the box that follows
 * the pointer while a view is being inserted. Nothing is projected for it.
 * The size is worked out from the views of the same model already on the
 * sheet — each shows how far the model reaches along the two model
 * directions it draws across and up — and is `exact` when they cover the
 * directions the new view draws; else the ghost is a likely box about the
 * pointer, and the view lands with its model's origin at the box's middle.
 */
export class ViewGhost {
  /** The named views a ghost knows the frame of. */
  static readonly ORIENTATIONS = Object.keys(NAMED_FRAMES);

  /** The frame of a named view; undefined for a name that is none. */
  static namedFrame(name: string): { x: Vec3; y: Vec3; normal: Vec3 } | undefined {
    return NAMED_FRAMES[name];
  }

  /** The paper millimetres one model unit of `view` is drawn as. */
  static factor(view: SheetView): number {
    return (view.scale.paper / view.scale.model) * MM_PER_UNIT[view.drawing.unit];
  }

  /** The box of a view's curves about its model's origin, in model units; null for a view that draws nothing. */
  static extents(view: SheetView): { min: PaperPoint; max: PaperPoint } | null {
    return view.drawing.bounds ?? Curves.boundsOf(view.drawing.entities) ?? null;
  }

  /** The box `view` fills on the paper; null for a view that draws nothing. */
  static boxOf(view: SheetView): PaperBox | null {
    const bounds = ViewGhost.extents(view);
    const factor = ViewGhost.factor(view);
    if (!bounds || !(factor > 0)) {
      return null;
    }
    const placement = { at: view.at, factor, ...(view.breaks?.length ? { breaks: view.breaks } : {}) };
    return { min: ViewMapping.toPaper(placement, bounds.min), max: ViewMapping.toPaper(placement, bounds.max) };
  }

  /**
   * The frame of a view projected from `parent` on `side` of it, on a sheet
   * of `projection`: the engine's `ViewFrames.seenFrom(parent, ViewFrames.shown(side, projection))`.
   */
  static projectedFrame(parent: Pick<ViewFrame, 'x' | 'y' | 'normal'>, side: ViewSide, projection: 'first' | 'third'): { x: Vec3; y: Vec3; normal: Vec3 } {
    const from = projection === 'third' ? side : ({ above: 'below', below: 'above', left: 'right', right: 'left' } as const)[side];
    const { x, y, normal } = parent;
    const flip = (v: Vec3): Vec3 => [-v[0] + 0, -v[1] + 0, -v[2] + 0];
    return from === 'right' ? { x: flip(normal), y, normal: x }
      : from === 'left' ? { x: normal, y, normal: flip(x) }
      : from === 'above' ? { x, y: flip(normal), normal: y }
      : { x, y: normal, normal: flip(y) };
  }

  /**
   * How far the model reaches along the model's own X, Y and Z, about its
   * origin, in model units: read off `views` of it, each of which shows two
   * directions. Null along an axis no view draws straight.
   */
  static modelBox(views: readonly SheetView[]): ([number, number] | null)[] {
    const box: ([number, number] | null)[] = [null, null, null];
    for (const view of views) {
      const bounds = ViewGhost.extents(view);
      if (!bounds) {
        continue;
      }
      const drawn: [Vec3, number, number][] = [
        [view.view.x, bounds.min.x, bounds.max.x],
        [view.view.y, bounds.min.y, bounds.max.y],
      ];
      for (const [direction, low, high] of drawn) {
        const axis = direction.findIndex(component => Math.abs(Math.abs(component) - 1) < 1e-6);
        if (axis < 0 || box[axis] !== null) {
          continue;
        }
        box[axis] = direction[axis] > 0 ? [low, high] : [-high, -low];
      }
    }
    return box;
  }

  /** How far a model of `box` reaches along `direction` about its origin; null when an axis the direction leans on is not known. */
  static reach(box: readonly ([number, number] | null)[], direction: Vec3): [number, number] | null {
    let low = 0;
    let high = 0;
    for (let axis = 0; axis < 3; axis++) {
      const component = direction[axis];
      if (Math.abs(component) < 1e-9) {
        continue;
      }
      const extent = box[axis];
      if (!extent) {
        return null;
      }
      low += Math.min(component * extent[0], component * extent[1]);
      high += Math.max(component * extent[0], component * extent[1]);
    }
    return [low, high];
  }

  /**
   * A view of the model `views` show, in `frame` at `factor` paper
   * millimetres a model unit, with the middle of its box at `centre`. A
   * direction the views do not cover makes the box a likely one
   * (`fallback` millimetres, the origin at its middle) along it.
   */
  static placed(
    views: readonly SheetView[],
    frame: { x: Vec3; y: Vec3 } | undefined,
    factor: number,
    centre: PaperPoint,
    fallback: { width: number; height: number } = NOMINAL_GHOST_MM,
  ): GhostPlacement {
    return ViewGhost.placedBox(ViewGhost.modelBox(views), frame, factor, centre, fallback);
  }

  /** {@link placed} for a model whose reach along X, Y and Z is known already (`box`, null along an axis that is not). */
  static placedBox(
    box: readonly ([number, number] | null)[],
    frame: { x: Vec3; y: Vec3 } | undefined,
    factor: number,
    centre: PaperPoint,
    fallback: { width: number; height: number } = NOMINAL_GHOST_MM,
  ): GhostPlacement {
    const across = frame ? ViewGhost.reach(box, frame.x) : null;
    const up = frame ? ViewGhost.reach(box, frame.y) : null;
    const x = across ? [across[0] * factor, across[1] * factor] : [-fallback.width / 2, fallback.width / 2];
    const y = up ? [up[0] * factor, up[1] * factor] : [-fallback.height / 2, fallback.height / 2];
    const at = { x: centre.x - (x[0] + x[1]) / 2, y: centre.y - (y[0] + y[1]) / 2 };
    return {
      box: { min: { x: at.x + x[0], y: at.y + y[0] }, max: { x: at.x + x[1], y: at.y + y[1] } },
      at,
      exact: across !== null && up !== null,
    };
  }

  /**
   * A section of `parent` drawn in `frame` (the parent's, folded about the
   * cutting line) that sits towards `towards` of it — a unit vector of the
   * paper — as near `cursor` as that allows: its model's origin on the line
   * through the parent's along `towards`, a whole millimetre along it, and
   * its box clear of the parent's by a small gap at the least. How deep the
   * model is, which the parent does not show, is read off `siblings` — the
   * other views of the model on the sheet — and guessed where none tells.
   */
  static section(
    parent: SheetView,
    siblings: readonly SheetView[],
    frame: { x: Vec3; y: Vec3 },
    towards: PaperPoint,
    cursor: PaperPoint,
  ): GhostPlacement | null {
    const parentBox = ViewGhost.boxOf(parent);
    if (!parentBox) {
      return null;
    }
    const width = parentBox.max.x - parentBox.min.x;
    const height = parentBox.max.y - parentBox.min.y;
    const depth = Math.min(width, height);
    // Across the line of sight the section is as long as the parent is along its cutting line; along it, as deep as the model.
    const level = Math.abs(towards.x) >= Math.abs(towards.y);
    const ghost = ViewGhost.placedBox(ViewGhost.modelBox([parent, ...siblings]), frame, ViewGhost.factor(parent), cursor,
      level ? { width: depth, height } : { width, height: depth });
    const corners = (box: PaperBox): PaperPoint[] => [box.min, { x: box.max.x, y: box.min.y }, box.max, { x: box.min.x, y: box.max.y }];
    const along = (point: PaperPoint) => (point.x - parent.at.x) * towards.x + (point.y - parent.at.y) * towards.y;
    const far = Math.max(...corners(parentBox).map(along));
    const near = Math.min(...corners(ghost.box).map(along)) - along(ghost.at);
    // How far the origin is from the parent's along the line: where the pointer has it, or where the box clears the parent.
    const reach = Math.round(Math.max(along(ghost.at), far + MIN_GHOST_GAP_MM - near));
    const at = { x: parent.at.x + towards.x * reach, y: parent.at.y + towards.y * reach };
    const shift = { x: at.x - ghost.at.x, y: at.y - ghost.at.y };
    return {
      exact: ghost.exact,
      at,
      box: { min: { x: ghost.box.min.x + shift.x, y: ghost.box.min.y + shift.y }, max: { x: ghost.box.max.x + shift.x, y: ghost.box.max.y + shift.y } },
    };
  }

  /**
   * A view projected from `parent` on the side of it the pointer is on
   * ({@link ViewDrag.sideOf}), lined up with it and as far from it as the
   * pointer is — never nearer than a small gap. `siblings` are the other
   * views of the same model on the sheet, which tell how deep the model is
   * when it was not `measured` (its reach along X, Y and Z, model units).
   */
  static projected(
    parent: SheetView,
    siblings: readonly SheetView[],
    projection: 'first' | 'third',
    cursor: PaperPoint,
    measured?: readonly ([number, number] | null)[],
  ): (GhostPlacement & { side: ViewSide }) | null {
    const parentBox = ViewGhost.boxOf(parent);
    if (!parentBox) {
      return null;
    }
    const side = ViewDrag.sideOf(parentBox, cursor);
    const frame = ViewGhost.projectedFrame(parent.view, side, projection);
    const width = parentBox.max.x - parentBox.min.x;
    const height = parentBox.max.y - parentBox.min.y;
    // What the parent does not show is the model's depth: a likely one is the smaller of what it shows.
    const depth = Math.min(width, height);
    // The model's reach as it was measured, where it was; else what the views of it on the sheet show.
    const shown = ViewGhost.modelBox([parent, ...siblings]);
    const box = [0, 1, 2].map(axis => measured?.[axis] ?? shown[axis]);
    const ghost = ViewGhost.placedBox(box, frame, ViewGhost.factor(parent), cursor,
      side === 'left' || side === 'right' ? { width: depth, height } : { width, height: depth });
    const shift = { dx: 0, dy: 0 };
    if (side === 'left' || side === 'right') {
      // Lined up: the origin level with the parent's; beside it, clear of its box.
      shift.dy = parent.at.y - ghost.at.y;
      shift.dx = side === 'right'
        ? Math.max(0, parentBox.max.x + MIN_GHOST_GAP_MM - ghost.box.min.x)
        : Math.min(0, parentBox.min.x - MIN_GHOST_GAP_MM - ghost.box.max.x);
    } else {
      shift.dx = parent.at.x - ghost.at.x;
      shift.dy = side === 'above'
        ? Math.max(0, parentBox.max.y + MIN_GHOST_GAP_MM - ghost.box.min.y)
        : Math.min(0, parentBox.min.y - MIN_GHOST_GAP_MM - ghost.box.max.y);
    }
    const moved = (point: PaperPoint): PaperPoint => ({ x: point.x + shift.dx, y: point.y + shift.dy });
    return { side, exact: ghost.exact, at: moved(ghost.at), box: { min: moved(ghost.box.min), max: moved(ghost.box.max) } };
  }
}
