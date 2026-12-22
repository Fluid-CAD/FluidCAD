// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import { parseFeatureAt, setActivePartProvider, type FeatureEditTarget, type GhostSolid, type SelectionGroup } from '../src/api';
import { FeatureGhostOverlay } from '../src/interactive/create-feature/feature-ghost';
import { ADJACENT_HINT } from '../src/interactive/create-feature/fill-panel';
import { FillFeatureService } from '../src/interactive/create-feature/fill-service';
import type { OperandRowHooks } from '../src/interactive/create-feature/operand-row-service';
import { ToolMenu } from '../src/interactive/create-feature/tool-menu';
import { FeatureDialogRegistry, type ParsedFeatureOf } from '../src/interactive/feature-dialog-registry';
import { PartFeatureDialogs, type PartDialogServices } from '../src/interactive/part-feature-dialogs';
import { Navbar } from '../src/ui/navbar';
import { toolIndex } from '../src/ui/quick-find/tool-index';
import { TOOLBAR_BTN_ACTIVE, TOOLBAR_BTN_BASE } from '../src/ui/toolbar-styles';
import type { SceneObjectRender } from '../src/types';
import type { SelectedEntity, Viewer } from '../src/viewer';
import { FakeSelectionServer } from './fixtures/fake-selection-server';

// The Fill dialog of the Surfaces menu: `fill(...boundary)`, a surface
// inside one closed loop of edges and curves. Boundary is a curve row,
// picked side by side: an edge of a body as that edge, a line of a sketch
// as that line — written through its sketch —, a curve whole; a sketch is
// whole only by its row in the timeline. Join or New says whether the fill
// joins the surfaces whose rim it runs along or stays a surface of its own
// (`.new()`). Continuity is
// Position, Tangent or Curvature. Adjacent faces is a row of single faces —
// a surface's face too, never the surface — that may stay empty and is off
// show at Position. Guides is a curve row that takes vertices and may stay
// empty. The fill previews as a surface — over a boundary still open as a
// stand-in the engine closes with straight sides, its refusal a warning
// beside it that holds Apply back; a refusal with nothing to draw reads as
// a message, and what the build would warn of as warnings beside the
// preview. A timeline
// double-click on a fill's row reopens it on the statement, and Apply sends
// only what changed. The dialog talks to a stubbed network
// (FakeSelectionServer): the shared worker would bind it to another test
// file's api mock.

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
const services: FillFeatureService[] = [];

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

const FILE = '/ws/lid.part.js';
const at = (line: number, column = 0) => ({ filePath: FILE, line, column });
const MESH = [{ vertices: [0, 0, 0, 1, 0, 0], normals: [], indices: [0, 1] }];
const face = (index: number, shapeId = 'block-solid'): SelectedEntity => ({ shapeId, sub: { type: 'face', index } });
const edge = (index: number, shapeId = 'block-solid'): SelectedEntity => ({ shapeId, sub: { type: 'edge', index } });
const vertex = (index: number, shapeId = 'block-solid'): SelectedEntity =>
  ({ shapeId, sub: { type: 'vertex', index, position: { x: index, y: 0, z: 0 } } });

/**
 * A sketch with a drawn outline, a tube as a surface, a block, a bridge —
 * and, with `fill`, the fill an edit opens over, carrying `warnings` on its
 * row as the render puts them there.
 */
function scene(fill: { warnings?: string[] } | null = null): SceneObjectRender[] {
  return [
    { id: 'sk', type: 'sketch', name: 'Sketch 1', isContainer: true, ownShapes: [], sceneShapes: [], sourceLocation: at(2) },
    {
      id: 'outline', type: 'line', parentId: 'sk', ownShapes: [], sourceLocation: at(3),
      sceneShapes: [{ shapeId: 'outline-wire', shapeType: 'edge', meshes: MESH }],
    },
    {
      id: 'tube', type: 'extrude', name: 'Extrude 1', ownShapes: [], sourceLocation: at(5),
      sceneShapes: [{ shapeId: 'tube-surface', shapeType: 'surface', meshes: MESH }],
    },
    {
      id: 'block', type: 'extrude', name: 'Extrude 2', ownShapes: [], sourceLocation: at(6),
      sceneShapes: [{ shapeId: 'block-solid', shapeType: 'solid', meshes: MESH }],
    },
    {
      id: 'br', type: 'bridge', name: 'Bridge 1', ownShapes: [], sourceLocation: at(7),
      sceneShapes: [{ shapeId: 'br-wire', shapeType: 'wire', meshes: MESH }],
    },
    ...(fill ? [{
      id: 'fl', type: 'fill', name: 'Fill 1', ownShapes: [], sourceLocation: at(9),
      sceneShapes: [{ shapeId: 'fl-surface', shapeType: 'surface', meshes: MESH }],
      object: { continuity: 'g1', ...(fill.warnings ? { warnings: fill.warnings } : {}) },
    }] : []),
  ] as unknown as SceneObjectRender[];
}
const rowOf = (id: string) => scene({}).find(o => o.id === id)!;

/** A viewer that records the highlight and the pick channels over a real scene graph; every other call is a no-op. */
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
    currentSceneObjects: [],
    sceneContext: {
      scene: new Scene(),
      renderer: { domElement: document.createElement('canvas') },
      camera: new PerspectiveCamera(),
      requestRender: () => {},
    },
    highlightEntities: (entities: SelectedEntity[], wireIds: string[] = [], shapeIds: string[] = [], planeQuadIds: string[] = []) =>
      highlights.push({ entities, wireIds, shapeIds, planeQuadIds }),
    clearHighlight: () => highlights.push({ entities: [], wireIds: [], shapeIds: [], planeQuadIds: [] }),
  };
  const viewer = new Proxy(base, {
    get: (target, key) => (key in target ? target[key as string] : () => () => {}),
    set: (target, key, value) => {
      target[key as string] = value;
      return true;
    },
  }) as unknown as Viewer;
  return { viewer, highlights, channels: base };
}

type Row = 'boundary' | 'adjacent' | 'guides';

