// flange(length, edges): option types, statement rendering, chain parsing and the edit renderer.

import type { FlangeMeasure, FlangePosition } from '../../../../lib/dist/features/sheet-metal/flange-geometry.js';
import type { TSNode } from '../../code-editor/index.ts';
import { anyValueArg, booleanArgValue, choiceArgValue, objectLiteralEntries } from '../ast/args.ts';
import type { ChainSegment } from '../ast/chain.ts';
import type { ChainParse, ParsedFeatureStatement } from '../parse/parsed-statement.ts';
import { isPlaneProducer } from '../producers/predicates.ts';
import { renderSelectorPartExpr } from '../render/selectors.ts';
import type { ApplyFeatureEditSpec, EditRenderSpec } from '../spec.ts';
import { formatValue, validValueExpr, type ValueExpr } from '../value-expr.ts';
import { FLIP } from './flag-option.ts';
import { OperationOption } from './operation-option.ts';
import { renderRepeatPlaneExpr, type RepeatEditPlane, type RepeatPlaneSpec } from './repeat.ts';
import {
  BEND_RELIEF,
  BEND_RELIEFS,
  CORNER_RELIEFS,
  kFactorError,
  literalOf,
  nonNegativeError,
  positiveError,
  readChainedValue,
  readReliefSize,
  readRulesChain,
  renderReliefSize,
  renderRulesChain,
  type BendRelief,
  type CornerRelief,
  type ReliefSize,
} from './sheet-metal-rules.ts';
import { WordOption } from './word-option.ts';

/** The callee a flange's statement calls. */
export const FLANGE_CALLEE = 'flange';

/** The operations a flange takes, the default first: there is no flange that removes. */
export const FLANGE_OPERATION = new OperationOption(['add', 'new'] as const);
export type FlangeOperation = typeof FLANGE_OPERATION.ops[number];

/** `.position(…)`: where the flange sits relative to the plane of the wall's edge, the default first. */
export const FLANGE_POSITION = new WordOption<FlangePosition>('position', ['material-inside', 'material-outside', 'bend-outside']);

/** `.from(…)`: what the length is measured from, the default first. */
export const FLANGE_FROM = new WordOption<FlangeMeasure>('from', ['outer', 'inner', 'bend']);

/** The end of the edge an `.offset(…)` is measured from, the default first. */
export const FLANGE_OFFSET_ENDS = ['start', 'end'] as const;

/** The bend angle of a statement that chains no `.angle()`, in degrees: square to the wall. */
export const FLANGE_DEFAULT_ANGLE = 90;

/**
 * How much of its edge a flange takes: all of it; a width centred on it
 * (`.width(w)`); a width at a distance from one end (`.width(w).offset(o)`,
 * `.offset(o, 'end')`); or what two distances leave, one from each end
 * (`.inset(a, b)`).
 */
export type FlangePlacement =
  | { kind: 'full' }
  | { kind: 'centred'; width: ValueExpr }
  | { kind: 'start' | 'end'; width: ValueExpr; offset: ValueExpr }
  | { kind: 'both'; start: ValueExpr; end: ValueExpr };

/** `.relief(type, { depth, width })`: the flange's own bend relief, each size null when left to the rules. */
export type FlangeRelief = ReliefSize & { type: BendRelief };

/**
 * `.cornerRelief(type)`: the flange's own corner relief, or null for the
 * rules'. Unlike the rules' statement there is no default word: any of the
 * three, the rules' default among them, is written once chosen.
 */
