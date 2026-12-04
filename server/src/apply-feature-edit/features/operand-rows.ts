// The arguments of a statement written from rows of curve or surface picks: what each row takes, and the check, rendering, read-back and edit every such statement runs on them.

import type { TSNode } from '../../code-editor/index.ts';
import { objectLiteralEntries } from '../ast/args.ts';
import type { ChainSegment } from '../ast/chain.ts';
import type { ApplyFeatureEditSpec, EditRenderSpec } from '../spec.ts';
import { EndSpecs, type EndSpec } from './end.ts';
import { OperandPicks, type CurvePick, type KeptOperand } from './operand-picks.ts';

/**
 * What a row's picks are: curves and edges, or surfaces and faces (see
 * {@link OperandPicks.validate}) — or guides, what a surface is led
 * through: curves and edges as a curve row's, and points ({@link PointPick}).
 */
export type OperandRowKind = 'curve' | 'surface' | 'guide';

/**
 * A point among the picks of a guide row: a picked vertex, as an end slot
 * holds one ({@link EndSpec}) — a solid's corner as the end of the edge
 * that names it, a sketch point through its sketch, staged into its
 * export's expression before the statement is written.
 */
export type PointPick = { kind: 'point'; point: EndSpec };

/**
 * One pick of a row: an operand — in a curve or a guide row, one entity of
 * a sketch on its own too ({@link CurvePick}) — or, in a guide row, a point.
 */
export type RowPick = CurvePick | PointPick;

/** A row in an edit: kept as written, or its elements in their new order (`OperandEdit`, a guide row's with its points). */
export type RowEdit = { kind: 'keep' } | { kind: 'picks'; picks: (RowPick | KeptOperand)[] };

/** {@link RowEdit} for a row that takes no point. */
export type OperandRowEdit = { kind: 'keep' } | { kind: 'picks'; picks: (CurvePick | KeptOperand)[] };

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
   * A rest row, written as the call's remaining arguments: each of its
   * picks an argument of its own, in pick order — `curve(a, b, c)`,
   * `offset(2, a, b)` — where every other row writes one argument, a list
   * when it holds several, so that an edit adds, removes or moves one
   * operand and leaves the others as written. The same pick given twice is
   * written once, where it is first given. A statement has at most one,
   * after its other argument rows: every argument from there to the options
   * object is one of its operands. With it go whether its order is meaning
   * and the refusals of the forms no dialog shows pick by pick.
   */
  rest?: RestRow;
  /**
   * Written as a chained method of the row's name after the call —
   * `.adjacent(<faces>)`, `.guides(<guides>)` — its picks the method's
   * arguments, written, resolved and read back as `rest` says, which it
   * needs. Such a row may hold no pick: it then writes no chain, and a
   * statement without the chain reads it empty.
   */
  chain?: boolean;
};

/**
 * How a rest row ({@link OperandRow.rest}) is resolved and read back:
 * whether its order is meaning, and the words of the forms it refuses.
 */
export type RestRow = {
  /**
   * Whether the order of its operands is what the statement means — the
   * pieces of a composite curve, walked as written; the guides of a fill:
   * each pick is then resolved on its own and stands where it was picked.
   * Otherwise the row's edges or faces are synthesized together, as a
   * one-argument row's are, each selector they come to an argument.
   */
  ordered: boolean;
  /** The refusal of an operand spread from a list: `curve(...pieces)`. */
  spread: string;
  /**
   * The refusal of an operand that is itself a list: `curve([a, b])`.
   * Absent, a list's elements are read as operands of the row, as the
   * engine reads them; a list with none is not a form the dialog shows.
   */
  list?: string;
  /**
   * The refusal of no operand at all: `curve()`. Absent, the row reads
   * empty, and kept empty it is written as no argument: the engine takes
   * what it takes in its place (the `select(…)` written before the call).
   */
  none?: string;
};

/** Each row's picks, by row, as a create spec carries them; `G` names the guide rows, whose picks may be points. */
export type RowPicks<R extends string, G extends R = never> = Record<Exclude<R, G>, CurvePick[]> & Record<G, RowPick[]>;

/** Each row of an edit, by row: the statement's own argument kept as written (an absent row too), or re-picked; `G` names the guide rows. */
export type RowEdits<R extends string, G extends R = never> = Partial<Record<Exclude<R, G>, OperandRowEdit> & Record<G, RowEdit>>;

/** The statement a bare variable names, by its call site; null for any other expression. */
type OperandRef = { line: number; column: number } | null;

