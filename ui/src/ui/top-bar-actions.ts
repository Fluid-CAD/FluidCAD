import { onThemeChange } from '../scene/theme-colors';
import { filterToReferencedParts } from '../scene/referenced-parts';
import type { SceneObjectRender, SerializedAssembly } from '../types';
import { ShapeLabels, type ShapeLabel } from '../../../lib/rendering/shape-labels.js';
import {
  ICON_CHEVRON_DOWN,
  ICON_CUBE,
  ICON_DOWNLOAD,
  ICON_FILE_IMPORT,
  ICON_MENU,
  ICON_MOON,
  ICON_SETTINGS,
  ICON_SUN,
} from './icons';

/** One exportable body (a solid or a surface), as the Export list names it — see {@link TopBarActions.collectExportables}. */
export type ExportableBody = { shapeId: string; name: string };

/**
 * A part that holds several bodies, as its "Whole part" row exports it — see
 * {@link TopBarActions.collectExportables}.
 */
export type ExportablePart = {
  /** The row's thumbnail key — never a shape id. */
  key: string;
  /** "Whole part", with the part in brackets when the list has to tell parts apart. */
  label: string;
  /** The part's solids and surfaces, in timeline order. */
  shapeIds: string[];
  /** The part's bodies are every body of a part scene: the export is the file's whole output. */
  everySolid: boolean;
};

export interface TopBarExportHandlers {
  /**
   * Asked at each press of Export, before the list of bodies opens: true
   * when the host took the press itself — a file whose export is not a
   * body's (a drawing exports its sheets, in a dialog of its own).
   */
  takesPress?(): boolean;
  /** Open the export flow on the picked body. */
  onExport(shapeId: string): void;
  /** A small transparent PNG of that body alone — the row's thumbnail. */
  captureThumbnail(shapeId: string): Promise<Blob>;
  /**
   * Open the export flow on the whole assembly — every instance where it
   * sits. Absent: the list never offers the "Whole assembly" row, even for
   * an assembly scene.
   */
  onExportAssembly?(): void;
  /** A small transparent PNG of the whole scene — that row's thumbnail. Absent: an icon stands in. */
  captureAssemblyThumbnail?(): Promise<Blob>;
  /**
   * Open the export flow on a whole part — its bodies together, in one file.
   * `everySolid` says they are every body of a part scene, so the host can
   * export the file's output rather than the ids on screen (another
   * configuration row then exports its own set of bodies). Absent: the list
   * never offers a "Whole part" row.
   */
  onExportPart?(shapeIds: string[], everySolid: boolean): void;
  /** A small transparent PNG of those bodies together — that row's thumbnail. Absent: an icon stands in. */
  capturePartThumbnail?(shapeIds: string[]): Promise<Blob>;
}

/** The thumbnail key of the "Whole assembly" row — never a shape id. */
const WHOLE_ASSEMBLY_THUMB = 'whole-assembly';
const WHOLE_ASSEMBLY_LABEL = 'Whole assembly';
/** Prefix of a "Whole part" row's thumbnail key ({@link ExportablePart.key}). */
const WHOLE_PART_THUMB = 'whole-part:';
const WHOLE_PART_LABEL = 'Whole part';

/**
 * How a host action sits on the bar: `icon` (the default) is the icon alone,
 * like Import and Export; `labelled` puts {@link TopBarAction.label} beside
 * the icon; `accent` is the word alone in a bordered accent button, for the
 * one step on the bar that should catch the eye (Publish). The collapsed
 * menu's row always shows the icon and the label, whatever the look.
 */
export type TopBarActionLook = 'icon' | 'labelled' | 'accent';

/** A button a host adds to the bar of its own — see {@link TopBarActions.addAction}. */
export interface TopBarAction {
  /** Inline SVG markup: the bar's button (unless the look is `accent`) and the collapsed menu's row. */
  icon: string;
  /** Tooltip on the bar, and the accessible name. */
  title: string;
  /** The row's label in the collapsed menu, where there is room for words. Defaults to {@link title}. */
  label?: string;
  /** How the bar shows it ({@link TopBarActionLook}). Default: `icon`. */
  look?: TopBarActionLook;
  /**
   * The action is not to be had now (Share, while a drawing is on screen):
   * its button and its row of the collapsed menu are there, disabled, and
   * {@link title} says why. Default false.
   */
  disabled?: boolean;
  onClick(): void;
}

