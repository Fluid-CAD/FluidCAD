import { BuildError } from "../../common/build-error.js";
import type { Scene } from "../../rendering/scene.js";
import { Sheets } from "../../io/drawing/index.js";
import type { Drawing2D, Vec2, ViewFrame, ViewScale } from "../../io/drawing/index.js";
import { DimensionAnchors } from "./dimension-anchors.js";
import { SectionProjection } from "./section-projection.js";
import { ViewLabels } from "./view-labels.js";
import type { ViewPoint, ViewPointInfo } from "./view-labels.js";
import { DrawingViewObject } from "./view.js";
import type { SheetObject } from "./sheet.js";

/** Below this two points of an edge are one, in the model's unit: they fix no direction. */
const SAME_POINT = 1e-9;

/**
 * An auxiliary view's row beside what every view's has (`ViewProperties`):
 * the edge it is folded about, as its statement says it and as it came
 * out, and which way it looks.
 */
export type AuxiliaryViewProperties = {
  /** The row id of the view the edge is an edge of. */
  parent: string;
  /** What the statement names the edge with: one reference to something straight in the parent, or two points, each two numbers in the parent's plane or a reference. */
  edge: ViewPointInfo[];
  /** Whether the statement looks the other way. */
  flip: boolean;
  /** The edge as it came out, from end to end: in the parent's plane (model lengths) and on the paper (millimetres). Null for a view that did not build. */
  line: { model: [number, number][]; paper: [number, number][] } | null;
  /** The direction the view is seen in, square to the edge, as a unit vector of the paper; null for a view that did not build. */
  sight: [number, number] | null;
};

/**
 * An auxiliary view: `auxiliaryView(front, front.feature('Body').sideFaces(3))`.
 * The model its parent draws, seen square to a straight edge of the parent
 * — the parent's frame folded about that edge, as a projected view is
 * folded about a side of the paper — so a face that is seen edge-on and at
 * a slant in the parent is seen from the front here, at its true size. A
 * row of the timeline under its sheet, a view like any other: dimensions,
 * centerlines and notes are written about it the same way.
 *
 * The whole model is drawn, through the view cache like any view;
 * `.crop()` keeps the part that matters.
 */
export class AuxiliaryViewObject extends DrawingViewObject {
  private flipped = false;
  /** What the last build made of the statement's edge: its two ends in the parent's plane, and the direction the view is seen in. */
  private resolved: { ends: [Vec2, Vec2]; sight: Vec2 } | null = null;

  constructor(sheet: SheetObject, private readonly parentView: DrawingViewObject, private readonly edge: ViewPoint[], private readonly scene: Scene) {
    super(sheet, { kind: 'auxiliary', parent: parentView });
    if (edge.length !== 1 && edge.length !== 2) {
      this.reject("auxiliaryView(): takes the parent view and a straight edge of it — a reference, e.g. auxiliaryView(front, front.feature('Body').sideFaces(3)), or two points, each [x, y] in the parent's plane or a reference.");
    } else if (edge.length === 1 && edge[0].kind !== 'reference') {
      this.reject("auxiliaryView(): one point is no edge — give a reference to something straight in the parent, or two points.");
    }
  }

  /**
   * Looks the other way. A view folded about a referenced edge looks at
   * the model from outside — from the side of the edge away from the
   * middle of the parent — and one folded about two points looks to the
   * left of the line from the first to the second; flipped, each looks from
   * the other side and sits on the other side of its parent.
   */
  flip(on: boolean = true): this {
    if (typeof on !== 'boolean') {
      return this.reject("auxiliaryView(): .flip() takes true or false.");
    }
    this.flipped = on;
    return this;
  }