/**
 * Each row read back, as a parsed statement carries it: `<row>Texts`, its
 * operands verbatim — a list's elements, or the bare expression; a rest
 * row's arguments, one each; `<row>Refs`, the statement each one names (same
 * length); `<row>Arg`, the argument as written — a rest row's arguments
 * from the first to the last, with whatever stands between them, empty for
 * none — which a kept row writes again.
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
 * edges, { on })`, `curve(...parts)`, `offset(distance, ...faces)`,
 * `fill(...boundary).adjacent(...faces)` — and
 * what every such statement does with them alike: a
 * create spec's rows checked and rendered, the rows read back out of the
 * statement, an edit's rows kept verbatim or re-picked, and every selector
 * part rendered exactly once. A tool adds its own values before them and its
 * own options around them. `G` names its guide rows, whose picks may be
 * points.
 */
export class OperandRows<R extends string, G extends R = never> {
  /** The rows, in argument order, the chained ones after them. */
  readonly names: readonly R[];
  /** What each row takes, by row: how a request's picks for it are read. */
  readonly kinds: Readonly<Record<R, OperandRowKind>>;
  /**
   * The rows a request resolves pick by pick, never merged into one
   * selector: an ordered rest row and the ordered chained rows, each of
   * whose picks is an argument of its own whose place is meaning.
   */
  readonly ordered: readonly R[];
  /** The rows that may hold no pick: the chained ones. */
  readonly optional: readonly R[];
  /** The rows written as arguments of their own, in order, the rest row last. */
  private readonly argumentRows: readonly R[];
  /** The rows written as entries of the trailing options object, in order. */
  private readonly optionRows: readonly R[];
  /** The rest row, written as the call's remaining arguments; none when absent. */
  private readonly restRow: R | undefined;