export interface TopBarActionHandlers {
  /** Persist the theme the toggle switched to. Absent: it still switches, nothing is stored. */
  saveTheme?(theme: string): void;
  /** The Export list. Absent: no Export control. */
  export?: TopBarExportHandlers;
  /** The Import button. Absent: none — a read-only host has nothing to import into. */
  onImport?(): void;
  /** The Settings button, ahead of the theme toggle. Absent: none — a viewport-only host has no preferences to offer. */
  onSettings?(): void;
}

/**
 * Below this the buttons collapse into one menu. Same width the panel rail
 * stops docking at (`FLOAT_QUERY` in panel-rail.ts, `styles.css`): past it the
 * top bar has to fit the brand, the project and the tabs into what is left,
 * and three labelled buttons is more than it can spare.
 */
const COLLAPSE_QUERY = '(width < 40rem)';

// Icons alone on the bar: the words live in the tooltips, and in the menu
// rows the collapsed bar falls back to.
// Under the comfortable density (ui/density.ts) a finger has no tooltip to
// read an icon by, and the button is 44 px tall: it says its name in small
// print under the icon ({@link ACTION_CAPTION}), at no cost in width. Inert
// under the compact density, where the caption is in the markup and hidden.
const ACTION_BTN = 'btn btn-ghost btn-sm btn-square text-base-content/70 comfortable:flex-col comfortable:gap-0.5';
/** The Export disclosure — an icon plus its caret, so it cannot be square. */
// With a caption the caret stays beside the icon and the word runs under both.
const ACTION_BTN_CARET = 'btn btn-ghost btn-sm px-1.5 gap-0.5 text-base-content/70 '
  + 'comfortable:grid comfortable:grid-cols-[auto_auto] comfortable:content-center comfortable:justify-items-center comfortable:gap-y-0.5';
/** A button's name under its icon, shown under the comfortable density only; cut short where a host's word is long. */
const ACTION_CAPTION =
  'hidden comfortable:block comfortable:col-span-2 max-w-11 truncate text-[9px] leading-none font-normal pointer-events-none';
/** A host action that shows its label beside the icon (the `labelled` look). */
const ACTION_BTN_LABELLED = 'btn btn-ghost btn-sm px-2 gap-1.5 font-normal text-base-content/80';
/** A host action as the word alone in a bordered accent button (the `accent` look). */
// Shorter than the bar's icon buttons (h-7 against their h-8), so the word
// sits inside the row rather than filling it.
// Under the comfortable density (ui/density.ts) it is as tall as they are, 44 px.
const ACTION_BTN_ACCENT = 'btn btn-xs btn-outline btn-accent h-7 comfortable:h-11 px-2.5 font-medium';
const ACTION_ICON = 'shrink-0 [&>svg]:size-4';

const PANEL =
  'absolute right-0 top-full mt-1 z-[200] min-w-[240px] max-h-[60dvh] overflow-y-auto p-1 ' +
  'panel-bg border border-base-content/10 rounded-md shadow-[0_4px_12px_rgba(0,0,0,0.4)]';
// The menu rows' look and, like them, 44 px tall under the comfortable density (menu-styles.ts).
const PANEL_ROW =
  'flex items-center gap-2.5 w-full px-2 py-1.5 comfortable:min-h-11 rounded text-left text-[13px] ' +
  'text-base-content/80 cursor-pointer hover:bg-base-content/[0.08]';
const PANEL_EMPTY = 'px-3 py-2.5 text-[13px] text-base-content/50';
const ROW_THUMB =
  'w-11 h-11 shrink-0 flex items-center justify-center overflow-hidden rounded ' +
  'border border-base-content/10 bg-base-content/[0.04] [&>img]:w-full [&>img]:h-full [&>img]:object-contain';
