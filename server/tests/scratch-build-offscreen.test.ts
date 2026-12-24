import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { FluidCadServer, ScratchBuildQueries, ScratchBuildRefusal, ScratchBuildStore } from '../src/fluidcad-server/index.ts';
import type { ScratchBuildMeshes, ScratchBuildOutcome, ScratchBuildRequest } from '../src/fluidcad-server/index.ts';
import { projectHost, type ProjectSceneHost } from './fixtures/project-host.ts';
import type { LoadModuleOptions, RenderOverlay, SceneHost } from '../src/host/scene-host.ts';
import { createManager, getSceneManager } from '../../lib/dist/scene-manager.js';
import { getParamRegistry } from '../../lib/dist/index.js';
import param from '../../lib/dist/core/param.js';
import part from '../../lib/dist/core/part.js';
import configurations from '../../lib/dist/core/configurations.js';
import { defineProvider } from '../../lib/dist/sdk/provider.js';
import { Providers } from '../../lib/dist/sdk/provider-registry.js';

// The scratch build as workspaces build off-screen models
// (`docs/offscreen-models-plan.md`, WP 5.11b.1): one export of a file, a row
// and a base of the request's, the parameters, rows, scene facts and exports
// in the facts, the providers' answers asked before the scene is freed, and
// a store of the workspaces' own. Over a real project and engine first: rows,
// exports, scene facts, provider answers and the live session are the
// kernel's. The engine a project loads there is Node's own copy of the
// library while this file's imports are the test runner's, so what goes
// through the param registry (overrides, rows, the parameters a build
// reports) is tested further down against a host that evaluates with the
// runner's copy, as tests/scratch-build.test.ts does.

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

type Built = Exclude<ScratchBuildOutcome, { state: 'compile-error' }>;

/** A provider's answer as two scenes give it: the folded solid's id is each scene's own. */
const withoutShapeIds = (value: unknown) => JSON.parse(JSON.stringify(value, (key, inner) => (key === 'shapeId' ? undefined : inner)));

