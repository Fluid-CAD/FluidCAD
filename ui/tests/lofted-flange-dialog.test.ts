// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Ray, Scene, Vector3 } from 'three';
import { setActivePartProvider, type FeatureEditTarget, type RipPoint } from '../src/api';
import type { FeatureLauncher } from '../src/interactive/create-feature/feature-button';
import { DEFAULT_TOLERANCE_MM, SAME_SKETCH } from '../src/interactive/create-feature/lofted-flange-panel';
import { LoftedFlangeFeatureService } from '../src/interactive/create-feature/lofted-flange-service';
import { RipMarkerOverlay } from '../src/interactive/create-feature/rip-marker-overlay';
import {
  RIP_NEEDS_PROFILE, RIP_OFF_PROFILE, RIP_PROMPT, RipPointLocator, type LineSegment,
} from '../src/interactive/create-feature/rip-point-row';
import type { TabPlace } from '../src/interactive/create-feature/tab-service';
import type { ParsedFeatureOf } from '../src/interactive/feature-dialog-registry';
import type { SceneObjectRender } from '../src/types';
import { TOOL_SYNONYMS } from '../src/ui/quick-find/tool-index';
import type { Viewer } from '../src/viewer';
import { FakeSelectionServer } from './fixtures/fake-selection-server';

// The sheet metal Lofted Flange dialog: `loftedFlange(a, b)` joins two
// sketch profiles on parallel planes with a sheet that unfolds. Profile 1
// and Profile 2 each take a sketch — a timeline row or its wires —, the
// first handing the border to the second; Shape and Facets say how curved
// regions are made and cut; Rip point takes a click on Profile 1 where the
// sheet is split, drawn by a marker on the model; Side says where the
// thickness goes. A part with no rules gets a Thickness field to start it,
// as the Tab dialog does.
//
// The dialog talks to a stubbed network (FakeSelectionServer): it stands on
// the operand-row service. The rules are the page's: the `rulesFor` hook
// stands in for them. Where a click lands on a sketch is the viewport's to
// say: `locateRip` stands in for it.

let server: FakeSelectionServer;
const services: LoftedFlangeFeatureService[] = [];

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

const FILE = '/ws/hopper.fluid.js';
const at = (line: number, column = 0) => ({ filePath: FILE, line, column });

/** The row of a `sheetMetal(2)` statement. */
const RULES = {
  id: 'rules', type: 'sheet-metal-rules', name: 'Rules 1', visible: true, ownShapes: [], sceneShapes: [],
  sourceLocation: at(2), object: { thickness: 2, kFactor: 0.42 },
} as unknown as SceneObjectRender;

/** The lines of a 100 square on the base plane, as its wire draws them: four segments. */
const SQUARE_MESH = {
  vertices: [-50, -50, 0, 50, -50, 0, 50, 50, 0, -50, 50, 0], normals: [], indices: [0, 1, 1, 2, 2, 3, 3, 0],
};

