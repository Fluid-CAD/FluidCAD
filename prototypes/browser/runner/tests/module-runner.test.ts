import { describe, expect, it } from 'vitest';
import { MODULE_CASES } from '../cases/module-cases.ts';
import { EvalLoader } from '../src/module-loaders.ts';
import { load, moduleAnswers, runnerOver, scriptSite, siteAnswers } from '../web/suite.ts';
import { readFileSync } from 'node:fs';

const answers = await moduleAnswers(MODULE_CASES);
const fixture = (name: string) => readFileSync(new URL(`../cases/${name}`, import.meta.url), 'utf8');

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
      expect(lines.slice(site!.line - 1, site!.line + 1).join('\n'), label).toContain(label.replace('field', 'field').split(' ')[0]);
    }
  });

  it('gives an error its place in the file that threw', async () => {
    const runner = runnerOver({ 'a.part.js': `import './b.part.js';`, 'b.part.js': `const a = 1;\n  throw new Error('x');` });
    const error = await load(runner, 'a.part.js').catch(thrown => thrown);
    expect(scriptSite(runner, error)).toEqual({ file: 'b.part.js', line: 2, column: 9 });
  });
});

describe('passes', () => {
  const counted = { 'main.js': `import './lib.js'; globalThis.evaluated.push('main');`, 'lib.js': `globalThis.evaluated.push('lib');` };
  const evaluated: string[] = [];
  Object.assign(globalThis, { evaluated });

  it('evaluates each module once, and again after an invalidation', async () => {
    const runner = runnerOver(counted);
    await load(runner, 'main.js');
    await load(runner, 'main.js');
    expect(evaluated.splice(0)).toEqual(['lib', 'main']);
    runner.invalidate();
    await load(runner, 'main.js');
    expect(evaluated.splice(0)).toEqual(['lib', 'main']);
  });

  it('compiles a file again only when its text changed', async () => {
    let compiled = 0;
    const files: Record<string, string> = { ...counted };
    const runner = runnerOver(files, {}, { loader: new EvalLoader(code => { compiled++; return (0, eval)(code); }) });
    for (const text of [counted['lib.js'], counted['lib.js'], `${counted['lib.js']} export const b = 1;`]) {
      files['lib.js'] = text;
      runner.invalidate();
      await load(runner, 'main.js');
    }
    expect(compiled).toBe(3);
  });

  it('keeps a pass that is still running apart from the next', async () => {
    let release = () => {};
    Object.assign(globalThis, { gate: () => new Promise<void>(done => { release = done; }) });
    const files: Record<string, string> = {
      'main.js': `import { a } from './lib.js'; await globalThis.gate(); export const seen = [a, (await import('./lib.js')).a];`,
      'lib.js': `export const a = 'old';`,
    };
    const runner = runnerOver(files);
    const first = load(runner, 'main.js');
    await new Promise(done => setTimeout(done, 5));
    const releaseFirst = release;
    files['lib.js'] = `export const a = 'new';`;
    runner.invalidate();
    const second = load(runner, 'main.js');
    await new Promise(done => setTimeout(done, 5));
    release();
    releaseFirst();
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

describe('the module that is evaluating', () => {
  it('is known through imports, awaits, loops and failures, and is null outside', async () => {
    const seen: [string, string | null][] = [];
    const note = (label: string) => { seen.push([label, runner.evaluating?.slice('/project/'.length) ?? null]); };
    Object.assign(globalThis, { note, outside: async () => { await null; note('outside'); } });
    const runner = runnerOver({
      'main.js': `note('main'); import './a.js'; await outside(); note('main after');
        for await (const x of (async function* () { yield 1; })()) { note('main loop'); } note('main last');
        try { await import('./fails.js'); } catch { note('main caught'); }`,
      'a.js': `note('a'); await 1; note('a after'); import './b.js';`,
      'b.js': `note('b');`,
      'fails.js': `note('fails'); throw 1;`,
    });
    const loaded = load(runner, 'main.js');
    await loaded;
    note('done');
    expect(seen).toEqual([
      ['b', 'b.js'], ['a', 'a.js'], ['a after', 'a.js'], ['main', 'main.js'], ['outside', null], ['main after', 'main.js'],
      ['main loop', 'main.js'], ['main last', 'main.js'], ['fails', 'fails.js'], ['main caught', 'main.js'], ['done', null],
    ]);
  });
});
