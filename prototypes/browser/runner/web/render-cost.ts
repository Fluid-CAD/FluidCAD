import type { Files } from './suite.ts';
import { load, runnerOver } from './suite.ts';
import { ModuleRewrite } from '../src/module-rewrite.ts';
import { encodeSourceUrl } from '../src/source-url.ts';

const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1];

/** `count` runs of `body`, the median of one in ms: browsers coarsen the clock, so runs are timed in groups. */
async function timed(count: number, group: number, body: (n: number) => unknown): Promise<number> {
  const times: number[] = [];
  for (let n = 0; n < count; n += group) {
    const start = performance.now();
    for (let i = 0; i < group; i++) {
      await body(n + i);
    }
    times.push((performance.now() - start) / group);
  }
  return median(times);
}

/** The engine's names a project imports, each a stand-in that answers itself to any use. */
export function stubEngine(files: Files): Record<string, object> {
  const chain: unknown = new Proxy(function () {}, {
    get: (_, key) => (key === Symbol.toPrimitive || key === 'then' ? undefined : chain),
    apply: () => chain,
    construct: () => chain as object,
  });
  const engine: Record<string, Record<string, unknown>> = {};
  for (const [path, source] of scriptsOf(files)) {
    for (const { specifier, names } of ModuleRewrite.of(source, path).imports) {
      if (specifier.startsWith('fluidcad')) {
        engine[specifier] ??= {};
        names.forEach((_, name) => { engine[specifier][name] = chain; });
      }
    }
  }
  return engine;
}

const scriptsOf = (files: Files) => Object.entries(files).filter(([path]) => path.endsWith('.js') && path !== 'init.js');

/** `files` with its parts `times` over, and an entry that imports them all. */
export function enlarged(files: Files, times: number): { files: Files; entry: string } {
  const larger = { ...files };
  const imports: string[] = [];
  for (let n = 0; n < times; n++) {
    for (const [path, source] of scriptsOf(files).filter(([path]) => /^(parts\/[^/]*\.part|features\/.*)\.js$/.test(path))) {
      const copy = path.replace(/\/([^/]*)$/, `/v${n}-$1`);
      larger[copy] = source;
      imports.push(`import * as m${imports.length} from './${copy}';`);
    }
  }
  return { files: { ...larger, 'all.part.js': `${imports.join('\n')}\nexport const all = [m0];` }, entry: 'all.part.js' };
}

/**
 * One render's module work over a project: with nothing changed, with the
 * entry edited, and what rewriting and compiling every file costs. The
 * engine is stubs, so none of it is geometry.
 */
export async function renderCost({ files: own, entry: ownEntry, times }: { files: Files; entry: string; times: number }) {
  const { files, entry } = times === 0 ? { files: own, entry: ownEntry } : enlarged(own, times);
  const stubs = stubEngine(files);
  const live = { ...files };
  const runner = runnerOver(live, stubs);
  const start = performance.now();
  await load(runner, entry);
  const first = performance.now() - start;
  const render = async () => {
    runner.invalidate();
    await load(runner, entry);
  };
  const unchanged = await timed(400, 20, render);
  const entryEdited = await timed(200, 10, n => {
    live[entry] = `${files[entry]}\n// edit ${n}`;
    return render();
  });
  const sources = scriptsOf(files);
  const rewriteAll = await timed(60, 5, () => sources.forEach(([name, source]) => ModuleRewrite.of(source, name)));
  const rewritten = sources.map(([name, source]) => [name, ModuleRewrite.of(source, name).code] as const);
  const compileAll = await timed(60, 5, n => rewritten.forEach(([name, code]) => (0, eval)(`${code}\n// ${n}\n//# sourceURL=${encodeSourceUrl(name)}`)));
  return { modules: sources.length, characters: sources.reduce((sum, [, source]) => sum + source.length, 0), first, unchanged, entryEdited, rewriteAll, compileAll };
}
