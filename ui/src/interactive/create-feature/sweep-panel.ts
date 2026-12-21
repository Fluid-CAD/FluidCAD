import { ExtendControl, ExtendValues, FeatureOp, OpTabs, ThinControl } from './panel-controls';
import { FeaturePanel } from './feature-panel';
import { PickChips } from './pick-chips';
import { SketchProfileOption } from './sketch-profiles';
import { pickSource, type CurvePick } from './operand-options';
import { SketchSlotControl } from './sketch-slot';
import { ScopeSlotControl } from './scope-slot';
import { PickSlot, PickSlotChip } from '../pick-slot';
import { RegionPickControl } from './region-pick-control';
import { ProfileKindControl } from './profile-kind';
import type { SurfaceProfileSlot } from './surface-profile-slot';
import { SweepOptionValues, ValueExpr } from '../../api';
import { collectNewVariables } from '../../ui/expression-field';
import { VariableInfo } from '../../ui/expression-core';
import { iconUrl } from '../../ui/icon-url';
import type { SourceLocation } from '../../types';
import type { SelectedEntity } from '../../viewer';

/** Validated form values, or the message to show when a field is invalid. */
export type SweepValues = SweepOptionValues | { error: string };

export type SweepPathSelection =
  | { kind: 'edges' }
  | { kind: 'sketch'; option: SketchProfileOption }
  /** One curve of a curve object that holds several (one loop of an intersection), its edges the path. */
  | { kind: 'curve'; pick: CurvePick }
  /** Edit mode only: the statement's own path expression stays. */
  | { kind: 'keep' };

export type SweepProfileSelection =
  | { kind: 'sketch'; option: SketchProfileOption }
  /** Edit mode only: the statement's own profile expression stays. */
  | { kind: 'keep' };

/** The path slot's internal state; `null` is the empty pick prompt. */
type PathState = SweepPathSelection | null;

/**
 * The sweep dialog: a Solid / Surface tab row (what the statement makes),
 * operation tabs, the profile pick slot (a single sketch
 * chip) and the path pick slot — a chip container holding either one path
 * wire source (a sketch or a curve object) or the picked path edges (edge picking
 * is live in the 3D view the
 * whole time the dialog is armed; picking an edge re-sources the path to
 * edges, picking a sketch re-sources it back) — then the Extend toggle
 * (lead-in / run-out amounts past the path's ends) and the Thin walls
 * toggle. Timeline/wire sketch picks land in whichever slot was clicked
 * last (`armedSlot`). Pure DOM + form state — the service owns scene data,
 * edge picks, previews, and the apply call.
 *
 * Surface (`.surface()`) carries the profile's curves along the path
 * without filling them and leaves a body of its own, so it shows only what
 * such a body has: the profile, as a curve slot that takes a sketch, a
 * curve or edges of a body ({@link SurfaceProfileSlot}), the path and the
 * extend rows. The operation row, the scope, thin walls and the regions
 * are a solid's: hidden, and out of the values, while Surface shows. What
 * they held stays parked and comes back with Solid — but for thin walls,
 * which a block unchecks. The path is the same for both kinds.
 */
export class SweepPanel extends FeaturePanel {
  /** The path slot switched between edge picking and a sketch. */
  onPathModeChange?: () => void;
  /** The edge chip at `index` asked to be removed (the service owns picks). */
  onRemovePathChip?: (index: number) => void;
  /** An edge chip is hovered (its index) or left (null) — viewport preview. */
  onPathChipHover?: (index: number | null) => void;
  /** The scope chip at `index` was removed — the service owns the choices. */
  onRemoveScope?: (index: number) => void;
  /** The armed slot changed — the service re-aims the viewer pick channels. */
  onArmedSlotChange?: () => void;

  /** The slot a timeline/wire sketch pick fills — the one last clicked. */
  armedSlot: 'profile' | 'path' | 'scope' = 'path';

