// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DrawingRow, Sheet } from '../src/interactive/sheet-view/drawing-payload';
import { SheetPane, type SheetPaneEvents, type SheetPaneSheet } from '../src/interactive/sheet-view/sheet-pane';
import { ViewGhost } from '../src/interactive/sheet-view/view-drag';

// The sheet pane with a section and a detail on it: what the pointer finds
// of them on their parents, and what dragging each writes. An A3 sheet in a
// pane of 1000 × 700 pixels: a front view at (170, 210), a section of it
// through x = 20 to its left at (120, 210), and a detail of the section
// about (0, 8) drawn twice as large at (330, 150).

type Properties = NonNullable<DrawingRow['properties']>;
type SheetView = Sheet['views'][number];
const OWN: Properties['own'] = { at: false, scale: false, hiddenLines: false, tangentEdges: false, centerlines: false, rotate: false, configuration: false, aligned: false };

function viewOf(id: string, frame: string, at: [number, number], bounds: [number, number, number, number], scale = 1): SheetView {
  return {
    id, view: { origin: [0, 0, 0], ...ViewGhost.namedFrame(frame)! },
    drawing: { unit: 'mm', entities: [], bounds: { min: { x: bounds[0], y: bounds[1] }, max: { x: bounds[2], y: bounds[3] } } },
    at: { x: at[0], y: at[1] }, scale: { paper: scale, model: 1 },
  } as unknown as SheetView;
}

function rowOf(id: string, kind: DrawingRow['kind'], line: number, properties: Partial<Properties>, more: Partial<DrawingRow> = {}): DrawingRow {
  return {
    id, kind, name: id, parentId: 's', sheet: 0, status: 'ok', warnings: [], sourceLocation: { filePath: '/ws/a.drawing.js', line, column: 3 },
    properties: {
      model: 'Block', orientation: 'front', side: null, parent: null, aligned: false, at: null, scale: [1, 1], hiddenLines: true, tangentEdges: 'solid', centerlines: true,
      rotate: 0, configuration: 'Default', configurations: ['Default'], own: OWN, ...properties,
    },
    ...more,
  } as DrawingRow;
}

function sheet(through: 'one' | 'two' = 'one'): SheetPaneSheet {
  const views = [
    viewOf('front', 'front', [170, 210], [0, 0, 100, 30]),
    viewOf('a', 'right', [120, 210], [-30, 0, 30, 30]),
    viewOf('b', 'right', [330, 134], [-12, -4, 12, 20], 2),
  ];
  // What the written page draws for the two: the hatch and the label on the view itself, the line, the circle and the letters on its parent.
  const furniture = '<g data-sheet-layer="hatch"><path data-source="a" data-hatch="45 3" stroke-width="0.25" d="M 95 87 L 100 82"/><path data-source="b" data-hatch="45 3" stroke-width="0.25" d="M 320 150 L 330 140"/></g>'
    + '<g data-sheet-layer="section-lines">'
    + '<path data-source="a" stroke-width="0.25" d="M 190 95 L 190 49"/>'
    + '<path data-source="a" data-text="A" fill="#000000" stroke="none" d="M 205 97 L 204 96 Z"/>'
    + '<path data-source="a" data-text="A–A" fill="#000000" stroke="none" d="M 117 97 L 116 95 Z"/>'
    + '<circle data-source="b" stroke-width="0.25" cx="120" cy="79" r="12"/>'
    + '<circle data-source="b" stroke-width="0.25" cx="330" cy="147" r="24"/>'
    + '</g>';
  const line = through === 'one'
    ? { through: [{ kind: 'reference', reference: "feature('Bore').internalFaces()" }], direction: 'vertical', line: { model: [[20, -8], [20, 38]], paper: [[190, 202], [190, 248]] } }
    : { through: [{ kind: 'reference', reference: "feature('Bore').internalFaces()" }, { kind: 'point', at: [20, 38] }], direction: null, line: { model: [[20, -8], [20, 38]], paper: [[190, 202], [190, 248]] } };
  return {
    key: 'a#0',
    sheet: { name: 'Sheet 1', size: { width: 420, height: 297 }, views } as unknown as Sheet,
    page: { svg: `<svg viewBox="0 0 420 297">${views.map(view => `<g class="view" data-view="${view.id}"><g stroke="#000"><path d="M 0 0 L 1 1"/></g></g>`).join('')}${furniture}</svg>` },
    rows: [
      rowOf('front', 'view', 10, { at: [170, 210], own: { ...OWN, at: true } }),
      rowOf('a', 'section-view', 13, { parent: 'front', aligned: true, at: [120, 210], hiddenLines: false }, {
        section: { parent: 'front', label: 'A', ownLabel: false, flip: false, sight: [-1, 0], hatch: { angle: 45, spacing: 3 }, ownHatch: false, ...line } as DrawingRow['section'],
      }),
      rowOf('b', 'detail-view', 17, { parent: 'a', at: [330, 134], scale: [2, 1], own: { ...OWN, at: true } }, {
        detail: {
          parent: 'a', label: 'B', ownLabel: false, center: { kind: 'point', at: [0, 8] }, radius: 12,
          circle: { model: { center: [0, 8], radius: 12 }, paper: { center: [120, 218], radius: 12 }, boundary: { center: [330, 150], radius: 24 } },
        },
      }),
    ],
    projection: 'first',
  };
}

