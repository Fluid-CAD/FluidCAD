// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  Group,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Vector2,
  type WebGLRenderer,
} from 'three';
import { AssemblyController } from '../src/scene/assembly-controller';
import { forgetPenHover, onPointerHoverChange, pointerCanHover } from '../src/input/pointer-hover';
import type { PointerKind } from '../src/input/pointer-kind';
import { SceneLook } from '../src/scene/theme-colors';
import { viewerSettings } from '../src/scene/viewer-settings';
import type { SceneObjectRender, SerializedAssembly } from '../src/types';

// The mate dialog's edit mode shows a part's connectors when the cursor is
// over the part. A finger is never over anything before it presses, and
// neither is a pen that does not report hover: for them the dialog shows
// every connector, as its create mode does, or there is nothing to tap.

const W = 800;
const H = 600;

function pointer(type: string, kind: PointerKind, init: PointerEventInit = {}): PointerEvent {
  return new PointerEvent(type, { bubbles: true, pointerType: kind, pointerId: 1, ...init });
}

/** What the window sees of a pointer of `kind` going down. */
function press(kind: PointerKind): void {
  document.body.dispatchEvent(pointer('pointerdown', kind, { buttons: 1 }));
}

/** A pen moving above the glass: the only proof there is that it hovers. */
function penHover(): void {
  document.body.dispatchEvent(pointer('pointermove', 'pen', { buttons: 0 }));
}

/** A ConnectorMesh stand-in: outer flagged group + inner gizmo at the frame origin. */
function fakeConnectorMesh(connectorId: string): Group {
  const mesh = new Group();
  mesh.userData.isMetaShape = true;
  mesh.userData.isConnector = true;
  mesh.userData.connectorId = connectorId;
  mesh.add(new Group());
  mesh.visible = false;
  return mesh;
}

const canvases: HTMLElement[] = [];

/** Two instances of one part, each with its copy of the part's connector. */
function makeRig() {
  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  canvases.push(canvas);
  canvas.getBoundingClientRect = () => ({
    left: 0, top: 0, right: W, bottom: H, width: W, height: H, x: 0, y: 0,
    toJSON: () => ({}),
  }) as DOMRect;
  const renderer = { domElement: canvas } as unknown as WebGLRenderer;
  const camera = new PerspectiveCamera(50, W / H, 0.1, 1000);
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);

  const scene = new Scene();
  let renders = 0;
  const controller = new AssemblyController(
    renderer,
    camera,
    () => { renders += 1; },
    (ndcX, ndcY) => {
      const raycaster = new Raycaster();
      raycaster.setFromCamera(new Vector2(ndcX, ndcY), camera);
      return raycaster;
    },
  );
  scene.add(controller.getContainer());

  const partTemplate: SceneObjectRender = {
    id: 'p1', type: 'part', visible: false, sceneShapes: [], ownShapes: [],
  };
  const instance = (instanceId: string, x: number) => ({
    instanceId, partId: 'p1', partName: 'p1',
    position: { x, y: 0, z: 0 },
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    grounded: false, name: instanceId,
  });
  const assembly: SerializedAssembly = { instances: [instance('i1', 0), instance('i2', 4)], mates: [] };
  controller.update([partTemplate], assembly);
  const first = fakeConnectorMesh('c1');
  const second = fakeConnectorMesh('c1');
  controller.getInstanceGroup('i1')!.add(first);
  controller.getInstanceGroup('i2')!.add(second);
  scene.updateMatrixWorld(true);

  return { controller, first, second, renders: () => renders };
}

beforeEach(() => {
  forgetPenHover();
  press('mouse');
});

// The suite shares one window and one copy of the trackers: leave them
// believing in a mouse, and in a pen nobody has seen hover.
afterEach(() => {
  for (const canvas of canvases.splice(0)) canvas.remove();
  forgetPenHover();
  press('mouse');
});

describe('whether the pointer in use hovers', () => {
  it('a mouse does, a finger does not, a pen only once it has been seen to', () => {
    expect(pointerCanHover()).toBe(true);
    press('touch');
    expect(pointerCanHover()).toBe(false);
    press('mouse');
    expect(pointerCanHover()).toBe(true);

    // A pen that has only ever touched the glass is a finger to this.
    press('pen');
    expect(pointerCanHover()).toBe(false);
    document.body.dispatchEvent(pointer('pointermove', 'pen', { buttons: 1 }));
    expect(pointerCanHover()).toBe(false);

    penHover();
    expect(pointerCanHover()).toBe(true);
    // Seen once, it holds: pressing does not take it back.
    press('pen');
    expect(pointerCanHover()).toBe(true);
    press('touch');
    expect(pointerCanHover()).toBe(false);
    press('pen');
    expect(pointerCanHover()).toBe(true);
  });

  it('tells its listeners when the answer changes, and only then', () => {
    const seen: boolean[] = [];
    const off = onPointerHoverChange(canHover => seen.push(canHover));
    press('touch');
    press('touch');
    press('pen');
    penHover();
    penHover();
    press('mouse');
    off();
    press('touch');
    expect(seen).toEqual([false, true]);
  });
});

