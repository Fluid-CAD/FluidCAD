import { SectionLines, type SectionDirection, type SectionFrame } from '../../../../lib/drafting/section-line';
import { ViewMapping, type MapBreak, type ViewPlacement } from '../../../../lib/drafting/view-mapping';
import type { DrawingViewPoint } from '../../api';
import type { DrawingRow } from './drawing-payload';
import type { OverlayShape } from './sheet-labels';
import { SheetPicking, type SheetHit } from './sheet-picking';
import type { GhostPlacement, PaperBox, PaperDelta, PaperPoint } from './view-drag';

type Section = NonNullable<DrawingRow['section']>;
type Detail = NonNullable<DrawingRow['detail']>;
type Crop = NonNullable<DrawingRow['crop']>;
type Break = NonNullable<DrawingRow['breaks']>[number];
type Pair = [number, number];

/** A view of the sheet as a tool reads it: where it lies on the paper, and the model directions it draws. */
export type ToolView = {
  id: string;
  /** Where its model's origin is on the paper. */
  at: PaperPoint;
  /** The paper millimetres one unit of its drawing is drawn as. */
  factor: number;
  /** The box its curves fill on the paper. */
  box: PaperBox;
  frame: SectionFrame;
  /** `[paper, model]`. */
  scale: Pair;
  /** The strips a broken view leaves out: a point of it is on the paper where `ViewMapping` says. Absent for a view with no break. */
  breaks?: readonly MapBreak[];
  /** The box of its curves in its own coordinates; absent when it is not told. */
  extents?: PaperBox;
};

/** A tool's view as the shared rule of the paper and the drawing reads it. */
function placed(view: Pick<ToolView, 'at' | 'factor' | 'breaks'>): ViewPlacement {
  return { at: view.at, factor: view.factor, ...(view.breaks?.length ? { breaks: view.breaks } : {}) };
}

/** What a tool needs of the sheet on screen. */
export type ToolSheet = {
  readonly projection: 'first' | 'third';
  /** The view whose box holds `cursor`; null on the bare paper. */
  viewAt(cursor: PaperPoint): string | null;
  toolView(id: string): ToolView | null;
  /** The middle of the cylinder `hit` is an outline of, in its view's coordinates ({@link SheetPicking.axisPoint}); null for any other curve. */
  axisOf(hit: SheetHit): PaperPoint | null;
  /** The box a section of `parentId` seen along `sight` would fill, sitting towards `towards`, as near `cursor` as its line allows. */
  sectionGhost(parentId: string, sight: PaperPoint, towards: PaperPoint, cursor: PaperPoint): GhostPlacement | null;
};

/** A point a tool has taken: where it is, and the pick that names it when it was snapped to the model. */
export type ToolPoint = {
  /** In the parent view's plane, model lengths. */
  model: PaperPoint;
  paper: PaperPoint;
  /** The point as a request gives it: numbers, or the pick with the numbers to fall back on. */
  given: DrawingViewPoint;
  /** Whether it was snapped to the model: written as a reference. */
  snapped: boolean;
};

/** How long the arrows of a cutting line to be are drawn, and how far the line reaches past its view, in paper millimetres. */
const ARROW_MM = 7;
const ARROW_HEAD_MM = 2.6;
const OVERSHOOT_MM = 8;
/** The smallest circle a detail is made of, in paper millimetres: a click without a move is no radius. */
const MIN_RADIUS_MM = 1;
/** How many decimals a model length is sent with. */
const DECIMALS = 4;

function round(value: number, decimals = DECIMALS): number {
  const scale = 10 ** decimals;
  return Math.round(value * scale) / scale + 0;
}

function pair(point: PaperPoint): Pair {
  return [round(point.x), round(point.y)];
}

function inside(box: PaperBox, point: PaperPoint, margin = 0): boolean {
  return point.x >= box.min.x - margin && point.x <= box.max.x + margin && point.y >= box.min.y - margin && point.y <= box.max.y + margin;
}

/** Shapes a tool or a drag draws over the page. */
class Shapes {
  static line(a: PaperPoint, b: PaperPoint): OverlayShape {
    return { kind: 'line', a: [a.x, a.y], b: [b.x, b.y] };
  }

  static circle(center: PaperPoint, radius: number): OverlayShape {
    return { kind: 'arc', arc: { center: [center.x, center.y], radius, a0: 0, sweep: 2 * Math.PI } };
  }

  static box(box: PaperBox): OverlayShape[] {
    const corners: PaperPoint[] = [box.min, { x: box.max.x, y: box.min.y }, box.max, { x: box.min.x, y: box.max.y }];
    return corners.map((corner, index) => Shapes.line(corner, corners[(index + 1) % corners.length]));
  }

  /** An arrow leaving `from` along `sight`: how a cutting line shows the way its section is seen. */
  static arrow(from: PaperPoint, sight: PaperPoint): OverlayShape[] {
    const tip = { x: from.x + sight.x * ARROW_MM, y: from.y + sight.y * ARROW_MM };
    const base = { x: tip.x - sight.x * ARROW_HEAD_MM, y: tip.y - sight.y * ARROW_HEAD_MM };
    const side = { x: -sight.y * ARROW_HEAD_MM * 0.35, y: sight.x * ARROW_HEAD_MM * 0.35 };
    return [
      Shapes.line(from, base),
      { kind: 'fill', outline: [[tip.x, tip.y], [base.x + side.x, base.y + side.y], [base.x - side.x, base.y - side.y]] },
    ];
  }

  /** The line through `through` along `along`, across `box` and a little past it. */
  static across(box: PaperBox, through: PaperPoint, along: PaperPoint): [PaperPoint, PaperPoint] {
    const corners: PaperPoint[] = [box.min, { x: box.max.x, y: box.min.y }, box.max, { x: box.min.x, y: box.max.y }];
    const reach = corners.map(corner => (corner.x - through.x) * along.x + (corner.y - through.y) * along.y);
    const at = (distance: number): PaperPoint => ({ x: through.x + along.x * distance, y: through.y + along.y * distance });
    return [at(Math.min(...reach) - OVERSHOOT_MM), at(Math.max(...reach) + OVERSHOOT_MM)];
  }
}

