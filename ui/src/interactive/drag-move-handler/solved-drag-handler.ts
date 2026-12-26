// Solver-driven drag for solved-mode sketches (sketch-rewrite P4).
//
// Replaces the per-type constraint ladders wholesale: pointermove adds drag
// rows on the grabbed point (or the whole entity's points for a body grab),
// runs a warm-started local solve (lib/sketch-solver via the client's
// LiveSolvedSystem — no server round-trip per frame), and rewrites the live
// SketchMesh geometry in place. Pointerup batch-writes every drifted literal
// across all touched statements through /api/update-sketch-positions — one
// undo step; a refusal resets the preview to the payload state, because a
// refused write-back means the source did NOT change.
//
// The press belongs to the pointer that made it (claimed-press.ts): no other
// pointer moves or drops the drag, and only a lift commits it. A pointer the
// browser cancels, a capture lost, a second finger landing — each puts the
// preview back on the payload, as Escape does, and writes nothing.

import { SceneContext } from '../../scene/scene-context';
import { PlaneData, SceneObjectRender } from '../../types';
import { SnapController } from '../../snapping/snap-controller';
import { updateSketchPositions } from '../../api';
import { pixelToSketchThreshold, projectToSketch } from '../sketch-plane-utils';
import {
  LiveSolvedSystem,
  SolvedSketchModel,
  buildPositionWriteBack,
  isArcLike,
  solvedHitTest,
  updateDragTargets,
} from '../../sketch-solver-client';
import type { SolvedDragMode, SolvedDragTarget, SolvedHit } from '../../sketch-solver-client';
import type { SolveOutcome } from '../../../../lib/sketch-solver/types.js';
import type { SketchMesh } from '../../meshes/containers/sketch-mesh';
import { pointerKindOf, scaledPickRadiusPx } from '../../input/pointer-kind';
import { ClaimedPress } from './claimed-press';
import { MOUSE_DRAG_THRESHOLD_PX } from './types';

// Equal thresholds: a grab that can see both must take the vertex — a
// line's endpoint is on the line, so the body is always in range there too.
// Stated for the mouse; a pen and a finger reach further, by the scale of
// their kind (input/pointer-kind.ts), and stay equal to each other.
const VERTEX_GRAB_PX = 12;
const EDGE_GRAB_PX = 12;

type PendingSolvedHit = {
  hit: SolvedHit;
  point2d: [number, number];
};

export class SolvedDragHandler {
  private ctx: SceneContext;
  private plane: PlaneData;
  private snapController: SnapController;
  private canvas: HTMLCanvasElement;
  private sketchId = '';
  private sketchMesh: SketchMesh | null = null;
  private model: SolvedSketchModel | null = null;
  private live: LiveSolvedSystem | null = null;

  private _isResizing = false;
  /** The press in hand, from the pointerdown that grabbed something until
   * its pointer is gone or the gesture is called off. */
  private press: ClaimedPress | null = null;
  private pendingHit: PendingSolvedHit | null = null;
  private targets: SolvedDragTarget[] = [];
  /** Vertex grabs chase the cursor; body grabs translate by its delta.
   * Decided by the hit, never by the target count — a circle body grab has
   * exactly one target (its center). */
  private dragMode: SolvedDragMode = 'vertex';
  private grabStart: [number, number] | null = null;
  /** Outcome of the latest dragSolve — a commit is only honest for a real
   * solution. Writing back a least-squares compromise (conflicted sketch)
   * would bake a non-solution into the source literals — that is how the
   * pre-guard collapse bug turned a drag into zero-length line literals. */
  private lastDragOutcome: SolveOutcome | null = null;
  /** True while the write-back round-trip is in flight — a re-render landing
   * meanwhile must win over our stale preview reset. */
  private committing = false;

  private boundCanvasPointerDown: (e: PointerEvent) => void;
  private boundKeyDown: (e: KeyboardEvent) => void;

  constructor(
    ctx: SceneContext,
    plane: PlaneData,
    snapController: SnapController,
    /** Badges take pick priority over geometry — the hover handler owns
     * them, so a press on one must not claim the gesture. */
    private hasBadgeAt: (clientX: number, clientY: number) => boolean,
    private showMessage: (message: string) => void,
  ) {
    this.ctx = ctx;
    this.plane = plane;
    this.snapController = snapController;
    this.canvas = ctx.renderer.domElement;
    this.boundCanvasPointerDown = this.handleCanvasPointerDown.bind(this);
    this.boundKeyDown = this.handleKeyDown.bind(this);
  }

