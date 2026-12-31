// Engine-control tools — wrappers around existing FluidCAD REST routes that
// let the agent recompute, rollback, set breakpoints, and import/export
// geometry. All project resolution and HTTP-error mapping is shared with
// the inspection tools.

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { callWithClient, resolveClient, type ProjectArg } from './inspection.ts';
import { callError } from '../client.ts';
import { err, ok, type ToolResult } from '../types.ts';
import type { ObjectBuildError, RenderChanges } from './source.ts';
import type { PackageContents } from '../../../server/dist/packages/package-manifest.js';
import type { PackJsonResponse } from '../../../server/dist/routes/pack.js';
import type { PackWarning } from '../../../server/dist/packages/package-builder.js';

/**
 * Shared shape of the scene-mutating routes: the render ran, but individual
 * features may still have failed to build. `state` mirrors `RenderOutcome`
 * so the agent checks the same field on every tool that changes the scene.
 * Both fields are absent on servers older than the build-error report.
 */
type RenderReport = {
  state?: 'rendered' | 'build-error';
  objectErrors?: ObjectBuildError[];
  /** A connected viewer has this render on screen — see `RenderOutcome.uiApplied`. */
  uiApplied?: boolean;
};

// ---------------------------------------------------------------------------
// recompute
// ---------------------------------------------------------------------------

export type RecomputeInput = ProjectArg & {
  /** Ask for `changes` (default true); false skips the summary on a huge model. */
  includeChanges?: boolean;
  /**
   * A `configurations()` row to switch the session to first (what
   * select_configuration does), `'Default'` for the literals.
   */
  configuration?: string;
};
/** `changes`: every object rebuilt (a recompute caches nothing), with bounds before and after. */
export type RecomputeOutput = { success: boolean; changes?: RenderChanges } & RenderReport;

export async function recompute(input: RecomputeInput): Promise<ToolResult<RecomputeOutput>> {
  const configuration = validateConfiguration(input?.configuration);
  if (configuration.ok === false) {
    return configuration as ToolResult<RecomputeOutput>;
  }
  if (configuration.data !== undefined) {
    const selected = await selectConfiguration({ ...input, name: configuration.data });
    if (selected.ok === false) {
      return selected as ToolResult<RecomputeOutput>;
    }
  }
  const body = { awaitUi: true, ...(input?.includeChanges === false ? {} : { changes: true }) };
  return callWithClient(input, (client) => client.postJson<RecomputeOutput>('/api/recompute', body));
}

// ---------------------------------------------------------------------------
// select_configuration
// ---------------------------------------------------------------------------

/** The `configurations()` table as the server's last render declared it. */
export type ConfigurationsSummary = {
  active: string;
  names: string[];
  rows: Record<string, Record<string, unknown>>;
  modified: boolean;
};

export type SelectConfigurationInput = ProjectArg & { name: string };
export type SelectConfigurationOutput = { success: boolean; configurations?: ConfigurationsSummary };

/**
 * `configuration` as a tool argument: absent, or a non-empty row name.
 */
function validateConfiguration(value: unknown): ToolResult<string | undefined> {
  if (value === undefined) {
    return ok(undefined);
  }
  if (typeof value !== 'string' || value.trim() === '') {
    return err('invalid-input', '`configuration` must be a non-empty string — a configurations() row name, or "Default".');
  }
  return ok(value);
}

/**
 * Switch the session to a `configurations()` row — what the Parameters
 * panel's dropdown does: the row's values show, the session's tweaks go,
 * and the choice is remembered for the file. A name the model does not
 * declare is refused with the declared names (the server alone would fall
 * back to Default).
 */
export async function selectConfiguration(
  input: SelectConfigurationInput,
): Promise<ToolResult<SelectConfigurationOutput>> {
  if (typeof input?.name !== 'string' || input.name.trim() === '') {
    return err('invalid-input', '`name` is required — a configurations() row name, or "Default".');
  }
  const name = input.name;
  const table = await callWithClient(input, (client) => client.getJson<ConfigurationsSummary>('/api/configurations'));
  if (table.ok === false) {
    return table as ToolResult<SelectConfigurationOutput>;
  }
  const names = Array.isArray(table.data?.names) ? table.data.names : [];
  if (name !== 'Default' && !names.includes(name)) {
    return err(
      'unknown-configuration',
      names.length > 0
        ? `Unknown configuration '${name}'. Declared: ${names.map((n) => `'${n}'`).join(', ')} (and Default).`
        : `Unknown configuration '${name}': the model declares no configurations() table (only Default).`,
      { names },
    );
  }
  return callWithClient(input, (client) =>
    client.postJson<SelectConfigurationOutput>('/api/configurations/select', { name }),
  );
}

// ---------------------------------------------------------------------------
// rollback_to
// ---------------------------------------------------------------------------

export type RollbackToInput = ProjectArg & { index: number };
export type RollbackToOutput = { success: boolean } & RenderReport;

export async function rollbackTo(input: RollbackToInput): Promise<ToolResult<RollbackToOutput>> {
  if (typeof input?.index !== 'number' || !Number.isInteger(input.index) || input.index < 0) {
    return err('invalid-input', '`index` is required and must be a non-negative integer.');
  }
  const { index } = input;
  return callWithClient(input, (client) =>
    client.postJson<RollbackToOutput>('/api/rollback', { index }),
  );
}

// ---------------------------------------------------------------------------
// add_breakpoint
// ---------------------------------------------------------------------------

export type AddBreakpointInput = ProjectArg & { file: string; line: number };
export type AddBreakpointOutput = { success: boolean };

export async function addBreakpoint(
  input: AddBreakpointInput,
): Promise<ToolResult<AddBreakpointOutput>> {
  if (!input?.file || typeof input.file !== 'string') {
    return err('invalid-input', '`file` is required and must be a non-empty string.');
  }
  if (typeof input?.line !== 'number' || !Number.isInteger(input.line) || input.line < 0) {
    return err('invalid-input', '`line` is required and must be a non-negative integer.');
  }
  const sourceLocation = { filePath: input.file, line: input.line };
  return callWithClient(input, (client) =>
    client.postJson<AddBreakpointOutput>('/api/add-breakpoint', { sourceLocation }),
  );
}

