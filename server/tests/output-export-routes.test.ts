// Outputs through the server (WP 3.5): `GET /api/outputs` lists what the
// engine writes, and `POST /api/export` runs one in either spelling — the
// newer `{ output, format, args, options }` and the older flat pattern body
// `{ flat: true, … }`, which the route reads as the newer — so both give
// the same file, byte for byte. Layer tables come from the project's
// `fluidcad.json`, per output. The routes run on a scene the real engine
// built, behind a host that hands each call to its scene manager as
// `FluidCadServer` does, and behind one whose engine predates outputs.

import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import express from './fixtures/express.ts';
import { setupOC, render } from '../../lib/tests/setup.js';
import { FlatPattern } from '../../lib/oc/sheet-metal/flat-pattern.js';
import { FlatPatterns } from '../../lib/features/sheet-metal/flat-pattern-service.js';
import { FlatLayers } from '../../lib/io/drawing/flat-layers.js';
import { getSceneManager } from '../../lib/scene-manager.js';
import { viewerFaceIndex } from '../../lib/tests/helpers/sheet-metal-fixtures.js';
import { createExportRouter, FLAT_PART_HEADER, OUTPUT_INFO_HEADER } from '../src/routes/export.ts';
import { createFlatPatternRouter, slabsOf } from '../src/routes/flat-pattern.ts';
import { locatedIn } from './fixtures/profile-feature-routes.ts';
import sketch from '../../lib/core/sketch.js';
import extrude from '../../lib/core/extrude.js';
import part from '../../lib/core/part.js';
import insert from '../../lib/core/insert.js';
import property from '../../lib/core/property.js';
import sheetMetal from '../../lib/core/sheet-metal/sheet-metal.js';
import tab from '../../lib/core/sheet-metal/tab.js';
import flange from '../../lib/core/sheet-metal/flange.js';
import { line, circle } from '../../lib/core/2d/index.js';
import { defineOutput } from '../../lib/sdk/output.js';
import { Outputs } from '../../lib/sdk/output-registry.js';

const FILE = '/ws/tray.part.js';

/** Serves the export and flat pattern routes over `host`, in `project`. */
async function serve(host: unknown, project: string): Promise<{ base: string; close: () => Promise<void> }> {
  const app = express();
  // The server's own limit (server/src/index.ts), so a body is refused by the route, not by the parser.
  app.use(express.json({ limit: '50mb' }));
  app.use('/api', createExportRouter(host as never, project));
  app.use('/api', createFlatPatternRouter(host as never, project));
  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as { port: number };
  return {
    base: `http://127.0.0.1:${port}/api`,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  };
}

type Answer = { status: number; bytes: Buffer; body: any; headers: Headers };

async function post(url: string, body: unknown): Promise<Answer> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const bytes = Buffer.from(await res.arrayBuffer());
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(bytes.toString('utf-8'));
  } catch {
    // A file.
  }
  return { status: res.status, bytes, body: parsed, headers: res.headers };
}

async function get(url: string): Promise<{ status: number; body: any }> {
  const res = await fetch(url);
  return { status: res.status, body: await res.json() };
}

/** The headers both spellings must answer alike. */
function fileHeaders(answer: Answer): Record<string, string | null> {
  return Object.fromEntries(['content-type', 'content-disposition', FLAT_PART_HEADER, OUTPUT_INFO_HEADER, 'x-fluidcad-export-warnings']
    .map(name => [name, answer.headers.get(name)]));
}

/** The flat pattern's default layers a DXF draws on, in the table's order. */
function entityLayers(dxf: string): string[] {
  const lines = dxf.split(/\r?\n/);
  return FlatLayers.DEFAULTS.map(row => row.name).filter(layer => lines.some((text, i) => text === layer && lines[i - 1]?.trim() === '8'));
}

