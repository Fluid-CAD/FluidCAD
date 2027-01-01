import { AccordionSection } from './accordion-section';
import { ICON_ALERT_DOT, ICON_ALERT_TRIANGLE, ICON_DOTS_VERTICAL, ICON_DRAWING, ICON_PENCIL, ICON_PLUS, ICON_SETTINGS, ICON_TRASH } from './icons';
import { showPopupMenu } from './popup-menu';
import { PANEL_ROW_COMFORTABLE } from './rail-styles';
import type { SheetSummary } from '../interactive/sheet-view/drawing-payload';

export type SheetsPanelEvents = {
  /** A sheet's row was clicked: its place among the drawing's sheets. */
  onSelect?: (index: number) => void;
  /** The header's "+": a sheet is to be added; `anchor` is the button, for a form to hang beside. Absent: no button. */
  onAdd?: (anchor: HTMLElement) => void;
  /**
   * A choice of a sheet row's menu: rename it, change its paper, standard
   * or orientation, delete it. `anchor` is the row. Absent: the rows have
   * no menu.
   */
  onAction?: (action: SheetRowAction, sheet: SheetSummary, anchor: HTMLElement) => void;
};

export type SheetRowAction = 'rename' | 'format' | 'delete';

/**
 * The Sheets list of a drawing's rail: one row per sheet — its name, its
 * paper and standard ("A3 · ISO") and how many views it holds — the sheet
 * the pane shows marked. A click shows another. Under the rows, the notices
 * about the drawing as a whole (the font its text is set in is not on this
 * machine), one quiet line each with the whole text as its tooltip.
 *
 * A section of the rail's column (`AccordionSection`), mounted by whoever
 * owns the column; pure DOM, told what to list.
 */
export class SheetsPanel {
  readonly section: AccordionSection;
  private sheets: SheetSummary[] = [];
  private current = 0;
  private warnings: string[] = [];

  constructor(private readonly events: SheetsPanelEvents = {}) {
    this.section = new AccordionSection('Sheets', {
      trailing: '<span data-ref="sheets-count" class="ml-auto text-xs text-base-content/40 tabular-nums"></span>'
        + (events.onAdd
          ? `<button data-ref="sheets-add" type="button" class="btn btn-ghost btn-square btn-xs text-base-content/50 hover:text-base-content/80 shrink-0 [&>svg]:size-3.5" title="Add a sheet" aria-label="Add a sheet">${ICON_PLUS}</button>`
          : ''),
      bodyClass: 'max-h-[40%] shrink-0 flex-none',
      // Over white paper in either theme: the rows need the header's surface to be read.
      sheet: true,
    });
    this.section.body.dataset.ref = 'sheets';
    this.section.body.addEventListener('click', (event) => {
      const row = (event.target as Element).closest<HTMLElement>('[data-sheet]');
      if (!row) {
        return;
      }
      const dots = (event.target as Element).closest<HTMLElement>('[data-ref="sheet-menu"]');
      if (dots) {
        const at = dots.getBoundingClientRect();
        this.openMenu(row, { clientX: at.left, clientY: at.bottom + 2 });
        return;
      }
      this.events.onSelect?.(Number(row.dataset.sheet));
    });
    this.section.body.addEventListener('contextmenu', (event) => {
      const row = (event.target as Element).closest<HTMLElement>('[data-sheet]');
      if (row && this.events.onAction) {
        event.preventDefault();
        this.openMenu(row, event);
      }
    });
    const add = this.section.header.querySelector<HTMLElement>('[data-ref="sheets-add"]');
    add?.addEventListener('click', (event) => {
      // The header folds its section when pressed: not by this button.
      event.stopPropagation();
      this.events.onAdd?.(add);
    });
  }

  /** A sheet row's menu, at `position`. */
  private openMenu(row: HTMLElement, position: { clientX: number; clientY: number }): void {
    const sheet = this.sheets.find(candidate => candidate.index === Number(row.dataset.sheet));
    const act = this.events.onAction;
    if (!sheet || !act) {
      return;
    }
    const host = this.section.body.closest<HTMLElement>('#fluidcad-viewer') ?? document.body;
    showPopupMenu(host, { clientX: position.clientX, clientY: position.clientY }, [
      { icon: ICON_PENCIL, label: 'Rename', disabled: sheet.rowId === null, onSelect: () => act('rename', sheet, row) },
      { icon: ICON_SETTINGS, label: 'Size and standard…', disabled: sheet.rowId === null, onSelect: () => act('format', sheet, row) },
      { icon: ICON_TRASH, label: 'Delete sheet', className: 'text-error', separated: true, disabled: sheet.rowId === null, onSelect: () => act('delete', sheet, row) },
    ]);
  }

