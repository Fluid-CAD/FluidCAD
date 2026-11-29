// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import type { SelectionGroup } from '../src/api';
import type { ExtrudeFeatureService as ExtrudeFeatureServiceType } from '../src/interactive/create-feature/extrude-service';
import {
  CURVE_PROFILE_KEPT, FACE_PROFILE_KEPT, OPEN_CUT_HINT, OPEN_PROFILE_HINT, SURFACE_PROFILE_EMPTY,
} from '../src/interactive/create-feature/surface-profile-picker';
import { Navbar } from '../src/ui/navbar';
import type { SceneObjectRender, SubSelection } from '../src/types';
import type { SelectedEntity, Viewer } from '../src/viewer';
import { FakeSelectionServer } from './fixtures/fake-selection-server';

// The Extrude dialog as it makes a surface, `extrude(…).surface()`: the
// Solid / Surface tabs, the profile of a surface — a sketch, a curve object
// or edges of a body — and what the dialog sends for a create, an edit and
// the preview under each kind. A surface's requests carry the flag, the
// distances and the profile, and none of what a surface refuses: no
// operation but new, no thin walls, draft or drill, and no `regions`,
// `scope` or `toFace` field at all. An open sketch is a profile under both
// kinds: Solid says why nothing can be filled, with the Surface tab as the
// way out. Switching kinds sends only what the kind on show holds.
//
// The server is a stubbed network (FakeSelectionServer), asserted on the
// bodies it receives. The service is imported under a module id of its own,
// over the real api: the suite shares one module cache (vitest.config.ts:
// isolate false), in which extrude-face-profile.test.ts binds the plain id
// to its api mock, and the registered mock of an earlier file outlives it.

vi.mock('../src/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api')>()),
}));

let ExtrudeFeatureService: typeof ExtrudeFeatureServiceType;

beforeAll(async () => {
  ({ ExtrudeFeatureService } = await import('../src/interactive/create-feature/extrude-service?surface-dialog') as
    { ExtrudeFeatureService: typeof ExtrudeFeatureServiceType });
});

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
/** An edge of a body by its viewport address; its `sub` is the edge variant itself, so it passes where a click's sub-shape is asked for. */
const edge = (index: number, shapeId = 'box-solid') => ({ shapeId, sub: { type: 'edge' as const, index } });
const face = (index: number, shapeId = 'box-solid') => ({ shapeId, sub: { type: 'face' as const, index } });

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
const SHEET: Row = {
  id: 'wing', type: 'load', name: 'Load 1', ownShapes: [], sourceLocation: at(8),
  sceneShapes: [{ shapeId: 'wing-surface', shapeType: 'surface', meshes: MESH }],
};
/** The last statement of the file: an open polyline, drawn — or, `empty`, with nothing in it yet. */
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