const ROW_ICON = 'shrink-0 opacity-70 [&>svg]:size-4';
const ROW_CARET = 'shrink-0 opacity-60 [&>svg]:size-3 transition-transform';

const DARK_THEME = 'fluidcad-dark';
const LIGHT_THEME = 'fluidcad-light';

/**
 * The top bar's right-hand controls: the host's own buttons, then Import,
 * Export, Settings and the light/dark toggle.
 *
 * Import and Export are opt-in — a read-only host passes no `onImport` and
 * gets no button — while the theme toggle is always mounted: it is the app's
 * only theme control (it used to hang off the viewport settings dial, buried
 * under the gizmo) and every host that mounts a top bar wants it.
 *
 * Export lists the scene's solids and surfaces with a rendered thumbnail apiece rather than
 * exporting the whole scene blind, so picking the right one is a matter of
 * recognising it. Ahead of them sit the rows that export several at once: the
 * whole assembly, and each part that holds more than one body. On a window narrower than {@link COLLAPSE_QUERY} the buttons
 * give the tabs their width back and become rows of one menu, where that same
 * list opens in place under an Export row.
 */
export class TopBarActions {
  private readonly el: HTMLDivElement;
  /** The buttons themselves — swapped out for {@link menuBtn} on a narrow window. */
  private readonly inline: HTMLSpanElement;
  private readonly slot: HTMLSpanElement;
  private readonly menuBtn: HTMLButtonElement;
  private readonly themeBtn: HTMLButtonElement;
  private readonly exportBtn: HTMLButtonElement | null = null;
  private readonly collapseQuery: MediaQueryList | null;
  /** What the host added through {@link addAction}, with its bar button, so the menu can list it too and {@link setAction} can find it. */
  private readonly hostActions: { action: TopBarAction; button: HTMLButtonElement }[] = [];
  private solids: ExportableBody[] = [];
  /** The parts holding several bodies: each gets a "Whole part" row ahead of the bodies. */
  private parts: ExportablePart[] = [];
  /** An assembly scene with at least one inserted part: the list leads with "Whole assembly". */
  private wholeAssembly = false;
  /** What the list shows, as one comparable string — see {@link updateSolids}. */
  private listSignature = '';
  /** shapeId (or {@link WHOLE_ASSEMBLY_THUMB}, or an {@link ExportablePart.key}) → object URL, for the current scene only. */
  private thumbs = new Map<string, string>();
  private panel: HTMLDivElement | null = null;
  private panelCleanup: (() => void) | null = null;

  /** `ruled` opens the cluster with a divider, for a bar whose tabs can run right up to it. */
  constructor(container: HTMLElement, private readonly handlers: TopBarActionHandlers, ruled = false) {
    // `self-stretch` against the bar's `items-center` so a panel's `top-full`
    // lands on the bar's bottom edge, not the button's.
    this.el = document.createElement('div');
    this.el.className = 'relative ml-auto flex items-center gap-1 self-stretch shrink-0';

    if (ruled) {
      const rule = document.createElement('div');
      rule.className = 'w-px h-5 bg-base-content/15 mr-1 shrink-0';
      this.el.appendChild(rule);
    }

    this.inline = document.createElement('span');
    this.inline.className = 'flex items-center gap-1';
    this.el.appendChild(this.inline);

    this.slot = document.createElement('span');
    this.slot.className = 'flex items-center gap-1';
    this.inline.appendChild(this.slot);

    if (handlers.onImport) {
      const importBtn = this.addButton(this.inline, ICON_FILE_IMPORT, 'Import a STEP file', 'Import');
      importBtn.addEventListener('click', () => {
        this.closePanel();
        handlers.onImport?.();
      });
    }

    if (handlers.export) {
      this.exportBtn = this.addButton(this.inline, ICON_DOWNLOAD, 'Export a solid or surface', 'Export', true);
      this.exportBtn.addEventListener('click', () => {
        if (handlers.export?.takesPress?.()) {
          this.closePanel();
          return;
        }
        this.togglePanel('export');
      });
    }

    if (handlers.onImport || handlers.export) {
      const divider = document.createElement('div');
      divider.className = 'w-px h-5 bg-base-content/15 mx-1 shrink-0';
      this.inline.appendChild(divider);
    }

    if (handlers.onSettings) {
      const settingsBtn = this.addButton(this.inline, ICON_SETTINGS, 'Settings', 'Settings');
      settingsBtn.addEventListener('click', () => {
        this.closePanel();
        handlers.onSettings?.();
      });
    }

    this.themeBtn = this.addButton(this.inline, ICON_SUN, '', 'Theme');
    this.themeBtn.addEventListener('click', () => {
      this.closePanel();
      this.toggleTheme();
    });
    // Driven by the theme observer, not by the click: a host that applies a
    // stored theme after the bar is built lands on the right icon too.
    onThemeChange(() => this.syncThemeButton());
    this.syncThemeButton();

    this.menuBtn = this.addButton(this.el, ICON_MENU, 'Actions', 'Menu');
    this.menuBtn.addEventListener('click', () => this.togglePanel('menu'));

    this.collapseQuery = window.matchMedia?.(COLLAPSE_QUERY) ?? null;
    this.collapseQuery?.addEventListener('change', () => this.applyMode());
    this.applyMode();

    container.appendChild(this.el);
  }

