import { SceneObject } from "../../common/scene-object.js";
import { BuildError } from "../../common/build-error.js";
import type { Solid } from "../../common/solid.js";
import type { Part } from "../part.js";
import { DEFAULT_CONFIGURATION } from "../../param-registry.js";
import { BREAK_LAYER, Curves, DRAWING_TOLERANCE_MM, DrawingClip, DrawingExport, HATCH_LAYER, SheetFrames, SheetStyles, SheetTexts, Sheets } from "../../io/drawing/index.js";
import type { ClipShape, Drawing2D, DrawingBounds, HatchPattern, SheetEntity, SheetText, Vec2, Vec3, ViewBreak, ViewFrame, ViewScale } from "../../io/drawing/index.js";
import type { LengthUnit } from "../../units/units.js";
import { ViewCenterlines } from "./view-centerlines.js";
import type { ViewCenterlineSet } from "./view-centerlines.js";
import { ViewCache } from "./view-cache.js";
import { ViewFrames } from "./view-frames.js";
import type { ViewOrientation, ViewSide } from "./view-frames.js";
import type { SheetObject } from "./sheet.js";
import type { Shape } from "../../common/shape.js";
import type { FilterBuilderBase } from "../../filters/filter-builder-base.js";
import type { FaceFilterBuilder } from "../../filters/face/face-filter.js";
import type { EdgeFilterBuilder } from "../../filters/edge/edge-filter.js";
import { ViewReference, ViewReferences } from "./view-reference.js";
import type { ViewFeature } from "./view-reference.js";
import { Placements } from "../../drafting/placement.js";

/**
 * How a view draws the smooth joins between faces — a fillet's borders:
 * as narrow unbroken lines, as narrow phantom lines, or not at all.
 */
export type ViewTangentEdges = 'solid' | 'phantom' | 'hidden';

/** A view as its build left it on its sheet: everything a `SheetView` is made of but the row's id. */
export type PlacedView = {
  frame: ViewFrame;
  /** The projection, shared with the view cache and every other view of the same bodies from the same side: not to be changed. */
  drawing: Drawing2D;
  /** Where the model's origin is on the sheet, paper millimetres from the bottom-left corner, Y up. */
  at: Vec2;
  scale: ViewScale;
  hiddenLines: boolean;
  tangentEdges: ViewTangentEdges;
  /** The box the view's curves fill on the paper; null for a view that draws nothing. */
  bounds: DrawingBounds | null;
  /** Whether this build ran the projection; false when the view cache answered. */
  projected: boolean;
  /**
   * The solids the view draws, in the order the projection was given them:
   * a curve's source names a body by its place here
   * (`DrawingSource.body`). Read, never changed.
   */
  solids: readonly Solid[];
  /** The strips a broken view leaves out: `Sheets.toPaper` closes the two sides of each up. Absent for a view with no break. */
  breaks?: ViewBreak[];
  /** What a cropped view is cut to, in its drawing's coordinates. Absent for a view that is not cropped. */
  crop?: ClipShape;
  /** What a detail view shows of its parent's drawing, in its drawing's coordinates: the circle or the rectangle its curves were cut to. Absent for any other view. */
  clip?: ClipShape;
  /**
   * A view made of several, side by side — a section unfolded along a
   * cutting line with a bend: each stretch of the model with the frame it
   * is seen in. `frame` is then the first of them. See {@link ViewPiece}.
   */
  pieces?: ViewPiece[];
};

/**
 * One stretch of a view that is several side by side: the frame its part of
 * the model is drawn in, and which part that is — the points whose distance
 * from `origin` along `along` lies between `from` and `to` (null: no end on
 * that side).
 */
export type ViewPiece = { frame: ViewFrame; origin: Vec3; along: Vec3; from: number | null; to: number | null };

/** What a view is cropped to, as its row tells it: in the view's plane (model lengths) and, for a view that built, on the paper (millimetres). */
export type ViewCropProperties =
  | { kind: 'circle'; center: [number, number]; radius: number; boundary: boolean; paper: { center: [number, number]; radius: number } | null }
  | { kind: 'rectangle'; from: [number, number]; to: [number, number]; boundary: boolean; paper: { from: [number, number]; to: [number, number] } | null };

/**
 * One break of a view, as its row tells it: the direction the view is
 * shortened along, the strip left out (coordinates of the view's plane
 * along that direction, model lengths), the blank left between the two
 * sides (`ownGap`: whether the statement states it), and — for a view that
 * built — where the two break lines are on the paper along that direction.
 */
export type ViewBreakProperties = {
  direction: 'horizontal' | 'vertical';
  from: number;
  to: number;
  gap: number;
  ownGap: boolean;
  paper: { from: number; to: number } | null;
};

/** How far a break line runs past the view on either side, and the size of the jog of a zigzag one, in paper millimetres. */
const BREAK_OVERSHOOT_MM = 2;
const BREAK_ZIGZAG_MM = 2;

/**
 * A view's values as a properties panel reads them: each as the view is
 * drawn with it, whoever set it. `own` says which the view's own statement
 * set; a projected view takes the others from its parent (scale, hidden
 * lines, tangent edges) or shares its root's (model, orientation, turn,
 * configuration), and a `view()` has the defaults for them: 1:1, hidden
 * lines on, `'solid'`, centerlines on, no turn, `'Default'`.
 */
export type ViewProperties = {
  /** The name of the part the view draws; null when its model did not build. */
  model: string | null;
  /** Where the view at the head of the chain looks from: the second argument of its `view()`. */
  orientation: ViewOrientation;
  /** The side of its parent a projected view sits on; null for a `view()`. */
  side: ViewSide | null;
  /** The row id of the view a projected view is projected from; null for a `view()`. */
  parent: string | null;
  /** Whether a projected view is lined up with its parent; false for a `view()`, and after `.aligned(false)`. */
  aligned: boolean;
  /** Where the model's origin is on the sheet, paper millimetres; null for a view that did not build. */
  at: [number, number] | null;
  /** `[paper, model]`. */
  scale: [number, number];
  hiddenLines: boolean;
  tangentEdges: ViewTangentEdges;
  /** Whether the view draws the centerlines and center marks of its model's cylinders by itself. */
  centerlines: boolean;
  /** The turn on the paper, degrees counter-clockwise: the root view's. */
  rotate: number;
  /** The configuration drawn: the root view's, `'Default'` when none is named. */
  configuration: string;
  /** The configurations the model has, `'Default'` first; only `'Default'` for a part that declares none or did not build. */
  configurations: string[];
  /** Which of the values the view's own statement set. */
  own: {
    at: boolean;
    scale: boolean;
    hiddenLines: boolean;
    tangentEdges: boolean;
    centerlines: boolean;
    rotate: boolean;
    configuration: boolean;
    aligned: boolean;
  };
};

/**
 * What a view is a view of: a model and where it is seen from; another view
 * and the side of it this one sits on; or another view that this one cuts
 * (`SectionViewObject`) or enlarges a part of (`DetailViewObject`).
 */
export type ViewSource =
  | { kind: 'model'; model: unknown; orientation: ViewOrientation }
  | { kind: 'projected'; parent: DrawingViewObject; side: ViewSide }
  | { kind: 'section'; parent: DrawingViewObject }
  | { kind: 'detail'; parent: DrawingViewObject }
  | { kind: 'auxiliary'; parent: DrawingViewObject };

/** The statement each kind of view is written with, and what a message calls the view. */
const STATEMENTS: Record<ViewSource['kind'], { statement: string; display: string; called: string }> = {
  model: { statement: 'view()', display: 'View', called: 'view' },
  projected: { statement: 'projectedView()', display: 'Projected view', called: 'projected view' },
  section: { statement: 'sectionView()', display: 'Section view', called: 'section view' },
  detail: { statement: 'detailView()', display: 'Detail view', called: 'detail view' },
  auxiliary: { statement: 'auxiliaryView()', display: 'Auxiliary view', called: 'auxiliary view' },
};

/** The blank a projected view leaves between itself and its parent when its statement does not place it, in paper millimetres. */
export const PROJECTED_VIEW_GAP_MM = 20;
/** The least blank a view nobody placed keeps from every other view and from the title block, in paper millimetres: what it is squeezed to when the usual gap would take it over the frame's edge. */
export const VIEW_CLEARANCE_MM = 10;
/** How many places a label under a view is tried at below it, each one line further out; three fewer above it. */
const LABEL_ROWS = 6;
/** The blank a label under a view keeps from what is on the sheet, in paper millimetres: more than a value does, being larger. */
const LABEL_CLEARANCE_MM = 2;

