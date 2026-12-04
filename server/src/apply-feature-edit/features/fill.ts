// fill(...boundary): option types, statement rendering, chain parsing, the edit renderer and the staging of its picks that are sketch entities and sketch points.

import type { TSNode } from '../../code-editor/index.ts';
import type { ChainSegment } from '../ast/chain.ts';
import type { ChainParse, ParsedFeatureStatement } from '../parse/parsed-statement.ts';
import type { ApplyFeatureEditSpec, EditRenderSpec } from '../spec.ts';
import { OperandRowExports } from './operand-row-exports.ts';
import { OperandRows, type RowEdits, type RowPicks } from './operand-rows.ts';
import { OperationOption } from './operation-option.ts';
import { WordOption } from './word-option.ts';

/** The callee a fill's statement calls. It has one form. */
export const FILL_CALLEE = 'fill';

/** The rows of a fill: the boundary, the faces to be continuous with, and the guides. */
export type FillRow = 'boundary' | 'adjacent' | 'guides';

/** The row of a fill whose picks may be points. */
export type FillGuideRow = 'guides';

/** How the fill meets the faces beside its boundary: position (the default, first), tangent or curvature. */
export const FILL_CONTINUITIES = ['g0', 'g1', 'g2'] as const;

export type FillContinuity = typeof FILL_CONTINUITIES[number];

/** `.continuity()`: one value for every matched boundary edge, nothing at the default. */
export const FILL_CONTINUITY = new WordOption<FillContinuity>('continuity', FILL_CONTINUITIES);

/**
 * What a fill does beside the surfaces whose rim its boundary runs along:
 * joins them (the default, first), or keeps a surface of its own (`.new()`).
 * It removes nothing.
 */
export const FILL_OPS = ['add', 'new'] as const;

export type FillOp = typeof FILL_OPS[number];

/** The operation: `.new()` for a fill kept apart, nothing for a join — written and read as every feature's operation is. */
export const FILL_OPERATION = new OperationOption<FillOp>(FILL_OPS);

/** The refusal of a row whose list is spread, which cannot be shown pick by pick. */
function spreadRefusal(call: string, row: string): string {
  return `${call} spreads a list into its ${row}, so they cannot be shown one by one — edit it in the source`;
}

/**
 * The rows `fill(...boundary).adjacent(...faces).guides(...guides)` is
 * written from. The boundary is the call's arguments: curve picks — a
 * sketch or a curve whole by its statement's variable, edges of a body by
 * their selector — in any order, the edges picked on one body synthesized
 * together. The adjacent faces and the guides are chained rows, each
 * written only when it holds a pick: surface picks synthesized together,
 * and guides in pick order — curves as the boundary's, and points. A list
 * among a row's arguments reads as its elements, as the engine reads it.
 */
export const FILL_ROWS = new OperandRows<FillRow, FillGuideRow>({
  callee: FILL_CALLEE,
  tool: 'fill',
  rows: {
    boundary: {
      kind: 'curve',
      label: 'the boundary row',
      wants: 'the edges of one closed loop',
      rest: { ordered: false, spread: spreadRefusal('fill()', 'boundary pieces') },
    },
    adjacent: {
      kind: 'surface',
      label: 'the adjacent faces row',
      wants: 'faces',
      chain: true,
      rest: { ordered: false, spread: spreadRefusal('.adjacent()', 'faces') },
    },
    guides: {
      kind: 'guide',
      label: 'the guides row',
      wants: 'points or curves',
      chain: true,
      rest: { ordered: true, spread: spreadRefusal('.guides()', 'guides') },
    },
  },
  shapeError: 'fill() is given an empty list among its picks — edit it in the source',
});

/**
 * How a fill statement is rendered and placed: `fill(<boundary>…)`, then
 * `.continuity('g1' | 'g2')`, left out at position; `.adjacent(<faces>…)`,
 * left out when the row is empty and at position continuity, where it has
 * no effect; `.guides(<guides>…)`, left out when the row is empty; and
 * `.new()` for a fill kept apart, left out for a join — last, where every
 * feature writes its operation. It lands at the end of the scope its picks
 * pin.
 */
export type FillEditOptions = RowPicks<FillRow, FillGuideRow> & {
  continuity: FillContinuity;
  op: FillOp;
};

/**
 * An edit of a fill: each row the statement's own, verbatim, while kept
 * (absent too), or its whole new list — none at all empties a chained row;
 * the continuity and the operation each replaced when given, else as the
 * statement has it.
 */
export type FillEdit = RowEdits<FillRow, FillGuideRow> & {
  continuity?: FillContinuity;
  op?: FillOp;
};

/** The parsed reading of a fill statement. */
type ParsedFill = Extract<ParsedFeatureStatement, { feature: 'fill' }>;

