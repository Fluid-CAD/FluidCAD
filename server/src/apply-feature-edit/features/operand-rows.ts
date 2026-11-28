// The arguments of a statement written from rows of curve or surface picks: what each row takes, and the check, rendering, read-back and edit every such statement runs on them.

import type { TSNode } from '../../code-editor/index.ts';
import { objectLiteralEntries } from '../ast/args.ts';
import type { ApplyFeatureEditSpec, EditRenderSpec } from '../spec.ts';
import { OperandPicks, type KeptOperand, type OperandEdit, type OperandPick } from './operand-picks.ts';

/** What a row's picks are: curves and edges, or surfaces and faces (see {@link OperandPicks.validate}). */
export type OperandRowKind = 'curve' | 'surface';

/** One argument of an operand-row statement: the dialog row it is written from. */
export type OperandRow = {
  /** What its picks are. */
  kind: OperandRowKind;
  /** The argument as a refusal names it: `the first selection`, `the source`. */
  label: string;
  /** What an empty row is asked to hold: `a surface or faces`. */
  wants: string;
  /**
   * Written as an entry of the call's trailing options object, under the
   * row's name — `{ on: <faces> }` — rather than as an argument of its own.
   * The options object follows every argument.
   */
  option?: boolean;
  /**
   * An ordered row: each of its picks is written as an argument of its own,
   * in pick order — `curve(a, b, c)` — where every other row writes one
   * argument, a list when it holds several. For a row whose order is what
   * the statement means (the pieces of a composite curve, walked as
   * written; the guides of a fill), so that an edit adds, removes or moves
   * one operand and leaves the others as written. The same pick given twice
   * is written once, where it is first given. A statement has at most one,
   * after its other argument rows: every argument from there to the options
   * object is one of its operands. With it go the refusals of the three
   * forms no dialog shows pick by pick.
   */
  ordered?: OrderedRowRefusals;
};

/** Why a statement's ordered row cannot be shown pick by pick, by the form it is written in. */
export type OrderedRowRefusals = {
  /** An operand spread from a list: `curve(...pieces)`. */
  spread: string;
  /** An operand that is itself a list: `curve([a, b])`. */
  list: string;
  /** No operand at all: `curve()`. */
  none: string;
};

/** Each row's picks, by row, as a create spec carries them. */
export type RowPicks<R extends string> = Record<R, OperandPick[]>;

/** Each row of an edit, by row: the statement's own argument kept as written (an absent row too), or re-picked. */
export type RowEdits<R extends string> = Partial<Record<R, OperandEdit>>;

/** The statement a bare variable names, by its call site; null for any other expression. */
type OperandRef = { line: number; column: number } | null;

/**
 * Each row read back, as a parsed statement carries it: `<row>Texts`, its
 * operands verbatim — a list's elements, or the bare expression; an ordered
 * row's arguments, one each; `<row>Refs`, the statement each one names (same
 * length); `<row>Arg`, the argument as written — an ordered row's arguments
 * from the first to the last, with whatever stands between them — which a
 * kept row writes again.
 */
export type ParsedOperandRows<R extends string> =
  & { [K in R as `${K}Texts`]: string[] }
  & { [K in R as `${K}Refs`]: OperandRef[] }
  & { [K in R as `${K}Arg`]: string };

/** What an operand-row statement is written from, and the words of its refusals. */
export type OperandRowStatement<R extends string> = {
  /** The callee the statement calls, which an empty row's refusal starts with. */
  callee: string;
  /** The tool as a malformed spec's refusal names it: `intersection curve`. */
  tool: string;
  /** The rows, in argument order. */
  rows: Readonly<Record<R, OperandRow>>;
  /**
   * The value arguments written before the rows, by name, in order —
   * `['distance']` for `offset(distance, edges, { on })`. The tool writes
   * and reads them; the rows stand after them. None when absent.
   */
  values?: readonly string[];
  /** The refusal of a statement whose arguments are not its values then its rows, one each: the dialog cannot show it. */
  shapeError: string;
  /**
   * The refusal of a statement whose options object holds anything but its
   * option rows, each once — another key, a missing one, a computed key, a
   * spread: the dialog cannot show it. The shape's refusal when absent.
   */
  optionsError?: string;
};

