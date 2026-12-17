// bend(lines): option types, statement rendering, chain parsing, the edit renderer and the staging of its sketch lines.

import type { FoldAlign, FoldKeep } from '../../../../lib/dist/oc/sheet-metal/fold-ops.js';
import type { TSNode } from '../../code-editor/index.ts';
import type { ChainSegment } from '../ast/chain.ts';
import type { ChainParse, ParsedFeatureStatement } from '../parse/parsed-statement.ts';
import type { ApplyFeatureEditSpec, EditRenderSpec } from '../spec.ts';
import { formatValue, validValueExpr, type ValueExpr } from '../value-expr.ts';
import { FLIP } from './flag-option.ts';
import { readValueText } from './flange.ts';
import { OperandRowExports } from './operand-row-exports.ts';
import { OperandRows, type RowEdits, type RowPicks } from './operand-rows.ts';
import { kFactorError, literalOf, positiveError, readRulesChain, renderRulesChain } from './sheet-metal-rules.ts';
import { WordOption } from './word-option.ts';

/** The callee a bend's statement calls. It has one form. */
export const BEND_CALLEE = 'bend';

/** The one row of `bend(lines)`: the lines it folds along. */
export type BendRow = 'lines';

/** The angle a bend folds to when the statement leaves `.angle()` out. */
export const BEND_DEFAULT_ANGLE = 90;

/** Which side of each line stays where it is: the larger (the default, first), or the other. The engine's `Bend.KEEPS`, in its order. */
export const BEND_KEEPS = ['larger', 'other'] as const satisfies readonly FoldKeep[];

/** Where the bend's strip lies on each line: centred on it (the default, first), or from it to one side. The engine's `Bend.ALIGNS`, in its order. */
export const BEND_ALIGNS = ['center', 'start', 'end'] as const satisfies readonly FoldAlign[];

export type BendKeep = typeof BEND_KEEPS[number];
export type BendAlign = typeof BEND_ALIGNS[number];

/** `.keep()`: nothing at larger, `.keep('other')`. */
export const BEND_KEEP = new WordOption<BendKeep>('keep', BEND_KEEPS);

/** `.align()`: nothing at center, `.align('start')` or `.align('end')`. */
export const BEND_ALIGN = new WordOption<BendAlign>('align', BEND_ALIGNS);

/** The refusal of a statement whose argument list the dialog cannot show: not one argument, a spread, an empty list. */
const SHAPE_ERROR = 'bend() takes the line, or a list of lines, as its one argument — edit it in the source';

/**
 * The row `bend(lines)` is written from: one curve row — a line of a sketch
 * drawn on a wall, by its sketch's export (`s.geometries.l1`), a curve
 * whole by its variable, a straight edge of a body by its selector — one
 * pick bare, several as a list (`bend([l1, l2])`), as the engine reads its
 * one argument.
 */
export const BEND_ROWS = new OperandRows<BendRow>({
  callee: BEND_CALLEE,
  tool: 'bend',
  rows: {
    lines: {
      kind: 'curve',
      label: 'the lines row',
      wants: 'a line drawn on a wall, or a straight edge',
    },
  },
  shapeError: SHAPE_ERROR,
});

/**
 * What a bend's dialog decides beside its lines: the chains of its
 * statement. A create and an edit carry the same record: an edit rewrites
 * the chains from it.
 */
export type BendOptions = {
  /** The angle folded to; null leaves it to the default, and so does a literal 90. */
  angle: ValueExpr | null;
  /** Fold the other way: to the other side of the wall. */
  flip: boolean;
  keep: BendKeep;
  align: BendAlign;
  /** The bend's own radius and K-factor; null follows the rules. */
  radius: ValueExpr | null;
  kFactor: ValueExpr | null;
};

/**
 * How a bend statement is rendered and placed: `bend(<lines>)` — the picks
 * of the dialog's row in pick order, one bare, several as a list — then its
 * chains. It lands at the end of the scope its picks pin, where a picked
 * line is known to resolve.
 */
export type BendEditOptions = RowPicks<BendRow> & BendOptions;

/**
 * An edit of a bend: every option restated; the lines the statement's own,
 * verbatim, while kept (absent too), or the whole new list — each entry one
 * of the statement's own operands by its place or a new pick.
 */
export type BendEdit = RowEdits<BendRow> & BendOptions;

/** The parsed reading of a bend statement. */
export type ParsedBend = Extract<ParsedFeatureStatement, { feature: 'bend' }>;

/** The refusal of a spec the dialog does not send, with what is wrong when given. */
function malformed(detail?: string | null): string {
  return BEND_ROWS.malformed(detail ?? undefined);
}

/**
 * Render a bend statement from its lines argument and its options, the
 * chains in canonical order, each only when set: `.angle()` (left out at
 * 90), `.flip()`, `.keep('other')`, `.align('start' | 'end')`, `.radius()`,
 * `.kFactor()`. `rules` is the argument of a `.rules(…)` the statement
 * already has: no dialog writes one, and an edit keeps it as written.
 */
function statementOf(args: Record<BendRow, string>, bd: BendOptions, rules: string | null = null): string {
  return BEND_ROWS.call(args)
    + (bd.angle === null || literalOf(bd.angle) === BEND_DEFAULT_ANGLE ? '' : `.angle(${formatValue(bd.angle)})`)
    + FLIP.chain(bd.flip)
    + BEND_KEEP.chain(bd.keep)
    + BEND_ALIGN.chain(bd.align)
    + (bd.radius === null ? '' : `.radius(${formatValue(bd.radius)})`)
    + (bd.kFactor === null ? '' : `.kFactor(${formatValue(bd.kFactor)})`)
    + renderRulesChain(rules);
}

