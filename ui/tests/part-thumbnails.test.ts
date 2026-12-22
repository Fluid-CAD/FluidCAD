// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { BoxGeometry, Object3D, Vector3, type PerspectiveCamera, type WebGLRenderer } from 'three';
import type { SceneObjectRender } from '../src/types';

// The Insert dialog's thumbnail renderer, with the options a workspace's picture
// of an off-screen build asks for (docs/offscreen-models-plan.md, WP 5.11b.3
// step 2): a width and height per call, and a named view.
//
// The suite cannot draw: jsdom has no WebGL (`getContext` answers null
// without the `canvas` package, and `WebGLRenderer` throws "Error creating
// WebGL context."). So the shared GL renderer is a stand-in here (given
// through `createRenderer`; `three` itself cannot be mocked in a suite run
// without isolation) that records the size it is set to and the camera each
// picture is drawn through, and the model is one box. What is checked is
// what decides the pixels: the canvas size, the camera's aspect, where it
// stands and which way is up. Pixels are checked in a browser. Nothing else
// is faked: the rows are built by the ordinary mesh factory (no module can
// be mocked under the suite's shared module cache once another file loaded
// the renderer).

/** Each picture: its camera, and the meshes it drew, by the instance each sits in and how opaque it is drawn. */
const drawn: { aspect: number; position: Vector3; up: Vector3; forward: Vector3; meshes: { instance: string | null; opacity: number }[] }[] = [];
const sizes: [number, number][] = [];
let made = 0;

/**
 * Whatever the stand-in is asked that it does not define: a function that
 * does nothing and answers itself, so the GL calls of the environment the
 * pictures shade against (`environmentFor`, a PMREM generator) run through.
 */
const NOTHING: any = new Proxy(function nothing() {}, {
  get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : NOTHING),
  apply: () => NOTHING,
  set: () => true,
});

/** The shared GL renderer's stand-in: it records the size it is set to and the camera each picture is drawn through. */
class FakeWebGLRenderer {
  domElement = { toDataURL: () => 'data:image/png;base64,FAKE' };
  toneMapping = 0;
  outputColorSpace = '';
  autoClear = true;
  constructor() {
    made += 1;
  }
  setSize(width: number, height: number) {
    sizes.push([width, height]);
  }
  setPixelRatio() {}
  getRenderTarget() {
    return null;
  }
  render(scene: Object3D, camera: PerspectiveCamera) {
    // The environment's own passes draw through cameras of their own; a picture's is the 35° one.
    if ((camera as { isPerspectiveCamera?: boolean }).isPerspectiveCamera && camera.fov === 35) {
      const forward = new Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      drawn.push({ aspect: camera.aspect, position: camera.position.clone(), up: camera.up.clone(), forward, meshes: meshesDrawn(scene) });
    }
  }
  dispose() {}
}

/** The meshes `scene` draws (visible, with every parent): the instance each sits in, and its material's opacity. */
function meshesDrawn(scene: Object3D): { instance: string | null; opacity: number }[] {
  const meshes: { instance: string | null; opacity: number }[] = [];
  const walk = (node: Object3D, instance: string | null): void => {
    if (!node.visible) {
      return;
    }
    const inside = typeof node.userData.instanceId === 'string' ? node.userData.instanceId : instance;
    const mesh = node as Object3D & { isMesh?: boolean; material?: { opacity: number; transparent: boolean } };
    if (mesh.isMesh && mesh.material) {
      meshes.push({ instance: inside, opacity: mesh.material.transparent ? mesh.material.opacity : 1 });
    }
    for (const child of node.children) {
      walk(child, inside);
    }
  };
  walk(scene, null);
  return meshes;
}

/** A stand-in that answers every other GL call with nothing. */
function fakeRenderer(): WebGLRenderer {
  const target = new FakeWebGLRenderer();
  return new Proxy(target, {
    get: (object, key) => (key in object ? (object as any)[key] : NOTHING),
  }) as unknown as WebGLRenderer;
}

/** The model: one solid, a 10 × 20 × 30 box with its corner at (100, 0, 0), as a render's row carries it. */
function boxRows(id = 'box'): SceneObjectRender[] {
  const geometry = new BoxGeometry(10, 20, 30).translate(105, 10, 15);
  const faces = {
    label: 'solid-faces',
    vertices: [...geometry.getAttribute('position').array],
    normals: [...geometry.getAttribute('normal').array],
    indices: [...geometry.getIndex()!.array],
  };
  return [{ id, visible: true, sceneShapes: [{ shapeId: `${id}-solid`, shapeType: 'solid', meshes: [faces] }], ownShapes: [] }] as unknown as SceneObjectRender[];
}