/** A point of a view under the pointer, for a tool: snapped to the model where the pointer is on a centre, a midpoint or an end; else where the pointer is. */
export class ToolPoints {
  /**
   * `hit` is what the pane's picking found under `cursor`. A point of a
   * curve (its centre, its middle, an end), a circle pointed at by its
   * rim, which stands for its centre, and a cylinder pointed at by its
   * outline, which stands for the middle of its axis (`axis`, from
   * {@link ToolSheet.axisOf}), are taken as picks: the server writes the
   * reference that names them, so the cut follows the model. Anything else
   * is where the pointer is — on a whole millimetre of the paper when
   * `snap` — as two numbers.
   */
  static of(view: ToolView, hit: SheetHit | null, cursor: PaperPoint, snap: boolean, axis: PaperPoint | null = null): ToolPoint {
    const placement = placed(view);
    const toPaper = (point: PaperPoint): PaperPoint => ViewMapping.toPaper(placement, point);
    if (hit && hit.viewId === view.id) {
      const curved = hit.curve.kind === 'circle' || hit.curve.kind === 'arc';
      const model = hit.snap ? { x: hit.snap.point[0], y: hit.snap.point[1] } : curved ? { ...(hit.curve as { center: PaperPoint }).center } : axis;
      if (model) {
        return { model, paper: toPaper(model), given: { pick: SheetPicking.pickOf(hit), at: pair(model) }, snapped: true };
      }
    }
    const paper = snap ? { x: Math.round(cursor.x), y: Math.round(cursor.y) } : { ...cursor };
    const local = ViewMapping.toDrawing(placement, paper);
    const model = { x: round(local.x), y: round(local.y) };
    return { model, paper: toPaper(model), given: pair(model), snapped: false };
  }
}

/** What the section tool asks for when its last click lands: a section of `parentId`. */
export type SectionToolResult = {
  parentId: string;
  through: DrawingViewPoint[];
  direction?: SectionDirection;
  /** The points are places an offset section passes through: its line steps between them. */
  stepped?: true;
  flip: boolean;
  at: Pair;
};

type SectionStep =
  | { step: 'first' }
  | { step: 'line'; parent: ToolView; points: ToolPoint[] };

/**
 * The section view tool, with no DOM in it: what each click takes, what is
 * drawn as the pointer moves, and the section its last click makes.
 *
 * The first click is on a view: it names the view to cut and a point of
 * the cutting line. A click beside the view then places the section: the
 * line runs through the one point, upright, or level after
 * {@link toggleDirection}. A click in the view is another point instead.
 * Two points are the line between them — squared to level or upright when
 * it is within a few degrees of it — or, after {@link toggleDirection}, two
 * places an offset section passes through; three points or more are always
 * that: a stepped line, upright or level, which passes through each and
 * steps halfway between one and the next ({@link SectionLines.stepped}, the
 * rule the engine cuts by). {@link removeLast} takes the last point back.
 * The section sits on the side of the line the pointer is on, and is
 * flipped to be seen from there by the sheet's projection.
 */
export class SectionTool {
  /** The points of a cutting line snap to the model. */
  readonly snaps = true;
  private state: SectionStep = { step: 'first' };
  private direction: SectionDirection = 'vertical';
  /** Two points read as places a stepped line passes through, not as the line itself. */
  private steppedPair = false;

  constructor(private readonly sheet: ToolSheet) {}

  /** `'first'` before a view is named, `'line'` with one point, `'place'` with two or more. */
  get step(): 'first' | 'line' | 'place' {
    return this.state.step === 'first' ? 'first' : this.state.points.length > 1 ? 'place' : 'line';
  }

  get lineDirection(): SectionDirection {
    return this.direction;
  }

  /** Whether the points are places a stepped line passes through. */
  get stepped(): boolean {
    return this.state.step === 'line' && (this.state.points.length > 2 || (this.state.points.length === 2 && this.steppedPair));
  }

  /** The view being cut, once the first click named it. */
  get parentId(): string | null {
    return this.state.step === 'first' ? null : this.state.parent.id;
  }

  /** The points taken so far: what the pane keeps lit. */
  get points(): ToolPoint[] {
    return this.state.step === 'first' ? [] : [...this.state.points];
  }

  /**
   * Tab. A line through one point, and a stepped one, runs the other way.
   * Two points go round: the line between them, a stepped line through
   * them upright, then level.
   */
  toggleDirection(): void {
    const count = this.state.step === 'first' ? 0 : this.state.points.length;
    if (count !== 2) {
      this.direction = this.direction === 'vertical' ? 'horizontal' : 'vertical';
      return;
    }
    if (!this.steppedPair) {
      this.steppedPair = true;
      this.direction = this.followed('vertical') ? 'vertical' : 'horizontal';
    } else if (this.direction === 'vertical' && this.followed('horizontal')) {
      this.direction = 'horizontal';
    } else {
      this.steppedPair = false;
    }
  }

  /** Start over on a sheet drawn anew: what was taken names curves of the render before. */
  restart(): void {
    this.state = { step: 'first' };
    this.steppedPair = false;
  }

  /** One step back; false when there is none left and the tool is to be put down. */
  back(): boolean {
    return this.removeLast();
  }

  /** Backspace: the last point taken goes; false when there is none. */
  removeLast(): boolean {
    const state = this.state;
    if (state.step === 'first') {
      return false;
    }
    if (state.points.length === 1) {
      this.restart();
      return true;
    }
    this.state = { step: 'line', parent: state.parent, points: state.points.slice(0, -1) };
    if (state.points.length - 1 < 2) {
      this.steppedPair = false;
    }
    return true;
  }

  hint(): string {
    const state = this.state;
    const turn = this.direction === 'vertical' ? 'Tab: level cut' : 'Tab: upright cut';
    if (state.step === 'first') {
      return `Section view: click where the cut goes through a view — a centre or a midpoint snaps · ${turn} · Esc to finish`;
    }
    if (state.points.length === 1) {
      return `Click beside the view to place the section, on the side it is seen from — or in the view for another point of the line · ${turn} · Esc to go back`;
    }
    const kind = this.stepped ? `Offset section, stepped ${this.direction === 'vertical' ? 'up' : 'across'} the sheet` : 'Section along the line';
    const next = state.points.length === 2
      ? (this.stepped ? 'Tab: another way' : 'Tab: stepped through the two points')
      : turn;
    return `${kind}: click beside the view to place it — or in the view for another point · ${next} · Backspace: last point off`;
  }

  /** A click: null while the tool waits for more, the section to make once it has all. */
  click(cursor: PaperPoint, hit: SheetHit | null, snap: boolean): SectionToolResult | null {
    const state = this.state;
    if (state.step === 'first') {
      const parent = this.viewUnder(cursor, hit);
      if (parent) {
        this.state = { step: 'line', parent, points: [ToolPoints.of(parent, hit, cursor, snap, hit ? this.sheet.axisOf(hit) : null)] };
      }
      return null;
    }
    if (this.within(state.parent, cursor, hit)) {
      const next = this.next(state, hit, cursor, snap);
      const last = state.points[state.points.length - 1];
      // The same point twice fixes nothing more: the line stays as it is.
      if (Math.hypot(next.paper.x - last.paper.x, next.paper.y - last.paper.y) > 1e-6) {
        const points = [...state.points, next];
        this.state = { step: 'line', parent: state.parent, points };
        if (points.length > 2 && !this.followed(this.direction) && this.followed(this.direction === 'vertical' ? 'horizontal' : 'vertical')) {
          // The points follow one another the other way: the line runs that way.
          this.direction = this.direction === 'vertical' ? 'horizontal' : 'vertical';
        }
      }
      return null;
    }
    const made = this.placed(state, cursor);
    if (!made) {
      return null;
    }
    const stepped = this.stepped;
    return {
      parentId: state.parent.id,
      through: state.points.map(point => point.given),
      ...(state.points.length === 1 || stepped ? { direction: this.direction } : {}),
      ...(stepped ? { stepped: true as const } : {}),
      flip: made.flip,
      at: [Math.round(made.ghost.at.x * 10) / 10 + 0, Math.round(made.ghost.at.y * 10) / 10 + 0],
    };
  }

