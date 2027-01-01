import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Router } from '../../src/http/router.ts';
import { createDrawingEditsRouter, DeclaredParts } from '../../src/routes/drawing-edits.ts';
import { createTimelineRouter } from '../../src/routes/timeline.ts';
import { FeatureEditDispatcher } from '../../src/edit-dispatch.ts';
import { PackageEditGuard } from '../../src/packages/package-edit-guard.ts';
import { applyFeatureEdit, type ApplyFeatureEditSpec } from '../../src/apply-feature-edit/index.ts';
import type { FluidCadServer } from '../../src/fluidcad-server/index.ts';
import { postToRouter } from '../fixtures/post-to-router.ts';
import { PackageProject } from '../packages/package-project.ts';

// The routes the sheet's mouse calls: each turns a gesture into one edit of
// the drawing file, sent through the shared dispatcher. The engine is a
// stand-in that answers what the last render would (the rows, where each
// view is), so what is checked here is what each route reads, what it
// refuses and what it writes.

const SAMPLE = [
  `import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';`,
  `import { bracket } from './bracket.part.js';`,
  ``,
  `export const bracketDrawing = drawing('Bracket', () => {`,
  `  sheet('A3', { standard: 'iso' });            // landscape, first angle`,
  `  const front = view(bracket, 'front').at(120, 170).scale(1, 1);`,
  `  const top = projectedView(front, 'below');   // aligned with its parent, inherits scale`,
  `  const side = projectedView(front, 'right');`,
  `  view(bracket, 'iso').at(330, 230).scale(1, 2).hiddenLines(false);`,
  `});`,
  ``,
].join('\n');

const BRACKET_PART = [
  `import { extrude, part, sketch } from 'fluidcad/core';`,
  ``,
  `const helper = 4;`,
  `export const bracket = part('Angle bracket', () => {`,
  `  extrude(40);`,
  `}).material('steel');`,
  `export const plate = part("Plate", () => {});`,
  `export function make() { return part('Made', () => {}); }`,
  ``,
].join('\n');

let root: string;
let drawingFile: string;
let code: string;
let current: string;
let relayed: any[];
let bounds: { min: [number, number, number]; max: [number, number, number] } | null;
let scratch: any[];
let router: Router;
let dispatcher: FeatureEditDispatcher;

/** The rows the last render of {@link SAMPLE} would carry: where each view is, and whether it is lined up. */
function rows() {
  const at = (line: number) => ({ filePath: drawingFile, line, column: 3 });
  const own = { at: false, scale: false, hiddenLines: false, tangentEdges: false, rotate: false, configuration: false, aligned: false };
  const base = { model: 'Bracket', orientation: 'front', scale: [1, 1], hiddenLines: true, tangentEdges: 'solid', rotate: 0, configuration: 'Default', configurations: ['Default'], own };
  return [
    { id: 's1', kind: 'sheet', name: 'Sheet 1', parentId: null, sheet: 0, status: 'ok', warnings: [], sourceLocation: at(5) },
    { id: 'v1', kind: 'view', name: 'View 1', parentId: 's1', sheet: 0, view: 0, status: 'ok', warnings: [], sourceLocation: at(6), properties: { ...base, side: null, parent: null, aligned: false, at: [120, 170] } },
    { id: 'v2', kind: 'projected-view', name: 'Projected view 1', parentId: 's1', sheet: 0, view: 1, status: 'ok', warnings: [], sourceLocation: at(7), properties: { ...base, side: 'below', parent: 'v1', aligned: true, at: [120, 110] } },
    { id: 'v3', kind: 'projected-view', name: 'Projected view 2', parentId: 's1', sheet: 0, view: 2, status: 'ok', warnings: [], sourceLocation: at(8), properties: { ...base, side: 'right', parent: 'v1', aligned: true, at: [214.26, 170] } },
    { id: 'v4', kind: 'view', name: 'View 2', parentId: 's1', sheet: 0, view: 3, status: 'ok', warnings: [], sourceLocation: at(9), properties: { ...base, orientation: 'iso', side: null, parent: null, aligned: false, at: [330, 230] } },
  ];
}

const post = (route: string, body: unknown) => postToRouter(router, route, body);
const at = (line: number, file = drawingFile) => ({ filePath: file, line });

/** The one edit the route sent, and the file as the editor's round trip would leave it. */
async function sent(): Promise<{ spec: ApplyFeatureEditSpec; code: string }> {
  expect(relayed).toHaveLength(1);
  expect(relayed[0].type).toBe('apply-feature-edit');
  const { editId, ...spec } = relayed[0].spec;
  expect(typeof editId).toBe('string');
  const result = await applyFeatureEdit(code, spec);
  expect(result.error).toBeUndefined();
  return { spec, code: result.newCode };
}

