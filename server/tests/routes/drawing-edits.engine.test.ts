import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Router } from '../../src/http/router.ts';
import { createDrawingEditsRouter } from '../../src/routes/drawing-edits.ts';
import { createTimelineRouter } from '../../src/routes/timeline.ts';
import { FeatureEditDispatcher } from '../../src/edit-dispatch.ts';
import { applyFeatureEdit } from '../../src/apply-feature-edit/index.ts';
import { FluidCadServer } from '../../src/fluidcad-server/index.ts';
import type { SceneRenderedData } from '../../src/fluidcad-server/render-types.ts';
import { SheetFrames, Sheets } from '../../../lib/dist/io/drawing/index.js';
import { postToRouter } from '../fixtures/post-to-router.ts';
import { OVER_VITE, projectHost, type ProjectSceneHost } from '../fixtures/project-host.ts';

// The drawing routes over a real engine: a project on disk, a server that
// renders it, and a stand-in for the editor that applies each edit the
// routes dispatch to its buffer and renders the result — the round trip of
// the page's editor host. What `drawing-edits.test.ts` checks against rows
// it wrote by hand is checked here against the rows the engine renders:
// where a view is, what a projected view inherits, and that the line every
// answer carries is the `sourceLocation.line` of the statement's row in the
// render that follows.
//
// The routes address a statement by its row's line, so the lines must be
// the file's: under Vitest, Vite's runner puts its own lines above a
// module's (`OVER_VITE`), and the sequence runs with the browser's scene
// host only (the `browser-host` project of vitest.config.ts).

const FIXTURE = path.resolve(__dirname, '../../../lib/tests/fixtures/drawing');

/** A file of two parts of very different sizes: a disc 300 across, a pin 12 across and 40 long. */
const PAIR_PART = [
  `import { circle, extrude, part, sketch } from 'fluidcad/core';`,
  ``,
  `export const plate = part('Plate', () => {`,
  `  sketch('top', () => {`,
  `    circle([0, 0], 300);`,
  `  });`,
  `  extrude(12);`,
  `});`,
  ``,
  `export const pin = part('Pin', () => {`,
  `  sketch('top', () => {`,
  `    circle([0, 0], 12);`,
  `  });`,
  `  extrude(40);`,
  `});`,
  ``,
].join('\n');

async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const spies = (['log', 'table', 'warn', 'error'] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => {}));
  try {
    return await fn();
  } finally {
    for (const spy of spies) {
      spy.mockRestore();
    }
  }
}