/** The statement from each row's argument, the continuity and the operation, each chain left out as {@link FillEditOptions} says, in canonical order. */
function statementOf(args: Record<FillRow, string>, continuity: FillContinuity, op: FillOp): string {
  return FILL_ROWS.call(args)
    + FILL_CONTINUITY.chain(continuity)
    + (continuity === 'g0' ? '' : FILL_ROWS.chain('adjacent', args))
    + FILL_ROWS.chain('guides', args)
    + FILL_OPERATION.chain(op);
}

/**
 * Render a fill statement from its rows' picks, its continuity and its
 * operation, each producer under `varFor`'s variable. Shared by the route's
 * preview and the transform, so the previewed text is exactly what the
 * transform writes. Its guides are staged first: a sketch point is named by
 * its export.
 */
export function renderFillStatement(
  fill: FillEditOptions,
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
): string {
  return statementOf(FILL_ROWS.arguments(fill, parts, varFor), fill.continuity, fill.op);
}

/**
 * Read `fill(...boundary)` back: the boundary's pieces — each argument, a
 * list's elements — the adjacent faces and the guides off their chains,
 * none where the statement does not chain them, each with the statement a
 * bare variable names and the arguments as written, which a kept row writes
 * again; the continuity, position when the statement leaves it out; and
 * the operation, a join unless it chains `.new()`. The chains may come in
 * any order. A spread in a row, an empty list or a continuity that is not
 * one of its words is refused.
 */
export function parseFillChain(
  args: TSNode[],
  recognized: Map<string, ChainSegment>,
  start: number,
  end: number,
): ChainParse {
  const rows = FILL_ROWS.parse(args, start, recognized);
  if ('error' in rows) {
    return rows;
  }
  const continuity = FILL_CONTINUITY.read(recognized.get('continuity'));
  if ('error' in continuity) {
    return continuity;
  }
  const op = FILL_OPERATION.read(recognized);
  if ('error' in op) {
    return op;
  }
  return { parsed: { feature: 'fill', continuity: continuity.value, op: op.value, ...rows }, start, end };
}

/**
 * Why a create spec cannot be written, or null: the continuity one of its
 * words and the operation a join or `'new'`; the boundary at least one
 * curve pick; the adjacent faces surface picks and the guides curve picks
 * or points — a sketch point already staged into its expression — either
 * row empty when the fill has none; and every selector part belonging to
 * exactly one pick.
 */
export function fillCreateError(spec: ApplyFeatureEditSpec): string | null {
  const fill = spec.fill;
  if (!fill || !FILL_CONTINUITY.has(fill.continuity) || !FILL_OPERATION.has(fill.op)) {
    return FILL_ROWS.malformed();
  }
  const rows = FILL_ROWS.check(fill, spec);
  return 'error' in rows ? rows.error : FILL_ROWS.partsError(rows.parts, spec);
}

/**
 * Render an edited fill: each row the statement's own, verbatim, while
 * kept, or its new list; the continuity and the operation as the edit gives
 * them, else as the statement has them. The chains are written in their
 * canonical order — so `.adjacent(…)` is left out once the fill meets its
 * neighbours in position only, whatever the row holds, and `.new()` comes
 * or goes alone. The members after them — a `.name('…')` — are the
 * caller's to keep.
 */
export function renderEditedFill(
  parsed: ParsedFill,
  spec: EditRenderSpec,
  varFor: (producer: number) => string | null,
): { statement: string } | { error: string } {
  const edit: FillEdit = spec.edit?.fill ?? {};
  const continuity = edit.continuity ?? parsed.continuity;
  if (!FILL_CONTINUITY.has(continuity)) {
    return { error: FILL_ROWS.malformed('bad continuity') };
  }
  const op = edit.op ?? parsed.op;
  if (!FILL_OPERATION.has(op)) {
    return { error: FILL_ROWS.malformed('bad operation') };
  }
  const rows = FILL_ROWS.edited(edit, parsed, spec, varFor);
  if ('error' in rows) {
    return rows;
  }
  const error = FILL_ROWS.partsError(rows.parts, spec);
  return error ? { error } : { statement: statementOf(rows.args, continuity, op) };
}

/**
 * The picks of a fill that are named through a sketch's return value — a
 * boundary side or a guide that is one entity of a sketch
 * (`s.geometries.l1`), a guide that is a sketch point (`s.geometries.p1`) —
 * exported from their sketches before the statement is written
 * ({@link OperandRowExports}).
 */
export const FILL_EXPORTS = new OperandRowExports<FillRow, FillGuideRow>(FILL_ROWS, {
  feature: 'fill',
  created: spec => spec.fill,
  withCreated: (spec, rows) => ({ ...spec, fill: { ...spec.fill!, ...rows } }),
  edited: spec => spec.edit?.fill,
  withEdited: (spec, rows) => ({ ...spec, edit: { ...spec.edit!, fill: { ...spec.edit!.fill, ...rows } } }),
});
