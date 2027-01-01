import type { SceneObjectRender, SourceLocation } from '../../types';
import type { WorkspaceHandle } from '../../workspace/workspace';
import type { WorkspaceHost } from '../../workspace/workspace-host';
import { AnnotationRows } from './annotation-rows';
import { DrawingPayloads, type DrawingPayload, type DrawingRow, type SheetSummary } from './drawing-payload';
import type { DrawingRail } from './drawing-rail';
import { SHEET_WORKSPACE, type SheetWorkspace } from './sheet-workspace';

/** What {@link DrawingMode} needs of the page. */
export type DrawingModeDeps = {
  /** The workspace host: the sheet workspace is held open as a document's is, by the drawing on screen. */
  host: Pick<WorkspaceHost, 'openForDocument' | 'leaveDocument' | 'documentPath'>;
  /** The registered sheet workspace ({@link SHEET_WORKSPACE}). */
  workspace: WorkspaceHandle<SheetWorkspace>;
  /** The drawing's rail while it is the one mounted, else null. */
  rail(): DrawingRail | null;
  /** Show a statement in the code, without opening a closed editor. */
  gotoSource(location: SourceLocation): void;
  /**
   * What is on screen changed — a render, another sheet, another row
   * picked: whoever shows the picked row's properties or holds a tool reads
   * it again.
   */
  changed?(): void;
};

/** A drawing on screen, as an export asks about it. */
export type DrawingOnScreen = {
  absPath: string;
  sheets: SheetSummary[];
  /** The sheet the pane shows, as its place among the sheets. */
  current: number;
};

/** What is kept of a drawing file while the page lives: the sheet it was left on, and the row picked in it. */
type DrawingMemory = {
  sheet: number;
  /** The picked row, by its place among the drawing's rows and its kind: ids are minted anew with every render. */
  picked: { place: number; kind: string } | null;
  /**
   * The line of the statement to pick in the render that comes: an edit's
   * answer names the statement it wrote ({@link DrawingMode.keepSelection}).
   */
  pendingLine?: number;
};

/**
 * The page's side of a drawing file on screen (`sceneKind: 'drawing'`): it
 * holds the sheet workspace open in the model's place, feeds the rail and
 * the pane each render, and keeps the two in step — the sheet shown, and
 * the one row picked in both (a click on a view picks its row and shows its
 * statement; a click on a row picks its view, on whichever sheet it is).
 *
 * The sheet a drawing was left on and its picked row are kept per file
 * while the page lives, so going to a part's tab and back finds the drawing
 * as it was; the pane keeps each sheet's pan and zoom the same way.
 *
 * A render with no drawing (the file does not compile and the server has no
 * good render to send again) keeps what is on screen when it is of the same
 * file: the last good sheet stays, and the error is told where every
 * scene's is.
 */
export class DrawingMode {
  private shown: { absPath: string; drawing: DrawingPayload | null; result: readonly SceneObjectRender[] } | null = null;
  /** The file the sheet workspace was opened for; null while this holds none. */
  private held: string | null = null;
  private readonly memory = new Map<string, DrawingMemory>();
  private renderCount = 0;

  constructor(private readonly deps: DrawingModeDeps) {}

  /** How many renders of a drawing were shown so far: what {@link keepSelection} tells an answer's render by. */
  get renders(): number {
    return this.renderCount;
  }

  /** The file of the drawing on screen; null when none is. */
  get absPath(): string | null {
    return this.shown?.absPath ?? null;
  }

  /** The rows of the drawing on screen; none when it has no render. */
  get rows(): readonly DrawingRow[] {
    return this.shown?.drawing?.rows ?? [];
  }

  /** A row of the drawing on screen by its id. */
  row(rowId: string): DrawingRow | null {
    return this.rows.find(row => row.id === rowId) ?? null;
  }

  /**
   * The file of the part a view draws, by the part's name (a view's
   * `properties.model`): the parts a drawing draws are rendered with it, and
   * their rows say where they are written. Null for a name no part of the
   * render has.
   */
  partFile(name: string): string | null {
    const part = this.shown?.result.find(row => row.type === 'part' && row.name === name);
    return part?.sourceLocation?.filePath ?? null;
  }

  /**
   * The references a row's statement is written with, as the render states
   * them (`front.feature('Bore').internalFaces()`): a dimension's, a
   * centerline's or a center mark's one or two, a note's leader. None for a
   * row that has none, or whose render does not say.
   */
  statedReferences(rowId: string): string[] {
    const stated = this.shown?.result.find(row => row.id === rowId)?.object as { references?: unknown; leader?: unknown } | undefined;
    const references = Array.isArray(stated?.references) ? stated.references : typeof stated?.leader === 'string' ? [stated.leader] : [];
    return references.filter((reference): reference is string => typeof reference === 'string');
  }

  /** The row picked, in the render on screen; null for none. */
  get picked(): DrawingRow | null {
    return this.pickedRow();
  }

