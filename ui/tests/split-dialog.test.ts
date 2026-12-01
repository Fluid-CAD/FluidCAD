// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import { setActivePartProvider, type FeatureEditTarget, type GhostSolid } from '../src/api';
import { FeatureGhostOverlay } from '../src/interactive/create-feature/feature-ghost';
import type { OperandRowSeed } from '../src/interactive/create-feature/operand-row-service';
import { CUT_PROMPT, EMPTY_CUT } from '../src/interactive/create-feature/split-cut-slot';
import { SplitFeatureService } from '../src/interactive/create-feature/split-service';
import { ALL_SOLIDS } from '../src/interactive/create-feature/split-targets-row';
import { FeatureDialogRegistry, type ParsedFeatureOf } from '../src/interactive/feature-dialog-registry';
import { PartFeatureDialogs, type PartDialogServices } from '../src/interactive/part-feature-dialogs';
import { Navbar } from '../src/ui/navbar';
import { toolIndex } from '../src/ui/quick-find/tool-index';
import { TOOLBAR_BTN_ACTIVE, TOOLBAR_BTN_BASE } from '../src/ui/toolbar-styles';
import type { SceneObjectRender } from '../src/types';
import type { SelectedEntity, Viewer } from '../src/viewer';
import { FakeSelectionServer } from './fixtures/fake-selection-server';

// The Split dialog — `split(cut, { keep }, ...targets)` — opened from the
// Split button closing the transform group. Cut takes a plane (an origin plane, a `plane()`), a
// sketch line (the sheet it sweeps out of its sketch), a surface (a face of
// a surface takes it whole; faces of a solid one by one) or a curve (a curve
// whole; edges of a body one by one), one kind at a time. Targets takes
// solids and surfaces whole, or none for every solid in scope. Keep is Both,
// Front or Back. The preview draws the cut and the pieces as the engine
// sends them; a cut that divides no surface is a warning beside it, a cut
// the engine refuses the dialog's message, holding Apply back. A timeline
// double-click reopens a split on its own cut whatever its kind — a surface
// or a curve previewed as `cut`, never as `plane` — and Apply sends only
// what changed. The dialog talks to a stubbed network (FakeSelectionServer):
// the shared worker would bind it to another test file's api mock.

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
const face = (index: number, shapeId = 'block-solid'): SelectedEntity => ({ shapeId, sub: { type: 'face', index } });
const edge = (index: number, shapeId = 'block-solid'): SelectedEntity => ({ shapeId, sub: { type: 'edge', index } });

