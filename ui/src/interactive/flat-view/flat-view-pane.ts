import type { FlatBendView, FlatPatternView } from '../../api';
import { ICON_CLOSE } from '../../ui/icons';
import { ScrollEdgeFade } from '../../ui/scroll-edge-fade';
import { FLAT_COLORS, FlatSvg, type FlatRegion, type FlatViewBox } from './flat-svg';

/** What the pane asks of whoever owns it. */
export type FlatViewPaneEvents = {
  onClose?: () => void;
  /** "Set Face": arm the pick of the face that lies on the bench. */
  onSet?: () => void;
  onCancelSet?: () => void;
  /** "Reset": back to the default face. */
  onReset?: () => void;
  onExport?: () => void;
  onToggleExtents?: (on: boolean) => void;
  /** A wall or bend under the pointer, in the drawing or the table; null when it leaves. */
  onHover?: (region: FlatRegion | null) => void;
  /** Another part picked in the part select. */
  onSelectPart?: (shapeId: string) => void;
  onTableCollapsed?: (collapsed: boolean) => void;
};

const BUTTON = 'btn btn-ghost btn-square btn-xs shrink-0 text-base-content/60 hover:text-base-content';

const ICON_FIT = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/></svg>';
const ICON_EXTENTS = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M5 2v12M11 2v12"/><path d="M8 2v12" stroke-dasharray="2 2"/></svg>';
const ICON_EXPORT = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M8 2v8M5 5l3-3 3 3M3 10v4h10v-4"/></svg>';
const ICON_CHEVRON = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 4.5l3 3 3-3"/></svg>';

/**
 * The flat pane: the part's flat pattern seen from above with the fixed face
 * on the bench, read-only. Its chrome — the title, the part select, the Fixed
 * chip with Set Face (and Reset once a face is set), the extents, fit, export
 * and close buttons — the drawing
 * (pan by dragging, zoom with the wheel, fit), its legend, and the bend table
 * docked under the flat (beside it when the panes are stacked), collapsible
 * to its header line. Pure DOM: the owner feeds it the data and does what
 * its events ask.
 */
export class FlatViewPane {
  readonly root: HTMLDivElement;
  private readonly partSelect: HTMLSelectElement;
  private readonly readOnlyTag: HTMLElement;
  private readonly fixedChip: HTMLSpanElement;
  private readonly setButton: HTMLButtonElement;
  private readonly resetButton: HTMLButtonElement;
  private readonly extentsButton: HTMLButtonElement;
  private readonly armedRow: HTMLDivElement;
  private readonly messageRow: HTMLDivElement;
  private readonly noticeRow: HTMLDivElement;
  private readonly body: HTMLDivElement;
  private readonly drawing: HTMLDivElement;
  private readonly svg: SVGSVGElement;
  private readonly geometryLayer: SVGGElement;
  private readonly labelLayer: SVGGElement;
  private readonly legend: HTMLDivElement;
  private readonly errorCard: HTMLDivElement;
  private readonly emptyCard: HTMLDivElement;
  private readonly table: HTMLDivElement;
  private readonly tableHeader: HTMLButtonElement;
  private readonly tableBody: HTMLDivElement;
  private readonly tableFade: ScrollEdgeFade;

  private views: FlatPatternView[] = [];
  private view: FlatPatternView | null = null;
  /** A face is set for the part on screen: Reset shows. */
  private faceSet = false;
  private extents = true;
  private highlight: FlatRegion | null = null;
  private box: FlatViewBox | null = null;
  /** The view box was moved by hand: a new render keeps it rather than fitting again. */
  private moved = false;
  private collapsed = false;
  private stacked = false;
  private drag: { x: number; y: number; box: FlatViewBox; pointer: number } | null = null;

