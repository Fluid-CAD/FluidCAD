// A partial flange's distances, drawn on the model while its dialog is
// open: from the edge's start to the flange, the flange's width, from the
// flange to the edge's end — and a drag arrow at each end of the flange.
//
// The dimensions are a sketch's: the same glyphs through the same mesh
// builder (solved-constraint-meshes), laid out on a plane through the edge
// instead of a sketch's. The arrows are the section view's. Neither moves
// the flange: a typed value or a drag is handed to the dialog's service,
// which writes it into the placement's own fields and previews again.

import { Group, Vector3 } from 'three';
import type { Viewer } from '../../viewer';
import type { PlaneData } from '../../types';
import { themeColors } from '../../scene/theme-colors';
import { addFrameHook } from '../../meshes/frame-hooks';
import { buildSolvedConstraintMeshes, type BadgeHitTarget } from '../../meshes/containers/solved-constraint-meshes';
import type { SolvedGlyphLayout } from '../../meshes/containers/solved-glyph-layout';
import { insideGlyphBox } from '../../meshes/containers/glyph-box';
import { worldUnitsPerPixel } from '../../meshes/screen-scale';
import type { ConstraintGlyph } from '../../sketch-solver-client';
import { formatLengthLabel } from '../../sketch-solver-client/glyphs';
import { resolveGridSpacing } from '../../grid/grid-spacing';
import { currentGridPrefs } from '../../grid/grid-prefs';
import { sceneUnit } from '../../units/scene-unit';
import { roundToUnitDecimals } from '../../units/units';
import { GizmoValueInput } from '../gizmo/gizmo-value-input';
import { SectionArrow } from '../section-view/section-arrow';

type Triple = [number, number, number];

/** The edge a flange grows from and the part of it the flange takes, as its preview answered. */
export type FlangeSpanFrame = {
  /** The edge's start. */
  origin: Triple;
  /** Unit vectors: along the edge from its start, away from the wall in its plane, and out of the wall on the side the flange bends to. */
  along: Triple;
  outward: Triple;
  up: Triple;
  edgeLength: number;
  /** Where the flange starts, from the edge's start, and how wide it is. */
  spanStart: number;
  spanLength: number;
};

/** One of the three distances along the edge. */
export type FlangeSpanDimension = 'start' | 'width' | 'end';

/** What the overlay reads from the flange dialog and writes back to it. */
export type FlangeSpanHost = {
  /** The edge and the span of the current preview; null when there is none to dimension. */
  getEdgeFrame(): FlangeSpanFrame | null;
  /** How much of the edge the flange takes; over the whole of it (`full`) nothing is dimensioned. */
  getPlacementKind(): 'full' | 'centred' | 'start' | 'end' | 'both';
  /** Which distances the placement lets the user change; the others are shown dimmed. */
  editableDimensions(): Record<FlangeSpanDimension, boolean>;
  /** Put one end of the flange `distance` from its end of the edge. */
  setSpanEnd(which: 'start' | 'end', distance: number): void;
  setSpanWidth(width: number): void;
};

/** A drawn dimension: its meshes, its value's pick box, and the frame hook that parks the value. */
type DrawnDimension = {
  which: FlangeSpanDimension;
  value: number;
  editable: boolean;
  group: Group;
  layout: SolvedGlyphLayout | null;
  label: BadgeHitTarget | null;
};

/** How far the dimension lines stand off the edge, as a share of its length. */
const LIFT_FRACTION = 0.14;
/** A read-only dimension is drawn this much fainter than one that can be changed. */
const DIMMED_OPACITY = 0.4;
/** A distance shorter than this share of the edge is not drawn: its arrows and value would only pile up on the flange's end. */
const MIN_DRAWN_FRACTION = 1e-4;
const LABEL_HIT_SLACK_PX = 4;

const CAPTIONS: Record<FlangeSpanDimension, string> = {
  start: 'From start',
  width: 'Width',
  end: 'From end',
};

