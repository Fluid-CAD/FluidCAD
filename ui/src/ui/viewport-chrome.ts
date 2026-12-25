import { onInputModeChange, penModeOn, penSeen, setPenMode } from '../input/input-mode';
import { ICON_PENCIL } from './icons';

type Listener = (dialogOpen: boolean) => void;

/**
 * Tracks whether a feature dialog is docked in the top-right corner of the
 * viewport. While one is open the settings / fit-to-view / parameters button
 * stack hides, so the dialog can sit directly under the viewport gizmo instead
 * of being pushed below the buttons.
 *
 * Dialogs register by id so overlapping open/close sequences (e.g. an edit
 * dialog handing off to another) can't leave the buttons hidden for good.
 */
type DialogsListener = (openIds: ReadonlySet<string>) => void;

class ViewportChrome {
  private openDialogs = new Set<string>();
  private listeners = new Set<Listener>();
  private dialogsListeners = new Set<DialogsListener>();

  get dialogOpen(): boolean {
    return this.openDialogs.size > 0;
  }

  /** The open dialogs' ids, as {@link subscribeDialogs} reports them. */
  get openDialogIds(): ReadonlySet<string> {
    return new Set(this.openDialogs);
  }

  /**
   * The open dialogs' root elements — for overlays that share screen space
   * with the mobile bottom sheet and need to measure clear of it.
   */
  get openDialogElements(): HTMLElement[] {
    return [...this.openDialogs]
      .map(id => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null);
  }

  setDialogOpen(id: string, open: boolean): void {
    const wasOpen = this.dialogOpen;
    const had = this.openDialogs.has(id);
    if (open) {
      this.openDialogs.add(id);
    } else {
      this.openDialogs.delete(id);
    }
    if (wasOpen !== this.dialogOpen) {
      for (const fn of this.listeners) {
        fn(this.dialogOpen);
      }
    }
    if (had !== open) {
      for (const fn of this.dialogsListeners) {
        fn(this.openDialogs);
      }
    }
  }

  /**
   * Subscribe to every change of the open set — which dialogs, not just
   * whether any is open — for a dialog that must step aside when another
   * one arrives.
   */
  subscribeDialogs(fn: DialogsListener): () => void {
    this.dialogsListeners.add(fn);
    return () => {
      this.dialogsListeners.delete(fn);
    };
  }

  /** Subscribe and receive the current state immediately. */
  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.dialogOpen);
    return () => {
      this.listeners.delete(fn);
    };
  }
}

export const viewportChrome = new ViewportChrome();

/**
 * How much room the pen mode button takes left of the view sphere while it
 * shows, published on `<html>` (`0px` while it does not): a bar laid across
 * the top of the scene ends short of it (the sketch constraint bar, where
 * the window is tight).
 */
const PEN_TOGGLE_CLEAR_VARIABLE = '--fluidcad-pen-toggle-clear';

const PEN_MODE_BTN = 'btn btn-sm rounded-full gap-1 px-3 font-normal whitespace-nowrap';
const PEN_MODE_ON = `${PEN_MODE_BTN} btn-soft btn-primary`;
const PEN_MODE_OFF = `${PEN_MODE_BTN} panel-bg border border-base-content/10 text-base-content/60`;

/**
 * The switch for pen mode (input/input-mode.ts): the pen acts on the model,
 * fingers move the view.
 *
 * The mode switches itself on at the first pen contact, and a mode nobody
 * asked for has to be seen and has to be reversible: from that contact on
 * this button stands beside the view sphere, says which way the mode is, and
 * flips it. It is spelled out, not an icon alone — a finger gets no tooltip
 * to read a bare icon by. Where no pen has ever touched the screen there is
 * no mode to speak of and no button.
 *
 * A flip is the user's choice from then on (input-mode.ts keeps it for the
 * next page, the app saves it with the preferences). A page that begins
 * with the mode left on shows the button from the start, before any pen:
 * fingers already select nothing there. One that begins with it left off
 * shows it at the first pen contact, as ever — the mode stays off.
 *
 * It stands apart from the button stack under the sphere on purpose: that
 * stack steps aside while a feature dialog is docked there, which is when a
 * finger that selects nothing most needs explaining.
 */
export class PenModeToggle {
  readonly element: HTMLButtonElement;
  private readonly wrapper: HTMLDivElement;
  private readonly unsubscribe: () => void;

  constructor(container: HTMLElement) {
    this.wrapper = document.createElement('div');
    // Left of the view sphere (80 px wide, 10 px in from the top-right of
    // the scene), level with its upper half.
    this.wrapper.className = 'absolute right-[calc(var(--fluidcad-scene-right,0px)+98px)] top-[calc(var(--fluidcad-chrome-top,104px)+14px)] z-[100] select-none';
    this.element = document.createElement('button');
    this.element.type = 'button';
    this.element.dataset.role = 'pen-mode';
    this.element.setAttribute('aria-label', 'Pen mode');
    this.element.addEventListener('click', () => setPenMode(!penModeOn()));
    this.wrapper.appendChild(this.element);
    container.appendChild(this.wrapper);
    this.unsubscribe = onInputModeChange(() => this.sync());
    this.sync();
  }

  dispose(): void {
    this.unsubscribe();
    this.wrapper.remove();
    document.documentElement.style.removeProperty(PEN_TOGGLE_CLEAR_VARIABLE);
  }

  private sync(): void {
    const on = penModeOn();
    this.wrapper.style.display = penSeen() ? '' : 'none';
    this.element.className = on ? PEN_MODE_ON : PEN_MODE_OFF;
    this.element.setAttribute('aria-pressed', String(on));
    this.element.title = on
      ? 'Pen mode is on: the pen selects and drags, fingers only move the view. Press to let fingers select too.'
      : 'Pen mode is off: fingers select and drag as the pen does. Press to keep fingers to moving the view.';
    this.element.innerHTML = `${ICON_PENCIL}<span>${on ? 'Pen mode' : 'Pen mode off'}</span>`;
    // Its width and the gap to the sphere; read after the label is in, since the two labels differ.
    document.documentElement.style.setProperty(
      PEN_TOGGLE_CLEAR_VARIABLE,
      penSeen() ? `${this.wrapper.offsetWidth + 8}px` : '0px',
    );
  }
}
