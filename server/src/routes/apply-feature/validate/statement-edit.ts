// In-place statement edit request validation: the per-feature option slots an edit dialog commits.

import {
  COMPOSITE_CURVE_FEATURE,
  faceProfileRefusal,
  shapedConnectorRotate,
  validConnectorAnchor,
  validConnectorOffset,
  validValueExpr,
  type ApplyFeatureEditSpec,
  type ConnectorAnchorSpec,
  type FeatureStatementEditTarget,
  type OffsetEditOptions,
  type RegionPickSpec,
  type ValueExpr,
} from '../../../apply-feature-edit/index.ts';
import {
  validateScopeEdits,
  validateSketchLoc,
  type EditScopeTargetInput,
  type SketchLoc,
} from '../locations.ts';
import { validateChains, validatePick, validatePicks, validateSketchPicks, type Pick, type PickChain } from '../picks.ts';
import { validateRegionEdits } from '../regions.ts';
import { normalizePath } from '../../../normalize-path.ts';
import { validateBooleanEdit } from './boolean.ts';
import { validateColorEdit } from './color.ts';
import { isKeepSlot, isSketchProfileFeature } from './common.ts';
import { validateCopyEdit, type CopyEditAxisInput } from './copy.ts';
import {
  extrudeKindRefusal,
  FACE_PROFILE_SHAPE,
  validateExtrudeOptions,
  validateFaceProfilePick,
} from './extrude.ts';
import { validateHelixOption, validateHelixSource, type HelixSourceInput } from './helix.ts';
import { validateIntersectionCurveEdit, type IntersectionCurveEditRequest } from './intersection-curve.ts';
import { validateProjectedCurveEdit, type ProjectedCurveEditRequest } from './projected-curve.ts';
import { validateOffsetCurveEdit, type OffsetCurveEditRequest } from './offset-curve.ts';
import { validateBridgeEdit } from './bridge.ts';
import { validateCompositeCurveEdit, type CompositeCurveEditRequest } from './composite-curve.ts';
import { validateThickenEdit, type ThickenEditRequest } from './thicken.ts';
import { validateOffsetSurfaceEdit, type OffsetSurfaceEditRequest } from './offset-surface.ts';
import { validateFillEdit, type FillEditRequest } from './fill.ts';
import { validateDeleteFaceEdit, type DeleteFaceEditRequest } from './delete-face.ts';
import { validateBendEdit, type BendEditRequest } from './bend.ts';
import { validateJogEdit, type JogEditRequest } from './jog.ts';
import { validateSheetMetalRules } from './sheet-metal-rules.ts';
import { validateTabOptions } from './tab.ts';
import { validateFlangeEdit, type FlangeEditRequest } from './flange.ts';
import { validateContourFlangeEdit, type ContourFlangeEditRequest } from './contour-flange.ts';
import { validateLoftedFlangeEdit } from './lofted-flange.ts';
import { validateHemEdit, type HemEditRequest } from './hem.ts';
import { validateCutoutEdit } from './cutout.ts';
import { validateRebendEdit, validateUnbendEdit } from './unbend.ts';
import { EndInputs, type EndInput } from '../end-inputs.ts';
import { DirectionInputs } from '../direction-inputs.ts';
import { CurveProfile, type ProfileEditInput } from '../curve-profile.ts';
import { OperandInputs, type OperandEditInput, type OperandInput } from '../operand-inputs.ts';
import type { SplitMode, SplitSolidEditInput } from '../split-targets.ts';
import {
  loftKindRefusal,
  loftProfilesPickGeometry,
  validateEditLoftGuides,
  validateLoftConnections,
  validateLoftOptions,
  validateLoftProfiles,
  type EditLoftGuideInput,
  type EditLoftProfileInput,
  type LoftConnectionInput,
} from './loft.ts';
import { validateMirrorEdit } from './mirror.ts';
import {
  validateChamferOptions,
  validateOffsetOptions,
  validateShellJoinType,
  validateTextOptions,
} from './options.ts';
import { validatePlaneEdit, type PlaneEditBaseInput } from './plane.ts';
import { MAX_PROJECT_SKETCHES, validateProjectSketches } from './project.ts';
import { validateRepeatEdit, type RepeatEditAxisInput, type RepeatPlaneInput } from './repeat.ts';
import { revolveKindRefusal, validateRevolveAxis, validateRevolveOptions, type RevolveAxisInput } from './revolve.ts';
import { validateRibOptions } from './rib.ts';
import { validateHoleFasten, validateHoleOptions, validateHolePlacements, type HoleFastenInput, type HolePlacementInput } from './hole.ts';
import { validateRotateEdit } from './rotate.ts';
import { validateTranslateEdit } from './translate.ts';
import { validateSplitEdit, type SplitPlaneInput } from './split.ts';
import { SurfaceRequests } from './surface.ts';
import { sweepKindRefusal, sweepPathIsProfile, validateSweepOptions, validateSweepPath, type SweepPathInput } from './sweep.ts';

/** Features whose statements the dialogs can rewrite in place. */
const EDITABLE_FEATURES = new Set(['extrude', 'sweep', 'loft', 'shell', 'fillet', 'chamfer', 'revolve', 'text', 'wrap', 'sketch', 'repeat', 'copy', 'mirror', 'rotate', 'translate', 'boolean', 'helix', 'plane', 'offset', 'project', 'rib', 'connector', 'hole', 'split', 'color', 'intersection-curve', 'projected-curve', 'offset-curve', 'bridge', 'curve', 'thicken', 'offset-surface', 'fill', 'delete-face', 'sheet-metal-rules', 'tab', 'flange', 'contour-flange', 'lofted-flange', 'bend', 'jog', 'hem', 'cutout', 'unbend', 'rebend']);

