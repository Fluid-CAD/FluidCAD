import { describe, expect, it } from 'vitest';
import { ModuleSyntaxError } from '../../src/module-runner/errors.ts';
import { ModuleRewrite } from '../../src/module-runner/module-rewrite.ts';
import { MODULE_CASES, SYNTAX_CASES } from '../fixtures/module-runner/module-cases.ts';
import { load, runnerOver } from '../fixtures/module-runner/suite.ts';

/** The rewritten source without the wrapper around it. */
function body(source: string): string {
  const { code, firstLineOffset, handle } = ModuleRewrite.of(source, '/a.js');
  return code.slice(firstLineOffset, code.lastIndexOf(`\nfunction ${handle}e(){`)).replaceAll(handle, '$');
}

const lineCount = (text: string) => text.split('\n').length;

describe('ModuleRewrite', () => {
  it('keeps every line of every case', () => {
    for (const { files } of MODULE_CASES) {
      for (const [name, source] of Object.entries(files).filter(([file]) => file.endsWith('.js'))) {
        expect(lineCount(body(source)), name).toBe(lineCount(source));
      }
    }
  });

  it('keeps the columns of a line it only takes an import or an export out of', () => {
    expect(body(`import { a } from './b.js'; x();`)).toBe(`;                           x();`);
    expect(body(`export const a = 1, b = 2;`)).toBe(`       const a = 1, b = 2;`);
    expect(body(`import {\n  a,\n} from './b.js'\nx();`)).toBe(`;       \n    \n               \nx();`);
  });

  it('reads an imported name off the live namespace, and calls it without a this', () => {
    expect(body(`import { a } from './b.js'\na(a, a.b, a.b(), { a }, new a());`).split('\n')[1])
      .toBe('(0,$.from[0].a)($.from[0].a, $.from[0].a.b, $.from[0].a.b(), { a:$.from[0].a }, new $.from[0].a());');
  });

  it('closes a statement only where the next one would be read as its arguments', () => {
    expect(body(`import { a } from './b.js'\nconst x = 1\na()\nx\na`).split('\n').slice(1)).toEqual([
      'const x = 1;', '(0,$.from[0].a)()', 'x', '$.from[0].a',
    ]);
  });

  it('always opens with a wrapper of one width', () => {
    const widths = ['', 'const _$000 = 1, _$001 = 2;', `import './a.js'`].map((source) => ModuleRewrite.of(source, '/a.js').firstLineOffset);
    expect(new Set(widths).size).toBe(1);
  });

  it('lists what a module imports, with the place of each statement', () => {
    const { imports, dynamicImports } = ModuleRewrite.of(
      `import d, { a as b } from './a.js';\n  export * from './c.js'; import('./e.js'); import(other); export * as n from './d.js';`, '/a.js');
    expect(imports.map(({ specifier, star, line, column, names }) => [specifier, star, line, column, [...names]])).toEqual([
      ['./a.js', false, 1, 1, [['default', 'd'], ['a', 'b']]],
      ['./c.js', true, 2, 3, []],
      ['./d.js', false, 2, 60, []],
    ]);
    expect(dynamicImports).toEqual([{ specifier: './e.js', line: 2, column: 27 }]);
  });

  it.each(SYNTAX_CASES)('places $name', ({ source, line, column }) => {
    let thrown: unknown;
    try {
      ModuleRewrite.of(source, '/p/main.part.js');
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ModuleSyntaxError);
    expect((thrown as ModuleSyntaxError).position).toEqual({ path: '/p/main.part.js', line, column });
  });
});

/**
 * A project's files and their names are not to be trusted: whatever they
 * hold is the module's own code or a string, never the runner's.
 */
