// curve(...parts), the composite curve: option types, statement rendering, chain parsing and the edit renderer.

import type { TSNode } from '../../code-editor/index.ts';
import type { ChainParse, ParsedFeatureStatement } from '../parse/parsed-statement.ts';
import { OperandRows, type RowEdits, type RowPicks } from './operand-rows.ts';
import type { ApplyFeatureEditSpec, EditRenderSpec } from '../spec.ts';

/**
 * The feature kind of a composite curve — the engine's `getType()`, the
 * spec's `feature`, the timeline row's type. Not the `'curve'` an operand
 * row's kind is (`OperandRowKind`): that says what a row's picks are, this
 * which statement is written.
 */
export const COMPOSITE_CURVE_FEATURE = 'curve';

/** The callee a composite curve's statement calls. It has one form. */
export const COMPOSITE_CURVE_CALLEE = 'curve';

/** The one row of `curve(...parts)`: its pieces. */
export type CompositeCurveRow = 'parts';

/**
 * The row `curve(...parts)` is written from: the pieces, an ordered rest
 * row of curve picks — a sketch or a curve whole by its statement's
 * variable, an edge of a body by its selector — each an argument of its
 * own, in pick order, since the curve is walked in the order its pieces are
 * written; and the words of its refusals.
 */
export const COMPOSITE_CURVE_ROWS = new OperandRows<CompositeCurveRow>({
  callee: COMPOSITE_CURVE_CALLEE,
  tool: 'composite curve',
  rows: {
    parts: {
      kind: 'curve',
      label: 'the pieces row',
      wants: 'a sketch, a curve or edges',
      rest: {
        ordered: true,
        spread: 'curve() spreads a list into its pieces, so they cannot be shown one by one — edit it in the source',
        list: 'curve() is given a list among its pieces, so they cannot be shown one by one — edit it in the source',
        none: 'curve() is given no piece — edit it in the source',
      },
    },
  },
  shapeError: 'curve() takes its pieces as its arguments — edit it in the source',
});

/**
 * How a composite curve statement is rendered and placed: `curve(<part>,
 * <part>, …)`, each argument one pick of the dialog's row, in pick order —
 * a sketch or a curve whole by its statement's variable, an edge of a body
 * by its selector — the same pick given twice written once. The tool has no
 * options, so the statement has no chains. It lands at the end of the scope
 * its picks pin, where a picked edge is known to resolve.
 */
export type CompositeCurveEditOptions = RowPicks<CompositeCurveRow>;

/**
 * An edit of a composite curve: the pieces kept as written (absent too), or
 * the whole new list in its new order, each entry one of the statement's
 * own pieces by its place (`{ kind: 'verbatim', sourceIndex }`) or a new
 * pick.
 */
export type CompositeCurveEdit = RowEdits<CompositeCurveRow>;

/** The parsed reading of a composite curve statement. */
type ParsedCompositeCurve = Extract<ParsedFeatureStatement, { feature: typeof COMPOSITE_CURVE_FEATURE }>;

/**
 * Render a composite curve statement from its picks, each producer under
 * `varFor`'s variable. Shared by the route's preview and the transform, so
 * the previewed text is exactly what the transform writes.
 */
export function renderCompositeCurveStatement(
  cc: CompositeCurveEditOptions,
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
): string {
  return COMPOSITE_CURVE_ROWS.call(COMPOSITE_CURVE_ROWS.arguments(cc, parts, varFor));
}

/**
 * Read `curve(a, b, …)` back: each argument one piece, verbatim, with the
 * statement a bare variable names, and the argument list as written, which
 * an edit that keeps the pieces writes again. A spread, a list among the
 * arguments and no argument at all are forms the dialog cannot show piece
 * by piece, each refused in its own words.
 */
export function parseCompositeCurveChain(args: TSNode[], start: number, end: number): ChainParse {
  const rows = COMPOSITE_CURVE_ROWS.parse(args, start);
  return 'error' in rows ? rows : { parsed: { feature: COMPOSITE_CURVE_FEATURE, ...rows }, start, end };
}

/**
 * Why a create spec cannot be written, or null: the pieces hold at least
 * one curve pick — a bound sketch or curve statement, or an edge selector
 * part, never a face — and every selector part belongs to exactly one pick.
 */
export function compositeCurveCreateError(spec: ApplyFeatureEditSpec): string | null {
  const cc = spec.compositeCurve;
  if (!cc) {
    return COMPOSITE_CURVE_ROWS.malformed();
  }
  const rows = COMPOSITE_CURVE_ROWS.check(cc, spec);
  return 'error' in rows ? rows.error : COMPOSITE_CURVE_ROWS.partsError(rows.parts, spec);
}

/**
 * Render an edited composite curve: the argument list as written while the
 * pieces are kept — or given back exactly as they are — else the new list,
 * a kept piece its own text and a new pick its expression. The chains after
 * the call — a `.name('…')` — are the caller's to keep.
 */
export function renderEditedCompositeCurve(
  parsed: ParsedCompositeCurve,
  spec: EditRenderSpec,
  varFor: (producer: number) => string | null,
): { statement: string } | { error: string } {
  const rows = COMPOSITE_CURVE_ROWS.edited(spec.edit?.compositeCurve ?? {}, parsed, spec, varFor);
  if ('error' in rows) {
    return rows;
  }
  const error = COMPOSITE_CURVE_ROWS.partsError(rows.parts, spec);
  return error ? { error } : { statement: COMPOSITE_CURVE_ROWS.call(rows.args) };
}
