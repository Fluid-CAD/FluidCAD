import { describe, expect, it, vi } from 'vitest';
import type { DrawingPickAnchor } from '../src/api';
import type { DimensionStyle } from '../../lib/dist/io/drawing/sheet-style';
import type { DrawingRow } from '../src/interactive/sheet-view/drawing-payload';
import { SheetAnnotations, type AnnotationsApi, type SheetAnnotationsDeps } from '../src/interactive/sheet-view/sheet-annotations';
import type { OverlayShape } from '../src/interactive/sheet-view/sheet-labels';
import type { SheetHit } from '../src/interactive/sheet-view/sheet-picking';

// The annotation tools between the pane and the server: the dimension
// tool's picks, what the cursor makes of them, the one request that writes
// it; centerlines, notes, re-attaching, a dragged value, the panel.

const FILE = '/ws/block.drawing.js';
const ISO: DimensionStyle = {
  textHeight: 3.5, arrowLength: 3, arrowWidth: 0.8, extensionGap: 1, extensionOvershoot: 2, textGap: 1, offset: 10, spacing: 8,
  text: 'aligned', decimalSeparator: ',', centerlineOvershoot: 3, centerMarkSize: 1.5, leaderLanding: 4,
};
const at = (line: number) => ({ filePath: FILE, line, column: 3 });
const SHEET = { id: 's1', kind: 'sheet', name: 'Sheet 1', parentId: null, sheet: 0, status: 'ok', warnings: [], sourceLocation: at(5) } as unknown as DrawingRow;
const FRONT = { id: 'front', kind: 'view', name: 'Front', parentId: 's1', sheet: 0, status: 'ok', warnings: [], sourceLocation: at(6), properties: {} } as unknown as DrawingRow;
const TOP = { id: 'top', kind: 'projected-view', name: 'Top', parentId: 's1', sheet: 0, status: 'ok', warnings: [], sourceLocation: at(7), properties: {} } as unknown as DrawingRow;
const own = { orientation: false, labelAt: true, precision: false, prefix: false, suffix: false };
const LENGTH = {
  id: 'length', kind: 'dimension', name: 'Length', parentId: 's1', sheet: 0, status: 'ok', warnings: [], sourceLocation: at(9),
  dimension: { kind: 'linear', view: 'front', orientation: 'aligned', labelAt: [0, -20], frame: null, value: 100, modelUnit: 'mm', text: '100', precision: 2, prefix: '', suffix: '', supplement: false, dangling: false, own },
} as unknown as DrawingRow;
const BROKEN = {
  id: 'bore', kind: 'dimension', name: 'Bore position', parentId: 's1', sheet: 0, status: 'error', warnings: [], sourceLocation: at(10),
  message: "'Block' has no feature 'Bore'.",
  dimension: { kind: 'linear', view: 'front', orientation: 'aligned', labelAt: null, frame: null, value: null, modelUnit: null, text: null, precision: 2, prefix: '', suffix: '', supplement: false, dangling: true, own },
} as unknown as DrawingRow;

const edge = (index: number) => ({ body: 0, sub: { type: 'edge' as const, index } });
const hit = (entity: number, curve: SheetHit['curve'], options: Partial<SheetHit> = {}): SheetHit =>
  ({ viewId: 'front', view: 0, entity, layer: 'sharp', sources: [edge(entity)], curve, ...options });
const line = (ax: number, ay: number, bx: number, by: number): SheetHit['curve'] => ({ kind: 'line', a: { x: ax, y: ay }, b: { x: bx, y: by } });
const UNDERSIDE = hit(0, line(0, 0, 100, 0));
const TOP_OF_BASE = hit(2, line(58, 12, 100, 12));
const RAMP = hit(3, line(58, 12, 40, 30));
const BORE = hit(9, { kind: 'circle', center: { x: 20, y: 0 }, radius: 6 });
const ANCHORS = new Map<number, DrawingPickAnchor>([
  [0, { kind: 'line', a: { x: 0, y: 0 }, b: { x: 100, y: 0 } }],
  [2, { kind: 'line', a: { x: 58, y: 12 }, b: { x: 100, y: 12 } }],
  [3, { kind: 'line', a: { x: 58, y: 12 }, b: { x: 40, y: 30 } }],
  [9, { kind: 'circle', center: { x: 20, y: 0 }, radius: 6 }],
]);
const CLICK = { snap: true, clientX: 500, clientY: 300 };

