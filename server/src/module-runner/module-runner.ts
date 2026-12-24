import path from 'path';
import { StackFrames, type StackFrame } from '../../../lib/dist/common/stack-frames.js';
import { isPlacedStack, ModuleResolveError, ModuleSyntaxError, type SourcePosition } from './errors.ts';
import { moduleLoader, type ModuleLoader } from './module-loaders.ts';
import { ModuleRewrite, type ImportSite, type RewrittenModule } from './module-rewrite.ts';

export type ModuleNamespace = Record<string, unknown>;

/**
 * What an import names: a file the runner evaluates, a module that exists
 * already (the engine's own), or a file that was made one without being
 * evaluated (`./notes.txt?raw`).
 */
export type ResolvedImport =
  | { file: string; namespace?: undefined }
  | { file: string | null; namespace: object };

export type ModuleRunnerOptions = {
  /** A file's text now. Asked for every evaluation, so it must be cheap; throws when there is none. */
  read(file: string): string;
  /** What `specifier` names from the file `importer`. Throws the error the import fails with. */
  resolve(specifier: string, importer: string): ResolvedImport;
  /** Why no module may import `specifier`, or null. Asked of all that a module names before any of it runs. */
  refusalOf?(specifier: string): string | null;
  /** How a module's text becomes its function; by default the way whose frames this engine names. */
  loader?: ModuleLoader;
};

/** What came of resolving an import. */
type Resolution = { resolved: ResolvedImport; error?: undefined } | { resolved?: undefined; error: unknown };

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
  /** Publishes the exports, then evaluates the static imports. `unnamed` is a default function declared without a name. */
  link(exports: () => [string, () => unknown][], unnamed?: Function): Promise<void>;
  /** The module's own code starts, or goes on. */
  enter(): void;
  dynamic(specifier: unknown): Promise<object>;
  /** What a top-level `await` waits for. */
  outside<T>(value: T): Promise<Awaited<T>>;
  /** What a top-level `for await` goes through. */
  iterate<T>(values: AsyncIterable<T> | Iterable<T>): AsyncIterable<T>;
  /** What a function returns, as it is (`RewriteOptions.keepFrames`). */
  keep<T>(value: T): T;
};

/** One evaluation of a module within one pass. */
class ModuleRecord {
  readonly namespace: ModuleNamespace;
  /** The modules this one's evaluation is waiting for. More than one only under concurrent `import()`s. */
  readonly waitingFor = new Set<ModuleRecord>();
  /** Modules that export all of this one's names again. */
  readonly starImporters = new Set<ModuleRecord>();
  done: Promise<void> | null = null;

  constructor(readonly file: string) {
    this.namespace = Object.create(null) as ModuleNamespace;
    Object.defineProperty(this.namespace, Symbol.toStringTag, { value: 'Module' });
  }

  /** Whether this evaluation cannot finish before `other`'s does. */
  waitsFor(other: ModuleRecord, seen = new Set<ModuleRecord>()): boolean {
    if (this === other) {
      return true;
    }
    seen.add(this);
    return [...this.waitingFor].some((record) => !seen.has(record) && record.waitsFor(other, seen));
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
    if (name !== 'default' && !(name in this.namespace)) {
      this.define(name, () => (source as ModuleNamespace)[name]);
    }
  }
}

/**
 * Evaluates a project's modules file by file where Vite cannot run, each as
 * an async function's body that keeps the file's lines and names its path to
 * the engine. Files come from the `read` it is given, so it runs in a page,
 * a worker and Node alike.
 *
 * Modules are evaluated depth first, one at a time, each once per pass;
 * {@link invalidate} starts a new pass. What was compiled is kept by the
 * file's text, so a pass over unchanged files parses and compiles nothing.
 *
 * Where the desktop's Vite departs from the standard this does too, so that
 * a model does the same in both: a constant read too early in a cycle is
 * undefined, sibling modules with a top-level await run in order, and a name
 * a project file does not export is undefined.
 */