/**
 * A sketch with a line and a rectangle, a `plane()`, two solids, the sheet
 * to trim and a wall crossing it (both surfaces), a curve projected onto the
 * sheet — and, with `split`, the split an edit opens over.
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
      sceneShapes: [{ shapeId: 'sheet-surface', shapeType: 'surface', meshes: MESH }],
    },
    {
      id: 'wall', type: 'extrude', name: 'Wall', ownShapes: [], sourceLocation: at(9),
      sceneShapes: [{ shapeId: 'wall-surface', shapeType: 'surface', meshes: MESH }],
    },
    {
      id: 'pc', type: 'projected-curve', name: 'Projected Curve 1', ownShapes: [], sourceLocation: at(10),
      sceneShapes: [{ shapeId: 'pc-wire', shapeType: 'wire', meshes: MESH }],
    },
    ...(split ? [{
      id: 'sp', type: 'split', name: 'Split 1', ownShapes: [], sourceLocation: at(12),
      sceneShapes: [{ shapeId: 'sp-surface', shapeType: 'surface', meshes: MESH }],
    }] : []),
  ] as unknown as SceneObjectRender[];
}
const rowOf = (id: string) => scene(true).find(o => o.id === id)!;

/** A viewer that records the highlight, the pick channels and the origin planes it is told to show; every other call is a no-op. */
function stubViewer(sceneIsEmpty = false) {
  const highlights: { entities: SelectedEntity[]; wireIds: string[]; shapeIds: string[]; planeQuadIds: string[] }[] = [];
  const shown = { planes: false, onPick: null as null | ((name: string) => void) };
  const base: Record<string, unknown> = {
    pickFilter: 'all',
    pickSketchWires: false,
    pickAxes: false,
    pickPlanes: false,
    pickVertices: false,
    sceneIsEmpty,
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

type Row = 'cut' | 'targets';

/** The bar as main.ts builds it: the transform group the Split button closes, the dialog opened from it. */
function mount(objects: SceneObjectRender[] = scene(), opts: { onEnter?: () => OperandRowSeed | void; sceneIsEmpty?: boolean } = {}) {
  unmount();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const navbar = new Navbar(container);
  navbar.addGroup('create', { immune: true });
  navbar.addGroup('transform');
  const { viewer, highlights, channels, shown } = stubViewer(opts.sceneIsEmpty);
  const service = new SplitFeatureService(container, viewer, navbar, { onEnter: opts.onEnter, filePath: () => FILE });
  services.push(service);
  service.update(objects);

  const splitButton = () => container.querySelector<HTMLButtonElement>('button[aria-label^="Split solids and surfaces"]')!;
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
    badges, prompt, label, remove, message, warnings, keepSelect, keep, arm, apply, click, originPlane,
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

const NOT_DIVIDED = 'split: the cut does not divide any of the targets.';
const NOT_SOLIDS = 'split: a surface (or a curve) cuts surfaces, not solids.';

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
  it('shows the Split button in the transform group once the scene holds a solid or a surface, and opens the dialog from it', () => {
    const { service, splitButton, navbar, panel, chips, label, keepSelect } = mount([]);
    const hidden = () => splitButton().closest('.tooltip')!.classList.contains('hidden');
    expect(hidden()).toBe(true);
    for (const ids of [['block'], ['sheet']]) {
      service.update(scene().filter(o => ids.includes(o.id!)));
      expect(hidden(), ids.join()).toBe(false);
      service.update([]);
    }
    // A curve alone is nothing to split.
    service.update(scene().filter(o => o.id === 'pc'));
    expect(hidden()).toBe(true);
    expect(navbar.getGroup('transform')).toBeTruthy();

    service.update(scene());
    splitButton().click();
    expect(service.isActive).toBe(true);
    expect(splitButton().className).toBe(TOOLBAR_BTN_ACTIVE);
    expect(panel().classList.contains('hidden')).toBe(false);
    expect(panel().textContent).toContain('Split');
    expect(label('cut')).toBe('Cut');
    expect(label('targets')).toBe('Targets');
    expect(chips('cut')).toEqual([]);
    expect(keepSelect().value).toBe('both');
    expect(service.dialogPanel.armedRow).toBe('cut');
    splitButton().click();
    expect(service.isActive).toBe(false);
    expect(splitButton().className).toBe(TOOLBAR_BTN_BASE);
  });

  it('offers the button on a blank document too', () => {
    const { splitButton } = mount([], { sceneIsEmpty: true });
    expect(splitButton().closest('.tooltip')!.classList.contains('hidden')).toBe(false);
  });

  it('is run by Quick Find as part:split, found by trim, cut surface and split surface as well as its own words', () => {
    const { service } = mount();
    const entry = toolIndex.get('part:split')!;
    expect(entry.label).toBe('Split');
    expect(entry.tip).toBe('Split solids and surfaces');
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

describe('the Split dialog — Cut', () => {
  it('opens with Cut armed on faces, edges, sketch wires and plane quads, the origin planes shown, its prompt naming the four kinds', () => {
    const { service, channels, shown, prompt, panel } = mount();
    service.enter();
    expect(service.dialogPanel.armedRow).toBe('cut');
    expect(channels).toMatchObject({ pickFilter: 'all', pickSketchWires: true, pickPlanes: true, pickAxes: false });
    expect(shown.planes).toBe(true);
    expect(service.isPlanePicking).toBe(true);
    expect(CUT_PROMPT).toBe('Pick a plane, a sketch line, a surface or a curve');
    expect(prompt('cut')).toBe(CUT_PROMPT);
    expect(panel().querySelector('[data-role="cut-slot"]')!.getAttribute('title')).toContain('a surface — or faces of a solid — where it crosses');
  });

  it('takes an origin plane, a plane(), a sketch line — clicked again, it goes — and refuses a sketch\'s rectangle', async () => {
    const { service, chips, message, originPlane, highlights } = mount();
    service.enter();
    originPlane('xz');
    expect(chips('cut')).toEqual(['XZ plane']);

    service.handlePlanePick('plane-quad');
    expect(chips('cut')).toEqual(['Plane']);
    expect(highlights.at(-1)).toMatchObject({ planeQuadIds: ['plane-quad'] });

    expect(service.handleSketchPick('seam-wire')).toBe(true);
    await settle();
    expect(chips('cut')).toEqual(['Sketch line — line 3']);
    expect(highlights.at(-1)).toMatchObject({ wireIds: ['seam-wire'] });
    service.handleSketchPick('seam-wire');
    await settle();
    expect(chips('cut')).toEqual([]);

    service.handleSketchPick('box-wire');
    await settle();
    expect(message()).toBe('Only a sketched line, arc, circle, ellipse, elliptical arc or spline seeds a split — pick one of the sketch.');
    expect(chips('cut')).toEqual([]);
  });

  it('takes a surface whole by a click on its face, a curve whole by its edge, and edges or faces of a body one by one', async () => {
    const { service, chips, click, highlights, remove } = mount();
    service.enter();
    click(face(0, 'sheet-surface'));
    await settle();
    expect(chips('cut')).toEqual(['Sheet']);
    expect(highlights.at(-1)).toMatchObject({ shapeIds: ['sheet-surface'] });
    // Another object takes its place: a split names one cut.
    click(edge(0, 'pc-wire'));
    await settle();
    expect(chips('cut')).toEqual(['Projected Curve 1']);
    expect(highlights.at(-1)).toMatchObject({ wireIds: ['pc-wire'] });

    // Faces of a solid, one by one.
    click(face(1));
    click(face(2));
    await settle();
    expect(chips('cut')).toEqual(['Picked face', 'Picked face']);
    expect(highlights.at(-1)).toMatchObject({ entities: [face(1), face(2)] });
    // A face of another solid, or an edge, starts over: the cut is faces or edges of one body.
    click(face(0, 'post-solid'));
    expect(chips('cut')).toEqual(['Picked face']);
    click(edge(3));
    click(edge(4));
    click(edge(5, 'sheet-surface'));
    expect(chips('cut')).toEqual(['Picked edge']);
    click(edge(6, 'sheet-surface'));
    expect(chips('cut')).toEqual(['Picked edge', 'Picked edge']);
    // A click on what it holds takes it back off, and so does its ✕.
    click(edge(6, 'sheet-surface'));
    expect(chips('cut')).toEqual(['Picked edge']);
    click(edge(7, 'sheet-surface'));
    remove('cut', 0);
    expect(chips('cut')).toEqual(['Picked edge']);
    remove('cut', 0);
    expect(chips('cut')).toEqual([]);

    // A plane takes the place of picks, and picks that of a plane.
    click(face(1));
    service.handlePlanePick('plane-quad');
    expect(chips('cut')).toEqual(['Plane']);
    click(face(1));
    expect(chips('cut')).toEqual(['Picked face']);
  });

  it('takes a plane()\'s, a surface\'s, a curve\'s and a sketch line\'s timeline rows, and refuses a sketch\'s in the row\'s words', () => {
    const { service, chips, message } = mount();
    service.enter();
    expect(service.handleTimelinePick(rowOf('pl'))).toBe(true);
    expect(chips('cut')).toEqual(['Plane']);
    service.handleTimelinePick(rowOf('wall'));
    expect(chips('cut')).toEqual(['Wall']);
    service.handleTimelinePick(rowOf('pc'));
    expect(chips('cut')).toEqual(['Projected Curve 1']);
    service.handleTimelinePick(rowOf('seam'));
    expect(chips('cut')).toEqual(['Sketch line — line 3']);
    service.handleTimelinePick(rowOf('sk'));
    expect(message()).toBe('Sketch 1 is no cut — pick a plane\'s, a surface\'s or a curve\'s row, or a plane, a face, an edge or a sketch line in the viewport.');
    expect(service.dialogPanel.armedRow).toBe('cut');
  });
});

describe('the Split dialog — Targets', () => {
  it('takes solids and surfaces whole, numbered in order, by a face or an edge or their rows; a curve is no target', async () => {
    const { service, chips, badges, prompt, click, arm, message, highlights, channels, shown, remove } = mount();
    service.enter();
    arm('targets');
    expect(prompt('targets')).toBe(ALL_SOLIDS);
    expect(ALL_SOLIDS).toBe('All solids — or pick the solids and surfaces to split');
    expect(channels).toMatchObject({ pickFilter: 'all', pickSketchWires: false, pickPlanes: false });
    expect(shown.planes).toBe(false);
    click(face(2));
    click(edge(0, 'sheet-surface'));
    await settle();
    expect(chips('targets')).toEqual(['Block', 'Sheet']);
    expect(badges('targets')).toEqual(['1', '2']);
    expect(highlights.at(-1)).toMatchObject({ shapeIds: ['block-solid', 'sheet-surface'] });
    click(edge(0, 'pc-wire'));
    await settle();
    expect(message()).toBe('That shape cannot be split — pick a solid or a surface.');
    service.handleTimelinePick(rowOf('wall'));
    expect(chips('targets')).toEqual(['Block', 'Sheet', 'Wall']);
    // Picked again, a body comes back off.
    click(face(0, 'block-solid'));
    remove('targets', 0);
    expect(chips('targets')).toEqual(['Wall']);
    expect(service.dialogPanel.armedRow).toBe('targets');
  });

  it('lands a timeline row the armed row cannot take in the other one: a solid while Cut is armed, a plane() while Targets is', () => {
    const { service, chips } = mount();
    service.enter();
    service.handleTimelinePick(rowOf('block'));
    expect(chips('targets')).toEqual(['Block']);
    expect(service.dialogPanel.armedRow).toBe('targets');
    service.handleTimelinePick(rowOf('pl'));
    expect(chips('cut')).toEqual(['Plane']);
    expect(service.dialogPanel.armedRow).toBe('cut');
    // A surface can be either: it lands in the armed row.
    service.handleTimelinePick(rowOf('sheet'));
    expect(chips('cut')).toEqual(['Sheet']);
    service.dialogPanel.armRow('targets');
    service.handleTimelinePick(rowOf('sheet'));
    expect(chips('targets')).toEqual(['Block', 'Sheet']);
  });

  it('opens on a plane() clicked before it, Targets armed, and on the bodies selected before it as targets', () => {
    const rig = mount(scene(), { onEnter: () => ({ seed: [face(1), edge(2), face(0, 'sheet-surface')], pendingPlaneShapeId: 'plane-quad' }) });
    rig.service.enter();
    expect(rig.chips('cut')).toEqual(['Plane']);
    expect(rig.chips('targets')).toEqual(['Block', 'Sheet']);
    expect(rig.service.dialogPanel.armedRow).toBe('targets');
  });
});

describe('the Split dialog — requests', () => {
  it('refuses an Apply with no cut, and applies a plane of every solid with Both kept', async () => {
    const rig = mount();
    rig.service.enter();
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe(EMPTY_CUT);
    expect(applies()).toEqual([]);

    rig.originPlane('xz');
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ feature: 'split', targets: [], plane: XZ, keep: 'both', filePath: FILE }]);
    expect(rig.service.isActive).toBe(false);
  });

  it('applies a plane(), a sketch line and solid targets in the plane field, as it always did', async () => {
    const plane = mount();
    plane.service.enter();
    plane.service.handlePlanePick('plane-quad');
    plane.arm('targets');
    plane.click(face(1));
    plane.click(face(0, 'post-solid'));
    plane.keep('back');
    plane.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ feature: 'split', targets: [target(6), target(7)], plane: PLANE, keep: 'back', filePath: FILE });

    const seam = mount();
    seam.service.enter();
    seam.service.handleSketchPick('seam-wire');
    seam.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ feature: 'split', targets: [], plane: SEAM, keep: 'both', filePath: FILE });
  });

  it('applies a surface, a curve, faces and edges in the cut field, surfaces as targets', async () => {
    const cases: [(rig: ReturnType<typeof mount>) => void, unknown[]][] = [
      [rig => rig.click(face(0, 'wall-surface')), [statement(9)]],
      [rig => rig.click(edge(0, 'pc-wire')), [statement(10)]],
      [rig => { rig.click(face(1)); rig.click(face(3)); }, [ref(face(1)), ref(face(3))]],
      [rig => { rig.click(edge(1, 'wall-surface')); rig.click(edge(2, 'wall-surface')); }, [ref(edge(1, 'wall-surface')), ref(edge(2, 'wall-surface'))]],
    ];
    for (const [pick, cut] of cases) {
      const rig = mount();
      rig.service.enter();
      pick(rig);
      rig.arm('targets');
      rig.click(face(0, 'sheet-surface'));
      rig.keep('front');
      rig.apply();
      await vi.advanceTimersByTimeAsync(0);
      expect(applies().at(-1)).toEqual({ feature: 'split', targets: [target(8)], cut, keep: 'front', filePath: FILE });
    }
  });

  it('trims a surface along a curve, keeping the front', async () => {
    const rig = mount();
    rig.splitButton().click();
    rig.keep('front');
    rig.click(edge(0, 'pc-wire'));
    rig.arm('targets');
    rig.click(face(0, 'sheet-surface'));
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toMatchObject({ cut: [statement(10)], targets: [target(8)], keep: 'front' });
  });
});

