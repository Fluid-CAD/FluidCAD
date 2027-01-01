import { describe, expect, it, vi } from 'vitest';
import type { DrawingRow, SheetSummary } from '../src/interactive/sheet-view/drawing-payload';
import type { InsertPartChoice } from '../src/interactive/sheet-view/insert-view-panel';
import { SheetEdits, type DrawingEditsApi, type SheetEditsDeps } from '../src/interactive/sheet-view/sheet-edits';

// What the mouse does to a drawing, as requests: one a gesture, the
// statement it wrote picked again by its line, a refusal said where the
// change was made.

const FILE = '/ws/bracket.drawing.js';
type Properties = NonNullable<DrawingRow['properties']>;
const own = { at: false, scale: false, hiddenLines: false, tangentEdges: false, rotate: false, configuration: false, aligned: false };
const view = (id: string, line: number, properties: Partial<Properties> = {}): DrawingRow => ({
  id, kind: properties.parent ? 'projected-view' : 'view', name: id, parentId: 's1', sheet: 0, status: 'ok', warnings: [],
  sourceLocation: { filePath: FILE, line, column: 3 },
  properties: {
    model: 'Bracket', orientation: 'front', side: null, parent: null, aligned: false, at: [100, 150], scale: [1, 2],
    hiddenLines: true, tangentEdges: 'solid', rotate: 0, configuration: 'Default', configurations: ['Default'], own, ...properties,
  },
} as DrawingRow);
const SHEET = {
  id: 's1', kind: 'sheet', name: 'Sheet 1', parentId: null, sheet: 0, status: 'ok', warnings: [],
  sourceLocation: { filePath: FILE, line: 5, column: 3 },
  info: { format: 'A3', size: { width: 420, height: 297 }, orientation: 'landscape', standard: 'iso', projection: 'first' },
} as unknown as DrawingRow;

