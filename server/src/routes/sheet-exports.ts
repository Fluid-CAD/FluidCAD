import type { DrawingRender, DrawingRow, SheetWriteOptions } from '../../../lib/dist/index.js';
import { SOLID_ONLY_OPTIONS } from './output-exports.ts';

/** One sheet of a drawing, as an export names it: `number` from 1. */
export type SheetRef = { number: number; name: string };

/** The formats a sheet is written in. */
export type SheetFormat = 'svg' | 'dxf';

/**
 * Writes one sheet of the drawing as an SVG page or, with `format: 'dxf'`,
 * as a DXF, by its place among the drawing's sheets: the engine that
 * rendered it (`FluidCadServer.writeDrawingSheet`). Null when it has no
 * such sheet to write.
 */
export type SheetWriter = (sheet: number, options: SheetWriteOptions) => string | null;

/** What a sheet export answers with: the file, or the refusal's status and body. */
export type SheetExportAnswer =
  | { ok: true; format: SheetFormat; fileName: string; data: string; warnings: string[]; info: { sheet: number; name: string; of: number } }
  | { ok: false; status: number; body: { error: string; sheets?: SheetRef[]; problems?: string[] } };

/**
 * `POST /api/export` when the file on screen is a `*.drawing.js`
 * (docs/tech-drawings-plan.md 5.3): the file's kind decides what `svg`
 * and `dxf` mean, and a drawing's is one of its sheets, written by the
 * engine (`SvgWriter.writeSheet`, `DxfWriter.writeSheet`) as the page
 * shows it — border, title block and every view at its place and scale,
 * in millimetres of paper.
 *
 * - `sheet` picks the sheet: its number from 1, or its name (a name made
 *   of digits that no sheet has is read as a number). It may be left out
 *   when the drawing has one sheet; a drawing with several answers a 400
 *   that lists them (`sheets`), as a flat pattern export lists a scene's
 *   parts. One file a request: a client that wants every sheet asks for
 *   each (the CLI and the MCP `export` tool do).
 * - `strict: true` fails the export (422, the problems in `problems`) when
 *   a row of the sheet did not build. Without it the sheet is written
 *   with the views that did, and each failure is a warning.
 * - `strokeWidth` is the width visible edges are stroked with, in
 *   millimetres on paper, in place of the sheet's own line widths: in a
 *   DXF, its layers' lineweights.
 * - `text`, for a DXF: `'text'` (the default) writes each text as a `TEXT`
 *   entity in the sheet's font, `'outlines'` as its letters' outlines,
 *   which need no font. An SVG's text is always outlines, and refuses it.
 * - What belongs to a model's view on a plane is refused with the reason:
 *   `plane`, `hiddenLines` and `tangentEdges` (the views are set in the
 *   drawing file), `margin` (a sheet is its paper), `shapeIds`, `assembly`
 *   and `configuration` (a view names its part and its configuration),
 *   `flat` and `output`, and the 3D formats' options.
 * - `step` and `stl` are refused: a drawing has no solid of its own.
 *
 * The file is `<file>.svg` (or `.dxf`), or `<file>-<n>.svg` for sheet n
 * of several.
 * Warnings — a row's error or notice, each under its row's name, and the
 * drawing's own (the font its text is set in is not on this machine) —
 * travel as every export's do; the sheet written comes back as the
 * output info (`{ sheet, name, of }`).
 */
export class SheetExports {
  /** The body fields that set a model's view on a plane: a drawing's views are set in its file. */
  private static readonly VIEW_FIELDS = ['plane', 'hiddenLines', 'tangentEdges'] as const;
  /** The body fields that pick what a model export writes: a drawing writes its sheets. */
  private static readonly MODEL_FIELDS = ['shapeIds', 'assembly', 'configuration', 'margin', ...SOLID_ONLY_OPTIONS] as const;

  /**
   * The answer to an export `body` for the rendered drawing `drawing`
   * (null when the drawing file has no render to export), whose file is
   * named `baseName` without its suffix and whose sheets `write` writes.
   */
  static answer(drawing: DrawingRender | null, body: Record<string, unknown>, baseName: string, write: SheetWriter): SheetExportAnswer {
    const refusal = SheetExports.refusalOf(body);
    if (refusal) {
      return { ok: false, status: 400, body: { error: refusal } };
    }
    if (!drawing) {
      return { ok: false, status: 404, body: { error: 'No active scene to export.' } };
    }
    const sheets = SheetExports.sheetsOf(drawing);
    if (sheets.length === 0) {
      return { ok: false, status: 422, body: { error: 'The drawing has no sheet to export: add one, e.g. sheet(\'A3\').' } };
    }
    const picked = SheetExports.pick(sheets, body.sheet);
    if (typeof picked === 'string') {
      return { ok: false, status: 400, body: { error: picked, sheets } };
    }
    const index = picked.number - 1;
    const rows = drawing.rows.filter((row) => row.sheet === index);
    const problems = rows.filter((row) => row.status === 'error').map((row) => SheetExports.said(row, row.message ?? 'did not build'));
    if (body.strict === true && problems.length > 0) {
      return {
        ok: false,
        status: 422,
        body: {
          error: `Sheet ${picked.number}${SheetExports.named(picked)} has ${problems.length === 1 ? 'a row that' : 'rows that'} did not build:${problems.length === 1 ? ` ${problems[0]}` : `\n${problems.join('\n')}`}`,
          problems,
        },
      };
    }
    const notices = rows.flatMap((row) => row.warnings.map((warning) => SheetExports.said(row, warning)));
    const format: SheetFormat = body.format === 'dxf' ? 'dxf' : 'svg';
    const stroke = typeof body.strokeWidth === 'number' ? { strokeWidth: body.strokeWidth } : {};
    let data: string | null;
    try {
      data = write(index, format === 'dxf'
        ? { format, ...stroke, ...(body.text === 'outlines' ? { text: 'outlines' as const } : {}) }
        : stroke);
    } catch (error) {
      return { ok: false, status: 422, body: { error: (error as Error)?.message ?? String(error) } };
    }
    if (data === null) {
      return { ok: false, status: 404, body: { error: 'No active scene to export.' } };
    }
    return {
      ok: true,
      format,
      fileName: sheets.length === 1 ? `${baseName}.${format}` : `${baseName}-${picked.number}.${format}`,
      data,
      warnings: [...problems, ...notices, ...drawing.warnings],
      info: { sheet: picked.number, name: picked.name, of: sheets.length },
    };
  }

