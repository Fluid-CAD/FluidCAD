import type { LengthUnit } from '../units/units';
import { NAMED_VIEW_DIRECTIONS, type NamedView } from '../screenshot-view';
import type {
  SceneObjectRender,
  SerializedAssemblyConnector,
  SerializedAssemblyInstance,
  SerializedAssemblyMate,
} from '../types';
import { PartThumbnailRenderer, type ThumbnailOptions } from '../ui/insert-part/part-thumbnails';
import { engineFetch } from '../engine-transport/engine-transport';

/** A value a `param()` can be given: what the route's `params` take (`ScratchBuildRequests.paramsError`). */
export type ModelParamValue = string | number | boolean | (string | number)[];

/** A provider asked while a build's scene exists: its answer is kept with the build. */
export type ModelBuildQuery = { provider: string; args?: unknown };

/**
 * What `POST api/model-builds` builds (`server/src/routes/model-builds.ts`):
 * a model file of the project or of an installed package, never text.
 *
 * - `file`: project-relative, absolute inside the project, or an
 *   installed package's module as the part catalog spells it
 *   (`@scope/name/<module>`).
 * - `exportName`: build that export alone, not the whole file.
 * - `params`: values by `param()` label or by `ParamKey.id`, for this build only.
 * - `configuration`: a `configurations()` row, or `Default`.
 * - `base`: `literals` (the route's default: the file's own values, nothing
 *   of any session) or `session` (what the file shows on screen: its
 *   session overrides and active row, the request's on top). The model on
 *   screen built differently is `session`; a model a workspace names is
 *   `literals` (D28).
 * - `queries`: at most 8 providers, asked before the build's scene is freed.
 */
export type ModelBuildRequest = {
  file: string;
  exportName?: string;
  params?: Record<string, ModelParamValue>;
  configuration?: string;
  base?: 'literals' | 'session';
  queries?: ModelBuildQuery[];
};

/**
 * One parameter a build declared, with the value it ran with
 * (`currentValue`) — the engine's `ParamDefinition` without where it was
 * written. `body` names the part or assembly that declared it;
 * `configuredValue` is the active row's cell, when the row names it.
 */
export type ModelBuildParam = {
  label: string;
  kind: 'part' | 'assembly' | 'global';
  defaultValue: ModelParamValue;
  currentValue: ModelParamValue;
  controlType: string;
  description?: string;
  group?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: { label: string; value: string | number }[];
  multi?: boolean;
  multiControlType?: string;
  body?: string;
  configuredValue?: ModelParamValue;
};

/** The `configurations()` rows a build declared, and the one it ran with (`'Default'`: the literals). */
export type ModelBuildConfigurations = {
  active: string;
  /** Every row name, in declaration order; empty when no body declared a table. */
  names: string[];
  rows: Record<string, Record<string, ModelParamValue>>;
};

/** One export a build built: for a part, the id of its root row among the build's meshes. */
export type ModelBuildExport = {
  exportName: string;
  kind: 'part' | 'assembly';
  name: string;
  rootId: string | null;
};

/**
 * A build that evaluated, as `POST api/model-builds` answers it
 * (`ModelBuiltOutcome` in `server/src/routes/model-build-answers.ts`)
 * without the server's build id and the list of files it read (`reads`),
 * which are the page's to keep: files are
 * named (project-relative, or `@scope/name@version/<path>`), never
 * absolute, and no source text travels.
 */
export type ModelBuilt = {
  state: 'rendered' | 'build-error';
  file: string;
  /** The export built alone, or null for the whole file. */
  exportName: string | null;
  kind: 'part' | 'assembly';
  unit: LengthUnit;
  /** The facts that hold of the built scene; null when the engine could not tell. */
  facts: string[] | null;
  /** False when a `breakpoint()` stopped the build. */
  complete: boolean;
  /** The row the build ran with. */
  configuration: string;
  configurations: ModelBuildConfigurations;
  params: ModelBuildParam[];
  /** The request's `params` no `param()` of the build declared. */
  unusedParams: string[];
  exports: ModelBuildExport[];
  bounds: { min: [number, number, number]; max: [number, number, number] } | null;
  solidCount: number;
  instanceCount?: number;
  durationMs: number;
  /** A kept build of the same inputs answered: nothing was built. */
  reused?: true;
  /** Each feature that failed: its row's name and the message, at most 20. */
  errors: { row: string; message: string }[];
};

