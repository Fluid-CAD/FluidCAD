import { AccordionSection } from './accordion-section';
import { ICON_ALERT_DOT, ICON_ALERT_TRIANGLE, ICON_DRAWING } from './icons';
import { PANEL_ROW_COMFORTABLE } from './rail-styles';
import type { SheetSummary } from '../interactive/sheet-view/drawing-payload';

export type SheetsPanelEvents = {
  /** A sheet's row was clicked: its place among the drawing's sheets. */
  onSelect?: (index: number) => void;
};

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
      trailing: '<span data-ref="sheets-count" class="ml-auto text-xs text-base-content/40 tabular-nums"></span>',
      bodyClass: 'max-h-[40%] shrink-0 flex-none',
      // Over white paper in either theme: the rows need the header's surface to be read.
      sheet: true,
    });
    this.section.body.dataset.ref = 'sheets';
    this.section.body.addEventListener('click', (event) => {
      const row = (event.target as Element).closest<HTMLElement>('[data-sheet]');
      if (row) {
        this.events.onSelect?.(Number(row.dataset.sheet));
      }
    });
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
      const failed = sheet.errors > 0
        ? `<span class="text-error shrink-0 [&>svg]:w-2.5 [&>svg]:h-2.5" title="${sheet.errors} row${sheet.errors === 1 ? '' : 's'} of this sheet did not build">${ICON_ALERT_DOT}</span>`
        : '';
      return `
        <div class="group flex items-center gap-2 px-3 py-1.5 ${PANEL_ROW_COMFORTABLE} cursor-pointer hover:bg-base-content/[0.06] text-sm ${tone}"
          data-sheet="${sheet.index}" data-current="${current}" role="button" tabindex="0" title="${SheetsPanel.escape(`${sheet.name} — ${sheet.format}, ${views}`)}">
          <span class="shrink-0 [&>svg]:size-4 ${current ? '' : 'text-base-content/50'}">${ICON_DRAWING}</span>
          <span class="flex flex-col min-w-0 leading-tight">
            <span class="truncate">${SheetsPanel.escape(sheet.name)}</span>
            <span class="truncate text-[11px] ${current ? 'text-primary/70' : 'text-base-content/45'}">${SheetsPanel.escape(sheet.format)} · ${views}</span>
          </span>
          <span class="ml-auto"></span>${failed}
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