  /** Add a host's own button, ahead of Import/Export/theme and styled like them. */
  addAction(action: TopBarAction): HTMLButtonElement {
    const entry = {
      action: { ...action },
      button: this.addButton(this.slot, action.icon, action.title, action.label ?? action.title),
    };
    TopBarActions.dress(entry.button, entry.action);
    this.hostActions.push(entry);
    // Read at click time, so {@link setAction} can swap the handler too.
    entry.button.addEventListener('click', () => {
      this.closePanel();
      entry.action.onClick();
    });
    return entry.button;
  }

  /**
   * Make a button added through {@link addAction} another action: its
   * icon, title, label, whether the label shows on the bar, and handler,
   * all of them. The bar's button follows at once; the collapsed menu
   * lists the new row the next time it opens (an open menu closes, since
   * its rows were built from the old action). The one way to turn one
   * action into another in place — Share into Publish in a package
   * project, and back — rather than adding a second button beside it.
   */
  setAction(button: HTMLButtonElement, action: TopBarAction): void {
    const entry = this.hostActions.find((candidate) => candidate.button === button);
    if (!entry) {
      throw new Error('setAction: not a button addAction returned');
    }
    entry.action = { ...action };
    TopBarActions.dress(entry.button, entry.action);
    if (this.panel?.dataset.panel === 'menu') {
      this.closePanel();
    }
  }

  /** A host action's button as its look says ({@link TopBarActionLook}): the classes, the tooltip, the icon and the label. */
  private static dress(button: HTMLButtonElement, action: TopBarAction): void {
    const look = action.look ?? 'icon';
    button.className = look === 'accent' ? ACTION_BTN_ACCENT : look === 'labelled' ? ACTION_BTN_LABELLED : ACTION_BTN;
    button.title = action.title;
    button.setAttribute('aria-label', action.title);
    button.disabled = action.disabled === true;
    const icon = button.firstElementChild as HTMLElement;
    icon.innerHTML = action.icon;
    // The accent look is the word alone; the icon stays for the menu row.
    icon.classList.toggle('hidden', look === 'accent');
    const label = button.querySelector<HTMLSpanElement>('[data-ref="action-label"]');
    if (look !== 'icon') {
      const text = label ?? document.createElement('span');
      text.dataset.ref = 'action-label';
      text.className = 'text-[13px]';
      text.textContent = action.label ?? action.title;
      if (!label) {
        button.appendChild(text);
      }
    } else {
      label?.remove();
    }
    // The icon alone gets its name under it; a look that already shows the word does not say it twice.
    const caption = button.querySelector<HTMLSpanElement>('[data-ref="action-caption"]');
    if (caption) {
      caption.textContent = action.label ?? action.title;
      caption.className = look === 'icon' ? ACTION_CAPTION : 'hidden';
    }
  }

