import {
  applyDeleteFace, applyDeleteFaceEdit,
  type DeleteFaceApplyOptions, type DeleteFaceEditOptions, type DeleteFaceGhostRequest, type FeatureSourcesResult,
  type GhostOperandRef, type OperandInputRef,
} from '../../api';
import { hasSolid, hasSurface } from '../../helpers/scene-utils';
import type { SceneObjectRender } from '../../types';
import type { Navbar } from '../../ui/navbar';
import type { Viewer } from '../../viewer';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { DeleteFacePanel, type DeleteFaceRow } from './delete-face-panel';
import { detachedLauncher, type FeatureLauncher } from './feature-button';
import { OperandRowService, type OperandRowHooks, type RowEdits, type RowLists } from './operand-row-service';

/** The parsed statement the dialog edits. */
type ParsedDeleteFace = ParsedFeatureOf<'delete-face'>;

/** What the Delete face dialog reads and sends, each with its faces row. */
type DeleteFaceWires = {
  parsed: ParsedDeleteFace;
  sources: Extract<FeatureSourcesResult, { feature: 'delete-face' }>;
  create: DeleteFaceApplyOptions;
  edit: DeleteFaceEditOptions;
  ghost: DeleteFaceGhostRequest;
};

/**
 * The Delete face dialog, opened from the Surfaces menu:
 * `deleteFace(...faces)`, faces taken off a solid or a surface, the gap
 * healed, capped or left open. Its rows ({@link DeleteFacePanel}) collect
 * single faces — a click takes that face, of a solid or of a surface, grown
 * by a double-click's bucket or a right-click group (a fillet's tangent
 * faces, a hole's wall, a boss's faces); a timeline row is refused, a body
 * being no face — and its Mode tabs say what becomes of the gap. Faces
 * selected before the dialog opened fill Faces when the row can take all
 * of the selection.
 *
 * Once Faces holds a pick, the preview draws the faces to delete in the
 * remove colour, with the caps (Cap) or the rim left open (Leave open). A
 * build the engine refuses — a heal missing faces of the feature, a face
 * whose neighbours never meet, an opening no face fits, every face of a
 * body — still draws the faces, and its refusal reads beside the preview;
 * Apply answers it, writing nothing, until the picks or the mode change.
 * Apply writes `deleteFace(...faces)` and `.mode('cap' | 'open')`, nothing
 * at Heal; the re-render is the result, editor undo the rollback.
 *
 * A timeline double-click on a delete face's row reopens it over the
 * statement: the view rolls back to just before it, Faces opens on one
 * "Current" chip per argument — or "Current: last selection" for a
 * statement that names none —, each kept as written until it is taken
 * out, the mode as written, and Apply sends only what changed: Heal takes
 * `.mode()` out of the statement. The rows, the gestures, editing, the
 * preview and its refusals are the operand-row dialogs'
 * ({@link OperandRowService}).
 */
export class DeleteFaceFeatureService
  extends OperandRowService<DeleteFaceRow, never, DeleteFaceWires, DeleteFacePanel> {
  constructor(
    container: HTMLElement,
    viewer: Viewer,
    _navbar: Navbar,
    launcher: FeatureLauncher = detachedLauncher(),
    hooks: OperandRowHooks = {},
  ) {
    super(container, viewer, launcher, hooks, new DeleteFacePanel(container), {
      kind: 'delete-face',
      noun: 'delete face',
      create: applyDeleteFace,
      edit: applyDeleteFaceEdit,
      extraRows: {},
    });
  }

  /** Faces of a solid or of a surface: a body is all it needs. */
  protected isAvailable(sceneObjects: SceneObjectRender[]): boolean {
    return hasSolid(sceneObjects) || hasSurface(sceneObjects);
  }

  /** The faces and the mode. */
  protected createRequest(rows: RowLists<DeleteFaceRow, OperandInputRef>): DeleteFaceApplyOptions {
    return { ...rows, mode: this.panel.mode };
  }

  /**
   * Only what changed: the faces re-picked — the statement's own kept by
   * their place, and a statement of none left deleting the selection before
   * it until a pick —, and the mode when it differs from the statement's
   * own.
   */
  protected editRequest(rows: RowEdits<DeleteFaceRow>, parsed: ParsedDeleteFace): DeleteFaceEditOptions {
    const mode = this.panel.mode;
    return { ...rows, ...(mode !== parsed.mode ? { mode } : {}), ...this.editSession(rows) };
  }

  /** The faces and the mode; an edit reads the bodies as of before its statement. */
  protected ghostRequest(rows: RowLists<DeleteFaceRow, GhostOperandRef>): DeleteFaceGhostRequest {
    const edited = this.editedStatement;
    return {
      feature: 'delete-face',
      ...rows,
      mode: this.panel.mode,
      ...(edited ? { exclude: { filePath: edited.filePath, line: edited.line } } : {}),
    };
  }

  /** The mode as written. */
  protected override seedEdit(parsed: ParsedDeleteFace): void {
    this.panel.seedMode(parsed.mode);
  }
}