/**
 * The arguments of a statement written from rows of curve or surface picks
 * — `intersect(first, second)`, `project(source, target)`, `offset(distance,
 * edges, { on })`, `curve(...parts)` — and what every such statement does
 * with them alike: a
 * create spec's rows checked and rendered, the rows read back out of the
 * statement, an edit's rows kept verbatim or re-picked, and every selector
 * part rendered exactly once. A tool adds its own values before them and its
 * own options around them.
 */
export class OperandRows<R extends string> {
  /** The rows, in argument order. */
  readonly names: readonly R[];
  /** What each row takes, by row: how a request's picks for it are read. */
  readonly kinds: Readonly<Record<R, OperandRowKind>>;
  /**
   * The ordered rows — at most one: those whose picks are each an argument
   * of their own, which a request resolves pick by pick, never merged into
   * one selector.
   */
  readonly ordered: readonly R[];
  /** The rows written as arguments of their own, in order, the ordered row last. */
  private readonly argumentRows: readonly R[];
  /** The rows written as entries of the trailing options object, in order. */
  private readonly optionRows: readonly R[];

  constructor(private readonly statement: OperandRowStatement<R>) {
    this.names = Object.keys(statement.rows) as R[];
    this.kinds = this.byRow(row => statement.rows[row].kind);
    this.argumentRows = this.names.filter(row => !statement.rows[row].option);
    this.optionRows = this.names.filter(row => statement.rows[row].option === true);
    this.ordered = this.names.filter(row => statement.rows[row].ordered !== undefined);
    // An ordered row takes every argument from its place to the options
    // object, so nothing can be told apart after it.
    if (this.ordered.length > 1 || (this.ordered.length === 1 && this.argumentRows.at(-1) !== this.ordered[0])) {
      throw new Error(`${statement.callee}: an ordered row is the one such row, after every other argument row`);
    }
  }

  /** The refusal of a spec the dialog does not send, with what is wrong when given. */
  malformed(detail?: string): string {
    const refusal = `malformed ${this.statement.tool} edit spec`;
    return detail === undefined ? refusal : `${refusal}: ${detail}`;
  }

  /**
   * The call: the tool's values as it writes them (one per name of
   * `values`, in order), then each row's argument in its place, in row
   * order, the option rows last as one options object —
   * `intersect(<first>, <second>)`, `offset(2, <edges>, { on: <faces> })`.
   * An ordered row's argument is its arguments, as {@link arguments} and
   * {@link edited} give them. An option whose argument is the variable of
   * its own name is written shorthand, `{ on }`, as such a statement reads
   * back.
   */
  call(args: Record<R, string>, values: readonly string[] = []): string {
    const options = this.optionRows.map(row => args[row] === row ? row : `${row}: ${args[row]}`);
    const written = [
      ...values,
      ...this.argumentRows.map(row => args[row]),
      ...(options.length > 0 ? [`{ ${options.join(', ')} }`] : []),
    ];
    return `${this.statement.callee}(${written.join(', ')})`;
  }

  /**
   * The argument each row writes: its picks in pick order, one bare, several
   * as a list (see {@link OperandPicks.argument}) — an ordered row's each an
   * argument of its own, a pick given twice once.
   */
  arguments(
    picks: RowPicks<R>,
    parts: ApplyFeatureEditSpec['parts'],
    varFor: (producer: number) => string | null,
  ): Record<R, string> {
    return this.byRow(row => this.written(row, OperandPicks.render(this.given(row, picks[row]), parts, varFor)));
  }

