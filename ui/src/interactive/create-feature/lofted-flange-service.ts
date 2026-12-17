import {
  applyLoftedFlange, applyLoftedFlangeEdit,
  type FeatureEditTarget, type FeatureScalarValue, type FeatureSourcesResult, type GhostSolid,
  type LoftedFlangeApplyOptions, type LoftedFlangeEditOptions, type LoftedFlangeGhostRequest, type RipPoint,
} from '../../api';
import type { SceneObjectRender } from '../../types';
import type { Viewer } from '../../viewer';
import type { EditSessionInfo } from '../edit-session';
import type { FeatureDialogExit, ParsedFeatureOf } from '../feature-dialog-registry';
import { detachedLauncher, type FeatureLauncher } from './feature-button';
import type { FlangeHooks } from './flange-service';
import { EMPTY_LOFT_SKETCH, LoftedFlangePanel, type LoftedFlangeRow } from './lofted-flange-panel';
import { OperandRowService, type Blocked } from './operand-row-service';
import { RipPointLocator, type LineSegment } from './rip-point-row';
import { statedThickness } from './rules-thickness-line';
import { scopePartLocation } from './scope-targets';
import { collectSketchProfiles } from './sketch-profiles';
import type { TabPlace } from './tab-service';

/** The parsed statement the dialog edits. */
type ParsedLoftedFlange = ParsedFeatureOf<'lofted-flange'>;

/** What the Lofted Flange dialog reads and sends: no operand rows, its two profiles and its rip beside them. */
type LoftedFlangeWires = {
  parsed: ParsedLoftedFlange;
  sources: Extract<FeatureSourcesResult, { feature: 'lofted-flange' }>;
  create: LoftedFlangeApplyOptions;
  edit: LoftedFlangeEditOptions;
  ghost: LoftedFlangeGhostRequest;
};

/** What the page tells the dialog: the rules a lofted flange follows, as a flange's. */
export type LoftedFlangeHooks = FlangeHooks;

/**
 * The sheet metal Lofted Flange dialog, opened from the Sheet Metal menu:
 * `loftedFlange(a, b)` joins two sketch profiles on parallel planes with a
 * sheet of flat walls and bends — a square-to-round, a cone, a hopper —
 * that still unfolds. Its rows ({@link LoftedFlangePanel}) take the two
 * sketches, how curved regions are made and cut, where closed profiles are
 * split, and the side of the profiles the thickness goes to.
 *
 * It can start a part: in a part that states no rules, a Thickness field
 * stands in for them, and Apply writes `sheetMetal(thickness)` ahead of the
 * statement, as the Tab dialog does.
 *
 * The transition previews as added material once both profiles are chosen
 * and the fields read; a field that does not read (a count of 0) refuses
 * the preview in the words Apply would use, and an engine refusal (one
 * profile open and the other closed, profiles on one plane) shows in the
 * dialog and holds Apply. Each
 * preview answers where the sheet is split, which the marker on the model
 * draws ({@link getRipMarker}: it is a `RipMarkerHost`), and what a region
 * asked rolled that stays faceted is told, shown as a note. A timeline
 * double-click reopens the dialog over the statement, its profiles as the
 * sketches they are and its rip as written, each kept until re-picked.
 */
export class LoftedFlangeFeatureService extends OperandRowService<never, LoftedFlangeRow, LoftedFlangeWires, LoftedFlangePanel> {
  /** Where the sheet is split changed, or there is no such place any more. */
  onRipChanged?: () => void;
  /**
   * Where the pointer's last press lands on the lines of a clicked sketch
   * shape: the viewport's own reading unless a caller brings another.
   */
  locateRip: (segments: readonly LineSegment[]) => RipPoint | null;

  private readonly rules: LoftedFlangeHooks;
  /** Where the last preview that answered split the sheet; null for one that split nowhere (open profiles). */
  private answeredRip: RipPoint | null = null;
  /**
   * Where the preview on show splits the sheet: a point, null for nowhere
   * (open profiles), undefined while no preview is on show — the picked
   * point, or an edit's own as it last built, then stands in.
   */
  private shownRip: RipPoint | null | undefined = undefined;
  /** Edit mode: where the edited statement split the sheet when it last built, until a preview answers. */
  private builtRip: RipPoint | null = null;
  /** What the marker was last told, for telling it only of a change. */
  private markedRip: string | null = null;
  /** The point the Rip point row held when the options were last read, for telling a pick or a ✕ from any other change. */
  private heldRip: string | null = null;

