// sweep(): option types, statement rendering and the extend-segment parser.

import { anyValueArg, stringArgValue } from '../ast/args.ts';
import type { ChainSegment } from '../ast/chain.ts';
import { isScopeTargetProducer, isSketchProducer, isWireProducer } from '../producers/predicates.ts';
import { renderOpChains, renderRegionChain } from '../render/chains.ts';
import { renderSelectorPartExpr } from '../render/selectors.ts';
import type { ApplyFeatureEditSpec, EditPathSource } from '../spec.ts';
import type { OperandEdit } from './operand-picks.ts';
import { SurfaceProfiles, type ProfilePick } from './surface-profile.ts';
import { formatValue, validEditExtend, type RegionName, type RegionPickSpec, type ValueExpr } from '../value-expr.ts';

/**
 * How a sweep statement is rendered and placed: `sweep(<path>[, <profile>])`
 * plus `.extend(…)` / `.thin(…)` / `.remove()` / `.new()` chains, or
 * `.extend(…)` and `.surface()` alone. The profile is a sketch — `implicit`
 * consumes the last sketch (an anchor-only producer verifies it),
 * `{producer}` binds that sketch to a variable — or, for a surface alone,
 * `curves`: a curve operand's picks (`profilePicks`), each a sketch or a
 * curve bound by its statement, the selector part of edges of a body, or
 * one entity of a sketch, written one argument each after the path
 * (`sweep(p, c, e.endEdges()).surface()`). The path is either a bound wire
 * producer or the first selector part (edge picks), so picked edges of the
 * profile are a later part. The statement always inserts at end of scope,
 * where an implicit profile is the last sketch and a selector path is known
 * to resolve.
 */
