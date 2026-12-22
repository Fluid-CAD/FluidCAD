// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import { setActivePartProvider, type FeatureEditTarget, type GhostSolid } from '../src/api';
import { FeatureGhostOverlay } from '../src/interactive/create-feature/feature-ghost';
import type { OperandRowSeed } from '../src/interactive/create-feature/operand-row-service';
import { CUT_PROMPT, EMPTY_CUT } from '../src/interactive/create-feature/split-cut-slot';
import { EMPTY_FACE_TARGETS, FACE_TARGETS_PROMPT, KEEP_ON_SOLID_FACES } from '../src/interactive/create-feature/split-panel';
import { SplitFeatureService } from '../src/interactive/create-feature/split-service';
import { ALL_SOLIDS } from '../src/interactive/create-feature/split-targets-row';
import { FeatureDialogRegistry, type ParsedFeatureOf } from '../src/interactive/feature-dialog-registry';
import { PartFeatureDialogs, type PartDialogServices } from '../src/interactive/part-feature-dialogs';
import { Navbar } from '../src/ui/navbar';
import { isShownOnBar, toolIndex } from '../src/ui/quick-find/tool-index';
import { TOOLBAR_BTN_ACTIVE, TOOLBAR_BTN_BASE } from '../src/ui/toolbar-styles';
import type { SceneObjectRender } from '../src/types';
import type { SelectedEntity, Viewer } from '../src/viewer';
import { FakeSelectionServer } from './fixtures/fake-selection-server';

// The Split dialog — `split(cut, ...targets).keep(side)` — opened from the
// Split button beside Boolean in the boolean group, with two tabs over its rows,
// Targets, Cut and Keep, in that order. The Solid tab cuts solids: Targets
// takes solids whole, or none for every solid in scope; Cut a plane (an
// origin plane, a `plane()`, a flat face) or a sketch line. The Face tab
// divides faces: Targets is a surface row — a face is that face, of a solid
// or a surface, a surface's row (or its one face) the whole surface — at
// least one; Cut a plane, a sketch line, a surface or a curve. Keep is
// Both, Front or Back, held on Both while a Face target is a solid's face.
// The preview draws the cut and what the split makes as the engine sends
// them; a cut that divides nothing is a warning beside it, a cut the engine
// refuses the dialog's message, holding Apply back. A timeline double-click
// reopens a split on the tab of what it splits, on its own cut whatever its
// kind, and Apply sends only what changed. The dialog talks to a stubbed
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
const services: SplitFeatureService[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  server = new FakeSelectionServer().install();
});

