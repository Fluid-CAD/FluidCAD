import { Vector3 } from 'three';
import {
  SketchTool, InsertGeometryFn, FetchVariablesFn, PickedPoint, ToolClick, ToolModifier, ToolPointer,
} from '../sketch-tool';
import { SceneContext } from '../../scene/scene-context';
import { PlaneData, SceneObjectRender } from '../../types';
import { SnapController } from '../../snapping/snap-controller';
import { SnapManager } from '../../snapping/snap-manager';
import { SnapType, SolvedVertexRef } from '../../snapping/types';
import {
  projectToSketch,
  roundPoint,
  dist2D,
  sketchToClient,
} from '../sketch-plane-utils';
import { ICON_ROUNDED_RECT } from '../../ui/icons';
import { dimMagnitude, roundedRectEmission } from './solved-emission';
import { ExpressionInput, VariableInfo, CommitResult } from '../../ui/expression-input';
import {
  START_POINT_COLOR,
  SNAP_VERTEX_COLOR,
  SNAP_GRID_COLOR,
  addDot,
  addDashedRect,
  addDashedRoundedRect,
} from './tool-preview-utils';

type ExpressionPhase = 'width' | 'height' | 'radius';

export class RoundedRectTool extends SketchTool {
  readonly id = 'rounded-rect' as const;
  readonly label = 'Rounded Rectangle';
  readonly icon = ICON_ROUNDED_RECT;

  private startPoint: [number, number] | null = null;
  /** The start corner as picked: same position, plus any typed axis expressions. */
  private startPick: PickedPoint | null = null;
  /** Solved sketches: the anchor click's snap provenance, centered mode
   * only — the centered anchor is the shape's centre, pinned at commit as
   * the midpoint between two diagonal corner-arc centres. The non-centered
   * anchor is a sharp corner the rounding cuts away: no vertex sits on it,
   * so nothing can be constrained to the snap. */
  private startSnapRef: SolvedVertexRef | null = null;
  private mousePoint: [number, number] | null = null;
  private lastSnapType: SnapType = 'none';
  private readonly centered: boolean;
  private expressionInput: ExpressionInput;
  private lastClientX = 0;
  private lastClientY = 0;