  /** What to draw with the pointer at `cursor`: the cutting line to be, its arrows, and the box of the section. */
  preview(cursor: PaperPoint, hit: SheetHit | null, snap: boolean): OverlayShape[] {
    const state = this.state;
    if (state.step === 'first') {
      const parent = this.viewUnder(cursor, hit);
      if (!parent) {
        return [];
      }
      const point = ToolPoints.of(parent, hit, cursor, snap, hit ? this.sheet.axisOf(hit) : null);
      const [from, to] = Shapes.across(parent.box, point.paper, this.direction === 'vertical' ? { x: 0, y: 1 } : { x: 1, y: 0 });
      return [Shapes.line(from, to)];
    }
    if (this.within(state.parent, cursor, hit)) {
      // The line as it would be with the point under the pointer taken.
      const next = this.next(state, hit, cursor, snap);
      const points = [...state.points, next];
      const path = points.length > 2 || this.steppedPair ? this.path(state.parent, points) : points.map(point => point.paper);
      return SectionDrag.lineShapes(path ?? points.map(point => point.paper));
    }
    const made = this.placed(state, cursor);
    if (!made) {
      // A stepped line its points do not follow: shown as they are, with nothing to place.
      return SectionDrag.lineShapes(state.points.map(point => point.paper));
    }
    return [
      ...SectionDrag.lineShapes(made.path),
      ...Shapes.arrow(made.path[0], made.sight),
      ...Shapes.arrow(made.path[made.path.length - 1], made.sight),
      ...Shapes.box(made.ghost.box),
    ];
  }

  /** The view a first click is on: the one the curve pointed at is of, else the one whose box the pointer is in. */
  private viewUnder(cursor: PaperPoint, hit: SheetHit | null): ToolView | null {
    const id = hit?.viewId ?? this.sheet.viewAt(cursor);
    return id === null ? null : this.sheet.toolView(id);
  }

  /** Whether the pointer is still in the view being cut: the click is another point then, not a place for the section. */
  private within(parent: ToolView, cursor: PaperPoint, hit: SheetHit | null): boolean {
    return hit?.viewId === parent.id || inside(parent.box, cursor);
  }

  /** The point a click in the view would add: snapped to the model, else — the second of two — squared to the first. */
  private next(state: Extract<SectionStep, { step: 'line' }>, hit: SheetHit | null, cursor: PaperPoint, snap: boolean): ToolPoint {
    const taken = ToolPoints.of(state.parent, hit, cursor, snap, hit ? this.sheet.axisOf(hit) : null);
    if (taken.snapped || !snap || state.points.length !== 1) {
      return taken;
    }
    const squared = SectionLines.squared(state.points[0].paper, taken.paper);
    return ToolPoints.of(state.parent, null, squared, snap);
  }

  /** Whether the points taken follow one another along a stepped line that runs `direction`. */
  private followed(direction: SectionDirection): boolean {
    return this.state.step === 'line' && SectionLines.stepped(this.state.points.map(point => point.model), direction) !== null;
  }

  /** The stepped line through `points`, on the paper: past the view's outline at both ends. Null when they do not follow one another the way the line runs. */
  private path(parent: ToolView, points: readonly ToolPoint[]): PaperPoint[] | null {
    return SectionDrag.steppedPath(points.map(point => point.model), this.direction, parent);
  }

  /** The section as it would be placed with the pointer at `cursor`: flipped or not, its line as drawn, and its ghost. */
  private placed(state: Extract<SectionStep, { step: 'line' }>, cursor: PaperPoint): { flip: boolean; sight: PaperPoint; path: PaperPoint[]; ghost: GhostPlacement } | null {
    const stepped = this.stepped;
    // A stepped line is seen as a line through one point is: by the way it runs.
    const points = (stepped ? state.points.slice(0, 1) : state.points).map(point => point.paper);
    const direction = state.points.length === 1 || stepped ? this.direction : null;
    const flip = SectionLines.flipToward(points, direction, this.sheet.projection, cursor);
    const sight = SectionLines.sight(points, direction, flip);
    if (!sight) {
      return null;
    }
    const path = stepped ? this.path(state.parent, state.points)
      : state.points.length === 1 ? Shapes.across(state.parent.box, state.points[0].paper, { x: sight.y, y: -sight.x })
      : state.points.map(point => point.paper);
    const ghost = path ? this.sheet.sectionGhost(state.parent.id, sight, SectionLines.towards(sight, this.sheet.projection), cursor) : null;
    if (!path || !ghost) {
      return null;
    }
    return { flip, sight, path, ghost };
  }
}

/** What the auxiliary view tool asks for when its last click lands: a view of `parentId` folded about an edge of it. */
export type AuxiliaryToolResult = {
  parentId: string;
  /** The edge: the pick of something straight in the parent. */
  edge: DrawingViewPoint[];
  flip: boolean;
  at: Pair;
};

type AuxiliaryStep =
  | { step: 'edge' }
  | { step: 'place'; parent: ToolView; hit: SheetHit; ends: [PaperPoint, PaperPoint] };

/**
 * The auxiliary view tool, with no DOM in it: a click on a straight line
 * of a view — an edge, or a flat face the view sees edge-on — names the
 * edge to fold about, and a click beside it places the view: on the side
 * the pointer is on, flipped when that is not the side a view seen from
 * outside the part sits on ({@link SectionLines.outside}, the engine's own
 * reading of a referenced edge).
 */
export class AuxiliaryTool {
  /** The edge is picked whole: no point of it. */
  readonly snaps = false;
  private state: AuxiliaryStep = { step: 'edge' };

  constructor(private readonly sheet: ToolSheet) {}

  get step(): AuxiliaryStep['step'] {
    return this.state.step;
  }

  get parentId(): string | null {
    return this.state.step === 'edge' ? null : this.state.parent.id;
  }

  /** The edge's two ends once it is taken: what the pane keeps marked. */
  get points(): ToolPoint[] {
    return [];
  }

