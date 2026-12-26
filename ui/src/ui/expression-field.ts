import {
  applyVariableName, classifyCommit, declaredVariableName, filterSuggestions, resolveExpressionValue,
  suggestionItemHtml, suggestsExistingName, trailingIdentifier, ParamDeclareMode, Suggestion,
  VariableInfo,
} from './expression-core';
import { keyboardless, setEntryAttributes, sizeEntryFont, sizeSuggestionRows } from './value-entry-touch';

/** A read field value: a plain number, or an expression (with an optional
 * `name = value` declaration to write alongside the statement). */
export type ExpressionFieldResult =
  | { value: number | string; newVariable?: { name: string; initializer: string } }
  | { error: string };

/**
 * Collect the declarations a dialog's field reads committed, deduplicated by
 * name; undefined when none — the apply payload omits the key entirely.
 * Multi-field controls (ThinControl) contribute a `newVariables` list.
 */
export function collectNewVariables(
  reads: ({
    newVariable?: { name: string; initializer: string };
    newVariables?: { name: string; initializer: string }[];
  } | null | undefined)[],
): { name: string; initializer: string }[] | undefined {
  const seen = new Map<string, { name: string; initializer: string }>();
  for (const read of reads) {
    if (!read) {
      continue;
    }
    const vars = read.newVariables ?? (read.newVariable ? [read.newVariable] : []);
    for (const v of vars) {
      if (!seen.has(v.name)) {
        seen.set(v.name, v);
      }
    }
  }
  return seen.size > 0 ? [...seen.values()] : undefined;
}

/** Merge independently edited fields/forms without silently dropping conflicting declarations. */
export function collectNewVariablesChecked(
  reads: Parameters<typeof collectNewVariables>[0],
): { newVariables?: { name: string; initializer: string }[] } | { error: string } {
  const newVariables = collectNewVariables(reads);
  const initializers = new Map(newVariables?.map(variable => [variable.name, variable.initializer]));
  for (const read of reads) {
    for (const variable of read?.newVariables ?? (read?.newVariable ? [read.newVariable] : [])) {
      if (initializers.get(variable.name) !== variable.initializer) {
        return { error: `Conflicting values for ${variable.name}. Use distinct variable names.` };
      }
    }
  }
  return newVariables ? { newVariables } : {};
}

/**
 * Enhances an existing dialog `<input>` with the sketcher's expression
 * behavior, in place: the input keeps its position and styling (it is only
 * flipped to type="text" so identifiers can be typed), and a suggestion
 * dropdown floats under it while the user is typing an identifier — plain
 * numbers never open it. Typing `myVar = 50` (or a fresh name over a numeric
 * seed) declares a new variable on commit, exactly like the sketcher input.
 *
 * The field owns the input's keyboard handling (arrows/Tab drive the
 * dropdown, Enter fills the selection or submits, Escape closes the dropdown
 * before it closes the dialog) — hosts wire `onSubmit` instead of their own
 * Enter listener.
 *
 * With `arithmeticOnly` the field serves hosts that write numbers, not source
 * expressions: declarations are off (no new-variable offer, no P toggle), the
 * dropdown still completes existing names, and `read()` returns the text
 * evaluated to a finite number.
 */
export class ExpressionField {
  /** Enter pressed with no suggestion selected — the dialogs apply. */
  onSubmit?: () => void;

  private variables: VariableInfo[] = [];
  private dropdown: HTMLDivElement;
  /** The "declare as param()" toggle; its on/off state is the session's ({@link ParamDeclareMode}). */
  private paramBtn: HTMLButtonElement;
  private filtered: Suggestion[] = [];
  private selectedIndex = -1;
  private open = false;
  /** The last plain-number text the field held — a new variable's initializer. */
  private seedValue = '';
  /** A source expression the host set (edit-mode prefill) — read back
   * unchanged it is what the statement already says, never a declaration. */
  private seededExpression: string | null = null;
  /** A declaration another input committed into this field ({@link setCommitted}). */
  private committed: { expression: string; newVariable: { name: string; initializer: string } } | null = null;
  private suppressFilter = false;
  /** The user has typed since the value was last set — a late variable list refilters for them. */
  private typing = false;
  private readonly onDocMousedown = (e: MouseEvent) => {
    if (e.target !== this.input && !this.dropdown.contains(e.target as Node)) {
      this.closeDropdown();
    }
  };
  private readonly onViewportChange = (e?: Event) => {
    // Scrolling the dropdown's own list (arrow-key scrollIntoView included)
    // must not close it — only the page/panel moving under it does.
    if (e && e.target instanceof Node && this.dropdown.contains(e.target)) {
      return;
    }
    this.closeDropdown();
  };
  private readonly onParamViewportChange = () => this.positionParamBtn();

