import { Curves, type Curve2D, type DrawingSource } from '../../../../lib/io/drawing/drawing';
import { MM_PER_UNIT } from '../../../../lib/units/units';
import { ViewMapping, type ViewPlacement } from '../../../../lib/drafting/view-mapping';
import type { Sheet } from './drawing-payload';
import type { PaperPoint } from './view-drag';

type SheetView = Sheet['views'][number];

/** One point of a curve a pick can be of instead of the whole of it, as a reference writes it: `.start()`, `.end()`, `.center()`. */
export type SheetSnap = {
  /** An end of a line is `'start'` or `'end'` by the order the view has it in: the engine reads which by `point`. */
  kind: 'start' | 'end' | 'center';
  /** Where it is, in the view's own coordinates. */
  point: [number, number];
  /** Where it is on the paper. */
  at: PaperPoint;
};

/** A curve of a view under the cursor: what a pick is made of. */
export type SheetHit = {
  /** The view's row id, and its place among the sheet's views. */
  viewId: string;
  view: number;
  /** The curve's place in the view's entities (`data-entity`), its kind of line, and what of the model it draws. */
  entity: number;
  layer: string;
  sources: DrawingSource[];
  /** The curve, in the view's own coordinates. */
  curve: Curve2D;
  /** The point of it the cursor is on, when it is near one. */
  snap?: SheetSnap;
};

/** A pick as the server's annotation routes take it (`DrawingPick`). */
export type SheetPick = {
  sources: { body: number; sub: { type: 'edge' | 'face'; index: number } }[];
  entity: number;
  snap?: 'start' | 'end' | 'center';
  point?: [number, number];
};

/** The layers of what the viewer sees: under the cursor they come before what is behind the model. */
const SEEN: ReadonlySet<string> = new Set(['sharp', 'outline', 'visible']);
/** How many pieces a curve with no closed form for its distance is measured as. */
const SAMPLES = 48;

/**
 * What of a sheet is under the cursor, below the view: the curve of a view
 * nearest the cursor, and the point of it the cursor is on. Worked out from
 * the display list (`Sheet.views[].drawing.entities`), the same numbers the
 * written page draws, rather than hit-tested on the page: a line a quarter
 * of a millimetre wide under a view's frame is no target for the pointer,
 * and a point of a curve is none at all.
 *
 * Only a curve that says what of the model it draws (`sources`) is a hit:
 * a reference is written of the model, never of the curve.
 */
export class SheetPicking {
  /** The paper millimetres one unit of a view's drawing is drawn as; 0 for a scale that is none. */
  static factor(view: Pick<SheetView, 'scale' | 'drawing'>): number {
    const factor = (view.scale.paper / view.scale.model) * MM_PER_UNIT[view.drawing.unit];
    return Number.isFinite(factor) && factor > 0 ? factor : 0;
  }

  /**
   * A view as the rule the engine places it by reads it
   * (`ViewMapping`, the very rule behind `Sheets.toPaper`): its origin, its
   * factor and its breaks. Everything on the page that goes between the
   * paper and a view's own coordinates goes through this — a broken view
   * does not lie at `at + factor · p`.
   */
  static placementOf(view: Pick<SheetView, 'scale' | 'drawing' | 'at' | 'breaks'>): ViewPlacement {
    return { at: { x: view.at.x, y: view.at.y }, factor: SheetPicking.factor(view), ...(view.breaks?.length ? { breaks: view.breaks } : {}) };
  }

  /** A point of the paper in a view's own coordinates. */
  static toView(view: Pick<SheetView, 'scale' | 'drawing' | 'at' | 'breaks'>, point: PaperPoint): PaperPoint {
    return ViewMapping.toDrawing(SheetPicking.placementOf(view), point);
  }

  /** A point of a view on the paper. */
  static toPaper(view: Pick<SheetView, 'scale' | 'drawing' | 'at' | 'breaks'>, point: { x: number; y: number }): PaperPoint {
    return ViewMapping.toPaper(SheetPicking.placementOf(view), point);
  }

