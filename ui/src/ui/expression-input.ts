import {
  applyVariableName, classifyCommit, declaredVariableName, filterSuggestions,
  suggestionItemHtml, suggestsExistingName, trailingIdentifier, ParamDeclareMode, Suggestion,
  VariableInfo,
} from './expression-core';
import { isEditableTarget } from '../editable-target';
import { onPointerKindChange, pointerKindOf } from '../input/pointer-kind';
import {
  createEntryButton, FloatingEntryPlacement, keyboardless, sendEscape, setEntryAttributes,
  sizeEntryField, sizeEntryToggle, sizeSuggestionRows, watchVisibleBounds,
} from './value-entry-touch';
import { KeypadEntry } from './value-keypad';

export type { VariableInfo };

/**
 * Why a value input opens, which decides one thing only: whether it takes the
 * focus where there is no keyboard to type on (see
 * {@link ExpressionInputOptions.intent}).
 */
export type ValueEntryIntent = 'readout' | 'edit';

export type CommitResult = {
  expression: string;
  newVariable?: { name: string; initializer: string };
};

export type ExpressionInputOptions = {
  label: string;
  /** The field's opening value — a plain number; it seeds any new variable
   * declared over it. An existing source expression is shown with
   * `seedExpression` instead. */
  value: string;
  clientX: number;
  clientY: number;
  /**
   * Center the field ON the point instead of floating it up and right of
   * it. A dimension placed as it is drawn opens its value input exactly
   * where its value will be written; an input following the cursor has to
   * stay clear of it.
   */
  centered?: boolean;
  /**
   * `'readout'`: the input shows a value that follows what is being drawn or
   * dragged, and typing over it is an option. `'edit'`: the user asked to
   * type this value (a double-click on a dimension, an "edit value" action).
   *
   * Read only while the pointer in use is a finger or a pen. An edit takes
   * the focus there and opens the on-screen numpad; a readout does neither —
   * it is tapped to be edited. Omitted counts as `'readout'`: most inputs are
   * opened by a pointer on its way somewhere else, and an edit left unmarked
   * costs one tap where a readout left unmarked would put a numpad over the
   * drawing. With a mouse the field takes the focus however it was opened, as
   * it always has.
   */
  intent?: ValueEntryIntent;
  variables: VariableInfo[];
  onCommit: (result: CommitResult) => void;
  /** Fired once when the input hides, whatever closed it (commit, Escape
   * inside the field, or an external hide()) — for cleanup the host draws
   * alongside the input, like the dimension preview line. */
  onHide?: () => void;
  numericOnly?: boolean;
  /** Declarations disabled; the committed text must evaluate to a finite
   * number (arithmetic over `variables`). The host writes numbers, not
   * source expressions. */
  arithmeticOnly?: boolean;
  /** Host-side commit gate: return an error message to refuse the value
   * (shown inline, input stays open), null to accept. Runs on the
   * expression a commit would emit; declarations gate their initializer. */
  validate?: (expression: string) => string | null;
};

export class ExpressionInput {
  private el: HTMLDivElement;
  /** The panel: the field's row, and the numpad under it. */
  private wrapperEl: HTMLDivElement;
  /** The suggestions and the error line, which hang below the panel (see {@link settleHanging}). */
  private hangingEl: HTMLDivElement;
  private input: HTMLInputElement;
  private label: HTMLSpanElement;
  private dropdown: HTMLDivElement;
  private errorEl: HTMLDivElement;
  private paramBtn: HTMLButtonElement;
  /** Enter and Escape as buttons, shown while a finger or a pen is the pointer in use. */
  private confirmBtn: HTMLButtonElement;
  private cancelBtn: HTMLButtonElement;
  private placement: FloatingEntryPlacement;
  /** The on-screen numpad, and whether it or the device's keyboard types. */
  private keypad: KeypadEntry;
  /** What the input listens to only while it is open (see {@link listenWhileOpen}). */
  private stopListening: (() => void)[] = [];
  /** Whether the value would declare a variable — the P toggle shows then,
   * unless the dropdown matches the bare name. Its on/off state is the
   * session's ({@link ParamDeclareMode}), not the input's. */
  private paramAvailable = false;
  private onCommit: ((result: CommitResult) => void) | null = null;
  private onHide: (() => void) | null = null;
  private visible = false;
  private userIsTyping = false;
  private variables: VariableInfo[] = [];
  private filteredVars: Suggestion[] = [];
  private selectedIndex = -1;
  /** The last plain-number text the field held — a new variable's initializer.
   * Never an expression: see `seedExpression`. */
  private seedValue = '';
  /** The statement's existing source expression, once seeded — committed
   * unchanged it is what the file already says, never a declaration. */
  private seededExpression: string | null = null;
  private errorVisible = false;
  private numericOnly = false;
  private arithmeticOnly = false;
  private centered = false;
  private validate: ((expression: string) => string | null) | null = null;

