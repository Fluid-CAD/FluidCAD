// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SelectionGroup } from '../src/api';
import type { SweepFeatureService as SweepFeatureServiceType } from '../src/interactive/create-feature/sweep-service';
import {
  CURVE_PROFILE_KEPT, NO_FACE_SKETCH_HINT, OPEN_PROFILE_HINT, SHARP_CORNER_HINT, SURFACE_PROFILE_EMPTY,
} from '../src/interactive/create-feature/surface-profile-picker';
import { PICKED_EDGES_RESET } from '../src/interactive/create-feature/surface-profile-slot';
import { Navbar } from '../src/ui/navbar';
import type { SceneObjectRender } from '../src/types';
import type { SelectedEntity } from '../src/viewer';
import { BOX_EDGES, HELIX, OPEN_CURVE, SQUARE_LOOP } from './fixtures/edge-lines';
import { FakeSelectionServer } from './fixtures/fake-selection-server';
import {
  clicker, dialogDom, edge, expectNone, face, marked, previewed, sentBodies, stubResizeObserver, stubViewer, SURFACE_BODY,
} from './fixtures/profile-dialog-rig';

// The Sweep dialog as it makes a surface, `sweep(path, profile).surface()`:
// the Solid / Surface tabs, the profile of a surface — a sketch, a curve
// object, single edges of a sketch or edges of a body — beside the path,
// which both kinds share with the extend rows, and what the dialog sends
// for a create, an edit and the preview under each kind. A surface's
// requests carry the flag, the extend amounts, the path and the profile,
// and none of what a surface refuses: no operation but new, no thin walls,
// and no `regions` or `scope` field at all. Edge clicks, sketch wires and
// timeline rows land in whichever of the path and the profile slot is
// armed. The engine's refusals the preview marks — an open profile under
// Solid, a path with a sharp corner under Surface — read in the dialog with
// what it offers in their place.
//
// The server is a stubbed network (FakeSelectionServer), asserted on the
// bodies it receives. The service is imported under a module id of its own,
// over the real api: the suite shares one module cache (vitest.config.ts:
// isolate false), in which sweep-curve-path.test.ts binds the plain id to
// its api mock, and the registered mock of an earlier file outlives it.

vi.mock('../src/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api')>()),
}));

let SweepFeatureService: typeof SweepFeatureServiceType;

beforeAll(async () => {
  ({ SweepFeatureService } = await import('../src/interactive/create-feature/sweep-service?surface-dialog') as
    { SweepFeatureService: typeof SweepFeatureServiceType });
});

stubResizeObserver();

let server: FakeSelectionServer;
const services: { exit(): void }[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  server = new FakeSelectionServer().install();
});

