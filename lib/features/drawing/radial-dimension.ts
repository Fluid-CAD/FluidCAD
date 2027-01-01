import type { Scene } from "../../rendering/scene.js";
import { SheetStyles, Sheets } from "../../io/drawing/index.js";
import type { DrawingBounds, SheetStyle, SheetText } from "../../io/drawing/index.js";
import { RadialDimensions } from "../../drafting/radial-dimension.js";
import type { RadialDimensionLayout } from "../../drafting/radial-dimension.js";
import type { RadialFrame } from "../../drafting/dimension-label.js";
import type { Vec2 as Pair } from "../../drafting/vec2.js";
import { convertLength } from "../../units/units.js";
import type { LengthUnit } from "../../units/units.js";
import { AnnotationObject } from "./annotation.js";
import { DimensionAnchors } from "./dimension-anchors.js";
import { DimensionBase } from "./dimension-base.js";
import type { DimensionKind } from "./dimension-base.js";
import { DanglingReference } from "./view-reference.js";
import type { PlacedView } from "./view.js";
import type { SheetObject } from "./sheet.js";
import { Placements } from "../../drafting/placement.js";

/** The bearings a value nobody placed is tried at around a whole circle, in degrees. */
const BEARINGS = [45, 135, -45, -135];
/** The bearings tried where none of those is free, in degrees. */
const OTHER_BEARINGS = [20, 160, -20, -160, 70, 110, -70, -110];
/** How many rows out from its view a value nobody placed is tried at along each bearing. */
const RADIAL_ROWS = 3;

/**
 * A diameter or a radius on a sheet: `diameter(ref)`, `radius(ref)`, a row
 * of the timeline under its sheet.
 *
 * The reference is a circular edge or a cylindrical face. Seen along its
 * axis it is a circle or an arc of the view, and the dimension is a leader
 * through or to its centre (`RadialDimensions`), the value from the model's
 * own curve or surface. A cylindrical face seen from the side has a
 * diameter too: across its two outline lines, drawn as a linear dimension
 * is. A radius has no such reading, and says so.
 */
export class RadialDimensionObject extends DimensionBase {
  constructor(scene: Scene, sheet: SheetObject, private readonly kind: 'diameter' | 'radius', reference: unknown, unit: LengthUnit) {
    super(scene, sheet, unit, `${kind}()`);
    this.take(
      [reference],
      kind === 'diameter'
        ? "a reference to a circle or a cylinder of a view's model — diameter(top.feature('Bore').internalFaces())."
        : "a reference to a circle or an arc of a view's model — radius(top.edges(edge().arc(10))).",
    );
  }

  protected statedKind(): DimensionKind {
    return this.kind;
  }

  override getDisplayType(): string {
    return this.kind === 'diameter' ? 'Diameter' : 'Radius';
  }

  protected draw(): void {
    const placed = this.placedView(this.statement);
    const [reference] = this.references;
    const anchor = DimensionAnchors.round(this.scene, reference, placed);
    const modelUnit = placed.drawing.unit;
    const style = this.sheet.getStyle();

    if (anchor.kind === 'silhouettes') {
      if (this.kind === 'radius') {
        throw new DanglingReference(
          `${reference.describe()} is a cylinder seen from the side in this view: a radius is drawn to a circle or an arc.`,
          "Use diameter(), or a view that looks along its axis.",
          true,
        );
      }
      const [one, other] = anchor.lines;
      const name = reference.describe();
      const measure = DimensionBase.across({ kind: 'line', a: one[0], b: one[1] }, { kind: 'line', a: other[0], b: other[1] }, null, [name, name]);
      measure.value = anchor.diameter;
      const text = this.valueText(convertLength(anchor.diameter, modelUnit, this.unit), this.unit, 'diameter', style);
      this.layOut(() => {
        const { label, frame } = this.drawSpan(placed, measure, style, text);
        this.finish({ kind: 'diameter', orientation: 'aligned', label, frame, value: anchor.diameter, modelUnit, text }, []);
      });
      return;
    }

    const value = this.kind === 'diameter' ? 2 * anchor.radius : anchor.radius;
    const text = this.valueText(convertLength(value, modelUnit, this.unit), this.unit, this.kind, style);
    const frame: RadialFrame = {
      type: 'radial',
      center: AnnotationObject.pair(Sheets.toPaper(placed, anchor.center)),
      radius: anchor.radius * Sheets.factor(placed),
      diameter: this.kind === 'diameter',
      ...(anchor.arc ? { arc: anchor.arc } : {}),
    };
    const dimension = SheetStyles.dimension(style);
    const textWidth = DimensionBase.widthOf(text, style);
    const laidOut = (label: [number, number]) => {
      const layout = RadialDimensions.layout({ frame, label, textWidth, style: dimension });
      if (!layout) {
        throw new DanglingReference(`${this.statement}: the circle has no size on the sheet at this scale.`);
      }
      const value = this.text({ text, at: layout.text.at, height: dimension.textHeight, align: layout.text.align, valign: layout.text.valign, rotation: layout.text.rotation });
      return { label, layout, value };
    };
    this.layOut(() => {
      const { label, layout, value: stated } = this.label ? laidOut(this.label) : this.placed(placed, frame, textWidth, style, laidOut);
      for (const [a, b] of layout.lines) {
        this.entities.push(this.line(a, b));
        this.occupyStroke(a, b, 'line');
      }
      for (const stretch of layout.arcs) {
        this.entities.push(this.arc(stretch));
      }
      for (const arrow of layout.arrows) {
        this.entities.push(this.fill(arrow));
      }
      this.entities.push(stated);
      this.sheet.occupy(AnnotationObject.textRoom(stated, style), 'text', this.getView());
      this.finish({ kind: this.kind, orientation: null, label, frame, value, modelUnit, text }, []);
    });
  }

