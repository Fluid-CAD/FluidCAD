// The flat pattern (step 15) through the server: the `flatPattern(face)`
// statement the flat pane's "Set" writes — where it lands, its name and
// import, the statement it replaces — the pane's data route, the layer
// table the project saves beside its unit, and the export route's flat
// branch. The transform runs on code alone; the routes on fake servers,
// then the statement on a scene the real engine built.

import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import express from 'express';
import { setupOC } from '../../lib/tests/setup.js';
import { Explorer } from '../../lib/oc/explorer.js';
import { ShapeOps } from '../../lib/oc/shape-ops.js';
import type { Solid } from '../../lib/common/solid.js';
import { FlatPattern } from '../../lib/oc/sheet-metal/flat-pattern.js';
import { FlatPatterns } from '../../lib/features/sheet-metal/flat-pattern-service.js';
import { FlatLayers } from '../../lib/io/drawing/flat-layers.js';
import { applyFeatureEdit, type ApplyFeatureEditSpec } from '../src/apply-feature-edit/index.ts';
import { lintFluidJs } from '../src/lint-fluid-js.ts';
import { createExportRouter, FLAT_PART_HEADER } from '../src/routes/export.ts';
import { createFlatPatternRouter } from '../src/routes/flat-pattern.ts';
import { readFlatExportLayers } from '../src/project-config.ts';
import { locatedIn, post, ProfileFeatureRoutes, runFluid } from './fixtures/profile-feature-routes.ts';
import { render } from '../../lib/tests/setup.js';
import sketch from '../../lib/core/sketch.js';
import sheetMetal from '../../lib/core/sheet-metal/sheet-metal.js';
import tab from '../../lib/core/sheet-metal/tab.js';
import flange from '../../lib/core/sheet-metal/flange.js';
import { line } from '../../lib/core/2d/index.js';

const FILE = '/ws/tray.part.js';

function src(...lines: string[]): string {
  return [...lines, ''].join('\n');
}

type Producer = ApplyFeatureEditSpec['producers'][number];
type Part = ApplyFeatureEditSpec['parts'][number];

const tabAt = (line: number, column = 2): Producer => ({ line, column, featureType: 'tab', nameHint: 'tb', bind: true });
const flangeAt = (line: number, column = 2): Producer => ({ line, column, featureType: 'flange', nameHint: 'f', bind: true });
const faces = (producer: number, accessor: string, indices: number[] | null = null): Part =>
  ({ producer, accessor, indices, filterArgs: null });

/** A tray: a tab (line 9) and a flange round its outline (line 10). */
const TRAY = src(
  `import { part, sketch } from 'fluidcad/core';`,
  `import { rect } from 'fluidcad/shapes';`,
  `import { sheetMetal, tab, flange } from 'fluidcad/sheet-metal';`,
  ``,
  `export const tray = part('Tray', () => {`,
  `  sheetMetal(2);`,
  `  sketch('xy', () => {`,
  `    rect(100, 60);`,
  `  }).name('Sketch 1');`,
  `  const tb = tab().name('Tab 1');`,
  `  flange(20, tb.endEdges()).name('Flange 1');`,
  `});`,
);

function createSpec(extra: Partial<ApplyFeatureEditSpec> = {}): ApplyFeatureEditSpec {
  return {
    feature: 'flat-pattern',
    filePath: FILE,
    flatPattern: { replace: null },
    producers: [tabAt(10, 13)],
    parts: [faces(0, 'endFaces')],
    imports: [],
    ...extra,
  };
}

