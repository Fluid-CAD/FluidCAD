import { type DevEnvironment, type ViteDevServer, createServer, createServerModuleRunner } from 'vite';
import type { ModuleRunner } from 'vite/module-runner';
import { realpathSync } from 'fs';
import { dirname, resolve, isAbsolute } from 'path';
import { ENGINE_NAMESPACE_SPECIFIERS } from '../../../lib/dist/browser/linking.js';
import { ModuleExports } from '../../../lib/dist/common/module-exports.js';
import { findLibIdentityMismatch } from '../lib-identity.ts';
import { normalizePath } from '../normalize-path.ts';
import type { LoadModuleOptions, RenderOverlay, SceneHost } from './scene-host.ts';
import { isAssemblyDefinition, isPartDefinition } from './scene-host.ts';
import { BlockedImports } from './blocked-imports.ts';
import {
  ENGINE_PACKAGE_ROOT,
  NO_PROJECT_REASON,
  ensureEngineLink,
  LINK_NOT_WANTED_REASON,
  probeEngineLink,
  runtimeUsesThisEngine,
} from './engine-resolution.ts';
import { EngineImportResolver } from './engine-import-resolver.ts';
import { installSourceUrlEncoding } from './source-url-encoding.ts';
import { PackageResolveError, PackageResolver, type ResolvedPackage } from '../packages/resolver.ts';
import { PackageRoots } from '../packages/package-roots.ts';
import { PackageTypeShims, type PackageTypeShimSync } from '../packages/package-editor-types.ts';
import { PackageEvaluationScope } from './package-evaluation-scope.ts';
import { PackageModuleTransforms } from './package-module-transforms.ts';

export class LocalSceneHost implements SceneHost {
  /**
   * Every engine specifier, by exact name. Vite caches "is this external?"
   * per specifier string, not per importer: a subpath a package file asks for
   * first, from a directory where Node finds no `fluidcad`, would be cached
   * as "not external", and a project import of it would then be compiled
   * inline — a second kernel (research M2). An id listed by its exact name
   * skips that resolution altogether. `fluidcad` itself also covers the
   * subpaths outside this list through the package-name rule.
   */
  static readonly ENGINE_SPECIFIERS: readonly string[] = [...new Set(['fluidcad', ...ENGINE_NAMESPACE_SPECIFIERS])];

  server!: ViteDevServer;
  /**
   * Evaluates the model's modules: Vite's SSR runner as `ssrLoadModule`
   * builds it (Node's `import.meta`, no HMR, no source-map rewriting, so
   * stack lines stay the ones source locations read), with an evaluator
   * that holds each module's owning package around its evaluation — how
   * `FeatureNamespaces` keys a package's features by the package (see
   * {@link PackageEvaluationScope}).
   */
  private runner!: ModuleRunner;
  private rootPath: string = '';
  /**
   * The project root through its symlinks: a project opened by a linked
   * directory (macOS's `/var` among them) has its modules named by real
   * path in Vite's graph. Equal to `rootPath` when nothing on the way is a
   * link.
   */
  private realRootPath: string = '';
  private buffers: Map<string, string> = new Map();
  /** What the loads in progress read in place of the buffers and the pins (`setRenderOverlay`); null almost always. */
  private overlay: RenderOverlay | null = null;
  private engineImports: EngineImportResolver | null = null;
  /** True when this engine answers the project's own `import 'fluidcad'` too, not only its packages'. */
  private engineAnswersProject = false;
  /** The editor-types refusals already warned about, so a render loop doesn't repeat them. */
  private readonly warnedEditorTypes = new Set<string>();
  /**
   * Which installed-package modules keep Vite's transform across renders —
   * evaluated again every render all the same (see {@link invalidateModule}
   * and {@link PackageModuleTransforms}).
   */
  private readonly packageTransforms: PackageModuleTransforms;

  /**
   * `packages` answers `import … from '@scope/name'` through the project's
   * pins (it learns the project in {@link init}). `linkEngine: false`
   * leaves the project's `node_modules` alone:
   * no courtesy link is planted (see {@link init}) and no editor-types shim
   * is kept ({@link refreshEditorTypes}), for a one-shot host that must not
   * write to the project.
   */
  constructor(
    readonly packages: PackageResolver = new PackageResolver(),
    private readonly options: { linkEngine?: boolean } = {},
  ) {
    this.packageTransforms = new PackageModuleTransforms({
      rootOf: file => this.packages.rootOf(file),
      overridden: file => this.hasSourceOverride(file),
    });
  }

