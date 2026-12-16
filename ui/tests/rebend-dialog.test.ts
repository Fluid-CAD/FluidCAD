// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import { setActivePartProvider, type FeatureEditTarget } from '../src/api';
import type { FeatureLauncher } from '../src/interactive/create-feature/feature-button';
import { RebendFeatureService } from '../src/interactive/create-feature/rebend-service';
import { EMPTY_UNBEND } from '../src/interactive/create-feature/unbend-choice-row';
import type { SceneObjectRender } from '../src/types';
import type { Viewer } from '../src/viewer';
import { FakeSelectionServer } from './fixtures/fake-selection-server';

// The sheet metal Rebend dialog: `rebend(ub)` folds back the bends an
// unbend laid flat. Its one row chooses the unbend among those no rebend
// folds back yet — the nearest by default — in its dropdown or by an
// unbend's timeline row; the view takes no pick. An edit opens on the
// statement's own unbend, offered even though this rebend folds it back.
//
// The dialog talks to a stubbed network (FakeSelectionServer): it stands on
// the operand-row service.

let server: FakeSelectionServer;
const services: RebendFeatureService[] = [];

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

const row = (id: string, type: string, name: string, line: number, object?: object) => ({
  id, type, name, visible: true, ownShapes: [], sourceLocation: at(line, 2),
  sceneShapes: [{ shapeId: `${id}-solid`, shapeType: 'solid', meshes: MESH }], ...(object ? { object } : {}),
}) as unknown as SceneObjectRender;

const TAB = row('tab', 'tab', 'Tab 1', 4);
/** Two unbends no rebend folds back yet, and one folded back already. */
const FIRST = row('u1', 'unbend', 'Unbend 1', 6, { open: true });
const CLOSED = row('u2', 'unbend', 'Unbend 2', 7, {});
const LAST = row('u3', 'unbend', 'Flat', 9, { open: true });
const scene = () => [TAB, FIRST, CLOSED, LAST];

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