export class FlangeSpanOverlay {
  private dimensions: DrawnDimension[] = [];
  private layoutHookOff: (() => void) | null = null;
  private readonly valueInput: GizmoValueInput;
  private readonly arrows: Record<'start' | 'end', SectionArrow>;
  /** The distance an end stood at when its drag began; null between drags. */
  private dragFrom: Record<'start' | 'end', number | null> = { start: null, end: null };
  private readonly removers: (() => void)[] = [];
  /** Where the pointer last went down on the viewport, for the click the viewer reports without a position. */
  private lastDown: { x: number; y: number } | null = null;

  constructor(
    private readonly viewer: Viewer,
    private readonly container: HTMLElement,
    private readonly host: FlangeSpanHost,
  ) {
    this.valueInput = new GizmoValueInput(container);
    this.arrows = {
      start: this.makeArrow('start'),
      end: this.makeArrow('end'),
    };
    const onDown = (event: PointerEvent) => {
      this.lastDown = { x: event.clientX, y: event.clientY };
    };
    container.addEventListener('pointerdown', onDown, true);
    this.removers.push(
      () => container.removeEventListener('pointerdown', onDown, true),
      viewer.addClickInterceptor(() => this.handleClick()),
    );
  }

  /** Draw the dimensions and place the arrows for the dialog's current preview; clear them when there is nothing to dimension. */
  refresh(): void {
    const frame = this.host.getEdgeFrame();
    if (!frame || this.host.getPlacementKind() === 'full') {
      this.clear();
      return;
    }
    this.disposeDimensions();
    const editable = this.host.editableDimensions();
    const after = frame.edgeLength - frame.spanStart - frame.spanLength;
    const spans: [FlangeSpanDimension, number, number][] = [
      ['start', 0, frame.spanStart],
      ['width', frame.spanStart, frame.spanStart + frame.spanLength],
      ['end', frame.spanStart + frame.spanLength, frame.edgeLength],
    ];
    const plane = FlangeSpanOverlay.planeOf(frame);
    const scene = this.viewer.sceneContext.scene;
    for (const [which, from, to] of spans) {
      if (to - from <= frame.edgeLength * MIN_DRAWN_FRACTION) {
        continue;
      }
      const drawn = FlangeSpanOverlay.draw(which, from, to, frame.edgeLength * LIFT_FRACTION, plane, editable[which]);
      scene.add(drawn.group);
      this.dimensions.push(drawn);
    }
    // Each value is a screen-space sprite its layout parks every frame.
    this.layoutHookOff ??= addFrameHook((renderer, camera) => {
      for (const dimension of this.dimensions) {
        dimension.layout?.update(renderer, camera);
      }
    });
    const at = (distance: number) => new Vector3(
      frame.origin[0] + frame.along[0] * distance,
      frame.origin[1] + frame.along[1] * distance,
      frame.origin[2] + frame.along[2] * distance,
    );
    const along = new Vector3(...frame.along);
    // Each arrow points away from the flange, along the edge.
    this.arrows.start.show(at(frame.spanStart), along.clone().negate());
    this.arrows.end.show(at(frame.edgeLength - after), along);
    this.viewer.sceneContext.requestRender();
  }

  /** Take everything off the model: the dialog closed, or the flange takes its whole edge. */
  clear(): void {
    this.valueInput.hide();
    this.arrows.start.hide();
    this.arrows.end.hide();
    this.dragFrom = { start: null, end: null };
    if (this.dimensions.length === 0) {
      return;
    }
    this.disposeDimensions();
    this.layoutHookOff?.();
    this.layoutHookOff = null;
    this.viewer.sceneContext.requestRender();
  }

  dispose(): void {
    this.clear();
    this.arrows.start.dispose();
    this.arrows.end.dispose();
    for (const remove of this.removers) {
      remove();
    }
  }

  /** The drawn dimensions, by which distance each is: what is on the model right now. */
  drawnDimensions(): { which: FlangeSpanDimension; value: number; editable: boolean }[] {
    return this.dimensions.map(({ which, value, editable }) => ({ which, value, editable }));
  }

