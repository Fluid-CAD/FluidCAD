// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import { parseFeatureAt, setActivePartProvider, type FeatureEditTarget, type GhostSolid, type SelectionGroup } from '../src/api';
import { FeatureGhostOverlay } from '../src/interactive/create-feature/feature-ghost';
import type { OperandRowHooks } from '../src/interactive/create-feature/operand-row-service';
import { DISTANCE_HINT } from '../src/interactive/create-feature/offset-surface-panel';
import { OffsetSurfaceFeatureService } from '../src/interactive/create-feature/offset-surface-service';
import { ToolMenu } from '../src/interactive/create-feature/tool-menu';
import { FeatureDialogRegistry, type ParsedFeatureOf } from '../src/interactive/feature-dialog-registry';
import { FEATURES, FEATURE_ORDER } from '../src/interactive/modify-pick/feature-config';
import { ModifyPickService } from '../src/interactive/modify-pick/modify-pick-service';
import { PartFeatureDialogs, type PartDialogServices } from '../src/interactive/part-feature-dialogs';
import { Navbar } from '../src/ui/navbar';
import { toolIndex } from '../src/ui/quick-find/tool-index';
import { TOOLBAR_BTN_ACTIVE, TOOLBAR_BTN_BASE } from '../src/ui/toolbar-styles';
import type { SceneObjectRender } from '../src/types';
import type { SelectedEntity, Viewer } from '../src/viewer';
import { FakeSelectionServer } from './fixtures/fake-selection-server';

