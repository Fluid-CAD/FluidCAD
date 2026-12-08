// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The sheet metal Rules dialog, opened from the Rules cell of the toolbar's
// Sheet Metal menu: what it sends for a new statement and for an edit, the
// defaults it shows without writing them, the values it refuses, and how
// the cell chooses between stating the rules and editing the ones the part
// already has.

vi.mock('../src/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api')>()),
  getScopeVariables: vi.fn(async () => []),
  applySheetMetalRules: vi.fn(async (options: { preview?: boolean }) => ({
    success: true, preview: options.preview ? 'sheetMetal(2)' : undefined,
  })),
  applySheetMetalRulesEdit: vi.fn(async () => ({ success: true, preview: 'sheetMetal(3)' })),
}));

import { applySheetMetalRules, applySheetMetalRulesEdit } from '../src/api';
import { SheetMetalRulesService } from '../src/interactive/create-feature/sheet-metal-rules-service';
import { ToolMenu } from '../src/interactive/create-feature/tool-menu';
import { Navbar } from '../src/ui/navbar';
import { toolIndex } from '../src/ui/quick-find/tool-index';
import { TOOLBAR_BTN_ACTIVE, TOOLBAR_BTN_BASE } from '../src/ui/toolbar-styles';
import { sceneUnit } from '../src/units/scene-unit';
import type { SceneObjectRender } from '../src/types';
import type { Viewer } from '../src/viewer';

// The toolbar measures itself with a ResizeObserver, which jsdom lacks.
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
if (typeof ResizeObserver === 'undefined') {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub;
}

const menus: ToolMenu[] = [];
const services: SheetMetalRulesService[] = [];

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  for (const service of services.splice(0)) {
    service.exit();
  }
  for (const menu of menus.splice(0)) {
    menu.close();
  }
  sceneUnit.set('mm');
  vi.useRealTimers();
  vi.clearAllMocks();
  document.body.innerHTML = '';
});

const FILE = '/ws/bracket.part.js';
const at = (line: number, column: number) => ({ filePath: FILE, line, column });

const part = { id: 'part', type: 'part', isContainer: true, sceneShapes: [], ownShapes: [], visible: true, sourceLocation: at(3, 22) };
const rulesRow = (id: string, line: number) => ({
  id, type: 'sheet-metal-rules', name: 'Rules 1', parentId: 'part', visible: true, sceneShapes: [], ownShapes: [],
  sourceLocation: at(line, 2),
});
const plate = {
  id: 'plate', type: 'extrude', name: 'Extrude 1', parentId: 'part', visible: true, ownShapes: [],
  sceneShapes: [{ shapeId: 'solid', shapeType: 'solid', meshes: [] }], sourceLocation: at(8, 2),
};

const scene = (...rows: object[]) => [part, ...rows] as SceneObjectRender[];

function stubViewer() {
  const calls: string[] = [];
  const viewer = {
    suspendSketchEditing: () => calls.push('suspend'),
    resumeSketchEditing: () => calls.push('resume'),
  };
  return { viewer: viewer as unknown as Viewer, calls };
}

