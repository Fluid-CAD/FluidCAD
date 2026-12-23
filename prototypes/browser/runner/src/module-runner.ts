import { ModuleResolveError, ModuleSyntaxError, type SourcePosition } from './errors.ts';
import { moduleLoader, type ModuleLoader } from './module-loaders.ts';
import { ModuleRewrite, type RewrittenModule } from './module-rewrite.ts';
import { StackFrames, type StackFrame } from './stack-frames.ts';

export type ModuleNamespace = Record<string, unknown>;

/** What an import names: a file the runner evaluates, or a module that exists already (the engine's own). */
export type ResolvedImport = { path: string } | { external: object };

export type ModuleRunnerOptions = {
  /** A file's text now, or null when there is none. Read again for every load, so it must be cheap. */
  read(path: string): string | null;
  /** What `specifier` names from `importer`. Throws the error the import fails with. */
  resolve(specifier: string, importer: string): ResolvedImport;
  /** `import.meta` of a module. */
  metaOf?(path: string): object;
  /** How a module's text becomes its function; by default the way whose frames this engine names. */
  loader?: ModuleLoader;
};

type ModuleFunction = (handle: ModuleHandle) => Promise<void>;

type CompiledModule = {
  source: string;
  rewritten: RewrittenModule;
  /** The module's function, kept across renders: calling it again is a fresh evaluation, with nothing compiled anew. */
  run: ModuleFunction | null;
};

/** What a module's code reaches the runner through (`RewrittenModule.handle`). */
type ModuleHandle = {
  /** The namespaces of the module's static imports, by index. */
  from: object[];
  meta: object;
  /** Publishes the exports, then evaluates the static imports. */
  link(exports: () => [string, () => unknown][]): Promise<void>;
  /** The module's own code starts. */
  enter(): void;
  dynamic(specifier: unknown): Promise<object>;
  /** What a top-level `await` waits for: the module is not the one evaluating until it settles. */
  outside<T>(value: T): Promise<Awaited<T>>;
  /** What a function returns, as it is (`RewriteOptions.keepFrames`). */
  keep<T>(value: T): T;
  iterate<T>(values: AsyncIterable<T> | Iterable<T>): AsyncIterable<T>;
};

/** One evaluation of a module within one pass. */
class ModuleRecord {
  readonly namespace: ModuleNamespace;
  /** The modules this one's evaluation is waiting for. More than one only under concurrent `import()`s. */
  readonly waitingFor = new Set<ModuleRecord>();
  /** Modules that export all of this one's names again. */
  readonly starImporters = new Set<ModuleRecord>();
  done: Promise<void> | null = null;

  constructor(readonly path: string) {
    this.namespace = Object.create(null) as ModuleNamespace;
    Object.defineProperty(this.namespace, Symbol.toStringTag, { value: 'Module' });
  }

  /** Whether this evaluation cannot finish before `other`'s does. */
  waitsFor(other: ModuleRecord, seen = new Set<ModuleRecord>()): boolean {
    if (this === other) {
      return true;
    }
    seen.add(this);
    return [...this.waitingFor].some(record => !seen.has(record) && record.waitsFor(other, seen));
  }

  /** Adds a live export. A name read before its variable exists is undefined, as on the desktop. */
  define(name: string, read: () => unknown): void {
    Object.defineProperty(this.namespace, name, {
      enumerable: true,
      configurable: true,
      get: () => {
        try {
          return read();
        } catch {
          return undefined;
        }
      },
    });
    for (const importer of this.starImporters) {
      importer.defineFrom(name, this.namespace);
    }
  }

  /** `export *` of one name of `source`: the module's own name and an earlier star's win. */
  defineFrom(name: string, source: object): void {
    if (name !== 'default' && name !== '__esModule' && !(name in this.namespace)) {
      this.define(name, () => (source as ModuleNamespace)[name]);
    }
  }
}

/**
 * Evaluates a project's modules file by file, each as an async function's
 * body that keeps the file's lines and names its path to the engine
 * (`sourceURL`). Files come from the `read` it is given, so it runs in a
 * page, a worker and Node alike.
 *
 * Modules are evaluated depth first, one at a time, each once per pass;
 * {@link invalidate} starts a new pass. What was compiled is kept by the
 * file's text, so a pass over unchanged files parses and compiles nothing.
 */
export class ModuleRunner {
  private pass = new Map<string, ModuleRecord>();
  private readonly compiled = new Map<string, CompiledModule>();
  /** The files each file imports, by its last load: kept across passes for the graph queries. */
  private readonly imports = new Map<string, Set<string>>();
  private current: string | null = null;
  private readonly loader: ModuleLoader;