/** Close every dialog and menu a test mounted and empty the page, so a second mount is the one the queries find. */
function unmount(): void {
  for (const service of services.splice(0)) {
    service.exit();
    service.update([]);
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

/**
 * A sketch with a line and a rectangle, a `plane()`, two solids, the sheet
 * to trim and a wall crossing it (surfaces of one face each), a curve
 * projected onto the sheet, a skin of three faces — and, with `split`, the
 * split an edit opens over.
 */
function scene(split = false): SceneObjectRender[] {
  return [
    { id: 'sk', type: 'sketch', name: 'Sketch 1', isContainer: true, ownShapes: [], sceneShapes: [], sourceLocation: at(2) },
    {
      id: 'seam', type: 'line', parentId: 'sk', ownShapes: [], sourceLocation: at(3, 2),
      sceneShapes: [{ shapeId: 'seam-wire', shapeType: 'edge', meshes: MESH }],
    },
    {
      id: 'box', type: 'rect', parentId: 'sk', ownShapes: [], sourceLocation: at(4, 2),
      sceneShapes: [{ shapeId: 'box-wire', shapeType: 'wire', meshes: MESH }],
    },
    {
      id: 'pl', type: 'plane', name: 'Plane 1', ownShapes: [], sourceLocation: at(5),
      sceneShapes: [{ shapeId: 'plane-quad', shapeType: 'face', isMetaShape: true, meshes: MESH }],
    },
    {
      id: 'block', type: 'extrude', name: 'Block', ownShapes: [], sourceLocation: at(6),
      sceneShapes: [{ shapeId: 'block-solid', shapeType: 'solid', meshes: MESH }],
    },
    {
      id: 'post', type: 'extrude', name: 'Post', ownShapes: [], sourceLocation: at(7),
      sceneShapes: [{ shapeId: 'post-solid', shapeType: 'solid', meshes: MESH }],
    },
    {
      id: 'sheet', type: 'extrude', name: 'Sheet', ownShapes: [], sourceLocation: at(8),
      sceneShapes: [{ shapeId: 'sheet-surface', shapeType: 'surface', meshes: MESH, faceVertices: ONE_FACE }],
    },
    {
      id: 'wall', type: 'extrude', name: 'Wall', ownShapes: [], sourceLocation: at(9),
      sceneShapes: [{ shapeId: 'wall-surface', shapeType: 'surface', meshes: MESH, faceVertices: ONE_FACE }],
    },
    {
      id: 'pc', type: 'projected-curve', name: 'Projected Curve 1', ownShapes: [], sourceLocation: at(10),
      sceneShapes: [{ shapeId: 'pc-wire', shapeType: 'wire', meshes: MESH }],
    },
    {
      id: 'skin', type: 'loft', name: 'Skin', ownShapes: [], sourceLocation: at(11),
      sceneShapes: [{ shapeId: 'skin-surface', shapeType: 'surface', meshes: MESH, faceVertices: [[0], [1], [2]] }],
    },
    ...(split ? [{
      id: 'sp', type: 'split', name: 'Split 1', ownShapes: [], sourceLocation: at(12),
      sceneShapes: [{ shapeId: 'sp-surface', shapeType: 'surface', meshes: MESH, faceVertices: ONE_FACE }],
    }] : []),
  ] as unknown as SceneObjectRender[];
}
const rowOf = (id: string) => scene(true).find(o => o.id === id)!;

/** A viewer that records the highlight, the pick channels and the origin planes it is told to show; every other call is a no-op. */
function stubViewer() {
  const highlights: { entities: SelectedEntity[]; wireIds: string[]; shapeIds: string[]; planeQuadIds: string[] }[] = [];
  const shown = { planes: false, onPick: null as null | ((name: string) => void) };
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
    showStandardPlanes: (onPick: (name: string) => void) => {
      shown.planes = true;
      shown.onPick = onPick;
    },
    hideStandardPlanes: () => {
      shown.planes = false;
    },
  };
  const viewer = new Proxy(base, {
    get: (target, key) => (key in target ? target[key as string] : () => () => {}),
    set: (target, key, value) => {
      target[key as string] = value;
      return true;
    },
  }) as unknown as Viewer;
  return { viewer, highlights, channels: base, shown };
}

type Row = 'cut' | 'targets' | 'solids';
type Mode = 'Solid' | 'Face';

/** The bar as main.ts builds it: the boolean group the Split button joins, the dialog opened from it. */
function mount(objects: SceneObjectRender[] = scene(), opts: { onEnter?: () => OperandRowSeed | void } = {}) {
  unmount();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const navbar = new Navbar(container);
  navbar.addGroup('create', { immune: true });
  navbar.addGroup('boolean');
  const { viewer, highlights, channels, shown } = stubViewer();
  const service = new SplitFeatureService(container, viewer, navbar, { onEnter: opts.onEnter, filePath: () => FILE });
  services.push(service);
  service.update(objects);

  const splitButton = () => container.querySelector<HTMLButtonElement>('button[aria-label^="Split solids"]')!;
  const panel = () => document.getElementById('fluidcad-split-panel')!;
  const chips = (row: Row) =>
    [...panel().querySelectorAll<HTMLElement>(`[data-role="${row}-slot"] span.truncate[title]`)].map(el => el.textContent);
  const badges = (row: Row) =>
    [...panel().querySelectorAll<HTMLElement>(`[data-role="${row}-slot"] .badge`)].map(el => el.textContent);
  const prompt = (row: Row) => panel().querySelector<HTMLElement>(`[data-role="${row}-slot"] span.leading-snug`)?.textContent ?? null;
  const label = (row: Row) => panel().querySelector<HTMLElement>(`[data-role="${row}-slot"] span.text-base-content\\/70`)!.textContent;
  const remove = (row: Row, index: number) =>
    panel().querySelectorAll<HTMLButtonElement>(`[data-role="${row}-slot"] button[title="Remove this selection"]`)[index].click();
  const message = () => panel().querySelector('[data-role="message"]')!.textContent;
  /** The warnings on show, one per line; none while their box is hidden. */
  const warnings = () => {
    const box = panel().querySelector<HTMLElement>('[data-role="warnings"]')!;
    return box.classList.contains('hidden') ? [] : [...box.children].map(line => line.textContent);
  };
  const keepSelect = () => panel().querySelector<HTMLSelectElement>('[data-role="keep"]')!;
  /** The note under Keep; null while it is hidden. */
  const keepNote = () => {
    const note = panel().querySelector<HTMLElement>('[data-role="keep-note"]')!;
    return note.classList.contains('hidden') ? null : note.textContent;
  };
  const tabs = () => [...panel().querySelectorAll<HTMLButtonElement>('[data-role="mode-tabs"] button')];
  /** Choose a tab as the user does. */
  const tab = (mode: Mode) => tabs().find(button => button.textContent === mode)!.click();
  const activeTab = () => tabs().find(button => button.className.includes('btn-primary'))!.textContent;
  /** The rows on show, top to bottom, by their labels. */
  const rowsOnShow = () => [...panel().querySelectorAll<HTMLElement>('[data-role$="-slot"], [data-role="keep-label"]')]
    .filter(el => !el.closest('.hidden'))
    .map(el => el.dataset.role === 'keep-label' ? 'Keep' : el.querySelector('span.text-base-content\\/70')!.textContent);
  /** Choose the side to keep as the user does. */
  const keep = (side: 'both' | 'front' | 'back') => {
    keepSelect().value = side;
    keepSelect().dispatchEvent(new Event('change'));
  };
  const arm = (row: Row) => service.dialogPanel.armRow(row);
  const apply = () => panel().querySelector<HTMLButtonElement>('[data-role="apply"]')!.click();
  const click = (entity: SelectedEntity) => service.handleClick(entity.shapeId, entity.sub);
  /** A shown origin plane clicked. */
  const originPlane = (name: 'xy' | 'xz' | 'yz') => shown.onPick!(name);
  return {
    container, navbar, service, highlights, channels, shown, splitButton, panel, chips,
    badges, prompt, label, remove, message, warnings, keepSelect, keepNote, keep, tabs, tab, activeTab, rowsOnShow,
    arm, apply, click, originPlane,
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

/** The ghost route's answer for a sheet trimmed along a curve: the curve as a wire, the kept piece a surface, the dropped one red. */
const TRIMMED: { success: true; solids: GhostSolid[] } = {
  success: true,
  solids: [
    { kind: 'wire', meshes: PATCH, plane: { normal: { x: 0, y: 1, z: 0 }, center: { x: 0, y: 0, z: 0 } } },
    { kind: 'surface', meshes: PATCH },
    { kind: 'remove', meshes: PATCH },
  ],
};

/** The ghost route's answer for a solid's faces divided in place: the edges dividing them, as a wire. */
const DIVIDED: { success: true; solids: GhostSolid[] } = { success: true, solids: [{ kind: 'wire', meshes: PATCH }] };

const NOT_DIVIDED = 'split: the cut does not divide any of the targets.';
const NOT_SOLIDS = 'split: a surface cuts surfaces, not solids.';

const XZ = { kind: 'standard', plane: 'xz' };
const PLANE = { kind: 'plane', ...at(5) };
const SEAM = { kind: 'sketchEdge', sketch: at(2), line: at(3, 2) };
const SEAM_GHOST = { kind: 'sketchEdge', filePath: FILE, line: 3, column: 2 };
const statement = (line: number) => ({ kind: 'statement', ...at(line) });
const statementGhost = (line: number) => ({ kind: 'statement', filePath: FILE, line });
const ref = (entity: SelectedEntity) => ({ kind: entity.sub.type, shapeId: entity.shapeId, index: entity.sub.index });
const target = (line: number) => at(line);
/** A pick in a row beside the operand rows lands once its answer settles. */
const settle = () => vi.advanceTimersByTimeAsync(0);
const targetGhost = (line: number) => ({ filePath: FILE, line });

describe('Split on the bar', () => {
  it('stays in the boolean group whatever the scene holds, greyed until it holds a solid or a surface, and opens the dialog from it', () => {
    const { service, splitButton, panel, keepSelect } = mount([]);
    const shown = () => isShownOnBar(splitButton());
    expect(shown()).toBe(true);
    expect(splitButton().disabled).toBe(true);
    for (const ids of [['block'], ['sheet']]) {
      service.update(scene().filter(o => ids.includes(o.id!)));
      expect(splitButton().disabled, ids.join()).toBe(false);
      service.update([]);
    }
    // A curve alone is nothing to split.
    service.update(scene().filter(o => o.id === 'pc'));
    expect(shown()).toBe(true);
    expect(splitButton().disabled).toBe(true);
    expect(toolIndex.get('part:split')!.isDisabled!()).toBe(true);

    service.update(scene());
    splitButton().click();
    expect(service.isActive).toBe(true);
    expect(splitButton().className).toBe(TOOLBAR_BTN_ACTIVE);
    expect(panel().classList.contains('hidden')).toBe(false);
    expect(panel().textContent).toContain('Split');
    expect(keepSelect().value).toBe('both');
    splitButton().click();
    expect(service.isActive).toBe(false);
    expect(splitButton().className).toBe(TOOLBAR_BTN_BASE);
  });

  it('stays open when the scene loses what it splits, its button live to close it', async () => {
    const { service, splitButton, panel, chips, click } = mount();
    splitButton().click();
    click(face(2));
    await settle();
    expect(chips('solids')).toEqual(['Block']);
    service.update([]);
    expect(service.isActive).toBe(true);
    expect(panel().classList.contains('hidden')).toBe(false);
    expect(chips('solids')).toEqual([]);
    expect(splitButton().disabled).toBe(false);
    splitButton().click();
    expect(service.isActive).toBe(false);
    expect(splitButton().disabled).toBe(true);
  });

  it('is run by Quick Find as part:split, found by trim, cut surface and split surface as well as its own words', () => {
    const { service } = mount();
    const entry = toolIndex.get('part:split')!;
    expect(entry.label).toBe('Split');
    expect(entry.tip).toBe('Split solids, or divide faces');
    expect(entry.iconSrc).toContain('split');
    for (const word of ['split', 'cut', 'divide', 'slice', 'trim', 'cut surface', 'split surface']) {
      expect(toolIndex.search(word).map(match => match.tool.id), word).toContain('part:split');
    }
    expect(toolIndex.get('part:trim-surface')).toBeNull();
    entry.run();
    expect(service.isActive).toBe(true);
    expect(entry.isActive!()).toBe(true);
  });
});

describe('the Split dialog — tabs and rows', () => {
  it('opens on the Solid tab, its Targets armed, the rows Targets, Cut and Keep under the tabs in both tabs', () => {
    const { service, panel, tabs, tab, activeTab, rowsOnShow, prompt, channels, shown } = mount();
    service.enter();
    expect(tabs().map(button => button.textContent)).toEqual(['Solid', 'Face']);
    expect(activeTab()).toBe('Solid');
    expect(service.dialogPanel.mode).toBe('solid');
    const tabRow = panel().querySelector('[data-role="mode-tabs"]')!;
    const firstSlot = panel().querySelector('[data-role="solids-slot"]')!;
    expect(tabRow.compareDocumentPosition(firstSlot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(rowsOnShow()).toEqual(['Targets', 'Cut', 'Keep']);
    expect(service.dialogPanel.armedRow).toBe('solids');
    expect(prompt('solids')).toBe(ALL_SOLIDS);
    expect(ALL_SOLIDS).toBe('All solids — or pick the solids to split');
    expect(prompt('cut')).toBe(CUT_PROMPT.solid);
    expect(CUT_PROMPT.solid).toBe('Pick a plane, a flat face or a sketch line');
    expect(panel().querySelector('[data-role="cut-slot"]')!.getAttribute('title')).not.toContain('surface');
    expect(shown.planes).toBe(false);

    tab('Face');
    expect(activeTab()).toBe('Face');
    expect(rowsOnShow()).toEqual(['Targets', 'Cut', 'Keep']);
    expect(service.dialogPanel.armedRow).toBe('targets');
    expect(prompt('targets')).toBe(FACE_TARGETS_PROMPT);
    expect(prompt('cut')).toBe(CUT_PROMPT.face);
    expect(CUT_PROMPT.face).toBe('Pick a plane, a sketch line, a surface or a curve');
    expect(panel().querySelector('[data-role="cut-slot"]')!.getAttribute('title')).toContain('a surface — or faces — where it crosses');
    // A surface row: faces.
    expect(channels).toMatchObject({ pickFilter: 'face', pickSketchWires: false, pickPlanes: false });
  });

  it('arms Cut on a click only — a pick hands nothing on — showing the origin planes, on faces in the Solid tab and on edges too in the Face tab', async () => {
    const { service, channels, shown, arm, click, chips } = mount();
    service.enter();
    click(face(2));
    await settle();
    expect(chips('solids')).toEqual(['Block']);
    expect(service.dialogPanel.armedRow).toBe('solids');
    arm('cut');
    expect(service.isPlanePicking).toBe(true);
    expect(shown.planes).toBe(true);
    expect(channels).toMatchObject({ pickFilter: 'face', pickSketchWires: true, pickPlanes: true, pickAxes: false });

    service.dialogPanel.setMode('face');
    expect(shown.planes).toBe(false);
    click(face(2));
    expect(chips('targets')).toEqual(['Face · Block']);
    expect(service.dialogPanel.armedRow).toBe('targets');
    arm('cut');
    expect(channels).toMatchObject({ pickFilter: 'all', pickSketchWires: true, pickPlanes: true });
  });

  it('keeps what each tab\'s Targets holds across a switch, lighting and sending only the tab on show', async () => {
    server.routes.set('api/feature-ghost', () => DIVIDED);
    const rig = mount();
    rig.service.enter();
    rig.click(face(2));
    await settle();
    rig.tab('Face');
    rig.click(face(4, 'post-solid'));
    expect(rig.highlights.at(-1)).toMatchObject({ entities: [face(4, 'post-solid')], shapeIds: [] });
    rig.arm('cut');
    rig.originPlane('xy');
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toEqual({
      feature: 'split', plane: { kind: 'standard', plane: 'xy' }, keep: 'both', mode: 'face', targets: [ref(face(4, 'post-solid'))],
    });

    rig.tab('Solid');
    expect(rig.chips('solids')).toEqual(['Block']);
    expect(rig.highlights.at(-1)).toMatchObject({ entities: [], shapeIds: ['block-solid'] });
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toEqual({ feature: 'split', plane: { kind: 'standard', plane: 'xy' }, keep: 'both', targets: [targetGhost(6)] });
    rig.apply();
    await settle();
    expect(applies().at(-1)).toEqual({ feature: 'split', targets: [target(6)], plane: { kind: 'standard', plane: 'xy' }, keep: 'both', filePath: FILE });
  });
});

describe('the Split dialog — Solid tab', () => {
  it('takes solids whole, numbered in order, by a face or an edge or their rows; a surface points to the Face tab, a curve is no target', async () => {
    const { service, chips, badges, click, message, highlights, channels, remove } = mount();
    service.enter();
    expect(channels).toMatchObject({ pickFilter: 'all', pickSketchWires: false, pickPlanes: false });
    click(face(2));
    click(edge(0, 'post-solid'));
    await settle();
    expect(chips('solids')).toEqual(['Block', 'Post']);
    expect(badges('solids')).toEqual(['1', '2']);
    expect(highlights.at(-1)).toMatchObject({ shapeIds: ['block-solid', 'post-solid'] });
    click(face(0, 'sheet-surface'));
    await settle();
    expect(message()).toBe('That is a surface — divide its faces in the Face tab.');
    click(edge(0, 'pc-wire'));
    await settle();
    expect(message()).toBe('That shape cannot be split — pick a solid.');
    service.handleTimelinePick(rowOf('wall'));
    expect(message()).toBe('Wall is a surface — divide its faces in the Face tab.');
    service.handleTimelinePick(rowOf('pc'));
    expect(message()).toBe('Projected Curve 1 holds no solid to split — pick a solid\'s row, or a solid in the viewport.');
    expect(chips('solids')).toEqual(['Block', 'Post']);
    // Picked again, a solid comes back off, as its ✕ takes it.
    click(face(0, 'block-solid'));
    await settle();
    expect(chips('solids')).toEqual(['Post']);
    remove('solids', 0);
    expect(chips('solids')).toEqual([]);
  });

  it('cuts with an origin plane, a plane(), a sketch line or a face — as that face, a surface\'s too — and refuses a surface\'s or a curve\'s row', async () => {
    const { service, chips, message, originPlane, highlights, arm, click } = mount();
    service.enter();
    arm('cut');
    originPlane('xz');
    expect(chips('cut')).toEqual(['XZ plane']);
    service.handlePlanePick('plane-quad');
    expect(chips('cut')).toEqual(['Plane 1']);
    expect(highlights.at(-1)).toMatchObject({ planeQuadIds: ['plane-quad'] });
    expect(service.handleSketchPick('seam-wire')).toBe(true);
    await settle();
    expect(chips('cut')).toEqual(['Line · Sketch 1']);
    expect(highlights.at(-1)).toMatchObject({ wireIds: ['seam-wire'] });
    service.handleSketchPick('box-wire');
    await settle();
    expect(message()).toBe('Only a sketched line, arc, circle, ellipse, elliptical arc or spline seeds a split — pick one of the sketch.');

    // A face is that face — flat ones stand for their plane —, a surface's face too: never the surface whole.
    click(face(1));
    click(face(3));
    await settle();
    expect(chips('cut')).toEqual(['Face · Block', 'Face · Block']);
    click(face(0, 'sheet-surface'));
    await settle();
    expect(chips('cut')).toEqual(['Face · Sheet']);
    expect(highlights.at(-1)).toMatchObject({ entities: [face(0, 'sheet-surface')] });

    service.handleTimelinePick(rowOf('wall'));
    expect(message()).toBe('Wall parts no solid — divide faces with it in the Face tab.');
    service.handleTimelinePick(rowOf('pc'));
    expect(message()).toBe('Projected Curve 1 parts no solid — divide faces with it in the Face tab.');
    service.handleTimelinePick(rowOf('sk'));
    expect(message()).toBe('Sketch 1 is no cut for solids — pick a plane\'s row or a sketch line\'s, or a plane, a flat face or a sketch line in the viewport.');
    expect(chips('cut')).toEqual(['Face · Sheet']);
    // A curve's edge reaching the row is refused alike.
    click(edge(0, 'pc-wire'));
    await settle();
    expect(message()).toBe('A curve parts no solid — divide faces with it in the Face tab.');
  });

  it('lands a timeline row the armed row cannot take in the other one: a solid while Cut is armed, a plane() while Targets is', () => {
    const { service, chips, arm } = mount();
    service.enter();
    arm('cut');
    service.handleTimelinePick(rowOf('block'));
    expect(chips('solids')).toEqual(['Block']);
    expect(service.dialogPanel.armedRow).toBe('solids');
    service.handleTimelinePick(rowOf('pl'));
    expect(chips('cut')).toEqual(['Plane 1']);
    expect(service.dialogPanel.armedRow).toBe('cut');
  });

  it('opens on a plane() clicked before it and on the solids a selection is on, Targets armed', () => {
    const rig = mount(scene(), { onEnter: () => ({ seed: [face(1), edge(2, 'post-solid'), face(0, 'sheet-surface')], pendingPlaneShapeId: 'plane-quad' }) });
    rig.service.enter();
    expect(rig.activeTab()).toBe('Solid');
    expect(rig.chips('cut')).toEqual(['Plane 1']);
    expect(rig.chips('solids')).toEqual(['Block', 'Post']);
    expect(rig.service.dialogPanel.armedRow).toBe('solids');
  });

  it('refuses an Apply with no cut, and applies a plane of every solid, a plane() of two solids keeping the back, a sketch line and flat faces', async () => {
    const rig = mount();
    rig.service.enter();
    rig.apply();
    await settle();
    expect(rig.message()).toBe(EMPTY_CUT.solid);
    expect(applies()).toEqual([]);
    rig.arm('cut');
    rig.originPlane('xz');
    rig.apply();
    await settle();
    expect(applies()).toEqual([{ feature: 'split', targets: [], plane: XZ, keep: 'both', filePath: FILE }]);
    expect(rig.service.isActive).toBe(false);

    const plane = mount();
    plane.service.enter();
    plane.click(face(1));
    plane.click(face(0, 'post-solid'));
    await settle();
    plane.arm('cut');
    plane.service.handlePlanePick('plane-quad');
    plane.keep('back');
    plane.apply();
    await settle();
    expect(applies().at(-1)).toEqual({ feature: 'split', targets: [target(6), target(7)], plane: PLANE, keep: 'back', filePath: FILE });

    const seam = mount();
    seam.service.enter();
    seam.arm('cut');
    seam.service.handleSketchPick('seam-wire');
    await settle();
    seam.apply();
    await settle();
    expect(applies().at(-1)).toEqual({ feature: 'split', targets: [], plane: SEAM, keep: 'both', filePath: FILE });

    const faces = mount();
    faces.service.enter();
    faces.arm('cut');
    faces.click(face(1));
    faces.click(face(3));
    await settle();
    faces.apply();
    await settle();
    expect(applies().at(-1)).toEqual({ feature: 'split', targets: [], cut: [ref(face(1)), ref(face(3))], keep: 'both', filePath: FILE });
  });

  it('lets go of a surface or a curve cut on the way to the Solid tab, and keeps faces', async () => {
    const rig = mount();
    rig.service.enter();
    rig.tab('Face');
    rig.arm('cut');
    rig.service.handleTimelinePick(rowOf('wall'));
    expect(rig.chips('cut')).toEqual(['Wall']);
    rig.tab('Solid');
    expect(rig.chips('cut')).toEqual([]);
    rig.tab('Face');
    rig.arm('cut');
    rig.click(face(1));
    rig.click(face(2));
    await settle();
    rig.tab('Solid');
    expect(rig.chips('cut')).toEqual(['Face · Block', 'Face · Block']);
  });
});

describe('the Split dialog — Face tab', () => {
  it('takes a face as that face, of a solid or of a surface, a surface whose one face it is and its row whole, and refuses a solid\'s row', () => {
    const { service, tab, chips, click, highlights, message } = mount();
    service.enter();
    tab('Face');
    click(face(2));
    click(face(1, 'skin-surface'));
    click(face(0, 'sheet-surface'));
    expect(chips('targets')).toEqual(['Face · Block', 'Face · Skin', 'Sheet']);
    expect(highlights.at(-1)).toMatchObject({ entities: [face(2), face(1, 'skin-surface')], shapeIds: ['sheet-surface'] });
    service.handleTimelinePick(rowOf('skin'));
    expect(chips('targets')).toEqual(['Face · Block', 'Face · Skin', 'Sheet', 'Skin']);
    expect(service.handleTimelinePick(rowOf('block'))).toBe(true);
    expect(message()).toContain('Block holds no surface');
    // An edge is no face: the row stays as it was.
    click(edge(3));
    expect(chips('targets')).toEqual(['Face · Block', 'Face · Skin', 'Sheet', 'Skin']);
    // A click on what it holds takes it back off.
    click(face(1, 'skin-surface'));
    expect(chips('targets')).toEqual(['Face · Block', 'Sheet', 'Skin']);
  });

  it('grows Targets by a face\'s bucket on a double-click and by a right-click group, as plain faces; Cut grows by neither', async () => {
    server.bucket = () => ({ members: [face(1), face(2), face(3), face(4)] });
    const { service, tab, chips, click, arm } = mount();
    service.enter();
    tab('Face');
    click(face(2));
    await service.handleDoubleClick('block-solid', face(2).sub);
    expect(chips('targets')).toHaveLength(4);
    arm('cut');
    click(face(1));
    await settle();
    await service.handleDoubleClick('block-solid', face(1).sub);
    expect(chips('cut')).toEqual(['Face · Block']);
  });

  it('cuts with a plane, a sketch line, a surface — whole or as faces — or a curve — whole or as edges', async () => {
    const { service, tab, arm, chips, click, originPlane, highlights } = mount();
    service.enter();
    tab('Face');
    arm('cut');
    originPlane('yz');
    expect(chips('cut')).toEqual(['YZ plane']);
    service.handleSketchPick('seam-wire');
    await settle();
    expect(chips('cut')).toEqual(['Line · Sketch 1']);
    click(face(0, 'wall-surface'));
    await settle();
    expect(chips('cut')).toEqual(['Wall']);
    expect(highlights.at(-1)).toMatchObject({ shapeIds: ['wall-surface'] });
    click(face(2, 'skin-surface'));
    await settle();
    expect(chips('cut')).toEqual(['Face · Skin']);
    click(edge(0, 'pc-wire'));
    await settle();
    expect(chips('cut')).toEqual(['Projected Curve 1']);
    click(edge(1, 'wall-surface'));
    click(edge(2, 'wall-surface'));
    await settle();
    expect(chips('cut')).toEqual(['Edge · Wall', 'Edge · Wall']);
    service.handleTimelinePick(rowOf('skin'));
    expect(chips('cut')).toEqual(['Skin']);
    service.handleTimelinePick(rowOf('pc'));
    expect(chips('cut')).toEqual(['Projected Curve 1']);
  });

  it('lands a plane()\'s or a curve\'s row in Cut while Targets is armed, and a surface\'s row in the armed row', () => {
    const { service, tab, chips, arm } = mount();
    service.enter();
    tab('Face');
    service.handleTimelinePick(rowOf('pc'));
    expect(chips('cut')).toEqual(['Projected Curve 1']);
    expect(service.dialogPanel.armedRow).toBe('cut');
    service.handleTimelinePick(rowOf('wall'));
    expect(chips('cut')).toEqual(['Wall']);
    arm('targets');
    service.handleTimelinePick(rowOf('sheet'));
    expect(chips('targets')).toEqual(['Sheet']);
    service.handleTimelinePick(rowOf('pl'));
    expect(chips('cut')).toEqual(['Plane 1']);
  });

  it('refuses an Apply with no target, then applies the faces in pick order, the tab and the cut', async () => {
    const rig = mount();
    rig.service.enter();
    rig.tab('Face');
    rig.arm('cut');
    rig.click(edge(0, 'pc-wire'));
    await settle();
    rig.apply();
    await settle();
    expect(rig.message()).toBe(EMPTY_FACE_TARGETS);
    expect(applies()).toEqual([]);

    rig.arm('targets');
    rig.click(face(0, 'sheet-surface'));
    rig.click(face(2, 'skin-surface'));
    rig.keep('front');
    rig.apply();
    await settle();
    expect(applies().at(-1)).toEqual({
      feature: 'split', mode: 'face', targets: [statement(8), ref(face(2, 'skin-surface'))], cut: [statement(10)], keep: 'front', filePath: FILE,
    });
  });

  it('holds Keep on Both while a target is a face of a solid, saying why, and gives the side back once none is', async () => {
    const rig = mount();
    rig.service.enter();
    rig.tab('Face');
    rig.click(face(0, 'sheet-surface'));
    rig.keep('front');
    expect(rig.keepNote()).toBeNull();
    expect(rig.keepSelect().disabled).toBe(false);

    rig.click(face(2));
    expect(rig.keepSelect().value).toBe('both');
    expect(rig.keepSelect().disabled).toBe(true);
    expect(rig.keepNote()).toBe(KEEP_ON_SOLID_FACES);
    expect(KEEP_ON_SOLID_FACES).toContain('dropping a side would open the solid');
    rig.arm('cut');
    rig.originPlane('xy');
    rig.apply();
    await settle();
    expect(applies().at(-1)).toMatchObject({ mode: 'face', targets: [statement(8), ref(face(2))], keep: 'both' });

    // The solid's face taken back off, the side chosen comes back; the Solid tab never holds it.
    const rig2 = mount();
    rig2.service.enter();
    rig2.tab('Face');
    rig2.click(face(0, 'sheet-surface'));
    rig2.keep('back');
    rig2.click(face(2));
    expect(rig2.keepSelect().value).toBe('both');
    rig2.click(face(2));
    expect(rig2.keepSelect().value).toBe('back');
    expect(rig2.keepNote()).toBeNull();
    rig2.click(face(2));
    rig2.tab('Solid');
    expect(rig2.keepSelect().value).toBe('back');
    expect(rig2.keepSelect().disabled).toBe(false);
  });

  it('opens on the Face tab with the faces selected before it, as clicks on them are taken', () => {
    const rig = mount(scene(), { onEnter: () => ({ seed: [face(1), face(0, 'sheet-surface'), face(2, 'skin-surface')] }) });
    rig.service.enter();
    expect(rig.activeTab()).toBe('Face');
    expect(rig.chips('targets')).toEqual(['Face · Block', 'Sheet', 'Face · Skin']);
    expect(rig.chips('solids')).toEqual([]);
    expect(rig.service.dialogPanel.armedRow).toBe('targets');
    // A solid's face among them: Keep stays on Both.
    expect(rig.keepNote()).toBe(KEEP_ON_SOLID_FACES);
  });
});

describe('the Split dialog — preview, warnings and refusals', () => {
  it('previews the Solid tab\'s cuts in the plane or the cut field, drawn as the engine sends them', async () => {
    server.routes.set('api/feature-ghost', () => TRIMMED);
    const set = vi.spyOn(FeatureGhostOverlay.prototype, 'set');
    const rig = mount();
    rig.service.enter();
    await vi.advanceTimersByTimeAsync(300);
    expect(server.count('api/feature-ghost')).toBe(0);

    rig.arm('cut');
    rig.originPlane('xy');
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toEqual({ feature: 'split', plane: { kind: 'standard', plane: 'xy' }, keep: 'both', targets: [] });
    // The cut draws as a plane unless the engine names its kind (a curve is a wire), the pieces as it tags them.
    expect(set).toHaveBeenLastCalledWith(TRIMMED.solids, 'plane');

    rig.service.handlePlanePick('plane-quad');
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ plane: { kind: 'plane', filePath: FILE, line: 5 } });

    rig.service.handleSketchPick('seam-wire');
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ plane: SEAM_GHOST });

    rig.click(face(1));
    rig.click(face(2));
    rig.arm('solids');
    rig.click(face(0, 'post-solid'));
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toEqual({ feature: 'split', cut: [ref(face(1)), ref(face(2))], keep: 'both', targets: [targetGhost(7)] });
  });

  it('previews nothing in the Face tab until a target is picked, then a solid\'s faces divided as the edges dividing them and a surface\'s pieces kept and dropped', async () => {
    server.routes.set('api/feature-ghost', () => DIVIDED);
    const set = vi.spyOn(FeatureGhostOverlay.prototype, 'set');
    const rig = mount();
    rig.service.enter();
    rig.tab('Face');
    rig.arm('cut');
    rig.originPlane('xy');
    await vi.advanceTimersByTimeAsync(300);
    expect(server.count('api/feature-ghost')).toBe(0);

    rig.arm('targets');
    rig.click(face(2));
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toEqual({
      feature: 'split', plane: { kind: 'standard', plane: 'xy' }, keep: 'both', mode: 'face', targets: [ref(face(2))],
    });
    expect(set).toHaveBeenLastCalledWith(DIVIDED.solids, 'plane');

    server.routes.set('api/feature-ghost', () => TRIMMED);
    rig.click(face(2));
    rig.service.handleTimelinePick(rowOf('sheet'));
    rig.arm('cut');
    rig.click(edge(0, 'pc-wire'));
    rig.keep('back');
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toEqual({ feature: 'split', cut: [statementGhost(10)], keep: 'back', mode: 'face', targets: [statementGhost(8)] });
    expect(set).toHaveBeenLastCalledWith(TRIMMED.solids, 'plane');
  });

  it('says beside the preview that the cut divides nothing, and lets Apply through', async () => {
    server.routes.set('api/feature-ghost', () => ({ ...TRIMMED, warnings: [NOT_DIVIDED] }));
    const rig = mount();
    rig.service.enter();
    rig.tab('Face');
    rig.click(face(0, 'sheet-surface'));
    rig.arm('cut');
    rig.click(edge(0, 'pc-wire'));
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.warnings()).toEqual([NOT_DIVIDED]);
    expect(rig.message()).toBe('');
    rig.apply();
    await settle();
    expect(applies().at(-1)).toMatchObject({ mode: 'face', cut: [statement(10)], targets: [statement(8)] });
  });

  it('shows the engine\'s refusal as its message and holds Apply back until the rows change', async () => {
    server.routes.set('api/feature-ghost', () => ({ success: false, surface: true, reason: NOT_SOLIDS }));
    const clear = vi.spyOn(FeatureGhostOverlay.prototype, 'clear');
    const rig = mount();
    rig.service.enter();
    rig.click(face(1));
    await settle();
    rig.arm('cut');
    // A curved face of the post: no plane, so a surface — which parts no solid.
    rig.click(face(4, 'post-solid'));
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.message()).toBe(NOT_SOLIDS);
    expect(rig.warnings()).toEqual([]);
    expect(clear).toHaveBeenCalled();

    // Apply answers the refusal instead of writing a statement that fails.
    rig.apply();
    await settle();
    expect(applies()).toEqual([]);
    expect(rig.message()).toBe(NOT_SOLIDS);
    expect(rig.service.isActive).toBe(true);

    // A plane in its place, the engine takes the cut: Apply goes through.
    server.routes.set('api/feature-ghost', () => TRIMMED);
    rig.originPlane('xz');
    await settle();
    expect(rig.message()).toBe('');
    await vi.advanceTimersByTimeAsync(300);
    rig.apply();
    await settle();
    expect(applies().at(-1)).toMatchObject({ plane: XZ, targets: [target(6)] });
  });

  it('does not hold an Apply back by a refusal of a scene that has since changed', async () => {
    server.routes.set('api/feature-ghost', () => ({ success: false, surface: true, reason: NOT_SOLIDS }));
    const rig = mount();
    rig.service.enter();
    rig.click(face(1));
    await settle();
    rig.arm('cut');
    rig.click(face(4, 'post-solid'));
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.message()).toBe(NOT_SOLIDS);
    // A render arrives (the code changed): what was refused no longer speaks for it — the face's id died with it.
    server.routes.set('api/feature-ghost', () => new Promise(() => {}));
    rig.service.update(scene());
    rig.originPlane('xz');
    rig.apply();
    await settle();
    expect(applies().at(-1)).toMatchObject({ plane: XZ, targets: [target(6)] });
  });
});

