import { init, type FluidCADOptions } from "../index.js";
import { createParamRegistry, getParamRegistry } from "../param-registry.js";
import { SessionParamOverrides } from "../session-param-overrides.js";
import { createManager } from "../scene-manager.js";
import { setAssetProvider } from "../io/file-import.js";
import { FontRegistry } from "../io/font-registry.js";
import { BreakpointHit } from "../common/breakpoint-hit.js";
import { ModuleExports } from "../common/module-exports.js";
import { warnConfigurationRun } from "../features/param-overrides.js";
import { PartDefinition } from "../features/part-definition.js";
import { GeneratedPartDefinition } from "../sdk/define-part.js";
import { GeneratedAssemblyDefinition } from "../sdk/define-assembly.js";
import { Scene, type RenderDetail } from "../rendering/scene.js";
import type { ParamOverrides, ParamVal } from "../param-registry.js";
import type { ExportOptions } from "../io/file-export.js";
import type { MeasureEntityRef } from "../oc/measure/measure-types.js";
import { installEngineNamespaces } from "./linking.js";
import { DEFAULT_LENGTH_UNIT, parseLengthUnit, type LengthUnit } from "../units/units.js";
import { mergeMaterials, resolveMaterial, type Material, type ProjectMaterials } from "../common/materials.js";
import { resolveAppearance } from "../common/appearances.js";
import {
  VIEWER_PROTOCOL_VERSION,
  type BrowserObjectBuildError,
  type BrowserRenderResult,
  type BrowserSceneKind,
  type BrowserRenderOptions,
  type EngineInfo,
  type GeneratedOutcome,
} from "./types.js";

type SceneManagerInstance = ReturnType<typeof createManager>;

/** The project descriptor the desktop reads at a project root; a share link ships `{ "unit", "materials" }` of it. */
const PROJECT_CONFIG_FILENAME = "fluidcad.json";

/**
 * The project unit for one project install — see {@link BrowserEngineHost.setProject}.
 * Exported for tests; hosts go through setProject().
 */
export function resolveProjectUnit(
  explicit: string | null | undefined,
  projectConfig: Uint8Array | undefined,
  fallback: LengthUnit,
): LengthUnit {
  if (explicit !== undefined && explicit !== null) {
    try {
      return parseLengthUnit(explicit);
    } catch {
      return fallback;
    }
  }
  if (projectConfig) {
    try {
      const parsed = JSON.parse(new TextDecoder().decode(projectConfig)) as { unit?: unknown };
      if (parsed && typeof parsed === "object" && parsed.unit !== undefined && parsed.unit !== null) {
        return parseLengthUnit(parsed.unit);
      }
    } catch {
      // Not JSON, or not a length unit: the desktop warns and uses mm; here the boot unit stands in.
    }
  }
  return fallback;
}

/**
 * The project materials for one project install — the `materials` map of
 * `fluidcad.json` as a share link or a package carries it, resolved like the
 * unit: an explicit map (a package manifest's) wins, else the project's
 * own file, else none. The desktop validates the map and reports a bad
 * entry as a config error; here, without a channel for it, an entry that is
 * not `{ name: string, density: number > 0 }` is skipped and the rest
 * stand, so one typo never hides the whole table from a viewer.
 * Exported for tests; hosts go through setProject().
 */
export function resolveProjectMaterials(
  explicit: ProjectMaterials | null | undefined,
  projectConfig: Uint8Array | undefined,
): ProjectMaterials | null {
  if (explicit !== undefined && explicit !== null) {
    return sanitizeProjectMaterials(explicit);
  }
  if (projectConfig) {
    try {
      const parsed = JSON.parse(new TextDecoder().decode(projectConfig)) as { materials?: unknown };
      if (parsed && typeof parsed === "object") {
        return sanitizeProjectMaterials(parsed.materials);
      }
    } catch {
      // Not JSON: the desktop warns; here the built-ins alone stand.
    }
  }
  return null;
}

