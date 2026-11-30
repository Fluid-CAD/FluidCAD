// loft(): option types, statement rendering, condition segments and edit-time source resolution.

import { isExpressionText } from '../../code-editor/index.ts';
import type { SolvedEmissionTarget } from '../../../../lib/dist/selection/sketch-target.js';
import { anyValueArg } from '../ast/args.ts';
import type { ChainSegment } from '../ast/chain.ts';
import type { ParsedFeatureStatement } from '../parse/parsed-statement.ts';
import { isScopeTargetProducer, isSketchProducer, isWireProducer } from '../producers/predicates.ts';
import { renderOpChains } from '../render/chains.ts';
import { editSourceVar } from '../render/edit-sources.ts';
import { renderSelectorPartExpr } from '../render/selectors.ts';
import type { ApplyFeatureEditSpec, EditRenderSpec } from '../spec.ts';
import { formatValue, validValueExpr, type ValueExpr } from '../value-expr.ts';
import { ValueSlots, type ChoiceSlot } from '../value-slots.ts';
import { OperandPicks, type KeptOperand } from './operand-picks.ts';
import { SurfaceProfiles, type ProfilePick } from './surface-profile.ts';

/**
 * One profile of a loft, in argument order — each argument is one profile.
 * A solid's: a sketch bound by its statement (`sketch`), or a picked face
 * rendered from `parts` (`selector`). A surface's: a curve operand's pick
 * that is one argument ({@link ProfilePick}) — a sketch or a curve bound by
 * its statement (`producer`), edges of a body as one selector (`selector`),
 * or one entity of a sketch, named through the sketch's return value once
 * its export is staged — or a sketch bound as a solid's.
 */
export type LoftProfileSpec = LoftSketchProfile | ProfilePick;

/** A sketch taken whole as a loft's profile, bound by its statement: what a solid writes, and a surface reads as the sketch's curves. */
type LoftSketchProfile = { kind: 'sketch'; producer: number; target?: never };

/**
 * One profile of an edited loft, in argument order: a new one, or an
 * untouched profile by its position in the statement's own argument list
 * (`verbatim` — re-read at apply time, never stale text from dialog-open).
 */
export type EditLoftProfile = LoftProfileSpec | KeptOperand;

/** One guide of an edited loft — like profiles, but never a selector. */
export type EditLoftGuide =
  | { kind: 'verbatim'; sourceIndex: number }
  | { kind: 'sketch'; producer: number };

/** One connection point: an anchored edge, an exported sketch entity, or kept point text. */
export type LoftPointSpec =
  | { kind: 'edge'; selector: ApplyFeatureEditSpec['parts'][number]; role: 'start' | 'end' }
  | { kind: 'sketch'; producer: number; target: SolvedEmissionTarget }
  | { kind: 'verbatim'; sourceIndex: number; pointIndex: number }
  /** Produced internally by the export staging pass. */
  | { kind: 'expression'; expression: string };

export type LoftConnectionSpec =
  | { kind: 'verbatim'; sourceIndex: number }
  | { kind: 'points'; points: LoftPointSpec[] };

/**
 * How a loft statement is rendered and placed: `loft(<profile>, <profile>, …)`
 * plus `.guides(…)` / `.connect(…)` / `.startCondition(…)` /
 * `.endCondition(…)` / `.thin(…)` / `.remove()` / `.new()` chains, or the
 * same up to the conditions and `.surface()`. Profiles are ordered — their
 * order IS the argument order. Every profile is explicit (loft never
 * consumes the last sketch): a sketch or a curve binds its producer to a
 * variable; a selector profile renders one entry of `parts` (a picked face,
 * or picked edges of a surface's profile); a sketch entity renders the
 * expression its staged export wrote ({@link LoftProfileSpec}). Guides are
 * always bound sketch producers, at most two — the kernel takes no more —
 * and exclude thin mode (`Loft.validate` throws on the combination). The
 * statement always inserts at end of scope, where picked faces are known to
 * resolve.
 */
