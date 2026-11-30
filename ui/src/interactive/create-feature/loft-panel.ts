import { LoftConditionRef, NewVariable, ValueExpr } from '../../api';
import { FeatureOp, OpTabs, ResultKindControl, ThinControl } from './panel-controls';
import { choiceSeed, SelectControl } from './expression-rows';
import { FeaturePanel } from './feature-panel';
import { ScopeSlotControl } from './scope-slot';
import { SketchEdgesLink } from './sketch-edges-link';
import { PickSlot, PickSlotChip } from '../pick-slot';
import { ExpressionField, collectNewVariables } from '../../ui/expression-field';
import { VariableInfo } from '../../ui/expression-core';
import { iconUrl } from '../../ui/icon-url';

/** Validated form values, or the message to show when a field is invalid. */
export type LoftValues =
  | {
      op: FeatureOp;
      /** The statement ends in `.surface()`; absent for a solid. */
      surface?: true;
      thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
      startCondition: LoftConditionRef | null;
      endCondition: LoftConditionRef | null;
      newVariables?: NewVariable[];
    }
  | { error: string };

/** The dialog's sections a timeline or viewport pick can land in. */
type LoftSection = 'profiles' | 'guides' | 'connections' | 'scope';

/** What a condition row's type select offers: the kernel's two takeoffs, or none. */
type ConditionChoice = 'none' | 'normal' | 'tangent';

/**
 * One takeoff-condition row (start or end): the type select plus a magnitude
 * field shown only while a condition is set. 'none' means "write no chain" —
 * it never reaches the statement as a literal. The select takes an
 * expression under its ƒ (`.startCondition(smooth ? 'tangent' : 'normal',
 * 1)`), named `start-type`/`end-type`; one that comes to `'none'` previews
 * as no condition, and the magnitude stays in reach while the mode is on.
 */
class ConditionRow {
  onChange?: () => void;
  onSubmit?: () => void;

  private type: SelectControl<ConditionChoice>;
  private select: HTMLSelectElement;
  private magnitude: HTMLInputElement;
  private field: ExpressionField;

  constructor(host: HTMLElement, label: string, title: string, private which: string) {
    host.className = 'flex flex-col gap-1.5';
    host.innerHTML = `
      <span data-role="label" class="text-base-content/70">${label}</span>
      <div class="flex items-center gap-1.5">
        <select data-role="type" class="select select-sm select-bordered flex-1 text-xs" title="${title}">
          <option value="none">None</option>
          <option value="normal">Normal</option>
          <option value="tangent">Tangent</option>
        </select>
        <input data-role="magnitude" data-unit="length" type="number" step="0.5" value="1"
          title="Takeoff strength (default 1)"
          class="input input-sm input-bordered w-16 text-xs hidden" />
      </div>
    `;
    this.select = host.querySelector('[data-role="type"]')!;
    this.type = new SelectControl(
      this.select,
      host.querySelector('[data-role="label"]')!,
      { name: `${which}-type`, label },
    );
    this.magnitude = host.querySelector('[data-role="magnitude"]')!;
    this.type.onChange = () => {
      this.sync();
      this.onChange?.();
    };
    this.type.onSubmit = () => this.onSubmit?.();
    // The field owns the magnitude input's keyboard handling (variable
    // dropdown, Enter-to-apply) and flips it to type="text" for identifiers.
    this.field = new ExpressionField(this.magnitude);
    this.field.onSubmit = () => this.onSubmit?.();
    this.magnitude.addEventListener('input', () => this.onChange?.());
  }

  /** The variables the magnitude field's dropdown offers, and the type's expression resolves over. */
  setVariables(variables: VariableInfo[]): void {
    this.field.setVariables(variables);
    this.type.setVariables(variables);
  }

  reset(): void {
    this.type.setValue('none');
    this.field.setValue(1);
    this.sync();
  }

  /** Programmatic condition (edit-mode prefill); no change event fires. A type held as a reference or an expression opens the select in expression mode. */
  set(condition: LoftConditionRef | null): void {
    this.type.setValue(condition ? choiceSeed(condition.type) : 'none');
    this.field.setValue(condition ? condition.magnitude : 1);
    this.sync();
  }

  /** The condition to write, null for none, or the blocking message. */
  values(): { condition: LoftConditionRef | null; newVariable?: NewVariable } | { error: string } {
    const type = this.type.read();
    if ('error' in type) {
      return type;
    }
    if (type.value === 'none') {
      return { condition: null };
    }
    const read = this.field.read();
    if ('error' in read || (typeof read.value === 'number' && read.value === 0)) {
      return { error: `Enter a nonzero magnitude for the ${this.which} condition.` };
    }
    return { condition: { type: type.value, magnitude: read.value }, newVariable: read.newVariable };
  }