  /**
   * The curve within `tolerance` (paper millimetres) of `cursor`, nearest
   * first, what the viewer sees before what is behind the model. With
   * `snaps`, a point of that curve within `tolerance` of the cursor is the
   * hit instead of the whole of it; then a point of another curve under
   * the cursor that the viewer sees — the corner where an edge stops at the
   * one pointed at; then a point of `last` — the hit before this one —
   * whose centre is nowhere near its rim. The end of a line behind the
   * model is a point only while that line is the one pointed at: where it
   * stops under a visible edge, a click is of the edge. `snapTolerance`:
   * how near a point is to be; `tolerance` when left out.
   */
  static hit(sheet: Sheet, cursor: PaperPoint, tolerance: number, options: { snaps?: boolean; last?: SheetHit | null; snapTolerance?: number } = {}): SheetHit | null {
    const pointTolerance = options.snapTolerance ?? tolerance;
    let best: { hit: SheetHit; distance: number; seen: boolean } | null = null;
    /** The curves the viewer sees that are under the cursor. */
    const under: SheetHit[] = [];
    let snapped: { hit: SheetHit; distance: number } | null = null;
    const trySnaps = (hit: SheetHit, view: SheetView) => {
      for (const snap of SheetPicking.snapsOf(view, hit.entity)) {
        const distance = Math.hypot(snap.at.x - cursor.x, snap.at.y - cursor.y);
        if (distance <= pointTolerance && (!snapped || distance < snapped.distance - 1e-9)) {
          snapped = { hit: { ...hit, snap }, distance };
        }
      }
    };
    sheet.views.forEach((view, index) => {
      const factor = SheetPicking.factor(view);
      if (factor === 0) {
        return;
      }
      const placement = SheetPicking.placementOf(view);
      const local = ViewMapping.toDrawing(placement, cursor);
      const reach = tolerance / factor;
      const bounds = view.drawing.bounds;
      if (bounds && (local.x < bounds.min.x - reach || local.x > bounds.max.x + reach || local.y < bounds.min.y - reach || local.y > bounds.max.y + reach)) {
        return;
      }
      view.drawing.entities.forEach((entity, place) => {
        if (!entity.sources || entity.sources.length === 0) {
          return;
        }
        // A broken view draws each curve whole, moved by what the breaks before it closed up: the cursor is read against the curve where it is drawn.
        let near = local;
        if (placement.breaks) {
          const moved = ViewMapping.moved(placement, Curves.sample(entity.curve, 3)[1]);
          near = { x: (cursor.x - view.at.x - moved.x) / factor, y: (cursor.y - view.at.y - moved.y) / factor };
        }
        const distance = SheetPicking.distance(entity.curve, near) * factor;
        if (distance > tolerance) {
          return;
        }
        const hit: SheetHit = { viewId: view.id, view: index, entity: place, layer: entity.layer, sources: entity.sources, curve: entity.curve };
        const seen = SEEN.has(entity.layer);
        if (seen) {
          under.push(hit);
        }
        // A curve the viewer sees comes before one behind the model that lies as near.
        const nearer = !best || distance < best.distance - 1e-6 || (Math.abs(distance - best.distance) <= 1e-6 && seen && !best.seen);
        if (nearer) {
          best = { hit, distance, seen };
        }
      });
    });
    const nearest = (best as { hit: SheetHit } | null)?.hit ?? null;
    if (options.snaps) {
      if (nearest) {
        trySnaps(nearest, sheet.views[nearest.view]);
      }
      for (const hit of under) {
        if (!snapped && hit !== nearest) {
          trySnaps(hit, sheet.views[hit.view]);
        }
      }
      const last = options.last;
      if (!snapped && last && sheet.views[last.view]?.id === last.viewId) {
        const { snap: _snap, ...plain } = last;
        trySnaps(plain, sheet.views[last.view]);
      }
    }
    return (snapped as { hit: SheetHit } | null)?.hit ?? nearest;
  }

