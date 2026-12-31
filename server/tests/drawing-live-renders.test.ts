import { describe, it, expect } from 'vitest';
import { createLiveRenders } from '../src/live-renders.ts';
import type { SceneRenderedData } from '../src/fluidcad-server/render-types.ts';

// What the pages and the editor host are told of a drawing file's render:
// the `scene-rendered` message carries the drawing beside the rows, and a
// compile error replays the last good one with it — the sheets on screen
// are still those.

const FILE = '/ws/bracket.drawing.js';

const DRAWING: NonNullable<SceneRenderedData['drawing']> = {
  name: 'Bracket',
  drawing: { sheets: [{ name: 'Sheet 1', size: { width: 420, height: 297 }, views: [] }] },
  rows: [{ id: 'sheet-1', kind: 'sheet', name: 'Sheet 1', parentId: null, sheet: 0, status: 'ok', warnings: [], sourceLocation: { filePath: FILE, line: 5, column: 3 } }],
  cache: { projections: 0, hits: 0 },
  warnings: [],
};

function rendered(): SceneRenderedData {
  return {
    absPath: FILE,
    sceneKind: 'drawing',
    unit: 'mm',
    declaredUnit: null,
    projectUnit: 'mm',
    result: [{ id: 'sheet-1', type: 'sheet' }],
    rollbackStop: 0,
    objectErrors: [],
    objectWarnings: [],
    drawing: DRAWING,
    facts: [],
  } as unknown as SceneRenderedData;
}

function harness(render: () => Promise<SceneRenderedData>) {
  const toPages: any[] = [];
  const toHost: any[] = [];
  let compileError: unknown = null;
  const live = createLiveRenders({
    fluidCadServer: {
      updateLiveCode: render,
      setCompileError: (error: unknown) => { compileError = error; },
      getPackageProblems: () => [],
      describeMissingEngine: () => null,
    } as any,
    engineHealth: { explain: async () => {}, noteError: () => {} } as any,
    globalParamCatalog: { noteRendered: () => {} } as any,
    sendToExtension: (msg) => { toHost.push(msg); return true; },
    broadcastToUI: (msg) => { toPages.push(msg); },
    projectUnitNow: () => 'mm',
    noteParamsFileChange: async () => {},
    starting: () => null,
  });
  const scenes = (messages: any[]) => messages.filter((msg) => msg.type === 'scene-rendered');
  return { live, pages: () => scenes(toPages), host: () => scenes(toHost), compileError: () => compileError };
}

describe('the scene-rendered message of a drawing file', () => {
  it('carries the drawing to the pages and to the editor host, as a scene of the kind drawing', async () => {
    const { live, pages, host } = harness(async () => rendered());
    const outcome = await live.runLiveRender(FILE, 'code');
    expect(outcome.state).toBe('rendered');
    expect(pages()).toHaveLength(1);
    expect(pages()[0]).toMatchObject({ type: 'scene-rendered', absPath: FILE, sceneKind: 'drawing', drawing: DRAWING, result: [{ id: 'sheet-1' }] });
    expect(pages()[0].assembly).toBeUndefined();
    expect(host()).toHaveLength(1);
    expect(host()[0]).toMatchObject({ type: 'scene-rendered', sceneKind: 'drawing', drawing: DRAWING });
  });

  it('replays the last good drawing with a compile error, and is a drawing scene even with none to replay', async () => {
    let fail = false;
    const { live, pages, host, compileError } = harness(async () => {
      if (fail) {
        throw new Error('view is not defined');
      }
      return rendered();
    });
    await live.runLiveRender(FILE, 'code');
    fail = true;
    const outcome = await live.runLiveRender(FILE, 'broken');
    expect(outcome.state).toBe('compile-error');
    expect(compileError()).toMatchObject({ message: 'view is not defined' });
    expect(pages()).toHaveLength(2);
    expect(pages()[1]).toMatchObject({ sceneKind: 'drawing', drawing: DRAWING, result: [{ id: 'sheet-1' }], compileError: { message: 'view is not defined' } });
    expect(host()[1]).toMatchObject({ sceneKind: 'drawing', drawing: DRAWING, compileError: { message: 'view is not defined' } });

    const fresh = harness(async () => { throw new Error('view is not defined'); });
    await fresh.live.runLiveRender(FILE, 'broken');
    expect(fresh.pages()[0]).toMatchObject({ sceneKind: 'drawing', result: [] });
    expect(fresh.pages()[0].drawing).toBeUndefined();
  });
});
