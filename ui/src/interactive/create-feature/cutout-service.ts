import {
  applyCutout, applyCutoutEdit,
  type CutoutApplyOptions, type CutoutEditOptions, type CutoutGhostRequest,
  type FeatureScalarValue, type FeatureSourcesResult, type SourceSlotRef,
} from '../../api';
import type { SceneObjectRender, SourceLocation } from '../../types';
import type { Viewer } from '../../viewer';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { EMPTY_SKETCH } from './contour-profile-row';
import { CutoutPanel, type CutoutRow } from './cutout-panel';
import { detachedLauncher, type FeatureLauncher } from './feature-button';
import { OperandRowService, type Blocked, type OperandRowHooks } from './operand-row-service';
import { enclosingPartLocOf, scopePartLocation } from './scope-targets';
import { collectSketchProfiles } from './sketch-profiles';

/** The parsed statement the dialog edits. */
type ParsedCutout = ParsedFeatureOf<'cutout'>;

/** What the Cut-out dialog reads and sends: no operand rows, its profile and its scope beside them. */
type CutoutWires = {
  parsed: ParsedCutout;
  sources: Extract<FeatureSourcesResult, { feature: 'cutout' }>;
  create: CutoutApplyOptions;
  edit: CutoutEditOptions;
  ghost: CutoutGhostRequest;
};

/**
 * The sheet metal Cut-out dialog, opened from the Sheet Metal menu:
 * `cutout(profile)` cuts a closed sketch profile out of the walls of a sheet
 * metal part, projected along its sketch's normal and cut square to the
 * sheet. Its rows ({@link CutoutPanel}) take the profile's sketch — the
 * active one by default —, which walls along the projection it cuts, and
 * the parts it is scoped to. Where the sketch is tilted to the wall, as the
 * preview says, the Extent row shows which footprint is cut; an edit opens
 * it as the statement last built, until the preview answers.
 *
 * The removed material previews in the colour of a cut once a profile is
 * chosen; an engine refusal (an open profile, a profile that meets no wall,
 * a cut across a bend) shows in the dialog. A timeline double-click reopens
 * the dialog over the statement, its profile and its scope as "Current: …"
 * chips kept as written until re-picked.
 */
export class CutoutFeatureService extends OperandRowService<never, CutoutRow, CutoutWires, CutoutPanel> {
  /** The scope's sources the engine named for the edited statement, by argument; empty until it answers. */
  private sourceScope: readonly SourceSlotRef[] = [];
  /** Edit mode: the part the edited statement is in, whose solids Scope offers. */
  private editPart: SourceLocation | null = null;

  constructor(
    container: HTMLElement,
    viewer: Viewer,
    launcher: FeatureLauncher = detachedLauncher(),
    hooks: OperandRowHooks = {},
  ) {
    const panel = new CutoutPanel(container);
    super(container, viewer, launcher, hooks, panel, {
      kind: 'cutout',
      noun: 'cut-out',
      create: applyCutout,
      edit: applyCutoutEdit,
      extraRows: { profile: panel.profile, scope: panel.scope },
      ghostKind: 'remove',
    });
    panel.scope.partLocation = () => this.scopePart();
  }

  // -------------------------------------------------------------------------
  // What the tool says
  // -------------------------------------------------------------------------

  /** A cut-out is cut along a sketch: one in the scene is all the launcher asks. */
  protected isAvailable(sceneObjects: SceneObjectRender[]): boolean {
    return collectSketchProfiles(sceneObjects).length > 0;
  }

  /** The profile, the options other than their defaults, and the scope — none cuts every part the profile meets. */
  protected createRequest(): CutoutApplyOptions | Blocked {
    const profile = this.panel.profile.createValue();
    if (!profile) {
      return { error: this.panel.profile.emptyProfile };
    }
    if (this.panel.profile.selectedOption()?.hasGeometry === false) {
      return { error: EMPTY_SKETCH };
    }
    const scope = this.panel.scope.createRefs() ?? [];
    return { profile, ...this.panel.values(), ...(scope.length > 0 ? { scope } : {}) };
  }

  /**
   * Every option restated, a default by leaving it out (the server writes
   * no chain for it); the profile left out while it is the statement's own,
   * the scope while the user has not changed it.
   */
  protected editRequest(_rows: object, parsed: ParsedCutout): CutoutEditOptions | Blocked {
    return {
      ...this.panel.values(),
      profile: this.panel.profile.editValue(),
      scope: this.panel.scope.editRefs(parsed.scopeTexts.length),
      ...this.editSession({}),
    };
  }

  /** The profile, the options and the scope as the preview addresses them; an edit reads the walls as of before its statement. */
  protected ghostRequest(): CutoutGhostRequest | null {
    const profile = this.panel.profile.sketch();
    if (!profile || this.panel.profile.selectedOption()?.hasGeometry === false) {
      return null;
    }
    const scope = this.panel.scope.ghostRefs(this.sourceScope);
    if (!scope) {
      return null;
    }
    const edited = this.editedStatement;
    return {
      feature: 'cutout',
      profile,
      extent: this.panel.extent,
      through: this.panel.through,
      scope,
      ...(edited ? { exclude: { filePath: edited.filePath, line: edited.line } } : {}),
    };
  }

  /**
   * The profile and the scope on the statement's own as "Current: …" chips,
   * the options as written, and the Extent row as the statement last built:
   * on show where its sketch was tilted, until the preview says.
   */
  protected override seedEdit(parsed: ParsedCutout): void {
    const target = this.editedStatement!;
    // The edited row still renders in the scene the edit opens over.
    this.editPart = enclosingPartLocOf(target, this.scene);
    this.sourceScope = [];
    this.panel.profile.seedKeep(parsed.profileText);
    this.panel.seedOptions(parsed);
    this.panel.scope.seedKeeps(parsed, target.filePath);
    this.panel.setTilted(CutoutFeatureService.builtTilted(target, this.scene));
  }

  /** What the statement's own profile and scope resolve to, which their chips light and the preview stands on. */
  protected override seedSources(sources: CutoutWires['sources'] | null): void {
    this.panel.profile.setKeptSource(sources?.profile ?? null);
    this.sourceScope = sources?.scope ?? [];
  }

  /** The preview says whether the sketch is tilted to a wall the cut goes through: the Extent row follows. */
  protected override previewDerived(derived: Record<string, FeatureScalarValue> | undefined): void {
    if (derived && typeof derived.tilted === 'boolean') {
      this.panel.setTilted(derived.tilted);
    }
  }

  /**
   * The part whose solids Scope offers: an edit's own, or the part a new
   * statement lands in — that of the profile's sketch, else the active part
   * ({@link scopePartLocation}).
   */
  private scopePart(): SourceLocation | null {
    return this.isEditing ? this.editPart : scopePartLocation(this.panel.profile.pickedAt(), this.scene);
  }

  /** Whether the statement at `target` was built from a sketch tilted to its wall, as its row in `scene` says. */
  private static builtTilted(target: { filePath: string; line: number }, scene: SceneObjectRender[]): boolean {
    const row = scene.find(obj => obj.sourceLocation?.filePath === target.filePath && obj.sourceLocation.line === target.line);
    return row?.object?.tilted === true;
  }
}
