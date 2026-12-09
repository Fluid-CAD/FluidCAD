import { ChoiceTabs, OpTabs } from './panel-controls';
import { FeaturePanel } from './feature-panel';
import { SketchProfileOption } from './sketch-profiles';
import { SketchSlotControl, SketchSlotSelection } from './sketch-slot';
import { ScopeSlotControl } from './scope-slot';
import { RegionPickControl } from './region-pick-control';
import { PickSlotChip } from '../pick-slot';
import { TabOptionValues, TabSide } from '../../api';
import { ExpressionField } from '../../ui/expression-field';
import { VariableInfo } from '../../ui/expression-core';
import { iconUrl } from '../../ui/icon-url';

/**
 * Where the tab's thickness comes from, which is what the dialog shows of
 * it: the rules of the part the statement lands in (`rules`, with the
 * thickness they state as text), the dialog's own field while that part
 * states none and Apply will write them (`field`), or nothing at all — an
 * existing tab in a part without rules (`none`).
 */
export type TabThicknessSource =
  | { kind: 'rules'; text: string }
  | { kind: 'field' }
  | { kind: 'none' };

/** Validated form values — the thickness only while the dialog's own field gives it — or the message to show. */
export type TabValues = (TabOptionValues & { thickness?: string }) | { error: string };

/**
 * The sheet metal Tab dialog: an Add / New tab row (a tab removes nothing),
 * the profile pick slot with its region row (a sketch, picked in the
 * timeline or by its wires in 3D), the side of the sketch plane the
 * thickness goes to, the thickness as the part's rules state it — read
 * only, with a link to the Rules dialog — or as a field while the part has
 * no rules yet, and the scope slot. Pure DOM + form state — the service
 * owns scene data, previews, and the apply call.
 */
export class TabPanel extends FeaturePanel {
  /** The scope chip at `index` was removed — the service owns the choices. */
  onRemoveScope?: (index: number) => void;
  /** A slot took the viewport — the service re-aims its pick channels, the profile's regions among them. */
  onArmedPickChange?: () => void;
  /** The link beside the thickness: open the part's Rules dialog. */
  onEditRules?: () => void;

  /** Which slot viewport picks land in: the profile (its regions), or the scope list (a face's whole solid). */
  private armedSlot: 'profile' | 'scope' = 'profile';
  private thicknessSource: TabThicknessSource = { kind: 'field' };

  private tabs: OpTabs<'new'>;
  private sideTabs: ChoiceTabs<TabSide>;
  private sideWrap: HTMLElement;
  private profileSlot: SketchSlotControl;
  private scopeSlot: ScopeSlotControl;
  private rulesLine: HTMLElement;
  private rulesValue: HTMLElement;
  private thicknessWrap: HTMLElement;
  private thicknessField: ExpressionField;

  constructor(container: HTMLElement) {
    super(container, {
      id: 'fluidcad-tab-panel',
      title: 'Tab',
      icon: iconUrl('tab'),
      bodyHtml: `
        <div data-role="tabs" class="join w-full"></div>
        <div data-role="profile-slot"></div>
        <div data-role="side-wrap" class="flex flex-col gap-1.5">
          <span class="text-base-content/70">Side</span>
          <div data-role="side-tabs" class="join w-full"></div>
        </div>
        <div data-role="rules-thickness" class="hidden items-center justify-between gap-2"
          title="A tab is as thick as the sheet metal rules of its part say">
          <span><span class="text-base-content/70">Thickness</span> <span data-role="rules-thickness-value"></span></span>
          <button data-role="edit-rules" type="button" class="link link-primary text-xs shrink-0">Edit rules</button>
        </div>
        <label data-role="thickness-wrap" class="flex flex-col gap-1.5"
          title="The thickness of the sheet — the part has no sheet metal rules yet, so Apply writes sheetMetal(thickness) ahead of the tab">
          <span class="text-base-content/70">Thickness</span>
          <input data-role="thickness" type="number" step="0.5" min="0" placeholder="required"
            class="input input-sm input-bordered w-full text-xs" />
        </label>
        <div data-role="scope-slot"></div>
      `,
    });

    this.tabs = new OpTabs<'new'>(this.role('tabs'), [
      { op: 'add', label: 'Add', title: 'Join the tab to the walls it touches — tab()' },
      { op: 'new', label: 'New', title: 'Keep the tab as a separate body — tab().new()' },
    ]);
    this.tabs.onChange = () => {
      this.syncControls();
      this.onChange?.();
    };

    this.profileSlot = new SketchSlotControl(this.role('profile-slot'), { label: 'Profile', regions: true });
    this.profileSlot.onChange = () => this.onChange?.();
    this.profileSlot.onArm = () => this.armSlot('profile');

    this.sideWrap = this.role('side-wrap');
    this.sideTabs = new ChoiceTabs<TabSide>(this.role('side-tabs'), [
      { key: 'one', label: 'One side', title: 'The thickness goes to the side the sketch faces — tab()' },
      { key: 'flip', label: 'Flip', title: 'The thickness goes to the other side of the sketch plane — tab().flip()' },
      { key: 'symmetric', label: 'Symmetric', title: 'Half the thickness to each side of the sketch plane — tab().symmetric()' },
    ], 'one', { compact: true });
    this.sideTabs.onChange = () => this.onChange?.();

    this.rulesLine = this.role('rules-thickness');
    this.rulesValue = this.role('rules-thickness-value');
    this.role('edit-rules').addEventListener('click', () => this.onEditRules?.());
    this.thicknessWrap = this.role('thickness-wrap');
    this.thicknessField = this.enhance('thickness');

    this.scopeSlot = new ScopeSlotControl(this.role('scope-slot'));
    this.scopeSlot.onRemove = (index) => this.onRemoveScope?.(index);
    this.scopeSlot.onArm = () => this.armSlot('scope');
  }