  constructor(private readonly options: ModuleRunnerOptions) {
    this.loader = options.loader ?? moduleLoader();
  }

  /**
   * The file whose top level is running now, or null: what stands in for
   * the desktop's async context. Exact while a pass evaluates one module at
   * a time; two `import()`s awaited together may each see the other's.
   */
  get evaluating(): string | null {
    return this.current;
  }

  /** The namespace of the module at `path`, evaluated unless this pass has. */
  async load(path: string): Promise<ModuleNamespace> {
    return (await this.loadRecord(path, this.pass, null)).namespace;
  }

  /** Makes the next load evaluate every module again. A pass still running keeps its own modules. */
  invalidate(): void {
    this.pass = new Map();
  }

  /** Forgets a file that is gone: its compiled text and its imports. */
  forget(path: string): void {
    this.compiled.delete(path);
    this.imports.delete(path);
  }

  /** The files `path` imported when it was last loaded, or null when it never was. */
  importsOf(path: string): ReadonlySet<string> | null {
    return this.imports.get(path) ?? null;
  }

  /** The files that import `path` directly. */
  importersOf(path: string): string[] {
    return [...this.imports].filter(([, imports]) => imports.has(path)).map(([importer]) => importer);
  }

  /** The imports of `path` as they are now, put back by the answered function. */
  holdImports(path: string): () => void {
    const held = this.imports.get(path);
    return () => {
      if (held) {
        this.imports.set(path, held);
      } else {
        this.imports.delete(path);
      }
    };
  }

  /** The frames of an error's stack, or of a bare stack, at their places in the files as written. */
  framesOf(error: { stack?: unknown; message?: unknown } | string): StackFrame[] {
    const { stack, message } = typeof error === 'string' ? { stack: error, message: '' } : error;
    if (typeof stack !== 'string') {
      return [];
    }
    return StackFrames.parse(stack, typeof message === 'string' ? message : '')
      .map(frame => this.original({ ...frame, path: this.loader.pathOf(frame.path) }));
  }

  /** A frame of a module's code with its column as written; any other frame as it is. */
  original<T extends { path: string; line: number; column: number }>(frame: T): T {
    const rewritten = this.compiled.get(frame.path)?.rewritten;
    if (!rewritten || frame.column < 1) {
      return frame;
    }
    const { calls, columns, firstLineOffset } = rewritten;
    const generated = frame.column - 1 - (frame.line === 1 ? this.loader.prefix.length + firstLineOffset : 0);
    return { ...frame, column: calls.columnOf(frame.line, columns.original(frame.line, Math.max(0, generated))) + 1 };
  }

  private async loadRecord(path: string, pass: Map<string, ModuleRecord>, importer: ModuleRecord | null): Promise<ModuleRecord> {
    let record = pass.get(path);
    if (record && importer && record.waitsFor(importer)) {
      // A cycle: the importer gets the namespace as far as it stands.
      return record;
    }
    if (!record) {
      record = new ModuleRecord(path);
      pass.set(path, record);
    }
    importer?.waitingFor.add(record);
    try {
      record.done ??= this.evaluate(record, pass);
      await record.done;
    } finally {
      importer?.waitingFor.delete(record);
    }
    return record;
  }

  private async evaluate(record: ModuleRecord, pass: Map<string, ModuleRecord>): Promise<void> {
    const { path } = record;
    const source = this.options.read(path);
    if (source === null) {
      throw new ModuleResolveError(`No such file: ${path}`);
    }
    if (path.endsWith('.json')) {
      this.defineJson(record, source);
      return;
    }
    const compiled = this.compile(path, source);
    this.noteImports(path, compiled.rewritten);
    const { rewritten } = compiled;
    try {
      compiled.run ??= await this.functionOf(path, rewritten);
      await compiled.run.call(undefined, this.handleFor(record, pass, rewritten));
    } catch (error) {
      ModuleRunner.cleanMessage(error, rewritten);
      throw error;
    } finally {
      this.current = null;
    }
  }

  private compile(path: string, source: string): CompiledModule {
    const kept = this.compiled.get(path);
    if (kept?.source === source) {
      return kept;
    }
    const compiled = { source, rewritten: ModuleRewrite.of(source, path, { keepFrames: this.loader.dropsFrames }), run: null };
    this.compiled.set(path, compiled);
    return compiled;
  }

  private async functionOf(path: string, { code }: RewrittenModule): Promise<ModuleFunction> {
    try {
      return await this.loader.load(path, code) as ModuleFunction;
    } catch (error) {
      // The parser let through what this engine refuses. Only Firefox and WebKit say where.
      if (error instanceof SyntaxError) {
        const { lineNumber, line, message } = error as SyntaxError & { lineNumber?: number; line?: number };
        throw new ModuleSyntaxError(message, { path, line: lineNumber ?? line ?? 1, column: 1 });
      }
      throw error;
    }
  }

