import type {
  AddDrawingSheetRequest,
  CatalogFileEntry,
  CatalogPart,
  CatalogScanResult,
  DrawingDeletePreview,
  DrawingEditResult,
  DrawingRowLocation,
  DrawingViewPropertyChanges,
  DrawingViewSide,
  InsertDrawingViewRequest,
  InsertProjectedViewRequest,
  PartFileBox,
  SetDrawingSheetRequest,
} from '../../api';
import type { SheetRowAction } from '../../ui/sheets-panel';
import type { SheetSettings, SheetSettingsRequest } from '../../ui/sheet-settings-popover';
import { AnnotationRows } from './annotation-rows';
import type { DrawingRow, SheetSummary } from './drawing-payload';
import type { InsertPartChoice } from './insert-view-panel';
import type { ScaleValue } from './scale-field';

/** The server's drawing routes, as the edits call them (`api/drawing-edits.ts`). */
export type DrawingEditsApi = {
  moveDrawingView(location: DrawingRowLocation, at: [number, number]): Promise<DrawingEditResult>;
  alignDrawingView(location: DrawingRowLocation, aligned: boolean, at?: [number, number]): Promise<DrawingEditResult>;
  setDrawingViewProperties(location: DrawingRowLocation, set: DrawingViewPropertyChanges): Promise<DrawingEditResult>;
  insertDrawingView(request: InsertDrawingViewRequest): Promise<DrawingEditResult>;
  insertProjectedDrawingView(request: InsertProjectedViewRequest): Promise<DrawingEditResult>;
  previewDrawingDelete(location: DrawingRowLocation): Promise<DrawingDeletePreview>;
  deleteDrawingRow(location: DrawingRowLocation): Promise<DrawingEditResult>;
  addDrawingSheet(request: AddDrawingSheetRequest): Promise<DrawingEditResult>;
  setDrawingSheet(request: SetDrawingSheetRequest): Promise<DrawingEditResult>;
  measurePartFile(file: string): Promise<PartFileBox | null>;
  getPartCatalogFiles(): Promise<CatalogFileEntry[] | null>;
  scanPartCatalogFile(absPath: string): Promise<CatalogScanResult | null>;
};

/** The drawing on screen, as the edits read it and steer it (`DrawingMode`). */
export type SheetEditsDrawing = {
  readonly active: boolean;
  readonly absPath: string | null;
  readonly renders: number;
  readonly rows: readonly DrawingRow[];
  readonly picked: DrawingRow | null;
  readonly sheetRow: DrawingRow | null;
  readonly sheetViews: DrawingRow[];
  row(rowId: string): DrawingRow | null;
  partFile(name: string): string | null;
  keepSelection(line: number, since: number): void;
  pickView(viewId: string | null): void;
};

/** The sheet pane, as the edits use it (`SheetPane`). */
export type SheetEditsPane = {
  readonly armed: 'insert' | 'projected' | 'pick' | null;
  readonly projectedParent: string | null;
  readonly projectedMeasured: boolean;
  resetPreview(): void;
  armInsert(spec: { model: string | null; orientation: string; scale: ScaleValue; box?: { min: [number, number, number]; max: [number, number, number]; unit: string } }): void;
  armProjected(parentId: string | null, box?: { min: [number, number, number]; max: [number, number, number] }): void;
  disarm(): void;
  focus(): void;
};

/** The view properties panel (`ViewPropertiesPanel`). */
export type SheetEditsPropertiesPanel = {
  show(row: DrawingRow, parentName: string): void;
  hide(): void;
  setBusy(busy: boolean): void;
  setMessage(text: string | null): void;
};

/** The insert view tool's panel (`InsertViewPanel`). */
export type SheetEditsInsertPanel = {
  readonly partChoice: InsertPartChoice | null;
  readonly partName: string | null;
  readonly orientationChoice: string;
  readonly scale: ScaleValue;
  show(preferred: string | null, scale: ScaleValue, stem?: string | null, file?: string | null): void;
  hide(): void;
  setParts(parts: InsertPartChoice[], listing: boolean): void;
  setMessage(text: string | null): void;
};