  async init(rootPath: string) {
    this.rootPath = normalizePath(rootPath);
    this.realRootPath = LocalSceneHost.realPathOf(this.rootPath);
    this.packages.setProject(rootPath);
    const that = this;
    // A project with no engine install of its own gets a marked
    // `node_modules/fluidcad` link to this server's copy, for the tools that
    // read the filesystem — see `engine-resolution.ts`. A no-op for every
    // project that has one. Loading the model does not depend on it: the
    // resolver installed below answers the import whether or not the link
    // could be made.
    const link = this.options.linkEngine === false ? probeEngineLink(this.rootPath) : ensureEngineLink(this.rootPath);
    if (link.state === 'skipped' && link.reason !== NO_PROJECT_REASON && link.reason !== LINK_NOT_WANTED_REASON) {
      console.warn(
        `FluidCAD: could not link the engine into this project (${link.reason}). ` +
          'Models still load through the running engine.',
      );
    }
    // The engine answers `fluidcad` for the project when it has no usable
    // install of its own, and always for files outside it — a package's
    // files sit in the user library, where a `node_modules` walk finds
    // nothing, or an unrelated copy further up (research M3). Steering those
    // to this engine changes nothing for a project whose own install
    // stands: `lib-identity` has proven that install is this very engine.
    this.engineAnswersProject = runtimeUsesThisEngine(link);
    this.refreshEditorTypes();
    this.engineImports = new EngineImportResolver(ENGINE_PACKAGE_ROOT);
    this.server = await createServer({
      root: rootPath,
      resolve: {
        // Module ids keep the path a script was loaded by instead of its
        // real path. Source locations are those ids, and the routes compare
        // them with the file the render was asked for (`getCurrentFileName`)
        // and the editors hold — a project reached through a symlink
        // (macOS's /var and /tmp, a linked projects folder) would otherwise
        // name every feature by a path no client knows.
        preserveSymlinks: true
      },
      server: {
        watch: {
          ignoreInitial: true,
          // Vite watches every file it reads outside the root. Installed
          // packages are immutable, and the installer's scratch is its own:
          // nothing there is worth an event.
          ignored: ['**/node_modules/**', (file: string) => PackageRoots.isManaged(file, that.packages.getProject())]
        }
      },
      optimizeDeps: {
        noDiscovery: true,
        include: []
      },
      ssr: {
        // Externalized so Node loads the kernel once, as itself: routing it
        // through Vite's SSR pipeline would make a second copy of the
        // module-scoped param registry and BreakpointHit (Invariant 1).
        // This must stay unconditional — dev SSR ignores a plugin's
        // `external: true` and would inline the kernel through the module
        // runner, which is precisely that second copy.
        external: [...LocalSceneHost.ENGINE_SPECIFIERS]
      },
      plugins: [
        {
          // Before Vite's own resolver, which would look for the name in a
          // `node_modules` folder (research M1). A package loads inline
          // through the module runner, like a project file, so its own
          // engine imports reach the steering below.
          name: 'fluidcad-packages',
          enforce: 'pre',
          resolveId(id, importer) {
            const resolved = that.packages.resolve(id, importer);
            if (resolved instanceof PackageResolveError) {
              throw resolved;
            }
            return resolved?.entry ?? null;
          },
        },
        {
          name: 'virtual-module',
          resolveId(id, importer) {
            if (id.startsWith('virtual:')) {
              return id;
            }
            // Resolve relative imports from virtual modules against the real file path
            if (importer && importer.startsWith('virtual:live-render:') && !isAbsolute(id)) {
              const realImporter = importer.replace('virtual:live-render:', '');
              return normalizePath(resolve(dirname(realImporter), id));
            }
          },
          transform(code, id) {
            // Package files are scanned like the project's own (research M5).
            if (that.isOwnModule(id)) {
              const blocked = BlockedImports.firstIn(code);
              if (blocked) {
                throw new Error(BlockedImports.refusal(blocked));
              }
            }
            // What an installed package's module was transformed from, so
            // the next renders can keep the transform (see invalidateModule).
            that.packageTransforms.noteTransformed(id);
          },
          load(id) {
            if (id.startsWith('virtual:live-render')) {
              let mod = this.getModuleInfo(id);
              if (mod) {
                that.server.moduleGraph.invalidateModule(
                  that.server.moduleGraph.getModuleById(id)!
                );
              }

              return that.overlaidCode(id.replace('virtual:live-render:', '')) ?? (that.buffers.get(id) || '');
            }
            const overlaid = that.overlaidCode(id);
            if (overlaid !== null) {
              return overlaid;
            }
            else if (that.buffers.has(`virtual:live-render:${id}`)) {
              return that.buffers.get(`virtual:live-render:${id}`);
            }
          }
        }
      ]
    });
    this.engineImports.install(this.server.environments.ssr, importer => this.engineAnswersFor(importer));
    installSourceUrlEncoding(this.server.environments.ssr);
    this.refuseExternalizedPackages(this.server.environments.ssr);
    this.runner = createServerModuleRunner(this.server.environments.ssr, {
      hmr: false,
      sourcemapInterceptor: false,
      evaluator: PackageEvaluationScope.evaluator(file => this.packages.ownerOf(file)),
    });
    PackageEvaluationScope.install();
  }