/** The Surfaces menu as main.ts builds it — Thicken, Offset, Fill — with the dialog opened from its cell. */
function mount(objects: SceneObjectRender[] = scene(), hooks: OperandRowHooks = {}) {
  unmount();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const navbar = new Navbar(container);
  navbar.addGroup('create', { immune: true });
  navbar.addGroup('transform');
  const surfaces = new ToolMenu(navbar, {
    group: 'surfaces', before: 'transform', label: 'Surfaces', icon: 'surfaces', tip: 'Surfaces tools', tool: 'surfaces',
    bench: 'Surfaces', quickFindPrefix: 'part', emptyText: 'No tools yet',
  });
  menus.push(surfaces);
  // Added ahead of the others: the menu orders its cells, not their construction.
  const cell = surfaces.add({
    id: 'fill', label: 'Fill', iconSrc: 'icons/fill.png', tip: 'Fill a closed loop of edges with a surface', order: 30,
  });
  surfaces.add({ id: 'offset-surface', label: 'Offset', iconSrc: 'icons/offset-surface.png', tip: 'Offset faces into a new surface', order: 20 });
  surfaces.add({ id: 'thicken', label: 'Thicken', iconSrc: 'icons/thicken.png', tip: 'Give a surface a thickness', order: 10 });
  const { viewer, highlights, channels } = stubViewer();
  const service = new FillFeatureService(container, viewer, navbar, cell, hooks);
  services.push(service);
  service.update(objects);

  const menuButton = container.querySelector<HTMLElement>('[data-tool="surfaces"] button')!;
  const cellButton = () => {
    if (!surfaces.isOpen) {
      menuButton.click();
    }
    return document.querySelector<HTMLButtonElement>('[data-role="surfaces-menu"] [data-tool="fill"] button')!;
  };
  const panel = () => document.getElementById('fluidcad-fill-panel')!;
  const chips = (row: Row) =>
    [...panel().querySelectorAll<HTMLElement>(`[data-role="${row}-slot"] span.truncate[title]`)].map(el => el.textContent);
  const remove = (row: Row, index: number) =>
    panel().querySelectorAll<HTMLButtonElement>(`[data-role="${row}-slot"] button[title="Remove this selection"]`)[index].click();
  const message = () => panel().querySelector('[data-role="message"]')!.textContent;
  /** The warnings on show, one per line; none while their row is hidden. */
  const warnings = () => {
    const box = panel().querySelector<HTMLElement>('[data-role="warnings"]')!;
    return box.classList.contains('hidden') ? [] : [...box.children].map(line => line.textContent);
  };
  const adjacentShown = () => !panel().querySelector<HTMLElement>('[data-role="adjacent-group"]')!.classList.contains('hidden');
  /** The tabs of a row: the operation's (`tabs`) or the continuity's. */
  const tabs = (role: 'tabs' | 'continuity') => [...panel().querySelectorAll<HTMLButtonElement>(`[data-role="${role}"] button`)];
  /** Choose a continuity as the user does: a click on its tab. */
  const continuity = (label: 'Position' | 'Tangent' | 'Curvature') => tabs('continuity').find(tab => tab.textContent === label)!.click();
  const chosen = () => tabs('continuity').filter(tab => tab.className.includes('btn-primary')).map(tab => tab.textContent);
  /** Choose Join or New as the user does. */
  const op = (label: 'Join' | 'New') => tabs('tabs').find(tab => tab.textContent === label)!.click();
  const chosenOp = () => tabs('tabs').filter(tab => tab.className.includes('btn-primary')).map(tab => tab.textContent);
  const arm = (row: Row) => service.dialogPanel.armRow(row);
  const apply = () => panel().querySelector<HTMLButtonElement>('[data-role="apply"]')!.click();
  const click = (entity: SelectedEntity) => service.handleClick(entity.shapeId, entity.sub);
  return {
    container, surfaces, cell, service, highlights, channels, menuButton, cellButton, panel, chips, remove, message, warnings,
    adjacentShown, tabs, continuity, chosen, op, chosenOp, arm, apply, click,
  };
}

/** The bodies sent to a route, without the fields the page adds (the active part, the value scope). */
const sent = (route: string) => server.bodies(route).map(({ activePart: _p, valueScope: _s, ...body }) => body);
/** What Apply sent, previews left out. */
const applies = () => sent('api/apply-feature').filter(body => !body.preview);

/** A square patch: one face and its rim. */
const PATCH: GhostSolid['meshes'] = [
  {
    label: 'solid-faces', vertices: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
    indices: [0, 1, 2, 0, 2, 3], faceMapping: [0, 0],
  },
  { label: 'solid-edges', vertices: [0, 0, 0, 1, 0, 0], normals: [], indices: [0, 1], edgeIndex: 0 },
];

/** The ghost route's answer: the fill, as a surface. */
const SURFACE = { success: true, solids: [{ kind: 'surface', meshes: PATCH }] };

/** The sketch taken whole, by its row in the timeline. */
const SKETCH_PICK = { kind: 'statement', ...at(2) };
const SKETCH_GHOST = { kind: 'statement', filePath: FILE, line: 2 };
/** The sketch's one line picked in the viewport: written through its sketch, previewed by its own statement — never by a viewport address. */
const LINE_PICK = { kind: 'sketch-entity', sketch: at(2), entity: at(3) };
const LINE_GHOST = { kind: 'statement', filePath: FILE, line: 3 };
const BRIDGE_PICK = { kind: 'statement', ...at(7) };
const tubeEdges = (...indexes: number[]) => indexes.map(index => ({ kind: 'edge', shapeId: 'tube-surface', index }));
const blockEdges = (...indexes: number[]) => indexes.map(index => ({ kind: 'edge', shapeId: 'block-solid', index }));
const blockFaces = (...indexes: number[]) => indexes.map(index => ({ kind: 'face', shapeId: 'block-solid', index }));

const BETWEEN = 'fill: edge 1 lies between two faces and was matched by position only; list one of them in .adjacent().';
const OFF_TANGENT = 'fill: the surface is up to 0.7° off tangent to its adjacent faces.';
const NO_CURVATURE = 'fill: the surface does not match the curvature of its adjacent faces.';
const OPEN = 'fill: the boundary is not closed: it has open ends at (0, 0, 0) and (0, 10, 0).';
const JOIN = 'fill: the surface could not be joined to the surface from line 5 along its rim.';

