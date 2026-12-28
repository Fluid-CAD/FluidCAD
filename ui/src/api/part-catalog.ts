// Part catalog (assembly Insert dialog).

import type { LengthUnit } from '../units/units';
import type {
  SceneObjectRender,
  SerializedAssemblyConnector,
  SerializedAssemblyInstance,
  SerializedAssemblyMate,
} from '../types';
import { engineImages } from '../engine-transport/engine-images';
import { engineFetch } from '../engine-transport/engine-transport';
import type { NewVariable } from './wire';
import { getJson, JSON_HEADERS, postAcked, postJson } from './internal/http';
import type { FeatureLayoutItem, FeatureScalarParam, FeatureStaticItem } from './custom-features';
import type { PackageRef } from './packages';

export type CatalogFileEntry = {
  /** Project-relative path, for display; `@scope/name/<module>` for a package's file. */
  path: string;
  absPath: string;
  /** The installed package the file belongs to; absent for the project's own. */
  package?: PackageRef;
  /**
   * The unit the file's parts are authored in (its `unit()` statement, else
   * the project unit) — read statically; absent on servers predating units.
   */
  unit?: LengthUnit;
};

/** Values a `param()` can resolve to — what the Insert dialog's form posts. */
export type CatalogParamValue = string | number | boolean | (string | number)[];

/**
 * Verbatim source text an Edit-parameters expression field committed
 * (`width - 160`) — rendered as-is into the `insert()` argument. Tagged,
 * because a plain string is always a string VALUE (quoted on write).
 */
export type CatalogParamExpr = { expr: string };

/**
 * One parameter of a scanned definition — `ParamDefinition` minus its
 * sourceLocation. `currentValue` equals the declared default at scan time:
 * the form prefill and the diff baseline.
 */
export type CatalogParamDef = {
  label: string;
  defaultValue: CatalogParamValue;
  currentValue: CatalogParamValue;
  controlType: string;
  description?: string;
  group?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: { label: string; value: string | number }[];
  multi?: boolean;
  multiControlType?: string;
};

export type CatalogPart = {
  exportName: string;
  /** The `part('name', …)` display name — NOT unique across the project. */
  partName: string;
  kind: 'value' | 'factory';
  /** Id of the part's own container within `objects`. */
  rootId: string;
  /** The part's rendered subtree in scene-rendered wire shape (thumbnail input). */
  objects: SceneObjectRender[];
  /** The definition's `param()` interface — absent on servers predating parameters. */
  params?: CatalogParamDef[];
  /** The definition's `configurations()` rows, in table order — empty or absent without a table. */
  configurations?: CatalogConfiguration[];
} & CatalogGeneratedFields;

/**
 * What a generated definition's catalog entry (`definePart`,
 * `defineAssembly`) carries beside the usual fields: it is listed from its
 * schema, never built — its `objects` and `params` are empty, and its tile
 * shows its icon. Absent on every other entry.
 */
export type CatalogGeneratedFields = {
  definitionKind?: 'generated';
  /** The definition's values by id, its dialog, label, icon and description. */
  schema?: GeneratedSchema;
  /** Where each image the schema declares is served, by the module it resolves against. */
  assetUrls?: GeneratedAssetUrls;
};

/**
 * A generated definition's schema (lib `GeneratedSchema`): the interface an
 * insert takes (`params`, by id — the same declarations a custom feature's
 * metadata has), its dialog (`layout`, `width`, `aside`), its toolbar entry
 * (`label`, `icon`, `description`). Image paths resolve against the
 * definition's module (`icon`, and `layout` and `aside` when `assetBase`
 * says `definition` for them) or the class's (option pictures, the values'
 * asides, a borrowed layout or aside).
 */
export type GeneratedSchema = {
  kind: 'part' | 'assembly';
  definitionKind: 'generated';
  /** The definition's id — what `generated.definition` names on its instances and occurrences. */
  id: string;
  label: string;
  description?: string;
  icon?: string;
  params: Record<string, FeatureScalarParam>;
  layout: FeatureLayoutItem[];
  width?: 'wide' | 'wider';
  aside?: FeatureStaticItem[];
  /** The connectors every insert of a generated part carries; empty for an assembly. */
  connectors: string[];
  /** Which module `layout`'s images, and `aside`'s when there is one, resolve against (`aside` absent: the class's). */
  assetBase: { layout: 'definition' | 'class'; aside?: 'definition' | 'class' };
};

