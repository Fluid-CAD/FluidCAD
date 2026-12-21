// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import { setActivePartProvider, type FeatureEditTarget } from '../src/api';
import type { FeatureLauncher } from '../src/interactive/create-feature/feature-button';
import { UnbendFeatureService } from '../src/interactive/create-feature/unbend-service';
import { EMPTY_BENDS } from '../src/interactive/create-feature/unbend-panel';
import type { ParsedFeatureOf } from '../src/interactive/feature-dialog-registry';
import type { SceneObjectRender } from '../src/types';
import type { Viewer } from '../src/viewer';
import { FakeSelectionServer } from './fixtures/fake-selection-server';

// The sheet metal Unbend dialog: `unbend()` lays every bend of a sheet
// metal part flat, `unbend(<bends>)` the bends whose curved faces are
// picked, `.fixed(<face>)` keeping another wall in place. The Bends row
// takes faces of solids, All bends (on for a new unbend) stands for every
// bend and a pick turns it off; Fixed takes one face, optional. The part
// previews laid flat, an engine refusal in the build's words.
//
// The dialog talks to a stubbed network (FakeSelectionServer): it stands on
// the operand-row service.

let server: FakeSelectionServer;
const services: UnbendFeatureService[] = [];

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

/** A tab and a flange on it: the part, one solid. */
function scene(): SceneObjectRender[] {
  return [
    {
      id: 'tab', type: 'tab', name: 'Tab 1', visible: true, ownShapes: [], sourceLocation: at(4),
      sceneShapes: [],
    },
    {
      id: 'fl', type: 'flange', name: 'Flange 1', visible: true, ownShapes: [], sourceLocation: at(5),
      sceneShapes: [{ shapeId: 'part', shapeType: 'solid', meshes: MESH }],
    },
  ] as unknown as SceneObjectRender[];
}

/** The unbend's own row, as the full scene shows it. */
const unbendRow = {
  id: 'ub', type: 'unbend', name: 'Unbend 1', visible: true, ownShapes: [], sourceLocation: at(8, 2),
  sceneShapes: [{ shapeId: 'flat', shapeType: 'solid', meshes: MESH }], object: { open: true, bendCount: 1 },
} as unknown as SceneObjectRender;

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