  private handleFor(record: ModuleRecord, pass: Map<string, ModuleRecord>, rewritten: RewrittenModule): ModuleHandle {
    const { path } = record;
    const enter = () => {
      this.current = path;
    };
    const leave = () => {
      this.current = null;
    };
    const from: object[] = [];
    return {
      from,
      meta: this.options.metaOf?.(path) ?? { url: `file://${encodeURI(path)}` },
      link: async exports => {
        for (const [name, read] of exports()) {
          record.define(name, read);
        }
        for (const { specifier, names, star, line, column } of rewritten.imports) {
          const place = { path, line, column };
          const resolved = this.resolve(specifier, path, place);
          const target = 'external' in resolved ? null : await this.loadRecord(resolved.path, pass, record);
          const namespace = target?.namespace ?? (resolved as { external: object }).external;
          if (!target) {
            ModuleRunner.requireNames(namespace, specifier, names, place);
          }
          from.push(namespace);
          if (star) {
            target?.starImporters.add(record);
            for (const name of Object.keys(namespace)) {
              record.defineFrom(name, namespace);
            }
          }
        }
      },
      enter,
      dynamic: async specifier => {
        const resolved = this.resolve(String(specifier), path, null);
        return 'external' in resolved ? resolved.external : (await this.loadRecord(resolved.path, pass, record)).namespace;
      },
      outside: async <T>(value: T): Promise<Awaited<T>> => {
        leave();
        try {
          return await value;
        } finally {
          enter();
        }
      },
      keep: value => value,
      iterate: async function* (values) {
        leave();
        try {
          for await (const value of values) {
            enter();
            yield value;
            leave();
          }
        } finally {
          enter();
        }
      },
    };
  }

  private resolve(specifier: string, importer: string, place: SourcePosition | null): ResolvedImport {
    try {
      return this.options.resolve(specifier, importer);
    } catch (error) {
      throw error instanceof ModuleResolveError && !error.position ? new ModuleResolveError(error.message, place) : error;
    }
  }

  private noteImports(path: string, { imports, dynamicImports }: RewrittenModule): void {
    const files = new Set<string>();
    for (const specifier of [...imports.map(entry => entry.specifier), ...dynamicImports]) {
      try {
        const resolved = this.options.resolve(specifier, path);
        if ('path' in resolved) {
          files.add(resolved.path);
        }
      } catch {
        // The import itself reports it.
      }
    }
    this.imports.set(path, files);
  }

  /** A JSON file as Vite serves it: the value as the default export, an object's keys as names beside it. */
  private defineJson(record: ModuleRecord, source: string): void {
    let value: unknown;
    try {
      value = JSON.parse(source);
    } catch (error) {
      throw new ModuleSyntaxError((error as Error).message, { path: record.path, line: 1, column: 1 });
    }
    this.imports.set(record.path, new Set());
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [name, item] of Object.entries(value)) {
        record.define(name, () => item);
      }
    }
    record.define('default', () => value);
  }

  /** The engine's modules are complete, so a name one lacks is refused at the import, as the desktop does. */
  private static requireNames(namespace: object, specifier: string, names: ReadonlyMap<string, string>, place: SourcePosition): void {
    for (const name of names.keys()) {
      if (!(name in namespace)) {
        throw new ModuleSyntaxError(`The requested module '${specifier}' does not provide an export named '${name}'`, place);
      }
    }
  }

  /** Names imports in an engine's message (`_$00.from[0].washer is not a function`) as the file does. */
  private static cleanMessage(error: unknown, { handle, imports }: RewrittenModule): void {
    if (!(error instanceof Error) || !error.message.includes(handle)) {
      return;
    }
    const { message } = error;
    const read = `${handle.replace('$', '\\$')}\\.from\\[(\\d+)\\](?:\\.([\\p{ID_Continue}$]+)|\\["([^"]*)"\\])?`;
    const cleaned = message.replace(new RegExp(`\\(0 ?, ?${read}\\)|${read}`, 'gu'), (_, ...groups: (string | undefined)[]) => {
      const [index, dotted, quoted] = groups[0] === undefined ? groups.slice(3) : groups;
      const { specifier, names } = imports[Number(index)];
      const name = dotted ?? quoted;
      return name === undefined ? `the module '${specifier}'` : names.get(name) ?? name;
    });
    try {
      if (typeof error.stack === 'string') {
        error.stack = error.stack.replace(message, () => cleaned);
      }
      error.message = cleaned;
    } catch {
      // A frozen error keeps the engine's wording.
    }
  }
}
