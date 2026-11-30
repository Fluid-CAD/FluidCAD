import { BuildError } from "../common/build-error.js";
import type { Shape } from "../common/shape.js";
import type { Wire } from "../common/wire.js";
import { LoftOps, type LoftOptions } from "../oc/loft-ops.js";
import type { SweptSurfaceParts } from "../oc/swept-surface.js";
import type { Loft } from "./loft.js";
import { SurfaceMode, type SurfaceProfile } from "./surface-mode.js";

/**
 * `loft(a, b, …).surface()`: a surface skinned through the profiles' curves
 * on the solid loft's own skin, left open at both ends. One build for the
 * feature and its preview, which reads the same profiles and skins them by
 * the same call.
 *
 * Each argument is one profile, read as one connected curve, and the
 * profiles are all closed or all open.
 */
export class LoftSurface {

  /** The statement's callee, which the refusals lead with. */
  static readonly NAME = 'loft';

  /**
   * The feature's build in surface mode: what a surface cannot carry is
   * refused, each profile is read as curves, and the surface skinned
   * through them becomes the feature's result. The profiles and the guides
   * are taken as the solid takes them. `scratch` takes the wires the
   * options are resolved to.
   */
  static build(feature: Loft, scratch: Shape[]): void {
    SurfaceMode.refuseSolidOptions(feature, LoftSurface.NAME);
    const profiles = feature.profiles;
    const parts = LoftSurface.of(profiles.map(source => ({ sources: [source] })), feature.loftOptions(scratch));
    SurfaceMode.finalize(feature, parts, [...profiles, ...feature.guideObjects], LoftSurface.NAME);
  }

  /**
   * The surface through the profiles, in order, each read as scene objects
   * or as picked edges (a preview's), skinned with `options` as the solid
   * would be. Needs no scene.
   */
  static of(profiles: readonly SurfaceProfile[], options?: LoftOptions): SweptSurfaceParts {
    const wires: Wire[] = [];
    try {
      profiles.forEach((profile, k) => wires.push(SurfaceMode.profileWire(profile, k, LoftSurface.NAME)));
      LoftSurface.refuseMixed(wires);
      if (!wires[0].isClosed()) {
        throw new BuildError(
          `${LoftSurface.NAME}: a surface loft needs closed profiles for now.`,
          `Close the profiles: lofting open profiles into a surface is not supported yet.`,
        );
      }
      return LoftOps.loftSurface(wires, options);
    } finally {
      wires.forEach(wire => wire.dispose());
    }
  }

  /**
   * The build's refusals for a preview, which has the dialog's values and
   * no statement: each flag says the dialog holds what a chained call would
   * write. Refused in the order, and the words, the build refuses them in.
   * A face given as a profile is refused when it is read.
   */
  static refuseSolidValues(held: { thin: boolean }): void {
    SurfaceMode.refuseSolidValues(held, LoftSurface.NAME);
  }

  /** Refuses profiles some open, some closed, naming the first that differs from the first profile. */
  private static refuseMixed(wires: readonly Wire[]): void {
    const closed = wires[0].isClosed();
    const differs = wires.findIndex(wire => wire.isClosed() !== closed);
    if (differs >= 0) {
      throw new BuildError(
        `${LoftSurface.NAME}: profiles 1 and ${differs + 1} differ: one is open, the other closed.`,
        `Give profiles that are all closed or all open.`,
      );
    }
  }
}
