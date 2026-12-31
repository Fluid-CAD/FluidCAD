import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../src/server.ts';
import { registryFilePath } from '../src/discovery.ts';
import {
  addBreakpoint,
  clearBreakpoints,
  exportShapes,
  EXPORT_PLANES,
  importStep,
  packPackage,
  recompute,
  rollbackTo,
} from '../src/tools/engine.ts';
import type { RegistryEntry } from '../src/types.ts';

let fakeHome: string;
let homeSpy: ReturnType<typeof vi.spyOn>;
let fakeServer: http.Server | null = null;
let fakePort = 0;
let project: string;
let requests: { method: string; url: string; body: string }[] = [];

type ExportConfig = {
  /** If set, the export route writes this many bytes to saveAsPath and
   *  returns JSON. If null, falls through to the default STEP body. */
  saveBytes?: Buffer | null;
  /** Override the binary body returned when saveAsPath is absent. */
  body?: Buffer;
  /** Content-type for the binary response. */
  contentType?: string;
  /** HTTP status to return. */
  status?: number;
  /** Last parsed body — populated after each call. */
  lastBody?: any;
  /** The `X-FluidCAD-Assembly-Poses` header an assembly export answers with. */
  posesSource?: string;
  /** The warnings an export answers with: a header on bytes, a field beside `savedTo`. */
  warnings?: unknown;
  /** The raw `X-FluidCAD-Export-Warnings` header, for a server that sends something unreadable. */
  rawWarningsHeader?: string;
  /** The `X-FluidCAD-Flat-Part` header a flat pattern export answers with (sent URI-encoded). */
  flatPart?: string;
  /**
   * The file on screen is a drawing file with these sheets: the fake then
   * answers as the server's sheet export does — one sheet a request, the
   * list of them for a drawing of several when none is named, the sheet
   * written in `X-FluidCAD-Output-Info` (or beside `savedTo`).
   */
  sheets?: { number: number; name: string; warnings?: string[]; fails?: string }[];
  /** Every export body, in order. */
  bodies?: any[];
};
let exportConfig: ExportConfig = {};

/** Extra fields the fake `/api/import-file` reports beside `success` and `fileName`. */
let importReply: Record<string, unknown> = {};

/** What the fake `/api/pack` answers: the archive, or a refusal. */
let packReply: { status: number; body: Buffer; headers: Record<string, string> } | null = null;

// What the scene-mutating routes report alongside `success`. Tests override
// it to simulate a render that completed with features left broken.
let renderReport: Record<string, unknown> = { state: 'rendered', objectErrors: [] };

function entry(overrides: Partial<RegistryEntry> = {}): RegistryEntry {
  return {
    projectPath: project,
    port: fakePort,
    pid: process.pid,
    version: '0.0.33',
    startedAt: '2026-05-20T12:00:00.000Z',
    ...overrides,
  };
}

function writeRegistry(entries: RegistryEntry[]): void {
  const dir = path.dirname(registryFilePath());
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(registryFilePath(), JSON.stringify({ schemaVersion: 1, instances: entries }));
}

function startFakeServer(): Promise<number> {
  return new Promise((resolve) => {
    fakeServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        requests.push({ method: req.method ?? '', url: req.url ?? '', body });
        const url = (req.url ?? '').split('?')[0];

        if (url === '/api/health') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: true, version: '0.0.33', projectPath: project, startedAt: 'x', pid: process.pid }));
          return;
        }

        if (url === '/api/recompute' || url === '/api/rollback') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ success: true, ...renderReport }));
          return;
        }

        if (url === '/api/add-breakpoint' || url === '/api/clear-breakpoints') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ success: true }));
          return;
        }

        if (url === '/api/import-file') {
          const parsed = JSON.parse(body);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ success: true, fileName: parsed.fileName?.replace(/\.(step|stp)$/i, ''), ...importReply }));
          return;
        }

        if (url === '/api/export') {
          const parsed = JSON.parse(body);
          exportConfig.lastBody = parsed;
          (exportConfig.bodies ??= []).push(parsed);
          if (exportConfig.sheets) {
            const sheets = exportConfig.sheets;
            const json = (code: number, payload: unknown) => {
              res.writeHead(code, { 'content-type': 'application/json' });
              res.end(JSON.stringify(payload));
            };
            const refused = ['shapeIds', 'assembly', 'plane'].filter((name) => parsed[name] !== undefined);
            if (refused.length > 0) {
              return json(400, { error: `${refused.join(', ')} does not apply to a drawing file: its views are set in the file` });
            }
            if (parsed.sheet === undefined && sheets.length > 1) {
              return json(400, { error: `The drawing has ${sheets.length} sheets and an export writes one`, sheets: sheets.map(({ number, name }) => ({ number, name })) });
            }
            const picked = parsed.sheet === undefined ? sheets[0] : sheets.find((sheet) => sheet.number === Number(parsed.sheet) || sheet.name === parsed.sheet);
            if (!picked) {
              return json(400, { error: `The drawing has no sheet ${parsed.sheet}.`, sheets: sheets.map(({ number, name }) => ({ number, name })) });
            }
            if (parsed.strict === true && picked.fails) {
              return json(422, { error: `Sheet ${picked.number} has a row that did not build: ${picked.fails}`, problems: [picked.fails] });
            }
            const info = { sheet: picked.number, name: picked.name, of: sheets.length };
            const svg = Buffer.from(parsed.format === 'dxf' ? `0\r\nSECTION\r\n999\r\n${picked.name}${parsed.text === 'outlines' ? ' outlines' : ''}\r\n0\r\nEOF\r\n` : `<svg><title>${picked.name}</title></svg>`);
            const warnings = [...(picked.fails ? [picked.fails] : []), ...(picked.warnings ?? [])];
            if (parsed.saveAsPath) {
              const target = path.resolve(project, parsed.saveAsPath);
              fs.writeFileSync(target, svg);
              return json(200, { savedTo: target, bytesWritten: svg.length, ...info, ...(warnings.length > 0 ? { warnings } : {}) });
            }
            res.writeHead(200, {
              'content-type': parsed.format === 'dxf' ? 'image/vnd.dxf' : 'image/svg+xml',
              'x-fluidcad-output-info': encodeURIComponent(JSON.stringify(info)),
              ...(warnings.length > 0 ? { 'x-fluidcad-export-warnings': encodeURIComponent(JSON.stringify(warnings)) } : {}),
            });
            res.end(svg);
            return;
          }
          const status = exportConfig.status ?? 200;
          const posesHeader: Record<string, string> = {
            ...(exportConfig.posesSource ? { 'x-fluidcad-assembly-poses': exportConfig.posesSource } : {}),
            ...(exportConfig.flatPart ? { 'x-fluidcad-flat-part': encodeURIComponent(exportConfig.flatPart) } : {}),
          };
          if (parsed.saveAsPath && exportConfig.saveBytes !== null) {
            const bytes = exportConfig.saveBytes ?? Buffer.from('ISO-10303-21;\nEND-ISO-10303-21;\n');
            // Mimic the real server: write to disk + return JSON.
            const target = path.resolve(project, parsed.saveAsPath);
            fs.writeFileSync(target, bytes);
            res.writeHead(status, { 'content-type': 'application/json', ...posesHeader });
            res.end(JSON.stringify({
              savedTo: target,
              bytesWritten: bytes.length,
              ...(exportConfig.warnings !== undefined ? { warnings: exportConfig.warnings } : {}),
            }));
            return;
          }
          const bin = exportConfig.body ?? Buffer.from('ISO-10303-21;\nEND-ISO-10303-21;\n');
          const ct = exportConfig.contentType
            ?? ({ step: 'application/step', stl: 'application/sla', dxf: 'image/vnd.dxf', svg: 'image/svg+xml' } as Record<string, string>)[parsed.format]
            ?? 'application/octet-stream';
          const warningsHeader: Record<string, string> = exportConfig.rawWarningsHeader !== undefined
            ? { 'x-fluidcad-export-warnings': exportConfig.rawWarningsHeader }
            : exportConfig.warnings !== undefined
              ? { 'x-fluidcad-export-warnings': encodeURIComponent(JSON.stringify(exportConfig.warnings)) }
              : {};
          res.writeHead(status, { 'content-type': ct, ...posesHeader, ...warningsHeader });
          res.end(bin);
          return;
        }

        if (url === '/api/pack' && packReply) {
          res.writeHead(packReply.status, packReply.headers);
          res.end(packReply.body);
          return;
        }

        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'not found' }));
      });
    });
    fakeServer.listen(0, '127.0.0.1', () => {
      const addr = fakeServer!.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve(port);
    });
  });
}

