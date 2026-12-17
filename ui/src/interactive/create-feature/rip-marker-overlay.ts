// Where a lofted flange's sheet is split, drawn on the model while its
// dialog is open: a dot on the first profile at the rip — the picked point,
// or the default place the preview reports. It is drawn at a constant size
// on screen, over the model and the preview, and takes no click.

import { Group, Mesh, MeshBasicMaterial, RingGeometry, SphereGeometry, Vector3 } from 'three';
import type { RipPoint } from '../../api';
import { applyConstantPixelSize } from '../../meshes/screen-scale';
import { onThemeChange, themeColors } from '../../scene/theme-colors';
import type { Viewer } from '../../viewer';
import { disposeTree } from './feature-ghost';

/** What the overlay reads from the lofted flange dialog. */
export type RipMarkerHost = {
  /** Where the sheet is split, in the model; null for no marker (no preview, open profiles, a closed dialog). */
  getRipMarker(): RipPoint | null;
};

/** The dot's radius in model units before it is scaled to its size on screen. */
const DOT_RADIUS = 1;
/** The ring round the dot, which keeps it readable on a line of its own colour. */
const RING_INNER = 1.7;
const RING_OUTER = 2.2;
/** How wide the marker is on screen, ring included. */
export const RIP_MARKER_PX = 16;
/** Drawn over the model and its preview, after them. */
const RENDER_ORDER = 1000;

export class RipMarkerOverlay {
  private marker: Group | null = null;
  private at: RipPoint | null = null;
  private readonly removeThemeListener: () => void;

  constructor(private readonly viewer: Viewer, private readonly host: RipMarkerHost) {
    this.removeThemeListener = onThemeChange(() => this.refresh());
  }

  /** Draw the marker where the dialog says the sheet is split; clear it when it says nowhere. */
  refresh(): void {
    this.remove();
    const at = this.host.getRipMarker();
    if (at) {
      this.marker = RipMarkerOverlay.draw(at);
      this.at = at;
      this.viewer.sceneContext.scene.add(this.marker);
    }
    this.viewer.sceneContext.requestRender();
  }

  /** Take the marker off the model. */
  clear(): void {
    if (this.marker) {
      this.remove();
      this.viewer.sceneContext.requestRender();
    }
  }

  dispose(): void {
    this.removeThemeListener();
    this.clear();
  }

  /** Where the marker stands right now; null while there is none. */
  markerAt(): RipPoint | null {
    return this.at;
  }

  private remove(): void {
    if (this.marker) {
      this.marker.removeFromParent();
      disposeTree(this.marker);
    }
    this.marker = null;
    this.at = null;
  }

  /** A dot in a ring at `at`, facing the camera at any angle (the ring is a sphere's outline: three rings, one per plane). */
  private static draw(at: RipPoint): Group {
    // Transparent, so it draws in the last pass, after the model's faces, over them all.
    const material = new MeshBasicMaterial({
      color: themeColors.selectEdgeColor.clone(), transparent: true, opacity: 1, depthTest: false, depthWrite: false, side: 2,
    });
    const dot = new Mesh(new SphereGeometry(DOT_RADIUS, 16, 12), material);
    dot.renderOrder = RENDER_ORDER;
    const group = new Group();
    group.name = 'lofted-flange-rip';
    group.userData.isMetaShape = true;
    group.renderOrder = RENDER_ORDER;
    group.add(dot);
    for (const turn of [[0, 0, 0], [Math.PI / 2, 0, 0], [0, Math.PI / 2, 0]] as const) {
      const ring = new Mesh(new RingGeometry(RING_INNER, RING_OUTER, 32), material);
      ring.rotation.set(turn[0], turn[1], turn[2]);
      ring.renderOrder = RENDER_ORDER;
      group.add(ring);
    }
    group.position.copy(new Vector3(at[0], at[1], at[2]));
    // The size hook rides on the dot, so the scale is set before the marker draws.
    applyConstantPixelSize(dot, group, group.position, RIP_MARKER_PX, RING_OUTER * 2);
    return group;
  }
}
