import { Camera, Mesh, Quaternion, Raycaster, Scene, Vector3 } from 'three';
import type { VariableInfo } from '../../ui/expression-core';
import type { ValueEntryIntent } from '../../ui/expression-input';
import { GizmoDragSession, GizmoDelta, GizmoHandleId } from './gizmo-session';
import { GIZMO_UNITS, GizmoHandleFactory, GizmoHandleOptions, GizmoHandleRecord, GizmoHandleSet } from './gizmo-geometry';
import { GizmoExpressionCommit, GizmoValueInput } from './gizmo-value-input';
import { applyConstantPixelSize } from '../../meshes/screen-scale';
import { isReplayedPress, isSecondaryTouch, replayPress } from '../../input/drag-session';
import { pickRadiusScale, pointerKindOf, type PointerKind } from '../../input/pointer-kind';
import { TouchChips } from '../touch-chips';

export type GizmoAxisHandleId = 'tx' | 'ty' | 'tz';
export type GizmoRingHandleId = 'rx' | 'ry' | 'rz';
/** Handles whose click arms an absolute-value input: arrows (a coordinate)
 *  and rings (a ZYX euler angle). */
export type GizmoTypableHandleId = GizmoAxisHandleId | GizmoRingHandleId;

/** What a clicked arrow's or ring's absolute-value input opens on. */
export type GizmoAxisTypingContext = {
  /** The current absolute value: a coordinate in the gizmo frame (arrows)
   *  or a ZYX euler component in degrees (rings). */
  value: number;
  /** Resolves with the axis' exact source expression text, or null; seeds
   *  the field once read (unless the user is already typing). */
  sourceExpression?: Promise<string | null>;
};

/**
 * The slice of the viewport a gizmo needs — satisfied by SceneContext-backed
 * hosts in any scene (assembly today; part-scene translate()/curve tooling
 * later). Camera and raycaster are accessor-shaped because `switchCamera`
 * rebuilds them: never cache either.
 */
export type GizmoHost = {
  scene: Scene;
  /** Floating value input parent (#fluidcad-viewer). */
  overlayContainer: HTMLElement;
  /**
   * Capture-phase pointer listeners land here. An ancestor of the canvas —
   * its capture listeners run before every canvas-level listener (assembly
   * drag, camera-controls), which is what lets a handle hit claim the
   * gesture with stopImmediatePropagation before anyone else moves.
   */
  interactionRoot: HTMLElement;
  canvas: HTMLElement;
  getCamera(): Camera;
  createPickingRaycaster(ndcX: number, ndcY: number): Raycaster;
  requestRender(): void;
};

export type GizmoCallbacks = {
  /** The pointer crossed the drag threshold on a handle. */
  onDragStart(handle: GizmoHandleId): void;
  /** Live update — every pointermove past the threshold, or a typed preview. */
  onDragUpdate(delta: GizmoDelta): void;
  /** The gesture committed: pointer release, or Enter on the value input. */
  onCommit(delta: GizmoDelta, source: 'drag' | 'typed'): void;
  /** The gesture was cancelled after movement — revert to the start pose. */
  onCancel(): void;
  /**
   * Absolute-value typing on the translate arrows and rotate rings: with
   * both hooks provided, a click on tx/ty/tz/rx/ry/rz opens the input at
   * the axis' current absolute value (full expression semantics, seeded
   * with its source text) and commits through `onCommitAxisExpression`
   * instead of a delta. Hosts that omit them keep the delta-from-zero
   * click flow.
   */
  getAxisTypingContext?(handle: GizmoTypableHandleId): GizmoAxisTypingContext | null;
  onCommitAxisExpression?(handle: GizmoTypableHandleId, commit: GizmoExpressionCommit): void;
};

export type GizmoOptions = {
  handles?: GizmoHandleOptions;
  /** On-screen size of the whole triad (default 96 px). */
  pixelSize?: number;
  /** Identifiers the value input may reference; default none. */
  variables?: () => VariableInfo[];
  /**
   * Value-input captions per handle, replacing the axis names — a host
   * whose one arrow means something other than a coordinate (a section
   * view's offset) names it. `delta` captions the drag/typed-delta pill,
   * `absolute` the click-to-type one.
   */
  labels?: Partial<Record<GizmoHandleId, { delta?: string; absolute?: string }>>;
};

