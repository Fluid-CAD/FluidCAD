import {
  ICON_CUBE, ICON_DRAWING, ICON_FILE_CODE, ICON_CLOSE, ICON_ALERT_DOT, ICON_PLUS, ICON_PENCIL, ICON_TRASH,
  ICON_CLOSE_OTHERS, ICON_CLOSE_LEFT, ICON_CLOSE_RIGHT,
} from '../ui/icons';
import { ToolbarScroller } from '../ui/navbar/toolbar-scroller';
import type { FileKind } from './editor-api';
import { TabReorder } from './tab-reorder';
import { buildRenameField, editableNameOf, renamedBasename } from './tab-rename';
import { ASSEMBLY_ACCENT, DRAWING_ACCENT, splitModelName, type ModelName } from './model-name';
import { closePopupMenu, showPopupMenu, type PopupMenuItem } from '../ui/popup-menu';
import { onLongPress } from '../ui/long-press';
import { notePointerKindInUse, pointerKindOf, type PointerKind } from '../input/pointer-kind';

/**
 * The top bar's file tabs — the whole file-navigation surface, in place of a
 * tree. The tree's real job (telling the language service what exists) is done
 * invisibly by loading a model per project file, which leaves tabs free to be
 * only what the user is actually looking at
 * (`docs/desktop/05-editor-surface-design.md`).
 *
 * Tabs carry a **kind**, and the difference matters:
 *
 * - `model` — a `.part.js`, `.assembly.js` or `.fluid.js`. Activating it
 *   re-renders the scene. Exactly one is current, and that one has to be
 *   unmistakable: the scene belongs to it.
 * - `source` — a plain `.js` helper, `init.js`. Editor-only; activating it
 *   leaves the viewport showing whatever model is current.
 *
 * Tabs can be dragged into a new order ({@link TabReorder}). Their
 * right-click menu renames the file in place, closes the tab or the tabs
 * around it, and removes the file from disk — in every case the strip only
 * asks; the owner does it (and, for a removal, confirms it first). A finger
 * or a pen, which have no right button, hold the tab instead: one held press
 * lifts the tab and opens its menu beside it, and from there either the
 * pointer lifts and a row is picked, or it moves and the tab is carried to a
 * new place ({@link FileTabs.answerHold}).
 *
 * No monaco import here, deliberately: the top bar is loaded on every page,
 * including the viewport-only hosts that never fetch the editor chunk.
 */

export type FileTab = {
  absPath: string;
  /** Project-relative, used for the label and for disambiguating basenames. */
  relPath: string;
  kind: FileKind;
  dirty: boolean;
};

/** Which tabs Close other tabs closes: every one but the tab, or those on one side of it. */
export type OtherTabs = 'all' | 'left' | 'right';

export interface FileTabsHandlers {
  onActivate(absPath: string): void;
  /** Absent on a host whose tab set is fixed (the viewer's package files): no close buttons. */
  onClose?(absPath: string): void;
  /** The `+` button — the caller opens the quick-open popover under it. Absent: no `+`. */
  onAdd?(anchor: HTMLElement): void;
  /** The tabs were dragged into a new order. Absent: tabs don't drag. */
  onReorder?(absPaths: string[]): void;
  /**
   * The user renamed a tab: rename the file to `newBasename` (in its own
   * folder). Absent: no Rename in the tab menu.
   */
  onRename?(absPath: string, newBasename: string): void;
  /** Close the tabs around `absPath` — see {@link OtherTabs}. Absent: no Close other tabs in the tab menu. */
  onCloseOthers?(absPath: string, which: OtherTabs): void;
  /**
   * Delete the file behind a tab from disk; the owner confirms first. Absent:
   * no Remove file in the tab menu.
   */
  onRemove?(absPath: string): void;
  /**
   * "Create drawing…" of a part's tab: the owner asks what sheet and which
   * views, and writes the drawing. Absent: not in the tab menu.
   */
  onCreateDrawing?(absPath: string): void;
}

/**
 * Tabs keep a floor width so a short stem (`main`) doesn't collapse the tab
 * to its icon, and a ceiling so a long one truncates instead of eating the bar.
 */
const TAB_MIN_WIDTH = 112;
const TAB_MAX_WIDTH = 200;

const TAB_BASE =
  'group relative flex items-center gap-2 h-full pl-3 pr-2 text-sm ' +
  'cursor-pointer select-none transition-colors shrink-0';

