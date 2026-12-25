import type { SketchPositionEditParam } from '../api';
import type { SolvedEntityView, SolvedSketchModel } from '../sketch-solver-client/model';
import { pickForEntity } from '../sketch-solver-client/model';
import { buildSettleWriteBack } from '../sketch-solver-client/write-back';
import type { HoverPreview, SolvedPick } from './sketch-hover-select-handler';
import type { SketchOpDialog } from './sketch-op-service';
import { ClaimedPress } from './drag-move-handler/claimed-press';
import { landsBlind } from '../input/blind-pointer';
import { penIsDown } from '../input/input-mode';
import { pointerCanHover } from '../input/pointer-hover';
import { pointerKindOf } from '../input/pointer-kind';

/** A click tool's window onto the sketch session it acts in. */
export type SketchClickOpRail = {
  /** The hover handler's ordered picks (the click that just landed is last). */
  picks(): SolvedPick[];
  model(): SolvedSketchModel | null;
  /** The active sketch's file and statement line; null outside a sketch. */
  sketch(): { filePath: string; sketchLine: number } | null;
  clearSelection(): void;
  /** The transient toast under the navbar. */
  message(text: string): void;
  /** An edit landed — the sketch statement's post-edit line, when it moved. */
  noteEdit(result: { sketchLine?: number }): void;
  /**
   * The sketch canvas. With {@link SketchClickOpRail.hoverPick} it lets the
   * tool hold the press of a pointer that cannot hover (see
   * {@link SketchClickOpService.holdsContact}). A rail without the two
   * leaves the tool what it was for every pointer: a click cuts.
   */
  canvas?(): HTMLElement | null;
  /**
   * What is under the pointer right now by the hover handler's own hit test
   * — the pick a click there would make, without its touch point — or null
   * over empty space.
   */
  hoverPick?(): SolvedPick | null;
};

/** What the tool would send for a pick, or why it will not. */
export type ClickOpPlan<Request> =
  | { ok: true; request: Request }
  | { ok: false; reason: string };

/** What the server made of the request. */
export type ClickOpOutcome = { success: boolean; reason?: string; sketchLine?: number };

/**
 * Where a request lands: the active sketch, plus the settle write-back
 * (see `buildSettleWriteBack`) the server applies before cutting so the
 * source it cuts is already at rest.
 */
export type ClickOpTarget = { filePath: string; sketchLine: number; settle?: SketchPositionEditParam[] };

/**
 * A sketch toolbar tool whose whole input is one click on an edge (Split,
 * Trim). No dialog — picking IS the input, so the tool rides the op-dialog
 * surface (the hover handler stays active and every selection change
 * reaches {@link refresh}). The click's own pick carries the statement and
 * the touch point; the tool's {@link plan} gathers what the server needs
 * from the solved model, {@link send} posts it, and the re-render speaks
 * for a landed edit — only a refusal needs words.
 *
 * While armed, the tool also previews on hover what the click would do
 * ({@link previewFor}), never promising an edit its plan would refuse.
 *
 * That is a mouse's tool, and a hovering pen's: they see the preview before
 * they click. A finger, and a pen that does not hover, show nothing until
 * they press, so for them one click would cut blind. Their press is the
 * preview instead and their lift the cut: the hover handler lights what is
 * under the contact at the press and follows it while it slides, the tool
 * holds the press ({@link holdsContact}) so that sliding neither drags the
 * edge nor turns the view, and the lift cuts what is previewed under it —
 * nothing, when the contact has slid off every edge.
 */
export abstract class SketchClickOpService<Request> implements SketchOpDialog {
  onVisibilityChange?: (visible: boolean) => void;

  private active = false;
  /** An edit in flight — a second click must not race the first. */
  private busy = false;
  /** The canvas presses are held on while armed; null when the rail has none. */
  private canvas: HTMLElement | null = null;
  /** The press of a finger, or of a pen that does not hover, in hand. */
  private held: ClaimedPress | null = null;
  /** The last place on an edge the hover handler asked a preview for. */
  private hovered: { entityId: number; at: [number, number] } | null = null;
  private readonly onCanvasPress = (e: PointerEvent): void => this.handleCanvasPress(e);

  constructor(
    protected readonly rail: SketchClickOpRail,
    private readonly label: string,
    private readonly prompt: string,
  ) {}

  get isActive(): boolean {
    return this.active;
  }

  get isEditing(): boolean {
    return false;
  }

  get isAwaitingSketch(): boolean {
    return false;
  }

  noteSketchActive(): void {}

  enter(): void {
    if (this.active) {
      return;
    }
    this.active = true;
    this.rail.clearSelection();
    this.rail.message(this.prompt);
    // Capture phase, and added now: behind the hover handler, which has
    // hit-tested the press and lit what is under it by the time it gets
    // here, and behind the sketch drags, which leave a press alone while
    // the tool holds contacts.
    this.canvas = this.rail.hoverPick ? this.rail.canvas?.() ?? null : null;
    this.canvas?.addEventListener('pointerdown', this.onCanvasPress, true);
  }

  exit(): void {
    this.active = false;
    this.canvas?.removeEventListener('pointerdown', this.onCanvasPress, true);
    this.canvas = null;
    this.hovered = null;
    // A press still in hand goes with the tool: nothing is cut.
    const held = this.held;
    this.held = null;
    held?.release();
  }

