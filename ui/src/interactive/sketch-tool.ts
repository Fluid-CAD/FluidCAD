import { Group, Vector3 } from 'three';
import { SceneContext } from '../scene/scene-context';
import { PlaneData, SceneObjectRender } from '../types';
import { SnapController } from '../snapping/snap-controller';
import { SnapManager } from '../snapping/snap-manager';
import {
  projectToSketch, roundPoint,
} from './sketch-plane-utils';
import { PointInput, PointCommit } from '../ui/point-input';
import { resolveExpressionValue, VariableInfo } from '../ui/expression-core';
import type { ExpressionInput } from '../ui/expression-input';
import { sendEscape } from '../ui/value-entry-touch';
import { pointerCanHover } from '../input/pointer-hover';
import { lastPointerKind } from '../input/pointer-kind';
import { addDot, START_POINT_COLOR } from './tools/tool-preview-utils';
import type { SolvedToolContext } from './tools/solved-emission';
import { ToolPointerInput, type ToolClick, type ToolPointer } from './tools/tool-pointer-input';
import { TouchChips, type TouchChipSpec } from './touch-chips';

export type { ToolClick, ToolPointer };

export type ToolId = 'line' | 'polyline' | 'circle' | 'ellipse' | 'polygon' | 'arc3' | 'arc2' | 'earc' | 'rect' | 'rounded-rect' | 'slot' | 'fillet' | 'offset' | 'split' | 'trim' | 'copy' | 'mirror' | 'bezier' | 'spline' | 'text' | 'image' | 'dxf' | 'svg' | 'project' | 'intersect';

export type ToolConfig = {
  id: ToolId;
  label: string;
  icon: string;
};

export type NewVariable = { name: string; initializer: string };

export type InsertGeometryFn = (
  statement: string,
  newVariable?: NewVariable | NewVariable[],
) => void;
export type FetchVariablesFn = () => Promise<{ name: string; initializer?: string }[]>;

/**
 * A point a tool is about to consume. Carries the resolved position for the
 * preview plus the per-axis source expression, so a coordinate typed as
 * `w / 2` reaches the emitted statement verbatim instead of as a number.
 */
export type PickedPoint = PointCommit;

/**
 * How a tool takes the pointer:
 *  - `draw` — hovers and clicks from the base class, and a finger's drag
 *    draws (the camera does not get it while the tool is armed);
 *  - `click` — hovers and clicks, but only taps: a finger's drag stays the
 *    camera's (the text tool, whose one click drops an anchor);
 *  - `none` — the tool listens to the canvas itself (the reference image and
 *    the imported drawing, which drag handles).
 */
export type ToolPointerMode = 'draw' | 'click' | 'none';

/** A key a drawing tool reads while the pointer works, and a chip can latch for a hand with no keyboard. */
export type ToolModifier = 'ctrl' | 'shift';

/** No key held: what a latched chip is read against. */
const NO_KEYS = { ctrlKey: false, metaKey: false, shiftKey: false } as const;

const MODIFIER_CHIPS: Record<ToolModifier, { label: string; hint: string }> = {
  ctrl: {
    label: 'Free',
    hint: 'Draw free: no automatic horizontal or vertical, and no constraint to a snapped point (holding Ctrl)',
  },
  shift: {
    label: 'No center snap',
    hint: 'Leave the arc where the pointer puts it (holding Shift)',
  },
};

/**
 * Where a tool's chip row sits: centered on the scene, one row above the
 * readout pill (the Move tool's chips use the same spot in an assembly).
 *
 * `tight:` (styles.css: the comfortable density, or a window under the
 * desktop layout's width) raises the row as `max-lg:` does, and for the same
 * reason: the status chips in the corner are larger there and reach the
 * centre, so the pill below these chips goes up a row (ui/sketch-dof-status.ts)
 * and everything stacked on it follows.
 */