export type StatementEditRequest = {
  feature: ApplyFeatureEditSpec['feature'];
  target: SketchLoc;
  edit: FeatureStatementEditTarget;
  value?: ValueExpr;
  rawArgs?: string;
  /** Offset's toggles; always explicit on an edit (a cleared box clears the option). */
  offset?: OffsetEditOptions;
  /** Re-picked selection for shell/fillet/chamfer; absent keeps the args. */
  picks?: Pick[];
  chains?: PickChain[];
  /**
   * A re-sourced projection's whole-sketch references (`project(s1)`), by
   * call site; set together with `picks` (either may be empty). Absent
   * keeps the statement's own arguments.
   */
  projectSketches?: SketchLoc[];
  /** Re-picked sketch edges for a 2D offset; absent keeps the args. */
  sketchPicks?: { shapeId: string }[];
  /** Re-sourced extrude profile sketch; absent keeps the statement's. */
  extrudeProfile?: SketchLoc;
  /** Re-picked extrude profile face (`extrude(d, <face>)`); excludes `extrudeProfile`. */
  extrudeProfileFace?: Pick;
  /**
   * A surface's re-picked profile when it is no sketch, for every profile
   * feature whose surface takes one profile (extrude, revolve, sweep): the
   * picks of a curve operand's row — one curve by its statement, or edges
   * of a body (`extrude(d, <curves>).surface()`, `revolve(a, n,
   * <curves>).surface()`, `sweep(p, <curves>).surface()`); excludes the
   * feature's other re-sourced profile slots.
   */
  profileCurves?: ProfileEditInput[];
  /** Re-picked extrude up-to-face target; the keep case rides the edit target. */
  extrudeToFace?: Pick;
  /** Re-sourced tab profile sketch; absent keeps the statement's. */
  tabProfile?: SketchLoc;
  /** The flange's re-picked edges and its target, kept, re-sourced or none; its values ride the edit target itself. */
  flange?: { edges?: FlangeEditRequest['edges']; upTo: FlangeEditRequest['upTo'] };
  /** The contour flange's re-sourced profile and re-picked edges; its values ride the edit target itself. */
  contourFlange?: { profile?: ContourFlangeEditRequest['profile']; edges?: ContourFlangeEditRequest['edges'] };
  /** The lofted flange's re-sourced profile sketches; each absent keeps the statement's own. Its values ride the edit target itself. */
  loftedFlange?: { profile?: SketchLoc; second?: SketchLoc };
  /** The hem's re-picked edges; absent keeps the statement's argument. Its values ride the edit target itself. */
  hem?: { edges?: HemEditRequest['edges'] };
  /** Re-sourced cut-out profile sketch; absent keeps the statement's. Its values ride the edit target itself, its scope the shared `scope`. */
  cutoutProfile?: SketchLoc;
  /**
   * The unbend's re-picked bend faces and fixed face, each absent to keep
   * the statement's own; `all` bends and a dropped face ride the edit
   * target itself.
   */
  unbend?: { bends?: Pick[]; fixed?: Pick };
  /** The rebend's other unbend, by call site; absent keeps the statement's. */
  rebendUnbend?: SketchLoc;
  /** Re-sourced rib spine sketch; absent keeps the statement's. */
  ribSpine?: SketchLoc;
  /**
   * Full replacement `.scope(…)` list, mixing kept targets (`verbatim` by
   * source index) with re-picked solid statements; absent keeps the
   * statement's own chain, `[]` drops it. Shared by every feature dialog
   * that writes the chain (rib, extrude, sweep, loft, revolve, thicken).
   */
  scope?: EditScopeTargetInput[];
  /** Re-sourced sweep path; absent keeps the statement's. */
  sweepPath?: SweepPathInput;
  /** Re-sourced sweep profile sketch; absent keeps the statement's. */
  sweepProfile?: SketchLoc;
  /** Re-sourced wrap sketch; absent keeps the statement's. */
  wrapSketch?: SketchLoc;
  /** Re-picked wrap target face; absent keeps the statement's. */
  wrapFace?: Pick;
  /** Re-sourced revolve profile sketch; absent keeps the statement's. */
  revolveProfile?: SketchLoc;
  /** Re-sourced revolve axis; absent keeps the statement's. */
  revolveAxis?: RevolveAxisInput;
  /** Re-sourced helix source (axis-family or face); absent keeps the statement's. */
  helixSource?: HelixSourceInput;
  /** The intersection curve's re-picked rows; an absent row keeps the statement's argument. */
  intersectionCurve?: IntersectionCurveEditRequest;
  /**
   * The projected curve's re-picked rows and its direction (new, or
   * `cleared`); each absent keeps the statement's own. The mode and what is
   * kept ride the edit target itself.
   */
  projectedCurve?: Omit<ProjectedCurveEditRequest, 'mode' | 'keep'>;
  /** The offset curve's re-picked rows; an absent row keeps the statement's argument. The distance rides the edit target itself. */
  offsetCurve?: Omit<OffsetCurveEditRequest, 'distance'>;
  /** The bridge's new ends; an absent end keeps the statement's own. The continuities and magnitudes ride the edit target itself. */
  bridge?: { from?: EndInput; to?: EndInput };
  /** The composite curve's new list of pieces, kept ones by their place; absent keeps the statement's argument list. */
  compositeCurve?: CompositeCurveEditRequest;
  /** The thicken's re-picked surfaces; absent keeps the statement's argument. Its values ride the edit target itself, its scope `scope`. */
  thicken?: { rows: ThickenEditRequest['rows'] };
  /** The offset surface's new list of faces; absent keeps the statement's arguments. The distance rides the edit target itself. */
  offsetSurface?: Omit<OffsetSurfaceEditRequest, 'distance'>;
  /** The fill's re-picked rows; an absent row keeps the statement's arguments. The continuity and the operation ride the edit target itself. */
  fill?: { rows: FillEditRequest['rows'] };
  /** The delete face's new list of faces; absent keeps the statement's arguments. The mode rides the edit target itself. */
  deleteFace?: Omit<DeleteFaceEditRequest, 'mode'>;
  /** The bend's new list of lines; absent keeps the statement's argument. Its options ride the edit target itself. */
  bend?: { rows: BendEditRequest['rows'] };
  /** The jog's new line; absent keeps the statement's argument. Its offset and options ride the edit target itself. */
  jog?: { rows: JogEditRequest['rows'] };
  /**
   * Full replacement loft profile list, one argument each — kept, a sketch,
   * a face, or a surface's curves (`loft(a, b, …).surface()`); absent keeps
   * the statement's.
   */
  loftProfiles?: EditLoftProfileInput[];
  /** Full replacement loft guide list; absent keeps the statement's. */
  loftGuides?: EditLoftGuideInput[];
  loftConnections?: LoftConnectionInput[];
  /**
   * The sketch retarget's new target (the sketch dialog's re-pick): a face
   * pick, an origin plane, or an existing plane() feature by call site.
   */
  sketchTarget?:
    | { kind: 'face'; pick: Pick }
    | { kind: 'standard'; plane: 'xy' | 'xz' | 'yz' }
    | { kind: 'planeRef'; loc: SketchLoc };
  /** Edited repeat's linear directions; keep axes stay by source position. */
  repeatDirections?: { axis: RepeatEditAxisInput; count: ValueExpr; value: ValueExpr }[];
  /** Edited repeat's axis (circular/rotate); keep stays by source position. */
  repeatAxis?: RepeatEditAxisInput;
  /** Edited repeat's mirror plane; keep stays the statement's own text. */
  repeatPlane?: { kind: 'keep' } | RepeatPlaneInput;
  /** Full replacement repeat target list; absent keeps the statement's. */
  repeatTargets?: ({ kind: 'verbatim'; sourceIndex: number } | { kind: 'feature'; loc: SketchLoc })[];
  /** Edited copy's linear directions; keep axes stay by source position. */
  copyDirections?: { axis: CopyEditAxisInput; count: ValueExpr; value: ValueExpr }[];
  /** Edited copy's axis (circular); keep stays by source position. */
  copyAxis?: CopyEditAxisInput;
  /**
   * Full replacement copy target list; absent keeps the statement's. A
   * re-picked target is a feature statement or a `connector()` the copy
   * copies as frames.
   */
  copyTargets?: (
    | { kind: 'verbatim'; sourceIndex: number }
    | { kind: 'feature' | 'connector'; loc: SketchLoc }
  )[];
  /**
   * Full replacement 2D copy target list — sketch-edge picks in argument
   * order, resolved to whole geometries by the sketch synthesis kernel.
   * The pause-before contract applies: no boundary rides along.
   */
  copySketchTargets?: { shapeId: string }[];
  /** The 2D copy's axis edge picks, one per sketch-edge direction in order. */
  copyAxisPicks?: { shapeId: string }[];
  /**
   * The edited follow copy's repeat (`copy(holes, bolt)`): keep the
   * statement's own, or re-pick a `repeat()` statement by call site.
   */
  copyPattern?: { kind: 'keep' } | { kind: 'repeat'; loc: SketchLoc };
  /** Edited mirror's plane; keep stays the statement's own text. */
  mirrorPlane?: { kind: 'keep' } | RepeatPlaneInput;
  /** Full replacement mirror target list; absent keeps the statement's. */
  mirrorTargets?: ({ kind: 'verbatim'; sourceIndex: number } | { kind: 'feature'; loc: SketchLoc })[];
  /**
   * Edited 2D mirror's line (the in-sketch form, where the plane slot would
   * be); keep stays the statement's own text, a picked sketch line rides
   * `mirrorAxisPicks`.
   */
  mirrorAxis?: { kind: 'keep' } | { kind: 'local'; axis: 'x' | 'y' } | { kind: 'sketch-edge' };
  /**
   * Full replacement 2D mirror target list — sketch-edge picks in argument
   * order, resolved to whole geometries by the sketch synthesis kernel.
   * The pause-before contract applies: no boundary rides along.
   */
  mirrorSketchTargets?: { shapeId: string }[];
  /** The 2D mirror's line pick — exactly one for a sketch-edge axis. */
  mirrorAxisPicks?: { shapeId: string }[];
  /** Edited split's cut as a plane or a sketched edge; keep stays the statement's own text. */
  splitPlane?: { kind: 'keep' } | SplitPlaneInput;
  /** Edited split's cut re-picked as a surface or a curve: the cut row's picks; absent leaves `splitPlane` to say. */
  splitCut?: OperandInput[];
  /** Edited split's tab: what its re-picked targets are read as — solid when the request leaves it out. */
  splitMode?: SplitMode;
  /** Full replacement solid target list (the Solid tab); absent keeps the statement's, empty makes the split implicit. */
  splitTargets?: SplitSolidEditInput[];
  /** Full replacement face target list (the Face tab): kept targets by their place, surfaces and faces picked; never empty. */
  splitFaceTargets?: OperandEditInput[];
  /** Edited rotate's axis; keep stays the statement's own text. */
  rotateAxis?: { kind: 'keep' } | RevolveAxisInput;
  /** Full replacement rotate target list; absent keeps the statement's. */
  rotateTargets?: ({ kind: 'verbatim'; sourceIndex: number } | { kind: 'feature'; loc: SketchLoc })[];
  /** Full replacement translate target list; absent keeps the statement's. */
  translateTargets?: ({ kind: 'verbatim'; sourceIndex: number } | { kind: 'feature'; loc: SketchLoc })[];
  /** Full replacement boolean target list; absent keeps the statement's. */
  booleanTargets?: ({ kind: 'verbatim'; sourceIndex: number } | { kind: 'feature'; loc: SketchLoc })[];
  /** Full replacement colour target list (the Solid tab); absent keeps the statement's arguments, `[]` makes the paint implicit. */
  colorTargets?: ({ kind: 'verbatim'; sourceIndex: number } | { kind: 'feature'; loc: SketchLoc })[];
  /** Full replacement plane base list; absent keeps the statement's. */
  planeBases?: PlaneEditBaseInput[];
  /**
   * The anchor a re-picked connector source narrows to; it rides the
   * synthesis, which appends the suffix to the args it renders.
   */
  connectorAnchor?: ConnectorAnchorSpec;
  /** True when a source payload carries picks — synthesis needs a boundary. */
  needsPicks: boolean;
  /** Hole: the full replacement placement list; absent keeps every placement as written. */
  holePlacements?: HolePlacementInput[];
  /** Hole: the `.fasten(…)` chain — absent keeps the statement's own, null drops it. */
  holeFasten?: HoleFastenInput | null;
};