  /**
   * New scene: refresh the Export list and drop thumbnails of what is gone.
   * With `assembly` (an assembly scene) the list leads with the whole
   * assembly and the per-part rows keep only parts that are inserted — the
   * render carries every part the file declares, the way the viewport does.
   * Either kind of scene then gets a "Whole part" row per part that holds
   * more than one solid.
   */
  updateSolids(objects: SceneObjectRender[], assembly?: SerializedAssembly): void {
    if (!this.handlers.export) {
      return;
    }
    const { solids, parts } = TopBarActions.collectExportables(
      assembly ? filterToReferencedParts(objects, assembly.instances) : objects,
      assembly !== undefined,
    );
    const wholeAssembly =
      assembly !== undefined && assembly.instances.length > 0 && this.handlers.export.onExportAssembly !== undefined;
    // Re-renders with the same rows (a parameter tweak, a preference) keep
    // the open list and its cached thumbnails.
    const signature = JSON.stringify([wholeAssembly, solids, parts]);
    const unchanged = signature === this.listSignature;
    this.solids = solids;
    this.parts = this.handlers.export.onExportPart ? parts : [];
    this.wholeAssembly = wholeAssembly;
    this.listSignature = signature;
    if (unchanged) {
      return;
    }
    for (const url of this.thumbs.values()) {
      URL.revokeObjectURL(url);
    }
    this.thumbs.clear();
    this.closePanel();
  }

  /** Whether the window is narrow enough that the buttons collapse into a menu. */
  private get collapsed(): boolean {
    return this.collapseQuery?.matches === true;
  }

  private applyMode(): void {
    this.inline.classList.toggle('hidden', this.collapsed);
    this.menuBtn.classList.toggle('hidden', !this.collapsed);
    // The open panel hangs off whichever control just went away.
    this.closePanel();
  }

  /** `tooltip` is the button's whole name (its `title`, its accessible name); `caption` the word under its icon. */
  private addButton(parent: HTMLElement, icon: string, tooltip: string, caption: string, caret = false): HTMLButtonElement {
    const button = document.createElement('button');
    button.className = caret ? ACTION_BTN_CARET : ACTION_BTN;
    button.title = tooltip;
    button.setAttribute('aria-label', tooltip);
    const iconEl = document.createElement('span');
    iconEl.className = ACTION_ICON;
    iconEl.innerHTML = icon;
    button.appendChild(iconEl);
    if (caret) {
      const caretEl = document.createElement('span');
      caretEl.className = ROW_CARET;
      caretEl.innerHTML = ICON_CHEVRON_DOWN;
      button.appendChild(caretEl);
    }
    const captionEl = document.createElement('span');
    captionEl.dataset.ref = 'action-caption';
    captionEl.className = ACTION_CAPTION;
    captionEl.textContent = caption;
    button.appendChild(captionEl);
    parent.appendChild(button);
    return button;
  }

  // -------------------------------------------------------------------------
  // The dropdown panel — the Export list on a wide window, the whole action
  // menu on a narrow one. Only ever one is open, so they share the mounting
  // and the dismiss listeners.
  // -------------------------------------------------------------------------

  private togglePanel(kind: 'menu' | 'export'): void {
    if (this.panel?.dataset.panel === kind) {
      this.closePanel();
      return;
    }
    this.closePanel();
    const panel = kind === 'menu' ? this.buildMenu() : this.buildSolidList();
    panel.dataset.panel = kind;
    this.el.appendChild(panel);
    this.panel = panel;
    this.fillThumbs(panel);

    const onPointerDown = (e: PointerEvent) => {
      if (!this.el.contains(e.target as Node)) {
        this.closePanel();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        this.closePanel();
      }
    };
    // Registered after the opening event's cycle so they can't race the click
    // that opened the panel.
    let listening = false;
    setTimeout(() => {
      if (this.panel === panel) {
        document.addEventListener('pointerdown', onPointerDown);
        document.addEventListener('keydown', onKeyDown);
        listening = true;
      }
    }, 0);
    this.panelCleanup = () => {
      if (listening) {
        document.removeEventListener('pointerdown', onPointerDown);
        document.removeEventListener('keydown', onKeyDown);
      }
    };
  }