const TOOL_CHIPS_CLASS = 'left-[calc(50%+var(--fluidcad-scene-left,0px)/2)] -translate-x-1/2 '
  + 'bottom-[72px] max-lg:bottom-[116px] tight:bottom-[116px] z-[111]';

/**
 * Where a finger last was on the sketch canvas, client px — kept across
 * tools, so the coordinate pill of the next one opens on the spot the user
 * is working at and not on the middle of the canvas.
 */
let lastCanvasContact: { x: number; y: number } | null = null;

export abstract class SketchTool {
  abstract readonly id: ToolId;
  abstract readonly label: string;
  abstract readonly icon: string;
  /**
   * True for a tool whose dialog takes the docked spot the sketch dialog
   * uses: the toolbar service suspends the sketch dialog while the tool is
   * active, the way it does for the 2D op dialogs.
   */
  readonly docksDialog: boolean = false;

  protected ctx: SceneContext;
  protected plane: PlaneData;
  protected snapController: SnapController;
  protected previewGroup: Group;
  protected insertGeometry: InsertGeometryFn;
  protected canvas: HTMLCanvasElement;
  protected container: HTMLElement;

  /** Non-null inside a solved sketch (sketch-rewrite P5): emissions go
   * through the atomic insert-solved rail as fully-specified primitives +
   * explicit constraints instead of `insertGeometry` pen statements. Set by
   * the toolbar service right after construction. */
  protected solvedCtx: SolvedToolContext | null = null;

  /** The coordinate pill. Shown while `awaitingPoint()` holds. */
  protected pointInput: PointInput;
  protected cachedVariables: VariableInfo[] = [];
  private fetchVariablesFn: FetchVariablesFn | null;
  /** Identity of the latest scope read — an older one landing later is dropped. */
  private variablesRead = 0;
  /** The locked-point marker, kept out of `previewGroup` so tool rebuilds keep it. */
  private lockMarkerGroup: Group;
  private pointClientX = 0;
  private pointClientY = 0;
  private boundPointKeyDown: (e: KeyboardEvent) => void;

  /**
   * How this tool takes the pointer — see {@link ToolPointerMode}. A drawing
   * tool implements {@link onPointerHover} and {@link onPointerClick} and
   * registers no canvas listener of its own.
   */
  protected readonly pointerMode: ToolPointerMode = 'draw';
  private pointerInput: ToolPointerInput | null = null;
  /** The on-screen twins of the tool's keys, for a finger or a pen. */
  private chips: TouchChips | null = null;
  /** The modifiers latched on by their chips. A latch, not a hold: the other
   * hand cannot hold a chip down while a pen draws. */
  private latched: Record<ToolModifier, boolean> = { ctrl: false, shift: false };
  /**
   * "Type size", latched by its chip: a finger's lift over the size readout
   * places nothing and leaves the readout open — see {@link sizeReadout}.
   */
  private sizeHeldOpen = false;

  constructor(
    ctx: SceneContext,
    plane: PlaneData,
    snapController: SnapController,
    insertGeometry: InsertGeometryFn,
    container: HTMLElement,
    fetchVariables?: FetchVariablesFn,
  ) {
    this.ctx = ctx;
    this.plane = plane;
    this.snapController = snapController;
    this.insertGeometry = insertGeometry;
    this.canvas = ctx.renderer.domElement;
    this.container = container;
    this.fetchVariablesFn = fetchVariables ?? null;

    this.previewGroup = new Group();
    this.previewGroup.userData.isMetaShape = true;
    this.previewGroup.renderOrder = 3;

    this.lockMarkerGroup = new Group();
    this.lockMarkerGroup.userData.isMetaShape = true;
    this.lockMarkerGroup.renderOrder = 2;

    this.pointInput = new PointInput(container);
    this.boundPointKeyDown = this.handlePointKeyDown.bind(this);
  }