function sanitizeProjectMaterials(raw: unknown): ProjectMaterials | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const materials: ProjectMaterials = {};
  let any = false;
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    const entry = value as { name?: unknown; density?: unknown; densityUnit?: unknown } | null;
    if (id.trim() === "" || !entry || typeof entry !== "object") {
      continue;
    }
    if (typeof entry.name !== "string" || typeof entry.density !== "number" || !Number.isFinite(entry.density) || entry.density <= 0) {
      continue;
    }
    materials[id] = {
      name: entry.name,
      density: entry.density,
      ...(typeof entry.densityUnit === "string" ? { densityUnit: entry.densityUnit as Material["densityUnit"] } : {}),
    };
    any = true;
  }
  return any ? materials : null;
}

/**
 * Duck-typed check for a fluidcad `assembly()` definition, mirroring the
 * server's scene-host.ts: `getType() === 'assembly'` plus a `run()`.
 */
function isAssemblyDefinition(value: unknown): value is { run: () => unknown } {
  if (!value || typeof value !== "object") {
    return false;
  }
  const obj = value as { getType?: () => string; run?: () => unknown };
  try {
    return typeof obj.getType === "function" && obj.getType() === "assembly" && typeof obj.run === "function";
  } catch {
    return false;
  }
}

/**
 * Duck-typed check for a fluidcad `drawing()` definition, as
 * {@link isAssemblyDefinition}'s: `getType() === 'drawing'` plus a `run()`.
 */
function isDrawingDefinition(value: unknown): value is { run: () => unknown } {
  if (!value || typeof value !== "object") {
    return false;
  }
  const obj = value as { getType?: () => string; run?: () => unknown };
  try {
    return typeof obj.getType === "function" && obj.getType() === "drawing" && typeof obj.run === "function";
  } catch {
    return false;
  }
}

/** Mirrors the server's detectKind (file-kind.ts): the suffix names the scene kind; anything that is neither an assembly nor a drawing is a part. */
export function detectSceneKind(entryPath: string): BrowserSceneKind {
  if (entryPath.endsWith(".assembly.js")) {
    return "assembly";
  }
  return entryPath.endsWith(".drawing.js") ? "drawing" : "part";
}

/**
 * Evaluates the current model "module" and returns its namespace. In the
 * viewer this imports a freshly compiled Blob URL — a new URL per call is the
 * browser-native equivalent of the desktop host's invalidateModule(); the
 * host calls it once per render pass.
 */
export type ModuleEvaluator = () => Promise<Record<string, unknown>>;

/**
 * The browser-side counterpart of FluidCadServer for a read-only viewer: one
 * model, one implicit session. Owns the render loop the desktop server runs
 * (fluidcad-server.ts processFileInternal) — fresh scene + param registry per
 * pass, scene compare for incremental rebuilds, param-override settling — and
 * the read-only command surface (params, rollback, recompute, properties,
 * measure, export, hit-test). Module compilation is injected via
 * ModuleEvaluator: bundling strategy belongs to the viewer, execution
 * semantics belong here.
 */
export class BrowserEngineHost {
  private manager: SceneManagerInstance | null = null;
  private evaluator: ModuleEvaluator | null = null;
  private previousScene: Scene | null = null;
  /** The session's Parameters-panel values, keyed by part + label, with their baselines. */
  private overrides = new SessionParamOverrides();
  /** The configuration the next pass renders; null is the literals (`Default`). */
  private activeConfiguration: string | null = null;
  /**
   * The values the next pass renders each generated export with, by export
   * name (see {@link setGeneratedValues}); an export not here renders its
   * defaults.
   */
  private generatedValues = new Map<string, Record<string, unknown>>();
  private lastBreakpointHit = false;
  private lastRollbackStop = -1;
  private entryPath = "/model.fluid.js";
  /** The project unit init() booted with — what a project without its own `fluidcad.json` follows. */
  private bootUnit: LengthUnit = DEFAULT_LENGTH_UNIT;
  /** The project's `materials` map (`fluidcad.json`, or a manifest's) — see {@link setProject}. */
  private projectMaterials: ProjectMaterials | null = null;

  static engineInfo(): EngineInfo {
    const version = (globalThis as { __FLUIDCAD_VERSION__?: string }).__FLUIDCAD_VERSION__;
    return { protocolVersion: VIEWER_PROTOCOL_VERSION, engineVersion: version ?? "dev" };
  }

