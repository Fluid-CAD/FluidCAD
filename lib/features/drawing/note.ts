import type { Scene } from "../../rendering/scene.js";
import { Face } from "../../common/face.js";
import { EdgeQuery } from "../../oc/edge-query.js";
import { NOTE_LAYER, SheetFrames, SheetStyles, SheetTexts, Sheets } from "../../io/drawing/index.js";
import type { DrawingBounds, SheetStyle, Vec2 } from "../../io/drawing/index.js";
import { LinearDimensions } from "../../drafting/linear-dimension.js";
import type { Vec2 as Pair } from "../../drafting/vec2.js";
import { withUnit } from "../../units/registry.js";
import { anchorFromShape } from "../shape-anchor.js";
import { AnnotationObject } from "./annotation.js";
import { DimensionAnchors } from "./dimension-anchors.js";
import { DanglingReference, ViewReference, ViewReferences } from "./view-reference.js";
import type { DrawingViewObject, PlacedView } from "./view.js";
import type { SheetObject } from "./sheet.js";
import { Placements } from "../../drafting/placement.js";

/** A note as its row describes it. */
export type NoteProperties = {
  /** The row id of the view its leader points into; null for a note without a leader. */
  view: string | null;
  /** What the note says, its lines parted by a line feed. */
  text: string;
  /** Where the note's first line starts, on its baseline, in paper millimetres: what `.at(x, y)` says, else where it was put; null for a note that did not build. */
  at: [number, number] | null;
  leader: boolean;
  /** Its leader's reference names nothing to point at any more: the row's `message` says why. */
  dangling: boolean;
  /** Which of the values the note's own statement set. */
  own: { at: boolean };
};

/** What a leader points at, in its view's coordinates. */
type LeaderTarget =
  /** One place: an arrowhead on it. */
  | { kind: 'point'; at: Vec2 }
  /** A circle: an arrowhead on its rim, from wherever the note is. */
  | { kind: 'circle'; center: Vec2; radius: number }
  /** A straight line, or a cylinder's two outline lines: an arrowhead on the middle of the nearest. */
  | { kind: 'lines'; lines: [Vec2, Vec2][] }
  /** A face seen from the front: a dot on it. */
  | { kind: 'surface'; at: Vec2 };

/** From one baseline of a note to the next, in heights of its capitals. */
const LINE_PITCH = 1.6;
/** How far inside the corner of its sheet's frame a note nobody placed starts, in millimetres of paper. */
const CORNER_INSET_MM = 10;
/** The bearings a leader nobody placed is tried at, in degrees: never level, never upright. */
const BEARINGS = [60, 120, -60, -120, 30, 150, -30, -150];
/** The dot a leader ends in on a surface, across, in widths of an arrowhead. */
const DOT_WIDTHS = 1.5;
/** How many corners the dot is drawn with. */
const DOT_CORNERS = 16;
/** How many rows out from its view a note nobody placed is tried at along each bearing. */
const NOTE_ROWS = 3;

/**
 * A note on a sheet: `note('BREAK ALL EDGES')`, with `.at(x, y)` to place
 * it and `.leader(ref)` to point it at geometry of a view. A row of the
 * timeline under its sheet.
 *
 * Its text is set in the height of a dimension's value, one sheet text per
 * line. A leader runs from the text — from the start of its first line, or
 * the end of its last, whichever faces what it points at — through a short
 * level landing to the referenced place: an arrowhead on a point, on the
 * middle of a line, or on the rim of a circle; a dot on a face seen from
 * the front.
 *
 * A note without a leader always builds. One whose leader's reference
 * names nothing, or geometry its view does not show, is dangling, as a
 * dimension is, and draws nothing.
 */
export class NoteObject extends AnnotationObject {
  protected readonly layer = NOTE_LAYER;
  private readonly lines: string[];
  private position: Vec2 | null = null;
  private reference: ViewReference | null = null;
  private placedAt: Vec2 | null = null;