  /** Open the value of the dimension `which` for typing, at a point of the viewport. */
  editDimension(which: FlangeSpanDimension, clientX: number, clientY: number): boolean {
    const dimension = this.dimensions.find(drawn => drawn.which === which);
    if (!dimension || !dimension.editable) {
      return false;
    }
    this.valueInput.show({
      label: CAPTIONS[which],
      unit: sceneUnit.current,
      clientX,
      clientY,
      // A dimension tapped to be typed: it takes the focus under a finger too.
      intent: 'edit',
      variables: [],
      initial: dimension.value,
      onValue: value => this.commit(which, value),
    });
    return true;
  }

  /**
   * The plane the dimensions are laid out on: through the edge, x along it,
   * y away from the wall — so the dimension lines lie beside the part, in
   * the plane of the wall the flange grows from.
   */
  private static planeOf(frame: FlangeSpanFrame): PlaneData {
    const vec = (triple: Triple) => ({ x: triple[0], y: triple[1], z: triple[2] });
    const origin = vec(frame.origin);
    return {
      origin,
      center: origin,
      xDirection: vec(frame.along),
      yDirection: vec(frame.outward),
      normal: { x: -frame.up[0], y: -frame.up[1], z: -frame.up[2] },
    };
  }

  /** One dimension from `from` to `to` along the edge, its line `lift` off it, with witness lines back to the edge. */
  private static draw(which: FlangeSpanDimension, from: number, to: number, lift: number, plane: PlaneData, editable: boolean): DrawnDimension {
    const value = to - from;
    const base = { color: 'normal' as const, refEntityIds: [] };
    const glyphs: ConstraintGlyph[] = [
      {
        ...base,
        type: 'leader',
        from: [from, lift],
        to: [to, lift],
        arrows: 'both',
        extensions: [[[from, lift], [from, 0]], [[to, lift], [to, 0]]],
      },
      {
        ...base,
        type: 'text',
        label: formatLengthLabel(roundToUnitDecimals(value, sceneUnit.current)),
        at: [(from + to) / 2, lift],
        offsetDir: [0, 1],
        alongDir: [1, 0],
        style: 'span',
        slideRange: value / 2,
        leader: [[from, lift], [to, lift]],
      },
    ];
    const visuals = buildSolvedConstraintMeshes({ plane, entities: new Map() }, glyphs);
    const group = new Group();
    group.userData.isMetaShape = true;
    for (const child of visuals.groups) {
      group.add(child);
    }
    if (!editable) {
      FlangeSpanOverlay.dim(group);
    }
    return { which, value, editable, group, layout: visuals.layout, label: visuals.hitTargets[0] ?? null };
  }

  /** Draw a dimension the placement does not let the user change fainter than the ones it does. */
  private static dim(group: Group): void {
    group.traverse((child) => {
      const material = (child as unknown as { material?: { color?: { set(c: unknown): void }; opacity: number; transparent: boolean } }).material;
      if (material) {
        material.color?.set(themeColors.metaEdgeColor);
        material.transparent = true;
        material.opacity = Math.min(material.opacity, DIMMED_OPACITY);
      }
    });
  }

  private disposeDimensions(): void {
    const scene = this.viewer.sceneContext.scene;
    for (const dimension of this.dimensions) {
      dimension.layout?.dispose();
      scene.remove(dimension.group);
      dimension.group.traverse((child) => {
        // Textures are shared through the badge-texture cache; material
        // disposal deliberately leaves them alive.
        const mesh = child as unknown as { geometry?: { dispose?(): void }; material?: { dispose?(): void } };
        mesh.geometry?.dispose?.();
        mesh.material?.dispose?.();
      });
    }
    this.dimensions = [];
  }

  /** A click on the viewport: one on a dimension's value opens it for typing, and is not a pick of what lies under it. */
  private handleClick(): boolean {
    const down = this.lastDown;
    if (!down) {
      return false;
    }
    const hit = this.dimensionAt(down.x, down.y);
    return hit !== null && this.editDimension(hit.which, down.x, down.y);
  }