  constructor(host: HTMLElement, private readonly events: FlatViewPaneEvents = {}) {
    this.root = document.createElement('div');
    this.root.className = 'fluidcad-flat-pane absolute z-[90] hidden flex flex-col panel-bg border-base-content/10 text-base-content select-none';
    this.root.dataset.ref = 'flat-pane';
    this.root.innerHTML = `
      <div class="flex items-center gap-2 px-3 h-10 shrink-0 border-b border-base-content/10">
        <span class="text-sm font-medium text-base-content/90 whitespace-nowrap shrink-0">Flat pattern</span>
        <span data-ref="read-only" class="text-[10px] uppercase tracking-wide text-base-content/45 border border-base-content/15 rounded px-1.5 py-[1px] whitespace-nowrap shrink-0">Read-only</span>
        <select data-ref="part" class="select select-xs select-bordered w-auto max-w-[11rem] min-w-[5rem] shrink-[3] hidden" title="The sheet metal part shown"></select>
        <span class="flex-1 min-w-0"></span>
        <span data-ref="fixed-chip" class="inline-flex items-center gap-1.5 min-w-0 shrink text-xs text-base-content/70 border border-base-content/15 rounded-full pl-2 pr-1 h-6">
          <span data-ref="fixed-text" class="truncate max-w-[12rem] min-w-[3rem]"></span>
          <button data-ref="set" type="button" class="btn btn-xs h-5 min-h-0 px-2 rounded-full btn-ghost text-primary whitespace-nowrap shrink-0" title="Pick the face that lies on the bench: its wall stays fixed">Set Face</button>
          <button data-ref="reset" type="button" class="hidden btn btn-xs h-5 min-h-0 px-2 rounded-full btn-ghost text-base-content/60 hover:text-base-content shrink-0" title="Back to the default: the first wall, its sketch-plane side on the bench">Reset</button>
        </span>
        <button data-ref="extents" type="button" class="${BUTTON}" title="Bend extents" aria-pressed="true"><span class="[&>svg]:size-4">${ICON_EXTENTS}</span></button>
        <button data-ref="fit" type="button" class="${BUTTON}" title="Fit the flat to the pane"><span class="[&>svg]:size-4">${ICON_FIT}</span></button>
        <button data-ref="export" type="button" class="${BUTTON}" title="Export the flat pattern as a DXF or SVG"><span class="[&>svg]:size-4">${ICON_EXPORT}</span></button>
        <button data-ref="close" type="button" class="${BUTTON}" title="Close the flat pattern"><span class="[&>svg]:size-4">${ICON_CLOSE}</span></button>
      </div>
      <div data-ref="armed" class="hidden flex items-center gap-2 px-3 py-1.5 text-xs bg-primary/10 text-base-content/85 border-b border-base-content/10">
        <span class="flex-1">Click the face of a wall that lies on the bench. That wall stays fixed. <span class="text-base-content/50">Esc to cancel</span></span>
        <button data-ref="cancel-set" type="button" class="btn btn-ghost btn-xs h-5 min-h-0">Cancel</button>
      </div>
      <div data-ref="message" class="hidden px-3 py-1.5 text-xs text-error border-b border-base-content/10"></div>
      <div data-ref="notice" class="hidden px-3 py-1.5 text-xs text-warning border-b border-base-content/10"></div>
      <div data-ref="body" class="flex-1 min-h-0 flex flex-col">
        <div data-ref="drawing" class="relative flex-1 min-h-[120px] min-w-0 overflow-hidden cursor-grab">
          <svg data-ref="svg" class="absolute inset-0 w-full h-full text-base-content" xmlns="http://www.w3.org/2000/svg">
            <g data-ref="geometry"></g>
            <g data-ref="labels"></g>
          </svg>
          <div data-ref="legend" class="absolute left-2 bottom-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-base-content/70 bg-base-100/80 rounded px-2 py-1 pointer-events-none">
            <span class="inline-flex items-center gap-1"><svg width="18" height="6"><line x1="0" y1="3" x2="18" y2="3" stroke="${FLAT_COLORS.up}" stroke-width="2"/></svg>Up</span>
            <span class="inline-flex items-center gap-1"><svg width="18" height="6"><line x1="0" y1="3" x2="18" y2="3" stroke="${FLAT_COLORS.down}" stroke-width="2" stroke-dasharray="5 3"/></svg>Down</span>
            <span data-ref="legend-extents" class="inline-flex items-center gap-1"><svg width="18" height="6"><line x1="0" y1="3" x2="18" y2="3" stroke="${FLAT_COLORS.extent}" stroke-width="1"/></svg>Bend extents</span>
            <span class="inline-flex items-center gap-1"><svg width="10" height="12" viewBox="0 0 10 12"><path d="M5 12 L1.5 4.5 A3.6 3.6 0 1 1 8.5 4.5 Z" fill="${FLAT_COLORS.fixed}"/></svg>Fixed</span>
          </div>
          <div data-ref="error" class="hidden absolute inset-x-6 top-1/2 -translate-y-1/2 text-center text-xs">
            <p data-ref="error-message" class="text-error font-medium"></p>
            <p data-ref="error-hint" class="mt-1 text-base-content/60"></p>
            <p class="mt-2 text-base-content/45">The faces in the way are lit in the model.</p>
          </div>
          <div data-ref="empty" class="hidden absolute inset-x-6 top-1/2 -translate-y-1/2 text-center text-xs text-base-content/55">
            This model has no sheet metal part to unfold.
          </div>
        </div>
        <div data-ref="table" class="shrink-0 border-t border-base-content/10 flex flex-col min-h-0 min-w-0">
          <button data-ref="table-header" type="button" class="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-1.5 min-h-8 shrink-0 text-xs text-left hover:bg-base-content/5" aria-expanded="true"></button>
          <div data-ref="table-body" class="overflow-auto max-h-[34vh]"></div>
        </div>
      </div>
    `;
    host.appendChild(this.root);

    const ref = <T extends Element>(name: string) => this.root.querySelector<T>(`[data-ref="${name}"]`)!;
    this.partSelect = ref('part');
    this.readOnlyTag = ref('read-only');
    this.fixedChip = ref('fixed-text');
    this.setButton = ref('set');
    this.resetButton = ref('reset');
    this.extentsButton = ref('extents');
    this.armedRow = ref('armed');
    this.messageRow = ref('message');
    this.noticeRow = ref('notice');
    this.body = ref('body');
    this.drawing = ref('drawing');
    this.svg = ref('svg');
    this.geometryLayer = ref('geometry');
    this.labelLayer = ref('labels');
    this.legend = ref('legend');
    this.errorCard = ref('error');
    this.emptyCard = ref('empty');
    this.table = ref('table');
    this.tableHeader = ref('table-header');
    this.tableBody = ref('table-body');
    // A long table scrolls; its last rows fade while more are below, never a half-cut row.
    this.tableFade = new ScrollEdgeFade(this.tableBody);

    ref<HTMLButtonElement>('close').addEventListener('click', () => this.events.onClose?.());
    ref<HTMLButtonElement>('fit').addEventListener('click', () => this.fit());
    ref<HTMLButtonElement>('export').addEventListener('click', () => this.events.onExport?.());
    ref<HTMLButtonElement>('cancel-set').addEventListener('click', () => this.events.onCancelSet?.());
    this.setButton.addEventListener('click', () => this.events.onSet?.());
    this.resetButton.addEventListener('click', () => this.events.onReset?.());
    this.extentsButton.addEventListener('click', () => {
      this.setExtents(!this.extents);
      this.events.onToggleExtents?.(this.extents);
    });
    this.partSelect.addEventListener('change', () => this.events.onSelectPart?.(this.partSelect.value));
    this.tableHeader.addEventListener('click', () => {
      this.setTableCollapsed(!this.collapsed);
      this.events.onTableCollapsed?.(this.collapsed);
    });
    this.bindDrawing();
  }

