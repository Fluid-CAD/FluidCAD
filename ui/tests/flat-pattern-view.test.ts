// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { FlatFaceRef, FlatFaceRequest, FlatPatternView } from '../src/api';
import type { SceneObjectRender } from '../src/types';
import type { LiveHighlightEntry } from '../src/scene/live-highlight';
import { FIT_PADDING, FLAT_COLORS, FlatSvg } from '../src/interactive/flat-view/flat-svg';
import { FLAT_WORKSPACE, FlatViewPane } from '../src/interactive/flat-view/flat-view-pane';
import { FACE_GONE, FlatViewService } from '../src/interactive/flat-view/flat-view-service';
import { ToolMenu } from '../src/interactive/create-feature/tool-menu';
import { Navbar } from '../src/ui/navbar/navbar';
import { ToolIndex } from '../src/ui/quick-find/tool-index';
import { CommandRegistry } from '../src/workspace/commands';
import { WorkspaceFrame } from '../src/workspace/workspace-frame';
import { WorkspaceHost, STACK_BELOW_PX, type WorkspaceHostEnv } from '../src/workspace/workspace-host';

// The flat pane of step 15: the drawing (FlatSvg), the pane with its bend
// table (FlatViewPane) and the controller that lights either side from the
// other and holds the face set to lie on the bench (FlatViewService), as a
// workspace, which the host (WorkspaceHost) seats beside the model. The numbers are an L bracket's: a tab 50 × 40, a
// flange 30 high, 2 thick, R 2, K 0.45 — 76.555 wide flat, one Up bend.

const FILE = '/ws/l.part.js';

/** The L's file as the engine lists it: rules, a sketch, the tab on line 5 and the flange on line 6. */
function lRows(shift = 0, withFlange = true): SceneObjectRender[] {
  const row = (id: string, type: string, line: number, name: string): SceneObjectRender =>
    ({ id, type, name, sceneShapes: [], ownShapes: [], sourceLocation: { filePath: FILE, line, column: 1 } } as SceneObjectRender);
  return [
    row('r', 'sheet-metal-rules', 3 + shift, 'Rules 1'),
    row('s', 'sketch', 4 + shift, 'Sketch 1'),
    row('t', 'tab', 5 + shift, 'Tab 1'),
    ...(withFlange ? [row('f', 'flange', 6 + shift, 'Flange 1')] : []),
  ];
}

/** The name the engine gives the flange's wall, its inside face down: the statement on `line`. */
const flangeFace = (line = 6): FlatFaceRef => ({ statement: { filePath: FILE, line, column: 1 }, wall: 0, side: 'b' });

const W = 76.555;
const B0 = 44.7224;
const B1 = 49.2777;

function lBracket(overrides: Partial<FlatPatternView> = {}): FlatPatternView {
  return {
    shapeId: 'solid-l',
    partName: 'L bracket',
    label: 'L bracket',
    unit: 'mm',
    thickness: 2,
    fixed: { wall: 0, label: 'Tab 1', explicit: false, face: null },
    error: null,
    size: { width: W, height: 40 },
    area: W * 40,
    loops: [[[0, 0], [W, 0], [W, 40], [0, 40]]],
    cuts: [],
    walls: [
      { id: 0, label: 'Tab 1', loops: [[[0, 0], [B0, 0], [B0, 40], [0, 40]], [[20, 18], [24, 18], [24, 22], [20, 22]]], faces: [1, 2] },
      { id: 1, label: 'Flange 1', loops: [[[B1, 0], [W, 0], [W, 40], [B1, 40]]], faces: [3, 4] },
    ],
    bends: [{
      id: 0, number: 1, angle: 90, direction: 'up', radius: 2, kFactor: 0.45, allowance: 4.5553, length: 40,
      lines: [[[47, 0], [47, 40]]],
      extents: [[[B0, 0], [B0, 40]], [[B1, 0], [B1, 40]]],
      loops: [[[B0, 0], [B1, 0], [B1, 40], [B0, 40]]],
      faces: [5, 6],
    }],
    ...overrides,
  };
}

function uChannel(): FlatPatternView {
  const view = lBracket({ shapeId: 'solid-u', partName: 'U channel', label: 'U channel' });
  view.bends = [
    { ...view.bends[0], id: 0, number: 1, direction: 'down' },
    { ...view.bends[0], id: 1, number: 2, direction: 'up', lines: [[[10, 0], [10, 40]]] },
  ];
  return view;
}

afterEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  vi.clearAllMocks();
});

describe('FlatSvg', () => {
  it('fits the flat in the drawing area, its pixels clear of the dimensions and the legend', () => {
    const box = FlatSvg.fitBox(lBracket(), { width: 600, height: 400 });
    const unitsPerPixel = box.width / 600;
    expect(box.height / 400).toBeCloseTo(unitsPerPixel, 9);
    // The flat fills the room the padding leaves along its tighter side, centred in it.
    const roomX = 600 - FIT_PADDING.left - FIT_PADDING.right;
    const roomY = 400 - FIT_PADDING.top - FIT_PADDING.bottom;
    expect(unitsPerPixel).toBeCloseTo(Math.max(W / roomX, 40 / roomY), 9);
    const left = (0 - box.x) / unitsPerPixel;
    const right = (box.x + box.width - W) / unitsPerPixel;
    expect(left).toBeGreaterThanOrEqual(FIT_PADDING.left - 1e-6);
    expect(right).toBeGreaterThanOrEqual(FIT_PADDING.right - 1e-6);
    const bottom = (box.y + box.height - 40) / unitsPerPixel;
    expect(bottom).toBeGreaterThanOrEqual(FIT_PADDING.bottom - 1e-6);
  });

  it('draws the regions, the outline, Up bend lines solid and Down ones dashed, and the extents only when asked', () => {
    const host = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    host.innerHTML = FlatSvg.geometry(uChannel(), { extents: true, highlight: { kind: 'wall', id: 1 } });
    expect([...host.querySelectorAll('[data-region]')].map(path => `${path.getAttribute('data-region')} ${path.getAttribute('data-id')}`))
      .toEqual(['wall 0', 'wall 1', 'bend 0', 'bend 1']);
    const lit = host.querySelectorAll('[data-lit="true"]');
    expect([...lit].map(path => path.getAttribute('data-id'))).toEqual(['1']);
    expect(lit[0].getAttribute('fill')).toBe(FLAT_COLORS.lit);
    const lines = [...host.querySelectorAll('[data-ref="flat-bend-line"]')];
    expect(lines.map(line => [line.getAttribute('data-direction'), line.getAttribute('stroke'), line.getAttribute('stroke-dasharray')])).toEqual([
      ['down', FLAT_COLORS.down, '7 4'],
      ['up', FLAT_COLORS.up, null],
    ]);
    expect(host.querySelector('[data-ref="flat-extents"]')).not.toBeNull();
    host.innerHTML = FlatSvg.geometry(uChannel(), { extents: false, highlight: null });
    expect(host.querySelector('[data-ref="flat-extents"]')).toBeNull();
    expect(host.querySelectorAll('[data-lit="true"]')).toHaveLength(0);
  });

  it('turns y over: the flat\'s y up is the drawing\'s y down', () => {
    expect(FlatSvg.pathOf([[[0, 0], [10, 0], [10, 40]]], 40)).toBe('M 0 40 L 10 40 L 10 0 Z');
  });

  it('labels each bend with its number, pins Fixed on the material of the fixed wall, and writes the two overall sizes', () => {
    const host = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    host.innerHTML = FlatSvg.labels(lBracket(), 0.1);
    expect([...host.querySelectorAll('[data-ref="flat-bend-tag"]')].map(tag => tag.textContent)).toEqual(['1']);
    expect(host.querySelector('[data-ref="flat-fixed-pin"]')?.textContent).toBe('Fixed');
    expect([...host.querySelectorAll('[data-ref="flat-dimension"] text')].map(text => text.textContent)).toEqual(['76.56', '40']);
  });

  it('rings a tag in its bend\'s colour on the page\'s, and fills the tag of a lit bend', () => {
    const host = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    host.innerHTML = FlatSvg.labels(uChannel(), 0.1);
    const plain = host.querySelector('[data-ref="flat-bend-tag"][data-id="1"]')!;
    expect(plain.getAttribute('data-lit')).toBeNull();
    expect(plain.querySelector('circle')!.getAttribute('fill')).toBe('var(--color-base-100, #1e1e1e)');
    expect(plain.querySelector('circle')!.getAttribute('stroke')).toBe(FLAT_COLORS.up);
    expect(plain.querySelector('text')!.getAttribute('fill')).toBe('currentColor');
    host.innerHTML = FlatSvg.labels(uChannel(), 0.1, { kind: 'bend', id: 1 });
    const lit = host.querySelector('[data-ref="flat-bend-tag"][data-id="1"]')!;
    expect(lit.getAttribute('data-lit')).toBe('true');
    expect(lit.querySelector('circle')!.getAttribute('fill')).toBe(FLAT_COLORS.up);
    expect(lit.querySelector('text')!.getAttribute('fill')).toBe('#ffffff');
    expect(host.querySelector('[data-ref="flat-bend-tag"][data-id="0"]')!.getAttribute('data-lit')).toBeNull();
    // A wall lit lights no tag.
    host.innerHTML = FlatSvg.labels(uChannel(), 0.1, { kind: 'wall', id: 1 });
    expect(host.querySelectorAll('[data-ref="flat-bend-tag"][data-lit]')).toHaveLength(0);
  });

  it('colours the drawing only with variables both themes define', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../src/styles.css'), 'utf8');
    const themes = [...css.matchAll(/@plugin "daisyui\/theme" \{([^}]*)\}/g)].map(match => match[1]);
    expect(themes).toHaveLength(2);
    const drawn = FlatSvg.geometry(uChannel(), { extents: true, highlight: { kind: 'bend', id: 0 } })
      + FlatSvg.labels(uChannel(), 0.1, { kind: 'bend', id: 0 });
    const names = [...new Set([...drawn.matchAll(/var\((--[\w-]+)/g)].map(match => match[1]))];
    expect(names).toEqual(['--color-base-100']);
    for (const theme of themes) {
      for (const name of names) {
        expect(theme).toContain(`${name}:`);
      }
    }
  });

  it('moves the pin off a hole at the wall\'s centroid', () => {
    const loops = lBracket().walls[0].loops;
    const centroid = FlatSvg.centroid(loops[0]);
    // A hole round the centroid: the pin goes up or down off it, still on the wall.
    const holed = [loops[0], [[centroid[0] - 3, centroid[1] - 3], [centroid[0] + 3, centroid[1] - 3], [centroid[0] + 3, centroid[1] + 3], [centroid[0] - 3, centroid[1] + 3]] as [number, number][]];
    expect(FlatSvg.onMaterial(centroid, holed)).toBe(false);
    const pin = FlatSvg.pinPoint(holed);
    expect(pin[0]).toBeCloseTo(centroid[0], 9);
    expect(FlatSvg.onMaterial(pin, holed)).toBe(true);
    expect(FlatSvg.pinPoint([loops[0]])).toEqual(centroid);
  });

  it('reads the region under the pointer from the path it landed on', () => {
    const host = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    host.innerHTML = FlatSvg.geometry(lBracket(), { extents: true, highlight: null });
    expect(FlatSvg.regionOf(host.querySelector('[data-region="bend"]'))).toEqual({ kind: 'bend', id: 0 });
    expect(FlatSvg.regionOf(host.querySelector('[data-ref="flat-outline"]'))).toBeNull();
    expect(FlatSvg.regionOf(null)).toBeNull();
  });
});

