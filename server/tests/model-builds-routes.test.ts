import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import express, { type RouteApp } from './fixtures/express.ts';
import fs from 'fs';
import http from 'http';
import net from 'net';
import os from 'os';
import path from 'path';
import { EngineTurns, FluidCadServer, ScratchBuildRefusal, ScratchBuildStore } from '../src/fluidcad-server/index.ts';
import type { ScratchBuildOutcome, ScratchBuildRequest } from '../src/fluidcad-server/index.ts';
import { createModelBuildsRouter, ModelBuildQueue, ModelBuildQueueFull, type ModelBuildRequest } from '../src/routes/model-builds.ts';
import { ModelBuildAnswers, ModelBuildPaths } from '../src/routes/model-build-answers.ts';
import { createScratchBuildRouter } from '../src/routes/scratch-build.ts';
import { LocalSceneHost } from '../src/host/local-scene-host.ts';
import type { LoadModuleOptions, RenderOverlay, SceneHost } from '../src/host/scene-host.ts';
import { PackageProject } from './packages/package-project.ts';
import { createManager, getSceneManager } from '../../lib/dist/scene-manager.js';
import param from '../../lib/dist/core/param.js';
import part from '../../lib/dist/core/part.js';
import configurations from '../../lib/dist/core/configurations.js';

// The workspaces' build route (`docs/offscreen-models-plan.md`, WP 5.11b.2):
// `POST /api/model-builds` builds a project model or an installed
// package's part off screen — never text of the request's — in the workspaces'
// own store, one build at a time and behind the user's renders, and answers
// the outcome cut to what a workspace may read. First the route over a stubbed
// build (validation, refusals, the cut of the answer, the stores' ids);
// then the line and the engine's turns; then renders first over a server
// whose host is faked (a build that holds the lock, a build that holds the
// process); then values and rows over a host that evaluates with the test
// runner's copy of the engine (see tests/scratch-build-offscreen.test.ts for
// why); last the real engine over a project with an installed package.

async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const table = vi.spyOn(console, 'table').mockImplementation(() => {});
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    return await fn();
  } finally {
    log.mockRestore();
    table.mockRestore();
    warn.mockRestore();
  }
}

