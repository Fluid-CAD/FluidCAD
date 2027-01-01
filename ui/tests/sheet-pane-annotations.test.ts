// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DrawingRow, Sheet } from '../src/interactive/sheet-view/drawing-payload';
import { SheetPane, type SheetPaneEvents, type SheetPaneSheet } from '../src/interactive/sheet-view/sheet-pane';
import type { SheetHit } from '../src/interactive/sheet-view/sheet-picking';

// The sheet pane under the annotation tools: the pick tool below the views,
// a dimension's value and a note dragged, a dangling annotation's ghost.
// An A3 sheet in a pane of 1000 × 700 pixels, one view at (100, 150), 1:1.

const FILE = '/ws/a.drawing.js';
const STYLE = {
  standard: 'iso', widths: { wide: 0.5, narrow: 0.25 }, color: '#000000', dashes: {}, text: { font: 'Liberation Sans', height: 3.5 }, projection: 'first',
  dimension: { textHeight: 3.5, arrowLength: 3, arrowWidth: 0.8, extensionGap: 1, extensionOvershoot: 2, textGap: 1, offset: 10, spacing: 8, text: 'aligned', decimalSeparator: ',', centerlineOvershoot: 3, centerMarkSize: 1.5, leaderLanding: 4 },
};
const edge = (index: number) => ({ body: 0, sub: { type: 'edge', index } });
const ENTITIES = [
  { layer: 'sharp', curve: { kind: 'line', a: { x: 0, y: 0 }, b: { x: 60, y: 0 } }, sources: [edge(1)] },
  { layer: 'sharp', curve: { kind: 'circle', center: { x: 30, y: 20 }, radius: 8 }, sources: [edge(2)] },
];
const own = { orientation: false, labelAt: true, precision: false, prefix: false, suffix: false };

function sheet(): SheetPaneSheet {
  const view = {
    id: 'front', view: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 0, 1], normal: [0, -1, 0] },
    drawing: { unit: 'mm', entities: ENTITIES, bounds: { min: { x: 0, y: 0 }, max: { x: 60, y: 30 } }, warnings: [] },
    at: { x: 100, y: 150 }, scale: { paper: 1, model: 1 },
  };
  const entity = (place: number, d: string) => `<path data-entity="${place}" data-layer="sharp" data-sources="0:edge:${place + 1}" stroke-width="0.5" d="${d}"/>`;
  // The length of the underside, its dimension line 20 below it: what the page writes for it.
  const dimension = '<path data-source="length" stroke-width="0.25" d="M 100 167 L 160 167"/>'
    + '<path data-source="length" data-text="60" fill="#000000" stroke="none" d="M 128 163 L 132 163 L 132 166 Z"/>';
  const note = '<path data-source="general" stroke-width="0.25" d="M 40 250 L 60 240"/>'
    + '<path data-source="general" data-text="DEBURR" fill="#000000" stroke="none" d="M 30 267 L 50 267 L 50 263 Z"/>';
  const row = (id: string, kind: string, line: number, more: Record<string, unknown>): DrawingRow =>
    ({ id, kind, name: id, parentId: 's', sheet: 0, status: 'ok', warnings: [], sourceLocation: { filePath: FILE, line, column: 3 }, ...more } as unknown as DrawingRow);
  return {
    key: 'a#0',
    sheet: { name: 'Sheet 1', size: { width: 420, height: 297 }, views: [view], style: STYLE } as unknown as Sheet,
    page: { svg: `<svg viewBox="0 0 420 297"><g data-sheet-layer="dimensions" fill="none" stroke="#000000">${dimension}${note}</g>`
      + `<g class="view" data-view="front"><g stroke="#000">${entity(0, 'M 100 147 L 160 147')}${entity(1, 'M 138 127 A 8 8 0 1 0 122 127 A 8 8 0 1 0 138 127 Z')}</g></g></svg>` },
    rows: [
      row('front', 'view', 6, { properties: { model: 'Block', parent: null, aligned: false, configuration: 'Default' } }),
      row('length', 'dimension', 9, { dimension: {
        kind: 'linear', view: 'front', orientation: 'aligned', labelAt: [0, -20], value: 60, modelUnit: 'mm', text: '60', precision: 2, prefix: '', suffix: '', supplement: false, dangling: false, own,
        frame: { type: 'span', from: [100, 150], to: [160, 150], toAnchor: [160, 150], arrows: 'both' },
      } }),
      row('general', 'note', 12, { note: { view: null, text: 'DEBURR', at: [30, 30], leader: false, dangling: false, own: { at: true } } }),
      row('gone', 'dimension', 10, {
        status: 'error', message: "'Block' has no feature 'Bore'.",
        dimension: { kind: 'diameter', view: 'front', orientation: null, labelAt: null, frame: null, value: null, modelUnit: null, text: null, precision: 2, prefix: '', suffix: '', supplement: false, dangling: true, own },
        ghost: [
          { kind: 'curve', layer: 'dimensions', width: 'narrow', curve: { kind: 'line', a: { x: 130, y: 170 }, b: { x: 150, y: 190 } }, source: 'old-id' },
          { kind: 'fill', layer: 'dimensions', outline: [{ x: 130, y: 170 }, { x: 133, y: 171 }, { x: 131, y: 173 }], source: 'old-id' },
          { kind: 'text', layer: 'dimensions', text: 'Ø16', at: { x: 152, y: 192 }, height: 3.5, align: 'center', valign: 'baseline', rotation: Math.PI / 4, source: 'old-id' },
        ],
      }),
    ],
    projection: 'first',
  };
}

