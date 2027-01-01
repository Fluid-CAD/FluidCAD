// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EngineClient } from '../src/engine-client';
import type { SceneObjectRender } from '../src/types';
import type { DrawingPayload } from '../src/interactive/sheet-view/drawing-payload';
import { DrawingRail } from '../src/interactive/sheet-view/drawing-rail';

// A drawing's rail: the Sheets list over the part's timeline component, listing statements to find.

const FILE = '/ws/bracket.drawing.js';
const loc = (line: number) => ({ filePath: FILE, line, column: 3 });
const row = (id: string, type: string, name: string, parentId: string | null, line: number, extra: Record<string, unknown> = {}) =>
  ({ id, type, uniqueType: type, name, parentId, visible: false, isContainer: type === 'sheet', hasError: false, sceneShapes: [], sourceLocation: loc(line), ...extra });

/** A render as the server sends it: the part the views draw first, then the sheets and their views. */
const RESULT = [
  { id: 'part', type: 'part', uniqueType: 'part', name: 'Bracket', parentId: null, visible: true, isContainer: true, sceneShapes: [], sourceLocation: { filePath: '/ws/bracket.part.js', line: 7, column: 1 } },
  { id: 'extrude', type: 'extrude', uniqueType: 'extrude', name: 'Extrude 1', parentId: 'part', visible: true, sceneShapes: [], sourceLocation: { filePath: '/ws/bracket.part.js', line: 9, column: 3 } },
  row('s1', 'sheet', 'Overview', null, 5, { hasCustomName: true }),
  row('v1', 'view', 'View 1', 's1', 6),
  row('v2', 'projected-view', 'Projected view 1', 's1', 7),
  row('s2', 'sheet', 'Sheet 2', null, 9),
  row('v3', 'view', 'View 2', 's2', 10, { hasError: true, errorMessage: 'view(): no part' }),
] as unknown as SceneObjectRender[];

const sheetInfo = (format: string, standard: 'iso' | 'asme') => ({ format, size: { width: 420, height: 297 }, orientation: 'landscape', standard, projection: 'first' });
const DRAWING = {
  name: 'Bracket',
  drawing: { sheets: [{ name: 'Overview', size: { width: 420, height: 297 }, views: [{}, {}] }, { name: 'Sheet 2', size: { width: 431.8, height: 279.4 }, views: [] }] },
  rows: [
    { id: 's1', kind: 'sheet', name: 'Overview', parentId: null, sheet: 0, status: 'ok', warnings: [], info: sheetInfo('A3', 'iso') },
    { id: 'v1', kind: 'view', name: 'View 1', parentId: 's1', sheet: 0, view: 0, status: 'ok', warnings: ['A surface was left out.'] },
    { id: 'v2', kind: 'projected-view', name: 'Projected view 1', parentId: 's1', sheet: 0, view: 1, status: 'ok', warnings: [] },
    { id: 's2', kind: 'sheet', name: 'Sheet 2', parentId: null, sheet: 1, status: 'ok', warnings: [], info: sheetInfo('B', 'asme') },
    { id: 'v3', kind: 'view', name: 'View 2', parentId: 's2', sheet: 1, view: null, status: 'error', message: 'view(): no part', warnings: [] },
  ],
  cache: { projections: 2, hits: 0 },
  warnings: ['There is no font "Liberation Sans" here: the text is set in another.'],
} as unknown as DrawingPayload;

