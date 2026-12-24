import path from 'path';
import { parse, type AnyNode, type Program } from 'acorn';
import { platform } from '../../../lib/dist/platform/index.js';
import { normalizePath } from '../normalize-path.ts';
import { EsbuildPlugins } from './esbuild-plugins.ts';
import { PackageResolver } from './resolver.ts';

/** The modules reached and what each imports, by project-relative path: as much of esbuild's `Metafile` as a closure is read from. */
export type ImportInputs = Record<string, { imports: { path: string; external?: boolean }[] }>;

/** An import as its source names it. */
type Import = { specifier: string; line: number; column: number };

export type ImportGraphOptions = {
  /** The name of the module that imports the entries. */
  wrapperName: string;
  /** Called for an import of one of these packages; it throws. */
  pinned: ReadonlySet<string>;
  onPinned(name: string, importer: string): never;
};

/**
 * The modules a set of entries imports, read off their source, for a host
 * that ships no bundler (`ServerPlatform.loadBundler`): what
 * `ModuleClosure` asks of esbuild on the desktop. The same files in the same
 * order, and the same words for one that is not there, so a link made from
 * them is the desktop's.
 *
 * It reads JavaScript alone, which is all such a host runs: no TypeScript
 * and no JSX, and no `node_modules`, which it does not have.
 */
export class ImportGraph {
  /** What esbuild tries after a path with no such file, in its order. */
  private static readonly SUFFIXES = ['.tsx', '.ts', '.jsx', '.js', '.css', '.json'];
  /** The files a bundler takes without being told how. */
  private static readonly LOADED = /\.(?:[cm]?[jt]s|[jt]sx|json|css|txt)$/;
  /** How many errors a message lists, as esbuild's does. */
  private static readonly MAX_ERRORS = 5;

  private readonly inputs: ImportInputs = {};
  private readonly reached = new Set<string>();
  private readonly errors: string[] = [];

  private constructor(private readonly project: string, private readonly options: ImportGraphOptions) {}

  /** The graph from `entries`, specifiers relative to the root of `project`. Rejects with every import that cannot be had. */
  static of(project: string, entries: readonly string[], options: ImportGraphOptions): ImportInputs {
    const graph = new ImportGraph(project, options);
    graph.walk(options.wrapperName, project, entries.map((specifier, line) => ({ specifier, line: line + 1, column: 'import '.length })));
    if (graph.errors.length > 0) {
      const { length } = graph.errors;
      const shown = graph.errors.slice(0, ImportGraph.MAX_ERRORS);
      throw new Error([`Build failed with ${length} error${length === 1 ? '' : 's'}:`, ...shown, ...(length > shown.length ? ['...'] : [])].join('\n'));
    }
    return graph.inputs;
  }

