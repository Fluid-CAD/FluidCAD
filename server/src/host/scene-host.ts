/**
 * Source-of-truth + execution seam for a project's scene code.
 *
 * `FluidCadServer` owns the engine pipeline (param registry, scene cache,
 * render orchestration) and does not care where `.fluid.js` source comes
 * from or how it gets turned into a runnable module. That responsibility
 * lives behind this interface.
 *
 * Implementations:
 *   - LocalSceneHost: Vite SSR over the project directory (desktop).
 *   - HubSceneHost (Phase 2): in-memory consumer of a packed model bundle.
 */
import type { PackageResolveError, ResolvedPackage } from '../packages/resolver.ts';
import type { PackageDependencies } from '../project-config.ts';

/**
 * What the renders that run while it is set read in place of the
 * project's own state — never written anywhere, never visible to
 * {@link SceneHost.getBuffer}: an assembly preview's (G4), the session's
 * code with an edit applied in memory, and the pins the edit's Apply will
 * write.
 */
export type RenderOverlay = {
  /** Module text by absolute, normalized path: evaluated for that file instead of its live buffer or its bytes on disk. */
  code: ReadonlyMap<string, string>;
  /** Pins packages resolve through beside the project's own; a pin the project has of the same name wins. */
  pins: PackageDependencies;
};

/** What an entry render asks of {@link SceneHost.loadModule} beyond loading the module. */
export type LoadModuleOptions = {
  /**
   * Called once the module evaluated and every export resolved (a
   * factory called for what it returns), before any export builds — with
   * the export names and resolved values. The render refuses here the
   * parts the module does not export (the engine scene's
   * `refuseUnexportedParts`, lib `PartRules`). Not called when evaluation
   * stopped early (a breakpoint, a throw).
   */
  onExports?: (exports: [string, unknown][]) => void;
  /**
   * The module is a drawing file's (`*.drawing.js`), rendered in a drawing
   * scene: only its `drawing()` exports run. A part it exports on the side
   * is drawn by a view or not at all, and the parts its views draw build
   * when the drawing's body has run.
   */
  drawing?: boolean;
};

export interface SceneHost {
  init(projectPath: string): Promise<void>;
  /**
   * Evaluate a module and build its exports. The host lets the event loop
   * go round once before it evaluates anything (`next-turn.ts`): what
   * reached the server meanwhile is read first, so a render that a later
   * one has replaced is known to be old before it is sent. Evaluating, and
   * the kernel, hold the loop from there on. One whose loading waits for the
   * disk or the network does so anyway; one that has every module in memory
   * must see to it, or each of a burst of renders is built and sent.
   */
  loadModule(filePath: string, options?: LoadModuleOptions): Promise<Record<string, any>>;
  setBuffer(id: string, code: string): void;
  getBuffer(fileName: string): string | null;
  /**
   * Forget the buffer kept for a file: the file is gone from the project
   * (removed, renamed away), and what an editor last sent for its path is
   * not the text of a file made there later.
   */
  dropBuffer?(fileName: string): void;
  invalidateModule(): void;
  /**
   * Load a module WITHOUT the render pipeline's invoke-every-exported-function
   * behavior — the part-catalog scanner calls exports itself so it can
   * attribute each returned Part to its export. Optional: hosts that predate
   * the catalog (hub) simply don't support scanning.
   */
  loadModuleRaw?(filePath: string): Promise<Record<string, any>>;
  /**
   * The project files a previously loaded module transitively imports,
   * including itself — the part-catalog cache stats these to decide whether a
   * scan is stale. Best-effort: an empty result disables caching for the file.
   */
  getModuleDependencies?(filePath: string): string[];
  /**
   * The project files that import a loaded file, directly or through
   * another, as far as the loader has evaluated them — the feature modules
   * a saved helper reaches. Best-effort: empty when nothing loaded the file.
   */
  getModuleImporters?(filePath: string): string[];
  /**
   * Throw when the project's `import 'fluidcad'` loads another copy of the
   * library than the server's own. Asked once, when `init.js` has loaded.
   * Optional: a host that links the server's own library into every module
   * has no second copy to find.
   */
  checkEngine?(): void;
  /**
   * The installed packages (`@scope/name` imports) the current render
   * loaded, each with the pin it was checked against — what tells a
   * session that a package changed under its cached scene. Optional: a
   * host without packages has none.
   */
  resolvedPackages?(): ResolvedPackage[];
  /** The package imports the current render refused, one per package name. */
  packageProblems?(): PackageResolveError[];
  /**
   * Bring the project's editor types for its pinned packages (the
   * tsserver shims in `node_modules/@types`) in line with its pins.
   * Optional: a host without a project on disk keeps none.
   */
  refreshEditorTypes?(): void;
  /**
   * Set (or, with null, clear) what the next module loads read in place of
   * the project's own state ({@link RenderOverlay}). The caller holds the
   * engine's lock from set to clear, so no other render sees it. Optional:
   * a host without one can't preview.
   */
  setRenderOverlay?(overlay: RenderOverlay | null): void;
  /**
   * Note the imports the loader lists for `filePath` (its raw path and its
   * live-render id) and answer a function that lists them again. A scratch
   * build evaluates other text than the file holds, under the file's own
   * id: until the file's next load, the loader would name that text's
   * imports as the file's ({@link getModuleDependencies},
   * {@link getModuleImporters}). The caller holds the engine's lock from
   * the note to the restore. Optional: a host without a module graph has
   * nothing to put back.
   */
  holdModuleImports?(filePath: string): () => void;
}

/**
 * Duck-typed check for a fluidcad `assembly()` definition — the Assembly
 * class lives in the PROJECT's fluidcad install, so instanceof against
 * this server's copy would fail. Mirrors the part scanner's
 * `getType() === 'part'` duck-typing. Used by hosts (entry-file renders run
 * definitions at root scope) and by the part-catalog scanner.
 */
export function isAssemblyDefinition(value: unknown): value is { assemblyName?: string; run: () => unknown } {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const obj = value as { getType?: () => string; run?: () => unknown };
  try {
    return typeof obj.getType === 'function'
      && obj.getType() === 'assembly'
      && typeof obj.run === 'function';
  } catch {
    return false;
  }
}

/**
 * Duck-typed check for a fluidcad `drawing()` definition, as
 * {@link isAssemblyDefinition}'s: `getType() === 'drawing'` plus a `run()`.
 */
export function isDrawingDefinition(value: unknown): value is { drawingName?: string; run: () => unknown } {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const obj = value as { getType?: () => string; run?: () => unknown };
  try {
    return typeof obj.getType === 'function'
      && obj.getType() === 'drawing'
      && typeof obj.run === 'function';
  } catch {
    return false;
  }
}

/**
 * Duck-typed check for a fluidcad `part()` definition — lazy since the
 * part-parameters work; the materialized scene object keeps
 * `getType() === 'part'`, so old-engine value exports (eagerly built Parts)
 * and new-engine definitions stay distinguishable across module copies.
 */
export function isPartDefinition(value: unknown): value is { partName?: string; materialize: () => unknown } {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const obj = value as { getType?: () => string; materialize?: () => unknown };
  try {
    return typeof obj.getType === 'function'
      && obj.getType() === 'part-definition'
      && typeof obj.materialize === 'function';
  } catch {
    return false;
  }
}
