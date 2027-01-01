import { SceneObject } from "../../common/scene-object.js";
import type { Scene } from "../../rendering/scene.js";
import { DIMENSION_LAYER, SheetStyles, SheetTexts, Sheets } from "../../io/drawing/index.js";
import type { DimensionStyle, DrawingBounds, SheetEntity, Vec2 } from "../../io/drawing/index.js";
import { LinearDimensions } from "../../drafting/linear-dimension.js";
import type { Vec2 as Pair } from "../../drafting/vec2.js";
import { UNIT_DISPLAY_DECIMALS, convertLength } from "../../units/units.js";
import type { LengthUnit } from "../../units/units.js";
import { mmTol } from "../../units/tolerance.js";
import { withUnit } from "../../units/registry.js";
import { DimensionAnchors } from "./dimension-anchors.js";
import type { DimensionAnchor } from "./dimension-anchors.js";
import { DanglingReference, ViewReference } from "./view-reference.js";
import type { DrawingViewObject, PlacedView } from "./view.js";
import type { SheetObject } from "./sheet.js";

/**
 * The direction a linear dimension measures in, on the paper: across
 * (`'horizontal'`), up (`'vertical'`), or along the line between what it
 * measures (`'aligned'`) — square to an edge it measures to.
 */
export type DimensionOrientation = 'horizontal' | 'vertical' | 'aligned';

/**
 * A dimension as its row describes it: what its statement says, and what
 * it came to on the sheet. On every dimension's row, built or not.
 */
export type DimensionProperties = {
  /** The row id of the view whose model the dimension measures; null when its statement names none. */
  view: string | null;
  orientation: DimensionOrientation;
  /** Where the value is, in the dimension's own frame and paper millimetres: what `.labelAt(u, v)` says, else where it was put; null for a dimension that did not build. */
  labelAt: [number, number] | null;
  /** The measured length in the model's unit, and that unit; null for a dimension that did not build. */
  value: number | null;
  modelUnit: LengthUnit | null;
  /** The value as the sheet states it, in the drawing's unit. */
  text: string | null;
  /**
   * The statement is sound but what it names is not there to measure: a
   * feature that is gone or renamed, a bucket or a filter that names
   * nothing, geometry the view does not show. The row's `message` says
   * which; the reference is to be written again.
   */
  dangling: boolean;
  /** Which of the values the dimension's own statement set. */
  own: { orientation: boolean; labelAt: boolean };
};

/** What a dimension measures, in its view's coordinates and the model's unit. */
type Measure = {
  /** The two ends of the measurement; an edge's end is its middle, or the point of it nearest the other end. */
  from: Vec2;
  to: Vec2;
  /** The unit direction measured along. */
  along: Vec2;
  value: number;
  /** The edge behind an end, when that end is an edge lying square to `along`. */
  fromEdge?: [Vec2, Vec2];
  toEdge?: [Vec2, Vec2];
  warnings: string[];
};

/** Two directions this close to parallel (sine of the angle between them) are parallel. */
const PARALLEL = 1e-9;
/** How far two points of the model may part and still be one; unit: mm. */
const SAME_PLACE_MM = 1e-6;
/** How many steps out from a view a place for a dimension line is looked for on one side before the other side is tried. */
const STAND_OFF_STEPS = 4;
/** The blank kept between a dimension nobody placed and what is already on the sheet, in millimetres of paper. */
const CLEARANCE_MM = 1;

/**
 * One linear dimension on a sheet: `dimension(a, b)`, a row of the
 * timeline under its sheet.
 *
 * Its build reads the geometry its references name in the finished part
 * (`DimensionAnchors`), measures it in the model's unit, and lays the
 * dimension out in paper millimetres (`LinearDimensions`): the result is a
 * handful of sheet entities — lines, arrowheads, a text — which the scene
 * puts on the sheet (`getEntities`). Nothing of the part is touched.
 *
 * A reference that names nothing, or geometry its view does not show, is
 * the row's build error and marks the dimension dangling; the rest of the
 * drawing still renders. A statement that got its own writing wrong (no
 * reference, references of two views) is refused where it is written.
 */
export class DimensionObject extends SceneObject {
  private readonly references: ViewReference[] = [];
  private ownOrientation: DimensionOrientation | null = null;
  private label: [number, number] | null = null;

