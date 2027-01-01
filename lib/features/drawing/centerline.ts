import type { Scene } from "../../rendering/scene.js";
import { CENTERLINE_LAYER, SheetStyles, Sheets } from "../../io/drawing/index.js";
import type { Vec2 } from "../../io/drawing/index.js";
import { AnnotationObject } from "./annotation.js";
import { DimensionAnchors } from "./dimension-anchors.js";
import type { DimensionAnchor } from "./dimension-anchors.js";
import { DanglingReference, ViewReference } from "./view-reference.js";
import { ViewCenterlines } from "./view-centerlines.js";
import type { ViewCenterlineSet } from "./view-centerlines.js";
import type { DrawingViewObject } from "./view.js";
import type { SheetObject } from "./sheet.js";

/** A centerline or a center mark as its row describes it. */
export type CenterlineProperties = {
  /** The row id of the view it is drawn on; null when its statement names none. */
  view: string | null;
  /** Its reference names nothing to draw it on any more: the row's `message` says why. */
  dangling: boolean;
};

/** Two directions this close to parallel (sine of the angle between them) are parallel. */
const PARALLEL = 1e-9;

/**
 * A centerline or a center mark a statement draws: `centerline(ref)`,
 * `centerline(a, b)`, `centerMark(ref)` — for what a view does not draw by
 * itself (a fillet's centre, a slot, the line of symmetry between two
 * edges), and for a view whose own are turned off. A row of the timeline
 * under its sheet.
 *
 * - `centerMark(ref)`: a circular edge or a cylindrical face seen along its
 *   axis, whole or an arc — the mark a view gives a whole cylinder.
 * - `centerline(ref)`: a cylindrical face seen from the side — a chain line
 *   along its axis, running past both ends.
 * - `centerline(a, b)`: between two references — through two points, or
 *   midway between two parallel lines, over the stretch both cover.
 *
 * A reference that names nothing, or geometry its view does not show,
 * leaves the row dangling, as a dimension's does.
 */
export class CenterlineObject extends AnnotationObject {
  protected readonly layer = CENTERLINE_LAYER;
  private references: ViewReference[] = [];
  /** Where the last build drew: each center mark, and each centerline from end to end, in paper millimetres. */
  private drawn: Pick<ViewCenterlineSet, 'marks' | 'lines'> | null = null;

  constructor(scene: Scene, sheet: SheetObject, private readonly kind: 'centerline' | 'center-mark', given: unknown[]) {
    super(scene, sheet);
    const statement = this.statement();
    if (given.length === 0 || !given.every((reference) => reference instanceof ViewReference)) {
      this.reject(kind === 'center-mark'
        ? "centerMark(): takes a reference to a circle or a cylinder of a view's model — centerMark(top.edges(edge().arc(10)))."
        : "centerline(): takes one or two references to a view's model — centerline(front.feature('Bore').internalFaces()).");
      return;
    }
    this.references = given as ViewReference[];
    const [first, second] = this.references;
    if (second && second.view !== first.view) {
      this.reject(`${statement}: both references are of one view.`);
    } else if (first.view.getSheet() !== sheet) {
      this.reject(`${statement}: the view is on another sheet — it is written on the sheet of the view it is drawn on.`);
    }
  }

  private statement(): string {
    return this.kind === 'center-mark' ? 'centerMark()' : 'centerline()';
  }

  getView(): DrawingViewObject | null {
    return this.references[0]?.view ?? null;
  }

  getProperties(): CenterlineProperties {
    return { view: this.getView()?.id ?? null, dangling: this.isDangling() };
  }

  protected reset(): void {
    this.drawn = null;
  }

  /** Where the last build drew its center mark or its centerline; null when it did not build. */
  getDrawn(): Pick<ViewCenterlineSet, 'marks' | 'lines'> | null {
    return this.drawn;
  }

  signature(): string {
    const view = this.getView();
    return `${this.statement()}|${view ? view.signature() : ''}|${this.references.map((reference) => reference.describe()).join('|')}`;
  }