export const FLANGE_CORNER_RELIEF = {
  /** Whether `value` is null (the rules') or one of the types. */
  has(value: unknown): value is CornerRelief | null {
    return value === null || (CORNER_RELIEFS as readonly unknown[]).includes(value);
  },
  chain(value: CornerRelief | null): string {
    return value === null ? '' : `.cornerRelief('${value}')`;
  },
  read(segment: ChainSegment | undefined): { value: CornerRelief | null } | { error: string } {
    if (!segment) {
      return { value: null };
    }
    const value = segment.args.length === 1 ? choiceArgValue(segment.args[0], CORNER_RELIEFS) : null;
    return value === null
      ? { error: `the .cornerRelief() argument is not ${CORNER_RELIEFS.map(word => `'${word}'`).join(' or ')} — edit it in the source` }
      : { value };
  },
  /** A request's field: absent reads as the rules' (null). */
  fromRequest(raw: unknown): { value: CornerRelief | null } | { error: string } {
    const value = raw === undefined ? null : raw;
    return FLANGE_CORNER_RELIEF.has(value) ? { value } : { error: FLANGE_CORNER_RELIEF.refusal };
  },
  refusal: `cornerRelief must be null or ${CORNER_RELIEFS.map(word => `"${word}"`).join(' or ')}`,
} as const;

/**
 * `.miter(on)`: whether walls meeting at an outside corner are mitred —
 * on, the default, which a statement leaves out — or end square, written
 * `.miter(false)`.
 */
export const FLANGE_MITER = {
  chain(on: boolean): string {
    return on ? '' : '.miter(false)';
  },
  /** `.miter()` and `.miter(true)` read as on, `.miter(false)` as off; the chain left out is on. */
  read(segment: ChainSegment | undefined): { value: boolean } | { error: string } {
    if (!segment || segment.args.length === 0) {
      return { value: true };
    }
    const value = segment.args.length === 1 ? booleanArgValue(segment.args[0]) : null;
    return value === null ? { error: 'the .miter() argument is not true or false — edit it in the source' } : { value };
  },
  /** A request's field: absent (undefined or null) reads as on; anything else must be a boolean. */
  fromRequest(raw: unknown): { value: boolean } | { error: string } {
    if (raw === undefined || raw === null) {
      return { value: true };
    }
    return typeof raw === 'boolean' ? { value: raw } : { error: FLANGE_MITER.refusal };
  },
  refusal: 'miter must be a boolean',
} as const;

/**
 * What a flange's dialog decides beside its edge and where its wall ends:
 * the chains of its statement. A create and an edit carry the same record:
 * an edit rewrites the chains from it.
 */
export type FlangeOptions = {
  op: FlangeOperation;
  /** The bend angle; null leaves it to the default, and so does a literal 90. */
  angle: ValueExpr | null;
  flip: boolean;
  position: FlangePosition;
  from: FlangeMeasure;
  /** The bend's own radius and K-factor; null follows the rules. */
  radius: ValueExpr | null;
  kFactor: ValueExpr | null;
  placement: FlangePlacement;
  /** The flange's own bend relief; null follows the rules. */
  relief: FlangeRelief | null;
  /** Whether walls meeting at an outside corner are mitred (the default) or end square. */
  miter: boolean;
  /** The gap between walls that meet at a corner; null follows the rules. */
  gap: ValueExpr | null;
  /** The flange's own corner relief; null follows the rules. */
  cornerRelief: CornerRelief | null;
};

/**
 * How a flange statement is rendered and placed: `flange(<length>, <edges>)`,
 * or `flange(<edges>).upTo(<target>)` — the edges one selector expression,
 * or a list of them where they synthesized to several; the target an origin
 * plane by name, a plane statement by its variable or a face by its
 * selector — then its chains. It lands at the end of the scope its edges
 * pin, where the picked edges are known to resolve.
 */
export type FlangeEditOptions = FlangeOptions & {
  /** The selector parts naming the edges, or the narrow faces picked for them, in pick order: one or more. */
  edges: number[];
  /** The wall's length; null for a wall that ends on `upTo`. */
  length: ValueExpr | null;
  /** The target the wall ends on; null for a wall with a length. */
  upTo: RepeatPlaneSpec | null;
};