  /**
   * Template method: owns the coordinate pill's lifecycle and the pointer,
   * then hands off to the tool. Tools implement `onActivate`/`onDeactivate`
   * rather than these, because none of them called `super.activate()` when
   * these were abstract.
   */
  activate(): void {
    this.ctx.scene.add(this.lockMarkerGroup);
    // Bubble phase, so a focused field (the text tool's panel) keeps its keys.
    window.addEventListener('keydown', this.boundPointKeyDown);
    if (this.pointerMode !== 'none') {
      this.pointerInput = new ToolPointerInput(this.canvas, {
        takesStrokes: this.pointerMode === 'draw',
        press: (at) => this.onPointerPress(this.withLatches(at)),
        hover: (at) => this.deliverHover(at),
        click: (click) => this.deliverClick(click),
        dragStartsShape: () => this.dragStartsShape(),
        liftOnlyPoints: () => this.sizeHeldOpen && (this.sizeReadout()?.isVisible ?? false),
        strokeAbandoned: (beganShape) => this.abandonStroke(beganShape),
      });
      this.pointerInput.attach();
      this.chips = this.buildChips();
    }
    this.refreshVariables();
    this.onActivate();
    this.syncChips();
    this.chips?.setNeeded(true);
    this.showPointInputWithoutHover();
  }

  deactivate(): void {
    this.pointerInput?.detach();
    this.pointerInput = null;
    this.chips?.dispose();
    this.chips = null;
    this.latched = { ctrl: false, shift: false };
    this.sizeHeldOpen = false;
    this.onDeactivate();
    window.removeEventListener('keydown', this.boundPointKeyDown);
    this.pointInput.hide();
    this.clearLockMarker();
    this.ctx.scene.remove(this.lockMarkerGroup);
  }

  protected abstract onActivate(): void;
  protected abstract onDeactivate(): void;
  abstract onSceneUpdate(sceneObjects: SceneObjectRender[], sketchId: string): void;

  handleEscape?(): boolean;

  // ----------------------------------------------------------- the pointer

  /**
   * A button of a pointer that hovers went down on the canvas: what
   * `mousedown` told the tools. A finger never comes here.
   */
  protected onPointerPress(_at: ToolPointer): void {}

  /**
   * The pointer is at `at`: what `mousemove` told the tools. A mouse and a
   * pen above the glass hover as they always have; a finger hovers for as
   * long as it is down, so the rubber band, the snap marker and the size
   * readout live under it.
   */
  protected onPointerHover(_at: ToolPointer): void {}

  /**
   * A click at `click`: what a `mouseup` no further than the tap slop from
   * its `mousedown` told the tools. Also a tap, and the lift of a finger
   * that slid (the hover of the same spot has just been delivered).
   */
  protected onPointerClick(_click: ToolClick): void {}

  /**
   * Whether the tool is waiting for the FIRST point of a shape, so that a
   * finger's press that becomes a drag places it where the press landed and
   * the lift places the next: press-drag-release. False keeps a slide to
   * "refine, then place one point at the lift" — what a tool that writes
   * every point to the source at once (bezier, spline) needs, since a point
   * placed at the press could not be taken back if the stroke is abandoned.
   */
  protected dragStartsShape(): boolean {
    return false;
  }

  /**
   * Drop the shape in progress and wait for a first point again, as if it
   * had never been started. Called when a finger's stroke that had placed
   * the first point is taken away (a second finger made it a camera
   * gesture, the browser cancelled the pointer): nothing of it may stay.
   */
  protected cancelShape(): void {}

  /**
   * The click of a tool whose size readout is showing commits what the
   * readout holds — the measure that follows the pointer, or the value typed
   * over it. Says what became of the click:
   *  - `none`: no readout is showing, and the tool commits from the click's
   *    own position;
   *  - `committed`: the readout was asked to commit, as every tool's click
   *    did while its readout was visible;
   *  - `kept`: the readout holds a value typed by a finger or a pen. That is
   *    answered by the readout's own confirm and cancel buttons, never by a
   *    tap elsewhere, so the click is taken and does nothing: a palm cannot
   *    write a half-typed number into the sketch. The tool leaves its shape
   *    as it is. A mouse's click commits a typed value, as it always has.
   */
  protected commitReadoutOnClick(readout: ExpressionInput): 'none' | 'committed' | 'kept' {
    if (!readout.isVisible) {
      return 'none';
    }
    if (readout.keepsTypedValueOn(null)) {
      return 'kept';
    }
    readout.commitCurrentValue();
    return 'committed';
  }

