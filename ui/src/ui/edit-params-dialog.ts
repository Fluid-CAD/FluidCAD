import {
  getInsertParamExpressions,
  getScopeVariables,
  updateInsertParams,
  type CatalogParamDef,
} from '../api';
import type { InstanceParamDef, InstanceParamValue } from '../types';
import { ICON_CLOSE } from './icons';
import { ParamForm } from './param-controls';

/** The reserved row: the `param()` literals — the statement names no row. */
const DEFAULT_CONFIGURATION = 'Default';

/**
 * The parts panel's "Edit parameters…" dialog: one `ParamForm` (the same
 * control rows the Insert carousel renders) seeded with the instance's or
 * occurrence's CURRENT values, committed as a merge into the `insert()`
 * statement's second argument. Only the labels the user actually changed
 * travel — untouched entries, expressions included, survive verbatim in
 * source. The re-render arriving over the WebSocket carries the updated
 * scene; the dialog just closes on success.
 *
 * Value rows are the 3D dialogs' expression fields: entries whose source
 * holds an expression (`Length: width - 160`) SHOW that expression instead
 * of its resolved value, and any number row accepts expressions over the
 * statement's in-scope variables — both read from source when the dialog
 * opens, falling back to plain resolved values when the insert() isn't
 * addressable (cross-file occurrence, out-of-sync buffer).
 *
 * A definition with a `configurations()` table gets a Configuration select
 * above the form — Default plus the table's rows, on the row the statement
 * names (`insert(def, 'Wide', …)`). Choosing another rewrites that string
 * argument on Apply; Default removes it. The value rows are left as they
 * are: an override the statement carries still sits on whichever row.
 */
export class EditParamsDialog {
  private overlay: HTMLDivElement;
  private form: ParamForm | null = null;
  private target: { filePath: string; line: number; row?: string } | null = null;
  private applying = false;
  private configurationRow: HTMLElement;
  private configurationSelect: HTMLSelectElement;
  /** The row the statement names as opened ('Default' for none) — Apply sends the select only when it moved. */
  private initialConfiguration = DEFAULT_CONFIGURATION;

  constructor(container: HTMLElement) {
    this.overlay = document.createElement('div');
    this.overlay.className = 'fixed inset-0 z-[300] bg-black/50 flex items-center justify-center hidden';
    this.overlay.innerHTML = `
      <div class="w-[380px] max-w-[92vw] max-h-[78dvh] bg-base-100 border border-base-content/10 rounded-lg p-5 shadow-[0_4px_24px_rgba(0,0,0,0.5)] flex flex-col">
        <div class="flex items-center justify-between mb-1">
          <h3 data-ref="title" class="text-sm font-medium text-base-content/90"></h3>
          <button data-ref="close-btn" class="btn btn-ghost btn-square btn-xs text-base-content/60">
            <span class="[&>svg]:size-4">${ICON_CLOSE}</span>
          </button>
        </div>
        <div data-ref="subtitle" class="text-[10px] text-base-content/40 mb-3"></div>
        <label data-ref="configuration-row" class="hidden flex-col gap-1 mb-3">
          <span class="text-xs text-base-content/70">Configuration</span>
          <select data-ref="configuration" class="select select-sm select-bordered w-full"></select>
        </label>
        <div data-ref="form-host" class="overflow-y-auto flex-1"></div>
        <div data-ref="status" class="text-xs text-error min-h-4 mt-2"></div>
        <div class="flex items-center justify-end gap-2 pt-1">
          <button data-ref="cancel-btn" class="btn btn-ghost btn-sm">Cancel</button>
          <button data-ref="apply-btn" class="btn btn-primary btn-sm">Apply</button>
        </div>
      </div>
    `;
    container.appendChild(this.overlay);
    this.configurationRow = this.overlay.querySelector('[data-ref="configuration-row"]')!;
    this.configurationSelect = this.overlay.querySelector('[data-ref="configuration"]')!;

    this.overlay.querySelector('[data-ref="close-btn"]')!.addEventListener('click', () => this.hide());
    this.overlay.querySelector('[data-ref="cancel-btn"]')!.addEventListener('click', () => this.hide());
    this.overlay.querySelector('[data-ref="apply-btn"]')!.addEventListener('click', () => void this.apply());
    this.overlay.addEventListener('mousedown', (e) => {
      if (e.target === this.overlay) {
        this.hide();
      }
    });
    document.addEventListener('keydown', (e) => {
      // A dialog that has left the document keeps no hold on the keyboard.
      if (e.key === 'Escape' && this.overlay.isConnected && !this.overlay.classList.contains('hidden')) {
        e.stopPropagation();
        this.hide();
      }
    });
  }

