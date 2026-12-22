// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Mesh, MeshPhongMaterial, Object3D, PerspectiveCamera, Scene } from 'three';
import { parseFeatureAt, setActivePartProvider, type FeatureEditTarget, type GhostSolid, type SelectionGroup } from '../src/api';
import { FeatureGhostOverlay } from '../src/interactive/create-feature/feature-ghost';
import type { OperandRowHooks } from '../src/interactive/create-feature/operand-row-service';
import { THICKNESS_HINT } from '../src/interactive/create-feature/thicken-panel';
import { ThickenFeatureService } from '../src/interactive/create-feature/thicken-service';
import { ToolMenu } from '../src/interactive/create-feature/tool-menu';
import { FeatureDialogRegistry, type ParsedFeatureOf } from '../src/interactive/feature-dialog-registry';
import { PartFeatureDialogs, type PartDialogServices } from '../src/interactive/part-feature-dialogs';
import { themeColors } from '../src/scene/theme-colors';
import { Navbar } from '../src/ui/navbar';
import { toolIndex } from '../src/ui/quick-find/tool-index';
import { TOOLBAR_BTN_ACTIVE, TOOLBAR_BTN_BASE } from '../src/ui/toolbar-styles';
import type { SceneObjectRender } from '../src/types';
import type { SelectedEntity, Viewer } from '../src/viewer';
import { FakeSelectionServer } from './fixtures/fake-selection-server';

// The Thicken dialog of the Surfaces menu: `thicken(thickness, surfaces)`, a
// surface given a thickness and so turned into a solid, fused (Add), cut out
// (Remove) or kept apart (New). A surface row (Surfaces) takes a surface
// whole and a face of a solid as that face; the Thickness field takes a
// length or an expression, its sign the side; Symmetric puts half to each
// side; Scope narrows the boolean and hides for New. The solid previews in
// the colour of the material it adds or removes, and the engine's refusal
// reads in the dialog. A timeline double-click on a thicken row reopens it
// on the statement, one kept chip per surface, and Apply sends only what
// changed. The dialog talks to a stubbed network (FakeSelectionServer): the
// shared worker would bind it to another test file's api mock.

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
const services: ThickenFeatureService[] = [];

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

const FILE = '/ws/shell.part.js';
const at = (line: number, column = 0) => ({ filePath: FILE, line, column });
const MESH = [{ vertices: [0, 0, 0, 1, 0, 0], normals: [], indices: [0, 1] }];
/** A surface of one face: a click on it is its whole statement. */
const ONE_FACE = [[0]];
const face = (index: number, shapeId = 'block-solid'): SelectedEntity => ({ shapeId, sub: { type: 'face', index } });
const edge = (index: number, shapeId = 'block-solid'): SelectedEntity => ({ shapeId, sub: { type: 'edge', index } });

