import { ModuleResolveError } from './errors.ts';
import type { ResolvedImport } from './module-runner.ts';

export type ProjectResolverOptions = {
  exists(path: string): boolean;
  /** The engine's modules by the specifier models import them by (`fluidcad/core`). */
  engine: Readonly<Record<string, object>>;
  /** The entry file of an installed package's module, or null when `specifier` names no package. Throws its refusal. */
  resolvePackage?(specifier: string, importer: string): string | null;
  /** Why `specifier` may not be imported (Node's built-ins), or null. */
  refusalOf?(specifier: string): string | null;
};

/** What a model's import names: an engine module, a package's module, or a project file by a relative or absolute path. */
export class ProjectResolver {
  /** What Vite tries after a path with no such file, in its order, less the languages it would have to transpile. */
  private static readonly SUFFIXES = ['', '.mjs', '.js', '.json', '/index.mjs', '/index.js', '/index.json'];

  constructor(private readonly options: ProjectResolverOptions) {}

  resolve(specifier: string, importer: string): ResolvedImport {
    const refusal = this.options.refusalOf?.(specifier);
    if (refusal) {
      throw new ModuleResolveError(refusal);
    }
    if (Object.hasOwn(this.options.engine, specifier)) {
      return { external: this.options.engine[specifier] };
    }
    const entry = this.options.resolvePackage?.(specifier, importer);
    if (entry) {
      return { path: entry };
    }
    if (!/^\.{0,2}\//.test(specifier)) {
      throw new ModuleResolveError(`Cannot find module '${specifier}'`);
    }
    const path = ProjectResolver.join(specifier.startsWith('/') ? '' : ProjectResolver.directoryOf(importer), specifier);
    for (const suffix of ProjectResolver.SUFFIXES) {
      if (this.options.exists(path + suffix)) {
        return { path: path + suffix };
      }
    }
    throw new ModuleResolveError(`Cannot find module '${specifier}'`);
  }

  private static directoryOf(path: string): string {
    return path.slice(0, path.lastIndexOf('/'));
  }

  private static join(directory: string, relative: string): string {
    const parts: string[] = [];
    for (const part of `${directory}/${relative}`.split('/')) {
      if (part === '..') {
        parts.pop();
      } else if (part !== '' && part !== '.') {
        parts.push(part);
      }
    }
    return `/${parts.join('/')}`;
  }
}
