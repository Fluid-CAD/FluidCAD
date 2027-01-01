import type { Scene } from "../../rendering/scene.js";
import { BuildError } from "../../common/build-error.js";
import type { DrawingStandard, Vec2, ViewScale } from "../../io/drawing/index.js";
import { DanglingReference, ViewReference } from "./view-reference.js";
import { DimensionAnchors } from "./dimension-anchors.js";
import type { DrawingViewObject, PlacedView } from "./view.js";

/** The letters a section or a detail is not named with by itself: each reads as a digit or as another letter. */
const SKIPPED = new Set(['I', 'O', 'Q']);

/**
 * A point of a view as a section's `.through()` and a detail's `.circle()`
 * take it: two numbers in the view's plane, or a reference that stands for
 * one.
 */
export type ViewPoint = { kind: 'point'; at: Vec2 } | { kind: 'reference'; reference: ViewReference };

/** A {@link ViewPoint} as a row tells it: the numbers, or the reference as its statement writes it after the view. */
export type ViewPointInfo = { kind: 'point'; at: [number, number] } | { kind: 'reference'; reference: string };

/** Whoever hands out the letters of a drawing's section and detail views: its scene. */
export interface ViewLetters {
  /** The letter `view` is named with: its own `.label()`, else the next one no view of the drawing has. */
  letterOf(view: DrawingViewObject): string;
}

/** The letters and labels of section and detail views, and the points their statements name. */
export class ViewLabels {
  /**
   * The letters of the views that state none, in the order the views are
   * written: `A`, `B`, … without `I`, `O` and `Q` and without any letter a
   * view of the drawing states itself; after `Z`, `AA`, `AB`, ….
   * `stated` holds each view's own label, or null.
   */
  static assign(stated: readonly (string | null)[]): string[] {
    const taken = new Set(stated.filter((label): label is string => label !== null));
    let next = 0;
    const letter = (index: number): string => {
      const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').filter((candidate) => !SKIPPED.has(candidate));
      const last = letters[index % letters.length];
      return index < letters.length ? last : letter(Math.floor(index / letters.length) - 1) + last;
    };
    return stated.map((label) => {
      if (label !== null) {
        return label;
      }
      let candidate = letter(next++);
      while (taken.has(candidate)) {
        candidate = letter(next++);
      }
      taken.add(candidate);
      return candidate;
    });
  }

  /** A scale as a label states it: `2 : 1`. */
  static scale(scale: ViewScale): string {
    return `${scale.paper} : ${scale.model}`;
  }

  /**
   * The label under a section view: `A–A`, or `SECTION A–A` on an American
   * sheet; with `scale` — given when it is not the sheet's — `A–A (1 : 2)`
   * or `SECTION A–A  SCALE 1 : 2`.
   */
  static section(letter: string, standard: DrawingStandard, scale: ViewScale | null): string {
    const name = `${letter}–${letter}`;
    if (standard === 'asme') {
      return `SECTION ${name}${scale ? `  SCALE ${ViewLabels.scale(scale)}` : ''}`;
    }
    return `${name}${scale ? ` (${ViewLabels.scale(scale)})` : ''}`;
  }

  /** The label under a detail view, which always states its scale: `B (2 : 1)`, or `DETAIL B  SCALE 2 : 1` on an American sheet. */
  static detail(letter: string, standard: DrawingStandard, scale: ViewScale): string {
    return standard === 'asme' ? `DETAIL ${letter}  SCALE ${ViewLabels.scale(scale)}` : `${letter} (${ViewLabels.scale(scale)})`;
  }

  /** What a statement wrote as a point: `[x, y]`, or a reference; null for anything else. */
  static read(value: unknown): ViewPoint | null {
    if (value instanceof ViewReference) {
      return { kind: 'reference', reference: value };
    }
    if (Array.isArray(value) && value.length === 2 && value.every((n) => typeof n === 'number' && Number.isFinite(n))) {
      return { kind: 'point', at: { x: value[0], y: value[1] } };
    }
    return null;
  }

  static info(point: ViewPoint): ViewPointInfo {
    return point.kind === 'point' ? { kind: 'point', at: [point.at.x, point.at.y] } : { kind: 'reference', reference: point.reference.describe() };
  }

  /**
   * Where `point` is in `view`, in the view's drawing coordinates. A
   * reference is reduced to one point of what it looks like there: the
   * centre of a circle, the middle of a cylinder seen from the side (on its
   * axis), the middle of a straight edge, or the point a `.start()`,
   * `.end()` or `.center()` names. It has to be a reference of that very
   * view, and the view has to show what it names; anything else throws,
   * naming `statement`.
   */
  static resolve(scene: Scene, point: ViewPoint, view: DrawingViewObject, placed: PlacedView, statement: string): Vec2 {
    if (point.kind === 'point') {
      return { ...point.at };
    }
    const { reference } = point;
    if (reference.view !== view) {
      throw new BuildError(
        `${statement}: a reference names geometry of the parent view — it was made from another view.`,
        "Write it from the view this one is made from, e.g. front.feature('Bore').internalFaces().",
      );
    }
    const middle = (points: Vec2[]): Vec2 => ({
      x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
      y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
    });
    try {
      const round = DimensionAnchors.round(scene, reference, placed);
      return round.kind === 'circle' ? { ...round.center } : middle(round.lines.flat());
    } catch (error) {
      // Not round in this view: then whatever point or line it is. Anything else is the reference's own failure.
      if (!(error instanceof DanglingReference) || !error.unsuitable) {
        throw error;
      }
    }
    const anchor = DimensionAnchors.of(scene, reference, placed);
    return anchor.kind === 'point' ? { ...anchor.at } : anchor.kind === 'line' ? middle([anchor.a, anchor.b]) : middle(anchor.lines.flat());
  }
}