function mount(events: Partial<SheetPaneEvents> = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  host.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 700, width: 1000, height: 700, x: 0, y: 0, toJSON: () => ({}) });
  const spies = { onPick: vi.fn(), onPickMove: vi.fn(), onPickClick: vi.fn(), onToolCancel: vi.fn(), onToolNext: vi.fn(), onLabelMove: vi.fn(), onNoteMove: vi.fn(), onMove: vi.fn(), onHover: vi.fn() };
  const pane = new SheetPane(host, { ...spies, ...events });
  pane.show(sheet());
  const svg = host.querySelector<SVGSVGElement>('svg[data-ref="svg"]')!;
  const zero = pane.toPaper(0, 0)!;
  const pxPerMm = 100 / (pane.toPaper(100, 0)!.x - zero.x);
  const client = (x: number, y: number) => ({ clientX: (x - zero.x) * pxPerMm, clientY: (zero.y - y) * pxPerMm });
  const pointer = (type: string, at: { clientX: number; clientY: number }, target: Element = svg, init: { altKey?: boolean; buttons?: number } = {}) => {
    const event = new MouseEvent(type, { bubbles: true, ...at, button: 0, buttons: init.buttons ?? 0, altKey: init.altKey ?? false });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    target.dispatchEvent(event);
  };
  const click = (x: number, y: number, init: { altKey?: boolean } = {}) => {
    pointer('pointerdown', client(x, y), svg, init);
    pointer('pointerup', client(x, y), svg, init);
  };
  const key = (name: string) => {
    const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
    host.dispatchEvent(event);
    return event;
  };
  const entity = (place: number) => host.querySelector<SVGElement>(`[data-ref="sheet-page"] [data-entity="${place}"]`)!;
  const preview = () => host.querySelector<SVGGElement>('[data-ref="sheet-preview"]')!;
  const drawn = (id: string) => [...host.querySelectorAll<SVGElement>(`[data-ref="sheet-page"] [data-source="${id}"]`)];
  const hitOf = (id: string, text = false) => [...host.querySelectorAll<SVGElement>(`.sheet-annotation-hit[data-id="${id}"]`)].find(el => el.hasAttribute('data-filled') === text)!;
  const hint = () => host.querySelector<HTMLElement>('[data-ref="sheet-hint"]')!;
  return { host, pane, svg, client, pointer, click, key, entity, preview, drawn, hitOf, hint, pxPerMm, ...spies };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('SheetPane: the pick tool', () => {
  it('arms with what it waits for, and gives the clicks back when it is put down', () => {
    const { pane, hint, host } = mount();
    pane.armPick({ hint: 'Dimension: click an edge' });
    expect(pane.armed).toBe('pick');
    expect(hint().textContent).toBe('Dimension: click an edge');
    expect(host.classList.contains('sheet-tool-armed')).toBe(true);
    pane.setPickHint('Click on the sheet to place the dimension');
    expect(hint().textContent).toBe('Click on the sheet to place the dimension');
    pane.disarm();
    expect(pane.armed).toBeNull();
    expect(hint().classList.contains('hidden')).toBe(true);
  });

  it('lights the curve of a view under the pointer, below the view\'s frame, and tells of it', () => {
    const { pane, pointer, client, entity, onPickMove, host } = mount();
    pane.armPick({ hint: 'pick' });
    // Over the view's frame, as the pointer always is inside a view.
    pointer('pointermove', client(120, 150.5), host.querySelector('.sheet-view-frame')!);
    expect(entity(0).getAttribute('data-pick')).toBe('hover');
    expect(entity(1).hasAttribute('data-pick')).toBe(false);
    const [hit, cursor, options] = onPickMove.mock.calls.at(-1) as [SheetHit, { x: number; y: number }, { snap: boolean }];
    expect(hit).toMatchObject({ viewId: 'front', entity: 0, sources: [edge(1)] });
    expect(cursor.x).toBeCloseTo(120, 6);
    expect(options).toEqual({ snap: true });
    // No row is lit meanwhile: the tool lights curves.
    expect(host.querySelector('.sheet-view-frame')!.hasAttribute('data-hover')).toBe(false);
    pointer('pointermove', client(120, 210));
    expect(entity(0).hasAttribute('data-pick')).toBe(false);
    expect(onPickMove.mock.calls.at(-1)![0]).toBeNull();
  });

  it('marks the point of a curve the pointer is on, and the centre of a circle it has left', () => {
    const { pane, pointer, client, preview, onPickMove } = mount();
    pane.armPick({ hint: 'pick' });
    pointer('pointermove', client(159.6, 150));
    const mark = preview().querySelector('.sheet-snap-point')!;
    expect(mark.getAttribute('data-snap')).toBe('end');
    expect(Number(mark.getAttribute('cx'))).toBe(160);
    expect(Number(mark.getAttribute('cy'))).toBe(297 - 150);
    expect((onPickMove.mock.calls.at(-1)![0] as SheetHit).snap).toMatchObject({ kind: 'end', point: [60, 0] });
    // The rim, then its centre.
    pointer('pointermove', client(138, 170));
    expect(preview().querySelector('.sheet-snap-point')).toBeNull();
    pointer('pointermove', client(130.3, 170));
    expect(preview().querySelector('.sheet-snap-point')!.getAttribute('data-snap')).toBe('center');
    expect((onPickMove.mock.calls.at(-1)![0] as SheetHit)).toMatchObject({ entity: 1, snap: { kind: 'center', point: [30, 20] } });
  });

  it('tells of a click on a curve and of one on the paper, and never picks a row', () => {
    const { pane, click, onPickClick, onPick } = mount();
    pane.armPick({ hint: 'pick' });
    click(120, 150);
    expect(onPickClick.mock.calls[0][0]).toMatchObject({ entity: 0 });
    expect(onPickClick.mock.calls[0][2]).toMatchObject({ snap: true });
    expect(onPickClick.mock.calls[0][2].clientX).toBeGreaterThan(0);
    click(200, 60, { altKey: true });
    expect(onPickClick.mock.calls[1][0]).toBeNull();
    expect(onPickClick.mock.calls[1][1].x).toBeCloseTo(200, 6);
    expect(onPickClick.mock.calls[1][2]).toMatchObject({ snap: false });
    expect(onPick).not.toHaveBeenCalled();
  });

  it('keeps what was taken lit, and draws what the tool is making', () => {
    const { pane, pointer, client, entity, preview } = mount();
    pane.armPick({ hint: 'pick' });
    pointer('pointermove', client(120, 150));
    const taken: SheetHit = { viewId: 'front', view: 0, entity: 1, layer: 'sharp', sources: [edge(2)] as SheetHit['sources'], curve: ENTITIES[1].curve as SheetHit['curve'] };
    pane.setPicked([taken]);
    expect(entity(1).getAttribute('data-pick')).toBe('picked');
    expect(entity(0).getAttribute('data-pick')).toBe('hover');
    pane.setPreview([{ kind: 'line', a: [100, 130], b: [160, 130] }, { kind: 'text', text: '60', at: [130, 131], height: 3.5, rotation: 0, align: 'center', valign: 'baseline' }]);
    expect(preview().querySelectorAll('.sheet-preview')).toHaveLength(2);
    expect(preview().querySelector('text')!.textContent).toBe('60');
    // A render: the curves are new, and nothing of the old ones is kept.
    pane.show(sheet());
    expect(pane.armed).toBe('pick');
    expect(preview().children).toHaveLength(0);
    expect(entity(1).hasAttribute('data-pick')).toBe(false);
    pane.disarm();
    expect(preview().children).toHaveLength(0);
  });

  it('hands Escape and Tab to whoever armed it', () => {
    const { pane, key, onToolCancel, onToolNext } = mount();
    key('Tab');
    expect(onToolNext).not.toHaveBeenCalled();
    pane.armPick({ hint: 'pick' });
    expect(key('Tab').defaultPrevented).toBe(true);
    expect(onToolNext).toHaveBeenCalledTimes(1);
    key('Escape');
    expect(onToolCancel).toHaveBeenCalledTimes(1);
  });

  it('answers where a view lies on the paper, and how the sheet draws its dimensions', () => {
    const { pane } = mount();
    expect(pane.placement('front')).toEqual({ at: { x: 100, y: 150 }, factor: 1 });
    expect(pane.placement('nowhere')).toBeNull();
    expect(pane.dimensionStyle).toMatchObject({ textHeight: 3.5, decimalSeparator: ',' });
    pane.show({ ...sheet(), sheet: { ...sheet().sheet, style: undefined } as Sheet });
    expect(pane.dimensionStyle.textHeight).toBeGreaterThan(0);
  });

  it('says what the tool waits for under a banner that lies over the pane\'s top', () => {
    const { pane, hint } = mount();
    pane.setClearTop(84);
    expect(hint().style.top).toBe('92px');
    pane.setClearTop(0);
    expect(hint().style.top).toBe('');
  });
});

