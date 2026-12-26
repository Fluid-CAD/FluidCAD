import { ICON_CHEVRON_DOWN, ICON_PIN, ICON_PINNED_OFF } from '../../ui/icons';
import { iconUrl } from '../../ui/icon-url';
import type { Navbar } from '../../ui/navbar';
import type { NavbarMode } from '../../ui/navbar/navbar';
import { ICON_IMG_FALLBACK } from '../../ui/object-icons';
import { engineImages } from '../../engine-transport/engine-images';
import { showPopupMenu } from '../../ui/popup-menu';
import { isShownOnBar } from '../../ui/quick-find/tool-index';
import type { ToolbarPins } from '../../ui/toolbar-pins';
import {
  TOOLBAR_BTN_ACTIVE, TOOLBAR_BTN_BASE, TOOLBAR_BTN_DISABLED, TOOLBAR_BTN_ICON, TOOLBAR_BTN_LABEL,
} from '../../ui/toolbar-styles';
import { viewportChrome } from '../../ui/viewport-chrome';
import { commandRegistry, type CommandHandle, type CommandRegistry, type CommandSpec } from '../../workspace/commands';
import type { FeatureLauncher } from './feature-button';
import type { SketchHideable } from './finish-sketch-button';

/** Where a toolbar dropdown sits and what its button says. */
export type ToolMenuButtonOptions = {
  /** The navbar group the button sits in. */
  group: string;
  /** The navbar group the button's group goes ahead of, once that one is registered. */
  before?: string;
  /** The bench the button and its dropdown show on (default `'part'`). */
  mode?: NavbarMode;
  /** The button's label on the toolbar. */
  label: string;
  /** The button's icon, a toolbar icon name for `iconUrl`. */
  icon: string;
  /** The button's tooltip and aria label. */
  tip: string;
  /** The button wrapper's `data-tool`. */
  tool: string;
  /** The dropdown's `data-role` (default `<tool>-menu`). */
  role?: string;
  /** What the dropdown says with nothing listed. */
  emptyText: string;
  /** Columns of the grid (default two). */
  columns?: 2 | 3;
  /** The toolbar's pins: given, each cell carries a pin that puts it on the bar. */
  pins?: ToolbarPins;
  /** What the dropdown says with every entry pinned to the toolbar. */
  allPinnedText?: string;
  /** Where its tools are registered as commands (default the page's {@link commandRegistry}). */
  commands?: CommandRegistry;
};

/** Where a {@link ToolMenu} sits, what it says, and how Quick Find lists its tools. */
export type ToolMenuOptions = ToolMenuButtonOptions & {
  /** The Quick Find bench its tools list under: `'Curves'`, `'Surfaces'`. */
  bench: string;
  /** The command id's head, and Quick Find's: `<prefix>:<cell id>` (`'part'` for built-in tools). */
  quickFindPrefix: string;
};

/** What every cell of a toolbar dropdown shows. */
export type ToolMenuCellLook = {
  /** The tool's id; null for an entry that has none. */
  id: string | null;
  label: string;
  iconSrc: string;
  /** The cell's aria label, and its tooltip when there is no {@link description}. */
  tip: string;
  /** What the tool does: the cell's tooltip in place of {@link tip}. */
  description?: string;
  /** An entry that can't be offered: greyed, its tooltip saying why. */
  disabled?: boolean;
};

/** How one tool shows in a {@link ToolMenu}. */
export type ToolMenuCellSpec = ToolMenuCellLook & {
  /** The tool's slug (`helix`, `intersection-curve`): the cell's `data-tool` and its Quick Find id's tail. */
  id: string;
  /** Lower first; cells without one follow in insertion order. */
  order?: number;
};

/** What a cell tells its dropdown. */
export type ToolMenuCellEvents<C> = {
  press(cell: C): void;
  activeChange(): void;
  remove(cell: C): void;
  /** Its pin was clicked in the dropdown (absent: the menu has no pins, the cell no pin). */
  pin?(cell: C): void;
  /** Unpin was picked from its right-click on the bar. */
  unpin?(cell: C): void;
};