  get visible(): boolean {
    return !this.root.classList.contains('hidden');
  }

  /** The part on screen; null when there is none. */
  get current(): FlatPatternView | null {
    return this.view;
  }

  show(): void {
    this.root.classList.remove('hidden');
    this.draw();
  }

  hide(): void {
    this.root.classList.add('hidden');
  }

  /** Every sheet metal part of the scene, and which one to show (its solid id; the first when absent or gone). */
  setData(views: FlatPatternView[], shapeId: string | null): void {
    const previous = this.view;
    this.views = views;
    this.view = views.find(view => view.shapeId === shapeId) ?? views[0] ?? null;
    if (!previous || !this.view || previous.shapeId !== this.view.shapeId || !FlatViewPane.sameSize(previous, this.view)) {
      this.moved = false;
    }
    this.renderPartSelect();
    this.renderChrome();
    this.renderTable();
    this.draw();
  }

  setHighlight(region: FlatRegion | null): void {
    if (this.highlight?.kind === region?.kind && this.highlight?.id === region?.id) {
      return;
    }
    this.highlight = region;
    this.drawGeometry();
    this.drawLabels();
    for (const row of this.tableBody.querySelectorAll<HTMLTableRowElement>('tr[data-bend]')) {
      row.classList.toggle('bg-primary/15', region?.kind === 'bend' && Number(row.dataset.bend) === region.id);
    }
  }

