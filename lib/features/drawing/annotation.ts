import { SceneObject } from "../../common/scene-object.js";
import type { Scene } from "../../rendering/scene.js";
import { SheetTexts } from "../../io/drawing/index.js";
import type { Curve2D, DrawingBounds, SheetEntity, SheetStyle, SheetText, Vec2 } from "../../io/drawing/index.js";
import type { Vec2 as Pair } from "../../drafting/vec2.js";
import type { ArcStretch } from "../../drafting/dimension-label.js";
import { AnnotationGhosts } from "./annotation-ghosts.js";
import { DanglingReference } from "./view-reference.js";
import type { DrawingViewObject, PlacedView } from "./view.js";
import type { SheetObject } from "./sheet.js";
import { Placements } from "../../drafting/placement.js";
import type { Probe } from "../../drafting/placement.js";

/** What a leader crossing a line costs beside a conflict: it only tells free places apart. */
const LEADER_CROSSING = 0.01;

/**
 * Something written on a sheet about a view's model: a dimension, a
 * centerline or a center mark, a note. A row of the timeline under its
 * sheet.
 *
 * Its build reads the geometry its references name in the finished part and
 * lays the annotation out in paper millimetres: the result is a handful of
 * sheet entities — lines, arcs, arrowheads, text — which the scene puts on
 * the sheet (`getEntities`). Nothing of the part is touched.
 *
 * A reference that names nothing, or geometry its view does not show, is
 * the row's build error and marks the annotation dangling; the rest of the
 * drawing still renders. What it last drew in this session is kept
 * (`AnnotationGhosts`), so a dangling row can still say where it was
 * (`getGhost`). A statement that got its own writing wrong is refused where
 * it is written, and is not dangling.
 */
export abstract class AnnotationObject extends SceneObject {
  protected entities: SheetEntity[] = [];
  private dangling = false;
  private ghostKey: string | null = null;
  /**
   * The layout the last build ended with, to be run again by the placement
   * pass: everything after the references were read — where the
   * annotation goes on the sheet as it is then, and what it draws there.
   * Null when the build failed.
   */
  private layout: (() => void) | null = null;

  constructor(protected readonly scene: Scene, protected readonly sheet: SheetObject) {
    super();
  }

  /** The layer the annotation's entities are on. */
  protected abstract readonly layer: string;

  /** The view whose model the annotation is written about; null for one that names none. */
  abstract getView(): DrawingViewObject | null;

  /**
   * Lays the annotation out and fills `entities`. Whatever it throws is
   * about what the references name — the statement itself was read — and
   * leaves the row dangling.
   */
  protected abstract draw(): void;

  /** Forget what the build before left: called before every {@link draw}. */
  protected abstract reset(): void;

  /**
   * What tells this statement from the others of its sheet, as long as it
   * reads the same: its kind and what it references. Part of the key its
   * last drawing is remembered under.
   */
  abstract signature(): string;

  build(): void {
    this.entities = [];
    this.layout = null;
    this.reset();
    // Whatever stops the build from here on is about what the references name.
    this.dangling = this.getView() !== null;
    this.draw();
    this.dangling = false;
    this.remember();
  }

  /** Keep what the annotation drew, for the day its reference dangles. */
  private remember(): void {
    if (this.ghostKey !== null) {
      const at = this.getView()?.getPlaced()?.at;
      AnnotationGhosts.shared.keep(this.ghostKey, this.entities, at ?? null);
    }
  }

  /**
   * Run `lay` — the annotation's layout, which fills `entities` and notes
   * what it takes of the paper — and keep it for the placement pass to run
   * again. What {@link draw} ends with, once the references are read.
   */
  protected layOut(lay: () => void): void {
    lay();
    this.layout = lay;
  }

  /**
   * Whether the statement itself says where the annotation is
   * (`.labelAt()`, `.at()`), or leaves it no choice (a centerline). Such a
   * one stays exactly where it is and is laid out first by the placement
   * pass: what nobody placed keeps clear of it.
   */
  isPlacedByUser(): boolean {
    return true;
  }

  /**
   * For the order automatic dimension lines are placed in: the length of
   * the span on the paper, so that a shorter dimension takes the row nearer
   * its view and no extension line crosses a dimension line. Null for what
   * is not a dimension line between two extension lines.
   */
  placementSpan(): number | null {
    return null;
  }

  /**
   * The placement pass: lay the annotation out again against the sheet as
   * it is now. Nothing for one that did not build; and should the layout
   * fail where the build's did not, what the build drew stays.
   */
  settle(): void {
    if (this.layout === null || this.getError() !== null) {
      return;
    }
    const kept = this.entities;
    try {
      this.entities = [];
      this.layout();
      this.remember();
    } catch {
      this.entities = kept;
    }
  }

  /** Refuse the statement with `message` unless something already did: the first reason is the one shown. */
  protected reject(message: string): this {
    if (this.getRefusal() === null) {
      this.refuse(message);
    }
    return this;
  }

  getSheet(): SheetObject {
    return this.sheet;
  }

  /** What the annotation draws, in paper millimetres; nothing for one that did not build. */
  getEntities(): readonly SheetEntity[] {
    return this.entities;
  }