describe('an off-screen build over a project', () => {
  let root: string;
  let parts: string;
  let tray: string;
  let host: ProjectSceneHost;
  let server: FluidCadServer;
  let unregister: () => void;

  const built = async (request: Omit<ScratchBuildRequest, 'file'> & { file?: string }): Promise<Built> => {
    const outcome = await quietly(() => server.scratchBuild({ file: parts, ...request })) as ScratchBuildOutcome;
    if (outcome.state === 'compile-error') {
      throw new Error(`did not evaluate: ${outcome.compileError.message}`);
    }
    return outcome;
  };
  /** Everything an off-screen build must leave as it found it. */
  const live = () => ({
    current: server.getCurrentFileName(),
    code: server.getCurrentCode(),
    disk: fs.readFileSync(parts, 'utf8'),
    objects: server.getSceneSummary()?.objects.map(o => [o.id, o.name, o.shapeIds]),
    params: server.getParamDefinitions().map(p => [p.label, p.currentValue]),
    overrides: server.getParamOverrides(parts),
    configuration: server.getActiveConfiguration(parts),
    compileError: server.getCompileError(),
    registry: getParamRegistry(),
    dependencies: host.getModuleDependencies(parts).slice().sort(),
    files: fs.readdirSync(root).filter(name => name !== 'node_modules').sort(),
    flat: withoutShapeIds(server.query('flat-patterns')?.value ?? null),
  });

  beforeAll(async () => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'fluidcad-offscreen-build-')).replace(/\\/g, '/');
    fs.writeFileSync(path.join(root, 'init.js'), `import { init } from 'fluidcad'\n\nexport default await init()\n`);
    parts = `${root}/parts.part.js`;
    tray = `${root}/tray.part.js`;
    fs.writeFileSync(parts, PARTS);
    fs.writeFileSync(tray, TRAY);
    host = projectHost();
    server = new FluidCadServer(host);
    await quietly(() => server.init(root));
    // A package's provider that fails: kept on the slot every copy of the kernel reads, so the project's engine asks it.
    unregister = Providers.register(defineProvider({
      id: 'broken',
      compute: () => {
        throw new Error('The kernel gave up.');
      },
    }), '@offscreen-test/pkg');
    const opened = await quietly(() => server.updateLiveCode(parts, PARTS));
    expect(opened?.objectErrors).toEqual([]);
  });

  afterAll(async () => {
    unregister?.();
    await host?.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('builds one export of a two-part file, and only that part', async () => {
    const whole = await built({});
    const wholeMeshes = server.scratchBuilds.get(whole.id) as ScratchBuildMeshes;
    const roots = (meshes: ScratchBuildMeshes) => meshes.objects.filter(row => !row.parentId);
    expect(roots(wholeMeshes).map(row => row.name)).toEqual(['Plate', 'Peg']);
    expect(whole).toMatchObject({ solidCount: 2 });
    // Each export of the whole file with its root row among the meshes.
    expect(whole.exports).toEqual([
      { exportName: 'plate', kind: 'part', name: 'Plate', rootId: roots(wholeMeshes)[0].id },
      { exportName: 'peg', kind: 'part', name: 'Peg', rootId: roots(wholeMeshes)[1].id },
    ]);

    const peg = await built({ exportName: 'peg' });
    const pegMeshes = server.scratchBuilds.get(peg.id) as ScratchBuildMeshes;
    expect(roots(pegMeshes).map(row => row.name)).toEqual(['Peg']);
    expect(peg).toMatchObject({ state: 'rendered', solidCount: 1, bounds: { min: [-3, -3, 0], max: [3, 3, 12] } });
    expect(peg.volume).toBeCloseTo(Math.PI * 9 * 12, 2);
    expect(peg.exports).toEqual([{ exportName: 'peg', kind: 'part', name: 'Peg', rootId: roots(pegMeshes)[0].id }]);
    // The same part as the whole file builds it.
    const pegInWhole = wholeMeshes.objects.filter(row => row.id === whole.exports[1].rootId || row.parentId === whole.exports[1].rootId);
    expect(pegMeshes.objects.length).toBe(pegInWhole.length);

    const plate = await built({ exportName: 'plate' });
    expect(plate).toMatchObject({ solidCount: 1, volume: 4800, bounds: { min: [-20, -15, 0], max: [20, 15, 4] } });
  });

  it('refuses an export that is no part or assembly, naming the ones it can build', async () => {
    const before = live();
    const refused = await quietly(() => server.scratchBuild({ file: parts, exportName: 'washer' })).catch(error => error);
    expect(refused).toBeInstanceOf(ScratchBuildRefusal);
    expect(refused).toMatchObject({ status: 422, details: { exports: ['plate', 'peg'] } });
    expect(refused.message).toContain(`'washer'`);
    expect(live()).toEqual(before);
  });

  it('tells the scene facts of what it built', async () => {
    expect((await built({ exportName: 'plate' })).sceneFacts).toEqual([]);
    expect((await built({ file: tray, exportName: 'tray' })).sceneFacts).toEqual(['sheetMetal']);
    expect((await built({ file: tray })).sceneFacts).toEqual(['sheetMetal']);
  });

  it('asks the providers named before the scene is freed: flat-patterns answers as it does with the file on screen', async () => {
    await quietly(() => server.updateLiveCode(tray, TRAY));
    try {
      const fixed = { fixed: [{ face: 3 }] };
      const liveDefault = server.query('flat-patterns')!.value;
      const liveFixed = server.query('flat-patterns', fixed)!.value;
      for (const request of [{ exportName: 'tray' }, {}, { exportName: 'tray', base: 'literals' as const, store: 'workspace' as const }]) {
        const outcome = await built({ file: tray, ...request, queries: [{ provider: 'flat-patterns' }, { provider: 'flat-patterns', args: fixed }] });
        const answers = server.scratchAnswers(outcome.id, request.store);
        expect(answers?.map(answer => Object.keys(answer))).toEqual([['provider', 'value'], ['provider', 'args', 'value']]);
        expect(withoutShapeIds(answers![0])).toEqual({ provider: 'flat-patterns', value: withoutShapeIds(liveDefault) });
        expect(withoutShapeIds(answers![1])).toEqual({ provider: 'flat-patterns', args: fixed, value: withoutShapeIds(liveFixed) });
      }
    } finally {
      await quietly(() => server.updateLiveCode(parts, PARTS));
    }
  });

  it('answers a query that fails with its failure, and the build still answers', async () => {
    const outcome = await built({
      file: tray,
      exportName: 'tray',
      queries: [
        { provider: 'no-such-provider' },
        { provider: 'flat-patterns', args: { fixed: 4 } },
        { provider: '@offscreen-test/pkg:broken' },
        { provider: 'flat-patterns' },
      ],
    });
    expect(outcome.state).toBe('rendered');
    const answers = server.scratchAnswers(outcome.id)!;
    expect(answers[0]).toMatchObject({ provider: 'no-such-provider', name: 'UnknownProviderError', error: expect.stringContaining('no-such-provider') });
    expect(answers[1]).toMatchObject({ provider: 'flat-patterns', args: { fixed: 4 }, name: 'ProviderArgsError', error: expect.stringContaining('fixed') });
    expect(answers[2]).toEqual({ provider: '@offscreen-test/pkg:broken', name: 'Error', error: 'The kernel gave up.' });
    expect(answers[3]).toMatchObject({ provider: 'flat-patterns', value: [expect.objectContaining({ partName: 'Tray' })] });
    // A build that named none keeps none; an id no store holds has nothing.
    expect(server.scratchAnswers((await built({ exportName: 'peg' })).id)).toEqual([]);
    expect(server.scratchAnswers(ScratchBuildStore.newId())).toBeNull();
  });

  it('reuses a kept build only for the same export, base, row and queries', async () => {
    const request: Omit<ScratchBuildRequest, 'file'> = { exportName: 'peg', base: 'literals', configuration: 'Default', queries: [{ provider: 'flat-patterns' }], reuse: true };
    const first = await built(request);
    expect(first.reused).toBeUndefined();
    const again = await built(request);
    expect(again).toMatchObject({ reused: true, id: first.id });
    // Arguments spelled another way are the same request.
    const spelled = await built({ ...request, queries: [{ provider: 'flat-patterns', args: { b: 1, a: 2 } }] });
    expect((await built({ ...request, queries: [{ provider: 'flat-patterns', args: { a: 2, b: 1 } }] })).id).toBe(spelled.id);
    for (const change of [
      { exportName: 'plate' },
      { exportName: undefined },
      { base: 'session' as const },
      { configuration: undefined },
      { queries: [] },
      { queries: [{ provider: 'flat-patterns', args: { fixed: [] } }] },
    ]) {
      expect((await built({ ...request, ...change })).reused, JSON.stringify(change)).toBeUndefined();
    }
    expect((await built(request)).reused).toBe(true);
  });

  it('keeps the workspaces\' builds apart from the chat\'s: their own ids, answers and reuse', async () => {
    const request: Omit<ScratchBuildRequest, 'file'> = { exportName: 'peg', queries: [{ provider: 'flat-patterns' }], reuse: true };
    const chat = await built(request);
    const workspace = await built({ ...request, store: 'workspace' });
    expect(workspace.reused).toBeUndefined();
    expect(workspace.id).not.toBe(chat.id);
    expect(server.workspaceBuilds.get(workspace.id)).not.toBeNull();
    expect(server.scratchBuilds.get(workspace.id)).toBeNull();
    expect(server.workspaceBuilds.get(chat.id)).toBeNull();
    expect(server.scratchAnswers(workspace.id, 'workspace')).toHaveLength(1);
    expect(server.scratchAnswers(workspace.id)).toBeNull();
    expect((await built({ ...request, store: 'workspace' })).id).toBe(workspace.id);
    expect((await server.scratchBuildCost({ file: parts, ...request, store: 'workspace' }))?.reusable).toMatchObject({ id: workspace.id, reused: true });
  });

  it('touches nothing live with every new field set', async () => {
    const before = live();
    const outcome = await built({
      exportName: 'plate',
      base: 'literals',
      configuration: 'Default',
      params: { Thickness: 9 },
      queries: [{ provider: 'flat-patterns' }],
      store: 'workspace',
    });
    expect(outcome.state).toBe('rendered');
    expect(live()).toEqual(before);
    const whole = await built({ base: 'literals', configuration: 'Default', queries: [{ provider: 'flat-patterns' }], store: 'workspace' });
    expect(whole.state).toBe('rendered');
    expect(live()).toEqual(before);
  });
});

