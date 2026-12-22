// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import { parseFeatureAt, setActivePartProvider, type FeatureEditTarget, type SelectionGroup } from '../src/api';
import { ORDER_HINT, runsNote } from '../src/interactive/create-feature/composite-curve-panel';
import { CompositeCurveFeatureService } from '../src/interactive/create-feature/composite-curve-service';
import { FeatureGhostOverlay } from '../src/interactive/create-feature/feature-ghost';
import { OffsetCurveFeatureService } from '../src/interactive/create-feature/offset-curve-service';
import { ProjectedCurveFeatureService } from '../src/interactive/create-feature/projected-curve-service';
import { ToolMenu } from '../src/interactive/create-feature/tool-menu';
import { FeatureDialogRegistry, type ParsedFeatureOf } from '../src/interactive/feature-dialog-registry';
import { PartFeatureDialogs, type PartDialogServices } from '../src/interactive/part-feature-dialogs';
import { Navbar } from '../src/ui/navbar';
import { toolIndex } from '../src/ui/quick-find/tool-index';
import { TOOLBAR_BTN_ACTIVE, TOOLBAR_BTN_BASE } from '../src/ui/toolbar-styles';
import type { SceneObjectRender } from '../src/types';
import type { SelectedEntity, Viewer } from '../src/viewer';
import { FakeSelectionServer } from './fixtures/fake-selection-server';

// The Composite dialog of the Curves menu: `curve(...parts)`, several curves
// and edges joined into one curve object. One curve row, Pieces, takes an
// edge of a body as that edge and a sketch or a curve object whole; its chips
// read in pick order, which is the order the statement writes the pieces in
// and the curve is walked in. The joined curve previews from the first pick
// on; a fork is the engine's refusal, read in the dialog, and pieces that do
// not all touch are only noted. A timeline double-click on a curve row
// reopens it on one chip per piece as written, each sent back by its place
// unless the user takes it out, so an untouched dialog writes nothing. The
// result is a curve object: a curve row of any other dialog takes it whole.
// The dialog talks to a stubbed network (FakeSelectionServer): the shared
// worker would bind it to another test file's api mock.

// The toolbar measures itself with a ResizeObserver, which jsdom lacks.
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
if (typeof ResizeObserver === 'undefined') {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub;
}

let server: FakeSelectionServer;
const menus: ToolMenu[] = [];
const services: { exit(): void }[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  server = new FakeSelectionServer().install();
});

/** Close every dialog and menu a test mounted and empty the page, so a second mount is the one the queries find. */
function unmount(): void {
  for (const service of services.splice(0)) {
    service.exit();
  }
  for (const menu of menus.splice(0)) {
    menu.close();
  }
  document.body.innerHTML = '';
}

