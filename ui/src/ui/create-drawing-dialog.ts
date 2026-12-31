import type {
  CatalogPart,
  CatalogScanResult,
  CreateDrawingRequest,
  CreateDrawingResult,
  DrawingSheetOrientation,
  DrawingSheetSize,
  DrawingSheetStandard,
  NewDrawingViews,
} from '../api';
import { PartChoices } from '../interactive/sheet-view/part-choices';
import { ScaleField } from '../interactive/sheet-view/scale-field';
import type { OptionButton } from './controls';
import { ICON_CLOSE } from './icons';
import { SheetSettingsPopover } from './sheet-settings-popover';

/** The part a drawing is made of: its file, absolute, and what to call it in the dialog. */
export type CreateDrawingTarget = { absPath: string; label: string };

/** What the dialog needs of the page. */
export type CreateDrawingDeps = {
  /** The part file's exports (`scanPartCatalogFile`): a file of several parts asks which. */
  scan(absPath: string): Promise<CatalogScanResult | null>;
  /** `POST /api/drawing/create`. */
  create(request: CreateDrawingRequest): Promise<CreateDrawingResult>;
  /** Open the drawing that was written, in a tab. */
  open(absPath: string): void | Promise<void>;
  /**
   * The pictures of a file's parts, for the Part choice, drawn of the scan
   * as the Insert dialog draws its tiles: `of` a part's picture, null where
   * it cannot be drawn; `release` once they are drawn. None, no pictures.
   */
  thumbnails?: { of(part: CatalogPart): string | null; release(): void };
  /** Something to tell once the dialog is gone: the views did not fit the sheet at the scale asked for. */
  notify(message: string): void;
};

/** Long side × short side of each paper, in millimetres: what the preview is proportioned by. */
const PAPER: Record<DrawingSheetSize, [number, number]> = {
  A0: [1189, 841], A1: [841, 594], A2: [594, 420], A3: [420, 297], A4: [297, 210],
  A: [279.4, 215.9], B: [431.8, 279.4], C: [558.8, 431.8], D: [863.6, 558.8], E: [1117.6, 863.6],
};

const VIEWS: [NewDrawingViews, string][] = [
  ['three-view+iso', 'Three views and an isometric'],
  ['three-view', 'Three views'],
  ['front', 'Front view'],
  ['none', 'None — an empty sheet'],
];

const AUTO = 'auto';

/**
 * "Create drawing of…" for the part on a tab: a new `*.drawing.js` beside
 * the part's file, with one sheet and the views chosen laid out on it, then
 * opened in a tab of its own.
 *
 * - **Part**: asked only of a file that exports several, each with its
 *   picture ({@link PartChoices}).
 * - **Sheet**: its size (ISO A0–A4, ANSI A–E), the standard it follows —
 *   ISO draws projected views at first angle, ASME at third — and whether
 *   it lies or stands. The standard follows the size until it is chosen by
 *   hand.
 * - **Views**: none, the front view, three views (front, top, side), or
 *   those and an isometric one.
 * - **Scale**: Auto takes the largest of the usual scales at which the
 *   views fit the sheet; or a ratio.
 *
 * A sketch beside the fields shows where the views go on the paper: boxes
 * for views, not the part.
 */
export class CreateDrawingDialog {
  private readonly overlay: HTMLDivElement;
  private readonly partRow: HTMLElement;
  private readonly partChoice: OptionButton<string>;
  private readonly sizeSelect: HTMLSelectElement;
  private readonly standardSelect: HTMLSelectElement;
  private readonly orientationSelect: HTMLSelectElement;
  private readonly viewsSelect: HTMLSelectElement;
  private readonly scale: ScaleField;
  private readonly preview: HTMLElement;
  private readonly subject: HTMLElement;
  private readonly status: HTMLElement;
  private readonly createBtn: HTMLButtonElement;
  private target: CreateDrawingTarget | null = null;
  /** The standard follows the size until it is chosen by hand. */
  private standardFollows = true;
  /** Bumped by every opening and closing: an answer for an earlier one is dropped. */
  private session = 0;

