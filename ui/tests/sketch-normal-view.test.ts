// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Group, OrthographicCamera, Raycaster, Scene, Vector2, Vector3 } from 'three';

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
// scene used to be. And the other one of that row, "Edit", which is a
// popup beside the picked dimension now.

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
  const { runFrameHooks } = await import('../src/meshes/frame-hooks');
  const density = await import('../src/ui/density');
  const { NormalViewButton, PenModeToggle, SettingsPanel } = await import('../src/ui/settings-panel');
  const { Viewer } = await import('../src/viewer');
  return { resetInputMode, SketchToolbarService, viewerSettings, runFrameHooks, density, NormalViewButton, PenModeToggle, SettingsPanel, Viewer };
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
    const { container, panel } = settingsPanel();
    const pen = new app.PenModeToggle(container);
    const onPress = vi.fn();
    const normal = new app.NormalViewButton(panel.stayingHost, onPress);
    cleanups.push(() => pen.dispose(), () => normal.dispose());
    return { panel, pen, normal, button: normal.element, onPress, shown: () => normal.element.style.display !== 'none' };
  }

  it('is the one circle that stays beside a docked dialog: the pen mode button is not of the column', () => {
    const { panel, pen, button } = mount();
    expect([...panel.stayingHost.children]).toEqual([button]);
    expect(panel.panelHost.contains(pen.element)).toBe(false);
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
    /** But for its gap to the circle over it. */
    const worn = () => [...button.classList].filter(name => name !== 'mt-2').join(' ');
    use('pen');
    normal.setNeeded(true);
    expect(pen.element.classList.contains('btn-primary')).toBe(true);
    pen.element.click();
    expect(worn()).toBe(pen.element.className);
    button.click();
    expect(worn()).toBe(pen.element.className);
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
    // jsdom lays nothing out: the scene is 400 x 400, and the whole container.
    for (const el of [canvas, container]) {
      el.getBoundingClientRect = () => new DOMRect(0, 0, 400, 400);
    }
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
    /** The sketch as it is drawn: the dimension's label at the middle of the scene, as its mesh lists it. */
    const draw = () => {
      const label = {
        objId: 'length-1', anchorWorld: new Vector3(), placement: { visible: true, dx: 0, dy: 0 },
        halfWidthPx: 26, halfHeightPx: 9, roll: 0, materials: [],
      };
      const mesh = new Group();
      Object.assign(mesh.userData, { isSketchRoot: true, sketchObjectId: 'sketch-1', solvedBadgeTargets: [label] });
      ctx.scene.clear().add(mesh);
      return label;
    };
    const label = draw();
    const rows = sketchRows();
    const viewer = Object.assign(Object.create(app.Viewer.prototype), {
      ctx, modeManager, settingsPanel: panel, sceneObjects: rows,
    }) as ViewerType;
    const pen = new app.PenModeToggle(container);
    const service = new app.SketchToolbarService(
      container, viewer,
      { isPicking: false, isEditing: false, enter: vi.fn(), exit: vi.fn() } as any,
      { addGroup: () => container.appendChild(document.createElement('div')), setGroupVisible: () => {} } as unknown as Navbar,
    );
    cleanups.push(() => service.update([]), () => pen.dispose());
    const button = panel.stayingHost.querySelector<HTMLButtonElement>('[data-role="normal-view"]')!;
    const popup = container.querySelector<HTMLElement>('[data-ref="touch-chips"][aria-label="Picked dimension"]')!;
    const frame = () => app.runFrameHooks(ctx.renderer as any, camera);
    return {
      container, panel, viewer, service, modeManager, rows, button, popup, label, draw, straightened,
      open: () => service.update(rows),
      /** A render as the app takes it in: the viewer first. */
      render: (next: SceneObjectRender[]) => {
        (viewer as any).sceneObjects = next;
        service.update(next);
      },
      shown: () => button.style.display !== 'none',
      /** As of the next frame, the one the popup is placed in. */
      popupShown: () => {
        frame();
        return !popup.classList.contains('hidden');
      },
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

  it('has the button for a finger while it is open, the only circle there', () => {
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
    const { container, viewer, open, button, shown } = mount();
    use('pen');
    open();
    const pen = container.querySelector<HTMLElement>('[data-role="pen-mode"]')!;
    const penPlace = () => [pen.style.display, pen.parentElement!.style.cssText, pen.parentElement!.className];
    const before = penPlace();
    expect(before[0]).toBe('');
    // Nothing of the one's is laid out by the other's box.
    expect(pen.parentElement!.contains(button)).toBe(false);
    viewer.setSketchCameraLockEnabled(true);
    expect(shown()).toBe(false);
    expect(penPlace()).toEqual(before);
    viewer.setSketchCameraLockEnabled(false);
    expect(shown()).toBe(true);
    expect(penPlace()).toEqual(before);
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

  it('has "Edit" beside the dimension only while one is picked', () => {
    const { service, open, popup, popupShown, pickDimension } = mount();
    use('touch');
    open();
    expect(popupShown()).toBe(false);
    pickDimension();
    expect(popupShown()).toBe(true);
    expect([...popup.querySelectorAll<HTMLElement>('[data-chip]')].map(chip => chip.dataset.chip)).toEqual(['edit-value']);
    expect(popup.querySelector('[data-chip="edit-value"]')!.classList.contains('hidden')).toBe(false);
    expect(popup.textContent!.trim()).toBe('Edit');
    // The pick goes with the next one, of geometry or of nothing.
    (service as any).activeHoverSelectHandler.onSelectionChange();
    expect(popupShown()).toBe(false);
    // And a mouse double-clicks the label.
    pickDimension();
    use('mouse');
    expect(popupShown()).toBe(false);
  });

  it('never has it up beside an armed tool, whose chips are the only ones then', () => {
    const { container, service, open, popup, popupShown, pickDimension, arm } = mount();
    use('touch');
    open();
    const chipsUp = () => [...container.querySelectorAll('[data-ref="touch-chips"]')].filter(el => !el.classList.contains('hidden'));
    pickDimension();
    expect(popupShown()).toBe(true);
    expect(chipsUp()).toEqual([popup]);
    arm('line');
    expect(service.hasActiveDrawingTool).toBe(true);
    expect(popupShown()).toBe(false);
    expect(chipsUp()).toHaveLength(1);
    // Even where the picking came back under a tool that kept itself armed.
    (service as any).activateDragHandler();
    pickDimension();
    expect(popupShown()).toBe(false);
    expect(chipsUp()).toHaveLength(1);
    arm(null);
    expect(popupShown()).toBe(false);
    expect(chipsUp()).toEqual([]);
  });

  it('opens the value at the label, and has the popup back once that is closed', () => {
    const { service, open, popup, popupShown, pickDimension } = mount();
    const editor = (service as any).solvedDimensionEditor;
    const show = vi.spyOn(editor, 'show').mockImplementation(() => {});
    let typing = false;
    vi.spyOn(editor, 'isVisible', 'get').mockImplementation(() => typing);
    use('touch');
    open();
    pickDimension();
    expect(popupShown()).toBe(true);
    popup.querySelector<HTMLElement>('[data-chip="edit-value"]')!.click();
    // Not where the finger landed: (10, 10).
    expect(show).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: 'distance' }), 200, 200);
    typing = true;
    expect(popupShown()).toBe(false);
    typing = false;
    expect(popupShown()).toBe(true);
  });

  it('steps aside while a drag moves the label or the geometry', () => {
    const { service, open, popupShown, pickDimension } = mount();
    use('touch');
    open();
    pickDimension();
    const dragging = vi.spyOn((service as any).activeLabelDragHandler, 'isDragging', 'get').mockReturnValue(true);
    expect(popupShown()).toBe(false);
    dragging.mockReturnValue(false);
    expect(popupShown()).toBe(true);
    vi.spyOn((service as any).activeSolvedDragHandler, 'isResizing', 'get').mockReturnValue(true);
    expect(popupShown()).toBe(false);
  });

  it('follows the label of a sketch that is drawn anew without a render, as for another theme', () => {
    const { open, draw, popup, popupShown, pickDimension } = mount();
    use('touch');
    open();
    pickDimension();
    expect(popupShown()).toBe(true);
    const before = parseFloat(popup.style.top);
    draw().placement.dy = 50;
    expect(popupShown()).toBe(true);
    expect(parseFloat(popup.style.top)).toBe(before + 50);
  });

  it('keeps to the dimension through a render that renames and moves its statement, and lets go of one that is gone', () => {
    const { render, open, rows, label, popupShown, pickDimension } = mount();
    use('touch');
    open();
    pickDimension();
    expect(popupShown()).toBe(true);
    // The typed value became a parameter: a line more above, and the value of the dimension is another.
    const length = structuredClone(rows[2]) as any;
    length.id = 'length-2';
    length.sourceLocation.line += 1;
    length.object.value = length.object.spec.value = 45;
    label.objId = 'length-2';
    render([rows[0], rows[1], length]);
    expect(popupShown()).toBe(true);
    render([rows[0], rows[1]]);
    expect(popupShown()).toBe(false);
  });
});