  /**
   * The readout that shows the size being drawn, for a tool that has one.
   *
   * A mouse types a size between its move and its click: the readout is up,
   * the shape is not placed yet. A finger has no such moment — its lift is
   * its click — so a tool with a readout gets a "Type size" chip. While it
   * is latched, a lift that leaves a size showing places nothing: the
   * readout stays, to be tapped and typed into, and its confirm button
   * places the shape exactly as Enter does for a mouse (a typed size becomes
   * a dimension, an untouched one does not). Off, the lift places, which is
   * what drawing by hand wants most of the time.
   */
  protected sizeReadout(): ExpressionInput | null {
    return null;
  }

  /**
   * Where a size readout is anchored. `preferred` is the tool's own choice
   * for a mouse (the middle of the edge being sized, say), whose readout
   * sits a fixed step off that point. A finger's and a pen's readout is
   * placed clear of its anchor instead, to be read past the hand — and that
   * anchor has to be where the hand IS: placed clear of the middle of an
   * edge, the readout lands as likely as not on the corner the finger has
   * just tapped, and a second tap there, the natural way to accept the
   * size, would hit the readout's buttons.
   */
  protected readoutAnchor(preferred: { clientX: number; clientY: number }): { clientX: number; clientY: number } {
    return lastPointerKind() === 'mouse' ? preferred : { clientX: this.pointClientX, clientY: this.pointClientY };
  }

  private deliverHover(at: ToolPointer): void {
    this.pointClientX = at.clientX;
    this.pointClientY = at.clientY;
    if (at.kind !== 'mouse') {
      lastCanvasContact = { x: at.clientX, y: at.clientY };
    }
    // The coordinate pill first, as its own `mousemove` listener came before
    // the tool's.
    this.updatePointInput(at.clientX, at.clientY);
    this.onPointerHover(this.withLatches(at));
  }

  private deliverClick(click: ToolClick): void {
    this.onPointerClick(this.withLatches(click));
    // A click may have opened or closed a chain: Escape means something else now.
    this.syncChips();
  }

  private abandonStroke(beganShape: boolean): void {
    if (beganShape) {
      this.cancelShape();
      this.syncPointInput();
    }
    this.syncChips();
    this.ctx.requestRender();
  }

  // ----------------------------------------------- modifiers and their chips

  /**
   * The modifier keys this tool reads, which get a latching chip each while
   * a finger or a pen is the pointer in use.
   */
  protected latchableModifiers(): readonly ToolModifier[] {
    return [];
  }

  /** Ctrl or Cmd as the tools read it: the key held, or its chip latched. */
  protected ctrlOn(e: { ctrlKey: boolean; metaKey: boolean } = NO_KEYS): boolean {
    return e.ctrlKey || e.metaKey || this.latched.ctrl;
  }

  /** Shift as the tools read it: the key held, or its chip latched. */
  protected shiftOn(e: { shiftKey: boolean } = NO_KEYS): boolean {
    return e.shiftKey || this.latched.shift;
  }

  /**
   * A modifier's chip was flipped. A tool that follows the key between
   * clicks (the rubber band straightens as Ctrl goes down) does here what
   * its `keydown` and `keyup` do for that key.
   */
  protected onModifierLatch(_modifier: ToolModifier): void {}

  /**
   * What Escape does right now, as its chip says it: `Cancel` for a tool
   * that Escape puts away, `Done` while it would end a chain.
   */
  protected escapeChip(): { label: string; hint: string } {
    return { label: 'Cancel', hint: 'Cancel the shape and put the tool away (Escape)' };
  }

