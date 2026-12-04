// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SelectionGroup } from '../src/api';
import type { LoftFeatureService as LoftFeatureServiceType } from '../src/interactive/create-feature/loft-service';
import {
  CLOSED_ONLY_HINT, MIXED_PROFILES_HINT, NO_FACE_HINT, OPEN_PROFILE_HINT,
} from '../src/interactive/create-feature/surface-profile-picker';
import { PICK_SKETCH_EDGES, PICK_SKETCH_EDGES_DONE } from '../src/interactive/create-feature/sketch-edges-link';
import { PICKED_EDGES_RESET } from '../src/interactive/create-feature/surface-profile-slot';
import { Navbar } from '../src/ui/navbar';
import type { SceneObjectRender } from '../src/types';
import type { SelectedEntity } from '../src/viewer';
import { BOX_EDGES, circlePoints, edgeLine, OPEN_CURVE, SQUARE_LOOP } from './fixtures/edge-lines';
import { FakeSelectionServer } from './fixtures/fake-selection-server';
import {
  clicker, dialogDom, edge, expectNone, face, marked, previewed, sentBodies, stubResizeObserver, stubViewer, SURFACE_BODY,
} from './fixtures/profile-dialog-rig';

// The Loft dialog as it makes a surface, `loft(a, b, …).surface()`: the
// Solid / Surface tabs, the ordered profile list — one argument per row, a
// sketch open or closed, a curve object, a single edge of a sketch or edges
// of a body picked as one profile — and what the dialog sends for a create,
// an edit and the preview under each kind. A surface's requests carry the
// flag, no operation but new, no thin walls and no `scope` field at all.
// Whether a profile is open is read off the edge lines the scene draws:
// while one is, the guides, the connections and the tangent takeoff are
// blocked, and what the guides and the connections hold is not written.
// The engine's refusals the preview marks read in the dialog with what it
// offers in their place.
//
// The server is a stubbed network (FakeSelectionServer), asserted on the
// bodies it receives. The service is imported under a module id of its own,
// over the real api: the suite shares one module cache (vitest.config.ts:
// isolate false), in which loft-connections.test.ts binds the plain id to
// its api mock.

vi.mock('../src/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api')>()),
}));

let LoftFeatureService: typeof LoftFeatureServiceType;

beforeAll(async () => {
  ({ LoftFeatureService } = await import('../src/interactive/create-feature/loft-service?surface-dialog') as
    { LoftFeatureService: typeof LoftFeatureServiceType });
});

stubResizeObserver();

let server: FakeSelectionServer;
const services: { exit(): void }[] = [];

const FILE = '/ws/skin.part.js';
const at = (line: number, column = 0) => ({ filePath: FILE, line, column });
/** The variables the statements are bound to, by line: the chips' labels once the lookup answers. */
const NAMES: Record<number, string> = { 2: 'a', 4: 'b', 6: 'c1', 8: 'c2', 11: 'br', 12: 'ring', 14: 'ic' };

