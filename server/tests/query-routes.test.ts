// Named questions about the current scene (`GET /api/query`), through the
// server: `FluidCadServer.query` hands them to the engine's scene manager,
// whose providers answer once per scene and arguments. The scene manager
// here is a fake whose `query` and `providers` are the engine's own
// (`SceneManager.query` is `Providers.query` with the scene's unit), over the
// registry the server's lib build holds; each test registers its providers
// there and unregisters them, since test files share that registry.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import express from './fixtures/express.ts';
import { FluidCadServer } from '../src/fluidcad-server/index.ts';
import type { SceneHost } from '../src/host/scene-host.ts';
import { createQueryRouter, QueryRequests } from '../src/routes/query.ts';
import { defineProvider, ProviderArgsError } from '../../lib/dist/sdk/provider.js';
import { Providers } from '../../lib/dist/sdk/provider-registry.js';
import { ProviderMaterialTables } from '../../lib/dist/sdk/provider-materials.js';

const FILE = '/ws/plate.part.js';

class FakeHost implements SceneHost {
  buffers = new Map<string, string>();

  async init(): Promise<void> {}

  async loadModule(): Promise<Record<string, any>> {
    return {};
  }

  setBuffer(id: string, code: string): void {
    this.buffers.set(id, code);
  }

  getBuffer(fileName: string): string | null {
    return this.buffers.get(`virtual:live-render:${fileName}`) ?? null;
  }

  invalidateModule(): void {}

  getModuleDependencies(filePath: string): string[] {
    return [filePath.replace('virtual:live-render:', '')];
  }
}

/**
 * A scene manager whose renders are empty scenes, with or without the
 * engine's providers. Its materials table is the engine's own reading of
 * what the server tells (`SceneManager.setProviderMaterials`).
 */
function fakeManager(withProviders: boolean): any {
  let materials = ProviderMaterialTables.EMPTY;
  return {
    startScene: () => ({ unit: 'mm', getRenderedObjects: () => [], getAllSceneObjects: () => [] }),
    setCurrentFile: () => {},
    renderScene: () => {},
    compare: (_prev: any, next: any) => next,
    getAssemblyData: () => null,
    ...(withProviders
      ? {
          query: (scene: any, id: string, args?: unknown) => Providers.query(scene, scene.unit, id, args, { materials }),
          setProviderMaterials: (list: readonly unknown[]) => {
            materials = ProviderMaterialTables.of(list);
          },
          providers: () => Providers.list().map(provider => provider.id),
        }
      : {}),
  };
}

/** Every computation the test providers ran, with the arguments they took. */
let computed: unknown[];
let unregister: (() => void)[];
let server: FluidCadServer;
let served: { base: string; close: () => Promise<void> } | null;

/**
 * `query-test:count` counts its computations, so a cached answer shows;
 * `query-test:size` refuses arguments without a positive `width`;
 * `@query-test/pkg:sheets` is a package's, its id holding a slash;
 * `query-test:none` answers nothing; `query-test:broken` fails.
 */
function registerProviders(): void {
  unregister = [
    Providers.register(defineProvider({
      id: 'query-test:count',
      compute: ({ unit }, args) => {
        computed.push(args);
        return { count: computed.length, unit, args: args ?? null };
      },
    })),
    Providers.register(defineProvider({
      id: 'query-test:size',
      args: (raw: unknown) => {
        const width = (raw as { width?: unknown } | undefined)?.width;
        if (typeof width !== 'number' || width <= 0) {
          throw new ProviderArgsError('width must be a number above 0.');
        }
        return { width };
      },
      compute: (_context, args: { width: number }) => ({ area: args.width * 2 }),
    })),
    Providers.register(defineProvider({
      id: '@query-test/pkg:sheets',
      compute: () => ['sheet 1'],
    })),
    Providers.register(defineProvider({
      id: 'query-test:none',
      compute: () => undefined,
    })),
    Providers.register(defineProvider({
      id: 'query-test:broken',
      compute: () => {
        throw new Error('The kernel gave up.');
      },
    })),
  ];
}

async function serve(host: FluidCadServer): Promise<string> {
  const app = express();
  app.use('/api', createQueryRouter(host));
  const listening = http.createServer(app);
  await new Promise<void>(resolve => listening.listen(0, '127.0.0.1', () => resolve()));
  const { port } = listening.address() as { port: number };
  served = {
    base: `http://127.0.0.1:${port}/api`,
    close: () => new Promise<void>(resolve => listening.close(() => resolve())),
  };
  return served.base;
}

async function get(url: string): Promise<{ status: number; body: any }> {
  const res = await fetch(url);
  return { status: res.status, body: await res.json() };
}

const argsOf = (args: unknown) => `?args=${encodeURIComponent(JSON.stringify(args))}`;

