// revolve(): option types, statement rendering and axis expressions.

import { isAxisProducer, isScopeTargetProducer } from '../producers/predicates.ts';
import { renderOpChains, renderRegionChain } from '../render/chains.ts';
import { ConnectorAxisSpecs, type ConnectorAxisSpec } from './connector-axis.ts';
import { SurfaceProfiles, type ProfilePick } from './surface-profile.ts';
import { renderSelectorPartExpr } from '../render/selectors.ts';
import type { ApplyFeatureEditSpec } from '../spec.ts';
import { formatValue, validValueExpr, type RegionName, type RegionPickSpec, type ValueExpr } from '../value-expr.ts';

/**
 * One revolve axis: a standard world axis (renders as its string literal, no
 * producer involved), an existing axis statement bound to a variable, a
 * picked edge — the first selector part, `parts[0]`, wrapped in `axis(…)` —
 * or a connector ({@link ConnectorAxisSpec}).
 */
export type RevolveAxisSpec =
  | { kind: 'standard'; axis: 'x' | 'y' | 'z' }
  | { kind: 'axis'; producer: number }
  | { kind: 'selector' }
  | ConnectorAxisSpec;

/**
 * How a revolve statement is rendered and placed: `revolve(<axis>[, <angle>]
 * [, <profile>])` plus `.thin(…)` / `.remove()` / `.new()` chains, or
 * `.surface()` alone. The angle is in degrees; 360 (the API default) renders
 * no argument. The profile is a sketch — `implicit` consumes the last
 * sketch, `bound` binds producers[0] to a variable (the extrude contract:
 * the profile is always producers[0]) — or, for a surface alone, `curves`:
 * a curve operand's picks (`profilePicks`), each a sketch or a curve bound by
 * its statement or the selector part of edges of a body, always written
 * after the axis and the angle, where the engine reads a trailing argument
 * that is no sketch as the profile (`revolve('z', c).surface()`, `revolve(
 * 'z', 90, e.endEdges()).surface()`). A standard axis renders no producer;
 * an axis-statement input binds its producer to a variable; a picked edge
 * renders the first selector part wrapped in `axis(…)`, so picked edges of
 * the profile are a later part. The statement always inserts at end of
 * scope, where a picked edge is known to resolve and an implicit profile is
 * the last sketch.
 */
export type RevolveEditOptions = {
  /** The operation; a surface is always a body of its own, so `surface` writes none. */
  op: 'add' | 'remove' | 'new';
  /**
   * `.surface()`: the profile's curves are turned without being filled.
   * Written last, in place of the chains a surface cannot carry: with it no
   * `.thin()`, `.region()`, `.remove()`, `.new()` or `.scope()` is written,
   * whatever the other options hold. Absent or false is a solid.
   */
  surface?: boolean;
  /** Sweep angle in degrees; 360 renders no angle argument. */
  angle: ValueExpr;
  /** `.symmetric()` — the sweep splits equally across the sketch plane. */
  symmetric: boolean;
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  profile: 'implicit' | 'bound' | 'curves';
  /**
   * The picks a `curves` profile renders from, one argument each: a sketch
   * or a curve bound by its statement, a selector part of picked edges, or
   * one entity of a sketch, named through the sketch's return value once
   * its export is staged. Curves enclose nothing a solid could be filled
   * from, so they go with `surface` alone.
   */
  profilePicks?: ProfilePick[];
  axis: RevolveAxisSpec;
  /** Producer indices of the `.scope(…)` targets, in pick order. */
  scope?: number[];
  /**
   * The `.region(…)` chain — the names of the profile regions the operation
   * builds. Absent or empty writes no chain (every region). The transform
   * derives them from `regionPicks`; a caller that already knows the names
   * (a rendered preview) passes them directly.
   */
  regions?: RegionName[];
  /**
   * The dialog's region picks. The transform declares each picked boundary
   * in the profile sketch (`region('r1', …)`, reusing a declaration that
   * already lists it) and writes the names into `regions`.
   */
  regionPicks?: RegionPickSpec[];
  /** The profile sketch statement the picks belong to — where their declarations are written. */
  regionSketch?: { line: number; column: number };
};

/**
 * Render a revolve statement: `revolve(<axis>[, <angle>][, <profile>])` plus
 * `.symmetric()`, `.thin(…)` and the `.remove()` / `.new()` / `.scope(…)`
 * operation chains. The 360° API default renders no angle argument. A
 * surface — `revolve('z', 180).surface()`, `revolve('z', 90,
 * c).symmetric().surface()` — keeps the axis, the angle, the profile and
 * `.symmetric()`, and ends with `.surface()` in place of every other chain.
 * Shared with the route's preview so the previewed text is exactly what the
 * transform writes.
 */
