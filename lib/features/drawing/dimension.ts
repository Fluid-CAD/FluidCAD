import type { Scene } from "../../rendering/scene.js";
import type { Vec2 } from "../../io/drawing/index.js";
import { convertLength } from "../../units/units.js";
import type { LengthUnit } from "../../units/units.js";
import { mmTol } from "../../units/tolerance.js";
import { withUnit } from "../../units/registry.js";
import { DimensionAnchors } from "./dimension-anchors.js";
import type { DimensionAnchor } from "./dimension-anchors.js";
import { DimensionBase } from "./dimension-base.js";
import type { DimensionKind, DimensionOrientation, Measure } from "./dimension-base.js";
import { DanglingReference } from "./view-reference.js";
import type { SheetObject } from "./sheet.js";

export type { DimensionKind, DimensionOrientation, DimensionProperties } from "./dimension-base.js";

/** How far two points of the model may part and still be one; unit: mm. */
const SAME_PLACE_MM = 1e-6;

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
 * One cylindrical face seen from the side is measured across its two
 * outline lines and stated as a diameter, with its sign — what
 * `diameter()` draws of the same face.
 *
 * A reference that names nothing, or geometry its view does not show, is
 * the row's build error and marks the dimension dangling; the rest of the
 * drawing still renders. A statement that got its own writing wrong (no
 * reference, references of two views) is refused where it is written.
 */
export class DimensionObject extends DimensionBase {
  private ownOrientation: DimensionOrientation | null = null;

  /**
   * @param unit - The unit the value is stated in: the drawing file's.
   */
  constructor(scene: Scene, sheet: SheetObject, a: unknown, b: unknown, unit: LengthUnit) {
    super(scene, sheet, unit, "dimension()");
    this.take(
      b === undefined ? [a] : [a, b],
      "one or two references to a view's model — dimension(front.feature('Base').startEdges(), front.feature('Boss').endEdges()).",
    );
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

  protected statedKind(): DimensionKind {
    return 'linear';
  }

  protected override statedOrientation(): DimensionOrientation | null {
    return this.ownOrientation;
  }

  protected draw(): void {
    const placed = this.placedView("dimension()");
    const anchors = this.references.map((reference) => DimensionAnchors.of(this.scene, reference, placed));
    const modelUnit = placed.drawing.unit;
    const measure = withUnit(modelUnit, () => this.measure(anchors));
    const diameter = anchors.length === 1 && anchors[0].kind === 'silhouettes';
    const style = this.sheet.getStyle();
    const text = this.valueText(convertLength(measure.value, modelUnit, this.unit), this.unit, diameter ? 'diameter' : null, style);
    this.layOut(() => {
      const { label, frame } = this.drawSpan(placed, measure, style, text);
      this.finish({ kind: diameter ? 'diameter' : 'linear', orientation: this.ownOrientation ?? 'aligned', label, frame, value: measure.value, modelUnit, text }, measure.warnings);
    });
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
        measure = DimensionBase.across({ kind: 'line', a: one[0], b: one[1] }, { kind: 'line', a: other[0], b: other[1] }, axis, [nameA, nameA]);
        // The cylinder's own diameter, not the distance read back off its outline.
        measure.value = first.diameter;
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
      measure = DimensionBase.across(DimensionBase.plain(first), DimensionBase.plain(second), axis, [nameA, nameB]);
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
}