  /** The variables the thickness field's dropdown offers. */
  setScopeVariables(variables: VariableInfo[]): void {
    this.thicknessField.setVariables(variables);
  }

  /** Open for a new statement, every control on its default and the profile slot armed. */
  show(options: SketchProfileOption[]): void {
    this.armedSlot = 'profile';
    this.scopeSlot.setChips([]);
    this.shell.setTitle(null);
    this.tabs.reset();
    this.sideTabs.reset();
    this.setSideHidden(false);
    this.thicknessField.setValue('');
    this.profileSlot.reset(options);
    this.syncControls();
    this.shell.show();
  }

  /**
   * Open prefilled from an existing statement (edit mode). The profile slot
   * starts on a "Current: …" chip that keeps the statement's own profile;
   * picking another sketch re-sources it. `onWall`: the tab was drawn on a
   * wall, where the side is the wall's own and the row is not shown.
   */
  showEdit(state: TabOptionValues & { profileLabel: string | null; onWall: boolean }): void {
    this.armedSlot = 'profile';
    this.profileSlot.seedKeep(state.profileLabel);
    this.shell.setTitle('Edit tab');
    this.tabs.setOp(state.op);
    this.sideTabs.setValue(state.side);
    this.setSideHidden(state.onWall);
    this.thicknessField.setValue('');
    this.syncControls();
    this.shell.show();
  }

  /** What the dialog shows of the thickness: the rules' line, its own field, or that there are no rules. */
  setThickness(source: TabThicknessSource): void {
    this.thicknessSource = source;
    const field = source.kind === 'field';
    // `.flex` outranks `.hidden` in the stylesheet — toggle both.
    this.thicknessWrap.classList.toggle('hidden', !field);
    this.thicknessWrap.classList.toggle('flex', field);
    this.rulesLine.classList.toggle('hidden', field);
    this.rulesLine.classList.toggle('flex', !field);
    // Rules that state no readable number still say where the thickness comes from.
    this.rulesValue.textContent = source.kind !== 'rules' ? '— no rules'
      : source.text ? `${source.text} (rules)` : 'from the rules';
  }

  /** Refresh the offered sketches after a re-render, keeping the current choice when it is still offered. */
  setOptions(options: SketchProfileOption[]): void {
    this.profileSlot.setOptions(options);
    this.syncControls();
  }

  selectedOption(): SketchProfileOption | null {
    return this.profileSlot.selectedOption();
  }

  /** The region row under the profile slot — the service drives it. */
  get regionControl(): RegionPickControl {
    return this.profileSlot.regions!;
  }

  /** The profile slot's state, `keep` included (edit mode only). */
  profileSelection(): SketchSlotSelection | null {
    return this.profileSlot.selection();
  }

  /** Programmatic profile choice (a timeline pick); no change event fires. */
  selectProfile(index: number): void {
    this.profileSlot.selectIndex(index);
    this.syncControls();
  }

  get op(): 'add' | 'new' {
    return this.tabs.op;
  }

  /** The scope chips (the service owns the choices). */
  setScopeChips(chips: PickSlotChip[]): void {
    this.scopeSlot.setChips(chips);
  }

  /** The profile slot holds the viewport: its regions answer the pointer. */
  get profilePickArmed(): boolean {
    return this.armedSlot === 'profile';
  }

  /** Whole-solid viewport picks land in the scope list. */
  get scopePickArmed(): boolean {
    return this.scopeSlot.visible && this.armedSlot === 'scope';
  }

  values(): TabValues {
    const values: TabOptionValues = { op: this.tabs.op, side: this.sideTabs.value };
    if (this.thicknessSource.kind !== 'field') {
      return values;
    }
    const read = this.thicknessField.read();
    if ('error' in read) {
      return { error: read.error === 'empty' ? 'Enter the thickness of the sheet.' : `Enter a valid thickness — ${read.error}.` };
    }
    if (typeof read.value === 'number' && read.value <= 0) {
      return { error: 'The thickness must be greater than 0.' };
    }
    // The rules statement goes to the top of the part, above anything this
    // dialog could declare for it.
    if (read.newVariable) {
      return { error: `"${read.newVariable.name}" is not a variable of this part — enter a number or an existing variable.` };
    }
    return { ...values, thickness: String(read.value) };
  }

  /**
   * The preview found the chosen sketch on a wall (or no longer there): the
   * tab goes inside that wall's thickness, so no side is offered, and a
   * new statement is written without one. Answers whether a side that was
   * chosen had to be dropped.
   */
  setOnWall(onWall: boolean): boolean {
    const dropped = onWall && this.sideTabs.value !== 'one';
    if (dropped) {
      this.sideTabs.reset();
    }
    this.setSideHidden(onWall);
    return dropped;
  }

  private setSideHidden(hidden: boolean): void {
    this.sideWrap.classList.toggle('hidden', hidden);
    this.sideWrap.classList.toggle('flex', !hidden);
  }

  /** A slot claims the viewport: move the armed border and tell the service, unless it holds it already. */
  private armSlot(slot: 'profile' | 'scope'): void {
    if (this.armedSlot === slot) {
      return;
    }
    this.armedSlot = slot;
    this.syncControls();
    this.onArmedPickChange?.();
  }

  /** A separate body has no boolean to scope; a hidden scope slot hands the armed border back to the profile. */
  private syncControls(): void {
    this.scopeSlot.setVisible(this.tabs.op !== 'new');
    if (!this.scopeSlot.visible) {
      this.armedSlot = 'profile';
    }
    this.profileSlot.setArmed(this.armedSlot === 'profile');
    this.scopeSlot.setArmed(this.scopeSlot.visible && this.armedSlot === 'scope');
  }
}