/** The lines the edit changed or added. */
async function written(): Promise<string[]> {
  const before = code.split('\n');
  return (await sent()).code.split('\n').filter((line) => !before.includes(line)).map((line) => line.trim());
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'fluidcad-drawing-edits-')).replace(/\\/g, '/');
  drawingFile = `${root}/bracket.drawing.js`;
  fs.writeFileSync(drawingFile, SAMPLE);
  fs.writeFileSync(`${root}/bracket.part.js`, BRACKET_PART);
  fs.mkdirSync(`${root}/parts`);
  fs.writeFileSync(`${root}/parts/plate.part.js`, `import { part } from 'fluidcad/core';\nexport const plate = part('Plate', () => {});\n`);
  fs.writeFileSync(`${root}/frame.assembly.js`, `import { assembly } from 'fluidcad/core';\nexport const frame = assembly('Frame', () => {});\n`);
  code = SAMPLE;
  current = drawingFile;
  relayed = [];
  bounds = { min: [0, -20, 0], max: [60, 20, 30] };
  scratch = [];

  const fakeServer = {
    getCurrentFileName: () => current,
    getCurrentCode: () => (current === drawingFile ? code : null),
    getCurrentDrawing: () => (current === drawingFile ? { name: 'Bracket', rows: rows(), drawing: { sheets: [] }, cache: { projections: 0, hits: 0 }, warnings: [] } : null),
    getRenderedBounds: () => bounds,
    getSceneUnit: () => 'mm',
    getLiveBuffer: (): string | null => null,
    scratchBuild: async (request: any) => {
      scratch.push(request);
      return { state: 'rendered', unit: 'mm', bounds: { min: [0, 0, 0], max: [600, 400, 300] } };
    },
  } as unknown as FluidCadServer;
  // Delivered to no host, so a dispatch answers at once (the no-host success).
  dispatcher = new FeatureEditDispatcher(fakeServer, (msg) => {
    relayed.push(msg);
    return false;
  });
  router = new Router();
  router.use(createDrawingEditsRouter({ fluidCadServer: fakeServer, dispatcher, projectPath: root }));
  router.use(createTimelineRouter(fakeServer, (msg) => relayed.push(msg), () => {}, { dispatcher, projectPath: root }));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('the drawing routes — what they refuse', () => {
  it('a malformed body is a 400, and nothing is sent', async () => {
    const bad: [string, unknown][] = [
      ['/drawing/move-view', {}],
      ['/drawing/move-view', { sourceLocation: at(6) }],
      ['/drawing/move-view', { sourceLocation: at(6), at: [1] }],
      ['/drawing/move-view', { sourceLocation: { filePath: drawingFile, line: 0 }, at: [1, 2] }],
      ['/drawing/move-view', { sourceLocation: { line: 6 }, at: [1, 2] }],
      ['/drawing/align-view', { sourceLocation: at(8) }],
      ['/drawing/align-view', { sourceLocation: at(8), aligned: 'no' }],
      ['/drawing/view-properties', { sourceLocation: at(6) }],
      ['/drawing/view-properties', { sourceLocation: at(6), set: {} }],
      ['/drawing/view-properties', { sourceLocation: at(6), set: { colour: 'red' } }],
      ['/drawing/insert-view', { sheet: at(5) }],
      ['/drawing/insert-view', { sheet: at(5), model: { file: `${root}/bracket.part.js` } }],
      ['/drawing/insert-view', { sheet: at(5), model: { file: `${root}/bracket.part.js`, exportName: 'bracket' }, scale: [1, 0] }],
      ['/drawing/insert-view', { sheet: at(5), after: { line: 2 }, model: { file: `${root}/bracket.part.js`, exportName: 'bracket' } }],
      ['/drawing/insert-view', { sheet: at(5), model: { file: `${root}/bracket.part.js`, exportName: 'bracket', kind: 'generated' } }],
      ['/drawing/insert-projected-view', { parent: at(6) }],
      ['/drawing/insert-projected-view', { parent: at(6), side: 'behind' }],
      ['/drawing/delete', {}],
      ['/drawing/delete', { sourceLocation: at(6), dryRun: 'yes' }],
      ['/drawing/add-sheet', {}],
      ['/drawing/add-sheet', { size: 'A9' }],
      ['/drawing/add-sheet', { size: 'A3', standard: 'din' }],
      ['/drawing/set-sheet', { sourceLocation: at(5) }],
      ['/drawing/set-sheet', { sourceLocation: at(5), orientation: 'sideways' }],
      ['/drawing/create', {}],
      ['/drawing/create', { part: 'bracket.part.js', views: 'four-view' }],
      ['/drawing/create', { part: 'bracket.part.js', scale: [1, 0] }],
      ['/drawing/create', { part: 'bracket.part.js', exportName: 'not-a-name' }],
      ['/drawing/create', { part: 'bracket.part.js', size: { width: 600, height: 300 }, orientation: 'portrait' }],
      ['/drawing/create', { part: 'bracket.part.js', bounds: { min: [0, 0], max: [1, 1, 1] } }],
    ];
    for (const [route, body] of bad) {
      const res = await post(route, body);
      expect([route, res.status]).toEqual([route, 400]);
    }
    expect(relayed).toEqual([]);
    expect(fs.readdirSync(root).filter((name) => name.endsWith('.drawing.js'))).toEqual(['bracket.drawing.js']);
  });

  it('a file that is no drawing is refused by every edit route, with one sentence', async () => {
    const partFile = `${root}/bracket.part.js`;
    const calls: [string, unknown][] = [
      ['/drawing/move-view', { sourceLocation: at(5, partFile), at: [1, 2] }],
      ['/drawing/align-view', { sourceLocation: at(5, partFile), aligned: false, at: [1, 2] }],
      ['/drawing/view-properties', { sourceLocation: at(5, partFile), set: { scale: [1, 2] } }],
      ['/drawing/insert-view', { sheet: at(5, partFile), model: { file: partFile, exportName: 'bracket' } }],
      ['/drawing/insert-projected-view', { parent: at(5, partFile), side: 'right' }],
      ['/drawing/delete', { sourceLocation: at(5, partFile) }],
      ['/drawing/add-sheet', { filePath: partFile, size: 'A3' }],
      ['/drawing/set-sheet', { sourceLocation: at(5, partFile), size: 'A4' }],
    ];
    for (const [route, body] of calls) {
      const res = await post(route, body);
      expect([route, res.status, res.body]).toEqual([route, 422, {
        success: false,
        code: 'not-a-drawing',
        reason: 'bracket.part.js is not a drawing — sheets and views are edited in a *.drawing.js file.',
      }]);
    }
    // The file on screen, when add-sheet names none.
    current = partFile;
    expect((await post('/drawing/add-sheet', { size: 'A3' })).body.code).toBe('not-a-drawing');
    expect(relayed).toEqual([]);
  });

  it('a drawing of an installed package is read-only', async () => {
    const project = new PackageProject('fluidcad-drawing-read-only-');
    try {
      const { dir } = await project.install('@acme/kit', '0.1.0', { target: 'project' });
      const guard = new PackageEditGuard(() => project.root, () => null);
      const guarded = new FeatureEditDispatcher({ getCurrentFileName: () => '', getCurrentCode: () => null } as any, () => false, { packages: guard });
      const local = new Router();
      local.use(createDrawingEditsRouter({ fluidCadServer: { getCurrentFileName: () => '', getCurrentCode: (): null => null } as any, dispatcher: guarded, projectPath: project.root }));
      const file = `${dir}/sheets/spacer.drawing.js`;
      for (const [route, body] of [
        ['/drawing/move-view', { sourceLocation: at(6, file), at: [1, 2] }],
        ['/drawing/delete', { sourceLocation: at(6, file) }],
        ['/drawing/add-sheet', { filePath: file, size: 'A3' }],
      ] as [string, unknown][]) {
        const res = await postToRouter(local, route, body);
        expect(res.status).toBe(403);
        expect(res.body).toMatchObject({ success: false, code: 'package-read-only' });
        expect(res.body.reason).toContain('belongs to `@acme/kit` 0.1.0 and is read-only');
      }
    } finally {
      project.dispose();
    }
  });

  it('an edit the code does not take is a 422 with the reason, before anything is sent', async () => {
    const res = await post('/drawing/move-view', { sourceLocation: at(5), at: [1, 2] });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ success: false, reason: expect.stringContaining('line 5 is not a view() or projectedView() statement') });
    expect((await post('/drawing/view-properties', { sourceLocation: at(7), set: { rotate: 30 } })).body.reason).toContain('cannot be turned');
    expect(relayed).toEqual([]);
  });
});

