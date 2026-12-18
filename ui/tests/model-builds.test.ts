// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ModelBuilds, type ModelBuild, type ModelBuildMeshes, type ModelPictureRenderer } from '../src/workspace/model-builds';

// The page's off-screen model builds for workspaces (docs/offscreen-models-plan.md,
// WP 5.11b.3), against a fake server: one request at a time for the page, a
// waiting build dropped, the named answers kept with the build, a query not
// named building again with it added, a build the server let go built again
// for its picture, and the picture drawn by one renderer that goes when no
// build is held.

const ID_1 = '11111111-1111-4111-8111-111111111111';
const ID_2 = '22222222-2222-4222-8222-222222222222';

/** What the route answers for a build that ran. */
function built(id: string, extra: Record<string, unknown> = {}) {
  return {
    state: 'rendered',
    id,
    file: 'parts/plate.part.js',
    exportName: null,
    kind: 'part',
    unit: 'mm',
    facts: ['sheetMetal'],
    complete: true,
    configuration: 'Wide',
    configurations: { active: 'Wide', names: ['Wide', 'Thick'], rows: { Wide: { Width: 80 }, Thick: { Thickness: 4 } } },
    params: [{ label: 'Length', kind: 'part', defaultValue: 40, currentValue: 55, controlType: 'auto', body: 'Plate' }],
    unusedParams: [],
    exports: [
      { exportName: 'plate', kind: 'part', name: 'Plate', rootId: 'part-plate' },
      { exportName: 'peg', kind: 'part', name: 'Peg', rootId: 'part-peg' },
    ],
    bounds: { min: [0, 0, 0], max: [80, 55, 2] },
    solidCount: 2,
    durationMs: 120,
    errors: [],
    ...extra,
  };
}

function meshes(id: string, extra: Partial<ModelBuildMeshes> = {}): ModelBuildMeshes {
  return {
    id,
    file: '/ws/parts/plate.part.js',
    sceneKind: 'part',
    unit: 'mm',
    objects: [{ id: 'part-plate', sceneShapes: [], ownShapes: [] }, { id: 'part-peg', sceneShapes: [], ownShapes: [] }] as unknown as ModelBuildMeshes['objects'],
    ...extra,
  };
}

