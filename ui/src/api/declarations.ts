// Parameter, project (global) parameter and property declarations — the panels
// editing `param()`, `*.params.js` and `property()` in the source.

import type { GlobalParamsSnapshot, SourceLocation, UIConfigurations } from '../types';
import { engineFetch } from '../engine-transport/engine-transport';
import { getJson, JSON_HEADERS } from './internal/http';
import type { CatalogParamExpr, CatalogParamValue } from './part-catalog';

// ---------------------------------------------------------------------------
// Parameter declarations — the panel editing `param()` calls in the source
// ---------------------------------------------------------------------------

/** The control types a parameter's declaration can name. */
export type ParamType = 'number' | 'slider' | 'text' | 'select' | 'checkbox' | 'color';

export type ParamSelectOption = { label: string; value: string | number };

/** One `param()` declaration as the editor dialog wants it written. */
export type ParamSpec = {
  label: string;
  /**
   * The exported identifier, for a declaration in a `*.params.js` file —
   * what the import names and what expressions type. A part or assembly
   * parameter's variable is derived from the label server-side instead.
   */
  name?: string;
  defaultValue: string | number | boolean | (string | number)[];
  type: ParamType;
  description?: string;
  group?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: ParamSelectOption[];
  multi?: boolean;
  multiControlType?: 'select' | 'checkboxes' | 'chips';
};

/** How much of one file reads a declaration: the count and the first few 1-indexed lines. */
export type UsageFileSummary = { filePath: string; count: number; lines: number[] };

/** What deleting a declaration does to the model, by file. */
export type DeletionPlan = {
  /** The source text that stands in for every read, or null when the declaration has no value to inline. */
  value: string | null;
  /** Reads the value replaces. */
  replaced: UsageFileSummary[];
  /** `insert()` overrides that are dropped — the instance falls back to the default. */
  dropped: UsageFileSummary[];
  /** Reads the value cannot replace; the server refuses the delete while any remain. */
  blocked: UsageFileSummary[];
  /**
   * `configurations()` cells that are dropped — one per row that sets the
   * label; the row falls back to the default. Absent on a server predating
   * configurations.
   */
  configurations?: UsageFileSummary[];
};

/**
 * The part of a usage answer parameters and properties share: the value a
 * delete puts in place of the reads, every file that reads the
 * declaration, and the delete's plan. Absent on a server predating it.
 */
export type DeclarationUsageReport = {
  value?: string | null;
  portable?: boolean;
  usages?: UsageFileSummary[];
  deletion?: DeletionPlan;
};

/** What editing or deleting a parameter would do — see `GET /api/params/usage`. */
export type ParamUsage = DeclarationUsageReport & {
  label: string;
  variable: string | null;
  references: number;
  referenceLines: number[];
  editable: boolean;
  reason?: string;
};

export type ParamEditResponse = { success: boolean; reason?: string };

/** Shared POST for the declaration edits: failure bodies surface their reason. */
async function postParamEdit(url: string, body: unknown): Promise<ParamEditResponse> {
  try {
    const res = await engineFetch(url, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });
    const parsed = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: parsed?.reason ?? parsed?.error ?? `Request failed (${res.status})` };
    }
    return parsed ?? { success: false, reason: 'Empty server response' };
  } catch {
    return { success: false, reason: 'Could not reach the FluidCAD server' };
  }
}

/** A `/api/configurations/*` row edit's answer: the table as the next render will carry it, or the refusal. */
export type ConfigurationEditResult = { success: boolean; reason?: string; configurations?: UIConfigurations };

/**
 * Add a row to the current file's `configurations()` tables (creating a
 * statement in a body that has none) and select it. Without `values` the
 * server writes every parameter whose current value differs from its
 * literal — the active row's cells, plus any session tweaks — each part's
 * into its own table. `values` keys a cell by its parameter's row key
 * (`paramRowKey`: part + label). `part` is the `part()` statement a row
 * with no cell at all goes into — the Part band's part; the file's only body
 * without it.
 */
export function addConfiguration(
  name: string,
  values?: Record<string, CatalogParamValue>,
  part?: SourceLocation | null,
): Promise<ConfigurationEditResult> {
  return postParamEdit('api/configurations/add', {
    name,
    ...(values ? { values } : {}),
    ...(part ? { part } : {}),
  });
}

