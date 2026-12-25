import {
  getPartCatalogFiles,
  scanPartCatalogFile,
  type CatalogConfiguration,
  type CatalogEntryKind,
  type CatalogFileEntry,
  type CatalogParamDef,
  type CatalogScanResult,
} from '../../api';
import type { Box3 } from 'three';
import { PartThumbnailRenderer } from './part-thumbnails';
import { sceneUnit } from '../../units/scene-unit';
import { MM_PER_UNIT, type LengthUnit } from '../../units/units';
import { GeneratedDefinition } from '../../interactive/generated/generated-definition';
import { engineImages } from '../../engine-transport/engine-images';
import type { PickKind } from '../../workspace/workspace-picks';

type CatalogFilter = 'all' | 'parts' | 'assemblies';

/** Long names for the unit badge's tooltip. */
const UNIT_NAMES: Record<LengthUnit, string> = {
  mm: 'millimeters',
  cm: 'centimeters',
  m: 'meters',
  in: 'inches',
  ft: 'feet',
};

/** One export a tile shows: what choosing it carries. */
export type PartPickerEntry = {
  /** `<absPath>::<exportName>`: one tile, and every instance chosen of it. */
  key: string;
  file: CatalogFileEntry;
  exportName: string;
  /** What the tile is: a part or a sub-assembly. */
  kind: PickKind;
  /** How an insert names the export: `insert(name)` or `insert(name())`. */
  insertKind: CatalogEntryKind;
  /** The part's or assembly's own name, else its export's. */
  displayName: string;
  params: CatalogParamDef[];
  /** The definition's `configurations()` rows; empty without a table. */
  configurations: CatalogConfiguration[];
  thumb: string | null;
  /** The space its geometry takes around its own origin, in the assembly's unit; null when unmeasured. */
  bounds: Box3 | null;
};

/** What the grid says, in the words of the dialog it sits in. */
export type PartPickerWords = {
  /** The status line when the project has no candidate file. */
  noFiles: string;
  /** The status line when nothing could be listed. */
  nothingFound: string;
  /** The same, while library packages' parts are hidden behind the toggle. */
  nothingInProject: string;
  /** A tile's tooltip. */
  tileTip(entry: PartPickerEntry): string;
  /** The corner badge of a tile chosen `count` times. */
  badge(count: number): string;
};

/**
 * How a {@link PartPicker} lists and takes clicks.
 *
 * - `multiple`: several exports may be chosen; else choosing one lets go of
 *   any other.
 * - `quantities`: each click on a tile chooses it once more, and a − on
 *   the tile takes one back (the Insert dialog's basket); else a click
 *   chooses a tile and a second click lets it go.
 */
export type PartPickerOptions<T extends PartPickerEntry> = {
  /** The name of the filter chips' radio group: one per picker in a page. */
  name: string;
  /** What is listed; default both. With one kind the filter chips are not shown. */
  kinds?: readonly PickKind[];
  multiple: boolean;
  quantities: boolean;
  /** Whether generated definitions (`definePart`, `defineAssembly`) are listed; a click on one calls {@link onGenerated}. */
  generated: boolean;
  words: PartPickerWords;
  /** Whether there is a user library to list parts of; absent, there is. Without one its toggle is not shown. */
  hasLibrary?(): boolean;
  /** An instance of an entry, made when its tile is clicked: what the basket holds. */
  instance(entry: PartPickerEntry): T;
  /** An instance left the basket (unchosen, the basket emptied). */
  onDrop?(instance: T): void;
  /** The basket changed. */
  onChange?(): void;
  /** A generated tile was clicked. */
  onGenerated?(definition: GeneratedDefinition): void;
  /** Work done beside the file list on each load, waited on before anything is listed (the Insert dialog's variables). */
  prepare?(signal: AbortSignal): Promise<void>;
};

/** Per-tile visit state behind the corner badge. */
type TileState = {
  key: string;
  tile: HTMLButtonElement;
  badge: HTMLSpanElement;
  minus: HTMLButtonElement | null;
  queued: number;
};