/**
 * What the edit of every profile feature with a surface mode reads alike —
 * extrude, revolve and sweep: how the profile is re-sourced, the scope and
 * the region picks an edit writes, a re-picked curves profile. A loft's
 * profiles are its own list, one argument each.
 */
const SurfaceEdits = {
  /**
   * The `mode` of a re-sourced profile, or null when the edit keeps the
   * statement's own — which the build reads, so the result kind's refusal
   * weighs it as a sketch.
   */
  profileMode(body: any): unknown {
    return isKeepSlot(body?.profile) ? null : body.profile?.mode;
  },

  /**
   * The region picks an edit writes: none for a surface — the chain the
   * statement had goes, with the declarations it alone referenced, as an
   * emptied list drops them — else the dialog's.
   */
  regionPicks<T>(surface: boolean | undefined, picks: T): T | [] {
    return surface ? [] : picks;
  },

  /**
   * The scope and the region picks of a profile feature's edit, read onto
   * `result` and onto `edited`, the feature's own options: the scope as
   * every dialog that writes the chain sends it, the region picks as
   * {@link regionPicks} writes them, beside the profile sketch they belong
   * to. The refusal of either field, or null.
   */
  placement(
    body: any,
    result: StatementEditRequest,
    edited: { surface?: boolean; regionPicks?: RegionPickSpec[]; regionSketch?: { line: number; column: number } },
    regionSketch: { line: number; column: number } | undefined,
  ): { error: string } | null {
    const scopeResult = validateScopeEdits(body);
    if ('error' in scopeResult) {
      return scopeResult;
    }
    result.scope = scopeResult.scope;
    const regionResult = validateRegionEdits(body);
    if ('error' in regionResult) {
      return regionResult;
    }
    edited.regionPicks = SurfaceEdits.regionPicks(edited.surface, regionResult.regions);
    edited.regionSketch = regionSketch;
    return null;
  },

  /**
   * A re-picked curves profile — `{mode: "curves", picks}`: curves by their
   * statements, edges synthesized against the scene before the statement,
   * and arguments of the statement kept as written — onto `result`.
   */
  curves(profile: any, result: StatementEditRequest): StatementEditRequest | { error: string } {
    const picks = CurveProfile.validateEdit(profile.picks);
    if ('error' in picks) {
      return picks;
    }
    result.profileCurves = picks;
    result.needsPicks = result.needsPicks || CurveProfile.picksGeometry(picks);
    return result;
  },
};

/**
 * The in-place edit request's shape: the statement location plus the
 * dialog-editable options for that feature, plus optional re-sourced slots —
 * a re-picked selection, profile, path, or profile/guide list. Slots the
 * request omits are re-read from the statement at apply time and preserved
 * verbatim.
 */
