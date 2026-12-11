// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import { setActivePartProvider, type FeatureEditTarget } from '../src/api';
import type { FeatureLauncher } from '../src/interactive/create-feature/feature-button';
import { FeatureGhostOverlay } from '../src/interactive/create-feature/feature-ghost';
import { FlangeFeatureService, type FlangeEdgeFrame } from '../src/interactive/create-feature/flange-service';
import { SheetMetalToolLock } from '../src/interactive/create-feature/sheet-metal-tool-lock';
import type { TabPlace } from '../src/interactive/create-feature/tab-service';
import { FeatureDialogRegistry, type ParsedFeatureOf } from '../src/interactive/feature-dialog-registry';
import { PartFeatureDialogs, type PartDialogServices } from '../src/interactive/part-feature-dialogs';
import type { SceneObjectRender } from '../src/types';
import type { SelectedEntity, Viewer } from '../src/viewer';
import { FakeSelectionServer } from './fixtures/fake-selection-server';

// The sheet metal Flange dialog: `flange(length, edges)`, a wall along each
// straight edge of an existing wall, joined to it by a bend. The Edge row
// takes edges of a solid, or the narrow faces along them — a double-click
// the whole group an edge belongs to; the length is
// typed (Blind) or found by a plane or a face (Up to); then the angle, the
// side, the position against the plane of the edge, what the length is
// measured from, the Width group — the five placements of a flange narrower
// than its edge, a switch between them leaving the flange where it is — and
// the overrides of the part's rules for this bend; with several edges the
// gap and the mitre of their corners. The bends and the walls preview as
// added material; each answer carries every edge as the flange reads it,
// which the service keeps for what is drawn on the model along the one on
// show — the picked edge last under the pointer — and moves the flange's
// ends by.
//
// The dialog talks to a stubbed network (FakeSelectionServer): it stands on
// the operand-row service, which the shared worker would bind to another
// test file's api mock. The rules are known to the page, not to this
// dialog: the tests stand in for them with the `rulesFor` hook.

let server: FakeSelectionServer;
const services: FlangeFeatureService[] = [];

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
const face = (index: number, shapeId = 'wall'): SelectedEntity => ({ shapeId, sub: { type: 'face', index } });

/** The row of a `sheetMetal(2).radius(3)` statement. */
const RULES = {
  id: 'rules', type: 'sheet-metal-rules', name: 'Rules 1', visible: true, ownShapes: [], sceneShapes: [],
  sourceLocation: at(2), object: { thickness: 2, radius: 3, relief: 'rectangle' },
} as unknown as SceneObjectRender;

/** A tab (the wall), a loaded surface, a plane and, with `withFlange`, the flange an edit opens over. */
function scene(withFlange = false): SceneObjectRender[] {
  return [
    {
      id: 'tab', type: 'tab', name: 'Tab 1', ownShapes: [], sourceLocation: at(4),
      sceneShapes: [{ shapeId: 'wall', shapeType: 'solid', meshes: MESH }],
    },
    {
      id: 'skin', type: 'load', name: 'Load 1', ownShapes: [], sourceLocation: at(5),
      sceneShapes: [{ shapeId: 'skin-surface', shapeType: 'surface', meshes: MESH, faceVertices: [[0]] }],
    },
    {
      id: 'pl', type: 'plane', name: 'Plane 1', ownShapes: [], sourceLocation: at(6),
      sceneShapes: [{ shapeId: 'plane-quad', shapeType: 'face', isMetaShape: true, meshes: MESH }],
    },
    ...(withFlange ? [{
      id: 'fg', type: 'flange', name: 'Flange 1', ownShapes: [], sourceLocation: at(8),
      sceneShapes: [{ shapeId: 'bent', shapeType: 'solid', meshes: MESH }],
    }] : []),
  ] as unknown as SceneObjectRender[];
}
const rowOf = (id: string) => scene(true).find(o => o.id === id)!;

/** A viewer that records the highlight, the pick channels and the origin planes on show; every other call is a no-op. */
function stubViewer() {
  const highlights: { entities: SelectedEntity[]; planeQuadIds: string[] }[] = [];
  const shown = { planes: false, onPick: null as null | ((name: string) => void) };
  const base: Record<string, unknown> = {
    pickFilter: 'all',
    pickSketchWires: false,
    pickAxes: false,
    pickPlanes: false,
    pickVertices: false,
    sceneContext: { scene: new Scene(), camera: new PerspectiveCamera(), requestRender: () => {} },
    highlightEntities: (entities: SelectedEntity[], _wires: string[] = [], _shapes: string[] = [], planeQuadIds: string[] = []) =>
      highlights.push({ entities, planeQuadIds }),
    clearHighlight: () => highlights.push({ entities: [], planeQuadIds: [] }),
    showStandardPlanes: (onPick: (name: string) => void) => {
      shown.planes = true;
      shown.onPick = onPick;
    },
    hideStandardPlanes: () => {
      shown.planes = false;
    },
  };
  const viewer = new Proxy(base, {
    get: (target, key) => (key in target ? target[key as string] : () => {}),
    set: (target, key, value) => {
      target[key as string] = value;
      return true;
    },
  }) as unknown as Viewer;
  return { viewer, highlights, channels: base, shown };
}

/** The Sheet Metal menu's Flange cell, as the dialog and the lock see it. */
function stubCell() {
  const cell = { active: false, disabled: false, blocked: null } as FeatureLauncher
    & { active: boolean; disabled: boolean; blocked: string | null };
  cell.setActive = (active) => { cell.active = active; };
  cell.setDisabled = (disabled) => { cell.disabled = disabled; };
  cell.setBlocked = (reason) => { cell.blocked = reason; };
  cell.remove = () => {};
  return cell;
}

type Role = 'tabs' | 'end-tabs' | 'position-tabs' | 'from-tabs' | 'relief-choice' | 'corner-relief-choice';
type Field = 'length' | 'angle' | 'width' | 'start' | 'end' | 'radius' | 'k-factor' | 'relief-depth' | 'relief-width' | 'gap';

const choicesOf = (row: Element) =>
  [...row.querySelectorAll<HTMLButtonElement>('button')].filter(b => b.dataset.role !== 'choice-trigger');

function mount(opts: { rules?: SceneObjectRender | null; objects?: SceneObjectRender[] } = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const cell = stubCell();
  /** What the page knows of the rules; null for a part that states none. */
  const page = { rules: opts.rules === undefined ? RULES : opts.rules };
  const asked: TabPlace[] = [];
  const rulesEdits: TabPlace[] = [];
  const { viewer, highlights, channels, shown } = stubViewer();
  const service = new FlangeFeatureService(container, viewer, cell, {
    rulesFor: (place) => {
      asked.push(place);
      return page.rules;
    },
    onEditRules: (place) => rulesEdits.push(place),
  });
  services.push(service);
  service.update(opts.objects ?? scene());
  const frames: (FlangeEdgeFrame | null)[] = [];
  service.onFrameChanged = frame => frames.push(frame);

  const el = <T extends HTMLElement = HTMLElement>(role: string) => container.querySelector<T>(`[data-role="${role}"]`)!;
  const input = (role: Field) => el<HTMLInputElement>(role);
  const shownRole = (role: string) => !el(role).classList.contains('hidden');
  return {
    service, cell, container, page, asked, rulesEdits, highlights, channels, shown, frames, el, input,
    panelText: () => container.textContent ?? '',
    shownRole,
    /** The fields of the Width group on show, each with what it holds. */
    dimensions: () => Object.fromEntries((['width', 'start', 'end'] as const)
      .filter(name => shownRole(`${name}-wrap`) && shownRole('dimension-rows'))
      .map(name => [name, input(name).value])),
    chips: (row: 'edge' | 'target') =>
      [...el(`${row}-slot`).querySelectorAll<HTMLElement>('span.truncate[title]')].map(chip => chip.textContent),
    removeChip: (row: 'edge' | 'target', at = 0) =>
      el(`${row}-slot`).querySelectorAll<HTMLButtonElement>('button[title="Remove this selection"]')[at].click(),
    message: () => container.querySelector('[data-role="message"]')?.textContent ?? '',
    // A tab row's buttons are its choices; a dropdown's are its options, its trigger aside.
    tab: (row: Role, label: string) => choicesOf(el(row)).find(b => b.textContent!.trim() === label)!.click(),
    labels: (row: Role) => choicesOf(el(row)).map(b => b.textContent!.trim()),
    type: (role: Field, value: string) => {
      input(role).value = value;
      input(role).dispatchEvent(new Event('input', { bubbles: true }));
    },
    toggleFlip: () => {
      const flip = el<HTMLInputElement>('flip');
      flip.checked = !flip.checked;
      flip.dispatchEvent(new Event('change', { bubbles: true }));
    },
    toggleMiter: () => {
      const miter = el<HTMLInputElement>('miter');
      miter.checked = !miter.checked;
      miter.dispatchEvent(new Event('change', { bubbles: true }));
    },
    place: (kind: 'full' | 'centred' | 'start' | 'end' | 'both') => {
      const select = el<HTMLSelectElement>('placement');
      select.value = kind;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    },
    /** A viewport click, and the armed row's answer to it. */
    click: async (entity: SelectedEntity) => {
      service.handleClick(entity.shapeId, entity.sub);
      await vi.advanceTimersByTimeAsync(0);
    },
    /** A viewport double-click: its two clicks, then the gesture. */
    doubleClick: async (entity: SelectedEntity) => {
      service.handleClick(entity.shapeId, entity.sub);
      service.handleClick(entity.shapeId, entity.sub);
      await vi.advanceTimersByTimeAsync(0);
      await service.handleDoubleClick(entity.shapeId, entity.sub);
      await vi.advanceTimersByTimeAsync(0);
    },
    hover: (entity: SelectedEntity | null) => service.handleHover(entity?.shapeId ?? null, entity?.sub ?? null, 0, 0),
    apply: async () => {
      el('apply').click();
      await vi.advanceTimersByTimeAsync(0);
    },
  };
}