  /**
   * Boot the kernel (OCJS + fonts + scene manager) and expose the linking
   * namespaces. `options.unit` is the project unit a project without its
   * own `fluidcad.json` follows (a hub host seeds it from the package
   * manifest); absent → mm. Each {@link setProject} may refine it from the
   * project itself, and `BrowserRenderResult.unit` then reports what the
   * viewer should display in.
   */
  async init(options?: FluidCADOptions): Promise<EngineInfo> {
    installEngineNamespaces();
    this.manager = await init(options);
    this.bootUnit = this.manager.projectUnit;
    return BrowserEngineHost.engineInfo();
  }

  /**
   * Install the model's project: asset bytes served through the existing
   * AssetProvider hook (imports, project fonts), the entry path used for
   * setCurrentFile, and the project unit — what a file without a `unit()`
   * statement, and every assembly, is measured in. Resolved the way the
   * desktop resolves it, without a filesystem: `options.unit` (a package
   * manifest's unit) wins, else the project's own `fluidcad.json`
   * (`{ "unit": "in" }`, as a share link carries it), else the unit init()
   * booted with, which is mm unless the host said otherwise. A
   * `fluidcad.json` whose unit is not a length unit is ignored, matching the
   * desktop's "use mm" fallback. The project materials follow the same
   * rule (`options.materials`, else the file's `materials` map, else none —
   * see {@link resolveProjectMaterials}). Text values are encoded as UTF-8.
   * Project fonts opened for an earlier project are forgotten: the same
   * path may hold another font now.
   *
   * `options.fileUnits` is a package manifest's per-file `unit()`
   * declarations, by package path. The model runs as one bundled module, so
   * a `unit()` call can't tell which file it is in: the desktop reads each
   * file's own statement, and here the manifest's static read of the same
   * statements stands in for them (see {@link BrowserEngineHost.fileUnitsOf}).
   * A file it names then measures in its unit, and its `unit()` call is
   * accepted rather than refused.
   */
  setProject(
    files: Record<string, string | Uint8Array>,
    entryPath: string,
    options?: { unit?: string | null; fileUnits?: Record<string, string> | null; materials?: ProjectMaterials | null },
  ): void {
    this.entryPath = entryPath.startsWith("/") ? entryPath : "/" + entryPath;
    const encoder = new TextEncoder();
    const bytes = new Map<string, Uint8Array>();
    for (const [path, content] of Object.entries(files)) {
      const key = path.startsWith("/") ? path.slice(1) : path;
      bytes.set(key, typeof content === "string" ? encoder.encode(content) : content);
    }
    setAssetProvider((relPath) => bytes.get(relPath) ?? null, () => bytes.keys());
    FontRegistry.forgetLocalFiles();
    if (this.manager) {
      this.manager.projectUnit = resolveProjectUnit(options?.unit, bytes.get(PROJECT_CONFIG_FILENAME), this.bootUnit);
      this.manager.knownFileUnits = BrowserEngineHost.fileUnitsOf(options?.fileUnits);
    }
    this.projectMaterials = resolveProjectMaterials(options?.materials, bytes.get(PROJECT_CONFIG_FILENAME));
  }

  /** @deprecated The name of {@link setProject} through 0.1.0, kept for hosts written against it. */
  setWorkspace(
    files: Record<string, string | Uint8Array>,
    entryPath: string,
    options?: { unit?: string | null; fileUnits?: Record<string, string> | null; materials?: ProjectMaterials | null },
  ): void {
    this.setProject(files, entryPath, options);
  }

  /**
   * A package manifest's `fileUnits` (package path → the unit its `unit()`
   * statement names) keyed the way the host names files to the engine: a
   * leading `/`, as {@link setProject} sets the entry. An entry whose unit
   * is not a length unit is skipped, so that file follows the project unit
   * as it would without a statement.
   */
  static fileUnitsOf(fileUnits: Record<string, string> | null | undefined): Map<string, LengthUnit> {
    const units = new Map<string, LengthUnit>();
    if (!fileUnits || typeof fileUnits !== "object" || Array.isArray(fileUnits)) {
      return units;
    }
    for (const [path, unit] of Object.entries(fileUnits)) {
      if (path.trim() === "") {
        continue;
      }
      try {
        units.set(path.startsWith("/") ? path : "/" + path, parseLengthUnit(unit));
      } catch {
        // Not a length unit: the file follows the project unit.
      }
    }
    return units;
  }