/** An extruded surface, a block, a loaded surface, a plate and, with `withThicken`, the thicken an edit opens over. */
function scene(withThicken = false): SceneObjectRender[] {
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
    {
      id: 'plate', type: 'extrude', name: 'Extrude 3', ownShapes: [], sourceLocation: at(7),
      sceneShapes: [{ shapeId: 'plate-solid', shapeType: 'solid', meshes: MESH }],
    },
    ...(withThicken ? [{
      id: 'th', type: 'thicken', name: 'Thicken 1', ownShapes: [], sourceLocation: at(9),
      sceneShapes: [{ shapeId: 'th-solid', shapeType: 'solid', meshes: MESH }],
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
    missedSketchRender: false,
    isRegionPicking: false,
    sceneContext: { scene: graph, camera: new PerspectiveCamera(), requestRender: () => {} },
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
  return { viewer, highlights, channels: base, graph };
}

/** The bar as main.ts builds it: the Surfaces menu with Thicken, the dialog opened from its cell. */
function mount(objects: SceneObjectRender[] = scene(), hooks: OperandRowHooks = {}) {
  unmount();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const navbar = new Navbar(container);
  navbar.addGroup('create', { immune: true });
  navbar.addGroup('transform');
  const surfaces = new ToolMenu(navbar, {
    group: 'surfaces',
    before: 'transform',
    label: 'Surfaces',
    icon: 'surfaces',
    tip: 'Surface tools',
    tool: 'surfaces',
    bench: 'Surfaces',
    quickFindPrefix: 'part',
    emptyText: 'No tools yet',
  });
  menus.push(surfaces);
  const cell = surfaces.add({
    id: 'thicken',
    label: 'Thicken',
    iconSrc: 'icons/thicken.png',
    tip: 'Give a surface a thickness: make a solid of it',
    order: 10,
  });
  const { viewer, highlights, channels, graph } = stubViewer();
  const service = new ThickenFeatureService(container, viewer, navbar, cell, hooks);
  services.push(service);
  service.update(objects);

  const menuButton = container.querySelector<HTMLElement>('[data-tool="surfaces"] button')!;
  const cellButton = () => {
    if (!surfaces.isOpen) {
      menuButton.click();
    }
    return document.querySelector<HTMLButtonElement>('[data-role="surfaces-menu"] [data-tool="thicken"] button')!;
  };
  const panel = () => document.getElementById('fluidcad-thicken-panel')!;
  const chips = (row: 'surfaces' | 'scope') =>
    [...panel().querySelectorAll<HTMLElement>(`[data-role="${row}-slot"] span.truncate[title]`)].map(el => el.textContent);
  const remove = (row: 'surfaces' | 'scope', index: number) =>
    panel().querySelectorAll<HTMLButtonElement>(`[data-role="${row}-slot"] button[title="Remove this selection"]`)[index].click();
  const message = () => panel().querySelector('[data-role="message"]')!.textContent;
  const armSurfaces = () => panel().querySelector<HTMLElement>('[data-role="surfaces-slot"]')!.click();
  const armScope = () => (panel().querySelector<HTMLElement>('[data-role="scope-slot"]')!.lastElementChild as HTMLElement).click();
  const scopeShown = () => !panel().querySelector('[data-role="scope-slot"]')!.classList.contains('hidden');
  const tab = (label: 'Add' | 'Remove' | 'New') =>
    [...panel().querySelectorAll<HTMLButtonElement>('[data-role="tabs"] button')].find(button => button.textContent === label)!.click();
  const thicknessInput = () => panel().querySelector<HTMLInputElement>('[data-role="thickness"]')!;
  /** Type into the Thickness field, as the user does: the text, then the input event. */
  const typeThickness = (text: string) => {
    thicknessInput().value = text;
    thicknessInput().dispatchEvent(new Event('input', { bubbles: true }));
  };
  const symmetricToggle = () => panel().querySelector<HTMLInputElement>('[data-role="symmetric"]')!;
  const toggleSymmetric = () => {
    symmetricToggle().checked = !symmetricToggle().checked;
    symmetricToggle().dispatchEvent(new Event('change', { bubbles: true }));
  };
  const apply = () => panel().querySelector<HTMLButtonElement>('[data-role="apply"]')!.click();
  const click = (entity: SelectedEntity) => service.handleClick(entity.shapeId, entity.sub);
  return {
    container, surfaces, cell, service, viewer, highlights, channels, graph, menuButton, cellButton, panel, chips, remove,
    message, armSurfaces, armScope, scopeShown, tab, thicknessInput, typeThickness, symmetricToggle, toggleSymmetric,
    apply, click,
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

/** The ghost route's answer: the thick solid, as added or as removed material. */
const solid = (kind: 'add' | 'remove') => ({ success: true, solids: [{ kind, meshes: PATCH }] });

/** The surface on every wire, picked whole. */
const SHEET_PICK = { kind: 'statement', ...at(3) };
const SHEET_GHOST = { kind: 'statement', filePath: FILE, line: 3 };

/** The face colour of every body the ghost draws. */
function ghostFaceColors(graph: Scene): number[] {
  const colors: number[] = [];
  graph.getObjectByName('featureGhost')!.traverse((node: Object3D) => {
    if ((node as Mesh).isMesh && !node.userData.isEdgeLine) {
      colors.push(((node as Mesh).material as MeshPhongMaterial).color.getHex());
    }
  });
  return colors;
}

describe('Thicken in the Surfaces menu', () => {
  it('is the menu\'s first cell, opens the Thicken dialog and reads as armed while it is open', () => {
    const { surfaces, cell, service, menuButton, cellButton, panel } = mount();
    menuButton.click();
    expect([...document.querySelectorAll<HTMLElement>('[data-role="surfaces-menu"] [data-tool]')]
      .map(el => el.dataset.tool)).toEqual(['thicken']);
    expect(cellButton().textContent).toBe('Thicken');

    cellButton().click();
    expect(service.isActive).toBe(true);
    expect(surfaces.isOpen).toBe(false);
    expect(cell.active).toBe(true);
    expect(menuButton.className).toBe(TOOLBAR_BTN_ACTIVE);
    expect(panel().classList.contains('hidden')).toBe(false);
    for (const label of ['Thicken', 'Add', 'Remove', 'New', 'Surfaces', 'Thickness', THICKNESS_HINT, 'Symmetric', 'Scope']) {
      expect(panel().textContent).toContain(label);
    }

    cellButton().click();
    expect(service.isActive).toBe(false);
    expect(menuButton.className).toBe(TOOLBAR_BTN_BASE);
  });

  it('greys its cell until the scene holds a body, a solid or a surface', () => {
    const { service, cell, cellButton } = mount([]);
    expect(cell.disabled).toBe(true);
    expect(cellButton().disabled).toBe(true);
    expect(toolIndex.get('part:thicken')!.isDisabled!()).toBe(true);
    service.update(scene().filter(o => o.id === 'wing'));
    expect(cellButton().disabled).toBe(false);
    service.update(scene().filter(o => o.id === 'block'));
    expect(cellButton().disabled).toBe(false);
  });

  it('is run by Quick Find as part:thicken under Surfaces, and found by thickness, solidify, surface to solid and wall', () => {
    const { service } = mount();
    const entry = toolIndex.get('part:thicken')!;
    expect(entry.bench).toBe('Surfaces');
    expect(entry.tip).toBe('Give a surface a thickness: make a solid of it');
    expect(entry.iconSrc).toBe('icons/thicken.png');
    for (const word of ['thicken', 'thickness', 'solidify', 'surface to solid', 'wall']) {
      expect(toolIndex.search(word).map(match => match.tool.id), word).toContain('part:thicken');
    }
    entry.run();
    expect(service.isActive).toBe(true);
    expect(entry.isActive!()).toBe(true);
  });
});

describe('the Thicken dialog — picks', () => {
  it('opens on Add with Surfaces armed, taking a surface whole and a face of a solid as that face', () => {
    const { service, channels, chips, click } = mount();
    service.enter();
    const panel = service.dialogPanel;
    expect(panel.armedRow).toBe('surfaces');
    expect(panel.op).toBe('add');
    expect(panel.symmetric).toBe(false);
    // A surface row: faces.
    expect(channels).toMatchObject({ pickFilter: 'face', pickSketchWires: false });

    click(face(0, 'sheet-surface'));
    click(face(2));
    expect(chips('surfaces')).toEqual(['Extrude 1', 'Face · Extrude 2']);
    // An edge is no surface; the row stays armed for more.
    click(edge(4));
    expect(chips('surfaces')).toEqual(['Extrude 1', 'Face · Extrude 2']);
    expect(panel.armedRow).toBe('surfaces');
    // A click on what it holds takes it back off.
    click(face(1, 'sheet-surface'));
    expect(chips('surfaces')).toEqual(['Face · Extrude 2']);
  });

  it('takes a surface\'s timeline row, and refuses a solid\'s in the row\'s words', () => {
    const { service, chips, message } = mount();
    service.enter();
    expect(service.handleTimelinePick(rowOf('block'))).toBe(true);
    expect(message()).toContain('Extrude 2 holds no surface');
    expect(service.handleTimelinePick(rowOf('wing'))).toBe(true);
    expect(chips('surfaces')).toEqual(['Load 1']);
  });

  it('grows Surfaces by a face\'s bucket on a double-click and by a right-click group, as plain faces', async () => {
    server.bucket = () => ({ members: [face(1), face(2), face(3), face(4)] });
    server.groups = [{ kind: 'loop', label: 'Side Faces', members: [face(1), face(2), face(3), face(4)] }] as SelectionGroup[];
    const { container, service, chips, click } = mount();
    service.enter();
    click(face(2));
    await service.handleDoubleClick('block-solid', face(2).sub);
    expect(chips('surfaces')).toHaveLength(4);

    service.handleContextMenu('block-solid', face(5).sub, 10, 10);
    await vi.advanceTimersByTimeAsync(0);
    const items = [...container.querySelectorAll<HTMLButtonElement>('#fluidcad-thicken-select-menu button')];
    expect(items.map(item => item.textContent)).toEqual(['Side Faces (4)']);
    items[0].click();
    expect(chips('surfaces')).toHaveLength(4);
  });

  it('fills Surfaces from a selection made before it opened, all of it or none', () => {
    const surface = mount(scene(), { onEnter: () => ({ seed: [face(0, 'sheet-surface'), face(2)] }) });
    surface.service.enter();
    expect(surface.chips('surfaces')).toEqual(['Extrude 1', 'Face · Extrude 2']);

    // An edge among them is nothing a surface row takes: the row opens empty.
    const mixed = mount(scene(), { onEnter: () => ({ seed: [face(2), edge(4)] }) });
    mixed.service.enter();
    expect(mixed.chips('surfaces')).toEqual([]);
    expect(mixed.service.dialogPanel.armedRow).toBe('surfaces');
  });
});

describe('the Thicken dialog — options and scope', () => {
  it('shows Scope for Add and Remove and hides it for New, handing its border back to Surfaces', () => {
    const { service, scopeShown, armScope, tab } = mount();
    service.enter();
    expect(scopeShown()).toBe(true);
    armScope();
    expect(service.dialogPanel.armedRow).toBe('scope');
    tab('Remove');
    expect(scopeShown()).toBe(true);
    expect(service.dialogPanel.armedRow).toBe('scope');
    tab('New');
    expect(scopeShown()).toBe(false);
    expect(service.dialogPanel.armedRow).toBe('surfaces');
    tab('Add');
    expect(scopeShown()).toBe(true);
  });

  it('takes a solid whole into Scope from a face or an edge of it or its row, refusing a surface', async () => {
    const { service, chips, message, armScope, highlights, click, channels } = mount();
    service.enter();
    armScope();
    // A whole-solid pick: faces and edges alike.
    expect(channels).toMatchObject({ pickFilter: 'all' });
    click(edge(3));
    await vi.advanceTimersByTimeAsync(0);
    expect(chips('scope')).toEqual(['Extrude 2']);
    expect(highlights.at(-1)!.shapeIds).toEqual(['block-solid']);
    expect(service.handleTimelinePick(rowOf('plate'))).toBe(true);
    expect(chips('scope')).toEqual(['Extrude 2', 'Extrude 3']);
    // Picked again, a solid leaves.
    click(face(0, 'plate-solid'));
    await vi.advanceTimersByTimeAsync(0);
    expect(chips('scope')).toEqual(['Extrude 2']);

    click(face(0, 'wing-surface'));
    await vi.advanceTimersByTimeAsync(0);
    expect(message()).toBe('That shape cannot scope the thicken — pick a solid in the same part.');
    expect(service.handleTimelinePick(rowOf('wing'))).toBe(true);
    expect(message()).toContain('Load 1 is no solid to scope the operation to');
    expect(chips('scope')).toEqual(['Extrude 2']);
  });
});

describe('the Thicken dialog — requests', () => {
  it('applies a surface whole on Add with the default thickness, an empty scope, and refuses an Apply with nothing picked', async () => {
    const rig = mount();
    rig.service.enter();
    expect(rig.thicknessInput().value).toBe('1');
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe('Pick the surfaces to thicken: surfaces, or faces of a solid.');
    expect(applies()).toEqual([]);

    rig.click(face(0, 'sheet-surface'));
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{
      feature: 'thicken', op: 'add', thickness: 1, symmetric: false, surfaces: [SHEET_PICK], scope: [],
    }]);
    expect(rig.service.isActive).toBe(false);
  });

  it('applies faces of a solid as New, with no scope, and two picks in pick order', async () => {
    const faces = mount();
    faces.service.enter();
    faces.click(face(2));
    faces.click(face(3));
    faces.tab('New');
    faces.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({
      feature: 'thicken', op: 'new', thickness: 1, symmetric: false,
      surfaces: [2, 3].map(index => ({ kind: 'face', shapeId: 'block-solid', index })),
    });

    const two = mount();
    two.service.enter();
    two.service.handleTimelinePick(rowOf('wing'));
    two.click(face(0, 'sheet-surface'));
    two.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toMatchObject({ surfaces: [{ kind: 'statement', ...at(6) }, SHEET_PICK] });
  });

  it('applies Remove, Symmetric and a negative thickness, with the solids of the scope', async () => {
    const rig = mount();
    rig.service.enter();
    rig.click(face(0, 'sheet-surface'));
    rig.tab('Remove');
    rig.toggleSymmetric();
    rig.typeThickness('-2.5');
    rig.armScope();
    rig.click(face(1));
    await vi.advanceTimersByTimeAsync(0);
    rig.service.handleTimelinePick(rowOf('plate'));
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{
      feature: 'thicken', op: 'remove', thickness: -2.5, symmetric: true, surfaces: [SHEET_PICK], scope: [at(5), at(7)],
    }]);

    // New keeps its scope out of the request, and Add brings it back.
    const kept = mount();
    kept.service.enter();
    kept.click(face(0, 'sheet-surface'));
    kept.armScope();
    kept.service.handleTimelinePick(rowOf('plate'));
    kept.tab('New');
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/apply-feature').at(-1)).not.toHaveProperty('scope');
    kept.tab('Add');
    kept.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toMatchObject({ op: 'add', scope: [at(7)] });
  });

  it('writes an expression thickness with the declaration of a new name, read where the statement lands', async () => {
    const PART = { filePath: FILE, line: 1, column: 0 };
    setActivePartProvider(() => PART);
    server.routes.set('api/scope-variables', () => ({ variables: [{ name: 'wall', initializer: '2', numeric: true }] }));
    server.routes.set('api/feature-ghost', () => solid('add'));
    const rig = mount();
    rig.service.enter();
    expect(server.bodies('api/scope-variables')).toEqual([{ sketchSourceLine: null, part: PART }]);
    rig.click(face(0, 'sheet-surface'));
    rig.typeThickness('-wall');
    await vi.advanceTimersByTimeAsync(300);
    expect(server.bodies('api/feature-ghost').at(-1)).toMatchObject({
      thickness: '-wall', valueScope: { kind: 'append', ...PART },
    });

    rig.typeThickness('skin = 3');
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({
      feature: 'thicken', op: 'add', thickness: 'skin', symmetric: false, surfaces: [SHEET_PICK], scope: [],
      newVariables: [{ name: 'skin', initializer: expect.stringContaining('3') }],
    });
  });

  it('refuses a zero, empty or unreadable thickness in the dialog, previewing nothing and sending nothing', async () => {
    server.routes.set('api/feature-ghost', () => solid('add'));
    const rig = mount();
    rig.service.enter();
    rig.click(face(0, 'sheet-surface'));
    rig.typeThickness('0');
    await vi.advanceTimersByTimeAsync(300);
    rig.typeThickness('');
    await vi.advanceTimersByTimeAsync(300);
    expect(server.count('api/apply-feature')).toBe(0);
    expect(server.count('api/feature-ghost')).toBe(0);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe('Enter a thickness other than zero: a negative one goes to the other side.');
    rig.typeThickness('class = 3');
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe("Enter a valid thickness — 'class' is not a valid name.");
    expect(applies()).toEqual([]);
  });
});

describe('the Thicken dialog — preview', () => {
  it('previews the solid once a surface is picked, following the sign, Symmetric and the operation', async () => {
    server.routes.set('api/feature-ghost', body => solid(body.op === 'remove' ? 'remove' : 'add'));
    const set = vi.spyOn(FeatureGhostOverlay.prototype, 'set');
    const rig = mount();
    rig.service.enter();
    await vi.advanceTimersByTimeAsync(300);
    expect(server.count('api/feature-ghost')).toBe(0);

    rig.click(face(0, 'sheet-surface'));
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/apply-feature').at(-1)).toEqual({
      feature: 'thicken', op: 'add', thickness: 1, symmetric: false, surfaces: [SHEET_PICK], scope: [], preview: true,
    });
    expect(sent('api/feature-ghost')).toEqual([
      { feature: 'thicken', op: 'add', thickness: 1, symmetric: false, surfaces: [SHEET_GHOST] },
    ]);
    expect(set).toHaveBeenLastCalledWith(solid('add').solids, 'wire');
    expect(ghostFaceColors(rig.graph)).toEqual([themeColors.ghostAddFaceColor.getHex()]);

    // The sign is the side; Symmetric halves it to each.
    rig.typeThickness('-2');
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ thickness: -2, symmetric: false });
    rig.toggleSymmetric();
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ thickness: -2, symmetric: true });

    // Removed material, in the remove colour; New draws as added material.
    rig.tab('Remove');
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ op: 'remove' });
    expect(ghostFaceColors(rig.graph)).toEqual([themeColors.ghostRemoveFaceColor.getHex()]);
    rig.tab('New');
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ op: 'new' });
    expect(ghostFaceColors(rig.graph)).toEqual([themeColors.ghostAddFaceColor.getHex()]);
    // The scope is no part of the preview.
    expect(sent('api/feature-ghost').every(body => !('scope' in body))).toBe(true);
  });

  it('shows the engine\'s refusal in the dialog, and clears quietly on one it does not mark', async () => {
    const BEND = 'thicken: the thickness is larger than the surface\'s tightest bend allows on this side. Use a smaller thickness, the other side, or .symmetric().';
    server.routes.set('api/feature-ghost', () => ({ success: false, surface: true, reason: BEND }));
    const clear = vi.spyOn(FeatureGhostOverlay.prototype, 'clear');
    const rig = mount();
    rig.service.enter();
    rig.click(face(0, 'sheet-surface'));
    rig.typeThickness('9');
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.message()).toBe(BEND);
    // A change clears it; the next answer says its own.
    rig.typeThickness('1');
    expect(rig.message()).toBe('');

    server.routes.set('api/feature-ghost', () => ({ success: false, reason: 'Those picks are not in the rendered scene.' }));
    clear.mockClear();
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.message()).toBe('');
    expect(clear).toHaveBeenCalled();
    expect(ghostFaceColors(rig.graph)).toEqual([]);
  });
});

