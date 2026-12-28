import path from 'node:path';

/** What the runner keeps of one loaded module — the fields its own `vi.resetModules()` clears. */
type LoadedModule = {
  promise?: unknown;
  exports?: unknown;
  evaluated: boolean;
  importers: Set<string>;
};

type WorkerState = { evaluatedModules?: { idToModuleMap?: Map<string, LoadedModule> } };

/**
 * The page's modules in the test runner's cache: everything under `ui/` and
 * `web/`, the code that runs in a browser.
 *
 * The suite runs without isolation so OpenCascade loads once
 * (vitest.config.ts), which leaves one module cache for every file. A module
 * loads once and stays bound to what it imported then, while `vi.mock()` is
 * per file: a file that mocks `../src/api` hands its mock to every page
 * module loaded while it runs, and a later file that mocks the API its own
 * way finds those modules still calling the first file's — its own `vi.fn()`
 * is never reached, or the real request goes out. Which file loads a shared
 * module first depends on the order the runner picks, so the same test
 * passes one run and fails the next.
 *
 * Forgetting the page's modules before each file gives every file the
 * modules it would load when run alone, bound to its own mocks. The kernel
 * (`lib/`) is left loaded, which is all the suite gave isolation up for.
 */
export class PageModules {
  private static readonly ROOT = path.resolve(import.meta.dirname, '../..').replaceAll(path.sep, '/');
  private static readonly FOLDERS = ['ui', 'web'].map((folder) => `${PageModules.ROOT}/${folder}/`);
  /** This setup itself: it is loading while it forgets the others. */
  private static readonly KEPT = new Set(['dom-reset.ts', 'page-listeners.ts', 'page-modules.ts'].map((file) => `${PageModules.ROOT}/ui/tests/${file}`));

  /** Whether `id`, a module as the runner names it, is the page's. */
  static owns(id: string): boolean {
    return PageModules.FOLDERS.some((folder) => id.startsWith(folder)) && !PageModules.KEPT.has(id);
  }

  /** Have every page module load again the next time it is imported. */
  static forget(): void {
    const loaded = PageModules.loaded();
    for (const [id, module] of loaded) {
      if (PageModules.owns(id)) {
        module.promise = undefined;
        module.exports = undefined;
        module.evaluated = false;
        module.importers.clear();
      }
    }
  }

  /**
   * The runner's module cache. It has no public name, so one that moved is
   * said out loud: forgetting nothing would bring the order-dependent
   * failures back without a word.
   */
  private static loaded(): Map<string, LoadedModule> {
    const state = (globalThis as { __vitest_worker__?: WorkerState }).__vitest_worker__;
    const loaded = state?.evaluatedModules?.idToModuleMap;
    if (!(loaded instanceof Map)) {
      throw new Error(
        'ui/tests/page-modules.ts: the test runner no longer keeps its loaded modules at '
        + '__vitest_worker__.evaluatedModules.idToModuleMap. Point PageModules at where they are now.',
      );
    }
    return loaded;
  }
}