  constructor(
    container: HTMLElement,
    viewer: Viewer,
    launcher: FeatureLauncher = detachedLauncher(),
    hooks: LoftedFlangeHooks = {},
  ) {
    const locator = new RipPointLocator(viewer, container);
    // The row reads the service's locator when a click lands, so a caller's own is the one asked.
    const located: { ask: (segments: readonly LineSegment[]) => RipPoint | null } = { ask: segments => locator.locate(segments) };
    const panel = new LoftedFlangePanel(container, segments => located.ask(segments));
    super(container, viewer, launcher, hooks, panel, {
      kind: 'lofted-flange',
      noun: 'lofted flange',
      create: applyLoftedFlange,
      edit: applyLoftedFlangeEdit,
      extraRows: { profile: panel.profile, second: panel.second, rip: panel.rip },
      ghostKind: 'add',
    });
    this.rules = hooks;
    this.locateRip = segments => locator.locate(segments);
    located.ask = segments => this.locateRip(segments);
    panel.onEditRules = () => {
      const place = this.place();
      this.exit();
      this.rules.onEditRules?.(place);
    };
  }

  // -------------------------------------------------------------------------
  // The rip on the model
  // -------------------------------------------------------------------------

  /**
   * Where the marker stands: where the preview on show splits the sheet —
   * nowhere for open profiles —; before a preview answers, the point the
   * Rip point row holds, else where an edited statement last split it.
   * Null while the dialog is closed.
   */
  getRipMarker(): RipPoint | null {
    if (!this.isActive) {
      return null;
    }
    if (this.shownRip !== undefined) {
      return this.shownRip;
    }
    return this.panel.rip.point() ?? this.builtRip;
  }

  override exit(opts: FeatureDialogExit = {}): void {
    super.exit(opts);
    this.forgetRip();
    this.syncMarker();
  }

  override enter(): void {
    this.forgetRip();
    super.enter();
    this.syncMarker();
  }

  override enterEdit(target: FeatureEditTarget, parsed: ParsedLoftedFlange, info: Omit<EditSessionInfo, 'target'>): void {
    this.forgetRip();
    super.enterEdit(target, parsed, info);
    this.syncMarker();
  }

  private forgetRip(): void {
    this.heldRip = null;
    this.answeredRip = null;
    this.shownRip = undefined;
    this.builtRip = null;
  }

  /** Tell the marker when where it stands changed. */
  private syncMarker(): void {
    const marker = this.getRipMarker();
    const key = marker ? marker.join(',') : null;
    if (key !== this.markedRip) {
      this.markedRip = key;
      this.onRipChanged?.();
    }
  }

  // -------------------------------------------------------------------------
  // What the tool says
  // -------------------------------------------------------------------------

  /** A lofted flange joins two sketches: two in the scene is what the launcher asks. */
  protected isAvailable(sceneObjects: SceneObjectRender[]): boolean {
    return collectSketchProfiles(sceneObjects).length >= 2;
  }

  /** Both profiles, the rip when one is picked, and every option. */
  protected createRequest(): LoftedFlangeApplyOptions | Blocked {
    const profiles = this.createProfiles();
    if ('error' in profiles) {
      return profiles;
    }
    const values = this.panel.read();
    if ('error' in values) {
      return { ...values, refusesPreview: true };
    }
    return { ...values, ...profiles, rip: this.panel.rip.createValue() };
  }

  /** The two sketches a new statement names, or the message of the row that has none to give. */
  private createProfiles(): Pick<LoftedFlangeApplyOptions, 'profile' | 'second'> | Blocked {
    const rows = [this.panel.profile, this.panel.second];
    for (const row of rows) {
      if (!row.createValue()) {
        return { error: row.emptyProfile };
      }
      if (row.selectedOption()?.hasGeometry === false) {
        return { error: EMPTY_LOFT_SKETCH };
      }
    }
    return { profile: rows[0].createValue()!, second: rows[1].createValue()! };
  }

  /**
   * Every option restated; each profile left out while it is the
   * statement's own, and the rip kept as written until it is picked anew or
   * taken out.
   */
  protected editRequest(): LoftedFlangeEditOptions | Blocked {
    for (const row of [this.panel.profile, this.panel.second]) {
      if (row.selectedOption()?.hasGeometry === false) {
        return { error: EMPTY_LOFT_SKETCH };
      }
    }
    const values = this.panel.read();
    if ('error' in values) {
      return { ...values, refusesPreview: true };
    }
    const { thickness: _thickness, ...options } = values;
    return {
      ...options,
      profile: this.panel.profile.editValue(),
      second: this.panel.second.editValue(),
      rip: this.panel.rip.editValue(),
      ...this.editSession({}),
    };
  }

