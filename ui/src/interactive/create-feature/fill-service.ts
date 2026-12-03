import {
  applyFill, applyFillEdit,
  type FeatureSourcesResult, type FillApplyOptions, type FillEditOptions, type FillGhostRequest,
} from '../../api';
import { hasCurve, hasSketchEdge, hasSolid, hasSurface } from '../../helpers/scene-utils';
import type { SceneObjectRender } from '../../types';
import type { Navbar } from '../../ui/navbar';
import type { Viewer } from '../../viewer';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { detachedLauncher, type FeatureLauncher } from './feature-button';
import { FillPanel, type FillGuideRow, type FillRow } from './fill-panel';
import {
  OperandRowService, type OperandRowHooks, type RowEdits, type RowGhosts, type RowPicks,
} from './operand-row-service';

/** The parsed statement the dialog edits. */
type ParsedFill = ParsedFeatureOf<'fill'>;

/** What the Fill dialog reads and sends, each with its three rows. */
type FillWires = {
  parsed: ParsedFill;
  sources: Extract<FeatureSourcesResult, { feature: 'fill' }>;
  create: FillApplyOptions & RowPicks<FillRow, FillGuideRow>;
  edit: FillEditOptions;
  ghost: FillGhostRequest;
};

/**
 * The Fill dialog, opened from the Surfaces menu: `fill(...boundary)`, a
 * surface inside one closed loop, joined to the surfaces whose rim it runs
 * along — a solid once that closes them — (Join) or kept a surface of its
 * own, `.new()` (New). Its rows ({@link FillPanel}) collect the
 * boundary side by side — a click on an edge of a solid or a surface takes
 * that edge, a click on a line or an arc of a sketch that entity, written
 * through its sketch (`s.geometries.l1`); a double-click takes a surface's
 * rim loop or the chain a sketch's entity is drawn in, a right-click offers
 * an edge's loops and tangent chains; a curve object is taken whole — or,
 * where it holds several curves, the one clicked, which a double-click grows
 * to the whole object — and so is a sketch by its row in the timeline —,
 * the faces the fill is
 * continuous with, each a single face, and the guides, picked as the
 * boundary is, and vertices. Edges selected before the dialog opened fill
 * Boundary when the row can take all of the selection.
 *
 * The fill previews as a surface from the first picks on. While the
 * boundary is still open the engine closes it with a straight side across
 * each gap and draws the surface over that — a stand-in, there to show
 * where the fill is going — with its refusal, which names the open ends, as
 * a warning beside it; Apply answers that refusal until the loop closes.
 * Picks that close into nothing with an area (one straight edge) show the
 * refusal alone. The preview draws the fill's own surface, joined or not;
 * a join the build would refuse reads beside it as the open boundary does,
 * and holds Apply back. What the build would warn of — an edge of a solid
 * met at position only because neither face beside it is listed, a
 * continuity the fit fell short of — shows beside the preview and holds
 * nothing back. Apply writes the statement: the boundary, then
 * `.continuity(…)`, `.adjacent(…)`, `.guides(…)` and `.new()`, each only
 * when set.
 *
 * A timeline double-click on a fill's row reopens it over the statement:
 * the view rolls back to just before it, Boundary and Adjacent faces open
 * on "Current" chips a pick adds to, Guides on one chip per guide, each
 * kept as written until it is taken out, Join or New and the continuity as
 * written, and Apply sends only what changed. Position takes `.continuity()` and
 * `.adjacent()` out of the statement and leaves its guides. The rows, the
 * gestures, editing, the preview and the warnings are the operand-row
 * dialogs' ({@link OperandRowService}).
 */
export class FillFeatureService extends OperandRowService<FillRow, never, FillWires, FillPanel, FillGuideRow> {
  constructor(
    container: HTMLElement,
    viewer: Viewer,
    _navbar: Navbar,
    launcher: FeatureLauncher = detachedLauncher(),
    hooks: OperandRowHooks = {},
  ) {
    super(container, viewer, launcher, hooks, new FillPanel(container), {
      kind: 'fill',
      noun: 'fill',
      create: applyFill,
      edit: applyFillEdit,
      extraRows: {},
    });
  }

  /** A boundary piece is an edge of a body, a curve or a sketch: any of them in the scene is something to fill. */
  protected isAvailable(sceneObjects: SceneObjectRender[]): boolean {
    return hasSolid(sceneObjects) || hasSurface(sceneObjects) || hasCurve(sceneObjects) || hasSketchEdge(sceneObjects);
  }

  /**
   * The rows, the continuity and the operation — Join sent as `'add'`,
   * which writes no chain; the adjacent faces are none at Position, where
   * the row is off show.
   */
  protected createRequest(rows: RowPicks<FillRow, FillGuideRow>): FillWires['create'] {
    return { ...rows, continuity: this.panel.continuity, op: this.panel.op };
  }

  /**
   * Only what changed: the rows re-picked — an emptied Adjacent faces or
   * Guides as an empty list, which takes its chain out of the statement —
   * and the continuity and the operation where they differ from the
   * statement's own. At Position the adjacent faces are not sent: the
   * statement drops them.
   */
  protected editRequest(rows: RowEdits<FillRow, FillGuideRow>, parsed: ParsedFill): FillEditOptions {
    const { continuity, op } = this.panel;
    return {
      ...rows,
      ...(continuity !== parsed.continuity ? { continuity } : {}),
      ...(op !== parsed.op ? { op } : {}),
      ...this.editSession(rows),
    };
  }

  /**
   * The rows, the continuity and the operation, so that the preview runs
   * the join Apply would; an edit reads the bodies beside the boundary as
   * of before its statement.
   */
  protected ghostRequest(rows: RowGhosts<FillRow, FillGuideRow>): FillGhostRequest {
    const edited = this.editedStatement;
    return {
      feature: 'fill',
      ...rows,
      continuity: this.panel.continuity,
      op: this.panel.op,
      ...(edited ? { exclude: { filePath: edited.filePath, line: edited.line } } : {}),
    };
  }

  /** Join or New and the continuity as written, with Adjacent faces on show unless it is Position. */
  protected override seedEdit(parsed: ParsedFill): void {
    this.panel.seedOptions(parsed);
  }
}
