// sweep request validation.

import { SweepSurface } from '../../../../../lib/dist/features/sweep-surface.js';
import { UnfillableProfile } from '../../../../../lib/dist/features/unfillable-profile.js';
import { validValueExpr, type RegionPickSpec, type ValueExpr } from '../../../apply-feature-edit/index.ts';
import { CurveProfile, type ProfileRequest } from '../curve-profile.ts';
import { validateScopeLocs, validateSketchLoc, type SketchLoc } from '../locations.ts';
import { validateChains, validatePicks, type Pick, type PickChain } from '../picks.ts';
import { validateRegionPicks } from '../regions.ts';
import { validateThinOffsets } from './common.ts';
import { SurfaceRequests } from './surface.ts';

/**
 * The sweep's `.extend('start', …)` / `.extend('end', …)` amounts: absent or
 * null writes no chain for that end; a value must be positive (the kernel
 * treats a non-positive amount as a no-op, which the dialog must not write).
 */
export function validateSweepExtend(body: any): { extendStart: ValueExpr | null; extendEnd: ValueExpr | null } | { error: string } {
  const result: { extendStart: ValueExpr | null; extendEnd: ValueExpr | null } = { extendStart: null, extendEnd: null };
  for (const key of ['extendStart', 'extendEnd'] as const) {
    const value = body?.[key];
    if (value === undefined || value === null) {
      continue;
    }
    if (!validValueExpr(value, { positive: true })) {
      return { error: `${key} must be a positive number or expression` };
    }
    result[key] = value;
  }
  return result;
}

/** The sweep's path slot on the wire: a wire statement (a sketch or a helix), or edge picks to synthesize a selector from. */
export type SweepPathInput =
  | ({ kind: 'sketch' } & SketchLoc)
  | { kind: 'edges'; picks: Pick[]; chains: PickChain[] };

/** The dialog-editable sweep options, shared by the create and edit paths. */
type SweepOptionSet = {
  /** The operation; `new` with `surface`, a surface being always a body of its own. */
  op: 'add' | 'remove' | 'new';
  /** `.surface()`: the profile's curves carried along the path without being filled. Present only when asked for. */
  surface?: true;
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  /** `.extend('start', …)` lead-in before the path, or null for none. */
  extendStart: ValueExpr | null;
  /** `.extend('end', …)` run-out past the path, or null for none. */
  extendEnd: ValueExpr | null;
};

/**
 * The sweep request's shape: the profile is a sketch (like extrude) —
 * `active` consumes it implicitly, `bound` binds it to a variable — or, for
 * a surface alone, `curves`: the picks of a curve operand's row, written one
 * argument each after the path. The path is a wire statement or edge picks
 * to synthesize a selector from.
 */
type SweepRequest = SweepOptionSet & {
  profile: ProfileRequest;
  path: SweepPathInput;
  /** Solid statements the boolean is scoped to; empty writes no `.scope(…)`. */
  scope: SketchLoc[];
  /** The picked profile regions, declared in the sketch on apply; empty writes no `.region(…)`. */
  regions: RegionPickSpec[];
};

/**
 * Validate the option fields both sweep requests carry: the boolean op, the
 * `surface` flag, the thin offsets and the extend amounts. What the flag
 * cannot be sent with is {@link sweepKindRefusal}'s to say, once the rest of
 * the request is read.
 */
export function validateSweepOptions(body: any): SweepOptionSet | { error: string } {
  const op = body?.op;
  if (op !== 'add' && op !== 'remove' && op !== 'new') {
    return { error: 'op must be "add", "remove" or "new"' };
  }
  const kind = SurfaceRequests.flag(body?.surface);
  if ('error' in kind) {
    return kind;
  }
  const thin = validateThinOffsets(body?.thin);
  if ('error' in thin) {
    return thin;
  }
  const extend = validateSweepExtend(body);
  if ('error' in extend) {
    return extend;
  }
  return { op, ...(kind.surface ? { surface: true as const } : {}), thin: thin.offsets, ...extend };
}

/**
 * Why the request's result kind and the rest of it do not go together, in
 * the engine's words, or null: for a surface, what it cannot carry — thin
 * walls, region picks, an operation that fuses or cuts, a scope — refused
 * as the build refuses the statement it would write; for a solid, curves as
 * the profile, which hold no face to fill. `scope` and `regions` count what
 * the request picks.
 */
export function sweepKindRefusal(
  options: SweepOptionSet,
  request: { scope: number; regions: number; curvesProfile: boolean },
): string | null {
  return SurfaceRequests.kindRefusal(
    SweepSurface.NAME,
    { ...request, surface: options.surface === true, op: options.op, thin: options.thin },
    () => UnfillableProfile.noFace(SweepSurface.NAME, false),
  );
}

/** One path field: a wire statement by its call site, or picked edges with their tangent-chain groups. */
export function validateSweepPath(raw: any): SweepPathInput | { error: string } {
  if (raw?.kind === 'sketch') {
    const loc = validateSketchLoc(raw);
    if (!loc) {
      return { error: 'a sketch path must carry the sketch {filePath, line}' };
    }
    return { kind: 'sketch', ...loc };
  }
  if (raw?.kind === 'edges') {
    const picks = validatePicks(raw.entities);
    if (!picks) {
      return { error: 'path entities must be a non-empty array of {shapeId, sub:{type, index}} picks' };
    }
    const chains = validateChains(raw.chains);
    if (!chains) {
      return { error: 'path chains must be {seed, members} pick groups' };
    }
    return { kind: 'edges', picks, chains };
  }
  return { error: 'path must be {kind: "sketch", filePath, line} or {kind: "edges", entities}' };
}

/**
 * The refusal of a path that is also the profile, or null: one statement
 * cannot be both. `profile` holds the statements the profile names — its
 * sketch, or the curves picked whole and the sketches of picked entities.
 */
export function sweepPathIsProfile(path: SweepPathInput, profile: SketchLoc[]): string | null {
  return path.kind === 'sketch' && profile.some(statement => statement.filePath === path.filePath && statement.line === path.line)
    ? 'the profile and path must be different sketches'
    : null;
}

export function validateSweep(body: any): SweepRequest | { error: string } {
  const options = validateSweepOptions(body);
  if ('error' in options) {
    return options;
  }
  const profile = CurveProfile.request(body?.profile);
  if ('error' in profile) {
    return profile;
  }
  // Said before the scope and the regions are read: a surface's refusal of
  // them is the engine's, not the solid's rule about a separate body.
  const kindRefusal = sweepKindRefusal(options, { ...SurfaceRequests.picked(body), curvesProfile: profile.mode === 'curves' });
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
  const path = validateSweepPath(body?.path);
  if ('error' in path) {
    return path;
  }
  if (path.kind === 'sketch') {
    const profileFile = CurveProfile.fileOf(profile);
    if (profileFile !== undefined && path.filePath !== profileFile) {
      return { error: profile.mode === 'curves' ? 'the profile and the path live in different files' : 'the profile and path sketches live in different files' };
    }
  }
  const same = sweepPathIsProfile(path, profile.mode === 'curves' ? CurveProfile.statements(profile.picks) : [profile]);
  if (same) {
    return { error: same };
  }
  return { ...options, profile, path, scope: scopeResult.scope, regions: regionResult.regions };
}
