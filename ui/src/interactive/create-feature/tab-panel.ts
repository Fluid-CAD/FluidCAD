import { ChoiceTabs, OpTabs } from './panel-controls';
import { FeaturePanel } from './feature-panel';
import { SketchProfileOption } from './sketch-profiles';
import { SketchSlotControl, SketchSlotSelection } from './sketch-slot';
import { ScopeSlotControl } from './scope-slot';
import { RegionPickControl } from './region-pick-control';
import { RulesThicknessRow, type TabThicknessSource } from './rules-thickness-line';
import { PickSlotChip } from '../pick-slot';
import { TabOptionValues, TabSide } from '../../api';
import { VariableInfo } from '../../ui/expression-core';
import { iconUrl } from '../../ui/icon-url';

export type { TabThicknessSource } from './rules-thickness-line';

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

  private tabs: OpTabs<'new'>;
  private sideTabs: ChoiceTabs<TabSide>;
  private sideWrap: HTMLElement;
  private profileSlot: SketchSlotControl;
  private scopeSlot: ScopeSlotControl;
  private thickness: RulesThicknessRow;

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
        ${RulesThicknessRow.html('tab', true)}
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

    this.thickness = new RulesThicknessRow(this.body, this.enhance('thickness'));
    this.thickness.onEditRules = () => this.onEditRules?.();
    this.thickness.show({ kind: 'field' });

    this.scopeSlot = new ScopeSlotControl(this.role('scope-slot'));
    this.scopeSlot.onRemove = (index) => this.onRemoveScope?.(index);
    this.scopeSlot.onArm = () => this.armSlot('scope');
  }

  /** The variables the thickness field's dropdown offers. */
  setScopeVariables(variables: VariableInfo[]): void {
    this.thickness.field.setVariables(variables);
  }

  /** Open for a new statement, every control on its default and the profile slot armed. */
  show(options: SketchProfileOption[]): void {
    this.armedSlot = 'profile';
    this.scopeSlot.setChips([]);
    this.shell.setTitle(null);
    this.tabs.reset();
    this.sideTabs.reset();
    this.setSideHidden(false);
    this.thickness.clear();
    this.profileSlot.reset(options);
    this.syncControls();
    this.shell.show();
  }

  /**
   * Open prefilled from an existing statement (edit mode). The profile slot
   * starts on the statement's own profile, kept as written and reading as a
   * pick of the same sketch would ({@link setKeptProfileChip}); picking
   * another sketch re-sources it. `onWall`: the tab was drawn on a
   * wall, where the side is the wall's own and the row is not shown.
   */
  showEdit(state: TabOptionValues & { profileLabel: string | null; onWall: boolean }): void {
    this.armedSlot = 'profile';
    this.profileSlot.seedKeep(state.profileLabel);
    this.shell.setTitle('Edit tab');
    this.tabs.setOp(state.op);
    this.sideTabs.setValue(state.side);
    this.setSideHidden(state.onWall);
    this.thickness.clear();
    this.syncControls();
    this.shell.show();
  }

  /** What the dialog shows of the thickness: the rules' line, its own field, or that there are no rules. */
  setThickness(source: TabThicknessSource): void {
    this.thickness.show(source);
  }

  /** Refresh the offered sketches after a re-render, keeping the current choice when it is still offered. */
  setOptions(options: SketchProfileOption[]): void {
    this.profileSlot.setOptions(options);
    this.syncControls();
  }

  /** Edit mode: how the statement's own profile reads — as a pick of the same sketch would — or null to show it as written. */
  setKeptProfileChip(chip: PickSlotChip | null): void {
    this.profileSlot.setKeptChip(chip);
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
    const thickness = this.thickness.read();
    return 'error' in thickness ? thickness : { ...values, ...thickness };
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