  setExtents(on: boolean): void {
    this.extents = on;
    this.extentsButton.setAttribute('aria-pressed', String(on));
    this.extentsButton.classList.toggle('text-primary', on);
    this.root.querySelector('[data-ref="legend-extents"]')!.classList.toggle('hidden', !on);
    this.drawGeometry();
  }

  get extentsShown(): boolean {
    return this.extents;
  }

  /** The Set Face pick is armed: the hint row shows and Set Face reads as pressed. */
  setArmed(armed: boolean): void {
    this.armedRow.classList.toggle('hidden', !armed);
    this.setButton.classList.toggle('btn-active', armed);
  }

  /** Why a click was not taken as the face on the bench. */
  setMessage(text: string | null): void {
    this.messageRow.textContent = text ?? '';
    this.messageRow.classList.toggle('hidden', !text);
  }

  /**
   * What the pane holds for the part on screen besides its flat: whether a
   * face is set for it (Reset shows), and a line to tell — the wall of the
   * face that was set is gone, so the flat is on the default again.
   */
  setFace(state: { set: boolean; notice: string | null }): void {
    this.faceSet = state.set;
    this.noticeRow.textContent = state.notice ?? '';
    this.noticeRow.classList.toggle('hidden', !state.notice);
    this.renderChrome();
  }

  /** Stacked under the model on a narrow window: the table sits beside the flat. */
  setStacked(stacked: boolean): void {
    const changed = stacked !== this.stacked;
    this.stacked = stacked;
    this.body.classList.toggle('flex-col', !stacked);
    this.body.classList.toggle('flex-row', stacked);
    this.table.classList.toggle('border-t', !stacked);
    this.table.classList.toggle('border-l', stacked);
    // Beside the flat the table takes the width its columns need, up to 60 %
    // of the pane; narrower still, it scrolls sideways within itself.
    this.table.classList.toggle('max-w-[60%]', stacked);
    // The columns pack closer and the units move up to the headers, so the seven fit.
    this.table.classList.toggle('[&_td]:px-2', stacked);
    this.table.classList.toggle('[&_th]:px-2', stacked);
    this.tableBody.classList.toggle('max-h-[34vh]', !stacked);
    this.tableBody.classList.toggle('flex-1', stacked);
    if (changed) {
      this.renderTable();
    }
    this.moved = false;
    this.draw();
  }

  setTableCollapsed(collapsed: boolean): void {
    this.collapsed = collapsed;
    this.tableBody.classList.toggle('hidden', collapsed);
    this.tableHeader.setAttribute('aria-expanded', String(!collapsed));
    this.tableHeader.querySelector('[data-ref="chevron"]')?.classList.toggle('-rotate-90', collapsed);
  }

  get tableCollapsed(): boolean {
    return this.collapsed;
  }

  /** Fit the whole flat to the drawing area. */
  fit(): void {
    this.moved = false;
    this.draw();
  }

  /** Draw again at the pane's size: after the layout moved it. */
  relayout(): void {
    if (!this.moved) {
      this.box = null;
    }
    this.draw();
  }

