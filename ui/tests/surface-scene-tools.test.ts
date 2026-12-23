// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// A model can hold surfaces (an imported STEP sheet) and curves (a helix)
// beside its solids. The tools that move, copy, repeat or paint whole shapes
// work on surfaces too, so their whole-shape pickers take one. And the
// toolbar never gates on what the scene holds: a scene of nothing but a
// surface — or nothing at all, or a rolled-back view — keeps every tool on
// the bar, the ones that work on solids (fillet, shell, hole, boolean …)
// included; each dialog says what it needs once open.

vi.mock('../src/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api')>()),
  getScopeVariables: vi.fn(async () => []),
  fetchFeatureSources: vi.fn(async () => ({ ok: false, reason: 'unused' })),
}));

import { PerspectiveCamera, Scene } from 'three';
import { BODY_KINDS, MODEL_KINDS, hasCurve, hasSolid, hasSurface } from '../src/helpers/scene-utils';
import { collectSolidTargets, solidTargetForShapeId } from '../src/interactive/create-feature/solid-targets';
import { TranslateFeatureService } from '../src/interactive/create-feature/translate-service';
import { RotateFeatureService } from '../src/interactive/create-feature/rotate-service';
import { MirrorFeatureService } from '../src/interactive/create-feature/mirror-service';
import { ToolMenu } from '../src/interactive/create-feature/tool-menu';
import type { FeatureLauncher } from '../src/interactive/create-feature/feature-button';
import { CopyFeatureService } from '../src/interactive/create-feature/copy-service';
import { RepeatFeatureService } from '../src/interactive/create-feature/repeat-service';
import { ColorFeatureService } from '../src/interactive/create-feature/color-service';
import { HoleFeatureService } from '../src/interactive/create-feature/hole/hole-service';
import { RibFeatureService } from '../src/interactive/create-feature/rib-service';
import { WrapFeatureService } from '../src/interactive/create-feature/wrap-service';
import { BooleanFeatureService } from '../src/interactive/create-feature/boolean-service';
import { ConnectorFeatureService } from '../src/interactive/create-feature/connector-service';
import { DerivedLayout } from './fixtures/derived-layout';
import { FeatureSchema } from '../src/interactive/create-feature/schema/feature-schema';
import { SchemaFeatureService } from '../src/interactive/create-feature/schema/schema-feature-service';
import { ModifyPickService } from '../src/interactive/modify-pick/modify-pick-service';
import { isShownOnBar } from '../src/ui/quick-find/tool-index';
import { Navbar } from '../src/ui/navbar';
import type { SceneObjectRender } from '../src/types';
import type { Viewer } from '../src/viewer';

beforeAll(() => {
  // jsdom has no ResizeObserver/rAF; the toolbar only measures with them.
  (globalThis as any).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  (globalThis as any).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  (globalThis as any).cancelAnimationFrame ??= (id: number) => clearTimeout(id);
});

afterEach(() => {
  document.body.innerHTML = '';
});

const FILE = '/ws/m.fluid.js';

type Row = Partial<SceneObjectRender> & { id: string; type: string };

function row(r: Row, line: number): SceneObjectRender {
  return { name: r.type, sourceLocation: { filePath: FILE, line, column: 0 }, sceneShapes: [], ...r } as SceneObjectRender;
}

const SURFACE = row({ id: 'o1', type: 'load', name: 'Load 1', sceneShapes: [{ shapeId: 'sheet', shapeType: 'surface', meshes: [] }] as any }, 3);
const HELIX = row({ id: 'o2', type: 'helix', name: 'Helix 1', sceneShapes: [{ shapeId: 'coil', shapeType: 'edge', meshes: [] }] as any }, 4);
const SOLID = row({ id: 'o3', type: 'extrude', name: 'Extrude 1', sceneShapes: [{ shapeId: 'block', shapeType: 'solid', meshes: [] }] as any }, 5);
const SKETCH = row({ id: 'o4', type: 'sketch', name: 'Sketch 1', sceneShapes: [{ shapeId: 'profile', shapeType: 'wire', meshes: [] }] as any }, 6);
const LINE_IN_SKETCH = row({ id: 'o5', type: 'line', parentId: 'o4', sceneShapes: [{ shapeId: 'seg', shapeType: 'edge', meshes: [] }] as any }, 7);
const EDGE_SELECTION = row({ id: 'o6', type: 'select', sceneShapes: [{ shapeId: 'picked', shapeType: 'edge', meshes: [] }] as any }, 8);