/** An in-progress rename: which tab, and what the field holds so far. */
type Renaming = {
  absPath: string;
  draft: string;
  /** The field hasn't been shown yet — select its text when it first appears. */
  fresh: boolean;
};

export class FileTabs {
  private readonly bar: HTMLDivElement;
  private readonly scroller: ToolbarScroller;
  private readonly reorder: TabReorder;
  private readonly addButton: HTMLButtonElement;
  /** The menu a held press opened beside its tab: the one a drag of that tab closes. */
  private heldMenu: HTMLElement | null = null;
  /** `?editor=0`: a plain file name, no tab or `+` affordances at all. */
  private readonly labelOnly: HTMLSpanElement;
  private tabs: FileTab[] = [];
  private activePath: string | null = null;
  /** The model the scene belongs to — not necessarily the active tab. */
  private currentModelPath: string | null = null;
  /** The tab whose content the main area shows, which wears the underline: the model's, or a document's page in its place. */
  private shownPath: string | null = null;
  /**
   * The active tab the strip last scrolled into view. A change of active tab
   * scrolls to the new one — whether the user clicked it or the server
   * switched to a file an agent is editing — while a re-render for a dirty
   * dot or a rename leaves a hand-scrolled strip where it is.
   */
  private revealedPath: string | null = null;
  /**
   * Likewise for the scene's tab. The scene follows a render without
   * activating its tab (an agent writing a second file while the user reads
   * another), so the underline can land on a tab off the strip's edge — the
   * one tab the person watching the model most needs to see.
   */
  private revealedModelPath: string | null = null;
  /** The tab elements of the latest render, for a reveal resolved at measure time. */
  private tabElements = new Map<string, HTMLElement>();
  private renaming: Renaming | null = null;

  constructor(container: HTMLElement, private readonly handlers: FileTabsHandlers, tabsEnabled: boolean) {
    // `self-stretch` against the top bar's `items-center`, so full-height tabs
    // reach the bar's bottom border instead of floating inside it.
    this.bar = document.createElement('div');
    this.bar.className = 'flex items-center gap-2 min-w-0 self-stretch';

    this.labelOnly = document.createElement('span');
    this.labelOnly.className = 'text-sm text-base-content/70 truncate max-w-[40vw]';

    if (tabsEnabled) {
      // Shrink-to-fit: the host sizes to its tabs (keeping `+` next to the
      // last one) and, as the only shrinkable item in the top bar, gives way
      // exactly when the bar itself runs out of room — which is when the
      // scroller's arrows should appear, and not before.
      // `[&>div]:h-full` reaches the scroller's viewport (its only div child;
      // the arrows are buttons), which the class on the track can't.
      const scrollHost = document.createElement('div');
      scrollHost.className = 'relative flex items-center min-w-0 h-full [&>div]:h-full';
      this.bar.appendChild(scrollHost);
      this.scroller = new ToolbarScroller(scrollHost, { noun: 'tabs', flush: true });
      this.scroller.track.classList.add('h-full');
      this.addButton = this.buildAddButton();
      if (handlers.onAdd) {
        this.bar.appendChild(this.addButton);
      }
    } else {
      // Still constructed, never attached — keeps every branch below free of
      // null checks for a mode that simply has no tabs.
      this.scroller = new ToolbarScroller(document.createElement('div'));
      this.addButton = this.buildAddButton();
      this.bar.appendChild(this.labelOnly);
    }
    this.reorder = new TabReorder(this.scroller.track, {
      onReorder: (absPaths) => this.handlers.onReorder?.(absPaths),
      // The held tab is on its way somewhere: its menu was for a pointer
      // that stayed.
      onCarry: () => this.closeHeldMenu(),
    });

    container.appendChild(this.bar);
  }

  /** Viewport-only hosts keep the plain label `setFileName` always showed. */
  setFileName(absPath: string): void {
    this.labelOnly.textContent = absPath.split('/').pop() || absPath;
  }

  getTabs(): FileTab[] {
    return this.tabs.slice();
  }

  /**
   * The `+` button, for anchoring quick-open to. The desktop menu's Find File
   * has no click target of its own, and a popover has to hang off something
   * the user can see.
   */
  get addAnchor(): HTMLElement {
    return this.addButton;
  }