  /** Whether the last build failed on what the references name rather than on the statement itself. */
  isDangling(): boolean {
    return this.dangling;
  }

  /** The key the annotation's last drawing is remembered under: the scene's to give, once per statement. */
  setGhostKey(key: string): void {
    this.ghostKey = key;
  }

  /**
   * What a dangling annotation drew the last time it built in this session,
   * moved along with its view: where it was, for a page to show until the
   * reference is written again. Null for one that is not dangling, and for
   * one that never built.
   */
  getGhost(): SheetEntity[] | null {
    if (!this.dangling || this.ghostKey === null) {
      return null;
    }
    return AnnotationGhosts.shared.recall(this.ghostKey, this.id, this.getView()?.getPlaced()?.at ?? null);
  }

  /** The view the annotation is written about as its build placed it; throws, leaving the row dangling, when it did not build. */
  protected placedView(statement: string): PlacedView {
    const placed = this.getView()?.getPlaced();
    if (!placed) {
      throw new DanglingReference(`${statement}: the view it is written about did not build.`, "Fix the view's row first.");
    }
    return placed;
  }

  protected static point(pair: Pair): Vec2 {
    return { x: pair[0], y: pair[1] };
  }

  protected static pair(point: Vec2): Pair {
    return [point.x, point.y];
  }

  /** A narrow line of the annotation. */
  protected line(a: Pair, b: Pair, lineType?: 'chain'): SheetEntity {
    return this.curve({ kind: 'line', a: AnnotationObject.point(a), b: AnnotationObject.point(b) }, lineType);
  }

  /** A narrow stretch of arc of the annotation. */
  protected arc(stretch: ArcStretch): SheetEntity {
    // A drawing's arc runs counter-clockwise from a start within the first turn.
    const turn = 2 * Math.PI;
    const from = stretch.sweep >= 0 ? stretch.a0 : stretch.a0 + stretch.sweep;
    const start = ((from % turn) + turn) % turn;
    return this.curve({ kind: 'arc', center: AnnotationObject.point(stretch.center), radius: stretch.radius, start, end: start + Math.abs(stretch.sweep) });
  }

  protected curve(curve: Curve2D, lineType?: 'chain'): SheetEntity {
    return { kind: 'curve', layer: this.layer, width: 'narrow', ...(lineType ? { lineType } : {}), curve, source: this.id };
  }

  /** A filled shape of the annotation: an arrowhead, a leader's dot. */
  protected fill(outline: Pair[]): SheetEntity {
    return { kind: 'fill', layer: this.layer, outline: outline.map(AnnotationObject.point), source: this.id };
  }

  /** One line of text of the annotation. */
  protected text(text: Omit<SheetText, 'kind' | 'layer' | 'source' | 'at'> & { at: Pair }): SheetText {
    const { at, rotation, ...rest } = text;
    return { kind: 'text', layer: this.layer, ...rest, at: AnnotationObject.point(at), ...(rotation ? { rotation } : {}), source: this.id };
  }

  /** The box of the paper a text fills. */
  protected static textRoom(text: SheetText, style: SheetStyle): DrawingBounds {
    return AnnotationObject.boxOf(SheetTexts.box(text, style));
  }

  protected static boxOf(points: Vec2[]): DrawingBounds {
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    return { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } };
  }

  /**
   * How many things on the sheet a place for the annotation runs into
   * (`Placements.conflicts`): its text against everything — its own
   * view's outline too —, its leader against text and other views. Zero
   * for a free place. A leader that crosses a line on the sheet — a
   * dimension line, another leader, a cutting line — costs a hundredth of a
   * conflict: of two free places the one whose leader crosses fewer is
   * taken, and a free place is never given up for a taken one.
   */
  protected conflictsOf(probe: Probe): number {
    const taken = this.sheet.getOccupied();
    return Placements.conflicts(probe, taken, { own: this.getView(), paper: this.sheet.getFrameBox() }) + LEADER_CROSSING * Placements.crossings(probe.leaders ?? [], taken);
  }

  /** Note a stroke of the annotation as taken: a `'line'` text and other lines keep off, or an `'extension'` only text does. */
  protected occupyStroke(a: Pair, b: Pair, by: 'line' | 'extension'): void {
    this.sheet.occupyLine(AnnotationObject.point(a), AnnotationObject.point(b), by, this.getView());
  }

  /** Warns when anything drawn reaches beyond the sheet's paper. */
  protected beyondSheet(what: string): string[] {
    const size = this.sheet.getSize();
    const outside = (point: Vec2) => point.x < 0 || point.y < 0 || point.x > size.width || point.y > size.height;
    const reaches = this.entities.some((entity) => {
      if (entity.kind === 'text') {
        return outside(entity.at);
      }
      if (entity.kind === 'fill') {
        return entity.outline.some(outside);
      }
      return entity.kind === 'curve' && entity.curve.kind === 'line' && (outside(entity.curve.a) || outside(entity.curve.b));
    });
    return reaches ? [`The ${what} reaches beyond the edge of its sheet.`] : [];
  }

  /** An annotation is never taken over from the render before: its build is a read of the part and a layout, and both are cheap. */
  override compareTo(_other: SceneObject): boolean {
    return false;
  }
}
