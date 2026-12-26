import { pointerKindOf } from '../input/pointer-kind';
import {
  contactIsDown, createEntryButton, ENTRY_ICONS, FloatingEntryPlacement, keyboardless,
} from './value-entry-touch';

/**
 * The on-screen numpad of the floating value inputs (the size and dimension
 * input, the calibration distance), for a finger or a pen.
 *
 * Most of what is typed into them is a number, and the device's own keyboard
 * is a poor way to type one: it covers half a tablet's screen, and with it
 * the drawing the number belongs to. So the field is given the focus with
 * `inputmode="none"`, which keeps that keyboard down, and types from here.
 * The keyboard comes only when its key is pressed, for a parameter's name or
 * an expression.
 *
 * Two pieces: {@link ValueKeypad} is the keys, {@link KeypadEntry} decides
 * when they show and holds the field's half of it.
 */

// ---------------------------------------------------------------------------
// The keys
// ---------------------------------------------------------------------------

/** A key, as its `data-keypad-key` names it: the character it types, or what it does. */
export type KeypadKey =
  | '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | '-'
  | 'backspace' | 'keyboard';

type KeySpec = { key: KeypadKey; label: string; face: string; className?: string };

const BACKSPACE_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" '
  + 'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
  + '<path d="M21 5H9l-6 7 6 7h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1z"/><path d="m17 9.5-5 5M12 9.5l5 5"/></svg>';

const digit = (key: KeypadKey, className?: string): KeySpec => ({ key, label: key, face: key, className });

/**
 * In reading order, four to a row. The fourth column says its own rows: which
 * ones its keys take depends on whether the keyboard key is there
 * ({@link ValueKeypad.offerKeyboard}).
 */
const KEYS: readonly KeySpec[] = [
  digit('7'), digit('8'), digit('9'),
  { key: 'backspace', label: 'Backspace', face: BACKSPACE_ICON, className: 'col-start-4 row-start-1' },
  digit('4'), digit('5'), digit('6'),
  // Shown as a minus sign; what it types is the ASCII one, which is what the
  // source and the parsers read.
  { key: '-', label: 'Minus', face: '\u2212', className: 'col-start-4' },
  digit('1'), digit('2'), digit('3'),
  { key: 'keyboard', label: 'Type with the keyboard', face: ENTRY_ICONS.open, className: 'col-start-4 row-start-3 row-span-2' },
  digit('0', 'col-span-2'),
  { key: '.', label: 'Decimal point', face: '.' },
];

/**
 * 36 px tall and no less under the compact density, whatever its tokens make
 * of `btn-sm`, and 44 under the comfortable one, like every other control a
 * finger is given there. `touch-manipulation` keeps two quick presses two
 * presses instead of the browser's double-tap zoom.
 */
const KEY_CLASS = 'btn btn-sm h-auto min-h-9 min-w-9 p-0 border-transparent shadow-none text-lg font-medium '
  + 'select-none touch-manipulation active:bg-base-content/30 comfortable:min-h-11 comfortable:min-w-11';
const DIGIT_CLASS = 'bg-base-content/10';
/** The fourth column is not digits, and does not look like them. */
const SIDE_CLASS = 'bg-base-content/5 text-base-content/70 [&_svg]:size-5';

/** Everything a press is made of: none of it is for what lies behind the keys. */
const PRESS_EVENTS = [
  'pointerdown', 'pointermove', 'pointerup', 'pointercancel',
  'mousedown', 'mousemove', 'mouseup', 'click', 'dblclick', 'contextmenu',
] as const;

/** The caret and the selection of `input`, put back once the focus has moved. */
function keepingSelection(input: HTMLInputElement, change: () => void): void {
  const { selectionStart, selectionEnd, selectionDirection } = input;
  change();
  if (selectionStart !== null) {
    input.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? undefined);
  }
}

/**
 * The keys, typing into `input`: over what is selected, else at the caret,
 * and announced by the field's own `input` event, so its owner cannot tell
 * them from a keyboard's. Created hidden.
 */
export class ValueKeypad {
  readonly element: HTMLDivElement;
  private readonly buttons = new Map<KeypadKey, HTMLButtonElement>();