/**
 * The grid of every part and sub-assembly the project can offer, as the
 * assembly's Insert dialog shows it (its step 1) and as the part picker
 * for workspaces shows it (WP 5.10): the one piece both use.
 *
 * One grid, one tile per export with a thumbnail and the defining file as
 * its caption. Candidate files come from the catalog's cheap prefilter
 * (`GET /api/part-catalog/files`: the project's files, then the parts of
 * the packages the project pins and, behind the Show library parts toggle,
 * those of the library's packages it does not pin); each is then scanned
 * server-side in turn (evaluation shares the OCC mutex with renders, so
 * sequential requests add no latency) and its tiles pop into the grid as
 * results land, grouped by where they come from. Filter chips show parts,
 * assemblies or both.
 *
 * A click on a tile chooses it, as {@link PartPickerOptions} say; the
 * chosen instances are the basket, in the order chosen, each made by the
 * owner ({@link PartPickerOptions.instance}) so it can carry what the
 * owner adds to it.
 *
 * Everything reloads on every {@link load}: unchanged files answer from the
 * server's mtime-keyed scan cache, so freshness costs one round-trip per
 * file, not a re-evaluation.
 */
export class PartPicker<T extends PartPickerEntry> {
  /** The filter row, the status line and the grid, for the owner to put in its dialog. */
  readonly element: HTMLDivElement;

  private readonly gridEl: HTMLDivElement;
  private readonly statusEl: HTMLDivElement;
  private readonly libraryToggle: HTMLInputElement;
  private readonly kinds: ReadonlySet<PickKind>;
  private thumbs = new PartThumbnailRenderer();
  private abort: AbortController | null = null;
  /** Sticky across loads — reset only by the user clicking another chip. */
  private filter: CatalogFilter = 'all';
  /**
   * Sticky across loads like the filter: library packages' files (offered
   * by the library, not pinned by the project) are scanned and shown only
   * while this is on.
   */
  private showLibrary = false;
  /** A file whose entries are left out (the Insert dialog's own assembly). */
  private excludeAbsPath: string | null = null;

  /** Every candidate file of this load, scanned or not. */
  private files: CatalogFileEntry[] = [];
  /** Files waiting for their scan, in order — the pump drains it. */
  private pending: CatalogFileEntry[] = [];
  /** Files queued, in flight or done this load, by absolute path. */
  private scheduled = new Set<string>();
  /** The load whose pump is draining `pending`; null while idle. */
  private pumpOwner: AbortController | null = null;
  private scannedCount = 0;
  private failures: { file: CatalogFileEntry; text: string }[] = [];
  private skipped: { file: CatalogFileEntry; text: string }[] = [];

  private basket: T[] = [];
  private tiles = new Map<string, TileState>();
  /** The grids by source ('' for the project, `name@version` for a package), each with its heading. */
  private groups = new Map<string, { pkg: CatalogFileEntry['package'] | null; heading: HTMLDivElement; grid: HTMLDivElement }>();
  /** The "From library" section heading above the library packages' groups. */
  private libraryHeading = PartPicker.libraryHeading();

  constructor(private readonly options: PartPickerOptions<T>) {
    this.kinds = new Set(options.kinds && options.kinds.length > 0 ? options.kinds : ['part', 'assembly']);
    this.element = document.createElement('div');
    this.element.className = 'flex flex-col flex-1 min-h-0';
    this.element.innerHTML = this.buildHTML();
    this.gridEl = this.element.querySelector('[data-ref="tree"]')!;
    this.statusEl = this.element.querySelector('[data-ref="status"]')!;
    this.libraryToggle = this.element.querySelector<HTMLInputElement>('[data-ref="show-library"]')!;
    this.libraryToggle.addEventListener('change', () => this.setShowLibrary(this.libraryToggle.checked));
    this.element.querySelectorAll<HTMLInputElement>(`input[name="${options.name}"]`).forEach(chip => {
      chip.addEventListener('change', () => {
        this.filter = chip.dataset.filter as CatalogFilter;
        this.applyFilter();
      });
    });
  }

  /** The chosen instances, in the order chosen. */
  get instances(): readonly T[] {
    return this.basket;
  }

  /** How many times the tile of `key` is chosen. */
  count(key: string): number {
    return this.tiles.get(key)?.queued ?? 0;
  }

