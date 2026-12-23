import type { ModuleCase } from '../cases/module-cases.ts';
import { ModuleRunner, type ModuleRunnerOptions } from '../src/module-runner.ts';
import { ProjectResolver } from '../src/project-resolver.ts';
import { StackFrames } from '../src/stack-frames.ts';

export type Files = Record<string, string>;
export type Site = { file: string; line: number; column: number };

const ROOT = '/project';
const plain = (value: unknown) => JSON.parse(JSON.stringify(value ?? null));

/** A runner over files held in memory, by their path below the project. */
export function runnerOver(files: Files, engine: Record<string, object> = {}, options: Partial<ModuleRunnerOptions> = {}): ModuleRunner {
  const read = (path: string) => files[path.slice(ROOT.length + 1)] ?? null;
  const resolver = new ProjectResolver({ engine, exists: path => read(path) !== null });
  return new ModuleRunner({ read, resolve: (specifier, importer) => resolver.resolve(specifier, importer), ...options });
}

export const load = (runner: ModuleRunner, file: string) => runner.load(`${ROOT}/${file}`);

/** The first frame in a script, as `extractSourceLocation` picks it. */
export function scriptSite(runner: ModuleRunner, error: Parameters<ModuleRunner['framesOf']>[0]): Site | null {
  const frame = runner.framesOf(error).find(({ path }) => /\.(part|assembly|fluid|params)\.js$/.test(path));
  return frame ? { file: frame.path.slice(ROOT.length + 1), line: frame.line, column: frame.column } : null;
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

/** Where the runner puts the fault of each module that does not parse, and what this engine alone would say. */
export async function syntaxAnswers(cases: { name: string; source: string }[]) {
  const answers: Record<string, { runner: { message: string; line: number; column: number } | null; engine: object }> = {};
  for (const { name, source } of cases) {
    const files = { 'main.part.js': source, 'lib.js': 'export const a = 1;' };
    let runner = null;
    try {
      await load(runnerOver(files), 'main.part.js');
    } catch (error) {
      const { message, position } = error as { message: string; position?: Site };
      runner = { message, line: position?.line ?? 0, column: position?.column ?? 0 };
    }
    let engine: object = {};
    try {
      (0, eval)(`(async function(){"use strict";${source.replace(/export |import .*/g, '')}\n})\n//# sourceURL=/project/main.part.js`);
    } catch (error) {
      const { message, lineNumber, columnNumber, line, column, sourceURL, fileName } = error as Record<string, unknown>;
      engine = { message, lineNumber, columnNumber, line, column, sourceURL, fileName, frame: StackFrames.parse(String((error as Error).stack))[0] };
    }
    answers[name] = { runner, engine: plain(engine) };
  }
  return answers;
}

/** Errors thrown while a module evaluates: what is said and where. */
export async function errorAnswers() {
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
  const answers: Record<string, object> = {};
  for (const [name, files] of Object.entries(cases)) {
    const runner = runnerOver({ 'lib.js': 'export const a = 1;', ...files }, { 'fluidcad/core': {} });
    try {
      await load(runner, 'main.part.js');
      answers[name] = { message: null };
    } catch (error) {
      const { message, position } = error as { message: string; position?: Site };
      answers[name] = { message, at: position ? plain({ line: position.line, column: position.column }) : scriptSite(runner, error as Error) };
      // The same error again, until the next pass: a failed module is not run twice.
      const again = await load(runner, 'main.part.js').catch(second => second);
      (answers[name] as { sameAgain: boolean }).sameAgain = again === error;
    }
  }
  return answers;
}