  /** The drawing's sheets, numbered from 1 in the order they are written. */
  static sheetsOf(drawing: DrawingRender): SheetRef[] {
    return drawing.drawing.sheets.map((sheet, index) => ({ number: index + 1, name: sheet.name ?? `Sheet ${index + 1}` }));
  }

  /** What is wrong with the body whatever the drawing holds, or null. */
  private static refusalOf(body: Record<string, unknown>): string | null {
    const { format } = body;
    if (body.flat !== undefined || body.output !== undefined) {
      return 'A drawing file exports its sheets: a flat pattern or another output is exported from the part\'s or the assembly\'s own file.';
    }
    if (format === 'step' || format === 'stl') {
      return `A drawing file exports its sheets, as svg or dxf: ${String(format).toUpperCase()} is exported from the part's or the assembly's own file.`;
    }
    if (format !== 'svg' && format !== 'dxf') {
      return 'Invalid format. A drawing file exports its sheets as "svg" or "dxf".';
    }
    const takes = format === 'dxf' ? 'sheet, strict, text and strokeWidth' : 'sheet, strict and strokeWidth';
    const named = format === 'dxf' ? 'A DXF' : 'An SVG';
    const view = SheetExports.VIEW_FIELDS.filter((name) => body[name] !== undefined);
    if (view.length > 0) {
      return `${view.join(', ')} ${view.length === 1 ? 'does' : 'do'} not apply to a drawing file: its views are set in the file `
        + `(view(part, 'front').hiddenLines(false).tangentEdges('hidden')). ${named} of a drawing is one of its sheets: it takes ${takes}.`;
    }
    const model = SheetExports.MODEL_FIELDS.filter((name) => body[name] !== undefined);
    if (model.length > 0) {
      return `${model.join(', ')} ${model.length === 1 ? 'does' : 'do'} not apply to a drawing file: it exports its sheets, each as the page shows it. `
        + `${named} of a drawing takes ${takes}.`;
    }
    if (body.strict !== undefined && typeof body.strict !== 'boolean') {
      return 'strict must be a boolean.';
    }
    if (body.strokeWidth !== undefined && (typeof body.strokeWidth !== 'number' || !Number.isFinite(body.strokeWidth) || body.strokeWidth <= 0)) {
      return 'strokeWidth must be a number of millimetres greater than 0.';
    }
    if (body.text !== undefined) {
      if (format !== 'dxf') {
        return 'text applies to a DXF of a drawing ("text" or "outlines"): the text of a sheet\'s SVG is always its letters\' outlines.';
      }
      if (body.text !== 'text' && body.text !== 'outlines') {
        return 'text must be "text" (TEXT entities in the sheet\'s font, the default) or "outlines" (the letters\' outlines as curves).';
      }
    }
    if (body.saveAsPath !== undefined && typeof body.saveAsPath !== 'string') {
      return 'saveAsPath must be a string.';
    }
    return null;
  }

  /** The sheet `asked` picks, or what to say instead. */
  private static pick(sheets: SheetRef[], asked: unknown): SheetRef | string {
    const listed = sheets.map((sheet) => `${sheet.number} (${sheet.name})`).join(', ');
    if (asked === undefined || asked === null) {
      return sheets.length === 1
        ? sheets[0]
        : `The drawing has ${sheets.length} sheets and an export writes one: pass sheet, a number or a name — ${listed}.`;
    }
    if (typeof asked === 'string' && asked.trim() !== '') {
      const byName = sheets.find((sheet) => sheet.name === asked) ?? sheets.find((sheet) => sheet.name.toLowerCase() === asked.trim().toLowerCase());
      if (byName) {
        return byName;
      }
      if (!/^\d+$/.test(asked.trim())) {
        return `The drawing has no sheet named ${JSON.stringify(asked)}. Its sheets: ${listed}.`;
      }
    } else if (typeof asked !== 'number') {
      return 'sheet must be a sheet\'s number, from 1, or its name.';
    }
    const number = Number(asked);
    const byNumber = Number.isInteger(number) ? sheets[number - 1] : undefined;
    return byNumber ?? `The drawing has no sheet ${typeof asked === 'string' ? asked.trim() : asked}. Its sheets: ${listed}.`;
  }

  private static named(sheet: SheetRef): string {
    return sheet.name === `Sheet ${sheet.number}` ? '' : ` (${sheet.name})`;
  }

  /** What a row says, on one line under its name: a hint the engine put on a line of its own stays with its problem. */
  private static said(row: DrawingRow, text: string): string {
    return `${row.name}: ${text.replace(/\s*\n\s*/g, ' ')}`;
  }
}