  private closePanel(): void {
    this.panel?.remove();
    this.panel = null;
    this.panelCleanup?.();
    this.panelCleanup = null;
  }

  /** The collapsed window's menu: every button on the bar, one row apiece. */
  private buildMenu(): HTMLDivElement {
    const menu = document.createElement('div');
    menu.className = PANEL;

    for (const { action } of this.hostActions) {
      const row = this.buildRow(action.icon, action.label ?? action.title, () => {
        this.closePanel();
        action.onClick();
      });
      if (action.disabled === true) {
        row.disabled = true;
        row.title = action.title;
        row.classList.add('opacity-40', 'cursor-not-allowed');
      }
      menu.appendChild(row);
    }

    if (this.handlers.onImport) {
      menu.appendChild(this.buildRow(ICON_FILE_IMPORT, 'Import', () => {
        this.closePanel();
        this.handlers.onImport?.();
      }));
    }

    if (this.handlers.export) {
      // A disclosure rather than a submenu: the thumbnails are WebGL renders,
      // so they are only worth taking when someone asks to export.
      const caret = document.createElement('span');
      caret.className = ROW_CARET;
      caret.innerHTML = ICON_CHEVRON_DOWN;
      const row = this.buildRow(ICON_DOWNLOAD, 'Export', () => {
        const open = this.toggleExportSection(menu, row);
        caret.classList.toggle('rotate-180', open);
      });
      row.appendChild(caret);
      menu.appendChild(row);
    }

    if (this.handlers.onSettings) {
      menu.appendChild(this.buildRow(ICON_SETTINGS, 'Settings', () => {
        this.closePanel();
        this.handlers.onSettings?.();
      }));
    }

    menu.appendChild(this.buildRow(this.themeIcon(), this.themeLabel(), () => {
      this.closePanel();
      this.toggleTheme();
    }));
    return menu;
  }

  /** Expand or collapse the menu's solid list. Returns whether it is now open. */
  private toggleExportSection(menu: HTMLElement, row: HTMLElement): boolean {
    const open = menu.querySelector('[data-export-section]');
    if (open) {
      open.remove();
      return false;
    }
    const section = document.createElement('div');
    section.dataset.exportSection = '';
    section.className = 'pl-4';
    this.fillExportRows(section);
    row.after(section);
    this.fillThumbs(menu);
    return true;
  }

  /** The Export button's own panel — the solid list on its own. */
  private buildSolidList(): HTMLDivElement {
    const list = document.createElement('div');
    list.className = PANEL;
    this.fillExportRows(list);
    return list;
  }

  /**
   * The rows both panels share: the ones that export several solids at once
   * first — the whole assembly when there is one, then each part holding
   * more than one solid — a divider, then a row per solid; or the empty
   * notice when there is nothing at all.
   */
  private fillExportRows(host: HTMLElement): void {
    if (!this.wholeAssembly && this.solids.length === 0) {
      host.appendChild(this.buildEmpty());
      return;
    }
    if (this.wholeAssembly) {
      host.appendChild(this.buildAssemblyRow());
    }
    for (const part of this.parts) {
      host.appendChild(this.buildPartRow(part));
    }
    if ((this.wholeAssembly || this.parts.length > 0) && this.solids.length > 0) {
      const divider = document.createElement('div');
      divider.className = 'my-1 border-t border-base-content/10';
      host.appendChild(divider);
    }
    for (const solid of this.solids) {
      host.appendChild(this.buildSolidRow(solid));
    }
  }

  private buildEmpty(): HTMLDivElement {
    const empty = document.createElement('div');
    empty.className = PANEL_EMPTY;
    empty.textContent = 'No solids or surfaces in the scene';
    return empty;
  }

  private buildRow(icon: string, label: string, onClick: () => void): HTMLButtonElement {
    const row = document.createElement('button');
    row.className = PANEL_ROW;
    const iconEl = document.createElement('span');
    iconEl.className = ROW_ICON;
    iconEl.innerHTML = icon;
    const labelEl = document.createElement('span');
    labelEl.className = 'flex-1 truncate';
    labelEl.textContent = label;
    row.append(iconEl, labelEl);
    row.addEventListener('click', onClick);
    return row;
  }