  /**
   * Block the Tangent takeoff while the profiles exclude it (an open one has
   * no outward side to leave by), with `reason` as its tooltip; null lifts
   * the block. Blocking a row on Tangent sets it to None, as a blocked
   * thin-wall toggle unchecks: a choice shown but not written would lie. No
   * change event fires. An expression is left to the engine.
   */
  setTangentBlocked(reason: string | null): void {
    const tangent = this.select.querySelector<HTMLOptionElement>('option[value="tangent"]')!;
    tangent.disabled = reason !== null;
    tangent.title = reason ?? '';
    if (reason !== null && !this.type.on && this.type.value === 'tangent') {
      this.type.setValue('none');
      this.sync();
    }
  }

  /** The magnitude shows while a condition is chosen — and while an expression stands in for the choice, whatever it comes to. */
  private sync(): void {
    this.magnitude.classList.toggle('hidden', !this.type.on && this.type.value === 'none');
  }
}

/** What the profile list is called and asks for, by the result kind on show. */
const PROFILES_LABEL = { solid: 'Sketches — in loft order', surface: 'Profiles — in loft order' } as const;

/**
 * The loft dialog: a Solid / Surface tab row (what the statement makes),
 * operation tabs, the ordered profile slot (numbered, removable chips in a
 * container — chip order is argument order, rows drag-reorder by their
 * grip), the optional guide slot (up to two guide sketches or curves), the
 * connections, the start/end takeoff conditions, and the thin toggle
 * (blocked while guides exist — the kernel forbids the combination).
 * Faces are added by picking in the 3D view while the dialog is armed;
 * sketches by timeline or wire clicks, landing in whichever slot was
 * clicked last (`armedSection`). Pure DOM + form state — the service owns
 * the profile/guide lists, picks, previews, and the apply call.
 *
 * Surface (`.surface()`) skins through the profiles' curves without
 * filling them and leaves a body of its own: the operation row, the scope
 * and thin walls are a solid's, hidden or blocked while Surface shows, and
 * the profile slot takes curves — with the **Pick sketch edges** link under
 * it for single edges of a sketch. While a profile is open, the guides,
 * the connections and the tangent takeoff are blocked with the reason
 * ({@link setOpenProfile}): open profiles take none of them yet.
 */
export class LoftPanel extends FeaturePanel {
  /** The chip at `index` (argument order) was removed. */
  onRemoveProfile?: (index: number) => void;
  /** The chip at `from` was dragged to position `to` (argument order). */
  onReorderProfile?: (from: number, to: number) => void;
  /** The guide chip at `index` was removed. */
  onRemoveGuide?: (index: number) => void;
  onRemoveConnection?: (index: number) => void;
  /** The scope chip at `index` was removed — the service owns the choices. */
  onRemoveScope?: (index: number) => void;
  /** The armed section changed — the service re-aims the pick channels. */
  onArmedSectionChange?: () => void;
  /** The Pick sketch edges link was clicked: the service flips what a click on a sketch's wire takes. */
  onToggleSketchEdges?: () => void;

  /** The slot a timeline/viewport sketch pick fills — last clicked. */
  armedSection: LoftSection = 'profiles';

  private kind: ResultKindControl;
  private tabs: OpTabs;
  private thin: ThinControl;
  private startCondition: ConditionRow;
  private endCondition: ConditionRow;
  private profilesSlot: PickSlot;
  private sketchEdges: SketchEdgesLink;
  private guidesSlot: PickSlot;
  private connectionsSlot: PickSlot;
  private scopeSlot: ScopeSlotControl;