/**
 * Render a bend statement from its row's picks and its options, each
 * producer under `varFor`'s variable. Shared by the route's preview and the
 * transform, so the previewed text is exactly what the transform writes.
 * Its sketch lines are staged first: each is named by its export.
 */
export function renderBendStatement(
  bd: BendEditOptions,
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
): string {
  return statementOf(BEND_ROWS.arguments(bd, parts, varFor), bd);
}

/**
 * Why a bend's options cannot be written, or null. A literal the engine
 * would refuse is refused here in the same terms; an expression is the
 * build's to check.
 */
export function bendOptionsError(bd: BendOptions | undefined): string | null {
  if (!bd || typeof bd !== 'object') {
    return 'malformed bend options';
  }
  if (typeof bd.flip !== 'boolean') {
    return FLIP.refusal;
  }
  if (!BEND_KEEP.has(bd.keep)) {
    return BEND_KEEP.refusal;
  }
  if (!BEND_ALIGN.has(bd.align)) {
    return BEND_ALIGN.refusal;
  }
  if (bd.angle !== null) {
    const literal = validValueExpr(bd.angle) ? literalOf(bd.angle) : Number.NaN;
    if (Number.isNaN(literal) || (literal !== null && (literal <= 0 || literal >= 180))) {
      return 'the angle must be a number more than 0 and less than 180, or an expression';
    }
  }
  return (bd.radius === null ? null : positiveError(bd.radius, 'the bend radius'))
    ?? (bd.kFactor === null ? null : kFactorError(bd.kFactor));
}

/**
 * Read `bend(lines)` back: the lines — the one argument, a list's elements
 * — with the statement a bare variable names and the argument as written,
 * which a kept row writes again; the angle, the radius and the K-factor as
 * written, null where the statement leaves them out; the flip, the side
 * kept and the alignment, their defaults where it leaves them out; and the
 * `.rules(…)` argument as written. Any other argument list — an empty list
 * of lines too —, a word that is not one of an option's or a value that is
 * not a plain number or expression is refused.
 */
export function parseBendChain(
  args: TSNode[],
  recognized: Map<string, ChainSegment>,
  start: number,
  end: number,
): ChainParse {
  const rows = BEND_ROWS.parse(args, start);
  if ('error' in rows) {
    return rows;
  }
  if (rows.linesTexts.length === 0) {
    return { error: SHAPE_ERROR };
  }
  const angle = readValueText(recognized.get('angle'), 'angle');
  if ('error' in angle) {
    return angle;
  }
  const flip = FLIP.read(recognized.get('flip'));
  if ('error' in flip) {
    return flip;
  }
  const keep = BEND_KEEP.read(recognized.get('keep'));
  if ('error' in keep) {
    return keep;
  }
  const align = BEND_ALIGN.read(recognized.get('align'));
  if ('error' in align) {
    return align;
  }
  const radius = readValueText(recognized.get('radius'), 'radius');
  if ('error' in radius) {
    return radius;
  }
  const kFactor = readValueText(recognized.get('kFactor'), 'kFactor');
  if ('error' in kFactor) {
    return kFactor;
  }
  const rules = readRulesChain(recognized.get('rules'));
  if ('error' in rules) {
    return rules;
  }
  return {
    parsed: {
      feature: 'bend',
      ...rows,
      angleText: angle.text,
      flip: flip.value,
      keep: keep.value,
      align: align.value,
      radiusText: radius.text,
      kFactorText: kFactor.text,
      rulesText: rules.text,
    },
    start,
    end,
  };
}

/**
 * Why a create spec cannot be written, or null: its options, the lines at
 * least one curve pick — a sketch line already staged into its expression —
 * and every selector part belonging to exactly one pick.
 */
export function bendCreateError(spec: ApplyFeatureEditSpec): string | null {
  const bd = spec.bend;
  const refusal = bendOptionsError(bd);
  if (!bd || refusal) {
    return malformed(bd ? refusal : null);
  }
  const rows = BEND_ROWS.check(bd, spec);
  return 'error' in rows ? rows.error : BEND_ROWS.partsError(rows.parts, spec);
}

/**
 * Render an edited bend: every option as the edit gives it; the lines the
 * statement's own, verbatim, while kept, or the new list; a `.rules(…)` as
 * written. The members after the chains — a `.name('…')` — are the
 * caller's to keep.
 */
export function renderEditedBend(
  parsed: ParsedBend,
  spec: EditRenderSpec,
  varFor: (producer: number) => string | null,
): { statement: string } | { error: string } {
  const edit = spec.edit?.bend;
  const refusal = bendOptionsError(edit);
  if (!edit || refusal) {
    return { error: malformed(edit ? refusal : null) };
  }
  const rows = BEND_ROWS.edited(edit, parsed, spec, varFor);
  if ('error' in rows) {
    return rows;
  }
  const error = BEND_ROWS.partsError(rows.parts, spec);
  return error ? { error } : { statement: statementOf(rows.args, edit, parsed.rulesText) };
}

/**
 * The picks of a bend that are named through a sketch's return value — a
 * line that is one entity of a sketch (`s.geometries.l1`) — exported from
 * their sketches before the statement is written ({@link OperandRowExports}).
 */
export const BEND_EXPORTS = new OperandRowExports<BendRow>(BEND_ROWS, {
  feature: 'bend',
  created: spec => spec.bend,
  withCreated: (spec, rows) => ({ ...spec, bend: { ...spec.bend!, ...rows } }),
  edited: spec => spec.edit?.bend,
  withEdited: (spec, rows) => ({ ...spec, edit: { ...spec.edit!, bend: { ...spec.edit!.bend!, ...rows } } }),
});