  /** The row of the sheet the pane shows; null with no sheet, or one no row tells of. */
  get sheetRow(): DrawingRow | null {
    const shown = this.shown;
    if (!shown?.drawing) {
      return null;
    }
    const sheet = this.sheetOf(shown.absPath, shown.drawing);
    return shown.drawing.rows.find(row => row.kind === 'sheet' && row.sheet === sheet) ?? null;
  }

  /** The views of the sheet the pane shows, as their rows. */
  get sheetViews(): DrawingRow[] {
    const sheet = this.sheetRow?.sheet;
    return sheet === undefined ? [] : this.rows.filter(row => AnnotationRows.isView(row) && row.sheet === sheet);
  }

  /** The annotations of the sheet the pane shows whose references name nothing to measure any more, as their rows. */
  get sheetDangling(): DrawingRow[] {
    const sheet = this.sheetRow?.sheet;
    return sheet === undefined ? [] : this.rows.filter(row => row.sheet === sheet && AnnotationRows.dangling(row));
  }

  /**
   * Pick the row whose statement is at `line` once the edit that put it
   * there is rendered: `since` is {@link renders} as it was when the edit
   * was sent. Row ids are minted anew by every render, and an edit's answer
   * names its statement by the line it ends up on, which is the row's
   * `sourceLocation.line` in the render that follows. When that render is
   * already on screen the row is picked at once; else with the next one.
   * Its sheet becomes the one shown.
   */
  keepSelection(line: number, since: number): void {
    const shown = this.shown;
    if (!shown) {
      return;
    }
    const memory = this.remember(shown.absPath);
    if (this.renderCount > since && shown.drawing) {
      if (this.pickLine(shown.drawing, memory, line)) {
        this.draw();
      }
      return;
    }
    memory.pendingLine = line;
  }

  /** Point `memory` at the row of `drawing` whose statement is at `line`; false when no row is. */
  private pickLine(drawing: DrawingPayload, memory: DrawingMemory, line: number): boolean {
    const place = drawing.rows.findIndex(row => row.sourceLocation?.line === line);
    if (place < 0) {
      return false;
    }
    const row = drawing.rows[place];
    memory.picked = { place, kind: row.kind };
    memory.sheet = row.sheet;
    return true;
  }

  /** Whether a drawing is the scene on screen. */
  get active(): boolean {
    return this.shown !== null;
  }

  /** The drawing on screen, for an export of its sheets; null when none is, or it has no render. */
  get onScreen(): DrawingOnScreen | null {
    if (!this.shown?.drawing) {
      return null;
    }
    return {
      absPath: this.shown.absPath,
      sheets: DrawingPayloads.sheets(this.shown.drawing),
      current: this.sheetOf(this.shown.absPath, this.shown.drawing),
    };
  }

  /**
   * A drawing file rendered: `payload` is the message's `drawing` (absent
   * for a file that did not compile and has no render), `result` its rows.
   * Call after the drawing's rail is mounted and the scene's kind is the
   * page's to read.
   */
  render(absPath: string, payload: unknown, result: readonly SceneObjectRender[]): void {
    const drawing = DrawingPayloads.of(payload);
    if (!drawing && this.shown?.absPath === absPath && this.shown.drawing) {
      // Nothing new to show: the last good render of this file stays.
      this.hold(absPath);
      this.deps.rail()?.update(this.shown.result, this.shown.drawing, this.sheetOf(absPath, this.shown.drawing), absPath);
      this.deps.rail()?.setSelected(this.pickedId());
      return;
    }
    this.shown = { absPath, drawing, result };
    if (drawing) {
      this.renderCount++;
      const memory = this.remember(absPath);
      if (memory.pendingLine !== undefined) {
        this.pickLine(drawing, memory, memory.pendingLine);
        delete memory.pendingLine;
      }
    }
    this.draw();
    this.hold(absPath);
  }

  /** Another kind of scene is on screen, or none: the sheet workspace goes, and the model is back in its place. */
  leave(): void {
    const was = this.shown !== null;
    this.shown = null;
    if (was) {
      this.deps.changed?.();
    }
    if (this.held !== null) {
      if (this.deps.host.documentPath === this.held) {
        this.deps.host.leaveDocument();
      }
      this.held = null;
    }
  }

  /**
   * A document's tab that took the model's place (an `.html` page) was
   * left with the drawing still the scene: its sheet is back.
   */
  resume(): void {
    if (this.shown) {
      this.hold(this.shown.absPath);
    }
  }

  /** The rail was mounted anew while the drawing is on screen: list it again. */
  railChanged(): void {
    if (this.shown) {
      this.draw();
    }
  }

  /** Show another sheet of the drawing on screen. */
  showSheet(index: number): void {
    const shown = this.shown;
    if (!shown?.drawing || index < 0 || index >= shown.drawing.drawing.sheets.length) {
      return;
    }
    const memory = this.remember(shown.absPath);
    if (memory.sheet === index) {
      return;
    }
    memory.sheet = index;
    // A row picked on the sheet left is not on this one.
    const picked = this.pickedRow();
    if (picked && picked.sheet !== index) {
      memory.picked = null;
    }
    this.draw();
  }

  /** A row of the timeline was clicked: it is the picked one, and its sheet the one shown. */
  pickRow(rowId: string): void {
    this.pick(rowId, false);
  }