  /**
   * Checks a create spec's rows — each a list of picks of its row's kind,
   * none empty — and answers the selector parts they render, or the
   * refusal of the first row that fails.
   */
  check(
    picks: Record<R, unknown>,
    spec: Pick<ApplyFeatureEditSpec, 'producers' | 'parts'>,
  ): { parts: number[] } | { error: string } {
    const parts: number[] = [];
    for (const row of this.names) {
      const valid = this.rowPicks(row, picks[row], spec);
      if ('error' in valid) {
        return valid;
      }
      parts.push(...selectorParts(valid));
    }
    return { parts };
  }

  /**
   * An edited statement's arguments: a kept row (an absent one too) writes
   * its argument as the statement has it; a replaced row its elements in
   * the order given — a new pick, its producer under `varFor`'s variable or
   * else its own hint, or one of the statement's own operands as written
   * ({@link KeptOperand}). A row replaced by exactly what the statement
   * has, in its order, is kept: nothing is rewritten. Answers the selector
   * parts the new picks render, or the refusal of the first row that fails.
   */
  edited(
    edit: RowEdits<R>,
    parsed: ParsedOperandRows<R>,
    spec: EditRenderSpec,
    varFor: (producer: number) => string | null,
  ): { args: Record<R, string>; parts: number[] } | { error: string } {
    const name = OperandPicks.editNamer(spec, varFor);
    const parts: number[] = [];
    const args = {} as Record<R, string>;
    for (const row of this.names) {
      const rowEdit = edit[row];
      if (rowEdit === undefined || rowEdit.kind === 'keep') {
        args[row] = OperandRows.keptArgument(parsed, row);
        continue;
      }
      if (rowEdit.kind !== 'picks') {
        return { error: this.malformed(`${this.statement.rows[row].label} is neither kept nor picked`) };
      }
      const kept = OperandRows.keptOperands(parsed, row);
      const elements = this.editedElements(row, rowEdit.picks, kept, spec);
      if ('error' in elements) {
        return elements;
      }
      parts.push(...selectorParts(elements.flatMap(element => element.kind === 'verbatim' ? [] : [element])));
      args[row] = OperandRows.unchanged(elements, kept)
        ? OperandRows.keptArgument(parsed, row)
        : this.written(row, OperandPicks.edited({ kind: 'picks', picks: elements }, kept, spec.parts, name));
    }
    return { args, parts };
  }

  /**
   * Reads the rows back from a call written as {@link call} writes it: the
   * tool's values first (theirs to read), then the argument rows, one each,
   * in row order, then the options object holding exactly the option rows —
   * an entry written shorthand, `{ on }`, reads as the variable it names.
   * Any other argument list — another count, a spread — is not a form the
   * dialog shows, and is refused; so is an options object with another key,
   * one missing, a computed key or a spread. An ordered row is every
   * argument from its place to the options object, one operand each: a
   * spread, a list or none among them is refused in the row's own words.
   */
  parse(args: TSNode[], start: number): ParsedOperandRows<R> | { error: string } {
    const values = this.statement.values?.length ?? 0;
    const objects = this.optionRows.length > 0 ? 1 : 0;
    const [ordered] = this.ordered;
    if (ordered !== undefined) {
      return this.parseOrdered(args, start, ordered, values, objects);
    }
    if (args.length !== values + this.argumentRows.length + objects || args.some(arg => arg.type === 'spread_element')) {
      return { error: this.statement.shapeError };
    }
    const nodes = {} as Record<R, TSNode>;
    this.argumentRows.forEach((row, i) => {
      nodes[row] = args[values + i];
    });
    return this.readWithOptions(nodes, args, start);
  }

