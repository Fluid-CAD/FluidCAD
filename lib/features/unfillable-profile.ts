import { BuildError } from "../common/build-error.js";
import type { Edge } from "../common/edge.js";
import type { Face } from "../common/face.js";

/**
 * What a solid cannot be made from, refused in one voice by the features
 * that fill a profile and by their previews: a profile that has curves and
 * encloses no region, and a source that holds curves and no face. A build
 * used to make nothing of the first and say nothing, and to fail on the
 * second's missing plane.
 *
 * `name` is the statement's callee. A cut speaks for itself: it has no
 * surface to offer in place of the solid.
 */
export class UnfillableProfile {

  /**
   * Refuses `edges` that enclose none of `regions`. A profile with no curve
   * at all is not refused: nothing is drawn that could be called open.
   */
  static refuseOpen(regions: readonly Face[], edges: readonly Edge[], name: string): void {
    if (regions.length === 0 && edges.length > 0) {
      throw UnfillableProfile.open(name);
    }
  }

  /** The refusal of an open profile. */
  static open(name: string): BuildError {
    if (name === 'cut') {
      return new BuildError(
        `cut: the profile is open, so it encloses nothing to cut with.`,
        `Close the profile, or use .thin(t) to cut a slot along it.`,
      );
    }
    return new BuildError(
      `${name}: the profile is open, so it encloses nothing to fill.`,
      `Close the profile, use .thin(t) for a wall, or .surface() for a surface.`,
    );
  }

  /** The refusal of a source given in place of a sketch that holds no face: a curve, an edge selection. */
  static noFace(name: string): BuildError {
    if (name === 'cut') {
      return new BuildError(`cut: the source has no face to cut with.`, `Give a sketch or planar faces.`);
    }
    return new BuildError(
      `${name}: the source has no face to ${name}.`,
      `Give a sketch or planar faces, or add .surface() to ${name} its curves as a surface.`,
    );
  }
}
