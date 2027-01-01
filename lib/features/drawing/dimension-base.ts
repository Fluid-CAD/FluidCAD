import type { Scene } from "../../rendering/scene.js";
import { DIMENSION_LAYER, DRAWING_TOLERANCE_MM, DrawingClip, SheetStyles, SheetTexts, Sheets } from "../../io/drawing/index.js";
import type { SheetStyle, Vec2 } from "../../io/drawing/index.js";
import { LinearDimensions } from "../../drafting/linear-dimension.js";
import type { DimensionFrame, SpanFrame } from "../../drafting/dimension-label.js";
import type { Vec2 as Pair } from "../../drafting/vec2.js";
import { UNIT_DISPLAY_DECIMALS } from "../../units/units.js";
import type { LengthUnit } from "../../units/units.js";
import { AnnotationObject } from "./annotation.js";
import type { DimensionAnchor } from "./dimension-anchors.js";
import { DanglingReference, ViewReference } from "./view-reference.js";
import { DrawingViewObject } from "./view.js";
import type { PlacedView } from "./view.js";
import type { SheetObject } from "./sheet.js";
import { Placements } from "../../drafting/placement.js";

/**
 * The direction a linear dimension measures in, on the paper: across
 * (`'horizontal'`), up (`'vertical'`), or along the line between what it
 * measures (`'aligned'`) — square to an edge it measures to.
 */
export type DimensionOrientation = 'horizontal' | 'vertical' | 'aligned';

/**
 * What a dimension came to: a length between two places (`'linear'`), the
 * diameter of a circle or of a cylinder seen from the side, the radius of a
 * circle or an arc, or the angle between two lines.
 */
export type DimensionKind = 'linear' | 'diameter' | 'radius' | 'angle';

/**
 * A dimension as its row describes it: what its statement says, and what
 * it came to on the sheet. On every dimension's row, built or not.
 */
export type DimensionProperties = {
  /** What the dimension is; for one that did not build, what its statement asks for. */
  kind: DimensionKind;
  /** The row id of the view whose model the dimension measures; null when its statement names none. */
  view: string | null;
  /** The direction a linear dimension measures in; null for a radius, an angle, and a diameter drawn on its circle. */
  orientation: DimensionOrientation | null;
  /** Where the value is, in the dimension's own frame and paper millimetres: what `.labelAt(u, v)` says, else where it was put; null for a dimension that did not build. */
  labelAt: [number, number] | null;
  /**
   * The frame `labelAt` is read in, in paper millimetres: a span (`u` along
   * the dimension line from its middle, `v` off what it measures), a radial
   * one (`(u, v)` from the centre) or an angular one (`u` out along the
   * bisector from the corner, `v` to its side) — what
   * `lib/drafting/dimension-label.ts` turns a dragged point into a
   * `labelAt` with. Null for a dimension that did not build.
   */
  frame: DimensionFrame | null;
  /** The measured value — a length in the model's unit, an angle in degrees; null for a dimension that did not build. */
  value: number | null;
  /** The unit of a measured length; null for an angle, and for a dimension that did not build. */
  modelUnit: LengthUnit | null;
  /** The value as the sheet states it: in the drawing's unit, with its sign, prefix and suffix. */
  text: string | null;
  /** How many decimals the value is stated to. */
  precision: number;
  /** What is written before the value (and before its ⌀ or R), and after it. */
  prefix: string;
  suffix: string;
  /** An angle measures the sector beside the one that holds both its lines: its statement says `.supplement()`. */
  supplement: boolean;
  /**
   * The statement is sound but what it names is not there to measure: a
   * feature that is gone or renamed, a bucket or a filter that names
   * nothing, geometry the view does not show. The row's `message` says
   * which; the reference is to be written again.
   */
  dangling: boolean;
  /** Which of the values the dimension's own statement set. */
  own: { orientation: boolean; labelAt: boolean; precision: boolean; prefix: boolean; suffix: boolean };
};