  /**
   * Show `tabs`, `activePath` the active one. `currentModelPath` is the
   * model the scene belongs to; `shownPath` the tab whose content fills the
   * main area, which wears the underline: the model's (the default), or a
   * document whose page is in the model's place (an `.html` tab).
   */
  setTabs(
    tabs: FileTab[],
    activePath: string | null,
    currentModelPath: string | null,
    shownPath: string | null = currentModelPath,
  ): void {
    this.tabs = tabs;
    this.activePath = activePath;
    this.currentModelPath = currentModelPath;
    this.shownPath = shownPath;
    // A rename outlives a re-render, but not its tab.
    if (this.renaming && !tabs.some((tab) => tab.absPath === this.renaming!.absPath)) {
      this.renaming = null;
    }
    this.render();
  }

  /** Put `absPath`'s label into edit mode — what the menu's Rename does. */
  beginRename(absPath: string): void {
    const tab = this.tabs.find((candidate) => candidate.absPath === absPath);
    if (!tab || !this.handlers.onRename) {
      return;
    }
    this.renaming = { absPath, draft: editableNameOf(FileTabs.basenameOf(tab)), fresh: true };
    this.render();
  }

  /**
   * The size of the bar's action buttons, with a resting fill they do not
   * have: once the tabs overflow, `+` stands between the scroll arrow and
   * those icons, and a bare plus is lost there.
   */
  private buildAddButton(): HTMLButtonElement {
    const button = document.createElement('button');
    button.className =
      'btn btn-ghost btn-square btn-sm shrink-0 bg-base-content/[0.07] text-base-content/80 ' +
      'hover:bg-base-content/15 hover:text-base-content';
    button.title = 'Open a file';
    button.setAttribute('aria-label', 'Open a file');
    button.innerHTML = `<span class="[&>svg]:size-4">${ICON_PLUS}</span>`;
    button.addEventListener('click', () => this.handlers.onAdd?.(button));
    return button;
  }

  private render(): void {
    closePopupMenu();
    this.scroller.track.replaceChildren();
    let field: HTMLInputElement | null = null;
    this.tabElements = new Map();
    for (const tab of this.tabs) {
      const el = this.buildTab(tab);
      this.scroller.track.appendChild(el);
      this.tabElements.set(tab.absPath, el);
      field ??= el.querySelector<HTMLInputElement>('[data-rename-input]');
    }
    const reveal = this.pathToReveal();
    if (reveal !== null) {
      // Resolved when the scroller measures: the scene following a render
      // re-renders the strip twice in one tick, and the second rebuild would
      // otherwise detach the element the first one asked to reveal.
      this.scroller.reveal(() => this.tabElements.get(reveal) ?? null);
    } else {
      this.scroller.refresh();
    }
    if (field && this.renaming) {
      // Focus after the field is in the document: a strip re-render mid-rename
      // rebuilt it, and the caret must land back where typing continues.
      field.focus();
      if (this.renaming.fresh) {
        field.select();
        this.renaming.fresh = false;
      } else {
        field.setSelectionRange(field.value.length, field.value.length);
      }
    }
  }

  /**
   * Which tab, if any, this render scrolls into view: the active tab when
   * activation moved, else the scene's tab when the scene moved. Each is
   * revealed once per change, so a strip the user scrolled by hand stays put
   * through the re-renders that follow (dirty dots, renames, more renders of
   * the same file). A tab that closed resets its slot, so reopening it is a
   * fresh reveal.
   */
  private pathToReveal(): string | null {
    const active = this.activePath !== null && this.tabElements.has(this.activePath) ? this.activePath : null;
    const model = this.currentModelPath !== null && this.tabElements.has(this.currentModelPath) ? this.currentModelPath : null;
    const activeMoved = active !== null && active !== this.revealedPath;
    const modelMoved = model !== null && model !== this.revealedModelPath;
    this.revealedPath = active;
    this.revealedModelPath = model;
    if (activeMoved) {
      return active;
    }
    if (modelMoved) {
      return model;
    }
    return null;
  }

