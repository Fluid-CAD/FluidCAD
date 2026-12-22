// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import { setActivePartProvider, type FeatureEditTarget } from '../src/api';
import type { FeatureLauncher } from '../src/interactive/create-feature/feature-button';
import { HemFeatureService } from '../src/interactive/create-feature/hem-service';
import type { FlangeEdgeFrame } from '../src/interactive/create-feature/edge-frames';
import type { TabPlace } from '../src/interactive/create-feature/tab-service';
import type { ParsedFeatureOf } from '../src/interactive/feature-dialog-registry';
import type { SceneObjectRender } from '../src/types';
import type { SelectedEntity, Viewer } from '../src/viewer';
import { FakeSelectionServer } from './fixtures/fake-selection-server';

// The sheet metal Hem dialog: `hem(length, edges)` folds the border of a
// wall back on itself along straight edges — closed, open, teardrop or
// rolled. The Edge row takes edges of a wall as the Flange dialog's does;
// the Type tabs, each drawn as its section, show the sizes the type takes;
// Flip, Position, the flange's Width group, Mitre with several edges, and
// the K-factor and bend relief overrides follow.
//
// The dialog talks to a stubbed network (FakeSelectionServer): it stands on
// the operand-row service. The rules are the page's: the `rulesFor` hook
// stands in for them.

let server: FakeSelectionServer;
const services: HemFeatureService[] = [];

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

const FILE = '/ws/tray.fluid.js';
const at = (line: number, column = 0) => ({ filePath: FILE, line, column });
const MESH = [{ vertices: [0, 0, 0, 1, 0, 0], normals: [], indices: [0, 1] }];
const edge = (index: number, shapeId = 'wall'): SelectedEntity => ({ shapeId, sub: { type: 'edge', index } });

/** The row of a `sheetMetal({ thickness: 2, radius: 1.5, gap: 0.2 })` statement. */
const RULES = {
  id: 'rules', type: 'sheet-metal-rules', name: 'Rules 1', visible: true, ownShapes: [], sceneShapes: [],
  sourceLocation: at(2), object: { thickness: 2, radius: 1.5, gap: 0.2 },
} as unknown as SceneObjectRender;

