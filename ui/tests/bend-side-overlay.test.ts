// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';

// The side a bend keeps, on the model: one arrow per line of the preview,
// at the line's middle, pointing to the side that stays. A click on an
// arrow is the overlay's — it keeps the other side, and is no pick of the
// wall under it; a click anywhere else goes through.

import { PerspectiveCamera, Scene, Vector2, Vector3 } from 'three';
import { BEND_ARROW_PX, BendSideOverlay, type BendLineFrame, type BendSideHost } from '../src/interactive/create-feature/bend-side-overlay';
import { pixelsToWorld } from '../src/meshes/screen-scale';
import type { Viewer } from '../src/viewer';

const W = 800;
const H = 600;

function makeRect(el: HTMLElement): void {
  el.getBoundingClientRect = () => ({
    left: 0, top: 0, right: W, bottom: H, width: W, height: H, x: 0, y: 0,
    toJSON: () => ({}),
  }) as DOMRect;
}

/** A line across a wall at x = 30, on its top face (z = 2), the larger side (+x) staying. */
const LINE: BendLineFrame = { middle: [30, 30, 2], fixed: [1, 0, 0], normal: [0, 0, 1], length: 60 };
/** A second line, along x through (70, 30), the side towards +y staying. */
const OTHER: BendLineFrame = { middle: [70, 30, 2], fixed: [0, 1, 0], normal: [0, 0, 1], length: 60 };

const mounted: BendSideOverlay[] = [];

afterEach(() => {
  for (const overlay of mounted.splice(0)) {
    overlay.dispose();
  }
  document.body.innerHTML = '';
});

function mount(frames: BendLineFrame[] = [LINE]) {
  const container = document.createElement('div');
  const canvas = document.createElement('canvas');
  container.appendChild(canvas);
  document.body.appendChild(container);
  makeRect(container);
  makeRect(canvas);

  const camera = new PerspectiveCamera(50, W / H, 0.1, 2000);
  camera.position.set(50, -90, 160);
  camera.lookAt(50, 30, 0);
  camera.updateMatrixWorld(true);
  const world = new Scene();
  const renderer = { domElement: canvas, getSize: (target: Vector2) => target.set(W, H) };
  const interceptors: (() => boolean)[] = [];
  let renders = 0;
  const viewer = {
    sceneContext: { scene: world, renderer, camera, requestRender: () => { renders++; } },
    addClickInterceptor: (fn: () => boolean) => {
      interceptors.push(fn);
      return () => { interceptors.splice(interceptors.indexOf(fn), 1); };
    },
  };
  const state = { frames, toggles: 0 };
  const host: BendSideHost = {
    getLineFrames: () => state.frames,
    toggleKeep: () => { state.toggles++; },
  };
  const overlay = new BendSideOverlay(viewer as unknown as Viewer, container, host);
  mounted.push(overlay);

  const toClient = (point: Vector3) => {
    const p = point.clone().project(camera);
    return { x: ((p.x + 1) / 2) * W, y: ((1 - p.y) / 2) * H };
  };
  /** A point `share` of the way along the arrow of `frame`, on screen. */
  const alongArrow = (frame: BendLineFrame, share: number) => {
    const at = new Vector3(...frame.middle);
    const length = pixelsToWorld(renderer as never, camera, at, BEND_ARROW_PX);
    return toClient(at.addScaledVector(new Vector3(...frame.fixed), length * share));
  };
  /** A click on the viewport at a point of the screen, as the viewer reports it to its interceptors: whether one took it. */
  const clickAt = ({ x, y }: { x: number; y: number }) => {
    canvas.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: x, clientY: y }));
    return interceptors.some(intercept => intercept());
  };
  return { overlay, world, state, interceptors, clickAt, alongArrow, toClient, renders: () => renders };
}

describe('BendSideOverlay', () => {
  it('draws one arrow per line, at its middle, pointing to the side that stays, over the model and kept out of picks', () => {
    const rig = mount([LINE, OTHER]);
    rig.overlay.refresh();
    expect(rig.overlay.drawnArrows()).toEqual([
      { at: [30, 30, 2], towards: [1, 0, 0] },
      { at: [70, 30, 2], towards: [0, 1, 0] },
    ]);
    expect(rig.world.children).toHaveLength(2);
    for (const group of rig.world.children) {
      expect(group.userData.isMetaShape).toBe(true);
      // The arrow's own axis (+y) turned onto the side that stays.
      const axis = new Vector3(0, 1, 0).applyQuaternion(group.quaternion);
      expect(axis.toArray().map(v => Math.round(v * 1e6) / 1e6)).toEqual(
        group.position.x === 30 ? [1, 0, 0] : [0, 1, 0]);
    }
    expect(rig.renders()).toBeGreaterThan(0);
  });

  it('takes a click on an arrow — its shaft or its head — and keeps the other side, letting every other click through', () => {
    const rig = mount();
    rig.overlay.refresh();
    expect(rig.clickAt(rig.alongArrow(LINE, 0.5))).toBe(true);
    expect(rig.state.toggles).toBe(1);
    expect(rig.clickAt(rig.alongArrow(LINE, 0.95))).toBe(true);
    expect(rig.state.toggles).toBe(2);
    // Behind the line, on the side that moves, and far off the arrow: the wall's.
    expect(rig.clickAt(rig.alongArrow(LINE, -1))).toBe(false);
    expect(rig.clickAt({ x: 5, y: 5 })).toBe(false);
    expect(rig.state.toggles).toBe(2);
  });

  it('finds the arrow under a point by its index', () => {
    const rig = mount([LINE, OTHER]);
    rig.overlay.refresh();
    const first = rig.alongArrow(LINE, 0.6);
    const second = rig.alongArrow(OTHER, 0.6);
    expect(rig.overlay.arrowAt(first.x, first.y)).toBe(0);
    expect(rig.overlay.arrowAt(second.x, second.y)).toBe(1);
    expect(rig.overlay.arrowAt(1, 1)).toBe(-1);
  });

  it('follows the preview: turned with the side that stays, gone with no preview, and a click then is no arrow\'s', () => {
    const rig = mount();
    rig.overlay.refresh();
    rig.state.frames = [{ ...LINE, fixed: [-1, 0, 0] }];
    rig.overlay.refresh();
    expect(rig.overlay.drawnArrows()).toEqual([{ at: [30, 30, 2], towards: [-1, 0, 0] }]);
    expect(rig.world.children).toHaveLength(1);

    rig.state.frames = [];
    rig.overlay.refresh();
    expect(rig.overlay.drawnArrows()).toEqual([]);
    expect(rig.world.children).toHaveLength(0);
    expect(rig.clickAt(rig.alongArrow(LINE, 0.5))).toBe(false);
    expect(rig.state.toggles).toBe(0);
  });

  it('takes everything off the model on clear, and lets go of the viewer on dispose', () => {
    const rig = mount();
    rig.overlay.refresh();
    rig.overlay.clear();
    expect(rig.world.children).toHaveLength(0);
    rig.overlay.refresh();
    rig.overlay.dispose();
    mounted.splice(0);
    expect(rig.world.children).toHaveLength(0);
    expect(rig.interceptors).toHaveLength(0);
  });
});
