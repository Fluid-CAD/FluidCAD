import { BuildError } from "../../common/build-error.js";
import { mmTol } from "../../units/tolerance.js";
import { EdgeSpan, type SectionRun } from "./edge-wall-ops.js";

/** The shape of a hem's fold. */
export type HemType = 'closed' | 'open' | 'teardrop' | 'rolled';

/**
 * Where a hem sits against the plane of the edge it folds: inside keeps the
 * part's size, the fold's outside on that plane; outside starts the fold on
 * the edge.
 */
export type HemPosition = 'inside' | 'outside';

/** A hem's sizes, every one resolved to a value. */
export type HemSize = {
  type: HemType;
  /** From the outside of the fold back to the end of the hem, along the wall; null for a rolled hem. */
  length: number | null;
  /** Between the wall and the returning flat — for a teardrop, its end; unused by a rolled hem. */
  gap: number;
  /** The inside radius of a teardrop's or a roll's curl; unused by a closed or an open hem (half the gap). */
  radius: number | null;
  /** How far a roll turns, in degrees; unused by the other types. */
  angle: number;
};

/**
 * A hem's section as it is swept: the runs, its one bend (inside radius and
 * turn in degrees) and the returning flat's length (0 for a roll).
 */
export type HemSection = { runs: SectionRun[]; radius: number; angle: number; flat: number };

/**
 * The arithmetic of a hem's cross-section, in the frame of the edge it
 * folds: `x` outward from where its bend starts, `z` up from the face the
 * sheet folds towards. The bend turns towards up round a centre `radius`
 * above that face, so its outside reaches `radius + thickness` past the
 * start. Nothing here reads a solid.
 *
 * - **closed, open**: a 180° bend of inside radius `gap / 2`, then a flat
 *   back over the wall, `gap` above it, ending `length` from the outside of
 *   the fold.
 * - **teardrop**: a bend of inside radius `radius` through `180° + α`, then
 *   a flat angled back down to the wall: the corner of its end on the side
 *   facing the wall lies `gap` above the wall and `length` back from the
 *   outside of the fold ({@link HemSections.teardrop}).
 * - **rolled**: a bend of inside radius `radius` through `angle`, no flat.
 */
export class HemSections {
  static readonly TYPES: readonly HemType[] = ['closed', 'open', 'teardrop', 'rolled'];
  static readonly POSITIONS: readonly HemPosition[] = ['inside', 'outside'];
  /** A rolled hem's turn when the statement gives none. */
  static readonly DEFAULT_ROLL = 270;

  /**
   * Where the bend starts along the frame's outward from the edge: inside,
   * one outside radius in (`radius + thickness`), so the fold's outside lies
   * on the edge's plane; outside, on the edge.
   */
  static start(position: HemPosition, radius: number, thickness: number): number {
    return position === 'inside' ? -(radius + thickness) : 0;
  }

  /** The inside radius of the fold: half the gap for a closed or an open hem, the curl's for the others. */
  static radiusOf(size: HemSize): number | null {
    return size.type === 'closed' || size.type === 'open' ? size.gap / 2 : size.radius;
  }