const INPUT_LABELS: Record<GizmoHandleId, string> = {
  tx: 'dX', ty: 'dY', tz: 'dZ',
  pxy: 'dXY', pyz: 'dYZ', pxz: 'dXZ',
  rx: 'dRx', ry: 'dRy', rz: 'dRz',
  center: 'dView',
};

/** Absolute-mode labels — the coordinate/angle itself, not a delta. */
const ABSOLUTE_INPUT_LABELS: Record<GizmoTypableHandleId, string> = {
  tx: 'X', ty: 'Y', tz: 'Z',
  rx: 'Rx', ry: 'Ry', rz: 'Rz',
};

function isTypableHandle(handle: GizmoHandleId): handle is GizmoTypableHandleId {
  return handle in ABSOLUTE_INPUT_LABELS;
}

/** Ring hits win over arrow hits within this many gizmo units of depth. */
const RING_TIE_BREAK_UNITS = 0.5;

/** How far past the triad's reach its chip row sits, and off the canvas edges, CSS px. */
const CHIPS_GAP_PX = 12;

/**
 * A host-agnostic OnShape-style transform triad. The core owns rendering,
 * hover, the pointer claim protocol, drag math and the floating value input;
 * it reports pose *deltas* relative to gesture start and never moves
 * anything itself — the host applies deltas, decides persistence, and calls
 * `setPosition` with wherever its target actually ended up.
 */
export class TransformGizmo {
  private readonly host: GizmoHost;
  private readonly callbacks: GizmoCallbacks;
  private readonly handleOptions: GizmoHandleOptions;
  private readonly pixelSize: number;
  private readonly variables: () => VariableInfo[];
  private readonly labels: NonNullable<GizmoOptions['labels']>;
  private readonly valueInput: GizmoValueInput;

  private built: GizmoHandleSet | null = null;
  private readonly orientation = new Quaternion();
  /** Handles the host has switched off — hidden and unpickable. */
  private readonly disabledHandles = new Set<GizmoHandleId>();

  private session: GizmoDragSession | null = null;
  /**
   * The pointer holding a handle — the one that pressed it, and the only one
   * whose moves, release and cancel are the gesture's. Null between gestures
   * and while typing, when no pointer is held.
   */
  private sessionPointerId: number | null = null;
  /** What kind of pointer that is: it sets the slop, and whether the Snap chip applies. */
  private sessionKind: PointerKind = 'mouse';
  /** Where the pointer that holds the handle pressed, client px. */
  private pressX = 0;
  private pressY = 0;
  private lastMoveX = Number.NaN;
  private lastMoveY = Number.NaN;

  private hovered: GizmoHandleRecord | null = null;
  private recentInteraction = false;
  /**
   * The pointer whose release still belongs to a gesture that has already
   * ended (a drag the host refused, a value typed mid-drag): that release
   * must not read as a click. Null when none is owed.
   */
  private suppressPointerUpOf: number | null = null;

  /**
   * The on-screen twins of the gesture's two keys, for a finger or a pen:
   * Snap for holding Shift, Cancel for Escape. See {@link TouchChips} for
   * when they show.
   */
  private readonly chips: TouchChips;
  /**
   * Snap latched on by its chip. A latch, not a hold: the other hand cannot
   * hold a chip down while a pen drags. It applies to the drags of fingers
   * and pens only — a mouse sees no chip, and snaps on Shift as ever.
   */
  private snapLatched = false;
  private chipsLeft = Number.NaN;
  private chipsTop = Number.NaN;

  constructor(host: GizmoHost, callbacks: GizmoCallbacks, options: GizmoOptions = {}) {
    this.host = host;
    this.callbacks = callbacks;
    this.handleOptions = options.handles ?? {};
    this.pixelSize = options.pixelSize ?? 96;
    this.variables = options.variables ?? (() => []);
    this.labels = options.labels ?? {};
    this.valueInput = new GizmoValueInput(host.overlayContainer);
    this.chips = new TouchChips(host.overlayContainer, [
      {
        id: 'snap',
        label: 'Snap',
        ariaLabel: 'Snap drags to whole units and 5° steps (holding Shift)',
        toggle: true,
        onPress: () => this.setSnapLatched(!this.snapLatched),
      },
      {
        id: 'cancel',
        label: 'Cancel',
        ariaLabel: 'Cancel this drag or value (Escape)',
        onPress: () => this.cancelGesture(),
      },
    ], { label: 'Transform handle', className: 'z-[1000]' });
    this.chips.onShow = () => this.placeChips();
    this.syncChips();
    this.attachListeners();
  }

