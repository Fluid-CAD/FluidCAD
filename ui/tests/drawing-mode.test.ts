// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DrawingMode } from '../src/interactive/sheet-view/drawing-mode';
import type { DrawingPayload } from '../src/interactive/sheet-view/drawing-payload';
import type { DrawingRail } from '../src/interactive/sheet-view/drawing-rail';
import { SheetPane } from '../src/interactive/sheet-view/sheet-pane';
import type { SheetWorkspace } from '../src/interactive/sheet-view/sheet-workspace';
import type { WorkspaceHandle } from '../src/workspace/workspace';

// The page's side of a drawing on screen: the sheet workspace held open, the rail and the pane fed and kept in step.

const A = '/ws/a.drawing.js';
const B = '/ws/b.drawing.js';
const line = { layer: 'sharp', curve: { kind: 'line', a: { x: 0, y: 0 }, b: { x: 40, y: 20 } } };
const view = (id: string) => ({ id, view: {}, drawing: { unit: 'mm', entities: [line] }, at: { x: 100, y: 100 }, scale: { paper: 1, model: 1 } });
const page = (views: string[]) => ({ svg: `<svg viewBox="0 0 420 297">${views.map(id => `<g class="view" data-view="${id}"><g stroke="#000"><path d="M 0 0 L 1 1"/></g></g>`).join('')}</svg>` });

/** Two sheets: `v1`, `v2` on the first, `v3` on the second, and a view that did not build. `tag` makes the ids a render's own. */
function drawing(tag = ''): DrawingPayload {
  const id = (name: string) => `${name}${tag}`;
  return {
    name: 'Bracket',
    drawing: { sheets: [
      { name: 'Overview', size: { width: 420, height: 297 }, views: [view(id('v1')), view(id('v2'))] },
      { name: 'Sheet 2', size: { width: 420, height: 297 }, views: [view(id('v3'))] },
    ] },
    rows: [
      { id: id('s1'), kind: 'sheet', name: 'Overview', parentId: null, sheet: 0, status: 'ok', warnings: [], sourceLocation: { filePath: A, line: 5, column: 3 } },
      { id: id('v1'), kind: 'view', name: 'View 1', parentId: id('s1'), sheet: 0, view: 0, status: 'ok', warnings: [], sourceLocation: { filePath: A, line: 6, column: 3 } },
      { id: id('v2'), kind: 'projected-view', name: 'Projected view 1', parentId: id('s1'), sheet: 0, view: 1, status: 'ok', warnings: [], sourceLocation: { filePath: A, line: 7, column: 3 } },
      { id: id('s2'), kind: 'sheet', name: 'Sheet 2', parentId: null, sheet: 1, status: 'ok', warnings: [] },
      { id: id('v3'), kind: 'view', name: 'View 2', parentId: id('s2'), sheet: 1, view: 0, status: 'ok', warnings: [], sourceLocation: { filePath: A, line: 10, column: 3 } },
    ],
    cache: { projections: 3, hits: 0 },
    warnings: [],
    pages: [page([id('v1'), id('v2')]), page([id('v3')])],
  } as unknown as DrawingPayload;
}