  /**
   * The merged materials list for the installed project: the built-ins
   * followed by the project's own (`source: 'project'`), the same list the
   * desktop's `GET /api/materials` answers — what a viewer's material
   * dropdown or mass readout resolves a part's `.material(id)` against.
   */
  getMaterials(): Material[] {
    return mergeMaterials(this.projectMaterials);
  }

  /** The material a part's `.material(id)` names in this project, or undefined for an unknown id. */
  resolveMaterial(id: string): Material | undefined {
    return resolveMaterial(id, this.projectMaterials);
  }

  /** Swap in a newly compiled model module. The next render() evaluates it. */
  setModuleEvaluator(evaluator: ModuleEvaluator): void {
    this.evaluator = evaluator;
  }

  /**
   * One full render pass, ported from FluidCadServer.processFileInternal:
   * fresh scene and param registry (with the session's overrides against
   * their baselines), module eval + calling exported functions (LocalSceneHost
   * parity), settle param bookkeeping, compare against the previous scene for
   * incremental reuse, mesh, and collect per-object build errors. On an eval
   * error the previous scene keeps being served, exactly like the desktop's
   * compile-error path.
   *
   * `options.detail` is the tier the pass builds generated parts at
   * (`SceneOptions.detail`): `'preview'` while a host's user is still
   * changing a value, `'full'` (the default) otherwise. The tiers cache
   * apart, so a `'full'` pass after a `'preview'` one of the same values
   * builds once more; a second `'full'` pass is served from the template
   * cache. A generated export (`definePart` / `defineAssembly`) with values
   * set for it — through {@link setGeneratedValues}, or `options.generated`
   * (by export name, set before this pass and kept: a load's values,
   * rendered in the load's own pass) — renders their variant, else its
   * defaults; the outcome's `generated` reports both. A misuse of
   * `options.generated` (an empty name, values that are no object) throws
   * before anything renders.
   */
  async render(options: BrowserRenderOptions = {}): Promise<BrowserRenderResult> {
    if (!this.manager) {
      throw new Error("BrowserEngineHost.init() must be called before render()");
    }
    if (!this.evaluator) {
      throw new Error("No model loaded — call setModuleEvaluator() first");
    }
    for (const [exportName, values] of Object.entries(options.generated ?? {})) {
      this.storeGeneratedValues(exportName, values);
    }

    const sceneKind = detectSceneKind(this.entryPath);
    const sceneOptions = options.detail === undefined ? {} : { detail: options.detail };
    let scene: Scene = sceneKind === "assembly" ? this.manager.startAssemblyScene(sceneOptions)
      : sceneKind === "drawing" ? this.manager.startDrawingScene(sceneOptions)
      : this.manager.startScene(sceneOptions);
    this.manager.setCurrentFile(this.entryPath);

    const registry = createParamRegistry();
    this.overrides.install(registry);
    // The entry file's `configurations()` reads this at root and installs
    // the row as the registry's configuration layer — the same handshake the
    // desktop server does before evaluating the file.
    registry.setActiveConfiguration(this.activeConfiguration);

    let breakpointHit = false;
    let generated: GeneratedOutcome[] = [];
    try {
      const mod = await this.evaluator();
      // Every export resolved first (a factory called for the definition it
      // returns; a class, such as a generator's, is no factory and is never
      // called), so the parts the module does not export are refused
      // (PartRules) before any export builds — the desktop's LocalSceneHost
      // does the same.
      const exports: [string, unknown][] = [];
      for (const [name, value] of Object.entries(mod)) {
        exports.push([name, await ModuleExports.resolve(value)]);
      }
      scene.refuseUnexportedParts(exports, this.entryPath);
      for (const [name, result] of exports) {
        // A drawing file renders its drawing and nothing else: a part it
        // exports on the side is drawn by a view or not at all, and the
        // parts its views draw build when the drawing's body has run.
        if (sceneKind === "drawing") {
          if (isDrawingDefinition(result)) {
            result.run();
          }
          continue;
        }
        const values = this.generatedValues.get(name);
        // A generated part with values set for its export renders that
        // variant through the entry path — built or refused, it is the
        // definition's variant in this scene, so the leftover pass below
        // never builds the defaults beside it; without values, the
        // defaults, as any part definition.
        if (result instanceof GeneratedPartDefinition && values !== undefined) {
          result.materializeInto(scene, values);
        } else if (result instanceof PartDefinition) {
          result.materializeInto(scene);
        }
        // assembly() definitions are lazy — an exported definition (or a
        // factory returning one) creates no scene records until run. The
        // entry file's own definition runs at root scope, exactly as the
        // desktop's LocalSceneHost does, so `.grounded()` applies natively
        // and a sub-assembly file renders standalone. A generated assembly
        // with values set for its export runs its layout with them.
        if (result instanceof GeneratedAssemblyDefinition && values !== undefined) {
          result.runScoped(values as ParamOverrides);
        } else if (isAssemblyDefinition(result)) {
          result.run();
        }
      }
      generated = this.generatedOutcomes(exports);
      // part() is lazy — every definition the entry file created shows in a
      // part scene (a refused one as its error row); assembly scenes build
      // strictly via insert(), drawing scenes strictly via view().
      if (sceneKind === "part") {
        scene.materializeLeftoverDefinitions();
      }
      // A bare `drawing('name', () => {...})` statement nothing exports is
      // never run — without this the render is a drawing with no sheet.
      const undrawn = (scene as { getDanglingDrawingNames?: () => string[] }).getDanglingDrawingNames?.() ?? [];
      if (undrawn.length > 0) {
        throw new Error(
          `drawing('${undrawn[0]}') is defined but never rendered — export it `
          + `(export const myDrawing = drawing('${undrawn[0]}', () => {...});) so this file renders it.`,
        );
      }
      // A bare `assembly('name', () => {...})` statement is a lazy definition
      // nothing runs — without this the render is a silently empty scene.
      const dangling = (scene as { getDanglingDefinitionNames?: () => string[] }).getDanglingDefinitionNames?.() ?? [];
      if (dangling.length > 0) {
        throw new Error(
          `assembly('${dangling[0]}') is defined but never rendered — export a function returning it `
          + `(export const myAssembly = () => assembly('${dangling[0]}', () => {...});) so this file `
          + `renders it standalone, or insert() it from another assembly.`,
        );
      }
    } catch (error) {
      if (error instanceof BreakpointHit) {
        breakpointHit = true;
      } else {
        // The half-built scene is dropped un-disposed, matching the server's
        // error path; previousScene (still what the UI shows) is untouched.
        const err = error as Error;
        return {
          result: this.previousScene ? this.previousScene.getRenderedObjects() : [],
          rollbackStop: this.lastRollbackStop,
          unit: scene.unit,
      declaredUnit: scene.declaredUnit,
      projectUnit: this.manager.projectUnit,
          breakpointHit: false,
          objectErrors: [],
          compileError: { message: err?.message ?? String(error), stack: err?.stack },
        };
      }
    }
    this.lastBreakpointHit = breakpointHit;

    const params = getParamRegistry().getDefinitions();
    const configurations = getParamRegistry().getConfigurations();
    // The end-of-render configuration check: a name no table declares, row
    // cells a body never read. A paused pass stopped early — skipped.
    warnConfigurationRun(getParamRegistry(), breakpointHit);
    this.overrides.settle(registry);

    if (this.previousScene) {
      scene = this.manager.compare(this.previousScene, scene);
    }
    this.previousScene = scene;

    this.manager.renderScene(scene);
    const result = scene.getRenderedObjects();
    // The last row, or — paused inside a part — that part's paused row.
    const { stop, scopePartId } = this.manager.renderStop(scene);
    this.lastRollbackStop = stop;
    const assembly = this.manager.getAssemblyData(scene);
    // A title block states its part's material and mass from the project's
    // materials, as the desktop's does.
    this.manager.setProviderMaterials(this.getMaterials());
    const drawing = this.manager.getDrawingData(scene);

    return {
      sceneKind,
      result,
      rollbackStop: this.lastRollbackStop,
      ...(scopePartId ? { rollbackScopePartId: scopePartId } : {}),
      unit: scene.unit,
      declaredUnit: scene.declaredUnit,
      projectUnit: this.manager.projectUnit,
      breakpointHit,
      params,
      configurations,
      generated,
      objectErrors: BrowserEngineHost.collectObjectErrors(result),
      objectWarnings: this.collectObjectWarnings(result),
      compileError: null,
      ...(assembly ? { assembly } : {}),
      ...(drawing ? { drawing } : {}),
    };
  }