beforeEach(() => {
  vi.useFakeTimers();
  server = new FakeSelectionServer().install();
  server.routes.set('api/sketch-names', (body) => ({ names: body.lines.map((line: number) => NAMES[line] ?? null) }));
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

type Row = Record<string, unknown>;
type Point = readonly [number, number, number];

/** A sketch at `line` drawing one entity on the next line: an open arc, or a closed circle. */
function sketchOf(id: string, line: number, entity: { type: string; points: Point[] }): Row[] {
  return [
    { id, type: 'sketch', name: 'Sketch', isContainer: true, ownShapes: [], sceneShapes: [], sourceLocation: at(line) },
    {
      id: `${id}-${entity.type}`, type: entity.type, parentId: id, ownShapes: [], sourceLocation: at(line + 1),
      sceneShapes: [{ shapeId: `${id}-wire`, shapeType: 'edge', meshes: [edgeLine(entity.points)] }],
    },
  ];
}
const arc = (z: number): { type: string; points: Point[] } => ({ type: 'arc', points: [[0, 0, z], [5, 3, z], [10, 0, z]] });
const circle = (z: number): { type: string; points: Point[] } => ({ type: 'circle', points: circlePoints([5, 5, z], 4) });

/** Two open arcs (a, b) and two closed circles (c1, c2), each a sketch of its own. */
const OPEN_A = sketchOf('a', 2, arc(0));
const OPEN_B = sketchOf('b', 4, arc(10));
const CLOSED_1 = sketchOf('c1', 6, circle(0));
const CLOSED_2 = sketchOf('c2', 8, circle(10));
/** A box, drawn with its edges: 0–3 round its top, 4–7 the uprights, 8 a round rim on the top (see BOX_EDGES). */
const BOX: Row = {
  id: 'box', type: 'extrude', name: 'Extrude 1', ownShapes: [], sourceLocation: at(10),
  sceneShapes: [{ shapeId: 'box-solid', shapeType: 'solid', meshes: BOX_EDGES }],
};
/** An open curve of its own. */
const BRIDGE: Row = {
  id: 'br', type: 'bridge', name: 'Bridge 1', ownShapes: [], sourceLocation: at(11, 11),
  sceneShapes: [{ shapeId: 'br-wire', shapeType: 'wire', meshes: OPEN_CURVE }],
};
/** A closed curve of its own: a composite square. */
const RING: Row = {
  id: 'ring', type: 'curve', name: 'Ring 1', ownShapes: [], sourceLocation: at(12, 13),
  sceneShapes: [{ shapeId: 'ring-wire', shapeType: 'wire', meshes: SQUARE_LOOP }],
};
const rows = (...list: Row[]) => list as unknown as SceneObjectRender[];
const scene = () => rows(...OPEN_A, ...OPEN_B, ...CLOSED_1, ...CLOSED_2, BOX, BRIDGE, RING);
const rowOf = (id: string, objects = scene()) => objects.find(o => o.id === id)!;

/** The dialog over `objects`, opened over `seed`: what the viewer held selected when the tool was opened. */
function mount(objects: SceneObjectRender[] = scene(), seed: SelectedEntity[] = []) {
  document.body.innerHTML = '';
  const container = document.createElement('div');
  document.body.appendChild(container);
  const { viewer, highlights, channels } = stubViewer();
  const service = new LoftFeatureService(container, viewer, new Navbar(container), { onEnter: () => ({ seed }) });
  services.push(service);
  service.update(objects);
  const dom = dialogDom('fluidcad-loft-panel');
  const slotOf = (section: string) => dom.role(`${section}-slot`);
  return {
    service, viewer, highlights, channels, container, ...dom,
    click: clicker(service),
    /** Click a section: it takes the border, and the viewport's clicks with it — unless it is blocked. */
    arm: (section: 'profiles' | 'guides' | 'connections' | 'scope') => slotOf(section).click(),
    /** A sketch or a curve picked by its timeline row. */
    row: (id: string) => service.handleTimelinePick(rowOf(id, objects)),
    /** The chip ✕ of `section` at `index`. */
    remove: (section: string, index: number) =>
      slotOf(section).querySelectorAll<HTMLButtonElement>('button[title="Remove this selection"]')[index].click(),
    /** The section's prompt, or its block. */
    prompt: (section: string) => slotOf(section).textContent ?? '',
    blocked: (section: string) => slotOf(section).classList.contains('opacity-50'),
    link: () => dom.role('profiles-slot').querySelector<HTMLButtonElement>('[data-role="sketch-edges-link"]')!,
    linkShown: () => !dom.role('profiles-slot').querySelector('[data-role="sketch-edges-row"]')!.classList.contains('hidden'),
    condition: (which: 'start' | 'end') => dom.panel().querySelector<HTMLSelectElement>(`[data-role="${which}-condition"] [data-role="type"]`)!,
    choose: (which: 'start' | 'end', value: string) => {
      const select = dom.panel().querySelector<HTMLSelectElement>(`[data-role="${which}-condition"] [data-role="type"]`)!;
      select.value = value;
      select.dispatchEvent(new Event('change'));
    },
  };
}

/** Open the dialog and let the names lookup land, so the chips read the variables. */
async function opened(objects: SceneObjectRender[] = scene(), seed: SelectedEntity[] = []) {
  const rig = mount(objects, seed);
  rig.service.enter();
  await vi.advanceTimersByTimeAsync(0);
  return rig;
}

const { applies, lastPreview, lastGhost } = sentBodies(() => server);

const OPEN = 'loft: profile 1 is open, so it encloses nothing to fill.';
const NO_FACE = 'loft: the source has no face to loft.';
const SPLIT = 'the edges of one loft profile must form a single selection — pick edges of one feature, or join them into a curve first';
const MIXED = 'loft: profiles 1 and 2 differ: one is open, the other closed.';
const GUIDES_CLOSED = 'loft: .guides() needs closed profiles.';

/** What a surface's values come to on both wires, with no condition, guide or connection. */
const SURFACE_VALUES = {
  feature: 'loft', op: 'new', thin: null, surface: true, startCondition: null, endCondition: null, guides: [], connections: [],
};
const sketchRef = (line: number) => ({ kind: 'sketch', ...at(line) });
const section = (line: number) => ({ kind: 'sketch', filePath: FILE, line });
const edgesProfile = (...indices: number[]) => ({ kind: 'edges', entities: indices.map(index => edge(index)) });
const edgesSection = (...indices: number[]) => ({ kind: 'edges', entities: indices.map(index => ({ shapeId: 'box-solid', index })) });

describe('Loft — Solid and Surface', () => {
  it('opens on Solid and sends a solid as before: sketches picked in order, no surface field anywhere', async () => {
    server.routes.set('api/feature-ghost', () => ({ success: true, solids: [] }));
    const rig = await opened();
    expect(rig.kind()).toBe('solid');
    expect(rig.shows('tabs')).toBe(true);
    expect(rig.channels.pickFilter).toBe('face');
    rig.row('c1');
    rig.row('c2');
    expect(rig.chips('profiles-slot')).toEqual(['c1', 'c2']);
    await previewed();
    expect(lastPreview()).toEqual({
      feature: 'loft', op: 'add', thin: null, profiles: [sketchRef(6), sketchRef(8)], guides: [], connections: [],
      startCondition: null, endCondition: null, scope: [], preview: true,
    });
    expect(lastGhost()).toMatchObject({ feature: 'loft', op: 'add', profiles: [section(6), section(8)] });
    expect('surface' in lastGhost()).toBe(false);
  });

  it('hides the operation and the scope under Surface, greys thin walls, names the list for what it takes, and keeps the guides, connections and conditions', () => {
    const rig = mount();
    rig.service.enter();
    rig.tab('tabs', 'Remove').click();
    expect(rig.shows('scope-slot')).toBe(true);
    rig.surface();
    expect(rig.kind()).toBe('surface');
    expect(rig.shows('tabs')).toBe(false);
    expect(rig.shows('scope-slot')).toBe(false);
    expect(rig.role<HTMLInputElement>('thin').disabled).toBe(true);
    expect(rig.prompt('profiles')).toContain('Profiles — in loft order');
    expect(rig.prompt('profiles')).toContain('Pick sketches, curves or edges of a body');
    for (const role of ['guides-slot', 'connections-slot', 'start-condition', 'end-condition']) {
      expect(rig.shows(role), role).toBe(true);
    }
    expect(rig.channels.pickFilter).toBe('edge');
    expect(rig.channels.pickSketchWires).toBe(true);
    expect(rig.service.isCurveProfilePicking).toBe(true);
  });

  it('says of open sketches under Solid why nothing can be filled, with the Surface tab as the way out, and skins them as a surface', async () => {
    server.routes.set('api/feature-ghost', (body) => body.surface ? SURFACE_BODY : marked(OPEN));
    const rig = await opened();
    rig.row('a');
    rig.row('b');
    await previewed();
    expect(rig.message()).toBe(`${OPEN} ${OPEN_PROFILE_HINT}`);
    expect(rig.message()).toContain('choose Surface');

    rig.surface();
    expect(rig.message()).toBe('');
    expect(rig.chips('profiles-slot')).toEqual(['a', 'b']);
    await previewed();
    expect(rig.message()).toBe('');
    expect(lastGhost()).toEqual({ ...SURFACE_VALUES, profiles: [section(2), section(4)] });
  });

  it('writes a surface through two open sketches: the flag, the profiles in order, and nothing a surface refuses', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = await opened();
    rig.surface();
    rig.row('b');
    rig.row('a');
    await previewed();
    const profiles = [sketchRef(4), sketchRef(2)];
    expect(lastPreview()).toEqual({ ...SURFACE_VALUES, profiles, preview: true });
    expectNone(lastPreview(), ['scope']);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([{ ...SURFACE_VALUES, profiles }]);
    expect(rig.service.isActive).toBe(false);
  });

  it('says what the preview refuses under Surface, with what to do, and stays quiet about a refusal the server does not mark', async () => {
    let refusal = marked(MIXED);
    server.routes.set('api/feature-ghost', () => refusal);
    const rig = await opened();
    rig.surface();
    rig.row('a');
    rig.row('c1');
    await previewed();
    expect(rig.message()).toBe(`${MIXED} ${MIXED_PROFILES_HINT}`);

    refusal = { success: false, reason: 'Those picks are not in the rendered scene.' } as never;
    rig.remove('profiles', 1);
    rig.row('b');
    await previewed();
    expect(rig.message()).toBe('');
  });

  it('shows the server\'s refusal of edges it cannot write as one profile, before Apply and on it', async () => {
    server.routes.set('api/apply-feature', () => ({ success: false, reason: SPLIT }));
    const rig = await opened();
    rig.surface();
    rig.row('a');
    rig.click(edge(4));
    rig.click(edge(4, 'other-solid'));
    await previewed();
    expect(rig.message()).toBe(SPLIT);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe(SPLIT);
    expect(rig.service.isActive).toBe(true);
  });

  it('blocks Apply with fewer than two profiles, in the words of the kind on show', async () => {
    const rig = await opened();
    rig.surface();
    rig.row('a');
    expect(rig.prompt('profiles')).toContain('1 profile — add at least one more');
    expect(rig.role<HTMLButtonElement>('apply').disabled).toBe(true);
  });
});

describe('Loft — the profiles of a surface, one argument each', () => {
  it('takes a curve object by one of its edges, whole, as a profile of its own, and takes it off clicked again', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = await opened();
    rig.surface();
    rig.row('a');
    rig.click(edge(0, 'br-wire'));
    expect(rig.chips('profiles-slot')).toEqual(['a', 'br']);
    expect(rig.highlights.at(-1)?.wireIds).toEqual(expect.arrayContaining(['a-wire', 'br-wire']));
    await previewed();
    expect(lastPreview().profiles).toEqual([sketchRef(2), { kind: 'sketch', ...at(11, 11) }]);
    expect(lastGhost().profiles).toEqual([section(2), section(11)]);
    rig.click(edge(0, 'br-wire'));
    expect(rig.chips('profiles-slot')).toEqual(['a']);
  });

  it('takes sketches and curves by their timeline rows and sketch wires, and keeps a solid\'s row out', async () => {
    const rig = await opened();
    rig.surface();
    expect(rig.row('br')).toBe(true);
    expect(rig.service.handleSketchPick('c1-wire')).toBe(true);
    expect(rig.row('ring')).toBe(true);
    expect(rig.chips('profiles-slot')).toEqual(['br', 'c1', 'ring']);
    expect(rig.row('br')).toBe(true);
    expect(rig.chips('profiles-slot')).toEqual(['c1', 'ring']);
    expect(rig.row('box')).toBe(false);
  });

  it('picks a single edge of a sketch through the link under the list, written through its sketch', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = await opened();
    expect(rig.linkShown()).toBe(false);
    rig.surface();
    expect(rig.linkShown()).toBe(true);
    expect(rig.link().textContent).toBe(PICK_SKETCH_EDGES);
    rig.arm('guides');
    rig.link().click();
    expect(rig.armed('profiles-slot')).toBe(true);
    expect(rig.link().textContent).toBe(PICK_SKETCH_EDGES_DONE);
    rig.service.handleSketchPick('a-wire');
    rig.service.handleSketchPick('b-wire');
    expect(rig.chips('profiles-slot')).toEqual(['Arc · a', 'Arc · b']);
    await previewed();
    expect(lastPreview().profiles).toEqual([
      { kind: 'sketch-entity', sketch: at(2), entity: at(3) },
      { kind: 'sketch-entity', sketch: at(4), entity: at(5) },
    ]);
    expect(lastGhost().profiles).toEqual([section(3), section(5)]);
    // Done: a click on a wire takes the whole sketch again; Solid ends the picking too.
    rig.link().click();
    rig.service.handleSketchPick('c1-wire');
    expect(rig.chips('profiles-slot')).toEqual(['Arc · a', 'Arc · b', 'c1']);
    rig.link().click();
    rig.solid();
    rig.surface();
    expect(rig.link().textContent).toBe(PICK_SKETCH_EDGES);
  });

  it('takes edges of a body as one profile while they run on, and as the next profile when they do not', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = await opened();
    rig.surface();
    rig.click(edge(4));
    rig.click(edge(6));
    expect(rig.chips('profiles-slot')).toEqual(['Picked edge', 'Picked edge']);
    await previewed();
    expect(lastPreview().profiles).toEqual([edgesProfile(4), edgesProfile(6)]);
    expect(lastGhost().profiles).toEqual([edgesSection(4), edgesSection(6)]);

    // Round the top: each edge carries on the last profile's chain.
    rig.remove('profiles', 1);
    rig.remove('profiles', 0);
    rig.click(edge(0));
    rig.click(edge(1));
    rig.click(edge(2));
    expect(rig.chips('profiles-slot')).toEqual(['Picked edges (3)']);
    // An edge picked again leaves its profile.
    rig.click(edge(1));
    expect(rig.chips('profiles-slot')).toEqual(['Picked edges (2)']);
    rig.click(edge(8));
    expect(rig.chips('profiles-slot')).toEqual(['Picked edges (2)', 'Picked edge']);
    await previewed();
    expect(lastPreview().profiles).toEqual([edgesProfile(0, 2), edgesProfile(8)]);
  });

  it('takes a double-click\'s rim loop and a right-click group as a profile at once, while the list is armed', async () => {
    server.loop = () => ({ rim: true, members: [edge(0), edge(1), edge(2), edge(3)] });
    server.groups = [{ kind: 'loop', label: 'Boundary Loop', members: [edge(4), edge(5)] }] as SelectionGroup[];
    const rig = await opened();
    rig.surface();
    rig.row('c1');
    await rig.service.handleDoubleClick('box-solid', edge(0).sub);
    expect(rig.chips('profiles-slot')).toEqual(['c1', 'Picked edges (4)']);
    rig.service.handleContextMenu('box-solid', edge(4).sub, 10, 10);
    await vi.advanceTimersByTimeAsync(0);
    const items = [...rig.container.querySelectorAll<HTMLButtonElement>('#fluidcad-loft-profile-menu button')];
    expect(items.map(item => item.textContent)).toEqual(['Boundary Loop (2)']);
    items[0].click();
    expect(rig.chips('profiles-slot')).toEqual(['c1', 'Picked edges (4)', 'Picked edges (2)']);
    await previewed();
    expect(lastPreview().profiles).toEqual([sketchRef(6), edgesProfile(0, 1, 2, 3), edgesProfile(4, 5)]);

    // With the guides armed the gestures are not the profiles'.
    rig.arm('guides');
    expect(rig.service.isCurveProfilePicking).toBe(false);
    await rig.service.handleDoubleClick('box-solid', edge(0).sub);
    expect(rig.chips('profiles-slot')).toHaveLength(3);
  });

  it('moves and takes off profiles: the order sent is the order shown', async () => {
    const rig = await opened();
    rig.surface();
    rig.row('a');
    rig.row('br');
    rig.click(edge(4));
    rig.remove('profiles', 1);
    await previewed();
    expect(lastPreview().profiles).toEqual([sketchRef(2), edgesProfile(4)]);
  });

  it('drops picked edges with the render that re-minted them, keeping sketches and curves', () => {
    const rig = mount();
    rig.service.enter();
    rig.surface();
    rig.row('br');
    rig.click(edge(4));
    rig.service.update(scene());
    expect(rig.chips('profiles-slot')).toEqual(['Bridge 1']);
  });

  it('makes a curve object a guide while the guides are armed, and refuses a body\'s edge there', () => {
    const rig = mount();
    rig.service.enter();
    rig.surface();
    rig.arm('guides');
    expect(rig.channels.pickFilter).toBe('edge');
    rig.click(edge(0, 'br-wire'));
    expect(rig.chips('guides-slot')).toEqual(['Bridge 1']);
    rig.click(edge(4));
    expect(rig.message()).toBe('A guide is a sketch or a curve — an edge of a body can only be part of a profile.');
    expect(rig.chips('profiles-slot')).toEqual([]);
  });
});