/** A build whose file did not evaluate: its message, cut, with no source text. */
export type ModelBuildCompileError = {
  state: 'compile-error';
  file: string;
  exportName: string | null;
  durationMs: number;
  message: string;
};

/**
 * A build the server would not run: a malformed request, a file outside
 * the project and every installed package, no model, an unknown row or
 * export (with the names it has), too many waiting, no engine. `status` is
 * the HTTP status, 0 when no answer came (the page lost the server).
 */
export type ModelBuildRefused = {
  state: 'refused';
  status: number;
  message: string;
  configurations?: string[];
  exports?: string[];
};

/** A build released (or aborted) before it answered. */
export type ModelBuildCancelled = { state: 'cancelled' };

/** How a model build went, as its holder reads it. */
export type ModelBuildOutcome = ModelBuilt | ModelBuildCompileError | ModelBuildRefused | ModelBuildCancelled;

/** What one named provider answered: its value, or why it gave none (the error's message and name). */
export type ModelBuildAnswer =
  | { provider: string; args?: unknown; value: unknown }
  | { provider: string; args?: unknown; error: string; name: string };

/** A build's rows with whole meshes (`GET api/model-builds/:id/meshes`): what its picture is drawn from. */
export type ModelBuildMeshes = {
  id: string;
  file: string;
  sceneKind: 'part' | 'assembly';
  unit: LengthUnit;
  objects: SceneObjectRender[];
  /** An assembly's instances: `objects` are its part templates, drawn once per instance. */
  assembly?: {
    instances: SerializedAssemblyInstance[];
    mates: SerializedAssemblyMate[];
    connectors?: SerializedAssemblyConnector[];
  };
};

/** A build's parameters and rows, with the values it ran with. */
export type ModelBuildParameters = {
  unit: LengthUnit;
  /** The row the build ran with. */
  configuration: string;
  configurations: ModelBuildConfigurations;
  params: ModelBuildParam[];
};

/**
 * How a build's picture is drawn: its width and height in pixels (each 16
 * to 2,048, default 512), the named view it looks from (the names
 * `eyeTargetForNamedView` knows, default `iso-ftr`), and for a build of a
 * whole file, the one export to draw (default: the export the build was
 * asked for, else the whole model).
 *
 * `hide`, `focus` and `fitTo` make it a picture of some shapes, by the shape
 * ids and instance ids of that build's own meshes (what its providers
 * answered): see `ThumbnailOptions`. A build the page had to make again
 * (the server let it go) has new shape ids; its instance ids stay.
 */
export type ModelPictureOptions = {
  width?: number;
  height?: number;
  view?: NamedView;
  exportName?: string;
  hide?: readonly string[];
  focus?: readonly string[];
  fitTo?: { shapes: readonly string[]; margin?: number } | null;
};

/**
 * A model build as its holder holds it: a handle, answered at once, whose
 * outcome comes later. It lives until it is released.
 */
export interface ModelBuild {
  /** Names the build on the page; never reused. */
  readonly id: number;
  /** What was asked, as it was asked. */
  readonly request: Readonly<ModelBuildRequest>;
  /** The outcome once it is known; null while the build waits or runs. */
  readonly outcome: ModelBuildOutcome | null;
  /** Settles once, with the outcome; never rejects. */
  readonly built: Promise<ModelBuildOutcome>;
  /** It was released: nothing more can be asked of it. */
  readonly released: boolean;
}

/** What a holder may give with a build. */
export type ModelBuildOptions = {
  /** Aborted: the build is released (dropped if it waits; if it runs, its answer goes nowhere). */
  signal?: AbortSignal;
  /**
   * Told when a `file-changed` reaches the page for the build's own file,
   * or for any project file the server says the build read — a helper it
   * imports, the project's `fluidcad.json` (the `model-changed` of
   * `docs/offscreen-models-plan.md` 3.2): what the outcome describes may be
   * out of date. Not told for a file of an installed package, which never
   * changes in place.
   */
  onChanged?: (build: ModelBuild) => void;
};

/** The draws {@link ModelBuilds} asks of a thumbnail renderer. */
export type ModelPictureRenderer = Pick<PartThumbnailRenderer, 'render' | 'renderScene' | 'renderAssembly' | 'dispose'>;