  private buildHTML(): string {
    const name = this.options.name;
    // The chips only when there is a choice of kinds to make.
    const chips = this.kinds.size > 1 ? `
            <input class="btn btn-xs rounded-full border border-base-content/15 checked:btn-primary" type="radio"
              name="${name}" data-filter="all" aria-label="All" checked />
            <input class="btn btn-xs rounded-full border border-base-content/15 checked:btn-primary" type="radio"
              name="${name}" data-filter="parts" aria-label="Parts" />
            <input class="btn btn-xs rounded-full border border-base-content/15 checked:btn-primary" type="radio"
              name="${name}" data-filter="assemblies" aria-label="Assemblies" />` : '';
    return `
          <div class="flex items-center gap-2 mb-2">${chips}
            <label data-ref="library-option" class="ml-auto flex items-center gap-2 cursor-pointer"
              title="Also list the parts of packages in your library that this project doesn't use yet">
              <span class="text-xs text-base-content/70">Show library parts</span>
              <input type="checkbox" data-ref="show-library" class="toggle toggle-xs toggle-primary" />
            </label>
          </div>
          <div data-ref="status" class="text-xs text-base-content/50 mb-2 min-h-4"></div>
          <div data-ref="tree" class="overflow-y-auto flex-1 flex flex-col gap-1 content-start"></div>
    `;
  }

  setStatus(text: string, isError = false, tooltip = ''): void {
    this.statusEl.textContent = text;
    this.statusEl.title = tooltip;
    this.statusEl.classList.toggle('text-error', isError);
    this.statusEl.classList.toggle('text-base-content/50', !isError);
  }

  /**
   * List everything again: the grid and the basket emptied, the file list
   * read (beside {@link PartPickerOptions.prepare}), then each file scanned
   * in turn. `excludeAbsPath` is a file whose entries are left out. A load
   * started meanwhile, or {@link stop}, ends this one.
   */
  async load(excludeAbsPath: string | null = null): Promise<void> {
    this.abort?.abort();
    const ac = new AbortController();
    this.abort = ac;
    this.excludeAbsPath = excludeAbsPath;
    this.gridEl.innerHTML = '';
    this.groups.clear();
    this.tiles.clear();
    this.dropAll();
    this.files = [];
    this.pending = [];
    this.scheduled.clear();
    this.scannedCount = 0;
    this.failures = [];
    this.skipped = [];
    this.options.onChange?.();
    this.element.querySelector('[data-ref="library-option"]')!.classList.toggle('hidden', this.options.hasLibrary?.() === false);
    this.setStatus('Looking for part files…');

    const [allFiles] = await Promise.all([
      getPartCatalogFiles(ac.signal),
      this.options.prepare?.(ac.signal),
    ]);
    if (ac.signal.aborted) {
      return;
    }
    if (allFiles === null) {
      this.setStatus('Could not reach the FluidCAD server.', true);
      return;
    }
    this.files = allFiles.filter(f => f.absPath !== this.excludeAbsPath);
    if (this.files.length === 0) {
      this.setStatus(this.options.words.noFiles);
      return;
    }
    this.schedule(this.files.filter(file => this.showLibrary || !PartPicker.isLibrary(file)));
    await this.pump(ac);
  }

  /** Stop scanning, free the thumbnails' GL context and empty the basket: the dialog closed. */
  stop(): void {
    this.abort?.abort();
    this.abort = null;
    this.thumbs.dispose();
    this.dropAll();
  }

  /** Every instance out of the basket, each told to its owner. */
  private dropAll(): void {
    const dropped = this.basket;
    this.basket = [];
    dropped.forEach(instance => this.options.onDrop?.(instance));
  }

  /** A file of a package the library offers but the project doesn't pin. */
  static isLibrary(file: CatalogFileEntry): boolean {
    return file.package?.availability === 'library';
  }

  /** Whether a file's tiles (and its scan problems) are in view under the toggle. */
  private visibleFile(file: CatalogFileEntry): boolean {
    return this.showLibrary || !PartPicker.isLibrary(file);
  }

