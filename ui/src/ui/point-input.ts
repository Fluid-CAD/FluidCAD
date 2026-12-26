import {
  applyVariableName, classifyCommit, declaredVariableName, filterSuggestions,
  resolveExpressionValue, suggestionItemHtml, suggestsExistingName, trailingIdentifier, Suggestion,
  VariableInfo,
} from './expression-core';
import { bottomRightRow, BOTTOM_RIGHT_ORDER } from './bottom-right-row';
import { isEditableTarget } from '../editable-target';
import { viewportChrome } from './viewport-chrome';
import { onPointerKindChange, pointerKindOf } from '../input/pointer-kind';
import {
  coveredBottom, createEntryButton, keyboardless, sendEscape, setEntryAttributes, sizeEntryField,
  sizeEntryToggle, sizeSuggestionRows, watchVisibleBounds,
} from './value-entry-touch';
import { ValueSelection } from './value-selection';

export type { VariableInfo };

/**
 * Parked in the viewport's bottom-right status row, leftmost, so it never
 * covers the unit, grid and measure chips that share the corner. It used to
 * follow the cursor, which made its own P button impossible to click — it
 * moved away as you reached for it — and made the numbers jitter while
 * being read. The locked-point marker in the scene is what ties it back to
 * where the geometry will land.
 */
// `relative` so syncDock can lift the pill above a phone bottom sheet with an
// inline `bottom` without leaving the row's flow.
// `min-w-0` in tablet mode, where the row has a width to keep to: the pill is
// the one member that narrows, by its two fields (FIELD_CLASS).
const DOCK = `relative z-[1000] pointer-events-auto tablet:min-w-0 ${BOTTOM_RIGHT_ORDER.pointInput}`;

/**
 * A coordinate field. In tablet mode the two of them give up width where the
 * scene has none to spare, down to 40 px. Elsewhere the row is as wide as its
 * members, and nothing narrows.
 */
const FIELD_CLASS = 'border-none outline-none text-base-content font-mono tablet:min-w-10';

/**
 * In tablet mode the field being typed into is wider by the P button and the
 * gap before it (6 px, then 44, or a mouse's 32) for as long as P is not
 * there. P then takes its place out of the end of the field, and nothing else
 * in the pill moves while it comes and goes: not the other field, and not the
 * confirm and cancel buttons a finger may be on its way to.
 *
 * The shrink is the field's own width over this one: where the row is short of
 * room, both fields then lose the same number of pixels with P there or not.
 */
const PARAM_ROOM = {
  touch: ['tablet:w-[calc(5rem+0.375rem+2.75rem)]', 'tablet:shrink-[0.6]'],
  mouse: ['tablet:w-[calc(3.5rem+0.375rem+2rem)]', 'tablet:shrink-[0.6]'],
};

/**
 * Keys that never open the pill: Space cycles the polyline mode, and the
 * modifiers drive ortho/tangent overrides. Every other printable character
 * opens it — coordinates are expressions, so a variable name has to be
 * typeable straight in, not just digits.
 */
const NON_TRIGGER_KEYS = new Set([' ', 'Shift', 'Control', 'Meta', 'Alt']);

const TIP_STYLE_ID = 'fluidcad-point-tip-style';

/**
 * Narrow the chip's tooltips so they wrap instead of clipping. A daisyUI
 * tooltip is centred on its button via `translateX(-50%)` and capped at
 * 20rem, which overflows the viewport from a chip docked this close to the
 * right edge.
 *
 * Done with a stylesheet rather than Tailwind's `before:` variant: that
 * variant sets `--tw-content: ""`, which would overwrite daisyUI's
 * `--tw-content: attr(data-tip)` and leave the tooltip blank.
 */
function ensureTipStyle(): void {
  if (document.getElementById(TIP_STYLE_ID)) {
    return;
  }
  const style = document.createElement('style');
  style.id = TIP_STYLE_ID;
  style.textContent = '.point-tip[data-tip]::before { max-width: 10rem; }';
  document.head.appendChild(style);
}

export type NewVariable = { name: string; initializer: string };

export type PointCommit = {
  /** Resolved sketch-space position, for previews. */
  value: [number, number];
  /** Per-axis source expression — a plain number unless the user typed one. */
  xExpr: string;
  yExpr: string;
  /** Declarations this commit introduced (0–2). */
  newVariables: NewVariable[];
  /** Whether any axis was typed rather than taken from the cursor. */
  typed: boolean;
};