  /**
   * Whether the press of the pointer in use is the tool's to hold: the tool
   * is armed, it has a canvas to hold presses on, and the pointer cannot
   * hover — a finger, a pen not seen above the glass. While true:
   * - the geometry drag leaves a press on an edge alone (the tool's press on
   *   an edge would otherwise drag it as soon as it slid);
   * - the hover handler lights what is under the contact and follows it,
   *   and makes no selection click of its lift: the cut on the lift is the
   *   tool's alone, tap or slide.
   *
   * It follows the armed state and the kind of pointer only, not an edit in
   * flight, so it reads the same from a contact's press to its lift.
   */
  get holdsContact(): boolean {
    return this.active && this.canvas !== null && !pointerCanHover();
  }

  refresh(): void {
    if (!this.active || this.busy) {
      return;
    }
    const picks = this.rail.picks();
    const pick = picks[picks.length - 1];
    if (pick) {
      void this.run(pick);
    }
  }

  /**
   * The hover preview for the cursor at `at` on `entity` — null when the
   * tool is not idle or would refuse the entity, so the preview never
   * promises an edit that cannot happen.
   */
  previewFor(entity: SolvedEntityView, at: [number, number], model: SolvedSketchModel): HoverPreview | null {
    // Where the preview was last asked for is where a held contact's lift
    // cuts: the handler's hover carries the edge, not the point on it.
    this.hovered = this.active ? { entityId: entity.entityId, at } : null;
    if (!this.active || this.busy || this.refusalFor({ ...pickForEntity(model, entity), at }) !== null) {
      return null;
    }
    return this.preview(entity, at, model);
  }

  /** Why the tool declines a pick, or null. */
  protected abstract refusalFor(pick: SolvedPick): string | null;

  /** The request for a click, from the solved model. */
  protected abstract plan(pick: SolvedPick, model: SolvedSketchModel): ClickOpPlan<Request>;

  /** Post the request against the active sketch. */
  protected abstract send(request: Request, target: ClickOpTarget): Promise<ClickOpOutcome>;

  /** The preview for an entity the tool would accept. */
  protected abstract preview(entity: SolvedEntityView, at: [number, number], model: SolvedSketchModel): HoverPreview | null;

  /**
   * A press reached the canvas while the tool is armed. A mouse's and a
   * hovering pen's stay what they were: the click the hover handler reads,
   * the drag of whatever was pressed. A finger's, and a pen's that does not
   * hover, is held: kept from the camera, so the contact can slide the
   * preview along the edge, or onto another, without the view turning.
   */
  private handleCanvasPress(e: PointerEvent): void {
    const canvas = this.canvas;
    // Sent again for the camera, a finger's while fingers only navigate, the
    // second finger of a pinch, a press beside one already in hand: not the
    // tool's.
    if (!canvas || ClaimedPress.isSpokenFor(e, canvas)) {
      return;
    }
    if (!this.holdsContact || !landsBlind(e) || e.button !== 0) {
      return;
    }
    // A finger landing while a pen is in contact is the hand that holds it.
    if (pointerKindOf(e) === 'touch' && penIsDown()) {
      return;
    }
    this.held = ClaimedPress.claim(e, canvas, {
      // Never a mouse's press: a finger and a pen take their tap slop.
      mouseDragPx: 0,
      // The preview follows the contact by the hover handler's own
      // `pointermove`, slop or not.
      onMove: () => {},
      onRelease: () => {
        this.held = null;
        this.cutUnderContact();
      },
      // A second finger made the gesture the camera's (the claim hands both
      // on), or the browser cancelled the contact: nothing is cut.
      onTakenAway: () => {
        this.held = null;
      },
    });
  }

  /**
   * A held contact lifted: cut what is previewed under it. The release is
   * left to travel on — the hover handler clears what it lit on it, and
   * makes no click of a contact the tool held.
   */
  private cutUnderContact(): void {
    const hovered = this.hovered;
    this.hovered = null;
    if (!this.active || this.busy) {
      return;
    }
    const hover = this.rail.hoverPick?.() ?? null;
    if (!hover) {
      // The contact slid off every edge before it lifted.
      return;
    }
    const pick = hover.role === undefined && hovered?.entityId === hover.entityId
      ? { ...hover, at: hovered.at }
      : hover;
    if (pick.at === undefined) {
      // Nothing was previewed there — a vertex, a datum axis: nothing is
      // cut, and the tool's reason, where it has one, is said in words as
      // it is for a click.
      const reason = this.refusalFor(pick);
      if (reason !== null) {
        this.rail.message(reason);
      }
      return;
    }
    // The same pick a click there makes: the plan refuses, with its reason,
    // exactly what the preview would not show.
    void this.run(pick);
  }

  private async run(pick: SolvedPick): Promise<void> {
    const model = this.rail.model();
    const sketch = this.rail.sketch();
    if (!model || !sketch) {
      this.rail.clearSelection();
      this.rail.message(`${this.label} needs a constrained sketch`);
      return;
    }
    const plan = this.plan(pick, model);
    if (plan.ok === false) {
      this.rail.clearSelection();
      this.rail.message(plan.reason);
      return;
    }
    // The literals are guesses; the cut's literals come from the solved
    // geometry. Settling every drifted guess on its solved position in the
    // same edit keeps the two consistent, so nothing jumps on the re-solve.
    const { edits: settle } = buildSettleWriteBack(model);
    this.busy = true;
    try {
      const result = await this.send(plan.request, { ...sketch, ...(settle.length > 0 ? { settle } : {}) });
      this.rail.clearSelection();
      if (result.success) {
        this.rail.noteEdit({ sketchLine: result.sketchLine });
      } else {
        this.rail.message(result.reason ?? `the ${this.label.toLowerCase()} was refused`);
      }
    } finally {
      this.busy = false;
    }
  }
}
