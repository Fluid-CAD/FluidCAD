import type { Scene } from "../../rendering/scene.js";
import { SheetStyles, Sheets } from "../../io/drawing/index.js";
import type { DrawingBounds, SheetStyle, SheetText } from "../../io/drawing/index.js";
import { AngularDimensions } from "../../drafting/angular-dimension.js";
import type { AngularDimensionLayout } from "../../drafting/angular-dimension.js";
import type { AngularFrame } from "../../drafting/dimension-label.js";
import type { Vec2 as Pair } from "../../drafting/vec2.js";
import type { LengthUnit } from "../../units/units.js";
import { mmTol } from "../../units/tolerance.js";
import { withUnit } from "../../units/registry.js";
import { AnnotationObject } from "./annotation.js";
import { DimensionAnchors } from "./dimension-anchors.js";
import { DimensionBase, PARALLEL } from "./dimension-base.js";
import type { DimensionKind, PlainAnchor } from "./dimension-base.js";
import { DanglingReference } from "./view-reference.js";
import type { PlacedView } from "./view.js";
import type { SheetObject } from "./sheet.js";
import { Placements } from "../../drafting/placement.js";

/** How far an edge may be drawn shorter than it is before its angle is said to be the view's; unit: mm. */
const LEANING_MM = 1e-6;
/** The largest radius an arc nobody placed is given to clear its view, in millimetres of paper. */
const FARTHEST_ARC_MM = 80;

/**
 * The angle between two straight things of a view: `angle(a, b)`, a row of
 * the timeline under its sheet.
 *
 * Each reference is a straight line of the view — a straight edge, a flat
 * face seen edge-on, a cylinder seen from the side (its axis). The angle
 * is the one between them as the view shows it, worked out from the model's
 * own points, not from the curves drawn: for two lines lying in the view's
 * plane, and for two faces seen edge-on, that is the angle of the model.
 * Of the four sectors the two lines make, the one measured is the one that
 * holds both of them: from the corner towards the middle of each — or,
 * with `.supplement()`, the one beside it.
 */
export class AngularDimensionObject extends DimensionBase {
  private supplementary = false;

  constructor(scene: Scene, sheet: SheetObject, a: unknown, b: unknown, unit: LengthUnit) {
    super(scene, sheet, unit, "angle()");
    this.take([a, b], "two references to straight lines of a view's model — angle(front.feature('Base').startEdges(), front.feature('Ramp').sideFaces(0)).");
  }

  /**
   * Measures the angle beside the one that holds both lines: what is left
   * of a half turn, between one line and the other carried on through the
   * corner. A ramp that meets a floor at 135° is stated as its 45°.
   */
  supplement(): this {
    this.supplementary = true;
    return this;
  }

  protected statedKind(): DimensionKind {
    return 'angle';
  }

  protected override statedSupplement(): boolean {
    return this.supplementary;
  }

  override getDisplayType(): string {
    return 'Angle';
  }