function mount(options: { picked?: string | null; refuse?: Partial<Record<keyof AnnotationsApi, string>>; named?: boolean; note?: string | null } = {}) {
  const rows = [SHEET, FRONT, TOP, LENGTH, BROKEN];
  const state = { picked: options.picked ?? null as string | null, renders: 4, active: true, armed: null as 'pick' | null, hint: '', picked_hits: [] as SheetHit[], preview: [] as OverlayShape[] };
  const answer = (route: keyof AnnotationsApi, body: Record<string, unknown> = {}) =>
    (options.refuse?.[route] ? { success: false, reason: options.refuse[route] } : { success: true, filePath: FILE, line: 12, ...body });
  const api = {
    resolveDrawingPicks: vi.fn(async (request: { picks: { entity?: number; snap?: string; point?: [number, number] }[]; kind?: string }) => {
      if (options.refuse?.resolveDrawingPicks) {
        return { success: false, reason: options.refuse.resolveDrawingPicks };
      }
      if (request.kind === 'centerline') {
        return { success: false, reason: 'A centerline runs along a cylinder seen from the side, or between two picks.' };
      }
      return {
        success: true,
        references: request.picks.map(pick => ({
          text: `edges(${pick.entity})`, tier: 'bucket', snap: null, feature: null,
          anchor: pick.snap ? { kind: 'point' as const, at: { x: pick.point![0], y: pick.point![1] } } : ANCHORS.get(pick.entity!)!,
        })),
        dimension: null,
      };
    }),
    insertDrawingDimension: vi.fn(async () => answer('insertDrawingDimension', options.named ? { named: [{ filePath: '/ws/block.part.js', line: 20, name: 'Extrude 2' }], unnamed: [{ name: 'Cut 1', reason: 'its part belongs to an installed package, which is read-only' }] } : {})),
    insertDrawingCenterline: vi.fn(async () => answer('insertDrawingCenterline')),
    insertDrawingNote: vi.fn(async () => answer('insertDrawingNote')),
    setDrawingAnnotationProperties: vi.fn(async () => answer('setDrawingAnnotationProperties', { line: 9 })),
    reattachDrawingAnnotation: vi.fn(async () => answer('reattachDrawingAnnotation', { line: 10 })),
  };
  const drawing = {
    get active() { return state.active; },
    get renders() { return state.renders; },
    rows,
    get picked() { return rows.find(row => row.id === state.picked) ?? null; },
    sheetRow: SHEET,
    row: (rowId: string) => rows.find(row => row.id === rowId) ?? null,
    statedReferences: vi.fn((rowId: string) => (rowId === 'bore' ? ["front.feature('Body').startEdges(0)", "front.feature('Bore').internalFaces()"] : [])),
    keepSelection: vi.fn(),
    pickView: vi.fn((rowId: string | null) => { state.picked = rowId; }),
  };
  const pane = {
    get armed() { return state.armed; },
    dimensionStyle: ISO,
    armPick: vi.fn((given: { hint: string }) => { state.armed = 'pick'; state.hint = given.hint; state.picked_hits = []; state.preview = []; }),
    setPickHint: vi.fn((hint: string) => { state.hint = hint; }),
    setPicked: vi.fn((hits: readonly SheetHit[]) => { state.picked_hits = [...hits]; }),
    setPreview: vi.fn((shapes: readonly OverlayShape[]) => { state.preview = [...shapes]; }),
    // Every view at the paper's origin, 1:1: a point of a view is the same point of the paper.
    placement: vi.fn((viewId: string) => (viewId === 'front' || viewId === 'top' ? { at: { x: 0, y: 0 }, factor: 1 } : null)),
    disarm: vi.fn(() => { state.armed = null; state.hint = ''; }),
    focus: vi.fn(),
    resetPreview: vi.fn(),
  };
  const panel = { show: vi.fn(), hide: vi.fn(), setBusy: vi.fn(), setMessage: vi.fn() };
  const deps = {
    api: api as unknown as AnnotationsApi,
    drawing,
    pane: () => pane,
    panel,
    askNote: vi.fn(async () => (options.note === undefined ? 'BREAK ALL EDGES' : options.note)),
    rename: vi.fn(),
    toast: vi.fn(),
    setToolPressed: vi.fn(),
  } satisfies SheetAnnotationsDeps;
  const annotations = new SheetAnnotations(deps);
  const text = () => (state.preview.find(shape => shape.kind === 'text') as Extract<OverlayShape, { kind: 'text' }> | undefined)?.text ?? null;
  return { annotations, api, drawing, pane, panel, deps, state, text };
}

