// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DrawingRow, Sheet } from '../src/interactive/sheet-view/drawing-payload';
import { SheetPane, type SheetPaneEvents, type SheetPaneSheet } from '../src/interactive/sheet-view/sheet-pane';
import { ViewGhost } from '../src/interactive/sheet-view/view-drag';

// The sheet pane with the mouse and the keys: a view dragged and nudged, and
// the tools that place one. An A3 sheet in a pane of 1000 × 700 pixels.

type Properties = NonNullable<DrawingRow['properties']>;
type SheetView = Sheet['views'][number];
const BRACKET: [number, number][] = [[0, 60], [-20, 20], [0, 30]];

function viewOf(id: string, frame: { x: number[]; y: number[]; normal: number[] }, at: { x: number; y: number }): SheetView {
  const reach = (direction: number[]) => ViewGhost.reach(BRACKET, direction as [number, number, number])!;
  const [x, y] = [reach(frame.x), reach(frame.y)];
  return {
    id, view: { origin: [0, 0, 0], ...frame },
    drawing: { unit: 'mm', entities: [], bounds: { min: { x: x[0], y: y[0] }, max: { x: x[1], y: y[1] } } },
    at, scale: { paper: 1, model: 1 },
  } as unknown as SheetView;
}

function rowOf(id: string, line: number, properties: Partial<Properties>): DrawingRow {
  return {
    id, kind: properties.parent ? 'projected-view' : 'view', name: id, parentId: 's', sheet: 0, status: 'ok', warnings: [],
    sourceLocation: { filePath: '/ws/a.drawing.js', line, column: 3 },
    properties: {
      model: 'Bracket', orientation: 'front', side: null, parent: null, aligned: false, at: null, scale: [1, 1],
      hiddenLines: true, tangentEdges: 'solid', rotate: 0, configuration: 'Default', configurations: ['Default'],
      own: { at: false, scale: false, hiddenLines: false, tangentEdges: false, rotate: false, configuration: false, aligned: false },
      ...properties,
    },
  } as DrawingRow;
}

/** A front view at (100, 150), its top view under it and its side view beside it, lined up, and an isometric view at (300, 60). */
function sheet(): SheetPaneSheet {
  const front = ViewGhost.namedFrame('front')!;
  const views = [
    viewOf('front', front, { x: 100, y: 150 }),
    viewOf('top', ViewGhost.projectedFrame(front, 'below', 'first'), { x: 100, y: 110 }),
    viewOf('side', ViewGhost.projectedFrame(front, 'right', 'first'), { x: 220, y: 150 }),
    viewOf('iso', ViewGhost.namedFrame('iso')!, { x: 300, y: 60 }),
  ];
  const own = { at: false, scale: false, hiddenLines: false, tangentEdges: false, rotate: false, configuration: false, aligned: false };
  return {
    key: 'a#0',
    sheet: { name: 'Sheet 1', size: { width: 420, height: 297 }, views } as unknown as Sheet,
    page: { svg: `<svg viewBox="0 0 420 297">${views.map(view => `<g class="view" data-view="${view.id}"><g stroke="#000"><path d="M 0 0 L 1 1"/></g></g>`).join('')}</svg>` },
    rows: [
      rowOf('front', 6, { at: [100, 150], own: { ...own, at: true } }),
      rowOf('top', 7, { parent: 'front', side: 'below', aligned: true, at: [100, 110] }),
      rowOf('side', 8, { parent: 'front', side: 'right', aligned: true, at: [220, 150] }),
      rowOf('iso', 9, { orientation: 'iso', at: [300, 60], own: { ...own, at: true } }),
    ],
    projection: 'first',
  };
}