// ---------------------------------------------------------------------------
// clear_breakpoints
// ---------------------------------------------------------------------------

export type ClearBreakpointsInput = ProjectArg;
export type ClearBreakpointsOutput = { success: boolean };

export async function clearBreakpoints(
  input: ClearBreakpointsInput,
): Promise<ToolResult<ClearBreakpointsOutput>> {
  return callWithClient(input, (client) =>
    client.postJson<ClearBreakpointsOutput>('/api/clear-breakpoints', {}),
  );
}

// ---------------------------------------------------------------------------
// import_step
// ---------------------------------------------------------------------------

export type ImportStepInput = ProjectArg & { path: string };
export type ImportStepOutput = {
  success: boolean;
  fileName: string;
  /** Solids the file produced (absent from older servers). */
  solidCount?: number;
  /** Solids, surfaces and curves the file produced (absent from older engines). */
  contents?: { solids: number; surfaces: number; curves: number };
  /** Unit names the STEP file declared; the cache is always mm (absent from older servers). */
  sourceUnits?: { length: string[]; angle: string[] };
};

export async function importStep(input: ImportStepInput): Promise<ToolResult<ImportStepOutput>> {
  if (!input?.path || typeof input.path !== 'string') {
    return err('invalid-input', '`path` is required and must be a non-empty string.');
  }
  const absPath = path.resolve(input.path);
  let bytes: Buffer;
  try {
    bytes = await fsp.readFile(absPath);
  } catch (e: any) {
    if (e?.code === 'ENOENT') {
      return err('invalid-input', `File not found: ${input.path}`);
    }
    return err('internal', e?.message ?? String(e));
  }
  const fileName = path.basename(absPath);
  const data = bytes.toString('base64');
  return callWithClient(input, (client) =>
    client.postJson<ImportStepOutput>('/api/import-file', { fileName, data }),
  );
}

// ---------------------------------------------------------------------------
// export
// ---------------------------------------------------------------------------

export type ExportFormat = 'step' | 'stl' | 'dxf' | 'svg';
export type ExportResolution = 'coarse' | 'medium' | 'fine';
export type ExportScaleTo = 'mm' | 'document';

/**
 * The standard planes a drawing (`format: "dxf"` or `"svg"`) is made on: six planes,
 * each under its view name and its axis name. The model is seen from the
 * side the plane's normal points to — `top` / `xy` looks down the Z axis,
 * `front` / `xz` from the −Y side, `right` / `yz` from the +X side.
 */
export const EXPORT_PLANES = [
  'top', 'bottom', 'front', 'back', 'right', 'left',
  'xy', '-xy', 'xz', '-xz', 'yz', '-yz',
] as const;
export type ExportPlane = typeof EXPORT_PLANES[number];

/** The formats that draw the model's view on a plane instead of writing its solids. */
const DRAWING_FORMATS: readonly ExportFormat[] = ['dxf', 'svg'];

/** The response header a drawing's warnings travel in: a URI-encoded JSON array of strings. */
const EXPORT_WARNINGS_HEADER = 'x-fluidcad-export-warnings';

export type ExportInput = ProjectArg & {
  /** One of the four model formats, or with `output` one of the formats the output writes. */
  format: ExportFormat | (string & {});
  /** Solids to export. Exactly one of `shapeIds` / `assembly`. */
  shapeIds?: string[];
  /**
   * Export the whole current assembly — every instance where it sits, as
   * one STEP assembly, one STL mesh or one DXF or SVG drawing. Exactly one
   * of `shapeIds` / `assembly`.
   */
  assembly?: boolean;
  saveAsPath?: string;
  resolution?: ExportResolution;
  includeColors?: boolean;
  /** STL only: scale the mesh into mm (default) or keep the document's units. */
  scaleTo?: ExportScaleTo;
  /** DXF and SVG only, and required for them: the standard plane the model's view is drawn on. */
  plane?: ExportPlane;
  /** DXF and SVG only: draw the edges behind the model too, dashed, on their own layer. */
  hiddenLines?: boolean;
  /** DXF and SVG only: draw smooth (tangent) edges such as a fillet's borders, on their own layer. */
  tangentEdges?: boolean;
  /** SVG only: the stroke width of the visible edges, in millimetres on paper (0.25 by default). */
  strokeWidth?: number;
  /** SVG only: the blank margin around the drawing, in millimetres on paper (5 by default). */
  margin?: number;
  /**
   * A `configurations()` row to export instead of the one on screen; the
   * server renders it for this export alone and the session stays as it is.
   */
  configuration?: string;
  /**
   * SVG or DXF of a drawing file (`*.drawing.js`) only: the one sheet to
   * export, by its number from 1 or by its name. Without it every sheet is
   * exported.
   */
  sheet?: number | string;
  /** SVG or DXF of a drawing file only: fail the export when a view of the sheet did not build, instead of leaving it off with a warning. */
  strict?: boolean;
  /**
   * DXF of a drawing file only: how its text is written — `"text"` (the
   * default), `TEXT` entities in the sheet's font, or `"outlines"`, each
   * letter's outline as curves, which need no font.
   */
  text?: 'text' | 'outlines';
  /**
   * DXF and SVG only: a sheet metal part's flat pattern instead of a view
   * on a plane — one part per call (`part`), each kind of line on its own
   * layer, the project's layer table over the defaults.
   */
  flat?: boolean;
  /** With `flat`: the sheet metal part, by shape id or part name; needed when the scene holds several. */
  part?: string;
  /** With `flat`: the face of that part that lies on the bench, by its index among the folded solid's faces; the first wall's default without it. */
  face?: number;
  /** With `flat`: layer changes per kind of line, over the project's table. */
  layers?: Record<string, Record<string, unknown>>;
  /**
   * One of the engine's outputs, by id, instead of the shapes: a kind of
   * file it writes from the model (`list_outputs`, `GET /api/outputs`).
   * `flat: true` is `output: "flat-pattern"`.
   */
  output?: string;
  /** With `output`: its arguments by name (the flat pattern's `part` and `fixed`). */
  args?: Record<string, unknown>;
  /** With `output`: its options by name (the flat pattern's `layers`, `bendLines`, `strokeWidth`, `margin`). */
  options?: Record<string, unknown>;
  /**
   * With `output`: the data an output that takes input writes from (it
   * lists `input: true`), any JSON of at most 1 MiB: what a workspace's
   * page hands it with `outputs.open`. The engine refuses it for any other.
   */
  input?: unknown;
};