  private entities: SheetEntity[] = [];
  private dangling = false;
  private built: { orientation: DimensionOrientation; label: [number, number]; value: number; modelUnit: LengthUnit; text: string } | null = null;

  /**
   * @param unit - The unit the value is stated in: the drawing file's.
   */
  constructor(
    private readonly scene: Scene,
    private readonly sheet: SheetObject,
    a: unknown,
    b: unknown,
    private readonly unit: LengthUnit,
  ) {
    super();
    const given = b === undefined ? [a] : [a, b];
    if (!given.every((reference) => reference instanceof ViewReference)) {
      this.reject(
        "dimension(): takes one or two references to a view's model — "
        + "dimension(front.feature('Base').startEdges(), front.feature('Boss').endEdges()).",
      );
      return;
    }
    this.references = given as ViewReference[];
    const [first, second] = this.references;
    if (second && second.view !== first.view) {
      this.reject("dimension(): both references are of one view — a dimension measures within the view it is drawn on.");
    } else if (first.view.getSheet() !== sheet) {
      this.reject("dimension(): the view is on another sheet — a dimension is written on the sheet of the view it measures.");
    }
  }

  /** Measures across the paper: the distance between the two ends from left to right, whatever their heights. */
  horizontal(): this {
    this.ownOrientation = 'horizontal';
    return this;
  }

  /** Measures up the paper: the difference in height between the two ends. */
  vertical(): this {
    this.ownOrientation = 'vertical';
    return this;
  }

  /**
   * Measures along the line between the two ends — the true distance
   * between two points, the length of an edge, the distance square to an
   * edge. What a dimension does when it says nothing else.
   */
  aligned(): this {
    this.ownOrientation = 'aligned';
    return this;
  }

  /**
   * Places the dimension's value, as `.labelAt(u, v)` places a sketch
   * dimension's: in the dimension's own frame, so the placement follows the
   * geometry when the model changes or the view moves. `u` slides the value
   * along the dimension line from its middle; `v` is how far the dimension
   * line stands off what it measures. Both are millimetres of paper,
   * whatever the view's scale. `u` runs to the right (up, for a line that
   * stands upright); a positive `v` is the side a value is read from: above
   * the measured span, or to its left.
   *
   * Without it the dimension line stands outside its view's outline, on the
   * nearer side, each further one a step beyond the one before.
   */
  labelAt(u: number, v: number): this {
    if (!Number.isFinite(u) || !Number.isFinite(v)) {
      return this.reject("dimension(): .labelAt(u, v) takes two numbers of millimetres: along the dimension line, and off what it measures.");
    }
    this.label = [u, v];
    return this;
  }

  /** Refuse the statement with `message` unless something already did: the first reason is the one shown. */
  private reject(message: string): this {
    if (this.getRefusal() === null) {
      this.refuse(message);
    }
    return this;
  }

  getSheet(): SheetObject {
    return this.sheet;
  }

  /** The view whose model the dimension measures; null for a statement that named none. */
  getView(): DrawingViewObject | null {
    return this.references[0]?.view ?? null;
  }

  /** What the dimension draws, in paper millimetres; nothing for one that did not build. */
  getEntities(): readonly SheetEntity[] {
    return this.entities;
  }

  /** Whether the last build failed on what the references name rather than on the statement itself. */
  isDangling(): boolean {
    return this.dangling;
  }

  /** See {@link DimensionProperties}. */
  getProperties(): DimensionProperties {
    return {
      view: this.getView()?.id ?? null,
      orientation: this.built?.orientation ?? this.ownOrientation ?? 'aligned',
      labelAt: this.built ? [...this.built.label] : this.label ? [...this.label] : null,
      value: this.built?.value ?? null,
      modelUnit: this.built?.modelUnit ?? null,
      text: this.built?.text ?? null,
      dangling: this.dangling,
      own: { orientation: this.ownOrientation !== null, labelAt: this.label !== null },
    };
  }