  /**
   * The kernel entry file this host itself hands to the project's
   * `import 'fluidcad'` (see `EngineImportResolver`), or null when the
   * project's own resolution stands.
   */
  steeredEngineEntry(): string | null {
    return this.engineAnswersProject ? this.engineImports?.resolveFile('fluidcad') ?? null : null;
  }

  /** Deliberately fatal: the failure it catches is silent, and a half-working session is worse than a clear stop. */
  checkEngine(): void {
    const mismatch = findLibIdentityMismatch(this.rootPath, this.steeredEngineEntry());
    if (mismatch) {
      throw new Error(mismatch.message);
    }
  }

  /** Stop the Vite dev server, which would keep a process alive. */
  async close(): Promise<void> {
    await this.server?.close();
  }

  /**
   * Whether this engine, not Vite's `node_modules` walk, answers an engine
   * import from `importer`: every importer when the project has no install
   * of its own, else the importers outside the project and in packages.
   */
  private engineAnswersFor(importer: string | undefined): boolean {
    if (this.engineAnswersProject) {
      return true;
    }
    if (!importer) {
      return false;
    }
    const file = normalizePath(importer.replace(/^virtual:live-render:/, ''));
    if (this.packages.rootOf(file) !== null) {
      return true;
    }
    return this.rootPath !== '' && isAbsolute(file) && !this.inProject(file);
  }

  /**
   * A package name the runner fetches by its bare name was externalized by
   * Vite — resolved through a `node_modules` folder before the package plugin
   * was asked (research M1). Node would load that copy natively, past every
   * guard here, so it is refused with the resolver's sentence (K11).
   */
  private refuseExternalizedPackages(environment: DevEnvironment): void {
    const viteFetch = environment.fetchModule.bind(environment);
    environment.fetchModule = async (id, importer, options) => {
      const resolved = this.packages.resolve(id, importer);
      if (resolved instanceof PackageResolveError) {
        throw resolved;
      }
      if (resolved !== null) {
        throw PackageResolver.nodeModulesRefusal(resolved.name, null);
      }
      return viteFetch(id, importer, options);
    };
  }

  /**
   * A module this host evaluates as the model's own code: a project file
   * outside `node_modules`, a live editor buffer, or a file of an installed
   * package. These are scanned for blocked imports and evaluated again on
   * every render; an installed package's file keeps its transform while it
   * can ({@link invalidateModule}).
   */
  private isOwnModule(id: string): boolean {
    if (id.startsWith('virtual:live-render')) {
      return true;
    }
    if (this.inProject(id) && !id.includes('/node_modules/')) {
      return true;
    }
    return this.packages.rootOf(id) !== null;
  }

  /**
   * Whether `file` lies under the project root: by the spelling the host
   * was handed, by the root's real path, or by the file's own real path — a
   * script loaded by another spelling of the project folder (through a
   * symlink, or by its real path when the project was opened through one)
   * is still the project's, and must not slip past the blocked-import scan.
   */
  private inProject(file: string): boolean {
    const plain = file.split('?')[0];
    if (LocalSceneHost.under(plain, this.rootPath) || LocalSceneHost.under(plain, this.realRootPath)) {
      return true;
    }
    return LocalSceneHost.under(LocalSceneHost.realPathOf(plain), this.realRootPath);
  }

  private static under(file: string, root: string): boolean {
    const dir = root.replace(/\/+$/, '');
    return dir !== '' && (file === dir || file.startsWith(`${dir}/`));
  }

  /** `path` with its symlinks resolved, normalized; `path` itself when it does not resolve. */
  private static realPathOf(path: string): string {
    try {
      return normalizePath(realpathSync(path));
    } catch {
      return path;
    }
  }

  setBuffer(id: string, code: string) {
    this.buffers.set(id, code);
  }

