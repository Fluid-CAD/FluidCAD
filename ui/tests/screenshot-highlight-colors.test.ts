// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshBasicMaterial, Scene } from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { ScreenshotHighlightOverlay } from '../src/screenshot-overlays';
import { themeColors } from '../src/scene/theme-colors';

// A capture's highlight entries each in their own colour (§11.2): the chat's
// scene references draw [1] red, [2] blue, … in one picture. An entry
// without a colour keeps the theme's highlight colour and the translucent
// fill.

/** One shape: a two-triangle quad (faces 0 and 1) and one edge line (edge 0). */
function shape(shapeId: string): Group {
  const group = new Group();
  group.userData.shapeId = shapeId;
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const faces = new Mesh(geometry, new MeshBasicMaterial());
  faces.userData.faceMapping = [0, 1];
  const lineGeometry = new LineSegmentsGeometry();
  lineGeometry.setPositions([0, 0, 0, 10, 0, 0]);
  const edge = new LineSegments2(lineGeometry);
  edge.userData.isEdgeLine = true;
  edge.userData.edgeIndex = 0;
  group.add(faces, edge);
  return group;
}

function overlays(scene: Scene): { faces: Mesh[]; edges: LineSegments2[] } {
  const faces: Mesh[] = [];
  const edges: LineSegments2[] = [];
  scene.traverse((obj) => {
    if (obj.renderOrder < ScreenshotHighlightOverlay.RENDER_ORDER) {
      return;
    }
    if ((obj as LineSegments2).isLineSegments2) {
      edges.push(obj as LineSegments2);
    } else if ((obj as Mesh).isMesh) {
      faces.push(obj as Mesh);
    }
  });
  return { faces, edges };
}

describe('ScreenshotHighlightOverlay colours', () => {
  it('draws each entry in its own colour, faces nearly opaque', () => {
    const scene = new Scene();
    scene.add(shape('s1'));
    const overlay = ScreenshotHighlightOverlay.build(scene, [
      { shapeId: 's1', kind: 'edge', index: 0, color: '#e5484d' },
      { shapeId: 's1', kind: 'face', index: 1, color: '#2f6ff0' },
      { shapeId: 's1', kind: 'face', index: 0 },
    ]);
    const { faces, edges } = overlays(scene);
    expect(edges).toHaveLength(1);
    expect((edges[0].material as LineMaterial).color.getHex()).toBe(new Color('#e5484d').getHex());

    expect(faces).toHaveLength(2);
    const [blue, plain] = faces.map((m) => m.material as MeshBasicMaterial);
    expect(blue.color.getHex()).toBe(new Color('#2f6ff0').getHex());
    expect(blue.opacity).toBe(ScreenshotHighlightOverlay.COLORED_FACE_OPACITY);
    expect(ScreenshotHighlightOverlay.COLORED_FACE_OPACITY).toBeCloseTo(0.85);
    // Without a colour: the theme's highlight, translucent as before.
    expect(plain.color.getHex()).toBe(themeColors.highlightColor.getHex());
    expect(plain.opacity).toBe(ScreenshotHighlightOverlay.FACE_OPACITY);
    // Faces and edges still show through occluders.
    expect(blue.depthTest).toBe(false);
    expect(overlay.bounds.isEmpty()).toBe(false);

    overlay.dispose();
    expect(overlays(scene).faces).toHaveLength(0);
  });

  it('treats a colour that is not a CSS hex as none', () => {
    expect(ScreenshotHighlightOverlay.parseColor('#abc')?.getHex()).toBe(new Color('#aabbcc').getHex());
    expect(ScreenshotHighlightOverlay.parseColor('red')).toBeNull();
    expect(ScreenshotHighlightOverlay.parseColor(undefined)).toBeNull();
    const scene = new Scene();
    scene.add(shape('s1'));
    ScreenshotHighlightOverlay.build(scene, [{ shapeId: 's1', kind: 'edge', index: 0, color: 'url(x)' }]);
    expect((overlays(scene).edges[0].material as LineMaterial).color.getHex()).toBe(themeColors.highlightColor.getHex());
  });
});

// A workspace's `model.highlight` lights a whole solid (docs/workspace-improvements-plan.md,
// WP F1): every face of the shape's mesh, drawn as each face would be, in one
// walk of the scene; another shape, a meta shape and another instance are left alone.
describe('ScreenshotHighlightOverlay: a whole solid', () => {
  /** The triangles a face overlay holds, as flat xyz triples. */
  const triangles = (mesh: Mesh) => [...(mesh.geometry.getAttribute('position').array as Float32Array)];

  it('draws every face of the shape: all the triangles of its face mesh, with no edge', () => {
    const scene = new Scene();
    scene.add(shape('s1'), shape('s2'));
    const overlay = ScreenshotHighlightOverlay.build(scene, [{ shapeId: 's1', kind: 'solid', color: '#2f6ff0' }]);
    const { faces, edges } = overlays(scene);
    expect(edges).toHaveLength(0);
    expect(faces).toHaveLength(1);
    // Both faces of the quad (0 and 1), the six corners of its two triangles.
    expect(triangles(faces[0])).toEqual([0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 0, 0, 10, 10, 0, 0, 10, 0]);
    expect(faces[0].parent?.userData.shapeId).toBe('s1');
    const material = faces[0].material as MeshBasicMaterial;
    expect(material.color.getHex()).toBe(new Color('#2f6ff0').getHex());
    expect(material.opacity).toBe(ScreenshotHighlightOverlay.COLORED_FACE_OPACITY);
    expect(material.depthTest).toBe(false);
    expect(overlay.bounds.isEmpty()).toBe(false);
    overlay.dispose();
    expect(overlays(scene).faces).toHaveLength(0);
  });

  it('lights the same triangles as every face of it named one by one', () => {
    const scene = new Scene();
    scene.add(shape('s1'));
    const whole = ScreenshotHighlightOverlay.build(scene, [{ shapeId: 's1', kind: 'solid' }]);
    const wholeTriangles = overlays(scene).faces.flatMap(triangles);
    whole.dispose();
    const each = ScreenshotHighlightOverlay.build(scene, [{ shapeId: 's1', kind: 'face', index: 0 }, { shapeId: 's1', kind: 'face', index: 1 }]);
    expect(overlays(scene).faces.flatMap(triangles)).toEqual(wholeTriangles);
    each.dispose();
  });

  it('looks in the instance it names, passes over meta shapes, and lights nothing for a shape the scene does not have', () => {
    const scene = new Scene();
    const first = new Group();
    first.userData.instanceId = 'i1';
    first.add(shape('s1'));
    const second = new Group();
    second.userData.instanceId = 'i2';
    second.add(shape('s1'));
    const meta = shape('m1');
    meta.userData.isMetaShape = true;
    scene.add(first, second, meta);
    ScreenshotHighlightOverlay.build(scene, [{ shapeId: 's1', kind: 'solid', instanceId: 'i2' }]);
    const { faces } = overlays(scene);
    expect(faces).toHaveLength(1);
    expect(faces[0].parent?.parent).toBe(second);
    expect(overlays(scene).faces.every(face => face.parent?.parent !== first)).toBe(true);
    const none = new Scene();
    none.add(meta.clone());
    ScreenshotHighlightOverlay.build(none, [{ shapeId: 'm1', kind: 'solid' }, { shapeId: 'no-such-shape', kind: 'solid' }]);
    expect(overlays(none).faces).toHaveLength(0);
  });
});
