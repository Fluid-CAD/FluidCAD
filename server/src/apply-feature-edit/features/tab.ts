// tab(profile): option types, statement rendering, chain parsing and the edit renderer.

import type { TSNode } from '../../code-editor/index.ts';
import type { ChainSegment } from '../ast/chain.ts';
import type { ChainParse, ParsedFeatureStatement, ParsedRegionChain, ParsedScopeChain } from '../parse/parsed-statement.ts';
import { isScopeTargetProducer, isSketchProducer } from '../producers/predicates.ts';
import { readOperation, renderOpChains, renderRegionChain } from '../render/chains.ts';
import { editSourceVar, resolveEditedScopeExprs } from '../render/edit-sources.ts';
import type { ApplyFeatureEditSpec, EditRenderSpec, EditSketchSource } from '../spec.ts';
import type { RegionName, RegionPickSpec } from '../value-expr.ts';
import { FlagOption, SYMMETRIC } from './flag-option.ts';
import type { RepeatEditTargetSource } from './repeat.ts';
import { sheetMetalRulesError, type SheetMetalRulesOptions } from './sheet-metal-rules.ts';

/** The callee a tab's statement calls. */
export const TAB_CALLEE = 'tab';

/** The operations a tab takes, the default first: there is no tab that removes. */
export const TAB_OPERATIONS = ['add', 'new'] as const;
export type TabOperation = typeof TAB_OPERATIONS[number];

/**
 * Where the thickness goes from the sketch plane, the default first: to the
 * side the sketch faces, to the other one (`.flip()`), or half to each
 * (`.symmetric()`). The statement holds two flags; a dialog offers the one
 * choice, and half to each side leaves nothing to flip.
 */
export const TAB_SIDES = ['one', 'flip', 'symmetric'] as const;
export type TabSide = typeof TAB_SIDES[number];

export function validTabOperation(op: unknown): op is TabOperation {
  return TAB_OPERATIONS.includes(op as TabOperation);
}

export function validTabSide(side: unknown): side is TabSide {
  return TAB_SIDES.includes(side as TabSide);
}

/** `.flip()`: the thickness goes to the other side of the sketch plane. */
const FLIP = new FlagOption('flip');

/**
 * How a tab statement is rendered and placed: `tab()` consumes the scope's
 * last sketch (`implicit`), `tab(s)` names it (`bound`, always
 * producers[0]) — then `.flip()` or `.symmetric()`, `.region(…)`,
 * `.new()` and `.scope(…)`. The thickness is not the statement's: it is
 * the rules'.
 */
export type TabEditOptions = {
  op: TabOperation;
  side: TabSide;
  profile: 'implicit' | 'bound';
  /** Producer indices of the `.scope(…)` targets, in pick order; absent or empty writes no chain. */
  scope?: number[];
  /** The `.region(…)` names; absent or empty writes no chain. The transform derives them from `regionPicks`. */
  regions?: RegionName[];
  /** The dialog's region picks, declared in the profile sketch by the transform. */
  regionPicks?: RegionPickSpec[];
  /** The profile sketch statement the picks belong to. */
  regionSketch?: { line: number; column: number };
  /**
   * The rules to state with the tab when the part it lands in states none:
   * a `sheetMetal(…)` written at the top of that part in the same edit.
   * Where the part already states rules they are left as they are.
   */
  rules?: SheetMetalRulesOptions;
};

/** An edit of a tab: its operation and side replaced, its profile, regions and scope kept when absent. */
export type TabEdit = {
  op: TabOperation;
  side: TabSide;
  /** Re-sourced profile sketch; absent keeps the statement's own argument. */
  profile?: EditSketchSource;
  /** Full replacement `.scope(…)` list; absent keeps the statement's chain, an empty list drops it. */
  scope?: RepeatEditTargetSource[];
  /** Full replacement `.region(…)` list; absent keeps, `[]` drops the chain. */
  regions?: RegionName[];
  /** The dialog's region picks, replacing the chain outright (see the extrude's). */
  regionPicks?: RegionPickSpec[];
  /** The profile sketch the picks belong to when the statement keeps its profile. */
  regionSketch?: { line: number; column: number };
};

/** The tab arm of {@link ParsedFeatureStatement}. */
export type ParsedTab = Extract<ParsedFeatureStatement, { feature: 'tab' }>;

/**
 * Render a tab statement, its chains in canonical order. `rulesText` is the
 * argument of a `.rules(…)` the statement already has: no dialog writes
 * one, and an edit keeps it as written. A body of its own fuses with
 * nothing, so `.new()` is written without a scope.
 */