/** Each image a generated schema declares, by the module it resolves against: the path as declared → its URL. */
export type GeneratedAssetUrls = Record<'definition' | 'class', Record<string, string>>;

/**
 * One generated definition the project can insert, as the assembly
 * toolbar's Custom dropdown lists it (`GET /api/part-catalog/generated`).
 */
export type GeneratedCatalogEntry = {
  /** The defining module, absolute — what an insert names. */
  file: string;
  /** Project-relative, or `@scope/name/<module>` for a package's file. */
  path: string;
  exportName: string;
  kind: 'part' | 'assembly';
  schema: GeneratedSchema;
  assetUrls: GeneratedAssetUrls;
  unit: LengthUnit;
  /** The installed package it comes from (a library offer pins on Apply); absent for the project's own. */
  package?: PackageRef;
};

/**
 * Every generated definition the project can insert — its own, its pinned
 * packages', the library's offers — read from their schemas, never built.
 * Null when the server can't answer.
 */
export async function getGeneratedCatalog(signal?: AbortSignal): Promise<GeneratedCatalogEntry[] | null> {
  const data = await getJson<{ entries: GeneratedCatalogEntry[] }>('api/part-catalog/generated', undefined, signal);
  if (!data?.entries) {
    return null;
  }
  await engineImages.load('generated', data.entries.flatMap(generatedImageUrls));
  return data.entries;
}

function generatedImageUrls({ assetUrls }: Pick<CatalogGeneratedFields, 'assetUrls'>): string[] {
  return assetUrls ? [...Object.values(assetUrls.definition), ...Object.values(assetUrls.class)] : [];
}

/**
 * A sub-assembly from a `.assembly.js` file: an exported `assembly()`
 * definition (or a factory returning one) — inserted with the same
 * `insert(name)` / `insert(name())` statement shape parts use.
 */
export type CatalogAssembly = {
  exportName: string;
  kind: 'assembly';
  /**
   * Statement shape: 'value' → `insert(name)`, 'factory' → `insert(name())`.
   * Absent on servers predating assembly() definitions (legacy factories) —
   * fall back to 'factory'.
   */
  exportKind?: 'value' | 'factory';
  /** The assembly('name', …) display name, when the export is a definition. */
  assemblyName?: string;
  /** Warm-start poses; the thumbnail runs the mate solver over them. */
  instances: SerializedAssemblyInstance[];
  mates: SerializedAssemblyMate[];
  /** The assembly's own connectors (mate frames) — absent on servers predating them. */
  connectors?: SerializedAssemblyConnector[];
  /** One rendered subtree per distinct referenced part (connectors included). */
  objects: SceneObjectRender[];
  /** The definition's `param()` interface — absent on servers predating parameters. */
  params?: CatalogParamDef[];
  /** The definition's `configurations()` rows, in table order — empty or absent without a table. */
  configurations?: CatalogConfiguration[];
} & CatalogGeneratedFields;

export type CatalogEntryKind = 'value' | 'factory' | 'assembly';

/** One row of a scanned definition's `configurations()` table: the name `insert(def, name)` takes and the cells it sets. */
export type CatalogConfiguration = { name: string; values: Record<string, CatalogParamValue> };

export type CatalogScanResult = {
  file: string;
  /**
   * The unit every part in the file is in, as the engine resolved it —
   * `insert()` scales a part whose unit differs from the assembly's, so the
   * dialog badges such tiles. Absent on servers predating units.
   */
  unit?: LengthUnit;
  parts: CatalogPart[];
  assemblies: CatalogAssembly[];
  /** Exports that didn't evaluate to a part — benign noise included. */
  errors: { exportName: string | null; message: string }[];
};

/** The project's candidate part files (content mentions `part(`). */
export async function getPartCatalogFiles(
  signal?: AbortSignal,
): Promise<CatalogFileEntry[] | null> {
  const data = await getJson<{ files: CatalogFileEntry[] }>('api/part-catalog/files', undefined, signal);
  return data?.files ?? null;
}

/** Evaluate one candidate file server-side and list its exported parts. */
export async function scanPartCatalogFile(
  absPath: string,
  signal?: AbortSignal,
): Promise<CatalogScanResult | null> {
  const result = await postJson<CatalogScanResult>('api/part-catalog/scan', { file: absPath }, signal);
  if (result) {
    await engineImages.load(`generated:${absPath}`, [...result.parts ?? [], ...result.assemblies ?? []].flatMap(generatedImageUrls));
  }
  return result;
}