  /** List `sheets`, `current` the one on screen, with the drawing's own notices under them. */
  update(sheets: SheetSummary[], current: number, warnings: string[] = []): void {
    this.sheets = sheets;
    this.current = current;
    this.warnings = warnings;
    this.render();
  }

  /** Mark another sheet as the one on screen. */
  setCurrent(index: number): void {
    if (index !== this.current) {
      this.current = index;
      this.render();
    }
  }

  private render(): void {
    const count = this.section.header.querySelector<HTMLElement>('[data-ref="sheets-count"]');
    if (count) {
      count.textContent = this.sheets.length > 1 ? String(this.sheets.length) : '';
    }
    const rows = this.sheets.map((sheet) => {
      const current = sheet.index === this.current;
      const tone = current ? 'border-l-2 border-primary bg-primary/10 text-primary' : 'text-base-content/80';
      const views = `${sheet.views} view${sheet.views === 1 ? '' : 's'}`;
      // Dangling annotations are rows that did not build too: the mark says how many of each.
      const broken = sheet.errors - sheet.dangling;
      const trouble = [
        ...(broken > 0 ? [`${broken} row${broken === 1 ? '' : 's'} of this sheet did not build`] : []),
        ...(sheet.dangling > 0 ? [`${sheet.dangling} annotation${sheet.dangling === 1 ? '' : 's'} of this sheet dangle${sheet.dangling === 1 ? 's' : ''}: what ${sheet.dangling === 1 ? 'it measures' : 'they measure'} is gone`] : []),
      ];
      const failed = trouble.length > 0
        ? `<span class="text-error shrink-0 [&>svg]:w-2.5 [&>svg]:h-2.5" data-ref="sheet-errors" title="${SheetsPanel.escape(trouble.join('; '))}">${ICON_ALERT_DOT}</span>`
        : '';
      return `
        <div class="group flex items-center gap-2 px-3 py-1.5 ${PANEL_ROW_COMFORTABLE} cursor-pointer hover:bg-base-content/[0.06] text-sm ${tone}"
          data-sheet="${sheet.index}" data-current="${current}" role="button" tabindex="0" title="${SheetsPanel.escape(`${sheet.name} — ${sheet.format}, ${views}`)}">
          <span class="shrink-0 [&>svg]:size-4 ${current ? '' : 'text-base-content/50'}">${ICON_DRAWING}</span>
          <span class="flex flex-col min-w-0 leading-tight">
            <span class="truncate">${SheetsPanel.escape(sheet.name)}</span>
            <span class="truncate text-[11px] ${current ? 'text-primary/70' : 'text-base-content/45'}">${SheetsPanel.escape(sheet.format)} · ${views}</span>
          </span>
          <span class="ml-auto"></span>${failed}${this.events.onAction ? `
          <button data-ref="sheet-menu" type="button" class="btn btn-ghost btn-square btn-xs shrink-0 text-base-content/40 hover:text-base-content/80 [&>svg]:size-3.5" title="Sheet actions" aria-label="Sheet actions">${ICON_DOTS_VERTICAL}</button>` : ''}
        </div>`;
    }).join('');
    const notices = this.warnings.map(warning => `
      <div class="flex items-start gap-1.5 px-3 py-1 text-[11px] leading-snug text-base-content/55" data-ref="drawing-warning" title="${SheetsPanel.escape(warning)}">
        <span class="text-warning shrink-0 mt-px [&>svg]:w-3 [&>svg]:h-3">${ICON_ALERT_TRIANGLE}</span>
        <span class="line-clamp-2">${SheetsPanel.escape(warning)}</span>
      </div>`).join('');
    this.section.body.innerHTML = (rows || AccordionSection.emptyState('No sheet yet — add <code>sheet(\'A3\')</code>.')) + notices;
  }

  private static escape(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
}