/** A mounted dialog, open, with the top edge of the wall picked. */
async function open(opts: Parameters<typeof mount>[0] = {}) {
  const rig = mount(opts);
  rig.service.enter();
  await rig.click(edge(3));
  return rig;
}

const preview = () => vi.advanceTimersByTimeAsync(300);
/** The bodies sent to a route, without the fields the page adds (the active part, the value scope). */
const sent = (route: string) => server.bodies(route).map(({ activePart: _p, valueScope: _s, ...body }) => body);
const lastPreview = () => sent('api/apply-feature').filter(body => body.preview).at(-1);
const lastGhost = () => sent('api/feature-ghost').at(-1);
/** What Apply sent, previews left out. */
const applies = () => sent('api/apply-feature').filter(body => !body.preview);

const EDGE = { kind: 'edge', shapeId: 'wall', index: 3 };

/** What a new flange writes with every control on its default. */
const DEFAULTS = {
  feature: 'flange', op: 'add', edges: [EDGE], length: 20, upTo: null, angle: 90, flip: false,
  position: 'material-inside', from: 'outer', radius: null, kFactor: null, placement: { kind: 'full' }, relief: null,
  miter: true, gap: null, cornerRelief: null,
};

/** The preview request of the same flange. */
const GHOST_DEFAULTS = {
  feature: 'flange', op: 'add', edges: [EDGE], length: 20, upTo: null, angle: 90, flip: false,
  position: 'material-inside', from: 'outer', radius: null, kFactor: null,
  width: null, offset: null, offsetFrom: 'start', inset: null, relief: null, reliefDepth: null, reliefWidth: null,
  miter: true, gap: null, cornerRelief: null,
};

/** The edge as a preview answers it: a 100 edge along X, the flange over `spanStart`…`spanStart + spanLength` of it. */
const derived = (spanStart = 0, spanLength = 100) => ({
  originX: 0, originY: 60, originZ: 2, alongX: 1, alongY: 0, alongZ: 0, outwardX: 0, outwardY: 1, outwardZ: 0,
  upX: 0, upY: 0, upZ: 1, edgeLength: 100, spanStart, spanLength,
});
const frame = (spanStart = 0, spanLength = 100): FlangeEdgeFrame => ({
  origin: [0, 60, 2], along: [1, 0, 0], outward: [0, 1, 0], up: [0, 0, 1], edgeLength: 100, spanStart, spanLength,
});

/**
 * A ghost route that answers the span the request's width options describe
 * on the 100 edge, as the engine does.
 */
function answerSpans(): void {
  server.routes.set('api/feature-ghost', (body) => {
    let [start, length] = [0, 100];
    if (body.inset) {
      [start, length] = [body.inset[0], 100 - body.inset[0] - body.inset[1]];
    } else if (body.width !== null) {
      length = body.width;
      start = body.offset === null ? (100 - length) / 2 : body.offsetFrom === 'end' ? 100 - body.offset - length : body.offset;
    }
    return { success: true, solids: [{ kind: 'add', meshes: [] }], derived: derived(start, length) };
  });
}

describe('Flange — opening from the Sheet Metal menu', () => {
  it('opens on a click of its cell with its rows, Edge armed, and closes on the next', () => {
    const rig = mount();
    expect(rig.cell.disabled).toBe(false);
    rig.cell.onClick!();
    expect(rig.service.isActive).toBe(true);
    expect(rig.cell.active).toBe(true);
    expect(rig.service.dialogPanel.armedRow).toBe('edge');
    // Edges and faces of bodies.
    expect(rig.channels).toMatchObject({ pickFilter: 'all', pickSketchWires: false, pickPlanes: false });

    expect(rig.labels('tabs')).toEqual(['Add', 'New']);
    expect(rig.labels('end-tabs')).toEqual(['Blind', 'Up to']);
    expect(rig.labels('position-tabs')).toEqual(['Material inside', 'Material outside', 'Bend outside']);
    // Each position is drawn: a cross-section against the dashed plane of the edge.
    expect(rig.el('position-tabs').querySelectorAll('svg path[stroke-dasharray]')).toHaveLength(3);
    expect(rig.labels('from-tabs')).toEqual(['Outer', 'Inner', 'Bend']);
    expect(rig.labels('relief-choice')).toEqual(['From the rules', 'Rectangle', 'Obround', 'Tear']);
    expect(rig.labels('corner-relief-choice')).toEqual(['From the rules', 'Square', 'Round', 'Closed']);
    // Each corner relief is drawn; a dropdown, as four tabs do not fit the dialog's width.
    expect(rig.el('corner-relief-choice').querySelectorAll('svg')).not.toHaveLength(0);
    expect(rig.el('corner-relief-choice').querySelector('[data-role="choice-trigger"]')).not.toBeNull();
    // Gap and Mitre are for several edges.
    expect(rig.shownRole('corners')).toBe(false);
    expect([...rig.el<HTMLSelectElement>('placement').options].map(o => o.textContent))
      .toEqual(['Full', 'Centred', 'From start', 'From end', 'From both ends']);
    for (const label of ['Flange', 'Edge', 'Pick edges of a wall', 'Length', 'Angle', 'Flip', 'Position', 'Measure from', 'Width', 'Override rules', 'Corner relief']) {
      expect(rig.panelText()).toContain(label);
    }
    expect(rig.input('length').value).toBe('20');
    expect(rig.input('angle').value).toBe('90');
    expect(rig.shownRole('target-slot')).toBe(false);
    expect(rig.dimensions()).toEqual({});

    rig.cell.onClick!();
    expect(rig.service.isActive).toBe(false);
    expect(rig.cell.active).toBe(false);
  });

  it('has its cell off while the scene holds no solid', () => {
    const rig = mount({ objects: [] });
    expect(rig.cell.disabled).toBe(true);
    rig.service.update(scene());
    expect(rig.cell.disabled).toBe(false);
  });

  it('is locked, saying why, while the part at hand states no sheet metal rules', () => {
    const cell = stubCell();
    let statesRules = false;
    // As main.ts builds it: the Flange cell alone, off where the part states no rules.
    const lock = new SheetMetalToolLock([cell], () => !statesRules, FlangeFeatureService.NEEDS_RULES);
    lock.sync();
    expect(cell.blocked).toBe('Needs a sheet metal part: state its rules and make its first wall with Tab');
    statesRules = true;
    lock.sync();
    expect(cell.blocked).toBeNull();
    statesRules = false;
    lock.sync();
    expect(cell.blocked).toBe(FlangeFeatureService.NEEDS_RULES);
  });
});

