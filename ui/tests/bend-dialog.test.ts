// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import { BEND_ALIGNS, BEND_KEEPS, parseFeatureAt, setActivePartProvider, type FeatureEditTarget, type GhostSolid } from '../src/api';
import { EMPTY_LINES } from '../src/interactive/create-feature/bend-panel';
import { BendFeatureService, type BendHooks } from '../src/interactive/create-feature/bend-service';
import { FeatureGhostOverlay } from '../src/interactive/create-feature/feature-ghost';
import { SheetMetalToolLock } from '../src/interactive/create-feature/sheet-metal-tool-lock';
import { FlangeFeatureService } from '../src/interactive/create-feature/flange-service';
import type { TabPlace } from '../src/interactive/create-feature/tab-service';
import { ToolMenu } from '../src/interactive/create-feature/tool-menu';
import { FeatureDialogRegistry, type ParsedFeatureOf } from '../src/interactive/feature-dialog-registry';
import { PartFeatureDialogs, type PartDialogServices } from '../src/interactive/part-feature-dialogs';
import { Navbar } from '../src/ui/navbar';
import { toolIndex } from '../src/ui/quick-find/tool-index';
import { TOOLBAR_BTN_ACTIVE, TOOLBAR_BTN_BASE } from '../src/ui/toolbar-styles';
import type { SceneObjectRender, SubSelection } from '../src/types';
import type { SelectedEntity, Viewer } from '../src/viewer';
import { FakeSelectionServer } from './fixtures/fake-selection-server';

// The sheet metal Bend dialog of the Sheet Metal menu: `bend(lines)`, a
// flat wall folded along each line drawn on it. Its Lines row takes a line
// of a sketch on its own (a click on the sketch's wire), a straight edge,
// or a curve whole; its options are the angle and Flip, the side that
// stays (Larger, Other), where the bend sits on the line (Center, Start,
// End), and this bend's own radius and K-factor over the rules'. The
// preview draws the folds as added material and answers each line, which
// the arrow on the model points from to the side that stays; a click on
// the arrow keeps the other side. A timeline double-click reopens the
// statement, and Apply restates every option. The dialog talks to a
// stubbed network (FakeSelectionServer); the page's knowledge of the
// rules stands in through the `rulesFor` hook.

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
const menus: ToolMenu[] = [];
const services: BendFeatureService[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  server = new FakeSelectionServer().install();
});

/** Close every dialog and menu a test mounted and empty the page, so a second mount is the one the queries find. */
function unmount(): void {
  for (const service of services.splice(0)) {
    service.exit();
  }
  for (const menu of menus.splice(0)) {
    menu.close();
  }
  document.body.innerHTML = '';
}