function mount(events: Partial<SheetPaneEvents> = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  host.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 700, width: 1000, height: 700, x: 0, y: 0, toJSON: () => ({}) });
  const spies = {
    onPick: vi.fn(), onMove: vi.fn(), onDelete: vi.fn(), onInsert: vi.fn(), onProject: vi.fn(), onToolCancel: vi.fn(),
  };
  const pane = new SheetPane(host, { ...spies, ...events });
  pane.show(sheet());
  const svg = host.querySelector<SVGSVGElement>('svg[data-ref="svg"]')!;
  // Where a point of the paper is in the window.
  const zero = pane.toPaper(0, 0)!;
  const pxPerMm = 100 / (pane.toPaper(100, 0)!.x - zero.x);
  const client = (x: number, y: number) => ({ clientX: (x - zero.x) * pxPerMm, clientY: (zero.y - y) * pxPerMm });
  const pointer = (type: string, at: { clientX: number; clientY: number }, target: Element = svg, init: { altKey?: boolean; buttons?: number } = {}) => {
    const event = new MouseEvent(type, { bubbles: true, ...at, button: 0, buttons: init.buttons ?? 0, altKey: init.altKey ?? false });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    target.dispatchEvent(event);
  };
  const frame = (id: string) => host.querySelector<SVGRectElement>(`.sheet-view-frame[data-id="${id}"]`)!;
  const group = (id: string) => host.querySelector<SVGGElement>(`g[data-view="${id}"]`)!;
  /** Press on a view's frame at a point of the paper, and move to others; the press is left down. */
  const drag = (id: string, from: [number, number], ...to: [number, number][]) => {
    pointer('pointerdown', client(...from), frame(id));
    for (const point of to) {
      pointer('pointermove', client(...point), svg, { buttons: 1 });
    }
  };
  const key = (name: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init });
    host.dispatchEvent(event);
    return event;
  };
  const guides = () => [...host.querySelectorAll('.sheet-snap-guide')].map(line => `${line.getAttribute('data-axis')}:${line.getAttribute(line.getAttribute('data-axis') === 'x' ? 'x1' : 'y1')}`);
  const ghost = () => host.querySelector<SVGRectElement>('.sheet-ghost');
  return { host, pane, svg, client, pointer, frame, group, drag, key, guides, ghost, pxPerMm, ...spies };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('SheetPane: the window and the paper', () => {
  it('toPaper gives paper millimetres from the bottom-left corner, Y up', () => {
    const { pane, client } = mount();
    const corner = client(0, 0);
    expect(pane.toPaper(corner.clientX, corner.clientY)!.x).toBeCloseTo(0, 9);
    expect(pane.toPaper(corner.clientX, corner.clientY)!.y).toBeCloseTo(0, 9);
    const top = client(420, 297);
    expect(pane.toPaper(top.clientX, top.clientY)!.x).toBeCloseTo(420, 9);
    expect(pane.toPaper(top.clientX, top.clientY)!.y).toBeCloseTo(297, 9);
    // Up the window is up the paper.
    expect(top.clientY).toBeLessThan(corner.clientY);
  });
});

