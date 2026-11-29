// revolve request validation, including the axis inputs other features reuse.

import { RevolveSurface } from '../../../../../lib/dist/features/revolve-surface.js';
import { UnfillableProfile } from '../../../../../lib/dist/features/unfillable-profile.js';
import { validValueExpr, type RegionPickSpec, type ValueExpr } from '../../../apply-feature-edit/index.ts';
import { validateScopeLocs, validateSketchLoc, type SketchLoc } from '../locations.ts';
import { CurveProfile } from '../curve-profile.ts';
import { OperandInputs, type OperandInput } from '../operand-inputs.ts';
import { validatePick, type Pick } from '../picks.ts';
import { validateRegionPicks } from '../regions.ts';
import { validateThinOffsets } from './common.ts';
import { SurfaceRequests } from './surface.ts';
import { AxisInputs } from '../axis-inputs.ts';

/**
 * One axis input, as every axis slot sends it (revolve, helix, repeat,
 * rotate, copy): a standard world axis string, an existing axis statement
 * addressed by its source location, a picked edge to synthesize an
 * `axis(<selector>)` from, or a connector standing for its Z axis through
 * its origin — its `connector()` statement's call site, plus the pattern
 * slot for one of its copies (`bolt.instance(2)`).
 */
export type RevolveAxisInput =
  | { kind: 'standard'; axis: 'x' | 'y' | 'z' }
  | { kind: 'axis'; loc: SketchLoc }
  | { kind: 'edge'; pick: Pick }
  | { kind: 'connector'; loc: SketchLoc; slot?: number };

/** The dialog-editable revolve options, shared by the create and edit paths. */
type RevolveOptionSet = {
  /** The operation; `new` with `surface`, a surface being always a body of its own. */
  op: 'add' | 'remove' | 'new';
  /** `.surface()`: the profile's curves turned without being filled. Present only when asked for. */
  surface?: true;
  angle: ValueExpr;
  /** `.symmetric()` — the sweep splits equally across the sketch plane. */
  symmetric: boolean;
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
};

/**
 * The revolve request's shape: the profile is a sketch (like extrude) —
 * `active` consumes it implicitly, `bound` binds it to a variable — or, for
 * a surface alone, `curves`: the picks of a curve operand's row, one curve
 * by its statement or edges of a body, written as the one argument after
 * the axis and the angle. The axis is a standard world axis, an existing
 * axis statement, a connector or a picked edge. The angle is in degrees —
 * 360 (the API default) renders no argument.
 */
type RevolveRequest = RevolveOptionSet & {
  profile: ({ mode: 'active' | 'bound' } & SketchLoc) | { mode: 'curves'; picks: OperandInput[] };
  axis: RevolveAxisInput;
  /** Solid statements the boolean is scoped to; empty writes no `.scope(…)`. */
  scope: SketchLoc[];
  /** The picked profile regions, declared in the sketch on apply; empty writes no `.region(…)`. */
  regions: RegionPickSpec[];
};

/** One axis field: standard string, axis statement, edge pick, or connector. */
export function validateRevolveAxis(raw: any): RevolveAxisInput | { error: string } {
  if (raw?.kind === 'standard') {
    if (raw.axis !== 'x' && raw.axis !== 'y' && raw.axis !== 'z') {
      return { error: 'a standard axis must be "x", "y" or "z"' };
    }
    return { kind: 'standard', axis: raw.axis };
  }
  if (raw?.kind === 'axis') {
    const loc = validateSketchLoc(raw);
    if (!loc) {
      return { error: 'an axis input must carry the axis {filePath, line}' };
    }
    return { kind: 'axis', loc };
  }
  if (raw?.kind === 'edge') {
    const pick = validatePick(raw.entity);
    if (!pick || pick.sub.type !== 'edge') {
      return { error: 'a picked axis must carry a {shapeId, sub:{type:"edge", index}} pick' };
    }
    return { kind: 'edge', pick };
  }
  if (raw?.kind === 'connector') {
    const loc = validateSketchLoc(raw);
    if (!loc) {
      return { error: 'a connector axis must carry its connector() {filePath, line}' };
    }
    if (raw.slot !== undefined && raw.slot !== null
      && !(Number.isSafeInteger(raw.slot) && raw.slot >= 0)) {
      return { error: 'a connector axis slot must be a whole number counting from 0' };
    }
    return typeof raw.slot === 'number' ? { kind: 'connector', loc, slot: raw.slot } : { kind: 'connector', loc };
  }
  return { error: 'axis must be {kind: "standard"|"axis"|"edge"|"connector", …}' };
}