describe('FlatViewPane', () => {
  function mountPane() {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const events = {
      onClose: vi.fn(), onSet: vi.fn(), onCancelSet: vi.fn(), onReset: vi.fn(), onExport: vi.fn(), onToggleExtents: vi.fn(),
      onHover: vi.fn(), onSelectPart: vi.fn(), onTableCollapsed: vi.fn(),
    };
    // The workspace's frame as the host builds it; `shown` as the host shows it.
    const frame = new WorkspaceFrame(host, FLAT_WORKSPACE, { onClose: events.onClose });
    const pane = new FlatViewPane(frame, events);
    const drawn = pane.shown.bind(pane);
    pane.shown = () => {
      frame.setVisible(true);
      drawn();
    };
    const q = <T extends Element>(ref: string): T => pane.root.querySelector<T>(`[data-ref="${ref}"]`)!;
    return { pane, events, q };
  }

  it('shows the bend table — its header line with t, the flat size and the area — and the fixed wall', () => {
    const { pane, q } = mountPane();
    pane.shown();
    pane.setData([lBracket()], 'solid-l');
    expect(q('table-header').textContent!.replace(/\s+/g, ' ').trim()).toBe('L bracket Bends 1 t 2 mm Flat 76.56 × 40 mm Area 3 062.20 mm²');
    const rows = [...pane.root.querySelectorAll('tr[data-bend]')].map(row => [...row.querySelectorAll('td')].map(td => td.textContent!.trim()));
    expect(rows).toEqual([['1', '90°', 'Up', '2 mm', '0.45', '4.555 mm', '40 mm']]);
    expect(q('fixed-text').textContent!.trim()).toBe('Fixed: Tab 1 (default)');
    expect(pane.root.querySelectorAll('[data-region]')).toHaveLength(3);
  });

  it('stacked beside the flat, the table moves the units up to its headers and takes its own width, scrolling within itself', () => {
    const { pane, q } = mountPane();
    pane.shown();
    pane.setData([lBracket()], 'solid-l');
    const heads = () => [...pane.root.querySelectorAll('th')].map(th => th.textContent!.replace(/\s+/g, ' ').trim());
    const cells = () => [...pane.root.querySelectorAll('tr[data-bend] td')].map(td => td.textContent!.trim());
    expect(heads()).toEqual(['#', 'Angle', 'Direction', 'Inside radius', 'K-factor', 'Allowance', 'Length']);
    pane.setStacked(true);
    expect(heads()).toEqual(['#', 'Angle', 'Direction', 'Radius mm', 'K-factor', 'Allowance mm', 'Length mm']);
    expect(cells()).toEqual(['1', '90°', 'Up', '2', '0.45', '4.555', '40']);
    const table = q('table');
    expect(table.classList.contains('max-w-[60%]')).toBe(true);
    // A flex item no wider than its share: the rows scroll inside it, never the page.
    expect(table.classList.contains('min-w-0')).toBe(true);
    expect(q('table-body').classList.contains('overflow-auto')).toBe(true);
    // The row under the pointer stays lit through a layout that changes nothing.
    pane.setHighlight({ kind: 'bend', id: 0 });
    pane.setStacked(true);
    expect(pane.root.querySelector('tr[data-bend="0"]')!.classList.contains('bg-primary/15')).toBe(true);
    pane.setStacked(false);
    expect(pane.root.querySelector('tr[data-bend="0"]')!.classList.contains('bg-primary/15')).toBe(true);
    expect(heads()[3]).toBe('Inside radius');
    expect(cells()).toEqual(['1', '90°', 'Up', '2 mm', '0.45', '4.555 mm', '40 mm']);
    expect(table.classList.contains('max-w-[60%]')).toBe(false);
  });

  it('folds the table to its header line, and says so', () => {
    const { pane, events, q } = mountPane();
    pane.shown();
    pane.setData([lBracket()], null);
    q<HTMLButtonElement>('table-header').click();
    expect(events.onTableCollapsed).toHaveBeenCalledWith(true);
    expect(pane.tableCollapsed).toBe(true);
    expect(q('table-body').classList.contains('hidden')).toBe(true);
    expect(q('table-header').classList.contains('hidden')).toBe(false);
    expect(q('table-header').getAttribute('aria-expanded')).toBe('false');
  });

  it('a row under the pointer lights its bend; the highlight lights the row and the region', () => {
    const { pane, events } = mountPane();
    pane.shown();
    pane.setData([lBracket()], null);
    const row = pane.root.querySelector<HTMLTableRowElement>('tr[data-bend="0"]')!;
    row.dispatchEvent(new Event('pointerenter'));
    expect(events.onHover).toHaveBeenLastCalledWith({ kind: 'bend', id: 0 });
    row.dispatchEvent(new Event('pointerleave'));
    expect(events.onHover).toHaveBeenLastCalledWith(null);
    pane.setHighlight({ kind: 'bend', id: 0 });
    expect(row.classList.contains('bg-primary/15')).toBe(true);
    expect(pane.root.querySelector('[data-region="bend"]')!.getAttribute('data-lit')).toBe('true');
    expect(pane.root.querySelector('[data-ref="flat-bend-tag"]')!.getAttribute('data-lit')).toBe('true');
    pane.setHighlight(null);
    expect(pane.root.querySelectorAll('[data-lit="true"]')).toHaveLength(0);
  });

  it('offers a part select with several parts, and shows the one chosen', () => {
    const { pane, events, q } = mountPane();
    pane.shown();
    pane.setData([lBracket(), uChannel()], 'solid-u');
    const select = q<HTMLSelectElement>('part');
    expect([...select.options].map(option => option.textContent)).toEqual(['L bracket', 'U channel']);
    expect(select.value).toBe('solid-u');
    expect(pane.current?.label).toBe('U channel');
    select.value = 'solid-l';
    select.dispatchEvent(new Event('change'));
    expect(events.onSelectPart).toHaveBeenCalledWith('solid-l');
    // The select takes the Read-only tag's room, so the title bar stays on one line with Set Face and Reset.
    expect([select.classList.contains('hidden'), q('read-only').classList.contains('hidden')]).toEqual([false, true]);
    pane.setData([lBracket()], 'solid-l');
    expect([select.classList.contains('hidden'), q('read-only').classList.contains('hidden')]).toEqual([true, false]);
    // Nothing in the title bar wraps: the title and the buttons keep their width, the chip's text gives way.
    expect(q('fixed-text').className).toContain('truncate');
    for (const ref of ['set', 'reset', 'extents', 'fit', 'export', 'close']) {
      expect(q(ref).className, ref).toContain('shrink-0');
    }
  });

  it('a part that cannot be unfolded shows why, its hint on its own line, and no table', () => {
    const { pane, q } = mountPane();
    pane.shown();
    pane.setData([lBracket({
      size: null, area: null, bends: [], walls: [], loops: [],
      fixed: { wall: null, label: null, explicit: false, face: null },
      error: { reason: 'overlap', message: 'This part cannot be unfolded: the flat pattern overlaps itself.\nHint: Shorten one.', hint: 'Shorten one.', faces: [2, 18] },
    })], null);
    expect(q('error').classList.contains('hidden')).toBe(false);
    expect(q('error-message').textContent).toBe('This part cannot be unfolded: the flat pattern overlaps itself.');
    expect(q('error-hint').textContent).toBe('Shorten one.');
    expect(q('legend').classList.contains('hidden')).toBe(true);
    expect(q('table-body').textContent).toContain('No bend table: the part cannot be unfolded.');
    expect(q('fixed-text').textContent!.trim()).toBe('Fixed: — (default)');
  });

  it('a part rolled throughout names the feature it unrolls from, and says why the table has no row', () => {
    const { pane, q } = mountPane();
    pane.shown();
    pane.setData([lBracket({
      label: 'Cone', bends: [], walls: [],
      fixed: { wall: null, label: 'Lofted Flange 1', explicit: false, face: null },
    })], null);
    expect(q('fixed-text').textContent!.trim()).toBe('Fixed: Lofted Flange 1 (default)');
    expect(q('table-body').textContent).toContain('The part is rolled throughout: it has no flat wall and no bend line.');
    // A plate keeps its own words.
    pane.setData([lBracket({ bends: [] })], null);
    expect(q('table-body').textContent).toContain('The part has no bends.');
  });

  it('the fixed chip: the default wall with Set Face; a set wall with Reset; neither tooltip speaks of a statement or the History', () => {
    const { pane, events, q } = mountPane();
    pane.shown();
    pane.setData([lBracket()], null);
    const set = q<HTMLButtonElement>('set');
    const reset = q<HTMLButtonElement>('reset');
    expect(q('fixed-text').textContent!.trim()).toBe('Fixed: Tab 1 (default)');
    expect(set.textContent!.trim()).toBe('Set Face');
    expect(reset.textContent!.trim()).toBe('Reset');
    expect(reset.classList.contains('hidden')).toBe(true);
    expect(q<HTMLElement>('fixed-text').title).toBe('By default the first wall stays fixed, its sketch-plane side on the bench.');

    pane.setData([lBracket({ fixed: { wall: 1, label: 'Flange 1', explicit: true, face: flangeFace() } })], null);
    expect(q('fixed-text').textContent!.trim()).toBe('Fixed: Flange 1');
    expect(reset.classList.contains('hidden')).toBe(false);
    expect(q<HTMLElement>('fixed-text').title).toBe(
      'The wall picked with Set Face stays fixed, the picked face on the bench. Kept while the file is open, not saved with it. Reset goes back to the default.',
    );
    reset.click();
    expect(events.onReset).toHaveBeenCalledTimes(1);

    const tips = [set.title, reset.title, q<HTMLElement>('fixed-text').title];
    expect(tips).toEqual([
      'Pick the face that lies on the bench: its wall stays fixed',
      'Back to the default: the first wall, its sketch-plane side on the bench',
      tips[2],
    ]);
    for (const text of [...tips, pane.root.textContent!]) {
      expect(text).not.toMatch(/flatPattern|statement|History|timeline/i);
    }
  });

  it('with no sheet metal part the chip and its buttons go, its display with them', () => {
    const { pane, q } = mountPane();
    pane.shown();
    pane.setData([lBracket()], null);
    const chip = q('fixed-chip');
    expect([chip.classList.contains('hidden'), chip.classList.contains('inline-flex')]).toEqual([false, true]);
    pane.setData([], null);
    // `hidden` alone does not hide an `inline-flex` element: the two are never on it together.
    expect([chip.classList.contains('hidden'), chip.classList.contains('inline-flex')]).toEqual([true, false]);
    pane.setData([lBracket()], null);
    expect([chip.classList.contains('hidden'), chip.classList.contains('inline-flex')]).toEqual([false, true]);
  });

  it('a face held for a part whose wall is not there: the default chip, Reset to drop it, and the notice on one line', () => {
    const { pane, q } = mountPane();
    pane.shown();
    pane.setData([lBracket()], null);
    expect(q('notice').classList.contains('hidden')).toBe(true);
    pane.setFace({ set: true, notice: FACE_GONE });
    expect(q('fixed-text').textContent!.trim()).toBe('Fixed: Tab 1 (default)');
    expect(q('reset').classList.contains('hidden')).toBe(false);
    expect(q('notice').classList.contains('hidden')).toBe(false);
    expect(q('notice').textContent).toBe('The fixed wall is gone, so the flat is back on the first wall. Pick again with Set Face.');
    pane.setFace({ set: false, notice: null });
    expect(q('reset').classList.contains('hidden')).toBe(true);
    expect(q('notice').classList.contains('hidden')).toBe(true);
  });

  it('the buttons: extents toggle, Set Face, Export, close; armed shows the hint row', () => {
    const { pane, events, q } = mountPane();
    pane.shown();
    pane.setData([lBracket()], null);
    pane.setExtents(true);
    q<HTMLButtonElement>('extents').click();
    expect(events.onToggleExtents).toHaveBeenCalledWith(false);
    expect(pane.extentsShown).toBe(false);
    expect(pane.root.querySelector('[data-ref="flat-extents"]')).toBeNull();
    q<HTMLButtonElement>('set').click();
    expect(events.onSet).toHaveBeenCalled();
    pane.setArmed(true);
    expect(q('armed').classList.contains('hidden')).toBe(false);
    q<HTMLButtonElement>('export').click();
    expect(events.onExport).toHaveBeenCalled();
    q<HTMLButtonElement>('close').click();
    expect(events.onClose).toHaveBeenCalled();
  });
});