  private buildTab(tab: FileTab): HTMLElement {
    const isActive = tab.absPath === this.activePath;
    const isCurrentModel = tab.absPath === this.currentModelPath;
    const isRenaming = this.renaming?.absPath === tab.absPath;

    const el = document.createElement('div');
    el.className = `${TAB_BASE} ${
      isActive
        ? 'bg-base-300 text-base-content'
        : 'text-base-content/60 hover:bg-base-content/5 hover:text-base-content/90'
    }`;
    el.style.minWidth = `${TAB_MIN_WIDTH}px`;
    el.style.maxWidth = `${TAB_MAX_WIDTH}px`;
    el.title = tab.relPath;
    el.addEventListener('click', (event) => {
      // The click that ends a drag is the drag's, and a click in the rename
      // field is typing.
      if (this.reorder.consumeClick() || (event.target as HTMLElement).closest('[data-rename-input]')) {
        return;
      }
      this.handlers.onActivate(tab.absPath);
    });
    if (this.handlers.onReorder) {
      this.reorder.attach(el, tab.absPath);
    }
    const menuItems = this.menuItemsFor(tab);
    if (menuItems.length > 0) {
      el.addEventListener('contextmenu', (event) => {
        if ((event.target as HTMLElement).closest('[data-rename-input]')) {
          return;
        }
        event.preventDefault();
        // A finger's `contextmenu` is the browser's own answer to a held
        // press, sent before the hold timed below was over (Chromium on
        // Android): the same answer, so the same menu in the same place. So
        // is a pen's while its press is still waiting on the tab. A pen's
        // barrel button and a mouse's right button open it where they are.
        const kind = pointerKindOf(event);
        if (kind === 'touch' || this.reorder.holds(el)) {
          this.reorder.lift(el);
          this.openHeldMenu(el, menuItems, kind);
          return;
        }
        showPopupMenu(this.menuHost(), event, menuItems);
      });
    }
    if (menuItems.length > 0 || this.handlers.onReorder) {
      onLongPress(el, (press) => this.answerHold(el, menuItems, press.pointerType, press.target));
    }

    const basename = FileTabs.basenameOf(tab);
    const model = splitModelName(basename);
    el.appendChild(FileTabs.buildIcon(tab, model, isCurrentModel));
    el.appendChild(isRenaming ? this.buildRenameField(tab, basename) : FileTabs.buildLabel(basename, model));

    if (tab.dirty && !isRenaming) {
      const dot = document.createElement('span');
      dot.className = 'shrink-0 text-warning [&>svg]:size-2';
      dot.title = 'Unsaved changes';
      dot.innerHTML = ICON_ALERT_DOT;
      el.appendChild(dot);
    }

    if (this.handlers.onClose && !isRenaming) {
      el.appendChild(this.buildCloseButton(tab, isActive));
    }

    // What the main area shows — the current model's scene, or a document's
    // page in its place — an underline says so without competing with the
    // active-tab background.
    if (tab.absPath === this.shownPath) {
      const rule = document.createElement('span');
      rule.className = 'absolute left-0 right-0 -bottom-px h-0.5 bg-primary';
      el.appendChild(rule);
    }

    return el;
  }

  /**
   * A finger or a pen has held a tab for the long press time: the tab lifts
   * and its menu opens, in the one moment. Safari on an iPad sends no
   * `contextmenu` for such a press, so it is timed here (`ui/long-press.ts`,
   * which also drops the `contextmenu` another browser sends after it, and
   * the click of the lift).
   *
   * Returns false, having done nothing, for a press that is not held on the
   * tab any more: one the strip took for a pan or that slid off as a tap
   * (the reorder gave it up, {@link TabReorder.lift}), and one on the close
   * button or in the rename field. That press goes on as if it had not been
   * timed. A tab with no menu to show just lifts.
   *
   * Otherwise returns what undoes both, for a tap whose lift was heard late.
   */
  private answerHold(el: HTMLElement, items: PopupMenuItem[], kind: PointerKind, target: EventTarget | null): false | (() => void) {
    if (target instanceof Element && target.closest('button, input')) {
      return false;
    }
    if (this.scroller.panning) {
      return false;
    }
    if (this.handlers.onReorder && !this.reorder.lift(el)) {
      return false;
    }
    if (items.length > 0) {
      this.openHeldMenu(el, items, kind);
    }
    return () => {
      this.closeHeldMenu();
      this.reorder.putBack(el);
    };
  }

  /** Close the menu a held press opened, unless it has been closed since. */
  private closeHeldMenu(): void {
    if (this.heldMenu?.isConnected) {
      closePopupMenu();
    }
    this.heldMenu = null;
  }