  private schedule(files: CatalogFileEntry[]): void {
    for (const file of files) {
      if (!this.scheduled.has(file.absPath)) {
        this.scheduled.add(file.absPath);
        this.pending.push(file);
      }
    }
  }

  /**
   * Scan the queued files one at a time (evaluation shares the OCC mutex
   * with renders, so parallel requests would only queue there), each file's
   * tiles landing as its result does. The toggle can grow or shrink the
   * queue while this runs; a second call during a run joins it.
   */
  private async pump(ac: AbortController): Promise<void> {
    if (this.pumpOwner === ac) {
      return;
    }
    this.pumpOwner = ac;
    try {
      while (this.pending.length > 0) {
        const file = this.pending.shift()!;
        this.setStatus(`Scanning files… ${this.scannedCount}/${this.scannedCount + this.pending.length + 1}`);
        const result = await scanPartCatalogFile(file.absPath, ac.signal);
        if (ac.signal.aborted) {
          return;
        }
        this.scannedCount++;
        if (result === null) {
          this.failures.push({ file, text: file.path });
          continue;
        }
        for (const err of result.errors) {
          const text = err.exportName ? `${file.path} · ${err.exportName}: ${err.message}` : `${file.path}: ${err.message}`;
          this.skipped.push({ file, text });
        }
        this.appendTiles(file, result);
        this.applyFilter();
      }
    } finally {
      if (this.pumpOwner === ac) {
        this.pumpOwner = null;
      }
    }
    if (!ac.signal.aborted) {
      this.showScanOutcome();
    }
  }

  /** The status line once the queue is drained, counting only the files in view. */
  private showScanOutcome(): void {
    const failures = this.failures.filter(f => this.visibleFile(f.file)).map(f => f.text);
    const skipped = this.skipped.filter(s => this.visibleFile(s.file)).map(s => s.text);
    const shownTiles = this.tileEls().filter(el => el.dataset.library !== '1' || this.showLibrary);
    if (failures.length > 0) {
      this.setStatus(
        `${failures.length} file${failures.length === 1 ? '' : 's'} failed to scan.`,
        true,
        failures.join('\n'),
      );
    } else if (shownTiles.length === 0) {
      const hiddenLibrary = !this.showLibrary && this.files.some(file => PartPicker.isLibrary(file));
      this.setStatus(
        hiddenLibrary ? this.options.words.nothingInProject : this.options.words.nothingFound,
        false,
        skipped.join('\n'),
      );
    } else if (skipped.length > 0) {
      this.setStatus(
        `${skipped.length} export${skipped.length === 1 ? '' : 's'} skipped.`,
        false,
        skipped.join('\n'),
      );
    } else {
      this.setStatus('');
    }
  }

  /**
   * The Show library parts toggle. On queues the library files not yet
   * scanned this load (the scanned ones just reappear); off hides their
   * tiles, drops the ones still waiting, and unqueues their instances —
   * nothing is chosen from a list the user can't see.
   */
  private setShowLibrary(on: boolean): void {
    this.showLibrary = on;
    if (on) {
      this.schedule(this.files.filter(file => PartPicker.isLibrary(file)));
    } else {
      for (const file of this.pending.filter(f => PartPicker.isLibrary(f))) {
        this.scheduled.delete(file.absPath);
      }
      this.pending = this.pending.filter(file => !PartPicker.isLibrary(file));
      this.unqueueWhere(entry => PartPicker.isLibrary(entry.file));
    }
    this.applyFilter();
    const ac = this.abort;
    if (ac === null || ac.signal.aborted || this.pumpOwner !== null) {
      return;
    }
    if (this.pending.length > 0) {
      void this.pump(ac);
    } else if (this.files.length > 0) {
      this.showScanOutcome();
    }
  }

  /** Drop every chosen instance `drop` says, and zero its tile's count. */
  private unqueueWhere(drop: (instance: T) => boolean): void {
    const dropped = this.basket.filter(drop);
    if (dropped.length === 0) {
      return;
    }
    this.basket = this.basket.filter(instance => !drop(instance));
    for (const instance of dropped) {
      this.options.onDrop?.(instance);
      const state = this.tiles.get(instance.key);
      if (state) {
        state.queued = 0;
        this.updateTileBadge(state);
      }
    }
    this.options.onChange?.();
  }