describe('SheetPane: a dimension\'s value and a note, dragged', () => {
  it('moves the value in the dimension\'s own frame, drawn anew as it goes, and writes once on the drop', () => {
    const { pointer, client, hitOf, drawn, preview, onLabelMove, onPick, host } = mount();
    // The value's text is 2.75 above its line, which is 20 under the span: taken there, and moved 12.3 right and 9.6 down.
    pointer('pointerdown', client(130, 132.75), hitOf('length', true));
    pointer('pointermove', client(136, 128), undefined, { buttons: 1 });
    pointer('pointermove', client(142.3, 123.15), undefined, { buttons: 1 });
    expect(host.classList.contains('sheet-dragging')).toBe(true);
    expect(drawn('length').every(el => el.getAttribute('data-dragged') === '')).toBe(true);
    const moved = preview().querySelector('text')!;
    expect(moved.textContent).toBe('60');
    // To whole millimetres of the frame: 12 along, 30 under the span.
    expect(Number(moved.getAttribute('x'))).toBe(142);
    expect(onLabelMove).not.toHaveBeenCalled();
    pointer('pointerup', client(142.3, 123.15));
    expect(onLabelMove).toHaveBeenCalledTimes(1);
    expect(onLabelMove).toHaveBeenCalledWith('length', [12, -30]);
    expect(onPick).toHaveBeenCalledWith('length');
    // It stays where it was dropped until the render draws it there.
    expect(preview().querySelector('text')).not.toBeNull();
    expect(host.classList.contains('sheet-dragging')).toBe(false);
  });

  it('lands off the whole millimetres with Alt, and writes nothing for a value put back', () => {
    const { pointer, client, hitOf, onLabelMove, preview, drawn } = mount();
    pointer('pointerdown', client(130, 132.75), hitOf('length', true));
    pointer('pointermove', client(142.3, 123.15), undefined, { buttons: 1, altKey: true });
    pointer('pointerup', client(142.3, 123.15), undefined, { altKey: true });
    expect(onLabelMove).toHaveBeenCalledWith('length', [12.3, -29.6]);
    onLabelMove.mockClear();
    pointer('pointerdown', client(130, 132.75), hitOf('length', true));
    pointer('pointermove', client(140, 125), undefined, { buttons: 1 });
    pointer('pointermove', client(130.2, 132.9), undefined, { buttons: 1 });
    pointer('pointerup', client(130.2, 132.9));
    expect(onLabelMove).not.toHaveBeenCalled();
    expect(preview().children).toHaveLength(0);
    expect(drawn('length').some(el => el.hasAttribute('data-dragged'))).toBe(false);
  });

  it('calls the drag off with Escape, and puts a refused move back', () => {
    const { pane, pointer, client, hitOf, key, onLabelMove, preview, drawn } = mount();
    pointer('pointerdown', client(130, 132.75), hitOf('length', true));
    pointer('pointermove', client(142, 123), undefined, { buttons: 1 });
    key('Escape');
    pointer('pointerup', client(142, 123));
    expect(onLabelMove).not.toHaveBeenCalled();
    expect(preview().children).toHaveLength(0);
    pointer('pointerdown', client(130, 132.75), hitOf('length', true));
    pointer('pointermove', client(142, 123), undefined, { buttons: 1 });
    pointer('pointerup', client(142, 123));
    expect(preview().children.length).toBeGreaterThan(0);
    pane.resetPreview();
    expect(preview().children).toHaveLength(0);
    expect(drawn('length').some(el => el.hasAttribute('data-dragged'))).toBe(false);
  });

  it('moves a note by its text to whole millimetres of the paper', () => {
    const { pointer, client, hitOf, drawn, onNoteMove, onLabelMove } = mount();
    pointer('pointerdown', client(40, 32), hitOf('general', true));
    pointer('pointermove', client(50, 40), undefined, { buttons: 1 });
    pointer('pointermove', client(65.4, 51.8), undefined, { buttons: 1 });
    const [leader, text] = drawn('general');
    // The text goes with the pointer; its leader waits, dimmed, for the render.
    expect(text.getAttribute('transform')).toBe('translate(25 -20)');
    expect(text.getAttribute('data-dragged')).toBe('moved');
    expect(leader.hasAttribute('transform')).toBe(false);
    expect(leader.getAttribute('data-dragged')).toBe('');
    pointer('pointerup', client(65.4, 51.8));
    expect(onNoteMove).toHaveBeenCalledWith('general', [55, 50]);
    expect(onLabelMove).not.toHaveBeenCalled();
  });

  it('drags nothing while a tool has the pane', () => {
    const { pane, pointer, client, hitOf, onLabelMove, drawn } = mount();
    pane.armPick({ hint: 'pick' });
    pointer('pointerdown', client(130, 132.75), hitOf('length', true));
    pointer('pointermove', client(142, 123), undefined, { buttons: 1 });
    pointer('pointerup', client(142, 123));
    expect(onLabelMove).not.toHaveBeenCalled();
    expect(drawn('length').some(el => el.hasAttribute('data-dragged'))).toBe(false);
  });
});

