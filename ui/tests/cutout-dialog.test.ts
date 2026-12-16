// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import { setActivePartProvider, type FeatureEditTarget } from '../src/api';
import type { FeatureLauncher } from '../src/interactive/create-feature/feature-button';
import { CutoutFeatureService } from '../src/interactive/create-feature/cutout-service';
import type { ParsedFeatureOf } from '../src/interactive/feature-dialog-registry';
import type { SceneObjectRender } from '../src/types';
import type { Viewer } from '../src/viewer';
import { FakeSelectionServer } from './fixtures/fake-selection-server';

// The sheet metal Cut-out dialog: `cutout(profile)` cuts a closed sketch
// profile out of the walls of a sheet metal part, projected along its
// sketch's normal and square to the sheet. The Profile row takes a sketch —
// the active one by default, a timeline row or its wires —; Through picks
// every wall along the projection or the first; Scope the parts it cuts.
// The Extent row, each choice drawn as its section, shows only while the
// sketch is tilted to the wall, as the preview says, or as the edited
// statement last built.
//
// The dialog talks to a stubbed network (FakeSelectionServer): it stands on
// the operand-row service.

let server: FakeSelectionServer;
const services: CutoutFeatureService[] = [];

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

/** A tab (the wall), a finished sketch with the closed profile to cut, and — `slots` — another sketch after it. */
function scene(slots = false): SceneObjectRender[] {
  return [
    {
      id: 'tab', type: 'tab', name: 'Tab 1', visible: true, ownShapes: [], sourceLocation: at(4),
      sceneShapes: [{ shapeId: 'wall', shapeType: 'solid', meshes: MESH }],
    },
    {
      id: 'holes', type: 'sketch', name: 'Sketch 2', visible: true, ownShapes: [], sourceLocation: at(5, 10),
      sceneShapes: [{ shapeId: 'holes-wire', shapeType: 'wire', meshes: [{}] }],
    },
    ...(slots ? [{
      id: 'slots', type: 'sketch', name: 'Sketch 3', visible: true, ownShapes: [], sourceLocation: at(6, 10),
      sceneShapes: [{ shapeId: 'slots-wire', shapeType: 'wire', meshes: [{}] }],
    }] : []),
  ] as unknown as SceneObjectRender[];
}

/** The cut-out's own row, as the full scene shows it: `tilted` as its last build said. */
const cutoutRow = (tilted: boolean) => ({
  id: 'co', type: 'cutout', name: 'Cut-out 1', visible: true, ownShapes: [], sourceLocation: at(8, 2),
  sceneShapes: [{ shapeId: 'plate', shapeType: 'solid', meshes: MESH }],
  object: { extrudable: {}, extent: 'near', through: 'first', ...(tilted ? { tilted: true } : {}) },
}) as unknown as SceneObjectRender;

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

