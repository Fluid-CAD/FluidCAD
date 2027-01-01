import type { EngineClient } from '../../engine-client';
import type { ObjectBuildWarning, SceneObjectRender } from '../../types';
import { SheetsPanel, type SheetRowAction } from '../../ui/sheets-panel';
import { TimelinePanel } from '../../ui/timeline-panel';
import type { RenameResult } from '../../api';
import { AnnotationRows } from './annotation-rows';
import { DrawingPayloads, type DrawingPayload, type DrawingRow, type SheetSummary } from './drawing-payload';

/** The types of a drawing's own rows, as a render names them, when no drawing came to tell them by. */
const DRAWING_ROW_TYPES: ReadonlySet<string> = new Set(['sheet', 'view', 'projected-view', 'section-view', 'detail-view', 'auxiliary-view', 'dimension', 'centerline', 'center-mark', 'note']);

/** Two links of a chain: a reference tied to the model again. */
const ICON_REATTACH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 15l6 -6"/><path d="M11 6l.463 -.536a5 5 0 0 1 7.071 7.072l-.534 .464"/><path d="M13 18l-.397 .534a5.068 5.068 0 0 1 -7.127 0a4.972 4.972 0 0 1 0 -7.071l.524 -.463"/></svg>';

/** A frame with its corners marked: what a view is cropped to. */
const ICON_CROP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 5v10a1 1 0 0 0 1 1h10"/><path d="M5 8h10a1 1 0 0 1 1 1v10"/></svg>';
/** A bar with its middle left out between two break lines. */
const ICON_BREAK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8h6l-2 4 2 4H3z"/><path d="M21 8h-6l2 4-2 4h6z"/></svg>';

/**
 * The unique type a dimension's row is listed under by what it measures, so
 * a diameter, a radius and an angle each wear their own icon
 * (`UNIQUE_TYPE_ICONS`); a length keeps the row's own.
 */
const DIMENSION_ROW_TYPES: Readonly<Record<string, string>> = {
  diameter: 'drawing-diameter',
  radius: 'drawing-radius',
  angle: 'drawing-angle',
};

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
  /** Re-attach of a dangling annotation's menu, by its row's id. Absent: the menu has none. */
  onReattach?: (rowId: string) => void;
  /** Crop or Break of a view's menu, by its row's id: the tool that draws the one or the other on the view. Absent: the menu has neither. */
  onTrim?: (tool: 'crop' | 'break', rowId: string) => void;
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
 * annotations are listed. An annotation — a dimension, a centerline, a
 * center mark, a note — is listed under the view it measures or marks, in
 * the order written, with what the sheet states for it after its name
 * ("Length 80", a note's first line); one that names no view stays under
 * its sheet. The centerlines and center marks a view draws by itself are no
 * statements and no rows: the view's properties switch them.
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
    if (events.onReattach || events.onTrim) {
      this.timeline.statementActions = (row) => {
        const own = row.id == null ? undefined : this.rows.get(row.id);
        if (!own) {
          return [];
        }
        // A dangling annotation is put right from its row: the tool asks for what its reference is to name now.
        if (events.onReattach && AnnotationRows.dangling(own)) {
          return [{ id: 'reattach', label: 'Re-attach', icon: ICON_REATTACH, run: () => events.onReattach?.(own.id) }];
        }
        // A view that built is cut down from its row: the tool draws what it keeps, or the strip it leaves out, on the sheet.
        if (events.onTrim && AnnotationRows.isView(own) && own.status === 'ok' && own.view != null) {
          return [
            { id: 'crop', label: own.crop ? 'Crop again' : 'Crop', icon: ICON_CROP, run: () => events.onTrim?.('crop', own.id) },
            { id: 'break', label: own.breaks?.length ? 'Add a break' : 'Break', icon: ICON_BREAK, run: () => events.onTrim?.('break', own.id) },
          ];
        }
        return [];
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
      // A kind of view the engine adds since is a row of the drawing all the same.
      return result.filter(row => DRAWING_ROW_TYPES.has(String(row.type)) || /-view$/.test(String(row.type)));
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
      const uniqueType = (own.dimension ? DIMENSION_ROW_TYPES[own.dimension.kind] : undefined) ?? row.uniqueType;
      listed.push(parentId === row.parentId && uniqueType === row.uniqueType && (!failed || (row.hasError === true && row.errorMessage === message))
        ? row
        : { ...row, parentId, ...(uniqueType !== undefined ? { uniqueType } : {}), ...(failed ? { hasError: true, ...(message ? { errorMessage: message } : {}) } : {}) });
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