/**
 * One view of a model on a sheet: `view(bracket, 'front')`, or
 * `projectedView(front, 'right')`. A row of the timeline under its sheet.
 *
 * Its build draws the model's solids as seen in its frame — through the
 * view cache, so a build that only moved the view projects nothing — and
 * works out where on the sheet the model's origin lands. The scene collects
 * the result (`getPlaced`) into the sheet's `SheetView` list.
 *
 * A statement that got something wrong (an orientation that is none, a
 * scale that is not two positive numbers) is the row's build error, and the
 * rest of the drawing still renders.
 */
export class DrawingViewObject extends SceneObject {
  protected position: Vec2 | null = null;
  protected ownScale: ViewScale | null = null;
  protected ownHiddenLines: boolean | null = null;
  protected ownTangentEdges: ViewTangentEdges | null = null;
  protected ownCenterlines: boolean | null = null;
  private turn = 0;
  private configurationName: string | null = null;
  /** What `.aligned()` said; null when the statement never said. Only a projected view and a section view have an alignment. */
  protected alignment: boolean | null = null;

  /** The part variant the view draws: set by the scene once the drawing's body has run (`DrawingScene.resolveModels`). */
  private part: Part | null = null;
  private placed: PlacedView | null = null;
  /** The centerlines and center marks the last build drew for the view by itself, in paper millimetres. */
  private centerlineEntities: SheetEntity[] = [];
  /**
   * What else the last build drew for the view on its sheet — see
   * {@link getFurniture} — by how it is placed: what is where the
   * statement puts it (`fixed`, and `trim` for a crop and the breaks), what
   * stands at the ends of a cutting line or beside a detail's boundary on
   * the parent (`marks`), and the label under the view (`label`). The
   * placement pass lays the last two out again (`settleMarks`,
   * `settleLabel`).
   */
  private furniture: { fixed: SheetEntity[]; marks: SheetEntity[]; label: SheetEntity[]; trim: SheetEntity[] } = { fixed: [], marks: [], label: [], trim: [] };
  /** What `.crop()` said, in the view's plane, and whether its boundary is drawn. */
  private ownCrop: { shape: ClipShape; boundary: boolean } | null = null;
  /** What each `.break()` said; `gap` null for the sheet's own. */
  private ownBreaks: { axis: 'x' | 'y'; from: number; to: number; gap: number | null }[] = [];
  /** Each projection cropped and broken, by what it was cut to: a render that changed neither cuts nothing again. */
  private static readonly trims = new WeakMap<Drawing2D, Map<string, Drawing2D>>();

  constructor(protected readonly sheet: SheetObject, protected readonly source: ViewSource) {
    super();
    if (source.kind === 'model') {
      try {
        ViewFrames.of(source.orientation);
      } catch (error) {
        this.reject(`view(): ${(error as Error).message} Use 'front', 'back', 'top', 'bottom', 'left', 'right', 'iso', a plane's axis name such as 'xz', or { direction, up }.`);
      }
    } else if (source.kind === 'projected' && !ViewFrames.SIDES.includes(source.side)) {
      this.reject(`projectedView(): the side is 'above', 'below', 'left' or 'right', got ${JSON.stringify(source.side)}.`);
    } else if (source.parent.sheet !== sheet) {
      this.reject(source.kind === 'projected'
        ? "projectedView(): the parent view is on another sheet — a projected view sits beside its parent."
        : `${this.statement()}: the parent view is on another sheet — ${DrawingViewObject.a(STATEMENTS[source.kind].called)} is drawn on its parent's sheet.`);
    }
  }

