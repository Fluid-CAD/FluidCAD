// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BoxGeometry,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
  Vector3,
} from 'three';
import { captureScreenshot, ScreenshotCameraPose, ScreenshotPng, ScreenshotSphereFit } from '../src/screenshot';
import { orientCameraForView } from '../src/screenshot-view';
import type { SceneContext } from '../src/scene/scene-context';

// A screenshot is drawn from the live scene with the live camera posed for
// the shot (WP 5.11a: a panel takes pictures of the model on screen without
// moving what the user sees). Whatever the capture did to the camera, the
// helpers and the background, the user's view must be as it was the moment
// it ends, however it ends, and camera-controls must not have been told
// anything: a transition in flight (the fit after a render) carries on
// rather than jumping to its end.

/** Everything of a camera the viewport draws with, as numbers to compare. */
function stateOf(camera: OrthographicCamera | PerspectiveCamera): unknown {
  return {
    position: camera.position.toArray(),
    quaternion: camera.quaternion.toArray(),
    up: camera.up.toArray(),
    zoom: camera.zoom,
    projection: camera.projectionMatrix.toArray(),
    world: camera.matrixWorld.toArray(),
    frustum: camera instanceof OrthographicCamera
      ? [camera.left, camera.right, camera.top, camera.bottom, camera.near, camera.far]
      : [camera.aspect, camera.near, camera.far],
  };
}

/** A camera looking at the origin the way a user left it: from front-right, zoomed in, a little off square. */
function userCamera(kind: 'orthographic' | 'perspective'): OrthographicCamera | PerspectiveCamera {
  const camera = kind === 'orthographic' ? new OrthographicCamera(-150, 150, 100, -100, 0.1, 5000) : new PerspectiveCamera(45, 1.5, 0.5, 4000);
  camera.up.set(0, 0, 1);
  camera.position.set(120, -200, 80);
  camera.lookAt(10, 0, 5);
  camera.zoom = 1.7;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return camera;
}

/** What the capture read of camera-controls, and anything else it asked of them. */
let controlCalls: string[];

/**
 * The live scene a capture draws: a part, the grid and the axes, the theme's
 * background; and camera-controls in the middle of a transition, on its way
 * to an end the camera has not reached.
 */
function liveScene(camera: OrthographicCamera | PerspectiveCamera): { context: SceneContext; grid: Object3D; axes: Object3D; background: Color } {
  const scene = new Scene();
  const background = new Color('#1e1e1e');
  scene.background = background;
  const grid = new Object3D();
  grid.name = 'grid';
  const axes = new Object3D();
  axes.name = 'defaultAxesHelper';
  scene.add(grid, axes);
  const part = new Group();
  part.name = 'compiledMesh';
  part.add(new Mesh(new BoxGeometry(40, 20, 10), new MeshBasicMaterial()));
  scene.add(part);
  const end = new Vector3(0, -400, 150);
  const target = new Vector3(0, 0, 0);
  const controls = new Proxy({}, {
    get: (_object, name) => {
      controlCalls.push(String(name));
      if (name === 'getPosition') {
        return (out: Vector3) => out.copy(end);
      }
      if (name === 'getTarget') {
        return (out: Vector3) => out.copy(target);
      }
      return () => undefined;
    },
  });
  const context = { scene, camera, cameraControls: controls, requestRender: vi.fn() } as unknown as SceneContext;
  return { context, grid, axes, background };
}

beforeEach(() => {
  controlCalls = [];
  // jsdom has no WebGL: the capture's own renderer cannot start, as a
  // browser refuses one past its limit of contexts. Quietly here.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a screenshot leaves the user\'s view as it was', () => {
  for (const kind of ['orthographic', 'perspective'] as const) {
    it(`puts the ${kind} camera, the grid, the axes and the background back however the capture ends, and tells camera-controls nothing`, () => {
      const camera = userCamera(kind);
      const { context, grid, axes, background } = liveScene(camera);
      axes.visible = false;
      const before = stateOf(camera);
      // A named view, another aspect, no grid, a transparent background: everything a capture changes.
      expect(() => captureScreenshot(context, {
        width: 400,
        height: 100,
        view: { kind: 'named', name: 'iso-ftr' },
        showGrid: false,
        showAxes: true,
        transparent: true,
      })).toThrow('Error creating WebGL context.');
      expect(stateOf(camera)).toEqual(before);
      expect(grid.visible).toBe(true);
      expect(axes.visible).toBe(false);
      expect(context.scene.background).toBe(background);
      // Read where the controls are going; never moved, never resynced: a transition in flight is not cut short.
      expect([...new Set(controlCalls)].sort()).toEqual(['getPosition', 'getTarget']);
      expect(context.requestRender).toHaveBeenCalled();
    });
  }

  it('fitted to the model from the user\'s side, the camera is put back too', () => {
    const camera = userCamera('orthographic');
    const { context } = liveScene(camera);
    const before = stateOf(camera);
    expect(() => captureScreenshot(context, { width: 64, height: 64, fitToModel: true })).toThrow();
    expect(stateOf(camera)).toEqual(before);
  });
});

