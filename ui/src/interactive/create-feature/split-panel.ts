import type { FeatureExprValue, FeatureRefValue, SplitKeepSide, SplitMode } from '../../api';
import type { VariableInfo } from '../../ui/expression-core';
import { choiceSeed, SelectControl } from './expression-rows';
import { OperandRowPanel } from './operand-row-panel';
import { ChoiceTabs } from './panel-controls';
import { SplitCutSlotControl } from './split-cut-slot';
import { SplitTargetsRow } from './split-targets-row';

/** The Split dialog's operand row: the Face tab's Targets, faces picked as a surface row picks them. */
export type SplitOperandRow = 'targets';

/** The rows of the Split dialog beside it: the Solid tab's Targets, and what cuts. */
export type SplitRow = 'solids' | 'cut';

/** The side a split keeps as the dialog reads it: a side, or the expression its ƒ holds. */
export type SplitKeep = SplitKeepSide | FeatureExprValue;

/** What the Face tab's Targets row asks for while it holds nothing. */
export const FACE_TARGETS_PROMPT = 'Pick the faces to divide — of solids or surfaces';

/** What an Apply with the Face tab's Targets empty is told. */
export const EMPTY_FACE_TARGETS = 'Pick the faces to divide: faces of solids or of surfaces, or a surface\'s row.';

/** Why Keep stays on Both while a target is a face of a solid. */
export const KEEP_ON_SOLID_FACES = 'Both sides stay: a solid\'s faces are divided in place, and dropping a side would open '
  + 'the solid. Split the solid in the Solid tab to cut a side off.';

/** What the Cut row's tooltip says each kind of cut is, in each tab. */
const CUT_TIP: Record<SplitMode, string> = {
  solid: 'An origin plane, a plane() or a flat face cuts along its plane; a sketch line along what it sweeps out of its sketch',
  face: 'An origin plane, a plane() or a flat face cuts along its plane; a sketch line along what it sweeps out of its '
    + 'sketch; a surface — or faces — where it crosses; a curve lying on the faces — or edges — along itself',
};

/**
 * The Split dialog — `split(cut, ...targets).keep(side)`, opened from the
 * Split button. Two tabs say what it splits:
 *
 * - **Solid**: solids are cut into pieces. Targets ({@link SplitTargetsRow})
 *   names the solids, or none for every solid in scope; Cut is a plane, a
 *   flat face or a sketch line.
 * - **Face**: faces are divided — a solid's in place, a surface falling
 *   apart into surfaces. Targets is a surface row: a click on a face takes
 *   that face, of a solid or a surface, and a surface's timeline row the
 *   whole surface; at least one. Cut is a plane, a sketch line, a surface
 *   or a curve.
 *
 * Under the tabs, the rows in order: Targets, Cut ({@link SplitCutSlotControl}),
 * and Keep — Both sides, the Front side (the side the cut's normal points
 * to — to the right of a line or a curve) or the Back side; an expression
 * under its ƒ. A face of a solid among the Face tab's targets holds Keep on
 * Both, saying why ({@link setKeepLock}): dropping a side would open the
 * solid.
 *
 * The dialog opens on the tab's Targets; a click on a row arms it, and a
 * pick hands nothing on — Targets and Cut both take several faces, and a
 * second target must not land as the cut. The cut is where it is:
 * moving it is the Plane tool's job, so there is no offset field. Pure DOM +
 * form state — the service owns the scene, the previews and the apply call.
 */
export class SplitPanel extends OperandRowPanel<SplitOperandRow, SplitRow> {
  /** The user chose the other tab: the rows of the one left keep what they hold, off show. */
  onModeChange?: () => void;

  readonly solids: SplitTargetsRow;
  readonly cut: SplitCutSlotControl;
  private readonly tabs: ChoiceTabs<SplitMode>;
  private readonly keep: SelectControl<SplitKeepSide>;
  /** Keep held on Both: why, and the side the user had, back once the reason is gone; null while Keep is free. */
  private keepLock: { reason: string; side: SplitKeep } | null = null;