describe('the edit dispatcher and a drawing file', () => {
  const spec = (filePath: string, more: Partial<ApplyFeatureEditSpec> = {}): ApplyFeatureEditSpec =>
    ({ feature: 'sketch', filePath, producers: [], parts: [], imports: [], ...more });

  it('refuses a part or assembly edit of a drawing file, whichever way it is sent', async () => {
    const reason = 'bracket.drawing.js is a drawing: it holds sheets and views, and takes no part or assembly feature — edit its views on the sheet, or in its code.';
    for (const edit of [
      spec(drawingFile),
      spec(drawingFile, { feature: 'fillet' }),
      spec(drawingFile, { newPart: {} } as any),
      spec(drawingFile, { removeFeature: { statement: { line: 6, expectedText: '' } } }),
      spec(drawingFile, { partRename: { sourceLine: 4, name: 'X' } }),
      spec(`virtual:live-render:${drawingFile}`, { paramEdit: {} as any }),
    ]) {
      expect(FeatureEditDispatcher.kindRefusal(edit)).toEqual({ status: 422, code: 'drawing-file', reason });
      expect(await dispatcher.send(edit)).toEqual({ error: reason });
      expect(await dispatcher.applyInMemory(edit)).toEqual({ status: 422, code: 'drawing-file', reason });
    }
    const probe = new Router();
    probe.post('/probe', async (_req, res) => {
      await dispatcher.dispatch(res, spec(drawingFile, { feature: 'extrude' }), { success: true });
    });
    expect(await postToRouter(probe, '/probe', {})).toEqual({ status: 422, body: { success: false, code: 'drawing-file', reason } });
    expect(relayed).toEqual([]);
  });

  it('lets a drawing edit and a breakpoint through, and leaves part and assembly files as they were', async () => {
    expect(FeatureEditDispatcher.kindRefusal(spec(drawingFile, { drawingEdit: { op: 'delete', line: 6 } }))).toBeNull();
    expect(FeatureEditDispatcher.kindRefusal(spec(drawingFile, { timelineBreakpoint: {} as any }))).toBeNull();
    expect(FeatureEditDispatcher.kindRefusal(spec(drawingFile, { pauseAfter: {} as any }))).toBeNull();
    for (const file of [`${root}/bracket.part.js`, `${root}/frame.assembly.js`, `${root}/old.fluid.js`, `${root}/sizes.params.js`]) {
      expect(FeatureEditDispatcher.kindRefusal(spec(file))).toBeNull();
      expect(FeatureEditDispatcher.kindRefusal(spec(file, { feature: 'fillet' }))).toBeNull();
      expect(FeatureEditDispatcher.kindRefusal(spec(file, { drawingEdit: { op: 'delete', line: 6 } }))).toMatchObject({ status: 422, code: 'not-a-drawing' });
    }
    expect(await dispatcher.send(spec(`${root}/bracket.part.js`, { drawingEdit: { op: 'add-sheet', size: 'A3' } })))
      .toEqual({ error: 'bracket.part.js is not a drawing — sheets and views are edited in a *.drawing.js file.' });
  });
});