  constructor(private readonly input: HTMLInputElement, private readonly onKeyboard: () => void) {
    this.element = document.createElement('div');
    this.element.className = 'grid grid-cols-4 gap-1 px-1.5 pb-1.5 pt-0.5 select-none touch-manipulation hidden';
    this.element.setAttribute('role', 'group');
    this.element.setAttribute('aria-label', 'Number pad');
    this.element.dataset.ref = 'value-keypad';
    for (const spec of KEYS) {
      const button = this.createKey(spec);
      this.buttons.set(spec.key, button);
      this.element.appendChild(button);
    }
    this.offerKeyboard(true);

    // On the box and not on each key: a press in the gap between two keys
    // must not reach the scene, or take the focus from the field, either.
    for (const name of PRESS_EVENTS) {
      this.element.addEventListener(name, (e) => e.stopPropagation());
    }
    this.element.addEventListener('mousedown', (e) => e.preventDefault());
    // A key held down asks for no menu.
    this.element.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  setShown(shown: boolean): void {
    this.element.classList.toggle('hidden', !shown);
  }

  /**
   * Whether there is a keyboard key: not for a field that takes numbers only,
   * where a keyboard has nothing to add. The two keys above it take its rows
   * then, two each, and the pad stays a full rectangle.
   */
  offerKeyboard(offered: boolean): void {
    const backspace = this.buttons.get('backspace')!;
    const minus = this.buttons.get('-')!;
    this.buttons.get('keyboard')!.classList.toggle('hidden', !offered);
    backspace.classList.toggle('row-span-2', !offered);
    minus.classList.toggle('row-start-2', offered);
    minus.classList.toggle('row-start-3', !offered);
    minus.classList.toggle('row-span-2', !offered);
  }

  private createKey(spec: KeySpec): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.tabIndex = -1;
    const side = spec.key === 'backspace' || spec.key === '-' || spec.key === 'keyboard';
    button.className = [KEY_CLASS, side ? SIDE_CLASS : DIGIT_CLASS, spec.className ?? ''].join(' ').trim();
    button.innerHTML = spec.face;
    button.setAttribute('aria-label', spec.label);
    button.dataset.keypadKey = spec.key;

    if (spec.key === 'keyboard') {
      // At the click: iOS raises a keyboard from nothing earlier in a tap.
      button.addEventListener('click', () => this.onKeyboard());
      return button;
    }
    // At the press, not at the click: two thumbs typing fast overlap, and a
    // browser makes no click of a tap that began while another finger was
    // still down. A click with no press before it is a screen reader's.
    let pressed = false;
    button.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) {
        return;
      }
      pressed = true;
      this.type(spec.key);
    });
    button.addEventListener('pointercancel', () => {
      pressed = false;
    });
    button.addEventListener('click', () => {
      if (!pressed) {
        this.type(spec.key);
      }
      pressed = false;
    });
    return button;
  }

  private type(key: KeypadKey): void {
    const { input } = this;
    if (document.activeElement !== input) {
      // A typed value outlives a tap elsewhere, and so do its keys: back into
      // the field, where the caret was.
      keepingSelection(input, () => input.focus());
    }
    const end = input.selectionEnd ?? input.value.length;
    let start = input.selectionStart ?? end;
    if (key === 'backspace') {
      if (start === end) {
        start = Math.max(0, end - 1);
      }
      if (start === end) {
        return;
      }
      input.setRangeText('', start, end, 'end');
    } else {
      input.setRangeText(key, start, end, 'end');
    }
    // A caret moved from script is not scrolled to.
    if (input.selectionEnd === input.value.length) {
      input.scrollLeft = input.scrollWidth;
    }
    input.dispatchEvent(new InputEvent('input', {
      bubbles: true,
      inputType: key === 'backspace' ? 'deleteContentBackward' : 'insertText',
      data: key === 'backspace' ? null : key,
    }));
  }
}

// ---------------------------------------------------------------------------
// When they show
// ---------------------------------------------------------------------------

/**
 * What types into the field of an open input, for a finger or a pen:
 * - `waiting`: nothing yet. A readout that follows what is being drawn, and
 *   would cover it with a numpad. A tap on it brings the numpad.
 * - `numpad`: the on-screen keys.
 * - `keyboard`: the device's own, which the user asked for by its key.
 */
