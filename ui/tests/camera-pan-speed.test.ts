// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import CameraControls from 'camera-controls';
import { truckSpeedFor } from '../src/scene/camera-controls-adapter';
import type { PointerKind } from '../src/input/pointer-kind';

// A two-finger pan ran the model at twice the fingers' travel in the
// orthographic view. camera-controls' `truckSpeed` defaults to 2 and its pan
// formula reads it per camera: 2 is 1:1 under a perspective camera and 2:1
// under an orthographic one. Fingers get the speed that tracks them; a mouse
// keeps the pan it has always had. Measured on a real CameraControls.

CameraControls.install({ THREE });

const W = 800;
const H = 600;
const TRAVEL = 100;

function element(): HTMLElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  el.getBoundingClientRect = () => ({
    left: 0, top: 0, right: W, bottom: H, width: W, height: H, x: 0, y: 0, toJSON: () => ({}),
  }) as DOMRect;
  return el;
}

function cameraOf(kind: 'orthographic' | 'perspective'): OrthographicCamera | PerspectiveCamera {
  return kind === 'orthographic'
    ? new OrthographicCamera(-W / 20, W / 20, H / 20, -H / 20, 0.1, 1000)
    : new PerspectiveCamera(50, W / H, 0.1, 1000);
}

/** Where the world origin (the orbit target) sits on screen, in px. */
function originOnScreen(camera: OrthographicCamera | PerspectiveCamera): { x: number; y: number } {
  camera.updateMatrixWorld(true);
  const p = new Vector3(0, 0, 0).project(camera);
  return { x: (p.x + 1) / 2 * W, y: (1 - p.y) / 2 * H };
}

function pointer(type: string, kind: PointerKind, pointerId: number, x: number, y: number, buttons: number): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerType: kind, pointerId, clientX: x, clientY: y, buttons,
    button: type === 'pointermove' ? -1 : (buttons === 2 ? 2 : 0),
  });
}

/** How far, in px, the model moves when a pan of `kind` travels TRAVEL px to the right. */
function panShift(kind: 'touch' | 'mouse', cameraKind: 'orthographic' | 'perspective'): number {
  const el = element();
  const camera = cameraOf(cameraKind);
  const cc = new CameraControls(camera, el);
  cc.setLookAt(0, 0, 60, 0, 0, 0, false);
  cc.update(0);
  const before = originOnScreen(camera);

  // What SceneContext does on every press on the canvas.
  const onDown = (e: PointerEvent): void => {
    cc.truckSpeed = truckSpeedFor(e.pointerType as PointerKind, cameraKind === 'orthographic');
  };
  el.addEventListener('pointerdown', onDown, true);

  if (kind === 'touch') {
    // Two fingers, 100 px apart, moving together: a pan with no pinch.
    el.dispatchEvent(pointer('pointerdown', 'touch', 1, 300, 300, 1));
    el.dispatchEvent(pointer('pointerdown', 'touch', 2, 400, 300, 1));
    for (let step = 1; step <= 10; step += 1) {
      const dx = TRAVEL * step / 10;
      document.dispatchEvent(pointer('pointermove', 'touch', 1, 300 + dx, 300, 1));
      cc.update(1);
      document.dispatchEvent(pointer('pointermove', 'touch', 2, 400 + dx, 300, 1));
      cc.update(1);
    }
    document.dispatchEvent(pointer('pointerup', 'touch', 1, 300 + TRAVEL, 300, 0));
    document.dispatchEvent(pointer('pointerup', 'touch', 2, 400 + TRAVEL, 300, 0));
  } else {
    // A right-button drag.
    el.dispatchEvent(pointer('pointerdown', 'mouse', 1, 300, 300, 2));
    for (let step = 1; step <= 10; step += 1) {
      document.dispatchEvent(pointer('pointermove', 'mouse', 1, 300 + TRAVEL * step / 10, 300, 2));
      cc.update(1);
    }
    document.dispatchEvent(pointer('pointerup', 'mouse', 1, 300 + TRAVEL, 300, 0));
  }
  // Let the damping rest.
  for (let i = 0; i < 20; i += 1) {
    cc.update(1);
  }
  const after = originOnScreen(camera);
  cc.dispose();
  el.remove();
  expect(Math.abs(after.y - before.y)).toBeLessThan(0.5);
  return after.x - before.x;
}

afterEach(() => {
  // The suite shares one window: leave it believing in a mouse.
  window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse' }));
});

describe('camera pan speed by pointer kind', () => {
  it('keeps the library default for a mouse, under either camera', () => {
    expect(new CameraControls(cameraOf('orthographic'), element()).truckSpeed).toBe(2);
    expect(truckSpeedFor('mouse', true)).toBe(2);
    expect(truckSpeedFor('mouse', false)).toBe(2);
  });

  it('gives a pen the fingers\' speed: it holds the model as they do', () => {
    expect(truckSpeedFor('pen', true)).toBe(1);
    expect(truckSpeedFor('pen', false)).toBe(2);
    expect(truckSpeedFor('touch', true)).toBe(1);
    expect(truckSpeedFor('touch', false)).toBe(2);
  });

  it('a two-finger pan moves the model as far as the fingers, under either camera', () => {
    // Within a few px: the fingers' events arrive one at a time, so their
    // spread wobbles by a step and the pinch half of the gesture zooms a
    // touch in and out along the way.
    expect(Math.abs(panShift('touch', 'orthographic') - TRAVEL)).toBeLessThan(3);
    expect(Math.abs(panShift('touch', 'perspective') - TRAVEL)).toBeLessThan(3);
  });

  it('a mouse right-drag pans as it always has: twice its travel in the orthographic view', () => {
    expect(panShift('mouse', 'orthographic')).toBeCloseTo(2 * TRAVEL, 0);
    expect(panShift('mouse', 'perspective')).toBeCloseTo(TRAVEL, 0);
  });
});
