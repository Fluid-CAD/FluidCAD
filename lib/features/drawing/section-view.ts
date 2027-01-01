import type { Solid } from "../../common/solid.js";
import { BuildError } from "../../common/build-error.js";
import type { Scene } from "../../rendering/scene.js";
import { HATCH_LAYER, SECTION_LAYER, SheetStyles, SheetTexts, Sheets } from "../../io/drawing/index.js";
import type { Drawing2D, HatchPattern, SheetEntity, SheetText, Vec2, ViewFrame, ViewScale } from "../../io/drawing/index.js";
import type { LengthUnit } from "../../units/units.js";
import { SectionProjection } from "./section-projection.js";
import type { SectionLine } from "./section-projection.js";
import { ViewCache } from "./view-cache.js";
import { ViewLabels } from "./view-labels.js";
import type { ViewLetters, ViewPoint, ViewPointInfo } from "./view-labels.js";
import { DrawingViewObject, PROJECTED_VIEW_GAP_MM } from "./view.js";
import type { PlacedView } from "./view.js";
import type { SheetObject } from "./sheet.js";

/** Below this two points of a cutting line are one, in the model's unit: they fix no direction. */
const SAME_POINT = 1e-9;

/**
 * A section view's row beside what every view's has (`ViewProperties`):
 * where it cuts, as its statement says it and as it came out, and how it
 * is named and hatched.
 */
export type SectionViewProperties = {
  /** The row id of the view the cutting line is drawn on. */
  parent: string;
  /** The letter the section is named with, and whether its statement states it (`false`: the next free one of the drawing). */
  label: string;
  ownLabel: boolean;
  /** Whether the statement looks the other way. */
  flip: boolean;
  /** What the statement says of a line through one point; null when it says nothing (a line through one point is then upright) or gives two points. */
  direction: 'vertical' | 'horizontal' | null;
  /** The points the statement gives, in turn: each two numbers in the parent's plane, model lengths from where the model's origin is seen, or a reference. */
  through: ViewPointInfo[];
  /**
   * The cutting line as it is drawn on the parent, from end to end: in the
   * parent's plane (model lengths) and on the paper (millimetres). Null for
   * a section that did not build.
   */
  line: { model: [number, number][]; paper: [number, number][] } | null;
  /** The direction the section is seen in — the way the arrows point — as a unit vector of the paper; null for a section that did not build. */
  sight: [number, number] | null;
  /** The hatch of the cut faces, as drawn; null for a section that leaves them blank. `ownHatch`: whether the statement states it. */
  hatch: HatchPattern | null;
  ownHatch: boolean;
};

/**
 * A section of a view: `sectionView(front).through([0, 0]).vertical()`.
 * The model its parent draws, cut along a line of the parent by the plane
 * through that line along the parent's line of sight, and seen square to
 * the cut. A row of the timeline under its sheet, a view like any other:
 * dimensions, centerlines and notes are written about it the same way.
 *
 * What the build leaves on the sheet beside the view's curves
 * (`getFurniture`): the hatch of the faces the cut made, the cutting line
 * on the parent with an arrow and the section's letter at each end, and
 * the label under the view.
 *
 * The cut itself goes through the view cache under the bodies, the frame
 * and the line, so moving either view, renaming the section or changing
 * its hatch cuts nothing; a line through another point of the model is
 * another cut of this view alone.
 */
export class SectionViewObject extends DrawingViewObject {
  private cut: ViewPoint[] = [];
  private direction: 'vertical' | 'horizontal' | null = null;
  private flipped = false;
  private ownLabel: string | null = null;
  private ownHatch: HatchPattern | false | null = null;
  /** What the last build made of the statement's points: the parent's frame, the line in its plane, and the ends the line is drawn between. */
  private resolved: { parent: ViewFrame; line: SectionLine; ends: [Vec2, Vec2] | null } | null = null;
  /** The cutting line's ends on the paper, as the last build drew it. */
  private drawnLine: [Vec2, Vec2] | null = null;

