import { isEditableTarget } from '../../editable-target';
import { ICON_IMG_FALLBACK } from '../../ui/object-icons';
import { engineImages } from '../../engine-transport/engine-images';
import { viewportChrome } from '../../ui/viewport-chrome';
import { consumedReveal } from './consumed-reveal';
import { ExpressionField, ExpressionFieldResult, collectNewVariables } from '../../ui/expression-field';
import { VariableInfo } from '../../ui/expression-core';
import { NewVariable, ValueExpr } from '../../api';

export type FeatureOp = 'add' | 'remove' | 'new';

const TAB_BASE = 'btn btn-sm join-item font-normal';
const TAB_ACTIVE = 'btn btn-sm join-item btn-soft btn-primary';

/**
 * A small line drawing for a tab of a {@link ChoiceTabs} row, in the tab's
 * own colour: `outline` its path, and `reference` a path drawn dashed and
 * thin beside it — the line the choices are told apart against.
 */
export const pictogram = (outline: string, reference?: string): string => `
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.5"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${
  reference ? `<path d="${reference}" stroke-width="1" stroke-dasharray="2 2"/>` : ''}<path d="${outline}"/></svg>`;

/**
 * A mutually-exclusive choice as a dropdown whose options carry a pictogram:
 * for a row with more choices than a {@link ChoiceTabs} row has room for.
 * The trigger shows the current choice; the list opens under it, in the
 * dialog's own flow, so a scrolling dialog never clips it. Renders into
 * `host`.
 */
export class ChoiceDropdown<T extends string> {
  onChange?: () => void;

  private current: T;
  private readonly initial: T;
  private readonly trigger: HTMLButtonElement;
  private readonly face: HTMLSpanElement;
  private readonly list: HTMLDivElement;
  private readonly options = new Map<T, HTMLButtonElement>();
  private readonly onOutside = (event: MouseEvent) => {
    if (!this.host.contains(event.target as Node)) {
      this.toggle(false);
    }
  };

  constructor(
    private readonly host: HTMLElement,
    private readonly choices: { key: T; label: string; title: string; pictogram?: string }[],
    initial: T,
  ) {
    this.initial = initial;
    this.current = initial;
    host.classList.add('flex', 'flex-col', 'gap-1');

    this.trigger = document.createElement('button');
    this.trigger.type = 'button';
    this.trigger.dataset.role = 'choice-trigger';
    this.trigger.className = 'btn btn-sm w-full justify-between font-normal bg-base-200 border-base-300 px-2';
    this.trigger.setAttribute('aria-haspopup', 'listbox');
    this.face = document.createElement('span');
    this.face.className = 'flex items-center gap-2 min-w-0';
    this.trigger.append(this.face);
    this.trigger.insertAdjacentHTML('beforeend',
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="shrink-0 opacity-70"><path d="M6 9l6 6 6-6"/></svg>');
    this.trigger.addEventListener('click', () => this.toggle(this.list.classList.contains('hidden')));
    this.trigger.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !this.list.classList.contains('hidden')) {
        event.stopPropagation();
        this.toggle(false);
      }
    });

    this.list = document.createElement('div');
    this.list.setAttribute('role', 'listbox');
    this.list.className = 'hidden flex-col rounded-md border border-base-300 bg-base-200 p-1';
    for (const { key, label, title, pictogram } of choices) {
      const option = document.createElement('button');
      option.type = 'button';
      option.setAttribute('role', 'option');
      option.title = title;
      option.className = 'btn btn-sm btn-ghost w-full justify-start gap-2 font-normal px-2';
      option.innerHTML = ChoiceDropdown.faceOf(label, pictogram);
      option.addEventListener('click', () => {
        this.toggle(false);
        if (key !== this.current) {
          this.setValue(key);
          this.onChange?.();
        }
      });
      this.list.append(option);
      this.options.set(key, option);
    }
    host.append(this.trigger, this.list);
    this.paint();
  }

  get value(): T {
    return this.current;
  }

  /** Programmatic choice (edit-mode prefill); no change event fires. */
  setValue(key: T): void {
    this.current = key;
    this.paint();
  }

  /** Back to the construction-time choice; no change event fires. */
  reset(): void {
    this.toggle(false);
    this.setValue(this.initial);
  }

  destroy(): void {
    document.removeEventListener('mousedown', this.onOutside, true);
  }

  /** A choice's pictogram (or the room one takes) ahead of its label. */
  private static faceOf(label: string, pictogram?: string): string {
    return `<span class="inline-flex w-[22px] h-[22px] shrink-0 items-center justify-center">${pictogram ?? ''}</span><span class="truncate">${label}</span>`;
  }

  private toggle(open: boolean): void {
    this.list.classList.toggle('hidden', !open);
    this.list.classList.toggle('flex', open);
    this.trigger.setAttribute('aria-expanded', String(open));
    document.removeEventListener('mousedown', this.onOutside, true);
    if (open) {
      document.addEventListener('mousedown', this.onOutside, true);
      // At the foot of a scrolling dialog the list would open below the fold.
      this.list.scrollIntoView?.({ block: 'nearest' });
    }
  }

  private paint(): void {
    const chosen = this.choices.find(choice => choice.key === this.current);
    this.face.innerHTML = chosen ? ChoiceDropdown.faceOf(chosen.label, chosen.pictogram) : '';
    this.trigger.title = chosen?.title ?? '';
    for (const [key, option] of this.options) {
      const on = key === this.current;
      option.setAttribute('aria-selected', String(on));
      option.classList.toggle('text-primary', on);
      option.classList.toggle('font-semibold', on);
    }
  }
}

