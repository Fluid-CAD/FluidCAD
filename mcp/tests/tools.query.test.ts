// The `query` tool end to end, short of a kernel: the MCP tool calls the
// real `/api/query` route, which asks a real FluidCadServer. Its scene
// manager is a fake whose `query` and `providers` are the engine's own
// (`SceneManager.query` is `Providers.query` with the scene's unit), over
// the registry the server's lib build holds; the providers are the test's,
// unregistered after each test since test files share that registry.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import http from 'http';
import express from '../../server/tests/fixtures/express.ts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { FluidCadServer } from '../../server/src/fluidcad-server/index.ts';
import { LocalSceneHost } from '../../server/src/host/local-scene-host.ts';
import { createQueryRouter } from '../../server/src/routes/query.ts';
import { defineProvider, ProviderArgsError } from '../../lib/dist/sdk/provider.js';
import { Providers } from '../../lib/dist/sdk/provider-registry.js';
import { buildServer } from '../src/server.ts';
import { queryProvider } from '../src/tools/inspection.ts';
import type { RegistryEntry } from '../src/types.ts';

const FILE = '/ws/tray.part.js';

let httpServer: http.Server | null;
let engine: FluidCadServer;
let pinned: RegistryEntry;
let computed: unknown[];
let unregister: (() => void)[];

/** A scene manager that answers queries as the engine does; it renders nothing itself. */
function fakeManager(): any {
  return {
    startScene: () => ({}),
    setCurrentFile: () => {},
    renderScene: () => {},
    compare: (_prev: any, next: any) => next,
    getAssemblyData: () => null,
    query: (scene: any, id: string, args?: unknown) => Providers.query(scene, scene.unit, id, args),
    providers: () => Providers.list().map((provider) => provider.id),
  };
}

/** Serve the query route over `engine`, and pin an MCP server to it. */
async function startEngine(): Promise<void> {
  const app = express();
  app.use('/api', createQueryRouter(engine));
  httpServer = http.createServer(app);
  await new Promise<void>((resolve) => httpServer!.listen(0, '127.0.0.1', () => resolve()));
  const port = (httpServer.address() as { port: number }).port;
  pinned = { projectPath: '/tmp/ws-mcp-query', port, pid: process.pid, version: '0.0.46', startedAt: 'x' };
}

async function connectClient(server: ReturnType<typeof buildServer>): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  await client.connect(clientTransport);
  return client;
}

/** Call the `query` tool on a server pinned to the engine: the payload, and whether it is an error. */
async function callQuery(args: Record<string, unknown>): Promise<{ isError: boolean; payload: any }> {
  const server = buildServer({ pinnedProject: pinned });
  const client = await connectClient(server);
  try {
    const result = await client.callTool({ name: 'query', arguments: args });
    return { isError: result.isError === true, payload: JSON.parse((result.content as { text: string }[])[0].text) };
  } finally {
    await client.close();
    await server.close();
  }
}

/** A scene as the engine renders one, for the parts a provider reads: its unit. */
function renderScene(): object {
  const scene = { unit: 'mm' };
  engine._setSceneForTesting(FILE, scene);
  return scene;
}

beforeEach(async () => {
  computed = [];
  unregister = [
    Providers.register(defineProvider({
      id: 'mcp-query-test:walls',
      args: (raw: unknown) => {
        const side = (raw as { side?: unknown } | undefined)?.side ?? 'a';
        if (side !== 'a' && side !== 'b') {
          throw new ProviderArgsError('side must be "a" or "b".');
        }
        return { side };
      },
      compute: ({ unit }, args: { side: string }) => {
        computed.push(args);
        return { unit, side: args.side, walls: [{ label: 'Tab 1', faces: [1, 2] }], computed: computed.length };
      },
    })),
    Providers.register(defineProvider({
      id: '@mcp-query-test/pkg:sheets',
      compute: () => ['sheet 1'],
    })),
  ];
  engine = new FluidCadServer(new LocalSceneHost());
  engine.setSceneManager(fakeManager());
  await startEngine();
});

afterEach(async () => {
  for (const drop of unregister) {
    drop();
  }
  if (httpServer) {
    await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
    httpServer = null;
  }
});

