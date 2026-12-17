// jog(line, offset): option types, statement rendering, chain parsing, the edit renderer and the staging of its sketch line.

import type { FoldKeep } from '../../../../lib/dist/oc/sheet-metal/fold-ops.js';
import type { JogMeasure } from '../../../../lib/dist/oc/sheet-metal/jog-layout.js';
import type { TSNode } from '../../code-editor/index.ts';
import { anyValueArg } from '../ast/args.ts';
import type { ChainSegment } from '../ast/chain.ts';
import type { ChainParse, ParsedFeatureStatement } from '../parse/parsed-statement.ts';
import type { ApplyFeatureEditSpec, EditRenderSpec } from '../spec.ts';
import { formatValue, validValueExpr, type ValueExpr } from '../value-expr.ts';
import { FlagOption, FLIP } from './flag-option.ts';
import { readValueText } from './flange.ts';
import { OperandRowExports } from './operand-row-exports.ts';
import { OperandRows, type RowEdits, type RowPicks } from './operand-rows.ts';
import { kFactorError, literalOf, positiveError, readRulesChain, renderRulesChain } from './sheet-metal-rules.ts';
import { WordOption } from './word-option.ts';

/** The callee a jog's statement calls. It has one form. */
export const JOG_CALLEE = 'jog';

/** The one row of `jog(line, offset)`: the line it steps along. */
export type JogRow = 'line';

/** The angle both bends of a jog turn by when the statement leaves `.angle()` out. */
export const JOG_DEFAULT_ANGLE = 90;

/** Which side of the line stays where it is: the larger (the default, first), or the other. The engine's `Jog.KEEPS`, in its order. */
export const JOG_KEEPS = ['larger', 'other'] as const satisfies readonly FoldKeep[];

/** What the offset is measured between: the facing skins (the default, first), the same side's, the outermost. The engine's `Jog.MEASURES`, in its order. */
export const JOG_MEASURES = ['inside', 'outside', 'overall'] as const satisfies readonly JogMeasure[];

export type JogKeep = typeof JOG_KEEPS[number];
export type JogMeasureWord = typeof JOG_MEASURES[number];

/** `.keep()`: nothing at larger, `.keep('other')`. */
export const JOG_KEEP = new WordOption<JogKeep>('keep', JOG_KEEPS);

/** `.measure()`: nothing at inside, `.measure('outside')` or `.measure('overall')`. */
export const JOG_MEASURE = new WordOption<JogMeasureWord>('measure', JOG_MEASURES);

/** `.fixedLength()`: the far side keeps its place and the flat grows; absent, material is preserved. */
export const FIXED_LENGTH = new FlagOption('fixedLength');

/** The refusal of a statement whose argument list the dialog cannot show: not a line and an offset, a spread, a list. */
const SHAPE_ERROR = 'jog() takes the line and the offset as its two arguments — edit it in the source';

/**
 * The row `jog(line, offset)` is written from: one curve row — a line of a
 * sketch drawn on a wall, by its sketch's export (`s.geometries.l1`), a
 * curve whole by its variable, a straight edge of a body by its selector —
 * holding one pick, as the engine reads its first argument. The offset
 * after it is the tool's own: written and read here.
 */
export const JOG_ROWS = new OperandRows<JogRow>({
  callee: JOG_CALLEE,
  tool: 'jog',
  rows: {
    line: {
      kind: 'curve',
      label: 'the line row',
      wants: 'a line drawn on a wall, or a straight edge',
    },
  },
  shapeError: SHAPE_ERROR,
});

/**
 * What a jog's dialog decides beside its line: the offset, then the chains
 * of its statement. A create and an edit carry the same record: an edit
 * rewrites the offset and the chains from it.
 */
export type JogOptions = {
  /** How far the far side steps: a number above 0, or an expression. */
  offset: ValueExpr;
  measure: JogMeasureWord;
  /** The angle both bends turn by; null leaves it to the default, and so does a literal 90. */
  angle: ValueExpr | null;
  /** Step the other way: away from the face the line is drawn on. */
  flip: boolean;
  keep: JogKeep;
  /** Keep the far side's place and add material; off preserves material. */
  fixedLength: boolean;
  /** The jog's own radius and K-factor; null follows the rules. */
  radius: ValueExpr | null;
  kFactor: ValueExpr | null;
};