/** The page's bar as main.ts builds it around the rules: the Sheet Metal menu and its Rules cell. */
function mount(hooks: { onEditRow?: (row: SceneObjectRender) => void; activePart?: () => { filePath?: string; line: number } | null } = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const navbar = new Navbar(container);
  navbar.addGroup('create', { immune: true });
  const menu = new ToolMenu(navbar, {
    group: 'sheet-metal',
    label: 'Sheet Metal',
    icon: 'sheet-metal',
    tip: 'Sheet metal tools',
    tool: 'sheet-metal',
    bench: 'Sheet Metal',
    quickFindPrefix: 'part',
    emptyText: 'No tools yet',
  });
  menus.push(menu);
  const cell = menu.add({
    id: 'sheet-metal-rules',
    label: 'Rules',
    iconSrc: 'icons/sheet-metal-rules.png',
    tip: 'Set the sheet thickness, bend radius, K-factor and reliefs of the part',
    order: 0,
  });
  const { viewer, calls } = stubViewer();
  const service = new SheetMetalRulesService(container, viewer, cell, hooks);
  services.push(service);
  service.handleSceneRendered(scene(plate), 1, false);
  const menuButton = container.querySelector<HTMLElement>('[data-tool="sheet-metal"] button')!;
  const rulesCell = () => {
    if (!menu.isOpen) {
      menuButton.click();
    }
    return document.querySelector<HTMLButtonElement>('[data-role="sheet-metal-menu"] [data-tool="sheet-metal-rules"] button')!;
  };
  const panel = () => document.getElementById('fluidcad-sheet-metal-rules-panel')!;
  const input = (role: string) => panel().querySelector<HTMLInputElement>(`[data-role="${role}"]`)!;
  const type = (role: string, value: string) => {
    input(role).value = value;
    input(role).dispatchEvent(new Event('input', { bubbles: true }));
  };
  const tab = (group: string, label: string) =>
    [...panel().querySelectorAll<HTMLButtonElement>(`[data-role="${group}"] button`)].find(b => b.textContent?.trim() === label)!;
  const apply = async () => {
    panel().querySelector<HTMLButtonElement>('[data-role="apply"]')!.click();
    await vi.advanceTimersByTimeAsync(0);
  };
  const message = () => panel().textContent ?? '';
  return { menu, cell, service, menuButton, rulesCell, panel, input, type, tab, apply, message, viewerCalls: calls };
}

const sent = (mock: unknown, call = 0) => (mock as { mock: { calls: unknown[][] } }).mock.calls[call];
const lastSent = (mock: unknown) => (mock as { mock: { calls: unknown[][] } }).mock.calls.at(-1)!;

describe('the Rules cell of the Sheet Metal menu', () => {
  it('opens the dialog for a part with no rules and reads as armed while it is open', () => {
    const { menu, cell, service, menuButton, rulesCell } = mount();
    expect(rulesCell().textContent).toBe('Rules');
    rulesCell().click();
    expect(service.isActive).toBe(true);
    expect(menu.isOpen).toBe(false);
    expect(cell.active).toBe(true);
    expect(menuButton.className).toBe(TOOLBAR_BTN_ACTIVE);

    rulesCell().click();
    expect(service.isActive).toBe(false);
    expect(menuButton.className).toBe(TOOLBAR_BTN_BASE);
  });

  it('edits the rules the part already has: the last statement on screen', () => {
    const edited: SceneObjectRender[] = [];
    const { service, rulesCell } = mount({ onEditRow: row => edited.push(row) });
    service.handleSceneRendered(scene(rulesRow('first', 4), plate, rulesRow('second', 9)), 4, false);
    rulesCell().click();
    expect(edited.map(row => row.id)).toEqual(['second']);
    // The page opens the edit; the cell itself writes no second statement.
    expect(service.isActive).toBe(false);
  });

  it('edits the rules of the active part, and states them in an active part that has none', () => {
    const edited: SceneObjectRender[] = [];
    let active = at(3, 22);
    const { service, rulesCell } = mount({ onEditRow: row => edited.push(row), activePart: () => active });
    const lid = { ...part, id: 'lid', sourceLocation: at(20, 18) };
    service.handleSceneRendered([
      part, rulesRow('base-rules', 4), plate, lid, { ...rulesRow('lid-rules', 21), parentId: 'lid' },
    ] as SceneObjectRender[], 5, false);
    rulesCell().click();
    expect(edited.map(row => row.id)).toEqual(['base-rules']);
    active = at(20, 18);
    rulesCell().click();
    expect(edited.map(row => row.id)).toEqual(['base-rules', 'lid-rules']);

    service.handleSceneRendered([part, rulesRow('base-rules', 4), lid] as SceneObjectRender[], 3, false);
    rulesCell().click();
    expect(edited.length).toBe(2);
    expect(service.isActive).toBe(true);
  });

  it('leaves alone the rules of an installed package, and a view rolled back before them', () => {
    const edited: SceneObjectRender[] = [];
    const { service, rulesCell } = mount({ onEditRow: row => edited.push(row) });
    service.handleSceneRendered(scene({ ...rulesRow('theirs', 4), package: { name: 'kit', version: '1.0.0' } }), 2, false);
    rulesCell().click();
    expect(edited).toEqual([]);
    expect(service.isActive).toBe(true);
    service.exit();

    // A rollback's rows are a part of the model: the launcher keeps the full render's.
    service.handleSceneRendered(scene(rulesRow('mine', 4)), 2, false);
    service.handleSceneRendered(scene(), 1, true);
    rulesCell().click();
    expect(edited.map(row => row.id)).toEqual(['mine']);
  });

  it('is run by Quick Find as part:sheet-metal-rules, under Sheet Metal, by its synonyms', () => {
    const { service } = mount();
    const entry = toolIndex.get('part:sheet-metal-rules')!;
    expect(entry.bench).toBe('Sheet Metal');
    for (const query of ['sheet metal', 'thickness', 'k factor', 'bend radius']) {
      expect(toolIndex.search(query).map(match => match.tool.id), query).toContain('part:sheet-metal-rules');
    }
    entry.run();
    expect(service.isActive).toBe(true);
  });
});