describe('Fill in the Surfaces menu', () => {
  it('is the menu\'s third cell, opens the Fill dialog and reads as armed while it is open', () => {
    const { surfaces, cell, service, menuButton, cellButton, panel, tabs, chosen, chosenOp, adjacentShown } = mount();
    menuButton.click();
    expect([...document.querySelectorAll<HTMLElement>('[data-role="surfaces-menu"] [data-tool]')]
      .map(el => el.dataset.tool)).toEqual(['thicken', 'offset-surface', 'fill']);
    expect(cellButton().textContent).toBe('Fill');

    cellButton().click();
    expect(service.isActive).toBe(true);
    expect(surfaces.isOpen).toBe(false);
    expect(cell.active).toBe(true);
    expect(menuButton.className).toBe(TOOLBAR_BTN_ACTIVE);
    expect(panel().classList.contains('hidden')).toBe(false);
    for (const label of ['Fill', 'Join', 'New', 'Boundary', 'Continuity', 'Position', 'Tangent', 'Curvature', 'Adjacent faces', ADJACENT_HINT, 'Guides']) {
      expect(panel().textContent).toContain(label);
    }
    expect(ADJACENT_HINT).toBe("Empty: the faces along a surface's rim");
    // Join or New, and no Remove: a fill takes nothing away.
    expect(tabs('tabs').map(tab => [tab.textContent, tab.title])).toEqual([
      ['Join', 'Join the surfaces whose rim the fill runs along; a solid once that closes them — fill()'],
      ['New', 'Keep the fill a surface of its own — fill().new()'],
    ]);
    // Join and Position are the statement's own defaults; Position has no use for adjacent faces.
    expect(chosenOp()).toEqual(['Join']);
    expect(chosen()).toEqual(['Position']);
    expect(adjacentShown()).toBe(false);

    cellButton().click();
    expect(service.isActive).toBe(false);
    expect(menuButton.className).toBe(TOOLBAR_BTN_BASE);
  });

  it('greys its cell until the scene holds something with an edge: a sketch, a curve, a surface or a solid', () => {
    const { service, cell, cellButton } = mount([]);
    expect(cell.disabled).toBe(true);
    expect(cellButton().disabled).toBe(true);
    expect(toolIndex.get('part:fill')!.isDisabled!()).toBe(true);
    for (const ids of [['sk', 'outline'], ['br'], ['tube'], ['block']]) {
      service.update(scene().filter(o => ids.includes(o.id!)));
      expect(cellButton().disabled, ids.join()).toBe(false);
      service.update([]);
      expect(cellButton().disabled).toBe(true);
    }
  });

  it('is run by Quick Find as part:fill under Surfaces, and found by patch, cap, close hole and n-sided', () => {
    const { service } = mount();
    const entry = toolIndex.get('part:fill')!;
    expect(entry.bench).toBe('Surfaces');
    expect(entry.tip).toBe('Fill a closed loop of edges with a surface');
    expect(entry.iconSrc).toBe('icons/fill.png');
    for (const word of ['fill', 'patch', 'cap', 'close hole', 'n-sided']) {
      expect(toolIndex.search(word).map(match => match.tool.id), word).toContain('part:fill');
    }
    entry.run();
    expect(service.isActive).toBe(true);
    expect(entry.isActive!()).toBe(true);
  });
});