describe('writing the flat pattern statement', () => {
  it('lands at the end of the part, names it Flat Pattern 1 and merges its import into the sheet metal one', async () => {
    const result = await applyFeatureEdit(TRAY, createSpec());
    expect(result.error).toBeUndefined();
    const lines = result.newCode.split('\n');
    expect(lines[2]).toBe(`import { flatPattern, sheetMetal, tab, flange } from 'fluidcad/sheet-metal';`);
    expect(lines[11]).toBe(`  flatPattern(tb.endFaces()).name('Flat Pattern 1');`);
    expect(lines[12]).toBe(`});`);
    expect((await lintFluidJs(result.newCode)).missing).toEqual([]);
  });

  it('binds an unbound producer: a flange wall\'s face', async () => {
    const result = await applyFeatureEdit(TRAY, createSpec({ producers: [flangeAt(11)], parts: [faces(0, 'endFaces', [1])] }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`  const f = flange(20, tb.endEdges()).name('Flange 1');`);
    expect(result.newCode).toContain(`  flatPattern(f.endFaces(1)).name('Flat Pattern 1');`);
  });

  it('replaces the part\'s statement in one edit: the old one removed, the new one at the end, under the freed name', async () => {
    const first = (await applyFeatureEdit(TRAY, createSpec())).newCode;
    // A feature written after the statement: the new face's producer is below the old statement.
    const later = first.replace(`});\n`, `  const f2 = flange(10, tb.sideEdges(0)).name('Flange 2');\n});\n`);
    const lines = later.split('\n');
    expect(lines[11]).toContain('flatPattern(');
    expect(lines[12]).toContain('Flange 2');
    const replaced = await applyFeatureEdit(later, createSpec({
      flatPattern: { replace: { line: 12, column: 2 } },
      producers: [flangeAt(13, 13)],
      parts: [faces(0, 'startFaces')],
    }));
    expect(replaced.error).toBeUndefined();
    expect(replaced.newCode.match(/flatPattern\(/g)).toHaveLength(1);
    expect(replaced.newCode).toContain(`  const f2 = flange(10, tb.sideEdges(0)).name('Flange 2');\n  flatPattern(f2.startFaces()).name('Flat Pattern 1');\n});`);
  });

  it('refuses a spec with no face or two, and a replace that names no flatPattern statement', async () => {
    const cases: [ApplyFeatureEditSpec, string][] = [
      [createSpec({ parts: [] }), 'malformed flat pattern edit spec: it takes one face'],
      [createSpec({ parts: [faces(0, 'endFaces'), faces(0, 'startFaces')] }), 'malformed flat pattern edit spec: it takes one face'],
      [createSpec({ flatPattern: { replace: { line: 0, column: 0 } } }), 'malformed flat pattern edit spec'],
      [createSpec({ flatPattern: undefined }), 'malformed flat pattern edit spec'],
      [createSpec({ flatPattern: { replace: { line: 11, column: 2 } } }), 'no flatPattern() statement found at line 11 — is the file in sync with the last render?'],
    ];
    for (const [spec, error] of cases) {
      expect(await applyFeatureEdit(TRAY, spec), error).toEqual({ newCode: TRAY, error });
    }
  });
});

// ---------------------------------------------------------------------------
// The create route, on a fake server.

const routes = new ProfileFeatureRoutes(FILE);
const fakeServer = routes.fakeHost(() => ({ producers: [tabAt(10, 13)], parts: [faces(0, 'endFaces')] }));
const facePick = { shapeId: 'tray1', sub: { type: 'face', index: 3 } };

beforeEach(() => {
  routes.reset(TRAY);
});

afterAll(async () => {
  await routes.close();
});

describe('the create route', () => {
  it('previews, then writes the face synthesized on its own as a plane\'s base is', async () => {
    const base = await routes.serve(fakeServer);
    expect(await routes.previewed(base, { feature: 'flat-pattern', face: facePick })).toBe('flatPattern(tb.endFaces())');
    expect(routes.synthesized.map(call => [call.feature, call.picks])).toEqual([['plane', [facePick]]]);
    expect((await post(`${base}/apply-feature`, { feature: 'flat-pattern', face: facePick })).status).toBe(200);
    expect(routes.relayed[0].spec).toMatchObject({ feature: 'flat-pattern', flatPattern: { replace: null }, filePath: FILE });
    expect(await routes.written(base, TRAY)).toContain(`  flatPattern(tb.endFaces()).name('Flat Pattern 1');\n});`);
  });

  it('carries the statement it replaces', async () => {
    routes.reset((await applyFeatureEdit(TRAY, createSpec())).newCode);
    const base = await routes.serve(fakeServer);
    expect((await post(`${base}/apply-feature`, { feature: 'flat-pattern', face: facePick, replace: { line: 12, column: 2 } })).status).toBe(200);
    expect(routes.relayed[0].spec.flatPattern).toEqual({ replace: { line: 12, column: 2 } });
  });

  it('refuses an edge, no face, and a replace that is no location, before anything is synthesized', async () => {
    const base = await routes.serve(fakeServer);
    const faceError = 'face must be the picked face {shapeId, sub: {type: "face", index}} that lies on the bench';
    expect(await post(`${base}/apply-feature`, { feature: 'flat-pattern', face: { shapeId: 'tray1', sub: { type: 'edge', index: 0 } } }))
      .toEqual({ status: 400, body: { error: faceError } });
    expect(await post(`${base}/apply-feature`, { feature: 'flat-pattern' })).toEqual({ status: 400, body: { error: faceError } });
    expect(await post(`${base}/apply-feature`, { feature: 'flat-pattern', face: facePick, replace: { line: 'x' } }))
      .toEqual({ status: 400, body: { error: 'replace must be the {line, column} of the flatPattern statement the new one replaces' } });
    expect(routes.synthesized).toEqual([]);
  });
});

describe('the create route on a scene the engine built', () => {
  setupOC();
  const located = locatedIn(FILE);

  /** The code the scene below mirrors: a 100 × 60 tab, 2 thick (line 5), and a flange round its outline (line 6). */
  const STAGED = src(
    `import { sketch, line } from 'fluidcad/core'`,
    `import { sheetMetal, tab, flange } from 'fluidcad/sheet-metal'`,
    `sheetMetal(2)`,
    `sketch('xy', () => { line([0, 0], [100, 0]); line([100, 0], [100, 60]); line([100, 60], [0, 60]); line([0, 60], [0, 0]) })`,
    `const tb = tab()`,
    `flange(20, tb.endEdges())`,
  );

  /** The index of the face of `solid` lying flat at height `z` and spanning the whole tab. */
  function topFaceIndex(solid: Solid, z: number): number {
    const all = Explorer.findFacesWrapped(solid);
    return all.findIndex(face => {
      const box = ShapeOps.getExactBoundingBox(face.getShape());
      return Math.abs(box.minZ - z) < 1e-6 && Math.abs(box.maxZ - z) < 1e-6 && box.maxX - box.minX > 90;
    });
  }

  it('names the tab\'s top face, and the written statement turns the part over: side B down, every bend Down', async () => {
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
    const solid = scene.getAllSceneObjects().flatMap(obj => obj.getShapes()).find(shape => shape.isSolid()) as Solid;
    const index = topFaceIndex(solid, 2);
    expect(index).toBeGreaterThanOrEqual(0);
    const served = await routes.serve(routes.engineHost(fakeServer, scene, STAGED));
    const preview = await routes.previewed(served, { feature: 'flat-pattern', face: { shapeId: solid.id, sub: { type: 'face', index } } });
    expect(preview).toBe('flatPattern(tb.endFaces())');

    const code = src(
      `sheetMetal(2);`,
      `const tb = tab(sketch('xy', () => { line([0, 0], [100, 0]); line([100, 0], [100, 60]); line([100, 60], [0, 60]); line([0, 60], [0, 0]); }));`,
      `flange(20, tb.endEdges());`,
      `${preview};`,
    );
    const built = runFluid(code);
    expect(built.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const [entry] = FlatPatterns.of(built);
    expect(entry.pattern!.side).toBe('b');
    expect(entry.pattern!.bendLines.every(line => line.up)).toBe(true);
    FlatPattern.clearCache();
  });
});

// ---------------------------------------------------------------------------
// The pane's data, the layer table and the export, on a fake server.

/** Serves the export and flat pattern routes over `host` with the workspace `workspace`. */
async function serveExport(host: unknown, workspace: string): Promise<{ base: string; close: () => Promise<void> }> {
  const app = express();
  app.use(express.json());
  app.use('/api', createExportRouter(host as never, workspace));
  app.use('/api', createFlatPatternRouter(host as never, workspace));
  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as { port: number };
  return {
    base: `http://127.0.0.1:${port}/api`,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  };
}

async function request(method: string, url: string, body?: unknown): Promise<{ status: number; body: any; headers: Headers }> {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    // A file.
  }
  return { status: res.status, body: parsed, headers: res.headers };
}

describe('the flat pattern routes', () => {
  let workspace: string;
  let asked: any[];
  const host = {
    getFlatPatterns: () => [{ shapeId: 's1', label: 'Tray' }],
    exportFlatPattern: (req: any) => {
      asked.push(req);
      if (req.part === 'nothing') {
        return { ok: false, status: 400, reason: 'No sheet metal part "nothing".', parts: ['Tray'] };
      }
      return { ok: true, part: 'Tray', data: '0\r\nEOF\r\n', fileName: 'tray-flat.dxf', warnings: ['one approximated arc'] };
    },
  };

  beforeEach(() => {
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'flat-pattern-'));
    asked = [];
  });

  it('GET /flat-pattern answers the parts; 404 with no scene', async () => {
    const served = await serveExport(host, workspace);
    expect((await request('GET', `${served.base}/flat-pattern`)).body).toEqual({ parts: [{ shapeId: 's1', label: 'Tray' }] });
    await served.close();
    const none = await serveExport({ getFlatPatterns: () => null }, workspace);
    expect((await request('GET', `${none.base}/flat-pattern`)).status).toBe(404);
    await none.close();
  });

  it('saves the layer table beside the unit, only what differs from the defaults, and reads it back; null resets it', async () => {
    fs.writeFileSync(path.join(workspace, 'fluidcad.json'), JSON.stringify({ unit: 'in' }));
    const served = await serveExport(host, workspace);
    const initial = await request('GET', `${served.base}/project/flat-export`);
    expect(initial.body.layers).toEqual(FlatLayers.resolve());
    expect(initial.body.overrides).toEqual({});

    const saved = await request('PUT', `${served.base}/project/flat-export`, {
      layers: { outer: { name: 'CUT', color: 6 }, inner: { color: 7 }, 'bend-up': { lineType: 'chain' } },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.overrides).toEqual({ outer: { name: 'CUT', color: 6 }, 'bend-up': { lineType: 'chain' } });
    expect(JSON.parse(fs.readFileSync(path.join(workspace, 'fluidcad.json'), 'utf-8'))).toEqual({
      unit: 'in',
      flatExport: { layers: { outer: { name: 'CUT', color: 6 }, 'bend-up': { lineType: 'chain' } } },
    });
    expect((await request('GET', `${served.base}/project/flat-export`)).body.layers[0]).toMatchObject({ name: 'CUT', color: 6 });

    const refused = await request('PUT', `${served.base}/project/flat-export`, { layers: { outer: { color: 300 } } });
    expect(refused).toMatchObject({ status: 400, body: { error: 'Outer outline: the colour is an AutoCAD colour index, a whole number from 1 to 255; got 300.' } });

    expect((await request('PUT', `${served.base}/project/flat-export`, { layers: null })).status).toBe(200);
    expect(JSON.parse(fs.readFileSync(path.join(workspace, 'fluidcad.json'), 'utf-8'))).toEqual({ unit: 'in' });
    expect(readFlatExportLayers(workspace)).toBeNull();
    await served.close();
  });

  it('a table the project saved that cannot be used: the defaults, and why', async () => {
    fs.writeFileSync(path.join(workspace, 'fluidcad.json'), JSON.stringify({ flatExport: { layers: { outer: { color: 0 } } } }));
    const served = await serveExport(host, workspace);
    const table = await request('GET', `${served.base}/project/flat-export`);
    expect(table.body.layers).toEqual(FlatLayers.resolve());
    expect(table.body.problem).toMatch(/^fluidcad\.json flatExport\.layers: Outer outline: the colour/);
    const exported = await request('POST', `${served.base}/export`, { format: 'dxf', flat: true });
    expect(exported.status).toBe(200);
    expect(asked[0].layers).toEqual({});
    expect(JSON.parse(decodeURIComponent(exported.headers.get('X-FluidCAD-Export-Warnings')!))[0]).toMatch(/The default table was used instead\.$/);
    await served.close();
  });

  it('POST /export with flat: the project\'s table with the request\'s changes over it, the part in a header', async () => {
    fs.writeFileSync(path.join(workspace, 'fluidcad.json'), JSON.stringify({ flatExport: { layers: { outer: { name: 'CUT', color: 6 } } } }));
    const served = await serveExport(host, workspace);
    const exported = await request('POST', `${served.base}/export`, {
      format: 'svg', flat: true, part: 'Tray', layers: { outer: { color: 3 }, 'bend-extent': { export: true } }, strokeWidth: 0.5,
    });
    expect(exported.status).toBe(200);
    expect(asked[0]).toEqual({
      format: 'svg', part: 'Tray', svg: { strokeWidth: 0.5 },
      layers: { outer: { name: 'CUT', color: 3 }, 'bend-extent': { export: true } },
    });
    expect(exported.headers.get(FLAT_PART_HEADER)).toBe('Tray');
    expect(exported.headers.get('Content-Disposition')).toBe('attachment; filename="tray-flat.dxf"');
    expect(JSON.parse(decodeURIComponent(exported.headers.get('X-FluidCAD-Export-Warnings')!))).toEqual(['one approximated arc']);

    const saved = await request('POST', `${served.base}/export`, { format: 'dxf', flat: true, saveAsPath: 'out.dxf' });
    expect(saved.body).toMatchObject({ part: 'Tray', bytesWritten: 8, warnings: ['one approximated arc'] });
    expect(fs.readFileSync(path.join(workspace, 'out.dxf'), 'utf-8')).toBe('0\r\nEOF\r\n');
    await served.close();
  });

  it('refuses what a flat pattern has no use for, a table that cannot be used, and passes the engine\'s refusal on', async () => {
    const served = await serveExport(host, workspace);
    const cases: [Record<string, unknown>, string][] = [
      [{ format: 'step', flat: true }, 'A flat pattern is a DXF or an SVG: format must be "dxf" or "svg".'],
      [{ format: 'dxf', flat: 'yes' }, 'flat must be true: it asks for the flat pattern of a sheet metal part.'],
      [{ format: 'dxf', flat: true, plane: 'top' }, 'plane does not apply to a flat pattern. It takes part (a sheet metal part\'s shape id or name), layers.'],
      [{ format: 'dxf', flat: true, shapeIds: 'all', hiddenLines: true }, 'shapeIds, hiddenLines do not apply to a flat pattern. It takes part (a sheet metal part\'s shape id or name), layers.'],
      [{ format: 'dxf', flat: true, margin: 2 }, 'margin applies to an SVG drawing only, not to DXF.'],
      [{ format: 'dxf', flat: true, part: '' }, 'part must be a sheet metal part\'s shape id or name.'],
      [{ format: 'dxf', flat: true, layers: { outer: { lineType: 'dotted' } } }, 'layers: Outer outline: the line type is one of continuous, dashed, chain; got dotted.'],
    ];
    for (const [body, error] of cases) {
      expect(await request('POST', `${served.base}/export`, body), error).toMatchObject({ status: 400, body: { error } });
    }
    expect(asked).toEqual([]);
    expect(await request('POST', `${served.base}/export`, { format: 'dxf', flat: true, part: 'nothing' })).toMatchObject({
      status: 400, body: { error: 'No sheet metal part "nothing".', parts: ['Tray'] },
    });
    await served.close();
  });
});
