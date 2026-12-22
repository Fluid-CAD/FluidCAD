// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SelectionGroup } from '../src/api';
import type { RevolveFeatureService as RevolveFeatureServiceType } from '../src/interactive/create-feature/revolve-service';
import {
  AXIS_CROSSING_HINT, CURVE_PROFILE_KEPT, OPEN_PROFILE_HINT, SURFACE_PROFILE_EMPTY,
} from '../src/interactive/create-feature/surface-profile-picker';
import { Navbar } from '../src/ui/navbar';
import type { SceneObjectRender } from '../src/types';
import type { SelectedEntity } from '../src/viewer';
import { FakeSelectionServer } from './fixtures/fake-selection-server';
import {
  clicker, dialogDom, edge, expectNone, face, marked, previewed, sentBodies, stubResizeObserver, stubViewer, SURFACE_BODY,
} from './fixtures/profile-dialog-rig';

// The Revolve dialog as it makes a surface, `revolve(axis, angle).surface()`:
// the Solid / Surface tabs, the profile of a surface — a sketch, a curve
// object or edges of a body — beside the axis, which both kinds share, and
// what the dialog sends for a create, an edit and the preview under each
// kind. A surface's requests carry the flag, the angle, the axis and the
// profile, and none of what a surface refuses: no operation but new, no
// thin walls, and no `regions` or `scope` field at all. Edge clicks land in
// whichever of the axis and the profile slot is armed. The engine's
// refusals the preview marks — an open profile, a profile crossing the
// axis — read in the dialog with what it offers in their place.
//
// The server is a stubbed network (FakeSelectionServer), asserted on the
// bodies it receives. The service is imported under a module id of its own,
// over the real api: the suite shares one module cache (vitest.config.ts:
// isolate false), in which axis-dialog-connectors.test.ts binds the plain id
// to its api mock, and the registered mock of an earlier file outlives it.

vi.mock('../src/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api')>()),
}));

let RevolveFeatureService: typeof RevolveFeatureServiceType;