function mount(opts: { objects?: SceneObjectRender[] } = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const cell = stubCell();
  const { viewer, channels } = stubViewer();
  const service = new CutoutFeatureService(container, viewer, cell);
  services.push(service);
  service.update(opts.objects ?? scene());
  const el = <T extends HTMLElement = HTMLElement>(role: string) => container.querySelector<T>(`[data-role="${role}"]`)!;
  const shownRole = (role: string) => !el(role).classList.contains('hidden');
  return {
    service, cell, container, channels, el, shownRole,
    panelText: () => container.textContent ?? '',
    chips: (row: 'profile' | 'scope') =>
      [...el(`${row}-slot`).querySelectorAll<HTMLElement>('span.truncate[title]')].map(chip => chip.textContent),
    message: () => container.querySelector('[data-role="message"]')?.textContent ?? '',
    tab: (row: string, label: string) => choicesOf(el(row)).find(b => b.textContent!.trim() === label)!.click(),
    labels: (row: string) => choicesOf(el(row)).map(b => b.textContent!.trim()),
    chosen: (row: string) => choicesOf(el(row)).find(b => b.className.includes('btn-primary'))?.textContent!.trim(),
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

/** The preview's answer: the removed volume, and whether the sketch is tilted to the wall. */
const answer = (tilted: boolean) => () => ({ success: true, solids: [], derived: { tilted } });

const PROFILE = { filePath: FILE, line: 5, column: 10 };

/** The preview request of a new cut-out with every control on its default. */
const GHOST_BASE = {
  feature: 'cutout', profile: { filePath: FILE, line: 5 }, extent: 'union', through: 'all', scope: [],
};

describe('Cut-out — opening from the Sheet Metal menu', () => {
  it('opens on a click of its cell on the last sketch, Profile armed, Extent hidden', () => {
    const rig = mount();
    expect(rig.cell.disabled).toBe(false);
    rig.cell.onClick!();
    expect(rig.service.isActive).toBe(true);
    expect(rig.service.dialogPanel.armedRow).toBe('profile');
    // A sketch's wires are the profile's picks; faces and edges are not.
    expect(rig.channels).toMatchObject({ pickFilter: 'none', pickSketchWires: true });
    expect(rig.chips('profile')).toEqual(['Last Sketch']);
    expect(rig.labels('through-tabs')).toEqual(['All', 'First']);
    expect(rig.chosen('through-tabs')).toBe('All');
    expect(choicesOf(rig.el('through-tabs')).map(b => b.title)).toEqual([
      'Every wall along the projection', 'Only the wall nearest the sketch — .through("first")',
    ]);
    // The Extent choices are there, each drawn — the sheet cut square against the dashed slanted projection — but on show only for a tilted sketch.
    expect(rig.labels('extent-tabs')).toEqual(['Union', 'Near', 'Far', 'Middle']);
    expect(rig.chosen('extent-tabs')).toBe('Union');
    expect(rig.el('extent-tabs').querySelectorAll('svg path[stroke-dasharray]')).toHaveLength(4);
    expect(rig.shownRole('extent-wrap')).toBe(false);
    for (const label of ['Cut-out', 'Profile', 'Through', 'Scope']) {
      expect(rig.panelText()).toContain(label);
    }
    rig.cell.onClick!();
    expect(rig.service.isActive).toBe(false);
  });

  it('has its cell off while the scene holds no sketch', () => {
    const rig = mount({ objects: [] });
    expect(rig.cell.disabled).toBe(true);
    rig.service.update(scene());
    expect(rig.cell.disabled).toBe(false);
  });
});

describe('Cut-out — a new statement', () => {
  it('previews the removed volume and writes cutout(s), every option at its default left out', async () => {
    server.routes.set('api/feature-ghost', answer(false));
    const rig = mount();
    rig.service.enter();
    await preview();
    expect(lastGhost()).toEqual(GHOST_BASE);
    expect(lastPreview()).toEqual({ feature: 'cutout', profile: PROFILE, preview: true });
    await rig.apply();
    expect(applies()).toEqual([{ feature: 'cutout', profile: PROFILE }]);
  });

  it('sends Through and the scope only when they are not the default', async () => {
    const rig = mount();
    rig.service.enter();
    rig.tab('through-tabs', 'First');
    // Scope: a solid in the view.
    rig.service.dialogPanel.armRow('scope');
    rig.service.handleClick('wall', { type: 'face', index: 0 } as never);
    await vi.advanceTimersByTimeAsync(0);
    await preview();
    expect(lastGhost()).toEqual({ ...GHOST_BASE, through: 'first', scope: [{ filePath: FILE, line: 4 }] });
    await rig.apply();
    expect(applies()).toEqual([{ feature: 'cutout', profile: PROFILE, through: 'first', scope: [at(4)] }]);
  });

  it('shows Extent once the preview says the sketch is tilted, and keeps and writes its choice when it is hidden again', async () => {
    let tilted = true;
    server.routes.set('api/feature-ghost', () => answer(tilted)());
    const rig = mount();
    rig.service.enter();
    expect(rig.shownRole('extent-wrap')).toBe(false);
    await preview();
    expect(rig.shownRole('extent-wrap')).toBe(true);
    rig.tab('extent-tabs', 'Middle');
    await preview();
    expect(lastGhost()).toMatchObject({ extent: 'middle' });
    expect(lastPreview()).toEqual({ feature: 'cutout', profile: PROFILE, extent: 'middle', preview: true });
    // Another answer: the sketch lies on the wall after all. The row goes, its choice stays.
    tilted = false;
    rig.tab('through-tabs', 'First');
    await preview();
    expect(rig.shownRole('extent-wrap')).toBe(false);
    expect(rig.chosen('extent-tabs')).toBe('Middle');
    await rig.apply();
    expect(applies().at(-1)).toEqual({ feature: 'cutout', profile: PROFILE, extent: 'middle', through: 'first' });
  });

  it('opens a new dialog with Extent hidden and on Union again', async () => {
    server.routes.set('api/feature-ghost', answer(true));
    const rig = mount();
    rig.service.enter();
    await preview();
    rig.tab('extent-tabs', 'Far');
    rig.service.exit();
    rig.service.enter();
    expect(rig.shownRole('extent-wrap')).toBe(false);
    expect(rig.chosen('extent-tabs')).toBe('Union');
  });

  it('says the engine\'s refusal of the preview, holding Apply', async () => {
    server.routes.set('api/feature-ghost', () => ({ success: false, surface: true, reason: 'The cut-out crosses a bend.' }));
    const rig = mount();
    rig.service.enter();
    await preview();
    expect(rig.message()).toBe('The cut-out crosses a bend.');
    await rig.apply();
    expect(applies()).toEqual([]);
  });

  it('takes a sketch from its timeline row or its wires, and refuses a row that is no sketch in its own words', async () => {
    const rig = mount({ objects: scene(true) });
    rig.service.enter();
    expect(rig.chips('profile')).toEqual(['Last Sketch']);
    expect(rig.service.handleTimelinePick(scene(true)[1])).toBe(true);
    expect(rig.chips('profile')).toEqual(['Sketch']);
    await preview();
    expect(lastGhost()).toMatchObject({ profile: { filePath: FILE, line: 5 } });
    rig.service.dialogPanel.armRow('profile');
    expect(rig.service.handleSketchPick('slots-wire')).toBe(true);
    await preview();
    expect(lastGhost()).toMatchObject({ profile: { filePath: FILE, line: 6 } });
    rig.service.dialogPanel.armRow('profile');
    rig.service.handleTimelinePick(scene(true)[0]);
    expect(rig.message()).toBe('Tab 1 is no sketch — pick the sketch holding the closed profile.');
  });
});

describe('Cut-out — editing a statement', () => {
  const TARGET: FeatureEditTarget = { filePath: FILE, line: 8, column: 2 };
  const INFO = { index: 3, type: 'cutout', expectedStatement: 'cutout(s).extent(\'near\').through(\'first\').scope(tb)' };
  const parsed = (fields: Partial<ParsedFeatureOf<'cutout'>> = {}): ParsedFeatureOf<'cutout'> => ({
    feature: 'cutout', profileText: 's', extent: 'near', through: 'first',
    scopeTexts: ['tb'], scopeRefs: [{ line: 4, column: 0 }], ...fields,
  });
  const SOURCES = {
    ok: true, feature: 'cutout', profile: { kind: 'sketch', ...PROFILE }, scope: [{ kind: 'sketch', ...at(4) }],
  };

  it('opens on the statement as written, Extent on show as it last built, and rewrites only its options', async () => {
    server.routes.set('api/feature/sources', () => SOURCES);
    server.routes.set('api/feature-ghost', answer(true));
    const rig = mount({ objects: [...scene(), cutoutRow(true)] });
    rig.service.enterEdit(TARGET, parsed(), INFO);
    expect(rig.panelText()).toContain('Edit cut-out');
    expect(rig.chips('profile')).toEqual(['Last Sketch: s']);
    expect(rig.shownRole('extent-wrap')).toBe(true);
    expect(rig.chosen('extent-tabs')).toBe('Near');
    expect(rig.chosen('through-tabs')).toBe('First');
    await vi.advanceTimersByTimeAsync(0);
    // The view rolled back to just before the statement.
    rig.service.handleSceneRendered([...scene(), cutoutRow(true)], 1, true);
    await preview();
    expect(lastGhost()).toEqual({
      feature: 'cutout', profile: { filePath: FILE, line: 5 }, extent: 'near', through: 'first',
      scope: [{ filePath: FILE, line: 4 }], exclude: { filePath: FILE, line: 8 },
    });
    rig.tab('extent-tabs', 'Union');
    await preview();
    const edit = sent('api/apply-feature').filter(body => body.edit).at(-1);
    expect(edit).toMatchObject({ feature: 'cutout', edit: TARGET, through: 'first', expectedStatement: INFO.expectedStatement });
    // Union is the default: left out, the server drops the chain. The profile and the scope are the statement's own.
    expect(edit).not.toHaveProperty('extent');
    expect(edit).not.toHaveProperty('profile');
    expect(edit).not.toHaveProperty('scope');
  });

  it('keeps Extent hidden for a statement built on the wall until the preview says the sketch is tilted', async () => {
    server.routes.set('api/feature/sources', () => SOURCES);
    let tilted = false;
    server.routes.set('api/feature-ghost', () => answer(tilted)());
    const rig = mount({ objects: [...scene(), cutoutRow(false)] });
    rig.service.enterEdit(TARGET, parsed({ extent: 'union', through: 'all', scopeTexts: [], scopeRefs: [] }), INFO);
    expect(rig.shownRole('extent-wrap')).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    rig.service.handleSceneRendered([...scene(), cutoutRow(false)], 1, true);
    await preview();
    expect(rig.shownRole('extent-wrap')).toBe(false);
    tilted = true;
    rig.tab('through-tabs', 'First');
    await preview();
    expect(rig.shownRole('extent-wrap')).toBe(true);
  });

  it('re-sources the profile to another sketch, and drops the scope when its chips are taken off', async () => {
    server.routes.set('api/feature/sources', () => SOURCES);
    const rig = mount({ objects: [...scene(), cutoutRow(true)] });
    rig.service.enterEdit(TARGET, parsed(), INFO);
    await vi.advanceTimersByTimeAsync(0);
    rig.service.handleSceneRendered([...scene(), cutoutRow(true)], 1, true);
    await preview();
    expect(rig.service.handleTimelinePick(scene()[1])).toBe(true);
    rig.el('scope-slot').querySelector<HTMLButtonElement>('button[title="Remove this selection"]')!.click();
    await preview();
    const edit = sent('api/apply-feature').filter(body => body.edit).at(-1);
    expect(edit).toMatchObject({ feature: 'cutout', edit: TARGET, profile: PROFILE, scope: [], extent: 'near', through: 'first' });
    expect(lastGhost()).toMatchObject({ scope: [] });
  });
});
