import type { Solid } from "../../common/solid.js";
import { BuildError } from "../../common/build-error.js";
import type { Scene } from "../../rendering/scene.js";
import { Curves, DRAWING_TOLERANCE_MM, DrawingClip, Hatches, SECTION_LAYER, SheetStyles, SheetTexts, Sheets } from "../../io/drawing/index.js";
import type { ClipShape, Curve2D, Drawing2D, DrawingBounds, HatchPattern, SheetEntity, SheetText, Vec2, ViewFrame, ViewScale } from "../../io/drawing/index.js";
import { Placements } from "../../drafting/placement.js";
import type { LengthUnit } from "../../units/units.js";
import { ViewLabels } from "./view-labels.js";
import type { ViewLetters, ViewPoint, ViewPointInfo } from "./view-labels.js";
import type { ViewCenterlineSet } from "./view-centerlines.js";
import { DrawingViewObject, PROJECTED_VIEW_GAP_MM } from "./view.js";
import type { PlacedView, ViewPiece } from "./view.js";
import type { SheetObject } from "./sheet.js";

/** How many times its parent's scale a detail view is drawn at when its statement states none. */
const DETAIL_ENLARGEMENT = 2;
/** The bearings a detail's letter is tried at round its boundary on the parent, in degrees: up and to the right first. */
const LETTER_BEARINGS = [45, 135, -45, -135, 0, 90, 180, -90];

/**
 * A detail view's row beside what every view's has (`ViewProperties`): the
 * circle it shows, as its statement says it and as it came out, and how it
 * is named.
 */
export type DetailViewProperties = {
  /** The row id of the view the circle is drawn on. */
  parent: string;
  /** The letter the detail is named with, and whether its statement states it (`false`: the next free one of the drawing). */
  label: string;
  ownLabel: boolean;
  /** The circle's centre as the statement gives it — two numbers in the parent's plane, or a reference — and its radius in model lengths; null for a statement that names no circle. */
  center: ViewPointInfo | null;
  radius: number | null;
  /**
   * The circle as it came out: in the parent's plane (model lengths), on
   * the paper where the parent shows it, and on the paper around the
   * detail itself (millimetres). Null for a detail that did not build.
   */
  circle: {
    model: { center: [number, number]; radius: number };
    paper: { center: [number, number]; radius: number };
    boundary: { center: [number, number]; radius: number };
  } | null;
  /** What the detail is cut to: a `'circle'` (`center`, `radius`, `circle`) or a `'rectangle'` (`corners`, `rectangle`); null for a statement that names neither. */
  shape: 'circle' | 'rectangle' | null;
  /** A rectangle's two opposite corners as the statement gives them, each two numbers in the parent's plane or a reference; null for a circle. */
  corners: [ViewPointInfo, ViewPointInfo] | null;
  /** A rectangle as it came out, as `circle` tells a circle: each a `from` (its lower left corner) and a `to`. Null for a circle, and for a detail that did not build. */
  rectangle: {
    model: { from: [number, number]; to: [number, number] };
    paper: { from: [number, number]; to: [number, number] };
    boundary: { from: [number, number]; to: [number, number] };
  } | null;
};

/**
 * A detail of a view: `detailView(front).circle([30, 12], 8).scale(2, 1)`.
 * What its parent draws inside a circle, cut to the circle and drawn
 * larger somewhere else on the sheet — a row of the timeline, and a view
 * like any other: it is seen in its parent's frame, so a dimension written
 * about it states the model's own length, whatever the scale.
 *
 * The curves are the parent's, cut where they cross the circle
 * (`DrawingClip`): nothing is projected for a detail, and the cut is kept
 * for as long as the parent's drawing is. What the build leaves on the
 * sheet beside them (`getFurniture`): the circle and the detail's letter
 * on the parent, the boundary circle round the detail, the label under it
 * and, for a detail of a section, the hatch inside the boundary.
 */
export class DetailViewObject extends DrawingViewObject {
  /** The cuts of each parent drawing, by the circle: a render that moved the detail cuts nothing again. */
  private static readonly clips = new WeakMap<Drawing2D, Map<string, Drawing2D>>();

