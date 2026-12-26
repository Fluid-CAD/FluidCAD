// The `export` tool's outputs and the `list_outputs` tool (WP 3.7), end to
// end short of a kernel: the tools call the real `/api/outputs` and
// `/api/export` routes, over a host that lists the engine's own outputs
// (the registry the server's lib build holds) and records the runs it is
// handed, as `FluidCadServer` hands them to its scene manager — and over
// one whose engine predates outputs, which writes the flat pattern alone.
// `flat: true` and `output: "flat-pattern"` send the same request, so the
// engine writes the same file.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import express from '../../server/tests/fixtures/express.ts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createExportRouter } from '../../server/src/routes/export.ts';
import { defineProvider } from '../../lib/dist/sdk/provider.js';
import { Providers } from '../../lib/dist/sdk/provider-registry.js';
import { defineOutput } from '../../lib/dist/sdk/output.js';
import { Outputs } from '../../lib/dist/sdk/output-registry.js';
import '../../lib/dist/features/sheet-metal/flat-pattern-output.js';
import { buildServer } from '../src/server.ts';
import { exportShapes, listOutputs } from '../src/tools/engine.ts';
import type { RegistryEntry } from '../src/types.ts';

const MIME: Record<string, string> = { dxf: 'image/vnd.dxf', svg: 'image/svg+xml', json: 'application/json', csv: 'text/csv' };

let httpServer: http.Server | null = null;
let project: string;
let pinned: RegistryEntry;
/** The bodies posted to `/api/export`, as the route read them. */
let posted: any[];
/** The runs the host was handed: `runOutput`'s, and the older `exportFlatPattern`'s. */
let ran: { id: string; request: any }[];
let flats: any[];
let unregister: (() => void)[];

/** A host as `FluidCadServer` is one: it lists the engine's outputs and runs them on the scene it serves. */
function currentHost() {
  return {
    listOutputs: () => Outputs.list(),
    runOutput: (id: string, request: any) => {
      ran.push({ id, request });
      return {
        ok: true as const,
        files: [{ fileName: id === 'flat-pattern' ? `tray-flat.${request.format}` : `tray.${request.format}`, data: id === 'flat-pattern' ? `drawn ${request.format}` : '{"objects":3}', mime: MIME[request.format] }],
        warnings: [],
        info: id === 'flat-pattern' ? { part: 'Tray' } : {},
      };
    },
    exportFlatPattern: (request: any) => {
      flats.push(request);
      return { ok: true as const, fileName: `tray-flat.${request.format}`, data: `drawn ${request.format}`, part: 'Tray' };
    },
  };
}

/** A host whose engine predates outputs: no list, no runs; the flat pattern alone. */
function predatingHost() {
  const { exportFlatPattern } = currentHost();
  return { exportFlatPattern };
}

/** Serve the export routes over `host`, and pin the MCP tools to them. */
async function serve(host: object): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (req.method === 'POST' && req.path === '/api/export') {
      posted.push(req.body);
    }
    next();
  });
  app.use('/api', createExportRouter(host as never, project));
  httpServer = http.createServer(app);
  await new Promise<void>((resolve) => httpServer!.listen(0, '127.0.0.1', () => resolve()));
  const port = (httpServer.address() as { port: number }).port;
  pinned = { projectPath: project, port, pid: process.pid, version: '0.1.0', startedAt: 'x' };
}

async function connectClient(server: ReturnType<typeof buildServer>): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  await client.connect(clientTransport);
  return client;
}

/** Call `name` on an MCP server pinned to the routes: the payload, and whether it is an error. */
async function call(name: string, args: Record<string, unknown>): Promise<{ isError: boolean; payload: any }> {
  const server = buildServer({ pinnedProject: pinned });
  const client = await connectClient(server);
  try {
    const result = await client.callTool({ name, arguments: args });
    return { isError: result.isError === true, payload: JSON.parse((result.content as { text: string }[])[0].text) };
  } finally {
    await client.close();
    await server.close();
  }
}

beforeEach(() => {
  project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-mcp-outputs-')));
  posted = [];
  ran = [];
  flats = [];
  unregister = [];
});

afterEach(async () => {
  for (const drop of unregister) {
    drop();
  }
  if (httpServer) {
    await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
    httpServer = null;
  }
  fs.rmSync(project, { recursive: true, force: true });
});