  protected draw(): void {
    const placed = this.placedView("angle()");
    const names = this.references.map((reference) => reference.describe());
    const anchors = this.references.map((reference) => DimensionBase.plain(DimensionAnchors.of(this.scene, reference, placed)));
    const lines = anchors.map((anchor, index) => {
      if (anchor.kind !== 'line') {
        throw new DanglingReference(
          `${names[index]} is one point in this view: an angle is measured between two straight lines.`,
          "Name an edge the view shows along its length, or a flat face it sees edge-on.",
          true,
        );
      }
      return anchor;
    }) as Extract<PlainAnchor, { kind: 'line' }>[];

    const warnings: string[] = [];
    withUnit(placed.drawing.unit, () => {
      const tolerance = mmTol(LEANING_MM);
      if (lines.some((line) => line.trueLength !== undefined && line.trueLength - Math.hypot(line.b.x - line.a.x, line.b.y - line.a.y) > tolerance)) {
        warnings.push("An edge leans out of the view's plane: the value is the angle as this view shows it.");
      }
    });

    // On the paper: each line from end to end, the corner where the two cross, and each ray from the corner towards its line's middle.
    const paper = (point: { x: number; y: number }): Pair => AnnotationObject.pair(Sheets.toPaper(placed, point));
    const [first, second] = lines.map((line) => ({ a: paper(line.a), b: paper(line.b) }));
    const direction = (line: { a: Pair; b: Pair }): Pair => {
      const length = Math.hypot(line.b[0] - line.a[0], line.b[1] - line.a[1]);
      return [(line.b[0] - line.a[0]) / length, (line.b[1] - line.a[1]) / length];
    };
    const [d1, d2] = [direction(first), direction(second)];
    const cross = d1[0] * d2[1] - d1[1] * d2[0];
    if (Math.abs(cross) <= PARALLEL) {
      throw new DanglingReference(
        `${names[0]} and ${names[1]} are parallel in this view: there is no angle between them.`,
        "Measure the distance between them with dimension().",
      );
    }
    const t = ((second.a[0] - first.a[0]) * d2[1] - (second.a[1] - first.a[1]) * d2[0]) / cross;
    const corner: Pair = [first.a[0] + d1[0] * t, first.a[1] + d1[1] * t];
    const ray = (line: { a: Pair; b: Pair }, dir: Pair) => {
      const reach = (point: Pair) => (point[0] - corner[0]) * dir[0] + (point[1] - corner[1]) * dir[1];
      const [near, far] = [reach(line.a), reach(line.b)].sort((a, b) => a - b);
      // Towards the line's middle: a line that ends at the corner, or near it, points away from it.
      return near + far >= 0 ? { angle: Math.atan2(dir[1], dir[0]), stretch: [near, far] as [number, number] } : { angle: Math.atan2(-dir[1], -dir[0]), stretch: [-far, -near] as [number, number] };
    };
    let [from, to] = [ray(first, d1), ray(second, d2)];
    const turn = 2 * Math.PI;
    let sweep = (((to.angle - from.angle) % turn) + turn) % turn;
    if (sweep > Math.PI) {
      [from, to] = [to, from];
      sweep = turn - sweep;
    }
    if (this.supplementary) {
      // Beside the sector that holds both: on from its second line to its first carried through the corner.
      const carried = { angle: from.angle + Math.PI, stretch: [-from.stretch[1], -from.stretch[0]] as [number, number] };
      [from, to] = [to, carried];
      sweep = Math.PI - sweep;
    }
    const frame: AngularFrame = { type: 'angular', at: corner, startAngle: from.angle, sweep };
    const value = (sweep * 180) / Math.PI;

    const style = this.sheet.getStyle();
    const dimension = SheetStyles.dimension(style);
    const text = this.valueText(value, 'deg', null, style);
    const textWidth = DimensionBase.widthOf(text, style);
    const laidOut = (label: [number, number]) => {
      const layout = AngularDimensions.layout({ frame, label, rays: [from.stretch, to.stretch], textWidth, style: dimension });
      if (!layout) {
        throw new DanglingReference("angle(): .labelAt(u, v) puts the value on the corner itself, where there is no arc to draw.", "Move the value away from the corner.");
      }
      const stated = this.text({ text, at: layout.text.at, height: dimension.textHeight, align: 'center', valign: layout.text.valign, rotation: layout.text.rotation });
      return { label, layout, stated };
    };
    this.layOut(() => {
      const { label, layout, stated } = this.label ? laidOut(this.label) : this.placed(placed, frame, [from.stretch, to.stretch], textWidth, style, laidOut);
      for (const [a, b] of layout.extensions) {
        this.entities.push(this.line(a, b));
        this.occupyStroke(a, b, 'extension');
      }
      for (const stretch of layout.arcs) {
        this.entities.push(this.arc(stretch));
      }
      for (const arrow of layout.arrows) {
        this.entities.push(this.fill(arrow));
      }
      this.entities.push(stated);
      this.sheet.occupy(AnnotationObject.textRoom(stated, style), 'text', this.getView());
      this.finish({ kind: 'angle', orientation: null, label, frame, value, modelUnit: null, text }, warnings);
    });
  }

  /**
   * Where the value of an angle nobody placed goes: on the bisector, on the
   * smallest arc that is wide enough for the value between its arrowheads
   * and takes the value out of the view's outline — or, where that would be
   * an arc far larger than what it measures, just past the shorter of the
   * two lines.
   */
  private placed<T extends { layout: AngularDimensionLayout; stated: SheetText }>(
    placed: PlacedView,
    frame: AngularFrame,
    rays: [[number, number], [number, number]],
    textWidth: number,
    style: SheetStyle,
    laidOut: (label: [number, number]) => T,
  ): T {
    const dimension = SheetStyles.dimension(style);
    const fits = (textWidth + 2 * dimension.arrowLength + 2 * dimension.textGap) / frame.sweep;
    const bisector = frame.startAngle + frame.sweep / 2;
    const dir: Pair = [Math.cos(bisector), Math.sin(bisector)];
    const box: DrawingBounds | null = placed.bounds;
    let out = 0;
    if (box) {
      const reach = (from: number, d: number, low: number, high: number) => (Math.abs(d) < 1e-9 ? Infinity : ((d > 0 ? high : low) - from) / d);
      const inside = frame.at[0] >= box.min.x && frame.at[0] <= box.max.x && frame.at[1] >= box.min.y && frame.at[1] <= box.max.y;
      out = inside ? Math.min(reach(frame.at[0], dir[0], box.min.x, box.max.x), reach(frame.at[1], dir[1], box.min.y, box.max.y)) + dimension.offset : 0;
    }
    const past = Math.min(rays[0][1], rays[1][1]) + dimension.offset;
    const candidates = [Math.max(out, fits), Math.max(past, fits)].filter((radius) => radius <= FARTHEST_ARC_MM);
    const tried = new Map<number, T>();
    const { candidate: radius } = Placements.choose([...candidates, Math.max(Math.min(past, FARTHEST_ARC_MM), fits)], (radius) => {
      const candidate = tried.get(radius) ?? laidOut([radius, 0]);
      tried.set(radius, candidate);
      return this.conflictsOf({ texts: [AnnotationObject.textRoom(candidate.stated, style)] });
    });
    return tried.get(radius)!;
  }
}