  // -------------------------------------------------------------------------
  // Public surface
  // -------------------------------------------------------------------------

  show(position: Vector3, orientation?: Quaternion): void {
    const set = this.ensureBuilt();
    this.endSession({ notifyCancel: this.isDragging() });
    this.orientation.copy(orientation ?? new Quaternion());
    set.root.quaternion.copy(this.orientation);
    set.root.position.copy(position);
    set.root.visible = true;
    this.syncChips();
    this.host.requestRender();
  }

  hide(): void {
    if (!this.built || !this.built.root.visible) {
      this.endSession({ notifyCancel: this.isDragging() });
      return;
    }
    this.endSession({ notifyCancel: this.isDragging() });
    this.setHovered(null);
    this.built.root.visible = false;
    this.syncChips();
    this.host.requestRender();
  }

  /**
   * Show only these handles; the rest are hidden and unpickable until the
   * next call. Hosts use it to drop the handles their target's constraints
   * leave useless (a hinged part keeps its ring, loses the arrows). Sticky
   * across show()/hide() — a host that never calls it gets every handle.
   * Callers apply it between gestures: a handle mid-drag is not hidden.
   */
  setEnabledHandles(enabled: ReadonlySet<GizmoHandleId>): void {
    const set = this.ensureBuilt();
    const active = this.session?.handle ?? null;
    this.disabledHandles.clear();
    for (const handle of set.handles) {
      const on = enabled.has(handle.id) || handle.id === active;
      handle.group.visible = on;
      if (!on) {
        this.disabledHandles.add(handle.id);
      }
    }
    if (this.hovered && this.disabledHandles.has(this.hovered.id)) {
      this.setHovered(null);
    }
    this.host.requestRender();
  }

  /** Re-anchor as the host's target moves (solver clamps, re-renders). */
  setPosition(position: Vector3): void {
    if (!this.built) {
      return;
    }
    this.built.root.position.copy(position);
    this.placeChips();
    this.host.requestRender();
  }

  get isVisible(): boolean {
    return this.built?.root.visible === true;
  }

  /** True from threshold crossing until release/commit/cancel. */
  isDragging(): boolean {
    return this.session !== null && this.session.state === 'dragging';
  }

  /** Any gesture in flight — pending click, active drag, or typing mode. */
  get hasActiveGesture(): boolean {
    return this.session !== null;
  }

  /** Hover-suppression hook for the viewer (any handle under the pointer). */
  isPointerOverHandle(): boolean {
    return this.hovered !== null || this.session !== null;
  }

  /**
   * Self-clearing flag: the last gesture was a claimed gizmo interaction, so
   * the compat click that follows must not run selection. The viewer's
   * click-interceptor hook consumes this.
   */
  consumeRecentInteraction(): boolean {
    const was = this.recentInteraction;
    this.recentInteraction = false;
    return was;
  }

  cancelActiveDrag(): void {
    if (!this.session) {
      return;
    }
    this.endSession({ notifyCancel: this.isDragging() });
  }

  /** Whether the Snap chip is latched on (drags of fingers and pens snap). */
  get isSnapLatched(): boolean {
    return this.snapLatched;
  }

  /** Latch snapping on or off — what a tap on the Snap chip does. */
  setSnapLatched(on: boolean): void {
    this.snapLatched = on;
    this.chips.setPressed('snap', on);
  }

  dispose(): void {
    this.detachListeners();
    this.endSession({ notifyCancel: false });
    this.valueInput.hide();
    this.chips.dispose();
    if (this.built) {
      this.host.scene.remove(this.built.root);
      this.built.root.traverse((child) => {
        const mesh = child as Mesh;
        mesh.geometry?.dispose?.();
        const material = mesh.material as { dispose?: () => void } | undefined;
        material?.dispose?.();
      });
      this.built = null;
    }
  }