beforeEach(() => {
  computed = [];
  served = null;
  registerProviders();
  server = new FluidCadServer(new FakeHost());
  server.setSceneManager(fakeManager(true));
});

afterEach(async () => {
  for (const drop of unregister) {
    drop();
  }
  await served?.close();
});

describe('reading a query request', () => {
  it('reads the provider from the path, joined again when a package id was sent unencoded', () => {
    expect(QueryRequests.idOf('flat-patterns')).toBe('flat-patterns');
    expect(QueryRequests.idOf(['@acme', 'nest:sheets'])).toBe('@acme/nest:sheets');
  });

  it('reads args: none, JSON, and what is wrong with one that does not read', () => {
    expect(QueryRequests.argsOf(undefined)).toEqual({ args: undefined });
    expect(QueryRequests.argsOf('')).toEqual({ args: undefined });
    expect(QueryRequests.argsOf('{"fixed":[{"part":"s1","face":4}]}')).toEqual({ args: { fixed: [{ part: 's1', face: 4 }] } });
    expect(QueryRequests.argsOf('null')).toEqual({ args: null });
    expect(QueryRequests.argsOf('{')).toEqual({ error: 'args: it is not JSON.' });
    expect(QueryRequests.argsOf(['{}', '{}'])).toEqual({ error: 'args: send it once, as JSON.' });
  });
});

describe('GET /api/query', () => {
  it('lists the ids a query may name, sorted, with or without a scene', async () => {
    const base = await serve(server);
    const listed = await get(`${base}/query`);
    expect(listed.status).toBe(200);
    expect(listed.body.providers).toEqual(Providers.list().map(provider => provider.id));
    expect(listed.body.providers.filter((id: string) => id.includes('query-test'))).toEqual([
      '@query-test/pkg:sheets', 'query-test:broken', 'query-test:count', 'query-test:none', 'query-test:size',
    ]);
  });

  it('lists none for an engine that predates providers, and without an engine', async () => {
    const old = new FluidCadServer(new FakeHost());
    old.setSceneManager(fakeManager(false));
    expect(old.listProviders()).toEqual([]);
    expect(new FluidCadServer(new FakeHost()).listProviders()).toEqual([]);
    const base = await serve(old);
    expect(await get(`${base}/query`)).toEqual({ status: 200, body: { providers: [], packages: {} } });
  });
});