/**
 * A mutually-exclusive tab row shared by the create-feature dialogs.
 * Renders into `host` (a `join` row).
 */
export class ChoiceTabs<T extends string> {
  onChange?: () => void;

  private tabs = new Map<T, HTMLButtonElement>();
  private current: T;
  private readonly initial: T;
  /** The tabs that take no click ({@link setDisabled}, or `disabled` at construction). */
  private disabled = new Set<T>();
  /** The tabs the dialog's context rules out ({@link setBlocked}), each with why. */
  private blocked = new Map<T, string>();
  /** Each tab's own tooltip, shown again when its block lifts. */
  private titles = new Map<T, string>();

  /**
   * Sizing classes every tab wears: equal widths by default; a compact row
   * takes a smaller face and sizes each tab to its label, so long labels
   * get the room a short one leaves; a stacked row sets each tab's
   * pictogram above its label, equal widths again.
   */
  private readonly extra: string;

  constructor(
    host: HTMLElement,
    choices: { key: T; label: string; title: string; disabled?: boolean; pictogram?: string }[],
    initial: T,
    options: { compact?: boolean; stacked?: boolean } = {},
  ) {
    this.initial = initial;
    this.current = initial;
    this.extra = options.stacked
      ? ' flex-1 flex-col h-auto min-h-0 gap-0.5 py-1.5 px-1 text-xs'
      : options.compact ? ' flex-auto text-xs px-2' : ' flex-1';
    for (const { key, label, title, disabled, pictogram } of choices) {
      const tab = document.createElement('button');
      tab.textContent = label;
      tab.title = title;
      this.titles.set(key, title);
      // A small drawing of the choice ahead of its label: inline SVG markup
      // the dialog authors, drawn in the tab's own colour.
      if (pictogram) {
        tab.insertAdjacentHTML('afterbegin', pictogram);
      }
      if (disabled) {
        this.disabled.add(key);
      }
      tab.addEventListener('click', () => {
        if (!this.disabled.has(key) && !this.blocked.has(key)) {
          this.set(key);
        }
      });
      host.appendChild(tab);
      this.tabs.set(key, tab);
    }
    this.paint();
  }

  get value(): T {
    return this.current;
  }

  /** Programmatic tab choice (edit-mode prefill); no change event fires. */
  setValue(key: T): void {
    this.current = key;
    this.paint();
  }

  /** Back to the construction-time tab (fresh-arming defaults); no change event fires. */
  reset(): void {
    this.setValue(this.initial);
  }

  /**
   * Mute the tabs `keys`, every other one live again: a muted tab keeps its
   * title tooltip but takes no click — a choice the row cannot take right
   * now. The current tab stays as it is and no change event fires.
   */
  setDisabled(keys: readonly T[]): void {
    this.disabled = new Set(keys);
    this.paint();
  }

  /**
   * Rule the tab `key` out, saying why — `reason` replaces its tooltip, as
   * a blocked toolbar launcher's does — or let it back in (`null`), its own
   * tooltip restored. Apart from {@link setDisabled}, which a dialog's own
   * controls drive. The current tab stays as it is and no change event
   * fires: the caller moves off a tab it blocks.
   */
  setBlocked(key: T, reason: string | null): void {
    const tab = this.tabs.get(key);
    if (!tab) {
      return;
    }
    if (reason === null) {
      this.blocked.delete(key);
    } else {
      this.blocked.set(key, reason);
    }
    tab.title = reason ?? this.titles.get(key) ?? '';
    tab.setAttribute('aria-disabled', String(reason !== null));
    this.paint();
  }

  /** Each tab's face: the current one active; a muted one dimmed, not `disabled`/pointer-events:none, so its title still shows. */
  private paint(): void {
    for (const [key, tab] of this.tabs) {
      tab.className = (key === this.current ? TAB_ACTIVE : TAB_BASE) + this.extra
        + (this.disabled.has(key) || this.blocked.has(key) ? ' opacity-40 cursor-not-allowed' : '');
    }
  }

  private set(key: T): void {
    if (this.current === key) {
      return;
    }
    this.setValue(key);
    this.onChange?.();
  }
}

/**
 * The boolean-operation tab row (Add / Remove / New), or the part of it a
 * feature takes: `OpTabs<'add' | 'new'>` for one that removes nothing, its
 * value then never `'remove'`. Add, the operation a statement writes no
 * chain for, is always among the tabs and is where the row opens.
 */
export class OpTabs<Op extends FeatureOp = FeatureOp> extends ChoiceTabs<'add' | Op> {
  constructor(host: HTMLElement, ops: { op: 'add' | Op; label: string; title: string }[]) {
    super(host, ops.map(({ op, label, title }) => ({ key: op, label, title })), 'add');
  }

  get op(): 'add' | Op {
    return this.value;
  }

  /** Programmatic tab choice (edit-mode prefill); no change event fires. */
  setOp(op: 'add' | Op): void {
    this.setValue(op);
  }
}

/**
 * The "Thin walls" toggle with its thickness field, shared by the
 * create-feature dialogs. Appends its own rows into `container`.
 */
export class ThinControl {
  onChange?: () => void;
  /** Enter pressed inside the thickness field — the dialogs apply. */
  onSubmit?: () => void;

  private checkbox: HTMLInputElement;
  private toggle: HTMLElement;
  private valuesRow: HTMLElement;
  private input: HTMLInputElement;
  private input2: HTMLInputElement;
  private field: ExpressionField;
  private field2: ExpressionField;
  /** Why the toggle is blocked, by who blocks it: the dialog's own rule, or the result kind. */
  private readonly blocks = new Map<string, string>();