/**
 * How a jog statement is rendered and placed: `jog(<line>, <offset>)` — the
 * row's one pick — then its chains. It lands at the end of the scope its
 * pick pins, where a picked line is known to resolve.
 */
export type JogEditOptions = RowPicks<JogRow> & JogOptions;

/**
 * An edit of a jog: every option restated; the line the statement's own,
 * verbatim, while kept (absent too), or the new pick — the statement's own
 * operand by its place or a new pick.
 */
export type JogEdit = RowEdits<JogRow> & JogOptions;

/** The parsed reading of a jog statement. */
export type ParsedJog = Extract<ParsedFeatureStatement, { feature: 'jog' }>;

/** The refusal of a spec the dialog does not send, with what is wrong when given. */
function malformed(detail?: string | null): string {
  return JOG_ROWS.malformed(detail ?? undefined);
}

/**
 * Render a jog statement from its line argument, its offset as written and
 * its options, the chains in canonical order, each only when set:
 * `.measure('outside' | 'overall')`, `.angle()` (left out at 90),
 * `.flip()`, `.keep('other')`, `.fixedLength()`, `.radius()`,
 * `.kFactor()`. `rules` is the argument of a `.rules(…)` the statement
 * already has: no dialog writes one, and an edit keeps it as written.
 */
function statementOf(args: Record<JogRow, string>, offset: string, jg: JogOptions, rules: string | null = null): string {
  return `${JOG_CALLEE}(${args.line}, ${offset})`
    + JOG_MEASURE.chain(jg.measure)
    + (jg.angle === null || literalOf(jg.angle) === JOG_DEFAULT_ANGLE ? '' : `.angle(${formatValue(jg.angle)})`)
    + FLIP.chain(jg.flip)
    + JOG_KEEP.chain(jg.keep)
    + FIXED_LENGTH.chain(jg.fixedLength)
    + (jg.radius === null ? '' : `.radius(${formatValue(jg.radius)})`)
    + (jg.kFactor === null ? '' : `.kFactor(${formatValue(jg.kFactor)})`)
    + renderRulesChain(rules);
}

/**
 * Render a jog statement from its row's pick and its options, each producer
 * under `varFor`'s variable. Shared by the route's preview and the
 * transform, so the previewed text is exactly what the transform writes.
 * Its sketch line is staged first: it is named by its export.
 */
export function renderJogStatement(
  jg: JogEditOptions,
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
): string {
  return statementOf(JOG_ROWS.arguments(jg, parts, varFor), formatValue(jg.offset), jg);
}

/**
 * Why a jog's options cannot be written, or null. A literal the engine
 * would refuse is refused here in the same terms; an expression is the
 * build's to check.
 */
export function jogOptionsError(jg: JogOptions | undefined): string | null {
  if (!jg || typeof jg !== 'object') {
    return 'malformed jog options';
  }
  if (typeof jg.flip !== 'boolean') {
    return FLIP.refusal;
  }
  if (typeof jg.fixedLength !== 'boolean') {
    return FIXED_LENGTH.refusal;
  }
  if (!JOG_KEEP.has(jg.keep)) {
    return JOG_KEEP.refusal;
  }
  if (!JOG_MEASURE.has(jg.measure)) {
    return JOG_MEASURE.refusal;
  }
  const offset = positiveError(jg.offset, 'the offset');
  if (offset) {
    return offset;
  }
  if (jg.angle !== null) {
    const literal = validValueExpr(jg.angle) ? literalOf(jg.angle) : Number.NaN;
    if (Number.isNaN(literal) || (literal !== null && (literal <= 0 || literal > 90))) {
      return 'the angle must be a number more than 0 and at most 90, or an expression';
    }
  }
  return (jg.radius === null ? null : positiveError(jg.radius, 'the bend radius'))
    ?? (jg.kFactor === null ? null : kFactorError(jg.kFactor));
}

/**
 * Read `jog(line, offset)` back: the line — the first argument, one
 * operand — with the statement a bare variable names and the argument as
 * written, which a kept row writes again; the offset as a number or the
 * expression computing it, and as written; the angle, the radius and the
 * K-factor as written, null where the statement leaves them out; the
 * measure, the flip, the side kept and the fixed length, their defaults
 * where it leaves them out; and the `.rules(…)` argument as written. Any
 * other argument list — a list of lines, a spread, another count —, a word
 * that is not one of an option's or a value that is not a plain number or
 * expression is refused.
 */