/** What a linear dimension measures, in its view's coordinates and the model's unit. */
export type Measure = {
  /** The two ends of the measurement; an edge's end is its middle, or the point of it nearest the other end. */
  from: Vec2;
  to: Vec2;
  /** The unit direction measured along. */
  along: Vec2;
  value: number;
  /** The edge behind an end, when that end is an edge lying square to `along`. */
  fromEdge?: [Vec2, Vec2];
  toEdge?: [Vec2, Vec2];
  /** An end's edge is a cylinder's axis rather than a line of the model. */
  fromAxis?: boolean;
  toAxis?: boolean;
  warnings: string[];
};

/** What a built dimension came to. */
type Built = {
  kind: DimensionKind;
  orientation: DimensionOrientation | null;
  label: [number, number];
  frame: DimensionFrame;
  value: number;
  modelUnit: LengthUnit | null;
  text: string;
};

/** A straight anchor, or a point: a cylinder seen from the side already stood in for by its axis. */
export type PlainAnchor = Exclude<DimensionAnchor, { kind: 'silhouettes' }> & { axis?: boolean };

/** Two directions this close to parallel (sine of the angle between them) are parallel. */
export const PARALLEL = 1e-9;
/** How many decimals an angle is stated to when its statement does not say. */
const ANGLE_DECIMALS = 2;
/** The most decimals `.precision()` takes. */
const MOST_DECIMALS = 8;

/**
 * What every dimension of a sheet has: the references it measures, the
 * place of its value (`.labelAt`), how the value is stated (`.precision`,
 * `.prefix`, `.suffix`), and the drawing of a dimension line between two
 * extension lines, which a linear dimension and a diameter seen from the
 * side share.
 */
export abstract class DimensionBase extends AnnotationObject {
  protected readonly layer = DIMENSION_LAYER;
  protected references: ViewReference[] = [];
  protected label: [number, number] | null = null;
  private ownPrecision: number | null = null;
  private ownPrefix: string | null = null;
  private ownSuffix: string | null = null;
  protected built: Built | null = null;
  /** The length on the paper of the span the last layout drew a dimension line along, when nobody placed it: see `placementSpan`. */
  private span: number | null = null;

  /**
   * @param unit - The unit a length is stated in: the drawing file's.
   * @param statement - The statement's name in a message: `dimension()`.
   */
  constructor(scene: Scene, sheet: SheetObject, protected readonly unit: LengthUnit, protected readonly statement: string) {
    super(scene, sheet);
  }

  /** Keep `given` as the statement's references, or refuse it: each is a reference, all are of one view, and that view is on this sheet. */
  protected take(given: unknown[], example: string): void {
    if (given.length === 0 || !given.every((reference) => reference instanceof ViewReference)) {
      this.reject(`${this.statement}: takes ${example}`);
      return;
    }
    this.references = given as ViewReference[];
    const [first, second] = this.references;
    if (second && second.view !== first.view) {
      this.reject(`${this.statement}: both references are of one view — a dimension measures within the view it is drawn on.`);
    } else if (first.view.getSheet() !== this.sheet) {
      this.reject(`${this.statement}: the view is on another sheet — a dimension is written on the sheet of the view it measures.`);
    }
  }

  /**
   * Places the dimension's value, as `.labelAt(u, v)` places a sketch
   * dimension's: in the dimension's own frame, so the placement follows the
   * geometry when the model changes or the view moves. Both numbers are
   * millimetres of paper, whatever the view's scale.
   *
   * - A linear dimension, and a diameter across a cylinder seen from the
   *   side: `u` slides the value along the dimension line from its middle;
   *   `v` is how far the dimension line stands off what it measures. `u`
   *   runs to the right (up, for a line that stands upright); a positive
   *   `v` is the side a value is read from: above the measured span, or to
   *   its left.
   * - A radius, and a diameter on its circle: the value sits `(u, v)` from
   *   the centre, across and up the sheet; the leader turns to pass through
   *   it.
   * - An angle: the value sits `u` out along the bisector of the measured
   *   angle from its corner and `v` to its side; the arc is drawn through
   *   it.
   *
   * Without it the sheet places the value: outside its view, clear of the
   * other views, of the labels and letters and of every other dimension,
   * and again in every render — so it moves out when the part grows, and
   * may move when a dimension is added beside it. `.labelAt()` pins it:
   * the value then stays where it was put, and what the sheet places
   * keeps clear of it.
   */
  labelAt(u: number, v: number): this {
    if (!Number.isFinite(u) || !Number.isFinite(v)) {
      return this.reject(`${this.statement}: .labelAt(u, v) takes two numbers of millimetres, in the dimension's own frame.`);
    }
    this.label = [u, v];
    return this;
  }