  // -------------------------------------------------------------------------
  // Construction
  // -------------------------------------------------------------------------

  private ensureBuilt(): GizmoHandleSet {
    if (this.built) {
      return this.built;
    }
    const set = GizmoHandleFactory.build(this.handleOptions);
    // The root's own position vector is handed to the screen-scale hook and
    // must stay identity-mapped for the closure to track it — setPosition
    // mutates it with copy(), never reassigns.
    applyConstantPixelSize(set.scaleHost, set.root, set.root.position, this.pixelSize, GIZMO_UNITS);
    // The chip row stands beside the triad and has to follow it as the camera
    // moves: the same per-frame hook that keeps the triad's size re-seats it
    // (a no-op while the row is hidden, which is always under a mouse).
    const rescale = set.scaleHost.onBeforeRender;
    set.scaleHost.onBeforeRender = (...args) => {
      rescale.apply(set.scaleHost, args);
      this.placeChips();
    };
    set.root.visible = false;
    this.host.scene.add(set.root);
    this.built = set;
    return set;
  }

  // -------------------------------------------------------------------------
  // Pointer claim protocol
  // -------------------------------------------------------------------------

  private attachListeners(): void {
    const root = this.host.interactionRoot;
    root.addEventListener('pointerdown', this.handlePointerDown, true);
    root.addEventListener('pointermove', this.handlePointerMove, true);
    root.addEventListener('pointerup', this.handlePointerUp, true);
    root.addEventListener('pointercancel', this.handlePointerCancel, true);
    root.addEventListener('lostpointercapture', this.handleLostPointerCapture, true);
    window.addEventListener('keydown', this.handleKeyDown);
  }

  private detachListeners(): void {
    const root = this.host.interactionRoot;
    root.removeEventListener('pointerdown', this.handlePointerDown, true);
    root.removeEventListener('pointermove', this.handlePointerMove, true);
    root.removeEventListener('pointerup', this.handlePointerUp, true);
    root.removeEventListener('pointercancel', this.handlePointerCancel, true);
    root.removeEventListener('lostpointercapture', this.handleLostPointerCapture, true);
    window.removeEventListener('keydown', this.handleKeyDown);
  }

  private handlePointerDown = (e: PointerEvent) => {
    // A press sent again to hand a finger on to the camera: nobody's to
    // claim, and no new gesture.
    if (isReplayedPress(e)) {
      return;
    }
    this.recentInteraction = false;
    // A fresh press of the pointer whose release was owed ends the debt (a
    // missed release must not leak into the next gesture). Another pointer
    // landing meanwhile — a second finger — leaves it standing.
    if (this.suppressPointerUpOf === e.pointerId) {
      this.suppressPointerUpOf = null;
    }
    if (e.button !== 0 || !this.isVisible) {
      return;
    }
    if (this.session) {
      // A canvas click while the typed-value field is armed abandons typing
      // (clicks inside the input never reach here — it stops their
      // propagation) and falls through so the same click can grab another
      // handle or proceed to selection. A value typed with a finger or a pen
      // is not abandoned to a tap: the field's own two buttons answer it, and
      // the press goes by with the field left open.
      if (
        this.session.state === 'typing' && e.target === this.host.canvas
        && !this.valueInput.keepsTypedValueOn(e)
      ) {
        this.endSession({ notifyCancel: false });
      } else {
        // Another pointer on the canvas while one holds a handle.
        if (
          this.sessionPointerId !== null
          && e.pointerId !== this.sessionPointerId
          && e.target === this.host.canvas
        ) {
          this.meetSecondPointer(e);
        }
        return;
      }
    }
    if (e.target !== this.host.canvas) {
      return;
    }
    // A finger landing while another is already down is the second finger of
    // a pinch or a two-finger pan, even when it lands on a handle: the
    // camera's, never a grab.
    if (isSecondaryTouch(e)) {
      return;
    }
    const kind = pointerKindOf(e);
    const raycaster = this.raycasterFor(e);
    const record = this.pickHandle(raycaster, kind);
    if (!record) {
      return;
    }

    const camera = this.host.getCamera();
    const viewDir = new Vector3();
    camera.getWorldDirection(viewDir);

    this.session = new GizmoDragSession({
      handle: record.id,
      origin: this.built!.root.position,
      orientation: this.orientation,
      startRay: raycaster.ray,
      viewDir,
      downX: e.clientX,
      downY: e.clientY,
      pointerKind: kind,
    });
    this.sessionPointerId = e.pointerId;
    this.sessionKind = kind;
    this.pressX = e.clientX;
    this.pressY = e.clientY;
    this.lastMoveX = Number.NaN;
    this.lastMoveY = Number.NaN;
    this.setHovered(record);
    this.host.canvas.setPointerCapture(e.pointerId);
    // Claim the gesture before the assembly drag and camera-controls see it.
    // No preventDefault. The viewer no longer reads the mouse events that
    // follow a press (input/viewer-gestures.ts), but cancelling the press
    // also cancels what a press does by default — it takes the focus off a
    // field that is being typed in — and the handlers that still listen to
    // those mouse events on this canvas (the sketcher's, the text tool's
    // path pick) would stop hearing a press made here. Same contract as the
    // assembly drag.
    e.stopImmediatePropagation();
  };