describe('ScreenshotCameraPose', () => {
  for (const kind of ['orthographic', 'perspective'] as const) {
    it(`puts the ${kind} camera back exactly after it was posed and drawn for a shot`, () => {
      const camera = userCamera(kind);
      const before = stateOf(camera);
      const pose = ScreenshotCameraPose.save(camera);
      // What a capture does: another frustum or aspect and clip range, a view from elsewhere, another zoom, and a render that updates the world matrix.
      if (camera instanceof OrthographicCamera) {
        camera.left = -400;
        camera.right = 400;
        camera.near = 1;
      } else {
        camera.aspect = 4;
        camera.near = 0.01;
        camera.far = 100000;
      }
      orientCameraForView(camera, new Vector3(300, 300, 300), new Vector3(0, 0, 0));
      camera.zoom = 0.2;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);
      expect(stateOf(camera)).not.toEqual(before);
      pose.restore();
      expect(stateOf(camera)).toEqual(before);
    });
  }
});

describe('ScreenshotSphereFit', () => {
  /** Points spread evenly over the sphere a fit frames. */
  function sphereOf(center: Vector3, diameter: number): Vector3[] {
    const points: Vector3[] = [];
    const count = 4000;
    for (let at = 0; at < count; at++) {
      const z = 1 - (2 * at + 1) / count;
      const ring = Math.sqrt(1 - z * z);
      const turn = at * Math.PI * (3 - Math.sqrt(5));
      points.push(new Vector3(Math.cos(turn) * ring, Math.sin(turn) * ring, z).multiplyScalar(diameter / 2).add(center));
    }
    return points;
  }

  /** How far the sphere reaches on each axis of the picture, the frame's edge being 1, and in depth. */
  function reachOf(camera: OrthographicCamera | PerspectiveCamera, center: Vector3, diameter: number): { x: number; y: number; depth: number } {
    camera.updateMatrixWorld(true);
    const reach = { x: 0, y: 0, depth: 0 };
    for (const point of sphereOf(center, diameter)) {
      point.project(camera);
      reach.x = Math.max(reach.x, Math.abs(point.x));
      reach.y = Math.max(reach.y, Math.abs(point.y));
      reach.depth = Math.max(reach.depth, Math.abs(point.z));
    }
    return reach;
  }

  /** A capture's camera before the fit: the user's direction, the picture's proportions, looking at the model from the fixed stand-off. */
  function shotCamera(kind: 'orthographic' | 'perspective', aspect: number, center: Vector3): OrthographicCamera | PerspectiveCamera {
    const camera = userCamera(kind);
    camera.zoom = 1;
    if (camera instanceof OrthographicCamera) {
      camera.left = -aspect * 100;
      camera.right = aspect * 100;
    } else {
      camera.aspect = aspect;
    }
    const direction = camera.getWorldDirection(new Vector3());
    camera.position.copy(center).addScaledVector(direction, -1000);
    camera.lookAt(center);
    camera.updateProjectionMatrix();
    return camera;
  }

  const center = new Vector3(30, -12, 8);

  // A perspective camera left at the stand-off drew a 20 m model cut off by the frame and a 5 mm one as a speck.
  for (const diameter of [5, 120, 20000]) {
    for (const aspect of [0.5, 1, 2.5]) {
      for (const kind of ['orthographic', 'perspective'] as const) {
        it(`a ${kind} camera frames a sphere ${diameter} across in a picture ${aspect} wide to its narrower side`, () => {
          const camera = shotCamera(kind, aspect, center);
          const direction = camera.getWorldDirection(new Vector3());
          ScreenshotSphereFit.apply(camera, center, diameter);
          const reach = reachOf(camera, center, diameter);
          // Whole in the picture, in depth too, and touching the frame on the narrower side.
          expect(Math.max(reach.x, reach.y)).toBeLessThanOrEqual(1 + 1e-6);
          expect(Math.max(reach.x, reach.y)).toBeGreaterThan(0.98);
          expect(reach.depth).toBeLessThan(1);
          // Still seen from the user's side, the centre in the middle of the picture.
          expect(camera.getWorldDirection(new Vector3()).distanceTo(direction)).toBeLessThan(1e-9);
          const middle = center.clone().project(camera);
          expect(Math.hypot(middle.x, middle.y)).toBeLessThan(1e-9);
        });
      }
    }
  }

  it('a perspective camera that is zoomed stands further back for it', () => {
    const camera = shotCamera('perspective', 1, center) as PerspectiveCamera;
    camera.zoom = 2;
    camera.updateProjectionMatrix();
    ScreenshotSphereFit.apply(camera, center, 120);
    const reach = reachOf(camera, center, 120);
    expect(Math.max(reach.x, reach.y)).toBeLessThanOrEqual(1 + 1e-6);
    expect(Math.max(reach.x, reach.y)).toBeGreaterThan(0.98);
  });

  it('leaves the camera where it is when there is nothing with extent to frame', () => {
    const camera = shotCamera('perspective', 1, center);
    const before = stateOf(camera);
    ScreenshotSphereFit.apply(camera, center, 0);
    expect(stateOf(camera)).toEqual(before);
  });
});

describe('ScreenshotPng', () => {
  it('writes a PNG\'s bytes as a data URL, whole, however long', async () => {
    expect(await ScreenshotPng.dataUrlOf(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' })))
      .toBe('data:image/png;base64,iVBORw==');
    const bytes = new Uint8Array(100_003).map((_, at) => (at * 7919) % 256);
    const url = await ScreenshotPng.dataUrlOf(new Blob([bytes]));
    expect(url.startsWith(ScreenshotPng.DATA_URL_PREFIX)).toBe(true);
    const back = Uint8Array.from(atob(url.slice(ScreenshotPng.DATA_URL_PREFIX.length)), char => char.charCodeAt(0));
    expect(back).toEqual(bytes);
  });
});