/** One go at the server: a build, and what is read of it before the next may start. */
type Turn = {
  work: (signal: AbortSignal) => Promise<unknown>;
  /** Aborts the turn's requests once it has started. */
  controller: AbortController;
  started: boolean;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
};

/** What a turn that posted a build learned. */
type Posted = { outcome: ModelBuildOutcome; meshes: ModelBuildMeshes | null };

/** A picture's options with every default filled in; what it is about, as the renderer takes it. */
type PictureRequest = { width: number; height: number; view: NamedView; exportName?: string } & Pick<ThumbnailOptions, 'hide' | 'focus' | 'fitTo'>;

/** A build as the page keeps it: the handle its holder has, and what the page knows of it. */
class HeldModel implements ModelBuild {
  outcome: ModelBuildOutcome | null = null;
  released = false;
  built!: Promise<ModelBuildOutcome>;
  /** The server's id of the newest build of these inputs; null until one answered. */
  serverId: string | null = null;
  /** What the server's build was asked: the request's queries, and every query added since. */
  queries: ModelBuildQuery[];
  /** What the named providers answered, the request's and those added since. */
  answers: ModelBuildAnswer[] = [];
  /**
   * The project files the newest build of these inputs read, by their
   * project-relative paths, as the server listed them (`reads`): what a
   * file change is matched against beside the build's own file. The page's
   * alone: never part of the outcome a holder is handed.
   */
  reads: ReadonlySet<string> = new Set();
  /** Aborted on release: a waiting turn of this build is dropped, a running one's requests are aborted. */
  readonly life = new AbortController();
  /** The meshes being fetched by server id, shared by every picture that waits for them. */
  loading: { id: string; meshes: Promise<ModelBuildMeshes | null> } | null = null;
  /** A build again for the meshes, shared by every picture that waits for it. */
  rebuilding: Promise<ModelBuildMeshes | null> | null = null;
  /** Builds again with a query added, by the query's key, shared by every caller that asks it. */
  readonly asking = new Map<string, Promise<void>>();
  /** Stops listening to the holder's signal, once released. */
  unlisten: (() => void) | null = null;

  constructor(
    readonly id: number,
    readonly request: Readonly<ModelBuildRequest>,
    readonly onChanged: ((build: ModelBuild) => void) | undefined,
  ) {
    this.queries = [...(request.queries ?? [])];
  }

  answerOf(key: string): ModelBuildAnswer | undefined {
    return this.answers.find(answer => ModelBuilds.queryKey(answer.provider, answer.args) === key);
  }

  /** `answers` taken in: each replaces what was kept for the same query. */
  takeAnswers(answers: ModelBuildAnswer[]): void {
    for (const answer of answers) {
      const key = ModelBuilds.queryKey(answer.provider, answer.args);
      const at = this.answers.findIndex(kept => ModelBuilds.queryKey(kept.provider, kept.args) === key);
      if (at >= 0) {
        this.answers[at] = answer;
      } else {
        this.answers.push(answer);
      }
    }
  }
}

/**
 * The page's off-screen model builds, for workspaces
 * (`docs/offscreen-models-plan.md`, WP 5.11b.3): a model file built with
 * values and a row the caller gives, through `POST api/model-builds`,
 * without touching the scene on screen, its camera or the session; its
 * outcome, the answers of the providers named with it, and its picture,
 * drawn off screen from its meshes. One per page, shared by every workspace.
 *
 * **One at a time.** The builds of every workspace wait in one line, and one
 * request at a time goes to the server: the next is sent only when the
 * last answered (and what is read of it in the same turn — its named
 * answers, its meshes for a picture — has come back). The server holds
 * each behind the user's renders; with one sent at a time, the user's next
 * render waits for one build at most. A build released (or its signal
 * aborted) while it waits is dropped from the line; one that is running
 * has its request aborted, which drops it if the server still holds it
 * back, and otherwise lets it run to its end with its answer going nowhere
 * (a started build cannot be stopped).
 *
 * **What is kept.** Per build, its outcome and its named answers (small),
 * for as long as it is held. Its meshes are fetched only when a picture
 * is asked, and the meshes of the last {@link KEPT_MESHES} builds drawn
 * are kept for the next picture. The server keeps a build for a while only
 * (the workspaces' store: its newest dozen, at most half an hour): a picture,
 * or a query not answered yet, of a build it let go builds it again (with
 * reuse, as every request of this route is) and says nothing of it — the
 * outcome stays what it was. A query the build was not asked builds it
 * again with that query added; its answer is then kept with the others.
 *
 * **Pictures.** One {@link PartThumbnailRenderer} draws every picture, made
 * on the first and disposed when no build is held any more: a WebGL
 * context is scarce.
 *
 * **Staleness.** An outcome describes the files as they were. A
 * `file-changed` for a held build's own file, or for a project file the
 * server says it read (`reads`: a helper it imports), tells its holder
 * (`onChanged`, {@link fileChanged}); the build is not redone.
 */
