import type { Curve2D, SheetEntity, Vec2 } from "../../io/drawing/index.js";

/** What an annotation last drew, and where its view's origin was on the paper then. */
type Ghost = { entities: SheetEntity[]; at: Vec2 | null };

/**
 * What each annotation of a drawing last drew, kept across renders for as
 * long as the engine runs: the memory behind a dangling row's ghost.
 *
 * An annotation is built anew on every render and draws nothing once its
 * reference breaks, and its row's id is not kept from one render to the
 * next — so neither the scene nor a page that only has the last display
 * list can say where it was. It is remembered here instead, under a key
 * that holds while the statement reads the same: the drawing's file, the
 * sheet, what the statement is and references, and its place among the
 * statements that read alike (`DrawingScene.addAnnotation`). A model edit
 * that breaks the reference leaves the key as it was, so the ghost is
 * found; writing the reference again changes the key, and the old ghost is
 * never asked for.
 *
 * Plain paper entities are kept, with where the view's origin was: a view
 * moved since takes its ghost along. A scale or a turn of the view since is
 * not followed.
 */
export class AnnotationGhosts {
  /** The store every drawing scene of this engine shares. */
  static readonly shared = new AnnotationGhosts();

  /** How many annotations are remembered before the longest-unseen are dropped. */
  static readonly LIMIT = 4000;

  private readonly ghosts = new Map<string, Ghost>();

  /** Remember what the annotation under `key` drew in this render. */
  keep(key: string, entities: readonly SheetEntity[], at: Vec2 | null): void {
    // Set again at the end: the map's order is the order of last use.
    this.ghosts.delete(key);
    this.ghosts.set(key, { entities: [...entities], at: at ? { ...at } : null });
    if (this.ghosts.size > AnnotationGhosts.LIMIT) {
      this.ghosts.delete(this.ghosts.keys().next().value!);
    }
  }

  /**
   * What the annotation under `key` last drew, as entities of the row
   * `source`, moved by as much as its view's origin moved to `at` since;
   * null when it never built.
   */
  recall(key: string, source: string, at: Vec2 | null): SheetEntity[] | null {
    const ghost = this.ghosts.get(key);
    if (!ghost || ghost.entities.length === 0) {
      return null;
    }
    const by = at && ghost.at ? { x: at.x - ghost.at.x, y: at.y - ghost.at.y } : { x: 0, y: 0 };
    return ghost.entities.map((entity) => AnnotationGhosts.moved(entity, by, source));
  }

  clear(): void {
    this.ghosts.clear();
  }

  private static moved(entity: SheetEntity, by: Vec2, source: string): SheetEntity {
    const point = (p: Vec2): Vec2 => ({ x: p.x + by.x, y: p.y + by.y });
    if (entity.kind === 'text') {
      return { ...entity, at: point(entity.at), source };
    }
    if (entity.kind === 'fill') {
      return { ...entity, outline: entity.outline.map(point), source };
    }
    if (entity.kind === 'hatch') {
      // No annotation draws one; kept whole for the type's sake.
      return { ...entity, source };
    }
    return { ...entity, curve: AnnotationGhosts.movedCurve(entity.curve, point), source };
  }

  private static movedCurve(curve: Curve2D, point: (p: Vec2) => Vec2): Curve2D {
    switch (curve.kind) {
      case 'line':
        return { ...curve, a: point(curve.a), b: point(curve.b) };
      case 'circle':
      case 'arc':
      case 'ellipse':
        return { ...curve, center: point(curve.center) };
      case 'bspline':
        return { ...curve, poles: curve.poles.map(point) };
      case 'polyline':
        return { ...curve, points: curve.points.map(point) };
    }
  }
}