describe('SheetAnnotations.dimensionAt', () => {
  const circle: DrawingPickAnchor = { kind: 'circle', center: { x: 20, y: 0 }, radius: 6 };
  const hole: DrawingPickAnchor = { kind: 'circle', center: { x: 80, y: 18 }, radius: 4 };
  const slope: DrawingPickAnchor = { kind: 'line', a: { x: 58, y: 12 }, b: { x: 40, y: 30 } };
  const level: DrawingPickAnchor = { kind: 'line', a: { x: 58, y: 12 }, b: { x: 100, y: 12 } };

  it('makes of one pick what it is alone: a diameter, a radius, a length, a cylinder\'s diameter', () => {
    expect(SheetAnnotations.dimensionAt([circle], { x: 40, y: 40 })).toEqual({ kind: 'diameter', orientation: null, supplement: false, value: 12 });
    expect(SheetAnnotations.dimensionAt([{ ...circle, sweep: Math.PI / 2 }], { x: 40, y: 40 })).toMatchObject({ kind: 'radius', value: 6 });
    expect(SheetAnnotations.dimensionAt([level], { x: 80, y: 40 })).toEqual({ kind: 'linear', orientation: 'aligned', supplement: false, value: 42 });
    const side: DrawingPickAnchor = { kind: 'silhouettes', lines: [[{ x: 14, y: 0 }, { x: 14, y: 30 }], [{ x: 26, y: 0 }, { x: 26, y: 30 }]], diameter: 12 };
    expect(SheetAnnotations.dimensionAt([side], { x: 20, y: 40 })).toMatchObject({ kind: 'diameter', value: 12 });
    expect(SheetAnnotations.dimensionAt([{ kind: 'point', at: { x: 1, y: 1 } }], { x: 0, y: 0 })).toHaveProperty('reason');
  });

  it('measures two points across, up or along the paper by where the cursor is', () => {
    const between = (cursor: { x: number; y: number }) => SheetAnnotations.dimensionAt([circle, hole], cursor);
    expect(between({ x: 50, y: 60 })).toMatchObject({ kind: 'linear', orientation: 'horizontal', value: 60 });
    expect(between({ x: 50, y: -40 })).toMatchObject({ orientation: 'horizontal', value: 60 });
    expect(between({ x: 120, y: 9 })).toMatchObject({ orientation: 'vertical', value: 18 });
    expect(between({ x: 50, y: 9 })).toMatchObject({ orientation: 'aligned', value: Math.hypot(60, 18) });
    expect(between({ x: 120, y: 60 })).toMatchObject({ orientation: 'aligned' });
  });

  it('measures a line that leans across, up or along by the cursor, as between its ends', () => {
    expect(SheetAnnotations.dimensionAt([slope], { x: 49, y: 50 })).toMatchObject({ kind: 'linear', orientation: 'horizontal', value: 18 });
    expect(SheetAnnotations.dimensionAt([slope], { x: 10, y: 21 })).toMatchObject({ orientation: 'vertical', value: 18 });
    expect(SheetAnnotations.dimensionAt([slope], { x: 70, y: 40 })).toMatchObject({ orientation: 'aligned', value: Math.hypot(18, 18) });
  });

  it('measures the sector of two crossing lines the cursor is in', () => {
    // The sector that holds both lines: above the base, right of the ramp.
    const held = SheetAnnotations.dimensionAt([level, slope], { x: 75, y: 28 });
    expect(held).toMatchObject({ kind: 'angle', orientation: null, supplement: false });
    expect((held as { value: number }).value).toBeCloseTo(135, 9);
    // Across the corner from it: the same angle.
    expect(SheetAnnotations.dimensionAt([level, slope], { x: 50, y: 0 })).toMatchObject({ supplement: false });
    // Beside it, under the ramp, and across the corner from there.
    const under = SheetAnnotations.dimensionAt([level, slope], { x: 40, y: 19 });
    expect(under).toMatchObject({ kind: 'angle', supplement: true });
    expect((under as { value: number }).value).toBeCloseTo(45, 9);
    expect(SheetAnnotations.dimensionAt([slope, level], { x: 75, y: 5 })).toMatchObject({ supplement: true });
  });

  it('says why two picks make no dimension', () => {
    const upright: DrawingPickAnchor = { kind: 'line', a: { x: 0, y: 0 }, b: { x: 0, y: 30 } };
    expect(SheetAnnotations.dimensionAt([circle, { ...circle }], { x: 0, y: 0 })).toHaveProperty('reason');
    expect(SheetAnnotations.dimensionAt([upright, level], { x: 200, y: 200 })).toMatchObject({ kind: 'angle', value: 90 });
  });
});

