// sheetMetal(thickness): option types, statement rendering, chain parsing and the request check.

import { chainRootCallee, getJavaScriptParser, walkTree, type TSNode } from '../../code-editor/index.ts';
import { anyValueArg, objectLiteralEntries } from '../ast/args.ts';
import { sameNode } from '../ast/nodes.ts';
import type { ChainSegment } from '../ast/chain.ts';
import type { ChainParse } from '../parse/parsed-statement.ts';
import { formatValue, validValueExpr, type ValueExpr } from '../value-expr.ts';
import { WordOption } from './word-option.ts';

/** The callee a rules statement calls. */
export const SHEET_METAL_RULES_CALLEE = 'sheetMetal';

/**
 * The rules statements a file holds. Rules are a part's: the tools of a
 * part follow the ones its body states, the tools outside every part the
 * ones stated at the top level.
 */
export class StatedRules {
  /**
   * Whether `scope` — a part's callback body, or the file's root — states
   * rules. A part's own rules are not the file's: under the root, the
   * statements of the part bodies are left out.
   */
  static in(scope: TSNode): boolean {
    return StatedRules.calls(scope).some(call => !StatedRules.inPartBelow(call, scope));
  }

  /** How many rules statements `code` holds, in every scope. */
  static async count(code: string): Promise<number> {
    const parser = await getJavaScriptParser();
    return StatedRules.calls(parser.parse(code).rootNode).length;
  }

  private static calls(scope: TSNode): TSNode[] {
    const calls: TSNode[] = [];
    for (const node of walkTree(scope)) {
      const fn = node.type === 'call_expression' ? node.childForFieldName('function') : null;
      if (fn?.type === 'identifier' && fn.text === SHEET_METAL_RULES_CALLEE) {
        calls.push(node);
      }
    }
    return calls;
  }

  /** Whether `node` sits in the body of a `part()` that is itself inside `scope`. */
  private static inPartBelow(node: TSNode, scope: TSNode): boolean {
    for (let current = node.parent; current && !sameNode(current, scope); current = current.parent) {
      if (current.type === 'call_expression' && chainRootCallee(current) === 'part') {
        return true;
      }
    }
    return false;
  }
}

/** The shape of the cut at the end of a bend, the default first. */
export const BEND_RELIEFS = ['rectangle', 'obround', 'tear'] as const;
export type BendRelief = typeof BEND_RELIEFS[number];
export const BEND_RELIEF = new WordOption<BendRelief>('relief', BEND_RELIEFS);

/** The shape of the cut where bends meet, the default first. */
export const CORNER_RELIEFS = ['square', 'round', 'closed'] as const;
export type CornerRelief = typeof CORNER_RELIEFS[number];
export const CORNER_RELIEF = new WordOption<CornerRelief>('cornerRelief', CORNER_RELIEFS);

/**
 * A rules statement as it is written: `sheetMetal(<thickness>)`, then
 * `.radius()`, `.kFactor()`, `.relief()`, `.reliefSize({ depth, width })`,
 * `.cornerRelief()` and `.gap()`, each left out when null or at its default
 * word — the engine's defaults then apply (the radius follows the
 * thickness), and the statement stays as short as what was decided.
 * A create and an edit carry the same record: an edit rewrites the chains
 * from it.
 */
export type SheetMetalRulesOptions = {
  thickness: ValueExpr;
  radius: ValueExpr | null;
  kFactor: ValueExpr | null;
  relief: BendRelief;
  reliefDepth: ValueExpr | null;
  reliefWidth: ValueExpr | null;
  cornerRelief: CornerRelief;
  gap: ValueExpr | null;
};

/** The size of a bend relief: how far it runs past the bend and how wide it is, each null when left to its default. */
export type ReliefSize = { depth: ValueExpr | null; width: ValueExpr | null };

/** A relief size as the object literal a statement writes — `{ depth: 1, width: 2 }`, the sizes given alone; null when neither is. */
export function renderReliefSize(size: ReliefSize): string | null {
  const entries = [
    ...(size.depth === null ? [] : [`depth: ${formatValue(size.depth)}`]),
    ...(size.width === null ? [] : [`width: ${formatValue(size.width)}`]),
  ];
  return entries.length === 0 ? null : `{ ${entries.join(', ')} }`;
}

