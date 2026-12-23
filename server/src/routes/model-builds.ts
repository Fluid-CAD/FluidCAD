import path from 'path';
import { platform } from '../../../lib/dist/platform/index.js';
import { Bytes } from '../bytes.ts';
import { Router } from '../http/router.ts';
import {
  ScratchBuildRefusal,
  ScratchBuildStore,
  type FluidCadServer,
  type ScratchBuildBase,
  type ScratchBuildOutcome,
  type ScratchBuildQuery,
  type ScratchBuildRequest,
} from '../fluidcad-server/index.ts';
import { detectKind } from '../file-kind.ts';
import { normalizePath } from '../normalize-path.ts';
import { PackageRoots } from '../packages/package-roots.ts';
import { PackagePartFiles } from '../part-catalog/walk.ts';
import { ScratchBuildRequests } from './scratch-build.ts';
import { ModelBuildAnswers } from './model-build-answers.ts';

/** A workspace's off-screen build, as the route hands it to the engine: always the workspaces' store, always reusing a kept build. */
export type ModelBuildRequest = ScratchBuildRequest & { store: 'workspace'; reuse: true; base: ScratchBuildBase };

/**
 * Body validation for `POST /model-builds`. Everything in the body is
 * untrusted — a page relaying what a workspace asked for. Unlike the scratch
 * build's, this body has no `source`: a workspace names a file to build and
 * never sends text the engine would evaluate (`docs/offscreen-models-plan.md`
 * 3.3); a body that sends one, or any field this route does not know, is
 * refused.
 *
 * `file` is a model of the project (relative, or absolute inside it,
 * symlinks resolved — `ScratchBuildRequests.projectModel`), or a module
 * of an installed package, read-only (D31): by its absolute path, any
 * version installed under the project copy or the library
 * (`PackageRoots.owner`, as the part catalog's scan accepts one), or by the
 * spelling the part catalog lists it under, `@scope/name/<module>` — the
 * version the project pins, else the library's newest
 * (`PackagePartFiles.list`).
 *
 * `base` is `literals` unless the body asks for `session`: a model a workspace
 * names is built from its source alone (D28); only the page's request for
 * the model on screen, built differently, starts from the session.
 */
export class ModelBuildRequests {
  /** Providers one build may ask (D32). */
  static readonly MAX_QUERIES = 8;
  /** The longest a query's arguments may be, as JSON, in bytes (`FRAME_MAX_ARGS_BYTES`). */
  static readonly MAX_ARGS_BYTES = 4_096;
  private static readonly MAX_NAME_LENGTH = 300;
  private static readonly MAX_PATH_LENGTH = 4_096;
  private static readonly FIELDS = new Set(['file', 'exportName', 'params', 'configuration', 'base', 'queries']);