describe('Flange — the edge', () => {
  it('takes edges of a solid in the order picked, and a face as the edge it runs along', async () => {
    const rig = mount();
    rig.service.enter();
    await rig.click(edge(3));
    expect(rig.chips('edge')).toEqual(['Picked edge']);
    expect(rig.highlights.at(-1)).toMatchObject({ entities: [edge(3)] });
    await rig.click(edge(7));
    expect(rig.chips('edge')).toEqual(['Picked edge', 'Picked edge']);
    expect(rig.highlights.at(-1)).toMatchObject({ entities: [edge(3), edge(7)] });
    await preview();
    expect(lastPreview()).toMatchObject({ edges: [EDGE, { kind: 'edge', shapeId: 'wall', index: 7 }] });

    await rig.click(face(2));
    expect(rig.chips('edge')).toEqual(['Picked edge', 'Picked edge', 'Picked face']);
    await preview();
    const three = [EDGE, { kind: 'edge', shapeId: 'wall', index: 7 }, { kind: 'face', shapeId: 'wall', index: 2 }];
    expect(lastPreview()).toMatchObject({ edges: three });
    expect(lastGhost()).toMatchObject({ edges: three });
  });

  it('lets go of the edge on a second click on it or its chip\'s ✕, and Apply then asks for one', async () => {
    const rig = await open();
    await rig.click(edge(3));
    expect(rig.chips('edge')).toEqual([]);
    await rig.click(edge(3));
    rig.removeChip('edge');
    expect(rig.chips('edge')).toEqual([]);
    await preview();
    expect(server.count('api/apply-feature')).toBe(0);
    await rig.apply();
    expect(rig.message()).toBe('Pick the edge of a wall the flange grows from.');
    expect(applies()).toEqual([]);
  });

  it('refuses an edge of anything but a solid, and a timeline row, in its own words', async () => {
    const rig = mount();
    rig.service.enter();
    await rig.click(edge(0, 'skin-surface'));
    expect(rig.chips('edge')).toEqual([]);
    expect(rig.message()).toBe('A flange grows from a wall of a sheet metal part — pick an edge of one.');
    expect(rig.service.handleTimelinePick(rowOf('tab'))).toBe(true);
    expect(rig.message()).toBe('Tab 1 is no edge — pick an edge of a wall in the viewport.');
  });

  it('drops the picked edge with the render that retires its ids', async () => {
    const rig = await open();
    rig.service.update(scene());
    expect(rig.chips('edge')).toEqual([]);
  });
});

describe('Flange — the request', () => {
  it('writes a blind flange over the whole edge with every control on its default', async () => {
    const rig = await open();
    await preview();
    expect(lastPreview()).toEqual({ ...DEFAULTS, preview: true });
    expect(lastGhost()).toEqual(GHOST_DEFAULTS);
    await rig.apply();
    expect(applies()).toEqual([DEFAULTS]);
    expect(rig.service.isActive).toBe(false);
  });

  it('writes the operation, the angle, the side, the position and the measure', async () => {
    const rig = await open();
    rig.tab('tabs', 'New');
    rig.type('angle', '60');
    rig.toggleFlip();
    rig.tab('position-tabs', 'Bend outside');
    rig.tab('from-tabs', 'Inner');
    rig.type('length', '35');
    await preview();
    const changed = { op: 'new', length: 35, angle: 60, flip: true, position: 'bend-outside', from: 'inner' };
    expect(lastPreview()).toEqual({ ...DEFAULTS, ...changed, preview: true });
    expect(lastGhost()).toEqual({ ...GHOST_DEFAULTS, ...changed });

    rig.tab('position-tabs', 'Material outside');
    rig.tab('from-tabs', 'Bend');
    await rig.apply();
    expect(applies().at(-1)).toEqual({ ...DEFAULTS, ...changed, position: 'material-outside', from: 'bend' });
  });

  it('writes no angle for a blank field, which previews at 90', async () => {
    const rig = await open();
    rig.type('angle', '');
    await preview();
    expect(lastPreview()).toMatchObject({ angle: null });
    expect(lastGhost()).toMatchObject({ angle: 90 });
  });

  it('sends an expression as written, to be read where the statement sits, with the declaration a new name commits', async () => {
    const PART = at(1);
    setActivePartProvider(() => PART);
    server.routes.set('api/scope-variables', () => ({ variables: [{ name: 'lip', initializer: '12', numeric: true }] }));
    const rig = await open();
    await vi.advanceTimersByTimeAsync(0);
    rig.type('length', 'lip * 2');
    await preview();
    expect(lastPreview()).toMatchObject({ length: 'lip * 2' });
    expect(server.bodies('api/feature-ghost').at(-1)).toMatchObject({ length: 'lip * 2', valueScope: { kind: 'append', ...PART } });

    rig.type('length', 'reach = 30');
    await rig.apply();
    expect(applies().at(-1)).toMatchObject({ length: 'reach', newVariables: [{ name: 'reach', initializer: expect.stringContaining('30') }] });
  });

  it('holds Apply and the preview on a length, an angle or a K-factor that cannot be', async () => {
    const rig = await open();
    await preview();
    const asked = server.count('api/feature-ghost');
    rig.type('length', '');
    await preview();
    await rig.apply();
    expect(rig.message()).toBe('Enter the length.');
    rig.type('length', '0');
    await rig.apply();
    expect(rig.message()).toBe('The length must be greater than 0.');
    rig.type('length', '20');
    rig.type('angle', '200');
    await rig.apply();
    expect(rig.message()).toBe('The angle must be between 0 and 180.');
    rig.type('angle', '90');
    rig.type('k-factor', '1.5');
    await rig.apply();
    expect(rig.message()).toBe('The K-factor must be between 0 and 1.');
    await preview();
    expect(applies()).toEqual([]);
    expect(server.count('api/feature-ghost')).toBe(asked);
  });
});

describe('Flange — Blind and Up to', () => {
  it('shows the target in place of the length and the measure, armed for its pick', async () => {
    const rig = await open();
    rig.tab('from-tabs', 'Inner');
    rig.tab('end-tabs', 'Up to');
    expect(rig.shownRole('length')).toBe(false);
    expect(rig.shownRole('from-wrap')).toBe(false);
    expect(rig.shownRole('target-slot')).toBe(true);
    expect(rig.service.dialogPanel.armedRow).toBe('target');
    expect(rig.service.isPlanePicking).toBe(true);
    // Faces and plane quads, the origin planes on show.
    expect(rig.channels).toMatchObject({ pickFilter: 'face', pickPlanes: true });
    expect(rig.shown.planes).toBe(true);

    rig.tab('end-tabs', 'Blind');
    expect(rig.shownRole('length')).toBe(true);
    expect(rig.shownRole('from-wrap')).toBe(true);
    expect(rig.shownRole('target-slot')).toBe(false);
    expect(rig.service.dialogPanel.armedRow).toBe('edge');
    expect(rig.shown.planes).toBe(false);
  });

  it('runs up to an origin plane, with no length and the measure a statement leaves out', async () => {
    const rig = await open();
    rig.tab('from-tabs', 'Inner');
    rig.tab('end-tabs', 'Up to');
    await preview();
    // Nothing to write or draw until the target is picked.
    expect(server.count('api/apply-feature')).toBe(0);
    await rig.apply();
    expect(rig.message()).toBe('Pick what the flange runs up to: a plane or a face.');

    rig.shown.onPick!('xz');
    expect(rig.chips('target')).toEqual(['XZ plane']);
    await preview();
    const upTo = { kind: 'standard', plane: 'xz' };
    expect(lastPreview()).toEqual({ ...DEFAULTS, length: null, upTo, preview: true });
    expect(lastGhost()).toEqual({ ...GHOST_DEFAULTS, length: null, upTo });
  });

  it('runs up to a plane() by its quad or its timeline row, and to a face', async () => {
    const rig = await open();
    rig.tab('end-tabs', 'Up to');
    rig.service.handlePlanePick('plane-quad');
    expect(rig.chips('target')).toEqual(['Plane']);
    expect(rig.highlights.at(-1)).toMatchObject({ planeQuadIds: ['plane-quad'] });
    await preview();
    expect(lastPreview()).toMatchObject({ length: null, upTo: { kind: 'plane', ...at(6) } });
    expect(lastGhost()).toMatchObject({ upTo: { kind: 'plane', filePath: FILE, line: 6 } });

    await rig.click(face(5));
    expect(rig.chips('target')).toEqual(['Picked face']);
    await preview();
    expect(lastPreview()).toMatchObject({ upTo: { kind: 'face', entity: face(5) } });
    expect(lastGhost()).toMatchObject({ upTo: { kind: 'face', shapeId: 'wall', index: 5 } });
    // The edge keeps its own pick: the face went to the armed row.
    expect(lastPreview()).toMatchObject({ edges: [EDGE] });

    expect(rig.service.handleTimelinePick(rowOf('pl'))).toBe(true);
    expect(rig.chips('target')).toEqual(['Plane']);
    expect(rig.service.handleTimelinePick(rowOf('tab'))).toBe(true);
    expect(rig.message()).toBe('Tab 1 is no plane — pick a plane\'s row, or a plane or a face in the viewport.');
  });

  it('goes back to the length on Blind, the target kept for a switch back', async () => {
    const rig = await open();
    rig.tab('end-tabs', 'Up to');
    rig.shown.onPick!('xy');
    rig.tab('end-tabs', 'Blind');
    await preview();
    expect(lastPreview()).toEqual({ ...DEFAULTS, preview: true });
    expect(lastGhost()).toEqual(GHOST_DEFAULTS);
    rig.tab('end-tabs', 'Up to');
    expect(rig.chips('target')).toEqual(['XY plane']);
  });
});