  constructor(sheet: SheetObject, private readonly parentView: DrawingViewObject, private readonly scene: Scene, private readonly letters: ViewLetters) {
    super(sheet, { kind: 'section', parent: parentView });
  }

  /**
   * Where the section cuts. One point, with `.vertical()` (the default) or
   * `.horizontal()`, is a line through it; two points are the line itself.
   * A point is `[x, y]` in the parent's plane — model lengths from where
   * the model's origin is seen, X to the right and Y up on the paper, so
   * moving the parent or changing its scale does not move the cut — or a
   * reference of the parent view, which stands for one point of what it
   * names (a circle's centre, the middle of an edge, a `.center()`), so the
   * cut follows the model.
   *
   *     sectionView(front).through([0, 0]).vertical();
   *     sectionView(front).through([-40, 10], [40, 10]);
   *     sectionView(front).through(front.feature('Bore').internalFaces()).horizontal();
   *
   * The cut is a full one whatever the length of the line: it runs through
   * the whole model. Two points are also the ends the line is drawn
   * between; a line through one point is drawn across the parent's outline.
   */
  through(...points: unknown[]): this {
    const read = points.map((point) => ViewLabels.read(point));
    if (read.length < 1 || read.length > 2 || read.some((point) => point === null)) {
      return this.reject("sectionView(): .through() takes one point or two, each [x, y] in the parent's plane or a reference — .through([0, 0]).vertical(), .through([-40, 10], [40, 10]).");
    }
    this.cut = read as ViewPoint[];
    return this;
  }

  /** A line through one point runs up the paper: the section is seen from the right, looking left. The default. */
  vertical(): this {
    this.direction = 'vertical';
    return this;
  }

  /** A line through one point runs across the paper: the section is seen from above, looking down. */
  horizontal(): this {
    this.direction = 'horizontal';
    return this;
  }

  /**
   * Looks the other way: the arrows turn round, the other half of the
   * model is kept, and an aligned section moves to the other side of its
   * parent.
   */
  flip(on: boolean = true): this {
    if (typeof on !== 'boolean') {
      return this.reject("sectionView(): .flip() takes true or false.");
    }
    this.flipped = on;
    return this;
  }

  /** The letter the section is named with, at the cutting line and under the view. Without it: the next one no section or detail of the drawing has — `A`, `B`, … without `I`, `O` and `Q`. */
  label(text: string): this {
    if (typeof text !== 'string' || text.trim().length === 0 || /[\r\n]/.test(text)) {
      return this.reject("sectionView(): .label() takes the section's letter, e.g. .label('A').");
    }
    this.ownLabel = text.trim();
    return this;
  }

  /**
   * How the cut faces are hatched: `{ angle, spacing }` — degrees
   * counter-clockwise from the paper's X axis and millimetres of paper
   * between lines, either left out for the sheet's own — or `false` for
   * none.
   */
  hatch(pattern: { angle?: number; spacing?: number } | boolean = true): this {
    if (pattern === false) {
      this.ownHatch = false;
      return this;
    }
    if (pattern === true) {
      this.ownHatch = null;
      return this;
    }
    const style = SheetStyles.section(this.sheet.getStyle());
    const angle = pattern?.angle ?? style.hatchAngle;
    const spacing = pattern?.spacing ?? style.hatchSpacing;
    if (pattern === null || typeof pattern !== 'object' || !Number.isFinite(angle) || !Number.isFinite(spacing) || spacing <= 0) {
      return this.reject("sectionView(): .hatch() takes { angle, spacing } — degrees and a positive number of millimetres — or false for no hatch.");
    }
    this.ownHatch = { angle, spacing };
    return this;
  }

  override getHatchPattern(): HatchPattern | null {
    if (this.ownHatch === false) {
      return null;
    }
    const style = SheetStyles.section(this.sheet.getStyle());
    return this.ownHatch ?? { angle: style.hatchAngle, spacing: style.hatchSpacing };
  }

