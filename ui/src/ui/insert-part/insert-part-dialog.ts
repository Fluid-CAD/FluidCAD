import {
  getScopeVariables,
  type NewVariable,
  insertCatalogParts,
  type CatalogInsertRequest,
} from '../../api';
import { ICON_CLOSE } from '../icons';
import type { VariableInfo } from '../expression-core';
import { collectNewVariablesChecked } from '../expression-field';
import { ParamForm } from '../param-controls';
import type { Box3 } from 'three';
import { InsertPlacement } from './insert-placement';
import { PartPicker, type PartPickerEntry } from './part-picker';
import { GeneratedDefinition } from '../../interactive/generated/generated-definition';

/** The reserved row: the `param()` literals — an insert that names no row. */
const DEFAULT_CONFIGURATION = 'Default';

/** One queued instance — tile clicks append these, Insert commits them all. */
type BasketEntry = PartPickerEntry & {
  /** The row this instance inserts with — `Default` for the literals. */
  configuration: string;
  /** Built when the params step first shows this entry; values survive paging. */
  form: ParamForm | null;
};

/** One carousel step: a distinct part and every queued instance of it. */
type PageGroup = {
  key: string;
  displayName: string;
  filePath: string;
  thumb: string | null;
  entries: BasketEntry[];
};

/**
 * The assembly toolbar's Insert dialog — a two-step wizard.
 *
 * Step 1 (select): the grid of every insertable part and sub-assembly in
 * the project ({@link PartPicker}, which the part picker for workspaces
 * shows too), without the open assembly's own entries. Clicking a tile
 * QUEUES one instance (click again for more; hover reveals a − to remove);
 * the footer button advances. Library packages the project doesn't pin yet
 * stay unscanned and out of the grid until the Show library parts toggle is
 * on.
 *
 * Step 2 (parameters): one carousel page per queued instance that declares
 * `param()`s — two queued extrusions can get different lengths in one pass —
 * with a form rendered from the scanned definitions. Paramless entries skip
 * the step entirely (the footer button reads "Insert N" straight away). Prev
 * steps back a page, and from the first page back to the grid.
 *
 * Insert commits the whole basket as ONE batch edit: one editor round trip,
 * one re-render, statement per instance — then the dialog closes, letting
 * the new instances take the stage in the viewport. A failed commit stays
 * open on the grid with the reason in the status line.
 *
 * Everything reloads on every open: unchanged files answer from the server's
 * mtime-keyed scan cache, so freshness costs one round-trip per file, not a
 * re-evaluation.
 *
 * A generated part or assembly (`definePart`, `defineAssembly`) is listed
 * from its schema, never built: its tile shows its icon, and a click opens
 * its own dialog ({@link onGenerated}: values with a live preview) instead
 * of queueing it — the dialog closes for it, so a click with instances
 * queued says so and opens nothing.
 */
export class InsertPartDialog {
  /** A generated tile was clicked with nothing queued: open the definition's dialog. */
  onGenerated?: (definition: GeneratedDefinition) => void;
  /**
   * What the open assembly shows, in world space (null for nothing): the
   * basket is placed beside it ({@link InsertPlacement}) instead of on the
   * origin, where the parts already there would hide it.
   */
  sceneBounds?: () => Box3 | null;

  private overlay: HTMLDivElement;
  private selectStepEl: HTMLDivElement;
  private paramsStepEl: HTMLDivElement;
  private pageHostEl: HTMLDivElement;
  private pagePosEl: HTMLSpanElement;
  private nextBtn: HTMLButtonElement;
  private prevPageBtn: HTMLButtonElement;
  private nextPageBtn: HTMLButtonElement;
  /** Step 1: the grid, its filter, its status line and the basket. */
  private readonly picker: PartPicker<BasketEntry>;
  /** The open that is on screen; null while the dialog is closed. A commit that comes back for another is dropped. */
  private session: object | null = null;
  private inserting = false;
  private variables: VariableInfo[] = [];
  /** The open assembly file — its own entries are excluded from the grid. */
  private excludeAbsPath: string | null = null;

  /** One page per DISTINCT parameterized part; its queued instances are the page's rows. */
  private pages: PageGroup[] = [];
  private pageIndex = 0;