  protected override resolvedFrame(): ViewFrame {
    this.resolved = null;
    const parent = this.parentPlaced();
    let ends: [Vec2, Vec2];
    let sight: Vec2;
    const square = (a: Vec2, b: Vec2): Vec2 => {
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (!(length > SAME_POINT)) {
        throw new BuildError("auxiliaryView(): the two points of the edge are the same point.", "Give two different points of the parent view.");
      }
      return { x: -(b.y - a.y) / length + 0, y: (b.x - a.x) / length + 0 };
    };
    if (this.edge.length === 2) {
      const [a, b] = this.edge.map((point) => ViewLabels.resolve(this.scene, point, this.parentView, parent, 'auxiliaryView()'));
      ends = [a, b];
      sight = square(a, b);
    } else {
      const reference = (this.edge[0] as Extract<ViewPoint, { kind: 'reference' }>).reference;
      if (reference.view !== this.parentView) {
        throw new BuildError(
          "auxiliaryView(): a reference names geometry of the parent view — it was made from another view.",
          "Write it from the view this one is folded from, e.g. auxiliaryView(front, front.feature('Body').sideFaces(3)).",
        );
      }
      const anchor = DimensionAnchors.of(this.scene, reference, parent);
      if (anchor.kind !== 'line') {
        throw new BuildError(
          `auxiliaryView(): ${reference.describe()} is ${anchor.kind === 'point' ? 'one point' : 'a cylinder seen from the side'} in the parent view — an auxiliary view is folded about something straight there.`,
          "Name a straight edge, or a flat face the parent sees edge-on, or give two points.",
        );
      }
      ends = [anchor.a, anchor.b];
      sight = square(anchor.a, anchor.b);
      // From outside: the viewer stands on the side of the edge away from the middle of the parent's picture, and looks back at it.
      const box = parent.drawing.bounds;
      if (box) {
        const middle: Vec2 = { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2 };
        const towards = (middle.x - anchor.a.x) * sight.x + (middle.y - anchor.a.y) * sight.y;
        if (towards < -SAME_POINT) {
          sight = { x: -sight.x + 0, y: -sight.y + 0 };
        }
      }
    }
    if (this.flipped) {
      sight = { x: -sight.x + 0, y: -sight.y + 0 };
    }
    this.resolved = { ends, sight };
    return SectionProjection.frame(parent.frame, sight);
  }

  /** Lined up with its parent square to the edge, on the side the sheet's projection puts a view seen that way: see `positionAcross`. */
  protected override resolvedPosition(drawing: Drawing2D, scale: ViewScale): Vec2 {
    return this.positionAcross(this.resolved!.sight, drawing, scale);
  }

  /** What a panel shows of the view beside the view's own values, and what it needs to write the statement again. */
  getAuxiliaryProperties(): AuxiliaryViewProperties {
    const parent = this.parentView.getPlaced();
    const built = this.getPlaced() !== null && this.resolved !== null && parent !== null;
    const pair = (point: Vec2): [number, number] => [point.x, point.y];
    return {
      parent: this.parentView.id,
      edge: this.edge.map((point) => ViewLabels.info(point)),
      flip: this.flipped,
      line: built ? { model: this.resolved!.ends.map(pair), paper: this.resolved!.ends.map((point) => pair(Sheets.toPaper(parent!, point))) } : null,
      sight: built ? pair(this.resolved!.sight) : null,
    };
  }

  /** What `auxiliaryView()` was handed after the parent, as points; null for anything that is neither a point nor a reference. */
  static read(edge: unknown[]): ViewPoint[] | null {
    const read = edge.map((value) => ViewLabels.read(value));
    return read.some((point) => point === null) ? null : (read as ViewPoint[]);
  }

  override getType(): string {
    return 'auxiliary-view';
  }

  override serialize(): Record<string, unknown> {
    return {
      parent: this.parentView.id,
      edge: this.edge.map((point) => ViewLabels.info(point)),
      ...(this.flipped ? { flip: true } : {}),
      ...(this.alignment !== null ? { aligned: this.alignment } : {}),
      ...this.serializeOwn(),
      ...this.serializePlaced(),
    };
  }
}
