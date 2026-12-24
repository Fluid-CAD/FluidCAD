import { LoadingOverlay } from '../ui/loading-overlay';
import { EngineStoppedBanner } from './engine-stopped-banner';
import { SAMPLE_PROJECT } from './sample-project';
import { WebEngine } from './web-engine';

/**
 * The entry of the page where no server is behind it (`ui/web.html`): it
 * starts the engine in a worker, and only once that answers loads the page
 * the desktop has, which then finds its engine as it does there.
 */
async function boot(): Promise<void> {
  const container = document.getElementById('fluidcad-viewer')!;
  const loading = new LoadingOverlay(container);
  const problem = WebEngine.problem();
  if (problem !== null) {
    loading.fail(problem);
    return;
  }
  const { name, files } = window.fluidcadProject ?? SAMPLE_PROJECT;
  const stopped = new EngineStoppedBanner(container, () => engine.restart());
  const engine = new WebEngine({
    url: new URL(import.meta.env.ENGINE_WORKER, document.baseURI).href,
    name,
    files,
    hub: document.querySelector<HTMLMetaElement>('meta[name="fluidcad-hub"]')!.content,
    onStopped: () => stopped.show('The engine stopped unexpectedly. Your files are as they were last saved.'),
  });
  try {
    await engine.start();
  } catch (error) {
    loading.fail(`FluidCAD failed to start: ${(error as Error).message}`);
    return;
  }
  await import('../main');
  loading.hide();
}

void boot();