describe('the Fill dialog — picks', () => {
  it('opens with Boundary armed, taking an edge of a body as that edge, a line of a sketch as that line and a curve whole', () => {
    const { service, channels, chips, click } = mount();
    service.enter();
    const panel = service.dialogPanel;
    expect(panel.armedRow).toBe('boundary');
    // A curve row: edges and sketch wires, no vertex dots.
    expect(channels).toMatchObject({ pickFilter: 'edge', pickSketchWires: true, pickVertices: false });

    click(edge(0, 'tube-surface'));
    click(edge(4));
    expect(service.handleSketchPick('outline-wire')).toBe(true);
    click(edge(0, 'br-wire'));
    expect(chips('boundary')).toEqual(['Edge · Extrude 1', 'Edge · Extrude 2', 'Line · Sketch 1', 'Bridge 1']);
    // A face and a vertex are no boundary piece.
    click(face(2));
    click(vertex(1));
    expect(chips('boundary')).toHaveLength(4);
    // The boundary takes several pieces: no pick hands the border to an optional row.
    expect(panel.armedRow).toBe('boundary');
    // A click on what it holds takes it back off.
    click(edge(4));
    expect(chips('boundary')).toEqual(['Edge · Extrude 1', 'Line · Sketch 1', 'Bridge 1']);
  });

  it('takes a sketch whole by its timeline row, the line picked before giving way to it, a curve\'s row, and refuses a solid\'s in the row\'s words', () => {
    const { service, chips, message } = mount();
    service.enter();
    expect(service.handleTimelinePick(rowOf('block'))).toBe(true);
    expect(message()).toContain('Extrude 2 holds no curve');
    // A line's own row is that line; its sketch's row the whole sketch, which takes the line's place.
    expect(service.handleTimelinePick(rowOf('outline'))).toBe(true);
    expect(chips('boundary')).toEqual(['Line · Sketch 1']);
    expect(service.handleTimelinePick(rowOf('sk'))).toBe(true);
    expect(service.handleTimelinePick(rowOf('br'))).toBe(true);
    expect(chips('boundary')).toEqual(['Sketch 1', 'Bridge 1']);
  });

  it('grows Boundary by a rim edge\'s loop on a double-click and by a right-click group, as plain edges', async () => {
    const RIM = [edge(0, 'tube-surface'), edge(1, 'tube-surface'), edge(2, 'tube-surface')];
    server.loop = () => ({ rim: true, members: RIM });
    server.groups = [
      { kind: 'loop', label: 'Boundary Loop', members: [edge(4), edge(5), edge(6), edge(7)] },
      { kind: 'tangent', label: 'Tangent Chain', members: [edge(4), edge(5)] },
    ] as SelectionGroup[];
    const { container, service, chips, click } = mount();
    service.enter();
    // A double-click's two clicks toggle the edge; its loop joins either way.
    click(RIM[0]);
    click(RIM[0]);
    await service.handleDoubleClick('tube-surface', RIM[0].sub);
    expect(chips('boundary')).toEqual(['Edge · Extrude 1', 'Edge · Extrude 1', 'Edge · Extrude 1']);

    service.handleContextMenu('block-solid', edge(4).sub, 10, 10);
    await vi.advanceTimersByTimeAsync(0);
    const items = [...container.querySelectorAll<HTMLButtonElement>('#fluidcad-fill-select-menu button')];
    expect(items.map(item => item.textContent)).toEqual(['Boundary Loop (4)', 'Tangent Chain (2)']);
    items[0].click();
    expect(chips('boundary')).toHaveLength(7);
  });

  it('fills Boundary from edges selected before it opened, all of the selection or none', () => {
    const edges = mount(scene(), { onEnter: () => ({ seed: [edge(4), edge(5), edge(0, 'br-wire')] }) });
    edges.service.enter();
    expect(edges.chips('boundary')).toEqual(['Edge · Extrude 2', 'Edge · Extrude 2', 'Bridge 1']);
    expect(edges.service.dialogPanel.armedRow).toBe('boundary');

    // A face among them is nothing a curve row takes: the row opens empty.
    const mixed = mount(scene(), { onEnter: () => ({ seed: [edge(4), face(2)] }) });
    mixed.service.enter();
    expect(mixed.chips('boundary')).toEqual([]);
  });

  it('shows Adjacent faces unless Position, and takes single faces there: a surface\'s face too, never the surface', async () => {
    server.bucket = () => ({ members: [face(1), face(2), face(3)] });
    const { service, channels, chips, click, arm, continuity, adjacentShown, message } = mount();
    service.enter();
    continuity('Tangent');
    expect(adjacentShown()).toBe(true);
    arm('adjacent');
    expect(channels).toMatchObject({ pickFilter: 'face', pickSketchWires: false, pickVertices: false });

    click(face(0, 'tube-surface'));
    click(face(2));
    expect(chips('adjacent')).toEqual(['Face · Extrude 1', 'Face · Extrude 2']);
    // An edge is no face, and neither is a whole surface's row.
    click(edge(4));
    expect(service.handleTimelinePick(rowOf('tube'))).toBe(true);
    expect(message()).toBe('Extrude 1 is not a face — pick faces in the viewport.');
    expect(chips('adjacent')).toHaveLength(2);
    // A double-click grows it by the face's bucket.
    await service.handleDoubleClick('block-solid', face(2).sub);
    expect(chips('adjacent')).toHaveLength(4);

    // Curvature keeps the row; Position takes it off show and hands the border back to Boundary.
    continuity('Curvature');
    expect(adjacentShown()).toBe(true);
    expect(service.dialogPanel.armedRow).toBe('adjacent');
    continuity('Position');
    expect(adjacentShown()).toBe(false);
    expect(service.dialogPanel.armedRow).toBe('boundary');
    expect(channels).toMatchObject({ pickFilter: 'edge' });
    // What it held is still there once it is back on show.
    continuity('Tangent');
    expect(chips('adjacent')).toHaveLength(4);
  });

  it('takes vertices, edges, sketches and curves in Guides, in pick order', () => {
    const { service, channels, chips, click, arm } = mount();
    service.enter();
    arm('guides');
    // A curve row that takes vertices: the vertex dots are tried ahead of the edges.
    expect(channels).toMatchObject({ pickFilter: 'edge', pickSketchWires: true, pickVertices: true });
    click(vertex(3));
    click(edge(0, 'br-wire'));
    click(edge(7));
    service.handleSketchPick('outline-wire');
    expect(chips('guides')).toEqual(['Vertex · Extrude 2', 'Bridge 1', 'Edge · Extrude 2', 'Line · Sketch 1']);
    // A face is no guide; a click on a guide it holds takes it back off.
    click(face(1));
    click(vertex(3));
    expect(chips('guides')).toEqual(['Bridge 1', 'Edge · Extrude 2', 'Line · Sketch 1']);
  });
});

describe('the Fill dialog — requests', () => {
  it('refuses an Apply with no boundary, and applies a line of a sketch through its sketch, at Position with no adjacent faces and no guides', async () => {
    const rig = mount();
    rig.service.enter();
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe('Pick the boundary: the edges and curves that form one closed loop.');
    expect(applies()).toEqual([]);

    // A line of a sketch is sent by its sketch's statement and its own: the server names it through the sketch.
    rig.service.handleSketchPick('outline-wire');
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ feature: 'fill', boundary: [LINE_PICK], continuity: 'g0', adjacent: [], guides: [], op: 'add' }]);
    expect(rig.service.isActive).toBe(false);

    // The sketch's row in the timeline is the whole sketch, by its statement.
    const whole = mount();
    whole.service.enter();
    whole.service.handleTimelinePick(rowOf('sk'));
    whole.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ feature: 'fill', boundary: [SKETCH_PICK], continuity: 'g0', adjacent: [], guides: [], op: 'add' });
  });

  it('applies a mixed boundary with a continuity, the adjacent faces and the guides, a vertex among them', async () => {
    const rig = mount();
    rig.service.enter();
    rig.click(edge(4));
    rig.click(edge(5));
    rig.click(edge(0, 'br-wire'));
    rig.continuity('Curvature');
    rig.arm('adjacent');
    rig.click(face(2));
    rig.arm('guides');
    rig.click(vertex(3));
    rig.service.handleSketchPick('outline-wire');
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({
      feature: 'fill',
      boundary: [...blockEdges(4, 5), BRIDGE_PICK],
      continuity: 'g2',
      adjacent: blockFaces(2),
      guides: [{ kind: 'vertex', shapeId: 'block-solid', index: 3 }, LINE_PICK],
      op: 'add',
    });
  });

  it('sends no adjacent faces at Position, whatever the row held before', async () => {
    const rig = mount();
    rig.service.enter();
    rig.click(edge(4));
    rig.continuity('Tangent');
    rig.arm('adjacent');
    rig.click(face(2));
    rig.continuity('Position');
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ feature: 'fill', boundary: blockEdges(4), continuity: 'g0', adjacent: [], guides: [], op: 'add' });
  });

  it('applies Join, the statement\'s own default, as \'add\', which writes no .new(), and New as \'new\'; the next fill opens on Join', async () => {
    const rig = mount();
    rig.service.enter();
    rig.click(edge(0, 'tube-surface'));
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ feature: 'fill', boundary: tubeEdges(0), continuity: 'g0', adjacent: [], guides: [], op: 'add' });

    rig.service.enter();
    rig.click(edge(0, 'tube-surface'));
    rig.op('New');
    expect(rig.chosenOp()).toEqual(['New']);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ feature: 'fill', boundary: tubeEdges(0), continuity: 'g0', adjacent: [], guides: [], op: 'new' });

    // New was that statement's choice: the next fill starts joined.
    rig.service.enter();
    expect(rig.chosenOp()).toEqual(['Join']);
  });
});