describe('the Rules dialog', () => {
  it('opens blank, shows each default as a placeholder and writes only the thickness', async () => {
    const { rulesCell, input, type, apply, service } = mount();
    rulesCell().click();
    expect(input('thickness').value).toBe('');
    expect(input('thickness').placeholder).toBe('required');
    expect(input('radius').placeholder).toBe('thickness');
    expect(input('k-factor').placeholder).toBe('0.45');
    expect(input('relief-depth').placeholder).toBe('radius / 2');
    expect(input('relief-width').placeholder).toBe('thickness');
    expect(input('gap').placeholder).toBe('0.1');

    type('thickness', '2');
    expect(input('radius').placeholder).toBe('2');
    expect(input('relief-depth').placeholder).toBe('1');
    expect(input('relief-width').placeholder).toBe('2');
    type('radius', '3');
    expect(input('relief-depth').placeholder).toBe('1.5');
    type('radius', '');

    await apply();
    expect(lastSent(applySheetMetalRules)[0]).toMatchObject({
      thickness: 2, radius: null, kFactor: null, relief: 'rectangle', reliefDepth: null, reliefWidth: null,
      cornerRelief: 'square', gap: null,
    });
    expect((lastSent(applySheetMetalRules)[0] as { preview?: boolean }).preview).toBeUndefined();
    expect(service.isActive).toBe(false);
  });

  it('previews the statement as the values change', async () => {
    const { rulesCell, type, panel } = mount();
    rulesCell().click();
    type('thickness', '2');
    await vi.advanceTimersByTimeAsync(300);
    expect(lastSent(applySheetMetalRules)[0]).toMatchObject({ thickness: 2, preview: true });
    expect(panel().textContent).toContain('sheetMetal(2)');
  });

  it('sends every rule it is given, an expression as written', async () => {
    const { rulesCell, type, tab, apply } = mount();
    rulesCell().click();
    type('thickness', '1.5');
    type('radius', '1.5');
    type('k-factor', '0.4');
    tab('relief-tabs', 'Obround').click();
    type('relief-depth', '0');
    type('relief-width', '1.5 * 2');
    tab('corner-tabs', 'Round').click();
    type('gap', '0.2');
    await apply();
    expect(lastSent(applySheetMetalRules)[0]).toMatchObject({
      thickness: 1.5, radius: 1.5, kFactor: 0.4, relief: 'obround', reliefDepth: 0, reliefWidth: '1.5 * 2',
      cornerRelief: 'round', gap: 0.2,
    });
  });

  it('draws a pictogram on each relief choice', () => {
    const { rulesCell, panel } = mount();
    rulesCell().click();
    for (const group of ['relief-tabs', 'corner-tabs']) {
      const tabs = [...panel().querySelectorAll(`[data-role="${group}"] button`)];
      expect(tabs.length, group).toBe(3);
      expect(tabs.every(button => button.querySelector('svg') !== null), group).toBe(true);
    }
  });

  it('holds Apply on a missing thickness and on a value no sheet has, naming it', async () => {
    const { rulesCell, type, apply, message, service } = mount();
    rulesCell().click();
    await apply();
    expect(message()).toContain('Enter the thickness of the sheet.');
    const cases: [string, string, string][] = [
      ['thickness', '-1', 'The thickness must be greater than 0.'],
      ['thickness', '0', 'The thickness must be greater than 0.'],
      ['radius', '0', 'The bend radius must be greater than 0.'],
      ['k-factor', '1.2', 'The K-factor must be between 0 and 1.'],
      ['k-factor', '-0.1', 'The K-factor must be between 0 and 1.'],
      ['relief-depth', '-1', 'The relief depth must be at least 0.'],
      ['relief-width', '0', 'The relief width must be greater than 0.'],
      ['gap', '0', 'The minimal gap must be greater than 0.'],
    ];
    for (const [role, value, refusal] of cases) {
      type('thickness', '2');
      type(role, value);
      await apply();
      expect(message(), `${role}=${value}`).toContain(refusal);
      type(role, '');
    }
    expect((applySheetMetalRules as unknown as { mock: { calls: { preview?: boolean }[][] } }).mock.calls
      .every(call => call[0].preview === true)).toBe(true);
    expect(service.isActive).toBe(true);
  });

  it('shows the default gap in the document unit', () => {
    sceneUnit.set('in');
    const { rulesCell, input } = mount();
    rulesCell().click();
    expect(Number(input('gap').placeholder)).toBeCloseTo(0.1 / 25.4, 3);
  });

  it('starts blank again the next time it opens', () => {
    const { rulesCell, input, type, tab } = mount();
    rulesCell().click();
    type('thickness', '2');
    tab('relief-tabs', 'Tear').click();
    rulesCell().click();
    rulesCell().click();
    expect(input('thickness').value).toBe('');
    expect(tab('relief-tabs', 'Rectangle').className).toContain('btn-primary');
  });
});

