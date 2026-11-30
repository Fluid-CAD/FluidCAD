import {
  applyOffsetSurface, applyOffsetSurfaceEdit,
  type FeatureSourcesResult, type GhostOperandRef, type OffsetSurfaceApplyOptions, type OffsetSurfaceEditOptions,
  type OffsetSurfaceGhostRequest, type OperandInputRef,
} from '../../api';
import { hasSolid, hasSurface } from '../../helpers/scene-utils';
import type { SceneObjectRender } from '../../types';
import type { Navbar } from '../../ui/navbar';
import type { Viewer } from '../../viewer';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { detachedLauncher, type FeatureLauncher } from './feature-button';
import { OffsetSurfacePanel, type OffsetSurfaceRow } from './offset-surface-panel';
import { OperandRowService, type Blocked, type OperandRowHooks, type RowEdits, type RowLists } from './operand-row-service';

/** The parsed statement the dialog edits. */
type ParsedOffsetSurface = ParsedFeatureOf<'offset-surface'>;

/** What the Offset dialog reads and sends, each with its faces row. */
type OffsetSurfaceWires = {
  parsed: ParsedOffsetSurface;
  sources: Extract<FeatureSourcesResult, { feature: 'offset-surface' }>;
  create: OffsetSurfaceApplyOptions;
  edit: OffsetSurfaceEditOptions;
  ghost: OffsetSurfaceGhostRequest;
};

/**
 * The Offset dialog, opened from the Surfaces menu: `offset(distance,
 * ...faces)` outside a sketch, a surface at a constant distance from faces
 * — a copy of them at zero. Its rows ({@link OffsetSurfacePanel}) collect
 * the faces — a click on a surface takes it whole, a click on a face of a
 * solid that face, grown by a double-click's bucket or a right-click group
 * — and its Distance field takes a length or an expression, its sign the
 * side. A selection made before the dialog opened fills Faces when the row
 * can take all of it. Once Faces holds a pick and the distance reads, the
 * surface previews as a surface, and an engine refusal (a distance past the
 * faces' tightest bend, an offset the kernel could not make) shows in the
 * dialog. Apply writes the statement, each pick an argument of its own; the
 * re-render is the result, editor undo the rollback.
 *
 * A timeline double-click on an offset surface's row reopens it over the
 * statement: the view rolls back to just before it, Faces opens on one
 * "Current" chip per argument — or "Current: last selection" for a
 * statement that names none —, each kept as written until it is taken
 * out, the field on its own distance, and Apply sends only what changed.
 * The preview then reads the faces as they were before the statement. The
 * rows, the gestures, editing and the preview are the operand-row dialogs'
 * ({@link OperandRowService}).
 */
export class OffsetSurfaceFeatureService
  extends OperandRowService<OffsetSurfaceRow, never, OffsetSurfaceWires, OffsetSurfacePanel> {
  constructor(
    container: HTMLElement,
    viewer: Viewer,
    _navbar: Navbar,
    launcher: FeatureLauncher = detachedLauncher(),
    hooks: OperandRowHooks = {},
  ) {
    super(container, viewer, launcher, hooks, new OffsetSurfacePanel(container), {
      kind: 'offset-surface',
      noun: 'offset surface',
      create: applyOffsetSurface,
      edit: applyOffsetSurfaceEdit,
      extraRows: {},
    });
  }

  /** Faces of a solid, or a surface whole: a body is all it needs. */
  protected isAvailable(sceneObjects: SceneObjectRender[]): boolean {
    return hasSolid(sceneObjects) || hasSurface(sceneObjects);
  }

  /** The faces and the distance, with the declaration a new name commits. */
  protected createRequest(rows: RowLists<OffsetSurfaceRow, OperandInputRef>): OffsetSurfaceApplyOptions | Blocked {
    const read = this.panel.readDistance();
    return 'error' in read ? read : { ...rows, ...read };
  }

  /**
   * Only what changed: the faces re-picked — the statement's own kept by
   * their place, and a statement of none left offsetting the selection
   * before it until a pick —, and the distance when it differs from the
   * statement's own.
   */
  protected editRequest(rows: RowEdits<OffsetSurfaceRow>, parsed: ParsedOffsetSurface): OffsetSurfaceEditOptions | Blocked {
    const read = this.panel.readDistance();
    if ('error' in read) {
      return read;
    }
    return { ...rows, ...(read.distance !== parsed.distance ? read : {}), ...this.editSession(rows) };
  }

  /** The faces and the distance; an edit reads the faces as of before its statement. */
  protected ghostRequest(rows: RowLists<OffsetSurfaceRow, GhostOperandRef>): OffsetSurfaceGhostRequest | null {
    const read = this.panel.readDistance();
    if ('error' in read) {
      return null;
    }
    const edited = this.editedStatement;
    return {
      feature: 'offset-surface',
      distance: read.distance,
      ...rows,
      ...(edited ? { exclude: { filePath: edited.filePath, line: edited.line } } : {}),
    };
  }

  /** The field on the statement's own distance. */
  protected override seedEdit(parsed: ParsedOffsetSurface): void {
    this.panel.seedDistance(parsed.distance);
  }
}