export type LoftEditOptions = {
  /** The operation; a surface is always a body of its own, so `surface` writes none. */
  op: 'add' | 'remove' | 'new';
  /**
   * `.surface()`: a surface skinned through the profiles' curves, open at
   * both ends. Written last, after the guides, the connections and the
   * conditions, and in place of the chains a surface cannot carry: with it
   * no `.thin()`, `.remove()`, `.new()` or `.scope()` is written, whatever
   * the other options hold. Absent or false is a solid.
   */
  surface?: boolean;
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  profiles: LoftProfileSpec[];
  /** Guide-curve sketches the loft surface must follow, in argument order. */
  guides?: { kind: 'sketch'; producer: number }[];
  /** Takeoff constraint at the first profile; absent renders no chain. */
  startCondition?: LoftConditionSpec;
  /** Arrival constraint at the last profile; absent renders no chain. */
  endCondition?: LoftConditionSpec;
  connections?: LoftConnectionSpec[];
  /** Producer indices of the `.scope(…)` targets, in pick order. */
  scope?: number[];
};

/** The condition types a loft dialog's select offers; `'none'` is no condition and never travels as one. */
export const LOFT_CONDITION_TYPES = ['normal', 'tangent'] as const;

/** One of the loft's takeoff condition types — the kernel's names. */
export type LoftConditionType = (typeof LOFT_CONDITION_TYPES)[number];

/**
 * One rendered `.startCondition(…)`/`.endCondition(…)` chain. 'none' is
 * represented by absence — the API's 'none' merely clears a condition, so the
 * dialog never writes it. A magnitude of 1 (the API default) is omitted.
 */
export type LoftConditionSpec = {
  /** The type, or the expression the statement computes it with (`.startCondition(smooth ? 'tangent' : 'normal')`). */
  type: ChoiceSlot<LoftConditionType>;
  magnitude: ValueExpr;
};

/**
 * Render a loft statement from its ordered profile expressions: `loft(s, s2)`
 * plus `.guides(g)`, `.connect(…)`, `.startCondition('normal')` /
 * `.endCondition('tangent', 2)` (the default magnitude 1 is omitted), and the
 * `.thin(…)` / `.remove()` / `.new()` chains. A surface — `loft(s, c).surface()`,
 * `loft(a, b).guides(g).startCondition('normal').surface()` — keeps the
 * profiles, the guides, the connections and the conditions, and ends with
 * `.surface()` in place of every other chain. Shared with the route's preview
 * so the previewed text is exactly what the transform writes.
 */
export function renderLoftStatement(
  lo: Pick<LoftEditOptions, 'op' | 'thin' | 'surface' | 'startCondition' | 'endCondition'>,
  profileExprs: string[],
  guideExprs: string[] = [],
  scopeExprs: string[] = [],
  connectionArgs: string[] = [],
): string {
  let statement = `loft(${profileExprs.join(', ')})`;
  if (guideExprs.length > 0) {
    statement += `.guides(${guideExprs.join(', ')})`;
  }
  for (const args of connectionArgs) {
    statement += `.connect(${args})`;
  }
  statement += renderConditionChain('startCondition', lo.startCondition);
  statement += renderConditionChain('endCondition', lo.endCondition);
  return statement + renderOpChains(lo, scopeExprs);
}

function renderConditionChain(method: string, condition: LoftConditionSpec | undefined): string {
  if (!condition) {
    return '';
  }
  const magnitude = condition.magnitude === 1 ? '' : `, ${formatValue(condition.magnitude)}`;
  return `.${method}(${ValueSlots.source(condition.type, type => `'${type}'`)}${magnitude})`;
}

/**
 * One `.startCondition(…)`/`.endCondition(…)` member: a 'normal' / 'tangent'
 * string — or the expression computing one, which the dialog carries as it
 * is — plus an optional numeric magnitude (default 1). A literal 'none'
 * argument reads as no condition — the API's 'none' merely clears one; an
 * expression that comes to 'none' is the preview's to read that way.
 */
export function parseConditionSegment(
  seg: ChainSegment | undefined,
): { condition: LoftConditionSpec | null } | { error: string } {
  if (!seg) {
    return { condition: null };
  }
  if (seg.args.length < 1 || seg.args.length > 2) {
    return { error: `the .${seg.name}() chain has an argument shape the dialog cannot edit` };
  }
  const type = ValueSlots.choice(seg.args[0], ['none', ...LOFT_CONDITION_TYPES]);
  if (type === null) {
    return { error: `the .${seg.name}() type is not one the dialog knows — edit it in the source` };
  }
  if (type === 'none') {
    return { condition: null };
  }
  let magnitude: ValueExpr = 1;
  if (seg.args.length === 2) {
    const parsed = anyValueArg(seg.args[1]);
    if (parsed === null || parsed === 0) {
      return { error: `the .${seg.name}() magnitude is not a plain nonzero number or expression — edit it in the source` };
    }
    magnitude = parsed;
  }
  return { condition: { type, magnitude } };
}