/**
 * The Parameters panel's committed value, written into the source where the
 * configuration on screen keeps it (`POST /api/params/value`): the active
 * row's cell, or on Default the `param()` literal. `body` names the part
 * (or assembly) that declares `label`; `configuration` is the row the panel
 * shows, which the server refuses to write past when its session moved on.
 * `value: null` clears the row's cell, so the parameter inherits its
 * literal again. Resolves once the edit landed; the re-render follows on
 * the scene stream.
 */
export function writeParamValue(
  label: string,
  value: unknown,
  body?: string,
  configuration?: string,
): Promise<ConfigurationEditResult> {
  return postParamEdit('api/params/value', {
    label,
    value,
    ...(body !== undefined ? { body } : {}),
    ...(configuration !== undefined ? { configuration } : {}),
  });
}

/** Rename a row; the session's active name follows when it was the one renamed. */
export function renameConfiguration(from: string, to: string): Promise<ConfigurationEditResult> {
  return postParamEdit('api/configurations/rename', { from, to });
}

/** Remove a row; when it was the active one, the session goes back to Default. */
export function removeConfiguration(name: string): Promise<ConfigurationEditResult> {
  return postParamEdit('api/configurations/remove', { name });
}

/**
 * One cell of the `configurations()` table as the source writes it:
 * `literal` for a plain value, only `text` for an expression — which the
 * Manage grid shows read-only.
 */
export type ConfigurationSourceCell = { literal?: CatalogParamValue; text: string };

/**
 * One table as the current file's live code writes it (`GET
 * /api/configurations/table`): a part file has one per `part()` body that
 * declares one, an assembly file one in its `assembly()` body.
 */
export type ConfigurationSourceTable = {
  /**
   * The definition name of the body the table sits in — the parameters'
   * `body` — or null when the source names it with no string literal.
   * Absent from a server predating several tables per file.
   */
  body?: string | null;
  /** 1-based line the statement starts on. */
  line: number;
  /** Row name → label → cell, in source order. */
  rows: Record<string, Record<string, ConfigurationSourceCell>>;
};

/**
 * The Manage grid's commit (`POST /api/configurations/table`): `renames`
 * (from → to) and `removed` name rows as the tables have them now; `rows`
 * maps a row name after the renames to its changed cells, keyed by the
 * parameter's row key (`paramRowKey`: part + label) — a value sets the cell
 * in its part's table, null puts it back to the literal. A row a table
 * lacks is added there; a new row with no cell goes into `part` (the Part band's
 * part's `part()` statement), or the file's only body.
 */
export type ConfigurationTableCommit = {
  rows: Record<string, Record<string, CatalogParamValue | CatalogParamExpr | null>>;
  renames?: Record<string, string>;
  removed?: string[];
  part?: SourceLocation;
};

/** The current file's tables as written, one per body that has one; null when the server cannot say. */
export async function getConfigurationTables(): Promise<ConfigurationSourceTable[] | null> {
  const data = await getJson<{ tables?: ConfigurationSourceTable[]; table?: ConfigurationSourceTable | null }>('api/configurations/table');
  if (!data) {
    return null;
  }
  return data.tables ?? (data.table ? [data.table] : []);
}

/** Commit the grid as one rewrite of the file's tables — one edit, one undo step. */
export function commitConfigurationTable(commit: ConfigurationTableCommit): Promise<ConfigurationEditResult> {
  return postParamEdit('api/configurations/table', commit);
}

/**
 * Which declaration an edit means: its label is the key, and the location it
 * was captured at follows so a model spread over several `.fluid.js` files
 * edits the right one (and a label declared twice still resolves).
 */
export type ParamTarget = { label: string; line?: number; filePath?: string };

/**
 * The variable a parameter binds, every file that reads it, and what a
 * delete would do to those reads — what the dialog warns or refuses with
 * before deleting, and how it learns a declaration is one it cannot rewrite.
 */
export function getParamUsage(target: ParamTarget): Promise<ParamUsage | null> {
  const query: Record<string, string | number> = { label: target.label };
  if (target.line != null) {
    query.line = target.line;
  }
  if (target.filePath) {
    query.filePath = target.filePath;
  }
  return getJson('api/params/usage', query);
}

/**
 * Declare a new parameter at the top of `part`'s callback body (the Add
 * dialog's Part choice — the file the part lives in takes the edit). A
 * parameter requires a part target unless assembly scope is requested; then
 * it lands in the current file's single assembly callback body. The variable it binds is derived from the label server-side —
 * only the file knows what names are free, so a clashing one gets a numeric
 * suffix rather than a refusal.
 *
 * `exposeAsProperty` (part scope only) has the same edit also declare a
 * `property()` named after that variable and valued with it, at the end of
 * the part body — one round trip, one render.
 */