function mount(objects: SceneObjectRender[] = scene()) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const cell = stubCell();
  const { viewer, channels } = stubViewer();
  const service = new RebendFeatureService(container, viewer, cell);
  services.push(service);
  service.update(objects);
  const el = <T extends HTMLElement = HTMLElement>(role: string) => container.querySelector<T>(`[data-role="${role}"]`)!;
  const options = () => [...el('unbend-menu').querySelectorAll<HTMLButtonElement>('[role="option"]')];
  return {
    service, cell, container, channels, el,
    panelText: () => container.textContent ?? '',
    chosen: () => el('unbend-menu').querySelector('[data-role="choice-trigger"]')?.textContent?.trim() ?? null,
    options: () => options().map(option => option.textContent!.trim()),
    choose: (label: string) => options().find(option => option.textContent!.trim() === label)!.click(),
    message: () => container.querySelector('[data-role="message"]')?.textContent ?? '',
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
const lastEdit = () => sent('api/apply-feature').filter(body => body.edit).at(-1);

describe('Rebend — opening from the Sheet Metal menu', () => {
  it('opens on a click of its cell on the nearest open unbend, the view taking no pick', () => {
    const rig = mount();
    expect(rig.cell.disabled).toBe(false);
    rig.cell.onClick!();
    expect(rig.service.isActive).toBe(true);
    expect(rig.service.dialogPanel.armedRow).toBe('unbend');
    expect(rig.channels).toMatchObject({ pickFilter: 'none' });
    expect(rig.panelText()).toContain('Rebend');
    // The unbend a rebend folds back already is not offered.
    expect(rig.options()).toEqual(['Unbend 1 — line 6', 'Flat — line 9']);
    expect(rig.chosen()).toBe('Flat — line 9');
    // Its Unbend row is laid out as the other dialogs' dropdown rows: a label over the dropdown, no frame.
    const row = rig.el('unbend-menu').parentElement!;
    expect([...row.classList].filter(name => /^(-?m-|p-|border|rounded)/.test(name))).toEqual([]);
    expect(row.dataset.armed).toBe('true');
  });

  it('has its cell off while no unbend is open, and says so if opened anyway', async () => {
    const rig = mount([TAB, CLOSED]);
    expect(rig.cell.disabled).toBe(true);
    rig.service.enter();
    expect(rig.el('unbend-empty').classList.contains('hidden')).toBe(false);
    await rig.apply();
    expect(applies()).toEqual([]);
    expect(rig.message()).toBe(EMPTY_UNBEND);
  });
});

describe('Rebend — a new statement', () => {
  it('previews the nearest unbend folded back and writes rebend() over it', async () => {
    const rig = mount();
    rig.service.enter();
    await preview();
    expect(lastGhost()).toEqual({ feature: 'rebend', unbend: { filePath: FILE, line: 9 } });
    expect(lastPreview()).toEqual({ feature: 'rebend', unbend: at(9, 2), preview: true });
    await rig.apply();
    expect(applies()).toEqual([{ feature: 'rebend', unbend: at(9, 2) }]);
  });

  it('takes another unbend from its dropdown or its timeline row, and refuses a closed unbend and a row that is none', async () => {
    const rig = mount();
    rig.service.enter();
    rig.el('unbend-menu').querySelector<HTMLButtonElement>('[data-role="choice-trigger"]')!.click();
    rig.choose('Unbend 1 — line 6');
    await preview();
    expect(lastGhost()).toEqual({ feature: 'rebend', unbend: { filePath: FILE, line: 6 } });
    expect(rig.service.handleTimelinePick(LAST)).toBe(true);
    expect(rig.chosen()).toBe('Flat — line 9');
    await preview();
    expect(lastGhost()).toEqual({ feature: 'rebend', unbend: { filePath: FILE, line: 9 } });
    rig.service.handleTimelinePick(CLOSED);
    expect(rig.message()).toBe('Unbend 2 is folded back already, or written after this rebend — choose an open unbend before it.');
    rig.service.handleTimelinePick(TAB);
    expect(rig.message()).toBe('Tab 1 is no unbend — pick the row of an unbend to fold back.');
  });

  it('says the engine\'s refusal of the preview, holding Apply', async () => {
    server.routes.set('api/feature-ghost', () => ({ success: false, surface: true, reason: 'The flattened bends are no longer in the part.' }));
    const rig = mount();
    rig.service.enter();
    await preview();
    expect(rig.message()).toBe('The flattened bends are no longer in the part.');
    await rig.apply();
    expect(applies()).toEqual([]);
  });
});

describe('Rebend — editing a statement', () => {
  const TARGET: FeatureEditTarget = { filePath: FILE, line: 8, column: 2 };
  const INFO = { index: 3, type: 'rebend', expectedStatement: 'rebend(ub)' };
  const REBEND = row('rb', 'rebend', 'Rebend 1', 8);

  async function open(unbendText: string | null = 'ub') {
    server.routes.set('api/feature/sources', () => ({ ok: true, feature: 'rebend', unbend: { kind: 'sketch', ...at(7, 2) } }));
    const rig = mount([TAB, FIRST, CLOSED, REBEND, LAST]);
    rig.service.enterEdit(TARGET, { feature: 'rebend', unbendText }, INFO);
    expect(rig.chosen()).toBe(`Current: ${unbendText ?? 'the nearest unbend'}`);
    await vi.advanceTimersByTimeAsync(0);
    rig.service.handleSceneRendered([TAB, FIRST, CLOSED, REBEND, LAST], 2, true);
    await preview();
    return rig;
  }

  it('opens on its own unbend — offered though it folds it back —, the unbends after it left out, and sends none while kept', async () => {
    const rig = await open();
    expect(rig.panelText()).toContain('Edit rebend');
    expect(rig.options()).toEqual(['Unbend 1 — line 6', 'Unbend 2 — line 7']);
    expect(rig.chosen()).toBe('Unbend 2 — line 7');
    expect(lastGhost()).toEqual({ feature: 'rebend', unbend: { filePath: FILE, line: 7 }, exclude: { filePath: FILE, line: 8 } });
    expect(lastEdit()).toEqual({ feature: 'rebend', edit: TARGET, expectedStatement: INFO.expectedStatement, preview: true });
  });

  it('re-sources it to another unbend', async () => {
    const rig = await open(null);
    rig.el('unbend-menu').querySelector<HTMLButtonElement>('[data-role="choice-trigger"]')!.click();
    rig.choose('Unbend 1 — line 6');
    await preview();
    expect(lastEdit()).toMatchObject({ feature: 'rebend', edit: TARGET, unbend: at(6, 2) });
    expect(lastGhost()).toMatchObject({ unbend: { filePath: FILE, line: 6 } });
  });
});