  /**
   * Open for one insert statement. `defs` is the definition's parameter
   * interface (template `object.params` for instances, `occ.params` for
   * occurrences); `currentValues` the record's resolved values — the form
   * seeds from them, so the diff on Apply is exactly what the user changed.
   */
  show(opts: {
    title: string;
    subtitle: string;
    defs: InstanceParamDef[];
    currentValues: Record<string, InstanceParamValue>;
    filePath: string;
    line: number;
    /** The row the statement names; absent for Default. */
    configuration?: string;
    /** The definition's `configurations()` row names; absent or empty hides the select. */
    configurations?: string[];
    /** The record's id: the row the write comes from (G8). */
    row?: string;
  }): void {
    this.form?.destroy();
    this.form = null;
    this.target = { filePath: opts.filePath, line: opts.line, ...(opts.row ? { row: opts.row } : {}) };
    this.applying = false;
    this.showConfigurations(opts.configurations ?? [], opts.configuration);
    this.overlay.querySelector('[data-ref="title"]')!.textContent = opts.title;
    this.overlay.querySelector('[data-ref="subtitle"]')!.textContent = opts.subtitle;
    this.setStatus('');
    this.overlay.querySelector('[data-ref="form-host"]')!.innerHTML = '';
    this.overlay.classList.remove('hidden');
    void this.populate(opts);
  }

  /**
   * Build the form once the statement's expression seeds and in-scope
   * variables arrive — a null seed read (cross-file target, out-of-sync
   * buffer) keeps the plain resolved-value controls.
   */
  private async populate(opts: {
    defs: InstanceParamDef[];
    currentValues: Record<string, InstanceParamValue>;
    filePath: string;
    line: number;
  }): Promise<void> {
    const target = this.target;
    const [seeds, variables] = await Promise.all([
      getInsertParamExpressions(opts.filePath, opts.line),
      getScopeVariables(opts.line).catch(() => []),
    ]);
    if (this.target !== target) {
      return; // closed or reopened for another statement meanwhile
    }
    const seeded: CatalogParamDef[] = opts.defs.map(def => ({
      ...def,
      currentValue: opts.currentValues[def.label] ?? def.currentValue,
    }));
    this.form = new ParamForm(seeded, {
      resettable: true,
      ...(seeds !== null ? { expressions: { seeds, variables } } : {}),
    });
    this.form.onSubmit = () => void this.apply();
    const host = this.overlay.querySelector('[data-ref="form-host"]')!;
    host.innerHTML = '';
    host.appendChild(this.form.element);
  }

  /** Fill the Configuration select — hidden when the definition declares no table. */
  private showConfigurations(names: string[], current: string | undefined): void {
    this.initialConfiguration = current ?? DEFAULT_CONFIGURATION;
    this.configurationSelect.replaceChildren();
    const options = [DEFAULT_CONFIGURATION, ...names];
    // A statement naming a row the table no longer has still shows it, so
    // Apply without touching the select doesn't silently rewrite it.
    if (!options.includes(this.initialConfiguration)) {
      options.push(this.initialConfiguration);
    }
    for (const name of options) {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = name;
      this.configurationSelect.appendChild(option);
    }
    this.configurationSelect.value = this.initialConfiguration;
    const show = names.length > 0;
    this.configurationRow.classList.toggle('hidden', !show);
    this.configurationRow.classList.toggle('flex', show);
  }

  hide(): void {
    this.overlay.classList.add('hidden');
    this.form?.destroy();
    this.form = null;
    this.target = null;
  }

  private setStatus(text: string): void {
    this.overlay.querySelector('[data-ref="status"]')!.textContent = text;
  }

  private async apply(): Promise<void> {
    if (this.applying || !this.form || !this.target) {
      return;
    }
    // Reset rows become `unset` (the insert() argument is REMOVED, so the
    // declared default applies again); everything else diffs against the
    // seeded current values — expression fields against their seeded text.
    const unset = this.form.resetLabels();
    const commit = this.form.commitChanges();
    if ('error' in commit) {
      this.setStatus(commit.error);
      return;
    }
    const set = Object.fromEntries(
      Object.entries(commit.set).filter(([label]) => !unset.includes(label)),
    );
    const configuration = this.configurationSelect.value;
    const configurationChanged = configuration !== this.initialConfiguration;
    if (Object.keys(set).length === 0 && unset.length === 0 && !configurationChanged) {
      this.hide();
      return;
    }
    this.applying = true;
    this.setStatus('');
    const target = this.target;
    // The configuration travels only when it moved, the row only when the
    // dialog was opened from one (the arguments stay as short as they can).
    const args: Parameters<typeof updateInsertParams> = [target.filePath, target.line, set, unset, commit.newVariables];
    if (configurationChanged || target.row) {
      args.push(configurationChanged ? (configuration === DEFAULT_CONFIGURATION ? null : configuration) : undefined);
    }
    if (target.row) {
      args.push(target.row);
    }
    const result = await updateInsertParams(...args);
    if (this.target !== target) return;
    this.applying = false;
    if (!result.success) {
      this.setStatus(result.reason ?? 'Edit failed.');
      return;
    }
    this.hide();
  }
}