describe('SheetAnnotations: the dimension tool', () => {
  it('arms on the pane with its button down, and says what it waits for', () => {
    const { annotations, pane, state, deps, panel } = mount();
    annotations.toggle('dimension');
    expect(annotations.armed).toBe('dimension');
    expect(pane.armPick).toHaveBeenCalledWith({ hint: expect.stringContaining('click an edge, a circle or a point'), snaps: true });
    expect(deps.setToolPressed).toHaveBeenCalledWith('dimension', true);
    expect(panel.hide).toHaveBeenCalled();
    expect(pane.focus).toHaveBeenCalled();
    annotations.toggle('dimension');
    expect(annotations.armed).toBeNull();
    expect(state.armed).toBeNull();
    expect(deps.setToolPressed).toHaveBeenLastCalledWith('note', false);
  });

  it('takes a pick once the server says what it is, and carries its dimension under the cursor', async () => {
    const { annotations, api, pane, state, text } = mount();
    annotations.toggle('dimension');
    await annotations.pickClick(BORE, { x: 24, y: 4 }, CLICK);
    expect(api.resolveDrawingPicks).toHaveBeenCalledWith({ view: { filePath: FILE, line: 6 }, picks: [{ sources: [edge(9)], entity: 9 }] });
    expect(state.picked_hits).toEqual([BORE]);
    expect(state.hint).toContain('place the dimension, or pick a second');
    annotations.pickMove(null, { x: 60, y: 40 }, { snap: true });
    expect(text()).toBe('Ø12');
    expect(pane.setPreview).toHaveBeenCalled();
    expect(api.insertDrawingDimension).not.toHaveBeenCalled();
  });

  it('writes what the cursor carries with a click on the paper: the picks, the kind, and the value\'s place in its frame', async () => {
    const { annotations, api, state } = mount();
    annotations.toggle('dimension');
    await annotations.pickClick(UNDERSIDE, { x: 30, y: 0 }, CLICK);
    await annotations.pickClick(null, { x: 50.3, y: -22.45 }, CLICK);
    // The value's middle under the cursor: its dimension line is one clearance (2.75) further from the span, below which the value reads from above. To whole millimetres.
    expect(api.insertDrawingDimension).toHaveBeenCalledWith({
      view: { filePath: FILE, line: 6 }, picks: [{ sources: [edge(0)], entity: 0 }], kind: 'linear', orientation: 'aligned', labelAt: [0, -25],
    });
    // The tool stays armed, with nothing picked.
    expect(state.armed).toBe('pick');
    expect(state.picked_hits).toEqual([]);
    expect(state.preview).toEqual([]);
    expect(state.hint).toContain('click an edge');
  });

  it('lands the value off the whole millimetres while Alt is held', async () => {
    const { annotations, api } = mount();
    annotations.toggle('dimension');
    await annotations.pickClick(UNDERSIDE, { x: 30, y: 0 }, CLICK);
    await annotations.pickClick(null, { x: 50.3, y: -22.45 }, { ...CLICK, snap: false });
    expect((api.insertDrawingDimension.mock.calls[0] as unknown as [{ labelAt: [number, number] }])[0].labelAt).toEqual([0.3, -25.2]);
  });

  it('asks for both picks together and writes the angle of the sector the cursor is in', async () => {
    const { annotations, api, text } = mount();
    annotations.toggle('dimension');
    await annotations.pickClick(TOP_OF_BASE, { x: 92, y: 12 }, CLICK);
    await annotations.pickClick(RAMP, { x: 53, y: 17 }, CLICK);
    expect(api.resolveDrawingPicks).toHaveBeenLastCalledWith({ view: { filePath: FILE, line: 6 }, picks: [{ sources: [edge(2)], entity: 2 }, { sources: [edge(3)], entity: 3 }] });
    annotations.pickMove(null, { x: 75, y: 28 }, { snap: true });
    expect(text()).toBe('135°');
    annotations.pickMove(null, { x: 40, y: 19 }, { snap: true });
    expect(text()).toBe('45°');
    // Two picks are taken: any click places, one on a curve too.
    await annotations.pickClick(UNDERSIDE, { x: 40, y: 19 }, CLICK);
    const request = (api.insertDrawingDimension.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(request).toMatchObject({ kind: 'angle', supplement: true });
    expect(request).not.toHaveProperty('orientation');
    expect((request.picks as unknown[]).length).toBe(2);
  });

  it('states the orientation the cursor chose between two points', async () => {
    const { annotations, api } = mount();
    const hole = hit(8, { kind: 'circle', center: { x: 80, y: 18 }, radius: 4 });
    ANCHORS.set(8, { kind: 'circle', center: { x: 80, y: 18 }, radius: 4 });
    annotations.toggle('dimension');
    await annotations.pickClick(BORE, { x: 24, y: 4 }, CLICK);
    await annotations.pickClick(hole, { x: 84, y: 18 }, CLICK);
    await annotations.pickClick(null, { x: 50, y: 50 }, CLICK);
    expect(api.insertDrawingDimension).toHaveBeenCalledWith(expect.objectContaining({ kind: 'linear', orientation: 'horizontal' }));
  });

  it('refuses a second pick in another view, and a pick the server refuses, in words', async () => {
    const { annotations, api, deps, state } = mount();
    annotations.toggle('dimension');
    await annotations.pickClick(UNDERSIDE, { x: 30, y: 0 }, CLICK);
    await annotations.pickClick({ ...RAMP, viewId: 'top' }, { x: 53, y: 17 }, CLICK);
    expect(deps.toast).toHaveBeenCalledWith(expect.stringContaining('one view'));
    expect(api.resolveDrawingPicks).toHaveBeenCalledTimes(1);
    expect(state.picked_hits).toEqual([UNDERSIDE]);

    const refused = mount({ refuse: { resolveDrawingPicks: 'That is neither straight nor a circle in this view.' } });
    refused.annotations.toggle('dimension');
    await refused.annotations.pickClick(UNDERSIDE, { x: 30, y: 0 }, CLICK);
    expect(refused.deps.toast).toHaveBeenCalledWith('That is neither straight nor a circle in this view.');
    expect(refused.state.picked_hits).toEqual([]);
  });

  it('holds one point until a second pick, and says so when the paper is clicked', async () => {
    const { annotations, api, deps, state } = mount();
    const end = { ...UNDERSIDE, snap: { kind: 'end' as const, point: [100, 0] as [number, number], at: { x: 100, y: 0 } } };
    annotations.toggle('dimension');
    await annotations.pickClick(end, { x: 100, y: 0 }, CLICK);
    expect(state.picked_hits).toEqual([end]);
    annotations.pickMove(null, { x: 50, y: 30 }, { snap: true });
    expect(state.preview).toEqual([]);
    await annotations.pickClick(null, { x: 50, y: 30 }, CLICK);
    expect(api.insertDrawingDimension).not.toHaveBeenCalled();
    expect(deps.toast).toHaveBeenCalledWith(expect.stringContaining('One point measures nothing'));
  });

  it('says the server\'s refusal of the dimension, and tells of a feature it named on the way', async () => {
    const refused = mount({ refuse: { insertDrawingDimension: 'the file imports view under another name' } });
    refused.annotations.toggle('dimension');
    await refused.annotations.pickClick(UNDERSIDE, { x: 30, y: 0 }, CLICK);
    await refused.annotations.pickClick(null, { x: 50, y: -20 }, CLICK);
    expect(refused.deps.toast).toHaveBeenCalledWith('Can\'t add the dimension: the file imports view under another name');
    // What was picked is still picked: the click can be made again.
    expect(refused.state.picked_hits).toEqual([UNDERSIDE]);

    const named = mount({ named: true });
    named.annotations.toggle('dimension');
    await named.annotations.pickClick(UNDERSIDE, { x: 30, y: 0 }, CLICK);
    await named.annotations.pickClick(null, { x: 50, y: -20 }, CLICK);
    expect(named.deps.toast).toHaveBeenCalledTimes(1);
    expect(named.deps.toast).toHaveBeenCalledWith(expect.stringMatching(/Named the feature “Extrude 2”.*“Cut 1” keeps its numbered name: its part belongs to an installed package/));
  });

  it('steps back a pick with Escape, then puts the tool down', async () => {
    const { annotations, api, state } = mount();
    annotations.toggle('dimension');
    await annotations.pickClick(TOP_OF_BASE, { x: 92, y: 12 }, CLICK);
    await annotations.pickClick(RAMP, { x: 53, y: 17 }, CLICK);
    annotations.escape();
    await Promise.resolve();
    await Promise.resolve();
    // Back to the first pick alone, asked again as one.
    expect(api.resolveDrawingPicks).toHaveBeenLastCalledWith({ view: { filePath: FILE, line: 6 }, picks: [{ sources: [edge(2)], entity: 2 }] });
    expect(state.picked_hits).toEqual([TOP_OF_BASE]);
    annotations.escape();
    expect(state.picked_hits).toEqual([]);
    expect(annotations.armed).toBe('dimension');
    annotations.escape();
    expect(annotations.armed).toBeNull();
    expect(state.armed).toBeNull();
  });

  it('starts over on a new render, whose curves the picks are not of', async () => {
    const { annotations, state } = mount();
    annotations.toggle('dimension');
    await annotations.pickClick(UNDERSIDE, { x: 30, y: 0 }, CLICK);
    state.renders++;
    annotations.changed();
    expect(annotations.armed).toBe('dimension');
    expect(state.picked_hits).toEqual([]);
    expect(state.hint).toContain('click an edge');
    state.active = false;
    annotations.changed();
    expect(annotations.armed).toBeNull();
  });
});

describe('SheetAnnotations: centerlines and notes', () => {
  it('marks the centre of a circle with one click', async () => {
    const { annotations, api } = mount();
    annotations.toggle('centerline');
    await annotations.pickClick(BORE, { x: 24, y: 4 }, CLICK);
    expect(api.resolveDrawingPicks).not.toHaveBeenCalled();
    expect(api.insertDrawingCenterline).toHaveBeenCalledWith({ view: { filePath: FILE, line: 6 }, picks: [{ sources: [edge(9)], entity: 9 }] });
  });

  it('asks whether one line is a cylinder\'s outline, and waits for a second when it is not', async () => {
    const { annotations, api, state } = mount();
    annotations.toggle('centerline');
    await annotations.pickClick(UNDERSIDE, { x: 30, y: 0 }, CLICK);
    expect(api.resolveDrawingPicks).toHaveBeenCalledWith({ view: { filePath: FILE, line: 6 }, picks: [{ sources: [edge(0)], entity: 0 }], kind: 'centerline' });
    expect(api.insertDrawingCenterline).not.toHaveBeenCalled();
    expect(state.picked_hits).toEqual([UNDERSIDE]);
    expect(state.hint).toContain('second edge or point');
    await annotations.pickClick(TOP_OF_BASE, { x: 92, y: 12 }, CLICK);
    expect(api.insertDrawingCenterline).toHaveBeenCalledWith({
      view: { filePath: FILE, line: 6 }, picks: [{ sources: [edge(0)], entity: 0 }, { sources: [edge(2)], entity: 2 }], kind: 'centerline',
    });
    expect(state.picked_hits).toEqual([]);
  });

  it('writes a centerline of one pick the server says is a cylinder seen from the side', async () => {
    const { annotations, api } = mount();
    api.resolveDrawingPicks.mockResolvedValueOnce({ success: true, references: [], dimension: null } as never);
    annotations.toggle('centerline');
    await annotations.pickClick(UNDERSIDE, { x: 30, y: 0 }, CLICK);
    expect(api.insertDrawingCenterline).toHaveBeenCalledWith({ view: { filePath: FILE, line: 6 }, picks: [{ sources: [edge(0)], entity: 0 }], kind: 'centerline' });
  });

  it('writes a note where the paper is clicked, on its sheet', async () => {
    const { annotations, api, deps } = mount({ note: 'BREAK ALL EDGES\n0.5 MAX' });
    annotations.toggle('note');
    await annotations.pickClick(null, { x: 30.4, y: 39.7 }, CLICK);
    expect(deps.askNote).toHaveBeenCalledWith(CLICK);
    expect(api.insertDrawingNote).toHaveBeenCalledWith({ sheet: { filePath: FILE, line: 5 }, text: 'BREAK ALL EDGES\n0.5 MAX', at: [30, 40] });
    expect(annotations.armed).toBe('note');
  });

  it('points a leader at the first click on geometry, and places the text with the next click', async () => {
    const { annotations, api, deps, state } = mount({ note: 'RAMP MACHINED' });
    annotations.toggle('note');
    await annotations.pickClick(RAMP, { x: 53, y: 17 }, CLICK);
    expect(deps.askNote).not.toHaveBeenCalled();
    expect(state.picked_hits).toEqual([RAMP]);
    expect(state.hint).toContain('where the note goes');
    annotations.pickMove(null, { x: 70, y: 50 }, { snap: true });
    expect(state.preview).toEqual([{ kind: 'line', a: [53, 17], b: [70, 50] }]);
    await annotations.pickClick(null, { x: 70, y: 50 }, CLICK);
    expect(api.insertDrawingNote).toHaveBeenCalledWith({ view: { filePath: FILE, line: 6 }, pick: { sources: [edge(3)], entity: 3 }, text: 'RAMP MACHINED', at: [70, 50] });
    expect(state.picked_hits).toEqual([]);
  });

  it('writes nothing for a note called off', async () => {
    const { annotations, api } = mount({ note: null });
    annotations.toggle('note');
    await annotations.pickClick(null, { x: 30, y: 40 }, CLICK);
    expect(api.insertDrawingNote).not.toHaveBeenCalled();
    expect(annotations.armed).toBe('note');
  });
});

describe('SheetAnnotations: re-attach, drags and the panel', () => {
  it('tells which reference broke by the row\'s reason', () => {
    const references = ["front.feature('Body').startEdges(0)", "front.feature('Bore').internalFaces()"];
    expect(SheetAnnotations.brokenReference(references, "'Block' has no feature 'Bore'.")).toBe(1);
    expect(SheetAnnotations.brokenReference(references, "'Block' has no feature 'Body'.")).toBe(0);
    expect(SheetAnnotations.brokenReference(references, "front.feature('Bore').internalFaces() names no geometry in 'Block'.")).toBe(1);
    expect(SheetAnnotations.brokenReference(references, 'the model of the view was not built')).toBe(0);
    expect(SheetAnnotations.brokenReference([], 'anything')).toBe(0);
  });

  it('arms on the reference that broke, and writes a pick in its place', async () => {
    const { annotations, api, drawing, state } = mount();
    annotations.reattach('bore');
    expect(annotations.armed).toBe('reattach');
    expect(drawing.pickView).toHaveBeenCalledWith('bore');
    expect(state.hint).toBe('Re-attach Bore position: click what its second reference is to name now · Tab for the other one · Esc to cancel');
    await annotations.pickClick(null, { x: 0, y: 0 }, CLICK);
    expect(api.reattachDrawingAnnotation).not.toHaveBeenCalled();
    await annotations.pickClick({ ...BORE, viewId: 'top' }, { x: 24, y: 4 }, CLICK);
    expect(api.reattachDrawingAnnotation).toHaveBeenCalledWith({
      sourceLocation: { filePath: FILE, line: 10 }, index: 1, view: { filePath: FILE, line: 7 }, pick: { sources: [edge(9)], entity: 9 },
    });
    expect(annotations.armed).toBeNull();
    expect(drawing.keepSelection).toHaveBeenCalledWith(10, 4);
  });

  it('turns to the other reference with Tab, stays armed on a refusal, and only arms on a dangling row', async () => {
    const { annotations, api, deps, state } = mount({ refuse: { reattachDrawingAnnotation: 'both references of an annotation are of one view' } });
    annotations.reattach('length');
    expect(annotations.armed).toBeNull();
    annotations.reattach('bore');
    annotations.next();
    expect(state.hint).toContain('first reference');
    await annotations.pickClick(BORE, { x: 24, y: 4 }, CLICK);
    expect(api.reattachDrawingAnnotation).toHaveBeenCalledWith(expect.objectContaining({ index: 0 }));
    expect(deps.toast).toHaveBeenCalledWith('Can\'t re-attach Bore position: both references of an annotation are of one view');
    expect(annotations.armed).toBe('reattach');
    annotations.escape();
    expect(annotations.armed).toBeNull();
  });

  it('puts the re-attach tool down once its row is healed by a render', () => {
    const { annotations, state, drawing } = mount();
    annotations.reattach('bore');
    (drawing.rows[4] as { dimension: { dangling: boolean } }).dimension.dangling = false;
    state.renders++;
    annotations.changed();
    expect(annotations.armed).toBeNull();
    (drawing.rows[4] as { dimension: { dangling: boolean } }).dimension.dangling = true;
  });

  it('writes a dropped value and a dropped note as one property each, and keeps the row picked', async () => {
    const { annotations, api, drawing } = mount();
    await annotations.moveLabel('length', [12, -30]);
    expect(api.setDrawingAnnotationProperties).toHaveBeenCalledWith({ filePath: FILE, line: 9 }, { labelAt: [12, -30] });
    expect(drawing.keepSelection).toHaveBeenCalledWith(9, 4);
    await annotations.moveNote('length', [40, 57]);
    expect(api.setDrawingAnnotationProperties).toHaveBeenLastCalledWith({ filePath: FILE, line: 9 }, { labelAt: [40, 57] });
  });

  it('puts back what the pane drew when a drop is refused, or names no row', async () => {
    const { annotations, pane, deps } = mount({ refuse: { setDrawingAnnotationProperties: 'line 9 is not a dimension' } });
    await annotations.moveLabel('length', [12, -30]);
    expect(pane.resetPreview).toHaveBeenCalledTimes(1);
    expect(deps.toast).toHaveBeenCalledWith('Can\'t move the value: line 9 is not a dimension');
    await annotations.moveLabel('gone', [1, 2]);
    expect(pane.resetPreview).toHaveBeenCalledTimes(2);
  });

  it('shows the picked annotation\'s panel, with its view\'s name, and no panel under a tool', () => {
    const { annotations, panel, state } = mount({ picked: 'length' });
    annotations.changed();
    expect(panel.show).toHaveBeenCalledWith(LENGTH, 'Front');
    state.picked = 'front';
    annotations.changed();
    expect(panel.hide).toHaveBeenCalled();
    state.picked = 'length';
    panel.show.mockClear();
    annotations.toggle('dimension');
    annotations.changed();
    expect(panel.show).not.toHaveBeenCalled();
    // Put down, the panel is back.
    annotations.cancelTool();
    expect(panel.show).toHaveBeenCalledWith(LENGTH, 'Front');
  });

  it('writes a change of the panel as one edit, and says a refusal under the panel', async () => {
    const { annotations, api, panel, drawing, deps } = mount({ picked: 'length' });
    await annotations.setProperties({ precision: 1 });
    expect(api.setDrawingAnnotationProperties).toHaveBeenCalledWith({ filePath: FILE, line: 9 }, { precision: 1 });
    expect(panel.setBusy.mock.calls.map(call => call[0])).toEqual([true, false]);
    expect(drawing.keepSelection).toHaveBeenCalledWith(9, 4);
    annotations.renamePicked('Overall length');
    expect(deps.rename).toHaveBeenCalledWith(LENGTH.sourceLocation, 'Overall length');

    const refused = mount({ picked: 'length', refuse: { setDrawingAnnotationProperties: 'precision is the number of decimals to state, 0 to 8' } });
    await refused.annotations.setProperties({ precision: 12 });
    expect(refused.panel.setMessage).toHaveBeenLastCalledWith('precision is the number of decimals to state, 0 to 8');
    expect(refused.deps.toast).not.toHaveBeenCalled();
  });
});