/**
 * A condition a dialog may write: absent, or one of the two types — a
 * literal, or an expression under {@link ValueSlots.validChoice} (`kept`
 * being the statement's own) — with a nonzero magnitude.
 */
export function validEditCondition(condition: LoftConditionSpec | undefined, kept?: ReadonlySet<string>): boolean {
  return condition === undefined
    || (ValueSlots.validChoice(condition.type, LOFT_CONDITION_TYPES, kept)
      && validValueExpr(condition.magnitude, { nonzero: true }));
}

/**
 * A loft's profiles, one argument each ({@link EditLoftProfile}): checked
 * against the spec that carries them, and written. The transform, the edit
 * and the route's preview read them here alike.
 */
export class LoftProfiles {
  /**
   * Why `profiles` cannot be written, or null: each is one the result kind
   * takes — a sketch or a face for a solid; for a surface also a curve, an
   * entity of a sketch whose export is staged, or edges — a kept one (an
   * edit's) names an argument of `kept`, the statement's own, at most once,
   * and every selector part of `spec` belongs to exactly one profile.
   */
  static error(
    profiles: readonly EditLoftProfile[],
    spec: Pick<ApplyFeatureEditSpec, 'producers' | 'parts'>,
    surface: boolean,
    kept: string[] = [],
  ): string | null {
    const used = new Set<string>();
    for (const profile of profiles) {
      const refusal = LoftProfiles.profileError(profile, spec, surface, kept);
      if (refusal) {
        return refusal;
      }
      const key = profile.kind === 'verbatim' ? `kept:${profile.sourceIndex}`
        : profile.kind === 'selector' ? `part:${profile.part}` : null;
      if (key !== null && used.has(key)) {
        return profile.kind === 'verbatim' ? KEPT_DRIFT : BAD_SELECTOR;
      }
      if (key !== null) {
        used.add(key);
      }
    }
    if (profiles.filter(profile => profile.kind === 'selector').length !== spec.parts.length) {
      return 'a selector part belongs to no profile';
    }
    return SurfaceProfiles.unstaged(profiles);
  }

  /** Why one profile is none the result kind takes, or null; what the list says of them together is {@link error}'s. */
  private static profileError(
    profile: EditLoftProfile | null | undefined,
    spec: Pick<ApplyFeatureEditSpec, 'producers' | 'parts'>,
    surface: boolean,
    kept: string[],
  ): string | null {
    if (profile?.kind === 'verbatim') {
      return OperandPicks.keeps(profile, kept) ? null : KEPT_DRIFT;
    }
    if (LoftProfiles.isSketch(profile)) {
      return isSketchProducer(spec as ApplyFeatureEditSpec, profile.producer) ? null : 'a sketch profile references no sketch statement';
    }
    if (profile?.kind === 'selector') {
      if (!Number.isInteger(profile.part) || profile.part < 0 || profile.part >= spec.parts.length) {
        return BAD_SELECTOR;
      }
      // A solid's picked face; a surface's edges are checked as a curve operand's.
      if (!surface) {
        return null;
      }
    }
    const pick = SurfaceProfiles.pick(profile, spec);
    if ('error' in pick) {
      return pick.error;
    }
    return surface ? null : SurfaceProfiles.shapeError({ surface, curvesProfile: true, scoped: false });
  }

  /** Whether `profile` is a sketch taken whole, not one entity of it. */
  private static isSketch(profile: EditLoftProfile | null | undefined): profile is LoftSketchProfile {
    return profile?.kind === 'sketch' && !('target' in profile);
  }

  /**
   * The expression each profile writes, in order: a sketch's or a curve's
   * variable (`s` where `varFor` has none), a selector, a staged sketch
   * entity's export, an argument of the statement kept as written (`kept`,
   * an edit's). {@link error} is the check.
   */
  static render(
    profiles: readonly EditLoftProfile[],
    parts: ApplyFeatureEditSpec['parts'],
    varFor: (producer: number) => string | null,
    kept: string[] = [],
  ): string[] {
    return profiles.map(profile => LoftProfiles.isSketch(profile)
      ? varFor(profile.producer) ?? 's'
      : SurfaceProfiles.render([profile], parts, varFor, kept));
  }
}