// The Offset dialog of the Surfaces menu: `offset(distance, ...faces)`
// outside a sketch, a surface at a constant distance from faces, a copy of
// them at zero. A surface row (Faces) takes a surface whole and a face of a
// solid as that face; the Distance field takes a length or an expression,
// its sign the side, zero a copy. The surface previews as a surface, and the
// engine's refusal reads in the dialog. A timeline double-click on an
// offset-surface row reopens it on the statement, one kept chip per face
// argument — "Current: last selection" for a statement that names none —,
// and Apply sends only what changed. The old face Offset tool, its toolbar
// group and its Quick Find entry are gone. The dialog talks to a stubbed
// network (FakeSelectionServer): the shared worker would bind it to another
// test file's api mock.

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
const services: OffsetSurfaceFeatureService[] = [];
const unregister: (() => void)[] = [];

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
  for (const off of unregister.splice(0)) {
    off();
  }
  setActivePartProvider(() => null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

const FILE = '/ws/cover.part.js';
const at = (line: number, column = 0) => ({ filePath: FILE, line, column });
const MESH = [{ vertices: [0, 0, 0, 1, 0, 0], normals: [], indices: [0, 1] }];
/** A surface of one face: a click on it is its whole statement. */
const ONE_FACE = [[0]];
const face = (index: number, shapeId = 'block-solid'): SelectedEntity => ({ shapeId, sub: { type: 'face', index } });
const edge = (index: number, shapeId = 'block-solid'): SelectedEntity => ({ shapeId, sub: { type: 'edge', index } });

/** An extruded surface, a block, a loaded surface and, with `withOffset`, the offset surface an edit opens over. */
function scene(withOffset = false): SceneObjectRender[] {
  return [
    {
      id: 'sheet', type: 'extrude', name: 'Extrude 1', ownShapes: [], sourceLocation: at(3),
      sceneShapes: [{ shapeId: 'sheet-surface', shapeType: 'surface', meshes: MESH, faceVertices: ONE_FACE }],
    },
    {
      id: 'block', type: 'extrude', name: 'Extrude 2', ownShapes: [], sourceLocation: at(5),
      sceneShapes: [{ shapeId: 'block-solid', shapeType: 'solid', meshes: MESH }],
    },
    {
      id: 'wing', type: 'load', name: 'Load 1', ownShapes: [], sourceLocation: at(6),
      sceneShapes: [{ shapeId: 'wing-surface', shapeType: 'surface', meshes: MESH, faceVertices: ONE_FACE }],
    },
    ...(withOffset ? [{
      id: 'os', type: 'offset-surface', name: 'Offset Surface 1', ownShapes: [], sourceLocation: at(9),
      sceneShapes: [{ shapeId: 'os-surface', shapeType: 'surface', meshes: MESH, faceVertices: ONE_FACE }],
    }] : []),
  ] as unknown as SceneObjectRender[];
}
const rowOf = (id: string) => scene(true).find(o => o.id === id)!;

/** A viewer that records the highlight and the pick channels over a real scene graph; every other call is a no-op. */
function stubViewer() {
  const highlights: { entities: SelectedEntity[]; wireIds: string[]; shapeIds: string[]; planeQuadIds: string[] }[] = [];
  const graph = new Scene();
  const base: Record<string, unknown> = {
    pickFilter: 'all',
    pickSketchWires: false,
    pickAxes: false,
    pickPlanes: false,
    pickVertices: false,
    sceneIsEmpty: false,
    missedSketchRender: false,
    isRegionPicking: false,
    currentSceneObjects: [],
    sceneContext: {
      scene: graph,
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

/**
 * The bar as main.ts builds it: the Curves menu with its Offset, and the
 * Surfaces menu with Thicken first and Offset after it, the dialog opened
 * from its cell.
 */
function mount(objects: SceneObjectRender[] = scene(), hooks: OperandRowHooks = {}) {
  unmount();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const navbar = new Navbar(container);
  navbar.addGroup('create', { immune: true });
  navbar.addGroup('transform');
  const menu = (group: 'curves' | 'surfaces', label: string, bench: string) => {
    const tools = new ToolMenu(navbar, {
      group, before: 'transform', label, icon: group, tip: `${bench} tools`, tool: group, bench,
      quickFindPrefix: 'part', emptyText: 'No tools yet',
    });
    menus.push(tools);
    return tools;
  };
  const curves = menu('curves', 'Curves', 'Curves');
  curves.add({ id: 'offset-curve', label: 'Offset', iconSrc: 'icons/offset-curve.png', tip: 'Offset a curve along faces', order: 30 });
  const surfaces = menu('surfaces', 'Surfaces', 'Surfaces');
  // Added ahead of Thicken: the menu orders its cells, not their construction.
  const cell = surfaces.add({
    id: 'offset-surface',
    label: 'Offset',
    iconSrc: 'icons/offset-surface.png',
    tip: 'Offset faces into a new surface',
    order: 20,
  });
  surfaces.add({ id: 'thicken', label: 'Thicken', iconSrc: 'icons/thicken.png', tip: 'Give a surface a thickness', order: 10 });
  const { viewer, highlights, channels } = stubViewer();
  const service = new OffsetSurfaceFeatureService(container, viewer, navbar, cell, hooks);
  services.push(service);
  service.update(objects);

  const menuButton = container.querySelector<HTMLElement>('[data-tool="surfaces"] button')!;
  const cellButton = () => {
    if (!surfaces.isOpen) {
      menuButton.click();
    }
    return document.querySelector<HTMLButtonElement>('[data-role="surfaces-menu"] [data-tool="offset-surface"] button')!;
  };
  const panel = () => document.getElementById('fluidcad-offset-surface-panel')!;
  const chips = () =>
    [...panel().querySelectorAll<HTMLElement>('[data-role="faces-slot"] span.truncate[title]')].map(el => el.textContent);
  const remove = (index: number) =>
    panel().querySelectorAll<HTMLButtonElement>('[data-role="faces-slot"] button[title="Remove this selection"]')[index].click();
  const message = () => panel().querySelector('[data-role="message"]')!.textContent;
  const distanceInput = () => panel().querySelector<HTMLInputElement>('[data-role="distance"]')!;
  /** Type into the Distance field, as the user does: the text, then the input event. */
  const typeDistance = (text: string) => {
    distanceInput().value = text;
    distanceInput().dispatchEvent(new Event('input', { bubbles: true }));
  };
  const apply = () => panel().querySelector<HTMLButtonElement>('[data-role="apply"]')!.click();
  const click = (entity: SelectedEntity) => service.handleClick(entity.shapeId, entity.sub);
  return {
    container, curves, surfaces, cell, service, highlights, channels, menuButton, cellButton, panel, chips, remove,
    message, distanceInput, typeDistance, apply, click,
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

/** The ghost route's answer: the offset, as a surface. */
const SURFACE = { success: true, solids: [{ kind: 'surface', meshes: PATCH }] };

/** The surface on every wire, picked whole. */
const SHEET_PICK = { kind: 'statement', ...at(3) };
const SHEET_GHOST = { kind: 'statement', filePath: FILE, line: 3 };
const blockFaces = (...indexes: number[]) => indexes.map(index => ({ kind: 'face', shapeId: 'block-solid', index }));

describe('Offset in the Surfaces menu', () => {
  it('is the menu\'s cell after Thicken, opens the Offset surface dialog and reads as armed while it is open', () => {
    const { surfaces, cell, service, menuButton, cellButton, panel } = mount();
    menuButton.click();
    expect([...document.querySelectorAll<HTMLElement>('[data-role="surfaces-menu"] [data-tool]')]
      .map(el => el.dataset.tool)).toEqual(['thicken', 'offset-surface']);
    expect(cellButton().textContent).toBe('Offset');

    cellButton().click();
    expect(service.isActive).toBe(true);
    expect(surfaces.isOpen).toBe(false);
    expect(cell.active).toBe(true);
    expect(menuButton.className).toBe(TOOLBAR_BTN_ACTIVE);
    expect(panel().classList.contains('hidden')).toBe(false);
    for (const label of ['Offset surface', 'Faces', 'Distance', DISTANCE_HINT]) {
      expect(panel().textContent).toContain(label);
    }
    expect(DISTANCE_HINT).toContain('zero copies the faces');

    cellButton().click();
    expect(service.isActive).toBe(false);
    expect(menuButton.className).toBe(TOOLBAR_BTN_BASE);
  });

  it('greys its cell until the scene holds a body, a solid or a surface', () => {
    const { service, cell, cellButton } = mount([]);
    expect(cell.disabled).toBe(true);
    expect(cellButton().disabled).toBe(true);
    expect(toolIndex.get('part:offset-surface')!.isDisabled!()).toBe(true);
    service.update(scene().filter(o => o.id === 'wing'));
    expect(cellButton().disabled).toBe(false);
    service.update(scene().filter(o => o.id === 'block'));
    expect(cellButton().disabled).toBe(false);
  });

  it('is run by Quick Find as part:offset-surface under Surfaces, and found by offset face, copy face, parallel surface and extract surface', () => {
    const { service } = mount();
    const entry = toolIndex.get('part:offset-surface')!;
    expect(entry.bench).toBe('Surfaces');
    expect(entry.tip).toBe('Offset faces into a new surface');
    expect(entry.iconSrc).toBe('icons/offset-surface.png');
    for (const word of ['offset face', 'copy face', 'parallel surface', 'extract surface']) {
      expect(toolIndex.search(word).map(match => match.tool.id), word).toContain('part:offset-surface');
    }
    entry.run();
    expect(service.isActive).toBe(true);
    expect(entry.isActive!()).toBe(true);
  });

  it('is found by "offset" with Curves › Offset outside a sketch, where no old face Offset is left, and inside one only the sketch\'s Offset is', () => {
    const { curves, surfaces } = mount();
    // The sketch toolbar's Offset tool, as it registers itself: it shows only in a sketch.
    let sketching = false;
    unregister.push(toolIndex.register({
      id: 'sketch:offset', label: 'Offset', tip: 'Offset', bench: 'Sketch', iconSrc: 'icons/offset.png',
      keywords: ['parallel', 'inset', 'outset'], isAvailable: () => sketching, run: () => {},
    }));
    const found = (query: string) => toolIndex.search(query).map(match => match.tool.id);
    expect(found('offset')).toEqual(expect.arrayContaining(['part:offset-surface', 'part:offset-curve']));
    expect(found('offset')).not.toContain('sketch:offset');
    expect(toolIndex.get('part:offset')).toBeNull();
    // Thicken is found by its own name, and the offset no longer by it.
    expect(found('thicken')).not.toContain('part:offset-surface');

    // A sketch up: the menus leave the bar with the other part tools.
    sketching = true;
    curves.setSketchHidden(true);
    surfaces.setSketchHidden(true);
    expect(found('offset')).toEqual(['sketch:offset']);
  });
});

describe('the old face Offset tool', () => {
  it('is gone: the modify tools have no Offset kind, button or toolbar group, and main.ts mounts none', () => {
    expect(FEATURE_ORDER).toEqual(['sketch', 'fillet', 'chamfer', 'shell']);
    expect(Object.keys(FEATURES)).not.toContain('offset');

    const container = document.createElement('div');
    document.body.appendChild(container);
    const navbar = new Navbar(container);
    const { viewer } = stubViewer();
    const listed = new Set(toolIndex.all());
    const modify = new ModifyPickService(container, viewer, navbar);
    // Its buttons list themselves in Quick Find: out again after the test.
    unregister.push(...toolIndex.all().filter(tool => !listed.has(tool)).map(tool => toolIndex.register(tool)));
    // A solid in the scene: what the old button needed, besides a highlighted face.
    modify.update(scene().filter(o => o.id === 'block'));
    expect(navbar.getGroup('offset')).toBeNull();
    expect([...container.querySelectorAll('button')].map(button => button.textContent?.trim())).not.toContain('Offset');
    expect(toolIndex.get('part:fillet')).not.toBeNull();
    expect(toolIndex.get('part:offset')).toBeNull();
    expect('mountOffsetButton' in modify).toBe(false);
    expect('noteNeutralSelection' in modify).toBe(false);

    const main = readFileSync(resolve(import.meta.dirname, '../src/main.ts'), 'utf8');
    expect(main).not.toMatch(/mountOffsetButton|noteNeutralSelection|addGroup\('offset'/);
  });
});

describe('the Offset surface dialog — picks', () => {
  it('opens with Faces armed, taking a surface whole and a face of a solid as that face', () => {
    const { service, channels, chips, click } = mount();
    service.enter();
    const panel = service.dialogPanel;
    expect(panel.armedRow).toBe('faces');
    // A surface row: faces.
    expect(channels).toMatchObject({ pickFilter: 'face', pickSketchWires: false });

    click(face(0, 'sheet-surface'));
    click(face(2));
    expect(chips()).toEqual(['Extrude 1', 'Picked face']);
    // An edge is no face; the row stays armed for more.
    click(edge(4));
    expect(chips()).toEqual(['Extrude 1', 'Picked face']);
    expect(panel.armedRow).toBe('faces');
    // A click on what it holds takes it back off.
    click(face(1, 'sheet-surface'));
    expect(chips()).toEqual(['Picked face']);
  });

  it('takes a face of a surface of several faces as that face, and sends it as a face', async () => {
    const rig = mount(scene().map(o => o.id === 'wing' ? { ...o, sceneShapes: [{ ...o.sceneShapes[0], faceVertices: [[0], [1], [2]] }] } : o));
    rig.service.enter();
    rig.click(face(1, 'wing-surface'));
    expect(rig.chips()).toEqual(['Picked face']);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toMatchObject({ faces: [{ kind: 'face', shapeId: 'wing-surface', index: 1 }] });
  });

  it('takes a surface\'s timeline row, and refuses a solid\'s in the row\'s words', () => {
    const { service, chips, message } = mount();
    service.enter();
    expect(service.handleTimelinePick(rowOf('block'))).toBe(true);
    expect(message()).toContain('Extrude 2 holds no surface');
    expect(service.handleTimelinePick(rowOf('wing'))).toBe(true);
    expect(chips()).toEqual(['Load 1']);
  });

  it('grows Faces by a face\'s bucket on a double-click and by a right-click group, as plain faces', async () => {
    server.bucket = () => ({ members: [face(1), face(2), face(3), face(4)] });
    server.groups = [{ kind: 'loop', label: 'Side Faces', members: [face(1), face(2), face(3), face(4)] }] as SelectionGroup[];
    const { container, service, chips, click } = mount();
    service.enter();
    click(face(2));
    await service.handleDoubleClick('block-solid', face(2).sub);
    expect(chips()).toHaveLength(4);

    service.handleContextMenu('block-solid', face(5).sub, 10, 10);
    await vi.advanceTimersByTimeAsync(0);
    const items = [...container.querySelectorAll<HTMLButtonElement>('#fluidcad-offset-surface-select-menu button')];
    expect(items.map(item => item.textContent)).toEqual(['Side Faces (4)']);
    items[0].click();
    expect(chips()).toHaveLength(4);
  });

  it('fills Faces from a selection made before it opened, all of it or none', () => {
    const faces = mount(scene(), { onEnter: () => ({ seed: [face(0, 'sheet-surface'), face(2), face(3)] }) });
    faces.service.enter();
    expect(faces.chips()).toEqual(['Extrude 1', 'Picked face', 'Picked face']);

    // An edge among them is nothing a surface row takes: the row opens empty.
    const mixed = mount(scene(), { onEnter: () => ({ seed: [face(2), edge(4)] }) });
    mixed.service.enter();
    expect(mixed.chips()).toEqual([]);
    expect(mixed.service.dialogPanel.armedRow).toBe('faces');
  });
});

describe('the Offset surface dialog — requests', () => {
  it('applies a surface whole with the default distance, and refuses an Apply with nothing picked', async () => {
    const rig = mount();
    rig.service.enter();
    expect(rig.distanceInput().value).toBe('1');
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe('Pick the faces to offset: faces of a solid, or surfaces.');
    expect(applies()).toEqual([]);

    rig.click(face(0, 'sheet-surface'));
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ feature: 'offset-surface', distance: 1, faces: [SHEET_PICK] }]);
    expect(rig.service.isActive).toBe(false);
  });

  it('applies faces of a solid and a surface in pick order, at a negative distance and at zero', async () => {
    const rig = mount();
    rig.service.enter();
    rig.click(face(2));
    rig.click(face(3));
    rig.service.handleTimelinePick(rowOf('wing'));
    rig.typeDistance('-2');
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({
      feature: 'offset-surface', distance: -2, faces: [...blockFaces(2, 3), { kind: 'statement', ...at(6) }],
    });

    // Zero is a copy of the faces: taken, not refused.
    const copy = mount();
    copy.service.enter();
    copy.click(face(0, 'sheet-surface'));
    copy.typeDistance('0');
    copy.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(copy.message()).toBe('');
    expect(applies().at(-1)).toEqual({ feature: 'offset-surface', distance: 0, faces: [SHEET_PICK] });
  });

  it('writes an expression distance with the declaration of a new name, read where the statement lands', async () => {
    const PART = { filePath: FILE, line: 1, column: 0 };
    setActivePartProvider(() => PART);
    server.routes.set('api/scope-variables', () => ({ variables: [{ name: 'gap', initializer: '2', numeric: true }] }));
    server.routes.set('api/feature-ghost', () => SURFACE);
    const rig = mount();
    rig.service.enter();
    expect(server.bodies('api/scope-variables')).toEqual([{ sketchSourceLine: null, part: PART }]);
    rig.click(face(0, 'sheet-surface'));
    rig.typeDistance('-gap');
    await vi.advanceTimersByTimeAsync(300);
    expect(server.bodies('api/feature-ghost').at(-1)).toMatchObject({
      distance: '-gap', valueScope: { kind: 'append', ...PART },
    });

    rig.typeDistance('skin = 3');
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({
      feature: 'offset-surface', distance: 'skin', faces: [SHEET_PICK],
      newVariables: [{ name: 'skin', initializer: expect.stringContaining('3') }],
    });
  });

  it('refuses an empty or unreadable distance in the dialog, previewing nothing and sending nothing', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE);
    const rig = mount();
    rig.service.enter();
    rig.click(face(0, 'sheet-surface'));
    rig.typeDistance('');
    await vi.advanceTimersByTimeAsync(300);
    expect(server.count('api/apply-feature')).toBe(0);
    expect(server.count('api/feature-ghost')).toBe(0);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe('Enter a distance.');
    rig.typeDistance('class = 3');
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe("Enter a valid distance — 'class' is not a valid name.");
    expect(applies()).toEqual([]);
  });
});

describe('the Offset surface dialog — preview', () => {
  it('previews the surface once a face is picked, following the distance through zero and below', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE);
    const set = vi.spyOn(FeatureGhostOverlay.prototype, 'set');
    const rig = mount();
    rig.service.enter();
    await vi.advanceTimersByTimeAsync(300);
    expect(server.count('api/feature-ghost')).toBe(0);

    rig.click(face(0, 'sheet-surface'));
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/apply-feature').at(-1)).toEqual({
      feature: 'offset-surface', distance: 1, faces: [SHEET_PICK], preview: true,
    });
    expect(sent('api/feature-ghost')).toEqual([{ feature: 'offset-surface', distance: 1, faces: [SHEET_GHOST] }]);
    expect(set).toHaveBeenLastCalledWith(SURFACE.solids, 'wire');

    rig.typeDistance('0');
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toEqual({ feature: 'offset-surface', distance: 0, faces: [SHEET_GHOST] });
    rig.typeDistance('-2');
    rig.click(face(4));
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toEqual({
      feature: 'offset-surface', distance: -2, faces: [SHEET_GHOST, ...blockFaces(4)],
    });
  });

  it('shows the engine\'s refusal in the dialog, and clears quietly on one it does not mark', async () => {
    const BEND = 'offset: the distance is larger than the faces\' tightest bend allows on this side.';
    server.routes.set('api/feature-ghost', () => ({ success: false, surface: true, reason: BEND }));
    const clear = vi.spyOn(FeatureGhostOverlay.prototype, 'clear');
    const rig = mount();
    rig.service.enter();
    rig.click(face(0, 'sheet-surface'));
    rig.typeDistance('-30');
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.message()).toBe(BEND);
    // A change clears it; the next answer says its own.
    rig.typeDistance('1');
    expect(rig.message()).toBe('');

    server.routes.set('api/feature-ghost', () => ({ success: false, reason: 'Those picks are not in the rendered scene.' }));
    clear.mockClear();
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.message()).toBe('');
    expect(clear).toHaveBeenCalled();
  });
});