function mount(editing = false) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const editor = { gotoSource: vi.fn(), renameFeature: vi.fn(), renamePart: vi.fn(), addBreakpoint: vi.fn(), removeFeature: vi.fn(), moveTimelineBreakpoint: vi.fn() };
  const client = { savePreference: vi.fn(), rollback: vi.fn(), editor } as unknown as EngineClient;
  const onSheet = vi.fn();
  const onRow = vi.fn();
  const edits = editing ? { onRemove: vi.fn(), onSheetAdd: vi.fn(), onSheetAction: vi.fn() } : {};
  const rail = new DrawingRail(container, client, { onSheet, onRow, ...edits });
  rail.timeline.setPanelOpen(true);
  rail.update(RESULT, DRAWING, 0, FILE);
  const rows = () => [...container.querySelectorAll<HTMLElement>('[data-index]')];
  const named = (name: string) => rows().find(el => el.textContent!.trim() === name)!;
  return { container, client, editor, rail, onSheet, onRow, rows, named, edits: edits as { onRemove: ReturnType<typeof vi.fn>; onSheetAdd: ReturnType<typeof vi.fn>; onSheetAction: ReturnType<typeof vi.fn> } };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('DrawingRail: annotations', () => {
  const dimension = (value: number | null, text: string | null, view: string | null, dangling = false) =>
    ({ view, orientation: 'auto', labelAt: null, value, modelUnit: 'mm', text, dangling, own: { orientation: false, labelAt: false } });
  const result = [
    ...RESULT.slice(0, 5),
    row('d1', 'dimension', 'Length', 's1', 8),
    row('d2', 'dimension', 'Dimension 2', 's1', 9),
    row('d3', 'dimension', 'Height', 's1', 10),
    row('d4', 'dimension', '25', 's1', 11),
    row('d5', 'dimension', 'Loose', 's1', 12),
    ...RESULT.slice(5),
  ] as unknown as SceneObjectRender[];
  const drawing = {
    ...DRAWING,
    rows: [
      ...DRAWING.rows.slice(0, 3),
      { id: 'd1', kind: 'dimension', name: 'Length', parentId: 's1', sheet: 0, status: 'ok', warnings: [], dimension: dimension(80, '80', 'v1') },
      { id: 'd2', kind: 'dimension', name: 'Dimension 2', parentId: 's1', sheet: 0, status: 'ok', warnings: [], dimension: dimension(35, '35', 'v2') },
      { id: 'd3', kind: 'dimension', name: 'Height', parentId: 's1', sheet: 0, status: 'error', message: '\'Plate\' has no feature "Boss".', warnings: [], dimension: dimension(null, null, 'v1', true) },
      { id: 'd4', kind: 'dimension', name: '25', parentId: 's1', sheet: 0, status: 'ok', warnings: [], dimension: dimension(25, '25', 'v1') },
      { id: 'd5', kind: 'dimension', name: 'Loose', parentId: 's1', sheet: 0, status: 'ok', warnings: [], dimension: dimension(4, '4', null) },
      ...DRAWING.rows.slice(3),
    ],
  } as unknown as DrawingPayload;

  function mounted(events: Record<string, unknown> = {}) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const editor = { gotoSource: vi.fn(), renameFeature: vi.fn(async () => ({ success: true, notice: 'Left 1 reference as written.' })), renamePart: vi.fn() };
    const client = { savePreference: vi.fn(), rollback: vi.fn(), editor } as unknown as EngineClient;
    const rail = new DrawingRail(container, client, events);
    rail.timeline.setPanelOpen(true);
    rail.update(result, drawing, 0, FILE);
    const rows = () => [...container.querySelectorAll<HTMLElement>('[data-index]')];
    const named = (name: string) => rows().find(el => el.querySelector('span.truncate')!.textContent === name)!;
    return { container, rail, rows, named, editor };
  }

  it('lists each under the view it measures, in the order written, with what the sheet states after its name', () => {
    const { rows } = mounted();
    expect(rows().map(el => el.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
      'Overview', 'View 1', 'Length 80', 'Height', '25', 'Projected view 1', 'Dimension 2 35', 'Loose 4', 'Sheet 2', 'View 2',
    ]);
    // As the timeline has them: a child of its view; one that names no view stays its sheet's.
    const listed = DrawingRail.rowsOf(result, drawing);
    expect(Object.fromEntries(listed.filter(item => item.type === 'dimension').map(item => [item.id, item.parentId]))).toEqual({ d1: 'v1', d2: 'v2', d3: 'v1', d4: 'v1', d5: 's1' });
    // A row nothing changes of is the render's own.
    expect(listed.find(item => item.id === 'v1')).toBe(result.find(item => item.id === 'v1'));
    expect(listed.find(item => item.id === 'd5')).toBe(result.find(item => item.id === 'd5'));
  });

  it('a dangling one is red with its view and its sheet, and says why where it is pointed at', () => {
    const { named } = mounted();
    const height = named('Height');
    expect(height.className).toContain('text-error');
    expect(height.getAttribute('title')).toBe('\'Plate\' has no feature "Boss".');
    expect(height.querySelector('[data-row-detail]')).toBeNull();
    expect(named('View 1').className).toContain('text-error');
    expect(named('Overview').className).toContain('text-error');
    expect(named('Length').className).not.toContain('text-error');
    expect(named('Length').hasAttribute('data-row-error')).toBe(false);
  });

  it('the pointer over a row tells the page which, and leaving it that none is', () => {
    const onRowHover = vi.fn();
    const { named } = mounted({ onRowHover });
    onRowHover.mockClear();
    named('Length').dispatchEvent(new MouseEvent('mouseenter'));
    expect(onRowHover).toHaveBeenLastCalledWith('d1');
    named('Length').dispatchEvent(new MouseEvent('mouseleave'));
    expect(onRowHover).toHaveBeenLastCalledWith(null);
  });

  it('its menu renames it through the editor, and the answer goes to the page', async () => {
    const onRenameAnswer = vi.fn();
    const { named, container, editor } = mounted({ onRenameAnswer, onRemove: vi.fn() });
    named('Length').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 }));
    expect([...container.querySelectorAll<HTMLElement>('[data-action]')].map(el => el.dataset.action)).toEqual(['rename', 'remove']);
    container.querySelector<HTMLElement>('[data-action="rename"]')!.click();
    const input = container.querySelector<HTMLInputElement>('[data-ref="rename-input"]')!;
    input.value = 'Overall length';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(editor.renameFeature).toHaveBeenCalledWith(loc(8), 'Overall length');
    await Promise.resolve();
    await Promise.resolve();
    expect(onRenameAnswer).toHaveBeenCalledWith({ success: true, notice: 'Left 1 reference as written.' });
  });
});