  private center: ViewPoint | null = null;
  private radius: number | null = null;
  private corners: [ViewPoint, ViewPoint] | null = null;
  private ownLabel: string | null = null;
  /** The circle or the rectangle the last build read from the statement, in the parent's plane. */
  private resolved: ClipShape | null = null;

  constructor(sheet: SheetObject, private readonly parentView: DrawingViewObject, private readonly scene: Scene, private readonly letters: ViewLetters) {
    super(sheet, { kind: 'detail', parent: parentView });
  }

  /**
   * The part of the parent the detail shows: a circle about `center` —
   * `[x, y]` in the parent's plane, model lengths from where the model's
   * origin is seen, or a reference of the parent view, which stands for one
   * point of what it names — of `radius`, a model length.
   *
   *     detailView(front).circle([30, 12], 8);
   *     detailView(front).circle(front.feature('Bore').internalFaces(), 10);
   */
  circle(center: unknown, radius: number): this {
    const read = ViewLabels.read(center);
    if (read === null || typeof radius !== 'number' || !Number.isFinite(radius) || radius <= 0) {
      return this.reject("detailView(): .circle(center, radius) takes the centre — [x, y] in the parent's plane, or a reference — and a positive radius, e.g. .circle([30, 12], 8).");
    }
    this.center = read;
    this.radius = radius;
    this.corners = null;
    return this;
  }

  /**
   * The part of the parent the detail shows, as a rectangle instead of a
   * circle: two opposite corners, each `[x, y]` in the parent's plane or a
   * reference of the parent view.
   *
   *     detailView(front).rectangle([20, 0], [45, 14]);
   */
  rectangle(from: unknown, to: unknown): this {
    const read = [ViewLabels.read(from), ViewLabels.read(to)];
    if (read[0] === null || read[1] === null) {
      return this.reject("detailView(): .rectangle(from, to) takes two opposite corners, each [x, y] in the parent's plane or a reference, e.g. .rectangle([20, 0], [45, 14]).");
    }
    this.corners = read as [ViewPoint, ViewPoint];
    this.center = null;
    this.radius = null;
    return this;
  }

  /** The letter the detail is named with, at its circle on the parent and under the view. Without it: the next one no section or detail of the drawing has. */
  label(text: string): this {
    if (typeof text !== 'string' || text.trim().length === 0 || /[\r\n]/.test(text)) {
      return this.reject("detailView(): .label() takes the detail's letter, e.g. .label('B').");
    }
    this.ownLabel = text.trim();
    return this;
  }

  /** The detail's own label, or null when the drawing hands it its letter. */
  getOwnLabel(): string | null {
    return this.ownLabel;
  }

  /** A detail of a section is hatched as the section is. */
  override getHatchPattern(): HatchPattern | null {
    return this.parentView.getHatchPattern();
  }

  /** Twice its parent's scale unless the statement states one, as the ratio reads shortest: 2:1 of a parent at 1:1, 1:1 of one at 1:2. */
  protected override resolvedScale(): ViewScale {
    if (this.ownScale) {
      return this.ownScale;
    }
    const parent = super.resolvedScale();
    const ratio = (DETAIL_ENLARGEMENT * parent.paper) / parent.model;
    return ratio >= 1 ? { paper: ratio, model: 1 } : { paper: 1, model: 1 / ratio };
  }