describe('outputs through the export route', () => {
  setupOC();
  const located = locatedIn(FILE);
  const projects: string[] = [];

  /** An empty project, or one whose `fluidcad.json` is `config`. */
  function project(config?: unknown): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'output-export-'));
    projects.push(dir);
    if (config !== undefined) {
      fs.writeFileSync(path.join(dir, 'fluidcad.json'), JSON.stringify(config));
    }
    return dir;
  }

  afterEach(() => {
    FlatPattern.clearCache();
    while (projects.length > 0) {
      fs.rmSync(projects.pop()!, { recursive: true, force: true });
    }
  });

  /**
   * A 100 × 60 tab, 2 thick (line 5), and a flange round its outline (line
   * 6). `host` hands each call to the engine's scene manager on that scene,
   * as `FluidCadServer` does; `predating` is the same without outputs, as
   * an engine from before them answers.
   */
  function tray() {
    located(sheetMetal(2), 3, 0);
    located(sketch('xy', () => {
      line([0, 0], [100, 0]);
      line([100, 0], [100, 60]);
      line([100, 60], [0, 60]);
      line([0, 60], [0, 0]);
    }), 4, 0);
    const base = located(tab(), 5, 11) as any;
    located(flange(20, base.endEdges()), 6, 0);
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const manager = getSceneManager();
    const predating = {
      getFlatPatterns: (fixed: any) => manager.flatPatterns(scene, fixed),
      exportFlatPattern: (req: any) => manager.exportFlatPattern(scene, { ...req, baseName: 'tray' }),
    };
    const host = {
      ...predating,
      listOutputs: () => manager.outputs(),
      runOutput: (id: string, req: any) => manager.runOutput(scene, id, { ...req, baseName: 'tray' }),
    };
    const [part] = FlatPatterns.of(scene);
    return { scene, host, predating, part };
  }

  it('GET /api/outputs lists flat-pattern with its formats and options; an engine that predates outputs lists none', async () => {
    const { host, predating } = tray();
    const served = await serve(host, project());
    const { status, body } = await get(`${served.base}/outputs`);
    expect(status).toBe(200);
    expect(body.outputs.map((output: any) => output.id)).toEqual(['flat-manifest', 'flat-pattern']);
    const flat = body.outputs.find((output: any) => output.id === 'flat-pattern');
    expect(flat).toMatchObject({ id: 'flat-pattern', title: 'Flat pattern', formats: ['dxf', 'svg'], from: 'flat-patterns', scenes: ['part', 'assembly'] });
    expect(Object.keys(flat.options)).toEqual(['layers', 'bendLines', 'strokeWidth', 'margin']);
    expect(flat.options.layers).toMatchObject({ type: 'layer-table', label: 'Layers', lineTypes: ['continuous', 'dashed', 'chain'] });
    expect(flat.options.layers.rows).toEqual(FlatLayers.DEFAULTS.map(row => ({ ...row, label: FlatLayers.LABELS[row.kind] })));
    expect(flat.options.bendLines).toMatchObject({ type: 'boolean', default: true, label: 'Bend lines' });
    expect(flat.options.strokeWidth).toMatchObject({ type: 'number', default: 0.25, min: 0, suffix: 'mm', formats: ['svg'] });
    expect(flat.options.margin).toMatchObject({ type: 'number', default: 5, min: 0, suffix: 'mm', formats: ['svg'] });
    const manifest = body.outputs.find((output: any) => output.id === 'flat-manifest');
    expect(manifest).toMatchObject({ title: 'Flat pattern manifest', formats: ['json'], from: 'flat-patterns', scenes: ['part', 'assembly'] });
    expect(manifest.options.files).toMatchObject({ type: 'radio', default: 'dxf', options: [{ value: 'dxf', label: 'DXF' }, { value: 'svg', label: 'SVG' }] });
    await served.close();

    const old = await serve(predating, project());
    expect(await get(`${old.base}/outputs`)).toEqual({ status: 200, body: { outputs: [] } });
    await old.close();
  });

  it('both spellings give the same file, byte for byte, as DXF and as SVG, sent or saved', async () => {
    const { host, part } = tray();
    const dir = project();
    const served = await serve(host, dir);
    const top = viewerFaceIndex(part.solid, part.model.walls[0].facesB[0]);
    const pairs: [Record<string, unknown>, Record<string, unknown>][] = [
      [{ format: 'dxf', flat: true }, { output: 'flat-pattern', format: 'dxf' }],
      [{ format: 'svg', flat: true }, { output: 'flat-pattern', format: 'svg' }],
      [
        { format: 'dxf', flat: true, part: 'Tab 1', fixed: { face: top }, layers: { outer: { name: 'CUT', color: 6 }, 'bend-extent': { export: true } } },
        { output: 'flat-pattern', format: 'dxf', args: { part: 'Tab 1', fixed: { face: top } }, options: { layers: { outer: { name: 'CUT', color: 6 }, 'bend-extent': { export: true } } } },
      ],
      [
        { format: 'svg', flat: true, part: part.solid.id, strokeWidth: 0.5, margin: 0 },
        { output: 'flat-pattern', format: 'svg', args: { part: part.solid.id }, options: { strokeWidth: 0.5, margin: 0 } },
      ],
    ];
    for (const [older, newer] of pairs) {
      const [a, b] = [await post(`${served.base}/export`, older), await post(`${served.base}/export`, newer)];
      expect([a.status, b.status], JSON.stringify(newer)).toEqual([200, 200]);
      expect(a.bytes.length).toBeGreaterThan(100);
      expect(Buffer.compare(a.bytes, b.bytes), JSON.stringify(newer)).toBe(0);
      expect(fileHeaders(b)).toEqual(fileHeaders(a));
    }
    const sent = await post(`${served.base}/export`, { output: 'flat-pattern', format: 'dxf' });
    expect(sent.headers.get('content-disposition')).toBe('attachment; filename="tray-flat.dxf"');
    expect(sent.headers.get(FLAT_PART_HEADER)).toBe('Tab%201');
    expect(JSON.parse(decodeURIComponent(sent.headers.get(OUTPUT_INFO_HEADER)!))).toEqual({ part: 'Tab 1' });

    const savedOld = await post(`${served.base}/export`, { format: 'dxf', flat: true, saveAsPath: 'old.dxf' });
    const savedNew = await post(`${served.base}/export`, { output: 'flat-pattern', format: 'dxf', saveAsPath: 'new.dxf' });
    expect(savedOld.body).toMatchObject({ part: 'Tab 1', bytesWritten: sent.bytes.length });
    expect({ ...savedNew.body, savedTo: undefined }).toEqual({ ...savedOld.body, savedTo: undefined });
    expect(Buffer.compare(fs.readFileSync(path.join(dir, 'old.dxf')), fs.readFileSync(path.join(dir, 'new.dxf')))).toBe(0);
    expect(Buffer.compare(fs.readFileSync(path.join(dir, 'new.dxf')), sent.bytes)).toBe(0);
    await served.close();
  });

  it('an engine that predates outputs writes the same flat pattern in either spelling', async () => {
    const { host, predating, part } = tray();
    const [current, old] = [await serve(host, project()), await serve(predating, project())];
    const top = viewerFaceIndex(part.solid, part.model.walls[0].facesB[0]);
    for (const body of [
      { output: 'flat-pattern', format: 'dxf', args: { fixed: { face: top } }, options: { bendLines: false } },
      { output: 'flat-pattern', format: 'svg', options: { layers: { inner: { color: 3 } }, margin: 1 } },
    ]) {
      const [a, b] = [await post(`${current.base}/export`, body), await post(`${old.base}/export`, body)];
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(Buffer.compare(a.bytes, b.bytes)).toBe(0);
      expect(fileHeaders(b)).toEqual(fileHeaders(a));
    }
    const older = await post(`${old.base}/export`, { format: 'dxf', flat: true });
    expect(Buffer.compare(older.bytes, (await post(`${current.base}/export`, { output: 'flat-pattern', format: 'dxf' })).bytes)).toBe(0);
    expect(await post(`${old.base}/export`, { output: 'nest', format: 'dxf' })).toMatchObject({
      status: 400, body: { error: 'No output "nest": this project\'s engine predates outputs, and writes the flat pattern (flat-pattern) alone.', outputs: ['flat-pattern'] },
    });
    expect(await post(`${old.base}/export`, { output: 'flat-pattern', format: 'dxf', options: { bendLines: 'off' } })).toMatchObject({
      status: 400, body: { error: 'bendLines must be true or false.' },
    });
    await Promise.all([current.close(), old.close()]);
  });

  it('refuses an unknown output and a format the output does not write with 400s that list what there is', async () => {
    const { host } = tray();
    const served = await serve(host, project());
    expect(await post(`${served.base}/export`, { output: 'nest', format: 'dxf' })).toMatchObject({
      status: 400, body: { error: 'No output "nest". The outputs are: flat-manifest, flat-pattern.', outputs: ['flat-manifest', 'flat-pattern'] },
    });
    expect(await post(`${served.base}/export`, { output: 'flat-pattern', format: 'step' })).toMatchObject({
      status: 400, body: { error: 'Flat pattern (flat-pattern) is written as DXF or SVG: format must be "dxf" or "svg".', formats: ['dxf', 'svg'] },
    });
    // Before anything is rendered too: the listing answers, not the scene.
    const empty = await serve({ ...host, runOutput: () => null, exportFlatPattern: () => null }, project());
    expect((await post(`${empty.base}/export`, { output: 'nest', format: 'dxf' })).status).toBe(400);
    expect(await post(`${empty.base}/export`, { output: 'flat-pattern', format: 'dxf' })).toMatchObject({ status: 404, body: { error: 'No active scene to export.' } });
    await Promise.all([served.close(), empty.close()]);
  });

  it('refuses a body of the wrong shape, and passes on what the engine refuses in its arguments, its options and its scene', async () => {
    const { host, part } = tray();
    const served = await serve(host, project());
    const cases: [Record<string, unknown>, number, Record<string, unknown>][] = [
      [{ output: '', format: 'dxf' }, 400, { error: 'output must be the id of an output, as GET /api/outputs lists them.' }],
      [{ output: 'flat-pattern' }, 400, { error: 'format must be one of the formats the output writes, as GET /api/outputs lists them.' }],
      [{ output: 'flat-pattern', format: 'dxf', part: 'Tab 1', plane: 'top' }, 400, {
        error: 'part, plane do not apply to an output export. It takes output, format, args and options (the output\'s arguments and options, by name), input (the data an output that takes input writes from) and saveAsPath.',
      }],
      [{ output: 'flat-pattern', format: 'dxf', args: ['Tab 1'] }, 400, { error: 'args must be an object of the output\'s arguments by name.' }],
      [{ output: 'flat-pattern', format: 'dxf', options: 'layers' }, 400, { error: 'options must be an object of the output\'s options by name.' }],
      [{ output: 'flat-pattern', format: 'dxf', saveAsPath: 3 }, 400, { error: 'saveAsPath must be a string.' }],
      [{ format: 'dxf', flat: true, output: 'flat-pattern' }, 400, {
        error: 'flat: true is the older spelling of output: "flat-pattern", and output belongs to the newer one: send one spelling.',
      }],
      [{ output: 'flat-pattern', format: 'dxf', options: { layers: { etch: { color: 3 } } } }, 400, {
        error: 'layers: Unknown kind of line "etch": the rows are outer, inner, bend-up, bend-down, bend-extent.',
      }],
      [{ output: 'flat-pattern', format: 'dxf', options: { bendline: false } }, 400, {
        error: 'flat-pattern has no option "bendline": its options are layers, bendLines, strokeWidth, margin.',
      }],
      [{ output: 'flat-pattern', format: 'dxf', options: { margin: 2 } }, 400, { error: 'margin applies to SVG only, not to DXF.' }],
      [{ output: 'flat-pattern', format: 'dxf', args: { part: 'Lid' } }, 400, { error: 'No sheet metal part "Lid". The parts are: Tab 1.', parts: ['Tab 1'] }],
      [{ output: 'flat-pattern', format: 'dxf', args: { fixed: { face: viewerFaceIndex(part.solid, part.model.bends[0].facesA[0]) } } }, 422, {
        error: 'This face is a bend, not a flat wall.\nHint: Pick the top or bottom face of a wall.',
      }],
    ];
    for (const [body, status, answer] of cases) {
      expect(await post(`${served.base}/export`, body), JSON.stringify(body)).toMatchObject({ status, body: answer });
    }
    await served.close();
  });

  it('input: an output that takes it writes from the body\'s input, afresh at every request; any other output, and the older spelling, refuse one', async () => {
    const { host, predating } = tray();
    const writes: unknown[] = [];
    const unregister = Outputs.register(defineOutput({
      id: 'route-cut-list', title: 'Cut list', formats: ['csv'], input: true,
      write: (data, _options, format, { baseName, input }) => {
        writes.push({ data, input });
        const rows = (input as { rows: [string, number][] }).rows;
        return { files: [{ fileName: `${baseName}-cuts.${format}`, data: rows.map(row => row.join(',')).join('\n'), mime: 'text/csv' }] };
      },
    }));
    try {
      const dir = project();
      const served = await serve(host, dir);
      const listed = (await get(`${served.base}/outputs`)).body.outputs.find((output: any) => output.id === 'route-cut-list');
      expect(listed).toEqual({ id: 'route-cut-list', title: 'Cut list', formats: ['csv'], input: true, options: {}, scenes: ['part', 'assembly'] });

      const first = await post(`${served.base}/export`, { output: 'route-cut-list', format: 'csv', input: { rows: [['Shelf', 600]] } });
      expect(first.status).toBe(200);
      expect(first.bytes.toString('utf-8')).toBe('Shelf,600');
      expect(first.headers.get('content-disposition')).toBe('attachment; filename="tray-cuts.csv"');
      // The same request with another input: another file, never the first one kept.
      const second = await post(`${served.base}/export`, { output: 'route-cut-list', format: 'csv', input: { rows: [['Top', 800], ['Leg', 720]] } });
      expect(second.bytes.toString('utf-8')).toBe('Top,800\nLeg,720');
      expect(writes).toEqual([{ data: undefined, input: { rows: [['Shelf', 600]] } }, { data: undefined, input: { rows: [['Top', 800], ['Leg', 720]] } }]);
      const saved = await post(`${served.base}/export`, { output: 'route-cut-list', format: 'csv', input: { rows: [['Side', 400]] }, saveAsPath: 'cuts.csv' });
      expect(saved.body).toMatchObject({ bytesWritten: 8 });
      expect(fs.readFileSync(path.join(dir, 'cuts.csv'), 'utf-8')).toBe('Side,400');

      const refusals: [Record<string, unknown>, Record<string, unknown>][] = [
        [{ output: 'flat-pattern', format: 'dxf', input: { rows: [] } }, {
          error: 'Flat pattern (flat-pattern) takes no input: only an output that declares input: true reads the data a request hands it.',
        }],
        [{ output: 'route-cut-list', format: 'csv', input: 'x'.repeat(1024 * 1024) }, { error: 'input must be at most 1048576 bytes as JSON (1 MiB).' }],
        [{ format: 'dxf', flat: true, input: { rows: [] } }, {
          error: 'flat: true is the older spelling of output: "flat-pattern", and input belongs to the newer one: send one spelling.',
        }],
      ];
      for (const [body, answer] of refusals) {
        expect(await post(`${served.base}/export`, body), JSON.stringify(body).slice(0, 120)).toMatchObject({ status: 400, body: answer });
      }
      expect(writes).toHaveLength(3);
      await served.close();

      // An engine that predates outputs writes the flat pattern alone, which takes no input.
      const old = await serve(predating, project());
      expect(await post(`${old.base}/export`, { output: 'flat-pattern', format: 'dxf', input: [1] })).toMatchObject({
        status: 400, body: { error: 'The flat pattern (flat-pattern) takes no input.' },
      });
      await old.close();
    } finally {
      unregister();
    }
  });

  it('on an assembly: lists each sheet metal part once with its quantity, writes a flat a part, and the manifest beside them', async () => {
    getSceneManager().startScene();
    const scene = getSceneManager().startAssemblyScene();
    const trayPart = part('tray', () => {
      sheetMetal(2);
      const base = tab(sketch('xy', () => {
        line([0, 0], [100, 0]);
        line([100, 0], [100, 60]);
        line([100, 60], [0, 60]);
        line([0, 60], [0, 0]);
      })) as any;
      flange(20, base.endEdges());
      property('Finish', 'finish', 'powder');
    }).material('fluidcad-steel-1020');
    const platePart = part('plate', () => {
      sheetMetal(1.5);
      tab(sketch('xy', () => {
        line([0, 0], [80, 0]);
        line([80, 0], [80, 40]);
        line([80, 40], [0, 40]);
        line([0, 40], [0, 0]);
      }));
    });
    insert(trayPart).grounded();
    insert(trayPart).translate(200, 0, 0);
    insert(platePart).translate(0, 200, 0);
    render();
    const manager = getSceneManager();
    const host = {
      getFlatPatterns: (fixed: any) => manager.flatPatterns(scene, fixed),
      exportFlatPattern: (req: any) => manager.exportFlatPattern(scene, { ...req, baseName: 'rig' }),
      listOutputs: () => manager.outputs(),
      runOutput: (id: string, req: any) => manager.runOutput(scene, id, { ...req, baseName: 'rig' }),
    };
    const served = await serve(host, project());

    const listed = await get(`${served.base}/flat-pattern`);
    expect(listed.status).toBe(200);
    expect(listed.body.parts.map((p: any) => [p.label, p.quantity, p.instances.map((i: any) => i.id)])).toEqual([
      ['tray', 2, ['inst-0', 'inst-1']],
      ['plate', 1, ['inst-2']],
    ]);

    const tray = await post(`${served.base}/export`, { output: 'flat-pattern', format: 'dxf', args: { part: 'tray' } });
    expect(tray.status).toBe(200);
    expect(tray.headers.get('content-disposition')).toBe('attachment; filename="rig-tray-flat.dxf"');
    expect(tray.headers.get(FLAT_PART_HEADER)).toBe('tray');
    expect(JSON.parse(decodeURIComponent(tray.headers.get(OUTPUT_INFO_HEADER)!))).toEqual({ part: 'tray', quantity: 2 });
    // The older spelling writes the same file.
    expect(Buffer.compare((await post(`${served.base}/export`, { format: 'dxf', flat: true, part: 'tray' })).bytes, tray.bytes)).toBe(0);
    expect(await post(`${served.base}/export`, { output: 'flat-pattern', format: 'dxf' })).toMatchObject({
      status: 400, body: { error: 'This model has 2 sheet metal parts; say which to export (part): tray, plate.', parts: ['tray', 'plate'] },
    });

    const manifest = await post(`${served.base}/export`, { output: 'flat-manifest', format: 'json' });
    expect(manifest.status).toBe(200);
    expect(manifest.headers.get('content-type')).toMatch(/^application\/json/);
    expect(manifest.headers.get('content-disposition')).toBe('attachment; filename="rig-flat-manifest.json"');
    expect(manifest.body.unit).toBe('mm');
    expect(manifest.body.parts.map((row: any) => [row.part, row.file, row.quantity, row.material, row.properties, row.thickness, row.origin])).toEqual([
      ['tray', 'rig-tray-flat.dxf', 2, 'fluidcad-steel-1020', { finish: 'powder' }, 2, [expect.closeTo(-16.5553, 3), expect.closeTo(-16.5553, 3)]],
      ['plate', 'rig-plate-flat.dxf', 1, null, {}, 1.5, [0, 0]],
    ]);
    const svgNames = await post(`${served.base}/export`, { output: 'flat-manifest', format: 'json', options: { files: 'svg' } });
    expect(svgNames.body.parts.map((row: any) => row.file)).toEqual(['rig-tray-flat.svg', 'rig-plate-flat.svg']);
    expect(await post(`${served.base}/export`, { output: 'flat-manifest', format: 'dxf' })).toMatchObject({
      status: 400, body: { error: 'Flat pattern manifest (flat-manifest) is written as JSON: format must be "json".' },
    });
    await served.close();
  });

  it('slabs: a plain plate is listed and written only when the request asks, in the query, in args and in the older body', async () => {
    expect(slabsOf(undefined)).toEqual({ slabs: false });
    expect(slabsOf('false')).toEqual({ slabs: false });
    expect(slabsOf('true')).toEqual({ slabs: true });
    expect(slabsOf('1')).toEqual({ error: 'slabs: send true or false. True unfolds the plain flat plates too, those no sheet metal tool built.' });
    // Two bodies no sheet metal tool built: an 80 × 40 plate 3 thick with a hole, and a cylinder.
    sketch('xy', () => {
      line([0, 0], [80, 0]);
      line([80, 0], [80, 40]);
      line([80, 40], [0, 40]);
      line([0, 40], [0, 0]);
      circle([20, 20], 10);
    });
    extrude(3);
    sketch('xy', () => { circle([200, 0], 30); });
    extrude(50);
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const manager = getSceneManager();
    const host = {
      getFlatPatterns: (fixed: any, options: any) => manager.flatPatterns(scene, fixed, options),
      exportFlatPattern: (req: any) => manager.exportFlatPattern(scene, { ...req, baseName: 'kit' }),
      listOutputs: () => manager.outputs(),
      runOutput: (id: string, req: any) => manager.runOutput(scene, id, { ...req, baseName: 'kit' }),
    };
    const served = await serve(host, project());

    // Not asked for: the answers there have always been.
    expect(await get(`${served.base}/flat-pattern`)).toEqual({ status: 200, body: { parts: [] } });
    expect(await get(`${served.base}/flat-pattern?slabs=false`)).toEqual({ status: 200, body: { parts: [] } });
    expect(await post(`${served.base}/export`, { output: 'flat-pattern', format: 'dxf' })).toMatchObject({
      status: 400, body: { error: 'This model has no sheet metal part to unfold.' },
    });
    expect(await get(`${served.base}/flat-pattern?slabs=yes`)).toMatchObject({ status: 400, body: { error: expect.stringMatching(/^slabs: send true or false/) } });

    const listed = await get(`${served.base}/flat-pattern?slabs=true`);
    expect(listed.status).toBe(200);
    expect(listed.body.parts.map((p: any) => [p.label, p.slab, p.thickness, p.size, p.error?.reason ?? null])).toEqual([
      ['Extrude 1', true, 3, { width: 80, height: 40 }, null],
      ['Extrude 2', true, 0, null, 'not-a-slab'],
    ]);
    expect(listed.body.parts[0].area).toBeCloseTo(80 * 40 - Math.PI * 25, 3);

    // The one plate is the part to write: the cylinder is not counted among them.
    const newer = await post(`${served.base}/export`, { output: 'flat-pattern', format: 'dxf', args: { slabs: true } });
    expect(newer.status).toBe(200);
    expect(newer.headers.get('content-disposition')).toBe('attachment; filename="kit-flat.dxf"');
    expect(newer.headers.get(FLAT_PART_HEADER)).toBe('Extrude%201');
    expect(entityLayers(newer.bytes.toString('utf-8'))).toEqual(['OUTER', 'INNER']);
    const older = await post(`${served.base}/export`, { format: 'dxf', flat: true, slabs: true });
    expect(Buffer.compare(older.bytes, newer.bytes)).toBe(0);
    expect(fileHeaders(older)).toEqual(fileHeaders(newer));
    // An engine that predates outputs is handed it in its own request.
    const alone = await serve({ getFlatPatterns: host.getFlatPatterns, exportFlatPattern: host.exportFlatPattern }, project());
    expect(Buffer.compare((await post(`${alone.base}/export`, { format: 'dxf', flat: true, slabs: true })).bytes, newer.bytes)).toBe(0);
    await alone.close();

    const cylinder = await post(`${served.base}/export`, { output: 'flat-pattern', format: 'dxf', args: { slabs: true, part: 'Extrude 2' } });
    expect(cylinder).toMatchObject({ status: 422, body: { error: expect.stringMatching(/^This body is not a flat sheet: /) } });
    expect(await post(`${served.base}/export`, { format: 'dxf', flat: true, slabs: 'yes' })).toMatchObject({
      status: 400, body: { error: 'slabs must be true or false: true unfolds the plain flat plates too, those no sheet metal tool built.' },
    });

    const manifest = await post(`${served.base}/export`, { output: 'flat-manifest', format: 'json', args: { slabs: true } });
    expect(manifest.status).toBe(200);
    expect(manifest.body.parts.map((row: any) => [row.part, row.file, row.quantity, row.thickness])).toEqual([['Extrude 1', 'kit-flat.dxf', 1, 3]]);
    expect(JSON.parse(decodeURIComponent(manifest.headers.get('x-fluidcad-export-warnings')!))).toEqual([
      expect.stringMatching(/^Extrude 2 is left out: This body is not a flat sheet: /),
    ]);
    await served.close();
  });

  it('several plates of one part: every flat the route lists is sent under a name of its own, in either spelling, and the manifest names them', async () => {
    part('Plates', () => {
      for (const [at, width] of [[0, 10], [20, 11], [40, 12]]) {
        sketch('xy', () => {
          line([at, 0], [at + width, 0]);
          line([at + width, 0], [at + width, 8]);
          line([at + width, 8], [at, 8]);
          line([at, 8], [at, 0]);
        });
        extrude(1).new();
      }
    });
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const manager = getSceneManager();
    const host = {
      getFlatPatterns: (fixed: any, options: any) => manager.flatPatterns(scene, fixed, options),
      exportFlatPattern: (req: any) => manager.exportFlatPattern(scene, { ...req, baseName: 'plates' }),
      listOutputs: () => manager.outputs(),
      runOutput: (id: string, req: any) => manager.runOutput(scene, id, { ...req, baseName: 'plates' }),
    };
    const served = await serve(host, project());
    const listed = (await get(`${served.base}/flat-pattern?slabs=true`)).body.parts;
    expect(listed.map((view: any) => [view.label, view.size.width])).toEqual([['Plates', 10], ['Plates', 11], ['Plates', 12]]);
    for (const format of ['svg', 'dxf']) {
      const names = [`plates-plates-flat.${format}`, `plates-plates-2-flat.${format}`, `plates-plates-3-flat.${format}`];
      for (const [at, view] of listed.entries()) {
        const newer = await post(`${served.base}/export`, { output: 'flat-pattern', format, args: { part: view.shapeId, slabs: true } });
        expect(newer.headers.get('content-disposition')).toBe(`attachment; filename="${names[at]}"`);
        const older = await post(`${served.base}/export`, { format, flat: true, part: view.shapeId, slabs: true });
        expect(fileHeaders(older)).toEqual(fileHeaders(newer));
      }
      const manifest = await post(`${served.base}/export`, { output: 'flat-manifest', format: 'json', args: { slabs: true }, options: { files: format } });
      expect(manifest.body.parts.map((row: any) => [row.file, row.size.width])).toEqual([[names[0], 10], [names[1], 11], [names[2], 12]]);
    }
    await served.close();
  });

  it('bendLines: false leaves both bend lines out, over the layer table', async () => {
    const { host } = tray();
    const served = await serve(host, project());
    const plain = await post(`${served.base}/export`, { output: 'flat-pattern', format: 'dxf' });
    const bare = await post(`${served.base}/export`, { output: 'flat-pattern', format: 'dxf', options: { bendLines: false } });
    expect(entityLayers(plain.bytes.toString('utf-8'))).toEqual(['OUTER', 'BEND_UP']);
    expect(entityLayers(bare.bytes.toString('utf-8'))).toEqual(['OUTER']);
    const forced = await post(`${served.base}/export`, {
      output: 'flat-pattern', format: 'dxf', options: { layers: { 'bend-up': { export: false } }, bendLines: true },
    });
    expect(Buffer.compare(forced.bytes, plain.bytes)).toBe(0);
    await served.close();
  });

  it('reads the project\'s layer table per output: flatExport.layers, then outputs.flat-pattern.layers over it, cell by cell', async () => {
    const { host } = tray();
    const saved = await serve(host, project({
      flatExport: { layers: { outer: { name: 'CUT', color: 6 }, inner: { color: 2 } } },
      outputs: { 'flat-pattern': { layers: { outer: { color: 3 } } } },
    }));
    const bare = await serve(host, project());
    const merged = { outer: { name: 'CUT', color: 3 }, inner: { color: 2 } };
    const fromProject = await post(`${saved.base}/export`, { output: 'flat-pattern', format: 'dxf' });
    const asked = await post(`${bare.base}/export`, { output: 'flat-pattern', format: 'dxf', options: { layers: merged } });
    expect(Buffer.compare(fromProject.bytes, asked.bytes)).toBe(0);
    expect(fromProject.bytes.toString('utf-8')).toContain('CUT');
    // The request's changes go over the project's.
    const over = await post(`${saved.base}/export`, { format: 'dxf', flat: true, layers: { outer: { name: 'LASER' } } });
    const overAsked = await post(`${bare.base}/export`, { output: 'flat-pattern', format: 'dxf', options: { layers: { ...merged, outer: { name: 'LASER', color: 3 } } } });
    expect(Buffer.compare(over.bytes, overAsked.bytes)).toBe(0);
    // The dialog's table reads where the export reads.
    expect((await get(`${saved.base}/project/flat-export`)).body.overrides).toEqual(merged);
    await Promise.all([saved.close(), bare.close()]);

    // A place that cannot be used is left out, and the export says so.
    const broken = await serve(host, project({
      flatExport: { layers: { outer: { name: 'CUT' } } },
      outputs: { 'flat-pattern': { layers: { outer: { color: 0 } } } },
    }));
    const warned = await post(`${broken.base}/export`, { output: 'flat-pattern', format: 'dxf' });
    expect(warned.status).toBe(200);
    expect(JSON.parse(decodeURIComponent(warned.headers.get('x-fluidcad-export-warnings')!))[0]).toMatch(
      /^fluidcad\.json outputs\.flat-pattern\.layers: Outer outline: the colour .* That table was left out\.$/,
    );
    expect(warned.bytes.toString('utf-8')).toContain('CUT');
    await broken.close();
  });
});