function response(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

type Call = {
  url: string;
  method: string;
  body: any;
  signal: AbortSignal | undefined;
  aborted: boolean;
  respond(status: number, body: unknown): void;
};

/**
 * A server that answers what `auto` answers at once, and holds every other
 * request until the test answers it; an aborted request rejects as fetch
 * does.
 */
function server(auto: (call: Call) => [number, unknown] | undefined = () => undefined) {
  const calls: Call[] = [];
  const fetched = vi.fn((url: string, init: RequestInit = {}) => new Promise<Response>((resolve, reject) => {
    const call: Call = {
      url,
      method: init.method ?? 'GET',
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      signal: init.signal ?? undefined,
      aborted: false,
      respond: (status, body) => resolve(response(status, body)),
    };
    calls.push(call);
    init.signal?.addEventListener('abort', () => {
      call.aborted = true;
      reject(new DOMException('The user aborted a request.', 'AbortError'));
    });
    const answer = auto(call);
    if (answer) {
      call.respond(answer[0], answer[1]);
    }
  }));
  vi.stubGlobal('fetch', fetched);
  const posts = () => calls.filter(call => call.method === 'POST');
  return { calls, posts, fetched };
}

/** A renderer that draws nothing and says which entry was called. */
function renderers() {
  const made: (ModelPictureRenderer & Record<string, ReturnType<typeof vi.fn>>)[] = [];
  const factory = () => {
    const renderer = {
      render: vi.fn(() => 'data:image/png;base64,PART'),
      renderScene: vi.fn(() => 'data:image/png;base64,SCENE'),
      renderAssembly: vi.fn(() => 'data:image/png;base64,ASSEMBLY'),
      dispose: vi.fn(),
    };
    made.push(renderer as any);
    return renderer as unknown as ModelPictureRenderer;
  };
  return { made, factory };
}

const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await new Promise(resolve => setTimeout(resolve, 0));
  }
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ModelBuilds', () => {
  it('sends one build at a time for the page, the next only once the last answered, each as it was asked', async () => {
    const { posts } = server();
    const builds = new ModelBuilds();
    const first = builds.build({ file: 'parts/plate.part.js', exportName: 'plate', params: { Length: 55 }, configuration: 'Wide' });
    const second = builds.build({ file: '/ws/model.fluid.js', base: 'session', params: { Width: 3 } });
    const third = builds.build({ file: '@acme/parts/bracket.part.js' });
    await settle();
    // The handles are answered at once; only one request has left.
    expect([first.id, second.id, third.id]).toEqual([1, 2, 3]);
    expect(first.outcome).toBeNull();
    expect(posts()).toHaveLength(1);
    expect(posts()[0].url).toBe('api/model-builds');
    expect(posts()[0].body).toEqual({ file: 'parts/plate.part.js', exportName: 'plate', params: { Length: 55 }, configuration: 'Wide' });
    expect(builds.stats()).toMatchObject({ held: 3, waiting: 2, running: true });

    posts()[0].respond(200, built(ID_1));
    const outcome = await first.built;
    // The server's id is the page's: the holder never sees it.
    expect(outcome).toMatchObject({ state: 'rendered', file: 'parts/plate.part.js', configuration: 'Wide' });
    expect(outcome).not.toHaveProperty('id');
    expect(first.outcome).toBe(outcome);
    await settle();
    expect(posts()).toHaveLength(2);
    expect(posts()[1].body).toEqual({ file: '/ws/model.fluid.js', base: 'session', params: { Width: 3 } });

    posts()[1].respond(200, { state: 'compile-error', file: 'model.fluid.js', exportName: null, durationMs: 3, message: 'Unexpected token' });
    expect(await second.built).toEqual({ state: 'compile-error', file: 'model.fluid.js', exportName: null, durationMs: 3, message: 'Unexpected token' });
    await settle();
    expect(posts()).toHaveLength(3);
    posts()[2].respond(422, { error: 'No export "bracket": the exports are plate, peg.', exports: ['plate', 'peg'] });
    expect(await third.built).toEqual({ state: 'refused', status: 422, message: 'No export "bracket": the exports are plate, peg.', exports: ['plate', 'peg'] });
    expect(builds.stats()).toMatchObject({ waiting: 0, running: false });
  });

  it('drops a waiting build that is released or aborted, and aborts the request of the one running', async () => {
    const { posts } = server();
    const builds = new ModelBuilds();
    const running = builds.build({ file: 'a.part.js' });
    const released = builds.build({ file: 'b.part.js' });
    const abort = new AbortController();
    const aborted = builds.build({ file: 'c.part.js' }, { signal: abort.signal });
    const last = builds.build({ file: 'd.part.js' });
    await settle();
    expect(posts()).toHaveLength(1);

    builds.release(released);
    abort.abort();
    expect(await released.built).toEqual({ state: 'cancelled' });
    expect(await aborted.built).toEqual({ state: 'cancelled' });
    expect(released.released).toBe(true);
    expect(aborted.released).toBe(true);
    expect(builds.stats()).toMatchObject({ held: 2, waiting: 1 });

    // The build running: its request is aborted (the server drops it if it
    // still waits there), and the next goes at once.
    builds.release(running);
    expect(posts()[0].aborted).toBe(true);
    expect(await running.built).toEqual({ state: 'cancelled' });
    await settle();
    expect(posts().map(call => call.body.file)).toEqual(['a.part.js', 'd.part.js']);
    posts()[1].respond(200, built(ID_1, { file: 'd.part.js' }));
    expect((await last.built).state).toBe('rendered');

    // A signal aborted before the build is asked for never sends it.
    const gone = new AbortController();
    gone.abort();
    expect(await builds.build({ file: 'e.part.js' }, { signal: gone.signal }).built).toEqual({ state: 'cancelled' });
    expect(posts()).toHaveLength(2);
    // Released twice: nothing more happens.
    builds.release(running);
  });

  it('keeps the answers of the queries named with a build: asking one costs no request', async () => {
    const answers = [
      { provider: 'flat-patterns', args: { fixed: [{ face: 3 }], part: 'Plate' }, value: [{ bends: 2 }] },
      { provider: 'flat-patterns', value: [{ bends: 1 }] },
      { provider: 'nesting', args: { gap: 2 }, error: 'Unknown sheet "A0".', name: 'ProviderArgsError' },
      { provider: 'empty', value: null },
    ];
    const { calls, fetched } = server((call) => {
      if (call.method === 'POST') {
        return [200, built(ID_1)];
      }
      return call.url === `api/model-builds/${ID_1}/answers` ? [200, { answers }] : undefined;
    });
    const builds = new ModelBuilds();
    const queries = [
      { provider: 'flat-patterns', args: { part: 'Plate', fixed: [{ face: 3 }] } },
      { provider: 'flat-patterns' },
      { provider: 'nesting', args: { gap: 2 } },
      { provider: 'empty' },
    ];
    const build = builds.build({ file: 'parts/plate.part.js', queries });
    await build.built;
    expect(calls.map(call => `${call.method} ${call.url}`)).toEqual(['POST api/model-builds', `GET api/model-builds/${ID_1}/answers`]);
    expect(calls[0].body.queries).toEqual(queries);

    const asked = fetched.mock.calls.length;
    // The same arguments, their keys in another order.
    await expect(builds.query(build, 'flat-patterns', { fixed: [{ face: 3 }], part: 'Plate' })).resolves.toEqual([{ bends: 2 }]);
    await expect(builds.query(build, 'flat-patterns')).resolves.toEqual([{ bends: 1 }]);
    await expect(builds.query(build, 'empty')).resolves.toBeNull();
    // A provider's refusal is that query's answer: it rejects with the provider's name and message.
    const refused = await builds.query(build, 'nesting', { gap: 2 }).catch((error: Error) => error);
    expect(refused).toBeInstanceOf(Error);
    expect((refused as Error).name).toBe('ProviderArgsError');
    expect((refused as Error).message).toBe('Unknown sheet "A0".');
    expect(fetched.mock.calls.length).toBe(asked);

    expect(await builds.parameters(build)).toEqual({
      unit: 'mm',
      configuration: 'Wide',
      configurations: built(ID_1).configurations,
      params: built(ID_1).params,
    });
    expect(fetched.mock.calls.length).toBe(asked);
  });

  it('builds again with a query that was not named, once for every caller that asks it, and keeps its answer', async () => {
    let builtCount = 0;
    const { calls, posts } = server((call) => {
      if (call.method === 'POST') {
        builtCount += 1;
        return [200, built(builtCount === 1 ? ID_1 : ID_2)];
      }
      if (call.url === `api/model-builds/${ID_1}/answers`) {
        return [200, { answers: [{ provider: 'flat-patterns', value: [{ bends: 1 }] }] }];
      }
      if (call.url === `api/model-builds/${ID_2}/answers`) {
        return [200, { answers: [{ provider: 'flat-patterns', value: [{ bends: 1 }] }, { provider: 'bend-table', args: { k: 0.4 }, value: { rows: 3 } }] }];
      }
      return undefined;
    });
    const builds = new ModelBuilds();
    const build = builds.build({ file: 'parts/plate.part.js', exportName: 'plate', params: { Length: 55 }, queries: [{ provider: 'flat-patterns' }] });
    const outcome = await build.built;

    const [one, two] = await Promise.all([
      builds.query(build, 'bend-table', { k: 0.4 }),
      builds.query(build, 'bend-table', { k: 0.4 }),
    ]);
    expect(one).toEqual({ rows: 3 });
    expect(two).toEqual({ rows: 3 });
    expect(posts()).toHaveLength(2);
    // The same model, with the query added to those it was asked.
    expect(posts()[1].body).toEqual({
      file: 'parts/plate.part.js',
      exportName: 'plate',
      params: { Length: 55 },
      queries: [{ provider: 'flat-patterns' }, { provider: 'bend-table', args: { k: 0.4 } }],
    });
    // Asked again: kept.
    const before = calls.length;
    await expect(builds.query(build, 'bend-table', { k: 0.4 })).resolves.toEqual({ rows: 3 });
    await expect(builds.query(build, 'flat-patterns')).resolves.toEqual([{ bends: 1 }]);
    expect(calls.length).toBe(before);
    // Nothing of it is told the holder: the outcome is the one it had.
    expect(build.outcome).toBe(outcome);
  });

  it('keeps at most eight queries when one more is added: the oldest goes', async () => {
    const named = Array.from({ length: 8 }, (_, i) => ({ provider: `p${i}` }));
    const { posts } = server((call) => {
      if (call.method === 'POST') {
        return [200, built(posts().length === 1 ? ID_1 : ID_2)];
      }
      return [200, { answers: call.url.includes(ID_2) ? [{ provider: 'extra', value: 1 }] : named.map(query => ({ ...query, value: 0 })) }];
    });
    const builds = new ModelBuilds();
    const build = builds.build({ file: 'a.part.js', queries: named });
    await build.built;
    await expect(builds.query(build, 'extra')).resolves.toBe(1);
    expect(posts()[1].body.queries.map((query: { provider: string }) => query.provider)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'extra']);
    // What was answered before stays on the page.
    await expect(builds.query(build, 'p0')).resolves.toBe(0);
  });

  it('draws a picture from the build\'s meshes, fetched once and kept, with one renderer for every build', async () => {
    const { calls } = server((call) => {
      if (call.method === 'POST') {
        return [200, built(call.body.file === 'asm.assembly.js' ? ID_2 : ID_1, call.body.file === 'asm.assembly.js' ? { kind: 'assembly', exports: [] } : {})];
      }
      if (call.url === `api/model-builds/${ID_1}/meshes`) {
        return [200, meshes(ID_1)];
      }
      if (call.url === `api/model-builds/${ID_2}/meshes`) {
        return [200, meshes(ID_2, { sceneKind: 'assembly', assembly: { instances: [], mates: [], connectors: [] } })];
      }
      return undefined;
    });
    const { made, factory } = renderers();
    const builds = new ModelBuilds({ renderer: factory });
    const whole = builds.build({ file: 'parts/plate.part.js' });
    const assembly = builds.build({ file: 'asm.assembly.js' });

    // Asked before the build answered: it waits for it. Defaults: 512 a side, iso-ftr.
    await expect(builds.picture(whole)).resolves.toBe('data:image/png;base64,SCENE');
    expect(made).toHaveLength(1);
    expect(made[0].renderScene).toHaveBeenCalledWith(meshes(ID_1).objects, { width: 512, height: 512, view: 'iso-ftr' });

    // One export of a whole-file build: its subtree, by its root row.
    await expect(builds.picture(whole, { width: 300, height: 200, view: 'top', exportName: 'peg' })).resolves.toBe('data:image/png;base64,PART');
    expect(made[0].render).toHaveBeenCalledWith(meshes(ID_1).objects, 'part-peg', { width: 300, height: 200, view: 'top' });
    await expect(builds.picture(whole, { exportName: 'washer' })).rejects.toThrow('This build has no export "washer". Its exports are: plate, peg.');

    // An assembly, posed by its instances.
    await expect(builds.picture(assembly, { width: 64, height: 64 })).resolves.toBe('data:image/png;base64,ASSEMBLY');
    expect(made[0].renderAssembly).toHaveBeenCalledWith(meshes(ID_2).objects, [], [], [], { width: 64, height: 64, view: 'iso-ftr' });

    // The meshes were fetched once a build, and one renderer drew it all.
    expect(calls.filter(call => call.url.endsWith('/meshes'))).toHaveLength(2);
    expect(made).toHaveLength(1);
    expect(builds.stats()).toMatchObject({ keptMeshes: 2, renderer: true });

    // Sizes out of range, a view that has no name: refused before anything is drawn.
    await expect(builds.picture(whole, { width: 15 })).rejects.toThrow(RangeError);
    await expect(builds.picture(whole, { height: 2049 })).rejects.toThrow('from 16 to 2048');
    await expect(builds.picture(whole, { width: 100.5 })).rejects.toThrow(RangeError);
    await expect(builds.picture(whole, { view: 'diagonal' as never })).rejects.toThrow('"diagonal" is not a named view');

    // The last build released takes the renderer with it; the next picture makes another.
    builds.release(whole);
    expect(made[0].dispose).not.toHaveBeenCalled();
    builds.release(assembly);
    expect(made[0].dispose).toHaveBeenCalledTimes(1);
    expect(builds.stats()).toMatchObject({ held: 0, keptMeshes: 0, renderer: false });
    await expect(builds.picture(whole)).rejects.toThrow('This model build was released');
  });

  it('draws the export a one-export build was asked for by its root row', async () => {
    server((call) => {
      if (call.method === 'POST') {
        return [200, built(ID_1, { exportName: 'plate', exports: [{ exportName: 'plate', kind: 'part', name: 'Plate', rootId: 'part-plate' }] })];
      }
      return call.url.endsWith('/meshes') ? [200, meshes(ID_1)] : undefined;
    });
    const { made, factory } = renderers();
    const builds = new ModelBuilds({ renderer: factory });
    const build = builds.build({ file: 'parts/plate.part.js', exportName: 'plate' });
    await builds.picture(build, { width: 128, height: 96 });
    expect(made[0].render).toHaveBeenCalledWith(meshes(ID_1).objects, 'part-plate', { width: 128, height: 96, view: 'iso-ftr' });
  });

  it('draws a picture about some of the build\'s shapes, by its own ids, and answers none when the renderer has nothing to frame', async () => {
    server((call) => {
      if (call.method === 'POST') {
        return [200, built(ID_2, { kind: 'assembly', exports: [] })];
      }
      return call.url.endsWith('/meshes') ? [200, meshes(ID_2, { sceneKind: 'assembly', assembly: { instances: [], mates: [], connectors: [] } })] : undefined;
    });
    const { made, factory } = renderers();
    const builds = new ModelBuilds({ renderer: factory });
    const assembly = builds.build({ file: 'asm.assembly.js' });
    await builds.picture(assembly, { width: 64, height: 64, focus: ['inst-1'], fitTo: { shapes: ['inst-1'], margin: 1.5 } });
    await builds.picture(assembly, { hide: ['s-2'] });
    expect(made[0].renderAssembly.mock.calls.map(call => call[4])).toEqual([
      { width: 64, height: 64, view: 'iso-ftr', hide: undefined, focus: ['inst-1'], fitTo: { shapes: ['inst-1'], margin: 1.5 } },
      { width: 512, height: 512, view: 'iso-ftr', hide: ['s-2'], focus: undefined, fitTo: undefined },
    ]);
    // Nothing to frame: no picture, as for a build that drew nothing.
    made[0].renderAssembly.mockReturnValueOnce(null);
    await expect(builds.picture(assembly, { fitTo: { shapes: ['gone'] } })).resolves.toBeNull();
    // Hide and focus together: refused before anything is drawn.
    await expect(builds.picture(assembly, { hide: ['a'], focus: ['b'] })).rejects.toThrow('not both');
    expect(made[0].renderAssembly).toHaveBeenCalledTimes(3);
  });

  it('builds again, once, for the picture of a build the server let go, and says nothing of it', async () => {
    let posted = 0;
    const { calls } = server((call) => {
      if (call.method === 'POST') {
        posted += 1;
        return [200, built(posted === 1 ? ID_1 : ID_2, posted === 1 ? {} : { reused: true, durationMs: 1 })];
      }
      if (call.url === `api/model-builds/${ID_1}/meshes`) {
        return [404, { error: 'No such model build' }];
      }
      if (call.url === `api/model-builds/${ID_2}/meshes`) {
        return [200, meshes(ID_2)];
      }
      return undefined;
    });
    const { made, factory } = renderers();
    const builds = new ModelBuilds({ renderer: factory });
    const build = builds.build({ file: 'parts/plate.part.js', params: { Length: 55 } });
    const outcome = await build.built;

    const [one, two] = await Promise.all([builds.picture(build), builds.picture(build, { width: 64, height: 64 })]);
    expect(one).toBe('data:image/png;base64,SCENE');
    expect(two).toBe('data:image/png;base64,SCENE');
    expect(calls.map(call => `${call.method} ${call.url}`)).toEqual([
      'POST api/model-builds',
      // One fetch for both pictures, which finds the build gone.
      `GET api/model-builds/${ID_1}/meshes`,
      // Built again with the same inputs, and its meshes read in the same turn.
      'POST api/model-builds',
      `GET api/model-builds/${ID_2}/meshes`,
    ]);
    expect(calls[2].body).toEqual(calls[0].body);
    expect(made[0].renderScene).toHaveBeenCalledTimes(2);
    expect(build.outcome).toBe(outcome);

    // The next picture draws the meshes kept, with no request.
    const before = calls.length;
    await builds.picture(build);
    expect(calls.length).toBe(before);
  });

  it('answers no picture, parameters or answer for a build that did not evaluate, and a refusal for a lost server', async () => {
    server((call) => {
      if (call.body?.file === 'broken.part.js') {
        return [200, { state: 'compile-error', file: 'broken.part.js', exportName: null, durationMs: 1, message: 'Unexpected token' }];
      }
      return undefined;
    });
    const { made, factory } = renderers();
    const builds = new ModelBuilds({ renderer: factory });
    const broken = builds.build({ file: 'broken.part.js' });
    await expect(builds.picture(broken)).resolves.toBeNull();
    await expect(builds.parameters(broken)).resolves.toBeNull();
    await expect(builds.query(broken, 'flat-patterns')).resolves.toBeNull();
    expect(made).toHaveLength(0);

    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }));
    expect(await builds.build({ file: 'a.part.js' }).built).toEqual({ state: 'refused', status: 0, message: 'Failed to fetch' });
  });

  it('tells the holder of a build when its own file changes, by either name, until it is released', async () => {
    server(call => (call.method === 'POST' ? [200, built(ID_1, { file: call.body.file.replace('/ws/', '') })] : undefined));
    const builds = new ModelBuilds();
    const told: number[] = [];
    const onChanged = (build: ModelBuild) => told.push(build.id);
    const relative = builds.build({ file: './parts/plate.part.js' }, { onChanged });
    const absolute = builds.build({ file: '/ws/model.fluid.js', base: 'session' }, { onChanged });
    const other = builds.build({ file: 'parts/peg.part.js' }, { onChanged });
    await Promise.all([relative.built, absolute.built, other.built]);

    builds.fileChanged('parts/plate.part.js', '/ws/parts/plate.part.js');
    expect(told).toEqual([relative.id]);
    builds.fileChanged('model.fluid.js', '/ws/model.fluid.js');
    expect(told).toEqual([relative.id, absolute.id]);
    builds.fileChanged('parts/other.part.js', '/ws/parts/other.part.js');
    expect(told).toHaveLength(2);

    builds.release(relative);
    builds.fileChanged('parts/plate.part.js', '/ws/parts/plate.part.js');
    expect(told).toHaveLength(2);
  });

  it('tells the holder when a project file the build read changes, a helper it imports, and keeps that list from the holder', async () => {
    let posted = 0;
    server((call) => {
      if (call.method !== 'POST') {
        return [200, { answers: [{ provider: 'flat-patterns', value: [] }] }];
      }
      posted += 1;
      if (call.body.file === 'parts/plate.part.js') {
        // Built again with a query added: the newest build read another helper.
        const reads = posted === 1 ? ['fluidcad.json', 'helpers/sizes.js', 'parts/plate.part.js'] : ['helpers/holes.js', 'parts/plate.part.js'];
        return [200, built(posted === 1 ? ID_1 : ID_2, { reads })];
      }
      return [200, built(ID_2, { file: 'parts/peg.part.js', reads: ['parts/peg.part.js'] })];
    });
    const builds = new ModelBuilds();
    const told: number[] = [];
    const onChanged = (build: ModelBuild) => told.push(build.id);
    const plate = builds.build({ file: 'parts/plate.part.js' }, { onChanged });
    const peg = builds.build({ file: 'parts/peg.part.js' }, { onChanged });
    const outcome = await plate.built;
    await peg.built;
    // The list is the page's: the holder's outcome has none.
    expect(outcome).not.toHaveProperty('reads');

    builds.fileChanged('helpers/sizes.js', '/ws/helpers/sizes.js');
    expect(told).toEqual([plate.id]);
    builds.fileChanged('fluidcad.json', '/ws/fluidcad.json');
    expect(told).toEqual([plate.id, plate.id]);
    // A file neither read: nobody is told.
    builds.fileChanged('helpers/other.js', '/ws/helpers/other.js');
    expect(told).toHaveLength(2);

    // A build again (a query it was not asked) reads what its newest build read.
    await expect(builds.query(plate, 'flat-patterns')).resolves.toEqual([]);
    builds.fileChanged('helpers/holes.js', '/ws/helpers/holes.js');
    expect(told).toEqual([plate.id, plate.id, plate.id]);
    builds.fileChanged('helpers/sizes.js', '/ws/helpers/sizes.js');
    expect(told).toHaveLength(3);

    // Released: told nothing more.
    builds.release(plate);
    builds.fileChanged('helpers/holes.js', '/ws/helpers/holes.js');
    expect(told).toHaveLength(3);
  });
});