function mount() {
  const hostEl = document.createElement('div');
  document.body.appendChild(hostEl);
  const pane = new SheetPane(hostEl);
  const shown: { key: string | null; caption: string; message: string }[] = [];
  const notices: ({ text: string; title: string } | null)[] = [];
  const instance = {
    pane,
    show: (sheet: Parameters<SheetPane['show']>[0], caption: string, message = '', notice: { text: string; title: string } | null = null) => {
      notices.push(notice);
      shown.push({ key: sheet?.key ?? null, caption, message });
      pane.show(sheet, message);
    },
  } as unknown as SheetWorkspace;
  // The workspace host, as far as a document's hold goes.
  const host = {
    documentPath: null as string | null,
    openForDocument: vi.fn((_kind: unknown, absPath: string) => { host.documentPath = absPath; return true; }),
    leaveDocument: vi.fn(() => { host.documentPath = null; }),
  };
  const rail = { update: vi.fn(), setSelected: vi.fn() };
  const gotoSource = vi.fn();
  const changed = vi.fn();
  const mode = new DrawingMode({
    host,
    workspace: { instance } as unknown as WorkspaceHandle<SheetWorkspace>,
    rail: () => rail as unknown as DrawingRail,
    gotoSource,
    changed,
  });
  const selectedOnSheet = () => [...hostEl.querySelectorAll('.sheet-view-frame[data-selected]')].map(el => el.getAttribute('data-id'));
  return { mode, host, rail, gotoSource, shown, notices, pane, hostEl, selectedOnSheet, changed };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('DrawingMode', () => {
  it('a drawing rendered holds the sheet workspace open and shows its first sheet', () => {
    const { mode, host, rail, shown } = mount();
    expect(mode.active).toBe(false);
    mode.render(A, drawing(), []);
    expect(mode.active).toBe(true);
    expect(host.openForDocument).toHaveBeenCalledWith({ workspace: 'sheet', subject: 'none' }, A);
    expect(shown.at(-1)).toEqual({ key: `${A}#0`, caption: 'Overview — 420 × 297 mm · sheet 1 of 2', message: '' });
    expect(rail.update).toHaveBeenLastCalledWith([], expect.objectContaining({ name: 'Bracket' }), 0, A);
    expect(mode.onScreen).toMatchObject({ absPath: A, current: 0, sheets: [{ name: 'Overview', views: 2 }, { name: 'Sheet 2', views: 1 }] });
  });

  it('another kind of scene gives the model its place back, and leaves another document\'s page alone', () => {
    const { mode, host } = mount();
    mode.render(A, drawing(), []);
    mode.leave();
    expect(host.leaveDocument).toHaveBeenCalledTimes(1);
    expect(mode.active).toBe(false);
    expect(mode.onScreen).toBeNull();
    // An `.html` tab took the place while the drawing stayed the scene: a render of the drawing does not take it back...
    mode.render(A, drawing(), []);
    host.documentPath = '/ws/notes.html';
    host.openForDocument.mockClear();
    mode.render(A, drawing('+'), []);
    expect(host.openForDocument).not.toHaveBeenCalled();
    // ...and leaving for a part leaves the page where it is.
    host.leaveDocument.mockClear();
    mode.leave();
    expect(host.leaveDocument).not.toHaveBeenCalled();
    expect(host.documentPath).toBe('/ws/notes.html');
  });

  it('the page of another document left with the drawing still the scene brings the sheet back', () => {
    const { mode, host } = mount();
    mode.render(A, drawing(), []);
    host.documentPath = '/ws/notes.html';
    // The editor leaves the document: the host holds none.
    host.documentPath = null;
    host.openForDocument.mockClear();
    mode.resume();
    expect(host.openForDocument).toHaveBeenCalledWith({ workspace: 'sheet', subject: 'none' }, A);
    // With no drawing on screen there is nothing to bring back.
    mode.leave();
    host.openForDocument.mockClear();
    mode.resume();
    expect(host.openForDocument).not.toHaveBeenCalled();
  });

  it('a click on a view picks its row and shows its statement; on the paper, none', () => {
    const { mode, rail, gotoSource, selectedOnSheet } = mount();
    mode.render(A, drawing(), []);
    mode.pickView('v2');
    expect(rail.setSelected).toHaveBeenLastCalledWith('v2');
    expect(selectedOnSheet()).toEqual(['v2']);
    expect(gotoSource).toHaveBeenCalledWith({ filePath: A, line: 7, column: 3 });
    mode.pickView(null);
    expect(rail.setSelected).toHaveBeenLastCalledWith(null);
    expect(selectedOnSheet()).toEqual([]);
    expect(gotoSource).toHaveBeenCalledTimes(1);
  });

  it('a click on a row picks its view, on whichever sheet it is; a sheet\'s row picks no view', () => {
    const { mode, rail, gotoSource, shown, selectedOnSheet } = mount();
    mode.render(A, drawing(), []);
    mode.pickRow('v3');
    expect(shown.at(-1)!.key).toBe(`${A}#1`);
    expect(selectedOnSheet()).toEqual(['v3']);
    expect(rail.setSelected).toHaveBeenLastCalledWith('v3');
    // The timeline shows the statement itself.
    expect(gotoSource).not.toHaveBeenCalled();
    mode.pickRow('s1');
    expect(shown.at(-1)!.key).toBe(`${A}#0`);
    expect(rail.setSelected).toHaveBeenLastCalledWith('s1');
    expect(selectedOnSheet()).toEqual([]);
  });

  it('another sheet shown drops a pick that is not on it', () => {
    const { mode, rail, shown } = mount();
    mode.render(A, drawing(), []);
    mode.pickView('v1');
    mode.showSheet(1);
    expect(shown.at(-1)!.key).toBe(`${A}#1`);
    expect(rail.setSelected).toHaveBeenLastCalledWith(null);
    expect(mode.onScreen!.current).toBe(1);
    // A sheet the drawing does not have is no sheet.
    mode.showSheet(7);
    expect(mode.onScreen!.current).toBe(1);
  });

  it('a render keeps the sheet and the pick, whose ids it minted anew', () => {
    const { mode, rail, shown, selectedOnSheet } = mount();
    mode.render(A, drawing(), []);
    mode.pickRow('v3');
    mode.render(A, drawing('+'), []);
    expect(shown.at(-1)!.key).toBe(`${A}#1`);
    expect(rail.setSelected).toHaveBeenLastCalledWith('v3+');
    expect(selectedOnSheet()).toEqual(['v3+']);
    // The drawing lost its second sheet: the first is shown, and the pick is gone with its row.
    const one = drawing('!');
    one.drawing.sheets.pop();
    one.rows.splice(3);
    one.pages!.pop();
    mode.render(A, one, []);
    expect(shown.at(-1)!.key).toBe(`${A}#0`);
    expect(rail.setSelected).toHaveBeenLastCalledWith(null);
  });

  it('each file keeps its own sheet and pick while another is on screen', () => {
    const { mode, rail, shown } = mount();
    mode.render(A, drawing(), []);
    mode.pickRow('v3');
    mode.render(B, drawing('b'), []);
    expect(shown.at(-1)!.key).toBe(`${B}#0`);
    expect(rail.setSelected).toHaveBeenLastCalledWith(null);
    mode.leave();
    mode.render(A, drawing('2'), []);
    expect(shown.at(-1)!.key).toBe(`${A}#1`);
    expect(rail.setSelected).toHaveBeenLastCalledWith('v32');
  });

  it('a render with no drawing keeps the last good sheet of the same file, and says so of a file that never had one', () => {
    const { mode, shown, rail } = mount();
    const rows = [{ id: 's1' }] as never[];
    mode.render(A, drawing(), rows);
    const before = shown.length;
    mode.render(A, undefined, []);
    expect(shown).toHaveLength(before);
    expect(rail.update).toHaveBeenLastCalledWith(rows, expect.objectContaining({ name: 'Bracket' }), 0, A);
    expect(mode.onScreen).not.toBeNull();
    mode.render(B, undefined, []);
    expect(shown.at(-1)).toMatchObject({ key: null, message: expect.stringContaining('no render') });
    expect(mode.onScreen).toBeNull();
    // A drawing with no sheet says how to add one.
    const empty = drawing();
    empty.drawing.sheets = [];
    empty.rows = [];
    mode.render(B, empty, []);
    expect(shown.at(-1)).toMatchObject({ key: null, message: expect.stringContaining('sheet(\'A3\')') });
  });
});

describe('SheetPane', () => {
  function pane() {
    const hostEl = document.createElement('div');
    document.body.appendChild(hostEl);
    hostEl.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0, toJSON: () => ({}) });
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const onPick = vi.fn();
    const onHover = vi.fn();
    const sheetPane = new SheetPane(hostEl, { onPick, onHover });
    const svg = hostEl.querySelector<SVGSVGElement>('svg[data-ref="svg"]')!;
    const pointer = (type: string, x: number, y: number, target: Element = svg) => {
      const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      target.dispatchEvent(event);
    };
    const flush = () => { for (const frame of frames.splice(0)) frame(0); };
    const sheetOf = (key: string, tag = '') => {
      const made = drawing(tag);
      return { key, sheet: made.drawing.sheets[0], page: made.pages![0] };
    };
    return { hostEl, sheetPane, svg, pointer, flush, sheetOf, onPick, onHover };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('draws the written page on paper, and tells a click and a hover by the view\'s row', () => {
    const { sheetPane, svg, pointer, sheetOf, onPick, onHover } = pane();
    sheetPane.show(sheetOf('a#0'));
    expect(svg.querySelector('[data-ref="sheet-paper"]')).not.toBeNull();
    expect(svg.querySelectorAll('g[data-view]')).toHaveLength(2);
    const frame = svg.querySelector('.sheet-view-frame[data-id="v2"]')!;
    pointer('pointermove', 300, 300, frame);
    expect(onHover).toHaveBeenLastCalledWith('v2');
    // The view's frame and its group of the page are marked; nothing else.
    expect([...svg.querySelectorAll('[data-hover]')].map(el => el.tagName.toLowerCase()).sort()).toEqual(['g', 'rect']);
    expect(svg.querySelector('g[data-view="v1"]')!.hasAttribute('data-hover')).toBe(false);
    pointer('pointerdown', 300, 300, frame);
    pointer('pointerup', 300, 300);
    expect(onPick).toHaveBeenLastCalledWith('v2');
    pointer('pointermove', 10, 10, svg.querySelector('[data-ref="sheet-paper"]')!);
    expect(onHover).toHaveBeenLastCalledWith(null);
    expect(svg.querySelectorAll('[data-hover]')).toHaveLength(0);
  });

  it('a render of the same sheet keeps where it is looked at from, and the selection by the new ids', () => {
    const { sheetPane, svg, pointer, flush, sheetOf } = pane();
    sheetPane.show(sheetOf('a#0'));
    const fitted = svg.getAttribute('viewBox');
    pointer('pointerdown', 300, 300);
    pointer('pointermove', 360, 340);
    pointer('pointerup', 360, 340);
    flush();
    const moved = svg.getAttribute('viewBox');
    expect(moved).not.toBe(fitted);
    sheetPane.setSelected('v1+');
    sheetPane.show(sheetOf('a#0', '+'));
    expect(svg.getAttribute('viewBox')).toBe(moved);
    expect(svg.querySelector('.sheet-view-frame[data-id="v1+"]')!.hasAttribute('data-selected')).toBe(true);
  });

  it('each sheet is found as it was left, and a new one fitted', () => {
    const { sheetPane, svg, pointer, flush, sheetOf } = pane();
    sheetPane.show(sheetOf('a#0'));
    const fitted = svg.getAttribute('viewBox');
    pointer('pointerdown', 300, 300);
    pointer('pointermove', 360, 340);
    pointer('pointerup', 360, 340);
    flush();
    const moved = svg.getAttribute('viewBox');
    sheetPane.show(sheetOf('a#1'));
    expect(svg.getAttribute('viewBox')).toBe(fitted);
    sheetPane.show(sheetOf('a#0'));
    expect(svg.getAttribute('viewBox')).toBe(moved);
    // Through an empty pane too (a file with no render in between).
    sheetPane.show(null, 'Nothing to show.');
    expect(svg.querySelector('g[data-view]')).toBeNull();
    sheetPane.show(sheetOf('a#0'));
    expect(svg.getAttribute('viewBox')).toBe(moved);
    sheetPane.fit();
    expect(svg.getAttribute('viewBox')).toBe(fitted);
  });

  it('a fit keeps the paper clear of a banner over the pane\'s top', () => {
    const { sheetPane, svg, sheetOf } = pane();
    sheetPane.show(sheetOf('a#0'));
    const top = () => {
      const [, y, w] = svg.getAttribute('viewBox')!.split(' ').map(Number);
      // The paper's top edge (y = 0), in pixels down the pane.
      return (0 - y) / (w / 800);
    };
    expect(top()).toBeLessThan(90);
    sheetPane.setClearTop(90);
    expect(top()).toBeGreaterThan(90);
    sheetPane.setClearTop(0);
    expect(top()).toBeLessThan(90);
  });

  it('on screen a line is never thinner than a pixel, and its true width once zoomed in', () => {
    const { sheetPane, hostEl, svg, sheetOf, flush } = pane();
    const made = sheetOf('a#0');
    const page = { svg: '<svg viewBox="0 0 420 297"><g data-view="v1"><g stroke="#000" stroke-width="0.25"><path d="M 0 0 L 1 1"/></g><g stroke="#000" stroke-width="0.5"><path d="M 0 0 L 2 2"/></g></g></svg>' };
    sheetPane.show({ ...made, page });
    const thin = () => Number(hostEl.style.getPropertyValue(SheetPane.THIN_VARIABLE));
    const [, , width] = svg.getAttribute('viewBox')!.split(' ').map(Number);
    const mmPerPixel = width / 800;
    // Fitted, 0.25 mm is under a pixel: every stroke is drawn wider by what brings it to one.
    expect(mmPerPixel).toBeGreaterThan(0.25);
    expect(thin()).toBeCloseTo(mmPerPixel - 0.25, 3);
    // The widths are said beside the attributes, which stay the page's.
    expect(svg.querySelector('g[stroke-width="0.25"]')!.getAttribute('style')).toBe('--sheet-w:0.25');
    expect(svg.querySelector('g[stroke-width="0.5"]')!.getAttribute('style')).toBe('--sheet-w:0.5');
    // Zoomed in past a pixel to the narrowest line: the paper's own widths.
    for (let i = 0; i < 4; i++) {
      svg.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -400, clientX: 400, clientY: 300 }));
    }
    flush();
    expect(thin()).toBe(0);
    // A page with no stroke widens nothing.
    sheetPane.show(sheetOf('a#1'));
    expect(thin()).toBe(0);
  });

  it('the wheel stops at a hundredth of a millimetre to the pixel, and at the sheet a tenth of the pane', () => {
    const { sheetPane, svg, sheetOf, flush } = pane();
    sheetPane.show(sheetOf('a#0'));
    const mmPerPixel = () => Number(svg.getAttribute('viewBox')!.split(' ')[2]) / 800;
    const wheel = (deltaY: number) => svg.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY, clientX: 400, clientY: 300 }));
    for (let i = 0; i < 40; i++) {
      wheel(-600);
    }
    flush();
    expect(mmPerPixel()).toBeCloseTo(0.01, 9);
    for (let i = 0; i < 40; i++) {
      wheel(600);
    }
    flush();
    // 420 mm across 80 of the pane's 800 pixels.
    expect(mmPerPixel()).toBeCloseTo(420 / 80, 9);
  });

  it('says what it cannot draw', () => {
    const { sheetPane, hostEl, sheetOf } = pane();
    sheetPane.show({ ...sheetOf('a#0'), page: { error: 'Cannot write B-spline to SVG' } });
    const notice = hostEl.querySelector<HTMLElement>('[data-ref="sheet-notice"]')!;
    expect(notice.textContent).toBe('Cannot write B-spline to SVG');
    expect(notice.classList.contains('hidden')).toBe(false);
    sheetPane.show(sheetOf('a#0'));
    expect(notice.classList.contains('hidden')).toBe(true);
  });

  it('keeps the selection by the line an edit answers: the row at that line in the render that follows is the picked one', () => {
    const { mode, selectedOnSheet, rail } = mount();
    mode.render(A, drawing('-1'), []);
    mode.pickView('v1-1');
    // An edit is sent, and answers the line its statement is on afterwards; then its render comes, with ids of its own.
    const since = mode.renders;
    mode.keepSelection(7, since);
    expect(mode.picked?.id).toBe('v1-1');
    mode.render(A, drawing('-2'), []);
    expect(mode.picked?.id).toBe('v2-2');
    expect(selectedOnSheet()).toEqual(['v2-2']);
    expect(rail.setSelected).toHaveBeenLastCalledWith('v2-2');
    // Once: the render after picks nothing by that line again.
    mode.pickView('v1-2');
    mode.render(A, drawing('-3'), []);
    expect(mode.picked?.id).toBe('v1-3');
  });

  it('keeps the selection at once when the edit\'s render came before its answer, and shows the row\'s sheet', () => {
    const { mode, shown, selectedOnSheet } = mount();
    mode.render(A, drawing('-1'), []);
    const since = mode.renders;
    mode.render(A, drawing('-2'), []);
    mode.keepSelection(10, since);
    // Line 10 is the view of the second sheet.
    expect(mode.picked?.id).toBe('v3-2');
    expect(shown.at(-1)!.key).toBe(`${A}#1`);
    expect(selectedOnSheet()).toEqual(['v3-2']);
    // A sheet's row is picked the same way: its sheet is the one shown, and no view is marked.
    mode.keepSelection(5, since);
    expect(mode.picked?.kind).toBe('sheet');
    expect(shown.at(-1)!.key).toBe(`${A}#0`);
    expect(selectedOnSheet()).toEqual([]);
  });

  it('a render with no drawing leaves the line waited for to the next good one, and a line no row has picks nothing', () => {
    const { mode } = mount();
    mode.render(A, drawing('-1'), []);
    mode.pickView('v1-1');
    mode.keepSelection(7, mode.renders);
    mode.render(A, undefined, []);
    expect(mode.picked?.id).toBe('v1-1');
    mode.render(A, drawing('-2'), []);
    expect(mode.picked?.id).toBe('v2-2');
    mode.keepSelection(99, mode.renders);
    mode.render(A, drawing('-3'), []);
    expect(mode.picked?.id).toBe('v2-3');
  });

  it('tells the page what the edits read: the rows, the sheet shown and its views, a part\'s file, and every change', () => {
    const { mode, changed } = mount();
    expect(mode.rows).toEqual([]);
    expect(mode.sheetRow).toBeNull();
    const result = [{ id: 'p', type: 'part', name: 'Bracket', sourceLocation: { filePath: '/ws/bracket.part.js', line: 7, column: 24 } }];
    mode.render(A, drawing(), result as never);
    expect(changed).toHaveBeenCalled();
    expect(mode.absPath).toBe(A);
    expect(mode.rows.map(row => row.id)).toEqual(['s1', 'v1', 'v2', 's2', 'v3']);
    expect(mode.sheetRow?.id).toBe('s1');
    expect(mode.sheetViews.map(row => row.id)).toEqual(['v1', 'v2']);
    expect(mode.row('v3')?.name).toBe('View 2');
    expect(mode.row('gone')).toBeNull();
    expect(mode.partFile('Bracket')).toBe('/ws/bracket.part.js');
    expect(mode.partFile('Plate')).toBeNull();
    changed.mockClear();
    mode.showSheet(1);
    expect(mode.sheetRow?.id).toBe('s2');
    expect(mode.sheetViews.map(row => row.id)).toEqual(['v3']);
    mode.pickView('v3');
    expect(changed).toHaveBeenCalledTimes(2);
    changed.mockClear();
    mode.leave();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(mode.absPath).toBeNull();
  });

  it('hands the pane the rows and the sheet\'s projection with each sheet', () => {
    const { mode, pane } = mount();
    const show = vi.spyOn(pane, 'show');
    const payload = drawing();
    (payload.rows[0] as { info?: unknown }).info = { format: 'A3', size: { width: 420, height: 297 }, orientation: 'landscape', standard: 'asme', projection: 'third' };
    mode.render(A, payload, []);
    expect(show.mock.calls.at(-1)![0]).toMatchObject({ key: `${A}#0`, rows: payload.rows, projection: 'third' });
  });
});