function mount(shown: SheetPaneSheet = sheet(), events: Partial<SheetPaneEvents> = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  host.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 700, width: 1000, height: 700, x: 0, y: 0, toJSON: () => ({}) });
  const spies = { onPick: vi.fn(), onHover: vi.fn(), onMove: vi.fn(), onCutMove: vi.fn(), onCircleMove: vi.fn() };
  const pane = new SheetPane(host, { ...spies, ...events });
  pane.show(shown);
  const svg = host.querySelector<SVGSVGElement>('svg[data-ref="svg"]')!;
  const zero = pane.toPaper(0, 0)!;
  const pxPerMm = 100 / (pane.toPaper(100, 0)!.x - zero.x);
  const client = (x: number, y: number) => ({ clientX: (x - zero.x) * pxPerMm, clientY: (zero.y - y) * pxPerMm });
  const pointer = (type: string, at: { clientX: number; clientY: number }, target: Element = svg, init: { altKey?: boolean; buttons?: number } = {}) => {
    const event = new MouseEvent(type, { bubbles: true, ...at, button: 0, buttons: init.buttons ?? 0, altKey: init.altKey ?? false });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    target.dispatchEvent(event);
  };
  const one = (selector: string) => host.querySelector<SVGElement>(selector)!;
  /** Press on an element at a point of the paper, and move to others; the press is left down. */
  const drag = (target: Element, from: [number, number], ...to: [number, number][]) => {
    pointer('pointerdown', client(...from), target);
    for (const point of to) {
      pointer('pointermove', client(...point), svg, { buttons: 1 });
    }
  };
  const preview = () => [...host.querySelectorAll('[data-ref="sheet-preview"] .sheet-preview')].map(el => el.getAttribute('d') ?? `${el.getAttribute('cx')} ${el.getAttribute('cy')} r${el.getAttribute('r')}`);
  const drawnOf = (id: string) => [...host.querySelectorAll(`[data-ref="sheet-page"] [data-source="${id}"]`)];
  return { host, pane, svg, client, pointer, one, drag, preview, drawnOf, ...spies };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('SheetPane: a section and a detail pointed at', () => {
  it('the cutting line and the circle take the pointer for their view, where the parent shows them', () => {
    const { one, pointer, client, onHover, onPick, host } = mount();
    const line = one('.sheet-cut-hit[data-id="a"]');
    pointer('pointermove', client(190, 230), line);
    expect(onHover).toHaveBeenLastCalledWith('a');
    // Lit: the view's frame, what the page draws for it on both views, and the mark on its line.
    expect(one('.sheet-view-frame[data-id="a"]').hasAttribute('data-hover')).toBe(true);
    expect([...host.querySelectorAll('[data-ref="sheet-page"] [data-source="a"][data-hover]')]).toHaveLength(4);
    expect(one('.sheet-handle[data-id="a"]').hasAttribute('data-hover')).toBe(true);
    expect(one('.sheet-handle[data-id="b"]').hasAttribute('data-hover')).toBe(false);
    pointer('pointerdown', client(190, 230), line);
    pointer('pointerup', client(190, 230), line);
    expect(onPick).toHaveBeenLastCalledWith('a');
    const circle = one('.sheet-circle-hit[data-id="b"]');
    pointer('pointerdown', client(132, 218), circle);
    pointer('pointerup', client(132, 218), circle);
    expect(onPick).toHaveBeenLastCalledWith('b');
  });

  it('a row of the timeline pointed at lights the view and its line on the parent; the picked one shows its marks', () => {
    const { pane, one } = mount();
    pane.setHighlighted('a');
    expect(one('[data-ref="sheet-page"] path[data-source="a"][d="M 190 95 L 190 49"]').hasAttribute('data-hover')).toBe(true);
    pane.setHighlighted(null);
    pane.setSelected('b');
    expect(one('.sheet-handle[data-id="b"][data-handle="radius"]').hasAttribute('data-selected')).toBe(true);
    expect(one('.sheet-handle[data-id="a"]').hasAttribute('data-selected')).toBe(false);
  });

  it('tells a tool which view is under the pointer, and a view as a tool reads it', () => {
    const { pane } = mount();
    expect(pane.viewAt({ x: 200, y: 220 })).toBe('front');
    expect(pane.viewAt({ x: 120, y: 220 })).toBe('a');
    expect(pane.viewAt({ x: 20, y: 20 })).toBeNull();
    expect(pane.toolView('b')).toMatchObject({ id: 'b', at: { x: 330, y: 134 }, factor: 2, scale: [2, 1], box: { min: { x: 306, y: 126 }, max: { x: 354, y: 174 } } });
    expect(pane.toolView('gone')).toBeNull();
    expect(pane.projection).toBe('first');
  });
});