describe('Flange — the width', () => {
  it('shows the fields of each placement and writes it', async () => {
    const rig = await open();
    rig.place('centred');
    expect(rig.dimensions()).toEqual({ width: '' });
    rig.type('width', '50');
    await preview();
    expect(lastPreview()).toMatchObject({ placement: { kind: 'centred', width: 50 } });
    expect(lastGhost()).toMatchObject({ width: 50, offset: null, offsetFrom: 'start', inset: null });

    rig.place('start');
    expect(Object.keys(rig.dimensions())).toEqual(['width', 'start']);
    rig.type('start', '10');
    await preview();
    expect(lastPreview()).toMatchObject({ placement: { kind: 'start', width: 50, offset: 10 } });
    expect(lastGhost()).toMatchObject({ width: 50, offset: 10, offsetFrom: 'start', inset: null });

    rig.place('end');
    expect(Object.keys(rig.dimensions())).toEqual(['width', 'end']);
    rig.type('end', '12');
    await preview();
    expect(lastPreview()).toMatchObject({ placement: { kind: 'end', width: 50, offset: 12 } });
    expect(lastGhost()).toMatchObject({ width: 50, offset: 12, offsetFrom: 'end', inset: null });

    rig.place('both');
    expect(Object.keys(rig.dimensions())).toEqual(['start', 'end']);
    rig.type('start', '25');
    rig.type('end', '15');
    await preview();
    expect(lastPreview()).toMatchObject({ placement: { kind: 'both', start: 25, end: 15 } });
    expect(lastGhost()).toMatchObject({ width: null, offset: null, inset: [25, 15] });

    rig.place('full');
    expect(rig.dimensions()).toEqual({});
    await preview();
    expect(lastPreview()).toMatchObject({ placement: { kind: 'full' } });
    expect(lastGhost()).toMatchObject({ width: null, offset: null, inset: null });
  });

  it('asks for a field of the placement left blank, and refuses a width of zero', async () => {
    const rig = await open();
    rig.place('start');
    await rig.apply();
    expect(rig.message()).toBe('Enter the width.');
    rig.type('width', '0');
    await rig.apply();
    expect(rig.message()).toBe('The width must be greater than 0.');
    rig.type('width', '40');
    await rig.apply();
    expect(rig.message()).toBe('Enter the distance from the start.');
    rig.type('start', '0');
    await rig.apply();
    expect(applies().at(-1)).toMatchObject({ placement: { kind: 'start', width: 40, offset: 0 } });
  });

  it('keeps the flange where it is on a switch of placement, by the edge its preview read', async () => {
    answerSpans();
    const rig = await open();
    await preview();
    // From Full: the width is the edge's length, the distances zero.
    rig.place('both');
    expect(rig.dimensions()).toEqual({ start: '0', end: '0' });
    rig.type('start', '25');
    rig.type('end', '15');
    await preview();
    expect(rig.service.getEdgeFrame()).toEqual(frame(25, 60));

    rig.place('start');
    expect(rig.dimensions()).toEqual({ width: '60', start: '25' });
    await preview();
    expect(lastPreview()).toMatchObject({ placement: { kind: 'start', width: 60, offset: 25 } });
    rig.place('end');
    expect(rig.dimensions()).toEqual({ width: '60', end: '15' });
    await preview();
    expect(rig.service.getEdgeFrame()).toEqual(frame(25, 60));
    // Centred keeps the width; the flange moves onto the middle, and the next switch measures from there.
    rig.place('centred');
    expect(rig.dimensions()).toEqual({ width: '60' });
    rig.place('both');
    expect(rig.dimensions()).toEqual({ start: '20', end: '20' });
    rig.place('full');
    rig.place('centred');
    expect(rig.dimensions()).toEqual({ width: '60' });
  });

  it('leaves the fields as they are on a switch with no preview to measure the edge by', async () => {
    const rig = await open();
    rig.place('centred');
    rig.type('width', 'w / 2');
    rig.place('start');
    expect(rig.dimensions()).toEqual({ width: 'w / 2', start: '' });
  });
});

describe('Flange — overriding the rules', () => {
  it('shows the thickness the rules state with what they give a bend, and links to the Rules dialog', async () => {
    const rig = await open();
    expect(rig.el('rules-thickness').textContent!.replace(/\s+/g, ' ').trim()).toBe('Thickness 2 mm (rules) Edit rules');
    // The edge is on a top-level wall, no part active: the rules of the file's top level.
    expect(rig.asked.at(-1)).toEqual({ part: null });
    // The radius the rules state, the K-factor and the relief sizes the engine settles from them.
    expect(rig.input('radius').placeholder).toBe('3');
    expect(rig.input('k-factor').placeholder).toBe('0.45');
    expect(rig.input('relief-depth').placeholder).toBe('1.5');
    expect(rig.input('relief-width').placeholder).toBe('2');

    rig.el('edit-rules').click();
    expect(rig.service.isActive).toBe(false);
    expect(rig.rulesEdits).toEqual([{ part: null }]);
  });

  it('says so where the part states no rules', async () => {
    const rig = await open({ rules: null });
    expect(rig.el('rules-thickness').textContent).toContain('— no rules');
    expect(rig.input('radius').placeholder).toBe('rules');
  });

  it('writes this bend\'s own radius and K-factor', async () => {
    const rig = await open();
    rig.type('radius', '1');
    rig.type('k-factor', '0.4');
    await preview();
    expect(lastPreview()).toEqual({ ...DEFAULTS, radius: 1, kFactor: 0.4, preview: true });
    expect(lastGhost()).toEqual({ ...GHOST_DEFAULTS, radius: 1, kFactor: 0.4 });
  });

  it('writes this bend\'s own relief: a type alone, a type with the sizes given, a tear without any', async () => {
    const rig = await open();
    expect(rig.shownRole('relief-size')).toBe(false);
    rig.tab('relief-choice', 'Obround');
    expect(rig.shownRole('relief-size')).toBe(true);
    await preview();
    expect(lastPreview()).toMatchObject({ relief: { type: 'obround', depth: null, width: null } });
    expect(lastGhost()).toMatchObject({ relief: 'obround', reliefDepth: null, reliefWidth: null });

    rig.type('relief-depth', '1');
    rig.type('relief-width', '2.5');
    await preview();
    expect(lastPreview()).toMatchObject({ relief: { type: 'obround', depth: 1, width: 2.5 } });
    expect(lastGhost()).toMatchObject({ relief: 'obround', reliefDepth: 1, reliefWidth: 2.5 });

    rig.tab('relief-choice', 'Rectangle');
    await preview();
    expect(lastPreview()).toMatchObject({ relief: { type: 'rectangle', depth: 1, width: 2.5 } });

    // A tear takes no size: its fields go, and what they held is not sent.
    rig.tab('relief-choice', 'Tear');
    expect(rig.shownRole('relief-size')).toBe(false);
    await preview();
    expect(lastPreview()!.relief).toEqual({ type: 'tear' });
    expect(lastGhost()).toMatchObject({ relief: 'tear', reliefDepth: null, reliefWidth: null });

    rig.tab('relief-choice', 'From the rules');
    await preview();
    expect(lastPreview()!.relief).toBeNull();
    expect(lastGhost()).toMatchObject({ relief: null });
  });
});

