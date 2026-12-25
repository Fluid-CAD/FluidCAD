import type { FlatLayerOverrides, FlatLayerRow, FlatLineKind, FlatLineType } from '../api';
import { Aci } from '../../../lib/io/drawing/aci';
import { FlatLayers } from '../../../lib/io/drawing/flat-layers';
import { PILL_COMFORTABLE } from './density-styles';

/** The line types as the table's select names them. */
const LINE_TYPE_LABELS: Record<FlatLineType, string> = { continuous: 'Continuous', dashed: 'Dashed', chain: 'Chain' };

/** How long the table waits after the last edit before it saves. */
export const SAVE_DELAY_MS = 400;

/**
 * The flat pattern export's layer table, as the export dialog shows it: one
 * row per kind of line — the outline, the cut-outs, the bend lines up and
 * down, the bend extents — each with its layer name, its colour (an AutoCAD
 * colour index: the swatches 1–9, or any index 1–255), its line type and
 * whether it is exported. Rows that share a name are written as one layer
 * with the first row's style, which a note under the table says. Every edit
 * is handed to {@link onChange} as the changes from the default table (the
 * owner saves them in the project); Reset goes back to the defaults.
 */
export class FlatLayerTable {
  readonly root: HTMLDivElement;
  /** The table changed: the overrides to save (null: back to the defaults). */
  onChange?: (overrides: FlatLayerOverrides | null) => void;

  private rows: FlatLayerRow[] = FlatLayers.resolve();
  private readonly body: HTMLDivElement;
  private readonly note: HTMLParagraphElement;
  private readonly problem: HTMLParagraphElement;
  private readonly saved: HTMLSpanElement;
  private popover: HTMLDivElement | null = null;
  private readonly onOutside = (event: MouseEvent) => {
    if (this.popover && !this.popover.contains(event.target as Node)) {
      this.closePicker();
    }
  };

  constructor(host: HTMLElement) {
    this.root = document.createElement('div');
    this.root.dataset.ref = 'flat-layer-table';
    this.root.className = 'flex flex-col gap-1.5';
    this.root.innerHTML = `
      <div class="flex items-center">
        <label class="text-xs text-base-content/60">Layers</label>
        <span class="flex-1"></span>
        <span data-ref="saved" class="text-[11px] text-base-content/45 mr-2"></span>
        <button data-ref="reset" type="button" class="btn btn-ghost btn-xs h-5 min-h-0 ${PILL_COMFORTABLE} text-base-content/60">Reset</button>
      </div>
      <div class="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_7rem_auto] gap-x-2 gap-y-1 items-center text-[11px] text-base-content/45">
        <span>Line</span><span>Layer</span><span>Color</span><span>Type</span><span>Export</span>
      </div>
      <div data-ref="rows" class="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_7rem_auto] gap-x-2 gap-y-1 items-center"></div>
      <p data-ref="note" class="hidden text-[11px] text-base-content/55"></p>
      <p data-ref="problem" class="hidden text-[11px] text-error"></p>
    `;
    host.appendChild(this.root);
    this.body = this.root.querySelector('[data-ref="rows"]')!;
    this.note = this.root.querySelector('[data-ref="note"]')!;
    this.problem = this.root.querySelector('[data-ref="problem"]')!;
    this.saved = this.root.querySelector('[data-ref="saved"]')!;
    this.root.querySelector<HTMLButtonElement>('[data-ref="reset"]')!.addEventListener('click', () => {
      this.rows = FlatLayers.resolve();
      this.render();
      this.onChange?.(null);
    });
    this.render();
  }

  /** The table the project uses, as the server answered it. */
  setRows(rows: FlatLayerRow[]): void {
    this.rows = rows.map(row => ({ ...row }));
    this.render();
  }

  get value(): FlatLayerRow[] {
    return this.rows.map(row => ({ ...row }));
  }

  /** The status beside Reset: saved, saving, or why the project's table was not used. */
  setStatus(text: string): void {
    this.saved.textContent = text;
  }

