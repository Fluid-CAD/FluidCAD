import { Group } from 'three';
import { SketchRegionEntry } from '../../api';
import { RegionMetaFaceMesh } from '../../meshes/shape-meshes/region-meta-face-mesh';
import { Viewer } from '../../viewer';
import { PickOverlay } from '../pick-overlay';
import { disposeTree } from './feature-ghost';

/**
 * Over the feature ghost (3): the ghost of a whole-sketch build covers every
 * region, and the one under the pointer must still light up.
 */
const RENDER_ORDER = 4;

/**
 * The region picker's faces, laid over the profile while a feature dialog
 * can pick regions: one face per closed region of the sketch, drawn only
 * while it is picked or under the pointer. The meshes come from the server's
 * side channel (`api/sketch-regions`) — never scene shapes, nothing the
 * viewer's own picking sees — and sit in a group that is a sibling of
 * `compiledMesh`, so a render never tears them down and the auto-fit ignores
 * them (the feature ghost's arrangement, for the same reasons).
 *
 * It is the viewer's {@link PickOverlay} while {@link attach}ed: the viewer
 * hands it the hovers and clicks that land on a region and keeps the rest.
 */
export class RegionPickOverlay implements PickOverlay {
  /**
   * A region was clicked: its position in the region list — never its key,
   * which regions that read the same share — and the state the click asks for.
   */
  onToggle?: (index: number, picked: boolean) => void;

  private group = new Group();
  private faces: RegionMetaFaceMesh[] = [];
  private hovered: RegionMetaFaceMesh | null = null;

  constructor(private viewer: Viewer) {
    this.group.name = 'regionPick';
    this.group.userData.isMetaShape = true;
    this.viewer.sceneContext.scene.add(this.group);
  }

  /** Take the viewer's region hovers and clicks. */
  attach(): void {
    this.viewer.setPickOverlay(this);
  }

  /** Hand the pointer back and drop the drawn regions. */
  detach(): void {
    this.viewer.setPickOverlay(null);
    this.clear();
  }

  /** Replace the drawn regions; an empty list just clears. */
  set(regions: SketchRegionEntry[]): void {
    // The region under the pointer stays lit across a redraw — a click
    // redraws, and the pointer has not moved.
    const hoveredIndex = this.hovered?.index ?? null;
    this.clear();
    for (const region of regions) {
      const face = new RegionMetaFaceMesh({
        shapeType: 'face',
        isMetaShape: true,
        meshes: region.meshes,
        metaData: { key: region.key, index: region.index },
      }, region.selected);
      // A group's render order is not inherited by the groups inside it.
      face.renderOrder = RENDER_ORDER;
      this.faces.push(face);
      this.group.add(face);
    }
    // Pick candidates are filtered per node, not per subtree — tag the faces
    // too, so the viewer's own picking never sees the overlay.
    this.group.traverse(node => { node.userData.isMetaShape = true; });
    this.setHovered(hoveredIndex === null ? null : this.faces.find(face => face.index === hoveredIndex) ?? null);
    this.viewer.sceneContext.requestRender();
  }

  contains(clientX: number, clientY: number): boolean {
    return this.faceAt(clientX, clientY) !== null;
  }

  hoverAt(clientX: number, clientY: number): void {
    this.setHovered(this.faceAt(clientX, clientY));
  }

  clearHover(): void {
    this.setHovered(null);
  }

  clickAt(clientX: number, clientY: number): void {
    const face = this.faceAt(clientX, clientY);
    if (face && face.index !== null) {
      this.onToggle?.(face.index, !face.isSelected);
    }
  }

  /** Drop the drawn regions and free their GPU resources. */
  private clear(): void {
    this.hovered = null;
    if (this.faces.length === 0) {
      return;
    }
    for (const face of this.faces) {
      this.group.remove(face);
      disposeTree(face);
    }
    this.faces = [];
    this.viewer.sceneContext.requestRender();
  }

  private setHovered(face: RegionMetaFaceMesh | null): void {
    if (this.hovered === face) {
      return;
    }
    this.hovered?.setHovered(false);
    this.hovered = face;
    face?.setHovered(true);
    this.viewer.sceneContext.requestRender();
  }

  /** The closest region under the pointer. */
  private faceAt(clientX: number, clientY: number): RegionMetaFaceMesh | null {
    if (this.faces.length === 0) {
      return null;
    }
    const ctx = this.viewer.sceneContext;
    const rect = ctx.renderer.domElement.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    const [hit] = ctx.createPickingRaycaster(ndcX, ndcY)
      .intersectObjects(this.faces.flatMap(face => face.faces), false);
    return (hit?.object.parent as RegionMetaFaceMesh | undefined) ?? null;
  }
}