/** An express app with the workspaces' and the chat's build routes over one engine, listening on a free port. */
async function serve(
  engine: FluidCadServer,
  project: string,
  extra: (app: RouteApp) => void = () => {},
): Promise<{ base: string; port: number; server: http.Server; close: () => Promise<void> }> {
  const app = express();
  app.use(express.json({ limit: '50mb' }));
  extra(app);
  app.use('/api', createModelBuildsRouter(engine, project));
  app.use('/api', createScratchBuildRouter(engine, project));
  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    base: `http://127.0.0.1:${port}`,
    port,
    server,
    close: () => new Promise<void>(resolve => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}

async function call(base: string, route: string, body?: unknown): Promise<{ status: number; body: any }> {
  const res = body === undefined
    ? await fetch(`${base}${route}`)
    : await fetch(`${base}${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

async function until(condition: () => boolean, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) {
      throw new Error('timed out');
    }
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

/** Hold the process, as a kernel build does: nothing else runs, no socket is read. */
function holdTheProcess(ms: number): void {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // A synchronous build.
  }
}

/** Every field a scratch build's outcome has, a few a workspace must not be told among them. */
function rendered(file: string, extra: Partial<Exclude<ScratchBuildOutcome, { state: 'compile-error' }>> = {}): ScratchBuildOutcome {
  return {
    state: 'rendered',
    id: ScratchBuildStore.newId(),
    file,
    sceneKind: 'part',
    unit: 'mm',
    durationMs: 12,
    builtFrom: 'disk',
    configuration: 'Wide',
    sessionOverrides: 2,
    unusedParams: ['Nope'],
    solidCount: 1,
    bounds: { min: [0, 0, 0], max: [80, 30, 4] },
    volume: 9600,
    validation: { ok: true, checked: 1, findings: [], skipped: 0 },
    geometry: 'digest',
    params: [{ label: 'Width', kind: 'part', body: 'Plate', defaultValue: 40, currentValue: 80, controlType: 'number', configuredValue: 80 }],
    configurations: { active: 'Wide', names: ['Wide'], rows: { Wide: { Width: 80 } } },
    sceneFacts: ['sheetMetal'],
    exports: [{ exportName: 'plate', kind: 'part', name: 'Plate', rootId: 'root' }],
    ...extra,
  } as ScratchBuildOutcome;
}

describe('the model build route', () => {
  let project: string;
  let outside: string;
  let engine: FluidCadServer;
  let requests: ScratchBuildRequest[];
  let answer: (request: ScratchBuildRequest) => ScratchBuildOutcome | null;
  let served: Awaited<ReturnType<typeof serve>>;
  const post = (body: unknown) => call(served.base, '/api/model-builds', body);

  beforeAll(async () => {
    project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-model-builds-'))).replace(/\\/g, '/');
    outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-model-builds-outside-'))).replace(/\\/g, '/');
    fs.mkdirSync(path.join(project, 'parts'));
    fs.writeFileSync(path.join(project, 'parts', 'plate.part.js'), '// a model\n');
    fs.writeFileSync(path.join(outside, 'secret.part.js'), '// not this project\'s\n');
    fs.symlinkSync(path.join(outside, 'secret.part.js'), path.join(project, 'linked.part.js'));
    engine = new FluidCadServer(new LocalSceneHost());
    engine.scratchBuild = async (request) => {
      requests.push(request);
      return answer(request);
    };
    served = await serve(engine, project);
  });

  afterAll(async () => {
    await served.close();
    fs.rmSync(project, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  });

  beforeEach(() => {
    requests = [];
    answer = request => rendered(request.file);
  });

  it('hands the engine a workspace build: the workspaces\' store, reuse, the literals unless the session is asked for', async () => {
    const file = `${project}/parts/plate.part.js`;
    const queries = [{ provider: 'flat-patterns' }, { provider: '@acme/nest:sheets', args: { gap: 2 } }];
    expect((await post({ file: 'parts/plate.part.js', exportName: 'plate', params: { Width: 80 }, configuration: 'Wide', queries })).status).toBe(200);
    expect(requests[0]).toEqual({ file, store: 'workspace', reuse: true, base: 'literals', exportName: 'plate', params: { Width: 80 }, configuration: 'Wide', queries });
    expect((await post({ file, base: 'session' })).status).toBe(200);
    expect(requests[1]).toEqual({ file, store: 'workspace', reuse: true, base: 'session' });
  });

  it('answers the outcome a workspace may read: names for paths, no source locations, nothing else of the build', async () => {
    const { status, body } = await post({ file: 'parts/plate.part.js', exportName: 'plate' });
    expect(status).toBe(200);
    const sent = rendered(`${project}/parts/plate.part.js`) as Exclude<ScratchBuildOutcome, { state: 'compile-error' }>;
    expect(body).toEqual({
      state: 'rendered',
      id: expect.any(String),
      file: 'parts/plate.part.js',
      exportName: 'plate',
      kind: 'part',
      unit: 'mm',
      facts: ['sheetMetal'],
      complete: true,
      configuration: 'Wide',
      configurations: sent.configurations,
      params: sent.params,
      unusedParams: ['Nope'],
      exports: sent.exports,
      bounds: sent.bounds,
      solidCount: 1,
      durationMs: 12,
      errors: [],
      // The stub kept no fingerprint: the build read its own file, as far as the route knows.
      reads: ['parts/plate.part.js'],
    });

    answer = request => rendered(request.file, { breakpointHit: true, reused: true, sceneKind: 'assembly', instanceCount: 3 });
    expect((await post({ file: 'parts/plate.part.js' })).body).toMatchObject({ complete: false, reused: true, kind: 'assembly', instanceCount: 3, exportName: null });
  });

  it('cuts a failed build to each failed feature\'s row and message, at most 20 of 1,000 characters, paths named', async () => {
    answer = request => ({
      ...(rendered(request.file) as object),
      state: 'build-error',
      objectErrors: Array.from({ length: 25 }, (_, index) => ({
        index,
        id: `row-${index}`,
        name: `Extrude ${index + 1}`,
        uniqueKind: 'extrude',
        message: index === 0 ? `Cannot read ${project}/imports/a.step` : 'x'.repeat(5_000),
        sourceLocation: { filePath: request.file, line: 3, column: 1 },
      })),
    }) as ScratchBuildOutcome;
    const { status, body } = await post({ file: 'parts/plate.part.js' });
    expect(status).toBe(200);
    expect(body.state).toBe('build-error');
    expect(body.errors).toHaveLength(20);
    expect(body.errors[0]).toEqual({ row: 'Extrude 1', message: 'Cannot read imports/a.step' });
    expect(body.errors[1].message).toHaveLength(1_000);
    expect(JSON.stringify(body)).not.toContain(project);
    expect(JSON.stringify(body)).not.toContain('sourceLocation');
  });

  it('tells a compile error by its message alone: no code frame, no source location, paths named', async () => {
    const file = `${project}/parts/plate.part.js`;
    answer = () => ({
      state: 'compile-error',
      file,
      durationMs: 4,
      compileError: {
        message: [
          'Parse failure: Parse failed with 1 error:',
          'Unexpected token',
          `1: import { part } from 'fluidcad/core';`,
          `2: export const SECRET_TEXT = part('A', () => {`,
          '3:   const x = ;',
          '               ^',
          `At file: virtual:live-render:${file}:3:12`,
          `  > 4 | const y = 'BABEL_FRAME';`,
          '      |           ^',
          `    5 │ const z = 'ESBUILD_FRAME';`,
          `        ╵ ^`,
          `  const w = 'UNNUMBERED_SOURCE';`,
          '            ^^^',
          `body failed at file:///somewhere/virtual:live-render:${file}`,
        ].join('\n'),
        filePath: file,
        sourceLocation: { filePath: file, line: 3, column: 12 },
      },
    });
    const { status, body } = await post({ file: 'parts/plate.part.js', exportName: 'plate' });
    expect(status).toBe(200);
    expect(body).toEqual({
      state: 'compile-error',
      file: 'parts/plate.part.js',
      exportName: 'plate',
      durationMs: 4,
      message: 'Parse failure: Parse failed with 1 error:\nUnexpected token\nAt file: parts/plate.part.js:3:12\nbody failed at parts/plate.part.js',
    });
  });

  it('refuses a body with `source`, a field it does not know, or a malformed field, before any build', async () => {
    for (const body of [
      [],
      {},
      { file: '' },
      { file: 7 },
      { file: 'parts/plate.part.js', source: '' },
      { file: 'parts/plate.part.js', source: 'export const plate = 1' },
      { file: 'parts/plate.part.js', reuse: false },
      { file: 'parts/plate.part.js', store: 'scratch' },
      { file: 'parts/plate.part.js', exportName: '' },
      { file: 'parts/plate.part.js', exportName: 3 },
      { file: 'parts/plate.part.js', configuration: ['Wide'] },
      { file: 'parts/plate.part.js', base: 'disk' },
      { file: 'parts/plate.part.js', params: [] },
      { file: 'parts/plate.part.js', params: { Width: { nested: 1 } } },
      { file: 'parts/plate.part.js', queries: 'flat-patterns' },
      { file: 'parts/plate.part.js', queries: [{ provider: '' }] },
      { file: 'parts/plate.part.js', queries: [{ provider: 'flat-patterns', source: 'x' }] },
      { file: 'parts/plate.part.js', queries: [{ provider: 'flat-patterns', args: { blob: 'x'.repeat(4_100) } }] },
      { file: 'parts/plate.part.js', queries: Array.from({ length: 9 }, () => ({ provider: 'flat-patterns' })) },
    ]) {
      const { status, body: answered } = await post(body);
      expect(status, JSON.stringify(body).slice(0, 80)).toBe(400);
      expect(typeof answered.error).toBe('string');
    }
    expect((await post({ file: 'parts/plate.part.js', source: 'x' })).body.error).toContain('no `source`');
    // Eight queries are allowed.
    expect((await post({ file: 'parts/plate.part.js', queries: Array.from({ length: 8 }, () => ({ provider: 'flat-patterns' })) })).status).toBe(200);
    expect(requests).toHaveLength(1);
  });

  it('refuses a file outside the project and every installed package, and one that is no model', async () => {
    for (const file of [`${outside}/secret.part.js`, '../escape.part.js', `${project}/../x.part.js`, 'linked.part.js', '/etc/passwd']) {
      const { status, body } = await post({ file });
      expect(status, file).toBe(403);
      expect(body.error).not.toContain(project);
    }
    for (const file of ['project.params.js', 'gear.feature.js', 'helper.js', 'fluidcad.json']) {
      expect((await post({ file })).status, file).toBe(422);
    }
    // A package's spelling no installed package offers.
    expect((await post({ file: '@acme/kit/parts/spacer.part.js' })).status).toBe(404);
    expect(requests).toEqual([]);
  });

  it('maps a refusal to its status with the names to choose from, no engine to 503, a thrown error to 500', async () => {
    answer = request => {
      throw new ScratchBuildRefusal(422, `${request.file} has no part or assembly exported as 'washer'. It exports 'plate'.`, { exports: ['plate'] });
    };
    expect(await post({ file: 'parts/plate.part.js', exportName: 'washer' })).toEqual({
      status: 422,
      body: { error: `parts/plate.part.js has no part or assembly exported as 'washer'. It exports 'plate'.`, exports: ['plate'] },
    });
    answer = () => {
      throw new ScratchBuildRefusal(422, `Unknown configuration 'Huge'. Declared: 'Wide' (and Default).`, { configurations: ['Wide'] });
    };
    expect(await post({ file: 'parts/plate.part.js', configuration: 'Huge' })).toEqual({
      status: 422,
      body: { error: `Unknown configuration 'Huge'. Declared: 'Wide' (and Default).`, configurations: ['Wide'] },
    });
    answer = request => {
      throw new ScratchBuildRefusal(404, `${request.file} cannot be read, and no candidate source was given.`);
    };
    expect((await post({ file: 'parts/gone.part.js' })).status).toBe(404);
    answer = () => {
      throw new ScratchBuildRefusal(501, 'This host cannot build a candidate: it evaluates only the text it holds.');
    };
    expect((await post({ file: 'parts/plate.part.js' })).status).toBe(501);
    answer = () => null;
    expect((await post({ file: 'parts/plate.part.js' })).status).toBe(503);
    answer = () => {
      throw new Error(`kernel said no in ${project}/parts/plate.part.js`);
    };
    expect(await post({ file: 'parts/plate.part.js' })).toEqual({ status: 500, body: { error: 'kernel said no in parts/plate.part.js' } });
  });

  it('serves meshes and answers of the workspaces\' store only: a chat build\'s id is a 404 here, and a workspace\'s on the chat\'s route', async () => {
    const meshes = (id: string) => ({ id, file: `${project}/parts/plate.part.js`, sceneKind: 'part' as const, unit: 'mm' as const, objects: [{ id: 'row', sceneShapes: [] }] });
    const workspaceId = ScratchBuildStore.newId();
    const chatId = ScratchBuildStore.newId();
    engine.workspaceBuilds.put(meshes(workspaceId), undefined, [
      { provider: 'flat-patterns', value: [{ partName: 'Tray' }] },
      { provider: 'broken', error: `failed reading ${project}/parts/plate.part.js`, name: 'Error' },
    ]);
    engine.scratchBuilds.put(meshes(chatId), undefined, [{ provider: 'flat-patterns', value: [] }]);

    expect(await call(served.base, `/api/model-builds/${workspaceId}/meshes`)).toEqual({ status: 200, body: meshes(workspaceId) });
    expect(await call(served.base, `/api/model-builds/${workspaceId}/answers`)).toEqual({
      status: 200,
      body: { answers: [{ provider: 'flat-patterns', value: [{ partName: 'Tray' }] }, { provider: 'broken', error: 'failed reading parts/plate.part.js', name: 'Error' }] },
    });
    expect((await call(served.base, `/api/model-builds/${chatId}/meshes`)).status).toBe(404);
    expect((await call(served.base, `/api/model-builds/${chatId}/answers`)).status).toBe(404);
    expect((await call(served.base, `/api/scratch-build/${workspaceId}/meshes`)).status).toBe(404);
    expect((await call(served.base, `/api/scratch-build/${chatId}/meshes`)).status).toBe(200);
    for (const id of [ScratchBuildStore.newId(), 'not-an-id', encodeURIComponent('../../etc/passwd')]) {
      expect((await call(served.base, `/api/model-builds/${id}/meshes`)).status).toBe(404);
      expect((await call(served.base, `/api/model-builds/${id}/answers`)).status).toBe(404);
    }
  });

  it('drops a waiting build whose page stopped waiting', async () => {
    let release = () => {};
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    answer = request => rendered(request.file);
    const original = engine.scratchBuild;
    engine.scratchBuild = async (request) => {
      requests.push(request);
      if (requests.length === 1) {
        await gate;
      }
      return answer(request);
    };
    try {
      const first = post({ file: 'parts/plate.part.js', params: { Width: 1 } });
      await until(() => requests.length === 1);
      const abandoned = new AbortController();
      const second = fetch(`${served.base}/api/model-builds`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ file: 'parts/plate.part.js', params: { Width: 2 } }),
        signal: abandoned.signal,
      }).catch(error => error);
      await new Promise(resolve => setTimeout(resolve, 50));
      abandoned.abort();
      await second;
      await new Promise(resolve => setTimeout(resolve, 50));
      release();
      expect((await first).status).toBe(200);
      const third = await post({ file: 'parts/plate.part.js', params: { Width: 3 } });
      expect(third.status).toBe(200);
      expect(requests.map(request => request.params)).toEqual([{ Width: 1 }, { Width: 3 }]);
    } finally {
      engine.scratchBuild = original;
    }
  });
});