describe('SheetPane: a section and a detail dragged', () => {
  it('a section slides along its line of sight; its hatch and label go with it, its cutting line stays on the parent', () => {
    const { drag, one, pointer, client, onMove } = mount();
    drag(one('.sheet-view-frame[data-id="a"]'), [120, 220], [110, 225], [99.6, 231]);
    expect(one('g[data-view="a"]').getAttribute('transform')).toBe('translate(-20 0)');
    expect(one('[data-source="a"][data-hatch]').getAttribute('transform')).toBe('translate(-20 0)');
    expect(one('[data-source="a"][data-text="A–A"]').getAttribute('transform')).toBe('translate(-20 0)');
    expect(one('[data-source="a"][d="M 190 95 L 190 49"]').hasAttribute('transform')).toBe(false);
    expect(one('[data-source="a"][data-text="A"]').hasAttribute('transform')).toBe(false);
    expect(one('.sheet-cut-hit[data-id="a"]').hasAttribute('transform')).toBe(false);
    // The detail was placed: it stays. Its circle lies on the section, and goes with that.
    expect(one('g[data-view="b"]').hasAttribute('transform')).toBe(false);
    expect(one('circle[data-source="b"][cx="120"]').getAttribute('transform')).toBe('translate(-20 0)');
    expect(one('.sheet-circle-hit[data-id="b"]').getAttribute('transform')).toBe('translate(-20 0)');
    expect(one('circle[data-source="b"][cx="330"]').hasAttribute('transform')).toBe(false);
    pointer('pointerup', client(99.6, 231));
    expect(onMove).toHaveBeenCalledWith('a', [100, 210]);
  });

  it('the parent dragged takes the cutting line and the section along', () => {
    const { drag, one } = mount();
    drag(one('.sheet-view-frame[data-id="front"]'), [220, 220], [225, 225], [230, 227]);
    for (const selector of ['g[data-view="front"]', 'g[data-view="a"]', '[data-source="a"][d="M 190 95 L 190 49"]', '.sheet-cut-hit[data-id="a"]', '[data-source="a"][data-hatch]']) {
      expect(`${selector} ${one(selector).getAttribute('transform')}`).toBe(`${selector} translate(10 -7)`);
    }
  });

  it('a detail goes anywhere, and is placed by the centre of its circle', () => {
    const { drag, one, pointer, client, onMove } = mount();
    drag(one('.sheet-view-frame[data-id="b"]'), [330, 150], [320, 160], [310.3, 170.8]);
    expect(one('g[data-view="b"]').getAttribute('transform')).toBe('translate(-20 -21)');
    pointer('pointerup', client(310.3, 170.8));
    // The centre was at (330, 150), not the model's origin at (330, 134).
    expect(onMove).toHaveBeenCalledWith('b', [310, 171]);
  });

  it('the cutting line dragged: the line follows the pointer, the page\'s own is dimmed, and the drop writes its point as numbers', () => {
    const { drag, one, pointer, client, preview, drawnOf, onCutMove, onPick, host } = mount();
    drag(one('.sheet-cut-hit[data-id="a"]'), [190, 230], [195, 231], [200.4, 236]);
    expect(preview()).toEqual(['M 200 95 L 200 49']);
    expect(drawnOf('a').every(el => el.hasAttribute('data-dragged'))).toBe(true);
    // Nothing is cut while the pointer moves.
    expect(onCutMove).not.toHaveBeenCalled();
    expect(host.classList.contains('sheet-dragging')).toBe(true);
    pointer('pointerup', client(200.4, 236));
    expect(onPick).toHaveBeenCalledWith('a');
    // The reference stood for a point of the line: the middle of it as drawn, moved across.
    expect(onCutMove).toHaveBeenCalledWith('a', [[30, 15]]);
    // It stays where it was dropped until the render.
    expect(preview()).toEqual(['M 200 95 L 200 49']);
  });

  it('a drag that ends where it began writes nothing; Escape calls it off', () => {
    const { drag, one, pointer, client, preview, drawnOf, onCutMove, host } = mount();
    const line = one('.sheet-cut-hit[data-id="a"]');
    drag(line, [190, 230], [196, 230], [190.2, 240]);
    pointer('pointerup', client(190.2, 240));
    expect(onCutMove).not.toHaveBeenCalled();
    expect(preview()).toEqual([]);
    expect(drawnOf('a').some(el => el.hasAttribute('data-dragged'))).toBe(false);
    drag(line, [190, 230], [196, 230], [205, 230]);
    host.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(preview()).toEqual([]);
    pointer('pointerup', client(205, 230));
    expect(onCutMove).not.toHaveBeenCalled();
  });

  it('one end of a line given by two points moves alone, squared to the other, and Alt lets it lean', () => {
    const { drag, one, pointer, client, preview, onCutMove } = mount(sheet('two'));
    const end = one('.sheet-handle[data-region="cut-end:1"]');
    drag(end, [190, 248], [200, 255], [191.3, 260.2]);
    // Within a few degrees of upright over the other end: brought straight above it.
    expect(preview()).toEqual(['M 190 95 L 190 37']);
    pointer('pointerup', client(191.3, 260.2));
    expect(onCutMove).toHaveBeenCalledWith('a', [null, [20, 50]]);
    drag(end, [190, 248], [200, 255], [191.3, 260.2]);
    pointer('pointermove', client(191.3, 260.2), undefined, { buttons: 1, altKey: true });
    pointer('pointerup', client(191.3, 260.2), undefined, { altKey: true });
    expect(onCutMove).toHaveBeenLastCalledWith('a', [null, [21.3, 50.2]]);
  });

  it('a detail\'s circle is moved by its centre and resized by its rim, in the parent\'s own lengths', () => {
    const { drag, one, pointer, client, preview, onCircleMove } = mount();
    drag(one('.sheet-circle-hit[data-id="b"]'), [132, 218], [135, 216], [138.2, 213.9]);
    expect(preview()).toEqual(['126 83 r12']);
    pointer('pointerup', client(138.2, 213.9));
    expect(onCircleMove).toHaveBeenCalledWith('b', { center: [6, 4] });
    drag(one('.sheet-handle[data-region="detail-radius"]'), [128.5, 209.5], [130, 208], [120, 201.8]);
    expect(preview()).toEqual(['120 79 r16']);
    pointer('pointerup', client(120, 201.8));
    expect(onCircleMove).toHaveBeenLastCalledWith('b', { radius: 16 });
  });

  it('with a tool armed the line and the circle are not dragged', () => {
    const { pane, drag, one, pointer, client, preview, onCutMove, onCircleMove } = mount();
    pane.armPick({ hint: 'pick' });
    drag(one('.sheet-cut-hit[data-id="a"]'), [190, 230], [196, 230], [205, 230]);
    pointer('pointerup', client(205, 230));
    drag(one('.sheet-circle-hit[data-id="b"]'), [132, 218], [135, 216], [138, 214]);
    pointer('pointerup', client(138, 214));
    expect(onCutMove).not.toHaveBeenCalled();
    expect(onCircleMove).not.toHaveBeenCalled();
    expect(preview()).toEqual([]);
  });
});

