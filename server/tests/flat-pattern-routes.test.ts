// The flat pattern (step 15, changed in step 30b) through the server: the
// pane's data route and the export route's flat branch, each taking the
// face on the bench as a request parameter and keeping none of it, and the
// layer table the project saves beside its unit. Flattening is no feature:
// nothing here writes the model file. The routes run on fake servers, then
// on a scene the real engine built.

import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import express from 'express';
import { setupOC } from '../../lib/tests/setup.js';
import { FlatPattern } from '../../lib/oc/sheet-metal/flat-pattern.js';
import { FlatPatterns } from '../../lib/features/sheet-metal/flat-pattern-service.js';
import { FlatLayers } from '../../lib/io/drawing/flat-layers.js';
import { getSceneManager } from '../../lib/scene-manager.js';
import { viewerFaceIndex } from '../../lib/tests/helpers/sheet-metal-fixtures.js';
import { lintFluidJs } from '../src/lint-fluid-js.ts';
import { createExportRouter, FLAT_PART_HEADER } from '../src/routes/export.ts';
import { createFlatPatternRouter, fixedFacesOf } from '../src/routes/flat-pattern.ts';
import { readFlatExportLayers } from '../src/project-config.ts';
import { locatedIn, post, ProfileFeatureRoutes } from './fixtures/profile-feature-routes.ts';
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

/** A tray: a tab (line 10) and a flange round its outline (line 11). */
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