function mount(opts: { objects?: SceneObjectRender[] } = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const cell = stubCell();
  const { viewer, channels } = stubViewer();
  const service = new UnbendFeatureService(container, viewer, cell);
  services.push(service);
  service.update(opts.objects ?? scene());
  const el = <T extends HTMLElement = HTMLElement>(role: string) => container.querySelector<T>(`[data-role="${role}"]`)!;
  return {
    service, cell, container, channels, el,
    panelText: () => container.textContent ?? '',
    chips: (row: 'bends' | 'fixed') =>
      [...el(`${row}-slot`).querySelectorAll<HTMLElement>('span.truncate[title]')].map(chip => chip.textContent),
    allOn: () => el('all-bends').getAttribute('aria-pressed') === 'true',
    message: () => container.querySelector('[data-role="message"]')?.textContent ?? '',
    click: async (shapeId: string, type: 'face' | 'edge', index: number) => {
      service.handleClick(shapeId, { type, index } as never);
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
const lastEdit = () => sent('api/apply-feature').filter(body => body.edit).at(-1);

describe('Unbend — opening from the Sheet Metal menu', () => {
  it('opens on a click of its cell, Bends armed for faces alone, All bends on', () => {
    const rig = mount();
    expect(rig.cell.disabled).toBe(false);
    rig.cell.onClick!();
    expect(rig.service.isActive).toBe(true);
    expect(rig.service.dialogPanel.armedRow).toBe('bends');
    expect(rig.channels).toMatchObject({ pickFilter: 'face' });
    expect(rig.allOn()).toBe(true);
    for (const label of ['Unbend', 'Bends', 'All bends', 'Fixed']) {
      expect(rig.panelText()).toContain(label);
    }
    rig.service.dialogPanel.armRow('fixed');
    expect(rig.channels).toMatchObject({ pickFilter: 'face' });
  });

  it('has its cell off while the scene holds no solid', () => {
    const rig = mount({ objects: [] });
    expect(rig.cell.disabled).toBe(true);
  });
});

describe('Unbend — a new statement', () => {
  it('previews every bend laid flat and writes unbend()', async () => {
    const rig = mount();
    rig.service.enter();
    await preview();
    expect(lastGhost()).toEqual({ feature: 'unbend', bends: [], all: true, fixed: null });
    expect(lastPreview()).toEqual({ feature: 'unbend', bends: 'all', fixed: null, preview: true });
    await rig.apply();
    expect(applies()).toEqual([{ feature: 'unbend', bends: 'all', fixed: null }]);
  });

  it('a picked bend face turns All bends off; the fixed face rides along', async () => {
    const rig = mount();
    rig.service.enter();
    await rig.click('part', 'face', 7);
    expect(rig.allOn()).toBe(false);
    expect(rig.chips('bends')).toEqual(['Face · Flange 1']);
    // An edge is no bend's face: the row takes none.
    await rig.click('part', 'edge', 3);
    expect(rig.chips('bends')).toEqual(['Face · Flange 1']);
    rig.service.dialogPanel.armRow('fixed');
    await rig.click('part', 'face', 0);
    expect(rig.chips('fixed')).toEqual(['Face · Flange 1']);
    await preview();
    expect(lastGhost()).toEqual({
      feature: 'unbend', bends: [{ shapeId: 'part', index: 7 }], all: false, fixed: { shapeId: 'part', index: 0 },
    });
    await rig.apply();
    expect(applies()).toEqual([{
      feature: 'unbend', bends: [{ shapeId: 'part', index: 7 }], fixed: { shapeId: 'part', index: 0 },
    }]);
  });

  it('All bends on again empties the row; off with nothing picked, Apply is held with the preview\'s own words', async () => {
    const rig = mount();
    rig.service.enter();
    await rig.click('part', 'face', 7);
    rig.el('all-bends').click();
    expect(rig.allOn()).toBe(true);
    expect(rig.chips('bends')).toEqual([]);
    rig.el('all-bends').click();
    expect(rig.allOn()).toBe(false);
    await rig.apply();
    expect(applies()).toEqual([]);
    expect(rig.message()).toBe(EMPTY_BENDS);
  });

  it('says the engine\'s refusal of the preview, holding Apply', async () => {
    server.routes.set('api/feature-ghost', () => ({ success: false, surface: true, reason: 'Pick the curved face of a bend.' }));
    const rig = mount();
    rig.service.enter();
    await rig.click('part', 'face', 0);
    await preview();
    expect(rig.message()).toBe('Pick the curved face of a bend.');
    await rig.apply();
    expect(applies()).toEqual([]);
  });
});

describe('Unbend — editing a statement', () => {
  const TARGET: FeatureEditTarget = { filePath: FILE, line: 8, column: 2 };
  const INFO = { index: 2, type: 'unbend', expectedStatement: 'unbend(fg.bendFaces(0)).fixed(tb.endFaces(0))' };
  const BEFORE = { index: 2, type: 'unbend', line: 8, column: 2 };
  const parsed = (fields: Partial<ParsedFeatureOf<'unbend'>> = {}): ParsedFeatureOf<'unbend'> => ({
    feature: 'unbend', bendsText: 'fg.bendFaces(0)', fixedText: 'tb.endFaces(0)', rulesText: null, ...fields,
  });
  const SOURCES = {
    ok: true, feature: 'unbend', all: false,
    bends: { kind: 'entities', entities: [{ shapeId: 'part', sub: { type: 'face', index: 7 } }] },
    fixed: { kind: 'entities', entities: [{ shapeId: 'part', sub: { type: 'face', index: 0 } }] },
  };

  async function open(fields: Partial<ParsedFeatureOf<'unbend'>> = {}, sources: unknown = SOURCES) {
    server.routes.set('api/feature/sources', () => sources);
    const rig = mount({ objects: [...scene(), unbendRow] });
    rig.service.enterEdit(TARGET, parsed(fields), INFO);
    await vi.advanceTimersByTimeAsync(0);
    // The view rolled back to just before the statement.
    rig.service.handleSceneRendered([...scene(), unbendRow], 1, true);
    await preview();
    return rig;
  }

  it('opens on the bends as picks and the fixed face as written, and sends neither while kept', async () => {
    const rig = await open();
    expect(rig.panelText()).toContain('Edit unbend');
    expect(rig.allOn()).toBe(false);
    expect(rig.chips('bends')).toEqual(['Face · Flange 1']);
    expect(rig.el('bends-slot').querySelector('[title="fg.bendFaces(0)"]')).not.toBeNull();
    expect(rig.chips('fixed')).toEqual(['Face · Flange 1']);
    expect(lastGhost()).toEqual({
      feature: 'unbend', bends: [{ shapeId: 'part', index: 7 }], all: false, fixed: { shapeId: 'part', index: 0 },
      exclude: { filePath: FILE, line: 8 },
    });
    expect(lastEdit()).toEqual({ feature: 'unbend', edit: TARGET, expectedStatement: INFO.expectedStatement, preview: true });
  });

  it('writes every bend with All bends, and drops the fixed face with its chip\'s ✕', async () => {
    const rig = await open();
    rig.el('all-bends').click();
    rig.el('fixed-slot').querySelector<HTMLButtonElement>('button[title="Remove this selection"]')!.click();
    await preview();
    expect(lastEdit()).toMatchObject({ feature: 'unbend', edit: TARGET, bends: 'all', fixed: { kind: 'none' } });
    expect(lastGhost()).toMatchObject({ bends: [], all: true, fixed: null });
  });

  it('re-picks the bends against the scene before the statement', async () => {
    const rig = await open();
    await rig.click('part', 'face', 9);
    await preview();
    // The first pick starts from the bend the argument resolved to.
    expect(lastEdit()).toMatchObject({
      bends: [{ shapeId: 'part', index: 7 }, { shapeId: 'part', index: 9 }], before: BEFORE,
    });
    expect(lastEdit()).not.toHaveProperty('fixed');
  });

  it('opens unbend() with All bends on, and sends nothing for it while it stays on', async () => {
    const rig = await open({ bendsText: null, fixedText: null }, { ...SOURCES, all: true, fixed: null });
    expect(rig.allOn()).toBe(true);
    expect(rig.chips('fixed')).toEqual([]);
    expect(lastGhost()).toEqual({ feature: 'unbend', bends: [], all: true, fixed: null, exclude: { filePath: FILE, line: 8 } });
    expect(lastEdit()).not.toHaveProperty('bends');
    rig.service.dialogPanel.armRow('fixed');
    await rig.click('part', 'face', 2);
    await preview();
    expect(lastEdit()).toMatchObject({ fixed: { shapeId: 'part', index: 2 }, before: BEFORE });
  });
});
