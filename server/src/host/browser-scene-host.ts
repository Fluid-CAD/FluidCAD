import path from 'path';
import { engineNamespace } from '../../../lib/dist/browser/linking.js';
import { StackFrames, type StackFrameReader } from '../../../lib/dist/common/stack-frames.js';
import { platform } from '../../../lib/dist/platform/index.js';
import { FeatureNamespaces, type FeatureNamespaceSource } from '../../../lib/dist/sdk/feature-namespaces.js';
import type { ModuleLoader } from '../module-runner/module-loaders.ts';
import { ModuleRunner } from '../module-runner/module-runner.ts';
import { ProjectResolver } from '../module-runner/project-resolver.ts';
import { nextTurn } from '../next-turn.ts';
import { normalizePath } from '../normalize-path.ts';
import { PackageResolveError, PackageResolver, type ResolvedPackage } from '../packages/resolver.ts';
import { BlockedImports, getBlockedNodeModule } from './blocked-imports.ts';
import { buildEntryExports } from './entry-exports.ts';
import type { LoadModuleOptions, RenderOverlay, SceneHost } from './scene-host.ts';

const LIVE_PREFIX = 'virtual:live-render:';

/** What the engine asked for stacks and owners before the host was opened. */
type EngineSources = { frames: StackFrameReader | null; namespace: FeatureNamespaceSource | null; stamp: FeatureNamespaceSource | null };

/**
 * The scene host where Vite cannot run: a {@link ModuleRunner} over the
 * platform's files, the editor's live buffers and a render's overlay.
 *
 * It does what {@link LocalSceneHost} does, but for what a browser has no
 * use for. Every module is linked with the server's own library, so there is
 * no other copy to check for (`checkEngine`), and no tool reads the project
 * from a disk, so it plants no engine link and no editor types
 * (`refreshEditorTypes`). Two more things differ:
 *
 * - A live buffer and its file are one module. The desktop has two, so there
 *   a file that is open and imported in a cycle is evaluated twice.
 * - No npm package, Node module or TypeScript file can be imported
 *   ({@link ProjectResolver}).
 *
 * One at a time: an open host is who the engine asks which file a stack
 * frame is in and which package's module is evaluating.
 */
export class BrowserSceneHost implements SceneHost {
  private readonly runner: ModuleRunner;
  private projectPath = '';
  /** The editor's text, by file. */
  private readonly buffers = new Map<string, string>();
  /** What the loads in progress read in place of the buffers and the pins (`setRenderOverlay`); null almost always. */
  private overlay: RenderOverlay | null = null;
  private replaced: EngineSources | null = null;

  /** `packages` answers `import … from '@scope/name'` through the project's pins (it learns the project in {@link init}). */
  constructor(readonly packages: PackageResolver = new PackageResolver(), options: { loader?: ModuleLoader } = {}) {
    const resolver = new ProjectResolver({
      root: () => this.projectPath,
      isFile: (file) => this.sourceOverride(file) !== null || BrowserSceneHost.isFile(file),
      read: (file) => this.read(file),
      engineModule: engineNamespace,
      resolvePackage: (specifier, importer) => {
        const resolved = this.packages.resolve(specifier, importer);
        if (resolved instanceof PackageResolveError) {
          throw resolved;
        }
        return resolved?.entry ?? null;
      },
    });
    this.runner = new ModuleRunner({
      read: (file) => this.read(file),
      resolve: (specifier, importer) => resolver.resolve(specifier, importer),
      refusalOf: (specifier) => (getBlockedNodeModule(specifier) === null ? null : BlockedImports.refusal(specifier)),
      loader: options.loader,
    });
  }

  async init(projectPath: string): Promise<void> {
    this.projectPath = normalizePath(projectPath).replace(/\/+$/, '');
    this.packages.setProject(projectPath);
    this.replaced ??= {
      frames: StackFrames.use((stack) => this.runner.readFrames(stack)),
      namespace: FeatureNamespaces.use(() => this.evaluatingPackage()?.name ?? null),
      stamp: FeatureNamespaces.useStamp(() => this.evaluatingPackage()?.stamp ?? null),
    };
  }