describe('the model build line and the engine\'s turns', () => {
  /** An engine whose builds are held until released, one by one. */
  function heldEngine() {
    const turns = new EngineTurns();
    const started: ModelBuildRequest[] = [];
    const releases: (() => void)[] = [];
    const engine = {
      engineTurns: turns,
      scratchBuild: (request: ModelBuildRequest) => {
        const done = turns.taskQueued();
        started.push(request);
        return new Promise<ScratchBuildOutcome | null>((resolve) => {
          releases.push(() => {
            done();
            resolve(rendered(request.file));
          });
        });
      },
    } as unknown as Pick<FluidCadServer, 'scratchBuild' | 'engineTurns'>;
    return { turns, started, releases, engine };
  }
  const request = (n: number): ModelBuildRequest => ({ file: `/ws/m${n}.part.js`, store: 'workspace', reuse: true, base: 'literals' });

  it('lets one build at a time near the engine, in the order asked', async () => {
    const { started, releases, engine } = heldEngine();
    const queue = new ModelBuildQueue(engine);
    const answered: number[] = [];
    const runs = [1, 2, 3].map(n => queue.run(request(n)).then(() => answered.push(n)));
    await until(() => started.length === 1);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(started.map(r => r.file)).toEqual(['/ws/m1.part.js']);
    releases[0]();
    await until(() => started.length === 2);
    releases[1]();
    await until(() => started.length === 3);
    releases[2]();
    await Promise.all(runs);
    expect(answered).toEqual([1, 2, 3]);
    expect(queue.stats()).toEqual({ inLine: 0, started: false });
  });

  it('holds a build back while a render is asked for or anything holds the lock, and starts it once both are over', async () => {
    const { turns, started, releases, engine } = heldEngine();
    const queue = new ModelBuildQueue(engine);
    const render = turns.renderAsked();
    const scan = turns.taskQueued();
    const run = queue.run(request(1));
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(started).toEqual([]);
    render();
    render();
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(started).toEqual([]);
    expect(turns.stats()).toEqual({ renders: 0, tasks: 1, waiting: 1 });
    scan();
    await until(() => started.length === 1);
    releases[0]();
    await run;
    expect(turns.stats()).toEqual({ renders: 0, tasks: 0, waiting: 0 });
  });

  it('refuses a seventeenth waiting build, and drops a waiting one whose caller gave up', async () => {
    const { started, releases, engine } = heldEngine();
    const queue = new ModelBuildQueue(engine);
    const first = queue.run(request(0));
    await until(() => started.length === 1);
    const gaveUp = new AbortController();
    const waiting = [queue.run(request(1), gaveUp.signal).catch(error => error)];
    for (let n = 2; n <= ModelBuildQueue.MAX_WAITING; n++) {
      waiting.push(queue.run(request(n)));
    }
    await expect(queue.run(request(99))).rejects.toBeInstanceOf(ModelBuildQueueFull);
    gaveUp.abort(new Error('the page dropped it'));
    expect((await waiting[0]).message).toBe('the page dropped it');
    // Its place is free again.
    waiting.push(queue.run(request(17)));
    await expect(queue.run(request(98))).rejects.toBeInstanceOf(ModelBuildQueueFull);
    releases[0]();
    await first;
    for (let n = 1; n <= ModelBuildQueue.MAX_WAITING; n++) {
      await until(() => started.length === n + 1);
      releases[n]();
    }
    await Promise.all(waiting.slice(1));
    expect(started.map(r => r.file)).not.toContain('/ws/m1.part.js');
    expect(started).toHaveLength(ModelBuildQueue.MAX_WAITING + 1);
  });

  it('gives up a turn when the caller does, without starting', async () => {
    const turns = new EngineTurns();
    const busy = turns.taskQueued();
    const gaveUp = new AbortController();
    const start = vi.fn(async () => 'started');
    const turn = turns.takeTurn(start, gaveUp.signal).catch(error => error);
    await new Promise(resolve => setTimeout(resolve, 10));
    gaveUp.abort(new Error('gone'));
    expect((await turn).message).toBe('gone');
    busy();
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(start).not.toHaveBeenCalled();
    expect(turns.stats()).toEqual({ renders: 0, tasks: 0, waiting: 0 });
    // A release called twice counts once.
    const render = turns.renderAsked();
    render();
    render();
    expect(turns.free).toBe(true);
  });
});