/**
 * An edit of a flange: every option restated; the edge argument the
 * statement's own, verbatim, while absent, else the selector parts re-picked
 * for it, the whole argument; the target kept as written, re-sourced, or
 * null for a wall with a length — the edit's, else the one the statement has.
 */
export type FlangeEdit = FlangeOptions & {
  edges?: number[];
  length?: ValueExpr | null;
  upTo: RepeatEditPlane | null;
};

/** The flange arm of {@link ParsedFeatureStatement}. */
export type ParsedFlange = Extract<ParsedFeatureStatement, { feature: 'flange' }>;

/** A parsed flange's placement: {@link FlangePlacement} with each value as written. */
export type ParsedFlangePlacement =
  | { kind: 'full' }
  | { kind: 'centred'; widthText: string }
  | { kind: 'start' | 'end'; widthText: string; offsetText: string }
  | { kind: 'both'; startText: string; endText: string };

/** The refusal of a spec the dialog does not send, with what is wrong when given. */
function malformed(detail?: string | null): string {
  const refusal = 'malformed flange edit spec';
  return detail ? `${refusal}: ${detail}` : refusal;
}

/** The width chains: `.width()`, `.width().offset()` or `.inset()`, nothing for the whole edge. */
export function placementChains(placement: FlangePlacement): string {
  if (placement.kind === 'full') {
    return '';
  }
  if (placement.kind === 'both') {
    return `.inset(${formatValue(placement.start)}, ${formatValue(placement.end)})`;
  }
  const width = `.width(${formatValue(placement.width)})`;
  if (placement.kind === 'centred') {
    return width;
  }
  return `${width}.offset(${formatValue(placement.offset)}${placement.kind === 'end' ? `, '${placement.kind}'` : ''})`;
}

/** The `.relief(…)` chain: the type, then the sizes given; nothing when the rules' relief stands. */
export function reliefChain(relief: FlangeRelief | null): string {
  if (relief === null) {
    return '';
  }
  const size = renderReliefSize(relief);
  return `.relief('${relief.type}'${size === null ? '' : `, ${size}`})`;
}

/**
 * Render a flange statement from its argument texts and its options, the
 * chains in canonical order, each only when set. `texts.edge` is the edge
 * argument as a whole: one selector, or a list. `from` is never written
 * beside a target: the wall then ends on it. `rules` is the argument of a
 * `.rules(…)` the statement already has: no dialog writes one, and an edit
 * keeps it as written.
 */
export function renderFlangeStatement(
  fg: FlangeOptions,
  texts: { edge: string; length: string | null; upTo: string | null; rules?: string | null },
): string {
  const args = texts.length === null ? texts.edge : `${texts.length}, ${texts.edge}`;
  return `${FLANGE_CALLEE}(${args})`
    + (fg.angle === null || literalOf(fg.angle) === FLANGE_DEFAULT_ANGLE ? '' : `.angle(${formatValue(fg.angle)})`)
    + FLIP.chain(fg.flip)
    + FLANGE_POSITION.chain(fg.position)
    + (texts.upTo === null ? FLANGE_FROM.chain(fg.from) : `.upTo(${texts.upTo})`)
    + (fg.radius === null ? '' : `.radius(${formatValue(fg.radius)})`)
    + (fg.kFactor === null ? '' : `.kFactor(${formatValue(fg.kFactor)})`)
    + placementChains(fg.placement)
    + FLANGE_MITER.chain(fg.miter)
    + (fg.gap === null ? '' : `.gap(${formatValue(fg.gap)})`)
    + reliefChain(fg.relief)
    + FLANGE_CORNER_RELIEF.chain(fg.cornerRelief)
    + renderRulesChain(texts.rules ?? null)
    + FLANGE_OPERATION.chain(fg.op);
}

/** A selector part of `parts` as the statement writes it. */
function renderPart(
  part: number,
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
): string {
  const selector = parts[part];
  return renderSelectorPartExpr(selector, selector.producer === null ? null : varFor(selector.producer), varFor);
}