describe('SheetPane: dragging a view', () => {
  it('moves the view and the views lined up with it where they stand, and writes once on the drop', () => {
    const { drag, pointer, client, group, frame, onMove, onPick } = mount();
    drag('front', [120, 160], [128, 163], [132.2, 154.1]);
    // 12.2 right, 5.9 down: to whole millimetres.
    for (const id of ['front', 'top', 'side']) {
      expect(group(id).getAttribute('transform')).toBe('translate(12 6)');
      expect(frame(id).getAttribute('transform')).toBe('translate(12 6)');
    }
    expect(group('iso').hasAttribute('transform')).toBe(false);
    // Nothing is asked of the server while the view moves.
    expect(onMove).not.toHaveBeenCalled();
    pointer('pointerup', client(132.2, 154.1));
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledWith('front', [112, 144]);
    // The view dragged is the one picked; the drop keeps the views where they landed until the render.
    expect(onPick).toHaveBeenCalledWith('front');
    expect(group('front').getAttribute('transform')).toBe('translate(12 6)');
  });

  it('a lined up projected view slides along the line to its parent only', () => {
    const { drag, pointer, client, group, onMove } = mount();
    drag('top', [120, 100], [150, 95], [170.4, 88.3]);
    expect(group('top').getAttribute('transform')).toBe('translate(0 12)');
    for (const id of ['front', 'side', 'iso']) {
      expect(group(id).hasAttribute('transform')).toBe(false);
    }
    pointer('pointerup', client(170.4, 88.3));
    // Its X is its parent's; its Y the whole millimetre.
    expect(onMove).toHaveBeenCalledWith('top', [100, 98]);
  });

  it('a free view is held level with another view\'s origin, with a guide, and Alt lets it go', () => {
    const { drag, pointer, client, guides, group, onMove } = mount();
    // The isometric view up to within a pixel or two of the front view's level (y 150).
    drag('iso', [300, 60], [300, 100], [310.3, 150.8]);
    expect(guides()).toEqual(['y:147']);
    expect(group('iso').getAttribute('transform')).toBe('translate(10 -90)');
    // Alt held: where the pointer is, no guide.
    pointer('pointermove', client(310.3, 150.8), undefined, { buttons: 1, altKey: true });
    expect(guides()).toEqual([]);
    expect(group('iso').getAttribute('transform')).toBe('translate(10.3 -90.8)');
    pointer('pointerup', client(310.3, 150.8));
    expect(onMove).toHaveBeenCalledWith('iso', [310, 150]);
    expect(guides()).toEqual([]);
  });

  it('a press that does not pass the slop is a click that picks, and empty paper pans', () => {
    const { pointer, client, frame, svg, onPick, onMove, group } = mount();
    pointer('pointerdown', client(120, 160), frame('front'));
    pointer('pointerup', client(120, 160), frame('front'));
    expect(onPick).toHaveBeenCalledWith('front');
    expect(onMove).not.toHaveBeenCalled();
    const before = svg.getAttribute('viewBox');
    const paper = svg.querySelector('[data-ref="sheet-paper"]')!;
    pointer('pointerdown', client(380, 250), paper);
    pointer('pointermove', client(360, 230), paper, { buttons: 1 });
    pointer('pointerup', client(360, 230), paper);
    expect(onMove).not.toHaveBeenCalled();
    expect(group('front').hasAttribute('transform')).toBe(false);
    vi.runAllTimers();
    expect(svg.getAttribute('viewBox')).not.toBe(before);
  });

  it('Escape calls the drag off: the views go back and nothing is written', () => {
    const { drag, pointer, client, key, group, onMove } = mount();
    drag('front', [120, 160], [140, 170]);
    expect(group('front').hasAttribute('transform')).toBe(true);
    key('Escape');
    expect(group('front').hasAttribute('transform')).toBe(false);
    expect(group('top').hasAttribute('transform')).toBe(false);
    pointer('pointermove', client(160, 180), undefined, { buttons: 1 });
    pointer('pointerup', client(160, 180));
    expect(onMove).not.toHaveBeenCalled();
  });

  it('a refused move is put back by resetPreview, and a new render draws the views where the page has them', () => {
    const { drag, pointer, client, group, pane, host } = mount();
    drag('front', [120, 160], [140, 170]);
    pointer('pointerup', client(140, 170));
    expect(group('front').hasAttribute('transform')).toBe(true);
    pane.resetPreview();
    expect(group('front').hasAttribute('transform')).toBe(false);
    drag('front', [120, 160], [140, 170]);
    pane.show(sheet());
    expect(host.querySelector('g[data-view="front"]')!.hasAttribute('transform')).toBe(false);
  });

  it('a view with no row to tell how it moves is not dragged: the press pans', () => {
    const { pane, pointer, client, frame, group, onMove, svg } = mount();
    pane.show({ ...sheet(), rows: undefined });
    const before = svg.getAttribute('viewBox');
    pointer('pointerdown', client(120, 160), frame('front'));
    pointer('pointermove', client(150, 180), svg, { buttons: 1 });
    pointer('pointerup', client(150, 180));
    expect(group('front').hasAttribute('transform')).toBe(false);
    expect(onMove).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(svg.getAttribute('viewBox')).not.toBe(before);
  });
});

