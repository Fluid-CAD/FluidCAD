import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addDrawingSheet, alignDrawingView, createDrawing, deleteDrawingRow, insertDrawingCenterline, insertDrawingDimension, insertDrawingNote,
  insertDrawingView, insertProjectedDrawingView, measurePartFile, moveDrawingView, previewDrawingDelete, reattachDrawingAnnotation,
  resolveDrawingPicks, setDrawingAnnotationProperties, setDrawingSheet, setDrawingViewProperties, insertDrawingSectionView, insertDrawingDetailView, insertDrawingAuxiliaryView,
} from '../src/api/drawing-edits';

// The requests of the drawing's edits, as the server's routes take them
// (server/src/routes/drawing-edits.ts), and what is made of its answers.

const FILE = '/ws/bracket.drawing.js';
const at = { filePath: FILE, line: 7 };
let sent: { url: string; method: string; body: unknown }[] = [];
let answer: { ok: boolean; status: number; body: unknown } = { ok: true, status: 200, body: { success: true, filePath: FILE, line: 9 } };

beforeEach(() => {
  sent = [];
  answer = { ok: true, status: 200, body: { success: true, filePath: FILE, line: 9 } };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: { method: string; body: string }) => {
    sent.push({ url: String(url), method: init.method, body: JSON.parse(init.body) });
    return { ok: answer.ok, status: answer.status, json: async () => answer.body };
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const last = () => ({ route: sent.at(-1)!.url.replace(/^.*api\//, ''), body: sent.at(-1)!.body });

describe('the requests of section and detail views', () => {
  const pick = { sources: [{ body: 0, sub: { type: 'face' as const, index: 13 } }], entity: 4 };

  it('a section: its points as numbers or as picks, its direction, its flip and its place', async () => {
    answer.body = { success: true, filePath: FILE, line: 12, label: 'A', references: [{ text: "feature('Bore').internalFaces()" }] };
    expect(await insertDrawingSectionView({ parent: at, through: [{ pick, at: [20, 0] }], direction: 'vertical', flip: true, at: [60, 195] }))
      .toMatchObject({ success: true, line: 12, label: 'A' });
    expect(last()).toEqual({ route: 'drawing/insert-section-view', body: { parent: at, through: [{ pick, at: [20, 0] }], direction: 'vertical', flip: true, at: [60, 195] } });
    await insertDrawingSectionView({ parent: at, through: [[-40, 10], [40, 10]] });
    expect(last().body).toEqual({ parent: at, through: [[-40, 10], [40, 10]] });
  });

  it('a detail: its centre, its radius and where it goes', async () => {
    await insertDrawingDetailView({ parent: at, center: [0, 8], radius: 12, at: [330, 150] });
    expect(last()).toEqual({ route: 'drawing/insert-detail-view', body: { parent: at, center: [0, 8], radius: 12, at: [330, 150] } });
  });

  it('a stepped section, an auxiliary view off an edge and a rectangular detail', async () => {
    await insertDrawingSectionView({ parent: at, through: [[0, 0], { pick }, [40, 10]], stepped: true, direction: 'horizontal', at: [120, 98] });
    expect(last()).toEqual({ route: 'drawing/insert-section-view', body: { parent: at, through: [[0, 0], { pick }, [40, 10]], stepped: true, direction: 'horizontal', at: [120, 98] } });
    await insertDrawingAuxiliaryView({ parent: at, edge: [{ pick }], flip: true, at: [85, 145] });
    expect(last()).toEqual({ route: 'drawing/insert-auxiliary-view', body: { parent: at, edge: [{ pick }], flip: true, at: [85, 145] } });
    await insertDrawingDetailView({ parent: at, rectangle: [[34, 8], [64, 34]], at: [330, 215] });
    expect(last()).toEqual({ route: 'drawing/insert-detail-view', body: { parent: at, rectangle: [[34, 8], [64, 34]], at: [330, 215] } });
  });

  it('a kind, a point more or less, a crop and a break are properties of the view', async () => {
    const set = { kind: 'unfolded', addThrough: { index: 1, point: [50, 30] }, crop: { center: [20, 0], radius: 24 }, cropBoundary: true, addBreak: { from: 60, to: 240, direction: 'horizontal' }, setBreak: { index: 0, gap: 12 }, removeBreak: 1, section: 'Middle', half: 'start', rectangle: [[34, 8], null] } as const;
    await setDrawingViewProperties(at, set as unknown as Parameters<typeof setDrawingViewProperties>[1]);
    expect(last()).toEqual({ route: 'drawing/view-properties', body: { sourceLocation: at, set } });
    await setDrawingViewProperties(at, { crop: null, removeThrough: 2, section: null });
    expect(last().body).toEqual({ sourceLocation: at, set: { crop: null, removeThrough: 2, section: null } });
  });

  it('a cutting line moved and a section set go through the view\'s properties; a refusal is answered with its reason', async () => {
    await setDrawingViewProperties(at, { through: [null, [40, -5]], flip: false, hatch: { angle: 30, spacing: 2 }, label: null, direction: 'horizontal' });
    expect(last()).toEqual({ route: 'drawing/view-properties', body: { sourceLocation: at, set: { through: [null, [40, -5]], flip: false, hatch: { angle: 30, spacing: 2 }, label: null, direction: 'horizontal' } } });
    await setDrawingViewProperties(at, { center: { pick }, radius: 9 });
    expect(last().body).toEqual({ sourceLocation: at, set: { center: { pick }, radius: 9 } });
    answer = { ok: false, status: 422, body: { success: false, reason: 'No reference names what was picked.', pick: 0 } };
    expect(await insertDrawingSectionView({ parent: at, through: [{ pick }] })).toEqual({ success: false, reason: 'No reference names what was picked.' });
  });
});

describe('the drawing edits\' requests', () => {
  it('each edit posts its route\'s body', async () => {
    expect(await moveDrawingView(at, [86, 202])).toEqual({ success: true, filePath: FILE, line: 9 });
    expect(last()).toEqual({ route: 'drawing/move-view', body: { sourceLocation: at, at: [86, 202] } });
    expect(sent[0].method).toBe('POST');

    await alignDrawingView(at, false);
    expect(last()).toEqual({ route: 'drawing/align-view', body: { sourceLocation: at, aligned: false } });
    await alignDrawingView(at, true, [266, 202]);
    expect(last().body).toEqual({ sourceLocation: at, aligned: true, at: [266, 202] });

    await setDrawingViewProperties(at, { scale: null, hiddenLines: false });
    expect(last()).toEqual({ route: 'drawing/view-properties', body: { sourceLocation: at, set: { scale: null, hiddenLines: false } } });

    await insertDrawingView({ sheet: { filePath: FILE, line: 5 }, model: { file: '/ws/plate.part.js', exportName: 'plate', kind: 'value' }, orientation: 'top', at: [141, 59], scale: [1, 1] });
    expect(last()).toEqual({
      route: 'drawing/insert-view',
      body: { sheet: { filePath: FILE, line: 5 }, model: { file: '/ws/plate.part.js', exportName: 'plate', kind: 'value' }, orientation: 'top', at: [141, 59], scale: [1, 1] },
    });

    await insertProjectedDrawingView({ parent: at, side: 'left', at: [40, 150] });
    expect(last()).toEqual({ route: 'drawing/insert-projected-view', body: { parent: at, side: 'left', at: [40, 150] } });

    await deleteDrawingRow(at);
    expect(last()).toEqual({ route: 'drawing/delete', body: { sourceLocation: at } });

    await addDrawingSheet({ filePath: FILE, size: 'A4', standard: 'iso', orientation: 'portrait', name: 'Details' });
    expect(last()).toEqual({ route: 'drawing/add-sheet', body: { filePath: FILE, size: 'A4', standard: 'iso', orientation: 'portrait', name: 'Details' } });

    await setDrawingSheet({ sourceLocation: at, size: 'B', standard: 'asme' });
    expect(last()).toEqual({ route: 'drawing/set-sheet', body: { sourceLocation: at, size: 'B', standard: 'asme' } });

    await createDrawing({ part: '/ws/bracket.part.js', size: 'A3', standard: 'iso', orientation: 'landscape', views: 'three-view+iso', scale: 'auto' });
    expect(last()).toEqual({ route: 'drawing/create', body: { part: '/ws/bracket.part.js', size: 'A3', standard: 'iso', orientation: 'landscape', views: 'three-view+iso', scale: 'auto' } });
  });

  it('each annotation edit posts its route\'s body, and answers what the server named on the way', async () => {
    const pick = { sources: [{ body: 0, sub: { type: 'edge' as const, index: 3 } }], entity: 4 };
    const end = { ...pick, snap: 'end' as const, point: [100, 0] as [number, number] };
    answer.body = { success: true, references: [{ text: 'edges(0)', tier: 'bucket', snap: null, feature: null, anchor: { kind: 'point', at: { x: 0, y: 0 } } }], dimension: null };
    expect((await resolveDrawingPicks({ view: at, picks: [pick, end] })).references).toHaveLength(1);
    expect(last()).toEqual({ route: 'drawing/resolve-picks', body: { view: at, picks: [pick, end] } });

    answer.body = { success: true, filePath: FILE, line: 12, named: [{ filePath: '/ws/p.part.js', line: 4, name: 'Extrude 2' }] };
    expect(await insertDrawingDimension({ view: at, picks: [pick, end], kind: 'angle', supplement: true, labelAt: [18, 1] }))
      .toEqual({ success: true, filePath: FILE, line: 12, named: [{ filePath: '/ws/p.part.js', line: 4, name: 'Extrude 2' }] });
    expect(last()).toEqual({ route: 'drawing/insert-dimension', body: { view: at, picks: [pick, end], kind: 'angle', supplement: true, labelAt: [18, 1] } });

    await insertDrawingCenterline({ view: at, picks: [pick], kind: 'centerline' });
    expect(last()).toEqual({ route: 'drawing/insert-centerline', body: { view: at, picks: [pick], kind: 'centerline' } });
    await insertDrawingNote({ sheet: { filePath: FILE, line: 5 }, text: 'DEBURR', at: [30, 30] });
    expect(last()).toEqual({ route: 'drawing/insert-note', body: { sheet: { filePath: FILE, line: 5 }, text: 'DEBURR', at: [30, 30] } });
    await insertDrawingNote({ view: at, pick, text: 'RAMP', at: [60, 40] });
    expect(last().body).toEqual({ view: at, pick, text: 'RAMP', at: [60, 40] });
    await setDrawingAnnotationProperties(at, { labelAt: null, precision: 1 });
    expect(last()).toEqual({ route: 'drawing/annotation-properties', body: { sourceLocation: at, set: { labelAt: null, precision: 1 } } });
    await reattachDrawingAnnotation({ sourceLocation: at, index: 1, view: { filePath: FILE, line: 6 }, pick });
    expect(last()).toEqual({ route: 'drawing/reattach', body: { sourceLocation: at, index: 1, view: { filePath: FILE, line: 6 }, pick } });
    await setDrawingViewProperties(at, { centerlines: false });
    expect(last().body).toEqual({ sourceLocation: at, set: { centerlines: false } });

    answer = { ok: false, status: 422, body: { success: false, reason: 'Pick a circle, an arc, or a cylinder seen from the side.', pick: 0 } };
    expect(await resolveDrawingPicks({ view: at, picks: [pick], kind: 'diameter' })).toEqual({ success: false, reason: 'Pick a circle, an arc, or a cylinder seen from the side.' });
  });

  it('a delete is asked about first with dryRun, and answers what goes along', async () => {
    answer.body = { success: true, kind: 'view', dependents: [{ name: 'projectedView', line: 8, kind: 'projected-view' }], connectors: [] };
    expect(await previewDrawingDelete(at)).toEqual({ success: true, kind: 'view', dependents: [{ name: 'projectedView', line: 8, kind: 'projected-view' }] });
    expect(last()).toEqual({ route: 'drawing/delete', body: { sourceLocation: at, dryRun: true } });
    answer = { ok: false, status: 422, body: { success: false, reason: 'a row can only be deleted from the drawing on screen' } };
    expect(await previewDrawingDelete(at)).toEqual({ success: false, dependents: [], reason: 'a row can only be deleted from the drawing on screen' });
  });

  it('a refusal carries the server\'s reason and code; a malformed body its error; a silent failure its status', async () => {
    answer = { ok: false, status: 422, body: { success: false, reason: 'bracket.part.js is not a drawing', code: 'not-a-drawing' } };
    expect(await moveDrawingView(at, [1, 2])).toEqual({ success: false, reason: 'bracket.part.js is not a drawing', code: 'not-a-drawing' });
    answer = { ok: false, status: 400, body: { error: 'Invalid request body' } };
    expect(await moveDrawingView(at, [1, 2])).toEqual({ success: false, reason: 'Invalid request body' });
    answer = { ok: false, status: 503, body: null };
    expect(await createDrawing({ part: 'x.part.js' })).toEqual({ success: false, reason: 'HTTP 503' });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await deleteDrawingRow(at)).toEqual({ success: false, reason: 'offline' });
  });

  it('a part file is measured by a scratch build that may be a kept one, and a file that does not build has no box', async () => {
    answer.body = { state: 'rendered', unit: 'mm', bounds: { min: [0, 0, 0], max: [50, 30, 4] }, exports: [{ exportName: 'plate', kind: 'part' }] };
    expect(await measurePartFile('/ws/plate.part.js')).toEqual({ min: [0, 0, 0], max: [50, 30, 4], unit: 'mm', parts: 1 });
    expect(last()).toEqual({ route: 'scratch-build', body: { file: '/ws/plate.part.js', reuse: true } });
    answer.body = { state: 'rendered', unit: 'in', bounds: { min: [0, 0, 0], max: [1, 1, 1] }, exports: [{ kind: 'part' }, { kind: 'part' }, { kind: 'assembly' }] };
    expect((await measurePartFile('/ws/two.part.js'))?.parts).toBe(2);
    answer.body = { state: 'compile-error' };
    expect(await measurePartFile('/ws/broken.part.js')).toBeNull();
  });
});