  /**
   * Another pointer pressed the canvas while one holds a handle (the press
   * still pending, or the drag in flight). The part drag's rule
   * (scene/assembly-controller.ts), for the same reasons:
   *
   * A second FINGER beside a finger is a camera gesture: two fingers pinch
   * and pan. The drag is put back and both fingers go to the camera — the
   * first by a replayed press, since the claim stopped the camera from ever
   * learning it was down, and the second by being let through.
   *
   * Any other pair keeps the handle with its pointer and gives the newcomer
   * nothing: the palm under a pen that is dragging a handle must neither
   * start a part drag nor turn the view under it.
   */
  private meetSecondPointer(e: PointerEvent): void {
    if (this.sessionKind !== 'touch' || pointerKindOf(e) !== 'touch') {
      e.stopImmediatePropagation();
      return;
    }
    const first = {
      pointerId: this.sessionPointerId!,
      pointerType: 'touch',
      // Where the finger is now, not where it pressed: the camera measures
      // the pinch from here.
      clientX: Number.isNaN(this.lastMoveX) ? this.pressX : this.lastMoveX,
      clientY: Number.isNaN(this.lastMoveY) ? this.pressY : this.lastMoveY,
    };
    this.cancelGesture();
    replayPress(this.host.canvas, first);
  }

  private handlePointerMove = (e: PointerEvent) => {
    if (!this.session) {
      this.updateHover(e);
      return;
    }
    if (this.session.state === 'typing') {
      return;
    }
    // Only the pointer that pressed the handle drags it. Without this the
    // part jumped between two fingers, each move taken for the drag.
    if (e.pointerId !== this.sessionPointerId) {
      return;
    }
    if (e.clientX === this.lastMoveX && e.clientY === this.lastMoveY) {
      e.stopImmediatePropagation();
      return;
    }
    this.lastMoveX = e.clientX;
    this.lastMoveY = e.clientY;

    const wasDragging = this.session.state === 'dragging';
    // Shift held, or — for a finger or a pen, which have no Shift — the Snap
    // chip latched.
    const snap = e.shiftKey || (this.snapLatched && this.sessionKind !== 'mouse');
    const delta = this.session.update(this.raycasterFor(e).ray, e.clientX, e.clientY, snap);
    if (!wasDragging && this.session.state === 'dragging') {
      this.beginDragVisuals();
      if (!this.session) {
        // The host refused the drag as it began (cancelActiveDrag from
        // onDragStart). The gesture is still the gizmo's: its release must
        // not read as a click on whatever lies under the pointer.
        this.suppressPointerUpOf = e.pointerId;
        e.stopImmediatePropagation();
        return;
      }
    }
    if (delta) {
      this.callbacks.onDragUpdate(delta);
      this.valueInput.updateLiveValue(this.session.readoutValue);
    }
    e.stopImmediatePropagation();
  };

