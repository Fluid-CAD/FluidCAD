// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The sheet metal Tab dialog: `tab(profile)` fills a sketch with a flat wall
// as thick as the rules of its part. The dialog picks the sketch and its
// regions as Extrude does, offers Add and New only, and takes no thickness
// of its own where the part states rules — it shows theirs, with a link to
// the Rules dialog. Where the part states none, a Thickness field rides
// along with the tab and Apply writes the rules first.
//
// The rules are known to the page, not to this dialog: the tests stand in
// for them with the `rulesFor` hook.

vi.mock('../src/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api')>()),
  getScopeVariables: vi.fn(async () => []),
  fetchFeatureSources: vi.fn(async () => ({ ok: false })),
  fetchFeatureGhostResult: vi.fn(async () => ({ solids: null, frames: [], notice: null })),
  fetchSketchRegions: vi.fn(async () => []),
  applyTab: vi.fn(async () => ({ success: true, preview: 'tab(…)' })),
  applyTabEdit: vi.fn(async () => ({ success: true, preview: 'tab(…)' })),
  rollback: vi.fn(),
  clearBreakpoints: vi.fn(),
}));

import { PerspectiveCamera, Scene } from 'three';
import * as api from '../src/api';
import { TabFeatureService, type TabPlace } from '../src/interactive/create-feature/tab-service';
import type { FeatureLauncher } from '../src/interactive/create-feature/feature-button';
import type { SceneObjectRender, SubSelection } from '../src/types';
import type { Viewer } from '../src/viewer';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  document.body.innerHTML = '';
});

const FILE = '/ws/bracket.fluid.js';

const at = (line: number, column: number) => ({ filePath: FILE, line, column });

const face = (index: number): SubSelection => ({ type: 'face', index });

/** The row of a `sheetMetal(2)` statement. */
const RULES = {
  id: 'rules', type: 'sheet-metal-rules', name: 'Rules 1', visible: true, ownShapes: [], sceneShapes: [],
  sourceLocation: at(2, 0), object: { thickness: 2 },
} as unknown as SceneObjectRender;

/** A plate (a solid), a finished sketch, and the sketch being drawn, last. `drawn` false leaves that one empty. */
function scene(drawn = true): SceneObjectRender[] {
  return [
    {
      id: 'plate', type: 'tab', name: 'Tab 1', visible: true, ownShapes: [],
      sceneShapes: [{ shapeId: 'solid', shapeType: 'solid', meshes: [] }], sourceLocation: at(4, 10),
    },
    {
      id: 'ear', type: 'sketch', name: 'Sketch', visible: true, ownShapes: [],
      sceneShapes: [{ shapeId: 'ear-wire', shapeType: 'wire', meshes: [{}] }], sourceLocation: at(5, 10),
    },
    {
      id: 'profile', type: 'sketch', name: 'Sketch', visible: true, ownShapes: [],
      sceneShapes: drawn ? [{ shapeId: 'wire', shapeType: 'wire', meshes: [{}] }] : [], sourceLocation: at(6, 10),
    },
  ] as SceneObjectRender[];
}

function stubViewer(): Viewer {
  return {
    pickFilter: 'all',
    pickSketchWires: false,
    sceneContext: { scene: new Scene(), camera: new PerspectiveCamera(), requestRender: () => {} },
    setPickOverlay: () => {},
    suspendSketchEditing: () => {},
    resumeSketchEditing: () => {},
    highlightEntities: () => {},
    highlightShapes: () => {},
    clearHighlight: () => {},
  } as unknown as Viewer;
}

/** The Sheet Metal menu's Tab cell, as the dialog sees it. */
function stubCell() {
  const cell = { active: false, disabled: false } as FeatureLauncher & { active: boolean; disabled: boolean };
  cell.setActive = (active) => { cell.active = active; };
  cell.setDisabled = (disabled) => { cell.disabled = disabled; };
  cell.setBlocked = () => {};
  cell.remove = () => {};
  return cell;
}

