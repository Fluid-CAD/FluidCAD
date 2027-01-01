import type { DrawingRender, DrawingRow } from '../../../../lib/dist/rendering/drawing-scene';
import type { Sheet } from '../../../../lib/dist/io/drawing/sheet';
import { AnnotationRows } from './annotation-rows';

/**
 * One sheet of a drawing as the page an export writes (`svg`), or why it
 * could not be written (`error`): the server's `DrawingPage`.
 */
export type DrawingPage = { svg: string } | { error: string };

/**
 * A drawing file's render as `scene-rendered` carries it (`msg.drawing`,
 * the server's `SerializedDrawing`): the sheets as a display list, the rows
 * that made them, and each sheet written as a page.
 */
export type DrawingPayload = DrawingRender & { pages?: DrawingPage[] };

export type { DrawingRow, Sheet };

/** What a sheet is listed as: its name, its paper and standard ("A3 · ISO"), and how many views it holds. */
export type SheetSummary = {
  index: number;
  /** The sheet's row: what a rename or a jump to its code goes by. Null for a sheet no row tells of. */
  rowId: string | null;
  name: string;
  format: string;
  views: number;
  /** Rows of the sheet that did not build, its dangling annotations among them. */
  errors: number;
  /** Annotations of the sheet whose references name nothing to measure any more. */
  dangling: number;
  /** The named paper (null for a size given in millimetres), the standard and how it lies; absent when no row tells. */
  info?: { format: string | null; standard: string; orientation: string };
};

export class DrawingPayloads {
  /** The payload of a `scene-rendered` message, or null when it carries none that holds together. */
  static of(value: unknown): DrawingPayload | null {
    const drawing = value as Partial<DrawingPayload> | null | undefined;
    if (!drawing || typeof drawing !== 'object' || !Array.isArray(drawing.drawing?.sheets) || !Array.isArray(drawing.rows)) {
      return null;
    }
    return {
      name: typeof drawing.name === 'string' ? drawing.name : null,
      drawing: drawing.drawing,
      rows: drawing.rows,
      // The engine's count; the rows say as much for a render that came without one.
      dangling: typeof drawing.dangling === 'number' ? drawing.dangling : AnnotationRows.danglingCount(drawing.rows),
      cache: drawing.cache ?? { projections: 0, hits: 0 },
      warnings: Array.isArray(drawing.warnings) ? drawing.warnings.filter((warning): warning is string => typeof warning === 'string') : [],
      ...(Array.isArray(drawing.pages) ? { pages: drawing.pages } : {}),
    };
  }

  /** The drawing's sheets as the Sheets list shows them, in order. */
  static sheets(drawing: DrawingPayload): SheetSummary[] {
    return drawing.drawing.sheets.map((sheet, index) => {
      const row = drawing.rows.find(candidate => candidate.kind === 'sheet' && candidate.sheet === index);
      return {
        index,
        rowId: row?.id ?? null,
        name: sheet.name ?? row?.name ?? `Sheet ${index + 1}`,
        format: DrawingPayloads.formatOf(sheet, row),
        views: sheet.views.length,
        errors: drawing.rows.filter(candidate => candidate.sheet === index && candidate.status === 'error').length,
        dangling: AnnotationRows.danglingCount(drawing.rows, index),
        ...(row?.info ? { info: { format: row.info.format, standard: row.info.standard, orientation: row.info.orientation } } : {}),
      };
    });
  }

  /** "A3 · ISO", "B · ASME portrait", or "500 × 200 mm · ISO" for a size given in millimetres. */
  static formatOf(sheet: Sheet, row: DrawingRow | undefined): string {
    const info = row?.info;
    const size = `${DrawingPayloads.mm(sheet.size.width)} × ${DrawingPayloads.mm(sheet.size.height)} mm`;
    if (!info) {
      return size;
    }
    const paper = info.format ?? size;
    const standing = info.format !== null && info.orientation === 'portrait' ? ' portrait' : '';
    return `${paper} · ${info.standard.toUpperCase()}${standing}`;
  }

  private static mm(value: number): string {
    return String(Math.round(value * 10) / 10);
  }
}