/** A viewer that records the highlight and the pick channels; every other call is a no-op. */
function stubViewer() {
  const highlights: { entities: SelectedEntity[]; wireIds: string[]; shapeIds: string[] }[] = [];
  const base: Record<string, unknown> = {
    pickFilter: 'all',
    pickSketchWires: false,
    pickProfileWires: false,
    sceneIsEmpty: false,
    missedSketchRender: false,
    isRegionPicking: false,
    sceneContext: { scene: new Scene(), camera: new PerspectiveCamera(), requestRender: () => {} },
    highlightEntities: (entities: SelectedEntity[], wireIds: string[] = [], shapeIds: string[] = []) =>
      highlights.push({ entities, wireIds, shapeIds }),
    clearHighlight: () => highlights.push({ entities: [], wireIds: [], shapeIds: [] }),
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

function mount(objects: SceneObjectRender[] = scene(), seed: SelectedEntity[] = []) {
  document.body.innerHTML = '';
  const container = document.createElement('div');
  document.body.appendChild(container);
  const { viewer, highlights, channels } = stubViewer();
  const service = new ExtrudeFeatureService(container, viewer, new Navbar(container), { onEnter: () => ({ seed }) });
  services.push(service);
  service.update(objects);

  const panel = () => document.getElementById('fluidcad-extrude-panel')!;
  const role = <T extends HTMLElement = HTMLElement>(name: string) => panel().querySelector<T>(`[data-role="${name}"]`)!;
  const tab = (host: string, label: string) =>
    [...role(host).querySelectorAll('button')].find(b => b.textContent?.trim() === label)!;
  const shows = (name: string) => {
    for (let el: HTMLElement | null = role(name); el && el !== panel(); el = el.parentElement) {
      if (el.classList.contains('hidden') || el.style.display === 'none') {
        return false;
      }
    }
    return true;
  };
  const chips = (slot: string) =>
    [...role(slot).querySelectorAll<HTMLElement>('span.truncate[title]')].map(el => el.textContent);
  const type = (name: string, value: string) => {
    const input = role<HTMLInputElement>(name);
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };
  const check = (name: string, checked: boolean) => {
    const input = role<HTMLInputElement>(name);
    input.checked = checked;
    input.dispatchEvent(new Event('change'));
  };
  const setDirection = (value: string) => {
    const select = role<HTMLSelectElement>('direction');
    select.value = value;
    select.dispatchEvent(new Event('change'));
  };
  return {
    service, viewer, highlights, channels, container, panel, role, tab, shows, chips, type, check, setDirection,
    surface: () => tab('kind-tabs', 'Surface').click(),
    /** Surface with the sketch that came over from Solid taken back off: the profile slot holds nothing. */
    surfaceAlone: () => {
      tab('kind-tabs', 'Surface').click();
      role('surface-profile-slot').querySelector<HTMLButtonElement>('button[title="Remove this selection"]')?.click();
    },
    solid: () => tab('kind-tabs', 'Solid').click(),
    message: () => role('message').textContent,
    statement: () => role('preview').textContent,
    click: (entity: { shapeId: string; sub: SubSelection }) => service.handleClick(entity.shapeId, entity.sub),
    apply: () => role<HTMLButtonElement>('apply').click(),
    /** Let the debounced statement preview and the ghost chained onto it run. */
    previewed: () => vi.advanceTimersByTimeAsync(300),
  };
}

/** The bodies sent to a route, without the fields the page adds (the active part, the value scope). */
const sent = (route: string) => server.bodies(route).map(({ activePart: _p, valueScope: _s, ...body }) => body);
const applies = () => sent('api/apply-feature').filter(body => !body.preview);
const lastPreview = () => sent('api/apply-feature').filter(body => body.preview).at(-1)!;
const lastGhost = () => sent('api/feature-ghost').at(-1)!;

/** The ghost route's answers. */
const SURFACE_BODY = { success: true, solids: [{ kind: 'surface', meshes: [] }] };
const OPEN = 'extrude: the profile is open, so it encloses nothing to fill.';
/** A refusal the server marks as one to show. */
const marked = (reason: string) => ({ success: false, reason, surface: true });

/** What a surface's values come to on both wires, at the dialog's default distance. */
const SURFACE_VALUES = {
  feature: 'extrude', op: 'new', distance: 25, distance2: null, symmetric: false, draft: null, endOffset: null,
  drill: true, thin: null, surface: true,
};
/** The fields only a solid's request carries: a surface's has none of them, not even empty. */
const SOLID_FIELDS = ['regions', 'regionSketch', 'scope', 'toFace'];
const expectNoSolidFields = (body: Record<string, unknown>) => {
  for (const field of SOLID_FIELDS) {
    expect(field in body, field).toBe(false);
  }
};

describe('Extrude — Solid and Surface', () => {
  it('opens on Solid with the last sketch, and sends a solid as before: no surface field anywhere', async () => {
    server.routes.set('api/feature-ghost', () => ({ success: true, solids: [] }));
    const rig = mount();
    rig.service.enter();
    expect(rig.tab('kind-tabs', 'Solid').className).toContain('btn-primary');
    expect(rig.shows('profile-slot')).toBe(true);
    expect(rig.shows('surface-profile-slot')).toBe(false);
    expect(rig.service.isProfileFacePicking).toBe(true);
    expect(rig.service.isCurveProfilePicking).toBe(false);
    await rig.previewed();

    expect(lastPreview()).toMatchObject({ feature: 'extrude', op: 'add', distance: 25, profile: { mode: 'active', line: 9 } });
    expect('surface' in lastPreview()).toBe(false);
    expect(lastGhost()).toMatchObject({ feature: 'extrude', op: 'add', profile: { filePath: FILE, line: 9 } });
    expect('surface' in lastGhost()).toBe(false);
  });

  it('says of an open sketch under Solid why nothing can be filled, with the Surface tab as the way out', async () => {
    server.routes.set('api/feature-ghost', (body) => body.surface ? SURFACE_BODY : marked(OPEN));
    const rig = mount();
    rig.service.enter();
    // The open sketch is the profile, selected like any other.
    expect(rig.chips('profile-slot')).toEqual(['Last Sketch']);
    await rig.previewed();
    expect(rig.message()).toBe(`${OPEN} ${OPEN_PROFILE_HINT}`);
    expect(rig.message()).toContain('choose Surface');
    // The statement still shows: the profile is the user's to close.
    expect(rig.statement()).toBe('extrude(…)');

    // Surface: the same sketch is its profile, nothing is flagged, and the surface previews.
    rig.surface();
    expect(rig.message()).toBe('');
    expect(rig.chips('surface-profile-slot')).toEqual(['Last Sketch']);
    await rig.previewed();
    expect(rig.message()).toBe('');
    expect(lastGhost()).toEqual({ ...SURFACE_VALUES, profile: { filePath: FILE, line: 9 } });
    expectNoSolidFields(lastGhost());
  });

  it('offers a cut of an open profile thin walls, not a surface, and stays quiet about a refusal the server does not mark', async () => {
    const CUT = 'cut: the profile is open, so it encloses nothing to cut with.';
    let answer: unknown = marked(CUT);
    server.routes.set('api/feature-ghost', () => answer);
    const rig = mount();
    rig.service.enter();
    rig.tab('tabs', 'Remove').click();
    await rig.previewed();
    expect(rig.message()).toBe(`${CUT} ${OPEN_CUT_HINT}`);

    answer = { success: false, reason: 'That sketch is not in the rendered scene.' };
    rig.tab('tabs', 'Add').click();
    expect(rig.message()).toBe('');
    await rig.previewed();
    expect(rig.message()).toBe('');
  });

  it('writes a surface from the last sketch: the flag, the distance and the profile, and nothing a surface refuses', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount();
    rig.service.enter();
    rig.surface();
    expect(rig.service.isCurveProfilePicking).toBe(true);
    expect(rig.service.isProfileFacePicking).toBe(false);
    // The profile slot picks edges, as a curve row does.
    expect(rig.channels.pickFilter).toBe('edge');
    await rig.previewed();
    expect(lastPreview()).toEqual({
      ...SURFACE_VALUES, profile: { mode: 'active', ...at(9, 4) }, preview: true,
    });
    expectNoSolidFields(lastPreview());

    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ ...SURFACE_VALUES, profile: { mode: 'active', ...at(9, 4) } }]);
    expect(rig.service.isActive).toBe(false);
  });

  it('carries symmetric, two distances, a negative distance and the end offset to all three requests', async () => {
    const rig = mount();
    rig.service.enter();
    rig.surface();
    rig.setDirection('symmetric');
    rig.type('distance', '-30');
    rig.type('end-offset', '2');
    await rig.previewed();
    const symmetric = { distance: -30, distance2: null, symmetric: true, endOffset: 2, surface: true, op: 'new' };
    expect(lastPreview()).toMatchObject(symmetric);
    expect(lastGhost()).toMatchObject(symmetric);

    rig.setDirection('two');
    rig.type('distance', '10');
    rig.type('distance2', '5');
    await rig.previewed();
    expect(lastPreview()).toMatchObject({ distance: 10, distance2: 5, symmetric: false, surface: true });
    expect(lastGhost()).toMatchObject({ distance: 10, distance2: 5, symmetric: false, surface: true });
  });

  it('refuses an empty sketch on Apply under Surface as under Solid, and previews no surface of it', async () => {
    const rig = mount(rows(...SKETCH, BOX, ...lastSketch(true)));
    rig.service.enter();
    rig.surface();
    await rig.previewed();
    expect(lastPreview()).toMatchObject({ surface: true, profile: { mode: 'active', line: 9 } });
    expect(server.count('api/feature-ghost')).toBe(0);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe('Draw a profile in the sketch first.');
    expect(applies()).toEqual([]);
  });
});

