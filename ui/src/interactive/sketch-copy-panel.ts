import { FeaturePanel } from './create-feature/feature-panel';
import { AxisSelection, AxisSlotControl } from './create-feature/axis-slot';
import { PickSlot, PickSlotChip } from './pick-slot';
import { DIRECTION_GROUP_CLASSES } from './create-feature/panel-controls';
import { NewVariable, ValueExpr } from '../api';
import { ExpressionField, collectNewVariables } from '../ui/expression-field';
import { VariableInfo } from '../ui/expression-core';
import { formatSkipEntries, parseSkipEntries, skipRangeError, SKIP_HELP_HTML } from './create-feature/copy-skip';
import { HelpPopover, helpIconHtml } from '../ui/help-popover';
import { iconUrl } from '../ui/icon-url';

export type SketchCopyType = 'linear' | 'circular';

/** The linear directions the panel offers — Direction 1 and an optional 2. */
export type SketchCopyDirection = 1 | 2;

/** The slot picks land in — the one last clicked (the 3D copy's idiom). */
export type SketchCopyArmedSlot = 'targets' | 'axis1' | 'axis2';

/**
 * An axis slot's state, with the kept statement axis carrying its position
 * in the parsed `axisTexts` (the 3D copy panel's shape).
 */
export type SketchCopyAxisSelection =
  | Exclude<AxisSelection, { kind: 'keep' }>
  | { kind: 'keep'; sourceIndex: number };

/** Validated form values, or the message to show when a field is invalid. */
export type SketchCopyValues =
  | {
      kind: 'linear';
      spacingMode: 'offset' | 'length';
      centered: boolean;
      /** Count/value per active direction; the axes ride the service. */
      directions: { count: ValueExpr; value: ValueExpr }[];
      /** Instances to leave out, one index per direction; empty skips none. */
      skip: number[][];
      newVariables?: NewVariable[];
    }
  | {
      kind: 'circular';
      center: [ValueExpr, ValueExpr];
      count: ValueExpr;
      sweep: { mode: 'angle' | 'offset'; value: ValueExpr };
      /** Instances to leave out, each a single index; empty skips none. */
      skip: number[][];
      newVariables?: NewVariable[];
    }
  | { error: string };

/** How a kept `xAxis()` / `yAxis()` axis text reads back as its button. */
const LOCAL_KEEP_MATCHER = /^([xy])Axis\(\s*\)$/;

/**
 * The in-sketch copy dialog: a Linear / Circular type dropdown, the geometry
 * slot — filled from the sketch selection, one chip per picked edge, any
 * pick standing for its whole producing primitive — plus the kind's inputs.
 * Linear shows a Direction 1 group (axis slot — a sketch line, or the
 * sketch's X / Y datum axis clicked in the viewport, emitting `xAxis()` /
 * `yAxis()` — Total Count, the shared Offset/Total spacing mode with its
 * value) and an "Add second direction"
 * button revealing a Direction 2 group. Circular swaps the axis slot for a
 * Center X/Y pair with a count and a Total/Offset angle. Both kinds end on
 * the shared Skip field. Exactly one slot is ARMED at a time — clicked to
 * activate, marked by the primary border — and the sketch picks land in it:
 * the Geometry slot collects targets, an armed axis slot takes ONE sketch
 * line as the direction. Pure DOM + form state — the service owns the
 * selection, the picked entities, previews, and the apply call.
 */
export class SketchCopyPanel extends FeaturePanel {
  /** The type dropdown changed — the service re-aims the picking. */
  onTypeChange?: () => void;
  /** The target chip at `index` was removed. */
  onRemoveTarget?: (index: number) => void;
  /** An axis slot left edge mode (✕, a local-axis pick) — drop its entity. */
  onAxisModeChange?: (direction: SketchCopyDirection) => void;
  /** The armed slot changed — the service re-aims the picking. */
  onArmedSlotChange?: () => void;

  /** The slot picks land in — the one last clicked. */
  armedSlot: SketchCopyArmedSlot = 'targets';

