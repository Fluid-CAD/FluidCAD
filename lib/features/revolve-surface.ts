import { SceneObject } from "../common/scene-object.js";
import { BuildError } from "../common/build-error.js";
import { Edge } from "../common/edge.js";
import { rad } from "../helpers/math-helpers.js";
import { Axis } from "../math/axis.js";
import { RevolveOps } from "../oc/revolve-ops.js";
import type { SweptSurfaceParts } from "../oc/swept-surface.js";
import type { Revolve } from "./revolve.js";
import { RevolveProfile } from "./revolve-profile.js";
import { SurfaceMode, type SurfaceProfile, type SurfaceProfileSource } from "./surface-mode.js";

/**
 * How far a revolve turns: about which axis, from where and by how much, in
 * radians. Symmetric starts half the angle back, so the turn spans the
 * profile's plane equally, as the solid's does.
 */
export class RevolveTurn {
  private constructor(readonly axis: Axis, readonly start: number, readonly angle: number) {}

  /** The turn of `angle` degrees about `axis`, from the profile or half of it back. */
  static of(axis: Axis, angle: number, symmetric: boolean): RevolveTurn {
    return new RevolveTurn(axis, RevolveTurn.startOf(angle, symmetric), rad(angle));
  }

  /** Where a turn of `angle` degrees starts, in radians: at the profile, or half the angle back when symmetric. */
  static startOf(angle: number, symmetric: boolean): number {
    return symmetric ? -rad(angle) / 2 : 0;
  }
}

/**
 * `revolve(…).surface()`: the profile's curves turned about the axis
 * without being filled. One build for the feature and its preview, which
 * reads the same profile and turns it by the same call.
 */
export class RevolveSurface {

  /** The statement's callee, which the refusals lead with. */
  static readonly NAME = 'revolve';

  /**
   * The feature's build in surface mode: what a surface cannot carry is
   * refused, the source is read as curves and turned, and the surfaces
   * become the feature's result. The source and the axis are taken as the
   * solid takes them.
   */
  static build(feature: Revolve): void {
    SurfaceMode.refuseSolidOptions(feature, RevolveSurface.NAME);
    if (feature.angle === 0) {
      throw new BuildError(
        `${RevolveSurface.NAME}: the angle is 0, so turning the profile makes nothing.`,
        `Give an angle, up to 360.`,
      );
    }
    const sources = feature.getSources();
    const turn = RevolveTurn.of(feature.axis.getAxis(), feature.angle, feature.isSymmetric());
    SurfaceMode.finalize(feature, RevolveSurface.ofSource(sources, turn), [...sources, feature.axis], RevolveSurface.NAME);
  }

  /** The surfaces of a profile given as scene objects (a sketch, a curve object, a sketch statement, an edge selection), one or several. Needs no scene. */
  static ofSource(source: SurfaceProfileSource, turn: RevolveTurn): SweptSurfaceParts {
    return RevolveSurface.of({ sources: SurfaceMode.sourcesOf(source) }, turn);
  }

  /** The surfaces of a profile read either way, or both at once: a preview's statements beside its picked edges. Needs no scene. */
  static of(profile: SurfaceProfile, turn: RevolveTurn): SweptSurfaceParts {
    return RevolveSurface.ofEdges(SurfaceMode.edgesOf(profile, RevolveSurface.NAME), turn);
  }

  /**
   * The surfaces of a profile given as edges (a preview's picked edges).
   * Needs no scene. The edges on the axis are left out, the rest chained,
   * and each chain turned: one surface per chain, and one per side of a
   * point where a chain touches the axis between two of its edges. A
   * profile all on the axis, or one that crosses it, is refused.
   */
  static ofEdges(edges: readonly Edge[], turn: RevolveTurn): SweptSurfaceParts {
    const { axis, start, angle } = turn;
    const wires = SurfaceMode.chainProfile(RevolveProfile.offAxis(edges, axis, RevolveSurface.NAME), RevolveSurface.NAME);
    return SurfaceMode.sweepWires(wires, chains => {
      RevolveProfile.refuseCrossing(chains, axis, RevolveSurface.NAME);
      return wire => RevolveProfile.eachSide(wire, axis, side => RevolveOps.revolveWire(side, axis, start, angle));
    });
  }

  /**
   * The build's refusals for a preview, which has the dialog's values and
   * no statement: each flag says the dialog holds what a chained call would
   * write. Refused in the order, and the words, the build refuses them in.
   * A face given as the profile is refused when it is read.
   */
  static refuseSolidValues(held: { thin: boolean; region: boolean }): void {
    const calls = (['thin', 'region'] as const).filter(call => held[call]);
    SurfaceMode.refuseSolidCalls(new Set(calls), RevolveSurface.NAME);
  }
}
