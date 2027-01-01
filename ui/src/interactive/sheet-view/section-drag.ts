import { SectionLines, type SectionDirection, type SectionFrame } from '../../../../lib/drafting/section-line';
import type { DrawingViewPoint } from '../../api';
import type { DrawingRow } from './drawing-payload';
import type { OverlayShape } from './sheet-labels';
import { SheetPicking, type SheetHit } from './sheet-picking';
import type { GhostPlacement, PaperBox, PaperDelta, PaperPoint } from './view-drag';

type Section = NonNullable<DrawingRow['section']>;
type Detail = NonNullable<DrawingRow['detail']>;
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
};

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
    const toPaper = (point: PaperPoint): PaperPoint => ({ x: view.at.x + view.factor * point.x, y: view.at.y + view.factor * point.y });
    if (hit && hit.viewId === view.id) {
      const curved = hit.curve.kind === 'circle' || hit.curve.kind === 'arc';
      const model = hit.snap ? { x: hit.snap.point[0], y: hit.snap.point[1] } : curved ? { ...(hit.curve as { center: PaperPoint }).center } : axis;
      if (model) {
        return { model, paper: toPaper(model), given: { pick: SheetPicking.pickOf(hit), at: pair(model) }, snapped: true };
      }
    }
    const paper = snap ? { x: Math.round(cursor.x), y: Math.round(cursor.y) } : { ...cursor };
    const model = { x: round((paper.x - view.at.x) / view.factor), y: round((paper.y - view.at.y) / view.factor) };
    return { model, paper: toPaper(model), given: pair(model), snapped: false };
  }
}

/** What the section tool asks for when its last click lands: a section of `parentId`. */
export type SectionToolResult = {
  parentId: string;
  through: DrawingViewPoint[];
  direction?: SectionDirection;
  flip: boolean;
  at: Pair;
};

type SectionStep =
  | { step: 'first' }
  | { step: 'line'; parent: ToolView; first: ToolPoint }
  | { step: 'place'; parent: ToolView; first: ToolPoint; second: ToolPoint };

/**
 * The section view tool, with no DOM in it: what each click takes, what is
 * drawn as the pointer moves, and the section its last click makes.
 *
 * The first click is on a view: it names the view to cut and a point of
 * the cutting line. Then either a click beside the view places the section
 * — the line runs through the one point, upright, or level after
 * {@link toggleDirection} — or a click in the view is a second point: the
 * line is then the one between the two, squared to level or upright when it
 * is within a few degrees of it, and a third click places the section. The
 * section sits on the side of the line the pointer is on, and is flipped
 * to be seen from there by the sheet's projection.
 */
export class SectionTool {
  private state: SectionStep = { step: 'first' };
  private direction: SectionDirection = 'vertical';

  constructor(private readonly sheet: ToolSheet) {}

  get step(): SectionStep['step'] {
    return this.state.step;
  }

  get lineDirection(): SectionDirection {
    return this.direction;
  }

  /** The view being cut, once the first click named it. */
  get parentId(): string | null {
    return this.state.step === 'first' ? null : this.state.parent.id;
  }

  /** The points taken so far: what the pane keeps lit. */
  get points(): ToolPoint[] {
    return this.state.step === 'first' ? [] : this.state.step === 'line' ? [this.state.first] : [this.state.first, this.state.second];
  }

  /** The line through one point runs the other way. Nothing to turn once two points say it. */
  toggleDirection(): void {
    if (this.state.step !== 'place') {
      this.direction = this.direction === 'vertical' ? 'horizontal' : 'vertical';
    }
  }

  /** Start over on a sheet drawn anew: what was taken names curves of the render before. */
  restart(): void {
    this.state = { step: 'first' };
  }

  /** One step back; false when there is none left and the tool is to be put down. */
  back(): boolean {
    if (this.state.step === 'place') {
      this.state = { step: 'line', parent: this.state.parent, first: this.state.first };
      return true;
    }
    if (this.state.step === 'line') {
      this.state = { step: 'first' };
      return true;
    }
    return false;
  }

  hint(): string {
    const turn = this.direction === 'vertical' ? 'Tab: level cut' : 'Tab: upright cut';
    switch (this.state.step) {
      case 'first':
        return `Section view: click where the cut goes through a view — a centre or a midpoint snaps · ${turn} · Esc to finish`;
      case 'line':
        return `Click beside the view to place the section, on the side it is seen from — or in the view for a second point of the line · ${turn} · Esc to go back`;
      case 'place':
        return 'Click beside the view to place the section, on the side it is seen from · Esc to go back';
    }
  }