  /**
   * The project files the module `file` imports itself, in the order it names
   * them. An import that finds none, and a bare one, is passed over; throws
   * when the file cannot be read as a module.
   */
  static importsOf(file: string): string[] {
    return ImportGraph.read(platform.files.readText(file))
      .map(({ specifier }) => (/^\.{0,2}\//.test(specifier) ? ImportGraph.resolve(specifier, path.dirname(file)) : null))
      .filter((found) => found !== null);
  }

  /** Follows the imports of the module `name`, whose folder is `directory`; it is listed after what it imports. */
  private walk(name: string, directory: string, imports: Import[]): void {
    const found: { path: string; external?: boolean }[] = [];
    for (const { specifier, line, column } of imports) {
      if (specifier === 'fluidcad' || specifier.startsWith('fluidcad/')) {
        found.push({ path: specifier, external: true });
        continue;
      }
      const target = this.fileOf(specifier, directory, name);
      if ('refusal' in target) {
        this.errors.push(`${name}:${line}:${column}: ERROR: ${target.refusal}`);
        continue;
      }
      const rel = normalizePath(path.relative(this.project, target.file));
      found.push({ path: rel });
      if (!this.reached.has(rel)) {
        this.reached.add(rel);
        this.enter(rel, target.file);
      }
    }
    this.inputs[name] = { imports: found };
  }

  /** The file `specifier` names in the module `importer`, or why it may not be had. */
  private fileOf(specifier: string, directory: string, importer: string): { file: string } | { refusal: string } {
    const pinned = PackageResolver.parseSpecifier(specifier)?.name;
    if (pinned !== undefined && this.options.pinned.has(pinned)) {
      this.options.onPinned(pinned, path.join(this.project, importer));
    }
    const blocked = EsbuildPlugins.blockedBuiltin(specifier);
    if (blocked !== null) {
      return { refusal: `[plugin: ${EsbuildPlugins.BLOCK_NODE_BUILTINS}] ${blocked}` };
    }
    const file = /^\.{0,2}(\/|$)/.test(specifier) ? ImportGraph.resolve(specifier, directory) : null;
    if (file === null) {
      return { refusal: `Could not resolve "${specifier}"` };
    }
    return ImportGraph.LOADED.test(file)
      ? { file }
      : { refusal: `No loader is configured for "${path.extname(file)}" files: ${normalizePath(path.relative(this.project, file))}` };
  }

  private enter(rel: string, file: string): void {
    const extension = path.extname(file);
    let imports: Import[] = [];
    if (/^\.[cm]?js$/.test(extension)) {
      try {
        imports = ImportGraph.read(platform.files.readText(file));
      } catch (err) {
        const { loc, message } = err as Error & { loc?: { line: number; column: number } };
        this.errors.push(`${rel}:${loc?.line ?? 1}:${loc?.column ?? 0}: ERROR: ${message.replace(/ \(\d+:\d+\)$/, '')}`);
      }
    } else if (/^\.([cm]?ts|[jt]sx)$/.test(extension)) {
      this.errors.push(`${rel}:1:0: ERROR: TypeScript and JSX files run only in the desktop version`);
    }
    this.walk(rel, path.dirname(file), imports);
  }

  /** The file a path names, its extension or `index` file filled in, or null. */
  private static resolve(specifier: string, directory: string): string | null {
    const target = path.resolve(directory, specifier);
    const candidates = ['', ...ImportGraph.SUFFIXES, ...ImportGraph.SUFFIXES.map((suffix) => `/index${suffix}`)];
    const suffix = candidates.find((candidate) => platform.files.stat(target + candidate)?.kind === 'file');
    return suffix === undefined ? null : platform.files.canonical(target + suffix);
  }

  /** What a module imports: its statements first, then the `import()`s and `require()`s that name theirs by a string. */
  private static read(source: string): Import[] {
    const program: Program = parse(source, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true, locations: true });
    const at = (literal: AnyNode): Import | null => (literal?.type === 'Literal' && typeof literal.value === 'string'
      ? { specifier: literal.value, line: literal.loc!.start.line, column: literal.loc!.start.column }
      : null);
    const statements = program.body.map((node) => ('source' in node && node.source ? at(node.source) : null));
    const calls = [...ImportGraph.nodes(program)].map((node) => {
      if (node.type === 'ImportExpression') {
        return at(node.source);
      }
      return node.type === 'CallExpression' && node.callee.type === 'Identifier' && node.callee.name === 'require' && node.arguments.length === 1
        ? at(node.arguments[0])
        : null;
    });
    return [...statements, ...calls].filter((found) => found !== null);
  }

  /** Every node under `root`, in the order of the source. */
  private static *nodes(root: AnyNode): Generator<AnyNode> {
    const waiting: unknown[] = [root];
    while (waiting.length > 0) {
      const next = waiting.pop();
      if (Array.isArray(next)) {
        waiting.push(...[...next].reverse());
      } else if (next !== null && typeof next === 'object' && typeof (next as AnyNode).type === 'string') {
        yield next as AnyNode;
        waiting.push(...Object.values(next).filter((value) => value !== null && typeof value === 'object').reverse());
      }
    }
  }
}