  constructor(private input: HTMLInputElement, private opts: { arithmeticOnly?: boolean } = {}) {
    input.type = 'text';
    input.autocomplete = 'off';
    input.spellcheck = false;
    // No `inputmode`: the field takes names and expressions, and the iOS
    // decimal keypad has no minus key.
    setEntryAttributes(input);
    // iOS Safari zooms the page when a field with a font under 16 px takes
    // the focus. The size is the dialog's, so it is only raised while a
    // finger or a pen is the pointer in use — settled at the press, which
    // comes before the focus it gives, and again at a focus given otherwise.
    const sizeFont = () => sizeEntryFont(input, keyboardless());
    input.addEventListener('pointerdown', sizeFont);
    input.addEventListener('focus', sizeFont);
    this.seedValue = this.isPlainNumber(input.value) ? input.value.trim() : '';

    this.dropdown = document.createElement('div');
    this.dropdown.className =
      'fixed z-[1200] bg-base-100 border border-base-300 rounded-md shadow-lg max-h-[150px] overflow-y-auto hidden';
    document.body.appendChild(this.dropdown);

    // The "declare as param()" toggle rides the input's right edge while the
    // value is a `name = value` declaration; fixed like the dropdown, so the
    // dialog's own layout stays untouched.
    this.paramBtn = document.createElement('button');
    this.paramBtn.type = 'button';
    this.paramBtn.tabIndex = -1;
    this.paramBtn.textContent = 'P';
    this.paramBtn.title = 'Declare as parameter — param()';
    this.paramBtn.className =
      'fixed z-[1200] w-5 h-5 rounded text-xs font-mono font-semibold border cursor-pointer select-none hidden';
    document.body.appendChild(this.paramBtn);
    this.renderParamBtn();

    input.addEventListener('keydown', (e) => this.handleKeydown(e));
    input.addEventListener('input', () => this.handleInput());
    input.addEventListener('focus', () => this.updateParamBtn());
    input.addEventListener('blur', () => {
      this.typing = false;
      this.closeDropdown();
      this.hideParamBtn();
    });
    this.dropdown.addEventListener('mousedown', (e) => {
      // Keep the input focused; item handlers fill the name themselves.
      e.preventDefault();
      e.stopPropagation();
    });
    this.paramBtn.addEventListener('mousedown', (e) => {
      // mousedown would blur the input; toggle without stealing focus. The
      // flip is remembered for every expression input that opens after.
      e.preventDefault();
      e.stopPropagation();
      ParamDeclareMode.toggle();
      this.renderParamBtn();
    });
  }

  /**
   * The variables offered by the dropdown (pushed by the owning service).
   * The scope read often lands after the user has started typing — it
   * queues behind the recompute a parameter edit just triggered — so a
   * field being typed into refilters with the list the moment it arrives,
   * instead of offering nothing until the next keystroke.
   */
  setVariables(variables: VariableInfo[]): void {
    this.variables = variables;
    if (this.typing && document.activeElement === this.input) {
      this.filterAndRender();
    }
  }

  /** Programmatic value (defaults, edit-mode prefill); closes the dropdown. */
  setValue(value: number | string): void {
    this.committed = null;
    const str = String(value);
    this.input.value = str;
    if (this.isPlainNumber(str)) {
      this.seedValue = str.trim();
      this.seededExpression = null;
    } else {
      this.seededExpression = str.trim() || null;
    }
    this.typing = false;
    this.closeDropdown();
    this.hideParamBtn();
  }

  /**
   * A value another expression input committed for this field — the translate
   * gizmo's typed distance. The field shows the committed expression and,
   * while it reads back unchanged, carries that input's declaration, so a
   * `gap = 20` typed there writes exactly what it would typed here.
   */
  setCommitted(expression: string, newVariable?: { name: string; initializer: string }): void {
    this.setValue(expression);
    if (newVariable) {
      this.committed = { expression: expression.trim(), newVariable };
    }
  }