describe('the query tool', () => {
  it('is a read-only tool taking the provider, its arguments and, unpinned, the project', async () => {
    const server = buildServer();
    const client = await connectClient(server);
    try {
      const tool = (await client.listTools()).tools.find((t) => t.name === 'query')!;
      expect(tool.annotations).toEqual({ readOnlyHint: true });
      expect(Object.keys(tool.inputSchema.properties ?? {}).sort()).toEqual(['args', 'project', 'provider']);
      expect(tool.inputSchema.required).toEqual(['provider']);
      expect((tool.inputSchema.properties as any).args.type).toBe('object');
      expect(tool.description).toContain('call it with any name');
      expect(tool.description).toContain('GET /api/query');
      expect(tool.description).toContain('Answers are per render');
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('answers { value }: the provider\'s answer about the rendered scene for the arguments sent', async () => {
    renderScene();
    expect(await callQuery({ provider: 'mcp-query-test:walls', args: { side: 'b' } })).toEqual({
      isError: false,
      payload: { value: { unit: 'mm', side: 'b', walls: [{ label: 'Tab 1', faces: [1, 2] }], computed: 1 } },
    });
    expect(await callQuery({ provider: '@mcp-query-test/pkg:sheets' })).toEqual({ isError: false, payload: { value: ['sheet 1'] } });
  });

  it('answers the same render from what the engine kept, and the next render afresh', async () => {
    renderScene();
    const first = await callQuery({ provider: 'mcp-query-test:walls' });
    // `side` left out reads as "a": the same request as the first.
    const again = await callQuery({ provider: 'mcp-query-test:walls', args: { side: 'a' } });
    expect(again).toEqual(first);
    expect(first.payload.value.computed).toBe(1);
    expect(computed).toHaveLength(1);
    renderScene();
    expect((await callQuery({ provider: 'mcp-query-test:walls' })).payload.value.computed).toBe(2);
  });

  it('refuses arguments the provider refuses, in its words', async () => {
    renderScene();
    expect(await callQuery({ provider: 'mcp-query-test:walls', args: { side: 'c' } })).toEqual({
      isError: true,
      payload: { code: 'invalid-input', message: 'side must be "a" or "b".' },
    });
    expect(computed).toEqual([]);
  });

  it('refuses an unknown provider with the ids there are', async () => {
    renderScene();
    const { isError, payload } = await callQuery({ provider: 'mcp-query-test:nope' });
    expect(isError).toBe(true);
    expect(payload.code).toBe('not-found');
    expect(payload.message).toMatch(/^No provider "mcp-query-test:nope"\. The providers are: /);
    expect(payload.details.providers).toEqual(Providers.list().map((provider) => provider.id));
    expect(payload.details.providers).toEqual(expect.arrayContaining(['@mcp-query-test/pkg:sheets', 'mcp-query-test:walls']));
  });

  it('says so when nothing is rendered', async () => {
    expect(await callQuery({ provider: 'mcp-query-test:walls' })).toEqual({
      isError: true,
      payload: { code: 'not-found', message: 'Nothing is rendered, or the engine predates providers.' },
    });
  });

  it('checks its input before asking the engine', async () => {
    renderScene();
    const blank = await queryProvider({ pinnedProject: pinned, provider: ' ' });
    expect(blank.ok === false && [blank.code, blank.message]).toEqual(['invalid-input', '`provider` must be a provider\'s id, such as "flat-patterns".']);
    const list = await queryProvider({ pinnedProject: pinned, provider: 'mcp-query-test:walls', args: [1] as never });
    expect(list.ok === false && [list.code, list.message]).toEqual(['invalid-input', '`args` must be an object: the arguments the provider takes.']);
    expect(computed).toEqual([]);
  });

  it('reports an engine that does not answer the route as an HTTP error', async () => {
    await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
    const app = express();
    app.get('/api/query/*id', (_req, res) => {
      res.setHeader('Content-Type', 'text/plain').status(502).send('Bad gateway');
    });
    httpServer = http.createServer(app);
    await new Promise<void>((resolve) => httpServer!.listen(0, '127.0.0.1', () => resolve()));
    pinned = { ...pinned, port: (httpServer.address() as { port: number }).port };
    const result = await queryProvider({ pinnedProject: pinned, provider: 'mcp-query-test:walls' });
    expect(result.ok === false && [result.code, result.message, result.details]).toEqual(['http-error', 'HTTP 502: Bad gateway', { statusCode: 502 }]);
  });
});