  /** The parent's own frame: a detail is the same view, larger. This is where the statement's circle is read. */
  protected override resolvedFrame(): ViewFrame {
    this.resolved = null;
    const parent = this.parentPlaced();
    if (this.corners !== null) {
      const [a, b] = this.corners.map((corner) => ViewLabels.resolve(this.scene, corner, this.parentView, parent, 'detailView()'));
      if (a.x === b.x || a.y === b.y) {
        throw new BuildError("detailView(): the two corners of the rectangle are in one line.", "Give two opposite corners, e.g. .rectangle([20, 0], [45, 14]).");
      }
      this.resolved = { min: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) }, max: { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) } };
      return parent.frame;
    }
    if (this.center === null || this.radius === null) {
      throw new BuildError("detailView(): nothing says what it shows.", "Write .circle([x, y], radius).");
    }
    this.resolved = { center: ViewLabels.resolve(this.scene, this.center, this.parentView, parent, 'detailView()'), radius: this.radius };
    return parent.frame;
  }

  protected override projection(_frame: ViewFrame, _solids: readonly Solid[], unit: LengthUnit, hiddenLines: boolean): { drawing: Drawing2D; projected: boolean } {
    const source = this.parentView.projectedWith(hiddenLines);
    const circle = this.resolved!;
    const key = DrawingClip.isCircle(circle)
      ? `${circle.center.x + 0},${circle.center.y + 0},${circle.radius}`
      : `r${circle.min.x + 0},${circle.min.y + 0},${circle.max.x + 0},${circle.max.y + 0}`;
    let known = DetailViewObject.clips.get(source.drawing);
    if (!known) {
      known = new Map();
      DetailViewObject.clips.set(source.drawing, known);
    }
    let drawing = known.get(key);
    if (!drawing) {
      if (DrawingClip.isCircle(circle)) {
        drawing = DrawingClip.circle(source.drawing, circle, Curves.tolerance(unit, DRAWING_TOLERANCE_MM));
      } else {
        // A detail is as large as its boundary, whatever it holds.
        drawing = { ...DrawingClip.shape(source.drawing, circle, Curves.tolerance(unit, DRAWING_TOLERANCE_MM)), bounds: { min: { ...circle.min }, max: { ...circle.max } } };
      }
      if (drawing.entities.length === 0 && (drawing.regions ?? []).length === 0) {
        throw new BuildError(
          DrawingClip.isCircle(circle) ? "detailView(): the circle holds nothing of the parent view." : "detailView(): the rectangle holds nothing of the parent view.",
          DrawingClip.isCircle(circle) ? "Move it with .circle([x, y], radius) to where the part is drawn." : "Move it with .rectangle(from, to) to where the part is drawn.",
        );
      }
      known.set(key, drawing);
    }
    return { drawing, projected: source.projected };
  }

  /**
   * Where the model's origin lands on the sheet: so that the circle's
   * centre is where `.at(x, y)` says. A detail never placed sits to the
   * right of its parent, its centre level with the circle's — further to
   * the right where another view is in the way, and where the sheet has no
   * room on that line, at the free place nearest it.
   */
  protected override resolvedPosition(drawing: Drawing2D, scale: ViewScale): Vec2 {
    const parent = this.parentPlaced();
    const shape = this.resolved!;
    const box = DrawingClip.box(shape);
    const middle: Vec2 = { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2 };
    const factor = Sheets.factor({ drawing, scale });
    if (this.position) {
      return { x: this.position.x - middle.x * factor, y: this.position.y - middle.y * factor };
    }
    const centre = {
      x: (parent.bounds?.max.x ?? parent.at.x) + PROJECTED_VIEW_GAP_MM + ((box.max.x - box.min.x) / 2) * factor,
      y: Sheets.toPaper(parent, middle).y,
    };
    // On to the right past whatever other view is there; with no room on that line, the free place nearest it.
    const own = { min: { x: box.min.x * factor, y: box.min.y * factor }, max: { x: box.max.x * factor, y: box.max.y * factor } };
    return this.clearSpot({ x: centre.x - middle.x * factor, y: centre.y - middle.y * factor }, own, { x: 1, y: 0 }, 'anywhere');
  }

  /** A detail of an unfolded section is seen as that section is: each stretch in its own frame. */
  protected override resolvedPieces(): ViewPiece[] | undefined {
    return this.parentView.getPlaced()?.pieces;
  }

  /** The centerlines and center marks of what the detail shows, kept inside its boundary: a mark whose middle is outside is left out. */
  protected override centerlinesOf(placed: PlacedView): ViewCenterlineSet {
    return DrawingViewObject.centerlinesWithin(super.centerlinesOf(placed), this.boundary(placed));
  }

  /** The detail's boundary on the paper: the circle or the rectangle, where the detail shows it. */
  private boundary(placed: PlacedView): ClipShape {
    return DetailViewObject.onPaper(placed, this.resolved!);
  }

  /** A shape of a view's drawing, on the paper as that view shows it. */
  private static onPaper(placed: PlacedView, shape: ClipShape): ClipShape {
    return DrawingClip.isCircle(shape)
      ? { center: Sheets.toPaper(placed, shape.center), radius: shape.radius * Sheets.factor(placed) }
      : { min: Sheets.toPaper(placed, shape.min), max: Sheets.toPaper(placed, shape.max) };
  }

  /** A shape of the paper as the curve that is drawn round it. */
  private static outline(shape: ClipShape): Curve2D {
    return DrawingClip.isCircle(shape)
      ? { kind: 'circle', center: shape.center, radius: shape.radius }
      : { kind: 'polyline', points: [shape.min, { x: shape.max.x, y: shape.min.y }, shape.max, { x: shape.min.x, y: shape.max.y }], closed: true };
  }

  protected override furnish(placed: PlacedView): SheetEntity[] {
    const parent = this.parentPlaced();
    const source = this.id;
    const boundary = this.boundary(placed);
    const entities: SheetEntity[] = [];

    const pattern = this.getHatchPattern();
    if (pattern) {
      entities.push(...this.hatches(placed, pattern, boundary));
    }
    // On the parent: the circle or the rectangle. Round the detail: its boundary.
    entities.push(
      { kind: 'curve', layer: SECTION_LAYER, width: 'narrow', curve: DetailViewObject.outline(DetailViewObject.onPaper(parent, this.resolved!)), source },
      { kind: 'curve', layer: SECTION_LAYER, width: 'narrow', curve: DetailViewObject.outline(boundary), source },
    );
    return entities;
  }

  /** The circle or the rectangle on the parent keeps text off it, and off what it encloses. */
  protected override occupyFixed(_placed: PlacedView): void {
    const parent = this.parentView.getPlaced();
    if (!parent || !this.resolved) {
      return;
    }
    const shown = DetailViewObject.onPaper(parent, this.resolved);
    this.sheet.occupy(DrawingClip.box(shown), 'line', this.parentView, DrawingClip.isCircle(shown) ? shown : undefined);
  }

  protected override resolvedClip(): ClipShape | undefined {
    return this.resolved ?? undefined;
  }

  /**
   * The detail's letter on the parent, beside the circle or the rectangle.
   *
   * It is tried round the boundary — up and to the right first, then the
   * other three corners, then the four sides — and stands at the first
   * place that is clear of what is on the sheet and not on a hatched face
   * of the parent. Where every place is taken, at the one that runs into
   * least; the hatch is then left out round it.
   */
  protected override furnishMarks(_placed: PlacedView): SheetEntity[] {
    const parent = this.parentPlaced();
    const sheetStyle = this.sheet.getStyle();
    const style = SheetStyles.section(sheetStyle);
    const shown = DetailViewObject.onPaper(parent, this.resolved!);
    const box = DrawingClip.box(shown);
    const clear = style.labelGap / 2 + style.letterHeight / 2;
    const letter = this.letters.letterOf(this);
    const marks = LETTER_BEARINGS.map((degrees): SheetText => {
      const angle = (degrees * Math.PI) / 180;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      const at = DrawingClip.isCircle(shown)
        ? { x: shown.center.x + (shown.radius + clear) * cos, y: shown.center.y + (shown.radius + clear) * sin }
        : {
          x: (box.min.x + box.max.x) / 2 + Math.sign(Math.round(cos * 2)) * ((box.max.x - box.min.x) / 2 + clear),
          y: (box.min.y + box.max.y) / 2 + Math.sign(Math.round(sin * 2)) * ((box.max.y - box.min.y) / 2 + clear),
        };
      return { kind: 'text', layer: SECTION_LAYER, text: letter, at, height: style.letterHeight, align: 'center', valign: 'middle', source: this.id };
    });
    // The parent's hatched faces, as polygons of the paper: a letter whose box has a corner or its middle in one is on hatch.
    const hatched = this.parentView.getHatchPattern()
      ? (parent.drawing.regions ?? []).map((region) => ({
        outer: Hatches.polygon(region.outer.map((curve) => Sheets.curve(parent, curve)), 0.05),
        holes: region.holes.map((hole) => Hatches.polygon(hole.map((curve) => Sheets.curve(parent, curve)), 0.05)),
      }))
      : [];
    const onHatch = (room: DrawingBounds): boolean => {
      const points = [room.min, room.max, { x: room.min.x, y: room.max.y }, { x: room.max.x, y: room.min.y }, { x: (room.min.x + room.max.x) / 2, y: (room.min.y + room.max.y) / 2 }];
      return hatched.some((region) => points.some((point) => Placements.insidePolygon(point, region.outer) && !region.holes.some((hole) => Placements.insidePolygon(point, hole))));
    };
    const obstacles = this.sheet.getOccupied();
    const paper = this.sheet.getFrameBox();
    const room = (mark: SheetText) => Placements.boxOf(SheetTexts.box(mark, sheetStyle));
    const { candidate: mark } = Placements.choose(marks, (candidate) =>
      Placements.conflicts({ texts: [room(candidate)] }, obstacles, { own: this.parentView, within: true, paper }) + (onHatch(room(candidate)) ? 1 : 0));
    this.sheet.occupy(room(mark), 'text', this.parentView);
    return [mark];
  }

  /** The label under the detail, which states its scale. */
  protected override furnishLabel(placed: PlacedView): SheetEntity[] {
    const style = SheetStyles.section(this.sheet.getStyle());
    const text = ViewLabels.detail(this.letters.letterOf(this), this.sheet.getStandard(), placed.scale);
    return [this.labelUnder(DrawingClip.box(this.boundary(placed)), text, style.letterHeight, style.labelGap, SECTION_LAYER)];
  }

  /** What a panel shows of the detail beside the view's own values, and what it needs to write the statement again. */
  getDetailProperties(): DetailViewProperties {
    const placed = this.getPlaced();
    const parent = this.parentView.getPlaced();
    const shape = placed && parent ? this.resolved : null;
    const circle = shape && DrawingClip.isCircle(shape) ? shape : null;
    const rectangle = shape && !DrawingClip.isCircle(shape) ? shape : null;
    const pair = (point: Vec2): [number, number] => [point.x, point.y];
    const corners = (view: PlacedView, box: { min: Vec2; max: Vec2 }) => ({ from: pair(Sheets.toPaper(view, box.min)), to: pair(Sheets.toPaper(view, box.max)) });
    return {
      parent: this.parentView.id,
      label: this.letters.letterOf(this),
      ownLabel: this.ownLabel !== null,
      center: this.center ? ViewLabels.info(this.center) : null,
      radius: this.radius,
      circle: circle ? {
        model: { center: pair(circle.center), radius: circle.radius },
        paper: { center: pair(Sheets.toPaper(parent!, circle.center)), radius: circle.radius * Sheets.factor(parent!) },
        boundary: { center: pair(Sheets.toPaper(placed!, circle.center)), radius: circle.radius * Sheets.factor(placed!) },
      } : null,
      shape: this.corners !== null ? 'rectangle' : this.center !== null ? 'circle' : null,
      corners: this.corners ? [ViewLabels.info(this.corners[0]), ViewLabels.info(this.corners[1])] : null,
      rectangle: rectangle ? {
        model: { from: pair(rectangle.min), to: pair(rectangle.max) },
        paper: corners(parent!, rectangle),
        boundary: corners(placed!, rectangle),
      } : null,
    };
  }

  override getType(): string {
    return 'detail-view';
  }

  override serialize(): Record<string, unknown> {
    return {
      parent: this.parentView.id,
      ...(this.center ? { center: ViewLabels.info(this.center) } : {}),
      ...(this.radius !== null ? { radius: this.radius } : {}),
      ...(this.corners ? { corners: this.corners.map((corner) => ViewLabels.info(corner)) } : {}),
      ...(this.ownLabel !== null ? { label: this.ownLabel } : {}),
      ...this.serializeOwn(),
      ...this.serializePlaced(),
    };
  }
}