  get isResizing(): boolean {
    return this._isResizing;
  }

  activate(): void {
    // Capture phase, so the press is claimed before camera-controls can
    // begin a drag of its own with it. The rest of a claimed gesture — its
    // moves, its release, its cancel — is heard by the press's own session,
    // for its pointer alone.
    this.canvas.addEventListener('pointerdown', this.boundCanvasPointerDown, { capture: true });
    window.addEventListener('keydown', this.boundKeyDown);
  }

  deactivate(): void {
    this.canvas.removeEventListener('pointerdown', this.boundCanvasPointerDown, { capture: true });
    window.removeEventListener('keydown', this.boundKeyDown);
    if (this._isResizing) {
      this.resetPreview();
      this.endDrag();
    }
    this.dropPress();
  }

  updatePlane(plane: PlaneData): void {
    this.plane = plane;
  }

  updateSnapController(snapController: SnapController): void {
    this.snapController = snapController;
  }

  updateSceneData(sceneObjects: SceneObjectRender[], sketchId: string): void {
    this.sketchId = sketchId;
    this.sketchMesh = this.findSketchMesh();
    this.model = this.sketchMesh?.solved ?? null;
    this.live = LiveSolvedSystem.fromSnapshot(this.model?.solver);
    // A fresh render replaced the meshes mid-commit — the authoritative
    // geometry has arrived and any pending preview reset is moot.
    this.committing = false;
  }

  private findSketchMesh(): SketchMesh | null {
    let found: SketchMesh | null = null;
    this.ctx.scene.traverse((child) => {
      if (!found && child.userData.isSketchRoot && child.userData.sketchObjectId === this.sketchId) {
        found = child as SketchMesh;
      }
    });
    return found;
  }

  private handleCanvasPointerDown(e: PointerEvent): void {
    // Not a press to grab with: one handed on to the camera, a pointer
    // beside a press already in hand (settled there), or the second finger
    // of a pinch — which must not drag the line it happens to land on.
    if (ClaimedPress.isSpokenFor(e, this.canvas)) {
      return;
    }
    if (e.button !== 0 || this._isResizing || !this.model || !this.live) {
      return;
    }
    if (this.hasBadgeAt(e.clientX, e.clientY)) {
      return;
    }
    const point2d = projectToSketch(this.ctx, this.plane, e.clientX, e.clientY);
    if (!point2d) {
      return;
    }
    // The reach of the pointer that pressed: a fingertip covers its target.
    const kind = pointerKindOf(e);
    const hit = solvedHitTest(
      this.model,
      point2d,
      pixelToSketchThreshold(this.ctx, scaledPickRadiusPx(VERTEX_GRAB_PX, kind)),
      pixelToSketchThreshold(this.ctx, scaledPickRadiusPx(EDGE_GRAB_PX, kind)),
    );
    if (!hit || this.isFixedEntity(hit.entityId)) {
      return;
    }
    this.pendingHit = { hit, point2d };
    // The press is ours until it proves to be a click, and the claim keeps
    // it from the camera: nothing orbits under geometry that is about to
    // move. No preventDefault: the hover handler reads the click from the
    // pointer's own release now, but cancelling the press would also cancel
    // what a press does by default — it takes the focus off a field that is
    // being typed in.
    this.press = ClaimedPress.claim(e, this.canvas, {
      mouseDragPx: MOUSE_DRAG_THRESHOLD_PX,
      onDragStart: () => this.beginDrag(),
      onMove: (move) => this.moveDrag(move),
      onRelease: (up) => this.releasePress(up),
      onTakenAway: () => this.abandonPress(),
    });
  }

  /** The press left its slop: the gesture is a drag from here on. */
  private beginDrag(): void {
    const pending = this.pendingHit;
    this.pendingHit = null;
    if (pending) {
      this.startDrag(pending);
    }
    if (!this._isResizing) {
      // Nothing to move after all (the model went away under the press):
      // the press is let go, and what is left of the gesture is nobody's.
      this.dropPress();
    }
  }

  private isFixedEntity(entityId: number): boolean {
    return this.model?.solver?.entities.find(e => e.id === entityId)?.fixed === true;
  }