export class ModuleRunner {
  private pass = new Map<string, ModuleRecord>();
  private readonly compiled = new Map<string, CompiledModule>();
  /** The files each file imports, by its last load: kept across passes for the graph queries. */
  private readonly imports = new Map<string, ReadonlySet<string>>();
  private current: string | null = null;
  private readonly loader: ModuleLoader;

  constructor(private readonly options: ModuleRunnerOptions) {
    this.loader = options.loader ?? moduleLoader();
  }

  /**
   * The file whose top level is running now, its awaits included, or null.
   * Exact while modules run one at a time. Of several that a project loads
   * at once (`Promise.all` of `import()`s) with top-level awaits of their
   * own, what one does inside an awaited function may be taken for another's.
   */
  get evaluating(): string | null {
    return this.current;
  }

  /** The namespace of the module at `file`, evaluated unless this pass has. */
  async load(file: string): Promise<ModuleNamespace> {
    return (await this.loadRecord(file, this.pass, null)).namespace;
  }

  /**
   * Makes the next load evaluate every module again or, given the files that
   * changed, those and all that import them, directly or through another. A
   * pass still running keeps its own modules.
   */
  invalidate(changed?: Iterable<string>): void {
    if (!changed) {
      this.pass = new Map();
      return;
    }
    const reached = new Set<string>();
    const queue = [...changed];
    while (queue.length > 0) {
      const file = queue.pop()!;
      if (!reached.has(file)) {
        reached.add(file);
        queue.push(...this.importersOf(file));
      }
    }
    this.pass = new Map([...this.pass].filter(([file]) => !reached.has(file)));
  }

  /**
   * The files `file` imported when it was last loaded, those that could not
   * be among them; null when it never was.
   */
  importsOf(file: string): ReadonlySet<string> | null {
    return this.imports.get(file) ?? null;
  }

  /** The files that import `file` directly. */
  importersOf(file: string): string[] {
    return [...this.imports].filter(([, imports]) => imports.has(file)).map(([importer]) => importer);
  }

  /** The imports of `file` as they are now, put back by the answered function. */
  holdImports(file: string): () => void {
    const held = this.imports.get(file);
    return () => {
      if (held) {
        this.imports.set(file, held);
      } else {
        this.imports.delete(file);
      }
    };
  }

  /** The frames of a stack at their places in the files as written. */
  framesOf(stack: string): StackFrame[] {
    return [...this.readFrames(stack)];
  }

  /** {@link framesOf}, a frame at a time: what the engine's `StackFrames` reads stacks with. */
  *readFrames(stack: string): Generator<StackFrame> {
    const isPlaced = isPlacedStack(stack);
    for (const frame of StackFrames.readText(stack)) {
      const written = isPlaced ? frame : this.original({ ...frame, filePath: this.loader.pathOf(frame.filePath) });
      if (written !== null) {
        yield written;
      }
    }
  }