describe('SheetPane: the keys', () => {
  it('the arrows nudge the selected view a millimetre, ten with Shift, written as one move once they rest', () => {
    const { pane, key, group, onMove } = mount();
    pane.setSelected('iso');
    expect(key('ArrowRight').defaultPrevented).toBe(true);
    key('ArrowRight');
    key('ArrowRight');
    key('ArrowUp', { shiftKey: true });
    // Drawn at once: three right, ten up.
    expect(group('iso').getAttribute('transform')).toBe('translate(3 -10)');
    expect(onMove).not.toHaveBeenCalled();
    vi.advanceTimersByTime(399);
    expect(onMove).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2);
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledWith('iso', [303, 70]);
  });

  it('a lined up view is nudged along its axis only, and a nudge across it writes nothing', () => {
    const { pane, key, group, onMove } = mount();
    pane.setSelected('side');
    key('ArrowUp');
    key('ArrowLeft');
    expect(group('side').getAttribute('transform')).toBe('translate(-1 0)');
    vi.runAllTimers();
    expect(onMove).toHaveBeenCalledWith('side', [219, 150]);
    onMove.mockClear();
    key('ArrowDown');
    vi.runAllTimers();
    expect(onMove).not.toHaveBeenCalled();
  });

  it('a nudge still waited on is written before the next render replaces the views', () => {
    const { pane, key, onMove } = mount();
    pane.setSelected('front');
    key('ArrowLeft');
    pane.show(sheet());
    expect(onMove).toHaveBeenCalledWith('front', [99, 150]);
    vi.runAllTimers();
    expect(onMove).toHaveBeenCalledTimes(1);
  });

  it('Delete and Backspace delete the selected view; with none selected the keys are not the pane\'s', () => {
    const { pane, key, onDelete } = mount();
    expect(key('Delete').defaultPrevented).toBe(false);
    expect(key('ArrowLeft').defaultPrevented).toBe(false);
    expect(onDelete).not.toHaveBeenCalled();
    pane.setSelected('top');
    expect(key('Delete').defaultPrevented).toBe(true);
    key('Backspace');
    expect(onDelete.mock.calls).toEqual([['top'], ['top']]);
    // With Ctrl or Cmd the key is someone else's (undo, the browser).
    expect(key('Backspace', { ctrlKey: true }).defaultPrevented).toBe(false);
  });

  it('Escape lets the selected view go', () => {
    const { pane, key, onPick } = mount();
    pane.setSelected('top');
    key('Escape');
    expect(onPick).toHaveBeenCalledWith(null);
  });

  it('a press on the pane gives it the keys', () => {
    const { host, pointer, client, svg } = mount();
    expect(host.tabIndex).toBe(0);
    pointer('pointerdown', client(380, 250), svg.querySelector('[data-ref="sheet-paper"]')!);
    pointer('pointerup', client(380, 250));
    expect(document.activeElement).toBe(host);
  });
});

describe('SheetPane: the insert view tool', () => {
  const box = { min: [0, -20, 0] as [number, number, number], max: [60, 20, 30] as [number, number, number], unit: 'mm' };

  it('draws the view to be under the pointer, and a click places it: the model\'s origin, to whole millimetres', () => {
    const { pane, pointer, client, ghost, onInsert, onPick, host } = mount();
    pane.armInsert({ model: 'Plate', orientation: 'top', scale: [2, 1], box });
    expect(pane.armed).toBe('insert');
    expect(host.classList.contains('sheet-tool-armed')).toBe(true);
    expect(host.querySelector('[data-ref="sheet-hint"]')!.textContent).toContain('Click on the sheet to place the view');
    pointer('pointermove', client(250.3, 200.2));
    // 60 × 40 at 2:1 is 120 × 80, and the frame's margin of 3 each side.
    expect(ghost()!.getAttribute('data-exact')).toBe('true');
    expect(Number(ghost()!.getAttribute('width'))).toBeCloseTo(126, 9);
    expect(Number(ghost()!.getAttribute('height'))).toBeCloseTo(86, 9);
    pointer('pointerdown', client(250.3, 200.2));
    pointer('pointerup', client(250.3, 200.2));
    // The middle of the box under the pointer: the origin 60 left of it, level with it.
    expect(onInsert).toHaveBeenCalledWith([190, 200]);
    // A tool's click picks nothing.
    expect(onPick).not.toHaveBeenCalled();
  });

  it('sizes the ghost by the views of the model on the sheet when it was not measured, and guesses when there is none', () => {
    const { pane, pointer, client, ghost } = mount();
    // The bracket's views show X and Z (front) and Y (top, side): a top view of it is 60 × 40.
    pane.armInsert({ model: 'Bracket', orientation: 'top', scale: [1, 1] });
    pointer('pointermove', client(250, 200));
    expect(ghost()!.getAttribute('data-exact')).toBe('true');
    expect(Number(ghost()!.getAttribute('width'))).toBeCloseTo(66, 9);
    expect(Number(ghost()!.getAttribute('height'))).toBeCloseTo(46, 9);
    pane.armInsert({ model: 'Plate', orientation: 'top', scale: [1, 1] });
    pointer('pointermove', client(250, 200));
    expect(ghost()!.getAttribute('data-exact')).toBe('false');
  });

  it('a view is not dragged while a tool is armed, Escape asks to put the tool down, and disarm clears it', () => {
    const { pane, drag, group, key, onToolCancel, ghost, pointer, client, host } = mount();
    pane.armInsert({ model: 'Bracket', orientation: 'front', scale: [1, 1] });
    drag('front', [120, 160], [150, 180]);
    expect(group('front').hasAttribute('transform')).toBe(false);
    pointer('pointerup', client(150, 180));
    key('Escape');
    expect(onToolCancel).toHaveBeenCalledTimes(1);
    pointer('pointermove', client(250, 200));
    expect(ghost()).not.toBeNull();
    pane.disarm();
    expect(pane.armed).toBeNull();
    expect(ghost()).toBeNull();
    expect(host.classList.contains('sheet-tool-armed')).toBe(false);
    expect(host.querySelector('[data-ref="sheet-hint"]')!.classList.contains('hidden')).toBe(true);
  });
});