export function renderTabStatement(
  tab: { op: TabOperation; side: TabSide; regions?: RegionName[] },
  profileExpr: string | null,
  scopeExprs: string[],
  rulesText: string | null = null,
): string {
  return `${TAB_CALLEE}(${profileExpr ?? ''})`
    + FLIP.chain(tab.side === 'flip')
    + SYMMETRIC.chain(tab.side === 'symmetric')
    + renderRegionChain(tab.regions)
    + (rulesText === null ? '' : `.rules(${rulesText})`)
    + renderOpChains({ op: tab.op, thin: null }, tab.op === 'new' ? [] : scopeExprs);
}

/** Render a create spec's tab: the bound profile under `varFor`'s variable, the scope under `scopeExprs`. */
export function renderCreatedTab(
  tab: TabEditOptions,
  varFor: (producer: number) => string | null,
  scopeExprs: string[],
): string {
  return renderTabStatement(tab, tab.profile === 'bound' ? varFor(0) ?? 's' : null, scopeExprs);
}

/**
 * Why a create spec's tab cannot be written, or null. The profile sketch is
 * always producers[0], consumed implicitly or bound; the scope targets are
 * bound solid producers following it. A tab carries no selector parts.
 */
export function tabCreateError(spec: ApplyFeatureEditSpec): string | null {
  const malformed = 'malformed tab edit spec';
  const tab = spec.tab;
  const scope = tab?.scope ?? [];
  const valid = tab !== undefined
    && validTabOperation(tab.op) && validTabSide(tab.side)
    && (tab.profile === 'implicit' || tab.profile === 'bound')
    && spec.parts.length === 0
    && spec.producers.length === 1 + scope.length
    && isSketchProducer(spec, 0)
    && scope.every(producer => producer !== 0 && isScopeTargetProducer(spec, producer));
  if (!valid) {
    return malformed;
  }
  if (tab.op === 'new' && scope.length > 0) {
    return `${malformed}: a body of its own (op "new") takes no scope`;
  }
  const rules = tab.rules === undefined ? null : sheetMetalRulesError(tab.rules);
  return rules ? `${malformed}: ${rules}` : null;
}

/**
 * Read `tab()` / `tab(<sketch>)` back with its chains, in any order. Both
 * `.flip()` and `.symmetric()` read as symmetric: half to each side leaves
 * nothing to flip. `.add()`, the default operation, is read as written.
 */
export function parseTabChain(
  args: TSNode[],
  recognized: Map<string, ChainSegment>,
  start: number,
  end: number,
  scope: ParsedScopeChain,
  regions: ParsedRegionChain,
): ChainParse {
  if (args.length > 1 || args[0]?.type === 'spread_element') {
    return { error: 'the tab has more arguments than the dialog understands — edit it in the source' };
  }
  const flip = FLIP.read(recognized.get('flip'));
  if ('error' in flip) {
    return flip;
  }
  const symmetric = SYMMETRIC.read(recognized.get('symmetric'));
  if ('error' in symmetric) {
    return symmetric;
  }
  const operation = readOperation(recognized, TAB_OPERATIONS);
  if ('error' in operation) {
    return operation;
  }
  const rules = recognized.get('rules');
  if (rules && rules.args.length !== 1) {
    return { error: 'the .rules() chain takes the one rules statement — edit it in the source' };
  }
  return {
    parsed: {
      feature: 'tab',
      op: operation.op,
      side: symmetric.value ? 'symmetric' : flip.value ? 'flip' : 'one',
      profileText: args[0]?.text ?? null,
      rulesText: rules ? rules.args[0].text : null,
      ...scope,
      ...regions,
    },
    start,
    end,
  };
}

/**
 * Render an edited tab: the operation and the side as the edit gives them;
 * the profile, the regions and the scope the edit's, else the statement's
 * own; a `.rules(…)` as written. The members after the chains — a
 * `.name('…')` — are the caller's to keep.
 */
export function renderEditedTab(
  parsed: ParsedTab,
  spec: EditRenderSpec,
  varFor: (producer: number) => string | null,
): { statement: string } | { error: string } {
  const edit = spec.edit?.tab;
  if (!edit || !validTabOperation(edit.op) || !validTabSide(edit.side)) {
    return { error: 'malformed tab edit spec' };
  }
  if (spec.parts.length > 0) {
    return { error: 'malformed tab edit spec: a tab takes no selector parts' };
  }
  let profileText = parsed.profileText;
  if (edit.profile !== undefined && edit.profile.kind !== 'keep') {
    const varName = editSourceVar(spec, edit.profile.producer, varFor);
    if (typeof varName !== 'string') {
      return varName;
    }
    profileText = varName;
  }
  const scope = resolveEditedScopeExprs(spec, TAB_CALLEE, edit.scope, parsed.scopeTexts, varFor);
  if ('error' in scope) {
    return scope;
  }
  return {
    statement: renderTabStatement(
      { op: edit.op, side: edit.side, regions: edit.regions ?? parsed.regions },
      profileText,
      scope.exprs,
      parsed.rulesText,
    ),
  };
}