describe('POST /drawing/move-view', () => {
  it('writes .at() and answers the line of the statement', async () => {
    const res = await post('/drawing/move-view', { sourceLocation: at(9), at: [300.04, 200] });
    expect(res).toEqual({ status: 200, body: { success: true, filePath: drawingFile, line: 9 } });
    expect((await sent()).spec).toEqual({
      feature: 'sketch', filePath: drawingFile, producers: [], parts: [], imports: [],
      drawingEdit: { op: 'move-view', line: 9, at: [300.04, 200] },
    });
    expect(await written()).toEqual([`view(bracket, 'iso').at(300, 200).scale(1, 2).hiddenLines(false);`]);
  });

  it('moves a lined up projected view along the line to its parent only: the other coordinate is the one it has', async () => {
    // The side view sits right of the front view: x is its own, y the front view's.
    await post('/drawing/move-view', { sourceLocation: at(8), at: [250, 99] });
    expect(await written()).toEqual([`const side = projectedView(front, 'right').at(250, 170);`]);
    relayed = [];
    // The top view sits below: y is its own.
    await post('/drawing/move-view', { sourceLocation: at(7), at: [33, 80] });
    expect(await written()).toEqual([`const top = projectedView(front, 'below').at(120, 80);   // aligned with its parent, inherits scale`]);
  });

  it('writes what it was sent for a view the last render does not know', async () => {
    current = `${root}/other.drawing.js`;
    const res = await post('/drawing/move-view', { sourceLocation: at(8), at: [250, 99] });
    // Not the file on screen: no dry run, so no line.
    expect(res.body).toEqual({ success: true, filePath: drawingFile });
    expect((await sent()).spec.drawingEdit).toEqual({ op: 'move-view', line: 8, at: [250, 99] });
  });
});

describe('POST /drawing/align-view', () => {
  it('frees a projected view where the last render placed it', async () => {
    const res = await post('/drawing/align-view', { sourceLocation: at(8), aligned: false });
    expect(res.body).toEqual({ success: true, filePath: drawingFile, line: 8 });
    expect(await written()).toEqual([`const side = projectedView(front, 'right').aligned(false).at(214.3, 170);`]);
  });

  it('frees it where the body says, when it says', async () => {
    await post('/drawing/align-view', { sourceLocation: at(7), aligned: false, at: [140, 95] });
    expect(await written()).toEqual([`const top = projectedView(front, 'below').aligned(false).at(140, 95);   // aligned with its parent, inherits scale`]);
  });

  it('lines a freed view up again, its place rewritten to where it lands', async () => {
    code = SAMPLE.replace(`projectedView(front, 'right');`, `projectedView(front, 'right').aligned(false).at(300, 60);`);
    const res = await post('/drawing/align-view', { sourceLocation: at(8), aligned: true, at: [300, 60] });
    expect(res.body.line).toBe(8);
    // Right of the front view: its x stays, its y is the front view's again.
    expect(await written()).toEqual([`const side = projectedView(front, 'right').at(300, 170);`]);
  });

  it('refuses a view()', async () => {
    const res = await post('/drawing/align-view', { sourceLocation: at(6), aligned: false });
    expect(res.status).toBe(422);
    expect(res.body.reason).toContain('only a projected view, a section view and an auxiliary view are lined up');
  });
});

describe('POST /drawing/view-properties', () => {
  it('sends the properties named and no other key', async () => {
    const res = await post('/drawing/view-properties', { sourceLocation: at(9), set: { scale: [1, 1], hiddenLines: null, tangentEdges: 'phantom', colour: 'red' } });
    expect(res.body).toEqual({ success: true, filePath: drawingFile, line: 9 });
    expect((await sent()).spec.drawingEdit).toEqual({ op: 'view-properties', line: 9, set: { scale: [1, 1], hiddenLines: null, tangentEdges: 'phantom' } });
    expect(await written()).toEqual([`view(bracket, 'iso').at(330, 230).tangentEdges('phantom');`]);
  });

  it('changes an orientation and a side', async () => {
    await post('/drawing/view-properties', { sourceLocation: at(6), set: { orientation: 'top' } });
    expect(await written()).toEqual([`const front = view(bracket, 'top').at(120, 170).scale(1, 1);`]);
    relayed = [];
    await post('/drawing/view-properties', { sourceLocation: at(8), set: { side: 'left' } });
    expect(await written()).toEqual([`const side = projectedView(front, 'left');`]);
  });
});

