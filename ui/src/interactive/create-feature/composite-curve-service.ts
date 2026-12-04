import {
  applyCompositeCurve, applyCompositeCurveEdit,
  type CompositeCurveApplyOptions, type CompositeCurveEditOptions, type CompositeCurveGhostRequest,
  type FeatureSourcesResult, type GhostOperandRef, type GhostSolid, type OperandInputRef,
} from '../../api';
import { hasCurve, hasSketchEdge, hasSolid, hasSurface } from '../../helpers/scene-utils';
import type { SceneObjectRender } from '../../types';
import type { Navbar } from '../../ui/navbar';
import type { Viewer } from '../../viewer';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { CompositeCurvePanel, type CompositeCurveRow } from './composite-curve-panel';
import { detachedLauncher, type FeatureLauncher } from './feature-button';
import { OperandRowService, type OperandRowHooks, type RowEdits, type RowLists } from './operand-row-service';

/** What the Composite dialog reads and sends, each with its one row of pieces. */
type CompositeCurveWires = {
  parsed: ParsedFeatureOf<'curve'>;
  sources: Extract<FeatureSourcesResult, { feature: 'curve' }>;
  create: CompositeCurveApplyOptions;
  edit: CompositeCurveEditOptions;
  ghost: CompositeCurveGhostRequest;
};

/**
 * The Composite dialog, opened from the Curves menu: `curve(...parts)`,
 * several curves and edges joined into one curve object that is picked with
 * one click and used wherever one curve is expected. Its one row
 * ({@link CompositeCurvePanel}) collects the pieces — an edge of a body as
 * that edge, a sketch or a curve object whole, or one curve of a curve
 * object that holds several — from the viewport and the
 * timeline; a double-click on an edge of a body grows it by the edge's chain
 * or rim loop, and the right-click menu's groups land in it as plain edges,
 * each a piece of its own. The order of the chips is the order the pieces
 * are written in and the curve is walked in: it starts at the first piece.
 *
 * The joined curve previews from the first pick on, in the colour of an
 * applied curve. Pieces that fork are refused by the engine, which names
 * the point, and the refusal shows in the dialog; pieces that do not all
 * touch are no error — the dialog notes how many curves they form and
 * Apply stays open, since whether several are acceptable is for the tool
 * that uses the result to say. Apply writes the statement; the re-render is
 * the result, editor undo the rollback.
 *
 * A timeline double-click reopens it over an existing statement: the view
 * rolls back to just before it and the row opens on one chip per piece, in
 * the order written. A chip the user leaves alone is sent back by its place
 * and written as it was, so removing a piece, adding one or both rewrites
 * only the argument list, and an untouched dialog writes nothing. The row,
 * the gestures, editing and the preview are the operand-row dialogs'
 * ({@link OperandRowService}); the statement has no options.
 */
export class CompositeCurveFeatureService extends OperandRowService<CompositeCurveRow, never, CompositeCurveWires, CompositeCurvePanel> {
  constructor(
    container: HTMLElement,
    viewer: Viewer,
    _navbar: Navbar,
    launcher: FeatureLauncher = detachedLauncher(),
    hooks: OperandRowHooks = {},
  ) {
    super(container, viewer, launcher, hooks, new CompositeCurvePanel(container), {
      kind: 'curve',
      noun: 'composite curve',
      create: applyCompositeCurve,
      edit: applyCompositeCurveEdit,
      extraRows: {},
    });
  }

  /** A piece is an edge of a body, a curve or a sketch: any of them in the scene is something to join. */
  protected isAvailable(sceneObjects: SceneObjectRender[]): boolean {
    return hasSolid(sceneObjects) || hasSurface(sceneObjects) || hasCurve(sceneObjects) || hasSketchEdge(sceneObjects);
  }

  protected createRequest(rows: RowLists<CompositeCurveRow, OperandInputRef>): CompositeCurveApplyOptions {
    return rows;
  }

  protected editRequest(rows: RowEdits<CompositeCurveRow>): CompositeCurveEditOptions {
    return { ...rows, ...this.editSession(rows) };
  }

  protected ghostRequest(rows: RowLists<CompositeCurveRow, GhostOperandRef>): CompositeCurveGhostRequest {
    return { feature: 'curve', ...rows };
  }

  /** The preview holds one curve per connected run: more than one is noted in the dialog. */
  protected override previewDrawn(solids: GhostSolid[] | null): void {
    this.panel.setRuns(solids?.length ?? 0);
  }
}
