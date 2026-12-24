// The scene summary's sheet metal numbers on a real kernel render, read
// through the real /api/scene/summary route: a solid the sheet metal tools
// built, in a part that states rules, carries its thickness and its wall
// and bend counts; any other solid carries nothing.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from './fixtures/express.ts';
import http from 'http';
import { setupOC, render } from '../../lib/tests/setup.js';
import { getSceneManager } from '../../lib/scene-manager.js';
import sketch from '../../lib/core/sketch.js';
import extrude from '../../lib/core/extrude.js';
import sheetMetal from '../../lib/core/sheet-metal/sheet-metal.js';
import { testRect } from '../../lib/tests/helpers/profiles.js';
import { SheetFixtures } from '../../lib/tests/helpers/sheet-metal-fixtures.js';
import { FluidCadServer } from '../src/fluidcad-server/index.ts';
import { LocalSceneHost } from '../src/host/local-scene-host.ts';
import type { SceneSummary } from '../src/fluidcad-server/index.ts';
import { createSceneRouter } from '../src/routes/scene.ts';

const PART_FILE = '/ws/bracket.part.js';

let httpServer: http.Server;
let baseUrl: string;
let engine: FluidCadServer;

async function summary(): Promise<SceneSummary> {
  const res = await fetch(`${baseUrl}/api/scene/summary`);
  expect(res.status).toBe(200);
  return await res.json() as SceneSummary;
}

const solidsOf = (body: SceneSummary) => body.objects.flatMap((o) => o.shapes).filter((shape) => shape.kind === 'solid');

describe('scene summary sheet metal through the real route', () => {
  setupOC();

  beforeAll(async () => {
    engine = new FluidCadServer(new LocalSceneHost());
    engine.setSceneManager(getSceneManager() as any);
    const app = express();
    app.use('/api', createSceneRouter(engine));
    httpServer = http.createServer(app);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = httpServer.address();
    baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  });

  afterAll(async () => {
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });

  it('a solid built by a sheet metal tool carries its thickness, walls and bends; an extruded one carries nothing', async () => {
    getSceneManager().startScene();
    sheetMetal(2);
    SheetFixtures.Z(40, 20, 30, 50);
    sketch('xy', () => { testRect(30, 30, { at: [-200, -200] }); });
    extrude(2).new();
    engine._setSceneForTesting(PART_FILE, render());

    const solids = solidsOf(await summary());
    expect(solids).toHaveLength(2);
    expect(solids.map((solid) => solid.sheetMetal)).toEqual([{ thickness: 2, walls: 3, bends: 2 }, undefined]);
  });

  it('a file without rules has no sheet metal part', async () => {
    getSceneManager().startScene();
    SheetFixtures.plate(100, 60);
    engine._setSceneForTesting(PART_FILE, render());

    const solids = solidsOf(await summary());
    expect(solids).toHaveLength(1);
    expect(solids[0]).not.toHaveProperty('sheetMetal');
  });
});