  /**
   * Set or clear the render overlay (`SceneHost.setRenderOverlay`): its
   * code is what the module loader evaluates for its files — the live
   * overlay id and the raw path alike — while {@link getBuffer} keeps
   * answering the editor's buffer, and its pins reach the package resolver.
   */
  setRenderOverlay(overlay: RenderOverlay | null): void {
    this.overlay = overlay;
    this.packages.setOverlayPins(overlay?.pins ?? null);
  }

  /** The overlay's code for `file`, or null when the overlay has none for it. */
  private overlaidCode(file: string): string | null {
    return this.overlay?.code.get(normalizePath(file)) ?? null;
  }

  /**
   * Whether the load hook serves `file` from something other than its bytes
   * on disk: the render overlay's code, or a live editor buffer kept for
   * its raw path.
   */
  private hasSourceOverride(file: string): boolean {
    return this.overlaidCode(file) !== null
      || this.buffers.has(`virtual:live-render:${file}`)
      || this.buffers.has(`virtual:live-render:${normalizePath(file)}`);
  }

  getBuffer(fileName: string): string | null {
    return this.buffers.get(`virtual:live-render:${fileName}`) ?? null;
  }

  async loadModule(filePath: string, options: LoadModuleOptions = {}) {
    const mod = await this.runner.import(filePath);
    // Every export resolved first (a factory called for what it returns;
    // a class — a generator beside its defineAssembly() — is a declaration
    // and is never called), so the render can refuse the parts the module
    // does not export before any export builds.
    const exports: [string, unknown][] = [];
    for (const [name, value] of Object.entries(mod)) {
      exports.push([name, await ModuleExports.resolve(value)]);
    }
    options.onExports?.(exports);
    for (const [, result] of exports) {
      // assembly() definitions are LAZY — an exported factory (or a direct
      // definition export) creates no scene records until run. Entry-file
      // renders execute the definition at ROOT scope, so its `.grounded()`
      // declarations apply natively — this is what makes standalone editing
      // of a sub-assembly file work without a "grounded" parameter hack.
      if (isAssemblyDefinition(result)) {
        result.run();
      }
      // part() definitions are lazy too — exported ones materialize their
      // default variant so the defining file renders standalone (the
      // definition's own variant cache dedupes when an insert already
      // built it).
      if (isPartDefinition(result)) {
        result.materialize();
      }
    }
    return mod;
  }

  async loadModuleRaw(filePath: string) {
    return this.runner.import(filePath);
  }

  getModuleDependencies(filePath: string): string[] {
    const normalized = normalizePath(filePath);
    // Live-rendered entries sit in the graph under their virtual overlay id,
    // not the real path — try both so dependency queries work for files that
    // were only ever rendered from an editor buffer.
    const entry = this.server.moduleGraph.idToModuleMap.get(normalized)
      ?? this.server.moduleGraph.getModuleById(normalized)
      ?? this.server.moduleGraph.getModuleById(`virtual:live-render:${normalized}`);
    if (!entry) {
      return [];
    }
    const seen = new Set<string>();
    const queue = [entry];
    while (queue.length > 0) {
      const mod = queue.pop()!;
      // A virtual entry's id carries the overlay prefix — strip it so the
      // entry resolves to its real project path and its imports are walked.
      const file = (mod.file ?? mod.id ?? '').replace('virtual:live-render:', '');
      if (!file || seen.has(file)) {
        continue;
      }
      // Only project files gate the cache — node_modules churn is invisible
      // to mtime checks anyway (Vite externalizes fluidcad) and never holds
      // user parts.
      if (!this.inProject(file) || file.includes('/node_modules/')) {
        continue;
      }
      seen.add(file);
      const imported = (mod as any).ssrImportedModules ?? mod.importedModules;
      if (imported) {
        for (const dep of imported) {
          queue.push(dep);
        }
      }
    }
    return Array.from(seen);
  }

  getModuleImporters(filePath: string): string[] {
    const normalized = normalizePath(filePath);
    const graph = this.server.moduleGraph;
    const start = [
      ...(graph.getModulesByFile(normalized) ?? []),
      ...[graph.getModuleById(normalized), graph.getModuleById(`virtual:live-render:${normalized}`)].filter(mod => mod !== undefined),
    ];
    const seen = new Set<string>([normalized]);
    const importers = new Set<string>();
    const queue = start.flatMap(mod => [...mod.importers]);
    while (queue.length > 0) {
      const mod = queue.pop()!;
      // A live-rendered importer sits under its overlay id: name its file.
      const file = (mod.file ?? mod.id ?? '').replace('virtual:live-render:', '');
      if (!file || seen.has(file)) {
        continue;
      }
      seen.add(file);
      if (!this.inProject(file) || file.includes('/node_modules/')) {
        continue;
      }
      importers.add(file);
      queue.push(...mod.importers);
    }
    return Array.from(importers);
  }