  /** Bring the chips in line with the tool's state; tools call it after a change no click made. */
  protected syncChips(): void {
    const chips = this.chips;
    if (!chips) {
      return;
    }
    const escape = this.escapeChip();
    chips.setLabel('escape', escape.label, escape.hint);
    for (const modifier of this.latchableModifiers()) {
      chips.setPressed(modifier, this.latched[modifier]);
    }
    chips.setPressed('size', this.sizeHeldOpen);
  }

  /** A pointer's event with the latched modifiers folded in, so a tool reads a chip as it reads the key. */
  private withLatches<T extends ToolPointer>(at: T): T {
    if (!this.latched.ctrl && !this.latched.shift) {
      return at;
    }
    return { ...at, ctrlKey: at.ctrlKey || this.latched.ctrl, shiftKey: at.shiftKey || this.latched.shift };
  }

  private buildChips(): TouchChips {
    const specs: TouchChipSpec[] = this.latchableModifiers().map((modifier) => ({
      id: modifier,
      label: MODIFIER_CHIPS[modifier].label,
      ariaLabel: MODIFIER_CHIPS[modifier].hint,
      toggle: true,
      onPress: () => {
        this.latched[modifier] = !this.latched[modifier];
        this.syncChips();
        this.onModifierLatch(modifier);
      },
    }));
    if (this.sizeReadout()) {
      specs.unshift({
        id: 'size',
        label: 'Type size',
        ariaLabel: 'Keep the size open when the finger lifts, to type it; its check mark then places the shape',
        toggle: true,
        onPress: () => {
          this.sizeHeldOpen = !this.sizeHeldOpen;
          this.syncChips();
        },
      });
    }
    const escape = this.escapeChip();
    specs.push({
      id: 'escape',
      label: escape.label,
      ariaLabel: escape.hint,
      // The key itself, sent the way it arrives: the tool's own Escape and
      // the toolbar's both hear it, in the order they hear the key.
      onPress: () => {
        sendEscape(document.body);
        this.syncChips();
      },
    });
    return new TouchChips(this.container, specs, { label: `${this.label} tool`, className: TOOL_CHIPS_CLASS });
  }

  // ------------------------------------------------------- coordinate pill

  /**
   * Whether the tool is waiting for a point that lands in the source as an
   * `[x, y]`, with no dimension input competing for the same keystrokes.
   * Tools override; the default keeps the pill off.
   */
  protected awaitingPoint(): boolean {
    return false;
  }

  /**
   * True while the coordinate pill is showing: it claims the next printable
   * key to open itself, so the toolbar's letter shortcuts stand down.
   */
  wantsPrintableKeys(): boolean {
    return this.pointInput.isVisible;
  }

  /** Numbers only — for tools with no in-scope variable list. */
  protected pointInputNumericOnly(): boolean {
    return false;
  }

  /** Consumes a point typed into the pill, as if it had been clicked. */
  protected onTypedPoint(_point: PickedPoint): void {}

  /**
   * Re-read the sketch's scope. The read often lands after the user has
   * started typing — it queues behind the recompute a parameter edit just
   * triggered, and a freshly armed tool starts with no list at all — so the
   * list goes into the open pill (and the tool's own dimension input, via
   * `onVariablesLoaded`) the moment it arrives. An older read never
   * overwrites a newer one.
   */
  protected refreshVariables(): void {
    if (!this.fetchVariablesFn) {
      return;
    }
    const read = ++this.variablesRead;
    void this.fetchVariablesFn().then((vars) => {
      if (read !== this.variablesRead) {
        return;
      }
      this.cachedVariables = vars;
      this.pointInput.setVariables(vars);
      this.onVariablesLoaded(vars);
    });
  }

  /** A scope read landed — tools with a dimension input of their own push it there. */
  protected onVariablesLoaded(_variables: VariableInfo[]): void {}