  /**
   * Show only the tiles matching the active chip (and the library toggle),
   * and a group's heading only while it shows a tile and some package group
   * is in view beside it.
   */
  private applyFilter(): void {
    for (const el of this.tileEls()) {
      const kind = el.dataset.kind;
      const show = (this.filter === 'all'
        || (this.filter === 'parts' ? kind === 'part' : kind === 'assembly'))
        && (this.showLibrary || el.dataset.library !== '1');
      el.classList.toggle('hidden', !show);
    }
    const isShown = (grid: HTMLDivElement) => Array.from(grid.children).some(tile => !tile.classList.contains('hidden'));
    const headed = [...this.groups.values()].some(group => group.pkg !== null && isShown(group.grid));
    for (const group of this.groups.values()) {
      const shown = isShown(group.grid);
      group.heading.classList.toggle('hidden', !headed || !shown);
      group.heading.classList.toggle('flex', headed && shown);
      group.grid.classList.toggle('hidden', !shown);
    }
    const libraryShown = [...this.groups.values()]
      .some(group => group.pkg?.availability === 'library' && isShown(group.grid));
    this.libraryHeading.classList.toggle('hidden', !libraryShown);
  }

  private tileEls(): HTMLElement[] {
    return [...this.groups.values()].flatMap(group => Array.from(group.grid.children) as HTMLElement[]);
  }

  /**
   * The grid a file's tiles go in: the project's own first, then one per
   * package the project uses (by name, then version) under a heading naming
   * it, then — below a "From library" heading — one per library package the
   * project doesn't use yet (inserting one adds it). Headings show only once
   * a package is in the dialog, so a project with none keeps the plain grid.
   */
  private gridFor(file: CatalogFileEntry): HTMLDivElement {
    const pkg = file.package ?? null;
    const key = pkg ? `${pkg.name}@${pkg.version}` : '';
    const existing = this.groups.get(key);
    if (existing) {
      if (pkg && existing.pkg?.availability !== pkg.availability) {
        existing.pkg = pkg;
      }
      return existing.grid;
    }
    const heading = PartPicker.groupHeading(pkg);
    const grid = document.createElement('div');
    grid.className = 'grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2 content-start mb-2';
    grid.dataset.group = pkg ? pkg.name : 'project';
    this.groups.set(key, { pkg, heading, grid });
    // Keep the groups in order: the project's own, its packages by
    // key, then the library's by key under their section heading.
    const tier = (group: { pkg: CatalogFileEntry['package'] | null }) =>
      group.pkg === null ? 0 : group.pkg.availability === 'library' ? 2 : 1;
    const ordered = [...this.groups.entries()]
      .sort(([a, ga], [b, gb]) => tier(ga) - tier(gb) || a.localeCompare(b))
      .map(([, group]) => group);
    const children: HTMLElement[] = [];
    for (const group of ordered) {
      if (tier(group) === 2 && !children.includes(this.libraryHeading)) {
        children.push(this.libraryHeading);
      }
      children.push(group.heading, group.grid);
    }
    this.gridEl.replaceChildren(...children);
    return grid;
  }

  /** Type style shared by the "This project" and "From library" section headings. */
  private static readonly SECTION_HEADING = 'text-sm font-semibold text-base-content/85';

  private static libraryHeading(): HTMLDivElement {
    const heading = document.createElement('div');
    heading.className = `hidden mt-2 px-0.5 ${PartPicker.SECTION_HEADING}`;
    heading.dataset.ref = 'library-heading';
    heading.textContent = 'From library';
    heading.title = 'In your library, not used by this project yet: inserting one of these parts adds its package to the project.';
    return heading;
  }