describe('the Fill dialog — one curve of a curve object', () => {
  /** The scene with an intersection `ic` of two curves — a closed loop of one edge, an open run of two — for its only curves. */
  const withIc = () => [...scene().filter(o => o.id !== 'br'), {
    id: 'ic', type: 'intersect', name: 'Intersection Curve 1', ownShapes: [], sourceLocation: at(11),
    sceneShapes: [
      { shapeId: 'ic-loop', shapeType: 'wire', meshes: [{ ...MESH[0], edgeIndex: 0 }] },
      { shapeId: 'ic-run', shapeType: 'wire', meshes: [{ ...MESH[0], edgeIndex: 0 }, { ...MESH[0], edgeIndex: 1 }] },
    ],
  }] as unknown as SceneObjectRender[];
  const LOOP = { kind: 'edges', shapeId: 'ic-loop', indices: [0] };
  const IC = { kind: 'statement', ...at(11) };

  beforeEach(() => {
    server.routes.set('api/feature-ghost', () => SURFACE);
  });

  it('takes the curve a click lies on as one chip, lit alone, previewed and applied as that curve\'s edges', async () => {
    const rig = mount(withIc());
    rig.service.enter();
    await vi.advanceTimersByTimeAsync(0);
    rig.click(edge(0, 'ic-loop'));
    expect(rig.chips('boundary')).toEqual(['Curve 1 · Intersection Curve 1']);
    expect(rig.highlights.at(-1)).toMatchObject({ entities: [], wireIds: ['ic-loop'] });
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toEqual({ feature: 'fill', boundary: [LOOP], continuity: 'g0', adjacent: [], guides: [], op: 'add' });

    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ feature: 'fill', boundary: [LOOP], continuity: 'g0', adjacent: [], guides: [], op: 'add' }]);
  });

  it('takes the whole object on a double-click and by its timeline row, both curves lit', async () => {
    const rig = mount(withIc());
    rig.service.enter();
    await vi.advanceTimersByTimeAsync(0);
    rig.click(edge(1, 'ic-run'));
    expect(rig.chips('boundary')).toEqual(['Curve 2 · Intersection Curve 1']);
    // A double-click's two clicks toggle the curve; the whole object takes its place either way.
    rig.click(edge(1, 'ic-run'));
    await rig.service.handleDoubleClick('ic-run', edge(1, 'ic-run').sub);
    expect(rig.chips('boundary')).toEqual(['Intersection Curve 1']);
    expect(rig.highlights.at(-1)).toMatchObject({ wireIds: ['ic-loop', 'ic-run'] });

    const row = mount(withIc());
    row.service.enter();
    await vi.advanceTimersByTimeAsync(0);
    row.click(edge(0, 'ic-loop'));
    expect(row.service.handleTimelinePick(withIc().find(o => o.id === 'ic')!)).toBe(true);
    expect(row.chips('boundary')).toEqual(['Intersection Curve 1']);
    row.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toMatchObject({ boundary: [IC] });
  });
});