afterEach(async () => {
  for (const service of services.splice(0)) {
    service.exit();
  }
  // An edit session that ends lifts its breakpoint a tick later: let it reach the stubbed network.
  await vi.advanceTimersByTimeAsync(0);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

const FILE = '/ws/gutter.part.js';
const at = (line: number, column = 0) => ({ filePath: FILE, line, column });
const MESH = [{ vertices: [0, 0, 0, 1, 0, 0], normals: [], indices: [0, 1] }];

type Row = Record<string, unknown>;
/** The path: a spline drawn on a sketch of its own. */
const PATH_SKETCH: Row[] = [
  { id: 'sk1', type: 'sketch', name: 'Sketch', isContainer: true, ownShapes: [], sceneShapes: [], sourceLocation: at(2) },
  {
    id: 'spine', type: 'spline', parentId: 'sk1', ownShapes: [], sourceLocation: at(2, 30),
    sceneShapes: [{ shapeId: 'spine-wire', shapeType: 'edge', meshes: MESH }],
  },
];
/** Another sketch, a line in it. */
const SKETCH: Row[] = [
  { id: 'sk', type: 'sketch', name: 'Sketch', isContainer: true, ownShapes: [], sceneShapes: [], sourceLocation: at(3) },
  {
    id: 'tail', type: 'line', parentId: 'sk', ownShapes: [], sourceLocation: at(4),
    sceneShapes: [{ shapeId: 'tail-wire', shapeType: 'edge', meshes: MESH }],
  },
];
/** A box, drawn with its edges: 0–3 round its top, 4–7 the uprights, 8 a round rim on the top (see BOX_EDGES). */
const BOX: Row = {
  id: 'box', type: 'extrude', name: 'Extrude 1', ownShapes: [], sourceLocation: at(5),
  sceneShapes: [{ shapeId: 'box-solid', shapeType: 'solid', meshes: [...MESH, ...BOX_EDGES] }],
};
/** An open curve of its own. */
const BRIDGE: Row = {
  id: 'br', type: 'bridge', name: 'Bridge 1', ownShapes: [], sourceLocation: at(7, 11),
  sceneShapes: [{ shapeId: 'br-wire', shapeType: 'wire', meshes: OPEN_CURVE }],
};
const COIL: Row = {
  id: 'coil', type: 'helix', name: 'Helix 1', ownShapes: [], sourceLocation: at(8),
  sceneShapes: [{ shapeId: 'coil-edge', shapeType: 'edge', meshes: [HELIX] }],
};
/** A closed curve of its own: a composite square. */
const RING: Row = {
  id: 'ring', type: 'curve', name: 'Ring 1', ownShapes: [], sourceLocation: at(11, 13),
  sceneShapes: [{ shapeId: 'ring-wire', shapeType: 'wire', meshes: SQUARE_LOOP }],
};
/** The last statement of the file: an open arc, drawn — or, `empty`, with nothing in it yet. */
const lastSketch = (empty = false): Row[] => [
  { id: 'sk3', type: 'sketch', name: 'Sketch 3', isContainer: true, ownShapes: [], sceneShapes: [], sourceLocation: at(9, 4) },
  ...(empty ? [] : [{
    id: 'arc', type: 'arc', parentId: 'sk3', ownShapes: [], sourceLocation: at(10),
    sceneShapes: [{ shapeId: 'arc-wire', shapeType: 'edge', meshes: MESH }],
  }]),
];
const rows = (...list: Row[]) => list as unknown as SceneObjectRender[];

/** A path sketch, another sketch, a box, a bridge (a curve of its own) and an open arc as the last statement. */
const scene = () => rows(...PATH_SKETCH, ...SKETCH, BOX, BRIDGE, ...lastSketch());
const rowOf = (id: string, objects = scene()) => objects.find(o => o.id === id)!;

/** The dialog over `objects`, opened over `seed`: what the viewer held selected when the tool was opened. */
function mount(objects: SceneObjectRender[] = scene(), seed: SelectedEntity[] = []) {
  document.body.innerHTML = '';
  const container = document.createElement('div');
  document.body.appendChild(container);
  const { viewer, highlights, channels } = stubViewer();
  const service = new SweepFeatureService(container, viewer, new Navbar(container), { onEnter: () => ({ seed }) });
  services.push(service);
  service.update(objects);
  const dom = dialogDom('fluidcad-sweep-panel');
  return {
    service, viewer, highlights, channels, container, ...dom,
    click: clicker(service),
    /** Click a slot: it takes the border, and the viewport's clicks with it. */
    arm: (slot: 'surface-profile-slot' | 'path-slot' | 'profile-slot') =>
      dom.role(slot).querySelector<HTMLElement>('.border')!.click(),
    /** Turn the Extend rows on with these amounts. */
    extend: (start: string, end: string) => {
      dom.check('extend', true);
      dom.type('extend-start', start);
      dom.type('extend-end', end);
    },
  };
}

const { sent, applies, lastPreview, lastGhost } = sentBodies(() => server);

const OPEN = 'sweep: the profile is open, so it encloses nothing to fill.';
const NO_FACE = 'sweep: the source has no face to sweep.';
const CORNER = 'sweep: a surface cannot be swept around a sharp corner yet.';
/** The path the dialog opens on: the first wire source the profile does not hold. */
const PATH = { kind: 'sketch', ...at(2) };
const GHOST_PATH = { kind: 'wire', filePath: FILE, line: 2 };

/** What a surface's values come to on both wires, with the Extend rows off. */
const SURFACE_VALUES = { feature: 'sweep', op: 'new', thin: null, extendStart: null, extendEnd: null, surface: true };
/** The fields only a solid's request carries: a surface's has none of them, not even empty. */
const SOLID_FIELDS = ['regions', 'regionSketch', 'scope'];

describe('Sweep — Solid and Surface', () => {
  it('opens on Solid with the last sketch and another wire source as the path, and sends a solid as before: no surface field anywhere', async () => {
    server.routes.set('api/feature-ghost', () => ({ success: true, solids: [] }));
    const rig = mount();
    rig.service.enter();
    expect(rig.kind()).toBe('solid');
    expect(rig.shows('tabs')).toBe(true);
    expect(rig.shows('profile-slot')).toBe(true);
    expect(rig.shows('surface-profile-slot')).toBe(false);
    expect(rig.armed('path-slot')).toBe(true);
    expect(rig.service.isCurveProfilePicking).toBe(false);
    await previewed();

    expect(lastPreview()).toMatchObject({ feature: 'sweep', op: 'add', profile: { mode: 'active', line: 9 }, path: PATH });
    expect('surface' in lastPreview()).toBe(false);
    expect(lastGhost()).toMatchObject({ feature: 'sweep', op: 'add', profile: { filePath: FILE, line: 9 }, path: GHOST_PATH });
    expect('surface' in lastGhost()).toBe(false);
  });

  it('shows the path and the extend rows under Surface, the profile in its own slot, and hides the operation, the scope, the sketch slot and its regions, thin walls greyed', () => {
    const rig = mount();
    rig.service.enter();
    rig.tab('tabs', 'Remove').click();
    expect(rig.shows('scope-slot')).toBe(true);
    rig.surface();
    expect(rig.kind()).toBe('surface');
    expect(rig.shows('kind-tabs')).toBe(true);
    expect(rig.shows('tabs')).toBe(false);
    expect(rig.shows('scope-slot')).toBe(false);
    expect(rig.shows('profile-slot')).toBe(false);
    expect(rig.shows('surface-profile-slot')).toBe(true);
    expect(rig.shows('path-slot')).toBe(true);
    expect(rig.shows('extend')).toBe(true);
    expect(rig.role<HTMLInputElement>('thin').disabled).toBe(true);
  });

  it('says of an open sketch under Solid why nothing can be filled, with the Surface tab as the way out', async () => {
    server.routes.set('api/feature-ghost', (body) => body.surface ? SURFACE_BODY : marked(OPEN));
    const rig = mount();
    rig.service.enter();
    await previewed();
    expect(rig.message()).toBe(`${OPEN} ${OPEN_PROFILE_HINT}`);
    expect(rig.message()).toContain('Thin walls');
    expect(rig.message()).toContain('choose Surface');

    // Surface: the same sketch is its profile, nothing is flagged, and the surface previews.
    rig.surface();
    expect(rig.message()).toBe('');
    expect(rig.chips('surface-profile-slot')).toEqual(['Sketch 3']);
    await previewed();
    expect(rig.message()).toBe('');
    expect(lastGhost()).toEqual({ ...SURFACE_VALUES, profile: { filePath: FILE, line: 9 }, path: GHOST_PATH });
    expectNone(lastGhost(), SOLID_FIELDS);
  });

  it('says of curves a solid has no face of to pick a closed sketch or choose Surface', async () => {
    server.routes.set('api/feature-ghost', () => marked(NO_FACE));
    const rig = mount();
    rig.service.enter();
    await previewed();
    expect(rig.message()).toBe(`${NO_FACE} ${NO_FACE_SKETCH_HINT}`);
  });

  it('says of a path with a sharp corner under Surface that a surface cannot turn it yet, with the engine\'s way round it', async () => {
    server.routes.set('api/feature-ghost', (body) => body.surface ? marked(CORNER) : { success: true, solids: [] });
    const rig = mount();
    rig.service.enter();
    await previewed();
    expect(rig.message()).toBe('');
    rig.surface();
    await previewed();
    expect(lastGhost()).toMatchObject({ surface: true });
    expect(rig.message()).toBe(`${CORNER} ${SHARP_CORNER_HINT}`);
  });

  it('stays quiet about a refusal the server does not mark', async () => {
    server.routes.set('api/feature-ghost', () => ({ success: false, reason: 'That sketch is not in the rendered scene.' }));
    const rig = mount();
    rig.service.enter();
    rig.surface();
    await previewed();
    expect(rig.message()).toBe('');
  });

  it('writes a surface from the last sketch along the path: the flag, the path and the profile, and nothing a surface refuses', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount();
    rig.service.enter();
    rig.surface();
    await previewed();
    const profile = { mode: 'active', ...at(9, 4) };
    expect(lastPreview()).toEqual({ ...SURFACE_VALUES, profile, path: PATH, preview: true });
    expectNone(lastPreview(), SOLID_FIELDS);

    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ ...SURFACE_VALUES, profile, path: PATH }]);
    expect(rig.service.isActive).toBe(false);
  });

  it('carries the extend amounts to all three requests', async () => {
    const rig = mount();
    rig.service.enter();
    rig.surface();
    rig.extend('', '5');
    await previewed();
    expect(lastPreview()).toMatchObject({ extendStart: null, extendEnd: 5, surface: true, op: 'new' });
    expect(lastGhost()).toMatchObject({ extendStart: null, extendEnd: 5, surface: true, op: 'new' });
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ ...SURFACE_VALUES, extendEnd: 5, profile: { mode: 'active', ...at(9, 4) }, path: PATH }]);
  });

  it('refuses an empty sketch on Apply under Surface as under Solid, and previews no surface of it', async () => {
    const rig = mount(rows(...PATH_SKETCH, BOX, ...lastSketch(true)));
    rig.service.enter();
    rig.surface();
    await previewed();
    expect(server.count('api/feature-ghost')).toBe(0);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe('Draw a profile in the sketch first.');
    expect(applies()).toEqual([]);
  });

  it('refuses a path that the profile holds too: one statement cannot be both', async () => {
    const rig = mount();
    rig.service.enter();
    rig.surfaceAlone();
    rig.arm('surface-profile-slot');
    rig.service.handleSketchPick('spine-wire');
    expect(rig.chips('surface-profile-slot')).toEqual(['Sketch']);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe('The profile and path must be different sketches.');
    expect(applies()).toEqual([]);
  });
});