/**
 * Validate the option fields both revolve requests carry: the boolean op,
 * the `surface` flag, the angle, `.symmetric()` and the thin offsets. What
 * the flag cannot be sent with is {@link revolveKindRefusal}'s to say, once
 * the rest of the request is read.
 */
export function validateRevolveOptions(body: any): RevolveOptionSet | { error: string } {
  const { op, angle, symmetric } = body ?? {};
  if (op !== 'add' && op !== 'remove' && op !== 'new') {
    return { error: 'op must be "add", "remove" or "new"' };
  }
  const kind = SurfaceRequests.flag(body?.surface);
  if ('error' in kind) {
    return kind;
  }
  if (!validValueExpr(angle, { nonzero: true })) {
    return { error: 'angle must be a nonzero sweep angle in degrees' };
  }
  if (symmetric !== undefined && typeof symmetric !== 'boolean') {
    return { error: 'symmetric must be a boolean' };
  }
  const thin = validateThinOffsets(body?.thin);
  if ('error' in thin) {
    return thin;
  }
  return {
    op,
    ...(kind.surface ? { surface: true as const } : {}),
    angle,
    symmetric: symmetric === true,
    thin: thin.offsets,
  };
}

/**
 * Why the request's result kind and the rest of it do not go together, in
 * the engine's words, or null: for a surface, what it cannot carry — thin
 * walls, region picks, an operation that fuses or cuts, a scope — refused
 * as the build refuses the statement it would write; for a solid, curves as
 * the profile, which hold no face to fill. `scope` and `regions` count what
 * the request picks.
 */
export function revolveKindRefusal(
  options: RevolveOptionSet,
  request: { scope: number; regions: number; curvesProfile: boolean },
): string | null {
  return SurfaceRequests.kindRefusal(
    RevolveSurface.NAME,
    { ...request, surface: options.surface === true, op: options.op, thin: options.thin },
    () => UnfillableProfile.noFace(RevolveSurface.NAME, false),
  );
}

export function validateRevolve(body: any): RevolveRequest | { error: string } {
  const options = validateRevolveOptions(body);
  if ('error' in options) {
    return options;
  }
  const raw = body?.profile;
  let profile: RevolveRequest['profile'];
  if (raw?.mode === 'curves') {
    const picks = CurveProfile.validate(raw.picks);
    if ('error' in picks) {
      return picks;
    }
    profile = { mode: 'curves', picks };
  } else {
    const profileLoc = validateSketchLoc(raw);
    if ((raw?.mode !== 'active' && raw?.mode !== 'bound') || !profileLoc) {
      return { error: 'profile must be {mode: "active"|"bound", filePath, line} of the sketch, or {mode: "curves", picks} of a surface\'s curve or edges' };
    }
    profile = { mode: raw.mode, ...profileLoc };
  }
  const axis = validateRevolveAxis(body?.axis);
  if ('error' in axis) {
    return axis;
  }
  const axisFile = AxisInputs.fileOf(axis);
  const profileFile = profile.mode === 'curves' ? OperandInputs.statements(profile.picks)[0]?.filePath : profile.filePath;
  if (axisFile !== null && profileFile !== undefined && axisFile !== profileFile) {
    return { error: profile.mode === 'curves' ? 'the axis and the profile live in different files' : 'the axis and the profile sketch live in different files' };
  }
  // Said before the scope and the regions are read: a surface's refusal of
  // them is the engine's, not the solid's rule about a separate body.
  const kindRefusal = revolveKindRefusal(options, { ...SurfaceRequests.picked(body), curvesProfile: profile.mode === 'curves' });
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
  return { ...options, profile, axis, scope: scopeResult.scope, regions: regionResult.regions };
}
