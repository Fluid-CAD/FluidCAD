import { SceneObject } from "../../common/scene-object.js";
import { BuildError } from "../../common/build-error.js";
import type { Solid } from "../../common/solid.js";
import type { Part } from "../part.js";
import { DEFAULT_CONFIGURATION } from "../../param-registry.js";
import { DrawingExport, SheetFrames, SheetStyles, Sheets } from "../../io/drawing/index.js";
import type { Drawing2D, DrawingBounds, HatchPattern, SheetEntity, Vec2, ViewFrame, ViewScale } from "../../io/drawing/index.js";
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
};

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
  | { kind: 'detail'; parent: DrawingViewObject };

/** The statement each kind of view is written with, and what a message calls the view. */
const STATEMENTS: Record<ViewSource['kind'], { statement: string; display: string; called: string }> = {
  model: { statement: 'view()', display: 'View', called: 'view' },
  projected: { statement: 'projectedView()', display: 'Projected view', called: 'projected view' },
  section: { statement: 'sectionView()', display: 'Section view', called: 'section view' },
  detail: { statement: 'detailView()', display: 'Detail view', called: 'detail view' },
};

/** The blank a projected view leaves between itself and its parent when its statement does not place it, in paper millimetres. */
export const PROJECTED_VIEW_GAP_MM = 20;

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
  /** What else the last build drew for the view on its sheet: see {@link getFurniture}. */
  private furniture: SheetEntity[] = [];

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
        : `${this.statement()}: the parent view is on another sheet — a ${STATEMENTS[source.kind].called} is drawn on its parent's sheet.`);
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
   * never placed sits 20 mm from its parent's edge. After `.aligned(false)`
   * both coordinates count, as for a `view()`.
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
      return this.reject(`${this.statement()}: a ${STATEMENTS[this.source.kind].called} cannot be turned — turn the view it is made from.`);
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
      return this.reject(`${this.statement()}: a ${STATEMENTS[this.source.kind].called} draws what its parent draws — set the configuration on the parent.`);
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
    return (this.source.kind === 'projected' || this.source.kind === 'section') && this.alignment !== false;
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
    return this.furniture;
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
    return this.projection(placed.frame, placed.solids, placed.drawing.unit, hiddenLines);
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
    return ViewCenterlines.of(placed, SheetStyles.dimension(this.sheet.getStyle()), this.id);
  }

  /**
   * What the view draws on its sheet beside its curves and its
   * centerlines, once it is placed: see {@link getFurniture}. Nothing for a
   * `view()` or a projected view.
   */
  protected furnish(_placed: PlacedView): SheetEntity[] {
    return [];
  }

  build(): void {
    this.placed = null;
    this.centerlineEntities = [];
    this.furniture = [];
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
    const { drawing, projected } = this.projection(frame, solids, unit, hiddenLines);

    const scale = this.resolvedScale();
    const at = this.resolvedPosition(drawing, scale);
    const bounds = Sheets.bounds({ drawing, scale, at });
    this.placed = { frame, drawing, at, scale, hiddenLines, tangentEdges, bounds, projected, solids };
    if (bounds) {
      this.sheet.occupy(bounds, 'view', this);
    }
    if (this.resolvedCenterlines()) {
      const drawn = this.centerlinesOf(this.placed);
      this.centerlineEntities = drawn.entities;
      drawn.marks.forEach((mark) => this.sheet.addCenterMark(mark));
      drawn.lines.forEach(([from, to]) => this.sheet.addCenterline(from, to));
    }
    this.furniture = this.furnish(this.placed);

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
      return Sheets.centred(drawing, scale, { x: (frame.min.x + frame.max.x) / 2, y: (frame.min.y + frame.max.y) / 2 });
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
    const own = Sheets.bounds({ drawing, scale, at: { x: 0, y: 0 } }) ?? { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } };
    switch (side) {
      case 'right':
        return { x: edge.max.x + PROJECTED_VIEW_GAP_MM - own.min.x, y: parent.at.y };
      case 'left':
        return { x: edge.min.x - PROJECTED_VIEW_GAP_MM - own.max.x, y: parent.at.y };
      case 'above':
        return { x: parent.at.x, y: edge.max.y + PROJECTED_VIEW_GAP_MM - own.min.y };
      case 'below':
        return { x: parent.at.x, y: edge.min.y - PROJECTED_VIEW_GAP_MM - own.max.y };
    }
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
