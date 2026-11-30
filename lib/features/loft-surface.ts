import { BuildError } from "../common/build-error.js";
import type { Shape } from "../common/shape.js";
import type { Wire } from "../common/wire.js";
import { LoftOps, type LoftOptions } from "../oc/loft-ops.js";
import type { SweptSurfaceParts } from "../oc/swept-surface.js";
import { CurveOperand } from "../helpers/curve-operand.js";
import type { Loft } from "./loft.js";
import { SurfaceMode, type SurfaceProfile } from "./surface-mode.js";

/**
 * `loft(a, b, …).surface()`: a surface skinned through the profiles' curves
 * on the solid loft's own skin, left open at both ends. One build for the
 * feature and its preview, which reads the same profiles and skins them by
 * the same call.
 *
 * Each argument is one profile, read as one connected curve, and the
 * profiles are all closed or all open. Open profiles are turned to run the
 * same way, so how each was drawn does not twist the surface; their ends
 * correspond, and the surface's rim is the first and last profile and the
 * two sides between their ends.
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
        LoftSurface.refuseForOpen(wires, options);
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

  /**
   * What open profiles cannot carry yet: guides, connections, and a
   * tangent takeoff, which leaves a closed outline by its outward side. A
   * normal takeoff leaves the plane the end profile lies in, so that
   * profile must lie in one: not a straight line, nor a curve in space.
   */
  private static refuseForOpen(wires: readonly Wire[], options?: LoftOptions): void {
    if (options?.guides?.length) {
      throw LoftSurface.closedOnly('guides');
    }
    if (options?.connections?.length) {
      throw LoftSurface.closedOnly('connect');
    }
    const ends = [['startCondition', options?.startCondition, 0], ['endCondition', options?.endCondition, wires.length - 1]] as const;
    for (const [method, condition, index] of ends) {
      if (!condition) {
        continue;
      }
      if (condition.kind === 'tangent') {
        throw new BuildError(
          `${LoftSurface.NAME}: .${method}('tangent') needs closed profiles.`,
          `An open profile has no outward side to leave by: use 'normal', or close the profiles.`,
        );
      }
      const edges = wires[index].getEdges();
      if (!CurveOperand.planeOf(edges)) {
        const lies = CurveOperand.isStraight(edges) ? `is a straight line, which lies in many planes` : `does not lie in a plane`;
        throw new BuildError(
          `${LoftSurface.NAME}: profile ${index + 1} ${lies}, so .${method}('normal') has no plane to leave.`,
          `Take .${method}() out, or give a flat profile that is not a straight line.`,
        );
      }
    }
  }

  /** The refusal of a chained call that needs closed profiles. */
  private static closedOnly(method: string): BuildError {
    return new BuildError(
      `${LoftSurface.NAME}: .${method}() needs closed profiles.`,
      `Take .${method}() out, or close the profiles: open profiles do not take it yet.`,
    );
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
