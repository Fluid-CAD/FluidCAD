import { BrowserEngineHost } from '../../../../lib/dist/browser/index.js';
import { setMaxWorkers } from '../../../../lib/dist/oc/init.js';
import { browserFiles } from '../../../../lib/dist/platform/browser.js';
import { BrowserSceneHost } from '../../../../server/src/host/browser-scene-host.ts';

// The real engine over the product's scene host. One thread: threads are not
// this check's question, and WebKitGTK hangs with eight.
setMaxWorkers(1);
const engine = new BrowserEngineHost();
const ready = engine.init();

/** The host of each project asked about, open while its renders are. */
let opened: { root: string; host: BrowserSceneHost } | null = null;

async function hostOf(root: string, files: Record<string, string>): Promise<BrowserSceneHost> {
  if (opened?.root !== root) {
    await opened?.host.close();
    Object.entries(files).forEach(([name, text]) => browserFiles.load(`${root}/${name}`, text));
    opened = { root, host: new BrowserSceneHost() };
    await opened.host.init(root);
  }
  return opened.host;
}

const TASKS: Record<string, (input: any) => unknown> = {
  /** Renders `entry` of the project at `root` and answers each row's type and place. */
  async render({ root, files, entry, graphOf }: { root: string; files: Record<string, string>; entry: string; graphOf: string[] }) {
    await ready;
    const host = await hostOf(root, files);
    host.invalidateModule();
    engine.setProject(files, entry);
    engine.setModuleEvaluator(() => host.loadModuleRaw(`${root}/${entry}`));
    const { result, compileError } = await engine.render() as any;
    return {
      rows: result.map(({ type, name, sourceLocation, hasError, errorMessage }: any) => ({ type, name, sourceLocation, hasError, errorMessage })),
      error: compileError ?? null,
      packages: host.resolvedPackages().map(({ name, version }) => `${name}@${version}`),
      dependencies: host.getModuleDependencies(`${root}/${entry}`).sort(),
      importers: Object.fromEntries(graphOf.map((name) => [name, host.getModuleImporters(`${root}/${name}`).sort()])),
    };
  },
};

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