describe('Extrude — the profile of a surface', () => {
  it('takes a curve object by one of its edges, whole, and sends it as one curve pick', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount();
    rig.service.enter();
    rig.surfaceAlone();
    rig.click(edge(0, 'br-wire'));
    expect(rig.chips('surface-profile-slot')).toEqual(['Bridge 1']);
    expect(rig.highlights.at(-1)).toMatchObject({ wireIds: ['br-wire'] });
    await rig.previewed();
    expect(lastPreview()).toEqual({
      ...SURFACE_VALUES, profile: { mode: 'curves', picks: [{ kind: 'statement', ...at(7, 11) }] }, preview: true,
    });
    expect(lastGhost()).toEqual({ ...SURFACE_VALUES, profile: { filePath: FILE, line: 7 } });
  });

  it('takes a sketch by its wire, bound by its statement, and a curve by its timeline row beside it', async () => {
    const rig = mount();
    rig.service.enter();
    rig.surfaceAlone();
    expect(rig.service.handleSketchPick('tail-wire')).toBe(true);
    expect(rig.chips('surface-profile-slot')).toEqual(['Sketch']);
    await rig.previewed();
    expect(lastPreview().profile).toEqual({ mode: 'bound', ...at(2) });

    expect(rig.service.handleTimelinePick(rowOf('br'))).toBe(true);
    expect(rig.chips('surface-profile-slot')).toEqual(['Sketch', 'Bridge 1']);
    // A solid's row is no curve: the timeline keeps its own click.
    expect(rig.service.handleTimelinePick(rowOf('box'))).toBe(false);
    expect(rig.chips('surface-profile-slot')).toEqual(['Sketch', 'Bridge 1']);
  });

  it('picks single edges of a sketch through the link under the profile: sent by sketch and statement, previewed by line', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount();
    rig.service.enter();
    rig.surface();
    expect(rig.chips('surface-profile-slot')).toEqual(['Last Sketch']);
    const link = rig.role('surface-profile-slot').querySelector<HTMLButtonElement>('[data-role="sketch-edges-link"]')!;
    expect(link.textContent).toBe('Pick sketch edges');
    link.click();
    expect(link.textContent).toBe('Done');

    // An edge of the sketch held whole takes that sketch's place; an edge of another sketch joins it.
    expect(rig.service.handleSketchPick('arc-wire')).toBe(true);
    expect(rig.chips('surface-profile-slot')).toEqual(['Arc · Last Sketch']);
    expect(rig.service.handleSketchPick('tail-wire')).toBe(true);
    expect(rig.chips('surface-profile-slot')).toEqual(['Arc · Last Sketch', 'Line · Sketch']);
    expect(rig.highlights.at(-1)).toMatchObject({ wireIds: ['arc-wire', 'tail-wire'] });
    await rig.previewed();
    const picks = [
      { kind: 'sketch-entity', sketch: at(9, 4), entity: at(10) },
      { kind: 'sketch-entity', sketch: at(2), entity: at(3) },
    ];
    expect(lastPreview()).toEqual({ ...SURFACE_VALUES, profile: { mode: 'curves', picks }, preview: true });
    expectNoSolidFields(lastPreview());
    expect(lastGhost()).toEqual({
      ...SURFACE_VALUES,
      profile: { kind: 'curves', statements: [{ filePath: FILE, line: 10 }, { filePath: FILE, line: 3 }], edges: [] },
    });

    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ ...SURFACE_VALUES, profile: { mode: 'curves', picks } }]);
  });

  it('joins a curve and edges to the sketch that came over from Solid, and sends them all as one profile', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount();
    rig.service.enter();
    rig.surface();
    rig.click(edge(0, 'br-wire'));
    rig.click(edge(4));
    expect(rig.chips('surface-profile-slot')).toEqual(['Last Sketch', 'Bridge 1', 'Picked edge']);
    expect(rig.highlights.at(-1)).toMatchObject({ entities: [edge(4)], wireIds: expect.arrayContaining(['br-wire', 'arc-wire']) });
    await rig.previewed();
    const picks = [
      { kind: 'statement', ...at(9, 4) }, { kind: 'statement', ...at(7, 11) }, { kind: 'edge', shapeId: 'box-solid', index: 4 },
    ];
    expect(lastPreview()).toEqual({ ...SURFACE_VALUES, profile: { mode: 'curves', picks }, preview: true });
    expectNoSolidFields(lastPreview());
    expect(lastGhost()).toEqual({
      ...SURFACE_VALUES,
      profile: {
        kind: 'curves',
        statements: [{ filePath: FILE, line: 9 }, { filePath: FILE, line: 7 }],
        edges: [{ shapeId: 'box-solid', index: 4 }],
      },
    });

    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ ...SURFACE_VALUES, profile: { mode: 'curves', picks } }]);
  });

  it('takes edges of a body as themselves, together, and a face not at all', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount();
    rig.service.enter();
    rig.surfaceAlone();
    rig.click(face(2));
    expect(rig.chips('surface-profile-slot')).toEqual([]);
    rig.click(edge(4));
    rig.click(edge(6));
    expect(rig.chips('surface-profile-slot')).toEqual(['Picked edge', 'Picked edge']);
    expect(rig.highlights.at(-1)).toMatchObject({ entities: [edge(4), edge(6)] });
    await rig.previewed();
    const picks = [{ kind: 'edge', shapeId: 'box-solid', index: 4 }, { kind: 'edge', shapeId: 'box-solid', index: 6 }];
    expect(lastPreview()).toEqual({ ...SURFACE_VALUES, profile: { mode: 'curves', picks }, preview: true });
    expect(lastGhost()).toEqual({
      ...SURFACE_VALUES,
      profile: { kind: 'edges', edges: [{ shapeId: 'box-solid', index: 4 }, { shapeId: 'box-solid', index: 6 }] },
    });
  });

  it('shows the server\'s refusal of the picks, before Apply and on it', async () => {
    const SEVERAL = 'the profile picks come from different files';
    server.routes.set('api/apply-feature', () => ({ success: false, reason: SEVERAL }));
    const rig = mount();
    rig.service.enter();
    rig.surface();
    rig.click(edge(0));
    rig.click(edge(9));
    await rig.previewed();
    expect(rig.message()).toBe(SEVERAL);
    // The picks changed: the message goes until the server answers again.
    rig.click(edge(9));
    expect(rig.message()).toBe('');
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe(SEVERAL);
    expect(rig.service.isActive).toBe(true);
  });

  it('grows the edges by a double-click\'s rim loop and by a right-click group', async () => {
    server.loop = () => ({ rim: true, members: [edge(4), edge(5), edge(6), edge(7)] });
    server.groups = [{ kind: 'tangent', label: 'Tangent Chain', members: [edge(1), edge(2)] }] as SelectionGroup[];
    const rig = mount();
    rig.service.enter();
    rig.surfaceAlone();
    await rig.service.handleDoubleClick('box-solid', edge(4).sub);
    expect(rig.chips('surface-profile-slot')).toHaveLength(4);

    rig.service.handleContextMenu('box-solid', edge(1).sub, 10, 10);
    await vi.advanceTimersByTimeAsync(0);
    const items = [...rig.container.querySelectorAll<HTMLButtonElement>('#fluidcad-extrude-profile-menu button')];
    expect(items.map(item => item.textContent)).toEqual(['Tangent Chain (2)']);
    items[0].click();
    expect(rig.chips('surface-profile-slot')).toHaveLength(6);

    // Under Solid neither gesture is the dialog's.
    rig.solid();
    server.requests.length = 0;
    await rig.service.handleDoubleClick('box-solid', edge(4).sub);
    rig.service.handleContextMenu('box-solid', edge(1).sub, 10, 10);
    expect(server.count('api/selection/expand-loop')).toBe(0);
    expect(server.count('api/selection/groups')).toBe(0);
  });

  it('blocks Apply with nothing picked, and drops picked edges with the render that re-minted them', async () => {
    const rig = mount();
    rig.service.enter();
    rig.surfaceAlone();
    rig.click(edge(4));
    rig.service.update(scene());
    expect(rig.chips('surface-profile-slot')).toEqual([]);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe(SURFACE_PROFILE_EMPTY);
    expect(applies()).toEqual([]);
  });
});