  /** The curve taken as the edge, for the pane to keep lit. */
  get picked(): SheetHit | null {
    return this.state.step === 'place' ? this.state.hit : null;
  }

  restart(): void {
    this.state = { step: 'edge' };
  }

  back(): boolean {
    if (this.state.step === 'place') {
      this.state = { step: 'edge' };
      return true;
    }
    return false;
  }

  hint(): string {
    return this.state.step === 'edge'
      ? 'Auxiliary view: click a straight edge of a view — or a flat face it sees edge-on — to look square at · Esc to finish'
      : 'Move to the side the view goes on and click to place it · Esc to go back';
  }

  click(cursor: PaperPoint, hit: SheetHit | null): AuxiliaryToolResult | null {
    const state = this.state;
    if (state.step === 'edge') {
      const parent = hit && hit.curve.kind === 'line' ? this.sheet.toolView(hit.viewId) : null;
      if (hit && hit.curve.kind === 'line' && parent) {
        const { snap: _snap, ...whole } = hit;
        this.state = { step: 'place', parent, hit: whole, ends: [{ ...hit.curve.a }, { ...hit.curve.b }] };
      }
      return null;
    }
    const made = this.placed(state, cursor);
    if (!made) {
      return null;
    }
    return {
      parentId: state.parent.id,
      edge: [{ pick: SheetPicking.pickOf(state.hit) }],
      flip: made.flip,
      at: [Math.round(made.ghost.at.x * 10) / 10 + 0, Math.round(made.ghost.at.y * 10) / 10 + 0],
    };
  }

  preview(cursor: PaperPoint): OverlayShape[] {
    const state = this.state;
    if (state.step === 'edge') {
      return [];
    }
    const made = this.placed(state, cursor);
    const placement = placed(state.parent);
    const [a, b] = state.ends.map(end => ViewMapping.toPaper(placement, end));
    if (!made) {
      return [Shapes.line(a, b)];
    }
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    return [Shapes.line(a, b), ...Shapes.arrow(middle, made.sight), ...Shapes.box(made.ghost.box)];
  }

  private placed(state: Extract<AuxiliaryStep, { step: 'place' }>, cursor: PaperPoint): { flip: boolean; sight: PaperPoint; ghost: GhostPlacement } | null {
    const box = state.parent.extents;
    const outside = SectionLines.outside(state.ends[0], state.ends[1], box ? { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2 } : null);
    if (!outside) {
      return null;
    }
    const from = ViewMapping.toPaper(placed(state.parent), state.ends[0]);
    const towards = SectionLines.towards(outside, this.sheet.projection);
    const flip = (cursor.x - from.x) * towards.x + (cursor.y - from.y) * towards.y < 0;
    const sight = flip ? { x: -outside.x + 0, y: -outside.y + 0 } : outside;
    const ghost = this.sheet.sectionGhost(state.parent.id, sight, SectionLines.towards(sight, this.sheet.projection), cursor);
    return ghost ? { flip, sight, ghost } : null;
  }
}

/** What the detail tool asks for when its last click lands: a detail of `parentId`, of a circle or of a rectangle. */
export type DetailToolResult = {
  parentId: string;
  /** Where the middle of the circle or of the rectangle lands on the sheet. */
  at: Pair;
} & ({ center: DrawingViewPoint; /** A model length. */ radius: number } | { rectangle: [DrawingViewPoint, DrawingViewPoint] });

type DetailStep =
  | { step: 'center' }
  | { step: 'radius'; parent: ToolView; center: ToolPoint }
  | { step: 'place'; parent: ToolView; center: ToolPoint; radius: number; corner: ToolPoint | null };

/** How many times its parent's scale a detail is drawn at unless told. */
const DETAIL_ENLARGEMENT = 2;

/**
 * The detail view tool, with no DOM in it: a click on a view is the centre
 * of the circle (snapped to the model as a section's point is), a second
 * click its radius, a third where the detail goes on the sheet. After
 * {@link toggleShape} the detail is a rectangle instead: the first click is
 * one corner, the second the opposite one. The first two clicks may be one
 * drag, press to release ({@link takesDrag}); where the detail goes is
 * always a click of its own.
 */
export class DetailTool {
  readonly snaps = true;
  private state: DetailStep = { step: 'center' };
  private rectangle = false;

  constructor(private readonly sheet: ToolSheet) {}

  get step(): DetailStep['step'] {
    return this.state.step;
  }

  /** What the detail is cut to. */
  get shape(): 'circle' | 'rectangle' {
    return this.rectangle ? 'rectangle' : 'circle';
  }

  get parentId(): string | null {
    return this.state.step === 'center' ? null : this.state.parent.id;
  }

  /** The next click is the first of the two that draw the boundary: a press there may be dragged to the second. */
  get takesDrag(): boolean {
    return this.state.step === 'center';
  }

  get points(): ToolPoint[] {
    const state = this.state;
    return state.step === 'center' ? [] : state.step === 'place' && state.corner ? [state.center, state.corner] : [state.center];
  }

  /** Tab, before the shape is drawn: a circle, or a rectangle. */
  toggleShape(): void {
    if (this.state.step !== 'place') {
      this.rectangle = !this.rectangle;
    }
  }

  restart(): void {
    this.state = { step: 'center' };
  }

  back(): boolean {
    if (this.state.step === 'place') {
      this.state = { step: 'radius', parent: this.state.parent, center: this.state.center };
      return true;
    }
    if (this.state.step === 'radius') {
      this.state = { step: 'center' };
      return true;
    }
    return false;
  }

  hint(): string {
    const other = this.rectangle ? 'Tab: a circle' : 'Tab: a rectangle';
    switch (this.state.step) {
      case 'center':
        return this.rectangle
          ? `Detail view: drag across the detail on a view, or click two opposite corners — a centre or a midpoint snaps · ${other} · Esc to finish`
          : `Detail view: drag from the centre of the detail out to its size on a view, or click the two — a centre or a midpoint snaps · ${other} · Esc to finish`;
      case 'radius':
        return this.rectangle
          ? `Let go at the opposite corner, or click it · ${other} · Esc to go back`
          : `Let go at the size of the circle, or click it · ${other} · Esc to go back`;
      case 'place':
        return 'Click where the detail goes on the sheet · Esc to go back';
    }
  }

