// The flat patterns asked two ways on a scene the engine built: the flat
// pane's route (`GET /api/flat-pattern?fixed=…`) and the query route
// (`GET /api/query/flat-patterns?args={"fixed":…}`). Both reach the
// engine's `flat-patterns` provider (the first through
// `SceneManager.flatPatterns`), so for the same faces they answer the same,
// and refuse the same faces in the same words.

import { describe, it, expect } from 'vitest';
import http from 'http';
import express from './fixtures/express.ts';
import { setupOC, render } from '../../lib/tests/setup.js';
import { FlatPattern } from '../../lib/oc/sheet-metal/flat-pattern.js';
import { FlatPatterns } from '../../lib/features/sheet-metal/flat-pattern-service.js';
import { getSceneManager } from '../../lib/scene-manager.js';
import { viewerFaceIndex } from '../../lib/tests/helpers/sheet-metal-fixtures.js';
import { createFlatPatternRouter } from '../src/routes/flat-pattern.ts';
import { createQueryRouter } from '../src/routes/query.ts';
import { locatedIn } from './fixtures/profile-feature-routes.ts';
import sketch from '../../lib/core/sketch.js';
import sheetMetal from '../../lib/core/sheet-metal/sheet-metal.js';
import tab from '../../lib/core/sheet-metal/tab.js';
import flange from '../../lib/core/sheet-metal/flange.js';
import { line } from '../../lib/core/2d/index.js';

const FILE = '/ws/tray.part.js';

/** Serves the flat pattern and query routes over `host`. */
async function serve(host: unknown): Promise<{ base: string; close: () => Promise<void> }> {
  const app = express();
  app.use('/api', createFlatPatternRouter(host as never, ''));
  app.use('/api', createQueryRouter(host as never));
  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as { port: number };
  return {
    base: `http://127.0.0.1:${port}/api`,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  };
}

async function get(url: string): Promise<{ status: number; body: any }> {
  const res = await fetch(url);
  return { status: res.status, body: await res.json() };
}

/** The flat pattern route's request for `fixed`, and the query route's. */
const flatRoute = (fixed?: unknown) => `flat-pattern${fixed === undefined ? '' : `?fixed=${encodeURIComponent(JSON.stringify(fixed))}`}`;
const queryRoute = (fixed?: unknown) => `query/flat-patterns${fixed === undefined ? '' : `?args=${encodeURIComponent(JSON.stringify({ fixed }))}`}`;

describe('the flat patterns through the flat pattern route and the query route', () => {
  setupOC();
  const located = locatedIn(FILE);

  /** A 100 × 60 tab, 2 thick (line 5), and a flange round its outline (line 6); the engine's own scene manager behind both routes. */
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
    // As `FluidCadServer` hands each to the scene manager, on the current scene.
    const host = {
      getFlatPatterns: (fixed: any) => manager.flatPatterns(scene, fixed),
      query: (id: string, args?: unknown) => ({ value: manager.query(scene, id, args) }),
      listProviders: () => manager.providers(),
    };
    const [part] = FlatPatterns.of(scene);
    return { scene, manager, host, part };
  }

  it('GET /api/query lists flat-patterns', async () => {
    const { host } = trayHost();
    const served = await serve(host);
    const listed = await get(`${served.base}/query`);
    expect(listed.status).toBe(200);
    expect(listed.body.providers).toContain('flat-patterns');
    await served.close();
  });

  it('answers the same for the same faces: none, a picked face, and the face named as the answer named it', async () => {
    const { host, part } = trayHost();
    const served = await serve(host);
    const top = viewerFaceIndex(part.solid, part.model.walls[0].facesB[0]);
    const side = viewerFaceIndex(part.solid, part.model.walls[3].facesB[0]);
    const named = { statement: { filePath: FILE, line: 6, column: 0 }, wall: 2, side: 'b' };
    for (const fixed of [undefined, [], [{ part: part.solid.id, face: top }], [{ face: side }], [named]]) {
      const flat = await get(`${served.base}/${flatRoute(fixed)}`);
      const asked = await get(`${served.base}/${queryRoute(fixed)}`);
      expect([flat.status, asked.status]).toEqual([200, 200]);
      expect(asked.body.value).toEqual(flat.body.parts);
    }
    const standard = (await get(`${served.base}/${queryRoute()}`)).body.value[0];
    expect(standard.fixed).toEqual({ wall: 0, label: 'Tab 1', explicit: false, face: null });
    const onSide = (await get(`${served.base}/${queryRoute([{ face: side }])}`)).body.value[0];
    expect(onSide.fixed).toEqual({ wall: 3, label: 'Flange 1', explicit: true, face: named });
    await served.close();
    FlatPattern.clearCache();
  });

  it('refuses a fixed that does not read with a ProviderArgsError through query, and the same 400 message through both routes', async () => {
    const { scene, manager, host } = trayHost();
    const served = await serve(host);
    const cases: [unknown, string][] = [
      [{ face: 4 }, 'fixed: it must be a list of faces: { part, face } for a face picked on the folded part, or { statement, wall, side } as a flat pattern answered it in fixed.face.'],
      [[{ face: 'top' }], 'fixed: face must be a whole number, 0 or more: the index of a face of the folded part.'],
      [[{ wall: 1 }], 'fixed: face must be a whole number, 0 or more: the index of a face of the folded part.'],
      [[4], 'fixed: a face is { part, face } or { statement, wall, side }.'],
      [[{ statement: { filePath: FILE, line: 5, column: 11 }, wall: 0, side: 'up' }], 'fixed: side must be "a" or "b".'],
    ];
    for (const [fixed, error] of cases) {
      expect(() => manager.query(scene, 'flat-patterns', { fixed }), error).toThrow(expect.objectContaining({ name: 'ProviderArgsError', message: error }));
      expect(await get(`${served.base}/${flatRoute(fixed)}`), error).toEqual({ status: 400, body: { error } });
      expect(await get(`${served.base}/${queryRoute(fixed)}`), error).toEqual({ status: 400, body: { error } });
    }
    await served.close();
  });

  it('refuses a part or a face the scene does not have in the same words through both routes', async () => {
    const { host } = trayHost();
    const served = await serve(host);
    const lid = [{ part: 'Lid', face: 0 }];
    expect(await get(`${served.base}/${flatRoute(lid)}`)).toEqual({
      status: 400, body: { error: 'No sheet metal part "Lid". The parts are: Tab 1.', parts: ['Tab 1'] },
    });
    expect(await get(`${served.base}/${queryRoute(lid)}`)).toEqual({
      status: 400, body: { error: 'No sheet metal part "Lid". The parts are: Tab 1.' },
    });
    const past = [{ face: 999 }];
    const [flat, asked] = [await get(`${served.base}/${flatRoute(past)}`), await get(`${served.base}/${queryRoute(past)}`)];
    expect([flat.status, asked.status]).toEqual([400, 400]);
    expect(asked.body.error).toMatch(/^Face 999 is not a face of Tab 1: it has \d+ faces, 0 to \d+\.$/);
    expect(flat.body.error).toBe(asked.body.error);
    // An argument flat-patterns does not take is refused by the query route; the flat route has only `fixed`.
    expect(await get(`${served.base}/query/flat-patterns?args=${encodeURIComponent(JSON.stringify({ face: 4 }))}`)).toEqual({
      status: 400, body: { error: 'face is not an argument of flat-patterns: it takes fixed, the faces to lay on the bench, and slabs, true to unfold plain flat plates too.' },
    });
    await served.close();
    FlatPattern.clearCache();
  });
});
