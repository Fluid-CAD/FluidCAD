import { roundToUnitDecimals } from '../units/units';
import { sceneUnit } from '../units/scene-unit';
import { onPointerKindChange, pointerKindOf } from '../input/pointer-kind';
import {
  createEntryButton, FloatingEntryPlacement, keyboardless, sendEscape, setEntryAttributes,
  sizeEntryField, watchVisibleBounds,
} from './value-entry-touch';
import { KeypadEntry } from './value-keypad';

export type DimensionInputOptions = {
  /**
   * Read only while the pointer in use is a finger or a pen: whether the
   * field takes the focus, and the on-screen numpad with it, as it opens.
   * `'edit'`, the default, does — this input asks a question that only
   * typing answers (the real distance between two points picked on an
   * image). `'readout'` leaves it to be tapped, for a value that follows the
   * pointer. With a mouse the field takes the focus either way, as it always
   * has.
   */
  intent?: 'readout' | 'edit';
};

export class DimensionInput {
  private el: HTMLDivElement;
  /** The panel: the field's row, and the numpad under it. */
  private wrapperEl: HTMLDivElement;
  private input: HTMLInputElement;
  private label: HTMLSpanElement;
  /** Enter and Escape as buttons, shown while a finger or a pen is the pointer in use. */
  private confirmBtn: HTMLButtonElement;
  private cancelBtn: HTMLButtonElement;
  private placement: FloatingEntryPlacement;
  private keypad: KeypadEntry;
  /** What the input listens to only while it is open. */
  private stopListening: (() => void)[] = [];
  private onCommit: ((value: number) => void) | null = null;
  private visible = false;
  private userIsTyping = false;