afterEach(() => {
  unmount();
  setActivePartProvider(() => null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

const FILE = '/ws/path.part.js';
const at = (line: number, column = 0) => ({ filePath: FILE, line, column });
const MESH = [{ vertices: [0, 0, 0, 1, 0, 0], normals: [], indices: [0, 1] }];
const face = (index: number, shapeId = 'box-solid'): SelectedEntity => ({ shapeId, sub: { type: 'face', index } });
const edge = (index: number, shapeId = 'box-solid'): SelectedEntity => ({ shapeId, sub: { type: 'edge', index } });

/**
 * A sketch with a drawn tail, a box, a bridge from the box's rim to the
 * tail, a second sketch and a loaded surface — and, with `withCurve`, the
 * composite curve an edit opens over, which has hidden the sketch and the
 * bridge it was made of.
 */
function scene(withCurve = false): SceneObjectRender[] {
  const used = withCurve ? { consumedBy: 'cc' } : {};
  /** A curve's or a sketch entity's line, drawn — or hidden by the composite that used it. */
  const line = (shapeId: string, shapeType: 'edge' | 'wire') => withCurve
    ? { sceneShapes: [], hiddenShapes: [{ shapeId, shapeType, meshes: MESH }] }
    : { sceneShapes: [{ shapeId, shapeType, meshes: MESH }] };
  return [
    {
      id: 'sk', type: 'sketch', name: 'Sketch 1', isContainer: true, ownShapes: [], sceneShapes: [], sourceLocation: at(2), ...used,
    },
    { id: 'tail', type: 'line', parentId: 'sk', ownShapes: [], sourceLocation: at(3), ...line('tail-wire', 'edge'), ...used },
    {
      id: 'box', type: 'extrude', name: 'Extrude 1', ownShapes: [], sourceLocation: at(5),
      sceneShapes: [{ shapeId: 'box-solid', shapeType: 'solid', meshes: MESH }],
    },
    { id: 'br', type: 'bridge', name: 'Bridge 1', ownShapes: [], sourceLocation: at(7), ...line('br-wire', 'wire'), ...used },
    {
      id: 'sk2', type: 'sketch', name: 'Sketch 2', isContainer: true, ownShapes: [], sceneShapes: [], sourceLocation: at(8),
    },
    {
      id: 'spur', type: 'line', parentId: 'sk2', ownShapes: [], sourceLocation: at(9),
      sceneShapes: [{ shapeId: 'spur-wire', shapeType: 'edge', meshes: MESH }],
    },
    {
      id: 'wing', type: 'load', name: 'Load 1', ownShapes: [], sourceLocation: at(10),
      sceneShapes: [{ shapeId: 'wing-surface', shapeType: 'surface', meshes: MESH }],
    },
    ...(withCurve ? [{
      id: 'cc', type: 'curve', name: 'Composite Curve 1', ownShapes: [], sourceLocation: at(12),
      sceneShapes: [{ shapeId: 'cc-wire', shapeType: 'wire', meshes: MESH }],
    }] : []),
  ] as unknown as SceneObjectRender[];
}
const rowOf = (id: string, objects = scene()) => objects.find(o => o.id === id)!;

/** A viewer that records the highlight and the pick channels; every other call is a no-op. */
function stubViewer() {
  const highlights: { entities: SelectedEntity[]; wireIds: string[]; shapeIds: string[]; planeQuadIds: string[] }[] = [];
  const base: Record<string, unknown> = {
    pickFilter: 'all',
    pickSketchWires: false,
    pickAxes: false,
    pickPlanes: false,
    pickVertices: false,
    missedSketchRender: false,
    isRegionPicking: false,
    sceneContext: { scene: new Scene(), camera: new PerspectiveCamera(), requestRender: () => {} },
    highlightEntities: (entities: SelectedEntity[], wireIds: string[] = [], shapeIds: string[] = [], planeQuadIds: string[] = []) =>
      highlights.push({ entities, wireIds, shapeIds, planeQuadIds }),
    clearHighlight: () => highlights.push({ entities: [], wireIds: [], shapeIds: [], planeQuadIds: [] }),
  };
  const viewer = new Proxy(base, {
    get: (target, key) => (key in target ? target[key as string] : () => {}),
    set: (target, key, value) => {
      target[key as string] = value;
      return true;
    },
  }) as unknown as Viewer;
  return { viewer, highlights, channels: base };
}

/** The Curves menu as main.ts builds it, on a fresh page. */
function curvesMenu() {
  unmount();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const navbar = new Navbar(container);
  navbar.addGroup('create', { immune: true });
  navbar.addGroup('transform');
  const curves = new ToolMenu(navbar, {
    group: 'curves',
    before: 'transform',
    label: 'Curves',
    icon: 'curves',
    tip: 'Curve tools',
    tool: 'curves',
    bench: 'Curves',
    quickFindPrefix: 'part',
    emptyText: 'No tools yet',
  });
  menus.push(curves);
  return { container, navbar, curves };
}

/** The bar with the Curves menu and all its tools, the Composite dialog opened from its cell. */
function mount(objects: SceneObjectRender[] = scene()) {
  const { container, navbar, curves } = curvesMenu();
  // Added ahead of the others: the menu orders its cells, not their construction.
  const cell = curves.add({
    id: 'curve',
    label: 'Composite',
    iconSrc: 'icons/curve.png',
    tip: 'Join curves and edges into one curve',
    order: 50,
  });
  curves.add({ id: 'bridge', label: 'Bridge', iconSrc: 'icons/bridge.png', tip: 'Bridge', order: 40 });
  curves.add({ id: 'helix', label: 'Helix', iconSrc: 'icons/helix.png', tip: 'Build a helix', order: 0 });
  curves.add({ id: 'offset-curve', label: 'Offset', iconSrc: 'icons/offset-curve.png', tip: 'Offset', order: 30 });
  curves.add({ id: 'projected-curve', label: 'Project', iconSrc: 'icons/projected-curve.png', tip: 'Project', order: 20 });
  curves.add({ id: 'intersection-curve', label: 'Intersect', iconSrc: 'icons/intersection-curve.png', tip: 'Intersect', order: 10 });
  const { viewer, highlights, channels } = stubViewer();
  const service = new CompositeCurveFeatureService(container, viewer, navbar, cell);
  services.push(service);
  service.update(objects);

  const menuButton = container.querySelector<HTMLElement>('[data-tool="curves"] button')!;
  const cellButton = () => {
    if (!curves.isOpen) {
      menuButton.click();
    }
    return document.querySelector<HTMLButtonElement>('[data-role="curves-menu"] [data-tool="curve"] button')!;
  };
  const panel = () => document.getElementById('fluidcad-curve-panel')!;
  const chips = () =>
    [...panel().querySelectorAll<HTMLElement>('[data-role="parts-slot"] span.truncate[title]')].map(el => el.textContent);
  const remove = (index: number) =>
    panel().querySelectorAll<HTMLButtonElement>('[data-role="parts-slot"] button[title="Remove this selection"]')[index].click();
  const message = () => panel().querySelector('[data-role="message"]')!.textContent;
  const note = () => panel().querySelector<HTMLElement>('[data-role="runs-note"]')!;
  const applyButton = () => panel().querySelector<HTMLButtonElement>('[data-role="apply"]')!;
  const apply = () => applyButton().click();
  const click = (entity: SelectedEntity) => service.handleClick(entity.shapeId, entity.sub);
  return {
    container, curves, cell, service, viewer, highlights, channels, menuButton, cellButton, panel, chips, remove, message, note,
    applyButton, apply, click,
  };
}

/** The bodies sent to a route, without the fields the page adds (the active part, the value scope). */
const sent = (route: string) => server.bodies(route).map(({ activePart: _p, valueScope: _s, ...body }) => body);
/** What Apply sent, previews left out. */
const applies = () => sent('api/apply-feature').filter(body => !body.preview);

/** The ghost route's answers: one joined curve, and two that do not touch. */
const WIRE = { kind: 'wire', meshes: [] };
const ONE_RUN = { success: true, solids: [WIRE] };
const TWO_RUNS = { success: true, solids: [WIRE, WIRE] };

/** The pieces on both wires: the box's rim edge, the bridge and the sketch. */
const RIM = { kind: 'edge', shapeId: 'box-solid', index: 4 };
const BRIDGE = { kind: 'statement', ...at(7) };
const SKETCH = { kind: 'statement', ...at(2) };
/** A statement as the preview addresses it: no column. */
const ghostOf = ({ column: _column, ...ref }: typeof BRIDGE) => ref;

/** Open the dialog and pick the rim edge, the bridge by one of its edges and the sketch by its wire. */
function pickThree(rig: ReturnType<typeof mount>): void {
  rig.service.enter();
  rig.click(edge(4));
  rig.click(edge(0, 'br-wire'));
  rig.service.handleSketchPick('tail-wire');
}

describe('Composite in the Curves menu', () => {
  it('has the last cell of the menu, which opens the Composite Curve dialog and reads as armed while it is open', () => {
    const { curves, cell, service, menuButton, cellButton, panel } = mount();
    menuButton.click();
    expect([...document.querySelectorAll<HTMLElement>('[data-role="curves-menu"] [data-tool]')].map(el => el.dataset.tool))
      .toEqual(['helix', 'intersection-curve', 'projected-curve', 'offset-curve', 'bridge', 'curve']);
    expect(cellButton().textContent).toBe('Composite');

    cellButton().click();
    expect(service.isActive).toBe(true);
    expect(curves.isOpen).toBe(false);
    expect(cell.active).toBe(true);
    expect(menuButton.className).toBe(TOOLBAR_BTN_ACTIVE);
    expect(panel().classList.contains('hidden')).toBe(false);
    for (const label of ['Composite Curve', 'Pieces', 'Pick edges of a body, curves, or sketches', ORDER_HINT]) {
      expect(panel().textContent).toContain(label);
    }
    expect(ORDER_HINT).toBe('The curve starts at the first piece.');
    expect(panel().querySelector<HTMLImageElement>('[data-role="icon"]')!.getAttribute('src')).toBe('icons/curve.png');

    cellButton().click();
    expect(service.isActive).toBe(false);
    expect(menuButton.className).toBe(TOOLBAR_BTN_BASE);
  });

  it('greys its cell until the scene holds something to join: a body, a curve or a sketch\'s edge', () => {
    const { service, cell, cellButton } = mount([]);
    expect(cell.disabled).toBe(true);
    expect(cellButton().disabled).toBe(true);
    expect(toolIndex.get('part:curve')!.isDisabled!()).toBe(true);
    // A sketch with nothing drawn is nothing to join yet.
    service.update([rowOf('sk')]);
    expect(cellButton().disabled).toBe(true);
    for (const ids of [['sk', 'tail'], ['box'], ['br'], ['wing']]) {
      service.update(scene().filter(o => ids.includes(o.id)));
      expect(cellButton().disabled, ids.join()).toBe(false);
    }
  });

  it('is run by Quick Find as part:curve under Curves, and found by composite, composite curve, join curves, chain and path', () => {
    const { service } = mount();
    const entry = toolIndex.get('part:curve')!;
    expect(entry.bench).toBe('Curves');
    expect(entry.label).toBe('Composite');
    expect(entry.tip).toBe('Join curves and edges into one curve');
    expect(entry.iconSrc).toBe('icons/curve.png');
    for (const word of ['composite', 'composite curve', 'join curves', 'chain', 'path']) {
      expect(toolIndex.search(word).map(match => match.tool.id), word).toContain('part:curve');
    }
    entry.run();
    expect(service.isActive).toBe(true);
    expect(entry.isActive!()).toBe(true);
  });
});

describe('the Composite Curve dialog', () => {
  it('takes an edge of a body as that edge, a curve object and a sketch whole, its chips in pick order', () => {
    const rig = mount();
    rig.service.enter();
    expect(rig.service.dialogPanel.armedRow).toBe('parts');
    // A curve row: edges and sketch wires.
    expect(rig.channels).toMatchObject({ pickFilter: 'edge', pickSketchWires: true });
    expect(rig.service.isCurvePicking).toBe(true);

    rig.click(edge(4));
    rig.click(edge(0, 'br-wire'));
    expect(rig.service.handleSketchPick('tail-wire')).toBe(true);
    expect(rig.chips()).toEqual(['Edge · Extrude 1', 'Bridge 1', 'Sketch 1']);
    // One row: it keeps the border for the next piece.
    expect(rig.service.dialogPanel.armedRow).toBe('parts');
    expect(rig.highlights.at(-1)).toMatchObject({ entities: [edge(4)], wireIds: ['br-wire', 'tail-wire'] });

    // A face is no piece, and a piece picked again comes back off.
    rig.click(face(2));
    expect(rig.chips()).toHaveLength(3);
    rig.click(edge(1, 'br-wire'));
    expect(rig.chips()).toEqual(['Edge · Extrude 1', 'Sketch 1']);
  });

  it('takes a sketch\'s or a curve\'s row of the timeline, and refuses a row that holds no curve', () => {
    const rig = mount();
    rig.service.enter();
    expect(rig.service.handleTimelinePick(rowOf('box'))).toBe(true);
    expect(rig.message()).toBe('Extrude 1 holds no curve — pick a sketch\'s or a curve\'s row, or edges in the viewport.');
    expect(rig.service.handleTimelinePick(rowOf('br'))).toBe(true);
    expect(rig.service.handleTimelinePick(rowOf('tail'))).toBe(true);
    expect(rig.chips()).toEqual(['Bridge 1', 'Sketch 1']);
    expect(rig.message()).toBe('');
  });

  it('previews the joined curve from the first pick on, the pieces in pick order on both wires', async () => {
    server.routes.set('api/feature-ghost', () => ONE_RUN);
    const set = vi.spyOn(FeatureGhostOverlay.prototype, 'set').mockImplementation(() => {});
    const rig = mount();
    rig.service.enter();
    await vi.advanceTimersByTimeAsync(300);
    expect(server.count('api/apply-feature')).toBe(0);
    expect(server.count('api/feature-ghost')).toBe(0);

    rig.click(edge(4));
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/apply-feature')).toEqual([{ feature: 'curve', parts: [RIM], preview: true }]);
    expect(sent('api/feature-ghost')).toEqual([{ feature: 'curve', parts: [RIM] }]);
    expect(set).toHaveBeenLastCalledWith(ONE_RUN.solids, 'wire');

    rig.click(edge(0, 'br-wire'));
    rig.service.handleSketchPick('tail-wire');
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/apply-feature').at(-1)).toEqual({ feature: 'curve', parts: [RIM, BRIDGE, SKETCH], preview: true });
    expect(sent('api/feature-ghost').at(-1)).toEqual({ feature: 'curve', parts: [RIM, ghostOf(BRIDGE), ghostOf(SKETCH)] });
  });

  it('applies the pieces in pick order, and refuses an Apply with no piece', async () => {
    const rig = mount();
    rig.service.enter();
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe('Pick the pieces to join: edges of a body, curves, or sketches.');
    expect(applies()).toEqual([]);

    rig.service.handleSketchPick('tail-wire');
    rig.click(edge(0, 'br-wire'));
    rig.click(edge(4));
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ feature: 'curve', parts: [SKETCH, BRIDGE, RIM] }]);
    expect(rig.service.isActive).toBe(false);
  });

  it('sends another order once the first chip is removed and its piece picked again', async () => {
    server.routes.set('api/feature-ghost', () => ONE_RUN);
    const rig = mount();
    pickThree(rig);
    rig.remove(0);
    expect(rig.chips()).toEqual(['Bridge 1', 'Sketch 1']);
    await vi.advanceTimersByTimeAsync(300);
    // The curve now starts at the bridge.
    expect(sent('api/feature-ghost').at(-1)).toEqual({ feature: 'curve', parts: [ghostOf(BRIDGE), ghostOf(SKETCH)] });

    rig.click(edge(4));
    expect(rig.chips()).toEqual(['Bridge 1', 'Sketch 1', 'Edge · Extrude 1']);
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toEqual({ feature: 'curve', parts: [ghostOf(BRIDGE), ghostOf(SKETCH), RIM] });
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ feature: 'curve', parts: [BRIDGE, SKETCH, RIM] }]);
  });

  it('shows the engine\'s refusal of pieces that fork, with its point, and clears it at the next change', async () => {
    const FORK = 'curve: the pieces branch at (40, 0, 5); a curve cannot fork.';
    server.routes.set('api/feature-ghost', () => ({ success: false, reason: FORK, surface: true }));
    const set = vi.spyOn(FeatureGhostOverlay.prototype, 'set').mockImplementation(() => {});
    const rig = mount();
    pickThree(rig);
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.message()).toBe(FORK);
    expect(set).not.toHaveBeenCalled();
    expect(rig.note().classList.contains('hidden')).toBe(true);
    rig.remove(2);
    expect(rig.message()).toBe('');
  });

  it('notes pieces that form several curves without refusing them: no message, Apply open', async () => {
    let answer = TWO_RUNS;
    server.routes.set('api/feature-ghost', () => answer);
    const rig = mount();
    rig.service.enter();
    rig.click(edge(4));
    rig.service.handleSketchPick('spur-wire');
    expect(rig.note().classList.contains('hidden')).toBe(true);
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.note().classList.contains('hidden')).toBe(false);
    expect(rig.note().textContent).toBe('The pieces form 2 separate curves.');
    expect(runsNote(3)).toBe('The pieces form 3 separate curves.');
    expect(rig.message()).toBe('');
    expect(rig.applyButton().disabled).toBe(false);

    // A piece that closes the gap: one curve, nothing to note.
    answer = ONE_RUN;
    rig.click(edge(0, 'br-wire'));
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.note().classList.contains('hidden')).toBe(true);
    expect(rig.note().textContent).toBe('');

    // Two curves are the user's to apply.
    answer = TWO_RUNS;
    rig.click(edge(0, 'br-wire'));
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.note().classList.contains('hidden')).toBe(false);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ feature: 'curve', parts: [RIM, { kind: 'statement', ...at(8) }] }]);
    expect(rig.service.isActive).toBe(false);

    // A new dialog opens with nothing noted.
    rig.service.enter();
    expect(rig.note().classList.contains('hidden')).toBe(true);
  });

  it('lands a right-click chain as plain edges, each a piece of its own, and grows by a double-clicked rim\'s loop', async () => {
    server.groups = [{ kind: 'tangent', label: 'Tangent Chain', members: [edge(4), edge(5), edge(6)] }] as SelectionGroup[];
    const rig = mount();
    rig.service.enter();
    rig.service.handleContextMenu('box-solid', edge(4).sub, 10, 10);
    await vi.advanceTimersByTimeAsync(0);
    const items = [...rig.container.querySelectorAll<HTMLButtonElement>('#fluidcad-curve-select-menu button')];
    expect(items.map(item => item.textContent)).toEqual(['Tangent Chain (3)']);
    items[0].click();
    expect(rig.chips()).toEqual(['Edge · Extrude 1', 'Edge · Extrude 1', 'Edge · Extrude 1']);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{
      feature: 'curve', parts: [4, 5, 6].map(index => ({ kind: 'edge', shapeId: 'box-solid', index })),
    }]);

    // A curve object is whole already: no menu for it.
    const whole = mount();
    whole.service.enter();
    whole.service.handleContextMenu('br-wire', edge(0, 'br-wire').sub, 10, 10);
    await vi.advanceTimersByTimeAsync(0);
    expect(whole.container.querySelectorAll('#fluidcad-curve-select-menu button')).toHaveLength(0);

    server.loop = () => ({ rim: true, members: [edge(4), edge(5), edge(6), edge(7)] });
    // The viewer's double-click: its two clicks land first, the second taking the first back off.
    whole.click(edge(4));
    whole.click(edge(4));
    await whole.service.handleDoubleClick('box-solid', edge(4).sub);
    expect(whole.chips()).toHaveLength(4);
  });
});

