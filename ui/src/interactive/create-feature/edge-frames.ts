import type { FeatureScalarValue, FlangeEdgeRef } from '../../api';
import type { SubSelection } from '../../types';
import type { FlangeSpan } from './flange-placement';

/** A point or a direction of the model, as `[x, y, z]`. */
type Triple = [number, number, number];

/**
 * An edge a flange grows from as its preview read it, for what is drawn on
 * the model along it: where the edge starts (`origin`, on the side the
 * flange bends to), its direction from start to end (`along`), the
 * directions out of the wall (`outward`) and of the bend (`up`), all unit
 * vectors, and the flange's run along the edge ({@link FlangeSpan}).
 */
export type FlangeEdgeFrame = FlangeSpan & { origin: Triple; along: Triple; outward: Triple; up: Triple };

/**
 * The edges of a dialog that grows sheet from edges — a flange, a contour
 * flange — as its previews read them: the edges a preview was asked about,
 * the frames its answer carried once it is drawn, and which of them is on
 * show — the picked edge the pointer last rested on, the first one until
 * then. Whatever draws the distances on the model reads {@link current} and
 * hears {@link onChange}; the dialog moves the span on show ahead of the
 * next preview with {@link moveSpan}.
 */
export class EdgeFrames {
  /** The frame on show changed, or there is none (`null`). */
  onChange?: (frame: FlangeEdgeFrame | null) => void;

  /** The edges the last preview asked about, in the order its answer lists their frames. */
  private requested: FlangeEdgeRef[] = [];
  /** What the preview being answered read of the edges, until it is drawn. */
  private answered: { edges: FlangeEdgeRef[]; frames: FlangeEdgeFrame[] } | null = null;
  /** The edges as the preview on show read them, the one on show's span moved on by what the dialog wrote since; null with no preview on show. */
  private frames: { edges: FlangeEdgeRef[]; frames: FlangeEdgeFrame[] } | null = null;
  /** The picked edge the pointer last rested on: its frame is the one on show. */
  private shown: FlangeEdgeRef | null = null;

  /** A preview is asked about `edges`. */
  asked(edges: FlangeEdgeRef[]): void {
    this.requested = edges;
  }

  /** What the preview's answer carries of the edges it was asked about. */
  answer(derived: Record<string, FeatureScalarValue> | undefined): void {
    const frames = EdgeFrames.framesOf(derived);
    this.answered = frames ? { edges: this.requested, frames } : null;
  }

  /** The preview was drawn (`solids`) or cleared (null): the frames follow what is on show. */
  drawn(solids: unknown[] | null): void {
    const frames = solids ? this.answered : null;
    this.answered = null;
    if (frames !== null || this.frames !== null) {
      this.frames = frames;
      this.onChange?.(this.current());
    }
  }

  /** The edge on show, with the run along it; null while no preview is on show. */
  current(): FlangeEdgeFrame | null {
    return this.frames?.frames[this.shownIndex()] ?? null;
  }

  /** Put the distances of the edge at `shapeId`/`sub` on show, when it is one the preview on show read. */
  showEdgeAt(shapeId: string | null, sub: SubSelection): void {
    if (!shapeId || (sub?.type !== 'edge' && sub?.type !== 'face') || !this.frames) {
      return;
    }
    const hovered: FlangeEdgeRef = { kind: sub.type, shapeId, index: sub.index };
    const at = this.frames.edges.findIndex(edge => EdgeFrames.sameEdge(edge, hovered));
    if (at < 0 || at === this.shownIndex()) {
      return;
    }
    this.shown = hovered;
    this.onChange?.(this.current());
  }

  /**
   * The span of the edge on show moves to `span` at once, so that the next
   * change measures from where this one left the flange and not from a
   * preview still to be answered; the other edges' follow with that preview.
   */
  moveSpan(span: FlangeSpan): void {
    if (!this.frames) {
      return;
    }
    const at = this.shownIndex();
    const frames = this.frames.frames.map((frame, index) => index === at ? { ...frame, ...span } : frame);
    this.frames = { ...this.frames, frames };
    this.onChange?.(this.current());
  }

  /** Where the edge on show stands among the edges the preview on show read. */
  private shownIndex(): number {
    const shown = this.shown;
    const at = shown && this.frames ? this.frames.edges.findIndex(edge => EdgeFrames.sameEdge(edge, shown)) : -1;
    return at < 0 ? 0 : at;
  }

  private static sameEdge(a: FlangeEdgeRef, b: FlangeEdgeRef): boolean {
    return a.kind === b.kind && a.shapeId === b.shapeId && a.index === b.index;
  }

  /**
   * The frames a preview's answer carries, one per edge in the request's
   * order — `frame<i>.…` for each of its `edgeCount` — when it carries all
   * of them; an answer without `edgeCount` carries the one, unprefixed.
   */
  static framesOf(derived: Record<string, FeatureScalarValue> | undefined): FlangeEdgeFrame[] | null {
    const count = derived?.edgeCount;
    if (typeof count !== 'number') {
      const single = EdgeFrames.frameOf(derived, '');
      return single ? [single] : null;
    }
    const frames: FlangeEdgeFrame[] = [];
    for (let at = 0; at < count; at++) {
      const frame = EdgeFrames.frameOf(derived, `frame${at}.`);
      if (!frame) {
        return null;
      }
      frames.push(frame);
    }
    return frames.length > 0 ? frames : null;
  }

  /** The frame a preview's answer carries under `prefix`, when it carries all of it. */
  private static frameOf(derived: Record<string, FeatureScalarValue> | undefined, prefix: string): FlangeEdgeFrame | null {
    const number = (key: string): number | null => {
      const value = derived?.[`${prefix}${key}`];
      return typeof value === 'number' && Number.isFinite(value) ? value : null;
    };
    const triple = (name: string): Triple | null => {
      const [x, y, z] = [number(`${name}X`), number(`${name}Y`), number(`${name}Z`)];
      return x === null || y === null || z === null ? null : [x, y, z];
    };
    const [origin, along, outward, up] = [triple('origin'), triple('along'), triple('outward'), triple('up')];
    const [edgeLength, spanStart, spanLength] = [number('edgeLength'), number('spanStart'), number('spanLength')];
    if (!origin || !along || !outward || !up || edgeLength === null || spanStart === null || spanLength === null) {
      return null;
    }
    return { origin, along, outward, up, edgeLength, spanStart, spanLength };
  }
}