  /**
   * Merge the pill's pinned axes into a clicked point: a locked axis
   * contributes its typed expression, a free one the cursor value. Tools call
   * this in place of using the snapped point directly.
   */
  protected applyPointInput(point: [number, number]): PickedPoint {
    if (this.pointInput.isVisible) {
      return this.pointInput.resolvePick(point);
    }
    const rounded = roundPoint(point);
    return {
      value: rounded,
      xExpr: String(rounded[0]),
      yExpr: String(rounded[1]),
      newVariables: [],
      typed: false,
    };
  }

  /** A point straight off the cursor, for tools consuming a non-anchor click. */
  protected plainPoint(point: [number, number]): PickedPoint {
    const rounded = roundPoint(point);
    return {
      value: rounded,
      xExpr: String(rounded[0]),
      yExpr: String(rounded[1]),
      newVariables: [],
      typed: false,
    };
  }

  /**
   * Escape while the pill holds typed input clears it rather than cancelling
   * the tool. Tools call this first from their own Escape handling.
   */
  protected handlePointInputEscape(): boolean {
    const consumed = this.pointInput.handleEscape();
    if (consumed) {
      this.clearLockMarker();
      this.ctx.requestRender();
    }
    return consumed;
  }

  /** Refresh the pill after a state change that flips `awaitingPoint()`. */
  protected syncPointInput(): void {
    this.updatePointInput(this.pointClientX, this.pointClientY);
  }

  private handlePointKeyDown(e: KeyboardEvent): void {
    if (this.pointInput.handleTriggerKey(e)) {
      this.renderLockMarker(this.snapAt(this.pointClientX, this.pointClientY));
    }
  }

  /**
   * The pill is shown by the pointer moving over the canvas, which a finger
   * never does before it presses: it would never see the pill, or the
   * button that opens it for typing, ahead of its first point. So for a
   * pointer that cannot hover the pill is up as soon as the tool is, on the
   * spot the user last touched (the middle of the canvas before any touch).
   */
  private showPointInputWithoutHover(): void {
    if (pointerCanHover() || !this.awaitingPoint()) {
      return;
    }
    const rect = this.canvas.getBoundingClientRect();
    const last = lastCanvasContact;
    const inside = last !== null
      && last.x >= rect.left && last.x <= rect.right && last.y >= rect.top && last.y <= rect.bottom;
    this.pointClientX = inside ? last.x : rect.left + rect.width / 2;
    this.pointClientY = inside ? last.y : rect.top + rect.height / 2;
    this.syncPointInput();
  }

  private updatePointInput(clientX: number, clientY: number): void {
    if (!this.awaitingPoint()) {
      if (this.pointInput.isVisible) {
        this.pointInput.hide();
        this.clearLockMarker();
      }
      return;
    }

    const point = this.snapAt(clientX, clientY);
    if (!point) {
      return;
    }

    if (!this.pointInput.isVisible) {
      this.pointInput.show({
        value: point,
        variables: this.cachedVariables,
        numericOnly: this.pointInputNumericOnly(),
        onCommit: (result) => {
          this.pointInput.hide();
          this.clearLockMarker();
          this.onTypedPoint(result);
        },
      });
    } else {
      this.pointInput.updateValue(point);
    }
    this.renderLockMarker(point);
  }

  /** The snapped sketch-space point under a screen position. */
  protected snapAt(clientX: number, clientY: number): [number, number] | null {
    const raw = projectToSketch(this.ctx, this.plane, clientX, clientY);
    if (!raw) {
      return null;
    }
    return this.snapController.snap(raw).point2d;
  }

  private clearLockMarker(): void {
    while (this.lockMarkerGroup.children.length > 0) {
      const child = this.lockMarkerGroup.children[0];
      this.lockMarkerGroup.remove(child);
      const obj = child as any;
      obj.geometry?.dispose();
      obj.material?.dispose();
    }
  }

