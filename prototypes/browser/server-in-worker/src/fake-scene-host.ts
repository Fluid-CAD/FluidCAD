// The SceneHost: the module runner prototype's, over the in-memory project and
// the real engine. It loads files from Blob URLs where the engine does not name
// evaluated code in stack frames (WebKit), and maps the frames back.
import { installEngineNamespaces } from '../../../../lib/browser/linking.ts';
import { StackFrames } from '../../../../lib/common/stack-frames.ts';
import { BrowserSceneHost } from '../../runner/src/browser-scene-host.ts';
import { snapshot } from './snapshot.ts';

function engineModules(): Record<string, object> {
  installEngineNamespaces();
  return (globalThis as any).__fluidcad;
}

// One turn of the event loop. With a synchronous kernel and in-memory modules a
// render never leaves the microtask queue, so the worker does not see the
// next call until it ends: ten renders asked for at once all reach the page,
// where the desktop, whose module loads do I/O, answers nine `superseded`.
const { port1: turnIn, port2: turnOut } = new MessageChannel();
const turns: (() => void)[] = [];
turnIn.onmessage = () => turns.shift()?.();
const nextTurn = () => new Promise<void>((resolve) => { turns.push(resolve); turnOut.postMessage(0); });

export class FakeSceneHost extends BrowserSceneHost {
  /** Whether a load gives waiting calls a turn first; the prototype measures both. */
  static yields = true;

  constructor() {
    super({ read: (path) => snapshot.text(path), exists: (path) => snapshot.files.has(path) }, engineModules());
    // The engine reads its callers off the stack. Phase 1 or 2 gives it a way
    // to ask the host; here the host's reading is put in from outside.
    StackFrames.parse = (stack: string) => this.framesOf(stack).map(({ path, line, column }) => ({ filePath: path, line, column }));
  }

  override async loadModuleRaw(filePath: string): Promise<Record<string, any>> {
    if (FakeSceneHost.yields) { await nextTurn(); }
    return super.loadModuleRaw(filePath);
  }
}