  /** Whether `raw` is the host-set source expression, read back as it stands. */
  private isUnchangedSource(raw: string): boolean {
    return this.seededExpression !== null && raw === this.seededExpression;
  }

  get element(): HTMLInputElement {
    return this.input;
  }

  /**
   * Read the field for an apply/preview: a plain number stays numeric (the
   * dialogs run their range checks), anything else commits as an expression.
   * A bare unknown identifier over a numeric seed — or a typed `name = value`
   * — also carries the declaration to write.
   */
  read(): ExpressionFieldResult {
    const raw = this.input.value.trim();
    if (!raw) {
      return { error: 'empty' };
    }
    if (this.isPlainNumber(raw)) {
      return { value: Number(raw) };
    }
    if (this.opts.arithmeticOnly) {
      const classified = classifyCommit(raw, this.variables, this.seedValue, false, false, true);
      if (classified.kind === 'error') {
        return { error: classified.message };
      }
      return { value: resolveExpressionValue(raw, this.variables)! };
    }
    if (this.committed && raw === this.committed.expression) {
      return { value: raw, newVariable: this.committed.newVariable };
    }
    // The statement's own expression, untouched, is not a declaration
    // whatever the variable list knows (it may not have landed yet): the
    // name is declared wherever the file compiles with it.
    if (this.isUnchangedSource(raw)) {
      return { value: raw };
    }
    const asParam = ParamDeclareMode.enabled
      && declaredVariableName(raw, this.variables, this.seedValue) !== null;
    const classified = classifyCommit(raw, this.variables, this.seedValue, false, asParam);
    if (classified.kind === 'error') {
      return { error: classified.message };
    }
    if (classified.kind === 'declare') {
      return {
        value: classified.expression,
        newVariable: { name: classified.name, initializer: classified.initializer },
      };
    }
    return { value: classified.expression };
  }

  destroy(): void {
    this.closeDropdown();
    this.hideParamBtn();
    this.dropdown.remove();
    this.paramBtn.remove();
  }

  private isPlainNumber(raw: string): boolean {
    const trimmed = raw.trim();
    return trimmed !== '' && Number.isFinite(Number(trimmed));
  }

  private handleKeydown(e: KeyboardEvent): void {
    if (e.key === 'ArrowDown' && this.open) {
      e.preventDefault();
      e.stopPropagation();
      this.moveSelection(1);
      return;
    }
    if (e.key === 'ArrowUp' && this.open) {
      e.preventDefault();
      e.stopPropagation();
      this.moveSelection(-1);
      return;
    }
    if (e.key === 'Tab' && this.open && this.selectedIndex >= 0) {
      e.preventDefault();
      e.stopPropagation();
      this.fillName(this.filtered[this.selectedIndex].name, { keepOpen: true });
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (this.open && this.selectedIndex >= 0) {
        this.fillName(this.filtered[this.selectedIndex].name, { keepOpen: false });
        return;
      }
      this.onSubmit?.();
      return;
    }
    if (e.key === 'Escape' && this.open) {
      // Consumed here so the dialog's own Escape (exit) doesn't fire too.
      e.preventDefault();
      e.stopPropagation();
      this.closeDropdown();
      return;
    }
    if (e.key !== 'Escape') {
      // Dialog inputs never leak keystrokes to the global shortcuts.
      e.stopPropagation();
    }
  }

  private handleInput(): void {
    this.typing = true;
    if (this.isPlainNumber(this.input.value)) {
      this.seedValue = this.input.value.trim();
    }
    this.updateParamBtn();
    if (this.suppressFilter) {
      this.suppressFilter = false;
      return;
    }
    this.filterAndRender();
  }

  private updateParamBtn(): void {
    const raw = this.input.value.trim();
    // A bare name the open dropdown matches is hidden from, not barred
    // from, declaring: read() still honours the session's toggle.
    if (this.opts.arithmeticOnly || this.isUnchangedSource(raw) || declaredVariableName(raw, this.variables, this.seedValue) === null
      || suggestsExistingName(raw, this.filtered)) {
      this.hideParamBtn();
      return;
    }
    if (this.paramBtn.classList.contains('hidden')) {
      this.paramBtn.classList.remove('hidden');
      window.addEventListener('scroll', this.onParamViewportChange, true);
      window.addEventListener('resize', this.onParamViewportChange);
    }
    // Another input may have flipped the session's state since this one drew.
    this.renderParamBtn();
    this.positionParamBtn();
  }