/**
 * A target as `.upTo(…)` takes it: an origin plane by name, a plane
 * statement by its variable, a picked face by its selector — the face
 * itself, where a mirror wraps it in `plane(…)`.
 */
function renderTarget(
  target: RepeatPlaneSpec,
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
): string {
  return target.kind === 'selector' ? renderPart(target.part, parts, varFor) : renderRepeatPlaneExpr(target, parts, varFor);
}

/** The edge argument of `edges`: the one selector bare, several as a list. */
export function renderEdges(
  edges: number[],
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
): string {
  const exprs = edges.map(part => renderPart(part, parts, varFor));
  return exprs.length === 1 ? exprs[0] : `[${exprs.join(', ')}]`;
}

/**
 * Render a create spec's flange, each producer under `varFor`'s variable.
 * Shared by the route's preview and the transform, so the previewed text is
 * exactly what the transform writes.
 */
export function renderCreatedFlange(
  fg: FlangeEditOptions,
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
): string {
  return renderFlangeStatement(fg, {
    edge: renderEdges(fg.edges, parts, varFor),
    length: fg.length === null ? null : formatValue(fg.length),
    upTo: fg.upTo === null ? null : renderTarget(fg.upTo, parts, varFor),
  });
}

/** Why a placement cannot be written, or null. */
export function placementError(placement: FlangePlacement | undefined): string | null {
  switch (placement?.kind) {
    case 'full':
      return null;
    case 'centred':
      return positiveError(placement.width, 'the width');
    case 'start':
    case 'end':
      return positiveError(placement.width, 'the width') ?? nonNegativeError(placement.offset, 'the offset');
    case 'both':
      return nonNegativeError(placement.start, 'the inset from the start') ?? nonNegativeError(placement.end, 'the inset from the end');
    default:
      return 'placement must be {kind: "full"}, {kind: "centred", width}, {kind: "start"|"end", width, offset} or {kind: "both", start, end}';
  }
}

/** Why a relief cannot be written, or null: one of the types, a tear with no size, any other with the sizes the rules take. */
export function reliefError(relief: FlangeRelief | null | undefined): string | null {
  if (relief === null) {
    return null;
  }
  if (typeof relief !== 'object' || !BEND_RELIEF.has(relief.type)) {
    return `relief must be null or {type: ${BEND_RELIEFS.map(word => `"${word}"`).join('|')}, depth?, width?}`;
  }
  if (relief.type === 'tear' && (relief.depth !== null || relief.width !== null)) {
    return 'a tear relief takes no depth and no width';
  }
  return (relief.depth === null ? null : nonNegativeError(relief.depth, 'the relief depth'))
    ?? (relief.width === null ? null : positiveError(relief.width, 'the relief width'));
}

/**
 * Why a flange's options cannot be written, or null. A literal the engine
 * would refuse is refused here in the same terms; an expression is the
 * build's to check.
 */
export function flangeOptionsError(fg: FlangeOptions | undefined): string | null {
  if (!fg || typeof fg !== 'object') {
    return 'malformed flange options';
  }
  if (!FLANGE_OPERATION.has(fg.op)) {
    return FLANGE_OPERATION.refusal;
  }
  if (typeof fg.flip !== 'boolean') {
    return FLIP.refusal;
  }
  if (!FLANGE_POSITION.has(fg.position)) {
    return FLANGE_POSITION.refusal;
  }
  if (!FLANGE_FROM.has(fg.from)) {
    return FLANGE_FROM.refusal;
  }
  if (fg.angle !== null) {
    const literal = validValueExpr(fg.angle) ? literalOf(fg.angle) : Number.NaN;
    if (Number.isNaN(literal) || (literal !== null && (literal <= 0 || literal >= 180))) {
      return 'the angle must be a number more than 0 and less than 180, or an expression';
    }
  }
  if (typeof fg.miter !== 'boolean') {
    return FLANGE_MITER.refusal;
  }
  if (!FLANGE_CORNER_RELIEF.has(fg.cornerRelief)) {
    return FLANGE_CORNER_RELIEF.refusal;
  }
  return (fg.radius === null ? null : positiveError(fg.radius, 'the bend radius'))
    ?? (fg.kFactor === null ? null : kFactorError(fg.kFactor))
    ?? (fg.gap === null ? null : positiveError(fg.gap, 'the gap'))
    ?? placementError(fg.placement)
    ?? reliefError(fg.relief);
}