afterEach(() => {
  unmount();
  setActivePartProvider(() => null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

const FILE = '/ws/bracket.fluid.js';
const at = (line: number, column = 0) => ({ filePath: FILE, line, column });
const MESH = [{ vertices: [0, 0, 0, 1, 0, 0], normals: [], indices: [0, 1] }];
type TopoPick = { shapeId: string; sub: Extract<SubSelection, { type: 'face' | 'edge' }> };
const face = (index: number, shapeId = 'tab-solid'): TopoPick => ({ shapeId, sub: { type: 'face', index } });
const edge = (index: number, shapeId = 'tab-solid'): TopoPick => ({ shapeId, sub: { type: 'edge', index } });

const RULES = {
  id: 'rules', type: 'sheet-metal-rules', name: 'Rules 1', visible: true, ownShapes: [], sceneShapes: [],
  sourceLocation: at(4), object: { thickness: 2, radius: 3 },
} as unknown as SceneObjectRender;

/**
 * The rules (line 4), a tab (line 6), a sketch on its top face holding the
 * fold line (lines 7 and 8), a curve across the wall (line 10) and, with
 * `withBend`, the bend an edit opens over (line 11).
 */
function scene(withBend = false): SceneObjectRender[] {
  return [
    RULES,
    {
      id: 'tb', type: 'tab', name: 'Tab 1', ownShapes: [], sourceLocation: at(6),
      sceneShapes: [{ shapeId: 'tab-solid', shapeType: 'solid', meshes: MESH }],
    },
    { id: 'marks', type: 'sketch', name: 'Sketch 2', isContainer: true, ownShapes: [], sceneShapes: [], sourceLocation: at(7) },
    {
      id: 'fold', type: 'line', parentId: 'marks', ownShapes: [], sourceLocation: at(8, 2),
      sceneShapes: [{ shapeId: 'fold-wire', shapeType: 'edge', meshes: MESH }],
    },
    {
      id: 'ix', type: 'intersection-curve', name: 'Intersection 1', ownShapes: [], sourceLocation: at(10),
      sceneShapes: [{ shapeId: 'ix-wire', shapeType: 'wire', meshes: MESH }],
    },
    ...(withBend ? [{
      id: 'bd', type: 'bend', name: 'Bend 1', ownShapes: [], sourceLocation: at(11),
      sceneShapes: [{ shapeId: 'bd-solid', shapeType: 'solid', meshes: MESH }],
    }] : []),
  ] as unknown as SceneObjectRender[];
}
const rowOf = (id: string) => scene(true).find(o => o.id === id)!;

/** A viewer that records the highlight and the pick channels over a real scene graph; every other call is a no-op. */
function stubViewer() {
  const highlights: { entities: SelectedEntity[]; wireIds: string[]; shapeIds: string[] }[] = [];
  const base: Record<string, unknown> = {
    pickFilter: 'all',
    pickSketchWires: false,
    pickAxes: false,
    pickPlanes: false,
    pickVertices: false,
    missedSketchRender: false,
    isRegionPicking: false,
    currentSceneObjects: [],
    sceneContext: {
      scene: new Scene(),
      renderer: { domElement: document.createElement('canvas') },
      camera: new PerspectiveCamera(),
      requestRender: () => {},
    },
    highlightEntities: (entities: SelectedEntity[], wireIds: string[] = [], shapeIds: string[] = []) =>
      highlights.push({ entities, wireIds, shapeIds }),
    clearHighlight: () => highlights.push({ entities: [], wireIds: [], shapeIds: [] }),
  };
  const viewer = new Proxy(base, {
    get: (target, key) => (key in target ? target[key as string] : () => () => {}),
    set: (target, key, value) => {
      target[key as string] = value;
      return true;
    },
  }) as unknown as Viewer;
  return { viewer, highlights, channels: base };
}

type Field = 'angle' | 'radius' | 'k-factor';
type Tabs = 'keep-tabs' | 'align-tabs';

/** The Sheet Metal menu as main.ts builds it — Rules, Tab, Flange, Contour Flange, Bend, Flat Pattern — with the dialog opened from its cell. */
function mount(opts: { objects?: SceneObjectRender[]; rules?: SceneObjectRender | null; hooks?: BendHooks } = {}) {
  unmount();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const navbar = new Navbar(container);
  navbar.addGroup('create', { immune: true });
  navbar.addGroup('transform');
  const menu = new ToolMenu(navbar, {
    group: 'sheet-metal', before: 'transform', label: 'Sheet Metal', icon: 'sheet-metal', tip: 'Sheet metal tools',
    tool: 'sheet-metal', bench: 'Sheet Metal', quickFindPrefix: 'part', emptyText: 'No tools yet',
  });
  menus.push(menu);
  // Added ahead of the others: the menu orders its cells, not their construction.
  const cell = menu.add({ id: 'bend', label: 'Bend', iconSrc: 'icons/bend.png', tip: 'Fold a wall along a line drawn on it', order: 40 });
  menu.add({ id: 'flat-pattern', label: 'Flat Pattern', iconSrc: 'icons/flat-pattern.png', tip: 'Show the part unfolded', order: 90 });
  menu.add({ id: 'contour-flange', label: 'Contour Flange', iconSrc: 'icons/contour-flange.png', tip: 'Fold a profile', order: 30 });
  menu.add({ id: 'flange', label: 'Flange', iconSrc: 'icons/flange.png', tip: 'Bend a wall up', order: 20 });
  menu.add({ id: 'tab', label: 'Tab', iconSrc: 'icons/tab.png', tip: 'Make a flat wall', order: 10 });
  menu.add({ id: 'sheet-metal-rules', label: 'Rules', iconSrc: 'icons/sheet-metal-rules.png', tip: 'Set the rules', order: 0 });
  const page = { rules: opts.rules === undefined ? RULES : opts.rules };
  const asked: TabPlace[] = [];
  const rulesEdits: TabPlace[] = [];
  const { viewer, highlights, channels } = stubViewer();
  const service = new BendFeatureService(container, viewer, cell, {
    rulesFor: (place) => {
      asked.push(place);
      return page.rules;
    },
    onEditRules: (place) => rulesEdits.push(place),
    ...opts.hooks,
  });
  services.push(service);
  service.update(opts.objects ?? scene());
  const frameChanges: number[] = [];
  service.onFrameChanged = () => frameChanges.push(service.getLineFrames().length);

  const menuButton = container.querySelector<HTMLElement>('[data-tool="sheet-metal"] button')!;
  const cellButton = () => {
    if (!menu.isOpen) {
      menuButton.click();
    }
    return document.querySelector<HTMLButtonElement>('[data-role="sheet-metal-menu"] [data-tool="bend"] button')!;
  };
  const panel = () => document.getElementById('fluidcad-bend-panel')!;
  const el = <T extends HTMLElement = HTMLElement>(role: string) => panel().querySelector<T>(`[data-role="${role}"]`)!;
  const input = (role: Field) => el<HTMLInputElement>(role);
  const tabsOf = (role: Tabs) => [...el(role).querySelectorAll<HTMLButtonElement>('button')];
  return {
    container, menu, cell, service, page, asked, rulesEdits, highlights, channels, frameChanges, menuButton, cellButton, panel, el, input,
    chips: () => [...el('lines-slot').querySelectorAll<HTMLElement>('span.truncate[title]')].map(chip => chip.textContent),
    remove: (index: number) => el('lines-slot').querySelectorAll<HTMLButtonElement>('button[title="Remove this selection"]')[index].click(),
    message: () => el('message').textContent,
    labels: (role: Tabs) => tabsOf(role).map(tab => tab.textContent!.trim()),
    tab: (role: Tabs, label: string) => tabsOf(role).find(tab => tab.textContent!.trim() === label)!.click(),
    chosen: (role: Tabs) => tabsOf(role).filter(tab => tab.className.includes('btn-primary')).map(tab => tab.textContent!.trim()),
    type: (role: Field, value: string) => {
      input(role).value = value;
      input(role).dispatchEvent(new Event('input', { bubbles: true }));
    },
    toggleFlip: () => {
      const flip = el<HTMLInputElement>('flip');
      flip.checked = !flip.checked;
      flip.dispatchEvent(new Event('change', { bubbles: true }));
    },
    click: (entity: TopoPick) => service.handleClick(entity.shapeId, entity.sub),
    apply: async () => {
      el('apply').click();
      await vi.advanceTimersByTimeAsync(0);
    },
  };
}

/** The bodies sent to a route, without the fields the page adds (the active part, the value scope). */
const sent = (route: string) => server.bodies(route).map(({ activePart: _p, valueScope: _s, ...body }) => body);
/** What Apply sent, previews left out. */
const applies = () => sent('api/apply-feature').filter(body => !body.preview);
const preview = () => vi.advanceTimersByTimeAsync(300);

/** The fold line of the sketch on line 7, as Apply sends it and as the preview addresses it. */
const LINE_PICK = { kind: 'sketch-entity', sketch: at(7), entity: at(8, 2) };
const LINE_GHOST = { kind: 'statement', filePath: FILE, line: 8 };
const EDGE = { kind: 'edge', shapeId: 'tab-solid', index: 3 };

/** Every option at what a new bend opens on. */
const OPTIONS = { angle: 90, flip: false, keep: 'larger', align: 'center', radius: null, kFactor: null };
const GHOST = { feature: 'bend', lines: [LINE_GHOST], ...OPTIONS };

/** A fold of the wall: its moving side and its bend, one body. */
const FOLD: GhostSolid['meshes'] = [
  {
    label: 'solid-faces', vertices: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
    indices: [0, 1, 2, 0, 2, 3], faceMapping: [0, 0],
  },
];
/** The line read across the wall at x = 30, the larger side (x > 30) staying, or the other once `keep` says so. */
const derivedFor = (keep: string) => {
  const fixedX = keep === 'other' ? -1 : 1;
  const line0 = { middleX: 30, middleY: 30, middleZ: 2, fixedX, fixedY: 0, fixedZ: 0, normalX: 0, normalY: 0, normalZ: 1, length: 60 };
  return {
    lineCount: 1,
    ...line0,
    ...Object.fromEntries(Object.entries(line0).map(([name, value]) => [`line0.${name}`, value])),
  };
};
const folded = (body: { keep: string }) => ({ success: true, solids: [{ meshes: FOLD }], derived: derivedFor(body.keep) });

describe('Bend in the Sheet Metal menu', () => {
  it('is the menu\'s cell after Contour Flange, opens the Bend dialog, its rows in order, and reads as armed while it is open', () => {
    const { menu, cell, service, menuButton, cellButton, panel, labels, chosen } = mount();
    menuButton.click();
    expect([...document.querySelectorAll<HTMLElement>('[data-role="sheet-metal-menu"] [data-tool]')].map(el => el.dataset.tool))
      .toEqual(['sheet-metal-rules', 'tab', 'flange', 'contour-flange', 'bend', 'flat-pattern']);
    expect(cellButton().textContent).toBe('Bend');
    expect(cellButton().getAttribute('aria-label')).toBe('Fold a wall along a line drawn on it');
    expect(cellButton().querySelector('img')!.getAttribute('src')).toBe('icons/bend.png');

    cellButton().click();
    expect(service.isActive).toBe(true);
    expect(menu.isOpen).toBe(false);
    expect(cell.active).toBe(true);
    expect(menuButton.className).toBe(TOOLBAR_BTN_ACTIVE);
    expect(panel().classList.contains('hidden')).toBe(false);
    const order = ['Bend', 'Lines', 'Angle', 'Flip', 'Fixed side', 'Alignment', 'Override rules', 'Thickness'];
    const text = panel().textContent!;
    const found = order.map(label => text.indexOf(label));
    expect(found.every(index => index >= 0), JSON.stringify(found)).toBe(true);
    expect([...found].sort((a, b) => a - b)).toEqual(found);
    expect(labels('keep-tabs')).toEqual(['Larger', 'Other']);
    expect(labels('align-tabs')).toEqual(['Center', 'Start', 'End']);
    expect(BEND_KEEPS).toEqual(['larger', 'other']);
    expect(BEND_ALIGNS).toEqual(['center', 'start', 'end']);
    expect(chosen('keep-tabs')).toEqual(['Larger']);
    expect(chosen('align-tabs')).toEqual(['Center']);

    cellButton().click();
    expect(service.isActive).toBe(false);
    expect(menuButton.className).toBe(TOOLBAR_BTN_BASE);
  });

  it('greys its cell until the scene holds a solid', () => {
    const { service, cell, cellButton } = mount({ objects: [] });
    expect(cell.disabled).toBe(true);
    expect(cellButton().disabled).toBe(true);
    expect(toolIndex.get('part:bend')!.isDisabled!()).toBe(true);
    service.update(scene());
    expect(cellButton().disabled).toBe(false);
  });

  it('is run by Quick Find as part:bend under Sheet Metal, and found by fold, sketched bend, bend line and crease', () => {
    const { service } = mount();
    const entry = toolIndex.get('part:bend')!;
    expect(entry.bench).toBe('Sheet Metal');
    expect(entry.label).toBe('Bend');
    expect(entry.iconSrc).toBe('icons/bend.png');
    for (const word of ['fold', 'sketched bend', 'bend line', 'crease']) {
      expect(toolIndex.search(word).map(match => match.tool.id), word).toContain('part:bend');
    }
    entry.run();
    expect(service.isActive).toBe(true);
    expect(entry.isActive!()).toBe(true);
  });

  it('is held off as the flange is, saying why, while the part at hand states no rules', () => {
    const { cell, cellButton } = mount();
    const page = { statesRules: false };
    // main.ts locks the Flange and Bend cells together with this lock.
    const lock = new SheetMetalToolLock([cell], () => !page.statesRules, FlangeFeatureService.NEEDS_RULES);
    lock.sync();
    expect(cellButton().disabled).toBe(true);
    expect(cell.blockedReason).toBe(FlangeFeatureService.NEEDS_RULES);
    page.statesRules = true;
    lock.sync();
    expect(cellButton().disabled).toBe(false);
    expect(cell.blockedReason).toBeNull();
  });
});

describe('the Bend dialog — picks and requests', () => {
  it('opens with Lines armed, taking a line of a sketch on its own, a straight edge, and a curve whole — never a face', async () => {
    const rig = mount();
    rig.service.enter();
    expect(rig.service.dialogPanel.armedRow).toBe('lines');
    expect(rig.channels).toMatchObject({ pickFilter: 'edge', pickSketchWires: true, pickVertices: false });

    expect(rig.service.handleSketchPick('fold-wire')).toBe(true);
    rig.click(edge(3));
    expect(rig.service.handleTimelinePick(rowOf('ix'))).toBe(true);
    expect(rig.chips()).toEqual(['Line · Sketch 2', 'Edge · Tab 1', 'Intersection 1']);
    rig.click(face(2));
    expect(rig.chips()).toHaveLength(3);

    await rig.apply();
    expect(applies()).toEqual([{
      feature: 'bend', lines: [LINE_PICK, EDGE, { kind: 'statement', ...at(10) }], ...OPTIONS,
    }]);
    expect(rig.service.isActive).toBe(false);
  });

  it('refuses an Apply with no line, and one whose angle the engine refuses', async () => {
    const rig = mount();
    rig.service.enter();
    await rig.apply();
    expect(rig.message()).toBe(EMPTY_LINES);

    rig.service.handleSketchPick('fold-wire');
    for (const angle of ['0', '180', '200']) {
      rig.type('angle', angle);
      await rig.apply();
      expect(rig.message(), angle).toMatch(/^The angle must be/);
    }
    rig.type('k-factor', '2');
    rig.type('angle', '45');
    await rig.apply();
    expect(rig.message()).toBe('The K-factor must be between 0 and 1.');
    expect(applies()).toEqual([]);
  });

  it('sends every option as the controls hold them, a blank angle as none', async () => {
    const rig = mount();
    rig.service.enter();
    rig.service.handleSketchPick('fold-wire');
    rig.type('angle', '45');
    rig.toggleFlip();
    rig.tab('keep-tabs', 'Other');
    rig.tab('align-tabs', 'End');
    rig.type('radius', '1.5');
    rig.type('k-factor', '0.3');
    await rig.apply();
    expect(applies().at(-1)).toEqual({
      feature: 'bend', lines: [LINE_PICK], angle: 45, flip: true, keep: 'other', align: 'end', radius: 1.5, kFactor: 0.3,
    });

    const blank = mount();
    blank.service.enter();
    blank.service.handleSketchPick('fold-wire');
    blank.type('angle', '');
    await blank.apply();
    expect(applies().at(-1)).toEqual({ feature: 'bend', lines: [LINE_PICK], ...OPTIONS, angle: null });
  });

  it('opens a second time on its defaults, whatever the last one chose', () => {
    const rig = mount();
    rig.service.enter();
    rig.type('angle', '30');
    rig.toggleFlip();
    rig.tab('keep-tabs', 'Other');
    rig.tab('align-tabs', 'Start');
    rig.type('radius', '4');
    rig.service.exit();
    rig.service.enter();
    expect(rig.input('angle').value).toBe('90');
    expect(rig.el<HTMLInputElement>('flip').checked).toBe(false);
    expect(rig.chosen('keep-tabs')).toEqual(['Larger']);
    expect(rig.chosen('align-tabs')).toEqual(['Center']);
    expect(rig.input('radius').value).toBe('');
    expect(rig.el<HTMLInputElement>('override-toggle').checked).toBe(false);
  });
});

describe('the Bend dialog — preview and the side that stays', () => {
  it('previews nothing until a line is picked, then the fold as added material, and answers the line for the arrow', async () => {
    const set = vi.spyOn(FeatureGhostOverlay.prototype, 'set');
    server.routes.set('api/feature-ghost', folded);
    const rig = mount();
    rig.service.enter();
    await preview();
    expect(server.count('api/feature-ghost')).toBe(0);
    expect(rig.service.getLineFrames()).toEqual([]);

    rig.service.handleSketchPick('fold-wire');
    await preview();
    // No operation, and no exclude for a new statement.
    expect(sent('api/feature-ghost')).toEqual([GHOST]);
    expect(sent('api/apply-feature').at(-1)).toEqual({ feature: 'bend', lines: [LINE_PICK], ...OPTIONS, preview: true });
    expect(set).toHaveBeenLastCalledWith([{ meshes: FOLD }], 'add');
    expect(rig.service.getLineFrames()).toEqual([{ middle: [30, 30, 2], fixed: [1, 0, 0], normal: [0, 0, 1], length: 60 }]);
    expect(rig.frameChanges.at(-1)).toBe(1);

    rig.service.exit();
    expect(rig.service.getLineFrames()).toEqual([]);
    expect(rig.frameChanges.at(-1)).toBe(0);
  });

  it('keeps the other side when the arrow is clicked: the tabs follow and the preview runs again, the arrow turned', async () => {
    server.routes.set('api/feature-ghost', folded);
    const rig = mount();
    rig.service.enter();
    rig.service.handleSketchPick('fold-wire');
    await preview();
    rig.service.toggleKeep();
    expect(rig.chosen('keep-tabs')).toEqual(['Other']);
    await preview();
    expect(sent('api/feature-ghost').at(-1)).toEqual({ ...GHOST, keep: 'other' });
    expect(rig.service.getLineFrames()[0].fixed).toEqual([-1, 0, 0]);
    rig.service.toggleKeep();
    expect(rig.chosen('keep-tabs')).toEqual(['Larger']);

    // Closed, the arrow keeps nothing.
    rig.service.exit();
    rig.service.toggleKeep();
    rig.service.enter();
    expect(rig.chosen('keep-tabs')).toEqual(['Larger']);
  });

  it('sends each option to the preview, the angle 90 where the field is blank, and nothing while a field does not read', async () => {
    server.routes.set('api/feature-ghost', folded);
    const rig = mount();
    rig.service.enter();
    rig.service.handleSketchPick('fold-wire');
    rig.type('angle', '');
    rig.toggleFlip();
    rig.tab('align-tabs', 'Start');
    rig.type('k-factor', '0.4');
    await preview();
    expect(sent('api/feature-ghost').at(-1)).toEqual({ ...GHOST, flip: true, align: 'start', kFactor: 0.4 });
    const count = server.count('api/feature-ghost');
    rig.type('angle', '180');
    await preview();
    expect(server.count('api/feature-ghost')).toBe(count);
  });

  it('shows a refusal the engine marks as the dialog\'s message, holding Apply, with no arrow', async () => {
    const REFUSAL = 'bend: the line does not cross the wall from edge to edge.';
    server.routes.set('api/feature-ghost', () => ({ success: false, surface: true, reason: REFUSAL }));
    const rig = mount();
    rig.service.enter();
    rig.service.handleSketchPick('fold-wire');
    await preview();
    expect(rig.message()).toBe(REFUSAL);
    expect(rig.service.getLineFrames()).toEqual([]);
    await rig.apply();
    expect(applies()).toEqual([]);
  });
});

describe('the Bend dialog — the rules', () => {
  it('shows the thickness the rules state with what they give the bend, and links to the Rules dialog', () => {
    const rig = mount();
    rig.service.enter();
    rig.service.handleSketchPick('fold-wire');
    expect(rig.el('rules-thickness').textContent!.replace(/\s+/g, ' ').trim()).toBe('Thickness 2 mm (rules) Edit rules');
    // The line is drawn at the top level, no part active: the rules of the file's top level.
    expect(rig.asked.at(-1)).toEqual({ part: null });
    expect(rig.input('radius').placeholder).toBe('3');
    expect(rig.input('k-factor').placeholder).toBe('0.45');

    rig.el('edit-rules').click();
    expect(rig.service.isActive).toBe(false);
    expect(rig.rulesEdits).toEqual([{ part: null }]);
  });

  it('says so where the part states no rules', () => {
    const rig = mount({ rules: null });
    rig.service.enter();
    expect(rig.el('rules-thickness').textContent).toContain('— no rules');
    expect(rig.input('radius').placeholder).toBe('rules');
    expect(rig.input('k-factor').placeholder).toBe('rules');
  });
});

describe('editing a bend', () => {
  /** Each chip's tooltip: the element as the statement writes it. */
  const titles = (rig: ReturnType<typeof mount>) =>
    [...rig.el('lines-slot').querySelectorAll<HTMLElement>('span.truncate[title]')].map(chip => chip.getAttribute('title'));

  const TARGET: FeatureEditTarget = at(11);
  const PARSED = {
    feature: 'bend',
    linesTexts: ['marks.geometries.fold'],
    linesRefs: [null],
    linesArg: 'marks.geometries.fold',
    angleText: '60',
    flip: true,
    keep: 'other',
    align: 'start',
    radiusText: null,
    kFactorText: '0.3',
    rulesText: null,
  } as ParsedFeatureOf<'bend'>;
  const SOURCES = { ok: true, feature: 'bend', lines: [{ kind: 'sketch', ...at(8, 2) }] };
  // The bend is the scene's sixth row: the session rolls back to just before it.
  const INFO = { index: 5, type: 'bend', expectedStatement: "bend(marks.geometries.fold).angle(60).flip().keep('other').align('start').kFactor(0.3).name('Bend 1')" };
  const BOUNDARY = { index: 5, type: 'bend', line: 11, column: 0 };
  const EXCLUDE = { filePath: FILE, line: 11 };
  const EDIT = {
    feature: 'bend', edit: TARGET, expectedStatement: INFO.expectedStatement,
    angle: 60, flip: true, keep: 'other', align: 'start', radius: null, kFactor: 0.3,
  };

  /** Open the dialog over the bend, the engine resolving its line, and land at the boundary. */
  async function openEdit(parsed: Partial<typeof PARSED> = {}) {
    server.routes.set('api/feature/sources', () => SOURCES);
    server.routes.set('api/feature-ghost', folded);
    const rig = mount({ objects: scene(true) });
    rig.service.enterEdit(TARGET, { ...PARSED, ...parsed }, INFO);
    await vi.advanceTimersByTimeAsync(0);
    rig.service.handleSceneRendered(scene(true), 4, true);
    await preview();
    return rig;
  }

  it('reopens on a chip for the statement\'s line, read as a create reads it, and its options as written, previewing the fold as it was', async () => {
    const rig = await openEdit();
    expect(rig.panel().textContent).toContain('Edit bend');
    // The line as the engine resolved it, named as a pick of it is; as written, its tooltip.
    expect(rig.chips()).toEqual(['Line · Sketch 2']);
    expect(titles(rig)).toEqual(['marks.geometries.fold']);
    expect(rig.input('angle').value).toBe('60');
    expect(rig.el<HTMLInputElement>('flip').checked).toBe(true);
    expect(rig.chosen('keep-tabs')).toEqual(['Other']);
    expect(rig.chosen('align-tabs')).toEqual(['Start']);
    expect(rig.input('k-factor').value).toBe('0.3');
    // The group of overrides opens on the one the statement states.
    expect(rig.el<HTMLInputElement>('override-toggle').checked).toBe(true);
    expect(server.bodies('api/feature/sources')).toEqual([{ before: BOUNDARY }]);
    // The kept line stands as its own statement on the preview wire, read as of before the statement, which took it.
    expect(server.bodies('api/feature-ghost').at(-1)).toEqual({
      ...GHOST, angle: 60, flip: true, keep: 'other', align: 'start', kFactor: 0.3,
      exclude: EXCLUDE, valueScope: { kind: 'statement', ...TARGET },
    });
    // The rules asked are those around the statement.
    expect(rig.asked.at(-1)).toEqual({ statement: TARGET });
  });

  it('reopens a statement of two lines on a chip per line, each read as a create reads it; a chip\'s ✕ lets that line go, the other kept as written', async () => {
    // The sketch holds a second line where the curve was: the statement bends along both.
    const objects = scene(true).map(obj => obj.id !== 'ix' ? obj : {
      id: 'other', type: 'line', parentId: 'marks', ownShapes: [], sourceLocation: at(9, 2),
      sceneShapes: [{ shapeId: 'other-wire', shapeType: 'edge', meshes: MESH }],
    } as unknown as SceneObjectRender);
    server.routes.set('api/feature/sources', () => ({ ...SOURCES, lines: [{ kind: 'sketch', ...at(8, 2) }, { kind: 'sketch', ...at(9, 2) }] }));
    server.routes.set('api/feature-ghost', folded);
    const rig = mount({ objects });
    const texts = ['marks.geometries.fold', 'marks.geometries.other'];
    rig.service.enterEdit(TARGET, { ...PARSED, linesTexts: texts, linesRefs: [null, null], linesArg: `[${texts.join(', ')}]` }, INFO);
    await vi.advanceTimersByTimeAsync(0);
    rig.service.handleSceneRendered(objects, 4, true);
    await preview();
    expect(rig.chips()).toEqual(['Line · Sketch 2', 'Line · Sketch 2']);
    expect(titles(rig)).toEqual(texts);

    rig.remove(1);
    expect(rig.chips()).toEqual(['Line · Sketch 2']);
    expect(titles(rig)).toEqual(['marks.geometries.fold']);
    await rig.apply();
    // The line left is written back as the statement has it, by its place.
    expect(applies().at(-1)).toEqual({ ...EDIT, lines: [{ kind: 'verbatim', sourceIndex: 0 }] });
  });

  it('restates every option on Apply, the line kept as written until it is re-picked', async () => {
    const untouched = await openEdit();
    await untouched.apply();
    expect(applies()).toEqual([EDIT]);
    expect(untouched.service.isActive).toBe(false);

    const changed = await openEdit();
    changed.type('angle', '120');
    changed.tab('keep-tabs', 'Larger');
    changed.type('k-factor', '');
    await changed.apply();
    expect(applies().at(-1)).toEqual({ ...EDIT, angle: 120, keep: 'larger', kFactor: null });
  });

  it('sends the lines whole once they changed: a new line of the sketch, or an edge with the boundary', async () => {
    const rig = await openEdit();
    rig.remove(0);
    rig.click(edge(3));
    await preview();
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ lines: [EDGE], exclude: EXCLUDE });
    await rig.apply();
    expect(applies().at(-1)).toEqual({ ...EDIT, before: BOUNDARY, lines: [EDGE] });

    const line = await openEdit();
    line.remove(0);
    line.service.handleSketchPick('fold-wire');
    await line.apply();
    expect(applies().at(-1)).toEqual({ ...EDIT, lines: [LINE_PICK] });

    const emptied = await openEdit();
    emptied.remove(0);
    await emptied.apply();
    expect(emptied.message()).toBe(EMPTY_LINES);
  });

  it('opens from a bend row through the registry, and a statement the server cannot edit says why', async () => {
    server.routes.set('api/feature/sources', () => SOURCES);
    const rig = mount({ objects: scene(true) });
    const registry = new FeatureDialogRegistry();
    // Every other dialog a stand-in that is never open: only the routing is read.
    const idle = { isActive: false, isEditing: false, isPicking: false, sketchUISuspended: false, exit: () => {}, handleSceneRendered: () => {} };
    const others = new Proxy({} as Record<string, unknown>, { get: (_target, key) => key === 'bend' ? rig.service : idle });
    PartFeatureDialogs.register(registry, others as unknown as PartDialogServices);

    expect(registry.editsRowType('bend')).toBe(true);
    const dialog = registry.forStatement(PARSED)!;
    expect(dialog.id).toBe('bend');
    dialog.enterEdit!(TARGET, PARSED, INFO, rowOf('bd'));
    expect(rig.service.isEditing).toBe(true);
    expect(rig.chips()).toEqual(['marks.geometries.fold']);

    const REASON = 'bend() takes the line, or a list of lines, as its one argument — edit it in the source';
    server.routes.set('api/feature/parse', () => ({ error: REASON }));
    expect(await parseFeatureAt(TARGET)).toEqual({ ok: false, reason: REASON });
  });
});
