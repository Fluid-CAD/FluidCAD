// loftedFlange(a, b): option types, statement rendering, chain parsing and the edit renderer.

import type { TSNode } from '../../code-editor/index.ts';
import type { ChainSegment } from '../ast/chain.ts';
import type { ChainParse, ParsedFeatureStatement } from '../parse/parsed-statement.ts';
import { isSketchProducer } from '../producers/predicates.ts';
import { editSourceVar } from '../render/edit-sources.ts';
import type { ApplyFeatureEditSpec, EditRenderSpec, EditSketchSource } from '../spec.ts';
import { formatValue, type ValueExpr } from '../value-expr.ts';
import { FlagOption } from './flag-option.ts';
import { readValueText } from './flange.ts';
import { OperationOption } from './operation-option.ts';
import {
  kFactorError,
  literalOf,
  positiveError,
  readRulesChain,
  renderRulesChain,
  sheetMetalRulesError,
  type SheetMetalRulesOptions,
} from './sheet-metal-rules.ts';
import { WordOption } from './word-option.ts';

/** The callee a lofted flange's statement calls. */
export const LOFTED_FLANGE_CALLEE = 'loftedFlange';

/** The operations a lofted flange takes, the default first: there is no lofted flange that removes. */
export const LOFTED_FLANGE_OPERATION = new OperationOption(['add', 'new'] as const);
export type LoftedFlangeOperation = typeof LOFTED_FLANGE_OPERATION.ops[number];

/** `.side(…)`: which side of the profiles the sheet's thickness goes to, the default first. */
export const LOFTED_FLANGE_SIDE = new WordOption<'outside' | 'inside' | 'center'>('side', ['outside', 'inside', 'center']);
export type LoftedFlangeSide = typeof LOFTED_FLANGE_SIDE.words[number];

/** `.rolled()`: curved regions stay smooth where they are a cone or a cylinder. */
export const LOFTED_FLANGE_ROLLED = new FlagOption('rolled');

/** A point of the model, as `.rip([x, y, z])` writes it. */
export type RipPoint = [number, number, number];

/**
 * What a lofted flange's dialog decides beside its two profiles: the chains
 * of its statement. A create and an edit carry the same record: an edit
 * rewrites the chains from it.
 */
export type LoftedFlangeOptions = {
  op: LoftedFlangeOperation;
  /** The bends each curved region is made with — `.facets(n)`; null takes them from the tolerance. Never beside a tolerance. */
  facets: ValueExpr | null;
  /** How far a facet may stand off its curve — `.tolerance(t)`; null is the engine's default. Never beside a count. */
  tolerance: ValueExpr | null;
  /** Curved regions kept smooth where they are a cone or a cylinder — `.rolled()`. */
  rolled: boolean;
  /** Where closed profiles are split — `.rip([x, y, z])`; null is the engine's default place. */
  rip: RipPoint | null;
  side: LoftedFlangeSide;
  /** The K-factor of every bend; null follows the rules. */
  kFactor: ValueExpr | null;
};

/**
 * How a lofted flange statement is rendered and placed:
 * `loftedFlange(<first>, <second>)` — both sketches always bound
 * (producers[0] and producers[1]) — then its chains.
 */
export type LoftedFlangeEditOptions = LoftedFlangeOptions & {
  /**
   * The rules to state with the lofted flange when the part it lands in
   * states none, as a tab's: a `sheetMetal(…)` written at the top of that
   * part in the same edit.
   */
  rules?: SheetMetalRulesOptions;
};

/**
 * An edit of a lofted flange: every option restated — the rip `'keep'` to
 * leave the statement's own `.rip(…)` as written (one no dialog can show
 * among them) —; each profile the statement's own while absent, else
 * another sketch.
 */
export type LoftedFlangeEdit = Omit<LoftedFlangeOptions, 'rip'> & {
  rip: RipPoint | null | 'keep';
  profile?: EditSketchSource;
  second?: EditSketchSource;
};

/** The lofted flange arm of {@link ParsedFeatureStatement}. */
export type ParsedLoftedFlange = Extract<ParsedFeatureStatement, { feature: 'lofted-flange' }>;

/** What both profiles being one sketch is told. */
export const SAME_PROFILE = 'the two profiles are the same sketch: a lofted flange joins two different ones';

/** The refusal of a spec the dialog does not send, with what is wrong when given. */
function malformed(detail?: string | null): string {
  const refusal = 'malformed lofted flange edit spec';
  return detail ? `${refusal}: ${detail}` : refusal;
}

/** Whether `raw` is a point a `.rip()` can write: three finite numbers. */
export function validRipPoint(raw: unknown): raw is RipPoint {
  return Array.isArray(raw) && raw.length === 3 && raw.every(n => typeof n === 'number' && Number.isFinite(n));
}