  private static groupHeading(pkg: CatalogFileEntry['package'] | null): HTMLDivElement {
    const heading = document.createElement('div');
    // `hidden` and `flex` both set display: applyFilter swaps one for the other.
    heading.className = 'hidden items-center gap-1.5 px-0.5 pt-1 text-[11px] text-base-content/55';
    heading.dataset.groupHeading = pkg ? pkg.name : 'project';
    const name = document.createElement('span');
    // The project's heading is a section heading, like "From library";
    // a package's is a smaller label inside its section.
    name.className = pkg ? 'font-medium text-base-content/70 truncate' : `truncate ${PartPicker.SECTION_HEADING}`;
    name.textContent = pkg ? pkg.name : 'This project';
    heading.appendChild(name);
    if (pkg) {
      const version = document.createElement('span');
      version.className = 'tabular-nums';
      version.textContent = pkg.version;
      heading.appendChild(version);
    }
    return heading;
  }

  private appendTiles(file: CatalogFileEntry, result: CatalogScanResult): void {
    // The engine's answer wins over the file list's static read; servers
    // predating units give neither, and an unknown unit draws no badge.
    const unit = result.unit ?? file.unit;
    for (const part of this.kinds.has('part') ? result.parts : []) {
      const generated = GeneratedDefinition.fromScan(file, part, unit ?? sceneUnit.current);
      if (generated) {
        if (this.options.generated) {
          this.gridFor(file).appendChild(this.buildGeneratedTile(generated, file, unit));
        }
        continue;
      }
      this.gridFor(file).appendChild(this.buildTile({
        key: `${file.absPath}::${part.exportName}`,
        file,
        exportName: part.exportName,
        kind: 'part',
        insertKind: part.kind,
        displayName: part.partName,
        params: part.params ?? [],
        configurations: part.configurations ?? [],
        thumb: this.thumbs.render(part.objects, part.rootId),
        bounds: this.measuredBounds(unit),
      }, part.kind === 'factory' ? `${part.exportName}()` : part.exportName, unit));
    }
    for (const sub of this.kinds.has('assembly') ? result.assemblies ?? [] : []) {
      const generated = GeneratedDefinition.fromScan(file, sub, unit ?? sceneUnit.current);
      if (generated) {
        if (this.options.generated) {
          this.gridFor(file).appendChild(this.buildGeneratedTile(generated, file, unit));
        }
        continue;
      }
      const count = sub.instances.length;
      // 'value' exports insert as `insert(name)`, 'factory' as `insert(name())`
      // — the same shapes parts use, since insert() accepts assembly()
      // definitions. Servers predating definitions omit exportKind: treat as
      // factory (the legacy sub-assembly style was a zero-arg factory).
      const exportKind = sub.exportKind ?? 'factory';
      this.gridFor(file).appendChild(this.buildTile({
        key: `${file.absPath}::${sub.exportName}`,
        file,
        exportName: sub.exportName,
        kind: 'assembly',
        insertKind: exportKind,
        displayName: sub.assemblyName ?? sub.exportName,
        params: sub.params ?? [],
        configurations: sub.configurations ?? [],
        thumb: this.thumbs.renderAssembly(sub.objects, sub.instances, sub.mates, sub.connectors ?? []),
        bounds: this.measuredBounds(unit),
      }, `assembly · ${count} instance${count === 1 ? '' : 's'}`, unit));
    }
  }

  /**
   * The bounds of the picture just rendered, in the assembly's unit: a part
   * authored in another unit is scaled into the assembly's about its origin,
   * and so is the space it takes.
   */
  private measuredBounds(unit: LengthUnit | undefined): Box3 | null {
    const bounds = this.thumbs.lastBounds;
    if (!bounds) {
      return null;
    }
    const factor = unit !== undefined ? MM_PER_UNIT[unit] / MM_PER_UNIT[sceneUnit.current] : 1;
    bounds.min.multiplyScalar(factor);
    bounds.max.multiplyScalar(factor);
    return bounds;
  }