  private hideParamBtn(): void {
    if (this.paramBtn.classList.contains('hidden')) {
      return;
    }
    this.paramBtn.classList.add('hidden');
    window.removeEventListener('scroll', this.onParamViewportChange, true);
    window.removeEventListener('resize', this.onParamViewportChange);
  }

  private positionParamBtn(): void {
    const rect = this.input.getBoundingClientRect();
    this.paramBtn.style.left = `${rect.right - 22}px`;
    this.paramBtn.style.top = `${rect.top + (rect.height - 20) / 2}px`;
  }

  private renderParamBtn(): void {
    const active = ParamDeclareMode.enabled;
    this.paramBtn.classList.toggle('bg-primary/20', active);
    this.paramBtn.classList.toggle('text-primary', active);
    this.paramBtn.classList.toggle('border-primary/40', active);
    this.paramBtn.classList.toggle('bg-base-100', !active);
    this.paramBtn.classList.toggle('text-base-content/40', !active);
    this.paramBtn.classList.toggle('border-base-content/20', !active);
  }

  private filterAndRender(): void {
    const query = trailingIdentifier(this.input.value);
    if (!query) {
      this.closeDropdown();
      return;
    }
    this.filtered = filterSuggestions(query, this.variables, this.input.value, this.seedValue)
      .filter((s) => !(this.opts.arithmeticOnly && s.isNew));
    if (this.filtered.length === 0) {
      this.closeDropdown();
      return;
    }
    this.selectedIndex = 0;
    this.openDropdown();
    this.renderDropdown();
    // The toggle's visibility reads the list just drawn.
    this.updateParamBtn();
  }

  private fillName(name: string, opts: { keepOpen: boolean }): void {
    this.input.value = applyVariableName(this.input.value, name);
    // The hosts listen for 'input' to refresh their previews.
    this.suppressFilter = !opts.keepOpen;
    this.input.dispatchEvent(new Event('input', { bubbles: true }));
    if (opts.keepOpen) {
      this.filterAndRender();
    } else {
      this.closeDropdown();
    }
  }

  private moveSelection(delta: number): void {
    if (this.filtered.length === 0) {
      return;
    }
    this.selectedIndex += delta;
    if (this.selectedIndex < 0) {
      this.selectedIndex = this.filtered.length - 1;
    } else if (this.selectedIndex >= this.filtered.length) {
      this.selectedIndex = 0;
    }
    this.renderDropdown();
  }

  private openDropdown(): void {
    if (this.open) {
      this.position();
      return;
    }
    this.open = true;
    this.dropdown.classList.remove('hidden');
    this.position();
    document.addEventListener('mousedown', this.onDocMousedown, true);
    window.addEventListener('scroll', this.onViewportChange, true);
    window.addEventListener('resize', this.onViewportChange);
  }

  private closeDropdown(): void {
    if (!this.open) {
      return;
    }
    this.open = false;
    this.filtered = [];
    this.selectedIndex = -1;
    this.dropdown.classList.add('hidden');
    document.removeEventListener('mousedown', this.onDocMousedown, true);
    window.removeEventListener('scroll', this.onViewportChange, true);
    window.removeEventListener('resize', this.onViewportChange);
    // With no match on offer, a bare new name brings the toggle back (Escape,
    // picking the new-variable offer). A blur or setValue hides it after.
    this.updateParamBtn();
  }

  private position(): void {
    const rect = this.input.getBoundingClientRect();
    this.dropdown.style.left = `${rect.left}px`;
    this.dropdown.style.top = `${rect.bottom + 2}px`;
    this.dropdown.style.minWidth = `${Math.max(rect.width, 140)}px`;
  }

  private renderDropdown(): void {
    // The new-variable offer only shows over a fresh name, which is always a
    // declaration — the session's toggle alone decides it.
    this.dropdown.innerHTML = this.filtered
      .map((v, i) => suggestionItemHtml(v, i, i === this.selectedIndex, ParamDeclareMode.enabled))
      .join('');
    // A tap on a row fills its name in, as a click does: 32 px to tap.
    sizeSuggestionRows(this.dropdown, keyboardless());
    this.dropdown.querySelectorAll('[data-idx]').forEach((item) => {
      item.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const idx = parseInt((item as HTMLElement).dataset.idx!, 10);
        this.fillName(this.filtered[idx].name, { keepOpen: false });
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