beforeEach(async () => {
  fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-mcp-engine-test-'));
  homeSpy = vi.spyOn(os, 'homedir').mockReturnValue(fakeHome);
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-engine-ws-'));
  project = fs.realpathSync(project);
  requests = [];
  exportConfig = {};
  importReply = {};
  renderReport = { state: 'rendered', objectErrors: [] };
  fakePort = await startFakeServer();
  writeRegistry([entry()]);
});

afterEach(async () => {
  homeSpy.mockRestore();
  fs.rmSync(fakeHome, { recursive: true, force: true });
  fs.rmSync(project, { recursive: true, force: true });
  if (fakeServer) {
    await new Promise<void>((resolve) => fakeServer!.close(() => resolve()));
    fakeServer = null;
  }
});

const BUILD_ERROR = {
  index: 2,
  id: 'obj-3',
  name: 'Fillet',
  uniqueKind: 'fillet-1',
  message: 'Failed to fillet edges',
  sourceLocation: { filePath: '/ws/part.fluid.js', line: 7, column: 1 },
};

describe('recompute', () => {
  it('POSTs /api/recompute asking for the change summary by default', async () => {
    const result = await recompute({});
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    const request = requests.find((r) => r.url === '/api/recompute');
    expect(request?.method).toBe('POST');
    expect(JSON.parse(request!.body)).toEqual({ awaitUi: true, changes: true });
    expect(result.data.state).toBe('rendered');
  });

  it('includeChanges: false leaves the change summary out', async () => {
    const result = await recompute({ includeChanges: false });
    expect(result.ok).toBe(true);
    expect(JSON.parse(requests.find((r) => r.url === '/api/recompute')!.body)).toEqual({ awaitUi: true });
  });

  it('surfaces the change summary the server reports', async () => {
    const changes = { rebuilt: [{ sceneObjectId: 'o1', name: 'Extrude', kind: 'extrude', shapes: 1 }], added: [], removed: [], reused: 0 };
    renderReport = { state: 'rendered', objectErrors: [], changes } as typeof renderReport;
    const result = await recompute({});
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    expect(result.data.changes).toEqual(changes);
  });

  it('surfaces features that failed to build', async () => {
    renderReport = { state: 'build-error', objectErrors: [BUILD_ERROR] };
    const result = await recompute({});
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    // A recompute that ran to completion over a broken feature is not a
    // success the agent can act on — it has to see which feature failed.
    expect(result.data.state).toBe('build-error');
    expect(result.data.objectErrors).toEqual([BUILD_ERROR]);
  });
});

describe('rollback_to', () => {
  it('POSTs the index to /api/rollback', async () => {
    const result = await rollbackTo({ index: 2 });
    expect(result.ok).toBe(true);
    const sent = requests.find((r) => r.url === '/api/rollback');
    expect(sent?.method).toBe('POST');
    expect(JSON.parse(sent!.body)).toEqual({ index: 2 });
  });

  it('surfaces features that failed to build inside the rollback scope', async () => {
    renderReport = { state: 'build-error', objectErrors: [BUILD_ERROR] };
    const result = await rollbackTo({ index: 2 });
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    expect(result.data.state).toBe('build-error');
    expect(result.data.objectErrors).toEqual([BUILD_ERROR]);
  });

  it('rejects a negative index', async () => {
    const result = await rollbackTo({ index: -1 });
    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('invalid-input');
  });

  it('rejects a non-integer index', async () => {
    const result = await rollbackTo({ index: 1.5 });
    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('invalid-input');
  });
});

describe('add_breakpoint', () => {
  it('normalizes file+line into sourceLocation', async () => {
    const result = await addBreakpoint({ file: '/abs/part.fluid.js', line: 12 });
    expect(result.ok).toBe(true);
    const sent = requests.find((r) => r.url === '/api/add-breakpoint');
    expect(JSON.parse(sent!.body)).toEqual({
      sourceLocation: { filePath: '/abs/part.fluid.js', line: 12 },
    });
  });

  it('rejects empty file', async () => {
    const result = await addBreakpoint({ file: '', line: 0 });
    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('invalid-input');
  });
});

describe('clear_breakpoints', () => {
  it('POSTs /api/clear-breakpoints', async () => {
    const result = await clearBreakpoints({});
    expect(result.ok).toBe(true);
    expect(requests.find((r) => r.url === '/api/clear-breakpoints')?.method).toBe('POST');
  });
});

