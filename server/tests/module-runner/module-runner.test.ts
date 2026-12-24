import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { EvalLoader, moduleLoader } from '../../src/module-runner/module-loaders.ts';
import { MODULE_CASES } from '../fixtures/module-runner/module-cases.ts';
import { errorAnswers, load, moduleAnswers, runnerOver, siteAnswers } from '../fixtures/module-runner/suite.ts';

const answers = await moduleAnswers(MODULE_CASES);
const fixture = (name: string) => readFileSync(new URL(`../fixtures/module-runner/${name}`, import.meta.url), 'utf8');

describe('module semantics', () => {
  it.each(MODULE_CASES)('$name', ({ name, expected }) => {
    expect(answers[name].value, answers[name].error).toEqual(expected);
  });
});

describe('an engine that leaves frames out', () => {
  // The rewrite made for WebKit, evaluated here: it must mean the same.
  class KeepingLoader extends EvalLoader {
    override readonly dropsFrames = true;
  }

  it('gets modules that answer alike', async () => {
    for (const { name, files, expected } of MODULE_CASES) {
      const { result } = await load(runnerOver(files, {}, { loader: new KeepingLoader() }), 'main.js');
      expect(JSON.parse(JSON.stringify(result)), name).toEqual(expected);
    }
  });

  it('has every returned call passed on, in every form', async () => {
    const runner = runnerOver({ 'main.js': `const f = (...x) => x.length;
      const all = [() => f(1), async (a = (1)) => f(a, 2), a=>(a, f(3)), () => { return f(1, 2) }, () => { return (0, f(4)); }, () => { return 0, f(5, 5) }, () => { return true ? f() : 0 },
        () => /* ( */ (f(6)), () => 0 || f(7, 7), () => f?.(8), () => ({ x: f(9) }).x, function () { return f\`t\` }];
      class K { a = f(1); static b = (0, f(1, 2)); ['c'] = f(); n = 4; me = this.n; list = [f(1)]; g = () => 1; static h = class {} }
      export const result = [...await Promise.all(all.map(g => g())), new K().a, K.b, new K().c, new K().me, new K().list[0], new K().g.name, K.h.name];` }, {}, { loader: new KeepingLoader() });
    expect((await load(runner, 'main.js')).result).toEqual([1, 2, 1, 2, 1, 2, 0, 1, 2, 1, 1, 1, 1, 2, 0, 4, 1, 'g', 'h']);
  });

  it('is told apart by its frames: Node names evaluated code', () => {
    expect(moduleLoader()).toBeInstanceOf(EvalLoader);
  });
});