describe('Loft — one curve of a curve object', () => {
  /** An intersection `ic` of two curves: a closed loop of one edge, and an open run of two. */
  const IC: Row = {
    id: 'ic', type: 'intersect', name: 'Intersection Curve 1', ownShapes: [], sourceLocation: at(14),
    sceneShapes: [
      { shapeId: 'ic-loop', shapeType: 'wire', meshes: [edgeLine(circlePoints([5, 5, 0], 4), 0)] },
      { shapeId: 'ic-run', shapeType: 'wire', meshes: [edgeLine([[0, 0, 10], [5, 0, 12]], 0), edgeLine([[5, 0, 12], [10, 0, 10]], 1)] },
    ],
  };
  /** The scene with `ic`'s curves for its only ones: the bridge and the ring left out. */
  const withIc = () => rows(...OPEN_A, ...CLOSED_1, BOX, IC);

  it('takes either curve as a profile of its own, named after the curve and the object, lit alone and sent as its edges', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = await opened(withIc());
    rig.surface();
    rig.click(edge(0, 'ic-loop'));
    rig.click(edge(1, 'ic-run'));
    expect(rig.chips('profiles-slot')).toEqual(['Curve 1 · ic', 'Curve 2 · ic']);
    expect(rig.highlights.at(-1)).toMatchObject({ entities: [], wireIds: ['ic-loop', 'ic-run'] });
    // The second is open, read off its own two edges.
    expect(rig.prompt('guides')).toContain('profile 2 is open');
    await previewed();
    expect(lastPreview().profiles).toEqual([
      { kind: 'edges', entities: [edge(0, 'ic-loop')] },
      { kind: 'edges', entities: [edge(0, 'ic-run'), edge(1, 'ic-run')] },
    ]);
    expect(lastGhost().profiles).toEqual([
      { kind: 'edges', entities: [{ shapeId: 'ic-loop', index: 0 }] },
      { kind: 'edges', entities: [{ shapeId: 'ic-run', index: 0 }, { shapeId: 'ic-run', index: 1 }] },
    ]);
    // Either edge of a curve is that curve: it comes back off.
    rig.click(edge(0, 'ic-run'));
    expect(rig.chips('profiles-slot')).toEqual(['Curve 1 · ic']);
  });

  it('takes the whole object for a double-click and for its timeline row, and only whole as a guide', async () => {
    const rig = await opened(withIc());
    rig.surface();
    // The viewer's double-click: its two clicks land first.
    rig.click(edge(0, 'ic-run'));
    rig.click(edge(0, 'ic-run'));
    await rig.service.handleDoubleClick('ic-run', edge(0, 'ic-run').sub);
    expect(rig.chips('profiles-slot')).toEqual(['ic']);
    expect(rig.highlights.at(-1)?.wireIds).toEqual(['ic-loop', 'ic-run']);
    // Its row again takes it back off; one curve of it then takes a place of its own.
    expect(rig.row('ic')).toBe(true);
    rig.click(edge(0, 'ic-loop'));
    expect(rig.chips('profiles-slot')).toEqual(['Curve 1 · ic']);

    const guides = await opened(withIc());
    guides.surface();
    guides.arm('guides');
    guides.click(edge(1, 'ic-run'));
    expect(guides.chips('guides-slot')).toEqual(['ic']);
  });
});

