import { Vector3, type Camera, type WebGLRenderer } from 'three';
import { lastPointerKind, onPointerKindChange } from '../input/pointer-kind';
import type { BadgeHitTarget } from '../meshes/containers/solved-constraint-meshes';
import { addFrameHook } from '../meshes/frame-hooks';
import type { SceneContext } from '../scene/scene-context';
import type { Box, Placed } from '../ui/value-entry-touch';
import { SceneChrome, type SceneLayout } from './scene-chrome';
import { TouchChips } from './touch-chips';

/** A label as it is drawn: its centre, and the half extents of the upright box around it, client px. */
export type LabelBox = { x: number; y: number; halfWidth: number; halfHeight: number };

/** Clear air between the label's box and the popup. */
const LABEL_GAP_PX = 10;
/**
 * How near the popup comes to the middle of the label at the least, however
 * flat the label is: a fingertip covers some 28 px around the point it taps
 * (what the value editors keep off it too), and it has just tapped the label.
 */
const FINGER_REACH_PX = 32;
/** The popup stays this far inside the scene, and off what lies over it. */
const MARGIN_PX = 8;
/** Pushed aside along the label, the popup keeps at least this much of itself level with it. */
const OVERLAP_PX = 16;
/**
 * What a side other than above is worth: the popup is pushed aside above the
 * label this far before it goes below, and further before it goes beside it,
 * where the geometry the label belongs to is as a rule.
 */
const BELOW_COST_PX = 24;
const BESIDE_COST_PX = 64;

type Span = { start: number; end: number };

/** The start nearest to `ideal` for a stretch `size` long that stays within `room` and off every one of `taken`; null when there is none. */
function nearestFree(ideal: number, size: number, room: Span, taken: Span[]): number | null {
  const last = room.end - size;
  const fits = (start: number) => start >= room.start && start <= last
    && taken.every(({ start: from, end: to }) => start + size <= from || start >= to);
  const candidates = [Math.max(room.start, Math.min(ideal, last)), ...taken.flatMap(({ start, end }) => [start - size, end])].filter(fits);
  return candidates.length === 0
    ? null
    : candidates.reduce((best, start) => (Math.abs(start - ideal) < Math.abs(best - ideal) ? start : best));
}

/**
 * Where a popup of `width` x `height` goes to belong to `label`: centred
 * above it, clear of it and of the finger that has just tapped it; pushed
 * sideways, below it or beside it where something is in the way, or the scene
 * ends, whichever leaves it nearest to that. Null where it has no place: the
 * label itself is out of sight, past the edge or under one of `chrome`, or
 * there is no room next to it.
 */