  /** `hasLibrary`: whether there is a user library whose parts can be shown too. */
  constructor(container: HTMLElement, { hasLibrary }: { hasLibrary?(): boolean } = {}) {
    this.overlay = document.createElement('div');
    this.overlay.className = 'fixed inset-0 z-[300] bg-black/50 flex items-center justify-center hidden';
    this.overlay.innerHTML = this.buildHTML();
    container.appendChild(this.overlay);

    this.selectStepEl = this.overlay.querySelector('[data-ref="step-select"]')!;
    this.paramsStepEl = this.overlay.querySelector('[data-ref="step-params"]')!;
    this.pageHostEl = this.overlay.querySelector('[data-ref="page-host"]')!;
    this.pagePosEl = this.overlay.querySelector('[data-ref="page-pos"]')!;
    this.nextBtn = this.overlay.querySelector('[data-ref="next-btn"]')!;
    this.prevPageBtn = this.overlay.querySelector('[data-ref="prev-page"]')!;
    this.nextPageBtn = this.overlay.querySelector('[data-ref="next-page"]')!;

    this.picker = new PartPicker<BasketEntry>({
      name: 'insert-filter',
      multiple: true,
      quantities: true,
      generated: true,
      hasLibrary,
      words: {
        noFiles: 'No other part or assembly files in this project.',
        nothingFound: 'Nothing insertable found.',
        nothingInProject: 'Nothing insertable in this project. Turn on Show library parts to see your library.',
        tileTip: (entry) => {
          if (entry.kind === 'assembly') {
            return `Queue sub-assembly ${entry.displayName}`;
          }
          const count = entry.params.length;
          return `Queue ${entry.displayName}${count > 0 ? ` · ${count} parameter${count === 1 ? '' : 's'}` : ''}`;
        },
        badge: (count) => `${count} queued`,
      },
      instance: (entry) => ({ ...entry, configuration: DEFAULT_CONFIGURATION, form: null }),
      onDrop: (entry) => entry.form?.destroy(),
      onChange: () => this.updateFooter(),
      onGenerated: (definition) => this.openGenerated(definition),
      prepare: async (signal) => {
        const variables = await getScopeVariables(null, 'assembly').catch(() => []);
        if (!signal.aborted) {
          this.variables = variables;
        }
      },
    });
    this.selectStepEl.prepend(this.picker.element);

    this.overlay.querySelector('[data-ref="close-btn"]')!.addEventListener('click', () => this.hide());
    this.overlay.querySelector('[data-ref="refresh-btn"]')!.addEventListener('click', () => void this.load());
    this.nextBtn.addEventListener('click', () => void this.advance());
    this.prevPageBtn.addEventListener('click', () => this.pageBack());
    this.nextPageBtn.addEventListener('click', () => void this.pageForward());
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

  /** The queued instances, in the order queued. */
  private get basket(): readonly BasketEntry[] {
    return this.picker.instances;
  }

  show(currentAbsPath: string | null = null): void {
    this.excludeAbsPath = currentAbsPath;
    this.overlay.classList.remove('hidden');
    this.showSelectStep();
    void this.load();
  }

  hide(): void {
    this.session = null;
    this.inserting = false;
    this.picker.stop();
    this.pages = [];
    this.overlay.classList.add('hidden');
  }

  private buildHTML(): string {
    return `
      <div class="w-[680px] max-w-[92vw] h-[78dvh] bg-base-100 border border-base-content/10 rounded-lg p-5 shadow-[0_4px_24px_rgba(0,0,0,0.5)] flex flex-col">
        <div class="flex items-center justify-between mb-3">
          <h3 data-ref="title" class="text-sm font-medium text-base-content/90">Insert part</h3>
          <div class="flex items-center gap-1">
            <button data-ref="refresh-btn" class="btn btn-ghost btn-xs text-base-content/60">Refresh</button>
            <button data-ref="close-btn" class="btn btn-ghost btn-square btn-xs text-base-content/60">
              <span class="[&>svg]:size-4">${ICON_CLOSE}</span>
            </button>
          </div>
        </div>
        <div data-ref="step-select" class="flex flex-col flex-1 min-h-0">
          <div class="flex items-center justify-between pt-3">
            <span data-ref="queued-note" class="text-xs text-base-content/50"></span>
            <button data-ref="next-btn" class="btn btn-primary btn-sm" disabled aria-label="Continue">Insert</button>
          </div>
        </div>
        <div data-ref="step-params" class="hidden flex-col flex-1 min-h-0">
          <div data-ref="page-host" class="overflow-y-auto flex-1"></div>
          <div class="flex items-center justify-between pt-3">
            <span data-ref="page-pos" class="text-xs text-base-content/50"></span>
            <div class="flex items-center gap-2">
              <button data-ref="prev-page" class="btn btn-ghost btn-sm" aria-label="Previous">‹ Prev</button>
              <button data-ref="next-page" class="btn btn-primary btn-sm" aria-label="Next">Next ›</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private setStatus(text: string, isError = false, tooltip = ''): void {
    this.picker.setStatus(text, isError, tooltip);
  }

  private async load(): Promise<void> {
    if (this.inserting) return;
    this.showSelectStep();
    this.session = {};
    this.inserting = false;
    this.pages = [];
    this.pageHostEl.replaceChildren();
    await this.picker.load(this.excludeAbsPath);
  }

  /**
   * A generated tile was clicked: its dialog opens and this one closes —
   * refused, with the reason in the status line, while instances are
   * queued (they would be dropped).
   */
  private openGenerated(definition: GeneratedDefinition): void {
    if (this.basket.length > 0) {
      this.setStatus(
        `Insert the ${this.basket.length} queued first, or remove them: ${definition.label} opens its own dialog.`,
        true,
      );
      return;
    }
    this.hide();
    this.onGenerated?.(definition);
  }

  private updateFooter(): void {
    const total = this.basket.length;
    const withParams = this.basket.filter(e => e.params.length > 0).length;
    const note = this.overlay.querySelector<HTMLSpanElement>('[data-ref="queued-note"]')!;
    note.textContent = total > 0 ? `${total} queued` : '';
    this.nextBtn.disabled = total === 0 || this.inserting;
    this.nextBtn.textContent = withParams > 0 ? 'Next ›' : `Insert${total > 0 ? ` ${total}` : ''}`;
  }

  /** Footer button: straight to insert when nothing queued needs parameters. */
  private async advance(): Promise<void> {
    if (this.basket.length === 0) {
      return;
    }
    // Group queued instances by part (first-queued order) — one carousel
    // page per distinct parameterized part, its instances as rows.
    const groups = new Map<string, PageGroup>();
    for (const entry of this.basket) {
      if (entry.params.length === 0) {
        continue;
      }
      let group = groups.get(entry.key);
      if (!group) {
        group = {
          key: entry.key,
          displayName: entry.displayName,
          filePath: entry.file.path,
          thumb: entry.thumb,
          entries: [],
        };
        groups.set(entry.key, group);
      }
      group.entries.push(entry);
    }
    this.pages = Array.from(groups.values());
    if (this.pages.length === 0) {
      await this.insertAll();
      return;
    }
    this.showParamsStep();
  }

  private showSelectStep(): void {
    this.selectStepEl.classList.remove('hidden');
    this.selectStepEl.classList.add('flex');
    this.paramsStepEl.classList.add('hidden');
    this.paramsStepEl.classList.remove('flex');
    this.overlay.querySelector('[data-ref="title"]')!.textContent = 'Insert part';
    this.updateFooter();
  }

  private showParamsStep(): void {
    this.selectStepEl.classList.add('hidden');
    this.selectStepEl.classList.remove('flex');
    this.paramsStepEl.classList.remove('hidden');
    this.paramsStepEl.classList.add('flex');
    this.overlay.querySelector('[data-ref="title"]')!.textContent = 'Parameters';
    this.showPage(0);
  }

  private showPage(index: number): void {
    this.pageIndex = Math.max(0, Math.min(index, this.pages.length - 1));
    const group = this.pages[this.pageIndex];
    this.pageHostEl.innerHTML = '';

    const page = document.createElement('div');
    page.className = 'flex flex-col gap-2 px-4';

    const header = document.createElement('div');
    header.className = 'flex items-baseline gap-2 pb-1';
    const title = document.createElement('span');
    title.className = 'text-sm text-base-content/90';
    title.textContent = group.displayName;
    const caption = document.createElement('span');
    caption.className = 'text-[10px] text-base-content/40';
    caption.textContent = group.filePath;
    header.appendChild(title);
    header.appendChild(caption);
    page.appendChild(header);

    // One row per queued instance: thumbnail left, that instance's
    // parameters right — several instances of one part configure in a
    // single step.
    group.entries.forEach((entry, i) => {
      const row = document.createElement('div');
      row.className = 'flex items-start gap-4 rounded-lg border border-base-content/10 p-3';

      if (entry.thumb) {
        const img = document.createElement('img');
        img.className = 'w-20 h-20 object-contain shrink-0';
        img.src = entry.thumb;
        img.alt = entry.displayName;
        row.appendChild(img);
      } else {
        const placeholder = document.createElement('div');
        placeholder.className = 'w-20 h-20 flex items-center justify-center text-base-content/25 text-2xl shrink-0';
        placeholder.textContent = '∅';
        row.appendChild(placeholder);
      }

      const right = document.createElement('div');
      right.className = 'flex-1 min-w-0 flex flex-col gap-1.5';
      if (group.entries.length > 1) {
        const label = document.createElement('span');
        label.className = 'text-[10px] uppercase tracking-wide text-base-content/40';
        label.textContent = `Instance ${i + 1}`;
        right.appendChild(label);
      }
      if (entry.configurations.length > 0) {
        right.appendChild(this.buildConfigurationSelect(entry));
      }
      if (!entry.form) {
        entry.form = this.buildForm(entry);
      }
      right.appendChild(entry.form.element);
      row.appendChild(right);

      page.appendChild(row);
    });

    this.pageHostEl.appendChild(page);

    const paramless = this.basket.filter(e => e.params.length === 0).length;
    const count = group.entries.length;
    this.pagePosEl.textContent = `${this.pageIndex + 1} / ${this.pages.length} · ${group.displayName}`
      + (count > 1 ? ` · ${count} instances` : '')
      + (paramless > 0 ? ` · +${paramless} without parameters` : '');

    this.nextPageBtn.textContent = this.pageIndex === this.pages.length - 1
      ? `Insert ${this.basket.length}`
      : 'Next ›';
  }

  /**
   * The instance's form, seeded with its row's values over the scanned
   * defaults — so the commit's diff is exactly what differs from the row
   * (the cell, else the default), which is all the statement's override
   * object then carries.
   */
  private buildForm(entry: BasketEntry): ParamForm {
    const cells = entry.configurations.find(c => c.name === entry.configuration)?.values ?? {};
    const defs = entry.params.map(def => (
      Object.prototype.hasOwnProperty.call(cells, def.label) ? { ...def, currentValue: cells[def.label] } : def
    ));
    const form = new ParamForm(defs, { expressions: { seeds: {}, variables: this.variables } });
    form.onSubmit = () => void this.pageForward();
    return form;
  }

  /**
   * The Configuration select above an instance's form: Default, then the
   * definition's rows. Picking one refills the form with that row's values
   * — edits made on the previous row's values start over from the new row.
   */
  private buildConfigurationSelect(entry: BasketEntry): HTMLElement {
    const field = document.createElement('label');
    field.className = 'flex flex-col gap-1 pb-1';
    const caption = document.createElement('span');
    caption.className = 'text-xs text-base-content/70';
    caption.textContent = 'Configuration';
    const select = document.createElement('select');
    select.className = 'select select-sm select-bordered w-full';
    select.dataset.insertConfiguration = '';
    for (const name of [DEFAULT_CONFIGURATION, ...entry.configurations.map(c => c.name)]) {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = name;
      select.appendChild(option);
    }
    select.value = entry.configuration;
    select.addEventListener('change', () => {
      entry.configuration = select.value;
      const previous = entry.form;
      entry.form = this.buildForm(entry);
      previous?.element.replaceWith(entry.form.element);
      previous?.destroy();
    });
    field.appendChild(caption);
    field.appendChild(select);
    return field;
  }

  /** Prev: the previous part's page, or from the first back to the grid — the queue and the values typed so far kept. */
  private pageBack(): void {
    if (this.pageIndex > 0) {
      this.showPage(this.pageIndex - 1);
      return;
    }
    this.showSelectStep();
  }

  private async pageForward(): Promise<void> {
    if (this.pageIndex < this.pages.length - 1) {
      this.showPage(this.pageIndex + 1);
      return;
    }
    await this.insertAll();
  }

  /**
   * Commit the basket as ONE batch edit; the server derives fresh variable
   * names against the evolving file, so a batch never collides with itself.
   */
  private async insertAll(): Promise<boolean> {
    if (this.inserting || this.basket.length === 0) {
      return false;
    }
    const inserts: CatalogInsertRequest[] = [];
    const reads: { newVariables?: NewVariable[] }[] = [];
    for (const entry of this.basket) {
      const commit = entry.form?.commitChanges() ?? { set: {} };
      if ('error' in commit) {
        const page = this.pages.findIndex(group => group.entries.includes(entry));
        if (page >= 0) this.showPage(page);
        this.setStatus(commit.error, true);
        return false;
      }
      reads.push(commit);
      inserts.push({
        file: entry.file.absPath,
        exportName: entry.exportName,
        kind: entry.insertKind,
        ...(Object.keys(commit.set).length > 0 ? { params: commit.set } : {}),
        ...(entry.configuration !== DEFAULT_CONFIGURATION ? { configuration: entry.configuration } : {}),
      });
    }
    // Each instance beside what the assembly shows and the ones before it,
    // instead of all of them on the origin.
    const placement = new InsertPlacement(this.sceneBounds?.() ?? null);
    for (const [index, entry] of this.basket.entries()) {
      const position = placement.next(entry.bounds);
      if (position) {
        inserts[index].position = position;
      }
    }
    const declarations = collectNewVariablesChecked(reads);
    if ('error' in declarations) {
      this.setStatus(declarations.error, true);
      return false;
    }
    this.inserting = true;
    this.updateFooter();
    this.setStatus(`Inserting ${this.basket.length}…`);
    const session = this.session;
    const result = await insertCatalogParts(inserts, declarations.newVariables);
    if (session !== this.session) return false;
    this.inserting = false;

    if (!result.success) {
      this.setStatus(result.reason ?? 'Insert failed.', true);
      this.showSelectStep();
      return false;
    }

    // The basket landed — the placement is done, so the dialog closes and
    // the new instances take the stage in the viewport.
    this.hide();
    return true;
  }
}