  /**
   * Where the value of a dimension nobody placed goes: out of its view's
   * outline by the style's offset, along the bearing that gets there
   * soonest — through the middle of an arc first, so the leader lands on
   * what is drawn — and finds the paper free: the value clear of
   * everything, the leader crossing no text and no other view. Where no
   * bearing is free there, a row further out, and another; with none at
   * all, the place that runs into least.
   */
  private placed<T extends { layout: RadialDimensionLayout; value: SheetText }>(
    placed: PlacedView,
    frame: RadialFrame,
    textWidth: number,
    style: SheetStyle,
    laidOut: (label: [number, number]) => T,
  ): T {
    const dimension = SheetStyles.dimension(style);
    const box: DrawingBounds = placed.bounds ?? { min: AnnotationObject.point(frame.center), max: AnnotationObject.point(frame.center) };
    const [cx, cy] = frame.center;
    /** How far from the centre the ray at `angle` leaves the view's outline. */
    const exit = (angle: number): number => {
      const dir: Pair = [Math.cos(angle), Math.sin(angle)];
      const reach = (from: number, d: number, low: number, high: number) => (Math.abs(d) < 1e-9 ? Infinity : ((d > 0 ? high : low) - from) / d);
      return Math.max(Math.min(reach(cx, dir[0], box.min.x, box.max.x), reach(cy, dir[1], box.min.y, box.max.y)), 0);
    };
    const ways = (bearings: number[]) => bearings
      .map((degrees) => (degrees * Math.PI) / 180)
      .map((angle) => ({ angle, out: Math.max(exit(angle), frame.radius) }))
      .sort((a, b) => a.out - b.out);
    // The diagonals first, whichever leaves the view soonest; the flatter and the steeper bearings only where none of those is free.
    const candidates = [...ways(BEARINGS), ...ways(OTHER_BEARINGS)];
    if (frame.arc) {
      const middle = frame.arc.a0 + frame.arc.sweep / 2;
      candidates.unshift({ angle: middle, out: Math.max(exit(middle), frame.radius) });
    }
    const places = Array.from({ length: RADIAL_ROWS }, (_, row) => candidates.map((candidate) => ({ ...candidate, row }))).flat();
    const point = ([x, y]: Pair) => ({ x, y });
    const tried = new Map<(typeof places)[number], T>();
    const { candidate: place } = Placements.choose(places, (place) => {
      // A value lying along its leader is centred on the point it attaches at: half of it is nearer the view.
      const reach = place.out + dimension.offset + place.row * dimension.spacing + (dimension.text === 'aligned' ? textWidth / 2 : 0);
      const candidate = laidOut([Math.cos(place.angle) * reach, Math.sin(place.angle) * reach]);
      tried.set(place, candidate);
      return this.conflictsOf({
        texts: [AnnotationObject.textRoom(candidate.value, style)],
        leaders: candidate.layout.lines.map(([a, b]): [{ x: number; y: number }, { x: number; y: number }] => [point(a), point(b)]),
      });
    });
    return tried.get(place)!;
  }
}