/**
 * Why a wall cannot end as asked, or null: at a length or on a target, one
 * of the two, and a length measured from the default corner alone beside a
 * target — the engine refuses `.from()` there.
 */
export function flangeExtentError(hasLength: boolean, hasTarget: boolean, from: FlangeMeasure): string | null {
  if (hasLength === hasTarget) {
    return hasLength
      ? 'a flange takes a length or an upTo target, not both'
      : 'a flange needs a length, or an upTo target to end the wall on';
  }
  return hasTarget && from !== FLANGE_FROM.words[0]
    ? `from must be "${FLANGE_FROM.words[0]}" beside an upTo target: the wall ends on the target`
    : null;
}

/** Why a target is none the spec can render, or null. */
function targetError(target: RepeatPlaneSpec, spec: Pick<ApplyFeatureEditSpec, 'producers' | 'parts'>): string | null {
  if (target?.kind === 'standard') {
    return target.plane === 'xy' || target.plane === 'xz' || target.plane === 'yz' ? null : 'the target names no origin plane';
  }
  if (target?.kind === 'plane') {
    return isPlaneProducer(spec as ApplyFeatureEditSpec, target.producer) ? null : 'the target references a non-plane producer';
  }
  return target?.kind === 'selector' ? null : 'the target is of an unknown kind';
}

/** Why the selector parts the statement renders do not account for the spec's, or null: each belongs to the edges or to the target, once. */
function partsError(rendered: number[], spec: Pick<ApplyFeatureEditSpec, 'parts'>): string | null {
  const valid = rendered.every(part => Number.isInteger(part) && part >= 0 && part < spec.parts.length)
    && rendered.length === spec.parts.length && new Set(rendered).size === rendered.length;
  return valid ? null : 'every selector part belongs to the edges or to the target, once';
}

/** Why `edges` names no edge parts, or null: a list of one or more part indices. */
export function edgesError(edges: unknown): string | null {
  return Array.isArray(edges) && edges.length > 0 ? null : 'edges must be a list of one or more selector parts';
}

/**
 * Why a create spec's flange cannot be written, or null: its options, a
 * length or a target, the edges one or more selector parts and the target
 * one the spec can render.
 */
export function flangeCreateError(spec: ApplyFeatureEditSpec): string | null {
  const fg = spec.flange;
  const refusal = flangeOptionsError(fg);
  if (!fg || refusal) {
    return malformed(fg ? refusal : null);
  }
  const extent = edgesError(fg.edges)
    ?? flangeExtentError(fg.length !== null, fg.upTo !== null, fg.from)
    ?? (fg.length === null ? null : positiveError(fg.length, 'the length'))
    ?? (fg.upTo === null ? null : targetError(fg.upTo, spec))
    ?? partsError([...fg.edges, ...(fg.upTo?.kind === 'selector' ? [fg.upTo.part] : [])], spec);
  return extent ? malformed(extent) : null;
}

/** The text of a chain's one plain value, as written; null when the statement leaves the chain out. */
export function readValueText(segment: ChainSegment | undefined, method: string): { text: string | null } | { error: string } {
  const value = readChainedValue(segment, method);
  return 'error' in value ? value : { text: segment ? segment.args[0].text : null };
}