  constructor(container: HTMLElement) {
    const toggle = document.createElement('label');
    toggle.className = 'flex items-center justify-between cursor-pointer';
    toggle.innerHTML = `
      <span class="text-base-content/70">Thin walls</span>
      <input data-role="thin" type="checkbox" class="toggle toggle-sm toggle-primary" />
    `;
    container.appendChild(toggle);
    this.toggle = toggle;

    this.valuesRow = document.createElement('div');
    this.valuesRow.className = 'hidden gap-2';
    this.valuesRow.innerHTML = `
      <label class="flex flex-col gap-1.5 flex-1 min-w-0"
        title="Wall thickness — the sign picks which side of the profile the wall grows">
        <span class="text-base-content/70">Thickness</span>
        <input data-role="thin-value" data-unit="length" type="number" step="0.5" value="2"
          class="input input-sm input-bordered w-full text-xs" />
      </label>
      <label class="flex flex-col gap-1.5 flex-1 min-w-0"
        title="Wall thickness on the opposite side of the profile — leave empty for a single-sided wall">
        <span class="text-base-content/70">Thickness 2</span>
        <input data-role="thin-value2" data-unit="length" type="number" step="0.5" placeholder="off"
          class="input input-sm input-bordered w-full text-xs" />
      </label>
    `;
    container.appendChild(this.valuesRow);

    this.checkbox = toggle.querySelector('[data-role="thin"]')!;
    this.input = this.valuesRow.querySelector('[data-role="thin-value"]')!;
    this.input2 = this.valuesRow.querySelector('[data-role="thin-value2"]')!;

    this.checkbox.addEventListener('change', () => {
      this.sync();
      this.onChange?.();
    });
    // The fields own their inputs' keyboard handling (dropdown navigation,
    // Enter-to-submit) and flip the inputs to type="text" for identifiers.
    this.field = new ExpressionField(this.input);
    this.field.onSubmit = () => this.onSubmit?.();
    this.input.addEventListener('input', () => this.onChange?.());
    this.field2 = new ExpressionField(this.input2);
    this.field2.onSubmit = () => this.onSubmit?.();
    this.input2.addEventListener('input', () => this.onChange?.());
  }

  /** The variables the thickness fields' dropdowns offer. */
  setVariables(variables: VariableInfo[]): void {
    this.field.setVariables(variables);
    this.field2.setVariables(variables);
  }

  /**
   * Block the toggle while the feature's current inputs exclude thin mode
   * (loft guides). Blocking unchecks — a checked-but-ignored toggle would
   * lie about the statement being written. Each `source` blocks on its own
   * (the dialog's rule, {@link ResultKindEffect}): the toggle stays blocked
   * while any does, its tooltip the latest blocker's reason.
   */
  setBlocked(blocked: boolean, reason: string, source = 'dialog'): void {
    if (blocked) {
      this.blocks.set(source, reason);
    } else {
      this.blocks.delete(source);
    }
    const anyBlock = this.blocks.size > 0;
    this.checkbox.disabled = anyBlock;
    this.toggle.title = anyBlock ? [...this.blocks.values()].at(-1)! : '';
    this.toggle.classList.toggle('opacity-50', anyBlock);
    this.toggle.classList.toggle('cursor-not-allowed', anyBlock);
    this.toggle.classList.toggle('cursor-pointer', !anyBlock);
    if (anyBlock && this.checkbox.checked) {
      this.checkbox.checked = false;
      this.sync();
    }
  }

  /**
   * Programmatic offsets (edit-mode prefill); no change event fires. A null
   * turns the toggle off and reseeds the fields' defaults — a statement
   * without thin() must not show a stale thickness once re-enabled.
   */
  setValues(thin: [ValueExpr] | [ValueExpr, ValueExpr] | null): void {
    this.checkbox.checked = thin !== null;
    this.field.setValue(thin !== null ? thin[0] : 2);
    this.field2.setValue(thin?.[1] ?? '');
    this.sync();
  }

  /** Back to the defaults: toggle off, thickness 2, single-sided. */
  reset(): void {
    this.setValues(null);
  }

  /** The `.thin()` offsets, null when off, or the message for a bad value. */
  values(): {
    thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
    newVariables?: NewVariable[];
  } | { error: string } {
    if (!this.checkbox.checked) {
      return { thin: null };
    }
    const read = this.field.read();
    if ('error' in read) {
      return { error: read.error === 'empty' ? 'Enter a wall thickness.' : read.error };
    }
    if (typeof read.value === 'number' && read.value === 0) {
      return { error: 'Wall thickness cannot be zero.' };
    }
    // The second offset is optional — empty means a single-sided wall.
    const read2 = this.field2.read();
    if ('error' in read2) {
      if (read2.error !== 'empty') {
        return { error: read2.error };
      }
      return { thin: [read.value], newVariables: collectNewVariables([read]) };
    }
    if (typeof read2.value === 'number' && read2.value === 0) {
      return { error: 'Thickness 2 cannot be zero.' };
    }
    return {
      thin: [read.value, read2.value],
      newVariables: collectNewVariables([read, read2]),
    };
  }

  private sync(): void {
    const on = this.checkbox.checked;
    this.valuesRow.classList.toggle('hidden', !on);
    this.valuesRow.classList.toggle('flex', on);
  }
}

/** What a profile dialog makes: a solid, or a surface (`.surface()`). */
export type ResultKind = 'solid' | 'surface';

/**
 * The Solid / Surface row of a profile dialog (extrude, revolve, sweep,
 * loft), above its operation row. Renders into `host`, a
 * `<div data-role="kind-tabs" class="join w-full">`.
 */
