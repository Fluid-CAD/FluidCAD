// The scene-mutating routes used to answer a bare `{ success: true }`. A
// render that completes with a feature left broken is not a success anyone
// can act on, so both routes now report `state` + `objectErrors` — the same
// two fields POST /api/render carries.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from '../fixtures/express.ts';
import http from 'http';
import { createParamsRouter } from '../../src/routes/params.ts';
import { createTimelineRouter } from '../../src/routes/timeline.ts';
import { FeatureEditDispatcher } from '../../src/edit-dispatch.ts';
import type { FluidCadServer, ObjectBuildError, SceneRenderedData } from '../../src/fluidcad-server/index.ts';

const BUILD_ERROR: ObjectBuildError = {
  index: 2,
  id: 'obj-3',
  name: 'Rim fillet',
  uniqueKind: 'fillet-1',
  message: 'Failed to fillet edges',
  sourceLocation: { filePath: '/ws/part.fluid.js', line: 7, column: 1 },
};

let server: http.Server;
let baseUrl: string;
/** What the stubbed engine hands back for the next recompute/rollback. */
let objectErrors: ObjectBuildError[] = [];
/** The options the stubbed engine was recomputed with. */
let recomputeArgs: unknown[] = [];

const CHANGES = { rebuilt: [], added: [], removed: [], reused: 4 };

function renderData(changes?: boolean): SceneRenderedData {
  return {
    absPath: '/ws/part.fluid.js',
    result: [],
    rollbackStop: 0,
    objectErrors,
    ...(changes ? { changes: CHANGES } : {}),
  };
}

describe('render reporting on scene-mutating routes', () => {
  beforeAll(async () => {
    const engine = {
      recomputeCurrentFile: async (...args: unknown[]) => {
        recomputeArgs = args;
        return renderData((args[1] as { changes?: boolean } | undefined)?.changes);
      },
      rollbackFromUI: async () => renderData(),
    } as unknown as FluidCadServer;

    const app = express();
    app.use(express.json());
    app.use('/api', createParamsRouter(
      engine,
      () => {},
      () => {},
      new FeatureEditDispatcher(engine, () => {}),
    ));
    app.use('/api', createTimelineRouter(engine, () => {}, () => {}));

    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  async function post(route: string, body: unknown = {}) {
    const res = await fetch(`${baseUrl}${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(200);
    return await res.json() as any;
  }

  it('reports rendered when every feature built', async () => {
    objectErrors = [];

    expect(await post('/api/recompute')).toEqual({
      success: true,
      state: 'rendered',
      objectErrors: [],
    });
    expect(await post('/api/rollback', { index: 1 })).toEqual({
      success: true,
      state: 'rendered',
      objectErrors: [],
    });
  });

  // The recompute route serves the UI's "Recompute scene" button and the
  // MCP's recompute alike; only a body carrying `changes: true` asks the
  // engine for the summary, and only then does the response carry it.
  it('recomputes without a change summary unless asked', async () => {
    objectErrors = [];

    const json = await post('/api/recompute');
    expect(recomputeArgs).toEqual([true, undefined]);
    expect(json).not.toHaveProperty('changes');
  });

  it('forwards changes: true to the engine and echoes the summary', async () => {
    objectErrors = [];

    const json = await post('/api/recompute', { changes: true });
    expect(recomputeArgs).toEqual([true, { changes: true }]);
    expect(json).toEqual({ success: true, state: 'rendered', objectErrors: [], changes: CHANGES });
  });

  it('reports build-error with the failed features', async () => {
    objectErrors = [BUILD_ERROR];

    for (const [route, body] of [['/api/recompute', {}], ['/api/rollback', { index: 1 }]] as const) {
      const json = await post(route, body);
      expect(json.state).toBe('build-error');
      expect(json.objectErrors).toEqual([BUILD_ERROR]);
    }
  });
});