  /**
   * One export's tile. `subtitle` is the line under its name; `unit` the
   * entry's authoring unit, undefined when the server can't say.
   */
  private buildTile(entry: PartPickerEntry, subtitleText: string, unit: LengthUnit | undefined): HTMLButtonElement {
    const tile = document.createElement('button');
    tile.className = 'group relative flex flex-col items-center gap-1 p-2 w-full rounded-lg border border-base-content/10 '
      + 'hover:border-primary hover:bg-base-200 cursor-pointer transition-colors';
    tile.dataset.kind = entry.kind;
    if (PartPicker.isLibrary(entry.file)) {
      tile.dataset.library = '1';
    }
    tile.title = this.options.words.tileTip(entry);

    // Queued/inserted badge — seated INSIDE the tile corner: the grid is a
    // scroll container, so anything hanging outside a first-row/last-column
    // tile would be clipped at its edges.
    const badge = document.createElement('span');
    badge.className = 'absolute top-1 right-1 z-10 hidden rounded-full bg-primary text-primary-content '
      + 'text-[9px] leading-none px-1.5 py-1 shadow pointer-events-none';
    tile.appendChild(badge);

    // − removes the last chosen instance of this tile: with counts only. It
    // shows while the tile has an instance chosen (`hidden` until then, see
    // updateTileBadge), and the tile's hover lays it out as a flex box, which
    // is what centres its sign. A finger does not hover, and this button is
    // all it has to take an instance back with: where the pointer is coarse
    // the button is that flex box whenever it shows (`not-[.hidden]`, so a
    // tile with nothing chosen still shows none), and an unseen margin around
    // its 16 px takes the tap, which a near miss would otherwise hand to the
    // tile as one more instance.
    let minus: HTMLButtonElement | null = null;
    if (this.options.quantities) {
      minus = document.createElement('button');
      minus.className = 'absolute top-1 left-1 z-10 hidden group-hover:flex pointer-coarse:not-[.hidden]:flex items-center justify-center '
        + 'w-4 h-4 rounded-full bg-base-300 text-base-content/70 text-[10px] leading-none hover:bg-error hover:text-error-content '
        + 'pointer-coarse:after:absolute pointer-coarse:after:-inset-2 '
        // The same under the comfortable density (ui/density.ts), whatever the main pointer is.
        + 'comfortable:not-[.hidden]:flex comfortable:after:absolute comfortable:after:-inset-2';
      minus.textContent = '−';
      minus.title = 'Remove one queued instance';
      minus.addEventListener('click', (e) => {
        e.stopPropagation();
        this.unqueue(entry.key);
      });
      tile.appendChild(minus);
    } else {
      tile.setAttribute('aria-pressed', 'false');
    }

    const state: TileState = { key: entry.key, tile, badge, minus, queued: 0 };
    this.tiles.set(entry.key, state);
    this.updateTileBadge(state);

    if (entry.thumb) {
      const img = document.createElement('img');
      img.className = 'w-24 h-24 object-contain pointer-events-none';
      img.src = entry.thumb;
      img.alt = entry.displayName;
      tile.appendChild(img);
    } else {
      const placeholder = document.createElement('div');
      placeholder.className = 'w-24 h-24 flex items-center justify-center text-base-content/25 text-2xl';
      placeholder.textContent = '∅';
      tile.appendChild(placeholder);
    }

    const name = document.createElement('span');
    name.className = 'text-xs text-base-content/90 truncate w-full text-center';
    name.textContent = entry.displayName;
    const subtitle = document.createElement('span');
    subtitle.className = 'text-[10px] text-base-content/50 truncate w-full text-center';
    subtitle.textContent = entry.params.length > 0
      ? `${subtitleText} · ${entry.params.length} param${entry.params.length === 1 ? '' : 's'}`
      : subtitleText;
    // The grid is flat, so each tile names its defining file — the grouping
    // cue that replaced the per-file section headers.
    const fileCaption = document.createElement('span');
    fileCaption.className = 'text-[9px] text-base-content/35 truncate w-full text-center';
    fileCaption.textContent = entry.file.path;
    fileCaption.title = entry.file.absPath;
    tile.appendChild(name);
    tile.appendChild(subtitle);
    tile.appendChild(fileCaption);
    // A part authored in another unit is scaled into this assembly's unit on
    // insert — say so on the tile, since its numbers won't match the grid.
    if (unit !== undefined && unit !== sceneUnit.current) {
      tile.appendChild(PartPicker.unitBadge(unit, entry.kind));
    }

    tile.addEventListener('click', () => this.choose(entry, state));
    return tile;
  }