describe('the Composite Curve dialog — one curve of a curve object', () => {
  /** The box and an intersection `ic` of two curves — a closed loop of one edge, an open run of two — for the scene's only curves. */
  const withIc = () => [rowOf('box'), {
    id: 'ic', type: 'intersect', name: 'Intersection Curve 1', ownShapes: [], sourceLocation: at(11),
    sceneShapes: [
      { shapeId: 'ic-loop', shapeType: 'wire', meshes: [{ ...MESH[0], edgeIndex: 0 }] },
      { shapeId: 'ic-run', shapeType: 'wire', meshes: [{ ...MESH[0], edgeIndex: 0 }, { ...MESH[0], edgeIndex: 1 }] },
    ],
  }] as unknown as SceneObjectRender[];
  const LOOP = { kind: 'edges', shapeId: 'ic-loop', indices: [0] };
  const RUN = { kind: 'edges', shapeId: 'ic-run', indices: [0, 1] };

  beforeEach(() => {
    server.routes.set('api/feature-ghost', () => TWO_RUNS);
  });

  it('takes each curve as a piece of its own, in pick order, previewed and applied as each curve\'s edges', async () => {
    vi.spyOn(FeatureGhostOverlay.prototype, 'set').mockImplementation(() => {});
    const rig = mount(withIc());
    rig.service.enter();
    await vi.advanceTimersByTimeAsync(0);
    rig.click(edge(1, 'ic-run'));
    rig.click(edge(0, 'ic-loop'));
    expect(rig.chips()).toEqual(['Curve 2 · Intersection Curve 1', 'Curve 1 · Intersection Curve 1']);
    expect(rig.highlights.at(-1)).toMatchObject({ entities: [], wireIds: ['ic-run', 'ic-loop'] });
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toEqual({ feature: 'curve', parts: [RUN, LOOP] });

    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ feature: 'curve', parts: [RUN, LOOP] }]);
  });

  it('grows a curve to the whole object on a double-click, in the place of the curves it holds', async () => {
    const rig = mount(withIc());
    rig.service.enter();
    await vi.advanceTimersByTimeAsync(0);
    rig.click(edge(0, 'ic-loop'));
    // The viewer's double-click: its two clicks land first.
    rig.click(edge(0, 'ic-run'));
    rig.click(edge(0, 'ic-run'));
    await rig.service.handleDoubleClick('ic-run', edge(0, 'ic-run').sub);
    expect(rig.chips()).toEqual(['Intersection Curve 1']);
    expect(rig.highlights.at(-1)).toMatchObject({ wireIds: ['ic-loop', 'ic-run'] });
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ feature: 'curve', parts: [{ kind: 'statement', ...at(11) }] }]);
  });
});