  /**
   * The menu of a tab that is held, hung under the tab's own left edge and
   * not at the pointer: the finger is on the tab, so the rows start clear of
   * it, and the tab it lifted stays in sight above them.
   */
  private openHeldMenu(el: HTMLElement, items: PopupMenuItem[], kind: PointerKind): void {
    // The menu sizes its rows by the pointer in use, and this one's last
    // event is as old as the hold: say whose menu it is.
    notePointerKindInUse(kind);
    const rect = el.getBoundingClientRect();
    this.heldMenu = showPopupMenu(this.menuHost(), { clientX: rect.left, clientY: rect.bottom + 4 }, items);
  }

  /** The right-click menu's rows for `tab`, which a held press opens too; empty when the host offers none of its actions. */
  private menuItemsFor(tab: FileTab): PopupMenuItem[] {
    const items: PopupMenuItem[] = [];
    if (this.handlers.onRename) {
      items.push({ icon: ICON_PENCIL, label: 'Rename', onSelect: () => this.beginRename(tab.absPath) });
    }
    if (this.handlers.onClose) {
      items.push({ icon: ICON_CLOSE, label: 'Close', onSelect: () => this.handlers.onClose?.(tab.absPath) });
    }
    if (this.handlers.onCloseOthers) {
      const index = this.tabs.indexOf(tab);
      const closeOthers = (which: OtherTabs) => () => this.handlers.onCloseOthers?.(tab.absPath, which);
      items.push({
        icon: ICON_CLOSE_OTHERS,
        label: 'Close other tabs',
        disabled: this.tabs.length < 2,
        submenu: [
          { icon: ICON_CLOSE, label: 'All other tabs', onSelect: closeOthers('all') },
          { icon: ICON_CLOSE_LEFT, label: 'Tabs to the left', disabled: index === 0, onSelect: closeOthers('left') },
          {
            icon: ICON_CLOSE_RIGHT,
            label: 'Tabs to the right',
            disabled: index === this.tabs.length - 1,
            onSelect: closeOthers('right'),
          },
        ],
      });
    }
    // A part is what a drawing is made of: an assembly's, a drawing's and a plain module's tab do not offer it.
    if (this.handlers.onCreateDrawing && splitModelName(tab.relPath.split('/').pop() ?? tab.relPath)?.type === 'Part') {
      items.push({
        icon: ICON_DRAWING,
        label: 'Create drawing…',
        separated: items.length > 0,
        onSelect: () => this.handlers.onCreateDrawing?.(tab.absPath),
      });
    }
    if (this.handlers.onRemove) {
      items.push({
        icon: ICON_TRASH,
        label: 'Remove file',
        className: 'text-error',
        separated: items.length > 0,
        onSelect: () => this.handlers.onRemove?.(tab.absPath),
      });
    }
    return items;
  }

  /** Where the tab menu mounts: the viewer container, or the bar's parent before one exists. */
  private menuHost(): HTMLElement {
    return this.bar.closest<HTMLElement>('#fluidcad-viewer') ?? this.bar.parentElement ?? document.body;
  }

  private buildRenameField(tab: FileTab, basename: string): HTMLInputElement {
    const renaming = this.renaming!;
    const finish = () => {
      if (this.renaming === renaming) {
        this.renaming = null;
      }
    };
    return buildRenameField(renaming.draft, {
      onInput: (draft) => {
        renaming.draft = draft;
      },
      onCommit: (typed) => {
        finish();
        const next = renamedBasename(basename, typed);
        if (next) {
          this.handlers.onRename?.(tab.absPath, next);
        }
        // Whether or not the name changed, the label comes back; a rename
        // that goes through re-renders again with the new one.
        this.render();
      },
      onCancel: () => {
        finish();
        this.render();
      },
    });
  }

