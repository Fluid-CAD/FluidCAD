import { ICON_CLOSE, ICON_CUBE, ICON_TRASH } from '../ui/icons';
import { MENU_CLASS, MENU_ROW_CLASS } from '../ui/menu-styles';
import { openerOf, sizeMenuRows } from '../ui/touch-menu';
import type { PartPick, PickRef } from './workspace-picks';

/** What the list needs of its workspace. */
export type WorkspacePicksMenuDeps = {
  /** The workspace's title, as the words name it. */
  title: string;
  /** Where the list opens: the workspace's element, which it is placed in. */
  host: HTMLElement;
  /** What the workspace holds now, for the document it is on. */
  list(): PartPick[];
  /** The workspace no longer holds the picks named; null, none of them. */
  remove(which: readonly PickRef[] | null): void;
};

/** Keep the list clear of the workspace's edges by at least this much. */
const EDGE_MARGIN = 8;

/**
 * The parts a package's workspace can use (WP 5.12, D30), in its title bar:
 * the host's, not the workspace's page's. A button that shows how many picks
 * the workspace holds for the document it is on, hidden while it holds none,
 * and the short list it opens under it, in the app's menu look
 * ({@link MENU_CLASS}): a line that says what the workspace can do with them,
 * each pick by its name and its file with a control that removes it, and
 * Remove all. The list stays open while picks are removed one by one, and
 * closes on a press outside it, on Esc, when the window loses the focus (a
 * click into the workspace's page), and once nothing is left.
 *
 * Names and files come from the project and its packages: they are only
 * ever set as text.
 */