  /**
   * What the pass rendered each generated export with (see
   * {@link GeneratedOutcome}), in export order: the values set for the
   * export, else none, completed by the definition's schema. Values the
   * schema refuses are reported as given — the refusal is already the
   * export's `objectErrors` row.
   */
  private generatedOutcomes(exports: readonly (readonly [string, unknown])[]): GeneratedOutcome[] {
    const outcomes: GeneratedOutcome[] = [];
    for (const [exportName, result] of exports) {
      if (!(result instanceof GeneratedPartDefinition) && !(result instanceof GeneratedAssemblyDefinition)) {
        continue;
      }
      const read = this.generatedValues.get(exportName) ?? {};
      let values: Record<string, ParamVal>;
      try {
        values = result.completedValues(read);
      } catch {
        values = { ...read } as Record<string, ParamVal>;
      }
      const schema = result.getSchema();
      outcomes.push({ exportName, id: schema.id, kind: schema.kind, label: schema.label, values });
    }
    return outcomes;
  }

  /**
   * Forget the current model (scene, incremental-compare baseline, param
   * overrides) ahead of loading a different entry from the same project —
   * the viewer's file tabs. The kernel stays booted; setProject() +
   * setModuleEvaluator() then prime the next model.
   */
  unloadModel(): void {
    if (this.previousScene) {
      this.manager?.disposeScene(this.previousScene);
      this.previousScene = null;
    }
    // The next model's code is another's: nothing generated with this
    // one's may stand in for it.
    this.manager?.clearGeneratedTemplates();
    this.overrides = new SessionParamOverrides();
    this.activeConfiguration = null;
    this.clearGeneratedValues();
    this.lastBreakpointHit = false;
    this.lastRollbackStop = -1;
    this.evaluator = null;
  }

