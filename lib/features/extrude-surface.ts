import { SceneObject } from "../common/scene-object.js";
import { BuildError } from "../common/build-error.js";
import { Edge } from "../common/edge.js";
import { Wire } from "../common/wire.js";
import { ExtrudeOps } from "../oc/extrude-ops.js";
import type { SweptSurfaceParts } from "../oc/swept-surface.js";
import type { ExtrudeBase } from "./extrude-base.js";
import { ExtrudeExtent } from "./extrude-extent.js";
import { SurfaceMode, type SurfaceProfile, type SurfaceProfileSource } from "./surface-mode.js";

/**
 * `extrude(…).surface()`: the profile's curves swept along the normal of
 * the plane they lie in, without being filled. One build for every extrude
 * that runs a distance (`Extrude`, `ExtrudeTwoDistances`), which differ
 * only in their extent, and for the preview, which reads the same profile
 * and sweeps it by the same call.
 */
export class ExtrudeSurface {

  /** The statement's callee, which the refusals lead with. */
  static readonly NAME = 'extrude';

  /**
   * The feature's build in surface mode: what a surface cannot carry is
   * refused, the source is read as curves and swept across `extent`, and
   * the surfaces become the feature's result.
   */
  static build(feature: ExtrudeBase, extent: ExtrudeExtent): void {
    ExtrudeSurface.refuseCut(feature);
    SurfaceMode.refuseSolidOptions(feature, ExtrudeSurface.NAME);
    const sources = feature.getSources();
    SurfaceMode.finalize(feature, ExtrudeSurface.ofSource(sources, extent), sources, ExtrudeSurface.NAME);
  }

  /** The surfaces of a profile given as scene objects (a sketch, a curve object, a sketch statement, an edge selection), one or several. Needs no scene. */
  static ofSource(source: SurfaceProfileSource, extent: ExtrudeExtent): SweptSurfaceParts {
    return ExtrudeSurface.of({ sources: SurfaceMode.sourcesOf(source) }, extent);
  }

  /** The surfaces of a profile given as edges (a preview's picked edges). Needs no scene. */
  static ofEdges(edges: readonly Edge[], extent: ExtrudeExtent): SweptSurfaceParts {
    return ExtrudeSurface.of({ sources: [], picked: edges }, extent);
  }

  /** The surfaces of a profile read either way, or both at once: a preview's statements beside its picked edges. Needs no scene. */
  static of(profile: SurfaceProfile, extent: ExtrudeExtent): SweptSurfaceParts {
    const wires = SurfaceMode.chainProfile(SurfaceMode.edgesOf(profile, ExtrudeSurface.NAME), ExtrudeSurface.NAME);
    return ExtrudeSurface.ofProfile(profile.sources, wires, extent);
  }

  /** An extrude up to a face has no surface mode: it only refuses. */
  static refuseUpToFace(feature: ExtrudeBase): never {
    ExtrudeSurface.refuseCut(feature);
    throw ExtrudeSurface.upToFaceRefusal();
  }

  /**
   * The build's refusals for a preview, which has the dialog's values and
   * no statement: each flag says the dialog holds what a chained call or an
   * argument would write. Refused in the order, and the words, the build
   * refuses them in.
   */
  static refuseSolidValues(held: { thin: boolean; draft: boolean; region: boolean; upToFace: boolean; faceProfile: boolean }): void {
    if (held.upToFace) {
      throw ExtrudeSurface.upToFaceRefusal();
    }
    const calls = (['thin', 'draft', 'region'] as const).filter(call => held[call]);
    SurfaceMode.refuseSolidCalls(new Set(calls), ExtrudeSurface.NAME);
    if (held.faceProfile) {
      throw SurfaceMode.faceProfileRefusal(ExtrudeSurface.NAME);
    }
  }

  /** The refusal of an extrude up to a face in surface mode: for the build, its preview, and a dialog's request refused before it is written. */
  static upToFaceRefusal(): BuildError {
    return new BuildError(
      `${ExtrudeSurface.NAME}: extruding a surface up to a face is not supported.`,
      `Give a distance instead: extrude(d).surface().`,
    );
  }

  /** The refusal of `cut(…).surface()`: a cut takes material away from solids, so it describes no surface. */
  static cutRefusal(): BuildError {
    return new BuildError(
      `cut: a cut takes material away, so it cannot make a surface.`,
      `Use extrude(…).surface() for a surface.`,
    );
  }

  private static refuseCut(feature: ExtrudeBase): void {
    if (feature.isCutStatement()) {
      throw ExtrudeSurface.cutRefusal();
    }
  }

  /**
   * Each of the profile's wires swept along the normal of the plane they lie
   * in, from the extent's start to its end: one surface per wire. The wires
   * are freed: the surfaces hold copies of them.
   */
  private static ofProfile(sources: readonly SceneObject[], wires: Wire[], extent: ExtrudeExtent): SweptSurfaceParts {
    return SurfaceMode.sweepWires(wires, profile => {
      const { normal } = SurfaceMode.profilePlane(sources, profile, ExtrudeSurface.NAME);
      const { start, end } = extent.ends();
      return wire => ExtrudeOps.prismOfWire(wire, normal, start, end - start);
    });
  }
}
