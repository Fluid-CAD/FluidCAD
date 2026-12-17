import type { NewVariable, ValueExpr } from '../../api';
import type { VariableInfo } from '../../ui/expression-core';
import type { ExpressionField } from '../../ui/expression-field';
import { iconUrl } from '../../ui/icon-url';
import { FeaturePanel } from './feature-panel';
import { OperandSlotControl, type OperandKind } from './operand-slot';
import type { DialogWidth } from './panel-controls';

/**
 * One operand row of a dialog, as its panel declares it: a row the
 * statement needs says what an Apply without it is told (`empty`), and an
 * `optional` one may stay empty (a fill's guides) — Apply and the preview go
 * without it, an edit that empties it takes its operands out of the
 * statement, and no pick hands it the armed border; a click on it does.
 */
export type OperandRowSpec<R extends string> = OperandRowLook<R> & (
  | { optional?: false; /** What an Apply with the row empty is told. */ empty: string }
  | { optional: true }
);

/** What every operand row declares, needed or optional. */
type OperandRowLook<R extends string> = {
  /**
   * The row's name: it renders in the body's `data-role="<row>-slot"`
   * element, and every request carries its picks under it.
   */
  row: R;
  kind: OperandKind;
  label: string;
  /** What the row asks for while it holds nothing — a list keeps it under its chips. */
  prompt: string;
  /**
   * The row's picks are each a piece of their own, kept one by one (a
   * composite curve's pieces, in an order that matters; a thicken's
   * surfaces): an edit opens on one chip per element of the statement's
   * argument, each kept as written by its place until it is taken out, with
   * the new picks after them ({@link OperandSlotControl}).
   */
  ordered?: boolean;
  /**
   * A statement may name none of the row's operands, its feature taking the
   * `select(…)` written before it (an offset surface's faces): an edit of
   * one opens on a "Current: last selection" chip, kept until a pick or its
   * ✕ ({@link OperandSlotControl}).
   */
  lastSelection?: boolean;
  /** A curve row that takes a vertex too, as the point it lies at (a fill's guides). */
  vertices?: boolean;
  /** A surface row that takes every face as that face, a surface's too, and no surface whole (the faces a fill is continuous with). */
  facesOnly?: boolean;
  /**
   * A curve row where a click on a sketch's wire is the one entity drawn
   * there — a line, an arc —, never the whole sketch (a fill's boundary,
   * picked side by side); the sketch's timeline row still takes it whole.
   */
  sketchEdges?: boolean;
  /**
   * An edit's chips read as a create's: each element of the statement's
   * argument that the scene resolves to one pick is labelled as that pick
   * (`Line · roots`, its line beside it), the element as written its
   * tooltip; one that resolves to none or several keeps its "Current: …".
   */
  keptAsPicks?: boolean;
};

/**
 * A signed value typed in a field, as the requests carry it — a number, or
 * an expression with the declaration a new name commits — or why it can't
 * be sent: an empty or unreadable field, or zero where the tool refuses it.
 */
export type SignedRead = { value: ValueExpr; newVariables?: NewVariable[] } | { error: string };

/**
 * A control beside the operand rows that takes the armed border too
 * (Project's Direction, a {@link DirectionSlotControl}): a click on it arms
 * it, and the panel arms one row at a time.
 */
export type ArmableControl = {
  onArm?: () => void;
  onChange?: () => void;
  setArmed(armed: boolean): void;
  reset(): void;
};

/**
 * A control beside the operand rows that joins their hand-on (Bridge's
 * From and To, an {@link EndSlotControl}): it says what it holds, so a pick
 * in the row before it can hand it the border while it is empty, and a
 * pick in it can hand the border on.
 */
export type HandingControl = ArmableControl & {
  /** It holds a pick of its own, not only an edit's own argument. */
  holds(): boolean;
  /** It holds nothing: no pick, and no statement argument it keeps. */
  isEmpty(): boolean;
};