export class ResultKindTabs extends ChoiceTabs<ResultKind> {
  constructor(host: HTMLElement) {
    super(host, [
      { key: 'solid', label: 'Solid', title: 'Make a solid' },
      { key: 'surface', label: 'Surface', title: "Make a surface: the profile's curves swept without filling them — .surface()" },
    ], 'solid');
  }

  get kind(): ResultKind {
    return this.value;
  }

  /** Programmatic tab choice (edit-mode prefill); no change event fires. */
  setKind(kind: ResultKind): void {
    this.setValue(kind);
  }
}

/** Why a surface's thin-wall toggle is blocked. */
const SURFACE_THIN_REASON = 'A surface has no walls — thicken it afterwards with Surfaces › Thicken';

/**
 * What a profile dialog shows for each result kind. A surface is a standalone
 * body with no thickness: the operation row, the scope row and the thin-wall
 * control do not apply.
 *
 * The dialog calls {@link apply} from its `syncControls()`, after its own
 * rules for the scope row and the thin control and before anything reads
 * them back. A surface hides the operation row and `solidOnly` (over
 * whatever the dialog's own rules show), hides the scope row, and blocks the
 * thin control as a blocker of its own. A solid lifts all of that and
 * leaves the dialog's own rules standing: a face profile still blocks thin,
 * and the scope row is as the dialog's rule just left it (New hides it).
 */
export class ResultKindEffect {
  constructor(private readonly parts: {
    opTabsHost: HTMLElement;
    thin?: ThinControl;
    scope?: { setVisible(visible: boolean): void };
    /** Controls of one dialog that make no sense for a surface (extrude: drill, through-all). */
    solidOnly?: HTMLElement[];
  }) {}

  apply(kind: ResultKind): void {
    const surface = kind === 'surface';
    // Inline, so the dialog's own `hidden` toggles keep working underneath.
    for (const el of [this.parts.opTabsHost, ...(this.parts.solidOnly ?? [])]) {
      el.style.display = surface ? 'none' : '';
    }
    this.parts.thin?.setBlocked(surface, SURFACE_THIN_REASON, 'result-kind');
    if (surface) {
      this.parts.scope?.setVisible(false);
    }
  }
}

/**
 * The result kind of a profile dialog, whole: the Solid / Surface row
 * ({@link ResultKindTabs}), what each kind shows ({@link ResultKindEffect}),
 * and the kind as the dialog's values carry it. A panel builds one over its
 * `kind-tabs` host and the controls only a solid has, and then:
 *
 * - `show()` calls {@link reset}, `showEdit()` calls {@link set} with the
 *   parsed statement's `surface`;
 * - `syncControls()` calls {@link apply} after its own rules for the scope
 *   row and the thin control, before anything reads them back;
 * - `values()` writes the operation through {@link op} and spreads
 *   {@link flag} into what it returns, and reads none of the controls it
 *   listed as `solidOnly` while {@link surface} is true.
 *
 * A surface is always a body of its own, so the operation row is parked
 * while Surface shows — whatever tab it holds comes back with Solid — and
 * the statement is written as `new`.
 */
export class ResultKindControl {
  /** The user chose the other kind. */
  onChange?: () => void;

  private readonly tabs: ResultKindTabs;
  private readonly effect: ResultKindEffect;

  constructor(host: HTMLElement, parts: ConstructorParameters<typeof ResultKindEffect>[0]) {
    this.tabs = new ResultKindTabs(host);
    this.tabs.onChange = () => this.onChange?.();
    this.effect = new ResultKindEffect(parts);
  }

  get kind(): ResultKind {
    return this.tabs.kind;
  }

  /** The dialog makes a surface: its statement ends in `.surface()`. */
  get surface(): boolean {
    return this.tabs.kind === 'surface';
  }

  /**
   * A fresh create-mode arming: Solid — or Surface, for a dialog opened over
   * a selection that is the profile of a surface. No change event fires.
   */
  reset(surface = false): void {
    this.set(surface);
  }

  /** The kind of the statement an edit opens over; no change event fires. */
  set(surface: boolean): void {
    this.tabs.setKind(surface ? 'surface' : 'solid');
  }

  /** Show what the kind on show has and hide what it has not (see {@link ResultKindEffect}). */
  apply(): void {
    this.effect.apply(this.tabs.kind);
  }

  /** The operation the statement is written with: the operation row's for a solid, `new` for a surface. */
  op(solid: FeatureOp): FeatureOp {
    return this.surface ? 'new' : solid;
  }

  /**
   * The kind as a request carries it, to spread into the dialog's values:
   * `surface: true` for a surface and no field at all for a solid, whose
   * values stay what they were before the kinds.
   */
  flag(): { surface?: true } {
    return this.surface ? { surface: true } : {};
  }
}

/** The sweep's `.extend()` amounts: a lead-in before the path, a run-out past it, or both. */
export type ExtendValues = { extendStart: ValueExpr | null; extendEnd: ValueExpr | null };

/**
 * The sweep dialog's "Extend" section: a toggle that reveals the Start and
 * End fields. Each writes an `.extend('start' | 'end', amount)` chain that
 * runs the swept solid straight past that end of the path along its tangent;
 * an empty field writes no chain for its end, so the toggle alone changes
 * nothing until an amount is typed.
 */
export class ExtendControl {
  onChange?: () => void;
  /** Enter pressed inside a field — the dialogs apply. */
  onSubmit?: () => void;

  private checkbox: HTMLInputElement;
  private valuesRow: HTMLElement;
  private startInput: HTMLInputElement;
  private endInput: HTMLInputElement;
  private startField: ExpressionField;
  private endField: ExpressionField;