describe('flattening is no feature', () => {
  it('the editor writes no flat pattern statement: the apply route has no such feature, and the file stays as it is', async () => {
    const routes = new ProfileFeatureRoutes(FILE);
    routes.reset(TRAY);
    try {
      const base = await routes.serve(routes.fakeHost(() => ({ producers: [], parts: [] })));
      const sent = await post(`${base}/apply-feature`, { feature: 'flat-pattern', face: { shapeId: 'tray1', sub: { type: 'face', index: 3 } } });
      expect(sent.status).toBe(400);
      expect(routes.synthesized).toEqual([]);
      expect(routes.relayed).toEqual([]);
    } finally {
      await routes.close();
    }
  });

  it('flatPattern is not a FluidCAD symbol any more: the lint asks for no import of it', async () => {
    const code = src(`sheetMetal(2);`, `const tb = tab();`, `flatPattern(tb.endFaces());`);
    const lint = await lintFluidJs(code);
    expect(lint.missing.map(entry => entry.symbol).sort()).toEqual(['sheetMetal', 'tab']);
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

describe('the face on the bench, read from the request', () => {
  const ref = { statement: { filePath: FILE, line: 11, column: 2 }, wall: 1, side: 'b' };

  it('reads the fixed parameter: nothing, a list of picked and named faces, and what is wrong with one that does not read', () => {
    expect(fixedFacesOf(undefined)).toEqual({ fixed: [] });
    expect(fixedFacesOf('')).toEqual({ fixed: [] });
    expect(fixedFacesOf(JSON.stringify([{ part: 's1', face: 4 }, ref]))).toEqual({ fixed: [{ part: 's1', face: 4 }, ref] });
    expect(fixedFacesOf('[{')).toEqual({ error: 'fixed: it is not JSON.' });
    expect(fixedFacesOf(['[]', '[]'])).toEqual({ error: 'fixed: send it once, as a JSON list.' });
    expect(fixedFacesOf(JSON.stringify({ face: 4 }))).toMatchObject({ error: expect.stringMatching(/^fixed: it must be a list of faces/) });
    expect(fixedFacesOf(JSON.stringify([{ face: 'top' }]))).toEqual({
      error: 'fixed: face must be a whole number, 0 or more: the index of a face of the folded part.',
    });
  });

  it('GET /flat-pattern hands the faces to the engine and keeps none: the next request without them asks for the defaults', async () => {
    const asked: unknown[] = [];
    const host = {
      getFlatPatterns: (fixed: unknown) => {
        asked.push(fixed);
        return [{ shapeId: 's1', label: 'Tray' }];
      },
    };
    const served = await serveExport(host, os.tmpdir());
    const withFace = await request('GET', `${served.base}/flat-pattern?fixed=${encodeURIComponent(JSON.stringify([{ part: 's1', face: 4 }, ref]))}`);
    expect(withFace).toMatchObject({ status: 200, body: { parts: [{ shapeId: 's1', label: 'Tray' }] } });
    expect((await request('GET', `${served.base}/flat-pattern`)).status).toBe(200);
    expect(asked).toEqual([[{ part: 's1', face: 4 }, ref], []]);
    expect(await request('GET', `${served.base}/flat-pattern?fixed=${encodeURIComponent('[{"wall":1}]')}`)).toMatchObject({
      status: 400, body: { error: 'fixed: face must be a whole number, 0 or more: the index of a face of the folded part.' },
    });
    expect(asked).toHaveLength(2);
    await served.close();
  });

  it('a face the scene cannot find is a 400 with the parts it has', async () => {
    const refusal = Object.assign(new Error('No sheet metal part "Lid". The parts are: Tray.'), { name: 'FlatFaceRequestError', parts: ['Tray'] });
    const served = await serveExport({ getFlatPatterns: () => { throw refusal; } }, os.tmpdir());
    expect(await request('GET', `${served.base}/flat-pattern?fixed=${encodeURIComponent('[{"part":"Lid","face":0}]')}`)).toMatchObject({
      status: 400, body: { error: 'No sheet metal part "Lid". The parts are: Tray.', parts: ['Tray'] },
    });
    await served.close();
  });

  it('POST /export with flat carries one face, picked or named, and refuses one that does not read', async () => {
    const asked: any[] = [];
    const host = {
      exportFlatPattern: (req: any) => {
        asked.push(req);
        return { ok: true, part: 'Tray', data: '0\r\nEOF\r\n', fileName: 'tray-flat.dxf' };
      },
    };
    const served = await serveExport(host, fs.mkdtempSync(path.join(os.tmpdir(), 'flat-fixed-')));
    expect((await request('POST', `${served.base}/export`, { format: 'dxf', flat: true, part: 's1', fixed: { face: 4 } })).status).toBe(200);
    expect((await request('POST', `${served.base}/export`, { format: 'dxf', flat: true, fixed: ref })).status).toBe(200);
    expect((await request('POST', `${served.base}/export`, { format: 'dxf', flat: true })).status).toBe(200);
    expect(asked.map(req => [req.part, req.fixed])).toEqual([['s1', { face: 4 }], [undefined, ref], [undefined, undefined]]);
    expect(await request('POST', `${served.base}/export`, { format: 'dxf', flat: true, fixed: [{ face: 4 }] })).toMatchObject({
      status: 400, body: { error: 'fixed: a face is { part, face } or { statement, wall, side }.' },
    });
    expect(await request('POST', `${served.base}/export`, { format: 'dxf', flat: true, fixed: { statement: ref.statement, wall: 0, side: 'up' } })).toMatchObject({
      status: 400, body: { error: 'fixed: side must be "a" or "b".' },
    });
    expect(asked).toHaveLength(3);
    await served.close();
  });
});

describe('the routes on a scene the engine built', () => {
  setupOC();
  const located = locatedIn(FILE);

  /** A 100 × 60 tab, 2 thick (line 5), and a flange round its outline (line 6); the engine's own scene manager behind the routes. */
  function trayHost() {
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
    const host = {
      getFlatPatterns: (fixed: any) => manager.flatPatterns(scene, fixed),
      exportFlatPattern: (req: any) => manager.exportFlatPattern(scene, { ...req, baseName: 'tray' }),
    };
    const [part] = FlatPatterns.of(scene);
    return { scene, host, part };
  }
  const query = (fixed: unknown) => `flat-pattern?fixed=${encodeURIComponent(JSON.stringify(fixed))}`;

  it('a picked face is answered with its name, and the name gives the same flat again', async () => {
    const { host, part } = trayHost();
    const served = await serveExport(host, os.tmpdir());
    const standard = (await request('GET', `${served.base}/flat-pattern`)).body.parts[0];
    expect(standard.fixed).toEqual({ wall: 0, label: 'Tab 1', explicit: false, face: null });
    expect(standard.area).toBeCloseTo(10741.1082, 3);
    expect(standard.bends.map((bend: any) => bend.direction)).toEqual(['up', 'up', 'up', 'up']);

    // The tab's top face, by its index: the part turned over.
    const top = viewerFaceIndex(part.solid, part.model.walls[0].facesB[0]);
    const picked = (await request('GET', `${served.base}/${query([{ part: part.solid.id, face: top }])}`)).body.parts[0];
    expect(picked.fixed).toEqual({
      wall: 0, label: 'Tab 1', explicit: true,
      face: { statement: { filePath: FILE, line: 5, column: 11 }, wall: 0, side: 'b' },
    });
    expect(picked.bends.map((bend: any) => bend.direction)).toEqual(['down', 'down', 'down', 'down']);
    expect(picked.area).toBe(standard.area);
    expect(picked.size).toEqual(standard.size);

    // A side wall's inside face.
    const side = viewerFaceIndex(part.solid, part.model.walls[3].facesB[0]);
    const onWall = (await request('GET', `${served.base}/${query([{ face: side }])}`)).body.parts[0];
    expect(onWall.fixed).toEqual({
      wall: 3, label: 'Flange 1', explicit: true,
      face: { statement: { filePath: FILE, line: 6, column: 0 }, wall: 2, side: 'b' },
    });
    const named = (await request('GET', `${served.base}/${query([onWall.fixed.face])}`)).body.parts[0];
    expect(named).toEqual(onWall);

    // The server kept nothing: the next request is the default again.
    expect((await request('GET', `${served.base}/flat-pattern`)).body.parts[0]).toEqual(standard);
    await served.close();
    FlatPattern.clearCache();
  });

  it('a face that is no wall\'s is the part\'s refusal, saying what to pick; a named face that is gone chooses nothing', async () => {
    const { host, part } = trayHost();
    const served = await serveExport(host, os.tmpdir());
    const onBend = viewerFaceIndex(part.solid, part.model.bends[0].facesA[0]);
    const refused = (await request('GET', `${served.base}/${query([{ face: onBend }])}`)).body.parts[0];
    expect(refused.error).toEqual({
      reason: 'fixed-not-wall',
      message: 'This face is a bend, not a flat wall.\nHint: Pick the top or bottom face of a wall.',
      hint: 'Pick the top or bottom face of a wall.',
      faces: [onBend],
    });
    expect(refused.fixed).toEqual({ wall: null, label: null, explicit: true, face: null });
    const onRim = viewerFaceIndex(part.solid, part.model.rim[0]);
    expect((await request('GET', `${served.base}/${query([{ face: onRim }])}`)).body.parts[0].error).toMatchObject({
      reason: 'fixed-not-wall',
      message: 'This face is on the thickness of the sheet, not on a wall.\nHint: Pick the top or bottom face of a wall.',
    });
    expect(await request('GET', `${served.base}/${query([{ face: 999 }])}`)).toMatchObject({
      status: 400, body: { error: expect.stringMatching(/^Face 999 is not a face of Tab 1: it has \d+ faces, 0 to \d+\.$/) },
    });
    expect(await request('GET', `${served.base}/${query([{ part: 'Lid', face: 0 }])}`)).toMatchObject({
      status: 400, body: { error: 'No sheet metal part "Lid". The parts are: Tab 1.', parts: ['Tab 1'] },
    });
    // The flange deleted: its statement names no wall, and the part lies on its first wall again.
    const gone = (await request('GET', `${served.base}/${query([{ statement: { filePath: FILE, line: 8, column: 0 }, wall: 2, side: 'b' }])}`)).body.parts[0];
    expect(gone.fixed).toEqual({ wall: 0, label: 'Tab 1', explicit: false, face: null });
    expect(gone.error).toBeNull();
    await served.close();
    FlatPattern.clearCache();
  });

  it('the export with a face: the same blank turned over, bend layers changed over; a face it cannot use is refused, never replaced', async () => {
    const { host, part } = trayHost();
    const served = await serveExport(host, fs.mkdtempSync(path.join(os.tmpdir(), 'flat-export-')));
    const top = viewerFaceIndex(part.solid, part.model.walls[0].facesB[0]);
    const count = (dxf: string, layer: string) => dxf.split(/\r?\n/).filter((text, i, all) => text === layer && all[i - 1]?.trim() === '8').length;
    const standard = await request('POST', `${served.base}/export`, { format: 'dxf', flat: true });
    const turned = await request('POST', `${served.base}/export`, { format: 'dxf', flat: true, fixed: { face: top } });
    expect([standard.status, turned.status]).toEqual([200, 200]);
    expect([count(standard.body, 'BEND_UP'), count(standard.body, 'BEND_DOWN')]).toEqual([4, 0]);
    expect([count(turned.body, 'BEND_UP'), count(turned.body, 'BEND_DOWN')]).toEqual([0, 4]);
    expect(count(turned.body, 'OUTER')).toBe(count(standard.body, 'OUTER'));
    expect(turned.headers.get(FLAT_PART_HEADER)).toBe('Tab%201');
    const named = await request('POST', `${served.base}/export`, {
      format: 'dxf', flat: true, fixed: { statement: { filePath: FILE, line: 5, column: 11 }, wall: 0, side: 'b' },
    });
    expect(named.body).toBe(turned.body);

    const onBend = viewerFaceIndex(part.solid, part.model.bends[0].facesA[0]);
    expect(await request('POST', `${served.base}/export`, { format: 'dxf', flat: true, fixed: { face: onBend } })).toMatchObject({
      status: 422, body: { error: 'This face is a bend, not a flat wall.\nHint: Pick the top or bottom face of a wall.' },
    });
    expect(await request('POST', `${served.base}/export`, {
      format: 'dxf', flat: true, fixed: { statement: { filePath: FILE, line: 8, column: 0 }, wall: 0, side: 'a' },
    })).toMatchObject({
      status: 422,
      body: { error: 'The face chosen to lie on the bench is not on Tab 1 any more. Choose it again, or leave it out to unfold about the first wall.' },
    });
    await served.close();
    FlatPattern.clearCache();
  });
});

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
      [{ format: 'dxf', flat: true, plane: 'top' }, 'plane does not apply to a flat pattern. It takes part (a sheet metal part\'s shape id or name), fixed (the face on the bench), layers.'],
      [{ format: 'dxf', flat: true, shapeIds: 'all', hiddenLines: true }, 'shapeIds, hiddenLines do not apply to a flat pattern. It takes part (a sheet metal part\'s shape id or name), fixed (the face on the bench), layers.'],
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