  // -------------------------------------------------------------------------

  private renderPartSelect(): void {
    this.partSelect.replaceChildren();
    for (const view of this.views) {
      const option = document.createElement('option');
      option.value = view.shapeId;
      option.textContent = view.label;
      this.partSelect.appendChild(option);
    }
    this.partSelect.classList.toggle('hidden', this.views.length < 2);
    // The part select takes the Read-only tag's room: the title bar holds Set Face and Reset on one line.
    this.readOnlyTag.classList.toggle('hidden', this.views.length >= 2);
    if (this.view) {
      this.partSelect.value = this.view.shapeId;
    }
  }

  private renderChrome(): void {
    const view = this.view;
    const chip = this.fixedChip.parentElement!;
    // The chip's own display goes with it: `hidden` does not win over `inline-flex`.
    chip.classList.toggle('hidden', !view);
    chip.classList.toggle('inline-flex', !!view);
    if (!view) {
      return;
    }
    // A part with no wall is fixed on its first bend, named by the feature that made it; a failed part's own face may be the trouble.
    const label = view.fixed.label ?? (view.error ? '—' : 'the first bend');
    this.fixedChip.textContent = view.fixed.explicit ? `Fixed: ${label}` : `Fixed: ${label} (default)`;
    this.fixedChip.title = view.fixed.explicit
      ? 'The wall picked with Set Face stays fixed, the picked face on the bench. Kept while the file is open, not saved with it. Reset goes back to the default.'
      : view.fixed.wall === null && !view.error
        ? 'The part has no flat wall: it unrolls from its first bend.'
        : 'By default the first wall stays fixed, its sketch-plane side on the bench.';
    this.resetButton.classList.toggle('hidden', !(view.fixed.explicit || this.faceSet));
  }

  private renderTable(): void {
    this.renderTableRows();
    this.tableFade.sync();
  }

  private renderTableRows(): void {
    const view = this.view;
    this.table.classList.toggle('hidden', !view);
    if (!view) {
      return;
    }
    const unit = view.unit;
    const bends = view.bends;
    const size = view.size ? `${FlatSvg.length(view.size.width)} × ${FlatSvg.length(view.size.height)} ${unit}` : '—';
    const area = view.area !== null ? `${FlatViewPane.thousands(view.area)} ${unit}²` : '—';
    this.tableHeader.innerHTML = `
      <span data-ref="chevron" class="[&>svg]:size-3 text-base-content/50 transition-transform ${this.collapsed ? '-rotate-90' : ''}">${ICON_CHEVRON}</span>
      <span class="font-medium text-base-content/85 truncate max-w-[16rem]">${escapeHtml(view.label)}</span>
      <span class="whitespace-nowrap"><span class="text-base-content/50">Bends</span> <span data-ref="bend-count" class="tabular-nums text-base-content/80">${bends.length}</span></span>
      <span class="flex-1"></span>
      <span class="whitespace-nowrap"><span class="text-base-content/50">t</span> <span class="tabular-nums text-base-content/80">${FlatSvg.length(view.thickness)} ${unit}</span></span>
      <span class="whitespace-nowrap ml-2"><span class="text-base-content/50">Flat</span> <span data-ref="flat-size" class="tabular-nums text-base-content/80">${size}</span></span>
      <span class="whitespace-nowrap ml-2"><span class="text-base-content/50">Area</span> <span data-ref="flat-area" class="tabular-nums text-base-content/80">${area}</span></span>
    `;
    if (view.error) {
      this.tableBody.innerHTML = `<p class="px-3 py-2 text-xs text-base-content/50">No bend table: the part cannot be unfolded.</p>`;
      return;
    }
    if (bends.length === 0) {
      // A part with no flat wall is rolled throughout (a cone, a tube of arcs): it has bends, but no bend line to list.
      const empty = view.walls.length === 0 ? 'The part is rolled throughout: it has no flat wall and no bend line.' : 'The part has no bends.';
      this.tableBody.innerHTML = `<p class="px-3 py-2 text-xs text-base-content/50">${empty}</p>`;
      return;
    }
    // Stacked, the table sits beside the flat in half the width: the units go up to the headers.
    const compact = this.stacked;
    const withUnit = (label: string) => `${label} <span class="text-base-content/35">${escapeHtml(unit)}</span>`;
    const head = compact
      ? ['#', 'Angle', 'Direction', withUnit('Radius'), 'K-factor', withUnit('Allowance'), withUnit('Length')]
      : ['#', 'Angle', 'Direction', 'Inside radius', 'K-factor', 'Allowance', 'Length'];
    const rows = bends.map(bend => FlatViewPane.row(bend, compact ? null : unit)).join('');
    this.tableBody.innerHTML = `
      <table class="w-full text-xs tabular-nums">
        <thead class="sticky top-0 panel-bg text-base-content/50">
          <tr>${head.map((label, i) => `<th class="font-normal whitespace-nowrap px-3 py-1 ${i < 3 ? 'text-left' : 'text-right'}">${label}</th>`).join('')}</tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    `;
    const lit = this.highlight?.kind === 'bend' ? this.highlight.id : null;
    for (const row of this.tableBody.querySelectorAll<HTMLTableRowElement>('tr[data-bend]')) {
      row.classList.toggle('bg-primary/15', Number(row.dataset.bend) === lit);
      row.addEventListener('pointerenter', () => this.events.onHover?.({ kind: 'bend', id: Number(row.dataset.bend) }));
      row.addEventListener('pointerleave', () => this.events.onHover?.(null));
    }
  }