describe('Extrude — switching kinds', () => {
  it('keeps the sketch on show from one kind to the other', async () => {
    const rig = mount();
    rig.service.enter();
    rig.service.handleSketchPick('tail-wire');
    rig.surface();
    expect(rig.chips('surface-profile-slot')).toEqual(['Sketch']);
    await rig.previewed();
    expect(lastPreview()).toMatchObject({ surface: true, profile: { mode: 'bound', line: 2 } });

    // The other sketch in its place: the first is clicked back off.
    rig.service.handleSketchPick('tail-wire');
    rig.service.handleSketchPick('arc-wire');
    rig.solid();
    expect(rig.chips('profile-slot')).toEqual(['Last Sketch']);
    await rig.previewed();
    expect(lastPreview()).toMatchObject({ op: 'add', profile: { mode: 'active', line: 9 } });
    expect('surface' in lastPreview()).toBe(false);
  });

  it('parks a face profile with Solid: Surface asks for curves, and the face is there on the way back', async () => {
    const rig = mount();
    rig.service.enter();
    rig.click(face(3));
    expect(rig.chips('profile-slot')).toEqual(['Picked face']);

    rig.surface();
    expect(rig.shows('profile-slot')).toBe(false);
    expect(rig.chips('surface-profile-slot')).toEqual([]);
    await rig.previewed();
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe(SURFACE_PROFILE_EMPTY);
    expect(sent('api/apply-feature').some(body => body.surface && body.profile?.mode === 'face')).toBe(false);

    rig.solid();
    expect(rig.chips('profile-slot')).toEqual(['Picked face']);
    await rig.previewed();
    expect(lastPreview()).toMatchObject({ profile: { mode: 'face', entity: face(3) } });
    expect('surface' in lastPreview()).toBe(false);
  });

  it('parks a curve profile with Surface: Solid sends its sketch, never the curve', async () => {
    const rig = mount();
    rig.service.enter();
    rig.surfaceAlone();
    rig.click(edge(0, 'br-wire'));
    rig.solid();
    expect(rig.chips('profile-slot')).toEqual(['Last Sketch']);
    await rig.previewed();
    expect(lastPreview().profile).toEqual({ mode: 'active', ...at(9, 4) });
    expect(sent('api/apply-feature').some(body => !body.surface && body.profile?.mode === 'curves')).toBe(false);

    rig.surface();
    expect(rig.chips('surface-profile-slot')).toEqual(['Bridge 1']);
  });

  it('sends none of the operation, thin walls, the draft, drill holes or a scope a solid was set to', async () => {
    const rig = mount();
    rig.service.enter();
    rig.tab('tabs', 'Remove').click();
    rig.check('thin', true);
    rig.type('draft', '4');
    rig.check('drill', false);
    // A solid's timeline row is a scope target under Solid.
    expect(rig.service.handleTimelinePick(rowOf('box'))).toBe(true);
    await rig.previewed();
    expect(lastPreview()).toMatchObject({ op: 'remove', thin: [2], draft: 4, drill: false, scope: [at(5)] });

    rig.surface();
    expect(rig.shows('tabs')).toBe(false);
    expect(rig.shows('scope-slot')).toBe(false);
    await rig.previewed();
    expect(lastPreview()).toEqual({ ...SURFACE_VALUES, profile: { mode: 'active', ...at(9, 4) }, preview: true });
    expect(lastGhost()).toEqual({ ...SURFACE_VALUES, profile: { filePath: FILE, line: 9 } });

    // Back on Solid the cut, its draft, drill and scope are as they were left; thin walls were unchecked.
    rig.solid();
    await rig.previewed();
    expect(lastPreview()).toMatchObject({ op: 'remove', thin: null, draft: 4, drill: false, scope: [at(5)] });
  });

  it('sends a distance where a solid ran up to a face or cut through all', async () => {
    const rig = mount();
    rig.service.enter();
    rig.setDirection('to-face');
    rig.click(face(2));
    await rig.previewed();
    expect(lastPreview()).toMatchObject({ distance: null, toFace: face(2) });
    rig.surface();
    await rig.previewed();
    expect(lastPreview()).toMatchObject({ surface: true, distance: 25 });
    expectNoSolidFields(lastPreview());
    expectNoSolidFields(lastGhost());

    rig.solid();
    rig.setDirection('one');
    rig.tab('tabs', 'Remove').click();
    rig.check('through', true);
    await rig.previewed();
    expect(lastPreview()).toMatchObject({ op: 'remove', distance: null });
    rig.surface();
    await rig.previewed();
    expect(lastPreview()).toMatchObject({ op: 'new', surface: true, distance: 25 });
  });

  it('gives the viewport to faces under Solid and to edges under Surface', () => {
    const rig = mount();
    rig.service.enter();
    expect(rig.channels.pickFilter).toBe('all');
    rig.surface();
    expect(rig.channels.pickFilter).toBe('edge');
    rig.solid();
    expect(rig.channels.pickFilter).toBe('all');
    rig.service.exit();
    expect(rig.channels.pickFilter).toBe('all');
  });
});