export type SheetEditsDeps = {
  api: DrawingEditsApi;
  drawing: SheetEditsDrawing;
  pane(): SheetEditsPane;
  properties: SheetEditsPropertiesPanel;
  insertPanel: SheetEditsInsertPanel;
  /** The existing rename of a row's statement (`.name('…')`). */
  rename(location: NonNullable<DrawingRow['sourceLocation']>, name: string): void;
  /** The page's confirm for a delete that takes more along. */
  confirm(options: { title: string; message: string; items: string[]; confirmLabel: string }): Promise<boolean>;
  /** A refusal with no panel to say it in. */
  toast(message: string): void;
  /** The form a sheet is added or changed with, beside `anchor`. */
  askSheet(anchor: HTMLElement, request: SheetSettingsRequest): Promise<SheetSettings | null>;
  /** A tool's button is down or up. */
  setToolPressed(tool: 'insert-view' | 'projected-view', pressed: boolean): void;
  /**
   * The pictures of the parts the insert panel lists, drawn of each part's
   * scan as the Insert dialog draws its tiles (`PartThumbnailRenderer`):
   * `of` a part's picture, null where it cannot be drawn; `release` once
   * the list is whole, which frees what drew them. None, no pictures.
   */
  thumbnails?: { of(part: CatalogPart): string | null; release(): void };
};

/**
 * What the mouse does to a drawing, between the sheet's controls and the
 * server (docs/tech-drawings-plan.md, Phase 2): each gesture — a view
 * dropped, a property changed, a view placed, a row deleted, a sheet added
 * — is one request, which the server writes into the drawing's file as one
 * step of the editor's history. Nothing is drawn from here: the render
 * that follows the edit shows it.
 *
 * An edit's answer names its statement by the line it is on afterwards,
 * which is how the view stays picked across the render (row ids are minted
 * anew each time). A refusal is said where the change was made — under the
 * properties panel, or as the page's notice — and the pane puts back what
 * it had drawn ahead of the answer.
 */
export class SheetEdits {
  /** The line of the view the projected view tool projects from, while it is armed with one. */
  private projectedParentLine: number | null = null;
  /** Counts the insert tool's openings: a listing of parts for an earlier one is dropped. */
  private listing = 0;
  /** The part files measured for the insert tool's ghost, by file: the box, null for one that could not be measured, a promise while it is asked for. */
  private readonly measured = new Map<string, PartFileBox | null | Promise<void>>();
  private busy = false;

  constructor(private readonly deps: SheetEditsDeps) {}

  // --- what is on screen changed -------------------------------------------

  /**
   * A render, another sheet or another row picked (`DrawingModeDeps.changed`):
   * the properties panel shows the picked view, and an armed tool is told
   * of the rows as they are now.
   */
  changed(): void {
    const { drawing, properties } = this.deps;
    const pane = this.deps.pane();
    if (!drawing.active) {
      this.cancelTool();
      properties.hide();
      return;
    }
    if (pane.armed === 'projected') {
      // The tool learns its parent from a click on the pane, and finds it again by its line after each render.
      const parentId = pane.projectedParent;
      if (parentId !== null) {
        this.projectedParentLine = drawing.row(parentId)?.sourceLocation?.line ?? this.projectedParentLine;
      } else if (this.projectedParentLine !== null) {
        const parent = drawing.sheetViews.find(row => row.sourceLocation?.line === this.projectedParentLine);
        if (parent) {
          pane.armProjected(parent.id);
        } else {
          this.projectedParentLine = null;
        }
      }
      this.measureProjected();
    }
    const picked = drawing.picked;
    // While a tool has the pane the sheet is to be clicked on, all of it: the panel is out of the way.
    // A view's panel: an annotation has a panel of its own (`SheetAnnotations`).
    if (!picked || !AnnotationRows.isView(picked) || !picked.properties || pane.armed !== null) {
      properties.hide();
      return;
    }
    const parent = picked.properties.parent ? drawing.row(picked.properties.parent) : null;
    properties.show(picked, parent?.name ?? '');
  }

  // --- views ---------------------------------------------------------------

  /** A view was dropped or nudged: its model's origin is at `at` now. */
  async move(viewId: string, at: [number, number]): Promise<void> {
    const location = this.location(viewId);
    if (!location) {
      this.deps.pane().resetPreview();
      return;
    }
    await this.send(() => this.deps.api.moveDrawingView(location, at), { select: true });
  }

