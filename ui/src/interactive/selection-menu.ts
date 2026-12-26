import { fetchSelectionGroups, SelectionBoundaryRef, SelectionGroup, SelectionGroupKind } from '../api';
import type { SelectedEntity } from '../viewer';
import { lastPointerKind, pointerKindOf } from '../input/pointer-kind';
import { MENU_ROW_TOUCH_CLASS } from '../ui/menu-styles';
import { placeTouchMenu, sizeMenuRows, type MenuOpener } from '../ui/touch-menu';

export type SelectionMenuHandlers = {
  /** Which server group kinds this pick mode offers, in menu order. */
  kinds: SelectionGroupKind[];
  /** A group item was clicked — select all of `members` (`seed` included for the seed's own groups). */
  onSelectGroup: (kind: SelectionGroupKind, seed: SelectedEntity, members: SelectedEntity[]) => void;
  /**
   * Preview: what an item would select, while a mouse or a pen hovers it or a
   * finger or a pen is held on it; null when that ends.
   */
  onPreview: (members: SelectedEntity[] | null) => void;
  /**
   * Edit-session boundary provider: while a statement's sources are being
   * re-picked, the groups resolve against the scene before that statement.
   */
  boundary?: () => SelectionBoundaryRef | undefined;
};

// The last classes make the row 44 px tall in a menu a finger or a pen
// opened (see menu-styles.ts); a button centres its one line by itself.
const ITEM_CLASS = `block w-full text-left px-3 py-1.5 hover:bg-base-200 cursor-pointer whitespace-nowrap ${MENU_ROW_TOUCH_CLASS}`;
const MUTED_CLASS = 'px-3 py-1.5 text-base-content/50 whitespace-nowrap select-none';

/**
 * Shared right-click menu for edge/face picking (neutral mode, fillet/
 * chamfer/shell, the sweep path, the colour dialog's faces, the Project
 * tool, custom feature dialogs): multi-select groups fetched from the
 * server — tangent chain, loops (a surface rim edge's "Boundary Loop", the
 * "Outer / Hole Loop" of each face an edge bounds, a face's "Connected …"
 * faces of its kind), classified bucket ("Extrude End Edges"), same-type
 * and equal-measure edges — plus "Select other" listing the producing
 * feature's other classified buckets (a startEdges pick offers End Edges,
 * Side Edges, …). Hovering any item previews exactly what clicking it
 * would select.
 *
 * A finger or a pen opens the same menu by holding still on the edge or the
 * face (the viewer's recogniser calls the handler a right click calls). For
 * them the menu opens clear of the contact point instead of at it, its rows
 * are 44 px tall, a press outside it closes it, and an item shows its
 * preview while it is pressed: lifting on it selects, sliding off it and
 * lifting selects nothing.
 */
export class SelectionContextMenu {
  /** The menus open right now, whichever pick mode each belongs to. */
  private static readonly shown = new Set<SelectionContextMenu>();

  /**
   * Whether any of these menus is on screen. A press held still is routed
   * to whichever pick mode is active, and each has a menu of its own; what
   * the route's caller needs to know afterwards is whether one opened (the
   * press is spent on it) or the press is still an ordinary one.
   */
  static anyOpen(): boolean {
    for (const menu of SelectionContextMenu.shown) {
      // One hidden behind this class's back, or gone with its container.
      if (!menu.isOpen || !menu.el.isConnected) {
        SelectionContextMenu.shown.delete(menu);
      }
    }
    return SelectionContextMenu.shown.size > 0;
  }

  /**
   * {@link anyOpen}, answered with what closes the menu that is open, for a
   * press that turns out not to have been held after all; false when none
   * is. It closes this opening of the menu and no later one.
   */
  static closerOfOpen(): false | (() => void) {
    if (!SelectionContextMenu.anyOpen()) {
      return false;
    }
    const openings = [...SelectionContextMenu.shown].map(menu => ({ menu, seq: menu.openSeq }));
    return () => {
      for (const { menu, seq } of openings) {
        if (menu.openSeq === seq) {
          menu.hide();
        }
      }
    };
  }

  private el: HTMLDivElement;
  private openSeq = 0;

  constructor(
    private container: HTMLElement,
    id: string,
    private handlers: SelectionMenuHandlers,
  ) {
    this.el = document.createElement('div');
    this.el.id = id;
    this.el.className = 'hidden absolute z-[1002] min-w-44 bg-base-100 border border-base-300 rounded-lg shadow-lg py-1 text-xs';
    container.appendChild(this.el);
    this.el.addEventListener('mouseleave', () => this.handlers.onPreview(null));
    // A mouse's click outside closes the menu, as it always has. A finger's
    // or a pen's is left out: the lift of the long press that opened the
    // menu may arrive as a click on the canvas, and would close it at once.
    document.addEventListener('click', (e) => {
      if (this.isOpen && !this.el.contains(e.target as Node) && pointerKindOf(e) === 'mouse') {
        this.hide();
      }
    });
    // Theirs is the press itself. The press that opens the menu is already
    // down when it opens, so it cannot be the one that closes it. Capture
    // phase: a press a gizmo or a drag claims on the canvas closes it too.
    document.addEventListener('pointerdown', (e) => {
      if (this.isOpen && pointerKindOf(e) !== 'mouse' && !this.el.contains(e.target as Node)) {
        this.hide();
      }
    }, true);
    // Capture phase: an Escape that closes the menu must not also reach a
    // pick mode's own Escape handler (which would exit the whole mode).
    document.addEventListener('keydown', (e) => {
      // A menu that has left the document keeps no hold on the keyboard.
      if (e.key === 'Escape' && this.el.isConnected && this.isOpen) {
        e.preventDefault();
        e.stopPropagation();
        this.hide();
      }
    }, true);
  }