  constructor(private readonly statement: OperandRowStatement<R>) {
    this.names = Object.keys(statement.rows) as R[];
    this.kinds = this.byRow(row => statement.rows[row].kind);
    this.optional = this.names.filter(row => statement.rows[row].chain === true);
    this.argumentRows = this.names.filter(row => !statement.rows[row].option && !statement.rows[row].chain);
    this.optionRows = this.names.filter(row => statement.rows[row].option === true);
    const spread = this.names.filter(row => statement.rows[row].rest !== undefined);
    const rest = spread.filter(row => !this.optional.includes(row));
    // A rest row takes every argument from its place to the options object,
    // so nothing can be told apart after it.
    if (rest.length > 1 || (rest.length === 1 && this.argumentRows.at(-1) !== rest[0])) {
      throw new Error(`${statement.callee}: a rest row is the one such row, after every other argument row`);
    }
    if (this.optional.some(row => !spread.includes(row))) {
      throw new Error(`${statement.callee}: a chained row says how its arguments are read, as a rest row does`);
    }
    this.restRow = rest[0];
    this.ordered = spread.filter(row => statement.rows[row].rest!.ordered);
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
   * A rest row's argument is its arguments, as {@link arguments} and
   * {@link edited} give them; kept empty, it writes none. An option whose
   * argument is the variable of its own name is written shorthand, `{ on }`,
   * as such a statement reads back.
   */
  call(args: Record<R, string>, values: readonly string[] = []): string {
    const options = this.optionRows.map(row => args[row] === row ? row : `${row}: ${args[row]}`);
    const written = [
      ...values,
      ...this.argumentRows.flatMap(row => row === this.restRow && args[row] === '' ? [] : [args[row]]),
      ...(options.length > 0 ? [`{ ${options.join(', ')} }`] : []),
    ];
    return `${this.statement.callee}(${written.join(', ')})`;
  }

  /**
   * The chain a chained row writes after the call, from its argument as
   * {@link arguments} and {@link edited} give it: `.adjacent(<faces>)`, or
   * nothing for a row that holds none.
   */
  chain(row: R, args: Record<R, string>): string {
    return args[row] === '' ? '' : `.${row}(${args[row]})`;
  }

  /**
   * The argument each row writes: its picks in pick order, one bare, several
   * as a list (see {@link OperandPicks.argument}) — a rest row's and a
   * chained row's each an argument of its own, a pick given twice once.
   */
  arguments(
    picks: RowPicks<R, G>,
    parts: ApplyFeatureEditSpec['parts'],
    varFor: (producer: number) => string | null,
  ): Record<R, string> {
    const given = picks as Record<R, RowPick[]>;
    return this.byRow(row => this.written(row, OperandRows.render(this.given(row, given[row]), parts, varFor)));
  }

  /**
   * Checks a create spec's rows — each a list of picks of its row's kind,
   * none empty but a chained one — and answers the selector parts they
   * render, or the refusal of the first row that fails.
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
    edit: RowEdits<R, G>,
    parsed: ParsedOperandRows<R>,
    spec: EditRenderSpec,
    varFor: (producer: number) => string | null,
  ): { args: Record<R, string>; parts: number[] } | { error: string } {
    const name = OperandPicks.editNamer(spec, varFor);
    const parts: number[] = [];
    const args = {} as Record<R, string>;
    for (const row of this.names) {
      const rowEdit = (edit as Partial<Record<R, RowEdit>>)[row];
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
        : this.written(row, elements.flatMap(element => element.kind === 'verbatim'
          ? [kept[element.sourceIndex]]
          : OperandRows.render([element], spec.parts, name)));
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
   * one missing, a computed key or a spread. A rest row is every argument
   * from its place to the options object, one operand each — or, where it
   * takes lists, each list's elements: a spread among them is refused in
   * the row's own words, and so are a list and none where the row refuses
   * them. A chained row is read the same way off the arguments of its
   * chain among `chains` (the statement's chained calls, by method), and
   * reads empty when the statement does not chain it.
   */
  parse(args: TSNode[], start: number, chains?: ReadonlyMap<string, ChainSegment>): ParsedOperandRows<R> | { error: string } {
    let parsed = this.restRow !== undefined
      ? this.parseRest(args, start, this.restRow)
      : this.parseArguments(args, start);
    for (const row of this.optional) {
      if ('error' in parsed) {
        break;
      }
      const read = this.readSpread(row, chains?.get(row)?.args ?? [], start);
      parsed = 'error' in read ? read : { ...parsed, ...read };
    }
    return parsed;
  }

  /** {@link parse} for a statement with no rest row: the values, then the argument rows one each, then the options object. */
  private parseArguments(args: TSNode[], start: number): ParsedOperandRows<R> | { error: string } {
    const values = this.statement.values?.length ?? 0;
    const objects = this.optionRows.length > 0 ? 1 : 0;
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
   * {@link parse} for a statement with a rest row: the values and the rows
   * before it one argument each, then its operands, then the options
   * object.
   */
  private parseRest(args: TSNode[], start: number, restRow: R): ParsedOperandRows<R> | { error: string } {
    const values = this.statement.values?.length ?? 0;
    const objects = this.optionRows.length > 0 ? 1 : 0;
    const first = values + this.argumentRows.length - 1;
    const operands = args.slice(first, args.length - objects);
    if (args.length < first + objects || args.slice(0, first).some(arg => arg.type === 'spread_element')) {
      return { error: this.statement.shapeError };
    }
    const none = this.statement.rows[restRow].rest!.none;
    if (operands.length === 0 && none !== undefined) {
      return { error: none };
    }
    const read = this.readSpread(restRow, operands, start);
    if ('error' in read) {
      return read;
    }
    const nodes = {} as Record<R, TSNode>;
    this.argumentRows.slice(0, -1).forEach((row, i) => {
      nodes[row] = args[values + i];
    });
    const rest = this.readWithOptions(nodes, args, start);
    return 'error' in rest ? rest : { ...rest, ...read };
  }

  /**
   * A rest row or a chained row read off the arguments it is written as,
   * one operand each — or, where it takes lists, each list's elements. A
   * spread among them and, where the row refuses one, a list are refused
   * in the row's own words; a list of nothing in the statement's.
   */
  private readSpread(row: R, operands: TSNode[], start: number): ParsedOperandRows<R> | { error: string } {
    const reading = this.statement.rows[row].rest!;
    const elements = reading.list === undefined ? operands.flatMap(arg => OperandPicks.elements(arg)) : operands;
    if (elements.some(arg => arg.type === 'spread_element')) {
      return { error: reading.spread };
    }
    if (reading.list !== undefined && operands.some(arg => arg.type === 'array')) {
      return { error: reading.list };
    }
    if (operands.some(arg => OperandPicks.elements(arg).length === 0)) {
      return { error: this.statement.shapeError };
    }
    const read = OperandPicks.parseArguments(elements, start);
    return {
      [`${row}Texts`]: read.texts,
      [`${row}Refs`]: read.refs,
      [`${row}Arg`]: operands.length > 0 ? spanText(operands) : '',
    } as ParsedOperandRows<R>;
  }

  /**
   * The rows `nodes` holds an argument for, read from it, the option rows
   * first found in the options object that ends `args`.
   */
  private readWithOptions(
    nodes: Record<R, TSNode>,
    args: TSNode[],
    start: number,
  ): ParsedOperandRows<R> | { error: string } {
    if (this.optionRows.length > 0) {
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
    return this.readRows(nodes, start, this.names.filter(row => nodes[row] !== undefined));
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

  /**
   * One row's picks, checked as its kind's: a refusal names the row, an
   * empty row says what it wants — but a chained one, which may be empty.
   */
  private rowPicks(
    row: R,
    picks: unknown,
    spec: Pick<ApplyFeatureEditSpec, 'producers' | 'parts'>,
  ): RowPick[] | { error: string } {
    const { kind, label, wants } = this.statement.rows[row];
    const valid = kind === 'surface' ? OperandPicks.validate(kind, picks, label, spec) : OperandRows.curvePicks(picks, label, spec, kind === 'guide');
    if ('error' in valid) {
      return { error: this.malformed(valid.error) };
    }
    if (valid.length === 0 && !this.optional.includes(row)) {
      return { error: `${this.statement.callee}: ${label} is empty — pick ${wants} for it` };
    }
    return this.given(row, valid);
  }

  /**
   * Reads `picks` as the picks of the curve or guide row `slot`: each a
   * curve pick ({@link OperandPicks.validateCurve}) — an entity of a sketch
   * already staged into its expression — or, where the row takes `points`,
   * a point the spec holds ({@link EndSpecs.validate}), a sketch point
   * staged likewise.
   */
  private static curvePicks(
    picks: unknown,
    slot: string,
    spec: Pick<ApplyFeatureEditSpec, 'producers' | 'parts'>,
    points: boolean,
  ): RowPick[] | { error: string } {
    if (!Array.isArray(picks)) {
      return OperandPicks.validate('curve', picks, slot, spec);
    }
    const valid: RowPick[] = [];
    for (const pick of picks as ({ kind?: unknown; point?: unknown } | null)[]) {
      if (pick?.kind !== 'point' || !points) {
        const curve = OperandPicks.validateCurve(pick, slot, spec);
        if ('error' in curve) {
          return curve;
        }
        if (OperandPicks.isSketchEntity(curve)) {
          return { error: `${slot} names a sketch entity whose export was not staged` };
        }
        valid.push(curve);
        continue;
      }
      const point = EndSpecs.validate(pick.point, spec, `a point of ${slot}`);
      if ('error' in point) {
        return point;
      }
      if (EndSpecs.isSketchPoint(point)) {
        return { error: `${slot} names a sketch point whose export was not staged` };
      }
      valid.push({ kind: 'point', point });
    }
    return valid;
  }

  /**
   * One expression per pick, in pick order: an operand's as
   * {@link OperandPicks.render} writes it, a point's as an end slot writes
   * one ({@link EndSpecs.render}); an entity of a sketch as the expression
   * its export wrote. A sketch point and a sketch entity reach here staged.
   */
  private static render(
    picks: RowPick[],
    parts: ApplyFeatureEditSpec['parts'],
    varFor: (producer: number) => string | null,
  ): string[] {
    return picks.flatMap(pick => {
      if (pick.kind === 'expression') {
        return [pick.expression];
      }
      if (pick.kind === 'sketch') {
        throw new Error('a sketch entity was not staged before the statement was rendered');
      }
      if (pick.kind !== 'point') {
        return OperandPicks.render([pick], parts, varFor);
      }
      const text = EndSpecs.render(pick.point, parts, varFor);
      if (text === null) {
        throw new Error('a guide that is a sketch point was not staged before the statement was rendered');
      }
      return [text];
    });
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
  ): (RowPick | KeptOperand)[] | { error: string } {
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
      : next.next().value as RowPick);
  }

  /** Whether a row's picks are each an argument of their own: the rest row's and a chained row's. */
  private spreads(row: R): boolean {
    return this.statement.rows[row].rest !== undefined;
  }

  /** A row's elements as it writes them: a rest row's and a chained row's each once, where it is first given. */
  private given<P>(row: R, elements: P[]): P[] {
    return this.spreads(row) ? OperandPicks.distinct(elements) : elements;
  }

  /**
   * A row's argument from its operands' expressions: one bare, several as a
   * list — a rest row's and a chained row's each an argument of its own.
   */
  private written(row: R, exprs: string[]): string {
    return this.spreads(row) ? exprs.join(', ') : OperandPicks.argument(exprs);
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
  private static unchanged(elements: (RowPick | KeptOperand)[], kept: string[]): boolean {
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

/** The selector parts the picks render: a selector's own, a point's edge's. */
function selectorParts(picks: RowPick[]): number[] {
  return picks.flatMap(pick => pick.kind === 'selector' ? [pick.part] : pick.kind === 'point' ? EndSpecs.parts(pick.point) : []);
}
