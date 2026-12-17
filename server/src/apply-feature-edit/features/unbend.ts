// unbend(bends) and rebend(unbend): option types, statement rendering, chain parsing and the edit renderers.

import type { TSNode } from '../../code-editor/index.ts';
import type { ChainSegment } from '../ast/chain.ts';
import type { ChainParse, ParsedFeatureStatement } from '../parse/parsed-statement.ts';
import type { ApplyFeatureEditSpec, EditRenderSpec } from '../spec.ts';
import { partsError } from './contour-flange.ts';
import { renderEdges } from './flange.ts';
import { readRulesChain, renderRulesChain } from './sheet-metal-rules.ts';

/** The callee an unbend's statement calls. */
export const UNBEND_CALLEE = 'unbend';

/** The callee a rebend's statement calls. */
export const REBEND_CALLEE = 'rebend';

/**
 * How an unbend statement is rendered and placed: `unbend()` for every
 * bend of the part, `unbend(<bends>)` for the picked bend faces — one
 * selector bare, several as a list, as the engine reads its one argument —
 * then `.fixed(<face>)` when a face is kept in place. With picks it lands at
 * the end of the scope they pin; with none, at the end of the active part.
 */
export type UnbendEditOptions = {
  /** The selector parts naming the bends' faces, in pick order; empty for every bend of the part. */
  bends: number[];
  /** The selector part naming the face that stays in place; null leaves the part's first wall there. */
  fixed: number | null;
};

/**
 * An edit of an unbend: the bends the statement's own argument, verbatim,
 * while absent, else the selector parts re-picked for it — an empty list
 * every bend, `unbend()`; the fixed face the statement's own while absent,
 * none for null, else the selector part re-picked for it.
 */
export type UnbendEdit = {
  bends?: number[];
  fixed?: number | null;
};

/**
 * How a rebend statement is rendered and placed: `rebend(<unbend>)`, the
 * unbend it folds back always bound to its variable (producers[0]), so the
 * pair stays written out. It lands after the unbend, at the end of the
 * scope it pins.
 */
export type RebendEditOptions = {
  /** The producer index of the unbend statement. */
  unbend: number;
};

/** An edit of a rebend: the unbend the statement's own argument while absent, else another bound by its call site. */
export type RebendEdit = {
  unbend?: number;
};

/** The unbend arm of {@link ParsedFeatureStatement}. */
export type ParsedUnbend = Extract<ParsedFeatureStatement, { feature: 'unbend' }>;

/** The rebend arm of {@link ParsedFeatureStatement}. */
export type ParsedRebend = Extract<ParsedFeatureStatement, { feature: 'rebend' }>;

/** The refusal of a spec the dialog does not send, with what is wrong when given. */
function malformed(tool: 'unbend' | 'rebend', detail?: string | null): string {
  const refusal = `malformed ${tool} edit spec`;
  return detail ? `${refusal}: ${detail}` : refusal;
}

/** Whether `part` is a selector part index. */
const isPart = (part: unknown): part is number => Number.isInteger(part) && (part as number) >= 0;

/**
 * Render an unbend statement from its argument texts: the bends argument as
 * a whole (null for every bend), the fixed face's selector (null for none),
 * and a `.rules(…)` the statement already has — no dialog writes one, and
 * an edit keeps it as written.
 */
export function renderUnbendStatement(texts: { bends: string | null; fixed: string | null; rules?: string | null }): string {
  return `${UNBEND_CALLEE}(${texts.bends ?? ''})`
    + (texts.fixed === null ? '' : `.fixed(${texts.fixed})`)
    + renderRulesChain(texts.rules ?? null);
}

/**
 * Render a create spec's unbend, each producer under `varFor`'s variable.
 * Shared by the route's preview and the transform, so the previewed text is
 * exactly what the transform writes.
 */
export function renderCreatedUnbend(
  ub: UnbendEditOptions,
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
): string {
  return renderUnbendStatement({
    bends: ub.bends.length === 0 ? null : renderEdges(ub.bends, parts, varFor),
    fixed: ub.fixed === null ? null : renderEdges([ub.fixed], parts, varFor),
  });
}

/** Why an unbend payload is not one the dialog sends, or null: the bends a list of parts, the fixed face one or none. */
function unbendShapeError(ub: { bends?: unknown; fixed?: unknown } | undefined, edit: boolean): string | null {
  if (!ub || typeof ub !== 'object') {
    return 'no unbend payload';
  }
  if (!(edit && ub.bends === undefined) && !(Array.isArray(ub.bends) && ub.bends.every(isPart))) {
    return 'the bends must be a list of selector parts, empty for every bend';
  }
  if (!(edit && ub.fixed === undefined) && ub.fixed !== null && !isPart(ub.fixed)) {
    return 'the fixed face must be a selector part, or null for none';
  }
  return null;
}

/** The selector parts an unbend renders: its bends', then its fixed face's. */
function renderedParts(ub: UnbendEdit): number[] {
  return [...(ub.bends ?? []), ...(ub.fixed === undefined || ub.fixed === null ? [] : [ub.fixed])];
}

/**
 * Why a create spec's unbend cannot be written, or null: the bends selector
 * parts — none for every bend —, the fixed face one more or none, each part
 * one of them, once.
 */
