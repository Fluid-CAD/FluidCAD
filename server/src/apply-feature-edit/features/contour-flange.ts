// contourFlange(profile[, edges]): option types, statement rendering, chain parsing and the edit renderer.

import type { TSNode } from '../../code-editor/index.ts';
import { anyValueArg } from '../ast/args.ts';
import type { ChainSegment } from '../ast/chain.ts';
import type { ChainParse, ParsedFeatureStatement } from '../parse/parsed-statement.ts';
import { isSketchProducer } from '../producers/predicates.ts';
import { editSourceVar } from '../render/edit-sources.ts';
import type { ApplyFeatureEditSpec, EditRenderSpec, EditSketchSource } from '../spec.ts';
import { formatValue, type ValueExpr } from '../value-expr.ts';
import {
  FLANGE_CORNER_RELIEF,
  FLANGE_MITER,
  placementChains,
  placementError,
  readPlacement,
  readValueText,
  renderEdges,
  type FlangePlacement,
  type ParsedFlangePlacement,
} from './flange.ts';
import { SYMMETRIC } from './flag-option.ts';
import { OperationOption } from './operation-option.ts';
import {
  kFactorError,
  literalOf,
  nonNegativeError,
  positiveError,
  readRulesChain,
  renderRulesChain,
  sheetMetalRulesError,
  type CornerRelief,
  type SheetMetalRulesOptions,
} from './sheet-metal-rules.ts';
import { WordOption } from './word-option.ts';

/** The callee a contour flange's statement calls. */
export const CONTOUR_FLANGE_CALLEE = 'contourFlange';

/** The operations a contour flange takes, the default first: there is no contour flange that removes. */
export const CONTOUR_FLANGE_OPERATION = new OperationOption(['add', 'new'] as const);
export type ContourFlangeOperation = typeof CONTOUR_FLANGE_OPERATION.ops[number];

/** `.side(…)`: which side of the profile the sheet goes to, the default first. Along edges the side is the wall's: the chain is never written. */
export const CONTOUR_FLANGE_SIDE = new WordOption<'left' | 'right' | 'center'>('side', ['left', 'right', 'center']);
export type ContourFlangeSide = typeof CONTOUR_FLANGE_SIDE.words[number];

/**
 * How far a contour flange that starts a part is swept along its sketch
 * plane's normal, the extrude's three extents: one distance
 * (`.distance(d)`), two (`.distance(d1, d2)`, along the normal then
 * against it), or one split in two (`.distance(d).symmetric()`).
 */
export type ContourFlangeExtent =
  | { kind: 'one'; distance: ValueExpr }
  | { kind: 'two'; distance: ValueExpr; distance2: ValueExpr }
  | { kind: 'symmetric'; distance: ValueExpr };

/** A parsed extent: {@link ContourFlangeExtent} with each value as written. */
export type ParsedContourFlangeExtent =
  | { kind: 'one'; distanceText: string }
  | { kind: 'two'; distanceText: string; distance2Text: string }
  | { kind: 'symmetric'; distanceText: string };

/**
 * What a contour flange's dialog decides beside its profile and its edges:
 * the chains of its statement. Starting a part it has an extent and a
 * side; along edges a placement on each edge and, between several edges,
 * the corners' mitre, gap and relief. A create and an edit carry the same
 * record: an edit rewrites the chains from it.
 */
export type ContourFlangeOptions = {
  op: ContourFlangeOperation;
  /** Starting a part: how far the profile is swept; null along edges. */
  extent: ContourFlangeExtent | null;
  /** Starting a part: the side of the profile the sheet goes to; `left` (the default, never written) along edges. */
  side: ContourFlangeSide;
  /** The radius of the sharp corners' bends and the K-factor of every bend; null follows the rules. */
  radius: ValueExpr | null;
  kFactor: ValueExpr | null;
  /** Along edges: how much of each edge it takes; `full` starting a part. */
  placement: FlangePlacement;
  /** Along several edges: whether walls meeting at an outside corner are mitred (the default) or end square. */
  miter: boolean;
  /** Along edges: the gap between walls that meet at a corner; null follows the rules. */
  gap: ValueExpr | null;
  /** Along edges: the corner relief; null follows the rules. */
  cornerRelief: CornerRelief | null;
};

/**
 * How a contour flange statement is rendered and placed:
 * `contourFlange(<sketch>)` or `contourFlange(<sketch>, <edges>)` — the
 * sketch always bound (producers[0]), the edges one selector expression
 * or a list of them — then its chains.
 */