describe('SheetPane: the projected view tool', () => {
  it('shows the ghost on the side of the parent the pointer is on, and a click makes the view there', () => {
    const { pane, pointer, client, ghost, onProject, host } = mount();
    pane.armProjected('iso');
    // The other views of the bracket tell its whole box: a view folded off the isometric one is sized by it, and tied to it.
    pointer('pointermove', client(300, 200));
    expect(ghost()!.getAttribute('data-exact')).toBe('true');
    expect(host.querySelector('.sheet-ghost-tie')).not.toBeNull();

    pane.armProjected('front');
    // Left of the front view: the view from the right at first angle, 40 wide and 30 high.
    pointer('pointermove', client(40.4, 170));
    expect(ghost()!.getAttribute('data-exact')).toBe('true');
    expect(Number(ghost()!.getAttribute('width'))).toBeCloseTo(46, 9);
    expect(Number(ghost()!.getAttribute('height'))).toBeCloseTo(36, 9);
    pointer('pointerdown', client(40.4, 170));
    pointer('pointerup', client(40.4, 170));
    // Lined up: its Y is the parent's; along the line a whole millimetre.
    expect(onProject).toHaveBeenLastCalledWith('front', 'left', [40, 150]);
    // The tool stays armed, on the same parent: above it next.
    expect(pane.armed).toBe('projected');
    pointer('pointermove', client(130, 240.6));
    pointer('pointerdown', client(130, 240.6));
    pointer('pointerup', client(130, 240.6));
    expect(onProject).toHaveBeenLastCalledWith('front', 'above', [100, 241]);
  });

  it('armed with no parent, the first click on a view names it', () => {
    const { pane, pointer, client, frame, onPick, onProject, host, svg } = mount();
    pane.armProjected(null);
    expect(host.querySelector('[data-ref="sheet-hint"]')!.textContent).toContain('Click the view to project from');
    // A click on the paper names nothing.
    pointer('pointerdown', client(380, 250), svg.querySelector('[data-ref="sheet-paper"]')!);
    pointer('pointerup', client(380, 250));
    expect(pane.projectedParent).toBeNull();
    pointer('pointerdown', client(120, 160), frame('front'));
    pointer('pointerup', client(120, 160), frame('front'));
    expect(pane.projectedParent).toBe('front');
    expect(onPick).toHaveBeenCalledWith('front');
    expect(onProject).not.toHaveBeenCalled();
  });

  it('uses the parent\'s measured model for a view the sheet does not tell the depth of', () => {
    const { pane, pointer, client, ghost } = mount();
    const alone = sheet();
    alone.sheet = { ...alone.sheet, views: [alone.sheet.views[0]] } as Sheet;
    alone.rows = [alone.rows![0]];
    pane.show(alone);
    pane.armProjected('front');
    pointer('pointermove', client(130, 60));
    expect(ghost()!.getAttribute('data-exact')).toBe('false');
    pane.armProjected('front', { min: [0, -20, 0], max: [60, 20, 30] });
    expect(pane.projectedMeasured).toBe(true);
    pointer('pointermove', client(130, 60));
    expect(ghost()!.getAttribute('data-exact')).toBe('true');
    expect(Number(ghost()!.getAttribute('height'))).toBeCloseTo(46, 9);
  });

  it('forgets a parent that is not on the sheet shown', () => {
    const { pane } = mount();
    pane.armProjected('front');
    const other = sheet();
    other.sheet = { ...other.sheet, views: [] } as Sheet;
    pane.show({ ...other, key: 'a#1' });
    expect(pane.armed).toBe('projected');
    expect(pane.projectedParent).toBeNull();
  });
});