  protected draw(): void {
    const placed = this.placedView(this.statement());
    const style = SheetStyles.dimension(this.sheet.getStyle());
    const set: ViewCenterlineSet = { entities: [], marks: [], lines: [] };
    const paper = (point: Vec2): Vec2 => Sheets.toPaper(placed, point);
    const [first, second] = this.references;

    if (this.kind === 'center-mark') {
      const round = DimensionAnchors.round(this.scene, first, placed);
      if (round.kind !== 'circle') {
        throw new DanglingReference(
          `${first.describe()} is a cylinder seen from the side in this view: a center mark is drawn on a circle.`,
          "Use centerline() for its axis, or a view that looks along it.",
          true,
        );
      }
      ViewCenterlines.mark(set, paper(round.center), round.radius * Sheets.factor(placed), style, this.id);
    } else if (!second) {
      const round = DimensionAnchors.round(this.scene, first, placed);
      if (round.kind !== 'silhouettes') {
        throw new DanglingReference(
          `${first.describe()} is a circle in this view: a centerline is drawn along a cylinder seen from the side.`,
          "Use centerMark() for its centre, or a view that sees it from the side.",
          true,
        );
      }
      const [[a1, b1], [a2, b2]] = round.lines;
      ViewCenterlines.line(set, paper({ x: (a1.x + a2.x) / 2, y: (a1.y + a2.y) / 2 }), paper({ x: (b1.x + b2.x) / 2, y: (b1.y + b2.y) / 2 }), style, this.id);
    } else {
      const [a, b] = [first, second].map((reference) => CenterlineObject.plain(DimensionAnchors.of(this.scene, reference, placed)));
      const [from, to] = CenterlineObject.between(a, b, [first.describe(), second.describe()]);
      ViewCenterlines.line(set, paper(from), paper(to), style, this.id);
    }

    if (set.entities.length === 0) {
      throw new DanglingReference(`${this.statement()}: what it is drawn on has no length on the sheet at this scale.`);
    }
    this.layOut(() => {
      this.entities = [...set.entities];
      set.marks.forEach((mark) => this.sheet.addCenterMark(mark));
      set.lines.forEach(([from, to]) => this.sheet.addCenterline(from, to));
      // A value keeps off a centerline; a dimension line may cross it.
      for (const entity of set.entities) {
        if (entity.kind === 'curve' && entity.curve.kind === 'line') {
          this.sheet.occupyLine(entity.curve.a, entity.curve.b, 'extension', this.getView());
        }
      }
      this.setWarnings(this.beyondSheet(this.kind === 'center-mark' ? 'center mark' : 'centerline'));
    });
    this.drawn = { marks: set.marks, lines: set.lines };
  }

  private static plain(anchor: DimensionAnchor): Exclude<DimensionAnchor, { kind: 'silhouettes' }> {
    if (anchor.kind !== 'silhouettes') {
      return anchor;
    }
    const [[a1, b1], [a2, b2]] = anchor.lines;
    return { kind: 'line', a: { x: (a1.x + a2.x) / 2, y: (a1.y + a2.y) / 2 }, b: { x: (b1.x + b2.x) / 2, y: (b1.y + b2.y) / 2 } };
  }

  /** The stretch a centerline between two anchors covers, in the view's coordinates: through two points, or midway between two parallel lines. */
  private static between(a: Exclude<DimensionAnchor, { kind: 'silhouettes' }>, b: Exclude<DimensionAnchor, { kind: 'silhouettes' }>, names: [string, string]): [Vec2, Vec2] {
    if (a.kind === 'point' && b.kind === 'point') {
      return [a.at, b.at];
    }
    if (a.kind !== 'line' || b.kind !== 'line') {
      throw new DanglingReference(
        `${names[0]} and ${names[1]} are a point and a line in this view: a centerline runs through two points, or midway between two parallel lines.`,
        "Take a point of the line with .start(), .end() or .center().",
        true,
      );
    }
    const length = Math.hypot(a.b.x - a.a.x, a.b.y - a.a.y);
    const run = { x: (a.b.x - a.a.x) / length, y: (a.b.y - a.a.y) / length };
    const other = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y);
    if (Math.abs(run.x * (b.b.y - b.a.y) - run.y * (b.b.x - b.a.x)) / other > PARALLEL) {
      throw new DanglingReference(`${names[0]} and ${names[1]} are not parallel in this view: a centerline runs midway between two parallel lines.`, undefined, true);
    }
    // Midway across, and along from the first end either line has to the last.
    const along = (point: Vec2) => (point.x - a.a.x) * run.x + (point.y - a.a.y) * run.y;
    const off = ((b.a.x - a.a.x) * -run.y + (b.a.y - a.a.y) * run.x) / 2;
    const reach = [a.a, a.b, b.a, b.b].map(along);
    const at = (t: number): Vec2 => ({ x: a.a.x + run.x * t - run.y * off, y: a.a.y + run.y * t + run.x * off });
    return [at(Math.min(...reach)), at(Math.max(...reach))];
  }

  getType(): string {
    return this.kind === 'center-mark' ? 'center-mark' : 'centerline';
  }

  override getDisplayType(): string {
    return this.kind === 'center-mark' ? 'Center mark' : 'Centerline';
  }

  serialize() {
    return { view: this.getView()?.id ?? null, references: this.references.map((reference) => reference.describe()) };
  }
}