describe('import_step', () => {
  it('reads the file, base64-encodes, and POSTs to /api/import-file', async () => {
    const stepFile = path.join(project, 'cube.step');
    const stepBytes = Buffer.from('ISO-10303-21;\nDATA;\nEND-ISO-10303-21;\n');
    fs.writeFileSync(stepFile, stepBytes);

    const result = await importStep({ path: stepFile });
    expect(result.ok).toBe(true);
    const sent = requests.find((r) => r.url === '/api/import-file');
    expect(sent?.method).toBe('POST');
    const parsed = JSON.parse(sent!.body);
    expect(parsed.fileName).toBe('cube.step');
    expect(Buffer.from(parsed.data, 'base64').equals(stepBytes)).toBe(true);
  });

  it('relays what a surface-only file held', async () => {
    const stepFile = path.join(project, 'hull.step');
    fs.writeFileSync(stepFile, 'ISO-10303-21;\nDATA;\nEND-ISO-10303-21;\n');
    importReply = { solidCount: 0, contents: { solids: 0, surfaces: 2, curves: 1 } };

    const result = await importStep({ path: stepFile });
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    expect(result.data).toMatchObject({ success: true, fileName: 'hull', solidCount: 0, contents: { solids: 0, surfaces: 2, curves: 1 } });
  });

  it('returns invalid-input for a missing file', async () => {
    const result = await importStep({ path: path.join(project, 'missing.step') });
    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('invalid-input');
  });
});

