import type { SheetExportAnswer, SheetExportBody, SheetRef } from '../api';
import type { DeliveryResult, DesktopFileFilter } from '../desktop';
import { ConfigurationExport } from './export-configurations';
import { ICON_CLOSE } from './icons';

/** A drawing's sheets, for the dialog to offer: what is on screen when it opens. */
export type SheetExportTarget = {
  /** The download's base name: the drawing file without its directory and `.drawing.js`. */
  fileBase: string;
  sheets: SheetRef[];
  /** The sheet the pane shows, by its number from 1: what the dialog opens on. */
  current: number;
};

/** What the dialog needs of the page: how a sheet is asked for, and how a file is handed over. */
export type SheetExportDeps = {
  /** `POST /api/export` for the drawing on screen (`exportSheet` of the api). */
  exportSheet(body: SheetExportBody): Promise<SheetExportAnswer>;
  /** A native Save dialog on the desktop, a download elsewhere (`deliverFile`). */
  deliver(blob: Blob, name: string, filters: DesktopFileFilter[]): Promise<DeliveryResult>;
  /** Draws an SVG page as a PNG, `pixelsPerMm` to the millimetre; default the page's own canvas ({@link SheetExportDialog.rasterize}). */
  rasterize?(svg: Blob, pixelsPerMm: number): Promise<Blob>;
};

type SheetFormat = 'svg' | 'png' | 'dxf';

const ALL_SHEETS = 'all';
const SVG_FILTER: DesktopFileFilter = { name: 'SVG Images', extensions: ['svg'] };
const PNG_FILTER: DesktopFileFilter = { name: 'PNG Images', extensions: ['png'] };
const DXF_FILTER: DesktopFileFilter = { name: 'DXF Drawings', extensions: ['dxf'] };
const ZIP_FILTER: DesktopFileFilter = { name: 'ZIP Archives', extensions: ['zip'] };
/** The thinnest stroke the dialog sends; under it (or no number) the sheet keeps its own widths. */
const MIN_STROKE_WIDTH_MM = 0.01;
/** Dots per inch a PNG is offered at, and the one the dialog opens on. */
const PNG_DPI = [96, 150, 300, 600];
const DEFAULT_DPI = 150;
/** The longest side a PNG is drawn with, in pixels: past it the resolution is brought down (a browser's canvas has a limit). */
const MAX_PNG_SIDE = 16000;

/**
 * Export for a drawing file: its sheets, each as the page shows it. The
 * file's kind decides what an export means (docs/tech-drawings-plan.md
 * 5.3), so a drawing has this dialog in place of the model's: no solids, no
 * plane, no hidden-line switches — the views are set in the file.
 *
 * - **Format**: SVG, the page the engine writes; PNG, that page drawn by
 *   the browser at a chosen resolution; DXF, the sheet in millimetres of
 *   paper for a CAD program, its lines on a layer per kind.
 * - **Sheet**: the one on screen, another, or all of them. One request a
 *   sheet, as the server asks; several sheets leave as one zip.
 * - **Text** (DXF): as text in the sheet's font, which a program without
 *   the font draws in another, or as the letters' outlines.
 * - **Stroke width**: empty keeps the sheet's own line widths; in a DXF
 *   they are its layers' lineweights.
 * - **Stop at a row that did not build**: the server's `strict`. Off, the
 *   sheet is written with the views that built and says which did not.
 *
 * What the server answers is said in the dialog: its notes after a file was
 * written, the rows that did not build under `strict`, and the sheets to
 * choose from when the drawing changed under the dialog.
 */
export class SheetExportDialog {
  private readonly overlay: HTMLDivElement;
  private readonly sheetSection: HTMLElement;
  private readonly sheetSelect: HTMLSelectElement;
  private readonly strokeInput: HTMLInputElement;
  private readonly strictToggle: HTMLInputElement;
  private readonly dpiSection: HTMLElement;
  private readonly dpiSelect: HTMLSelectElement;
  private readonly textSection: HTMLElement;
  private readonly textSelect: HTMLSelectElement;
  private readonly exportBtn: HTMLButtonElement;
  private readonly statusEl: HTMLElement;
  private target: SheetExportTarget | null = null;
  private format: SheetFormat = 'svg';
  /** Bumped by every opening and closing: an export still running for an earlier one drops its result. */
  private session = 0;

