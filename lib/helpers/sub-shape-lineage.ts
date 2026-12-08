import type { ModificationRecord, SceneObject } from "../common/scene-object.js";
import type { Face } from "../common/face.js";
import type { Edge } from "../common/edge.js";
import type { Shape } from "../common/shape.js";

export type LineageOptions = {
  /** Whose records count: a world holding only these objects. Absent, every record counts. */
  scope?: Set<SceneObject>;
  /**
   * Where the walk ends early: a face or edge this accepts is answered as it
   * is, whatever a later feature made of it. For a reader that wants the
   * members as one body holds them, not as the last feature left them.
   */
  settled?: (shape: Shape) => boolean;
};

/**
 * What became of the faces and edges a feature built, read from the lineage
 * the features after it recorded.
 *
 * A feature that reshapes a face — a cut across it, a fuse that trims it, a
 * fillet beside it — records what it made of it on the object holding the
 * body at that moment, and takes the body. So the records about one face
 * are spread over every object its body passed through, and a face the next
 * feature left alone has no record with that feature at all: it travels on
 * with the body, and the feature after that records its change on the new
 * holder. The walk therefore reads every holder the feature's bodies went
 * to, in the order they went.
 */
export class SubShapeLineage {
  /** The walk gives up past this many generations: a guard against a record that loops. */
  private static readonly MAX_DEPTH = 64;

  /**
   * The object's bucket members as the features built since left them:
   * each member followed through the modification records, holder to
   * holder, to the faces or edges standing for it now. A member no feature
   * reshaped is answered as it is, and so is one a feature removed: it
   * names nothing any more, which its reader says.
   */
  static asTheyStand(shapes: Shape[], parent: SceneObject, options: LineageOptions = {}): Shape[] {
    const { scope, settled } = options;
    const holders = SubShapeLineage.holdersFrom(parent, scope);
    const recordsOf = (holder: SceneObject, shape: Shape): ModificationRecord<Face | Edge>[] =>
      shape.isFace() ? holder.getModifiedFaces(scope) : shape.isEdge() ? holder.getModifiedEdges(scope) : [];
    if (holders.every(holder => holder.getModifiedFaces(scope).length === 0 && holder.getModifiedEdges(scope).length === 0)) {
      return shapes;
    }
    const imagesOf = (shape: Shape): Shape[] | null => {
      if (settled?.(shape)) {
        return null;
      }
      for (const holder of holders) {
        for (const record of recordsOf(holder, shape)) {
          if (record.sources.some(source => source.isSame(shape)) && !record.results.some(result => result.isSame(shape))) {
            if (!holders.includes(record.modifiedBy)) {
              holders.push(record.modifiedBy);
            }
            return record.results;
          }
        }
      }
      return null;
    };
    const out: Shape[] = [];
    const follow = (shape: Shape, depth: number) => {
      const images = depth < SubShapeLineage.MAX_DEPTH ? imagesOf(shape) : null;
      if (!images) {
        if (!out.some(kept => kept === shape || (kept.getType() === shape.getType() && kept.isSame(shape)))) {
          out.push(shape);
        }
        return;
      }
      images.forEach(image => follow(image, depth + 1));
    };
    shapes.forEach(shape => follow(shape, 0));
    return out;
  }

  /**
   * `parent`, then every object a body went to from one already listed — the
   * feature that took it (a cut keeps the solid it cut, a fuse the solid it
   * grew), and on through the features after — in the order they took it.
   * These are the objects that may hold a record about a face or an edge
   * `parent` built.
   */
  static holdersFrom(parent: SceneObject, scope?: Set<SceneObject>): SceneObject[] {
    const holders = [parent];
    for (let i = 0; i < holders.length; i++) {
      for (const removal of holders[i].getRemovedShapes()) {
        if (removal.soft || !removal.shape.isBody() || (scope && !scope.has(removal.removedBy))) {
          continue;
        }
        if (!holders.includes(removal.removedBy)) {
          holders.push(removal.removedBy);
        }
      }
    }
    return holders;
  }
}
