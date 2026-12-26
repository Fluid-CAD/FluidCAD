import { lastPointerKind, onPointerKindChange } from '../input/pointer-kind';

/**
 * One on-screen key: a chip that does what a key does, for the hands that
 * have no keyboard under them.
 */
export type TouchChipSpec = {
  id: string;
  /** What the chip shows: the key's letter, or a short word. */
  label: string;
  /** What the chip does, in full: read out, and shown as its tooltip. */
  ariaLabel: string;
  /**
   * A latching chip: on at a tap and off at the next, where its key is HELD.
   * A finger cannot hold a modifier while a pen draws (an iPad stops sending
   * fingers once its pencil is down), so on screen a modifier is a state.
   */
  toggle?: boolean;
  /** The tap. For a key's chip: the very code the key runs. */
  onPress(): void;
};

const ROW_CLASS = 'absolute pointer-events-auto panel-bg border border-base-content/10 '
  + 'flex items-center shadow-lg select-none hidden';
/**
 * Pills both, like the readouts over the scene. A tool's keys are a row inside
 * one, with air around them. What belongs to one thing in the drawing is a
 * popup beside it, filled by its chip, which is wide enough at the sides for a
 * short word to be a pill still and no circle.
 */
const LOOKS = {
  pill: { row: 'rounded-full p-1 gap-1', chip: 'rounded-full px-3 comfortable:px-4' },
  popup: { row: 'rounded-full', chip: 'rounded-full border-0 px-4 comfortable:px-6' },
};
/**
 * 32 px and no less under the compact density, whatever its tokens make of
 * `btn-sm`: a chip is pressed by a finger. 44 px under the comfortable one,
 * like every other control a finger is given there; the row is 12 px taller
 * for it, and what is stacked over a row of chips steps up by as much
 * (`--fluidcad-chip-row-grow` in styles.css). `touch-manipulation` keeps a
 * quick second tap a tap instead of the browser's double-tap gesture.
 */
const CHIP_CLASS = 'btn btn-sm h-8 min-h-8 min-w-8 font-medium touch-manipulation '
  + 'comfortable:h-11 comfortable:min-h-11 comfortable:min-w-11';
const CHIP_OFF = 'btn-ghost';
const CHIP_ON = 'btn-primary';

/**
 * The on-screen twins of a tool's keys — Escape, a modifier, an axis letter —
 * as a row of chips over the scene.
 *
 * Shown only when both hold: the owner needs them ({@link setNeeded}: its
 * tool is in the state the keys work in), and the pointer in use is a finger
 * or a pen. The second follows the pointer event by event, both ways: the
 * row appears at the first touch or pen event and goes again when a mouse
 * moves. A mouse comes with a keyboard, and its user is shown nothing new; a
 * touch screen that was brushed once does not leave the chips up for the
 * session either.
 *
 * The owner places {@link element} (it is `position: absolute` in the
 * container given) and wires each chip to the code its key runs.
 */
export class TouchChips {
  readonly element: HTMLDivElement;
  private readonly buttons = new Map<string, HTMLButtonElement>();
  private readonly unsubscribe: () => void;
  private needed = false;
  private shown = false;
  /** Called when the row goes from hidden to shown, for the owner to place it. */
  onShow: (() => void) | null = null;

  constructor(
    container: HTMLElement,
    specs: readonly TouchChipSpec[],
    options: { label: string; className?: string; look?: keyof typeof LOOKS },
  ) {
    const look = LOOKS[options.look ?? 'pill'];
    this.element = document.createElement('div');
    this.element.className = [ROW_CLASS, look.row, options.className].filter(Boolean).join(' ');
    this.element.setAttribute('role', 'toolbar');
    this.element.setAttribute('aria-label', options.label);
    this.element.dataset.ref = 'touch-chips';

    for (const spec of specs) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `${CHIP_CLASS} ${look.chip} ${CHIP_OFF}`;
      button.textContent = spec.label;
      button.title = spec.ariaLabel;
      button.setAttribute('aria-label', spec.ariaLabel);
      button.dataset.chip = spec.id;
      if (spec.toggle) {
        button.setAttribute('aria-pressed', 'false');
      }
      // A press on a chip takes no focus: a value field open beside it keeps
      // the caret (and the on-screen keyboard), and Space or Enter typed next
      // does not press the chip again. Same as the expression input's P.
      button.addEventListener('mousedown', (e) => e.preventDefault());
      button.addEventListener('click', () => spec.onPress());
      this.buttons.set(spec.id, button);
      this.element.appendChild(button);
    }
    container.appendChild(this.element);
    this.unsubscribe = onPointerKindChange(() => this.sync());
  }

  /** Whether the row is on screen now. */
  get isShown(): boolean {
    return this.shown;
  }

  /** The owner's half of the rule: the keys these chips stand for work now. */
  setNeeded(needed: boolean): void {
    if (this.needed === needed) {
      return;
    }
    this.needed = needed;
    this.sync();
  }

  /** Show or leave out one chip of the row (a key that works only part of the time). */
  setChipShown(id: string, shown: boolean): void {
    this.buttons.get(id)?.classList.toggle('hidden', !shown);
  }

  /** A latching chip's state, or which of several exclusive chips is on. */
  setPressed(id: string, pressed: boolean): void {
    const button = this.buttons.get(id);
    if (!button) {
      return;
    }
    button.setAttribute('aria-pressed', String(pressed));
    button.classList.toggle(CHIP_ON, pressed);
    button.classList.toggle(CHIP_OFF, !pressed);
  }

  /**
   * What a chip shows and says, for a key whose meaning follows the owner's
   * state: Escape ends a chain while one is open and puts the tool away
   * otherwise.
   */
  setLabel(id: string, label: string, ariaLabel?: string): void {
    const button = this.buttons.get(id);
    if (!button) {
      return;
    }
    if (button.textContent !== label) {
      button.textContent = label;
    }
    if (ariaLabel !== undefined && button.title !== ariaLabel) {
      button.title = ariaLabel;
      button.setAttribute('aria-label', ariaLabel);
    }
  }

  /** The chip's button, for tests and for an owner that needs its box. */
  chip(id: string): HTMLButtonElement | null {
    return this.buttons.get(id) ?? null;
  }

  dispose(): void {
    this.unsubscribe();
    this.element.remove();
  }

  private sync(): void {
    const shown = this.needed && lastPointerKind() !== 'mouse';
    if (shown === this.shown) {
      return;
    }
    this.shown = shown;
    this.element.classList.toggle('hidden', !shown);
    if (shown) {
      this.onShow?.();
    }
  }
}