export class ModelBuilds {
  /** A picture's sides, in pixels (D32). */
  static readonly MIN_SIDE = 16;
  static readonly MAX_SIDE = 2_048;
  static readonly DEFAULT_SIDE = 512;
  /** How many builds' meshes are kept for another picture. */
  static readonly KEPT_MESHES = 4;
  /** Providers one build may ask (the route's cap). */
  static readonly MAX_QUERIES = 8;
  /** How many of the files a build read are kept to match file changes against (the route's cap). */
  static readonly MAX_READS = 500;

  private counter = 0;
  private readonly held = new Map<number, HeldModel>();
  private readonly line: Turn[] = [];
  private running: Turn | null = null;
  /** The meshes of the builds last drawn, by server id, oldest first. */
  private readonly kept = new Map<string, ModelBuildMeshes>();
  private renderer: ModelPictureRenderer | null = null;
  private readonly makeRenderer: () => ModelPictureRenderer;

  constructor(options: { renderer?: () => ModelPictureRenderer } = {}) {
    this.makeRenderer = options.renderer ?? (() => new PartThumbnailRenderer());
  }

  /**
   * Build `request` when its turn comes. The handle is answered at once;
   * its outcome comes in {@link ModelBuild.built}. Nothing of it is a
   * refusal thrown: a request the server refuses is the outcome `refused`,
   * one released before it answered `cancelled`.
   */
  build(request: ModelBuildRequest, options: ModelBuildOptions = {}): ModelBuild {
    const held = new HeldModel(++this.counter, ModelBuilds.copyOf(request), options.onChanged);
    this.held.set(held.id, held);
    // Released first when the holder gave up already: the turn below is then never taken.
    const signal = options.signal;
    if (signal?.aborted) {
      this.release(held);
    } else if (signal) {
      const onAbort = () => this.release(held);
      signal.addEventListener('abort', onAbort, { once: true });
      held.unlisten = () => signal.removeEventListener('abort', onAbort);
    }
    held.built = this.turn<Posted>(turn => this.post(held, held.queries, turn, false), held.life.signal)
      .then(posted => posted.outcome, ModelBuilds.failure)
      .then((outcome) => {
        held.outcome = outcome;
        return outcome;
      });
    return held;
  }

  /**
   * A PNG data URL of `build`, drawn off screen ({@link ModelPictureOptions}):
   * an assembly posed and solved, one export by its root row, else the
   * whole model. Null when the build has nothing to draw (it did not
   * evaluate, built no shape, or draws none of the shapes `fitTo` names).
   * Waits for the build if it has not
   * answered yet. Rejects for a build released, options out of range, an
   * export the build does not have, and a build the server let go that
   * no longer builds.
   */
  async picture(build: ModelBuild, options: ModelPictureOptions = {}, signal?: AbortSignal): Promise<string | null> {
    const held = this.heldOf(build);
    const picture = ModelBuilds.pictureOf(options);
    const outcome = await ModelBuilds.until(held.built, signal);
    if (!ModelBuilds.isBuilt(outcome)) {
      return null;
    }
    const meshes = await ModelBuilds.until(this.meshesOf(held), signal);
    ModelBuilds.alive(held);
    return meshes ? this.draw(held, outcome, meshes, picture) : null;
  }

  /** The parameters and rows `build` ran with; null when it did not evaluate. Waits for the build. */
  async parameters(build: ModelBuild): Promise<ModelBuildParameters | null> {
    const held = this.heldOf(build);
    const outcome = await held.built;
    if (!ModelBuilds.isBuilt(outcome)) {
      return null;
    }
    return {
      unit: outcome.unit,
      configuration: outcome.configuration,
      configurations: outcome.configurations,
      params: outcome.params,
    };
  }