  /** Both sketches as the preview addresses them, with the values once they all read. */
  protected ghostRequest(): LoftedFlangeGhostRequest | null {
    const profile = this.panel.profile.sketch();
    const second = this.panel.second.sketch();
    if (!profile || !second
      || [this.panel.profile, this.panel.second].some(row => row.selectedOption()?.hasGeometry === false)) {
      return null;
    }
    const values = this.panel.read();
    if ('error' in values) {
      return null;
    }
    return {
      feature: 'lofted-flange',
      op: values.op,
      profile,
      second,
      facets: values.facets,
      tolerance: values.tolerance,
      rolled: values.rolled,
      side: values.side,
      rip: this.panel.rip.point(),
      thickness: values.thickness ?? null,
    };
  }

  /** Both profiles on the statement's own, the rip and the options as written, and the marker where the statement last split the sheet. */
  protected override seedEdit(parsed: ParsedLoftedFlange): void {
    this.panel.profile.seedKeep(parsed.profileText);
    this.panel.second.seedKeep(parsed.secondText);
    this.panel.rip.seedKeep(parsed.ripText, parsed.rip);
    this.panel.seedOptions(parsed);
    this.builtRip = LoftedFlangeFeatureService.builtRipOf(this.editedStatement!, this.scene);
  }

  /** What the statement's own profiles resolve to: their chips read as the sketches they are, and the preview stands on them. */
  protected override seedSources(sources: LoftedFlangeWires['sources'] | null): void {
    this.panel.profile.setKeptSource(sources?.profile ?? null);
    this.panel.second.setKeptSource(sources?.second ?? null);
  }

  /**
   * The rip follows Profile 1 — a point of another sketch is no point of
   * it —, and the first profile says which part the statement lands in, and
   * so whose rules the dialog shows, or the Thickness field a part without
   * them takes.
   */
  protected override syncOptions(): void {
    this.panel.rip.followProfile(this.panel.profile.sketch());
    // A point picked, moved or taken out: the preview on show split the sheet for the old one, and no longer says where.
    const held = this.panel.rip.point()?.join(',') ?? null;
    if (held !== this.heldRip) {
      this.heldRip = held;
      this.shownRip = undefined;
    }
    const rules = this.rules.rulesFor?.(this.place()) ?? null;
    this.panel.setRules(rules ? { kFactor: LoftedFlangeFeatureService.statedKFactor(rules) } : null);
    this.panel.setThickness(rules
      ? { kind: 'rules', text: statedThickness(rules) }
      : { kind: this.editedStatement ? 'none' : 'field' });
    this.syncMarker();
  }

  /** The preview says where it split the sheet, and what a region asked rolled that stays faceted is told. */
  protected override previewDerived(derived: Record<string, FeatureScalarValue> | undefined): void {
    const at = [derived?.ripX, derived?.ripY, derived?.ripZ];
    this.answeredRip = at.every((n): n is number => typeof n === 'number' && Number.isFinite(n)) ? at as RipPoint : null;
    this.panel.setNote(typeof derived?.warning === 'string' ? derived.warning : null);
  }

  /** The marker follows the preview on show; with none, it falls back on the picked point. */
  protected override previewDrawn(solids: GhostSolid[] | null): void {
    this.shownRip = solids ? this.answeredRip : undefined;
    if (!solids) {
      this.panel.setNote(null);
    }
    this.syncMarker();
  }

  /** Where the lofted flange is, for whoever knows the rules: the edited statement, or the part a new one lands in. */
  private place(): TabPlace {
    const edited = this.editedStatement;
    if (edited) {
      return { statement: edited };
    }
    return { part: scopePartLocation(this.panel.profile.pickedAt() ?? this.panel.second.pickedAt(), this.scene) };
  }

  /** The K-factor a rules row states; null when it leaves it to the engine's default. */
  private static statedKFactor(rules: SceneObjectRender): number | null {
    const kFactor: unknown = rules.object?.kFactor;
    return typeof kFactor === 'number' && Number.isFinite(kFactor) ? kFactor : null;
  }

  /** Where the statement at `target` split the sheet when it last built, as its row in `scene` says; null for none. */
  private static builtRipOf(target: { filePath: string; line: number }, scene: SceneObjectRender[]): RipPoint | null {
    const row = scene.find(obj => obj.sourceLocation?.filePath === target.filePath && obj.sourceLocation.line === target.line);
    const built: unknown = row?.object?.builtRip;
    return Array.isArray(built) && built.length === 3 && built.every(n => typeof n === 'number' && Number.isFinite(n))
      ? built as RipPoint
      : null;
  }
}
