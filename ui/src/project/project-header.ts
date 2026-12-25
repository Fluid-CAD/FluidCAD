import { StoredCopy } from '../start/stored-copy';
import { ICON_ALERT_TRIANGLE, ICON_CHECK, ICON_CHEVRON_DOWN } from '../ui/icons';
import { MENU_ROW_CLASS } from '../ui/menu-styles';
import { openerOf, sizeMenuRows } from '../ui/touch-menu';
import type { KeepingState } from './kept-project';
import type { ProjectMenu, ProjectMenuRow } from './project-menu';

/** Something that waits for the user, with what they can do about it. */
export interface OpenIssue {
  /** The file it is about, if it is about one. */
  path: string | null;
  text: string;
  action: { label: string; run(): void } | null;
}

const PANEL =
  'absolute left-0 top-full mt-1 z-[200] w-[300px] max-w-[calc(100vw-1rem)] max-h-[70dvh] overflow-y-auto p-1 '
  + 'bg-base-100 border border-base-content/10 rounded-md shadow-[0_4px_12px_rgba(0,0,0,0.4)]';
const ROW_ICON = 'shrink-0 opacity-70 [&>svg]:size-4';
/** Between the panel and the window's edge. */
const EDGE_PX = 8;
/** Storing takes a moment after every change, which is nothing to tell. */
const SAVING_SHOWS_MS = 600;

/**
 * The project in the top bar of a page that keeps it itself: its name, and
 * whether it is stored. Both open what there is to say and do about that, and
 * the {@link ProjectMenu}.
 */
export class ProjectHeader {
  readonly element: HTMLDivElement;
  private readonly button: HTMLButtonElement;
  private readonly status: HTMLSpanElement;
  private readonly panel: HTMLDivElement;
  private readonly words: HTMLDivElement;
  private readonly rows: HTMLDivElement;
  private state: KeepingState | null = null;
  private issues: OpenIssue[] = [];
  private savingSince: number | null = null;
  private savingTimer = 0;
  /** A click is a press and its release on one element, which has to be there, and in its place, for both. */
  private isPressed = false;