// The fake server has no `/api/outputs`: it is a server from before outputs,
// so `flat: true` sends the older body it takes. Against a server that lists
// outputs, `flat: true` is `output: "flat-pattern"` (tools.outputs.test.ts).
describe('export — a flat pattern (flat: true), on a server that predates outputs', () => {
  it('sends flat, part and layers, and says which part it unfolded', async () => {
    exportConfig.body = Buffer.from('0\nSECTION\n');
    exportConfig.flatPart = 'Tray — left';
    const result = await exportShapes({
      format: 'dxf',
      flat: true,
      part: 'Tray',
      layers: { outer: { color: 6 }, 'bend-up': { name: 'BEND', lineType: 'chain' } },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    expect(exportConfig.lastBody).toEqual({
      format: 'dxf', flat: true, part: 'Tray',
      layers: { outer: { color: 6 }, 'bend-up': { name: 'BEND', lineType: 'chain' } },
    });
    expect((result.data as { part?: string }).part).toBe('Tray — left');
    expect('plane' in exportConfig.lastBody).toBe(false);
    expect('resolution' in exportConfig.lastBody).toBe(false);
  });

  it('asks for the outputs first; output: "flat-pattern" sends the same older body, bendLines folded into the layers, and another output is refused', async () => {
    exportConfig.body = Buffer.from('0\nSECTION\n');
    await exportShapes({ format: 'dxf', flat: true, part: 'Tray', options: { bendLines: false } });
    const flat = exportConfig.lastBody;
    await exportShapes({ format: 'dxf', output: 'flat-pattern', args: { part: 'Tray' }, options: { bendLines: false } });
    expect(exportConfig.lastBody).toEqual(flat);
    expect(flat).toEqual({ format: 'dxf', flat: true, part: 'Tray', layers: { 'bend-up': { export: false }, 'bend-down': { export: false } } });
    expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual(['GET /api/outputs', 'POST /api/export', 'GET /api/outputs', 'POST /api/export']);
    const other = await exportShapes({ format: 'json', output: 'nest' });
    expect(other.ok === false && other.code).toBe('not-found');
    expect(other.ok === false && other.message).toBe('This project\'s FluidCAD server predates outputs: it writes the flat pattern alone (`flat: true`).');
    const extra = await exportShapes({ format: 'dxf', output: 'flat-pattern', options: { shade: true } });
    expect(extra.ok === false && extra.message).toMatch(/predates outputs, and its flat pattern has no options\.shade/);
    expect(requests.filter((r) => r.url === '/api/export')).toHaveLength(2);
  });

  it('hands an SVG back as text, with its page options, and saves where asked', async () => {
    exportConfig.body = Buffer.from('<svg/>');
    const svg = await exportShapes({ format: 'svg', flat: true, strokeWidth: 0.5, margin: 0 });
    expect(svg.ok).toBe(true);
    if (!svg.ok) { return; }
    expect((svg.data as { text: string }).text).toBe('<svg/>');
    expect(exportConfig.lastBody).toEqual({ format: 'svg', flat: true, strokeWidth: 0.5, margin: 0 });
    exportConfig.saveBytes = Buffer.from('0\nEOF\n');
    exportConfig.flatPart = 'Tray';
    const out = path.join(project, 'tray-flat.dxf');
    const saved = await exportShapes({ format: 'dxf', flat: true, saveAsPath: out });
    expect(saved.ok).toBe(true);
    if (!saved.ok) { return; }
    expect(saved.data).toMatchObject({ savedTo: out, bytesWritten: 6, part: 'Tray' });
  });

  it('refuses the options of a view or a solid, a format that is not a drawing, and part or layers without flat', async () => {
    const view = await exportShapes({ format: 'dxf', flat: true, plane: 'top', shapeIds: ['sh-1'] });
    expect(view.ok).toBe(false);
    if (view.ok) { return; }
    expect(view.code).toBe('invalid-input');
    expect(view.message).toBe('`shapeIds`, `plane` do not apply to a flat pattern. It takes `part`, `face` and `layers`.');
    const step = await exportShapes({ format: 'step', flat: true });
    expect(step.ok === false && step.message).toBe('A flat pattern is a DXF or an SVG: `format` must be "dxf" or "svg".');
    const page = await exportShapes({ format: 'dxf', flat: true, margin: 2 });
    expect(page.ok === false && page.message).toMatch(/describe an SVG's page/);
    const stray = await exportShapes({ format: 'dxf', shapeIds: ['sh-1'], plane: 'top', layers: { outer: { color: 3 } } });
    expect(stray.ok === false && stray.message).toBe('`part`, `face` and `layers` describe a flat pattern: they need `flat: true`.');
    const strayFace = await exportShapes({ format: 'dxf', shapeIds: ['sh-1'], plane: 'top', face: 3 });
    expect(strayFace.ok === false && strayFace.message).toBe('`part`, `face` and `layers` describe a flat pattern: they need `flat: true`.');
    expect(requests.filter((r) => r.url === '/api/export')).toHaveLength(0);
  });

  it('`face` goes as the request\'s fixed face of the part exported; one that is no index is refused before anything is sent', async () => {
    exportConfig.body = Buffer.from('0\nSECTION\n');
    exportConfig.flatPart = 'Tray';
    const turned = await exportShapes({ format: 'dxf', flat: true, part: 'Tray', face: 7 });
    expect(turned.ok).toBe(true);
    expect(exportConfig.lastBody).toEqual({ format: 'dxf', flat: true, part: 'Tray', fixed: { face: 7 } });
    const alone = await exportShapes({ format: 'svg', flat: true, face: 0 });
    expect(alone.ok).toBe(true);
    expect(exportConfig.lastBody).toEqual({ format: 'svg', flat: true, fixed: { face: 0 } });
    const sent = requests.filter((r) => r.url === '/api/export').length;
    for (const face of [-1, 1.5, '3' as unknown as number]) {
      const refused = await exportShapes({ format: 'dxf', flat: true, face });
      expect(refused.ok === false && refused.message).toBe('`face` must be the index of a face of the folded part: a whole number, 0 or more.');
    }
    expect(requests.filter((r) => r.url === '/api/export')).toHaveLength(sent);
    // A face that is no wall's: the engine's refusal comes back as it is.
    exportConfig.status = 422;
    exportConfig.contentType = 'application/json';
    exportConfig.body = Buffer.from(JSON.stringify({ error: 'This face is a bend, not a flat wall.\nHint: Pick the top or bottom face of a wall.' }));
    const onBend = await exportShapes({ format: 'dxf', flat: true, face: 5 });
    expect(onBend.ok === false && onBend.message).toMatch(/HTTP 422: .*This face is a bend, not a flat wall\..*Pick the top or bottom face of a wall\./);
  });

  it('relays the engine\'s refusal, naming the parts when the scene holds several', async () => {
    exportConfig.status = 400;
    exportConfig.contentType = 'application/json';
    exportConfig.body = Buffer.from(JSON.stringify({ error: 'The scene holds several sheet metal parts: name one with part.', parts: ['L bracket', 'U channel'] }));
    const result = await exportShapes({ format: 'dxf', flat: true });
    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('http-error');
    expect(result.message).toMatch(/HTTP 400: .*several sheet metal parts.*L bracket/);
  });
});

describe('export', () => {
  it('saveAsPath round-trip: server writes bytes; tool returns savedTo', async () => {
    const out = path.join(project, 'out.step');
    const result = await exportShapes({
      format: 'step',
      shapeIds: ['sh-1'],
      saveAsPath: out,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    const data = result.data as { savedTo: string; bytesWritten: number };
    expect(data.savedTo).toBe(out);
    expect(data.bytesWritten).toBeGreaterThan(0);
    const written = fs.readFileSync(out);
    expect(written.toString('utf8').startsWith('ISO-10303-21;')).toBe(true);
    expect(exportConfig.lastBody.resolution).toBe('medium');
  });

  it('without saveAsPath returns base64 + content-type', async () => {
    exportConfig.body = Buffer.from('solid mock\nendsolid mock\n');
    exportConfig.contentType = 'application/sla';
    const result = await exportShapes({ format: 'stl', shapeIds: ['sh-2'] });
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    const data = result.data as { format: string; mimeType: string; base64: string; bytes: number };
    expect(data.format).toBe('stl');
    expect(data.mimeType).toBe('application/sla');
    expect(Buffer.from(data.base64, 'base64').toString('utf8')).toContain('solid mock');
    expect(data.bytes).toBeGreaterThan(0);
  });

  it('forwards resolution and includeColors', async () => {
    const result = await exportShapes({
      format: 'stl',
      shapeIds: ['sh-2'],
      resolution: 'fine',
      includeColors: true,
    });
    expect(result.ok).toBe(true);
    expect(exportConfig.lastBody.resolution).toBe('fine');
    expect(exportConfig.lastBody.includeColors).toBe(true);
  });

  it('passes on the surfaces an STL left out', async () => {
    exportConfig.warnings = ['1 surface left out: a surface encloses no volume.'];
    const result = await exportShapes({ format: 'stl', shapeIds: ['sh-1', 'sheet-1'] });
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    expect((result.data as { warnings?: string[] }).warnings).toEqual(['1 surface left out: a surface encloses no volume.']);
  });

  it('relays the refusal to mesh surfaces alone', async () => {
    exportConfig.status = 422;
    exportConfig.contentType = 'application/json';
    exportConfig.body = Buffer.from(JSON.stringify({ error: 'STL cannot hold a surface: a surface encloses no volume.\nHint: Export surfaces as STEP.' }));
    const result = await exportShapes({ format: 'stl', shapeIds: ['sheet-1'] });
    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('http-error');
    expect(result.message).toMatch(/HTTP 422: .*Export surfaces as STEP/);
  });

  it('rejects an empty shapeIds array', async () => {
    const result = await exportShapes({ format: 'step', shapeIds: [] });
    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('invalid-input');
  });

  it('exports the whole assembly instead of listed shapes', async () => {
    const result = await exportShapes({ format: 'step', assembly: true });
    expect(result.ok).toBe(true);
    expect(exportConfig.lastBody.assembly).toEqual({});
    expect('shapeIds' in exportConfig.lastBody).toBe(false);
  });

  it('says where an assembly export\'s poses came from, saved or returned', async () => {
    for (const posesSource of ['solved', 'statement', 'live']) {
      exportConfig.posesSource = posesSource;
      const returned = await exportShapes({ format: 'step', assembly: true });
      expect(returned.ok && (returned.data as { posesSource?: string }).posesSource).toBe(posesSource);
      const saved = await exportShapes({ format: 'step', assembly: true, saveAsPath: path.join(project, 'rig.step') });
      expect(saved.ok && (saved.data as { posesSource?: string }).posesSource).toBe(posesSource);
    }
  });

  it('reports no poses source for a shape export or a value it does not know', async () => {
    const shapes = await exportShapes({ format: 'step', shapeIds: ['sh-1'] });
    expect(shapes.ok && 'posesSource' in (shapes.data as object)).toBe(false);

    exportConfig.posesSource = 'guessed';
    const unknown = await exportShapes({ format: 'step', assembly: true });
    expect(unknown.ok && 'posesSource' in (unknown.data as object)).toBe(false);
  });

  describe('the sheets of a drawing file', () => {
    const ONE = [{ number: 1, name: 'Sheet 1' }];
    const TWO = [{ number: 1, name: 'Overview' }, { number: 2, name: 'Details', fails: 'Broken: view(): got a number.', warnings: ['Plan: reaches beyond the sheet'] }];

    it('returns the one sheet of a drawing as its SVG source, with nothing but the format', async () => {
      exportConfig.sheets = ONE;
      const result = await exportShapes({ format: 'svg' });
      expect(result.ok).toBe(true);
      if (!result.ok) { return; }
      expect(result.data).toEqual({
        format: 'svg',
        mimeType: 'image/svg+xml',
        sheets: [{ sheet: 1, name: 'Sheet 1', of: 1, text: '<svg><title>Sheet 1</title></svg>', bytes: 33 }],
      });
      expect(exportConfig.bodies).toEqual([{ format: 'svg' }]);
    });

    it('returns every sheet of several, each asked for in turn, with its own warnings', async () => {
      exportConfig.sheets = TWO;
      const result = await exportShapes({ format: 'svg', strokeWidth: 0.5 });
      expect(result.ok).toBe(true);
      if (!result.ok) { return; }
      const { sheets } = result.data as { sheets: any[] };
      expect(sheets.map((sheet) => [sheet.sheet, sheet.name, sheet.of, sheet.text])).toEqual([
        [1, 'Overview', 2, '<svg><title>Overview</title></svg>'],
        [2, 'Details', 2, '<svg><title>Details</title></svg>'],
      ]);
      expect(sheets[0].warnings).toBeUndefined();
      expect(sheets[1].warnings).toEqual(['Broken: view(): got a number.', 'Plan: reaches beyond the sheet']);
      expect(exportConfig.bodies).toEqual([
        { format: 'svg', strokeWidth: 0.5 },
        { format: 'svg', strokeWidth: 0.5, sheet: 1 },
        { format: 'svg', strokeWidth: 0.5, sheet: 2 },
      ]);
    });

    it('returns the one sheet asked for, by number or by name', async () => {
      exportConfig.sheets = TWO;
      const byName = await exportShapes({ format: 'svg', sheet: 'Overview' });
      expect(byName.ok && (byName.data as any).sheets.map((sheet: any) => sheet.sheet)).toEqual([1]);
      const byNumber = await exportShapes({ format: 'svg', sheet: 2 });
      expect(byNumber.ok && (byNumber.data as any).sheets.map((sheet: any) => sheet.name)).toEqual(['Details']);
      expect(exportConfig.bodies).toEqual([{ format: 'svg', sheet: 'Overview' }, { format: 'svg', sheet: 2 }]);

      const none = await exportShapes({ format: 'svg', sheet: 7 });
      expect(none.ok).toBe(false);
      if (none.ok) { return; }
      expect(none.code).toBe('http-error');
      expect(none.message).toBe('HTTP 400: The drawing has no sheet 7.');
      expect(none.details).toMatchObject({ statusCode: 400, sheets: [{ number: 1, name: 'Overview' }, { number: 2, name: 'Details' }] });
    });

    it('fails with the problems when strict and a view did not build', async () => {
      exportConfig.sheets = TWO;
      const strict = await exportShapes({ format: 'svg', strict: true });
      expect(strict.ok).toBe(false);
      if (strict.ok) { return; }
      expect(strict.message).toBe('HTTP 422: Sheet 2 has a row that did not build: Broken: view(): got a number.');
      expect(strict.details).toMatchObject({ statusCode: 422, problems: ['Broken: view(): got a number.'] });
    });

    it('saves one sheet where asked, and several beside each other, numbered', async () => {
      exportConfig.sheets = TWO;
      const one = await exportShapes({ format: 'svg', sheet: 2, saveAsPath: 'details.svg' });
      expect(one.ok).toBe(true);
      if (!one.ok) { return; }
      expect((one.data as any).sheets).toEqual([{
        sheet: 2, name: 'Details', of: 2, savedTo: path.join(project, 'details.svg'), bytesWritten: 33,
        warnings: ['Broken: view(): got a number.', 'Plan: reaches beyond the sheet'],
      }]);

      fs.mkdirSync(path.join(project, 'out'));
      const saved = await exportShapes({ format: 'svg', saveAsPath: 'out/plate.svg' });
      expect(saved.ok).toBe(true);
      if (!saved.ok) { return; }
      expect((saved.data as any).sheets.map((sheet: any) => sheet.savedTo)).toEqual([
        path.join(project, 'out', 'plate-1.svg'),
        path.join(project, 'out', 'plate-2.svg'),
      ]);
      expect(fs.readFileSync(path.join(project, 'out', 'plate-2.svg'), 'utf8')).toBe('<svg><title>Details</title></svg>');
      expect(fs.existsSync(path.join(project, 'out', 'plate.svg'))).toBe(false);
    });

    it('returns the sheets as DXF the same way, with the text option, and saves them under .dxf', async () => {
      exportConfig.sheets = TWO;
      const result = await exportShapes({ format: 'dxf' });
      expect(result.ok).toBe(true);
      if (!result.ok) { return; }
      expect(result.data).toMatchObject({ format: 'dxf', mimeType: 'image/vnd.dxf' });
      expect((result.data as any).sheets.map((sheet: any) => [sheet.sheet, sheet.name, sheet.of, sheet.text])).toEqual([
        [1, 'Overview', 2, '0\r\nSECTION\r\n999\r\nOverview\r\n0\r\nEOF\r\n'],
        [2, 'Details', 2, '0\r\nSECTION\r\n999\r\nDetails\r\n0\r\nEOF\r\n'],
      ]);
      expect((result.data as any).sheets[1].warnings).toEqual(['Broken: view(): got a number.', 'Plan: reaches beyond the sheet']);
      expect(exportConfig.bodies).toEqual([{ format: 'dxf' }, { format: 'dxf', sheet: 1 }, { format: 'dxf', sheet: 2 }]);

      // `text` alone says a drawing's sheets are meant, and goes to the server with each request.
      exportConfig.bodies = [];
      const outlines = await exportShapes({ format: 'dxf', text: 'outlines', sheet: 'Overview', strict: true });
      expect(outlines.ok && (outlines.data as any).sheets[0].text).toBe('0\r\nSECTION\r\n999\r\nOverview outlines\r\n0\r\nEOF\r\n');
      expect(exportConfig.bodies).toEqual([{ format: 'dxf', strict: true, text: 'outlines', sheet: 'Overview' }]);

      fs.mkdirSync(path.join(project, 'cad'));
      const saved = await exportShapes({ format: 'dxf', saveAsPath: 'cad/plate.dxf' });
      expect(saved.ok).toBe(true);
      if (!saved.ok) { return; }
      expect((saved.data as any).sheets.map((sheet: any) => sheet.savedTo)).toEqual([
        path.join(project, 'cad', 'plate-1.dxf'),
        path.join(project, 'cad', 'plate-2.dxf'),
      ]);

      exportConfig.bodies = [];
      const bad = await exportShapes({ format: 'dxf', text: 'paths' as any });
      expect(bad.ok).toBe(false);
      if (!bad.ok) { expect(bad.code).toBe('invalid-input'); }
      expect(exportConfig.bodies).toEqual([]);
    });

    it('passes on what the server refuses of a model\'s view, and checks sheet and strict itself', async () => {
      exportConfig.sheets = ONE;
      const view = await exportShapes({ format: 'svg', sheet: 1, plane: 'top', shapeIds: ['sh-1'] });
      expect(view.ok).toBe(false);
      if (view.ok) { return; }
      expect(view.message).toBe('HTTP 400: shapeIds, plane does not apply to a drawing file: its views are set in the file');
      expect(exportConfig.bodies).toEqual([{ format: 'svg', sheet: 1, plane: 'top', shapeIds: ['sh-1'] }]);

      for (const bad of [{ sheet: 0 }, { sheet: 1.5 }, { sheet: ' ' }, { sheet: true as any }, { strict: 'yes' as any }]) {
        const result = await exportShapes({ format: 'svg', ...bad });
        expect(result.ok).toBe(false);
        if (!result.ok) { expect(result.code).toBe('invalid-input'); }
      }
      expect(exportConfig.bodies).toHaveLength(1);
    });

    it('says so when the file on screen is no drawing: a 2D export with nothing of a model to draw is refused by the server', async () => {
      // A server with a part on screen answers a sheet-less body with a file it has no sheet for.
      exportConfig.body = Buffer.from('<svg/>');
      const result = await exportShapes({ format: 'svg', sheet: 1 });
      expect(result.ok).toBe(false);
      if (result.ok) { return; }
      expect(result.message).toContain('The file on screen is not a drawing file');
      // A view of a part still goes as it always did.
      const part = await exportShapes({ format: 'svg', shapeIds: ['sh-1'], plane: 'top' });
      expect(part.ok && 'text' in (part.data as object)).toBe(true);
      expect(exportConfig.lastBody).toEqual({ format: 'svg', shapeIds: ['sh-1'], plane: 'top' });
    });
  });

  it('needs exactly one of shapeIds and assembly', async () => {
    const neither = await exportShapes({ format: 'step' });
    expect(neither.ok).toBe(false);
    if (!neither.ok) { expect(neither.code).toBe('invalid-input'); }
    const both = await exportShapes({ format: 'step', shapeIds: ['sh-1'], assembly: true });
    expect(both.ok).toBe(false);
    if (!both.ok) { expect(both.code).toBe('invalid-input'); }
  });

  it('rejects an invalid format', async () => {
    const result = await exportShapes({ format: 'obj' as any, shapeIds: ['sh-1'] });
    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('invalid-input');
  });

  describe('dxf — a drawing of the view on a plane', () => {
    it('sends the plane and the drawing options, and none of the mesh ones', async () => {
      exportConfig.body = Buffer.from('  0\r\nSECTION\r\n');
      const result = await exportShapes({ format: 'dxf', shapeIds: ['sh-1'], plane: 'front', hiddenLines: true, tangentEdges: false });
      expect(result.ok).toBe(true);
      if (!result.ok) { return; }
      expect(exportConfig.lastBody).toEqual({ format: 'dxf', shapeIds: ['sh-1'], plane: 'front', hiddenLines: true, tangentEdges: false });
      const data = result.data as { format: string; mimeType: string; base64: string };
      expect(data.format).toBe('dxf');
      expect(data.mimeType).toBe('image/vnd.dxf');
      expect(Buffer.from(data.base64, 'base64').toString('utf8')).toBe('  0\r\nSECTION\r\n');
      expect('warnings' in data).toBe(false);
    });

    it('takes every standard plane under its view name and its axis name', async () => {
      for (const plane of EXPORT_PLANES) {
        const result = await exportShapes({ format: 'dxf', shapeIds: ['sh-1'], plane });
        expect(result.ok).toBe(true);
        expect(exportConfig.lastBody.plane).toBe(plane);
      }
      expect([...EXPORT_PLANES].sort()).toEqual(['-xy', '-xz', '-yz', 'back', 'bottom', 'front', 'left', 'right', 'top', 'xy', 'xz', 'yz']);
    });

    it('requires the plane and lists the planes, before any request', async () => {
      for (const plane of [undefined, 'iso', 'TOP', 3]) {
        const result = await exportShapes({ format: 'dxf', shapeIds: ['sh-1'], plane: plane as any });
        expect(result.ok).toBe(false);
        if (result.ok) { continue; }
        expect(result.code).toBe('invalid-input');
        expect(result.message).toMatch(/`plane` is required for a DXF drawing.*top, bottom, front, back, right, left, xy/);
      }
      expect(requests.filter((r) => r.url === '/api/export')).toEqual([]);
    });

    it('refuses the 3D formats\' options on a drawing, and the drawing\'s options on a 3D format', async () => {
      for (const stray of [{ resolution: 'fine' }, { includeColors: true }, { scaleTo: 'mm' }] as const) {
        const result = await exportShapes({ format: 'dxf', shapeIds: ['sh-1'], plane: 'top', ...stray });
        expect(result.ok).toBe(false);
        if (result.ok) { continue; }
        expect(result.code).toBe('invalid-input');
        expect(result.message).toContain(Object.keys(stray)[0]);
        expect(result.message).toMatch(/not apply to a DXF drawing/);
      }
      for (const stray of [{ plane: 'top' }, { hiddenLines: true }, { tangentEdges: false }] as const) {
        const result = await exportShapes({ format: 'step', shapeIds: ['sh-1'], ...stray });
        expect(result.ok).toBe(false);
        if (result.ok) { continue; }
        expect(result.message).toMatch(/need `format: "dxf"` or `"svg"`/);
      }
      const notBoolean = await exportShapes({ format: 'dxf', shapeIds: ['sh-1'], plane: 'top', hiddenLines: 'yes' as any });
      expect(notBoolean.ok).toBe(false);
      expect(requests.filter((r) => r.url === '/api/export')).toEqual([]);
    });

    it('passes the drawing\'s warnings on, returned or saved', async () => {
      const warnings = ['2 curves were approximated by polylines: the kernel could not hand them over as splines.', 'größer — ünïcode'];
      exportConfig.warnings = warnings;
      const returned = await exportShapes({ format: 'dxf', shapeIds: ['sh-1'], plane: 'top' });
      expect(returned.ok && (returned.data as { warnings?: string[] }).warnings).toEqual(warnings);

      const out = path.join(project, 'plate-top.dxf');
      const saved = await exportShapes({ format: 'dxf', shapeIds: ['sh-1'], plane: 'top', saveAsPath: out });
      expect(saved.ok).toBe(true);
      if (!saved.ok) { return; }
      expect(saved.data).toEqual({ savedTo: out, bytesWritten: expect.any(Number), warnings });
      expect(exportConfig.lastBody).toEqual({ format: 'dxf', shapeIds: ['sh-1'], plane: 'top', saveAsPath: out });
    });

    it('reports no warnings for an empty list or a header it cannot read', async () => {
      exportConfig.warnings = [];
      const empty = await exportShapes({ format: 'dxf', shapeIds: ['sh-1'], plane: 'top' });
      expect(empty.ok && 'warnings' in (empty.data as object)).toBe(false);
      const savedEmpty = await exportShapes({ format: 'dxf', shapeIds: ['sh-1'], plane: 'top', saveAsPath: path.join(project, 'e.dxf') });
      expect(savedEmpty.ok && 'warnings' in (savedEmpty.data as object)).toBe(false);

      exportConfig.rawWarningsHeader = '%E0%A4%A';
      const unreadable = await exportShapes({ format: 'dxf', shapeIds: ['sh-1'], plane: 'top' });
      expect(unreadable.ok && 'warnings' in (unreadable.data as object)).toBe(false);
    });

    it('draws the whole assembly, and says where its parts were put', async () => {
      exportConfig.body = Buffer.from('dxf-bytes');
      exportConfig.contentType = 'image/vnd.dxf';
      exportConfig.posesSource = 'solved';
      const result = await exportShapes({ format: 'dxf', assembly: true, plane: 'top' });
      expect(exportConfig.lastBody).toEqual({ format: 'dxf', assembly: {}, plane: 'top' });
      expect(result.ok).toBe(true);
      if (!result.ok) { return; }
      expect(result.data).toMatchObject({ format: 'dxf', posesSource: 'solved', bytes: 9 });
    });
  });

  describe('svg — the same drawing, as text', () => {
    const SVG = '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 30">\n  <path d="M 0 30 L 40 30 L 40 0 L 0 0 Z"/>\n</svg>\n';

    it('sends the plane, the drawing options and the page options, and hands the SVG back as its source', async () => {
      exportConfig.body = Buffer.from(SVG);
      const result = await exportShapes({ format: 'svg', shapeIds: ['sh-1'], plane: 'front', hiddenLines: true, strokeWidth: 0.5, margin: 0 });
      expect(result.ok).toBe(true);
      if (!result.ok) { return; }
      expect(exportConfig.lastBody).toEqual({ format: 'svg', shapeIds: ['sh-1'], plane: 'front', hiddenLines: true, strokeWidth: 0.5, margin: 0 });
      // Text, not base64: the drawing is readable as it comes.
      expect(result.data).toEqual({ format: 'svg', mimeType: 'image/svg+xml', text: SVG, bytes: Buffer.byteLength(SVG) });
    });

    it('sends neither page option when none is given: the server has the defaults', async () => {
      exportConfig.body = Buffer.from(SVG);
      await exportShapes({ format: 'svg', shapeIds: ['sh-1'], plane: 'top' });
      expect(exportConfig.lastBody).toEqual({ format: 'svg', shapeIds: ['sh-1'], plane: 'top' });
    });

    it('requires the plane and lists the planes, before any request', async () => {
      const result = await exportShapes({ format: 'svg', shapeIds: ['sh-1'] });
      expect(result.ok).toBe(false);
      if (result.ok) { return; }
      expect(result.code).toBe('invalid-input');
      expect(result.message).toMatch(/`plane` is required for a SVG drawing.*top, bottom, front, back, right, left, xy/);
      expect(requests.filter((r) => r.url === '/api/export')).toEqual([]);
    });

    it('refuses a page it cannot draw on, the 3D formats\' options, and the page options on any other format', async () => {
      for (const bad of [{ strokeWidth: 0 }, { strokeWidth: -1 }, { strokeWidth: NaN }, { strokeWidth: '0.5' as any }]) {
        const result = await exportShapes({ format: 'svg', shapeIds: ['sh-1'], plane: 'top', ...bad });
        expect(result.ok).toBe(false);
        if (result.ok) { continue; }
        expect(result.message).toBe('`strokeWidth` must be a number of millimetres greater than 0.');
      }
      for (const bad of [{ margin: -1 }, { margin: Infinity }, { margin: '5' as any }]) {
        const result = await exportShapes({ format: 'svg', shapeIds: ['sh-1'], plane: 'top', ...bad });
        expect(result.ok).toBe(false);
        if (result.ok) { continue; }
        expect(result.message).toBe('`margin` must be a number of millimetres, 0 or more.');
      }
      const meshed = await exportShapes({ format: 'svg', shapeIds: ['sh-1'], plane: 'top', resolution: 'fine' });
      expect(meshed.ok).toBe(false);
      if (!meshed.ok) {
        expect(meshed.message).toMatch(/`resolution` does not apply to a SVG drawing.*`strokeWidth` and `margin`/);
      }
      for (const other of [{ format: 'dxf', plane: 'top' }, { format: 'step' }, { format: 'stl' }] as const) {
        for (const page of [{ strokeWidth: 0.5 }, { margin: 2 }]) {
          const result = await exportShapes({ shapeIds: ['sh-1'], ...other, ...page });
          expect(result.ok).toBe(false);
          if (result.ok) { continue; }
          expect(result.code).toBe('invalid-input');
          expect(result.message).toMatch(/need `format: "svg"`/);
        }
      }
      expect(requests.filter((r) => r.url === '/api/export')).toEqual([]);
    });

    it('passes the drawing\'s warnings on, returned or saved', async () => {
      const warnings = ['2 curves were approximated by polylines: the kernel could not hand them over as splines.'];
      exportConfig.warnings = warnings;
      exportConfig.body = Buffer.from(SVG);
      const returned = await exportShapes({ format: 'svg', shapeIds: ['sh-1'], plane: 'top' });
      expect(returned.ok && returned.data).toEqual({ format: 'svg', mimeType: 'image/svg+xml', text: SVG, bytes: Buffer.byteLength(SVG), warnings });

      const out = path.join(project, 'plate-top.svg');
      const saved = await exportShapes({ format: 'svg', shapeIds: ['sh-1'], plane: 'top', margin: 2, saveAsPath: out });
      expect(saved.ok).toBe(true);
      if (!saved.ok) { return; }
      expect(saved.data).toEqual({ savedTo: out, bytesWritten: expect.any(Number), warnings });
      expect(exportConfig.lastBody).toEqual({ format: 'svg', shapeIds: ['sh-1'], plane: 'top', margin: 2, saveAsPath: out });
    });

    it('draws the whole assembly as text, and says where its parts were put', async () => {
      exportConfig.body = Buffer.from('<svg/>');
      exportConfig.contentType = 'image/svg+xml';
      exportConfig.posesSource = 'solved';
      const result = await exportShapes({ format: 'svg', assembly: true, plane: 'top' });
      expect(exportConfig.lastBody).toEqual({ format: 'svg', assembly: {}, plane: 'top' });
      expect(result.ok).toBe(true);
      if (!result.ok) { return; }
      expect(result.data).toMatchObject({ format: 'svg', text: '<svg/>', posesSource: 'solved' });
    });
  });

  it('surfaces server 4xx as http-error', async () => {
    exportConfig.status = 400;
    exportConfig.body = Buffer.from(JSON.stringify({ error: 'bad' }));
    exportConfig.contentType = 'application/json';
    const result = await exportShapes({ format: 'step', shapeIds: ['sh-1'] });
    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('http-error');
  });
});

describe('pack', () => {
  const archive = Buffer.from('PK\u0003\u0004 a package archive');
  const contents = {
    features: [{ id: 'acme.standoff', exportName: 'standoff', module: 'features/standoff.feature.js' }],
    parts: [{ exportName: 'spacer', name: 'Spacer', module: 'parts/spacer.part.js', params: 1 }],
    assemblies: [],
    models: 1,
    docs: ['docs/standoff.md'],
  };
  const warnings = [
    {
      code: 'undocumented-fields',
      file: 'features/standoff.feature.js',
      message: 'features/standoff.feature.js: 1 field without a description — standoff: height. Give it a `description`.',
      fields: [{ kind: 'value', owner: 'standoff', name: 'height', label: 'Height', reason: 'missing' }],
    },
    {
      code: 'docs-link',
      file: 'docs/standoff.md',
      message: 'docs/standoff.md:3 links to ./gone.svg, which leads to no file the package ships.',
      target: './gone.svg',
      line: 3,
    },
  ];
  const archiveReply = (extra: Record<string, unknown> = { warnings }) => ({
    status: 200,
    body: Buffer.from(JSON.stringify({
      packageName: '@acme/kit',
      version: '0.1.0',
      fileName: 'acme-kit-0.1.0.fluidpkg',
      bytes: archive.length,
      contents,
      ...extra,
      archive: archive.toString('base64'),
    })),
    headers: { 'content-type': 'application/json' },
  });

  afterEach(() => {
    packReply = null;
  });

  it('saveAsPath: writes the archive there and returns savedTo with the package identity and contents', async () => {
    packReply = archiveReply();
    const out = path.join(project, 'acme-kit-0.1.0.fluidpkg');
    const result = await packPackage({ saveAsPath: out });
    expect(result).toEqual({
      ok: true,
      data: {
        savedTo: out,
        bytesWritten: archive.length,
        packageName: '@acme/kit',
        version: '0.1.0',
        fileName: 'acme-kit-0.1.0.fluidpkg',
        contents,
        warnings,
      },
    });
    expect(fs.readFileSync(out).equals(archive)).toBe(true);
    const request = requests.find((r) => r.url === '/api/pack')!;
    expect(request.method).toBe('POST');
    // The JSON form of the route: the archive beside its contents by folder.
    expect(JSON.parse(request.body)).toEqual({ format: 'json' });
  });

  it('without saveAsPath returns the archive inline as base64, with the contents', async () => {
    packReply = archiveReply();
    const result = await packPackage({});
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    const data = result.data as { mimeType: string; base64: string; bytes: number; fileName: string; contents: unknown };
    expect(data.mimeType).toBe('application/zip');
    expect(Buffer.from(data.base64, 'base64').equals(archive)).toBe(true);
    expect(data.bytes).toBe(archive.length);
    expect(data.fileName).toBe('acme-kit-0.1.0.fluidpkg');
    expect(data.contents).toEqual(contents);
  });

  it('passes the pack\'s warnings through as they came, and an engine that sends none gives []', async () => {
    packReply = archiveReply();
    const result = await packPackage({});
    expect(result.ok && (result.data as { warnings: unknown }).warnings).toEqual(warnings);

    packReply = archiveReply({});
    const older = await packPackage({});
    expect(older.ok && (older.data as { warnings: unknown }).warnings).toEqual([]);
  });

  it('turns the packer\'s refusal into pack-refused, with its sentence and code, and writes nothing', async () => {
    const sentence = 'features/spacer.part.js is a part in features/, but parts belong in parts/: move it there.';
    packReply = {
      status: 400,
      body: Buffer.from(JSON.stringify({ error: sentence, code: 'wrong-folder' })),
      headers: { 'content-type': 'application/json' },
    };
    const out = path.join(project, 'never.fluidpkg');
    const result = await packPackage({ saveAsPath: out });
    expect(result).toEqual({
      ok: false,
      code: 'pack-refused',
      message: sentence,
      details: { statusCode: 400, code: 'wrong-folder' },
    });
    expect(fs.existsSync(out)).toBe(false);
  });

  it('reports any other failure as http-error', async () => {
    packReply = {
      status: 500,
      body: Buffer.from(JSON.stringify({ error: 'boom' })),
      headers: { 'content-type': 'application/json' },
    };
    const result = await packPackage({});
    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('http-error');
  });

  it('rejects a saveAsPath that is not a string', async () => {
    const result = await packPackage({ saveAsPath: 42 as any });
    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('invalid-input');
  });
});

describe('engine tools over MCP', () => {
  it('the MCP client sees every engine tool', async () => {
    const server = buildServer();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '0.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const tools = await client.listTools();
      const names = new Set(tools.tools.map((t) => t.name));
      for (const expected of [
        'recompute',
        'rollback_to',
        'add_breakpoint',
        'clear_breakpoints',
        'import_step',
        'export',
        'list_outputs',
        'pack',
      ]) {
        expect(names.has(expected)).toBe(true);
      }
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('rollback_to flows through MCP and returns a parseable payload', async () => {
    const server = buildServer();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '0.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const result = await client.callTool({
        name: 'rollback_to',
        arguments: { project, index: 0 },
      });
      expect(result.isError).not.toBe(true);
      const payload = JSON.parse((result.content as any[])[0].text);
      expect(payload.success).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });
});