  /**
   * Value-flow only: override a param and re-render. Source is never
   * touched. `body` names the part (or assembly) whose `label` it is — the
   * `body` of the definition the render listed. Without it the label must
   * name one body's parameter: a label two parts declare is refused (the
   * promise rejects) rather than set on both.
   */
  async setParam(label: string, value: unknown, body?: string): Promise<BrowserRenderResult> {
    const resolved = this.overrides.keyFor(label, body);
    if ('error' in resolved) {
      throw new Error(resolved.error);
    }
    this.overrides.set(resolved.key, value);
    return this.render();
  }

  /** Value-flow only: forget the session's param overrides and every generated export's values, and re-render the defaults. */
  async resetParams(): Promise<BrowserRenderResult> {
    this.overrides.clear();
    this.clearGeneratedValues();
    return this.render();
  }

  /**
   * Value-flow only: render the generated export `exportName` (a
   * `definePart` / `defineAssembly` export of the entry) with `values` by id
   * — the whole set for that export, replacing any set before; a value left
   * out takes its default — and re-render at `options.detail` (`'full'`
   * when left out; see {@link render}). The values are checked by the
   * definition's schema as an `insert()`'s are: a refused one is the
   * export's `objectErrors` row, and the outcome's `generated` reports what
   * was rendered. Values set for a name the entry does not export as a
   * generated definition are kept unused. Source is never touched; the
   * session's param overrides and configuration stand. The values stay
   * through {@link setParam}, {@link setConfiguration} and
   * {@link recompute}; {@link resetParams} and {@link unloadModel} forget
   * them.
   */
  async setGeneratedValues(
    exportName: string,
    values: Record<string, unknown>,
    options: { detail?: RenderDetail } = {},
  ): Promise<BrowserRenderResult> {
    return this.render({ ...(options.detail === undefined ? {} : { detail: options.detail }), generated: { [exportName]: values } });
  }