  /** The properties panel changed one property of the picked view. */
  async setProperties(changes: DrawingViewPropertyChanges): Promise<void> {
    const location = this.pickedLocation();
    if (location) {
      await this.send(() => this.deps.api.setDrawingViewProperties(location, changes), { select: true, panel: true });
    }
  }

  /** "Aligned with parent" of the picked projected view. */
  async align(aligned: boolean): Promise<void> {
    const location = this.pickedLocation();
    if (location) {
      await this.send(() => this.deps.api.alignDrawingView(location, aligned), { select: true, panel: true });
    }
  }

  /** The picked view's name, through the rename every row has. */
  renamePicked(name: string): void {
    const picked = this.deps.drawing.picked;
    if (picked?.sourceLocation && picked.kind !== 'sheet') {
      this.deps.rename(picked.sourceLocation, name);
    }
  }

  /**
   * Delete a row — a view with what is projected from it and measures it,
   * a sheet with all it holds, an annotation alone: what goes along is
   * asked for first, and confirmed by name when there is any.
   */
  async remove(rowId: string): Promise<void> {
    const row = this.deps.drawing.row(rowId);
    const location = this.location(rowId);
    if (!row || !location) {
      return;
    }
    const preview = await this.deps.api.previewDrawingDelete(location);
    if (!preview.success) {
      this.deps.toast(`Can't delete: ${preview.reason}`);
      return;
    }
    if (preview.dependents.length > 0) {
      const sheet = row.kind === 'sheet';
      const names = preview.dependents.map(dependent =>
        this.deps.drawing.rows.find(candidate => candidate.sourceLocation?.line === dependent.line)?.name ?? `${dependent.name} (line ${dependent.line})`);
      const lines = new Set(preview.dependents.map(dependent => dependent.line));
      const along = this.deps.drawing.rows.filter(candidate => candidate.sourceLocation !== undefined && lines.has(candidate.sourceLocation.line));
      const views = along.some(candidate => AnnotationRows.isView(candidate));
      const measuring = along.filter(candidate => AnnotationRows.is(candidate));
      const annotations = measuring.length > 0;
      // "dimensions" while they are all of one kind, the general word for a mix.
      const kinds = new Set(measuring.map(candidate => candidate.kind));
      const noun = kinds.size === 1 ? AnnotationRows.kindOf(measuring[0]).many : 'annotations';
      // "projected from it" while that is all they are; a section or a detail among them is "made of it".
      const made = along.some(candidate => AnnotationRows.isView(candidate) && candidate.kind !== 'projected-view') ? 'views made of it' : 'views projected from it';
      const hangs = views && annotations ? `${made} and ${noun} that measure ${made === 'views made of it' ? 'them' : 'it'}`
        : annotations ? `${noun} that measure it`
        : made;
      const confirmed = await this.deps.confirm({
        title: sheet ? 'Delete sheet' : AnnotationRows.is(row) ? `Delete ${AnnotationRows.kindOf(row).one}` : 'Delete view',
        message: sheet
          ? `${row.name} holds ${annotations ? `views and ${noun}` : 'views'}. Deleting it also deletes:`
          : `${row.name} has ${hangs}. Deleting it also deletes:`,
        items: names,
        confirmLabel: 'Delete',
      });
      if (!confirmed) {
        return;
      }
    }
    await this.send(() => this.deps.api.deleteDrawingRow(location), { select: false, refusal: 'Can\'t delete' });
  }

  /** Delete the picked row (the panel's button). */
  async removePicked(): Promise<void> {
    const picked = this.deps.drawing.picked;
    if (picked) {
      await this.remove(picked.id);
    }
  }

  // --- the insert view tool ------------------------------------------------

