// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrthographicCamera, Raycaster, Scene, Vector2, Vector3 } from 'three';

vi.mock('../src/api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/api')>(),
  getScopeVariables: vi.fn(async () => []),
  gotoSource: vi.fn(async () => {}),
}));

import type { EngineClient } from '../src/engine-client';
import type { PointerKind } from '../src/input/pointer-kind';
import type { SettingsPanel as Panel } from '../src/ui/settings-panel';
import type { SceneObjectRender } from '../src/types';
import type { Navbar } from '../src/ui/navbar';
import type { Viewer as ViewerType } from '../src/viewer';

// "Look straight at the sketch" for hands with no N key under them: a circle
// in the column under the view sphere, where a chip at the bottom of the
// scene used to be. And that chip's row, which has one chip left.

/**
 * The service brings most of the app with it, and the suite's files share one
 * module cache: what it loads would be what a later file gets, that file's
 * own mocks of a module under it passed over. So the modules this file is the
 * first to load are dropped again behind its last test, and only those.
 * `vi.resetModules()` drops the earlier files' too: a later file then gets a
 * second copy beside the first, whose dialogs left open still take Escape.
 */
async function load() {
  const { resetInputMode } = await import('../src/input/input-mode');
  const { SketchToolbarService } = await import('../src/interactive/sketch-toolbar-service');
  const { viewerSettings } = await import('../src/scene/viewer-settings');
  const density = await import('../src/ui/density');
  const { NormalViewButton, PenModeToggle, SettingsPanel } = await import('../src/ui/settings-panel');
  const { Viewer } = await import('../src/viewer');
  return { resetInputMode, SketchToolbarService, viewerSettings, density, NormalViewButton, PenModeToggle, SettingsPanel, Viewer };
}
let app: Awaited<ReturnType<typeof load>>;

/** Vitest's own record of what is loaded: its public way to drop a module drops them all. */
const cache: {
  idToModuleMap: Map<string, { evaluated: boolean }>;
  invalidateModule(node: { evaluated: boolean }): void;
} = (globalThis as any).__vitest_worker__.evaluatedModules;
const loadedModules = () => [...cache.idToModuleMap.values()].filter(node => node.evaluated);
let loadedBefore: Set<{ evaluated: boolean }>;

beforeAll(async () => {
  loadedBefore = new Set(loadedModules());
  app = await load();
});

afterAll(() => {
  for (const node of loadedModules()) {
    if (!loadedBefore.has(node)) {
      cache.invalidateModule(node);
    }
  }
});

/** The pointer in use from here on. */
function use(kind: PointerKind): void {
  document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: kind, pointerId: 3 }));
  document.body.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: kind, pointerId: 3 }));
}

const cleanups: (() => void)[] = [];

beforeEach(() => {
  app.resetInputMode();
  // Not started for the whole suite by the constraint bar the service builds.
  vi.spyOn(app.density, 'onDensityChange').mockReturnValue(() => {});
  app.viewerSettings.update({ sketchLockCamera: false });
});

afterEach(() => {
  cleanups.splice(0).forEach(clean => clean());
  vi.restoreAllMocks();
  app.resetInputMode();
  // The suite shares one window: leave it believing in a mouse.
  use('mouse');
  document.body.innerHTML = '';
});

function settingsPanel(): { container: HTMLElement; panel: Panel } {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const panel = new app.SettingsPanel(container, { savePreference: vi.fn() } as unknown as EngineClient, vi.fn());
  cleanups.push(() => panel.dispose());
  return { container, panel };
}

describe('the Normal view button', () => {
  function mount() {
    const { panel } = settingsPanel();
    const pen = new app.PenModeToggle(panel.stayingHost);
    const onPress = vi.fn();
    const normal = new app.NormalViewButton(panel.stayingHost, onPress);
    cleanups.push(() => pen.dispose(), () => normal.dispose());
    return { panel, pen, normal, button: normal.element, onPress, shown: () => normal.element.style.display !== 'none' };
  }

  it('stands under the pen mode button, among the circles that stay beside a docked dialog', () => {
    const { panel, pen, button } = mount();
    expect([...panel.stayingHost.children]).toEqual([pen.element, button]);
  });

  it('is an icon alone, and says in full what it does', () => {
    const { button } = mount();
    expect(button.textContent?.trim()).toBe('');
    expect(button.querySelectorAll('svg')).toHaveLength(1);
    expect(button.title).toBe('Look straight at the sketch (N)');
    expect(button.getAttribute('aria-label')).toBe('Look straight at the sketch (N)');
    expect(button.dataset.role).toBe('normal-view');
  });

  it('has an icon no other circle of the column has', () => {
    const { panel, button } = mount();
    const others = [...panel.panelHost.querySelectorAll('button, [role="button"]')].filter(el => el !== button);
    expect(others.length).toBeGreaterThanOrEqual(4);
    for (const other of others) {
      expect(other.querySelector('svg')?.innerHTML).not.toBe(button.querySelector('svg')!.innerHTML);
    }
  });

  it('wears what the pen mode button wears unlit, and is never lit itself', () => {
    const { pen, normal, button } = mount();
    use('pen');
    normal.setNeeded(true);
    expect(pen.element.classList.contains('btn-primary')).toBe(true);
    pen.element.click();
    expect(button.className).toBe(pen.element.className);
    button.click();
    expect(button.className).toBe(pen.element.className);
    expect(button.hasAttribute('aria-pressed')).toBe(false);
  });

  it('is shown to a finger and a pen, while it is needed; a mouse has the key', () => {
    const { normal, shown } = mount();
    expect(shown()).toBe(false);
    use('touch');
    expect(shown()).toBe(false);
    normal.setNeeded(true);
    expect(shown()).toBe(true);
    use('mouse');
    expect(shown()).toBe(false);
    use('pen');
    expect(shown()).toBe(true);
    normal.setNeeded(false);
    expect(shown()).toBe(false);
  });

  it('runs its action, and takes no focus from a field that is open', () => {
    const { button, onPress } = mount();
    button.click();
    expect(onPress).toHaveBeenCalledOnce();
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    button.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
  });

  it('is gone with its owner, and follows no pointer then', () => {
    const { panel, normal, button, shown } = mount();
    normal.setNeeded(true);
    normal.dispose();
    expect(panel.stayingHost.contains(button)).toBe(false);
    use('touch');
    expect(shown()).toBe(false);
  });
});