function mount(options: { picked?: string | null; answer?: Record<string, unknown> } = {}) {
  const rows = [
    SHEET,
    view('Front', 7),
    view('Top', 8, { parent: 'Front', side: 'below', aligned: true }),
    view('Side', 9, { parent: 'Front', side: 'right', aligned: true }),
  ];
  const state = { picked: options.picked === undefined ? 'Front' : options.picked, renders: 4, active: true };
  const answer = { success: true, filePath: FILE, line: 12, ...options.answer };
  const edit = () => vi.fn(async () => answer);
  const api = {
    moveDrawingView: edit(), alignDrawingView: edit(), setDrawingViewProperties: edit(), insertDrawingView: edit(),
    insertProjectedDrawingView: edit(), deleteDrawingRow: edit(), addDrawingSheet: edit(), setDrawingSheet: edit(),
    previewDrawingDelete: vi.fn(async () => ({ success: true, kind: 'view', dependents: [] as { name: string; line: number; kind: string }[] })),
    measurePartFile: vi.fn(async () => ({ min: [0, -20, 0], max: [60, 20, 30], unit: 'mm', parts: 1 })),
    getPartCatalogFiles: vi.fn(async () => [
      { path: 'bracket.part.js', absPath: '/ws/bracket.part.js' },
      { path: 'plate.part.js', absPath: '/ws/plate.part.js' },
      { path: '@acme/lib/parts/nut.part.js', absPath: '/lib/nut.part.js', package: { name: '@acme/lib', version: '1.0.0', availability: 'library' } },
    ]),
    scanPartCatalogFile: vi.fn(async (absPath: string) => ({
      file: absPath, assemblies: [], errors: [],
      parts: absPath.includes('bracket')
        ? [{ exportName: 'bracket', partName: 'Bracket', kind: 'value', rootId: 'r', objects: [] }]
        : [{ exportName: 'plate', partName: 'Plate', kind: 'factory', rootId: 'r', objects: [] }],
    })),
  };
  const drawing = {
    get active() { return state.active; },
    absPath: FILE,
    get renders() { return state.renders; },
    rows,
    get picked() { return rows.find(row => row.id === state.picked) ?? null; },
    sheetRow: SHEET,
    sheetViews: rows.slice(1),
    row: (id: string) => rows.find(row => row.id === id) ?? null,
    partFile: vi.fn((name: string) => (name === 'Bracket' ? '/ws/bracket.part.js' : null)),
    keepSelection: vi.fn(),
    pickView: vi.fn(),
  };
  const tool = { armed: null as 'insert' | 'projected' | null, parent: null as string | null, measured: false };
  const pane = {
    get armed() { return tool.armed; },
    get projectedParent() { return tool.parent; },
    get projectedMeasured() { return tool.measured; },
    resetPreview: vi.fn(),
    armInsert: vi.fn(() => { tool.armed = 'insert'; }),
    armProjected: vi.fn((parent: string | null, box?: unknown) => { tool.armed = 'projected'; tool.parent = parent; tool.measured = box !== undefined && parent !== null; }),
    disarm: vi.fn(() => { tool.armed = null; tool.parent = null; tool.measured = false; }),
    focus: vi.fn(),
  };
  const properties = { show: vi.fn(), hide: vi.fn(), setBusy: vi.fn(), setMessage: vi.fn() };
  const panel = { parts: [] as InsertPartChoice[], chosen: null as string | null, shown: false, orientation: 'front', scale: [1, 1] as [number, number], preferred: null as string | null };
  const insertPanel = {
    get partChoice() { return panel.parts.find(part => part.key === panel.chosen) ?? null; },
    get partName() { return this.partChoice?.partName ?? panel.preferred; },
    get orientationChoice() { return panel.orientation; },
    get scale() { return panel.scale; },
    show: vi.fn((preferred: string | null, scale: [number, number]) => { panel.shown = true; panel.preferred = preferred; panel.scale = scale; panel.parts = []; panel.chosen = null; }),
    hide: vi.fn(() => { panel.shown = false; }),
    setParts: vi.fn((parts: InsertPartChoice[]) => { panel.parts = parts; panel.chosen ??= parts.find(part => part.partName === panel.preferred)?.key ?? null; }),
    setMessage: vi.fn(),
  };
  const deps = {
    api: api as unknown as DrawingEditsApi,
    drawing, pane: () => pane, properties, insertPanel,
    rename: vi.fn(), confirm: vi.fn(async () => true), toast: vi.fn(),
    askSheet: vi.fn(async () => null as { size: string; standard: string; orientation: string; name: string } | null),
    setToolPressed: vi.fn(),
    thumbnails: {
      of: vi.fn((part: { exportName: string; rootId: string }) => (part.exportName === 'bracket' ? 'data:image/png;base64,bracket' : null)),
      release: vi.fn(),
    },
  };
  const edits = new SheetEdits(deps as unknown as SheetEditsDeps);
  return { edits, api, drawing, pane, properties, insertPanel, panel, deps, state, rows, tool };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe('SheetEdits: a view moved', () => {
  it('sends one move-view for the view\'s statement and picks the statement again by the line answered', async () => {
    const { edits, api, drawing, properties } = mount();
    await edits.move('Top', [100, 98]);
    expect(api.moveDrawingView).toHaveBeenCalledTimes(1);
    expect(api.moveDrawingView).toHaveBeenCalledWith({ filePath: FILE, line: 8 }, [100, 98]);
    // The renders counted when the edit was sent tell the answer's render from one before it.
    expect(drawing.keepSelection).toHaveBeenCalledWith(12, 4);
    // The panel's controls are off while the edit is on its way, and on again after.
    expect(properties.setBusy.mock.calls).toEqual([[true], [false]]);
  });

  it('a refusal puts the views back and is told as the page\'s notice', async () => {
    const { edits, pane, deps, drawing } = mount({ answer: { success: false, reason: 'the file changed under the edit' } });
    await edits.move('Front', [1, 2]);
    expect(pane.resetPreview).toHaveBeenCalledTimes(1);
    expect(deps.toast).toHaveBeenCalledWith('Can\'t edit the drawing: the file changed under the edit');
    expect(drawing.keepSelection).not.toHaveBeenCalled();
  });

  it('a second edit while one is unanswered is dropped, and what it drew is put back', async () => {
    const { edits, api, pane } = mount();
    const first = edits.move('Front', [1, 2]);
    await edits.move('Front', [3, 4]);
    expect(pane.resetPreview).toHaveBeenCalledTimes(1);
    await first;
    expect(api.moveDrawingView).toHaveBeenCalledTimes(1);
  });

  it('a view that is not in the render is no request', async () => {
    const { edits, api, pane } = mount();
    await edits.move('gone', [1, 2]);
    expect(api.moveDrawingView).not.toHaveBeenCalled();
    expect(pane.resetPreview).toHaveBeenCalled();
  });
});

describe('SheetEdits: the properties panel', () => {
  it('each change is one view-properties request for the picked view, null to go back to what it inherits', async () => {
    const { edits, api, drawing } = mount({ picked: 'Top' });
    await edits.setProperties({ scale: [1, 2] });
    await edits.setProperties({ scale: null });
    await edits.setProperties({ hiddenLines: false });
    await edits.setProperties({ side: 'above' });
    expect(api.setDrawingViewProperties.mock.calls).toEqual([
      [{ filePath: FILE, line: 8 }, { scale: [1, 2] }],
      [{ filePath: FILE, line: 8 }, { scale: null }],
      [{ filePath: FILE, line: 8 }, { hiddenLines: false }],
      [{ filePath: FILE, line: 8 }, { side: 'above' }],
    ]);
    expect(drawing.keepSelection).toHaveBeenCalledTimes(4);
  });

  it('"Aligned with parent" is an align-view request', async () => {
    const { edits, api } = mount({ picked: 'Side' });
    await edits.align(false);
    expect(api.alignDrawingView).toHaveBeenCalledWith({ filePath: FILE, line: 9 }, false);
  });

  it('a refusal is said under the panel, which shows the view as it is again', async () => {
    const { edits, properties, deps, rows } = mount({ answer: { success: false, reason: 'a turn is its parent\'s to take' } });
    await edits.setProperties({ rotate: 90 });
    expect(properties.setMessage).toHaveBeenLastCalledWith('a turn is its parent\'s to take');
    expect(properties.show).toHaveBeenCalledWith(rows[1], '');
    expect(deps.toast).not.toHaveBeenCalled();
  });

  it('the name goes through the rows\' own rename', () => {
    const { edits, deps } = mount({ picked: 'Side' });
    edits.renamePicked('Left side');
    expect(deps.rename).toHaveBeenCalledWith({ filePath: FILE, line: 9, column: 3 }, 'Left side');
  });

  it('shows the picked view with its parent\'s name, and nothing for a sheet, no pick, or while a tool is armed', () => {
    const { edits, properties, state, rows, tool } = mount({ picked: 'Top' });
    edits.changed();
    expect(properties.show).toHaveBeenLastCalledWith(rows[2], 'Front');
    state.picked = 's1';
    edits.changed();
    expect(properties.hide).toHaveBeenCalledTimes(1);
    state.picked = 'Front';
    tool.armed = 'insert';
    edits.changed();
    expect(properties.hide).toHaveBeenCalledTimes(2);
  });
});

describe('SheetEdits: delete', () => {
  it('asks what goes along first; with nothing, deletes at once', async () => {
    const { edits, api, deps } = mount();
    await edits.remove('Side');
    expect(api.previewDrawingDelete).toHaveBeenCalledWith({ filePath: FILE, line: 9 });
    expect(deps.confirm).not.toHaveBeenCalled();
    expect(api.deleteDrawingRow).toHaveBeenCalledWith({ filePath: FILE, line: 9 });
  });

  it('a parent is confirmed with its children by the names the timeline has', async () => {
    const { edits, api, deps } = mount();
    api.previewDrawingDelete.mockResolvedValue({ success: true, kind: 'view', dependents: [{ name: 'projectedView', line: 8, kind: 'projected-view' }, { name: 'projectedView', line: 40, kind: 'projected-view' }] });
    await edits.remove('Front');
    expect(deps.confirm).toHaveBeenCalledWith({
      title: 'Delete view',
      message: 'Front has views projected from it. Deleting it also deletes:',
      items: ['Top', 'projectedView (line 40)'],
      confirmLabel: 'Delete',
    });
    expect(api.deleteDrawingRow).toHaveBeenCalledWith({ filePath: FILE, line: 7 });
  });

  it('a delete not confirmed deletes nothing, and one that cannot be analysed says why', async () => {
    const { edits, api, deps } = mount();
    api.previewDrawingDelete.mockResolvedValue({ success: true, kind: 'sheet', dependents: [{ name: 'view', line: 7, kind: 'view' }] });
    deps.confirm.mockResolvedValue(false);
    await edits.remove('s1');
    expect(deps.confirm.mock.calls[0][0].title).toBe('Delete sheet');
    expect(api.deleteDrawingRow).not.toHaveBeenCalled();
    api.previewDrawingDelete.mockResolvedValue({ success: false, dependents: [], reason: 'no rendered code to analyze' } as never);
    await edits.remove('Front');
    expect(deps.toast).toHaveBeenCalledWith('Can\'t delete: no rendered code to analyze');
    expect(api.deleteDrawingRow).not.toHaveBeenCalled();
  });

  it('the panel\'s Delete deletes the picked row', async () => {
    const { edits, api } = mount({ picked: 'Top' });
    await edits.removePicked();
    expect(api.deleteDrawingRow).toHaveBeenCalledWith({ filePath: FILE, line: 8 });
  });
});

describe('SheetEdits: the insert view tool', () => {
  it('opens on the part and scale the sheet draws, lists the project\'s parts without the library\'s, and measures the chosen one for the ghost', async () => {
    const { edits, api, pane, insertPanel, deps } = mount();
    edits.toggleInsert();
    expect(insertPanel.show).toHaveBeenCalledWith('Bracket', [1, 2], 'bracket', '/ws/bracket.part.js');
    expect(deps.setToolPressed).toHaveBeenCalledWith('insert-view', true);
    expect(pane.armInsert).toHaveBeenLastCalledWith({ model: 'Bracket', orientation: 'front', scale: [1, 2] });
    await settle();
    await settle();
    expect(api.scanPartCatalogFile.mock.calls.map(call => call[0])).toEqual(['/ws/bracket.part.js', '/ws/plate.part.js']);
    expect(insertPanel.setParts).toHaveBeenLastCalledWith([
      { key: '/ws/bracket.part.js::bracket', file: '/ws/bracket.part.js', exportName: 'bracket', kind: 'value', partName: 'Bracket', path: 'bracket.part.js', thumb: 'data:image/png;base64,bracket' },
      { key: '/ws/plate.part.js::plate', file: '/ws/plate.part.js', exportName: 'plate', kind: 'factory', partName: 'Plate', path: 'plate.part.js', thumb: null },
    ], false);
    // Each part's picture is asked of its scan, once, and what drew them is let go of when the list is whole.
    expect(deps.thumbnails.of.mock.calls.map(call => [call[0].exportName, call[0].rootId])).toEqual([['bracket', 'r'], ['plate', 'r']]);
    expect(deps.thumbnails.release.mock.invocationCallOrder.at(-1)!).toBeGreaterThan(deps.thumbnails.of.mock.invocationCallOrder.at(-1)!);
    expect(api.measurePartFile).toHaveBeenCalledTimes(1);
    expect(api.measurePartFile).toHaveBeenCalledWith('/ws/bracket.part.js');
    expect(pane.armInsert).toHaveBeenLastCalledWith({
      model: 'Bracket', orientation: 'front', scale: [1, 2], box: { min: [0, -20, 0], max: [60, 20, 30], unit: 'mm' },
    });
  });

  it('a click sends insert-view with the sheet, the part, the orientation, the place and the scale, then puts the tool down with the new view picked', async () => {
    const { edits, api, pane, panel, drawing, deps, insertPanel } = mount();
    edits.toggleInsert();
    await settle();
    await settle();
    panel.chosen = '/ws/plate.part.js::plate';
    panel.orientation = 'top';
    panel.scale = [1, 1];
    await edits.insert([141, 59]);
    expect(api.insertDrawingView).toHaveBeenCalledWith({
      sheet: { filePath: FILE, line: 5 },
      model: { file: '/ws/plate.part.js', exportName: 'plate', kind: 'factory' },
      orientation: 'top',
      at: [141, 59],
      scale: [1, 1],
    });
    expect(drawing.keepSelection).toHaveBeenCalledWith(12, 4);
    expect(pane.disarm).toHaveBeenCalled();
    expect(insertPanel.hide).toHaveBeenCalled();
    expect(deps.setToolPressed).toHaveBeenLastCalledWith('projected-view', false);
  });

  it('a click before the part is listed, and a refusal, are said in the panel and the tool stays armed', async () => {
    const { edits, api, insertPanel, tool } = mount({ answer: { success: false, reason: 'plate can\'t be imported here.' } });
    edits.toggleInsert();
    await edits.insert([1, 2]);
    expect(api.insertDrawingView).not.toHaveBeenCalled();
    expect(insertPanel.setMessage.mock.calls.at(-1)![0]).toContain('still being listed');
    await settle();
    await settle();
    await edits.insert([1, 2]);
    expect(insertPanel.setMessage).toHaveBeenLastCalledWith('plate can\'t be imported here.');
    expect(tool.armed).toBe('insert');
  });

  it('the button again puts the tool down', () => {
    const { edits, tool, deps } = mount();
    edits.toggleInsert();
    expect(tool.armed).toBe('insert');
    edits.toggleInsert();
    expect(tool.armed).toBeNull();
    expect(deps.setToolPressed).toHaveBeenLastCalledWith('projected-view', false);
  });
});

describe('SheetEdits: the projected view tool', () => {
  it('arms on the picked view, measured, and a click sends insert-projected-view; the tool stays on its parent, which stays picked', async () => {
    const { edits, api, pane, drawing, tool, properties } = mount({ picked: 'Front' });
    edits.toggleProjected();
    expect(pane.armProjected).toHaveBeenCalledWith('Front');
    expect(properties.hide).toHaveBeenCalled();
    await settle();
    expect(api.measurePartFile).toHaveBeenCalledWith('/ws/bracket.part.js');
    expect(pane.armProjected).toHaveBeenLastCalledWith('Front', { min: [0, -20, 0], max: [60, 20, 30] });
    await edits.project('Front', 'left', [40, 150]);
    expect(api.insertProjectedDrawingView).toHaveBeenCalledWith({ parent: { filePath: FILE, line: 7 }, side: 'left', at: [40, 150] });
    // Not the new statement's line: the parent's.
    expect(drawing.keepSelection).toHaveBeenCalledWith(7, 4);
    expect(tool.armed).toBe('projected');
  });

  it('with no view picked it waits for a click; a render that minted new ids finds the parent again by its line', async () => {
    const { edits, pane, tool, state } = mount({ picked: null });
    edits.toggleProjected();
    expect(pane.armProjected).toHaveBeenLastCalledWith(null);
    // The pane's click names the parent and picks it.
    tool.parent = 'Side';
    state.picked = 'Side';
    edits.changed();
    await settle();
    // A render: the pane forgot the parent's old id.
    tool.parent = null;
    tool.measured = false;
    edits.changed();
    expect(pane.armProjected.mock.calls.at(-1)![0]).toBe('Side');
  });

  it('leaving the drawing puts the tool down', () => {
    const { edits, state, tool, properties } = mount();
    edits.toggleProjected();
    state.active = false;
    edits.changed();
    expect(tool.armed).toBeNull();
    expect(properties.hide).toHaveBeenCalled();
  });
});

describe('SheetEdits: sheets', () => {
  const summary: SheetSummary = { index: 0, rowId: 's1', name: 'Sheet 1', format: 'A3 · ISO', views: 3, errors: 0 };
  const anchor = {} as HTMLElement;

  it('"+" asks for a sheet like the one on screen, adds it, and shows it', async () => {
    const { edits, api, deps, drawing } = mount();
    deps.askSheet.mockResolvedValue({ size: 'A4', standard: 'iso', orientation: 'portrait', name: 'Details' });
    await edits.addSheet(anchor);
    expect(deps.askSheet.mock.calls[0][1]).toEqual({
      title: 'Add sheet', confirmLabel: 'Add', fields: { name: true, format: true },
      initial: { size: 'A3', standard: 'iso', orientation: 'landscape' },
    });
    expect(api.addDrawingSheet).toHaveBeenCalledWith({ filePath: FILE, size: 'A4', standard: 'iso', orientation: 'portrait', name: 'Details' });
    // Its row is the picked one after the render, which shows its sheet.
    expect(drawing.keepSelection).toHaveBeenCalledWith(12, 4);
  });

  it('a sheet added without a name is sent without one, and a form cancelled sends nothing', async () => {
    const { edits, api, deps } = mount();
    await edits.addSheet(anchor);
    expect(api.addDrawingSheet).not.toHaveBeenCalled();
    deps.askSheet.mockResolvedValue({ size: 'B', standard: 'asme', orientation: 'landscape', name: '' });
    await edits.addSheet(anchor);
    expect(api.addDrawingSheet).toHaveBeenCalledWith({ filePath: FILE, size: 'B', standard: 'asme', orientation: 'landscape' });
  });

  it('"Size and standard…" sends set-sheet with what changed only, and nothing when nothing did', async () => {
    const { edits, api, deps } = mount();
    deps.askSheet.mockResolvedValue({ size: 'A3', standard: 'iso', orientation: 'landscape', name: '' });
    await edits.sheetAction('format', summary, anchor);
    expect(api.setDrawingSheet).not.toHaveBeenCalled();
    deps.askSheet.mockResolvedValue({ size: 'A2', standard: 'iso', orientation: 'portrait', name: '' });
    await edits.sheetAction('format', summary, anchor);
    expect(api.setDrawingSheet).toHaveBeenCalledWith({ sourceLocation: { filePath: FILE, line: 5 }, size: 'A2', orientation: 'portrait' });
  });

  it('Rename goes through the rows\' own rename, and Delete through the delete with its confirm', async () => {
    const { edits, api, deps } = mount();
    deps.askSheet.mockResolvedValue({ size: 'A3', standard: 'iso', orientation: 'landscape', name: 'Overview' });
    await edits.sheetAction('rename', summary, anchor);
    expect(deps.rename).toHaveBeenCalledWith({ filePath: FILE, line: 5, column: 3 }, 'Overview');
    api.previewDrawingDelete.mockResolvedValue({ success: true, kind: 'sheet', dependents: [{ name: 'view', line: 7, kind: 'view' }] });
    await edits.sheetAction('delete', summary, anchor);
    expect(deps.confirm.mock.calls[0][0]).toMatchObject({ title: 'Delete sheet', items: ['Front'] });
    expect(api.deleteDrawingRow).toHaveBeenCalledWith({ filePath: FILE, line: 5 });
  });
});

describe('SheetEdits: annotations', () => {
  const dimension = (id: string, line: number, viewId: string): DrawingRow => ({
    id, kind: 'dimension', name: id, parentId: 's1', sheet: 0, status: 'ok', warnings: [],
    sourceLocation: { filePath: FILE, line, column: 3 },
    dimension: { view: viewId, orientation: 'auto', labelAt: [0, 8], value: 80, modelUnit: 'mm', text: '80', dangling: false, own: { orientation: false, labelAt: false } },
  } as DrawingRow);
  function mounted(picked: string | null = 'Length') {
    const harness = mount({ picked });
    harness.rows.push(dimension('Length', 10, 'Front'), dimension('Depth', 11, 'Top'));
    return harness;
  }

  it('a picked dimension opens no view properties panel, and is no parent to project from', () => {
    const { edits, properties, pane } = mounted();
    edits.changed();
    expect(properties.show).not.toHaveBeenCalled();
    expect(properties.hide).toHaveBeenCalledTimes(1);
    edits.toggleProjected();
    expect(pane.armProjected).toHaveBeenLastCalledWith(null);
    edits.cancelTool();
    expect(properties.show).not.toHaveBeenCalled();
  });

  it('is deleted alone, at once, by its row', async () => {
    const { edits, api, deps } = mounted();
    api.previewDrawingDelete.mockResolvedValue({ success: true, kind: 'annotation', dependents: [] });
    await edits.remove('Length');
    expect(deps.confirm).not.toHaveBeenCalled();
    expect(api.deleteDrawingRow).toHaveBeenCalledWith({ filePath: FILE, line: 10 });
    // And renamed through the rows' own rename, as a view is.
    edits.renamePicked('Overall length');
    expect(deps.rename).toHaveBeenCalledWith({ filePath: FILE, line: 10, column: 3 }, 'Overall length');
  });

  it('a view is confirmed with the dimensions that measure it, in words that say so', async () => {
    const { edits, api, deps } = mounted('Front');
    api.previewDrawingDelete.mockResolvedValue({ success: true, kind: 'view', dependents: [{ name: 'top', line: 8, kind: 'projected-view' }, { name: 'Length', line: 10, kind: 'annotation' }, { name: 'Depth', line: 11, kind: 'annotation' }] });
    await edits.remove('Front');
    expect(deps.confirm).toHaveBeenLastCalledWith({
      title: 'Delete view',
      message: 'Front has views projected from it and dimensions that measure it. Deleting it also deletes:',
      items: ['Top', 'Length', 'Depth'],
      confirmLabel: 'Delete',
    });
    api.previewDrawingDelete.mockResolvedValue({ success: true, kind: 'projected-view', dependents: [{ name: 'Depth', line: 11, kind: 'annotation' }] });
    await edits.remove('Top');
    expect(deps.confirm.mock.calls.at(-1)![0].message).toBe('Top has dimensions that measure it. Deleting it also deletes:');
  });
});