describe('SheetPane: a dangling annotation\'s ghost', () => {
  it('draws what the row last drew, which takes the pointer for the row', () => {
    const { host, pointer, client, onPick, pane } = mount();
    const ghost = [...host.querySelectorAll<SVGElement>('.sheet-annotation-ghost')];
    expect(ghost.map(el => el.getAttribute('data-shape'))).toEqual(['line', 'fill', 'text']);
    expect(ghost.every(el => el.getAttribute('data-region') === 'annotation' && el.getAttribute('data-id') === 'gone')).toBe(true);
    expect(ghost[0].getAttribute('d')).toBe('M 130 127 L 150 107');
    expect(ghost[2].textContent).toBe('Ø16');
    pointer('pointerdown', client(140, 180), ghost[0]);
    pointer('pointerup', client(140, 180), ghost[0]);
    expect(onPick).toHaveBeenCalledWith('gone');
    pane.setSelected('gone');
    expect(ghost.every(el => el.isConnected && el.hasAttribute('data-selected'))).toBe(true);
  });

  it('draws none for a row the engine remembers nothing of, nor for one of another sheet', () => {
    const { pane, host } = mount();
    const fresh = sheet();
    fresh.rows = fresh.rows!.map(row => (row.id === 'gone' ? { ...row, ghost: undefined } : row));
    pane.show(fresh);
    expect(host.querySelectorAll('.sheet-annotation-ghost')).toHaveLength(0);
    const elsewhere = sheet();
    elsewhere.rows = elsewhere.rows!.map(row => (row.id === 'gone' ? { ...row, sheet: 1 } : row));
    pane.show(elsewhere);
    expect(host.querySelectorAll('.sheet-annotation-ghost')).toHaveLength(0);
  });
});