  /** A click: null while the tool waits for more, the section to make once it has all. */
  click(cursor: PaperPoint, hit: SheetHit | null, snap: boolean): SectionToolResult | null {
    const state = this.state;
    if (state.step === 'first') {
      const parent = this.viewUnder(cursor, hit);
      if (parent) {
        this.state = { step: 'line', parent, first: ToolPoints.of(parent, hit, cursor, snap, hit ? this.sheet.axisOf(hit) : null) };
      }
      return null;
    }
    if (state.step === 'line' && this.within(state.parent, cursor, hit)) {
      const second = this.second(state.parent, state.first, hit, cursor, snap);
      // The same point twice fixes no line: it stays a line through one point.
      if (Math.hypot(second.paper.x - state.first.paper.x, second.paper.y - state.first.paper.y) > 1e-6) {
        this.state = { step: 'place', parent: state.parent, first: state.first, second };
      }
      return null;
    }
    const placed = this.placed(state, cursor);
    if (!placed) {
      return null;
    }
    return {
      parentId: state.parent.id,
      through: state.step === 'place' ? [state.first.given, state.second.given] : [state.first.given],
      ...(state.step === 'line' ? { direction: this.direction } : {}),
      flip: placed.flip,
      at: [Math.round(placed.ghost.at.x * 10) / 10 + 0, Math.round(placed.ghost.at.y * 10) / 10 + 0],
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
    if (state.step === 'line' && this.within(state.parent, cursor, hit)) {
      return [Shapes.line(state.first.paper, this.second(state.parent, state.first, hit, cursor, snap).paper)];
    }
    const placed = this.placed(state, cursor);
    if (!placed) {
      return [];
    }
    const [from, to] = placed.ends;
    return [
      Shapes.line(from, to),
      ...Shapes.arrow(from, placed.sight),
      ...Shapes.arrow(to, placed.sight),
      ...Shapes.box(placed.ghost.box),
    ];
  }

  /** The view a first click is on: the one the curve pointed at is of, else the one whose box the pointer is in. */
  private viewUnder(cursor: PaperPoint, hit: SheetHit | null): ToolView | null {
    const id = hit?.viewId ?? this.sheet.viewAt(cursor);
    return id === null ? null : this.sheet.toolView(id);
  }

  /** Whether the pointer is still in the view being cut: the click is a second point then, not a place for the section. */
  private within(parent: ToolView, cursor: PaperPoint, hit: SheetHit | null): boolean {
    return hit?.viewId === parent.id || inside(parent.box, cursor);
  }

  /** The second point of the line: snapped to the model, else squared to the first. */
  private second(parent: ToolView, first: ToolPoint, hit: SheetHit | null, cursor: PaperPoint, snap: boolean): ToolPoint {
    const taken = ToolPoints.of(parent, hit, cursor, snap, hit ? this.sheet.axisOf(hit) : null);
    if (taken.snapped || !snap) {
      return taken;
    }
    const squared = SectionLines.squared(first.paper, taken.paper);
    return ToolPoints.of(parent, null, squared, snap);
  }

  /** The section as it would be placed with the pointer at `cursor`: flipped or not, its line's ends, and its ghost. */
  private placed(state: Exclude<SectionStep, { step: 'first' }>, cursor: PaperPoint): { flip: boolean; sight: PaperPoint; ends: [PaperPoint, PaperPoint]; ghost: GhostPlacement } | null {
    const points = state.step === 'place' ? [state.first.paper, state.second.paper] : [state.first.paper];
    const direction = state.step === 'line' ? this.direction : null;
    const flip = SectionLines.flipToward(points, direction, this.sheet.projection, cursor);
    const sight = SectionLines.sight(points, direction, flip);
    if (!sight) {
      return null;
    }
    const ghost = this.sheet.sectionGhost(state.parent.id, sight, SectionLines.towards(sight, this.sheet.projection), cursor);
    if (!ghost) {
      return null;
    }
    const ends: [PaperPoint, PaperPoint] = state.step === 'place'
      ? [state.first.paper, state.second.paper]
      : Shapes.across(state.parent.box, state.first.paper, { x: sight.y, y: -sight.x });
    return { flip, sight, ends, ghost };
  }
}

/** What the detail tool asks for when its last click lands: a detail of `parentId`. */
export type DetailToolResult = {
  parentId: string;
  center: DrawingViewPoint;
  /** A model length. */
  radius: number;
  /** Where the circle's centre lands on the sheet. */
  at: Pair;
};

type DetailStep =
  | { step: 'center' }
  | { step: 'radius'; parent: ToolView; center: ToolPoint }
  | { step: 'place'; parent: ToolView; center: ToolPoint; radius: number };

/** How many times its parent's scale a detail is drawn at unless told. */
const DETAIL_ENLARGEMENT = 2;

/**
 * The detail view tool, with no DOM in it: a click on a view is the centre
 * of the circle (snapped to the model as a section's point is), a second
 * click its radius, a third where the detail goes on the sheet.
 */
export class DetailTool {
  private state: DetailStep = { step: 'center' };