describe('editing a thicken', () => {
  const TARGET: FeatureEditTarget = at(9);
  const PARSED = {
    feature: 'thicken',
    op: 'add',
    thickness: 2,
    thicknessArg: '2',
    symmetric: true,
    surfacesTexts: ['sheet', 'block.sideFaces()'],
    surfacesRefs: [{ line: 3, column: 0 }, null],
    surfacesArg: '[sheet, block.sideFaces()]',
    scopeTexts: ['plate'],
    scopeRefs: [{ line: 7, column: 0 }],
  } as ParsedFeatureOf<'thicken'>;
  const SOURCES = {
    ok: true,
    feature: 'thicken',
    surfaces: [{ kind: 'sketch', ...at(3) }, { kind: 'entities', entities: [face(1), face(3)] }],
    scope: [{ kind: 'sketch', ...at(7) }],
  };
  // The thicken is the scene's fifth row: the session rolls back to just before it.
  const INFO = { index: 4, type: 'thicken', expectedStatement: "thicken(2, [sheet, block.sideFaces()]).symmetric().scope(plate).name('Thicken 1')" };
  const BOUNDARY = { index: 4, type: 'thicken', line: 9, column: 0 };
  const EDIT = { feature: 'thicken', edit: TARGET, expectedStatement: INFO.expectedStatement };
  const EXCLUDE = { filePath: FILE, line: 9 };

  /** Open the dialog over the thicken, the engine resolving its surfaces, and land at the boundary. */
  async function openEdit(parsed: Partial<typeof PARSED> = {}) {
    server.routes.set('api/feature/sources', () => SOURCES);
    server.routes.set('api/feature-ghost', body => solid(body.op === 'remove' ? 'remove' : 'add'));
    const rig = mount(scene(true));
    rig.service.enterEdit(TARGET, { ...PARSED, ...parsed }, INFO);
    await vi.advanceTimersByTimeAsync(0);
    rig.service.handleSceneRendered(scene(true), 3, true);
    await vi.advanceTimersByTimeAsync(300);
    return rig;
  }

  it('reopens on one kept chip per surface, the options and the scope as written, previewing the surfaces as they were', async () => {
    const rig = await openEdit();
    expect(rig.panel().textContent).toContain('Edit thicken');
    expect(rig.chips('surfaces')).toEqual(['Extrude 1', '2 faces · Extrude 2']);
    expect(rig.service.dialogPanel.op).toBe('add');
    expect(rig.thicknessInput().value).toBe('2');
    expect(rig.symmetricToggle().checked).toBe(true);
    // The kept target is the plate's statement: its chip names the solid once the scene offers it.
    expect(rig.chips('scope')).toEqual(['Extrude 3']);
    expect(server.bodies('api/feature/sources')).toEqual([{ before: BOUNDARY }]);
    expect(rig.highlights.at(-1)).toMatchObject({
      entities: [face(1), face(3)],
      shapeIds: expect.arrayContaining(['sheet-surface', 'plate-solid']),
    });
    expect(server.bodies('api/feature-ghost').at(-1)).toEqual({
      feature: 'thicken',
      op: 'add',
      thickness: 2,
      symmetric: true,
      surfaces: [SHEET_GHOST, ...[1, 3].map(index => ({ kind: 'face', shapeId: 'block-solid', index }))],
      exclude: EXCLUDE,
      valueScope: { kind: 'statement', ...TARGET },
    });
  });

  it('applies an untouched edit with nothing but the statement', async () => {
    const { service, apply } = await openEdit();
    apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([EDIT]);
    expect(service.isActive).toBe(false);
  });

  it('sends Symmetric turned off alone, then the thickness, then the operation', async () => {
    const off = await openEdit();
    off.toggleSymmetric();
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ symmetric: false, exclude: EXCLUDE });
    off.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, symmetric: false });

    const thicker = await openEdit();
    thicker.typeThickness('-3');
    thicker.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, thickness: -3 });

    const removed = await openEdit();
    removed.tab('Remove');
    removed.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, op: 'remove' });
  });

  it('drops the scope for New, and sends a changed scope whole', async () => {
    const apart = await openEdit();
    apart.tab('New');
    apart.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, op: 'new', scope: [] });

    const widened = await openEdit();
    widened.armScope();
    widened.service.handleTimelinePick(rowOf('block'));
    expect(widened.chips('scope')).toEqual(['Extrude 3', 'Extrude 2']);
    widened.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({
      ...EDIT, scope: [{ kind: 'feature', ...at(7) }, { kind: 'feature', ...at(5) }],
    });

    // A statement with no scope, opened and left as New, writes none.
    const none = await openEdit({ op: 'new', scopeTexts: [], scopeRefs: [] });
    none.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual(EDIT);

    // A New statement written with a scope keeps it as written: it was not the user's switch.
    const written = await openEdit({ op: 'new' });
    expect(written.scopeShown()).toBe(false);
    written.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual(EDIT);
    const added = await openEdit({ op: 'new' });
    added.tab('Add');
    expect(added.chips('scope')).toEqual(['Extrude 3']);
    added.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, op: 'add' });
  });

  it('sends the surfaces whole once they changed, the statement\'s own kept by their place, with the boundary for a face', async () => {
    const rig = await openEdit();
    rig.remove('surfaces', 0);
    rig.click(face(0, 'wing-surface'));
    expect(rig.chips('surfaces')).toEqual(['2 faces · Extrude 2', 'Load 1']);
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({
      surfaces: [
        ...[1, 3].map(index => ({ kind: 'face', shapeId: 'block-solid', index })),
        { kind: 'statement', filePath: FILE, line: 6 },
      ],
      exclude: EXCLUDE,
    });
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({
      ...EDIT, surfaces: [{ kind: 'verbatim', sourceIndex: 1 }, { kind: 'statement', ...at(6) }],
    });

    const faces = await openEdit();
    faces.click(face(5));
    faces.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({
      ...EDIT,
      before: BOUNDARY,
      surfaces: [{ kind: 'verbatim', sourceIndex: 0 }, { kind: 'verbatim', sourceIndex: 1 }, { kind: 'face', shapeId: 'block-solid', index: 5 }],
    });
  });

  it('opens from a thicken row through the registry, and a statement the server cannot edit says why', async () => {
    server.routes.set('api/feature/sources', () => SOURCES);
    const rig = mount(scene(true));
    const registry = new FeatureDialogRegistry();
    // Every other dialog a stand-in that is never open: only the routing is read.
    const idle = { isActive: false, isEditing: false, isPicking: false, sketchUISuspended: false, exit: () => {}, handleSceneRendered: () => {} };
    const others = new Proxy({} as Record<string, unknown>, { get: (_target, key) => key === 'thicken' ? rig.service : idle });
    PartFeatureDialogs.register(registry, others as unknown as PartDialogServices);

    expect(registry.editsRowType('thicken')).toBe(true);
    const dialog = registry.forStatement(PARSED)!;
    expect(dialog.id).toBe('thicken');
    dialog.enterEdit!(TARGET, PARSED, INFO, rowOf('th'));
    expect(rig.service.isEditing).toBe(true);
    expect(rig.chips('surfaces')).toEqual(['sheet', 'block.sideFaces()']);

    const REASON = 'thicken() takes the thickness and the surfaces as its two arguments — edit it in the source';
    server.routes.set('api/feature/parse', () => ({ error: REASON }));
    expect(await parseFeatureAt(TARGET)).toEqual({ ok: false, reason: REASON });
  });
});