  build(): void {
    this.entities = [];
    this.built = null;
    // Whatever stops the build from here on is about what the references name: the statement itself was read.
    this.dangling = true;
    const view = this.references[0].view;
    const placed = view.getPlaced();
    if (!placed) {
      throw new DanglingReference("dimension(): the view it measures did not build.", "Fix the view's row first.");
    }
    const anchors = this.references.map((reference) => DimensionAnchors.of(this.scene, reference, placed));
    const modelUnit = placed.drawing.unit;
    const measure = withUnit(modelUnit, () => this.measure(anchors));
    const orientation = this.ownOrientation ?? 'aligned';

    const style = SheetStyles.preset(this.sheet.getStandard(), this.sheet.getSize());
    const dimension = SheetStyles.dimension(style);
    const text = DimensionObject.format(convertLength(measure.value, modelUnit, this.unit), this.unit);
    const textWidth = SheetTexts.measure({ text, height: dimension.textHeight }, style).width;

    // On the paper, with the measured direction turned to run to the right, or up.
    const flip = measure.along.x < -PARALLEL || (Math.abs(measure.along.x) <= PARALLEL && measure.along.y < 0);
    const along: Pair = flip ? [-measure.along.x, -measure.along.y] : [measure.along.x, measure.along.y];
    const paper = (point: Vec2): Pair => {
      const on = Sheets.toPaper(placed, point);
      return [on.x, on.y];
    };
    const edge = (given?: [Vec2, Vec2]): [Pair, Pair] | undefined => (given ? [paper(given[0]), paper(given[1])] : undefined);
    let ends = { from: paper(measure.from), to: paper(measure.to), fromEdge: edge(measure.fromEdge), toEdge: edge(measure.toEdge) };
    const run = (ends.to[0] - ends.from[0]) * along[0] + (ends.to[1] - ends.from[1]) * along[1];
    if (run < 0) {
      ends = { from: ends.to, to: ends.from, fromEdge: ends.toEdge, toEdge: ends.fromEdge };
    }
    const length = Math.abs(run);
    const frame = {
      type: 'span' as const,
      from: ends.from,
      to: [ends.from[0] + along[0] * length, ends.from[1] + along[1] * length] as Pair,
      toAnchor: ends.to,
      arrows: 'both' as const,
    };
    const label: [number, number] = this.label ?? [0, this.standOff(placed, frame.from, frame.to, along, textWidth, dimension)];
    const layout = LinearDimensions.layout({
      frame,
      label,
      ...(ends.fromEdge ? { fromEdge: ends.fromEdge } : {}),
      ...(ends.toEdge ? { toEdge: ends.toEdge } : {}),
      textWidth,
      style: dimension,
      automatic: this.label === null,
    });
    if (!layout) {
      throw new DanglingReference("dimension(): what it measures has no length on the sheet at this scale.");
    }

    const point = (pair: Pair): Vec2 => ({ x: pair[0], y: pair[1] });
    const source = this.id;
    const entities: SheetEntity[] = [];
    for (const [a, b] of [...layout.extensions, ...layout.lines]) {
      entities.push({ kind: 'curve', layer: DIMENSION_LAYER, width: 'narrow', curve: { kind: 'line', a: point(a), b: point(b) }, source });
    }
    for (const arrow of layout.arrows) {
      entities.push({ kind: 'fill', layer: DIMENSION_LAYER, outline: arrow.map(point), source });
    }
    entities.push({
      kind: 'text',
      layer: DIMENSION_LAYER,
      text,
      at: point(layout.text.at),
      height: dimension.textHeight,
      align: 'center',
      valign: layout.text.valign,
      ...(layout.text.rotation !== 0 ? { rotation: layout.text.rotation } : {}),
      source,
    });

    // What the dimension took of the paper, for the ones placed after it: its line with a value on it, and a value parked beyond its end.
    const [u, v] = layout.label;
    this.sheet.occupy(DimensionObject.room(frame.from, frame.to, along, v, Math.abs(u) > length / 2 ? 0 : textWidth, dimension));
    if (Math.abs(u) > length / 2) {
      const spot: Pair = [(frame.from[0] + frame.to[0]) / 2 + along[0] * u, (frame.from[1] + frame.to[1]) / 2 + along[1] * u];
      this.sheet.occupy(DimensionObject.room(spot, spot, along, v, textWidth, dimension));
    }

    this.entities = entities;
    this.built = { orientation, label: [layout.label[0], layout.label[1]], value: measure.value, modelUnit, text };
    this.dangling = false;

    const warnings = [...measure.warnings];
    const size = this.sheet.getSize();
    const reach = [...layout.extensions, ...layout.lines].flat();
    reach.push(layout.text.at);
    if (reach.some(([x, y]) => x < 0 || y < 0 || x > size.width || y > size.height)) {
      warnings.push("The dimension reaches beyond the edge of its sheet.");
    }
    this.setWarnings(warnings);
  }

