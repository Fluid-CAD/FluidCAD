import type { Solid } from "../../common/solid.js";
import { BuildError } from "../../common/build-error.js";
import type { Scene } from "../../rendering/scene.js";
import { Curves, DRAWING_TOLERANCE_MM, DrawingClip, HATCH_LAYER, SECTION_LAYER, SheetStyles, SheetTexts, Sheets } from "../../io/drawing/index.js";
import type { ClipCircle, Drawing2D, HatchPattern, SheetEntity, SheetText, Vec2, ViewFrame, ViewScale } from "../../io/drawing/index.js";
import type { LengthUnit } from "../../units/units.js";
import { ViewLabels } from "./view-labels.js";
import type { ViewLetters, ViewPoint, ViewPointInfo } from "./view-labels.js";
import type { ViewCenterlineSet } from "./view-centerlines.js";
import { DrawingViewObject, PROJECTED_VIEW_GAP_MM } from "./view.js";
import type { PlacedView } from "./view.js";
import type { SheetObject } from "./sheet.js";

/** How many times its parent's scale a detail view is drawn at when its statement states none. */
const DETAIL_ENLARGEMENT = 2;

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
  private ownLabel: string | null = null;
  /** The circle the last build read from the statement, in the parent's plane. */
  private resolved: ClipCircle | null = null;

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
    if (this.center === null || this.radius === null) {
      throw new BuildError("detailView(): nothing says what it shows.", "Write .circle([x, y], radius).");
    }
    this.resolved = { center: ViewLabels.resolve(this.scene, this.center, this.parentView, parent, 'detailView()'), radius: this.radius };
    return parent.frame;
  }

  protected override projection(_frame: ViewFrame, _solids: readonly Solid[], unit: LengthUnit, hiddenLines: boolean): { drawing: Drawing2D; projected: boolean } {
    const source = this.parentView.projectedWith(hiddenLines);
    const circle = this.resolved!;
    const key = `${circle.center.x + 0},${circle.center.y + 0},${circle.radius}`;
    let known = DetailViewObject.clips.get(source.drawing);
    if (!known) {
      known = new Map();
      DetailViewObject.clips.set(source.drawing, known);
    }
    let drawing = known.get(key);
    if (!drawing) {
      drawing = DrawingClip.circle(source.drawing, circle, Curves.tolerance(unit, DRAWING_TOLERANCE_MM));
      if (drawing.entities.length === 0 && (drawing.regions ?? []).length === 0) {
        throw new BuildError("detailView(): the circle holds nothing of the parent view.", "Move it with .circle([x, y], radius) to where the part is drawn.");
      }
      known.set(key, drawing);
    }
    return { drawing, projected: source.projected };
  }

  /**
   * Where the model's origin lands on the sheet: so that the circle's
   * centre is where `.at(x, y)` says. A detail never placed sits to the
   * right of its parent, its centre level with the circle's.
   */
  protected override resolvedPosition(drawing: Drawing2D, scale: ViewScale): Vec2 {
    const parent = this.parentPlaced();
    const circle = this.resolved!;
    const factor = Sheets.factor({ drawing, scale });
    const centre = this.position ?? {
      x: (parent.bounds?.max.x ?? parent.at.x) + PROJECTED_VIEW_GAP_MM + circle.radius * factor,
      y: Sheets.toPaper(parent, circle.center).y,
    };
    return { x: centre.x - circle.center.x * factor, y: centre.y - circle.center.y * factor };
  }

  /** The centerlines and center marks of what the detail shows, kept inside its boundary: a mark whose middle is outside is left out. */
  protected override centerlinesOf(placed: PlacedView): ViewCenterlineSet {
    const all = super.centerlinesOf(placed);
    const boundary = this.boundary(placed);
    const inside = (point: Vec2) => Math.hypot(point.x - boundary.center.x, point.y - boundary.center.y) <= boundary.radius;
    const marks = all.marks.filter((mark) => inside(mark.at));
    const entities: SheetEntity[] = [];
    for (const entity of all.entities) {
      if (entity.kind !== 'curve') {
        entities.push(entity);
        continue;
      }
      for (const curve of DrawingClip.curve(entity.curve, boundary, DRAWING_TOLERANCE_MM)) {
        entities.push({ ...entity, curve });
      }
    }
    const lines = all.lines.flatMap(([a, b]): [Vec2, Vec2][] =>
      DrawingClip.curve({ kind: 'line', a, b }, boundary, DRAWING_TOLERANCE_MM).flatMap((curve) => (curve.kind === 'line' ? [[curve.a, curve.b] as [Vec2, Vec2]] : [])));
    return { entities, marks, lines };
  }

  /** The detail's boundary on the paper: the circle, where the detail shows it. */
  private boundary(placed: PlacedView): ClipCircle {
    const circle = this.resolved!;
    return { center: Sheets.toPaper(placed, circle.center), radius: circle.radius * Sheets.factor(placed) };
  }

  protected override furnish(placed: PlacedView): SheetEntity[] {
    const parent = this.parentPlaced();
    const sheetStyle = this.sheet.getStyle();
    const style = SheetStyles.section(sheetStyle);
    const circle = this.resolved!;
    const letter = this.letters.letterOf(this);
    const source = this.id;
    const boundary = this.boundary(placed);
    const entities: SheetEntity[] = [];

    const pattern = this.getHatchPattern();
    if (pattern) {
      for (const region of placed.drawing.regions ?? []) {
        entities.push({
          kind: 'hatch',
          layer: HATCH_LAYER,
          outer: region.outer.map((curve) => Sheets.curve(placed, curve)),
          holes: region.holes.map((hole) => hole.map((curve) => Sheets.curve(placed, curve))),
          pattern: { ...pattern },
          origin: { ...placed.at },
          clip: boundary,
          source,
        });
      }
    }

    // On the parent: the circle, and the letter beside it, up and to the right.
    const shown: ClipCircle = { center: Sheets.toPaper(parent, circle.center), radius: circle.radius * Sheets.factor(parent) };
    const beside = shown.radius + style.labelGap / 2 + style.letterHeight / 2;
    const mark: SheetText = {
      kind: 'text',
      layer: SECTION_LAYER,
      text: letter,
      at: { x: shown.center.x + beside * Math.SQRT1_2, y: shown.center.y + beside * Math.SQRT1_2 },
      height: style.letterHeight,
      align: 'center',
      valign: 'middle',
      source,
    };
    // Round the detail: its boundary, and the label under it, which states the scale.
    const label: SheetText = {
      kind: 'text',
      layer: SECTION_LAYER,
      text: ViewLabels.detail(letter, this.sheet.getStandard(), placed.scale),
      at: { x: boundary.center.x, y: boundary.center.y - boundary.radius - style.labelGap },
      height: style.letterHeight,
      align: 'center',
      valign: 'top',
      source,
    };
    entities.push(
      { kind: 'curve', layer: SECTION_LAYER, width: 'narrow', curve: { kind: 'circle', center: shown.center, radius: shown.radius }, source },
      mark,
      { kind: 'curve', layer: SECTION_LAYER, width: 'narrow', curve: { kind: 'circle', center: boundary.center, radius: boundary.radius }, source },
      label,
    );
    for (const [text, owner] of [[mark, this.parentView], [label, this]] as const) {
      const box = SheetTexts.box(text, sheetStyle);
      const xs = box.map((point) => point.x);
      const ys = box.map((point) => point.y);
      this.sheet.occupy({ min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } }, 'annotation', owner);
    }
    return entities;
  }

  /** What a panel shows of the detail beside the view's own values, and what it needs to write the statement again. */
  getDetailProperties(): DetailViewProperties {
    const placed = this.getPlaced();
    const parent = this.parentView.getPlaced();
    const circle = placed && parent ? this.resolved : null;
    const pair = (point: Vec2): [number, number] => [point.x, point.y];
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
      ...(this.ownLabel !== null ? { label: this.ownLabel } : {}),
      ...this.serializeOwn(),
      ...this.serializePlaced(),
    };
  }
}
