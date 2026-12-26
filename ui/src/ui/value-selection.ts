import { onPointerKindChange } from '../input/pointer-kind';
import { keyboardless } from './value-entry-touch';

/**
 * "The value is selected as a whole, and the next key replaces it", for the
 * fields that open that way: the floating value inputs, the coordinate pill,
 * the grid's size.
 *
 * With a mouse in use that is the browser's own selection, `input.select()`.
 * With a finger or a pen it must not be: Android takes a tap on selected text
 * for a request to do something with it, puts its handles on the text and
 * opens its menu over the field (Cut, Copy, Select all, Web search), and iPadOS
 * has a callout of its own. So there the selection is this object's: the text
 * is drawn on the selection's colour (`data-value-selected`, styles.css), the
 * browser has only a caret behind its last character, and what is typed there
 * is made to replace the value.
 *
 * It ends with the first key, with a press on the field (the browser puts the
 * caret where that lands), and with anything else that moves the caret or
 * gives the field another value. The field's own long press stays the
 * browser's: that is how text is copied and pasted.
 */
export class ValueSelection {
  /** The value that is selected, whichever way; null while none is. */
  private selected: string | null = null;
  /** The browser holds the selection: a mouse is in use, or a key is about to be typed over it. */
  private native = false;
  /** Something is being typed behind the value that is selected: said before the text changes. */
  private typedBehind = false;
  private stopWatching: (() => void)[] = [];

  /**
   * Made before the owner listens to `input` itself: its `input` listeners
   * are to find the value already replaced.
   *
   * @param takesTouches Whether a finger's press on the field is the
   * browser's, which places the caret by it; not where the owner answers it.
   */
  constructor(private readonly input: HTMLInputElement, takesTouches: () => boolean = () => true) {
    input.addEventListener('keydown', (e) => this.onKeyDown(e), true);
    input.addEventListener('keyup', () => this.onKeyUp(), true);
    // A keyboard that composes sends the whole word again with each character,
    // and loses its place in a text that is rewritten under it. It has not
    // written anything yet: the browser's selection is there for it to write
    // over, and what it writes stays its own.
    input.addEventListener('compositionstart', () => {
      if (this.held) {
        this.selectForKey();
      }
    }, true);
    input.addEventListener('beforeinput', () => {
      this.typedBehind = this.held;
    }, true);
    input.addEventListener('input', () => this.onInput(), true);
    input.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' && takesTouches()) {
        // The caret goes where it lands.
        this.release();
      }
    });
  }

  /** Whether the value is selected with no selection of the browser's to say so. */
  get held(): boolean {
    return this.selected !== null && !this.native && this.isWhole();
  }

  /** Select the value, for the next key to replace it. Of an empty field there is nothing to select. */
  selectAll(): void {
    if (!keyboardless()) {
      this.input.select();
      this.keep(true);
      return;
    }
    this.caretToEnd();
    if (this.input.value === '') {
      this.release();
      return;
    }
    this.keep(false);
  }

  /** Go on behind the value instead. */
  continueAtEnd(): void {
    this.release();
    this.caretToEnd();
  }

  /**
   * Select the value for the key whose `keydown` is being handled. The
   * browser's selection, whatever is in use: the key's own default types over
   * it before anything else can come of it.
   */
  selectForKey(): void {
    this.input.select();
    this.keep(true);
  }

  /**
   * Nothing is selected any more. For an owner that gives the field another
   * value or closes; the caret and a selection of the browser's stay.
   */
  release(): void {
    this.selected = null;
    this.native = false;
    this.typedBehind = false;
    this.input.removeAttribute('data-value-selected');
    for (const stop of this.stopWatching.splice(0)) {
      stop();
    }
  }

  private keep(native: boolean): void {
    this.selected = this.input.value;
    this.native = native;
    if (native) {
      this.input.removeAttribute('data-value-selected');
    } else {
      this.input.style.setProperty('--value-text-width', `${this.textWidth()}px`);
      this.input.setAttribute('data-value-selected', '');
    }
    if (this.stopWatching.length > 0) {
      return;
    }
    // Only while something is selected: these fields are never destroyed.
    const onSelectionChange = () => {
      if (!this.isWhole()) {
        this.release();
      }
    };
    document.addEventListener('selectionchange', onSelectionChange);
    this.stopWatching.push(() => document.removeEventListener('selectionchange', onSelectionChange));
    // The other kind of pointer has the other kind of selection.
    this.stopWatching.push(onPointerKindChange(() => {
      if (this.isWhole() && document.activeElement === this.input) {
        this.selectAll();
      } else {
        this.release();
      }
    }));
  }

  /** Whether the field still is as this left it. */
  private isWhole(): boolean {
    const { value, selectionStart, selectionEnd } = this.input;
    return value === this.selected && selectionEnd === value.length
      && selectionStart === (this.native ? 0 : value.length);
  }

  private caretToEnd(): void {
    const { input } = this;
    const end = input.value.length;
    if (input.selectionStart !== end || input.selectionEnd !== end) {
      input.setSelectionRange(end, end);
    }
  }

  /**
   * A key of a keyboard that has keys, attached to the tablet, gets the
   * browser's selection for as long as it is down, and does with it what it
   * does in any field: types over it, deletes it, copies it, leaves it to one
   * side.
   */
  private onKeyDown(e: KeyboardEvent): void {
    // An on-screen keyboard's says nothing of what it types ("Unidentified",
    // 229), and may be writing over text the browser has marked for it.
    if (!this.held || e.isComposing || e.keyCode === 229) {
      return;
    }
    if (e.key.length === 1 || EDITING_KEYS.has(e.key)) {
      this.selectForKey();
    }
  }

  /** The key took nothing of the selection (a copy, a key its owner keeps for itself): back to this object's. */
  private onKeyUp(): void {
    if (this.selected !== null && this.native && keyboardless()) {
      if (this.isWhole()) {
        this.selectAll();
      } else {
        this.release();
      }
    }
  }

  /**
   * The field was typed into. What came after the selected value is what was
   * typed, and stays alone. Read off the text and not off the event, because
   * on-screen keyboards differ: one inserts the character, another takes the
   * word before the caret back and writes it again with the character added.
   * A value that got shorter lost its end to a backspace, which clears it.
   */
  private onInput(): void {
    const { input, selected, typedBehind } = this;
    if (selected === null || input.value === selected) {
      return;
    }
    this.release();
    // Not typed: the field was given another value, by a script or the browser's autofill.
    if (!typedBehind) {
      return;
    }
    if (input.value.startsWith(selected)) {
      input.value = input.value.slice(selected.length);
    } else if (selected.startsWith(input.value)) {
      input.value = '';
    }
    this.caretToEnd();
  }

  /** How wide the value is drawn, px. The browser measures no text inside a field, so the same text beside it. */
  private textWidth(): number {
    const style = getComputedStyle(this.input);
    const probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre';
    probe.style.font = style.font;
    probe.style.fontVariantNumeric = style.fontVariantNumeric;
    probe.style.letterSpacing = style.letterSpacing;
    probe.textContent = this.input.value;
    document.body.appendChild(probe);
    const { width } = probe.getBoundingClientRect();
    probe.remove();
    return width;
  }
}

/** The keys that do something with a selection, beside the characters. Enter, Escape, Tab, Up and Down are the owners'. */
const EDITING_KEYS = new Set(['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);