  /** The build a body asks for, or the refusal with its HTTP status. */
  static parse(body: unknown, projectPath: string): ModelBuildRequest | { status: number; error: string } {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return { status: 400, error: 'body must be an object: { file: string, exportName?: string, params?: Record<string, value>, configuration?: string, base?: "literals" | "session", queries?: { provider: string, args?: unknown }[] }' };
    }
    const fields = body as Record<string, unknown>;
    if ('source' in fields) {
      return { status: 400, error: 'A model build takes no `source`: it builds a file of the project or of an installed package, never text sent with the request.' };
    }
    const unknown = Object.keys(fields).filter(key => !ModelBuildRequests.FIELDS.has(key));
    if (unknown.length > 0) {
      return { status: 400, error: `A model build takes no ${unknown.map(key => `\`${key.slice(0, 40)}\``).join(', ')}.` };
    }
    const { file, exportName, params, configuration, base, queries } = fields;
    if (typeof file !== 'string' || file.length === 0 || file.length > ModelBuildRequests.MAX_PATH_LENGTH) {
      return { status: 400, error: '`file` must be a non-empty path: the model file to build.' };
    }
    for (const [name, value] of [['exportName', exportName], ['configuration', configuration]] as const) {
      if (value !== undefined && (typeof value !== 'string' || value.length === 0 || value.length > ModelBuildRequests.MAX_NAME_LENGTH)) {
        return { status: 400, error: `\`${name}\` must be a non-empty string.` };
      }
    }
    if (base !== undefined && base !== 'literals' && base !== 'session') {
      return { status: 400, error: '`base` must be "literals" (the file\'s own values, the default) or "session" (what the file shows on screen).' };
    }
    const paramsError = ScratchBuildRequests.paramsError(params);
    if (paramsError) {
      return { status: 400, error: paramsError };
    }
    const parsedQueries = ModelBuildRequests.queriesOf(queries);
    if (typeof parsedQueries === 'string') {
      return { status: 400, error: parsedQueries };
    }
    const resolved = ModelBuildRequests.modelOf(file, projectPath);
    if ('status' in resolved) {
      return resolved;
    }
    return {
      file: resolved.absPath,
      store: 'workspace',
      reuse: true,
      base: (base as ScratchBuildBase | undefined) ?? 'literals',
      ...(exportName !== undefined ? { exportName: exportName as string } : {}),
      ...(params !== undefined ? { params: params as Record<string, unknown> } : {}),
      ...(configuration !== undefined ? { configuration: configuration as string } : {}),
      ...(parsedQueries.length > 0 ? { queries: parsedQueries } : {}),
    };
  }

  /**
   * The model file `file` names: a package module by the catalog's
   * spelling, a project model, or a package module by its absolute path
   * (see the class comment); else the refusal — 403 outside both, 404 for a
   * catalog spelling no installed package offers, 422 for a file that is no
   * model.
   */
  static modelOf(file: string, projectPath: string): { absPath: string } | { status: number; error: string } {
    const catalogSpelling = file.startsWith('@') && !path.isAbsolute(file);
    if (catalogSpelling && projectPath) {
      const offered = PackagePartFiles.list(projectPath).find(entry => entry.path === file);
      if (offered) {
        return ModelBuildRequests.packageModule(offered.absPath, projectPath) ?? { status: 404, error: `${file} is not installed.` };
      }
    }
    const inProject = ScratchBuildRequests.projectModel(file, projectPath);
    if ('status' in inProject) {
      return inProject.status === 403 && path.isAbsolute(file)
        ? ModelBuildRequests.packageModule(file, projectPath) ?? inProject
        : inProject;
    }
    // A project folder may start with `@`; a package spelling nothing offers and no such file is a package's name gone wrong.
    if (catalogSpelling && !platform.files.exists(inProject.absPath)) {
      return { status: 404, error: `No installed package offers ${file}: the part catalog lists a package's parts as @scope/name/<module>, by the version the project pins or else the library's newest.` };
    }
    return inProject;
  }

  /**
   * `file` as a module of an installed package, when one owns it by its
   * path and by its real path alike (a link inside a package that leads
   * out of it is not the package's); null when none does. A file that is
   * no model is a 422.
   */
  private static packageModule(file: string, projectPath: string): { absPath: string } | { status: number; error: string } | null {
    if (!projectPath) {
      return null;
    }
    const absPath = normalizePath(path.resolve(file));
    const owner = PackageRoots.owner(absPath, projectPath);
    if (!owner) {
      return null;
    }
    let real = absPath;
    try {
      real = normalizePath(platform.files.canonical(absPath));
    } catch {
      // Not there: the build answers that it cannot be read.
    }
    const realOwner = real === absPath ? owner : PackageRoots.owner(real, projectPath);
    if (!realOwner || realOwner.name !== owner.name || realOwner.version !== owner.version) {
      return null;
    }
    if (detectKind(absPath) === null) {
      return { status: 422, error: `${absPath} is not a model: a model build takes a .fluid.js, .part.js or .assembly.js file.` };
    }
    return { absPath };
  }

  /** The providers `queries` names, or what is wrong with it. */
  private static queriesOf(queries: unknown): ScratchBuildQuery[] | string {
    if (queries === undefined) {
      return [];
    }
    if (!Array.isArray(queries)) {
      return '`queries` must be a list of { provider: string, args?: unknown }.';
    }
    if (queries.length > ModelBuildRequests.MAX_QUERIES) {
      return `\`queries\` takes at most ${ModelBuildRequests.MAX_QUERIES} providers.`;
    }
    const parsed: ScratchBuildQuery[] = [];
    for (const [index, query] of queries.entries()) {
      if (typeof query !== 'object' || query === null || Array.isArray(query)
        || Object.keys(query).some(key => key !== 'provider' && key !== 'args')) {
        return `\`queries[${index}]\` must be { provider: string, args?: unknown }.`;
      }
      const { provider, args } = query as { provider?: unknown; args?: unknown };
      if (typeof provider !== 'string' || provider.length === 0 || provider.length > ModelBuildRequests.MAX_NAME_LENGTH) {
        return `\`queries[${index}].provider\` must be a provider's id.`;
      }
      if (args !== undefined && Bytes.sizeOfText(JSON.stringify(args) ?? '') > ModelBuildRequests.MAX_ARGS_BYTES) {
        return `\`queries[${index}].args\` must be at most ${ModelBuildRequests.MAX_ARGS_BYTES} bytes of JSON.`;
      }
      parsed.push(args === undefined ? { provider } : { provider, args });
    }
    return parsed;
  }
}

