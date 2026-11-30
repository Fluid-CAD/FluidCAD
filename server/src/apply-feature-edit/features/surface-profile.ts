// What a profile feature's spec says of a surface: the curves it is swept from when they are no sketch, and the shapes a surface cannot take.

import type { SketchExportRequest, SolvedEmissionTarget } from '../../../../lib/dist/selection/sketch-target.js';
import { isExpressionText } from '../../code-editor/index.ts';
import { isSketchProducer } from '../producers/predicates.ts';
import { SketchExports } from '../sketch-exports.ts';
import type { ApplyFeatureEditSpec } from '../spec.ts';
import type { EditLoftProfile, LoftProfileSpec } from './loft.ts';
import { OperandPicks, type KeptOperand, type OperandPick } from './operand-picks.ts';

/**
 * One pick of a `curves` profile: a curve operand's pick — a sketch or a
 * curve whole, bound by its statement, or a selector part of edges of a
 * body — or one entity of a sketch on its own:
 *
 * - `sketch` — an entity statement of the sketch `producers[producer]`, by
 *   its `target` (the line it is drawn on), named through the sketch's
 *   return value (`s.geometries.l1`), which the export staging
 *   ({@link SurfaceProfiles.prepare}) authors first;
 * - `expression` — a sketch entity once staged: the expression its export
 *   wrote. Only the staging produces it.
 */
export type ProfilePick =
  | OperandPick
  | { kind: 'sketch'; producer: number; target: SolvedEmissionTarget }
  | { kind: 'expression'; expression: string };

/** One element of a profile an edit replaces: a new pick, or an argument of the statement kept as written. */
export type ProfileEditPick = ProfilePick | KeptOperand;

/** The profile slot as a refusal names it. */
export const PROFILE_SLOT = 'the profile';

/**
 * The features with a surface mode whose profile is one list of picks, each
 * carrying its options under its own name in a spec. A loft's profiles are
 * one pick each, its own list.
 */
const PROFILE_FEATURES = ['extrude', 'revolve', 'sweep'] as const;
type ProfileFeature = typeof PROFILE_FEATURES[number];

/** The producers and selector parts a profile's pick indexes into. */
type ProfileSpec = Pick<ApplyFeatureEditSpec, 'producers' | 'parts'>;

/**
 * The profile of a feature in surface mode when it is no one sketch —
 * extrude, revolve and sweep — and what its spec gets wrong about a surface
 * by its shape. The profile is a `curves` one: the picks of a curve operand
 * (`profilePicks`), each a sketch or a curve bound by its statement or a
 * selector part of edges of a body, or one entity of a sketch on its own
 * ({@link ProfilePick}), written one argument each after the feature's own
 * (`extrude(25, c).surface()`, `revolve('z', 90, s, c,
 * e.endEdges()).surface()`, `sweep(p, s.geometries.l1,
 * s.geometries.sp1).surface()`); the engine reads the curves of them all
 * as one profile. A loft's profiles are such picks one each, every one a
 * profile of its own (`loft(s, c, e.endEdges()).surface()`). An edit names,
 * among them, the arguments of the statement it keeps as written. The
 * transform, the edit and the routes' previews read it here alike.
 */
export class SurfaceProfiles {
  /**
   * The picks of a `curves` profile, checked as a curve operand's: at least
   * one, each a bound sketch or curve producer, or a selector part that
   * names edges.
   */
  static picks(picks: unknown, spec: ProfileSpec): ProfilePick[] | { error: string } {
    if (!Array.isArray(picks)) {
      return { error: `${PROFILE_SLOT} must be a list of picks` };
    }
    if (picks.length === 0) {
      return { error: `${PROFILE_SLOT} holds no pick` };
    }
    const valid: ProfilePick[] = [];
    for (const pick of picks) {
      const one = SurfaceProfiles.pick(pick, spec);
      if ('error' in one) {
        return one;
      }
      valid.push(one);
    }
    return valid;
  }

  /**
   * One pick of a `curves` profile, checked: a curve operand's as that
   * layer checks it, an entity of a sketch by its sketch producer and its
   * target, a staged one by its expression.
   */
  static pick(pick: unknown, spec: ProfileSpec): ProfilePick | { error: string } {
    const raw = pick as { kind?: unknown; producer?: unknown; target?: unknown; expression?: unknown } | null;
    if (raw?.kind === 'sketch') {
      const producer = raw.producer as number;
      if (!isSketchProducer(spec as ApplyFeatureEditSpec, producer) || typeof raw.target !== 'object' || raw.target === null) {
        return { error: `${PROFILE_SLOT} names a sketch entity without its sketch or its target` };
      }
      return { kind: 'sketch', producer, target: raw.target as SolvedEmissionTarget };
    }
    if (raw?.kind === 'expression') {
      return isExpressionText(raw.expression)
        ? { kind: 'expression', expression: raw.expression }
        : { error: `${PROFILE_SLOT} has an empty expression` };
    }
    const valid = OperandPicks.validate('curve', [pick], PROFILE_SLOT, spec);
    return 'error' in valid ? valid : valid[0];
  }