describe('Sweep — the profile of a surface', () => {
  it('takes a curve object by one of its edges, whole, and sends it as one curve pick', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount();
    rig.service.enter();
    rig.surfaceAlone();
    rig.arm('surface-profile-slot');
    expect(rig.service.isCurveProfilePicking).toBe(true);
    rig.click(edge(0, 'br-wire'));
    expect(rig.chips('surface-profile-slot')).toEqual(['Bridge 1']);
    expect(rig.highlights.at(-1)?.wireIds).toContain('br-wire');
    await previewed();
    expect(lastPreview()).toEqual({
      ...SURFACE_VALUES, profile: { mode: 'curves', picks: [{ kind: 'statement', ...at(7, 11) }] }, path: PATH, preview: true,
    });
    expect(lastGhost()).toEqual({ ...SURFACE_VALUES, profile: { filePath: FILE, line: 7 }, path: GHOST_PATH });
  });

  it('takes a sketch by its wire and a sketch\'s or a curve\'s timeline row while the profile slot is armed', async () => {
    const rig = mount();
    rig.service.enter();
    rig.surfaceAlone();
    rig.arm('surface-profile-slot');
    expect(rig.service.handleTimelinePick(rowOf('br'))).toBe(true);
    expect(rig.chips('surface-profile-slot')).toEqual(['Bridge 1']);
    // A sketch joins the curve: one argument each.
    expect(rig.service.handleSketchPick('tail-wire')).toBe(true);
    expect(rig.chips('surface-profile-slot')).toEqual(['Bridge 1', 'Sketch']);
    await previewed();
    expect(lastPreview().profile).toEqual({
      mode: 'curves', picks: [{ kind: 'statement', ...at(7, 11) }, { kind: 'statement', ...at(3) }],
    });
    expect(lastGhost().profile).toEqual({ kind: 'curves', statements: [{ filePath: FILE, line: 7 }, { filePath: FILE, line: 3 }], edges: [] });
    // The curve taken back off, the sketch alone is sent as a sketch.
    expect(rig.service.handleTimelinePick(rowOf('br'))).toBe(true);
    await previewed();
    expect(lastPreview().profile).toEqual({ mode: 'bound', ...at(3) });
    // A solid's row is no curve, and no scope target of a surface: the timeline keeps its own click.
    expect(rig.service.handleTimelinePick(rowOf('box'))).toBe(false);
  });

  it('picks single edges of a sketch through the link under the profile, which arms the profile slot', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount();
    rig.service.enter();
    rig.surface();
    expect(rig.armed('path-slot')).toBe(true);
    const link = rig.role('surface-profile-slot').querySelector<HTMLButtonElement>('[data-role="sketch-edges-link"]')!;
    link.click();
    expect(rig.armed('surface-profile-slot')).toBe(true);

    expect(rig.service.handleSketchPick('arc-wire')).toBe(true);
    expect(rig.chips('surface-profile-slot')).toEqual(['Arc · Sketch 3']);
    await previewed();
    const picks = [{ kind: 'sketch-entity', sketch: at(9, 4), entity: at(10) }];
    expect(lastPreview()).toEqual({ ...SURFACE_VALUES, profile: { mode: 'curves', picks }, path: PATH, preview: true });
    expect(lastGhost()).toEqual({ ...SURFACE_VALUES, path: GHOST_PATH, profile: { filePath: FILE, line: 10 } });
  });

  it('takes edges of a body as themselves, together, and a face not at all', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount();
    rig.service.enter();
    rig.surfaceAlone();
    rig.arm('surface-profile-slot');
    rig.click(face(2));
    expect(rig.chips('surface-profile-slot')).toEqual([]);
    rig.click(edge(4));
    rig.click(edge(6));
    expect(rig.chips('surface-profile-slot')).toEqual(['Edge · Extrude 1', 'Edge · Extrude 1']);
    await previewed();
    const picks = [{ kind: 'edge', shapeId: 'box-solid', index: 4 }, { kind: 'edge', shapeId: 'box-solid', index: 6 }];
    expect(lastPreview()).toEqual({ ...SURFACE_VALUES, profile: { mode: 'curves', picks }, path: PATH, preview: true });
    expect(lastGhost()).toEqual({
      ...SURFACE_VALUES, path: GHOST_PATH,
      profile: { kind: 'edges', edges: [{ shapeId: 'box-solid', index: 4 }, { shapeId: 'box-solid', index: 6 }] },
    });
  });

  it('shows the server\'s refusal of picks it cannot write, before Apply and on it', async () => {
    const SPLIT = 'the picked edges must form a single selection — use "Select with tangents" or pick edges of one feature';
    server.routes.set('api/apply-feature', () => ({ success: false, reason: SPLIT }));
    const rig = mount();
    rig.service.enter();
    rig.surface();
    rig.arm('surface-profile-slot');
    rig.click(edge(0));
    rig.click(edge(9));
    await previewed();
    expect(rig.message()).toBe(SPLIT);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe(SPLIT);
    expect(rig.service.isActive).toBe(true);
  });

  it('grows the profile by a double-click\'s rim loop and a right-click group only while its slot is armed; with the path armed they grow the path', async () => {
    server.loop = () => ({ rim: true, members: [edge(4), edge(5), edge(6), edge(7)] });
    server.groups = [{ kind: 'tangent', label: 'Tangent Chain', members: [edge(1), edge(2)] }] as SelectionGroup[];
    const rig = mount();
    rig.service.enter();
    rig.surface();
    // The path slot is armed: both gestures are the path's.
    await rig.service.handleDoubleClick('box-solid', edge(4).sub);
    expect(rig.chips('path-slot')).toEqual(['Loop (4 edges)']);
    expect(rig.chips('surface-profile-slot')).toEqual(['Sketch 3']);
    rig.service.handleContextMenu('box-solid', edge(1).sub, 10, 10);
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.container.querySelectorAll('#fluidcad-sweep-pick-menu button')).not.toHaveLength(0);
    expect(rig.container.querySelectorAll('#fluidcad-sweep-profile-menu button')).toHaveLength(0);

    rig.arm('surface-profile-slot');
    // The edges join the sketch that came over from Solid.
    await rig.service.handleDoubleClick('box-solid', edge(4).sub);
    expect(rig.chips('surface-profile-slot')).toHaveLength(5);
    rig.service.handleContextMenu('box-solid', edge(1).sub, 10, 10);
    await vi.advanceTimersByTimeAsync(0);
    const items = [...rig.container.querySelectorAll<HTMLButtonElement>('#fluidcad-sweep-profile-menu button')];
    expect(items.map(item => item.textContent)).toEqual(['Tangent Chain (2)']);
    items[0].click();
    expect(rig.chips('surface-profile-slot')).toHaveLength(7);
    expect(rig.chips('path-slot')).toEqual(['Loop (4 edges)']);
  });

  it('blocks Apply with nothing picked, and drops picked edges with the render that re-minted them', async () => {
    const rig = mount();
    rig.service.enter();
    rig.surfaceAlone();
    rig.arm('surface-profile-slot');
    rig.click(edge(4));
    rig.service.update(scene());
    expect(rig.chips('surface-profile-slot')).toEqual([]);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe(SURFACE_PROFILE_EMPTY);
    expect(applies()).toEqual([]);
  });
});

