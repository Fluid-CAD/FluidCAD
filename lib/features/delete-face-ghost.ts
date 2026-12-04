import { BuildError } from "../common/build-error.js";
import type { Edge } from "../common/edge.js";
import type { Face } from "../common/face.js";
import type { Shape } from "../common/shape.js";
import { ShapeHistoryTracker } from "../common/shape-history-tracker.js";
import { ColorTransfer } from "../oc/color-transfer.js";
import type { DeleteFaceMode, DeleteFaceResult } from "../oc/delete-face-ops.js";
import { DeleteFace, type DeleteFaceGroup } from "./delete-face.js";

/** What a delete face preview draws, and the refusal the apply would meet. */
export type DeleteFaceGhostParts = {
  /** The faces to delete, as the groups name them: drawn in the remove colour. They stay the caller's. */
  removed: Face[];
  /** The new faces closing the openings, in cap mode. */
  caps: Face[];
  /** The rim left open, in open mode. */
  rim: Edge[];
  /**
   * The build's refusal of these faces in this mode — an incomplete
   * feature that will not heal, an opening no face fits, every face of a
   * body — or null when the statement would apply. With a refusal there
   * are no caps and no rim: only the faces picked are drawn.
   */
  refusal: BuildError | null;
  /** The bodies the caps and the rim belong to: free them, once meshed, with everything else here. */
  scratch: Shape[];
};

/**
 * The preview of a delete face: the faces it would remove and, by mode,
 * the caps that would close the openings or the rim left open, built by
 * the call the feature's build makes (`DeleteFace.deleteAll`) on the bodies
 * the groups name, the scene left untouched. Heal draws the faces alone:
 * its result is the body without them.
 *
 * No faces is nothing to draw, never an error. A refusal of the build is
 * handed back beside the faces, not thrown: while a feature is picked face
 * by face it is incomplete, and the faces picked so far are what there is
 * to show.
 */
export function buildDeleteFaceGhostParts(groups: readonly DeleteFaceGroup[], mode: DeleteFaceMode): DeleteFaceGhostParts {
  const removed = groups.flatMap(group => group.faces);
  if (removed.length === 0) {
    return { removed, caps: [], rim: [], refusal: null, scratch: [] };
  }
  let results: DeleteFaceResult[];
  try {
    results = DeleteFace.deleteAll(groups, mode);
  } catch (error) {
    if (error instanceof BuildError) {
      return { removed, caps: [], rim: [], refusal: error, scratch: [] };
    }
    throw error;
  }
  // Only the caps and the rim are drawn: the history and the colours go.
  for (const result of results) {
    ShapeHistoryTracker.shapesOf(result.history).forEach(shape => shape.dispose());
    ColorTransfer.disposeCarried(result.colors);
  }
  return {
    removed,
    caps: results.flatMap(result => result.capFaces),
    rim: results.flatMap(result => result.rimEdges),
    refusal: null,
    scratch: results.flatMap(result => result.bodies),
  };
}