export type SweepEditOptions = {
  /** The operation; a surface is always a body of its own, so `surface` writes none. */
  op: 'add' | 'remove' | 'new';
  /**
   * `.surface()`: the profile's curves are carried along the path without
   * being filled. Written last, after the `.extend(…)` chains and in place
   * of the chains a surface cannot carry: with it no `.thin()`, `.region()`,
   * `.remove()`, `.new()` or `.scope()` is written, whatever the other
   * options hold. Absent or false is a solid.
   */
  surface?: boolean;
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  /** `.extend('start', …)` lead-in before the path; null or absent writes none. */
  extendStart?: ValueExpr | null;
  /** `.extend('end', …)` run-out past the path; null or absent writes none. */
  extendEnd?: ValueExpr | null;
  profile: 'implicit' | { producer: number } | 'curves';
  /**
   * The picks a `curves` profile renders from, one argument each. Curves
   * enclose nothing a solid could be filled from, so they go with `surface`
   * alone.
   */
  profilePicks?: ProfilePick[];
  path: { kind: 'sketch'; producer: number } | { kind: 'selector' };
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
 * A sweep path source as the curve operand edit it is: the statement's own
 * path kept, or one pick — the bound wire statement, or the selector the
 * first part renders.
 */
export function sweepPathEdit(path: EditPathSource | undefined): OperandEdit {
  if (path === undefined || path.kind === 'keep') {
    return { kind: 'keep' };
  }
  return {
    kind: 'picks',
    picks: [path.kind === 'sketch' ? { kind: 'producer', producer: path.producer } : { kind: 'selector', part: 0 }],
  };
}

/**
 * Render a sweep statement: `sweep(<path>[, <profile>])` plus `.extend(…)`,
 * `.thin(…)` and the `.remove()` / `.new()` / `.scope(…)` operation chains.
 * A surface — `sweep(p).surface()`, `sweep(p, c).extend('end',
 * 5).surface()` — keeps the path, the profile and the `.extend(…)` chains,
 * and ends with `.surface()` in place of every other chain. Shared with the
 * route's preview so the previewed text is exactly what the transform writes.
 */
export function renderSweepStatement(
  sw: Pick<SweepEditOptions, 'op' | 'thin' | 'extendStart' | 'extendEnd' | 'regions' | 'surface'>,
  pathExpr: string,
  profileExpr: string | null,
  scopeExprs: string[] = [],
): string {
  const args = [pathExpr];
  if (profileExpr) {
    args.push(profileExpr);
  }
  return `sweep(${args.join(', ')})` + renderRegionChain(sw.regions, sw.surface === true)
    + renderSweepExtendChains(sw) + renderOpChains(sw, scopeExprs);
}

/**
 * Render a create spec's sweep statement, its arguments read off the spec:
 * the path (`pathExpr`, the spec's own unless the caller already has its
 * text), and the profile — the bound sketch, the picks of a `curves`
 * profile, or nothing for the last sketch — each producer under `varFor`'s
 * variable. Shared by the transform, which passes its bindings' names, and
 * the route's preview, which passes its namer's.
 */
export function renderCreatedSweep(
  sw: SweepEditOptions,
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
  scopeExprs: string[],
  pathExpr: string = renderSweepPathExpr(sw.path, parts, varFor),
): string {
  let profileExpr: string | null = null;
  if (sw.profile === 'curves') {
    profileExpr = SurfaceProfiles.render(sw.profilePicks!, parts, varFor);
  } else if (sw.profile !== 'implicit') {
    profileExpr = varFor(sw.profile.producer) ?? 's';
  }
  return renderSweepStatement(sw, pathExpr, profileExpr, scopeExprs);
}

/**
 * Render a sweep's path argument: the bound variable of a wire statement, or
 * the picked edges' selector, always the first selector part.
 */
export function renderSweepPathExpr(
  path: SweepEditOptions['path'],
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
): string {
  if (path.kind === 'sketch') {
    return varFor(path.producer) ?? 'p';
  }
  const part = parts[0];
  return renderSelectorPartExpr(part, part.producer === null ? null : varFor(part.producer), varFor);
}

/**
 * Why a create spec's sweep cannot be written, or null. The path is any
 * wire source (a sketch or a helix) bound as a producer, or the first
 * selector part. The profile is a planar sketch riding the producer list —
 * consumed implicitly or bound — or, `curves`, a surface's picks: each a
 * bound curve producer, or a selector part after the path's naming edges.
 * Scope targets are bound feature producers. What a surface cannot be
 * written with is refused here by its shape; the chains its statement
 * leaves out are the renderer's to leave out.
 */
export function sweepCreateError(spec: ApplyFeatureEditSpec): string | null {
  const malformed = 'malformed sweep edit spec';
  const sw = spec.sweep;
  if (sw === undefined) {
    return malformed;
  }
  const curves = SurfaceProfiles.createdParts(sw, spec);
  if ('error' in curves) {
    return `${malformed}: ${curves.error}`;
  }
  const scope = sw.scope ?? [];
  const curvesProfile = sw.profile === 'curves';
  const pathParts = sw.path.kind === 'selector' ? 1 : 0;
  const valid = (sw.surface === undefined || typeof sw.surface === 'boolean')
    && validEditExtend(sw.extendStart) && validEditExtend(sw.extendEnd)
    && spec.parts.length === pathParts + curves.parts.length
    // The path is parts[0]; the profile's edges are parts of their own.
    && curves.parts.every(part => part >= pathParts)
    && (sw.path.kind === 'selector' || isWireProducer(spec, sw.path.producer))
    && (sw.profile === 'curves' || sw.profile === 'implicit' || isSketchProducer(spec, sw.profile.producer))
    // A sketch profile rides the producer list, bound or as the anchor of the last sketch.
    && (curvesProfile || spec.producers.length > 0)
    && scope.every(p => isScopeTargetProducer(spec, p));
  if (!valid) {
    return malformed;
  }
  const shape = SurfaceProfiles.shapeError({ surface: sw.surface === true, curvesProfile, scoped: scope.length > 0 });
  return shape ? `${malformed}: ${shape}` : null;
}

/**
 * The `.extend('start', …)` / `.extend('end', …)` chains, start first. They
 * describe the spine, so they precede the profile (`.thin`) and operation
 * chains; an absent or null amount writes nothing for that end.
 */
function renderSweepExtendChains(sw: Pick<SweepEditOptions, 'extendStart' | 'extendEnd'>): string {
  let chains = '';
  if (sw.extendStart != null) {
    chains += `.extend('start', ${formatValue(sw.extendStart)})`;
  }
  if (sw.extendEnd != null) {
    chains += `.extend('end', ${formatValue(sw.extendEnd)})`;
  }
  return chains;
}

/**
 * Read the feature chain rooted at `call` into its dialog-editable options.
 * `start`/`end` span the chain root through its last recognized option
 * member — the range an edit replaces; a `const x = ` binding before it and
 * unrecognized chained calls after it survive untouched.
 */
/**
 * Read a chain's recognized `.scope(…)` member into its parsed texts + refs
 * (both empty when the chain is absent) — shared by every feature that
 * writes one (rib, extrude, sweep, loft, revolve).
 */
/**
 * The sweep's `.extend(side, amount)` chains — at most one per side, the side
 * a plain `'start'`/`'end'` string literal and the amount a number or
 * expression. Anything else is left to the source editor.
 */
export function parseSweepExtendSegments(
  segments: ChainSegment[],
): { extendStart: ValueExpr | null; extendEnd: ValueExpr | null } | { error: string } {
  let extendStart: ValueExpr | null = null;
  let extendEnd: ValueExpr | null = null;
  for (const segment of segments) {
    if (segment.args.length !== 2) {
      return { error: 'the .extend() chain has an argument shape the dialog cannot edit' };
    }
    const side = stringArgValue(segment.args[0]);
    if (side !== 'start' && side !== 'end') {
      return { error: "the .extend() side is not a plain 'start' or 'end' — edit the statement in the source" };
    }
    const amount = anyValueArg(segment.args[1]);
    if (amount === null) {
      return { error: 'the .extend() amount is not a plain number or expression — edit it in the source' };
    }
    if (side === 'start') {
      if (extendStart !== null) {
        return { error: "the statement chains .extend('start') twice" };
      }
      extendStart = amount;
    } else {
      if (extendEnd !== null) {
        return { error: "the statement chains .extend('end') twice" };
      }
      extendEnd = amount;
    }
  }
  return { extendStart, extendEnd };
}
