import type { FlatFaceRequest, FlatLayerOverrides, FlatPatternView, OutputSnapshot } from '../api';
import { FlatLayers } from '../../../lib/io/drawing/flat-layers';
import { FlatLayerTable, SAVE_DELAY_MS } from './flat-layer-table';
import { OutputForm, type OutputFileRequest, type OutputView, type OutputViewHost } from './export-outputs';

/** The output the flat pattern is written by. */
export const FLAT_PATTERN_OUTPUT = 'flat-pattern';

/** The output that lists the flat pattern files, as JSON. */
export const FLAT_MANIFEST_OUTPUT = 'flat-manifest';

/** The Part select's option for every sheet metal part, one file each. */
const ALL_FLAT_PARTS = '*';

/**
 * The flat pattern's part of the Export dialog (output `flat-pattern`,
 * sheet metal step 15): the Part select — one sheet metal part, or "All
 * sheet metal parts", one file each — and the layer table, saved in the
 * project a moment after each edit. The dialog widens for it.
 *
 * At every opening it asks for the sheet metal parts of the scene on
 * screen, unfolded about the faces the flat pane set
 * ({@link OutputViewHost.fixedFaces}), and for the project's layer table. A
 * part that cannot be unfolded is not offered; with none, the output says
 * why and cannot be chosen. Each part's file names the face its part lies
 * on, as the pane shows it.
 *
 * Every file sends the table on screen as its changes to the default table
 * (`options.layers`, what the project saves); the server lays them over the
 * project's own. The bend lines are the table's to say: `bendLines` is
 * never sent.
 *
 * On an assembly the parts are its part templates, each once with how many
 * of it the assembly holds (`tray × 2`): one file a part.
 */
export class FlatPatternExportView implements OutputView {
  /**
   * The flat pattern as the engine lists it: what the dialog offers it as
   * while the listing is on its way, and when the engine lists no outputs —
   * one that predates them, whose server still writes the flat pattern.
   */
  static readonly LISTING: OutputSnapshot = {
    id: FLAT_PATTERN_OUTPUT,
    title: 'Flat pattern',
    description: 'A sheet metal part unfolded: its outline, cut-outs and bend lines, each on its own layer',
    formats: ['dxf', 'svg'],
    from: 'flat-patterns',
    options: {
      layers: {
        type: 'layer-table',
        label: 'Layers',
        rows: FlatLayers.DEFAULTS.map(row => ({ ...row, label: FlatLayers.LABELS[row.kind] })),
        lineTypes: [...FlatLayers.LINE_TYPES],
      },
      strokeWidth: { type: 'number', label: 'Stroke width', default: 0.25, min: 0, suffix: 'mm', formats: ['svg'] },
      margin: { type: 'number', label: 'Margin', default: 5, min: 0, suffix: 'mm', formats: ['svg'] },
    },
    scenes: ['part'],
  };

  /** The view for a host that can list the sheet metal parts; none (the output not offered) for one that cannot. */
  static create(_output: OutputSnapshot, host: OutputViewHost): FlatPatternExportView | null {
    return typeof host.client.getFlatPatterns === 'function' ? new FlatPatternExportView(host) : null;
  }