/** The output `flat: true` names. */
export const FLAT_PATTERN_OUTPUT = 'flat-pattern';

/** The inputs an output export has no use for: an output is not a view, a selection or a mesh. */
const NOT_OUTPUT_INPUTS = ['shapeIds', 'assembly', 'plane', 'hiddenLines', 'tangentEdges', 'resolution', 'includeColors', 'scaleTo', 'configuration'] as const;

/** The inputs a drawing file's sheets have no use for; sent on all the same, so the server says why each is refused. */
const NOT_SHEET_INPUTS = ['shapeIds', 'assembly', 'plane', 'hiddenLines', 'tangentEdges', 'margin', 'resolution', 'includeColors', 'scaleTo', 'configuration'] as const;

/** The flat pattern's arguments and options, which a server that predates outputs takes in its older body. */
const OLDER_FLAT_ARGS = ['part', 'fixed'];
const OLDER_FLAT_OPTIONS = ['layers', 'bendLines', 'strokeWidth', 'margin'];

/** Carries the part a flat pattern export unfolded, URI-encoded. */
const FLAT_PART_HEADER = 'x-fluidcad-flat-part';

/**
 * Assembly exports only, where the instance poses written came from: `live`
 * — poses handed in with the request (a viewer's); `solved` — the engine's
 * own mate solve from the statement poses, what an export without poses
 * writes; `statement` — the source's `insert()` chains alone, the mates not
 * applied (the solve could not run, or the engine predates it).
 */
export type ExportPosesSource = 'live' | 'solved' | 'statement';

const EXPORT_POSES_SOURCES: readonly string[] = ['live', 'solved', 'statement'];

/**
 * `warnings`: what the user should be told about the file — a drawing whose
 * curves had to be approximated by polylines. Absent when there is nothing
 * to say.
 */
export type ExportSavedOutput = { savedTo: string; bytesWritten: number; posesSource?: ExportPosesSource; warnings?: string[]; part?: string };
export type ExportBase64Output = {
  format: ExportFormat | (string & {});
  mimeType: string;
  base64: string;
  bytes: number;
  posesSource?: ExportPosesSource;
  warnings?: string[];
  /** A flat pattern: the sheet metal part it unfolded. */
  part?: string;
};
/**
 * An SVG that was not saved comes back as its own source: it is text, and
 * compact enough to read — the drawing's paths in model numbers.
 */
export type ExportTextOutput = {
  format: 'svg';
  mimeType: string;
  text: string;
  bytes: number;
  /** A whole assembly's drawing: where its parts were put, as for STEP and STL. */
  posesSource?: ExportPosesSource;
  warnings?: string[];
  /** A flat pattern: the sheet metal part it unfolded. */
  part?: string;
};
/** The sheet of a drawing file an export wrote: its number from 1, its name, and how many the drawing has. */
export type ExportSheetRef = { sheet: number; name: string; of: number };
/**
 * One sheet of a drawing file: saved (`savedTo`), or its SVG or DXF source
 * as `text` — each view's curves at their place on the paper, in
 * millimetres.
 */
export type ExportSheetFile = ExportSheetRef & ({ savedTo: string; bytesWritten: number } | { text: string; bytes: number }) & { warnings?: string[] };
/** A drawing file's sheets: one entry a sheet, in the drawing's order. */
export type ExportSheetsOutput = { format: 'svg' | 'dxf'; mimeType: string; sheets: ExportSheetFile[] };
export type ExportOutput = ExportSavedOutput | ExportBase64Output | ExportTextOutput | ExportSheetsOutput;

// ---------------------------------------------------------------------------
// pack
// ---------------------------------------------------------------------------

export type PackInput = ProjectArg & {
  saveAsPath?: string;
};

/**
 * The archive's identity, and what it holds by folder: the features in
 * `features/`, the parts in `parts/`, the assemblies in `assemblies/`,
 * `models` (parts + assemblies), the `docs/` pages and the workspaces.
 * `contents` and `warnings` (undocumented fields, broken doc links, an
 * unused `ui/` folder; the package still packed) are what `fluidcad pack --json` prints under the same keys.
 */
type PackIdentity = { packageName: string; version: string; fileName: string; contents: PackageContents; warnings: PackWarning[] };

export type PackOutput =
  | ({ savedTo: string; bytesWritten: number } & PackIdentity)
  | ({ mimeType: string; base64: string; bytes: number } & PackIdentity);

/**
 * Pack the project's package (`POST /api/pack` in its JSON form, the
 * same packer as `fluidcad pack`). A refusal — not a package, a failed pack
 * check — comes back as `pack-refused` with the packer's sentence, and its
 * `code` (`wrong-folder`, `outside-layout`, `no-exports`, `docs-file`,
 * `docs-too-large`, `ui-file`, `ui-too-large`, else `refused`) in `details`. The pack's warnings pass
 * through as `warnings`.
 */