  click(cursor: PaperPoint, hit: SheetHit | null, snap: boolean): DetailToolResult | null {
    const state = this.state;
    if (state.step === 'center') {
      const id = hit?.viewId ?? this.sheet.viewAt(cursor);
      const parent = id === null ? null : this.sheet.toolView(id);
      if (parent) {
        this.state = { step: 'radius', parent, center: ToolPoints.of(parent, hit, cursor, snap, hit ? this.sheet.axisOf(hit) : null) };
      }
      return null;
    }
    if (state.step === 'radius') {
      if (this.rectangle) {
        const corner = ToolPoints.of(state.parent, hit?.viewId === state.parent.id ? hit : null, cursor, snap, hit ? this.sheet.axisOf(hit) : null);
        // Two corners in one line span no rectangle.
        if (Math.abs(corner.model.x - state.center.model.x) > 1e-9 && Math.abs(corner.model.y - state.center.model.y) > 1e-9) {
          this.state = { step: 'place', parent: state.parent, center: state.center, radius: 0, corner };
        }
        return null;
      }
      const radius = DetailTool.radiusAt(state.center, cursor, snap);
      if (radius !== null) {
        this.state = { step: 'place', parent: state.parent, center: state.center, radius, corner: null };
      }
      return null;
    }
    const to = snap ? { x: Math.round(cursor.x), y: Math.round(cursor.y) } : cursor;
    const at: Pair = [Math.round(to.x * 10) / 10 + 0, Math.round(to.y * 10) / 10 + 0];
    return state.corner
      ? { parentId: state.parent.id, rectangle: [state.center.given, state.corner.given], at }
      : { parentId: state.parent.id, center: state.center.given, radius: round(state.radius / state.parent.factor), at };
  }

  preview(cursor: PaperPoint, snap: boolean, hit: SheetHit | null = null): OverlayShape[] {
    const state = this.state;
    if (state.step === 'center') {
      return [];
    }
    if (state.step === 'radius') {
      if (this.rectangle) {
        const corner = ToolPoints.of(state.parent, hit?.viewId === state.parent.id ? hit : null, cursor, snap, hit ? this.sheet.axisOf(hit) : null);
        return Shapes.box(boxOf(state.center.paper, corner.paper));
      }
      const radius = DetailTool.radiusAt(state.center, cursor, snap);
      return radius === null ? [] : [Shapes.circle(state.center.paper, radius), Shapes.line(state.center.paper, cursor)];
    }
    const at = snap ? { x: Math.round(cursor.x), y: Math.round(cursor.y) } : cursor;
    if (state.corner) {
      const box = boxOf(state.center.paper, state.corner.paper);
      const [w, h] = [(box.max.x - box.min.x) * DETAIL_ENLARGEMENT, (box.max.y - box.min.y) * DETAIL_ENLARGEMENT];
      // The detail's own rectangle: the parent's, as much larger as the detail is drawn.
      return [...Shapes.box(box), ...Shapes.box({ min: { x: at.x - w / 2, y: at.y - h / 2 }, max: { x: at.x + w / 2, y: at.y + h / 2 } })];
    }
    return [
      Shapes.circle(state.center.paper, state.radius),
      // The detail's own circle: the parent's, as much larger as the detail is drawn.
      Shapes.circle(at, state.radius * DETAIL_ENLARGEMENT),
    ];
  }

  /** The radius the pointer gives, in paper millimetres — whole ones when `snap`; null for one too small to be a circle. */
  private static radiusAt(center: ToolPoint, cursor: PaperPoint, snap: boolean): number | null {
    const distance = Math.hypot(cursor.x - center.paper.x, cursor.y - center.paper.y);
    const radius = snap ? Math.round(distance) : distance;
    return radius >= MIN_RADIUS_MM ? radius : null;
  }
}

function boxOf(a: PaperPoint, b: PaperPoint): PaperBox {
  return { min: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) }, max: { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) } };
}

/** What a view is cropped to, as a request gives it: in the view's own plane, model lengths. */
export type CropShape = { center: Pair; radius: number } | { from: Pair; to: Pair };

/** What the crop tool asks for when its second click lands. */
export type CropToolResult = { viewId: string; crop: CropShape };

/**
 * The crop tool, with no DOM in it: two clicks on the view to crop — two
 * opposite corners of a rectangle, or after {@link toggleShape} the centre
 * of a circle and a point of its rim — or one drag from the first to the
 * second ({@link takesDrag}). The shape is in the view's own plane: the
 * view shows what lies inside it.
 */
export class CropTool {
  /** A crop is placed by hand: it names nothing of the model. */
  readonly snaps = false;
  private first: PaperPoint | null = null;
  private circle = false;

  constructor(private readonly view: ToolView) {}

  get viewId(): string {
    return this.view.id;
  }

  get shape(): 'circle' | 'rectangle' {
    return this.circle ? 'circle' : 'rectangle';
  }

  /** The next click is the first of the two: a press there may be dragged to the second. */
  get takesDrag(): boolean {
    return this.first === null;
  }

  get points(): ToolPoint[] {
    return [];
  }

  /** Tab: a rectangle, or a circle. */
  toggleShape(): void {
    this.circle = !this.circle;
  }

  restart(): void {
    this.first = null;
  }

  back(): boolean {
    if (this.first) {
      this.first = null;
      return true;
    }
    return false;
  }

  hint(): string {
    const other = this.circle ? 'Tab: a rectangle' : 'Tab: a circle';
    if (!this.first) {
      return this.circle
        ? `Crop: drag from the centre of what the view keeps out to its rim, or click the two · ${other} · Esc to cancel`
        : `Crop: drag across what the view keeps, or click two opposite corners · ${other} · Esc to cancel`;
    }
    return this.circle ? `Let go at the size of the circle, or click it · ${other} · Esc to go back` : `Let go at the opposite corner, or click it · ${other} · Esc to go back`;
  }

  click(cursor: PaperPoint, snap: boolean): CropToolResult | null {
    const at = CropTool.at(cursor, snap);
    if (!this.first) {
      this.first = at;
      return null;
    }
    const crop = this.cropAt(at);
    return crop ? { viewId: this.view.id, crop } : null;
  }

  preview(cursor: PaperPoint, snap: boolean): OverlayShape[] {
    if (!this.first) {
      return [];
    }
    const at = CropTool.at(cursor, snap);
    if (this.circle) {
      const radius = Math.hypot(at.x - this.first.x, at.y - this.first.y);
      return radius >= MIN_RADIUS_MM ? [Shapes.circle(this.first, radius)] : [];
    }
    return Shapes.box(boxOf(this.first, at));
  }

  private static at(cursor: PaperPoint, snap: boolean): PaperPoint {
    return snap ? { x: Math.round(cursor.x), y: Math.round(cursor.y) } : { ...cursor };
  }

  /** The crop the two points give, in the view's plane; null for a shape of no size. */
  private cropAt(second: PaperPoint): CropShape | null {
    const placement = placed(this.view);
    const a = ViewMapping.toDrawing(placement, this.first!);
    const b = ViewMapping.toDrawing(placement, second);
    if (this.circle) {
      const radius = Math.hypot(b.x - a.x, b.y - a.y);
      return radius * this.view.factor >= MIN_RADIUS_MM ? { center: pair(a), radius: round(radius) } : null;
    }
    return Math.abs(b.x - a.x) * this.view.factor >= MIN_RADIUS_MM && Math.abs(b.y - a.y) * this.view.factor >= MIN_RADIUS_MM ? { from: pair(a), to: pair(b) } : null;
  }
}