describe('editing a rules statement', () => {
  const parsed = {
    feature: 'sheet-metal-rules' as const,
    thickness: 't', radius: 2, kFactor: null, relief: 'obround' as const, reliefDepth: null, reliefWidth: 1.5,
    cornerRelief: 'square' as const, gap: null,
  };

  it('fills the fields from the statement, leaves what it omits blank, and rewrites it in place', async () => {
    const { service, input, tab, type, apply, viewerCalls } = mount();
    service.handleSceneRendered(scene(rulesRow('rules', 4), plate), 2, false);
    service.enterEdit(at(4, 2), parsed, { expectedStatement: `sheetMetal(t).radius(2).relief('obround').reliefSize({ width: 1.5 })` });
    expect(service.isActive).toBe(true);
    // No pause on the build and no rolled-back view to hand over.
    expect(service.isEditing).toBe(false);
    expect(input('thickness').value).toBe('t');
    expect(input('radius').value).toBe('2');
    expect(input('k-factor').value).toBe('');
    expect(input('relief-width').value).toBe('1.5');
    expect(input('relief-depth').placeholder).toBe('1');
    expect(tab('relief-tabs', 'Obround').className).toContain('btn-primary');
    expect(tab('corner-tabs', 'Square').className).toContain('btn-primary');
    expect(viewerCalls).toEqual(['suspend']);

    type('k-factor', '0.3');
    tab('relief-tabs', 'Rectangle').click();
    await apply();
    const [target, options] = lastSent(applySheetMetalRulesEdit);
    expect(target).toEqual(at(4, 2));
    expect(options).toMatchObject({
      thickness: 't', radius: 2, kFactor: 0.3, relief: 'rectangle', reliefDepth: null, reliefWidth: 1.5,
      cornerRelief: 'square', gap: null,
      expectedStatement: `sheetMetal(t).radius(2).relief('obround').reliefSize({ width: 1.5 })`,
    });
    expect(applySheetMetalRules).not.toHaveBeenCalled();
    expect(service.isActive).toBe(false);
  });

  it('keeps the dialog open on a refusal, with its reason', async () => {
    (applySheetMetalRulesEdit as unknown as { mockResolvedValueOnce(value: unknown): void })
      .mockResolvedValueOnce({ success: false, reason: 'the statement changed since the dialog opened' });
    const { service, apply, message } = mount();
    service.handleSceneRendered(scene(rulesRow('rules', 4)), 2, false);
    service.enterEdit(at(4, 2), parsed, {});
    await apply();
    expect(service.isActive).toBe(true);
    expect(message()).toContain('the statement changed since the dialog opened');
  });

  it('closes when a render no longer holds the statement, and stays through one that does', () => {
    const { service } = mount();
    service.handleSceneRendered(scene(rulesRow('rules', 4)), 2, false);
    service.enterEdit(at(4, 2), parsed, {});
    service.handleSceneRendered(scene(rulesRow('rules', 4), plate), 3, false);
    expect(service.isActive).toBe(true);
    service.handleSceneRendered(scene(), 1, true);
    expect(service.isActive).toBe(true);
    service.handleSceneRendered(scene(plate), 2, false);
    expect(service.isActive).toBe(false);
  });
});