describe('export — flat: true and output: "flat-pattern"', () => {
  const SPELLINGS: [string, Record<string, unknown>, Record<string, unknown>, unknown][] = [
    [
      'a DXF of one part, on a face, with layer changes',
      { format: 'dxf', flat: true, part: 'Tray', face: 4, layers: { outer: { color: 6 } } },
      { format: 'dxf', output: 'flat-pattern', args: { part: 'Tray', fixed: { face: 4 } }, options: { layers: { outer: { color: 6 } } } },
      { output: 'flat-pattern', format: 'dxf', args: { part: 'Tray', fixed: { face: 4 } }, options: { layers: { outer: { color: 6 } } } },
    ],
    [
      'an SVG on its page, the bend lines left out',
      { format: 'svg', flat: true, strokeWidth: 0.5, margin: 0, options: { bendLines: false } },
      { format: 'svg', output: 'flat-pattern', options: { strokeWidth: 0.5, margin: 0, bendLines: false } },
      { output: 'flat-pattern', format: 'svg', options: { bendLines: false, strokeWidth: 0.5, margin: 0 } },
    ],
    [
      'the defaults',
      { format: 'dxf', flat: true },
      { format: 'dxf', output: 'flat-pattern' },
      { output: 'flat-pattern', format: 'dxf' },
    ],
  ];

  for (const [what, flat, output, body] of SPELLINGS) {
    it(`send the same request and get the same file: ${what}`, async () => {
      await serve(currentHost());
      const first = await exportShapes({ pinnedProject: pinned, ...flat } as never);
      const second = await exportShapes({ pinnedProject: pinned, ...output } as never);
      expect(first.ok && second.ok).toBe(true);
      expect(posted).toEqual([body, body]);
      expect(ran).toHaveLength(2);
      expect(ran[1]).toEqual(ran[0]);
      expect(ran[0].id).toBe('flat-pattern');
      expect(second).toEqual(first);
      expect((first as { data: { part?: string } }).data.part).toBe('Tray');
    });
  }

  it('reaches the engine as its arguments and options, the project\'s layer table under the request\'s', async () => {
    fs.writeFileSync(path.join(project, 'fluidcad.json'), JSON.stringify({ flatExport: { layers: { inner: { color: 3 } } } }));
    await serve(currentHost());
    const saved = await exportShapes({ pinnedProject: pinned, format: 'dxf', flat: true, part: 'Tray', layers: { outer: { color: 6 } }, saveAsPath: 'tray-flat.dxf' });
    expect(saved.ok).toBe(true);
    expect(ran[0].request).toEqual({ format: 'dxf', args: { part: 'Tray' }, options: { layers: { inner: { color: 3 }, outer: { color: 6 } } } });
    expect(saved.ok && saved.data).toMatchObject({ savedTo: path.join(project, 'tray-flat.dxf'), part: 'Tray' });
    expect(fs.readFileSync(path.join(project, 'tray-flat.dxf'), 'utf8')).toBe('drawn dxf');
  });

  it('against an engine that predates outputs, both send the older body: bendLines folded into the layer table', async () => {
    await serve(predatingHost());
    const first = await exportShapes({ pinnedProject: pinned, format: 'dxf', flat: true, part: 'Tray', face: 4, layers: { outer: { color: 6 } }, options: { bendLines: false } });
    const second = await exportShapes({
      pinnedProject: pinned, format: 'dxf', output: 'flat-pattern',
      args: { part: 'Tray', fixed: { face: 4 } }, options: { layers: { outer: { color: 6 } }, bendLines: false },
    });
    const older = {
      format: 'dxf', flat: true, part: 'Tray', fixed: { face: 4 },
      layers: { outer: { color: 6 }, 'bend-up': { export: false }, 'bend-down': { export: false } },
    };
    expect(posted).toEqual([older, older]);
    expect(flats).toEqual([
      { format: 'dxf', part: 'Tray', fixed: { face: 4 }, layers: older.layers },
      { format: 'dxf', part: 'Tray', fixed: { face: 4 }, layers: older.layers },
    ]);
    expect(second).toEqual(first);
    expect(first.ok && (first.data as { part?: string }).part).toBe('Tray');
  });

  it('refuses a field given twice, flat: true with another output, and the flat pattern\'s fields on another, before anything is sent', async () => {
    await serve(currentHost());
    const twice = await exportShapes({ pinnedProject: pinned, format: 'dxf', flat: true, part: 'Tray', args: { part: 'Lid' } });
    expect(twice.ok === false && twice.message).toBe('`part` is `args.part`: give it once.');
    const face = await exportShapes({ pinnedProject: pinned, format: 'dxf', flat: true, face: 2, args: { fixed: { face: 3 } } });
    expect(face.ok === false && face.message).toBe('`face` is `args.fixed`: give it once.');
    const both = await exportShapes({ pinnedProject: pinned, format: 'dxf', flat: true, output: 'nest' });
    expect(both.ok === false && both.message).toBe('`flat: true` is `output: "flat-pattern"`: give one of them, not `output: "nest"` as well.');
    const fields = await exportShapes({ pinnedProject: pinned, format: 'json', output: 'nest', part: 'Tray' });
    expect(fields.ok === false && fields.message).toMatch(/^`part`, `face` and `layers` are the flat pattern's/);
    const view = await exportShapes({ pinnedProject: pinned, format: 'json', output: 'nest', plane: 'top', configuration: 'Wide' });
    expect(view.ok === false && view.message).toBe('`plane`, `configuration` do not apply to an output. It takes `format`, `args`, `options`, `input` and `saveAsPath`.');
    const step = await exportShapes({ pinnedProject: pinned, format: 'step', output: 'flat-pattern' });
    expect(step.ok === false && step.message).toBe('A flat pattern is a DXF or an SVG: `format` must be "dxf" or "svg".');
    const loose = await exportShapes({ pinnedProject: pinned, format: 'dxf', shapeIds: ['s1'], plane: 'top', options: { bendLines: false } });
    expect(loose.ok === false && loose.message).toMatch(/^`args` and `options` are an output's: they need `output`/);
    const stray = await exportShapes({ pinnedProject: pinned, format: 'step', shapeIds: ['s1'], input: { rows: [] } });
    expect(stray.ok === false && stray.message).toBe('`input` is the data an output that takes input writes from: it needs `output` (list_outputs lists them).');
    const flatInput = await exportShapes({ pinnedProject: pinned, format: 'dxf', flat: true, input: { rows: [] } });
    expect(flatInput.ok === false && flatInput.message).toBe('The flat pattern takes no `input`: it goes with an output that lists `input: true` (list_outputs).');
    expect(posted).toEqual([]);
  });
});

describe('export — another output', () => {
  function registerObjectList(): void {
    const objects = defineProvider({ id: 'mcp-outputs-test:objects', compute: () => ({ objects: 3 }) });
    unregister.push(Providers.register(objects));
    unregister.push(Outputs.register(defineOutput({
      id: 'mcp-outputs-test:object-list',
      title: 'Object list',
      formats: ['json'],
      from: objects,
      options: { verbose: { type: 'boolean', label: 'Verbose' } },
      write: (data) => ({ files: [{ fileName: 'objects.json', data: JSON.stringify(data), mime: 'application/json' }] }),
    })));
  }

  it('sends its id, its arguments and its options as given, and hands back a JSON file as the file, not as a saved answer', async () => {
    registerObjectList();
    await serve(currentHost());
    const result = await exportShapes({ pinnedProject: pinned, format: 'json', output: 'mcp-outputs-test:object-list', args: { scope: 'all' }, options: { verbose: true } });
    expect(posted).toEqual([{ output: 'mcp-outputs-test:object-list', format: 'json', args: { scope: 'all' }, options: { verbose: true } }]);
    expect(ran).toEqual([{ id: 'mcp-outputs-test:object-list', request: { format: 'json', args: { scope: 'all' }, options: { verbose: true } } }]);
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    const data = result.data as { format: string; base64: string; mimeType: string };
    expect(data.format).toBe('json');
    expect(data.mimeType).toMatch(/^application\/json/);
    expect(Buffer.from(data.base64, 'base64').toString('utf8')).toBe('{"objects":3}');
  });

  it('hands an output that takes input the data given, as a workspace\'s page does; the engine refuses it for one that takes none', async () => {
    registerObjectList();
    unregister.push(Outputs.register(defineOutput({
      id: 'mcp-outputs-test:cut-list',
      title: 'Cut list',
      formats: ['csv'],
      input: true,
      write: (_data, _options, _format, { input }) => ({ files: [{ fileName: 'cuts.csv', data: (input as { rows: string[] }).rows.join('\n'), mime: 'text/csv' }] }),
    })));
    await serve(currentHost());
    const input = { rows: ['Shelf,600', 'Leg,720'] };
    const result = await exportShapes({ pinnedProject: pinned, format: 'csv', output: 'mcp-outputs-test:cut-list', input });
    expect(result.ok).toBe(true);
    expect(posted).toEqual([{ output: 'mcp-outputs-test:cut-list', format: 'csv', input }]);
    expect(ran).toEqual([{ id: 'mcp-outputs-test:cut-list', request: { format: 'csv', options: {}, input } }]);

    const refused = await exportShapes({ pinnedProject: pinned, format: 'json', output: 'mcp-outputs-test:object-list', input });
    expect(refused.ok).toBe(false);
    expect(refused.ok === false && refused.message).toContain('Object list (mcp-outputs-test:object-list) takes no input');
    expect(ran).toHaveLength(1);

    // Through MCP: the schema takes any JSON.
    const called = await call('export', { format: 'csv', output: 'mcp-outputs-test:cut-list', input: [1, 'two', null] });
    expect(called.isError).toBe(false);
    expect(posted[2]).toEqual({ output: 'mcp-outputs-test:cut-list', format: 'csv', input: [1, 'two', null] });
  });

  it('refuses an id the engine does not list, with the ids it does; and every output but the flat pattern on an engine that predates them', async () => {
    await serve(currentHost());
    const unknown = await exportShapes({ pinnedProject: pinned, format: 'dxf', output: 'nest' });
    expect(unknown.ok).toBe(false);
    if (unknown.ok) { return; }
    expect(unknown.code).toBe('invalid-input');
    expect(unknown.message).toBe('No output "nest". The outputs are: flat-manifest, flat-pattern. list_outputs lists them with their formats and options.');
    expect(unknown.details).toEqual({ outputs: ['flat-manifest', 'flat-pattern'] });
    await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
    await serve(predatingHost());
    const older = await exportShapes({ pinnedProject: pinned, format: 'json', output: 'nest' });
    expect(older.ok === false && older.code).toBe('invalid-input');
    expect(older.ok === false && older.message).toBe('No output "nest": the engine lists none.');
    expect(posted).toEqual([]);
  });
});

describe('the list_outputs tool', () => {
  it('is read-only and takes only the project; export takes output, args and options, and a format of any output', async () => {
    const server = buildServer();
    const client = await connectClient(server);
    try {
      const tools = (await client.listTools()).tools;
      const list = tools.find((t) => t.name === 'list_outputs')!;
      expect(list.annotations).toEqual({ readOnlyHint: true });
      expect(Object.keys(list.inputSchema.properties ?? {})).toEqual(['project']);
      expect(list.description).toContain('Write one with export');
      const exporter = tools.find((t) => t.name === 'export')!;
      const properties = exporter.inputSchema.properties as Record<string, any>;
      expect(properties.output.type).toBe('string');
      expect(properties.args.type).toBe('object');
      expect(properties.options.type).toBe('object');
      expect(properties).toHaveProperty('input');
      expect(properties.input.description).toContain('Refused by any other output.');
      expect(properties.format.type).toBe('string');
      expect(properties.format.enum).toBeUndefined();
      expect(exporter.description).toContain('list_outputs lists them, as the engine\'s GET /api/outputs does');
      expect(exporter.description).toContain('`flat: true` is `output: "flat-pattern"`');
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('answers the engine\'s list, as GET /api/outputs sends it', async () => {
    await serve(currentHost());
    const listed = await call('list_outputs', {});
    expect(listed.isError).toBe(false);
    expect(listed.payload).toEqual({ outputs: JSON.parse(JSON.stringify(Outputs.list())) });
    expect(listed.payload.outputs.map((o: { id: string }) => o.id)).toContain('flat-pattern');
  });

  it('lists none for an engine that predates outputs, and says export with flat: true still writes the flat pattern', async () => {
    await serve(predatingHost());
    const result = await listOutputs({ pinnedProject: pinned });
    expect(result).toEqual({
      ok: true,
      data: { outputs: [], note: 'This project\'s FluidCAD engine predates outputs: export with `flat: true` still writes the flat pattern.' },
    });
  });

  it('a call through MCP: output and options pass the schema and reach the engine', async () => {
    await serve(currentHost());
    const result = await call('export', { format: 'svg', output: 'flat-pattern', args: { part: 'Tray' }, options: { margin: 2 } });
    expect(result.isError).toBe(false);
    expect(result.payload).toMatchObject({ format: 'svg', text: 'drawn svg', part: 'Tray' });
    expect(posted).toEqual([{ output: 'flat-pattern', format: 'svg', args: { part: 'Tray' }, options: { margin: 2 } }]);
  });
});
