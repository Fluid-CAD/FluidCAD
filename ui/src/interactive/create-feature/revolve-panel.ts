import { OpTabs, ThinControl } from './panel-controls';
import { FeaturePanel } from './feature-panel';
import { SketchProfileOption } from './sketch-profiles';
import { AxisOption } from './axis-options';
import { AxisSelection, AxisSlotControl } from './axis-slot';
import { ConnectorOption } from './connector-options';
import { SketchSlotControl, SketchSlotSelection } from './sketch-slot';
import { ScopeSlotControl } from './scope-slot';
import { RevolveOptionValues, ValueExpr } from '../../api';
import { ExpressionField, collectNewVariables } from '../../ui/expression-field';
import { VariableInfo } from '../../ui/expression-core';
import { PickSlotChip } from '../pick-slot';
import { RegionPickControl } from './region-pick-control';
import { ProfileKindControl } from './profile-kind';
import type { KeptProfileKind } from './surface-profile-picker';
import type { SurfaceProfileSlot } from './surface-profile-slot';
import { iconUrl } from '../../ui/icon-url';
import type { SelectedEntity } from '../../viewer';

/** Validated form values, or the message to show when a field is invalid. */
export type RevolveValues = RevolveOptionValues | { error: string };

/** The axis slot's state — the shared axis-picker state machine. */
export type RevolveAxisSelection = AxisSelection;

/**
 * The revolve dialog: a Solid / Surface tab row (what the statement makes),
 * an Add / Remove / New tab row (the boolean operation),
 * the profile pick slot (a single chip — filled by clicking a sketch in the
 * timeline or its wires in 3D), the axis pick slot (a single chip — a world
 * axis, an axis statement or an edge picked in 3D), the sweep angle in
 * degrees, and a thin() toggle with its thickness. Exactly
 * one slot is ARMED at a time — clicked to activate, marked by the primary
 * border — and 3D picks land only there (the sweep/loft idiom); timeline
 * rows are typed and always route, re-arming their slot. Pure DOM + form
 * state — the service owns scene data, the picked edge entity, previews,
 * and the apply call.
 *
 * Surface (`.surface()`) turns the profile's curves without filling them
 * and leaves a body of its own, so it shows only what such a body has: the
 * profile, as a curve slot that takes a sketch, a curve or edges of a body
 * ({@link SurfaceProfileSlot}), the axis, the angle and symmetric. The
 * operation row, the scope, thin walls and the regions are a solid's:
 * hidden, and out of the values, while Surface shows. What they held stays
 * parked and comes back with Solid — but for thin walls, which a block
 * unchecks. The axis is the same for both kinds.
 */
export class RevolvePanel extends FeaturePanel {
  /** The axis slot left edge mode (✕, a standard/axis pick) — drop the entity. */
  onAxisModeChange?: () => void;
  /** The armed slot changed — the service re-aims the viewer pick channels. */
  onArmedSlotChange?: () => void;
  /** The scope chip at `index` was removed — the service owns the choices. */
  onRemoveScope?: (index: number) => void;

  /** The slot 3D picks land in — the one last clicked. */
  armedSlot: 'profile' | 'axis' | 'scope' = 'axis';

  /** The Solid / Surface row, the surface's own profile slot, and — edit mode — what the statement's own profile is. */
  private kind: ProfileKindControl;
  private tabs: OpTabs;
  private thin: ThinControl;
  private profileSlot: SketchSlotControl;
  private axisSlot: AxisSlotControl;
  private scopeSlot: ScopeSlotControl;
  private angleField: ExpressionField;
  private symmetricCheckbox: HTMLInputElement;