/** The `.rip([x, y, z])` chain of a point. */
function ripText(rip: RipPoint): string {
  return `[${rip.map(n => formatValue(n)).join(', ')}]`;
}

/**
 * Render a lofted flange statement from its argument texts and its
 * options, the chains in canonical order, each only when set. `rip` is the
 * `.rip(…)` argument as a whole, or null for none; `rules` the argument of
 * a `.rules(…)` the statement already has: no dialog writes one, and an
 * edit keeps it as written.
 */
export function renderLoftedFlangeStatement(
  lf: Omit<LoftedFlangeOptions, 'rip'>,
  texts: { profile: string; second: string; rip: string | null; rules?: string | null },
): string {
  return `${LOFTED_FLANGE_CALLEE}(${texts.profile}, ${texts.second})`
    + (lf.facets === null ? '' : `.facets(${formatValue(lf.facets)})`)
    + (lf.tolerance === null ? '' : `.tolerance(${formatValue(lf.tolerance)})`)
    + LOFTED_FLANGE_ROLLED.chain(lf.rolled)
    + (texts.rip === null ? '' : `.rip(${texts.rip})`)
    + LOFTED_FLANGE_SIDE.chain(lf.side)
    + (lf.kFactor === null ? '' : `.kFactor(${formatValue(lf.kFactor)})`)
    + renderRulesChain(texts.rules ?? null)
    + LOFTED_FLANGE_OPERATION.chain(lf.op);
}

/**
 * Render a create spec's lofted flange, each producer under `varFor`'s
 * variable. Shared by the route's preview and the transform, so the
 * previewed text is exactly what the transform writes.
 */
export function renderCreatedLoftedFlange(
  lf: LoftedFlangeEditOptions,
  varFor: (producer: number) => string | null,
): string {
  return renderLoftedFlangeStatement(lf, {
    profile: varFor(0) ?? 'a',
    second: varFor(1) ?? 'b',
    rip: lf.rip === null ? null : ripText(lf.rip),
  });
}

/** Why `value` is no number of facets, or null: a whole number of 1 or more, or an expression. */
function facetsError(value: unknown): string | null {
  const refusal = 'the number of facets must be a whole number of 1 or more, or an expression';
  if (positiveError(value, 'the number of facets') !== null) {
    return refusal;
  }
  const literal = literalOf(value as ValueExpr);
  return literal !== null && !(Number.isInteger(literal) && literal >= 1) ? refusal : null;
}

/**
 * Why a lofted flange's options cannot be written, or null. A literal the
 * engine would refuse is refused here in the same terms; an expression is
 * the build's to check. `rip` may be an edit's `'keep'`.
 */
export function loftedFlangeOptionsError(lf: (Omit<LoftedFlangeOptions, 'rip'> & { rip: unknown }) | undefined): string | null {
  if (!lf || typeof lf !== 'object') {
    return 'malformed lofted flange options';
  }
  if (!LOFTED_FLANGE_OPERATION.has(lf.op)) {
    return LOFTED_FLANGE_OPERATION.refusal;
  }
  if (!LOFTED_FLANGE_SIDE.has(lf.side)) {
    return LOFTED_FLANGE_SIDE.refusal;
  }
  if (typeof lf.rolled !== 'boolean') {
    return LOFTED_FLANGE_ROLLED.refusal;
  }
  if (lf.facets !== null && lf.tolerance !== null) {
    return 'give the number of facets or the tolerance, not both';
  }
  if (lf.rip !== null && lf.rip !== 'keep' && !validRipPoint(lf.rip)) {
    return 'rip must be [x, y, z], a point of the first profile, or null';
  }
  return (lf.facets === null ? null : facetsError(lf.facets))
    ?? (lf.tolerance === null ? null : positiveError(lf.tolerance, 'the tolerance'))
    ?? (lf.kFactor === null ? null : kFactorError(lf.kFactor));
}

/**
 * Why a create spec's lofted flange cannot be written, or null: the two
 * profiles are producers[0] and producers[1], two different sketches,
 * bound; it has no selector parts; a new statement's rip is a point or
 * none.
 */
export function loftedFlangeCreateError(spec: ApplyFeatureEditSpec): string | null {
  const lf = spec.loftedFlange;
  if (!lf) {
    return malformed();
  }
  const refusal = loftedFlangeOptionsError(lf)
    ?? ((lf.rip as unknown) === 'keep' ? 'a new statement has no rip to keep' : null)
    ?? (spec.parts.length > 0 ? 'a lofted flange takes no selector parts' : null)
    ?? (spec.producers.length === 1 && isSketchProducer(spec, 0) ? SAME_PROFILE : null)
    ?? (spec.producers.length === 2 && isSketchProducer(spec, 0) && isSketchProducer(spec, 1) ? null : 'each profile is a sketch')
    ?? (lf.rules === undefined ? null : sheetMetalRulesError(lf.rules));
  return refusal ? malformed(refusal) : null;
}