  /**
   * Places the view: where the **model's origin**, seen in this view, lands
   * on the sheet, in paper millimetres from the bottom-left corner, Y up.
   * The origin rather than the middle of the view, so a view does not move
   * when the part grows on one side or its scale changes.
   *
   * A view never placed is centred in its sheet's frame. A projected view stays
   * lined up with its parent: only the coordinate along the line between
   * the two is taken — `x` for a view on the left or the right, `y` for one
   * above or below — and the other one is ignored (it is the parent's). One
   * never placed sits 20 mm from its parent's edge, and further out where
   * another view is in the way. After `.aligned(false)` both coordinates
   * count, as for a `view()`.
   */
  at(x: number, y: number): this {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return this.reject(`${this.statement()}: .at(x, y) takes two numbers of millimetres on the sheet.`);
    }
    this.position = { x, y };
    return this;
  }

  /**
   * The view's scale as a drawing states it: `.scale(1, 2)` is 1:2, half
   * size; `.scale(2, 1)` is 2:1. A ratio of true lengths, whatever unit the
   * part is in. 1:1 when never set; a projected view takes its parent's.
   */
  scale(paper: number, model: number): this {
    if (!Number.isFinite(paper) || !Number.isFinite(model) || paper <= 0 || model <= 0) {
      return this.reject(`${this.statement()}: .scale(paper, model) takes two positive numbers — .scale(1, 2) is 1:2.`);
    }
    this.ownScale = { paper, model };
    return this;
  }

  /** Whether the edges behind the model are drawn, dashed. On when never set; a projected view takes its parent's. */
  hiddenLines(show: boolean = true): this {
    if (typeof show !== 'boolean') {
      return this.reject(`${this.statement()}: .hiddenLines() takes true or false.`);
    }
    this.ownHiddenLines = show;
    return this;
  }

  /**
   * How the smooth joins between faces are drawn: `'solid'` (narrow
   * unbroken lines, the default), `'phantom'`, or `'hidden'` — not at all.
   * A projected view takes its parent's.
   */
  tangentEdges(mode: ViewTangentEdges): this {
    if (mode !== 'solid' && mode !== 'phantom' && mode !== 'hidden') {
      return this.reject(`${this.statement()}: .tangentEdges() takes 'solid', 'phantom' or 'hidden'.`);
    }
    this.ownTangentEdges = mode;
    return this;
  }

  /**
   * Whether the view draws centerlines and center marks by itself: a
   * center mark on every whole cylinder it sees along its axis — a hole, a
   * boss — and a centerline along every one it sees from the side. On when
   * never set; a projected view takes its parent's. `centerline()` and
   * `centerMark()` draw the ones this leaves out: a fillet, a slot's end.
   */
  centerlines(show: boolean = true): this {
    if (typeof show !== 'boolean') {
      return this.reject(`${this.statement()}: .centerlines() takes true or false.`);
    }
    this.ownCenterlines = show;
    return this;
  }

  /**
   * Turns the view on the paper by `degrees`, counter-clockwise, about the
   * model's origin. Not for a projected view, which keeps the upright its
   * parent gives it.
   */
  rotate(degrees: number): this {
    if (!Number.isFinite(degrees)) {
      return this.reject(`${this.statement()}: .rotate(degrees) takes a number.`);
    }
    if (this.source.kind === 'projected') {
      return this.reject("projectedView(): a projected view cannot be turned — turn its parent, or use view() with a direction.");
    }
    if (this.source.kind !== 'model') {
      return this.reject(`${this.statement()}: ${DrawingViewObject.a(STATEMENTS[this.source.kind].called)} cannot be turned — turn the view it is made from.`);
    }
    this.turn = degrees;
    return this;
  }

  /**
   * The row of the part's `configurations()` the view draws; `'Default'`,
   * or never set, is the literals. Not for a projected view, which draws
   * what its parent draws.
   */
  configuration(name: string): this {
    if (typeof name !== 'string' || name.length === 0) {
      return this.reject(`${this.statement()}: .configuration() takes the name of a row of the part's configurations().`);
    }
    if (this.source.kind !== 'model') {
      return this.reject(`${this.statement()}: ${DrawingViewObject.a(STATEMENTS[this.source.kind].called)} draws what its parent draws — set the configuration on the parent.`);
    }
    this.configurationName = name;
    return this;
  }

  /**
   * Whether a projected view stays lined up with its parent. Aligned (the
   * default, and `.aligned(true)`), `.at(x, y)` moves it along the line
   * between the two only. `.aligned(false)` frees it: `.at(x, y)` then
   * places its model origin anywhere on the sheet, both coordinates
   * counting, while it still shows the folded face and still takes its
   * parent's scale, hidden lines and tangent edges. Freed and never placed,
   * it sits where an aligned one would. Not for a `view()`, which is lined
   * up with nothing.
   *
   *     projectedView(front, 'right').aligned(false).at(300, 60);
   */
  aligned(on: boolean = true): this {
    if (typeof on !== 'boolean') {
      return this.reject(`${this.statement()}: .aligned() takes true or false.`);
    }
    if (this.source.kind === 'model') {
      return this.reject("view(): only a projected view is lined up with a parent — .aligned() is for projectedView().");
    }
    if (this.source.kind === 'detail') {
      return this.reject("detailView(): a detail view is lined up with nothing — .at(x, y) places it anywhere.");
    }
    this.alignment = on;
    return this;
  }

  /**
   * Shows only what lies inside a circle or a rectangle of the view — a
   * partial view. The shape is in the view's plane, in the model's unit,
   * from where the model's origin is seen: `{ center: [x, y], radius }` or
   * `{ from: [x, y], to: [x, y] }`, two opposite corners. The curves are
   * cut where they cross it, and a section's hatch with them.
   *
   *     projectedView(front, 'right').crop({ from: [-10, 0], to: [10, 30] });
   *     auxiliaryView(front, [58, 12], [40, 30]).crop({ center: [0, 20], radius: 25 }, { boundary: true });
   *
   * No boundary is drawn unless `{ boundary: true }` asks for one: a narrow
   * unbroken line round what is kept.
   */
  crop(shape: { center: [number, number]; radius: number } | { from: [number, number]; to: [number, number] }, options: { boundary?: boolean } = {}): this {
    const pair = (value: unknown): value is [number, number] => Array.isArray(value) && value.length === 2 && value.every((n) => typeof n === 'number' && Number.isFinite(n));
    const given = (shape ?? {}) as { center?: unknown; radius?: unknown; from?: unknown; to?: unknown };
    const boundary = options?.boundary ?? false;
    const wrong = () => this.reject(`${this.statement()}: .crop() takes a circle — { center: [x, y], radius } — or a rectangle — { from: [x, y], to: [x, y] } — in the view's plane, and optionally { boundary: true }.`);
    if (typeof boundary !== 'boolean') {
      return wrong();
    }
    if (pair(given.center) && typeof given.radius === 'number' && Number.isFinite(given.radius) && given.radius > 0) {
      this.ownCrop = { shape: { center: { x: given.center[0], y: given.center[1] }, radius: given.radius }, boundary };
      return this;
    }
    if (pair(given.from) && pair(given.to) && given.from[0] !== given.to[0] && given.from[1] !== given.to[1]) {
      this.ownCrop = {
        shape: {
          min: { x: Math.min(given.from[0], given.to[0]), y: Math.min(given.from[1], given.to[1]) },
          max: { x: Math.max(given.from[0], given.to[0]), y: Math.max(given.from[1], given.to[1]) },
        },
        boundary,
      };
      return this;
    }
    return wrong();
  }

  /**
   * Leaves a strip of the view out and closes the two sides up — a long
   * part drawn short. `direction` is the way the view gets shorter:
   * `'horizontal'` (the default) leaves out what lies between the
   * coordinates `from` and `to` across the paper, `'vertical'` between two
   * heights; both are in the view's plane, in the model's unit, from where
   * the model's origin is seen. `gap` is the blank left between the two
   * sides, millimetres of paper; the sheet's own without it.
   *
   *     view(shaft, 'front').break({ from: 40, to: 160 });
   *     view(column, 'front').break({ from: 30, to: 200, direction: 'vertical', gap: 4 });
   *
   * A break line is drawn on either side of the blank. A dimension across
   * the break still states the model's length; what lies in the strip is
   * not in the view. Several breaks are several statements; two along one
   * direction may not overlap.
   */
  break(spec: { from: number; to: number; direction?: 'horizontal' | 'vertical'; gap?: number }): this {
    const { from, to, direction = 'horizontal', gap } = spec ?? ({} as { from: number; to: number; direction?: 'horizontal' | 'vertical'; gap?: number });
    const sound = typeof from === 'number' && typeof to === 'number' && Number.isFinite(from) && Number.isFinite(to) && from !== to
      && (direction === 'horizontal' || direction === 'vertical')
      && (gap === undefined || (typeof gap === 'number' && Number.isFinite(gap) && gap >= 0));
    if (!sound) {
      return this.reject(`${this.statement()}: .break() takes { from, to, direction, gap } — two different coordinates of the view's plane, 'horizontal' or 'vertical', and millimetres of paper — e.g. .break({ from: 40, to: 160 }).`);
    }
    const axis = direction === 'horizontal' ? 'x' : 'y';
    const [low, high] = [Math.min(from, to), Math.max(from, to)];
    if (this.ownBreaks.some((other) => other.axis === axis && low < other.to && other.from < high)) {
      return this.reject(`${this.statement()}: two breaks along one direction overlap — the strip from ${low} to ${high} reaches into another.`);
    }
    this.ownBreaks.push({ axis, from: low, to: high, gap: gap ?? null });
    return this;
  }

  /**
   * A feature of the model the view draws, for naming its geometry in a
   * dimension: the feature's own buckets, with the indices and filters they
   * take in the part file.
   *
   *     dimension(front.feature('Base').startEdges(), front.feature('Boss').endEdges());
   *     dimension(front.feature('Bore').sideFaces());
   *
   * `name` is the feature's `.name()`, else its numbered label in the
   * part's timeline (`'Extrude 2'`), which shifts when a feature is added
   * above it. It is looked up in the configuration this view shows, when
   * the dimension builds: a name the part does not have, or has twice, is
   * the dimension's error, not this call's. Nothing is selected in the
   * part: the reference only reads.
   */
  feature(name: string): ViewFeature {
    if (typeof name !== 'string' || name.length === 0) {
      throw new Error(`${this.statement()}: .feature() takes the feature's name, e.g. front.feature('Boss').endEdges().`);
    }
    return ViewReferences.feature(this, name);
  }

  /**
   * Edges of the whole model the view draws, by filter — for geometry no
   * feature's bucket names, and for a part with no features (a STEP
   * import). The least durable reference: prefer `.feature()`.
   *
   *     dimension(front.edges(edge().circle(12)).center(), front.edges(edge().line().onPlane('yz')));
   */
  edges(...filters: EdgeFilterBuilder[]): ViewReference {
    return new ViewReference(this, { kind: 'model', type: 'edge', filters: this.filtersOf(filters, 'edges') });
  }

  /** Faces of the whole model the view draws, by filter: as {@link edges}. */
  faces(...filters: FaceFilterBuilder[]): ViewReference {
    return new ViewReference(this, { kind: 'model', type: 'face', filters: this.filtersOf(filters, 'faces') });
  }

  /**
   * What the part published under `name` with `expose('name', …)`, as a
   * reference: it reads the exposure and changes nothing in the part.
   */
  exposed(name: string): ViewReference {
    if (typeof name !== 'string' || name.length === 0) {
      throw new Error(`${this.statement()}: .exposed() takes the name of one of the part's expose() statements.`);
    }
    return new ViewReference(this, { kind: 'exposed', name });
  }

  /** The filters as given, or a throw for anything that is no filter builder — told by its shape, so one from another copy of the engine's modules counts. */
  private filtersOf(filters: unknown[], accessor: 'edges' | 'faces'): FilterBuilderBase<Shape>[] {
    const maker = accessor === 'edges' ? 'edge()' : 'face()';
    const isBuilder = (filter: unknown) => typeof (filter as { getFilters?: unknown } | null)?.getFilters === 'function';
    if (filters.length === 0 || !filters.every(isBuilder)) {
      throw new Error(`${this.statement()}: .${accessor}() takes ${maker} filters, e.g. front.${accessor}(${maker}${accessor === 'edges' ? '.line()' : '.cylinder()'}).`);
    }
    return filters as FilterBuilderBase<Shape>[];
  }

  /** `what` with its article: "a section view", "an auxiliary view". */
  private static a(what: string): string {
    return `${/^[aeiou]/.test(what) ? 'an' : 'a'} ${what}`;
  }

  /** The statement's name in a message. */
  protected statement(): string {
    return STATEMENTS[this.source.kind].statement;
  }

  /** Refuse the statement with `message` unless something already did: the first reason is the one shown. */
  protected reject(message: string): this {
    if (this.getRefusal() === null) {
      this.refuse(message);
    }
    return this;
  }

  getSheet(): SheetObject {
    return this.sheet;
  }

  /** The view this one is made from — projected from, a section of, a detail of — or null for a `view()`. */
  getParentView(): DrawingViewObject | null {
    return this.source.kind === 'model' ? null : this.source.parent;
  }

  /** The side of its parent a projected view sits on, or null. */
  getSide(): ViewSide | null {
    return this.source.kind === 'projected' ? this.source.side : null;
  }

  /** The view at the head of this one's chain of parents: the one that names the model. */
  getRootView(): DrawingViewObject {
    let view: DrawingViewObject = this;
    for (let parent = view.getParentView(); parent; parent = view.getParentView()) {
      view = parent;
    }
    return view;
  }

  /** Whether the view is lined up with its parent: a projected view or a section view that `.aligned(false)` did not free. Never for a `view()` or a detail view. */
  isAligned(): boolean {
    return (this.source.kind === 'projected' || this.source.kind === 'section' || this.source.kind === 'auxiliary') && this.alignment !== false;
  }

  /** What a view written with `view()` was handed as its model, and the configuration it asked for; null for a projected view. */
  getModelRequest(): { model: unknown; configuration: string | undefined } | null {
    if (this.source.kind !== 'model') {
      return null;
    }
    return { model: this.source.model, configuration: this.configurationName ?? undefined };
  }

  /** The built part variant a `view()` draws — the scene's, once the drawing's body has run. */
  bindPart(part: Part): void {
    this.part = part;
  }

  /** The part variant a `view()` draws, or null before the scene bound one (and always for a projected view: ask its root). */
  getPart(): Part | null {
    return this.part;
  }

  /** The centerlines and center marks the view drew by itself in its last build, in paper millimetres, each with the view's row as its source. */
  getCenterlines(): readonly SheetEntity[] {
    return this.centerlineEntities;
  }

  /**
   * What else the view drew on its sheet in its last build, in paper
   * millimetres, each with the view's row as its source: a section view's
   * hatch, its cutting line on its parent with the arrows and letters, and
   * the label under it; a detail view's circles, letter and label. Nothing
   * for a `view()` or a projected view.
   */
  getFurniture(): readonly SheetEntity[] {
    return [...this.furniture.fixed, ...this.furniture.marks, ...this.furniture.label, ...this.furniture.trim];
  }

  /**
   * The placement pass, first step: note the view's outline as taken, and
   * with it what the view draws where its statement puts it — its own
   * centerlines, its break lines, and whatever {@link occupyFixed} adds.
   */
  settleOutline(): void {
    const placed = this.placed;
    if (!placed) {
      return;
    }
    if (placed.bounds) {
      this.sheet.occupy(placed.bounds, 'view', this);
    }
    for (const entity of [...this.centerlineEntities, ...this.furniture.trim]) {
      if (entity.kind === 'curve' && entity.curve.kind === 'line') {
        this.sheet.occupyLine(entity.curve.a, entity.curve.b, entity.layer === BREAK_LAYER ? 'line' : 'extension', this);
      }
    }
    this.occupyFixed(placed);
  }

  /** The placement pass, after what the user placed is on the sheet: the cutting line's arrows and letters, a detail's letter on its parent. */
  settleMarks(): void {
    if (this.placed) {
      this.furniture.marks = this.furnishMarks(this.placed);
    }
  }

  /** The placement pass, after the automatic dimension lines: the label under the view, below the dimension rows. */
  settleLabel(): void {
    if (this.placed) {
      this.furniture.label = this.furnishLabel(this.placed);
    }
  }

  /**
   * The placement pass, last step: leave the hatch lines out round every
   * text of `texts` (each the corners of its box) that lies on a hatch of
   * this view, with `margin` about it.
   */
  settleHatch(texts: readonly Vec2[][], margin: number): void {
    this.furniture.fixed = this.furniture.fixed.map((entity) => {
      if (entity.kind !== 'hatch') {
        return entity;
      }
      const reach = Placements.boxOf(entity.outer.flatMap((curve) => {
        const box = Curves.bounds(curve);
        return [box.min, box.max];
      }));
      const gaps: Vec2[][] = [];
      for (const corners of texts) {
        if (Placements.overlap(Placements.boxOf(corners), reach, margin)) {
          gaps.push(DrawingViewObject.widened(corners, margin));
        }
      }
      const { gaps: _before, ...plain } = entity;
      return gaps.length > 0 ? { ...plain, gaps } : plain;
    });
  }

  /** The corners of a text's box moved `by` outward, along and across its line. */
  private static widened(corners: readonly Vec2[], by: number): Vec2[] {
    const middle = { x: corners.reduce((sum, corner) => sum + corner.x, 0) / corners.length, y: corners.reduce((sum, corner) => sum + corner.y, 0) / corners.length };
    const unit = (a: Vec2, b: Vec2): Vec2 => {
      const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      return { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    };
    const along = unit(corners[0], corners[1]);
    const up = unit(corners[1], corners[2]);
    return corners.map((corner) => {
      const [u, v] = [(corner.x - middle.x) * along.x + (corner.y - middle.y) * along.y, (corner.x - middle.x) * up.x + (corner.y - middle.y) * up.y];
      return { x: corner.x + along.x * Math.sign(u) * by + up.x * Math.sign(v) * by, y: corner.y + along.y * Math.sign(u) * by + up.y * Math.sign(v) * by };
    });
  }

  /**
   * Leave out of the view's own centerlines and center marks the strokes
   * that lie along the stretch from `a` to `b` of the paper: something
   * else is drawn there — a cutting line along a bore's axis, the arm of a
   * center mark a statement drew at the same place.
   */
  dropCenterlinesAlong(a: Vec2, b: Vec2): void {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 1e-9) {
      return;
    }
    const on = (point: Vec2) => {
      const t = ((point.x - a.x) * (b.x - a.x) + (point.y - a.y) * (b.y - a.y)) / (length * length);
      const off = Math.abs((point.x - a.x) * (b.y - a.y) - (point.y - a.y) * (b.x - a.x)) / length;
      return off < 1e-6 && t > -1e-9 && t < 1 + 1e-9;
    };
    this.centerlineEntities = this.centerlineEntities.filter((entity) => !(entity.kind === 'curve' && entity.curve.kind === 'line' && on(entity.curve.a) && on(entity.curve.b)));
  }

  /** The view's outline on the paper cut to what it shows: the shape of its crop, or of a detail's boundary; null for a view that shows all it draws. */
  static shownShape(placed: PlacedView): ClipShape | null {
    const shape = placed.crop ?? placed.clip;
    if (!shape) {
      return null;
    }
    return DrawingClip.isCircle(shape)
      ? { center: Sheets.toPaper(placed, shape.center), radius: shape.radius * Sheets.factor(placed) }
      : { min: Sheets.toPaper(placed, shape.min), max: Sheets.toPaper(placed, shape.max) };
  }

  /** The pattern the view's cut faces are hatched with; null for a view that has none or leaves them blank. */
  getHatchPattern(): HatchPattern | null {
    return null;
  }

  /**
   * The view's own drawing with the edges behind the model drawn or not,
   * whichever the view itself shows: the one it was placed with, or another
   * projection of the same thing, through the view cache. For a view made
   * from this one that draws the other way (a detail view). Throws when the
   * view did not build.
   */
  projectedWith(hiddenLines: boolean): { drawing: Drawing2D; projected: boolean } {
    const placed = this.placed;
    if (!placed) {
      throw new BuildError(`${this.statement()}: the view did not build.`, "Fix the view's row first.");
    }
    if (placed.hiddenLines === hiddenLines) {
      return { drawing: placed.drawing, projected: false };
    }
    const other = this.projection(placed.frame, placed.solids, placed.drawing.unit, hiddenLines);
    return { drawing: this.trimmed(other.drawing), projected: other.projected };
  }

  /** The view's breaks as the sheet draws them: each strip, and the blank it leaves. */
  protected resolvedBreaks(): ViewBreak[] {
    const style = SheetStyles.section(this.sheet.getStyle());
    return this.ownBreaks.map((gone) => ({ axis: gone.axis, from: gone.from, to: gone.to, gap: gone.gap ?? style.breakGap }));
  }

  /**
   * `drawing` as the view shows it: cut to its crop, and without the strips
   * of its breaks. The very drawing for a view with neither; else a cut of
   * it that is kept for as long as the drawing is, so a render that moved
   * the view cuts nothing again.
   */
  private trimmed(drawing: Drawing2D): Drawing2D {
    if (!this.ownCrop && this.ownBreaks.length === 0) {
      return drawing;
    }
    const key = JSON.stringify([this.ownCrop?.shape ?? null, this.ownBreaks.map((gone) => [gone.axis, gone.from, gone.to])]);
    let known = DrawingViewObject.trims.get(drawing);
    if (!known) {
      known = new Map();
      DrawingViewObject.trims.set(drawing, known);
    }
    let trimmed = known.get(key);
    if (!trimmed) {
      const tolerance = Curves.tolerance(drawing.unit, DRAWING_TOLERANCE_MM);
      trimmed = drawing;
      if (this.ownCrop) {
        trimmed = DrawingClip.shape(trimmed, this.ownCrop.shape, tolerance);
        if (trimmed.entities.length === 0) {
          throw new BuildError(`${this.statement()}: the crop holds nothing of the view.`, "Move it with .crop(...) to where the part is drawn.");
        }
      }
      for (const gone of this.ownBreaks) {
        trimmed = DrawingClip.strip(trimmed, gone.axis, gone.from, gone.to, tolerance);
      }
      known.set(key, trimmed);
    }
    return trimmed;
  }

  /** The box a drawing fills on the paper when this view places its origin at `at`: its breaks count. */
  protected boundsAt(drawing: Drawing2D, scale: ViewScale, at: Vec2): DrawingBounds | null {
    const breaks = this.resolvedBreaks();
    return Sheets.bounds({ drawing, scale, at, ...(breaks.length > 0 ? { breaks } : {}) });
  }

  /**
   * The hatch of the view's cut faces, as sheet entities: each region of
   * its drawing with `pattern`, kept inside the view's crop and inside
   * `within` (a shape of the paper) when there is one. A broken view has
   * one hatch for each side of a break a region reaches, moved as that side
   * is and kept to it.
   */
  protected hatches(placed: PlacedView, pattern: HatchPattern, within?: ClipShape): SheetEntity[] {
    const entities: SheetEntity[] = [];
    const factor = Sheets.factor(placed);
    // The stretches the breaks leave along each axis: one, unbounded, without a break.
    const stretches = (axis: 'x' | 'y'): [number, number][] => {
      const gone = (placed.breaks ?? []).filter((candidate) => candidate.axis === axis).sort((a, b) => a.from - b.from);
      // From the end of one strip to the start of the next; no end before the first and after the last.
      const starts = [-Infinity, ...gone.map((candidate) => candidate.to)];
      const ends = [...gone.map((candidate) => candidate.from), Infinity];
      return starts.map((start, index): [number, number] => [start, ends[index]]);
    };
    const inside = (low: number, high: number) => (Number.isFinite(low) ? (Number.isFinite(high) ? (low + high) / 2 : low + 1) : Number.isFinite(high) ? high - 1 : 0);
    for (const region of placed.drawing.regions ?? []) {
      const boxes = region.outer.map((curve) => Curves.bounds(curve));
      const reach = { min: { x: Math.min(...boxes.map((box) => box.min.x)), y: Math.min(...boxes.map((box) => box.min.y)) }, max: { x: Math.max(...boxes.map((box) => box.max.x)), y: Math.max(...boxes.map((box) => box.max.y)) } };
      for (const [x0, x1] of stretches('x')) {
        for (const [y0, y1] of stretches('y')) {
          if (reach.max.x <= x0 || reach.min.x >= x1 || reach.max.y <= y0 || reach.min.y >= y1) {
            continue;
          }
          const moved = Sheets.moved(placed, { x: inside(x0, x1), y: inside(y0, y1) });
          const side = { drawing: placed.drawing, scale: placed.scale, at: { x: placed.at.x + moved.x, y: placed.at.y + moved.y } };
          const paper = (point: Vec2): Vec2 => ({ x: side.at.x + factor * point.x, y: side.at.y + factor * point.y });
          const clips: ClipShape[] = [];
          if (placed.breaks?.length) {
            // This side of the breaks, no further than the region reaches: a side with no end is told in numbers a page can carry.
            clips.push({
              min: paper({ x: Math.max(x0, reach.min.x), y: Math.max(y0, reach.min.y) }),
              max: paper({ x: Math.min(x1, reach.max.x), y: Math.min(y1, reach.max.y) }),
            });
          }
          if (placed.crop) {
            clips.push(DrawingClip.isCircle(placed.crop)
              ? { center: paper(placed.crop.center), radius: placed.crop.radius * factor }
              : { min: paper(placed.crop.min), max: paper(placed.crop.max) });
          }
          if (within) {
            clips.push(within);
          }
          entities.push({
            kind: 'hatch',
            layer: HATCH_LAYER,
            outer: region.outer.map((curve) => Sheets.curve(side, curve)),
            holes: region.holes.map((hole) => hole.map((curve) => Sheets.curve(side, curve))),
            pattern: { ...pattern },
            origin: { ...side.at },
            ...(clips.length === 1 ? { clip: clips[0] } : clips.length > 1 ? { clip: clips } : {}),
            source: this.id,
          });
        }
      }
    }
    return entities;
  }

  /** What a crop and the breaks draw on the sheet: the crop's boundary when asked for, and a break line on either side of each blank. */
  private trimFurniture(placed: PlacedView): SheetEntity[] {
    const entities: SheetEntity[] = [];
    const source = this.id;
    if (this.ownCrop?.boundary && placed.crop) {
      const shape = placed.crop;
      if (DrawingClip.isCircle(shape)) {
        entities.push({ kind: 'curve', layer: BREAK_LAYER, width: 'narrow', curve: Sheets.curve(placed, { kind: 'circle', center: shape.center, radius: shape.radius }), source });
      } else {
        const corners = [shape.min, { x: shape.max.x, y: shape.min.y }, shape.max, { x: shape.min.x, y: shape.max.y }].map((corner) => Sheets.toPaper(placed, corner));
        entities.push({ kind: 'curve', layer: BREAK_LAYER, width: 'narrow', curve: { kind: 'polyline', points: corners, closed: true }, source });
      }
    }
    const box = placed.bounds;
    if (box) {
      const zigzag = SheetStyles.section(this.sheet.getStyle()).breakLine === 'zigzag';
      for (const gone of placed.breaks ?? []) {
        const across = gone.axis === 'x' ? 'y' : 'x';
        const [low, high] = [box.min[across] - BREAK_OVERSHOOT_MM, box.max[across] + BREAK_OVERSHOOT_MM];
        const middle = (low + high) / 2;
        for (const edge of [gone.from, gone.to]) {
          const where = placed.at[gone.axis] + Sheets.along(placed, gone.axis, edge);
          const point = (along: number, off = 0): Vec2 => (gone.axis === 'x' ? { x: where + off, y: along } : { x: along, y: where + off });
          const z = BREAK_ZIGZAG_MM;
          const points = zigzag && high - low > 4 * z
            ? [point(low), point(middle - z), point(middle - z / 2, z / 2), point(middle + z / 2, -z / 2), point(middle + z), point(high)]
            : [point(low), point(high)];
          entities.push({
            kind: 'curve',
            layer: BREAK_LAYER,
            width: 'narrow',
            curve: points.length === 2 ? { kind: 'line', a: points[0], b: points[1] } : { kind: 'polyline', points, closed: false },
            source,
          });
        }
      }
    }
    return entities;
  }

  /** The view's crop as its row tells it, or null for a view that is not cropped. */
  getCropProperties(): ViewCropProperties | null {
    if (!this.ownCrop) {
      return null;
    }
    const { shape, boundary } = this.ownCrop;
    const placed = this.placed;
    const pair = (point: Vec2): [number, number] => [point.x, point.y];
    if (DrawingClip.isCircle(shape)) {
      return {
        kind: 'circle', center: pair(shape.center), radius: shape.radius, boundary,
        paper: placed ? { center: pair(Sheets.toPaper(placed, shape.center)), radius: shape.radius * Sheets.factor(placed) } : null,
      };
    }
    return {
      kind: 'rectangle', from: pair(shape.min), to: pair(shape.max), boundary,
      paper: placed ? { from: pair(Sheets.toPaper(placed, shape.min)), to: pair(Sheets.toPaper(placed, shape.max)) } : null,
    };
  }

  /** The view's breaks as its row tells them, in the order written; empty for a view with none. */
  getBreakProperties(): ViewBreakProperties[] {
    const placed = this.placed;
    const resolved = this.resolvedBreaks();
    return this.ownBreaks.map((gone, index) => ({
      direction: gone.axis === 'x' ? 'horizontal' : 'vertical',
      from: gone.from,
      to: gone.to,
      gap: resolved[index].gap,
      ownGap: gone.gap !== null,
      paper: placed ? { from: placed.at[gone.axis] + Sheets.along(placed, gone.axis, gone.from), to: placed.at[gone.axis] + Sheets.along(placed, gone.axis, gone.to) } : null,
    }));
  }

  /** The view as its last build placed it, or null when it has not built or failed to. */
  getPlaced(): PlacedView | null {
    return this.placed;
  }

  /**
   * A stable description of what the view shows, for pairing a view with
   * itself in the render before (`DrawingCompare`): where it is and how it
   * is drawn are left out, so a move or a rescale keeps the pair.
   */
  signature(): string {
    if (this.source.kind === 'projected') {
      return `${this.source.parent.signature()}>${this.source.side}`;
    }
    if (this.source.kind !== 'model') {
      return `${this.source.parent.signature()}>${this.source.kind}`;
    }
    const model = this.source.model as { partName?: unknown } | null;
    const name = model && typeof model === 'object' && typeof model.partName === 'string' ? model.partName : '';
    return `${name}|${JSON.stringify(this.source.orientation)}|${this.configurationName ?? ''}`;
  }

  /**
   * What a properties panel shows of the view and what it needs to write
   * the statement again: each value as the view is drawn with it, and
   * which of them the statement itself set (`own`) — for a projected view
   * the others are its parent's. See {@link ViewProperties}.
   */
  getProperties(): ViewProperties {
    const root = this.getRootView();
    const part = root.part;
    const placed = this.placed;
    return {
      model: part?.partName ?? null,
      orientation: root.source.kind === 'model' ? root.source.orientation : 'front',
      side: this.getSide(),
      parent: this.getParentView()?.id ?? null,
      aligned: this.isAligned(),
      at: placed ? [placed.at.x, placed.at.y] : null,
      scale: [this.resolvedScale().paper, this.resolvedScale().model],
      hiddenLines: this.resolvedHiddenLines(),
      tangentEdges: this.resolvedTangentEdges(),
      centerlines: this.resolvedCenterlines(),
      rotate: root.turn,
      configuration: root.configurationName ?? DEFAULT_CONFIGURATION,
      configurations: [DEFAULT_CONFIGURATION, ...(part?.configurations ?? []).filter((name) => name !== DEFAULT_CONFIGURATION)],
      own: {
        at: this.position !== null,
        scale: this.ownScale !== null,
        hiddenLines: this.ownHiddenLines !== null,
        tangentEdges: this.ownTangentEdges !== null,
        centerlines: this.ownCenterlines !== null,
        rotate: this.turn !== 0,
        configuration: this.configurationName !== null,
        aligned: this.alignment !== null,
      },
    };
  }

  protected resolvedScale(): ViewScale {
    return this.ownScale ?? this.getParentView()?.resolvedScale() ?? { paper: 1, model: 1 };
  }

  protected resolvedHiddenLines(): boolean {
    return this.ownHiddenLines ?? this.getParentView()?.resolvedHiddenLines() ?? true;
  }

  protected resolvedTangentEdges(): ViewTangentEdges {
    return this.ownTangentEdges ?? this.getParentView()?.resolvedTangentEdges() ?? 'solid';
  }

  protected resolvedCenterlines(): boolean {
    return this.ownCenterlines ?? this.getParentView()?.resolvedCenterlines() ?? true;
  }

  /** The parent view as its build placed it; throws, as this view's build error, when it did not build. */
  protected parentPlaced(): PlacedView {
    const parent = this.getParentView()?.getPlaced();
    if (!parent) {
      throw new BuildError(`${this.statement()}: the parent view did not build.`, "Fix the parent view's row first.");
    }
    return parent;
  }

  /**
   * The frame the view is drawn in: its own orientation, turned; or its
   * parent's, folded to the side this view shows. A section view and a
   * detail view have their own.
   */
  protected resolvedFrame(): ViewFrame {
    if (this.source.kind === 'model') {
      return ViewFrames.turned(ViewFrames.of(this.source.orientation), this.turn);
    }
    const parent = this.parentPlaced();
    if (this.source.kind !== 'projected') {
      return parent.frame;
    }
    return ViewFrames.seenFrom(parent.frame, ViewFrames.shown(this.source.side, this.sheet.getProjection()));
  }

  /**
   * The drawing of `solids` seen in `frame`: through the view cache, so a
   * build that only moved the view projects nothing.
   *
   * Smooth edges are always projected, whatever the view does with them:
   * changing how they are drawn, or hiding them, is then a matter of the
   * page and projects nothing. Sources and line classes always, so that a
   * dimension can name what a curve came from.
   */
  protected projection(frame: ViewFrame, solids: readonly Solid[], unit: LengthUnit, hiddenLines: boolean): { drawing: Drawing2D; projected: boolean } {
    const request = {
      bodies: solids.map((solid) => solid.id),
      unit,
      frame,
      hiddenLines,
      tangentEdges: true,
      sources: true,
      lineClasses: true,
    };
    return ViewCache.shared.take(request, () => DrawingExport.fromView(
      // Each solid with the seams its wrapper records: the view shows no edge the viewer hides.
      solids.map((solid) => ({ shape: solid.getShape(), renderSeams: solid.getRenderSeams() })),
      { view: ViewFrames.plane(frame), unit, hiddenLines, tangentEdges: true, sources: true, lineClasses: true },
    ));
  }

  /** The centerlines and center marks the view draws by itself, as it is placed. */
  protected centerlinesOf(placed: PlacedView): ViewCenterlineSet {
    const { crop } = placed;
    const breaks = placed.breaks ?? [];
    // A mark whose middle the crop or a break took away goes with it.
    const keep = !crop && breaks.length === 0 ? undefined : (center: Vec2) =>
      !(crop !== undefined && DrawingClip.outside(crop, center) > 0) && !breaks.some((strip) => center[strip.axis] > strip.from && center[strip.axis] < strip.to);
    const all = ViewCenterlines.of(placed, SheetStyles.dimension(this.sheet.getStyle()), this.id, keep);
    if (!crop) {
      return all;
    }
    const shape: ClipShape = DrawingClip.isCircle(crop)
      ? { center: Sheets.toPaper(placed, crop.center), radius: crop.radius * Sheets.factor(placed) }
      : { min: Sheets.toPaper(placed, crop.min), max: Sheets.toPaper(placed, crop.max) };
    return DrawingViewObject.centerlinesWithin(all, shape);
  }

  /** Centerlines and center marks kept inside `shape` of the paper: each line cut where it crosses it, a mark whose middle is outside left out with its strokes. */
  protected static centerlinesWithin(all: ViewCenterlineSet, shape: ClipShape): ViewCenterlineSet {
    const marks = all.marks.filter((mark) => DrawingClip.outside(shape, mark.at) <= 0);
    const entities: SheetEntity[] = [];
    for (const entity of all.entities) {
      if (entity.kind !== 'curve') {
        entities.push(entity);
        continue;
      }
      for (const curve of DrawingClip.curve(entity.curve, shape, DRAWING_TOLERANCE_MM)) {
        entities.push({ ...entity, curve });
      }
    }
    const lines = all.lines.flatMap(([a, b]): [Vec2, Vec2][] =>
      DrawingClip.curve({ kind: 'line', a, b }, shape, DRAWING_TOLERANCE_MM).flatMap((curve) => (curve.kind === 'line' ? [[curve.a, curve.b] as [Vec2, Vec2]] : [])));
    return { entities, marks, lines };
  }

  /** The pieces of a view that is several side by side; nothing for any other. */
  protected resolvedPieces(): ViewPiece[] | undefined {
    return undefined;
  }

  /**
   * What the view draws on its sheet beside its curves and its
   * centerlines, once it is placed: see {@link getFurniture}. Nothing for a
   * `view()` or a projected view.
   */
  protected furnish(_placed: PlacedView): SheetEntity[] {
    return [];
  }

  /**
   * What the view draws on its **parent** to name itself, placed clear of
   * what is on the sheet so far: a section's cutting line with its arrows
   * and letters, a detail's letter beside its circle. It notes what it
   * takes of the paper (`sheet.occupy`). Run by the build, and again by the
   * placement pass once everything the user placed is on the sheet.
   */
  protected furnishMarks(_placed: PlacedView): SheetEntity[] {
    return [];
  }

  /** The label under the view, placed clear of what is on the sheet so far: as {@link furnishMarks}. */
  protected furnishLabel(_placed: PlacedView): SheetEntity[] {
    return [];
  }

  /** Note as taken what {@link furnish} drew where the statement puts it: a detail's circle on its parent. */
  protected occupyFixed(_placed: PlacedView): void {}

  /** What a detail view shows of its parent's drawing; nothing for any other view. */
  protected resolvedClip(): ClipShape | undefined {
    return undefined;
  }

  /**
   * A label under the view — `text` at `height` — at the first place it
   * stands clear of everything on the sheet: `gap` under `box`, a line
   * further down, and another; then above the view and further down in turn.
   * Noted as taken.
   */
  protected labelUnder(box: DrawingBounds, text: string, height: number, gap: number, layer: string): SheetText {
    const style = this.sheet.getStyle();
    const x = (box.min.x + box.max.x) / 2;
    const at = (above: boolean, row: number): SheetText => {
      const out = gap + row * (height + gap / 2);
      return { kind: 'text', layer, text, at: { x, y: above ? box.max.y + out : box.min.y - out }, height, align: 'center', valign: above ? 'bottom' : 'top', source: this.id };
    };
    // Under the view, and a line and two further down; then in turn above it and further down still: near the view
    // on either side before far from it.
    const candidates: SheetText[] = [at(false, 0), at(false, 1), at(false, 2)];
    for (let row = 0; row < LABEL_ROWS - 3; row++) {
      candidates.push(at(true, row), at(false, row + 3));
    }
    const obstacles = this.sheet.getOccupied();
    const paper = this.sheet.getFrameBox();
    const room = (label: SheetText) => Placements.boxOf(SheetTexts.box(label, style));
    const { candidate } = Placements.choose(candidates, (label) => Placements.conflicts({ texts: [room(label)] }, obstacles, { own: this, paper, clearance: LABEL_CLEARANCE_MM }));
    this.sheet.occupy(room(candidate), 'text', this);
    return candidate;
  }

  /**
   * Where a view nobody placed goes, from `at` — the place its rule gives
   * its origin — with `own` the box it fills about its origin: on along
   * `along` until it is clear of every other view and of the title block
   * and inside the sheet's frame. A place that reaches over the frame's
   * edge is pulled back inside, nearer its parent, when that leaves it
   * clear. When that line has no place at all: `'line'` tries the other way
   * along it, then, as `'anywhere'` does at once, the free place of the
   * frame nearest `at`. With none, and for `'stay'`, `at` itself.
   */
  protected clearSpot(at: Vec2, own: DrawingBounds, along: Vec2, otherwise: 'stay' | 'line' | 'anywhere'): Vec2 {
    const frame = this.sheet.getFrameBox();
    const taken: DrawingBounds[] = [
      ...this.sheet.getOccupied().filter((other) => other.kind === 'view' && other.owner !== this),
      SheetFrames.titleBlockBox(this.sheet.getSize(), this.sheet.getStandard()),
    ];
    const box = Placements.moved(own, at);
    // Past another view it keeps the gap it keeps from its parent — room for the label under either — and less
    // where the frame has no room for that much.
    const by = Placements.slide(box, along, taken, frame, PROJECTED_VIEW_GAP_MM) ?? Placements.slide(box, along, taken, frame, VIEW_CLEARANCE_MM);
    if (by !== null) {
      return { x: at.x + along.x * by, y: at.y + along.y * by };
    }
    // Past the frame's edge: back along the line just far enough to be inside it, when that is still clear of everything.
    const over = Math.max(
      along.x > 0 ? (box.max.x - frame.max.x) / along.x : along.x < 0 ? (box.min.x - frame.min.x) / along.x : 0,
      along.y > 0 ? (box.max.y - frame.max.y) / along.y : along.y < 0 ? (box.min.y - frame.min.y) / along.y : 0,
    );
    if (over > 0) {
      const inside = Placements.moved(box, { x: -along.x * over, y: -along.y * over });
      if (Placements.contains(Placements.grown(frame, 1e-9), inside) && !taken.some((other) => Placements.overlap(inside, other, VIEW_CLEARANCE_MM - 1e-9))) {
        return { x: at.x - along.x * over, y: at.y - along.y * over };
      }
    }
    if (otherwise === 'stay') {
      return at;
    }
    if (otherwise === 'line') {
      const other = { x: -along.x, y: -along.y };
      const back = Placements.slide(box, other, taken, frame, PROJECTED_VIEW_GAP_MM) ?? Placements.slide(box, other, taken, frame, VIEW_CLEARANCE_MM);
      if (back !== null) {
        return { x: at.x - along.x * back, y: at.y - along.y * back };
      }
    }
    const middle = { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2 };
    const size = { x: box.max.x - box.min.x, y: box.max.y - box.min.y };
    const free = Placements.nearestFree(size, middle, taken, frame, PROJECTED_VIEW_GAP_MM) ?? Placements.nearestFree(size, middle, taken, frame, VIEW_CLEARANCE_MM);
    return free ? { x: at.x + free.x - middle.x, y: at.y + free.y - middle.y } : at;
  }

  build(): void {
    this.placed = null;
    this.centerlineEntities = [];
    this.furniture = { fixed: [], marks: [], label: [], trim: [] };
    const frame = this.resolvedFrame();
    const part = this.getRootView().part;
    if (!part) {
      throw new BuildError(`${this.statement()}: the model of the view was not built.`);
    }
    const refusal = part.getRefusal();
    if (refusal !== null) {
      throw new BuildError(`${this.statement()}: the part '${part.partName}' did not build — ${refusal}`);
    }

    const solids = part.getShapes(undefined, 'solid').filter((shape): shape is Solid => shape.isSolid());
    const surfaces = part.getShapes().filter((shape) => shape.isBody() && !shape.isSolid()).length;
    if (solids.length === 0) {
      throw surfaces > 0
        ? new BuildError(
          `${this.statement()}: the part '${part.partName}' has only surfaces — a view draws solids.`,
          'Make solids of them with thicken(t, s).',
        )
        : new BuildError(`${this.statement()}: the part '${part.partName}' has no solid to draw.`);
    }

    const unit = part.getTargetUnit();
    const hiddenLines = this.resolvedHiddenLines();
    const tangentEdges = this.resolvedTangentEdges();
    const whole = this.projection(frame, solids, unit, hiddenLines);
    const drawing = this.trimmed(whole.drawing);
    const { projected } = whole;

    const scale = this.resolvedScale();
    const at = this.resolvedPosition(drawing, scale);
    const bounds = this.boundsAt(drawing, scale, at);
    const breaks = this.resolvedBreaks();
    const pieces = this.resolvedPieces();
    const clip = this.resolvedClip();
    this.placed = {
      frame, drawing, at, scale, hiddenLines, tangentEdges, bounds, projected, solids,
      ...(breaks.length > 0 ? { breaks } : {}),
      ...(this.ownCrop ? { crop: this.ownCrop.shape } : {}),
      ...(clip ? { clip } : {}),
      ...(pieces ? { pieces } : {}),
    };
    if (bounds) {
      this.sheet.occupy(bounds, 'view', this);
    }
    if (this.resolvedCenterlines()) {
      const drawn = this.centerlinesOf(this.placed);
      this.centerlineEntities = drawn.entities;
      drawn.marks.forEach((mark) => this.sheet.addCenterMark(mark));
      drawn.lines.forEach(([from, to]) => this.sheet.addCenterline(from, to));
    }
    // Placed against what is on the sheet so far; the placement pass lays the marks and the label out again
    // once every statement has built (`SheetPlacement.settle`).
    this.furniture.fixed = this.furnish(this.placed);
    this.furniture.trim = this.trimFurniture(this.placed);
    this.occupyFixed(this.placed);
    this.furniture.marks = this.furnishMarks(this.placed);
    this.furniture.label = this.furnishLabel(this.placed);

    const warnings: string[] = [...drawing.warnings];
    if (surfaces > 0) {
      warnings.push(`${surfaces} surface${surfaces === 1 ? '' : 's'} left out: a view draws solids.`);
    }
    const paper = this.sheet.getSize();
    if (bounds && (bounds.min.x < 0 || bounds.min.y < 0 || bounds.max.x > paper.width || bounds.max.y > paper.height)) {
      warnings.push("The view reaches beyond the edge of its sheet.");
    }
    this.setWarnings(warnings);
  }

  /**
   * Where the model's origin lands on the sheet. A `view()`: where `.at()`
   * put it, else where the view's box is centred in the sheet's frame. A projected
   * view: its parent's coordinate across the line between the two, so the
   * model's origin is at the same height (or the same distance from the
   * left) in both; along that line, where `.at()` put it, else far enough
   * for a gap of {@link PROJECTED_VIEW_GAP_MM} between the two boxes. One
   * freed by `.aligned(false)` is where `.at()` put it, both coordinates.
   */
  protected resolvedPosition(drawing: Drawing2D, scale: ViewScale): Vec2 {
    if (this.source.kind !== 'projected') {
      if (this.position) {
        return { ...this.position };
      }
      const frame = SheetFrames.frame(this.sheet.getSize(), this.sheet.getStandard());
      const centre = { x: (frame.min.x + frame.max.x) / 2, y: (frame.min.y + frame.max.y) / 2 };
      if (this.ownBreaks.length > 0) {
        // A broken view is centred as it is drawn, closed up.
        const box = this.boundsAt(drawing, scale, { x: 0, y: 0 });
        return box ? { x: centre.x - (box.min.x + box.max.x) / 2, y: centre.y - (box.min.y + box.max.y) / 2 } : centre;
      }
      return Sheets.centred(drawing, scale, centre);
    }

    const parent = this.parentPlaced();
    const side = this.source.side;
    const across = side === 'left' || side === 'right';
    if (this.position) {
      if (this.alignment === false) {
        return { ...this.position };
      }
      return across ? { x: this.position.x, y: parent.at.y } : { x: parent.at.x, y: this.position.y };
    }
    // The parent's box, or its origin when it draws nothing; this view's own box about its origin.
    const edge = parent.bounds ?? { min: parent.at, max: parent.at };
    const own = this.boundsAt(drawing, scale, { x: 0, y: 0 }) ?? { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } };
    // On from there, away from the parent, past whatever other view is in the way: a projected view keeps its side.
    switch (side) {
      case 'right':
        return this.clearSpot({ x: edge.max.x + PROJECTED_VIEW_GAP_MM - own.min.x, y: parent.at.y }, own, { x: 1, y: 0 }, 'stay');
      case 'left':
        return this.clearSpot({ x: edge.min.x - PROJECTED_VIEW_GAP_MM - own.max.x, y: parent.at.y }, own, { x: -1, y: 0 }, 'stay');
      case 'above':
        return this.clearSpot({ x: parent.at.x, y: edge.max.y + PROJECTED_VIEW_GAP_MM - own.min.y }, own, { x: 0, y: 1 }, 'stay');
      case 'below':
        return this.clearSpot({ x: parent.at.x, y: edge.min.y - PROJECTED_VIEW_GAP_MM - own.max.y }, own, { x: 0, y: -1 }, 'stay');
    }
  }

  /**
   * Where the model's origin lands for a view folded from its parent about
   * a line and seen along `sight` (a unit vector of the paper): lined up
   * with the parent across that line, on the side the sheet's projection
   * puts a view seen that way — first angle where `sight` points, third
   * angle behind it. Along that line it is where `.at()` put it (the
   * coordinate across is ignored), else far enough for a gap of
   * {@link PROJECTED_VIEW_GAP_MM} between the two boxes. `.aligned(false)`
   * frees it: `.at()` then places it anywhere.
   */
  protected positionAcross(sight: Vec2, drawing: Drawing2D, scale: ViewScale): Vec2 {
    const parent = this.parentPlaced();
    const towards: Vec2 = this.sheet.getProjection() === 'first' ? sight : { x: -sight.x + 0, y: -sight.y + 0 };
    const out = (reach: number): Vec2 => ({ x: parent.at.x + towards.x * reach, y: parent.at.y + towards.y * reach });
    if (this.position) {
      if (this.alignment === false) {
        return { ...this.position };
      }
      return out((this.position.x - parent.at.x) * towards.x + (this.position.y - parent.at.y) * towards.y);
    }
    const corners = (box: { min: Vec2; max: Vec2 }): Vec2[] => [box.min, { x: box.max.x, y: box.min.y }, box.max, { x: box.min.x, y: box.max.y }];
    // How far the parent's box reaches from its origin towards this view, and this view's own from its origin back at the parent.
    const edge = parent.bounds ?? { min: parent.at, max: parent.at };
    const far = Math.max(...corners(edge).map((corner) => (corner.x - parent.at.x) * towards.x + (corner.y - parent.at.y) * towards.y));
    const own = this.boundsAt(drawing, scale, { x: 0, y: 0 }) ?? { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } };
    const near = Math.min(...corners(own).map((corner) => corner.x * towards.x + corner.y * towards.y));
    // On from there along the line of sight, past whatever other view is in the way — a second section looking the
    // same way lands beyond the first. A section is named by its letters, so one with no room on that line may go
    // to its other side or anywhere free; an auxiliary view stays where its fold puts it.
    return this.clearSpot(out(far + PROJECTED_VIEW_GAP_MM - near), own, towards, this.source.kind === 'section' ? 'line' : 'stay');
  }

  /**
   * A view is never taken over from the render before: its build is the
   * placement, which is cheap, and the projection behind it comes from the
   * view cache.
   */
  override compareTo(_other: SceneObject): boolean {
    return false;
  }

  getType(): string {
    return this.getParentView() ? 'projected-view' : 'view';
  }

  override getDisplayType(): string {
    return STATEMENTS[this.source.kind].display;
  }

  /** What the statement set of the values every view has, as a row's `serialize()` lists them. */
  protected serializeOwn(): Record<string, unknown> {
    return {
      ...(this.position ? { at: [this.position.x, this.position.y] } : {}),
      ...(this.ownScale ? { scale: [this.ownScale.paper, this.ownScale.model] } : {}),
      ...(this.ownHiddenLines !== null ? { hiddenLines: this.ownHiddenLines } : {}),
      ...(this.ownTangentEdges !== null ? { tangentEdges: this.ownTangentEdges } : {}),
      ...(this.ownCenterlines !== null ? { centerlines: this.ownCenterlines } : {}),
      ...(this.ownCrop ? { crop: this.ownCrop } : {}),
      ...(this.ownBreaks.length > 0 ? { breaks: this.ownBreaks } : {}),
    };
  }

  /** What the build resolved, as a row's `serialize()` lists it: the numbers the sheet shows. Empty for a view that did not build. */
  protected serializePlaced(): Record<string, unknown> {
    const placed = this.placed;
    return placed ? {
      placed: {
        at: [placed.at.x, placed.at.y],
        scale: [placed.scale.paper, placed.scale.model],
        hiddenLines: placed.hiddenLines,
        tangentEdges: placed.tangentEdges,
        ...(placed.frame.name ? { view: placed.frame.name } : {}),
      },
    } : {};
  }

  serialize(): Record<string, unknown> {
    const own = this.serializeOwn();
    // What the statement set, then what the build resolved: the numbers the sheet shows.
    const resolved = this.serializePlaced();
    if (this.source.kind === 'projected') {
      return {
        parent: this.source.parent.id,
        side: this.source.side,
        ...(this.alignment !== null ? { aligned: this.alignment } : {}),
        ...own,
        ...resolved,
      };
    }
    if (this.source.kind !== 'model') {
      return { parent: this.source.parent.id, ...own, ...resolved };
    }
    const model = this.part?.partName ?? null;
    return {
      model,
      orientation: this.source.orientation,
      ...(this.turn !== 0 ? { rotate: this.turn } : {}),
      ...(this.configurationName !== null ? { configuration: this.configurationName } : {}),
      ...own,
      ...resolved,
    };
  }
}