  constructor(container: HTMLElement) {
    super(container, {
      id: 'fluidcad-revolve-panel',
      title: 'Revolve',
      icon: iconUrl('revolve'),
      bodyHtml: `
        <div data-role="kind-tabs" class="join w-full"></div>
        <div data-role="tabs" class="join w-full"></div>
        <div data-role="profile-slot"></div>
        <div data-role="surface-profile-slot"></div>
        <div data-role="axis-slot"></div>
        <label class="flex flex-col gap-1.5" title="Sweep angle in degrees — 360 is a full revolution">
          <span class="text-base-content/70">Angle (°)</span>
          <input data-role="angle" type="number" step="5" value="360"
            class="input input-sm input-bordered w-full text-xs" />
        </label>
        <label class="flex items-center justify-between cursor-pointer"
          title="Split the sweep angle equally across both sides of the sketch plane — revolve().symmetric()">
          <span class="text-base-content/70">Symmetric</span>
          <input data-role="symmetric" type="checkbox" class="toggle toggle-sm toggle-primary" />
        </label>
        <div data-role="thin-host" class="contents"></div>
        <div data-role="scope-slot"></div>
      `,
    });

    this.tabs = new OpTabs(this.role('tabs'), [
      { op: 'add', label: 'Add', title: 'Fuse the revolved solid with the model — revolve()' },
      { op: 'remove', label: 'Remove', title: 'Cut the revolved solid out of the model — revolve().remove()' },
      { op: 'new', label: 'New', title: 'Keep the revolved solid as a separate body — revolve().new()' },
    ]);
    this.tabs.onChange = () => {
      this.syncControls();
      this.onChange?.();
    };
    this.thin = new ThinControl(this.role('thin-host'));
    this.thin.onChange = () => this.onChange?.();
    this.thin.onSubmit = () => this.onApply?.();

    this.profileSlot = new SketchSlotControl(this.role('profile-slot'), { regions: true });
    this.profileSlot.onArm = () => this.armSlot('profile');
    this.profileSlot.onChange = () => this.onChange?.();

    this.axisSlot = new AxisSlotControl(this.role('axis-slot'));
    this.axisSlot.onArm = () => this.armSlot('axis');
    this.axisSlot.onChange = () => this.onChange?.();
    this.axisSlot.onModeChange = () => this.onAxisModeChange?.();

    this.scopeSlot = new ScopeSlotControl(this.role('scope-slot'));
    this.scopeSlot.onRemove = (index) => this.onRemoveScope?.(index);
    this.scopeSlot.onArm = () => this.armSlot('scope');

    this.kind = new ProfileKindControl({
      tabsHost: this.role('kind-tabs'),
      slotHost: this.role('surface-profile-slot'),
      sketches: this.profileSlot,
      opTabs: this.tabs,
      opTabsHost: this.role('tabs'),
      thin: this.thin,
      scope: this.scopeSlot,
      // One edge selected alone may be meant as the axis.
      loneEdgeIsProfile: false,
    });
    this.kind.onChange = () => {
      this.syncControls();
      this.onChange?.();
    };
    // The profile of a surface, shown in the sketch slot's place while Surface is.
    this.kind.slot.onChange = () => this.onChange?.();
    this.kind.slot.onArm = () => this.armSlot('profile');

    this.angleField = this.enhance('angle');
    this.symmetricCheckbox = this.role('symmetric');
    this.symmetricCheckbox.addEventListener('change', () => this.onChange?.());
  }

  /** The variables the fields' dropdowns offer (thin thickness included). */
  setScopeVariables(variables: VariableInfo[]): void {
    this.angleField.setVariables(variables);
    this.thin.setVariables(variables);
  }

  /**
   * Open for a new statement, on Solid — or on Surface with `preselection`,
   * the selection made before the tool was opened, in its Profile row when
   * that selection is the profile of a surface (a curve, edges of a body —
   * but one edge alone, which may be meant as the axis; see {@link
   * ProfileKindControl.open}). The surface's profile slot must have the
   * scene already.
   */
  show(profiles: SketchProfileOption[], axes: AxisOption[], opts: { preselection?: readonly SelectedEntity[] } = {}): void {
    // A fresh arming starts from defaults — the previous session's choices
    // would otherwise be revived by source-line matching. The profile opens
    // on the first offered sketch (the active one, in sketch mode); the axis
    // on the world Z default, a pick replacing it.
    this.shell.setTitle(null);
    this.tabs.reset();
    this.angleField.setValue(360);
    this.symmetricCheckbox.checked = false;
    this.thin.reset();
    this.profileSlot.reset(profiles);
    this.kind.open(opts.preselection);
    this.axisSlot.reset();
    this.axisSlot.setOptions(axes);
    this.axisSlot.selectStandard('z');
    this.scopeSlot.setChips([]);
    this.syncControls();
    // The profile pre-fills — the first sketch, or the selection a surface
    // opened on — and the axis is the explicit next step.
    this.armSlot('axis');
    this.shell.show();
  }