/**
 * A host that "evaluates" a buffer with the runner's copy of the engine, as
 * tests/scratch-build-offscreen.test.ts's does: a module of two exported
 * parts, `model` (a `Tall` row, and every `param("label", n)` of the text it
 * was handed) and `other` (a `Depth`). It records each load — a render, or a
 * scratch build (the render overlay is set) — and lets a test hold a build:
 * on the lock (`gate`, a promise the build awaits) or the whole process
 * (`hold`, run synchronously after the gate).
 */
class FakeModelHost implements SceneHost {
  buffers = new Map<string, string>();
  overlay: RenderOverlay | null = null;
  runs: { part: string; values: Record<string, unknown> }[] = [];
  loads: string[] = [];
  builds = 0;
  gate: Promise<void> | null = null;
  hold: (() => void) | null = null;

  async init(): Promise<void> {}

  private module(filePath: string): Record<string, any> {
    const file = filePath.replace('virtual:live-render:', '');
    const code = this.overlay?.code.get(file) ?? this.buffers.get(`virtual:live-render:${file}`) ?? '';
    (getSceneManager() ?? createManager('')).startScene();
    const runs = this.runs;
    return {
      model: part('Model', () => {
        configurations({ Tall: { Height: 90 } });
        const values: Record<string, unknown> = {};
        for (const m of code.matchAll(/param\("([^"]+)",\s*([\d.]+)\)/g)) {
          values[m[1]] = param(m[1], Number(m[2]));
        }
        runs.push({ part: 'Model', values });
      }),
      other: part('Other', () => {
        runs.push({ part: 'Other', values: { Depth: param('Depth', 5) } });
      }),
    };
  }

