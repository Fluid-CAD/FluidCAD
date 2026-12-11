// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import { JOG_KEEPS, JOG_MEASURES, parseFeatureAt, setActivePartProvider, type FeatureEditTarget, type GhostSolid } from '../src/api';
import { EMPTY_LINE, ONE_LINE } from '../src/interactive/create-feature/jog-panel';
import { JogFeatureService, type JogHooks } from '../src/interactive/create-feature/jog-service';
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

// The sheet metal Jog dialog of the Sheet Metal menu: `jog(line, offset)`,
// a step in a flat wall along a line drawn on it — two opposite bends with
// a short middle wall, the far side parallel, shifted by the offset. Its
// Line row takes one line of a sketch on its own (a click on the sketch's
// wire), a straight edge, or a curve whole, and refuses a second; its
// options are the offset and what it is measured between (Inside, Outside,
// Overall), the angle and Flip, the side that stays (Larger, Other),
// Preserve material (off: `.fixedLength()`), and this jog's own radius and
// K-factor over the rules'. The preview draws the step as added material
// and answers the line, which the bend's arrow on the model points from to
// the side that stays, and the smallest offset, shown under the field. A
// timeline double-click reopens the statement, and Apply restates every
// option. The dialog talks to a stubbed network (FakeSelectionServer); the
// page's knowledge of the rules stands in through the `rulesFor` hook.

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
const services: JogFeatureService[] = [];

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
 * step line (lines 7 and 8), a curve across the wall (line 10) and, with
 * `withJog`, the jog an edit opens over (line 11).
 */