/** What the break tool asks for when its second click lands. */
export type BreakToolResult = { viewId: string; break: { from: number; to: number; direction: 'horizontal' | 'vertical' } };

/**
 * The break tool, with no DOM in it: two clicks on the view to shorten, one
 * at each end of the strip to leave out — across the sheet, or after
 * {@link toggleDirection} up it — or one drag from one end to the other
 * ({@link takesDrag}). Both are read in the view's own plane, through the
 * breaks it has already.
 */
export class BreakTool {
  readonly snaps = false;
  private first: PaperPoint | null = null;
  private direction: 'horizontal' | 'vertical' = 'horizontal';

  constructor(private readonly view: ToolView) {}

  get viewId(): string {
    return this.view.id;
  }

  get breakDirection(): 'horizontal' | 'vertical' {
    return this.direction;
  }

  /** The next click is the first of the two: a press there may be dragged to the second. */
  get takesDrag(): boolean {
    return this.first === null;
  }

  get points(): ToolPoint[] {
    return [];
  }

  /** Tab: the view is shortened across the sheet, or up it. */
  toggleDirection(): void {
    this.direction = this.direction === 'horizontal' ? 'vertical' : 'horizontal';
  }

  restart(): void {
    this.first = null;
  }

  back(): boolean {
    if (this.first) {
      this.first = null;
      return true;
    }
    return false;
  }

  hint(): string {
    const other = this.direction === 'horizontal' ? 'Tab: shorten it up the sheet' : 'Tab: shorten it across the sheet';
    return this.first
      ? `Let go where the strip to leave out ends, or click there · ${other} · Esc to go back`
      : `Break: drag across the strip to leave out of the view, or click where it starts and where it ends · ${other} · Esc to cancel`;
  }

  click(cursor: PaperPoint, snap: boolean): BreakToolResult | null {
    const at = snap ? { x: Math.round(cursor.x), y: Math.round(cursor.y) } : { ...cursor };
    if (!this.first) {
      this.first = at;
      return null;
    }
    const axis = this.direction === 'horizontal' ? 'x' : 'y';
    const placement = placed(this.view);
    const [from, to] = [ViewMapping.toDrawing(placement, this.first)[axis], ViewMapping.toDrawing(placement, at)[axis]];
    if (!(Math.abs(to - from) * this.view.factor >= MIN_RADIUS_MM)) {
      return null;
    }
    return { viewId: this.view.id, break: { from: round(Math.min(from, to)), to: round(Math.max(from, to)), direction: this.direction } };
  }

  preview(cursor: PaperPoint, snap: boolean): OverlayShape[] {
    const at = snap ? { x: Math.round(cursor.x), y: Math.round(cursor.y) } : cursor;
    return [...(this.first ? [this.lineAt(this.first)] : []), this.lineAt(at)];
  }

  /** A break line through `at`: across the view's box, and a little past it. */
  private lineAt(at: PaperPoint): OverlayShape {
    const { box } = this.view;
    return this.direction === 'horizontal'
      ? Shapes.line({ x: at.x, y: box.min.y - BREAK_PAST_MM }, { x: at.x, y: box.max.y + BREAK_PAST_MM })
      : Shapes.line({ x: box.min.x - BREAK_PAST_MM, y: at.y }, { x: box.max.x + BREAK_PAST_MM, y: at.y });
  }
}

/** How far a break line being placed or dragged runs past its view, in paper millimetres. */
const BREAK_PAST_MM = 3;

/** What a drag of a cutting line writes, and what is drawn of it meanwhile. */
export type CutDrag = {
  /** The statement's points, in turn: the numbers of each one moved, null for one left as written. */
  through: (Pair | null)[];
  /** The line as it would be drawn, on the paper. */
  paper: PaperPoint[];
};

/** What a drag of a detail's circle writes, and the circle as drawn meanwhile. */
export type CircleDrag = {
  center?: Pair;
  radius?: number;
  paper: { center: PaperPoint; radius: number };
};

/** What a drag of a detail's rectangle writes — its two corners, null for one left as written — and the rectangle as drawn meanwhile. */
export type RectangleDrag = { corners: [Pair | null, Pair | null]; paper: PaperBox };

/** What a drag of a view's crop writes, and the shape as drawn meanwhile: a box, or a circle. */
export type CropDrag = { crop: CropShape; paper: PaperBox | { center: PaperPoint; radius: number } };

/** What a drag of a break line writes — the coordinate of the strip's end it is — and where the line is drawn meanwhile, along the break's direction. */
export type BreakDrag = { index: number; from?: number; to?: number; paper: number };

/**
 * The arithmetic of dragging what a view shows of itself or of a view made
 * of it — a section's cutting line, a detail's circle or rectangle, a
 * crop, a break line — with no DOM in it. Lengths come in paper
 * millimetres; what is written is in the view's plane, model lengths, read
 * through the view's breaks ({@link ViewMapping}).
 *
 * A point the statement gives as a reference is anchored to the model; one
 * that is dragged is written as numbers from then on — the drag asks
 * nothing, and one undo brings the reference back.
 */
export class SectionDrag {
  /**
   * Where each point of a cutting line's statement is, in the parent's
   * plane and on the paper: what the row tells (`points`), else — a row of
   * an engine that tells none — the line's own ends when the statement
   * gives as many. Null for a line with no points to take: one the part's
   * `section()` gives, one that did not build.
   */
  static pointsOf(section: Section): { model: Pair[]; paper: Pair[] } | null {
    if (section.points) {
      return section.points;
    }
    const line = section.line;
    return line && section.through.length >= 2 && section.through.length === line.model.length ? line : null;
  }

  /** Whether each point of a cutting line is taken by itself: a line through two points or more. */
  static hasEnds(section: Section): boolean {
    return section.line !== null && (SectionDrag.pointsOf(section)?.model.length ?? 0) >= 2;
  }

  /** Whether the whole line can be dragged: any line the statement's own points give. */
  static movable(section: Section): boolean {
    return section.line !== null && section.line.model.length >= 2 && !section.named && (section.through.length === 1 || SectionDrag.hasEnds(section));
  }

  /** The line as it is drawn, corner by corner, on the paper. */
  static drawn(section: Section): PaperPoint[] {
    return (section.path ?? section.line)?.paper.map(([x, y]) => ({ x, y })) ?? [];
  }