  /** The Insert view button: arm the tool, or put it down when it is armed. */
  toggleInsert(): void {
    const pane = this.deps.pane();
    if (pane.armed === 'insert') {
      this.cancelTool();
      return;
    }
    const { drawing, insertPanel } = this.deps;
    if (!drawing.sheetRow) {
      this.deps.toast('This drawing has no sheet to put a view on: add one in the Sheets list first.');
      return;
    }
    this.cancelTool();
    // The common case is another view of the part the sheet already draws, at the scale it is drawn at.
    const like = drawing.picked?.properties ?? drawing.sheetViews.find(row => row.properties)?.properties ?? null;
    this.deps.properties.hide();
    // `plate-2.drawing.js` was made of `plate.part.js`: a sheet with no view yet opens on that part.
    const stem = (drawing.absPath?.split(/[\\/]/).pop() ?? '').replace(/\.drawing\.js$/, '').replace(/-\d+$/, '');
    // Its file too: another part of the project may have its name.
    insertPanel.show(like?.model ?? null, like?.scale ?? [1, 1], stem === '' ? null : stem, like?.model ? drawing.partFile(like.model) : null);
    this.deps.setToolPressed('insert-view', true);
    this.armInsert();
    pane.focus();
    void this.listParts();
  }

  /** The insert panel changed: the ghost is of what it says now. */
  insertChanged(): void {
    if (this.deps.pane().armed === 'insert') {
      this.armInsert();
    }
  }

  /** The insert tool's click: the view goes where its ghost was. */
  async insert(at: [number, number]): Promise<void> {
    const { drawing, insertPanel } = this.deps;
    const sheet = drawing.sheetRow?.sourceLocation;
    const part = insertPanel.partChoice;
    if (!sheet) {
      return;
    }
    if (!part) {
      insertPanel.setMessage('The project\'s parts are still being listed: choose the part once it is there, then click again.');
      return;
    }
    insertPanel.setMessage(null);
    const done = await this.send(() => this.deps.api.insertDrawingView({
      sheet: { filePath: sheet.filePath, line: sheet.line },
      model: { file: part.file, exportName: part.exportName, kind: part.kind },
      orientation: insertPanel.orientationChoice,
      at,
      scale: insertPanel.scale,
    }), { select: true, say: reason => insertPanel.setMessage(reason) });
    if (done) {
      this.cancelTool();
    }
  }

  // --- the projected view tool ---------------------------------------------

  /** The Projected view button: arm the tool on the picked view (or to pick one), or put it down. */
  toggleProjected(): void {
    const pane = this.deps.pane();
    if (pane.armed === 'projected') {
      this.cancelTool();
      return;
    }
    this.cancelTool();
    const picked = this.deps.drawing.picked;
    const parent = picked && AnnotationRows.isView(picked) && picked.properties ? picked : null;
    this.projectedParentLine = parent?.sourceLocation?.line ?? null;
    pane.armProjected(parent?.id ?? null);
    this.deps.properties.hide();
    this.deps.setToolPressed('projected-view', true);
    pane.focus();
    this.measureProjected();
  }

  /**
   * Tell the projected view tool how large its parent's model is, so the
   * ghost is the view's own size from the first projection: the part's file
   * is measured once (a file of one part only: the box is of all it
   * builds), and the tool armed again with it.
   */
  private measureProjected(): void {
    const pane = this.deps.pane();
    const parentId = pane.projectedParent;
    const model = parentId === null ? null : this.deps.drawing.row(parentId)?.properties?.model ?? null;
    const file = model === null ? null : this.deps.drawing.partFile(model);
    if (pane.armed !== 'projected' || parentId === null || file === null || pane.projectedMeasured) {
      return;
    }
    const known = this.measured.get(file);
    if (known === undefined) {
      const listing = this.listing;
      this.measured.set(file, this.deps.api.measurePartFile(file).then((answer) => {
        if (listing === this.listing) {
          this.measured.set(file, answer);
          this.measureProjected();
        }
      }));
    } else if (known !== null && !(known instanceof Promise) && known.parts <= 1) {
      pane.armProjected(parentId, { min: known.min, max: known.max });
    }
  }

  /** The projected view tool's click: a view of `parentId` on `side` of it. The tool stays armed, on the same parent. */
  async project(parentId: string, side: DrawingViewSide, at: [number, number]): Promise<void> {
    const parent = this.location(parentId);
    if (!parent) {
      return;
    }
    this.projectedParentLine = parent.line;
    const since = this.deps.drawing.renders;
    const done = await this.send(() => this.deps.api.insertProjectedDrawingView({ parent, side, at }), { select: false });
    if (done) {
      // The parent stays the picked view, whatever the new statement did to the rows' order.
      this.deps.drawing.keepSelection(parent.line, since);
    }
  }

