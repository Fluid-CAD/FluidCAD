import { BlobLoader } from '../src/module-loaders.ts';
import { load, runnerOver, type Files } from './suite.ts';
import { stubEngine } from './render-cost.ts';

/**
 * Renders over and over on the page's own thread, where the heap can be
 * read. Every evaluation of the entry leaves 64 KB behind; a weak reference
 * to each says whether the evaluation it belongs to is still held.
 */
let kept: WeakRef<object>[] = [];

const withBallast = (source: string) => `${source}\nexport const ballast = globalThis.keepBallast(new Array(8192).fill(0.5));`;
Object.assign(globalThis, {
  keepBallast(value: object) {
    kept.push(new WeakRef(value));
    return value;
  },
  /** How many evaluations are still reachable, of how many. */
  survivors: () => ({ alive: kept.filter(ref => ref.deref()).length, of: kept.length }),
  async runnerLoop({ files, entry, count, edit, blob }: { files: Files; entry: string; count: number; edit: boolean; blob: boolean }) {
    const scope = globalThis as { loopRunner?: { runner: ReturnType<typeof runnerOver>; live: Files; edits: number } };
    if (!scope.loopRunner) {
      kept = [];
      const live = { ...files };
      scope.loopRunner = { runner: runnerOver(live, stubEngine(files), blob ? { loader: new BlobLoader() } : {}), live, edits: 0 };
    }
    const { runner, live } = scope.loopRunner;
    for (let n = 0; n < count; n++) {
      live[entry] = withBallast(files[entry]) + (edit ? `\n// edit ${scope.loopRunner.edits++}` : '');
      runner.invalidate();
      await load(runner, entry);
    }
  },
  /** The same entry as a native module from a Blob URL each time (plan, feature 3, option D), for comparison. */
  async blobLoop({ source, count }: { source: string; count: number }) {
    for (let n = 0; n < count; n++) {
      const url = URL.createObjectURL(new Blob([withBallast(source)], { type: 'text/javascript' }));
      await import(url);
      URL.revokeObjectURL(url);
    }
  },
  reset() {
    kept = [];
    delete (globalThis as { loopRunner?: unknown }).loopRunner;
  },
});