export type ContourFlangeEditOptions = ContourFlangeOptions & {
  /** The selector parts naming the edges, or the narrow faces picked for them, in pick order; empty for one that starts a part. */
  edges: number[];
  /**
   * The rules to state with the contour flange when the part it lands in
   * states none — only for one that starts a part, as a tab's: a
   * `sheetMetal(…)` written at the top of that part in the same edit.
   */
  rules?: SheetMetalRulesOptions;
};

/**
 * An edit of a contour flange: every option restated; the profile the
 * statement's own while absent, else another sketch; the edge argument the
 * statement's own, verbatim, while absent, else the selector parts
 * re-picked for it, the whole argument.
 */
export type ContourFlangeEdit = ContourFlangeOptions & {
  profile?: EditSketchSource;
  edges?: number[];
};

/** The contour flange arm of {@link ParsedFeatureStatement}. */
export type ParsedContourFlange = Extract<ParsedFeatureStatement, { feature: 'contour-flange' }>;

/** The refusal of a spec the dialog does not send, with what is wrong when given. */
function malformed(detail?: string | null): string {
  const refusal = 'malformed contour flange edit spec';
  return detail ? `${refusal}: ${detail}` : refusal;
}

/** The `.distance(…)` chain of an extent and its `.symmetric()`; nothing along edges. */
function extentChains(extent: ContourFlangeExtent | null): string {
  if (extent === null) {
    return '';
  }
  if (extent.kind === 'two') {
    return `.distance(${formatValue(extent.distance)}, ${formatValue(extent.distance2)})`;
  }
  return `.distance(${formatValue(extent.distance)})` + SYMMETRIC.chain(extent.kind === 'symmetric');
}

/**
 * Render a contour flange statement from its argument texts and its
 * options, the chains in canonical order, each only when set. `texts.edges`
 * is the edge argument as a whole — one selector or a list — or null for
 * one that starts a part. `rules` is the argument of a `.rules(…)` the
 * statement already has: no dialog writes one, and an edit keeps it as
 * written.
 */
export function renderContourFlangeStatement(
  cf: ContourFlangeOptions,
  texts: { profile: string; edges: string | null; rules?: string | null },
): string {
  const args = texts.edges === null ? texts.profile : `${texts.profile}, ${texts.edges}`;
  return `${CONTOUR_FLANGE_CALLEE}(${args})`
    + extentChains(cf.extent)
    + CONTOUR_FLANGE_SIDE.chain(cf.side)
    + (cf.radius === null ? '' : `.radius(${formatValue(cf.radius)})`)
    + (cf.kFactor === null ? '' : `.kFactor(${formatValue(cf.kFactor)})`)
    + placementChains(cf.placement)
    + FLANGE_MITER.chain(cf.miter)
    + (cf.gap === null ? '' : `.gap(${formatValue(cf.gap)})`)
    + FLANGE_CORNER_RELIEF.chain(cf.cornerRelief)
    + renderRulesChain(texts.rules ?? null)
    + CONTOUR_FLANGE_OPERATION.chain(cf.op);
}

/**
 * Render a create spec's contour flange, each producer under `varFor`'s
 * variable. Shared by the route's preview and the transform, so the
 * previewed text is exactly what the transform writes.
 */
export function renderCreatedContourFlange(
  cf: ContourFlangeEditOptions,
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
): string {
  return renderContourFlangeStatement(cf, {
    profile: varFor(0) ?? 's',
    edges: cf.edges.length === 0 ? null : renderEdges(cf.edges, parts, varFor),
  });
}

/** Why an extent cannot be written, or null: the extrude's three forms, with the literals the engine would refuse refused. */
function extentError(extent: ContourFlangeExtent | null | undefined): string | null {
  switch (extent?.kind) {
    case 'one':
    case 'symmetric':
      return positiveError(extent.distance, 'the distance');
    case 'two': {
      const each = nonNegativeError(extent.distance, 'the distance') ?? nonNegativeError(extent.distance2, 'the second distance');
      if (each) {
        return each;
      }
      const [one, two] = [literalOf(extent.distance), literalOf(extent.distance2)];
      return one === 0 && two === 0 ? 'the two distances must not both be 0' : null;
    }
    default:
      return 'extent must be {kind: "one"|"symmetric", distance} or {kind: "two", distance, distance2}';
  }
}

