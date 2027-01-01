import type { Solid } from "../../common/solid.js";
import { BuildError } from "../../common/build-error.js";
import type { Scene } from "../../rendering/scene.js";
import { SECTION_LAYER, SheetStyles, SheetTexts, Sheets } from "../../io/drawing/index.js";
import type { Drawing2D, HatchPattern, SheetEntity, SheetText, Vec2, ViewFrame, ViewScale } from "../../io/drawing/index.js";
import { SectionView } from "../section-view.js";
import type { LengthUnit } from "../../units/units.js";
import { SectionProjection } from "./section-projection.js";
import type { SectionLine } from "./section-projection.js";
import { ViewCache } from "./view-cache.js";
import { ViewLabels } from "./view-labels.js";
import type { ViewLetters, ViewPoint, ViewPointInfo } from "./view-labels.js";
import { DrawingViewObject } from "./view.js";
import type { PlacedView, ViewPiece } from "./view.js";
import { ViewCenterlines } from "./view-centerlines.js";
import type { ViewCenterlineSet } from "./view-centerlines.js";
import { ViewFrames } from "./view-frames.js";
import { SectionLines } from "../../drafting/section-line.js";
import type { SheetObject } from "./sheet.js";
import { Placements } from "../../drafting/placement.js";
import type { Obstacle } from "../../drafting/placement.js";

