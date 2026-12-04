import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
} from 'three';
import { SceneObjectPart } from '../../types';

const COLOR = '#2297ff';
const OPACITY_HOVERED = 0.3;
const OPACITY_SELECTED = 0.4;
const OPACITY_SELECTED_HOVERED = 0.55;

/**
 * One closed region of a sketch as a translucent face: tinted while it is
 * picked or under the pointer, and not drawn at all otherwise — an unpicked
 * region is still a pick target (raycasting does not ask whether a mesh is
 * visible), it just leaves the sketch to read as it is until the pointer
 * finds it.
 */
export class RegionMetaFaceMesh extends Group {
  /** The region's readable label — display only: regions that read the same share it. */
  readonly key: string | null;
  /** The region's position in its sketch's region list — what identifies it. */
  readonly index: number | null;
  private hovered = false;

  constructor(shape: SceneObjectPart, private readonly selected: boolean) {
    super();
    this.userData.isMetaShape = true;
    this.key = typeof shape.metaData?.key === 'string' ? shape.metaData.key : null;
    this.index = typeof shape.metaData?.index === 'number' ? shape.metaData.index : null;

    for (const meshData of shape.meshes) {
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new BufferAttribute(new Float32Array(meshData.vertices), 3));
      geometry.setAttribute('normal', new BufferAttribute(new Float32Array(meshData.normals), 3));
      const IndexArray = meshData.vertices.length / 3 > 65535 ? Uint32Array : Uint16Array;
      geometry.setIndex(new BufferAttribute(new IndexArray(meshData.indices), 1));
      geometry.computeBoundingBox();

      const material = new MeshBasicMaterial({
        color: COLOR,
        transparent: true,
        side: DoubleSide,
        // An overlay, like the feature ghost it is drawn over: a region is
        // picked through whatever stands in front of it, so it shows there too.
        depthTest: false,
        depthWrite: false,
      });

      this.add(new Mesh(geometry, material));
    }
    this.applyTint();
  }

  /** The region is picked — a click on it removes it. */
  get isSelected(): boolean {
    return this.selected;
  }

  /** The faces to raycast. */
  get faces(): Mesh[] {
    return this.children as Mesh[];
  }

  setHovered(hovered: boolean): void {
    if (this.hovered === hovered) {
      return;
    }
    this.hovered = hovered;
    this.applyTint();
  }

  private applyTint(): void {
    const opacity = this.selected
      ? (this.hovered ? OPACITY_SELECTED_HOVERED : OPACITY_SELECTED)
      : (this.hovered ? OPACITY_HOVERED : 0);
    for (const face of this.faces) {
      face.visible = opacity > 0;
      (face.material as MeshBasicMaterial).opacity = opacity;
    }
  }
}
