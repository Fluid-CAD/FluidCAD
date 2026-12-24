import { moduleLoader } from '../../../../server/src/module-runner/module-loaders.ts';
import { MODULE_CASES, SYNTAX_CASES } from '../../../../server/tests/fixtures/module-runner/module-cases.ts';
import { errorAnswers, framesText, load, moduleAnswers, runnerOver, scriptSite, siteAnswers, syntaxAnswers } from '../../../../server/tests/fixtures/module-runner/suite.ts';

/** Files whose text or name tries to be more than a module's: what comes of each. */
async function hostileAnswers() {
  const scope = globalThis as { escaped?: string };
  const answers: Record<string, unknown> = {};
  const attempt = async (name: string, files: Record<string, string>, entry: string) => {
    delete scope.escaped;
    const runner = runnerOver(files);
    const result = await load(runner, entry).then(({ result: value }) => value, (error) => scriptSite(runner, framesText(error)) ?? String(error));
    answers[name] = { result: result ?? null, escaped: scope.escaped ?? null };
  };
  await attempt('closes the function', { 'a.part.js': `}}); globalThis.escaped = 'out'; (async () => { {` }, 'a.part.js');
  await attempt('an HTML comment', { 'a.part.js': `let b = 1; const a = 2; export const result = a<!--b;` }, 'a.part.js');
  for (const comment of ['//# sourceURL=/project/other.part.js', '/*@ sourceURL=/project/other.part.js */']) {
    await attempt(comment, { 'a.part.js': `${comment}\n  throw new Error('here');\n${comment}` }, 'a.part.js');
  }
  const odd = `it's (1) "x" 100% @\nglobalThis.escaped = 'out'.part.js`;
  await attempt('a file name', { [odd]: `\n  throw new Error('here');` }, odd);
  return answers;
}

const TASKS: Record<string, (input: any) => unknown> = {
  loader: () => moduleLoader().constructor.name,
  modules: () => moduleAnswers(MODULE_CASES),
  sites: ({ files, scripts }) => siteAnswers(files, scripts),
  syntax: () => syntaxAnswers(SYNTAX_CASES),
  errors: () => errorAnswers(),
  hostile: () => hostileAnswers(),
};

self.addEventListener('message', async ({ data: { id, task, input } }) => {
  try {
    postMessage({ id, value: await TASKS[task](input) });
  } catch (error) {
    postMessage({ id, error: String((error as Error)?.stack ?? error) });
  }
});
postMessage({ id: 'ready' });