  constructor(container: HTMLElement, private readonly deps: CreateDrawingDeps) {
    this.overlay = document.createElement('div');
    this.overlay.className = 'fixed inset-0 z-[300] bg-black/50 flex items-center justify-center hidden';
    this.overlay.dataset.ref = 'create-drawing';
    const select = 'select select-sm select-bordered w-full';
    const label = 'text-xs text-base-content/60 mb-1 block';
    this.overlay.innerHTML = `
      <div data-ref="card" role="dialog" aria-modal="true" aria-labelledby="create-drawing-title"
        class="w-[520px] max-w-[94vw] max-h-[calc(100dvh-2rem)] overflow-y-auto bg-base-100 border border-base-content/10 rounded-lg p-5 shadow-[0_4px_24px_rgba(0,0,0,0.5)]">
        <div class="flex items-center justify-between mb-4">
          <h3 id="create-drawing-title" class="text-sm font-medium text-base-content/90">Create drawing</h3>
          <button data-ref="close-btn" type="button" class="btn btn-ghost btn-square btn-xs text-base-content/60" aria-label="Close">
            <span class="[&>svg]:size-4">${ICON_CLOSE}</span>
          </button>
        </div>
        <p class="text-xs text-base-content/60 -mt-2 mb-4">A new drawing file of <span data-ref="subject" class="text-base-content/85"></span>, beside it: one sheet with the views laid out, which you then move, add to and export.</p>
        <div class="flex gap-4 max-sm:flex-col">
          <div class="flex flex-col gap-3 flex-1 min-w-0">
            <div data-ref="part-row" hidden>
              <span class="${label}">Part</span>
              <div data-ref="part-host"></div>
            </div>
            <div class="flex gap-2">
              <div class="flex-1 min-w-0">
                <label class="${label}">Sheet size</label>
                <select data-ref="size" class="${select}">
                  <optgroup label="ISO">${SheetSettingsPopover.SIZES.slice(0, 5).map(size => `<option value="${size}"${size === 'A3' ? ' selected' : ''}>${size}</option>`).join('')}</optgroup>
                  <optgroup label="ANSI">${SheetSettingsPopover.SIZES.slice(5).map(size => `<option value="${size}">ANSI ${size}</option>`).join('')}</optgroup>
                </select>
              </div>
              <div class="flex-1 min-w-0">
                <label class="${label}">Orientation</label>
                <select data-ref="orientation" class="${select}">
                  <option value="landscape" selected>Landscape</option>
                  <option value="portrait">Portrait</option>
                </select>
              </div>
            </div>
            <div>
              <label class="${label}">Standard</label>
              <select data-ref="standard" class="${select}">
                <option value="iso" selected>ISO — first angle</option>
                <option value="asme">ASME — third angle</option>
              </select>
            </div>
            <div>
              <label class="${label}">Views</label>
              <select data-ref="views" class="${select}">
                ${VIEWS.map(([value, text], index) => `<option value="${value}"${index === 0 ? ' selected' : ''}>${text}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="${label}">Scale</label>
              <div data-ref="scale-host"></div>
            </div>
          </div>
          <div class="w-[190px] max-sm:w-full shrink-0 flex flex-col gap-1.5">
            <span class="text-xs text-base-content/60">Layout</span>
            <div data-ref="preview" class="flex items-center justify-center h-[170px] rounded-md bg-base-300 p-2"></div>
            <span class="text-[11px] leading-snug text-base-content/45">Where the views go. Their size follows the part and the scale.</span>
          </div>
        </div>
        <div data-ref="status" class="hidden mt-3 text-xs text-error leading-snug"></div>
        <div class="flex items-center justify-end gap-2 mt-4">
          <button data-ref="cancel-btn" type="button" class="btn btn-ghost btn-sm">Cancel</button>
          <button data-ref="create-btn" type="button" class="btn btn-primary btn-sm min-w-20">Create</button>
        </div>
      </div>
    `;
    container.appendChild(this.overlay);
    const ref = <T extends HTMLElement>(name: string) => this.overlay.querySelector<T>(`[data-ref="${name}"]`)!;
    this.partRow = ref('part-row');
    this.partChoice = PartChoices.button('Part', 'Choose a part…');
    this.partChoice.element.dataset.ref = 'part';
    ref('part-host').appendChild(this.partChoice.element);
    this.sizeSelect = ref('size');
    this.standardSelect = ref('standard');
    this.orientationSelect = ref('orientation');
    this.viewsSelect = ref('views');
    this.preview = ref('preview');
    this.subject = ref('subject');
    this.status = ref('status');
    this.createBtn = ref('create-btn');
    this.scale = new ScaleField(ref('scale-host'), [{ key: AUTO, label: 'Auto — the largest that fits' }]);

    this.sizeSelect.addEventListener('change', () => {
      if (this.standardFollows) {
        this.standardSelect.value = SheetSettingsPopover.standardOf(this.sizeSelect.value as DrawingSheetSize);
      }
      this.drawPreview();
    });
    this.standardSelect.addEventListener('change', () => {
      this.standardFollows = false;
      this.drawPreview();
    });
    this.orientationSelect.addEventListener('change', () => this.drawPreview());
    this.viewsSelect.addEventListener('change', () => this.drawPreview());
    ref('close-btn').addEventListener('click', () => this.hide());
    ref('cancel-btn').addEventListener('click', () => this.hide());
    this.createBtn.addEventListener('click', () => void this.create());
    this.overlay.addEventListener('click', (event) => {
      if (event.target === this.overlay) {
        this.hide();
      }
    });
    this.overlay.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.hide();
      }
    });
  }

  get isOpen(): boolean {
    return !this.overlay.classList.contains('hidden');
  }

  /** Open for a part's file. Its exports are read meanwhile: a file of several parts then asks which. */
  show(target: CreateDrawingTarget): void {
    const session = ++this.session;
    this.target = target;
    this.subject.textContent = target.label;
    this.partRow.hidden = true;
    this.partChoice.setItems([]);
    this.partChoice.setValue(undefined);
    this.sizeSelect.value = 'A3';
    this.orientationSelect.value = 'landscape';
    this.standardSelect.value = 'iso';
    this.standardFollows = true;
    this.viewsSelect.value = 'three-view+iso';
    this.scale.set(AUTO);
    this.say(null);
    this.createBtn.disabled = false;
    this.drawPreview();
    this.overlay.classList.remove('hidden');
    this.createBtn.focus();
    void this.deps.scan(target.absPath).then((scan) => {
      const parts = (scan?.parts ?? []).filter(part => part.definitionKind !== 'generated');
      if (session !== this.session || parts.length < 2) {
        return;
      }
      const { thumbnails } = this.deps;
      // All of one file, which the dialog names: a part says its export where its name is not it.
      this.partChoice.setItems(PartChoices.items(parts.map(part => ({
        key: part.exportName,
        partName: part.partName,
        exportName: part.exportName,
        path: '',
        thumb: CreateDrawingDialog.picture(thumbnails, part),
      }))));
      thumbnails?.release();
      this.partChoice.setValue(parts[0].exportName);
      this.partRow.hidden = false;
    });
  }

  hide(): void {
    this.partChoice.close();
    this.session++;
    this.target = null;
    this.overlay.classList.add('hidden');
  }

  /** What the fields ask for, as the server takes it. */
  get request(): CreateDrawingRequest | null {
    if (!this.target) {
      return null;
    }
    const scale = this.scale.choice === AUTO ? AUTO : this.scale.value;
    if (scale === null) {
      return null;
    }
    return {
      part: this.target.absPath,
      ...(!this.partRow.hidden && this.partChoice.value !== undefined ? { exportName: this.partChoice.value } : {}),
      size: this.sizeSelect.value as DrawingSheetSize,
      standard: this.standardSelect.value as DrawingSheetStandard,
      orientation: this.orientationSelect.value as DrawingSheetOrientation,
      views: this.viewsSelect.value as NewDrawingViews,
      scale,
    };
  }

  /**
   * The sketch of a sheet with its views as boxes, as SVG markup: the paper
   * in its proportions, the title block's corner, and a box per view where
   * the layout puts it — the top view under the front view at first angle
   * (ISO) and over it at third (ASME), the side view to the right, the
   * isometric one in the corner the two leave.
   */
  static sketch(options: { size: DrawingSheetSize; orientation: DrawingSheetOrientation; standard: DrawingSheetStandard; views: NewDrawingViews }): string {
    const [long, short] = PAPER[options.size];
    const [width, height] = options.orientation === 'portrait' ? [short, long] : [long, short];
    // The paper is drawn 100 units along its longer side.
    const unit = 100 / Math.max(width, height);
    const w = width * unit;
    const h = height * unit;
    const box = (name: string, x: number, y: number, bw: number, bh: number, label: string) =>
      `<g data-view="${name}"><rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="0.8" fill="rgb(37 99 235 / 0.12)" stroke="#2563eb" stroke-width="0.7"/>`
      + `<text x="${(x + bw / 2).toFixed(1)}" y="${(y + bh / 2 + 1.6).toFixed(1)}" text-anchor="middle" font-size="4.6" fill="#1e3a8a" font-family="system-ui, sans-serif">${label}</text></g>`;
    const views: string[] = [];
    if (options.views !== 'none') {
      // The views' room: the paper above the title block, a margin in.
      const room = { x: w * 0.08, y: h * 0.08, w: w * 0.84, h: h * 0.66 };
      if (options.views === 'front') {
        views.push(box('front', room.x + room.w * 0.3, room.y + room.h * 0.25, room.w * 0.4, room.h * 0.5, 'Front'));
      } else {
        const gap = Math.min(room.w, room.h) * 0.09;
        const frontW = (room.w - gap) * 0.58;
        const sideW = room.w - gap - frontW;
        const frontH = (room.h - gap) * 0.58;
        const topH = room.h - gap - frontH;
        const above = options.standard === 'asme';
        const frontY = above ? room.y + topH + gap : room.y;
        const topY = above ? room.y : room.y + frontH + gap;
        views.push(box('front', room.x, frontY, frontW, frontH, 'Front'));
        views.push(box('top', room.x, topY, frontW, topH, 'Top'));
        views.push(box('side', room.x + frontW + gap, frontY, sideW, frontH, 'Side'));
        if (options.views === 'three-view+iso') {
          views.push(box('iso', room.x + frontW + gap, topY, sideW, topH, 'Iso'));
        }
      }
    }
    const title = `<rect x="${(w * 0.6).toFixed(1)}" y="${(h * 0.83).toFixed(1)}" width="${(w * 0.37).toFixed(1)}" height="${(h * 0.14).toFixed(1)}" fill="none" stroke="rgb(0 0 0 / 0.45)" stroke-width="0.5"/>`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 ${(w + 2).toFixed(1)} ${(h + 2).toFixed(1)}" class="max-w-full max-h-full" role="img" aria-label="Layout of the views on the sheet">`
      + `<rect x="0" y="0" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="#ffffff" stroke="rgb(0 0 0 / 0.35)" stroke-width="0.5"/>`
      + `<rect x="${(w * 0.03).toFixed(1)}" y="${(h * 0.03).toFixed(1)}" width="${(w * 0.94).toFixed(1)}" height="${(h * 0.94).toFixed(1)}" fill="none" stroke="rgb(0 0 0 / 0.45)" stroke-width="0.5"/>`
      + title + views.join('') + '</svg>';
  }