  /**
   * The points of a curve of a view a pick can be of, by the curve's place
   * among the view's entities: the ends and the middle of a line, the
   * centre of a circle or an arc. A line is taken whole: a view draws an
   * edge in pieces wherever another line crosses it or hides part of it,
   * and a piece's end is no end of the edge ({@link wholeLine}).
   */
  static snapsOf(view: Pick<SheetView, 'scale' | 'drawing' | 'at' | 'breaks'>, entity: number): SheetSnap[] {
    const curve = view.drawing.entities[entity]?.curve;
    if (!curve) {
      return [];
    }
    const snap = (kind: SheetSnap['kind'], point: { x: number; y: number }): SheetSnap => ({ kind, point: [point.x, point.y], at: SheetPicking.toPaper(view, point) });
    if (curve.kind === 'line') {
      const whole = SheetPicking.wholeLine(view, entity) ?? curve;
      return [snap('start', whole.a), snap('end', whole.b), snap('center', { x: (whole.a.x + whole.b.x) / 2, y: (whole.a.y + whole.b.y) / 2 })];
    }
    if (curve.kind === 'circle' || curve.kind === 'arc') {
      return [snap('center', curve.center)];
    }
    return [];
  }

  /**
   * The line a piece of it is part of: the pieces of the view that draw
   * something of the model the piece draws (a source in common), lie on
   * one line and touch end to end, as one line from the first end to the
   * last. Null for an entity
   * that is no line.
   */
  static wholeLine(view: Pick<SheetView, 'drawing'>, entity: number): { a: { x: number; y: number }; b: { x: number; y: number } } | null {
    const own = view.drawing.entities[entity];
    if (!own || own.curve.kind !== 'line') {
      return null;
    }
    const { a, b } = own.curve;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (!(length > 0)) {
      return null;
    }
    const dir = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    const sources = new Set((own.sources ?? []).map(SheetPicking.sourceKey));
    // How near two pieces' ends are to be one line's: far under anything a view draws apart.
    const near = length * 1e-6 + 1e-9;
    const along = (p: { x: number; y: number }) => (p.x - a.x) * dir.x + (p.y - a.y) * dir.y;
    const off = (p: { x: number; y: number }) => Math.abs((p.x - a.x) * -dir.y + (p.y - a.y) * dir.x);
    const pieces: [number, number][] = [];
    for (const other of view.drawing.entities) {
      if (other.curve.kind !== 'line' || !(other.sources ?? []).some(source => sources.has(SheetPicking.sourceKey(source))) || off(other.curve.a) > near || off(other.curve.b) > near) {
        continue;
      }
      const [t0, t1] = [along(other.curve.a), along(other.curve.b)];
      pieces.push([Math.min(t0, t1), Math.max(t0, t1)]);
    }
    // Grown from the piece itself by every piece that touches what is there so far.
    let [from, to] = [0, length];
    for (let grew = true; grew;) {
      grew = false;
      for (const [t0, t1] of pieces) {
        if (t1 >= from - near && t0 <= to + near && (t0 < from - near || t1 > to + near)) {
          [from, to] = [Math.min(from, t0), Math.max(to, t1)];
          grew = true;
        }
      }
    }
    return { a: { x: a.x + dir.x * from, y: a.y + dir.y * from }, b: { x: a.x + dir.x * to, y: a.y + dir.y * to } };
  }