function mount(opts: { rules?: SceneObjectRender | null; drawn?: boolean } = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const cell = stubCell();
  /** What the page knows of the rules; a test may change it between renders. */
  const page = { rules: opts.rules ?? null };
  const asked: TabPlace[] = [];
  const rulesEdits: TabPlace[] = [];
  const service = new TabFeatureService(container, stubViewer(), cell, {
    rulesFor: (place) => {
      asked.push(place);
      return page.rules;
    },
    onEditRules: (place) => rulesEdits.push(place),
  });
  service.update(scene(opts.drawn));
  const el = <T extends HTMLElement = HTMLElement>(role: string) => container.querySelector<T>(`[data-role="${role}"]`)!;
  const tab = (row: string, label: string) => Array.from(el(row).querySelectorAll('button')).find(b => b.textContent === label)!;
  return {
    service, cell, container, page, asked, rulesEdits, el, tab,
    hidden: (role: string) => el(role).classList.contains('hidden'),
    message: () => container.querySelector('[data-role="message"]')?.textContent ?? '',
    type: (role: string, value: string) => {
      const input = el<HTMLInputElement>(role);
      input.value = value;
      input.dispatchEvent(new Event('input'));
    },
    apply: async () => {
      el('apply').click();
      await vi.advanceTimersByTimeAsync(0);
    },
  };
}

const creates = () => vi.mocked(api.applyTab).mock.calls.map(call => call[0]);
const lastCreate = () => creates().at(-1)!;
const lastEdit = () => vi.mocked(api.applyTabEdit).mock.calls.at(-1)!;
const lastGhost = () => vi.mocked(api.fetchFeatureGhostResult).mock.calls.at(-1)!;
const preview = () => vi.advanceTimersByTimeAsync(300);

describe('Tab — opening from the Sheet Metal menu', () => {
  it('opens on a click of its cell, with its rows, and closes on the next', () => {
    const { cell, service, el, hidden } = mount({ rules: RULES });
    expect(cell.disabled).toBe(false);
    cell.onClick!();
    expect(service.isActive).toBe(true);
    expect(cell.active).toBe(true);

    expect(Array.from(el('tabs').querySelectorAll('button')).map(b => b.textContent)).toEqual(['Add', 'New']);
    expect(el('profile-slot').textContent).toContain('Profile');
    expect(el('profile-slot').textContent).toContain('Sketch6');
    expect(Array.from(el('side-tabs').querySelectorAll('button')).map(b => b.textContent))
      .toEqual(['One side', 'Flip', 'Symmetric']);
    expect(hidden('side-wrap')).toBe(false);
    expect(hidden('scope-slot')).toBe(false);

    cell.onClick!();
    expect(service.isActive).toBe(false);
    expect(cell.active).toBe(false);
  });

  it('has its cell off while the scene holds no sketch', () => {
    const { cell, service } = mount();
    service.update(scene().slice(0, 1));
    expect(cell.disabled).toBe(true);
    service.update(scene());
    expect(cell.disabled).toBe(false);
  });
});

