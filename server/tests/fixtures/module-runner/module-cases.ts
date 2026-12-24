/**
 * Small projects, each a question about module semantics. The entry's
 * `result` is the answer: the runner's, the desktop's host's and Node's own
 * ES modules', but where a case says they differ.
 */
export type ModuleCase = {
  name: string;
  files: Record<string, string>;
  /** What the runner answers, and native modules too unless `native` says otherwise. */
  expected: unknown;
  /** Where Node's own modules differ, and why that is accepted. */
  native?: { value?: unknown; why: string };
  /** Where the desktop's host differs. */
  desktop?: { value?: unknown; why: string };
};

const FAILS = 'fails';

export const MODULE_CASES: ModuleCase[] = [
  {
    name: 'every import form',
    files: {
      'main.js': `import d from './lib.js';
import { a, b as renamed, default as d2, 'odd-name' as odd } from './lib.js';
import * as ns from './lib.js';
import d3, { a as a3 } from './lib.js';
import d4, * as ns4 from './lib.js';
import './side.js';
import {} from './side.js';
import {
  // a comment with import { z } from './nowhere.js'
  a as multi,
  b as line,
} from './lib.js'
export const result = [d(), a, renamed, d2(), odd, Object.keys(ns).sort(), d3(), a3, d4(), ns4.a, multi, line, globalThis.sideEffect];`,
      'lib.js': `export const a = 'A', b = 'B'; const o = 'odd'; export { o as 'odd-name' }; export default function () { return 'D'; }`,
      'side.js': `globalThis.sideEffect = 'ran';`,
    },
    expected: ['D', 'A', 'B', 'D', 'odd', ['a', 'b', 'default', 'odd-name'], 'D', 'A', 'D', 'A', 'A', 'B', 'ran'],
  },
  {
    name: 'every export form',
    files: {
      'main.js': `import * as all from './forms.js';
import * as fn from './default-function.js'; import * as cls from './default-class.js';
import * as named from './default-named.js'; import * as expr from './default-expression.js';
import * as asyncGen from './default-async.js'; import * as stars from './stars.js'; import * as arrow from './default-arrow.js';
const chunks = []; for await (const x of asyncGen.default()) chunks.push(x);
export const result = [
  Object.keys(all).sort(), all.a, all.b, all.c, all.rest, all.z, all.deep, all.f(), new all.K().v, all.renamed, all.v, all.first, all.others,
  fn.default(), new cls.default().v, named.default(), named.again, expr.default, chunks, arrow.default(2),
  Object.keys(stars).sort(), stars.ns.one, stars.one, stars.two, stars.three, stars.fromDefault, 'default' in stars,
];`,
      'forms.js': `export const { a, b: { c }, ...rest } = { a: 1, b: { c: 2 }, z: 3, y: 4 }; export let b = 5
export const [first, , z = 6, ...others] = [7, 8, undefined, 9, 10], { p: { q: [deep] } } = { p: { q: ['deep'] } }
export function f() { return 'f'; } export async function g() {} export function* h() {} export class K { v = 'K' }
export var v = 'v'; const inner = 'inner'; export { inner as renamed, inner }`,
      'default-function.js': `export /* odd */ default
  // spaced out
  function () { return 'anonymous'; }`,
      'default-class.js': `export default class { v = 'class' }
[1].forEach(() => {})`,
      'default-named.js': `export default function self() { return typeof self; } export { self as again2 }; export const again = self()`,
      'default-expression.js': `export default (1, 2)
;`,
      'default-async.js': `export default async function * () { yield 1; yield 2; }`,
      'default-arrow.js': `export default (x) => x * 2`,
      'stars.js': `export * from './one.js'; export * from './two.js'; export * as ns from './one.js'; export { three, default as fromDefault } from './two.js';`,
      'one.js': `export const one = 1; export default 'no';`,
      'two.js': `export const two = 2, three = 3; export default 'two-default';`,
    },
    expected: [
      ['K', 'a', 'b', 'c', 'deep', 'f', 'first', 'g', 'h', 'inner', 'others', 'renamed', 'rest', 'v', 'z'],
      1, 5, 2, { z: 3, y: 4 }, 6, 'deep', 'f', 'K', 'inner', 'v', 7, [9, 10],
      'anonymous', 'class', 'function', 'function', 2, [1, 2], 4,
      ['fromDefault', 'ns', 'one', 'three', 'two'], 1, 1, 2, 3, 'two-default', false,
    ],
    desktop: { value: FAILS, why: 'Vite writes code that does not parse for `export /* a comment */ default`' },
  },
  {
    name: 'live bindings',
    files: {
      'main.js': `import { count, up, swap, x, y } from './counter.js'; import { count as through } from './through.js';
const seen = [count, through]; up(); seen.push(count, through); swap(); seen.push(x, y); seen.push(\`\${count}\`, { count }.count);
export const result = seen;`,
      'counter.js': `export let count = 0, x = 1, y = 2; export function up() { count++; } export const swap = () => { [x, y] = [y, x]; };`,
      'through.js': `export { count } from './counter.js';`,
    },
    expected: [0, 0, 1, 1, 2, 1, '1', 1],
  },
  {
    name: 'an import is read-only',
    files: {
      'main.js': `import { a } from './lib.js'; const tried = [];
for (const write of [() => { a = 2; }, () => { a++; }, () => { ({ a } = { a: 3 }); }, () => { ({ a = 4 } = {}); }, () => { [a] = [5]; }, () => { for (a of [6]); }]) {
  try { write(); tried.push('wrote'); } catch (error) { tried.push(error.constructor.name); }
}
export const result = [a, ...tried];`,
      'lib.js': `export const a = 1;`,
    },
    expected: [1, 'TypeError', 'TypeError', 'TypeError', 'TypeError', 'TypeError', 'TypeError'],
    desktop: { value: FAILS, why: 'Vite writes code that does not parse for `({ a = 4 } = {})` on an import' },
  },
  {
    name: 'a cycle reaches hoisted functions, and constants later',
    files: {
      'main.js': `import { fromB, readLate } from './b.js'; export function hoisted() { return 'hoisted'; } export default function () { return 'default'; }
export const late = 'late'; export const result = [fromB, readLate()];`,
      'b.js': `import main, { hoisted, late } from './main.js'; export const fromB = hoisted() + ' ' + main(); export const readLate = () => late;`,
    },
    expected: ['hoisted default', 'late'],
    desktop: { value: FAILS, why: 'a default function without a name is not hoisted there' },
  },
  {
    name: 'a cycle through export *',
    files: {
      'main.js': `import { a, viaB } from './a.js'; export const result = [a, viaB()];`,
      'a.js': `export * from './b.js'; export const a = 'a';`,
      'b.js': `import { a } from './a.js'; export * from './a.js'; export const viaB = () => a;`,
    },
    expected: ['a', 'a'],
  },
  {
    name: 'a constant read too early in a cycle',
    files: {
      'main.js': `import { early } from './b.js'; export const late = 1; export const result = early;`,
      'b.js': `import { late } from './main.js'; export const early = String(late);`,
    },
    expected: 'undefined',
    native: { value: FAILS, why: 'a real module throws a ReferenceError; the desktop answers undefined' },
  },
  {
    name: 'evaluation order',
    files: {
      'main.js': `import { log } from './log.js'; log.push('main'); import './a.js'; export { b } from './b.js'; import './c.js'; export const result = log;`,
      'log.js': `export const log = [];`,
      'a.js': `import { log } from './log.js'; import './c.js'; log.push('a');`,
      'b.js': `import { log } from './log.js'; await null; log.push('b'); export const b = 1;`,
      'c.js': `import { log } from './log.js'; await 1; log.push('c');`,
    },
    expected: ['c', 'a', 'b', 'main'],
  },
  {
    name: 'top-level await',
    files: {
      'main.js': `import { value } from './slow.js'
const items = []
for await (const item of (async function* () { yield 1; yield 2 })()) items.push(item)
for await (const item of [Promise.resolve(3)] /* ) */) { items.push(item) }
const both = await (0, Promise.all([await value, await await 5]))
await null
items.push(...both); if (await true) items.push('if'); else items.push('else')
export const result = items`,
      'slow.js': `export const value = await new Promise(done => setTimeout(done, 5, 'slow'));`,
    },
    expected: [1, 2, 3, 'slow', 5, 'if'],
  },
  {
    name: 'dynamic import and import.meta',
    files: {
      'main.js': `const where = './lazy' + '.js'; const lazy = await import(where); const same = await import('./lazy.js');
let missing; try { await import('./nowhere.js'); } catch (error) { missing = error instanceof Error; }
export const result = [lazy === same, lazy.default, import.meta.url.endsWith('/main.js'), import
  .meta.url.startsWith('file:///'), missing];`,
      'lazy.js': `export default 'lazy';`,
    },
    expected: [true, 'lazy', true, true, true],
  },
  {
    name: 'a dynamic import back into a module that awaits it',
    files: {
      'main.js': `export const early = 'early'; const { read } = await import('./back.js'); export const result = read();`,
      'back.js': `import { early } from './main.js'; export const read = () => early;`,
    },
    expected: 'early',
    native: { value: FAILS, why: 'never settles in a real module' },
  },
  {
    name: 'text that only looks like an import',
    files: {
      'main.js': `// import { a } from './nowhere.js'
/* export * from './nowhere.js'; import('./nowhere.js') */
const text = "import { b } from './nowhere.js'", template = \`
import { c } from './nowhere.js';
export default \${a}\${\`\${a}\`}
\`, pattern = /import\\('a'\\)|export [/"'] a/g;
import { a } from './lib.js';
const o = { import: 1, export: 2, from: 3, a: 4, default: 5 }, as = o.import + o.export + o.from + o.default;
export const result = [text, template, pattern.source, o.a, as, a];`,
      'lib.js': `export const a = 'A';`,
    },
    expected: [
      "import { b } from './nowhere.js'", "\nimport { c } from './nowhere.js';\nexport default AA\n",
      'import\\(\'a\'\\)|export [/"\'] a', 4, 11, 'A',
    ],
  },
  {
    name: 'shadowed names',
    files: {
      'main.js': `import { a, b, c } from './lib.js';
const out = [];
function param(a) { return a; } const arrow = a => a, rest = (...a) => a[0], pattern = ({ x: a, y: [b] = [a] }) => a + b;
function hoisted() { return typeof a; { } var a; } function late() { if (false) { var b; } return b; }
function defaults(x = a) { var a = 'inner'; return x + a; }
function block() { { const a = 'block'; out.push(a); } return a; }
function tdz() { try { return a; } catch (error) { return error.constructor.name; } let a; }
function loops() { const seen = []; for (const a of ['of']) seen.push(a); for (let a = 0; a < 1; a++) seen.push(a); for (const a in { in: 1 }) seen.push(a); seen.push(a); return seen; }
function caught() { try { throw 'thrown'; } catch (a) { return a; } } function caughtPattern() { try { throw { a: 'p' }; } catch ({ a }) { return a; } }
function cases(x) { switch (a) { case 'A': let a = 'case'; return a; } }
const named = function a() { return typeof a; }, klass = class a { static n = typeof a; };
class Fields { a = a; [b] = 'computed'; static { var a = 'static'; out.push(a); } static get() { return a; } }
label: for (;;) { break label; } a: for (;;) { break a; }
function nested() { return (() => { function a() { return 'fn'; } return a(); })(); }
{ function b() { return 'block fn'; } out.push(b()); } out.push(b);
export const result = [param(1), arrow(2), rest(3), pattern({ x: 4 }), hoisted(), late() ?? 'none', defaults(), block(), tdz(), loops(), caught(), caughtPattern(), cases(), named(), klass.n, new Fields().a, new Fields().B, Fields.get(), nested(), out];`,
      'lib.js': `export const a = 'A', b = 'B', c = 'C';`,
    },
    expected: [
      1, 2, 3, 8, 'undefined', 'none', 'Ainner', 'A', 'ReferenceError', ['of', 0, 'in', 'A'], 'thrown', 'p', 'case', 'function', 'function',
      'A', 'computed', 'A', 'fn', ['static', 'block fn', 'B', 'block'],
    ],
    desktop: { value: FAILS, why: 'Vite does not find an import read in a parameter\'s default when the body has a `var` of its name' },
  },
  {
    name: 'uses in every position',
    files: {
      'main.js': `import { a, f, K, o, tag, key } from './lib.js'; import def, * as ns from './lib.js';
class Sub extends K { m() { return super.m() + a; } } const bag = { a, f, [key]: a, key, nested: { a: a } }, { [key]: picked, a: other = a } = bag;
export { a as again, f as default }; export { ns };
const v = { a }, list = [a, ...[a]], text = \`\${a}\${f(a)}\`, cond = a ? f(a) : a, t = typeof a, u = typeof nothing;
export const result = [new Sub().m(), new K().m(), new K, bag, picked, other, v, list, text, cond, t, u, o.a.b, o.m(), o?.m?.(), f?.(1), tag\`x\${a}y\`, def, ns.f(2), (f)(3), (a, f(4)), void f(5) ?? a, a in { A: 1 }, f(f(f(6))), await f(7), (() => f(8))(), delete { a }.a];`,
      'lib.js': `export const a = 'A', key = 'key'; export function f(x) { return [this === undefined, x]; } export class K { m() { return 'm'; } }
export const o = { a: { b: 'deep' }, m() { return this === o; } }; export function tag(parts, ...values) { return [this === undefined, [...parts], values]; } export default 'def';`,
    },
    expected: [
      'mA', 'm', {}, { a: 'A', key: 'key', nested: { a: 'A' } }, 'key', 'A', { a: 'A' }, ['A', 'A'], 'Atrue,A', [true, 'A'], 'string', 'undefined',
      'deep', true, true, [true, 1], [true, ['x', 'y'], ['A']], 'def', [false, 2], [true, 3], [true, 4], 'A', true, [true, [true, [true, 6]]], [true, 7], [true, 8], true,
    ],
    desktop: { why: 'a tagged template gets the namespace as `this` there' },
  },
  {
    name: 'statements without semicolons',
    files: {
      'main.js': `import { f, seen } from './lib.js'
const one = 1
f(one)
import { f as g } from './lib.js'
g(2)
let two
f(3)
const fn = function () {}
f(4)
if (one) f(5)
else f(6)
f(7)
do f(8)
while (false)
f(9)
export const x = one
f(10)
export { one }
f(11)
switch (one) { case 1:
  two = one
  f(12) }
class A { static {
  two = one
  f(13) } }
const arrow = () => {
  two = one
  f(14) }
arrow()
;[1].forEach(f)
f\`tag\`
f(15)
const value = await 1
f(16)
export default one
f(17)
export const result = seen`,
      'lib.js': `export const seen = []; export function f(x) { seen.push(Array.isArray(x) ? x[0] : x); }`,
    },
    expected: [1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 1, 'tag', 15, 16, 17],
  },
  {
    name: 'strict, with no this',
    files: {
      'main.js': `export const result = [this === undefined, (function () { return this === undefined; })(), typeof module, typeof exports];`,
    },
    expected: [true, true, 'undefined', 'undefined'],
  },
  {
    name: 'an import with no file extension, a directory and a JSON file',
    files: {
      'main.js': `import { a } from './lib'; import { b } from './dir'; import data, { size } from './data.json'; export const result = [a, b, data, size];`,
      'lib.js': `export const a = 1;`, 'dir/index.js': `export const b = 2;`, 'data.json': `{ "size": 3, "odd-key": 4 }`,
    },
    expected: [1, 2, { size: 3, 'odd-key': 4 }, 3],
    native: { value: FAILS, why: 'Node asks for the extension' },
  },
  {
    name: 'a hashbang, a file that ends in a comment, and the wrapper\'s own name',
    files: {
      'main.js': `#!/usr/bin/env node
const _$00 = 'mine', _$00e = 1; export default _$00; import { a } from './lib.js'; export const result = [_$00, a]; // end`,
      'lib.js': `export const a = 1 // no line break after`,
    },
    expected: ['mine', 1],
  },
];