  constructor(scene: Scene, sheet: SheetObject, text: unknown) {
    super(scene, sheet);
    if (typeof text !== 'string' || text.trim().length === 0) {
      this.lines = [];
      this.reject("note(): takes the text to write — note('BREAK ALL EDGES'), with a line feed between lines.");
      return;
    }
    this.lines = text.split(/\r?\n/);
  }

  /**
   * Places the note: where its first line starts, on its baseline, in
   * paper millimetres from the sheet's bottom-left corner, Y up. Further
   * lines follow below. Without it a note with a leader is put outside the
   * view it points into, clear of what is written there; one without, in
   * the top-left corner of the sheet's frame.
   */
  at(x: number, y: number): this {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return this.reject("note(): .at(x, y) takes two numbers of millimetres on the sheet.");
    }
    this.position = { x, y };
    return this;
  }

  /**
   * Points the note at geometry of a view: a point of it (`.center()`,
   * `.start()`, `.end()`), an edge, a circle or a hole, a face.
   *
   *     note('4× M5').leader(top.feature('Bore').internalFaces());
   */
  leader(reference: ViewReference): this {
    if (!(reference instanceof ViewReference)) {
      return this.reject("note(): .leader() takes a reference to a view's model — note('DRILL').leader(top.feature('Bore').internalFaces()).");
    }
    if (reference.view.getSheet() !== this.sheet) {
      return this.reject("note(): the leader's view is on another sheet — a note is written on the sheet of the view it points into.");
    }
    this.reference = reference;
    return this;
  }

  getView(): DrawingViewObject | null {
    return this.reference?.view ?? null;
  }

  getProperties(): NoteProperties {
    const at = this.placedAt ?? this.position;
    return {
      view: this.getView()?.id ?? null,
      text: this.lines.join('\n'),
      at: at ? [at.x, at.y] : null,
      leader: this.reference !== null,
      dangling: this.isDangling(),
      own: { at: this.position !== null },
    };
  }

  protected reset(): void {
    this.placedAt = null;
  }

  /** A note with no leader starts where `.at()` says or in its sheet's corner: only one with a leader and no `.at()` is the sheet's to place. */
  override isPlacedByUser(): boolean {
    return this.position !== null || this.reference === null;
  }

  signature(): string {
    const view = this.getView();
    return `note()|${view ? view.signature() : ''}|${this.reference?.describe() ?? ''}|${this.lines.join('\n')}`;
  }

  protected draw(): void {
    const style = this.sheet.getStyle();
    const dimension = SheetStyles.dimension(style);
    const height = dimension.textHeight;
    const pitch = height * LINE_PITCH;
    const widths = this.lines.map((text) => SheetTexts.measure({ text, height }, style).width);
    const width = Math.max(...widths);
    const count = this.lines.length;
    /** The box the note's lines fill when the first starts at `at`. */
    const block = (at: Vec2): DrawingBounds => ({ min: { x: at.x, y: at.y - (count - 1) * pitch }, max: { x: at.x + width, y: at.y + height } });
    const write = (at: Vec2): void => {
      this.lines.forEach((text, index) => {
        if (text.trim().length > 0) {
          this.entities.push(this.text({ text, at: [at.x, at.y - index * pitch], height, align: 'left', valign: 'baseline' }));
        }
      });
      this.placedAt = at;
      this.sheet.occupy(block(at), 'text', this.getView());
    };

    if (!this.reference) {
      const frame = SheetFrames.frame(this.sheet.getSize(), this.sheet.getStandard());
      this.layOut(() => {
        write(this.position ?? { x: frame.min.x + CORNER_INSET_MM, y: frame.max.y - CORNER_INSET_MM - height });
        this.setWarnings(this.beyondSheet('note'));
      });
      return;
    }

    const placed = this.placedView("note()");
    const target = this.target(placed, this.reference);
    const paper = (point: Vec2): Vec2 => Sheets.toPaper(placed, point);
    const factor = Sheets.factor(placed);
    const reach = dimension.leaderLanding + dimension.textGap;
    /** Where the first line starts for a note whose landing starts at `elbow`, its text on `side` of it. */
    const beside = (elbow: Vec2, side: 1 | -1): Vec2 => (side > 0
      ? { x: elbow.x + reach, y: elbow.y - height / 2 }
      : { x: elbow.x - reach - width, y: elbow.y - height / 2 + (count - 1) * pitch });

    const toward = paper(NoteObject.middle(target));
    /** The note with its first line starting at `at`: the leader leaves the start of the first line, or the end of the last — the side that faces what it points at. */
    const shaped = (at: Vec2) => {
      const side: 1 | -1 = toward.x <= at.x + width / 2 ? 1 : -1;
      const level = side > 0 ? at.y + height / 2 : at.y - (count - 1) * pitch + height / 2;
      const inner: Pair = side > 0 ? [at.x - dimension.textGap, level] : [at.x + width + dimension.textGap, level];
      const elbow: Pair = [inner[0] - side * dimension.leaderLanding, level];
      const tip = AnnotationObject.pair(NoteObject.tip(target, { x: elbow[0], y: elbow[1] }, paper, factor));
      return { at, inner, elbow, tip };
    };

    this.layOut(() => {
      const { at, inner, elbow, tip } = this.position ? shaped(this.position) : this.placed(placed, toward, dimension.offset, dimension.spacing, beside, block, shaped);
      write(at);
      this.entities.push(this.line(elbow, inner));
      this.occupyStroke(elbow, inner, 'line');
      const length = Math.hypot(tip[0] - elbow[0], tip[1] - elbow[1]);
      if (length > 1e-9) {
        this.entities.push(this.line(tip, elbow));
        this.occupyStroke(tip, elbow, 'line');
        if (target.kind === 'surface') {
          const radius = (dimension.arrowWidth * DOT_WIDTHS) / 2;
          this.entities.push(this.fill(Array.from({ length: DOT_CORNERS }, (_, index): Pair => {
            const angle = (index / DOT_CORNERS) * 2 * Math.PI;
            return [tip[0] + Math.cos(angle) * radius, tip[1] + Math.sin(angle) * radius];
          })));
        } else {
          this.entities.push(this.fill(LinearDimensions.arrowhead(tip, [(tip[0] - elbow[0]) / length, (tip[1] - elbow[1]) / length], dimension)));
        }
      }
      this.setWarnings(this.beyondSheet('note'));
    });
  }

  /**
   * Where a note nobody placed starts: beside a landing just outside the
   * view, out from `toward` along the slanting bearing that leaves the
   * view's outline soonest and finds the paper free — the text clear of
   * everything, the leader crossing no text and no other view. Where no
   * bearing is free there, a row further out, and another; with none at
   * all, the place that runs into least.
   */
  private placed<T extends { at: Vec2; elbow: Pair; tip: Pair }>(
    placed: PlacedView,
    toward: Vec2,
    offset: number,
    spacing: number,
    beside: (elbow: Vec2, side: 1 | -1) => Vec2,
    block: (at: Vec2) => DrawingBounds,
    shaped: (at: Vec2) => T,
  ): T {
    const box = placed.bounds ?? { min: toward, max: toward };
    const exit = (from: number, d: number, low: number, high: number) => (Math.abs(d) < 1e-9 ? Infinity : ((d > 0 ? high : low) - from) / d);
    const ways = BEARINGS.map((degrees) => {
      const angle = (degrees * Math.PI) / 180;
      const dir = { x: Math.cos(angle), y: Math.sin(angle) };
      return { dir, out: Math.max(Math.min(exit(toward.x, dir.x, box.min.x, box.max.x), exit(toward.y, dir.y, box.min.y, box.max.y)), 0) };
    }).sort((a, b) => a.out - b.out);
    const places = Array.from({ length: NOTE_ROWS }, (_, row) => ways.map((way) => ({ ...way, row }))).flat();
    const tried = new Map<(typeof places)[number], T>();
    const { candidate: place } = Placements.choose(places, (place) => {
      const reach = place.out + offset + place.row * spacing;
      const candidate = shaped(beside({ x: toward.x + place.dir.x * reach, y: toward.y + place.dir.y * reach }, place.dir.x >= 0 ? 1 : -1));
      tried.set(place, candidate);
      return this.conflictsOf({
        texts: [block(candidate.at)],
        leaders: [[AnnotationObject.point(candidate.tip), AnnotationObject.point(candidate.elbow)]],
      });
    });
    return tried.get(place)!;
  }

  /** What the leader's reference is in its view; throws a {@link DanglingReference} when it names nothing the view shows. */
  private target(placed: PlacedView, reference: ViewReference): LeaderTarget {
    const unsuitable = (error: unknown): boolean => error instanceof DanglingReference && error.unsuitable;
    if (!reference.snap) {
      try {
        const round = DimensionAnchors.round(this.scene, reference, placed);
        return round.kind === 'circle' ? { kind: 'circle', center: round.center, radius: round.radius } : { kind: 'lines', lines: round.lines };
      } catch (error) {
        if (!unsuitable(error)) {
          throw error;
        }
      }
    }
    try {
      const anchor = DimensionAnchors.of(this.scene, reference, placed);
      if (anchor.kind === 'point') {
        return { kind: 'point', at: anchor.at };
      }
      return { kind: 'lines', lines: anchor.kind === 'line' ? [[anchor.a, anchor.b]] : anchor.lines };
    } catch (error) {
      if (!unsuitable(error)) {
        throw error;
      }
    }
    // Neither a point, a line nor a circle of the view: a face seen from the front, or an edge seen as a curve.
    const [shape] = ViewReferences.resolve(this.scene, reference);
    return withUnit(placed.drawing.unit, () => {
      if (!DimensionAnchors.isShown(placed, shape)) {
        throw new DanglingReference(`${reference.describe()} is not visible in this view.`, "Point the note at it in a view that draws it.");
      }
      if (shape instanceof Face) {
        return { kind: 'surface', at: DimensionAnchors.seen(placed, anchorFromShape(shape, { kind: 'center' }).origin) };
      }
      const { first, last } = EdgeQuery.getEdgeCurveParams(shape);
      return { kind: 'point', at: DimensionAnchors.seen(placed, EdgeQuery.sampleEdgeCurvePoint(shape, (first + last) / 2)) };
    });
  }

  /** The middle of what a leader points at, in its view's coordinates: where a note is placed from. */
  private static middle(target: LeaderTarget): Vec2 {
    switch (target.kind) {
      case 'point':
      case 'surface':
        return target.at;
      case 'circle':
        return target.center;
      case 'lines': {
        const [a, b] = target.lines[0];
        return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      }
    }
  }

  /** Where the leader from `elbow` ends, on the paper. */
  private static tip(target: LeaderTarget, elbow: Vec2, paper: (point: Vec2) => Vec2, factor: number): Vec2 {
    switch (target.kind) {
      case 'point':
      case 'surface':
        return paper(target.at);
      case 'circle': {
        const centre = paper(target.center);
        const away = Math.hypot(elbow.x - centre.x, elbow.y - centre.y);
        const radius = target.radius * factor;
        return away > 1e-9 ? { x: centre.x + ((elbow.x - centre.x) / away) * radius, y: centre.y + ((elbow.y - centre.y) / away) * radius } : centre;
      }
      case 'lines': {
        const middles = target.lines.map(([a, b]) => paper({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }));
        return middles.reduce((nearest, middle) =>
          (Math.hypot(middle.x - elbow.x, middle.y - elbow.y) < Math.hypot(nearest.x - elbow.x, nearest.y - elbow.y) ? middle : nearest));
      }
    }
  }

  getType(): string {
    return 'note';
  }

  serialize() {
    return {
      text: this.lines.join('\n'),
      view: this.getView()?.id ?? null,
      ...(this.reference ? { leader: this.reference.describe() } : {}),
      ...(this.position ? { at: [this.position.x, this.position.y] } : {}),
    };
  }
}