  private startDrag(pending: PendingSolvedHit): void {
    const model = this.model;
    const live = this.live;
    if (!model || !live) {
      return;
    }
    const hit = pending.hit;
    const view = model.entities.get(hit.entityId);
    if (!view) {
      return;
    }

    this.targets = [];
    this.dragMode = hit.type === 'vertex' ? 'vertex' : 'body';
    if (hit.type === 'vertex') {
      this.targets.push({ point: { ref: hit.ref, x: hit.at[0], y: hit.at[1] }, origin: hit.at });
    } else {
      // Body grab: translate every named point of the entity by the cursor
      // delta; the solve keeps whatever the constraints pin.
      const roles: ('start' | 'end' | 'center')[] =
        view.kind === 'line' ? ['start', 'end']
          : isArcLike(view.kind) ? ['start', 'end', 'center']
            : ['center'];
      if (view.kind === 'point') {
        const at = view.point ?? pending.point2d;
        this.targets.push({ point: { ref: { entity: hit.entityId }, x: at[0], y: at[1] }, origin: at });
      } else {
        for (const role of roles) {
          const at = view[role];
          if (at) {
            this.targets.push({
              point: { ref: { entity: hit.entityId, point: role }, x: at[0], y: at[1] },
              origin: at,
            });
          }
        }
      }
    }
    if (this.targets.length === 0) {
      return;
    }

    this._isResizing = true;
    this.grabStart = pending.point2d;
    this.canvas.style.cursor = 'crosshair';
    this.snapController.setExcludedVertices(this.targets.map(t => t.origin));
  }

  private moveDrag(e: PointerEvent): void {
    if (!this._isResizing || !this.live || !this.grabStart) {
      return;
    }
    const raw = projectToSketch(this.ctx, this.plane, e.clientX, e.clientY);
    if (!raw) {
      return;
    }

    const snapped = this.snapController.snap(raw).point2d;
    updateDragTargets(this.dragMode, this.targets, this.grabStart, snapped);

    this.lastDragOutcome = this.live.dragSolve(this.targets.map(t => t.point));
    this.sketchMesh?.updateSolvedGeometry(id => this.live!.entityGeometry(id));
    this.ctx.requestRender();
  }

  /** The pointer lifted: a drop to write back, or a click after all. */
  private releasePress(e: PointerEvent): void {
    this.press = null;
    this.pendingHit = null;
    if (!this._isResizing) {
      // A click — the hover handler makes the pick from the same release.
      return;
    }
    this.commitDrag();
    e.stopPropagation();
    e.preventDefault();
  }

  /**
   * The pointer was taken away — cancelled by the browser, its capture
   * lost, a second finger making the gesture the camera's. Nothing was
   * dropped: the preview goes back on the payload, as on Escape, and the
   * source is not touched.
   */
  private abandonPress(): void {
    this.press = null;
    this.pendingHit = null;
    if (this._isResizing) {
      this.resetPreview();
      this.endDrag();
    }
  }

  /** Let go of a press that is not (or no longer) a drag. */
  private dropPress(): void {
    this.press?.release();
    this.press = null;
    this.pendingHit = null;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Escape' && this._isResizing) {
      this.resetPreview();
      this.endDrag();
    }
  }

  private commitDrag(): void {
    const model = this.model;
    const live = this.live;
    this.endDrag();
    if (!model || !live) {
      return;
    }
    const { edits, filePath } = buildPositionWriteBack(model, id => live.entityGeometry(id));
    if (edits.length === 0) {
      // Nothing drifted beyond 2dp — put the preview back on the payload.
      this.resetPreview();
      return;
    }
    if (this.lastDragOutcome !== 'solved') {
      this.showMessage('Sketch constraints are not satisfied — the drag was not saved');
      this.resetPreview();
      return;
    }
    this.committing = true;
    void updateSketchPositions(edits, filePath).then((result) => {
      if (!this.committing) {
        return;
      }
      this.committing = false;
      if (!result.success) {
        this.showMessage(result.reason ?? 'The sketch positions could not be written back');
        this.resetPreview();
      }
      // On success the re-render replaces the meshes; the preview already
      // shows the solved geometry, so there is nothing to do here.
    });
  }

  /** Put the live system and the mesh preview back on the payload state. */
  private resetPreview(): void {
    const model = this.model;
    const live = this.live;
    if (!model?.solver || !live) {
      return;
    }
    live.reset(model.solver);
    this.sketchMesh?.updateSolvedGeometry(id => live.entityGeometry(id));
    this.ctx.requestRender();
  }

  private endDrag(): void {
    this._isResizing = false;
    // Escape and a tool put away end the drag with the pointer still down:
    // its capture and its listeners go with it.
    this.dropPress();
    this.targets = [];
    this.grabStart = null;
    this.canvas.style.cursor = 'default';
    this.snapController.setExcludedVertices([]);
  }
}