/**
 * The panel of an operand-row dialog (Curves › Intersect, Project, Offset,
 * Bridge, Composite; Surfaces › Thicken, Offset, Fill): a {@link FeaturePanel}
 * whose rows of curve or surface picks ({@link OperandSlotControl}) are
 * built from their declarations, with the armed border kept across them
 * and the rows a subclass adds beside them ({@link armable}). One row is
 * armed at a time — the primary border, where viewport and timeline picks
 * land; a click on a row arms it. The dialog opens with the first operand
 * row armed, and a pick in an operand row hands the border to the next one
 * the statement needs while that one is empty ({@link advanceFrom}); an
 * optional row is never handed it. An option of the subclass may take a row
 * off show ({@link setRowShown}): it then takes no part in the requests. A
 * row beside them is
 * armed only by a click on it, unless it joins the hand-on
 * (`{ handsOn: true }`): then it follows the operand rows in that order — a
 * dialog may have no operand rows at all, and opens on the first such row
 * (Bridge's From, handing on to To).
 *
 * A subclass declares its rows, lays them out in its body HTML (one under
 * another by default) and adds its options — a value typed in a field among
 * them ({@link valueField}: Offset's distance) — and resets them with
 * {@link resetOptions}. Pure DOM state — the service owns the scene, the
 * previews and the apply call.
 */
export abstract class OperandRowPanel<R extends string, X extends string = never> extends FeaturePanel {
  /** Another row took the armed border — the service re-aims the viewer. */
  onArmedRowChange?: () => void;

  /** The operand rows, in declaration order. */
  readonly rows: readonly R[];
  private readonly specs = new Map<R, OperandRowSpec<R>>();
  private readonly slots = new Map<R, OperandSlotControl>();
  private readonly extras = new Map<X, ArmableControl>();
  /** The rows beside the operand rows that join the hand-on, in the order they were added. */
  private readonly handing = new Map<X, HandingControl>();
  /** The rows — operand rows and rows beside them — an option of the subclass took off show. */
  private readonly offShow = new Set<R | X>();
  private readonly valueFields: ExpressionField[] = [];
  private readonly editTitle: string;
  private armed: R | X;

  protected constructor(
    container: HTMLElement,
    opts: {
      /** The tool's id: the panel's element id and its icon derive from it. */
      id: string;
      title: string;
      /** The title over an edit of an existing statement. */
      editTitle: string;
      width?: DialogWidth;
      /** The operand rows; none for a dialog of rows beside them alone (Bridge's two ends). */
      rows: readonly OperandRowSpec<R>[];
      /** The body, holding a `data-role="<row>-slot"` element per operand row; default: the rows one under another. */
      bodyHtml?: string;
    },
  ) {
    super(container, {
      id: `fluidcad-${opts.id}-panel`,
      title: opts.title,
      icon: iconUrl(opts.id),
      width: opts.width,
      bodyHtml: opts.bodyHtml ?? OperandRowPanel.slotsHtml(opts.rows),
    });
    this.editTitle = opts.editTitle;
    this.rows = opts.rows.map(spec => spec.row);
    for (const spec of opts.rows) {
      this.specs.set(spec.row, spec);
      const control = new OperandSlotControl(this.role(`${spec.row}-slot`), {
        kind: spec.kind,
        label: spec.label,
        prompt: spec.prompt,
        multiple: true,
        ordered: spec.ordered,
        lastSelection: spec.lastSelection,
        vertices: spec.vertices,
        facesOnly: spec.facesOnly,
        sketchEdges: spec.sketchEdges,
        keptAsPicks: spec.keptAsPicks,
      });
      control.onArm = () => this.armRow(spec.row);
      control.onChange = () => this.onChange?.();
      this.slots.set(spec.row, control);
    }
    this.armed = this.rows[0];
  }

  /** The row picks land in. */
  get armedRow(): R | X {
    return this.armed;
  }

  /** The rows beside the operand rows, in the order they were added. */
  get extraRows(): readonly X[] {
    return [...this.extras.keys()];
  }