describe('what the scene holds', () => {
  it('tells solids, surfaces and curves apart', () => {
    expect([hasSolid([SURFACE]), hasSurface([SURFACE]), hasCurve([SURFACE])]).toEqual([false, true, false]);
    expect([hasSolid([SOLID]), hasSurface([SOLID]), hasCurve([SOLID])]).toEqual([true, false, false]);
    expect(hasCurve([HELIX])).toBe(true);
  });

  it('counts no sketch line or selected edge as a curve of the model', () => {
    // A sketch is a profile to build from, a selection's edges belong to the
    // body they were picked on.
    expect(hasCurve([SKETCH, LINE_IN_SKETCH, EDGE_SELECTION])).toBe(false);
  });

  it('ignores construction', () => {
    const meta = row({ id: 'm', type: 'load', sceneShapes: [{ shapeId: 'q', shapeType: 'surface', isMetaShape: true, meshes: [] }] as any }, 9);
    expect(hasSurface([meta])).toBe(false);
  });
});

describe('whole-shape targets', () => {
  const scene = [SURFACE, HELIX, SOLID, SKETCH, LINE_IN_SKETCH, EDGE_SELECTION];

  it('stay solids for the tools that work on solids', () => {
    expect(collectSolidTargets(scene).map(option => option.label)).toEqual(['Extrude 1']);
  });

  it('take surfaces for colour and surfaces and curves for the moves and copies', () => {
    expect(collectSolidTargets(scene, BODY_KINDS).map(option => option.label)).toEqual(['Load 1', 'Extrude 1']);
    expect(collectSolidTargets(scene, MODEL_KINDS).map(option => option.label)).toEqual(['Load 1', 'Helix 1', 'Extrude 1']);
  });

  it('resolve a click on a surface or a curve to its statement', () => {
    const options = collectSolidTargets(scene, MODEL_KINDS);
    expect(solidTargetForShapeId('sheet', options)?.line).toBe(3);
    expect(solidTargetForShapeId('coil', options)?.line).toBe(4);
    expect(solidTargetForShapeId('seg', options)).toBeUndefined();
  });
});

function stubViewer(): Viewer {
  const camera = new PerspectiveCamera();
  const base: Record<string, unknown> = {
    pickFilter: 'all',
    pickSketchWires: false,
    pickAxes: false,
    pickPlanes: false,
    // Never a blank document, so no tool can lean on that answer (the
    // Helix cell's) to stay on the bar.
    sceneIsEmpty: false,
    currentSceneObjects: [],
    shapeBounds: () => null,
    sceneContext: {
      scene: new Scene(),
      renderer: { domElement: document.createElement('canvas') },
      camera,
      requestRender: () => {},
    },
  };
  // Every other viewer call the services make on construction or update is
  // a no-op here: only the toolbar's answer is under test.
  return new Proxy(base, {
    get: (target, key) => (key in target ? target[key as string] : () => () => {}),
    set: (target, key, value) => {
      target[key as string] = value;
      return true;
    },
  }) as unknown as Viewer;
}

type SceneService = {
  readonly isActive: boolean;
  update(scene: SceneObjectRender[]): void;
  handleSceneRendered(scene: SceneObjectRender[], stop: number, isRollback: boolean): void;
};
type ServiceCtor = new (container: HTMLElement, viewer: Viewer, navbar: Navbar, launcher?: FeatureLauncher) => SceneService;

/** The tools that open from a cell of the toolbar's Transform dropdown rather than a button of their own. */
const TRANSFORM_TOOLS = new Set(['Translate', 'Rotate', 'Mirror']);

/**
 * The tool's service on a bar of its own, and its control by caption: its
 * toolbar button, or its cell in the Transform dropdown. `offered()` says
 * whether the user can reach it: the button on the bar, or the cell live
 * behind the dropdown's button on the bar.
 */
function mount(Service: ServiceCtor, label: string) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const navbar = new Navbar(container);
  if (TRANSFORM_TOOLS.has(label)) {
    const menu = new ToolMenu(navbar, {
      group: 'transform', label: 'Transform', icon: 'transform', tip: 'Transform tools', tool: 'transform',
      bench: 'Transform', quickFindPrefix: 'part', emptyText: 'No tools yet',
    });
    const cell = menu.add({ id: label.toLowerCase(), label, iconSrc: `icons/${label.toLowerCase()}.png`, tip: label });
    const service = new Service(container, stubViewer(), navbar, cell);
    const menuButton = container.querySelector<HTMLElement>('[data-tool="transform"] button')!;
    const button = cell.el.querySelector('button')!;
    return { service, button, offered: () => isShownOnBar(menuButton) && !cell.disabled };
  }
  const service = new Service(container, stubViewer(), navbar);
  const button = [...container.querySelectorAll('button')]
    .find(b => b.textContent?.trim() === label);
  if (!button) {
    throw new Error(`no ${label} button`);
  }
  return { service, button, offered: () => isShownOnBar(button) };
}