export async function packPackage(input: PackInput): Promise<ToolResult<PackOutput>> {
  if (input.saveAsPath !== undefined && typeof input.saveAsPath !== 'string') {
    return err('invalid-input', '`saveAsPath` must be a string when provided.');
  }
  const resolved = resolveClient(input);
  if (resolved.ok === false) {
    return resolved as ToolResult<PackOutput>;
  }
  const { client } = resolved.data;
  try {
    const raw = await client.postRaw('/api/pack', { format: 'json' });
    const text = raw.data.toString('utf8');
    let body: any = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    if (raw.statusCode >= 400) {
      const refusal = typeof body?.error === 'string' ? body.error : null;
      if (raw.statusCode === 400 && refusal !== null) {
        const details: Record<string, unknown> = { statusCode: raw.statusCode };
        if (typeof body.code === 'string') {
          details.code = body.code;
        }
        return err('pack-refused', refusal, details);
      }
      return err('http-error', `HTTP ${raw.statusCode}: ${text.slice(0, 200)}`, {
        statusCode: raw.statusCode,
      });
    }
    const packed = body as PackJsonResponse | null;
    if (!packed || typeof packed.archive !== 'string') {
      return err('internal', 'The engine answered the pack without an archive.');
    }
    const archive = Buffer.from(packed.archive, 'base64');
    const identity: PackIdentity = {
      packageName: packed.packageName,
      version: packed.version,
      fileName: packed.fileName,
      contents: packed.contents,
      // An engine from before the warnings sends none.
      warnings: Array.isArray(packed.warnings) ? packed.warnings : [],
    };
    if (input.saveAsPath) {
      const absPath = path.resolve(input.saveAsPath);
      await fsp.writeFile(absPath, archive);
      return ok({ savedTo: absPath, bytesWritten: archive.length, ...identity });
    }
    return ok({
      mimeType: 'application/zip',
      base64: packed.archive,
      bytes: archive.length,
      ...identity,
    });
  } catch (e) {
    return callError(e);
  } finally {
    await client.close().catch(() => {});
  }
}

/** The strings of a warnings list, whatever else was sent in it. */
function exportWarningList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0) : [];
}

/**
 * The warnings of a binary export answer (`X-FluidCAD-Export-Warnings`).
 * Empty for a header that is absent or unreadable: a note that cannot be
 * read is no reason to fail a file that was written.
 */
function headerWarnings(header: unknown): string[] {
  if (typeof header !== 'string' || header === '') {
    return [];
  }
  try {
    return exportWarningList(JSON.parse(decodeURIComponent(header)));
  } catch {
    return [];
  }
}

/** What the server says of the sheet it wrote (`X-FluidCAD-Output-Info`, or beside `savedTo`), or null. */
function sheetRefOf(value: unknown): ExportSheetRef | null {
  const info = value as Partial<ExportSheetRef> | null;
  return info && typeof info === 'object' && Number.isInteger(info.sheet) && typeof info.name === 'string' && Number.isInteger(info.of)
    ? { sheet: info.sheet!, name: info.name, of: info.of! }
    : null;
}

/** `drawings/bracket.svg` for sheet 2 of several is `drawings/bracket-2.svg`. */
function numberedSheetPath(saveAsPath: string, sheet: number): string {
  const extension = path.extname(saveAsPath);
  return `${saveAsPath.slice(0, saveAsPath.length - extension.length)}-${sheet}${extension}`;
}

/**
 * Whether the input asks for the sheets of a drawing file: `sheet`,
 * `strict` or `text`, or a 2D format with nothing that says what of a model to draw
 * (no `shapeIds`, no `assembly`, no `plane`). The server decides by the
 * file on screen; one that is no drawing refuses the request and says so.
 */
function asksForSheets(input: ExportInput): boolean {
  if (input?.sheet !== undefined || input?.strict !== undefined || input?.text !== undefined) {
    return true;
  }
  return (input?.format === 'svg' || input?.format === 'dxf')
    && input.shapeIds === undefined && input.assembly === undefined && input.plane === undefined;
}

/**
 * The sheets of the drawing file on screen, as SVG or DXF: the one `sheet`
 * names, or every sheet. The server writes one sheet a request and lists the
 * sheets of a drawing with several when none is named; each is then asked
 * for, and with `saveAsPath` written beside the others under a numbered
 * name (`bracket-1.svg`, `bracket-2.svg`).
 */