  /** The changes from the default table, cell by cell. */
  static overridesOf(rows: readonly FlatLayerRow[]): FlatLayerOverrides {
    const out: FlatLayerOverrides = {};
    for (const row of rows) {
      const base = FlatLayers.defaultOf(row.kind);
      const change: Partial<Omit<FlatLayerRow, 'kind'>> = {};
      if (row.name.trim() !== base.name) change.name = row.name.trim();
      if (row.color !== base.color) change.color = row.color;
      if (row.lineType !== base.lineType) change.lineType = row.lineType;
      if (row.export !== base.export) change.export = row.export;
      if (Object.keys(change).length > 0) {
        out[row.kind] = change;
      }
    }
    return out;
  }

  private render(): void {
    this.closePicker();
    this.body.replaceChildren();
    for (const row of this.rows) {
      this.body.append(...this.cells(row));
    }
    this.syncNotes();
  }

  private cells(row: FlatLayerRow): HTMLElement[] {
    const label = document.createElement('span');
    label.className = 'text-xs text-base-content/80 truncate';
    label.textContent = FlatLayers.LABELS[row.kind];

    const name = document.createElement('input');
    name.type = 'text';
    name.className = 'input input-xs input-bordered w-full font-mono';
    name.value = row.name;
    name.dataset.kind = row.kind;
    name.dataset.cell = 'name';
    name.setAttribute('aria-label', `${FlatLayers.LABELS[row.kind]}: layer name`);
    name.addEventListener('input', () => {
      row.name = name.value;
      this.changed();
    });

    const color = document.createElement('button');
    color.type = 'button';
    color.className = 'btn btn-xs h-6 min-h-0 comfortable:h-9 px-1.5 gap-1 btn-ghost border border-base-content/15 font-mono';
    color.dataset.kind = row.kind;
    color.dataset.cell = 'color';
    color.title = `${FlatLayers.LABELS[row.kind]}: color ${row.color}${Aci.NAMES[row.color] ? ` (${Aci.NAMES[row.color]})` : ''}`;
    color.innerHTML = `${FlatLayerTable.swatch(row.color, 12)}<span class="tabular-nums leading-none w-[1.9rem] text-left">${row.color}</span>`;
    color.addEventListener('click', (event) => {
      event.stopPropagation();
      this.openPicker(row, color);
    });

    const type = document.createElement('select');
    type.className = 'select select-xs select-bordered w-full';
    type.dataset.kind = row.kind;
    type.dataset.cell = 'lineType';
    for (const lineType of FlatLayers.LINE_TYPES) {
      const option = document.createElement('option');
      option.value = lineType;
      option.textContent = LINE_TYPE_LABELS[lineType];
      type.appendChild(option);
    }
    type.value = row.lineType;
    type.addEventListener('change', () => {
      row.lineType = type.value as FlatLineType;
      this.changed();
    });

    const exported = document.createElement('input');
    exported.type = 'checkbox';
    exported.className = 'toggle toggle-xs toggle-primary justify-self-center';
    exported.checked = row.export;
    exported.dataset.kind = row.kind;
    exported.dataset.cell = 'export';
    exported.setAttribute('aria-label', `Export ${FlatLayers.LABELS[row.kind]}`);
    exported.addEventListener('change', () => {
      row.export = exported.checked;
      this.syncDisabled(row.kind, !row.export);
      this.changed();
    });

    const cells = [label, name, color, type, exported];
    for (const cell of [label, name, color, type]) {
      cell.classList.toggle('opacity-45', !row.export);
    }
    return cells;
  }

  private syncDisabled(kind: FlatLineKind, off: boolean): void {
    for (const cell of this.body.querySelectorAll<HTMLElement>(`[data-kind="${kind}"]:not([data-cell="export"])`)) {
      cell.classList.toggle('opacity-45', off);
    }
  }

  private changed(): void {
    this.syncNotes();
    if (this.problemText() === null) {
      this.onChange?.(FlatLayerTable.overridesOf(this.rows));
    }
  }

  private problemText(): string | null {
    for (const row of this.rows) {
      const problem = FlatLayers.nameProblem(row.name);
      if (problem) {
        return `${FlatLayers.LABELS[row.kind]}: ${problem}`;
      }
    }
    return null;
  }