  /**
   * Open prefilled from an existing statement (edit mode). Both slots start
   * on a kept chip that keeps the statement's own expression
   * verbatim; picking another sketch (or a world axis/axis/edge) re-sources
   * that slot, and its ✕ reverts to the kept expression. The op tabs, angle
   * and thin controls edit in place. A statement that ends in `.surface()`
   * opens on Surface, its profile on the same kind of keep chip in the
   * surface's own slot.
   */
  showEdit(state: RevolveOptionValues & {
    thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
    axisLabel: string;
    profileLabel: string | null;
    /** The profile arguments one by one: several, of a surface, are a chip each in the surface's slot. */
    profileLabels?: readonly string[];
  }): void {
    this.shell.setTitle('Edit revolve');
    this.angleField.setValue(state.angle);
    this.symmetricCheckbox.checked = state.symmetric;
    this.thin.setValues(state.thin);
    this.profileSlot.seedKeep(state.profileLabel);
    this.kind.openEdit({ surface: state.surface, op: state.op, profileText: state.profileLabel, profileTexts: state.profileLabels });
    this.axisSlot.seedKeep(state.axisLabel);
    this.syncControls();
    this.armSlot('axis');
    this.shell.show();
  }

  /**
   * Refresh the offered sketches/axes after a re-render, keeping current
   * choices when the same statement is still offered. A choice that
   * vanished falls back to the kept chip in edit mode, or to the
   * pick prompt. Standard-axis and picked-edge states are scene-independent
   * and survive as they are (the service re-validates edge picks itself).
   */
  setOptions(profiles: SketchProfileOption[], axes: AxisOption[]): void {
    this.profileSlot.setOptions(profiles);
    this.axisSlot.setOptions(axes);
  }

