import { BrowserSceneHost } from '../../src/host/browser-scene-host.ts';
import { LocalSceneHost } from '../../src/host/local-scene-host.ts';

export type ProjectSceneHost = LocalSceneHost | BrowserSceneHost;

/**
 * Whether this run evaluates models over Vite. Under Vitest such a model
 * links a copy of the library of its own, beside the one the test and the
 * server import, so what the server puts in a registry (a parameter
 * override) does not reach it. Outside Vitest both hosts have one copy.
 */
export const OVER_VITE = process.env.SCENE_HOST !== 'browser';

/**
 * A host over a project on disk, for a test of what `FluidCadServer` does
 * whichever host it is given.
 *
 * The tests that import this run twice (the `browser-host` project of
 * `vitest.config.ts`): the first time over Vite, as the desktop does, the
 * second over the browser's module runner. A test whose server loads no
 * model through its host gains nothing by that. `linkEngine` is the desktop's
 * alone; the other never writes to a project.
 */
export function projectHost(options?: { linkEngine?: boolean }): ProjectSceneHost {
  return OVER_VITE ? new LocalSceneHost(undefined, options) : new BrowserSceneHost();
}