  private async noteLoad(): Promise<void> {
    if (!this.overlay) {
      this.loads.push('render');
      return;
    }
    this.builds++;
    this.loads.push(`build ${this.builds}`);
    const gate = this.gate;
    const hold = this.hold;
    this.gate = null;
    this.hold = null;
    if (gate) {
      await gate;
    }
    hold?.();
  }

  async loadModule(filePath: string, options: LoadModuleOptions = {}): Promise<Record<string, any>> {
    await this.noteLoad();
    const mod = this.module(filePath);
    options.onExports?.(Object.entries(mod));
    for (const definition of Object.values(mod)) {
      definition.materialize();
    }
    return mod;
  }

  async loadModuleRaw(filePath: string): Promise<Record<string, any>> {
    await this.noteLoad();
    return this.module(filePath);
  }

  setBuffer(id: string, code: string): void {
    this.buffers.set(id, code);
  }

  getBuffer(fileName: string): string | null {
    return this.buffers.get(`virtual:live-render:${fileName}`) ?? null;
  }

  invalidateModule(): void {}

  setRenderOverlay(overlay: RenderOverlay | null): void {
    this.overlay = overlay;
  }
}

/** A manager that renders nothing, so the fake host's builds and renders cost only what a test makes them cost. */
function fakeManager(): any {
  const manager: any = {
    currentScene: null as unknown,
    currentFile: '',
    startScene() {
      manager.currentScene = { getRenderedObjects: () => [], getAllSceneObjects: () => [] };
      return manager.currentScene;
    },
    startAssemblyScene: () => manager.startScene(),
    setCurrentFile(file: string) {
      manager.currentFile = file;
    },
    renderScene() {},
    compare: (_previous: unknown, next: unknown) => next,
    getAssemblyData: () => null,
    disposeScene() {},
  };
  return manager;
}

describe('the user\'s renders before waiting model builds', () => {
  let project: string;
  let file: string;
  let host: FakeModelHost;
  let server: FluidCadServer;
  let served: Awaited<ReturnType<typeof serve>>;
  let edits = 0;
  let posted = 0;
  const SOURCE = 'const height = param("Height", 30)';
  /** Another text each time, so no render is deduplicated. */
  const nextSource = () => `${SOURCE}\n// edit ${++edits}`;
  const post = (body: Record<string, unknown>) => call(served.base, '/api/model-builds', { file: 'model.part.js', ...body });

  beforeEach(async () => {
    project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-model-builds-renders-'))).replace(/\\/g, '/');
    file = `${project}/model.part.js`;
    fs.writeFileSync(file, SOURCE);
    host = new FakeModelHost();
    server = new FluidCadServer(host);
    server.setSceneManager(fakeManager());
    await server.updateLiveCode(file, SOURCE);
    host.loads = [];
    posted = 0;
    served = await serve(server, project, (app) => {
      app.use('/api/model-builds', (req, _res, next) => {
        if (req.method === 'POST') {
          posted++;
        }
        next();
      });
      // The page's next render, as a request.
      app.get('/render', async (_req, res) => {
        await server.updateLiveCode(file, nextSource());
        res.json({ rendered: true });
      });
    });
  });

  afterEach(async () => {
    await served.close();
    fs.rmSync(project, { recursive: true, force: true });
  });

  it('runs a render asked for while two builds wait before the second build', async () => {
    let release = () => {};
    host.gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const answeredAt: Record<string, number> = {};
    const first = post({ params: { Height: 1 } });
    await until(() => host.loads.length === 1);
    const second = post({ params: { Height: 2 } }).then((answer) => {
      answeredAt.second = performance.now();
      return answer;
    });
    await until(() => posted === 2);
    const render = server.updateLiveCode(file, nextSource()).then(() => {
      answeredAt.render = performance.now();
    });
    release();
    await Promise.all([first, second, render]);
    expect(host.loads).toEqual(['build 1', 'render', 'build 2']);
    expect(answeredAt.render).toBeLessThan(answeredAt.second);
    expect((await second).body).toMatchObject({ state: 'rendered', file: 'model.part.js' });
    expect(server.engineTurns.stats()).toEqual({ renders: 0, tasks: 0, waiting: 0 });
  });

  it('reads a render the page asked for while a build held the whole process, and runs it before the next build', async () => {
    // The page's request reaches the socket while the build holds the
    // process: nothing reads it until the build ends. The next build must
    // not be handed over before it has been read.
    const socket = net.connect(served.port, '127.0.0.1');
    const accepted = new Promise<void>(resolve => served.server.once('connection', () => resolve()));
    await new Promise<void>(resolve => socket.once('connect', () => resolve()));
    await accepted;
    let reply = '';
    socket.on('data', (chunk) => {
      reply += chunk.toString();
    });
    let release = () => {};
    host.gate = new Promise<void>(resolve => {
      release = resolve;
    });
    host.hold = () => {
      socket.write('GET /render HTTP/1.1\r\nHost: test\r\nConnection: close\r\n\r\n');
      holdTheProcess(150);
    };
    const first = post({ params: { Height: 1 } });
    await until(() => host.loads.length === 1);
    const second = post({ params: { Height: 2 } });
    await until(() => posted === 2);
    // Let the build go from an I/O callback, as a real build ends (after
    // reading its file): in the loop's poll phase, whose round is over by
    // the time the build lets go of the process.
    fs.readFile(file, () => release());
    await Promise.all([first, second]);
    await until(() => reply.includes('"rendered":true'));
    socket.destroy();
    expect(host.loads).toEqual(['build 1', 'render', 'build 2']);
  });

  it('lets a build in at once when nothing is asked of the engine', async () => {
    const started = performance.now();
    expect((await post({})).status).toBe(200);
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(host.loads).toEqual(['build 1']);
  });
});

