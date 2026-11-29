// What a profile feature's spec says of a surface: the curves it is swept from when they are no sketch, and the shapes a surface cannot take.

import type { ApplyFeatureEditSpec } from '../spec.ts';
import { OperandPicks, type OperandEditPick, type OperandPick } from './operand-picks.ts';

/** The profile slot as a refusal names it. */
export const PROFILE_SLOT = 'the profile';

/** The producers and selector parts a profile's pick indexes into. */
type ProfileSpec = Pick<ApplyFeatureEditSpec, 'producers' | 'parts'>;

/**
 * The profile of a feature in surface mode when it is no one sketch —
 * extrude, revolve, and sweep and loft as each gains the mode — and what
 * its spec gets wrong about a surface by its shape. The profile is a
 * `curves` one: the picks of a curve operand (`profilePicks`), each a
 * sketch or a curve bound by its statement or a selector part of edges of
 * a body, written one argument each after the feature's own
 * (`extrude(25, c).surface()`, `revolve('z', 90, s, c,
 * e.endEdges()).surface()`); the engine reads the curves of them all as one
 * profile. An edit names, among them, the arguments of the statement it
 * keeps as written. The transform, the edit and the routes' previews read
 * it here alike.
 */
export class SurfaceProfiles {
  /**
   * The picks of a `curves` profile, checked as a curve operand's: at least
   * one, each a bound sketch or curve producer, or a selector part that
   * names edges.
   */
  static picks(picks: unknown, spec: ProfileSpec): OperandPick[] | { error: string } {
    const valid = OperandPicks.validate('curve', picks, PROFILE_SLOT, spec);
    if (!('error' in valid) && valid.length === 0) {
      return { error: `${PROFILE_SLOT} holds no pick` };
    }
    return valid;
  }

  /**
   * The selector parts a create spec's profile takes, as the count of its
   * parts reads them: the parts of a `curves` profile's picked edges, none
   * for curves bound whole or any other profile. The refusal is a bad
   * pick's.
   */
  static createdParts(
    options: { profile?: string; profilePicks?: unknown },
    spec: ProfileSpec,
  ): { parts: number[] } | { error: string } {
    if (options.profile !== 'curves') {
      return { parts: [] };
    }
    const picks = SurfaceProfiles.picks(options.profilePicks, spec);
    return 'error' in picks ? picks : { parts: SurfaceProfiles.partsOf(picks) };
  }

  /**
   * An edit's re-picked curves, checked: new picks as {@link picks} checks
   * them, and arguments of the statement kept as written, each of which
   * `kept` — the statement's own profile arguments — must hold. Null picks
   * when the edit re-sources the profile otherwise or keeps it whole.
   */
  static edited(
    profile: { kind: string; picks?: unknown } | undefined,
    spec: ProfileSpec,
    kept: string[],
  ): { picks: OperandEditPick[] | null } | { error: string } {
    if (profile?.kind !== 'curves') {
      return { picks: null };
    }
    if (!Array.isArray(profile.picks) || profile.picks.length === 0) {
      return { error: `${PROFILE_SLOT} holds no pick` };
    }
    const picks: OperandEditPick[] = [];
    for (const pick of profile.picks as OperandEditPick[]) {
      if (pick?.kind === 'verbatim') {
        if (!OperandPicks.keeps(pick, kept)) {
          return { error: `${PROFILE_SLOT} keeps an argument the statement does not have` };
        }
        picks.push({ kind: 'verbatim', sourceIndex: pick.sourceIndex });
        continue;
      }
      const valid = OperandPicks.validate('curve', [pick], PROFILE_SLOT, spec);
      if ('error' in valid) {
        return valid;
      }
      picks.push(valid[0]);
    }
    return { picks };
  }

  /** The selector parts among a profile's picks, in pick order. */
  static partsOf(picks: readonly OperandEditPick[]): number[] {
    return picks.flatMap(pick => pick.kind === 'selector' ? [pick.part] : []);
  }

  /**
   * The arguments a `curves` profile writes, as one text: a whole curve's
   * variable, its edges' selector, an argument of the statement kept as
   * written (`kept`, an edit's), one after the other.
   */
  static render(
    picks: readonly OperandEditPick[],
    parts: ApplyFeatureEditSpec['parts'],
    varFor: (producer: number) => string | null,
    kept: string[] = [],
  ): string {
    return OperandPicks.edited({ kind: 'picks', picks: [...picks] }, kept, parts, varFor).join(', ');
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