describe('Loft — open profiles take no guides, connections or tangent takeoff', () => {
  it('blocks the guides, the connections and the tangent takeoff under Surface while a profile is open, each with the reason', async () => {
    const rig = await opened();
    rig.surface();
    rig.row('c1');
    expect(rig.blocked('guides')).toBe(false);
    rig.row('a');
    expect(rig.blocked('guides')).toBe(true);
    expect(rig.prompt('guides')).toContain('Guides need closed profiles: profile 2 is open.');
    expect(rig.blocked('connections')).toBe(true);
    expect(rig.prompt('connections')).toContain('Connections need closed profiles: profile 2 is open.');
    const tangent = rig.condition('start').querySelector<HTMLOptionElement>('option[value="tangent"]')!;
    expect(tangent.disabled).toBe(true);
    expect(tangent.title).toBe('A tangent takeoff needs closed profiles: profile 2 is open.');
    // A blocked section does not take the border.
    rig.arm('guides');
    expect(rig.armed('guides-slot')).toBe(false);
    expect(rig.armed('profiles-slot')).toBe(true);
  });

  it('reads open and closed off a curve, a sketch entity and edges of a body as well as off a sketch', () => {
    const rig = mount();
    rig.service.enter();
    rig.surface();
    rig.row('ring');
    rig.click(edge(8));
    expect(rig.blocked('guides')).toBe(false);
    rig.click(edge(0, 'br-wire'));
    expect(rig.prompt('guides')).toContain('profile 3 is open');
    rig.remove('profiles', 2);
    rig.click(edge(4));
    expect(rig.prompt('guides')).toContain('profile 3 is open');
    rig.remove('profiles', 2);
    rig.link().click();
    rig.service.handleSketchPick('c2-wire');
    expect(rig.blocked('guides')).toBe(false);
    rig.service.handleSketchPick('b-wire');
    expect(rig.prompt('guides')).toContain('profile 4 is open');
  });

  it('parks the guides and the connections an open profile blocks, writing none of them, and gives them back once the profiles close', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = await opened();
    rig.surface();
    rig.row('c1');
    rig.row('c2');
    rig.arm('guides');
    rig.row('br');
    rig.arm('profiles');
    await previewed();
    expect(lastPreview()).toMatchObject({ guides: [{ ...at(11, 11) }] });
    expect(lastGhost()).toMatchObject({ guides: [{ filePath: FILE, line: 11 }] });

    rig.row('a');
    expect(rig.chips('guides-slot')).toEqual(['br']);
    expect(rig.blocked('guides')).toBe(true);
    await previewed();
    expect(lastPreview()).toMatchObject({ guides: [], connections: [], profiles: [sketchRef(6), sketchRef(8), sketchRef(2)] });

    rig.remove('profiles', 2);
    expect(rig.blocked('guides')).toBe(false);
    await previewed();
    expect(lastPreview()).toMatchObject({ guides: [{ ...at(11, 11) }] });
  });

  it('offers the corners at the ends of an edges profile\'s edges as its connection vertices, with closed profiles', async () => {
    const corners = [0, 0, 10, 10, 0, 10, 10, 10, 10, 0, 10, 10, 0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0];
    const box = { ...BOX, sceneShapes: [{ shapeId: 'box-solid', shapeType: 'solid', meshes: BOX_EDGES, vertices: corners }] };
    const rig = mount(rows(...CLOSED_1, box, RING));
    rig.service.enter();
    rig.surface();
    server.loop = () => ({ rim: true, members: [edge(0), edge(1), edge(2), edge(3)] });
    await rig.service.handleDoubleClick('box-solid', edge(0).sub);
    rig.row('ring');
    const scope = vi.fn();
    rig.channels.setVertexPickScope = scope;
    rig.arm('connections');
    expect(rig.armed('connections-slot')).toBe(true);
    expect(rig.channels.pickFilter).toBe('vertex');
    expect(scope.mock.lastCall![0]).toEqual([0, 1, 2, 3].map(index => ({ shapeId: 'box-solid', indices: [index] })));
  });

  it('sets a tangent takeoff to None when an open profile blocks it, and keeps a normal one', async () => {
    const rig = await opened();
    rig.surface();
    rig.row('c1');
    rig.row('c2');
    rig.choose('start', 'tangent');
    rig.choose('end', 'normal');
    rig.row('a');
    expect(rig.condition('start').value).toBe('none');
    expect(rig.condition('end').value).toBe('normal');
    await previewed();
    expect(lastPreview()).toMatchObject({ startCondition: null, endCondition: { type: 'normal', magnitude: 1 } });
  });

  it('blocks nothing under Solid: the engine says what a solid makes of an open profile', () => {
    const rig = mount();
    rig.service.enter();
    rig.row('a');
    rig.row('b');
    expect(rig.blocked('guides')).toBe(false);
    expect(rig.blocked('connections')).toBe(false);
  });

  it('says the engine\'s refusal when the dialog could not tell a profile was open', async () => {
    server.routes.set('api/feature-ghost', () => marked(GUIDES_CLOSED));
    const rig = await opened();
    rig.surface();
    rig.row('c1');
    rig.row('c2');
    rig.arm('guides');
    rig.row('br');
    await previewed();
    expect(rig.message()).toBe(`${GUIDES_CLOSED} ${CLOSED_ONLY_HINT}`);
  });
});