  private expressionPhase: ExpressionPhase = 'width';
  private widthExpression: CommitResult | null = null;
  private heightExpression: CommitResult | null = null;
  private lockedWidth: number | null = null;
  private lockedHeight: number | null = null;
  private widthIsNumeric = false;
  private heightIsNumeric = false;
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
    this.heightExpression = null;
    this.lockedWidth = null;
    this.lockedHeight = null;
    this.widthIsNumeric = false;
    this.heightIsNumeric = false;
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
      // A snapped centered anchor becomes the midpoint pin at commit; typed
      // picks and Ctrl-clicks carry none (see startSnapRef).
      this.startSnapRef = this.centered && !picked.typed && !(e.ctrlKey || e.metaKey)
        ? result.ref ?? null : null;
      return;
    }

    // A finger that pressed on one corner and lifted on the other has drawn
    // both sizes: the stroke goes straight on to the corner radius, where a
    // click sets the width and leaves the height to the next one. A stroke
    // along one axis has no rectangle in it yet, and sets what a click would.
    if (e.dragged && this.expressionPhase === 'width') {
      const { width, height } = this.computeDimensions(point);
      if (width !== 0 && height !== 0) {
        this.widthTyped = false;
        this.heightTyped = false;
        this.commitDimensionsFromGeometry(point);
        return;
      }
    }

    if (this.commitReadoutOnClick(this.expressionInput) !== 'none') {
      return;
    }
    if (this.expressionPhase === 'width' || this.expressionPhase === 'height') {
      this.commitDimensionsFromGeometry(point);
    } else if (this.expressionPhase === 'radius') {
      const radius = this.computeRadiusFromMouse(point);
      this.commitRoundedRect(
        this.startPick!,
        this.widthExpression!,
        this.heightExpression!,
        { expression: String(radius) },
      );
      this.resetState();
      this.rebuildPreview();
    }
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
    this.rebuildPreview();
    this.updateDimensionInput();
  }

  /** A finger that presses and slides draws the rectangle from the press to the lift; the corner radius follows. */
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

    const wLocked = this.lockedWidth !== null;
    const hLocked = this.lockedHeight !== null;

    if (wLocked && hLocked) {
      return this.getLockedPreviewCorners()!;
    }

    if (wLocked) {
      if (this.centered) {
        const hw = this.lockedWidth! / 2;
        const dy = endPoint[1] - start[1];
        return {
          c1: [start[0] - hw, start[1] - dy],
          c2: [start[0] + hw, start[1] + dy],
        };
      }
      const xSign = (endPoint[0] >= start[0]) ? 1 : -1;
      return { c1: start, c2: [start[0] + xSign * this.lockedWidth!, endPoint[1]] };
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

  private getLockedPreviewCorners(): { c1: [number, number]; c2: [number, number] } | null {
    if (!this.startPoint || this.lockedWidth === null || this.lockedHeight === null) {
      return null;
    }
    if (this.centered) {
      const hw = this.lockedWidth / 2;
      const hh = this.lockedHeight / 2;
      return {
        c1: [this.startPoint[0] - hw, this.startPoint[1] - hh],
        c2: [this.startPoint[0] + hw, this.startPoint[1] + hh],
      };
    }
    const xSign = this.mousePoint ? ((this.mousePoint[0] >= this.startPoint[0]) ? 1 : -1) : 1;
    const ySign = this.mousePoint ? ((this.mousePoint[1] >= this.startPoint[1]) ? 1 : -1) : 1;
    return {
      c1: this.startPoint,
      c2: [this.startPoint[0] + xSign * this.lockedWidth, this.startPoint[1] + ySign * this.lockedHeight],
    };
  }

  private computeRadiusFromMouse(point: [number, number]): number {
    const corners = this.getLockedPreviewCorners();
    if (!corners) {
      return 0;
    }
    const { c1, c2 } = corners;

    const rectCorners: [number, number][] = [
      [c1[0], c1[1]],
      [c2[0], c1[1]],
      [c2[0], c2[1]],
      [c1[0], c2[1]],
    ];

    let minDist = Infinity;
    for (const rc of rectCorners) {
      const d = dist2D(point, rc);
      if (d < minDist) {
        minDist = d;
      }
    }

    const maxRadius = Math.min(Math.abs(c2[0] - c1[0]) / 2, Math.abs(c2[1] - c1[1]) / 2);
    const radius = Math.round(Math.min(minDist, maxRadius) * 100) / 100;
    return radius;
  }

  // Anchor the dimension input at the midpoint of what's being set: the
  // horizontal centre of the width edge, the vertical centre of the height
  // edge, or the centre of the locked rectangle while setting the corner
  // radius. Falls back to the cursor if the shape isn't established yet.
  private dimensionInputAnchor(): { clientX: number; clientY: number } {
    const fallback = { clientX: this.lastClientX, clientY: this.lastClientY };
    if (!this.startPoint || !this.mousePoint) {
      return fallback;
    }
    if (this.expressionPhase === 'radius') {
      const corners = this.getLockedPreviewCorners();
      if (!corners) {
        return fallback;
      }
      const { c1, c2 } = corners;
      return this.readoutAnchor(sketchToClient(this.ctx, this.plane, [(c1[0] + c2[0]) / 2, (c1[1] + c2[1]) / 2]));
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

    const anchor = this.dimensionInputAnchor();

    if (this.expressionPhase === 'width') {
      const { width } = this.computeDimensions(this.mousePoint);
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
      const { height } = this.computeDimensions(this.mousePoint);
      const absH = Math.round(Math.abs(height) * 100) / 100;
      const hSign = height >= 0 ? 1 : -1;

      if (!this.expressionInput.isVisible) {
        this.expressionInput.show({
          label: 'H',
          value: String(absH),
          clientX: anchor.clientX,
          clientY: anchor.clientY,
          variables: this.cachedVariables,
          onCommit: (result) => this.onHeightCommit(result, hSign),
        });
      } else {
        this.expressionInput.updateValue(absH);
        this.expressionInput.updatePosition(anchor.clientX, anchor.clientY);
      }
    } else if (this.expressionPhase === 'radius') {
      const radius = this.computeRadiusFromMouse(this.mousePoint);

      if (!this.expressionInput.isVisible) {
        this.expressionInput.show({
          label: 'R',
          value: String(radius),
          clientX: anchor.clientX,
          clientY: anchor.clientY,
          variables: this.cachedVariables,
          onCommit: (result) => this.onRadiusCommit(result),
        });
      } else {
        this.expressionInput.updateValue(radius);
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
    this.lockedWidth = isNumeric ? num : this.previewMagnitude(result, 'width');

    this.expressionPhase = 'height';

    queueMicrotask(() => {
      if (this.mousePoint && this.startPoint) {
        const { height } = this.computeDimensions(this.mousePoint);
        const absH = Math.round(Math.abs(height) * 100) / 100;
        const hSign = height >= 0 ? 1 : -1;
        const anchor = this.dimensionInputAnchor();

        this.expressionInput.show({
          label: 'H',
          value: String(absH),
          clientX: anchor.clientX,
          clientY: anchor.clientY,
          variables: this.cachedVariables,
          onCommit: (r) => this.onHeightCommit(r, hSign),
        });
      }
      this.rebuildPreview();
    });
  }

  private onHeightCommit(result: CommitResult, _heightSign: number): void {
    if (!this.startPoint || !this.widthExpression) {
      return;
    }

    const num = parseFloat(result.expression);
    const isNumeric = !isNaN(num) && String(num) === result.expression;

    this.heightTyped = this.expressionInput.isTyping;
    this.heightIsNumeric = isNumeric;
    this.heightExpression = result;
    this.lockedHeight = isNumeric ? num : this.previewMagnitude(result, 'height');

    this.expressionPhase = 'radius';

    queueMicrotask(() => {
      if (this.mousePoint) {
        const radius = this.computeRadiusFromMouse(this.mousePoint);
        const anchor = this.dimensionInputAnchor();
        this.expressionInput.show({
          label: 'R',
          value: String(radius),
          clientX: anchor.clientX,
          clientY: anchor.clientY,
          variables: this.cachedVariables,
          onCommit: (r) => this.onRadiusCommit(r),
        });
      }
      this.rebuildPreview();
    });
  }

  private onRadiusCommit(result: CommitResult): void {
    if (!this.startPoint || !this.widthExpression || !this.heightExpression) {
      return;
    }

    const finalWidth = this.resolveSignedExpression(this.widthExpression, this.widthIsNumeric, this.lockedWidth, 0);
    const finalHeight = this.resolveSignedExpression(this.heightExpression, this.heightIsNumeric, this.lockedHeight, 1);
    this.commitRoundedRect(this.startPick!, finalWidth, finalHeight, result);
    this.resetState();
    this.rebuildPreview();
  }

  // Preview magnitude for a dimension committed as a variable/expression: the
  // variable's own value when statically resolvable, else the mouse-derived
  // dimension at commit time. The final statement still uses the expression.
  private previewMagnitude(result: CommitResult, axis: 'width' | 'height'): number | null {
    const fromVariable = SketchTool.resolveCommittedMagnitude(result, this.cachedVariables);
    if (fromVariable !== null) {
      return fromVariable;
    }
    if (this.mousePoint && this.startPoint) {
      const dims = this.computeDimensions(this.mousePoint);
      return Math.abs(axis === 'width' ? dims.width : dims.height);
    }
    return null;
  }

  private resolveSignedExpression(expr: CommitResult, isNumeric: boolean, absValue: number | null, axis: 0 | 1): CommitResult {
    if (!this.mousePoint || !this.startPoint || this.centered) {
      return expr;
    }
    const sign = axis === 0
      ? ((this.mousePoint[0] >= this.startPoint[0]) ? 1 : -1)
      : ((this.mousePoint[1] >= this.startPoint[1]) ? 1 : -1);
    if (isNumeric && absValue !== null) {
      const signed = Math.round(sign * absValue * 100) / 100;
      return { expression: String(signed), newVariable: expr.newVariable };
    }
    if (sign < 0) {
      return { expression: SketchTool.negateExpression(expr.expression), newVariable: expr.newVariable };
    }
    return expr;
  }

  private commitDimensionsFromGeometry(endPoint: [number, number]): void {
    if (!this.startPoint) {
      return;
    }

    const { width, height } = this.computeDimensions(endPoint);
    if (width === 0 || height === 0) {
      return;
    }

    this.widthExpression = { expression: String(width) };
    this.lockedWidth = Math.abs(width);
    this.widthIsNumeric = true;
    this.heightExpression = { expression: String(height) };
    this.lockedHeight = Math.abs(height);
    this.heightIsNumeric = true;
    this.expressionPhase = 'radius';
    this.expressionInput.hide();

    if (this.mousePoint) {
      const radius = this.computeRadiusFromMouse(this.mousePoint);
      const anchor = this.dimensionInputAnchor();
      this.expressionInput.show({
        label: 'R',
        value: String(radius),
        clientX: anchor.clientX,
        clientY: anchor.clientY,
        variables: this.cachedVariables,
        onCommit: (r) => this.onRadiusCommit(r),
      });
    }

    this.rebuildPreview();
  }

  private commitRoundedRect(
    start: PickedPoint,
    widthResult: CommitResult,
    heightResult: CommitResult,
    radiusResult: CommitResult,
  ): void {
    const newVariables = [widthResult.newVariable, heightResult.newVariable, radiusResult.newVariable]
      .filter((v): v is NonNullable<typeof v> => v !== undefined);

    if (this.solvedCtx) {
      const radiusTyped = this.expressionInput.isTyping;
      const w = this.solvedDimValue(widthResult);
      const h = this.solvedDimValue(heightResult);
      const r = this.solvedDimValue(radiusResult);
      if (w === null || h === null || r === null || w === 0 || h === 0 || r <= 0) {
        return;
      }
      const corner: [number, number] = this.centered
        ? [start.value[0] - w / 2, start.value[1] - h / 2]
        : [start.value[0], start.value[1]];
      // Snap provenance → the centre's midpoint pin (the Auto-constraints
      // toggle gates the inference; only the centered anchor carries one).
      const centerSnap = this.autoConstraintsEnabled() ? this.startSnapRef : null;
      const emission = roundedRectEmission({
        corner,
        w,
        h,
        radius: r,
        ...(this.widthTyped ? { widthDim: dimMagnitude(widthResult.expression) } : {}),
        ...(this.heightTyped ? { heightDim: dimMagnitude(heightResult.expression) } : {}),
        ...(radiusTyped ? { radiusDim: dimMagnitude(radiusResult.expression) } : {}),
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

  /** A committed dim's signed numeric value for corner math (literal or a
   * statically-resolved expression). */
  private solvedDimValue(result: CommitResult): number | null {
    const num = parseFloat(result.expression);
    if (!isNaN(num) && String(num) === result.expression) {
      return num;
    }
    return SketchTool.resolveCommittedValue(result, this.cachedVariables);
  }

  private rebuildPreview(): void {
    this.disposePreview();

    const camera = this.ctx.camera;
    const planeNormal = new Vector3(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z);

    if (this.startPoint) {
      addDot(this.previewGroup, this.startPoint, START_POINT_COLOR, camera, planeNormal, this.plane);

      if (this.expressionPhase === 'radius') {
        const corners = this.getLockedPreviewCorners();
        if (corners) {
          const radius = this.mousePoint ? this.computeRadiusFromMouse(this.mousePoint) : 0;
          if (radius > 0) {
            addDashedRoundedRect(this.previewGroup, corners.c1, corners.c2, radius, this.plane);
          } else {
            addDashedRect(this.previewGroup, corners.c1, corners.c2, this.plane);
          }
        }
      } else if (this.mousePoint) {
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