  constructor(name: string, private readonly menu: Pick<ProjectMenu, 'rows'>) {
    this.element = document.createElement('div');
    this.element.className = 'relative shrink-0 mr-1';
    this.element.innerHTML = `
      <button data-ref="project" type="button" aria-haspopup="true" aria-expanded="false"
        class="btn btn-ghost btn-sm h-9 px-1.5 gap-1.5 font-normal max-w-[34vw] sm:max-w-[26vw]">
        <span data-ref="name" class="text-[17px] font-semibold text-base-content/80 tracking-tight truncate"></span>
        <span data-ref="status" role="status" class="flex items-center gap-1 text-xs whitespace-nowrap [&_svg]:size-3.5"></span>
        <span class="max-sm:hidden opacity-50 [&>svg]:size-3">${ICON_CHEVRON_DOWN}</span>
      </button>
      <div data-ref="panel" class="${PANEL} hidden">
        <div data-ref="words"></div>
        <div data-ref="rows"></div>
      </div>
    `;
    const ref = <T extends HTMLElement>(id: string) => this.element.querySelector<T>(`[data-ref="${id}"]`)!;
    this.button = ref('project');
    this.status = ref('status');
    this.panel = ref('panel');
    this.words = ref('words');
    this.rows = ref('rows');
    ref('name').textContent = name;
    this.button.addEventListener('click', (event) => this.toggle(!this.isOpen(), event));
    document.addEventListener('pointerdown', ({ target }) => {
      if (this.isOpen() && !this.element.contains(target as Node)) {
        this.toggle(false);
      }
    });
    this.panel.addEventListener('pointerdown', () => { this.isPressed = true; });
    for (const end of ['pointerup', 'pointercancel']) {
      // The click comes right after.
      window.addEventListener(end, () => this.isPressed && window.setTimeout(() => this.released()));
    }
    window.addEventListener('resize', () => this.isOpen() && this.keepInWindow());
    this.element.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.isOpen()) {
        event.stopPropagation();
        this.toggle(false);
        this.button.focus();
      }
    });
  }

  update(state: KeepingState, issues: OpenIssue[]): void {
    this.state = state;
    this.issues = issues;
    this.showStatus();
    if (this.isOpen() && !this.isPressed) {
      this.fillWords();
    }
  }

  private released(): void {
    this.isPressed = false;
    if (this.isOpen()) {
      this.fillWords();
    }
  }

  private isOpen(): boolean {
    return !this.panel.classList.contains('hidden');
  }

  /** `by` is the click that opens the panel, when one does. */
  private toggle(open: boolean, by?: Event): void {
    this.panel.classList.toggle('hidden', !open);
    this.button.setAttribute('aria-expanded', String(open));
    if (open) {
      // Rows a finger can hit when a finger or a pen tapped the name. The
      // panel is kept and shown again: stamped afresh at each opening, by
      // whoever opens it this time, and before it is measured.
      sizeMenuRows(this.panel, openerOf(by).kind);
      this.fillWords();
      this.fillRows();
      this.keepInWindow();
    }
  }

  /** A narrow window ends before the panel would. */
  private keepInWindow(): void {
    this.panel.style.left = '';
    const over = this.panel.getBoundingClientRect().right + EDGE_PX - window.innerWidth;
    if (over > 0) {
      this.panel.style.left = `${-over}px`;
    }
  }

  private showStatus(): void {
    window.clearTimeout(this.savingTimer);
    const isSaving = this.state!.status === 'saving';
    this.savingSince = isSaving ? this.savingSince ?? Date.now() : null;
    if (this.issues.length > 0) {
      this.say('text-warning', ICON_ALERT_TRIANGLE, this.state!.status === 'failed' ? 'Not saved' : 'Changed on disk');
    } else if (isSaving) {
      const showsIn = this.savingSince! + SAVING_SHOWS_MS - Date.now();
      if (showsIn <= 0) {
        this.say('text-base-content/60', '<span class="loading loading-spinner loading-xs"></span>', 'Saving…');
      } else {
        this.savingTimer = window.setTimeout(() => this.showStatus(), showsIn);
      }
    } else if (this.state!.place.kind === 'memory') {
      this.say('text-base-content/50', '', 'Not kept');
    } else {
      this.say('text-base-content/50', ICON_CHECK, 'Saved');
    }
  }

  /** Icon alone on a narrow window, the words staying for a screen reader. */
  private say(color: string, icon: string, text: string): void {
    if (this.status.dataset.says === text) {
      return;
    }
    this.status.dataset.says = text;
    this.status.className = `flex items-center gap-1 text-xs whitespace-nowrap [&_svg]:size-3.5 ${color}`;
    this.status.innerHTML = `${icon}<span class="${icon === '' ? '' : 'sr-only md:not-sr-only'}">${text}</span>`;
    this.button.title = text;
  }

  private fillWords(): void {
    const { state } = this;
    const parts: HTMLElement[] = [this.paragraph(ProjectHeader.summary(state!), 'text-base-content/80')];
    if (state!.copy) {
      const { text, title, isAtRisk } = StoredCopy.line(state!.copy);
      const line = this.paragraph(text, isAtRisk ? 'text-warning' : 'text-base-content/60');
      line.title = title;
      parts.push(line);
    }
    parts.push(...this.issues.map((issue) => this.issueRow(issue)));
    this.words.replaceChildren(...parts);
  }

  private fillRows(): void {
    this.rows.replaceChildren(...this.menu.rows(this.state!).flatMap((group) => [this.rule(), ...group.map((row) => this.row(row))]));
  }

  private static summary({ place, status, unsaved, waiting }: KeepingState): string {
    const where = place.kind === 'folder' ? `in the folder “${place.name}”` : 'in this browser';
    if (place.kind === 'memory') {
      return 'This project is not kept: it is gone when you close the page.';
    }
    if (status === 'saving') {
      return `Saving ${waiting === 1 ? 'a change' : `${waiting} changes`} ${where}…`;
    }
    if (status === 'saved') {
      return place.kind === 'folder' ? `Saved ${where}.` : `Stored ${where}.`;
    }
    return unsaved.length === 1 ? 'One file is not saved.' : `${unsaved.length || 'Some'} files are not saved.`;
  }

  private paragraph(text: string, className: string): HTMLParagraphElement {
    const line = document.createElement('p');
    line.className = `px-2 py-1 text-[13px] leading-snug break-words ${className}`;
    line.textContent = text;
    return line;
  }

  private issueRow({ text, action }: OpenIssue): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'flex items-start gap-2 px-2 py-1.5';
    const words = document.createElement('span');
    words.className = 'text-[13px] leading-snug text-base-content/80 break-words min-w-0 grow';
    words.textContent = text;
    row.appendChild(words);
    if (action) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-xs btn-outline btn-warning shrink-0';
      button.textContent = action.label;
      button.addEventListener('click', () => {
        this.toggle(false);
        action.run();
      });
      row.appendChild(button);
    }
    return row;
  }

  private rule(): HTMLDivElement {
    const rule = document.createElement('div');
    rule.className = 'my-1 border-t border-base-content/10';
    return rule;
  }

  private row({ icon, label, keys, run }: ProjectMenuRow): HTMLButtonElement {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = MENU_ROW_CLASS;
    row.innerHTML = `<span class="${ROW_ICON}">${icon}</span><span class="grow">${label}</span>`
      + (keys ? `<kbd class="font-sans text-xs text-base-content/50 pointer-coarse:hidden">${keys}</kbd>` : '');
    row.addEventListener('click', () => {
      this.toggle(false);
      run();
    });
    return row;
  }
}