  /** Escape, or the armed tool's button again: no tool has the pane. */
  cancelTool(): void {
    this.listing++;
    // A listing cut short drew its pictures and will not let go of what drew them.
    this.deps.thumbnails?.release();
    this.measured.clear();
    this.projectedParentLine = null;
    this.deps.pane().disarm();
    this.deps.insertPanel.hide();
    this.deps.setToolPressed('insert-view', false);
    this.deps.setToolPressed('projected-view', false);
    // The picked view's properties are back where the insert panel was.
    const picked = this.deps.drawing.picked;
    if (this.deps.drawing.active && picked && AnnotationRows.isView(picked) && picked.properties) {
      const parent = picked.properties.parent ? this.deps.drawing.row(picked.properties.parent) : null;
      this.deps.properties.show(picked, parent?.name ?? '');
    }
  }

  // --- sheets --------------------------------------------------------------

  /** The Sheets list's "+": ask what sheet, add it, and show it. */
  async addSheet(anchor: HTMLElement): Promise<void> {
    const filePath = this.deps.drawing.absPath;
    if (!filePath) {
      return;
    }
    // A sheet like the one on screen is the likely one.
    const info = this.deps.drawing.sheetRow?.info;
    const settings = await this.deps.askSheet(anchor, {
      title: 'Add sheet',
      confirmLabel: 'Add',
      fields: { name: true, format: true },
      initial: {
        ...(info?.format ? { size: info.format } : {}),
        ...(info ? { standard: info.standard, orientation: info.orientation } : {}),
      },
    });
    if (!settings) {
      return;
    }
    await this.send(() => this.deps.api.addDrawingSheet({
      filePath,
      size: settings.size,
      standard: settings.standard,
      orientation: settings.orientation,
      ...(settings.name !== '' ? { name: settings.name } : {}),
    }), { select: true, refusal: 'Can\'t add the sheet' });
  }

  /** A choice of a sheet's menu in the Sheets list. */
  async sheetAction(action: SheetRowAction, sheet: SheetSummary, anchor: HTMLElement): Promise<void> {
    const row = sheet.rowId === null ? null : this.deps.drawing.row(sheet.rowId);
    const location = row?.sourceLocation ? { filePath: row.sourceLocation.filePath, line: row.sourceLocation.line } : null;
    if (!row || !location) {
      return;
    }
    if (action === 'delete') {
      await this.remove(row.id);
      return;
    }
    if (action === 'rename') {
      const settings = await this.deps.askSheet(anchor, {
        title: 'Rename sheet', confirmLabel: 'Rename', fields: { name: true, format: false }, initial: { name: sheet.name },
      });
      if (settings && settings.name !== '' && settings.name !== sheet.name) {
        this.deps.rename(row.sourceLocation, settings.name);
      }
      return;
    }
    const info = row.info;
    const settings = await this.deps.askSheet(anchor, {
      title: 'Sheet size and standard',
      confirmLabel: 'Apply',
      fields: { name: false, format: true },
      initial: {
        ...(info?.format ? { size: info.format } : {}),
        ...(info ? { standard: info.standard, orientation: info.orientation } : {}),
      },
    });
    if (!settings) {
      return;
    }
    // Only what changed is written: the statement keeps the arguments it has otherwise.
    const request: SetDrawingSheetRequest = {
      sourceLocation: location,
      ...(settings.size !== info?.format ? { size: settings.size } : {}),
      ...(settings.standard !== info?.standard ? { standard: settings.standard } : {}),
      ...(settings.orientation !== info?.orientation ? { orientation: settings.orientation } : {}),
    };
    if (request.size === undefined && request.standard === undefined && request.orientation === undefined) {
      return;
    }
    await this.send(() => this.deps.api.setDrawingSheet(request), { select: true, refusal: 'Can\'t change the sheet' });
  }

  // -------------------------------------------------------------------------