describe('a file that tries to get out of its module', () => {
  const escaped = globalThis as { escaped?: string };
  const evaluated = async (files: Record<string, string>, entry = 'main.js') => {
    delete escaped.escaped;
    const loaded = await load(runnerOver(files), entry).then((namespace) => namespace, (error) => error);
    return loaded as Record<string, any>;
  };

  it.each([
    ['closes the function', `}}); globalThis.escaped = 'out'; (async () => { {`],
    ['closes the function and the call', `}})(); globalThis.escaped = 'out'; (function () { return async () => {`],
    ['ends early after a comment', `/* */ } globalThis.escaped = 'out'; {`],
    ['leaves a comment open', `globalThis.escaped = 'out'; /*`],
    ['leaves a template open', 'globalThis.escaped = "out"; `${'],
    ['returns', `globalThis.escaped = 'out'; return;`],
    ['closes with a Unicode line break', `// \u2028}}); globalThis.escaped = 'out'; (async () => {`],
  ])('is refused when it %s', async (_, source) => {
    expect(await evaluated({ 'main.js': source })).toBeInstanceOf(SyntaxError);
    expect(escaped.escaped).toBeUndefined();
  });

  it('cannot guess the runner\'s handle, written out or escaped', async () => {
    const { handle } = ModuleRewrite.of('', '/a.js');
    const [digits, first] = [handle.slice(2), handle.charCodeAt(2).toString(16)];
    for (const name of [
      handle, `\\u005f$${digits}`, `\\u{5f}$${digits}`, `_\\u0024${digits}`, `_\\u{00024}${digits}`, `_$\\u00${first}${digits.slice(1)}`,
    ]) {
      const { result } = await evaluated({ 'main.js': `import { a } from './a.js'; export const result = [typeof ${name}, a];`, 'a.js': 'export const a = 1;' });
      expect(result, name).toEqual(['undefined', 1]);
    }
  });

  it('gets no other name through a comment that names scripts', async () => {
    for (const comment of ['//# sourceURL=/project/other.part.js', '/*@ sourceURL=/project/other.part.js */', '//# sourceMappingURL=data:application/json,{}']) {
      const runner = runnerOver({ 'main.part.js': `${comment}\nexport const { stack } = new Error();\n${comment}` });
      const { stack } = await load(runner, 'main.part.js');
      expect(runner.framesOf(stack.slice(stack.indexOf('\n') + 1))[0], comment).toMatchObject({ filePath: '/project/main.part.js', line: 2 });
    }
  });

  it('keeps names of imports, exports and files as text', async () => {
    const odd = `"]; globalThis.escaped = 'out'; ["`;
    const file = `x'); globalThis.escaped = 'out'; ('\u2028" \n.part.js`;
    const { result } = await evaluated({
      'main.js': `import * as all from ${JSON.stringify(`./${file}`)}; import { ${JSON.stringify(odd)} as got } from ${JSON.stringify(`./${file}`)}; export const result = [got, Object.keys(all), all.stack];`,
      [file]: `const a = 1; export { a as ${JSON.stringify(odd)} };\nexport const { stack } = new Error('m');`,
    });
    expect(result.slice(0, 2)).toEqual([1, [odd, 'stack']]);
    expect(escaped.escaped).toBeUndefined();
  });

  it('names a file in frames as it is, whatever its name holds', async () => {
    for (const file of [`a b (1) 100% @x.part.js`, `it's "x".part.js`, `قطعة.part.js`, `a\nglobalThis.escaped = 'out'.part.js`]) {
      delete escaped.escaped;
      const runner = runnerOver({ [file]: `\n  throw new Error('here');` });
      const error = await load(runner, file).catch((thrown) => thrown);
      expect(runner.framesOf(error.stack.split('\n').slice(1).join('\n'))[0], file).toEqual({ filePath: `/project/${file}`, line: 2, column: 9 });
      expect(escaped.escaped).toBeUndefined();
    }
  });

  it('reads `<!--` as a module does', async () => {
    expect((await evaluated({ 'main.js': `let b = 1; const a = 2; export const result = a<!--b;` })).result).toBe(false);
  });

  it('gives a file no way to the runner through this or arguments', async () => {
    const { result } = await evaluated({ 'main.js': `export const result = [typeof this, arguments.length];` });
    expect(result).toEqual(['undefined', 0]);
  });

  it('keeps keys of a JSON file from reaching a prototype', async () => {
    const { result } = await evaluated({ 'main.js': `import * as all from './a.json'; export const result = [Object.getPrototypeOf(all), {}.polluted];`, 'a.json': `{ "__proto__": { "polluted": 1 }, "constructor": 2 }` });
    expect(result).toEqual([null, undefined]);
  });
});