  constructor(container: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'absolute z-[1000] pointer-events-auto hidden';
    this.el.innerHTML = `
      <div class="dimension-wrapper panel-bg border border-base-content/10 rounded-md shadow-lg">
        <div class="dimension-row flex items-center gap-1.5 px-2 py-1">
          <span class="text-xs text-base-content/50 select-none dimension-label"></span>
          <input type="text" class="border-none outline-none text-base-content font-mono dimension-input" />
        </div>
      </div>
    `;
    container.appendChild(this.el);

    this.wrapperEl = this.el.querySelector('.dimension-wrapper')!;
    this.input = this.el.querySelector('.dimension-input')!;
    this.label = this.el.querySelector('.dimension-label')!;

    setEntryAttributes(this.input);
    this.cancelBtn = createEntryButton('cancel', 'Cancel (Escape)', () => this.cancel());
    this.confirmBtn = createEntryButton('confirm', 'Confirm (Enter)', () => this.commitCurrentValue());
    const row = this.el.querySelector<HTMLElement>('.dimension-row')!;
    this.placement = new FloatingEntryPlacement(this.el, this.wrapperEl);
    this.keypad = new KeypadEntry({
      input: this.input,
      panel: this.wrapperEl,
      row,
      placement: this.placement,
      isTyping: () => this.userIsTyping,
    });
    row.append(this.cancelBtn, this.confirmBtn);
    this.syncPointerKind();

    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        this.commitCurrentValue();
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        this.userIsTyping = false;
        this.input.blur();
      }
    });

    this.input.addEventListener('input', () => {
      // An emptied field resumes live value updates from the mouse.
      this.userIsTyping = this.input.value.length > 0;
    });

    this.input.addEventListener('mousedown', (e) => e.stopPropagation());
    this.input.addEventListener('mouseup', (e) => e.stopPropagation());
    this.input.addEventListener('click', (e) => e.stopPropagation());
  }

  show(
    label: string, value: number, clientX: number, clientY: number, onCommit: (value: number) => void,
    options: DimensionInputOptions = {},
  ): void {
    this.label.textContent = label;
    this.onCommit = onCommit;
    this.visible = true;
    this.userIsTyping = false;
    this.el.classList.remove('hidden');
    this.listenWhileOpen();
    // Sized for the pointer in use, the numpad with it, before it is measured
    // and placed. No keyboard is offered: a distance is a number and nothing
    // else, a name or an expression is not taken ({@link commitCurrentValue}).
    this.keypad.start({ edit: options.intent !== 'readout', keyboard: false });
    this.syncPointerKind();
    this.placement.place(clientX, clientY, { fresh: true });
    this.input.value = String(roundToUnitDecimals(value, sceneUnit.current));
    if (!keyboardless() || options.intent !== 'readout') {
      this.input.focus();
      this.keypad.selection.selectAll();
    }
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
    this.onCommit = null;
    this.input.blur();
  }

  get isVisible(): boolean {
    return this.visible;
  }

  containsElement(el: EventTarget | null): boolean {
    return el instanceof Node && this.el.contains(el);
  }

  /**
   * Whether the press `e`, made outside the input, must leave it open: it
   * holds a typed value and the press is a finger's or a pen's, whose typed
   * values are answered by the input's own two buttons and by nothing else
   * (see `ExpressionInput.keepsTypedValueOn`). Always false for a mouse.
   */
  keepsTypedValueOn(e: Event | null | undefined): boolean {
    return this.visible && this.userIsTyping && pointerKindOf(e) !== 'mouse';
  }

  updateValue(value: number): void {
    if (!this.visible || this.userIsTyping) {
      return;
    }
    this.input.value = String(roundToUnitDecimals(value, sceneUnit.current));
    // Not in a field a finger or a pen has not tapped yet: a selection made
    // from script can take the focus with it (WebKit's has), and a readout
    // nobody tapped is not in use.
    if (!keyboardless() || document.activeElement === this.input) {
      this.keypad.selection.selectAll();
    }
  }

  /**
   * Follow the point (`clientX`, `clientY`). For a mouse: 16 px right of it
   * and 36 px above. For a finger or a pen: clear of the contact point and of
   * the hand, in view, and not at all while the field is being typed into
   * ({@link FloatingEntryPlacement}).
   */
  updatePosition(clientX: number, clientY: number): void {
    if (!this.visible) {
      return;
    }
    this.placement.place(clientX, clientY, {
      editing: this.userIsTyping || document.activeElement === this.input,
    });
  }

  /**
   * The cancel button. Escape in this field only hands the keys back (the
   * field stops the key there), and a keyboard's next Escape, pressed with no
   * field holding it, is what reaches the owner and closes the input. A
   * button has one press for the two: it does the first, then sends the
   * second.
   */
  private cancel(): void {
    this.userIsTyping = false;
    this.input.blur();
    sendEscape(document.body);
  }

  /** The buttons, the numpad and the field's size for the pointer in use. A
   * mouse sees the input it has always seen. */
  private syncPointerKind(): void {
    const touch = keyboardless();
    this.cancelBtn.classList.toggle('hidden', !touch);
    this.confirmBtn.classList.toggle('hidden', !touch);
    sizeEntryField(this.input, touch, 'w-16', 'w-24');
    this.keypad.sync();
    this.el.classList.toggle('max-w-[calc(100%-1rem)]', touch);
  }

  /** Follow, while open and only then, the kind of pointer in use (both
   * ways) and the area the on-screen keyboard leaves visible. */
  private listenWhileOpen(): void {
    if (this.stopListening.length > 0) {
      return;
    }
    this.stopListening.push(onPointerKindChange(() => {
      this.syncPointerKind();
      this.placement.kindChanged();
    }));
    this.stopListening.push(watchVisibleBounds(() => this.placement.keepInView()));
  }

  /** What Enter does, and the confirm button with it. */
  commitCurrentValue(): boolean {
    const val = parseFloat(this.input.value);
    if (!isNaN(val) && val > 0 && this.onCommit) {
      this.onCommit(val);
      return true;
    }
    return false;
  }
}