describe('Tab — the thickness', () => {
  it('shows the thickness the rules state, read only, and sends none', async () => {
    const { service, el, hidden, asked } = mount({ rules: RULES });
    service.enter();
    expect(hidden('rules-thickness')).toBe(false);
    expect(hidden('thickness-wrap')).toBe(true);
    expect(el('rules-thickness').textContent!.replace(/\s+/g, ' ').trim()).toBe('Thickness 2 mm (rules) Edit rules');
    // Top-level sketches, no part active: the rules of the file's top level.
    expect(asked.at(-1)).toEqual({ part: null });

    await preview();
    expect(lastCreate()).toMatchObject({ op: 'add', side: 'one', preview: true });
    expect('thickness' in lastCreate()).toBe(false);
    expect(lastGhost()[0]).toMatchObject({ feature: 'tab', op: 'add', side: 'one', profile: { filePath: FILE, line: 6 }, thickness: null });
    expect(lastGhost()[0]).not.toHaveProperty('exclude', expect.anything());
    service.exit();
  });

  it('closes and opens the Rules dialog from the link', () => {
    const { service, el, rulesEdits } = mount({ rules: RULES });
    service.enter();
    el('edit-rules').click();
    expect(service.isActive).toBe(false);
    expect(rulesEdits).toEqual([{ part: null }]);
  });

  it('asks for the thickness where the part states no rules, and sends it with the tab and to the ghost', async () => {
    const { service, hidden, type, apply } = mount();
    service.enter();
    expect(hidden('rules-thickness')).toBe(true);
    expect(hidden('thickness-wrap')).toBe(false);

    // Nothing to write, and nothing to draw, until it is given.
    await preview();
    expect(creates()).toEqual([]);
    expect(api.fetchFeatureGhostResult).not.toHaveBeenCalled();

    type('thickness', '1.5');
    await preview();
    expect(lastCreate()).toMatchObject({ thickness: '1.5', preview: true });
    expect(lastGhost()[0]).toMatchObject({ feature: 'tab', thickness: '1.5' });

    type('thickness', 't * 2');
    await apply();
    expect(lastCreate()).toMatchObject({ thickness: 't * 2' });
    expect(lastCreate().preview).toBeUndefined();
    expect(service.isActive).toBe(false);
  });

  it('holds Apply on a missing or impossible thickness', async () => {
    const { service, type, apply, message } = mount();
    service.enter();
    await apply();
    expect(message()).toBe('Enter the thickness of the sheet.');
    type('thickness', '0');
    await apply();
    expect(message()).toBe('The thickness must be greater than 0.');
    expect(creates().filter(request => !request.preview)).toEqual([]);
    service.exit();
  });

  it('follows the rules as the scene comes to state them', () => {
    const { service, page, el, hidden } = mount();
    service.enter();
    expect(hidden('rules-thickness')).toBe(true);
    page.rules = { ...RULES, object: { thickness: 0.8 } } as SceneObjectRender;
    service.update(scene());
    expect(hidden('rules-thickness')).toBe(false);
    expect(hidden('thickness-wrap')).toBe(true);
    expect(el('rules-thickness').textContent).toContain('0.8 mm (rules)');
    service.exit();
  });
});