  constructor(container: HTMLElement) {
    super(container, {
      id: 'split',
      title: 'Split',
      editTitle: 'Edit split',
      rows: [{
        row: 'targets',
        kind: 'surface',
        label: 'Targets',
        prompt: FACE_TARGETS_PROMPT,
        ordered: true,
        empty: EMPTY_FACE_TARGETS,
      }],
      bodyHtml: `
        <div data-role="mode-tabs" class="join w-full"></div>
        <div data-role="solids-slot" title="The solids cut — none for every solid in scope"></div>
        <div data-role="targets-slot" title="The faces divided: a click on a face takes that face, a surface's timeline row the whole surface"></div>
        <div data-role="cut-slot"></div>
        <label class="flex flex-col gap-1.5"
          title="Which pieces stay. Front is the side the cut's normal points to — to the right of a sketched edge travelled from the sketch's front, the side a cutting surface's normals point to, to the right of a curve travelled on the faces' outer side; the preview paints the dropped pieces red">
          <span data-role="keep-label" class="text-base-content/70">Keep</span>
          <select data-role="keep" class="select select-sm select-bordered w-full text-xs">
            <option value="both" title="Keep the pieces on both sides — split(cut, …)">Both sides</option>
            <option value="front" title="Keep the pieces on the side the normal points to — .keep('front')">Front side</option>
            <option value="back" title="Keep the pieces on the other side — .keep('back')">Back side</option>
          </select>
          <span data-role="keep-note" class="hidden text-xs text-base-content/60"></span>
        </label>
      `,
    });

    this.tabs = new ChoiceTabs<SplitMode>(this.role('mode-tabs'), [
      { key: 'solid', label: 'Solid', title: 'Cut solids into pieces — split(cut, ...solids)' },
      { key: 'face', label: 'Face', title: 'Divide faces of solids or surfaces — split(cut, ...faces); a surface falls apart into surfaces' },
    ], 'solid');
    this.tabs.onChange = () => {
      this.showMode();
      this.onModeChange?.();
      this.onChange?.();
    };
    // The Keep dropdown takes an expression (`.keep(flag ? 'front' : 'back')`) under its ƒ.
    this.keep = new SelectControl(this.role('keep'), this.role('keep-label'), { name: 'keep', label: 'Keep' });
    this.keep.onChange = () => this.onChange?.();
    this.keep.onSubmit = () => this.onApply?.();
    this.solids = this.armable('solids', new SplitTargetsRow(this.role('solids-slot')));
    this.cut = this.armable('cut', new SplitCutSlotControl(this.role('cut-slot')));
    this.showMode();
  }

  /** What the dialog splits: solids, or faces. */
  get mode(): SplitMode {
    return this.tabs.value;
  }

  /** The tab's Targets row: the solids cut, or the faces divided. */
  get targetsRow(): SplitOperandRow | SplitRow {
    return this.mode === 'face' ? 'targets' : 'solids';
  }

  /** Open on a tab — the statement's own, a selection's —, its Targets armed; no change fires. */
  setMode(mode: SplitMode): void {
    this.tabs.setValue(mode);
    this.showMode();
  }

  /** The Keep row's expression lists the variables in scope where the statement lands. */
  override get hasValueFields(): boolean {
    return true;
  }

  override setScopeVariables(variables: VariableInfo[]): void {
    super.setScopeVariables(variables);
    this.keep.setVariables(variables);
  }

  /** The side to keep as the requests carry it — Both while it is held there — or the message keeping them back (an expression that does not read). */
  readKeep(): { value: SplitKeep } | { error: string } {
    return this.keepLock ? { value: 'both' } : this.keep.read();
  }

  /** Set the side to keep — the statement's own: a side, or the reference or expression it holds; no change fires. */
  setKeep(keep: SplitKeepSide | FeatureRefValue | FeatureExprValue): void {
    const side = choiceSeed(keep);
    if (this.keepLock) {
      this.keepLock = { ...this.keepLock, side };
    } else {
      this.keep.setValue(side);
    }
  }

  /**
   * Hold Keep on Both, saying why (`reason`: a face of a solid among the
   * targets), or free it (null) — back on the side it had. No change fires.
   */
  setKeepLock(reason: string | null): void {
    if (reason !== null && !this.keepLock) {
      const read = this.keep.read();
      this.keepLock = { reason, side: 'value' in read ? read.value : 'both' };
      this.keep.setValue('both');
    } else if (reason === null && this.keepLock) {
      const { side } = this.keepLock;
      this.keepLock = null;
      this.keep.setValue(side);
    }
    const note = this.role('keep-note');
    note.textContent = reason ?? '';
    note.classList.toggle('hidden', reason === null);
    this.role<HTMLSelectElement>('keep').disabled = reason !== null;
    this.keep.mode.toggle.disabled = reason !== null;
  }

  /** Create mode: the Solid tab, both sides kept. */
  protected override resetOptions(): void {
    this.setKeepLock(null);
    this.keep.setValue('both');
    this.setMode('solid');
  }

  /** The tab's rows on show, the other tab's Targets off show, the Cut row told what it cuts; the tab's Targets armed. */
  private showMode(): void {
    const mode = this.mode;
    this.setRowShown('targets', mode === 'face');
    this.setRowShown('solids', mode === 'solid');
    this.cut.setMode(mode);
    this.role('cut-slot').title = CUT_TIP[mode];
    this.armRow(this.targetsRow);
  }
}