// The dropdown hangs off the button like the sketch toolbar's option menus
// (same surface, border and shadow), but from the page body: the bar clips
// its track sideways, and a grid near either end of it must stay whole.
const PANEL =
  'fixed z-[1200] p-1.5 overflow-y-auto max-w-[calc(100vw-16px)] '
  + 'panel-bg border border-base-content/10 rounded-md shadow-[0_4px_12px_rgba(0,0,0,0.4)]';
/** The grid by its column count: columns that narrow (labels truncating) only when the window can't fit them. */
const GRIDS: Record<2 | 3, string> = {
  2: 'grid grid-cols-[repeat(2,minmax(0,7rem))] gap-1',
  3: 'grid grid-cols-[repeat(3,minmax(0,5.5rem))] gap-1',
};
// The toolbar's own idle and armed looks, stretched to the cell.
const CELL_SHAPE = `btn btn-sm h-auto w-full min-w-0 flex-col gap-1 px-1 py-2 ${TOOLBAR_BTN_DISABLED}`;
const CELL_BASE = `${CELL_SHAPE} btn-ghost text-base-content/70`;
const CELL_ACTIVE = `${CELL_SHAPE} btn-soft btn-primary`;
const CELL_LABEL = 'block max-w-full truncate text-[11px] leading-tight';
/** A cell's pin, at its corner, showing while the cell is hovered or the pin has focus. */
const CELL_PIN =
  'btn btn-ghost btn-xs btn-square size-5 min-h-0 comfortable:size-8 absolute top-0.5 right-0.5 text-base-content/45 '
  + 'hover:text-base-content [&>svg]:size-3.5 opacity-0 group-hover/cell:opacity-100 focus-visible:opacity-100';
/** A cell pinned to the toolbar wears a toolbar button's look, in its tooltip wrapper. */
const PINNED_WRAP = 'tooltip tooltip-bottom shrink-0';

/** Clearance from the window's edges, in pixels. */
const EDGE = 8;
/** Gap between the button and the dropdown, in pixels. */
const GAP = 6;

/**
 * One tool in a dropdown's grid: its icon over its label, the click that
 * opens its dialog, and the armed styling while that dialog is open. The
 * dialog drives it as it would its own toolbar button — and once the tool
 * is pinned to the toolbar, it is one, on the bar: a right-click there
 * unpins it. In the grid a pin at its corner pins it.
 *
 * The tool is a command ({@link CommandRegistry}): what the dialog sets on
 * the cell — greyed, refused, armed — the cell sets on its command, which
 * Quick Find shows.
 */
export class ToolMenuCell<S extends ToolMenuCellLook = ToolMenuCellSpec> implements FeatureLauncher {
  onClick?: () => void;

  /** The grid cell — it carries the tooltip, so a greyed entry still explains itself. */
  readonly el: HTMLDivElement;
  protected readonly button: HTMLButtonElement;
  protected readonly label: HTMLSpanElement;
  /** The pin at the cell's corner, for a menu with pins. */
  private readonly pinButton: HTMLButtonElement | null = null;
  private _active = false;
  /** Greyed by its dialog ({@link setDisabled}): the tool has nothing to work on. */
  private _unavailable = false;
  /** Why the part at hand cannot take the tool ({@link setBlocked}); null while it can. */
  private _blocked: string | null = null;
  private _pinned = false;
  /** The command the tool is, once its menu registered it. */
  private _command: CommandHandle | null = null;

