// hem(length, edges) / hem(edges) for a roll: option types, statement rendering, chain parsing and the edit renderer.

import type { HemPosition, HemType } from '../../../../lib/dist/oc/sheet-metal/hem-section.js';
import type { TSNode } from '../../code-editor/index.ts';
import { anyValueArg } from '../ast/args.ts';
import type { ChainSegment } from '../ast/chain.ts';
import type { ChainParse, ParsedFeatureStatement } from '../parse/parsed-statement.ts';
import type { ApplyFeatureEditSpec, EditRenderSpec } from '../spec.ts';
import { formatValue, validValueExpr, type ValueExpr } from '../value-expr.ts';
import { partsError } from './contour-flange.ts';
import { FLIP } from './flag-option.ts';
import {
  edgesError,
  FLANGE_MITER,
  placementChains,
  placementError,
  readPlacement,
  readRelief,
  readValueText,
  reliefChain,
  reliefError,
  renderEdges,
  type FlangePlacement,
  type FlangeRelief,
} from './flange.ts';
import { kFactorError, literalOf, positiveError, readRulesChain, renderRulesChain } from './sheet-metal-rules.ts';
import { WordOption } from './word-option.ts';

/** The callee a hem's statement calls. */
export const HEM_CALLEE = 'hem';

/** The shapes of a hem's fold, the default first: the engine's `HemSections.TYPES`, in its order. */
export const HEM_TYPES = ['closed', 'open', 'teardrop', 'rolled'] as const satisfies readonly HemType[];

/** Where a hem sits against the plane of its edge, the default first: the engine's `HemSections.POSITIONS`, in its order. */
export const HEM_POSITIONS = ['inside', 'outside'] as const satisfies readonly HemPosition[];

/** `.type(…)`: nothing for a closed hem, `.type('open' | 'teardrop' | 'rolled')`. */
export const HEM_TYPE = new WordOption<HemType>('type', HEM_TYPES);

/** `.position(…)`: nothing inside, `.position('outside')`. */
export const HEM_POSITION = new WordOption<HemPosition>('position', HEM_POSITIONS);

/** The chains another tool takes that a hem refuses: read to be left to the source. A hem has no operation and joins the part its edges are on. */
const HEM_FOREIGN = ['from', 'upTo', 'cornerRelief', 'add', 'new', 'remove', 'scope'] as const;

/** The refusal of a rolled hem given a length. */
const ROLL_LENGTH = 'a rolled hem takes no length';

/** The article before a hem type's name: an open hem, a closed one. */
const article = (type: HemType) => (type === 'open' ? 'an' : 'a');

/** The refusal of any other hem without one. */
const NEEDS_LENGTH = 'a hem needs a length';

/**
 * What a hem's dialog decides beside its edges and its length: the chains
 * of its statement. A create and an edit carry the same record: an edit
 * rewrites the chains from it. A value the type does not take is refused,
 * as the engine refuses it.
 */
export type HemOptions = {
  type: HemType;
  /** Between the wall and the returning flat; null takes the type's default. Not for a rolled hem. */
  gap: ValueExpr | null;
  /** The inside radius of a teardrop's or a roll's curl; null takes the rules'. Not for a closed or an open hem. */
  radius: ValueExpr | null;
  /** How far a roll turns, in degrees; null is 270. A rolled hem's alone. */
  angle: ValueExpr | null;
  flip: boolean;
  position: HemPosition;
  /** The bend's own K-factor; null follows the rules. */
  kFactor: ValueExpr | null;
  placement: FlangePlacement;
  /** The hem's own bend relief; null follows the rules. */
  relief: FlangeRelief | null;
  /** Whether hems meeting at an outside corner are mitred (the default) or end square. */
  miter: boolean;
};

/**
 * How a hem statement is rendered and placed: `hem(<length>, <edges>)`, or
 * `hem(<edges>)` for a roll — the edges one selector expression, or a list
 * of them where they synthesized to several — then its chains. It lands at
 * the end of the scope its edges pin, as a flange's.
 */
export type HemEditOptions = HemOptions & {
  /** The selector parts naming the edges, or the narrow faces picked for them, in pick order: one or more. */
  edges: number[];
  /** The hem's length; null for a rolled hem. */
  length: ValueExpr | null;
};

/**
 * An edit of a hem: every option restated; the edge argument the
 * statement's own, verbatim, while absent, else the selector parts
 * re-picked for it, the whole argument; the length the edit's, else the
 * statement's own — none for a roll.
 */
export type HemEdit = HemOptions & {
  edges?: number[];
  length?: ValueExpr | null;
};

/** The hem arm of {@link ParsedFeatureStatement}. */
export type ParsedHem = Extract<ParsedFeatureStatement, { feature: 'hem' }>;

