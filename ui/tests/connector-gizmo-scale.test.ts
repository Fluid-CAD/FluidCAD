import { describe, expect, it } from 'vitest';
import { Mesh, OrthographicCamera, PerspectiveCamera, type Camera, type Object3D } from 'three';
import { buildConnectorGizmo } from '../src/meshes/containers/connector-mesh';

/**
 * A connector's gizmo keeps one size on screen: it is sized for the camera
 * as it is drawn. Three draws its parts in depth order, so any of them may
 * be the first, and whichever is has to size the gizmo: sized by one part
 * alone, the parts drawn before that one showed the size of the frame before.
 */

const FRAME = {
  origin: { x: 10, y: 20, z: 30 },
  xDirection: { x: 1, y: 0, z: 0 },
  yDirection: { x: 0, y: 1, z: 0 },
  normal: { x: 0, y: 0, z: 1 },
};

function orthographic(zoom: number): OrthographicCamera {
  const camera = new OrthographicCamera(-80, 80, 60, -60, 0.1, 1000);
  camera.zoom = zoom;
  camera.updateProjectionMatrix();
  return camera;
}

function meshesOf(root: Object3D): Mesh[] {
  const meshes: Mesh[] = [];
  root.traverse((node) => {
    if ((node as Mesh).isMesh) {
      meshes.push(node as Mesh);
    }
  });
  return meshes;
}

/** What three does for a part as it draws it. */
function draw(part: Mesh, camera: Camera): void {
  (part.onBeforeRender as unknown as (renderer: null, scene: null, camera: Camera) => void)(null, null, camera);
}

describe('a connector gizmo sized for the view', () => {
  it('is sized by whichever part is drawn first, every part then placed at that size', () => {
    const built = orthographic(1);
    const gizmo = buildConnectorGizmo(FRAME, built);
    gizmo.updateMatrixWorld(true);
    const parts = meshesOf(gizmo);
    // Two arrow shafts, a shaft and a head, the disc, its rim and the ball.
    expect(parts).toHaveLength(7);
    const atBuild = gizmo.scale.x;
    expect(atBuild).toBeCloseTo(120 * 0.006, 12);

    // A view four times as wide, drawn once (a fit, a capture): any part first.
    parts.forEach((first, index) => {
      const camera = orthographic(1 / (4 + index));
      const size = (120 * (4 + index)) * 0.006;
      draw(first, camera);
      expect(gizmo.scale.x).toBeCloseTo(size, 12);
      for (const part of parts) {
        expect(part.matrixWorld.getMaxScaleOnAxis()).toBeCloseTo(size, 9);
        // The parts drawn after it leave the gizmo as it is.
        draw(part, camera);
        expect(gizmo.scale.x).toBeCloseTo(size, 12);
      }
    });
  });

  it('follows the highlight multiplier and a perspective camera\'s distance', () => {
    const camera = new PerspectiveCamera(50, 1, 0.1, 1000);
    camera.position.set(10, 20, 130);
    const gizmo = buildConnectorGizmo(FRAME, camera);
    const [first] = meshesOf(gizmo);
    const resting = 2 * 100 * Math.tan((50 * Math.PI) / 360) * 0.006;
    draw(first, camera);
    expect(gizmo.scale.x).toBeCloseTo(resting, 12);

    gizmo.userData.highlight = 1.5;
    draw(first, camera);
    expect(gizmo.scale.x).toBeCloseTo(resting * 1.5, 12);
    expect(first.matrixWorld.getMaxScaleOnAxis()).toBeCloseTo(resting * 1.5, 9);

    camera.position.set(10, 20, 230);
    draw(meshesOf(gizmo)[3], camera);
    expect(gizmo.scale.x).toBeCloseTo(resting * 3, 12);
  });
});
