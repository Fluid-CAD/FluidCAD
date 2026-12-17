import { LocalSceneHost } from '../host/local-scene-host.ts';
import { FluidCadServer } from '../fluidcad-server/index.ts';

export type InProcessEngineOptions = {
  /** False: leave the project's `node_modules` alone (see {@link InProcessEngine.boot}). Default true. */
  linkEngine?: boolean;
};

/**
 * A FluidCAD engine booted inside the calling process, with no port and no
 * page: a `LocalSceneHost` (Vite SSR over the project) driving a
 * `FluidCadServer`, initialized from the project's `init.js`. It runs this
 * process's own kernel — the CLI's engine, not the project's pinned one.
 *
 * One-shot commands render or scan through it: `fluidcad publish` renders
 * the entry once to capture its parameters, and `fluidcad pack` evaluates a
 * package's exports to snapshot and check them.
 *
 * Side-effect-free at import time. Call {@link close} when done: the Vite
 * dev server keeps the event loop alive, so a CLI process would not exit.
 * Import this (or use `fluidcad/server/api`), NOT `fluidcad/server`, which
 * boots the desktop binary.
 */
export class InProcessEngine {
  private constructor(
    readonly host: LocalSceneHost,
    readonly server: FluidCadServer,
  ) {}

  /**
   * Boot the engine over `projectPath`. A project without `init.js`
   * still boots; {@link FluidCadServer.describeMissingEngine} then says why
   * nothing renders. A failed init closes what it started and rejects.
   *
   * The engine reads a `load()`'s imports and a `text()`'s font file under
   * `projectPath`, whatever the process's working directory, and so does
   * each engine booted after it in the same process over its own project:
   * the server roots the process's one kernel at its project whenever it
   * evaluates.
   *
   * `linkEngine: false` writes nothing to the project: the courtesy
   * `node_modules/fluidcad` link a project without an install of its own
   * gets is not planted, and the engine answers its imports itself.
   */
  static async boot(projectPath: string, options: InProcessEngineOptions = {}): Promise<InProcessEngine> {
    const host = new LocalSceneHost(undefined, { linkEngine: options.linkEngine });
    const engine = new InProcessEngine(host, new FluidCadServer(host));
    try {
      await engine.server.init(projectPath);
    } catch (err) {
      await engine.close();
      throw err;
    }
    return engine;
  }

  /** Boot, run `fn`, and close the engine whatever `fn` does. */
  static async run<T>(
    projectPath: string,
    fn: (engine: InProcessEngine) => Promise<T>,
    options: InProcessEngineOptions = {},
  ): Promise<T> {
    const engine = await InProcessEngine.boot(projectPath, options);
    try {
      return await fn(engine);
    } finally {
      await engine.close();
    }
  }

  /** Stop the Vite dev server `LocalSceneHost.init()` started, so a one-shot process can exit. */
  async close(): Promise<void> {
    try {
      await this.host.server?.close();
    } catch {
      /* best-effort teardown */
    }
  }
}