type EntryState = 'waiting' | 'numpad' | 'keyboard';

/**
 * While the numpad is open the panel has a width of its own, and the field
 * takes what its neighbours in the row leave: something that appears in the
 * row (the P toggle) must not widen the keys under a finger that is typing.
 */
const PANEL_WIDTH = ['w-64', 'comfortable:w-72', 'max-w-full'];

/**
 * The panel's surface. A row over the scene is see-through, as the docked
 * chrome is; with the numpad open it is the popups' solid one instead
 * (menu-styles.ts), or the line being dimensioned runs across the keys. The
 * keys only tint what is under them, so this makes them opaque too. One of
 * the two at a time: both set the background.
 */
const ROW_SURFACE = 'panel-bg';
const NUMPAD_SURFACE = 'bg-base-100';

/**
 * How long after a press on the field has ended its click may still come, ms.
 * The numpad opens at the click; without one (a long press selects a word and
 * clicks nothing) it opens after this. Not sooner: the numpad can move the
 * editor, and a click still on its way would land on a key.
 */
const CLICK_GRACE_MS = 350;

export type KeypadEntryParts = {
  input: HTMLInputElement;
  /** The box the row and the numpad under it share: what `placement` places. */
  panel: HTMLElement;
  /** The field's row, which gets the button back to the numpad. */
  row: HTMLElement;
  placement: FloatingEntryPlacement;
  /** Whether the field holds something the user typed. */
  isTyping(): boolean;
  /** The numpad came or went. */
  onChange?(): void;
};

/**
 * The numpad of one floating input, and which of numpad and keyboard its
 * field types from. The owner calls {@link start} as it opens (before it is
 * measured, placed and focused), {@link sync} when the kind of pointer in use
 * changes, and {@link stop} as it closes. With a mouse nothing of this shows
 * and the field has no `inputmode`.
 */