/** The refusal of a spec the dialog does not send, with what is wrong when given. */
function malformed(detail?: string | null): string {
  const refusal = 'malformed hem edit spec';
  return detail ? `${refusal}: ${detail}` : refusal;
}

/** A chain of one value: nothing when null. */
function valueChain(method: string, value: ValueExpr | null): string {
  return value === null ? '' : `.${method}(${formatValue(value)})`;
}

/**
 * Render a hem statement from its argument texts and its options, the
 * chains in canonical order, each only when set: `.type()` (left out for a
 * closed hem), `.gap()`, `.radius()`, `.angle()`, `.flip()`,
 * `.position('outside')`, `.kFactor()`, the width chains, `.miter(false)`,
 * `.relief()`. `texts.edge` is the edge argument as a whole: one selector,
 * or a list; `texts.length` null writes the edges alone, a roll's form.
 * `rules` is the argument of a `.rules(…)` the statement already has: no
 * dialog writes one, and an edit keeps it as written.
 */
export function renderHemStatement(
  hm: HemOptions,
  texts: { edge: string; length: string | null; rules?: string | null },
): string {
  const args = texts.length === null ? texts.edge : `${texts.length}, ${texts.edge}`;
  return `${HEM_CALLEE}(${args})`
    + HEM_TYPE.chain(hm.type)
    + valueChain('gap', hm.gap)
    + valueChain('radius', hm.radius)
    + valueChain('angle', hm.angle)
    + FLIP.chain(hm.flip)
    + HEM_POSITION.chain(hm.position)
    + valueChain('kFactor', hm.kFactor)
    + placementChains(hm.placement)
    + FLANGE_MITER.chain(hm.miter)
    + reliefChain(hm.relief)
    + renderRulesChain(texts.rules ?? null);
}

/**
 * Render a create spec's hem, each producer under `varFor`'s variable.
 * Shared by the route's preview and the transform, so the previewed text is
 * exactly what the transform writes.
 */
export function renderCreatedHem(
  hm: HemEditOptions,
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
): string {
  return renderHemStatement(hm, {
    edge: renderEdges(hm.edges, parts, varFor),
    length: hm.length === null ? null : formatValue(hm.length),
  });
}

/** Why a roll's angle cannot be written, or null: a number between 180 and 360, both left out, or an expression. */
function angleError(angle: unknown): string | null {
  const literal = validValueExpr(angle) ? literalOf(angle) : Number.NaN;
  return Number.isNaN(literal) || (literal !== null && !(literal > 180 && literal < 360))
    ? 'the angle must be a number more than 180 and less than 360, or an expression'
    : null;
}

/**
 * Why a hem's options cannot be written, or null: the words its own, each
 * value one its type takes. A literal the engine would refuse is refused
 * here in the same terms; an expression is the build's to check.
 */
export function hemOptionsError(hm: HemOptions | undefined): string | null {
  if (!hm || typeof hm !== 'object') {
    return 'malformed hem options';
  }
  if (!HEM_TYPE.has(hm.type)) {
    return HEM_TYPE.refusal;
  }
  if (typeof hm.flip !== 'boolean') {
    return FLIP.refusal;
  }
  if (!HEM_POSITION.has(hm.position)) {
    return HEM_POSITION.refusal;
  }
  if (typeof hm.miter !== 'boolean') {
    return FLANGE_MITER.refusal;
  }
  const rolled = hm.type === 'rolled';
  if (rolled && hm.gap !== null) {
    return 'a rolled hem takes no gap: a closed, open or teardrop hem does';
  }
  if ((hm.type === 'closed' || hm.type === 'open') && hm.radius !== null) {
    return `${article(hm.type)} ${hm.type} hem takes no radius: a teardrop or rolled hem does`;
  }
  if (!rolled && hm.angle !== null) {
    return `${article(hm.type)} ${hm.type} hem takes no angle: a rolled hem does`;
  }
  return (hm.gap === null ? null : positiveError(hm.gap, 'the gap'))
    ?? (hm.radius === null ? null : positiveError(hm.radius, 'the radius'))
    ?? (hm.angle === null ? null : angleError(hm.angle))
    ?? (hm.kFactor === null ? null : kFactorError(hm.kFactor))
    ?? placementError(hm.placement)
    ?? reliefError(hm.relief);
}

/** Why a hem of `type` cannot have, or not have, a length: a roll takes none, every other type one. */
export function hemLengthError(type: HemType, hasLength: boolean): string | null {
  if (type === 'rolled') {
    return hasLength ? ROLL_LENGTH : null;
  }
  return hasLength ? null : NEEDS_LENGTH;
}

/**
 * Why a create spec's hem cannot be written, or null: its options, a length
 * but for a roll, and the edges one or more selector parts, each part one
 * of them, once.
 */