  onSpaceOverride: (() => void) | null = null;

  constructor(container: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'absolute z-[1000] pointer-events-auto hidden';
    this.el.innerHTML = `
      <div class="expression-wrapper panel-bg border border-base-content/10 rounded-md shadow-lg">
        <div class="expression-row flex items-center gap-1.5 px-2 py-1">
          <span class="text-xs text-base-content/50 select-none expression-label"></span>
          <input type="text" class="border-none outline-none text-base-content font-mono expression-input" />
          <button type="button" tabindex="-1" title="Declare as parameter — param()"
            class="hidden shrink-0 w-5 h-5 comfortable:size-8 rounded text-xs font-mono font-semibold border cursor-pointer select-none expression-param-btn"></button>
        </div>
      </div>
      <div class="expression-hanging">
        <div class="mt-1 panel-bg border border-base-content/10 rounded-md shadow-lg max-h-[150px] overflow-y-auto hidden expression-dropdown"></div>
        <div class="mt-1 bg-red-500/90 text-white text-xs rounded-md px-2 py-1 shadow-lg hidden expression-error"></div>
      </div>
    `;
    container.appendChild(this.el);

    this.wrapperEl = this.el.querySelector('.expression-wrapper')!;
    this.hangingEl = this.el.querySelector('.expression-hanging')!;
    this.input = this.el.querySelector('.expression-input')!;
    this.label = this.el.querySelector('.expression-label')!;
    this.dropdown = this.el.querySelector('.expression-dropdown')!;
    this.errorEl = this.el.querySelector('.expression-error')!;
    this.paramBtn = this.el.querySelector('.expression-param-btn')!;
    this.paramBtn.textContent = 'P';
    this.renderParamButton();

    setEntryAttributes(this.input);
    this.cancelBtn = createEntryButton('cancel', 'Cancel (Escape)', () => sendEscape(this.input));
    this.confirmBtn = createEntryButton('confirm', 'Confirm (Enter)', () => this.confirm());
    const row = this.el.querySelector<HTMLElement>('.expression-row')!;
    this.placement = new FloatingEntryPlacement(this.el, this.wrapperEl);
    this.keypad = new KeypadEntry({
      input: this.input,
      panel: this.wrapperEl,
      row,
      placement: this.placement,
      isTyping: () => this.userIsTyping,
      onChange: () => this.settleHanging(),
    });
    row.append(this.cancelBtn, this.confirmBtn);
    this.syncPointerKind();

    // mousedown would blur the input; toggle without stealing focus. The flip
    // is remembered for every expression input that opens after this one,
    // and re-chips the new-variable offer (P or V) in the open dropdown.
    this.paramBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      ParamDeclareMode.toggle();
      this.renderParamButton();
      this.renderDropdown();
    });

    this.input.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') {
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
        this.fillSelected();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        this.confirm();
        return;
      }
      if (e.key === ' ' && this.onSpaceOverride) {
        e.preventDefault();
        this.onSpaceOverride();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        this.userIsTyping = false;
        this.input.blur();
        this.hide();
        return;
      }
    });

    this.input.addEventListener('input', () => {
      // An emptied field resumes live value updates from the mouse.
      this.userIsTyping = this.input.value.length > 0;
      if (this.errorVisible) {
        this.clearInlineError();
      }
      this.updateParamAvailability();
      this.filterAndRender();
    });

    this.input.addEventListener('focus', () => {
      this.filterAndRender();
    });

    this.input.addEventListener('mousedown', (e) => e.stopPropagation());
    this.input.addEventListener('mouseup', (e) => e.stopPropagation());
    this.input.addEventListener('click', (e) => e.stopPropagation());
    this.dropdown.addEventListener('mousedown', (e) => e.stopPropagation());
  }

  show(opts: ExpressionInputOptions): void {
    // Re-opening over a visible input is a re-target — run the old cycle's
    // cleanup before the new one begins.
    if (this.visible && this.onHide) {
      const cb = this.onHide;
      this.onHide = null;
      cb();
    }
    this.label.textContent = opts.label;
    this.onCommit = opts.onCommit;
    this.onHide = opts.onHide ?? null;
    this.variables = opts.variables;
    this.numericOnly = opts.numericOnly ?? false;
    this.arithmeticOnly = opts.arithmeticOnly ?? false;
    this.validate = opts.validate ?? null;
    this.centered = opts.centered ?? false;
    this.visible = true;
    this.userIsTyping = false;
    this.selectedIndex = -1;
    this.seedValue = opts.value;
    this.seededExpression = null;
    this.el.classList.remove('hidden');
    this.listenWhileOpen();
    // Sized for the pointer in use, the numpad with it, before it is measured
    // and placed. A field of numbers only offers no keyboard: a name is
    // refused there, and whatever follows the number is dropped.
    this.keypad.start({ edit: opts.intent === 'edit', keyboard: !this.numericOnly });
    this.syncPointerKind();
    this.placement.place(opts.clientX, opts.clientY, { centered: this.centered, fresh: true });
    this.input.value = opts.value;
    if (!keyboardless() || opts.intent === 'edit') {
      this.input.focus();
      this.keypad.selection.selectAll();
    } else if (document.activeElement === this.input) {
      // A re-target of a field the user is already in: it keeps the focus it
      // was given by a tap, and the numpad with it.
      this.keypad.selection.selectAll();
    }
    this.clearInlineError();
    this.updateParamAvailability();
    this.filterAndRender();
  }

  hide(): void {
    if (!this.visible) {
      return;
    }
    this.visible = false;
    this.userIsTyping = false;
    for (const stop of this.stopListening.splice(0)) {
      stop();
    }
    this.keypad.stop();
    this.placement.reset();
    this.el.classList.add('hidden');
    this.dropdown.classList.add('hidden');
    this.clearInlineError();
    this.onCommit = null;
    this.validate = null;
    this.input.blur();
    const cb = this.onHide;
    this.onHide = null;
    cb?.();
  }

  get isVisible(): boolean {
    return this.visible;
  }

  /** True once the user typed into the field — live refreshes (re-targets,
   * per-render value updates) must not clobber typed text. */
  get isTyping(): boolean {
    return this.userIsTyping;
  }

  containsElement(el: EventTarget | null): boolean {
    return el instanceof Node && this.el.contains(el);
  }

  /**
   * Whether the press `e`, made outside the input, must leave it open: it
   * holds a typed value, and the press is a finger's or a pen's.
   *
   * Without a keyboard a typed value is answered by the input's own two
   * buttons, never by a tap somewhere else. A tap that discarded it would
   * lose what was typed to a palm or a missed button; one that committed it
   * would write a half-typed number into the model. So an owner that
   * dismisses the input on an outside press asks this first, and leaves it
   * be when the answer is true. Always false for a mouse, whose click away
   * dismisses as it always has.
   */
  keepsTypedValueOn(e: Event | null | undefined): boolean {
    return this.visible && this.userIsTyping && pointerKindOf(e) !== 'mouse';
  }

  /** The geometry's live value while drawing or dragging — fills the field and
   * seeds the initializer a new variable would be declared with. */
  updateValue(value: number): void {
    if (!this.visible) {
      return;
    }
    const str = String(Math.round(value * 100) / 100);
    this.seedValue = str;
    if (this.userIsTyping) {
      // Keep the typed text, but the new-variable suggestion tracks the live value.
      this.filterAndRender(true);
      return;
    }
    this.input.value = str;
    this.selectValue();
    this.updateParamAvailability();
  }

  /**
   * The dimension's existing source expression, seeded once the code read
   * resolves behind a double-click. Text only: the seed keeps the numeric
   * value the field opened with, so naming this dimension declares the number
   * rather than a copy of the expression — a `param()` lands at the top of the
   * part body, above anything the expression could reference.
   */
  seedExpression(expression: string): void {
    if (!this.visible || this.userIsTyping) {
      return;
    }
    this.seededExpression = expression;
    this.input.value = expression;
    this.selectValue();
    this.updateParamAvailability();
  }

  /**
   * The variables the dropdown offers, refreshed while the input is open —
   * the host's scope read lands after the double-click that opened it, and
   * a name declared moments ago has to count as known before a commit
   * classifies it.
   */
  setVariables(variables: VariableInfo[]): void {
    this.variables = variables;
    if (!this.visible) {
      return;
    }
    this.updateParamAvailability();
    this.filterAndRender(true);
  }

  /** Whether `raw` is the seeded source expression, committed as it stands. */
  private isUnchangedSource(raw: string): boolean {
    return this.seededExpression !== null && raw === this.seededExpression.trim();
  }

  /**
   * Follow the point (`clientX`, `clientY`). For a mouse: 16 px right of it
   * and 36 px above, or centred on it. For a finger or a pen: clear of the
   * contact point and of the hand, inside what the on-screen keyboard leaves
   * visible, and not at all while the field is being typed into
   * ({@link FloatingEntryPlacement}).
   */
  updatePosition(clientX: number, clientY: number): void {
    if (!this.visible) {
      return;
    }
    this.placement.place(clientX, clientY, {
      centered: this.centered,
      editing: this.userIsTyping || document.activeElement === this.input,
    });
  }

  /**
   * Select the value, for the next key to replace it. Not in a field a finger
   * or a pen has not tapped yet: a selection made from script can take the
   * focus with it (WebKit's has), and a readout nobody tapped is not in use.
   */
  private selectValue(): void {
    if (!keyboardless() || document.activeElement === this.input) {
      this.keypad.selection.selectAll();
    }
  }

  /**
   * The suggestions and the error line hang below the panel, and the editor
   * moves up for them where the bottom edge is near. Not while the numpad is
   * open: its keys would move from under the finger that is pressing them. It
   * holds still then, and they go above it when there is no room below.
   */
  private settleHanging(): void {
    this.setHangingAbove(false);
    if (this.keypad.numpadShown) {
      this.setHangingAbove(this.placement.hangsAbove(this.hangingEl.offsetHeight));
    } else {
      this.placement.keepInView();
    }
  }

  private setHangingAbove(above: boolean): void {
    for (const name of ['absolute', 'bottom-full', 'left-0', 'pb-1']) {
      this.hangingEl.classList.toggle(name, above);
    }
  }

  /**
   * The buttons, the numpad, the field's size and the rows' height for the
   * pointer in use. A mouse sees the input it has always seen.
   */
  private syncPointerKind(): void {
    const touch = keyboardless();
    this.cancelBtn.classList.toggle('hidden', !touch);
    this.confirmBtn.classList.toggle('hidden', !touch);
    sizeEntryField(this.input, touch, 'w-24', 'w-32');
    sizeEntryToggle(this.paramBtn, touch);
    sizeSuggestionRows(this.dropdown, touch);
    this.keypad.sync();
    // Up to a window's width with every button of the row showing, which a
    // narrow one does not have: the field gives way, never the buttons.
    this.el.classList.toggle('max-w-[calc(100%-1rem)]', touch);
    this.label.classList.toggle('whitespace-nowrap', touch);
  }

  /**
   * What the input follows while it is open, and only then — inputs are
   * created per tool and never destroyed, so nothing may outlive a hide():
   * the kind of pointer in use (both ways, as the touch chips do), the area
   * the on-screen keyboard leaves visible, and the keys of a keyboard the
   * field has not been given the focus for.
   */
  private listenWhileOpen(): void {
    if (this.stopListening.length > 0) {
      return;
    }
    this.stopListening.push(onPointerKindChange(() => {
      this.syncPointerKind();
      this.placement.kindChanged();
      this.settleHanging();
    }));
    this.stopListening.push(watchVisibleBounds(() => this.placement.keepInView()));
    // At the body, bubbling: where the field itself would have heard the key
    // — after the capture-phase listeners that get a key before any field
    // does (the assembly Move tool's axis letters), before the shortcuts that
    // wait for it at the document and the window.
    const onKeyDown = (e: KeyboardEvent) => this.handleUnfocusedKey(e);
    document.body.addEventListener('keydown', onKeyDown);
    this.stopListening.push(() => document.body.removeEventListener('keydown', onKeyDown));
  }

  /**
   * A key pressed while the input is a readout a finger or a pen left
   * unfocused: a tablet with its keyboard attached, drawn on by hand. The
   * field would have had the focus had a mouse opened it, so the key does
   * what it does there: a character or a deletion goes into the field (which
   * takes the focus inside this keydown, so the key's own default lands in
   * it, over the selected value), Enter commits, and Escape closes the input
   * on its way to the owner's own Escape.
   */
  private handleUnfocusedKey(e: KeyboardEvent): void {
    if (!this.visible || !this.el.isConnected || !keyboardless() || e.ctrlKey || e.metaKey || e.altKey) {
      return;
    }
    // The field itself, or any other one, has the key already.
    if (document.activeElement === this.input || e.target === this.input || isEditableTarget(e.target)) {
      return;
    }
    if (e.key === 'Escape') {
      this.userIsTyping = false;
      this.hide();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      this.confirm();
      return;
    }
    // Space stays the owner's (it cycles the polyline mode) until the field is in use.
    if ((e.key.length === 1 && e.key !== ' ') || e.key === 'Backspace' || e.key === 'Delete') {
      e.stopPropagation();
      this.input.focus();
      this.keypad.selection.selectForKey();
    }
  }

  commitCurrentValue(): boolean {
    const val = this.input.value.trim();
    if (!val) {
      return false;
    }
    return this.runCommit(val);
  }

  /** What Enter does, and the confirm button with it: take the highlighted
   * suggestion, if any, and commit. */
  private confirm(): void {
    if (this.selectedIndex >= 0 && this.selectedIndex < this.filteredVars.length) {
      this.applyVariableName(this.filteredVars[this.selectedIndex].name);
    }
    this.commit();
  }

  private commit(): void {
    const val = this.input.value.trim();
    if (val) {
      this.runCommit(val);
    } else {
      this.hide();
    }
  }

  private runCommit(raw: string): boolean {
    if (!this.onCommit) {
      return false;
    }
    // The expression the statement already carries, committed untouched,
    // is not a declaration whatever the variable list knows: the name it
    // uses is declared somewhere the file compiles with, or it would not be
    // there — re-declaring it would double the param().
    const asParam = ParamDeclareMode.enabled && this.paramAvailable;
    const classified = this.isUnchangedSource(raw)
      ? { kind: 'expression' as const, expression: raw }
      : classifyCommit(
        raw, this.variables, this.seedValue, this.numericOnly, asParam, this.arithmeticOnly,
      );
    if (classified.kind === 'error') {
      this.showInlineError(classified.message);
      return false;
    }
    if (this.validate) {
      const gated = classified.kind === 'declare' && !classified.property
        ? classified.initializer
        : classified.expression;
      const refusal = this.validate(gated);
      if (refusal !== null) {
        this.showInlineError(refusal);
        return false;
      }
    }
    if (classified.kind === 'declare') {
      this.onCommit({
        expression: classified.expression,
        newVariable: { name: classified.name, initializer: classified.initializer },
      });
    } else {
      this.onCommit({ expression: classified.expression });
    }
    this.hide();
    return true;
  }

  /** The P toggle rides any input that would declare a new variable — an
   * explicit `name = value`, or a fresh name with no dropdown match. */
  private updateParamAvailability(): void {
    const raw = this.input.value.trim();
    this.paramAvailable = !this.numericOnly && !this.arithmeticOnly && !this.isUnchangedSource(raw)
      && declaredVariableName(raw, this.variables, this.seedValue) !== null;
    this.renderParamButton();
  }

  private renderParamButton(): void {
    // Hidden, not unavailable, while a bare name matches: committing the
    // new-variable offer still declares by the session's toggle.
    const shown = this.paramAvailable && !suggestsExistingName(this.input.value, this.filteredVars);
    this.paramBtn.classList.toggle('hidden', !shown);
    const active = ParamDeclareMode.enabled;
    this.paramBtn.classList.toggle('bg-primary/20', active);
    this.paramBtn.classList.toggle('text-primary', active);
    this.paramBtn.classList.toggle('border-primary/40', active);
    this.paramBtn.classList.toggle('text-base-content/40', !active);
    this.paramBtn.classList.toggle('border-base-content/20', !active);
  }

  private showInlineError(msg: string): void {
    this.errorVisible = true;
    this.errorEl.textContent = msg;
    this.errorEl.classList.remove('hidden');
    this.wrapperEl.classList.add('border-red-500/70');
    this.wrapperEl.classList.remove('border-base-content/10');
    // Not under the keyboard's edge.
    this.settleHanging();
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

  private fillSelected(): void {
    if (this.selectedIndex >= 0 && this.selectedIndex < this.filteredVars.length) {
      this.applyVariableName(this.filteredVars[this.selectedIndex].name);
      this.userIsTyping = true;
      this.filterAndRender();
    }
  }

  private filterAndRender(preserveSelection = false): void {
    const prevIndex = this.selectedIndex;
    const query = this.userIsTyping && !this.numericOnly && !this.arithmeticOnly
      ? trailingIdentifier(this.input.value)
      : null;
    if (!query) {
      this.filteredVars = [];
      this.selectedIndex = -1;
    } else {
      this.filteredVars = filterSuggestions(query, this.variables, this.input.value, this.seedValue);
      this.selectedIndex = preserveSelection && prevIndex >= 0 && prevIndex < this.filteredVars.length
        ? prevIndex
        : this.filteredVars.length > 0 ? 0 : -1;
    }
    this.renderDropdown();
    // The toggle's visibility reads the list just drawn.
    this.renderParamButton();
  }

  private applyVariableName(name: string): void {
    this.keypad.selection.release();
    this.input.value = applyVariableName(this.input.value, name);
  }

  private renderDropdown(): void {
    if (this.filteredVars.length === 0) {
      this.dropdown.classList.add('hidden');
      return;
    }
    this.dropdown.classList.remove('hidden');
    const newAsParam = ParamDeclareMode.enabled && this.paramAvailable;
    this.dropdown.innerHTML = this.filteredVars
      .map((v, i) => suggestionItemHtml(v, i, i === this.selectedIndex, newAsParam))
      .join('');
    sizeSuggestionRows(this.dropdown, keyboardless());

    this.dropdown.querySelectorAll('[data-idx]').forEach((item) => {
      item.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const idx = parseInt((item as HTMLElement).dataset.idx!, 10);
        if (pointerKindOf(e) !== 'mouse') {
          // A tap is the Tab a finger has no key for: the name goes into the
          // field, which stays open for the rest of the expression (`w` then
          // ` / 2`); the confirm button commits. The row may be tapped after
          // the field lost the focus to a tap elsewhere — it takes it back.
          this.selectedIndex = idx;
          this.fillSelected();
          this.input.focus();
          return;
        }
        this.applyVariableName(this.filteredVars[idx].name);
        this.commit();
      });
    });
    // Not under the keyboard's edge.
    this.settleHanging();

    if (this.selectedIndex >= 0) {
      const activeEl = this.dropdown.children[this.selectedIndex] as HTMLElement;
      if (activeEl) {
        activeEl.scrollIntoView({ block: 'nearest' });
      }
    }
  }
}
