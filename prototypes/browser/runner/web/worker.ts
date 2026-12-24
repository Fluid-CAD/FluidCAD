import { MODULE_CASES, SYNTAX_CASES } from '../cases/module-cases.ts';
import * as suite from './suite.ts';
import { renderCost } from './render-cost.ts';

const TASKS: Record<string, (input: any) => unknown> = {
  modules: () => suite.moduleAnswers(MODULE_CASES),
  sites: ({ files, scripts }) => suite.siteAnswers(files, scripts),
  syntax: () => suite.syntaxAnswers(SYNTAX_CASES),
  errors: () => suite.errorAnswers(),
  cost: input => renderCost(input),
};

self.addEventListener('message', async ({ data: { id, task, input } }) => {
  try {
    postMessage({ id, value: await TASKS[task](input) });
  } catch (error) {
    postMessage({ id, error: String((error as Error)?.stack ?? error) });
  }
});
postMessage({ id: 'ready' });