  get isOpen(): boolean {
    return !this.el.classList.contains('hidden');
  }

  /**
   * Open at the cursor for `seed`. The items stream in when the server
   * responds; a menu hidden or re-opened in the meantime drops the stale
   * response, and a pick with nothing to offer closes silently.
   */
  async open(seed: SelectedEntity, clientX: number, clientY: number): Promise<void> {
    const seq = ++this.openSeq;
    // Whoever asked for the menu is the pointer last heard from: the right
    // button that was just pressed, the finger still held on the face.
    const opener: MenuOpener = { kind: lastPointerKind(), contact: { clientX, clientY } };
    sizeMenuRows(this.el, opener.kind);
    this.el.replaceChildren(this.mutedRow('Loading…'));
    const rect = this.container.getBoundingClientRect();
    this.el.style.left = `${clientX - rect.left}px`;
    this.el.style.top = `${clientY - rect.top}px`;
    this.el.classList.remove('hidden');
    SelectionContextMenu.shown.add(this);
    // A mouse's menu stays at the cursor. A finger's or a pen's goes clear
    // of the contact point — now, and again below at its full size.
    placeTouchMenu(this.el, opener);

    const result = await fetchSelectionGroups(seed, this.handlers.boundary?.());
    if (seq !== this.openSeq || !this.isOpen) {
      return;
    }
    const offered = ('groups' in result ? result.groups : [])
      .filter(g => this.handlers.kinds.includes(g.kind))
      .map(g => ({ ...g, members: g.members.map(m => ({ shapeId: m.shapeId, sub: m.sub })) }));
    const main = offered.filter(g => g.kind !== 'sibling');
    const siblings = offered.filter(g => g.kind === 'sibling');
    if (main.length === 0 && siblings.length === 0) {
      this.hide();
      return;
    }
    this.el.replaceChildren(
      ...main.map(g => this.item(seed, g)),
      ...this.siblingsSection(seed, siblings, main.length > 0),
    );
    placeTouchMenu(this.el, opener);
  }

  hide(): void {
    if (!this.isOpen) {
      return;
    }
    this.openSeq++;
    this.el.classList.add('hidden');
    SelectionContextMenu.shown.delete(this);
    this.handlers.onPreview(null);
  }

  /** The producing feature's other buckets, under a "Select other" header. */
  private siblingsSection(seed: SelectedEntity, siblings: SelectionGroup[], divide: boolean): HTMLElement[] {
    if (siblings.length === 0) {
      return [];
    }
    const header = this.mutedRow('Select other');
    header.className = `${MUTED_CLASS} text-[10px] uppercase tracking-wide pt-2 ${divide ? 'border-t border-base-300 mt-1' : ''}`;
    return [header, ...siblings.map(g => this.item(seed, g))];
  }

  private item(seed: SelectedEntity, group: SelectionGroup): HTMLButtonElement {
    const button = document.createElement('button');
    button.className = ITEM_CLASS;
    button.textContent = `${group.label} (${group.members.length})`;
    button.addEventListener('mouseenter', () => this.handlers.onPreview(group.members));
    // A finger cannot hover, nor can every pen: the item shows what it would
    // select while it is pressed, before the lift commits to it. A finger's
    // pointer leaves the item as it lifts, a pen's as it moves off it.
    button.addEventListener('pointerdown', (e) => {
      if (pointerKindOf(e) !== 'mouse') {
        this.handlers.onPreview(group.members);
      }
    });
    const endPressPreview = (e: PointerEvent) => {
      if (pointerKindOf(e) !== 'mouse') {
        this.handlers.onPreview(null);
      }
    };
    button.addEventListener('pointerleave', endPressPreview);
    button.addEventListener('pointercancel', endPressPreview);
    button.addEventListener('click', () => {
      this.hide();
      this.handlers.onSelectGroup(group.kind, seed, group.members);
    });
    return button;
  }

  /** A non-interactive row; hovering it ends any item preview. */
  private mutedRow(text: string): HTMLDivElement {
    const row = document.createElement('div');
    row.className = MUTED_CLASS;
    row.textContent = text;
    row.addEventListener('mouseenter', () => this.handlers.onPreview(null));
    return row;
  }
}
