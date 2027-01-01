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

/** The blank kept between an annotation nobody placed and what is already on the sheet, in millimetres of paper. */
export const CLEARANCE_MM = 1;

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
    this.reset();
    // Whatever stops the build from here on is about what the references name.
    this.dangling = this.getView() !== null;
    this.draw();
    this.dangling = false;
    if (this.ghostKey !== null) {
      const at = this.getView()?.getPlaced()?.at;
      AnnotationGhosts.shared.keep(this.ghostKey, this.entities, at ?? null);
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

  /** Whether two boxes come within `clearance` of each other. */
  protected static overlap(a: DrawingBounds, b: DrawingBounds, clearance = CLEARANCE_MM): boolean {
    return a.min.x < b.max.x + clearance && b.min.x < a.max.x + clearance && a.min.y < b.max.y + clearance && b.min.y < a.max.y + clearance;
  }

  /**
   * Whether `room` is free on the sheet: clear of what is written on it so
   * far, and of every view's outline — but for `within`, the view an
   * annotation may lie over because it is written inside it.
   */
  protected isFree(room: DrawingBounds, within: DrawingViewObject | null = null): boolean {
    return !this.sheet.getOccupied().some((other) => !(other.by === 'view' && other.owner === within) && AnnotationObject.overlap(room, other));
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