describe('editing an offset surface', () => {
  const TARGET: FeatureEditTarget = at(9);
  const PARSED = {
    feature: 'offset-surface',
    distance: 2,
    distanceArg: '2',
    facesTexts: ['sheet', 'block.sideFaces()'],
    facesRefs: [{ line: 3, column: 0 }, null],
    facesArg: 'sheet, block.sideFaces()',
  } as ParsedFeatureOf<'offset-surface'>;
  const SOURCES = {
    ok: true,
    feature: 'offset-surface',
    faces: [{ kind: 'sketch', ...at(3) }, { kind: 'entities', entities: [face(1), face(3)] }],
  };
  // The offset is the scene's fourth row: the session rolls back to just before it.
  const INFO = { index: 3, type: 'offset-surface', expectedStatement: "offset(2, sheet, block.sideFaces()).name('Offset Surface 1')" };
  const BOUNDARY = { index: 3, type: 'offset-surface', line: 9, column: 0 };
  const EDIT = { feature: 'offset-surface', edit: TARGET, expectedStatement: INFO.expectedStatement };
  const EXCLUDE = { filePath: FILE, line: 9 };

  /** Open the dialog over the offset, the engine resolving its faces, and land at the boundary. */
  async function openEdit(parsed: Partial<typeof PARSED> = {}, sources: unknown = SOURCES) {
    server.routes.set('api/feature/sources', () => sources);
    server.routes.set('api/feature-ghost', () => SURFACE);
    const rig = mount(scene(true));
    rig.service.enterEdit(TARGET, { ...PARSED, ...parsed }, INFO);
    await vi.advanceTimersByTimeAsync(0);
    rig.service.handleSceneRendered(scene(true), 2, true);
    await vi.advanceTimersByTimeAsync(300);
    return rig;
  }

  it('reopens on one kept chip per face argument and the distance as written, previewing the faces as they were', async () => {
    const rig = await openEdit();
    expect(rig.panel().textContent).toContain('Edit offset surface');
    expect(rig.chips()).toEqual(['sheet', 'block.sideFaces()']);
    expect(rig.distanceInput().value).toBe('2');
    expect(server.bodies('api/feature/sources')).toEqual([{ before: BOUNDARY }]);
    expect(rig.highlights.at(-1)).toMatchObject({ entities: [face(1), face(3)], shapeIds: ['sheet-surface'] });
    expect(server.bodies('api/feature-ghost').at(-1)).toEqual({
      feature: 'offset-surface',
      distance: 2,
      faces: [SHEET_GHOST, ...blockFaces(1, 3)],
      exclude: EXCLUDE,
      valueScope: { kind: 'statement', ...TARGET },
    });
  });

  it('applies an untouched edit with nothing but the statement, and a new distance alone, zero included', async () => {
    const untouched = await openEdit();
    untouched.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([EDIT]);
    expect(untouched.service.isActive).toBe(false);

    const further = await openEdit();
    further.typeDistance('-3');
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ distance: -3, exclude: EXCLUDE });
    further.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, distance: -3 });

    const copy = await openEdit();
    copy.typeDistance('0');
    copy.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, distance: 0 });
  });

  it('sends the faces whole once they changed, the statement\'s own kept by their place, with the boundary for a face', async () => {
    const rig = await openEdit();
    rig.remove(0);
    rig.click(face(0, 'wing-surface'));
    expect(rig.chips()).toEqual(['block.sideFaces()', 'Load 1']);
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({
      faces: [...blockFaces(1, 3), { kind: 'statement', filePath: FILE, line: 6 }],
      exclude: EXCLUDE,
    });
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({
      ...EDIT, faces: [{ kind: 'verbatim', sourceIndex: 1 }, { kind: 'statement', ...at(6) }],
    });

    const faces = await openEdit();
    faces.click(face(5));
    faces.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({
      ...EDIT,
      before: BOUNDARY,
      faces: [{ kind: 'verbatim', sourceIndex: 0 }, { kind: 'verbatim', sourceIndex: 1 }, { kind: 'face', shapeId: 'block-solid', index: 5 }],
    });
  });

  describe('a statement that names no faces', () => {
    // `select(…)` then `offset(2)`: the engine resolves the one slot, the selection.
    const NONE = { facesTexts: [], facesRefs: [], facesArg: '' };
    const SELECTION_SOURCES = { ok: true, feature: 'offset-surface', faces: [{ kind: 'entities', entities: [face(1), face(2)] }] };

    it('reopens on "Current: last selection", lit and previewed as the selection, and keeps it on Apply', async () => {
      const rig = await openEdit(NONE, SELECTION_SOURCES);
      expect(rig.chips()).toEqual(['Current: last selection']);
      expect(rig.highlights.at(-1)).toMatchObject({ entities: [face(1), face(2)] });
      expect(server.bodies('api/feature-ghost').at(-1)).toMatchObject({ faces: blockFaces(1, 2), exclude: EXCLUDE });

      rig.typeDistance('4');
      rig.apply();
      await vi.advanceTimersByTimeAsync(0);
      // The faces are left out: the statement keeps offsetting the selection before it.
      expect(applies().at(-1)).toEqual({ ...EDIT, distance: 4 });
      expect(applies().at(-1)).not.toHaveProperty('faces');
    });

    it('starts a pick from the selection, and sends the faces as picks once the user changed them', async () => {
      const rig = await openEdit(NONE, SELECTION_SOURCES);
      rig.click(face(3));
      expect(rig.chips()).toEqual(['Picked face', 'Picked face', 'Picked face']);
      rig.apply();
      await vi.advanceTimersByTimeAsync(0);
      expect(applies().at(-1)).toEqual({ ...EDIT, before: BOUNDARY, faces: blockFaces(1, 2, 3) });

      // Emptied by its ✕, the row says what it needs.
      const emptied = await openEdit(NONE, SELECTION_SOURCES);
      emptied.remove(0);
      emptied.apply();
      await vi.advanceTimersByTimeAsync(0);
      expect(emptied.message()).toBe('Pick the faces to offset: faces of a solid, or surfaces.');
    });
  });

  it('opens from an offset-surface row through the registry, and a statement the server cannot edit says why', async () => {
    server.routes.set('api/feature/sources', () => SOURCES);
    const rig = mount(scene(true));
    const registry = new FeatureDialogRegistry();
    // Every other dialog a stand-in that is never open: only the routing is read.
    const idle = { isActive: false, isEditing: false, isPicking: false, sketchUISuspended: false, exit: () => {}, handleSceneRendered: () => {} };
    const others = new Proxy({} as Record<string, unknown>, { get: (_target, key) => key === 'offsetSurface' ? rig.service : idle });
    PartFeatureDialogs.register(registry, others as unknown as PartDialogServices);

    expect(registry.editsRowType('offset-surface')).toBe(true);
    // The sketch tool's offset rows edit on the sketch rails, not here.
    expect(registry.editsRowType('offset')).toBe(false);
    const dialog = registry.forStatement(PARSED)!;
    expect(dialog.id).toBe('offset-surface');
    dialog.enterEdit!(TARGET, PARSED, INFO, rowOf('os'));
    expect(rig.service.isEditing).toBe(true);
    expect(rig.chips()).toEqual(['sheet', 'block.sideFaces()']);

    const REASON = 'offset() takes the distance and then the faces — edit it in the source';
    server.routes.set('api/feature/parse', () => ({ error: REASON }));
    expect(await parseFeatureAt(TARGET)).toEqual({ ok: false, reason: REASON });
  });
});
