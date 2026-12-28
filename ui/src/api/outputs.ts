// Outputs: the files the engine writes from a rendered scene, such as a sheet
// metal part's flat pattern (docs/workspace-panels-plan.md §2.7).

import { engineFetch } from '../engine-transport/engine-transport';
import type { ExportResult } from './common-types';
import { parseExportWarnings } from './common-types';
import { EXPORT_WARNINGS_HEADER, JSON_HEADERS } from './internal/http';
import type { FeatureScalarParam } from './custom-features';

/** The kinds of scene an output writes from. */
export type OutputScene = 'part' | 'assembly';

/**
 * A layer table option of an output, as `GET /api/outputs` lists it: the
 * default rows, each with what the table calls its kind of line, and the
 * line types a row can take. A request sets it as changes to the rows by
 * kind (`{ "bend-up": { "color": 5 } }`), which the server lays over the
 * table the project saved, cell by cell.
 */
export type OutputLayerTableOption = {
  type: 'layer-table';
  label: string;
  description?: string;
  rows: { kind: string; name: string; color: number; lineType: string; export: boolean; label: string }[];
  lineTypes: string[];
  /** The formats it applies to, when not all. */
  formats?: string[];
};

/** A typed-in option of an output: a value as a feature declares one, and the formats it applies to when not all. */
export type OutputValueOption = FeatureScalarParam & { formats?: string[] };

export type OutputOption = OutputValueOption | OutputLayerTableOption;

/**
 * An output as `GET /api/outputs` lists it (the engine's `OutputSnapshot`):
 * what the Export dialog offers under each format it writes, with a form of
 * its options. `from` is the provider it writes from, absent for one that
 * writes from its input alone; `input` says it takes the data a workspace
 * hands it; `options` are in the order a dialog lists them.
 */
export type OutputSnapshot = {
  id: string;
  title: string;
  description?: string;
  formats: string[];
  from?: string;
  /** `true` for an output that takes the data a request hands it (`outputs.open { id, input }`). */
  input?: true;
  options: Record<string, OutputOption>;
  scenes: OutputScene[];
  /** The package that registers it (`@acme/nest`); absent for FluidCAD's own. */
  package?: string;
};

/**
 * The body of an output export (`POST /api/export`): which output, the
 * format, its arguments and options by name, which the engine checks, and
 * the data a workspace handed an output that takes input (`input`, plain
 * JSON of at most 1 MiB). An option left out is the output's default; a
 * layer table is sent as changes, laid over the project's saved table.
 */
export type OutputExportRequestBody = {
  output: string;
  format: string;
  args?: Record<string, unknown>;
  options?: Record<string, unknown>;
  input?: unknown;
};

/**
 * What an output export answers: the file and what the server had to say
 * about it, the name the server gave it (null when it sent none), and what
 * the output says about what it wrote (`info`: the part a flat pattern
 * unfolded, `{ part }`).
 */
export type OutputExportResult = ExportResult & { fileName: string | null; info: Record<string, unknown> };

/** The response header an output export's `info` travels in: a URI-encoded JSON object. */
const OUTPUT_INFO_HEADER = 'X-FluidCAD-Output-Info';

/**
 * Every output the engine writes (`GET /api/outputs`), the same whatever the
 * scene. Empty for an engine that predates outputs, whose server still
 * writes the flat pattern; null when the server cannot say (out of reach, or
 * a server without the route).
 */
export async function listOutputs(): Promise<OutputSnapshot[] | null> {
  try {
    const res = await engineFetch('api/outputs');
    if (!res.ok) {
      return null;
    }
    const body = await res.json().catch(() => null);
    return Array.isArray(body?.outputs) ? body.outputs : null;
  } catch {
    return null;
  }
}

/** One file of an output, written from the scene on screen; throws with the server's reason. */
export async function exportOutput(body: OutputExportRequestBody): Promise<OutputExportResult> {
  const res = await engineFetch('api/export', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || 'Export failed');
  }
  const disposition = res.headers.get('Content-Disposition') ?? '';
  return {
    blob: await res.blob(),
    warnings: parseExportWarnings(res.headers.get(EXPORT_WARNINGS_HEADER)),
    fileName: /filename="([^"]+)"/.exec(disposition)?.[1] ?? null,
    info: parseOutputInfo(res.headers.get(OUTPUT_INFO_HEADER)),
  };
}

/** What an output said about its file; nothing when the header is absent or is not the object it should be. */
export function parseOutputInfo(header: string | null): Record<string, unknown> {
  if (!header) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(header));
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/**
 * The Part tool: append an empty `part('Part N', () => {})` statement to the
 * current part file — the server allocates the name past every part already
 * in the file.
 */
export async function createNewPart(): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/part/new', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({}) });
    const parsed = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: parsed?.reason ?? parsed?.error ?? `Request failed (${res.status})` };
    }
    return parsed ?? { success: false, reason: 'Empty server response' };
  } catch {
    return { success: false, reason: 'Could not reach the FluidCAD server' };
  }
}