  /**
   * What `provider` answered about `build` for `args`: a query named with
   * the build costs no request; one that was not builds the model again
   * with it added. Null when the provider answers null, and when the build
   * did not evaluate. Rejects as the provider refused (the error's name
   * and message: `ProviderArgsError`, `UnknownProviderError`), for a build
   * released, and when the build again fails.
   */
  async query<T = unknown>(build: ModelBuild, provider: string, args?: unknown, signal?: AbortSignal): Promise<T | null> {
    const held = this.heldOf(build);
    const outcome = await ModelBuilds.until(held.built, signal);
    if (!ModelBuilds.isBuilt(outcome)) {
      return null;
    }
    const key = ModelBuilds.queryKey(provider, args);
    let answer = held.answerOf(key);
    if (!answer) {
      let asking = held.asking.get(key);
      if (!asking) {
        const queries = ModelBuilds.withQuery(held.queries, args === undefined ? { provider } : { provider, args });
        asking = this.turn<Posted>(turn => this.post(held, queries, turn, false), held.life.signal)
          .then(({ outcome: again }) => {
            if (!ModelBuilds.isBuilt(again)) {
              throw new Error(`The model could not be built again to ask "${provider}": ${ModelBuilds.messageOf(again)}`);
            }
          })
          .finally(() => held.asking.delete(key));
        held.asking.set(key, asking);
      }
      await ModelBuilds.until(asking, signal);
      answer = held.answerOf(key);
    }
    ModelBuilds.alive(held);
    if (!answer) {
      return null;
    }
    if ('error' in answer) {
      const error = new Error(answer.error);
      error.name = answer.name;
      throw error;
    }
    return (answer.value ?? null) as T | null;
  }

  /**
   * Let `build` go: dropped from the line if it waits, its request
   * aborted if it runs, its meshes forgotten. With no build held any more,
   * the picture renderer is disposed. Does nothing the second time.
   */
  release(build: ModelBuild): void {
    const held = this.held.get(build.id);
    if (!held || held !== build) {
      return;
    }
    held.released = true;
    this.held.delete(held.id);
    held.unlisten?.();
    held.unlisten = null;
    held.life.abort();
    const serverId = held.serverId;
    if (serverId !== null && ![...this.held.values()].some(other => other.serverId === serverId)) {
      this.kept.delete(serverId);
    }
    if (this.held.size === 0) {
      this.renderer?.dispose();
      this.renderer = null;
      this.kept.clear();
    }
  }

  /**
   * A project file changed on disk (the page's `file-changed`, which
   * names it by its project-relative `path` and its `absPath`): every
   * held build of that file, or that read it (a helper it imports, the
   * project's `fluidcad.json`: the server's `reads`), tells its holder.
   */
  fileChanged(path: string, absPath?: string): void {
    const names = new Set([path, absPath].filter((name): name is string => typeof name === 'string').map(ModelBuilds.plain));
    for (const held of [...this.held.values()]) {
      const built = held.outcome && 'file' in held.outcome ? held.outcome.file : null;
      const same = names.has(ModelBuilds.plain(held.request.file))
        || (built !== null && names.has(ModelBuilds.plain(built)))
        || [...names].some(name => held.reads.has(name));
      if (same) {
        try {
          held.onChanged?.(held);
        } catch (err) {
          console.warn('FluidCAD: a model build\'s holder failed to take a file change:', err);
        }
      }
    }
  }

  /** What is in hand now: for tests and diagnostics. */
  stats(): { held: number; waiting: number; running: boolean; keptMeshes: number; renderer: boolean } {
    return {
      held: this.held.size,
      waiting: this.line.length,
      running: this.running !== null,
      keptMeshes: this.kept.size,
      renderer: this.renderer !== null,
    };
  }

  /** The key a query is kept under: its provider and its arguments as JSON with sorted keys. */
  static queryKey(provider: string, args: unknown): string {
    return `${provider}\u0000${args === undefined ? '' : ModelBuilds.stableJson(args)}`;
  }