/**
 * Why a contour flange's options cannot be written, or null. A literal the
 * engine would refuse is refused here in the same terms; an expression is
 * the build's to check. `alongEdges` says which of the two forms the
 * statement is: starting a part it takes an extent and a side and none of
 * the edges' options; along edges, the other way round.
 */
export function contourFlangeOptionsError(cf: ContourFlangeOptions | undefined, alongEdges: boolean): string | null {
  if (!cf || typeof cf !== 'object') {
    return 'malformed contour flange options';
  }
  if (!CONTOUR_FLANGE_OPERATION.has(cf.op)) {
    return CONTOUR_FLANGE_OPERATION.refusal;
  }
  if (!CONTOUR_FLANGE_SIDE.has(cf.side)) {
    return CONTOUR_FLANGE_SIDE.refusal;
  }
  if (typeof cf.miter !== 'boolean') {
    return FLANGE_MITER.refusal;
  }
  if (!FLANGE_CORNER_RELIEF.has(cf.cornerRelief)) {
    return FLANGE_CORNER_RELIEF.refusal;
  }
  if (alongEdges) {
    if (cf.extent !== null) {
      return 'along edges a contour flange takes no extent: it runs the length of each edge';
    }
    if (cf.side !== CONTOUR_FLANGE_SIDE.words[0]) {
      return 'along edges a contour flange takes no side: the sheet continues the wall';
    }
  } else {
    const extent = extentError(cf.extent);
    if (extent) {
      return extent;
    }
    if (cf.placement?.kind !== 'full' || !cf.miter || cf.gap !== null || cf.cornerRelief !== null) {
      return 'a contour flange that starts a part takes no width, mitre, gap or corner relief: those are for edges';
    }
  }
  return (cf.radius === null ? null : positiveError(cf.radius, 'the bend radius'))
    ?? (cf.kFactor === null ? null : kFactorError(cf.kFactor))
    ?? (cf.gap === null ? null : positiveError(cf.gap, 'the gap'))
    ?? placementError(cf.placement);
}

/** Why the selector parts do not account for the edges, or null: each part an edge, once. */
export function partsError(edges: number[], spec: Pick<ApplyFeatureEditSpec, 'parts'>): string | null {
  const valid = Array.isArray(edges)
    && edges.every(part => Number.isInteger(part) && part >= 0 && part < spec.parts.length)
    && edges.length === spec.parts.length && new Set(edges).size === edges.length;
  return valid ? null : 'every selector part is one of the edges, once';
}

/**
 * Why a create spec's contour flange cannot be written, or null: the
 * profile sketch is producers[0], bound; the edges selector parts, none for
 * one that starts a part; the options those of its form; rules only for
 * one that starts a part.
 */
export function contourFlangeCreateError(spec: ApplyFeatureEditSpec): string | null {
  const cf = spec.contourFlange;
  if (!cf || !Array.isArray(cf.edges)) {
    return malformed();
  }
  const alongEdges = cf.edges.length > 0;
  const refusal = contourFlangeOptionsError(cf, alongEdges)
    ?? (spec.producers.length >= 1 && isSketchProducer(spec, 0) ? null : 'the profile is no sketch')
    ?? partsError(cf.edges, spec)
    ?? (cf.rules !== undefined && alongEdges ? 'along edges the rules are the part\'s: no thickness is stated with it' : null)
    ?? (cf.rules === undefined ? null : sheetMetalRulesError(cf.rules));
  return refusal ? malformed(refusal) : null;
}

/** `.distance(d)`, `.distance(d1, d2)` and `.symmetric()` read back as the one extent they make; null when there is no `.distance()`. */
function readExtent(recognized: Map<string, ChainSegment>): { extent: ParsedContourFlangeExtent | null } | { error: string } {
  const distance = recognized.get('distance');
  const symmetric = SYMMETRIC.read(recognized.get('symmetric'));
  if ('error' in symmetric) {
    return symmetric;
  }
  if (!distance) {
    return symmetric.value
      ? { error: 'the contour flange chains .symmetric() without a .distance() — edit it in the source' }
      : { extent: null };
  }
  if (distance.args.length < 1 || distance.args.length > 2
    || distance.args.some(arg => arg.type === 'spread_element' || anyValueArg(arg) === null)) {
    return { error: 'the .distance() arguments are not one or two plain numbers or expressions — edit it in the source' };
  }
  const [one, two] = distance.args;
  if (two) {
    return symmetric.value
      ? { error: 'the contour flange chains .symmetric() beside two distances — edit it in the source' }
      : { extent: { kind: 'two', distanceText: one.text, distance2Text: two.text } };
  }
  return { extent: { kind: symmetric.value ? 'symmetric' : 'one', distanceText: one.text } };
}