async function exportSheets(input: ExportInput): Promise<ToolResult<ExportOutput>> {
  if (input.sheet !== undefined && !(typeof input.sheet === 'string' && input.sheet.trim() !== '') && !(typeof input.sheet === 'number' && Number.isInteger(input.sheet) && input.sheet >= 1)) {
    return err('invalid-input', '`sheet` must be a sheet\'s number, from 1, or its name.');
  }
  if (input.strict !== undefined && typeof input.strict !== 'boolean') {
    return err('invalid-input', '`strict` must be a boolean when provided.');
  }
  if (input.text !== undefined && input.text !== 'text' && input.text !== 'outlines') {
    return err('invalid-input', '`text` must be "text" or "outlines" when provided.');
  }
  if (input.saveAsPath !== undefined && typeof input.saveAsPath !== 'string') {
    return err('invalid-input', '`saveAsPath` must be a string when provided.');
  }
  // Everything else is the server's to refuse: it knows the file is a
  // drawing, and says what a drawing's export takes.
  const rest: Record<string, unknown> = {};
  for (const name of ['format', 'strict', 'strokeWidth', 'text', ...NOT_SHEET_INPUTS] as const) {
    if (input[name] !== undefined) {
      rest[name] = input[name];
    }
  }
  const { sheet, saveAsPath } = input;
  const resolved = resolveClient(input);
  if (resolved.ok === false) {
    return resolved as ToolResult<ExportOutput>;
  }
  const { client } = resolved.data;
  try {
    const ask = async (which: number | string | undefined, several: boolean): Promise<ToolResult<ExportSheetFile> | { sheets: { number: number; name: string }[] }> => {
      const savedAt = saveAsPath === undefined ? undefined : several && typeof which === 'number' ? numberedSheetPath(saveAsPath, which) : saveAsPath;
      const raw = await client.postRaw('/api/export', {
        ...rest,
        ...(which !== undefined ? { sheet: which } : {}),
        ...(savedAt !== undefined ? { saveAsPath: savedAt } : {}),
      });
      if (raw.statusCode >= 400) {
        const text = raw.data.toString('utf8');
        let parsed: { error?: unknown; sheets?: unknown; problems?: unknown } = {};
        try {
          parsed = JSON.parse(text);
        } catch {
          // Not JSON: the text is the message.
        }
        if (which === undefined && raw.statusCode === 400 && Array.isArray(parsed.sheets) && parsed.sheets.length > 0) {
          return { sheets: parsed.sheets.filter((entry: any) => Number.isInteger(entry?.number)) };
        }
        return err('http-error', `HTTP ${raw.statusCode}: ${typeof parsed.error === 'string' ? parsed.error : text.slice(0, 200)}`, {
          statusCode: raw.statusCode,
          ...(Array.isArray(parsed.sheets) ? { sheets: parsed.sheets } : {}),
          ...(Array.isArray(parsed.problems) ? { problems: parsed.problems } : {}),
        });
      }
      if (savedAt !== undefined && raw.contentType.includes('application/json')) {
        const parsed = JSON.parse(raw.data.toString('utf8')) as { savedTo: string; bytesWritten: number; warnings?: unknown };
        const ref = sheetRefOf(parsed);
        if (!ref) {
          return err('internal', 'The server saved a file and did not say which sheet it is.');
        }
        if (!fs.existsSync(parsed.savedTo)) {
          return err('internal', `Server reported savedTo=${parsed.savedTo} but the file is missing.`);
        }
        const saved = exportWarningList(parsed.warnings);
        return ok({ ...ref, savedTo: parsed.savedTo, bytesWritten: parsed.bytesWritten, ...(saved.length > 0 ? { warnings: saved } : {}) });
      }
      let info: unknown = null;
      try {
        info = JSON.parse(decodeURIComponent(String(raw.headers['x-fluidcad-output-info'] ?? '')));
      } catch {
        // No such header: not a sheet.
      }
      const ref = sheetRefOf(info);
      if (!ref) {
        return err('http-error', 'The file on screen is not a drawing file, or this FluidCAD server predates drawings: `sheet`, `strict` and `text` export the sheets of a *.drawing.js file. For a view of a part or an assembly pass `plane` with `shapeIds` or `assembly: true`.');
      }
      const warnings = headerWarnings(raw.headers[EXPORT_WARNINGS_HEADER]);
      return ok({ ...ref, text: raw.data.toString('utf8'), bytes: raw.data.length, ...(warnings.length > 0 ? { warnings } : {}) });
    };

    const first = await ask(sheet, false);
    const files: ExportSheetFile[] = [];
    if ('sheets' in first) {
      for (const { number } of first.sheets) {
        const one = await ask(number, true);
        if ('sheets' in one) {
          return err('internal', 'The server listed the drawing\'s sheets again for a sheet it listed.');
        }
        if (one.ok === false) {
          return one as ToolResult<ExportOutput>;
        }
        files.push(one.data);
      }
    } else if (first.ok === false) {
      return first as ToolResult<ExportOutput>;
    } else {
      files.push(first.data);
    }
    return input.format === 'dxf'
      ? ok({ format: 'dxf', mimeType: 'image/vnd.dxf', sheets: files })
      : ok({ format: 'svg', mimeType: 'image/svg+xml', sheets: files });
  } catch (e) {
    return callError(e);
  } finally {
    await client.close().catch(() => {});
  }
}