/** Below this two points of a cutting line are one, in the model's unit: they fix no direction. */
const SAME_POINT = 1e-9;
/** How many places an end of a cutting line the sheet may choose is tried at, each a step further out than the one before. */
const CUTTING_LINE_STEPS = 6;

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
  /**
   * What kind of cut the statement asks for: `'full'` — one straight line;
   * `'offset'` — a stepped line, its corners given (`.through()` with four
   * points or more) or worked out from the points it passes through
   * (`.stepped()`); `'half'`; `'unfolded'` — a line with a bend, each
   * stretch seen square to itself.
   */
  kind: 'full' | 'offset' | 'half' | 'unfolded';
  /** Whether the statement says `.stepped()`: its points are places the cut passes through, not the line's corners. */
  stepped: boolean;
  /** The half a half section cuts — from the line's middle to its `'end'` or back to its `'start'`; null for any other section. */
  half: 'end' | 'start' | null;
  /** The name of the part's `section()` the cut is taken from; null for a cut the statement's own points give. */
  named: string | null;
  /**
   * Every point of the cutting line as it is drawn, corners included, in
   * the parent's plane and on the paper — `line` holds the first and the
   * last of them. Null for a section that did not build.
   */
  path: { model: [number, number][]; paper: [number, number][] } | null;
  /**
   * Where each point of `through` is, in turn — a reference as the model
   * has it now — in the parent's plane and on the paper: what a page takes
   * a point of the line by. Null for a section that did not build, and for
   * one cut where a `section()` of the part cuts.
   */
  points: { model: [number, number][]; paper: [number, number][] } | null;
  /** The names of the part's `section()` statements whose plane is square to the parent view: the ones `.section(name)` can cut along. Empty while the parent has not built. */
  sections: string[];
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
  private steppedThrough = false;
  private halfOf: 'end' | 'start' | null = null;
  private unfold = false;
  private named: string | null = null;
  /**
   * What the last build made of the statement's points: the parent's
   * frame, the line in its plane, and the points the line is drawn through
   * — null for a line through one point, which is drawn across the parent's
   * outline.
   */
  private resolved: { parent: ViewFrame; line: SectionLine; drawn: Vec2[] | null; points: Vec2[] | null } | null = null;
  /** Where the statement's points are in the parent's plane, as the build under way read them. */
  private statedPoints: Vec2[] | null = null;
  /** The cutting line's points on the paper, as the last build drew it. */
  private drawnLine: Vec2[] | null = null;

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
   *
   * More points are a line with corners. Four or more, by themselves, are
   * a **stepped** line — an offset section: the stretches cut and step in
   * turn, the cutting ones parallel and the steps square to them, and the
   * section is seen square to the cutting stretches with the steps left
   * out of it.
   *
   *     sectionView(top).through([-10, 18], [40, 18], [40, -18], [110, -18]);
   *
   * With `.stepped()` the points are instead places the cut passes
   * through — each usually a reference — and the corners are worked out;
   * with `.unfolded()` every stretch cuts, at whatever angle they meet.
   */
  through(...points: unknown[]): this {
    const read = points.map((point) => ViewLabels.read(point));
    if (read.length < 1 || read.some((point) => point === null)) {
      return this.reject("sectionView(): .through() takes one point or two, or the corners of a line with more, each [x, y] in the parent's plane or a reference — .through([0, 0]).vertical(), .through([-40, 10], [40, 10]).");
    }
    this.cut = read as ViewPoint[];
    return this;
  }

  /**
   * An offset section through the points of `.through()`: the cutting line
   * runs up the paper (`.vertical()`, the default) or across it
   * (`.horizontal()`), passes through each point in turn and steps sideways
   * halfway between one and the next. The points are usually references —
   * the cut then follows the holes it is meant to show.
   *
   *     sectionView(top).through(top.feature('Bore').internalFaces(), top.feature('Holes').internalFaces(0)).stepped().horizontal();
   */
  stepped(on: boolean = true): this {
    if (typeof on !== 'boolean') {
      return this.reject("sectionView(): .stepped() takes true or false.");
    }
    this.steppedThrough = on;
    return this;
  }

  /**
   * A half section: the cut runs only from the line's middle — the point of
   * a line through one point, half-way between two — to its end, so a
   * quarter of the model is taken away and the other half of the view shows
   * the outside, with a centerline where the two meet. The line's end is
   * where it runs to: up the paper when `.vertical()`, to the left when
   * `.horizontal()`, the second of two points. `.half('start')` cuts the
   * other half. `.flip()` looks at the same cut from the other side: it
   * does not change which half is cut.
   *
   *     sectionView(top).through([0, 0]).horizontal().half();
   */
  half(which: 'end' | 'start' | boolean = true): this {
    if (which !== 'end' && which !== 'start' && typeof which !== 'boolean') {
      return this.reject("sectionView(): .half() takes 'end' or 'start' — the half of the line that cuts — or false for a full section.");
    }
    this.halfOf = which === false ? null : which === true ? 'end' : which;
    return this;
  }

  /**
   * An aligned section: every stretch of a line with a bend cuts, each is
   * seen square to itself, and the pictures are laid side by side along the
   * first stretch — as if the cut were unfolded flat about each corner. The
   * view is as wide as the stretches are long together. Named `.unfolded()`
   * because `.aligned()` already says whether a view is lined up with its
   * parent.
   *
   *     sectionView(front).through([0, 40], [0, 0], [28, -28]).unfolded();
   */
  unfolded(on: boolean = true): this {
    if (typeof on !== 'boolean') {
      return this.reject("sectionView(): .unfolded() takes true or false.");
    }
    this.unfold = on;
    return this;
  }

  /**
   * Cuts where a `section()` statement of the part cuts: the plane saved
   * under `name`, moved by its offset, seen from the side the statement
   * keeps. The plane has to be square to the parent view — seen edge-on in
   * it, as a line — and the cut follows it when the part moves it.
   *
   *     sectionView(front).section('A-A');
   */
  section(name: string): this {
    if (typeof name !== 'string' || name.length === 0) {
      return this.reject("sectionView(): .section() takes the name of one of the part's section() statements.");
    }
    this.named = name;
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
   * parent. A half section keeps its cut and is seen from the other side.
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
    this.statedPoints = null;
    const line = this.named !== null ? this.namedLine(parent) : this.statedLine(parent);
    this.resolved = { parent: parent.frame, ...line, points: this.statedPoints };
    return line.line.kind === 'unfolded'
      ? SectionProjection.stretches(parent.frame, line.line)[0].piece.frame
      : SectionProjection.frame(parent.frame, line.line.sight);
  }

  /** The cutting line the statement's own points give, in the parent's plane. */
  private statedLine(parent: PlacedView): { line: SectionLine; drawn: Vec2[] | null } {
    if (this.cut.length === 0) {
      throw new BuildError(
        "sectionView(): nothing says where it cuts.",
        "Write .through([x, y]).vertical(), or .through([x1, y1], [x2, y2]).",
      );
    }
    const points = this.cut.map((point) => ViewLabels.resolve(this.scene, point, this.parentView, parent, 'sectionView()'));
    this.statedPoints = points;
    const turned = (sight: Vec2): Vec2 => (this.flipped ? { x: -sight.x + 0, y: -sight.y + 0 } : sight);
    const apart = (a: Vec2, b: Vec2) => Math.hypot(b.x - a.x, b.y - a.y);
    if ([this.steppedThrough, this.unfold, this.halfOf !== null].filter(Boolean).length > 1) {
      throw new BuildError("sectionView(): .stepped(), .unfolded() and .half() are three kinds of section — a view is one of them.", "Keep one.");
    }

    if (this.steppedThrough) {
      return this.steppedLine(parent, points, turned);
    }
    if (points.length === 1) {
      if (this.unfold) {
        throw new BuildError("sectionView(): .unfolded() takes a line with a bend — three points or more.", "Give .through() the line's ends and its corner, e.g. .through([0, 40], [0, 0], [28, -28]).");
      }
      const sight: Vec2 = this.direction === 'horizontal' ? { x: 0, y: -1 } : { x: -1, y: 0 };
      // Along the line, with the sight to its left.
      const run: Vec2 = { x: sight.y, y: -sight.x };
      if (this.halfOf !== null) {
        const way = this.halfOf === 'end' ? 1 : -1;
        return { line: { points: [points[0], { x: points[0].x + run.x * way, y: points[0].y + run.y * way }], sight: turned(sight), kind: 'half' }, drawn: null };
      }
      return { line: { points: [points[0], { x: points[0].x + run.x, y: points[0].y + run.y }], sight: turned(sight) }, drawn: null };
    }
    if (this.direction !== null) {
      throw new BuildError(
        `sectionView(): ${points.length === 2 ? 'two' : 'the'} points already say which way the line runs — .${this.direction}() is for a line through one point.`,
        `Leave .${this.direction}() out, or give .through() one point${points.length > 2 ? ', or add .stepped() for a line that passes through the points' : ''}.`,
      );
    }
    points.slice(1).forEach((point, index) => {
      if (!(apart(points[index], point) > SAME_POINT)) {
        throw new BuildError(
          points.length === 2 ? "sectionView(): the two points of the cutting line are the same point." : `sectionView(): points ${index + 1} and ${index + 2} of the cutting line are the same point.`,
          "Give two different points, or one point and .vertical() or .horizontal().",
        );
      }
    });
    const runs = points.slice(1).map((point, index): Vec2 => {
      const length = apart(points[index], point);
      return { x: (point.x - points[index].x) / length, y: (point.y - points[index].y) / length };
    });
    const sight = turned({ x: -runs[0].y + 0, y: runs[0].x + 0 });
    if (points.length === 2) {
      if (this.unfold) {
        throw new BuildError("sectionView(): .unfolded() takes a line with a bend — three points or more.", "Give .through() the line's ends and its corner, e.g. .through([0, 40], [0, 0], [28, -28]).");
      }
      if (this.halfOf !== null) {
        const middle: Vec2 = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
        const end = this.halfOf === 'end' ? points[1] : points[0];
        return { line: { points: [middle, end], sight, kind: 'half' }, drawn: [middle, end] };
      }
      return { line: { points: [points[0], points[1]], sight }, drawn: [points[0], points[1]] };
    }
    if (this.halfOf !== null) {
      throw new BuildError("sectionView(): a half section is cut along a straight line — one point or two.", "Give .through() one point or two, or leave .half() out.");
    }
    const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y;
    if (this.unfold) {
      runs.slice(1).forEach((run, index) => {
        if (dot(runs[index], run) < -1 + 1e-9) {
          throw new BuildError(`sectionView(): the cutting line turns back on itself at point ${index + 2}.`, "Give the corners of a line that runs on.");
        }
      });
      return { line: { points, sight, kind: 'unfolded' }, drawn: points };
    }
    // A stepped line: cut, step, cut, … — every cutting stretch runs the way the first does, every step square to it.
    const square = runs.every((run, index) => (index % 2 === 0 ? dot(run, runs[0]) > 1 - 1e-9 : Math.abs(dot(run, runs[0])) < 1e-9));
    if (!square || points.length % 2 !== 0) {
      throw new BuildError(
        `sectionView(): the ${points.length} points are no stepped line — its stretches cut and step in turn, the cutting ones parallel and the steps square to them, ending on one that cuts.`,
        "Give the corners of such a line (four points, six, …), add .stepped() for a line that passes through the points, or .unfolded() for a cut along every stretch.",
      );
    }
    return { line: { points, sight }, drawn: points };
  }

  /**
   * The stepped line through the statement's points (`.stepped()`): it
   * runs up or across the paper, passes through each point, steps halfway
   * between one and the next, and ends past the parent's outline.
   */
  private steppedLine(parent: PlacedView, points: Vec2[], turned: (sight: Vec2) => Vec2): { line: SectionLine; drawn: Vec2[] } {
    const sight: Vec2 = this.direction === 'horizontal' ? { x: 0, y: -1 } : { x: -1, y: 0 };
    const run = SectionLines.run(this.direction);
    // Past the parent's outline at both ends, as a line through one point is drawn.
    const box = parent.bounds ?? { min: parent.at, max: parent.at };
    const reach = [box.min, { x: box.max.x, y: box.min.y }, box.max, { x: box.min.x, y: box.max.y }].map((corner) => {
      const model = Sheets.toDrawing(parent, corner);
      return model.x * run.x + model.y * run.y;
    });
    const past = SheetStyles.section(this.sheet.getStyle()).overshoot / Sheets.factor(parent);
    // Where the steps fall is the rule the sheet's tools draw the line to be by: one rule, in `lib/drafting`.
    const line = SectionLines.stepped(points, this.direction, { low: Math.min(...reach) - past, high: Math.max(...reach) + past });
    if (!line) {
      throw new BuildError(
        `sectionView(): .stepped() passes through the points in turn along a line that runs ${this.direction === 'horizontal' ? 'across' : 'up'} the paper — these do not follow one another that way.`,
        `Give them in the order the line meets them, or turn the line with .${this.direction === 'horizontal' ? 'vertical' : 'horizontal'}().`,
      );
    }
    return { line: { points: line, sight: turned(sight) }, drawn: line };
  }

  /** The cutting line a `section()` of the part gives: where its plane is seen edge-on in the parent. */
  private namedLine(parent: PlacedView): { line: SectionLine; drawn: null } {
    const name = this.named!;
    if (this.cut.length > 0 || this.steppedThrough || this.unfold || this.halfOf !== null || this.direction !== null) {
      throw new BuildError(`sectionView(): .section('${name}') says where the cut is — .through(), .vertical(), .horizontal(), .stepped(), .unfolded() and .half() are for a cut the statement draws itself.`, "Leave them out, or leave .section() out.");
    }
    const part = this.getRootView().getPart();
    const saved = (part?.getChildren() ?? []).filter((child): child is SectionView => child instanceof SectionView);
    const found = saved.filter((section) => section.sectionName === name);
    if (found.length === 0) {
      const known = saved.map((section) => `'${section.sectionName}'`).join(', ');
      throw new BuildError(
        `sectionView(): the part${part ? ` '${part.partName}'` : ''} has no section('${name}').`,
        known ? `It has ${known}.` : "Add section('Name', plane) to the part file, or cut with .through(...).",
      );
    }
    const plane = found[0].getPlane();
    if (!plane) {
      throw new BuildError(`sectionView(): section('${name}') of the part did not build.`, "Fix the part first.");
    }
    const frame = parent.frame;
    const normal = plane.normal.normalize();
    const n = [normal.x, normal.y, normal.z];
    const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    if (Math.abs(dot(n, frame.normal)) > 1e-9) {
      const square = (['front', 'back', 'top', 'bottom', 'left', 'right'] as const).filter((view) => Math.abs(dot(n, ViewFrames.of(view).normal)) <= 1e-9);
      throw new BuildError(
        `sectionView(): section('${name}') is not square to this view — its plane has to be seen edge-on, as a line, in the view it cuts.`,
        square.length > 0 ? `It is square to the ${square.map((view) => `'${view}'`).join(', ')} view${square.length === 1 ? '' : 's'}: cut one of those.` : "It is square to none of the six standard views: cut a view that looks along the plane.",
      );
    }
    const offset = found[0].options.offset ?? 0;
    const origin = [plane.origin.x + normal.x * offset - frame.origin[0], plane.origin.y + normal.y * offset - frame.origin[1], plane.origin.z + normal.z * offset - frame.origin[2]];
    const point: Vec2 = { x: dot(origin, frame.x) + 0, y: dot(origin, frame.y) + 0 };
    // The plane's normal points at the half the part's section takes away: the viewer stands there, unless it keeps that half.
    const away = found[0].options.flip ? 1 : -1;
    let sight: Vec2 = { x: dot(n, frame.x) * away + 0, y: dot(n, frame.y) * away + 0 };
    const length = Math.hypot(sight.x, sight.y);
    sight = { x: sight.x / length + 0, y: sight.y / length + 0 };
    if (this.flipped) {
      sight = { x: -sight.x + 0, y: -sight.y + 0 };
    }
    return { line: { points: [point, { x: point.x + sight.y, y: point.y - sight.x }], sight }, drawn: null };
  }

  protected override resolvedPieces(): ViewPiece[] | undefined {
    const resolved = this.resolved;
    return resolved?.line.kind === 'unfolded' ? SectionProjection.stretches(resolved.parent, resolved.line).map((stretch) => stretch.piece) : undefined;
  }

  /** A half section has its own centerline where the cut ends: a cylinder's along the same line is left to it. */
  protected override centerlinesOf(placed: PlacedView): ViewCenterlineSet {
    const all = super.centerlinesOf(placed);
    const boundary = this.halfBoundary(placed);
    if (!boundary) {
      return all;
    }
    const [from, to] = boundary;
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const off = (point: Vec2) => Math.abs((point.x - from.x) * (to.y - from.y) - (point.y - from.y) * (to.x - from.x)) / length;
    const on = (a: Vec2, b: Vec2) => off(a) < 1e-6 && off(b) < 1e-6;
    return {
      marks: all.marks,
      lines: all.lines.filter(([a, b]) => !on(a, b)),
      entities: all.entities.filter((entity) => !(entity.kind === 'curve' && entity.lineType === 'chain' && entity.curve.kind === 'line' && on(entity.curve.a, entity.curve.b))),
    };
  }

  /** Where a half section's cut ends, on the paper: the line across the view between its cut half and its whole one. Null for any other section. */
  private halfBoundary(placed: PlacedView): [Vec2, Vec2] | null {
    const line = this.resolved?.line;
    if (line?.kind !== 'half' || !placed.bounds) {
      return null;
    }
    const { sight } = line;
    const along: Vec2 = { x: sight.y, y: -sight.x };
    const reach = line.points[0].x * along.x + line.points[0].y * along.y;
    const middle = Sheets.toPaper(placed, { x: along.x * reach, y: along.y * reach });
    const box = placed.bounds;
    const spans = [box.min, { x: box.max.x, y: box.min.y }, box.max, { x: box.min.x, y: box.max.y }].map((corner) => (corner.x - middle.x) * sight.x + (corner.y - middle.y) * sight.y);
    const at = (distance: number): Vec2 => ({ x: middle.x + sight.x * distance, y: middle.y + sight.y * distance });
    return [at(Math.min(...spans)), at(Math.max(...spans))];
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
    return this.positionAcross(this.resolved!.line.sight, drawing, scale);
  }

  protected override furnish(placed: PlacedView): SheetEntity[] {
    const sheetStyle = this.sheet.getStyle();
    const source = this.id;
    const entities: SheetEntity[] = [];

    const pattern = this.getHatchPattern();
    if (pattern) {
      entities.push(...this.hatches(placed, pattern));
    }
    const boundary = this.halfBoundary(placed);
    if (boundary) {
      // Where the cut ends the view carries on whole: a centerline, not an edge.
      const set: ViewCenterlineSet = { entities: [], marks: [], lines: [] };
      const [from, to] = boundary;
      ViewCenterlines.line(set, from, to, SheetStyles.dimension(sheetStyle), source);
      entities.push(...set.entities);
      set.lines.forEach(([a, b]) => this.sheet.addCenterline(a, b));
    }
    return entities;
  }

  /**
   * The cutting line on the parent, with an arrow and the section's letter
   * at each end.
   *
   * The line runs through the statement's points. Where the statement
   * gives no ends — a line through one point, or `.stepped()` — it runs
   * across the parent's outline and a little past it, and each end is then
   * the sheet's to choose: it is carried further out, a step at a time,
   * until its arrow and its letter stand clear of what is on the sheet (a
   * dimension the user placed beside the view). At an end the letter
   * stands behind the arrow, or failing that on the line run on; the first
   * of the two that is free is taken.
   */
  protected override furnishMarks(_placed: PlacedView): SheetEntity[] {
    const parent = this.parentPlaced();
    const sheetStyle = this.sheet.getStyle();
    const style = SheetStyles.section(sheetStyle);
    const { line, drawn } = this.resolved!;
    const { sight } = line;
    const letter = this.letters.letterOf(this);
    const source = this.id;
    const entities: SheetEntity[] = [];

    // The cutting line on the parent: through the statement's points, or across the parent's outline and a little past it.
    const along: Vec2 = { x: sight.y, y: -sight.x };
    const through = Sheets.toPaper(parent, line.points[0]);
    let path: Vec2[];
    if (drawn) {
      path = drawn.map((point) => Sheets.toPaper(parent, point));
    } else {
      const box = parent.bounds ?? { min: parent.at, max: parent.at };
      const reach = [box.min, { x: box.max.x, y: box.min.y }, box.max, { x: box.min.x, y: box.max.y }]
        .map((corner) => (corner.x - through.x) * along.x + (corner.y - through.y) * along.y);
      const at = (distance: number): Vec2 => ({ x: through.x + along.x * distance, y: through.y + along.y * distance });
      if (line.kind === 'half') {
        // From where the cut starts to past the outline on the side it cuts.
        const way = (line.points[1].x - line.points[0].x) * along.x + (line.points[1].y - line.points[0].y) * along.y > 0 ? 1 : -1;
        path = [through, at(way > 0 ? Math.max(...reach) + style.overshoot : Math.min(...reach) - style.overshoot)];
      } else {
        path = [at(Math.min(...reach) - style.overshoot), at(Math.max(...reach) + style.overshoot)];
      }
    }
    const move = (point: Vec2, direction: Vec2, by: number): Vec2 => ({ x: point.x + direction.x * by, y: point.y + direction.y * by });
    const runOf = (from: Vec2, to: Vec2): { run: Vec2; length: number } => {
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      return { run: length > 0 ? { x: (to.x - from.x) / length, y: (to.y - from.y) / length } : along, length };
    };
    // The way each end is seen: the section's own, or — unfolded — that of the stretch the end is on.
    const sights = line.kind === 'unfolded'
      ? SectionProjection.stretches(this.resolved!.parent, line).map((stretch) => stretch.sight)
      : [sight];

    /** What stands at an end of the line `end`, the line running on from it along `run` and the section seen along `seen`: the arrow, and the letter at the first or the second of its places. */
    const ending = (end: Vec2, run: Vec2, seen: Vec2, second: boolean) => {
      // The arrow shows the way the section is seen: its head at the line's end, or leaving from it.
      const tail = style.arrows === 'toward' ? move(end, seen, -style.arrowShaft) : end;
      const tip = style.arrows === 'toward' ? end : move(end, seen, style.arrowShaft);
      const base = move(tip, seen, -style.arrowLength);
      // The letter stands clear of the arrow: behind its tail, or beside the corner it leaves from, on the line run on.
      const behind = move(tail, seen, -0.9 * style.letterHeight);
      const beyond = move(end, run, 1.1 * style.letterHeight);
      const at = (style.arrows === 'toward') !== second ? behind : beyond;
      const text: SheetText = { kind: 'text', layer: SECTION_LAYER, text: letter, at, height: style.letterHeight, align: 'center', valign: 'middle', source };
      return { end, tail, tip, base, seen, text, room: SectionViewObject.room(SheetTexts.box(text, sheetStyle)) };
    };
    // The ends the statement leaves to the sheet may be carried out; the ones it states stay where they are.
    const free = drawn === null || this.steppedThrough;
    const obstacles = this.sheet.getOccupied();
    const paper = this.sheet.getFrameBox();
    const step = 1.2 * style.letterHeight;
    const settled: ReturnType<typeof ending>[] = [];
    // A half section has one arrow: at the end of the half that cuts.
    for (const last of line.kind === 'half' ? [true] : [false, true]) {
      const end = last ? path[path.length - 1] : path[0];
      const inner = last ? path[path.length - 2] : path[1];
      const { run } = runOf(inner, end);
      const seen = last ? sights[sights.length - 1] : sights[0];
      const candidates: ReturnType<typeof ending>[] = [];
      for (let out = 0; out < (free ? CUTTING_LINE_STEPS : 1); out++) {
        for (const second of [false, true]) {
          candidates.push(ending(move(end, run, out * step), run, seen, second));
        }
      }
      // Against what is on the sheet and the end placed before this one; the parent's own outline is no obstacle to a line drawn on it.
      const others = settled.flatMap((other): Obstacle[] => [{ ...other.room, kind: 'text', owner: this.parentView }]);
      const { candidate } = Placements.choose(candidates, (candidate) => Placements.conflicts(
        { texts: [candidate.room], lines: [[candidate.tail, candidate.tip]] },
        [...obstacles, ...others],
        { own: this.parentView, within: true, paper },
      ));
      settled.push(candidate);
      if (last) {
        path[path.length - 1] = candidate.end;
      } else {
        path[0] = candidate.end;
      }
    }
    this.drawnLine = path;
    const runs = path.slice(1).map((point, index) => runOf(path[index], point));
    entities.push({
      kind: 'curve', layer: SECTION_LAYER, width: style.cuttingWidth, lineType: style.cuttingLine,
      curve: path.length === 2 ? { kind: 'line', a: path[0], b: path[1] } : { kind: 'polyline', points: path, closed: false },
      source,
    });
    path.slice(1).forEach((point, index) => this.sheet.occupyLine(path[index], point, 'line', this.parentView));
    // A wide unbroken stroke over each end of the line, and over each of its corners, along both stretches that meet there.
    path.forEach((point, index) => {
      for (const [stretch, way] of [[runs[index - 1], -1], [runs[index], 1]] as const) {
        const corner = index > 0 && index < path.length - 1;
        const stroke = stretch ? Math.min(corner ? style.endLength / 2 : style.endLength, stretch.length / 2) : 0;
        if (stroke > 0) {
          entities.push({ kind: 'curve', layer: SECTION_LAYER, width: 'wide', curve: { kind: 'line', a: point, b: move(point, stretch!.run, way * stroke) }, source });
        }
      }
    });
    for (const { tail, tip, base, seen, text, room } of settled) {
      const across: Vec2 = { x: seen.y, y: -seen.x };
      entities.push(
        { kind: 'curve', layer: SECTION_LAYER, width: 'wide', curve: { kind: 'line', a: tail, b: base }, source },
        { kind: 'fill', layer: SECTION_LAYER, outline: [tip, move(base, across, style.arrowWidth / 2), move(base, across, -style.arrowWidth / 2)], source },
        text,
      );
      this.sheet.occupyLine(tail, tip, 'line', this.parentView);
      this.sheet.occupy(room, 'text', this.parentView);
    }
    return entities;
  }

  /** The label under the view; its scale when that is not the one the sheet states (its first view's). */
  protected override furnishLabel(placed: PlacedView): SheetEntity[] {
    if (!placed.bounds) {
      return [];
    }
    const style = SheetStyles.section(this.sheet.getStyle());
    const stated = this.sheetScale() ?? placed.scale;
    const differs = stated.paper * placed.scale.model !== stated.model * placed.scale.paper;
    const text = ViewLabels.section(this.letters.letterOf(this), this.sheet.getStandard(), differs ? placed.scale : null);
    return [this.labelUnder(placed.bounds, text, style.letterHeight, style.labelGap, SECTION_LAYER)];
  }

  /** The cutting line as the last build drew it on the parent, from end to end; null before it built. */
  getCuttingLine(): readonly Vec2[] | null {
    return this.drawnLine;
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
    const ends = built ? [this.drawnLine![0], this.drawnLine![this.drawnLine!.length - 1]] : [];
    return {
      parent: this.parentView.id,
      label: this.letters.letterOf(this),
      ownLabel: this.ownLabel !== null,
      flip: this.flipped,
      direction: this.direction,
      through: this.cut.map((point) => ViewLabels.info(point)),
      line: built ? { model: ends.map((point) => pair(Sheets.toDrawing(parent!, point))), paper: ends.map(pair) } : null,
      sight: built ? pair(this.resolved!.line.sight) : null,
      hatch: this.getHatchPattern(),
      ownHatch: this.ownHatch !== null,
      kind: this.halfOf !== null ? 'half' : this.unfold ? 'unfolded' : this.steppedThrough || (this.named === null && this.cut.length > 2) ? 'offset' : 'full',
      stepped: this.steppedThrough,
      half: this.halfOf,
      named: this.named,
      path: built ? { model: this.drawnLine!.map((point) => pair(Sheets.toDrawing(parent!, point))), paper: this.drawnLine!.map(pair) } : null,
      points: built && this.resolved!.points ? { model: this.resolved!.points.map(pair), paper: this.resolved!.points.map((point) => pair(Sheets.toPaper(parent!, point))) } : null,
      sections: parent ? this.squareSections(parent.frame) : [],
    };
  }

  /** The part's `section()` statements whose plane a view of `frame` sees edge-on, by name, in the order written. */
  private squareSections(frame: ViewFrame): string[] {
    const part = this.getRootView().getPart();
    const names: string[] = [];
    for (const child of part?.getChildren() ?? []) {
      if (!(child instanceof SectionView) || names.includes(child.sectionName)) {
        continue;
      }
      let normal: { x: number; y: number; z: number } | null = null;
      try {
        normal = child.getPlane()?.normal.normalize() ?? null;
      } catch {
        // A section() that did not build names no plane to cut along.
      }
      if (normal && Math.abs(normal.x * frame.normal[0] + normal.y * frame.normal[1] + normal.z * frame.normal[2]) <= 1e-9) {
        names.push(child.sectionName);
      }
    }
    return names;
  }

  override getType(): string {
    return 'section-view';
  }

  override serialize(): Record<string, unknown> {
    return {
      parent: this.parentView.id,
      through: this.cut.map((point) => ViewLabels.info(point)),
      ...(this.direction !== null ? { direction: this.direction } : {}),
      ...(this.steppedThrough ? { stepped: true } : {}),
      ...(this.halfOf !== null ? { half: this.halfOf } : {}),
      ...(this.unfold ? { unfolded: true } : {}),
      ...(this.named !== null ? { section: this.named } : {}),
      ...(this.flipped ? { flip: true } : {}),
      ...(this.ownLabel !== null ? { label: this.ownLabel } : {}),
      ...(this.ownHatch !== null ? { hatch: this.ownHatch } : {}),
      ...(this.alignment !== null ? { aligned: this.alignment } : {}),
      ...this.serializeOwn(),
      ...this.serializePlaced(),
    };
  }
}