  /**
   * What the anchors measure, in the view's coordinates: the two ends, the
   * direction between them the orientation picks, and the value — which is
   * the model's, not the paper's.
   */
  private measure(anchors: DimensionAnchor[]): Measure {
    const tolerance = mmTol(SAME_PLACE_MM);
    const axis: Vec2 | null = this.ownOrientation === 'horizontal' ? { x: 1, y: 0 } : this.ownOrientation === 'vertical' ? { x: 0, y: 1 } : null;
    const [first, second] = anchors;
    const [nameA, nameB] = this.references.map((reference) => reference.describe());

    let measure: Measure;
    if (!second) {
      if (first.kind === 'point') {
        throw new DanglingReference(
          `${nameA} is one point in this view: there is nothing to measure.`,
          "Give dimension() a second reference, or name an edge the view shows along its length.",
        );
      }
      if (first.kind === 'silhouettes') {
        const [one, other] = first.lines;
        measure = DimensionObject.across({ kind: 'line', a: one[0], b: one[1] }, { kind: 'line', a: other[0], b: other[1] }, axis, [nameA, nameA]);
        if (!axis) {
          // The cylinder's own diameter, not the distance read back off its outline.
          measure.value = first.diameter;
        }
      } else {
        const { a, b } = first;
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        const along = axis ?? { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
        const seen = Math.abs((b.x - a.x) * along.x + (b.y - a.y) * along.y);
        measure = { from: a, to: b, along, value: seen, warnings: [] };
        if (!axis && first.trueLength !== undefined) {
          // An edge's length is the model's. One that leans out of the view's plane is drawn shorter than it is.
          measure.value = first.trueLength;
          if (first.trueLength - seen > tolerance) {
            measure.warnings.push("The edge leans out of the view's plane: the value is its true length, and the view draws it shorter.");
          }
        }
      }
    } else {
      // A cylinder beside something else stands for its axis.
      const plain = (anchor: DimensionAnchor): Exclude<DimensionAnchor, { kind: 'silhouettes' }> => {
        if (anchor.kind !== 'silhouettes') {
          return anchor;
        }
        const [[a1, b1], [a2, b2]] = anchor.lines;
        return { kind: 'line', a: { x: (a1.x + a2.x) / 2, y: (a1.y + a2.y) / 2 }, b: { x: (b1.x + b2.x) / 2, y: (b1.y + b2.y) / 2 } };
      };
      measure = DimensionObject.across(plain(first), plain(second), axis, [nameA, nameB]);
    }
    if (!(measure.value > tolerance)) {
      throw new DanglingReference(
        axis
          ? `dimension(): the two ends are level ${this.ownOrientation === 'horizontal' ? 'across' : 'up'} the paper in this view: .${this.ownOrientation}() measures nothing between them.`
          : "dimension(): the two references are at the same place in this view: there is nothing to measure.",
      );
    }
    return measure;
  }

  /**
   * The measurement between two anchors: point to point along `axis` or
   * the line between them; to a line, square to it — which `axis`, when
   * given, has to be.
   */
  private static across(
    a: Exclude<DimensionAnchor, { kind: 'silhouettes' }>,
    b: Exclude<DimensionAnchor, { kind: 'silhouettes' }>,
    axis: Vec2 | null,
    names: [string, string],
  ): Measure {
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
    const base = b.kind === 'line' ? b : (a as Extract<DimensionAnchor, { kind: 'line' }>);
    const run = direction(base);
    if (a.kind === 'line' && b.kind === 'line') {
      const other = direction(a);
      if (Math.abs(other.x * run.y - other.y * run.x) > PARALLEL) {
        throw new DanglingReference(
          `${names[0]} and ${names[1]} are not parallel in this view: a linear dimension measures between parallel lines.`,
          "Take a point of one of them with .start(), .end() or .center().",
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
      ...(a.kind === 'line' ? { fromEdge: [a.a, a.b] as [Vec2, Vec2] } : {}),
      ...(b.kind === 'line' ? { toEdge: [b.a, b.b] as [Vec2, Vec2] } : {}),
      warnings: [],
    };
  }

  /**
   * How far the dimension line of a dimension nobody placed stands off its
   * span: outside the view's outline by the style's offset, on the side
   * the span is nearer to — or, where that place is taken by another view
   * or an earlier dimension, a step further out, then on the other side.
   * Positive on the span's reading side.
   */
  private standOff(placed: PlacedView, from: Pair, to: Pair, along: Pair, textWidth: number, style: DimensionStyle): number {
    const normal: Pair = [-along[1], along[0]];
    const height = (point: { x: number; y: number }) => point.x * normal[0] + point.y * normal[1];
    const middle = height({ x: (from[0] + to[0]) / 2, y: (from[1] + to[1]) / 2 });
    const box = placed.bounds;
    const corners = box
      ? [box.min, box.max, { x: box.min.x, y: box.max.y }, { x: box.max.x, y: box.min.y }].map(height)
      : [middle];
    const above = Math.max(Math.max(...corners) - middle, 0);
    const below = Math.max(middle - Math.min(...corners), 0);
    const nearer: 1 | -1 = below < above - 1e-9 ? -1 : 1;
    const taken = this.sheet.getOccupied();
    const standing = (side: 1 | -1, step: number) => side * ((side > 0 ? above : below) + style.offset + step * style.spacing);
    for (const side of [nearer, -nearer] as (1 | -1)[]) {
      for (let step = 0; step < STAND_OFF_STEPS; step++) {
        const v = standing(side, step);
        const room = DimensionObject.room(from, to, along, v, textWidth, style);
        if (!taken.some((other) => DimensionObject.overlap(room, other))) {
          return v;
        }
      }
    }
    return standing(nearer, 0);
  }

  /**
   * The box of the paper a dimension line standing `v` off its span takes
   * with its value: the line, and the value's height on its reading side,
   * widened to the value where it is longer than the line.
   */
  private static room(from: Pair, to: Pair, along: Pair, v: number, textWidth: number, style: DimensionStyle): DrawingBounds {
    const normal: Pair = [-along[1], along[0]];
    const reading = normal[1] > 1e-9 || (Math.abs(normal[1]) <= 1e-9 && normal[0] < 0) ? 1 : -1;
    const rise = style.text === 'horizontal' ? style.textHeight / 2 : style.textGap + style.textHeight;
    const centre: Pair = [(from[0] + to[0]) / 2 + normal[0] * v, (from[1] + to[1]) / 2 + normal[1] * v];
    const half = Math.max(Math.hypot(to[0] - from[0], to[1] - from[1]), textWidth) / 2;
    const corners: Pair[] = [];
    for (const end of [-half, half]) {
      for (const off of style.text === 'horizontal' ? [-rise, rise] : [0, reading * rise]) {
        corners.push([centre[0] + along[0] * end + normal[0] * off, centre[1] + along[1] * end + normal[1] * off]);
      }
    }
    const xs = corners.map((corner) => corner[0]);
    const ys = corners.map((corner) => corner[1]);
    return { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } };
  }

  /** Whether two boxes come within {@link CLEARANCE_MM} of each other. */
  private static overlap(a: DrawingBounds, b: DrawingBounds): boolean {
    return a.min.x < b.max.x + CLEARANCE_MM && b.min.x < a.max.x + CLEARANCE_MM && a.min.y < b.max.y + CLEARANCE_MM && b.min.y < a.max.y + CLEARANCE_MM;
  }

  /** A length as a sheet states it: to the unit's usual decimals, without the zeros that say nothing. */
  static format(value: number, unit: LengthUnit): string {
    const rounded = Number(value.toFixed(UNIT_DISPLAY_DECIMALS[unit]));
    return String(rounded === 0 ? 0 : rounded);
  }

  /** A dimension is never taken over from the render before: its build is a read of the part and a layout, and both are cheap. */
  override compareTo(_other: SceneObject): boolean {
    return false;
  }

  getType(): string {
    return 'dimension';
  }

  serialize() {
    return {
      view: this.getView()?.id ?? null,
      references: this.references.map((reference) => reference.describe()),
      ...(this.ownOrientation !== null ? { orientation: this.ownOrientation } : {}),
      ...(this.label ? { labelAt: [...this.label] } : {}),
      ...(this.built ? { value: this.built.value, text: this.built.text } : {}),
    };
  }
}
