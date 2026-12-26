import { Vector3 } from 'three';
import {
  SketchTool, InsertGeometryFn, FetchVariablesFn, PickedPoint, ToolClick, ToolModifier, ToolPointer,
} from '../sketch-tool';
import { SceneContext } from '../../scene/scene-context';
import { PlaneData, SceneObjectRender } from '../../types';
import { SnapController } from '../../snapping/snap-controller';
import { SnapManager } from '../../snapping/snap-manager';
import { SnapType, SnapResult, SolvedVertexRef } from '../../snapping/types';
import {
  projectToSketch,
  roundPoint,
  sketchToClient,
} from '../sketch-plane-utils';
import { ICON_RECT } from '../../ui/icons';
import { ExpressionInput, VariableInfo, CommitResult } from '../../ui/expression-input';
import {
  START_POINT_COLOR,
  SNAP_VERTEX_COLOR,
  SNAP_GRID_COLOR,
  addDot,
  addDashedRect,
} from './tool-preview-utils';
import { dimMagnitude, emittedPointOnSnap, rectEmission, sameVertexRef } from './solved-emission';

type ExpressionPhase = 'width' | 'height';

export class RectTool extends SketchTool {
  readonly id = 'rect' as const;
  readonly label = 'Rectangle';
  readonly icon = ICON_RECT;

  private startPoint: [number, number] | null = null;
  /** The start corner as picked: same position, plus any typed axis expressions. */
  private startPick: PickedPoint | null = null;
  /** Solved sketches: the anchor click's snap provenance. The anchor IS
   * corner p0 in non-centered mode (→ coincident); the centered anchor is
   * the rect's centre, which no rect vertex sits on (→ midpoint of the
   * diagonal). */
  private startSnapRef: SolvedVertexRef | null = null;
  /** The cursor's latest snap (mousemove or the commit click) — the opposite
   * corner's provenance, validated against p2 at emission. */
  private lastSnap: SnapResult | null = null;
  private mousePoint: [number, number] | null = null;
  private lastSnapType: SnapType = 'none';
  private readonly centered: boolean;
  private expressionInput: ExpressionInput;
  private lastClientX = 0;
  private lastClientY = 0;

  private expressionPhase: ExpressionPhase = 'width';
  private widthExpression: CommitResult | null = null;
  private lockedWidth: number | null = null;
  private widthIsNumeric = false;
  /** Whether each pill value was actually TYPED (not click-committed) —
   * typed sizes become explicit dimensions in a solved sketch. */
  private widthTyped = false;
  private heightTyped = false;

  private boundKeyDown: (e: KeyboardEvent) => void;

  constructor(
    ctx: SceneContext,
    plane: PlaneData,
    snapController: SnapController,
    insertGeometry: InsertGeometryFn,
    container: HTMLElement,
    fetchVariables: FetchVariablesFn,
    centered: boolean,
  ) {
    super(ctx, plane, snapController, insertGeometry, container, fetchVariables);
    this.expressionInput = new ExpressionInput(container);
    this.centered = centered;
    this.boundKeyDown = this.handleKeyDown.bind(this);
  }

  protected override onVariablesLoaded(variables: VariableInfo[]): void {
    this.expressionInput.setVariables(variables);
  }

  protected onActivate(): void {
    this.addPreviewToScene();
    window.addEventListener('keydown', this.boundKeyDown);
  }

  protected onDeactivate(): void {
    window.removeEventListener('keydown', this.boundKeyDown);
    this.resetState();
    this.removePreviewFromScene();
  }

  onSceneUpdate(sceneObjects: SceneObjectRender[], sketchId: string): void {
    const snapManager = SnapManager.fromSceneObjects(sceneObjects, sketchId, this.plane, this.ctx);
    this.updateSnapManager(snapManager);
    this.refreshVariables();
  }

  /** The start corner is the point that lands in the source; the second click
   * sizes the rectangle, which the expression input already covers. */
  protected override awaitingPoint(): boolean {
    return this.startPoint === null;
  }

  protected override onTypedPoint(point: PickedPoint): void {
    this.consumeStart(point);
  }

  /** Single writer for both halves of the anchor, so the position the preview
   * draws and the expressions the statement emits cannot drift. Clears the
   * anchor's snap ref — the mouse pick path re-captures it right after
   * (typed picks never carry one). */
  private consumeStart(start: PickedPoint): void {
    this.startPick = start;
    this.startPoint = start.value;
    this.startSnapRef = null;
    this.syncPointInput();
    this.rebuildPreview();
  }

  private resetState(): void {
    this.startPoint = null;
    this.startPick = null;
    this.startSnapRef = null;
    this.mousePoint = null;
    this.expressionPhase = 'width';
    this.widthExpression = null;
    this.lockedWidth = null;
    this.widthIsNumeric = false;
    this.expressionInput.hide();
  }