const { PartThumbnailRenderer: RealRenderer } = await import('../src/ui/insert-part/part-thumbnails');
const { FIT_PADDING } = await import('../src/scene/scene-context');

/** The renderer as the page has it, drawing through the stand-in. */
class PartThumbnailRenderer extends RealRenderer {
  protected override createRenderer(): WebGLRenderer {
    return fakeRenderer();
  }
}

const CENTER = new Vector3(105, 10, 15);
const DIAMETER = Math.sqrt(10 * 10 + 20 * 20 + 30 * 30) * FIT_PADDING;
const VERTICAL_HALF_FOV = (35 * Math.PI) / 360;

/** Where the camera stands for a view direction, fitted to the narrower half angle. */
function eye(direction: [number, number, number], halfFov = VERTICAL_HALF_FOV): Vector3 {
  const distance = DIAMETER / 2 / Math.sin(halfFov);
  return CENTER.clone().add(new Vector3(...direction).normalize().multiplyScalar(distance));
}

function expectNear(actual: Vector3, expected: Vector3) {
  expect(actual.distanceTo(expected)).toBeLessThan(1e-6);
}

/** The camera looks at the model's centre. */
function expectLooksAtCenter(picture: { position: Vector3; forward: Vector3 }) {
  expectNear(picture.forward, CENTER.clone().sub(picture.position).normalize());
}

afterEach(() => {
  drawn.length = 0;
  sizes.length = 0;
});