export function validateStatementEdit(body: any): StatementEditRequest | { error: string } {
  const { feature, selectorOverride } = body ?? {};
  if (typeof feature !== 'string' || !EDITABLE_FEATURES.has(feature)) {
    return { error: 'feature must be "extrude", "rib", "sweep", "wrap", "loft", "revolve", "helix", "plane", "shell", "fillet", "chamfer", "text", "sketch", "repeat", "copy", "mirror", "rotate", "translate", "boolean", "offset", "project", "hole", "split", "intersection-curve", "projected-curve", "offset-curve", "bridge", "curve", "thicken", "offset-surface", "fill", "delete-face", "sheet-metal-rules", "tab", "flange", "contour-flange", "lofted-flange", "bend", "jog", "hem", "cutout", "unbend" or "rebend" for an edit' };
  }
  const target = validateSketchLoc(body?.edit);
  if (!target) {
    return { error: 'edit must be the {filePath, line, column} of the feature statement' };
  }
  const edit: FeatureStatementEditTarget = { line: target.line, column: target.column };
  const expected = body?.expectedStatement;
  if (expected !== undefined) {
    if (typeof expected !== 'string' || expected.length === 0 || expected.length > 4000) {
      return { error: 'expectedStatement must be the statement text from /api/feature/parse' };
    }
    edit.expectedStatement = expected;
  }
  const kind = feature as ApplyFeatureEditSpec['feature'];
  const base = { feature: kind, target, edit, needsPicks: false };
  // The profile sketch the region picks belong to when the statement keeps
  // its profile — the dialog reads it from the scene. Ignored across files.
  let regionSketch: { line: number; column: number } | undefined;
  if (body?.regionSketch !== undefined && body?.regionSketch !== null) {
    const loc = validateSketchLoc(body.regionSketch);
    if (!loc) {
      return { error: 'regionSketch must be the {filePath, line, column} of the profile sketch statement' };
    }
    if (normalizePath(loc.filePath) === normalizePath(target.filePath)) {
      regionSketch = { line: loc.line, column: loc.column };
    }
  }

  if (feature === 'extrude') {
    // The toFace field is NOT a keep-or-absent slot: absent means the
    // distance form (dropping any target the statement had), `keep` re-emits
    // the statement's own target text, `face` re-picks it, and
    // `first-face`/`last-face` swap it for that literal.
    const toFaceRaw = body?.toFace;
    const hasToFace = toFaceRaw !== undefined && toFaceRaw !== null;
    const options = validateExtrudeOptions(body, hasToFace);
    if ('error' in options) {
      return options;
    }
    edit.extrude = options;
    const result: StatementEditRequest = base;
    // The result kind against the rest of the request, as a create's is
    // checked: a surface refuses what the engine refuses beside
    // `.surface()`, a solid refuses curves as its profile. A kept profile
    // is the statement's own, which the build reads.
    const profileMode = SurfaceEdits.profileMode(body);
    const kindRefusal = extrudeKindRefusal(options, {
      toFace: hasToFace,
      ...SurfaceRequests.picked(body),
      profile: profileMode === 'face' || profileMode === 'curves' ? profileMode : 'sketch',
    });
    if (kindRefusal) {
      return { error: kindRefusal };
    }
    const scopeResult = validateScopeEdits(body);
    if ('error' in scopeResult) {
      return scopeResult;
    }
    result.scope = scopeResult.scope;
    const regionResult = validateRegionEdits(body);
    if ('error' in regionResult) {
      return regionResult;
    }
    edit.extrude.regionPicks = SurfaceEdits.regionPicks(options.surface, regionResult.regions);
    edit.extrude.regionSketch = regionSketch;
    if (hasToFace) {
      if (toFaceRaw.kind === 'keep' || toFaceRaw.kind === 'first-face' || toFaceRaw.kind === 'last-face') {
        edit.extrude.toFace = { kind: toFaceRaw.kind };
      } else if (toFaceRaw.kind === 'face') {
        const pick = validatePick(toFaceRaw.entity);
        if (!pick || pick.sub.type !== 'face') {
          return { error: 'a re-picked target must carry a {shapeId, sub:{type:"face", index}} pick' };
        }
        result.extrudeToFace = pick;
        result.needsPicks = true;
      } else {
        return { error: 'toFace must be {kind: "keep" | "first-face" | "last-face"} or {kind: "face", entity}' };
      }
    }
    if (isKeepSlot(body?.profile)) {
      return result;
    }
    if (body.profile?.mode === 'face') {
      // A re-picked face profile: swept as it stands, so it takes no thin
      // offsets, no regions and no through-all.
      const pick = validateFaceProfilePick(body.profile.entity);
      if (!pick) {
        return { error: FACE_PROFILE_SHAPE };
      }
      const refusal = faceProfileRefusal({
        distance: options.distance, thin: options.thin, toFace: hasToFace ? toFaceRaw : undefined,
        regionCount: regionResult.regions?.length ?? 0,
      });
      if (refusal) {
        return { error: refusal };
      }
      result.extrudeProfileFace = pick;
      result.needsPicks = true;
      return result;
    }
    if (body.profile?.mode === 'curves') {
      return SurfaceEdits.curves(body.profile, result);
    }
    const loc = validateSketchLoc(body.profile);
    if (body.profile?.mode !== 'bound' || !loc || !isSketchProfileFeature(body.profile?.feature)) {
      return { error: 'an edited profile must be {mode: "bound", filePath, line} of the sketch, {mode: "face", entity} of a picked face, or {mode: "curves", picks} of a surface\'s curve or edges' };
    }
    return { ...result, extrudeProfile: loc };
  }

  if (feature === 'rib') {
    const options = validateRibOptions(body);
    if ('error' in options) {
      return options;
    }
    edit.rib = options;
    const result: StatementEditRequest = base;
    const scopeResult = validateScopeEdits(body);
    if ('error' in scopeResult) {
      return scopeResult;
    }
    result.scope = scopeResult.scope;
    if (isKeepSlot(body?.spine)) {
      return result;
    }
    const loc = validateSketchLoc(body.spine);
    if (body.spine?.mode !== 'bound' || !loc) {
      return { error: 'an edited spine must be {mode: "bound", filePath, line} of the sketch' };
    }
    return { ...result, ribSpine: loc };
  }

  if (feature === 'hole') {
    const options = validateHoleOptions(body);
    if ('error' in options) {
      return options;
    }
    edit.hole = options;
    const result: StatementEditRequest = base;
    const scopeResult = validateScopeEdits(body);
    if ('error' in scopeResult) {
      return scopeResult;
    }
    result.scope = scopeResult.scope;
    const fasten = validateHoleFasten(body, options, true);
    if ('error' in fasten) {
      return fasten;
    }
    if (fasten.fasten !== undefined) {
      result.holeFasten = fasten.fasten;
    }
    const placements = validateHolePlacements(body?.placements, true);
    if ('error' in placements) {
      return placements;
    }
    if (placements.placements !== undefined) {
      result.holePlacements = placements.placements;
      result.needsPicks = placements.placements.some(placement => placement.kind === 'vertex' || placement.kind === 'anchor');
    }
    return result;
  }

  if (feature === 'wrap') {
    const { op, thickness } = body ?? {};
    if (op !== 'add' && op !== 'remove' && op !== 'new') {
      return { error: 'op must be "add", "remove" or "new"' };
    }
    if (!validValueExpr(thickness, { positive: true })) {
      return { error: 'thickness must be a positive number or expression' };
    }
    edit.wrap = { op, thickness };
    const result: StatementEditRequest = base;
    const regionResult = validateRegionEdits(body);
    if ('error' in regionResult) {
      return regionResult;
    }
    edit.wrap.regionPicks = regionResult.regions;
    edit.wrap.regionSketch = regionSketch;
    if (!isKeepSlot(body?.face)) {
      if (body.face?.kind !== 'face') {
        return { error: 'face must be {kind: "keep"} or {kind: "face", entity}' };
      }
      const pick = validatePick(body.face.entity);
      if (!pick || pick.sub.type !== 'face') {
        return { error: 'a re-picked target must carry a {shapeId, sub:{type:"face", index}} pick' };
      }
      result.wrapFace = pick;
      result.needsPicks = true;
    }
    if (isKeepSlot(body?.sketch)) {
      return result;
    }
    const loc = validateSketchLoc(body.sketch);
    if (body.sketch?.kind !== 'sketch' || !loc) {
      return { error: 'an edited wrap sketch must be {kind: "sketch", filePath, line}' };
    }
    return { ...result, wrapSketch: loc };
  }

  if (feature === 'sketch') {
    // The retarget: exactly one new target — a single face pick, an origin
    // plane, or an existing plane() feature. The body callback stays.
    edit.sketch = { target: { kind: 'selector' } };
    const plane = body?.plane;
    const planeRef = body?.planeRef;
    const entities = body?.entities;
    const hasPick = Array.isArray(entities) && entities.length > 0;
    const sources = [plane !== undefined, planeRef !== undefined, hasPick].filter(Boolean).length;
    if (sources !== 1) {
      return { error: 'a sketch retarget takes exactly one of entities, plane or planeRef' };
    }
    if (plane !== undefined) {
      if (plane !== 'xy' && plane !== 'xz' && plane !== 'yz') {
        return { error: 'plane must be "xy", "xz" or "yz"' };
      }
      return { ...base, sketchTarget: { kind: 'standard', plane } };
    }
    if (planeRef !== undefined) {
      const loc = validateSketchLoc(planeRef);
      if (!loc) {
        return { error: 'planeRef must be {filePath, line, column} of the plane feature' };
      }
      return { ...base, sketchTarget: { kind: 'planeRef', loc } };
    }
    const pick = entities.length === 1 ? validatePick(entities[0]) : null;
    if (!pick || pick.sub.type !== 'face') {
      return { error: 'a sketch retarget takes a single {shapeId, sub:{type:"face", index}} pick' };
    }
    return { ...base, sketchTarget: { kind: 'face', pick }, needsPicks: true };
  }

  if (feature === 'revolve') {
    const options = validateRevolveOptions(body);
    if ('error' in options) {
      return options;
    }
    edit.revolve = options;
    const result: StatementEditRequest = base;
    // The result kind against the rest of the request, as a create's is
    // checked. A kept profile is the statement's own, which the build reads.
    const kindRefusal = revolveKindRefusal(options, {
      ...SurfaceRequests.picked(body),
      curvesProfile: SurfaceEdits.profileMode(body) === 'curves',
    });
    if (kindRefusal) {
      return { error: kindRefusal };
    }
    const misplaced = SurfaceEdits.placement(body, result, edit.revolve, regionSketch);
    if (misplaced) {
      return misplaced;
    }
    if (!isKeepSlot(body?.axis)) {
      const axis = validateRevolveAxis(body.axis);
      if ('error' in axis) {
        return axis;
      }
      result.revolveAxis = axis;
      result.needsPicks ||= axis.kind === 'edge';
    }
    if (isKeepSlot(body?.profile)) {
      return result;
    }
    if (body.profile?.mode === 'curves') {
      return SurfaceEdits.curves(body.profile, result);
    }
    const loc = validateSketchLoc(body.profile);
    if (body.profile?.mode !== 'bound' || !loc) {
      return { error: 'an edited profile must be {mode: "bound", filePath, line} of the sketch, or {mode: "curves", picks} of a surface\'s curve or edges' };
    }
    return { ...result, revolveProfile: loc };
  }

  if (feature === 'helix') {
    const radius = validateHelixOption(body?.radius, 'radius', { positive: true });
    if ('error' in radius) {
      return radius;
    }
    const endRadius = validateHelixOption(body?.endRadius, 'endRadius', { positive: true });
    if ('error' in endRadius) {
      return endRadius;
    }
    const pitch = validateHelixOption(body?.pitch, 'pitch', { nonzero: true });
    if ('error' in pitch) {
      return pitch;
    }
    const turns = validateHelixOption(body?.turns, 'turns', { positive: true });
    if ('error' in turns) {
      return turns;
    }
    const height = validateHelixOption(body?.height, 'height', { positive: true });
    if ('error' in height) {
      return height;
    }
    const startOffset = validateHelixOption(body?.startOffset, 'startOffset');
    if ('error' in startOffset) {
      return startOffset;
    }
    const endOffset = validateHelixOption(body?.endOffset, 'endOffset');
    if ('error' in endOffset) {
      return endOffset;
    }
    edit.helix = {
      radius: radius.value,
      endRadius: endRadius.value,
      pitch: pitch.value,
      turns: turns.value,
      height: height.value,
      startOffset: startOffset.value,
      endOffset: endOffset.value,
    };
    const result: StatementEditRequest = base;
    // Absent source keeps the statement's own source text verbatim.
    if (!isKeepSlot(body?.source)) {
      const source = validateHelixSource(body.source);
      if ('error' in source) {
        return source;
      }
      result.helixSource = source;
      result.needsPicks ||= source.kind === 'edge' || source.kind === 'face';
    }
    return result;
  }

  if (feature === 'intersection-curve') {
    // No options: an edit re-picks either argument, or neither.
    const request = validateIntersectionCurveEdit(body);
    if ('error' in request) {
      return request;
    }
    edit.intersectionCurve = {};
    return { ...base, intersectionCurve: request, needsPicks: OperandInputs.rowsPickGeometry(request.rows) };
  }

  if (feature === 'projected-curve') {
    // Each row kept or re-picked, the mode and what is kept replaced when
    // sent, the direction kept, cleared or new.
    const request = validateProjectedCurveEdit(body);
    if ('error' in request) {
      return request;
    }
    const { mode, keep, ...slots } = request;
    edit.projectedCurve = {
      ...(mode !== undefined ? { mode } : {}),
      ...(keep !== undefined ? { keep } : {}),
      ...(slots.direction?.kind === 'cleared' ? { direction: { kind: 'cleared' as const } } : {}),
    };
    const result: StatementEditRequest = { ...base, projectedCurve: slots };
    result.needsPicks = OperandInputs.rowsPickGeometry(slots.rows)
      || (slots.direction !== undefined && slots.direction.kind !== 'cleared' && DirectionInputs.picksGeometry(slots.direction));
    return result;
  }

  if (feature === 'offset-curve') {
    // Each row kept or re-picked, the distance replaced when sent.
    const request = validateOffsetCurveEdit(body);
    if ('error' in request) {
      return request;
    }
    const { distance, ...slots } = request;
    edit.offsetCurve = distance !== undefined ? { distance } : {};
    return { ...base, offsetCurve: slots, needsPicks: OperandInputs.rowsPickGeometry(slots.rows) };
  }

  if (feature === 'offset-surface') {
    // The faces kept or given anew, the distance replaced when sent.
    const request = validateOffsetSurfaceEdit(body);
    if ('error' in request) {
      return request;
    }
    const { distance, ...slots } = request;
    edit.offsetSurface = distance !== undefined ? { distance } : {};
    return { ...base, offsetSurface: slots, needsPicks: OperandInputs.rowsPickGeometry(slots.rows) };
  }

  if (feature === 'fill') {
    // Each row kept or given anew, a chained one emptied by an empty list;
    // the continuity and the operation replaced when sent.
    const request = validateFillEdit(body);
    if ('error' in request) {
      return request;
    }
    const { rows, ...options } = request;
    edit.fill = options;
    return { ...base, fill: { rows }, needsPicks: OperandInputs.rowsPickGeometry(rows) };
  }

  if (feature === 'delete-face') {
    // The faces kept or given anew, the mode replaced when sent — heal
    // drops the `.mode()` chain.
    const request = validateDeleteFaceEdit(body);
    if ('error' in request) {
      return request;
    }
    const { mode, ...slots } = request;
    edit.deleteFace = mode !== undefined ? { mode } : {};
    return { ...base, deleteFace: slots, needsPicks: OperandInputs.rowsPickGeometry(slots.rows) };
  }

  if (feature === 'bend') {
    // Every option restated; the lines kept or given anew. A `.rules(…)` is
    // the statement's own and stays as written.
    const request = validateBendEdit(body);
    if ('error' in request) {
      return request;
    }
    const { rows, ...options } = request;
    edit.bend = options;
    return { ...base, bend: { rows }, needsPicks: OperandInputs.rowsPickGeometry(rows) };
  }

  if (feature === 'jog') {
    // The offset and every option restated; the line kept or given anew. A
    // `.rules(…)` is the statement's own and stays as written.
    const request = validateJogEdit(body);
    if ('error' in request) {
      return request;
    }
    const { rows, ...options } = request;
    edit.jog = options;
    return { ...base, jog: { rows }, needsPicks: OperandInputs.rowsPickGeometry(rows) };
  }

  if (feature === 'sheet-metal-rules') {
    // No picks: the rules as the dialog holds them replace the chains.
    const rules = validateSheetMetalRules(body);
    if ('error' in rules) {
      return rules;
    }
    edit.sheetMetalRules = rules;
    return base;
  }

  if (feature === 'tab') {
    // The operation and the side replaced; the scope and the region picks
    // as every profile feature sends them; the profile kept, or another
    // sketch. A `.rules(…)` is the statement's own and stays as written.
    const options = validateTabOptions(body);
    if ('error' in options) {
      return options;
    }
    edit.tab = options;
    const result: StatementEditRequest = base;
    const placement = SurfaceEdits.placement(body, result, edit.tab, regionSketch);
    if (placement) {
      return placement;
    }
    if (isKeepSlot(body?.profile)) {
      return result;
    }
    const loc = validateSketchLoc(body.profile);
    if (body.profile?.mode !== 'bound' || !loc || !isSketchProfileFeature(body.profile?.feature)) {
      return { error: 'an edited tab profile must be {mode: "bound", filePath, line} of the sketch' };
    }
    return { ...result, tabProfile: loc };
  }

  if (feature === 'flange') {
    // Every option restated; the edges kept or re-picked; the wall ending
    // on a target — kept, or re-sourced here once producers exist — or at
    // a length. A `.rules(…)` is the statement's own and stays as written.
    const request = validateFlangeEdit(body);
    if ('error' in request) {
      return request;
    }
    const { edges, upTo, ...options } = request;
    edit.flange = { ...options, upTo: upTo === null ? null : { kind: 'keep' } };
    return {
      ...base,
      flange: { ...(edges ? { edges } : {}), upTo },
      needsPicks: edges !== undefined || upTo?.kind === 'face',
    };
  }

  if (feature === 'contour-flange') {
    // Every option restated; the profile kept or another sketch; the edges
    // kept or re-picked. A `.rules(…)` is the statement's own and stays as
    // written.
    const request = validateContourFlangeEdit(body);
    if ('error' in request) {
      return request;
    }
    const { profile, edges, ...options } = request;
    edit.contourFlange = options;
    return {
      ...base,
      contourFlange: { ...(profile ? { profile } : {}), ...(edges ? { edges } : {}) },
      needsPicks: edges !== undefined && edges.length > 0,
    };
  }

  if (feature === 'lofted-flange') {
    // Every option restated, the rip kept as written or given anew; each
    // profile kept or another sketch. A `.rules(…)` is the statement's own
    // and stays as written.
    const request = validateLoftedFlangeEdit(body);
    if ('error' in request) {
      return request;
    }
    const { profile, second, ...options } = request;
    edit.loftedFlange = options;
    return { ...base, loftedFlange: { ...(profile ? { profile } : {}), ...(second ? { second } : {}) } };
  }

  if (feature === 'hem') {
    // Every option restated; the edges kept or re-picked; the length the
    // request's, else the statement's own — none for a roll. A `.rules(…)`
    // is the statement's own and stays as written.
    const request = validateHemEdit(body);
    if ('error' in request) {
      return request;
    }
    const { edges, ...options } = request;
    edit.hem = options;
    return { ...base, hem: edges ? { edges } : {}, needsPicks: edges !== undefined };
  }

  if (feature === 'cutout') {
    // Every option restated; the scope as every profile feature sends it;
    // the profile kept, or another sketch.
    const request = validateCutoutEdit(body);
    if ('error' in request) {
      return request;
    }
    const { profile, ...options } = request;
    edit.cutout = options;
    const scope = validateScopeEdits(body);
    if ('error' in scope) {
      return scope;
    }
    return { ...base, scope: scope.scope, ...(profile ? { cutoutProfile: profile } : {}) };
  }

  if (feature === 'unbend') {
    // The bends kept, every bend (`unbend()`) or re-picked; the fixed face
    // kept, dropped or re-picked. A `.rules(…)` is the statement's own and
    // stays as written.
    const request = validateUnbendEdit(body);
    if ('error' in request) {
      return request;
    }
    edit.unbend = {
      ...(request.bends === 'all' ? { bends: [] } : {}),
      ...(request.fixed === null ? { fixed: null } : {}),
    };
    const picks = {
      ...(Array.isArray(request.bends) ? { bends: request.bends } : {}),
      ...(request.fixed ? { fixed: request.fixed } : {}),
    };
    return { ...base, unbend: picks, needsPicks: picks.bends !== undefined || picks.fixed !== undefined };
  }

  if (feature === 'rebend') {
    // The unbend kept, or another by call site.
    const request = validateRebendEdit(body);
    if ('error' in request) {
      return request;
    }
    edit.rebend = {};
    return { ...base, ...(request.unbend ? { rebendUnbend: request.unbend } : {}) };
  }

  if (feature === 'bridge') {
    // Each end kept or re-picked, the continuity at each end and each
    // magnitude replaced when sent.
    const request = validateBridgeEdit(body);
    if ('error' in request) {
      return request;
    }
    const { from, to, ...options } = request;
    edit.bridge = options;
    return {
      ...base,
      bridge: { ...(from ? { from } : {}), ...(to ? { to } : {}) },
      needsPicks: EndInputs.picksGeometry(from) || EndInputs.picksGeometry(to),
    };
  }

  if (feature === COMPOSITE_CURVE_FEATURE) {
    // No options: an edit gives the pieces anew, in their new order, or
    // keeps them.
    const request = validateCompositeCurveEdit(body);
    if ('error' in request) {
      return request;
    }
    edit.compositeCurve = {};
    return { ...base, compositeCurve: request, needsPicks: OperandInputs.rowsPickGeometry(request.rows) };
  }

  if (feature === 'thicken') {
    // The surfaces kept or re-picked; the thickness, the operation and
    // .symmetric() replaced when sent; the scope the shared list.
    const request = validateThickenEdit(body);
    if ('error' in request) {
      return request;
    }
    const { rows, scope, ...options } = request;
    edit.thicken = options;
    return {
      ...base,
      thicken: { rows },
      ...(scope !== undefined ? { scope } : {}),
      needsPicks: OperandInputs.rowsPickGeometry(rows),
    };
  }

  if (feature === 'sweep') {
    const options = validateSweepOptions(body);
    if ('error' in options) {
      return options;
    }
    edit.sweep = options;
    const result: StatementEditRequest = base;
    // The result kind against the rest of the request, as a create's is
    // checked. A kept profile is the statement's own, which the build reads.
    const kindRefusal = sweepKindRefusal(options, {
      ...SurfaceRequests.picked(body),
      curvesProfile: SurfaceEdits.profileMode(body) === 'curves',
    });
    if (kindRefusal) {
      return { error: kindRefusal };
    }
    const misplaced = SurfaceEdits.placement(body, result, edit.sweep, regionSketch);
    if (misplaced) {
      return misplaced;
    }
    if (!isKeepSlot(body?.path)) {
      const path = validateSweepPath(body.path);
      if ('error' in path) {
        return path;
      }
      result.sweepPath = path;
      result.needsPicks ||= path.kind === 'edges';
    }
    if (isKeepSlot(body?.profile)) {
      return result;
    }
    /** `result`, unless its re-sourced path is one of the statements the re-sourced profile names. */
    const besidePath = (profile: SketchLoc[]): StatementEditRequest | { error: string } => {
      const same = result.sweepPath ? sweepPathIsProfile(result.sweepPath, profile) : null;
      return same ? { error: same } : result;
    };
    if (body.profile?.mode === 'curves') {
      const curves = SurfaceEdits.curves(body.profile, result);
      return 'error' in curves ? curves : besidePath(CurveProfile.statements(result.profileCurves ?? []));
    }
    // A sketch travels as the path does (`kind: "sketch"`), or as every profile dialog sends one (`mode: "bound"`).
    const loc = validateSketchLoc(body.profile);
    if ((body.profile?.kind !== 'sketch' && body.profile?.mode !== 'bound') || !loc) {
      return { error: 'an edited sweep profile must be {kind: "sketch", filePath, line} of the sketch, or {mode: "curves", picks} of a surface\'s curve or edges' };
    }
    result.sweepProfile = loc;
    return besidePath([loc]);
  }

  if (feature === 'loft') {
    const options = validateLoftOptions(body);
    if ('error' in options) {
      return options;
    }
    edit.loft = {
      op: options.op,
      ...(options.surface ? { surface: true } : {}),
      thin: options.thin,
      startCondition: options.startCondition ?? undefined,
      endCondition: options.endCondition ?? undefined,
    };
    const result: StatementEditRequest = base;
    if (body?.profiles !== undefined && body?.profiles !== null) {
      const parsed = validateLoftProfiles(body.profiles, options.surface === true, true);
      if ('error' in parsed) {
        return parsed;
      }
      result.loftProfiles = parsed.profiles;
      result.needsPicks ||= loftProfilesPickGeometry(parsed.profiles);
    }
    // The result kind against the rest of the request, as a create's is
    // checked. A kept profile is the statement's own, which the build reads.
    const kindRefusal = loftKindRefusal(options, { scope: SurfaceRequests.picked(body).scope, profiles: result.loftProfiles ?? [] });
    if (kindRefusal) {
      return { error: kindRefusal };
    }
    const scopeResult = validateScopeEdits(body);
    if ('error' in scopeResult) {
      return scopeResult;
    }
    result.scope = scopeResult.scope;
    if (body?.guides !== undefined && body?.guides !== null) {
      const parsed = validateEditLoftGuides(body.guides, result.loftProfiles);
      if ('error' in parsed) {
        return parsed;
      }
      result.loftGuides = parsed.guides;
    }
    const connections = validateLoftConnections(body.connections, true, result.loftProfiles?.length);
    if ('error' in connections) {
      return connections;
    }
    result.loftConnections = connections.connections;
    result.needsPicks ||= connections.connections?.some(row => row.kind === 'points'
      && row.points.some(point => point.kind === 'vertex')) ?? false;
    return result;
  }

  if (feature === 'text') {
    const options = validateTextOptions(body);
    if ('error' in options) {
      return options;
    }
    edit.text = options.options;
    // The path argument: absent keeps the statement's own text verbatim,
    // `none` drops it, `picked` re-sources it from the sketch-edge picks
    // (no boundary — the double-click paused the build at the edited
    // statement, so the rendered sketch already IS the world it sees).
    const path = body?.path;
    if (path === undefined || path === null) {
      return base;
    }
    if (path.kind === 'none') {
      if (body?.sketchEntities !== undefined) {
        return { error: 'a removed path takes no sketchEntities' };
      }
      edit.text.path = { kind: 'none' };
      return base;
    }
    if (path.kind !== 'picked') {
      return { error: 'path must be {kind: "none"} or {kind: "picked"}' };
    }
    const picks = validateSketchPicks(body?.sketchEntities);
    if (!picks) {
      return { error: 'sketchEntities must be a non-empty array of {shapeId} picks' };
    }
    edit.text.path = { kind: 'selector' };
    const result: StatementEditRequest = base;
    result.sketchPicks = picks;
    return result;
  }

  if (feature === 'repeat') {
    return validateRepeatEdit(body, base, edit);
  }

  if (feature === 'copy') {
    return validateCopyEdit(body, base, edit);
  }

  if (feature === 'mirror') {
    return validateMirrorEdit(body, base, edit);
  }

  if (feature === 'rotate') {
    return validateRotateEdit(body, base, edit);
  }

  if (feature === 'translate') {
    return validateTranslateEdit(body, base, edit);
  }

  if (feature === 'split') {
    return validateSplitEdit(body, base, edit);
  }

  if (feature === 'boolean') {
    return validateBooleanEdit(body, base, edit);
  }

  if (feature === 'color') {
    return validateColorEdit(body, base, edit);
  }

  if (feature === 'plane') {
    return validatePlaneEdit(body, base, edit);
  }

  // Project (2D): no value slot — either an edited source argument list (the
  // expression row) or a re-picked set of 3D edges and faces; absent both,
  // the statement's own arguments stand. The picks are made against the edit
  // session's pre-statement rollback, so they synthesize boundary-scoped
  // (`before` required) like the 3D edit dialogs'.
  if (feature === 'project') {
    if (selectorOverride !== undefined
      && (typeof selectorOverride !== 'string' || selectorOverride.trim().length === 0 || selectorOverride.length > 500)) {
      return { error: 'selectorOverride must be a non-empty string (max 500 chars)' };
    }
    const result: StatementEditRequest = {
      ...base,
      rawArgs: typeof selectorOverride === 'string' ? selectorOverride.trim() : undefined,
    };
    // A re-sourced edit sends both lists (either may be empty, not both);
    // neither present keeps the statement's own arguments.
    const resourced = (body?.entities !== undefined && body?.entities !== null)
      || (body?.sketches !== undefined && body?.sketches !== null);
    if (resourced) {
      const sketches = validateProjectSketches(body?.sketches);
      if (!sketches) {
        return { error: `sketches must be an array of at most ${MAX_PROJECT_SKETCHES} {filePath, line, column} sketch call sites` };
      }
      const hasEntities = Array.isArray(body?.entities) && body.entities.length > 0;
      const picks = hasEntities ? validatePicks(body.entities) : [];
      if (!picks) {
        return { error: 'entities must be an array of {shapeId, sub:{type, index}} picks' };
      }
      if (picks.length === 0 && sketches.length === 0) {
        return { error: 'pick at least one source: entities (edges/faces) or sketches' };
      }
      const chains = validateChains(body?.chains);
      if (!chains) {
        return { error: 'chains must be {seed, members} pick groups' };
      }
      result.picks = picks;
      result.chains = chains;
      result.projectSketches = sketches;
      result.needsPicks = picks.length > 0;
    }
    return result;
  }

  // Connector: the registered name plus the two frame adjustments — always
  // explicit, so clearing the rotation stepper or an offset field drops that
  // chain instead of keeping the statement's own. The source is either the
  // edited expression row, a re-picked face/edge (whose anchor rides along,
  // since the synthesis renders the suffix), or the statement's own text.
  if (feature === 'connector') {
    const name = body?.name;
    if (typeof name !== 'string' || name.length > 64 || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) {
      return { error: 'name must be a plain identifier (max 64 chars)' };
    }
    // The axis is a typed-in slot, checked for shape here and against the
    // statement's own expressions by the transform; the angle and the
    // offsets are values like any number row's.
    const rotate = body?.rotate ?? undefined;
    if (!shapedConnectorRotate(rotate)) {
      return { error: "rotate must be { axis: 'x'|'y'|'z' or an expression, angle } with a finite angle in degrees or an expression" };
    }
    const frameOffset = body?.offset ?? undefined;
    if (!validConnectorOffset(frameOffset)) {
      return { error: 'offset must be [x, y, z] finite numbers or expressions' };
    }
    if (selectorOverride !== undefined
      && (typeof selectorOverride !== 'string' || selectorOverride.trim().length === 0 || selectorOverride.length > 500)) {
      return { error: 'selectorOverride must be a non-empty string (max 500 chars)' };
    }
    edit.connector = { name, rotate: rotate ?? null, offset: frameOffset ?? null };
    const result: StatementEditRequest = {
      ...base,
      rawArgs: typeof selectorOverride === 'string' ? selectorOverride.trim() : undefined,
    };
    if (body?.entities !== undefined && body?.entities !== null) {
      const picks = validatePicks(body.entities);
      if (!picks || picks.length !== 1) {
        return { error: 'entities must be the single {shapeId, sub:{type, index}} pick the connector attaches to' };
      }
      const anchor = body?.anchor;
      if (!validConnectorAnchor(anchor)) {
        return { error: "anchor must be {kind: 'center'|'start'|'end'} or {kind: 'offset', mode: 'relative'|'absolute', value}" };
      }
      result.picks = picks;
      result.chains = [];
      result.connectorAnchor = anchor;
      // The synthesis renders the parts bare; the transform appends the
      // suffix to them, the same way the create path does.
      edit.connector.anchor = anchor;
      result.needsPicks = true;
    }
    return result;
  }

  // Offset (2D): the distance, the toggle, and either an edited target list
  // (the expression row) or a re-picked set of sketch edges
  // (`sketchEntities` — no boundary: the double-click paused the build at
  // the edited statement, so the rendered sketch already IS the world it
  // sees).
  if (feature === 'offset') {
    const { value } = body ?? {};
    if (!validValueExpr(value, { nonzero: true })) {
      return { error: 'value must be a nonzero number or expression' };
    }
    const offset = validateOffsetOptions(body);
    if ('error' in offset) {
      return offset;
    }
    if (selectorOverride !== undefined
      && (typeof selectorOverride !== 'string' || selectorOverride.trim().length === 0 || selectorOverride.length > 500)) {
      return { error: 'selectorOverride must be a non-empty string (max 500 chars)' };
    }
    const result: StatementEditRequest = {
      ...base,
      value,
      offset: offset.options,
      rawArgs: typeof selectorOverride === 'string' ? selectorOverride.trim() : undefined,
    };
    if (body?.sketchEntities !== undefined && body?.sketchEntities !== null) {
      const picks = validateSketchPicks(body.sketchEntities);
      if (!picks) {
        return { error: 'sketchEntities must be a non-empty array of {shapeId} picks' };
      }
      result.sketchPicks = picks;
    }
    return result;
  }

  // Shell / fillet / chamfer: the numeric value plus an optional edited
  // selector argument list (the expression row) or a re-picked selection;
  // shell adds its join type, chamfer its second value slot.
  const { value } = body ?? {};
  if (feature === 'shell') {
    if (!validValueExpr(value, { nonzero: true })) {
      return { error: 'value must be a nonzero number or expression (negative hollows inward)' };
    }
    const join = validateShellJoinType(body?.joinType);
    if ('error' in join) {
      return join;
    }
    edit.shell = { joinType: join.joinType };
  } else if (!validValueExpr(value, { positive: true })) {
    return { error: 'value must be a positive number or expression' };
  } else if (feature === 'chamfer') {
    const chamfer = validateChamferOptions(body);
    if ('error' in chamfer) {
      return chamfer;
    }
    // Always explicit on edits: `distance2: null` returns the statement to
    // the equal-distance form rather than keeping its own second value.
    edit.chamfer = chamfer.options;
  }
  if (selectorOverride !== undefined
    && (typeof selectorOverride !== 'string' || selectorOverride.trim().length === 0 || selectorOverride.length > 500)) {
    return { error: 'selectorOverride must be a non-empty string (max 500 chars)' };
  }
  const result: StatementEditRequest = {
    ...base,
    value,
    rawArgs: typeof selectorOverride === 'string' ? selectorOverride.trim() : undefined,
  };
  // A 2D fillet (inside a sketch body) re-picks sketch edges instead of 3D
  // entities — the offset edit's contract: the picks carry no boundary, since
  // the double-click paused the build at the edited statement.
  if (feature === 'fillet' && body?.sketchEntities !== undefined && body?.sketchEntities !== null) {
    if (body?.entities !== undefined && body?.entities !== null) {
      return { error: 'a fillet edit carries entities (3D) or sketchEntities (2D), not both' };
    }
    const picks = validateSketchPicks(body.sketchEntities);
    if (!picks) {
      return { error: 'sketchEntities must be a non-empty array of {shapeId} picks' };
    }
    result.sketchPicks = picks;
    return result;
  }
  if (body?.entities !== undefined && body?.entities !== null) {
    const picks = validatePicks(body.entities);
    if (!picks) {
      return { error: 'entities must be a non-empty array of {shapeId, sub:{type, index}} picks' };
    }
    const chains = validateChains(body?.chains);
    if (!chains) {
      return { error: 'chains must be {seed, members} pick groups' };
    }
    result.picks = picks;
    result.chains = chains;
    result.needsPicks = true;
  }
  return result;
}