describe('DrawingRail: the kinds of annotation', () => {
  const dimension = (kind: string, text: string, dangling = false) =>
    ({ kind, view: 'v1', orientation: null, labelAt: null, value: 1, modelUnit: 'mm', text: dangling ? null : text, dangling, own: {} });
  const annotations = [
    { id: 'a1', type: 'dimension', name: 'Bore', more: { dimension: dimension('diameter', 'Ø12 H7') } },
    { id: 'a2', type: 'dimension', name: 'Corner', more: { dimension: dimension('radius', 'R10') } },
    { id: 'a3', type: 'dimension', name: 'Ramp', more: { dimension: dimension('angle', '45°') } },
    { id: 'a4', type: 'dimension', name: 'Bore position', more: { dimension: dimension('linear', '20', true), status: 'error', message: "'Block' has no feature 'Bore'." } },
    { id: 'a5', type: 'centerline', name: 'Symmetry', more: { centerline: { view: 'v1', dangling: false } } },
    { id: 'a6', type: 'center-mark', name: 'Corner centre', more: { centerline: { view: 'v1', dangling: false } } },
    { id: 'a7', type: 'note', name: 'Finish', more: { note: { view: 'v1', text: 'RAMP MACHINED', at: [10, 10], leader: true, dangling: false, own: { at: false } } } },
    { id: 'a8', type: 'note', name: 'General', more: { note: { view: null, text: 'BREAK ALL EDGES\n0.5 MAX', at: [30, 30], leader: false, dangling: false, own: { at: true } } } },
  ];
  const result = [...RESULT.slice(0, 5), ...annotations.map((annotation, index) => row(annotation.id, annotation.type, annotation.name, 's1', 8 + index)), ...RESULT.slice(5)] as unknown as SceneObjectRender[];
  const drawing = {
    ...DRAWING,
    rows: [
      ...DRAWING.rows.slice(0, 3),
      ...annotations.map(annotation => ({ id: annotation.id, kind: annotation.type, name: annotation.name, parentId: 's1', sheet: 0, status: 'ok', warnings: [], ...annotation.more })),
      ...DRAWING.rows.slice(3),
    ],
  } as unknown as DrawingPayload;

  function mounted(events: Record<string, unknown> = {}) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const editor = { gotoSource: vi.fn(), renameFeature: vi.fn(), renamePart: vi.fn() };
    const rail = new DrawingRail(container, { savePreference: vi.fn(), rollback: vi.fn(), editor } as unknown as EngineClient, events);
    rail.timeline.setPanelOpen(true);
    rail.update(result, drawing, 0, FILE);
    const rows = () => [...container.querySelectorAll<HTMLElement>('[data-index]')];
    const named = (name: string) => rows().find(el => el.querySelector('span.truncate')!.textContent === name)!;
    return { container, rows, named };
  }

  it('lists a centerline, a center mark and a note under the view they are of, and a note on its sheet under the sheet', () => {
    const { rows } = mounted();
    expect(rows().map(el => el.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
      'Overview', 'View 1', 'Bore Ø12 H7', 'Corner R10', 'Ramp 45°', 'Bore position', 'Symmetry', 'Corner centre', 'Finish RAMP MACHINED',
      'Projected view 1', 'General BREAK ALL EDGES…', 'Sheet 2', 'View 2',
    ]);
    const listed = DrawingRail.rowsOf(result, drawing);
    expect(Object.fromEntries(listed.filter(item => /^a/.test(String(item.id))).map(item => [item.id, item.parentId])))
      .toEqual({ a1: 'v1', a2: 'v1', a3: 'v1', a4: 'v1', a5: 'v1', a6: 'v1', a7: 'v1', a8: 's1' });
  });

  it('each kind wears its own icon: a diameter, a radius and an angle told from a length', () => {
    const { named } = mounted();
    const icon = (name: string) => named(name).querySelector('img')!.getAttribute('src')!.replace(/^.*\//, '').replace(/\.png.*$/, '');
    expect(['Bore', 'Corner', 'Ramp', 'Bore position', 'Symmetry', 'Corner centre', 'Finish'].map(icon))
      .toEqual(['dimension-diameter', 'dimension-radius', 'dimension-angle', 'dimension', 'centerline', 'center-mark', 'note']);
    const listed = DrawingRail.rowsOf(result, drawing);
    expect(listed.find(item => item.id === 'a1')!.uniqueType).toBe('drawing-diameter');
    // A row nothing changes of is the render's own.
    expect(listed.find(item => item.id === 'a8')).toBe(result.find(item => item.id === 'a8'));
  });

  it('a row under its view keeps no place for a chevron, its value gives way before its name, and its dots lie over the row\'s end', () => {
    const { named } = mounted({ onRemove: vi.fn() });
    const bore = named('Bore');
    // Its icon is the row's first child: a view's row has a chevron or the place of one before it.
    expect(bore.firstElementChild!.tagName).toBe('IMG');
    expect(named('Projected view 1').firstElementChild!.tagName).toBe('SPAN');
    expect(bore.querySelector('span.truncate')!.className).toContain('shrink-0');
    expect(bore.querySelector('[data-row-detail]')!.className).toContain('shrink-[99]');
    expect(bore.className).toContain('relative');
    expect(bore.querySelector('[data-row-menu]')!.className).toContain('[@media(hover:hover)]:absolute');
  });

  it('a dangling one\'s menu offers Re-attach, which tells the page; a sound one\'s does not', () => {
    const onReattach = vi.fn();
    const { named, container } = mounted({ onReattach, onRemove: vi.fn() });
    named('Bore position').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 }));
    expect([...container.querySelectorAll<HTMLElement>('[data-action]')].map(el => el.dataset.action)).toEqual(['own:reattach', 'rename', 'remove']);
    container.querySelector<HTMLElement>('[data-action="own:reattach"]')!.click();
    expect(onReattach).toHaveBeenCalledWith('a4');
    expect(container.querySelector('[data-action]')).toBeNull();
    named('Bore').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 }));
    expect([...container.querySelectorAll<HTMLElement>('[data-action]')].map(el => el.dataset.action)).toEqual(['rename', 'remove']);
  });
});