  /**
   * A click on a tile. With counts, one more instance; without, a tile
   * already chosen is let go. Without `multiple`, any other export chosen
   * is let go first.
   */
  private choose(entry: PartPickerEntry, state: TileState): void {
    if (!this.options.quantities && state.queued > 0) {
      this.unqueue(entry.key);
      return;
    }
    if (!this.options.multiple) {
      this.unqueueWhere(instance => instance.key !== entry.key);
    }
    this.basket.push(this.options.instance(entry));
    state.queued++;
    this.updateTileBadge(state);
    this.options.onChange?.();
  }

  /** The unit badge of a tile whose entry is in another unit than the scene's. */
  private static unitBadge(unit: LengthUnit, kind: PickKind): HTMLSpanElement {
    const unitBadge = document.createElement('span');
    unitBadge.className = 'absolute top-1 left-1 px-1 rounded text-[9px] leading-4 '
      + 'bg-warning/20 text-warning-content/80 border border-warning/40 pointer-events-none';
    unitBadge.textContent = unit;
    unitBadge.title = `${kind === 'assembly' ? 'Sub-assembly' : 'Part'} is in ${UNIT_NAMES[unit]}; `
      + `it is scaled into this assembly's unit (${sceneUnit.current}).`;
    return unitBadge;
  }

  /**
   * A generated definition's tile: its icon over its label, "generated part"
   * or "generated assembly", the defining file. A click goes to the owner
   * ({@link PartPickerOptions.onGenerated}).
   */
  private buildGeneratedTile(definition: GeneratedDefinition, file: CatalogFileEntry, unit: LengthUnit | undefined): HTMLButtonElement {
    const tile = document.createElement('button');
    tile.className = 'group relative flex flex-col items-center gap-1 p-2 w-full rounded-lg border border-base-content/10 '
      + 'hover:border-primary hover:bg-base-200 cursor-pointer transition-colors';
    tile.dataset.kind = definition.kind;
    tile.dataset.generated = definition.id;
    if (PartPicker.isLibrary(file)) {
      tile.dataset.library = '1';
    }
    tile.title = `${definition.tip} — opens its dialog with a live preview`;
    const img = document.createElement('img');
    img.className = 'w-24 h-24 object-contain p-4 pointer-events-none';
    img.src = engineImages.srcOf(definition.iconSrc);
    img.alt = definition.label;
    const name = document.createElement('span');
    name.className = 'text-xs text-base-content/90 truncate w-full text-center';
    name.textContent = definition.label;
    const subtitle = document.createElement('span');
    subtitle.className = 'text-[10px] text-base-content/50 truncate w-full text-center';
    subtitle.textContent = `generated ${definition.kind}`;
    const fileCaption = document.createElement('span');
    fileCaption.className = 'text-[9px] text-base-content/35 truncate w-full text-center';
    fileCaption.textContent = file.path;
    fileCaption.title = file.absPath;
    tile.append(img, name, subtitle, fileCaption);
    if (unit !== undefined && unit !== sceneUnit.current) {
      tile.appendChild(PartPicker.unitBadge(unit, definition.kind));
    }
    tile.addEventListener('click', () => this.options.onGenerated?.(definition));
    return tile;
  }

  /** Take back the last chosen instance of the tile of `key`. */
  private unqueue(key: string): void {
    for (let i = this.basket.length - 1; i >= 0; i--) {
      if (this.basket[i].key === key) {
        const [dropped] = this.basket.splice(i, 1);
        this.options.onDrop?.(dropped);
        break;
      }
    }
    const state = this.tiles.get(key);
    if (state && state.queued > 0) {
      state.queued--;
      this.updateTileBadge(state);
    }
    this.options.onChange?.();
  }

  private updateTileBadge(state: TileState): void {
    if (state.queued > 0) {
      state.badge.textContent = this.options.words.badge(state.queued);
      state.badge.classList.remove('hidden');
    } else {
      state.badge.classList.add('hidden');
    }
    state.minus?.classList.toggle('hidden', state.queued === 0);
    if (!this.options.quantities) {
      // Chosen or not, said by the border as well as the badge.
      state.tile.setAttribute('aria-pressed', String(state.queued > 0));
      state.tile.classList.toggle('border-primary', state.queued > 0);
      state.tile.classList.toggle('border-base-content/10', state.queued === 0);
    }
  }
}