describe('Sweep — the path and the profile, apart', () => {
  it('lands an edge click in the path while the path slot is armed, and in the profile while the profile slot is', async () => {
    const rig = mount();
    rig.service.enter();
    rig.surface();
    expect(rig.armed('path-slot')).toBe(true);
    expect(rig.channels.pickFilter).toBe('edge');

    rig.click(edge(1));
    expect(rig.chips('path-slot')).toEqual(['Edge · Extrude 1']);
    expect(rig.chips('surface-profile-slot')).toEqual(['Sketch 3']);

    rig.arm('surface-profile-slot');
    expect(rig.channels.pickFilter).toBe('edge');
    expect(rig.channels.pickSketchWires).toBe(true);
    rig.click(edge(4));
    expect(rig.chips('surface-profile-slot')).toEqual(['Sketch 3', 'Edge · Extrude 1']);
    // The path's edge clicked again is a curve of the profile now, not the path taken off.
    rig.click(edge(1));
    expect(rig.chips('surface-profile-slot')).toEqual(['Sketch 3', 'Edge · Extrude 1', 'Edge · Extrude 1']);
    expect(rig.chips('path-slot')).toEqual(['Edge · Extrude 1']);

    rig.arm('path-slot');
    rig.click(edge(2));
    expect(rig.chips('surface-profile-slot')).toEqual(['Sketch 3', 'Edge · Extrude 1', 'Edge · Extrude 1']);
    await previewed();
    expect(lastPreview()).toMatchObject({
      path: { kind: 'edges', entities: [edge(1), edge(2)] },
      profile: { mode: 'curves', picks: [{ kind: 'statement', line: 9 }, { kind: 'edge', index: 4 }, { kind: 'edge', index: 1 }] },
    });
    expect(lastGhost()).toMatchObject({
      path: { kind: 'edges', entities: [{ shapeId: 'box-solid', index: 1 }, { shapeId: 'box-solid', index: 2 }] },
    });
  });

  it('lands a curve\'s timeline row and a sketch\'s wire in the path while the path slot is armed, and in the profile while the profile slot is', async () => {
    const rig = mount();
    rig.service.enter();
    rig.surface();
    expect(rig.service.handleTimelinePick(rowOf('br'))).toBe(true);
    expect(rig.chips('path-slot')).toEqual(['Bridge 1']);
    expect(rig.chips('surface-profile-slot')).toEqual(['Sketch 3']);
    expect(rig.service.handleSketchPick('tail-wire')).toBe(true);
    expect(rig.chips('path-slot')).toEqual(['Sketch']);

    rig.arm('surface-profile-slot');
    expect(rig.service.handleTimelinePick(rowOf('br'))).toBe(true);
    expect(rig.service.handleSketchPick('spine-wire')).toBe(true);
    expect(rig.chips('surface-profile-slot')).toEqual(['Sketch 3', 'Bridge 1', 'Sketch']);
    expect(rig.chips('path-slot')).toEqual(['Sketch']);
    await previewed();
    expect(lastPreview()).toMatchObject({ path: { kind: 'sketch', ...at(3) } });
  });

  it('keeps edges for the path under Solid whichever slot is armed, the sketch slot taking sketch wires, and gives the profile edges under Surface', () => {
    const rig = mount();
    rig.service.enter();
    rig.arm('profile-slot');
    expect(rig.channels.pickFilter).toBe('edge');
    expect(rig.channels.pickSketchWires).toBe(true);
    rig.click(edge(3));
    expect(rig.chips('path-slot')).toEqual(['Edge · Extrude 1']);
    rig.service.handleSketchPick('tail-wire');
    expect(rig.chips('profile-slot')).toEqual(['Sketch']);
    rig.surface();
    expect(rig.armed('surface-profile-slot')).toBe(true);
    expect(rig.service.isCurveProfilePicking).toBe(true);
    rig.click(edge(5));
    expect(rig.chips('surface-profile-slot')).toEqual(['Sketch', 'Edge · Extrude 1']);
    expect(rig.chips('path-slot')).toEqual(['Edge · Extrude 1']);
    rig.solid();
    expect(rig.service.isCurveProfilePicking).toBe(false);
    rig.service.exit();
    expect(rig.channels.pickFilter).toBe('all');
  });
});