export type PointInputOptions = {
  /** Live snapped position under the cursor, in sketch coordinates. */
  value: [number, number];
  variables: VariableInfo[];
  onCommit: (result: PointCommit) => void;
  /** Numbers only: no variables, no declarations, no param toggle. */
  numericOnly?: boolean;
  /**
   * Focus the X field straight away. For an explicit "edit this point"
   * gesture; the drawing tools leave it unfocused so the pill reads as a
   * live readout and tool shortcuts keep working until the user types.
   */
  autoFocus?: boolean;
};

type AxisId = 'x' | 'y';

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * One coordinate field. `locked` holds the committed expression once the axis
 * is pinned; until then the field mirrors the cursor.
 */
class Axis {
  input!: HTMLInputElement;
  selection!: ValueSelection;
  labelEl!: HTMLSpanElement;
  seedValue = '';
  userIsTyping = false;
  locked: string | null = null;
  lockedValue: number | null = null;
  newVariable: NewVariable | null = null;

  reset(): void {
    this.seedValue = '';
    this.userIsTyping = false;
    this.locked = null;
    this.lockedValue = null;
    this.newVariable = null;
    this.selection.release();
    this.input.value = '';
  }

  get isPinned(): boolean {
    return this.locked !== null;
  }
}

/**
 * The sketcher's coordinate pill: a live X/Y readout that becomes a two-field
 * expression input as soon as the user types. Sibling of `ExpressionInput` —
 * both are built on `expression-core`, but this one owns two fields and the
 * axis-lock state, so it cannot simply wrap two of those (that class claims
 * Tab for autocomplete and stops propagation on every non-Escape key).
 */
export class PointInput {
  private el: HTMLDivElement;
  private wrapperEl: HTMLDivElement;
  private dropdown: HTMLDivElement;
  private errorEl: HTMLDivElement;
  private paramBtn: HTMLButtonElement;
  private paramWrap: HTMLSpanElement;
  /**
   * The pill's keys as buttons, for a finger or a pen. `openBtn` is the key
   * that opens a live readout for typing; once it is open, `confirmBtn` is
   * Enter (which pins the axis and moves to the other, then commits) and
   * `cancelBtn` is Escape.
   */
  private openBtn: HTMLButtonElement;
  private confirmBtn: HTMLButtonElement;
  private cancelBtn: HTMLButtonElement;
  /** What the pill listens to only while it is shown. */
  private stopListening: (() => void)[] = [];

  private axes: Record<AxisId, Axis> = { x: new Axis(), y: new Axis() };
  private activeField: AxisId | null = null;
  private paramMode = false;
  private paramAvailable = false;
  private variables: VariableInfo[] = [];
  private filteredVars: Suggestion[] = [];
  private selectedIndex = -1;
  private live: [number, number] = [0, 0];
  private visible = false;
  private numericOnly = false;
  private errorVisible = false;
  private onCommit: ((result: PointCommit) => void) | null = null;
  private readonly unsubscribeChrome: () => void;