describe('connector reveal for a pointer that cannot hover', () => {
  it('a mouse keeps the hover reveal exactly', () => {
    const { controller, first, second } = makeRig();
    controller.setMatePicking(true, false, true);
    expect([first.visible, second.visible]).toEqual([false, false]);
    controller.setHoveredInstance('i1');
    expect([first.visible, second.visible]).toEqual([true, false]);
    controller.setHoveredInstance(null);
    expect([first.visible, second.visible]).toEqual([false, false]);
  });

  it('a finger gets every connector, from its first touch, and the mouse takes the hover reveal back', () => {
    const { controller, first, second, renders } = makeRig();
    // Armed under the mouse: nothing shows yet.
    controller.setMatePicking(true, false, true);
    expect([first.visible, second.visible]).toEqual([false, false]);

    const before = renders();
    press('touch');
    expect([first.visible, second.visible]).toEqual([true, true]);
    expect(renders()).toBeGreaterThan(before);

    // Back on the mouse: revealed by hover again, and nothing is hovered.
    document.body.dispatchEvent(pointer('pointermove', 'mouse', { buttons: 0 }));
    expect([first.visible, second.visible]).toEqual([false, false]);
  });

  it('arming under a finger reveals at once, and disarming hides everything', () => {
    const { controller, first, second } = makeRig();
    press('touch');
    controller.setMatePicking(true, false, true);
    expect([first.visible, second.visible]).toEqual([true, true]);
    controller.setMatePicking(false);
    expect([first.visible, second.visible]).toEqual([false, false]);
  });

  it('a pen counts as a finger until it is seen above the glass', () => {
    const { controller, first, second } = makeRig();
    controller.setMatePicking(true, false, true);
    press('pen');
    expect([first.visible, second.visible]).toEqual([true, true]);
    penHover();
    expect([first.visible, second.visible]).toEqual([false, false]);
    controller.setHoveredInstance('i2');
    expect([first.visible, second.visible]).toEqual([false, true]);
  });

  it('leaves the dialogs that did not ask alone: their reveal stays a hover\'s for a finger too', () => {
    const { controller, first, second } = makeRig();
    // The relation and connector-copy dialogs arm this way: for them a
    // part's connectors are a hint, or not pickable at all.
    controller.setMatePicking(true, false);
    press('touch');
    expect([first.visible, second.visible]).toEqual([false, false]);
  });

  it('a disposed controller no longer follows the pointer, and hears no press on the canvas', () => {
    const { controller, first, second, renders } = makeRig();
    controller.setMatePicking(true, false, true);
    press('touch');
    expect([first.visible, second.visible]).toEqual([true, true]);

    const canvas = canvases[canvases.length - 1];
    const removed: string[] = [];
    const remove = canvas.removeEventListener.bind(canvas);
    canvas.removeEventListener = ((type: string, ...rest: unknown[]) => {
      removed.push(type);
      (remove as (...args: unknown[]) => void)(type, ...rest);
    }) as typeof canvas.removeEventListener;

    // Live, it follows the view settings and the theme as well.
    let before = renders();
    viewerSettings.update({});
    expect(renders()).toBeGreaterThan(before);
    let group = controller.getInstanceGroup('i1');
    SceneLook.during('light', () => {});
    expect(controller.getInstanceGroup('i1')).not.toBe(group);

    controller.dispose();
    expect(removed).toContain('pointerdown');
    // The mouse would have hidden them again, and asked for a frame.
    before = renders();
    document.body.dispatchEvent(pointer('pointermove', 'mouse', { buttons: 0 }));
    expect([first.visible, second.visible]).toEqual([true, true]);
    expect(renders()).toBe(before);
    press('touch');
    expect(renders()).toBe(before);
    // Nor the settings, nor the theme.
    viewerSettings.update({});
    expect(renders()).toBe(before);
    group = controller.getInstanceGroup('i1');
    SceneLook.during('light', () => {});
    expect(controller.getInstanceGroup('i1')).toBe(group);
    expect(renders()).toBe(before);
    // Disposing twice is harmless.
    expect(() => controller.dispose()).not.toThrow();
  });

  it('a disposed controller leaves nothing subscribed: the listeners it took out are all handed back', () => {
    // Counted on the pointer-hover module, whose listeners a viewer that was
    // thrown away used to stay in for the life of the page.
    let heard = 0;
    const off = onPointerHoverChange(() => { heard += 1; });
    const rigs = [makeRig(), makeRig(), makeRig()];
    for (const { controller } of rigs) {
      controller.setMatePicking(true, false, true);
    }
    const live = rigs.reduce((sum, rig) => sum + rig.renders(), 0);
    press('touch');
    // Each live controller asked for a frame at the change.
    const afterTouch = rigs.reduce((sum, rig) => sum + rig.renders(), 0);
    expect(afterTouch - live).toBe(3);
    for (const { controller } of rigs) {
      controller.dispose();
    }
    press('mouse');
    expect(rigs.reduce((sum, rig) => sum + rig.renders(), 0)).toBe(afterTouch);
    expect(heard).toBe(2);
    off();
  });

  it('re-arming with the stand-in asked for takes effect without disarming', () => {
    const { controller, first, second } = makeRig();
    press('touch');
    controller.setMatePicking(true, false);
    expect([first.visible, second.visible]).toEqual([false, false]);
    controller.setMatePicking(true, false, true);
    expect([first.visible, second.visible]).toEqual([true, true]);
  });
});