  private handlePointerUp = (e: PointerEvent) => {
    if (!this.session) {
      if (this.suppressPointerUpOf === e.pointerId) {
        this.suppressPointerUpOf = null;
        this.recentInteraction = true;
        e.stopImmediatePropagation();
      }
      return;
    }
    if (this.session.state === 'typing') {
      // No pointer is held while typing, and a release anywhere else on the
      // page dismisses the field, as it always has. Two releases are not
      // "anywhere else": one on the chips, whose click is about to act (the
      // Snap chip must not close the field it sits beside), and a finger's
      // or a pen's inside the field itself — a tap there places the caret
      // and asks for the keyboard. Nor does a finger's or a pen's release
      // dismiss a field that holds a typed value, wherever it lands: its own
      // two buttons do that.
      if (
        this.chips.element.contains(e.target as Node | null)
        || (pointerKindOf(e) !== 'mouse' && this.valueInput.containsElement(e.target))
        || this.valueInput.keepsTypedValueOn(e)
      ) {
        return;
      }
    } else if (e.pointerId !== this.sessionPointerId) {
      // Another pointer lifting — the second finger, the palm — ends nothing:
      // it used to commit the drag under the finger still holding the handle.
      return;
    }
    this.releaseCapture();
    const session = this.session;
    const outcome = session.release();
    this.recentInteraction = true;

    if (outcome.kind === 'commit') {
      this.callbacks.onCommit(outcome.delta, 'drag');
      this.endSession({ notifyCancel: false });
    } else if (outcome.kind === 'typing') {
      if (!this.showAbsoluteValueInput(session)) {
        // The handle was clicked to type its value, not dragged: an edit.
        this.showValueInput(session, 0, 'edit');
      }
      this.syncChips();
    } else {
      this.endSession({ notifyCancel: session.state === 'dragging' });
    }
    e.stopImmediatePropagation();
  };

  /**
   * The browser took the pointer away — a palm it rejected, a system
   * gesture. Never a drop: a drag in flight goes back to where it started.
   * Only the pointer holding the handle can cancel the gesture.
   */
  private handlePointerCancel = (e: PointerEvent) => {
    if (!this.session || e.pointerId !== this.sessionPointerId) {
      return;
    }
    this.releaseCapture();
    this.endSession({ notifyCancel: this.isDragging() });
    this.recentInteraction = true;
    e.stopImmediatePropagation();
  };

  /**
   * The capture went to someone else mid-gesture: the release will never be
   * heard here, so the gesture ends as a cancelled one does. The event also
   * follows every release of the gizmo's own — by then
   * {@link sessionPointerId} is already null and this is a no-op.
   */
  private handleLostPointerCapture = (e: PointerEvent) => {
    if (!this.session || e.pointerId !== this.sessionPointerId || e.target !== this.host.canvas) {
      return;
    }
    this.sessionPointerId = null;
    this.endSession({ notifyCancel: this.isDragging() });
    this.recentInteraction = true;
  };