describe('Sweep — switching kinds', () => {
  it('keeps the sketch on show from one kind to the other, and the path as picked in both', async () => {
    const rig = mount();
    rig.service.enter();
    rig.click(edge(1));
    rig.arm('profile-slot');
    rig.service.handleSketchPick('tail-wire');
    rig.surface();
    expect(rig.chips('surface-profile-slot')).toEqual(['Sketch']);
    expect(rig.chips('path-slot')).toEqual(['Edge · Extrude 1']);
    await previewed();
    expect(lastPreview()).toMatchObject({ surface: true, profile: { mode: 'bound', line: 3 }, path: { kind: 'edges', entities: [edge(1)] } });

    // The other sketch in its place: the first is clicked back off.
    rig.service.handleSketchPick('tail-wire');
    rig.service.handleSketchPick('arc-wire');
    rig.solid();
    expect(rig.chips('profile-slot')).toEqual(['Sketch 3']);
    await previewed();
    expect(lastPreview()).toMatchObject({ op: 'add', profile: { mode: 'active', line: 9 }, path: { kind: 'edges', entities: [edge(1)] } });
    expect('surface' in lastPreview()).toBe(false);
  });

  it('parks a curve profile with Surface: Solid sends its sketch, never the curve', async () => {
    const rig = mount();
    rig.service.enter();
    rig.surfaceAlone();
    rig.arm('surface-profile-slot');
    rig.service.handleTimelinePick(rowOf('br'));
    rig.solid();
    expect(rig.chips('profile-slot')).toEqual(['Sketch 3']);
    await previewed();
    expect(lastPreview().profile).toEqual({ mode: 'active', ...at(9, 4) });
    expect(sent('api/apply-feature').some(body => !body.surface && body.profile?.mode === 'curves')).toBe(false);

    rig.surface();
    expect(rig.chips('surface-profile-slot')).toEqual(['Bridge 1']);
  });

  it('sends none of the operation, thin walls or a scope a solid was set to, and gives them back with Solid', async () => {
    const rig = mount();
    rig.service.enter();
    rig.tab('tabs', 'Remove').click();
    rig.check('thin', true);
    // A solid's timeline row is a scope target under Solid.
    expect(rig.service.handleTimelinePick(rowOf('box'))).toBe(true);
    await previewed();
    expect(lastPreview()).toMatchObject({ op: 'remove', thin: [2], scope: [at(5)] });

    rig.surface();
    expect(rig.shows('tabs')).toBe(false);
    expect(rig.shows('scope-slot')).toBe(false);
    await previewed();
    expect(lastPreview()).toEqual({ ...SURFACE_VALUES, profile: { mode: 'active', ...at(9, 4) }, path: PATH, preview: true });
    expect(lastGhost()).toEqual({ ...SURFACE_VALUES, profile: { filePath: FILE, line: 9 }, path: GHOST_PATH });

    // Back on Solid the cut and its scope are as they were left; thin walls were unchecked.
    rig.solid();
    await previewed();
    expect(lastPreview()).toMatchObject({ op: 'remove', thin: null, scope: [at(5)] });
  });

  it('keeps the extend amounts from one kind to the other', async () => {
    const rig = mount();
    rig.service.enter();
    rig.extend('2', '5');
    rig.surface();
    await previewed();
    expect(lastPreview()).toMatchObject({ surface: true, extendStart: 2, extendEnd: 5 });
    rig.solid();
    await previewed();
    expect(lastPreview()).toMatchObject({ op: 'add', extendStart: 2, extendEnd: 5 });
  });
});

