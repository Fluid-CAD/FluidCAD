import { Color, Group, type Scene, Vector2, type Vector3, type WebGLRenderer } from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineResolutionRegistry } from '../../meshes/shape-meshes/line-resolution';
import { addFrameHook } from '../../meshes/frame-hooks';
import { pixelsToWorld } from '../../meshes/screen-scale';
import { AXIS_COLORS } from '../../scene/standard-axes';
import { themeColors } from '../../scene/theme-colors';
import { VertexDots, type VertexDot } from '../vertex-dots';
import type { MoveAxis } from './move-math';

const AXIS_IDS = ['x', 'y', 'z'] as const;

/** Stroke of the alignment line, CSS px. */
const LINE_WIDTH = 1.5;
/** Dash and gap of the alignment line, CSS px (LineMaterial dashes in world units: rescaled per frame). */
const DASH_PX = 6;
const GAP_PX = 4;

/** What the guides show for one frame of a move. */
export type MoveGuideState = {
  /** Where the moved point is now. */
  current: Vector3;
  /** The locked axis, which colours the point's dot; null for a free move. */
  axis: MoveAxis | null;
  /**
   * The vertex an axis-locked move lines up with, off the axis: a faint
   * line joins it to the point so the alignment reads. Null otherwise.
   */
  alignedWith: Vector3 | null;
  /** The point landed on a vertex — the snap dot already marks it, no marker of its own. */
  snapped: boolean;
};

/**
 * The Move tool's on-screen guides: a dot on the carried point while it is
 * on no vertex — axis-coloured while an axis is locked — and the alignment
 * line of an axis-locked snap. Everything draws over the model (no depth
 * test), like the vertex dots it works with, and is flagged a meta shape so
 * no pick ever lands on it.
 */
export class MoveGuides {
  private readonly group = new Group();
  private readonly alignment: Line2;
  private readonly dots = new VertexDots();
  private readonly drawingBuffer = new Vector2();
  private readonly removeFrameHook: () => void;
  private state: MoveGuideState | null = null;

  constructor(private readonly ctx: { scene: Scene; renderer: WebGLRenderer; requestRender(): void }) {
    this.group.name = 'assembly-move-guides';
    this.group.userData.isMetaShape = true;
    this.group.visible = false;
    this.alignment = MoveGuides.line(0.55);
    this.group.add(this.alignment, this.dots);
    ctx.scene.add(this.group);
    this.removeFrameHook = addFrameHook((renderer, camera) => {
      if (renderer !== this.ctx.renderer || !this.state) {
        return;
      }
      renderer.getDrawingBufferSize(this.drawingBuffer);
      this.dots.setViewport(this.drawingBuffer, renderer.getPixelRatio());
      // Constant dashes on screen: the world length of a CSS pixel at the carried point.
      const unitsPerPx = pixelsToWorld(renderer, camera, this.state.current, 1);
      const material = this.alignment.material as LineMaterial;
      material.dashSize = DASH_PX * unitsPerPx;
      material.gapSize = GAP_PX * unitsPerPx;
    });
  }

  show(state: MoveGuideState): void {
    this.state = state;
    const color = state.axis === null ? themeColors.vertexSelectedColor : new Color(AXIS_COLORS[AXIS_IDS[state.axis]]);
    this.alignment.visible = state.alignedWith !== null;
    if (state.alignedWith) {
      MoveGuides.place(this.alignment, state.current, state.alignedWith, themeColors.vertexHoverColor);
    }
    const dots: VertexDot[] = [];
    if (!state.snapped) {
      dots.push({ position: state.current, color, opacity: 1, radiusPx: 4 });
    }
    this.dots.setDots(dots);
    this.dots.setOcclusion(null);
    this.group.visible = true;
    this.ctx.requestRender();
  }

  hide(): void {
    if (!this.state) {
      return;
    }
    this.state = null;
    this.group.visible = false;
    this.dots.setDots([]);
    this.ctx.requestRender();
  }

  /** What is drawn, for tests and probes. */
  get shown(): MoveGuideState | null {
    return this.state;
  }

  dispose(): void {
    this.removeFrameHook();
    this.alignment.geometry.dispose();
    (this.alignment.material as LineMaterial).dispose();
    this.dots.dispose();
    this.group.removeFromParent();
  }

  private static line(opacity: number): Line2 {
    const material = new LineMaterial({
      color: 0xffffff,
      linewidth: LINE_WIDTH,
      transparent: true,
      opacity,
      dashed: true,
      dashSize: 1,
      gapSize: 1,
      depthTest: false,
      depthWrite: false,
    });
    LineResolutionRegistry.register(material);
    const line = new Line2(new LineGeometry().setPositions([0, 0, 0, 0, 0, 0]), material);
    line.frustumCulled = false;
    line.renderOrder = 4;
    return line;
  }

  private static place(line: Line2, from: Vector3, to: Vector3, color: Color): void {
    (line.geometry as LineGeometry).setPositions([from.x, from.y, from.z, to.x, to.y, to.z]);
    line.computeLineDistances();
    (line.material as LineMaterial).color.copy(color);
  }
}