describe('Loft — switching kinds', () => {
  it('keeps the profiles from one kind to the other, and sends none of the operation, thin walls or scope a solid was set to', async () => {
    const rig = await opened();
    rig.row('c1');
    rig.row('c2');
    rig.tab('tabs', 'Remove').click();
    rig.check('thin', true);
    expect(rig.row('box')).toBe(true);
    await previewed();
    expect(lastPreview()).toMatchObject({ op: 'remove', thin: [2], scope: [at(10)] });

    rig.surface();
    await previewed();
    expect(lastPreview()).toEqual({ ...SURFACE_VALUES, profiles: [sketchRef(6), sketchRef(8)], preview: true });
    expectNone(lastPreview(), ['scope']);
    expect(rig.highlights.at(-1)?.shapeIds ?? []).not.toContain('box-solid');

    // Back on Solid the cut and its scope are as they were left; thin walls were unchecked.
    rig.solid();
    await previewed();
    expect(lastPreview()).toMatchObject({ op: 'remove', thin: null, scope: [at(10)] });
    expect('surface' in lastPreview()).toBe(false);
  });

  it('refuses a solid from edges, a sketch edge or a curve among the profiles, at the switch and on Apply, until it is taken off', async () => {
    const rig = await opened();
    rig.surface();
    rig.row('c1');
    rig.click(edge(8));
    rig.solid();
    const refusal = 'Profile 2 is a curve, and a solid fills what its profiles enclose. Take it off, or choose Surface.';
    expect(rig.message()).toBe(refusal);
    server.requests.length = 0;
    await previewed();
    expect(server.count('api/apply-feature')).toBe(0);
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.message()).toBe(refusal);
    expect(applies()).toEqual([]);

    rig.remove('profiles', 1);
    rig.row('c2');
    await previewed();
    expect(lastPreview()).toMatchObject({ op: 'add', profiles: [sketchRef(6), sketchRef(8)] });

    // One edge of a sketch, or a curve picked whole, is no more a solid's than edges of a body are.
    rig.surface();
    rig.link().click();
    rig.service.handleSketchPick('a-wire');
    rig.solid();
    expect(rig.message()).toBe('Profile 3 is a curve, and a solid fills what its profiles enclose. Take it off, or choose Surface.');
    rig.surface();
    rig.remove('profiles', 2);
    rig.link().click();
    rig.row('ring');
    rig.solid();
    expect(rig.message()).toBe('Profile 3 is a curve, and a solid fills what its profiles enclose. Take it off, or choose Surface.');
  });

  it('refuses a surface from a face among the profiles, with Solid as the way out', async () => {
    const rig = await opened();
    rig.click(face(0));
    rig.row('c1');
    rig.surface();
    expect(rig.message()).toBe('Profile 1 is a face, and a surface is made from curves. Take it off, or choose Solid.');
    rig.solid();
    await previewed();
    expect(lastPreview()).toMatchObject({ profiles: [{ kind: 'face', entity: face(0) }, sketchRef(6)] });
  });

  it('says of curves a solid has no face of to pick a closed sketch or a face, or choose Surface', async () => {
    server.routes.set('api/feature-ghost', () => marked(NO_FACE));
    const rig = await opened();
    rig.row('c1');
    rig.row('c2');
    await previewed();
    expect(rig.message()).toBe(`${NO_FACE} ${NO_FACE_HINT}`);
  });
});