describe('Sweep — what was selected before the tool was opened', () => {
  /** The scene with a helix and a closed curve beside the open bridge. */
  const curves = () => rows(...PATH_SKETCH, ...SKETCH, BOX, BRIDGE, COIL, RING, ...lastSketch());
  const ring = edge(2, 'ring-wire');
  const coil = edge(0, 'coil-edge');
  /** The four edges round the box's top: a loop. */
  const loop = [edge(0), edge(1), edge(2), edge(3)];
  const loopPicks = loop.map(({ shapeId, sub }) => ({ kind: 'edge', shapeId, index: sub.index }));
  const RING_PROFILE = { mode: 'curves', picks: [{ kind: 'statement', ...at(11, 13) }] };
  const COIL_PATH = { kind: 'sketch', ...at(8) };

  it('opens on Surface over a closed curve, in the Profile row with the path armed next on another wire source, previews it at once, and writes it', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount(curves(), [ring]);
    rig.service.enter();
    expect(rig.kind()).toBe('surface');
    expect(rig.chips('surface-profile-slot')).toEqual(['Ring 1']);
    // The path is the first wire source the profile does not hold: the last sketch, which a solid would have taken.
    expect(rig.chips('path-slot')).toEqual(['Sketch 3']);
    expect(rig.armed('path-slot')).toBe(true);
    expect(rig.armed('surface-profile-slot')).toBe(false);
    expect(rig.highlights.at(-1)?.wireIds).toContain('ring-wire');
    await previewed();
    const path = { kind: 'sketch', ...at(9, 4) };
    expect(lastPreview()).toEqual({ ...SURFACE_VALUES, profile: RING_PROFILE, path, preview: true });
    expect(lastGhost()).toEqual({ ...SURFACE_VALUES, profile: { filePath: FILE, line: 11 }, path: { kind: 'wire', filePath: FILE, line: 9 } });
    expectNone(lastGhost(), SOLID_FIELDS);

    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ ...SURFACE_VALUES, profile: RING_PROFILE, path }]);
  });

  it('never opens the path on the curve the profile took', async () => {
    const rig = mount(rows(BOX, RING, COIL), [ring]);
    rig.service.enter();
    expect(rig.chips('surface-profile-slot')).toEqual(['Ring 1']);
    expect(rig.chips('path-slot')).toEqual(['Helix 1']);
    await previewed();
    expect(lastPreview()).toMatchObject({ path: COIL_PATH, profile: RING_PROFILE });
  });

  it('opens on Surface over edges of a body that close a loop, and an edge click then lands in the path', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount(curves(), loop);
    rig.service.enter();
    expect(rig.kind()).toBe('surface');
    expect(rig.chips('surface-profile-slot')).toEqual(['Edge · Extrude 1', 'Edge · Extrude 1', 'Edge · Extrude 1', 'Edge · Extrude 1']);
    expect(rig.armed('path-slot')).toBe(true);
    rig.click(edge(4));
    expect(rig.chips('path-slot')).toEqual(['Edge · Extrude 1']);
    expect(rig.chips('surface-profile-slot')).toHaveLength(4);
    await previewed();
    const path = { kind: 'edges', entities: [edge(4)], chains: [] };
    expect(lastPreview()).toEqual({ ...SURFACE_VALUES, profile: { mode: 'curves', picks: loopPicks }, path, preview: true });
    expect(lastGhost()).toMatchObject({
      surface: true,
      profile: { kind: 'edges', edges: loop.map(({ shapeId, sub }) => ({ shapeId, index: sub.index })) },
    });
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ ...SURFACE_VALUES, profile: { mode: 'curves', picks: loopPicks }, path }]);
  });

  it('opens on Surface over one closed edge of a body alone, a loop of its own', async () => {
    const rig = mount(curves(), [edge(8)]);
    rig.service.enter();
    expect(rig.kind()).toBe('surface');
    expect(rig.chips('surface-profile-slot')).toEqual(['Edge · Extrude 1']);
    expect(rig.chips('path-slot')).toEqual(['Sketch 3']);
  });

  it('opens on Surface over a closed curve and a loop of edges selected together, both in the profile and the path armed next', async () => {
    const rig = mount(curves(), [ring, ...loop]);
    rig.service.enter();
    expect(rig.kind()).toBe('surface');
    expect(rig.chips('surface-profile-slot')).toEqual(['Ring 1', 'Edge · Extrude 1', 'Edge · Extrude 1', 'Edge · Extrude 1', 'Edge · Extrude 1']);
    expect(rig.armed('path-slot')).toBe(true);
    await previewed();
    expect(lastPreview().profile).toEqual({ mode: 'curves', picks: [{ kind: 'statement', ...at(11, 13) }, ...loopPicks] });
  });

  it('fills the path with a helix selected alone, opening on Solid with its usual profile and that profile armed next', async () => {
    server.routes.set('api/feature-ghost', () => ({ success: true, solids: [] }));
    const rig = mount(curves(), [coil]);
    rig.service.enter();
    expect(rig.kind()).toBe('solid');
    expect(rig.chips('profile-slot')).toEqual(['Sketch 3']);
    expect(rig.chips('path-slot')).toEqual(['Helix 1']);
    expect(rig.armed('profile-slot')).toBe(true);
    expect(rig.armed('path-slot')).toBe(false);
    expect(rig.highlights.at(-1)?.wireIds).toContain('coil-edge');
    await previewed();
    expect(lastPreview()).toMatchObject({ op: 'add', profile: { mode: 'active', line: 9 }, path: COIL_PATH });
    expect('surface' in lastPreview()).toBe(false);
    expect(lastGhost()).toMatchObject({ path: { kind: 'wire', filePath: FILE, line: 8 } });
  });

  it('fills the path with an open curve selected alone', async () => {
    const rig = mount(curves(), [edge(0, 'br-wire')]);
    rig.service.enter();
    expect(rig.kind()).toBe('solid');
    expect(rig.chips('path-slot')).toEqual(['Bridge 1']);
    expect(rig.armed('profile-slot')).toBe(true);
    await previewed();
    expect(lastPreview()).toMatchObject({ profile: { mode: 'active', line: 9 }, path: { kind: 'sketch', ...at(7, 11) } });
  });

  it('fills the path with one edge of a body selected alone, or with edges of a body in one open chain, as picked edges', async () => {
    for (const seed of [[edge(4)], [edge(0), edge(1)]]) {
      const rig = mount(curves(), seed);
      rig.service.enter();
      expect(rig.kind(), JSON.stringify(seed)).toBe('solid');
      expect(rig.chips('profile-slot')).toEqual(['Sketch 3']);
      expect(rig.chips('path-slot')).toEqual(seed.map(() => 'Edge · Extrude 1'));
      expect(rig.armed('profile-slot')).toBe(true);
      await previewed();
      expect(lastPreview()).toMatchObject({ op: 'add', path: { kind: 'edges', entities: seed, chains: [] } });
      expect(lastGhost()).toMatchObject({ path: { kind: 'edges', entities: seed.map(({ shapeId, sub }) => ({ shapeId, index: sub.index })) } });
      rig.service.exit();
    }
  });

  it('sweeps a closed curve along a helix selected together: the curve the profile on Surface, the helix the path, the path, the second slot, left armed', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount(curves(), [coil, ring]);
    rig.service.enter();
    expect(rig.kind()).toBe('surface');
    expect(rig.chips('surface-profile-slot')).toEqual(['Ring 1']);
    expect(rig.chips('path-slot')).toEqual(['Helix 1']);
    expect(rig.armed('path-slot')).toBe(true);
    expect(rig.armed('surface-profile-slot')).toBe(false);
    expect(rig.service.isCurveProfilePicking).toBe(false);
    await previewed();
    expect(lastPreview()).toEqual({ ...SURFACE_VALUES, profile: RING_PROFILE, path: COIL_PATH, preview: true });
    expect(lastGhost()).toEqual({ ...SURFACE_VALUES, profile: { filePath: FILE, line: 11 }, path: { kind: 'wire', filePath: FILE, line: 8 } });

    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ ...SURFACE_VALUES, profile: RING_PROFILE, path: COIL_PATH }]);
  });

  it('takes nothing over more than one open chain or a fork, and opens as usual: two open curves, two open runs of edges', () => {
    for (const seed of [[edge(0, 'br-wire'), coil], [edge(4), edge(6)], [ring, coil, edge(4)], [edge(0), edge(1), edge(5)]]) {
      const rig = mount(curves(), seed);
      rig.service.enter();
      expect(rig.kind(), JSON.stringify(seed)).toBe('solid');
      expect(rig.chips('profile-slot')).toEqual(['Sketch 3']);
      expect(rig.chips('path-slot')).toEqual(['Sketch']);
      expect(rig.armed('path-slot')).toBe(true);
      rig.service.exit();
    }
  });

  it('opens as usual, taking nothing, over a sketch\'s wire, a face, or a selection that holds something neither slot takes', () => {
    const vertex = { shapeId: 'box-solid', sub: { type: 'vertex' as const, index: 0 } };
    for (const seed of [[edge(0, 'tail-wire')], [face(2)], [ring, face(2)], [coil, face(2)], [...loop, vertex]]) {
      const rig = mount(curves(), seed as SelectedEntity[]);
      rig.service.enter();
      expect(rig.kind(), JSON.stringify(seed)).toBe('solid');
      expect(rig.chips('profile-slot')).toEqual(['Sketch 3']);
      expect(rig.chips('path-slot')).toEqual(['Sketch']);
      rig.surface();
      expect(rig.chips('surface-profile-slot')).toEqual(['Sketch 3']);
      rig.service.exit();
    }
  });

  it('is offered over a scene of surfaces alone, and opens a scene of curves alone on Solid with nothing selected', () => {
    const SHEET: Row = {
      id: 'sheet', type: 'extrude', name: 'Extrude 2', ownShapes: [], sourceLocation: at(12),
      sceneShapes: [{ shapeId: 'sheet-1', shapeType: 'shell', meshes: MESH }],
    };
    const surfaces = mount(rows(SHEET));
    surfaces.service.enter();
    expect(surfaces.service.isActive).toBe(true);
    surfaces.service.exit();

    const rig = mount(rows(BRIDGE));
    rig.service.enter();
    expect(rig.service.isActive).toBe(true);
    expect(rig.kind()).toBe('solid');
    expect(rig.armed('path-slot')).toBe(true);
  });
});