describe('DrawingMode: annotations', () => {
  /** The drawing with three dimensions on its first sheet, two of them dangling, and one on its second. */
  function dimensioned(dangling = true): DrawingPayload {
    const payload = drawing();
    const dimension = (id: string, sheet: number, view: string, line: number, broken: boolean) => ({
      id, kind: 'dimension', name: id, parentId: sheet === 0 ? 's1' : 's2', sheet, status: broken ? 'error' : 'ok', warnings: [],
      ...(broken ? { message: `'Plate' has no feature 'Boss'.` } : {}),
      sourceLocation: { filePath: A, line, column: 3 },
      dimension: { view, orientation: 'auto', labelAt: null, value: broken ? null : 80, modelUnit: 'mm', text: broken ? null : '80', dangling: broken, own: { orientation: false, labelAt: false } },
    });
    (payload.rows as unknown[]).splice(3, 0, dimension('Length', 0, 'v1', 12, false), dimension('Height', 0, 'v1', 13, dangling), dimension('Centres', 0, 'v2', 14, dangling));
    (payload.rows as unknown[]).push(dimension('Depth', 1, 'v3', 15, false));
    return payload;
  }

  it('the sheet says how many of its annotations dangle, and no longer once they are put right', () => {
    const { mode, notices } = mount();
    mode.render(A, dimensioned(), []);
    expect(notices.at(-1)!.text).toBe('2 dangling dimensions');
    expect(notices.at(-1)!.title).toContain(`Height: 'Plate' has no feature 'Boss'.`);
    expect(mode.sheetDangling.map(row => row.id)).toEqual(['Height', 'Centres']);
    // The other sheet has none.
    mode.showSheet(1);
    expect(notices.at(-1)).toBeNull();
    mode.showSheet(0);
    mode.render(A, dimensioned(false), []);
    expect(notices.at(-1)).toBeNull();
    expect(mode.sheetDangling).toEqual([]);
  });

  it('the count\'s press picks the first dangling row and shows its statement', () => {
    const { mode, rail, gotoSource } = mount();
    mode.render(A, dimensioned(), []);
    mode.pickDangling();
    expect(mode.picked?.id).toBe('Height');
    expect(rail.setSelected).toHaveBeenLastCalledWith('Height');
    expect(gotoSource).toHaveBeenLastCalledWith({ filePath: A, line: 13, column: 3 });
  });

  it('tells the references a row\'s statement is written with, as the render states them', () => {
    const { mode } = mount();
    mode.render(A, dimensioned(), [
      { id: 'Length', type: 'dimension', object: { references: ["front.feature('Body').startEdges(0)", "front.feature('Bore').internalFaces()", 7] } },
      { id: 'Finish', type: 'note', object: { text: 'RAMP', leader: "top.faces(face().planar())" } },
      { id: 'General', type: 'note', object: { text: 'DEBURR' } },
      { id: 'v1', type: 'view' },
    ] as never);
    expect(mode.statedReferences('Length')).toEqual(["front.feature('Body').startEdges(0)", "front.feature('Bore').internalFaces()"]);
    expect(mode.statedReferences('Finish')).toEqual(['top.faces(face().planar())']);
    expect(mode.statedReferences('General')).toEqual([]);
    expect(mode.statedReferences('v1')).toEqual([]);
    expect(mode.statedReferences('nowhere')).toEqual([]);
  });

  it('a dimension is picked as a view is, is no view of the sheet, and a row pointed at is lit on the sheet it is on', () => {
    const { mode, pane, rail } = mount();
    const lit = vi.spyOn(pane, 'setHighlighted');
    const selected = vi.spyOn(pane, 'setSelected');
    mode.render(A, dimensioned(), []);
    mode.pickView('Length');
    expect(mode.picked?.kind).toBe('dimension');
    expect(rail.setSelected).toHaveBeenLastCalledWith('Length');
    expect(selected).toHaveBeenLastCalledWith('Length');
    expect(mode.sheetViews.map(row => row.id)).toEqual(['v1', 'v2']);
    mode.hoverRow('Length');
    expect(lit).toHaveBeenLastCalledWith('Length');
    // A sheet's row lights nothing, nor does a row of a sheet that is not shown.
    mode.hoverRow('s1');
    expect(lit).toHaveBeenLastCalledWith(null);
    mode.hoverRow('Depth');
    expect(lit).toHaveBeenLastCalledWith(null);
    mode.hoverRow('v2');
    expect(lit).toHaveBeenLastCalledWith('v2');
    mode.hoverRow(null);
    expect(lit).toHaveBeenLastCalledWith(null);
  });
});
