// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import {
  DELETE_FACE_MODES, parseFeatureAt, setActivePartProvider, type FeatureEditTarget, type GhostSolid, type SelectionGroup,
} from '../src/api';
import { EMPTY_FACES } from '../src/interactive/create-feature/delete-face-panel';
import { DeleteFaceFeatureService } from '../src/interactive/create-feature/delete-face-service';
import { FeatureGhostOverlay } from '../src/interactive/create-feature/feature-ghost';
import type { OperandRowHooks } from '../src/interactive/create-feature/operand-row-service';
import { ToolMenu } from '../src/interactive/create-feature/tool-menu';
import { FeatureDialogRegistry, type ParsedFeatureOf } from '../src/interactive/feature-dialog-registry';
import { PartFeatureDialogs, type PartDialogServices } from '../src/interactive/part-feature-dialogs';
import { Navbar } from '../src/ui/navbar';
import { toolIndex } from '../src/ui/quick-find/tool-index';
import { TOOLBAR_BTN_ACTIVE, TOOLBAR_BTN_BASE } from '../src/ui/toolbar-styles';
import type { SceneObjectRender, SubSelection } from '../src/types';
import type { SelectedEntity, Viewer } from '../src/viewer';
import { FakeSelectionServer } from './fixtures/fake-selection-server';

// The Delete face dialog of the Surfaces menu: `deleteFace(...faces)`,
// faces taken off a solid or a surface, the gap healed (the default),
// capped or left open. Its Faces row takes single faces only — a face of a
// solid or of a surface, never a whole body: a timeline row is refused —
// grown by a double-click's bucket or a right-click group, which is how a
// whole fillet, hole or boss is taken. Its Mode tabs (Heal, Cap, Leave
// open) say what becomes of the gap. The preview draws the faces to delete
// in the remove colour, with the caps or the rim; a build the engine
// refuses comes back as a success marked approximate, its refusal beside
// the preview, holding Apply. A timeline double-click reopens the
// statement on its faces and its mode, and Apply sends only what changed.
// The dialog talks to a stubbed network (FakeSelectionServer).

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
const services: DeleteFaceFeatureService[] = [];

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

const FILE = '/ws/box.part.js';
const at = (line: number, column = 0) => ({ filePath: FILE, line, column });
const MESH = [{ vertices: [0, 0, 0, 1, 0, 0], normals: [], indices: [0, 1] }];
/** A face or an edge of a body: what a viewport click hands the dialog, and what the highlight lights. */
type TopoPick = { shapeId: string; sub: Extract<SubSelection, { type: 'face' | 'edge' }> };
const face = (index: number, shapeId = 'box-solid'): TopoPick => ({ shapeId, sub: { type: 'face', index } });
const edge = (index: number, shapeId = 'box-solid'): TopoPick => ({ shapeId, sub: { type: 'edge', index } });

