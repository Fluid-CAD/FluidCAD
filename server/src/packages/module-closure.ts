import type { Plugin } from 'esbuild';
import { normalizePath } from '../normalize-path.ts';
import { serverPlatform } from '../platform/index.ts';
import { EsbuildPlugins } from './esbuild-plugins.ts';
import { ImportGraph, type ImportInputs } from './import-graph.ts';
import { PackageResolver } from './resolver.ts';

export type ModuleClosureOptions = {
  /** The modules to start from, as specifiers relative to the project root (`./model.part.js`). */
  entries: string[];
  /**
   * The name the virtual module importing the entries goes by in esbuild's
   * messages. It is never a file and never listed.
   */
  wrapperName?: string;
  /** Plugins that run before the refusal of blocked Node built-ins. */
  plugins?: Plugin[];
  /**
   * Package names the project pins (`fluidcad.json` `dependencies`): an
   * import of one is refused with {@link ModuleClosurePackageError} before
   * esbuild looks for it, since its files live in an installed package
   * directory, not the project. Each caller words that refusal.
   */
  pinnedPackages?: Iterable<string>;
};

/** The closure reaches a package the project pins; `packageName` is the first one an import named. */
export class ModuleClosurePackageError extends Error {
  constructor(readonly packageName: string, readonly importer: string | null) {
    super(`The closure imports the package \`${packageName}\`.`);
    this.name = 'ModuleClosurePackageError';
  }
}

/**
 * The modules a set of entries transitively imports, read off esbuild's
 * metafile where there is an esbuild: the resolution a bundler would do,
 * without keeping the bundle.
 * `fluidcad/*` stays external (whoever loads the files links its own
 * engine) and Node built-ins the render host refuses are refused here too.
 *
 * Share-by-link carries a model's closure as a viewer link's source tree
 * ({@link collectEntryFiles}), and the package packer ships the closure of
 * a package's exports. Each caller words its own refusal of a module
 * outside the project or under `node_modules`; the closure only says
 * which modules those are.
 */
export class ModuleClosure {
  static readonly DEFAULT_WRAPPER = '__closure_entry__.js';

  private constructor(
    private readonly inputs: ImportInputs,
    private readonly wrapperName: string,
  ) {}

  /**
   * Resolve `options.entries` from `projectAbs`; a resolution error
   * rejects, as esbuild reports it, and an import of a pinned package
   * rejects with {@link ModuleClosurePackageError}. Without a bundler, as
   * in a browser that ships none, the modules' own source is read instead
   * ({@link ImportGraph}); a call with plugins then rejects.
   */
  static async of(projectAbs: string, options: ModuleClosureOptions): Promise<ModuleClosure> {
    const project = normalizePath(projectAbs);
    const wrapperName = options.wrapperName ?? ModuleClosure.DEFAULT_WRAPPER;
    const pinned = new Set(options.pinnedPackages ?? []);
    let packageHit: ModuleClosurePackageError | null = null;
    const packages: Plugin[] = pinned.size === 0 ? [] : [{
      name: 'pinned-packages',
      setup(b) {
        b.onResolve({ filter: /^@/ }, (args) => {
          const parsed = PackageResolver.parseSpecifier(args.path);
          if (!parsed || !pinned.has(parsed.name)) {
            return null;
          }
          packageHit ??= new ModuleClosurePackageError(parsed.name, args.importer ? normalizePath(args.importer) : null);
          return { errors: [{ text: packageHit.message }] };
        });
      },
    }];
    if (serverPlatform.loadBundler === null) {
      if (options.plugins) {
        throw new Error("FluidCAD can't tell which files a model needs here: this build has no bundler.");
      }
      return new ModuleClosure(ImportGraph.of(project, options.entries, {
        wrapperName,
        pinned,
        onPinned: (name, importer) => { throw new ModuleClosurePackageError(name, importer); },
      }), wrapperName);
    }
    const bundler = await serverPlatform.loadBundler();
    let result;
    try {
      result = await bundler.build({
        stdin: {
          contents: options.entries.map((rel) => `import ${JSON.stringify(rel)};\n`).join(''),
          resolveDir: project,
          sourcefile: wrapperName,
          loader: 'js',
        },
        absWorkingDir: project,
        format: 'esm',
        bundle: true,
        write: false,
        metafile: true,
        platform: 'node',
        external: ['fluidcad', 'fluidcad/*'],
        plugins: [...packages, ...(options.plugins ?? []), EsbuildPlugins.blockNodeBuiltins()],
        logLevel: 'silent',
      });
    } catch (err) {
      if (packageHit) {
        throw packageHit;
      }
      throw err;
    }
    if (packageHit) {
      throw packageHit;
    }
    if (result.errors.length) {
      throw new Error(result.errors.map((e) => e.text).join('\n'));
    }
    return new ModuleClosure(result.metafile.inputs, wrapperName);
  }

  /** A closure path that lies outside the project it was resolved from. */
  static isOutsideProject(rel: string): boolean {
    return rel.startsWith('..') || rel.startsWith('/');
  }

  /** A closure path inside a `node_modules` folder: an npm dependency. */
  static isInNodeModules(rel: string): boolean {
    return rel.split('/').includes('node_modules');
  }

  /**
   * Every module reached, entries included, as project-relative POSIX
   * paths in esbuild's order. The virtual wrapper and external engine
   * imports are never listed.
   */
  get files(): string[] {
    return Object.keys(this.inputs)
      .filter((input) => !this.isWrapper(input))
      .map((input) => normalizePath(input));
  }

  /** The modules that import `rel` (a path {@link files} lists); the virtual wrapper is left out. */
  importersOf(rel: string): string[] {
    const importers: string[] = [];
    for (const [input, { imports }] of Object.entries(this.inputs)) {
      if (this.isWrapper(input)) {
        continue;
      }
      if (imports.some((imported) => !imported.external && normalizePath(imported.path) === rel)) {
        importers.push(normalizePath(input));
      }
    }
    return importers;
  }

  /**
   * The modules `rel` (a path {@link files} lists) imports itself, in the
   * order its source names them, as project-relative paths, each once. An
   * import left external (`fluidcad/*`, or one a plugin left out) is not
   * listed.
   */
  importsOf(rel: string): string[] {
    const input = Object.entries(this.inputs).find(([name]) => !this.isWrapper(name) && normalizePath(name) === rel);
    const out: string[] = [];
    for (const imported of input?.[1].imports ?? []) {
      const path = normalizePath(imported.path);
      if (!imported.external && !out.includes(path)) {
        out.push(path);
      }
    }
    return out;
  }

  // The virtual wrapper lists itself under its sourcefile name.
  private isWrapper(input: string): boolean {
    return input === this.wrapperName || input === '<stdin>';
  }
}