  /** The section's own label, or null when the drawing hands it its letter. */
  getOwnLabel(): string | null {
    return this.ownLabel;
  }

  /** A section draws no edges behind the cut unless its own statement asks for them, whatever its parent does. */
  protected override resolvedHiddenLines(): boolean {
    return this.ownHiddenLines ?? false;
  }

  /**
   * The frame of the section: the parent's, folded about the cutting line
   * (`SectionProjection.frame`). This is where the statement's points are
   * read — a reference against the parent as it is placed.
   *
   * The section is seen to the left of the line as it runs from its first
   * point to its second. A line through one point runs up the paper when
   * `.vertical()`, so it is seen from the right, and from right to left
   * when `.horizontal()`, so it is seen from above — the sides a sheet's
   * right and top views are seen from. `.flip()` turns it round.
   */
  protected override resolvedFrame(): ViewFrame {
    this.resolved = null;
    this.drawnLine = null;
    const parent = this.parentPlaced();
    if (this.cut.length === 0) {
      throw new BuildError(
        "sectionView(): nothing says where it cuts.",
        "Write .through([x, y]).vertical(), or .through([x1, y1], [x2, y2]).",
      );
    }
    const points = this.cut.map((point) => ViewLabels.resolve(this.scene, point, this.parentView, parent, 'sectionView()'));
    let sight: Vec2;
    let line: Vec2[];
    if (points.length === 1) {
      sight = this.direction === 'horizontal' ? { x: 0, y: -1 } : { x: -1, y: 0 };
      // Along the line, with the sight to its left.
      line = [points[0], { x: points[0].x + sight.y, y: points[0].y - sight.x }];
    } else {
      if (this.direction !== null) {
        throw new BuildError(
          `sectionView(): two points already say which way the line runs — .${this.direction}() is for a line through one point.`,
          `Leave .${this.direction}() out, or give .through() one point.`,
        );
      }
      const [dx, dy] = [points[1].x - points[0].x, points[1].y - points[0].y];
      const length = Math.hypot(dx, dy);
      if (!(length > SAME_POINT)) {
        throw new BuildError("sectionView(): the two points of the cutting line are the same point.", "Give two different points, or one point and .vertical() or .horizontal().");
      }
      sight = { x: -dy / length + 0, y: dx / length + 0 };
      line = [points[0], points[1]];
    }
    if (this.flipped) {
      sight = { x: -sight.x + 0, y: -sight.y + 0 };
    }
    this.resolved = { parent: parent.frame, line: { points: line, sight }, ends: points.length === 2 ? [points[0], points[1]] : null };
    return SectionProjection.frame(parent.frame, sight);
  }

  protected override projection(frame: ViewFrame, solids: readonly Solid[], unit: LengthUnit, hiddenLines: boolean): { drawing: Drawing2D; projected: boolean } {
    const { parent, line } = this.resolved!;
    const request = {
      bodies: solids.map((solid) => solid.id),
      unit,
      frame,
      hiddenLines,
      tangentEdges: true,
      sources: true,
      lineClasses: true,
      cut: SectionProjection.key(parent, line),
    };
    return ViewCache.shared.take(request, () => SectionProjection.project(solids, parent, line, { unit, hiddenLines }));
  }