describe('PartThumbnailRenderer', () => {
  it('draws as it always did when a call asks for nothing: its own square side, iso-ftr, Z up', () => {
    const renderer = new PartThumbnailRenderer();
    expect(renderer.renderScene(boxRows())).toBe('data:image/png;base64,FAKE');
    expect(sizes).toEqual([[160, 160]]);
    expect(drawn[0].aspect).toBe(1);
    expectNear(drawn[0].position, eye([1, -1, 1]));
    expectNear(drawn[0].up, new Vector3(0, 0, 1));
    expectLooksAtCenter(drawn[0]);

    // A renderer made for another side draws at it; a part's subtree and an assembly the same way.
    const larger = new PartThumbnailRenderer({ size: 320 });
    larger.render(boxRows('root'), 'root');
    expect(sizes.at(-1)).toEqual([320, 320]);
    expectNear(drawn[1].position, eye([1, -1, 1]));
  });

  it('draws at the width and height a call asks for, the model fitted to the narrower angle, and back to its own size after', () => {
    const renderer = new PartThumbnailRenderer();
    const before = made;
    renderer.renderScene(boxRows(), { width: 400, height: 200 });
    expect(sizes).toEqual([[400, 200]]);
    expect(drawn[0].aspect).toBe(2);
    // Wide: the vertical angle is the narrower one, as in a square picture.
    expectNear(drawn[0].position, eye([1, -1, 1]));

    renderer.renderScene(boxRows(), { width: 200, height: 400 });
    expect(sizes.at(-1)).toEqual([200, 400]);
    expect(drawn[1].aspect).toBe(0.5);
    // Tall: the horizontal angle is, so the camera stands further back.
    expectNear(drawn[1].position, eye([1, -1, 1], Math.atan(Math.tan(VERTICAL_HALF_FOV) * 0.5)));

    // The same size again is not set again; a call that asks for none goes back to the renderer's own.
    renderer.renderScene(boxRows(), { width: 200, height: 400 });
    expect(sizes).toHaveLength(2);
    renderer.renderScene(boxRows());
    expect(sizes.at(-1)).toEqual([160, 160]);
    // One shared renderer for every call.
    expect(made - before).toBe(1);
  });

  it('looks from the named view a call asks for, with Y up the picture for the views along Z', () => {
    const renderer = new PartThumbnailRenderer();
    renderer.renderScene(boxRows(), { view: 'front' });
    expectNear(drawn[0].position, eye([0, -1, 0]));
    expectNear(drawn[0].up, new Vector3(0, 0, 1));

    renderer.renderScene(boxRows(), { view: 'top' });
    expectNear(drawn[1].position, eye([0, 0, 1]));
    expectNear(drawn[1].up, new Vector3(0, 1, 0));
    expectLooksAtCenter(drawn[1]);

    renderer.renderAssembly([{ ...boxRows('p')[0], type: 'part' } as SceneObjectRender], [{
      instanceId: 'i1', partId: 'p', position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 },
    } as never], [], [], { view: 'bottom', width: 64, height: 48 });
    expect(sizes.at(-1)).toEqual([64, 48]);
    expectNear(drawn[2].up, new Vector3(0, 1, 0));
    expectLooksAtCenter(drawn[2]);
    expect(drawn[2].position.z).toBeLessThan(CENTER.z);

    // Several models from one camera take the options too.
    renderer.renderTogether([{ objects: boxRows('a') }, { objects: boxRows('b') }], { view: 'iso-btl', width: 90, height: 90 });
    expect(sizes.at(-1)).toEqual([90, 90]);
    expectNear(drawn[3].position, eye([-1, 1, 1]));
    expectNear(drawn[4].position, eye([-1, 1, 1]));
  });

  describe('a picture about some shapes, by the rows\' shape ids and instance ids', () => {
    // The viewer runs Z-up (SceneContext sets it), and a fit poses the camera against it; the shared jsdom gets it back afterwards.
    const savedUp = Object3D.DEFAULT_UP.clone();
    beforeAll(() => {
      Object3D.DEFAULT_UP.set(0, 0, 1);
    });
    afterAll(() => {
      Object3D.DEFAULT_UP.copy(savedUp);
    });

    /** Two instances of the box's part: `i1` where the part is, `i2` 500 along Y. */
    function drawAssembly(renderer: InstanceType<typeof PartThumbnailRenderer>, options: Parameters<PartThumbnailRenderer['renderAssembly']>[4]) {
      const instance = (instanceId: string, y: number) => ({
        instanceId, partId: 'p', position: { x: 0, y, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 },
      } as never);
      return renderer.renderAssembly([{ ...boxRows('p')[0], type: 'part' } as SceneObjectRender], [instance('i1', 0), instance('i2', 500)], [], [], options);
    }

    it('frames fitTo\'s instance alone from the view, closer than the whole assembly, and passes over an id it does not hold', () => {
      const renderer = new PartThumbnailRenderer();
      drawAssembly(renderer, {});
      expect(drawAssembly(renderer, { fitTo: { shapes: ['gone', 'i2'] } })).toBe('data:image/png;base64,FAKE');
      const [whole, fit] = drawn;
      const target = CENTER.clone().add(new Vector3(0, 500, 0));
      // From iso-ftr, looking at the second instance's centre.
      expectNear(fit.forward, target.clone().sub(fit.position).normalize());
      expectNear(fit.position.clone().sub(target).normalize(), new Vector3(1, -1, 1).normalize());
      expect(fit.position.distanceTo(target)).toBeLessThan(whole.position.distanceTo(target) / 2);
      expectNear(fit.up, new Vector3(0, 0, 1));
      // Framed, not hidden: both instances are drawn.
      expect(fit.meshes.map(mesh => mesh.instance).sort()).toEqual(['i1', 'i2']);
    });

    it('draws nothing for a fitTo none of whose shapes the rows hold, and goes on drawing after', () => {
      const renderer = new PartThumbnailRenderer();
      expect(drawAssembly(renderer, { fitTo: { shapes: ['gone'] } })).toBeNull();
      expect(drawn).toHaveLength(0);
      expect(drawAssembly(renderer, { fitTo: { shapes: ['p-solid'], margin: 2 } })).toBe('data:image/png;base64,FAKE');
      expect(drawn).toHaveLength(1);
    });

    it('leaves hide\'s shapes out, draws all but focus\'s faint, and passes over an id it does not hold', () => {
      const renderer = new PartThumbnailRenderer();
      drawAssembly(renderer, { hide: ['i1', 'gone'] });
      expect(drawn[0].meshes.map(mesh => mesh.instance)).toEqual(['i2']);
      drawAssembly(renderer, { focus: ['i2', 'gone'] });
      const byInstance = Object.fromEntries(drawn[1].meshes.map(mesh => [mesh.instance, mesh.opacity]));
      expect(byInstance).toEqual({ i1: 0.1, i2: 1 });
      // A focus on the part's solid keeps it in every instance.
      drawAssembly(renderer, { focus: ['p-solid'] });
      expect(drawn[2].meshes.every(mesh => mesh.opacity === 1)).toBe(true);
    });
  });

  it('refuses a size or a view it cannot draw, before anything is drawn', () => {
    const renderer = new PartThumbnailRenderer();
    expect(() => renderer.renderScene(boxRows(), { width: 0 })).toThrow(RangeError);
    expect(() => renderer.renderScene(boxRows(), { height: 12.5 })).toThrow('A thumbnail\'s height is a whole number of pixels');
    expect(() => renderer.renderScene(boxRows(), { view: 'sideways' as never })).toThrow('"sideways" is not a named view');
    expect(drawn).toHaveLength(0);
    expect(sizes).toHaveLength(0);
  });
});