describe('a model build with values and a row', () => {
  let project: string;
  let file: string;
  let host: FakeModelHost;
  let server: FluidCadServer;
  let served: Awaited<ReturnType<typeof serve>>;
  const SOURCE = 'const height = param("Height", 30)\nconst width = param("Width", 40)';
  const post = (body: Record<string, unknown>) => call(served.base, '/api/model-builds', { file: 'model.part.js', ...body });
  const runOf = (name: string) => host.runs.filter(run => run.part === name).at(-1)?.values;

  beforeAll(async () => {
    project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-model-builds-values-'))).replace(/\\/g, '/');
    file = `${project}/model.part.js`;
    fs.writeFileSync(file, SOURCE);
    host = new FakeModelHost();
    server = new FluidCadServer(host);
    server.setSceneManager(fakeManager());
    await server.updateLiveCode(file, SOURCE);
    // The session shows `Tall` with `Height` at 45 on the Parameters panel.
    server.selectConfiguration(file, 'Tall');
    expect(server.setParam(file, 'Height', 45)).toBeNull();
    await server.updateLiveCode(file, SOURCE);
    served = await serve(server, project);
  });

  afterAll(async () => {
    await served.close();
    fs.rmSync(project, { recursive: true, force: true });
  });

  it('builds the file\'s literals with the values and row asked for, the session left as it is', async () => {
    const { status, body } = await post({ params: { Width: 12 }, configuration: 'Tall' });
    expect(status).toBe(200);
    expect(runOf('Model')).toEqual({ Height: 90, Width: 12 });
    expect(body).toMatchObject({ state: 'rendered', configuration: 'Tall', configurations: { active: 'Tall', names: ['Tall'] }, unusedParams: [] });
    expect(body.params.map((p: any) => [p.body, p.label, p.currentValue])).toEqual([['Model', 'Height', 90], ['Model', 'Width', 12], ['Other', 'Depth', 5]]);
    // The literals, not the session's override.
    expect((await post({})).body).toMatchObject({ configuration: 'Default' });
    expect(runOf('Model')).toEqual({ Height: 30, Width: 40 });
    // The session's own, when asked for.
    expect((await post({ base: 'session' })).body).toMatchObject({ configuration: 'Tall' });
    expect(runOf('Model')).toEqual({ Height: 45, Width: 40 });
    expect(server.getActiveConfiguration(file)).toBe('Tall');
    expect(server.getParamOverrides(file)).toEqual({ Height: 45 });
  });

  it('builds one export alone, and refuses a row it does not declare with the ones it does', async () => {
    const { body } = await post({ exportName: 'other', params: { Depth: 7, Height: 1 } });
    expect(body).toMatchObject({ exportName: 'other', unusedParams: ['Height'], exports: [{ exportName: 'other', kind: 'part', name: 'Other' }] });
    expect(runOf('Other')).toEqual({ Depth: 7 });
    expect(await post({ exportName: 'other', configuration: 'Tall' })).toEqual({
      status: 422,
      body: { error: `Unknown configuration 'Tall': the file declares no configurations() table (only Default).`, configurations: [] },
    });
    expect(await post({ exportName: 'washer' })).toMatchObject({ status: 422, body: { error: expect.stringContaining(`'washer'`), exports: ['model', 'other'] } });
    expect((await post({ exportName: 'washer' })).body.error).not.toContain(project);
  });

  it('answers a build of the same inputs from the workspaces\' store, and never from the chat\'s', async () => {
    const first = await post({ params: { Width: 21 } });
    const again = await post({ params: { Width: 21 } });
    expect(again.body).toMatchObject({ id: first.body.id, reused: true });
    const chat = await quietly(() => server.scratchBuild({ file, base: 'literals', params: { Width: 22 }, reuse: true })) as Exclude<ScratchBuildOutcome, { state: 'compile-error' }>;
    const workspace = await post({ params: { Width: 22 } });
    expect(workspace.body.reused).toBeUndefined();
    expect(workspace.body.id).not.toBe(chat.id);
  });
});

/** A part file with two exported parts: a 40 × 30 plate, `Thickness` thick, and a peg. */
const PARTS = [
  `import { cylinder, extrude, line, param, part, sketch, xAxis, yAxis } from 'fluidcad/core';`,
  `import { coincident, distance, horizontal, symmetric, vertical } from 'fluidcad/constraints';`,
  `export const plate = part('Plate', () => {`,
  `  const t = param('Thickness', 4);`,
  `  sketch('xy', () => {`,
  `    const b = line([-20, -15], [20, -15]);`,
  `    const r = line([20, -15], [20, 15]);`,
  `    const tp = line([20, 15], [-20, 15]);`,
  `    const l = line([-20, 15], [-20, -15]);`,
  `    coincident(b.end(), r.start());`,
  `    coincident(r.end(), tp.start());`,
  `    coincident(tp.end(), l.start());`,
  `    coincident(l.end(), b.start());`,
  `    horizontal(tp);`,
  `    vertical(l);`,
  `    symmetric(b.start(), b.end(), yAxis());`,
  `    symmetric(r.start(), r.end(), xAxis());`,
  `    distance(b.start(), b.end(), 40);`,
  `    distance(r.start(), r.end(), 30);`,
  `  });`,
  `  extrude(t);`,
  `});`,
  `export const peg = part('Peg', () => {`,
  `  const h = param('Height', 12);`,
  `  cylinder(3, h);`,
  `});`,
  ``,
].join('\n');

