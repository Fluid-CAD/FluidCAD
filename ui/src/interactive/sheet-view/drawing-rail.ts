import type { EngineClient } from '../../engine-client';
import type { ObjectBuildWarning, SceneObjectRender } from '../../types';
import { SheetsPanel, type SheetRowAction } from '../../ui/sheets-panel';
import { TimelinePanel } from '../../ui/timeline-panel';
import type { RenameResult } from '../../api';
import { AnnotationRows } from './annotation-rows';
import { DrawingPayloads, type DrawingPayload, type DrawingRow, type SheetSummary } from './drawing-payload';

/** The types of a drawing's own rows, as a render names them, when no drawing came to tell them by. */
const DRAWING_ROW_TYPES: ReadonlySet<string> = new Set(['sheet', 'view', 'projected-view', 'dimension']);

export type DrawingRailEvents = {
  /** A sheet of the Sheets list was clicked. */
  onSheet?: (index: number) => void;
  /** A row of the timeline was clicked: a sheet's, a view's or an annotation's, by its id. The panel shows its statement itself. */
  onRow?: (rowId: string) => void;
  /** The pointer is over a row of the timeline (its id), or over none (null). */
  onRowHover?: (rowId: string | null) => void;
  /** What the server answered a rename from a row's menu. */
  onRenameAnswer?: (answer: RenameResult) => void;
  /** The column changed its width. */
  onWidthChange?: () => void;
  /** Remove of a row's menu: a sheet's, a view's or an annotation's, by its id. Absent: the menu has no Remove. */
  onRemove?: (rowId: string) => void;
  /** The Sheets list's "+"; `anchor` is the button. Absent: no button. */
  onSheetAdd?: (anchor: HTMLElement) => void;
  /** A choice of a sheet's menu in the Sheets list. Absent: no menu. */
  onSheetAction?: (action: SheetRowAction, sheet: SheetSummary, anchor: HTMLElement) => void;
};

/**
 * A drawing's left rail: the Sheets list over the timeline, in the column a
 * part's History or an assembly's Parts take.
 *
 * The timeline is the part's own component (`TimelinePanel`) listing
 * statements to find rather than steps of a build: each sheet a container
 * of its views, a click showing the statement in the code. The parts a
 * drawing draws are rendered with it (their rows come first in the render)
 * but are no rows of the drawing: only the sheets, the views and their
 * annotations are listed. An annotation — a dimension, and the kinds that
 * follow it — is listed under the view it measures, in the order written,
 * with what the sheet states for it after its name ("Length 80"); one
 * that names no view stays under its sheet.
 * A row that did not build is red as a feature's is, with the reason as its
 * tooltip — a dangling annotation among them — and its notices wear
 * the timeline's warning mark. A row's menu renames it and removes it; the
 * Sheets list adds, changes and deletes sheets ({@link DrawingRailEvents}).
 */
export class DrawingRail {
  readonly timeline: TimelinePanel;
  readonly sheets: SheetsPanel;
  /** The drawing's rows as last shown, by id: what a row of the timeline is read by. */
  private rows = new Map<string, DrawingRow>();

  constructor(container: HTMLElement, client: EngineClient, private readonly events: DrawingRailEvents = {}) {
    const none = () => undefined;
    this.timeline = new TimelinePanel(container, client, none, none, none, () => false, none, () => 0, none, {
      shapes: false,
      status: false,
      statements: true,
      title: 'Timeline',
      empty: 'No sheet yet — start with <code>sheet(\'A3\')</code>.',
    });
    this.timeline.onWidthChange = () => this.events.onWidthChange?.();
    // A click selects the row's view on the sheet; the panel then shows its statement.
    this.timeline.onFeatureIntercept = (row) => {
      if (row.id != null) {
        this.events.onRow?.(row.id);
      }
      return false;
    };
    this.timeline.rowDetail = row => (row.id == null ? null : this.detailOf(row.id));
    if (events.onRowHover) {
      this.timeline.onRowHover = row => events.onRowHover?.(row?.id ?? null);
    }
    if (events.onRenameAnswer) {
      this.timeline.onRenameAnswer = answer => events.onRenameAnswer?.(answer);
    }
    if (events.onRemove) {
      this.timeline.onRemoveFeature = (row) => {
        if (row.id != null) {
          events.onRemove?.(row.id);
        }
      };
    }
    this.sheets = new SheetsPanel({
      onSelect: index => this.events.onSheet?.(index),
      ...(events.onSheetAdd ? { onAdd: events.onSheetAdd } : {}),
      ...(events.onSheetAction ? { onAction: events.onSheetAction } : {}),
    });
    this.timeline.attachAbove(this.sheets.section);
  }

  /**
   * The rows of a drawing among a render's: the sheets, the views and the
   * annotations, in the render's order, without the parts they draw. Every
   * such row when the render came with no drawing to tell them apart by.
   *
   * As the timeline lists them: an annotation is a child of the view it
   * measures (the render has it under its sheet, beside the view), and a
   * row the drawing says did not build is one with its reason, whatever the
   * render's own row says. A row nothing changes of is the render's own.
   */
  static rowsOf(result: readonly SceneObjectRender[], drawing: DrawingPayload | null): SceneObjectRender[] {
    if (!drawing) {
      return result.filter(row => DRAWING_ROW_TYPES.has(String(row.type)));
    }
    const rows = new Map(drawing.rows.map(row => [row.id, row]));
    const listed: SceneObjectRender[] = [];
    for (const row of result) {
      const own = row.id == null ? undefined : rows.get(row.id);
      if (!own) {
        continue;
      }
      const view = AnnotationRows.viewOf(own);
      const parentId = view !== null && rows.has(view) ? view : row.parentId;
      const failed = own.status === 'error';
      const message = own.message ?? row.errorMessage;
      listed.push(parentId === row.parentId && (!failed || (row.hasError === true && row.errorMessage === message))
        ? row
        : { ...row, parentId, ...(failed ? { hasError: true, ...(message ? { errorMessage: message } : {}) } : {}) });
    }
    return listed;
  }

  /** What follows a row's name in the timeline: what the sheet states for an annotation. */
  private detailOf(rowId: string): string | null {
    const row = this.rows.get(rowId);
    const text = row ? AnnotationRows.textOf(row) : null;
    // A dimension named by its own value says it once.
    return text !== null && text !== row!.name ? text : null;
  }

  /**
   * Show a render: `result` its rows, `drawing` what it made (null for a
   * file that did not compile and has no render to keep), `sheet` the one
   * on screen.
   */
  update(result: readonly SceneObjectRender[], drawing: DrawingPayload | null, sheet: number, filePath: string | null): void {
    this.rows = new Map((drawing?.rows ?? []).map(row => [row.id, row]));
    const rows = DrawingRail.rowsOf(result, drawing);
    const warnings: ObjectBuildWarning[] = (drawing?.rows ?? []).flatMap(row =>
      row.warnings.map(message => ({ index: -1, id: row.id, name: row.name, message })));
    this.timeline.update(rows, rows.length - 1, null, {
      ...(filePath ? { filePath } : {}),
      warnings,
    });
    this.sheets.update(drawing ? DrawingPayloads.sheets(drawing) : [], sheet, drawing?.warnings ?? []);
  }

  /** The row drawn as picked, by its id; null for none. */
  setSelected(rowId: string | null): void {
    this.timeline.setPickedFeature(rowId);
  }

  dispose(): void {
    this.timeline.dispose();
  }
}
