import { ModuleExports } from '../../../../lib/dist/common/module-exports.js';
import { getBlockedNodeModule } from '../../../../lib/dist/browser/blocked-imports.js';
import {
  isAssemblyDefinition, isPartDefinition, type LoadModuleOptions, type RenderOverlay, type SceneHost,
} from '../../../../server/src/host/scene-host.ts';
import { ModuleRunner } from './module-runner.ts';
import { ProjectResolver } from './project-resolver.ts';
import type { StackFrame } from './stack-frames.ts';

/** The project's files, readable at once: the snapshot the browser's file layer keeps (plan, feature 4). */
export type ProjectFiles = {
  read(path: string): string | null;
  exists(path: string): boolean;
};

/** The part of `PackageResolver` a render needs, for the browser's own to implement. */
export type ScenePackages = Pick<Required<SceneHost>, 'resolvedPackages' | 'packageProblems'> & {
  /** A new render: read the project's pins again. */
  refresh(): void;
  setOverlayPins(pins: RenderOverlay['pins'] | null): void;
  resolve(specifier: string, importer: string): string | null;
  /** The package a file belongs to, or null for the project's own. */
  ownerOf(path: string): string | null;
};

const LIVE_PREFIX = 'virtual:live-render:';

/** The `SceneHost` of the browser version: {@link ModuleRunner} over a project's files, the editor's buffers and a render's overlay. */
export class BrowserSceneHost implements SceneHost {
  readonly runner: ModuleRunner;
  private projectPath = '';
  private readonly buffers = new Map<string, string>();
  private overlay: RenderOverlay | null = null;

  constructor(
    private readonly files: ProjectFiles,
    engine: Readonly<Record<string, object>>,
    private readonly packages: ScenePackages | null = null,
  ) {
    const resolver = new ProjectResolver({
      engine,
      exists: path => this.sourceOverride(path) !== null || this.files.exists(path),
      resolvePackage: (specifier, importer) => this.packages?.resolve(specifier, importer) ?? null,
      refusalOf: specifier => getBlockedNodeModule(specifier) === null || Object.hasOwn(engine, specifier)
        ? null
        : `Module "${specifier}" is not allowed in FluidCAD scripts.`,
    });
    this.runner = new ModuleRunner({
      read: path => this.sourceOverride(path) ?? this.files.read(path),
      resolve: (specifier, importer) => resolver.resolve(specifier, importer),
    });
  }

  async init(projectPath: string): Promise<void> {
    this.projectPath = projectPath.replace(/\/+$/, '');
  }

  /** The package whose module is evaluating now, or null: the engine's `FeatureNamespaces` source. */
  evaluatingPackage(): string | null {
    const { evaluating } = this.runner;
    return evaluating === null ? null : this.packages?.ownerOf(evaluating) ?? null;
  }

  async loadModule(filePath: string, options: LoadModuleOptions = {}): Promise<Record<string, any>> {
    const module = await this.loadModuleRaw(filePath);
    const exports: [string, unknown][] = [];
    for (const [name, value] of Object.entries(module)) {
      exports.push([name, await ModuleExports.resolve(value)]);
    }
    options.onExports?.(exports);
    for (const [, result] of exports) {
      if (isAssemblyDefinition(result)) {
        result.run();
      }
      if (isPartDefinition(result)) {
        result.materialize();
      }
    }
    return module;
  }

  async loadModuleRaw(filePath: string): Promise<Record<string, any>> {
    return this.runner.load(BrowserSceneHost.fileOf(filePath));
  }

  setBuffer(id: string, code: string): void {
    this.buffers.set(BrowserSceneHost.fileOf(id), code);
  }

  getBuffer(fileName: string): string | null {
    return this.buffers.get(BrowserSceneHost.fileOf(fileName)) ?? null;
  }

  setRenderOverlay(overlay: RenderOverlay | null): void {
    this.overlay = overlay;
    this.packages?.setOverlayPins(overlay?.pins ?? null);
  }

  invalidateModule(): void {
    this.packages?.refresh();
    this.runner.invalidate();
  }

  getModuleDependencies(filePath: string): string[] {
    const file = BrowserSceneHost.fileOf(filePath);
    if (this.runner.importsOf(file) === null) {
      return [];
    }
    return this.reachable([file], path => this.runner.importsOf(path) ?? []);
  }

  getModuleImporters(filePath: string): string[] {
    const file = BrowserSceneHost.fileOf(filePath);
    return this.reachable(this.runner.importersOf(file), path => this.runner.importersOf(path)).filter(path => path !== file);
  }

  holdModuleImports(filePath: string): () => void {
    return this.runner.holdImports(BrowserSceneHost.fileOf(filePath));
  }

  resolvedPackages(): ReturnType<Required<SceneHost>['resolvedPackages']> {
    return this.packages?.resolvedPackages() ?? [];
  }

  packageProblems(): ReturnType<Required<SceneHost>['packageProblems']> {
    return this.packages?.packageProblems() ?? [];
  }

  /** The frames of an error or a stack, in the files as written: what the engine's `StackFrames` is given here. */
  framesOf(error: { stack?: unknown; message?: unknown } | string): StackFrame[] {
    return this.runner.framesOf(error);
  }

  /** The project's files among `start` and all that `next` leads to. */
  private reachable(start: Iterable<string>, next: (path: string) => Iterable<string>): string[] {
    const seen = new Set<string>();
    const queue = [...start];
    while (queue.length > 0) {
      const path = queue.pop()!;
      if (seen.has(path) || !path.startsWith(`${this.projectPath}/`) || path.includes('/node_modules/')) {
        continue;
      }
      seen.add(path);
      queue.push(...next(path));
    }
    return [...seen];
  }

  private sourceOverride(path: string): string | null {
    return this.overlay?.code.get(path) ?? this.buffers.get(path) ?? null;
  }

  /** The desktop names a live buffer apart from its file; here they are one module. */
  private static fileOf(id: string): string {
    return id.startsWith(LIVE_PREFIX) ? id.slice(LIVE_PREFIX.length) : id;
  }
}