export async function exportShapes(input: ExportInput): Promise<ToolResult<ExportOutput>> {
  if ((input?.flat !== undefined && input.flat !== false) || input?.output !== undefined) {
    return exportOutput(input);
  }
  if (asksForSheets(input)) {
    return exportSheets(input);
  }
  if (input?.format !== 'step' && input?.format !== 'stl' && input?.format !== 'dxf' && input?.format !== 'svg') {
    return err('invalid-input', '`format` is required and must be "step", "stl", "dxf" or "svg".');
  }
  if (input.part !== undefined || input.layers !== undefined || input.face !== undefined) {
    return err('invalid-input', '`part`, `face` and `layers` describe a flat pattern: they need `flat: true`.');
  }
  if (input.args !== undefined || input.options !== undefined) {
    return err('invalid-input', '`args` and `options` are an output\'s: they need `output` (list_outputs lists them).');
  }
  if (input.input !== undefined) {
    return err('invalid-input', '`input` is the data an output that takes input writes from: it needs `output` (list_outputs lists them).');
  }
  const formatName = input.format.toUpperCase();
  // Checked above: one of the four.
  const drawing = DRAWING_FORMATS.includes(input.format as ExportFormat);
  const wholeAssembly = input?.assembly === true;
  if (input?.assembly !== undefined && typeof input.assembly !== 'boolean') {
    return err('invalid-input', '`assembly` must be a boolean when provided.');
  }
  if (wholeAssembly === (input?.shapeIds !== undefined)) {
    return err('invalid-input', 'Pass exactly one of `shapeIds` (solids and surfaces to export) or `assembly: true` (the whole assembly).');
  }
  if (!wholeAssembly) {
    if (!Array.isArray(input.shapeIds) || input.shapeIds.length === 0) {
      return err('invalid-input', '`shapeIds` must be a non-empty array.');
    }
    if (input.shapeIds.some((id) => typeof id !== 'string' || id.length === 0)) {
      return err('invalid-input', '`shapeIds` entries must be non-empty strings.');
    }
  }
  if (
    input.resolution !== undefined &&
    input.resolution !== 'coarse' &&
    input.resolution !== 'medium' &&
    input.resolution !== 'fine'
  ) {
    return err('invalid-input', '`resolution` must be "coarse", "medium", or "fine".');
  }
  if (input.saveAsPath !== undefined && typeof input.saveAsPath !== 'string') {
    return err('invalid-input', '`saveAsPath` must be a string when provided.');
  }
  if (input.scaleTo !== undefined && input.scaleTo !== 'mm' && input.scaleTo !== 'document') {
    return err('invalid-input', '`scaleTo` must be "mm" or "document".');
  }
  if (drawing) {
    // A drawing is a view on a plane; the mesh and colour options belong to
    // the 3D formats, and the server refuses them on a drawing.
    const stray = (['resolution', 'includeColors', 'scaleTo'] as const).filter((name) => input[name] !== undefined);
    if (stray.length > 0) {
      return err(
        'invalid-input',
        `${stray.map((name) => `\`${name}\``).join(', ')} ${stray.length === 1 ? 'does' : 'do'} not apply to a ${formatName} drawing. It takes \`plane\`, \`hiddenLines\` and \`tangentEdges\`${input.format === 'svg' ? ', and `strokeWidth` and `margin`' : ''}.`,
      );
    }
    if (typeof input.plane !== 'string' || !(EXPORT_PLANES as readonly string[]).includes(input.plane)) {
      return err(
        'invalid-input',
        `\`plane\` is required for a ${formatName} drawing — the plane the model's view is drawn on. One of: ${EXPORT_PLANES.join(', ')}.`,
        { planes: [...EXPORT_PLANES] },
      );
    }
  } else if (input.plane !== undefined || input.hiddenLines !== undefined || input.tangentEdges !== undefined) {
    return err('invalid-input', '`plane`, `hiddenLines` and `tangentEdges` describe a drawing: they need `format: "dxf"` or `"svg"`.');
  }
  // The page an SVG is put on; no other format has one, and the server refuses them there.
  if (input.format !== 'svg' && (input.strokeWidth !== undefined || input.margin !== undefined)) {
    return err('invalid-input', '`strokeWidth` and `margin` describe an SVG\'s page: they need `format: "svg"`.');
  }
  if (input.strokeWidth !== undefined && !(typeof input.strokeWidth === 'number' && Number.isFinite(input.strokeWidth) && input.strokeWidth > 0)) {
    return err('invalid-input', '`strokeWidth` must be a number of millimetres greater than 0.');
  }
  if (input.margin !== undefined && !(typeof input.margin === 'number' && Number.isFinite(input.margin) && input.margin >= 0)) {
    return err('invalid-input', '`margin` must be a number of millimetres, 0 or more.');
  }
  for (const name of ['hiddenLines', 'tangentEdges'] as const) {
    if (input[name] !== undefined && typeof input[name] !== 'boolean') {
      return err('invalid-input', `\`${name}\` must be a boolean when provided.`);
    }
  }
  const configuration = validateConfiguration(input.configuration);
  if (configuration.ok === false) {
    return configuration as ToolResult<ExportOutput>;
  }

  const body: Record<string, unknown> = {
    format: input.format,
    ...(wholeAssembly ? { assembly: {} } : { shapeIds: input.shapeIds }),
    ...(drawing ? { plane: input.plane } : { resolution: input.resolution ?? 'medium' }),
  };
  if (input.hiddenLines !== undefined) {
    body.hiddenLines = input.hiddenLines;
  }
  if (input.tangentEdges !== undefined) {
    body.tangentEdges = input.tangentEdges;
  }
  if (input.strokeWidth !== undefined) {
    body.strokeWidth = input.strokeWidth;
  }
  if (input.margin !== undefined) {
    body.margin = input.margin;
  }
  if (input.includeColors !== undefined) {
    body.includeColors = input.includeColors;
  }
  if (input.scaleTo !== undefined) {
    body.scaleTo = input.scaleTo;
  }
  if (input.saveAsPath !== undefined) {
    body.saveAsPath = input.saveAsPath;
  }
  if (configuration.data !== undefined) {
    body.configuration = configuration.data;
  }

  return postExport(input, body);
}