describe('POST /drawing/insert-view', () => {
  it('imports the part by the path that reaches it from the drawing, and answers the new statement\'s line', async () => {
    const res = await post('/drawing/insert-view', {
      sheet: at(5), model: { file: `${root}/parts/plate.part.js`, exportName: 'plate', kind: 'value' }, orientation: 'top', at: [200, 100], scale: [1, 2],
    });
    expect(res.body).toEqual({ success: true, filePath: drawingFile, line: 11 });
    const result = await sent();
    expect(result.spec.drawingEdit).toMatchObject({ op: 'insert-view', sheetLine: 5, model: { importFrom: './parts/plate.part.js', exportName: 'plate', kind: 'value' } });
    expect(await written()).toEqual([`import { plate } from './parts/plate.part.js';`, `view(plate, 'top').name('View 3').at(200, 100).scale(1, 2);`]);
    expect(result.code.split('\n')[10]).toBe(`  view(plate, 'top').name('View 3').at(200, 100).scale(1, 2);`);
  });

  it('adds no import for a part the drawing has, and goes after the row asked for', async () => {
    const res = await post('/drawing/insert-view', { sheet: at(5), after: at(6), model: { file: `${root}/bracket.part.js`, exportName: 'bracket' } });
    expect(res.body.line).toBe(7);
    expect(await written()).toEqual([`view(bracket, 'front').name('View 3');`]);
  });

  it('refuses an assembly, a drawing, and a row of another file', async () => {
    const assembly = await post('/drawing/insert-view', { sheet: at(5), model: { file: `${root}/frame.assembly.js`, exportName: 'frame' } });
    expect(assembly).toEqual({ status: 422, body: { success: false, reason: 'An assembly cannot be drawn yet — a view takes a part.' } });
    expect((await post('/drawing/insert-view', { sheet: at(5), model: { file: `${root}/bracket.part.js`, exportName: 'frame', kind: 'assembly' } })).status).toBe(422);
    expect((await post('/drawing/insert-view', { sheet: at(5), model: { file: `${root}/other.drawing.js`, exportName: 'd' } })).body.reason).toContain('a drawing file exports none');
    expect((await post('/drawing/insert-view', { sheet: at(5), after: at(6, `${root}/other.drawing.js`), model: { file: `${root}/bracket.part.js`, exportName: 'bracket' } })).status).toBe(422);
    expect(relayed).toEqual([]);
  });
});

describe('POST /drawing/insert-projected-view', () => {
  it('binds a bare parent and writes the view after it', async () => {
    const res = await post('/drawing/insert-projected-view', { parent: at(9), side: 'left' });
    expect(res.body).toEqual({ success: true, filePath: drawingFile, line: 10 });
    expect(await written()).toEqual([
      `const iso = view(bracket, 'iso').at(330, 230).scale(1, 2).hiddenLines(false);`,
      `projectedView(iso, 'left').name('Projected view 3');`,
    ]);
  });

  it('places it along the line to its parent, and anywhere when it is freed', async () => {
    await post('/drawing/insert-projected-view', { parent: at(6), side: 'above', at: [90, 260] });
    expect(await written()).toEqual([`projectedView(front, 'above').name('Projected view 3').at(120, 260);`]);
    relayed = [];
    await post('/drawing/insert-projected-view', { parent: at(6), side: 'left', at: [40, 60], aligned: false, name: 'Detached' });
    expect(await written()).toEqual([`projectedView(front, 'left').name('Detached').aligned(false).at(40, 60);`]);
  });
});

