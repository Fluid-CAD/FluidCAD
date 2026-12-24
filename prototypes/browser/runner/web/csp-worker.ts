import { BlobLoader, EvalLoader, moduleLoader, type ModuleLoader } from '../src/module-loaders.ts';
import { load, runnerOver } from './suite.ts';

/** Which of the ways to load a module this worker's policy lets through. */
type Policy = { createScript(code: string): unknown };
const { trustedTypes } = globalThis as unknown as { trustedTypes?: { createPolicy(name: string, rules: object): Policy } };

async function attempt(loader: ModuleLoader): Promise<string> {
  try {
    const runner = runnerOver({ 'main.js': `import { a } from './a.js'; export default a + 1;`, 'a.js': 'export const a = 1;' }, {}, { loader });
    const loaded = await Promise.race([load(runner, 'main.js'), new Promise<never>((_, fail) => setTimeout(fail, 1000, 'never settles'))]);
    return loaded.default === 2 ? 'works' : 'wrong answer';
  } catch (error) {
    return String(error).slice(0, 200);
  }
}

/** The engine's filter expressions do this. */
function functionConstructor(): string {
  try {
    return new Function('return 1')() === 1 ? 'works' : 'wrong answer';
  } catch (error) {
    return String(error).slice(0, 200);
  }
}

const viaPolicy = async () => {
  if (!trustedTypes) {
    return 'no trusted types here';
  }
  try {
    const policy = trustedTypes.createPolicy('fluidcad-modules', { createScript: (code: string) => code });
    return attempt(new EvalLoader(code => (0, eval)(policy.createScript(code) as string)));
  } catch (error) {
    return String(error).slice(0, 200);
  }
};
postMessage({
  chosen: moduleLoader().constructor.name,
  eval: await attempt(new EvalLoader()),
  'eval through a policy': await viaPolicy(),
  blob: await attempt(new BlobLoader()),
  'new Function': functionConstructor(),
});
