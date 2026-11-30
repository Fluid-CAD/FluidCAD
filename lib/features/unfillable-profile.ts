import { BuildError } from "../common/build-error.js";
import type { Edge } from "../common/edge.js";
import type { Face } from "../common/face.js";

/**
 * What a solid cannot be made from, refused in one voice by the features
 * that fill a profile and by their previews: a profile that has curves and
 * encloses no region, a source that holds curves and no face, and, for a
 * feature that fills only a sketch, a source that is not one. A build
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
   * `profile` names one profile of several by its place (a loft's), from 0.
   */
  static refuseOpen(regions: readonly Face[], edges: readonly Edge[], name: string, profile?: number): void {
    if (regions.length === 0 && edges.length > 0) {
      throw UnfillableProfile.open(name, profile);
    }
  }

  /** The refusal of an open profile, or of open profile `profile` (from 0) of several. */
  static open(name: string, profile?: number): BuildError {
    const subject = profile === undefined ? 'the profile' : `profile ${profile + 1}`;
    if (name === 'cut') {
      return new BuildError(
        `cut: ${subject} is open, so it encloses nothing to cut with.`,
        `Close the profile, or use .thin(t) to cut a slot along it.`,
      );
    }
    return new BuildError(
      `${name}: ${subject} is open, so it encloses nothing to fill.`,
      `Close the profile, use .thin(t) for a wall, or .surface() for a surface.`,
    );
  }

  /**
   * The refusal of a source given in place of a sketch that holds no face: a
   * curve, an edge selection. `takesFaces` says whether the feature's solid
   * is also made from faces given as they stand (an extrude's is, a
   * revolve's is not), so the hint offers them only where they work.
   */
  static noFace(name: string, takesFaces = true): BuildError {
    if (name === 'cut') {
      return new BuildError(`cut: the source has no face to cut with.`, `Give a sketch or planar faces.`);
    }
    return new BuildError(
      `${name}: the source has no face to ${name}.`,
      `Give a sketch${takesFaces ? ' or planar faces' : ''}, or add .surface() to ${name} its curves as a surface.`,
    );
  }

  /**
   * The refusal of faces or a body given as the source of a feature whose
   * solid is made only from a sketch's regions (a revolve).
   */
  static notASketch(name: string): BuildError {
    return new BuildError(
      `${name}: a solid is made from a sketch's regions, and the source is not a sketch.`,
      `Give a sketch.`,
    );
  }
}
