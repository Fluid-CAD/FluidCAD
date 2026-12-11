// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import { setActivePartProvider, type FeatureEditTarget } from '../src/api';
import type { FeatureLauncher } from '../src/interactive/create-feature/feature-button';
import { ContourFlangeFeatureService } from '../src/interactive/create-feature/contour-flange-service';
import type { FlangeEdgeFrame } from '../src/interactive/create-feature/edge-frames';
import type { TabPlace } from '../src/interactive/create-feature/tab-service';
import type { ParsedFeatureOf } from '../src/interactive/feature-dialog-registry';
import type { SceneObjectRender } from '../src/types';
import type { SelectedEntity, Viewer } from '../src/viewer';
import { FakeSelectionServer } from './fixtures/fake-selection-server';

// The sheet metal Contour Flange dialog: `contourFlange(profile)` folds an
// open sketch profile into walls and bends and sweeps it along the sketch's
// normal; `contourFlange(profile, edges)` runs it along edges of a wall. The
// Profile row takes a sketch — the active one by default, a timeline row or
// its wires —, the Edges row edges of a wall; the form follows the edges:
// with none the extent (the extrude's three directions) and the side of the
// sheet, with some the flange's Width group, with several the corners' gap
// and mitre. A part with no rules gets a Thickness field to start it, as the
// Tab dialog does.
//
// The dialog talks to a stubbed network (FakeSelectionServer): it stands on
// the operand-row service. The rules are the page's: the `rulesFor` hook
// stands in for them.

let server: FakeSelectionServer;
const services: ContourFlangeFeatureService[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  server = new FakeSelectionServer().install();
});