describe('the Split dialog — preview, warnings and refusals', () => {
  it('previews each kind of cut — a plane or a seed in the plane field, a surface or a curve in the cut field — drawing it as the engine sends it', async () => {
    server.routes.set('api/feature-ghost', () => TRIMMED);
    const set = vi.spyOn(FeatureGhostOverlay.prototype, 'set');
    const rig = mount();
    rig.service.enter();
    await vi.advanceTimersByTimeAsync(300);
    expect(server.count('api/feature-ghost')).toBe(0);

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

    rig.click(edge(0, 'pc-wire'));
    rig.arm('targets');
    rig.click(face(0, 'sheet-surface'));
    rig.keep('back');
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toEqual({ feature: 'split', cut: [statementGhost(10)], keep: 'back', targets: [targetGhost(8)] });
    expect(sent('api/feature-ghost').at(-1)).not.toHaveProperty('plane');

    rig.arm('cut');
    rig.click(face(1));
    rig.click(face(2));
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ cut: [ref(face(1)), ref(face(2))] });
  });

  it('says beside the preview that the cut divides nothing, and lets Apply through', async () => {
    server.routes.set('api/feature-ghost', () => ({ ...TRIMMED, warnings: [NOT_DIVIDED] }));
    const rig = mount();
    rig.service.enter();
    rig.click(edge(0, 'pc-wire'));
    rig.arm('targets');
    rig.click(face(0, 'sheet-surface'));
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.warnings()).toEqual([NOT_DIVIDED]);
    expect(rig.message()).toBe('');
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toMatchObject({ cut: [statement(10)], targets: [target(8)] });
  });

  it('shows the engine\'s refusal as its message and holds Apply back until the rows change', async () => {
    server.routes.set('api/feature-ghost', () => ({ success: false, surface: true, reason: NOT_SOLIDS }));
    const clear = vi.spyOn(FeatureGhostOverlay.prototype, 'clear');
    const rig = mount();
    rig.service.enter();
    rig.click(face(0, 'wall-surface'));
    rig.arm('targets');
    rig.click(face(1));
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.message()).toBe(NOT_SOLIDS);
    expect(rig.warnings()).toEqual([]);
    expect(clear).toHaveBeenCalled();

    // Apply answers the refusal instead of writing a statement that fails.
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([]);
    expect(rig.message()).toBe(NOT_SOLIDS);
    expect(rig.service.isActive).toBe(true);

    // The solid taken off for the sheet, the engine takes the cut: Apply goes through.
    server.routes.set('api/feature-ghost', () => TRIMMED);
    rig.click(face(1));
    await settle();
    expect(rig.message()).toBe('');
    rig.click(face(0, 'sheet-surface'));
    await vi.advanceTimersByTimeAsync(300);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toMatchObject({ cut: [statement(9)], targets: [target(8)] });
  });

  it('does not hold an Apply back by a refusal of a scene that has since changed', async () => {
    server.routes.set('api/feature-ghost', () => ({ success: false, surface: true, reason: NOT_SOLIDS }));
    const rig = mount();
    rig.service.enter();
    rig.click(face(0, 'wall-surface'));
    rig.arm('targets');
    rig.click(face(1));
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.message()).toBe(NOT_SOLIDS);
    // A render arrives (the code changed): what was refused no longer speaks for it.
    server.routes.set('api/feature-ghost', () => new Promise(() => {}));
    rig.service.update(scene());
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toMatchObject({ cut: [statement(9)], targets: [target(6)] });
  });
});