describe('Flange — preview', () => {
  it('previews the bend and the wall as added material once an edge is picked, asking again on every change', async () => {
    answerSpans();
    const set = vi.spyOn(FeatureGhostOverlay.prototype, 'set');
    const rig = mount();
    rig.service.enter();
    await preview();
    expect(server.count('api/feature-ghost')).toBe(0);

    await rig.click(edge(3));
    await preview();
    expect(server.count('api/feature-ghost')).toBe(1);
    expect(set).toHaveBeenLastCalledWith([{ kind: 'add', meshes: [] }], 'add');

    const changes: (() => void)[] = [
      () => rig.type('length', '30'),
      () => rig.type('angle', '45'),
      () => rig.toggleFlip(),
      () => rig.tab('position-tabs', 'Bend outside'),
      () => rig.tab('from-tabs', 'Bend'),
      () => rig.place('centred'),
      () => rig.type('width', '40'),
      () => rig.type('radius', '1'),
      () => rig.tab('relief-choice', 'Tear'),
      () => rig.tab('tabs', 'New'),
    ];
    for (const [index, change] of changes.entries()) {
      change();
      await preview();
      expect(server.count('api/feature-ghost'), `change ${index}`).toBe(index + 2);
    }
    expect(lastGhost()).toEqual({
      ...GHOST_DEFAULTS, op: 'new', length: 30, angle: 45, flip: true, position: 'bend-outside', from: 'bend',
      width: 40, radius: 1, relief: 'tear',
    });
  });

  it('shows the engine\'s refusal in the dialog, and clears quietly on one it does not mark', async () => {
    const CURVED = 'A flange needs a straight edge. For a curved edge use a contour or lofted flange.';
    server.routes.set('api/feature-ghost', () => ({ success: false, surface: true, reason: CURVED }));
    const clear = vi.spyOn(FeatureGhostOverlay.prototype, 'clear');
    const rig = await open();
    await preview();
    expect(rig.message()).toBe(CURVED);
    // Apply holds on what the engine refused of these very values.
    await rig.apply();
    expect(applies()).toEqual([]);
    // A change clears it; the next answer says its own.
    rig.type('length', '25');
    expect(rig.message()).toBe('');

    server.routes.set('api/feature-ghost', () => ({ success: false, reason: 'Those picks are not in the rendered scene.' }));
    clear.mockClear();
    await preview();
    expect(rig.message()).toBe('');
    expect(clear).toHaveBeenCalled();
  });
});

describe('Flange — the edge frame', () => {
  it('keeps the edge as the preview read it, telling whoever listens, and lets go of it with the preview', async () => {
    answerSpans();
    const rig = await open();
    expect(rig.service.getEdgeFrame()).toBeNull();
    await preview();
    expect(rig.service.getEdgeFrame()).toEqual(frame());
    expect(rig.frames).toEqual([frame()]);

    rig.place('both');
    rig.type('start', '25');
    rig.type('end', '15');
    await preview();
    expect(rig.frames.at(-1)).toEqual(frame(25, 60));

    // The edge taken out: nothing to preview, no frame.
    await rig.click(edge(3));
    await preview();
    expect(rig.service.getEdgeFrame()).toBeNull();
    expect(rig.frames.at(-1)).toBeNull();

    await rig.click(edge(3));
    await preview();
    expect(rig.frames.at(-1)).toEqual(frame(25, 60));
    const told = rig.frames.length;
    rig.service.exit();
    expect(rig.service.getEdgeFrame()).toBeNull();
    expect(rig.frames.slice(told)).toEqual([null]);
  });

  it('has no frame for a preview the engine refused, or one that answers no edge', async () => {
    answerSpans();
    const rig = await open();
    await preview();
    server.routes.set('api/feature-ghost', () => ({ success: false, surface: true, reason: 'The flange runs into the part.' }));
    rig.type('length', '500');
    await preview();
    expect(rig.service.getEdgeFrame()).toBeNull();
    expect(rig.frames).toEqual([frame(), null]);

    server.routes.set('api/feature-ghost', () => ({ success: true, solids: [{ kind: 'add', meshes: [] }], derived: { edgeLength: 100 } }));
    rig.type('length', '20');
    await preview();
    expect(rig.service.getEdgeFrame()).toBeNull();
  });

  it('says which placement is on show and which dimensions it edits', async () => {
    const rig = await open();
    const kinds = ['full', 'centred', 'start', 'end', 'both'] as const;
    const editable = kinds.map((kind) => {
      rig.place(kind);
      expect(rig.service.getPlacementKind()).toBe(kind);
      return rig.service.editableDimensions();
    });
    expect(editable).toEqual([
      { start: false, width: false, end: false },
      { start: false, width: true, end: false },
      { start: true, width: true, end: false },
      { start: false, width: true, end: true },
      { start: true, width: false, end: true },
    ]);
  });
});

describe('Flange — moving the flange along its edge', () => {
  /** Open on the 100 edge with the flange 25 from its start and 15 from its end, said in `kind`, its preview answered. */
  async function spanned(kind: 'centred' | 'start' | 'end' | 'both') {
    answerSpans();
    const rig = await open();
    rig.place('both');
    rig.type('start', '25');
    rig.type('end', '15');
    await preview();
    if (kind !== 'both') {
      rig.place(kind);
      await preview();
    }
    return rig;
  }

  /** Run a change of the span, and answer what it wrote and whether the preview was asked again for it. */
  async function after(rig: ReturnType<typeof mount>, change: () => void) {
    const asked = server.count('api/feature-ghost');
    change();
    await preview();
    return { kind: rig.service.getPlacementKind(), fields: rig.dimensions(), asked: server.count('api/feature-ghost') - asked };
  }

  it('moves an end of From both ends by its own distance', async () => {
    const rig = await spanned('both');
    expect(await after(rig, () => rig.service.setSpanEnd('start', 40))).toEqual({ kind: 'both', fields: { start: '40', end: '15' }, asked: 1 });
    expect(lastGhost()).toMatchObject({ inset: [40, 15] });
    expect(lastPreview()).toMatchObject({ placement: { kind: 'both', start: 40, end: 15 } });
    expect(await after(rig, () => rig.service.setSpanEnd('end', 5))).toEqual({ kind: 'both', fields: { start: '40', end: '5' }, asked: 1 });
  });

  it('moves the start of From start by its offset and width, its end by the width', async () => {
    const rig = await spanned('start');
    expect(await after(rig, () => rig.service.setSpanEnd('start', 40))).toEqual({ kind: 'start', fields: { width: '45', start: '40' }, asked: 1 });
    expect(lastGhost()).toMatchObject({ width: 45, offset: 40, offsetFrom: 'start' });
    expect(await after(rig, () => rig.service.setSpanEnd('end', 5))).toEqual({ kind: 'start', fields: { width: '55', start: '40' }, asked: 1 });
  });

  it('moves the end of From end by its offset and width, its start by the width', async () => {
    const rig = await spanned('end');
    expect(await after(rig, () => rig.service.setSpanEnd('end', 5))).toEqual({ kind: 'end', fields: { width: '70', end: '5' }, asked: 1 });
    expect(lastGhost()).toMatchObject({ width: 70, offset: 5, offsetFrom: 'end' });
    expect(await after(rig, () => rig.service.setSpanEnd('start', 40))).toEqual({ kind: 'end', fields: { width: '55', end: '5' }, asked: 1 });
  });

  it('changes the width of Centred about the middle, whichever end moves', async () => {
    const rig = await spanned('centred');
    expect(await after(rig, () => rig.service.setSpanEnd('start', 30))).toEqual({ kind: 'centred', fields: { width: '40' }, asked: 1 });
    expect(await after(rig, () => rig.service.setSpanEnd('end', 10))).toEqual({ kind: 'centred', fields: { width: '80' }, asked: 1 });
    expect(lastGhost()).toMatchObject({ width: 80, offset: null });
  });

  it('turns Full into From both ends on a moved end, the other distance zero', async () => {
    answerSpans();
    const rig = await open();
    await preview();
    expect(await after(rig, () => rig.service.setSpanEnd('end', 12))).toEqual({ kind: 'both', fields: { start: '0', end: '12' }, asked: 1 });
    expect(lastGhost()).toMatchObject({ inset: [0, 12] });
  });

  it('sets the width keeping what each placement keeps fixed', async () => {
    let rig = await spanned('centred');
    expect(await after(rig, () => rig.service.setSpanWidth(30))).toEqual({ kind: 'centred', fields: { width: '30' }, asked: 1 });
    rig.service.exit();
    rig = await spanned('start');
    expect(await after(rig, () => rig.service.setSpanWidth(30))).toEqual({ kind: 'start', fields: { width: '30', start: '25' }, asked: 1 });
    rig.service.exit();
    rig = await spanned('end');
    expect(await after(rig, () => rig.service.setSpanWidth(30))).toEqual({ kind: 'end', fields: { width: '30', end: '15' }, asked: 1 });
    rig.service.exit();
    rig = await spanned('both');
    expect(await after(rig, () => rig.service.setSpanWidth(30))).toEqual({ kind: 'both', fields: { start: '25', end: '45' }, asked: 1 });
    expect(lastGhost()).toMatchObject({ inset: [25, 45] });
  });

  it('turns Full into Centred on a width', async () => {
    answerSpans();
    const rig = await open();
    await preview();
    expect(await after(rig, () => rig.service.setSpanWidth(64))).toEqual({ kind: 'centred', fields: { width: '64' }, asked: 1 });
  });

  it('measures each move from where the last one left the flange, ahead of the preview, and rounds what a drag writes', async () => {
    const rig = await spanned('start');
    // Two moves inside one preview's debounce: the second reads the start the first wrote.
    rig.service.setSpanEnd('start', 40.00004);
    rig.service.setSpanEnd('end', 5.123456);
    expect(rig.dimensions()).toEqual({ width: '54.88', start: '40' });
    expect(rig.service.getEdgeFrame()).toMatchObject({ spanStart: 40.00004, spanLength: 100 - 40.00004 - 5.123456 });
    await preview();
    expect(lastGhost()).toMatchObject({ width: 54.88, offset: 40 });
  });

  it('does nothing with no preview on show to measure the edge by', async () => {
    const rig = await open();
    rig.place('both');
    rig.service.setSpanEnd('start', 40);
    rig.service.setSpanWidth(30);
    expect(rig.dimensions()).toEqual({ start: '', end: '' });
  });
});