  constructor(container: HTMLElement) {
    const toggle = document.createElement('label');
    toggle.className = 'flex items-center justify-between cursor-pointer';
    toggle.title = 'Run the swept solid straight past the ends of the path, along its tangent there';
    toggle.innerHTML = `
      <span class="text-base-content/70">Extend</span>
      <input data-role="extend" type="checkbox" class="toggle toggle-sm toggle-primary" />
    `;
    container.appendChild(toggle);

    this.valuesRow = document.createElement('div');
    this.valuesRow.className = 'hidden gap-2';
    this.valuesRow.innerHTML = `
      <label class="flex flex-col gap-1.5 flex-1 min-w-0"
        title="Lead-in before the start of the path — leave empty for none">
        <span class="text-base-content/70">Start</span>
        <input data-role="extend-start" data-unit="length" type="number" step="1" min="0" placeholder="off"
          class="input input-sm input-bordered w-full text-xs" />
      </label>
      <label class="flex flex-col gap-1.5 flex-1 min-w-0"
        title="Run-out past the end of the path — leave empty for none">
        <span class="text-base-content/70">End</span>
        <input data-role="extend-end" data-unit="length" type="number" step="1" min="0" placeholder="off"
          class="input input-sm input-bordered w-full text-xs" />
      </label>
    `;
    container.appendChild(this.valuesRow);

    this.checkbox = toggle.querySelector('[data-role="extend"]')!;
    this.startInput = this.valuesRow.querySelector('[data-role="extend-start"]')!;
    this.endInput = this.valuesRow.querySelector('[data-role="extend-end"]')!;

    this.checkbox.addEventListener('change', () => {
      this.sync();
      this.onChange?.();
    });
    // The fields own their inputs' keyboard handling (dropdown navigation,
    // Enter-to-submit) and flip the inputs to type="text" for identifiers.
    this.startField = new ExpressionField(this.startInput);
    this.startField.onSubmit = () => this.onSubmit?.();
    this.startInput.addEventListener('input', () => this.onChange?.());
    this.endField = new ExpressionField(this.endInput);
    this.endField.onSubmit = () => this.onSubmit?.();
    this.endInput.addEventListener('input', () => this.onChange?.());
  }

  /** The variables the amount fields' dropdowns offer. */
  setVariables(variables: VariableInfo[]): void {
    this.startField.setVariables(variables);
    this.endField.setVariables(variables);
  }

  /**
   * Programmatic amounts (edit-mode prefill); no change event fires. Both
   * null turns the toggle off and clears the fields — a statement without
   * `.extend()` must not show stale amounts once re-enabled.
   */
  setValues(values: ExtendValues): void {
    this.checkbox.checked = values.extendStart !== null || values.extendEnd !== null;
    this.startField.setValue(values.extendStart ?? '');
    this.endField.setValue(values.extendEnd ?? '');
    this.sync();
  }

  /** Back to the defaults: toggle off, both ends empty. */
  reset(): void {
    this.setValues({ extendStart: null, extendEnd: null });
  }

  /** The `.extend()` amounts, both null when off, or the message for a bad value. */
  values(): (ExtendValues & { newVariables?: NewVariable[] }) | { error: string } {
    if (!this.checkbox.checked) {
      return { extendStart: null, extendEnd: null };
    }
    const start = readExtendAmount(this.startField, 'Start');
    if ('error' in start) {
      return start;
    }
    const end = readExtendAmount(this.endField, 'End');
    if ('error' in end) {
      return end;
    }
    // Both empty is a plain sweep, not an error — the ghost and the preview
    // keep showing the unextended solid while the amounts are still being typed.
    return {
      extendStart: start.value,
      extendEnd: end.value,
      newVariables: collectNewVariables([start.read, end.read]),
    };
  }

  private sync(): void {
    const on = this.checkbox.checked;
    this.valuesRow.classList.toggle('hidden', !on);
    this.valuesRow.classList.toggle('flex', on);
  }
}

/** One optional field's read: left blank (null), a value, or the message blocking it. */
export type OptionalValueRead = { value: ValueExpr | null; newVariable?: NewVariable } | { error: string };

/**
 * Read a field that may stay blank: blank is null, a plain number runs its
 * range check, an expression goes through as written (its declaration rides
 * along) — the build checks what it comes to. `label` names the value in
 * the message.
 */
export function readOptionalValue(
  field: ExpressionField,
  label: string,
  range: { min: number; max?: number; exclusive?: boolean },
): OptionalValueRead {
  const read = field.read();
  if ('error' in read) {
    if (read.error === 'empty') {
      return { value: null };
    }
    return { error: `Enter a valid ${label} — ${read.error}.` };
  }
  if (typeof read.value === 'number') {
    if (range.max !== undefined && (read.value < range.min || read.value > range.max)) {
      return { error: `The ${label} must be between ${range.min} and ${range.max}.` };
    }
    if (range.exclusive ? read.value <= range.min : read.value < range.min) {
      return { error: `The ${label} must be ${range.exclusive ? 'greater than' : 'at least'} ${range.min}.` };
    }
  }
  return { value: read.value, newVariable: read.newVariable };
}

/** One extend field: empty is "no chain for this end"; a number must be positive. */
function readExtendAmount(
  field: ExpressionField,
  label: string,
): { value: ValueExpr | null; read: Exclude<ExpressionFieldResult, { error: string }> | null } | { error: string } {
  const read = field.read();
  if ('error' in read) {
    if (read.error === 'empty') {
      return { value: null, read: null };
    }
    return { error: read.error };
  }
  if (typeof read.value === 'number' && read.value <= 0) {
    return { error: `${label} extension must be greater than zero.` };
  }
  return { value: read.value, read };
}