describe('GET /api/query/:id', () => {
  it('answers { value }: the provider\'s answer about the current scene, in its unit, for the arguments sent', async () => {
    await server.updateLiveCode(FILE, 'v1');
    const base = await serve(server);
    expect(await get(`${base}/query/query-test:count${argsOf({ fixed: [{ part: 's1', face: 4 }] })}`)).toEqual({
      status: 200, body: { value: { count: 1, unit: 'mm', args: { fixed: [{ part: 's1', face: 4 }] } } },
    });
    expect(await get(`${base}/query/query-test:count`)).toEqual({ status: 200, body: { value: { count: 2, unit: 'mm', args: null } } });
    expect(await get(`${base}/query/query-test:size${argsOf({ width: 5 })}`)).toEqual({ status: 200, body: { value: { area: 10 } } });
  });

  it('gives the answer it gave for the same render again, without computing it; the next render answers afresh', async () => {
    await server.updateLiveCode(FILE, 'v1');
    const base = await serve(server);
    const first = await get(`${base}/query/query-test:count${argsOf({ a: 1, b: [2] })}`);
    // The same arguments with the keys in another order are the same request.
    const again = await get(`${base}/query/query-test:count${argsOf({ b: [2], a: 1 })}`);
    expect(first).toEqual({ status: 200, body: { value: { count: 1, unit: 'mm', args: { a: 1, b: [2] } } } });
    expect(again).toEqual(first);
    expect(computed).toHaveLength(1);
    // The server hands the engine the same answer, not a copy of it.
    expect(server.query('query-test:count', { a: 1, b: [2] })!.value).toBe(server.query('query-test:count', { b: [2], a: 1 })!.value);
    expect(computed).toHaveLength(1);

    await server.updateLiveCode(FILE, 'v2');
    expect(await get(`${base}/query/query-test:count${argsOf({ a: 1, b: [2] })}`)).toEqual({
      status: 200, body: { value: { count: 2, unit: 'mm', args: { a: 1, b: [2] } } },
    });
    expect(computed).toHaveLength(2);
  });

  it('asks again once a material is edited: the providers read the project\'s materials and the user\'s', async () => {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-query-materials-'));
    try {
      fs.writeFileSync(path.join(project, 'fluidcad.json'), JSON.stringify({ materials: { oak: { name: 'Oak', density: 0.75 } } }));
      await server.init(project);
      server.setSceneManager(fakeManager(true));
      let global: Record<string, { name: string; density: number }> = { walnut: { name: 'Walnut', density: 0.64 } };
      server.readGlobalMaterials = () => global;
      unregister.push(Providers.register(defineProvider({
        id: 'query-test:wood',
        compute: ({ materials }) => {
          computed.push('wood');
          return { oak: materials.oak ?? null, walnut: materials.walnut ?? null, steel: materials['fluidcad-steel-1020']?.source ?? null };
        },
      })));
      await server.updateLiveCode(FILE, 'v1');
      const base = await serve(server);

      expect(await get(`${base}/query/query-test:wood`)).toEqual({
        status: 200,
        body: {
          value: {
            oak: { name: 'Oak', density: 0.75, densityUnit: 'g/cm³', source: 'project' },
            walnut: { name: 'Walnut', density: 0.64, densityUnit: 'g/cm³', source: 'global' },
            steel: 'builtin',
          },
        },
      });
      await get(`${base}/query/query-test:wood`);
      expect(computed).toEqual(['wood']);

      // A material picked into the project, then one edited in Settings: each is read before the next question.
      server.adoptProjectMaterial('oak', { name: 'Oak', density: 0.8 });
      expect((await get(`${base}/query/query-test:wood`)).body.value.oak.density).toBe(0.8);
      global = { walnut: { name: 'Walnut', density: 0.66 } };
      expect((await get(`${base}/query/query-test:wood`)).body.value.walnut.density).toBe(0.66);
      expect(computed).toEqual(['wood', 'wood', 'wood']);
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  });

  it('names a package\'s provider by its id, sent encoded or as it is', async () => {
    await server.updateLiveCode(FILE, 'v1');
    const base = await serve(server);
    expect(await get(`${base}/query/${encodeURIComponent('@query-test/pkg:sheets')}`)).toEqual({ status: 200, body: { value: ['sheet 1'] } });
    expect(await get(`${base}/query/@query-test/pkg:sheets`)).toEqual({ status: 200, body: { value: ['sheet 1'] } });
  });

  it('answers a provider that answers nothing with a null value', async () => {
    await server.updateLiveCode(FILE, 'v1');
    const base = await serve(server);
    expect(await get(`${base}/query/query-test:none`)).toEqual({ status: 200, body: { value: null } });
  });

  it('is a 400 for arguments the provider refuses, in its words, and for args that are not JSON', async () => {
    await server.updateLiveCode(FILE, 'v1');
    const base = await serve(server);
    expect(await get(`${base}/query/query-test:size${argsOf({ width: -1 })}`)).toEqual({ status: 400, body: { error: 'width must be a number above 0.' } });
    expect(await get(`${base}/query/query-test:size`)).toEqual({ status: 400, body: { error: 'width must be a number above 0.' } });
    expect(await get(`${base}/query/query-test:count?args=${encodeURIComponent('{"a":')}`)).toEqual({ status: 400, body: { error: 'args: it is not JSON.' } });
    expect(await get(`${base}/query/query-test:count?args=1&args=2`)).toEqual({ status: 400, body: { error: 'args: send it once, as JSON.' } });
    expect(computed).toEqual([]);
  });

  it('is a 404 naming the providers there are for an id nobody registered', async () => {
    await server.updateLiveCode(FILE, 'v1');
    const base = await serve(server);
    const unknown = await get(`${base}/query/query-test:nope`);
    expect(unknown.status).toBe(404);
    expect(unknown.body.providers).toEqual(Providers.list().map(provider => provider.id));
    expect(unknown.body.providers).toContain('query-test:count');
    expect(unknown.body.error).toMatch(/^No provider "query-test:nope"\. The providers are: .*query-test:count/);
  });

  it('is a 404 when nothing is rendered, and for an engine that predates providers', async () => {
    const base = await serve(server);
    expect(server.query('query-test:count')).toBeNull();
    expect(await get(`${base}/query/query-test:count`)).toEqual({
      status: 404, body: { error: 'Nothing is rendered, or the engine predates providers.' },
    });
    await served!.close();

    const old = new FluidCadServer(new FakeHost());
    old.setSceneManager(fakeManager(false));
    await old.updateLiveCode(FILE, 'v1');
    expect(old.query('query-test:count')).toBeNull();
    const oldBase = await serve(old);
    expect(await get(`${oldBase}/query/query-test:count`)).toEqual({
      status: 404, body: { error: 'Nothing is rendered, or the engine predates providers.' },
    });
    expect(computed).toEqual([]);
  });

  it('is a 500 with the reason when the provider fails', async () => {
    await server.updateLiveCode(FILE, 'v1');
    const base = await serve(server);
    expect(await get(`${base}/query/query-test:broken`)).toEqual({ status: 500, body: { error: 'The kernel gave up.' } });
  });
});