describe('Tab — what a new statement sends', () => {
  it('sends the active sketch as extrude does, the side chosen, and the scope picked', async () => {
    const { service, tab, el, apply } = mount({ rules: RULES });
    service.enter();
    await preview();
    expect(lastCreate()).toEqual({
      op: 'add', side: 'one',
      profile: { mode: 'active', filePath: FILE, line: 6, column: 10 },
      scope: [], regions: [], preview: true, signal: expect.any(AbortSignal),
    });

    for (const [label, side] of [['Flip', 'flip'], ['Symmetric', 'symmetric'], ['One side', 'one']] as const) {
      tab('side-tabs', label).click();
      await preview();
      expect(lastCreate().side).toBe(side);
      expect(lastGhost()[0]).toMatchObject({ side });
    }

    // A face click is no profile: it lands nowhere until the scope slot holds the viewport.
    service.handleClick('solid', face(0));
    expect(service.isScopePicking).toBe(false);
    el('scope-slot').querySelector<HTMLElement>('.border')!.click();
    expect(service.isScopePicking).toBe(true);
    service.handleClick('solid', face(0));
    await apply();
    expect(lastCreate()).toMatchObject({ op: 'add', scope: [{ filePath: FILE, line: 4, column: 10 }] });
    expect(lastCreate().preview).toBeUndefined();
  });

  it('binds a sketch picked in the timeline or by its wires', async () => {
    const { service } = mount({ rules: RULES });
    service.enter();
    expect(service.handleTimelinePick(scene()[1])).toBe(true);
    await preview();
    expect(lastCreate().profile).toEqual({ mode: 'bound', filePath: FILE, line: 5, column: 10 });
    expect(service.handleSketchPick('wire')).toBe(true);
    await preview();
    expect(lastCreate().profile).toEqual({ mode: 'active', filePath: FILE, line: 6, column: 10 });
    service.exit();
  });

  it('hides the scope on New and sends none', async () => {
    const { service, tab, el, hidden } = mount({ rules: RULES });
    service.enter();
    el('scope-slot').querySelector<HTMLElement>('.border')!.click();
    service.handleClick('solid', face(0));
    tab('tabs', 'New').click();
    expect(hidden('scope-slot')).toBe(true);
    expect(service.isScopePicking).toBe(false);
    await preview();
    expect(lastCreate().op).toBe('new');
    expect(lastCreate().scope).toBeUndefined();
    expect(lastGhost()[0]).toMatchObject({ op: 'new' });
    service.exit();
  });

  it('holds Apply, saying why, while the chosen sketch is empty', async () => {
    const { service, apply, message } = mount({ rules: RULES, drawn: false });
    service.enter();
    await preview();
    // The statement previews; there is nothing to draw of it.
    expect(lastCreate().preview).toBe(true);
    expect(api.fetchFeatureGhostResult).not.toHaveBeenCalled();
    await apply();
    expect(message()).toBe('Draw a profile in the sketch first.');
    expect(creates().filter(request => !request.preview)).toEqual([]);
    expect(service.isActive).toBe(true);
    service.exit();
  });

  it('takes the Side row away once the preview finds the sketch on a wall, and writes no side', async () => {
    const { service, tab, hidden } = mount({ rules: RULES });
    service.enter();
    tab('side-tabs', 'Flip').click();
    vi.mocked(api.fetchFeatureGhostResult).mockResolvedValue({ solids: [], frames: [], notice: null, derived: { onWall: true } });
    await preview();
    expect(hidden('side-wrap')).toBe(true);
    // The statement previewed next is written without the side picked before.
    tab('tabs', 'New').click();
    await preview();
    expect(lastCreate().side).toBe('one');

    // Another sketch, on a plane: the row is back.
    vi.mocked(api.fetchFeatureGhostResult).mockResolvedValue({ solids: [], frames: [], notice: null });
    tab('tabs', 'Add').click();
    await preview();
    expect(hidden('side-wrap')).toBe(false);
    vi.mocked(api.fetchFeatureGhostResult).mockImplementation(async () => ({ solids: null, frames: [], notice: null }));
    service.exit();
  });

  it('says a refusal of the preview the server marks as one to show', async () => {
    vi.mocked(api.fetchFeatureGhostResult).mockResolvedValueOnce({ solids: null, frames: [], notice: 'tab() needs a closed profile.' });
    const { service, message } = mount({ rules: RULES });
    service.enter();
    await preview();
    expect(message()).toBe('tab() needs a closed profile.');
    service.exit();
  });
});