/** The `.reliefSize({ … })` chain: the sizes given, nothing when neither is. */
function reliefSizeChain(size: ReliefSize): string {
  const object = renderReliefSize(size);
  return object === null ? '' : `.reliefSize(${object})`;
}

/** Render a rules statement, its chains in canonical order. */
export function renderSheetMetalRulesStatement(rules: SheetMetalRulesOptions): string {
  return `${SHEET_METAL_RULES_CALLEE}(${formatValue(rules.thickness)})`
    + (rules.radius === null ? '' : `.radius(${formatValue(rules.radius)})`)
    + (rules.kFactor === null ? '' : `.kFactor(${formatValue(rules.kFactor)})`)
    + BEND_RELIEF.chain(rules.relief)
    + reliefSizeChain({ depth: rules.reliefDepth, width: rules.reliefWidth })
    + CORNER_RELIEF.chain(rules.cornerRelief)
    + (rules.gap === null ? '' : `.gap(${formatValue(rules.gap)})`);
}

/** The number a value is when it is written as one; null for an expression, whose value only the build knows. */
export function literalOf(value: ValueExpr): number | null {
  const text = String(value).trim();
  const literal = Number(text);
  return text !== '' && Number.isFinite(literal) ? literal : null;
}

/** A length that must be above zero: a number or an expression, and no literal at or below it. */
export function positiveError(value: unknown, label: string): string | null {
  return validValueExpr(value, { positive: true }) ? null : `${label} must be a number greater than 0, or an expression`;
}

/** Why `value` is no `label` whose literal `fits`, in the words of `range`, or null: a number that fits, or an expression. */
function rangeError(value: unknown, label: string, fits: (literal: number) => boolean, range: string): string | null {
  const literal = validValueExpr(value) ? literalOf(value) : Number.NaN;
  return Number.isNaN(literal) || (literal !== null && !fits(literal)) ? `${label} must be a number ${range}, or an expression` : null;
}

/** A length that may be zero: a number or an expression, and no literal below it. */
export function nonNegativeError(value: unknown, label: string): string | null {
  return rangeError(value, label, literal => literal >= 0, 'that is 0 or more');
}

/** A K-factor: a number or an expression, and no literal outside 0 to 1. */
export function kFactorError(value: unknown): string | null {
  return rangeError(value, 'the K-factor', literal => literal >= 0 && literal <= 1, 'from 0 to 1');
}

/**
 * Why a rules record cannot be written, or null. A literal the engine would
 * refuse is refused here in the same terms; an expression is the build's
 * to check.
 */
export function sheetMetalRulesError(rules: SheetMetalRulesOptions | undefined): string | null {
  if (!rules || typeof rules !== 'object') {
    return 'malformed sheet metal rules';
  }
  const lengths: [unknown, string, boolean][] = [
    [rules.thickness, 'the thickness', true],
    [rules.radius, 'the bend radius', false],
    [rules.reliefWidth, 'the relief width', false],
    [rules.gap, 'the minimal gap', false],
  ];
  for (const [value, label, required] of lengths) {
    if (value === null && !required) {
      continue;
    }
    const error = positiveError(value, label);
    if (error) {
      return error;
    }
  }
  const ranged = (rules.kFactor === null ? null : kFactorError(rules.kFactor))
    ?? (rules.reliefDepth === null ? null : nonNegativeError(rules.reliefDepth, 'the relief depth'));
  if (ranged) {
    return ranged;
  }
  if (!BEND_RELIEF.has(rules.relief)) {
    return BEND_RELIEF.refusal;
  }
  if (!CORNER_RELIEF.has(rules.cornerRelief)) {
    return CORNER_RELIEF.refusal;
  }
  return null;
}

/**
 * A request's rules: the thickness, and every other value absent (undefined
 * or null) when the dialog left it to its default.
 */
export function sheetMetalRulesFromRequest(body: any): SheetMetalRulesOptions | { error: string } {
  const optional = (value: unknown): ValueExpr | null => (value === undefined || value === null ? null : value as ValueExpr);
  const relief = BEND_RELIEF.fromRequest(body?.relief);
  if ('error' in relief) {
    return relief;
  }
  const cornerRelief = CORNER_RELIEF.fromRequest(body?.cornerRelief);
  if ('error' in cornerRelief) {
    return cornerRelief;
  }
  const rules: SheetMetalRulesOptions = {
    thickness: body?.thickness,
    radius: optional(body?.radius),
    kFactor: optional(body?.kFactor),
    relief: relief.value,
    reliefDepth: optional(body?.reliefDepth),
    reliefWidth: optional(body?.reliefWidth),
    cornerRelief: cornerRelief.value,
    gap: optional(body?.gap),
  };
  const error = sheetMetalRulesError(rules);
  return error ? { error } : rules;
}