  /**
   * The stepped line through `points` (the parent's plane) as the engine
   * would draw it on `parent`: by the shared rule, past the parent's
   * outline at both ends. Null when the points do not follow one another
   * the way the line runs.
   */
  static steppedPath(points: readonly PaperPoint[], direction: SectionDirection | null, parent: ToolView, reach: { low: number; high: number } | null = null): PaperPoint[] | null {
    const placement = placed(parent);
    let ends = reach;
    if (!ends) {
      const run = SectionLines.run(direction);
      const { box } = parent;
      const along = [box.min, { x: box.max.x, y: box.min.y }, box.max, { x: box.min.x, y: box.max.y }].map((corner) => {
        const model = ViewMapping.toDrawing(placement, corner);
        return model.x * run.x + model.y * run.y;
      });
      const past = OVERSHOOT_MM / parent.factor;
      ends = { low: Math.min(...along) - past, high: Math.max(...along) + past };
    }
    return SectionLines.stepped(points, direction, ends)?.map(point => ViewMapping.toPaper(placement, point)) ?? null;
  }

  /**
   * The line as it would be drawn through `points`, the statement's own in
   * the parent's plane, for the kind of section it is: the stepped line of
   * an offset one, from the middle to the end of a half one, else from
   * point to point. Null for points that make no line.
   */
  private static redrawn(section: Section, points: readonly PaperPoint[], parent: ViewPlacement): PaperPoint[] | null {
    const paper = (point: PaperPoint) => ViewMapping.toPaper(parent, point);
    if (section.stepped) {
      // As far as the line reaches now: its ends are the parent's outline, which the drag does not move.
      const run = SectionLines.run(section.direction);
      const ends = (section.path ?? section.line)?.model.map(([x, y]) => x * run.x + y * run.y) ?? [];
      const reach = ends.length >= 2 ? { low: Math.min(...ends), high: Math.max(...ends) } : null;
      return SectionLines.stepped(points, section.direction, reach)?.map(paper) ?? null;
    }
    if (section.half && points.length === 2) {
      const middle = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
      return [paper(middle), paper(section.half === 'end' ? points[1] : points[0])];
    }
    return points.map(paper);
  }

  /**
   * The whole line moved by `delta`. A line through one point slides
   * across itself only — along itself it is the same cut — and its point
   * keeps the place along the line the statement gave it; a point that was
   * a reference is taken at the middle of the line as it is drawn. A line
   * through several points moves with all of them, each written as
   * numbers. `parent`: the parent view as it lies on the paper — its
   * factor alone for a view with no break.
   */
  static moveLine(section: Section, delta: PaperDelta, parent: number | ViewPlacement): CutDrag | null {
    const line = section.line;
    const placement: ViewPlacement | null = typeof parent === 'number' ? null : parent;
    const factor = typeof parent === 'number' ? parent : parent.factor;
    if (!line || !SectionDrag.movable(section) || !(factor > 0)) {
      return null;
    }
    const paper = line.paper.map(([x, y]) => ({ x, y }));
    if (section.through.length === 1) {
      const [a, b] = [paper[0], paper[paper.length - 1]];
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (!(length > 0)) {
        return null;
      }
      const across = { x: -(b.y - a.y) / length, y: (b.x - a.x) / length };
      const reach = delta.dx * across.x + delta.dy * across.y;
      const shift = { x: across.x * reach, y: across.y * reach };
      const [given] = section.through;
      const [m0, m1] = [line.model[0], line.model[line.model.length - 1]];
      const base = given.kind === 'point' ? { x: given.at[0], y: given.at[1] } : { x: (m0[0] + m1[0]) / 2, y: (m0[1] + m1[1]) / 2 };
      const moved = placement
        ? ViewMapping.toDrawing(placement, { x: ViewMapping.toPaper(placement, base).x + shift.x, y: ViewMapping.toPaper(placement, base).y + shift.y })
        : { x: base.x + shift.x / factor, y: base.y + shift.y / factor };
      return {
        through: [pair(moved)],
        paper: paper.map(point => ({ x: point.x + shift.x, y: point.y + shift.y })),
      };
    }
    const points = SectionDrag.pointsOf(section)!;
    return {
      through: points.model.map(([x, y], index) => pair(placement
        ? ViewMapping.toDrawing(placement, { x: points.paper[index][0] + delta.dx, y: points.paper[index][1] + delta.dy })
        : { x: x + delta.dx / factor, y: y + delta.dy / factor })),
      paper: SectionDrag.drawn(section).map(point => ({ x: point.x + delta.dx, y: point.y + delta.dy })),
    };
  }

  /**
   * One point of the line taken to `to` (paper), the others left as
   * written. With `square`, an end of a line between two points is brought
   * level with, or straight above, the other when the line between the two
   * is within a few degrees of that. What is drawn meanwhile is the line
   * the kind of section makes of the points as they would be.
   */
  static moveEnd(section: Section, index: number, to: PaperPoint, parentAt: PaperPoint, factor: number, square: boolean, breaks?: readonly MapBreak[]): CutDrag | null {
    const points = SectionDrag.pointsOf(section);
    if (!section.line || !points || points.model.length < 2 || index < 0 || index >= points.model.length || !(factor > 0)) {
      return null;
    }
    const parent: ViewPlacement = { at: parentAt, factor, ...(breaks?.length ? { breaks } : {}) };
    const paper = points.paper.map(([x, y]) => ({ x, y }));
    const neighbour = paper[index === 0 ? 1 : index - 1];
    const landed = square && paper.length === 2 && !section.stepped ? SectionLines.squared(neighbour, to) : { ...to };
    const model = points.model.map(([x, y]) => ({ x, y }));
    const moved = ViewMapping.toDrawing(parent, landed);
    model[index] = { x: round(moved.x), y: round(moved.y) };
    paper[index] = landed;
    return {
      through: points.model.map((_, place) => (place === index ? pair(moved) : null)),
      // A line its points no longer make — a stepped one they do not follow — is shown point to point: the drop says why it is none.
      paper: SectionDrag.redrawn(section, model, parent) ?? paper,
    };
  }

  /**
   * One more point of the line, dropped at `to` (paper) between the
   * statement's points `index - 1` and `index`: what is written is the one
   * point, and what is drawn meanwhile the line the points would then make
   * — a third point makes a straight cut a stepped one.
   */
  static addPoint(section: Section, index: number, to: PaperPoint, parent: ViewPlacement): { index: number; point: Pair; paper: PaperPoint[] } | null {
    const points = SectionDrag.pointsOf(section);
    if (!section.line || !points || points.model.length < 2 || index < 1 || index > points.model.length - 1 || !(parent.factor > 0)) {
      return null;
    }
    const moved = ViewMapping.toDrawing(parent, to);
    const model = points.model.map(([x, y]) => ({ x, y }));
    model.splice(index, 0, { x: round(moved.x), y: round(moved.y) });
    // Three points or more that are not unfolded are stepped through, as the server writes them.
    const as: Section = section.kind === 'unfolded' ? section : { ...section, stepped: true, half: null };
    const paper = points.paper.map(([x, y]) => ({ x, y }));
    paper.splice(index, 0, { ...to });
    return { index, point: pair(moved), paper: SectionDrag.redrawn(as, model, parent) ?? paper };
  }