/** The numbers of a `.rip([x, y, z])` written as three plain numbers; null for any other argument. */
function ripNumbers(arg: TSNode): RipPoint | null {
  if (arg.type !== 'array') {
    return null;
  }
  const elements = arg.namedChildren.filter((child): child is TSNode => child !== null);
  if (elements.length !== 3) {
    return null;
  }
  const numbers = elements.map(element => (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(element.text.trim()) ? Number(element.text) : Number.NaN));
  return numbers.every(Number.isFinite) ? numbers as RipPoint : null;
}

/**
 * Read `loftedFlange(a, b)` back with its chains, in any order: both
 * profiles as written, every value as written, the side as the word it
 * names, the rip as written and — when it is three plain numbers — as the
 * point it names. `.add()`, the default operation, is read as written. The
 * chains a lofted flange does not take are left to the source, where the
 * build says the engine's refusal.
 */
export function parseLoftedFlangeChain(
  args: TSNode[],
  recognized: Map<string, ChainSegment>,
  start: number,
  end: number,
): ChainParse {
  if (args.length !== 2 || args.some(arg => arg.type === 'spread_element')) {
    return { error: 'loftedFlange() takes its two profile sketches — edit it in the source' };
  }
  const foreign = ['remove', 'scope', 'region', 'symmetric', 'radius'].find(name => recognized.has(name));
  if (foreign) {
    return { error: `a lofted flange takes no .${foreign}() — edit it in the source` };
  }
  const facets = readValueText(recognized.get('facets'), 'facets');
  if ('error' in facets) {
    return facets;
  }
  const tolerance = readValueText(recognized.get('tolerance'), 'tolerance');
  if ('error' in tolerance) {
    return tolerance;
  }
  if (facets.text !== null && tolerance.text !== null) {
    return { error: 'the lofted flange chains .facets() beside .tolerance() — edit it in the source' };
  }
  const rolled = LOFTED_FLANGE_ROLLED.read(recognized.get('rolled'));
  if ('error' in rolled) {
    return rolled;
  }
  const rip = recognized.get('rip');
  if (rip && (rip.args.length !== 1 || rip.args[0].type === 'spread_element')) {
    return { error: 'the .rip() chain takes the one point — edit it in the source' };
  }
  const side = LOFTED_FLANGE_SIDE.read(recognized.get('side'));
  if ('error' in side) {
    return side;
  }
  const kFactor = readValueText(recognized.get('kFactor'), 'kFactor');
  if ('error' in kFactor) {
    return kFactor;
  }
  const rules = readRulesChain(recognized.get('rules'));
  if ('error' in rules) {
    return rules;
  }
  const operation = LOFTED_FLANGE_OPERATION.read(recognized);
  if ('error' in operation) {
    return operation;
  }
  const [profile, second] = args;
  return {
    parsed: {
      feature: 'lofted-flange',
      op: operation.value,
      profileText: profile.text,
      secondText: second.text,
      facetsText: facets.text,
      toleranceText: tolerance.text,
      rolled: rolled.value,
      ripText: rip ? rip.args[0].text : null,
      rip: rip ? ripNumbers(rip.args[0]) : null,
      side: side.value,
      kFactorText: kFactor.text,
      rulesText: rules.text,
    },
    start,
    end,
  };
}

/**
 * Render an edited lofted flange: every option as the edit gives it; each
 * profile the edit's sketch, else the statement's own; the rip the edit's
 * point, none, or the statement's own as written; a `.rules(…)` as
 * written. The members after the chains — a `.name('…')` — are the
 * caller's to keep.
 */
export function renderEditedLoftedFlange(
  parsed: ParsedLoftedFlange,
  spec: EditRenderSpec,
  varFor: (producer: number) => string | null,
): { statement: string } | { error: string } {
  const edit = spec.edit?.loftedFlange;
  if (!edit) {
    return { error: malformed() };
  }
  const refusal = loftedFlangeOptionsError(edit)
    ?? (spec.parts.length > 0 ? 'a lofted flange takes no selector parts' : null);
  if (refusal) {
    return { error: malformed(refusal) };
  }
  const texts = { profile: parsed.profileText, second: parsed.secondText };
  for (const slot of ['profile', 'second'] as const) {
    const source = edit[slot];
    if (source !== undefined && source.kind !== 'keep') {
      const varName = editSourceVar(spec, source.producer, varFor);
      if (typeof varName !== 'string') {
        return varName;
      }
      texts[slot] = varName;
    }
  }
  if (texts.profile === texts.second) {
    return { error: malformed(SAME_PROFILE) };
  }
  const rip = edit.rip === 'keep' ? parsed.ripText : edit.rip === null ? null : ripText(edit.rip);
  return {
    statement: renderLoftedFlangeStatement(edit, { ...texts, rip, rules: parsed.rulesText }),
  };
}