describe('Flange — several edges', () => {
  const EDGE_7 = { kind: 'edge', shapeId: 'wall', index: 7 };

  /** Two edges as a preview answers them: the first 100 long along X, the second 60 long along Y. */
  const twoFrames = (spanStart = 0, spanLength = 100) => {
    const second = {
      originX: 100, originY: 0, originZ: 2, alongX: 0, alongY: 1, alongZ: 0, outwardX: 1, outwardY: 0, outwardZ: 0,
      upX: 0, upY: 0, upZ: 1, edgeLength: 60, spanStart: 0, spanLength: 60,
    };
    const first = derived(spanStart, spanLength);
    return {
      edgeCount: 2, ...first,
      ...Object.fromEntries(Object.entries(first).map(([key, value]) => [`frame0.${key}`, value])),
      ...Object.fromEntries(Object.entries(second).map(([key, value]) => [`frame1.${key}`, value])),
    };
  };
  const secondFrame: FlangeEdgeFrame = {
    origin: [100, 0, 2], along: [0, 1, 0], outward: [1, 0, 0], up: [0, 0, 1], edgeLength: 60, spanStart: 0, spanLength: 60,
  };

  it('takes an edge back off the list on a second click on it, or on its chip\'s ✕', async () => {
    const rig = await open();
    await rig.click(edge(7));
    await rig.click(edge(5));
    await rig.click(edge(7));
    await preview();
    expect(lastPreview()).toMatchObject({ edges: [EDGE, { kind: 'edge', shapeId: 'wall', index: 5 }] });
    rig.removeChip('edge');
    await preview();
    expect(lastPreview()).toMatchObject({ edges: [{ kind: 'edge', shapeId: 'wall', index: 5 }] });
  });

  it('takes the group of a double-clicked edge — a wall\'s outline —, the edges held staying where they are', async () => {
    server.bucket = (entity) => ({ members: [3, 4, 5, 6].map(index => ({ shapeId: entity.shapeId, sub: { type: 'edge', index } })) });
    const rig = await open();
    await rig.doubleClick(edge(4));
    expect(server.bodies('api/selection/expand-bucket').at(-1)).toMatchObject({ entity: { shapeId: 'wall', sub: { type: 'edge', index: 4 } } });
    expect(rig.chips('edge')).toEqual(['Picked edge', 'Picked edge', 'Picked edge', 'Picked edge']);
    await preview();
    expect(lastPreview()).toMatchObject({ edges: [3, 4, 5, 6].map(index => ({ kind: 'edge', shapeId: 'wall', index })) });
    expect(rig.highlights.at(-1)!.entities).toEqual([3, 4, 5, 6].map(index => edge(index)));
  });

  it('says what a double-click on anything but a solid cannot take, and keeps what it holds on one with no group', async () => {
    const rig = await open();
    await rig.doubleClick(edge(4));
    // No group to take: the seed, toggled on and off by the gesture's two clicks, is where it was.
    expect(rig.chips('edge')).toEqual(['Picked edge']);
    expect(rig.message()).toBe('this pick has no classified bucket to expand to');
  });

  it('shows Gap and Mitre for several edges, and writes square ends, the gap and the corner relief', async () => {
    const rig = await open();
    expect(rig.shownRole('corners')).toBe(false);
    await rig.click(edge(7));
    expect(rig.shownRole('corners')).toBe(true);
    expect(rig.input('gap').placeholder).toBe('0.1');
    expect(rig.el<HTMLInputElement>('miter').checked).toBe(true);
    await preview();
    expect(lastPreview()).toMatchObject({ miter: true, gap: null, cornerRelief: null });

    rig.toggleMiter();
    rig.type('gap', '0.5');
    rig.tab('corner-relief-choice', 'Round');
    await preview();
    const corners = { miter: false, gap: 0.5, cornerRelief: 'round' };
    expect(lastPreview()).toMatchObject({ edges: [EDGE, EDGE_7], ...corners });
    expect(lastGhost()).toMatchObject({ edges: [EDGE, EDGE_7], ...corners });
    await rig.apply();
    expect(applies()).toEqual([{ ...DEFAULTS, edges: [EDGE, EDGE_7], ...corners }]);
  });

  it('writes no gap and no square ends for one edge, the corner relief still its own', async () => {
    const rig = await open();
    await rig.click(edge(7));
    rig.toggleMiter();
    rig.type('gap', '0.5');
    await rig.click(edge(7));
    expect(rig.shownRole('corners')).toBe(false);
    rig.tab('corner-relief-choice', 'Closed');
    await rig.apply();
    expect(applies()).toEqual([{ ...DEFAULTS, cornerRelief: 'closed' }]);
  });

  it('refuses a gap of zero', async () => {
    const rig = await open();
    await rig.click(edge(7));
    rig.type('gap', '0');
    await preview();
    await rig.apply();
    expect(applies()).toEqual([]);
    expect(rig.message()).toContain('gap');
  });

  it('shows the distances of the picked edge last under the pointer, and keeps them there', async () => {
    server.routes.set('api/feature-ghost', () => ({ success: true, solids: [{ kind: 'add', meshes: [] }], derived: twoFrames() }));
    const rig = await open();
    await rig.click(edge(7));
    expect(rig.service.isEdgeHovering).toBe(true);
    await preview();
    expect(rig.service.getEdgeFrame()).toEqual(frame());

    rig.hover(edge(7));
    expect(rig.service.getEdgeFrame()).toEqual(secondFrame);
    expect(rig.frames.at(-1)).toEqual(secondFrame);
    // The pointer moves on — off the model, onto an edge that is not picked: the edge on show stays.
    rig.hover(null);
    rig.hover(edge(9));
    expect(rig.service.getEdgeFrame()).toEqual(secondFrame);

    // A distance edited on the model is measured on the edge on show, and every edge takes it.
    rig.service.setSpanEnd('start', 10);
    expect(rig.service.getPlacementKind()).toBe('both');
    expect(rig.dimensions()).toEqual({ start: '10', end: '0' });
    expect(rig.service.getEdgeFrame()).toEqual({ ...secondFrame, spanStart: 10, spanLength: 50 });
    await preview();
    expect(lastGhost()).toMatchObject({ inset: [10, 0] });

    rig.hover(edge(3));
    expect(rig.service.getEdgeFrame()).toEqual(frame());
  });

  it('switches to a picked edge the pointer rests on, which the view shows selected and so reports apart from a plain hover', async () => {
    server.routes.set('api/feature-ghost', () => ({ success: true, solids: [{ kind: 'add', meshes: [] }], derived: twoFrames() }));
    const rig = await open();
    await rig.click(edge(7));
    await preview();
    expect(rig.service.getEdgeFrame()).toEqual(frame());
    rig.service.handleSelectedHover(edge(7).shapeId, edge(7).sub);
    expect(rig.service.getEdgeFrame()).toEqual(secondFrame);
    rig.service.handleSelectedHover(edge(3).shapeId, edge(3).sub);
    expect(rig.service.getEdgeFrame()).toEqual(frame());
  });

  it('follows the pointer only while it holds several edges', async () => {
    const rig = await open();
    expect(rig.service.isEdgeHovering).toBe(false);
    rig.service.exit();
    expect(rig.service.isEdgeHovering).toBe(false);
  });
});