  /**
   * Run `work` when the line reaches it, alone: one turn at a time for the
   * page. `signal` aborted while it waits drops it (rejecting with an
   * `AbortError`); once it runs, aborts the turn's requests.
   */
  private turn<T>(work: (signal: AbortSignal) => Promise<T>, signal: AbortSignal): Promise<T> {
    if (signal.aborted) {
      return Promise.reject(ModelBuilds.abortError());
    }
    return new Promise<T>((resolve, reject) => {
      const turn: Turn = {
        work,
        controller: new AbortController(),
        started: false,
        resolve: resolve as (value: unknown) => void,
        reject,
      };
      const onAbort = () => {
        if (turn.started) {
          turn.controller.abort();
          return;
        }
        const at = this.line.indexOf(turn);
        if (at >= 0) {
          this.line.splice(at, 1);
          reject(ModelBuilds.abortError());
        }
      };
      signal.addEventListener('abort', onAbort, { once: true });
      const done = <V>(settle: (value: V) => void) => (value: V) => {
        signal.removeEventListener('abort', onAbort);
        settle(value);
      };
      turn.resolve = done(turn.resolve);
      turn.reject = done(turn.reject);
      this.line.push(turn);
      this.pump();
    });
  }

  private pump(): void {
    if (this.running !== null) {
      return;
    }
    const turn = this.line.shift();
    if (!turn) {
      return;
    }
    this.running = turn;
    turn.started = true;
    void (async () => {
      try {
        turn.resolve(await turn.work(turn.controller.signal));
      } catch (err) {
        turn.reject(err);
      } finally {
        this.running = null;
        this.pump();
      }
    })();
  }

  /**
   * One build at the server, with `queries` named: its outcome, and in the
   * same turn its named answers and (with `withMeshes`) its meshes, while
   * the server surely keeps it — the newest build is always kept.
   */
  private async post(held: HeldModel, queries: ModelBuildQuery[], signal: AbortSignal, withMeshes: boolean): Promise<Posted> {
    const { file, exportName, params, configuration, base } = held.request;
    const body = {
      file,
      ...(exportName !== undefined ? { exportName } : {}),
      ...(params !== undefined ? { params } : {}),
      ...(configuration !== undefined ? { configuration } : {}),
      ...(base !== undefined ? { base } : {}),
      ...(queries.length > 0 ? { queries } : {}),
    };
    const res = await engineFetch('api/model-builds', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    const answer = await res.json().catch((): null => null);
    if (!res.ok || answer === null || typeof answer !== 'object') {
      return { outcome: ModelBuilds.refusal(res.status, answer), meshes: null };
    }
    if (answer.state === 'compile-error') {
      return { outcome: answer as ModelBuildCompileError, meshes: null };
    }
    // The server's id and what the build read are the page's to keep: the holder is handed neither.
    const { id, reads, ...outcome } = answer as ModelBuilt & { id: string; reads?: unknown };
    held.serverId = id;
    held.reads = ModelBuilds.readsOf(reads);
    held.queries = queries;
    if (queries.length > 0) {
      const answers = await this.fetchAnswers(id, signal);
      if (answers) {
        held.takeAnswers(answers);
      }
    }
    return { outcome, meshes: withMeshes ? await this.fetchMeshes(id, signal) : null };
  }

  /**
   * The meshes of `held`: kept, else fetched by its server id, else — the
   * server let it go — built again and fetched in the same turn. Several
   * pictures waiting for the same fetch, or the same build again, share it.
   */
  private async meshesOf(held: HeldModel): Promise<ModelBuildMeshes | null> {
    const id = held.serverId;
    if (id !== null) {
      const kept = this.kept.get(id);
      if (kept) {
        this.keep(kept);
        return kept;
      }
      if (held.loading?.id !== id) {
        const loading = { id, meshes: this.fetchMeshes(id, held.life.signal) };
        held.loading = loading;
        void loading.meshes.finally(() => {
          if (held.loading === loading) {
            held.loading = null;
          }
        }).catch(() => {});
      }
      const fetched = await held.loading!.meshes;
      if (fetched) {
        this.keep(fetched);
        return fetched;
      }
    }
    ModelBuilds.alive(held);
    held.rebuilding ??= this.turn<Posted>(signal => this.post(held, held.queries, signal, true), held.life.signal)
      .then(({ outcome, meshes }) => {
        if (!ModelBuilds.isBuilt(outcome)) {
          throw new Error(`The model could not be built again: ${ModelBuilds.messageOf(outcome)}`);
        }
        return meshes;
      })
      .finally(() => {
        held.rebuilding = null;
      });
    const meshes = await held.rebuilding;
    if (meshes) {
      this.keep(meshes);
    }
    return meshes;
  }

  /** Draw `meshes` as {@link picture} says, with the one renderer (made now if there is none). */
  private draw(held: HeldModel, outcome: ModelBuilt, meshes: ModelBuildMeshes, picture: PictureRequest): string | null {
    this.renderer ??= this.makeRenderer();
    const options: ThumbnailOptions = {
      width: picture.width, height: picture.height, view: picture.view, hide: picture.hide, focus: picture.focus, fitTo: picture.fitTo,
    };
    if (meshes.assembly) {
      return this.renderer.renderAssembly(meshes.objects, meshes.assembly.instances, meshes.assembly.mates, meshes.assembly.connectors ?? [], options);
    }
    const exportName = picture.exportName ?? held.request.exportName;
    if (exportName !== undefined) {
      const named = outcome.exports.find(entry => entry.exportName === exportName);
      if (!named) {
        const names = outcome.exports.map(entry => entry.exportName);
        throw new Error(`This build has no export "${exportName}". ${names.length > 0 ? `Its exports are: ${names.join(', ')}.` : 'It built none by name.'}`);
      }
      if (named.rootId !== null) {
        return this.renderer.render(meshes.objects, named.rootId, options);
      }
    }
    return this.renderer.renderScene(meshes.objects, options);
  }

  /** Keep `meshes` as the newest, letting the oldest go past {@link KEPT_MESHES}. */
  private keep(meshes: ModelBuildMeshes): void {
    this.kept.delete(meshes.id);
    this.kept.set(meshes.id, meshes);
    for (const oldest of this.kept.keys()) {
      if (this.kept.size <= ModelBuilds.KEPT_MESHES) {
        break;
      }
      this.kept.delete(oldest);
    }
  }

  private async fetchMeshes(id: string, signal: AbortSignal): Promise<ModelBuildMeshes | null> {
    try {
      const res = await engineFetch(`api/model-builds/${encodeURIComponent(id)}/meshes`, { signal });
      return res.ok ? (await res.json()) as ModelBuildMeshes : null;
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        throw err;
      }
      return null;
    }
  }