export function renderRevolveStatement(
  rev: Pick<RevolveEditOptions, 'op' | 'angle' | 'symmetric' | 'thin' | 'regions' | 'surface'>,
  axisExpr: string,
  profileExpr: string | null,
  scopeExprs: string[] = [],
): string {
  const args = [axisExpr];
  if (rev.angle !== 360) {
    args.push(formatValue(rev.angle));
  }
  if (profileExpr) {
    args.push(profileExpr);
  }
  const symmetric = rev.symmetric ? '.symmetric()' : '';
  return `revolve(${args.join(', ')})` + renderRegionChain(rev.regions, rev.surface === true) + symmetric
    + renderOpChains(rev, scopeExprs);
}

/**
 * Render a create spec's revolve statement, its arguments read off the spec:
 * the axis (`axisExpr`, the spec's own unless the caller already has its
 * text), and the profile — the bound sketch (`producers[0]`), the pick of a
 * `curves` profile, or nothing for the last sketch — each producer under
 * `varFor`'s variable. Shared by the transform, which passes its bindings'
 * names, and the route's preview, which passes its namer's.
 */
export function renderCreatedRevolve(
  rev: RevolveEditOptions,
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
  scopeExprs: string[],
  axisExpr: string = renderRevolveAxisExpr(rev.axis, parts, varFor),
): string {
  let profileExpr: string | null = null;
  if (rev.profile === 'curves') {
    profileExpr = SurfaceProfiles.render(rev.profilePicks!, parts, varFor);
  } else if (rev.profile === 'bound') {
    profileExpr = varFor(0);
  }
  return renderRevolveStatement(rev, axisExpr, profileExpr, scopeExprs);
}

/**
 * Why a create spec's revolve cannot be written, or null. A sketch profile
 * (implicit consumption or a bound variable) is always producers[0]; a
 * `curves` profile has none: each of its picks is a bound curve producer, or a
 * selector part naming edges. A standard axis involves no other producer;
 * an axis statement binds one; a picked edge carries the first selector
 * part, whose own producers ride the list. Scope targets are bound feature
 * producers trailing the list. What a surface cannot be written with is
 * refused here by its shape; the chains its statement leaves out are the
 * renderer's to leave out.
 */
export function revolveCreateError(spec: ApplyFeatureEditSpec): string | null {
  const malformed = 'malformed revolve edit spec';
  const rev = spec.revolve;
  if (rev === undefined) {
    return malformed;
  }
  const curves = SurfaceProfiles.createdParts(rev, spec);
  if ('error' in curves) {
    return `${malformed}: ${curves.error}`;
  }
  const unstaged = SurfaceProfiles.unstaged(rev.profile === 'curves' ? rev.profilePicks ?? [] : []);
  if (unstaged) {
    return `${malformed}: ${unstaged}`;
  }
  const scope = rev.scope ?? [];
  const sketchProfile = rev.profile !== 'curves';
  const axisParts = rev.axis.kind === 'selector' ? 1 : 0;
  const valid = (rev.surface === undefined || typeof rev.surface === 'boolean')
    && (!sketchProfile || (spec.producers.length >= 1 && spec.producers[0].featureType === 'sketch'))
    && validValueExpr(rev.angle, { nonzero: true })
    && scope.every(p => isScopeTargetProducer(spec, p))
    && spec.parts.length === axisParts + curves.parts.length
    // The axis is parts[0]; the profile's edges are parts of their own.
    && curves.parts.every(part => part >= axisParts)
    && (rev.axis.kind === 'selector'
      || (rev.axis.kind === 'standard'
        ? !sketchProfile || spec.producers.length === 1 + scope.length
        : rev.axis.kind === 'connector'
          ? ConnectorAxisSpecs.valid(spec, rev.axis)
          : isAxisProducer(spec, rev.axis.producer)));
  if (!valid) {
    return malformed;
  }
  const shape = SurfaceProfiles.shapeError({
    surface: rev.surface === true, curvesProfile: !sketchProfile, scoped: scope.length > 0,
  });
  return shape ? `${malformed}: ${shape}` : null;
}

/**
 * Render a revolve's axis argument: `'z'` for a standard world axis, the
 * bound variable for an existing axis statement, the picked edge's selector
 * part wrapped in `axis(…)`, or a connector (`bolt`, `bolt.instance(2)`).
 * Shared with the route, which passes its namer's variables; the transform
 * passes its bindings'.
 */
export function renderRevolveAxisExpr(
  axis: RevolveAxisSpec,
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
): string {
  if (axis.kind === 'standard') {
    return `'${axis.axis}'`;
  }
  if (axis.kind === 'axis') {
    return varFor(axis.producer) ?? 'a';
  }
  if (axis.kind === 'connector') {
    return ConnectorAxisSpecs.render(axis, varFor);
  }
  // A picked axis is always the first selector part.
  const part = parts[0];
  return `axis(${renderSelectorPartExpr(part, part.producer === null ? null : varFor(part.producer), varFor)})`;
}