  /** A part's picture; null without a renderer, and where it fails (no WebGL to draw with). */
  private static picture(thumbnails: CreateDrawingDeps['thumbnails'], part: CatalogPart): string | null {
    try {
      return thumbnails?.of(part) ?? null;
    } catch {
      return null;
    }
  }

  private drawPreview(): void {
    this.preview.innerHTML = CreateDrawingDialog.sketch({
      size: this.sizeSelect.value as DrawingSheetSize,
      orientation: this.orientationSelect.value as DrawingSheetOrientation,
      standard: this.standardSelect.value as DrawingSheetStandard,
      views: this.viewsSelect.value as NewDrawingViews,
    });
  }

  private say(message: string | null): void {
    this.status.textContent = message ?? '';
    this.status.classList.toggle('hidden', message === null);
  }

  private async create(): Promise<void> {
    const request = this.request;
    if (!request) {
      this.say('The scale needs two positive numbers, like 1 : 2.');
      return;
    }
    const session = this.session;
    this.say(null);
    this.createBtn.disabled = true;
    const result = await this.deps.create(request);
    if (session !== this.session) {
      return;
    }
    this.createBtn.disabled = false;
    if (!result.success || !result.absPath) {
      this.say(result.reason ?? 'The drawing could not be made.');
      return;
    }
    this.hide();
    await this.deps.open(result.absPath);
    if (!result.fits) {
      this.deps.notify(`The views do not fit the sheet at ${result.scale ? ScaleField.text(result.scale) : 'this scale'}: choose a smaller scale or a larger sheet, or move them.`);
    } else if (!result.placed && request.views !== 'none') {
      this.deps.notify('The part could not be measured, so the views are at 1:1 where the sheet centres them.');
    }
  }
}