describe('Extrude — what was selected before the tool was opened', () => {
  it('opens on Surface over a selected curve, in the Profile row and lit, previews it at once, and writes it', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount(scene(), [edge(0, 'br-wire')]);
    rig.service.enter();
    expect(rig.tab('kind-tabs', 'Surface').className).toContain('btn-primary');
    expect(rig.chips('surface-profile-slot')).toEqual(['Bridge 1']);
    // The profile slot keeps the viewport, as after a pick.
    expect(rig.service.isCurveProfilePicking).toBe(true);
    expect(rig.channels.pickFilter).toBe('edge');
    expect(rig.highlights.at(-1)).toMatchObject({ wireIds: ['br-wire'] });
    await rig.previewed();
    const profile = { mode: 'curves', picks: [{ kind: 'statement', ...at(7, 11) }] };
    expect(lastPreview()).toEqual({ ...SURFACE_VALUES, profile, preview: true });
    expect(lastGhost()).toEqual({ ...SURFACE_VALUES, profile: { filePath: FILE, line: 7 } });
    expectNoSolidFields(lastGhost());

    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ ...SURFACE_VALUES, profile }]);
  });

  it('opens on Surface over selected edges of a body, one or several, as themselves', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount(scene(), [edge(4), edge(6)]);
    rig.service.enter();
    expect(rig.tab('kind-tabs', 'Surface').className).toContain('btn-primary');
    expect(rig.chips('surface-profile-slot')).toEqual(['Picked edge', 'Picked edge']);
    expect(rig.highlights.at(-1)).toMatchObject({ entities: [edge(4), edge(6)] });
    await rig.previewed();
    const picks = [{ kind: 'edge', shapeId: 'box-solid', index: 4 }, { kind: 'edge', shapeId: 'box-solid', index: 6 }];
    expect(lastPreview()).toEqual({ ...SURFACE_VALUES, profile: { mode: 'curves', picks }, preview: true });
    expect(lastGhost()).toEqual({
      ...SURFACE_VALUES,
      profile: { kind: 'edges', edges: [{ shapeId: 'box-solid', index: 4 }, { shapeId: 'box-solid', index: 6 }] },
    });
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ ...SURFACE_VALUES, profile: { mode: 'curves', picks } }]);

    // One edge alone is a profile too: an extrude has no other slot an edge is for.
    const one = mount(scene(), [edge(4)]);
    one.service.enter();
    expect(one.tab('kind-tabs', 'Surface').className).toContain('btn-primary');
    expect(one.chips('surface-profile-slot')).toEqual(['Picked edge']);
  });

  it('opens on Solid with a selected face as its profile, as before', async () => {
    const rig = mount(scene(), [face(2)]);
    rig.service.enter();
    expect(rig.tab('kind-tabs', 'Solid').className).toContain('btn-primary');
    expect(rig.role('profile-slot').textContent).toContain('Picked face');
    await rig.previewed();
    expect(lastPreview()).toMatchObject({ op: 'add', profile: { mode: 'face', entity: face(2) } });
    expect('surface' in lastPreview()).toBe(false);
  });

  it('opens on Surface over a curve and edges selected together, both in the profile', async () => {
    const rig = mount(scene(), [edge(0, 'br-wire'), edge(4)]);
    rig.service.enter();
    expect(rig.tab('kind-tabs', 'Surface').className).toContain('btn-primary');
    expect(rig.chips('surface-profile-slot')).toEqual(['Bridge 1', 'Picked edge']);
    await rig.previewed();
    expect(lastPreview().profile).toEqual({
      mode: 'curves', picks: [{ kind: 'statement', ...at(7, 11) }, { kind: 'edge', shapeId: 'box-solid', index: 4 }],
    });
  });

  it('opens as usual, taking nothing, over a sketch\'s wire or a selection that is no profile of curves', () => {
    const vertex = { shapeId: 'box-solid', sub: { type: 'vertex' as const, index: 0 } };
    for (const seed of [[edge(0, 'tail-wire')], [edge(0, 'br-wire'), face(2)], [edge(4), vertex]]) {
      const rig = mount(scene(), seed as SelectedEntity[]);
      rig.service.enter();
      expect(rig.tab('kind-tabs', 'Solid').className, JSON.stringify(seed)).toContain('btn-primary');
      expect(rig.chips('profile-slot')).toEqual(['Last Sketch']);
      expect(rig.role('profile-slot').textContent).not.toContain('Picked face');
      rig.surface();
      expect(rig.chips('surface-profile-slot')).toEqual(['Last Sketch']);
      rig.service.exit();
    }
  });

  it('opens a scene of curves alone on Solid with nothing selected: what the scene holds switches nothing', async () => {
    const rig = mount(rows(BRIDGE));
    rig.service.enter();
    expect(rig.service.isActive).toBe(true);
    expect(rig.tab('kind-tabs', 'Solid').className).toContain('btn-primary');
    expect(rig.shows('profile-slot')).toBe(true);
    expect(rig.shows('surface-profile-slot')).toBe(false);
    // The curve is two gestures away: the Surface tab, then the curve.
    rig.surface();
    expect(rig.role('surface-profile-slot').textContent).toContain('Pick a sketch, a curve, or edges of a body');
    rig.click(edge(0, 'br-wire'));
    await rig.previewed();
    expect(lastPreview()).toMatchObject({ surface: true, profile: { mode: 'curves', picks: [{ kind: 'statement', line: 7 }] } });
    // The scene re-rendered: the tool stays offered.
    rig.service.update(rows(BRIDGE));
    expect(rig.service.isActive).toBe(true);
  });

  it('opens on Solid wherever a sketch or a body is there too, and stays offered over a surface alone', () => {
    for (const objects of [rows(BRIDGE, ...lastSketch()), rows(BRIDGE, BOX), rows(BRIDGE, SHEET), rows(SHEET)]) {
      const rig = mount(objects);
      rig.service.enter();
      expect(rig.service.isActive).toBe(true);
      expect(rig.tab('kind-tabs', 'Solid').className).toContain('btn-primary');
      rig.service.update(objects);
      expect(rig.service.isActive).toBe(true);
      rig.service.exit();
    }
  });

  it('opens on Solid the next time, with nothing selected, after a selected curve opened it on Surface', () => {
    let seed: SelectedEntity[] = [edge(0, 'br-wire')];
    const container = document.body.appendChild(document.createElement('div'));
    const service = new ExtrudeFeatureService(container, stubViewer().viewer, new Navbar(container), { onEnter: () => ({ seed }) });
    services.push(service);
    service.update(rows(BRIDGE));
    service.enter();
    const kindTab = (label: string) =>
      [...container.querySelectorAll<HTMLButtonElement>('[data-role="kind-tabs"] button')].find(b => b.textContent?.trim() === label)!;
    expect(kindTab('Surface').className).toContain('btn-primary');
    service.exit();
    seed = [];
    service.enter();
    expect(kindTab('Solid').className).toContain('btn-primary');
  });
});