  /**
   * The selector parts a create spec's profile takes, as the count of its
   * parts reads them: the parts of a `curves` profile's picked edges, none
   * for curves bound whole or any other profile. The refusal is a bad
   * pick's, or that of a sketch entity whose export was not staged
   * ({@link unstaged}).
   */
  static createdParts(
    options: { profile?: unknown; profilePicks?: unknown },
    spec: ProfileSpec,
  ): { parts: number[] } | { error: string } {
    if (options.profile !== 'curves') {
      return { parts: [] };
    }
    const picks = SurfaceProfiles.picks(options.profilePicks, spec);
    if ('error' in picks) {
      return picks;
    }
    const unstaged = SurfaceProfiles.unstaged(picks);
    return unstaged ? { error: unstaged } : { parts: SurfaceProfiles.partsOf(picks) };
  }

  /**
   * An edit's re-picked curves, checked: new picks as {@link picks} checks
   * them, and arguments of the statement kept as written, each of which
   * `kept` — the statement's own profile arguments — must hold; a sketch
   * entity among them must be staged ({@link unstaged}). Null picks when
   * the edit re-sources the profile otherwise or keeps it whole.
   */
  static edited(
    profile: { kind: string; picks?: unknown } | undefined,
    spec: ProfileSpec,
    kept: string[],
  ): { picks: ProfileEditPick[] | null } | { error: string } {
    if (profile?.kind !== 'curves') {
      return { picks: null };
    }
    if (!Array.isArray(profile.picks) || profile.picks.length === 0) {
      return { error: `${PROFILE_SLOT} holds no pick` };
    }
    const picks: ProfileEditPick[] = [];
    for (const pick of profile.picks as ProfileEditPick[]) {
      if (pick?.kind === 'verbatim') {
        if (!OperandPicks.keeps(pick, kept)) {
          return { error: `${PROFILE_SLOT} keeps an argument the statement does not have` };
        }
        picks.push({ kind: 'verbatim', sourceIndex: pick.sourceIndex });
        continue;
      }
      const valid = SurfaceProfiles.pick(pick, spec);
      if ('error' in valid) {
        return valid;
      }
      picks.push(valid);
    }
    const unstaged = SurfaceProfiles.unstaged(picks);
    return unstaged ? { error: unstaged } : { picks };
  }

  /** The selector parts among a profile's picks, in pick order. */
  static partsOf(picks: readonly ProfileEditPick[]): number[] {
    return picks.flatMap(pick => pick.kind === 'selector' ? [pick.part] : []);
  }

  /**
   * The refusal of picks that name a sketch entity whose export is not
   * staged, or null: such a pick has no name until {@link prepare} writes
   * its export. A sketch taken whole (a loft's profile) is no such pick.
   */
  static unstaged(picks: readonly EditLoftProfile[]): string | null {
    return picks.some(SurfaceProfiles.isEntity)
      ? `${PROFILE_SLOT} names a sketch entity whose export was not staged`
      : null;
  }

  /**
   * The arguments a `curves` profile writes, as one text: a whole curve's
   * variable, its edges' selector, a staged sketch entity's expression, an
   * argument of the statement kept as written (`kept`, an edit's), one
   * after the other. A sketch entity not staged writes nothing:
   * {@link unstaged} is the check.
   */
  static render(
    picks: readonly ProfileEditPick[],
    parts: ApplyFeatureEditSpec['parts'],
    varFor: (producer: number) => string | null,
    kept: string[] = [],
  ): string {
    return picks.flatMap((pick): string[] => {
      if (pick.kind === 'expression') {
        return [pick.expression];
      }
      if (pick.kind === 'sketch') {
        return [];
      }
      return OperandPicks.edited({ kind: 'picks', picks: [pick] }, kept, parts, varFor);
    }).join(', ');
  }

  // -------------------------------------------------------------------------
  // Sketch entities: exported from their sketches before the statement renders
  // -------------------------------------------------------------------------

  /** The profile feature a spec writes, under whose name it carries its options; null for any other spec. */
  private static featureOf(spec: ApplyFeatureEditSpec): ProfileFeature | null {
    return PROFILE_FEATURES.find(feature => feature === spec.feature) ?? null;
  }

  /**
   * The profile picks a create or an edit spec of a feature with a surface
   * mode carries: the one profile's of an extrude, a revolve or a sweep, a
   * loft's profiles one each; none for any other spec.
   */
  private static picksOf(spec: ApplyFeatureEditSpec): readonly EditLoftProfile[] {
    let picks: unknown;
    if (spec.feature === 'loft') {
      picks = spec.edit ? spec.edit.loft?.profiles : spec.loft?.profiles;
    } else {
      const feature = SurfaceProfiles.featureOf(spec);
      if (feature === null) {
        return [];
      }
      const edited = spec.edit ? spec.edit[feature]?.profile : undefined;
      picks = spec.edit
        ? (edited?.kind === 'curves' ? edited.picks : [])
        : spec[feature]?.profilePicks;
    }
    // A spec that is no list of picks is the spec check's to refuse.
    return Array.isArray(picks) ? picks : [];
  }