/** A tab: the wall the hem folds. */
function scene(): SceneObjectRender[] {
  return [{
    id: 'tab', type: 'tab', name: 'Tab 1', visible: true, ownShapes: [], sourceLocation: at(4),
    sceneShapes: [{ shapeId: 'wall', shapeType: 'solid', meshes: MESH }],
  }] as unknown as SceneObjectRender[];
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
  const service = new HemFeatureService(container, viewer, cell, {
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
    chips: () => [...el('edge-slot').querySelectorAll<HTMLElement>('span.truncate[title]')].map(chip => chip.textContent),
    message: () => container.querySelector('[data-role="message"]')?.textContent ?? '',
    tab: (row: string, label: string) => choicesOf(el(row)).find(b => b.textContent!.trim() === label)!.click(),
    labels: (row: string) => choicesOf(el(row)).map(b => b.textContent!.trim()),
    placeholder: (role: string) => el<HTMLInputElement>(role).placeholder,
    type: (role: string, value: string) => {
      el<HTMLInputElement>(role).value = value;
      el<HTMLInputElement>(role).dispatchEvent(new Event('input', { bubbles: true }));
    },
    select: (role: string, value: string) => {
      el<HTMLSelectElement>(role).value = value;
      el<HTMLSelectElement>(role).dispatchEvent(new Event('change', { bubbles: true }));
    },
    toggle: (role: string, on: boolean) => {
      el<HTMLInputElement>(role).checked = on;
      el<HTMLInputElement>(role).dispatchEvent(new Event('change', { bubbles: true }));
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

const EDGE = { kind: 'edge', shapeId: 'wall', index: 3 };

/** What a new hem writes with every control on its default. */
const BASE = {
  feature: 'hem', edges: [EDGE], length: 8, type: 'closed', gap: null, radius: null, angle: null, flip: false,
  position: 'inside', kFactor: null, placement: { kind: 'full' }, relief: null, miter: true,
};

/** The preview request of the same. */
const GHOST_BASE = {
  feature: 'hem', edges: [EDGE], length: 8, type: 'closed', gap: null, radius: null, angle: null, flip: false,
  position: 'inside', kFactor: null, width: null, offset: null, offsetFrom: 'start', inset: null,
  relief: null, reliefDepth: null, reliefWidth: null, miter: true,
};

describe('Hem — opening from the Sheet Metal menu', () => {
  it('opens on a click of its cell, Edge armed, a closed hem 8 long, the four types drawn', () => {
    const rig = mount();
    rig.cell.onClick!();
    expect(rig.service.isActive).toBe(true);
    expect(rig.service.dialogPanel.armedRow).toBe('edge');
    expect(rig.channels).toMatchObject({ pickFilter: 'all', pickSketchWires: false });
    expect(rig.labels('type-tabs')).toEqual(['Closed', 'Open', 'Teardrop', 'Rolled']);
    expect(rig.el('type-tabs').querySelectorAll('svg')).toHaveLength(4);
    expect(rig.labels('position-tabs')).toEqual(['Inside', 'Outside']);
    // Each position is drawn against the dashed plane of the edge.
    expect(rig.el('position-tabs').querySelectorAll('svg path[stroke-dasharray]')).toHaveLength(2);
    expect(rig.el<HTMLInputElement>('length').value).toBe('8');
    // A closed hem: its length and its gap, the rules' minimal gap in the blank field.
    expect(['length-wrap', 'gap-wrap', 'radius-wrap', 'angle-wrap'].map(rig.shownRole)).toEqual([true, true, false, false]);
    expect(rig.placeholder('gap')).toBe('0.2');
    // Mitre waits for several edges.
    expect(rig.shownRole('miter-wrap')).toBe(false);
    for (const label of ['Hem', 'Edge', 'Pick edges of a wall', 'Type', 'Length', 'Flip', 'Position', 'Width', 'Override rules', 'Thickness 2']) {
      expect(rig.panelText()).toContain(label);
    }
    rig.cell.onClick!();
    expect(rig.service.isActive).toBe(false);
  });

  it('holds Apply until an edge is picked', async () => {
    const rig = mount();
    rig.service.enter();
    await rig.apply();
    expect(rig.message()).toBe('Pick the edge of a wall to fold back.');
    expect(applies()).toEqual([]);
  });
});

describe('Hem — the four types', () => {
  it('previews and writes a closed hem with every option at its default', async () => {
    const rig = mount();
    rig.service.enter();
    await rig.click(edge(3));
    await preview();
    expect(lastGhost()).toEqual(GHOST_BASE);
    expect(lastPreview()).toEqual({ ...BASE, preview: true });
    await rig.apply();
    expect(applies()).toEqual([BASE]);
  });

  it('shows the fields each type takes, with what the rules give it, and sends those alone', async () => {
    const rig = mount();
    rig.service.enter();
    await rig.click(edge(3));
    rig.type('gap', '0.5');
    rig.tab('type-tabs', 'Open');
    // An open hem's gap is the thickness unless given.
    expect(rig.placeholder('gap')).toBe('2');
    await preview();
    expect(lastPreview()).toMatchObject({ type: 'open', length: 8, gap: 0.5, radius: null, angle: null });

    rig.tab('type-tabs', 'Teardrop');
    expect(['length-wrap', 'gap-wrap', 'radius-wrap', 'angle-wrap'].map(rig.shownRole)).toEqual([true, true, true, false]);
    // A teardrop curls round the rules' radius, the rules' minimal gap from the wall.
    expect(rig.placeholder('radius')).toBe('1.5');
    expect(rig.placeholder('gap')).toBe('0.2');
    rig.type('radius', '3');
    await preview();
    expect(lastGhost()).toMatchObject({ type: 'teardrop', length: 8, gap: 0.5, radius: 3, angle: null });
    expect(lastPreview()).toMatchObject({ type: 'teardrop', length: 8, gap: 0.5, radius: 3, angle: null });
  });

  it('a roll: no length and no gap, the radius filled with the rules\' and required, the angle written off 270', async () => {
    const rig = mount();
    rig.service.enter();
    await rig.click(edge(3));
    rig.tab('type-tabs', 'Rolled');
    expect(['length-wrap', 'gap-wrap', 'radius-wrap', 'angle-wrap'].map(rig.shownRole)).toEqual([false, false, true, true]);
    expect(rig.el<HTMLInputElement>('radius').value).toBe('1.5');
    expect(rig.el<HTMLInputElement>('angle').value).toBe('270');
    await preview();
    expect(lastPreview()).toEqual({ ...BASE, preview: true, type: 'rolled', length: null, radius: 1.5 });
    rig.type('angle', '300');
    await preview();
    expect(lastGhost()).toMatchObject({ type: 'rolled', length: null, gap: null, radius: 1.5, angle: 300 });
    rig.type('angle', '180');
    await rig.apply();
    expect(rig.message()).toBe('The angle must be more than 180 and less than 360.');
    rig.type('angle', '270');
    rig.type('radius', '');
    await rig.apply();
    expect(rig.message()).toBe('Enter the radius.');
  });

  it('sends flip, position, the width, the mitre of several edges and the overrides', async () => {
    const rig = mount();
    rig.service.enter();
    await rig.click(edge(3));
    await rig.click(edge(1));
    expect(rig.shownRole('miter-wrap')).toBe(true);
    rig.toggle('flip', true);
    rig.tab('position-tabs', 'Outside');
    rig.select('placement', 'centred');
    rig.type('width', '50');
    rig.toggle('miter', false);
    rig.type('k-factor', '0.3');
    await preview();
    expect(lastGhost()).toMatchObject({
      edges: [EDGE, { ...EDGE, index: 1 }], flip: true, position: 'outside', width: 50, miter: false, kFactor: 0.3,
    });
    expect(lastPreview()).toMatchObject({
      edges: [EDGE, { ...EDGE, index: 1 }], flip: true, position: 'outside', placement: { kind: 'centred', width: 50 },
      miter: false, kFactor: 0.3,
    });
  });

  it('keeps the edge on show from the preview\'s answer, for the dimensions on the model', async () => {
    server.routes.set('api/feature-ghost', () => ({
      success: true, solids: [{ kind: 'add', meshes: [] }],
      derived: {
        originX: 0, originY: 60, originZ: 2, alongX: 1, alongY: 0, alongZ: 0, outwardX: 0, outwardY: 1, outwardZ: 0,
        upX: 0, upY: 0, upZ: 1, edgeLength: 100, spanStart: 25, spanLength: 50,
      },
    }));
    const rig = mount();
    rig.service.enter();
    await rig.click(edge(3));
    rig.select('placement', 'centred');
    rig.type('width', '50');
    await preview();
    expect(rig.service.getEdgeFrame()).toMatchObject({ edgeLength: 100, spanStart: 25, spanLength: 50 });
    expect(rig.service.getPlacementKind()).toBe('centred');
    rig.service.setSpanWidth(30);
    expect(rig.el<HTMLInputElement>('width').value).toBe('30');
  });

  it('opens the Rules dialog from its link, and closes', () => {
    const rig = mount();
    rig.service.enter();
    rig.container.querySelector<HTMLElement>('[data-role="edit-rules"]')!.click();
    expect(rig.service.isActive).toBe(false);
    expect(rig.rulesEdits).toHaveLength(1);
  });
});

describe('Hem — editing a statement', () => {
  const TARGET: FeatureEditTarget = { filePath: FILE, line: 8, column: 2 };
  // The hem is the scene's second row: the session rolls back to just before it.
  const INFO = { index: 1, type: 'hem', expectedStatement: 'hem(6, tb.endEdges(3))' };
  const parsed = (fields: Partial<ParsedFeatureOf<'hem'>> = {}): ParsedFeatureOf<'hem'> => ({
    feature: 'hem', edgeText: 'tb.endEdges(3)', lengthText: '6', type: 'closed', gapText: null, radiusText: null,
    angleText: null, flip: false, position: 'inside', kFactorText: null, placement: { kind: 'full' }, relief: null,
    miter: true, rulesText: null, ...fields,
  });

  it('opens on the statement as written, and rewrites its options without re-sourcing what it keeps', async () => {
    server.routes.set('api/feature/sources', () => ({
      ok: true, feature: 'hem', edges: { kind: 'entities', entities: [{ shapeId: 'wall', sub: { type: 'edge', index: 3 } }] },
    }));
    const rig = mount();
    rig.service.enterEdit(TARGET, parsed(), INFO);
    await vi.advanceTimersByTimeAsync(0);
    rig.service.handleSceneRendered([...scene(), {
      id: 'hm', type: 'hem', name: 'Hem 1', visible: true, ownShapes: [], sourceLocation: at(8, 2),
      sceneShapes: [{ shapeId: 'tray', shapeType: 'solid', meshes: MESH }],
    } as unknown as SceneObjectRender], 0, true);
    await preview();
    expect(rig.panelText()).toContain('Edit hem');
    // The edge the argument resolved to reads as a create's pick, the argument as written its tooltip.
    expect(rig.chips()).toEqual(['Edge · Tab 1']);
    expect(rig.el('edge-slot').querySelector('[title="tb.endEdges(3)"]')).not.toBeNull();
    expect(rig.el<HTMLInputElement>('length').value).toBe('6');
    // The preview stands on the edge the statement's argument resolved to.
    expect(lastGhost()).toMatchObject({ edges: [EDGE], length: 6, type: 'closed' });
    expect(server.bodies('api/feature/sources')).toEqual([{ before: { index: 1, type: 'hem', line: 8, column: 2 } }]);
    rig.tab('type-tabs', 'Open');
    await preview();
    const edit = sent('api/apply-feature').filter(body => body.edit).at(-1);
    expect(edit).toMatchObject({ feature: 'hem', edit: TARGET, type: 'open' });
    // The length reads as written, the edges are the statement's own: neither is sent.
    expect(edit).not.toHaveProperty('length');
    expect(edit).not.toHaveProperty('edges');
    rig.type('length', '10');
    await preview();
    expect(sent('api/apply-feature').filter(body => body.edit).at(-1)).toMatchObject({ length: 10 });
  });

  it('opens on a chip per edge of a statement of several, and writes the edge left when one is taken off', async () => {
    server.routes.set('api/feature/sources', () => ({
      ok: true, feature: 'hem', edges: { kind: 'entities', entities: [3, 4].map(index => ({ shapeId: 'wall', sub: { type: 'edge', index } })) },
    }));
    const rig = mount();
    rig.service.enterEdit(TARGET, parsed({ edgeText: '[tb.endEdges(3), tb.endEdges(2)]' }), INFO);
    await vi.advanceTimersByTimeAsync(0);
    rig.service.handleSceneRendered([...scene(), {
      id: 'hm', type: 'hem', name: 'Hem 1', visible: true, ownShapes: [], sourceLocation: at(8, 2),
      sceneShapes: [{ shapeId: 'tray', shapeType: 'solid', meshes: MESH }],
    } as unknown as SceneObjectRender], 0, true);
    await preview();
    expect(rig.chips()).toEqual(['Edge · Tab 1', 'Edge · Tab 1']);
    rig.el('edge-slot').querySelectorAll<HTMLButtonElement>('button[title="Remove this selection"]')[0].click();
    expect(rig.chips()).toEqual(['Edge · Tab 1']);
    await preview();
    expect(sent('api/apply-feature').filter(body => body.edit).at(-1)).toMatchObject({
      feature: 'hem', edit: TARGET, edges: [{ kind: 'edge', shapeId: 'wall', index: 4 }],
      before: { index: 1, type: 'hem', line: 8, column: 2 },
    });
  });

  it('opens a roll on its radius and angle, and a teardrop on its sizes, the overrides open on a K-factor', () => {
    const rig = mount();
    rig.service.enterEdit(TARGET, parsed({ lengthText: null, type: 'rolled', radiusText: '2', angleText: '250' }), INFO);
    expect(['length-wrap', 'gap-wrap', 'radius-wrap', 'angle-wrap'].map(rig.shownRole)).toEqual([false, false, true, true]);
    expect(rig.el<HTMLInputElement>('angle').value).toBe('250');
    rig.service.exit();
    rig.service.enterEdit(TARGET, parsed({ type: 'teardrop', radiusText: '1.5', gapText: '0.5', kFactorText: '0.3', miter: false }), INFO);
    expect(rig.el<HTMLInputElement>('radius').value).toBe('1.5');
    expect(rig.el<HTMLInputElement>('gap').value).toBe('0.5');
    expect(rig.el<HTMLInputElement>('override-toggle').checked).toBe(true);
    // Square ends stated: Mitre is on show, off.
    expect(rig.shownRole('miter-wrap')).toBe(true);
    expect(rig.el<HTMLInputElement>('miter').checked).toBe(false);
  });
});