  /** Forget every generated export's values (see {@link setGeneratedValues}); the next render builds the defaults. No render. */
  clearGeneratedValues(): void {
    this.generatedValues.clear();
  }

  /** Keep `values` for the generated export `exportName`, replacing its earlier ones; a misuse throws. */
  private storeGeneratedValues(exportName: string, values: Record<string, unknown>): void {
    if (typeof exportName !== "string" || exportName === "") {
      throw new Error("generated values are set by the export name of a generated definition");
    }
    if (!values || typeof values !== "object" || Array.isArray(values)) {
      throw new Error(`the generated export '${exportName}' takes its values by id, such as { teeth: 18 }`);
    }
    this.generatedValues.set(exportName, { ...values });
  }

  /**
   * Value-flow only: pick the `configurations()` row the next pass renders
   * (`'Default'` or null for the literals) and re-render. The session's
   * overrides go with the switch, as in the desktop panel (the row's cells
   * are what shows); `keepOverrides` leaves them installed on top of the
   * row instead. A name no table declares renders the literals, with a
   * console warning. The pass takes {@link render}'s options too
   * (`detail`, `generated`): a load that opens on a row with a generated
   * export's values renders both in one pass.
   */
  async setConfiguration(name: string | null, options: { keepOverrides?: boolean } & BrowserRenderOptions = {}): Promise<BrowserRenderResult> {
    this.activeConfiguration = name === null || name === "Default" ? null : name;
    if (!options.keepOverrides) {
      this.overrides.clear();
    }
    return this.render({
      ...(options.detail === undefined ? {} : { detail: options.detail }),
      ...(options.generated === undefined ? {} : { generated: options.generated }),
    });
  }

  /** The configuration the next pass renders, or null for the literals. */
  getActiveConfiguration(): string | null {
    return this.activeConfiguration;
  }

  /**
   * Explicit full rebuild: drop the incremental-compare baseline so every
   * object rebuilds from scratch (FluidCadServer.recompute's forceFullRebuild
   * branch — without this an unchanged model compares fully cached and the
   * action does no visible work).
   */
  async recompute(): Promise<BrowserRenderResult> {
    if (this.previousScene) {
      this.manager?.disposeScene(this.previousScene);
      this.previousScene = null;
    }
    // From scratch: generated parts the template cache holds rebuild too.
    this.manager?.clearGeneratedTemplates();
    // …and every view of a drawing is projected again.
    this.manager?.clearDrawingViews();
    return this.render();
  }

  /**
   * Timeline scrub: re-mesh the existing scene up to `index` without
   * re-running the module (FluidCadServer.rollback). `scope: 'part'`
   * truncates only the target's enclosing part and keeps the rest of the
   * scene fully rendered — the manager owns the clamp, the scope
   * derivation, and the echoed stop.
   */
  rollback(index: number, scope?: 'part'): BrowserRenderResult | null {
    if (!this.manager || !this.previousScene) {
      return null;
    }
    const scene = this.previousScene;
    const { stop, scopePartId } = this.manager.rollbackScene(scene, index, { partScoped: scope === 'part' });
    const result = scene.getRenderedObjects();
    this.lastRollbackStop = stop;
    return {
      result,
      rollbackStop: stop,
      unit: scene.unit,
      declaredUnit: scene.declaredUnit,
      projectUnit: this.manager.projectUnit,
      ...(scopePartId ? { rollbackScopePartId: scopePartId } : {}),
      // A rollback doesn't re-run the module — the paused state persists.
      breakpointHit: this.lastBreakpointHit,
      objectErrors: BrowserEngineHost.collectObjectErrors(result),
      objectWarnings: this.collectObjectWarnings(result),
      compileError: null,
    };
  }