/**
 * Read `contourFlange(profile)` / `contourFlange(profile, edges)` back with
 * its chains, in any order: the profile and the edge argument as written,
 * every value as written, each word as the choice it names, the distance
 * chains as the one extent they make and the width chains as the one
 * placement they make. `.add()`, the default operation, is read as
 * written. The chains a contour flange does not take are left to the
 * source, where the build says the engine's refusal.
 */
export function parseContourFlangeChain(
  args: TSNode[],
  recognized: Map<string, ChainSegment>,
  start: number,
  end: number,
): ChainParse {
  if (args.length < 1 || args.length > 2 || args.some(arg => arg.type === 'spread_element')) {
    return { error: 'contourFlange() takes a sketch and, along edges, its edges — edit it in the source' };
  }
  const foreign = ['remove', 'scope', 'region'].find(name => recognized.has(name));
  if (foreign) {
    return { error: `a contour flange takes no .${foreign}() — edit it in the source` };
  }
  const [profile, edges] = args;
  const extent = readExtent(recognized);
  if ('error' in extent) {
    return extent;
  }
  const side = CONTOUR_FLANGE_SIDE.read(recognized.get('side'));
  if ('error' in side) {
    return side;
  }
  const radius = readValueText(recognized.get('radius'), 'radius');
  if ('error' in radius) {
    return radius;
  }
  const kFactor = readValueText(recognized.get('kFactor'), 'kFactor');
  if ('error' in kFactor) {
    return kFactor;
  }
  const placement = readPlacement(recognized);
  if ('error' in placement) {
    return placement;
  }
  const miter = FLANGE_MITER.read(recognized.get('miter'));
  if ('error' in miter) {
    return miter;
  }
  const gap = readValueText(recognized.get('gap'), 'gap');
  if ('error' in gap) {
    return gap;
  }
  const cornerRelief = FLANGE_CORNER_RELIEF.read(recognized.get('cornerRelief'));
  if ('error' in cornerRelief) {
    return cornerRelief;
  }
  const rules = readRulesChain(recognized.get('rules'));
  if ('error' in rules) {
    return rules;
  }
  const operation = CONTOUR_FLANGE_OPERATION.read(recognized);
  if ('error' in operation) {
    return operation;
  }
  return {
    parsed: {
      feature: 'contour-flange',
      op: operation.value,
      profileText: profile.text,
      edgeText: edges?.text ?? null,
      extent: extent.extent,
      side: side.value,
      radiusText: radius.text,
      kFactorText: kFactor.text,
      placement: placement.placement as ParsedFlangePlacement,
      miter: miter.value,
      gapText: gap.text,
      cornerRelief: cornerRelief.value,
      rulesText: rules.text,
    },
    start,
    end,
  };
}

/**
 * Render an edited contour flange: every option as the edit gives it; the
 * profile the edit's sketch, else the statement's own; the edge argument
 * the statement's own, verbatim, while kept, or its new picks; a
 * `.rules(…)` as written. The members after the chains — a `.name('…')` —
 * are the caller's to keep.
 */
export function renderEditedContourFlange(
  parsed: ParsedContourFlange,
  spec: EditRenderSpec,
  varFor: (producer: number) => string | null,
): { statement: string } | { error: string } {
  const edit = spec.edit?.contourFlange;
  if (!edit) {
    return { error: malformed() };
  }
  const alongEdges = edit.edges !== undefined ? edit.edges.length > 0 : parsed.edgeText !== null;
  const refusal = contourFlangeOptionsError(edit, alongEdges)
    ?? (edit.edges === undefined ? null : partsError(edit.edges, spec))
    ?? (edit.edges === undefined && spec.parts.length > 0 ? 'the statement keeps its edges: no selector part is re-picked' : null);
  if (refusal) {
    return { error: malformed(refusal) };
  }
  let profileText = parsed.profileText;
  if (edit.profile !== undefined && edit.profile.kind !== 'keep') {
    const varName = editSourceVar(spec, edit.profile.producer, varFor);
    if (typeof varName !== 'string') {
      return varName;
    }
    profileText = varName;
  }
  const edges = edit.edges === undefined
    ? parsed.edgeText
    : edit.edges.length === 0 ? null : renderEdges(edit.edges, spec.parts, varFor);
  return {
    statement: renderContourFlangeStatement(edit, { profile: profileText, edges, rules: parsed.rulesText }),
  };
}