/**
 * The width chains read back as the one placement they make. `.offset()`
 * places a `.width()`, and `.inset()` stands in for both: any other mix is
 * one the engine refuses or ignores, and no dialog shows it. `tool` names
 * the statement in a refusal.
 */
export function readPlacement(
  recognized: Map<string, ChainSegment>,
  tool = 'flange',
): { placement: ParsedFlangePlacement } | { error: string } {
  const width = readValueText(recognized.get('width'), 'width');
  if ('error' in width) {
    return width;
  }
  const offset = recognized.get('offset');
  const inset = recognized.get('inset');
  if (inset) {
    if (width.text !== null || offset) {
      return { error: `the ${tool} chains .inset() beside .width() or .offset() — edit it in the source` };
    }
    if (inset.args.length !== 2 || inset.args.some(arg => arg.type === 'spread_element' || anyValueArg(arg) === null)) {
      return { error: 'the .inset() arguments are not two plain numbers or expressions — edit it in the source' };
    }
    return { placement: { kind: 'both', startText: inset.args[0].text, endText: inset.args[1].text } };
  }
  if (!offset) {
    return { placement: width.text === null ? { kind: 'full' } : { kind: 'centred', widthText: width.text } };
  }
  if (width.text === null) {
    return { error: `the ${tool} chains .offset() without a .width() — edit it in the source` };
  }
  const [distance, end] = offset.args;
  if (offset.args.length < 1 || offset.args.length > 2 || distance.type === 'spread_element' || anyValueArg(distance) === null) {
    return { error: 'the .offset() argument is not a plain number or expression — edit it in the source' };
  }
  const from = end === undefined ? FLANGE_OFFSET_ENDS[0] : choiceArgValue(end, FLANGE_OFFSET_ENDS);
  if (from === null) {
    return { error: `the .offset() end is not ${FLANGE_OFFSET_ENDS.map(word => `'${word}'`).join(' or ')} — edit it in the source` };
  }
  return { placement: { kind: from, widthText: width.text, offsetText: distance.text } };
}

/** `.relief(type, { depth, width })` read back: null when the statement leaves it out, each size as written. */
export function readRelief(segment: ChainSegment | undefined): { relief: ParsedFlange['relief'] } | { error: string } {
  if (!segment) {
    return { relief: null };
  }
  const [word, object] = segment.args;
  const type = segment.args.length >= 1 && segment.args.length <= 2 ? choiceArgValue(word, BEND_RELIEFS) : null;
  if (type === null) {
    return { error: `the .relief() type is not ${BEND_RELIEFS.map(name => `'${name}'`).join(' or ')} — edit it in the source` };
  }
  const size = object === undefined ? { depth: null, width: null } : readReliefSize(object);
  if (size === null) {
    return { error: 'the .relief() size is not an object of a depth and a width — edit it in the source' };
  }
  const entries = object === undefined ? null : objectLiteralEntries(object);
  return { relief: { type, depthText: entries?.get('depth')?.text ?? null, widthText: entries?.get('width')?.text ?? null } };
}

/**
 * Read `flange(length, edges)` / `flange(edges).upTo(target)` back with its
 * chains, in any order: the edge argument as written — one selector or a
 * list —, every value as written, each word as the choice it names, the
 * width chains as the one placement they make. `.add()`, the default
 * operation, is read as written. A statement with a length and a target, or
 * with neither, and the chains a flange does not take are left to the
 * source, where the build says the engine's refusal.
 */
