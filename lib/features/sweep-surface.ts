import type { Wire } from "../common/wire.js";
import { SweepOps } from "../oc/sweep-ops.js";
import type { SweptSurfaceParts } from "../oc/swept-surface.js";
import type { Sweep } from "./sweep.js";
import { SurfaceMode, type SurfaceProfile } from "./surface-mode.js";

/**
 * `sweep(path, …).surface()`: the profile's curves carried along the path
 * without being filled. One build for the feature and its preview, which
 * reads the same profile and carries it by the same call.
 */
export class SweepSurface {

  /** The statement's callee, which the refusals lead with. */
  static readonly NAME = 'sweep';

  /**
   * The feature's build in surface mode: what a surface cannot carry is
   * refused, the source is read as curves and carried along the path
   * (extended as `.extend()` says), and the surfaces become the feature's
   * result. The source and the path are taken as the solid takes them.
   */
  static build(feature: Sweep): void {
    SurfaceMode.refuseSolidOptions(feature, SweepSurface.NAME, ['endOffset']);
    const sources = feature.getSources();
    const spine = feature.spineWire();
    let parts: SweptSurfaceParts;
    try {
      parts = SweepSurface.of({ sources }, spine);
    } finally {
      spine.dispose();
    }
    SurfaceMode.finalize(feature, parts, [...sources, feature.path], SweepSurface.NAME);
  }

  /**
   * The surfaces of a profile read as scene objects, as picked edges, or as
   * both at once (a preview's statements beside its picked edges), carried
   * along `spine`: one surface per connected chain of its curves. Needs no
   * scene. The spine stays the caller's.
   */
  static of(profile: SurfaceProfile, spine: Wire): SweptSurfaceParts {
    const wires = SurfaceMode.chainProfile(SurfaceMode.edgesOf(profile, SweepSurface.NAME), SweepSurface.NAME);
    const sketchPlanes = SurfaceMode.sketchesOf(profile.sources).map(sketch => sketch.getPlane());
    return SurfaceMode.sweepWires(wires, () => wire => SweepOps.sweepSurface(spine, wire, sketchPlanes));
  }

  /**
   * The build's refusals for a preview, which has the dialog's values and
   * no statement: each flag says the dialog holds what a chained call would
   * write. Refused in the order, and the words, the build refuses them in.
   * A face given as the profile is refused when it is read.
   */
  static refuseSolidValues(held: { thin: boolean; region: boolean }): void {
    SurfaceMode.refuseSolidValues(held, SweepSurface.NAME);
  }
}