  constructor(
    readonly spec: S,
    tool: string | undefined,
    private readonly events: ToolMenuCellEvents<ToolMenuCell<S>>,
  ) {
    this.el = document.createElement('div');
    if (tool !== undefined) {
      this.el.dataset.tool = tool;
    }
    this.button = document.createElement('button');
    this.button.setAttribute('aria-label', spec.tip);
    this.button.disabled = this.disabled;
    this.button.innerHTML = `<img src="${engineImages.srcOf(spec.iconSrc)}" ${ICON_IMG_FALLBACK} class="${TOOLBAR_BTN_ICON}" alt="" />`;
    this.label = document.createElement('span');
    this.label.textContent = spec.label;
    this.button.appendChild(this.label);
    this.button.addEventListener('click', () => this.events.press(this));
    this.el.appendChild(this.button);
    if (events.pin) {
      this.pinButton = document.createElement('button');
      this.pinButton.type = 'button';
      this.pinButton.dataset.ref = 'pin';
      this.pinButton.className = CELL_PIN;
      this.pinButton.innerHTML = ICON_PIN;
      this.pinButton.title = 'Pin to the toolbar';
      this.pinButton.setAttribute('aria-label', `Pin ${spec.label} to the toolbar`);
      this.pinButton.addEventListener('click', (e) => {
        e.stopPropagation();
        this.events.pin?.(this);
      });
      this.el.appendChild(this.pinButton);
    }
    if (events.unpin) {
      this.el.addEventListener('contextmenu', (e) => {
        if (!this._pinned) {
          return;
        }
        e.preventDefault();
        showPopupMenu(this.el.closest<HTMLElement>('#fluidcad-viewer') ?? document.body, e, [{
          icon: ICON_PINNED_OFF,
          label: 'Unpin',
          onSelect: () => this.events.unpin?.(this),
        }]);
      });
    }
    this.syncClass();
    this.syncTip();
  }

  /** On the toolbar, pinned there, rather than in the dropdown's grid. */
  get pinned(): boolean {
    return this._pinned;
  }

  /** The command the tool is registered as; null before its menu lists it. */
  get command(): CommandHandle | null {
    return this._command;
  }

  /** Mirror the cell's state into `command` from now on: the menu that lists the cell registered it. */
  bindCommand(command: CommandHandle): void {
    this._command = command;
    this.syncCommand();
  }

  /**
   * Wear the toolbar button's look (pinned to the bar) or the grid cell's;
   * `pinnable` says whether the grid cell shows its pin (an entry with no
   * key to pin it by doesn't).
   */
  setPinned(pinned: boolean, pinnable = true): void {
    this.pinButton?.classList.toggle('hidden', pinned || !pinnable);
    if (this._pinned === pinned) {
      return;
    }
    this._pinned = pinned;
    this.syncClass();
    this.syncTip();
  }

  get active(): boolean {
    return this._active;
  }

  get disabled(): boolean {
    return this.spec.disabled === true || this._unavailable || this._blocked !== null;
  }

  /** Why the cell is refused for the part at hand, when it is. */
  get blockedReason(): string | null {
    return this._blocked;
  }

  setActive(active: boolean): void {
    if (this._active === active) {
      return;
    }
    this._active = active;
    this.syncClass();
    this.syncCommand();
    this.events.activeChange();
  }

  setDisabled(disabled: boolean): void {
    if (this._unavailable === disabled) {
      return;
    }
    this._unavailable = disabled;
    this.button.disabled = this.disabled;
    this.syncClass();
    this.syncCommand();
  }

  setBlocked(reason: string | null): void {
    if (this._blocked === reason) {
      return;
    }
    this._blocked = reason;
    this.button.disabled = this.disabled;
    this.syncClass();
    this.syncTip();
    this.syncCommand();
  }

  /** Take the cell out of the menu for good. */
  remove(): void {
    this.events.remove(this);
  }

  /**
   * Why the command is refused, as Quick Find says it: the reason the cell
   * was blocked for, null while it is not.
   */
  protected commandBlocked(): string | null {
    return this._blocked;
  }

  /** The cell's state on its command: greyed by its dialog or its spec, refused, armed. */
  protected syncCommand(): void {
    if (!this._command) {
      return;
    }
    this._command.setEnabled(this.spec.disabled !== true && !this._unavailable);
    this._command.setBlocked(this.commandBlocked());
    this._command.setPressed(this._active);
  }