  /**
   * {@link parse} for a statement with an ordered row: the values and the
   * rows before it one argument each, then its operands, then the options
   * object.
   */
  private parseOrdered(
    args: TSNode[],
    start: number,
    ordered: R,
    values: number,
    objects: number,
  ): ParsedOperandRows<R> | { error: string } {
    const refusals = this.statement.rows[ordered].ordered!;
    const first = values + this.argumentRows.length - 1;
    const operands = args.slice(first, args.length - objects);
    if (args.length < first + objects || args.slice(0, first).some(arg => arg.type === 'spread_element')) {
      return { error: this.statement.shapeError };
    }
    if (operands.some(arg => arg.type === 'spread_element')) {
      return { error: refusals.spread };
    }
    if (operands.some(arg => arg.type === 'array')) {
      return { error: refusals.list };
    }
    if (operands.length === 0) {
      return { error: refusals.none };
    }
    const nodes = {} as Record<R, TSNode>;
    this.argumentRows.slice(0, -1).forEach((row, i) => {
      nodes[row] = args[values + i];
    });
    const rest = this.readWithOptions(nodes, args, start, [ordered]);
    if ('error' in rest) {
      return rest;
    }
    const read = OperandPicks.parseArguments(operands, start);
    return { ...rest, [`${ordered}Texts`]: read.texts, [`${ordered}Refs`]: read.refs, [`${ordered}Arg`]: spanText(operands) };
  }

  /**
   * The rows read from `nodes`, the option rows first found in the options
   * object that ends `args`; `absent` are rows the caller reads itself.
   */
  private readWithOptions(
    nodes: Record<R, TSNode>,
    args: TSNode[],
    start: number,
    absent: readonly R[] = [],
  ): ParsedOperandRows<R> | { error: string } {
    const objects = this.optionRows.length > 0 ? 1 : 0;
    if (objects > 0) {
      const object = args[args.length - 1];
      if (object.type !== 'object') {
        return { error: this.statement.shapeError };
      }
      const entries = objectLiteralEntries(object, { shorthand: true });
      if (!entries || entries.size !== this.optionRows.length || this.optionRows.some(row => !entries.has(row))) {
        return { error: this.statement.optionsError ?? this.statement.shapeError };
      }
      for (const row of this.optionRows) {
        nodes[row] = entries.get(row)!;
      }
    }
    return this.readRows(nodes, start, this.names.filter(row => !absent.includes(row)));
  }

  /**
   * Reads each row back from the argument it is written as (see
   * {@link OperandPicks.parse}): verbatim, so nothing is refused here.
   */
  read(args: Record<R, TSNode>, start: number): ParsedOperandRows<R> {
    return this.readRows(args, start, this.names);
  }

  /** {@link read} for `rows` alone, in their order. */
  private readRows(args: Record<R, TSNode>, start: number, rows: readonly R[]): ParsedOperandRows<R> {
    const fields: Record<string, string | string[] | OperandRef[]> = {};
    for (const row of rows) {
      const operands = OperandPicks.parse(args[row], start);
      fields[`${row}Texts`] = operands.texts;
      fields[`${row}Refs`] = operands.refs;
    }
    for (const row of rows) {
      fields[`${row}Arg`] = args[row].text;
    }
    return fields as ParsedOperandRows<R>;
  }

  /**
   * Why the selector parts the statement renders do not account for the
   * spec's, or null: each part must be rendered exactly once — by a row's
   * pick, or by whatever else `owners` names (`one pick or the direction`)
   * — or a part would be lost.
   */
  partsError(parts: number[], spec: Pick<ApplyFeatureEditSpec, 'parts'>, owners = 'one pick'): string | null {
    return parts.length === spec.parts.length && new Set(parts).size === parts.length
      ? null
      : this.malformed(`every selector part belongs to exactly ${owners}`);
  }

  /** One row's picks, checked as its kind's: a refusal names the row, an empty row says what it wants. */
  private rowPicks(
    row: R,
    picks: unknown,
    spec: Pick<ApplyFeatureEditSpec, 'producers' | 'parts'>,
  ): OperandPick[] | { error: string } {
    const { kind, label, wants } = this.statement.rows[row];
    const valid = OperandPicks.validate(kind, picks, label, spec);
    if ('error' in valid) {
      return { error: this.malformed(valid.error) };
    }
    if (valid.length === 0) {
      return { error: `${this.statement.callee}: ${label} is empty — pick ${wants} for it` };
    }
    return this.given(row, valid);
  }