describe('editing a flange', () => {
  const TARGET: FeatureEditTarget = at(8);
  const PARSED: ParsedFeatureOf<'flange'> = {
    feature: 'flange', op: 'add', edgeText: 'tb.endEdges(1)', lengthText: '40', upToText: null, angleText: null,
    flip: false, position: 'material-inside', from: 'outer', radiusText: null, kFactorText: null,
    placement: { kind: 'full' }, relief: null, miter: true, gapText: null, cornerRelief: null, rulesText: null,
  };
  // The flange is the scene's fourth row: the session rolls back to just before it.
  const INFO = { index: 3, type: 'flange', expectedStatement: "flange(40, tb.endEdges(1)).name('Flange 1')" };
  const BOUNDARY = { index: 3, type: 'flange', line: 8, column: 0 };
  const EDIT = { feature: 'flange', edit: TARGET, expectedStatement: INFO.expectedStatement };
  /** What an untouched edit of {@link PARSED} restates. */
  const RESTATED = {
    ...EDIT, op: 'add', upTo: null, angle: 90, flip: false, position: 'material-inside', from: 'outer',
    radius: null, kFactor: null, placement: { kind: 'full' }, relief: null, miter: true, gap: null, cornerRelief: null,
  };
  /** The engine's answer: the statement's edge is edge 3 of the wall. */
  const SOURCES = { ok: true, feature: 'flange', edge: { kind: 'entities', entities: [edge(3)] } };

  /** Open the dialog over the flange, the engine resolving its edge, and land at the boundary. */
  async function openEdit(parsed: Partial<ParsedFeatureOf<'flange'>> = {}, sources: object = SOURCES) {
    server.routes.set('api/feature/sources', () => sources);
    answerSpans();
    const rig = mount({ objects: scene(true) });
    rig.service.enterEdit(TARGET, { ...PARSED, ...parsed }, INFO);
    await vi.advanceTimersByTimeAsync(0);
    rig.service.handleSceneRendered(scene(true), 2, true);
    await preview();
    return rig;
  }

  it('reopens on the statement\'s edge as written, lit and previewed as the engine resolved it, the options as written', async () => {
    const rig = await openEdit();
    expect(rig.panelText()).toContain('Edit flange');
    // The edge the statement's argument resolved to reads as a create's pick, the argument as written its tooltip.
    expect(rig.chips('edge')).toEqual(['Picked edge']);
    expect(rig.el('edge-slot').querySelector('[title="tb.endEdges(1)"]')).not.toBeNull();
    expect(rig.input('length').value).toBe('40');
    expect(rig.input('angle').value).toBe('90');
    expect(rig.service.dialogPanel.op).toBe('add');
    expect(rig.service.dialogPanel.endType).toBe('blind');
    expect(rig.service.getPlacementKind()).toBe('full');
    expect(rig.highlights.at(-1)).toMatchObject({ entities: [edge(3)] });
    // The rules are those around the statement.
    expect(rig.asked.at(-1)).toEqual({ statement: TARGET });
    expect(server.bodies('api/feature/sources')).toEqual([{ before: BOUNDARY }]);
    expect(lastGhost()).toEqual({ ...GHOST_DEFAULTS, length: 40 });
    expect(rig.service.getEdgeFrame()).toEqual(frame());
  });

  it('restates the options and keeps the edge and the length as written while they are untouched', async () => {
    const rig = await openEdit();
    expect(lastPreview()).toEqual({ ...RESTATED, preview: true });
    await rig.apply();
    expect(applies()).toEqual([RESTATED]);
    expect(applies()[0]).not.toHaveProperty('edges');
    expect(applies()[0]).not.toHaveProperty('length');
    expect(applies()[0]).not.toHaveProperty('before');
    expect(rig.service.isActive).toBe(false);
  });

  it('adds a picked edge to the statement\'s own, written against the session boundary, with a changed length', async () => {
    const rig = await openEdit();
    await rig.click(edge(7));
    // The first pick starts from the edge the statement's argument resolved to.
    expect(rig.chips('edge')).toEqual(['Picked edge', 'Picked edge']);
    rig.type('length', '55');
    await preview();
    const both = [EDGE, { kind: 'edge', shapeId: 'wall', index: 7 }];
    const edited = { ...RESTATED, edges: both, length: 55, before: BOUNDARY };
    expect(lastPreview()).toEqual({ ...edited, preview: true });
    expect(lastGhost()).toMatchObject({ edges: both, length: 55 });

    // A click on the statement's own edge takes it off the list.
    await rig.click(edge(3));
    await rig.apply();
    expect(applies()).toEqual([{ ...edited, edges: [both[1]] }]);
  });

  it('empties the row on the ✕ of the statement\'s own chip, for edges picked afresh, and asks for one meanwhile', async () => {
    const rig = await openEdit();
    rig.removeChip('edge');
    expect(rig.chips('edge')).toEqual([]);
    await rig.apply();
    expect(rig.message()).toBe('Pick the edge of a wall the flange grows from.');
    expect(applies()).toEqual([]);
    await rig.click(edge(7));
    expect(rig.chips('edge')).toEqual(['Picked edge']);
    await rig.apply();
    expect(applies()).toEqual([{ ...RESTATED, edges: [{ kind: 'edge', shapeId: 'wall', index: 7 }], before: BOUNDARY }]);
  });

  it.each([
    [{ kind: 'centred', widthText: '50' }, { width: '50' }, { kind: 'centred', width: 50 }],
    [{ kind: 'start', widthText: '50', offsetText: '10' }, { width: '50', start: '10' }, { kind: 'start', width: 50, offset: 10 }],
    [{ kind: 'end', widthText: 'w', offsetText: '10' }, { width: 'w', end: '10' }, { kind: 'end', width: 'w', offset: 10 }],
    [{ kind: 'both', startText: '25', endText: 'gap' }, { start: '25', end: 'gap' }, { kind: 'both', start: 25, end: 'gap' }],
  ] as const)('reads %o back into the same placement and fields, and restates it', async (placement, fields, restated) => {
    const rig = await openEdit({ placement });
    expect(rig.service.getPlacementKind()).toBe(placement.kind);
    expect(rig.dimensions()).toEqual(fields);
    await rig.apply();
    expect(applies()).toEqual([{ ...RESTATED, placement: restated }]);
  });

  it('reads every option back: the operation, the angle, the side, the position, the measure and the overrides', async () => {
    const rig = await openEdit({
      op: 'new', angleText: '60', flip: true, position: 'bend-outside', from: 'inner', radiusText: '1', kFactorText: 'k',
      relief: { type: 'obround', depthText: '1', widthText: null },
    });
    expect(rig.service.dialogPanel.op).toBe('new');
    expect(rig.input('angle').value).toBe('60');
    expect(rig.el<HTMLInputElement>('flip').checked).toBe(true);
    expect(rig.input('radius').value).toBe('1');
    expect(rig.input('k-factor').value).toBe('k');
    expect(rig.input('relief-depth').value).toBe('1');
    expect(rig.input('relief-width').value).toBe('');
    // The group of overrides opens on the ones the statement states.
    expect(rig.el<HTMLInputElement>('override-toggle').checked).toBe(true);
    expect(rig.shownRole('relief-size')).toBe(true);
    await rig.apply();
    expect(applies()).toEqual([{
      ...RESTATED, op: 'new', angle: 60, flip: true, position: 'bend-outside', from: 'inner', radius: 1, kFactor: 'k',
      relief: { type: 'obround', depth: 1, width: null },
    }]);
  });

  it('reads square ends, a gap and a corner relief back, and shows Gap and Mitre for them over one edge', async () => {
    const rig = await openEdit({ miter: false, gapText: 'g', cornerRelief: 'round' });
    expect(rig.shownRole('corners')).toBe(true);
    expect(rig.el<HTMLInputElement>('miter').checked).toBe(false);
    expect(rig.input('gap').value).toBe('g');
    expect(rig.el('corner-relief-choice').querySelector('[data-role="choice-trigger"]')!.textContent).toContain('Round');
    expect(rig.el<HTMLInputElement>('override-toggle').checked).toBe(true);
    expect(lastGhost()).toMatchObject({ edges: [EDGE], miter: false, gap: 'g', cornerRelief: 'round' });
    await rig.apply();
    expect(applies()).toEqual([{ ...RESTATED, miter: false, gap: 'g', cornerRelief: 'round' }]);
  });

  it('reopens on a whole outline as a chip per edge, lit and previewed as the engine resolved every edge, and keeps it as written', async () => {
    const rig = await openEdit({ edgeText: 'tb.endEdges()' }, {
      ...SOURCES, edge: { kind: 'entities', entities: [edge(3), edge(4), edge(5), edge(6)] },
    });
    expect(rig.chips('edge')).toEqual(['Picked edge', 'Picked edge', 'Picked edge', 'Picked edge']);
    expect(rig.el('edge-slot').querySelectorAll('[title="tb.endEdges()"]')).toHaveLength(4);
    expect(rig.highlights.at(-1)).toMatchObject({ entities: [edge(3), edge(4), edge(5), edge(6)] });
    expect(rig.shownRole('corners')).toBe(true);
    expect(lastGhost()).toMatchObject({ edges: [3, 4, 5, 6].map(index => ({ kind: 'edge', shapeId: 'wall', index })) });
    await rig.apply();
    expect(applies()).toEqual([RESTATED]);
  });

  it('takes one edge of the outline off on its chip\'s ✕: the others are written as picks against the boundary', async () => {
    const rig = await openEdit({ edgeText: 'tb.endEdges()' }, {
      ...SOURCES, edge: { kind: 'entities', entities: [edge(3), edge(4), edge(5), edge(6)] },
    });
    rig.removeChip('edge', 1);
    expect(rig.chips('edge')).toEqual(['Picked edge', 'Picked edge', 'Picked edge']);
    await rig.apply();
    expect(applies()).toEqual([{ ...RESTATED, edges: [3, 5, 6].map(index => ({ kind: 'edge', shapeId: 'wall', index })), before: BOUNDARY }]);
  });

  it('reopens on a list of edges as a chip each, and writes the one left when the other is taken off', async () => {
    const rig = await openEdit({ edgeText: '[tb.endEdges(1), tb.endEdges(2)]' }, {
      ...SOURCES, edge: { kind: 'entities', entities: [edge(3), edge(4)] },
    });
    expect(rig.chips('edge')).toEqual(['Picked edge', 'Picked edge']);
    rig.removeChip('edge', 0);
    await rig.apply();
    expect(applies()).toEqual([{ ...RESTATED, edges: [{ kind: 'edge', shapeId: 'wall', index: 4 }], before: BOUNDARY }]);
  });

  it('keeps one "Current: …" chip for an argument the engine did not resolve to edges', async () => {
    const rig = await openEdit({ edgeText: 'edges' }, { ...SOURCES, edge: { kind: 'opaque' } });
    expect(rig.chips('edge')).toEqual(['Current: edges']);
    await rig.apply();
    expect(applies()).toEqual([RESTATED]);
  });

  it('keeps an up-to target as written, previewed as the engine resolved it, until it is re-picked', async () => {
    const UP_TO = { lengthText: null, upToText: 'stop' };
    const rig = await openEdit(UP_TO, { ...SOURCES, target: { kind: 'sketch', ...at(6) } });
    expect(rig.service.dialogPanel.endType).toBe('upto');
    expect(rig.shownRole('length')).toBe(false);
    expect(rig.chips('target')).toEqual(['Current: stop']);
    expect(rig.highlights.at(-1)).toMatchObject({ entities: [edge(3)], planeQuadIds: ['plane-quad'] });
    expect(lastGhost()).toMatchObject({ length: null, upTo: { kind: 'plane', filePath: FILE, line: 6 } });
    expect(lastPreview()).toEqual({ ...RESTATED, upTo: { kind: 'keep' }, preview: true });

    // A face picked in its place is written against the boundary.
    rig.el('target-slot').querySelector<HTMLElement>('span.truncate')!.click();
    await rig.click(face(5));
    await preview();
    expect(lastPreview()).toEqual({ ...RESTATED, upTo: { kind: 'face', entity: face(5) }, before: BOUNDARY, preview: true });

    // Back to a length: the statement had none, so it is sent.
    rig.tab('end-tabs', 'Blind');
    rig.type('length', '30');
    await rig.apply();
    expect(applies()).toEqual([{ ...RESTATED, length: 30 }]);
  });

  it('reads an origin plane the statement names as that plane, and keeps what it cannot place without a preview', async () => {
    let rig = await openEdit({ lengthText: null, upToText: '"xy"' }, { ...SOURCES, target: { kind: 'opaque' } });
    expect(rig.chips('target')).toEqual(['XY plane']);
    expect(lastGhost()).toMatchObject({ upTo: { kind: 'standard', plane: 'xy' } });
    expect(lastPreview()).toMatchObject({ upTo: { kind: 'keep' } });
    // Another origin plane is a new target.
    rig.el('target-slot').querySelector<HTMLElement>('span.truncate')!.click();
    rig.shown.onPick!('yz');
    await preview();
    expect(lastPreview()).toMatchObject({ upTo: { kind: 'standard', plane: 'yz' } });
    rig.service.exit();

    const asked = server.count('api/feature-ghost');
    rig = await openEdit({ lengthText: null, upToText: 'corner' }, { ...SOURCES, target: { kind: 'opaque' } });
    expect(rig.chips('target')).toEqual(['Current: corner']);
    expect(lastPreview()).toMatchObject({ upTo: { kind: 'keep' } });
    expect(server.count('api/feature-ghost')).toBe(asked);
  });

  it('opens from a flange row through the registry', () => {
    const rig = mount({ objects: scene(true) });
    const registry = new FeatureDialogRegistry();
    // Every other dialog a stand-in that is never open: only the routing is read.
    const idle = { isActive: false, isEditing: false, isPicking: false, sketchUISuspended: false, exit: () => {}, handleSceneRendered: () => {} };
    const others = new Proxy({} as Record<string, unknown>, { get: (_target, key) => key === 'flange' ? rig.service : idle });
    PartFeatureDialogs.register(registry, others as unknown as PartDialogServices);

    expect(registry.editsRowType('flange')).toBe(true);
    const dialog = registry.forStatement(PARSED)!;
    expect(dialog.id).toBe('flange');
    dialog.enterEdit!(TARGET, PARSED, INFO, rowOf('fg'));
    expect(rig.service.isEditing).toBe(true);
    expect(rig.chips('edge')).toEqual(['Current: tb.endEdges(1)']);
  });
});