export function unbendCreateError(spec: ApplyFeatureEditSpec): string | null {
  const ub = spec.unbend;
  const refusal = unbendShapeError(ub, false) ?? partsError(renderedParts(ub!), spec);
  return refusal ? malformed('unbend', refusal) : null;
}

/**
 * Read `unbend()` / `unbend(<bends>)` back with its chains, in any order:
 * the bends argument as written (null for every bend), the `.fixed(…)` face
 * as written (null without the chain) and a `.rules(…)` kept as written.
 */
export function parseUnbendChain(
  args: TSNode[],
  recognized: Map<string, ChainSegment>,
  start: number,
  end: number,
): ChainParse {
  if (args.length > 1 || args.some(arg => arg.type === 'spread_element')) {
    return { error: 'unbend() takes the bends as its one argument, or none for every bend — edit it in the source' };
  }
  const fixed = recognized.get('fixed');
  if (fixed && (fixed.args.length !== 1 || fixed.args[0].type === 'spread_element')) {
    return { error: 'the .fixed() chain takes the one face that stays in place — edit it in the source' };
  }
  const rules = readRulesChain(recognized.get('rules'));
  if ('error' in rules) {
    return rules;
  }
  return {
    parsed: {
      feature: 'unbend',
      bendsText: args[0]?.text ?? null,
      fixedText: fixed ? fixed.args[0].text : null,
      rulesText: rules.text,
    },
    start,
    end,
  };
}

/**
 * Render an edited unbend: the bends and the fixed face the edit's, else
 * the statement's own as written; a `.rules(…)` as written. The members
 * after the chains — a `.name('…')` — are the caller's to keep.
 */
export function renderEditedUnbend(
  parsed: ParsedUnbend,
  spec: EditRenderSpec,
  varFor: (producer: number) => string | null,
): { statement: string } | { error: string } {
  const edit = spec.edit?.unbend;
  const refusal = unbendShapeError(edit, true) ?? partsError(renderedParts(edit!), spec);
  if (refusal) {
    return { error: malformed('unbend', refusal) };
  }
  const bends = edit!.bends === undefined
    ? parsed.bendsText
    : edit!.bends.length === 0 ? null : renderEdges(edit!.bends, spec.parts, varFor);
  const fixed = edit!.fixed === undefined
    ? parsed.fixedText
    : edit!.fixed === null ? null : renderEdges([edit!.fixed], spec.parts, varFor);
  return { statement: renderUnbendStatement({ bends, fixed, rules: parsed.rulesText }) };
}

/** Whether producer `i` of `spec` is an unbend statement bound to its variable. */
function isUnbendProducer(spec: Pick<ApplyFeatureEditSpec, 'producers'>, i: unknown): i is number {
  return isPart(i) && i < spec.producers.length
    && spec.producers[i].featureType === UNBEND_CALLEE && spec.producers[i].bind !== false;
}

/** Render a rebend statement: `rebend(<unbend>)`, or `rebend()` for the nearest open unbend. */
export function renderRebendStatement(unbendText: string | null): string {
  return `${REBEND_CALLEE}(${unbendText ?? ''})`;
}

/** Render a create spec's rebend, the unbend under `varFor`'s variable. */
export function renderCreatedRebend(rb: RebendEditOptions, varFor: (producer: number) => string | null): string {
  return renderRebendStatement(varFor(rb.unbend) ?? 'ub');
}

/** Why a create spec's rebend cannot be written, or null: one bound unbend producer, no selector parts. */
export function rebendCreateError(spec: ApplyFeatureEditSpec): string | null {
  const rb = spec.rebend;
  const valid = !!rb && typeof rb === 'object' && isUnbendProducer(spec, rb.unbend)
    && spec.producers.length === 1 && spec.parts.length === 0;
  return valid ? null : malformed('rebend', rb && !isUnbendProducer(spec, rb.unbend) ? 'the unbend is no bound unbend statement' : null);
}

/** Read `rebend()` / `rebend(<unbend>)` back: the unbend argument as written, null for the nearest open one. */
export function parseRebendChain(args: TSNode[], start: number, end: number): ChainParse {
  if (args.length > 1 || args.some(arg => arg.type === 'spread_element')) {
    return { error: 'rebend() takes the unbend it folds back, or none for the nearest — edit it in the source' };
  }
  return { parsed: { feature: 'rebend', unbendText: args[0]?.text ?? null }, start, end };
}

/** Render an edited rebend: the unbend the edit's — bound to its variable — else the statement's own as written. */
export function renderEditedRebend(
  parsed: ParsedRebend,
  spec: EditRenderSpec,
  varFor: (producer: number) => string | null,
): { statement: string } | { error: string } {
  const edit = spec.edit?.rebend;
  if (!edit || typeof edit !== 'object' || spec.parts.length > 0) {
    return { error: malformed('rebend') };
  }
  if (edit.unbend === undefined) {
    return { statement: renderRebendStatement(parsed.unbendText) };
  }
  if (!isUnbendProducer(spec, edit.unbend)) {
    return { error: malformed('rebend', 'the unbend is no bound unbend statement') };
  }
  return { statement: renderRebendStatement(varFor(edit.unbend) ?? spec.producers[edit.unbend].nameHint ?? 'ub') };
}