  /** Give the engine back the sources it had before {@link init}. */
  async close(): Promise<void> {
    if (this.replaced) {
      StackFrames.use(this.replaced.frames);
      FeatureNamespaces.use(this.replaced.namespace);
      FeatureNamespaces.useStamp(this.replaced.stamp);
      this.replaced = null;
    }
  }

  async loadModule(filePath: string, options: LoadModuleOptions = {}): Promise<Record<string, any>> {
    const mod = await this.loadModuleRaw(filePath);
    try {
      await buildEntryExports(mod, options);
    } catch (error) {
      this.runner.nameImports(error);
      throw error;
    }
    return mod;
  }

  async loadModuleRaw(filePath: string): Promise<Record<string, any>> {
    await nextTurn();
    return this.runner.load(BrowserSceneHost.fileOf(filePath));
  }

  setBuffer(id: string, code: string): void {
    this.buffers.set(BrowserSceneHost.fileOf(id), code);
  }

  getBuffer(fileName: string): string | null {
    return this.buffers.get(BrowserSceneHost.fileOf(fileName)) ?? null;
  }

  dropBuffer(fileName: string): void {
    this.buffers.delete(BrowserSceneHost.fileOf(fileName));
  }

  /** `SceneHost.setRenderOverlay`: {@link getBuffer} keeps answering the editor's buffer. */
  setRenderOverlay(overlay: RenderOverlay | null): void {
    this.overlay = overlay;
    this.packages.setOverlayPins(overlay?.pins ?? null);
  }

  /**
   * Make the next load evaluate every module of the model again, installed
   * packages' included: what a module registers for a scene it registers as
   * it evaluates. A module whose text did not change is not compiled again,
   * and the project's pins are read anew.
   */
  invalidateModule(): void {
    this.packages.refresh();
    this.runner.invalidate();
  }

  getModuleDependencies(filePath: string): string[] {
    const file = BrowserSceneHost.fileOf(filePath);
    return this.runner.importsOf(file) === null ? [] : this.projectFiles([file], (of) => this.runner.importsOf(of) ?? []);
  }

  getModuleImporters(filePath: string): string[] {
    const file = BrowserSceneHost.fileOf(filePath);
    return this.projectFiles(this.runner.importersOf(file), (of) => this.runner.importersOf(of)).filter((importer) => importer !== file);
  }

  holdModuleImports(filePath: string): () => void {
    return this.runner.holdImports(BrowserSceneHost.fileOf(filePath));
  }

  /** The packages the current render loaded (see `PackageResolver.resolved`). */
  resolvedPackages(): ResolvedPackage[] {
    return this.packages.resolved();
  }

  /** The package imports the current render refused (see `PackageResolver.problems`). */
  packageProblems(): PackageResolveError[] {
    return this.packages.problems();
  }

  /** The installed package whose module is evaluating now, or null: a project file's, or none. */
  private evaluatingPackage(): { name: string; stamp: string } | null {
    const { evaluating } = this.runner;
    return evaluating === null ? null : this.packages.ownerOf(evaluating);
  }

  /** The project's own files among `start` and all that `next` leads to. */
  private projectFiles(start: Iterable<string>, next: (file: string) => Iterable<string>): string[] {
    const seen = new Set<string>();
    const queue = [...start];
    while (queue.length > 0) {
      const file = queue.pop()!;
      if (seen.has(file) || !file.startsWith(`${this.projectPath}/`) || file.includes('/node_modules/')) {
        continue;
      }
      seen.add(file);
      queue.push(...next(file));
    }
    return [...seen];
  }

  private read(file: string): string {
    return this.sourceOverride(file) ?? platform.files.readText(file);
  }

  private sourceOverride(file: string): string | null {
    return this.overlay?.code.get(file) ?? this.buffers.get(file) ?? null;
  }

  private static isFile(file: string): boolean {
    try {
      return platform.files.stat(file)?.kind === 'file';
    } catch {
      return false;
    }
  }

  /** The file behind an id: the server names a live buffer apart from its file. */
  private static fileOf(id: string): string {
    return path.normalize(normalizePath(id.startsWith(LIVE_PREFIX) ? id.slice(LIVE_PREFIX.length) : id));
  }
}