const PLANE = {
  origin: { x: 0, y: 0, z: 0 },
  center: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 0, z: 1 },
  xDirection: { x: 1, y: 0, z: 0 },
  yDirection: { x: 0, y: 1, z: 0 },
};

/** An open sketch: one line, and its length as a dimension. */
function sketchRows(): SceneObjectRender[] {
  const row = (id: string, type: string, line: number, object: unknown, parentId?: string) => ({
    id, parentId, type, uniqueType: type, object, sceneShapes: [], ownShapes: [],
    sourceLocation: { filePath: '/w/part.fluid.js', line, column: 1 },
  }) as unknown as SceneObjectRender;
  return [
    row('sketch-1', 'sketch', 3, {
      plane: PLANE,
      solvedMode: true,
      solver: {
        entities: [], constraints: [], params: [], outcome: 'solved', dof: 1,
        conflicting: [], redundant: [], underconstrainedEntities: [],
      },
    }),
    row('line-1', 'solved-line', 4, { entityId: 0, start: { x: 0, y: 0 }, end: { x: 100, y: 0 } }, 'sketch-1'),
    row('length-1', 'constraint-distance', 5, {
      kind: 'distance', constraintId: 0, value: 100,
      spec: { kind: 'distance', a: { entity: 0, point: 'start' }, b: { entity: 0, point: 'end' }, value: 100 },
    }, 'sketch-1'),
  ];
}