describe('whether the part at hand is a sheet metal part', () => {
  const block = { id: 'block', type: 'part', isContainer: true, sceneShapes: [], ownShapes: [], visible: true, sourceLocation: at(20, 22) };

  it('is, in the part that states the rules, and is not in another part or at the top level', () => {
    let active: { filePath?: string; line: number } | null = { filePath: FILE, line: 3 };
    const { service } = mount({ activePart: () => active });
    service.handleSceneRendered([part, rulesRow('rules', 4), block] as SceneObjectRender[], 2, false);
    expect(service.partStatesRules).toBe(true);

    active = { filePath: FILE, line: 20 };
    expect(service.partStatesRules).toBe(false);
    // Stepped out of every part: the rules are the bracket's, not the file's.
    active = null;
    expect(service.partStatesRules).toBe(false);
  });

  it('is, for an existing statement, a matter of the part that holds it — whichever part is active', () => {
    const active: { filePath?: string; line: number } | null = { filePath: FILE, line: 20 };
    const { service } = mount({ activePart: () => active });
    const inBlock = { id: 'boss', type: 'extrude', parentId: 'block', visible: true, sceneShapes: [], ownShapes: [], sourceLocation: at(22, 2) };
    const nested = { id: 'image', type: 'mirror', parentId: 'plate', visible: true, sceneShapes: [], ownShapes: [], sourceLocation: at(9, 2) };
    service.handleSceneRendered([part, rulesRow('rules', 4), plate, nested, block, inBlock] as SceneObjectRender[], 5, false);

    // The plate is the bracket's, which states rules; the active part is the block.
    expect(service.statesRulesAround(at(8, 2))).toBe(true);
    expect(service.statesRulesAround(at(9, 2))).toBe(true);
    expect(service.statesRulesAround(at(22, 2))).toBe(false);
    // A statement the scene shows no row for is read as a new one: in the active part.
    expect(service.statesRulesAround(at(40, 2))).toBe(false);
  });

  it('is, at the top level of a file without parts that states rules there, until the rules go', () => {
    const { service } = mount({ activePart: () => null });
    const topLevelRules = { ...rulesRow('rules', 2), parentId: undefined };
    service.handleSceneRendered([topLevelRules] as SceneObjectRender[], 0, false);
    expect(service.partStatesRules).toBe(true);
    service.handleSceneRendered([] as SceneObjectRender[], 0, false);
    expect(service.partStatesRules).toBe(false);
  });
});