  private buildCloseButton(tab: FileTab, isActive: boolean): HTMLButtonElement {
    const close = document.createElement('button');
    close.type = 'button';
    // A 24px square around the 12px glyph, the least a finger or a pen tip
    // can be asked to hit. The negative margins hand back what the padding
    // adds over the 16px button this was, so the glyph sits where it sat and
    // no tab is wider or taller for it. The square is the button's own box,
    // not a pseudo-element spread around a smaller one: Chromium aims a tap
    // at the nearest clickable box, and a tap on such a fringe goes to the
    // tab underneath and opens it.
    // Under the comfortable density (ui/density.ts) the same, 44px square,
    // the glyph where it was: the padding grows and the margins hand it
    // back. On the right the square ends flush with the tab's own edge (the
    // tab's padding is 8px, so `-mr-2`, and 14px of padding puts the glyph
    // 20px in, as before). A square that reached further put itself over the
    // next tab's edge, and for the last tab past the end of the strip, which
    // then took itself for scrolled and laid its "more" arrow over the very
    // button. On the left it takes the 8px gap to the tab's name and the
    // last 4px of the name's box, no more: every px there is one where a tap
    // closes the tab instead of opening it.
    const target = 'shrink-0 -my-1 -mr-1 rounded p-1.5 hover:bg-base-content/15 [&>svg]:size-3 '
      + 'comfortable:py-4 comfortable:pr-3.5 comfortable:pl-[18px] comfortable:-my-3.5 comfortable:-mr-2 comfortable:-ml-3 ';
    // The active tab always shows its button — said outright, not left to
    // which of two opacity utilities the stylesheet happens to list last.
    // Another tab shows it under the pointer; where the pointer cannot hover
    // or is a finger, styles.css shows every `group-hover:opacity-100`
    // control outright, or the only way to close a tab there would be to
    // open it first.
    const visibility = isActive
      ? 'opacity-70 group-hover:opacity-100 focus:opacity-100'
      : 'opacity-0 group-hover:opacity-100 focus:opacity-100';
    close.className = target + visibility;
    close.title = 'Close tab';
    close.setAttribute('aria-label', `Close ${FileTabs.basenameOf(tab)}`);
    close.innerHTML = ICON_CLOSE;
    close.addEventListener('click', (event) => {
      event.stopPropagation();
      this.handlers.onClose?.(tab.absPath);
    });
    return close;
  }

  /**
   * The scene's own file wears its icon in full strength; another open model
   * wears the same colour dimmed, and a helper gets the quieter file icon.
   * Parts and assemblies share the cube — a part's keeps the theme's primary
   * blue, an assembly's is tinted the assembly accent (the teal the assembly
   * workbench uses) — so the two read apart at a glance whether or not the
   * scene is theirs.
   */
  private static buildIcon(tab: FileTab, model: ModelName | null, isCurrentModel: boolean): HTMLElement {
    const icon = document.createElement('span');
    const dimmed = isCurrentModel ? '' : 'opacity-40';
    if (model?.type === 'Assembly') {
      icon.className = `shrink-0 [&>svg]:size-3.5 ${dimmed}`;
      icon.style.color = ASSEMBLY_ACCENT;
      icon.innerHTML = ICON_CUBE;
      return icon;
    }
    if (model?.type === 'Drawing') {
      // A drawing is a sheet, not a body: its own glyph, in its own colour.
      icon.className = `shrink-0 [&>svg]:size-3.5 ${dimmed}`;
      icon.style.color = DRAWING_ACCENT;
      icon.innerHTML = ICON_DRAWING;
      return icon;
    }
    if (tab.kind === 'model') {
      icon.className = `shrink-0 [&>svg]:size-3.5 text-primary ${dimmed}`;
      icon.innerHTML = ICON_CUBE;
      return icon;
    }
    icon.className = 'shrink-0 [&>svg]:size-3.5 text-base-content/40';
    icon.innerHTML = ICON_FILE_CODE;
    return icon;
  }

  /**
   * The name a tab wears. A model drops its type suffix and says the type
   * underneath instead — `bracket` over `Part`, `rig` over `Assembly` — since
   * the suffix is the same on every model tab and only the stem tells them
   * apart. Helpers keep their full basename: `init.js` is its own name.
   */
  private static buildLabel(basename: string, model: ModelName | null): HTMLElement {
    if (!model) {
      const label = document.createElement('span');
      label.className = 'flex-1 truncate';
      label.textContent = basename;
      return label;
    }

    const label = document.createElement('span');
    label.className = 'flex-1 flex flex-col min-w-0 leading-tight';

    const name = document.createElement('span');
    name.className = 'truncate';
    name.textContent = model.stem;
    label.appendChild(name);

    const type = document.createElement('span');
    type.className = 'truncate text-[10px] text-base-content/50';
    type.textContent = model.type;
    label.appendChild(type);

    return label;
  }

  private static basenameOf(tab: FileTab): string {
    return tab.relPath.split('/').pop() || tab.relPath;
  }
}