  /**
   * The elements a replaced row of an edit writes, in order: its new picks
   * checked as {@link rowPicks} checks a create's, the statement's own
   * operands it keeps checked to be ones the statement has (`kept`, its
   * texts). A row left with nothing is refused as an empty one.
   */
  private editedElements(
    row: R,
    elements: unknown,
    kept: string[],
    spec: Pick<ApplyFeatureEditSpec, 'producers' | 'parts'>,
  ): (OperandPick | KeptOperand)[] | { error: string } {
    if (!Array.isArray(elements)) {
      return this.rowPicks(row, elements, spec);
    }
    const given = this.given(row, elements as ({ kind?: unknown } | null)[]);
    const keeps = given.filter((element): element is KeptOperand => element?.kind === 'verbatim');
    if (keeps.some(keep => !OperandPicks.keeps(keep, kept))) {
      return { error: this.malformed(`${this.statement.rows[row].label} keeps an operand the statement does not have`) };
    }
    const fresh = given.filter(element => element?.kind !== 'verbatim');
    if (fresh.length === 0 && keeps.length > 0) {
      return keeps.map(keep => ({ kind: 'verbatim', sourceIndex: keep.sourceIndex }));
    }
    const picks = this.rowPicks(row, fresh, spec);
    if ('error' in picks) {
      return picks;
    }
    const next = picks[Symbol.iterator]();
    return given.map(element => element?.kind === 'verbatim'
      ? { kind: 'verbatim', sourceIndex: (element as KeptOperand).sourceIndex }
      : next.next().value as OperandPick);
  }

  /** A row's elements as it writes them: an ordered row's each once, where it is first given. */
  private given<P>(row: R, elements: P[]): P[] {
    return this.statement.rows[row].ordered ? OperandPicks.distinct(elements) : elements;
  }

  /**
   * A row's argument from its operands' expressions: one bare, several as a
   * list — an ordered row's each an argument of its own.
   */
  private written(row: R, exprs: string[]): string {
    return this.statement.rows[row].ordered ? exprs.join(', ') : OperandPicks.argument(exprs);
  }

  /** A record with one entry per row, in row order. */
  private byRow<V>(value: (row: R) => V): Record<R, V> {
    const record = {} as Record<R, V>;
    for (const row of this.names) {
      record[row] = value(row);
    }
    return record;
  }

  /** The argument a kept row writes again: the statement's own. */
  private static keptArgument<R extends string>(parsed: ParsedOperandRows<R>, row: R): string {
    return (parsed as Record<`${R}Arg`, string>)[`${row}Arg`];
  }

  /** The operands a row of the statement holds, as written: what an edit keeps by index. */
  private static keptOperands<R extends string>(parsed: ParsedOperandRows<R>, row: R): string[] {
    return (parsed as Record<`${R}Texts`, string[]>)[`${row}Texts`];
  }

  /** Whether a replaced row is the statement's own operands, all of them, in their order. */
  private static unchanged(elements: (OperandPick | KeptOperand)[], kept: string[]): boolean {
    return elements.length === kept.length
      && elements.every((element, i) => element.kind === 'verbatim' && element.sourceIndex === i);
  }
}

/** The source from the first of `nodes` to the last, with whatever stands between them (siblings in one argument list). */
function spanText(nodes: TSNode[]): string {
  const [first, last] = [nodes[0], nodes[nodes.length - 1]];
  const list = first.parent;
  return list === null
    ? nodes.map(node => node.text).join(', ')
    : list.text.slice(first.startIndex - list.startIndex, last.endIndex - list.startIndex);
}

function selectorParts(picks: OperandPick[]): number[] {
  return picks.flatMap(pick => pick.kind === 'selector' ? [pick.part] : []);
}