  private buildSolidRow(solid: ExportableBody): HTMLButtonElement {
    return this.buildThumbRow(solid.shapeId, solid.name, () => this.handlers.export?.onExport(solid.shapeId));
  }

  /** The "Whole assembly" row: every instance where it sits, previewed by the full scene. */
  private buildAssemblyRow(): HTMLButtonElement {
    const row = this.buildThumbRow(WHOLE_ASSEMBLY_THUMB, WHOLE_ASSEMBLY_LABEL, () => this.handlers.export?.onExportAssembly?.());
    row.dataset.wholeAssembly = '';
    return row;
  }

  /** A "Whole part" row: the part's solids together, previewed side by side as they sit. */
  private buildPartRow(part: ExportablePart): HTMLButtonElement {
    const row = this.buildThumbRow(part.key, part.label, () =>
      this.handlers.export?.onExportPart?.(part.shapeIds, part.everySolid),
    );
    row.dataset.wholePart = '';
    return row;
  }

  private buildThumbRow(thumbKey: string, name: string, onClick: () => void): HTMLButtonElement {
    const row = document.createElement('button');
    row.className = PANEL_ROW;

    const thumb = document.createElement('span');
    thumb.dataset.thumb = thumbKey;
    thumb.className = ROW_THUMB;
    thumb.innerHTML = '<span class="loading loading-spinner loading-xs opacity-40"></span>';

    const label = document.createElement('span');
    label.className = 'truncate';
    label.textContent = name;

    row.append(thumb, label);
    row.addEventListener('click', () => {
      this.closePanel();
      onClick();
    });
    return row;
  }

  /**
   * Captures are synchronous WebGL renders (shaders compile on first use): let
   * the panel paint first, then fill its thumbnails one at a time.
   */
  private fillThumbs(panel: HTMLElement): void {
    const hosts = [...panel.querySelectorAll<HTMLElement>('[data-thumb]')];
    if (hosts.length === 0) {
      return;
    }
    setTimeout(async () => {
      for (const host of hosts) {
        if (this.panel !== panel || !host.isConnected) {
          return;
        }
        await this.loadThumb(host.dataset.thumb ?? '', host);
      }
    }, 0);
  }

  private async loadThumb(key: string, host: HTMLElement): Promise<void> {
    const capture = this.thumbCapture(key);
    if (capture === undefined) {
      // No capture on offer for a whole assembly or part: an icon stands in.
      host.innerHTML = `<span class="${ROW_ICON}">${ICON_CUBE}</span>`;
      return;
    }
    try {
      let url = this.thumbs.get(key);
      if (url === undefined) {
        const blob = await capture();
        // A scene update may have raced the capture; don't cache stale pixels.
        if (!this.thumbListed(key)) {
          return;
        }
        url = URL.createObjectURL(blob);
        this.thumbs.set(key, url);
      }
      if (host.isConnected) {
        const img = document.createElement('img');
        img.src = url;
        img.alt = '';
        host.replaceChildren(img);
      }
    } catch {
      if (host.isConnected) {
        host.replaceChildren();
      }
    }
  }

  /** How the row keyed `key` takes its picture; undefined when the host offers none for it. */
  private thumbCapture(key: string): (() => Promise<Blob>) | undefined {
    const handlers = this.handlers.export!;
    if (key === WHOLE_ASSEMBLY_THUMB) {
      return handlers.captureAssemblyThumbnail?.bind(handlers);
    }
    const part = this.parts.find((p) => p.key === key);
    if (part) {
      return handlers.capturePartThumbnail ? () => handlers.capturePartThumbnail!(part.shapeIds) : undefined;
    }
    return () => handlers.captureThumbnail(key);
  }

  /** Whether the current scene still lists the row keyed `key`. */
  private thumbListed(key: string): boolean {
    if (key === WHOLE_ASSEMBLY_THUMB) {
      return this.wholeAssembly;
    }
    return this.parts.some((p) => p.key === key) || this.solids.some((s) => s.shapeId === key);
  }