describe('POST /drawing/delete, and the timeline\'s Remove on a drawing', () => {
  it('lists what goes along first, then deletes it all in one edit', async () => {
    const dry = await post('/drawing/delete', { sourceLocation: at(6), dryRun: true });
    expect(dry).toEqual({
      status: 200,
      body: {
        success: true,
        kind: 'view',
        dependents: [{ name: 'top', line: 7, kind: 'projected-view' }, { name: 'side', line: 8, kind: 'projected-view' }],
        connectors: [],
      },
    });
    expect(relayed).toEqual([]);
    const res = await post('/drawing/delete', { sourceLocation: at(6) });
    expect(res.body).toEqual({ success: true, filePath: drawingFile, removed: 3 });
    const result = await sent();
    expect(result.spec.drawingEdit).toEqual({ op: 'delete', line: 6, expectedText: `const front = view(bracket, 'front').at(120, 170).scale(1, 1);` });
    expect(result.code.split('\n').slice(4, 7)).toEqual([
      `  sheet('A3', { standard: 'iso' });            // landscape, first angle`,
      `  view(bracket, 'iso').at(330, 230).scale(1, 2).hiddenLines(false);`,
      `});`,
    ]);
  });

  it('deletes a sheet with its views', async () => {
    const dry = await post('/drawing/delete', { sourceLocation: at(5), dryRun: true });
    expect(dry.body.kind).toBe('sheet');
    expect(dry.body.dependents.map((d: any) => d.line)).toEqual([6, 7, 8, 9]);
    expect((await post('/drawing/delete', { sourceLocation: at(5) })).body.removed).toBe(5);
    // The part no view is left of is no longer imported.
    expect((await sent()).code).toBe([SAMPLE.split('\n')[0], ``, SAMPLE.split('\n')[3], `});`, ``].join('\n'));
  });

  it('is what /remove-feature does for a drawing row: the dry run, the cascade and the plain form', async () => {
    const dry = await post('/remove-feature', { sourceLocation: at(6), dryRun: true });
    expect(dry.body).toMatchObject({ success: true, dependents: [{ name: 'top', line: 7 }, { name: 'side', line: 8 }], connectors: [] });
    expect(relayed).toEqual([]);
    for (const body of [{ sourceLocation: at(6), cascade: true }, { sourceLocation: at(6) }]) {
      relayed = [];
      const res = await post('/remove-feature', body);
      expect(res.body).toMatchObject({ success: true, removed: 3 });
      // One acked edit, never the host's own single-statement removal.
      expect((await sent()).spec.drawingEdit).toMatchObject({ op: 'delete', line: 6 });
    }
  });

  it('refuses a row of a drawing that is not on screen, and a line that is no row', async () => {
    current = `${root}/other.drawing.js`;
    expect((await post('/drawing/delete', { sourceLocation: at(6) })).body.reason).toContain('the drawing on screen');
    current = drawingFile;
    const res = await post('/drawing/delete', { sourceLocation: at(4) });
    expect(res.status).toBe(422);
    expect(res.body.reason).toContain('is not a view, a sheet or an annotation');
  });

  it('deletes a dimension by its row, alone, and lists a view\'s dimensions with what it takes along', async () => {
    code = SAMPLE
      .replace(`projectedView } from`, `projectedView, dimension } from`)
      .replace(`});\n`, `  dimension(front.feature('Base').startEdges()).name('Length');\n  dimension(top.feature('Boss').sideFaces());\n});\n`);
    expect((await post('/drawing/delete', { sourceLocation: at(10), dryRun: true })).body).toEqual({ success: true, kind: 'annotation', dependents: [], connectors: [] });
    expect((await post('/drawing/delete', { sourceLocation: at(7), dryRun: true })).body).toMatchObject({
      kind: 'projected-view',
      dependents: [{ name: 'dimension', line: 11, kind: 'annotation' }],
    });
    expect(relayed).toEqual([]);
    const res = await post('/drawing/delete', { sourceLocation: at(10) });
    expect(res.body).toEqual({ success: true, filePath: drawingFile, removed: 1 });
    const result = await sent();
    expect(result.spec.drawingEdit).toEqual({ op: 'delete', line: 10, expectedText: `dimension(front.feature('Base').startEdges()).name('Length');` });
    expect(result.code.split('\n').slice(8, 11)).toEqual([
      `  view(bracket, 'iso').at(330, 230).scale(1, 2).hiddenLines(false);`,
      `  dimension(top.feature('Boss').sideFaces());`,
      `});`,
    ]);
    // The timeline's Remove reaches the same edit.
    relayed = [];
    expect((await post('/remove-feature', { sourceLocation: at(11) })).body).toMatchObject({ success: true, removed: 1 });
    expect((await sent()).spec.drawingEdit).toMatchObject({ op: 'delete', line: 11 });
  });
});

describe('POST /drawing/add-sheet and /drawing/set-sheet', () => {
  it('adds a sheet to the drawing on screen and answers its line', async () => {
    const res = await post('/drawing/add-sheet', { size: 'A4', standard: 'iso', orientation: 'portrait' });
    expect(res.body).toEqual({ success: true, filePath: drawingFile, line: 11 });
    expect((await written()).filter((line) => line !== '')).toEqual([`sheet('A4', { orientation: 'portrait' }).name('Sheet 2');`]);
  });

  it('resizes a sheet and changes its standard', async () => {
    const res = await post('/drawing/set-sheet', { sourceLocation: at(5), size: 'A2', standard: 'asme' });
    expect(res.body).toEqual({ success: true, filePath: drawingFile, line: 5 });
    expect(await written()).toEqual([`sheet('A2', { standard: 'asme' });            // landscape, first angle`]);
  });
});

