// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrthographicCamera, Vector3, type Object3D, type WebGLRenderer } from 'three';
import { ViewportGizmo } from 'three-viewport-gizmo';
import { forgetViewSphereWarning, guardViewSphere } from '../src/scene/view-sphere-guard';

// The view sphere ends a press only on `pointerup`: a press the browser
// cancels, or one that neither drags nor lands on an axis, left the camera
// controls switched off (and the render loop running) — and after a cancel
// the library's drag listener was still on the document, so the next pointer
// to move anywhere went on turning the view. Checked on the real library:
// the guard leans on how it wires its listeners.

const SIZE = 80;

/** jsdom has no 2D canvas; the sphere only draws its axis labels with one. */
function withFake2dContext<T>(fn: () => T): T {
  const proto = HTMLCanvasElement.prototype as unknown as { getContext: unknown };
  const original = proto.getContext;
  proto.getContext = () => new Proxy({}, {
    get: (_target, key) => (key === 'measureText' ? () => ({ width: 10 }) : () => {}),
    set: () => true,
  });
  try {
    return fn();
  } finally {
    proto.getContext = original;
  }
}

function sphere(opts: { guarded: boolean }) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const canvas = document.createElement('canvas');
  container.appendChild(canvas);
  const renderer = {
    domElement: canvas,
    getViewport: (v: unknown) => v,
    getScissor: (v: unknown) => v,
    getScissorTest: () => false,
  } as unknown as WebGLRenderer;
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  camera.position.set(5, 5, 5);
  camera.lookAt(0, 0, 0);

  const gizmo = withFake2dContext(() => new ViewportGizmo(camera, renderer, { container, size: SIZE, type: 'sphere' }));
  // What SceneContext attaches: `start` switches the controls off, `end` on.
  const controls = { enabled: true, target: new Vector3(), update() {}, addEventListener() {}, removeEventListener() {} };
  gizmo.attachControls(controls as never);
  const element = (gizmo as unknown as { _domElement: HTMLElement })._domElement;
  // jsdom lays nothing out: give the sphere its 80 px square. Nothing draws
  // it either, and it is the first draw that places the sphere's own camera.
  (gizmo as unknown as { _domRect: unknown })._domRect = { left: 0, top: 0, width: SIZE, height: SIZE };
  (gizmo as unknown as { _camera: OrthographicCamera })._camera.updateMatrixWorld(true);
  gizmo.updateMatrixWorld(true);
  if (opts.guarded) {
    guardViewSphere(gizmo);
  }

  const events: string[] = [];
  gizmo.addEventListener('start', () => events.push('start'));
  gizmo.addEventListener('end', () => events.push('end'));

  const at = (type: string, x: number, y: number, pointerId = 1) =>
    new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId, pointerType: 'touch' });
  return {
    gizmo, controls, camera, element, events,
    down: (x: number, y: number, pointerId = 1) => element.dispatchEvent(at('pointerdown', x, y, pointerId)),
    // A touch is captured by the element it landed on: its later events
    // target the sphere and bubble to the document from there.
    move: (x: number, y: number, pointerId = 1) => element.dispatchEvent(at('pointermove', x, y, pointerId)),
    up: (x: number, y: number, pointerId = 1) => element.dispatchEvent(at('pointerup', x, y, pointerId)),
    cancel: (pointerId = 1) => element.dispatchEvent(at('pointercancel', 0, 0, pointerId)),
    /** Some pointer moving somewhere else on the page. */
    moveElsewhere: (x: number, y: number) => document.body.dispatchEvent(at('pointermove', x, y, 9)),
    dragging: () => (gizmo as unknown as { _dragging: boolean })._dragging,
    /** Where the axis label nearest the viewer sits on the sphere, in px. */
    nearestAxis: (): [number, number] => {
      const internals = gizmo as unknown as { _intersections: Object3D[]; _camera: OrthographicCamera };
      const spots = internals._intersections
        .filter(axis => axis.visible)
        .map(axis => axis.getWorldPosition(new Vector3()).project(internals._camera));
      const front = spots.reduce((a, b) => (b.z < a.z ? b : a));
      return [(front.x + 1) / 2 * SIZE, (1 - front.y) / 2 * SIZE];
    },
  };
}

/** A spot on the sphere between its axis labels: a press there hits none. */
const BLANK = [12, 40] as const;

afterEach(() => {
  document.body.innerHTML = '';
  // The suite shares one window, and these presses were a finger's: leave
  // it believing in a mouse.
  window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse' }));
});

