// What a profile feature's spec says of a surface: the curves it is swept from when they are no sketch, and the shapes a surface cannot take.

import type { ApplyFeatureEditSpec } from '../spec.ts';
import { OperandPicks, type OperandPick } from './operand-picks.ts';

/** The profile slot as a refusal names it. */
export const PROFILE_SLOT = 'the profile';

/** The producers and selector parts a profile's pick indexes into. */
type ProfileSpec = Pick<ApplyFeatureEditSpec, 'producers' | 'parts'>;

/**
 * The profile of a feature in surface mode when it is no sketch — extrude,
 * revolve, and sweep and loft as each gains the mode — and what its spec
 * gets wrong about a surface by its shape. The profile is a `curves` one: a
 * curve operand's ONE pick (`profilePick`), a sketch or a curve bound by its
 * statement, or the selector part of edges of a body, written as the one
 * profile argument (`extrude(25, c).surface()`, `revolve('z', 90,
 * e.endEdges()).surface()`). The transform, the edit and the routes'
 * previews read it here alike.
 */
export class SurfaceProfiles {
  /**
   * The pick of a `curves` profile, checked as a curve operand's: a bound
   * sketch or curve producer, or a selector part that names edges.
   */
  static pick(pick: unknown, spec: ProfileSpec): OperandPick | { error: string } {
    const valid = OperandPicks.validate('curve', [pick], PROFILE_SLOT, spec);
    return 'error' in valid ? valid : valid[0];
  }

  /**
   * The selector part a create spec's profile takes, as the count of its
   * parts reads it: the part of a `curves` profile's picked edges, none for
   * a curve bound whole or any other profile. The refusal is a bad pick's.
   */
  static createdPart(
    options: { profile?: string; profilePick?: unknown },
    spec: ProfileSpec,
  ): { part: number | null } | { error: string } {
    if (options.profile !== 'curves') {
      return { part: null };
    }
    const pick = SurfaceProfiles.pick(options.profilePick, spec);
    if ('error' in pick) {
      return pick;
    }
    return { part: pick.kind === 'selector' ? pick.part : null };
  }

  /**
   * An edit's re-picked curves, checked ({@link pick}); a null pick when the
   * edit re-sources the profile otherwise or keeps it.
   */
  static edited(
    profile: { kind: string; pick?: unknown } | undefined,
    spec: ProfileSpec,
  ): { pick: OperandPick | null } | { error: string } {
    if (profile?.kind !== 'curves') {
      return { pick: null };
    }
    const pick = SurfaceProfiles.pick(profile.pick, spec);
    return 'error' in pick ? pick : { pick };
  }

  /** The one argument a `curves` profile writes: a whole curve's variable, or its edges' selector. */
  static render(pick: OperandPick, parts: ApplyFeatureEditSpec['parts'], varFor: (producer: number) => string | null): string {
    return OperandPicks.render([pick], parts, varFor)[0];
  }

  /**
   * What a spec gets wrong about a surface by its shape, as the detail of a
   * malformed spec, or null: curves are the profile of a surface alone, and
   * a surface is fused with nothing. `own` is what the feature itself
   * refuses of a surface's shape (an extrude's target face, a face as its
   * profile), said after the curves of a solid and before a scope. The
   * routes refuse each of these first, in the engine's words; this is the
   * transform's own guard.
   */
  static shapeError(
    shape: { surface: boolean; curvesProfile: boolean; scoped: boolean },
    own: string | null = null,
  ): string | null {
    if (!shape.surface) {
      return shape.curvesProfile ? 'curves are the profile of a surface only' : null;
    }
    return own ?? (shape.scoped ? 'a surface is a body of its own and takes no scope' : null);
  }
}