export function hemCreateError(spec: ApplyFeatureEditSpec): string | null {
  const hm = spec.hem;
  const refusal = hemOptionsError(hm);
  if (!hm || refusal) {
    return malformed(hm ? refusal : null);
  }
  const length = hm.length ?? null;
  const extent = edgesError(hm.edges)
    ?? hemLengthError(hm.type, length !== null)
    ?? (length === null ? null : positiveError(length, 'the length'))
    ?? partsError(hm.edges, spec);
  return extent ? malformed(extent) : null;
}

/**
 * Read `hem(length, edges)` / `hem(edges)` back with its chains, in any
 * order: the edge argument as written — one selector or a list —, the
 * length as written (null when the edges stand alone, a roll's form), every
 * value as written, each word as the choice it names, the width chains as
 * the one placement they make. What the type does not take is read as
 * written too: the dialog shows the statement, and its edit writes what the
 * type takes. The chains a hem does not take are left to the source, where
 * the build says the engine's refusal.
 */
export function parseHemChain(
  args: TSNode[],
  recognized: Map<string, ChainSegment>,
  start: number,
  end: number,
): ChainParse {
  if (args.length < 1 || args.length > 2 || args.some(arg => arg.type === 'spread_element')) {
    return { error: 'hem() takes a length and its edges, or its edges alone for a roll — edit it in the source' };
  }
  const foreign = HEM_FOREIGN.find(name => recognized.has(name));
  if (foreign) {
    return { error: `a hem takes no .${foreign}() — edit it in the source` };
  }
  const [length, edge] = args.length === 2 ? args : [null, args[0]];
  if (length !== null && anyValueArg(length) === null) {
    return { error: 'the hem length is not a plain number or expression — edit it in the source' };
  }
  const type = HEM_TYPE.read(recognized.get('type'));
  if ('error' in type) {
    return type;
  }
  const gap = readValueText(recognized.get('gap'), 'gap');
  if ('error' in gap) {
    return gap;
  }
  const radius = readValueText(recognized.get('radius'), 'radius');
  if ('error' in radius) {
    return radius;
  }
  const angle = readValueText(recognized.get('angle'), 'angle');
  if ('error' in angle) {
    return angle;
  }
  const flip = FLIP.read(recognized.get('flip'));
  if ('error' in flip) {
    return flip;
  }
  const position = HEM_POSITION.read(recognized.get('position'));
  if ('error' in position) {
    return position;
  }
  const kFactor = readValueText(recognized.get('kFactor'), 'kFactor');
  if ('error' in kFactor) {
    return kFactor;
  }
  const placement = readPlacement(recognized, 'hem');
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
  const rules = readRulesChain(recognized.get('rules'));
  if ('error' in rules) {
    return rules;
  }
  return {
    parsed: {
      feature: 'hem',
      edgeText: edge.text,
      lengthText: length?.text ?? null,
      type: type.value,
      gapText: gap.text,
      radiusText: radius.text,
      angleText: angle.text,
      flip: flip.value,
      position: position.value,
      kFactorText: kFactor.text,
      placement: placement.placement,
      relief: relief.relief,
      miter: miter.value,
      rulesText: rules.text,
    },
    start,
    end,
  };
}

/**
 * Render an edited hem: every option as the edit gives it; the edge
 * argument the statement's own, verbatim, while kept, or its new picks; no
 * length for a roll — the statement's own dropped —, else the edit's, else
 * the one the statement has; a `.rules(…)` as written. The members after
 * the chains — a `.name('…')` — are the caller's to keep.
 */
export function renderEditedHem(
  parsed: ParsedHem,
  spec: EditRenderSpec,
  varFor: (producer: number) => string | null,
): { statement: string } | { error: string } {
  const edit = spec.edit?.hem;
  const refusal = hemOptionsError(edit);
  if (!edit || refusal) {
    return { error: malformed(edit ? refusal : null) };
  }
  const length = edit.length ?? null;
  const rolled = edit.type === 'rolled';
  const lengthText = rolled ? null : length === null ? parsed.lengthText : formatValue(length);
  const extent = (edit.edges === undefined ? null : edgesError(edit.edges))
    ?? (rolled ? hemLengthError(edit.type, length !== null) : hemLengthError(edit.type, lengthText !== null))
    ?? (length === null ? null : positiveError(length, 'the length'))
    ?? partsError(edit.edges ?? [], spec);
  if (extent) {
    return { error: malformed(extent) };
  }
  return {
    statement: renderHemStatement(edit, {
      edge: edit.edges === undefined ? parsed.edgeText : renderEdges(edit.edges, spec.parts, varFor),
      length: lengthText,
      rules: parsed.rulesText,
    }),
  };
}
