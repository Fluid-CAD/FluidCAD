// File operations.

import { engineFetch } from '../engine-transport/engine-transport';
import type { ExportRequestBody, ExportResult, ImportResult } from './common-types';
import { parseExportWarnings } from './common-types';
import { EXPORT_WARNINGS_HEADER, JSON_HEADERS } from './internal/http';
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