describe('Loft — what was selected before the tool was opened', () => {
  const ring = edge(2, 'ring-wire');
  const bridge = edge(0, 'br-wire');

  it('opens on Surface over two curves, in the order selected, and previews them at once', async () => {
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = await opened(scene(), [ring, bridge]);
    expect(rig.kind()).toBe('surface');
    expect(rig.chips('profiles-slot')).toEqual(['ring', 'br']);
    expect(rig.armed('profiles-slot')).toBe(true);
    await previewed();
    expect(lastPreview()).toEqual({
      ...SURFACE_VALUES, profiles: [{ kind: 'sketch', ...at(12, 13) }, { kind: 'sketch', ...at(11, 11) }], preview: true,
    });
  });

  it('makes each connected chain of edges selected a profile, beside the curves, in the order selected', async () => {
    const rig = await opened(scene(), [edge(8), ring, edge(0), edge(1)]);
    expect(rig.kind()).toBe('surface');
    expect(rig.chips('profiles-slot')).toEqual(['Picked edge', 'ring', 'Picked edges (2)']);
    await previewed();
    expect(lastPreview().profiles).toEqual([edgesProfile(8), { kind: 'sketch', ...at(12, 13) }, edgesProfile(0, 1)]);
  });

  it('opens on Solid over two faces, a profile each', async () => {
    const rig = await opened(scene(), [face(0), face(1)]);
    expect(rig.kind()).toBe('solid');
    expect(rig.chips('profiles-slot')).toEqual(['Picked face', 'Picked face']);
  });

  it('takes nothing over a single profile — a curve, a loop of edges, a face — nor over a mix, a vertex or a fork, and opens as usual', async () => {
    const vertex = { shapeId: 'box-solid', sub: { type: 'vertex' as const, index: 0 } };
    const seeds = [[ring], [edge(0), edge(1), edge(2), edge(3)], [face(0)], [ring, face(0)], [ring, bridge, vertex], [edge(0), edge(1), edge(5)]];
    for (const seed of seeds) {
      const rig = await opened(scene(), seed as SelectedEntity[]);
      expect(rig.kind(), JSON.stringify(seed)).toBe('solid');
      expect(rig.chips('profiles-slot')).toEqual([]);
      rig.service.exit();
    }
  });

  it('is on the bar whatever the scene holds: curves alone, surfaces alone, one sketch, nothing', () => {
    const SHEET: Row = {
      id: 'sheet', type: 'extrude', name: 'Extrude 2', ownShapes: [], sourceLocation: at(13),
      sceneShapes: [{ shapeId: 'sheet-1', shapeType: 'surface', meshes: BOX_EDGES }],
    };
    for (const objects of [rows(BRIDGE, RING), rows(SHEET), rows(...CLOSED_1), []]) {
      expect(mount(objects).service.toolbarButton.visible).toBe(true);
    }
  });

  it('opens over a scene with nothing to loft on its empty profile prompt', () => {
    const rig = mount([]);
    rig.service.toolbarButton.click();
    expect(rig.service.isActive).toBe(true);
    expect(rig.prompt('profiles')).toContain('Pick sketches or faces');
  });
});