/**
 * The docked-dialog positioning every create/edit/modify dialog shares. From
 * `sm:` up the dialog floats at top-[196px] right-4 — just below the viewport
 * gizmo (~y 102–182), in the spot the settings/fit-to-view/params stack
 * (right-7) vacates while a dialog is open (see viewportChrome). Below `sm:`
 * it becomes a full-width bottom sheet. daisyUI's modal-bottom and drawer are
 * both modal overlays, and these dialogs must leave the viewport pickable
 * while open, so the sheet is plain positioning over the same daisyUI tokens.
 * The sheet rises with the on-screen keyboard (`--keyboard-inset`,
 * ui/keyboard-inset.ts; unset, it sits on the bottom edge as before).
 *
 * `fluidcad-dialog-dock` (styles.css) is where the float's top is moved
 * from, `--fluidcad-dialog-top`: where the window is tight the sketch
 * constraint bar wraps to a second row, which ends below 196px, and the
 * dialog starts under it. Unset on a desktop window at the compact density,
 * where the top is the 196px it always was. The two height caps below read
 * the same variable, so a dialog that starts lower ends where it did.
 */
export const DIALOG_DOCK_CLASS =
  'fluidcad-dialog-dock absolute z-[999] pointer-events-auto inset-x-0 bottom-[var(--keyboard-inset,0px)] sm:inset-x-auto sm:bottom-auto sm:top-[var(--fluidcad-dialog-top,196px)] sm:right-4 '
  + 'max-sm:animate-[dialog-slide-up_0.25s_ease-out] motion-reduce:animate-none';

/**
 * The dock's inner stack: the body plus the rows docked around it (statement
 * preview, error message, expression row). Reversed on the sheet so those
 * rows stack above the body instead of running off the bottom edge. The
 * float is capped as a whole just above the screen bottom, so a tall
 * dialog's box gives way — its body scrolls — to the rows under it: a
 * message is never pushed off the screen by the dialog it is about.
 *
 * `fluidcad-dialog-column` (styles.css) says how much further up the float
 * has to end, `--fluidcad-dialog-clear`: the on-screen keyboard's height
 * while one is up, so a focused field can be scrolled into sight, and, where
 * the window is tight, the status chips in the same corner, which a tall
 * dialog ran down over. Zero on a desktop window at the compact density,
 * where the cap is what it always was.
 */
export const DIALOG_COLUMN_CLASS =
  'fluidcad-dialog-column flex flex-col-reverse items-stretch gap-1.5 sm:flex-col sm:items-end '
  + 'sm:max-h-[calc(100dvh-var(--fluidcad-dialog-top,196px)-16px-var(--fluidcad-dialog-clear,0px))]';

/**
 * The dialog box: the chrome (surface, border, radius, shadow) and the height
 * cap, split into three rows — a pinned header, the scrolling body and a
 * pinned footer — so the title and the Apply / Exit actions stay put while a
 * long dialog scrolls. The box itself never scrolls; only the body does. The
 * sheet spans the full width and caps at half the screen; the float keeps the
 * fixed w-60 column capped just above the screen bottom. Wears `group` so the
 * header and footer can read the scroll cues {@link PanelShell.watchScroll}
 * stamps on it.
 */
export const DIALOG_BOX_CLASS =
  'group flex flex-col items-stretch overflow-hidden bg-base-100 text-base-content text-xs select-none shadow-md '
  + 'border-t border-base-300 rounded-t-xl max-h-[min(50dvh,calc(100dvh-var(--keyboard-inset,0px)-104px))] '
  + 'sm:w-60 sm:border sm:rounded-lg sm:max-h-[calc(100dvh-var(--fluidcad-dialog-top,196px)-64px-var(--fluidcad-dialog-clear,0px))]';

/**
 * The floats wider than the shared w-60 column a dialog can take (the sheet
 * is full width anyway): `wide` for crowded tab rows and labels, `wider` for
 * rows that hold a label and a slot side by side.
 */
const DIALOG_WIDTHS = { wide: 'sm:w-68', wider: 'sm:w-72' } as const;
export type DialogWidth = keyof typeof DIALOG_WIDTHS;

/**
 * The pinned title row. A hairline appears along its bottom edge once the
 * body has scrolled under it — drawn as a shadow so nothing shifts.
 */
export const DIALOG_HEADER_CLASS =
  'flex items-center gap-2.5 shrink-0 px-4 pt-4 pb-3.5 transition-shadow duration-150 '
  + 'group-data-scrolled:shadow-[0_1px_0_0_color-mix(in_oklab,var(--color-base-content)_18%,transparent)]';

/**
 * The scrolling body the panels append their controls to. `min-h-0` lets it
 * shrink under the box cap; `overscroll-contain` keeps a scroll at either end
 * from chaining to the page.
 */
export const DIALOG_BODY_CLASS =
  'flex flex-col items-stretch gap-3.5 min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4';

/**
 * The box a dialog's direction group wears — the Copy and Repeat dialogs'
 * Direction 1 and Direction 2, two like groups while the kind is linear.
 * Toggled class by class (`classList` takes no compound string).
 */
export const DIRECTION_GROUP_CLASSES = ['border', 'border-base-content/10', 'rounded-md', 'p-3'] as const;

/**
 * The pinned action row: a raised band under the body (second neutral, top
 * border), with a soft shade along its top edge while more body is hidden
 * beneath it. The bottom padding rides above a phone's home indicator.
 */
export const DIALOG_FOOTER_CLASS =
  'flex items-center gap-2 shrink-0 border-t border-base-300 bg-base-200 px-4 py-3 '
  + 'pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-3 transition-shadow duration-150 '
  + 'group-data-overflow:shadow-[0_-6px_8px_-6px_rgba(0,0,0,0.35)]';

