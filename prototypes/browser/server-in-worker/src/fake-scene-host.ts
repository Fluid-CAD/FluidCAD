// A SceneHost over the in-memory project and the real engine. Its loader is
// deliberately small: whole-statement imports become awaits on the same line,
// so statements keep their lines. The module runner prototype answers that
// question properly; this one only has to feed FluidCadServer.
import { isAssemblyDefinition, isPartDefinition, type LoadModuleOptions, type SceneHost } from '../../../../server/src/host/scene-host.ts';
import { ModuleExports } from '../../../../lib/index.ts';
import { installEngineNamespaces } from '../../../../lib/browser/linking.ts';
import { snapshot } from './snapshot.ts';

const LIVE = 'virtual:live-render:';
type Loaded = { exports: Record<string, any>; imports: string[]; done: Promise<void> };

function resolveFrom(importer: string, specifier: string): string {
  const parts = importer.split('/').slice(0, -1);
  for (const segment of specifier.split('/')) {
    if (segment === '..') { parts.pop(); } else if (segment !== '.') { parts.push(segment); }
  }
  return parts.join('/');
}

// One turn of the event loop. With a synchronous kernel and in-memory modules a
// render never leaves the microtask queue, so the worker does not see the
// next call until it ends: ten renders asked for at once all reach the page,
// where the desktop, whose module loads do I/O, answers nine `superseded`.
const { port1: turnIn, port2: turnOut } = new MessageChannel();
const turns: (() => void)[] = [];
turnIn.onmessage = () => turns.shift()?.();
const nextTurn = () => new Promise<void>((resolve) => { turns.push(resolve); turnOut.postMessage(0); });

export class FakeSceneHost implements SceneHost {
  /** Whether a load gives waiting calls a turn first; the prototype measures both. */
  static yields = true;
  private readonly buffers = new Map<string, string>();
  private modules = new Map<string, Loaded>();
  /** The imports of every module ever loaded: `invalidateModule` drops the modules, not the graph. */
  private readonly graph = new Map<string, string[]>();

  async init(): Promise<void> {
    installEngineNamespaces();
  }
  setBuffer(id: string, code: string): void { this.buffers.set(id, code); }
  getBuffer(fileName: string): string | null { return this.buffers.get(LIVE + fileName) ?? null; }
  invalidateModule(): void { this.modules = new Map(); }
  getModuleDependencies(filePath: string): string[] {
    const seen = new Set<string>();
    const visit = (file: string) => {
      if (this.graph.has(file) && !seen.has(file)) {
        seen.add(file);
        this.graph.get(file)!.forEach(visit);
      }
    };
    visit(filePath.replace(LIVE, ''));
    return [...seen];
  }

  async loadModule(filePath: string, options: LoadModuleOptions = {}): Promise<Record<string, any>> {
    const module = await this.loadModuleRaw(filePath);
    const exports: [string, unknown][] = [];
    for (const [name, value] of Object.entries(module)) {
      exports.push([name, await ModuleExports.resolve(value)]);
    }
    options.onExports?.(exports);
    for (const [, value] of exports) {
      if (isAssemblyDefinition(value)) { value.run(); }
      if (isPartDefinition(value)) { value.materialize(); }
    }
    return module;
  }

  async loadModuleRaw(filePath: string): Promise<Record<string, any>> {
    const file = filePath.replace(LIVE, '');
    if (FakeSceneHost.yields) { await nextTurn(); }
    const loaded = this.modules.get(file) ?? this.start(file);
    await loaded.done;
    return loaded.exports;
  }

  private start(file: string): Loaded {
    const code = this.getBuffer(file) ?? snapshot.text(file);
    if (code === null) {
      throw new Error(`Cannot find module '${file}'`);
    }
    const loaded: Loaded = { exports: {}, imports: [], done: Promise.resolve() };
    this.modules.set(file, loaded);
    loaded.done = this.evaluate(file, code, loaded);
    this.graph.set(file, loaded.imports);
    return loaded;
  }

  private evaluate(file: string, code: string, loaded: Loaded): Promise<void> {
    const names: string[] = [];
    const body = code
      .replace(/^import\s+([\s\S]*?)\s+from\s+(['"])([^'"]+)\2;?/gm, (statement, clause: string, _quote, specifier: string) => {
        if (specifier.startsWith('.')) { loaded.imports.push(resolveFrom(file, specifier)); }
        const lines = '\n'.repeat(statement.split('\n').length - 1);
        const bound = clause.startsWith('{') ? clause.replace(/\s+as\s+/g, ': ').replace(/\n/g, ' ')
          : clause.startsWith('*') ? clause.replace(/^\*\s+as\s+/, '') : `{ default: ${clause} }`;
        return `const ${bound} = await __import(${JSON.stringify(specifier)});${lines}`;
      })
      .replace(/^export\s+default\s+/gm, '__exports.default = ')
      .replace(/^export\s+(const|let|function|class)\s+(\w+)/gm, (_all, kind: string, name: string) => { names.push(name); return `${kind} ${name}`; });
    const importer = (specifier: string) => {
      const engine = (globalThis as any).__fluidcad[specifier];
      return engine ?? this.loadModuleRaw(resolveFrom(file, specifier));
    };
    // All on the first line, so line numbers are the file's own. A `file:` URL
    // is the one form every engine's stack parser accepts.
    const source = `(async (__import, __exports) => { "use strict"; ${body}\n;Object.assign(__exports, { ${names.join(', ')} }); })\n//# sourceURL=file://${encodeURI(file)}`;
    return (0, eval)(source)(importer, loaded.exports);
  }
}