/** Every part tool with a button of its own whose dialog works on what the scene holds. */
const TOOLS: [string, ServiceCtor][] = [
  ['Translate', TranslateFeatureService as unknown as ServiceCtor],
  ['Rotate', RotateFeatureService as unknown as ServiceCtor],
  ['Mirror', MirrorFeatureService as unknown as ServiceCtor],
  ['Copy', CopyFeatureService as unknown as ServiceCtor],
  ['Repeat', RepeatFeatureService as unknown as ServiceCtor],
  ['Color', ColorFeatureService as unknown as ServiceCtor],
  ['Hole', HoleFeatureService as unknown as ServiceCtor],
  ['Rib', RibFeatureService as unknown as ServiceCtor],
  ['Wrap', WrapFeatureService as unknown as ServiceCtor],
  ['Boolean', BooleanFeatureService as unknown as ServiceCtor],
  ['Connector', ConnectorFeatureService as unknown as ServiceCtor],
  ['Fillet', ModifyPickService as unknown as ServiceCtor],
  ['Chamfer', ModifyPickService as unknown as ServiceCtor],
  ['Shell', ModifyPickService as unknown as ServiceCtor],
];

/** The engine's Draft as the catalog snapshots it: a modify-group custom feature. */
const DRAFT = DerivedLayout.snapshot({
  id: 'draft', label: 'Draft', group: 'modify', kind: 'modifier', operations: [], defaultOperation: null,
  params: {
    angle: { type: 'angle', default: 5, label: 'Angle' },
    faces: { picker: 'face', multiple: true, label: 'Faces' },
  },
  call: ['angle', '...faces'], ghost: true, ghostMode: 'always', contexts: ['part'],
});

describe('toolbar with only a surface in the scene', () => {
  it.each(TOOLS)('offers %s', (label, Service) => {
    const { service, offered } = mount(Service, label);
    service.update([SURFACE]);
    expect(offered()).toBe(true);
  });

  it('offers Draft beside Fillet and Chamfer in the modify group', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const navbar = new Navbar(container);
    const viewer = stubViewer();
    const modify = new ModifyPickService(container, viewer, navbar);
    const draft = new SchemaFeatureService(container, viewer, navbar, new FeatureSchema(DRAFT), 'icons/draft.png');
    modify.update([SURFACE]);
    draft.update([SURFACE]);
    const button = container.querySelector<HTMLElement>('[data-tool="feature:draft"] button')!;
    expect(navbar.getGroup('modify')!.contains(button)).toBe(true);
    expect(isShownOnBar(button)).toBe(true);
  });
});

describe('toolbar with nothing to work on', () => {
  it.each(TOOLS)('offers %s on a blank document and in a rolled-back view', (label, Service) => {
    const { service, offered } = mount(Service, label);
    service.update([]);
    expect(offered()).toBe(true);
    // A History row clicked: the services are handed the truncated scene as
    // an empty list, and the bar stays whole.
    service.handleSceneRendered([SOLID], 0, true);
    expect(offered()).toBe(true);
  });

  it.each(TOOLS)('keeps an open %s dialog up when the scene loses what it works on', (label, Service) => {
    const { service, button, offered } = mount(Service, label);
    service.update([SOLID, SURFACE]);
    button.click();
    expect(service.isActive).toBe(true);
    service.update([]);
    expect(service.isActive).toBe(true);
    expect(offered()).toBe(true);
  });
});

describe('toolbar while a sketch is edited', () => {
  it('takes Fillet, Chamfer and Shell off the bar, and closes an open one', () => {
    const { service, button } = mount(ModifyPickService as unknown as ServiceCtor, 'Fillet');
    const shell = [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Shell')!;
    service.update([SOLID]);
    button.click();
    expect(service.isActive).toBe(true);
    service.update([SOLID, SKETCH]);
    expect(isShownOnBar(button)).toBe(false);
    expect(isShownOnBar(shell)).toBe(false);
    expect(service.isActive).toBe(false);
    service.update([SOLID]);
    expect(isShownOnBar(button)).toBe(true);
    expect(isShownOnBar(shell)).toBe(true);
  });
});