export class WorkspacePicksMenu {
  /** The title bar's button: hidden while the workspace holds no pick. */
  readonly button: HTMLButtonElement;
  private readonly count: HTMLSpanElement;
  /** The list on screen; null while it is closed. */
  private menu: HTMLElement | null = null;
  /** A line over the list, saying why it opened (a choice refused); null for none. */
  private note: string | null = null;
  private readonly onPointerDown = (event: PointerEvent) => {
    if (this.menu && !this.menu.contains(event.target as Node) && !this.button.contains(event.target as Node)) {
      this.close();
    }
  };
  private readonly onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && this.menu) {
      event.stopPropagation();
      this.close();
      this.button.focus();
    }
  };
  private readonly onBlur = () => this.close();

  constructor(private readonly deps: WorkspacePicksMenuDeps) {
    this.button = document.createElement('button');
    this.button.type = 'button';
    this.button.dataset.ref = 'workspace-picks';
    this.button.className = 'hidden btn btn-ghost btn-xs h-5 min-h-0 comfortable:h-8 px-1.5 gap-1 rounded-full text-[11px] font-normal '
      + 'text-base-content/60 hover:text-base-content shrink-0';
    this.button.title = WorkspacePicksMenu.tip(deps.title);
    this.button.setAttribute('aria-haspopup', 'dialog');
    this.button.setAttribute('aria-expanded', 'false');
    const icon = document.createElement('span');
    icon.className = 'flex [&>svg]:size-3.5';
    icon.innerHTML = ICON_CUBE;
    this.count = document.createElement('span');
    this.count.dataset.ref = 'workspace-picks-count';
    this.button.append(icon, this.count);
    this.button.addEventListener('click', () => (this.menu ? this.close() : this.open()));
  }

  /** The button's tooltip. */
  static tip(title: string): string {
    return `Parts ${title} can use`;
  }

  /** The line over the list. */
  static heading(title: string): string {
    return `${title} can read these and build them with other values`;
  }

  /** Whether the list is on screen. */
  get isOpen(): boolean {
    return this.menu !== null;
  }

  /**
   * Show what the workspace holds now: the count on the button, the button
   * hidden while it holds nothing, and the list drawn again while it is
   * open (closed once nothing is left).
   */
  sync(): void {
    const picks = this.deps.list();
    this.count.textContent = String(picks.length);
    // Named for the keyboard and a reader only while it is shown.
    if (picks.length > 0) {
      this.button.setAttribute('aria-label', `${WorkspacePicksMenu.tip(this.deps.title)}: ${picks.length}`);
    } else {
      this.button.removeAttribute('aria-label');
    }
    this.button.classList.toggle('hidden', picks.length === 0);
    if (!this.menu) {
      return;
    }
    if (picks.length === 0 && this.note === null) {
      this.close();
      return;
    }
    this.fill(this.menu, picks);
  }

  /**
   * Open the list under the button, with `note` over it when it is opened
   * to say why (the workspace holds as many as it may). Nothing when the workspace
   * holds no pick and there is nothing to say.
   */
  open(note: string | null = null): void {
    const picks = this.deps.list();
    if (picks.length === 0 && note === null) {
      return;
    }
    this.close();
    this.note = note;
    const menu = document.createElement('div');
    menu.dataset.ref = 'workspace-picks-menu';
    menu.className = `${MENU_CLASS} w-[300px] max-w-[calc(100%-16px)] flex flex-col outline-none`;
    menu.tabIndex = -1;
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-label', WorkspacePicksMenu.heading(this.deps.title));
    // Rows a finger can hit when a finger or a pen is the pointer in use:
    // the list is also opened with no press of its button, to say why.
    sizeMenuRows(menu, openerOf(null).kind);
    this.menu = menu;
    this.fill(menu, picks);
    this.deps.host.appendChild(menu);
    this.place(menu);
    this.button.setAttribute('aria-expanded', 'true');
    // After the press that opened it, so that press is not the one outside it.
    setTimeout(() => {
      if (this.menu === menu) {
        document.addEventListener('pointerdown', this.onPointerDown);
        document.addEventListener('keydown', this.onKeyDown, true);
        window.addEventListener('blur', this.onBlur);
      }
    }, 0);
    menu.focus();
  }

  /** Close the list. */
  close(): void {
    const menu = this.menu;
    if (!menu) {
      return;
    }
    this.menu = null;
    this.note = null;
    menu.remove();
    this.button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', this.onPointerDown);
    document.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('blur', this.onBlur);
  }

  /** The workspace is gone: the list and the button with it. */
  dispose(): void {
    this.close();
    this.button.remove();
  }

  /** The list's contents: the line, the note, a row for each pick, and Remove all. */
  private fill(menu: HTMLElement, picks: readonly PartPick[]): void {
    const heading = document.createElement('div');
    heading.dataset.ref = 'workspace-picks-heading';
    heading.className = 'px-2 pt-1 pb-1.5 text-[11px] leading-snug text-base-content/55 select-none';
    heading.textContent = WorkspacePicksMenu.heading(this.deps.title);
    const parts: HTMLElement[] = [heading];
    if (this.note !== null) {
      const note = document.createElement('div');
      note.dataset.ref = 'workspace-picks-note';
      note.className = 'px-2 pb-1.5 text-[11px] leading-snug text-warning';
      note.textContent = this.note;
      parts.push(note);
    }
    const list = document.createElement('ul');
    list.dataset.ref = 'workspace-picks-list';
    list.className = 'max-h-[280px] overflow-y-auto';
    for (const pick of picks) {
      list.appendChild(this.row(pick));
    }
    parts.push(list);
    if (picks.length > 0) {
      const rule = document.createElement('div');
      rule.className = 'my-1 border-t border-base-content/10';
      rule.setAttribute('role', 'separator');
      const all = document.createElement('button');
      all.type = 'button';
      all.dataset.ref = 'workspace-picks-remove-all';
      all.className = `${MENU_ROW_CLASS} text-error/90`;
      const icon = document.createElement('span');
      icon.className = 'flex shrink-0 [&>svg]:size-4';
      icon.innerHTML = ICON_TRASH;
      const label = document.createElement('span');
      label.textContent = 'Remove all';
      all.append(icon, label);
      all.addEventListener('click', () => this.deps.remove(null));
      parts.push(rule, all);
    }
    menu.replaceChildren(...parts);
  }

  /** One pick: its name (and how many, when counted) over its file, and its remove control. */
  private row(pick: PartPick): HTMLLIElement {
    const row = document.createElement('li');
    row.dataset.ref = 'workspace-pick';
    row.className = 'flex items-center gap-2 pl-2 pr-1 py-1 rounded hover:bg-base-content/[0.08]';
    const text = document.createElement('div');
    text.className = 'min-w-0 flex-1';
    const name = document.createElement('div');
    name.dataset.ref = 'workspace-pick-name';
    name.className = 'truncate text-[13px] text-base-content/85';
    name.textContent = pick.quantity !== undefined ? `${pick.name} × ${pick.quantity}` : pick.name;
    const file = document.createElement('div');
    file.dataset.ref = 'workspace-pick-file';
    file.className = 'truncate text-[11px] text-base-content/50';
    file.textContent = pick.package ? `${pick.path} (${pick.package.version})` : pick.path;
    file.title = file.textContent;
    text.append(name, file);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.dataset.ref = 'workspace-pick-remove';
    remove.className = 'btn btn-ghost btn-square btn-xs shrink-0 text-base-content/50 hover:text-base-content';
    remove.title = `Remove ${pick.name}`;
    remove.setAttribute('aria-label', `Remove ${pick.name}`);
    remove.innerHTML = `<span class="flex [&>svg]:size-3.5">${ICON_CLOSE}</span>`;
    remove.addEventListener('click', () => {
      this.deps.remove([{ path: pick.path, exportName: pick.exportName }]);
      // The row is gone: the keyboard stays in the list.
      this.menu?.focus();
    });
    row.append(text, remove);
    return row;
  }

  /** Under the button, its left edge at the button's, pulled back inside the workspace. */
  private place(menu: HTMLElement): void {
    const host = this.deps.host.getBoundingClientRect();
    const button = this.button.getBoundingClientRect();
    menu.style.top = `${button.bottom - host.top + 4}px`;
    const width = menu.getBoundingClientRect().width;
    const left = Math.min(button.left - host.left, host.width - width - EDGE_MARGIN);
    menu.style.left = `${Math.max(EDGE_MARGIN, left)}px`;
  }
}