/** The request of an output export, as `POST /api/export` takes it. */
type OutputExportBody = {
  output: string;
  format: string;
  args?: Record<string, unknown>;
  options?: Record<string, unknown>;
  input?: unknown;
  saveAsPath?: string;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * `output` (and `flat: true`, which is `output: "flat-pattern"`): one of
 * the engine's outputs, written in `format` from the rendered scene, as
 * `{ output, format, args, options, input, saveAsPath }`. The flat pattern's own
 * fields go in as its arguments and options — `part` and `face` as
 * `args.part` and `args.fixed: { face }`, `layers`, `strokeWidth` and
 * `margin` as options of those names — so both spellings send the same
 * request. What `args`, `options` and `input` hold is the engine's to
 * check (an input for an output that takes none is its 400); the flat
 * pattern's fields are checked here as they always were.
 *
 * The engine's list of outputs (`GET /api/outputs`) is read first. A server
 * that predates outputs, or one whose project's engine lists none, writes
 * the flat pattern alone: it gets the older body (`flat: true`), which
 * writes the same file. Another output is refused there, and an id the
 * engine does not list is refused with the ids it does.
 */
async function exportOutput(input: ExportInput): Promise<ToolResult<ExportOutput>> {
  const read = readOutputRequest(input);
  if (read.ok === false) {
    return read as ToolResult<ExportOutput>;
  }
  const request = read.data;
  const listing = await callWithClient(input, (client) => client.getRaw('/api/outputs'));
  if (listing.ok === false) {
    return listing as ToolResult<ExportOutput>;
  }
  const listed = outputIdsOf(listing.data);
  if (listed === null || !listed.includes(request.output)) {
    if (request.output === FLAT_PATTERN_OUTPUT) {
      const older = olderFlatBody(request);
      return older.ok === false ? older as ToolResult<ExportOutput> : postExport(input, older.data);
    }
    return listed === null
      ? err('not-found', 'This project\'s FluidCAD server predates outputs: it writes the flat pattern alone (`flat: true`).')
      : err(
        'invalid-input',
        listed.length > 0
          ? `No output "${request.output}". The outputs are: ${listed.join(', ')}. list_outputs lists them with their formats and options.`
          : `No output "${request.output}": the engine lists none.`,
        { outputs: listed },
      );
  }
  return postExport(input, request);
}

/**
 * The output export `input` asks for, checked for its shape: an id, a
 * format, `args` and `options` as objects, nothing of a view, a selection
 * or a mesh, and the flat pattern's own fields where the output is the
 * flat pattern (a field given both on its own and in `args` or `options`
 * is refused).
 */
function readOutputRequest(input: ExportInput): ToolResult<OutputExportBody> {
  if (input.flat !== undefined && typeof input.flat !== 'boolean') {
    return err('invalid-input', '`flat` must be a boolean when provided.');
  }
  const named = typeof input.output === 'string' ? input.output.trim() : input.output;
  if (named !== undefined && (typeof named !== 'string' || named === '')) {
    return err('invalid-input', '`output` must be the id of an output, as list_outputs lists them.');
  }
  if (input.flat === true && named !== undefined && named !== FLAT_PATTERN_OUTPUT) {
    return err('invalid-input', `\`flat: true\` is \`output: "${FLAT_PATTERN_OUTPUT}"\`: give one of them, not \`output: "${named}"\` as well.`);
  }
  const output = input.flat === true ? FLAT_PATTERN_OUTPUT : named as string;
  const flat = output === FLAT_PATTERN_OUTPUT;
  if (typeof input.format !== 'string' || input.format.trim() === '') {
    return err('invalid-input', '`format` is required: one of the formats the output writes, as list_outputs lists them.');
  }
  if (flat && input.format !== 'dxf' && input.format !== 'svg') {
    return err('invalid-input', 'A flat pattern is a DXF or an SVG: `format` must be "dxf" or "svg".');
  }
  const stray = NOT_OUTPUT_INPUTS.filter((name) => input[name] !== undefined);
  if (stray.length > 0) {
    const verb = stray.length === 1 ? 'does' : 'do';
    return err(
      'invalid-input',
      flat
        ? `${stray.map((name) => `\`${name}\``).join(', ')} ${verb} not apply to a flat pattern. It takes \`part\`, \`face\` and \`layers\`${input.format === 'svg' ? ', and `strokeWidth` and `margin`' : ''}.`
        : `${stray.map((name) => `\`${name}\``).join(', ')} ${verb} not apply to an output. It takes \`format\`, \`args\`, \`options\`, \`input\` and \`saveAsPath\`.`,
    );
  }
  if (flat && input.input !== undefined) {
    return err('invalid-input', 'The flat pattern takes no `input`: it goes with an output that lists `input: true` (list_outputs).');
  }
  if (!flat && (input.part !== undefined || input.face !== undefined || input.layers !== undefined)) {
    return err('invalid-input', '`part`, `face` and `layers` are the flat pattern\'s: another output takes its arguments in `args` and its options in `options`.');
  }
  if (input.format !== 'svg' && (input.strokeWidth !== undefined || input.margin !== undefined)) {
    return err('invalid-input', '`strokeWidth` and `margin` describe an SVG\'s page: they need `format: "svg"`.');
  }
  if (input.part !== undefined && (typeof input.part !== 'string' || input.part.trim() === '')) {
    return err('invalid-input', '`part` must be a sheet metal part\'s shape id or name.');
  }
  if (input.face !== undefined && (!Number.isInteger(input.face) || input.face < 0)) {
    return err('invalid-input', '`face` must be the index of a face of the folded part: a whole number, 0 or more.');
  }
  if (input.layers !== undefined && !isPlainObject(input.layers)) {
    return err('invalid-input', '`layers` must be an object keyed by kind of line: outer, inner, bend-up, bend-down, bend-extent.');
  }
  for (const name of ['args', 'options'] as const) {
    if (input[name] !== undefined && !isPlainObject(input[name])) {
      return err('invalid-input', `\`${name}\` must be an object of the output's ${name === 'args' ? 'arguments' : 'options'} by name.`);
    }
  }
  if (input.saveAsPath !== undefined && typeof input.saveAsPath !== 'string') {
    return err('invalid-input', '`saveAsPath` must be a string when provided.');
  }
  const args: Record<string, unknown> = { ...(input.args ?? {}) };
  const options: Record<string, unknown> = { ...(input.options ?? {}) };
  const fields: [keyof ExportInput, Record<string, unknown>, string, unknown][] = [
    ['part', args, 'part', input.part],
    ['face', args, 'fixed', input.face !== undefined ? { face: input.face } : undefined],
    ['layers', options, 'layers', input.layers],
    ['strokeWidth', options, 'strokeWidth', input.strokeWidth],
    ['margin', options, 'margin', input.margin],
  ];
  for (const [field, into, name, value] of fields) {
    if (value === undefined) {
      continue;
    }
    if (into[name] !== undefined) {
      return err('invalid-input', `\`${field}\` is \`${into === args ? 'args' : 'options'}.${name}\`: give it once.`);
    }
    into[name] = value;
  }
  return ok({
    output,
    format: input.format,
    ...(Object.keys(args).length > 0 ? { args } : {}),
    ...(Object.keys(options).length > 0 ? { options } : {}),
    ...(input.input !== undefined ? { input: input.input } : {}),
    ...(input.saveAsPath !== undefined ? { saveAsPath: input.saveAsPath } : {}),
  });
}

/**
 * The ids `GET /api/outputs` lists, or null for a server that predates
 * outputs: it has no such route, and answers with its page or a 404.
 */
function outputIdsOf(raw: { statusCode: number; data: Buffer }): string[] | null {
  const outputs = readOutputList(raw);
  return outputs === null ? null : outputs.map((output) => (output as { id?: unknown }).id).filter((id): id is string => typeof id === 'string');
}

/** The list `GET /api/outputs` answered, or null when the answer is no such list. */
function readOutputList(raw: { statusCode: number; data: Buffer }): unknown[] | null {
  if (raw.statusCode >= 400) {
    return null;
  }
  try {
    const body = JSON.parse(raw.data.toString('utf8')) as { outputs?: unknown };
    return Array.isArray(body?.outputs) ? body.outputs : null;
  } catch {
    return null;
  }
}

/**
 * The flat pattern's older body, for a server that predates outputs:
 * `{ format, flat: true, part, fixed, layers, strokeWidth, margin,
 * saveAsPath }`, `bendLines` folded into the layer table (that body has no
 * field of its own for it). An argument or option it cannot carry is
 * refused.
 */
