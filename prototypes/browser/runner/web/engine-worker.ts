import { BrowserEngineHost } from '../../../../lib/dist/browser/index.js';
import { StackFrames } from '../../../../lib/dist/common/stack-frames.js';
import { setMaxWorkers } from '../../../../lib/dist/oc/init.js';
import { FeatureNamespaces } from '../../../../lib/dist/sdk/feature-namespaces.js';
import { BrowserSceneHost } from '../src/browser-scene-host.ts';
import type { Files } from './suite.ts';

/**
 * The real engine over the runner. Phase 2 gives the engine's
 * `StackFrames` the host's frames; here they are put in from outside.
 */
// One thread: with eight, a render had not returned after 15 s in WebKitGTK
// 2.54.3 and takes 50 ms with one. Threads are the isolation prototype's question, not this one's.
setMaxWorkers(1);
const engine = new BrowserEngineHost();
const ready = engine.init();
let host: BrowserSceneHost;
let files: Files = {};

const TASKS: Record<string, (input: any) => unknown> = {
  /** Renders `entry` of `project` (paths from the project's root) and answers each row's type and place. */
  async render({ project, entry }: { project: Files; entry: string }) {
    await ready;
    files = project;
    host = new BrowserSceneHost(
      { read: path => files[path.slice(1)] ?? null, exists: path => Object.hasOwn(files, path.slice(1)) },
      (globalThis as unknown as { __fluidcad: Record<string, object> }).__fluidcad,
    );
    await host.init('');
    StackFrames.parse = (stack: string) => host.framesOf(stack).map(({ path, line, column }) => ({ filePath: path, line, column }));
    FeatureNamespaces.use(() => host.evaluatingPackage());
    engine.setProject(files, entry);
    engine.setModuleEvaluator(() => host.loadModuleRaw(`/${entry}`));
    const { result, compileError, objectErrors } = await engine.render() as any;
    return { rows: rowsOf(result), compileError, objectErrors, dependencies: host.getModuleDependencies(`/${entry}`) };
  },
  /** `count` renders of the last model, every module evaluated again; `edit` changes the entry each time. */
  async repeat({ entry, count, edit }: { entry: string; count: number; edit: boolean }) {
    const source = files[entry];
    const start = performance.now();
    for (let n = 0; n < count; n++) {
      if (edit) {
        files[entry] = `${source}\n// ${n}`;
      }
      host.invalidateModule();
      await engine.render();
    }
    files[entry] = source;
    return (performance.now() - start) / count;
  },
};

function rowsOf(result: any[]) {
  return result.map(({ type, name, sourceLocation }) => ({
    type, name, at: sourceLocation ? `${sourceLocation.filePath}:${sourceLocation.line}:${sourceLocation.column}` : null,
  }));
}

self.addEventListener('message', async ({ data: { id, task, input } }) => {
  // The kernel's own threads talk to this worker too.
  if (id === undefined || !TASKS[task]) {
    return;
  }
  try {
    postMessage({ id, value: await TASKS[task](input) });
  } catch (error) {
    postMessage({ id, error: String((error as Error)?.stack ?? error) });
  }
});
postMessage({ id: 'ready' });