  protected override onPointerClick(e: ToolClick): void {
    const raw = projectToSketch(this.ctx, this.plane, e.clientX, e.clientY);
    if (!raw) {
      return;
    }

    const result = this.snapController.snap(raw);
    const point = roundPoint(result.point2d);

    if (!this.startPoint) {
      const picked = this.applyPointInput(result.point2d);
      this.consumeStart(picked);
      // A snapped anchor becomes a constraint at commit: corner p0's
      // coincident (non-centered) or the diagonal's midpoint (centered).
      // Typed picks and Ctrl-clicks carry none.
      this.startSnapRef = !picked.typed && !(e.ctrlKey || e.metaKey)
        ? result.ref ?? null : null;
      return;
    }

    // The click's own snap is fresher than the last mousemove sample.
    this.lastSnap = e.ctrlKey || e.metaKey ? null : result;

    // A finger that pressed on one corner and lifted on the other has drawn
    // the whole rectangle: both sizes are the stroke's, where a click sets
    // the width and leaves the height to the next one. A stroke along one
    // axis has no rectangle in it yet, and sets what a click would.
    if (e.dragged && this.expressionPhase === 'width') {
      const { width, height } = this.computeDimensions(point);
      if (width !== 0 && height !== 0) {
        this.widthTyped = false;
        this.heightTyped = false;
        this.commitFromGeometry(point);
        return;
      }
    }

    if (this.commitReadoutOnClick(this.expressionInput) === 'none') {
      this.commitFromGeometry(point);
    }
  }

  /** A finger that presses and slides draws the rectangle from the press to the lift. */
  protected override dragStartsShape(): boolean {
    return this.startPoint === null;
  }

  protected override cancelShape(): void {
    this.resetState();
    this.rebuildPreview();
  }

  protected override sizeReadout(): ExpressionInput {
    return this.expressionInput;
  }

  protected override latchableModifiers(): readonly ToolModifier[] {
    return ['ctrl'];
  }

