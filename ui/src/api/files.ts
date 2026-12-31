// File operations.

import { engineFetch } from '../engine-transport/engine-transport';
import type { ExportRequestBody, ExportResult, ImportResult } from './common-types';
import { parseExportWarnings } from './common-types';
import { EXPORT_WARNINGS_HEADER, JSON_HEADERS } from './internal/http';
import { parseOutputInfo } from './outputs';
import { currentActivePart } from './internal/apply-feature-request';

export async function importFile(fileName: string, data: string): Promise<ImportResult> {
  // The timeline's active part rides along as it does on an apply: the
  // load() the import writes lands in that part's body.
  const part = currentActivePart();
  // A failed import carries the engine's message in the error body; only a
  // request that never reached the server is a network error.
  try {
    const res = await engineFetch('api/import-file', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(part ? { fileName, data, part } : { fileName, data }),
    });
    const body = (await res.json().catch(() => null)) as ImportResult | null;
    if (!res.ok || !body) {
      return { success: false, error: body?.error ?? `Request failed (${res.status})` };
    }
    return body;
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error' };
  }
}

/**
 * The body of `POST /api/export` while a drawing file is the scene: one of
 * its sheets as an SVG page or a DXF. `sheet` is its number from 1 or its name, and
 * may be left out for a drawing of one sheet; `strict` refuses a sheet with
 * a row that did not build; `strokeWidth` is the width visible edges are
 * drawn with, in millimetres of paper, in place of the sheet's own widths.
 * `format: 'dxf'` writes the sheet as a DXF, and `text` says how its text
 * goes there: as `'text'` in the sheet's font, or as the letters' `'outlines'`.
 */
export type SheetExportBody = { format: 'svg' | 'dxf'; sheet?: number | string; strict?: boolean; strokeWidth?: number; text?: 'text' | 'outlines' };

/** One sheet of a drawing, as an export names it: `number` from 1. */
export type SheetRef = { number: number; name: string };

/**
 * What a sheet export answered: the file, with the sheet it is (`info`,
 * from `X-FluidCAD-Output-Info`) and the server's notes; or the refusal —
 * `sheets` when the request has to say which sheet (a 400 that lists them),
 * `problems` when `strict` found rows that did not build (a 422).
 */
export type SheetExportAnswer =
  | { ok: true; blob: Blob; fileName: string | null; warnings: string[]; info: { sheet?: number; name?: string; of?: number } }
  | { ok: false; status: number; error: string; sheets?: SheetRef[]; problems?: string[] };

/** Export one sheet of the drawing on screen. A refusal is answered, not thrown; only a request that never reached the engine throws. */
export async function exportSheet(body: SheetExportBody): Promise<SheetExportAnswer> {
  const res = await engineFetch('api/export', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });
  if (!res.ok) {
    const refusal = (await res.json().catch(() => null)) as { error?: unknown; sheets?: unknown; problems?: unknown } | null;
    const sheets = Array.isArray(refusal?.sheets)
      ? refusal.sheets.filter((sheet): sheet is SheetRef => typeof sheet?.number === 'number' && typeof sheet?.name === 'string')
      : undefined;
    const problems = Array.isArray(refusal?.problems)
      ? refusal.problems.filter((problem): problem is string => typeof problem === 'string')
      : undefined;
    return {
      ok: false,
      status: res.status,
      error: typeof refusal?.error === 'string' ? refusal.error : 'Export failed',
      ...(sheets ? { sheets } : {}),
      ...(problems ? { problems } : {}),
    };
  }
  const info = parseOutputInfo(res.headers.get('X-FluidCAD-Output-Info'));
  return {
    ok: true,
    blob: await res.blob(),
    fileName: /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? null,
    warnings: parseExportWarnings(res.headers.get(EXPORT_WARNINGS_HEADER)),
    info: {
      ...(typeof info.sheet === 'number' ? { sheet: info.sheet } : {}),
      ...(typeof info.name === 'string' ? { name: info.name } : {}),
      ...(typeof info.of === 'number' ? { of: info.of } : {}),
    },
  };
}

export async function exportShapes(body: ExportRequestBody): Promise<ExportResult> {
  const res = await engineFetch('api/export', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Export failed');
  }
  return { blob: await res.blob(), warnings: parseExportWarnings(res.headers.get(EXPORT_WARNINGS_HEADER)) };
}