  /** A bend's row; `unit` null when the headers carry it. */
  private static row(bend: FlatBendView, unit: string | null): string {
    const length = (text: string) => unit === null ? text : `${text} ${unit}`;
    const up = bend.direction === 'up';
    const color = up ? FLAT_COLORS.up : FLAT_COLORS.down;
    const swatch = `<svg width="14" height="6" class="inline-block mr-1 align-middle"><line x1="0" y1="3" x2="14" y2="3" stroke="${color}" stroke-width="2"${up ? '' : ' stroke-dasharray="4 2"'}/></svg>`;
    return `<tr data-bend="${bend.id}" class="border-t border-base-content/5 hover:bg-base-content/5 cursor-default">`
      + `<td class="whitespace-nowrap px-3 py-1 text-left text-base-content/80">${bend.number}</td>`
      + `<td class="whitespace-nowrap px-3 py-1 text-left">${FlatSvg.length(bend.angle)}°</td>`
      + `<td class="whitespace-nowrap px-3 py-1 text-left">${swatch}${up ? 'Up' : 'Down'}</td>`
      + `<td class="whitespace-nowrap px-3 py-1 text-right"${bend.conical ? ' title="Rolled on a cone: the angle is its turn about the cone\'s axis; the radius and the allowance are where the cone is widest."' : ''}>${length(FlatSvg.length(bend.radius))}${bend.conical ? ' <span class="text-base-content/60">cone</span>' : ''}</td>`
      + `<td class="whitespace-nowrap px-3 py-1 text-right">${FlatSvg.length(bend.kFactor)}</td>`
      + `<td class="whitespace-nowrap px-3 py-1 text-right">${length(bend.allowance.toFixed(3))}</td>`
      + `<td class="whitespace-nowrap px-3 py-1 text-right">${length(FlatSvg.length(bend.length))}</td>`
      + '</tr>';
  }

  private draw(): void {
    if (!this.visible) {
      return;
    }
    const view = this.view;
    this.emptyCard.classList.toggle('hidden', view !== null);
    this.errorCard.classList.toggle('hidden', !view?.error);
    this.legend.classList.toggle('hidden', !view || !!view.error);
    if (view?.error) {
      // The hint has its own line: the message without its "Hint:" tail.
      this.root.querySelector('[data-ref="error-message"]')!.textContent = view.error.message.split('\nHint:')[0];
      this.root.querySelector('[data-ref="error-hint"]')!.textContent = view.error.hint ?? '';
    }
    if (!view || view.error || !view.size) {
      this.geometryLayer.innerHTML = '';
      this.labelLayer.innerHTML = '';
      return;
    }
    const rect = this.drawing.getBoundingClientRect();
    if (!this.moved || !this.box) {
      this.box = FlatSvg.fitBox(view, { width: rect.width, height: rect.height });
    }
    this.applyBox();
    this.drawGeometry();
  }