  protected override onPointerHover(e: ToolPointer): void {
    this.lastClientX = e.clientX;
    this.lastClientY = e.clientY;

    const raw = projectToSketch(this.ctx, this.plane, e.clientX, e.clientY);
    if (!raw) {
      this.mousePoint = null;
      this.lastSnapType = 'none';
      this.rebuildPreview();
      return;
    }

    const result = this.snapController.snap(raw);
    this.mousePoint = result.point2d;
    this.lastSnapType = result.snapType;
    this.lastSnap = result;
    this.rebuildPreview();
    this.updateDimensionInput();
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      // Typed coordinates clear first; only a clean pill lets Escape
      // fall through to cancelling the in-progress shape.
      if (this.handlePointInputEscape()) {
        return;
      }
      if (this.startPoint) {
        this.resetState();
        this.rebuildPreview();
      }
    }
  }

  private computeDimensions(endPoint: [number, number]): { width: number; height: number } {
    const start = this.startPoint!;
    if (this.centered) {
      const dx = endPoint[0] - start[0];
      const dy = endPoint[1] - start[1];
      return { width: Math.round(dx * 2 * 100) / 100, height: Math.round(dy * 2 * 100) / 100 };
    }
    return {
      width: Math.round((endPoint[0] - start[0]) * 100) / 100,
      height: Math.round((endPoint[1] - start[1]) * 100) / 100,
    };
  }

  private computePreviewCorners(endPoint: [number, number]): { c1: [number, number]; c2: [number, number] } {
    const start = this.startPoint!;
    if (this.lockedWidth !== null) {
      if (this.centered) {
        const hw = this.lockedWidth / 2;
        const dy = endPoint[1] - start[1];
        return {
          c1: [start[0] - hw, start[1] - dy],
          c2: [start[0] + hw, start[1] + dy],
        };
      }
      const xSign = (endPoint[0] >= start[0]) ? 1 : -1;
      return { c1: start, c2: [start[0] + xSign * this.lockedWidth, endPoint[1]] };
    }
    if (this.centered) {
      const dx = endPoint[0] - start[0];
      const dy = endPoint[1] - start[1];
      return {
        c1: [start[0] - dx, start[1] - dy],
        c2: [start[0] + dx, start[1] + dy],
      };
    }
    return { c1: start, c2: endPoint };
  }

  // Anchor the dimension input at the midpoint of the edge being set: the
  // horizontal centre of the width edge while setting width, the vertical
  // centre of the height edge while setting height. Falls back to the cursor
  // if the rectangle isn't established yet.
  private dimensionInputAnchor(): { clientX: number; clientY: number } {
    if (!this.startPoint || !this.mousePoint) {
      return { clientX: this.lastClientX, clientY: this.lastClientY };
    }
    const { c1, c2 } = this.computePreviewCorners(this.mousePoint);
    const mid: [number, number] = this.expressionPhase === 'width'
      ? [(c1[0] + c2[0]) / 2, c1[1]]
      : [c2[0], (c1[1] + c2[1]) / 2];
    return this.readoutAnchor(sketchToClient(this.ctx, this.plane, mid));
  }

  private updateDimensionInput(): void {
    if (!this.startPoint || !this.mousePoint) {
      return;
    }

    const { width, height } = this.computeDimensions(this.mousePoint);
    const anchor = this.dimensionInputAnchor();

    if (this.expressionPhase === 'width') {
      const absW = Math.round(Math.abs(width) * 100) / 100;
      if (absW <= 0) {
        return;
      }

      if (!this.expressionInput.isVisible) {
        this.expressionInput.show({
          label: 'W',
          value: String(absW),
          clientX: anchor.clientX,
          clientY: anchor.clientY,
          variables: this.cachedVariables,
          onCommit: (result) => this.onWidthCommit(result),
        });
      } else {
        this.expressionInput.updateValue(absW);
        this.expressionInput.updatePosition(anchor.clientX, anchor.clientY);
      }
    } else if (this.expressionPhase === 'height') {
      const absH = Math.round(Math.abs(height) * 100) / 100;

      if (!this.expressionInput.isVisible) {
        this.expressionInput.show({
          label: 'H',
          value: String(absH),
          clientX: anchor.clientX,
          clientY: anchor.clientY,
          variables: this.cachedVariables,
          onCommit: (result) => this.onHeightCommit(result),
        });
      } else {
        this.expressionInput.updateValue(absH);
        this.expressionInput.updatePosition(anchor.clientX, anchor.clientY);
      }
    }
  }

  private onWidthCommit(result: CommitResult): void {
    const num = parseFloat(result.expression);
    const isNumeric = !isNaN(num) && String(num) === result.expression;

    this.widthTyped = this.expressionInput.isTyping;
    this.widthIsNumeric = isNumeric;
    this.widthExpression = result;
    this.lockedWidth = isNumeric ? num : this.previewMagnitude(result);

    this.expressionPhase = 'height';

    queueMicrotask(() => {
      if (this.mousePoint && this.startPoint) {
        const { height } = this.computeDimensions(this.mousePoint);
        const absH = Math.round(Math.abs(height) * 100) / 100;
        const anchor = this.dimensionInputAnchor();

        this.expressionInput.show({
          label: 'H',
          value: String(absH),
          clientX: anchor.clientX,
          clientY: anchor.clientY,
          variables: this.cachedVariables,
          onCommit: (r) => this.onHeightCommit(r),
        });
      }
      this.rebuildPreview();
    });
  }

  private onHeightCommit(result: CommitResult): void {
    if (!this.startPoint || !this.widthExpression) {
      return;
    }

    this.heightTyped = this.expressionInput.isTyping;
    const num = parseFloat(result.expression);
    const isNumeric = !isNaN(num) && String(num) === result.expression;

    const widthResult = this.resolveSignedDim(this.widthExpression, this.widthIsNumeric, this.lockedWidth, 0);

    const heightResult = this.resolveSignedDim(result, isNumeric, isNumeric ? num : null, 1);

    this.commitRect(this.startPick!, widthResult, heightResult);
    this.expressionInput.hide();
    this.startPoint = null;
    this.startPick = null;
    this.expressionPhase = 'width';
    this.widthExpression = null;
    this.lockedWidth = null;
    this.widthIsNumeric = false;
    this.rebuildPreview();
  }

  private commitFromGeometry(endPoint: [number, number]): void {
    if (!this.startPoint) {
      return;
    }

    const { width, height } = this.computeDimensions(endPoint);
    if (width === 0 || height === 0) {
      return;
    }

    this.commitRect(
      this.startPick!,
      { expression: String(width) },
      { expression: String(height) },
    );
    this.expressionInput.hide();
    this.startPoint = null;
    this.startPick = null;
    this.expressionPhase = 'width';
    this.widthExpression = null;
    this.lockedWidth = null;
    this.widthIsNumeric = false;
    this.rebuildPreview();
  }

  // Preview magnitude for a width committed as a variable/expression: the
  // variable's own value when statically resolvable, else the mouse-derived
  // width at commit time. The final statement still uses the expression.
  private previewMagnitude(result: CommitResult): number | null {
    const fromVariable = SketchTool.resolveCommittedMagnitude(result, this.cachedVariables);
    if (fromVariable !== null) {
      return fromVariable;
    }
    if (this.mousePoint && this.startPoint) {
      const { width } = this.computeDimensions(this.mousePoint);
      return Math.abs(width);
    }
    return null;
  }

  private resolveSignedDim(expr: CommitResult, isNumeric: boolean, absValue: number | null, axis: 0 | 1): CommitResult {
    if (!this.mousePoint || !this.startPoint || this.centered) {
      return expr;
    }
    const sign = axis === 0
      ? ((this.mousePoint[0] >= this.startPoint[0]) ? 1 : -1)
      : ((this.mousePoint[1] >= this.startPoint[1]) ? 1 : -1);
    if (isNumeric && absValue !== null) {
      return { expression: String(Math.round(sign * absValue * 100) / 100), newVariable: expr.newVariable };
    }
    if (sign < 0) {
      return { expression: SketchTool.negateExpression(expr.expression), newVariable: expr.newVariable };
    }
    return expr;
  }

  protected commitRect(
    start: PickedPoint,
    widthResult: CommitResult,
    heightResult: CommitResult,
  ): void {
    const newVariables = [widthResult.newVariable, heightResult.newVariable]
      .filter((v): v is NonNullable<typeof v> => v !== undefined);

    if (this.solvedCtx) {
      const w = this.resolveSolvedDim(widthResult);
      const h = this.resolveSolvedDim(heightResult);
      if (w === null || h === null || w === 0 || h === 0) {
        return;
      }
      // Centered gestures anchor at the rect's centre — the emitted corner
      // is centre − half-extent; the primitives are the same 4 lines.
      const corner: [number, number] = this.centered
        ? [start.value[0] - w / 2, start.value[1] - h / 2]
        : [start.value[0], start.value[1]];
      // Snap provenance → constraints (the Auto-constraints toggle gates the
      // inference). The anchor IS p0 in non-centered mode (coincident) and
      // the centre in centered mode (midpoint of the p0–p2 diagonal); the
      // size click's snap holds only when the committed opposite corner p2
      // still sits on the snapped vertex (a typed size may have moved it).
      const infer = this.autoConstraintsEnabled();
      const anchorSnap = infer ? this.startSnapRef : null;
      const cornerSnap = this.centered ? null : anchorSnap;
      const centerSnap = this.centered ? anchorSnap : null;
      const p2: [number, number] = [corner[0] + w, corner[1] + h];
      const oppositeSnap = infer && this.lastSnap?.ref
        && emittedPointOnSnap(p2, this.lastSnap.point2d, this.lastSnap.ref)
        && !(anchorSnap && sameVertexRef(this.lastSnap.ref, anchorSnap))
        ? this.lastSnap.ref : null;
      const emission = rectEmission({
        corner,
        w,
        h,
        ...(this.widthTyped ? { widthDim: dimMagnitude(widthResult.expression) } : {}),
        ...(this.heightTyped ? { heightDim: dimMagnitude(heightResult.expression) } : {}),
        ...(cornerSnap ? { cornerSnap } : {}),
        ...(oppositeSnap ? { oppositeSnap } : {}),
        ...(centerSnap ? { centerSnap } : {}),
      });
      const variables = [...start.newVariables, ...newVariables];
      void this.solvedCtx.emit({
        ...emission,
        ...(variables.length > 0 ? { newVariables: variables } : {}),
      });
      this.widthTyped = false;
      this.heightTyped = false;
    }
  }

  /** A committed dim's signed numeric value for corner math: the literal, a
   * statically-resolved expression, or the mouse-derived size as a last
   * resort. */
  protected resolveSolvedDim(result: CommitResult): number | null {
    const num = parseFloat(result.expression);
    if (!isNaN(num) && String(num) === result.expression) {
      return num;
    }
    return SketchTool.resolveCommittedValue(result, this.cachedVariables);
  }

  protected rebuildPreview(): void {
    this.disposePreview();

    const camera = this.ctx.camera;
    const planeNormal = new Vector3(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z);

    if (this.startPoint) {
      addDot(this.previewGroup, this.startPoint, START_POINT_COLOR, camera, planeNormal, this.plane);

      if (this.mousePoint) {
        const { c1, c2 } = this.computePreviewCorners(this.mousePoint);
        addDashedRect(this.previewGroup, c1, c2, this.plane);
      }
    } else if (this.mousePoint && this.lastSnapType !== 'none') {
      const snapColor = this.lastSnapType === 'vertex' ? SNAP_VERTEX_COLOR : SNAP_GRID_COLOR;
      addDot(this.previewGroup, this.mousePoint, snapColor, camera, planeNormal, this.plane, 0.6);
    }

    this.requestRender();
  }
}
