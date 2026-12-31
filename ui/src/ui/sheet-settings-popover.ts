import type { DrawingSheetOrientation, DrawingSheetSize, DrawingSheetStandard } from '../api';

/** What a sheet is made as, as the popover asks for it. */
export type SheetSettings = {
  size: DrawingSheetSize;
  standard: DrawingSheetStandard;
  orientation: DrawingSheetOrientation;
  name: string;
};

export type SheetSettingsRequest = {
  title: string;
  confirmLabel: string;
  /** Which of the fields are asked for. */
  fields: { name: boolean; format: boolean };
  initial: Partial<SheetSettings>;
};

const ISO_SIZES: DrawingSheetSize[] = ['A0', 'A1', 'A2', 'A3', 'A4'];
const ANSI_SIZES: DrawingSheetSize[] = ['A', 'B', 'C', 'D', 'E'];

/**
 * The small form a sheet is added or changed with, hung beside whatever
 * opened it: the paper (ISO A0–A4, ANSI A–E), the standard it follows (ISO
 * is first angle, ASME third), lying or standing, and its name. One at a
 * time; Escape, Cancel and a press beside it answer nothing (null).
 *
 * Until the standard is chosen by hand it follows the paper: an ISO size
 * is an ISO sheet, an ANSI size an ASME one.
 */
export class SheetSettingsPopover {
  /** The sizes offered, ISO then ANSI. */
  static readonly SIZES: readonly DrawingSheetSize[] = [...ISO_SIZES, ...ANSI_SIZES];

  private card: HTMLDivElement | null = null;
  private settle: ((value: SheetSettings | null) => void) | null = null;
  private readonly onOutside = (event: MouseEvent) => {
    if (this.card && !this.card.contains(event.target as Node)) {
      this.close(null);
    }
  };

  constructor(private readonly container: HTMLElement) {}

  /** The standard a paper size is taken to follow when none is said. */
  static standardOf(size: DrawingSheetSize): DrawingSheetStandard {
    return ISO_SIZES.includes(size) ? 'iso' : 'asme';
  }

  get isOpen(): boolean {
    return this.card !== null;
  }

  /** Ask beside `anchor`; resolves with what was entered, or null. */
  open(anchor: HTMLElement, request: SheetSettingsRequest): Promise<SheetSettings | null> {
    this.close(null);
    const size = request.initial.size ?? 'A3';
    const initial: SheetSettings = {
      size,
      standard: request.initial.standard ?? SheetSettingsPopover.standardOf(size),
      orientation: request.initial.orientation ?? 'landscape',
      name: request.initial.name ?? '',
    };
    const card = document.createElement('div');
    card.dataset.ref = 'sheet-settings';
    card.className = 'fixed z-[1004] w-60 flex flex-col gap-3 bg-base-100 text-base-content text-xs border border-base-300 rounded-lg shadow-md p-4';
    const option = (value: string, label: string, chosen: string) => `<option value="${value}"${value === chosen ? ' selected' : ''}>${label}</option>`;
    card.innerHTML = `
      <div class="font-medium text-sm">${request.title}</div>
      <label data-ref="name-row" class="flex flex-col gap-1"${request.fields.name ? '' : ' hidden'}>
        <span class="text-base-content/60">Name</span>
        <input data-ref="name" type="text" spellcheck="false" class="input input-sm input-bordered w-full" />
      </label>
      <div data-ref="format-rows" class="flex flex-col gap-3"${request.fields.format ? '' : ' hidden'}>
        <label class="flex flex-col gap-1">
          <span class="text-base-content/60">Size</span>
          <select data-ref="size" class="select select-sm select-bordered w-full">
            <optgroup label="ISO">${ISO_SIZES.map(value => option(value, value, initial.size)).join('')}</optgroup>
            <optgroup label="ANSI">${ANSI_SIZES.map(value => option(value, `ANSI ${value}`, initial.size)).join('')}</optgroup>
          </select>
        </label>
        <label class="flex flex-col gap-1">
          <span class="text-base-content/60">Standard</span>
          <select data-ref="standard" class="select select-sm select-bordered w-full">
            ${option('iso', 'ISO — first angle', initial.standard)}
            ${option('asme', 'ASME — third angle', initial.standard)}
          </select>
        </label>
        <label class="flex flex-col gap-1">
          <span class="text-base-content/60">Orientation</span>
          <select data-ref="orientation" class="select select-sm select-bordered w-full">
            ${option('landscape', 'Landscape', initial.orientation)}
            ${option('portrait', 'Portrait', initial.orientation)}
          </select>
        </label>
      </div>
      <div class="flex items-center justify-end gap-2 pt-1">
        <button data-ref="cancel" type="button" class="btn btn-ghost btn-sm">Cancel</button>
        <button data-ref="ok" type="button" class="btn btn-primary btn-sm min-w-16"></button>
      </div>`;
    const ref = <T extends HTMLElement>(name: string) => card.querySelector<T>(`[data-ref="${name}"]`)!;
    const name = ref<HTMLInputElement>('name');
    const sizeSelect = ref<HTMLSelectElement>('size');
    const standard = ref<HTMLSelectElement>('standard');
    const orientation = ref<HTMLSelectElement>('orientation');
    name.value = initial.name;
    ref('ok').textContent = request.confirmLabel;
    // The standard follows the paper until it is chosen by hand, when it was not given.
    let follows = request.initial.standard === undefined;
    standard.addEventListener('change', () => {
      follows = false;
    });
    sizeSelect.addEventListener('change', () => {
      if (follows) {
        standard.value = SheetSettingsPopover.standardOf(sizeSelect.value as DrawingSheetSize);
      }
    });
    const accept = () => this.close({
      size: sizeSelect.value as DrawingSheetSize,
      standard: standard.value as DrawingSheetStandard,
      orientation: orientation.value as DrawingSheetOrientation,
      name: name.value.trim(),
    });
    ref('ok').addEventListener('click', accept);
    ref('cancel').addEventListener('click', () => this.close(null));
    card.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.close(null);
      } else if (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        event.stopPropagation();
        accept();
      }
    });
    this.container.appendChild(card);
    this.card = card;
    // Beside what opened it, kept on the page.
    const at = anchor.getBoundingClientRect();
    const box = card.getBoundingClientRect();
    const left = Math.max(8, Math.min(at.right + 8, window.innerWidth - box.width - 8));
    const top = Math.max(8, Math.min(at.top, window.innerHeight - box.height - 8));
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
    document.addEventListener('mousedown', this.onOutside, true);
    (request.fields.name ? name : sizeSelect).focus();
    if (request.fields.name) {
      name.select();
    }
    return new Promise((resolve) => {
      this.settle = resolve;
    });
  }

  /** Take the form away; whoever asked is answered `value`. */
  close(value: SheetSettings | null = null): void {
    const settle = this.settle;
    this.settle = null;
    document.removeEventListener('mousedown', this.onOutside, true);
    this.card?.remove();
    this.card = null;
    settle?.(value);
  }
}