export function addParam(
  param: ParamSpec,
  part: SourceLocation | null,
  scope: 'part' | 'assembly' = 'part',
  exposeAsProperty = false,
): Promise<ParamEditResponse> {
  const body = scope === 'assembly' ? { param, assembly: true } : part
    ? { param, part: { filePath: part.filePath, line: part.line, column: part.column } }
    : { param };
  return postParamEdit('api/params/add', exposeAsProperty && scope === 'part' ? { ...body, exposeAsProperty: true } : body);
}

/**
 * Rewrite the declaration `target` names. A new label renames the variable
 * the model reads after it, and follows both through every file that reads
 * them — the `insert()` overrides keyed by the label included.
 */
export function updateParam(target: ParamTarget, param: ParamSpec): Promise<ParamEditResponse> {
  return postParamEdit('api/params/update', { ...target, param });
}

/**
 * Delete a parameter's declaration. Its default value stands in for every
 * read of the variable and its `insert()` overrides are dropped, in every
 * file; the server refuses when the default cannot replace a read.
 */
export function removeParam(target: ParamTarget): Promise<ParamEditResponse> {
  return postParamEdit('api/params/remove', { ...target });
}

// ---------------------------------------------------------------------------
// Project (global) parameters — the exports of `*.params.js` files
// ---------------------------------------------------------------------------

/** Every params file's exports, as the server's catalog reads them. */
export function getGlobalParams(): Promise<GlobalParamsSnapshot | null> {
  return getJson('api/global-params');
}

/**
 * Write a project parameter's value: the declaration's default literal is
 * the value — there is no per-session override for a global, so this is a
 * source edit of the params file that re-renders the current model.
 */
export function setGlobalParam(file: string, label: string, value: unknown): Promise<ParamEditResponse> {
  return postParamEdit('api/global-params/set', { file, label, value });
}

/**
 * Declare a new project parameter at the top level of the params file at
 * `file` (absolute; a project-relative path is resolved server-side). The
 * file is created when it does not exist yet. `param.name` is the exported
 * identifier.
 */
export function addGlobalParam(file: string, param: ParamSpec): Promise<ParamEditResponse> {
  return postParamEdit('api/params/add', { param, file });
}

// ---------------------------------------------------------------------------
// Property declarations — the panel editing `property()` calls in the source
// ---------------------------------------------------------------------------

/** One `property()` declaration as the editor dialog wants it written: the value is source text. */
export type PropertySpec = {
  /** What the panel shows for the row. */
  label: string;
  /** The identifier the code reads the property by — derived from the label. */
  name: string;
  expression: string;
};

/** Which declaration an edit means — the name is the key; the location disambiguates. */
export type PropertyTarget = { name: string; line?: number; filePath?: string };

/** What the dialog seeds from and warns with — see `GET /api/properties/usage`. */
export type PropertyUsage = DeclarationUsageReport & {
  name: string;
  /** The declaration's label; null when the server could not read it. */
  label?: string | null;
  /** The value argument's source text; null when the server could not read it. */
  expression: string | null;
  variable: string | null;
  references: number;
  referenceLines: number[];
  editable: boolean;
  reason?: string;
};

export function getPropertyUsage(target: PropertyTarget): Promise<PropertyUsage | null> {
  const query: Record<string, string | number> = { name: target.name };
  if (target.line != null) {
    query.line = target.line;
  }
  if (target.filePath) {
    query.filePath = target.filePath;
  }
  return getJson('api/properties/usage', query);
}

/** Declare a new property at the end of `part`'s callback body, in the file the part lives in. */
export function addProperty(property: PropertySpec, part: SourceLocation): Promise<ParamEditResponse> {
  return postParamEdit('api/properties/add', {
    property,
    part: { filePath: part.filePath, line: part.line, column: part.column },
  });
}

/**
 * Rewrite the declaration `target` names. A new name is followed through
 * every `.properties.<name>` read of it, in every file, and renames the
 * variable the declaration binds after it.
 */
export function updateProperty(target: PropertyTarget, property: PropertySpec): Promise<ParamEditResponse> {
  return postParamEdit('api/properties/update', { ...target, property });
}

/**
 * Delete a property's declaration. Its value stands in for every read, in
 * every file; the server refuses when the value cannot replace a read.
 */
export function removeProperty(target: PropertyTarget): Promise<ParamEditResponse> {
  return postParamEdit('api/properties/remove', { ...target });
}