/** A build the {@link ModelBuildQueue} could not take: too many wait already. */
export class ModelBuildQueueFull extends Error {
  constructor() {
    super(`Too many model builds are waiting (${ModelBuildQueue.MAX_WAITING}); ask again once one has answered.`);
    this.name = 'ModelBuildQueueFull';
  }
}

type QueuedBuild = {
  request: ModelBuildRequest;
  signal: AbortSignal | undefined;
  /** `waiting` in the line; `turn` first, waiting for the engine; `started` handed to it. */
  phase: 'waiting' | 'turn' | 'started';
  resolve: (outcome: ScratchBuildOutcome | null) => void;
  reject: (error: unknown) => void;
};

/**
 * The workspaces' builds, one at a time, behind the user's renders
 * (`docs/offscreen-models-plan.md`, D34).
 *
 * The engine's lock is one promise chain, first come, first served. Handed
 * to it straight away, ten builds would stand in front of the user's next
 * render. So this line holds them: one build at a time is let near the
 * engine, and only on a turn of its own (`EngineTurns.takeTurn`) — when no
 * render is asked for or running and nothing holds or waits for the lock,
 * after the event loop has gone round once so that a render the page asked
 * for while the last build held the process is read and counted first.
 * Then it is handed to the lock at once and starts at once. A render that
 * arrives later waits for that one build only; the builds behind it wait
 * for the render.
 *
 * A build whose caller gave up (its signal aborted: the page dropped the
 * request) is dropped while it waits; one already handed to the engine
 * runs to its end — the kernel cannot be stopped — and its answer goes
 * nowhere. At most {@link MAX_WAITING} wait; one more is refused
 * ({@link ModelBuildQueueFull}).
 */
export class ModelBuildQueue {
  /** Builds that may wait behind the one in flight (a page sends one at a time; this bounds many pages, or a page gone wrong). */
  static readonly MAX_WAITING = 16;

  private readonly line: QueuedBuild[] = [];
  private pumping = false;

  constructor(private readonly engine: Pick<FluidCadServer, 'scratchBuild' | 'engineTurns'>) {}

  /**
   * Build `request` when its turn comes: the outcome, null without an
   * engine; rejects as the build does (`ScratchBuildRefusal`), with the
   * signal's reason when the caller gave up before it started, and with
   * {@link ModelBuildQueueFull} when too many wait already.
   */
  run(request: ModelBuildRequest, signal?: AbortSignal): Promise<ScratchBuildOutcome | null> {
    if (signal?.aborted) {
      return Promise.reject(signal.reason);
    }
    if (this.line.filter(build => build.phase === 'waiting').length >= ModelBuildQueue.MAX_WAITING) {
      return Promise.reject(new ModelBuildQueueFull());
    }
    return new Promise((resolve, reject) => {
      const build: QueuedBuild = { request, signal, phase: 'waiting', resolve, reject };
      signal?.addEventListener('abort', () => {
        // The first in line waits in `takeTurn`, which hears the signal itself.
        if (build.phase === 'waiting') {
          this.line.splice(this.line.indexOf(build), 1);
          reject(signal.reason);
        }
      }, { once: true });
      this.line.push(build);
      void this.pump();
    });
  }

  /** How many builds are in line, the one in flight included (tests, diagnostics). */
  stats(): { inLine: number; started: boolean } {
    return { inLine: this.line.length, started: this.line[0]?.phase === 'started' };
  }

  private async pump(): Promise<void> {
    if (this.pumping) {
      return;
    }
    this.pumping = true;
    try {
      while (this.line.length > 0) {
        const build = this.line[0];
        build.phase = 'turn';
        try {
          const outcome = await this.engine.engineTurns.takeTurn(() => {
            build.phase = 'started';
            return this.engine.scratchBuild(build.request);
          }, build.signal);
          build.resolve(outcome);
        } catch (error) {
          build.reject(error);
        } finally {
          this.line.splice(this.line.indexOf(build), 1);
        }
      }
    } finally {
      this.pumping = false;
    }
  }
}

