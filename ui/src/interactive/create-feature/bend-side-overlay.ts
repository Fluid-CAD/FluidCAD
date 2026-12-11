// The side a bend keeps, drawn on the model while its dialog is open: one
// arrow per line, lying on the wall at the middle of the line and pointing
// to the side that stays where it is. A click on an arrow keeps the other
// side — the dialog's Fixed side tabs follow, and the preview runs again.
//
// The arrows are drawn at a constant size on screen, over the model, so
// they read on a wall seen at any zoom; a click is matched on screen too,
// against each arrow's projected shaft.

import {
  ConeGeometry, CylinderGeometry, Group, Mesh, MeshBasicMaterial, Quaternion, Vector2, Vector3,
} from 'three';
import type { Viewer } from '../../viewer';
import { themeColors } from '../../scene/theme-colors';
import { applyConstantPixelSize, pixelsToWorld } from '../../meshes/screen-scale';

type Triple = [number, number, number];

/** One line of a bend as its preview read it. */
export type BendLineFrame = {
  /** The middle of the line, carried across the wall. */
  middle: Triple;
  /** Unit, in the wall's plane, square to the line: towards the side that stays. */
  fixed: Triple;
  /** Unit, out of the face the line is drawn on. */
  normal: Triple;
  /** The line's length across the wall. */
  length: number;
};

/** What the overlay reads from the bend dialog and tells it. */
export type BendSideHost = {
  /** The lines of the preview on show; none when there is no preview. */
  getLineFrames(): readonly BendLineFrame[];
  /** An arrow was clicked: keep the other side. */
  toggleKeep(): void;
};

/** The arrow's length in model units before it is scaled to its size on screen. */
const ARROW_LENGTH = 20;
const ARROW_HEAD_LENGTH = 6;
const ARROW_HEAD_WIDTH = 3;
const ARROW_SHAFT_RADIUS = 1;
/** How long an arrow is on screen, seen square; lying on a wall seen aslant it is shorter. */
export const BEND_ARROW_PX = 84;
/** How far from an arrow's shaft a click still lands on it, in pixels. */
const HIT_SLACK_PX = 9;
/** Drawn over the model and its preview, after them. */
const RENDER_ORDER = 1000;

const UP = new Vector3(0, 1, 0);

/** One arrow on the model: its meshes, and where it stands. */
type DrawnArrow = { group: Group; at: Vector3; towards: Vector3 };

export class BendSideOverlay {
  private arrows: DrawnArrow[] = [];
  private readonly removers: (() => void)[] = [];
  /** Where the pointer last went down on the viewport, for the click the viewer reports without a position. */
  private lastDown: { x: number; y: number } | null = null;

  constructor(
    private readonly viewer: Viewer,
    container: HTMLElement,
    private readonly host: BendSideHost,
  ) {
    const onDown = (event: PointerEvent) => {
      this.lastDown = { x: event.clientX, y: event.clientY };
    };
    container.addEventListener('pointerdown', onDown, true);
    this.removers.push(
      () => container.removeEventListener('pointerdown', onDown, true),
      viewer.addClickInterceptor(() => this.handleClick()),
    );
  }

  /** Draw an arrow on each line of the dialog's current preview; clear them when it has none. */
  refresh(): void {
    this.disposeArrows();
    const scene = this.viewer.sceneContext.scene;
    for (const frame of this.host.getLineFrames()) {
      const drawn = BendSideOverlay.draw(frame);
      scene.add(drawn.group);
      this.arrows.push(drawn);
    }
    this.viewer.sceneContext.requestRender();
  }

  /** Take every arrow off the model. */
  clear(): void {
    if (this.arrows.length === 0) {
      return;
    }
    this.disposeArrows();
    this.viewer.sceneContext.requestRender();
  }

  dispose(): void {
    this.clear();
    for (const remove of this.removers) {
      remove();
    }
  }

  /** The arrows on the model right now: where each stands and the way it points. */
  drawnArrows(): { at: Triple; towards: Triple }[] {
    return this.arrows.map(({ at, towards }) => ({ at: at.toArray() as Triple, towards: towards.toArray() as Triple }));
  }