  private kindSelect: HTMLSelectElement;
  private targetsSlot: PickSlot;
  private dir1Header: HTMLElement;
  private axisSlots = new Map<SketchCopyDirection, AxisSlotControl>();
  private spacingRow: HTMLElement;
  private spacingModeSelect: HTMLSelectElement;
  private sweepRow: HTMLElement;
  private sweepModeSelect: HTMLSelectElement;
  private centerRow: HTMLElement;
  /** The Direction 1 group — axis, count and spacing — boxed like Direction 2 while the kind is linear. */
  private dir1Wrap: HTMLElement;
  private axisWrap: HTMLElement;
  private dir2Wrap: HTMLElement;
  private value2Label: HTMLElement;
  private addDirectionBtn: HTMLButtonElement;
  private centeredRow: HTMLElement;
  private centeredInput: HTMLInputElement;
  private skipInput: HTMLInputElement;
  private skipHelp: HelpPopover;
  private countField: ExpressionField;
  private spacingField: ExpressionField;
  private sweepField: ExpressionField;
  private centerXField: ExpressionField;
  private centerYField: ExpressionField;
  private count2Field: ExpressionField;
  private value2Field: ExpressionField;

  /** The Direction 2 group is active (linear only). */
  private dir2 = false;

  constructor(container: HTMLElement) {
    super(container, {
      id: 'fluidcad-sketch-copy-panel',
      escape: 'inside',
      title: 'Copy',
      icon: iconUrl('copy-linear2d'),
      exitLabel: 'Cancel',
      bodyHtml: `
        <label class="flex flex-col gap-1.5">
          <span class="text-base-content/70">Type</span>
          <select data-role="kind" class="select select-sm select-bordered w-full text-xs">
            <option value="linear" title="Copy along one or two directions — copy('linear', …)">Linear</option>
            <option value="circular" title="Copy around a center point — copy('circular', [x, y], …)">Circular</option>
          </select>
        </label>
        <div data-role="targets-slot"></div>
        <div data-role="dir1-wrap" class="flex flex-col gap-3">
          <div data-role="axis-wrap" class="flex flex-col gap-1.5">
            <span data-role="dir1-header" class="text-base-content/70 font-medium">Direction 1</span>
            <div data-role="axis-slot-1"></div>
          </div>
          <div data-role="center-row" class="hidden flex-col gap-1.5">
            <span class="text-base-content/70">Center</span>
            <div class="flex items-center gap-1.5">
              <input data-role="center-x" type="number" step="1" value="0" title="Center X, in sketch coordinates"
                class="input input-sm input-bordered w-full min-w-0 text-xs" />
              <input data-role="center-y" type="number" step="1" value="0" title="Center Y, in sketch coordinates"
                class="input input-sm input-bordered w-full min-w-0 text-xs" />
            </div>
          </div>
          <label data-role="count-row" class="flex flex-col gap-1.5" title="Number of instances, the original included">
            <span class="text-base-content/70">Total Count</span>
            <input data-role="count" type="number" step="1" min="2" value="3"
              class="input input-sm input-bordered w-full text-xs" />
          </label>
          <div data-role="spacing-row" class="flex flex-col gap-1.5">
            <span class="text-base-content/70">Spacing</span>
            <div class="flex items-center gap-1.5">
              <select data-role="spacing-mode" class="select select-sm select-bordered w-1/2 shrink-0 text-xs"
                title="Offset: distance between neighbors. Total: the whole span, distributed evenly — length. Shared by both directions.">
                <option value="offset">Offset</option>
                <option value="length">Total</option>
              </select>
              <input data-role="spacing" type="number" step="1" value="20"
                class="input input-sm input-bordered w-full min-w-0 text-xs" />
            </div>
          </div>
        </div>
        <div data-role="sweep-row" class="hidden flex-col gap-1.5">
          <span class="text-base-content/70">Angle (°)</span>
          <div class="flex items-center gap-1.5">
            <select data-role="sweep-mode" class="select select-sm select-bordered w-1/2 min-w-0 text-xs"
              title="Total: the whole sweep, distributed evenly — angle. Offset: degrees between neighbors.">
              <option value="angle">Total</option>
              <option value="offset">Offset</option>
            </select>
            <input data-role="sweep" type="number" step="5" value="360"
              class="input input-sm input-bordered w-full min-w-0 text-xs" />
          </div>
        </div>
        <div data-role="dir2-wrap" class="hidden flex-col gap-3 border border-base-content/10 rounded-md p-3">
          <div class="flex items-center justify-between">
            <span class="text-base-content/70 font-medium">Direction 2</span>
            <button data-role="dir2-remove" class="btn btn-ghost btn-xs px-1.5"
              title="Remove the second direction">✕</button>
          </div>
          <div data-role="axis-slot-2"></div>
          <label class="flex flex-col gap-1.5" title="Number of instances along the second direction, the original included">
            <span class="text-base-content/70">Total Count</span>
            <input data-role="count2" type="number" step="1" min="2" value="2"
              class="input input-sm input-bordered w-full text-xs" />
          </label>
          <label class="flex flex-col gap-1.5" title="Spacing along the second direction — the Offset/Total mode is shared with Direction 1">
            <span data-role="value2-label" class="text-base-content/70">Offset</span>
            <input data-role="value2" type="number" step="1" value="20"
              class="input input-sm input-bordered w-full text-xs" />
          </label>
        </div>
        <button data-role="add-direction" class="btn btn-ghost btn-sm justify-start px-1 font-normal text-primary"
          title="Copy along a second direction too — copy('linear', [a1, a2], …)">+ Add second direction</button>
        <label data-role="centered-row" class="flex items-center justify-between cursor-pointer"
          title="Center the copies on the original instance">
          <span class="text-base-content/70">Centered</span>
          <input data-role="centered" type="checkbox" class="toggle toggle-sm toggle-primary" />
        </label>
        <div class="flex flex-col gap-1.5">
          <div class="flex items-center gap-1.5">
            <span class="text-base-content/70">Skip</span>
            ${helpIconHtml('skip-help', 'How the Skip field works')}
          </div>
          <input data-role="skip" type="text" placeholder="e.g. 1, 3"
            class="input input-sm input-bordered w-full text-xs" />
        </div>
      `,
    });

    this.kindSelect = this.role('kind');
    this.kindSelect.addEventListener('change', () => {
      this.syncType();
      this.onTypeChange?.();
      this.onChange?.();
    });

    this.targetsSlot = new PickSlot(this.role('targets-slot'), { label: 'Geometry', multiple: true });
    this.targetsSlot.onArm = () => this.armSlot('targets');
    this.targetsSlot.onRemove = (index) => this.onRemoveTarget?.(index);

    this.dir1Header = this.role('dir1-header');
    this.dir1Wrap = this.role('dir1-wrap');
    this.axisWrap = this.role('axis-wrap');
    for (const direction of [1, 2] as const) {
      // The sketch's own axes are picked in the viewport like any line, and
      // land on the slot's standard chip (written as xAxis() / yAxis()).
      const control = new AxisSlotControl(this.role(`axis-slot-${direction}`), {
        label: 'Direction',
        keepAxes: ['x', 'y'],
        chipLabel: (axis) => `Sketch ${axis.toUpperCase()} axis`,
        keepMatcher: LOCAL_KEEP_MATCHER,
        prompt: 'Pick a sketch line or axis',
      });
      control.onArm = () => this.armSlot(direction === 2 ? 'axis2' : 'axis1');
      control.onModeChange = () => this.onAxisModeChange?.(direction);
      control.onChange = () => this.onChange?.();
      this.axisSlots.set(direction, control);
    }

    this.spacingRow = this.role('spacing-row');
    this.spacingModeSelect = this.role('spacing-mode');
    this.sweepRow = this.role('sweep-row');
    this.sweepModeSelect = this.role('sweep-mode');
    this.centerRow = this.role('center-row');
    this.dir2Wrap = this.role('dir2-wrap');
    this.value2Label = this.role('value2-label');
    this.addDirectionBtn = this.role('add-direction');
    this.centeredRow = this.role('centered-row');
    this.centeredInput = this.role('centered');

    this.addDirectionBtn.addEventListener('click', () => {
      this.dir2 = true;
      // A re-added direction restores its kept statement axis (edit mode).
      if (!this.axisSlots.get(2)!.selection) {
        this.axisSlots.get(2)!.restoreFallback();
      }
      // The fresh direction is the one being composed — its slot takes the
      // next pick.
      this.armSlot('axis2');
      this.syncType();
      this.onChange?.();
    });
    this.role('dir2-remove').addEventListener('click', () => {
      this.dir2 = false;
      this.axisSlots.get(2)!.clear();
      if (this.armedSlot === 'axis2') {
        this.armSlot('axis1');
      }
      this.syncType();
      this.onAxisModeChange?.(2);
      this.onChange?.();
    });

    this.spacingModeSelect.addEventListener('change', () => {
      this.syncSpacingLabels();
      this.onChange?.();
    });
    this.sweepModeSelect.addEventListener('change', () => this.onChange?.());
    this.centeredInput.addEventListener('change', () => this.onChange?.());
    this.skipInput = this.role('skip');
    this.skipInput.addEventListener('input', () => this.onChange?.());
    // The examples open into the viewport beside the dialog: the panel body is
    // a fixed-width scroller, which would clip them — and they clear the whole
    // dialog, not just the icon sitting a label's width inside it.
    this.skipHelp = new HelpPopover(
      container, this.role('skip-help'), SKIP_HELP_HTML, { clearOf: this.body },
    );
    // The one plain text field in the dialog — no ExpressionField owns its
    // keyboard, so Enter is wired to Apply the way every other field's is.
    this.skipInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.onApply?.();
      }
    });
    this.countField = this.enhance('count');
    this.spacingField = this.enhance('spacing');
    this.sweepField = this.enhance('sweep');
    this.centerXField = this.enhance('center-x');
    this.centerYField = this.enhance('center-y');
    this.count2Field = this.enhance('count2');
    this.value2Field = this.enhance('value2');
  }

  private expressionFields(): ExpressionField[] {
    return [
      this.countField, this.spacingField, this.sweepField,
      this.centerXField, this.centerYField,
      this.count2Field, this.value2Field,
    ];
  }

  /** The variables the fields' dropdowns offer. */
  setScopeVariables(variables: VariableInfo[]): void {
    for (const field of this.expressionFields()) {
      field.setVariables(variables);
    }
  }

  get copyType(): SketchCopyType {
    return this.kindSelect.value === 'circular' ? 'circular' : 'linear';
  }

  /** The active linear directions: [1] or [1, 2]. */
  get directions(): SketchCopyDirection[] {
    return this.copyType === 'linear' && this.dir2 ? [1, 2] : [1];
  }

  /** The direction whose axis slot takes the next sketch-line pick. */
  get armedAxis(): SketchCopyDirection {
    return this.armedSlot === 'axis2' ? 2 : 1;
  }

  show(): void {
    // A fresh arming starts from defaults and empty slots.
    this.shell.setTitle(null);
    this.kindSelect.value = 'linear';
    this.axisSlots.get(1)!.reset();
    this.axisSlots.get(2)!.reset();
    this.dir2 = false;
    this.countField.setValue(3);
    this.spacingModeSelect.value = 'offset';
    this.spacingField.setValue(20);
    this.sweepModeSelect.value = 'angle';
    this.sweepField.setValue(360);
    this.centerXField.setValue(0);
    this.centerYField.setValue(0);
    this.count2Field.setValue(2);
    this.value2Field.setValue(20);
    this.centeredInput.checked = false;
    this.skipInput.value = '';
    this.setTargets([], null);
    // The empty geometry list is the first thing to fill — its slot opens
    // armed, taking sketch picks right away.
    this.armSlot('targets');
    this.syncSpacingLabels();
    this.syncType();
    this.shell.show();
  }

  /**
   * Closing the dialog takes the help popover with it — an anchor hidden out
   * from under the pointer never gets its `mouseleave`.
   */
  hide(): void {
    this.skipHelp.hide();
    super.hide();
  }

  /**
   * Open prefilled from an existing statement (edit mode). The axis slots
   * start on kept chips keeping the statement's own expressions
   * verbatim (an `xAxis()` reads as its standard chip); fields the
   * statement doesn't carry seed with the create defaults. The targets slot
   * is seeded by the service.
   */
  showEdit(state: {
    kind: SketchCopyType;
    directions: { count: ValueExpr; value: ValueExpr }[] | null;
    spacingMode: 'offset' | 'length' | null;
    centered: boolean;
    count: ValueExpr | null;
    sweep: { mode: 'angle' | 'offset'; value: ValueExpr } | null;
    center: [ValueExpr, ValueExpr] | null;
    /** The statement's own skip list; null when it names none. */
    skip: number[][] | null;
    /** Keep-chip labels, one per statement axis (`axisTexts`). */
    axisLabels: string[];
  }): void {
    this.shell.setTitle('Edit copy');
    this.kindSelect.value = state.kind;
    this.dir2 = (state.directions?.length ?? 0) === 2;
    this.countField.setValue(
      state.kind === 'linear' ? state.directions?.[0]?.count ?? 3 : state.count ?? 3,
    );
    this.spacingModeSelect.value = state.spacingMode ?? 'offset';
    this.spacingField.setValue(state.directions?.[0]?.value ?? 20);
    this.sweepModeSelect.value = state.sweep?.mode ?? 'angle';
    this.sweepField.setValue(state.sweep?.value ?? 360);
    this.centerXField.setValue(state.center?.[0] ?? 0);
    this.centerYField.setValue(state.center?.[1] ?? 0);
    this.count2Field.setValue(state.directions?.[1]?.count ?? 2);
    this.value2Field.setValue(state.directions?.[1]?.value ?? 20);
    this.centeredInput.checked = state.centered;
    this.skipInput.value = state.skip ? formatSkipEntries(state.skip) : '';
    this.axisSlots.get(1)!.seedKeep(state.kind === 'linear' ? state.axisLabels[0] ?? null : null);
    this.axisSlots.get(2)!.seedKeep(state.kind === 'linear' ? state.axisLabels[1] ?? null : null);
    this.setTargets([], null);
    // The targets list is the seeded statement's — its slot opens armed like
    // create mode, ready to re-pick geometry.
    this.armSlot('targets');
    this.syncSpacingLabels();
    this.syncType();
    this.shell.show();
  }

  /**
   * Render the target chips — numbered, the copy's argument order — or, with
   * none, the keep chip / prompt the service passes.
   */
  setTargets(chips: PickSlotChip[], prompt: string | null): void {
    this.targetsSlot.setChips(chips);
    this.targetsSlot.setPrompt(prompt);
  }

  axisSelection(direction: SketchCopyDirection = 1): SketchCopyAxisSelection | null {
    const selection = this.axisSlots.get(direction)!.selection;
    if (selection?.kind === 'keep') {
      // The kept statement axis sits at its direction's position in the
      // parsed `axisTexts` — the service rewrites it verbatim by index.
      return { kind: 'keep', sourceIndex: direction - 1 };
    }
    return selection;
  }

  /**
   * A direction's picked-edge chip (the service owns the entity, and says
   * how it reads); null clears it back to the prompt.
   */
  setAxisEdgeChip(direction: SketchCopyDirection, chip: PickSlotChip | null): void {
    this.axisSlots.get(direction)!.setEdgeChip(chip);
  }

  /** A viewport click on the sketch's X or Y datum axis; no events fire. */
  selectDatumAxis(direction: SketchCopyDirection, axis: 'x' | 'y'): void {
    this.axisSlots.get(direction)!.selectStandard(axis);
  }

  values(): SketchCopyValues {
    const kind = this.copyType;
    if (kind === 'linear') {
      const spacingMode = this.spacingModeSelect.value === 'length' ? 'length' : 'offset';
      const directions: { count: ValueExpr; value: ValueExpr }[] = [];
      const reads: { newVariable?: NewVariable }[] = [];
      for (const direction of this.directions) {
        const countField = direction === 1 ? this.countField : this.count2Field;
        const valueField = direction === 1 ? this.spacingField : this.value2Field;
        const which = this.dir2 ? ` for direction ${direction}` : '';
        const count = countField.read();
        if ('error' in count
          || (typeof count.value === 'number' && (!Number.isInteger(count.value) || count.value < 2))) {
          return { error: `Enter a whole count of at least 2${which} (the original included).` };
        }
        const value = valueField.read();
        if ('error' in value || (typeof value.value === 'number' && value.value === 0)) {
          return { error: `Enter a nonzero spacing distance${which}.` };
        }
        reads.push(count, value);
        directions.push({ count: count.value, value: value.value });
      }
      const skip = this.readSkip(directions.map(d => typeof d.count === 'number' ? d.count : null));
      if ('error' in skip) {
        return skip;
      }
      return {
        kind, spacingMode, centered: this.centeredInput.checked, directions, skip,
        newVariables: collectNewVariables(reads),
      };
    }
    const centerX = this.centerXField.read();
    if ('error' in centerX) {
      return { error: 'Enter the center X coordinate.' };
    }
    const centerY = this.centerYField.read();
    if ('error' in centerY) {
      return { error: 'Enter the center Y coordinate.' };
    }
    const count = this.countField.read();
    if ('error' in count
      || (typeof count.value === 'number' && (!Number.isInteger(count.value) || count.value < 2))) {
      return { error: 'Enter a whole count of at least 2 (the original included).' };
    }
    const value = this.sweepField.read();
    if ('error' in value || (typeof value.value === 'number' && value.value === 0)) {
      return { error: 'Enter a nonzero sweep angle in degrees.' };
    }
    const mode = this.sweepModeSelect.value === 'offset' ? 'offset' : 'angle';
    const skip = this.readSkip([typeof count.value === 'number' ? count.value : null]);
    if ('error' in skip) {
      return skip;
    }
    return {
      kind, center: [centerX.value, centerY.value], count: count.value,
      sweep: { mode, value: value.value }, skip,
      newVariables: collectNewVariables([centerX, centerY, count, value]),
    };
  }

  /**
   * The Skip field as index tuples, checked against the counts beside it —
   * naming an instance the pattern doesn't have is a typo, not a silent no-op.
   */
  private readSkip(counts: (number | null)[]): number[][] | { error: string } {
    const entries = parseSkipEntries(this.skipInput.value, counts.length);
    if ('error' in entries) {
      return entries;
    }
    const range = skipRangeError(entries, counts);
    return range === null ? entries : { error: range };
  }

  /**
   * Arm one slot: it wears the primary border and the sketch picks land in
   * it — the armed Geometry slot collects targets, an armed axis slot takes
   * one sketch line. The service re-aims on every actual change.
   */
  armSlot(slot: SketchCopyArmedSlot): void {
    const changed = this.armedSlot !== slot;
    this.armedSlot = slot;
    this.targetsSlot.setArmed(slot === 'targets');
    this.axisSlots.get(1)!.setArmed(slot === 'axis1');
    this.axisSlots.get(2)!.setArmed(slot === 'axis2');
    if (changed) {
      this.onArmedSlotChange?.();
    }
  }

  /** The Direction 2 value label mirrors the shared Offset/Total mode. */
  private syncSpacingLabels(): void {
    this.value2Label.textContent = this.spacingModeSelect.value === 'length' ? 'Total' : 'Offset';
  }

  /** Show the rows the current kind takes; hide the rest. */
  private syncType(): void {
    const kind = this.copyType;
    const linear = kind === 'linear';
    this.axisWrap.classList.toggle('hidden', !linear);
    this.axisWrap.classList.toggle('flex', linear);
    // The Direction 1 header and its box only earn their place when a second
    // direction can exist; circular shows the bare center and count.
    this.dir1Header.classList.toggle('hidden', !linear);
    for (const cls of DIRECTION_GROUP_CLASSES) {
      this.dir1Wrap.classList.toggle(cls, linear);
    }
    this.centerRow.classList.toggle('hidden', linear);
    this.centerRow.classList.toggle('flex', !linear);
    this.spacingRow.classList.toggle('hidden', !linear);
    this.spacingRow.classList.toggle('flex', linear);
    this.sweepRow.classList.toggle('hidden', linear);
    this.sweepRow.classList.toggle('flex', !linear);
    this.dir2Wrap.classList.toggle('hidden', !(linear && this.dir2));
    this.dir2Wrap.classList.toggle('flex', linear && this.dir2);
    this.addDirectionBtn.classList.toggle('hidden', !(linear && !this.dir2));
    this.centeredRow.classList.toggle('hidden', !linear);
    this.centeredRow.classList.toggle('flex', linear);
    // A grid skips cells, everything else skips instances — the placeholder
    // says which the field is taking right now.
    this.skipInput.placeholder = this.directions.length > 1 ? 'e.g. [1, 0], [2, 1]' : 'e.g. 1, 3';
    // An armed axis slot the circular kind hides falls back to the targets.
    if (!linear && (this.armedSlot === 'axis1' || this.armedSlot === 'axis2')) {
      this.armSlot('targets');
    }
  }
}