  protected syncClass(): void {
    // A greyed cell lets the hover through to the cell, whose tooltip says why.
    const greyed = this.disabled ? ' pointer-events-none' : '';
    if (this._pinned) {
      this.button.className = `${this._active ? TOOLBAR_BTN_ACTIVE : TOOLBAR_BTN_BASE}${greyed}`;
      this.label.className = TOOLBAR_BTN_LABEL;
      this.el.className = PINNED_WRAP;
      return;
    }
    this.button.className = `${this._active ? CELL_ACTIVE : CELL_BASE}${greyed}`;
    this.label.className = CELL_LABEL;
    this.el.className = 'group/cell relative min-w-0 flex';
  }

  /** On the bar the tooltip is the toolbar's own; in the grid, the native one. */
  protected syncTip(): void {
    // A greyed entry's tip says why it can't be offered, so it wins.
    const tip = this._blocked ?? ((!this.spec.disabled && this.spec.description) || this.spec.tip);
    if (this._pinned) {
      this.el.removeAttribute('title');
      this.el.dataset.tip = tip;
    } else {
      delete this.el.dataset.tip;
      this.el.title = tip;
    }
  }
}

/**
 * A toolbar button that opens a grid of tool cells under it: the dropdown
 * every toolbar menu shares. It closes on a cell's click, Escape, a press
 * or a wheel anywhere else, and whenever a dialog opens; it leaves the bar
 * while a sketch is up
 * ({@link setSketchHidden}), and reads as armed while one of its tools'
 * dialogs is open. Each cell is a command ({@link CommandRegistry}) for as
 * long as it is listed, and so in Quick Find.
 *
 * Given the toolbar's pins ({@link ToolMenuButtonOptions.pins}), each cell
 * carries a pin: a pinned tool leaves the dropdown for a button on the bar
 * (where the subclass puts it, beside the other pinned tools of its menu or
 * package), and a right-click there unpins it. Its dialog then arms that
 * button rather than the dropdown's.
 *
 * What a menu lists, in what order, what its empty dropdown says and how
 * Quick Find names its tools are the subclass's: {@link ToolMenu} for the
 * built-in tool menus, `CustomFeaturesMenu` for the project's features.
 */
export abstract class ToolMenuBase<S extends ToolMenuCellLook, C extends ToolMenuCell<S>> implements SketchHideable {
  /** The dropdown just opened (its owner may refresh what it lists). */
  onOpen?: () => void;

  protected readonly wrap: HTMLSpanElement;
  protected readonly button: HTMLButtonElement;
  protected readonly panel: HTMLDivElement;
  protected readonly cells: C[] = [];
  /** The navbar group the button sits in. */
  protected readonly groupKey: string;
  protected readonly mode: NavbarMode;
  protected readonly emptyText: string;
  protected readonly allPinnedText: string;
  protected readonly gridClass: string;
  /** The navbar group's host, the button's and (for a built-in menu) its pinned tools'. */
  protected readonly host: HTMLElement;
  /** The toolbar's pins; null for a menu whose cells don't pin. */
  protected readonly pins: ToolbarPins | null;
  protected sketchHidden = false;
  /** Where the cells are registered as commands. */
  private readonly commands: CommandRegistry;
  private opened = false;
  /** The dialogs open when the dropdown opened — one more closes it. */
  private dialogsAtOpen: ReadonlySet<string> = new Set();