/** A sheet metal tray: a 100 × 60 tab, 2 thick, with two flanges. */
const TRAY = [
  `import { sketch, line, part, param } from 'fluidcad/core';`,
  `import { coincident, distance, fix, horizontal, vertical } from 'fluidcad/constraints';`,
  `import { sheetMetal, tab, flange } from 'fluidcad/sheet-metal';`,
  `export const tray = part('Tray', () => {`,
  `  const depth = param('Depth', 30);`,
  `  sheetMetal(2);`,
  `  const plate = sketch('xy', () => {`,
  `    const b = line([0, 0], [100, 0]);`,
  `    const r = line([100, 0], [100, 60]);`,
  `    const t = line([100, 60], [0, 60]);`,
  `    const l = line([0, 60], [0, 0]);`,
  `    coincident(b.end(), r.start());`,
  `    coincident(r.end(), t.start());`,
  `    coincident(t.end(), l.start());`,
  `    coincident(l.end(), b.start());`,
  `    horizontal(b);`,
  `    vertical(r);`,
  `    horizontal(t);`,
  `    vertical(l);`,
  `    fix(b.start(), [0, 0]);`,
  `    distance(b.start(), b.end(), 100);`,
  `    distance(r.start(), r.end(), 60);`,
  `  });`,
  `  const base = tab(plate);`,
  `  flange(depth, base.endEdges(3));`,
  `  flange(30, base.endEdges(1)).inset(25, 15);`,
  `});`,
  ``,
].join('\n');

/** A helper the next part takes its sizes from. */
const SIZES = `export const RADIUS = 4;\nexport const HEIGHT = 9;\n`;

/** A peg whose sizes come from {@link SIZES}. */
const SIZED_PEG = [
  `import { cylinder, part } from 'fluidcad/core';`,
  `import { RADIUS, HEIGHT } from './helpers/sizes.js';`,
  `export const peg = part('Sized peg', () => {`,
  `  cylinder(RADIUS, HEIGHT);`,
  `});`,
  ``,
].join('\n');