  /**
   * Where the model's origin lands on the sheet. The section is lined up
   * with its parent across the cutting line, and on the side of it the
   * sheet's projection gives a view seen that way: on a first angle sheet
   * (`'iso'`) where the arrows point, on a third angle sheet (`'asme'`)
   * behind them — as a projected view seen from the same side would be.
   * Along that line it is where `.at()` put it (the coordinate across is
   * ignored), else far enough for a gap of {@link PROJECTED_VIEW_GAP_MM}
   * between the two boxes. `.aligned(false)` frees it: `.at()` then places
   * it anywhere.
   */
  protected override resolvedPosition(drawing: Drawing2D, scale: ViewScale): Vec2 {
    const parent = this.parentPlaced();
    const { sight } = this.resolved!.line;
    const towards: Vec2 = this.sheet.getProjection() === 'first' ? sight : { x: -sight.x + 0, y: -sight.y + 0 };
    const out = (reach: number): Vec2 => ({ x: parent.at.x + towards.x * reach, y: parent.at.y + towards.y * reach });
    if (this.position) {
      if (this.alignment === false) {
        return { ...this.position };
      }
      return out((this.position.x - parent.at.x) * towards.x + (this.position.y - parent.at.y) * towards.y);
    }
    const corners = (box: { min: Vec2; max: Vec2 }): Vec2[] => [box.min, { x: box.max.x, y: box.min.y }, box.max, { x: box.min.x, y: box.max.y }];
    // How far the parent's box reaches from its origin towards the section, and the section's own from its origin back at the parent.
    const edge = parent.bounds ?? { min: parent.at, max: parent.at };
    const far = Math.max(...corners(edge).map((corner) => (corner.x - parent.at.x) * towards.x + (corner.y - parent.at.y) * towards.y));
    const own = Sheets.bounds({ drawing, scale, at: { x: 0, y: 0 } }) ?? { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } };
    const near = Math.min(...corners(own).map((corner) => corner.x * towards.x + corner.y * towards.y));
    return out(far + PROJECTED_VIEW_GAP_MM - near);
  }

  protected override furnish(placed: PlacedView): SheetEntity[] {
    const parent = this.parentPlaced();
    const sheetStyle = this.sheet.getStyle();
    const style = SheetStyles.section(sheetStyle);
    const { line, ends } = this.resolved!;
    const { sight } = line;
    const letter = this.letters.letterOf(this);
    const source = this.id;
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
          source,
        });
      }
    }

    // The cutting line on the parent: between the statement's two points, or across the parent's outline and a little past it.
    const along: Vec2 = { x: sight.y, y: -sight.x };
    const through = Sheets.toPaper(parent, line.points[0]);
    let from: Vec2;
    let to: Vec2;
    if (ends) {
      [from, to] = [Sheets.toPaper(parent, ends[0]), Sheets.toPaper(parent, ends[1])];
    } else {
      const box = parent.bounds ?? { min: parent.at, max: parent.at };
      const reach = [box.min, { x: box.max.x, y: box.min.y }, box.max, { x: box.min.x, y: box.max.y }]
        .map((corner) => (corner.x - through.x) * along.x + (corner.y - through.y) * along.y);
      const at = (distance: number): Vec2 => ({ x: through.x + along.x * distance, y: through.y + along.y * distance });
      [from, to] = [at(Math.min(...reach) - style.overshoot), at(Math.max(...reach) + style.overshoot)];
    }
    this.drawnLine = [from, to];
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const run: Vec2 = length > 0 ? { x: (to.x - from.x) / length, y: (to.y - from.y) / length } : along;
    const move = (point: Vec2, direction: Vec2, by: number): Vec2 => ({ x: point.x + direction.x * by, y: point.y + direction.y * by });
    entities.push({ kind: 'curve', layer: SECTION_LAYER, width: style.cuttingWidth, lineType: style.cuttingLine, curve: { kind: 'line', a: from, b: to }, source });
    const stroke = Math.min(style.endLength, length / 2);
    if (stroke > 0) {
      // A wide unbroken stroke over each end of the line.
      entities.push(
        { kind: 'curve', layer: SECTION_LAYER, width: 'wide', curve: { kind: 'line', a: from, b: move(from, run, stroke) }, source },
        { kind: 'curve', layer: SECTION_LAYER, width: 'wide', curve: { kind: 'line', a: to, b: move(to, run, -stroke) }, source },
      );
    }
    for (const [end, outward] of [[from, -1], [to, 1]] as const) {
      // The arrow shows the way the section is seen: its head at the line's end, or leaving from it.
      const tail = style.arrows === 'toward' ? move(end, sight, -style.arrowShaft) : end;
      const tip = style.arrows === 'toward' ? end : move(end, sight, style.arrowShaft);
      const base = move(tip, sight, -style.arrowLength);
      entities.push(
        { kind: 'curve', layer: SECTION_LAYER, width: 'wide', curve: { kind: 'line', a: tail, b: base }, source },
        { kind: 'fill', layer: SECTION_LAYER, outline: [tip, move(base, run, style.arrowWidth / 2), move(base, run, -style.arrowWidth / 2)], source },
      );
      // The letter stands clear of the arrow: behind its tail, or beside the corner it leaves from, on the line run on.
      const at = style.arrows === 'toward' ? move(tail, sight, -0.9 * style.letterHeight) : move(end, run, outward * 1.1 * style.letterHeight);
      const text: SheetText = { kind: 'text', layer: SECTION_LAYER, text: letter, at, height: style.letterHeight, align: 'center', valign: 'middle', source };
      entities.push(text);
      this.sheet.occupy(SectionViewObject.room(SheetTexts.box(text, sheetStyle)), 'annotation', this.parentView);
    }

    // The label under the view; its scale when that is not the one the sheet states (its first view's).
    if (placed.bounds) {
      const stated = this.sheetScale() ?? placed.scale;
      const differs = stated.paper * placed.scale.model !== stated.model * placed.scale.paper;
      const label: SheetText = {
        kind: 'text',
        layer: SECTION_LAYER,
        text: ViewLabels.section(letter, this.sheet.getStandard(), differs ? placed.scale : null),
        at: { x: (placed.bounds.min.x + placed.bounds.max.x) / 2, y: placed.bounds.min.y - style.labelGap },
        height: style.letterHeight,
        align: 'center',
        valign: 'top',
        source,
      };
      entities.push(label);
      this.sheet.occupy(SectionViewObject.room(SheetTexts.box(label, sheetStyle)), 'annotation', this);
    }
    return entities;
  }

  /** The scale the sheet's title block states: that of the first of its views that built. */
  private sheetScale(): ViewScale | null {
    for (const statement of this.sheet.getChildren()) {
      if (statement instanceof DrawingViewObject) {
        const placed = statement === this ? null : statement.getPlaced();
        if (placed) {
          return placed.scale;
        }
      }
    }
    return null;
  }

  private static room(points: Vec2[]): { min: Vec2; max: Vec2 } {
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    return { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } };
  }

  /** What a panel shows of the section beside the view's own values, and what it needs to write the statement again. */
  getSectionProperties(): SectionViewProperties {
    const parent = this.parentView.getPlaced();
    const built = this.getPlaced() !== null && this.resolved !== null && this.drawnLine !== null && parent !== null;
    const pair = (point: Vec2): [number, number] => [point.x, point.y];
    return {
      parent: this.parentView.id,
      label: this.letters.letterOf(this),
      ownLabel: this.ownLabel !== null,
      flip: this.flipped,
      direction: this.direction,
      through: this.cut.map((point) => ViewLabels.info(point)),
      line: built ? { model: this.drawnLine!.map((point) => pair(Sheets.toDrawing(parent!, point))), paper: this.drawnLine!.map(pair) } : null,
      sight: built ? pair(this.resolved!.line.sight) : null,
      hatch: this.getHatchPattern(),
      ownHatch: this.ownHatch !== null,
    };
  }

  override getType(): string {
    return 'section-view';
  }

  override serialize(): Record<string, unknown> {
    return {
      parent: this.parentView.id,
      through: this.cut.map((point) => ViewLabels.info(point)),
      ...(this.direction !== null ? { direction: this.direction } : {}),
      ...(this.flipped ? { flip: true } : {}),
      ...(this.ownLabel !== null ? { label: this.ownLabel } : {}),
      ...(this.ownHatch !== null ? { hatch: this.ownHatch } : {}),
      ...(this.alignment !== null ? { aligned: this.alignment } : {}),
      ...this.serializeOwn(),
      ...this.serializePlaced(),
    };
  }
}