/**
 * Where a dialog hears Escape. `'inside'` closes it only while focus is in
 * it: the sketch-mode dialogs, whose drawing tools and the sketch toolbar
 * own the global Escape, and the modify dialogs, whose service listens on
 * the document itself. `'anywhere'` also closes it from the viewport — a
 * pick moves focus out of the dialog, and Escape must still dismiss it.
 */
export type EscapeScope = 'inside' | 'anywhere';

/**
 * The dialogs open with `escape: 'anywhere'`, in opening order. One document
 * listener serves them all: an Escape closes the most recently opened one —
 * a connector editor docked beside the mate dialog goes first, the mate
 * dialog on the next press. Escapes another handler already consumed
 * (`defaultPrevented`) or typed into a foreign input / the code editor stay
 * theirs; one from inside a dialog never gets here, its shell stops it.
 */
const openEscapeAnywhere: PanelShell[] = [];
let escapeListenerInstalled = false;

/**
 * The most recently opened dialog that is still in the page. A dialog whose
 * element left the document without being hidden keeps no hold on Escape:
 * it leaves the order here, so the key reaches whoever is really on top.
 */
function topOpenDialog(): PanelShell | undefined {
  while (openEscapeAnywhere.length > 0) {
    const top = openEscapeAnywhere[openEscapeAnywhere.length - 1];
    if (top.isInDocument) {
      return top;
    }
    openEscapeAnywhere.pop();
  }
  return undefined;
}

function installEscapeListener(): void {
  if (escapeListenerInstalled) {
    return;
  }
  escapeListenerInstalled = true;
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || isEditableTarget(e.target)) {
      return;
    }
    const top = topOpenDialog();
    if (!top) {
      return;
    }
    e.preventDefault();
    top.onEscape?.();
  });
}

/**
 * The floating dialog chrome the create-feature panels share: the docked
 * container, the box with its pinned title row and pinned footer, and the
 * statement-preview, warning and error rows below the box. Panels append their
 * controls to `body` and their actions to `footer`.
 */
export class PanelShell {
  /** The scrolling body between the title and the footer; panels append their controls here. */
  readonly body: HTMLDivElement;
  /** The pinned action row under the body; panels put their Apply / Exit buttons here. */
  readonly footer: HTMLDivElement;
  /** The pinned title row (icon, title); a panel may dock a quiet status at its end. */
  readonly header: HTMLDivElement;
  /**
   * The right-aligned stack holding the box, the preview, the warnings and the message —
   * panels dock extra full-width rows here (the expression-transparency row).
   */
  readonly column: HTMLDivElement;

  private root: HTMLDivElement;
  private box: HTMLDivElement;
  private preview: HTMLDivElement;
  private warnings: HTMLDivElement;
  private message: HTMLDivElement;
  private titleText: HTMLSpanElement;
  private iconImg: HTMLImageElement;
  private readonly defaultTitle: string;