  /**
   * Names imports in an engine's message as the file does: it reads
   * `_$000.from[0].washer is not a function` where the code says `washer`.
   * The file is the one the error was thrown in, whichever called it.
   */
  nameImports(error: unknown): void {
    if (!(error instanceof Error) || !/_\$\w{3}\.(?:from\[|meta\b)/.test(error.message)) {
      return;
    }
    const { message } = error;
    const thrownIn = this.framesOf(error.stack ?? '').find((frame) => this.compiled.has(frame.filePath));
    const imports = this.compiled.get(thrownIn?.filePath ?? '')?.rewritten.imports ?? [];
    const read = String.raw`_\$\w{3}\.from\[(\d+)\](?:\.([\p{ID_Continue}$]+)|\["([^"]*)"\])?`;
    const named = message.replace(new RegExp(String.raw`\(0 ?, ?${read}\)|${read}`, 'gu'), (_, ...groups: (string | undefined)[]) => {
      const [index, dotted, quoted] = groups[0] === undefined ? groups.slice(3) : groups;
      const from = imports[Number(index)];
      const name = dotted ?? quoted;
      return name === undefined ? `the module '${from?.specifier}'` : from?.names.get(name) ?? name;
    }).replace(/_\$\w{3}\.meta\b/g, 'import.meta');
    try {
      if (typeof error.stack === 'string') {
        error.stack = error.stack.replace(message, () => named);
      }
      error.message = named;
    } catch {
      // A frozen error keeps the engine's wording.
    }
  }

  /** A frame of a module's code with its column as written; null for one in the code around it, and any other frame as it is. */
  private original(frame: StackFrame): StackFrame | null {
    const rewritten = this.compiled.get(frame.filePath)?.rewritten;
    if (!rewritten || frame.column < 1) {
      return frame;
    }
    const { calls, columns, firstLineOffset } = rewritten;
    const column = frame.column - 1 - (frame.line === 1 ? this.loader.prefix.length + firstLineOffset : 0);
    return column < 0 ? null : { ...frame, column: calls.columnOf(frame.line, columns.original(frame.line, column)) + 1 };
  }

  private async loadRecord(file: string, pass: Map<string, ModuleRecord>, importer: ModuleRecord | null): Promise<ModuleRecord> {
    let record = pass.get(file);
    if (record && importer && record.waitsFor(importer)) {
      // A cycle: the importer gets the namespace as far as it stands.
      return record;
    }
    if (!record) {
      record = new ModuleRecord(file);
      pass.set(file, record);
    }
    importer?.waitingFor.add(record);
    try {
      record.done ??= this.evaluate(record, pass, importer);
      await record.done;
    } finally {
      importer?.waitingFor.delete(record);
    }
    return record;
  }

  private async evaluate(record: ModuleRecord, pass: Map<string, ModuleRecord>, importer: ModuleRecord | null): Promise<void> {
    const { file } = record;
    if (!this.imports.has(file)) {
      this.imports.set(file, new Set());
    }
    // As an editor counts columns, a byte order mark is not one.
    const source = this.options.read(file).replace(/^\uFEFF/, '');
    if (file.endsWith('.json')) {
      this.defineJson(record, source);
      return;
    }
    const compiled = this.compile(file, source);
    const { rewritten } = compiled;
    const resolved = this.resolveImports(file, rewritten);
    try {
      compiled.run ??= await this.functionOf(file, rewritten);
      await compiled.run(this.handleFor(record, pass, rewritten, resolved));
    } catch (error) {
      this.nameImports(error);
      throw error;
    } finally {
      this.current = importer?.file ?? null;
    }
  }

  private compile(file: string, source: string): CompiledModule {
    const kept = this.compiled.get(file);
    if (kept?.source === source) {
      return kept;
    }
    const compiled: CompiledModule = { source, rewritten: ModuleRewrite.of(source, file, { keepFrames: this.loader.dropsFrames }), run: null };
    this.compiled.set(file, compiled);
    return compiled;
  }

  private async functionOf(file: string, { code }: RewrittenModule): Promise<ModuleFunction> {
    try {
      return await this.loader.load(file, code) as ModuleFunction;
    } catch (error) {
      // The parser let through what this engine refuses. Only Firefox and WebKit say where.
      if (error instanceof SyntaxError) {
        const { lineNumber, line, message } = error as SyntaxError & { lineNumber?: number; line?: number };
        throw new ModuleSyntaxError(message, { path: file, line: lineNumber ?? line ?? 1, column: 1 });
      }
      throw error;
    }
  }

  private handleFor(
    record: ModuleRecord,
    pass: Map<string, ModuleRecord>,
    rewritten: RewrittenModule,
    resolvedImports: ReadonlyMap<string, Resolution>,
  ): ModuleHandle {
    const { file } = record;
    const enter = () => {
      this.current = file;
    };
    const from: object[] = [];
    return {
      from,
      meta: { url: `file://${encodeURI(file).replace(/[?#]/g, encodeURIComponent)}`, filename: file, dirname: path.dirname(file) },
      link: async (exports, unnamed) => {
        if (unnamed) {
          Object.defineProperty(unnamed, 'name', { value: 'default', configurable: true });
        }
        for (const [name, read] of exports()) {
          record.define(name, read);
        }
        for (const { specifier, names, star, line, column } of rewritten.imports) {
          const position = { path: file, line, column };
          const { resolved, error } = resolvedImports.get(specifier)!;
          if (!resolved) {
            throw error instanceof ModuleResolveError ? error.at(position) : error;
          }
          const target = resolved.namespace ? null : await this.loadRecord(resolved.file, pass, record);
          const namespace = target?.namespace ?? resolved.namespace!;
          if (resolved.file === null) {
            ModuleRunner.requireNames(namespace, specifier, names, position);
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
      dynamic: async (specifier) => {
        const name = String(specifier);
        const refusal = this.options.refusalOf?.(name);
        if (refusal) {
          throw new ModuleResolveError(refusal);
        }
        const resolved = this.options.resolve(name, file);
        return resolved.namespace ?? (await this.loadRecord(resolved.file, pass, record)).namespace;
      },
      outside: async <T>(value: T): Promise<Awaited<T>> => {
        try {
          return await value;
        } finally {
          enter();
        }
      },
      iterate: async function* (values) {
        try {
          for await (const value of values) {
            enter();
            yield value;
          }
        } finally {
          enter();
        }
      },
      keep: (value) => value,
    };
  }

  /** What each import a module names loads, or the error it fails with, and the files among them noted for the graph queries. */
  private resolveImports(file: string, { imports, dynamicImports }: RewrittenModule): Map<string, Resolution> {
    const named: ImportSite[] = [...imports, ...dynamicImports];
    for (const { specifier, line, column } of named) {
      const refusal = this.options.refusalOf?.(specifier);
      if (refusal) {
        throw new ModuleResolveError(refusal, { position: { path: file, line, column } });
      }
    }
    const resolutions = new Map<string, Resolution>();
    const files = new Set<string>();
    for (const { specifier } of named) {
      if (resolutions.has(specifier)) {
        continue;
      }
      try {
        const resolved = this.options.resolve(specifier, file);
        resolutions.set(specifier, { resolved });
        if (resolved.file !== null) {
          files.add(resolved.file);
        }
      } catch (error) {
        resolutions.set(specifier, { error });
        // The module depends on that file all the same: making it, or another change to it, changes the module.
        if (error instanceof ModuleResolveError && error.file) {
          files.add(error.file);
        }
      }
    }
    this.imports.set(file, files);
    return resolutions;
  }

  /** A JSON file as Vite serves it: the value as the default export, an object's keys as names beside it. */
  private defineJson(record: ModuleRecord, source: string): void {
    let value: unknown;
    try {
      value = JSON.parse(source);
    } catch (error) {
      throw new ModuleSyntaxError((error as Error).message, { path: record.file, ...ModuleRunner.placeInJson(source, error as Error) });
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [name, item] of Object.entries(value)) {
        record.define(name, () => item);
      }
    }
    record.define('default', () => value);
  }

  /** Where a JSON text stops being one, as the message says: V8 counts characters, Firefox lines and columns, and WebKit is silent. */
  private static placeInJson(source: string, { message }: Error): { line: number; column: number } {
    const place = /line (\d+) column (\d+)/.exec(message);
    if (place) {
      return { line: Number(place[1]), column: Number(place[2]) };
    }
    const offset = /position (\d+)/.exec(message);
    const lines = source.slice(0, offset ? Number(offset[1]) : 0).split('\n');
    return { line: lines.length, column: lines.at(-1)!.length + 1 };
  }

  /** The engine's modules are complete, so a name one lacks is refused at the import, as the desktop does. */
  private static requireNames(namespace: object, specifier: string, names: ReadonlyMap<string, string>, position: SourcePosition): void {
    for (const name of names.keys()) {
      if (!(name in namespace)) {
        throw new ModuleSyntaxError(`The requested module '${specifier}' does not provide an export named '${name}'`, position);
      }
    }
  }
}