  constructor(protected readonly navbar: Navbar, options: ToolMenuButtonOptions) {
    this.groupKey = options.group;
    this.mode = options.mode ?? 'part';
    this.emptyText = options.emptyText;
    this.allPinnedText = options.allPinnedText
      ?? 'Every tool here is pinned to the toolbar. Right-click a pinned tool to unpin it.';
    this.gridClass = GRIDS[options.columns ?? 2];
    this.pins = options.pins ?? null;
    this.commands = options.commands ?? commandRegistry;
    const group = navbar.getGroup(this.groupKey)
      ?? navbar.addGroup(this.groupKey, { visible: false, mode: this.mode, before: options.before });
    this.host = group;

    this.button = document.createElement('button');
    this.button.className = TOOLBAR_BTN_BASE;
    this.button.setAttribute('aria-label', options.tip);
    this.button.setAttribute('aria-haspopup', 'true');
    this.button.setAttribute('aria-expanded', 'false');
    this.button.innerHTML =
      `<img src="${iconUrl(options.icon)}" ${ICON_IMG_FALLBACK} class="${TOOLBAR_BTN_ICON}" alt="" />`
      + `<span class="${TOOLBAR_BTN_LABEL} flex items-center gap-0.5"><span data-role="menu-label"></span>`
      + `<span class="[&>svg]:size-2.5" aria-hidden="true">${ICON_CHEVRON_DOWN}</span></span>`;
    this.button.querySelector<HTMLSpanElement>('[data-role="menu-label"]')!.textContent = options.label;
    this.button.addEventListener('click', () => this.toggle());
    this.wrap = document.createElement('span');
    this.wrap.className = 'tooltip tooltip-bottom shrink-0';
    this.wrap.dataset.tip = options.tip;
    this.wrap.dataset.tool = options.tool;
    this.wrap.appendChild(this.button);
    group.appendChild(this.wrap);

    this.panel = document.createElement('div');
    this.panel.className = PANEL;
    this.panel.dataset.role = options.role ?? `${options.tool}-menu`;
    // A click on a cell must not pull focus off the editor or the viewport.
    this.panel.addEventListener('mousedown', (e) => e.preventDefault());

    viewportChrome.subscribeDialogs((openIds) => {
      if ([...openIds].some(id => !this.dialogsAtOpen.has(id))) {
        this.close();
      }
    });
    // A pin from any menu, or the stored set reloaded: lay out again (a
    // menu built before its subclass's fields are set waits for its first add).
    this.pins?.subscribe(() => {
      if (this.cells.length > 0) {
        this.layout();
      }
    });
  }

  /**
   * List a tool; the cell stays until its `remove()`. The cell is the
   * launcher a dialog service opens from, and the tool a command: run from
   * Quick Find (or its shortcut) it does what a click on the cell does.
   */
  add(spec: S): C {
    const cell = this.createCell(spec, {
      press: (pressed) => {
        this.close();
        pressed.onClick?.();
      },
      activeChange: () => this.syncActive(),
      remove: (removed) => this.drop(removed as C),
      ...(this.pins ? {
        pin: (pinned: ToolMenuCell<S>) => this.pinCell(pinned as C),
        unpin: (unpinned: ToolMenuCell<S>) => this.unpinCell(unpinned as C),
      } : {}),
    });
    this.cells.push(cell);
    cell.bindCommand(this.commands.register(this.commandSpec(cell), {
      run: () => {
        this.close();
        cell.onClick?.();
      },
      isAvailable: () => this.cellShown(cell),
    }));
    this.layout();
    return cell;
  }

  /** The cells in grid order. */
  get entries(): readonly C[] {
    return [...this.cells];
  }

  get isOpen(): boolean {
    return this.opened;
  }

  /** Whether the button is on the bar. */
  get isVisible(): boolean {
    return !this.sketchHidden;
  }

  /** Armed: one of its listed tools' dialogs is open (a pinned one arms its own button). */
  get isActive(): boolean {
    return this.cells.some(cell => cell.active && !cell.pinned);
  }

  /** Put the tool on the toolbar. */
  pinCell(cell: C): void {
    const key = this.pinKey(cell);
    if (key !== null) {
      this.pins?.pin(key);
    }
  }

  /** Take the tool off the toolbar, back into the dropdown. */
  unpinCell(cell: C): void {
    const key = this.pinKey(cell);
    if (key !== null) {
      this.pins?.unpin(key, this.pinPackage(cell));
    }
  }

  toggle(): void {
    if (this.isOpen) {
      this.close();
    } else {
      this.open();
    }
  }

  open(): void {
    if (this.isOpen || !this.isVisible) {
      return;
    }
    this.opened = true;
    this.dialogsAtOpen = viewportChrome.openDialogIds;
    document.body.appendChild(this.panel);
    this.position();
    this.button.setAttribute('aria-expanded', 'true');
    // The hover tooltip sits where the dropdown hangs.
    this.wrap.classList.remove('tooltip');
    document.addEventListener('pointerdown', this.onPointerDown, true);
    document.addEventListener('keydown', this.onKeyDown, true);
    document.addEventListener('wheel', this.onWheel, { capture: true, passive: true });
    window.addEventListener('resize', this.onResize);
    this.onOpen?.();
  }