describe('Extrude — editing', () => {
  const TARGET = at(12, 13);
  /** The scene before the statement, with the statement's own row after it: what a rollback render carries. */
  const editScene = (type = 'extrude') => rows(...SKETCH, BOX, BRIDGE, ...lastSketch(), {
    id: 'edited', type, name: 'Extrude 2', ownShapes: [], sceneShapes: [], sourceLocation: TARGET,
  });
  /** The edited row's place in that scene, and the render that stops just before it. */
  const INDEX = 6;
  const BOUNDARY = { index: INDEX, type: 'extrude', line: 12, column: 13 };
  /** A parsed extrude statement; a surface's carries the flag and is a body of its own. */
  const parsed = (over: Record<string, unknown> = {}) => ({
    feature: 'extrude', op: 'new', distance: 20, distance2: null, symmetric: false, draft: null, endOffset: null,
    drill: true, thin: null, profileText: 'br', toFaceText: null, toFaceKind: null, regions: [], scopeTexts: [], scopeRefs: [],
    ...over,
  });
  const SKIN = 'extrude(20, br).surface()';
  const sourcesOf = (profile: unknown) => ({ ok: true, feature: 'extrude', profile });
  const AT_BRIDGE = { kind: 'sketch', ...at(7, 11) };
  const AT_SKETCH = { kind: 'sketch', ...at(2) };

  /** Open the dialog over a statement, at the scene before it. */
  async function openEdit(statement: Record<string, unknown>, expectedStatement: string, sources: unknown, type = 'extrude') {
    server.routes.set('api/feature/sources', () => sources);
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount(editScene(type));
    rig.service.enterEdit(TARGET, statement as never, { index: INDEX, type, expectedStatement });
    rig.service.handleSceneRendered(editScene(type), INDEX - 1, true);
    await vi.advanceTimersByTimeAsync(0);
    return rig;
  }
  const EDIT = { feature: 'extrude', edit: TARGET };

  it('reopens a surface on Surface with its distances and end offset, its profile kept and lit', async () => {
    const rig = await openEdit(
      parsed({ surface: true, symmetric: true, endOffset: 1 }), 'extrude(20, br).symmetric().endOffset(1).surface()',
      sourcesOf(AT_BRIDGE),
    );
    expect(rig.role('title').textContent).toBe('Edit extrude');
    expect(rig.tab('kind-tabs', 'Surface').className).toContain('btn-primary');
    expect(rig.shows('tabs')).toBe(false);
    expect(rig.chips('surface-profile-slot')).toEqual(['Current: br']);
    expect(rig.role<HTMLSelectElement>('direction').value).toBe('symmetric');
    expect(rig.role<HTMLInputElement>('distance').value).toBe('20');
    expect(rig.role<HTMLInputElement>('end-offset').value).toBe('1');
    expect(server.bodies('api/feature/sources').at(-1)).toEqual({ before: BOUNDARY });
    expect(rig.highlights.at(-1)).toMatchObject({ wireIds: ['br-wire'] });

    // The kept profile previews as the statement the engine resolved it to.
    await rig.previewed();
    expect(lastGhost()).toMatchObject({ surface: true, symmetric: true, endOffset: 1, profile: { filePath: FILE, line: 7 } });
    expectNoSolidFields(lastGhost());
  });

  it('reopens two distances, and a profile written nowhere as the last sketch', async () => {
    const rig = await openEdit(
      parsed({ surface: true, distance: 10, distance2: 5, profileText: null }), 'extrude(10, 5).surface()', sourcesOf({ kind: 'sketch', ...at(9, 4) }),
    );
    expect(rig.role<HTMLSelectElement>('direction').value).toBe('two');
    expect(rig.role<HTMLInputElement>('distance2').value).toBe('5');
    expect(rig.chips('surface-profile-slot')).toEqual(['Current: the last sketch']);
  });

  it('opens on the statement\'s own kind and profile, whatever was selected before', async () => {
    server.routes.set('api/feature/sources', () => sourcesOf(AT_SKETCH));
    const rig = mount(editScene(), [edge(0, 'br-wire')]);
    rig.service.enterEdit(TARGET, parsed({ op: 'add', profileText: 's' }) as never, {
      index: INDEX, type: 'extrude', expectedStatement: 'extrude(20, s)',
    });
    rig.service.handleSceneRendered(editScene(), INDEX - 1, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.tab('kind-tabs', 'Solid').className).toContain('btn-primary');
    expect(rig.role('surface-profile-slot').textContent).not.toContain('Bridge 1');
  });

  it('sends an edit of the distance alone with the profile kept, and nothing a surface refuses', async () => {
    const rig = await openEdit(parsed({ surface: true }), SKIN, sourcesOf(AT_BRIDGE));
    rig.type('distance', '35');
    await rig.previewed();
    const expected = {
      ...EDIT, expectedStatement: SKIN, ...SURFACE_VALUES, feature: 'extrude', distance: 35, profile: { mode: 'keep' },
    };
    expect(lastPreview()).toEqual({ ...expected, preview: true });
    expect('before' in lastPreview()).toBe(false);
    expectNoSolidFields(lastPreview());

    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([expected]);
    expect(rig.service.isActive).toBe(false);
  });

  it('re-picks the profile: a pick joins what the statement has, a click on it takes it off, edges against the scene before the statement', async () => {
    const rig = await openEdit(parsed({ surface: true, profileText: 's' }), 'extrude(20, s).surface()', sourcesOf(AT_SKETCH));
    const kept = { kind: 'statement', ...at(2) };
    const bridge = { kind: 'statement', ...at(7, 11) };
    rig.click(edge(0, 'br-wire'));
    await rig.previewed();
    expect(lastPreview()).toMatchObject({ profile: { mode: 'curves', picks: [kept, bridge] } });
    expect('before' in lastPreview()).toBe(false);

    // The statement's own sketch, clicked, leaves the curve alone.
    rig.service.handleSketchPick('tail-wire');
    await rig.previewed();
    expect(lastPreview().profile).toEqual({ mode: 'curves', picks: [bridge] });

    rig.click(edge(4));
    await rig.previewed();
    expect(lastPreview()).toMatchObject({
      before: BOUNDARY, profile: { mode: 'curves', picks: [bridge, { kind: 'edge', shapeId: 'box-solid', index: 4 }] },
    });
    expect(lastGhost().profile).toEqual({
      kind: 'curves', statements: [{ filePath: FILE, line: 7 }], edges: [{ shapeId: 'box-solid', index: 4 }],
    });
  });

  it('starts from the edges a kept selection resolved to, and previews them', async () => {
    const rig = await openEdit(
      parsed({ surface: true, profileText: 'e.endEdges()' }), 'extrude(20, e.endEdges()).surface()',
      sourcesOf({ kind: 'entities', entities: [edge(1), edge(2)] }),
    );
    expect(rig.chips('surface-profile-slot')).toEqual(['Current: e.endEdges()']);
    expect(rig.highlights.at(-1)).toMatchObject({ entities: [edge(1), edge(2)] });
    await rig.previewed();
    expect(lastGhost().profile).toEqual({
      kind: 'edges', edges: [{ shapeId: 'box-solid', index: 1 }, { shapeId: 'box-solid', index: 2 }],
    });
    expect(lastPreview().profile).toEqual({ mode: 'keep' });

    // A click on one of them takes it off: the rest is the new profile.
    rig.click(edge(1));
    expect(rig.chips('surface-profile-slot')).toEqual(['Picked edge']);
    await rig.previewed();
    expect(lastPreview()).toMatchObject({
      before: BOUNDARY, profile: { mode: 'curves', picks: [{ kind: 'edge', shapeId: 'box-solid', index: 2 }] },
    });
  });

  it('turns a surface on a sketch back into a solid: the flag goes, the solid\'s options are sent', async () => {
    const rig = await openEdit(parsed({ surface: true, profileText: 's' }), 'extrude(20, s).surface()', sourcesOf(AT_SKETCH));
    rig.solid();
    expect(rig.message()).toBe('');
    expect(rig.shows('tabs')).toBe(true);
    expect(rig.chips('profile-slot')).toEqual(['Last Sketch: s']);
    // The statement named no operation: the row is on its default, Add.
    expect(rig.tab('tabs', 'Add').className).toContain('btn-primary');
    await rig.previewed();
    expect(lastPreview()).toMatchObject({ ...EDIT, op: 'add', distance: 20, scope: [], regions: [] });
    expect('surface' in lastPreview()).toBe(false);
    expect('profile' in lastPreview()).toBe(false);
  });

  it('refuses a solid from a kept curve or kept edges, at the switch and on Apply, until a sketch is picked', async () => {
    for (const source of [AT_BRIDGE, { kind: 'entities', entities: [edge(1), edge(2)] }]) {
      const rig = await openEdit(parsed({ surface: true }), SKIN, sourcesOf(source));
      rig.solid();
      expect(rig.message()).toBe(CURVE_PROFILE_KEPT);
      server.requests.length = 0;
      await rig.previewed();
      rig.apply();
      await vi.advanceTimersByTimeAsync(0);
      expect(rig.message()).toBe(CURVE_PROFILE_KEPT);
      expect(server.count('api/apply-feature')).toBe(0);

      // A sketch in its place is a profile a solid can fill.
      rig.service.handleSketchPick('tail-wire');
      expect(rig.message()).toBe('');
      await rig.previewed();
      expect(lastPreview()).toMatchObject({ profile: { mode: 'bound', line: 2 } });
      expect('surface' in lastPreview()).toBe(false);
      rig.service.exit();
    }
  });

  it('turns a solid into a surface, dropping its regions, scope and operation from what is sent', async () => {
    const rig = await openEdit(
      parsed({ op: 'add', thin: [2], draft: 3, drill: false, profileText: 's', regions: ['r1'], scopeTexts: ['e'], scopeRefs: [null] }),
      "extrude(20, s).region('r1').draft(3).drill(false).thin(2).scope(e)", sourcesOf(AT_SKETCH),
    );
    expect(rig.tab('kind-tabs', 'Solid').className).toContain('btn-primary');
    await rig.previewed();
    expect(lastPreview()).toMatchObject({ op: 'add', thin: [2], draft: 3, drill: false, regions: [{ name: 'r1' }] });

    rig.surface();
    await rig.previewed();
    expect(lastPreview()).toEqual({
      ...EDIT, expectedStatement: "extrude(20, s).region('r1').draft(3).drill(false).thin(2).scope(e)",
      ...SURFACE_VALUES, distance: 20, profile: { mode: 'keep' }, preview: true,
    });
    expectNoSolidFields(lastPreview());
    expectNoSolidFields(lastGhost());

    // The regions stayed with the solid.
    rig.solid();
    await rig.previewed();
    expect(lastPreview()).toMatchObject({ op: 'add', regions: [{ name: 'r1' }] });
  });

  it('refuses a surface from a statement whose own profile is a face, until curves are picked', async () => {
    const rig = await openEdit(
      parsed({ op: 'add', profileText: 'e.endFaces()' }), 'extrude(20, e.endFaces())', sourcesOf({ kind: 'entities', entities: [face(3)] }),
    );
    rig.surface();
    expect(rig.message()).toBe(FACE_PROFILE_KEPT);
    server.requests.length = 0;
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe(FACE_PROFILE_KEPT);
    expect(server.count('api/apply-feature')).toBe(0);

    rig.click(edge(4));
    expect(rig.message()).toBe('');
    await rig.previewed();
    expect(lastPreview()).toMatchObject({ surface: true, before: BOUNDARY, profile: { mode: 'curves' } });
  });

  it('opens a cut with the tabs on Solid and Remove, never sends surface for it, and turns it into a surface extrude when asked', async () => {
    const rig = await openEdit(parsed({ op: 'remove', profileText: 's' }), 'cut(20, s)', sourcesOf(AT_SKETCH), 'cut');
    expect(rig.shows('kind-tabs')).toBe(true);
    expect(rig.tab('kind-tabs', 'Solid').className).toContain('btn-primary');
    expect(rig.tab('tabs', 'Remove').className).toContain('btn-primary');
    await rig.previewed();
    expect(lastPreview()).toMatchObject({ op: 'remove', distance: 20 });
    expect('surface' in lastPreview()).toBe(false);

    // Surface is a body of its own: the edit says new, never remove with the flag.
    rig.surface();
    await rig.previewed();
    expect(lastPreview()).toMatchObject({ op: 'new', surface: true, profile: { mode: 'keep' } });
    expect(sent('api/apply-feature').some(body => body.surface && body.op !== 'new')).toBe(false);
  });

  it('resets re-picked edges when the code changes under the session', async () => {
    const rig = await openEdit(parsed({ surface: true }), SKIN, sourcesOf(AT_BRIDGE));
    rig.click(edge(4));
    expect(rig.chips('surface-profile-slot')).toEqual(['Bridge 1', 'Picked edge']);
    // A full render lands, then the session is back at its boundary: the edge
    // goes, and the curve the statement has stays.
    rig.service.handleSceneRendered(editScene(), INDEX, false);
    rig.service.handleSceneRendered(editScene(), INDEX - 1, true);
    expect(rig.chips('surface-profile-slot')).toEqual(['Bridge 1']);
    expect(rig.message()).toBe('The code changed — the re-picked edges were reset.');
  });
});