describe('FlatViewService', () => {
  let views: FlatPatternView[];
  let drawn: LiveHighlightEntry[][];
  let container: HTMLDivElement;
  let scene: HTMLDivElement;
  let partScene: boolean;
  /** The page's selection of the model, stood in for: what the measure selection holds. */
  let selected: { shapeId: string; sub: { type: string; index: number } }[];
  let selectionListeners: Set<() => void>;
  const select = (next: typeof selected) => {
    selected = next;
    selectionListeners.forEach(fn => fn());
  };

  beforeEach(() => {
    views = [lBracket()];
    drawn = [];
    partScene = true;
    selected = [];
    selectionListeners = new Set();
    container = document.createElement('div');
    scene = document.createElement('div');
    container.appendChild(scene);
    document.body.appendChild(container);
  });

  function mountService(width = 1600, refitModel?: () => void) {
    container.getBoundingClientRect = () => ({ left: 0, top: 0, right: width, bottom: 900, width, height: 900, x: 0, y: 0, toJSON: () => ({}) });
    scene.getBoundingClientRect = () => ({ left: 48, top: 104, right: width, bottom: 900, width: width - 48, height: 796, x: 48, y: 104, toJSON: () => ({}) });
    const cell = { onClick: undefined as (() => void) | undefined, setActive: vi.fn() };
    const query = vi.fn(async (id: string, args?: unknown, _signal?: AbortSignal): Promise<unknown> => ask(id, args));
    // The page's Export dialog, as the page lends it to its workspaces: the pane's Export opens it on the flat pattern.
    const openOutput = vi.fn();
    // The page's commands, as the page gives them: the title bar's buttons are drawn from there.
    const index = new ToolIndex();
    const host = new WorkspaceHost({
      container, scene,
      highlight: { draw: (entries: readonly LiveHighlightEntry[]) => drawn.push([...entries]) },
      sceneKind: () => (partScene ? 'part' : 'assembly'),
      projectKey: async () => '/ws',
      refitModel,
      commands: new CommandRegistry({ index }),
      selection: {
        selection: () => selected,
        addSelectionListener: (fn) => {
          selectionListeners.add(fn);
          return () => {
            selectionListeners.delete(fn);
          };
        },
        clearSelection: () => select([]),
      },
      // The engine's providers, as the page lends them to its workspaces.
      query: query as WorkspaceHostEnv['query'],
      openOutput,
    });
    const workspace = host.register(FLAT_WORKSPACE, FlatViewService.module());
    workspace.bindLauncher(cell);
    const service = workspace.instance;
    return { service, workspace, host, cell, query, openOutput, index };
  }

  /**
   * The engine, stood in for: the L on its default face, or — asked with
   * the flange's face, picked as face 4 or named — fixed on the flange,
   * answering with the face's name on `flangeLine`. A bend's face (5) and
   * one on the thickness (9) are refused as the engine refuses them. The
   * flange deleted (`flangeLine` null), its name finds nothing.
   */
  let flangeLine: number | null = 6;
  /**
   * The engine's providers, stood in for: `flat-patterns` answers as
   * {@link answer} does with the faces its `fixed` names (none when left
   * out), and refuses as the engine refuses when {@link refusal} is set.
   * Any other id is one nobody registered.
   */
  let refusal: string | null = null;
  function ask(id: string, args: unknown): FlatPatternView[] {
    if (id !== 'flat-patterns') {
      throw new Error(`No provider "${id}".`);
    }
    if (refusal !== null) {
      throw new Error(refusal);
    }
    return answer((args as { fixed?: readonly FlatFaceRequest[] } | undefined)?.fixed ?? []);
  }
  function answer(fixed: readonly FlatFaceRequest[]): FlatPatternView[] {
    return views.map(view => {
      const asked = fixed.find(face => 'face' in face ? face.part === view.shapeId : view.shapeId.startsWith('solid-l'));
      if (!asked) {
        return view;
      }
      if ('face' in asked) {
        if (asked.face === 5 || asked.face === 9) {
          const message = asked.face === 5 ? 'This face is a bend, not a flat wall.' : 'This face is on the thickness of the sheet, not on a wall.';
          const hint = 'Pick the top or bottom face of a wall.';
          return {
            ...view, size: null, area: null,
            fixed: { wall: null, label: null, explicit: true, face: null },
            error: { reason: 'fixed-not-wall', message: `${message}\nHint: ${hint}`, hint, faces: [asked.face] },
          };
        }
      } else if (flangeLine === null || asked.statement.line !== flangeLine) {
        return view;
      }
      return { ...view, fixed: { wall: 1, label: 'Flange 1', explicit: true, face: flangeFace(flangeLine ?? 6) } };
    });
  }
  beforeEach(() => {
    flangeLine = 6;
    refusal = null;
  });

  const settle = () => new Promise(resolve => setTimeout(resolve, 0));

  it('maps a face of the folded part to its wall or bend, and a region back to its faces', () => {
    const view = lBracket();
    expect(FlatViewService.regionOfFace(view, 3)).toEqual({ kind: 'wall', id: 1 });
    expect(FlatViewService.regionOfFace(view, 6)).toEqual({ kind: 'bend', id: 0 });
    expect(FlatViewService.regionOfFace(view, 9)).toBeNull();
    expect(FlatViewService.facesOf(view, { kind: 'wall', id: 0 })).toEqual([1, 2]);
    expect(FlatViewService.facesOf(view, { kind: 'bend', id: 0 })).toEqual([5, 6]);
  });

  it('the menu cell opens the pane beside the model: the scene gives up the room on its right', async () => {
    const { service, cell, query, workspace } = mountService();
    await settle();
    cell.onClick!();
    await settle();
    expect(workspace.isOpen).toBe(true);
    expect(cell.setActive).toHaveBeenCalledWith(true);
    expect(query).toHaveBeenCalledTimes(1);
    const right = container.style.getPropertyValue('--fluidcad-scene-right');
    // 45 % of the room right of the scene's left edge, plus the splitter.
    expect(right).toBe(`${Math.round((1600 - 48) * 0.45) + 6}px`);
    expect(container.style.getPropertyValue('--fluidcad-scene-bottom')).toBe('');
    expect(service.pane.visible).toBe(true);
    cell.onClick!();
    expect(workspace.isOpen).toBe(false);
    expect(container.style.getPropertyValue('--fluidcad-scene-right')).toBe('');
  });

  it('measures how far the side panel reaches into the scene, a hidden one not at all', () => {
    const { host } = mountService();
    expect(host.sidePanelCover()).toBe(0);
    const workspace = (right: number, hidden: boolean) => {
      const el = document.createElement('div');
      el.dataset.railPanel = 'history';
      el.classList.toggle('hidden', hidden);
      el.getBoundingClientRect = () => ({ left: right - 220, top: 104, right, bottom: 900, width: 220, height: 796, x: right - 220, y: 104, toJSON: () => ({}) });
      el.getClientRects = () => [el.getBoundingClientRect()] as unknown as DOMRectList;
      container.appendChild(el);
      return el;
    };
    workspace(400, true);
    expect(host.sidePanelCover()).toBe(0);
    const shown = workspace(280, false);
    // The scene starts at 48: the workspace covers 232 px of it, and 12 px of air.
    expect(host.sidePanelCover()).toBe(280 - 48 + 12);
    shown.remove();
    // Docked beside the scene it covers none of it, and the air is not asked for either.
    workspace(48, false);
    expect(host.sidePanelCover()).toBe(0);
  });

  it('frames the model again when the pane opens or closes and when the splitter is let go, never on a render', async () => {
    const refit = vi.fn();
    const frames: FrameRequestCallback[] = [];
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback));
    // Run the frames queued so far and the ones they queue, as the browser's next frames would.
    const nextFrames = () => {
      while (frames.length > 0) {
        frames.shift()!(0);
      }
    };
    try {
      const { workspace, host } = mountService(1600, refit);
      await settle();
      workspace.setOpen(true);
      // Not in the frame the layout changed in: the canvas takes its new size a frame later.
      expect(refit).not.toHaveBeenCalled();
      await settle();
      nextFrames();
      expect(refit).toHaveBeenCalledTimes(1);
      // Clear of the side panel: none shows here.
      expect(refit).toHaveBeenLastCalledWith(0);
      // A render redraws the pane, not the camera.
      host.handleSceneRendered();
      await settle();
      nextFrames();
      expect(refit).toHaveBeenCalledTimes(1);
      // The splitter: a click that moves nothing leaves the camera; a drag refits once, when let go.
      const splitter = container.querySelector<HTMLDivElement>('[data-ref="workspace-splitter"]')!;
      const pointer = (type: string, clientX: number) => {
        const event = new MouseEvent(type, { button: 0, clientX, bubbles: true });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        splitter.dispatchEvent(event);
      };
      pointer('pointerdown', 900);
      pointer('pointerup', 900);
      nextFrames();
      expect(refit).toHaveBeenCalledTimes(1);
      pointer('pointerdown', 900);
      pointer('pointermove', 800);
      pointer('pointermove', 760);
      nextFrames();
      expect(refit).toHaveBeenCalledTimes(1);
      pointer('pointerup', 760);
      nextFrames();
      expect(refit).toHaveBeenCalledTimes(2);
      workspace.setOpen(false);
      nextFrames();
      expect(refit).toHaveBeenCalledTimes(3);
    } finally {
      raf.mockRestore();
    }
  });

  it('stacks under a narrow window: the flat takes the bottom', async () => {
    const { workspace } = mountService(STACK_BELOW_PX - 100);
    await settle();
    workspace.setOpen(true);
    await settle();
    expect(container.style.getPropertyValue('--fluidcad-scene-right')).toBe('');
    expect(container.style.getPropertyValue('--fluidcad-scene-bottom')).toBe(`${Math.round((900 - 104) * 0.42) + 6}px`);
  });

  it('remembers per project whether it is open, the extents and the table\'s fold; reopens with the first part scene', async () => {
    const first = mountService();
    await settle();
    first.workspace.setOpen(true);
    await settle();
    first.service.pane.root.querySelector<HTMLButtonElement>('[data-ref="extents"]')!.click();
    expect(JSON.parse(localStorage.getItem('fluidcad.workspace:flat-pattern:/ws')!)).toMatchObject({ open: true, state: { extents: false } });
    document.body.innerHTML = '';
    container = document.createElement('div');
    scene = document.createElement('div');
    container.appendChild(scene);
    document.body.appendChild(container);
    partScene = false;
    const second = mountService();
    await settle();
    expect(second.workspace.isOpen).toBe(false);
    partScene = true;
    second.host.handleSceneRendered();
    await settle();
    expect(second.workspace.isOpen).toBe(true);
    expect(second.service.pane.extentsShown).toBe(false);
  });

  it('closes on an assembly scene', async () => {
    const { workspace, host } = mountService();
    await settle();
    workspace.setOpen(true);
    await settle();
    partScene = false;
    host.handleSceneRendered();
    expect(workspace.isOpen).toBe(false);
  });

  it('lights the model from the flat, and the flat from the model', async () => {
    const { service, workspace, host } = mountService();
    await settle();
    workspace.setOpen(true);
    await settle();
    const wall = service.pane.root.querySelector('[data-region="wall"][data-id="1"]')!;
    wall.dispatchEvent(new Event('pointermove', { bubbles: true }));
    expect(drawn.at(-1)).toEqual([3, 4].map(index => ({ shapeId: 'solid-l', kind: 'face', index, color: '#4DA5DF' })));
    service.pane.root.querySelector('[data-ref="svg"]')!.dispatchEvent(new Event('pointerleave'));
    expect(drawn.at(-1)).toEqual([]);
    host.handleModelHover('solid-l', { type: 'face', index: 5 });
    expect(service.pane.root.querySelector('[data-region="bend"]')!.getAttribute('data-lit')).toBe('true');
    host.handleModelHover(null, null);
    expect(service.pane.root.querySelectorAll('[data-lit="true"]')).toHaveLength(0);
    // A render drops the model's hover without a word: the flat lets it go too.
    host.handleModelHover('solid-l', { type: 'face', index: 3 });
    host.handleSceneRendered();
    await settle();
    expect(service.pane.root.querySelectorAll('[data-lit="true"]')).toHaveLength(0);
  });

  it('lights the faces in the way, red, for a part that cannot be unfolded', async () => {
    views = [lBracket({ size: null, area: null, bends: [], walls: [], loops: [], error: { reason: 'overlap', message: 'm', hint: null, faces: [2, 18] } })];
    const { service, workspace } = mountService();
    await settle();
    workspace.setOpen(true);
    await settle();
    expect(drawn.at(-1)).toEqual([2, 18].map(index => ({ shapeId: 'solid-l', kind: 'face', index, color: '#e5484d' })));
  });

  /** The service open on the L, the build's rows told. */
  async function openOnL() {
    const mounted = mountService();
    await settle();
    mounted.host.handleSceneRendered({ rows: lRows(), filePath: FILE, complete: true });
    mounted.workspace.setOpen(true);
    await settle();
    const q = <T extends Element>(ref: string): T => mounted.service.pane.root.querySelector<T>(`[data-ref="${ref}"]`)!;
    const chip = () => q('fixed-text').textContent!.trim();
    const requests = () => mounted.query.mock.calls.map(call => (call[1] as { fixed?: FlatFaceRequest[] }).fixed ?? []);
    /** Set Face, then a click on the flange's inside face. */
    const setOnFlange = async () => {
      q<HTMLButtonElement>('set').click();
      mounted.host.handleClick('solid-l', { type: 'face', index: 4 });
      await settle();
    };
    return { ...mounted, q, chip, requests, setOnFlange };
  }

  it('Set Face arms a pick: a bend\'s face or the thickness is refused in the engine\'s words, nothing changes and the pick stays armed', async () => {
    const { service, q, chip, requests, host } = await openOnL();
    q<HTMLButtonElement>('set').click();
    expect(host.isPicking).toBe(true);
    const message = () => q('message').textContent;
    host.handleClick('solid-l', { type: 'face', index: 5 });
    await settle();
    expect(message()).toBe('This face is a bend, not a flat wall. Pick the top or bottom face of a wall.');
    host.handleClick('solid-l', { type: 'face', index: 9 });
    await settle();
    expect(message()).toBe('This face is on the thickness of the sheet, not on a wall. Pick the top or bottom face of a wall.');
    host.handleClick('other', { type: 'face', index: 1 });
    expect(message()).toBe('That face is not on a sheet metal part.');
    host.handleClick('solid-l', { type: 'edge', index: 1 });
    expect(message()).toBe('Click a face: the face of a wall that lies on the bench.');
    expect(host.isPicking).toBe(true);
    // Nothing changed: the flat is the default one still, and nothing is held.
    expect(chip()).toBe('Fixed: Tab 1 (default)');
    expect(service.pane.current?.error).toBeNull();
    expect(q('reset').classList.contains('hidden')).toBe(true);
    expect(service.fixedFaces).toEqual([]);
    expect(requests().slice(1)).toEqual([[{ part: 'solid-l', face: 5 }], [{ part: 'solid-l', face: 9 }]]);
  });

  it('a wall\'s face is asked of the engine by its index, and held by the name the engine answers with: the chip names the wall and Reset shows', async () => {
    const { service, q, chip, requests, setOnFlange, host } = await openOnL();
    await setOnFlange();
    expect(host.isPicking).toBe(false);
    expect(requests()[1]).toEqual([{ part: 'solid-l', face: 4 }]);
    expect(chip()).toBe('Fixed: Flange 1');
    expect(q('reset').classList.contains('hidden')).toBe(false);
    expect(q('notice').classList.contains('hidden')).toBe(true);
    // Held as the statement, the wall and the side: no shape id, no face index.
    expect(service.fixedFaces).toEqual([flangeFace()]);
    expect(JSON.stringify(service.fixedFaces)).not.toMatch(/solid-l|"face"/);
    // Every later request says it again: the server keeps none of it.
    host.handleSceneRendered({ rows: lRows(), filePath: FILE, complete: true });
    await settle();
    expect(requests()[2]).toEqual([flangeFace()]);
    expect(chip()).toBe('Fixed: Flange 1');
  });

  it('the set face follows its statement: a dimension changed, a statement added above — and a part rebuilt under a new id', async () => {
    const { service, chip, requests, setOnFlange, host } = await openOnL();
    await setOnFlange();
    // A dimension changed: the same rows, the solid rebuilt under a new id.
    views = [lBracket({ shapeId: 'solid-l2' })];
    host.handleSceneRendered({ rows: lRows(), filePath: FILE, complete: true });
    await settle();
    expect(service.fixedFaces).toEqual([flangeFace(6)]);
    expect(chip()).toBe('Fixed: Flange 1');
    // Two lines added above the flange: its statement is on line 8 now, and the face is asked for there.
    flangeLine = 8;
    host.handleSceneRendered({ rows: lRows(2), filePath: FILE, complete: true });
    await settle();
    expect(service.fixedFaces).toEqual([flangeFace(8)]);
    expect(requests().at(-1)).toEqual([flangeFace(8)]);
    expect(chip()).toBe('Fixed: Flange 1');
    expect(service.pane.root.querySelector('[data-ref="notice"]')!.classList.contains('hidden')).toBe(true);
  });

  it('the wall\'s feature deleted: the flat is back on the default, the pane says so on one line, and the face is asked of nothing', async () => {
    const { service, q, chip, requests, setOnFlange, host } = await openOnL();
    await setOnFlange();
    flangeLine = null;
    host.handleSceneRendered({ rows: lRows(0, false), filePath: FILE, complete: true });
    await settle();
    expect(service.fixedFaces).toEqual([]);
    expect(requests().at(-1)).toEqual([]);
    expect(chip()).toBe('Fixed: Tab 1 (default)');
    expect(q('notice').classList.contains('hidden')).toBe(false);
    expect(q('notice').textContent).toBe('The fixed wall is gone, so the flat is back on the first wall. Pick again with Set Face.');
    // It is told through later edits, a stopped build included, and Reset is there to end it.
    host.handleSceneRendered({ rows: lRows(1, false), filePath: FILE, complete: true });
    await settle();
    host.handleSceneRendered({ rows: lRows(1, false).slice(0, 2), filePath: FILE, complete: false });
    await settle();
    expect(q('notice').classList.contains('hidden')).toBe(false);
    expect(q('reset').classList.contains('hidden')).toBe(false);
    q<HTMLButtonElement>('reset').click();
    await settle();
    expect(q('notice').classList.contains('hidden')).toBe(true);
    expect(q('reset').classList.contains('hidden')).toBe(true);
    expect(chip()).toBe('Fixed: Tab 1 (default)');
  });

  it('the deleted feature back where it was (an undo) is fixed again; a feature written anew is not', async () => {
    const { service, q, chip, requests, setOnFlange, host } = await openOnL();
    await setOnFlange();
    flangeLine = null;
    host.handleSceneRendered({ rows: lRows(0, false), filePath: FILE, complete: true });
    await settle();
    expect(chip()).toBe('Fixed: Tab 1 (default)');
    // Undo: the very statement, on its line.
    flangeLine = 6;
    host.handleSceneRendered({ rows: lRows(), filePath: FILE, complete: true });
    await settle();
    expect(service.fixedFaces).toEqual([flangeFace(6)]);
    expect(requests().at(-1)).toEqual([flangeFace(6)]);
    expect(chip()).toBe('Fixed: Flange 1');
    expect(q('notice').classList.contains('hidden')).toBe(true);

    // Deleted again, then a flange written on another line, or another flange on that line: the default stays.
    flangeLine = null;
    host.handleSceneRendered({ rows: lRows(0, false), filePath: FILE, complete: true });
    await settle();
    flangeLine = 7;
    host.handleSceneRendered({ rows: lRows(1), filePath: FILE, complete: true });
    await settle();
    expect(chip()).toBe('Fixed: Tab 1 (default)');
    flangeLine = 6;
    const other = lRows();
    other[3] = { ...other[3], object: { length: 55 } } as SceneObjectRender;
    host.handleSceneRendered({ rows: other, filePath: FILE, complete: true });
    await settle();
    expect(service.fixedFaces).toEqual([]);
    expect(chip()).toBe('Fixed: Tab 1 (default)');
    expect(q('notice').classList.contains('hidden')).toBe(false);
    // Set Face again takes the wall of the new feature, and ends the notice.
    await setOnFlange();
    expect(chip()).toBe('Fixed: Flange 1');
    expect(q('notice').classList.contains('hidden')).toBe(true);
    expect(service.fixedFaces).toEqual([flangeFace(6)]);
  });

  it('closing the pane ends a face whose wall is gone; a face whose wall is there is kept for when the pane opens again', async () => {
    const { q, chip, setOnFlange, workspace, host } = await openOnL();
    await setOnFlange();
    workspace.setOpen(false);
    workspace.setOpen(true);
    await settle();
    expect(chip()).toBe('Fixed: Flange 1');
    flangeLine = null;
    host.handleSceneRendered({ rows: lRows(0, false), filePath: FILE, complete: true });
    await settle();
    expect(q('notice').classList.contains('hidden')).toBe(false);
    workspace.setOpen(false);
    workspace.setOpen(true);
    await settle();
    expect(q('notice').classList.contains('hidden')).toBe(true);
    expect(q('reset').classList.contains('hidden')).toBe(true);
    // The statement back does not bring back what closing the pane ended.
    flangeLine = 6;
    host.handleSceneRendered({ rows: lRows(), filePath: FILE, complete: true });
    await settle();
    expect(chip()).toBe('Fixed: Tab 1 (default)');
  });

  it('a build stopped before the wall (a breakpoint, a rollback) keeps the face for when the build is whole again', async () => {
    const { service, q, chip, setOnFlange, host } = await openOnL();
    await setOnFlange();
    // An edit of the tab puts a breakpoint after it: the flange is not built, its row not listed.
    flangeLine = null;
    host.handleSceneRendered({ rows: lRows(0, false), filePath: FILE, complete: false });
    await settle();
    expect(chip()).toBe('Fixed: Tab 1 (default)');
    expect(service.fixedFaces).toEqual([flangeFace(6)]);
    expect(q('notice').classList.contains('hidden')).toBe(true);
    expect(q('reset').classList.contains('hidden')).toBe(false);
    // Applied: the whole build again.
    flangeLine = 6;
    host.handleSceneRendered({ rows: lRows(), filePath: FILE, complete: true });
    await settle();
    expect(chip()).toBe('Fixed: Flange 1');
  });

  it('a statement that is there but whose wall is not in the part (its feature fails): the default with the notice, the face kept', async () => {
    const { service, q, chip, setOnFlange, host } = await openOnL();
    await setOnFlange();
    flangeLine = null;
    host.handleSceneRendered({ rows: lRows(), filePath: FILE, complete: true });
    await settle();
    expect(chip()).toBe('Fixed: Tab 1 (default)');
    expect(q('notice').textContent).toBe(FACE_GONE);
    expect(service.fixedFaces).toEqual([flangeFace(6)]);
    flangeLine = 6;
    host.handleSceneRendered({ rows: lRows(), filePath: FILE, complete: true });
    await settle();
    expect(chip()).toBe('Fixed: Flange 1');
    expect(q('notice').classList.contains('hidden')).toBe(true);
  });

  it('Reset returns to the default and holds nothing', async () => {
    const { service, q, chip, requests, setOnFlange } = await openOnL();
    await setOnFlange();
    q<HTMLButtonElement>('reset').click();
    await settle();
    expect(service.fixedFaces).toEqual([]);
    expect(requests().at(-1)).toEqual([]);
    expect(chip()).toBe('Fixed: Tab 1 (default)');
    expect(q('reset').classList.contains('hidden')).toBe(true);
    expect(q('notice').classList.contains('hidden')).toBe(true);
  });

  it('each sheet metal part keeps its own face, and another file has none of them', async () => {
    views = [lBracket(), uChannel()];
    const { service, q, chip, requests, setOnFlange, host, workspace } = await openOnL();
    await setOnFlange();
    expect(chip()).toBe('Fixed: Flange 1');
    const select = q<HTMLSelectElement>('part');
    select.value = 'solid-u';
    select.dispatchEvent(new Event('change'));
    // The U is on its own default: the L's face is the L's.
    expect(chip()).toBe('Fixed: Tab 1 (default)');
    expect(q('reset').classList.contains('hidden')).toBe(true);
    select.value = 'solid-l';
    select.dispatchEvent(new Event('change'));
    expect(chip()).toBe('Fixed: Flange 1');
    expect(q('reset').classList.contains('hidden')).toBe(false);
    // Held in the workspace's session for the file, where the page reads it: the L's face only.
    expect(FlatViewService.fixedFacesIn(workspace.session())).toEqual([flangeFace()]);
    // Another file on screen: the pane belongs to the first (WP 5.9) and
    // closes; opened there, nothing of the first file is asked of it.
    host.handleSceneRendered({ rows: [], filePath: '/ws/other.part.js', complete: true });
    await settle();
    expect(workspace.isOpen).toBe(false);
    expect(service.fixedFaces).toEqual([]);
    expect(FlatViewService.fixedFacesIn(workspace.session())).toEqual([]);
    workspace.setOpen(true);
    await settle();
    expect(requests().at(-1)).toEqual([]);
    expect(q('notice').classList.contains('hidden')).toBe(true);
  });

  it('a file keeps its face while another tab is on screen, and follows what was edited meanwhile', async () => {
    const { service, chip, requests, setOnFlange, host, workspace } = await openOnL();
    await setOnFlange();
    // The other tab: the pane belongs to the L's file, so it closes there;
    // opened on it, its own scene, no face of this file asked of it.
    const mine = views;
    views = [lBracket({ shapeId: 'solid-x', partName: 'Other', label: 'Other' })];
    host.handleSceneRendered({ rows: [], filePath: '/ws/other.part.js', complete: true });
    await settle();
    expect(workspace.isOpen).toBe(false);
    workspace.setOpen(true);
    await settle();
    expect(service.fixedFaces).toEqual([]);
    expect(chip()).toBe('Fixed: Tab 1 (default)');
    // The first file's face waits in the session, for that file: the page can read it, pane open or not.
    expect(FlatViewService.fixedFacesIn(workspace.session(FILE))).toEqual([flangeFace(6)]);
    workspace.setOpen(false);
    expect(FlatViewService.fixedFacesIn(workspace.session(FILE))).toEqual([flangeFace(6)]);
    // Back on the first tab, where two lines were added above the flange
    // meanwhile: the pane is open there, and its face followed the edit.
    views = mine;
    flangeLine = 8;
    host.handleSceneRendered({ rows: lRows(2), filePath: FILE, complete: true });
    await settle();
    expect(workspace.isOpen).toBe(true);
    expect(service.fixedFaces).toEqual([flangeFace(8)]);
    expect(FlatViewService.fixedFacesIn(workspace.session())).toEqual([flangeFace(8)]);
    expect(requests().at(-1)).toEqual([flangeFace(8)]);
    expect(chip()).toBe('Fixed: Flange 1');
    // And the other tab, where it was closed by hand, has none, and the pane stays closed there.
    views = [lBracket({ shapeId: 'solid-x', partName: 'Other', label: 'Other' })];
    host.handleSceneRendered({ rows: [], filePath: '/ws/other.part.js', complete: true });
    await settle();
    expect(workspace.isOpen).toBe(false);
    expect(service.fixedFaces).toEqual([]);
  });

  it('belongs to the file it was opened beside: another sheet metal model closes it, its cell unpressed, and its own model brings it back', async () => {
    const { service, chip, setOnFlange, host, workspace, cell } = await openOnL();
    await setOnFlange();
    const mine = views;
    views = [lBracket({ shapeId: 'solid-x', partName: 'Other', label: 'Other' })];
    host.handleSceneRendered({ rows: [], filePath: '/ws/other.part.js', complete: true });
    await settle();
    expect(workspace.isOpen).toBe(false);
    expect(service.pane.visible).toBe(false);
    expect(cell.setActive).toHaveBeenLastCalledWith(false);
    // Closed by the scene, not the user: the L's file still has it open, and its face.
    expect(JSON.parse(localStorage.getItem('fluidcad.workspace:flat-pattern:/ws')!)).toMatchObject({ files: ['l.part.js'] });
    expect(FlatViewService.fixedFacesIn(workspace.session(FILE))).toEqual([flangeFace(6)]);
    views = mine;
    host.handleSceneRendered({ rows: lRows(), filePath: FILE, complete: true });
    await settle();
    expect(workspace.isOpen).toBe(true);
    expect(cell.setActive).toHaveBeenLastCalledWith(true);
    expect(service.pane.visible).toBe(true);
    expect(chip()).toBe('Fixed: Flange 1');
  });

  it('nothing is kept past the page: the set face is in no storage', async () => {
    const { service, setOnFlange, workspace } = await openOnL();
    await setOnFlange();
    expect(service.fixedFaces).toHaveLength(1);
    expect(FlatViewService.fixedFacesIn(workspace.session(FILE))).toHaveLength(1);
    const stored = Object.keys(localStorage).map(key => localStorage.getItem(key)).join(' ') + JSON.stringify({ ...sessionStorage });
    expect(stored).not.toMatch(/statement|Flange|"wall"/);
    // The next page: the pane opens again (its layout is remembered), on no face of the file.
    document.body.innerHTML = '';
    container = document.createElement('div');
    scene = document.createElement('div');
    container.appendChild(scene);
    document.body.appendChild(container);
    const next = mountService();
    await settle();
    next.host.handleSceneRendered({ rows: lRows(), filePath: FILE, complete: true });
    await settle();
    expect(next.workspace.isOpen).toBe(true);
    expect(FlatViewService.fixedFacesIn(next.workspace.session(FILE))).toEqual([]);
    expect(next.service.fixedFaces).toEqual([]);
  });

  it('Esc cancels the pick, and takes the refusal of a click with it', async () => {
    const { service, query, workspace, host } = mountService();
    await settle();
    workspace.setOpen(true);
    await settle();
    service.pane.root.querySelector<HTMLButtonElement>('[data-ref="set"]')!.click();
    expect(host.isPicking).toBe(true);
    host.handleClick('other', { type: 'face', index: 1 });
    const message = service.pane.root.querySelector('[data-ref="message"]')!;
    expect(message.classList.contains('hidden')).toBe(false);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(host.isPicking).toBe(false);
    // The refusal was about the pick: it goes with it.
    expect(message.classList.contains('hidden')).toBe(true);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('its title bar buttons are in Quick Find while the pane is open, as "Flat pattern: …", and do there what they do in the bar', async () => {
    views = [lBracket(), uChannel()];
    const { service, openOutput, workspace, index } = mountService();
    await settle();
    const titles = () => ['extents', 'fit', 'export'].map(id => index.get(`flat-pattern.${id}`)!.label);
    expect(titles()).toEqual(['Flat pattern: Bend extents', 'Flat pattern: Fit', 'Flat pattern: Export']);
    expect(index.search('fit')).toEqual([]);
    workspace.setOpen(true);
    await settle();
    expect(index.search('fit').map(match => match.tool.id)).toEqual(['flat-pattern.fit']);
    expect(index.get('flat-pattern.export')!.tip).toBe('Export the flat pattern as a DXF or SVG');
    index.get('flat-pattern.export')!.run();
    expect(openOutput).toHaveBeenCalledWith('flat-pattern', { part: 'solid-l' });
    // The extents toggle answers the same from either side.
    const extents = service.pane.root.querySelector<HTMLButtonElement>('[data-ref="extents"]')!;
    expect(extents.getAttribute('aria-pressed')).toBe('true');
    expect(index.get('flat-pattern.extents')!.isActive!()).toBe(true);
    index.get('flat-pattern.extents')!.run();
    expect(extents.getAttribute('aria-pressed')).toBe('false');
    expect(index.get('flat-pattern.extents')!.isActive!()).toBe(false);
    workspace.setOpen(false);
    expect(index.get('flat-pattern.fit')!.isAvailable()).toBe(false);
  });

  it('Export opens the export dialog on the flat-pattern output, for the part on screen', async () => {
    views = [lBracket(), uChannel()];
    const { service, openOutput, workspace } = mountService();
    await settle();
    workspace.setOpen(true);
    await settle();
    service.pane.root.querySelector<HTMLButtonElement>('[data-ref="export"]')!.click();
    expect(openOutput).toHaveBeenCalledWith('flat-pattern', { part: 'solid-l' });
    // The part chosen in the title bar is the one exported.
    const select = service.pane.root.querySelector<HTMLSelectElement>('[data-ref="part"]')!;
    select.value = 'solid-u';
    select.dispatchEvent(new Event('change'));
    service.pane.root.querySelector<HTMLButtonElement>('[data-ref="export"]')!.click();
    expect(openOutput).toHaveBeenLastCalledWith('flat-pattern', { part: 'solid-u' });
  });

  it('follows the model: asks again after every render while open, keeping the part by its label', async () => {
    views = [lBracket(), uChannel()];
    const { service, query, workspace, host } = mountService();
    await settle();
    workspace.setOpen(true);
    await settle();
    const select = service.pane.root.querySelector<HTMLSelectElement>('[data-ref="part"]')!;
    select.value = 'solid-u';
    select.dispatchEvent(new Event('change'));
    // The rebuild gives the U a new solid id.
    views = [lBracket(), { ...uChannel(), shapeId: 'solid-u2' }];
    host.handleSceneRendered();
    await settle();
    expect(query).toHaveBeenCalledTimes(2);
    expect(service.pane.current?.shapeId).toBe('solid-u2');
  });

  it('asks the engine\'s flat-patterns provider through its workspace: fixed left out with no face set, each render\'s request with a signal of its own', async () => {
    const { query, setOnFlange, host } = await openOnL();
    expect(query.mock.calls[0][0]).toBe('flat-patterns');
    expect(query.mock.calls[0][1]).toEqual({});
    const first = query.mock.calls[0][2];
    expect(first).toBeInstanceOf(AbortSignal);
    await setOnFlange();
    // The pick's own request is not one a render drops.
    expect(query.mock.calls[1]).toEqual(['flat-patterns', { fixed: [{ part: 'solid-l', face: 4 }] }, undefined]);
    host.handleSceneRendered({ rows: lRows(), filePath: FILE, complete: true });
    // A second render before the first is answered: its request takes the place of the first's.
    host.handleSceneRendered({ rows: lRows(), filePath: FILE, complete: true });
    await settle();
    const [, second, third] = query.mock.calls.slice(1).map(call => call[2] as AbortSignal);
    expect(query.mock.calls[2][1]).toEqual({ fixed: [flangeFace()] });
    expect([first.aborted, second.aborted, third.aborted]).toEqual([false, true, false]);
  });

  it('a face the engine refuses is told in the engine\'s words, the pick staying armed; an answer of nothing shows no part', async () => {
    const { service, q, chip, host, query, workspace } = await openOnL();
    const message = () => q('message').textContent;
    q<HTMLButtonElement>('set').click();
    refusal = 'Face 40 is not a face of L bracket: it has 20 faces, 0 to 19.';
    host.handleClick('solid-l', { type: 'face', index: 40 });
    await settle();
    expect(message()).toBe('Face 40 is not a face of L bracket: it has 20 faces, 0 to 19.');
    expect(host.isPicking).toBe(true);
    expect(chip()).toBe('Fixed: Tab 1 (default)');
    expect(service.fixedFaces).toEqual([]);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

    // A refresh the engine refuses says why over the flat it had.
    refusal = 'No sheet metal part "solid-gone". The parts are: L bracket.';
    host.handleSceneRendered({ rows: lRows(), filePath: FILE, complete: true });
    await settle();
    expect(message()).toBe('No sheet metal part "solid-gone". The parts are: L bracket.');
    expect(service.pane.current?.shapeId).toBe('solid-l');
    // Nothing to ask (nothing rendered, an older engine): no part, the empty card.
    refusal = null;
    query.mockResolvedValueOnce(null);
    host.handleSceneRendered({ rows: lRows(), filePath: FILE, complete: true });
    await settle();
    expect(service.pane.current).toBeNull();
    expect(q('empty').classList.contains('hidden')).toBe(false);
    expect(workspace.isOpen).toBe(true);
  });

  /**
   * A file of two sheet metal parts, each in its `part()`: the L on lines
   * 2–5, the U on lines 10–13. The L's solid is held by its flange row,
   * the U's by its flange row.
   */
  function twoParts(): SceneObjectRender[] {
    const row = (id: string, type: string, line: number, name: string, parentId: string | null, shapeId?: string): SceneObjectRender =>
      ({
        id, type, name, parentId, ownShapes: [],
        sceneShapes: shapeId ? [{ shapeId, meshes: [] }] : [],
        sourceLocation: { filePath: FILE, line, column: 1 },
      } as SceneObjectRender);
    return [
      row('pl', 'part', 2, 'L bracket', null),
      row('lt', 'tab', 3, 'Tab 1', 'pl'),
      row('lf', 'flange', 4, 'Flange 1', 'pl', 'solid-l'),
      row('pu', 'part', 10, 'U channel', null),
      row('ut', 'tab', 11, 'Tab 2', 'pu'),
      row('uf', 'flange', 12, 'Flange 2', 'pu', 'solid-u'),
    ];
  }

  it('finds the sheet metal part of a timeline row: the one it holds, else the one of its part', () => {
    const rows = twoParts();
    const both = [lBracket(), uChannel()];
    const named = (name: string) => rows.find(row => row.name === name)!;
    expect(FlatViewService.partOfRow(rows[3], rows, both)?.shapeId).toBe('solid-u');
    expect(FlatViewService.partOfRow(rows[1], rows, both)?.shapeId).toBe('solid-l');
    expect(FlatViewService.partOfRow(named('Flange 2'), rows, both)?.shapeId).toBe('solid-u');
    // A body built outside every part: the row that holds it.
    const loose = { ...rows[5], parentId: null } as SceneObjectRender;
    expect(FlatViewService.partOfRow(loose, [...rows.slice(0, 5), loose], [lBracket({ partName: null }), { ...uChannel(), partName: null }])?.shapeId).toBe('solid-u');
    // A sketch at the top level, a part with no sheet metal: none.
    const sketch = { id: 's', type: 'sketch', name: 'Sketch 9', parentId: null, sceneShapes: [], ownShapes: [] } as unknown as SceneObjectRender;
    expect(FlatViewService.partOfRow(sketch, [...rows, sketch], both)).toBeNull();
    const plain = { ...rows[0], id: 'pp', name: 'Spacer' } as SceneObjectRender;
    expect(FlatViewService.partOfRow(plain, [...rows, plain], both)).toBeNull();
  });

  it('shows the sheet metal part of the timeline\'s active row, and keeps a part chosen in the select until that row names another', async () => {
    views = [lBracket(), uChannel()];
    const { service, workspace, host } = mountService();
    await settle();
    const rows = twoParts();
    const part = () => service.pane.current?.shapeId;
    // The U's part is the active one: the pane opens on it, not on the first part.
    host.handleSceneRendered({ rows, filePath: FILE, complete: true, activeRow: rows[3] });
    workspace.setOpen(true);
    await settle();
    expect(part()).toBe('solid-u');
    // The select chooses the L; a rebuild with the U still active leaves it there.
    const select = service.pane.root.querySelector<HTMLSelectElement>('[data-ref="part"]')!;
    select.value = 'solid-l';
    select.dispatchEvent(new Event('change'));
    host.handleSceneRendered({ rows, filePath: FILE, complete: true, activeRow: rows[3] });
    await settle();
    expect(part()).toBe('solid-l');
    // The L's part row clicked, then the U's: the pane follows, with no render between.
    host.handleActiveRow(rows[0]);
    expect(part()).toBe('solid-l');
    host.handleActiveRow(rows[3]);
    expect(part()).toBe('solid-u');
    expect(select.value).toBe('solid-u');
    // Stepped out to the top level: nothing named, nothing changes.
    host.handleActiveRow(null);
    expect(part()).toBe('solid-u');
    // A rollback to the L's tab: the row's part is the L.
    host.handleSceneRendered({ rows, filePath: FILE, complete: false, activeRow: rows[1] });
    await settle();
    expect(part()).toBe('solid-l');
    // Closed, the pane follows when it opens again.
    workspace.setOpen(false);
    host.handleActiveRow(rows[5]);
    workspace.setOpen(true);
    await settle();
    expect(part()).toBe('solid-u');
  });

  it('a face or an edge selected on a sheet metal part brings that part on screen; elsewhere, or closed, nothing changes', async () => {
    views = [lBracket(), uChannel()];
    const { service, workspace } = mountService();
    await settle();
    const part = () => service.pane.current?.shapeId;
    select([{ shapeId: 'solid-u', sub: { type: 'face', index: 3 } }]);
    workspace.setOpen(true);
    await settle();
    expect(part()).toBe('solid-l');
    select([{ shapeId: 'solid-u', sub: { type: 'edge', index: 2 } }]);
    expect(part()).toBe('solid-u');
    expect(service.pane.root.querySelector<HTMLSelectElement>('[data-ref="part"]')!.value).toBe('solid-u');
    // The last one picked decides; a shape that is no sheet metal part's is passed over.
    select([{ shapeId: 'solid-u', sub: { type: 'face', index: 1 } }, { shapeId: 'solid-l', sub: { type: 'face', index: 1 } }, { shapeId: 'block', sub: { type: 'face', index: 0 } }]);
    expect(part()).toBe('solid-l');
    select([{ shapeId: 'block', sub: { type: 'face', index: 0 } }]);
    select([]);
    expect(part()).toBe('solid-l');
    workspace.setOpen(false);
    select([{ shapeId: 'solid-u', sub: { type: 'face', index: 3 } }]);
    workspace.setOpen(true);
    await settle();
    expect(part()).toBe('solid-l');
  });
});