  private handleKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') {
      return;
    }
    this.cancelGesture();
  };

  /**
   * Escape, and the Cancel chip that stands in for it: end the gesture in
   * flight. The value input's own Escape handler already hid it and let the
   * event propagate here; a drag past the threshold reverts, a typing-armed
   * click just ends.
   */
  private cancelGesture(): void {
    if (!this.session) {
      return;
    }
    this.releaseCapture();
    this.endSession({ notifyCancel: this.isDragging() });
    this.recentInteraction = true;
  }

  // -------------------------------------------------------------------------
  // Session plumbing
  // -------------------------------------------------------------------------

  private beginDragVisuals(): void {
    const session = this.session!;
    this.applyDragDim(session.handle);
    this.host.canvas.style.cursor = 'grabbing';
    this.callbacks.onDragStart(session.handle);
    if (this.session !== session) {
      return;
    }
    this.showValueInput(session, session.readoutValue);
    this.syncChips();
  }

  private showValueInput(session: GizmoDragSession, initial: number, intent?: ValueEntryIntent): void {
    const projected = this.projectOriginToClient();
    this.valueInput.show({
      intent,
      label: this.labels[session.handle]?.delta ?? INPUT_LABELS[session.handle],
      unit: session.inputKind,
      clientX: projected.clientX,
      clientY: projected.clientY,
      variables: this.variables(),
      initial,
      onValue: (value) => this.commitTypedValue(value),
    });
  }

  /**
   * A clicked translate arrow or rotate ring opens on the axis' absolute
   * source value when the host supports it. False falls back to the delta
   * flow (hosts without the hooks, or no context for this gesture).
   */
  private showAbsoluteValueInput(session: GizmoDragSession): boolean {
    const handle = session.handle;
    const { getAxisTypingContext, onCommitAxisExpression } = this.callbacks;
    if (!isTypableHandle(handle) || !getAxisTypingContext || !onCommitAxisExpression) {
      return false;
    }
    const context = getAxisTypingContext(handle);
    if (!context) {
      return false;
    }
    const projected = this.projectOriginToClient();
    this.valueInput.showAbsolute({
      label: this.labels[handle]?.absolute ?? ABSOLUTE_INPUT_LABELS[handle],
      unit: session.inputKind,
      clientX: projected.clientX,
      clientY: projected.clientY,
      variables: this.variables(),
      initial: context.value,
      sourceExpression: context.sourceExpression,
      onCommit: (commit) => {
        if (!this.session) {
          return;
        }
        onCommitAxisExpression(handle, commit);
        this.endSession({ notifyCancel: false });
      },
    });
    return true;
  }

  private commitTypedValue(value: number): void {
    const session = this.session;
    if (!session) {
      return;
    }
    const delta = session.typedDelta(value);
    if (!delta) {
      return;
    }
    // A typed commit can land mid-drag (Enter while the button is still
    // down); the trailing pointerup then belongs to this gesture and must
    // not read as a fresh click.
    if (session.state === 'dragging') {
      this.suppressPointerUpOf = this.sessionPointerId;
      this.releaseCapture();
    }
    this.callbacks.onCommit(delta, 'typed');
    this.endSession({ notifyCancel: false });
  }

  private endSession(opts: { notifyCancel: boolean }): void {
    if (opts.notifyCancel) {
      this.callbacks.onCancel();
    }
    this.session = null;
    this.sessionPointerId = null;
    this.valueInput.hide();
    this.clearDragDim();
    this.host.canvas.style.cursor = '';
    this.setHovered(null);
    this.syncChips();
    this.host.requestRender();
  }

  // -------------------------------------------------------------------------
  // On-screen keys
  // -------------------------------------------------------------------------

  /**
   * The chip row follows the triad's state: up while the triad is (Snap has
   * to be latched BEFORE the drag it applies to), with Cancel added once
   * there is something to cancel — a drag past its slop, or an open value.
   */
  private syncChips(): void {
    this.chips.setChipShown('cancel', this.session !== null && this.session.state !== 'pending');
    this.chips.setNeeded(this.isVisible);
    this.placeChips();
  }

  /**
   * Seat the chip row above the triad, centered on its origin and clear of
   * its reach — above, because the hand on a handle comes from below — or
   * under it where the canvas leaves no room above. Kept on the canvas.
   */
  private placeChips(): void {
    if (!this.chips.isShown || !this.built) {
      return;
    }
    const el = this.chips.element;
    const origin = this.projectOriginToClient();
    const canvas = this.host.canvas.getBoundingClientRect();
    const container = this.host.overlayContainer.getBoundingClientRect();
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const reach = this.pixelSize + CHIPS_GAP_PX;

    let top = origin.clientY - reach - height;
    if (top < canvas.top + CHIPS_GAP_PX) {
      top = origin.clientY + reach;
    }
    top = Math.min(top, canvas.bottom - CHIPS_GAP_PX - height);
    let left = origin.clientX - width / 2;
    left = Math.max(canvas.left + CHIPS_GAP_PX, Math.min(left, canvas.right - CHIPS_GAP_PX - width));

    // Whole pixels, and written only when they change: this runs every frame.
    const x = Math.round(left - container.left);
    const y = Math.round(top - container.top);
    if (x !== this.chipsLeft || y !== this.chipsTop) {
      this.chipsLeft = x;
      this.chipsTop = y;
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
    }
  }

  private releaseCapture(): void {
    if (this.sessionPointerId === null) {
      return;
    }
    try {
      this.host.canvas.releasePointerCapture(this.sessionPointerId);
    } catch {
      // capture may already be gone
    }
    this.sessionPointerId = null;
  }

  // -------------------------------------------------------------------------
  // Picking + hover
  // -------------------------------------------------------------------------

  private raycasterFor(e: PointerEvent): Raycaster {
    const rect = this.host.canvas.getBoundingClientRect();
    const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
    return this.host.createPickingRaycaster(ndcX, ndcY);
  }

  private pickHandle(raycaster: Raycaster, kind: PointerKind): GizmoHandleRecord | null {
    const set = this.built;
    if (!set || !set.root.visible) {
      return null;
    }
    // The hit bands are a mouse's (8 to 23 px on screen): a pen and a finger
    // get them wider by their kind's factor on a grab radius.
    GizmoHandleFactory.setHitScale(set, pickRadiusScale(kind));
    const pickable = this.disabledHandles.size === 0
      ? set.hitMeshes
      : set.hitMeshes.filter((m) => !this.disabledHandles.has(m.userData.gizmoHandle as GizmoHandleId));
    const hits = raycaster.intersectObjects(pickable, false);
    if (hits.length === 0) {
      return null;
    }
    // Rings are thin targets that share space with arrow tips: within a
    // small depth window of the nearest hit, prefer the ring.
    const window = set.root.scale.x * RING_TIE_BREAK_UNITS;
    let chosen = hits[0];
    for (const hit of hits) {
      if (hit.distance > hits[0].distance + window) {
        break;
      }
      const id = hit.object.userData.gizmoHandle as GizmoHandleId;
      if (id === 'rx' || id === 'ry' || id === 'rz') {
        chosen = hit;
        break;
      }
    }
    const handleId = chosen.object.userData.gizmoHandle as GizmoHandleId;
    return set.handles.find((h) => h.id === handleId) ?? null;
  }

  private updateHover(e: PointerEvent): void {
    if (!this.isVisible) {
      return;
    }
    // Only hover with no buttons down — a foreign drag (part free-drag,
    // camera orbit) sweeping under the gizmo must not grab the cursor.
    if (e.buttons !== 0 || e.target !== this.host.canvas) {
      this.setHovered(null);
      return;
    }
    this.setHovered(this.pickHandle(this.raycasterFor(e), pointerKindOf(e)));
  }

  private setHovered(record: GizmoHandleRecord | null): void {
    if (this.hovered === record) {
      return;
    }
    if (this.hovered && !this.session) {
      this.restoreHandle(this.hovered);
    }
    this.hovered = record;
    if (record && !this.session) {
      for (const material of record.materials) {
        material.color.set(0xffffff);
      }
      this.host.canvas.style.cursor = 'grab';
      this.host.requestRender();
    } else if (!record && !this.session) {
      this.host.canvas.style.cursor = '';
      this.host.requestRender();
    }
  }

  private applyDragDim(active: GizmoHandleId): void {
    if (!this.built) {
      return;
    }
    for (const handle of this.built.handles) {
      if (handle.id === active) {
        for (const material of handle.materials) {
          material.color.set(0xffffff);
          material.opacity = handle.baseOpacity;
        }
      } else {
        for (const material of handle.materials) {
          material.color.set(handle.baseColor);
          material.opacity = 0.25;
        }
      }
    }
    this.host.requestRender();
  }

  private clearDragDim(): void {
    if (!this.built) {
      return;
    }
    for (const handle of this.built.handles) {
      this.restoreHandle(handle);
    }
  }

  private restoreHandle(record: GizmoHandleRecord): void {
    for (const material of record.materials) {
      material.color.set(record.baseColor);
      material.opacity = record.baseOpacity;
    }
    this.host.requestRender();
  }

  private projectOriginToClient(): { clientX: number; clientY: number } {
    const position = this.built ? this.built.root.position : new Vector3();
    const projected = position.clone().project(this.host.getCamera());
    const rect = this.host.canvas.getBoundingClientRect();
    return {
      clientX: ((projected.x + 1) / 2) * rect.width + rect.left,
      clientY: ((1 - projected.y) / 2) * rect.height + rect.top,
    };
  }
}
