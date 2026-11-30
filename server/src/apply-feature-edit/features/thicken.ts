// thicken(thickness, surfaces): option types, statement rendering, chain parsing and the edit renderer.

import { ThickenOps } from '../../../../lib/dist/oc/thicken-ops.js';
import type { TSNode } from '../../code-editor/index.ts';
import { anyValueArg } from '../ast/args.ts';
import type { ChainSegment } from '../ast/chain.ts';
import type { ChainParse, ParsedFeatureStatement, ParsedScopeChain } from '../parse/parsed-statement.ts';
import { isScopeTargetProducer } from '../producers/predicates.ts';
import { readOperation, renderOpChains, type ResultChains } from '../render/chains.ts';
import { resolveEditedScopeExprs } from '../render/edit-sources.ts';
import { validEditOp, type ApplyFeatureEditSpec, type EditRenderSpec } from '../spec.ts';
import { formatValue, SignedValue, type ValueExpr } from '../value-expr.ts';
import { SYMMETRIC } from './flag-option.ts';
import { OperandRows, type RowEdits, type RowPicks } from './operand-rows.ts';
import type { RepeatEditTargetSource } from './repeat.ts';

/** The callee a thicken's statement calls. */
export const THICKEN_CALLEE = 'thicken';

/** The one row of `thicken(thickness, surfaces)`: the surfaces argument. */
export type ThickenRow = 'surfaces';

/**
 * The row `thicken(thickness, surfaces)` is written from, after its
 * thickness: a row of surface picks — a surface whole by its statement's
 * variable, a face of a surface or of a solid by its selector — with the
 * words of its refusals.
 */
export const THICKEN_ROWS = new OperandRows<ThickenRow>({
  callee: THICKEN_CALLEE,
  tool: 'thicken',
  values: ['thickness'],
  rows: {
    surfaces: { kind: 'surface', label: 'the surfaces row', wants: 'a surface or faces' },
  },
  shapeError: 'thicken() takes the thickness and the surfaces as its two arguments — edit it in the source',
});

/**
 * The thickness: a number or an expression (`t`, `wall / 2`), its sign the
 * side — positive along the faces' normals — and not a literal zero, refused
 * in the engine's words.
 */
export const THICKEN_THICKNESS = new SignedValue('thickness', ThickenOps.zeroRefusal().diagnostic);

/**
 * How a thicken statement is rendered and placed: `thicken(<thickness>,
 * <surfaces>)` — the surfaces the picks of the dialog's row in pick order,
 * a surface whole by its statement's variable, a face by its selector, one
 * pick bare, several as a list — then `.symmetric()`, the operation
 * (`.remove()` / `.new()`; an add writes none) and `.scope(…)`, each only
 * when set, in that order. It lands at the end of the scope its picks pin,
 * where a picked face is known to resolve.
 */
export type ThickenEditOptions = RowPicks<ThickenRow> & {
  op: ResultChains['op'];
  thickness: ValueExpr;
  /** `.symmetric()`: half the thickness to each side. */
  symmetric: boolean;
  /** Producer indices of the `.scope(…)` targets, in pick order; absent or empty writes no chain. */
  scope?: number[];
};

/**
 * An edit of a thicken: the surfaces the statement's own, verbatim, while
 * kept (absent too) or re-picked; the thickness, the operation and
 * `.symmetric()` replaced when given, else as the statement has them; the
 * scope a full replacement list — kept targets by their place, re-picked
 * solids by producer — when given (`[]` drops the chain), else as written.
 */
export type ThickenEdit = RowEdits<ThickenRow> & {
  op?: ResultChains['op'];
  thickness?: ValueExpr;
  symmetric?: boolean;
  scope?: RepeatEditTargetSource[];
};

/** The parsed reading of a thicken statement. */
type ParsedThicken = Extract<ParsedFeatureStatement, { feature: 'thicken' }>;

/** The chains a thicken statement writes after its call. */
type ThickenChains = { symmetric: boolean; op: ResultChains['op'] };

/** The statement from its argument texts and its chains, in canonical order. */
function statementOf(
  args: Record<ThickenRow, string>,
  thickness: string,
  chains: ThickenChains,
  scopeExprs: string[],
): string {
  return THICKEN_ROWS.call(args, [thickness])
    + SYMMETRIC.chain(chains.symmetric)
    + renderOpChains({ op: chains.op, thin: null }, scopeExprs);
}

/**
 * Render a thicken statement from its thickness, its row's picks and its
 * chains, each producer — the scope's too — under `varFor`'s variable.
 * Shared by the route's preview and the transform, so the previewed text is
 * exactly what the transform writes.
 */
export function renderThickenStatement(
  th: ThickenEditOptions,
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
): string {
  return statementOf(
    THICKEN_ROWS.arguments(th, parts, varFor),
    formatValue(th.thickness),
    th,
    (th.scope ?? []).map(producer => varFor(producer) ?? 'f'),
  );
}