  /**
   * `SceneHost.holdModuleImports`: the import edges of `filePath`'s graph
   * nodes as they are now, put back by the answered function — each node's
   * imports, and its place among the importers of the modules on either
   * side of the change. A node the load in between created is left with no
   * imports: nothing listed it before.
   */
  holdModuleImports(filePath: string): () => void {
    const graph = this.server.environments.ssr.moduleGraph;
    const normalized = normalizePath(filePath);
    const ids = [normalized, `virtual:live-render:${normalized}`];
    const held = ids.map(id => new Set(graph.getModuleById(id)?.importedModules ?? []));
    return () => {
      ids.forEach((id, index) => {
        const node = graph.getModuleById(id);
        if (!node) {
          return;
        }
        for (const imported of node.importedModules) {
          if (!held[index].has(imported)) {
            imported.importers.delete(node);
          }
        }
        for (const imported of held[index]) {
          imported.importers.add(node);
        }
        node.importedModules = new Set(held[index]);
      });
    };
  }

  /** The packages the current render loaded (see `PackageResolver.resolved`). */
  resolvedPackages(): ResolvedPackage[] {
    return this.packages.resolved();
  }

  /** The package imports the current render refused (see `PackageResolver.problems`). */
  packageProblems(): PackageResolveError[] {
    return this.packages.problems();
  }

  /**
   * Bring the project's editor-types shims (`node_modules/@types/…`, for
   * tsserver) in line with its pins: at start, on every render — the pins
   * are re-read then anyway, and a package another process installed,
   * copied or removed shows up there — and when `fluidcad.json` changes.
   * Like the engine link, a courtesy that never fails a render.
   */
  refreshEditorTypes(): void {
    if (this.options.linkEngine === false || !this.rootPath) {
      return;
    }
    let sync: PackageTypeShimSync;
    try {
      sync = PackageTypeShims.sync(this.rootPath);
    } catch (err: any) {
      console.warn(`FluidCAD: could not update the editor types of this project's packages (${err?.message ?? err}).`);
      return;
    }
    for (const { reason } of sync.skipped) {
      if (!this.warnedEditorTypes.has(reason)) {
        this.warnedEditorTypes.add(reason);
        console.warn(`FluidCAD: editors won't know a package's types: ${reason}.`);
      }
    }
  }

  /**
   * Make the next load evaluate every module of the model again (K9) —
   * installed packages' modules included: evaluated once per process, their
   * top-level `part()` tracking and name claims, `unit()`, `param()`,
   * namespace claims and stamps, generated definitions and module-level
   * shapes would act on the first render only. The resolver starts over too:
   * the next load reads the project's pins again.
   *
   * Two halves:
   * - Vite's transform is dropped for every project module and live
   *   buffer, and for every installed package's module but those
   *   {@link PackageModuleTransforms} keeps: a file read from disk whose
   *   package tree and own file are what it was transformed from. Packages
   *   are immutable (K8), so their text never needs transforming again
   *   while that holds.
   * - The module runner forgets every installed package module it
   *   evaluated, kept transform or not, so each is fetched and evaluated
   *   afresh — the same code, run again ({@link reevaluatePackageModules}).
   *   A dropped transform reaches the runner on its own, as before.
   */
  invalidateModule() {
    this.packages.refresh();
    this.refreshEditorTypes();
    this.packageTransforms.startPass();
    for (const [id, mod] of this.server.moduleGraph.idToModuleMap) {
      if (this.isOwnModule(id) && !this.packageTransforms.keeps(id)) {
        this.server.moduleGraph.invalidateModule(mod);
      }
    }
    this.reevaluatePackageModules();
  }

  /**
   * Clear the runner's evaluation of every installed package module it
   * holds. A module whose transform Vite still keeps would otherwise be
   * answered from the runner's cache — the first render's exports, its
   * registrations never made again — since the runner re-evaluates only
   * what the server reports transformed anew.
   */
  private reevaluatePackageModules(): void {
    const evaluated = this.runner.evaluatedModules;
    for (const node of evaluated.idToModuleMap.values()) {
      if (this.packageTransforms.isPackageModule(node.file)) {
        evaluated.invalidateModule(node);
      }
    }
  }
}