  constructor(
    container: HTMLElement,
    id: string,
    title: string,
    iconSrc: string,
    private readonly escape: EscapeScope,
  ) {
    this.defaultTitle = title;
    this.root = document.createElement('div');
    this.root.id = id;
    this.root.className = `${DIALOG_DOCK_CLASS} hidden`;
    this.root.innerHTML = `
      <div data-role="column" class="${DIALOG_COLUMN_CLASS}">
        ${PanelShell.frameHtml({
          header: `<img data-role="icon" src="${engineImages.srcOf(iconSrc)}" ${ICON_IMG_FALLBACK} class="w-4 h-4 object-contain" alt="" />
            <span data-role="title" class="font-medium text-sm">${title}</span>`,
        })}
        <div data-role="preview" class="hidden max-sm:hidden sm:max-w-[380px] whitespace-pre-wrap bg-base-100 border border-base-300 rounded-lg px-3 py-1.5 font-mono text-[11px] text-base-content shadow-md"></div>
        <div data-role="warnings" class="hidden sm:max-w-[380px] flex-col gap-1 bg-warning text-warning-content rounded-lg px-3 py-2 text-xs leading-snug shadow-md"></div>
        <div data-role="message" class="hidden sm:max-w-[380px] bg-error text-error-content rounded-lg px-3 py-2 text-xs leading-snug shadow-md"></div>
      </div>
    `;
    container.appendChild(this.root);
    this.column = this.root.querySelector('[data-role="column"]')!;
    this.box = this.root.querySelector('[data-role="box"]')!;
    this.body = this.root.querySelector('[data-role="body"]')!;
    this.footer = this.root.querySelector('[data-role="footer"]')!;
    this.header = this.root.querySelector('[data-role="header"]')!;
    PanelShell.watchScroll(this.box);
    this.preview = this.root.querySelector('[data-role="preview"]')!;
    this.warnings = this.root.querySelector('[data-role="warnings"]')!;
    this.message = this.root.querySelector('[data-role="message"]')!;
    this.titleText = this.root.querySelector('[data-role="title"]')!;
    this.iconImg = this.root.querySelector('[data-role="icon"]')!;

    // Escape from inside the dialog closes it whatever its scope; stopped
    // here so the document listener (`'anywhere'`) doesn't close it twice.
    this.root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.onEscape?.();
      }
    });
  }

  onEscape?: () => void;

  /** Whether the dialog's element is still part of the page. */
  get isInDocument(): boolean {
    return this.root.isConnected;
  }

  /**
   * The dialog box markup — header, body, footer — for panels that build
   * their chrome from an HTML string instead of through a PanelShell. The
   * roles (`box`, `header`, `body`, `footer`) are how they find the rows
   * afterwards; pair it with {@link watchScroll} on the `box` element.
   */
  static frameHtml(parts: { header: string; body?: string; footer?: string }): string {
    return `
        <div data-role="box" class="${DIALOG_BOX_CLASS}">
          <div data-role="header" class="${DIALOG_HEADER_CLASS}">${parts.header}</div>
          <div data-role="body" class="${DIALOG_BODY_CLASS}">${parts.body ?? ''}</div>
          <div data-role="footer" class="${DIALOG_FOOTER_CLASS}">${parts.footer ?? ''}</div>
        </div>`;
  }

  /**
   * Keep the box's scroll cues current: `data-scrolled` while the body has
   * scrolled under the header, `data-overflow` while more body hides under
   * the footer. Re-measured on scroll, on the body resizing (the float grows
   * with its rows until the cap bites) and on rows appearing, hiding or
   * being swapped — a capped body's scroll height moves without its box
   * changing size, which a resize observer alone would miss.
   */
  static watchScroll(box: HTMLElement): void {
    const body = box.querySelector<HTMLElement>(':scope > [data-role="body"]');
    if (!body) {
      return;
    }
    const sync = (): void => {
      const scrolled = body.scrollTop > 0;
      const overflow = body.scrollTop + body.clientHeight < body.scrollHeight - 1;
      box.toggleAttribute('data-scrolled', scrolled);
      box.toggleAttribute('data-overflow', overflow);
    };
    body.addEventListener('scroll', sync, { passive: true });
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(sync).observe(body);
    }
    if (typeof MutationObserver !== 'undefined') {
      new MutationObserver(sync).observe(body, {
        subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden', 'style'],
      });
    }
    sync();
  }

  get isVisible(): boolean {
    return !this.root.classList.contains('hidden');
  }

  /** Retitle the dialog ("Edit extrude"); null restores the create title. */
  setTitle(title: string | null): void {
    this.titleText.textContent = title ?? this.defaultTitle;
  }

  /** Swap the header icon — a dialog serving two statements wears the active one's. */
  setIcon(src: string): void {
    this.iconImg.src = engineImages.srcOf(src);
  }

  /** Swap the shared w-60 float for a wider one. */
  widen(width: DialogWidth): void {
    this.box.classList.replace('sm:w-60', DIALOG_WIDTHS[width]);
  }

  /**
   * A card floated to the left of the box, level with its top, that stays in
   * view while the body scrolls. Float only: the sheet has no room beside it,
   * so below `sm:` the card hides and the panel keeps its own copy in the body.
   */
  addSideCard(): HTMLDivElement {
    // The box's own wrapper anchors the card — the column is as wide as its
    // widest row, and the statement preview runs wider than the box.
    const anchor = document.createElement('div');
    anchor.className = 'relative';
    this.box.replaceWith(anchor);
    anchor.appendChild(this.box);
    const card = document.createElement('div');
    card.dataset.role = 'side-card';
    card.className = 'max-sm:hidden absolute right-full top-0 mr-2 w-56 p-3 '
      + 'bg-base-100 text-base-content border border-base-300 rounded-lg shadow-md';
    anchor.appendChild(card);
    return card;
  }

  show(): void {
    this.setMessage(null);
    this.setWarnings([]);
    this.setPreview(null);
    this.root.classList.remove('hidden');
    viewportChrome.setDialogOpen(this.root.id, true);
    this.listenForEscapeAnywhere(true);
    consumedReveal.refresh();
  }

  hide(): void {
    this.root.classList.add('hidden');
    this.setMessage(null);
    this.setWarnings([]);
    this.setPreview(null);
    viewportChrome.setDialogOpen(this.root.id, false);
    this.listenForEscapeAnywhere(false);
    consumedReveal.refresh();
  }

  /** Remove the dialog from the DOM (for panels owned by short-lived tools). */
  destroy(): void {
    viewportChrome.setDialogOpen(this.root.id, false);
    this.listenForEscapeAnywhere(false);
    this.root.remove();
    consumedReveal.refresh();
  }

  /** Join (or leave) the open-dialog order the document Escape serves; a re-show moves to the top. */
  private listenForEscapeAnywhere(open: boolean): void {
    if (this.escape !== 'anywhere') {
      return;
    }
    const at = openEscapeAnywhere.indexOf(this);
    if (at !== -1) {
      openEscapeAnywhere.splice(at, 1);
    }
    if (open) {
      installEscapeListener();
      openEscapeAnywhere.push(this);
    }
  }

  setPreview(text: string | null): void {
    if (text) {
      this.preview.textContent = text;
      this.preview.classList.remove('hidden');
    } else {
      this.preview.textContent = '';
      this.preview.classList.add('hidden');
    }
  }

  /**
   * What the dialog's values would build with, but not as asked (a fill
   * that misses the continuity it was given): one line each, in the warning
   * colour, between the statement preview and the error message. A warning
   * holds nothing back — Apply stays open — where a message is a refusal.
   * None hides the row.
   */
  setWarnings(lines: readonly string[]): void {
    this.warnings.replaceChildren(...lines.map((line) => {
      const row = document.createElement('div');
      row.textContent = line;
      return row;
    }));
    this.warnings.classList.toggle('hidden', lines.length === 0);
    this.warnings.classList.toggle('flex', lines.length > 0);
  }

  setMessage(text: string | null): void {
    if (text) {
      this.message.textContent = text;
      this.message.classList.remove('hidden');
    } else {
      this.message.textContent = '';
      this.message.classList.add('hidden');
    }
  }
}