export function parseJogChain(
  args: TSNode[],
  recognized: Map<string, ChainSegment>,
  start: number,
  end: number,
): ChainParse {
  if (args.length !== 2 || args.some(arg => arg.type === 'spread_element')) {
    return { error: SHAPE_ERROR };
  }
  const rows = JOG_ROWS.parse(args.slice(0, 1), start);
  if ('error' in rows) {
    return rows;
  }
  if (rows.lineTexts.length !== 1) {
    return { error: SHAPE_ERROR };
  }
  const offset = anyValueArg(args[1]);
  if (offset === null) {
    return { error: 'the jog offset is not a plain number or expression — edit it in the source' };
  }
  const measure = JOG_MEASURE.read(recognized.get('measure'));
  if ('error' in measure) {
    return measure;
  }
  const angle = readValueText(recognized.get('angle'), 'angle');
  if ('error' in angle) {
    return angle;
  }
  const flip = FLIP.read(recognized.get('flip'));
  if ('error' in flip) {
    return flip;
  }
  const keep = JOG_KEEP.read(recognized.get('keep'));
  if ('error' in keep) {
    return keep;
  }
  const fixedLength = FIXED_LENGTH.read(recognized.get('fixedLength'));
  if ('error' in fixedLength) {
    return fixedLength;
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
      feature: 'jog',
      ...rows,
      offset,
      offsetArg: args[1].text,
      measure: measure.value,
      angleText: angle.text,
      flip: flip.value,
      keep: keep.value,
      fixedLength: fixedLength.value,
      radiusText: radius.text,
      kFactorText: kFactor.text,
      rulesText: rules.text,
    },
    start,
    end,
  };
}

/**
 * Why a create spec cannot be written, or null: its options, the line one
 * curve pick — a sketch line already staged into its expression — and
 * every selector part belonging to exactly one pick.
 */
export function jogCreateError(spec: ApplyFeatureEditSpec): string | null {
  const jg = spec.jog;
  const refusal = jogOptionsError(jg);
  if (!jg || refusal) {
    return malformed(jg ? refusal : null);
  }
  const rows = JOG_ROWS.check(jg, spec);
  if ('error' in rows) {
    return rows.error;
  }
  if (jg.line.length !== 1) {
    return malformed('the line row holds one line');
  }
  return JOG_ROWS.partsError(rows.parts, spec);
}

/**
 * Render an edited jog: every option as the edit gives it; the line the
 * statement's own, verbatim, while kept, or the new pick; the offset as
 * written while unchanged; a `.rules(…)` as written. The members after the
 * chains — a `.name('…')` — are the caller's to keep.
 */
export function renderEditedJog(
  parsed: ParsedJog,
  spec: EditRenderSpec,
  varFor: (producer: number) => string | null,
): { statement: string } | { error: string } {
  const edit = spec.edit?.jog;
  const refusal = jogOptionsError(edit);
  if (!edit || refusal) {
    return { error: malformed(edit ? refusal : null) };
  }
  const line = edit.line;
  if (line && line.kind === 'picks' && line.picks.length !== 1) {
    return { error: malformed('the line row holds one line') };
  }
  const rows = JOG_ROWS.edited(edit, parsed, spec, varFor);
  if ('error' in rows) {
    return rows;
  }
  const error = JOG_ROWS.partsError(rows.parts, spec);
  if (error) {
    return { error };
  }
  const offset = String(edit.offset) === String(parsed.offset) ? parsed.offsetArg : formatValue(edit.offset);
  return { statement: statementOf(rows.args, offset, edit, parsed.rulesText) };
}

/**
 * The pick of a jog that is named through a sketch's return value — a line
 * that is one entity of a sketch (`s.geometries.l1`) — exported from its
 * sketch before the statement is written ({@link OperandRowExports}).
 */
export const JOG_EXPORTS = new OperandRowExports<JogRow>(JOG_ROWS, {
  feature: 'jog',
  created: spec => spec.jog,
  withCreated: (spec, rows) => ({ ...spec, jog: { ...spec.jog!, ...rows } }),
  edited: spec => spec.edit?.jog,
  withEdited: (spec, rows) => ({ ...spec, edit: { ...spec.edit!, jog: { ...spec.edit!.jog!, ...rows } } }),
});