describe('editing a split', () => {
  const TARGET: FeatureEditTarget = at(12);
  const PARSED = {
    feature: 'split',
    planeText: `'xz'`,
    keep: 'back',
    targetTexts: ['block', 'post'],
    targetRefs: [{ line: 6, column: 0 }, { line: 7, column: 0 }],
  } as ParsedFeatureOf<'split'>;
  const SOURCES = {
    ok: true,
    feature: 'split',
    mode: 'solid',
    targets: [{ kind: 'sketch', ...at(6) }, { kind: 'sketch', ...at(7) }],
    plane: { kind: 'opaque' },
    cutKind: 'plane',
    keep: 'back',
  };
  /** A split dividing faces: the sheet trimmed by the wall. */
  const FACE_PARSED = { planeText: 'wall', keep: 'front', targetTexts: ['sheet'], targetRefs: [{ line: 8, column: 0 }] } as Partial<typeof PARSED>;
  const FACE_SOURCES = {
    mode: 'face', plane: { kind: 'sketch', ...at(9) }, cutKind: 'surface', targets: [{ kind: 'sketch', ...at(8) }], keep: 'front',
  } as Partial<typeof SOURCES>;
  // The split is the scene's eleventh row: the session rolls back to just before it.
  const INFO = { index: 10, type: 'split', expectedStatement: "split('xz', block, post).keep('back').name('Split 1')" };
  const BOUNDARY = { index: 10, type: 'split', line: 12, column: 0 };
  const EDIT = { feature: 'split', edit: TARGET, expectedStatement: INFO.expectedStatement };
  const EXCLUDE = { filePath: FILE, line: 12 };

  /** Open the dialog over the split, the engine resolving its cut and targets, and land at the boundary. */
  async function openEdit(parsed: Partial<typeof PARSED> = {}, sources: Partial<typeof SOURCES> = {}, info = INFO) {
    server.routes.set('api/feature/sources', () => ({ ...SOURCES, ...sources }));
    if (!server.routes.has('api/feature-ghost')) {
      server.routes.set('api/feature-ghost', () => TRIMMED);
    }
    const rig = mount(scene(true));
    rig.service.enterEdit(TARGET, { ...PARSED, ...parsed }, info);
    await settle();
    rig.service.handleSceneRendered(scene(true), 9, true);
    await vi.advanceTimersByTimeAsync(300);
    return rig;
  }

  it('reopens a split of solids on the Solid tab — its plane, its solids, its side — previewing the bodies as they were before it, and applies nothing it did not change', async () => {
    const rig = await openEdit();
    expect(rig.panel().textContent).toContain('Edit split');
    expect(rig.activeTab()).toBe('Solid');
    expect(rig.chips('cut')).toEqual(['XZ plane']);
    expect(rig.chips('solids')).toEqual(['Block', 'Post']);
    expect(rig.keepSelect().value).toBe('back');
    expect(server.bodies('api/feature/sources')).toEqual([{ before: BOUNDARY }]);
    expect(sent('api/feature-ghost').at(-1)).toEqual({
      feature: 'split', plane: XZ, keep: 'back', targets: [targetGhost(6), targetGhost(7)], exclude: EXCLUDE,
    });
    rig.apply();
    await settle();
    expect(applies()).toEqual([EDIT]);
    expect(rig.service.isActive).toBe(false);
  });

  it('sends a new side alone, a target taken out as the list left, and a new plane', async () => {
    const side = await openEdit();
    side.keep('front');
    side.apply();
    await settle();
    expect(applies().at(-1)).toEqual({ ...EDIT, keep: 'front' });

    const fewer = await openEdit();
    fewer.remove('solids', 1);
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ targets: [targetGhost(6)], exclude: EXCLUDE });
    fewer.apply();
    await settle();
    expect(applies().at(-1)).toEqual({ ...EDIT, targets: [{ kind: 'feature', ...at(6) }] });

    const plane = await openEdit();
    plane.arm('cut');
    plane.originPlane('yz');
    plane.apply();
    await settle();
    expect(applies().at(-1)).toEqual({ ...EDIT, plane: { kind: 'standard', plane: 'yz' } });
  });

  it('reopens a split of faces on the Face tab — its cut, its targets kept, its side — and sends the tab only with a changed list', async () => {
    const rig = await openEdit(FACE_PARSED, FACE_SOURCES);
    expect(rig.activeTab()).toBe('Face');
    expect(rig.chips('cut')).toEqual(['Wall']);
    // A kept target reads as written.
    expect(rig.chips('targets')).toEqual(['Sheet']);
    expect(rig.chips('solids')).toEqual([]);
    expect(rig.keepSelect().value).toBe('front');
    expect(rig.keepNote()).toBeNull();
    expect(rig.highlights.at(-1)).toMatchObject({ shapeIds: ['sheet-surface', 'wall-surface'] });
    const ghost = sent('api/feature-ghost').at(-1);
    expect(ghost).toEqual({ feature: 'split', cut: [statementGhost(9)], keep: 'front', mode: 'face', targets: [statementGhost(8)], exclude: EXCLUDE });
    rig.apply();
    await settle();
    expect(applies().at(-1)).toEqual(EDIT);

    // One more face: the whole list, the statement's own by its place, the face against the boundary.
    const more = await openEdit(FACE_PARSED, FACE_SOURCES);
    more.click(face(1, 'skin-surface'));
    expect(more.chips('targets')).toEqual(['Sheet', 'Face · Skin']);
    more.apply();
    await settle();
    expect(applies().at(-1)).toEqual({
      ...EDIT, before: BOUNDARY, mode: 'face', targets: [{ kind: 'verbatim', sourceIndex: 0 }, ref(face(1, 'skin-surface'))],
    });
  });

  it('opens on the tab the engine says when the scene told otherwise, and holds Keep on Both over a solid\'s faces kept', async () => {
    // `split('xz', top).keep('back')`, `top` a face selection of the block's: no surface named, the engine says faces.
    const rig = await openEdit(
      { targetTexts: ['top'], targetRefs: [{ line: 6, column: 0 }] },
      { mode: 'face', targets: [{ kind: 'entities', entities: [face(5)] }] },
    );
    expect(rig.activeTab()).toBe('Face');
    expect(rig.chips('targets')).toEqual(['Face · Block']);
    expect(rig.chips('solids')).toEqual([]);
    expect(rig.highlights.at(-1)).toMatchObject({ entities: [face(5)] });
    expect(rig.keepSelect().value).toBe('both');
    expect(rig.keepNote()).toBe(KEEP_ON_SOLID_FACES);
    // The statement's side is not one it can keep: Apply writes Both.
    rig.apply();
    await settle();
    expect(applies().at(-1)).toEqual({ ...EDIT, keep: 'both' });
  });

  it('opens the other tab\'s Targets empty, refusing an empty Face tab, and sends that tab\'s list whole', async () => {
    const faces = await openEdit();
    faces.tab('Face');
    expect(faces.chips('targets')).toEqual([]);
    faces.apply();
    await settle();
    expect(faces.message()).toBe(EMPTY_FACE_TARGETS);
    faces.service.handleTimelinePick(rowOf('wall'));
    faces.apply();
    await settle();
    expect(applies().at(-1)).toEqual({ ...EDIT, mode: 'face', targets: [statement(9)] });

    // A split of faces moved to the Solid tab: every solid, unless solids are picked.
    const solids = await openEdit(FACE_PARSED, FACE_SOURCES);
    solids.tab('Solid');
    expect(solids.chips('solids')).toEqual([]);
    expect(solids.chips('targets')).toEqual(['Sheet']);
    // The statement's own surface cut, refused for solids, is the engine's to say.
    solids.apply();
    await settle();
    expect(applies().at(-1)).toEqual({ ...EDIT, targets: [] });
  });

  it('reopens an old `{ keep }` statement on its side, writing it back as it is — the chain the server writes — and a new side as sent', async () => {
    const OLD = { ...INFO, expectedStatement: "split('xz', { keep: 'back' }, block, post).name('Split 1')" };
    const untouched = await openEdit({}, {}, OLD);
    expect(untouched.keepSelect().value).toBe('back');
    untouched.apply();
    await settle();
    expect(applies().at(-1)).toEqual({ ...EDIT, expectedStatement: OLD.expectedStatement });

    const front = await openEdit({}, {}, OLD);
    front.keep('front');
    front.apply();
    await settle();
    expect(applies().at(-1)).toEqual({ ...EDIT, expectedStatement: OLD.expectedStatement, keep: 'front' });
  });

  it('re-picks a kept surface cut as faces with the boundary, its ✕ going back to the statement\'s own', async () => {
    const faces = await openEdit(FACE_PARSED, FACE_SOURCES);
    faces.arm('cut');
    faces.click(face(1));
    faces.click(face(2));
    faces.apply();
    await settle();
    expect(applies().at(-1)).toEqual({ ...EDIT, before: BOUNDARY, cut: [ref(face(1)), ref(face(2))] });

    const back = await openEdit(FACE_PARSED, FACE_SOURCES);
    back.arm('cut');
    back.click(edge(0, 'pc-wire'));
    expect(back.chips('cut')).toEqual(['Projected Curve 1']);
    back.remove('cut', 0);
    expect(back.chips('cut')).toEqual(['Wall']);
  });

  it('previews a kept curve, faces, a seed line and a plane() as the engine resolved and built them', async () => {
    // Each reads as a pick of the same cut would, whatever the statement writes it as.
    const cases: [Partial<typeof SOURCES>, unknown, string][] = [
      [{ plane: { kind: 'sketch', ...at(10) }, cutKind: 'curve' }, { cut: [statementGhost(10)] }, 'Projected Curve 1'],
      [{ plane: { kind: 'entities', entities: [face(1), face(3)] }, cutKind: 'surface' }, { cut: [ref(face(1)), ref(face(3))] }, '2 faces · Block'],
      [{ plane: { kind: 'entities', entities: [face(1)] }, cutKind: 'plane' }, { cut: [ref(face(1))] }, 'Face · Block'],
      [{ plane: { kind: 'sketch', ...at(3, 2) }, cutKind: 'sheet' }, { plane: SEAM_GHOST }, 'Line · Sketch 1'],
      [{ plane: { kind: 'sketch', ...at(5) }, cutKind: 'plane' }, { plane: { kind: 'plane', filePath: FILE, line: 5 } }, 'Plane 1'],
    ];
    for (const [sources, cut, chip] of cases) {
      const rig = await openEdit({ planeText: 'cutter' }, sources);
      expect(rig.chips('cut'), JSON.stringify(sources)).toEqual([chip]);
      const ghost = sent('api/feature-ghost').at(-1);
      expect(ghost, JSON.stringify(sources)).toEqual({ feature: 'split', ...cut as object, keep: 'back', targets: [targetGhost(6), targetGhost(7)], exclude: EXCLUDE });
    }
  });

  it('keeps an expression it keeps by, and previews nothing for a cut the engine could not place', async () => {
    const expr = await openEdit({ keep: { ref: 'side' } as unknown as 'front' });
    expect(expr.keepSelect().classList.contains('hidden')).toBe(true);
    expr.apply();
    await settle();
    expect(applies().at(-1)).toEqual(EDIT);

    const previews = server.count('api/feature-ghost');
    const opaque = await openEdit({ planeText: 'cutAt(3)' }, { plane: { kind: 'opaque' }, cutKind: 'plane' });
    expect(opaque.chips('cut')).toEqual(['cutAt(3)']);
    expect(server.count('api/feature-ghost')).toBe(previews);
    // Applied untouched, it is written back as it was.
    opaque.apply();
    await settle();
    expect(applies().at(-1)).toEqual(EDIT);
  });

  it('opens from a split row through the registry', async () => {
    server.routes.set('api/feature/sources', () => SOURCES);
    const rig = mount(scene(true));
    const registry = new FeatureDialogRegistry();
    // Every other dialog a stand-in that is never open: only the routing is read.
    const idle = { isActive: false, isEditing: false, isPicking: false, sketchUISuspended: false, exit: () => {}, handleSceneRendered: () => {} };
    const others = new Proxy({} as Record<string, unknown>, { get: (_target, key) => key === 'split' ? rig.service : idle });
    PartFeatureDialogs.register(registry, others as unknown as PartDialogServices);

    expect(registry.editsRowType('split')).toBe(true);
    const dialog = registry.forStatement(PARSED)!;
    expect(dialog.id).toBe('split');
    dialog.enterEdit!(TARGET, PARSED, INFO, rowOf('sp'));
    expect(rig.service.isEditing).toBe(true);
    expect(rig.activeTab()).toBe('Solid');
    expect(rig.chips('cut')).toEqual(['XZ plane']);
    // The scene offers both solids: the kept targets read as them.
    expect(rig.chips('solids')).toEqual(['Block', 'Post']);
  });
});