  /** The arrow under a point of the viewport, by its index; -1 for none. */
  arrowAt(clientX: number, clientY: number): number {
    const ctx = this.viewer.sceneContext;
    const rect = ctx.renderer.domElement.getBoundingClientRect();
    const toScreen = (point: Vector3): Vector2 | null => {
      const projected = point.clone().project(ctx.camera);
      if (!Number.isFinite(projected.x) || !Number.isFinite(projected.y) || projected.z > 1) {
        return null;
      }
      return new Vector2(rect.left + (projected.x + 1) / 2 * rect.width, rect.top + (1 - projected.y) / 2 * rect.height);
    };
    const click = new Vector2(clientX, clientY);
    let best = -1;
    let bestDistance = HIT_SLACK_PX;
    this.arrows.forEach((arrow, index) => {
      const length = pixelsToWorld(ctx.renderer, ctx.camera, arrow.at, BEND_ARROW_PX);
      const base = toScreen(arrow.at);
      const tip = toScreen(arrow.at.clone().addScaledVector(arrow.towards, length));
      if (!base || !tip) {
        return;
      }
      const distance = BendSideOverlay.distanceToSegment(click, base, tip);
      if (distance <= bestDistance) {
        best = index;
        bestDistance = distance;
      }
    });
    return best;
  }

  /** One arrow at the line's middle, on the face, pointing to the side that stays. */
  private static draw(frame: BendLineFrame): DrawnArrow {
    const at = new Vector3(...frame.middle);
    const towards = new Vector3(...frame.fixed).normalize();
    // Transparent, so it draws in the last pass, after the model's faces — which a fading part draws there too —, over them all.
    const material = new MeshBasicMaterial({
      color: themeColors.selectEdgeColor.clone(), transparent: true, opacity: 1, depthTest: false, depthWrite: false,
    });
    const shaftLength = ARROW_LENGTH - ARROW_HEAD_LENGTH;
    const shaftGeometry = new CylinderGeometry(ARROW_SHAFT_RADIUS, ARROW_SHAFT_RADIUS, shaftLength, 8);
    shaftGeometry.translate(0, shaftLength / 2, 0);
    const shaft = new Mesh(shaftGeometry, material);
    const headGeometry = new ConeGeometry(ARROW_HEAD_WIDTH, ARROW_HEAD_LENGTH, 12);
    headGeometry.translate(0, shaftLength + ARROW_HEAD_LENGTH / 2, 0);
    const head = new Mesh(headGeometry, material);
    shaft.renderOrder = RENDER_ORDER;
    head.renderOrder = RENDER_ORDER;
    const group = new Group();
    group.userData.isMetaShape = true;
    // A group's order sorts its meshes against other groups' (the preview's): after them all.
    group.renderOrder = RENDER_ORDER;
    group.add(shaft, head);
    group.quaternion.copy(new Quaternion().setFromUnitVectors(UP, towards));
    group.position.copy(at);
    // The size hook rides on the shaft, so the scale is set before the arrow draws.
    applyConstantPixelSize(shaft, group, group.position, BEND_ARROW_PX, ARROW_LENGTH);
    return { group, at, towards };
  }

  /** How far a point lies from a segment, on screen. */
  private static distanceToSegment(point: Vector2, from: Vector2, to: Vector2): number {
    const along = to.clone().sub(from);
    const lengthSq = along.lengthSq();
    const t = lengthSq === 0 ? 0 : Math.min(1, Math.max(0, point.clone().sub(from).dot(along) / lengthSq));
    return point.distanceTo(from.clone().addScaledVector(along, t));
  }

  private disposeArrows(): void {
    const scene = this.viewer.sceneContext.scene;
    for (const arrow of this.arrows) {
      scene.remove(arrow.group);
      arrow.group.traverse((child) => {
        const mesh = child as unknown as { geometry?: { dispose?(): void }; material?: { dispose?(): void } };
        mesh.geometry?.dispose?.();
        mesh.material?.dispose?.();
      });
    }
    this.arrows = [];
  }

  /** A click on the viewport: one on an arrow keeps the other side, and is not a pick of what lies under it. */
  private handleClick(): boolean {
    const down = this.lastDown;
    if (!down || this.arrows.length === 0 || this.arrowAt(down.x, down.y) < 0) {
      return false;
    }
    this.host.toggleKeep();
    return true;
  }
}
