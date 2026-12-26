import path from 'path';
import { ModuleResolveError } from './errors.ts';
import type { ResolvedImport } from './module-runner.ts';

export type ProjectResolverOptions = {
  /** The project's directory, which an import from `/` starts at. */
  root(): string;
  isFile(file: string): boolean;
  read(file: string): string;
  /** The engine's module for the specifier models import it by (`fluidcad/core`), or null when it has none. */
  engineModule(specifier: string): object | null;
  /** The entry file of an installed package, or null when `specifier` names none. Throws its refusal. */
  resolvePackage(specifier: string, importer: string): string | null;
};

/**
 * What a model's import names, as the desktop's Vite reads it: an engine
 * module, an installed package, or a project file by a relative path, one
 * from the project's root or a `file:` URL, its extension or `/index` left
 * out if need be. `?raw` is the file's text; an image, a font or `?url` is
 * the address Vite would serve the file at.
 *
 * What needs a compiler (TypeScript, JSX, CSS) and what needs Node (its own
 * modules, npm packages) is refused by name: the desktop runs those.
 */
export class ProjectResolver {
  /** What Vite tries after a path with no such file, in its order. */
  private static readonly SUFFIXES = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json'];

  private static readonly MODULE = /\.(?:[cm]?js|json)$/i;
  private static readonly COMPILED = /\.(?:[cm]?ts|[jt]sx)$/i;
  /** The files Vite takes for assets. */
  private static readonly ASSET = new RegExp(
    '\\.(?:apng|bmp|png|jpe?g|jfif|pjpeg|pjp|gif|svg|ico|webp|avif|cur|jxl|'
    + 'mp4|webm|ogg|mp3|wav|flac|aac|opus|mov|m4a|vtt|woff2?|eot|ttf|otf|webmanifest|pdf|txt)$', 'i',
  );

  constructor(private readonly options: ProjectResolverOptions) {}

  resolve(specifier: string, importer: string): ResolvedImport {
    if (specifier === 'fluidcad' || specifier.startsWith('fluidcad/')) {
      const namespace = this.options.engineModule(specifier);
      if (!namespace) {
        throw new ModuleResolveError(`Cannot find module '${specifier}': FluidCAD has no module of that name`);
      }
      return { file: null, namespace };
    }
    const entry = this.options.resolvePackage(specifier, importer);
    if (entry !== null) {
      return { file: entry };
    }
    const target = this.targetOf(specifier, importer);
    if (target === null) {
      throw new ModuleResolveError(`Cannot find module '${specifier}': in a browser a model can import `
        + 'the project\'s own files, FluidCAD\'s modules and installed FluidCAD packages, but no Node or npm module');
    }
    const [, bare, query] = /^(.*?)(?:\?([^/]*))?$/s.exec(target)!;
    // A file may have a `?` in its name.
    const file = this.fileAt(target) ?? this.fileAt(bare);
    if (file === null) {
      throw new ModuleResolveError(`Cannot find module '${specifier}': there is no file ${bare}`, { file: bare });
    }
    return this.moduleOf(file, file === target ? undefined : query, specifier);
  }

  private moduleOf(file: string, query: string | undefined, specifier: string): ResolvedImport {
    if (query === 'raw') {
      return { file, namespace: { default: this.options.read(file) } };
    }
    if (query === 'url' || ProjectResolver.ASSET.test(file)) {
      return { file, namespace: { default: this.addressOf(file, query) } };
    }
    if (ProjectResolver.COMPILED.test(file)) {
      throw new ModuleResolveError(`Cannot import '${specifier}': TypeScript and JSX files (${file}) `
        + 'run only in the desktop version. Import a JavaScript file instead', { file });
    }
    if (!ProjectResolver.MODULE.test(file)) {
      throw new ModuleResolveError(`Cannot import '${specifier}': ${file} is not a JavaScript or JSON file`, { file });
    }
    return { file };
  }

  /** The path a specifier names, whatever is there; null for a bare one. */
  private targetOf(specifier: string, importer: string): string | null {
    if (/^\.{1,2}(?:\/|$)/.test(specifier)) {
      return path.join(path.dirname(importer), specifier);
    }
    if (specifier.startsWith('/')) {
      const inProject = path.join(this.options.root(), specifier);
      return this.fileAt(inProject.replace(/\?[^/]*$/, '')) === null ? path.join(specifier) : inProject;
    }
    if (specifier.startsWith('file:///')) {
      try {
        return decodeURIComponent(new URL(specifier).pathname);
      } catch {
        return null;
      }
    }
    return null;
  }

  /** The file at `target`, its extension or `index` file filled in as Vite does, or null. */
  private fileAt(target: string): string | null {
    const candidates = ['', ...ProjectResolver.SUFFIXES, ...ProjectResolver.SUFFIXES.map((suffix) => `/index${suffix}`)];
    const suffix = candidates.find((candidate) => this.options.isFile(target + candidate));
    return suffix === undefined ? null : target + suffix;
  }

  /** What importing an asset gives: Vite puts a vector image in the address itself. */
  private addressOf(file: string, query: string | undefined): string {
    if (query !== 'url' && /\.svg$/i.test(file)) {
      return `data:image/svg+xml,${encodeURIComponent(this.options.read(file))}`;
    }
    const root = this.options.root();
    return file.startsWith(`${root}/`) ? file.slice(root.length) : `/@fs${file}`;
  }
}