  constructor(private readonly sheet: ToolSheet) {}

  get step(): DetailStep['step'] {
    return this.state.step;
  }

  get parentId(): string | null {
    return this.state.step === 'center' ? null : this.state.parent.id;
  }

  get points(): ToolPoint[] {
    return this.state.step === 'center' ? [] : [this.state.center];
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
    switch (this.state.step) {
      case 'center':
        return 'Detail view: click the centre of the detail on a view — a centre or a midpoint snaps · Esc to finish';
      case 'radius':
        return 'Move out to the size of the circle and click · Esc to go back';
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
      const radius = DetailTool.radiusAt(state.center, cursor, snap);
      if (radius !== null) {
        this.state = { step: 'place', parent: state.parent, center: state.center, radius };
      }
      return null;
    }
    const at = snap ? { x: Math.round(cursor.x), y: Math.round(cursor.y) } : cursor;
    return {
      parentId: state.parent.id,
      center: state.center.given,
      radius: round(state.radius / state.parent.factor),
      at: [Math.round(at.x * 10) / 10 + 0, Math.round(at.y * 10) / 10 + 0],
    };
  }

  preview(cursor: PaperPoint, snap: boolean): OverlayShape[] {
    const state = this.state;
    if (state.step === 'center') {
      return [];
    }
    if (state.step === 'radius') {
      const radius = DetailTool.radiusAt(state.center, cursor, snap);
      return radius === null ? [] : [Shapes.circle(state.center.paper, radius), Shapes.line(state.center.paper, cursor)];
    }
    const at = snap ? { x: Math.round(cursor.x), y: Math.round(cursor.y) } : cursor;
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

/**
 * The arithmetic of dragging a section's cutting line and a detail's
 * circle where the parent view shows them, with no DOM in it. Lengths come
 * in paper millimetres; `factor` is what one model unit of the parent is
 * drawn as. What is written is in the parent's plane, model lengths.
 *
 * A point the statement gives as a reference is anchored to the model; one
 * that is dragged is written as numbers from then on — the drag asks
 * nothing, and one undo brings the reference back.
 */
export class SectionDrag {
  /** Whether a cutting line's points are the ends it is drawn between: each can then be taken by itself. */
  static hasEnds(section: Section): boolean {
    return section.line !== null && section.through.length >= 2 && section.through.length === section.line.model.length;
  }

  /** Whether the whole line can be dragged: a line through one point, or one drawn between its points. */
  static movable(section: Section): boolean {
    return section.line !== null && section.line.model.length >= 2 && (section.through.length === 1 || SectionDrag.hasEnds(section));
  }

  /**
   * The whole line moved by `delta`. A line through one point slides
   * across itself only — along itself it is the same cut — and its point
   * keeps the place along the line the statement gave it; a point that was
   * a reference is taken at the middle of the line as it is drawn.
   */
  static moveLine(section: Section, delta: PaperDelta, factor: number): CutDrag | null {
    const line = section.line;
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
      return {
        through: [pair({ x: base.x + shift.x / factor, y: base.y + shift.y / factor })],
        paper: paper.map(point => ({ x: point.x + shift.x, y: point.y + shift.y })),
      };
    }
    return {
      through: line.model.map(([x, y]) => pair({ x: x + delta.dx / factor, y: y + delta.dy / factor })),
      paper: paper.map(point => ({ x: point.x + delta.dx, y: point.y + delta.dy })),
    };
  }

  /**
   * One end of the line taken to `to` (paper), the others left as written.
   * With `square`, the end is brought level with, or straight above, the
   * point next to it when the line between the two is within a few degrees
   * of that.
   */
  static moveEnd(section: Section, index: number, to: PaperPoint, parentAt: PaperPoint, factor: number, square: boolean): CutDrag | null {
    const line = section.line;
    if (!line || !SectionDrag.hasEnds(section) || index < 0 || index >= line.paper.length || !(factor > 0)) {
      return null;
    }
    const paper = line.paper.map(([x, y]) => ({ x, y }));
    const neighbour = paper[index === 0 ? 1 : index - 1];
    const landed = square ? SectionLines.squared(neighbour, to) : { ...to };
    paper[index] = landed;
    return {
      through: section.through.map((_, place) => (place === index ? pair({ x: (landed.x - parentAt.x) / factor, y: (landed.y - parentAt.y) / factor }) : null)),
      paper,
    };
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

  /** A line being dragged, as shapes: its stretches, and a mark on each point. */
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
}