/**
 * A host that "evaluates" a buffer with the runner's copy of the engine, as
 * tests/scratch-build.test.ts's does, as a module of two exported parts:
 * `model`, whose body declares a `Tall` row and every `param("label", n)` of
 * the text it was handed (the render overlay's when one is set), and
 * `other`, with a `Depth`. Each body run records the values it resolved.
 */
class ExportsHost implements SceneHost {
  buffers = new Map<string, string>();
  overlay: RenderOverlay | null = null;
  runs: { part: string; values: Record<string, unknown> }[] = [];
  raw = 0;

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

  async loadModule(filePath: string, options: LoadModuleOptions = {}): Promise<Record<string, any>> {
    const mod = this.module(filePath);
    options.onExports?.(Object.entries(mod));
    for (const definition of Object.values(mod)) {
      definition.materialize();
    }
    return mod;
  }

  async loadModuleRaw(filePath: string): Promise<Record<string, any>> {
    this.raw++;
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

describe('an off-screen build and the file\'s session', () => {
  const FILE = '/ws/model.part.js';
  const SOURCE = 'const height = param("Height", 30)\nconst width = param("Width", 40)';
  let host: ExportsHost;
  let server: FluidCadServer;
  let manager: any;

  beforeEach(async () => {
    host = new ExportsHost();
    server = new FluidCadServer(host);
    manager = {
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
    server.setSceneManager(manager);
    await server.updateLiveCode(FILE, SOURCE);
  });

  const runOf = (name: string) => host.runs.filter(run => run.part === name).at(-1)?.values;
  const build = (request: Omit<ScratchBuildRequest, 'file'> = {}) =>
    server.scratchBuild({ file: FILE, ...request }) as Promise<Built>;
  /** The session shows `Tall` with `Height` set to 45 on the Parameters panel. */
  async function tweakSession(): Promise<void> {
    server.selectConfiguration(FILE, 'Tall');
    expect(server.setParam(FILE, 'Height', 45)).toBeNull();
    await server.updateLiveCode(FILE, SOURCE);
    expect(runOf('Model')).toEqual({ Height: 45, Width: 40 });
  }

  it('builds a row by request, over the session\'s', async () => {
    const outcome = await build({ configuration: 'Tall' });
    expect(runOf('Model')).toEqual({ Height: 90, Width: 40 });
    expect(outcome).toMatchObject({ configuration: 'Tall', configurations: { active: 'Tall', names: ['Tall'], rows: { Tall: { Height: 90 } } } });
    expect(await build({ configuration: 'Default' })).toMatchObject({ configuration: 'Default' });
    expect(runOf('Model')).toEqual({ Height: 30, Width: 40 });
    // The session still shows its own.
    expect(server.getActiveConfiguration(FILE)).toBe('Default');
  });

  it('refuses a row the build does not declare, naming the ones it does', async () => {
    const refused = await build({ configuration: 'Huge' }).catch(error => error);
    expect(refused).toBeInstanceOf(ScratchBuildRefusal);
    expect(refused).toMatchObject({ status: 422, details: { configurations: ['Tall'] } });
    expect(refused.message).toBe(`Unknown configuration 'Huge'. Declared: 'Tall' (and Default).`);
    expect(server.scratchBuilds.stats().builds).toBe(0);
  });

  it('builds the literals, with nothing of the session, when asked to', async () => {
    await tweakSession();
    const registry = getParamRegistry();
    expect(await build({ base: 'literals' })).toMatchObject({ configuration: 'Default', sessionOverrides: 0 });
    expect(runOf('Model')).toEqual({ Height: 30, Width: 40 });
    expect(await build({ base: 'literals', configuration: 'Tall' })).toMatchObject({ configuration: 'Tall', sessionOverrides: 0 });
    expect(runOf('Model')).toEqual({ Height: 90, Width: 40 });
    expect(await build({ base: 'literals', params: { Width: 12 } })).toMatchObject({ configuration: 'Default', sessionOverrides: 0 });
    expect(runOf('Model')).toEqual({ Height: 30, Width: 12 });
    // The session's own build is still what it shows.
    expect(await build()).toMatchObject({ configuration: 'Tall', sessionOverrides: 1 });
    expect(runOf('Model')).toEqual({ Height: 45, Width: 40 });
    expect(server.getParamOverrides(FILE)).toEqual({ Height: 45 });
    expect(server.getActiveConfiguration(FILE)).toBe('Tall');
    expect(getParamRegistry()).toBe(registry);
  });

  it('keeps the session\'s overrides on its own row, and leaves them out of another, as switching rows on screen does', async () => {
    await tweakSession();
    expect(await build({ configuration: 'Tall' })).toMatchObject({ configuration: 'Tall', sessionOverrides: 1 });
    expect(runOf('Model')).toEqual({ Height: 45, Width: 40 });
    expect(await build({ configuration: 'Default' })).toMatchObject({ configuration: 'Default', sessionOverrides: 0 });
    expect(runOf('Model')).toEqual({ Height: 30, Width: 40 });
    expect(await build({ configuration: 'Default', params: { Width: 50 } })).toMatchObject({ sessionOverrides: 0 });
    expect(runOf('Model')).toEqual({ Height: 30, Width: 50 });
  });

  it('reports the parameters it ran with and its rows, without where they were written', async () => {
    await tweakSession();
    const outcome = await build({ params: { Width: 41 } });
    expect(outcome.params).toEqual([
      expect.objectContaining({ label: 'Height', kind: 'part', body: 'Model', defaultValue: 30, currentValue: 45, configuredValue: 90 }),
      expect.objectContaining({ label: 'Width', kind: 'part', body: 'Model', defaultValue: 40, currentValue: 41 }),
      expect.objectContaining({ label: 'Depth', kind: 'part', body: 'Other', defaultValue: 5, currentValue: 5 }),
    ]);
    expect(outcome.params.every(def => !('sourceLocation' in def) && !('part' in def))).toBe(true);
    expect(outcome.configurations).toEqual({ active: 'Tall', names: ['Tall'], rows: { Tall: { Height: 90 } } });
    // Every export the whole file built; this host's scene cannot say where their rows are.
    expect(outcome.exports).toEqual([
      { exportName: 'model', kind: 'part', name: 'Model', rootId: null },
      { exportName: 'other', kind: 'part', name: 'Other', rootId: null },
    ]);
    expect(outcome.sceneFacts).toBeNull();
  });

  it('builds one export alone: only its body runs, and only its parameters and rows are reported', async () => {
    const runs = host.runs.length;
    const outcome = await build({ exportName: 'other', params: { Depth: 7, Height: 1 } });
    expect(host.raw).toBe(1);
    expect(host.runs.slice(runs)).toEqual([{ part: 'Other', values: { Depth: 7 } }]);
    expect(outcome.params.map(def => [def.body, def.label, def.currentValue])).toEqual([['Other', 'Depth', 7]]);
    expect(outcome.unusedParams).toEqual(['Height']);
    expect(outcome.configurations).toEqual({ active: 'Default', names: [], rows: {} });
    expect(outcome.exports).toEqual([{ exportName: 'other', kind: 'part', name: 'Other', rootId: expect.any(String) }]);
    // A row of another export's table is not this one's.
    await expect(build({ exportName: 'other', configuration: 'Tall' })).rejects.toMatchObject({ status: 422, details: { configurations: [] } });
    expect(await build({ exportName: 'model', configuration: 'Tall' })).toMatchObject({ configuration: 'Tall' });
    expect(runOf('Model')).toEqual({ Height: 90, Width: 40 });
  });

  it('refuses one export on a host that cannot load a module without the render\'s export pass', async () => {
    (host as any).loadModuleRaw = undefined;
    await expect(build({ exportName: 'model' })).rejects.toMatchObject({ status: 501 });
    expect(await build()).toMatchObject({ state: 'rendered' });
  });

  it('keeps the hub\'s refusal: a host without a render overlay builds nothing off screen', async () => {
    (host as any).setRenderOverlay = undefined;
    await expect(build({ exportName: 'model', base: 'literals', store: 'workspace' })).rejects.toMatchObject({ status: 501 });
  });

  it('lets the workspaces\' builds and the chat\'s keep their own: one store filling does not push the other out', async () => {
    const chat = await build({ base: 'literals' });
    for (let i = 0; i < ScratchBuildStore.MAX_BUILDS + 2; i++) {
      await build({ base: 'literals', params: { Width: i }, store: 'workspace' });
    }
    expect(server.scratchBuilds.get(chat.id)).not.toBeNull();
    expect(server.workspaceBuilds.stats().builds).toBe(ScratchBuildStore.MAX_BUILDS);
    expect(server.scratchBuilds.stats().builds).toBe(1);
  });
});

describe('ScratchBuildQueries', () => {
  it('answers each query on its own, copied as plain JSON', () => {
    const value = { area: 12, nested: [1, { b: 2 }] };
    const answers = ScratchBuildQueries.answer(
      [{ provider: 'ok', args: { w: 1 } }, { provider: 'nothing' }, { provider: 'cycle' }, { provider: '' }, { provider: 'throws' }],
      (provider) => {
        if (provider === 'ok') return value;
        if (provider === 'nothing') return undefined;
        if (provider === 'cycle') {
          const cyclic: any = {};
          cyclic.self = cyclic;
          return cyclic;
        }
        throw Object.assign(new Error('refused'), { name: 'ProviderArgsError' });
      },
    );
    expect(answers[0]).toEqual({ provider: 'ok', args: { w: 1 }, value });
    expect((answers[0] as { value: unknown }).value).not.toBe(value);
    expect(answers[1]).toEqual({ provider: 'nothing', value: null });
    expect(answers[2]).toMatchObject({ provider: 'cycle', name: 'TypeError' });
    expect(answers[3]).toMatchObject({ provider: '', name: 'Error', error: expect.stringContaining('non-empty') });
    expect(answers[4]).toEqual({ provider: 'throws', name: 'ProviderArgsError', error: 'refused' });
  });

  it('keys queries by provider and arguments, whatever order an object\'s keys come in', () => {
    expect(ScratchBuildQueries.keyOf(undefined)).toBe('');
    expect(ScratchBuildQueries.keyOf([])).toBe('');
    expect(ScratchBuildQueries.keyOf([{ provider: 'p', args: { a: 1, b: { d: 1, c: 2 } } }]))
      .toBe(ScratchBuildQueries.keyOf([{ provider: 'p', args: { b: { c: 2, d: 1 }, a: 1 } }]));
    expect(ScratchBuildQueries.keyOf([{ provider: 'p' }, { provider: 'q' }])).not.toBe(ScratchBuildQueries.keyOf([{ provider: 'q' }, { provider: 'p' }]));
    expect(ScratchBuildQueries.keyOf([{ provider: 'p', args: [1, 2] }])).not.toBe(ScratchBuildQueries.keyOf([{ provider: 'p', args: [2, 1] }]));
  });
});

describe('ScratchBuildStore answers', () => {
  it('keeps a build\'s answers as long as its meshes, through a reuse', () => {
    let now = 0;
    const store = new ScratchBuildStore(() => now);
    const meshes = (id: string): ScratchBuildMeshes => ({ id, file: '/ws/a.part.js', sceneKind: 'part', unit: 'mm', objects: [] });
    store.put(meshes('a'), undefined, [{ provider: 'p', value: 1 }]);
    store.put(meshes('b'));
    expect(store.answers('a')).toEqual([{ provider: 'p', value: 1 }]);
    expect(store.answers('b')).toEqual([]);
    now += 1000;
    store.touch('a');
    now += ScratchBuildStore.MAX_AGE_MS;
    expect(store.answers('a')).toEqual([{ provider: 'p', value: 1 }]);
    expect(store.answers('b')).toBeNull();
    expect(store.answers('never')).toBeNull();
  });
});