/** A module that does not parse or resolve, and where the fault is (1-based). `desktop`: what the desktop does if it does not refuse it. */
export const SYNTAX_CASES: { name: string; source: string; line: number; column: number; desktop?: string }[] = [
  { name: 'an unexpected token', source: `const a = 1;\n  const b = = 2;\n`, line: 2, column: 13 },
  { name: 'a missing brace', source: `export const f = () => {\n  g(;\n};`, line: 2, column: 5 },
  { name: 'an unclosed block', source: `if (true) {\n  f();\n`, line: 3, column: 1 },
  { name: 'an unclosed string', source: `const a = 1;\nconst b = 'x;\n`, line: 2, column: 11 },
  { name: 'a duplicate declaration', source: `const a = 1;\nconst b = 2;\nlet a = 3;`, line: 3, column: 5 },
  { name: 'an import name declared again', source: `import { a } from './lib.js';\nconst a = 3;`, line: 2, column: 7, desktop: 'evaluates it' },
  { name: 'an export of nothing', source: `const a = 1;\nexport { missing };`, line: 2, column: 10, desktop: 'evaluates it' },
  { name: 'await in a plain function', source: `function f() {\n  return await 1;\n}`, line: 2, column: 10 },
  { name: 'return at the top level', source: `const a = 1;\nreturn a;`, line: 2, column: 1 },
  { name: 'an import inside a block', source: `if (1) {\n  import a from './lib.js';\n}`, line: 2, column: 3 },
  { name: 'a bad regular expression', source: `const a = 1;\nconst r = /(/;`, line: 2, column: 12 },
  { name: 'a duplicate export', source: `export const a = 1;\nexport { a };`, line: 2, column: 10 },
  { name: 'an octal literal', source: `const a = 1;\nconst b = 010;`, line: 2, column: 11 },
];