beforeAll(async () => {
  ({ RevolveFeatureService } = await import('../src/interactive/create-feature/revolve-service?surface-dialog') as
    { RevolveFeatureService: typeof RevolveFeatureServiceType });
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

const FILE = '/ws/vase.part.js';
const at = (line: number, column = 0) => ({ filePath: FILE, line, column });
const MESH = [{ vertices: [0, 0, 0, 1, 0, 0], normals: [], indices: [0, 1] }];

type Row = Record<string, unknown>;
const SKETCH: Row[] = [
  { id: 'sk', type: 'sketch', name: 'Sketch 1', isContainer: true, ownShapes: [], sceneShapes: [], sourceLocation: at(2) },
  {
    id: 'tail', type: 'line', parentId: 'sk', ownShapes: [], sourceLocation: at(3),
    sceneShapes: [{ shapeId: 'tail-wire', shapeType: 'edge', meshes: MESH }],
  },
];
const BOX: Row = {
  id: 'box', type: 'extrude', name: 'Extrude 1', ownShapes: [], sourceLocation: at(5),
  sceneShapes: [{ shapeId: 'box-solid', shapeType: 'solid', meshes: MESH }],
};
const BRIDGE: Row = {
  id: 'br', type: 'bridge', name: 'Bridge 1', ownShapes: [], sourceLocation: at(7, 11),
  sceneShapes: [{ shapeId: 'br-wire', shapeType: 'wire', meshes: MESH }],
};
/** The last statement of the file: an open vase profile, drawn — or, `empty`, with nothing in it yet. */
const lastSketch = (empty = false): Row[] => [
  { id: 'sk2', type: 'sketch', name: 'Sketch 2', isContainer: true, ownShapes: [], sceneShapes: [], sourceLocation: at(9, 4) },
  ...(empty ? [] : [{
    id: 'arc', type: 'arc', parentId: 'sk2', ownShapes: [], sourceLocation: at(10),
    sceneShapes: [{ shapeId: 'arc-wire', shapeType: 'edge', meshes: MESH }],
  }]),
];
const rows = (...list: Row[]) => list as unknown as SceneObjectRender[];

/** A sketch, a box, a bridge (a curve of its own) and an open sketch as the last statement. */
const scene = () => rows(...SKETCH, BOX, BRIDGE, ...lastSketch());
const rowOf = (id: string, objects = scene()) => objects.find(o => o.id === id)!;

/** The dialog over `objects`, opened over `seed`: what the viewer held selected when the tool was opened. */
function mount(objects: SceneObjectRender[] = scene(), seed: SelectedEntity[] = []) {
  document.body.innerHTML = '';
  const container = document.createElement('div');
  document.body.appendChild(container);
  const { viewer, highlights, channels } = stubViewer();
  const service = new RevolveFeatureService(container, viewer, new Navbar(container), { onEnter: () => ({ seed }) });
  services.push(service);
  service.update(objects);
  const dom = dialogDom('fluidcad-revolve-panel');
  return {
    service, viewer, highlights, channels, container, ...dom,
    click: clicker(service),
    /** Click a slot: it takes the border, and the viewport's clicks with it. */
    arm: (slot: 'surface-profile-slot' | 'axis-slot' | 'profile-slot') =>
      dom.role(slot).querySelector<HTMLElement>('.border')!.click(),
  };
}

const { sent, applies, lastPreview, lastGhost } = sentBodies(() => server);

const OPEN = 'revolve: the profile is open, so it encloses nothing to fill.';
const CROSSING = 'revolve: the profile crosses the axis.';
const Z = { kind: 'standard', axis: 'z' };

/** What a surface's values come to on both wires, at the dialog's default angle and axis. */
const SURFACE_VALUES = { feature: 'revolve', op: 'new', angle: 360, symmetric: false, thin: null, surface: true };
/** The fields only a solid's request carries: a surface's has none of them, not even empty. */
const SOLID_FIELDS = ['regions', 'regionSketch', 'scope'];

describe('Revolve — Solid and Surface', () => {
  it('opens on Solid with the last sketch and the Z axis, and sends a solid as before: no surface field anywhere', async () => {
    server.routes.set('api/feature-ghost', () => ({ success: true, solids: [] }));
    const rig = mount();
    rig.service.enter();
    expect(rig.kind()).toBe('solid');
    expect(rig.shows('profile-slot')).toBe(true);
    expect(rig.shows('surface-profile-slot')).toBe(false);
    expect(rig.service.isCurveProfilePicking).toBe(false);
    await previewed();

    expect(lastPreview()).toMatchObject({ feature: 'revolve', op: 'add', angle: 360, profile: { mode: 'active', line: 9 }, axis: Z });
    expect('surface' in lastPreview()).toBe(false);
    expect(lastGhost()).toMatchObject({ feature: 'revolve', op: 'add', profile: { filePath: FILE, line: 9 }, axis: Z });
    expect('surface' in lastGhost()).toBe(false);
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
    expect(rig.chips('surface-profile-slot')).toEqual(['Sketch 2']);
    await previewed();
    expect(rig.message()).toBe('');
    expect(lastGhost()).toEqual({ ...SURFACE_VALUES, profile: { filePath: FILE, line: 9 }, axis: Z });
    expectNone(lastGhost(), SOLID_FIELDS);
  });

  it('says of a profile crossing the axis, under both kinds, to keep it on one side', async () => {
    server.routes.set('api/feature-ghost', () => marked(CROSSING));
    const rig = mount();
    rig.service.enter();
    await previewed();
    expect(rig.message()).toBe(`${CROSSING} ${AXIS_CROSSING_HINT}`);
    rig.surface();
    await previewed();
    expect(lastGhost()).toMatchObject({ surface: true });
    expect(rig.message()).toBe(`${CROSSING} ${AXIS_CROSSING_HINT}`);
  });

  it('stays quiet about a refusal the server does not mark', async () => {
    server.routes.set('api/feature-ghost', () => ({ success: false, reason: 'That sketch is not in the rendered scene.' }));
    const rig = mount();
    rig.service.enter();
    rig.surface();
    await previewed();
    expect(rig.message()).toBe('');
  });

  it('writes a surface from the last sketch: the flag, the angle, the axis and the profile, and nothing a surface refuses', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount();
    rig.service.enter();
    rig.surface();
    await previewed();
    expect(lastPreview()).toEqual({ ...SURFACE_VALUES, profile: { mode: 'active', ...at(9, 4) }, axis: Z, preview: true });
    expectNone(lastPreview(), SOLID_FIELDS);

    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ ...SURFACE_VALUES, profile: { mode: 'active', ...at(9, 4) }, axis: Z }]);
    expect(rig.service.isActive).toBe(false);
  });

  it('carries the angle and symmetric to all three requests', async () => {
    const rig = mount();
    rig.service.enter();
    rig.surface();
    rig.type('angle', '180');
    rig.check('symmetric', true);
    await previewed();
    expect(lastPreview()).toMatchObject({ angle: 180, symmetric: true, surface: true, op: 'new' });
    expect(lastGhost()).toMatchObject({ angle: 180, symmetric: true, surface: true, op: 'new' });
  });

  it('refuses an empty sketch on Apply under Surface as under Solid, and previews no surface of it', async () => {
    const rig = mount(rows(...SKETCH, BOX, ...lastSketch(true)));
    rig.service.enter();
    rig.surface();
    await previewed();
    expect(server.count('api/feature-ghost')).toBe(0);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe('Draw a profile in the sketch first.');
    expect(applies()).toEqual([]);
  });
});

