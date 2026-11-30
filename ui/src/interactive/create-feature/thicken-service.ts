import {
  applyThicken, applyThickenEdit,
  type FeatureSourcesResult, type GhostOperandRef, type OperandInputRef, type ThickenApplyOptions,
  type ThickenEditOptions, type ThickenGhostRequest,
} from '../../api';
import { hasSolid, hasSurface } from '../../helpers/scene-utils';
import type { SceneObjectRender, SourceLocation } from '../../types';
import type { Navbar } from '../../ui/navbar';
import type { Viewer } from '../../viewer';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { detachedLauncher, type FeatureLauncher } from './feature-button';
import { OperandRowService, type Blocked, type OperandRowHooks, type RowEdits, type RowLists } from './operand-row-service';
import { enclosingPartLocOf, scopePartLocation } from './scope-targets';
import { ThickenPanel, type ThickenExtraRow, type ThickenRow } from './thicken-panel';

/** The parsed statement the dialog edits. */
type ParsedThicken = ParsedFeatureOf<'thicken'>;

/** What the Thicken dialog reads and sends, each with its surfaces row. */
type ThickenWires = {
  parsed: ParsedThicken;
  sources: Extract<FeatureSourcesResult, { feature: 'thicken' }>;
  create: ThickenApplyOptions;
  edit: ThickenEditOptions;
  ghost: ThickenGhostRequest;
};

/**
 * The Thicken dialog, opened from the Surfaces menu: `thicken(thickness,
 * surfaces)`, a surface given a thickness and so turned into a solid, which
 * is fused with what it touches (Add), cut out of the model (Remove) or kept
 * as a body of its own (New). Its rows ({@link ThickenPanel}) collect the
 * surfaces — a click on a surface takes it whole, a click on a face of a
 * solid that face — and the solids the boolean is narrowed to (Scope, for
 * Add and Remove); the Thickness field takes a length or an expression, its
 * sign the side, and Symmetric puts half of it to each side. A selection
 * made before the dialog opened fills Surfaces when the row can take all of
 * it. Once Surfaces holds a pick and the thickness reads, the solid previews
 * in the colour of the material it adds or removes, and an engine refusal (a
 * thickness past the tightest bend, a closed surface) shows in the dialog.
 * Apply writes the statement; the re-render is the result, editor undo the
 * rollback.
 *
 * A timeline double-click on a thicken's row reopens it over the statement:
 * the view rolls back to just before it, Surfaces opens on one "Current"
 * chip per surface the statement names, each kept as written until it is
 * taken out, the options and the scope as written, and Apply sends only
 * what changed. The preview then reads the surfaces as they were before the
 * statement consumed them. The rows, the gestures, editing and the preview
 * are the operand-row dialogs' ({@link OperandRowService}).
 */
export class ThickenFeatureService extends OperandRowService<ThickenRow, ThickenExtraRow, ThickenWires, ThickenPanel> {
  /** An edit's part: the part() the edited statement sits in, read off the scene the edit opened from. */
  private editPart: SourceLocation | null = null;

  constructor(
    container: HTMLElement,
    viewer: Viewer,
    _navbar: Navbar,
    launcher: FeatureLauncher = detachedLauncher(),
    hooks: OperandRowHooks = {},
  ) {
    const panel = new ThickenPanel(container);
    super(container, viewer, launcher, hooks, panel, {
      kind: 'thicken',
      noun: 'thicken',
      create: applyThicken,
      edit: applyThickenEdit,
      extraRows: { scope: panel.scope },
    });
    panel.scope.partLocation = () => this.scopePart();
  }

  /** A surface to thicken, or a solid whose faces to thicken: a body is all it needs. */
  protected isAvailable(sceneObjects: SceneObjectRender[]): boolean {
    return hasSolid(sceneObjects) || hasSurface(sceneObjects);
  }

  /** The surfaces, the operation, the thickness with the declaration a new name commits, Symmetric, and the scope — none for New. */
  protected createRequest(rows: RowLists<ThickenRow, OperandInputRef>): ThickenApplyOptions | Blocked {
    const read = this.panel.readThickness();
    if ('error' in read) {
      return read;
    }
    const { value, ...declared } = read;
    return {
      ...rows,
      op: this.panel.op,
      thickness: value,
      symmetric: this.panel.symmetric,
      scope: this.panel.scope.createRefs(),
      ...declared,
    };
  }

  /**
   * Only what changed: the surfaces re-picked — the statement's own kept by
   * their place —, the thickness, the operation and Symmetric where they
   * differ from the statement's (Symmetric turned off sends `false`), and
   * the scope once the user changed it, or `[]` for New over a statement
   * that has one.
   */
  protected editRequest(rows: RowEdits<ThickenRow>, parsed: ParsedThicken): ThickenEditOptions | Blocked {
    const read = this.panel.readThickness();
    if ('error' in read) {
      return read;
    }
    const { value, ...declared } = read;
    return {
      ...rows,
      ...(value !== parsed.thickness ? { thickness: value, ...declared } : {}),
      op: this.panel.op !== parsed.op ? this.panel.op : undefined,
      symmetric: this.panel.symmetric !== parsed.symmetric ? this.panel.symmetric : undefined,
      scope: this.panel.scope.editRefs(parsed.scopeTexts.length),
      ...this.editSession(rows),
    };
  }

  /** The surfaces with the operation, the thickness and Symmetric; an edit reads the surfaces as of before its statement. */
  protected ghostRequest(rows: RowLists<ThickenRow, GhostOperandRef>): ThickenGhostRequest | null {
    const read = this.panel.readThickness();
    if ('error' in read) {
      return null;
    }
    const edited = this.editedStatement;
    return {
      feature: 'thicken',
      op: this.panel.op,
      thickness: read.value,
      symmetric: this.panel.symmetric,
      ...rows,
      ...(edited ? { exclude: { filePath: edited.filePath, line: edited.line } } : {}),
    };
  }

  /** The options as written, and the scope on one kept chip per argument of its chain, offering the solids of the statement's own part. */
  protected override seedEdit(parsed: ParsedThicken): void {
    const target = this.editedStatement!;
    this.editPart = enclosingPartLocOf(target, this.scene);
    this.panel.seedOptions(parsed);
    this.panel.scope.seedKeeps(parsed, target.filePath);
  }

  /**
   * The part whose solids Scope offers: an edit's own, or the part a new
   * statement lands in — that of the first surface picked, else the active
   * part ({@link scopePartLocation}).
   */
  private scopePart(): SourceLocation | null {
    return this.isEditing ? this.editPart : scopePartLocation(this.firstSurfaceAt(), this.scene);
  }

  /** The statement that made the first surface picked — a surface whole, or the body a face is of — or null while there is none. */
  private firstSurfaceAt(): SourceLocation | null {
    const held = this.panel.slot('surfaces').picks();
    const first = 'keep' in held ? undefined : held.picks[0];
    if (first?.kind === 'object') {
      return first.row.sourceLocation ?? null;
    }
    if (first?.kind === 'entity') {
      const shapeId = first.entity.shapeId;
      return this.scene.find(obj => obj.sceneShapes?.some(shape => shape.shapeId === shapeId))?.sourceLocation ?? null;
    }
    return null;
  }
}