/** The refusal of a kept profile the statement no longer has where the dialog read it. */
const KEPT_DRIFT = 'a kept profile no longer matches the statement';

/** The refusal of a selector profile with no part of its own. */
const BAD_SELECTOR = 'bad selector profile';

/**
 * Render a create spec's loft statement, its arguments read off the spec:
 * the profiles one argument each, the guides and the connection rows, each
 * producer under `varFor`'s variable. Shared by the transform, which passes
 * its bindings' names, and the route's preview, which passes its namer's.
 * The refusal is a connection row's.
 */
export function renderCreatedLoft(
  lo: LoftEditOptions,
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
  scopeExprs: string[],
): { statement: string } | { error: string } {
  const connections = renderLoftConnections(lo.connections, lo.profiles.length, varFor);
  if ('error' in connections) {
    return connections;
  }
  const guideExprs = (lo.guides ?? []).map(guide => varFor(guide.producer) ?? 'g');
  return { statement: renderLoftStatement(lo, LoftProfiles.render(lo.profiles, parts, varFor), guideExprs, scopeExprs, connections.args) };
}

/**
 * Why a create spec's loft cannot be written, or null. Two profiles or
 * more ({@link LoftProfiles.error}), at most two guides — each any wire
 * source, bound — scope targets that are bound feature producers, the
 * conditions a dialog may write, a connection row per profile. What a
 * surface cannot be written with is refused here by its shape; the chains
 * its statement leaves out are the renderer's to leave out.
 */
export function loftCreateError(spec: ApplyFeatureEditSpec): string | null {
  const malformed = 'malformed loft edit spec';
  const lo = spec.loft;
  if (lo === undefined || !Array.isArray(lo.profiles) || lo.profiles.length < 2
    || (lo.surface !== undefined && typeof lo.surface !== 'boolean')) {
    return malformed;
  }
  const surface = lo.surface === true;
  const profiles = LoftProfiles.error(lo.profiles, spec, surface);
  if (profiles) {
    return `${malformed}: ${profiles}`;
  }
  const guides = lo.guides ?? [];
  const scope = lo.scope ?? [];
  const valid = spec.producers.length > 0
    && Array.isArray(guides) && guides.length <= 2
    && guides.every(guide => guide?.kind === 'sketch' && isWireProducer(spec, guide.producer))
    && scope.every(producer => isScopeTargetProducer(spec, producer))
    // A condition's type is a literal or an expression, like an edit's.
    && [lo.startCondition, lo.endCondition].every(condition => validEditCondition(condition));
  if (!valid) {
    return malformed;
  }
  const shape = SurfaceProfiles.shapeError({ surface, curvesProfile: false, scoped: scope.length > 0 });
  if (shape) {
    return `${malformed}: ${shape}`;
  }
  const connections = renderLoftConnections(lo.connections, lo.profiles.length, i => spec.producers[i]?.bind ? 'producer' : null);
  if ('error' in connections) {
    return connections.error;
  }
  // A surface writes no thin walls.
  return guides.length > 0 && lo.thin && !surface ? 'loft guides cannot be combined with thin walls' : null;
}

/**
 * Resolve an edited loft's profile/guide expressions: `verbatim` entries
 * re-read the statement's own argument texts by position, re-picked entries
 * render from producers/parts ({@link LoftProfiles}). Selector parts must be
 * covered exactly once across the profiles — never dropped, never
 * duplicated.
 */