  constructor(container: HTMLElement) {
    super(container, {
      id: 'fluidcad-loft-panel',
      title: 'Loft',
      icon: iconUrl('loft'),
      bodyHtml: `
        <div data-role="kind-tabs" class="join w-full"></div>
        <div data-role="tabs" class="join w-full"></div>
        <div data-role="profiles-slot"></div>
        <div data-role="guides-slot"></div>
        <div data-role="connections-slot"></div>
        <div data-role="start-condition"></div>
        <div data-role="end-condition"></div>
        <div data-role="thin-host" class="contents"></div>
        <div data-role="scope-slot"></div>
      `,
    });

    this.tabs = new OpTabs(this.role('tabs'), [
      { op: 'add', label: 'Add', title: 'Fuse the lofted solid with the model — loft()' },
      { op: 'remove', label: 'Remove', title: 'Cut the lofted solid out of the model — loft().remove()' },
      { op: 'new', label: 'New', title: 'Keep the lofted solid as a separate body — loft().new()' },
    ]);
    this.tabs.onChange = () => {
      this.syncControls();
      this.onChange?.();
    };
    this.thin = new ThinControl(this.role('thin-host'));
    this.thin.onChange = () => this.onChange?.();
    this.thin.onSubmit = () => this.onApply?.();
    this.startCondition = new ConditionRow(
      this.role('start-condition'),
      'Start condition', 'How the surface takes off from the first profile', 'start',
    );
    this.endCondition = new ConditionRow(
      this.role('end-condition'),
      'End condition', 'How the surface arrives at the last profile', 'end',
    );
    for (const row of [this.startCondition, this.endCondition]) {
      row.onChange = () => this.onChange?.();
      row.onSubmit = () => this.onApply?.();
    }

    this.profilesSlot = new PickSlot(
      this.role('profiles-slot'),
      { label: PROFILES_LABEL.solid, multiple: true, reorderable: true },
    );
    // Under the chips; a click on it arms the profile slot it is drawn in.
    this.sketchEdges = new SketchEdgesLink(this.role('profiles-slot'));
    this.sketchEdges.onToggle = () => this.onToggleSketchEdges?.();
    this.guidesSlot = new PickSlot(
      this.role('guides-slot'),
      { label: 'Guides — optional, up to 2', multiple: true },
    );
    this.profilesSlot.onArm = () => this.setArmedSection('profiles');
    this.guidesSlot.onArm = () => this.setArmedSection('guides');
    this.profilesSlot.onRemove = (index) => this.onRemoveProfile?.(index);
    this.profilesSlot.onReorder = (from, to) => this.onReorderProfile?.(from, to);
    this.guidesSlot.onRemove = (index) => this.onRemoveGuide?.(index);
    this.connectionsSlot = new PickSlot(this.role('connections-slot'), { label: 'Connections', multiple: true });
    this.connectionsSlot.onArm = () => this.setArmedSection('connections');
    this.connectionsSlot.onRemove = index => this.onRemoveConnection?.(index);

    this.scopeSlot = new ScopeSlotControl(this.role('scope-slot'));
    this.scopeSlot.onRemove = (index) => this.onRemoveScope?.(index);
    this.scopeSlot.onArm = () => this.setArmedSection('scope');

    this.kind = new ResultKindControl(this.role('kind-tabs'), {
      opTabsHost: this.role('tabs'),
      thin: this.thin,
      scope: this.scopeSlot,
    });
    this.kind.onChange = () => {
      this.syncControls();
      this.onChange?.();
    };
  }

  /**
   * A fresh arming starts from empty profile/guide/scope lists,
   * unconditioned takeoffs and default form values — on Surface when the
   * selection made before the tool was opened is the profiles of a surface.
   */
  show(opts: { surface?: boolean } = {}): void {
    this.shell.setTitle(null);
    this.kind.reset(opts.surface === true);
    this.tabs.reset();
    this.setProfiles([]);
    this.setGuides([]);
    this.setScopeChips([]);
    this.startCondition.reset();
    this.endCondition.reset();
    this.thin.reset();
    this.setThinBlocked(false);
    this.setOpenProfile(null);
    this.syncControls();
    this.setArmedSection('profiles');
    this.shell.show();
  }

  /**
   * Open prefilled from an existing statement (edit mode). The profile and
   * guide chips are the LIVE lists — the service seeds them from the
   * statement's own arguments and every gesture (remove, drag-reorder, face
   * picks, sketch adds) works exactly like create mode; the kind, the op
   * tabs, conditions and thin control edit in place. A surface's statement
   * names no operation, so its row, parked, is on the default a new dialog
   * has — which is what Solid shows if it is chosen.
   */
  showEdit(state: {
    op: FeatureOp;
    surface?: boolean;
    thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
    startCondition: LoftConditionRef | null;
    endCondition: LoftConditionRef | null;
  }): void {
    this.shell.setTitle('Edit loft');
    this.setProfiles([]);
    this.setGuides([]);
    this.kind.set(state.surface === true);
    if (state.surface === true) {
      this.tabs.reset();
    } else {
      this.tabs.setOp(state.op);
    }
    this.thin.setValues(state.thin);
    this.startCondition.set(state.startCondition);
    this.endCondition.set(state.endCondition);
    this.setOpenProfile(null);
    this.syncControls();
    this.setArmedSection('profiles');
    this.shell.show();
  }

  /** The Surface tab is on show: the statement ends in `.surface()`. */
  get surface(): boolean {
    return this.kind.surface;
  }

  /**
   * Render the ordered profile chips; chip N is the loft's argument N.
   * Rows reorder by dragging their grip handle.
   */
  setProfiles(chips: PickSlotChip[]): void {
    this.profilesSlot.setChips(chips.map((chip, index) => ({
      ...chip,
      badge: String(index + 1),
      removable: true,
    })));
  }