  constructor(container: HTMLElement, private readonly deps: SheetExportDeps) {
    this.overlay = document.createElement('div');
    this.overlay.className = 'fixed inset-0 z-[300] bg-black/50 flex items-center justify-center hidden';
    this.overlay.dataset.ref = 'sheet-export';
    this.overlay.innerHTML = `
      <div data-ref="card" class="w-[380px] max-h-[calc(100dvh-2rem)] overflow-y-auto bg-base-100 border border-base-content/10 rounded-lg p-5 shadow-[0_4px_24px_rgba(0,0,0,0.5)]">
        <div class="flex items-center justify-between mb-4">
          <h3 class="text-sm font-medium text-base-content/90">Export drawing</h3>
          <button data-ref="close-btn" class="btn btn-ghost btn-square btn-xs text-base-content/60" aria-label="Close">
            <span class="[&>svg]:size-4">${ICON_CLOSE}</span>
          </button>
        </div>
        <p class="text-xs text-base-content/70 -mt-2 mb-4">Each sheet as the page shows it: border, title block and every view at its place and scale.</p>

        <div class="flex flex-col gap-3">
          <div>
            <label class="text-xs text-base-content/70 mb-1.5 block">Format</label>
            <div data-ref="format-pills" class="join w-full border border-base-content/10 rounded-lg">
              <input class="join-item btn btn-sm flex-1 border-0 border-r border-base-content/10 checked:btn-primary" type="radio" name="sheet-export-format" aria-label="SVG" data-format="svg" checked />
              <input class="join-item btn btn-sm flex-1 border-0 border-r border-base-content/10 checked:btn-primary" type="radio" name="sheet-export-format" aria-label="PNG" data-format="png" />
              <input class="join-item btn btn-sm flex-1 border-0" type="radio" name="sheet-export-format" aria-label="DXF" data-format="dxf" />
            </div>
          </div>

          <div data-ref="sheet-section">
            <label class="text-xs text-base-content/70 mb-1 block">Sheet</label>
            <select data-ref="sheet" class="select select-sm select-bordered w-full"></select>
          </div>

          <div data-ref="dpi-section" class="hidden">
            <label class="text-xs text-base-content/70 mb-1 block">Resolution</label>
            <select data-ref="dpi" class="select select-sm select-bordered w-full">
              ${PNG_DPI.map(dpi => `<option value="${dpi}"${dpi === DEFAULT_DPI ? ' selected' : ''}>${dpi} dpi</option>`).join('')}
            </select>
          </div>

          <div data-ref="text-section" class="hidden">
            <label class="text-xs text-base-content/70 mb-1 block">Text</label>
            <select data-ref="text" class="select select-sm select-bordered w-full">
              <option value="text" selected>As text, in the sheet's font</option>
              <option value="outlines">As outlines, no font needed</option>
            </select>
            <p class="text-xs leading-snug text-base-content/65 mt-1">Text stays editable, and a program without the font draws it in another. Outlines look the same everywhere.</p>
          </div>

          <div>
            <label class="text-xs text-base-content/70 mb-1 block">Stroke width (mm)</label>
            <input data-ref="stroke-width" type="number" class="input input-sm input-bordered w-full" placeholder="The sheet's own line widths" min="${MIN_STROKE_WIDTH_MM}" step="0.05" />
          </div>

          <label class="flex items-center justify-between cursor-pointer gap-3">
            <span class="text-xs text-base-content/70">Stop at a row that did not build</span>
            <input type="checkbox" data-ref="strict" class="toggle toggle-sm toggle-primary" />
          </label>
        </div>

        <div data-ref="status" class="hidden mt-3 flex items-start gap-2 text-xs text-base-content/70"></div>

        <div class="flex justify-end gap-2 mt-4">
          <button data-ref="cancel-btn" class="btn btn-ghost btn-sm">Cancel</button>
          <button data-ref="export-btn" class="btn btn-primary btn-sm">Export</button>
        </div>
      </div>
    `;
    container.appendChild(this.overlay);
    const ref = <T extends Element>(name: string) => this.overlay.querySelector<T>(`[data-ref="${name}"]`)!;
    this.sheetSection = ref('sheet-section');
    this.sheetSelect = ref('sheet');
    this.strokeInput = ref('stroke-width');
    this.strictToggle = ref('strict');
    this.dpiSection = ref('dpi-section');
    this.dpiSelect = ref('dpi');
    this.textSection = ref('text-section');
    this.textSelect = ref('text');
    this.exportBtn = ref('export-btn');
    this.statusEl = ref('status');

    ref<HTMLButtonElement>('close-btn').addEventListener('click', () => this.hide());
    ref<HTMLButtonElement>('cancel-btn').addEventListener('click', () => this.hide());
    this.overlay.addEventListener('click', (event) => {
      if (event.target === this.overlay) {
        this.hide();
      }
    });
    this.overlay.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        this.hide();
      }
    });
    for (const radio of this.overlay.querySelectorAll<HTMLInputElement>('[data-format]')) {
      radio.addEventListener('change', () => {
        const { format } = radio.dataset;
        if (radio.checked && (format === 'svg' || format === 'png' || format === 'dxf')) {
          this.format = format;
          this.dpiSection.classList.toggle('hidden', format !== 'png');
          this.textSection.classList.toggle('hidden', format !== 'dxf');
        }
      });
    }
    this.exportBtn.addEventListener('click', () => void this.export());
  }

  get isOpen(): boolean {
    return !this.overlay.classList.contains('hidden');
  }

  /** Open on a drawing's sheets, on the one on screen. */
  show(target: SheetExportTarget): void {
    this.session++;
    this.target = target;
    this.statusEl.classList.add('hidden');
    this.listSheets(target.sheets, String(target.current));
    this.setBusy(false);
    this.overlay.classList.remove('hidden');
    this.exportBtn.focus();
  }

  hide(): void {
    this.session++;
    this.overlay.classList.add('hidden');
  }

  /** The Sheet select: every sheet by its number and name, and all of them when there are several. */
  private listSheets(sheets: SheetRef[], selected: string): void {
    this.sheetSelect.replaceChildren();
    for (const sheet of sheets) {
      const option = document.createElement('option');
      option.value = String(sheet.number);
      option.textContent = `${sheet.number} — ${sheet.name}`;
      this.sheetSelect.appendChild(option);
    }
    if (sheets.length > 1) {
      const all = document.createElement('option');
      all.value = ALL_SHEETS;
      all.textContent = `All sheets (${sheets.length})`;
      this.sheetSelect.appendChild(all);
    }
    const offered = [...this.sheetSelect.options].some(option => option.value === selected);
    this.sheetSelect.value = offered ? selected : this.sheetSelect.options[0]?.value ?? '';
    // One sheet is no choice.
    this.sheetSection.classList.toggle('hidden', sheets.length <= 1);
    this.exportBtn.disabled = sheets.length === 0;
    if (sheets.length === 0) {
      this.showError('The drawing has no sheet to export: add one, e.g. sheet(\'A3\').');
    }
  }

  private strokeWidth(): number | undefined {
    const value = Number(this.strokeInput.value);
    return this.strokeInput.value.trim() !== '' && Number.isFinite(value) && value >= MIN_STROKE_WIDTH_MM ? value : undefined;
  }

  private async export(): Promise<void> {
    const target = this.target;
    if (!target || target.sheets.length === 0) {
      return;
    }
    const session = this.session;
    const format = this.format;
    const picked = this.sheetSelect.value;
    const numbers = picked === ALL_SHEETS ? target.sheets.map(sheet => sheet.number) : [Number(picked)];
    const strokeWidth = this.strokeWidth();
    const strict = this.strictToggle.checked;
    const outlines = format === 'dxf' && this.textSelect.value === 'outlines';
    // A PNG is the SVG page, drawn by the browser.
    const asked = format === 'dxf' ? 'dxf' : 'svg';
    this.setBusy(true);
    try {
      const files: { fileName: string; blob: Blob }[] = [];
      const warnings: string[] = [];
      for (const [index, number] of numbers.entries()) {
        this.showProgress(numbers.length > 1 ? `Exporting sheet ${index + 1} of ${numbers.length}...` : 'Exporting...');
        // One sheet a request: a drawing of several is asked for each.
        const answer = await this.deps.exportSheet({
          format: asked,
          sheet: number,
          ...(strict ? { strict: true } : {}),
          ...(strokeWidth !== undefined ? { strokeWidth } : {}),
          ...(outlines ? { text: 'outlines' as const } : {}),
        });
        if (session !== this.session) {
          return;
        }
        if (answer.ok === false) {
          this.refused(answer, target);
          return;
        }
        const svgName = answer.fileName ?? (target.sheets.length === 1 ? `${target.fileBase}.${asked}` : `${target.fileBase}-${number}.${asked}`);
        // A note names its sheet when there are several to tell apart.
        const label = numbers.length > 1 ? `Sheet ${answer.info.sheet ?? number}: ` : '';
        warnings.push(...answer.warnings.map(warning => `${label}${warning}`));
        if (format === 'png') {
          const dpi = Number(this.dpiSelect.value) || DEFAULT_DPI;
          const png = await (this.deps.rasterize ?? SheetExportDialog.rasterize)(answer.blob, dpi / 25.4);
          if (session !== this.session) {
            return;
          }
          files.push({ fileName: svgName.replace(/\.svg$/i, '.png'), blob: png });
        } else {
          files.push({ fileName: svgName, blob: answer.blob });
        }
      }
      const filter = format === 'png' ? PNG_FILTER : format === 'dxf' ? DXF_FILTER : SVG_FILTER;
      const outcome = files.length === 1
        ? await this.deps.deliver(files[0].blob, files[0].fileName, [filter])
        : await this.deps.deliver(await ConfigurationExport.archive(files), `${target.fileBase}-sheets.zip`, [ZIP_FILTER]);
      if (session !== this.session) {
        return;
      }
      if (outcome === 'failed') {
        throw new Error('The file could not be written.');
      }
      if (outcome === 'cancelled') {
        this.statusEl.classList.add('hidden');
      } else if (warnings.length > 0) {
        this.showNotes('Exported, with a note:', [...new Set(warnings)], 'text-warning');
      } else {
        this.hide();
      }
    } catch (error) {
      if (session === this.session) {
        this.showError((error as Error)?.message ?? String(error));
      }
    } finally {
      if (session === this.session) {
        this.setBusy(false);
      }
    }
  }

  /** The server refused a sheet: say why, with the rows that did not build, and offer the sheets it lists now. */
  private refused(answer: Extract<SheetExportAnswer, { ok: false }>, target: SheetExportTarget): void {
    if (answer.sheets && answer.sheets.length > 0) {
      // The drawing is not the one the dialog opened on: its sheets as they are now.
      this.target = { ...target, sheets: answer.sheets };
      this.listSheets(answer.sheets, this.sheetSelect.value);
    }
    if (answer.problems && answer.problems.length > 0) {
      this.showNotes('Not exported: a row of the sheet did not build.', answer.problems, 'text-error');
    } else {
      this.showError(answer.error);
    }
  }

  private setBusy(busy: boolean): void {
    this.exportBtn.disabled = busy || (this.target?.sheets.length ?? 0) === 0;
  }

  private showProgress(message: string): void {
    this.statusEl.classList.remove('hidden');
    this.statusEl.replaceChildren();
    const spinner = document.createElement('span');
    spinner.className = 'loading loading-spinner loading-xs';
    const text = document.createElement('span');
    text.textContent = message;
    this.statusEl.append(spinner, text);
  }

  private showError(message: string): void {
    this.statusEl.classList.remove('hidden');
    this.statusEl.replaceChildren();
    const text = document.createElement('span');
    text.className = 'text-error text-xs';
    text.dataset.ref = 'error';
    text.textContent = message;
    this.statusEl.appendChild(text);
  }

  private showNotes(lead: string, lines: string[], tone: string): void {
    this.statusEl.classList.remove('hidden');
    this.statusEl.replaceChildren();
    const list = document.createElement('div');
    list.className = `flex flex-col gap-1 ${tone} text-xs`;
    list.dataset.ref = 'notes';
    const head = document.createElement('span');
    head.textContent = lead;
    list.appendChild(head);
    for (const text of lines) {
      const line = document.createElement('span');
      line.textContent = text;
      list.appendChild(line);
    }
    this.statusEl.appendChild(list);
  }

  /**
   * An SVG page drawn as a PNG by the browser, on white: `pixelsPerMm`
   * pixels to the millimetre of its `viewBox`, fewer when a side would pass
   * {@link MAX_PNG_SIDE}. The page's text is outlines, so no font is asked
   * for and the picture is the page.
   */
  static async rasterize(svg: Blob, pixelsPerMm: number): Promise<Blob> {
    const text = await svg.text();
    const box = /viewBox="\s*[-\d.eE]+[\s,]+[-\d.eE]+[\s,]+([\d.eE]+)[\s,]+([\d.eE]+)\s*"/.exec(text);
    const widthMm = box ? Number(box[1]) : 0;
    const heightMm = box ? Number(box[2]) : 0;
    if (!(widthMm > 0) || !(heightMm > 0)) {
      throw new Error('The sheet has no size to draw a picture of.');
    }
    const scale = Math.min(pixelsPerMm, MAX_PNG_SIDE / Math.max(widthMm, heightMm));
    const width = Math.max(1, Math.round(widthMm * scale));
    const height = Math.max(1, Math.round(heightMm * scale));
    const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
    try {
      const image = new Image();
      image.decoding = 'async';
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('The sheet could not be drawn as a picture.'));
        image.src = url;
      });
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) {
        throw new Error('The sheet could not be drawn as a picture.');
      }
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, width, height);
      context.drawImage(image, 0, 0, width, height);
      return await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('The sheet could not be drawn as a picture.'))), 'image/png');
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}
