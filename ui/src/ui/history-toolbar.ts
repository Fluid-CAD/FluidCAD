import type { Navbar } from './navbar';
import { ICON_UNDO, ICON_REDO } from './icons';
import { TOOLBAR_BTN_BASE, TOOLBAR_BTN_LABEL } from './toolbar-styles';
import { formatShortcut } from './shortcut-manager';

/**
 * The history keys, registered by main.ts on the global ShortcutManager and
 * shown in the tooltips here. `mod+z`/`mod+shift+z` are the platform pair;
 * `ctrl+y` is the Windows/Linux redo habit.
 */
export const HISTORY_SHORTCUTS = {
  undo: 'mod+z',
  redo: 'mod+shift+z',
  redoAlt: 'ctrl+y',
} as const;

export interface HistoryToolbarHandlers {
  onUndo: () => void;
  onRedo: () => void;
}

/**
 * The editor-history group — Undo/Redo, first on the bar. The buttons drive
 * the attached editor's native undo stack (every UI-applied operation lands
 * there as one edit), so they work only while an editor host announces the
 * capability ({@link setAvailable}).
 *
 * A page that hosts the editor itself (`editorExpected`) announces it only
 * once the editor has loaded, seconds after the bar is up. The group leads
 * the bar, so showing it then would push every tool sideways under a finger
 * already on its way: there it is on the bar from the first frame, greyed
 * until the editor answers and whenever it is gone again, and it leaves only
 * when there will be no editor ({@link editorFailed}). On any other page the
 * group stays hidden until a host announces itself, which on a server
 * without an editor (standalone serve, hub) is never.
 *
 * The `immune` flag keeps it reachable while the sketch toolbar owns the bar,
 * and `mode: 'all'` keeps it on the bar in both the part and assembly
 * workbenches — history is source-level, so it applies to either scene kind.
 *
 * Once available, the buttons stay enabled even when there is nothing left to
 * undo — neither editor exposes its stack depth cheaply — and simply no-op at
 * the ends of the history, like mashing Ctrl+Z in the editor would.
 */
export class HistoryToolbar {
  private navbar: Navbar;
  private available = false;
  private editorExpected: boolean;
  /** Greys or enables each button, with the tooltip to match. */
  private readonly syncButtons: (() => void)[] = [];

  constructor(navbar: Navbar, handlers: HistoryToolbarHandlers, opts: { editorExpected?: boolean } = {}) {
    this.navbar = navbar;
    this.editorExpected = opts.editorExpected ?? false;
    const group = navbar.addGroup('history', { visible: this.editorExpected, immune: true, mode: 'all' });
    this.addButton(group, ICON_UNDO, 'Undo', HISTORY_SHORTCUTS.undo, handlers.onUndo);
    this.addButton(group, ICON_REDO, 'Redo', HISTORY_SHORTCUTS.redo, handlers.onRedo);
  }

  /** Whether the attached editor has declared undo/redo support. */
  get isAvailable(): boolean {
    return this.available;
  }

  /** The attached editor has declared undo/redo support, or is gone. */
  setAvailable(available: boolean): void {
    if (this.available === available) {
      return;
    }
    this.available = available;
    for (const sync of this.syncButtons) {
      sync();
    }
    this.syncGroup();
  }

  /** This page's editor could not be loaded: nothing is left to hold the group's place for. */
  editorFailed(): void {
    this.editorExpected = false;
    this.syncGroup();
  }

  private syncGroup(): void {
    this.navbar.setGroupVisible('history', this.editorExpected || this.available);
  }

  private addButton(group: HTMLElement, icon: string, label: string, shortcut: string, onClick: () => void): void {
    const button = document.createElement('button');
    button.className = TOOLBAR_BTN_BASE;
    button.setAttribute('aria-label', label);
    button.innerHTML =
      `<span class="w-7 h-7 shrink-0 flex items-center justify-center [&>svg]:w-6 [&>svg]:h-6">${icon}</span>`
      + `<span class="${TOOLBAR_BTN_LABEL}">${label}</span>`;
    button.addEventListener('click', onClick);
    const wrap = document.createElement('span');
    wrap.className = 'tooltip tooltip-bottom shrink-0';
    wrap.appendChild(button);
    group.appendChild(wrap);
    const sync = () => {
      button.disabled = !this.available;
      // The keys are not bound either while the button is greyed, so the tooltip says why instead.
      wrap.dataset.tip = this.available ? `${label} (${formatShortcut(shortcut)})` : `${label} (not ready)`;
    };
    this.syncButtons.push(sync);
    sync();
  }
}