/** One entry of the Insert dialog's basket. */
export type CatalogInsertRequest = {
  file: string;
  exportName: string;
  kind: CatalogEntryKind;
  /**
   * The values that differ from the chosen row's (the defaults' without one)
   * — rendered as insert()'s override object.
   */
  params?: Record<string, CatalogParamValue | CatalogParamExpr>;
  /** A row of the definition's `configurations()` table — `insert(def, 'Name', …)`; absent for Default. */
  configuration?: string;
  /** Where the instance goes, in the assembly's unit — written as `.translate(x, y, z)`; absent for the origin. */
  position?: [number, number, number];
};

/**
 * Write `const <name> = insert(<export>, {…})` statements (plus imports)
 * into the current assembly file — the whole basket as ONE edit, so N
 * inserts cost one editor round trip and one re-render. Failure bodies
 * surface their reason — a refusal is shown in the dialog, not swallowed.
 */
export async function insertCatalogParts(
  inserts: CatalogInsertRequest[],
  newVariables?: NewVariable[],
): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/part-catalog/insert', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ inserts, newVariables }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: body?.reason ?? body?.error ?? `Request failed (${res.status})` };
    }
    return body ?? { success: false, reason: 'Empty server response' };
  } catch {
    return { success: false, reason: 'Could not reach the FluidCAD server' };
  }
}

/**
 * Rename an inserted instance or occurrence: its `insert()` statement's
 * `.name('…')` chain, the variable the statement binds — named after the
 * new name — and every read of it, in the other files of the project too.
 * `defaultName` is what the row shows without a `.name()`; renaming to it
 * drops the chain.
 */
export async function renameInstance(
  sourceLocation: { filePath: string; line: number },
  name: string,
  defaultName: string,
  /** The assembly-view row the rename comes from (an instance's or occurrence's id): the server refuses an engine-owned one (G8). */
  row?: string,
): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/rename-instance', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ filePath: sourceLocation.filePath, sourceLine: sourceLocation.line, name, defaultName, ...(row ? { row } : {}) }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: body?.reason ?? body?.error ?? `Request failed (${res.status})` };
    }
    return body ?? { success: false, reason: 'Empty server response' };
  } catch {
    return { success: false, reason: 'Could not reach the FluidCAD server' };
  }
}

/**
 * Set (0 < t ≤ 1) or drop (null, or 0) the `.transparent(t)` call of the
 * `insert()` statement at `sourceLocation` — the parts panel's
 * Transparency…. Acked: a refusal (an expression argument, a statement in
 * another file, an out-of-date line) comes back as the reason.
 */
export async function setInstanceTransparency(
  sourceLocation: { filePath: string; line: number },
  transparency: number | null,
  /** The instance's id — see {@link renameInstance}'s `row`. */
  row?: string,
): Promise<{ success: boolean; reason?: string }> {
  return postAcked('api/set-instance-transparency', {
    filePath: sourceLocation.filePath,
    sourceLine: sourceLocation.line,
    transparency,
    ...(row ? { row } : {}),
  });
}

/**
 * Merge changed parameter values into an inserted instance's/occurrence's
 * `insert()` statement (second argument). `set` carries ONLY the labels the
 * user changed — untouched entries (expressions included) survive verbatim.
 * `unset` labels are REMOVED from the argument (reset to the declared
 * default); the whole argument drops when its last entry goes.
 * `configuration` rewrites the statement's row name — `null` (or
 * `'Default'`) removes it; left out, the name stays as written.
 */
export async function updateInsertParams(
  filePath: string,
  sourceLine: number,
  set: Record<string, CatalogParamValue | CatalogParamExpr>,
  unset: string[] = [],
  newVariables?: NewVariable[],
  configuration?: string | null,
  /** The instance's or occurrence's id — see {@link renameInstance}'s `row`. */
  row?: string,
): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/update-insert-params', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        filePath, sourceLine, set, unset, newVariables,
        ...(configuration !== undefined ? { configuration } : {}),
        ...(row ? { row } : {}),
      }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: body?.reason ?? body?.error ?? `Request failed (${res.status})` };
    }
    return body ?? { success: false, reason: 'Empty server response' };
  } catch {
    return { success: false, reason: 'Could not reach the FluidCAD server' };
  }
}