  /** The editable dimension whose value is drawn under a point of the viewport. */
  private dimensionAt(clientX: number, clientY: number): DrawnDimension | null {
    const ctx = this.viewer.sceneContext;
    const rect = ctx.renderer.domElement.getBoundingClientRect();
    for (const dimension of this.dimensions) {
      const label = dimension.label;
      if (!dimension.editable || !label || !label.placement.visible) {
        continue;
      }
      const projected = label.anchorWorld.clone().project(ctx.camera);
      const x = rect.left + (projected.x + 1) / 2 * rect.width + label.placement.dx;
      const y = rect.top + (1 - projected.y) / 2 * rect.height + label.placement.dy;
      if (insideGlyphBox(clientX - x, clientY - y, label, LABEL_HIT_SLACK_PX)) {
        return dimension;
      }
    }
    return null;
  }

  private commit(which: FlangeSpanDimension, value: number): void {
    if (!Number.isFinite(value) || value < 0) {
      return;
    }
    const rounded = roundToUnitDecimals(value, sceneUnit.current);
    if (which === 'width') {
      this.host.setSpanWidth(rounded);
    } else {
      this.host.setSpanEnd(which, rounded);
    }
  }

  private makeArrow(which: 'start' | 'end'): SectionArrow {
    return new SectionArrow(this.viewer, this.container, {
      onDrag: delta => this.drag(which, delta),
      onCommit: (delta) => {
        this.drag(which, delta);
        this.dragFrom[which] = null;
      },
      onCancel: () => {
        const from = this.dragFrom[which];
        this.dragFrom[which] = null;
        if (from !== null) {
          this.host.setSpanEnd(which, from);
        }
      },
      currentOffset: () => this.distanceOf(which) ?? 0,
      onCommitAbsolute: value => this.commit(which, value),
    }, { labels: { delta: CAPTIONS[which], absolute: CAPTIONS[which] }, pixelSize: 84 });
  }

  /** How far the flange's `which` end lies from its end of the edge, in the current preview. */
  private distanceOf(which: 'start' | 'end'): number | null {
    const frame = this.host.getEdgeFrame();
    if (!frame) {
      return null;
    }
    return which === 'start' ? frame.spanStart : frame.edgeLength - frame.spanStart - frame.spanLength;
  }

  /**
   * An end dragged `delta` along its arrow, away from the flange, since the
   * drag began: its distance from the edge's end shrinks by as much, snapped
   * to the grid's step and kept on the edge, short of the flange's other end.
   */
  private drag(which: 'start' | 'end', delta: number): void {
    const frame = this.host.getEdgeFrame();
    if (!frame) {
      return;
    }
    this.dragFrom[which] ??= this.distanceOf(which);
    const from = this.dragFrom[which]!;
    const step = this.gridStep();
    const other = which === 'start'
      ? frame.edgeLength - frame.spanStart - frame.spanLength
      : frame.spanStart;
    const most = Math.max(0, frame.edgeLength - other - step);
    const snapped = Math.round((from - delta) / step) * step;
    const distance = roundToUnitDecimals(Math.min(most, Math.max(0, snapped)), sceneUnit.current);
    if (distance !== this.distanceOf(which)) {
      this.host.setSpanEnd(which, distance);
    }
  }

  /** The drawn grid's pitch at this zoom: what a dragged end snaps to. */
  private gridStep(): number {
    const ctx = this.viewer.sceneContext;
    const rect = ctx.renderer.domElement.getBoundingClientRect();
    const camera = ctx.camera as { isOrthographicCamera?: boolean };
    const focus = camera.isOrthographicCamera ? undefined : ctx.cameraControls.getTarget(new Vector3());
    return resolveGridSpacing(sceneUnit.current, worldUnitsPerPixel(ctx.camera, rect.height, focus), currentGridPrefs()).minor;
  }
}