afterEach(() => {
  for (const service of services.splice(0)) {
    service.exit();
  }
  setActivePartProvider(() => null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

const FILE = '/ws/bracket.fluid.js';
const at = (line: number, column = 0) => ({ filePath: FILE, line, column });
const MESH = [{ vertices: [0, 0, 0, 1, 0, 0], normals: [], indices: [0, 1] }];
const edge = (index: number, shapeId = 'wall'): SelectedEntity => ({ shapeId, sub: { type: 'edge', index } });

/** The row of a `sheetMetal(2)` statement. */
const RULES = {
  id: 'rules', type: 'sheet-metal-rules', name: 'Rules 1', visible: true, ownShapes: [], sceneShapes: [],
  sourceLocation: at(2), object: { thickness: 2 },
} as unknown as SceneObjectRender;

/** A tab (the wall), a finished sketch with its open profile, and — `drawing` — the sketch being drawn, last. */
function scene(drawing = false): SceneObjectRender[] {
  return [
    {
      id: 'tab', type: 'tab', name: 'Tab 1', visible: true, ownShapes: [], sourceLocation: at(4),
      sceneShapes: [{ shapeId: 'wall', shapeType: 'solid', meshes: MESH }],
    },
    {
      id: 'hat', type: 'sketch', name: 'Sketch 2', visible: true, ownShapes: [], sourceLocation: at(5, 10),
      sceneShapes: [{ shapeId: 'hat-wire', shapeType: 'wire', meshes: [{}] }],
    },
    ...(drawing ? [{
      id: 'drawn', type: 'sketch', name: 'Sketch 3', visible: true, ownShapes: [], sourceLocation: at(6, 10),
      sceneShapes: [] as unknown[],
    }] : []),
  ] as unknown as SceneObjectRender[];
}

function stubViewer() {
  const base: Record<string, unknown> = {
    pickFilter: 'all',
    pickSketchWires: false,
    sceneContext: { scene: new Scene(), camera: new PerspectiveCamera(), requestRender: () => {} },
  };
  const viewer = new Proxy(base, {
    get: (target, key) => (key in target ? target[key as string] : () => {}),
    set: (target, key, value) => {
      target[key as string] = value;
      return true;
    },
  }) as unknown as Viewer;
  return { viewer, channels: base };
}

function stubCell() {
  const cell = { active: false, disabled: false, blocked: null } as FeatureLauncher
    & { active: boolean; disabled: boolean; blocked: string | null };
  cell.setActive = (active) => { cell.active = active; };
  cell.setDisabled = (disabled) => { cell.disabled = disabled; };
  cell.setBlocked = (reason) => { cell.blocked = reason; };
  cell.remove = () => {};
  return cell;
}

const choicesOf = (row: Element) =>
  [...row.querySelectorAll<HTMLButtonElement>('button')].filter(b => b.dataset.role !== 'choice-trigger');

function mount(opts: { rules?: SceneObjectRender | null; objects?: SceneObjectRender[] } = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const cell = stubCell();
  const page = { rules: opts.rules === undefined ? RULES : opts.rules };
  const rulesEdits: TabPlace[] = [];
  const { viewer, channels } = stubViewer();
  const service = new ContourFlangeFeatureService(container, viewer, cell, {
    rulesFor: () => page.rules,
    onEditRules: (place) => rulesEdits.push(place),
  });
  services.push(service);
  service.update(opts.objects ?? scene());
  const frames: (FlangeEdgeFrame | null)[] = [];
  service.onFrameChanged = frame => frames.push(frame);
  const el = <T extends HTMLElement = HTMLElement>(role: string) => container.querySelector<T>(`[data-role="${role}"]`)!;
  const shownRole = (role: string) => !el(role).classList.contains('hidden');
  return {
    service, cell, container, page, rulesEdits, channels, frames, el, shownRole,
    panelText: () => container.textContent ?? '',
    chips: (row: 'profile' | 'edges') =>
      [...el(`${row}-slot`).querySelectorAll<HTMLElement>('span.truncate[title]')].map(chip => chip.textContent),
    message: () => container.querySelector('[data-role="message"]')?.textContent ?? '',
    tab: (row: string, label: string) => choicesOf(el(row)).find(b => b.textContent!.trim() === label)!.click(),
    labels: (row: string) => choicesOf(el(row)).map(b => b.textContent!.trim()),
    type: (role: string, value: string) => {
      el<HTMLInputElement>(role).value = value;
      el<HTMLInputElement>(role).dispatchEvent(new Event('input', { bubbles: true }));
    },
    select: (role: string, value: string) => {
      el<HTMLSelectElement>(role).value = value;
      el<HTMLSelectElement>(role).dispatchEvent(new Event('change', { bubbles: true }));
    },
    click: async (entity: SelectedEntity) => {
      service.handleClick(entity.shapeId, entity.sub);
      await vi.advanceTimersByTimeAsync(0);
    },
    apply: async () => {
      el('apply').click();
      await vi.advanceTimersByTimeAsync(0);
    },
  };
}

const preview = () => vi.advanceTimersByTimeAsync(300);
const sent = (route: string) => server.bodies(route).map(({ activePart: _p, valueScope: _s, ...body }) => body);
const lastPreview = () => sent('api/apply-feature').filter(body => body.preview).at(-1);
const lastGhost = () => sent('api/feature-ghost').at(-1);
const applies = () => sent('api/apply-feature').filter(body => !body.preview);

const PROFILE = { filePath: FILE, line: 5, column: 10 };
const EDGE = { kind: 'edge', shapeId: 'wall', index: 3 };

/** What a new contour flange starting a part writes with every control on its default. */
const BASE = {
  feature: 'contour-flange', op: 'add', profile: PROFILE, edges: [], extent: { kind: 'one', distance: 100 }, side: 'left',
  radius: null, kFactor: null, placement: { kind: 'full' }, miter: true, gap: null, cornerRelief: null,
};

/** The preview request of the same. */
const GHOST_BASE = {
  feature: 'contour-flange', op: 'add', profile: { filePath: FILE, line: 5 }, edges: [], distance: 100, distance2: null,
  symmetric: false, side: 'left', radius: null, thickness: null, width: null, offset: null, offsetFrom: 'start', inset: null,
  miter: true, gap: null, cornerRelief: null,
};

describe('Contour Flange — opening from the Sheet Metal menu', () => {
  it('opens on a click of its cell on the last sketch, Profile armed, with the rows of a start of a part', () => {
    const rig = mount();
    expect(rig.cell.disabled).toBe(false);
    rig.cell.onClick!();
    expect(rig.service.isActive).toBe(true);
    expect(rig.service.dialogPanel.armedRow).toBe('profile');
    // A sketch's wires are the profile's picks; faces and edges are not.
    expect(rig.channels).toMatchObject({ pickFilter: 'none', pickSketchWires: true });
    expect(rig.chips('profile')).toEqual(['Last Sketch']);
    expect(rig.labels('tabs')).toEqual(['Add', 'New']);
    expect([...rig.el<HTMLSelectElement>('direction').options].map(o => o.textContent))
      .toEqual(['One direction', 'Symmetric', 'Two directions']);
    expect(rig.labels('side-tabs')).toEqual(['Left', 'Right', 'Center']);
    // Each side is drawn: the sheet beside the dashed profile.
    expect(rig.el('side-tabs').querySelectorAll('svg path[stroke-dasharray]')).toHaveLength(3);
    expect(rig.el<HTMLInputElement>('distance').value).toBe('100');
    expect(rig.shownRole('distance2-wrap')).toBe(false);
    // The rows of edges wait for edges.
    expect(rig.shownRole('width-group')).toBe(false);
    expect(rig.shownRole('corners')).toBe(false);
    expect(rig.shownRole('corner-relief-wrap')).toBe(false);
    for (const label of ['Contour Flange', 'Profile', 'Edges', 'Optional — pick edges of a wall', 'Direction', 'Distance', 'Side', 'Override rules']) {
      expect(rig.panelText()).toContain(label);
    }
    // The part states rules: their thickness, no field.
    expect(rig.shownRole('thickness-wrap')).toBe(false);
    expect(rig.panelText()).toContain('Thickness 2');
    rig.cell.onClick!();
    expect(rig.service.isActive).toBe(false);
  });

  it('has its cell off while the scene holds no sketch, and on in a part without rules', () => {
    const rig = mount({ objects: [], rules: null });
    expect(rig.cell.disabled).toBe(true);
    rig.service.update(scene());
    expect(rig.cell.disabled).toBe(false);
  });
});

describe('Contour Flange — starting a part', () => {
  it('previews the swept profile and writes contourFlange(s).distance(100), every option at its default', async () => {
    const rig = mount();
    rig.service.enter();
    await preview();
    expect(lastGhost()).toEqual(GHOST_BASE);
    expect(lastPreview()).toEqual({ ...BASE, preview: true });
    await rig.apply();
    expect(applies()).toEqual([BASE]);
  });

  it('sends each direction and side, and the overrides', async () => {
    const rig = mount();
    rig.service.enter();
    rig.select('direction', 'symmetric');
    rig.tab('side-tabs', 'Right');
    await preview();
    expect(lastGhost()).toMatchObject({ distance: 100, symmetric: true, side: 'right' });
    expect(lastPreview()).toMatchObject({ extent: { kind: 'symmetric', distance: 100 }, side: 'right' });
    rig.select('direction', 'two');
    expect(rig.shownRole('distance2-wrap')).toBe(true);
    expect(rig.el('distance-label').textContent).toBe('Distance 1');
    rig.type('distance', '80');
    rig.type('distance2', '40');
    rig.type('radius', '1');
    rig.type('k-factor', '0.3');
    rig.tab('side-tabs', 'Center');
    await preview();
    expect(lastGhost()).toMatchObject({ distance: 80, distance2: 40, symmetric: false, side: 'center', radius: 1 });
    expect(lastPreview()).toMatchObject({
      extent: { kind: 'two', distance: 80, distance2: 40 }, side: 'center', radius: 1, kFactor: 0.3,
    });
  });

  it('asks for the thickness in a part with no rules, and sends it to be stated with the statement', async () => {
    const rig = mount({ rules: null });
    rig.service.enter();
    expect(rig.shownRole('thickness-wrap')).toBe(true);
    await preview();
    // No thickness yet: no preview, and Apply says why.
    expect(server.count('api/feature-ghost')).toBe(0);
    await rig.apply();
    expect(rig.message()).toBe('Enter the thickness of the sheet.');
    rig.type('thickness', '1.5');
    await preview();
    expect(lastGhost()).toMatchObject({ thickness: '1.5' });
    await rig.apply();
    expect(applies().at(-1)).toEqual({ ...BASE, thickness: '1.5' });
  });

  it('takes a sketch from its timeline row or its wires, and holds Apply while the chosen sketch is empty', async () => {
    const rig = mount({ objects: scene(true) });
    rig.service.enter();
    // The sketch being drawn is the default, and empty.
    expect(rig.chips('profile')).toEqual(['Last Sketch']);
    await rig.apply();
    expect(rig.message()).toBe('Draw the profile in the sketch first.');
    expect(rig.service.handleTimelinePick(scene(true)[1])).toBe(true);
    expect(rig.chips('profile')).toEqual(['Sketch']);
    await preview();
    expect(lastGhost()).toMatchObject({ profile: { filePath: FILE, line: 5 } });
    expect(rig.service.handleSketchPick('hat-wire')).toBe(true);
  });

  it('opens the Rules dialog from its link, and closes', () => {
    const rig = mount();
    rig.service.enter();
    rig.container.querySelector<HTMLElement>('[data-role="edit-rules"]')!.click();
    expect(rig.service.isActive).toBe(false);
    expect(rig.rulesEdits).toHaveLength(1);
  });
});

describe('Contour Flange — along edges', () => {
  it('switches to the rows of edges once an edge is picked: the width, no side, no extent', async () => {
    const rig = mount();
    rig.service.enter();
    rig.service.dialogPanel.armRow('edges');
    expect(rig.channels).toMatchObject({ pickFilter: 'all', pickSketchWires: false });
    await rig.click(edge(3));
    expect(rig.shownRole('width-group')).toBe(true);
    expect(rig.shownRole('extent')).toBe(false);
    expect(rig.shownRole('side-wrap')).toBe(false);
    expect(rig.shownRole('corner-relief-wrap')).toBe(true);
    expect(rig.shownRole('corners')).toBe(false);
    rig.select('placement', 'centred');
    rig.type('width', '50');
    await preview();
    expect(lastGhost()).toMatchObject({ edges: [EDGE], distance: null, side: null, width: 50 });
    expect(lastPreview()).toEqual({
      ...BASE, preview: true, edges: [EDGE], extent: null, placement: { kind: 'centred', width: 50 },
    });
  });

  it('offers the gap and the mitre with several edges, and the corner relief as a dropdown', async () => {
    const rig = mount();
    rig.service.enter();
    rig.service.dialogPanel.armRow('edges');
    await rig.click(edge(3));
    await rig.click(edge(1));
    expect(rig.shownRole('corners')).toBe(true);
    expect(rig.el('corner-relief-choice').querySelector('[data-role="choice-trigger"]')).not.toBeNull();
    rig.type('gap', '0.5');
    const miter = rig.el<HTMLInputElement>('miter');
    miter.checked = false;
    miter.dispatchEvent(new Event('change', { bubbles: true }));
    await preview();
    expect(lastPreview()).toMatchObject({ edges: [EDGE, { ...EDGE, index: 1 }], miter: false, gap: 0.5 });
  });

  it('keeps the edge on show from the preview\'s answer, for the dimensions on the model', async () => {
    server.routes.set('api/feature-ghost', () => ({
      success: true, solids: [{ kind: 'add', meshes: [] }],
      derived: {
        originX: 0, originY: 0, originZ: 2, alongX: 1, alongY: 0, alongZ: 0, outwardX: 0, outwardY: -1, outwardZ: 0,
        upX: 0, upY: 0, upZ: 1, edgeLength: 100, spanStart: 25, spanLength: 50,
      },
    }));
    const rig = mount();
    rig.service.enter();
    rig.service.dialogPanel.armRow('edges');
    await rig.click(edge(3));
    rig.select('placement', 'centred');
    rig.type('width', '50');
    await preview();
    expect(rig.service.getEdgeFrame()).toMatchObject({ edgeLength: 100, spanStart: 25, spanLength: 50 });
    expect(rig.service.getPlacementKind()).toBe('centred');
    rig.service.setSpanWidth(30);
    expect(rig.el<HTMLInputElement>('width').value).toBe('30');
  });
});

describe('Contour Flange — editing a statement', () => {
  const TARGET: FeatureEditTarget = { filePath: FILE, line: 8, column: 2 };
  const INFO = { index: 3, type: 'contour-flange', expectedStatement: 'contourFlange(s).distance(80, 40).side(\'right\')' };
  const parsed = (fields: Partial<ParsedFeatureOf<'contour-flange'>> = {}): ParsedFeatureOf<'contour-flange'> => ({
    feature: 'contour-flange', op: 'add', profileText: 's', edgeText: null,
    extent: { kind: 'two', distanceText: '80', distance2Text: '40' }, side: 'right',
    radiusText: null, kFactorText: null, placement: { kind: 'full' }, miter: true, gapText: null, cornerRelief: null,
    rulesText: null, ...fields,
  });

  it('opens on the statement as written, and rewrites its options without re-sourcing what it keeps', async () => {
    server.routes.set('api/feature/sources', () => ({ ok: true, feature: 'contour-flange', profile: { kind: 'sketch', ...PROFILE } }));
    const rig = mount();
    rig.service.enterEdit(TARGET, parsed(), INFO);
    await vi.advanceTimersByTimeAsync(0);
    // The view rolled back to just before the statement: its own row is the next one.
    rig.service.handleSceneRendered([...scene(), {
      id: 'cf', type: 'contour-flange', name: 'Contour Flange 1', visible: true, ownShapes: [], sourceLocation: at(8, 2),
      sceneShapes: [{ shapeId: 'channel', shapeType: 'solid', meshes: MESH }],
    } as unknown as SceneObjectRender], 1, true);
    await preview();
    expect(rig.panelText()).toContain('Edit contour flange');
    expect(rig.chips('profile')).toEqual(['Last Sketch: s']);
    expect(rig.el<HTMLSelectElement>('direction').value).toBe('two');
    expect(rig.el<HTMLInputElement>('distance2').value).toBe('40');
    expect(rig.shownRole('thickness-wrap')).toBe(false);
    rig.tab('side-tabs', 'Left');
    await preview();
    const edit = sent('api/apply-feature').filter(body => body.edit).at(-1);
    expect(edit).toMatchObject({
      feature: 'contour-flange', edit: TARGET, extent: { kind: 'two', distance: 80, distance2: 40 }, side: 'left',
    });
    expect(edit).not.toHaveProperty('profile');
    expect(edit).not.toHaveProperty('edges');
  });

  it('opens one along edges on its edges as written, with the rows of edges', () => {
    const rig = mount();
    rig.service.enterEdit(TARGET, parsed({ edgeText: 'tb.endEdges(1)', extent: null, side: 'left', placement: { kind: 'centred', widthText: '50' } }), INFO);
    expect(rig.chips('edges')).toEqual(['Current: tb.endEdges(1)']);
    expect(rig.shownRole('width-group')).toBe(true);
    expect(rig.shownRole('side-wrap')).toBe(false);
    expect(rig.el<HTMLInputElement>('width').value).toBe('50');
  });

  it('reads the edges the engine resolved as a chip each, and writes the edge left when one is taken off', async () => {
    server.routes.set('api/feature/sources', () => ({
      ok: true, feature: 'contour-flange', profile: { kind: 'sketch', ...PROFILE },
      edges: { kind: 'entities', entities: [3, 4].map(index => ({ shapeId: 'wall', sub: { type: 'edge', index } })) },
    }));
    const rig = mount();
    rig.service.enterEdit(TARGET, parsed({ edgeText: '[tb.endEdges(1), tb.endEdges(2)]', extent: null, side: 'left' }), INFO);
    // Before the engine answers, the argument as written.
    expect(rig.chips('edges')).toEqual(['Current: [tb.endEdges(1), tb.endEdges(2)]']);
    await vi.advanceTimersByTimeAsync(0);
    rig.service.handleSceneRendered([...scene(), {
      id: 'cf', type: 'contour-flange', name: 'Contour Flange 1', visible: true, ownShapes: [], sourceLocation: at(8, 2),
      sceneShapes: [{ shapeId: 'channel', shapeType: 'solid', meshes: MESH }],
    } as unknown as SceneObjectRender], 1, true);
    await preview();
    expect(rig.chips('edges')).toEqual(['Picked edge', 'Picked edge']);
    // The profile's row is as it was.
    expect(rig.chips('profile')).toEqual(['Last Sketch: s']);
    rig.el('edges-slot').querySelectorAll<HTMLButtonElement>('button[title="Remove this selection"]')[1].click();
    expect(rig.chips('edges')).toEqual(['Picked edge']);
    await preview();
    expect(sent('api/apply-feature').filter(body => body.edit).at(-1)).toMatchObject({
      feature: 'contour-flange', edit: TARGET, edges: [{ kind: 'edge', shapeId: 'wall', index: 3 }],
    });
  });
});