  close(): void {
    if (!this.isOpen) {
      return;
    }
    this.opened = false;
    this.panel.remove();
    this.button.setAttribute('aria-expanded', 'false');
    this.wrap.classList.add('tooltip');
    document.removeEventListener('pointerdown', this.onPointerDown, true);
    document.removeEventListener('keydown', this.onKeyDown, true);
    document.removeEventListener('wheel', this.onWheel, { capture: true });
    window.removeEventListener('resize', this.onResize);
  }

  /** Off the bar while a sketch is up, like the create buttons — and the dropdown with it. */
  setSketchHidden(hidden: boolean): void {
    if (this.sketchHidden === hidden) {
      return;
    }
    this.sketchHidden = hidden;
    this.syncVisible();
  }

  /** The cell for `spec`, wired to `events`. */
  protected abstract createCell(spec: S, events: ToolMenuCellEvents<ToolMenuCell<S>>): C;

  /** The command a cell is: its id, and how Quick Find lists it. */
  protected abstract commandSpec(cell: C): CommandSpec;

  /** Order the cells and fill the dropdown, then bring the button in line with them. */
  protected abstract layout(): void;

  /** The key the toolbar's pins know the cell by; null for an entry that can't be pinned. */
  protected abstract pinKey(cell: C): string | null;

  /** The package whose whole pin (from before pins were per tool) covers the cell. */
  protected pinPackage(_cell: C): string | undefined {
    return undefined;
  }

  /** Whether the cell is pinned to the toolbar now. */
  protected isPinned(cell: C): boolean {
    const key = this.pinKey(cell);
    return this.pins !== null && key !== null && this.pins.has(key, this.pinPackage(cell));
  }

  /** Each cell's pinned look, as the pins say; answers the pinned cells, in grid order. */
  protected applyPins(): C[] {
    const pinned: C[] = [];
    for (const cell of this.cells) {
      const on = this.isPinned(cell);
      cell.setPinned(on, this.pinKey(cell) !== null);
      if (on) {
        pinned.push(cell);
      }
    }
    return pinned;
  }

  /** Quick Find's view of a cell: on the bar itself once pinned, else behind the button. */
  protected cellShown(cell: C): boolean {
    return cell.pinned ? isShownOnBar(cell.el) : this.buttonShown;
  }

  /** What the dropdown says with nothing to list. */
  protected emptyNote(text: string): HTMLParagraphElement {
    const note = document.createElement('p');
    note.dataset.ref = 'empty';
    note.className = 'w-48 p-1.5 text-xs text-base-content/75 leading-snug';
    note.textContent = text;
    return note;
  }

  /** Whether the bar shows the button now: Quick Find's answer for a cell listed in the dropdown. */
  protected get buttonShown(): boolean {
    return isShownOnBar(this.wrap);
  }

  /** A grid of `cells`, in the order given. */
  protected grid(cells: readonly C[]): HTMLDivElement {
    const grid = document.createElement('div');
    grid.className = this.gridClass;
    grid.replaceChildren(...cells.map(cell => cell.el));
    return grid;
  }

  /** The button, the bar and an open dropdown after the cells changed. */
  protected settle(): void {
    this.syncActive();
    this.syncVisible();
    if (this.isOpen) {
      this.position();
    }
  }

  protected syncActive(): void {
    this.button.className = this.isActive ? TOOLBAR_BTN_ACTIVE : TOOLBAR_BTN_BASE;
  }

  protected syncVisible(): void {
    // A sketch hides the group whole — no empty group behind a divider.
    this.navbar.setGroupVisible(this.groupKey, this.isVisible);
    if (!this.isVisible) {
      this.close();
    }
  }

  private drop(cell: C): void {
    const index = this.cells.indexOf(cell);
    if (index < 0) {
      return;
    }
    this.cells.splice(index, 1);
    cell.command?.remove();
    cell.el.remove();
    this.layout();
  }