function scene(withJog = false): SceneObjectRender[] {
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
    ...(withJog ? [{
      id: 'jg', type: 'jog', name: 'Jog 1', ownShapes: [], sourceLocation: at(11),
      sceneShapes: [{ shapeId: 'jg-solid', shapeType: 'solid', meshes: MESH }],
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

type Field = 'offset' | 'angle' | 'radius' | 'k-factor';
type Tabs = 'measure-tabs' | 'keep-tabs';

/** The Sheet Metal menu as main.ts builds it — Rules, Tab, Flange, Contour Flange, Bend, Jog, Hem, Flat Pattern — with the dialog opened from its cell. */
function mount(opts: { objects?: SceneObjectRender[]; rules?: SceneObjectRender | null; hooks?: JogHooks } = {}) {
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
  const cell = menu.add({ id: 'jog', label: 'Jog', iconSrc: 'icons/jog.png', tip: 'Step a wall along a line drawn on it: two opposite bends', order: 45 });
  menu.add({ id: 'flat-pattern', label: 'Flat Pattern', iconSrc: 'icons/flat-pattern.png', tip: 'Show the part unfolded', order: 90 });
  menu.add({ id: 'hem', label: 'Hem', iconSrc: 'icons/hem.png', tip: 'Fold the border back', order: 50 });
  menu.add({ id: 'bend', label: 'Bend', iconSrc: 'icons/bend.png', tip: 'Fold a wall along a line', order: 40 });
  menu.add({ id: 'contour-flange', label: 'Contour Flange', iconSrc: 'icons/contour-flange.png', tip: 'Fold a profile', order: 30 });
  menu.add({ id: 'flange', label: 'Flange', iconSrc: 'icons/flange.png', tip: 'Bend a wall up', order: 20 });
  menu.add({ id: 'tab', label: 'Tab', iconSrc: 'icons/tab.png', tip: 'Make a flat wall', order: 10 });
  menu.add({ id: 'sheet-metal-rules', label: 'Rules', iconSrc: 'icons/sheet-metal-rules.png', tip: 'Set the rules', order: 0 });
  const page = { rules: opts.rules === undefined ? RULES : opts.rules };
  const asked: TabPlace[] = [];
  const rulesEdits: TabPlace[] = [];
  const { viewer, highlights, channels } = stubViewer();
  const service = new JogFeatureService(container, viewer, cell, {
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
    return document.querySelector<HTMLButtonElement>('[data-role="sheet-metal-menu"] [data-tool="jog"] button')!;
  };
  const panel = () => document.getElementById('fluidcad-jog-panel')!;
  const el = <T extends HTMLElement = HTMLElement>(role: string) => panel().querySelector<T>(`[data-role="${role}"]`)!;
  const input = (role: Field) => el<HTMLInputElement>(role);
  const tabsOf = (role: Tabs) => [...el(role).querySelectorAll<HTMLButtonElement>('button')];
  const toggle = (role: 'flip' | 'preserve') => {
    const box = el<HTMLInputElement>(role);
    box.checked = !box.checked;
    box.dispatchEvent(new Event('change', { bubbles: true }));
  };
  return {
    container, menu, cell, service, page, asked, rulesEdits, highlights, channels, frameChanges, menuButton, cellButton, panel, el, input,
    chips: () => [...el('line-slot').querySelectorAll<HTMLElement>('span.truncate[title]')].map(chip => chip.textContent),
    remove: (index: number) => el('line-slot').querySelectorAll<HTMLButtonElement>('button[title="Remove this selection"]')[index].click(),
    message: () => el('message').textContent,
    minimum: () => (el('offset-minimum').classList.contains('hidden') ? null : el('offset-minimum').textContent),
    labels: (role: Tabs) => tabsOf(role).map(tab => tab.textContent!.trim()),
    tab: (role: Tabs, label: string) => tabsOf(role).find(tab => tab.textContent!.trim() === label)!.click(),
    chosen: (role: Tabs) => tabsOf(role).filter(tab => tab.className.includes('btn-primary')).map(tab => tab.textContent!.trim()),
    type: (role: Field, value: string) => {
      input(role).value = value;
      input(role).dispatchEvent(new Event('input', { bubbles: true }));
    },
    toggleFlip: () => toggle('flip'),
    togglePreserve: () => toggle('preserve'),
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

/** The step line of the sketch on line 7, as Apply sends it and as the preview addresses it. */
const LINE_PICK = { kind: 'sketch-entity', sketch: at(7), entity: at(8, 2) };
const LINE_GHOST = { kind: 'statement', filePath: FILE, line: 8 };
const EDGE = { kind: 'edge', shapeId: 'tab-solid', index: 3 };

/** Every option at what a new jog opens on: an offset of 5 measured inside, 90°, material preserved. */
const OPTIONS = {
  offset: 5, measure: 'inside', angle: 90, flip: false, keep: 'larger', fixedLength: false, radius: null, kFactor: null,
};
const GHOST = { feature: 'jog', line: [LINE_GHOST], ...OPTIONS };

/** A step of the wall: its two bends, its middle wall and its far side, one body. */
const STEP: GhostSolid['meshes'] = [
  {
    label: 'solid-faces', vertices: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
    indices: [0, 1, 2, 0, 2, 3], faceMapping: [0, 0],
  },
];
/** The line read across the wall at x = 30, the larger side (x > 30) staying, or the other once `keep` says so; the smallest offset 4. */
const derivedFor = (keep: string) => {
  const fixedX = keep === 'other' ? -1 : 1;
  const line0 = { middleX: 30, middleY: 30, middleZ: 2, fixedX, fixedY: 0, fixedZ: 0, normalX: 0, normalY: 0, normalZ: 1, length: 60 };
  return {
    lineCount: 1,
    ...line0,
    ...Object.fromEntries(Object.entries(line0).map(([name, value]) => [`line0.${name}`, value])),
    minimum: 4,
    added: 0,
  };
};
const stepped = (body: { keep: string }) => ({ success: true, solids: [{ meshes: STEP }], derived: derivedFor(body.keep) });

describe('Jog in the Sheet Metal menu', () => {
  it('is the menu\'s cell after Bend, opens the Jog dialog, its rows in order and its defaults, and reads as armed while it is open', () => {
    const { menu, cell, service, menuButton, cellButton, panel, el, input, labels, chosen, minimum } = mount();
    menuButton.click();
    expect([...document.querySelectorAll<HTMLElement>('[data-role="sheet-metal-menu"] [data-tool]')].map(el => el.dataset.tool))
      .toEqual(['sheet-metal-rules', 'tab', 'flange', 'contour-flange', 'bend', 'jog', 'hem', 'flat-pattern']);
    expect(cellButton().textContent).toBe('Jog');
    expect(cellButton().getAttribute('aria-label')).toBe('Step a wall along a line drawn on it: two opposite bends');
    expect(cellButton().querySelector('img')!.getAttribute('src')).toBe('icons/jog.png');

    cellButton().click();
    expect(service.isActive).toBe(true);
    expect(menu.isOpen).toBe(false);
    expect(cell.active).toBe(true);
    expect(menuButton.className).toBe(TOOLBAR_BTN_ACTIVE);
    expect(panel().classList.contains('hidden')).toBe(false);
    const order = ['Jog', 'Line', 'Offset', 'Measure', 'Angle', 'Flip', 'Fixed side', 'Preserve material', 'Override rules', 'Thickness'];
    const text = panel().textContent!;
    const found = order.map(label => text.indexOf(label));
    expect(found.every(index => index >= 0), JSON.stringify(found)).toBe(true);
    expect([...found].sort((a, b) => a - b)).toEqual(found);
    expect(labels('measure-tabs')).toEqual(['Inside', 'Outside', 'Overall']);
    expect(labels('keep-tabs')).toEqual(['Larger', 'Other']);
    expect(JOG_MEASURES).toEqual(['inside', 'outside', 'overall']);
    expect(JOG_KEEPS).toEqual(['larger', 'other']);
    // Each measure wears a drawing of the step: its outline, and the skins it measures dashed.
    expect(el('measure-tabs').querySelectorAll('svg')).toHaveLength(3);
    expect(el('measure-tabs').querySelectorAll('svg path[stroke-dasharray]')).toHaveLength(3);
    // Each tab names its chain.
    expect([...el('measure-tabs').querySelectorAll('button')].map(tab => tab.title.match(/\.measure\("\w+"\)/)?.[0] ?? null))
      .toEqual([null, '.measure("outside")', '.measure("overall")']);
    expect(chosen('measure-tabs')).toEqual(['Inside']);
    expect(chosen('keep-tabs')).toEqual(['Larger']);
    expect(input('offset').value).toBe('5');
    expect(input('angle').value).toBe('90');
    expect(el<HTMLInputElement>('flip').checked).toBe(false);
    expect(el<HTMLInputElement>('preserve').checked).toBe(true);
    expect(el('preserve').closest('label')!.title).toMatch(/\.fixedLength\(\)/);
    expect(el<HTMLInputElement>('override-toggle').checked).toBe(false);
    expect(minimum()).toBeNull();

    cellButton().click();
    expect(service.isActive).toBe(false);
    expect(menuButton.className).toBe(TOOLBAR_BTN_BASE);
  });

  it('greys its cell until the scene holds a solid', () => {
    const { service, cell, cellButton } = mount({ objects: [] });
    expect(cell.disabled).toBe(true);
    expect(cellButton().disabled).toBe(true);
    expect(toolIndex.get('part:jog')!.isDisabled!()).toBe(true);
    service.update(scene());
    expect(cellButton().disabled).toBe(false);
  });

  it('is run by Quick Find as part:jog under Sheet Metal, and found by joggle, offset bend, step and z bend', () => {
    const { service } = mount();
    const entry = toolIndex.get('part:jog')!;
    expect(entry.bench).toBe('Sheet Metal');
    expect(entry.label).toBe('Jog');
    expect(entry.iconSrc).toBe('icons/jog.png');
    for (const word of ['jog', 'joggle', 'offset bend', 'step', 'z bend']) {
      expect(toolIndex.search(word).map(match => match.tool.id), word).toContain('part:jog');
    }
    entry.run();
    expect(service.isActive).toBe(true);
    expect(entry.isActive!()).toBe(true);
  });

  it('is held off as the bend is, saying why, while the part at hand states no rules', () => {
    const { cell, cellButton } = mount();
    const page = { statesRules: false };
    // main.ts locks the Flange, Bend and Jog cells together with this lock.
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

describe('the Jog dialog — picks and requests', () => {
  it('opens with Line armed, taking a line of a sketch on its own, a straight edge or a curve whole — never a face', async () => {
    const rig = mount();
    rig.service.enter();
    expect(rig.service.dialogPanel.armedRow).toBe('line');
    expect(rig.channels).toMatchObject({ pickFilter: 'edge', pickSketchWires: true, pickVertices: false });

    expect(rig.service.handleSketchPick('fold-wire')).toBe(true);
    expect(rig.chips()).toEqual(['Line · Sketch']);
    rig.click(face(2));
    expect(rig.chips()).toEqual(['Line · Sketch']);
    await rig.apply();
    expect(applies()).toEqual([{ feature: 'jog', line: [LINE_PICK], ...OPTIONS }]);
    expect(rig.service.isActive).toBe(false);

    const curve = mount();
    curve.service.enter();
    expect(curve.service.handleTimelinePick(rowOf('ix'))).toBe(true);
    expect(curve.chips()).toEqual(['Intersection 1']);
    await curve.apply();
    expect(applies().at(-1)).toEqual({ feature: 'jog', line: [{ kind: 'statement', ...at(10) }], ...OPTIONS });

    const straight = mount();
    straight.service.enter();
    straight.click(edge(3));
    expect(straight.chips()).toEqual(['Picked edge']);
    await straight.apply();
    expect(applies().at(-1)).toEqual({ feature: 'jog', line: [EDGE], ...OPTIONS });
  });

  it('takes one line: a second is refused at Apply, with no preview, until one of them is taken out', async () => {
    const rig = mount();
    rig.service.enter();
    rig.service.handleSketchPick('fold-wire');
    rig.click(edge(3));
    expect(rig.chips()).toEqual(['Line · Sketch', 'Picked edge']);
    await preview();
    expect(server.count('api/feature-ghost')).toBe(0);
    await rig.apply();
    expect(rig.message()).toBe(ONE_LINE);
    expect(applies()).toEqual([]);
    expect(rig.service.isActive).toBe(true);

    rig.remove(0);
    await rig.apply();
    expect(applies()).toEqual([{ feature: 'jog', line: [EDGE], ...OPTIONS }]);
  });

  it('refuses an Apply with no line, with no offset or one not above 0, and with an angle not in (0, 90]', async () => {
    const rig = mount();
    rig.service.enter();
    await rig.apply();
    expect(rig.message()).toBe(EMPTY_LINE);

    rig.service.handleSketchPick('fold-wire');
    rig.type('offset', '');
    await rig.apply();
    expect(rig.message()).toBe('Give the offset.');
    for (const offset of ['0', '-2']) {
      rig.type('offset', offset);
      await rig.apply();
      expect(rig.message(), offset).toBe('The offset must be greater than 0.');
    }
    rig.type('offset', '5');
    for (const angle of ['0', '-10', '91', '180']) {
      rig.type('angle', angle);
      await rig.apply();
      expect(rig.message(), angle).toBe('The angle must be more than 0 and at most 90.');
    }
    rig.type('angle', '90');
    rig.type('k-factor', '2');
    await rig.apply();
    expect(rig.message()).toBe('The K-factor must be between 0 and 1.');
    rig.type('k-factor', '');
    rig.type('radius', '0');
    await rig.apply();
    expect(rig.message()).toBe('The bend radius must be greater than 0.');
    expect(applies()).toEqual([]);
  });

  it('sends every option as the controls hold them, a blank angle as none, and Preserve material off as .fixedLength()', async () => {
    const rig = mount();
    rig.service.enter();
    rig.service.handleSketchPick('fold-wire');
    rig.type('offset', '8');
    rig.tab('measure-tabs', 'Outside');
    rig.type('angle', '45');
    rig.toggleFlip();
    rig.tab('keep-tabs', 'Other');
    rig.togglePreserve();
    rig.type('radius', '1.5');
    rig.type('k-factor', '0.33');
    await rig.apply();
    expect(applies().at(-1)).toEqual({
      feature: 'jog', line: [LINE_PICK], offset: 8, measure: 'outside', angle: 45, flip: true, keep: 'other', fixedLength: true,
      radius: 1.5, kFactor: 0.33,
    });

    const blank = mount();
    blank.service.enter();
    blank.service.handleSketchPick('fold-wire');
    blank.type('angle', '');
    blank.tab('measure-tabs', 'Overall');
    await blank.apply();
    expect(applies().at(-1)).toEqual({ feature: 'jog', line: [LINE_PICK], ...OPTIONS, measure: 'overall', angle: null });

    // Preserve material alone: on writes nothing, off the one chain.
    const fixed = mount();
    fixed.service.enter();
    fixed.service.handleSketchPick('fold-wire');
    fixed.togglePreserve();
    await fixed.apply();
    expect(applies().at(-1)).toEqual({ feature: 'jog', line: [LINE_PICK], ...OPTIONS, fixedLength: true });
  });

  it('opens a second time on its defaults, whatever the last one chose', () => {
    const rig = mount();
    rig.service.enter();
    rig.type('offset', '12');
    rig.tab('measure-tabs', 'Overall');
    rig.type('angle', '30');
    rig.toggleFlip();
    rig.tab('keep-tabs', 'Other');
    rig.togglePreserve();
    rig.type('radius', '4');
    rig.service.exit();
    rig.service.enter();
    expect(rig.input('offset').value).toBe('5');
    expect(rig.chosen('measure-tabs')).toEqual(['Inside']);
    expect(rig.input('angle').value).toBe('90');
    expect(rig.el<HTMLInputElement>('flip').checked).toBe(false);
    expect(rig.chosen('keep-tabs')).toEqual(['Larger']);
    expect(rig.el<HTMLInputElement>('preserve').checked).toBe(true);
    expect(rig.input('radius').value).toBe('');
    expect(rig.el<HTMLInputElement>('override-toggle').checked).toBe(false);
  });
});

describe('the Jog dialog — preview and the side that stays', () => {
  it('previews nothing until a line is picked, then the step as added material, and answers the line for the arrow and the smallest offset', async () => {
    const set = vi.spyOn(FeatureGhostOverlay.prototype, 'set');
    server.routes.set('api/feature-ghost', stepped);
    const rig = mount();
    rig.service.enter();
    await preview();
    expect(server.count('api/feature-ghost')).toBe(0);
    expect(rig.service.getLineFrames()).toEqual([]);

    rig.service.handleSketchPick('fold-wire');
    await preview();
    // No operation, and no exclude for a new statement.
    expect(sent('api/feature-ghost')).toEqual([GHOST]);
    expect(sent('api/apply-feature').at(-1)).toEqual({ feature: 'jog', line: [LINE_PICK], ...OPTIONS, preview: true });
    expect(set).toHaveBeenLastCalledWith([{ meshes: STEP }], 'add');
    expect(rig.service.getLineFrames()).toEqual([{ middle: [30, 30, 2], fixed: [1, 0, 0], normal: [0, 0, 1], length: 60 }]);
    expect(rig.frameChanges.at(-1)).toBe(1);
    expect(rig.minimum()).toBe('More than 4 mm for these bends.');

    rig.service.exit();
    expect(rig.service.getLineFrames()).toEqual([]);
    expect(rig.frameChanges.at(-1)).toBe(0);
    expect(rig.minimum()).toBeNull();
  });

  it('keeps the other side when the arrow is clicked: the tabs follow and the preview runs again, the arrow turned', async () => {
    server.routes.set('api/feature-ghost', stepped);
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
    server.routes.set('api/feature-ghost', stepped);
    const rig = mount();
    rig.service.enter();
    rig.service.handleSketchPick('fold-wire');
    rig.type('offset', '7.5');
    rig.tab('measure-tabs', 'Overall');
    rig.type('angle', '');
    rig.toggleFlip();
    rig.togglePreserve();
    rig.type('k-factor', '0.4');
    await preview();
    expect(sent('api/feature-ghost').at(-1)).toEqual({
      ...GHOST, offset: 7.5, measure: 'overall', flip: true, fixedLength: true, kFactor: 0.4,
    });
    const count = server.count('api/feature-ghost');
    rig.type('angle', '120');
    await preview();
    expect(server.count('api/feature-ghost')).toBe(count);
    rig.type('angle', '60');
    rig.type('offset', '');
    await preview();
    expect(server.count('api/feature-ghost')).toBe(count);
  });

  it('shows a refusal the engine marks as the dialog\'s message, holding Apply, with no arrow and no minimum under the offset', async () => {
    const REFUSAL = 'The offset is too small for two bends of this radius and angle (minimum 4 mm).';
    server.routes.set('api/feature-ghost', () => ({ success: false, surface: true, reason: REFUSAL }));
    const rig = mount();
    rig.service.enter();
    rig.service.handleSketchPick('fold-wire');
    rig.type('offset', '1');
    await preview();
    expect(rig.message()).toBe(REFUSAL);
    expect(rig.service.getLineFrames()).toEqual([]);
    expect(rig.minimum()).toBeNull();
    await rig.apply();
    expect(applies()).toEqual([]);
  });
});

describe('the Jog dialog — the rules', () => {
  it('shows the thickness the rules state with what they give the bends, and links to the Rules dialog', () => {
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

describe('editing a jog', () => {
  /** Each chip's tooltip: the element as the statement writes it. */
  const titles = (rig: ReturnType<typeof mount>) =>
    [...rig.el('line-slot').querySelectorAll<HTMLElement>('span.truncate[title]')].map(chip => chip.getAttribute('title'));

  const TARGET: FeatureEditTarget = at(11);
  const PARSED = {
    feature: 'jog',
    lineTexts: ['marks.geometries.fold'],
    lineRefs: [null],
    lineArg: 'marks.geometries.fold',
    offset: 'depth * 2',
    offsetArg: 'depth * 2',
    measure: 'outside',
    angleText: '45',
    flip: true,
    keep: 'other',
    fixedLength: true,
    radiusText: '1.5',
    kFactorText: null,
    rulesText: null,
  } as ParsedFeatureOf<'jog'>;
  const SOURCES = { ok: true, feature: 'jog', line: [{ kind: 'sketch', ...at(8, 2) }] };
  // The jog is the scene's sixth row: the session rolls back to just before it.
  const INFO = {
    index: 5, type: 'jog',
    expectedStatement: "jog(marks.geometries.fold, depth * 2).measure('outside').angle(45).flip().keep('other').fixedLength().radius(1.5).name('Jog 1')",
  };
  const BOUNDARY = { index: 5, type: 'jog', line: 11, column: 0 };
  const EXCLUDE = { filePath: FILE, line: 11 };
  const EDIT = {
    feature: 'jog', edit: TARGET, expectedStatement: INFO.expectedStatement,
    offset: 'depth * 2', measure: 'outside', angle: 45, flip: true, keep: 'other', fixedLength: true, radius: 1.5, kFactor: null,
  };

  /** Open the dialog over the jog, the engine resolving its line, and land at the boundary. */
  async function openEdit(parsed: Partial<typeof PARSED> = {}) {
    server.routes.set('api/feature/sources', () => SOURCES);
    server.routes.set('api/feature-ghost', stepped);
    const rig = mount({ objects: scene(true) });
    rig.service.enterEdit(TARGET, { ...PARSED, ...parsed }, INFO);
    await vi.advanceTimersByTimeAsync(0);
    rig.service.handleSceneRendered(scene(true), 4, true);
    await preview();
    return rig;
  }

  it('reopens on a chip for the statement\'s line, read as a create reads it, and its offset and options as written, previewing the step as it was', async () => {
    const rig = await openEdit();
    expect(rig.panel().textContent).toContain('Edit jog');
    // The line as the engine resolved it, named as a pick of it is; as written, its tooltip.
    expect(rig.chips()).toEqual(['Line · Sketch']);
    expect(titles(rig)).toEqual(['marks.geometries.fold']);
    expect(rig.input('offset').value).toBe('depth * 2');
    expect(rig.chosen('measure-tabs')).toEqual(['Outside']);
    expect(rig.input('angle').value).toBe('45');
    expect(rig.el<HTMLInputElement>('flip').checked).toBe(true);
    expect(rig.chosen('keep-tabs')).toEqual(['Other']);
    expect(rig.el<HTMLInputElement>('preserve').checked).toBe(false);
    expect(rig.input('radius').value).toBe('1.5');
    expect(rig.input('k-factor').value).toBe('');
    // The group of overrides opens on the one the statement states.
    expect(rig.el<HTMLInputElement>('override-toggle').checked).toBe(true);
    expect(server.bodies('api/feature/sources')).toEqual([{ before: BOUNDARY }]);
    // The kept line stands as its own statement on the preview wire, read as of before the statement, which took it.
    expect(server.bodies('api/feature-ghost').at(-1)).toEqual({
      ...GHOST, offset: 'depth * 2', measure: 'outside', angle: 45, flip: true, keep: 'other', fixedLength: true, radius: 1.5,
      exclude: EXCLUDE, valueScope: { kind: 'statement', ...TARGET },
    });
    // The rules asked are those around the statement.
    expect(rig.asked.at(-1)).toEqual({ statement: TARGET });
  });

  it('reopens a statement of the defaults on them: material preserved, measured inside, 90°, the overrides closed', async () => {
    const rig = await openEdit({
      offset: 6, offsetArg: '6', measure: 'inside', angleText: null, flip: false, keep: 'larger', fixedLength: false, radiusText: null,
    });
    expect(rig.input('offset').value).toBe('6');
    expect(rig.chosen('measure-tabs')).toEqual(['Inside']);
    expect(rig.input('angle').value).toBe('90');
    expect(rig.el<HTMLInputElement>('flip').checked).toBe(false);
    expect(rig.chosen('keep-tabs')).toEqual(['Larger']);
    expect(rig.el<HTMLInputElement>('preserve').checked).toBe(true);
    expect(rig.el<HTMLInputElement>('override-toggle').checked).toBe(false);
    // An override of the K-factor alone opens the group too.
    const kFactor = await openEdit({ radiusText: null, kFactorText: '0.3' });
    expect(kFactor.el<HTMLInputElement>('override-toggle').checked).toBe(true);
    expect(kFactor.input('k-factor').value).toBe('0.3');
  });

  it('restates the offset and every option on Apply, the line kept as written until it is re-picked', async () => {
    const untouched = await openEdit();
    await untouched.apply();
    expect(applies()).toEqual([EDIT]);
    expect(untouched.service.isActive).toBe(false);

    const changed = await openEdit();
    changed.type('offset', '7');
    changed.tab('measure-tabs', 'Inside');
    changed.type('angle', '');
    changed.togglePreserve();
    changed.tab('keep-tabs', 'Larger');
    changed.type('radius', '');
    await changed.apply();
    expect(applies().at(-1)).toEqual({
      ...EDIT, offset: 7, measure: 'inside', angle: null, keep: 'larger', fixedLength: false, radius: null,
    });
  });

  it('sends the line once it changed: an edge with the boundary, or another line of the sketch — one, never two', async () => {
    const rig = await openEdit();
    rig.remove(0);
    rig.click(edge(3));
    await preview();
    expect(sent('api/feature-ghost').at(-1)).toMatchObject({ line: [EDGE], exclude: EXCLUDE });
    await rig.apply();
    expect(applies().at(-1)).toEqual({ ...EDIT, before: BOUNDARY, line: [EDGE] });

    const line = await openEdit();
    line.remove(0);
    line.service.handleSketchPick('fold-wire');
    await line.apply();
    expect(applies().at(-1)).toEqual({ ...EDIT, line: [LINE_PICK] });

    // A pick beside the statement's own line holds two: refused, as the server would.
    const both = await openEdit();
    const before = applies().length;
    both.click(edge(3));
    expect(both.chips()).toEqual(['Line · Sketch', 'Picked edge']);
    await both.apply();
    expect(both.message()).toBe(ONE_LINE);
    expect(applies()).toHaveLength(before);

    const emptied = await openEdit();
    emptied.remove(0);
    await emptied.apply();
    expect(emptied.message()).toBe(EMPTY_LINE);
  });

  it('opens from a jog row through the registry, and a statement the server cannot edit says why', async () => {
    server.routes.set('api/feature/sources', () => SOURCES);
    const rig = mount({ objects: scene(true) });
    const registry = new FeatureDialogRegistry();
    // Every other dialog a stand-in that is never open: only the routing is read.
    const idle = { isActive: false, isEditing: false, isPicking: false, sketchUISuspended: false, exit: () => {}, handleSceneRendered: () => {} };
    const others = new Proxy({} as Record<string, unknown>, { get: (_target, key) => key === 'jog' ? rig.service : idle });
    PartFeatureDialogs.register(registry, others as unknown as PartDialogServices);

    expect(registry.editsRowType('jog')).toBe(true);
    const dialog = registry.forStatement(PARSED)!;
    expect(dialog.id).toBe('jog');
    dialog.enterEdit!(TARGET, PARSED, INFO, rowOf('jg'));
    expect(rig.service.isEditing).toBe(true);
    expect(rig.chips()).toEqual(['Current: marks.geometries.fold']);

    const REASON = 'jog() takes the line and the offset as its two arguments — edit it in the source';
    server.routes.set('api/feature/parse', () => ({ error: REASON }));
    expect(await parseFeatureAt(TARGET)).toEqual({ ok: false, reason: REASON });
  });
});