describe('SheetPane: the pick tool\'s drag', () => {
  /** A pane with the pick tool armed, whose tool takes a dragged press or leaves it. */
  function armed(takes: boolean) {
    const events = { onPickDragStart: vi.fn(() => takes), onPickDragCancel: vi.fn(), onPickMove: vi.fn(), onPickClick: vi.fn() };
    const mounted = mount(sheet(), events);
    mounted.pane.armPick({ hint: 'pick', snaps: false });
    const near = (x: number, y: number) => ({ x: expect.closeTo(x, 6), y: expect.closeTo(y, 6) });
    return { ...mounted, ...events, near, viewBox: () => mounted.svg.getAttribute('viewBox') };
  }

  it('a press dragged with the tool armed is asked of the tool, and is its own from the press to the release', () => {
    const { drag, one, pointer, client, near, viewBox, host, onPickDragStart, onPickMove, onPickClick, onPickDragCancel, onMove, onPick } = armed(true);
    const fitted = viewBox();
    // On a view: the view is not dragged, and the sheet does not pan.
    drag(one('.sheet-view-frame[data-id="front"]'), [180, 215], [190, 220], [230, 236]);
    expect(onPickDragStart).toHaveBeenCalledTimes(1);
    expect(onPickDragStart).toHaveBeenCalledWith(null, near(180, 215), { snap: true });
    expect(onPickClick).not.toHaveBeenCalled();
    expect(onPickMove).toHaveBeenCalledTimes(2);
    expect(onPickMove).toHaveBeenLastCalledWith(null, near(230, 236), { snap: true });
    // Let go outside the pane: the press is still the tool's.
    pointer('pointerup', client(500, 400));
    expect(onPickClick).toHaveBeenCalledTimes(1);
    expect(onPickClick).toHaveBeenCalledWith(null, near(500, 400), expect.objectContaining({ snap: true }));
    expect(onPickDragCancel).not.toHaveBeenCalled();
    expect(onMove).not.toHaveBeenCalled();
    expect(onPick).not.toHaveBeenCalled();
    expect(viewBox()).toBe(fitted);
    expect(host.classList.contains('sheet-dragging')).toBe(false);
    expect(host.classList.contains('cursor-grabbing')).toBe(false);
  });

  it('it starts on the bare paper too, and with Alt held it lands on no whole millimetre', () => {
    const { svg, pointer, client, near, onPickDragStart, onPickClick } = armed(true);
    pointer('pointerdown', client(40, 40), svg);
    pointer('pointermove', client(60, 60), svg, { buttons: 1, altKey: true });
    expect(onPickDragStart).toHaveBeenCalledWith(null, near(40, 40), { snap: false });
    pointer('pointerup', client(80, 90), svg, { altKey: true });
    expect(onPickClick).toHaveBeenCalledWith(null, near(80, 90), expect.objectContaining({ snap: false }));
  });

  it('a press let go within the slop is a click, asked of nobody', () => {
    const { one, pointer, client, near, onPickDragStart, onPickClick } = armed(true);
    const frame = one('.sheet-view-frame[data-id="front"]');
    const at = client(180, 215);
    pointer('pointerdown', at, frame);
    pointer('pointermove', { clientX: at.clientX + 2, clientY: at.clientY + 2 }, frame, { buttons: 1 });
    pointer('pointerup', { clientX: at.clientX + 2, clientY: at.clientY + 2 }, frame);
    expect(onPickDragStart).not.toHaveBeenCalled();
    expect(onPickClick).toHaveBeenCalledTimes(1);
    // Where it was let go, two pixels from where it landed.
    const hair = 2 / (client(1, 0).clientX - client(0, 0).clientX);
    expect(onPickClick).toHaveBeenCalledWith(null, near(180 + hair, 215 - hair), expect.anything());
  });

  it('a press the tool does not take pans the sheet, as it did', () => {
    const { drag, one, pointer, client, viewBox, onPickDragStart, onPickClick, onPickMove, onMove } = armed(false);
    const fitted = viewBox();
    drag(one('.sheet-view-frame[data-id="front"]'), [180, 215], [190, 220], [230, 236]);
    pointer('pointerup', client(230, 236));
    expect(onPickDragStart).toHaveBeenCalledTimes(1);
    expect(onPickClick).not.toHaveBeenCalled();
    expect(onPickMove).not.toHaveBeenCalled();
    expect(onMove).not.toHaveBeenCalled();
    // The pan is drawn with the next frame.
    vi.advanceTimersByTime(50);
    expect(viewBox()).not.toBe(fitted);
  });

  it('Escape calls the drag off: the tool is told, stays armed, and the release is nothing', () => {
    const { pane, host, drag, one, pointer, client, onPickDragCancel, onPickClick, onPickMove } = armed(true);
    drag(one('.sheet-view-frame[data-id="front"]'), [180, 215], [190, 220], [230, 236]);
    host.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onPickDragCancel).toHaveBeenCalledTimes(1);
    expect(pane.armed).toBe('pick');
    pointer('pointermove', client(240, 240), undefined, { buttons: 1 });
    pointer('pointerup', client(240, 240));
    expect(onPickClick).not.toHaveBeenCalled();
    expect(onPickMove).toHaveBeenCalledTimes(2);
    // A tool put down mid-drag takes its drag with it.
    drag(one('.sheet-view-frame[data-id="front"]'), [180, 215], [190, 220]);
    pane.disarm();
    expect(onPickDragCancel).toHaveBeenCalledTimes(2);
    pointer('pointerup', client(190, 220));
    expect(onPickClick).not.toHaveBeenCalled();
  });
});