export function placeBesideLabel(label: LabelBox, width: number, height: number, visible: Box, chrome: readonly Box[]): Placed | null {
  const { x, y } = label;
  const holds = (box: Box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  if (!holds(visible) || chrome.some(holds)) {
    return null;
  }
  const columns: Span = { start: visible.left + MARGIN_PX, end: visible.right - MARGIN_PX };
  const rows: Span = { start: visible.top + MARGIN_PX, end: visible.bottom - MARGIN_PX };
  const reachUp = Math.max(label.halfHeight + LABEL_GAP_PX, FINGER_REACH_PX);
  const reachAside = Math.max(label.halfWidth + LABEL_GAP_PX, FINGER_REACH_PX);

  let best: Placed | null = null;
  let bestCost = Infinity;
  const consider = (cost: number, ideal: number, at: number | null, reach: number, placed: (at: number) => Placed) => {
    if (at === null) {
      return;
    }
    const pushed = Math.abs(at - ideal);
    if (pushed <= reach && cost + pushed < bestCost) {
      best = placed(at);
      bestCost = cost + pushed;
    }
  };
  /** Above or below: the row is given, and the popup slides along it. */
  const inRow = (top: number, cost: number) => {
    if (top < rows.start || top + height > rows.end) {
      return;
    }
    const taken = chrome
      .filter((box) => box.top < top + height + MARGIN_PX && box.bottom > top - MARGIN_PX)
      .map((box) => ({ start: box.left - MARGIN_PX, end: box.right + MARGIN_PX }));
    const ideal = x - width / 2;
    consider(cost, ideal, nearestFree(ideal, width, columns, taken), width / 2 + label.halfWidth - OVERLAP_PX, (left) => ({ left, top }));
  };
  /** Beside: the column is given. */
  const inColumn = (left: number, cost: number) => {
    if (left < columns.start || left + width > columns.end) {
      return;
    }
    const taken = chrome
      .filter((box) => box.left < left + width + MARGIN_PX && box.right > left - MARGIN_PX)
      .map((box) => ({ start: box.top - MARGIN_PX, end: box.bottom + MARGIN_PX }));
    const ideal = y - height / 2;
    consider(cost, ideal, nearestFree(ideal, height, rows, taken), height / 2 + label.halfHeight - OVERLAP_PX, (top) => ({ left, top }));
  };
  inRow(y - reachUp - height, 0);
  inRow(y + reachUp, BELOW_COST_PX);
  inColumn(x + reachAside, BESIDE_COST_PX);
  inColumn(x - reachAside - width, BESIDE_COST_PX);
  return best;
}

const _projected = new Vector3();

/**
 * "Edit" next to the value it edits: a small popup beside the label of
 * the picked dimension, for a finger and a pen. A finger's double tap on a
 * small label is the hard way to its value; a tap that picks it and a button
 * beside it are the easy one. A mouse double-clicks, and sees nothing of it
 * ({@link TouchChips}).
 *
 * It belongs to the label and goes where that goes: with the view as it pans,
 * zooms and turns, with a label that a new render draws elsewhere, with the
 * scene when that changes size. Labels are placed as a frame is drawn, so the
 * popup is too, just after them ({@link addFrameHook}); a frame in which
 * neither the label nor the page around it has changed costs one projection.
 * While the label is out of sight, so is the popup.
 */
export class PickedValuePopup {
  private readonly chips: TouchChips;
  private readonly chrome: SceneChrome;
  private labelOf: (() => BadgeHitTarget | null) | null = null;
  private stopFrames: (() => void) | null = null;
  private stopKind: (() => void) | null = null;
  private target: BadgeHitTarget | null = null;
  /** The label the popup was last placed for, and the page it was placed on; null while there is none in sight. */
  private label: LabelBox | null = null;
  private layout: SceneLayout | null = null;
  private width = 0;
  private height = 0;

  /** @param onPress Asks for the value of the label, whose centre is given, client px. */
  constructor(
    private readonly ctx: SceneContext,
    container: HTMLElement,
    onPress: (at: { clientX: number; clientY: number }) => void,
  ) {
    this.chips = new TouchChips(container, [
      {
        id: 'edit-value',
        label: 'Edit',
        ariaLabel: 'Type a new value for the picked dimension (double-click on it)',
        onPress: () => {
          if (this.label) {
            onPress({ clientX: this.label.x, clientY: this.label.y });
          }
        },
      },
    ], { label: 'Picked dimension', look: 'popup', className: 'z-[111]' });
    this.chrome = new SceneChrome(container, ctx.renderer.domElement, this.chips.element, () => ctx.requestRender());
  }

  /**
   * Stand beside the label `labelOf` answers with, from the next frame on.
   * It is asked at every frame, and answers null while there is to be no
   * popup, for as long as the label is being dragged, say.
   *
   * To be called again after a render, for the popup to be back in the first
   * frame of it: see {@link takeLastTurn}.
   */
  follow(labelOf: () => BadgeHitTarget | null): void {
    this.labelOf = labelOf;
    this.chrome.watch();
    // A mouse is shown nothing; the finger after it is, without the view having moved.
    this.stopKind ??= onPointerKindChange(() => this.ctx.requestRender());
    this.takeLastTurn();
    this.ctx.requestRender();
  }

  /**
   * Labels are placed by the sketch's mesh, in a turn of its own in the frame.
   * A sketch that is drawn anew has a new mesh, whose turn comes after that of
   * whoever was there before it: the popup goes behind it again.
   */
  private takeLastTurn(): void {
    this.stopFrames?.();
    this.stopFrames = addFrameHook((renderer, camera) => this.onFrame(renderer, camera));
  }

  /** There is no picked value any more. */
  release(): void {
    this.stopFrames?.();
    this.stopFrames = null;
    this.stopKind?.();
    this.stopKind = null;
    this.labelOf = null;
    this.target = null;
    this.chrome.unwatch();
    this.hide();
  }

  private onFrame(renderer: WebGLRenderer, camera: Camera): void {
    // A picture of the model is drawn with a renderer and a camera of its own.
    if (renderer !== this.ctx.renderer) {
      return;
    }
    const target = lastPointerKind() === 'mouse' ? null : this.labelOf?.() ?? null;
    if (target && target !== this.target) {
      this.target = target;
      this.takeLastTurn();
      // Which is in the next frame. Asked for once this one is drawn: the
      // scene takes a request made meanwhile as answered by it.
      queueMicrotask(() => this.ctx.requestRender());
    }
    // Not a look at the page before there is a label to place anything by.
    const layout = target ? this.chrome.read() : null;
    const label = layout ? labelBoxOn(layout.canvas, target, camera) : null;
    if (!label) {
      this.hide();
      return;
    }
    const last = this.label;
    if (layout === this.layout && last && last.x === label.x && last.y === label.y
      && last.halfWidth === label.halfWidth && last.halfHeight === label.halfHeight) {
      return;
    }
    if (layout !== this.layout || this.width === 0) {
      this.measure();
    }
    this.label = label;
    this.layout = layout;
    const placed = placeBesideLabel(label, this.width, this.height, layout.visible, layout.chrome);
    if (placed) {
      const { style } = this.chips.element;
      style.left = `${Math.round(placed.left - layout.origin.left)}px`;
      style.top = `${Math.round(placed.top - layout.origin.top)}px`;
    }
    this.chips.setNeeded(placed !== null);
  }

  /** Its size follows the density, as the page around it does. Shown for it, and hidden again within the frame where it has no place. */
  private measure(): void {
    this.chips.setNeeded(true);
    this.width = this.chips.element.offsetWidth;
    this.height = this.chips.element.offsetHeight;
  }

  private hide(): void {
    this.label = null;
    this.layout = null;
    this.chips.setNeeded(false);
  }
}

/** The box of a label as it is drawn on `canvas`: its anchor projected, and the offset the layout parked it at. Null for one that is not drawn. */
function labelBoxOn(canvas: Box, target: BadgeHitTarget, camera: Camera): LabelBox | null {
  if (!target.placement.visible) {
    return null;
  }
  // The frame's own camera, which has moved since the last one was drawn.
  camera.updateMatrixWorld();
  _projected.copy(target.anchorWorld).project(camera);
  if (_projected.z > 1) {
    return null;
  }
  // A label that lies along its line is turned with it.
  const across = Math.abs(Math.cos(target.roll));
  const along = Math.abs(Math.sin(target.roll));
  return {
    x: canvas.left + ((_projected.x + 1) / 2) * (canvas.right - canvas.left) + target.placement.dx,
    y: canvas.top + ((1 - _projected.y) / 2) * (canvas.bottom - canvas.top) + target.placement.dy,
    halfWidth: across * target.halfWidthPx + along * target.halfHeightPx,
    halfHeight: along * target.halfWidthPx + across * target.halfHeightPx,
  };
}