/**
 * Read `thicken(thickness, surfaces)` back: the thickness as a number or
 * the expression computing it, and as written; the surfaces' operands — a
 * list's elements, or the bare expression — with the statement a bare
 * variable names, and the argument as written, which a kept row writes
 * again; `.symmetric()`; the operation (`.add()` reads as the default it
 * is); and the scope, read by the caller. Anything but two plain arguments,
 * a thickness no dialog field can hold, a `.symmetric()` given an argument
 * or two operations is refused.
 */
export function parseThickenChain(
  args: TSNode[],
  recognized: Map<string, ChainSegment>,
  start: number,
  end: number,
  scope: ParsedScopeChain,
): ChainParse {
  const rows = THICKEN_ROWS.parse(args, start);
  if ('error' in rows) {
    return rows;
  }
  const thickness = anyValueArg(args[0]);
  if (thickness === null) {
    return { error: 'the thicken thickness is not a plain number or expression — edit it in the source' };
  }
  const symmetric = SYMMETRIC.read(recognized.get('symmetric'));
  if ('error' in symmetric) {
    return symmetric;
  }
  const operation = readOperation(recognized);
  if ('error' in operation) {
    return operation;
  }
  return {
    parsed: {
      feature: 'thicken', op: operation.op, thickness, thicknessArg: args[0].text, symmetric: symmetric.value,
      ...rows, ...scope,
    },
    start,
    end,
  };
}

/**
 * Why a create spec cannot be written, or null: the operation one of the
 * three, the thickness a number or an expression and no literal zero
 * (refused as the engine refuses it), the surfaces at least one surface pick
 * (a bound surface statement, or a face selector part), every selector
 * part belonging to exactly one pick, and every scope target a bound
 * solid-bearing producer — none for a body of its own.
 */
export function thickenCreateError(spec: ApplyFeatureEditSpec): string | null {
  const th = spec.thicken;
  if (!th || !validEditOp(th.op) || typeof th.symmetric !== 'boolean') {
    return THICKEN_ROWS.malformed();
  }
  const thickness = THICKEN_THICKNESS.specError(th.thickness, detail => THICKEN_ROWS.malformed(detail));
  if (thickness !== null) {
    return thickness;
  }
  const scope = th.scope ?? [];
  if (!scope.every(producer => isScopeTargetProducer(spec, producer))) {
    return THICKEN_ROWS.malformed('a scope target is not a bound solid statement');
  }
  if (th.op === 'new' && scope.length > 0) {
    return THICKEN_ROWS.malformed('a body of its own (op "new") takes no scope');
  }
  const rows = THICKEN_ROWS.check(th, spec);
  return 'error' in rows ? rows.error : THICKEN_ROWS.partsError(rows.parts, spec);
}

/**
 * Render an edited thicken: the surfaces the statement's own, verbatim,
 * while kept, or their new picks; the thickness as the edit gives it, else
 * as written; `.symmetric()` and the operation as the edit gives them, else
 * as the statement has them; the scope the edit's list, else the
 * statement's own. The chains are written in their canonical order, each
 * only when set — turning one off takes that chain out and leaves the
 * others. The members after them — a `.name('…')` — are the caller's to
 * keep. A thickness left a literal zero, kept or new, is refused as the
 * engine refuses it.
 */
export function renderEditedThicken(
  parsed: ParsedThicken,
  spec: EditRenderSpec,
  varFor: (producer: number) => string | null,
): { statement: string } | { error: string } {
  const edit: ThickenEdit = spec.edit?.thicken ?? {};
  const op = edit.op ?? parsed.op;
  const symmetric = edit.symmetric ?? parsed.symmetric;
  if (!validEditOp(op) || typeof symmetric !== 'boolean') {
    return { error: THICKEN_ROWS.malformed('bad operation or symmetric flag') };
  }
  const thickness = THICKEN_THICKNESS.specError(edit.thickness ?? parsed.thickness, detail => THICKEN_ROWS.malformed(detail));
  if (thickness !== null) {
    return { error: thickness };
  }
  const rows = THICKEN_ROWS.edited(edit, parsed, spec, varFor);
  if ('error' in rows) {
    return rows;
  }
  const error = THICKEN_ROWS.partsError(rows.parts, spec);
  if (error) {
    return { error };
  }
  const scope = resolveEditedScopeExprs(spec, THICKEN_CALLEE, edit.scope, parsed.scopeTexts, varFor);
  if ('error' in scope) {
    return scope;
  }
  const thicknessText = edit.thickness === undefined ? parsed.thicknessArg : formatValue(edit.thickness);
  return { statement: statementOf(rows.args, thicknessText, { symmetric, op }, scope.exprs) };
}