describe('editing a split', () => {
  const TARGET: FeatureEditTarget = at(12);
  const PARSED = {
    feature: 'split',
    planeText: `'xz'`,
    keep: 'back',
    targetTexts: ['sheet', 'block'],
    targetRefs: [{ line: 8, column: 0 }, { line: 6, column: 0 }],
  } as ParsedFeatureOf<'split'>;
  const SOURCES = {
    ok: true,
    feature: 'split',
    targets: [{ kind: 'sketch', ...at(8) }, { kind: 'sketch', ...at(6) }],
    plane: { kind: 'opaque' },
    cutKind: 'plane',
  };
  // The split is the scene's tenth row: the session rolls back to just before it.
  const INFO = { index: 9, type: 'split', expectedStatement: "split('xz', { keep: 'back' }, sheet, block).name('Split 1')" };
  const BOUNDARY = { index: 9, type: 'split', line: 12, column: 0 };
  const EDIT = { feature: 'split', edit: TARGET, expectedStatement: INFO.expectedStatement };
  const EXCLUDE = { filePath: FILE, line: 12 };

  /** Open the dialog over the split, the engine resolving its cut and targets, and land at the boundary. */
  async function openEdit(parsed: Partial<typeof PARSED> = {}, sources: Partial<typeof SOURCES> = {}) {
    server.routes.set('api/feature/sources', () => ({ ...SOURCES, ...sources }));
    if (!server.routes.has('api/feature-ghost')) {
      server.routes.set('api/feature-ghost', () => TRIMMED);
    }
    const rig = mount(scene(true));
    rig.service.enterEdit(TARGET, { ...PARSED, ...parsed }, INFO);
    await vi.advanceTimersByTimeAsync(0);
    rig.service.handleSceneRendered(scene(true), 8, true);
    await vi.advanceTimersByTimeAsync(300);
    return rig;
  }

  it('reopens on its plane, its targets and its side, previewing the bodies as they were before it, and applies nothing it did not change', async () => {
    const rig = await openEdit();
    expect(rig.panel().textContent).toContain('Edit split');
    expect(rig.chips('cut')).toEqual(['XZ plane']);
    expect(rig.chips('targets')).toEqual(['Sheet', 'Block']);
    expect(rig.keepSelect().value).toBe('back');
    expect(server.bodies('api/feature/sources')).toEqual([{ before: BOUNDARY }]);
    expect(sent('api/feature-ghost').at(-1)).toEqual({
      feature: 'split', plane: XZ, keep: 'back', targets: [targetGhost(8), targetGhost(6)], exclude: EXCLUDE,
    });
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([EDIT]);
    expect(rig.service.isActive).toBe(false);
  });

  it('sends a new side alone, a target taken out as the list left, and a new plane', async () => {
    const side = await openEdit();
    side.keep('front');
    side.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, keep: 'front' });

    const fewer = await openEdit();
    fewer.remove('targets', 1);
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ targets: [targetGhost(8)], exclude: EXCLUDE });
    fewer.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, targets: [{ kind: 'feature', ...at(8) }] });

    const plane = await openEdit();
    plane.originPlane('yz');
    plane.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, plane: { kind: 'standard', plane: 'yz' } });
  });

  it('reopens a surface cut on its chip, previewing it in the cut field, and re-picked as faces sends them with the boundary', async () => {
    const rig = await openEdit(
      { planeText: 'wall', keep: 'both', targetTexts: ['sheet'], targetRefs: [{ line: 8, column: 0 }] },
      { plane: { kind: 'sketch', ...at(9) }, cutKind: 'surface', targets: [{ kind: 'sketch', ...at(8) }] },
    );
    expect(rig.chips('cut')).toEqual(['Current: wall']);
    // The kept cut lights as the engine resolved it, beside the kept target.
    expect(rig.highlights.at(-1)).toMatchObject({ shapeIds: ['wall-surface', 'sheet-surface'] });
    const ghost = sent('api/feature-ghost').at(-1);
    expect(ghost).toEqual({ feature: 'split', cut: [statementGhost(9)], keep: 'both', targets: [targetGhost(8)], exclude: EXCLUDE });
    expect(ghost).not.toHaveProperty('plane');
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual(EDIT);

    const faces = await openEdit(
      { planeText: 'wall', keep: 'both', targetTexts: ['sheet'], targetRefs: [{ line: 8, column: 0 }] },
      { plane: { kind: 'sketch', ...at(9) }, cutKind: 'surface', targets: [{ kind: 'sketch', ...at(8) }] },
    );
    faces.click(face(1));
    faces.click(face(2));
    faces.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ ...EDIT, before: BOUNDARY, cut: [ref(face(1)), ref(face(2))] });
    // Its ✕ goes back to the statement's own cut.
    const back = await openEdit(
      { planeText: 'wall', keep: 'both', targetTexts: ['sheet'], targetRefs: [{ line: 8, column: 0 }] },
      { plane: { kind: 'sketch', ...at(9) }, cutKind: 'surface', targets: [{ kind: 'sketch', ...at(8) }] },
    );
    back.click(edge(0, 'pc-wire'));
    expect(back.chips('cut')).toEqual(['Projected Curve 1']);
    back.remove('cut', 0);
    expect(back.chips('cut')).toEqual(['Current: wall']);
  });

  it('previews a kept curve, faces, a seed line and a plane() as the engine resolved and built them', async () => {
    const cases: [Partial<typeof SOURCES>, unknown][] = [
      [{ plane: { kind: 'sketch', ...at(10) }, cutKind: 'curve' }, { cut: [statementGhost(10)] }],
      [{ plane: { kind: 'entities', entities: [face(1), face(3)] }, cutKind: 'surface' }, { cut: [ref(face(1)), ref(face(3))] }],
      [{ plane: { kind: 'entities', entities: [face(1)] }, cutKind: 'plane' }, { cut: [ref(face(1))] }],
      [{ plane: { kind: 'sketch', ...at(3, 2) }, cutKind: 'sheet' }, { plane: SEAM_GHOST }],
      [{ plane: { kind: 'sketch', ...at(5) }, cutKind: 'plane' }, { plane: { kind: 'plane', filePath: FILE, line: 5 } }],
    ];
    for (const [sources, cut] of cases) {
      const rig = await openEdit({ planeText: 'cutter' }, sources);
      expect(rig.chips('cut')).toEqual(['Current: cutter']);
      const ghost = sent('api/feature-ghost').at(-1);
      expect(ghost, JSON.stringify(sources)).toEqual({ feature: 'split', ...cut as object, keep: 'back', targets: [targetGhost(8), targetGhost(6)], exclude: EXCLUDE });
    }
  });

  it('keeps an expression it keeps by, and previews nothing for a cut the engine could not place', async () => {
    const expr = await openEdit({ keep: { ref: 'side' } as unknown as 'front' });
    expect(expr.keepSelect().classList.contains('hidden')).toBe(true);
    expr.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual(EDIT);

    const previews = server.count('api/feature-ghost');
    const opaque = await openEdit({ planeText: 'cutAt(3)' }, { plane: { kind: 'opaque' }, cutKind: 'plane' });
    expect(opaque.chips('cut')).toEqual(['Current: cutAt(3)']);
    expect(server.count('api/feature-ghost')).toBe(previews);
    // Applied untouched, it is written back as it was.
    opaque.apply();
    await vi.advanceTimersByTimeAsync(0);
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
    expect(rig.chips('cut')).toEqual(['XZ plane']);
    // The scene offers both bodies: the kept targets read as them.
    expect(rig.chips('targets')).toEqual(['Sheet', 'Block']);
  });
});