describe('view sphere guard', () => {
  it('unguarded, a cancelled drag keeps the controls off and keeps turning the view', () => {
    const s = sphere({ guarded: false });
    s.down(40, 40);
    s.move(70, 40);
    s.cancel();
    expect(s.controls.enabled).toBe(false);
    const pose = s.camera.position.clone();
    s.moveElsewhere(10, 10);
    expect(pose.distanceTo(s.camera.position)).toBeGreaterThan(1);
    // (Clean up the listeners this left on the shared document.)
    s.up(10, 10);
  });

  it('forbids the browser from panning or zooming from the sphere', () => {
    const s = sphere({ guarded: true });
    expect(s.element.style.touchAction).toBe('none');
  });

  it('a drag still ends on release, once', () => {
    const s = sphere({ guarded: true });
    s.down(40, 40);
    expect(s.controls.enabled).toBe(false);
    s.move(70, 40);
    expect(s.dragging()).toBe(true);
    s.up(70, 40);
    expect(s.events).toEqual(['start', 'end']);
    expect(s.controls.enabled).toBe(true);
    expect(s.dragging()).toBe(false);
  });

  it('a cancelled drag ends like a released one, and no later move turns the view', () => {
    const s = sphere({ guarded: true });
    s.down(40, 40);
    s.move(70, 40);
    s.cancel();
    expect(s.events).toEqual(['start', 'end']);
    expect(s.controls.enabled).toBe(true);
    expect(s.dragging()).toBe(false);

    const pose = s.camera.position.clone();
    s.moveElsewhere(10, 10);
    s.moveElsewhere(60, 70);
    expect(pose.distanceTo(s.camera.position)).toBe(0);
    expect(s.dragging()).toBe(false);
    // The next release anywhere finds nothing left to end.
    s.up(60, 70, 9);
    expect(s.events).toEqual(['start', 'end']);
  });

  it('a press cancelled before it became a drag hands the camera back without clicking an axis', () => {
    const s = sphere({ guarded: true });
    const pose = s.camera.position.clone();
    // On an axis label: released here, the press would turn the view to it.
    const [x, y] = s.nearestAxis();
    s.down(x, y);
    s.cancel();
    expect(s.events).toEqual(['start', 'end']);
    expect(s.controls.enabled).toBe(true);
    expect(s.gizmo.animating).toBe(false);
    s.moveElsewhere(10, 10);
    s.up(10, 10, 9);
    expect(s.gizmo.animating).toBe(false);
    expect(pose.distanceTo(s.camera.position)).toBe(0);
  });

  it('ignores the cancel of some other pointer', () => {
    const s = sphere({ guarded: true });
    s.down(40, 40, 1);
    s.move(70, 40, 1);
    s.cancel(2);
    expect(s.dragging()).toBe(true);
    expect(s.controls.enabled).toBe(false);
    s.up(70, 40, 1);
    expect(s.events).toEqual(['start', 'end']);
  });

  it('a tap beside the axes hands the camera back', () => {
    const unguarded = sphere({ guarded: false });
    unguarded.down(...BLANK);
    unguarded.up(...BLANK);
    // The library's own behaviour: nothing ends this press.
    expect(unguarded.events).toEqual(['start']);
    expect(unguarded.controls.enabled).toBe(false);

    const s = sphere({ guarded: true });
    s.down(...BLANK);
    s.up(...BLANK);
    expect(s.events).toEqual(['start', 'end']);
    expect(s.controls.enabled).toBe(true);
  });

  it('a tap on an axis still animates to it and ends when it arrives', () => {
    const s = sphere({ guarded: true });
    const [x, y] = s.nearestAxis();
    s.down(x, y);
    s.up(x, y);
    expect(s.gizmo.animating).toBe(true);
    // The press's start, then the animation's; its `end` comes from the
    // library when the turn completes — the guard adds none.
    expect(s.events).toEqual(['start', 'start']);
    expect(s.controls.enabled).toBe(false);
  });

  it('leaves the document able to add listeners as before', () => {
    const s = sphere({ guarded: true });
    s.down(40, 40);
    s.up(40, 40);
    expect(Object.prototype.hasOwnProperty.call(document, 'addEventListener')).toBe(false);
  });
});

// The guard leans on two private members of the library. A version of it
// that renamed either would leave the sphere unguarded with nothing to show
// for it: the guard says so, once, and the sphere goes on working.
describe('view sphere guard on a library it does not know', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    forgetViewSphereWarning();
  });

  it('says nothing when the library is wired as expected', () => {
    forgetViewSphereWarning();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    sphere({ guarded: true });
    expect(warn).not.toHaveBeenCalled();
  });

  it('warns once that the sphere is unguarded, does not throw, and leaves the sphere as the library made it', () => {
    forgetViewSphereWarning();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    // No element where the guard looks for it.
    const renamed = sphere({ guarded: false });
    const internals = renamed.gizmo as unknown as { _domElement?: HTMLElement };
    const element = internals._domElement!;
    internals._domElement = undefined;
    expect(() => guardViewSphere(renamed.gizmo)).not.toThrow();
    internals._domElement = element;
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('guardViewSphere');
    expect(String(warn.mock.calls[0][0])).toContain('_domElement');
    expect(element.style.touchAction).not.toBe('none');

    // An element whose press is not wired through `onpointerdown`.
    const rewired = sphere({ guarded: false });
    const libraryDown = rewired.element.onpointerdown;
    rewired.element.onpointerdown = null;
    expect(() => guardViewSphere(rewired.gizmo)).not.toThrow();
    rewired.element.onpointerdown = libraryDown;
    // Once a page, however many spheres there are.
    expect(warn).toHaveBeenCalledTimes(1);

    // The library's own press still works: a drag turns the view and ends on release.
    const pose = rewired.camera.position.clone();
    rewired.down(40, 40);
    rewired.move(70, 40);
    expect(pose.distanceTo(rewired.camera.position)).toBeGreaterThan(0);
    rewired.up(70, 40);
    expect(rewired.events).toEqual(['start', 'end']);
  });

  it('names the missing press handler when that is what is missing', () => {
    forgetViewSphereWarning();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const rewired = sphere({ guarded: false });
    const libraryDown = rewired.element.onpointerdown;
    rewired.element.onpointerdown = null;
    guardViewSphere(rewired.gizmo);
    rewired.element.onpointerdown = libraryDown;
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('onpointerdown');
  });
});