  private armInsert(): void {
    const { insertPanel } = this.deps;
    const part = insertPanel.partChoice;
    let box: PartFileBox | null = null;
    if (part) {
      const known = this.measured.get(part.file);
      if (known === undefined) {
        // Measured once for as long as the tool is armed; the ghost is drawn from the sheet's views meanwhile.
        const listing = this.listing;
        this.measured.set(part.file, this.deps.api.measurePartFile(part.file).then((answer) => {
          if (listing === this.listing) {
            this.measured.set(part.file, answer);
            this.insertChanged();
          }
        }));
      } else if (known !== null && !(known instanceof Promise) && known.parts <= 1) {
        // A file of several parts is measured as a whole, which is not this part's box.
        box = known;
      }
    }
    this.deps.pane().armInsert({
      model: insertPanel.partName,
      orientation: insertPanel.orientationChoice,
      scale: insertPanel.scale,
      ...(box ? { box: { min: box.min, max: box.max, unit: box.unit } } : {}),
    });
  }

  /** List the project's parts for the insert panel, file by file as each is read. */
  private async listParts(): Promise<void> {
    const listing = ++this.listing;
    const { api, insertPanel } = this.deps;
    // The project's own files and those of the packages it pins, as the Insert dialog lists them before "Show library parts".
    const files = (await api.getPartCatalogFiles() ?? []).filter(file => file.package?.availability !== 'library');
    const parts: InsertPartChoice[] = [];
    const { thumbnails } = this.deps;
    for (const file of files) {
      if (listing !== this.listing) {
        break;
      }
      const scan = await api.scanPartCatalogFile(file.absPath);
      if (listing !== this.listing) {
        break;
      }
      for (const part of scan?.parts ?? []) {
        // A generated definition is built by its own dialog, not drawn from a literal.
        if (part.definitionKind === 'generated') {
          continue;
        }
        parts.push({
          key: `${file.absPath}::${part.exportName}`,
          file: file.absPath,
          exportName: part.exportName,
          kind: part.kind,
          partName: part.partName,
          path: file.path,
          thumb: SheetEdits.picture(thumbnails, part),
        });
      }
      insertPanel.setParts([...parts], true);
      this.insertChanged();
    }
    // A newer listing draws with the same renderer: it lets go of it when it is done.
    if (listing !== this.listing) {
      return;
    }
    thumbnails?.release();
    insertPanel.setParts(parts, false);
    this.insertChanged();
  }

  /** A part's picture; null without a renderer, and where it fails (no WebGL to draw with). */
  private static picture(thumbnails: SheetEditsDeps['thumbnails'], part: CatalogPart): string | null {
    try {
      return thumbnails?.of(part) ?? null;
    } catch {
      return null;
    }
  }

  private location(rowId: string): DrawingRowLocation | null {
    const location = this.deps.drawing.row(rowId)?.sourceLocation;
    return location ? { filePath: location.filePath, line: location.line } : null;
  }

  private pickedLocation(): DrawingRowLocation | null {
    const picked = this.deps.drawing.picked;
    return picked && picked.kind !== 'sheet' ? this.location(picked.id) : null;
  }

  /**
   * Send one edit. One at a time: a second while the first is unanswered
   * is dropped, and the properties panel's controls are off meanwhile.
   * `select`: the statement the answer names is the picked row after the
   * render. A refusal goes to `say`, under the properties panel (`panel`),
   * or to the page's notice. Resolves to whether the edit was taken.
   */
  private async send(
    request: () => Promise<DrawingEditResult>,
    options: { select: boolean; panel?: boolean; say?: (reason: string) => void; refusal?: string },
  ): Promise<boolean> {
    const { drawing, properties } = this.deps;
    if (this.busy) {
      this.deps.pane().resetPreview();
      return false;
    }
    this.busy = true;
    properties.setBusy(true);
    properties.setMessage(null);
    const since = drawing.renders;
    let result: DrawingEditResult;
    try {
      result = await request();
    } finally {
      this.busy = false;
      properties.setBusy(false);
    }
    if (!result.success) {
      this.deps.pane().resetPreview();
      if (options.say) {
        options.say(result.reason ?? 'refused');
      } else if (options.panel) {
        // The controls show the view as it is again, with why it stayed so.
        this.changed();
        properties.setMessage(result.reason);
      } else {
        this.deps.toast(`${options.refusal ?? 'Can\'t edit the drawing'}: ${result.reason}`);
      }
      return false;
    }
    if (options.select && result.line !== undefined) {
      drawing.keepSelection(result.line, since);
    }
    return true;
  }
}