describe('DrawingRail', () => {
  it('lists the sheets and their views, and none of the parts the views draw', () => {
    const { container, rows } = mount();
    expect(rows().map(el => el.textContent!.trim())).toEqual(['Overview', 'View 1', 'Projected view 1', 'Sheet 2', 'View 2']);
    expect(container.textContent).not.toContain('Extrude 1');
    // The Sheets section comes first in the column, then the timeline's own.
    const titles = [...container.querySelectorAll('[data-rail-panel] span.font-medium')].map(el => el.textContent);
    expect(titles).toEqual(['Sheets', 'Timeline']);
    // No row reads as the build's current step, as hidden, or as something to drag.
    for (const el of rows()) {
      expect(el.dataset.current).toBe('false');
      expect(el.hasAttribute('draggable')).toBe(false);
    }
    expect(container.querySelector('img.grayscale')).toBeNull();
    // No breakpoint bar and no overflow menu: there is no build to pause.
    expect(container.querySelector('[data-ref="history-dots"]')!.classList.contains('hidden')).toBe(true);
  });

  it('a row that did not build is red, with its sheet, and a notice wears the warning mark', () => {
    const { named, container } = mount();
    expect(named('View 2').className).toContain('text-error');
    expect(named('Sheet 2').className).toContain('text-error');
    expect(named('View 1').className).not.toContain('text-error');
    expect(named('View 1').querySelector('[data-warning]')!.getAttribute('data-warning')).toBe('A surface was left out.');
    // The drawing's own notice, once, under the sheets.
    const notices = container.querySelectorAll('[data-ref="drawing-warning"]');
    expect(notices).toHaveLength(1);
    expect(notices[0].getAttribute('title')).toContain('Liberation Sans');
  });

  it('a click on a row tells the page and shows its statement, and rolls nothing back', () => {
    const { named, onRow, editor, client } = mount();
    named('Projected view 1').click();
    expect(onRow).toHaveBeenCalledWith('v2');
    expect(editor.gotoSource).toHaveBeenCalledWith(loc(7), { revealEditor: false });
    expect((client as unknown as { rollback: ReturnType<typeof vi.fn> }).rollback).not.toHaveBeenCalled();
    // A double click places no breakpoint.
    named('View 1').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(editor.addBreakpoint).not.toHaveBeenCalled();
  });

  it('with a host that takes it on, a row\'s menu also offers Remove, which is the host\'s to confirm and do', () => {
    const { named, container, editor, edits } = mount(true);
    named('View 1').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 }));
    expect([...container.querySelectorAll<HTMLElement>('[data-action]')].map(el => el.dataset.action)).toEqual(['rename', 'remove']);
    container.querySelector<HTMLElement>('[data-action="remove"]')!.click();
    expect(edits.onRemove).toHaveBeenCalledWith('v1');
    // Nothing is removed behind the host's back, and the menu is gone.
    expect(editor.removeFeature).not.toHaveBeenCalled();
    expect(container.querySelector('[data-action]')).toBeNull();
  });

  it('with a host that takes it on, the Sheets list adds a sheet and each sheet has a menu', () => {
    const { container, edits, onSheet } = mount(true);
    const add = container.querySelector<HTMLElement>('[data-ref="sheets-add"]')!;
    add.click();
    expect(edits.onSheetAdd).toHaveBeenCalledWith(add);
    const second = container.querySelector<HTMLElement>('[data-sheet="1"]')!;
    second.querySelector<HTMLElement>('[data-ref="sheet-menu"]')!.click();
    // The dots open the menu and show no other sheet.
    expect(onSheet).not.toHaveBeenCalled();
    const items = [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"], [role="menu"] button')];
    expect(items.map(el => el.textContent!.trim())).toEqual(['Rename', 'Size and standard…', 'Delete sheet']);
    items[1].click();
    expect(edits.onSheetAction).toHaveBeenCalledTimes(1);
    expect(edits.onSheetAction.mock.calls[0][0]).toBe('format');
    expect(edits.onSheetAction.mock.calls[0][1]).toMatchObject({ index: 1, rowId: 's2', name: 'Sheet 2', info: { format: 'B', standard: 'asme', orientation: 'landscape' } });
    expect(edits.onSheetAction.mock.calls[0][2]).toBe(second);
  });

  it('without one, the Sheets list has neither the "+" nor the menus', () => {
    const { container } = mount();
    expect(container.querySelector('[data-ref="sheets-add"]')).toBeNull();
    expect(container.querySelector('[data-ref="sheet-menu"]')).toBeNull();
  });

  it('a row\'s menu offers Rename alone, which writes the name through the editor', () => {
    const { named, container, editor } = mount();
    named('View 1').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 }));
    expect([...container.querySelectorAll<HTMLElement>('[data-action]')].map(el => el.dataset.action)).toEqual(['rename']);
    container.querySelector<HTMLElement>('[data-action="rename"]')!.click();
    const input = container.querySelector<HTMLInputElement>('[data-ref="rename-input"]')!;
    input.value = 'Front';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(editor.renameFeature).toHaveBeenCalledWith(loc(6), 'Front');
    expect(editor.removeFeature).not.toHaveBeenCalled();
  });

  it('the Sheets list states each sheet\'s paper and views, marks the one on screen and tells a click', () => {
    const { container, rail, onSheet } = mount();
    const sheets = () => [...container.querySelectorAll<HTMLElement>('[data-sheet]')];
    expect(sheets().map(el => el.textContent!.replace(/\s+/g, ' ').trim())).toEqual(['Overview A3 · ISO · 2 views', 'Sheet 2 B · ASME · 0 views']);
    expect(sheets().map(el => el.dataset.current)).toEqual(['true', 'false']);
    // The sheet with a row that did not build says so.
    expect(sheets()[1].querySelector('[title*="did not build"]')).not.toBeNull();
    expect(sheets()[0].querySelector('[title*="did not build"]')).toBeNull();
    sheets()[1].click();
    expect(onSheet).toHaveBeenCalledWith(1);
    rail.sheets.setCurrent(1);
    expect(sheets().map(el => el.dataset.current)).toEqual(['false', 'true']);
  });

  it('a picked row is drawn as picked, and a render with no drawing lists the rows by their type', () => {
    const { rail, rows, named, container } = mount();
    rail.setSelected('v2');
    expect(named('Projected view 1').dataset.picked).toBe('true');
    rail.setSelected(null);
    expect(rows().some(el => el.dataset.picked === 'true')).toBe(false);
    rail.update(RESULT, null, 0, FILE);
    expect(rows().map(el => el.textContent!.trim())).toEqual(['Overview', 'View 1', 'Projected view 1', 'Sheet 2', 'View 2']);
    expect(container.querySelectorAll('[data-sheet]')).toHaveLength(0);
    rail.update([], null, 0, FILE);
    expect(container.textContent).toContain('No sheet yet');
  });
});
