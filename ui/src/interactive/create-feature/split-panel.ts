import type { FeatureExprValue, FeatureRefValue, SplitKeepSide } from '../../api';
import type { VariableInfo } from '../../ui/expression-core';
import { choiceSeed, SelectControl } from './expression-rows';
import { OperandRowPanel } from './operand-row-panel';
import { SplitCutSlotControl } from './split-cut-slot';
import { SplitTargetsRow } from './split-targets-row';

/** The rows of the Split dialog, each beside no operand row: what cuts, and what is cut. */
export type SplitRow = 'cut' | 'targets';

/** The side a split keeps as the dialog reads it: a side, or the expression its ƒ holds. */
export type SplitKeep = SplitKeepSide | FeatureExprValue;

/** What the Cut row's tooltip says each kind of cut is. */
const CUT_TIP = 'An origin plane, a plane() or a flat face cuts along its plane; a sketch line along what it '
  + 'sweeps out of its sketch; a surface — or faces of a solid — where it crosses; a curve lying on the surface '
  + '— or edges — along itself';

/**
 * The Split dialog — `split(cut, { keep }, ...targets)`, opened from the
 * Split button and from Surfaces › Trim. Its rows:
 *
 * - **Cut** ({@link SplitCutSlotControl}): a plane, a sketch line, a
 *   surface or a curve;
 * - **Targets** ({@link SplitTargetsRow}): the solids and surfaces cut, or
 *   none for every solid in scope;
 * - **Keep**: Both sides, the Front side (the side the cut's normal points
 *   to — to the right of a line or a curve) or the Back side; an expression
 *   under its ƒ.
 *
 * The dialog opens with Cut armed; a click on a row arms it, and a pick
 * hands nothing on — Cut takes several faces or edges. The cut is where it
 * is: moving it is the Plane tool's job, so there is no offset field. Pure
 * DOM + form state — the service owns the scene, the previews and the apply
 * call.
 */
export class SplitPanel extends OperandRowPanel<never, SplitRow> {
  readonly cut: SplitCutSlotControl;
  readonly targets: SplitTargetsRow;
  private readonly keep: SelectControl<SplitKeepSide>;

  constructor(container: HTMLElement) {
    super(container, {
      id: 'split',
      title: 'Split',
      editTitle: 'Edit split',
      rows: [],
      bodyHtml: `
        <div data-role="cut-slot" title="${CUT_TIP}"></div>
        <div data-role="targets-slot"></div>
        <label class="flex flex-col gap-1.5"
          title="Which pieces stay. Front is the side the cut's normal points to — to the right of a sketched edge travelled from the sketch's front, the side a cutting surface's normals point to, to the right of a curve travelled on the surface's outer side; the preview paints the dropped pieces red">
          <span data-role="keep-label" class="text-base-content/70">Keep</span>
          <select data-role="keep" class="select select-sm select-bordered w-full text-xs">
            <option value="both" title="Keep the pieces on both sides — split(cut, …)">Both sides</option>
            <option value="front" title="Keep the pieces on the side the normal points to — { keep: 'front' }">Front side</option>
            <option value="back" title="Keep the pieces on the other side — { keep: 'back' }">Back side</option>
          </select>
        </label>
      `,
    });

    // The Keep dropdown takes an expression (`{ keep: flag ? 'front' : 'back' }`) under its ƒ.
    this.keep = new SelectControl(this.role('keep'), this.role('keep-label'), { name: 'keep', label: 'Keep' });
    this.keep.onChange = () => this.onChange?.();
    this.keep.onSubmit = () => this.onApply?.();
    // Cut first: the dialog opens on it.
    this.cut = this.armable('cut', new SplitCutSlotControl(this.role('cut-slot')));
    this.targets = this.armable('targets', new SplitTargetsRow(this.role('targets-slot')));
  }

  /** The Keep row's expression lists the variables in scope where the statement lands. */
  override get hasValueFields(): boolean {
    return true;
  }

  override setScopeVariables(variables: VariableInfo[]): void {
    super.setScopeVariables(variables);
    this.keep.setVariables(variables);
  }

  /** The side to keep as the requests carry it, or the message keeping them back (an expression that does not read). */
  readKeep(): { value: SplitKeep } | { error: string } {
    return this.keep.read();
  }

  /** Set the side to keep — the statement's own (a side, or the reference or expression it holds), or Trim's Front; no change fires. */
  setKeep(keep: SplitKeepSide | FeatureRefValue | FeatureExprValue): void {
    this.keep.setValue(choiceSeed(keep));
  }

  /** Create mode: both sides kept. */
  protected override resetOptions(): void {
    this.keep.setValue('both');
  }
}