describe('POST /drawing/create', () => {
  const lines = (file: string) => fs.readFileSync(`${root}/${file}`, 'utf8').split('\n');

  it('writes a drawing of the part on screen beside it: three views and the isometric one, at the largest scale that fits', async () => {
    // A file of one part: what is on screen is that part.
    fs.writeFileSync(`${root}/bracket.part.js`, BRACKET_PART.replace(`export const plate = part("Plate", () => {});\n`, ''));
    current = `${root}/bracket.part.js`;
    const res = await post('/drawing/create', { part: 'bracket.part.js', views: 'three-view+iso', scale: 'auto' });
    expect(res.status).toBe(200);
    // The name is taken: the next number.
    expect(res.body).toEqual({
      success: true,
      path: 'bracket-2.drawing.js',
      absPath: `${root}/bracket-2.drawing.js`,
      kind: 'drawing',
      part: { file: `${root}/bracket.part.js`, exportName: 'bracket' },
      scale: [2, 1],
      fits: true,
      placed: true,
    });
    const text = lines('bracket-2.drawing.js');
    expect(text.slice(0, 6)).toEqual([
      `import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';`,
      `import { bracket } from './bracket.part.js';`,
      ``,
      `export const bracket2Drawing = drawing('Angle bracket', () => {`,
      `  sheet('A3');`,
      ``,
    ]);
    expect(text[6]).toMatch(/^  const front = view\(bracket, 'front'\)\.name\('Front'\)\.at\(\d+, \d+\)\.scale\(2, 1\);$/);
    expect(text.slice(7, 9)).toEqual([`  projectedView(front, 'below').name('Top');`, `  projectedView(front, 'right').name('Side');`]);
    expect(text[9]).toMatch(/^  view\(bracket, 'iso'\)\.name\('Isometric'\)\.at\(\d+, \d+\)\.scale\(2, 1\);$/);
    expect(text.slice(10)).toEqual([`});`, ``]);
    // The part is on screen: its box is the scene's, and nothing was built for it.
    expect(scratch).toEqual([]);
    expect(SAMPLE).toBe(fs.readFileSync(drawingFile, 'utf8'));
    expect(relayed).toEqual([]);
  });

  it('builds the export asked for off screen when its file builds several parts, on screen or not: the scene is the box of them all', async () => {
    current = `${root}/bracket.part.js`;
    const res = await post('/drawing/create', { part: 'bracket.part.js', exportName: 'plate', views: 'front' });
    expect(res.body).toMatchObject({ success: true, path: 'bracket-2.drawing.js', scale: [1, 2], part: { exportName: 'plate' } });
    expect(scratch).toEqual([{ file: `${root}/bracket.part.js`, exportName: 'plate', reuse: true }]);
    scratch = [];
    await post('/drawing/create', { part: 'bracket.part.js', views: 'front' });
    expect(scratch).toEqual([{ file: `${root}/bracket.part.js`, exportName: 'bracket', reuse: true }]);
  });

  it('refuses an export the part\'s file does not have, and writes nothing', async () => {
    const res = await post('/drawing/create', { part: 'bracket.part.js', exportName: 'nope', views: 'front' });
    expect(res).toEqual({ status: 422, body: { success: false, reason: 'bracket.part.js exports no nope — its parts are bracket, plate.' } });
    expect(scratch).toEqual([]);
    expect(fs.readdirSync(root).filter((name) => name.endsWith('.drawing.js'))).toEqual(['bracket.drawing.js']);
    // An export that is no part('…') statement is taken at its word: a function that returns a part.
    expect((await post('/drawing/create', { part: 'bracket.part.js', exportName: 'make', views: 'none' })).status).toBe(200);
  });

  it('builds a part that is not on screen off screen for its box, and takes the export asked for', async () => {
    const res = await post('/drawing/create', { part: `${root}/parts/plate.part.js`, exportName: 'plate', views: 'front', standard: 'asme', size: 'B' });
    expect(res.body).toMatchObject({ success: true, path: 'parts/plate.drawing.js', scale: [1, 2], fits: true, part: { exportName: 'plate' } });
    expect(scratch).toEqual([{ file: `${root}/parts/plate.part.js`, exportName: 'plate', reuse: true }]);
    const text = lines('parts/plate.drawing.js');
    expect(text[1]).toBe(`import { plate } from './plate.part.js';`);
    expect(text[3]).toBe(`export const plateDrawing = drawing('Plate', () => {`);
    expect(text[4]).toBe(`  sheet('B');`);
    expect(text[6]).toMatch(/^  view\(plate, 'front'\)\.name\('Front'\)\.at\(\d+, \d+\)\.scale\(1, 2\);$/);
  });

  it('writes the scale given, the box given, and the standard and orientation asked for', async () => {
    const res = await post('/drawing/create', {
      part: 'bracket.part.js', exportName: 'plate', size: 'A4', standard: 'asme', orientation: 'portrait', views: 'three-view',
      scale: [1, 5], bounds: { min: [0, 0, 0], max: [10, 10, 10] }, unit: 'in',
    });
    expect(res.body).toMatchObject({ success: true, path: 'bracket-2.drawing.js', scale: [1, 5], fits: true });
    const text = lines('bracket-2.drawing.js');
    expect(text[1]).toBe(`import { plate } from './bracket.part.js';`);
    expect(text[3]).toBe(`export const bracket2Drawing = drawing('Plate', () => {`);
    expect(text[4]).toBe(`  sheet('A4', { standard: 'asme', orientation: 'portrait' });`);
    expect(text[7]).toBe(`  projectedView(front, 'above').name('Top');`);
    expect(scratch).toEqual([]);
    // A scale too large for the sheet is written all the same, and said.
    const large = await post('/drawing/create', { part: 'bracket.part.js', views: 'three-view', scale: [20, 1], bounds: { min: [0, 0, 0], max: [60, 40, 30] } });
    expect(large.body).toMatchObject({ success: true, path: 'bracket-3.drawing.js', scale: [20, 1], fits: false });
  });

  it('writes a sheet alone for no views, and unplaced views at 1:1 when the part\'s box cannot be had', async () => {
    const none = await post('/drawing/create', { part: 'bracket.part.js', views: 'none' });
    expect(none.body).toMatchObject({ success: true, scale: [1, 1], placed: false });
    expect(lines('bracket-2.drawing.js').join('\n')).toBe(`import { drawing, sheet } from 'fluidcad/drawing';\n\nexport const bracket2Drawing = drawing('Angle bracket', () => {\n  sheet('A3');\n});\n`);
    expect(scratch).toEqual([]);

    current = `${root}/bracket.part.js`;
    bounds = null;
    scratch = [];
    // Neither the scene nor a build knows the box.
    const res = await postToRouter(withoutBox(), '/drawing/create', { part: 'bracket.part.js', views: 'three-view' });
    expect(res.body).toMatchObject({ success: true, path: 'bracket-3.drawing.js', scale: [1, 1], fits: true, placed: false });
    expect(lines('bracket-3.drawing.js')[6]).toBe(`  const front = view(bracket, 'front').name('Front');`);
  });

  /** A router over an engine that knows no part's box. */
  function withoutBox(): Router {
    const blind = {
      getCurrentFileName: () => `${root}/bracket.part.js`,
      getCurrentCode: (): null => null,
      getRenderedBounds: (): null => null,
      getSceneUnit: () => 'mm',
      getLiveBuffer: (): null => null,
      scratchBuild: async () => { throw new Error('no engine'); },
    } as unknown as FluidCadServer;
    const local = new Router();
    local.use(createDrawingEditsRouter({ fluidCadServer: blind, dispatcher, projectPath: root }));
    return local;
  }

  it('refuses an assembly, a file that exports no part, a file outside the project', async () => {
    expect(await post('/drawing/create', { part: 'frame.assembly.js' })).toEqual({
      status: 422, body: { success: false, reason: 'An assembly cannot be drawn yet — a drawing is made of a part.' },
    });
    expect((await post('/drawing/create', { part: 'bracket.drawing.js' })).body.reason).toBe('bracket.drawing.js is not a part file.');
    fs.writeFileSync(`${root}/empty.part.js`, `const a = 1;\n`);
    expect((await post('/drawing/create', { part: 'empty.part.js' })).body.reason).toContain('exports no part');
    expect((await post('/drawing/create', { part: '../elsewhere.part.js' })).status).toBe(403);
    expect((await post('/drawing/create', { part: 'missing.part.js' })).status).toBe(404);
    expect(fs.readdirSync(root).filter((name) => name.endsWith('.drawing.js'))).toEqual(['bracket.drawing.js']);
  });

  it('tells the page of the write, for the watcher\'s echo', async () => {
    const writes: [string, string][] = [];
    const local = new Router();
    local.use(createDrawingEditsRouter({
      fluidCadServer: { getCurrentFileName: () => '', getLiveBuffer: (): null => null, getRenderedBounds: (): null => null, getSceneUnit: () => 'mm', scratchBuild: async (): Promise<null> => null } as any,
      dispatcher,
      projectPath: root,
      onWrite: (absPath, content) => writes.push([absPath, content]),
    }));
    await postToRouter(local, '/drawing/create', { part: 'parts/plate.part.js', views: 'none' });
    expect(writes).toEqual([[`${root}/parts/plate.drawing.js`, fs.readFileSync(`${root}/parts/plate.drawing.js`, 'utf8')]]);
  });
});