  /** The Solid / Surface row, the surface's own profile slot, and — edit mode — what the statement's own profile is. */
  private kind: ProfileKindControl;
  private tabs: OpTabs;
  private extend: ExtendControl;
  private thin: ThinControl;
  private profileSlot: SketchSlotControl;
  private pathSlot: PickSlot;
  private scopeSlot: ScopeSlotControl;
  private options: SketchProfileOption[] = [];
  private allowEdgePicking = false;
  private pathState: PathState = null;
  /** The edge chips the service pushed while the path is picked edges. */
  private pathEdgeChips: PickSlotChip[] = [];
  /** Edit mode: both slots start on the statement's own profile and path. */
  private editMode = false;
  /** Edit mode: the statement's own path, as written. */
  private keepPathText = '';
  /** Edit mode: how the statement's own path reads, as a pick of the same thing would; null while the scene cannot name it. */
  private keptPathChip: PickSlotChip | null = null;

  constructor(container: HTMLElement) {
    super(container, {
      id: 'fluidcad-sweep-panel',
      title: 'Sweep',
      icon: iconUrl('sweep'),
      bodyHtml: `
        <div data-role="kind-tabs" class="join w-full"></div>
        <div data-role="tabs" class="join w-full"></div>
        <div data-role="profile-slot"></div>
        <div data-role="surface-profile-slot"></div>
        <div data-role="path-slot"></div>
        <div data-role="extend-host" class="contents"></div>
        <div data-role="thin-host" class="contents"></div>
        <div data-role="scope-slot"></div>
      `,
    });

    this.tabs = new OpTabs(this.role('tabs'), [
      { op: 'add', label: 'Add', title: 'Fuse the swept solid with the model — sweep()' },
      { op: 'remove', label: 'Remove', title: 'Cut the swept solid out of the model — sweep().remove()' },
      { op: 'new', label: 'New', title: 'Keep the swept solid as a separate body — sweep().new()' },
    ]);
    this.tabs.onChange = () => {
      this.syncControls();
      this.onChange?.();
    };
    this.extend = new ExtendControl(this.role('extend-host'));
    this.extend.onChange = () => this.onChange?.();
    this.extend.onSubmit = () => this.onApply?.();
    this.thin = new ThinControl(this.role('thin-host'));
    this.thin.onChange = () => this.onChange?.();
    this.thin.onSubmit = () => this.onApply?.();

    // Boxed like the path slot below so the two pickers stand equal height.
    this.profileSlot = new SketchSlotControl(this.role('profile-slot'), { boxed: true, regions: true });
    this.profileSlot.onArm = () => this.armSlot('profile');
    this.profileSlot.onChange = () => this.onChange?.();
    this.pathSlot = new PickSlot(this.role('path-slot'), { label: 'Path', multiple: true });
    this.pathSlot.onArm = () => this.armSlot('path');
    this.pathSlot.onRemove = (index) => {
      if (this.pathState?.kind === 'edges') {
        this.onRemovePathChip?.(index);
        return;
      }
      if (this.pathState?.kind === 'sketch' || this.pathState?.kind === 'curve') {
        this.pathState = this.editMode ? { kind: 'keep' } : null;
        this.renderPath();
        this.onPathModeChange?.();
        this.onChange?.();
      }
    };
    this.pathSlot.onChipHover = (index) => {
      if (this.pathState?.kind === 'edges') {
        this.onPathChipHover?.(index);
      }
    };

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
      openSelectionIsPath: true,
    });
    this.kind.onChange = () => {
      this.syncControls();
      this.onChange?.();
    };
    // The profile of a surface, shown in the sketch slot's place while Surface is.
    this.kind.slot.onChange = () => this.onChange?.();
    this.kind.slot.onArm = () => this.armSlot('profile');
  }

  /**
   * Open for a new statement over `preselection`, the selection made before
   * the tool was opened, sorted by whether it is open ({@link
   * ProfileKindControl.open}): what is closed — a closed curve, a loop of
   * edges of a body — opens the dialog on Surface with it in the Profile
   * row; what is open — a helix, an open curve, edges of a body in one open
   * chain — is the path, answered for the service to take as clicks in the
   * path slot would, the dialog staying on its usual kind when nothing
   * closed came with it. The slot the selection did not fill is armed: the
   * path, or — the path selected alone — the profile. When the selection
   * fills both, the path, the second of them, is. The surface's profile
   * slot must have the scene already.
   */
  show(
    options: SketchProfileOption[],
    allowEdgePicking: boolean,
    opts: { preselection?: readonly SelectedEntity[] } = {},
  ): SelectedEntity[] {
    // A fresh arming starts from defaults — the previous session's slot
    // choices would otherwise be revived by source-line matching. The
    // profile opens on the first offered sketch (the active one, in sketch
    // mode), or on the selection a surface opened on; the path on another
    // wire source when one exists, else on the pick prompt, until the
    // service puts a selected path in.
    this.pathState = null;
    this.pathEdgeChips = [];
    this.editMode = false;
    this.keptPathChip = null;
    this.shell.setTitle(null);
    this.tabs.reset();
    this.extend.reset();
    this.thin.reset();
    this.options = options;
    this.allowEdgePicking = allowEdgePicking;
    this.profileSlot.reset(profileOptions(options));
    const path = this.kind.open(opts.preselection);
    this.pathState = this.defaultPath();
    this.scopeSlot.setChips([]);
    this.syncControls();
    this.renderPath();
    // The profile pre-fills and the path is the explicit next step — unless
    // the path was selected alone, and the profile is. A selection that
    // filled the profile too (it opened on Surface) leaves the path armed,
    // the second slot of the dialog.
    const pathAlone = path.length > 0 && !this.kind.surface;
    this.armSlot(pathAlone ? 'profile' : 'path');
    this.shell.show();
    return path;
  }

  /**
   * Open prefilled from an existing statement (edit mode). Both slots start
   * on a kept chip that keeps the statement's own expression
   * verbatim; picking another sketch (or edges, for the path) re-sources
   * that slot, and its ✕ reverts to the kept expression. The op tabs, the
   * extend control and the thin control edit in place. A statement that
   * ends in `.surface()` opens on Surface, its profile on one keep chip per
   * argument in the surface's own slot.
   */
  showEdit(state: ExtendValues & {
    op: FeatureOp;
    thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
    surface?: boolean;
    pathLabel: string;
    profileLabel: string | null;
    /** The profile arguments one by one: several, of a surface, are a chip each in the surface's slot. */
    profileLabels?: readonly string[];
  }): void {
    this.options = [];
    this.allowEdgePicking = true;
    this.pathState = { kind: 'keep' };
    this.pathEdgeChips = [];
    this.editMode = true;
    this.keepPathText = state.pathLabel;
    this.keptPathChip = null;
    this.profileSlot.seedKeep(state.profileLabel);
    this.kind.openEdit({ surface: state.surface, op: state.op, profileText: state.profileLabel, profileTexts: state.profileLabels });
    this.shell.setTitle('Edit sweep');
    this.extend.setValues({ extendStart: state.extendStart, extendEnd: state.extendEnd });
    this.thin.setValues(state.thin);
    this.syncControls();
    this.renderPath();
    this.armSlot('path');
    this.shell.show();
  }

  /**
   * Refresh the offered sketches after a re-render, keeping current choices
   * when the same sketch is still offered (matched by kind + source
   * location). A choice that vanished falls back to the statement's own in
   * edit mode, or to the pick prompt.
   */
  setOptions(options: SketchProfileOption[], allowEdgePicking: boolean): void {
    this.options = options;
    this.allowEdgePicking = allowEdgePicking;
    this.profileSlot.setOptions(profileOptions(options));
    if (this.pathState?.kind === 'sketch') {
      const match = matchOption(options, this.pathState.option);
      this.pathState = match ? { kind: 'sketch', option: match }
        : this.editMode ? { kind: 'keep' } : null;
    } else if (this.pathState?.kind === 'curve' && !this.offers(this.pathState.pick.option)) {
      this.pathState = this.editMode ? { kind: 'keep' } : null;
    }
    this.renderPath();
  }

  selectedProfile(): SketchProfileOption | null {
    return this.profileSlot.selectedOption();
  }

  /** The region row under the profile slot — the service drives it. */
  get regionControl(): RegionPickControl {
    return this.profileSlot.regions!;
  }

  /** The profile slot's state, `keep` included (edit mode only). */
  profileSelection(): SweepProfileSelection | null {
    return this.profileSlot.selection();
  }

  pathSelection(): SweepPathSelection | null {
    return this.pathState;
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

  /** A pick landed in the profile slot of a surface (its timeline row): it takes the border. No change event fires. */
  armProfile(): void {
    this.armSlot('profile');
  }

  /**
   * The path names a statement the profile on show holds too — the
   * sketch of a solid, or a sketch, a curve or the sketch of an edge of a
   * surface's: one statement cannot be both.
   */
  pathIsProfile(): boolean {
    const path = this.pathState;
    const statement = path?.kind === 'sketch' ? path.option : path?.kind === 'curve' ? path.pick.option : null;
    return statement !== null && this.profileStatements().some(at => sameStatement(at, statement));
  }

  /**
   * A timeline/wire sketch pick for the armed slot. Returns false when the
   * sketch isn't among the offered options.
   */
  selectSketch(slot: 'profile' | 'path', filePath: string, line: number): boolean {
    if (slot === 'profile') {
      return this.profileSlot.selectByLocation(filePath, line);
    }
    const option = this.options.find(o => o.filePath === filePath && o.line === line);
    if (!option) {
      return false;
    }
    this.pathState = { kind: 'sketch', option };
    this.pathEdgeChips = [];
    this.renderPath();
    this.onPathModeChange?.();
    return true;
  }

  /**
   * One curve of a curve object as the path — a click on it, which the
   * service reads by the rule every curve row shares. Returns false, and
   * changes nothing, when the object isn't among the offered options.
   */
  selectCurve(pick: CurvePick): boolean {
    if (!this.offers(pick.option)) {
      return false;
    }
    this.pathState = { kind: 'curve', pick };
    this.pathEdgeChips = [];
    this.renderPath();
    this.onPathModeChange?.();
    return true;
  }

  /**
   * The path's curve as a new scene has it, which the service re-found —
   * or, gone (null), the statement's own path (edit) or the prompt. No
   * events fire.
   */
  holdPathCurve(pick: CurvePick | null): void {
    if (this.pathState?.kind === 'curve') {
      this.pathState = pick ? { kind: 'curve', pick } : this.editMode ? { kind: 'keep' } : null;
      this.renderPath();
    }
  }

  /**
   * The picked path edges as chips (the service owns the pick set). Any
   * chips re-source the path to edges; an empty set while the path is
   * already edges keeps the mode and prompts for picks.
   */
  setPathEdgeChips(chips: PickSlotChip[]): void {
    this.pathEdgeChips = chips;
    if (chips.length > 0) {
      this.pathState = { kind: 'edges' };
    }
    this.renderPath();
  }

  /**
   * Edit mode: how the statement's own profile and path read — each the
   * chip a pick of the same thing would wear, or null to show it as written.
   */
  setKeptChips(chips: { profile: PickSlotChip | null; path: PickSlotChip | null }): void {
    this.profileSlot.setKeptChip(chips.profile);
    this.keptPathChip = chips.path;
    this.renderPath();
  }

  /** Reset the path to the statement's own expression (edit) or the prompt. */
  setPathKeep(): void {
    this.pathState = this.editMode ? { kind: 'keep' } : null;
    this.pathEdgeChips = [];
    this.renderPath();
  }

  values(): SweepValues {
    const extend = this.extend.values();
    if ('error' in extend) {
      return extend;
    }
    const thin = this.thin.values();
    if ('error' in thin) {
      return thin;
    }
    return {
      op: this.op,
      thin: thin.thin,
      extendStart: extend.extendStart,
      extendEnd: extend.extendEnd,
      newVariables: collectNewVariables([extend, thin]),
      ...this.kind.flag(),
    };
  }

  /** The variables the extend and thin fields' dropdowns offer. */
  setScopeVariables(variables: VariableInfo[]): void {
    this.extend.setVariables(variables);
    this.thin.setVariables(variables);
  }

  /**
   * The boolean operation the statement is written with: the tab's, or New
   * for a surface, always a body of its own — gates the scope section (New
   * writes none).
   */
  get op(): FeatureOp {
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
   * scope slot hands the armed border back to the path slot.
   */
  private syncControls(): void {
    this.scopeSlot.setVisible(this.tabs.op !== 'new');
    this.kind.apply();
    if (!this.scopeSlot.visible && this.armedSlot === 'scope') {
      this.armSlot('path');
    }
  }

  private renderPath(): void {
    const state = this.pathState;
    if (state?.kind === 'keep') {
      this.pathSlot.setChips([PickChips.own(this.keepPathText, this.keptPathChip, { badge: '●', removable: false })]);
      this.pathSlot.setPrompt(null);
    } else if (state?.kind === 'sketch' || state?.kind === 'curve') {
      this.pathSlot.setChips([PickChips.statement(state.kind === 'curve' ? pickSource(state.pick) : state.option, { badge: '●', removable: true })]);
      this.pathSlot.setPrompt(null);
    } else if (state?.kind === 'edges') {
      this.pathSlot.setChips(this.pathEdgeChips);
      this.pathSlot.setPrompt(this.pathEdgeChips.length > 0 ? null : 'Pick edges');
    } else {
      this.pathSlot.setChips([]);
      this.pathSlot.setPrompt(this.allowEdgePicking
        ? 'Pick edges or a sketch'
        : 'Pick a sketch');
    }
  }

  private defaultPath(): PathState {
    // Prefer a concrete wire source (a spine sketch or a curve object) that
    // the profile does not hold; otherwise the prompt invites edge picks.
    const taken = this.profileStatements();
    const other = this.options.find(o => !taken.some(at => sameStatement(at, o)));
    return other ? { kind: 'sketch', option: other } : null;
  }

  /** Whether the statement at `loc` is among the offered options. */
  private offers(loc: { filePath: string; line: number }): boolean {
    return this.options.some(option => sameStatement(option, loc));
  }

  /** The statements the profile on show holds: the sketch slot's choice, or what the surface's slot holds. */
  private profileStatements(): SourceLocation[] {
    if (this.kind.surface) {
      return this.kind.slot.statements();
    }
    const profile = this.selectedProfile();
    return profile ? [profile] : [];
  }

  private armSlot(slot: 'profile' | 'path' | 'scope'): void {
    const changed = this.armedSlot !== slot;
    this.armedSlot = slot;
    this.profileSlot.setArmed(slot === 'profile');
    this.kind.slot.setArmed(slot === 'profile');
    this.pathSlot.setArmed(slot === 'path');
    this.scopeSlot.setArmed(slot === 'scope');
    if (changed) {
      this.onArmedSlotChange?.();
    }
  }
}

function sameStatement(a: { filePath: string; line: number }, b: { filePath: string; line: number }): boolean {
  return a.filePath === b.filePath && a.line === b.line;
}

/** The offered option matching `previous` by kind + source location. */
function matchOption(
  options: SketchProfileOption[],
  previous: SketchProfileOption,
): SketchProfileOption | undefined {
  return options.find(o => o.kind === previous.kind
    && (o.kind === 'active' || (o.filePath === previous.filePath && o.line === previous.line)));
}

/**
 * The options the profile slot may hold: sketches only. A curve object is a
 * bare wire — it can be the path, never the planar profile the sweep extrudes.
 */
function profileOptions(options: SketchProfileOption[]): SketchProfileOption[] {
  return options.filter(o => o.feature === 'sketch');
}