describe('Loft — editing', () => {
  const TARGET = at(14, 13);
  /** The scene before the statement, with the statement's own row after it: what a rollback render carries. */
  const editScene = () => rows(...scene(), {
    id: 'edited', type: 'loft', name: 'Loft 1', ownShapes: [], sceneShapes: [], sourceLocation: TARGET,
  });
  /** The edited row's place in that scene, and the render that stops just before it. */
  const INDEX = 11;
  const BOUNDARY = { index: INDEX, type: 'loft', line: 14, column: 13 };
  /** A parsed loft statement; a surface's carries the flag and is a body of its own. */
  const parsed = (over: Record<string, unknown> = {}) => ({
    feature: 'loft', op: 'new', thin: null, profileTexts: ['c1', 'c2'], guideTexts: [], connectionTexts: [], connectionArgs: [],
    startCondition: null, endCondition: null, scopeTexts: [], scopeRefs: [], ...over,
  });
  const AT = (line: number, column = 0) => ({ kind: 'sketch', ...at(line, column) });
  const sourcesOf = (profiles: unknown[], more: Record<string, unknown> = {}) =>
    ({ ok: true, feature: 'loft', profiles, guides: [], connections: [], ...more });
  const EDIT = { feature: 'loft', edit: TARGET };
  /** What a surface's edit sends when nothing but its values changed. */
  const SURFACE_EDIT = { ...EDIT, op: 'new', thin: null, surface: true, startCondition: null, endCondition: null };

  async function openEdit(statement: Record<string, unknown>, expectedStatement: string, sources: unknown, seed: SelectedEntity[] = []) {
    server.routes.set('api/feature/sources', () => sources);
    server.routes.set('api/feature-ghost', () => SURFACE_BODY);
    const rig = mount(editScene(), seed);
    rig.service.enterEdit(TARGET, statement as never, { index: INDEX, type: 'loft', expectedStatement });
    rig.service.handleSceneRendered(editScene(), INDEX - 1, true);
    await vi.advanceTimersByTimeAsync(0);
    return rig;
  }

  it('reopens a surface on Surface with its profiles kept and lit, and previews them as the statements they name', async () => {
    const rig = await openEdit(parsed({ surface: true, profileTexts: ['a', 'b'] }), 'loft(a, b).surface()', sourcesOf([AT(2), AT(4)]));
    expect(rig.role('title').textContent).toBe('Edit loft');
    expect(rig.kind()).toBe('surface');
    expect(rig.shows('tabs')).toBe(false);
    expect(rig.chips('profiles-slot')).toEqual(['a', 'b']);
    expect(server.bodies('api/feature/sources').at(-1)).toEqual({ before: BOUNDARY });
    expect(rig.highlights.at(-1)?.wireIds).toEqual(expect.arrayContaining(['a-wire', 'b-wire']));
    // Open kept profiles block the guides as picked ones do.
    expect(rig.blocked('guides')).toBe(true);
    await previewed();
    expect(lastGhost()).toEqual({ ...SURFACE_VALUES, profiles: [section(2), section(4)] });
    expect(lastPreview()).toEqual({ ...SURFACE_EDIT, expectedStatement: 'loft(a, b).surface()', preview: true });
    expectNone(lastPreview(), ['scope', 'profiles', 'guides', 'connections', 'before']);
  });

  it('sends the statement\'s conditions back with every edit — an edit without them drops the chains — and its guides kept', async () => {
    const statement = "loft(c1, c2).guides(br).startCondition('normal', 2).endCondition('tangent').surface()";
    const conditions = { startCondition: { type: 'normal', magnitude: 2 }, endCondition: { type: 'tangent', magnitude: 1 } };
    const rig = await openEdit(
      parsed({ surface: true, guideTexts: ['br'], ...conditions }), statement,
      sourcesOf([AT(6), AT(8)], { guides: [AT(11, 11)] }),
    );
    expect(rig.chips('guides-slot')).toEqual(['br']);
    await previewed();
    expect(lastPreview()).toEqual({ ...SURFACE_EDIT, ...conditions, expectedStatement: statement, preview: true });
    expect(lastGhost()).toMatchObject({ ...conditions, guides: [{ filePath: FILE, line: 11 }], surface: true });

    rig.row('ring');
    await previewed();
    expect(lastPreview()).toMatchObject({
      ...conditions, profiles: [{ kind: 'verbatim', sourceIndex: 0 }, { kind: 'verbatim', sourceIndex: 1 }, { kind: 'sketch', ...at(12, 13) }],
    });
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([expect.objectContaining({ ...conditions, surface: true })]);
  });

  it('re-picks the profiles — one kept taken off, a curve and edges added, the edges written against the scene before', async () => {
    const rig = await openEdit(parsed({ surface: true }), 'loft(c1, c2).surface()', sourcesOf([AT(6), AT(8)]));
    rig.remove('profiles', 0);
    rig.click(edge(8));
    await previewed();
    expect(lastPreview()).toMatchObject({
      before: BOUNDARY, profiles: [{ kind: 'verbatim', sourceIndex: 1 }, edgesProfile(8)],
    });
    expect(lastGhost().profiles).toEqual([section(8), edgesSection(8)]);
  });

  it('starts from the edges a kept selection resolved to, lit and previewed as edges', async () => {
    const rig = await openEdit(
      parsed({ surface: true, profileTexts: ['e.endEdges(1, 3)', 'c2'] }), 'loft(e.endEdges(1, 3), c2).surface()',
      sourcesOf([{ kind: 'entities', entities: [edge(8)] }, AT(8)]),
    );
    expect(rig.highlights.at(-1)?.entities).toEqual(expect.arrayContaining([edge(8)]));
    await previewed();
    expect(lastGhost().profiles).toEqual([edgesSection(8), section(8)]);
    expect('profiles' in lastPreview()).toBe(false);
  });

  it('turns a solid into a surface: the flag and new, no thin walls and no scope, the profiles, guides and conditions kept', async () => {
    const statement = "loft(c1, c2).startCondition('normal', 2).thin(2).remove().scope(e)";
    const start = { type: 'normal', magnitude: 2 };
    const rig = await openEdit(
      parsed({ op: 'remove', thin: [2], startCondition: start, scopeTexts: ['e'], scopeRefs: [null] }), statement,
      sourcesOf([AT(6), AT(8)]),
    );
    expect(rig.kind()).toBe('solid');
    rig.surface();
    await previewed();
    expect(lastPreview()).toEqual({ ...SURFACE_EDIT, startCondition: start, expectedStatement: statement, preview: true });
    expectNone(lastPreview(), ['scope']);
  });

  it('turns a surface on closed sketches back into a solid: the flag goes, the operation row is on Add', async () => {
    const rig = await openEdit(parsed({ surface: true }), 'loft(c1, c2).surface()', sourcesOf([AT(6), AT(8)]));
    rig.solid();
    expect(rig.message()).toBe('');
    expect(rig.tab('tabs', 'Add').className).toContain('btn-primary');
    await previewed();
    expect(lastPreview()).toMatchObject({ ...EDIT, op: 'add', thin: null, scope: [] });
    expect('surface' in lastPreview()).toBe(false);
  });

  it('refuses a solid from kept edges until they are taken off', async () => {
    const rig = await openEdit(
      parsed({ surface: true, profileTexts: ['c1', 'box.endEdges(8)'] }), 'loft(c1, box.endEdges(8)).surface()',
      sourcesOf([AT(6), { kind: 'entities', entities: [edge(8)] }]),
    );
    rig.solid();
    expect(rig.message()).toBe('Profile 2 is a curve, and a solid fills what its profiles enclose. Take it off, or choose Surface.');
    rig.apply();
    await vi.advanceTimersByTimeAsync(0);
    expect(applies()).toEqual([]);
    rig.remove('profiles', 1);
    rig.row('c2');
    await previewed();
    expect(lastPreview()).toMatchObject({ op: 'add', profiles: [{ kind: 'verbatim', sourceIndex: 0 }, sketchRef(8)] });
  });

  it('leaves a curve the statement has to the engine under Solid: it lofts a closed one by its wire', async () => {
    const rig = await openEdit(
      parsed({ surface: true, profileTexts: ['c1', 'ring'] }), 'loft(c1, ring).surface()', sourcesOf([AT(6), AT(12, 13)]),
    );
    rig.solid();
    expect(rig.message()).toBe('');
    await previewed();
    expect(lastPreview()).toMatchObject({ ...EDIT, op: 'add', thin: null, scope: [] });
    expect('profiles' in lastPreview()).toBe(false);
  });

  it('drops the statement\'s guides when an open profile parks them, and resets re-picked edges when the code changes', async () => {
    const statement = 'loft(c1, c2).guides(br).surface()';
    const rig = await openEdit(parsed({ surface: true, guideTexts: ['br'] }), statement, sourcesOf([AT(6), AT(8)], { guides: [AT(11, 11)] }));
    rig.row('a');
    await previewed();
    expect(lastPreview()).toMatchObject({ guides: [] });
    expect('connections' in lastPreview()).toBe(false);

    rig.remove('profiles', 2);
    rig.click(edge(8));
    expect(rig.chips('profiles-slot')).toEqual(['c1', 'c2', 'Picked edge']);
    rig.service.handleSceneRendered(editScene(), INDEX, false);
    rig.service.handleSceneRendered(editScene(), INDEX - 1, true);
    expect(rig.chips('profiles-slot')).toEqual(['c1', 'c2']);
    expect(rig.message()).toBe(PICKED_EDGES_RESET);
  });

  it('opens on the statement\'s own kind and profiles, whatever was selected before', async () => {
    const rig = await openEdit(parsed({ op: 'add', profileTexts: ['c1', 'c2'] }), 'loft(c1, c2)', sourcesOf([AT(6), AT(8)]), [edge(0, 'br-wire'), edge(2, 'ring-wire')]);
    expect(rig.kind()).toBe('solid');
    expect(rig.chips('profiles-slot')).toEqual(['c1', 'c2']);
  });
});