describe.skipIf(OVER_VITE)('the drawing routes over a real engine', () => {
  let root: string;
  let host: ProjectSceneHost;
  let engine: FluidCadServer;
  let router: Router;
  let dispatcher: FeatureEditDispatcher;
  let drawingFile: string;
  /** The last render of the drawing. */
  let rendered: SceneRenderedData;
  /** The edits the routes dispatched, in order. */
  let dispatched: any[];
  /** The editor's undo stack: the drawing's text before each edit. */
  let history: string[];

  const at = (rel: string) => path.join(root, rel).replace(/\\/g, '/');
  const text = () => fs.readFileSync(drawingFile, 'utf8');
  const body = () => text().split('\n');
  const post = (route: string, payload: unknown) => postToRouter(router, route, payload);

  const rows = () => rendered.drawing!.rows;
  const row = (name: string) => {
    const found = rows().find((candidate) => candidate.name === name);
    if (!found) {
      throw new Error(`no row named ${name} among ${rows().map((candidate) => candidate.name).join(', ')}`);
    }
    return found;
  };
  /** A row as a route addresses it. */
  const loc = (name: string) => ({ filePath: drawingFile, line: row(name).sourceLocation!.line });
  /** The 1-based line of the file holding `fragment`. */
  const lineOf = (fragment: string) => {
    const index = body().findIndex((line) => line.includes(fragment));
    if (index < 0) {
      throw new Error(`no line holds ${fragment}:\n${text()}`);
    }
    return index + 1;
  };
  const where = (name: string) => row(name).properties!.at;

  async function open(file: string): Promise<SceneRenderedData> {
    return (await quietly(() => engine.updateLiveCode(file, fs.readFileSync(file, 'utf8'))))!;
  }

  /** One request that edits the drawing: answered 200, dispatched as one edit, and every row of the render that follows built. */
  async function edit(route: string, payload: unknown): Promise<any> {
    const before = dispatched.length;
    const res = await post(route, payload);
    expect(res.body.reason ?? res.body.error).toBeUndefined();
    expect(res.status).toBe(200);
    expect(dispatched.length - before).toBe(1);
    expect(rendered.compileError).toBeUndefined();
    expect(rows().filter((candidate) => candidate.status !== 'ok').map((candidate) => `${candidate.name}: ${candidate.message}`)).toEqual([]);
    // Every row is at its statement: the line the render gives it holds a statement of its kind.
    for (const candidate of rows()) {
      const callee = candidate.kind === 'sheet' ? 'sheet(' : candidate.kind === 'view' ? 'view(' : 'projectedView(';
      expect(body()[candidate.sourceLocation!.line - 1], candidate.name).toContain(callee);
    }
    return res.body;
  }

  beforeAll(async () => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'fluidcad-drawing-edits-engine-')).replace(/\\/g, '/');
    fs.cpSync(FIXTURE, root, { recursive: true });
    fs.rmSync(path.join(root, 'bracket.drawing.js'));
    fs.writeFileSync(path.join(root, 'pair.part.js'), PAIR_PART);
    fs.writeFileSync(path.join(root, 'init.js'), `import { init } from 'fluidcad'\n\nexport default await init()\n`);
    host = projectHost();
    engine = new FluidCadServer(host);
    await quietly(() => engine.init(root));

    dispatched = [];
    history = [];
    // The editor: its buffer is the file, an edit is applied to it, saved and rendered, then acknowledged.
    dispatcher = new FeatureEditDispatcher(engine, (msg) => {
      if (msg.type !== 'apply-feature-edit') {
        return false;
      }
      dispatched.push(msg.spec);
      const { editId, ...spec } = msg.spec;
      void (async () => {
        const code = fs.readFileSync(spec.filePath, 'utf8');
        const result = await applyFeatureEdit(code, spec);
        if (!result.error && result.newCode !== code) {
          history.push(code);
          fs.writeFileSync(spec.filePath, result.newCode);
          rendered = (await quietly(() => engine.updateLiveCode(spec.filePath, result.newCode)))!;
        }
        dispatcher.settle(editId, result.error, result.error ? undefined : result.newCode !== code);
      })();
      return true;
    });
    router = new Router();
    router.use(createDrawingEditsRouter({ fluidCadServer: engine, dispatcher, projectPath: root }));
    router.use(createTimelineRouter(engine, () => {}, () => {}, { dispatcher, projectPath: root }));
  }, 120_000);

  afterAll(async () => {
    await host.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('creates a drawing of the part on screen, laid out from the scene\'s box at the scale that fits', async () => {
    await open(at('bracket.part.js'));
    expect(engine.getRenderedBounds()).toEqual({ min: [0, -20, 0], max: [60, 20, 30] });
    const res = await post('/drawing/create', { part: 'bracket.part.js', views: 'three-view+iso', scale: 'auto', size: 'A3', standard: 'iso' });
    expect(res.body).toMatchObject({ success: true, path: 'bracket.drawing.js', scale: [2, 1], fits: true, placed: true });
    drawingFile = res.body.absPath;
    expect(text()).toBe([
      `import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';`,
      `import { bracket } from './bracket.part.js';`,
      ``,
      `export const bracketDrawing = drawing('Bracket', () => {`,
      `  sheet('A3');`,
      ``,
      `  const front = view(bracket, 'front').name('Front').at(74, 208).scale(2, 1);`,
      `  projectedView(front, 'below').name('Top');`,
      `  projectedView(front, 'right').name('Side');`,
      `  view(bracket, 'iso').name('Isometric').at(242, 123).scale(2, 1);`,
      `});`,
      ``,
    ].join('\n'));

    rendered = await open(drawingFile);
    expect(rendered.compileError).toBeUndefined();
    expect(rows().map((candidate) => [candidate.name, candidate.kind, candidate.status, candidate.sourceLocation!.line])).toEqual([
      ['Sheet 1', 'sheet', 'ok', 5],
      ['Front', 'view', 'ok', 7],
      ['Top', 'projected-view', 'ok', 8],
      ['Side', 'projected-view', 'ok', 9],
      ['Isometric', 'view', 'ok', 10],
    ]);
    // The projected views are where the layout expected the engine to put them: 20 mm from the front view, first angle.
    expect(where('Top')).toEqual([74, 148]);
    expect(where('Side')).toEqual([254, 208]);
    // Every view is inside the frame and clear of the title block.
    const sheet = rendered.drawing!.drawing.sheets[0];
    const frame = SheetFrames.frame(sheet.size, 'iso');
    const block = SheetFrames.titleBlockBox(sheet.size, 'iso');
    expect(sheet.views).toHaveLength(4);
    for (const view of sheet.views) {
      const bounds = Sheets.bounds(view)!;
      expect(bounds.min.x).toBeGreaterThanOrEqual(frame.min.x);
      expect(bounds.max.x).toBeLessThanOrEqual(frame.max.x);
      expect(bounds.min.y).toBeGreaterThanOrEqual(frame.min.y);
      expect(bounds.max.y).toBeLessThanOrEqual(frame.max.y);
      expect(bounds.min.y >= block.max.y || bounds.max.x <= block.min.x).toBe(true);
    }
    expect(engine.getCurrentDrawing()!.rows).toHaveLength(5);
  }, 120_000);

  it('creates a drawing of one part of a file of two from a build of that part alone, on screen or not', async () => {
    // Not on screen: the drawing is.
    const pin = await post('/drawing/create', { part: 'pair.part.js', exportName: 'pin', views: 'three-view' });
    expect(pin.body).toMatchObject({ success: true, path: 'pair.drawing.js', scale: [2, 1], placed: true, part: { exportName: 'pin' } });
    // On screen: the scene is the box of both parts, which is not the pin's.
    await open(at('pair.part.js'));
    const again = await post('/drawing/create', { part: 'pair.part.js', exportName: 'pin', views: 'three-view' });
    expect(again.body).toMatchObject({ success: true, path: 'pair-2.drawing.js', scale: [2, 1], placed: true });
    const plate = await post('/drawing/create', { part: 'pair.part.js', views: 'front' });
    expect(plate.body).toMatchObject({ success: true, path: 'pair-3.drawing.js', scale: [1, 1], part: { exportName: 'plate' } });
    expect(fs.readFileSync(at('pair-2.drawing.js'), 'utf8')).toBe(fs.readFileSync(at('pair.drawing.js'), 'utf8').replace('pairDrawing', 'pair2Drawing'));
    const made = (await open(at('pair.drawing.js'))).drawing!;
    expect(made.rows.map((candidate) => candidate.status)).toEqual(['ok', 'ok', 'ok', 'ok']);
    expect((await post('/drawing/create', { part: 'pair.part.js', exportName: 'nope' })).status).toBe(422);
    rendered = await open(drawingFile);
  }, 120_000);

  it('moves a view, and the views projected from it follow; a projected view moves along its line only', async () => {
    const moved = await edit('/drawing/move-view', { sourceLocation: loc('Front'), at: [90.04, 200.26] });
    expect(moved).toEqual({ success: true, filePath: drawingFile, line: 7 });
    expect(moved.line).toBe(row('Front').sourceLocation!.line);
    expect(body()[6]).toBe(`  const front = view(bracket, 'front').name('Front').at(90, 200.3).scale(2, 1);`);
    expect(where('Front')).toEqual([90, 200.3]);
    expect(where('Top')).toEqual([90, 140.3]);
    expect(where('Side')).toEqual([270, 200.3]);
    expect(where('Isometric')).toEqual([242, 123]);

    // Dropped anywhere, a lined up view keeps its parent's coordinate across the line between them.
    const top = await edit('/drawing/move-view', { sourceLocation: loc('Top'), at: [150, 120] });
    expect(top.line).toBe(row('Top').sourceLocation!.line);
    expect(body()[7]).toBe(`  projectedView(front, 'below').name('Top').at(90, 120);`);
    expect(where('Top')).toEqual([90, 120]);
    await edit('/drawing/move-view', { sourceLocation: loc('Side'), at: [280, 100] });
    expect(body()[8]).toBe(`  projectedView(front, 'right').name('Side').at(280, 200.3);`);

    // A parent moved again: a placed child stays lined up, and keeps the coordinate it was given along the line.
    await edit('/drawing/move-view', { sourceLocation: loc('Front'), at: [110, 180] });
    expect(where('Top')).toEqual([110, 120]);
    expect(where('Side')).toEqual([280, 180]);
    expect(row('Top').properties).toMatchObject({ aligned: true, own: { at: true } });
  }, 120_000);

  it('frees a projected view where it is, moves it anywhere, and lines it up again', async () => {
    const freed = await edit('/drawing/align-view', { sourceLocation: loc('Side'), aligned: false });
    expect(freed.line).toBe(row('Side').sourceLocation!.line);
    // Where the last render had it, not what its statement said before the parent moved.
    expect(body()[8]).toBe(`  projectedView(front, 'right').name('Side').at(280, 180).aligned(false);`);
    expect(row('Side').properties).toMatchObject({ aligned: false, at: [280, 180], own: { aligned: true } });

    await edit('/drawing/move-view', { sourceLocation: loc('Side'), at: [300, 230] });
    expect(where('Side')).toEqual([300, 230]);

    await edit('/drawing/align-view', { sourceLocation: loc('Side'), aligned: true });
    expect(body()[8]).toBe(`  projectedView(front, 'right').name('Side').at(300, 180);`);
    expect(row('Side').properties).toMatchObject({ aligned: true, at: [300, 180], own: { aligned: false } });

    const refused = await post('/drawing/align-view', { sourceLocation: loc('Front'), aligned: false });
    expect(refused.status).toBe(422);
  }, 120_000);

  it('sets view properties: what a projected view inherits is not written, and a new side takes the old place off', async () => {
    const scaled = await edit('/drawing/view-properties', { sourceLocation: loc('Front'), set: { scale: [1, 2] } });
    expect(scaled.line).toBe(row('Front').sourceLocation!.line);
    expect(row('Front').properties).toMatchObject({ scale: [1, 2], own: { scale: true } });
    expect(row('Top').properties).toMatchObject({ scale: [1, 2], own: { scale: false } });
    expect(row('Side').properties).toMatchObject({ scale: [1, 2], own: { scale: false } });
    expect(row('Isometric').properties).toMatchObject({ scale: [2, 1] });

    await edit('/drawing/view-properties', { sourceLocation: loc('Isometric'), set: { hiddenLines: false } });
    expect(row('Isometric').properties).toMatchObject({ hiddenLines: false, own: { hiddenLines: true } });
    await edit('/drawing/view-properties', { sourceLocation: loc('Front'), set: { tangentEdges: 'phantom', rotate: 30 } });
    expect(row('Top').properties).toMatchObject({ tangentEdges: 'phantom', rotate: 30, own: { tangentEdges: false, rotate: false } });
    await edit('/drawing/view-properties', { sourceLocation: loc('Front'), set: { rotate: 0, tangentEdges: 'solid' } });
    expect(body()[6]).toBe(`  const front = view(bracket, 'front').name('Front').at(110, 180).scale(1, 2);`);

    // A value a projected view has from its parent anyway takes the call off.
    await edit('/drawing/view-properties', { sourceLocation: loc('Top'), set: { scale: [1, 1] } });
    expect(row('Top').properties).toMatchObject({ scale: [1, 1], own: { scale: true } });
    await edit('/drawing/view-properties', { sourceLocation: loc('Top'), set: { scale: [1, 2] } });
    expect(body()[7]).toBe(`  projectedView(front, 'below').name('Top').at(90, 120);`);
    expect(row('Top').properties).toMatchObject({ scale: [1, 2], own: { scale: false } });

    await edit('/drawing/view-properties', { sourceLocation: loc('Isometric'), set: { orientation: 'top' } });
    expect(row('Isometric').properties).toMatchObject({ orientation: 'top' });
    await edit('/drawing/view-properties', { sourceLocation: loc('Isometric'), set: { orientation: 'iso' } });

    // The side view goes to the left of its parent: its place to the right is taken off.
    await edit('/drawing/view-properties', { sourceLocation: loc('Side'), set: { side: 'left' } });
    expect(body()[8]).toBe(`  projectedView(front, 'left').name('Side');`);
    expect(row('Side').properties).toMatchObject({ side: 'left', aligned: true, own: { at: false } });
    expect(where('Side')![0]).toBeLessThan(where('Front')![0]);
    expect(where('Side')![1]).toBe(where('Front')![1]);

    await edit('/drawing/view-properties', { sourceLocation: loc('Front'), set: { scale: [1, 1] } });
    expect(body()[6]).toBe(`  const front = view(bracket, 'front').name('Front').at(110, 180);`);
    expect((await post('/drawing/view-properties', { sourceLocation: loc('Top'), set: { rotate: 10 } })).status).toBe(422);
  }, 120_000);

  it('inserts a view of a part the drawing does not import, and a projected view off a bare parent', async () => {
    const inserted = await edit('/drawing/insert-view', {
      sheet: loc('Sheet 1'), model: { file: at('pair.part.js'), exportName: 'pin' }, orientation: 'top', at: [60, 60], name: 'Pin',
    });
    expect(body()[2]).toBe(`import { pin } from './pair.part.js';`);
    expect(body()[11]).toBe(`  view(pin, 'top').name('Pin').at(60, 60);`);
    expect(inserted.line).toBe(12);
    expect(inserted.line).toBe(row('Pin').sourceLocation!.line);
    expect(row('Pin').properties).toMatchObject({ model: 'Pin', at: [60, 60], orientation: 'top' });

    const projected = await edit('/drawing/insert-projected-view', { parent: loc('Pin'), side: 'right', name: 'Pin side' });
    expect(body().slice(11, 13)).toEqual([
      `  const top = view(pin, 'top').name('Pin').at(60, 60);`,
      `  projectedView(top, 'right').name('Pin side');`,
    ]);
    expect(projected.line).toBe(row('Pin side').sourceLocation!.line);
    expect(row('Pin side').properties).toMatchObject({ side: 'right', aligned: true, parent: row('Pin').id });

    // Placed as it is inserted: along the line to its parent. Written after the views already projected from it.
    const above = await edit('/drawing/insert-projected-view', { parent: loc('Front'), side: 'above', at: [200, 250], name: 'Under' });
    expect(body()[10]).toBe(`  projectedView(front, 'above').name('Under').at(110, 250);`);
    expect(above.line).toBe(row('Under').sourceLocation!.line);
    expect(where('Under')).toEqual([110, 250]);
  }, 120_000);

  it('deletes a view with the views projected from it, after listing them; the timeline\'s Remove does the same', async () => {
    const before = dispatched.length;
    const dry = await post('/drawing/delete', { sourceLocation: loc('Pin'), dryRun: true });
    expect(dry.body).toEqual({
      success: true, kind: 'view', dependents: [{ name: 'Pin side', line: row('Pin side').sourceLocation!.line, kind: 'projected-view' }], connectors: [],
    });
    expect(dispatched.length).toBe(before);

    const removed = await edit('/drawing/delete', { sourceLocation: loc('Pin') });
    expect(removed).toEqual({ success: true, filePath: drawingFile, removed: 2 });
    // The part no view is left of is no longer imported.
    expect(text()).not.toContain('pair.part.js');
    expect(rows().map((candidate) => candidate.name)).toEqual(['Sheet 1', 'Front', 'Top', 'Side', 'Under', 'Isometric']);

    const timeline = await edit('/remove-feature', { sourceLocation: loc('Under') });
    expect(timeline).toEqual({ success: true, filePath: drawingFile, removed: 1 });
    expect(rows().map((candidate) => candidate.name)).toEqual(['Sheet 1', 'Front', 'Top', 'Side', 'Isometric']);
    const listed = await post('/remove-feature', { sourceLocation: loc('Front'), dryRun: true });
    expect(listed.body.dependents.map((dependent: any) => dependent.name)).toEqual(['Top', 'Side']);
  }, 120_000);

  it('adds a sheet, puts a view on it, and resizes the first', async () => {
    const added = await edit('/drawing/add-sheet', { size: 'A4', orientation: 'portrait', name: 'Details' });
    expect(body()[added.line - 1]).toBe(`  sheet('A4', { orientation: 'portrait' }).name('Details');`);
    expect(added.line).toBe(row('Details').sourceLocation!.line);
    expect(rendered.drawing!.drawing.sheets.map((sheet) => sheet.size)).toEqual([{ width: 420, height: 297 }, { width: 210, height: 297 }]);

    const onSecond = await edit('/drawing/insert-view', {
      sheet: loc('Details'), model: { file: at('bracket.part.js'), exportName: 'bracket' }, orientation: 'iso', at: [100, 150], name: 'Detail',
    });
    expect(onSecond.line).toBe(row('Detail').sourceLocation!.line);
    expect(row('Detail').sheet).toBe(1);

    const resized = await edit('/drawing/set-sheet', { sourceLocation: loc('Sheet 1'), size: 'A2', standard: 'asme' });
    expect(resized.line).toBe(row('Sheet 1').sourceLocation!.line);
    expect(body()[4]).toBe(`  sheet('A2', { standard: 'asme' });`);
    expect(row('Sheet 1').info).toMatchObject({ format: 'A2', standard: 'asme', projection: 'third' });
    expect(rendered.drawing!.drawing.sheets[0].size).toEqual({ width: 594, height: 420 });
  }, 120_000);

  it('leaves a file a person could have written, and each request was one edit of it', async () => {
    expect(text()).toBe([
      `import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';`,
      `import { bracket } from './bracket.part.js';`,
      ``,
      `export const bracketDrawing = drawing('Bracket', () => {`,
      `  sheet('A2', { standard: 'asme' });`,
      ``,
      `  const front = view(bracket, 'front').name('Front').at(110, 180);`,
      `  projectedView(front, 'below').name('Top').at(90, 120);`,
      `  projectedView(front, 'left').name('Side');`,
      `  view(bracket, 'iso').name('Isometric').at(242, 123).scale(2, 1).hiddenLines(false);`,
      ``,
      `  sheet('A4', { orientation: 'portrait' }).name('Details');`,
      `  view(bracket, 'iso').name('Detail').at(100, 150);`,
      `});`,
      ``,
    ].join('\n'));
    expect(dispatched.every((spec) => spec.drawingEdit && spec.filePath === drawingFile)).toBe(true);
    // One request, one edit, one step of the editor's history: the step before the last is the file without its last edit.
    expect(history).toHaveLength(dispatched.length);
    expect(history[history.length - 1]).toContain(`  sheet('A3');`);

    // A part or assembly edit of the drawing is refused before anything is sent.
    const before = dispatched.length;
    const refusal = FeatureEditDispatcher.kindRefusal({ feature: 'sketch', filePath: drawingFile, producers: [], parts: [], imports: [] });
    expect(refusal).toMatchObject({ status: 422, code: 'drawing-file' });
    const wrongFile = await post('/drawing/move-view', { sourceLocation: { filePath: at('bracket.part.js'), line: 7 }, at: [1, 2] });
    expect(wrongFile).toMatchObject({ status: 422, body: { code: 'not-a-drawing' } });
    expect(dispatched.length).toBe(before);
  }, 120_000);
});
