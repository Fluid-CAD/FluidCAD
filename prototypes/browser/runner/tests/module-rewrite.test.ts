import { describe, expect, it } from 'vitest';
import { MODULE_CASES, SYNTAX_CASES } from '../cases/module-cases.ts';
import { ModuleSyntaxError } from '../src/errors.ts';
import { ModuleRewrite } from '../src/module-rewrite.ts';

/** The rewritten source without the wrapper around it. */
function body(source: string): string {
  const { code, firstLineOffset, handle } = ModuleRewrite.of(source, '/a.js');
  return code.slice(firstLineOffset, code.lastIndexOf(`\nfunction ${handle}e(){`)).replaceAll(`${handle}`, '$');
}

const lineCount = (text: string) => text.split('\n').length;

describe('ModuleRewrite', () => {
  it('keeps every line of every case', () => {
    for (const { files } of MODULE_CASES) {
      for (const [path, source] of Object.entries(files).filter(([name]) => name.endsWith('.js'))) {
        expect(lineCount(body(source)), path).toBe(lineCount(source));
      }
    }
  });

  it('keeps the columns of a line it only takes an import or an export out of', () => {
    expect(body(`import { a } from './b.js'; x();`)).toBe(`;                           x();`);
    expect(body(`export const a = 1, b = 2;`)).toBe(`       const a = 1, b = 2;`);
    expect(body(`export default 1 + 2;`)).toBe(`const $d=   1 + 2;`);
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
    const widths = ['', 'const _$00 = 1, _$01 = 2;', `import './a.js'`].map(source => ModuleRewrite.of(source, '/a.js').firstLineOffset);
    expect(new Set(widths).size).toBe(1);
  });

  it('lists what a module imports, with the place of each', () => {
    const { imports, dynamicImports } = ModuleRewrite.of(
      `import d, { a as b } from './a.js';\n  export * from './c.js'; import('./e.js'); import(other); export * as n from './d.js';`, '/a.js');
    expect(imports.map(({ specifier, star, line, column, names }) => [specifier, star, line, column, [...names]])).toEqual([
      ['./a.js', false, 1, 27, [['default', 'd'], ['a', 'b']]],
      ['./c.js', true, 2, 17, []],
      ['./d.js', false, 2, 79, []],
    ]);
    expect(dynamicImports).toEqual(['./e.js']);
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
