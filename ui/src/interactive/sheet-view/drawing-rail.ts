import type { EngineClient } from '../../engine-client';
import type { ObjectBuildWarning, SceneObjectRender } from '../../types';
import { SheetsPanel, type SheetRowAction } from '../../ui/sheets-panel';
import { TimelinePanel } from '../../ui/timeline-panel';
import { DrawingPayloads, type DrawingPayload, type SheetSummary } from './drawing-payload';

/** The types of a drawing's own rows, as a render names them. */
const DRAWING_ROW_TYPES: ReadonlySet<string> = new Set(['sheet', 'view', 'projected-view']);

export type DrawingRailEvents = {
  /** A sheet of the Sheets list was clicked. */
  onSheet?: (index: number) => void;
  /** A row of the timeline was clicked: a sheet's or a view's, by its id. The panel shows its statement itself. */
  onRow?: (rowId: string) => void;
  /** The column changed its width. */
  onWidthChange?: () => void;
  /** Remove of a row's menu: a sheet's or a view's, by its id. Absent: the menu has no Remove. */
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
 * but are no rows of the drawing: only the sheets and the views are listed.
 * A row that did not build is red as a feature's is, and its notices wear
 * the timeline's warning mark. A row's menu renames it and removes it; the
 * Sheets list adds, changes and deletes sheets ({@link DrawingRailEvents}).
 */
export class DrawingRail {
  readonly timeline: TimelinePanel;
  readonly sheets: SheetsPanel;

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
   * The rows of a drawing among a render's: the sheets and the views, in
   * the render's order, without the parts they draw. Every row when the
   * render came with no drawing to tell them apart by.
   */
  static rowsOf(result: readonly SceneObjectRender[], drawing: DrawingPayload | null): SceneObjectRender[] {
    if (!drawing) {
      return result.filter(row => DRAWING_ROW_TYPES.has(String(row.type)));
    }
    const ids = new Set(drawing.rows.map(row => row.id));
    return result.filter(row => row.id != null && ids.has(row.id));
  }

  /**
   * Show a render: `result` its rows, `drawing` what it made (null for a
   * file that did not compile and has no render to keep), `sheet` the one
   * on screen.
   */
  update(result: readonly SceneObjectRender[], drawing: DrawingPayload | null, sheet: number, filePath: string | null): void {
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
