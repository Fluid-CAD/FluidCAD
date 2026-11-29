// extrude request validation.

import { ExtrudeSurface } from '../../../../../lib/dist/features/extrude-surface.js';
import { SurfaceMode } from '../../../../../lib/dist/features/surface-mode.js';
import { UnfillableProfile } from '../../../../../lib/dist/features/unfillable-profile.js';
import {
  extrudeCallee,
  faceProfileRefusal,
  validValueExpr,
  ValueSlots,
  type BooleanSlot,
  type ExtrudeFaceTarget,
  type RegionPickSpec,
  type ValueExpr,
} from '../../../apply-feature-edit/index.ts';
import { validateScopeLocs, validateSketchLoc, type SketchLoc } from '../locations.ts';
import { CurveProfile } from '../curve-profile.ts';
import type { OperandInput } from '../operand-inputs.ts';
import { validatePick, type Pick } from '../picks.ts';
import { validateRegionPicks } from '../regions.ts';
import { validateProfileFeature, validateThinOffsets } from './common.ts';
import { SurfaceRequests } from './surface.ts';

/** The dialog-editable extrude options, shared by the create and edit paths. */
type ExtrudeOptionSet = {
  /** The operation; `new` with `surface`, a surface being always a body of its own. */
  op: 'add' | 'remove' | 'new';
  /** `.surface()`: the profile's curves extruded without being filled. Present only when asked for. */
  surface?: true;
  distance: ValueExpr | null;
  distance2: ValueExpr | null;
  symmetric: boolean;
  draft: ValueExpr | null;
  endOffset: ValueExpr | null;
  /** The drill flag, or the expression computing it. */
  drill: BooleanSlot;
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
};

/** The field a `curves` profile's picks travel in, as a refusal names it. */
export const CURVES_PROFILE_FIELD = 'profile.picks';

/**
 * The extrude request's shape. The profile is a sketch — `active` consumes it
 * implicitly, `bound` binds it to a variable — or a `face` picked on a
 * solid, which the statement sweeps as it stands, or — for a surface alone
 * — `curves`: the picks of a curve operand's row, one curve by its
 * statement or edges of a body, written as the one argument after the
 * distance(s). `toFace` is the optional up-to-face target, which replaces
 * the distance(s): a picked face to synthesize a selector from, or the
 * `'first-face'` / `'last-face'` literal the kernel resolves itself.
 */
type ExtrudeRequest = ExtrudeOptionSet & {
  profile:
    | ({ mode: 'active' | 'bound'; feature: 'sketch' | 'offset' } & SketchLoc)
    | { mode: 'face'; pick: Pick }
    | { mode: 'curves'; picks: OperandInput[] };
  toFace?: Pick | ExtrudeFaceTarget;
  /** Solid statements the boolean is scoped to; empty writes no `.scope(…)`. */
  scope: SketchLoc[];
  /** The picked profile regions, declared in the sketch on apply; empty writes no `.region(…)`. */
  regions: RegionPickSpec[];
};

/**
 * Validate the option fields both extrude requests carry: the boolean op,
 * the distance(s) — one, two (asymmetric both-ways), or null for a
 * through-all remove — plus the symmetric / draft / endOffset / drill / thin
 * chains. `symmetric` and `distance2` are competing direction modes and
 * exclude each other; a through-all remove has no explicit distances to pair.
 * `toFace` (the create path's up-to-face mode) replaces the distances
 * entirely and excludes the symmetric direction mode; `endOffset` survives it
 * — it shifts the target face the extrusion stops on. The `surface` flag is
 * read here; what it cannot be sent with is {@link extrudeKindRefusal}'s to
 * say, once the rest of the request is read.
 */
export function validateExtrudeOptions(body: any, toFace = false): ExtrudeOptionSet | { error: string } {
  const { op, distance, distance2, symmetric, draft, endOffset, drill, thin } = body ?? {};
  if (op !== 'add' && op !== 'remove' && op !== 'new') {
    return { error: 'op must be "add", "remove" or "new"' };
  }
  const kind = SurfaceRequests.flag(body?.surface);
  if ('error' in kind) {
    return kind;
  }
  if (toFace) {
    if (distance !== undefined && distance !== null) {
      return { error: 'a to-face extrude takes no distance — the target face bounds it' };
    }
  } else if (distance === null) {
    if (op !== 'remove') {
      return { error: 'distance may be null (through-all) only for a remove' };
    }
  } else if (!validValueExpr(distance, { nonzero: true })) {
    return { error: 'distance must be a nonzero number or expression (negative extrudes the other way)' };
  }
  if (distance2 !== undefined && distance2 !== null) {
    if (toFace) {
      return { error: 'a to-face extrude takes no second distance' };
    }
    if (!validValueExpr(distance2, { nonzero: true })) {
      return { error: 'distance2 must be a nonzero number or expression' };
    }
    if (distance === null) {
      return { error: 'a two-distance extrude cannot be through-all' };
    }
    if (symmetric === true) {
      return { error: 'a two-distance extrude cannot be symmetric' };
    }
  }
  if (symmetric !== undefined && typeof symmetric !== 'boolean') {
    return { error: 'symmetric must be a boolean' };
  }
  if (symmetric === true && toFace) {
    return { error: 'a to-face extrude cannot be symmetric' };
  }
  if (draft !== undefined && draft !== null && !validValueExpr(draft, { nonzero: true })) {
    return { error: 'draft must be a nonzero taper angle in degrees' };
  }
  if (endOffset !== undefined && endOffset !== null && !validValueExpr(endOffset, { nonzero: true })) {
    return { error: 'endOffset must be a nonzero pull-back distance' };
  }
  if (drill !== undefined && !ValueSlots.shaped(drill, literal => typeof literal === 'boolean')) {
    return { error: 'drill must be a boolean or an expression' };
  }
  const thinResult = validateThinOffsets(thin);
  if ('error' in thinResult) {
    return thinResult;
  }
  return {
    op,
    ...(kind.surface ? { surface: true as const } : {}),
    distance: distance ?? null,
    distance2: distance2 ?? null,
    symmetric: symmetric === true,
    draft: draft ?? null,
    endOffset: endOffset ?? null,
    drill: drill ?? true,
    thin: thinResult.offsets,
  };
}