describe('Revolve — the profile of a surface', () => {
  it('takes a curve object by one of its edges, whole, and sends it as one curve pick', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount();
    rig.service.enter();
    rig.surfaceAlone();
    rig.arm('surface-profile-slot');
    expect(rig.service.isCurveProfilePicking).toBe(true);
    rig.click(edge(0, 'br-wire'));
    expect(rig.chips('surface-profile-slot')).toEqual(['Bridge 1']);
    expect(rig.highlights.at(-1)).toMatchObject({ wireIds: ['br-wire'] });
    await previewed();
    expect(lastPreview()).toEqual({
      ...SURFACE_VALUES, profile: { mode: 'curves', picks: [{ kind: 'statement', ...at(7, 11) }] }, axis: Z, preview: true,
    });
    expect(lastGhost()).toEqual({ ...SURFACE_VALUES, profile: { filePath: FILE, line: 7 }, axis: Z });
  });

  it('takes a sketch by its wire, and a sketch\'s or a curve\'s timeline row whichever slot is armed', async () => {
    const rig = mount();
    rig.service.enter();
    rig.surfaceAlone();
    // The timeline row is typed: it lands in the profile, which takes the border.
    expect(rig.service.handleTimelinePick(rowOf('br'))).toBe(true);
    expect(rig.chips('surface-profile-slot')).toEqual(['Bridge 1']);
    expect(rig.armed('surface-profile-slot')).toBe(true);
    // A sketch joins the curve: one argument each.
    expect(rig.service.handleSketchPick('tail-wire')).toBe(true);
    expect(rig.chips('surface-profile-slot')).toEqual(['Bridge 1', 'Sketch 1']);
    await previewed();
    expect(lastPreview().profile).toEqual({
      mode: 'curves', picks: [{ kind: 'statement', ...at(7, 11) }, { kind: 'statement', ...at(2) }],
    });
    expect(lastGhost().profile).toEqual({ kind: 'curves', statements: [{ filePath: FILE, line: 7 }, { filePath: FILE, line: 2 }], edges: [] });
    // The curve taken back off, the sketch alone is sent as a sketch.
    expect(rig.service.handleTimelinePick(rowOf('br'))).toBe(true);
    await previewed();
    expect(lastPreview().profile).toEqual({ mode: 'bound', ...at(2) });
    // A solid's row is no curve, and no scope target of a surface: the timeline keeps its own click.
    expect(rig.service.handleTimelinePick(rowOf('box'))).toBe(false);
  });

  it('picks single edges of a sketch through the link under the profile, which arms the profile slot', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount();
    rig.service.enter();
    rig.surface();
    expect(rig.armed('axis-slot')).toBe(true);
    const link = rig.role('surface-profile-slot').querySelector<HTMLButtonElement>('[data-role="sketch-edges-link"]')!;
    link.click();
    expect(rig.armed('surface-profile-slot')).toBe(true);

    expect(rig.service.handleSketchPick('arc-wire')).toBe(true);
    expect(rig.chips('surface-profile-slot')).toEqual(['Arc · Sketch 2']);
    await previewed();
    const picks = [{ kind: 'sketch-entity', sketch: at(9, 4), entity: at(10) }];
    expect(lastPreview()).toEqual({ ...SURFACE_VALUES, profile: { mode: 'curves', picks }, axis: Z, preview: true });
    expect(lastGhost()).toEqual({ ...SURFACE_VALUES, axis: Z, profile: { filePath: FILE, line: 10 } });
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
    expect(lastPreview()).toEqual({ ...SURFACE_VALUES, profile: { mode: 'curves', picks }, axis: Z, preview: true });
    expect(lastGhost()).toEqual({
      ...SURFACE_VALUES, axis: Z,
      profile: { kind: 'edges', edges: [{ shapeId: 'box-solid', index: 4 }, { shapeId: 'box-solid', index: 6 }] },
    });
  });

  it('shows the server\'s refusal of edges that are not one argument, before Apply and on it', async () => {
    const SEVERAL = 'the profile must be one curve or one selection of edges — join several with a composite curve first';
    server.routes.set('api/apply-feature', () => ({ success: false, reason: SEVERAL }));
    const rig = mount();
    rig.service.enter();
    rig.surface();
    rig.arm('surface-profile-slot');
    rig.click(edge(0));
    rig.click(edge(9));
    await previewed();
    expect(rig.message()).toBe(SEVERAL);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe(SEVERAL);
    expect(rig.service.isActive).toBe(true);
  });

  it('grows the edges by a double-click\'s rim loop and a right-click group, only while the profile slot is armed', async () => {
    server.loop = () => ({ rim: true, members: [edge(4), edge(5), edge(6), edge(7)] });
    server.groups = [{ kind: 'tangent', label: 'Tangent Chain', members: [edge(1), edge(2)] }] as SelectionGroup[];
    const rig = mount();
    rig.service.enter();
    rig.surface();
    // The axis slot is armed: neither gesture is the profile's.
    await rig.service.handleDoubleClick('box-solid', edge(4).sub);
    rig.service.handleContextMenu('box-solid', edge(1).sub, 10, 10);
    expect(server.count('api/selection/expand-loop')).toBe(0);
    expect(server.count('api/selection/groups')).toBe(0);

    rig.arm('surface-profile-slot');
    // The edges join the sketch that came over from Solid.
    await rig.service.handleDoubleClick('box-solid', edge(4).sub);
    expect(rig.chips('surface-profile-slot')).toHaveLength(5);
    rig.service.handleContextMenu('box-solid', edge(1).sub, 10, 10);
    await vi.advanceTimersByTimeAsync(0);
    const items = [...rig.container.querySelectorAll<HTMLButtonElement>('#fluidcad-revolve-profile-menu button')];
    expect(items.map(item => item.textContent)).toEqual(['Tangent Chain (2)']);
    items[0].click();
    expect(rig.chips('surface-profile-slot')).toHaveLength(7);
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

describe('Revolve — the axis and the profile, apart', () => {
  it('lands an edge click in the axis while the axis slot is armed, and in the profile while the profile slot is', async () => {
    const rig = mount();
    rig.service.enter();
    rig.surface();
    expect(rig.armed('axis-slot')).toBe(true);
    expect(rig.channels.pickFilter).toBe('edge');
    expect(rig.channels.pickAxes).toBe(true);

    rig.click(edge(1));
    expect(rig.chips('axis-slot')).toEqual(['Edge · Extrude 1']);
    expect(rig.chips('surface-profile-slot')).toEqual(['Sketch 2']);

    rig.arm('surface-profile-slot');
    expect(rig.channels.pickFilter).toBe('edge');
    expect(rig.channels.pickAxes).toBe(false);
    rig.click(edge(4));
    expect(rig.chips('surface-profile-slot')).toEqual(['Sketch 2', 'Edge · Extrude 1']);
    expect(rig.chips('axis-slot')).toEqual(['Edge · Extrude 1']);
    // The axis edge clicked again is a curve of the profile now, not the axis taken off.
    rig.click(edge(1));
    expect(rig.chips('surface-profile-slot')).toEqual(['Sketch 2', 'Edge · Extrude 1', 'Edge · Extrude 1']);
    expect(rig.chips('axis-slot')).toEqual(['Edge · Extrude 1']);

    rig.arm('axis-slot');
    rig.click(edge(2));
    expect(rig.chips('surface-profile-slot')).toEqual(['Sketch 2', 'Edge · Extrude 1', 'Edge · Extrude 1']);
    await previewed();
    expect(lastPreview()).toMatchObject({
      axis: { kind: 'edge', entity: edge(2) },
      profile: { mode: 'curves', picks: [{ kind: 'statement', line: 9 }, { kind: 'edge', index: 4 }, { kind: 'edge', index: 1 }] },
    });
    expect(lastGhost()).toMatchObject({ axis: { kind: 'edge', shapeId: 'box-solid', index: 2 } });
  });

  it('gives the armed profile slot sketch wires under Solid and edges under Surface', () => {
    const rig = mount();
    rig.service.enter();
    rig.arm('profile-slot');
    expect(rig.channels.pickFilter).toBe('none');
    expect(rig.channels.pickSketchWires).toBe(true);
    rig.surface();
    expect(rig.armed('surface-profile-slot')).toBe(true);
    expect(rig.channels.pickFilter).toBe('edge');
    rig.solid();
    expect(rig.channels.pickFilter).toBe('none');
    rig.service.exit();
    expect(rig.channels.pickFilter).toBe('all');
  });
});

describe('Revolve — switching kinds', () => {
  it('keeps the sketch on show from one kind to the other, and the axis as picked in both', async () => {
    const rig = mount();
    rig.service.enter();
    rig.click(edge(1));
    rig.arm('profile-slot');
    rig.service.handleSketchPick('tail-wire');
    rig.surface();
    expect(rig.chips('surface-profile-slot')).toEqual(['Sketch 1']);
    expect(rig.chips('axis-slot')).toEqual(['Edge · Extrude 1']);
    await previewed();
    expect(lastPreview()).toMatchObject({ surface: true, profile: { mode: 'bound', line: 2 }, axis: { kind: 'edge', entity: edge(1) } });

    // The other sketch in its place: the first is clicked back off.
    rig.service.handleSketchPick('tail-wire');
    rig.service.handleSketchPick('arc-wire');
    rig.solid();
    expect(rig.chips('profile-slot')).toEqual(['Sketch 2']);
    await previewed();
    expect(lastPreview()).toMatchObject({ op: 'add', profile: { mode: 'active', line: 9 }, axis: { kind: 'edge', entity: edge(1) } });
    expect('surface' in lastPreview()).toBe(false);
  });

  it('parks a curve profile with Surface: Solid sends its sketch, never the curve', async () => {
    const rig = mount();
    rig.service.enter();
    rig.surfaceAlone();
    rig.service.handleTimelinePick(rowOf('br'));
    rig.solid();
    expect(rig.chips('profile-slot')).toEqual(['Sketch 2']);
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
    expect(lastPreview()).toEqual({ ...SURFACE_VALUES, profile: { mode: 'active', ...at(9, 4) }, axis: Z, preview: true });
    expect(lastGhost()).toEqual({ ...SURFACE_VALUES, profile: { filePath: FILE, line: 9 }, axis: Z });

    // Back on Solid the cut and its scope are as they were left; thin walls were unchecked.
    rig.solid();
    await previewed();
    expect(lastPreview()).toMatchObject({ op: 'remove', thin: null, scope: [at(5)] });
  });
});

describe('Revolve — what was selected before the tool was opened', () => {
  it('opens on Surface over a selected curve, in the Profile row with the axis armed next, previews it at once, and writes it', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount(scene(), [edge(0, 'br-wire')]);
    rig.service.enter();
    expect(rig.kind()).toBe('surface');
    expect(rig.chips('surface-profile-slot')).toEqual(['Bridge 1']);
    expect(rig.armed('axis-slot')).toBe(true);
    expect(rig.armed('surface-profile-slot')).toBe(false);
    expect(rig.highlights.at(-1)).toMatchObject({ wireIds: ['br-wire'] });
    await previewed();
    const profile = { mode: 'curves', picks: [{ kind: 'statement', ...at(7, 11) }] };
    expect(lastPreview()).toEqual({ ...SURFACE_VALUES, profile, axis: Z, preview: true });
    expect(lastGhost()).toEqual({ ...SURFACE_VALUES, profile: { filePath: FILE, line: 7 }, axis: Z });
    expectNone(lastGhost(), SOLID_FIELDS);

    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ ...SURFACE_VALUES, profile, axis: Z }]);
  });

  it('opens on Surface over several selected edges of a body, and an edge click then lands in the axis', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount(scene(), [edge(4), edge(6)]);
    rig.service.enter();
    expect(rig.kind()).toBe('surface');
    expect(rig.chips('surface-profile-slot')).toEqual(['Edge · Extrude 1', 'Edge · Extrude 1']);
    rig.click(edge(1));
    expect(rig.chips('axis-slot')).toEqual(['Edge · Extrude 1']);
    expect(rig.chips('surface-profile-slot')).toEqual(['Edge · Extrude 1', 'Edge · Extrude 1']);
    await previewed();
    const picks = [{ kind: 'edge', shapeId: 'box-solid', index: 4 }, { kind: 'edge', shapeId: 'box-solid', index: 6 }];
    expect(lastPreview()).toEqual({
      ...SURFACE_VALUES, profile: { mode: 'curves', picks }, axis: { kind: 'edge', entity: edge(1) }, preview: true,
    });
    expect(lastGhost()).toMatchObject({
      surface: true,
      profile: { kind: 'edges', edges: [{ shapeId: 'box-solid', index: 4 }, { shapeId: 'box-solid', index: 6 }] },
    });
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ ...SURFACE_VALUES, profile: { mode: 'curves', picks }, axis: { kind: 'edge', entity: edge(1) } }]);
  });

  it('opens as before over one edge of a body selected alone, which may be meant as the axis: Solid, nothing taken', async () => {
    const rig = mount(scene(), [edge(1)]);
    rig.service.enter();
    expect(rig.kind()).toBe('solid');
    expect(rig.chips('profile-slot')).toEqual(['Sketch 2']);
    expect(rig.chips('axis-slot')).not.toContain('Picked edge');
    expect(rig.armed('axis-slot')).toBe(true);
    await previewed();
    expect(lastPreview()).toMatchObject({ op: 'add', profile: { mode: 'active', line: 9 }, axis: Z });
    expect('surface' in lastPreview()).toBe(false);
  });

  it('opens on Surface over a curve and an edge selected together, both in the profile and the axis armed next', async () => {
    const rig = mount(scene(), [edge(0, 'br-wire'), edge(4)]);
    rig.service.enter();
    expect(rig.kind()).toBe('surface');
    expect(rig.chips('surface-profile-slot')).toEqual(['Bridge 1', 'Edge · Extrude 1']);
    await previewed();
    expect(lastPreview().profile).toEqual({
      mode: 'curves', picks: [{ kind: 'statement', ...at(7, 11) }, { kind: 'edge', shapeId: 'box-solid', index: 4 }],
    });
  });

  it('opens as usual, taking nothing, over a sketch\'s wire, a face, or a selection that is no profile of curves', () => {
    const vertex = { shapeId: 'box-solid', sub: { type: 'vertex' as const, index: 0 } };
    for (const seed of [[edge(0, 'tail-wire')], [face(2)], [edge(0, 'br-wire'), face(2)], [edge(4), edge(5), vertex]]) {
      const rig = mount(scene(), seed as SelectedEntity[]);
      rig.service.enter();
      expect(rig.kind(), JSON.stringify(seed)).toBe('solid');
      expect(rig.chips('profile-slot')).toEqual(['Sketch 2']);
      rig.surface();
      expect(rig.chips('surface-profile-slot')).toEqual(['Sketch 2']);
      rig.service.exit();
    }
  });

  it('opens a scene of curves alone on Solid with nothing selected, the axis armed: what the scene holds switches nothing', async () => {
    const rig = mount(rows(BRIDGE));
    expect(rig.service.toolbarButton).toBeDefined();
    rig.service.enter();
    expect(rig.service.isActive).toBe(true);
    expect(rig.kind()).toBe('solid');
    expect(rig.armed('axis-slot')).toBe(true);
    rig.surface();
    rig.arm('surface-profile-slot');
    rig.click(edge(0, 'br-wire'));
    await previewed();
    expect(lastPreview()).toMatchObject({ surface: true, profile: { mode: 'curves', picks: [{ kind: 'statement', line: 7 }] } });
    rig.service.update(rows(BRIDGE));
    expect(rig.service.isActive).toBe(true);
  });

  it('opens on Solid wherever a sketch or a body is there too', () => {
    for (const objects of [rows(BRIDGE, ...lastSketch()), rows(BRIDGE, BOX)]) {
      const rig = mount(objects);
      rig.service.enter();
      expect(rig.kind()).toBe('solid');
      rig.service.exit();
    }
  });
});