describe('model builds over a project and an installed package', () => {
  let project: PackageProject;
  let spacer: string;
  let host: LocalSceneHost;
  let server: FluidCadServer;
  let served: Awaited<ReturnType<typeof serve>>;
  const post = (body: unknown) => quietly(() => call(served.base, '/api/model-builds', body));

  beforeAll(async () => {
    project = new PackageProject('fluidcad-model-builds-package-');
    project.config(null);
    project.write('parts.part.js', PARTS);
    project.write('tray.part.js', TRAY);
    project.write('broken.part.js', `import { cylinder, part } from 'fluidcad/core';\nexport const a = part('A', () => {\n  const SECRET_SOURCE = ;\n  cylinder(5, 3);\n});\n`);
    project.write('helpers/sizes.js', SIZES);
    project.write('peg.part.js', SIZED_PEG);
    const { dir } = await project.install('@acme/kit', '0.2.0');
    spacer = `${dir}/parts/spacer.part.js`;
    host = new LocalSceneHost();
    server = new FluidCadServer(host);
    await quietly(() => server.init(project.root));
    const opened = await quietly(() => server.updateLiveCode(project.at('parts.part.js'), PARTS));
    expect(opened?.objectErrors).toEqual([]);
    served = await serve(server, project.root);
  });

  afterAll(async () => {
    await served?.close();
    await host?.server?.close();
    project?.dispose();
  });

  it('builds one export of a two-part file, and only that part', async () => {
    const { status, body } = await post({ file: 'parts.part.js', exportName: 'peg' });
    expect(status).toBe(200);
    expect(body).toMatchObject({
      state: 'rendered',
      file: 'parts.part.js',
      exportName: 'peg',
      kind: 'part',
      unit: 'mm',
      facts: [],
      complete: true,
      solidCount: 1,
      bounds: { min: [-3, -3, 0], max: [3, 3, 12] },
      exports: [{ exportName: 'peg', kind: 'part', name: 'Peg', rootId: expect.any(String) }],
    });
    const meshes = await call(served.base, `/api/model-builds/${body.id}/meshes`);
    expect(meshes.body.objects.filter((row: any) => !row.parentId).map((row: any) => row.name)).toEqual(['Peg']);
    // The model on screen is still the file's whole scene.
    expect(server.getCurrentFileName()).toBe(project.at('parts.part.js'));
    expect(server.getSceneSummary()?.objects.map(o => o.name)).toEqual(expect.arrayContaining(['Plate', 'Peg']));
  });

  it('asks the providers named while the scene exists, and serves their answers by id', async () => {
    const { body } = await post({ file: 'tray.part.js', exportName: 'tray', queries: [{ provider: 'flat-patterns' }, { provider: 'no-such-provider' }] });
    expect(body).toMatchObject({ state: 'rendered', facts: ['sheetMetal'] });
    const { status, body: answered } = await call(served.base, `/api/model-builds/${body.id}/answers`);
    expect(status).toBe(200);
    expect(answered.answers[0]).toMatchObject({ provider: 'flat-patterns', value: [expect.objectContaining({ partName: 'Tray' })] });
    expect(answered.answers[1]).toMatchObject({ provider: 'no-such-provider', name: 'UnknownProviderError' });
    // The same build again is the kept one.
    expect((await post({ file: 'tray.part.js', exportName: 'tray', queries: [{ provider: 'flat-patterns' }, { provider: 'no-such-provider' }] })).body).toMatchObject({ id: body.id, reused: true });
  });

  it('builds an installed package\'s part in the package\'s unit, by the catalog\'s spelling or its path', async () => {
    for (const file of ['@acme/kit/parts/spacer.part.js', spacer]) {
      const { status, body } = await post({ file, exportName: 'spacer' });
      expect(status, file).toBe(200);
      expect(body).toMatchObject({
        state: 'rendered',
        file: '@acme/kit@0.2.0/parts/spacer.part.js',
        unit: 'in',
        bounds: { min: [-0.25, -0.25, 0], max: [0.25, 0.25, 0.5] },
      });
      // (Its parameters go through the param registry, which under the test
      // runner is not the copy the project's engine writes: see the file's
      // comment. The values a package part is built with are the manual check's.)
      expect(JSON.stringify(body)).not.toContain(project.library);
    }
    expect((await post({ file: spacer })).body).toMatchObject({ state: 'rendered', exports: [{ exportName: 'spacer' }] });
    // Read-only: nothing of the package was written.
    expect(fs.statSync(spacer).mode & 0o222).toBe(0);
    // A file beside the library, but in no package of it.
    fs.writeFileSync(`${project.library}/stray.part.js`, '// not a package\n');
    expect((await post({ file: `${project.library}/stray.part.js` })).status).toBe(403);
    expect((await post({ file: `${project.library}/@acme/kit/0.2.0/helpers/sizes.js` })).status).toBe(422);
  });

  it('lists the project files a build read, a helper it imports among them, and no installed package\'s', async () => {
    const { status, body } = await post({ file: 'peg.part.js', exportName: 'peg' });
    expect(status).toBe(200);
    expect(body).toMatchObject({ state: 'rendered', bounds: { min: [-4, -4, 0], max: [4, 4, 9] } });
    // Its own file and the helper, by their project-relative paths, sorted; nothing absolute.
    expect(body.reads).toEqual(expect.arrayContaining(['helpers/sizes.js', 'peg.part.js']));
    expect(body.reads).toEqual([...body.reads].sort());
    expect(body.reads.every((name: string) => !name.startsWith('/') && !name.includes('..'))).toBe(true);
    // A kept build answers with the same list.
    expect((await post({ file: 'peg.part.js', exportName: 'peg' })).body).toMatchObject({ id: body.id, reused: true, reads: body.reads });
    // A part that imports nothing lists no helper.
    expect((await post({ file: 'parts.part.js', exportName: 'peg' })).body.reads).not.toContain('helpers/sizes.js');
    // An installed package's part: none of its files is the project's.
    const spacerBuild = await post({ file: '@acme/kit/parts/spacer.part.js', exportName: 'spacer' });
    expect(spacerBuild.body.reads.some((name: string) => name.includes('spacer') || name.includes('@acme'))).toBe(false);
  });

  it('tells a compile error without its source text', async () => {
    const { status, body } = await post({ file: 'broken.part.js' });
    expect(status).toBe(200);
    expect(body.state).toBe('compile-error');
    expect(body.message).toContain('broken.part.js');
    expect(body.message).not.toContain('SECRET_SOURCE');
    expect(body.message).not.toContain(project.root);
  });
});

describe('ModelBuildPaths and ModelBuildAnswers', () => {
  it('names project files relative and every other path under home by ~', () => {
    const home = os.homedir().replace(/\\/g, '/');
    const project = `${home}/models/ws`;
    expect(ModelBuildPaths.nameOf(`${project}/parts/a.part.js`, project)).toBe('parts/a.part.js');
    expect(ModelBuildPaths.relativize(`read ${project}/x.js and ${project} and ${home}/elsewhere/y.js`, project))
      .toBe('read x.js and . and ~/elsewhere/y.js');
    expect(ModelBuildPaths.relativize(`${project}x/z.js`, project)).toBe('~/models/wsx/z.js');
  });

  it('lists what a build read by the project\'s own files only: relative, once each, sorted, at most 500', async () => {
    const project = new PackageProject('fluidcad-model-builds-reads-');
    try {
      const ws = project.root;
      await project.install('@acme/kit', '0.2.0', { target: 'project' });
      await project.install('@acme/kit', '0.2.0');
      const read = [
        `${ws}/parts/b.part.js`,
        `${ws}/helpers/sizes.js`,
        `${ws}/parts/b.part.js`,
        `${ws}/node_modules/fluidcad/dist/core.js`,
        `${ws}/packages/@acme/kit/0.2.0/parts/spacer.part.js`,
        `${project.library}/@acme/kit/0.2.0/parts/spacer.part.js`,
        '/elsewhere/x.js',
        `${ws}x/sibling.js`,
      ];
      expect(ModelBuildAnswers.reads(read, ws)).toEqual(['helpers/sizes.js', 'parts/b.part.js']);
      expect(ModelBuildPaths.nameInProject(`${ws}/fluidcad.json`, ws)).toBe('fluidcad.json');
      expect(ModelBuildPaths.nameInProject(`${ws}/a.js`, '')).toBeNull();
      const many = Array.from({ length: 600 }, (_, i) => `${ws}/f${String(i).padStart(3, '0')}.js`);
      const listed = ModelBuildAnswers.reads(many, ws);
      expect(listed).toHaveLength(500);
      expect(listed[0]).toBe('f000.js');
    } finally {
      project.dispose();
    }
  });

  it('cuts a message to 1,000 characters and never answers an empty one', () => {
    expect(ModelBuildAnswers.message('y'.repeat(2_000), '/ws')).toHaveLength(1_000);
    expect(ModelBuildAnswers.message('3: const x = ;\n    ^', '/ws')).toBe('The build failed.');
  });
});