describe('Thicken on a face of a surface', () => {
  /** The scene of the other tests, and a split of a wall into a disc (one face) and the wall with a hole (two). */
  function splitScene(withThicken = false): SceneObjectRender[] {
    const split = {
      id: 'sp', type: 'split', name: 'Split 2', ownShapes: [], sourceLocation: at(8),
      sceneShapes: [
        { shapeId: 'disc', shapeType: 'surface', meshes: MESH, faceVertices: [[0]] },
        { shapeId: 'holed', shapeType: 'surface', meshes: MESH, faceVertices: [[0], [1]] },
      ],
    };
    const base = scene(withThicken);
    return [...base.slice(0, 4), split, ...base.slice(4)] as unknown as SceneObjectRender[];
  }

  it('takes a click on a face of a surface as that face, lit, previewed and applied as itself', async () => {
    server.routes.set('api/feature-ghost', () => solid('add'));
    const rig = mount(splitScene());
    rig.service.enter();
    rig.click(face(0, 'disc'));
    rig.click(face(1, 'holed'));
    expect(rig.chips('surfaces')).toEqual(['Face · Split 2', 'Face · Split 2']);
    expect(rig.highlights.at(-1)).toMatchObject({ entities: [face(0, 'disc'), face(1, 'holed')], shapeIds: [] });
    await vi.advanceTimersByTimeAsync(300);
    const FACES = [{ kind: 'face', shapeId: 'disc', index: 0 }, { kind: 'face', shapeId: 'holed', index: 1 }];
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ surfaces: FACES });
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ feature: 'thicken', op: 'add', thickness: 1, symmetric: false, surfaces: FACES, scope: [] });
  });

  it('takes the face of a surface that is the whole of its statement as the statement', async () => {
    const rig = mount(splitScene());
    rig.service.enter();
    rig.click(face(0, 'sheet-surface'));
    expect(rig.chips('surfaces')).toEqual(['Extrude 1']);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toMatchObject({ surfaces: [SHEET_PICK] });
  });

  it('takes a surface\'s timeline row as the whole statement, every surface it holds', async () => {
    const rig = mount(splitScene());
    rig.service.enter();
    rig.service.handleTimelinePick(splitScene().find(o => o.id === 'sp')!);
    expect(rig.chips('surfaces')).toEqual(['Split 2']);
    expect(rig.highlights.at(-1)).toMatchObject({ shapeIds: ['disc', 'holed'] });
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toMatchObject({ surfaces: [{ kind: 'statement', ...at(8) }] });
  });

  it('reopens `thicken(2, sp.front())` on its chip as written, lit as its faces, and a face of the other surface in its place', async () => {
    const TARGET: FeatureEditTarget = at(10);
    const PARSED = {
      feature: 'thicken', op: 'add', thickness: 2, thicknessArg: '2', symmetric: false,
      surfacesTexts: ['sp.front()'], surfacesRefs: [null], surfacesArg: 'sp.front()', scopeTexts: [], scopeRefs: [],
    } as unknown as ParsedFeatureOf<'thicken'>;
    // What the engine answers for `sp.front()`: every face of the disc.
    server.routes.set('api/feature/sources', () => ({
      ok: true, feature: 'thicken', surfaces: [{ kind: 'entities', entities: [face(0, 'disc')] }], scope: [],
    }));
    server.routes.set('api/feature-ghost', () => solid('add'));
    const objects = splitScene(true).map(o => o.id === 'th' ? { ...o, sourceLocation: at(10) } : o) as SceneObjectRender[];
    const INFO = { index: 5, type: 'thicken', expectedStatement: "thicken(2, sp.front()).name('Thicken 1')" };
    const EDIT = { feature: 'thicken', edit: TARGET, expectedStatement: INFO.expectedStatement };
    const open = async () => {
      const rig = mount(objects);
      rig.service.enterEdit(TARGET, PARSED, INFO);
      await vi.advanceTimersByTimeAsync(0);
      rig.service.handleSceneRendered(objects, 4, true);
      await vi.advanceTimersByTimeAsync(300);
      return rig;
    };

    const untouched = await open();
    expect(untouched.chips('surfaces')).toEqual(['Face · Split 2']);
    expect(untouched.highlights.at(-1)).toMatchObject({ entities: [face(0, 'disc')] });
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ surfaces: [{ kind: 'face', shapeId: 'disc', index: 0 }] });
    untouched.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual(EDIT);

    // The kept argument taken off, a face of the holed wall picked: only that argument is rewritten, against the boundary.
    const other = await open();
    other.remove('surfaces', 0);
    other.click(face(1, 'holed'));
    expect(other.chips('surfaces')).toEqual(['Face · Split 2']);
    other.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({
      ...EDIT, before: { index: 5, type: 'thicken', line: 10, column: 0 }, surfaces: [{ kind: 'face', shapeId: 'holed', index: 1 }],
    });
  });
});