  private syncNotes(): void {
    const problem = this.problemText();
    this.problem.textContent = problem ?? '';
    this.problem.classList.toggle('hidden', problem === null);
    const sharing = FlatLayers.sharing(this.rows);
    const lines = sharing.map(row => {
      const first = this.rows.find(other => other.export && other.name.toUpperCase() === row.name.toUpperCase())!;
      return `${FlatLayers.LABELS[row.kind]} shares the layer ${first.name.trim()} with ${FlatLayers.LABELS[first.kind].toLowerCase()}: it is written in that row's colour and line type.`;
    });
    this.note.textContent = lines.join(' ');
    this.note.classList.toggle('hidden', lines.length === 0);
  }

  private openPicker(row: FlatLayerRow, anchor: HTMLElement): void {
    this.closePicker();
    const popover = document.createElement('div');
    popover.dataset.ref = 'aci-picker';
    popover.className = 'absolute z-[320] panel-bg border border-base-content/15 rounded-lg p-2 shadow-lg flex flex-col gap-2';
    const swatches = document.createElement('div');
    swatches.className = 'flex gap-1';
    for (let index = 1; index <= 9; index++) {
      const swatch = document.createElement('button');
      swatch.type = 'button';
      swatch.dataset.aci = String(index);
      swatch.className = `w-5 h-5 rounded border ${index === row.color ? 'border-primary ring-1 ring-primary' : 'border-base-content/20'}`;
      swatch.style.background = Aci.screen(index);
      swatch.title = `${index} ${Aci.NAMES[index]}`;
      swatch.addEventListener('click', () => this.pick(row, index));
      swatches.appendChild(swatch);
    }
    const field = document.createElement('label');
    field.className = 'flex items-center gap-2 text-[11px] text-base-content/60';
    field.innerHTML = `Index <input data-ref="aci-index" type="number" min="1" max="255" step="1" class="input input-xs input-bordered w-16 font-mono" value="${row.color}"/> <span data-ref="aci-preview">${FlatLayerTable.swatch(row.color, 14)}</span>`;
    const input = field.querySelector<HTMLInputElement>('input')!;
    const preview = field.querySelector<HTMLSpanElement>('[data-ref="aci-preview"]')!;
    input.addEventListener('input', () => {
      const value = Number(input.value);
      const ok = Aci.isIndex(value);
      input.classList.toggle('input-error', !ok);
      if (ok) {
        preview.innerHTML = FlatLayerTable.swatch(value, 14);
      }
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        const value = Number(input.value);
        if (Aci.isIndex(value)) {
          this.pick(row, value);
        }
      } else if (event.key === 'Escape') {
        event.stopPropagation();
        this.closePicker();
      }
    });
    input.addEventListener('change', () => {
      const value = Number(input.value);
      if (Aci.isIndex(value)) {
        this.pick(row, value);
      }
    });
    popover.append(swatches, field);
    const host = this.root;
    host.style.position = 'relative';
    host.appendChild(popover);
    const hostRect = host.getBoundingClientRect();
    const rect = anchor.getBoundingClientRect();
    popover.style.left = `${Math.max(0, rect.left - hostRect.left - 60)}px`;
    popover.style.top = `${rect.bottom - hostRect.top + 4}px`;
    this.popover = popover;
    setTimeout(() => document.addEventListener('mousedown', this.onOutside), 0);
  }

  private pick(row: FlatLayerRow, color: number): void {
    row.color = color;
    this.render();
    this.changed();
  }

  private closePicker(): void {
    this.popover?.remove();
    this.popover = null;
    document.removeEventListener('mousedown', this.onOutside);
  }

  /** A square of the colour as the screen shows it (index 7 white, on the dark theme). */
  static swatch(index: number, size: number): string {
    const fill = Aci.isIndex(index) ? Aci.screen(index) : 'transparent';
    return `<span class="inline-block rounded-sm border border-base-content/25 align-middle" style="width:${size}px;height:${size}px;background:${fill}"></span>`;
  }
}