/**
 * Why the request's result kind and the rest of it do not go together, in
 * the engine's words, or null. A surface: a cut, a target face, the options
 * a surface cannot carry — thin walls, a taper, drilled holes left solid,
 * region picks, an operation that fuses, a scope — and a face as the
 * profile, each refused as the build refuses the statement it would write,
 * in the build's order. A solid: curves as the profile, which hold no face
 * to fill. `scope` and `regions` count what the request picks.
 */
export function extrudeKindRefusal(
  options: ExtrudeOptionSet,
  request: { toFace: boolean; scope: number; regions: number; profile: 'sketch' | 'face' | 'curves' },
): string | null {
  if (!options.surface) {
    return request.profile === 'curves' ? UnfillableProfile.noFace(extrudeCallee(options)).diagnostic : null;
  }
  if (options.op === 'remove') {
    return ExtrudeSurface.cutRefusal().diagnostic;
  }
  if (request.toFace) {
    return ExtrudeSurface.upToFaceRefusal().diagnostic;
  }
  return SurfaceRequests.refusal(ExtrudeSurface.NAME, [
    ...SurfaceRequests.held({ op: options.op, thin: options.thin, scope: request.scope, regions: request.regions }),
    ...(options.draft !== null ? ['draft' as const] : []),
    // True is the API default and writes no call; anything else writes `.drill(…)`.
    ...(options.drill !== true ? ['drill' as const] : []),
  ]) ?? (request.profile === 'face' ? SurfaceMode.faceProfileRefusal(ExtrudeSurface.NAME).diagnostic : null);
}

/** How many entries a request's list field holds; none when it is no list. */
export function listLength(raw: unknown): number {
  return Array.isArray(raw) ? raw.length : 0;
}

export function validateExtrude(body: any): ExtrudeRequest | { error: string } {
  const target = body?.toFace;
  const hasToFace = target !== undefined && target !== null;
  const options = validateExtrudeOptions(body, hasToFace);
  if ('error' in options) {
    return options;
  }
  const mode = body?.profile?.mode;
  let profile: ExtrudeRequest['profile'];
  if (mode === 'face') {
    const pick = validateFaceProfilePick(body.profile.entity);
    if (!pick) {
      return { error: FACE_PROFILE_SHAPE };
    }
    profile = { mode, pick };
  } else if (mode === 'curves') {
    const picks = CurveProfile.validate(body.profile.picks, CURVES_PROFILE_FIELD);
    if ('error' in picks) {
      return picks;
    }
    profile = { mode, picks };
  } else {
    const loc = validateSketchLoc(body?.profile);
    const profileFeature = validateProfileFeature(body?.profile?.feature);
    if ((mode !== 'active' && mode !== 'bound') || !loc || !profileFeature) {
      return { error: 'profile must be {mode: "active"|"bound", filePath, line} of the sketch or offset, {mode: "face", entity} of a picked face, or {mode: "curves", picks} of a surface\'s curve or edges' };
    }
    if (profileFeature === 'offset' && mode !== 'bound') {
      return { error: 'an offset profile is always bound to a variable' };
    }
    profile = { mode, feature: profileFeature, ...loc };
  }
  // Said before the scope and the regions are read: a surface's refusal of
  // them is the engine's, not the solid's rule about a separate body.
  const kindRefusal = extrudeKindRefusal(options, {
    toFace: hasToFace,
    scope: listLength(body?.scope),
    regions: listLength(body?.regions),
    profile: profile.mode === 'face' || profile.mode === 'curves' ? profile.mode : 'sketch',
  });
  if (kindRefusal) {
    return { error: kindRefusal };
  }
  const scopeResult = validateScopeLocs(body, options.op);
  if ('error' in scopeResult) {
    return scopeResult;
  }
  const regionResult = validateRegionPicks(body);
  if ('error' in regionResult) {
    return regionResult;
  }
  const scope = scopeResult.scope;
  const regions = regionResult.regions;
  if (profile.mode === 'face') {
    const refusal = faceProfileRefusal({
      distance: options.distance, thin: options.thin, toFace: target, regionCount: regions.length,
    });
    if (refusal) {
      return { error: refusal };
    }
  }
  if (!hasToFace) {
    return { ...options, profile, scope, regions };
  }
  if (target === 'first-face' || target === 'last-face') {
    return { ...options, profile, toFace: target, scope, regions };
  }
  const pick = validatePick(target);
  if (!pick || pick.sub.type !== 'face') {
    return { error: 'toFace must be "first-face", "last-face" or a {shapeId, sub:{type:"face", index}} pick' };
  }
  return { ...options, profile, toFace: pick, scope, regions };
}

/** The message for a face profile that is not a face pick. */
export const FACE_PROFILE_SHAPE = 'a face profile must carry a {shapeId, sub:{type:"face", index}} pick';

/** A face profile's pick: the face the statement sweeps, or null when it is not one. */
export function validateFaceProfilePick(raw: unknown): Pick | null {
  const pick = validatePick(raw as Parameters<typeof validatePick>[0]);
  return pick && pick.sub.type === 'face' ? pick : null;
}