export function parseFlangeChain(
  args: TSNode[],
  recognized: Map<string, ChainSegment>,
  start: number,
  end: number,
): ChainParse {
  if (args.length < 1 || args.length > 2 || args.some(arg => arg.type === 'spread_element')) {
    return { error: 'flange() takes a length and its edges, or its edges alone — edit it in the source' };
  }
  const foreign = ['remove', 'scope'].find(name => recognized.has(name));
  if (foreign) {
    return { error: `a flange takes no .${foreign}() — edit it in the source` };
  }
  const [length, edge] = args.length === 2 ? args : [null, args[0]];
  if (length !== null && anyValueArg(length) === null) {
    return { error: 'the flange length is not a plain number or expression — edit it in the source' };
  }
  const upTo = recognized.get('upTo');
  if (upTo && (upTo.args.length !== 1 || upTo.args[0].type === 'spread_element')) {
    return { error: 'the .upTo() chain takes the one target — edit it in the source' };
  }
  if ((length === null) !== (upTo !== undefined)) {
    return {
      error: length === null
        ? 'the flange has neither a length nor an .upTo() target — edit it in the source'
        : 'the flange has both a length and an .upTo() target — edit it in the source',
    };
  }
  const angle = readValueText(recognized.get('angle'), 'angle');
  if ('error' in angle) {
    return angle;
  }
  const flip = FLIP.read(recognized.get('flip'));
  if ('error' in flip) {
    return flip;
  }
  const position = FLANGE_POSITION.read(recognized.get('position'));
  if ('error' in position) {
    return position;
  }
  const from = FLANGE_FROM.read(recognized.get('from'));
  if ('error' in from) {
    return from;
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
  const relief = readRelief(recognized.get('relief'));
  if ('error' in relief) {
    return relief;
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
  const operation = FLANGE_OPERATION.read(recognized);
  if ('error' in operation) {
    return operation;
  }
  return {
    parsed: {
      feature: 'flange',
      op: operation.value,
      edgeText: edge.text,
      lengthText: length?.text ?? null,
      upToText: upTo ? upTo.args[0].text : null,
      angleText: angle.text,
      flip: flip.value,
      position: position.value,
      from: from.value,
      radiusText: radius.text,
      kFactorText: kFactor.text,
      placement: placement.placement,
      relief: relief.relief,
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
 * Render an edited flange: every option as the edit gives it; the edge
 * argument the statement's own, verbatim, while kept, or its new picks; the wall ending
 * on the target the edit names — the statement's own while kept — or at a
 * length, the edit's, else the one the statement has; a `.rules(…)` as
 * written. The members after the chains — a `.name('…')` — are the caller's
 * to keep.
 */
export function renderEditedFlange(
  parsed: ParsedFlange,
  spec: EditRenderSpec,
  varFor: (producer: number) => string | null,
): { statement: string } | { error: string } {
  const edit = spec.edit?.flange;
  const refusal = flangeOptionsError(edit);
  if (!edit || refusal) {
    return { error: malformed(edit ? refusal : null) };
  }
  const length = edit.length ?? null;
  const target = edit.upTo ?? null;
  const keptLength = target === null && length === null ? parsed.lengthText : null;
  const hasLength = length !== null || keptLength !== null;
  if (target?.kind === 'keep' && parsed.upToText === null) {
    return { error: malformed('the statement has no .upTo() target to keep') };
  }
  const resourced = target !== null && target.kind !== 'keep' ? target : null;
  const extent = (edit.edges === undefined ? null : edgesError(edit.edges))
    ?? flangeExtentError(hasLength, target !== null, edit.from)
    ?? (length === null ? null : positiveError(length, 'the length'))
    ?? (resourced === null ? null : targetError(resourced, spec))
    ?? partsError([
      ...(edit.edges ?? []),
      ...(resourced?.kind === 'selector' ? [resourced.part] : []),
    ], spec);
  if (extent) {
    return { error: malformed(extent) };
  }
  return {
    statement: renderFlangeStatement(edit, {
      edge: edit.edges === undefined ? parsed.edgeText : renderEdges(edit.edges, spec.parts, varFor),
      length: length === null ? keptLength : formatValue(length),
      upTo: target === null ? null : resourced === null ? parsed.upToText : renderTarget(resourced, spec.parts, varFor),
      rules: parsed.rulesText,
    }),
  };
}
