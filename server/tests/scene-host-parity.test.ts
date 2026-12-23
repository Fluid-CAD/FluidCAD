import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MODULE_CASES, SYNTAX_CASES } from './fixtures/module-runner/module-cases.ts';
import { PackageProject } from './packages/package-project.ts';

// The same projects through the desktop's scene host and the browser's: a
// model must build the same, say the same of itself and fail the same in
// both. Each host answers in a process of its own, over the same files.

const FIXTURES = path.resolve(__dirname, 'fixtures');
const RUNNER_FIXTURES = path.join(FIXTURES, 'module-runner');
const ENTRIES = ['parts/model.part.js', 'parts/spacer.part.js', 'parts/washer.part.js', 'assemblies/stack.assembly.js'];
const SITES = ['sites.part.js', 'deep.part.js', 'crlf.part.js', 'My Projects/قطعة (1) 100%/a@b.part.js'];

/** Calls on the line of an import, after it: Vite places these one column early. */
const AFTER_AN_IMPORT = ['line 1', 'after an import', 'twice on a line'];

const LIB = `export const a = 1;\nexport const fail = () => { throw new Error('from a helper'); };\n`;
const PART = `import { part, cylinder } from 'fluidcad/core';\n`;

/** Entries that fail, and what is asked of each: the same place; the same words too, unless `words` says why not. */
const FAILURES: Record<string, { source: string; files?: Record<string, string>; words?: string; place?: string }> = {
  'a throw at the top level': { source: `import { a } from './lib.js';\n\n  throw new Error('at the top');\n` },
  'a throw after an await': { source: `import { a } from './lib.js';\nawait a;\n  a; throw new TypeError('later');\n` },
  'a throw in a part body': { source: `${PART}export const p = part('P', () => {\n  cylinder(1, 2);\n  throw new Error('in the body');\n});\n` },
  'a throw in an imported script': { source: `import './b.part.js';\n`, files: { 'b.part.js': `const f = () => {\n  throw new Error('deep');\n};\nf();\n` } },
  'a throw in a helper a script calls': { source: `import { fail } from './lib.js';\nconst x = 1;\nfail(x);\n` },
  'a throw in a helper\'s own top level': { source: `import './fails.js';\n`, files: { 'fails.js': `\nthrow new Error('nowhere to point at');\n` } },
  'a name that is not there': { source: `import { a } from './lib.js';\na; nothing;\n` },
  'an engine call that refuses its arguments': { source: `import { part, param } from 'fluidcad/core';\nexport const w = param('Width', 4);\n` },
  'a blocked module': { source: `const a = 1;\nimport fs from 'fs';\n`, place: 'the desktop gives none' },
  'an import of nothing': { source: `const a = 1;\nimport { b } from './nowhere.js';\n`, words: 'each names the file its own way', place: 'the desktop gives none' },
  'a name the engine lacks': { source: `\nimport { nope } from 'fluidcad/core';\n`, words: 'Vite signs its message' },
  'a call of an export a file lacks': { source: `import { gone } from './lib.js';\nconst x = 1; gone(x);\n`, words: 'Vite names its own variable' },
};

/** A call's answers hold ids made for the run: each becomes its number, in order of appearance. */
function withoutIds(value: unknown): unknown {
  const seen = new Map<string, string>();
  const text = JSON.stringify(value ?? null).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => {
    seen.set(id, seen.get(id) ?? `id-${seen.size}`);
    return seen.get(id)!;
  });
  return JSON.parse(text);
}

type Answers = { renders: any[]; modules: { value: unknown; error?: string }[]; sites: [string, { filePath: string; line: number; column: number }][][] };

let scratch: string;
let packages: PackageProject;
let desktop: Answers;
let browser: Answers;

function write(root: string, files: Record<string, string>): string {
  for (const [name, text] of Object.entries({ 'package.json': '{ "type": "module" }', 'init.js': `import { init } from 'fluidcad'\n\nexport default await init()\n`, ...files })) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  return root;
}

function answersOf(host: 'local' | 'browser', questions: string): Answers {
  return JSON.parse(execFileSync(process.execPath, ['--no-warnings', path.join(RUNNER_FIXTURES, 'answers.mjs'), host, questions], {
    encoding: 'utf8', maxBuffer: 1 << 28,
  }));
}