export function resolveLoftSources(
  parsed: Extract<ParsedFeatureStatement, { feature: 'loft' }>,
  spec: EditRenderSpec,
  varFor: (producer: number) => string | null,
): { profileExprs: string[]; guideExprs: string[] } | { error: string } {
  const opts = spec.edit!.loft!;

  let profileExprs = parsed.profileTexts;
  if (opts.profiles !== undefined) {
    if (!Array.isArray(opts.profiles) || opts.profiles.length < 2) {
      return { error: 'a loft needs at least two profiles' };
    }
    const refusal = LoftProfiles.error(opts.profiles, spec, opts.surface === true, parsed.profileTexts);
    if (refusal) {
      return { error: `malformed loft edit spec: ${refusal}` };
    }
    profileExprs = LoftProfiles.render(opts.profiles, spec.parts, OperandPicks.editNamer(spec, varFor), parsed.profileTexts);
  } else if (spec.parts.length > 0) {
    return { error: 'malformed loft edit spec: selector parts without a profile list' };
  }

  let guideExprs = parsed.guideTexts;
  if (opts.guides !== undefined) {
    if (!Array.isArray(opts.guides) || opts.guides.length > 2) {
      return { error: 'a loft takes at most two guides' };
    }
    const usedVerbatim = new Set<number>();
    const exprs: string[] = [];
    for (const guide of opts.guides) {
      if (guide?.kind === 'verbatim') {
        if (!Number.isInteger(guide.sourceIndex) || guide.sourceIndex < 0
          || guide.sourceIndex >= parsed.guideTexts.length || usedVerbatim.has(guide.sourceIndex)) {
          return { error: 'malformed loft edit spec: a kept guide no longer matches the statement' };
        }
        usedVerbatim.add(guide.sourceIndex);
        exprs.push(parsed.guideTexts[guide.sourceIndex]);
      } else if (guide?.kind === 'sketch') {
        const varName = editSourceVar(spec, guide.producer, varFor);
        if (typeof varName !== 'string') {
          return varName;
        }
        exprs.push(varName);
      } else {
        return { error: 'malformed loft edit spec: unknown guide kind' };
      }
    }
    guideExprs = exprs;
  }

  return { profileExprs, guideExprs };
}

/**
 * Render the `.connections()` argument rows a loft statement carries.
 * Kept rows preserve the live statement's entire argument list, including comments. */
export function renderLoftConnections(
  connections: LoftConnectionSpec[] | undefined,
  profileCount: number,
  varFor: (producer: number) => string | null,
  parsed?: Pick<Extract<ParsedFeatureStatement, { feature: 'loft' }>, 'connectionTexts' | 'connectionArgs'>,
): { args: string[] } | { error: string } {
  const existing = parsed?.connectionTexts ?? [];
  if (connections === undefined) {
    if (existing.some(points => points.length !== profileCount)) {
      return { error: 'update the connections to include one point per loft profile' };
    }
    return { args: parsed?.connectionArgs ?? existing.map(points => points.join(', ')) };
  }
  if (!Array.isArray(connections)) {
    return { error: 'connections must be a list of point rows' };
  }
  const args: string[] = [];
  const kept = new Set<number>();
  for (const connection of connections) {
    if (connection?.kind === 'verbatim') {
      const index = connection.sourceIndex;
      if (!Number.isInteger(index) || !existing[index] || kept.has(index) || existing[index].length !== profileCount) {
        return { error: 'a kept connection no longer matches the loft profiles' };
      }
      kept.add(index);
      args.push(parsed?.connectionArgs?.[index] ?? existing[index].join(', '));
      continue;
    }
    if (connection?.kind !== 'points' || !Array.isArray(connection.points) || connection.points.length !== profileCount) {
      return { error: `each connection needs ${profileCount} points, one per loft profile` };
    }
    const points: string[] = [];
    for (const point of connection.points) {
      if (point?.kind === 'verbatim') {
        const text = Number.isInteger(point.sourceIndex) && Number.isInteger(point.pointIndex)
          ? existing[point.sourceIndex]?.[point.pointIndex] : undefined;
        if (text === undefined) {
          return { error: 'a kept connection point no longer matches the statement' };
        }
        points.push(text);
      } else if (point?.kind === 'expression' && isExpressionText(point.expression)) {
        points.push(point.expression);
      } else if (point?.kind === 'edge' && (point.role === 'start' || point.role === 'end') && point.selector) {
        const selector = point.selector;
        if ([selector.producer, ...selector.refs ?? []].some(index => index !== null && !varFor(index))) {
          return { error: 'a connection edge refers to an unknown producer' };
        }
        points.push(`${renderSelectorPartExpr(selector, selector.producer === null ? null : varFor(selector.producer), varFor)}.${point.role}()`);
      } else {
        return { error: 'a connection point must be an anchored edge or a staged sketch export' };
      }
    }
    args.push(points.join(', '));
  }
  return { args };
}