  /** The panel holds value fields ({@link valueField}): the service lists the variables in scope for them as the dialog opens. */
  get hasValueFields(): boolean {
    return this.valueFields.length > 0;
  }

  /** The variables every value field's dropdown offers and its expressions read. */
  setScopeVariables(variables: VariableInfo[]): void {
    for (const field of this.valueFields) {
      field.setVariables(variables);
    }
  }

  /** The control of an operand row. */
  slot(row: R): OperandSlotControl {
    return this.slots.get(row);
  }

  /** `row` is one of the operand rows, not a row beside them. */
  isOperandRow(row: R | X): row is R {
    return this.rows.some(operand => operand === row);
  }

  /** What an Apply with the operand row empty is told; nothing for a row that may stay empty. */
  emptyMessage(row: R): string {
    const spec = this.specs.get(row);
    return 'empty' in spec ? spec.empty : '';
  }

  /** The operand row may stay empty. */
  isOptional(row: R): boolean {
    return this.specs.get(row).optional === true;
  }

  /** The row is on show: an operand row takes part in the requests, and any row may take the armed border. */
  isRowShown(row: R | X): boolean {
    return !this.offShow.has(row);
  }

  /** Create mode: every row empty, the options at their defaults, the first row armed. */
  show(): void {
    this.shell.setTitle(null);
    this.clearRows();
    this.resetOptions();
    this.armRow(this.firstRow());
    this.shell.show();
  }

  /**
   * Edit mode: the service seeds the rows with the statement's own
   * arguments and the options as written; the first row opens armed, a
   * pick there replacing (or adding to) what the statement has.
   */
  showEdit(): void {
    this.shell.setTitle(this.editTitle);
    this.armRow(this.firstRow());
    this.shell.show();
  }

  /** Arm one row: it wears the primary border and takes the next pick. */
  armRow(row: R | X): void {
    const changed = this.armed !== row;
    this.armed = row;
    for (const operand of this.rows) {
      this.slot(operand).setArmed(operand === row);
    }
    for (const [name, control] of this.extras) {
      control.setArmed(name === row);
    }
    if (changed) {
      this.onArmedRowChange?.();
    }
  }

  /**
   * A pick just landed in `row`: once it holds a pick, the next row of the
   * hand-on — the operand rows, then the rows beside them that joined it —
   * takes the armed border if it is empty, so the next click fills it. A
   * next row that holds something — picks, or an edit's own argument —
   * leaves `row` armed for more, and a row outside the hand-on hands on to
   * nothing.
   */
  advanceFrom(row: R | X): void {
    const chain = this.handOn();
    const at = chain.indexOf(row);
    const next = at < 0 ? undefined : chain[at + 1];
    if (next !== undefined && this.rowHolds(row) && this.rowIsEmpty(next)) {
      this.armRow(next);
    }
  }

  /** Release the rows: no chips, and no consumed object kept drawn for them. */
  clearRows(): void {
    for (const row of this.rows) {
      this.slot(row).reset();
    }
    for (const control of this.extras.values()) {
      control.reset();
    }
  }

  /** The row holds at least one pick of its own. */
  static holds(slot: OperandSlotControl): boolean {
    const picks = slot.picks();
    return !('keep' in picks) && picks.picks.length > 0;
  }

  /** The row holds nothing: no pick, and no statement argument it keeps. */
  static isEmpty(slot: OperandSlotControl): boolean {
    const picks = slot.picks();
    return !('keep' in picks) && picks.picks.length === 0;
  }

  /** The operand rows' elements, one under another: a body's default, or its start. */
  protected static slotsHtml<R extends string>(rows: readonly OperandRowSpec<R>[]): string {
    return rows.map(spec => `<div data-role="${spec.row}-slot"></div>`).join('');
  }