  /** A pick that names a sketch entity by a target the export can read; a malformed one is the spec check's to refuse. */
  private static isEntity(pick: EditLoftProfile | null | undefined): pick is Extract<ProfilePick, { kind: 'sketch' }> {
    return pick?.kind === 'sketch' && 'target' in pick && typeof pick.target === 'object' && pick.target !== null;
  }

  /** Whether the spec's profile names a sketch entity its sketch must export first. */
  static needsStaging(spec: ApplyFeatureEditSpec): boolean {
    return SurfaceProfiles.picksOf(spec).some(SurfaceProfiles.isEntity);
  }

  /**
   * The export each sketch entity the spec's profile names needs, in pick
   * order — the requests {@link prepare} stages, which a feature staging
   * other exports beside them (a loft's connection points) adds to its own
   * pass — or the refusal of an entity without its sketch.
   */
  static exportRequests(spec: ApplyFeatureEditSpec): SketchExportRequest[] | { error: string } {
    const refs: SketchExportRequest[] = [];
    for (const pick of SurfaceProfiles.picksOf(spec)) {
      if (!SurfaceProfiles.isEntity(pick)) {
        continue;
      }
      if (!isSketchProducer(spec, pick.producer)) {
        return { error: 'a sketch entity of the profile needs its sketch producer' };
      }
      const producer = spec.producers[pick.producer];
      // A profile takes the whole curve: a bezier or a spline as well as a solver entity.
      refs.push({
        sketch: { filePath: spec.filePath, line: producer.line, column: producer.column },
        target: pick.target,
        entities: 'geometry',
      });
    }
    return refs;
  }

  /** `spec` with each sketch entity of its profile, in pick order, named by the expression its export wrote (`s.geometries.l1`). */
  static named(spec: ApplyFeatureEditSpec, expressions: readonly string[]): ApplyFeatureEditSpec {
    if (!SurfaceProfiles.needsStaging(spec)) {
      return spec;
    }
    let expression = 0;
    return SurfaceProfiles.withPicks(spec, SurfaceProfiles.picksOf(spec).map(pick => SurfaceProfiles.isEntity(pick)
      ? { kind: 'expression', expression: expressions[expression++] }
      : pick));
  }

  /**
   * Authors the export of every sketch entity the spec's profile names, in
   * one pass against `code`, and hands back the staged buffer and the spec
   * naming each by the expression its export wrote (`s.geometries.l1`),
   * with its producers', its edit's and its active part's lines followed
   * across the export (a `const s = ` binding or a new `return { … }` line
   * shifts what comes after). Nothing to stage gives both back as they
   * were; a refusal never leaves a half-edited buffer.
   */
  static async prepare(
    code: string,
    spec: ApplyFeatureEditSpec,
  ): Promise<{ code: string; spec: ApplyFeatureEditSpec } | { error: string }> {
    const refs = SurfaceProfiles.exportRequests(spec);
    if ('error' in refs) {
      return refs;
    }
    if (refs.length === 0) {
      return { code, spec };
    }
    const staged = await SketchExports.applyCreates(code, refs, SketchExports.trackedLines(spec));
    if ('error' in staged) {
      return staged;
    }
    return { code: staged.code, spec: SurfaceProfiles.named(SketchExports.relocated(spec, staged.anchors), staged.expressions) };
  }

  /** `spec` with its profile's picks replaced by `picks`, wherever it carries them. */
  private static withPicks(spec: ApplyFeatureEditSpec, picks: EditLoftProfile[]): ApplyFeatureEditSpec {
    if (spec.feature === 'loft') {
      if (spec.edit) {
        return spec.edit.loft ? { ...spec, edit: { ...spec.edit, loft: { ...spec.edit.loft, profiles: picks } } } : spec;
      }
      // A create keeps no argument of a statement.
      return spec.loft ? { ...spec, loft: { ...spec.loft, profiles: picks as LoftProfileSpec[] } } : spec;
    }
    const feature = SurfaceProfiles.featureOf(spec);
    if (feature === null) {
      return spec;
    }
    // A profile feature's list holds no sketch taken whole: that is a loft's profile alone.
    const curves = picks as ProfileEditPick[];
    if (spec.edit) {
      const edited = spec.edit[feature];
      return edited
        ? { ...spec, edit: { ...spec.edit, [feature]: { ...edited, profile: { kind: 'curves', picks: curves } } } }
        : spec;
    }
    const created = spec[feature];
    return created ? { ...spec, [feature]: { ...created, profilePicks: curves as ProfilePick[] } } : spec;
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
