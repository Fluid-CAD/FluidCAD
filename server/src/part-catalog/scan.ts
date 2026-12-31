import { platform } from '../../../lib/dist/platform/index.js';
import { normalizePath } from '../normalize-path.ts';
import { detectKind } from '../file-kind.ts';
import type { SceneHost } from '../host/scene-host.ts';
import { isAssemblyDefinition, isPartDefinition } from '../host/scene-host.ts';
import { readDeclaredUnit } from '../file-unit.ts';
import type { LengthUnit } from '../project-config.ts';
import { createParamRegistry, getParamRegistry, ModuleExports, setParamRegistry } from '../../../lib/dist/index.js';
import { GeneratedCatalog, type ScannedGeneratedFields } from './generated.ts';

/**
 * One parameter of a scanned definition — `ParamDefinition` minus
 * `sourceLocation` (irrelevant to the Insert dialog, and it would leak
 * project paths into a payload the UI never needs them in). `currentValue`
 * equals the declared default at scan time — the value the dialog form
 * prefills and diffs against.
 */
export type CatalogParamDef = {
  label: string;
  defaultValue: unknown;
  currentValue: unknown;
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

/**
 * One row of a scanned definition's `configurations()` table: the name
 * `insert(def, name)` takes and the `{ label: value }` cells it sets.
 */
export type CatalogConfiguration = {
  name: string;
  values: Record<string, unknown>;
};

/**
 * One insertable part discovered in a file: either a directly exported Part
 * value (`export const body = part(...)`) or an exported zero-arg-callable
 * factory whose return value is a Part (`export function bracket(w = 10) {...}`).
 */
export type ScannedPart = {
  exportName: string;
  /** The name the `part('name', …)` call registered — display only, NOT unique. */
  partName: string;
  kind: 'value' | 'factory';
  /** Id of the part's own container in `objects`. */
  rootId: string;
  /**
   * The part's rendered subtree (container + descendants, render order) in
   * the same wire shape as a `scene-rendered` result — the UI builds the
   * thumbnail mesh from it with the ordinary mesh factory.
   */
  objects: any[];
  /** The definition's `param()` interface — empty for parameterless/legacy exports. */
  params: CatalogParamDef[];
  /** The rows of the definition's `configurations()` table, in declaration order — empty when it has none. */
  configurations: CatalogConfiguration[];
  /** The files its build read that no import shows ({@link PartScanResult.moduleAssets}); empty for a part the module scene built. */
  assets: string[];
} & GeneratedEntryFields;

/**
 * The fields a generated definition's entry adds ({@link ScannedGeneratedFields},
 * `part-catalog/generated.ts`): `definitionKind: 'generated'`, its `schema`,
 * its images' `assetUrls` and `assetModules`. Absent on every other entry.
 *
 * A generated entry is read from its schema, never rendered (see
 * {@link GeneratedCatalog}): its `objects`, `instances`, `mates`,
 * `connectors`, `params`, `configurations` and `assets` are empty and its
 * `rootId` is `''` — unless the scan was asked to render generated
 * definitions (`ScanOptions.renderGenerated`, the packer), when they are
 * filled as for any other definition. Its values are the schema's
 * `params`, by id; it has no `param()` interface and no configurations.
 */
export type GeneratedEntryFields = Partial<ScannedGeneratedFields>;

/**
 * One insertable sub-assembly from a `.assembly.js` file: an exported
 * `assembly()` definition (`export const xAxis = assembly(...)`) or a
 * zero-arg-callable factory returning one (`export const xAxis = (w = 700)
 * => assembly(...)`). Consumed by `insert(xAxis)` / `insert(xAxis())` —
 * the same statement shape parts use. Legacy factories that `insert()`ed
 * directly into the enclosing scene are still detected, but their inserted
 * records now carry the definition-less flat shape only.
 */
export type ScannedSubAssembly = {
  exportName: string;
  kind: 'assembly';
  /**
   * Statement shape: 'value' → `insert(name)`, 'factory' → `insert(name())`.
   */
  exportKind: 'value' | 'factory';
  /** The assembly('name', …) display name, when the export is a definition. */
  assemblyName?: string;
  /** SerializedInstance[] of the factory's own scene (warm-start poses). */
  instances: any[];
  /** SerializedMate[] of the factory's own scene. */
  mates: any[];
  /** SerializedAssemblyConnector[] of the factory's own scene — absent pre-connector engines. */
  connectors?: any[];
  /**
   * The referenced parts' rendered subtrees (render order, deduped) — the
   * same wire shape the assembly view's part templates use, connectors
   * included, so the UI can pose instances and solve mates for a thumbnail.
   */
  objects: any[];
  /** The definition's `param()` interface — empty for parameterless/legacy exports. */
  params: CatalogParamDef[];
  /** The rows of the definition's `configurations()` table, in declaration order — empty when it has none. */
  configurations: CatalogConfiguration[];
  /** The files its build read that no import shows, its inserted parts' included ({@link PartScanResult.moduleAssets}). */
  assets: string[];
} & GeneratedEntryFields;

export type PartScanResult = {
  /** Normalized absolute path of the scanned file. */
  file: string;
  /**
   * The unit every part in this file is authored in — its `unit()`
   * statement, else the project unit (`fluidcad.json`, nearest one up from
   * the file), else mm. Read from the runtime registry after the module
   * evaluated; a module that fails to load falls back to a static read of
   * its `unit()` statement. `insert()` scales a part whose unit differs
   * from the consuming assembly's, so the Insert dialog badges those tiles.
   */
  unit: LengthUnit;
  parts: ScannedPart[];
  /** Sub-assembly factories — only ever found in `.assembly.js` files. */
  assemblies: ScannedSubAssembly[];
  /**
   * Exports that could not be evaluated to a part. Includes expected noise —
   * an assembly factory exported from a PART-kind file throws on its first
   * `insert()` because those scans run under a part scene — so callers
   * should present these quietly.
   */
  errors: { exportName: string | null; message: string }[];
  /** Project files whose mtimes gate a cached result (self included). */
  deps: string[];
  /**
   * The files the module read as it evaluated and its top-level scene built
   * that no import shows — a `load()`'s imported `.brep` and its sidecars, a
   * `text()`'s project font — as the engine recorded them
   * (`getRenderInputs`: absolute, listed whether or not they exist). Each
   * export's own build lists its reads under its `assets`: the engine starts
   * the record afresh with every scan scene. Empty on an engine that
   * predates the record. What a package ships beside its modules
   * (`PackageBuilder`).
   */
  moduleAssets: string[];
};

/**
 * The slice of the project engine's SceneManager the scanner drives. Kept
 * structural (like the server's own SceneManager type) because the manager
 * comes from the project's fluidcad install. The assembly members are
 * optional: an engine predating assemblies can still scan part files.
 */
export type ScanSceneManager = {
  startScene(): any;
  renderScene(scene: any): any;
  setCurrentFile(filePath: string): void;
  disposeScene?(scene: any): void;
  /**
   * Free several scenes in one pass — optional: an engine predating it frees
   * them scene by scene. One pass deletes a kernel handle two scenes'
   * wrappers share once; scene by scene, the second scene's delete fails and
   * leaves the rest of that scene unfreed.
   */
  disposeScenes?(scenes: any[]): void;
  /** The files read since the current scene started that no import shows — optional: may predate the record. */
  getRenderInputs?(): string[];
  startAssemblyScene?(): any;
  getAssemblyData?(scene: any): { instances: any[]; mates: any[]; connectors?: any[] } | null;
};

/**
 * Evaluate one candidate file and inspect its exports for parts.
 *
 * Runs the module through the host's real loader (Vite SSR — live-buffer
 * overlays and blocked-import checks apply exactly as in a render), then
 * duck-types each export: a Part value is recorded directly; a function
 * export is called with zero args in a scene of its own and its return value
 * checked. Duck-typing (`getType() === 'part'`) rather than `instanceof`
 * because the Part class comes from the project's fluidcad install, not
 * this server's copy.
 *
 * Deliberately evaluates under a PART scene: `insert()` hard-throws outside
 * an AssemblyScene, so exported assembly factories fail fast instead of
 * executing, and land in `errors`.
 *
 * Two kinds of export are never called: a class (a generator or feature
 * class shared beside its definition, lib `ModuleExports`) is skipped, and
 * a generated definition (`definePart`, `defineAssembly`) is listed from
 * its schema without building it unless `options.renderGenerated` asks
 * (see {@link GeneratedCatalog}).
 *
 * MUST be called with the OCC mutex held (see FluidCadServer.scanPartsInFile)
 * — it swaps the manager's current scene and the global param registry, and
 * restores both before returning.
 */
export async function scanFileForParts(
  host: SceneHost,
  sceneManager: ScanSceneManager,
  filePath: string,
  options: ScanOptions = {},
): Promise<PartScanResult> {
  const absPath = normalizePath(filePath);
  const projectUnit = options.projectUnit ?? 'mm';
  const result: PartScanResult = {
    file: absPath, unit: projectUnit, parts: [], assemblies: [], errors: [], deps: [], moduleAssets: [],
  };

  if (typeof host.loadModuleRaw !== 'function') {
    result.errors.push({ exportName: null, message: 'This host does not support part scanning.' });
    return result;
  }

  // `.assembly.js` files evaluate under ASSEMBLY scenes so their exported
  // factories can run their `insert()`/`mate()` calls — each factory's scene
  // then IS the sub-assembly. Part-kind files keep part scenes (their
  // top-level sketch/extrude statements are illegal in assembly scenes).
  const scanKind = detectKind(absPath);
  if (scanKind === 'drawing') {
    // Nothing is evaluated: a drawing draws parts, it declares none to insert.
    result.errors.push({ exportName: null, message: 'A drawing file holds no part or assembly to insert.' });
    return result;
  }
  const isAssemblyFile = scanKind === 'assembly';
  if (isAssemblyFile
    && (typeof sceneManager.startAssemblyScene !== 'function'
      || typeof sceneManager.getAssemblyData !== 'function')) {
    result.errors.push({ exportName: null, message: 'This engine predates assembly scanning.' });
    return result;
  }
  const startScanScene = () =>
    isAssemblyFile ? sceneManager.startAssemblyScene!() : sceneManager.startScene();

  const manager = sceneManager as any;
  const liveRegistry = getParamRegistry();
  const liveScene = manager.currentScene ?? null;
  const liveFile = manager.currentFile ?? '';
  // Scenes are disposed together at the end, in one pass: factories may share
  // module-level state (a reusable sketch, a cached solid), so freeing an
  // earlier export's OC shapes while a later export still evaluates could
  // read freed memory, and two scenes may hold wrappers over one kernel
  // handle (a copy of a module-level solid), which must be deleted once.
  const scannedScenes: any[] = [];

  try {
    createParamRegistry();
    sceneManager.setCurrentFile(absPath);
    host.invalidateModule();

    const moduleScene = startScanScene();
    scannedScenes.push(moduleScene);

    let mod: Record<string, any>;
    try {
      mod = await host.loadModuleRaw(absPath);
    } catch (err: any) {
      result.errors.push({ exportName: null, message: err?.message ?? String(err) });
      // The module never ran, so no registry declaration exists — read the
      // statement off the source instead (the UI still lists the file).
      result.unit = (await readDeclaredUnitOf(host, absPath)) ?? projectUnit;
      return result;
    }
    // A file's `unit()` statement declares during evaluation; the module
    // scene resolves it (root file = this file) — read it now, before the
    // per-export scenes below start fresh registries that no longer hold it.
    result.unit = sceneUnitOf(moduleScene) ?? projectUnit;

    // Top-level part() calls (direct exports among them) all landed in the
    // module scene; render it once before the factories run so their builds
    // can read module-level geometry in statement order.
    let moduleRendered: any[] = [];
    try {
      sceneManager.renderScene(moduleScene);
      moduleRendered = moduleScene.getRenderedObjects();
      result.moduleAssets = sceneManager.getRenderInputs?.() ?? [];
    } catch (err: any) {
      result.errors.push({ exportName: null, message: err?.message ?? String(err) });
      return result;
    }
    const renderedPools: any[][] = [moduleRendered];

    for (const [exportName, value] of Object.entries(mod)) {
      // A class is a declaration, never a factory: calling it throws.
      if (ModuleExports.isClass(value)) {
        continue;
      }
      // A generated definition, listed from its schema (not built), unless
      // the caller asked for the render (the packer's build check).
      const generated = GeneratedCatalog.isGenerated(value)
        ? GeneratedCatalog.fieldsOf(value, absPath, exportName)
        : null;
      if (generated && !options.renderGenerated) {
        recordGenerated(result, exportName, value, generated, isAssemblyFile);
        continue;
      }
      // OLD-engine value export: an eagerly built Part sitting in the module
      // scene. New engines export lazy definitions instead (next branch).
      if (isPartInstance(value)) {
        if (exportName === 'default') {
          result.errors.push({ exportName, message: DEFAULT_EXPORT_MESSAGE });
          continue;
        }
        recordPart(result, renderedPools, exportName, value, 'value', [], [], []);
        continue;
      }
      // Lazy part definition value export: materialize its default variant
      // in a scene of its own, under a fresh registry so the definition's
      // `param()` declarations are attributable to THIS export.
      if (isPartDefinition(value)) {
        if (exportName === 'default') {
          result.errors.push({ exportName, message: DEFAULT_EXPORT_MESSAGE });
          continue;
        }
        // A part rule refused it (a second part of a name in the file): no
        // body to list, its reason in errors.
        const refused = refusalOf(value);
        if (refused !== null) {
          result.errors.push({ exportName, message: refused });
          continue;
        }
        const defScene = startScanScene();
        scannedScenes.push(defScene);
        const exportRegistry = createParamRegistry();
        let built: any;
        try {
          built = value.materialize();
          sceneManager.renderScene(defScene);
          renderedPools.unshift(defScene.getRenderedObjects());
        } catch (err: any) {
          result.errors.push({ exportName, message: err?.message ?? String(err) });
          continue;
        }
        recordPart(
          result, renderedPools, exportName, built, 'value',
          collectedParams(built, exportRegistry), catalogConfigurations(exportRegistry),
          sceneManager.getRenderInputs?.() ?? [], generated,
        );
        continue;
      }
      const isDirectDefinition = isAssemblyFile && isAssemblyDefinition(value);
      if (!isDirectDefinition && typeof value !== 'function') {
        continue;
      }

      const factoryScene = startScanScene();
      scannedScenes.push(factoryScene);
      const exportRegistry = createParamRegistry();
      let returned: any = value;
      if (typeof value === 'function') {
        try {
          returned = await value();
        } catch (err: any) {
          result.errors.push({ exportName, message: err?.message ?? String(err) });
          continue;
        }
      }
      // assembly() definitions are LAZY — a factory return (or a direct
      // definition export) has created no records yet. Run the body at ROOT
      // scope in the scan scene, exactly how an entry-file render treats a
      // definition (declared grounding applies, no occurrence wrapper).
      const definition = isAssemblyFile && isAssemblyDefinition(returned) ? returned : null;
      if (definition) {
        try {
          definition.run();
        } catch (err: any) {
          result.errors.push({ exportName, message: err?.message ?? String(err) });
          continue;
        }
      }
      // A factory may return a lazy part definition — materialize it here so
      // the classification below sees a built Part either way.
      let builtPart: any = null;
      if (isPartDefinition(returned)) {
        const refused = refusalOf(returned);
        if (refused !== null) {
          result.errors.push({ exportName, message: refused });
          continue;
        }
        try {
          builtPart = returned.materialize();
        } catch (err: any) {
          result.errors.push({ exportName, message: err?.message ?? String(err) });
          continue;
        }
      } else if (isPartInstance(returned)) {
        builtPart = returned;
      }
      const isPart = builtPart != null;
      // A factory that inserted instances into its own scene is a
      // sub-assembly, whatever it returned (a definition ran above, a legacy
      // factory inserted directly — both land here).
      const assemblyData = !isPart && isAssemblyFile
        ? sceneManager.getAssemblyData!(factoryScene)
        : null;
      const isSubAssembly = assemblyData != null
        && Array.isArray(assemblyData.instances) && assemblyData.instances.length > 0;
      if (!isPart && !isSubAssembly) {
        continue;
      }
      if (exportName === 'default') {
        result.errors.push({ exportName, message: DEFAULT_EXPORT_MESSAGE });
        continue;
      }
      try {
        sceneManager.renderScene(factoryScene);
        renderedPools.unshift(factoryScene.getRenderedObjects());
      } catch (err: any) {
        result.errors.push({ exportName, message: err?.message ?? String(err) });
        continue;
      }
      // Everything the factory's scene read, from its call through its render.
      const assets = sceneManager.getRenderInputs?.() ?? [];
      if (isPart) {
        recordPart(
          result, renderedPools, exportName, builtPart, 'factory',
          collectedParams(builtPart, exportRegistry), catalogConfigurations(exportRegistry), assets,
        );
      } else {
        recordSubAssembly(result, renderedPools, exportName, assemblyData!, {
          exportKind: typeof value === 'function' ? 'factory' : 'value',
          assemblyName: typeof definition?.assemblyName === 'string' ? definition.assemblyName : undefined,
          params: catalogParams(exportRegistry.getDefinitions()),
          configurations: catalogConfigurations(exportRegistry),
          assets,
          generated,
        });
      }
    }

    result.deps = host.getModuleDependencies?.(absPath) ?? [];
    if (!result.deps.includes(absPath)) {
      result.deps.push(absPath);
    }
    return result;
  } finally {
    // Disposal is best-effort; a failure must not mask the scan result.
    if (typeof sceneManager.disposeScenes === 'function') {
      try {
        sceneManager.disposeScenes(scannedScenes);
      } catch {
        // Nothing more to free.
      }
    } else {
      for (const scene of scannedScenes) {
        try {
          sceneManager.disposeScene?.(scene);
        } catch {
          // The next scene is still freed.
        }
      }
    }
    setParamRegistry(liveRegistry);
    sceneManager.setCurrentFile(liveFile);
    if (liveScene) {
      manager.currentScene = liveScene;
    }
  }
}

export type ScanOptions = {
  /**
   * The unit a file without `unit()` is in when the engine cannot say —
   * an engine predating units, or a module that failed to evaluate.
   */
  projectUnit?: LengthUnit;
  /**
   * Build and render every generated definition with its defaults, as any
   * other definition is, besides reading its schema — the packer's check
   * that each builds. Off by default: the catalog reads generated
   * definitions from their schemas (see {@link GeneratedCatalog}).
   */
  renderGenerated?: boolean;
};

/**
 * A generated definition read from its schema, not built: a part entry for
 * a `definePart`, from any file (as part definitions are listed); an
 * assembly entry for a `defineAssembly`, from an `.assembly.js` file only
 * (as assembly definitions are). A part rule's refusal of a generated part
 * (a second part of a name in its file) is its error instead.
 */
function recordGenerated(
  result: PartScanResult,
  exportName: string,
  definition: any,
  generated: ScannedGeneratedFields,
  isAssemblyFile: boolean,
): void {
  if (exportName === 'default') {
    result.errors.push({ exportName, message: DEFAULT_EXPORT_MESSAGE });
    return;
  }
  if (generated.schema.kind === 'part') {
    const refused = refusalOf(definition);
    if (refused !== null) {
      result.errors.push({ exportName, message: refused });
      return;
    }
    result.parts.push({
      exportName,
      partName: typeof definition.partName === 'string' ? definition.partName : generated.schema.label,
      kind: 'value',
      rootId: '',
      objects: [],
      params: [],
      configurations: [],
      assets: [],
      ...generated,
    });
    return;
  }
  if (!isAssemblyFile) {
    return;
  }
  result.assemblies.push({
    exportName,
    kind: 'assembly',
    exportKind: 'value',
    assemblyName: typeof definition.assemblyName === 'string' ? definition.assemblyName : generated.schema.label,
    instances: [],
    mates: [],
    connectors: [],
    objects: [],
    params: [],
    configurations: [],
    assets: [],
    ...generated,
  });
}

/**
 * Why a part rule refuses a definition (lib `PartRules`: a second part of a
 * name in its file), or null — optional on engines predating the rules.
 */
function refusalOf(definition: unknown): string | null {
  return (definition as { getRefusal?: () => string | null }).getRefusal?.() ?? null;
}

const DEFAULT_EXPORT_MESSAGE =
  'Default exports are not insertable yet — export it with a name.';

/**
 * A scan scene's unit, or null on an engine whose scenes have no `unit`
 * accessor (the project's fluidcad install predates units).
 */
function sceneUnitOf(scene: unknown): LengthUnit | null {
  const unit = (scene as { unit?: unknown } | null | undefined)?.unit;
  return typeof unit === 'string' ? (unit as LengthUnit) : null;
}

/** Static fallback: the file's `unit()` literal from its live buffer or disk. */
async function readDeclaredUnitOf(host: SceneHost, absPath: string): Promise<LengthUnit | null> {
  let code = host.getBuffer(absPath);
  if (code === null) {
    try {
      code = await platform.files.readTextLater(absPath);
    } catch {
      return null;
    }
  }
  try {
    return await readDeclaredUnit(code);
  } catch {
    // An unparseable file has no readable declaration; the load error above
    // already tells the user what is wrong with it.
    return null;
  }
}

/** Duck-typed Part check — safe across fluidcad module instances/versions. */
function isPartInstance(value: unknown): boolean {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const obj = value as any;
  try {
    return typeof obj.getType === 'function' && obj.getType() === 'part';
  } catch {
    return false;
  }
}

function partDisplayName(part: any, fallback: string): string {
  if (typeof part.partName === 'string' && part.partName.length > 0) {
    return part.partName;
  }
  try {
    const name = part.serialize?.()?.name;
    if (typeof name === 'string' && name.length > 0) {
      return name;
    }
  } catch {
    // Fall through to the export name.
  }
  return fallback;
}

/**
 * Attribute a Part to its rendered subtree. Pools are searched newest-first:
 * a factory usually creates its part in its own scene, but it may also return
 * a part built at module level (or by an earlier export) through shared state.
 */
function recordPart(
  result: PartScanResult,
  renderedPools: any[][],
  exportName: string,
  part: any,
  kind: 'value' | 'factory',
  params: CatalogParamDef[],
  configurations: CatalogConfiguration[],
  assets: string[],
  generated: ScannedGeneratedFields | null = null,
): void {
  const rootId: string | undefined = part.id;
  if (typeof rootId !== 'string' || rootId.length === 0) {
    result.errors.push({ exportName, message: 'Part has no scene id — cannot extract its geometry.' });
    return;
  }
  for (const pool of renderedPools) {
    const subtree = extractSubtree(pool, rootId);
    if (subtree) {
      result.parts.push({
        exportName,
        partName: partDisplayName(part, exportName),
        kind,
        rootId,
        objects: subtree,
        params,
        configurations,
        assets,
        ...(generated ?? {}),
      });
      return;
    }
  }
  result.errors.push({ exportName, message: 'Part was not found in the rendered scene.' });
}

/**
 * A scanned definition's parameter interface — the export's own throwaway
 * registry, snapshotted after its build (scan builds run unscoped, so every
 * `param()` the definition declared landed there).
 */
function collectedParams(_builtPart: any, registry: { getDefinitions(): any[] }): CatalogParamDef[] {
  // A project parameter the part imports from a `*.params.js` file registers
  // as `kind: 'global'` — the project's, never this definition's interface.
  return catalogParams(registry.getDefinitions().filter(def => def.kind !== 'global'));
}

/**
 * The `configurations()` table the definition declared while it ran, read
 * off the export's throwaway registry: one entry per row, in declaration
 * order. Empty on an engine whose registry predates configurations.
 */
function catalogConfigurations(registry: { getConfigurations?(): any }): CatalogConfiguration[] {
  if (typeof registry.getConfigurations !== 'function') {
    return [];
  }
  const summary = registry.getConfigurations();
  const names: unknown = summary?.names;
  if (!Array.isArray(names)) {
    return [];
  }
  return names
    .filter((name): name is string => typeof name === 'string')
    .map(name => ({ name, values: { ...(summary.rows?.[name] ?? {}) } }));
}

/** Strip a ParamDefinition to the wire subset (drop sourceLocation). */
function catalogParams(definitions: any[]): CatalogParamDef[] {
  return definitions.map(def => ({
    label: def.label,
    defaultValue: def.defaultValue,
    currentValue: def.currentValue,
    controlType: def.controlType,
    ...(def.description != null ? { description: def.description } : {}),
    ...(def.group != null ? { group: def.group } : {}),
    ...(def.min != null ? { min: def.min } : {}),
    ...(def.max != null ? { max: def.max } : {}),
    ...(def.step != null ? { step: def.step } : {}),
    ...(def.options != null ? { options: def.options } : {}),
    ...(def.multi != null ? { multi: def.multi } : {}),
    ...(def.multiControlType != null ? { multiControlType: def.multiControlType } : {}),
  }));
}

/**
 * Record a sub-assembly: its instances/mates travel verbatim, plus one
 * rendered subtree per DISTINCT referenced part (instances of the same part
 * share a template, exactly like the assembly view). Parts may have been
 * built in the factory's own scene, at module level, or by an earlier
 * export — pools are searched newest-first.
 */
function recordSubAssembly(
  result: PartScanResult,
  renderedPools: any[][],
  exportName: string,
  data: { instances: any[]; mates: any[]; connectors?: any[] },
  shape: {
    exportKind: 'value' | 'factory';
    assemblyName?: string;
    params: CatalogParamDef[];
    configurations: CatalogConfiguration[];
    assets: string[];
    generated?: ScannedGeneratedFields | null;
  },
): void {
  const objects: any[] = [];
  const seenParts = new Set<string>();
  for (const inst of data.instances) {
    const partId = inst?.partId;
    if (typeof partId !== 'string' || partId.length === 0 || seenParts.has(partId)) {
      continue;
    }
    seenParts.add(partId);
    let subtree: any[] | null = null;
    for (const pool of renderedPools) {
      subtree = extractSubtree(pool, partId);
      if (subtree) {
        break;
      }
    }
    if (!subtree) {
      result.errors.push({
        exportName,
        message: `Part "${inst?.partName ?? partId}" was not found in the rendered scene.`,
      });
      continue;
    }
    objects.push(...subtree);
  }
  result.assemblies.push({
    exportName,
    kind: 'assembly',
    exportKind: shape.exportKind,
    assemblyName: shape.assemblyName,
    instances: data.instances,
    mates: data.mates,
    connectors: data.connectors ?? [],
    objects,
    params: shape.params,
    configurations: shape.configurations,
    assets: shape.assets,
    ...(shape.generated ?? {}),
  });
}

/** The rendered entries of `rootId` and all its descendants, in render order. */
function extractSubtree(rendered: any[], rootId: string): any[] | null {
  if (!rendered.some(o => o?.id === rootId)) {
    return null;
  }
  const childrenByParent = new Map<string, string[]>();
  for (const obj of rendered) {
    if (obj?.parentId) {
      const list = childrenByParent.get(obj.parentId) ?? [];
      list.push(obj.id);
      childrenByParent.set(obj.parentId, list);
    }
  }
  const members = new Set<string>([rootId]);
  const queue = [rootId];
  while (queue.length > 0) {
    const id = queue.pop()!;
    for (const child of childrenByParent.get(id) ?? []) {
      if (!members.has(child)) {
        members.add(child);
        queue.push(child);
      }
    }
  }
  return rendered.filter(o => members.has(o?.id));
}