describe('SheetPane: annotations', () => {
  /** The sheet with a dimension of the front view and one of the iso view, as the page writes them. */
  function dimensioned(): SheetPaneSheet {
    const base = sheet();
    const drawn = (id: string) => `<path data-source="${id}" stroke-width="0.25" d="M 100 100 L 160 100"/><path data-source="${id}" data-text="60" fill="#000000" stroke="none" d="M 128 96 L 132 96 L 132 99 Z"/>`;
    const dimension = (id: string, line: number, view: string): DrawingRow => ({
      id, kind: 'dimension', name: id, parentId: 's', sheet: 0, status: 'ok', warnings: [],
      sourceLocation: { filePath: '/ws/a.drawing.js', line, column: 3 },
      dimension: { view, orientation: 'auto', labelAt: [0, 8], value: 60, modelUnit: 'mm', text: '60', dangling: false, own: { orientation: false, labelAt: false } },
    } as DrawingRow);
    return {
      ...base,
      page: { svg: (base.page as { svg: string }).svg.replace('</svg>', `<g data-sheet-layer="dimensions" fill="none" stroke="#000000">${drawn('length')}${drawn('across')}</g></svg>`) },
      rows: [...base.rows!, dimension('length', 10, 'front'), dimension('across', 11, 'iso')],
    };
  }
  function mounted() {
    const harness = mount();
    harness.pane.show(dimensioned());
    const hit = (id: string) => harness.host.querySelector<SVGElement>(`.sheet-annotation-hit[data-id="${id}"]`)!;
    const drawn = (id: string) => [...harness.host.querySelectorAll<SVGElement>(`[data-ref="sheet-page"] [data-source="${id}"]`)];
    return { ...harness, hit, drawn };
  }

  it('a click on one picks its row, and it is lit as the pointer comes over it', () => {
    const { pointer, client, hit, drawn, onPick, pane, host } = mounted();
    expect(host.querySelectorAll('.sheet-annotation-hit')).toHaveLength(4);
    pointer('pointermove', client(130, 197), hit('length'));
    expect(drawn('length').every(el => el.hasAttribute('data-hover'))).toBe(true);
    expect(drawn('across').some(el => el.hasAttribute('data-hover'))).toBe(false);
    pointer('pointerdown', client(130, 197), hit('length'));
    pointer('pointerup', client(130, 197), hit('length'));
    expect(onPick).toHaveBeenLastCalledWith('length');
    pane.setSelected('length');
    expect(drawn('length').every(el => el.hasAttribute('data-selected'))).toBe(true);
  });

  it('is lit from outside the pane too: its row in the timeline is pointed at', () => {
    const { pane, drawn, frame } = mounted();
    pane.setHighlighted('across');
    expect(drawn('across').every(el => el.hasAttribute('data-hover'))).toBe(true);
    pane.setHighlighted('front');
    expect(drawn('across').some(el => el.hasAttribute('data-hover'))).toBe(false);
    expect(frame('front').hasAttribute('data-hover')).toBe(true);
    pane.setHighlighted(null);
    expect(frame('front').hasAttribute('data-hover')).toBe(false);
  });

  it('is not dragged while its row tells no frame to place its value in, is not nudged, and Delete deletes the one selected', () => {
    const { pointer, client, hit, drawn, key, pane, onMove, onDelete } = mounted();
    pointer('pointerdown', client(130, 197), hit('length'));
    pointer('pointermove', client(140, 190), undefined, { buttons: 1 });
    pointer('pointermove', client(160, 180), undefined, { buttons: 1 });
    pointer('pointerup', client(160, 180));
    expect(onMove).not.toHaveBeenCalled();
    expect(drawn('length').some(el => el.hasAttribute('transform'))).toBe(false);
    pane.setSelected('length');
    key('ArrowRight');
    vi.advanceTimersByTime(1000);
    expect(onMove).not.toHaveBeenCalled();
    key('Delete');
    expect(onDelete).toHaveBeenCalledWith('length');
  });

  it('goes with the view it measures while that is dragged, and stays when another is', () => {
    const { drag, drawn, hit, pointer, client } = mounted();
    drag('front', [120, 160], [128, 163], [132.2, 154.1]);
    expect(drawn('length').map(el => el.getAttribute('transform'))).toEqual(['translate(12 6)', 'translate(12 6)']);
    expect(hit('length').getAttribute('transform')).toBe('translate(12 6)');
    expect(drawn('across').some(el => el.hasAttribute('transform'))).toBe(false);
    pointer('pointerup', client(132.2, 154.1));
  });

  it('a tool\'s click on one is a click on the paper: it is no view to project from', () => {
    const { pane, pointer, client, hit, onPick } = mounted();
    pane.armProjected(null);
    onPick.mockClear();
    pointer('pointerdown', client(130, 197), hit('length'));
    pointer('pointerup', client(130, 197), hit('length'));
    expect(pane.projectedParent).toBeNull();
    expect(onPick).not.toHaveBeenCalled();
  });
});