describe('source locations', () => {
  it('places every call where its name is written', async () => {
    const files = { 'sites.part.js': fixture('sites.part.js'), 'probe.js': fixture('probe.js') };
    const lines = files['sites.part.js'].split('\n');
    const sites = (await siteAnswers(files, ['sites.part.js']))['sites.part.js'];
    expect(sites.length).toBeGreaterThan(55);
    for (const [label, site] of sites) {
      const text = lines[site!.line - 1].slice(site!.column - 1);
      // A call names itself, or opens its arguments where there is no name to point at.
      expect(text, label).toMatch(/^(at|new|through|\(|`)/);
      expect(lines.slice(site!.line - 1, site!.line + 1).join('\n'), label).toContain(label.split(' ')[0]);
    }
  });

  it('gives an error its place, and names an import as the file does', async () => {
    const at = (line: number, column: number, file = 'main.part.js') => ({ file, line, column });
    expect(await errorAnswers()).toEqual({
      'a throw at the top level': { message: 'at the top', at: at(3, 9), sameAgain: true },
      'a throw after an await': { message: 'later', at: at(3, 12), sameAgain: true },
      'a throw in an imported file': { message: 'deep', at: at(2, 9, 'b.part.js'), sameAgain: true },
      'a call of a missing export': { message: 'gone is not a function', at: at(2, 14), sameAgain: true },
      'a use of nothing': { message: 'nothing is not defined', at: at(2, 4), sameAgain: true },
      'a message that reads like a frame': { message: 'skipped by\n    at copy (/project/other.part.js:9:9)', at: at(2, 7), sameAgain: true },
      'an import of nothing': {
        message: `Cannot find module './nowhere.js': there is no file /project/nowhere.js (/project/main.part.js:2:1)`, at: at(2, 1), sameAgain: true,
      },
      'a name the engine lacks': {
        message: `The requested module 'fluidcad/core' does not provide an export named 'nope' (/project/main.part.js:2:1)`, at: at(2, 1), sameAgain: true,
      },
    });
  });
});

describe('passes', () => {
  const counted = { 'main.js': `import './lib.js'; globalThis.evaluated.push('main');`, 'lib.js': `globalThis.evaluated.push('lib');` };
  const evaluated: string[] = [];
  Object.assign(globalThis, { evaluated });
  afterAll(() => {
    delete (globalThis as { evaluated?: string[] }).evaluated;
  });

  it('evaluates each module once, and again after an invalidation', async () => {
    const runner = runnerOver(counted);
    await load(runner, 'main.js');
    await load(runner, 'main.js');
    expect(evaluated.splice(0)).toEqual(['lib', 'main']);
    runner.invalidate();
    await load(runner, 'main.js');
    expect(evaluated.splice(0)).toEqual(['lib', 'main']);
  });

  it('evaluates again only what a changed file reaches', async () => {
    const note = (name: string, ...imports: string[]) => `${imports.map((file) => `import './${file}.js'; `).join('')}globalThis.evaluated.push('${name}');`;
    const runner = runnerOver({
      'main.js': note('main', 'a', 'b'), 'a.js': note('a', 'shared', 'deep'), 'b.js': note('b', 'shared'), 'shared.js': note('shared'),
      'deep.js': note('deep', 'a'),
    });
    await load(runner, 'main.js');
    expect(evaluated.splice(0)).toEqual(['shared', 'deep', 'a', 'b', 'main']);
    runner.invalidate(['/project/b.js']);
    await load(runner, 'main.js');
    expect(evaluated.splice(0)).toEqual(['b', 'main']);
    // `a` and `deep` import each other.
    runner.invalidate(['/project/deep.js']);
    await load(runner, 'main.js');
    expect(evaluated.splice(0)).toEqual(['deep', 'a', 'main']);
    runner.invalidate(['/project/unknown.js']);
    await load(runner, 'main.js');
    expect(evaluated.splice(0)).toEqual([]);
  });

  it('compiles a file again only when its text changed', async () => {
    let compiled = 0;
    class CountingLoader extends EvalLoader {
      override load(path: string, code: string): unknown {
        compiled++;
        return super.load(path, code);
      }
    }
    const files: Record<string, string> = { ...counted };
    const runner = runnerOver(files, {}, { loader: new CountingLoader() });
    for (const text of [counted['lib.js'], counted['lib.js'], `${counted['lib.js']} export const b = 1;`]) {
      files['lib.js'] = text;
      runner.invalidate();
      await load(runner, 'main.js');
    }
    expect(compiled).toBe(3);
  });

  it('keeps a pass that is still running apart from the next', async () => {
    const gates: (() => void)[] = [];
    const gate = () => new Promise<void>((done) => gates.push(done));
    const files: Record<string, string> = {
      'main.js': `import { a } from './lib.js'; import { gate } from 'fluidcad/core'; await gate(); export const seen = [a, (await import('./lib.js')).a];`,
      'lib.js': `export const a = 'old';`,
    };
    const runner = runnerOver(files, { 'fluidcad/core': { gate } });
    const first = load(runner, 'main.js');
    await expect.poll(() => gates.length).toBe(1);
    files['lib.js'] = `export const a = 'new';`;
    runner.invalidate();
    const second = load(runner, 'main.js');
    await expect.poll(() => gates.length).toBe(2);
    gates.forEach((open) => open());
    expect((await first).seen).toEqual(['old', 'old']);
    expect((await second).seen).toEqual(['new', 'new']);
  });

  it('recovers when the file that failed is mended', async () => {
    const files: Record<string, string> = { 'main.js': `import { a } from './lib.js'; export const b = a;`, 'lib.js': `export const a = ;` };
    const runner = runnerOver(files);
    await expect(load(runner, 'main.js')).rejects.toThrow('Unexpected token (/project/lib.js:1:18)');
    files['lib.js'] = `export const a = 1;`;
    runner.invalidate();
    expect((await load(runner, 'main.js')).b).toBe(1);
  });
});

describe('the graph', () => {
  it('knows a file\'s imports and importers, dynamic ones and missing files among them', async () => {
    const runner = runnerOver({ 'main.js': `import './a.js'; if (false) await import('./lazy.js'); await import('./gone.js').catch(() => {});`, 'a.js': '', 'lazy.js': '' });
    expect(runner.importsOf('/project/main.js')).toBeNull();
    await load(runner, 'main.js');
    expect([...runner.importsOf('/project/main.js')!]).toEqual(['/project/a.js', '/project/lazy.js', '/project/gone.js']);
    expect(runner.importersOf('/project/gone.js')).toEqual(['/project/main.js']);
  });
});

describe('the module that is evaluating', () => {
  it('is known through imports, awaits, loops and failures, and is null outside', async () => {
    const seen: [string, string | null][] = [];
    const note = (label: string) => { seen.push([label, runner.evaluating?.slice('/project/'.length) ?? null]); };
    const engine = { note };
    const from = `import { note } from 'fluidcad/core';`;
    const runner = runnerOver({
      'main.js': `${from} note('main'); import './a.js'; await null; note('main after');
        for await (const x of (async function* () { yield 1; })()) { note('main loop'); } note('main last');
        try { await import('./fails.js'); } catch { note('main caught'); }`,
      'a.js': `${from} note('a'); await 1; note('a after'); import './b.js';`,
      'b.js': `${from} note('b');`,
      'fails.js': `${from} note('fails'); throw 1;`,
    }, { 'fluidcad/core': engine });
    await load(runner, 'main.js');
    note('done');
    expect(seen).toEqual([
      ['b', 'b.js'], ['a', 'a.js'], ['a after', 'a.js'], ['main', 'main.js'], ['main after', 'main.js'],
      ['main loop', 'main.js'], ['main last', 'main.js'], ['fails', 'fails.js'], ['main caught', 'main.js'], ['done', null],
    ]);
  });
});