describe('Revolve — editing', () => {
  const TARGET = at(12, 13);
  /** The scene before the statement, with the statement's own row after it: what a rollback render carries. */
  const editScene = () => rows(...SKETCH, BOX, BRIDGE, ...lastSketch(), {
    id: 'edited', type: 'revolve', name: 'Revolve 1', ownShapes: [], sceneShapes: [], sourceLocation: TARGET,
  });
  /** The edited row's place in that scene, and the render that stops just before it. */
  const INDEX = 6;
  const BOUNDARY = { index: INDEX, type: 'revolve', line: 12, column: 13 };
  /** A parsed revolve statement; a surface's carries the flag and is a body of its own. */
  const parsed = (over: Record<string, unknown> = {}) => ({
    feature: 'revolve', op: 'new', angle: 180, symmetric: false, thin: null, axisText: "'z'", profileText: 'br',
    regions: [], scopeTexts: [], scopeRefs: [], ...over,
  });
  const SKIN = "revolve('z', 180, br).surface()";
  const AT_BRIDGE = { kind: 'sketch', ...at(7, 11) };
  const AT_SKETCH = { kind: 'sketch', ...at(2) };
  const sourcesOf = (profile: unknown) => ({ ok: true, feature: 'revolve', profile, axis: { kind: 'opaque' } });
  const EDIT = { feature: 'revolve', edit: TARGET };

  /** Open the dialog over a statement, at the scene before it. */
  async function openEdit(statement: Record<string, unknown>, expectedStatement: string, sources: unknown) {
    server.routes.set('api/feature/sources', () => sources);
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount(editScene());
    rig.service.enterEdit(TARGET, statement as never, { index: INDEX, type: 'revolve', expectedStatement });
    rig.service.handleSceneRendered(editScene(), INDEX - 1, true);
    await vi.advanceTimersByTimeAsync(0);
    return rig;
  }

  it('reopens a surface on Surface with its angle, symmetric and axis, its profile kept and lit', async () => {
    const rig = await openEdit(parsed({ surface: true, symmetric: true }), "revolve('z', 180, br).symmetric().surface()", sourcesOf(AT_BRIDGE));
    expect(rig.role('title').textContent).toBe('Edit revolve');
    expect(rig.kind()).toBe('surface');
    expect(rig.shows('tabs')).toBe(false);
    expect(rig.chips('surface-profile-slot')).toEqual(['Bridge 1']);
    expect(rig.role<HTMLInputElement>('angle').value).toBe('180');
    expect(rig.role<HTMLInputElement>('symmetric').checked).toBe(true);
    expect(server.bodies('api/feature/sources').at(-1)).toEqual({ before: BOUNDARY });
    expect(rig.highlights.at(-1)).toMatchObject({ wireIds: ['br-wire'] });

    // The kept profile previews as the statement the engine resolved it to.
    await previewed();
    expect(lastGhost()).toMatchObject({ surface: true, angle: 180, symmetric: true, profile: { filePath: FILE, line: 7 }, axis: Z });
    expectNone(lastGhost(), SOLID_FIELDS);
  });

  it('opens on the statement\'s own kind and profile, whatever was selected before', async () => {
    server.routes.set('api/feature/sources', () => sourcesOf(AT_SKETCH));
    const rig = mount(editScene(), [edge(0, 'br-wire')]);
    rig.service.enterEdit(TARGET, parsed({ op: 'add', profileText: 's' }) as never, {
      index: INDEX, type: 'revolve', expectedStatement: "revolve('z', 180, s)",
    });
    rig.service.handleSceneRendered(editScene(), INDEX - 1, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.kind()).toBe('solid');
    expect(rig.role('surface-profile-slot').textContent).not.toContain('Bridge 1');
    expect(rig.role('profile-slot').textContent).toContain('s');
  });

  it('sends an edit of the angle alone with the profile kept, and nothing a surface refuses', async () => {
    const rig = await openEdit(parsed({ surface: true }), SKIN, sourcesOf(AT_BRIDGE));
    rig.type('angle', '90');
    await previewed();
    // A world axis reads as its own choice, never as kept: it is written as it was.
    const expected = { ...EDIT, expectedStatement: SKIN, ...SURFACE_VALUES, angle: 90, axis: Z, profile: { mode: 'keep' } };
    expect(lastPreview()).toEqual({ ...expected, preview: true });
    expect('before' in lastPreview()).toBe(false);
    expectNone(lastPreview(), SOLID_FIELDS);

    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([expected]);
    expect(rig.service.isActive).toBe(false);
  });

  it('keeps an axis written as a statement\'s variable, and previews it as that statement', async () => {
    server.routes.set('api/feature/sources', () => ({ ok: true, feature: 'revolve', profile: AT_BRIDGE, axis: { kind: 'sketch', ...at(4) } }));
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount(editScene());
    rig.service.enterEdit(TARGET, parsed({ surface: true, axisText: 'ax' }) as never,
      { index: INDEX, type: 'revolve', expectedStatement: 'revolve(ax, 180, br).surface()' });
    rig.service.handleSceneRendered(editScene(), INDEX - 1, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.chips('axis-slot')).toEqual(['ax']);
    rig.type('angle', '45');
    await previewed();
    expect(lastPreview()).toMatchObject({ angle: 45, surface: true, profile: { mode: 'keep' } });
    expect('axis' in lastPreview()).toBe(false);
    expect(lastGhost()).toMatchObject({ axis: { kind: 'axis', filePath: FILE, line: 4 }, profile: { filePath: FILE, line: 7 } });
  });

  it('re-picks the profile — a pick joins what the statement has, a click on it takes it off, edges against the scene before — and the axis as an edge', async () => {
    const rig = await openEdit(parsed({ surface: true, profileText: 's' }), "revolve('z', 180, s).surface()", sourcesOf(AT_SKETCH));
    const kept = { kind: 'statement', ...at(2) };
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

    // The axis re-picked as an edge beside a kept profile resolves against the same scene.
    rig.service.exit();
    const again = await openEdit(parsed({ surface: true }), SKIN, sourcesOf(AT_BRIDGE));
    again.click(edge(1));
    await previewed();
    expect(lastPreview()).toMatchObject({ before: BOUNDARY, axis: { kind: 'edge', entity: edge(1) }, profile: { mode: 'keep' } });
  });

  it('starts from the edges a kept selection resolved to, and previews them', async () => {
    const rig = await openEdit(
      parsed({ surface: true, profileText: 'e.endEdges(1, 3)' }), "revolve('z', 180, e.endEdges(1, 3)).surface()",
      sourcesOf({ kind: 'entities', entities: [edge(1), edge(3)] }),
    );
    expect(rig.chips('surface-profile-slot')).toEqual(['2 edges · Extrude 1']);
    expect(rig.highlights.at(-1)).toMatchObject({ entities: [edge(1), edge(3)] });
    await previewed();
    expect(lastGhost().profile).toEqual({
      kind: 'edges', edges: [{ shapeId: 'box-solid', index: 1 }, { shapeId: 'box-solid', index: 3 }],
    });
    expect(lastPreview().profile).toEqual({ mode: 'keep' });
  });

  it('turns a surface on a closed sketch back into a solid: the flag goes, the operation row is on Add', async () => {
    const rig = await openEdit(parsed({ surface: true, profileText: 's' }), "revolve('z', 180, s).surface()", sourcesOf(AT_SKETCH));
    rig.solid();
    expect(rig.message()).toBe('');
    expect(rig.shows('tabs')).toBe(true);
    expect(rig.chips('profile-slot')).toEqual(['Sketch 1']);
    expect(rig.tab('tabs', 'Add').className).toContain('btn-primary');
    await previewed();
    expect(lastPreview()).toMatchObject({ ...EDIT, op: 'add', angle: 180, scope: [], regions: [] });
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
      expect(lastPreview()).toMatchObject({ profile: { mode: 'bound', line: 2 } });
      expect('surface' in lastPreview()).toBe(false);
      rig.service.exit();
    }
  });

  it('turns a solid into a surface, dropping its regions, scope, operation and thin walls from what is sent', async () => {
    const statement = "revolve('z', 180, s).region('r1').thin(2).remove().scope(e)";
    const rig = await openEdit(
      parsed({ op: 'remove', thin: [2], profileText: 's', regions: ['r1'], scopeTexts: ['e'], scopeRefs: [null] }),
      statement, sourcesOf(AT_SKETCH),
    );
    expect(rig.kind()).toBe('solid');
    await previewed();
    expect(lastPreview()).toMatchObject({ op: 'remove', thin: [2], regions: [{ name: 'r1' }] });

    rig.surface();
    await previewed();
    expect(lastPreview()).toEqual({
      ...EDIT, expectedStatement: statement, ...SURFACE_VALUES, angle: 180, axis: Z, profile: { mode: 'keep' }, preview: true,
    });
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
    expect(rig.message()).toBe('The code changed — the re-picked edges were reset.');
  });
});