  private async fetchAnswers(id: string, signal: AbortSignal): Promise<ModelBuildAnswer[] | null> {
    try {
      const res = await engineFetch(`api/model-builds/${encodeURIComponent(id)}/answers`, { signal });
      const body = res.ok ? await res.json() : null;
      return Array.isArray(body?.answers) ? body.answers as ModelBuildAnswer[] : null;
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        throw err;
      }
      return null;
    }
  }

  /** The build `build` names, held by this page; throws for one released or another page's. */
  private heldOf(build: ModelBuild): HeldModel {
    const held = this.held.get(build.id);
    if (!held || held !== build) {
      throw new Error('This model build was released: build it again.');
    }
    return held;
  }

  private static alive(held: HeldModel): void {
    if (held.released) {
      throw new Error('This model build was released: build it again.');
    }
  }

  /** The options of a picture, every one filled in; throws for one out of range. */
  private static pictureOf(options: ModelPictureOptions): PictureRequest {
    const width = options.width ?? ModelBuilds.DEFAULT_SIDE;
    const height = options.height ?? ModelBuilds.DEFAULT_SIDE;
    for (const [name, side] of [['width', width], ['height', height]] as const) {
      if (!Number.isInteger(side) || side < ModelBuilds.MIN_SIDE || side > ModelBuilds.MAX_SIDE) {
        throw new RangeError(`A picture's ${name} is a whole number of pixels from ${ModelBuilds.MIN_SIDE} to ${ModelBuilds.MAX_SIDE}: ${String(side)}.`);
      }
    }
    const view = options.view ?? 'iso-ftr';
    if (typeof view !== 'string' || !Object.prototype.hasOwnProperty.call(NAMED_VIEW_DIRECTIONS, view)) {
      throw new RangeError(`"${String(view)}" is not a named view. The views are: ${Object.keys(NAMED_VIEW_DIRECTIONS).join(', ')}.`);
    }
    const exportName = options.exportName;
    if (exportName !== undefined && (typeof exportName !== 'string' || exportName.length === 0)) {
      throw new RangeError('A picture\'s `exportName` is an export\'s name.');
    }
    const { hide, focus, fitTo } = options;
    if (hide && focus && hide.length > 0 && focus.length > 0) {
      throw new RangeError('A picture hides some shapes or focuses on some, not both.');
    }
    return { width, height, view, ...(exportName !== undefined ? { exportName } : {}), hide, focus, fitTo };
  }

  /** `queries` with `query` added (in place of the same query), keeping at most {@link MAX_QUERIES}: the oldest go first. */
  private static withQuery(queries: ModelBuildQuery[], query: ModelBuildQuery): ModelBuildQuery[] {
    const key = ModelBuilds.queryKey(query.provider, query.args);
    const others = queries.filter(kept => ModelBuilds.queryKey(kept.provider, kept.args) !== key);
    return [...others.slice(-(ModelBuilds.MAX_QUERIES - 1)), query];
  }

  private static isBuilt(outcome: ModelBuildOutcome): outcome is ModelBuilt {
    return outcome.state === 'rendered' || outcome.state === 'build-error';
  }

  private static messageOf(outcome: ModelBuildOutcome): string {
    switch (outcome.state) {
      case 'compile-error':
      case 'refused':
        return outcome.message;
      case 'cancelled':
        return 'it was cancelled.';
      default:
        return 'it built.';
    }
  }

  /** The outcome of a turn that failed: `cancelled` when it was aborted, else a refusal with no answer from the server. */
  private static failure(this: void, error: unknown): ModelBuildOutcome {
    if ((error as Error)?.name === 'AbortError') {
      return { state: 'cancelled' };
    }
    return { state: 'refused', status: 0, message: (error as Error)?.message ?? String(error) };
  }

  /** The outcome of a refused request: the server's message, and the rows or exports it lists. */
  private static refusal(status: number, body: any): ModelBuildRefused {
    return {
      state: 'refused',
      status,
      message: typeof body?.error === 'string' ? body.error : `The model could not be built (HTTP ${status}).`,
      ...(Array.isArray(body?.configurations) ? { configurations: body.configurations as string[] } : {}),
      ...(Array.isArray(body?.exports) ? { exports: body.exports as string[] } : {}),
    };
  }

  /** `promise`, or a rejection as soon as `signal` aborts. */
  private static until<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
    if (!signal) {
      return promise;
    }
    if (signal.aborted) {
      return Promise.reject(ModelBuilds.abortError());
    }
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => reject(ModelBuilds.abortError());
      signal.addEventListener('abort', onAbort, { once: true });
      promise.then(
        (value) => {
          signal.removeEventListener('abort', onAbort);
          resolve(value);
        },
        (error) => {
          signal.removeEventListener('abort', onAbort);
          reject(error);
        },
      );
    });
  }

  private static abortError(): Error {
    return new DOMException('The model build was cancelled.', 'AbortError');
  }

  /** A path as compared: forward slashes, no leading `./`. */
  private static plain(path: string): string {
    return path.replace(/\\/g, '/').replace(/^\.\//, '');
  }

  /** A build's `reads` as the server answered them: the strings of the list, as compared, at most {@link MAX_READS}; none for anything else. */
  private static readsOf(reads: unknown): ReadonlySet<string> {
    if (!Array.isArray(reads)) {
      return new Set();
    }
    return new Set(reads.filter((name): name is string => typeof name === 'string' && name !== '').slice(0, ModelBuilds.MAX_READS).map(ModelBuilds.plain));
  }

  private static copyOf(request: ModelBuildRequest): ModelBuildRequest {
    return JSON.parse(JSON.stringify(request)) as ModelBuildRequest;
  }

  private static stableJson(value: unknown): string {
    if (Array.isArray(value)) {
      return `[${value.map(item => ModelBuilds.stableJson(item)).join(',')}]`;
    }
    if (value !== null && typeof value === 'object') {
      const entries = Object.keys(value as Record<string, unknown>)
        .filter(key => (value as Record<string, unknown>)[key] !== undefined)
        .sort()
        .map(key => `${JSON.stringify(key)}:${ModelBuilds.stableJson((value as Record<string, unknown>)[key])}`);
      return `{${entries.join(',')}}`;
    }
    return JSON.stringify(value) ?? 'null';
  }
}