describe('Sweep — editing', () => {
  const TARGET = at(12, 13);
  /** The scene before the statement, with the statement's own row after it: what a rollback render carries. */
  const editScene = () => rows(...PATH_SKETCH, ...SKETCH, BOX, BRIDGE, ...lastSketch(), {
    id: 'edited', type: 'sweep', name: 'Sweep 1', ownShapes: [], sceneShapes: [], sourceLocation: TARGET,
  });
  /** The edited row's place in that scene, and the render that stops just before it. */
  const INDEX = 8;
  const BOUNDARY = { index: INDEX, type: 'sweep', line: 12, column: 13 };
  /** A parsed sweep statement; a surface's carries the flag and is a body of its own. */
  const parsed = (over: Record<string, unknown> = {}) => ({
    feature: 'sweep', op: 'new', thin: null, extendStart: null, extendEnd: null, pathText: 'p', profileText: 'br',
    regions: [], scopeTexts: [], scopeRefs: [], ...over,
  });
  const SKIN = 'sweep(p, br).surface()';
  const AT_PATH = { kind: 'sketch', ...at(2) };
  const AT_BRIDGE = { kind: 'sketch', ...at(7, 11) };
  const AT_SKETCH = { kind: 'sketch', ...at(3) };
  const sourcesOf = (profile: unknown, more: Record<string, unknown> = {}) =>
    ({ ok: true, feature: 'sweep', profile, path: AT_PATH, ...more });
  const EDIT = { feature: 'sweep', edit: TARGET };

  /** Open the dialog over a statement, at the scene before it. */
  async function openEdit(statement: Record<string, unknown>, expectedStatement: string, sources: unknown, seed: SelectedEntity[] = []) {
    server.routes.set('api/feature/sources', () => sources);
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount(editScene(), seed);
    rig.service.enterEdit(TARGET, statement as never, { index: INDEX, type: 'sweep', expectedStatement });
    rig.service.handleSceneRendered(editScene(), INDEX - 1, true);
    await vi.advanceTimersByTimeAsync(0);
    return rig;
  }

  it('reopens a surface on Surface with its extend amounts, its path and its profile kept and lit', async () => {
    const rig = await openEdit(parsed({ surface: true, extendEnd: 5 }), "sweep(p, br).extend('end', 5).surface()", sourcesOf(AT_BRIDGE));
    expect(rig.role('title').textContent).toBe('Edit sweep');
    expect(rig.kind()).toBe('surface');
    expect(rig.shows('tabs')).toBe(false);
    expect(rig.chips('surface-profile-slot')).toEqual(['Bridge 1']);
    expect(rig.chips('path-slot')).toEqual(['Sketch']);
    expect(rig.role<HTMLInputElement>('extend').checked).toBe(true);
    expect(rig.role<HTMLInputElement>('extend-end').value).toBe('5');
    expect(server.bodies('api/feature/sources').at(-1)).toEqual({ before: BOUNDARY });
    expect(rig.highlights.at(-1)?.wireIds).toEqual(expect.arrayContaining(['br-wire', 'spine-wire']));

    // The kept profile and path preview as the statements the engine resolved them to.
    await previewed();
    expect(lastGhost()).toEqual({ ...SURFACE_VALUES, extendEnd: 5, profile: { filePath: FILE, line: 7 }, path: GHOST_PATH });
    expectNone(lastGhost(), SOLID_FIELDS);
  });

  it('opens on the statement\'s own kind and profile, whatever was selected before', async () => {
    const rig = await openEdit(parsed({ op: 'add', profileText: 's' }), 'sweep(p, s)', sourcesOf(AT_SKETCH), [edge(0, 'br-wire')]);
    expect(rig.kind()).toBe('solid');
    expect(rig.role('surface-profile-slot').textContent).not.toContain('Bridge 1');
    expect(rig.chips('profile-slot')).toEqual(['Sketch']);
  });

  it('sends an edit of the extend amounts with the path and the profile kept, and nothing a surface refuses', async () => {
    const rig = await openEdit(parsed({ surface: true }), SKIN, sourcesOf(AT_BRIDGE));
    rig.extend('', '5');
    await previewed();
    const expected = { ...EDIT, expectedStatement: SKIN, ...SURFACE_VALUES, extendEnd: 5, profile: { mode: 'keep' } };
    expect(lastPreview()).toEqual({ ...expected, preview: true });
    expect('path' in lastPreview()).toBe(false);
    expect('before' in lastPreview()).toBe(false);
    expectNone(lastPreview(), SOLID_FIELDS);

    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([expected]);
    expect(rig.service.isActive).toBe(false);
  });

  it('sends the statement\'s extend amounts back with every edit: an edit without them drops the chains', async () => {
    const statement = "sweep(p, br).extend('start', 2).extend('end', 5).surface()";
    const rig = await openEdit(parsed({ surface: true, extendStart: 2, extendEnd: 5 }), statement, sourcesOf(AT_BRIDGE));
    rig.arm('surface-profile-slot');
    rig.service.handleSketchPick('tail-wire');
    await previewed();
    expect(lastPreview()).toMatchObject({ extendStart: 2, extendEnd: 5, surface: true });
    rig.solid();
    await previewed();
    expect(lastPreview()).toMatchObject({ extendStart: 2, extendEnd: 5, op: 'add' });
  });

  it('re-picks the profile — a pick joins what the statement has, a click on it takes it off, edges against the scene before — and the path as edges', async () => {
    const rig = await openEdit(parsed({ surface: true, profileText: 's' }), 'sweep(p, s).surface()', sourcesOf(AT_SKETCH));
    const kept = { kind: 'statement', ...at(3) };
    const bridge = { kind: 'statement', ...at(7, 11) };
    rig.arm('surface-profile-slot');
    rig.click(edge(0, 'br-wire'));
    await previewed();
    expect(lastPreview()).toMatchObject({ profile: { mode: 'curves', picks: [kept, bridge] } });
    expect('before' in lastPreview()).toBe(false);

    // The statement's own sketch, clicked, leaves the curve alone.
    rig.service.handleSketchPick('tail-wire');
    await previewed();
    expect(lastPreview().profile).toEqual({ mode: 'curves', picks: [bridge] });

    rig.click(edge(4));
    await previewed();
    expect(lastPreview()).toMatchObject({
      before: BOUNDARY, profile: { mode: 'curves', picks: [bridge, { kind: 'edge', shapeId: 'box-solid', index: 4 }] },
    });
    expect(lastGhost().profile).toEqual({
      kind: 'curves', statements: [{ filePath: FILE, line: 7 }], edges: [{ shapeId: 'box-solid', index: 4 }],
    });

    // The path re-picked as edges beside a kept profile resolves against the same scene.
    rig.service.exit();
    const again = await openEdit(parsed({ surface: true }), SKIN, sourcesOf(AT_BRIDGE));
    again.click(edge(1));
    await previewed();
    expect(lastPreview()).toMatchObject({
      before: BOUNDARY, path: { kind: 'edges', entities: [edge(1)] }, profile: { mode: 'keep' },
    });
  });

  it('starts from the edges a kept selection resolved to, and previews them', async () => {
    const rig = await openEdit(
      parsed({ surface: true, profileText: 'e.endEdges(1, 3)' }), 'sweep(p, e.endEdges(1, 3)).surface()',
      sourcesOf({ kind: 'entities', entities: [edge(1), edge(3)] }),
    );
    expect(rig.chips('surface-profile-slot')).toEqual(['2 edges · Extrude 1']);
    expect(rig.highlights.at(-1)?.entities).toEqual(expect.arrayContaining([edge(1), edge(3)]));
    await previewed();
    expect(lastGhost().profile).toEqual({
      kind: 'edges', edges: [{ shapeId: 'box-solid', index: 1 }, { shapeId: 'box-solid', index: 3 }],
    });
    expect(lastPreview().profile).toEqual({ mode: 'keep' });
  });

  it('opens several profiles on a chip each, one taken off writing the others back as they are', async () => {
    const rig = await openEdit(
      parsed({ surface: true, profileText: 's, br', profileTexts: ['s', 'br'] }), 'sweep(p, s, br).surface()',
      sourcesOf(AT_SKETCH, { profiles: [AT_SKETCH, AT_BRIDGE] }),
    );
    expect(rig.chips('surface-profile-slot')).toHaveLength(2);
    await previewed();
    expect(lastGhost().profile).toEqual({
      kind: 'curves', statements: [{ filePath: FILE, line: 3 }, { filePath: FILE, line: 7 }], edges: [],
    });
    rig.role('surface-profile-slot').querySelectorAll<HTMLButtonElement>('button[title="Remove this selection"]')[0].click();
    await previewed();
    expect(lastPreview().profile).toEqual({ mode: 'curves', picks: [{ kind: 'verbatim', sourceIndex: 1 }] });
  });

  it('turns a surface on a closed sketch back into a solid: the flag goes, the operation row is on Add', async () => {
    const rig = await openEdit(parsed({ surface: true, profileText: 's' }), 'sweep(p, s).surface()', sourcesOf(AT_SKETCH));
    rig.solid();
    expect(rig.message()).toBe('');
    expect(rig.shows('tabs')).toBe(true);
    expect(rig.tab('tabs', 'Add').className).toContain('btn-primary');
    await previewed();
    expect(lastPreview()).toMatchObject({ ...EDIT, op: 'add', scope: [], regions: [] });
    expect('surface' in lastPreview()).toBe(false);
    expect('profile' in lastPreview()).toBe(false);
  });

  it('refuses a solid from a kept curve or kept edges, at the switch and on Apply, until a sketch is picked', async () => {
    for (const source of [AT_BRIDGE, { kind: 'entities', entities: [edge(1), edge(2)] }]) {
      const rig = await openEdit(parsed({ surface: true }), SKIN, sourcesOf(source));
      rig.solid();
      expect(rig.message()).toBe(CURVE_PROFILE_KEPT);
      server.requests.length = 0;
      await previewed();
      rig.apply();
      await vi.advanceTimersByTimeAsync(0);
      expect(rig.message()).toBe(CURVE_PROFILE_KEPT);
      expect(server.count('api/apply-feature')).toBe(0);

      // A sketch in its place is a profile a solid can fill.
      rig.arm('profile-slot');
      rig.service.handleSketchPick('tail-wire');
      expect(rig.message()).toBe('');
      await previewed();
      expect(lastPreview()).toMatchObject({ profile: { kind: 'sketch', line: 3 } });
      expect('surface' in lastPreview()).toBe(false);
      rig.service.exit();
    }
  });

  it('turns a solid into a surface, dropping its regions, scope, operation and thin walls from what is sent', async () => {
    const statement = "sweep(p, s).region('r1').thin(2).remove().scope(e)";
    const rig = await openEdit(
      parsed({ op: 'remove', thin: [2], profileText: 's', regions: ['r1'], scopeTexts: ['e'], scopeRefs: [null] }),
      statement, sourcesOf(AT_SKETCH),
    );
    expect(rig.kind()).toBe('solid');
    await previewed();
    expect(lastPreview()).toMatchObject({ op: 'remove', thin: [2], regions: [{ name: 'r1' }] });

    rig.surface();
    await previewed();
    expect(lastPreview()).toEqual({ ...EDIT, expectedStatement: statement, ...SURFACE_VALUES, profile: { mode: 'keep' }, preview: true });
    expectNone(lastPreview(), SOLID_FIELDS);
    expectNone(lastGhost(), SOLID_FIELDS);

    // The regions stayed with the solid.
    rig.solid();
    await previewed();
    expect(lastPreview()).toMatchObject({ op: 'remove', regions: [{ name: 'r1' }] });
  });

  it('resets re-picked edges when the code changes under the session', async () => {
    const rig = await openEdit(parsed({ surface: true }), SKIN, sourcesOf(AT_BRIDGE));
    rig.arm('surface-profile-slot');
    rig.click(edge(4));
    expect(rig.chips('surface-profile-slot')).toEqual(['Bridge 1', 'Edge · Extrude 1']);
    // The edge goes with the render, and the curve the statement has stays.
    rig.service.handleSceneRendered(editScene(), INDEX, false);
    rig.service.handleSceneRendered(editScene(), INDEX - 1, true);
    expect(rig.chips('surface-profile-slot')).toEqual(['Bridge 1']);
    expect(rig.message()).toBe(PICKED_EDGES_RESET);
  });
});