describe('a sketch being edited', () => {
  /**
   * The real service on the real viewer's own members, over a scene and a
   * mode manager that only record. `inSketchMode` is the mode manager's.
   */
  function mount() {
    const { container, panel } = settingsPanel();
    const canvas = document.createElement('canvas');
    container.appendChild(canvas);
    const camera = new OrthographicCamera(-200, 200, 200, -200, 0.1, 1000);
    camera.position.set(0, 0, 100);
    camera.updateMatrixWorld();
    const straightened = vi.fn();
    const modeManager = { isSketchMode: true, enforceSketchNormal: straightened };
    const ctx = {
      scene: new Scene(),
      camera,
      cameraControls: { getTarget: (out: Vector3) => out.set(0, 0, 0) },
      renderer: { domElement: canvas, getSize: (size: Vector2) => size.set(400, 400) },
      requestRender: () => {},
      setRotationLocked: vi.fn(),
      subscribeCameraChange: () => () => {},
      createPickingRaycaster: () => new Raycaster(),
    };
    const rows = sketchRows();
    const viewer = Object.assign(Object.create(app.Viewer.prototype), {
      ctx, modeManager, settingsPanel: panel, sceneObjects: rows,
    }) as ViewerType;
    const pen = new app.PenModeToggle(viewer.stayingCirclesHost);
    const service = new app.SketchToolbarService(
      container, viewer,
      { isPicking: false, isEditing: false, enter: vi.fn(), exit: vi.fn() } as any,
      { addGroup: () => container.appendChild(document.createElement('div')), setGroupVisible: () => {} } as unknown as Navbar,
    );
    cleanups.push(() => service.update([]), () => pen.dispose());
    const button = panel.stayingHost.querySelector<HTMLButtonElement>('[data-role="normal-view"]')!;
    const row = container.querySelector<HTMLElement>('[data-ref="touch-chips"][aria-label="Sketch"]')!;
    return {
      container, panel, viewer, service, modeManager, rows, button, row, straightened,
      open: () => service.update(rows),
      shown: () => button.style.display !== 'none',
      rowShown: () => !row.classList.contains('hidden'),
      /** A tap on the dimension's label. */
      pickDimension: () => (service as any).activeHoverSelectHandler.onConstraintPick({
        objId: 'length-1', sourceLocation: rows[2].sourceLocation, clientX: 10, clientY: 10,
      }),
      arm: (tool: string | null) => (service as any).handleToolSelect(tool),
      pressN: () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true }));
        vi.advanceTimersByTime(1000);
      },
    };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    cleanups.push(() => vi.useRealTimers());
  });

  it('has the button for a finger while it is open, with no pen seen the only circle there', () => {
    const { panel, service, open, button, shown } = mount();
    use('touch');
    expect(shown()).toBe(false);
    open();
    expect(shown()).toBe(true);
    const onScreen = [...panel.stayingHost.children].filter(el => (el as HTMLElement).style.display !== 'none');
    expect(onScreen).toEqual([button]);
    service.update([]);
    expect(shown()).toBe(false);
  });

  it('leaves the pen mode button where it is as Lock camera takes the button away and brings it back', () => {
    const { panel, viewer, open, button, shown } = mount();
    use('pen');
    open();
    const onScreen = () => [...panel.stayingHost.children].filter(el => (el as HTMLElement).style.display !== 'none');
    const pen = panel.stayingHost.querySelector('[data-role="pen-mode"]')!;
    expect(onScreen()).toEqual([pen, button]);
    viewer.setSketchCameraLockEnabled(true);
    expect(shown()).toBe(false);
    expect(onScreen()).toEqual([pen]);
    viewer.setSketchCameraLockEnabled(false);
    expect(onScreen()).toEqual([pen, button]);
  });

  it('is looked straight at by the button and by N alike', () => {
    const { open, button, straightened, pressN } = mount();
    open();
    use('touch');
    button.click();
    expect(straightened).toHaveBeenCalledExactlyOnceWith(PLANE);
    use('mouse');
    pressN();
    expect(straightened).toHaveBeenCalledTimes(2);
    expect(straightened).toHaveBeenLastCalledWith(PLANE);
  });

  it('has no button while Lock camera holds the view, and follows the switch live', () => {
    const { viewer, open, shown, straightened } = mount();
    use('touch');
    open();
    expect(shown()).toBe(true);
    // The switch straightens a view that was tilted while it was off, so there is nothing left to press for.
    viewer.setSketchCameraLockEnabled(true);
    expect(straightened).toHaveBeenCalledExactlyOnceWith(PLANE);
    expect(shown()).toBe(false);
    viewer.setSketchCameraLockEnabled(false);
    expect(shown()).toBe(true);
  });

  it('N works with the camera locked as it does with it free', () => {
    const { open, straightened, pressN } = mount();
    app.viewerSettings.update({ sketchLockCamera: true });
    open();
    pressN();
    expect(straightened).toHaveBeenCalledExactlyOnceWith(PLANE);
  });

  it('has the button with Lock camera on where the lock is not in force: the viewer is not in sketch mode', () => {
    const { open, shown, modeManager } = mount();
    app.viewerSettings.update({ sketchLockCamera: true });
    use('touch');
    // A feature dialog cancelled over a rolled-back model.
    modeManager.isSketchMode = false;
    open();
    expect(shown()).toBe(true);
    // The full render after it takes the camera back down the normal.
    modeManager.isSketchMode = true;
    open();
    expect(shown()).toBe(false);
  });

  it('has a row of chips only while a dimension is picked, with Edit value alone in it', () => {
    const { service, open, row, rowShown, pickDimension } = mount();
    use('touch');
    open();
    // No empty pill.
    expect(rowShown()).toBe(false);
    pickDimension();
    expect(rowShown()).toBe(true);
    expect([...row.querySelectorAll<HTMLElement>('[data-chip]')].map(chip => chip.dataset.chip)).toEqual(['edit-value']);
    expect(row.querySelector('[data-chip="edit-value"]')!.classList.contains('hidden')).toBe(false);
    // The pick goes with the next one, of geometry or of nothing.
    (service as any).activeHoverSelectHandler.onSelectionChange();
    expect(rowShown()).toBe(false);
    // And a mouse double-clicks the label.
    pickDimension();
    use('mouse');
    expect(rowShown()).toBe(false);
  });

  it('never has that row up beside an armed tool\'s chips, which have the same spot', () => {
    const { container, service, open, row, rowShown, pickDimension, arm } = mount();
    use('touch');
    open();
    const rowsUp = () => [...container.querySelectorAll('[data-ref="touch-chips"]')].filter(el => !el.classList.contains('hidden'));
    pickDimension();
    expect(rowsUp()).toEqual([row]);
    arm('line');
    expect(service.hasActiveDrawingTool).toBe(true);
    expect(rowShown()).toBe(false);
    expect(rowsUp()).toHaveLength(1);
    // Even where the picking came back under a tool that kept itself armed.
    (service as any).activateDragHandler();
    pickDimension();
    expect(rowShown()).toBe(false);
    expect(rowsUp()).toHaveLength(1);
    arm(null);
    expect(rowsUp()).toEqual([]);
  });
});