  /**
   * A row of the timeline is pointed at (null: none is): what it stands for
   * on the sheet shown is lit, a view or an annotation. Nothing is picked.
   */
  hoverRow(rowId: string | null): void {
    const row = rowId === null ? null : this.row(rowId);
    const on = row && row.kind !== 'sheet' && row.sheet === this.sheetRow?.sheet ? row.id : null;
    this.deps.workspace.instance.pane.setHighlighted(on);
  }

  /** Pick the first dangling annotation of the sheet shown, and show its statement: the one to put right. */
  pickDangling(): void {
    const [first] = this.sheetDangling;
    if (first) {
      this.pick(first.id, true);
    }
  }

  /** A view or an annotation was clicked on the sheet (null: the paper, or beside it): its row is picked and its statement shown. */
  pickView(viewId: string | null): void {
    this.pick(viewId, true);
  }

  private pick(rowId: string | null, reveal: boolean): void {
    const shown = this.shown;
    if (!shown?.drawing) {
      return;
    }
    const memory = this.remember(shown.absPath);
    const place = rowId === null ? -1 : shown.drawing.rows.findIndex(row => row.id === rowId);
    const row = place < 0 ? null : shown.drawing.rows[place];
    memory.picked = row ? { place, kind: row.kind } : null;
    if (row && row.sheet !== memory.sheet) {
      memory.sheet = row.sheet;
      this.draw();
    } else {
      this.mark();
    }
    if (reveal && row?.sourceLocation) {
      this.deps.gotoSource(row.sourceLocation);
    }
  }

  /** Hold the sheet workspace open for `absPath`, unless another document's page has the model's place. */
  private hold(absPath: string): void {
    const other = this.deps.host.documentPath;
    if (other !== null && other !== this.held) {
      return;
    }
    this.held = absPath;
    this.deps.host.openForDocument({ workspace: SHEET_WORKSPACE.id, subject: 'none' }, absPath);
  }

  /** Feed the rail and the pane what is on screen. */
  private draw(): void {
    const shown = this.shown;
    if (!shown) {
      return;
    }
    const { absPath, drawing, result } = shown;
    const sheet = drawing ? this.sheetOf(absPath, drawing) : 0;
    this.deps.rail()?.update(result, drawing, sheet, absPath);
    const instance = this.deps.workspace.instance;
    if (!drawing) {
      instance.show(null, '', 'This drawing has no render to show yet.');
    } else if (drawing.drawing.sheets.length === 0) {
      instance.show(null, drawing.name ?? '', 'This drawing has no sheet yet. Add one in its code: sheet(\'A3\').');
    } else {
      const summary = DrawingPayloads.sheets(drawing)[sheet];
      const count = drawing.drawing.sheets.length;
      const caption = `${summary.name} — ${summary.format}${count > 1 ? ` · sheet ${sheet + 1} of ${count}` : ''}`;
      const projection = drawing.rows.find(row => row.kind === 'sheet' && row.sheet === sheet)?.info?.projection;
      const dangling = drawing.rows.filter(row => row.sheet === sheet && AnnotationRows.dangling(row));
      instance.show({
        key: `${absPath}#${sheet}`,
        sheet: drawing.drawing.sheets[sheet],
        page: drawing.pages?.[sheet],
        rows: drawing.rows,
        ...(projection ? { projection } : {}),
      }, caption, '', dangling.length === 0 ? null : {
        text: AnnotationRows.danglingLabel(dangling),
        title: `${dangling.map(row => `${row.name}: ${row.message ?? 'its reference names nothing to measure'}`).join('\n')}\n\nClick to show the first in the code.`,
      });
    }
    this.mark();
  }

  /** Draw the picked row as picked, in the rail and on the sheet. */
  private mark(): void {
    const row = this.pickedRow();
    this.deps.rail()?.setSelected(row?.id ?? null);
    this.deps.workspace.instance.pane.setSelected(row && row.kind !== 'sheet' ? row.id : null);
    this.deps.changed?.();
  }

  private pickedId(): string | null {
    return this.pickedRow()?.id ?? null;
  }

  /** The row the file's memory names, in the render on screen; null when it names none, or none that is still there. */
  private pickedRow(): DrawingRow | null {
    const shown = this.shown;
    const picked = shown ? this.memory.get(shown.absPath)?.picked : null;
    if (!shown?.drawing || !picked) {
      return null;
    }
    const row = shown.drawing.rows[picked.place];
    return row && row.kind === picked.kind ? row : null;
  }

  /** The sheet of `drawing` its file was left on, within the sheets it has now. */
  private sheetOf(absPath: string, drawing: DrawingPayload): number {
    const memory = this.remember(absPath);
    memory.sheet = Math.max(0, Math.min(memory.sheet, drawing.drawing.sheets.length - 1));
    return memory.sheet;
  }

  private remember(absPath: string): DrawingMemory {
    let memory = this.memory.get(absPath);
    if (!memory) {
      memory = { sheet: 0, picked: null };
      this.memory.set(absPath, memory);
    }
    return memory;
  }
}