describe('editing a composite curve', () => {
  const TARGET: FeatureEditTarget = at(12);
  const PARSED = {
    feature: 'curve',
    partsTexts: ['rim', 'br', 'tail'],
    partsRefs: [{ line: 6, column: 6 }, { line: 7, column: 6 }, { line: 2, column: 6 }],
    partsArg: 'rim, br, tail',
  } as ParsedFeatureOf<'curve'>;
  // The curve is the scene's eighth row: the session rolls back to just before it.
  const INFO = { index: 7, type: 'curve', expectedStatement: "curve(rim, br, tail).name('Composite Curve 1')" };
  const BOUNDARY = { index: 7, type: 'curve', line: 12, column: 0 };
  const EDIT = { feature: 'curve', edit: TARGET, expectedStatement: INFO.expectedStatement };
  const kept = (...indexes: number[]) => indexes.map(sourceIndex => ({ kind: 'verbatim', sourceIndex }));
  /** The engine's answer: `rim` a selection of two rim edges, `br` the bridge, `tail` the sketch. */
  const SOURCES = {
    ok: true,
    feature: 'curve',
    parts: [{ kind: 'entities', entities: [edge(4), edge(5)] }, { kind: 'sketch', ...at(7) }, { kind: 'sketch', ...at(2) }],
  };

  /**
   * Open the dialog over the curve and land at the boundary: the view just
   * before the statement, where the sketch and the bridge are not used yet.
   */
  async function openEdit(sources: unknown = SOURCES) {
    server.routes.set('api/feature/sources', () => sources);
    server.routes.set('api/feature-ghost', () => ONE_RUN);
    const rig = mount(scene(true));
    rig.service.enterEdit(TARGET, PARSED, INFO);
    await vi.advanceTimersByTimeAsync(0);
    rig.service.handleSceneRendered([...scene(), rowOf('cc', scene(true))], 6, true);
    await vi.advanceTimersByTimeAsync(300);
    return rig;
  }

  it('reopens on one chip per piece in the order written, each showing the piece as written and lit as the engine resolved it', async () => {
    const { panel, chips, highlights } = await openEdit();
    expect(panel().textContent).toContain('Edit composite curve');
    expect(chips()).toEqual(['2 edges · Extrude 1', 'Bridge 1', 'Sketch 1']);
    expect(server.bodies('api/feature/sources')).toEqual([{ before: BOUNDARY }]);
    expect(highlights.at(-1)).toMatchObject({ entities: [edge(4), edge(5)], wireIds: ['br-wire', 'tail-wire'] });
    // The preview stands on what the pieces resolved to, in the order written.
    expect(sent('api/feature-ghost').at(-1)).toEqual({
      feature: 'curve',
      parts: [RIM, { kind: 'edge', shapeId: 'box-solid', index: 5 }, ghostOf(BRIDGE), ghostOf(SKETCH)],
    });
    // The dialog has no value field: it asks for no variables.
    expect(server.count('api/scope-variables')).toBe(0);
  });

  it('applies an untouched edit with nothing but the statement', async () => {
    const { service, apply } = await openEdit();
    expect(sent('api/apply-feature').at(-1)).toEqual({ ...EDIT, preview: true });
    apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([EDIT]);
    expect(service.isActive).toBe(false);
  });

  it('sends the pieces left when one is removed, each kept by its place, with no boundary', async () => {
    const rig = await openEdit();
    rig.remove(0);
    expect(rig.chips()).toEqual(['Bridge 1', 'Sketch 1']);
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toEqual({ feature: 'curve', parts: [ghostOf(BRIDGE), ghostOf(SKETCH)] });
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ ...EDIT, parts: kept(1, 2) }]);
  });

  it('sends a new piece after the kept ones: an edge with the boundary, a sketch without', async () => {
    const withEdge = await openEdit();
    withEdge.click(edge(9));
    expect(withEdge.chips()).toEqual(['2 edges · Extrude 1', 'Bridge 1', 'Sketch 1', 'Edge · Extrude 1']);
    withEdge.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({
      ...EDIT, before: BOUNDARY, parts: [...kept(0, 1, 2), { kind: 'edge', shapeId: 'box-solid', index: 9 }],
    });

    const withSketch = await openEdit();
    withSketch.service.handleSketchPick('spur-wire');
    expect(withSketch.chips()).toEqual(['2 edges · Extrude 1', 'Bridge 1', 'Sketch 1', 'Sketch 2']);
    withSketch.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, parts: [...kept(0, 1, 2), { kind: 'statement', ...at(8) }] });
  });

  it('puts a new piece between two kept ones — the later one out, the new one in, the later one back — and both stay as written', async () => {
    const rig = await openEdit();
    rig.remove(2);
    rig.service.handleSketchPick('spur-wire');
    // The sketch the statement names as `tail`, picked again: its own piece, not a new pick.
    rig.service.handleSketchPick('tail-wire');
    expect(rig.chips()).toEqual(['2 edges · Extrude 1', 'Bridge 1', 'Sketch 2', 'Sketch 1']);
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toEqual({
      feature: 'curve',
      parts: [RIM, { kind: 'edge', shapeId: 'box-solid', index: 5 }, ghostOf(BRIDGE), { kind: 'statement', filePath: FILE, line: 8 }, ghostOf(SKETCH)],
    });
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ ...EDIT, parts: [...kept(0, 1), { kind: 'statement', ...at(8) }, ...kept(2)] }]);
  });

  it('removes one piece and adds another in one edit', async () => {
    const rig = await openEdit();
    rig.remove(1);
    rig.click(edge(9));
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{
      ...EDIT, before: BOUNDARY, parts: [...kept(0, 2), { kind: 'edge', shapeId: 'box-solid', index: 9 }],
    }]);
  });

  it('keeps a piece that is a selection of several edges one chip, and takes it out whole', async () => {
    const rig = await openEdit();
    // `rim` resolved to two edges: one chip, never two picked edges.
    rig.service.handleSketchPick('spur-wire');
    expect(rig.chips()).toEqual(['2 edges · Extrude 1', 'Bridge 1', 'Sketch 1', 'Sketch 2']);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, parts: [...kept(0, 1, 2), { kind: 'statement', ...at(8) }] });

    const out = await openEdit();
    out.click(edge(5));
    expect(out.chips()).toEqual(['Bridge 1', 'Sketch 1']);
    out.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, parts: kept(1, 2) });
  });

  it('writes nothing once the pieces are back as the statement has them', async () => {
    const rig = await openEdit();
    rig.remove(2);
    rig.service.handleSketchPick('tail-wire');
    expect(rig.chips()).toEqual(['2 edges · Extrude 1', 'Bridge 1', 'Sketch 1']);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([EDIT]);
  });

  it('shows the reason of a statement the dialog cannot edit, as the server gives it', async () => {
    const SPREAD = 'curve() spreads a list into its pieces, so they cannot be shown one by one — edit it in the source';
    server.routes.set('api/feature/parse', () => ({ error: SPREAD }));
    // The timeline's double-click reads the statement first, and shows a refusal's reason in place of a dialog.
    expect(await parseFeatureAt(TARGET)).toEqual({ ok: false, reason: SPREAD });
  });

  it('opens from a curve row through the registry', async () => {
    server.routes.set('api/feature/sources', () => SOURCES);
    const rig = mount(scene(true));
    const registry = new FeatureDialogRegistry();
    // Every other dialog a stand-in that is never open: only the routing is read.
    const idle = { isActive: false, isEditing: false, isPicking: false, sketchUISuspended: false, exit: () => {}, handleSceneRendered: () => {} };
    const others = new Proxy({} as Record<string, unknown>, { get: (_target, key) => key === 'compositeCurve' ? rig.service : idle });
    PartFeatureDialogs.register(registry, others as unknown as PartDialogServices);

    expect(registry.editsRowType('curve')).toBe(true);
    const dialog = registry.forStatement(PARSED)!;
    expect(dialog.id).toBe('curve');
    dialog.enterEdit!(TARGET, PARSED, INFO, rowOf('cc', scene(true)));
    expect(rig.service.isEditing).toBe(true);
    expect(rig.chips()).toEqual(['rim', 'br', 'tail']);
  });
});