/** A box, a surface of one face, a surface of three and, with `withDelete`, the delete face an edit opens over. */
function scene(withDelete = false): SceneObjectRender[] {
  return [
    {
      id: 'box', type: 'extrude', name: 'Box 1', ownShapes: [], sourceLocation: at(3),
      sceneShapes: [{ shapeId: 'box-solid', shapeType: 'solid', meshes: MESH }],
    },
    {
      id: 'sheet', type: 'extrude', name: 'Extrude 2', ownShapes: [], sourceLocation: at(5),
      sceneShapes: [{ shapeId: 'sheet-surface', shapeType: 'surface', meshes: MESH, faceVertices: [[0]] }],
    },
    {
      id: 'ribbon', type: 'extrude', name: 'Extrude 3', ownShapes: [], sourceLocation: at(7),
      sceneShapes: [{ shapeId: 'ribbon-surface', shapeType: 'surface', meshes: MESH, faceVertices: [[0], [1], [2]] }],
    },
    ...(withDelete ? [{
      id: 'df', type: 'delete-face', name: 'Opened box', ownShapes: [], sourceLocation: at(9),
      sceneShapes: [{ shapeId: 'df-surface', shapeType: 'surface', meshes: MESH, faceVertices: [[0], [1], [2], [3], [4]] }],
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

type ModeLabel = 'Heal' | 'Cap' | 'Leave open';

/** The Surfaces menu as main.ts builds it — Thicken, Offset, Fill, Delete face — with the dialog opened from its cell. */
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
    id: 'delete-face', label: 'Delete face', iconSrc: 'icons/delete-face.png',
    tip: 'Delete faces of a solid or a surface: heal the gap, cap it or leave it open', order: 60,
  });
  surfaces.add({ id: 'fill', label: 'Fill', iconSrc: 'icons/fill.png', tip: 'Fill a closed loop of edges with a surface', order: 30 });
  surfaces.add({ id: 'offset-surface', label: 'Offset', iconSrc: 'icons/offset-surface.png', tip: 'Offset faces into a new surface', order: 20 });
  surfaces.add({ id: 'thicken', label: 'Thicken', iconSrc: 'icons/thicken.png', tip: 'Give a surface a thickness', order: 10 });
  const { viewer, highlights, channels } = stubViewer();
  const service = new DeleteFaceFeatureService(container, viewer, navbar, cell, hooks);
  services.push(service);
  service.update(objects);

  const menuButton = container.querySelector<HTMLElement>('[data-tool="surfaces"] button')!;
  const cellButton = () => {
    if (!surfaces.isOpen) {
      menuButton.click();
    }
    return document.querySelector<HTMLButtonElement>('[data-role="surfaces-menu"] [data-tool="delete-face"] button')!;
  };
  const panel = () => document.getElementById('fluidcad-delete-face-panel')!;
  const chips = () =>
    [...panel().querySelectorAll<HTMLElement>('[data-role="faces-slot"] span.truncate[title]')].map(el => el.textContent);
  const remove = (index: number) =>
    panel().querySelectorAll<HTMLButtonElement>('[data-role="faces-slot"] button[title="Remove this selection"]')[index].click();
  const message = () => panel().querySelector('[data-role="message"]')!.textContent;
  /** The warnings on show, one per line. */
  const warnings = () => {
    const box = panel().querySelector<HTMLElement>('[data-role="warnings"]')!;
    return box.classList.contains('hidden') ? [] : [...box.children].map(line => line.textContent);
  };
  const tabs = () => [...panel().querySelectorAll<HTMLButtonElement>('[data-role="mode"] button')];
  /** Choose a mode as the user does: a click on its tab. */
  const mode = (label: ModeLabel) => tabs().find(tab => tab.textContent === label)!.click();
  const chosen = () => tabs().filter(tab => tab.className.includes('btn-primary')).map(tab => tab.textContent);
  const hint = () => panel().querySelector('[data-role="mode-hint"]')!.textContent;
  const apply = () => panel().querySelector<HTMLButtonElement>('[data-role="apply"]')!.click();
  const click = (entity: TopoPick) => service.handleClick(entity.shapeId, entity.sub);
  return {
    container, surfaces, cell, service, highlights, channels, menuButton, cellButton, panel, chips, remove, message, warnings,
    tabs, mode, chosen, hint, apply, click,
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
const RIM: GhostSolid['meshes'] = [{ label: 'solid-edges', vertices: [0, 0, 0, 1, 0, 0], normals: [], indices: [0, 1], edgeIndex: 0 }];

/** The ghost route's answers: the faces to delete, with the cap or the rim by mode. */
const FACES_ONLY = { success: true, solids: [{ kind: 'remove', meshes: PATCH }] };
const CAPPED = { success: true, solids: [{ kind: 'remove', meshes: PATCH }, { kind: 'surface', meshes: PATCH }] };
const OPENED = { success: true, solids: [{ kind: 'remove', meshes: PATCH }, { kind: 'wire', meshes: RIM }] };

const HEAL_REFUSAL = 'deleteFace: the neighbouring faces cannot be extended to close the gap (the selected face, around (20, 5, 5), could not be removed).';
const SURFACE_HEAL = 'deleteFace: healing needs a solid.';

const boxFaces = (...indexes: number[]) => indexes.map(index => ({ kind: 'face', shapeId: 'box-solid', index }));

describe('Delete face in the Surfaces menu', () => {
  it('is the menu\'s cell after Fill, opens the Delete face dialog, Faces before Mode, and reads as armed while it is open', () => {
    const { surfaces, cell, service, menuButton, cellButton, panel, tabs, chosen, hint } = mount();
    menuButton.click();
    expect([...document.querySelectorAll<HTMLElement>('[data-role="surfaces-menu"] [data-tool]')]
      .map(el => el.dataset.tool)).toEqual(['thicken', 'offset-surface', 'fill', 'delete-face']);
    expect(cellButton().textContent).toBe('Delete face');
    expect(cellButton().getAttribute('aria-label')).toBe('Delete faces of a solid or a surface: heal the gap, cap it or leave it open');

    cellButton().click();
    expect(service.isActive).toBe(true);
    expect(surfaces.isOpen).toBe(false);
    expect(cell.active).toBe(true);
    expect(menuButton.className).toBe(TOOLBAR_BTN_ACTIVE);
    expect(panel().classList.contains('hidden')).toBe(false);
    for (const label of ['Delete face', 'Faces', 'Mode']) {
      expect(panel().textContent).toContain(label);
    }
    // The row of faces comes first, the mode under it.
    const faces = panel().querySelector('[data-role="faces-slot"]')!;
    const modes = panel().querySelector('[data-role="mode"]')!;
    expect(faces.compareDocumentPosition(modes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The three modes in the api's order, Heal chosen, and what it needs said under them.
    expect(tabs().map(tab => tab.textContent)).toEqual(['Heal', 'Cap', 'Leave open']);
    expect(DELETE_FACE_MODES).toEqual(['heal', 'cap', 'open']);
    expect(chosen()).toEqual(['Heal']);
    expect(hint()).toContain('Pick the whole feature: every face of the fillet, hole or boss.');

    cellButton().click();
    expect(service.isActive).toBe(false);
    expect(menuButton.className).toBe(TOOLBAR_BTN_BASE);
  });

  it('greys its cell until the scene holds a body, a solid or a surface', () => {
    const { service, cell, cellButton } = mount([]);
    expect(cell.disabled).toBe(true);
    expect(cellButton().disabled).toBe(true);
    expect(toolIndex.get('part:delete-face')!.isDisabled!()).toBe(true);
    service.update(scene().filter(o => o.id === 'sheet'));
    expect(cellButton().disabled).toBe(false);
    service.update(scene().filter(o => o.id === 'box'));
    expect(cellButton().disabled).toBe(false);
  });

  it('is run by Quick Find as part:delete-face under Surfaces, and found by remove face, defeature, heal, remove fillet, remove hole and open solid', () => {
    const { service } = mount();
    const entry = toolIndex.get('part:delete-face')!;
    expect(entry.bench).toBe('Surfaces');
    expect(entry.label).toBe('Delete face');
    expect(entry.iconSrc).toBe('icons/delete-face.png');
    for (const word of ['remove face', 'defeature', 'heal', 'remove fillet', 'remove hole', 'open solid']) {
      expect(toolIndex.search(word).map(match => match.tool.id), word).toContain('part:delete-face');
    }
    entry.run();
    expect(service.isActive).toBe(true);
    expect(entry.isActive!()).toBe(true);
  });
});

describe('the Delete face dialog — picks', () => {
  it('opens with Faces armed, taking a face of a solid and of a surface as that face — a surface of one face too — and never a body', async () => {
    const rig = mount();
    rig.service.enter();
    expect(rig.service.dialogPanel.armedRow).toBe('faces');
    expect(rig.channels).toMatchObject({ pickFilter: 'face', pickSketchWires: false });

    rig.click(face(2));
    rig.click(face(0, 'sheet-surface'));
    rig.click(face(1, 'ribbon-surface'));
    expect(rig.chips()).toEqual(['Picked face', 'Picked face', 'Picked face']);
    // An edge is no face; the row stays armed for more.
    rig.click(edge(4));
    expect(rig.chips()).toHaveLength(3);
    // A click on what it holds takes it back off.
    rig.click(face(2));
    expect(rig.chips()).toEqual(['Picked face', 'Picked face']);

    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    // The one face of the sheet goes as a face, not as its statement.
    expect(applies().at(-1)).toEqual({
      feature: 'delete-face',
      faces: [{ kind: 'face', shapeId: 'sheet-surface', index: 0 }, { kind: 'face', shapeId: 'ribbon-surface', index: 1 }],
      mode: 'heal',
    });
  });

  it('refuses a body\'s timeline row — a solid\'s or a surface\'s — in the row\'s words, taking nothing', () => {
    const { service, chips, message } = mount();
    service.enter();
    expect(service.handleTimelinePick(rowOf('box'))).toBe(true);
    expect(message()).toBe('Box 1 is not a face — pick faces in the viewport.');
    expect(service.handleTimelinePick(rowOf('sheet'))).toBe(true);
    expect(message()).toBe('Extrude 2 is not a face — pick faces in the viewport.');
    expect(chips()).toEqual([]);
  });

  it('takes a whole feature by a double-click\'s bucket and by a right-click group — its tangent faces, the faces of its kind — as plain faces', async () => {
    server.bucket = () => ({ members: [face(6), face(7), face(8)] });
    server.groups = [
      { kind: 'tangent', label: 'Tangent Faces', members: [face(6), face(7)] },
      { kind: 'same-type', label: 'Cylinder Faces', members: [face(6), face(7), face(8)] },
    ] as SelectionGroup[];
    const { service, chips, click } = mount();
    service.enter();
    click(face(6));
    await service.handleDoubleClick('box-solid', face(6).sub);
    expect(chips()).toEqual(['Picked face', 'Picked face', 'Picked face']);

    const right = mount();
    right.service.enter();
    right.service.handleContextMenu('box-solid', face(6).sub, 10, 10);
    await vi.advanceTimersByTimeAsync(0);
    const items = [...right.container.querySelectorAll<HTMLButtonElement>('#fluidcad-delete-face-select-menu button')];
    expect(items.map(item => item.textContent)).toEqual(['Tangent Faces (2)', 'Cylinder Faces (3)']);
    items[1].click();
    expect(right.chips()).toHaveLength(3);
  });

  it('fills Faces from a selection of faces made before it opened, all of it or none', () => {
    const faces = mount(scene(), { onEnter: () => ({ seed: [face(2), face(3), face(0, 'sheet-surface')] }) });
    faces.service.enter();
    expect(faces.chips()).toEqual(['Picked face', 'Picked face', 'Picked face']);

    const mixed = mount(scene(), { onEnter: () => ({ seed: [face(2), edge(4)] }) });
    mixed.service.enter();
    expect(mixed.chips()).toEqual([]);
    expect(mixed.service.dialogPanel.armedRow).toBe('faces');
  });
});

describe('the Delete face dialog — modes and requests', () => {
  it('refuses an Apply with nothing picked, and sends each mode as its tab says, its line under the tabs following', async () => {
    const rig = mount();
    rig.service.enter();
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe(EMPTY_FACES);
    expect(applies()).toEqual([]);

    const expected: [ModeLabel, string, string][] = [
      ['Cap', 'cap', 'Each opening is closed with one new face'],
      ['Leave open', 'open', 'a solid becomes a surface'],
      ['Heal', 'heal', 'The faces around grow to close the gap'],
    ];
    for (const [label, mode, line] of expected) {
      const tab = mount();
      tab.service.enter();
      tab.click(face(2));
      tab.click(face(5));
      tab.mode(label);
      expect(tab.chosen()).toEqual([label]);
      expect(tab.hint()).toContain(line);
      tab.apply();
      await vi.advanceTimersByTimeAsync(0);
      expect(applies().at(-1), label).toEqual({ feature: 'delete-face', faces: boxFaces(2, 5), mode });
      expect(tab.service.isActive).toBe(false);
    }
  });

  it('opens a second time on Heal, whatever the last one chose', () => {
    const rig = mount();
    rig.service.enter();
    rig.mode('Leave open');
    rig.service.exit();
    rig.service.enter();
    expect(rig.chosen()).toEqual(['Heal']);
  });
});

describe('the Delete face dialog — preview', () => {
  it('previews nothing while Faces is empty, then the faces in the remove colour, with the caps or the rim by mode', async () => {
    const set = vi.spyOn(FeatureGhostOverlay.prototype, 'set');
    server.routes.set('api/feature-ghost', (body: { mode: string }) =>
      body.mode === 'cap' ? CAPPED : body.mode === 'open' ? OPENED : FACES_ONLY);
    const rig = mount();
    rig.service.enter();
    await vi.advanceTimersByTimeAsync(300);
    expect(server.count('api/feature-ghost')).toBe(0);

    rig.click(face(2));
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost')).toEqual([{ feature: 'delete-face', faces: boxFaces(2), mode: 'heal' }]);
    expect(sent('api/apply-feature').at(-1)).toEqual({ feature: 'delete-face', faces: boxFaces(2), mode: 'heal', preview: true });
    expect(set).toHaveBeenLastCalledWith(FACES_ONLY.solids, 'wire');

    rig.mode('Cap');
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toEqual({ feature: 'delete-face', faces: boxFaces(2), mode: 'cap' });
    expect(set).toHaveBeenLastCalledWith(CAPPED.solids, 'wire');

    rig.mode('Leave open');
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toEqual({ feature: 'delete-face', faces: boxFaces(2), mode: 'open' });
    expect(set).toHaveBeenLastCalledWith(OPENED.solids, 'wire');
  });

  it('shows a refused heal beside the faces it draws, holds Apply on it, and lets it go once another mode builds', async () => {
    server.routes.set('api/feature-ghost', (body: { mode: string }) =>
      body.mode === 'heal' ? { ...FACES_ONLY, approximate: HEAL_REFUSAL } : CAPPED);
    const set = vi.spyOn(FeatureGhostOverlay.prototype, 'set');
    const rig = mount();
    rig.service.enter();
    rig.click(face(2));
    await vi.advanceTimersByTimeAsync(300);
    // The faces are drawn; what the build refuses reads beside them.
    expect(set).toHaveBeenLastCalledWith(FACES_ONLY.solids, 'wire');
    expect(rig.warnings()).toEqual([HEAL_REFUSAL]);

    // Apply holds on the refusal instead of writing a statement that fails,
    // without saying it a second time as the message.
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.warnings()).toEqual([HEAL_REFUSAL]);
    expect(rig.message()).toBe('');
    expect(applies()).toEqual([]);
    expect(rig.service.isActive).toBe(true);

    rig.mode('Cap');
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.warnings()).toEqual([]);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ feature: 'delete-face', faces: boxFaces(2), mode: 'cap' });
  });

  it('shows a refusal the engine marks as the dialog\'s message, holding Apply, and clears it on the next change', async () => {
    server.routes.set('api/feature-ghost', () => ({ success: false, surface: true, reason: SURFACE_HEAL }));
    const rig = mount();
    rig.service.enter();
    rig.click(face(1, 'ribbon-surface'));
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.message()).toBe(SURFACE_HEAL);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([]);

    rig.mode('Leave open');
    expect(rig.message()).toBe('');
  });
});

describe('editing a delete face', () => {
  const TARGET: FeatureEditTarget = at(9);
  const PARSED = {
    feature: 'delete-face',
    mode: 'open',
    facesTexts: ['box.endFaces()'],
    facesRefs: [null],
    facesArg: 'box.endFaces()',
  } as ParsedFeatureOf<'delete-face'>;
  const SOURCES = { ok: true, feature: 'delete-face', faces: [{ kind: 'entities', entities: [face(1)] }] };
  // The delete face is the scene's fourth row: the session rolls back to just before it.
  const INFO = { index: 3, type: 'delete-face', expectedStatement: "deleteFace(box.endFaces()).mode('open').name('Opened box')" };
  const BOUNDARY = { index: 3, type: 'delete-face', line: 9, column: 0 };
  const EDIT = { feature: 'delete-face', edit: TARGET, expectedStatement: INFO.expectedStatement };
  const EXCLUDE = { filePath: FILE, line: 9 };

  /** Open the dialog over the delete face, the engine resolving its faces, and land at the boundary. */
  async function openEdit(parsed: Partial<typeof PARSED> = {}, sources: unknown = SOURCES) {
    server.routes.set('api/feature/sources', () => sources);
    server.routes.set('api/feature-ghost', () => OPENED);
    const rig = mount(scene(true));
    rig.service.enterEdit(TARGET, { ...PARSED, ...parsed }, INFO);
    await vi.advanceTimersByTimeAsync(0);
    rig.service.handleSceneRendered(scene(true), 2, true);
    await vi.advanceTimersByTimeAsync(300);
    return rig;
  }

  it('reopens on one kept chip per face argument and the mode as written, previewing the faces as they were', async () => {
    const rig = await openEdit();
    expect(rig.panel().textContent).toContain('Edit delete face');
    expect(rig.chips()).toEqual(['box.endFaces()']);
    expect(rig.chosen()).toEqual(['Leave open']);
    expect(server.bodies('api/feature/sources')).toEqual([{ before: BOUNDARY }]);
    expect(rig.highlights.at(-1)).toMatchObject({ entities: [face(1)] });
    expect(server.bodies('api/feature-ghost').at(-1)).toEqual({
      feature: 'delete-face',
      faces: boxFaces(1),
      mode: 'open',
      exclude: EXCLUDE,
      valueScope: { kind: 'statement', ...TARGET },
    });
  });

  it('applies an untouched edit with nothing but the statement, a new mode alone — Heal included, which takes the chain out', async () => {
    const untouched = await openEdit();
    untouched.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([EDIT]);
    expect(untouched.service.isActive).toBe(false);

    const capped = await openEdit();
    capped.mode('Cap');
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ mode: 'cap', exclude: EXCLUDE });
    capped.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, mode: 'cap' });

    const healed = await openEdit();
    healed.mode('Heal');
    healed.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, mode: 'heal' });

    // Back on the statement's own mode, nothing is sent for it.
    const back = await openEdit();
    back.mode('Cap');
    back.mode('Leave open');
    back.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual(EDIT);
  });

  it('reopens a heal on Heal, and a refused heal chosen over an open statement holds Apply', async () => {
    const heal = await openEdit({ mode: 'heal' });
    expect(heal.chosen()).toEqual(['Heal']);

    const rig = await openEdit();
    server.routes.set('api/feature-ghost', (body: { mode: string }) =>
      body.mode === 'heal' ? { ...FACES_ONLY, approximate: HEAL_REFUSAL } : OPENED);
    rig.mode('Heal');
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.warnings()).toEqual([HEAL_REFUSAL]);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.warnings()).toEqual([HEAL_REFUSAL]);
    expect(rig.message()).toBe('');
    expect(applies()).toEqual([]);
  });

  it('sends the faces whole once they changed, the statement\'s own kept by their place, with the boundary for a face', async () => {
    const rig = await openEdit();
    rig.click(face(4));
    await vi.advanceTimersByTimeAsync(300);
    const KEPT_AND_PICKED = [{ kind: 'verbatim', sourceIndex: 0 }, { kind: 'face', shapeId: 'box-solid', index: 4 }];
    // The preview reads the bodies as of before the statement, and its
    // statement is written with the face resolved at that boundary.
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ faces: boxFaces(1, 4), exclude: EXCLUDE });
    expect(sent('api/apply-feature').filter(body => body.preview).at(-1))
      .toEqual({ ...EDIT, before: BOUNDARY, faces: KEPT_AND_PICKED, preview: true });
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, before: BOUNDARY, faces: KEPT_AND_PICKED });

    const replaced = await openEdit();
    replaced.remove(0);
    replaced.click(face(3));
    replaced.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, before: BOUNDARY, faces: boxFaces(3) });
  });

  describe('a statement that names no faces', () => {
    // `select(…)` then `deleteFace()`: the engine resolves the one slot, the selection.
    const NONE = { facesTexts: [], facesRefs: [], facesArg: '' };
    const SELECTION_SOURCES = { ok: true, feature: 'delete-face', faces: [{ kind: 'entities', entities: [face(1), face(2)] }] };

    it('reopens on "Current: last selection", lit and previewed as the selection, and keeps it on Apply', async () => {
      const rig = await openEdit({ ...NONE, mode: 'heal' }, SELECTION_SOURCES);
      expect(rig.chips()).toEqual(['Current: last selection']);
      expect(rig.highlights.at(-1)).toMatchObject({ entities: [face(1), face(2)] });
      expect(server.bodies('api/feature-ghost').at(-1)).toMatchObject({ faces: boxFaces(1, 2), mode: 'heal', exclude: EXCLUDE });

      rig.mode('Cap');
      rig.apply();
      await vi.advanceTimersByTimeAsync(0);
      // The faces are left out: the statement keeps deleting the selection before it.
      expect(applies().at(-1)).toEqual({ ...EDIT, mode: 'cap' });
      expect(applies().at(-1)).not.toHaveProperty('faces');
    });

    it('starts a pick from the selection, and sends the faces as picks once the user changed them', async () => {
      const rig = await openEdit({ ...NONE, mode: 'heal' }, SELECTION_SOURCES);
      rig.click(face(3));
      expect(rig.chips()).toEqual(['Picked face', 'Picked face', 'Picked face']);
      rig.apply();
      await vi.advanceTimersByTimeAsync(0);
      expect(applies().at(-1)).toEqual({ ...EDIT, before: BOUNDARY, faces: boxFaces(1, 2, 3) });

      const emptied = await openEdit({ ...NONE, mode: 'heal' }, SELECTION_SOURCES);
      emptied.remove(0);
      emptied.apply();
      await vi.advanceTimersByTimeAsync(0);
      expect(emptied.message()).toBe(EMPTY_FACES);
    });
  });

  it('opens from a delete-face row through the registry, and a statement the server cannot edit says why', async () => {
    server.routes.set('api/feature/sources', () => SOURCES);
    const rig = mount(scene(true));
    const registry = new FeatureDialogRegistry();
    // Every other dialog a stand-in that is never open: only the routing is read.
    const idle = { isActive: false, isEditing: false, isPicking: false, sketchUISuspended: false, exit: () => {}, handleSceneRendered: () => {} };
    const others = new Proxy({} as Record<string, unknown>, { get: (_target, key) => key === 'deleteFace' ? rig.service : idle });
    PartFeatureDialogs.register(registry, others as unknown as PartDialogServices);

    expect(registry.editsRowType('delete-face')).toBe(true);
    const dialog = registry.forStatement(PARSED)!;
    expect(dialog.id).toBe('delete-face');
    dialog.enterEdit!(TARGET, PARSED, INFO, rowOf('df'));
    expect(rig.service.isEditing).toBe(true);
    expect(rig.chips()).toEqual(['box.endFaces()']);
    expect(rig.chosen()).toEqual(['Leave open']);

    const REASON = 'the delete face has arguments the dialog does not understand — edit it in the source';
    server.routes.set('api/feature/parse', () => ({ error: REASON }));
    expect(await parseFeatureAt(TARGET)).toEqual({ ok: false, reason: REASON });
  });
});