  /** Render the guide chips — plain removable rows, no ordering. */
  setGuides(chips: PickSlotChip[]): void {
    this.guidesSlot.setChips(chips.map(chip => ({
      ...chip,
      badge: 'G',
      badgeMuted: true,
      removable: true,
    })));
    this.guidesSlot.setPrompt(chips.length === 0 ? 'Pick guide sketches or curves' : null);
  }

  /** Guides exclude thin mode — block the toggle while any guide is set. */
  setThinBlocked(blocked: boolean): void {
    this.thin.setBlocked(blocked, 'Guides cannot be combined with thin walls — remove the guides first.');
  }

  /**
   * The first open profile (from 0), or null while every profile is closed
   * or the dialog makes a solid: open profiles take no guide, no connection
   * and no tangent takeoff yet, so the guides and the connections are
   * blocked — what they hold parked, not written — and the Tangent option
   * with them, each saying why. An armed slot that is blocked hands the
   * border back to the profiles.
   */
  setOpenProfile(index: number | null): void {
    const open = index === null ? null : `profile ${index + 1} is open`;
    this.guidesSlot.setBlocked(open && `Guides need closed profiles: ${open}.`);
    this.connectionsSlot.setBlocked(open && `Connections need closed profiles: ${open}.`);
    const tangent = open && `A tangent takeoff needs closed profiles: ${open}.`;
    this.startCondition.setTangentBlocked(tangent);
    this.endCondition.setTangentBlocked(tangent);
    if (open && (this.armedSection === 'guides' || this.armedSection === 'connections')) {
      this.setArmedSection('profiles');
    }
  }

  /** Whether the guides and the connections are blocked by an open profile: what they hold is not written. */
  get closedOnlyBlocked(): boolean {
    return this.guidesSlot.isBlocked;
  }

  /** The Pick sketch edges link: on show under Surface while a sketch has edges to pick, or while picking is on. */
  setSketchEdges(state: { picking: boolean; offered: boolean }): void {
    const surface = this.kind.surface;
    this.sketchEdges.paint({ picking: surface && state.picking, offered: surface && state.offered });
  }

  values(): LoftValues {
    const thin = this.thin.values();
    if ('error' in thin) {
      return thin;
    }
    const start = this.startCondition.values();
    if ('error' in start) {
      return start;
    }
    const end = this.endCondition.values();
    if ('error' in end) {
      return end;
    }
    return {
      op: this.op,
      thin: thin.thin,
      startCondition: start.condition,
      endCondition: end.condition,
      newVariables: collectNewVariables([thin, start, end]),
      ...this.kind.flag(),
    };
  }

  /** The variables the fields' dropdowns offer (thin + conditions). */
  setScopeVariables(variables: VariableInfo[]): void {
    this.thin.setVariables(variables);
    this.startCondition.setVariables(variables);
    this.endCondition.setVariables(variables);
  }

  /**
   * The boolean operation the statement is written with: the tab's, or New
   * for a surface, always a body of its own — gates the scope section (New
   * writes none).
   */
  get op(): FeatureOp {
    return this.kind.op(this.tabs.op);
  }

  /** The scope chips (the service owns the choices). */
  setScopeChips(chips: PickSlotChip[]): void {
    this.scopeSlot.setChips(chips);
  }

  /**
   * A separate body has no boolean to scope — the section hides on the New
   * tab — and a surface has none of the operation, the scope or thin walls;
   * its profile slot is named for what it takes. A hidden scope section
   * hands the armed border back to the profiles slot.
   */
  private syncControls(): void {
    this.scopeSlot.setVisible(this.tabs.op !== 'new');
    this.kind.apply();
    this.profilesSlot.setLabel(PROFILES_LABEL[this.kind.kind]);
    if (!this.scopeSlot.visible && this.armedSection === 'scope') {
      this.setArmedSection('profiles');
    }
  }

  private setArmedSection(section: LoftSection): void {
    const changed = this.armedSection !== section;
    this.armedSection = section;
    this.profilesSlot.setArmed(section === 'profiles');
    this.guidesSlot.setArmed(section === 'guides');
    this.connectionsSlot.setArmed(section === 'connections');
    this.scopeSlot.setArmed(section === 'scope');
    if (changed) {
      this.onArmedSectionChange?.();
    }
  }

  /** Profile progress prompt while more profiles are needed; null hides it. */
  setHint(text: string | null): void {
    this.profilesSlot.setPrompt(text);
  }

  setConnections(chips: PickSlotChip[], prompt: string): void {
    this.connectionsSlot.setChips(chips);
    this.connectionsSlot.setPrompt(prompt);
  }
}