  /**
   * How many decimals the value is stated to, every one of them written:
   * `.precision(2)` states 12.5 as "12.50". Without it a value has its
   * unit's usual decimals at most, and no zeros at its end.
   */
  precision(decimals: number): this {
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > MOST_DECIMALS) {
      return this.reject(`${this.statement}: .precision() takes the number of decimals to state, 0 to ${MOST_DECIMALS}.`);
    }
    this.ownPrecision = decimals;
    return this;
  }

  /** What is written before the value, and before its ⌀ or R: `.prefix('4× ')` states "4× ⌀6". */
  prefix(text: string): this {
    if (typeof text !== 'string' || /[\r\n]/.test(text)) {
      return this.reject(`${this.statement}: .prefix() takes the text to write before the value, on one line.`);
    }
    this.ownPrefix = text;
    return this;
  }

  /** What is written after the value: `.suffix(' H7')` states "⌀12 H7". */
  suffix(text: string): this {
    if (typeof text !== 'string' || /[\r\n]/.test(text)) {
      return this.reject(`${this.statement}: .suffix() takes the text to write after the value, on one line.`);
    }
    this.ownSuffix = text;
    return this;
  }

  /** The view whose model the dimension measures; null for a statement that named none. */
  getView(): DrawingViewObject | null {
    return this.references[0]?.view ?? null;
  }

  /** What the statement asks for, before a build says what it came to. */
  protected abstract statedKind(): DimensionKind;

  /** The orientation the statement set itself, or null. */
  protected statedOrientation(): DimensionOrientation | null {
    return null;
  }

  /** Whether an angle's statement asks for the sector beside the one that holds both lines. */
  protected statedSupplement(): boolean {
    return false;
  }

  /** See {@link DimensionProperties}. */
  getProperties(): DimensionProperties {
    const kind = this.built?.kind ?? this.statedKind();
    return {
      kind,
      view: this.getView()?.id ?? null,
      orientation: this.built ? this.built.orientation : this.statedOrientation() ?? (kind === 'linear' ? 'aligned' : null),
      labelAt: this.built ? [...this.built.label] : this.label ? [...this.label] : null,
      frame: this.built?.frame ?? null,
      value: this.built?.value ?? null,
      modelUnit: this.built?.modelUnit ?? null,
      text: this.built?.text ?? null,
      precision: this.ownPrecision ?? (kind === 'angle' ? ANGLE_DECIMALS : UNIT_DISPLAY_DECIMALS[this.unit]),
      prefix: this.ownPrefix ?? '',
      suffix: this.ownSuffix ?? '',
      supplement: this.statedSupplement(),
      dangling: this.isDangling(),
      own: {
        orientation: this.statedOrientation() !== null,
        labelAt: this.label !== null,
        precision: this.ownPrecision !== null,
        prefix: this.ownPrefix !== null,
        suffix: this.ownSuffix !== null,
      },
    };
  }

  protected reset(): void {
    this.built = null;
    this.span = null;
  }

  override isPlacedByUser(): boolean {
    return this.label !== null;
  }

  override placementSpan(): number | null {
    return this.label === null ? this.span : null;
  }

  signature(): string {
    const view = this.getView();
    return `${this.statement}|${view ? view.signature() : ''}|${this.references.map((reference) => reference.describe()).join('|')}`;
  }

  /**
   * A value as the sheet states it: to the statement's decimals, or to the
   * unit's usual ones without the zeros that say nothing; the style's mark
   * before the decimals; a ⌀ or an R before a diameter or a radius, a
   * degree sign after an angle; the statement's prefix and suffix around
   * it all.
   */
  protected valueText(value: number, unit: LengthUnit | 'deg', sign: 'diameter' | 'radius' | null, style: SheetStyle): string {
    let number: string;
    if (this.ownPrecision !== null) {
      number = DimensionBase.settled(value).toFixed(this.ownPrecision);
      if (Number(number) === 0) {
        number = number.replace('-', '');
      }
    } else {
      number = DimensionBase.format(value, unit);
    }
    const symbol = sign === 'diameter' ? SheetTexts.diameterSign(style) : sign === 'radius' ? 'R' : '';
    const stated = number.replace('.', SheetStyles.dimension(style).decimalSeparator);
    return `${this.ownPrefix ?? ''}${symbol}${stated}${unit === 'deg' ? '°' : ''}${this.ownSuffix ?? ''}`;
  }

  /** A value to its unit's usual decimals, without the zeros that say nothing. */
  static format(value: number, unit: LengthUnit | 'deg'): string {
    const rounded = Number(DimensionBase.settled(value).toFixed(unit === 'deg' ? ANGLE_DECIMALS : UNIT_DISPLAY_DECIMALS[unit]));
    return String(rounded === 0 ? 0 : rounded);
  }

  /**
   * A value without the last bits a unit conversion leaves in it: 0.375 in
   * is 9.524999999999999 mm to a machine, and is stated as 9.53, not 9.52.
   */
  private static settled(value: number): number {
    return Number(value.toPrecision(12));
  }

  /** How wide `text` is as a dimension's value. */
  protected static widthOf(text: string, style: SheetStyle): number {
    return SheetTexts.measure({ text, height: SheetStyles.dimension(style).textHeight }, style).width;
  }

  /** Keep what the build came to, and warn of what reaches off the paper. */
  protected finish(built: Built, warnings: string[]): void {
    this.built = built;
    this.setWarnings([...warnings, ...this.beyondSheet('dimension')]);
  }

  /**
   * A cylinder seen from the side as the axis it stands for beside
   * something else; any other anchor as it is.
   */
  protected static plain(anchor: DimensionAnchor): PlainAnchor {
    if (anchor.kind !== 'silhouettes') {
      return anchor;
    }
    const [[a1, b1], [a2, b2]] = anchor.lines;
    return { kind: 'line', a: { x: (a1.x + a2.x) / 2, y: (a1.y + a2.y) / 2 }, b: { x: (b1.x + b2.x) / 2, y: (b1.y + b2.y) / 2 }, axis: true };
  }

  /**
   * The measurement between two anchors: point to point along `axis` or
   * the line between them; to a line, square to it — which `axis`, when
   * given, has to be.
   */
  protected static across(a: PlainAnchor, b: PlainAnchor, axis: Vec2 | null, names: [string, string]): Measure {
    if (a.kind === 'point' && b.kind === 'point') {
      const length = Math.hypot(b.at.x - a.at.x, b.at.y - a.at.y);
      if (!axis && length === 0) {
        return { from: a.at, to: b.at, along: { x: 1, y: 0 }, value: 0, warnings: [] };
      }
      const along = axis ?? { x: (b.at.x - a.at.x) / length, y: (b.at.y - a.at.y) / length };
      return { from: a.at, to: b.at, along, value: Math.abs((b.at.x - a.at.x) * along.x + (b.at.y - a.at.y) * along.y), warnings: [] };
    }

    const direction = (line: { a: Vec2; b: Vec2 }): Vec2 => {
      const length = Math.hypot(line.b.x - line.a.x, line.b.y - line.a.y);
      return { x: (line.b.x - line.a.x) / length, y: (line.b.y - line.a.y) / length };
    };
    // The line everything is measured square to: the second anchor's when both are lines.
    const base = b.kind === 'line' ? b : (a as Extract<PlainAnchor, { kind: 'line' }>);
    const run = direction(base);
    if (a.kind === 'line' && b.kind === 'line') {
      const other = direction(a);
      if (Math.abs(other.x * run.y - other.y * run.x) > PARALLEL) {
        throw new DanglingReference(
          `${names[0]} and ${names[1]} are not parallel in this view: a linear dimension measures between parallel lines.`,
          "Take a point of one of them with .start(), .end() or .center(), or measure the angle between them with angle().",
        );
      }
    }
    const square: Vec2 = { x: -run.y, y: run.x };
    if (axis && Math.abs(axis.x * run.x + axis.y * run.y) > PARALLEL) {
      const lying = axis.x === 1 ? 'upright' : 'level';
      throw new DanglingReference(
        `${names[base === b ? 1 : 0]} is not ${lying} in this view: .${axis.x === 1 ? 'horizontal' : 'vertical'}() measures to a line that is.`,
        "Leave the orientation out to measure square to the line, or take a point of it with .start(), .end() or .center().",
      );
    }
    const along = axis ?? square;
    const foot = (point: Vec2, line: { a: Vec2; b: Vec2 }): Vec2 => {
      const t = (point.x - line.a.x) * run.x + (point.y - line.a.y) * run.y;
      return { x: line.a.x + run.x * t, y: line.a.y + run.y * t };
    };
    const middle = (line: { a: Vec2; b: Vec2 }): Vec2 => ({ x: (line.a.x + line.b.x) / 2, y: (line.a.y + line.b.y) / 2 });
    // One end is a point of the first anchor — itself, or an edge's middle — the other its foot on the second.
    const from = a.kind === 'point' ? a.at : b.kind === 'point' ? foot(b.at, a) : middle(a);
    const to = b.kind === 'point' ? b.at : foot(from, b);
    return {
      from,
      to,
      along,
      value: Math.abs((to.x - from.x) * along.x + (to.y - from.y) * along.y),
      ...(a.kind === 'line' ? { fromEdge: [a.a, a.b] as [Vec2, Vec2], ...(a.axis ? { fromAxis: true } : {}) } : {}),
      ...(b.kind === 'line' ? { toEdge: [b.a, b.b] as [Vec2, Vec2], ...(b.axis ? { toAxis: true } : {}) } : {}),
      warnings: [],
    };
  }

  /**
   * Draws `measure` as a dimension line between two extension lines, with
   * `text` as its value, and notes the paper it took. Returns the label it
   * was placed with and the span it stands off, in paper millimetres.
   *
   * An end that is the middle of a center mark starts its extension line
   * where the mark's arm ends, carrying the arm on, when the two run the
   * same way — level or upright; any other way it starts past the mark's
   * cross. An end on a cylinder's axis starts where the centerline drawn
   * along it ends.
   */
  protected drawSpan(placed: PlacedView, measure: Measure, style: SheetStyle, text: string): { label: [number, number]; frame: SpanFrame } {
    const dimension = SheetStyles.dimension(style);
    const textWidth = DimensionBase.widthOf(text, style);
    // On the paper, with the measured direction turned to run to the right, or up.
    const flip = measure.along.x < -PARALLEL || (Math.abs(measure.along.x) <= PARALLEL && measure.along.y < 0);
    const along: Pair = flip ? [-measure.along.x, -measure.along.y] : [measure.along.x, measure.along.y];
    const paper = (point: Vec2): Pair => AnnotationObject.pair(Sheets.toPaper(placed, point));
    // A cropped view and a detail show a part of what their model has: an edge behind an end is as long as the view
    // draws it, so its extension line starts where the drawn edge ends. One the view does not draw at all stays whole.
    const shown = DrawingViewObject.shownShape(placed);
    const visible = (edge: [Pair, Pair]): [Pair, Pair] => {
      const kept = shown ? DrawingClip.segment(AnnotationObject.point(edge[0]), AnnotationObject.point(edge[1]), shown, DRAWING_TOLERANCE_MM) : null;
      return kept ? [AnnotationObject.pair(kept[0]), AnnotationObject.pair(kept[1])] : edge;
    };
    const end = (at: Vec2, edge: [Vec2, Vec2] | undefined, axis: boolean | undefined) => ({
      at: paper(at),
      edge: edge ? visible([paper(edge[0]), paper(edge[1])]) : undefined,
      axis: axis === true,
    });
    let from = end(measure.from, measure.fromEdge, measure.fromAxis);
    let to = end(measure.to, measure.toEdge, measure.toAxis);
    const run = (to.at[0] - from.at[0]) * along[0] + (to.at[1] - from.at[1]) * along[1];
    if (run < 0) {
      [from, to] = [to, from];
    }
    const length = Math.abs(run);
    const frame: SpanFrame = {
      type: 'span',
      from: from.at,
      to: [from.at[0] + along[0] * length, from.at[1] + along[1] * length],
      toAnchor: to.at,
      arrows: 'both',
    };

    // Where each extension line starts: after the style's blank, or where a center mark or a centerline leaves off.
    const square = Math.abs(along[0]) <= 1e-6 || Math.abs(along[1]) <= 1e-6;
    const carriedOn = (side: typeof from): { edge?: [Pair, Pair]; clear?: number } => {
      if (!side.edge) {
        const mark = this.sheet.centerMarkAt(AnnotationObject.point(side.at));
        return mark ? { clear: square ? mark.reach : Math.min(mark.reach, dimension.centerMarkSize + dimension.extensionGap) } : {};
      }
      const centerline = side.axis ? this.sheet.centerlineAlong(AnnotationObject.point(side.edge[0]), AnnotationObject.point(side.edge[1])) : null;
      return centerline ? { edge: [AnnotationObject.pair(centerline[0]), AnnotationObject.pair(centerline[1])], clear: 0 } : { edge: side.edge };
    };
    const [start, finish] = [carriedOn(from), carriedOn(to)];

    const input = {
      frame,
      ...(start.edge ? { fromEdge: start.edge } : {}),
      ...(finish.edge ? { toEdge: finish.edge } : {}),
      ...(start.clear !== undefined ? { fromClear: start.clear } : {}),
      ...(finish.clear !== undefined ? { toClear: finish.clear } : {}),
      textWidth,
      style: dimension,
    };
    // A dimension nobody placed: outside its view — the outline of what the view shows, which a crop or a detail's
    // boundary cut — on the side and in the row `Placements.standOff` finds free. Worked out from the geometry as it is
    // in this render, so it moves out when the part grows; `.labelAt()` pins it.
    let label = this.label;
    if (!label) {
      const spot = Placements.standOff({
        dimension: input,
        offset: dimension.offset,
        spacing: dimension.spacing,
        outline: placed.bounds,
        obstacles: this.sheet.getOccupied(),
        own: this.getView(),
        paper: this.sheet.getFrameBox(),
      });
      label = spot ? [0, spot.v] : [0, dimension.offset];
    }
    const layout = LinearDimensions.layout({ ...input, label, automatic: this.label === null });
    if (!layout) {
      throw new DanglingReference(`${this.statement}: what it measures has no length on the sheet at this scale.`);
    }
    this.span = length;

    for (const [a, b] of [...layout.extensions, ...layout.lines]) {
      this.entities.push(this.line(a, b));
    }
    for (const arrow of layout.arrows) {
      this.entities.push(this.fill(arrow));
    }
    const value = this.text({
      text,
      at: layout.text.at,
      height: dimension.textHeight,
      align: 'center',
      valign: layout.text.valign,
      rotation: layout.text.rotation,
    });
    this.entities.push(value);

    // What the dimension took of the paper, for what is placed after it: its value, its line, and its extension lines,
    // which a value keeps off and another dimension line may cross.
    this.sheet.occupy(AnnotationObject.textRoom(value, style), 'text', this.getView());
    layout.lines.forEach(([a, b]) => this.occupyStroke(a, b, 'line'));
    layout.extensions.forEach(([a, b]) => this.occupyStroke(a, b, 'extension'));
    return { label: [layout.label[0], layout.label[1]], frame };
  }

  getType(): string {
    return 'dimension';
  }

  serialize() {
    return {
      kind: this.built?.kind ?? this.statedKind(),
      view: this.getView()?.id ?? null,
      references: this.references.map((reference) => reference.describe()),
      ...(this.statedOrientation() !== null ? { orientation: this.statedOrientation() } : {}),
      ...(this.statedSupplement() ? { supplement: true } : {}),
      ...(this.label ? { labelAt: [...this.label] } : {}),
      ...(this.ownPrecision !== null ? { precision: this.ownPrecision } : {}),
      ...(this.ownPrefix !== null ? { prefix: this.ownPrefix } : {}),
      ...(this.ownSuffix !== null ? { suffix: this.ownSuffix } : {}),
      ...(this.built ? { value: this.built.value, text: this.built.text } : {}),
    };
  }
}