  /**
   * A dot at the point a click would land on once an axis is pinned: the
   * locked coordinate plus the cursor's free one. The cursor itself is off
   * that point, so without a marker there is nothing showing where the
   * geometry actually goes.
   */
  private renderLockMarker(live: [number, number] | null): void {
    this.clearLockMarker();
    if (this.pointInput.isVisible && live) {
      const locks = this.pointInput.getLocks();
      if (locks.x !== null || locks.y !== null) {
        const resolved: [number, number] = [locks.x ?? live[0], locks.y ?? live[1]];
        const normal = new Vector3(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z);
        addDot(
          this.lockMarkerGroup, resolved, START_POINT_COLOR,
          this.ctx.camera, normal, this.plane, 0.7,
        );
      }
    }
    this.ctx.requestRender();
  }

  updatePlane(plane: PlaneData): void {
    this.plane = plane;
  }

  setSolvedContext(ctx: SolvedToolContext | null): void {
    this.solvedCtx = ctx;
  }

  /** The sketch dialog's Auto-constraints toggle — whether snap/ortho
   * constraint inference is on. Legacy sketches (no solved context) have no
   * constraints to infer, so the answer there is moot. */
  protected autoConstraintsEnabled(): boolean {
    return this.solvedCtx?.autoConstraints() ?? true;
  }

  /** True once the pill holds a typed axis — the point is an address, not a
   * click, so the emitted statement must carry it explicitly. */
  protected hasTypedPoint(): boolean {
    return this.pointInput.isVisible && this.pointInput.hasInput;
  }

  updateSnapManager(snapManager: SnapManager): void {
    this.snapController.updateSnapManager(snapManager);
  }

  protected disposePreview(): void {
    while (this.previewGroup.children.length > 0) {
      const child = this.previewGroup.children[0];
      this.previewGroup.remove(child);
      const obj = child as any;
      if (obj.geometry) {
        obj.geometry.dispose();
      }
      if (obj.material) {
        obj.material.dispose();
      }
    }
  }

  protected addPreviewToScene(): void {
    this.ctx.scene.add(this.previewGroup);
  }

  protected removePreviewFromScene(): void {
    this.ctx.scene.remove(this.previewGroup);
    this.disposePreview();
    this.ctx.requestRender();
  }

  protected requestRender(): void {
    this.ctx.requestRender();
  }

  /**
   * A point argument's source text. Accepts a bare position (the long-standing
   * form, also what `ModeContext` exposes) or a picked point, whose typed
   * axes carry expressions rather than numbers.
   */
  protected formatPoint(p: [number, number] | PickedPoint): string {
    if (Array.isArray(p)) {
      return `[${p[0]}, ${p[1]}]`;
    }
    return `[${p.xExpr}, ${p.yExpr}]`;
  }

  static negateExpression(expression: string): string {
    const isIdentifier = /^[a-zA-Z_$][\w$]*$/.test(expression);
    return isIdentifier ? `-${expression}` : `-(${expression})`;
  }

  // Best-effort numeric value of a committed dimension, for preview purposes
  // only: arithmetic over the in-scope variables, resolved recursively through
  // their initializers. Null when the value can't be resolved statically.
  static resolveCommittedValue(
    result: { expression: string; newVariable?: { name: string; initializer: string } },
    variables: { name: string; initializer?: string }[],
  ): number | null {
    return resolveExpressionValue(result.expression, variables, result.newVariable ?? null);
  }

  static resolveCommittedMagnitude(
    result: { expression: string; newVariable?: { name: string; initializer: string } },
    variables: { name: string; initializer?: string }[],
  ): number | null {
    const value = SketchTool.resolveCommittedValue(result, variables);
    return value === null ? null : Math.abs(value);
  }

  // Re-applies the drag direction to a committed dimension: numeric input has
  // the sign baked into the value, a variable/expression is negated at the
  // use site so the variable itself stays a positive magnitude.
  static applySignedDimension(expression: string, sign: number): string {
    const num = parseFloat(expression);
    if (!isNaN(num) && String(num) === expression) {
      return String(Math.round(sign * num * 100) / 100);
    }
    if (sign < 0) {
      return SketchTool.negateExpression(expression);
    }
    return expression;
  }
}