/**
 * The workspaces' off-screen builds (`docs/offscreen-models-plan.md`, WP
 * 5.11b.2): a project model or an installed package's part built with
 * values and a row of the request's, without touching what the user sees —
 * the scratch build (`FluidCadServer.scratchBuild`) in a store of the
 * workspaces' own (`workspaceBuilds`), reached only through this route, which
 * takes no model text.
 *
 * `POST /model-builds { file, exportName?, params?, configuration?, base?,
 * queries? }` → 200 with a `ModelBuildOutcome` (`model-build-answers.ts`):
 * `state` (`rendered` | `build-error` | `compile-error`) and, for a build
 * that ran, its `id`, kind, unit, facts, `complete`, row, rows, parameters,
 * unused parameters, exports, bounds, solid count, time, each failed
 * feature's row and message, and `reads`, the project files it read by
 * their project-relative paths (for the page, to tell a build's holder
 * when a file it imports changes; never a workspace's to see); for a compile
 * error, its message only. Paths
 * are named, never absolute, and no source text is sent (D33). A kept build
 * of the same inputs answers when it can (`reused: true`). The builds go
 * one at a time, each behind every render asked for before it starts
 * ({@link ModelBuildQueue}, D34); the response is held until its build has
 * run. Refusals: 400 for a malformed body, a `source`, an unknown field or
 * more than 8 queries; 403 for a file outside the project and every
 * installed package; 404 for a file that cannot be read; 422 for a file
 * that is no model, and for a row or an export the build does not have —
 * `{ error, configurations }` or `{ error, exports }`, the names it does;
 * 429 when 16 builds wait already; 501 on a host that cannot build off
 * screen (the hub); 503 before the engine is up.
 *
 * `GET /model-builds/:id/meshes` → the build's rows with whole meshes
 * (`ScratchBuildMeshes`) for the page to draw; `GET /model-builds/:id/answers`
 * → `{ answers }`, what the providers its request named answered, in order.
 * Both 404 once the workspaces' store let the build go, and for an id of the
 * chat's store (`/scratch-build/:id/meshes` refuses the workspaces' ids alike).
 *
 * The model on screen with no values at all is never built here: the page
 * answers it from the live scene.
 */
export function createModelBuildsRouter(
  fluidCadServer: Pick<FluidCadServer, 'scratchBuild' | 'engineTurns' | 'workspaceBuilds' | 'scratchAnswers' | 'scratchReads' | 'describeMissingEngine'>,
  projectPath: string,
): Router {
  const router = new Router();
  const queue = new ModelBuildQueue(fluidCadServer);
  const named = (error: unknown) => ModelBuildAnswers.message((error as Error)?.message ?? String(error), projectPath);

  router.post('/model-builds', async (req, res) => {
    let request: ReturnType<typeof ModelBuildRequests.parse>;
    try {
      request = ModelBuildRequests.parse(req.body, projectPath);
    } catch (err) {
      res.status(500).json({ error: named(err) });
      return;
    }
    if ('status' in request) {
      res.status(request.status).json({ error: ModelBuildAnswers.message(request.error, projectPath) });
      return;
    }
    // A page that stopped waiting (its fetch aborted, its tab closed) takes its waiting build along.
    const gaveUp = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) {
        gaveUp.abort();
      }
    });
    try {
      const outcome = await queue.run(request, gaveUp.signal);
      if (gaveUp.signal.aborted) {
        // It had started, so it ran to its end; nobody is waiting for the answer.
        return;
      }
      if (!outcome) {
        res.status(503).json({ error: fluidCadServer.describeMissingEngine() ?? 'Engine not initialized yet' });
        return;
      }
      // What the build read is its kept fingerprint's: read now, while the build is surely kept (the newest always is).
      const reads = outcome.state === 'compile-error' ? [] : fluidCadServer.scratchReads(outcome.id, 'workspace') ?? [];
      res.json(ModelBuildAnswers.outcome(outcome, projectPath, request.exportName ?? null, reads));
    } catch (err) {
      if (gaveUp.signal.aborted) {
        return;
      }
      if (err instanceof ScratchBuildRefusal) {
        res.status(err.status).json(ModelBuildAnswers.refusal(err, projectPath));
        return;
      }
      if (err instanceof ModelBuildQueueFull) {
        res.status(429).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: named(err) });
    }
  });

  router.get('/model-builds/:id/meshes', (req, res) => {
    const id = req.params.id;
    const meshes = ScratchBuildStore.isId(id) ? fluidCadServer.workspaceBuilds.get(id) : null;
    if (!meshes) {
      res.status(404).json({ error: 'No such model build: it was never made, or it is no longer kept. Build it again.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(meshes);
  });

  router.get('/model-builds/:id/answers', (req, res) => {
    const id = req.params.id;
    const answers = ScratchBuildStore.isId(id) ? fluidCadServer.scratchAnswers(id, 'workspace') : null;
    if (!answers) {
      res.status(404).json({ error: 'No such model build: it was never made, or it is no longer kept. Build it again.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ answers: ModelBuildAnswers.answers(answers, projectPath) });
  });

  return router;
}