beforeAll(async () => {
  scratch = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'fluidcad-host-parity-'));
  const conformance = path.join(scratch, 'conformance');
  fs.cpSync(path.join(FIXTURES, 'conformance-project'), conformance, { recursive: true });
  for (const name of ['model.part.js', 'post.js']) {
    fs.cpSync(path.join(RUNNER_FIXTURES, name), path.join(conformance, 'parts', name));
  }
  packages = new PackageProject('fluidcad-host-parity-packages-');
  const { integrity } = await packages.install('@acme/kit', '0.1.0');
  packages.config({ '@acme/kit': { version: '0.1.0', integrity } });
  packages.write('model.part.js', `import { standoff } from '@acme/kit';
import { part, cylinder, select } from 'fluidcad/core';
import { face } from 'fluidcad/filters';

export const p = part('P', () => {
  cylinder(20, 5);
  standoff(select(face().planar().onPlane('xy', 5)), { height: 12 });
});
`);
  packages.write('kit.assembly.js', `import { insert } from 'fluidcad/core';\nimport { spacer } from '@acme/kit';\n\ninsert(spacer).translate(60, 0, 0);\n`);
  packages.write('unpinned.part.js', `import '@acme/other';\n`);

  const sitesRoot = path.join(scratch, 'sites');
  fs.cpSync(RUNNER_FIXTURES, sitesRoot, { recursive: true });
  const questions = path.join(scratch, 'questions.json');
  fs.writeFileSync(questions, JSON.stringify({
    renders: [
      { root: conformance, entries: ENTRIES, graphOf: ['parts/helpers/sizes.js', 'parts/post.js', 'parts/spacer.part.js', 'features/standoff.feature.js'] },
      { root: packages.root, entries: ['model.part.js', 'kit.assembly.js', 'unpinned.part.js'] },
      ...Object.values(FAILURES).map(({ source, files }, n) => ({
        root: write(path.join(scratch, `failure-${n}`), { 'lib.js': LIB, ...files, 'main.part.js': source }), entries: ['main.part.js'],
      })),
      ...SYNTAX_CASES.map(({ source }, n) => ({
        root: write(path.join(scratch, `syntax-${n}`), { 'lib.js': LIB, 'main.part.js': source }), entries: ['main.part.js'],
      })),
    ],
    modules: MODULE_CASES.map(({ files }, n) => ({ root: write(path.join(scratch, `case-${n}`), files), entry: 'main.js' })),
    sites: SITES.map((entry) => ({ root: sitesRoot, entry, probe: path.join(path.dirname(entry), 'probe.js') })),
  }));
  desktop = answersOf('local', questions);
  browser = answersOf('browser', questions);
}, 240_000);

afterAll(() => {
  packages?.dispose();
  fs.rmSync(scratch, { recursive: true, force: true });
});

describe('a render', () => {
  it.each(ENTRIES.map((entry, n) => [entry, n] as const))('of %s is the same scene, from the same files', (_, n) => {
    const [want, got] = [desktop, browser].map(({ renders }) => withoutIds(renders[n]) as any);
    expect(want.rows?.length, want.error?.message).toBeGreaterThan(0);
    expect(want.summary).not.toBeNull();
    expect(got).toEqual(want);
  });

  it.each([['model.part.js', 0], ['kit.assembly.js', 1]] as const)('of %s, over an installed package, is the same', (_, n) => {
    const [want, got] = [desktop, browser].map(({ renders }) => withoutIds(renders[ENTRIES.length + n]) as any);
    expect(want.rows?.length, want.error?.message).toBeGreaterThan(1);
    expect(want.rows.filter((row: any) => row.hasError)).toEqual([]);
    expect(got).toEqual(want);
  });

  it('of a model whose package is not pinned fails the same', () => {
    const [want, got] = [desktop, browser].map(({ renders }) => renders[ENTRIES.length + 2]);
    expect(want.error.message).toContain('`@acme/other` is not a dependency of this project');
    expect(got).toEqual(want);
  });
});

describe('a failure', () => {
  const first = ENTRIES.length + 3;

  it.each(Object.entries(FAILURES).map(([name, asked], n) => [name, asked, n] as const))('%s is told alike', (_, { words, place }, n) => {
    const [want, got] = [desktop, browser].map(({ renders }) => renders[first + n]);
    expect(want.error ?? want.rows.find((row: any) => row.hasError)).toBeTruthy();
    expect(got.rows).toEqual(want.rows);
    if (words) {
      expect(got.error?.message).toBeTruthy();
      expect(got.error.message).not.toEqual(want.error.message);
    } else if (!place) {
      expect(got.error?.message ?? null).toEqual(want.error?.message ?? null);
    }
    if (place) {
      expect([want.error.sourceLocation ?? null, got.error.sourceLocation]).toEqual([null, expect.objectContaining({ line: 2, column: 1 })]);
    } else {
      expect(got.error?.sourceLocation).toEqual(want.error?.sourceLocation);
    }
    // The browser lists a file that is not there: making it mends the model.
    expect(got.dependencies.filter((file: string) => !file.endsWith('/nowhere.js'))).toEqual(want.dependencies);
  });

  it.each(SYNTAX_CASES.map((asked, n) => [asked.name, asked, n] as const))('to parse, %s, has the place of the fault', (_, { line, column, desktop: instead }, n) => {
    const index = first + Object.keys(FAILURES).length + n;
    expect(Boolean(desktop.renders[index].error)).toBe(!instead);
    expect(browser.renders[index].error.sourceLocation).toMatchObject({ line, column });
  });
});

describe('a module', () => {
  it.each(MODULE_CASES.map((asked, n) => [asked.name, asked, n] as const))('answers alike: %s', (_, { expected, desktop: differs }, n) => {
    expect(browser.modules[n].value, browser.modules[n].error).toEqual(expected);
    if (differs) {
      expect(desktop.modules[n].value).not.toEqual(expected);
    } else {
      expect(desktop.modules[n].value, desktop.modules[n].error).toEqual(expected);
    }
  });

  it.each(SITES.map((entry, n) => [entry, n] as const))('%s has its calls placed alike', (_, n) => {
    expect(desktop.sites[n].length).toBeGreaterThan(0);
    expect(browser.sites[n].map(([label, site]) => [label, AFTER_AN_IMPORT.includes(label) ? { ...site, column: site.column - 1 } : site])).toEqual(desktop.sites[n]);
  });
});