  getShapeProperties(shapeId: string) {
    return this.previousScene ? this.manager?.getShapeProperties(this.previousScene, shapeId) ?? null : null;
  }

  getFaceProperties(shapeId: string, faceIndex: number) {
    return this.previousScene ? this.manager?.getFaceProperties(this.previousScene, shapeId, faceIndex) ?? null : null;
  }

  getEdgeProperties(shapeId: string, edgeIndex: number) {
    return this.previousScene ? this.manager?.getEdgeProperties(this.previousScene, shapeId, edgeIndex) ?? null : null;
  }

  measure(refs: MeasureEntityRef[]) {
    return this.previousScene ? this.manager?.measure(this.previousScene, refs) ?? null : null;
  }

  hitTest(shapeId: string, rayOrigin: [number, number, number], rayDir: [number, number, number], edgeThreshold: number) {
    return this.previousScene ? this.manager?.hitTest(this.previousScene, shapeId, rayOrigin, rayDir, edgeThreshold) ?? null : null;
  }

  exportShapes(shapeIds: string[], options: ExportOptions) {
    if (!this.previousScene) {
      throw new Error("Nothing rendered yet");
    }
    return this.manager!.exportShapes(this.previousScene, shapeIds, options);
  }

  dispose(): void {
    if (this.previousScene) {
      this.manager?.disposeScene(this.previousScene);
      this.previousScene = null;
    }
    this.manager?.clearGeneratedTemplates();
    setAssetProvider(null);
  }

  /** Ported from FluidCadServer.collectObjectErrors — see that doc comment. */
  /**
   * The render's non-fatal notices, mirroring the desktop's
   * `objectWarnings`: a row's own (`object.warnings`, a custom feature's
   * value its `derive()` ignored), and a `part` row whose `.material(id)`
   * is in neither the built-in nor the project table. The part built;
   * only its mass is unknown.
   */
  private collectObjectWarnings(result: unknown[]): BrowserObjectBuildError[] {
    const warnings: BrowserObjectBuildError[] = [];
    for (let index = 0; index < result.length; index++) {
      const obj = result[index] as {
        type?: string; id: string; name: string; uniqueType: string;
        object?: { material?: unknown; appearance?: unknown; warnings?: unknown } | null; sourceLocation?: BrowserObjectBuildError["sourceLocation"];
      };
      if (!obj) {
        continue;
      }
      const warn = (message: string) => warnings.push({
        index,
        id: obj.id,
        name: obj.name,
        uniqueKind: obj.uniqueType,
        message,
        sourceLocation: obj.sourceLocation,
      });
      // A row's own notices (a custom feature's value its derive() ignored).
      if (Array.isArray(obj.object?.warnings)) {
        for (const message of obj.object!.warnings as unknown[]) {
          if (typeof message === "string") {
            warn(message);
          }
        }
      }
      const material = obj.type === "part" ? obj.object?.material : undefined;
      if (typeof material === "string" && material !== "" && this.resolveMaterial(material) === undefined) {
        warn(`Unknown material: ${material}`);
      }
      // Same for `.appearance(id)`: the part built and is shaded plain.
      const appearance = obj.type === "part" ? obj.object?.appearance : undefined;
      if (typeof appearance === "string" && appearance !== "" && resolveAppearance(appearance) === undefined) {
        warn(`Unknown appearance: ${appearance}`);
      }
    }
    return warnings;
  }

  private static collectObjectErrors(result: unknown[]): BrowserObjectBuildError[] {
    const errors: BrowserObjectBuildError[] = [];
    for (let index = 0; index < result.length; index++) {
      const obj = result[index] as {
        hasError?: boolean; id: string; name: string; uniqueType: string;
        errorMessage?: string; sourceLocation?: BrowserObjectBuildError["sourceLocation"];
      };
      if (!obj?.hasError) {
        continue;
      }
      errors.push({
        index,
        id: obj.id,
        name: obj.name,
        uniqueKind: obj.uniqueType,
        message: obj.errorMessage || "Build failed.",
        sourceLocation: obj.sourceLocation,
      });
    }
    return errors;
  }
}
