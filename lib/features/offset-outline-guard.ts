import { BuildError } from "../common/build-error.js";
import type { Face } from "../common/face.js";
import type { SceneObject } from "../common/scene-object.js";
import type { Extrudable } from "../helpers/types.js";
import type { SceneParserContext } from "../index.js";
import { FaceQuery } from "../oc/face-query.js";
import { OffsetSurface } from "./offset-surface.js";
import { SurfaceObject } from "./surface-object.js";

/**
 * Refuses the old meaning of `offset(distance, faces)` where a model still
 * relies on it. Outside a sketch that call used to trace the outline of
 * coplanar faces, offset on their plane, as edges to extrude; it now makes
 * an offset surface. A model written for the old meaning would otherwise
 * rebuild into something else without a word, so for one release a solid
 * built from such a surface is refused, with the sketch that gives the old
 * result.
 *
 * `source` is what an extrude, a cut, a revolve or a sweep (`name`, the
 * statement's callee) would have built on under the old meaning: its face
 * source, or for a statement written without a profile the offset surface
 * written after the sketch it takes ({@link ImplicitProfile}). It is
 * refused only when it is an offset surface whose faces are all planar and
 * coplanar — the old idiom exactly, with no other reading today. An offset
 * of curved faces is let through.
 */
export function refuseOffsetOutline(source: SceneObject | null, name: string): void {
  if (!(source instanceof OffsetSurface)) {
    return;
  }
  const faces = (source.getState(SurfaceObject.FACES_KEY) ?? []) as Face[];
  const [first] = faces;
  const coplanar = first !== undefined && faces.every(face => FaceQuery.forBuilding.isPlanar(face)
    && FaceQuery.forBuilding.isSameSurface(face, first));
  if (!coplanar) {
    return;
  }
  const holes = faces.some(face => face.getHoleWires().length > 0);
  throw new BuildError(
    "offset(distance, faces) now makes an offset surface, not an outline to extrude.",
    holes
      ? "For the old result, sketch on the face and offset the projections of its outer loop by d and of its holes by -d, kept out of the profile: "
        + "const outer = select(edge().outerOf(face)), holes = select(edge().holeOf(face)); "
        + `sketch(face, () => { offset(d, project(outer).guide()); offset(-d, project(holes).guide()) }), then ${name}.`
      : "For the old result, sketch on the face and offset its projection, kept out of the profile: "
        + `sketch(face, () => { offset(d, project(face).guide()) }), then ${name}.`,
  );
}

/**
 * The profile of a statement written without one — the last sketch of its
 * scope, if any — taken together with the offset surface written after
 * that sketch. Under the old meaning of `offset` that surface was itself
 * the last profile, and the statement extruded it; the feature keeps it
 * and, when it builds, refuses it as {@link refuseOffsetOutline} does.
 */
export class ImplicitProfile {
  constructor(readonly extrudable: Extrudable | null, readonly outline: OffsetSurface) {}
}

/**
 * The profile a statement written without one takes: the last sketch of
 * the scope being written, or, when an offset surface was written after it
 * (or with no sketch before it), that sketch and the surface as an
 * {@link ImplicitProfile}. Of several such surfaces the last one counts,
 * as the last profile did. Undefined when there is neither.
 */
export function implicitProfile(context: SceneParserContext): Extrudable | ImplicitProfile | undefined {
  const extrudable = context.getLastExtrudable();
  const last = context.getLastStatement(object => object.isExtrudable() || object instanceof OffsetSurface);
  if (last instanceof OffsetSurface) {
    return new ImplicitProfile(extrudable, last);
  }
  return extrudable ?? undefined;
}