  /** The circle's centre moved by `delta`: written as numbers, whatever it was. */
  static moveCircle(detail: Detail, delta: PaperDelta, factor: number): CircleDrag | null {
    const circle = detail.circle;
    if (!circle || !(factor > 0)) {
      return null;
    }
    return {
      center: pair({ x: circle.model.center[0] + delta.dx / factor, y: circle.model.center[1] + delta.dy / factor }),
      paper: { center: { x: circle.paper.center[0] + delta.dx, y: circle.paper.center[1] + delta.dy }, radius: circle.paper.radius },
    };
  }

  /** The circle's rim taken to `to`: its radius is how far that is from its centre, a whole millimetre of paper when `whole`. */
  static resizeCircle(detail: Detail, to: PaperPoint, factor: number, whole: boolean): CircleDrag | null {
    const circle = detail.circle;
    if (!circle || !(factor > 0)) {
      return null;
    }
    const center = { x: circle.paper.center[0], y: circle.paper.center[1] };
    const distance = Math.hypot(to.x - center.x, to.y - center.y);
    const radius = Math.max(whole ? Math.round(distance) : distance, MIN_RADIUS_MM);
    return { radius: round(radius / factor), paper: { center, radius } };
  }

  /** The four corners of a box in turn, from its lower left counter-clockwise: the order its corner handles are numbered in. */
  static corners(box: PaperBox): PaperPoint[] {
    return [box.min, { x: box.max.x, y: box.min.y }, box.max, { x: box.min.x, y: box.max.y }];
  }

  /** `box` with its corner `index` ({@link corners}) taken to `to`: the opposite corner stays. Null for a box of no size. */
  private static cornered(box: PaperBox, index: number, to: PaperPoint): PaperBox | null {
    const opposite = SectionDrag.corners(box)[(index + 2) % 4];
    const next = boxOf(opposite, to);
    return next.max.x - next.min.x >= MIN_RADIUS_MM && next.max.y - next.min.y >= MIN_RADIUS_MM ? next : null;
  }

  /**
   * A detail's rectangle where its parent shows it, moved by `delta`
   * (`corner` null) or with one corner taken to `to`: both corners are
   * written as numbers.
   */
  static moveRectangle(detail: Detail, corner: number | null, move: PaperDelta | PaperPoint, parent: ViewPlacement): RectangleDrag | null {
    const rectangle = detail.rectangle;
    if (!rectangle || !(parent.factor > 0)) {
      return null;
    }
    const was: PaperBox = { min: { x: rectangle.paper.from[0], y: rectangle.paper.from[1] }, max: { x: rectangle.paper.to[0], y: rectangle.paper.to[1] } };
    const box = corner === null
      ? { min: { x: was.min.x + (move as PaperDelta).dx, y: was.min.y + (move as PaperDelta).dy }, max: { x: was.max.x + (move as PaperDelta).dx, y: was.max.y + (move as PaperDelta).dy } }
      : SectionDrag.cornered(was, corner, move as PaperPoint);
    if (!box) {
      return null;
    }
    return { corners: [pair(ViewMapping.toDrawing(parent, box.min)), pair(ViewMapping.toDrawing(parent, box.max))], paper: box };
  }

  /**
   * A view's crop moved by `delta` (`handle` `'move'`), a rectangle's
   * corner taken to `to` (`handle` its number), or a circle's rim taken to
   * `to` (`'radius'`). `view`: the cropped view as it lies on the paper.
   */
  static moveCrop(crop: Crop, handle: 'move' | 'radius' | number, move: PaperDelta | PaperPoint, view: ViewPlacement, whole = false): CropDrag | null {
    if (!crop.paper || !(view.factor > 0)) {
      return null;
    }
    if (crop.kind === 'circle') {
      const center = { x: crop.paper.center[0], y: crop.paper.center[1] };
      if (handle === 'move') {
        const to = { x: center.x + (move as PaperDelta).dx, y: center.y + (move as PaperDelta).dy };
        return { crop: { center: pair(ViewMapping.toDrawing(view, to)), radius: crop.radius }, paper: { center: to, radius: crop.paper.radius } };
      }
      if (handle !== 'radius') {
        return null;
      }
      const distance = Math.hypot((move as PaperPoint).x - center.x, (move as PaperPoint).y - center.y);
      const radius = Math.max(whole ? Math.round(distance) : distance, MIN_RADIUS_MM);
      return { crop: { center: [crop.center[0], crop.center[1]], radius: round(radius / view.factor) }, paper: { center, radius } };
    }
    const was: PaperBox = { min: { x: crop.paper.from[0], y: crop.paper.from[1] }, max: { x: crop.paper.to[0], y: crop.paper.to[1] } };
    const box = handle === 'move'
      ? { min: { x: was.min.x + (move as PaperDelta).dx, y: was.min.y + (move as PaperDelta).dy }, max: { x: was.max.x + (move as PaperDelta).dx, y: was.max.y + (move as PaperDelta).dy } }
      : typeof handle === 'number' ? SectionDrag.cornered(was, handle, move as PaperPoint) : null;
    if (!box) {
      return null;
    }
    return { crop: { from: pair(ViewMapping.toDrawing(view, box.min)), to: pair(ViewMapping.toDrawing(view, box.max)) }, paper: box };
  }

  /**
   * One line of a break taken to `to`, paper millimetres along the break's
   * direction: the end of the strip it is moves as far, in the view's
   * plane. Null when that would leave no strip.
   */
  static moveBreak(gone: Break, index: number, end: 'from' | 'to', to: number, factor: number): BreakDrag | null {
    if (!gone.paper || !(factor > 0)) {
      return null;
    }
    const value = round(gone[end] + (to - gone.paper[end]) / factor);
    if (end === 'from' ? !(value < gone.to) : !(value > gone.from)) {
      return null;
    }
    return { index, [end]: value, paper: to };
  }

  /** A line being dragged, as shapes: its stretches. */
  static lineShapes(paper: readonly PaperPoint[]): OverlayShape[] {
    const shapes: OverlayShape[] = [];
    for (let index = 0; index + 1 < paper.length; index++) {
      shapes.push(Shapes.line(paper[index], paper[index + 1]));
    }
    return shapes;
  }

  static circleShapes(circle: { center: PaperPoint; radius: number }): OverlayShape[] {
    return [Shapes.circle(circle.center, circle.radius)];
  }

  static boxShapes(box: PaperBox): OverlayShape[] {
    return Shapes.box(box);
  }
}