  // -------------------------------------------------------------------------
  // Theme
  // -------------------------------------------------------------------------

  private toggleTheme(): void {
    const next = TopBarActions.isDark() ? LIGHT_THEME : DARK_THEME;
    document.documentElement.setAttribute('data-theme', next);
    this.handlers.saveTheme?.(next);
  }

  /** The icon for what a click would switch TO, so it reads as the destination. */
  private themeIcon(): string {
    return TopBarActions.isDark() ? ICON_SUN : ICON_MOON;
  }

  private themeLabel(): string {
    return TopBarActions.isDark() ? 'Switch to light theme' : 'Switch to dark theme';
  }

  private syncThemeButton(): void {
    const icon = this.themeBtn.firstElementChild as HTMLElement;
    icon.innerHTML = this.themeIcon();
    this.themeBtn.title = this.themeLabel();
    this.themeBtn.setAttribute('aria-label', this.themeLabel());
  }

  private static isDark(): boolean {
    return (document.documentElement.getAttribute('data-theme') || DARK_THEME) !== LIGHT_THEME;
  }

  /**
   * The Export rows of `objects`.
   *
   * `solids`, in timeline order: every solid and surface (a curve is never
   * exported). One whose holder the user named reads as that name; any
   * other reads the way the Shapes panel lists it — `<Type> <n>`, numbered
   * per part — with its part in brackets so two parts' first bodies stay
   * apart.
   *
   * `parts`: one entry per part that holds more than one of those bodies,
   * grouped as the Shapes panel groups them (bodies no part holds count as
   * one part, its "Model"), in order of each part's first body. A lone
   * such part in a part scene reads "Whole part"; where the list has other
   * parts beside it, or the whole assembly above it (`assemblyScene`), it
   * names its part in brackets. In an assembly a part is a template among
   * others, never the file's whole output, so `everySolid` stays false.
   */
  private static collectExportables(
    objects: SceneObjectRender[],
    assemblyScene: boolean,
  ): { solids: ExportableBody[]; parts: ExportablePart[] } {
    const solids: ExportableBody[] = [];
    const seen = new Set<string>();
    const labels = ShapeLabels.labelsFor(objects);
    const groups = new Map<SceneObjectRender | null, string[]>();
    for (const object of objects) {
      for (const shape of object.sceneShapes ?? []) {
        if ((shape.shapeType !== 'solid' && shape.shapeType !== 'surface') || shape.isMetaShape || shape.isGuide) {
          continue;
        }
        if (shape.shapeId === undefined || seen.has(shape.shapeId)) {
          continue;
        }
        seen.add(shape.shapeId);
        const labelled = labels.get(shape.shapeId);
        solids.push({ shapeId: shape.shapeId, name: TopBarActions.solidName(object, labelled) });
        const partRow = labelled?.partRow ?? null;
        const group = groups.get(partRow);
        if (group) {
          group.push(shape.shapeId);
        } else {
          groups.set(partRow, [shape.shapeId]);
        }
      }
    }

    const named = assemblyScene || groups.size > 1;
    const parts: ExportablePart[] = [];
    for (const [partRow, shapeIds] of groups) {
      if (shapeIds.length < 2) {
        continue;
      }
      const partName = partRow ? partRow.name || 'Part' : ShapeLabels.MODEL_LABEL;
      parts.push({
        key: `${WHOLE_PART_THUMB}${partRow?.id ?? ''}`,
        label: named ? `${WHOLE_PART_LABEL} (${partName})` : WHOLE_PART_LABEL,
        shapeIds,
        everySolid: !assemblyScene && shapeIds.length === solids.length,
      });
    }
    return { solids, parts };
  }

  private static solidName(holder: SceneObjectRender, labelled: ShapeLabel<SceneObjectRender> | undefined): string {
    if (holder.hasCustomName && holder.name) {
      return holder.name;
    }
    if (!labelled) {
      return holder.name || 'Solid';
    }
    return labelled.part === null ? labelled.label : `${labelled.label} (${labelled.part})`;
  }
}