/** One chained value: null when the statement leaves it out, else the number or the expression computing it. */
export function readChainedValue(segment: ChainSegment | undefined, method: string): { value: ValueExpr | null } | { error: string } {
  if (!segment) {
    return { value: null };
  }
  const value = segment.args.length === 1 && segment.args[0].type !== 'spread_element' ? anyValueArg(segment.args[0]) : null;
  if (value === null) {
    return { error: `the .${method}() argument is not a plain number or expression — edit it in the source` };
  }
  return { value };
}

/** A relief size read back off its object literal: each size given, null for one left out; null for any other shape. */
export function readReliefSize(node: TSNode): ReliefSize | null {
  const entries = objectLiteralEntries(node);
  if (!entries || [...entries.keys()].some(key => key !== 'depth' && key !== 'width')) {
    return null;
  }
  const size: ReliefSize = { depth: null, width: null };
  for (const key of ['depth', 'width'] as const) {
    const entry = entries.get(key);
    if (entry) {
      const value = anyValueArg(entry);
      if (value === null) {
        return null;
      }
      size[key] = value;
    }
  }
  return size;
}

/** `.reliefSize({ depth, width })` read back: each size given, null for one left out. Any other shape is refused. */
function readReliefSizeChain(segment: ChainSegment | undefined): ReliefSize | { error: string } {
  if (!segment) {
    return { depth: null, width: null };
  }
  const size = segment.args.length === 1 ? readReliefSize(segment.args[0]) : null;
  return size ?? { error: 'the .reliefSize() argument is not an object of a depth and a width — edit it in the source' };
}

/**
 * The argument of a tool's `.rules(…)` chain, as written: null when the
 * statement leaves it out. No dialog writes the chain; an edit keeps it.
 */
export function readRulesChain(segment: ChainSegment | undefined): { text: string | null } | { error: string } {
  if (segment && segment.args.length !== 1) {
    return { error: 'the .rules() chain takes the one rules statement — edit it in the source' };
  }
  return { text: segment ? segment.args[0].text : null };
}

/** The `.rules(…)` chain an edit writes back from {@link readRulesChain}'s text: nothing when the statement had none. */
export function renderRulesChain(text: string | null): string {
  return text === null ? '' : `.rules(${text})`;
}

/**
 * Read `sheetMetal(thickness)` back with its chains, in any order. Anything
 * but one plain thickness is refused, and so is a chain the dialog cannot
 * show.
 */
export function parseSheetMetalRulesChain(
  args: TSNode[],
  recognized: Map<string, ChainSegment>,
  start: number,
  end: number,
): ChainParse {
  const thickness = args.length === 1 && args[0].type !== 'spread_element' ? anyValueArg(args[0]) : null;
  if (thickness === null) {
    return { error: 'sheetMetal() takes the thickness as a plain number or expression — edit it in the source' };
  }
  const radius = readChainedValue(recognized.get('radius'), 'radius');
  if ('error' in radius) {
    return radius;
  }
  const kFactor = readChainedValue(recognized.get('kFactor'), 'kFactor');
  if ('error' in kFactor) {
    return kFactor;
  }
  const relief = BEND_RELIEF.read(recognized.get('relief'));
  if ('error' in relief) {
    return relief;
  }
  const reliefSize = readReliefSizeChain(recognized.get('reliefSize'));
  if ('error' in reliefSize) {
    return reliefSize;
  }
  const cornerRelief = CORNER_RELIEF.read(recognized.get('cornerRelief'));
  if ('error' in cornerRelief) {
    return cornerRelief;
  }
  const gap = readChainedValue(recognized.get('gap'), 'gap');
  if ('error' in gap) {
    return gap;
  }
  return {
    parsed: {
      feature: 'sheet-metal-rules',
      thickness,
      radius: radius.value,
      kFactor: kFactor.value,
      relief: relief.value,
      reliefDepth: reliefSize.depth,
      reliefWidth: reliefSize.width,
      cornerRelief: cornerRelief.value,
      gap: gap.value,
    },
    start,
    end,
  };
}
