import type { Drawing2D, ViewFrame } from "../../io/drawing/index.js";
import type { LengthUnit } from "../../units/units.js";

/**
 * What one projection is of: the bodies drawn, by the id of each one's
 * wrapper in the order the view hands them in; the unit their numbers are
 * in; the frame they are seen in; what the projection was asked for; and,
 * for a section view, where the bodies are cut.
 *
 * A body's id is its identity as built. A wrapper is made when a feature
 * builds and never changed afterwards, and a compare hands the same
 * wrappers on to the next render's scene for every part whose statements
 * still read the same, so an id that is still there names geometry that is
 * still the same; a part that rebuilt has new wrappers, and none of its
 * views is found again. The configuration and the parameter values a view
 * asked for need no place of their own: another variant of a part is other
 * bodies.
 */
export type ViewCacheRequest = {
  bodies: readonly string[];
  unit: LengthUnit;
  frame: ViewFrame;
  hiddenLines: boolean;
  tangentEdges: boolean;
  sources: boolean;
  lineClasses: boolean;
  /**
   * A section view: where its cut runs, as one string per distinct cut
   * (`SectionProjection.key`). Two sections seen in the same frame through
   * different points of the model are different views; a view that is no
   * section leaves it out.
   */
  cut?: string;
};

/** How much the cache keeps: the views, and the curves in all of them together. */
export type ViewCacheLimits = { views: number; entities: number };

/** What the cache did since it was made or last reset, and what it holds now. */
export type ViewCacheStats = {
  /** Views answered without projecting. */
  hits: number;
  /** Views projected: every request the cache did not hold. */
  projections: number;
  /** Views let go to stay within the limits. */
  evictions: number;
  /** Views held now. */
  views: number;
  /** Curves in the views held now. */
  entities: number;
};

/**
 * The projected views of drawings, kept across renders.
 *
 * Projecting a view is the expensive step of a drawing — seconds for an
 * assembly — and nothing a user does to a view on the sheet changes it:
 * moving it, changing its scale, its name, the way its smooth edges are
 * drawn, or adding another view beside it. A drawing renders again on every
 * such edit, and each of its views asks here first; only a view of a part
 * that rebuilt, or one seen from a new direction, is projected.
 *
 * What is kept is the drawing as `DrawingExport.fromView` made it: plain
 * data in the view's own coordinates, with no kernel handle, so it outlives
 * the scene its bodies were in. The same object is handed to every view
 * that asks for it and to every render: **do not change it** (a view that
 * needs another style takes a copy of the outer object).
 *
 * The least recently used views go first once the cache holds more than
 * `limits.views` of them or more than `limits.entities` curves; the view
 * just asked for is always kept, however large. A view of a part that
 * rebuilt is never asked for again and leaves the same way. A failed
 * projection is not kept.
 */
export class ViewCache {
  static readonly DEFAULT_LIMITS: Readonly<ViewCacheLimits> = { views: 64, entities: 150_000 };

  /** The cache every drawing scene of this engine shares. */
  static readonly shared = new ViewCache();

  /** Least recently used first. */
  private readonly held = new Map<string, Drawing2D>();
  private entities = 0;
  private hits = 0;
  private projections = 0;
  private evictions = 0;
  private limits: ViewCacheLimits;

  constructor(limits: Partial<ViewCacheLimits> = {}) {
    this.limits = { ...ViewCache.DEFAULT_LIMITS, ...limits };
  }

  /**
   * The drawing of `request`: the one held, else what `project` makes, kept
   * from now on. `projected` says which happened.
   */
  take(request: ViewCacheRequest, project: () => Drawing2D): { drawing: Drawing2D; projected: boolean } {
    const key = ViewCache.key(request);
    const held = this.held.get(key);
    if (held) {
      // Asked for again: the last to go.
      this.held.delete(key);
      this.held.set(key, held);
      this.hits++;
      return { drawing: held, projected: false };
    }
    const drawing = project();
    this.projections++;
    this.held.set(key, drawing);
    this.entities += drawing.entities.length;
    this.trim(key);
    return { drawing, projected: true };
  }

  /** Whether the view of `request` is held, without counting as a use of it. */
  has(request: ViewCacheRequest): boolean {
    return this.held.has(ViewCache.key(request));
  }

  getStats(): ViewCacheStats {
    return { hits: this.hits, projections: this.projections, evictions: this.evictions, views: this.held.size, entities: this.entities };
  }

  /** Start counting hits, projections and evictions again; what is held stays. */
  resetStats(): void {
    this.hits = 0;
    this.projections = 0;
    this.evictions = 0;
  }

  getLimits(): Readonly<ViewCacheLimits> {
    return this.limits;
  }

  /** Change how much is kept; what is over the new limits goes now. */
  setLimits(limits: Partial<ViewCacheLimits>): void {
    this.limits = { ...this.limits, ...limits };
    this.trim(null);
  }

  /** Let go of every view. */
  clear(): void {
    this.held.clear();
    this.entities = 0;
  }

  /** Drop the least recently used views until the limits hold; the view under `keep` stays. */
  private trim(keep: string | null): void {
    for (const [key, drawing] of this.held) {
      if (this.held.size <= this.limits.views && this.entities <= this.limits.entities) {
        return;
      }
      if (key === keep) {
        continue;
      }
      this.held.delete(key);
      this.entities -= drawing.entities.length;
      this.evictions++;
    }
  }

  /** One string per distinct request: every number of the frame as it is, no rounding. */
  static key(request: ViewCacheRequest): string {
    const { origin, x, y, normal } = request.frame;
    const flags = `${request.hiddenLines ? 'h' : '-'}${request.tangentEdges ? 't' : '-'}${request.sources ? 's' : '-'}${request.lineClasses ? 'c' : '-'}`;
    const key = [request.unit, flags, [...origin, ...x, ...y, ...normal].map((n) => n + 0).join(','), request.bodies.join(',')];
    return (request.cut === undefined ? key : [...key, `cut:${request.cut}`]).join('|');
  }
}