describe('the Split dialog — one piece of a split as the cut', () => {
  /** The scene of the other tests, and an earlier split that left two flat pieces of a panel. */
  function pieceScene(): SceneObjectRender[] {
    return [
      ...scene(),
      {
        id: 'halves', type: 'split', name: 'Split 1', ownShapes: [], sourceLocation: at(11),
        sceneShapes: [
          { shapeId: 'left-half', shapeType: 'surface', meshes: MESH, faceVertices: [[0]] },
          { shapeId: 'right-half', shapeType: 'surface', meshes: MESH, faceVertices: [[0]] },
        ],
      },
    ] as unknown as SceneObjectRender[];
  }
  const LEFT = [{ kind: 'face', shapeId: 'left-half', index: 0 }];
  // The Shapes panel numbers the surfaces in timeline order: the sheet's, the wall's, then the two halves.
  const LEFT_CHIP = 'Surface 3 · Split 1';
  const FLAT = 'split: this piece is flat and can only be written as a selection, which reads as its plane — name the split it comes from.';

  it('takes a click on one half as that half, hovered and lit alone, written as its faces', async () => {
    const rig = mount(pieceScene());
    rig.service.enter();
    const hoverBodies = rig.channels.hoverBodies as (shapeId: string, sub: SelectedEntity['sub']) => string[] | null;
    expect(hoverBodies('left-half', face(0, 'left-half').sub)).toEqual(['left-half']);
    expect(hoverBodies('wall-surface', face(0, 'wall-surface').sub)).toEqual(['wall-surface']);
    expect(hoverBodies('left-half', edge(0, 'left-half').sub)).toBeNull();

    rig.click(face(0, 'left-half'));
    await settle();
    expect(rig.chips('cut')).toEqual([LEFT_CHIP]);
    expect(rig.highlights.at(-1)).toMatchObject({ shapeIds: ['left-half'] });
    // A second click takes it back off.
    rig.click(face(0, 'left-half'));
    await settle();
    expect(rig.chips('cut')).toEqual([]);

    rig.click(face(0, 'left-half'));
    rig.arm('targets');
    rig.click(face(0, 'wall-surface'));
    await vi.advanceTimersByTimeAsync(300);
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ cut: LEFT, targets: [targetGhost(9)] });
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toEqual({ feature: 'split', targets: [target(9)], cut: LEFT, keep: 'both', filePath: FILE });
  });

  it('shows the server\'s refusal of a piece it cannot name, and holds Apply until the cut changes', async () => {
    server.routes.set('api/apply-feature', body => body.preview && body.cut?.[0]?.shapeId === 'left-half'
      ? { success: false, reason: FLAT, pick: { kind: 'face', shapeId: 'left-half', index: 0 } }
      : { success: true, preview: 'split(…)' });
    const rig = mount(pieceScene());
    rig.service.enter();
    rig.click(face(0, 'left-half'));
    rig.arm('targets');
    rig.click(face(0, 'wall-surface'));
    await vi.advanceTimersByTimeAsync(300);
    expect(rig.message()).toBe(FLAT);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([]);
    expect(rig.message()).toBe(FLAT);

    // The cut changed: the refusal no longer holds, and Apply writes.
    rig.arm('cut');
    rig.click(face(0, 'sheet-surface'));
    await settle();
    expect(rig.message()).toBe('');
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies().at(-1)).toMatchObject({ cut: [statement(8)], targets: [target(9)] });
  });
});