export class KeypadEntry {
  private readonly keypad: ValueKeypad;
  private readonly numpadBtn: HTMLButtonElement;
  private state: EntryState = 'waiting';
  private open = false;
  /** The field is being blurred and focused again, and has not been left. */
  private refocusing = false;
  /** A finger or a pen pressed the field while it had neither the focus nor
   * typed text: the click that follows selects the value, for the first key
   * to replace it. */
  private selectOnTap = false;
  private clickGrace: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly parts: KeypadEntryParts) {
    const { input, panel, row } = parts;
    this.keypad = new ValueKeypad(input, () => this.use('keyboard'));
    panel.appendChild(this.keypad.element);
    this.numpadBtn = createEntryButton('numpad', 'Back to the number pad', () => this.use('numpad'));
    row.appendChild(this.numpadBtn);

    // A readout tapped to be edited opens like one shown to a keyboard: with
    // its value selected, so the first key replaces it. The selection waits
    // for the click, which is after the browser has put the caret where the
    // tap landed. Only the tap that brings the focus does this — the next one
    // places the caret, as in any field.
    input.addEventListener('pointerdown', (e) => {
      this.selectOnTap = pointerKindOf(e) !== 'mouse' && !parts.isTyping()
        && document.activeElement !== input;
    });
    input.addEventListener('click', (e) => {
      if (this.selectOnTap) {
        this.selectOnTap = false;
        this.selectTapped();
      }
      if (pointerKindOf(e) !== 'mouse') {
        this.openNumpad();
      }
    });
    // The press that ends in no click.
    input.addEventListener('pointerup', () => this.awaitClick());
    input.addEventListener('pointercancel', () => this.awaitClick());
    input.addEventListener('focus', () => {
      if (this.selectOnTap) {
        this.awaitClick();
      }
    });
    // Left with nothing typed, the input is a readout again, free to follow
    // the drawing: without the numpad, as the device's keyboard would go. A
    // blur that leaves the field the active element is the window's own.
    input.addEventListener('blur', () => {
      if (!this.refocusing && this.state !== 'waiting' && !parts.isTyping() && document.activeElement !== input) {
        parts.placement.resize(() => this.enter('waiting'));
      }
    });
  }

  /** Whether the numpad is on screen: its keys must not move under the finger. */
  get numpadShown(): boolean {
    return this.open && this.state === 'numpad' && keyboardless();
  }

  /**
   * The input opens, or is given another value while open. On the numpad if
   * the user asked to type (`edit`) or was already typing; a keyboard asked
   * for earlier is not asked for now. `keyboard`: whether the field takes
   * anything a numpad cannot type.
   */
  start(options: { edit: boolean; keyboard: boolean }): void {
    const { input } = this.parts;
    const focused = document.activeElement === input;
    const from = this.open ? this.state : 'waiting';
    this.open = true;
    this.forgetTap();
    this.keypad.offerKeyboard(options.keyboard);
    this.enter(options.edit || (focused && from !== 'waiting') ? 'numpad' : 'waiting');
    if (focused && from === 'keyboard') {
      this.refocus();
    }
  }

  /** The input closes. */
  stop(): void {
    this.open = false;
    this.forgetTap();
    this.enter('waiting');
  }

  /** Show what the pointer in use calls for: nothing, for a mouse. */
  sync(): void {
    const { input, panel } = this.parts;
    const touch = keyboardless();
    const numpad = this.numpadShown;
    // From before the field has the focus: the tap that gives it would bring
    // the keyboard up.
    if (touch && this.state !== 'keyboard') {
      input.setAttribute('inputmode', 'none');
    } else {
      input.removeAttribute('inputmode');
    }
    this.keypad.setShown(numpad);
    this.numpadBtn.classList.toggle('hidden', !(touch && this.open && this.state === 'keyboard'));
    for (const name of PANEL_WIDTH) {
      panel.classList.toggle(name, numpad);
    }
    panel.classList.toggle(ROW_SURFACE, !numpad);
    panel.classList.toggle(NUMPAD_SURFACE, numpad);
    input.classList.toggle('flex-1', numpad);
    // A window narrower than the row takes it out of the field.
    input.classList.toggle('min-w-0', touch);
  }

  private enter(state: EntryState): void {
    const shown = !this.keypad.element.classList.contains('hidden');
    this.state = state;
    this.sync();
    if (shown !== this.numpadShown) {
      this.parts.onChange?.();
    }
  }

  /**
   * Select the value the tap landed on. Twice: Chromium drops a selection
   * that was pressed on once the click has been handled, and a field that is
   * used again can still have its last one (its text may be the same).
   */
  private selectTapped(): void {
    const { input, isTyping } = this.parts;
    input.select();
    setTimeout(() => {
      if (document.activeElement === input && !isTyping() && input.selectionStart === input.selectionEnd) {
        input.select();
      }
    });
  }

  /** A tap on the field: the numpad, unless something is typing already. */
  private openNumpad(): void {
    this.forgetTap();
    if (this.open && this.state === 'waiting' && keyboardless()) {
      this.parts.placement.resize(() => this.enter('numpad'));
    }
  }

  /** One of the two switches was pressed, inside whose click the field has to take the focus. */
  private use(state: 'numpad' | 'keyboard'): void {
    this.parts.placement.resize(() => this.enter(state));
    this.refocus();
  }

  /**
   * Have the browser look at `inputmode` again. It does when a field takes
   * the focus, and iOS not reliably while the field has it: so the focus is
   * let go and taken back, the caret where it was.
   */
  private refocus(): void {
    const { input } = this.parts;
    this.refocusing = true;
    keepingSelection(input, () => {
      input.blur();
      input.focus();
    });
    this.refocusing = false;
  }

  private awaitClick(): void {
    if (this.state !== 'waiting' || !this.open || !keyboardless()) {
      return;
    }
    if (this.clickGrace !== null) {
      clearTimeout(this.clickGrace);
    }
    this.clickGrace = setTimeout(() => {
      this.clickGrace = null;
      // Still held: its end asks again.
      if (document.activeElement === this.parts.input && !contactIsDown()) {
        this.openNumpad();
      }
    }, CLICK_GRACE_MS);
  }

  private forgetTap(): void {
    this.selectOnTap = false;
    if (this.clickGrace !== null) {
      clearTimeout(this.clickGrace);
      this.clickGrace = null;
    }
  }
}