function olderFlatBody(request: OutputExportBody): ToolResult<Record<string, unknown>> {
  const args = request.args ?? {};
  const options = request.options ?? {};
  const extra = [
    ...Object.keys(args).filter((name) => !OLDER_FLAT_ARGS.includes(name)).map((name) => `args.${name}`),
    ...Object.keys(options).filter((name) => !OLDER_FLAT_OPTIONS.includes(name)).map((name) => `options.${name}`),
  ];
  if (extra.length > 0) {
    return err('invalid-input', `This project's FluidCAD server predates outputs, and its flat pattern has no ${extra.join(', ')}: it takes part, fixed, layers, bendLines, strokeWidth and margin.`);
  }
  if (options.bendLines !== undefined && typeof options.bendLines !== 'boolean') {
    return err('invalid-input', '`options.bendLines` must be true or false.');
  }
  if (options.layers !== undefined && !isPlainObject(options.layers)) {
    return err('invalid-input', '`layers` must be an object keyed by kind of line: outer, inner, bend-up, bend-down, bend-extent.');
  }
  const layers: Record<string, unknown> = { ...(options.layers as Record<string, unknown> | undefined ?? {}) };
  if (options.bendLines !== undefined) {
    for (const kind of ['bend-up', 'bend-down']) {
      layers[kind] = { ...(layers[kind] as Record<string, unknown> | undefined ?? {}), export: options.bendLines };
    }
  }
  return ok({
    format: request.format,
    flat: true,
    ...(args.part !== undefined ? { part: args.part } : {}),
    ...(args.fixed !== undefined ? { fixed: args.fixed } : {}),
    ...(Object.keys(layers).length > 0 ? { layers } : {}),
    ...(options.strokeWidth !== undefined ? { strokeWidth: options.strokeWidth } : {}),
    ...(options.margin !== undefined ? { margin: options.margin } : {}),
    ...(request.saveAsPath !== undefined ? { saveAsPath: request.saveAsPath } : {}),
  });
}

export type ListOutputsInput = ProjectArg;

/**
 * The engine's outputs, as `GET /api/outputs` lists them: plain data, each
 * with its formats, the scenes it writes from and its options. A server or
 * an engine that predates outputs lists none, and `note` says so.
 */
export type ListOutputsOutput = { outputs: unknown[]; note?: string };

export async function listOutputs(input: ListOutputsInput): Promise<ToolResult<ListOutputsOutput>> {
  const read = await callWithClient(input, (client) => client.getRaw('/api/outputs'));
  if (read.ok === false) {
    return read as ToolResult<ListOutputsOutput>;
  }
  const outputs = readOutputList(read.data);
  if (outputs === null && read.data.statusCode >= 400 && read.data.statusCode !== 404) {
    return err('http-error', `HTTP ${read.data.statusCode}: ${read.data.data.toString('utf8').slice(0, 200)}`, { statusCode: read.data.statusCode });
  }
  if (outputs === null || outputs.length === 0) {
    return ok({
      outputs: [],
      note: outputs === null
        ? 'This project\'s FluidCAD server predates outputs: export with `flat: true` still writes the flat pattern.'
        : 'This project\'s FluidCAD engine predates outputs: export with `flat: true` still writes the flat pattern.',
    });
  }
  return ok({ outputs });
}

/** Posts an export and hands its file back: saved (where it went), an SVG as text, anything else as base64. */
async function postExport(input: ExportInput, body: Record<string, unknown> | OutputExportBody): Promise<ToolResult<ExportOutput>> {
  const resolved = resolveClient(input);
  if (resolved.ok === false) {
    return resolved as ToolResult<ExportOutput>;
  }
  const { client } = resolved.data;
  try {
    const raw = await client.postRaw('/api/export', body);
    if (raw.statusCode >= 400) {
      const text = raw.data.toString('utf8');
      return err('http-error', `HTTP ${raw.statusCode}: ${text.slice(0, 200)}`, {
        statusCode: raw.statusCode,
      });
    }
    const posesHeader = raw.headers['x-fluidcad-assembly-poses'];
    const posesSource: ExportPosesSource | undefined =
      typeof posesHeader === 'string' && EXPORT_POSES_SOURCES.includes(posesHeader)
        ? posesHeader as ExportPosesSource
        : undefined;
    // A flat pattern says which part it unfolded.
    const partHeader = raw.headers[FLAT_PART_HEADER];
    const flatPart = typeof partHeader === 'string' && partHeader !== '' ? { part: safeDecode(partHeader) } : {};
    // Saved, the server answers where; otherwise with the file, which an
    // output may write as JSON itself.
    if (body.saveAsPath !== undefined && raw.contentType.includes('application/json')) {
      const parsed = JSON.parse(raw.data.toString('utf8')) as ExportSavedOutput;
      // Mirror the server's `savedTo` so the agent always returns absolute
      // paths to the user; double-check the file exists for friendlier errors.
      if (parsed?.savedTo && !fs.existsSync(parsed.savedTo)) {
        return err('internal', `Server reported savedTo=${parsed.savedTo} but the file is missing.`);
      }
      // A saved export says its warnings in the body; anything else there is dropped.
      const saved = exportWarningList(parsed?.warnings);
      const { warnings: _warnings, ...rest } = parsed;
      return ok({ ...rest, ...flatPart, ...(posesSource ? { posesSource } : {}), ...(saved.length > 0 ? { warnings: saved } : {}) });
    }
    const warnings = headerWarnings(raw.headers[EXPORT_WARNINGS_HEADER]);
    if (input.format === 'svg') {
      // An SVG is text: handed over as itself, readable without decoding.
      return ok({
        format: 'svg',
        mimeType: raw.contentType,
        text: raw.data.toString('utf8'),
        bytes: raw.data.length,
        ...flatPart,
        ...(posesSource ? { posesSource } : {}),
        ...(warnings.length > 0 ? { warnings } : {}),
      });
    }
    return ok({
      format: input.format,
      mimeType: raw.contentType,
      base64: raw.data.toString('base64'),
      bytes: raw.data.length,
      ...flatPart,
      ...(posesSource ? { posesSource } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
    });
  } catch (e) {
    return callError(e);
  } finally {
    await client.close().catch(() => {});
  }
}

/** A URI-encoded header value as text; the raw value when it does not decode. */
function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