  /**
   * Centred under the button, then pulled in from whichever window edge it
   * would cross; as tall as the window leaves below it, scrolling past that.
   */
  private position(): void {
    const anchor = this.button.getBoundingClientRect();
    const top = anchor.bottom + GAP;
    this.panel.style.top = `${Math.round(top)}px`;
    this.panel.style.maxHeight = `${Math.max(Math.round(window.innerHeight - top - EDGE), 96)}px`;
    // Measured from the left edge: a fixed box shrinks to the room right of
    // wherever it stood, so a stale offset would read a squeezed width.
    this.panel.style.left = '0px';
    const width = this.panel.offsetWidth;
    const centred = anchor.left + anchor.width / 2 - width / 2;
    const left = Math.max(EDGE, Math.min(centred, window.innerWidth - width - EDGE));
    this.panel.style.left = `${Math.round(left)}px`;
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    const target = e.target as Node;
    if (!this.panel.contains(target) && !this.wrap.contains(target)) {
      this.close();
    }
  };

  /** Escape closes the dropdown only — an open dialog under it stays. */
  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    this.close();
  };

  /** A wheel elsewhere moves what the dropdown hangs off (the bar scrolls, the view zooms). */
  private readonly onWheel = (e: WheelEvent): void => {
    if (!this.panel.contains(e.target as Node)) {
      this.close();
    }
  };

  private readonly onResize = (): void => {
    this.position();
  };
}

/**
 * A toolbar dropdown of built-in tools (Curves, Surfaces, Transform): a
 * two-column grid in a fixed order — each cell's `order`, then insertion.
 * Every tool in it is a hand-wired feature whose dialog service opens from
 * the cell {@link add} returns, as it would from its own toolbar button.
 * Quick Find lists each cell as `<quickFindPrefix>:<id>` under the menu's
 * bench, shown while the menu's button (or, pinned, the tool itself) is on
 * the bar. The button stays on the bar with nothing listed, its dropdown
 * saying so. A tool pinned by `<quickFindPrefix>:<id>` sits on the bar right
 * after the button, in the menu's own group, the pinned tools in menu order.
 */
export class ToolMenu extends ToolMenuBase<ToolMenuCellSpec, ToolMenuCell> {
  private readonly bench: string;
  private readonly quickFindPrefix: string;

  constructor(navbar: Navbar, options: ToolMenuOptions) {
    super(navbar, options);
    this.bench = options.bench;
    this.quickFindPrefix = options.quickFindPrefix;
    this.layout();
  }

  protected createCell(spec: ToolMenuCellSpec, events: ToolMenuCellEvents<ToolMenuCell>): ToolMenuCell {
    return new ToolMenuCell(spec, spec.id, events);
  }

  protected commandSpec(cell: ToolMenuCell): CommandSpec {
    const { spec } = cell;
    return {
      id: `${this.quickFindPrefix}:${spec.id}`,
      title: spec.label,
      tip: spec.description ?? spec.tip,
      iconSrc: spec.iconSrc,
      toolbar: this.groupKey,
      bench: this.bench,
    };
  }

  protected pinKey(cell: ToolMenuCell): string {
    return `${this.quickFindPrefix}:${cell.spec.id}`;
  }

  protected layout(): void {
    // A stable sort: cells of one order (or none) keep the order they came in.
    const rank = (cell: ToolMenuCell) => cell.spec.order ?? Number.MAX_SAFE_INTEGER;
    this.cells.sort((a, b) => rank(a) - rank(b));
    const pinned = this.applyPins();
    const listed = this.cells.filter(cell => !cell.pinned);
    this.host.replaceChildren(this.wrap, ...pinned.map(cell => cell.el));
    if (this.cells.length === 0) {
      this.panel.replaceChildren(this.emptyNote(this.emptyText));
    } else if (listed.length === 0) {
      this.panel.replaceChildren(this.emptyNote(this.allPinnedText));
    } else {
      this.panel.replaceChildren(this.grid(listed));
    }
    this.settle();
  }
}