describe('a composite curve in another dialog\'s curve row', () => {
  /** The applied composite: a curve object like any other. */
  const COMPOSITE = { kind: 'statement', ...at(12) };

  it('is taken whole by a click on any of its edges in Offset\'s Edges, one chip written as its statement', async () => {
    const { container, navbar, curves } = curvesMenu();
    const { viewer, highlights } = stubViewer();
    const service = new OffsetCurveFeatureService(container, viewer, navbar,
      curves.add({ id: 'offset-curve', label: 'Offset', iconSrc: 'icons/offset-curve.png', tip: 'Offset', order: 30 }));
    services.push(service);
    service.update(scene(true));
    service.enter();
    service.handleClick('cc-wire', edge(2, 'cc-wire').sub);
    const panel = document.getElementById('fluidcad-offset-curve-panel')!;
    expect([...panel.querySelectorAll<HTMLElement>('[data-role="edges-slot"] span.truncate[title]')].map(el => el.textContent))
      .toEqual(['Composite Curve 1']);
    expect(highlights.at(-1)).toMatchObject({ entities: [], wireIds: ['cc-wire'] });
    service.handleClick('box-solid', face(2).sub);
    panel.querySelector<HTMLButtonElement>('[data-role="apply"]')!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{
      feature: 'offset-curve', distance: 1, edges: [COMPOSITE], on: [{ kind: 'face', shapeId: 'box-solid', index: 2 }],
    }]);
  });

  it('is taken whole in Project\'s Curves, and by its row of the timeline', async () => {
    const { container, navbar, curves } = curvesMenu();
    const { viewer } = stubViewer();
    const service = new ProjectedCurveFeatureService(container, viewer, navbar,
      curves.add({ id: 'projected-curve', label: 'Project', iconSrc: 'icons/projected-curve.png', tip: 'Project', order: 20 }));
    services.push(service);
    service.update(scene(true));
    service.enter();
    expect(service.handleTimelinePick(rowOf('cc', scene(true)))).toBe(true);
    const chips = () => [...document.getElementById('fluidcad-projected-curve-panel')!
      .querySelectorAll<HTMLElement>('[data-role="source-slot"] span.truncate[title]')].map(el => el.textContent);
    expect(chips()).toEqual(['Composite Curve 1']);
    // The same object by one of its edges: taken back off, never a second chip or a lone edge.
    service.dialogPanel.armRow('source');
    service.handleClick('cc-wire', edge(0, 'cc-wire').sub);
    expect(chips()).toEqual([]);
  });

  it('is one piece of another composite, beside the sketch and the bridge it hid', async () => {
    const rig = mount(scene(true));
    rig.service.enter();
    rig.click(edge(1, 'cc-wire'));
    rig.click(edge(4));
    expect(rig.chips()).toEqual(['Composite Curve 1', 'Edge · Extrude 1']);
    // A curve is never used up: the bridge the first composite hid is offered again, named after it.
    expect(rig.service.handleTimelinePick(rowOf('br', scene(true)))).toBe(true);
    expect(rig.chips()).toEqual(['Composite Curve 1', 'Edge · Extrude 1', 'Bridge 1 · used by Composite Curve 1']);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ feature: 'curve', parts: [COMPOSITE, RIM, BRIDGE] }]);
  });
});