  private drawGeometry(): void {
    const view = this.view;
    if (!view || view.error || !view.size || !this.visible) {
      return;
    }
    this.geometryLayer.innerHTML = FlatSvg.geometry(view, { extents: this.extents, highlight: this.highlight });
  }

  private applyBox(): void {
    const box = this.box!;
    this.svg.setAttribute('viewBox', `${box.x} ${box.y} ${box.width} ${box.height}`);
    this.svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    this.drawLabels();
  }

  private drawLabels(): void {
    const view = this.view;
    if (!view || !this.box) {
      return;
    }
    const rect = this.drawing.getBoundingClientRect();
    const scale = rect.width > 0 && rect.height > 0
      ? Math.max(this.box.width / rect.width, this.box.height / rect.height)
      : this.box.width / 600;
    this.labelLayer.innerHTML = FlatSvg.labels(view, scale, this.highlight);
  }

  private bindDrawing(): void {
    this.svg.addEventListener('pointermove', (event) => {
      if (this.drag) {
        const rect = this.drawing.getBoundingClientRect();
        const scale = Math.max(this.drag.box.width / rect.width, this.drag.box.height / rect.height);
        this.box = {
          ...this.drag.box,
          x: this.drag.box.x - (event.clientX - this.drag.x) * scale,
          y: this.drag.box.y - (event.clientY - this.drag.y) * scale,
        };
        this.moved = true;
        this.applyBox();
        return;
      }
      this.events.onHover?.(FlatSvg.regionOf(event.target));
    });
    this.svg.addEventListener('pointerleave', () => {
      if (!this.drag) {
        this.events.onHover?.(null);
      }
    });
    this.svg.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !this.box) {
        return;
      }
      this.drag = { x: event.clientX, y: event.clientY, box: { ...this.box }, pointer: event.pointerId };
      this.svg.setPointerCapture?.(event.pointerId);
      this.drawing.classList.add('cursor-grabbing');
    });
    const release = (event: PointerEvent) => {
      if (this.drag?.pointer === event.pointerId) {
        this.svg.releasePointerCapture?.(event.pointerId);
        this.drag = null;
        this.drawing.classList.remove('cursor-grabbing');
      }
    };
    this.svg.addEventListener('pointerup', release);
    this.svg.addEventListener('pointercancel', release);
    this.svg.addEventListener('wheel', (event) => {
      if (!this.box) {
        return;
      }
      event.preventDefault();
      const rect = this.drawing.getBoundingClientRect();
      const factor = Math.exp(event.deltaY * 0.0015);
      const scale = Math.max(this.box.width / rect.width, this.box.height / rect.height);
      // The point under the pointer stays put.
      const offsetX = (rect.width * scale - this.box.width) / 2;
      const offsetY = (rect.height * scale - this.box.height) / 2;
      const px = this.box.x - offsetX + (event.clientX - rect.left) * scale;
      const py = this.box.y - offsetY + (event.clientY - rect.top) * scale;
      this.box = {
        x: px - (px - this.box.x) * factor,
        y: py - (py - this.box.y) * factor,
        width: this.box.width * factor,
        height: this.box.height * factor,
      };
      this.moved = true;
      this.applyBox();
    }, { passive: false });
  }

  private static sameSize(a: FlatPatternView, b: FlatPatternView): boolean {
    return Math.abs((a.size?.width ?? 0) - (b.size?.width ?? 0)) < 1e-6 && Math.abs((a.size?.height ?? 0) - (b.size?.height ?? 0)) < 1e-6;
  }

  /** A number with a thin space between the thousands, two decimals. */
  static thousands(value: number): string {
    const [whole, decimals] = value.toFixed(2).split('.');
    return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}.${decimals}`;
  }
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