  readonly root: HTMLDivElement;
  readonly wide = true;
  private readonly partSelect: HTMLSelectElement;
  private readonly layers: FlatLayerTable;
  /** The sheet metal parts of the scene on screen that unfold; empty when there are none. */
  private parts: FlatPatternView[] = [];
  /** The parts are being asked for: the output stays choosable until they answer. */
  private loading = false;
  /** The part the opener asked for (the flat pane's Export); null for the select's own choice. */
  private wanted: string | null = null;
  /** Bumped by every opening: an answer for an earlier one is dropped. */
  private opening = 0;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly host: OutputViewHost) {
    this.root = document.createElement('div');
    this.root.dataset.ref = 'flat-section';
    this.root.className = 'hidden flex flex-col gap-3';
    this.root.innerHTML = `
      <div>
        <label class="text-xs text-base-content/60 mb-1 block">Part</label>
        <select data-ref="flat-part" class="select select-sm select-bordered w-full"></select>
      </div>
      <div data-ref="flat-layers"></div>
    `;
    this.partSelect = this.root.querySelector('[data-ref="flat-part"]')!;
    this.layers = new FlatLayerTable(this.root.querySelector('[data-ref="flat-layers"]')!);
    this.partSelect.addEventListener('change', () => {
      this.wanted = null;
      this.host.changed();
    });
    this.layers.onChange = (overrides) => this.save(overrides);
  }

  open(args: Record<string, unknown> | undefined): void {
    this.opening++;
    this.wanted = typeof args?.part === 'string' ? args.part : null;
    void this.load(this.opening);
  }

  blocked(): string | null {
    return !this.loading && this.parts.length === 0 ? 'This model has no sheet metal part to unfold.' : null;
  }

  setFormat(_format: string): void {}

  requests(_format: string): OutputFileRequest[] | { error: string } {
    const parts = this.targets();
    if (parts.length === 0) {
      return { error: 'Choose the part to unfold.' };
    }
    const layers = FlatLayerTable.overridesOf(this.layers.value);
    const options = Object.keys(layers).length > 0 ? { options: { layers } } : {};
    return parts.map(part => ({ label: part.label, args: FlatPatternExportView.argsOf(part), ...options }));
  }

  /**
   * The flat of the part chosen — of the first, for every part — as the
   * project's table draws it: a table edit is seen once it is saved.
   */
  preview(_format: string): { request: OutputFileRequest; note: string } | null {
    const parts = this.targets();
    if (parts.length === 0) {
      return null;
    }
    return { request: { args: FlatPatternExportView.argsOf(parts[0]) }, note: parts.length > 1 ? 'The preview shows the first part.' : '' };
  }

  /** A table edit still on its way goes first, so the file follows it. */
  async settle(): Promise<void> {
    if (!this.saveTimer) {
      return;
    }
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    await this.host.client.saveFlatExportLayers!(FlatLayerTable.overridesOf(this.layers.value)).catch(() => null);
  }

  /** The sheet metal parts of the scene on screen and the project's layer table, asked for at every opening. */
  private async load(opening: number): Promise<void> {
    this.loading = true;
    const client = this.host.client;
    const [parts, table] = await Promise.all([
      client.getFlatPatterns!(undefined, this.host.fixedFaces()).catch(() => null),
      client.getFlatExportLayers?.().catch(() => null) ?? Promise.resolve(null),
    ]);
    if (opening !== this.opening) {
      return;
    }
    this.loading = false;
    this.parts = (parts ?? []).filter(part => !part.error);
    this.renderParts();
    if (table) {
      this.layers.setRows(table.layers);
      this.layers.setStatus(table.problem ? 'The saved table could not be used: the defaults are shown.' : '');
    }
    this.host.changed(true);
  }

  private renderParts(): void {
    const keep = this.wanted ?? this.partSelect.value;
    this.partSelect.replaceChildren();
    for (const part of this.parts) {
      const option = document.createElement('option');
      option.value = part.shapeId;
      option.textContent = part.quantity !== undefined ? `${part.label} × ${part.quantity}` : part.label;
      this.partSelect.appendChild(option);
    }
    if (this.parts.length > 1) {
      const all = document.createElement('option');
      all.value = ALL_FLAT_PARTS;
      all.textContent = 'All sheet metal parts (one file each)';
      this.partSelect.appendChild(all);
    }
    const values = [...this.partSelect.options].map(option => option.value);
    this.partSelect.value = values.includes(keep) ? keep : (this.parts.length > 1 ? ALL_FLAT_PARTS : values[0] ?? '');
    this.partSelect.disabled = this.parts.length < 2;
  }

  /** The parts an export writes: the one chosen, or every one. */
  private targets(): FlatPatternView[] {
    const value = this.partSelect.value;
    return value === ALL_FLAT_PARTS ? this.parts : this.parts.filter(part => part.shapeId === value);
  }

  /** A part's file names it by its solid, and the face it was set to lie on; nothing for a part on its default face. */
  private static argsOf(part: FlatPatternView): { part: string; fixed?: FlatFaceRequest } {
    return part.fixed.explicit && part.fixed.face ? { part: part.shapeId, fixed: part.fixed.face } : { part: part.shapeId };
  }

  /** Save the layer table's changes in the project, a moment after the last edit; the preview follows. */
  private save(overrides: FlatLayerOverrides | null): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
    }
    this.layers.setStatus('Saving…');
    this.saveTimer = setTimeout(async () => {
      this.saveTimer = null;
      try {
        const saved = await this.host.client.saveFlatExportLayers!(overrides);
        if (overrides === null) {
          this.layers.setRows(saved.layers);
        }
        this.layers.setStatus('Saved in this project');
        this.host.changed(true);
      } catch (err: any) {
        this.layers.setStatus('');
        this.host.showError(err?.message ?? String(err));
      }
    }, SAVE_DELAY_MS);
  }
}

/**
 * The flat pattern manifest's part of the Export dialog (output
 * `flat-manifest`): the form of its options, as any output's, with its
 * parts unfolded about the faces the flat pane set — as the flat pattern
 * files the dialog writes are — so the sizes and origins it lists are those
 * files'.
 */
export class FlatManifestExportView extends OutputForm {
  /** The view of the manifest, for any host: it asks for nothing of its own. */
  static create(output: OutputSnapshot, host: OutputViewHost): FlatManifestExportView {
    return new FlatManifestExportView(output, host);
  }

  constructor(output: OutputSnapshot, private readonly host: OutputViewHost) {
    super(output, host);
  }

  requests(format: string): OutputFileRequest[] | { error: string } {
    const requests = super.requests(format);
    const fixed = this.host.fixedFaces();
    if ('error' in requests || fixed.length === 0) {
      return requests;
    }
    return requests.map(request => ({ ...request, args: { ...(request.args ?? {}), fixed: [...fixed] } }));
  }
}