  /**
   * The middle of a cylinder seen from the side, when `entity` is one of
   * the two lines of its outline: the other is the line of the view that
   * draws the same faces of the model and runs beside it. The point a
   * reference of the cylinder stands for where a point is asked for — on
   * its axis, half way along. Null for an entity that is no such line.
   */
  static axisPoint(view: Pick<SheetView, 'drawing'>, entity: number): { x: number; y: number } | null {
    const own = view.drawing.entities[entity];
    const sources = own?.sources ?? [];
    // An outline is of faces alone: an edge among the sources is an edge of the model, which has no axis.
    if (!own || own.curve.kind !== 'line' || !own.layer.includes('outline') || sources.length === 0 || sources.some(source => source.sub.type !== 'face')) {
      return null;
    }
    const line = SheetPicking.wholeLine(view, entity);
    if (!line) {
      return null;
    }
    const key = sources.map(SheetPicking.sourceKey).sort().join('|');
    const length = Math.hypot(line.b.x - line.a.x, line.b.y - line.a.y);
    const dir = { x: (line.b.x - line.a.x) / length, y: (line.b.y - line.a.y) / length };
    const off = (p: { x: number; y: number }) => (p.x - line.a.x) * -dir.y + (p.y - line.a.y) * dir.x;
    for (const [place, other] of view.drawing.entities.entries()) {
      if (place === entity || other.curve.kind !== 'line' || (other.sources ?? []).map(SheetPicking.sourceKey).sort().join('|') !== key) {
        continue;
      }
      const beside = SheetPicking.wholeLine(view, place);
      if (!beside) {
        continue;
      }
      const [d0, d1] = [off(beside.a), off(beside.b)];
      // Beside it: parallel, and not a piece of the same line.
      if (Math.abs(d0 - d1) > length * 1e-6 + 1e-9 || Math.abs(d0) < length * 1e-6 + 1e-9) {
        continue;
      }
      return { x: (line.a.x + line.b.x + beside.a.x + beside.b.x) / 4, y: (line.a.y + line.b.y + beside.a.y + beside.b.y) / 4 };
    }
    return null;
  }

  private static sourceKey(source: DrawingSource): string {
    return `${source.body}:${source.sub.type}:${source.sub.index}`;
  }

  /** A hit as the pick the server reads. */
  static pickOf(hit: SheetHit): SheetPick {
    return {
      sources: hit.sources.map(source => ({ body: source.body, sub: { type: source.sub.type, index: source.sub.index } })),
      entity: hit.entity,
      ...(hit.snap ? { snap: hit.snap.kind, point: hit.snap.point } : {}),
    };
  }

  /** Whether two hits are of the same curve, and of the same point of it. */
  static same(a: SheetHit | null, b: SheetHit | null): boolean {
    if (a === null || b === null) {
      return a === b;
    }
    return a.viewId === b.viewId && a.entity === b.entity && a.snap?.kind === b.snap?.kind
      && a.snap?.point[0] === b.snap?.point[0] && a.snap?.point[1] === b.snap?.point[1];
  }

  /** How far `point` is from `curve`, both in the view's own coordinates. */
  static distance(curve: Curve2D, point: { x: number; y: number }): number {
    switch (curve.kind) {
      case 'line':
        return SheetPicking.toSegment(point, curve.a, curve.b);
      case 'circle':
        return Math.abs(Math.hypot(point.x - curve.center.x, point.y - curve.center.y) - curve.radius);
      case 'arc': {
        const turn = 2 * Math.PI;
        const bearing = Math.atan2(point.y - curve.center.y, point.x - curve.center.x);
        const from = (((bearing - curve.start) % turn) + turn) % turn;
        if (from <= curve.end - curve.start) {
          return Math.abs(Math.hypot(point.x - curve.center.x, point.y - curve.center.y) - curve.radius);
        }
        return Math.min(...[curve.start, curve.end].map((angle) => {
          const end = Curves.circlePoint(curve.center, curve.radius, angle);
          return Math.hypot(point.x - end.x, point.y - end.y);
        }));
      }
      default: {
        const points = Curves.sample(curve, SAMPLES);
        let nearest = Infinity;
        for (let i = 0; i + 1 < points.length; i++) {
          nearest = Math.min(nearest, SheetPicking.toSegment(point, points[i], points[i + 1]));
        }
        return nearest;
      }
    }
  }

  private static toSegment(point: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const square = dx * dx + dy * dy;
    const t = square === 0 ? 0 : Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / square));
    return Math.hypot(point.x - a.x - dx * t, point.y - a.y - dy * t);
  }
}