/** Two finished sketches — a square (line 4) and a circle above it (line 5) — and, with `third`, another (line 6). */
function scene(third = false): SceneObjectRender[] {
  return [
    {
      id: 'square', type: 'sketch', name: 'Sketch 1', visible: true, ownShapes: [], sourceLocation: at(4, 10),
      sceneShapes: [{ shapeId: 'square-wire', shapeType: 'wire', meshes: [SQUARE_MESH] }],
    },
    {
      id: 'round', type: 'sketch', name: 'Sketch 2', visible: true, ownShapes: [], sourceLocation: at(5, 10),
      sceneShapes: [{ shapeId: 'round-wire', shapeType: 'wire', meshes: [{}] }],
    },
    ...(third ? [{
      id: 'top', type: 'sketch', name: 'Sketch 3', visible: true, ownShapes: [], sourceLocation: at(6, 10),
      sceneShapes: [{ shapeId: 'top-wire', shapeType: 'wire', meshes: [{}] }],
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

type Rows = 'profile' | 'second' | 'rip';

function mount(opts: { rules?: SceneObjectRender | null; objects?: SceneObjectRender[] } = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const cell = stubCell();
  const page = { rules: opts.rules === undefined ? RULES : opts.rules };
  const rulesEdits: TabPlace[] = [];
  const { viewer, channels } = stubViewer();
  const service = new LoftedFlangeFeatureService(container, viewer, cell, {
    rulesFor: () => page.rules,
    onEditRules: (place) => rulesEdits.push(place),
  });
  services.push(service);
  // Where a click lands on the clicked sketch shape: the test says, and keeps the lines it was asked of.
  const clicked: { at: RipPoint | null; segments: readonly LineSegment[] } = { at: [50, 10, 0], segments: [] };
  service.locateRip = (segments) => {
    clicked.segments = segments;
    return clicked.at;
  };
  const marker = new RipMarkerOverlay(viewer, service);
  service.onRipChanged = () => marker.refresh();
  service.update(opts.objects ?? scene());
  const el = <T extends HTMLElement = HTMLElement>(role: string) => container.querySelector<T>(`[data-role="${role}"]`)!;
  const shownRole = (role: string) => !el(role).classList.contains('hidden');
  const rig = {
    service, cell, container, page, rulesEdits, channels, clicked, marker, el, shownRole,
    panelText: () => container.textContent ?? '',
    chips: (row: Rows) =>
      [...el(`${row}-slot`).querySelectorAll<HTMLElement>('span.truncate[title]')].map(chip => chip.textContent),
    remove: (row: Rows) => el(`${row}-slot`).querySelector<HTMLButtonElement>('button[title="Remove this selection"]')!.click(),
    message: () => container.querySelector('[data-role="message"]')?.textContent ?? '',
    tab: (row: string, label: string) => choicesOf(el(row)).find(b => b.textContent!.trim() === label)!.click(),
    labels: (row: string) => choicesOf(el(row)).map(b => b.textContent!.trim()),
    type: (role: string, value: string) => {
      el<HTMLInputElement>(role).value = value;
      el<HTMLInputElement>(role).dispatchEvent(new Event('input', { bubbles: true }));
    },
    /** A click on a sketch's wire in the viewport. */
    wire: async (shapeId: string) => {
      const taken = service.handleSketchPick(shapeId);
      await vi.advanceTimersByTimeAsync(0);
      return taken;
    },
    /** Both profiles picked: the square, then the circle. */
    pickBoth: async () => {
      await rig.wire('square-wire');
      await rig.wire('round-wire');
    },
    apply: async () => {
      el('apply').click();
      await vi.advanceTimersByTimeAsync(0);
    },
  };
  return rig;
}

const preview = () => vi.advanceTimersByTimeAsync(300);
const sent = (route: string) => server.bodies(route).map(({ activePart: _p, valueScope: _s, ...body }) => body);
const lastPreview = () => sent('api/apply-feature').filter(body => body.preview).at(-1);
const lastGhost = () => sent('api/feature-ghost').at(-1);
const applies = () => sent('api/apply-feature').filter(body => !body.preview);

const FIRST = { filePath: FILE, line: 4, column: 10 };
const SECOND = { filePath: FILE, line: 5, column: 10 };

/** What a new lofted flange writes with every control on its default. */
const BASE = {
  feature: 'lofted-flange', op: 'add', profile: FIRST, second: SECOND,
  facets: null, tolerance: null, rolled: false, rip: null, side: 'outside', kFactor: null,
};

/** The preview request of the same. */
const GHOST_BASE = {
  feature: 'lofted-flange', op: 'add', profile: { filePath: FILE, line: 4 }, second: { filePath: FILE, line: 5 },
  facets: null, tolerance: null, rolled: false, side: 'outside', rip: null, thickness: null,
};

/** The preview's answer for closed profiles: one body, split at `rip`. */
const answered = (rip: RipPoint | null, extra: Record<string, unknown> = {}) => () => ({
  success: true, solids: [{ kind: 'add', meshes: [] }],
  derived: { ...(rip ? { ripX: rip[0], ripY: rip[1], ripZ: rip[2] } : {}), ...extra },
});

describe('Lofted Flange — the Sheet Metal menu and Quick Find', () => {
  const main = readFileSync(resolve(import.meta.dirname, '../src/main.ts'), 'utf8');

  it('has its cell after Contour Flange, at order 35, with its icon', () => {
    expect(main).toMatch(/new LoftedFlangeFeatureService\(container, viewer,\s*sheetMetalMenu\.add\(\{\s*id: 'lofted-flange',\s*label: 'Lofted Flange',\s*iconSrc: iconUrl\('lofted-flange'\),\s*tip: '[^']+',\s*order: 35,/);
    const orders = [...main.matchAll(/sheetMetalMenu\.add\(\{[^}]*?order: (\d+),/g)].map(match => Number(match[1]));
    expect(orders.filter(order => order === 35)).toHaveLength(1);
    expect(orders.indexOf(35)).toBe(orders.indexOf(30) + 1);
    expect(orders.indexOf(40)).toBe(orders.indexOf(35) + 1);
  });

  it('is no wall tool: no lock holds its cell off in a part without rules', () => {
    expect(main).not.toMatch(/SheetMetalToolLock\(\s*\[[^\]]*loftedFlange/);
    const rig = mount({ rules: null });
    expect(rig.cell.disabled).toBe(false);
    expect(rig.cell.blocked).toBeNull();
  });

  it('is found in Quick Find as part:lofted-flange, by what it makes', () => {
    expect(TOOL_SYNONYMS['part:lofted-flange']).toEqual(['transition', 'square to round', 'cone', 'hopper', 'duct']);
  });

  it('has its cell off while the scene holds fewer than two sketches', () => {
    const rig = mount({ objects: [] });
    expect(rig.cell.disabled).toBe(true);
    rig.service.update(scene().slice(0, 1));
    expect(rig.cell.disabled).toBe(true);
    rig.service.update(scene());
    expect(rig.cell.disabled).toBe(false);
  });
});

describe('Lofted Flange — opening and picking the profiles', () => {
  it('opens on a click of its cell with both profile rows empty, Profile 1 armed, every option at its default', () => {
    const rig = mount();
    rig.cell.onClick!();
    expect(rig.service.isActive).toBe(true);
    expect(rig.service.dialogPanel.armedRow).toBe('profile');
    // A sketch's wires are a profile's picks; faces and edges are not.
    expect(rig.channels).toMatchObject({ pickFilter: 'none', pickSketchWires: true });
    expect(rig.chips('profile')).toEqual([]);
    expect(rig.chips('second')).toEqual([]);
    expect(rig.chips('rip')).toEqual([]);
    expect(rig.labels('tabs')).toEqual(['Add', 'New']);
    expect(rig.labels('shape-tabs')).toEqual(['Faceted', 'Rolled']);
    expect(rig.labels('facet-tabs')).toEqual(['Tolerance', 'Count']);
    expect(rig.labels('side-tabs')).toEqual(['Outside', 'Inside', 'Center']);
    // Each side is drawn: the sheet beside the dashed profile.
    expect(rig.el('side-tabs').querySelectorAll('svg path[stroke-dasharray]')).toHaveLength(3);
    // The tolerance is blank, its default the placeholder; the count waits for its tab.
    expect(rig.el<HTMLInputElement>('tolerance').value).toBe('');
    expect(rig.el<HTMLInputElement>('tolerance').placeholder).toBe(String(DEFAULT_TOLERANCE_MM));
    expect(rig.shownRole('tolerance-wrap')).toBe(true);
    expect(rig.shownRole('facets-wrap')).toBe(false);
    for (const label of ['Lofted Flange', 'Profile 1', 'Profile 2', 'Shape', 'Facets', 'Rip point', RIP_PROMPT, 'Side', 'Override rules', 'K-factor']) {
      expect(rig.panelText()).toContain(label);
    }
    // The rows in order: the profiles, Shape, Facets, Rip point, Side, the thickness, the overrides.
    const order = ['profile-slot', 'second-slot', 'shape-tabs', 'facet-tabs', 'rip-slot', 'side-tabs', 'rules-thickness', 'override-toggle']
      .map(role => rig.el(role));
    for (let i = 0; i + 1 < order.length; i++) {
      expect(order[i].compareDocumentPosition(order[i + 1]) & Node.DOCUMENT_POSITION_FOLLOWING, `${i}`).toBeTruthy();
    }
    // The part states rules: their thickness and their K-factor, no field.
    expect(rig.shownRole('thickness-wrap')).toBe(false);
    expect(rig.panelText()).toContain('Thickness 2');
    expect(rig.el<HTMLInputElement>('k-factor').placeholder).toBe('0.42');
    rig.cell.onClick!();
    expect(rig.service.isActive).toBe(false);
  });

  it('takes Profile 1 from a sketch\'s wires, hands the border to Profile 2, and previews once both are picked', async () => {
    const rig = mount();
    rig.service.enter();
    await preview();
    expect(server.count('api/feature-ghost')).toBe(0);
    expect(await rig.wire('square-wire')).toBe(true);
    expect(rig.chips('profile')).toHaveLength(1);
    expect(rig.service.dialogPanel.armedRow).toBe('second');
    await preview();
    // One profile is no transition yet.
    expect(server.count('api/feature-ghost')).toBe(0);
    await rig.apply();
    expect(rig.message()).toBe('Pick the sketch of the second profile, on a parallel plane.');
    // The second from its timeline row.
    expect(rig.service.handleTimelinePick(scene()[1])).toBe(true);
    expect(rig.chips('second')).toHaveLength(1);
    await preview();
    expect(lastGhost()).toEqual(GHOST_BASE);
    expect(lastPreview()).toEqual({ ...BASE, preview: true });
    await rig.apply();
    expect(applies()).toEqual([BASE]);
  });

  it('refuses the same sketch for both profiles, and a timeline row that is no sketch', async () => {
    const rig = mount();
    rig.service.enter();
    await rig.wire('square-wire');
    await rig.wire('square-wire');
    expect(rig.message()).toBe(SAME_SKETCH);
    expect(rig.chips('second')).toEqual([]);
    rig.service.handleTimelinePick({ id: 'x', type: 'extrude', name: 'Extrude 1' } as unknown as SceneObjectRender);
    expect(rig.message()).toBe('Extrude 1 is no sketch — pick the sketch holding the second profile.');
    // Back on Profile 1, the second's sketch is refused the same way.
    await rig.wire('round-wire');
    rig.service.dialogPanel.armRow('profile');
    await rig.wire('round-wire');
    expect(rig.message()).toBe(SAME_SKETCH);
    await rig.apply();
    expect(applies()).toEqual([BASE]);
  });

  it('names the profiles in the order of their rows, whichever sketch was drawn first', async () => {
    const rig = mount();
    rig.service.enter();
    await rig.wire('round-wire');
    await rig.wire('square-wire');
    await preview();
    expect(lastGhost()).toMatchObject({ profile: { filePath: FILE, line: 5 }, second: { filePath: FILE, line: 4 } });
    expect(lastPreview()).toMatchObject({ profile: SECOND, second: FIRST });
  });

  it('holds Apply while a chosen sketch is empty', async () => {
    const drawn = [...scene(), {
      id: 'drawn', type: 'sketch', name: 'Sketch 3', visible: true, ownShapes: [], sourceLocation: at(6, 10), sceneShapes: [],
    } as unknown as SceneObjectRender];
    const rig = mount({ objects: drawn });
    rig.service.enter();
    await rig.wire('square-wire');
    expect(rig.service.handleTimelinePick(drawn[2])).toBe(true);
    await preview();
    expect(server.count('api/feature-ghost')).toBe(0);
    await rig.apply();
    expect(rig.message()).toBe('Draw the profile in the sketch first.');
    expect(applies()).toEqual([]);
  });
});

describe('Lofted Flange — the options', () => {
  it('sends Rolled, each side, a body of its own and the K-factor', async () => {
    const rig = mount();
    rig.service.enter();
    await rig.pickBoth();
    rig.tab('shape-tabs', 'Rolled');
    rig.tab('side-tabs', 'Inside');
    rig.tab('tabs', 'New');
    rig.type('k-factor', '0.3');
    await preview();
    expect(lastGhost()).toEqual({ ...GHOST_BASE, op: 'new', rolled: true, side: 'inside' });
    expect(lastPreview()).toEqual({ ...BASE, preview: true, op: 'new', rolled: true, side: 'inside', kFactor: 0.3 });
    // The Facets row stays on show rolled: regions that are no cone stay faceted.
    expect(rig.shownRole('tolerance-wrap')).toBe(true);
    rig.tab('side-tabs', 'Center');
    await preview();
    expect(lastGhost()).toMatchObject({ side: 'center' });
    expect(lastPreview()).toMatchObject({ side: 'center' });
  });

  it('writes a tolerance only when one is typed: blank and the default typed out send none', async () => {
    const rig = mount();
    rig.service.enter();
    await rig.pickBoth();
    await preview();
    expect(lastPreview()).toMatchObject({ tolerance: null, facets: null });
    rig.type('tolerance', String(DEFAULT_TOLERANCE_MM));
    await preview();
    expect(lastPreview()).toMatchObject({ tolerance: null, facets: null });
    expect(lastGhost()).toMatchObject({ tolerance: null, facets: null });
    rig.type('tolerance', '0.25');
    await preview();
    expect(lastPreview()).toMatchObject({ tolerance: 0.25, facets: null });
    expect(lastGhost()).toMatchObject({ tolerance: 0.25, facets: null });
    rig.type('tolerance', '0');
    await rig.apply();
    expect(rig.message()).toBe('The tolerance must be greater than 0.');
  });

  it('writes a count in place of the tolerance, a whole number of 1 or more', async () => {
    const rig = mount();
    rig.service.enter();
    await rig.pickBoth();
    rig.type('tolerance', '0.25');
    rig.tab('facet-tabs', 'Count');
    expect(rig.shownRole('facets-wrap')).toBe(true);
    expect(rig.shownRole('tolerance-wrap')).toBe(false);
    expect(rig.el<HTMLInputElement>('facets').value).toBe('12');
    await preview();
    expect(lastPreview()).toMatchObject({ facets: 12, tolerance: null });
    expect(lastGhost()).toMatchObject({ facets: 12, tolerance: null });
    rig.type('facets', '8');
    await preview();
    expect(lastPreview()).toMatchObject({ facets: 8, tolerance: null });
    rig.type('facets', '2.5');
    await rig.apply();
    expect(rig.message()).toBe('The number of facets must be a whole number.');
    rig.type('facets', '0');
    await rig.apply();
    expect(rig.message()).toBe('The number of facets must be at least 1.');
    rig.type('facets', '');
    await rig.apply();
    expect(rig.message()).toBe('Enter the number of facets.');
    // Back on Tolerance, the typed tolerance is the one written.
    rig.tab('facet-tabs', 'Tolerance');
    await preview();
    expect(lastPreview()).toMatchObject({ facets: null, tolerance: 0.25 });
  });

  it('writes everything at once', async () => {
    const rig = mount();
    rig.service.enter();
    await rig.pickBoth();
    rig.tab('facet-tabs', 'Count');
    rig.tab('shape-tabs', 'Rolled');
    rig.tab('side-tabs', 'Inside');
    rig.tab('tabs', 'New');
    rig.type('k-factor', '0.4');
    rig.service.dialogPanel.armRow('rip');
    rig.clicked.at = [50, 0, 0];
    await rig.wire('square-wire');
    await rig.apply();
    expect(applies()).toEqual([{
      ...BASE, op: 'new', facets: 12, rolled: true, rip: [50, 0, 0], side: 'inside', kFactor: 0.4,
    }]);
  });
});

describe('Lofted Flange — the rip point and its marker', () => {
  it('takes a click on Profile 1\'s sketch as the point of it under the pointer, shows it as a chip and sends it', async () => {
    server.routes.set('api/feature-ghost', (body) => answered(body.rip ?? [0, -50, 0])());
    const rig = mount();
    rig.service.enter();
    await rig.pickBoth();
    await preview();
    // No point picked: the marker stands where the preview says the sheet is split by default.
    expect(lastGhost()).toMatchObject({ rip: null });
    expect(rig.marker.markerAt()).toEqual([0, -50, 0]);
    rig.el('rip-slot').click();
    expect(rig.service.dialogPanel.armedRow).toBe('rip');
    // A sketch's wires are the rip's picks too.
    expect(rig.channels).toMatchObject({ pickFilter: 'none', pickSketchWires: true });
    rig.clicked.at = [50, 12.345, 0];
    expect(await rig.wire('square-wire')).toBe(true);
    // The pointer is read against the lines the clicked shape draws.
    expect(rig.clicked.segments).toEqual([
      [-50, -50, 0, 50, -50, 0], [50, -50, 0, 50, 50, 0], [50, 50, 0, -50, 50, 0], [-50, 50, 0, -50, -50, 0],
    ]);
    expect(rig.chips('rip')).toEqual(['50, 12.345, 0']);
    // The marker moves to the picked point at once, ahead of the preview.
    expect(rig.marker.markerAt()).toEqual([50, 12.345, 0]);
    await preview();
    expect(lastGhost()).toEqual({ ...GHOST_BASE, rip: [50, 12.345, 0] });
    expect(lastPreview()).toEqual({ ...BASE, preview: true, rip: [50, 12.345, 0] });
    expect(rig.marker.markerAt()).toEqual([50, 12.345, 0]);
    // The profiles keep their sketches: the click was the rip's.
    expect(rig.chips('profile')).toHaveLength(1);
    expect(rig.chips('second')).toHaveLength(1);
  });

  it('goes back to the default place on the chip\'s ✕, and the marker with it', async () => {
    server.routes.set('api/feature-ghost', (body) => answered(body.rip ?? [0, -50, 0])());
    const rig = mount();
    rig.service.enter();
    await rig.pickBoth();
    rig.service.dialogPanel.armRow('rip');
    await rig.wire('square-wire');
    await preview();
    expect(rig.marker.markerAt()).toEqual([50, 10, 0]);
    rig.remove('rip');
    expect(rig.chips('rip')).toEqual([]);
    expect(rig.panelText()).toContain(RIP_PROMPT);
    await preview();
    expect(lastGhost()).toMatchObject({ rip: null });
    expect(lastPreview()).toMatchObject({ rip: null });
    expect(rig.marker.markerAt()).toEqual([0, -50, 0]);
  });

  it('draws the marker in the scene, and takes it away for open profiles, a refusal and a closed dialog', async () => {
    const rig = mount();
    const drawn = () => (rig.service as unknown as { viewer: Viewer }).viewer.sceneContext.scene.children.filter(child => child.name === 'lofted-flange-rip');
    server.routes.set('api/feature-ghost', answered([0, -50, 0]));
    rig.service.enter();
    await rig.pickBoth();
    await preview();
    expect(drawn()).toHaveLength(1);
    expect(drawn()[0].position.toArray()).toEqual([0, -50, 0]);
    // Open profiles are split nowhere: the preview reports no rip, and no marker stands — a picked point's neither.
    server.routes.set('api/feature-ghost', answered(null));
    rig.service.dialogPanel.armRow('rip');
    await rig.wire('square-wire');
    await preview();
    expect(rig.marker.markerAt()).toBeNull();
    expect(drawn()).toHaveLength(0);
    server.routes.set('api/feature-ghost', answered([50, 10, 0]));
    rig.tab('side-tabs', 'Inside');
    await preview();
    expect(drawn()).toHaveLength(1);
    rig.service.exit();
    expect(rig.marker.markerAt()).toBeNull();
    expect(drawn()).toHaveLength(0);
  });

  it('refuses a click before Profile 1 is chosen, and one on another sketch', async () => {
    const rig = mount();
    rig.service.enter();
    rig.service.dialogPanel.armRow('rip');
    await rig.wire('square-wire');
    expect(rig.message()).toBe(RIP_NEEDS_PROFILE);
    rig.service.dialogPanel.armRow('profile');
    await rig.pickBoth();
    rig.service.dialogPanel.armRow('rip');
    await rig.wire('round-wire');
    expect(rig.message()).toBe(RIP_OFF_PROFILE);
    expect(rig.chips('rip')).toEqual([]);
    // A timeline row is no point.
    rig.service.handleTimelinePick(scene()[0]);
    expect(rig.message()).toBe('Sketch 1 gives no rip point — click Profile 1\'s sketch in the viewport where the sheet is split.');
  });

  it('takes the point out when Profile 1 becomes another sketch', async () => {
    const rig = mount({ objects: scene(true) });
    rig.service.enter();
    await rig.pickBoth();
    rig.service.dialogPanel.armRow('rip');
    await rig.wire('square-wire');
    expect(rig.chips('rip')).toEqual(['50, 10, 0']);
    rig.service.dialogPanel.armRow('profile');
    await rig.wire('top-wire');
    expect(rig.chips('rip')).toEqual([]);
    await preview();
    expect(lastPreview()).toMatchObject({ profile: { filePath: FILE, line: 6, column: 10 }, rip: null });
  });

  it('reads the point of the clicked lines nearest the pointer\'s ray, to three decimals', () => {
    const segments = RipPointLocator.segmentsOf('square-wire', scene());
    expect(segments).toHaveLength(4);
    // Looking straight down at x = 49.2, y = 12.34567: the right side is nearest.
    const down = new Ray(new Vector3(49.2, 12.34567, 100), new Vector3(0, 0, -1));
    expect(RipPointLocator.nearest(down, segments)).toEqual([50, 12.346, 0]);
    // Past a corner the point stays on the lines.
    expect(RipPointLocator.nearest(new Ray(new Vector3(70, 80, 100), new Vector3(0, 0, -1)), segments)).toEqual([50, 50, 0]);
    expect(RipPointLocator.nearest(down, [])).toBeNull();
    expect(RipPointLocator.segmentsOf('round-wire', scene())).toEqual([]);
  });
});

describe('Lofted Flange — the thickness', () => {
  it('asks for the thickness in a part with no rules, and sends it to be stated with the statement', async () => {
    const rig = mount({ rules: null });
    rig.service.enter();
    await rig.pickBoth();
    expect(rig.shownRole('thickness-wrap')).toBe(true);
    expect(rig.shownRole('rules-thickness')).toBe(false);
    await preview();
    // No thickness yet: no preview, and Apply says why.
    expect(server.count('api/feature-ghost')).toBe(0);
    await rig.apply();
    expect(rig.message()).toBe('Enter the thickness of the sheet.');
    rig.type('thickness', '1.5');
    await preview();
    expect(lastGhost()).toEqual({ ...GHOST_BASE, thickness: '1.5' });
    await rig.apply();
    expect(applies().at(-1)).toEqual({ ...BASE, thickness: '1.5' });
  });

  it('shows the rules\' thickness with the link to the Rules dialog where the part states rules, and sends none', async () => {
    const rig = mount();
    rig.service.enter();
    await rig.pickBoth();
    expect(rig.shownRole('thickness-wrap')).toBe(false);
    expect(rig.shownRole('rules-thickness')).toBe(true);
    expect(rig.el('rules-thickness-value').textContent).toBe('2 mm (rules)');
    await rig.apply();
    expect(applies().at(-1)).not.toHaveProperty('thickness');
    rig.service.enter();
    rig.container.querySelector<HTMLElement>('[data-role="edit-rules"]')!.click();
    expect(rig.service.isActive).toBe(false);
    expect(rig.rulesEdits).toHaveLength(1);
  });
});

describe('Lofted Flange — what the preview says', () => {
  it('shows a refusal in the dialog and holds Apply until the rows change', async () => {
    server.routes.set('api/feature-ghost', () => ({ error: 'refused', success: false, reason: 'Both profiles must be open, or both closed.', surface: true }));
    const rig = mount();
    rig.service.enter();
    await rig.pickBoth();
    await preview();
    expect(rig.message()).toBe('Both profiles must be open, or both closed.');
    await rig.apply();
    expect(applies()).toEqual([]);
    expect(rig.message()).toBe('Both profiles must be open, or both closed.');
    // Another choice is asked again, and applies once the engine takes it.
    server.routes.set('api/feature-ghost', answered([0, -50, 0]));
    rig.tab('side-tabs', 'Inside');
    await preview();
    expect(rig.message()).toBe('');
    await rig.apply();
    expect(applies()).toHaveLength(1);
  });

  it('refuses a value Apply would refuse in the preview, in its words, until the value reads', async () => {
    const rig = mount();
    rig.service.enter();
    await rig.pickBoth();
    rig.tab('facet-tabs', 'Count');
    await preview();
    expect(lastGhost()).toMatchObject({ facets: 12 });
    const asked = { previews: sent('api/apply-feature').length, ghosts: server.count('api/feature-ghost') };
    rig.type('facets', '0');
    await preview();
    // Nothing asked of the engine, and the dialog says what Apply says.
    expect(rig.message()).toBe('The number of facets must be at least 1.');
    expect(sent('api/apply-feature')).toHaveLength(asked.previews);
    expect(server.count('api/feature-ghost')).toBe(asked.ghosts);
    await rig.apply();
    expect(applies()).toEqual([]);
    expect(rig.message()).toBe('The number of facets must be at least 1.');
    rig.type('facets', '3');
    await preview();
    expect(rig.message()).toBe('');
    expect(lastGhost()).toMatchObject({ facets: 3 });
  });

  it('shows what a region asked rolled that stays faceted is told, as a note that holds nothing', async () => {
    const warning = 'A curved region is no cone: it stays faceted.';
    server.routes.set('api/feature-ghost', (body) => answered([0, -50, 0], body.rolled ? { warning } : {})());
    const rig = mount();
    rig.service.enter();
    await rig.pickBoth();
    await preview();
    expect(rig.shownRole('rolled-note')).toBe(false);
    rig.tab('shape-tabs', 'Rolled');
    await preview();
    expect(rig.shownRole('rolled-note')).toBe(true);
    expect(rig.el('rolled-note').textContent).toBe(warning);
    expect(rig.message()).toBe('');
    await rig.apply();
    expect(applies()).toEqual([{ ...BASE, rolled: true }]);
    // Faceted again, the note goes.
    rig.service.enter();
    await rig.pickBoth();
    await preview();
    expect(rig.shownRole('rolled-note')).toBe(false);
  });
});

describe('Lofted Flange — editing a statement', () => {
  const TARGET: FeatureEditTarget = { filePath: FILE, line: 8, column: 2 };
  const INFO = { index: 3, type: 'lofted-flange', expectedStatement: 'loftedFlange(a, b).facets(12).rolled().rip([50, 0, 0]).side(\'inside\').kFactor(0.4)' };
  const parsed = (fields: Partial<ParsedFeatureOf<'lofted-flange'>> = {}): ParsedFeatureOf<'lofted-flange'> => ({
    feature: 'lofted-flange', op: 'add', profileText: 'a', secondText: 'b', facetsText: '12', toleranceText: null,
    rolled: true, ripText: '[50, 0, 0]', rip: [50, 0, 0], side: 'inside', kFactorText: '0.4', rulesText: null, ...fields,
  });
  /** The scene rolled back to just before the statement, whose own row — as it last built — is the next one. */
  const boundary = (objects = scene()) => [...objects, {
    id: 'lfg', type: 'lofted-flange', name: 'Lofted Flange 1', visible: true, ownShapes: [], sourceLocation: at(8, 2),
    sceneShapes: [], object: { builtRip: [50, 0.2, 0] },
  } as unknown as SceneObjectRender];

  async function open(rig: ReturnType<typeof mount>, fields: Partial<ParsedFeatureOf<'lofted-flange'>> = {}, objects = scene()) {
    rig.service.update(boundary(objects));
    rig.service.enterEdit(TARGET, parsed(fields), INFO);
    await vi.advanceTimersByTimeAsync(0);
    // The view rolled back to just before the statement: the row before its own is the last one built.
    rig.service.handleSceneRendered(boundary(objects), objects.length - 1, true);
    await preview();
  }
  const lastEdit = () => sent('api/apply-feature').filter(body => body.edit).at(-1);

  beforeEach(() => {
    server.routes.set('api/feature/sources', () => ({
      ok: true, feature: 'lofted-flange', profile: { kind: 'sketch', ...FIRST }, second: { kind: 'sketch', ...SECOND },
    }));
  });

  it('opens on the statement as written: the profiles as the sketches they are, the rip as its point, every option', async () => {
    const rig = mount();
    await open(rig);
    expect(rig.panelText()).toContain('Edit lofted flange');
    // The engine named both sketches: the rows read as a create's chips, not "Current: …".
    expect(rig.chips('profile')).toHaveLength(1);
    expect(rig.chips('second')).toHaveLength(1);
    expect([...rig.chips('profile'), ...rig.chips('second')].some(label => label!.startsWith('Current'))).toBe(false);
    expect(rig.chips('rip')).toEqual(['50, 0, 0']);
    expect(rig.el<HTMLInputElement>('facets').value).toBe('12');
    expect(rig.shownRole('facets-wrap')).toBe(true);
    expect(rig.el<HTMLInputElement>('k-factor').value).toBe('0.4');
    expect(rig.el<HTMLInputElement>('override-toggle').checked).toBe(true);
    // An existing statement takes no thickness of its own.
    expect(rig.shownRole('thickness-wrap')).toBe(false);
    // The preview reads the statement's own sketches and its rip.
    expect(lastGhost()).toEqual({ ...GHOST_BASE, facets: 12, rolled: true, side: 'inside', rip: [50, 0, 0] });
    // Untouched, the edit restates the options and keeps the profiles and the rip as written.
    const edit = lastEdit();
    expect(edit).toMatchObject({
      feature: 'lofted-flange', edit: TARGET, op: 'add', facets: 12, tolerance: null, rolled: true, rip: 'keep', side: 'inside', kFactor: 0.4,
    });
    expect(edit).not.toHaveProperty('profile');
    expect(edit).not.toHaveProperty('second');
    expect(edit).not.toHaveProperty('thickness');
  });

  it('opens on the statement\'s own arguments before the engine names them, and marks where it last split the sheet', async () => {
    server.routes.delete('api/feature/sources');
    const rig = mount();
    await open(rig, { ripText: null, rip: null });
    expect(rig.chips('profile')).toEqual(['Last Sketch: a']);
    expect(rig.chips('second')).toEqual(['Last Sketch: b']);
    expect(rig.chips('rip')).toEqual([]);
    // No preview yet (the sketches are not known): the marker is where the statement split it when it built.
    expect(server.count('api/feature-ghost')).toBe(0);
    expect(rig.marker.markerAt()).toEqual([50, 0.2, 0]);
    // No rip written, none to keep.
    expect(lastEdit()).toMatchObject({ rip: null });
  });

  it('changes an option and writes it back, the tolerance in the count\'s place', async () => {
    const rig = mount();
    await open(rig);
    rig.tab('facet-tabs', 'Tolerance');
    rig.type('tolerance', '0.2');
    rig.tab('shape-tabs', 'Faceted');
    rig.tab('side-tabs', 'Outside');
    await preview();
    expect(lastEdit()).toMatchObject({ facets: null, tolerance: 0.2, rolled: false, side: 'outside', rip: 'keep', kFactor: 0.4 });
    await rig.apply();
    expect(applies().at(-1)).toMatchObject({ edit: TARGET, tolerance: 0.2, expectedStatement: INFO.expectedStatement });
  });

  it('re-sources either profile to another sketch, and leaves the other as written', async () => {
    const rig = mount();
    await open(rig, { ripText: null, rip: null }, scene(true));
    rig.service.dialogPanel.armRow('second');
    await rig.wire('top-wire');
    await preview();
    const second = lastEdit();
    expect(second).toMatchObject({ second: { filePath: FILE, line: 6, column: 10 } });
    expect(second).not.toHaveProperty('profile');
    expect(lastGhost()).toMatchObject({ profile: { filePath: FILE, line: 4 }, second: { filePath: FILE, line: 6 } });
    // Its ✕ undoes the re-pick: the statement's own sketch again.
    rig.remove('second');
    await preview();
    expect(lastEdit()).not.toHaveProperty('second');
    // The first profile to the third sketch; the second's sketch is refused for it.
    rig.service.dialogPanel.armRow('profile');
    await rig.wire('round-wire');
    expect(rig.message()).toBe(SAME_SKETCH);
    await rig.wire('top-wire');
    await preview();
    const first = lastEdit();
    expect(first).toMatchObject({ profile: { filePath: FILE, line: 6, column: 10 } });
    expect(first).not.toHaveProperty('second');
  });

  it('clears the rip with its ✕, and moves it with a click on Profile 1', async () => {
    const rig = mount();
    await open(rig);
    rig.remove('rip');
    expect(rig.chips('rip')).toEqual([]);
    await preview();
    expect(lastEdit()).toMatchObject({ rip: null });
    expect(lastGhost()).toMatchObject({ rip: null });
    rig.service.dialogPanel.armRow('rip');
    rig.clicked.at = [-50, 5, 0];
    await rig.wire('square-wire');
    expect(rig.chips('rip')).toEqual(['-50, 5, 0']);
    await preview();
    expect(lastEdit()).toMatchObject({ rip: [-50, 5, 0] });
    expect(lastGhost()).toMatchObject({ rip: [-50, 5, 0] });
  });

  it('keeps a rip the dialog cannot show as written, until it is taken out', async () => {
    const rig = mount();
    await open(rig, { ripText: 'start', rip: null });
    expect(rig.chips('rip')).toEqual(['Current: start']);
    expect(lastEdit()).toMatchObject({ rip: 'keep' });
    expect(lastGhost()).toMatchObject({ rip: null });
    rig.remove('rip');
    await preview();
    expect(lastEdit()).toMatchObject({ rip: null });
  });

  it('takes the written rip out when Profile 1 is re-sourced: it was a point of the other sketch', async () => {
    const rig = mount();
    await open(rig, {}, scene(true));
    rig.service.dialogPanel.armRow('profile');
    await rig.wire('top-wire');
    expect(rig.chips('rip')).toEqual([]);
    await preview();
    expect(lastEdit()).toMatchObject({ profile: { filePath: FILE, line: 6, column: 10 }, rip: null });
  });
});