  /**
   * Put a row on or off show, as an option of the subclass decides (a
   * fill's adjacent faces, which position continuity has no use for; the
   * Targets row of a split's other tab): `element` is what hides — the
   * row's slot, or the group the body wraps it in. A row off show keeps what
   * it holds, takes no part in the requests nor in the highlight, is never
   * handed the armed border, and hands it back to the first row on show if
   * it wore it.
   */
  protected setRowShown(row: R | X, shown: boolean, element: HTMLElement = this.role(`${row}-slot`)): void {
    element.classList.toggle('hidden', !shown);
    if (shown) {
      this.offShow.delete(row);
      return;
    }
    this.offShow.add(row);
    if (this.armed === row) {
      this.armRow(this.firstRow());
    }
  }

  /** Create mode, after the rows emptied: the subclass's options back to their defaults. */
  protected resetOptions(): void {}

  /**
   * Make the body's `data-role="<role>"` input a value field, a number or
   * an expression ({@link ExpressionField}): Enter applies, typing is a
   * change of the panel's, and its dropdown offers the variables in scope
   * where the statement lands. The subclass reads it into its requests.
   */
  protected valueField(role: string): ExpressionField {
    const field = this.enhance(role);
    this.valueFields.push(field);
    return field;
  }

  /**
   * A value field whose sign picks the side (an offset's distance, Thicken's
   * thickness), read for the requests: what it holds, or the message keeping
   * them back — `noun` names the value in it. Zero is refused, unless the
   * tool makes something of it (`zero`: an offset surface's copy).
   */
  protected readSigned(field: ExpressionField, noun: string, opts: { zero?: boolean } = {}): SignedRead {
    const read = field.read();
    if ('error' in read && read.error !== 'empty') {
      return { error: `Enter a valid ${noun} — ${read.error}.` };
    }
    if ('error' in read && opts.zero) {
      return { error: `Enter a ${noun}.` };
    }
    if ('error' in read || (read.value === 0 && !opts.zero)) {
      return { error: `Enter a ${noun} other than zero: a negative one goes to the other side.` };
    }
    return { value: read.value, ...(read.newVariable ? { newVariables: [read.newVariable] } : {}) };
  }

  /**
   * Add a row beside the operand rows: a click on it arms it, a change in it
   * is the panel's. With `handsOn` it joins the hand-on after the operand
   * rows and the rows that joined before it ({@link advanceFrom}).
   */
  protected armable<C extends ArmableControl>(row: X, control: C): C;
  protected armable<C extends HandingControl>(row: X, control: C, opts: { handsOn: true }): C;
  protected armable<C extends ArmableControl>(row: X, control: C, opts: { handsOn?: boolean } = {}): C {
    control.onArm = () => this.armRow(row);
    control.onChange = () => this.onChange?.();
    this.extras.set(row, control);
    if (opts.handsOn) {
      this.handing.set(row, control as unknown as HandingControl);
    }
    // A dialog of rows beside the operand rows alone has had no row to arm yet.
    this.armed ??= row;
    return control;
  }

  /** The rows a pick hands the border along, in order: the operand rows the statement needs, then the rows beside them that joined — those on show. */
  private handOn(): (R | X)[] {
    return [...this.rows.filter(row => !this.isOptional(row)), ...this.handing.keys()].filter(row => this.isRowShown(row));
  }

  /** The row the dialog opens on: the first of the hand-on, else the first operand row on show, else the first row beside them on show. */
  private firstRow(): R | X {
    return this.handOn()[0] ?? this.rows.find(row => this.isRowShown(row)) ?? this.extraRows.find(row => this.isRowShown(row)) ?? this.rows[0];
  }

  private rowHolds(row: R | X): boolean {
    return this.isOperandRow(row) ? OperandRowPanel.holds(this.slot(row)) : this.handing.get(row)?.holds() === true;
  }

  private rowIsEmpty(row: R | X): boolean {
    return this.isOperandRow(row) ? OperandRowPanel.isEmpty(this.slot(row)) : this.handing.get(row)?.isEmpty() === true;
  }
}