  /** The section of `size` in a sheet `thickness` thick; refusals in the words of the statement, lengths shown in `unit`. */
  static section(size: HemSize, thickness: number, unit: string): HemSection {
    const show = (value: number) => `${EdgeSpan.rounded(value)} ${unit}`;
    const tolerance = mmTol(1e-6);
    if (size.type !== 'rolled' && !(size.gap > 0)) {
      throw new BuildError("The gap must be larger than 0.", "Give the distance between the wall and the returning flat, e.g. `.gap(0.5)`.");
    }
    if (size.type !== 'rolled' && !(size.length !== null && size.length > 0)) {
      throw new BuildError(`hem: the length must be greater than 0; got ${size.length}.`, "Give the hem's length, e.g. hem(8, edge).");
    }
    switch (size.type) {
      case 'closed':
      case 'open': {
        const radius = size.gap / 2;
        const fold = radius + thickness;
        const flat = size.length! - fold;
        if (!(flat > tolerance)) {
          throw new BuildError(
            `The hem is shorter than its fold (${show(fold)}): use a length over ${show(fold)}.`,
            "The length runs from the outside of the fold to the end of the returning flat.",
          );
        }
        return { runs: [{ bend: 180, radius }, { wall: flat }], radius, angle: 180, flat };
      }
      case 'teardrop': {
        const radius = HemSections.requireRadius(size, 'teardrop');
        const { turn, flat } = HemSections.teardrop(radius, size.gap, size.length!, thickness, unit);
        const angle = 180 + turn;
        return { runs: [{ bend: angle, radius }, { wall: flat }], radius, angle, flat };
      }
      case 'rolled': {
        const radius = HemSections.requireRadius(size, 'rolled');
        const angle = size.angle;
        if (!(angle > 180 && angle < 360)) {
          throw new BuildError(
            `hem: a roll turns more than 180° and less than 360°; got ${angle}.`,
            "270 curls the edge round to face the wall: .angle(270).",
          );
        }
        const limit = HemSections.rollLimit(radius, thickness);
        if (angle >= limit - 1e-9) { // unit: degrees
          const under = Math.floor(limit * 10) / 10;
          throw new BuildError(
            `The roll runs into its wall at ${EdgeSpan.rounded(angle)}°: use an angle under ${under}°.`,
            "Past that the outside of the roll reaches the wall it starts from; a larger radius curls further.",
          );
        }
        return { runs: [{ bend: angle, radius }], radius, angle, flat: 0 };
      }
    }
  }

  /**
   * The furthest a roll of inside radius `radius` can turn, in degrees,
   * before its outside — `radius + thickness` from a centre `radius` above
   * the wall's face — reaches that face again.
   */
  static rollLimit(radius: number, thickness: number): number {
    return 360 - Math.acos(radius / (radius + thickness)) * 180 / Math.PI;
  }

  /**
   * A teardrop's turn past 180°, `α` in degrees, and the length of its flat.
   *
   * The fold's inside is a circle of `radius` round a centre `radius` above
   * the wall, starting where the bend does (x = 0); its outside reaches
   * x = radius + thickness. The flat leaves that circle along a tangent,
   * heading back and down at α, and its inside corner ends on the point P
   * `gap` above the wall and `length` back from the outside of the fold:
   * x_P = radius + thickness − length. With X = −x_P, the tangent through P
   * satisfies `X·sin α − (radius − gap)·cos α = radius`, so
   * `α = β + asin(radius / R)`, `R = √(X² + (radius − gap)²)`,
   * `β = atan2(radius − gap, X)`; the flat is the tangent's length,
   * `√(R² − radius²)`.
   *
   * It closes — 0 < α < 90°, the end coming back down to the wall — when
   * the gap is under twice the radius (at 2r the flat runs level: α = 0)
   * and P lies more than a radius behind the bend's start, i.e. the length
   * is over `2·radius + thickness` (at that length the flat stands upright:
   * α = 90°).
   */
  static teardrop(radius: number, gap: number, length: number, thickness: number, unit: string): { turn: number; flat: number } {
    const show = (value: number) => `${EdgeSpan.rounded(value)} ${unit}`;
    const tolerance = mmTol(1e-6);
    if (!(gap < 2 * radius - tolerance)) {
      throw new BuildError(
        `The teardrop does not close with this radius and gap: use a gap under ${show(2 * radius)}.`,
        "A teardrop's curl is wider than its gap; for a gap as wide as the curl use an open hem.",
      );
    }
    const shortest = 2 * radius + thickness;
    const back = length - radius - thickness;
    if (!(back > radius + tolerance)) {
      throw new BuildError(
        `The teardrop does not close with this radius and length: use a length over ${show(shortest)}.`,
        "The flat must reach back past the curl to come down to the wall.",
      );
    }
    const reach = Math.hypot(back, radius - gap);
    const turn = Math.atan2(radius - gap, back) + Math.asin(radius / reach);
    return { turn: turn * 180 / Math.PI, flat: Math.sqrt(reach * reach - radius * radius) };
  }

  private static requireRadius(size: HemSize, type: 'teardrop' | 'rolled'): number {
    if (size.radius === null) {
      throw new BuildError(`A ${type} hem needs a radius.`, "Give the inside radius of the curl, e.g. `.radius(2)`.");
    }
    if (!(size.radius > 0)) {
      throw new BuildError(`hem: the radius must be greater than 0; got ${size.radius}.`, "Give the inside radius of the curl, e.g. `.radius(2)`.");
    }
    return size.radius;
  }
}