describe('the Fill dialog — preview, refusals and warnings', () => {
  it('previews the fill as a surface from the first boundary pick, following the continuity and the rows', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE);
    const set = vi.spyOn(FeatureGhostOverlay.prototype, 'set');
    const rig = mount();
    rig.service.enter();
    await vi.advanceTimersByTimeAsync(300);
    expect(server.count('api/feature-ghost')).toBe(0);

    rig.click(edge(0, 'tube-surface'));
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/apply-feature').at(-1)).toEqual({
      feature: 'fill', boundary: tubeEdges(0), continuity: 'g0', adjacent: [], guides: [], op: 'add', preview: true,
    });
    expect(sent('api/feature-ghost')).toEqual([{ feature: 'fill', boundary: tubeEdges(0), continuity: 'g0', adjacent: [], guides: [], op: 'add' }]);
    expect(set).toHaveBeenLastCalledWith(SURFACE.solids, 'wire');

    rig.continuity('Tangent');
    rig.arm('adjacent');
    rig.click(face(0, 'tube-surface'));
    rig.arm('guides');
    rig.click(vertex(2));
    rig.service.handleSketchPick('outline-wire');
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toEqual({
      feature: 'fill',
      boundary: tubeEdges(0),
      continuity: 'g1',
      adjacent: [{ kind: 'face', shapeId: 'tube-surface', index: 0 }],
      guides: [{ kind: 'vertex', shapeId: 'block-solid', index: 2 }, LINE_GHOST],
      op: 'add',
    });
  });

  it('draws the stand-in of a boundary still open with its open ends as a warning, keeps it across the next pick, and holds Apply back until the loop closes', async () => {
    server.routes.set('api/feature-ghost', () => ({ ...SURFACE, approximate: OPEN }));
    const set = vi.spyOn(FeatureGhostOverlay.prototype, 'set');
    const clear = vi.spyOn(FeatureGhostOverlay.prototype, 'clear');
    const rig = mount();
    rig.service.enter();
    rig.click(edge(4));
    rig.click(edge(5));
    await vi.advanceTimersByTimeAsync(300);
    // The surface over the picks closed by a straight side is drawn; what the build refuses reads beside it, not as a blocking message.
    expect(set).toHaveBeenLastCalledWith(SURFACE.solids, 'wire');
    expect(rig.warnings()).toEqual([OPEN]);
    expect(rig.message()).toBe('');

    // Apply holds on the refusal instead of writing a statement that fails,
    // without repeating it: it already reads beside the stand-in.
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.warnings()).toEqual([OPEN]);
    expect(rig.message()).toBe('');
    expect(applies()).toEqual([]);
    expect(rig.service.isActive).toBe(true);

    // The next pick clears the message and leaves the stand-in and its warning on show until the engine answers: no flicker.
    server.routes.set('api/feature-ghost', () => SURFACE);
    clear.mockClear();
    rig.click(edge(6));
    expect(rig.message()).toBe('');
    expect(rig.warnings()).toEqual([OPEN]);
    expect(clear).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(300);
    // Closed: the true preview, nothing to warn of, and Apply goes through.
    expect(rig.warnings()).toEqual([]);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toMatchObject({ feature: 'fill', boundary: blockEdges(4, 5, 6) });
    expect(rig.service.isActive).toBe(false);
  });

  it('previews with the operation, and holds Apply on a join the build would refuse, said once beside the preview, until New', async () => {
    server.routes.set('api/feature-ghost', (body) => (body.op === 'new' ? SURFACE : { ...SURFACE, approximate: JOIN }));
    const set = vi.spyOn(FeatureGhostOverlay.prototype, 'set');
    const rig = mount();
    rig.service.enter();
    rig.click(edge(0, 'tube-surface'));
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ op: 'add' });
    // The fill's own surface is drawn, joined or not; the refusal reads beside it.
    expect(set).toHaveBeenLastCalledWith(SURFACE.solids, 'wire');
    expect(rig.warnings()).toEqual([JOIN]);
    expect(rig.message()).toBe('');

    // Apply writes nothing, and does not say it a second time.
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([]);
    expect(rig.warnings()).toEqual([JOIN]);
    expect(rig.message()).toBe('');
    expect(rig.service.isActive).toBe(true);

    // New keeps the fill apart: nothing to join, nothing refused, and Apply goes through.
    rig.op('New');
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ op: 'new' });
    expect(rig.warnings()).toEqual([]);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toMatchObject({ feature: 'fill', boundary: tubeEdges(0), op: 'new' });
    expect(rig.service.isActive).toBe(false);
  });

  it('does not hold an Apply back by what the engine said of picks that have changed since', async () => {
    server.routes.set('api/feature-ghost', () => ({ ...SURFACE, approximate: OPEN }));
    const rig = mount();
    rig.service.enter();
    rig.click(edge(4));
    await vi.advanceTimersByTimeAsync(300);
    // The loop's last side, and Apply before the preview has answered for it.
    rig.click(edge(5));
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toMatchObject({ feature: 'fill', boundary: blockEdges(4, 5) });
  });

  it('shows the refusal alone where the picks have nothing to draw: one straight edge', async () => {
    server.routes.set('api/feature-ghost', () => ({ success: false, surface: true, reason: OPEN }));
    const set = vi.spyOn(FeatureGhostOverlay.prototype, 'set');
    const rig = mount();
    rig.service.enter();
    rig.click(edge(4));
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.message()).toBe(OPEN);
    expect(rig.warnings()).toEqual([]);
    expect(set).not.toHaveBeenCalled();
  });

  it('shows what the build would warn of beside the preview, apart from a refusal, and holds Apply back for none of it', async () => {
    server.routes.set('api/feature-ghost', (body) => ({ ...SURFACE, ...(body.adjacent.length === 0 ? { warnings: [BETWEEN] } : {}) }));
    const rig = mount();
    rig.service.enter();
    rig.click(edge(4));
    rig.continuity('Tangent');
    await vi.advanceTimersByTimeAsync(300);
    // An edge of a solid with Tangent: the dialog says it needs the adjacent faces.
    expect(rig.warnings()).toEqual([BETWEEN]);
    expect(rig.message()).toBe('');

    // The face picked, the warning goes with the next answer.
    rig.arm('adjacent');
    rig.click(face(2));
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.warnings()).toEqual([]);

    // Several warnings read one per line, and Apply goes through with them on show.
    server.routes.set('api/feature-ghost', () => ({ ...SURFACE, warnings: [OFF_TANGENT, NO_CURVATURE] }));
    rig.continuity('Curvature');
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.warnings()).toEqual([OFF_TANGENT, NO_CURVATURE]);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toMatchObject({ feature: 'fill', continuity: 'g2', adjacent: blockFaces(2) });
    expect(rig.service.isActive).toBe(false);
  });

  it('drops the warnings with the preview they were of: a refusal, a closed dialog', async () => {
    server.routes.set('api/feature-ghost', () => ({ ...SURFACE, warnings: [OFF_TANGENT] }));
    const rig = mount();
    rig.service.enter();
    rig.click(edge(0, 'tube-surface'));
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.warnings()).toEqual([OFF_TANGENT]);

    server.routes.set('api/feature-ghost', () => ({ success: false, surface: true, reason: OPEN }));
    rig.click(edge(1, 'tube-surface'));
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.warnings()).toEqual([]);
    expect(rig.message()).toBe(OPEN);

    server.routes.set('api/feature-ghost', () => ({ ...SURFACE, warnings: [OFF_TANGENT] }));
    rig.click(edge(2, 'tube-surface'));
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.warnings()).toEqual([OFF_TANGENT]);
    rig.service.exit();
    rig.service.enter();
    expect(rig.warnings()).toEqual([]);
  });
});