  onSpaceOverride: (() => void) | null = null;
  constructor(private readonly container: HTMLElement) {
    ensureTipStyle();
    this.el = document.createElement('div');
    this.el.className = `${DOCK} hidden`;
    this.el.dataset.ref = 'point-input';
    // The chip is pinned to the bottom of the viewport, so the dropdown and
    // the error stack *above* it: laid out below they would grow downward off
    // screen, and with the bottom edge anchored they would shove the fields
    // upward every time a suggestion appeared.
    this.el.innerHTML = `
      <div class="mb-1 bg-red-500/90 text-white text-xs rounded-md px-2 py-1 shadow-lg hidden point-error"></div>
      <div class="mb-1 panel-bg border border-base-content/10 rounded-md shadow-lg max-h-[150px] overflow-y-auto hidden point-dropdown"></div>
      <div class="point-wrapper flex items-center gap-1.5 panel-bg border border-base-content/10 rounded-md px-2 py-1 comfortable:h-11 comfortable:py-0 shadow-lg">
        <span class="text-xs text-base-content/50 select-none point-label-x">X</span>
        <input type="text" class="${FIELD_CLASS} point-input-x" />
        <span class="text-xs text-base-content/50 select-none tablet:order-2 point-label-y">Y</span>
        <input type="text" class="${FIELD_CLASS} tablet:order-2 point-input-y" />
        <span class="tooltip tooltip-top point-tip inline-flex items-center shrink-0 hidden tablet:hidden tablet:order-2 point-param-wrap"
          data-tip="Declare as a parameter">
          <button type="button" tabindex="-1"
            class="w-5 h-5 rounded text-xs font-mono font-semibold border cursor-pointer select-none point-param-btn">P</button>
        </span>
      </div>
    `;

    bottomRightRow(container).appendChild(this.el);

    // The pill is one of the chips of the status row, and 44 px tall under
    // the comfortable density as they are (`comfortable:h-11` above): its
    // fields and buttons are 44 px there too and fill it from edge to edge,
    // where a pill that kept its padding around them stood 10 px over the
    // row, into the readout above it.
    this.wrapperEl = this.el.querySelector('.point-wrapper')!;
    this.dropdown = this.el.querySelector('.point-dropdown')!;
    this.errorEl = this.el.querySelector('.point-error')!;
    this.paramBtn = this.el.querySelector('.point-param-btn')!;
    this.paramWrap = this.el.querySelector('.point-param-wrap')!;

    this.axes.x.input = this.el.querySelector('.point-input-x')!;
    this.axes.x.labelEl = this.el.querySelector('.point-label-x')!;
    this.axes.y.input = this.el.querySelector('.point-input-y')!;
    this.axes.y.labelEl = this.el.querySelector('.point-label-y')!;

    // mousedown would blur the focused field; toggle without stealing focus.
    // The flip re-chips the new-variable offer (P or V) in the open dropdown.
    this.paramBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.paramMode = !this.paramMode;
      this.renderParamButton();
      this.renderDropdown();
    });

    for (const id of ['x', 'y'] as AxisId[]) {
      this.bindAxis(id);
      setEntryAttributes(this.axes[id].input);
    }

    // Typing a key is how a keyboard opens the pill; a finger and a pen get
    // the key as a button, at the head of the pill — the least it takes to
    // say that the readout can be typed into. It does what Tab does there:
    // X takes the focus with the live value selected.
    this.openBtn = createEntryButton('open', 'Type the coordinates', () => this.focusAxis('x'));
    this.cancelBtn = createEntryButton('cancel', 'Cancel (Escape)', () => {
      sendEscape(this.axes[this.activeField ?? 'x'].input);
    });
    this.confirmBtn = createEntryButton('confirm', 'Confirm (Enter)', () => this.confirmFrom(this.activeField ?? 'x'));
    this.wrapperEl.prepend(this.openBtn);
    this.wrapperEl.append(this.cancelBtn, this.confirmBtn);
    // After the Y field, which is second so that P can stand between the two (renderParamButton).
    for (const button of [this.cancelBtn, this.confirmBtn]) {
      button.classList.add('tablet:order-2');
    }
    this.syncPointerKind();

    this.dropdown.addEventListener('mousedown', (e) => e.stopPropagation());

    // A dialog opening or closing while the pill is up moves the sheet edge
    // the pill docks above (phone layout) — re-measure.
    this.unsubscribeChrome = viewportChrome.subscribe(() => this.syncDock());
  }

  /**
   * On the phone layout an open dialog is a full-width bottom sheet
   * (DIALOG_DOCK_CLASS) sharing the pill's bottom-of-viewport dock — lift the
   * pill just above the tallest open sheet. From `sm:` up (Tailwind's 40rem)
   * dialogs float top-right, clear of the pill, and the inline style resets so
   * the pill sits back on the row's baseline.
   */
  private syncDock(): void {
    let lift = 0;
    // jsdom has no matchMedia — treat a missing implementation as the
    // desktop layout (no lift).
    if (!(window.matchMedia?.('(min-width: 40rem)').matches ?? true)) {
      const containerBottom = this.container.getBoundingClientRect().bottom;
      for (const dialog of viewportChrome.openDialogElements) {
        const rect = dialog.getBoundingClientRect();
        if (rect.height > 0) {
          lift = Math.max(lift, containerBottom - rect.top);
        }
      }
    }
    // A field being typed into by a finger or a pen sits where the on-screen
    // keyboard comes up: above whatever of the container it covers.
    if (keyboardless() && this.fieldHasFocus()) {
      lift = Math.max(lift, coveredBottom(this.container.getBoundingClientRect()));
    }
    this.el.style.bottom = lift > 0 ? `${Math.round(lift) + 8}px` : '';
  }

  private fieldHasFocus(): boolean {
    const focused = document.activeElement;
    return focused === this.axes.x.input || focused === this.axes.y.input;
  }

  /**
   * The buttons and the fields' size for the pointer in use. A mouse sees
   * the pill it has always seen.
   */
  private syncPointerKind(): void {
    const touch = keyboardless();
    for (const id of ['x', 'y'] as AxisId[]) {
      sizeEntryField(this.axes[id].input, touch, 'w-14', 'w-20');
    }
    sizeEntryToggle(this.paramBtn, touch);
    sizeSuggestionRows(this.dropdown, touch);
    this.renderParamButton();
    this.renderActions();
  }

  /**
   * Which buttons a finger or a pen is shown: the opener while the pill is a
   * live readout, confirm and cancel once it holds the focus or a typed or
   * pinned axis — the two states Escape tells apart.
   */
  private renderActions(): void {
    const touch = keyboardless();
    const editing = this.activeField !== null || this.hasInput;
    this.openBtn.classList.toggle('hidden', !touch || editing);
    this.cancelBtn.classList.toggle('hidden', !touch || !editing);
    this.confirmBtn.classList.toggle('hidden', !touch || !editing);
    // With its buttons the pill is the widest thing in the status row, 50 px
    // more while typed into. Said on the pill, for styles.css to make room by
    // where the scene is narrow ("The status row in tablet mode").
    if (this.visible && touch) {
      this.el.dataset.byHand = editing ? 'typing' : 'readout';
    } else {
      delete this.el.dataset.byHand;
    }
    // What the keyboard's own Enter key will do, as its label. Of the field in
    // use it says what it will do once something is typed: a label that
    // changes at the first character has Android start its keyboard afresh,
    // and Gboard go from the digits back to the letters under the finger.
    for (const id of ['x', 'y'] as AxisId[]) {
      const axis = this.axes[id];
      const other = this.axes[id === 'x' ? 'y' : 'x'];
      const advances = (this.activeField === id || axis.userIsTyping || axis.isPinned) && !other.isPinned;
      axis.input.setAttribute('enterkeyhint', advances ? 'next' : 'done');
    }
  }

  /** Follow, while shown and only then, the kind of pointer in use (both
   * ways) and the area the on-screen keyboard leaves visible. */
  private listenWhileShown(): void {
    if (this.stopListening.length > 0) {
      return;
    }
    this.stopListening.push(onPointerKindChange(() => {
      this.syncPointerKind();
      this.syncDock();
    }));
    this.stopListening.push(watchVisibleBounds(() => this.syncDock()));
  }

  private stopListeningWhileHidden(): void {
    for (const stop of this.stopListening.splice(0)) {
      stop();
    }
  }

  // ---------------------------------------------------------------- lifecycle

  /** Release the viewport-chrome subscription and remove the pill. */
  destroy(): void {
    this.unsubscribeChrome();
    this.stopListeningWhileHidden();
    this.el.remove();
  }

  show(opts: PointInputOptions): void {
    this.onCommit = opts.onCommit;
    this.variables = opts.variables;
    this.numericOnly = opts.numericOnly ?? false;
    this.visible = true;
    this.activeField = null;
    this.paramMode = false;
    this.selectedIndex = -1;
    this.axes.x.reset();
    this.axes.y.reset();
    this.el.classList.remove('hidden');
    this.listenWhileShown();
    this.syncPointerKind();
    this.syncDock();
    this.updateValue(opts.value);
    this.clearInlineError();
    this.renderChrome();
    if (opts.autoFocus) {
      this.focusAxis('x');
    }
  }

  /**
   * The variables the dropdown offers, refreshed while the pill is open —
   * the tool's scope read lands after the pill was shown when it queued
   * behind a recompute, and a name typed meanwhile has to complete.
   */
  setVariables(variables: VariableInfo[]): void {
    this.variables = variables;
    if (this.visible) {
      this.updateParamAvailability();
      this.filterAndRender();
    }
  }

  hide(): void {
    if (!this.visible) {
      return;
    }
    this.visible = false;
    this.activeField = null;
    this.stopListeningWhileHidden();
    this.el.classList.add('hidden');
    delete this.el.dataset.byHand;
    this.dropdown.classList.add('hidden');
    this.clearInlineError();
    this.onCommit = null;
    this.axes.x.input.blur();
    this.axes.y.input.blur();
  }

  get isVisible(): boolean {
    return this.visible;
  }

  /** True once a field has focus — the pill is taking keystrokes. */
  get isFocused(): boolean {
    return this.activeField !== null;
  }

  /** True when any axis is pinned or being typed. */
  get hasInput(): boolean {
    return this.axes.x.isPinned || this.axes.y.isPinned
      || this.axes.x.userIsTyping || this.axes.y.userIsTyping;
  }

  containsElement(el: EventTarget | null): boolean {
    return el instanceof Node && this.el.contains(el);
  }

  // ------------------------------------------------------------------ updates

  /** The live snapped cursor position; fills every field not pinned or typed. */
  updateValue(point: [number, number]): void {
    if (!this.visible) {
      return;
    }
    this.live = point;
    for (const id of ['x', 'y'] as AxisId[]) {
      const axis = this.axes[id];
      const shown = this.displayValue(id, point);
      axis.seedValue = String(shown);
      if (axis.isPinned || axis.userIsTyping) {
        continue;
      }
      axis.input.value = axis.seedValue;
      // A focused-but-untyped field tracks the cursor, so keep it selected —
      // the first keystroke then replaces the live value rather than appending.
      if (this.activeField === id) {
        axis.selection.selectAll();
      }
    }
    this.updateParamAvailability();
  }

  /**
   * The point's existing source expressions, seeded once the code read behind
   * a double-click resolves. Text only: each axis keeps the numeric seed it
   * opened with, so naming an axis declares the number rather than a copy of
   * the expression — matching `ExpressionInput.seedExpression`.
   */
  seedExpressions(x: string, y: string): void {
    if (!this.visible) {
      return;
    }
    for (const [id, text] of [['x', x], ['y', y]] as [AxisId, string][]) {
      const axis = this.axes[id];
      if (axis.userIsTyping || axis.isPinned) {
        continue;
      }
      axis.input.value = text;
    }
    this.updateParamAvailability();
  }

  // ------------------------------------------------------------------ trigger

  /**
   * A window-level keystroke arriving while the pill shows a live readout.
   * Digits, `-` and `.` open the X field seeded with that character; Tab opens
   * it with the live value selected. Returns true when the key was consumed.
   */
  handleTriggerKey(e: KeyboardEvent): boolean {
    if (!this.visible || this.activeField !== null || e.repeat) {
      return false;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) {
      return false;
    }
    // Another field already owns the keystroke (the text tool's panel is open
    // for the whole time its tool is armed).
    if (!this.containsElement(e.target) && isEditableTarget(e.target)) {
      return false;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      this.focusAxis('x');
      return true;
    }
    if (e.key.length !== 1 || NON_TRIGGER_KEYS.has(e.key)) {
      return false;
    }
    e.preventDefault();
    this.focusAxis('x');
    const axis = this.axes.x;
    axis.selection.release();
    axis.input.value = e.key;
    axis.userIsTyping = true;
    this.updateParamAvailability();
    this.filterAndRender();
    return true;
  }

  /**
   * Escape semantics: the first press drops typing and locks, returning the
   * pill to a live readout; a second press hides it. Returns true when the
   * press was consumed, so the tool only cancels itself once the pill is clean.
   */
  handleEscape(): boolean {
    if (!this.visible) {
      return false;
    }
    if (!this.hasInput && this.activeField === null) {
      return false;
    }
    this.axes.x.reset();
    this.axes.y.reset();
    this.activeField = null;
    this.axes.x.input.blur();
    this.axes.y.input.blur();
    this.clearInlineError();
    this.updateValue(this.live);
    this.renderChrome();
    return true;
  }

  // ------------------------------------------------------------------ resolve

  /** The pinned axes' resolved values, for drawing the guide lines. */
  getLocks(): { x: number | null; y: number | null } {
    const resolve = (id: AxisId): number | null => {
      const axis = this.axes[id];
      if (!axis.isPinned || axis.lockedValue === null) {
        return null;
      }
      return axis.lockedValue;
    };
    return { x: resolve('x'), y: resolve('y') };
  }

  /**
   * The point a click should place: each pinned axis contributes its typed
   * expression, each free axis the live cursor value. Never rounds a typed
   * value — only the cursor-derived ones.
   */
  resolvePick(live: [number, number]): PointCommit {
    const { x, y } = this.axes;
    const newVariables = [x.newVariable, y.newVariable].filter(
      (v): v is NewVariable => v !== null,
    );
    const typed = x.isPinned || y.isPinned;

    const xVal = x.lockedValue ?? round2(live[0]);
    const yVal = y.lockedValue ?? round2(live[1]);
    return {
      value: [xVal, yVal],
      xExpr: x.locked ?? String(round2(live[0])),
      yExpr: y.locked ?? String(round2(live[1])),
      newVariables,
      typed,
    };
  }

  // --------------------------------------------------------------------- wiring

  private bindAxis(id: AxisId): void {
    const axis = this.axes[id];
    axis.selection = new ValueSelection(axis.input);

    axis.input.addEventListener('keydown', (e) => {
      // Escape and the bare modifiers stay on their way to the tool: the
      // former cancels, the latter drive ortho/tangent overrides that must
      // keep working while a coordinate is being typed.
      if (e.key !== 'Escape' && !NON_TRIGGER_KEYS.has(e.key)) {
        e.stopPropagation();
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.moveSelection(1);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        this.moveSelection(-1);
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        // An open dropdown contributes its highlighted suggestion first, then
        // Tab pins and advances. ExpressionInput's Tab only fills, but a
        // two-field pill needs it to move between axes — and filling without
        // advancing would leave Tab unable to ever pin a variable-named axis.
        if (this.selectedIndex >= 0 && this.selectedIndex < this.filteredVars.length) {
          this.applyVariableName(id, this.filteredVars[this.selectedIndex].name);
          axis.userIsTyping = true;
          this.selectedIndex = -1;
          this.renderDropdown();
        }
        if (this.pin(id)) {
          this.focusAxis(id === 'x' ? 'y' : 'x');
        }
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        this.confirmFrom(id);
        return;
      }
      if (e.key === ' ' && this.onSpaceOverride) {
        e.preventDefault();
        this.onSpaceOverride();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        this.handleEscape();
        return;
      }
    });

    axis.input.addEventListener('input', () => {
      // An emptied field resumes live updates from the cursor.
      axis.userIsTyping = axis.input.value.length > 0;
      if (!axis.userIsTyping) {
        axis.locked = null;
        axis.lockedValue = null;
        axis.newVariable = null;
      }
      if (this.errorVisible) {
        this.clearInlineError();
      }
      this.updateParamAvailability();
      this.filterAndRender();
      this.renderChrome();
    });

    axis.input.addEventListener('focus', () => {
      // A finger or a pen moves between the axes by tapping the other field,
      // where a keyboard presses Tab — and Tab pins the axis it leaves. So
      // does the tap: left typed but unpinned, the first axis would take the
      // focus back at the next Enter instead of the point being committed. As
      // with Tab, a value that does not classify keeps the focus and shows why.
      const otherId = id === 'x' ? 'y' : 'x';
      const other = this.axes[otherId];
      if (keyboardless() && other.userIsTyping && !other.isPinned && !this.pin(otherId)) {
        this.focusAxis(otherId);
        return;
      }
      this.activeField = id;
      // P answers for the field typed into, not for the one just left.
      this.updateParamAvailability();
      this.filterAndRender();
      this.renderChrome();
      if (keyboardless()) {
        this.syncDock();
      }
    });

    // The keyboard goes away with the focus: the pill comes back down.
    axis.input.addEventListener('blur', () => {
      // The window's own blur leaves the field the active element, and in use.
      if (document.activeElement !== axis.input) {
        axis.selection.release();
      }
      if (keyboardless()) {
        this.syncDock();
      }
    });

    axis.input.addEventListener('mousedown', (e) => e.stopPropagation());
    axis.input.addEventListener('mouseup', (e) => e.stopPropagation());
    axis.input.addEventListener('click', (e) => e.stopPropagation());
  }

  private focusAxis(id: AxisId): void {
    this.activeField = id;
    const axis = this.axes[id];
    axis.input.focus();
    axis.selection.selectAll();
    this.renderChrome();
  }

  /**
   * Pin an axis to whatever it currently holds. Returns false (and shows the
   * error) when the text does not classify — the field keeps focus.
   */
  private pin(id: AxisId): boolean {
    const axis = this.axes[id];
    // An untouched field is only mirroring the cursor, so leave it free for
    // the mouse to keep driving. Only a typed (or already pinned) axis pins.
    if (!axis.userIsTyping && !axis.isPinned) {
      return true;
    }

    const raw = axis.input.value.trim();
    if (!raw) {
      return true;
    }

    const asParam = this.paramMode && this.paramAvailable;
    const classified = classifyCommit(raw, this.variables, axis.seedValue, this.numericOnly, asParam);
    if (classified.kind === 'error') {
      this.showInlineError(classified.message);
      return false;
    }

    if (classified.kind === 'declare') {
      axis.locked = classified.expression;
      axis.newVariable = { name: classified.name, initializer: classified.initializer };
    } else {
      axis.locked = classified.expression;
      axis.newVariable = null;
    }
    axis.lockedValue = resolveExpressionValue(axis.locked, this.variables, axis.newVariable);
    axis.userIsTyping = false;
    this.selectedIndex = -1;
    this.renderDropdown();
    this.renderChrome();
    return true;
  }

  /** What Enter does in the field of `id`, and the confirm button with it:
   * take the highlighted suggestion, if any, then {@link commitFrom}. */
  private confirmFrom(id: AxisId): void {
    if (this.selectedIndex >= 0 && this.selectedIndex < this.filteredVars.length) {
      this.applyVariableName(id, this.filteredVars[this.selectedIndex].name);
    }
    this.commitFrom(id);
  }

  /**
   * Enter pins the active axis; once both are pinned the point is committed.
   * Pinning only one leaves the other on the cursor, so the user can slide
   * along the locked axis and click.
   */
  private commitFrom(id: AxisId): void {
    if (!this.pin(id)) {
      return;
    }

    // One axis pinned leaves the other on the cursor, so the user can slide
    // along the locked axis and click. Neither pinned — both fields left as
    // the live readout — means "place here", the same as a click.
    const other = id === 'x' ? 'y' : 'x';
    if (this.axes[id].isPinned && !this.axes[other].isPinned) {
      this.focusAxis(other);
      return;
    }

    const result = this.resolvePick(this.live);
    const handler = this.onCommit;
    this.hide();
    handler?.(result);
  }

  // ------------------------------------------------------------------ display

  /** What an axis shows for a live cursor position. */
  private displayValue(id: AxisId, point: [number, number]): number {
    return round2(point[id === 'x' ? 0 : 1]);
  }

  private renderChrome(): void {
    for (const id of ['x', 'y'] as AxisId[]) {
      const axis = this.axes[id];
      axis.input.classList.toggle('text-primary', axis.isPinned);
      axis.input.classList.toggle('font-semibold', axis.isPinned);
      axis.labelEl.classList.toggle('text-primary/70', axis.isPinned);
      axis.labelEl.classList.toggle('text-base-content/50', !axis.isPinned);
    }

    this.renderParamButton();
    this.renderActions();
  }

  /** The P toggle rides whichever field would declare a new variable, unless
   * the dropdown matches its bare name ({@link renderParamButton}). */
  private updateParamAvailability(): void {
    const active = this.activeField ? this.axes[this.activeField] : null;
    this.paramAvailable = !this.numericOnly && active !== null
      && declaredVariableName(active.input.value.trim(), this.variables, active.seedValue) !== null;
    this.renderParamButton();
  }

  private renderParamButton(): void {
    // Hidden, not unavailable, while a bare name matches: committing the
    // new-variable offer still declares by the pill's toggle.
    const field = this.activeField ? this.axes[this.activeField].input : null;
    const shown = this.paramAvailable
      && !(field && suggestsExistingName(field.value, this.filteredVars));
    this.paramWrap.classList.toggle('hidden', !shown);
    // What hides it: a plain `hidden` loses to the wrap's `inline-flex`, which
    // the stylesheet lists after it, so at the compact density P has always
    // been there, whether it could be used or not.
    this.paramWrap.classList.toggle('tablet:hidden', !shown);
    // At the end of the field it is for, in the room that field kept for it.
    this.paramWrap.classList.toggle('tablet:order-1', this.activeField === 'x');
    this.paramWrap.classList.toggle('tablet:order-2', this.activeField !== 'x');
    this.renderParamRoom(shown);
    const active = this.paramMode;
    this.paramBtn.classList.toggle('bg-primary/20', active);
    this.paramBtn.classList.toggle('text-primary', active);
    this.paramBtn.classList.toggle('border-primary/40', active);
    this.paramBtn.classList.toggle('text-base-content/40', !active);
    this.paramBtn.classList.toggle('border-base-content/20', !active);
  }

  /** Keep the room P would take in the field typed into while it is not `shown` ({@link PARAM_ROOM}). */
  private renderParamRoom(shown: boolean): void {
    const touch = keyboardless();
    for (const id of ['x', 'y'] as AxisId[]) {
      const kept = !shown && !this.numericOnly && this.activeField === id;
      const { classList } = this.axes[id].input;
      classList.remove(...PARAM_ROOM.touch, ...PARAM_ROOM.mouse);
      if (kept) {
        classList.add(...PARAM_ROOM[touch ? 'touch' : 'mouse']);
      }
    }
  }

  private showInlineError(msg: string): void {
    this.errorVisible = true;
    this.errorEl.textContent = msg;
    this.errorEl.classList.remove('hidden');
    this.wrapperEl.classList.add('border-red-500/70');
    this.wrapperEl.classList.remove('border-base-content/10');
  }

  private clearInlineError(): void {
    if (!this.errorVisible) {
      this.errorEl.classList.add('hidden');
      return;
    }
    this.errorVisible = false;
    this.errorEl.classList.add('hidden');
    this.errorEl.textContent = '';
    this.wrapperEl.classList.remove('border-red-500/70');
    this.wrapperEl.classList.add('border-base-content/10');
  }

  // ----------------------------------------------------------------- dropdown

  private moveSelection(delta: number): void {
    if (this.filteredVars.length === 0) {
      return;
    }
    this.selectedIndex += delta;
    if (this.selectedIndex < 0) {
      this.selectedIndex = this.filteredVars.length - 1;
    } else if (this.selectedIndex >= this.filteredVars.length) {
      this.selectedIndex = 0;
    }
    this.renderDropdown();
  }

  private applyVariableName(id: AxisId, name: string): void {
    const axis = this.axes[id];
    axis.selection.release();
    axis.input.value = applyVariableName(axis.input.value, name);
  }

  private filterAndRender(): void {
    const id = this.activeField;
    const axis = id ? this.axes[id] : null;
    const query = axis && axis.userIsTyping && !this.numericOnly
      ? trailingIdentifier(axis.input.value)
      : null;
    if (!query || !axis) {
      this.filteredVars = [];
      this.selectedIndex = -1;
    } else {
      this.filteredVars = filterSuggestions(query, this.variables, axis.input.value, axis.seedValue);
      this.selectedIndex = this.filteredVars.length > 0 ? 0 : -1;
    }
    this.renderDropdown();
    // The toggle's visibility reads the list just drawn.
    this.renderParamButton();
  }

  private renderDropdown(): void {
    if (this.filteredVars.length === 0) {
      this.dropdown.classList.add('hidden');
      return;
    }
    this.dropdown.classList.remove('hidden');
    // Sit under whichever field is being typed into.
    const active = this.activeField ? this.axes[this.activeField].input : null;
    this.dropdown.style.marginLeft = active ? `${active.offsetLeft}px` : '0px';
    const newAsParam = this.paramMode && this.paramAvailable;
    this.dropdown.innerHTML = this.filteredVars
      .map((v, i) => suggestionItemHtml(v, i, i === this.selectedIndex, newAsParam))
      .join('');
    sizeSuggestionRows(this.dropdown, keyboardless());

    this.dropdown.querySelectorAll('[data-idx]').forEach((item) => {
      item.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const id = this.activeField;
        if (!id) {
          return;
        }
        const idx = parseInt((item as HTMLElement).dataset.idx!, 10);
        this.applyVariableName(id, this.filteredVars[idx].name);
        if (pointerKindOf(e) !== 'mouse') {
          // A tap takes the suggestion and no more: the name goes into the
          // field, which stays open for the rest of the expression, and the
          // confirm button pins it. (The mouse's click pins at once; it has
          // Tab and the arrows for the name alone.)
          const axis = this.axes[id];
          axis.userIsTyping = true;
          axis.input.focus();
          this.filterAndRender();
          this.renderChrome();
          return;
        }
        this.selectedIndex = -1;
        this.commitFrom(id);
      });
    });

    if (this.selectedIndex >= 0) {
      const activeEl = this.dropdown.children[this.selectedIndex] as HTMLElement;
      if (activeEl) {
        activeEl.scrollIntoView({ block: 'nearest' });
      }
    }
  }
}
