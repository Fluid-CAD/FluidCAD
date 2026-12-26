import { exceedsTapSlop, longPressMs } from '../input/pointer-kind';
import {
  contactIsDown, createEntryButton, ENTRY_ICONS, FloatingEntryPlacement, keyboardless,
} from './value-entry-touch';
import { ValueSelection } from './value-selection';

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
 * Until then the browser is kept from the field's touches as well: a tap
 * would leave a caret handle on it, a tap on selected text and a long press
 * the system's menu over the numpad. The field lets them through to its row,
 * and {@link KeypadEntry} answers them there.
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
 * The keys, typing into `input`: over what is selected (`selection`, or a
 * range of the browser's), else at the caret, and announced by the field's
 * own `input` event, so its owner cannot tell them from a keyboard's. Created
 * hidden.
 */
export class ValueKeypad {
  readonly element: HTMLDivElement;
  private readonly buttons = new Map<KeypadKey, HTMLButtonElement>();

  constructor(
    private readonly input: HTMLInputElement,
    private readonly selection: ValueSelection,
    private readonly onKeyboard: () => void,
  ) {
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
    // Chrome on Android gives a button that is held down the focus, whatever
    // became of its `mousedown`.
    this.element.addEventListener('focusin', () => keepingSelection(this.input, () => this.input.focus()));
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
    const all = this.selection.held;
    const end = all ? input.value.length : input.selectionEnd ?? input.value.length;
    let start = all ? 0 : input.selectionStart ?? end;
    this.selection.release();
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
 * The numpad opens at the click; without one (a long press clicks nothing) it
 * opens after this. Not sooner: the numpad can move the editor, and a click
 * still on its way would land on a key.
 */
const CLICK_GRACE_MS = 350;

/** What a press on the field is made of, as the row hears it. */
const FIELD_PRESS_EVENTS = [
  'pointerdown', 'pointerup', 'pointercancel', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu',
] as const;

export type KeypadEntryParts = {
  /** The field: directly in `row`, with nothing between the two. */
  input: HTMLInputElement;
  /** The box the row and the numpad under it share: what `placement` places. */
  panel: HTMLElement;
  /** The field's row, which gets the button back to the numpad, and the field's touches. */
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
  /** The selection of the field's value: what the owner selects it with. */
  readonly selection: ValueSelection;
  private readonly keypad: ValueKeypad;
  private readonly numpadBtn: HTMLButtonElement;
  private state: EntryState = 'waiting';
  private open = false;
  /** The field is being blurred and focused again, and has not been left. */
  private refocusing = false;
  /** When a finger or a pen landed on the field, while it is down there or its click has not come yet. */
  private pressedAt: number | null = null;
  /** The touch that is down on the field, and where it landed. */
  private touch: { id: number; x: number; y: number } | null = null;
  private clickGrace: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly parts: KeypadEntryParts) {
    const { input, panel, row } = parts;
    this.selection = new ValueSelection(input, () => !this.coversField);
    this.keypad = new ValueKeypad(input, this.selection, () => this.use('keyboard'));
    panel.appendChild(this.keypad.element);
    this.numpadBtn = createEntryButton('numpad', 'Back to the number pad', () => this.use('numpad'));
    row.appendChild(this.numpadBtn);

    // On the way down, before the field's own listeners and before anything
    // behind the editor.
    for (const name of FIELD_PRESS_EVENTS) {
      row.addEventListener(name, (e) => this.onRowEvent(e), true);
    }
    row.addEventListener('touchstart', (e) => this.onTouchStart(e), { capture: true, passive: false });
    row.addEventListener('touchend', (e) => this.onTouchEnd(e), true);
    row.addEventListener('touchcancel', () => this.forgetTap(), true);
    // Left with nothing typed, the input is a readout again, free to follow
    // the drawing: without the numpad, as the device's keyboard would go. A
    // blur that leaves the field the active element is the window's own.
    input.addEventListener('blur', (e) => {
      // To a key that is held down, which gives it straight back.
      if (e.relatedTarget instanceof Node && this.keypad.element.contains(e.relatedTarget)) {
        return;
      }
      if (!this.refocusing && this.state !== 'waiting' && !parts.isTyping() && document.activeElement !== input) {
        this.selection.release();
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
    this.selection.release();
    this.enter('waiting');
  }

  /** Show what the pointer in use calls for: nothing, for a mouse. */
  sync(): void {
    const { input, panel } = this.parts;
    const touch = keyboardless();
    const numpad = this.numpadShown;
    // From before the field has the focus: the tap that gives it would bring
    // the keyboard up.
    if (this.coversField) {
      input.setAttribute('inputmode', 'none');
      input.setAttribute('virtualkeyboardpolicy', 'manual');
    } else {
      input.removeAttribute('inputmode');
      input.removeAttribute('virtualkeyboardpolicy');
    }
    input.classList.toggle('pointer-events-none', this.coversField);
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
   * Whether a finger's or a pen's presses on the field are answered here and
   * never reach the browser's own handling of a text field. Not with the
   * device's keyboard up: there a tap places the caret, and a long press
   * selects text to be copied or pasted over.
   */
  private get coversField(): boolean {
    return keyboardless() && this.state !== 'keyboard';
  }

  private onRowEvent(e: MouseEvent): void {
    if (!this.coversField || !this.isOnField(e.target, e.clientX, e.clientY)) {
      return;
    }
    switch (e.type) {
      case 'pointerdown':
        this.pressedAt = performance.now();
        return;
      case 'pointerup':
        this.awaitClick();
        return;
      case 'pointercancel':
        this.forgetTap();
        return;
      case 'mousedown':
        // The row takes no focus, and a press on it would take the field's.
      case 'contextmenu':
        e.preventDefault();
        break;
      case 'click':
        this.endPress();
        break;
    }
    e.stopPropagation();
  }

  /**
   * The browser makes nothing of a touch on the field: no click, and no long
   * press, with which Chrome on Android takes the focus from the field
   * before anybody hears of it, and the numpad with it. A pen that sends no
   * touch events (on Windows) has its click instead, and so has a screen
   * reader.
   */
  private onTouchStart(e: TouchEvent): void {
    const [touch] = e.changedTouches;
    if (!this.coversField || !this.isOnField(e.target, touch.clientX, touch.clientY)) {
      return;
    }
    e.preventDefault();
    this.touch = { id: touch.identifier, x: touch.clientX, y: touch.clientY };
  }

  /** A touch that stayed where it landed is what its click would have been. */
  private onTouchEnd(e: TouchEvent): void {
    const start = this.touch;
    const end = Array.from(e.changedTouches).find((touch) => touch.identifier === start?.id);
    if (!start || !end) {
      return;
    }
    if (this.coversField && !exceedsTapSlop(end.clientX - start.x, end.clientY - start.y)) {
      this.endPress();
    } else {
      this.forgetTap();
    }
  }

  /** The press was one on the field: a tap, however long, for a readout that waits for it. With the numpad open a long one does nothing. */
  private endPress(): void {
    const long = this.pressedAt !== null && performance.now() - this.pressedAt >= longPressMs();
    this.forgetTap();
    if (!long || this.state === 'waiting') {
      this.tapField();
    }
  }

  /** On the field: let through by it to the row, or a screen reader's click, which goes to the element itself. */
  private isOnField(target: EventTarget | null, x: number, y: number): boolean {
    const { input, row } = this.parts;
    if (target === input) {
      return true;
    }
    const box = input.getBoundingClientRect();
    return target === row && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  }

  /**
   * A tap on the field. The one that brings the focus opens it as it opens
   * with a keyboard, its value selected for the first key to replace. One
   * after that is the way out of a value half kept: it changes between
   * replacing all of it and going on behind it.
   */
  private tapField(): void {
    const { input, isTyping } = this.parts;
    if (document.activeElement !== input) {
      keepingSelection(input, () => input.focus());
      if (!isTyping()) {
        this.selection.selectAll();
      }
    } else if (this.state !== 'numpad') {
      // Typed into by a keyboard before it was ever tapped: that goes on.
      if (!isTyping()) {
        this.selection.selectAll();
      }
    } else if (this.selection.held) {
      this.selection.continueAtEnd();
    } else {
      this.selection.selectAll();
    }
    this.openNumpad();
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
    const { input } = this.parts;
    if (state === 'numpad' && input.selectionStart !== input.selectionEnd) {
      // Text selected by a long press while the keyboard was up: the browser's
      // selection, and its menu with it, ends with that keyboard.
      if (input.selectionStart === 0 && input.selectionEnd === input.value.length) {
        this.selection.selectAll();
      } else {
        this.selection.continueAtEnd();
      }
    }
    this.parts.placement.resize(() => this.enter(state));
    this.refocus();
    if (state === 'numpad') {
      // Chrome on Android keeps a keyboard that is up, whatever the mode says
      // by now, until it is told: which a field of the manual policy may.
      (navigator as { virtualKeyboard?: { hide(): void } }).virtualKeyboard?.hide();
    }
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

  /** The press on the field has ended: its click opens the numpad, or this does if none comes. */
  private awaitClick(): void {
    if (this.pressedAt === null || this.state !== 'waiting' || !this.open) {
      return;
    }
    if (this.clickGrace !== null) {
      clearTimeout(this.clickGrace);
    }
    this.clickGrace = setTimeout(() => {
      this.clickGrace = null;
      // Pressed again: that one's end asks again.
      if (this.pressedAt !== null && this.coversField && !contactIsDown()) {
        this.tapField();
      }
    }, CLICK_GRACE_MS);
  }

  private forgetTap(): void {
    this.pressedAt = null;
    this.touch = null;
    if (this.clickGrace !== null) {
      clearTimeout(this.clickGrace);
      this.clickGrace = null;
    }
  }
}