describe('editing a fill', () => {
  const TARGET: FeatureEditTarget = at(9);
  const PARSED = {
    feature: 'fill',
    continuity: 'g1',
    op: 'add',
    boundaryTexts: ['block.endEdges()', 'br'],
    boundaryRefs: [null, { line: 7, column: 0 }],
    boundaryArg: 'block.endEdges(), br',
    adjacentTexts: ['block.sideFaces()'],
    adjacentRefs: [null],
    adjacentArg: 'block.sideFaces()',
    guidesTexts: ['block.endEdges(0).start()', 'sk'],
    guidesRefs: [null, { line: 2, column: 0 }],
    guidesArg: 'block.endEdges(0).start(), sk',
  } as ParsedFeatureOf<'fill'>;
  const SOURCES = {
    ok: true,
    feature: 'fill',
    boundary: [{ kind: 'entities', entities: [edge(4), edge(5)] }, { kind: 'sketch', ...at(7) }],
    adjacent: [{ kind: 'entities', entities: [face(1), face(3)] }],
    // A guide point has no pick to stand for it: the dialog keeps its text.
    guides: [{ kind: 'opaque' }, { kind: 'sketch', ...at(2) }],
  };
  /** The same fill with no guides: every row has a form on the preview wire. */
  const NO_GUIDES = { guidesTexts: [], guidesRefs: [], guidesArg: '' };
  const NO_GUIDE_SOURCES = { ...SOURCES, guides: [] };
  // The fill is the scene's sixth row: the session rolls back to just before it.
  const INFO = { index: 5, type: 'fill', expectedStatement: "fill(block.endEdges(), br).continuity('g1').adjacent(block.sideFaces()).name('Fill 1')" };
  const BOUNDARY = { index: 5, type: 'fill', line: 9, column: 0 };
  const EDIT = { feature: 'fill', edit: TARGET, expectedStatement: INFO.expectedStatement };
  const EXCLUDE = { filePath: FILE, line: 9 };
  const KEPT_BOUNDARY = [...blockEdges(4, 5), { kind: 'statement', filePath: FILE, line: 7 }];

  /** Open the dialog over the fill, the engine resolving its rows, and land at the boundary. */
  async function openEdit(
    parsed: Partial<typeof PARSED> = NO_GUIDES,
    sources: unknown = NO_GUIDE_SOURCES,
    objects: SceneObjectRender[] = scene({}),
  ) {
    server.routes.set('api/feature/sources', () => sources);
    if (!server.routes.has('api/feature-ghost')) {
      server.routes.set('api/feature-ghost', () => SURFACE);
    }
    const rig = mount(objects);
    rig.service.enterEdit(TARGET, { ...PARSED, ...parsed }, INFO);
    await vi.advanceTimersByTimeAsync(0);
    rig.service.handleSceneRendered(objects, 4, true);
    await vi.advanceTimersByTimeAsync(300);
    return rig;
  }

  it('reopens with its rows on chips and its continuity, previewing the rows as they were before the statement', async () => {
    const rig = await openEdit();
    expect(rig.panel().textContent).toContain('Edit fill');
    expect(rig.chosen()).toEqual(['Tangent']);
    expect(rig.adjacentShown()).toBe(true);
    expect(rig.chips('boundary')).toEqual(['2 edges · Extrude 2', 'Bridge 1']);
    expect(rig.chips('adjacent')).toEqual(['2 faces · Extrude 2']);
    expect(rig.chips('guides')).toEqual([]);
    expect(server.bodies('api/feature/sources')).toEqual([{ before: BOUNDARY }]);
    expect(rig.highlights.at(-1)).toMatchObject({ entities: [edge(4), edge(5), face(1), face(3)], wireIds: ['br-wire'] });
    expect(server.bodies('api/feature-ghost').at(-1)).toEqual({
      feature: 'fill',
      boundary: KEPT_BOUNDARY,
      continuity: 'g1',
      adjacent: blockFaces(1, 3),
      guides: [],
      op: 'add',
      exclude: EXCLUDE,
      valueScope: { kind: 'statement', ...TARGET },
    });
  });

  it('applies an untouched edit with nothing but the statement, and a new continuity alone', async () => {
    const untouched = await openEdit();
    untouched.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([EDIT]);
    expect(untouched.service.isActive).toBe(false);

    const curvature = await openEdit();
    curvature.continuity('Curvature');
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ continuity: 'g2', adjacent: blockFaces(1, 3), exclude: EXCLUDE });
    curvature.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, continuity: 'g2' });
  });

  it('reopens on Join or New as written, previewing with it, and sends the operation only when it changed', async () => {
    const joined = await openEdit();
    expect(joined.chosenOp()).toEqual(['Join']);
    joined.op('New');
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ op: 'new', exclude: EXCLUDE });
    joined.apply();
    await vi.advanceTimersByTimeAsync(0);
    // 'new' adds .new() to the statement, the rest as written.
    expect(applies().at(-1)).toEqual({ ...EDIT, op: 'new' });

    const apart = await openEdit({ ...NO_GUIDES, op: 'new' });
    expect(apart.chosenOp()).toEqual(['New']);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ op: 'new', exclude: EXCLUDE });
    apart.apply();
    await vi.advanceTimersByTimeAsync(0);
    // Untouched, .new() stays as written.
    expect(applies().at(-1)).toEqual(EDIT);

    const rejoined = await openEdit({ ...NO_GUIDES, op: 'new' });
    rejoined.op('Join');
    rejoined.apply();
    await vi.advanceTimersByTimeAsync(0);
    // 'add' takes .new() out.
    expect(applies().at(-1)).toEqual({ ...EDIT, op: 'add' });

    // The edited statement's New is not the next fill's: a new one opens on Join.
    rejoined.service.enter();
    expect(rejoined.chosenOp()).toEqual(['Join']);
  });

  it('previews a kept guide point the engine resolved to a vertex, as a picked vertex, and applies the statement untouched', async () => {
    const resolved = { ...SOURCES, guides: [{ kind: 'entities', entities: [{ shapeId: 'block-solid', sub: { type: 'vertex', index: 3 } }] }, { kind: 'sketch', ...at(2) }] };
    const rig = await openEdit({}, resolved);
    expect(rig.chips('guides')).toEqual(['Vertex · Extrude 2', 'Sketch 1']);
    expect(server.bodies('api/feature-ghost').at(-1)).toMatchObject({
      feature: 'fill',
      guides: [{ kind: 'vertex', shapeId: 'block-solid', index: 3 }, { kind: 'statement', filePath: FILE, line: 2 }],
      exclude: EXCLUDE,
    });
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual(EDIT);
  });

  it('switched to Position, sends the continuity alone: the statement drops its adjacent faces, and the guides stay', async () => {
    const rig = await openEdit({}, SOURCES);
    expect(rig.chips('guides')).toEqual(['block.endEdges(0).start()', 'Sketch 1']);
    rig.continuity('Position');
    expect(rig.adjacentShown()).toBe(false);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, continuity: 'g0' });
    expect(applies().at(-1)).not.toHaveProperty('adjacent');
    expect(applies().at(-1)).not.toHaveProperty('guides');

    // A preview at Position reads no adjacent faces either.
    const preview = await openEdit();
    preview.continuity('Position');
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ continuity: 'g0', adjacent: [], exclude: EXCLUDE });
  });

  it('sends a re-picked row whole with the boundary for an edge or a face, and an emptied optional row as an empty list', async () => {
    const boundary = await openEdit();
    // A pick starts from what the statement has.
    boundary.click(edge(6));
    expect(boundary.chips('boundary')).toEqual(['Edge · Extrude 2', 'Edge · Extrude 2', 'Bridge 1', 'Edge · Extrude 2']);
    boundary.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, before: BOUNDARY, boundary: [...blockEdges(4, 5), BRIDGE_PICK, ...blockEdges(6)] });

    const adjacent = await openEdit();
    adjacent.arm('adjacent');
    adjacent.click(face(1));
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ adjacent: blockFaces(3), exclude: EXCLUDE });
    adjacent.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, before: BOUNDARY, adjacent: blockFaces(3) });

    // Emptied by its ✕, Adjacent faces goes out of the statement: the fill is back on a surface's rim faces.
    const emptied = await openEdit();
    emptied.remove('adjacent', 0);
    expect(emptied.chips('adjacent')).toEqual([]);
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ adjacent: [], exclude: EXCLUDE });
    emptied.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, adjacent: [] });

    // The boundary is needed: emptied, the row says what it wants.
    const none = await openEdit();
    none.remove('boundary', 0);
    none.remove('boundary', 0);
    none.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(none.message()).toBe('Pick the boundary: the edges and curves that form one closed loop.');
  });

  it('keeps each guide as written by its place, a point among them, adding a vertex after them and taking one out', async () => {
    const rig = await openEdit({}, SOURCES);
    expect(rig.chips('guides')).toEqual(['block.endEdges(0).start()', 'Sketch 1']);
    rig.arm('guides');
    rig.click(vertex(6));
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({
      ...EDIT,
      before: BOUNDARY,
      guides: [{ kind: 'verbatim', sourceIndex: 0 }, { kind: 'verbatim', sourceIndex: 1 }, { kind: 'vertex', shapeId: 'block-solid', index: 6 }],
    });

    // The point taken out: the guide left is kept by its place and needs no boundary.
    const fewer = await openEdit({}, SOURCES);
    fewer.remove('guides', 0);
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ guides: [SKETCH_GHOST], exclude: EXCLUDE });
    fewer.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, guides: [{ kind: 'verbatim', sourceIndex: 1 }] });

    // Both taken out: `.guides()` leaves the statement.
    const none = await openEdit({}, SOURCES);
    none.remove('guides', 0);
    none.remove('guides', 0);
    none.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, guides: [] });
  });

  it('draws no preview while it keeps a guide written as a point, which the preview cannot address', async () => {
    const rig = await openEdit({}, SOURCES);
    expect(server.count('api/feature-ghost')).toBe(0);
    rig.remove('guides', 0);
    await vi.advanceTimersByTimeAsync(300);
    expect(server.count('api/feature-ghost')).toBe(1);
  });

  it('opens on the warnings its row carries, until the engine answers for the values on show', async () => {
    let answer: () => unknown = () => new Promise(() => {});
    server.routes.set('api/feature-ghost', () => answer());
    const objects = scene({ warnings: [OFF_TANGENT, NO_CURVATURE] });
    server.routes.set('api/feature/sources', () => NO_GUIDE_SOURCES);
    const rig = mount(objects);
    rig.service.enterEdit(TARGET, { ...PARSED, ...NO_GUIDES }, INFO);
    expect(rig.warnings()).toEqual([OFF_TANGENT, NO_CURVATURE]);
    await vi.advanceTimersByTimeAsync(0);
    // Rolled back to just before the statement, with no preview yet: they are still the row's.
    rig.service.handleSceneRendered(objects, 4, true);
    expect(rig.warnings()).toEqual([OFF_TANGENT, NO_CURVATURE]);

    // The engine's answer for what the dialog holds replaces them.
    answer = () => ({ ...SURFACE, warnings: [OFF_TANGENT] });
    rig.continuity('Curvature');
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.warnings()).toEqual([OFF_TANGENT]);
    answer = () => SURFACE;
    rig.continuity('Tangent');
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.warnings()).toEqual([]);

    // A fill that built clean opens on none.
    const clean = await openEdit();
    expect(clean.warnings()).toEqual([]);
  });

  it('opens from a fill row through the registry, and a statement the server cannot edit says why', async () => {
    server.routes.set('api/feature/sources', () => SOURCES);
    const rig = mount(scene({}));
    const registry = new FeatureDialogRegistry();
    // Every other dialog a stand-in that is never open: only the routing is read.
    const idle = { isActive: false, isEditing: false, isPicking: false, sketchUISuspended: false, exit: () => {}, handleSceneRendered: () => {} };
    const others = new Proxy({} as Record<string, unknown>, { get: (_target, key) => key === 'fill' ? rig.service : idle });
    PartFeatureDialogs.register(registry, others as unknown as PartDialogServices);

    expect(registry.editsRowType('fill')).toBe(true);
    const dialog = registry.forStatement(PARSED)!;
    expect(dialog.id).toBe('fill');
    dialog.enterEdit!(TARGET, PARSED, INFO, rowOf('fl'));
    expect(rig.service.isEditing).toBe(true);
    expect(rig.chips('boundary')).toEqual(['block.endEdges()', 'br']);

    const REASON = 'fill() takes its boundary as arguments — edit it in the source';
    server.routes.set('api/feature/parse', () => ({ error: REASON }));
    expect(await parseFeatureAt(TARGET)).toEqual({ ok: false, reason: REASON });
  });
});