  selectedProfile(): SketchProfileOption | null {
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

  /** The Surface tab is on show: the statement ends in `.surface()`. */
  get surface(): boolean {
    return this.kind.surface;
  }

  /** The profile slot of a surface — the service routes the picks in and reads it back. */
  get surfaceProfile(): SurfaceProfileSlot {
    return this.kind.slot;
  }

  /** The result kind whole, the surface's profile slot and the kept profile among it. */
  get profileKind(): ProfileKindControl {
    return this.kind;
  }

  /** Edit mode: what the statement's own profile turned out to be (the sources query resolved it). */
  setKeptProfile(kind: KeptProfileKind): void {
    this.kind.setKept(kind);
  }

  /** A pick landed in the profile slot of a surface (its timeline row): it takes the border. No change event fires. */
  armProfile(): void {
    this.armSlot('profile');
  }

  axisSelection(): RevolveAxisSelection | null {
    return this.axisSlot.selection;
  }

  /**
   * Programmatic profile choice (a timeline pick); arms the profile slot so
   * the border tracks where the pick landed. No change event fires.
   */
  selectProfile(index: number): void {
    if (this.profileSlot.selectIndex(index)) {
      this.armSlot('profile');
    }
  }

  /**
   * An axis picked in 3D or the timeline; arms the axis slot so the border
   * tracks where the pick landed. No change event fires.
   */
  selectAxis(option: AxisOption): void {
    this.axisSlot.selectOption(option);
    this.armSlot('axis');
  }

  /** A world axis clicked in the viewport; arms the axis slot. No change event fires. */
  selectStandardAxis(axis: 'x' | 'y' | 'z'): void {
    this.axisSlot.selectStandard(axis);
    this.armSlot('axis');
  }

  /**
   * A connector picked as the axis (a gizmo or a connector row) — its Z
   * axis through its origin; arms the axis slot. No change event fires.
   */
  selectConnectorAxis(option: ConnectorOption): void {
    this.axisSlot.selectConnector(option);
    this.armSlot('axis');
  }

  /**
   * Re-find a connector axis after a re-render, by its site — the
   * connector sibling of {@link setOptions}.
   */
  setConnectorOptions(connectors: readonly ConnectorOption[]): void {
    this.axisSlot.setConnectorOptions(connectors);
  }

  /**
   * Edit mode: what the statement's own axis is, as its sources said — a
   * connector (its chip shows it, and its gizmo is drawn enlarged), or what
   * else the scene names, reading as a pick of it would (`chip`); neither
   * shows it as written.
   */
  setKeptAxis(connector: ConnectorOption | null, chip: PickSlotChip | null): void {
    this.axisSlot.setKeptConnector(connector);
    this.axisSlot.setKeptChip(chip);
  }

  /** Edit mode: how the statement's own profile reads — as a pick of the same sketch would — or null to show it as written. */
  setKeptProfileChip(chip: PickSlotChip | null): void {
    this.profileSlot.setKeptChip(chip);
  }

  /** The connector the axis slot holds — picked, or the statement's own — whose gizmo the viewport enlarges. */
  axisConnector(): ConnectorOption | null {
    return this.axisSlot.connector;
  }

  /**
   * The axis slot's picked-edge chip (the service owns the entity, and says
   * how it reads); null clears it — back to the statement's own axis (edit
   * mode), else the prompt.
   */
  setAxisEdgeChip(chip: PickSlotChip | null): void {
    this.axisSlot.setEdgeChip(chip);
  }

  values(): RevolveValues {
    const angleRead = this.angleField.read();
    if ('error' in angleRead || (typeof angleRead.value === 'number' && angleRead.value === 0)) {
      const detail = 'error' in angleRead && angleRead.error !== 'empty' ? ` ${angleRead.error}.` : '';
      return { error: `Enter a nonzero sweep angle in degrees.${detail}` };
    }
    const thin = this.thin.values();
    if ('error' in thin) {
      return thin;
    }
    return {
      op: this.op,
      angle: angleRead.value,
      symmetric: this.symmetricCheckbox.checked,
      thin: thin.thin,
      newVariables: collectNewVariables([angleRead, thin]),
      ...this.kind.flag(),
    };
  }

  /**
   * The boolean operation the statement is written with: the tab's, or New
   * for a surface, always a body of its own — gates the scope section (New
   * writes none).
   */
  get op(): 'add' | 'remove' | 'new' {
    return this.kind.op();
  }

  /** The scope chips (the service owns the choices). */
  setScopeChips(chips: PickSlotChip[]): void {
    this.scopeSlot.setChips(chips);
  }

  /**
   * A separate body has no boolean to scope — the section hides on the New
   * tab — and a surface has none of the operation, the scope or thin walls,
   * and shows its own profile slot in the sketch slot's place. A hidden
   * scope slot hands the armed border back to the axis slot.
   */
  private syncControls(): void {
    this.scopeSlot.setVisible(this.tabs.op !== 'new');
    this.kind.apply();
    if (!this.scopeSlot.visible && this.armedSlot === 'scope') {
      this.armSlot('axis');
    }
  }

  /**
   * Arm one slot: it takes the 3D picks and wears the primary border; the
   * others go quiet. The service re-aims the viewer pick channels on every
   * actual change.
   */
  private armSlot(slot: 'profile' | 'axis' | 'scope'): void {
    const changed = this.armedSlot !== slot;
    this.armedSlot = slot;
    this.profileSlot.setArmed(slot === 'profile');
    this.kind.slot.setArmed(slot === 'profile');
    this.axisSlot.setArmed(slot === 'axis');
    this.scopeSlot.setArmed(slot === 'scope');
    if (changed) {
      this.onArmedSlotChange?.();
    }
  }
}