describe('DeclaredParts', () => {
  it('tells whether a file\'s text can export a name', async () => {
    const code = [
      `import { part } from 'fluidcad/core';`,
      `const hidden = part('Hidden', () => {});`,
      `const inner = part('Inner', () => {});`,
      `export const a = part('A', () => {}), b = 2;`,
      `export function make() { return part('Made', () => {}); }`,
      `export class Kit {}`,
      `export { inner, inner as outer };`,
      ``,
    ].join('\n');
    for (const name of ['a', 'b', 'make', 'Kit', 'inner', 'outer']) {
      expect(await DeclaredParts.exports(code, name), name).toBe(true);
    }
    for (const name of ['hidden', 'part', 'nope']) {
      expect(await DeclaredParts.exports(code, name), name).toBe(false);
    }
    // What another module passes on, the text does not settle.
    expect(await DeclaredParts.exports(`export * from './parts.js';\n`, 'anything')).toBe(true);
    expect(await DeclaredParts.exports(`export { x as plate } from './parts.js';\n`, 'plate')).toBe(true);
  });

  it('lists the parts a file exports from its top level, with the names they were given', async () => {
    expect(await DeclaredParts.of(BRACKET_PART)).toEqual([{ exportName: 'bracket', name: 'Angle bracket' }, { exportName: 'plate', name: 'Plate' }]);
    expect(await DeclaredParts.of(`export const a = 1;\nconst b = part('B', () => {});\nexport const c = part(name, () => {});\n`)).toEqual([{ exportName: 'c', name: null }]);
  });
});