describe('the Flat Pattern cell', () => {
  beforeAll(() => {
    // jsdom has no ResizeObserver; the navbar's scroller only measures with it.
    (globalThis as any).ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });

  const settle = () => new Promise(resolve => setTimeout(resolve, 0));

  /**
   * The page as it seats the pane: the Sheet Metal menu's Flat Pattern cell
   * bound as its launcher, both on one command registry and its Quick Find
   * index, and the facts the engine told of the scene on screen.
   */
  function mountPage(facts: () => readonly string[] | null) {
    const container = document.createElement('div');
    const scene = document.createElement('div');
    container.appendChild(scene);
    document.body.appendChild(container);
    container.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1600, bottom: 900, width: 1600, height: 900, x: 0, y: 0, toJSON: () => ({}) });
    scene.getBoundingClientRect = () => ({ left: 48, top: 104, right: 1600, bottom: 900, width: 1552, height: 796, x: 48, y: 104, toJSON: () => ({}) });
    const index = new ToolIndex();
    const commands = new CommandRegistry({ index });
    const navbar = new Navbar(container);
    navbar.addGroup('create', { immune: true });
    navbar.addGroup('modify');
    const sheetMetalMenu = new ToolMenu(navbar, {
      group: 'sheet-metal', before: 'modify', label: 'Sheet Metal', icon: 'sheet-metal', tip: 'Sheet metal tools',
      tool: 'sheet-metal', bench: 'Sheet Metal', quickFindPrefix: 'part', emptyText: 'No tools yet', commands,
    });
    const host = new WorkspaceHost({
      container, scene,
      highlight: { draw: () => {} },
      sceneKind: () => 'part',
      sceneFacts: facts,
      projectKey: async () => '/ws',
      commands,
      query: (async () => [lBracket()]) as WorkspaceHostEnv['query'],
    });
    const workspace = host.register(FLAT_WORKSPACE, FlatViewService.module());
    const cell = sheetMetalMenu.add({
      id: 'flat-pattern', label: 'Flat Pattern', iconSrc: 'icons/flat-pattern.png',
      tip: 'Show the part unfolded beside the model, with its bend table', order: 90,
    });
    workspace.bindLauncher(cell);
    return { host, workspace, cell, index, commands, sheetMetalMenu };
  }

  it('is off on a plain part, in the menu and in Quick Find, saying the model has no sheet metal part; the pane comes back with one', async () => {
    let facts: string[] = ['sheetMetal'];
    const { host, workspace, cell, index, commands, sheetMetalMenu } = mountPage(() => facts);
    await settle();
    expect(cell.blockedReason).toBeNull();
    cell.onClick!();
    expect(workspace.isOpen).toBe(true);

    // The part's sheet metal is gone (its tab deleted): the engine tells no `sheetMetal`.
    facts = [];
    host.handleSceneRendered({ rows: [], filePath: FILE, complete: true });
    expect(workspace.isOpen).toBe(false);
    expect(cell.blockedReason).toBe('This model has no sheet metal part.');
    expect(cell.disabled).toBe(true);
    // The cell's tooltip says why: the grid's native one.
    expect(cell.el.title).toBe('This model has no sheet metal part.');
    const command = commands.get('part:flat-pattern')!;
    expect(command.blocked).toBe('This model has no sheet metal part.');
    const found = index.get('part:flat-pattern')!;
    expect(found.label).toBe('Flat Pattern');
    expect(found.isDisabled!()).toBe(true);
    expect(found.disabledReason!()).toBe('This model has no sheet metal part.');
    // Refused from Quick Find as from the menu: the pane stays closed.
    command.run();
    expect(workspace.isOpen).toBe(false);

    // The sheet metal is back (an undo): the pane, left open, opens again, and the cell is on.
    facts = ['sheetMetal'];
    host.handleSceneRendered({ rows: [], filePath: FILE, complete: true });
    expect(workspace.isOpen).toBe(true);
    expect(cell.blockedReason).toBeNull();
    expect(cell.active).toBe(true);
    expect(found.isDisabled!()).toBe(false);
    sheetMetalMenu.close();
  });

  it('is on with an engine that tells no facts: the pane opens as it did before facts', async () => {
    const { host, workspace, cell, sheetMetalMenu } = mountPage(() => null);
    await settle();
    host.handleSceneRendered({ rows: [], filePath: FILE, complete: true });
    expect(cell.blockedReason).toBeNull();
    cell.onClick!();
    expect(workspace.isOpen).toBe(true);
    sheetMetalMenu.close();
  });
});
