import { ModuleRunner, type ModuleRunnerOptions } from '../../../src/module-runner/module-runner.ts';
import { ProjectResolver } from '../../../src/module-runner/project-resolver.ts';
import type { ModuleCase } from './module-cases.ts';

// What both the runner's tests in Node and its check in real browsers ask of
// it, over files held in memory.

export type Files = Record<string, string>;
export type Site = { file: string; line: number; column: number };

const ROOT = '/project';
const plain = (value: unknown) => JSON.parse(JSON.stringify(value ?? null));

/** A runner over files held in memory, by their path below the project. */
export function runnerOver(files: Files, engine: Record<string, object> = {}, options: Partial<ModuleRunnerOptions> = {}): ModuleRunner {
  const nameOf = (file: string) => file.slice(ROOT.length + 1);
  const read = (file: string) => {
    if (!Object.hasOwn(files, nameOf(file))) {
      throw new Error(`no file ${file}`);
    }
    return files[nameOf(file)];
  };
  const resolver = new ProjectResolver({
    root: () => ROOT,
    isFile: (file) => file.startsWith(`${ROOT}/`) && Object.hasOwn(files, nameOf(file)),
    read,
    engineModule: (specifier) => engine[specifier] ?? null,
    resolvePackage: () => null,
  });
  return new ModuleRunner({ read, resolve: (specifier, importer) => resolver.resolve(specifier, importer), ...options });
}

export const load = (runner: ModuleRunner, file: string): Promise<Record<string, any>> => runner.load(`${ROOT}/${file}`);

/** The first frame in a script, as the engine's `extractSourceLocation` picks it. */
export function scriptSite(runner: ModuleRunner, stack: string): Site | null {
  const frame = runner.framesOf(stack).find(({ filePath }) => /\.(part|assembly|fluid|params)\.js$/.test(filePath));
  return frame ? { file: frame.filePath.slice(ROOT.length + 1), line: frame.line, column: frame.column } : null;
}

/** An error's stack without its message, as the engine cuts it before it reads the frames. */
export function framesText(error: Error): string {
  const stack = error.stack ?? '';
  const at = stack.indexOf(error.message);
  return at === -1 ? stack : stack.slice(at + error.message.length + 1);
}

/** Each case's answer, or `fails` and why. */
export async function moduleAnswers(cases: ModuleCase[]): Promise<Record<string, { value: unknown; error?: string }>> {
  const answers: Record<string, { value: unknown; error?: string }> = {};
  for (const { name, files } of cases) {
    delete (globalThis as { sideEffect?: string }).sideEffect;
    try {
      answers[name] = { value: plain((await load(runnerOver(files), 'main.js')).result) };
    } catch (error) {
      answers[name] = { value: 'fails', error: String(error) };
    }
  }
  return answers;
}

/** Each location fixture's calls, placed by the runner; `raw` is the frame line the engine gave. */
export async function siteAnswers(files: Files, scripts: string[]): Promise<Record<string, [string, Site | null, string][]>> {
  const answers: Record<string, [string, Site | null, string][]> = {};
  for (const script of scripts) {
    const runner = runnerOver(files);
    await load(runner, script);
    const probe = await load(runner, script.replace(/[^/]*$/, 'probe.js'));
    answers[script] = (probe.sites as [string, string][]).map(([label, stack]) => [
      label, scriptSite(runner, stack), stack.split('\n').find(line => scriptSite(runner, line)) ?? '',
    ]);
  }
  return answers;
}

/** What the runner says of each module that does not parse, and where. */
export async function syntaxAnswers(cases: { name: string; source: string }[]): Promise<Record<string, { message: string; at: Site | null } | null>> {
  const answers: Record<string, { message: string; at: Site | null } | null> = {};
  for (const { name, source } of cases) {
    const runner = runnerOver({ 'main.part.js': source, 'lib.js': 'export const a = 1;' });
    answers[name] = await load(runner, 'main.part.js').then(() => null, (error) => ({ message: error.message, at: scriptSite(runner, framesText(error)) }));
  }
  return answers;
}

/** Errors thrown while a module evaluates: what is said and where. */
export async function errorAnswers(): Promise<Record<string, { message: string; at: Site | null; sameAgain: boolean } | null>> {
  const cases: Record<string, Files> = {
    'a throw at the top level': { 'main.part.js': `import { a } from './lib.js';\n\n  throw new Error('at the top');` },
    'a throw after an await': { 'main.part.js': `import { a } from './lib.js';\nawait a;\n  a; throw new TypeError('later');` },
    'a throw in an imported file': { 'main.part.js': `import './b.part.js';`, 'b.part.js': `const f = () => {\n  throw new Error('deep');\n};\nf();` },
    'a call of a missing export': { 'main.part.js': `import { missing as gone } from './lib.js';\nconst x = 1; gone(x);` },
    'a use of nothing': { 'main.part.js': `import { a } from './lib.js';\na; nothing;` },
    'a message that reads like a frame': { 'main.part.js': `\nthrow new Error('skipped by\\n    at copy (/project/other.part.js:9:9)');` },
    'an import of nothing': { 'main.part.js': `const a = 1;\nimport { b } from './nowhere.js';` },
    'a name the engine lacks': { 'main.part.js': `\nimport { nope } from 'fluidcad/core';` },
  };
  const answers: Record<string, { message: string; at: Site | null; sameAgain: boolean } | null> = {};
  for (const [name, files] of Object.entries(cases)) {
    const runner = runnerOver({ 'lib.js': 'export const a = 1;', ...files }, { 'fluidcad/core': {} });
    const failed = () => load(runner, 'main.part.js').then(() => null, (error) => error);
    const error = await failed();
    // Asked again before the next pass: a module that failed is not run twice.
    answers[name] = error && { message: error.message, at: scriptSite(runner, framesText(error)), sameAgain: (await failed()) === error };
  }
  return answers;
}