describe('Tab — editing a statement', () => {
  const TARGET = at(7, 0);
  const EDITED = {
    id: 'edited', type: 'tab', name: 'Tab 2', visible: true, sceneShapes: [], ownShapes: [], sourceLocation: TARGET,
  } as unknown as SceneObjectRender;
  const PARSED = {
    feature: 'tab', op: 'new', side: 'symmetric', profileText: 's', regions: ['ear'],
    scopeTexts: [], scopeRefs: [], rulesText: null,
  };
  const INFO = { index: 3, type: 'tab', expectedStatement: "tab(s).symmetric().new().region('ear')" };

  function openEdit(opts: { rules?: SceneObjectRender | null; parsed?: object; row?: SceneObjectRender } = {}) {
    vi.mocked(api.fetchFeatureSources).mockResolvedValue({
      ok: true, feature: 'tab', profile: { kind: 'sketch', ...at(6, 10) }, scope: [],
    } as never);
    const rig = mount({ rules: opts.rules === undefined ? RULES : opts.rules });
    rig.service.enterEdit(TARGET, { ...PARSED, ...opts.parsed } as never, INFO, opts.row ?? EDITED);
    rig.service.handleSceneRendered([...scene(), EDITED], 2, true);
    return rig;
  }

  it('opens on the statement: its operation, its side, its profile kept as written', async () => {
    const { service, tab, el, hidden, asked } = openEdit();
    await vi.runAllTimersAsync();
    expect(service.isEditing).toBe(true);
    expect(tab('tabs', 'New').className).toContain('btn-primary');
    expect(tab('side-tabs', 'Symmetric').className).toContain('btn-primary');
    // The statement's own profile reads as a pick of its sketch would: its name and its line.
    expect(el('profile-slot').textContent).toContain('Sketch6');
    expect(hidden('scope-slot')).toBe(true);
    expect(hidden('side-wrap')).toBe(false);
    // The rules are those around the statement itself.
    expect(asked.at(-1)).toEqual({ statement: TARGET });
    expect(el('rules-thickness').textContent).toContain('2 mm (rules)');

    // Untouched, the edit re-sources nothing; the ghost builds from the sketch the statement names.
    const [target, request] = lastEdit();
    expect(target).toBe(TARGET);
    expect(request).toEqual({
      op: 'new', side: 'symmetric', expectedStatement: INFO.expectedStatement,
      profile: undefined, scope: [], regions: [{ name: 'ear' }], regionSketch: { filePath: FILE, line: 6 },
      preview: true, signal: expect.any(AbortSignal),
    });
    expect(lastGhost()[0]).toMatchObject({
      feature: 'tab', op: 'new', side: 'symmetric', profile: { filePath: FILE, line: 6 },
      regions: [{ name: 'ear' }], thickness: null, exclude: { filePath: FILE, line: 7 },
    });
    expect(lastGhost()[1]).toMatchObject({ kind: 'statement', filePath: FILE, line: 7 });
    service.exit();
  });

  it('re-sources the profile to a picked sketch, and writes the scope of a joined tab', async () => {
    const { service, apply } = openEdit({
      parsed: { op: 'add', side: 'one', regions: [], scopeTexts: ['base'], scopeRefs: [null] },
    });
    await vi.runAllTimersAsync();
    expect(service.handleTimelinePick(scene()[1])).toBe(true);
    await apply();
    const [, request] = lastEdit();
    expect(request).toMatchObject({
      op: 'add', side: 'one', expectedStatement: INFO.expectedStatement,
      profile: { mode: 'bound', filePath: FILE, line: 5, column: 10 },
      scope: [{ kind: 'verbatim', sourceIndex: 0 }],
      regions: [], regionSketch: { filePath: FILE, line: 5 },
    });
    expect(request.preview).toBeUndefined();
    expect(request).not.toHaveProperty('thickness');
  });

  it('offers no side for a tab drawn on a wall, and leaves the statement its own', async () => {
    const { service, hidden } = openEdit({
      parsed: { op: 'add', side: 'one' },
      row: { ...EDITED, object: { onWall: true, thickness: 2 } } as SceneObjectRender,
    });
    await vi.runAllTimersAsync();
    expect(hidden('side-wrap')).toBe(true);
    expect(lastEdit()[1].side).toBe('one');
    service.exit();
    // A new tab offers it again.
    service.enter();
    expect(hidden('side-wrap')).toBe(false);
    service.exit();
  });

  it('never asks an existing tab for a thickness: without rules it says so, with the link', async () => {
    const { service, el, hidden, rulesEdits } = openEdit({ rules: null });
    await vi.runAllTimersAsync();
    expect(hidden('thickness-wrap')).toBe(true);
    expect(el('rules-thickness').textContent!.replace(/\s+/g, ' ').trim()).toBe('Thickness — no rules Edit rules');
    expect(lastEdit()[1]).not.toHaveProperty('thickness');
    expect(lastGhost()[0]).toMatchObject({ thickness: null });
    el('edit-rules').click();
    expect(service.isActive).toBe(false);
    expect(rulesEdits).toEqual([{ statement: TARGET }]);
  });
});
